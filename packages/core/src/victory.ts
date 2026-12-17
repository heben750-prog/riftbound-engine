/**
 * Victory check (Core Rules 2026-07-16).
 *
 * - 487.3: Victory Score is 8 in Duel mode.
 * - 323.1: Cleanup task 1 — "If a player has points greater than or equal to
 *   the Victory Score, and more points than any opponent, that player wins."
 * - 472 / 194.2: victory is checked *in a cleanup*, never mid-effect.
 *
 * This module reads definitions only through `getCardDefinition` and throws
 * through `UnsupportedRule`; both are used at call time, never at load time,
 * so turn, actions, combat, scoring and burnout can still use it without
 * import cycles.
 */
import type { GameState, PlayerId } from "./types.js";
import { getCardDefinition } from "./carddefs.js";
import { UnsupportedRule } from "./effects.js";
import { terminalFacedownReveals } from "./hidden.js";
import { emitRuleEvent } from "./rule-events.js";

/** Victory score for Duel mode (rule 487.3). */
export const VICTORY_SCORE = 8;

/** Largest `victoryScoreModifier` one Battlefield definition may declare (Aspirant's Climb: 1). */
export const VICTORY_SCORE_MODIFIER_MAX = 1;

/**
 * "points needed to win" modifiers, 812.1/812.2). Derived, never stored: each
 * Battlefield in play adds its definition's `victoryScoreModifier`, so leaving
 * the Board restores the value on the next read. Modifiers add across
 * Battlefields. A modifier outside 0..1 is rejected, not clamped.
 */
export function victoryScoreFor(state: GameState): number {
  let score = VICTORY_SCORE;
  // A state without a Battlefields array (legacy unit fixtures) has no Battlefield in play.
  for (const battlefield of state.battlefields ?? []) {
    const modifier = getCardDefinition(battlefield.cardEntityId)?.victoryScoreModifier ?? 0;
    if (!Number.isInteger(modifier) || modifier < 0 || modifier > VICTORY_SCORE_MODIFIER_MAX) {
      throw new UnsupportedRule(
        "487.3",
        `victoryScoreModifier ${String(modifier)} on ${battlefield.cardEntityId} is outside 0..${VICTORY_SCORE_MODIFIER_MAX}`,
      );
    }
    score += modifier;
  }
  return score;
}

/** 323.1: more points than any opponent (strictly more — a tie wins nothing). */
export function hasMorePointsThanAnyOpponent(state: GameState, playerId: PlayerId): boolean {
  const points = state.players[playerId].points;
  return state.players.every((p) => p.id === playerId || points > p.points);
}

/**
 * ogn-047-298: "If an opponent's score is within 3 points of the Victory
 * Score, this costs [2] less.").
 *
 * Inclusive by construction: a score of victoryScore - within (5 in Duel,
 * 487.3) or higher is within range. This is a pure points comparison and does
 * not check the game-over condition — the cost clause is evaluated during the
 * play, before any Cleanup would end the game (323.1). `victoryScore` defaults
 * to the base Victory Score; callers in a game pass `victoryScoreFor(state)`.
 */
export function isScoreNearVictory(points: number, within = 3, victoryScore = VICTORY_SCORE): boolean {
  if (!Number.isFinite(points) || !Number.isInteger(within) || within < 0) return false;
  return points >= victoryScore - within;
}

/** Does ANY opponent of `playerId` have a score within `within` of Victory? */
export function opponentScoreNearVictory(
  state: GameState,
  playerId: PlayerId,
  within = 3,
): boolean {
  const victoryScore = victoryScoreFor(state);
  return state.players.some(
    (p) => p.id !== playerId && isScoreNearVictory(p.points, within, victoryScore),
  );
}

/**
 * "you win the game" as an effect (193 Winning; Gutter Palace unl-088-219, Grand Plaza
 * ogn-293-298). Uses the SAME game-over fields the Cleanup victory task and Burn Out write
 * (isGameOver / winnerId / gameOverReason / phase "gameOver"); it creates no new win state.
 * Idempotent: a game that is already over keeps its first result.
 */
export function declareGameWonByEffect(state: GameState, winnerId: PlayerId, reason: string): void {
  endDuel(state, winnerId, reason);
}

export function endDuel(state: GameState, winnerId: PlayerId | null, reason: string): void {
  if (state.isGameOver) return;
  state.isGameOver = true;
  state.gameOverReason = reason;
  if (winnerId !== null) {
    state.winnerId = winnerId;
    state.phase = "gameOver";
  }
  if (state.eventVocabularyVersion !== 2 || state.recordEvents === false) return;
  const cards = terminalFacedownReveals(state);
  if (cards.length) emitRuleEvent(state, () => ({ type: "TerminalFacedownReveal", cards }), 2);
}

/**
 * Run the victory task of a Cleanup (rule 323.1).
 *
 * Sets the state to gameOver if exactly one player qualifies. If two players
 * are tied at >= Victory Score, nobody wins and the game continues.
 *
 * Idempotent: does nothing if the game is already over.
 */
export function checkVictoryAtCleanup(state: GameState): void {
  if (state.isGameOver) return;
  if (state.chain?.length && state.players.every(player => state.chainPassSequence.includes(player.id))) return;
  const victoryScore = victoryScoreFor(state);
  for (const player of state.players) {
    if (player.points >= victoryScore && hasMorePointsThanAnyOpponent(state, player.id)) {
      endDuel(state, player.id, `reached ${player.points} points (Victory Score ${victoryScore}, cleanup check, rule 323.1)`);
      return;
    }
  }
}
