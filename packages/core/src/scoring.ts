/**
 * Scoring: Conquer and Hold (Core Rules 2026-07-16).
 *
 * - 471.1 Conquer: "A player gains Control of a Battlefield they did not yet
 *   Score this turn." Control is gained after establishing control (471.1.b).
 * - 471.2 Hold: maintaining control during the Beginning Phase scoring step.
 * - 470: a player may only Score, from either method, once per Battlefield
 *   per turn.
 * - 473.1: scoring gains up to one point (1.5: "The player Gains up to one Point,
 *   depending on their current score.").
 * - 473.1.a.1: the Final Point restriction applies to **Conquer only** —
 *   points from other sources (Hold, spells, Burn Out) are not beholden.
 * - 473.1.b/473.1.b.1 (1.5; old 471.1.b/471.1.b.1): when a player tries to
 *   Gain a Point through a Conquer
 *   and their point total is 1 from the Victory Score or higher:
 *   if they have Scored every Battlefield this turn they gain the Final Point;
 *   otherwise they draw a card instead (the draw can Burn Out, 432.1.a).
 * - 472/323.1: victory itself is checked at Cleanup (see victory.ts) —
 *   no scoring function here may set the game to over.
 */
import { turnLedgerFactRead } from "./turn-ledger.js";
import { isFaceUpUnit } from "./unit-type.js";
import type { GameState, PlayerId, ScoredEvent } from "./types.js";
import type { Rng } from "./rng.js";
import { victoryScoreFor } from "./victory.js";
import { drawWithBurnOut } from "./burnout.js";
import { ownTurnNumberOf } from "./additional-turns.js";
import { canGainPoints, gainPoints } from "./points.js";
import { boardUnitsOrGears } from "./gear.js";
import { getCardDefinition } from "./carddefs.js";
import { enqueueOwnerHoldReturns } from "./delayed-effect.js";
import { snapshotTurnEventResponses } from "./turn-event-listener.js";

/** Forgotten Monument (SFD-209/221): "Players can't score here until their third turn." */
export const FORGOTTEN_MONUMENT_ENTITY_ID = "Forgotten Monument::Battlefield";

/** The first of the scoring player's own turns on which Forgotten Monument allows a Score. */
export const FORGOTTEN_MONUMENT_FIRST_SCORING_TURN = 3;

/**
 * Battlefield-level scoring gate (Score = Conquer or Hold, 470 / 471). True iff `playerId` may NOT Score at
 * `bfIndex` yet. "their third turn" is the scoring player's own turn count (ownTurnNumberOf), so the
 * opponent's turns never count towards it. Control is unaffected: only the Score (points, the 470 ledger,
 * and the 473.2 Score event that triggers Conquer / Hold abilities) is withheld (473.2.c).
 */
export function scoringLockedHere(state: GameState, playerId: PlayerId, bfIndex: number): boolean {
  if (state.battlefields[bfIndex]?.cardEntityId !== FORGOTTEN_MONUMENT_ENTITY_ID) return false;
  return ownTurnNumberOf(state, playerId) < FORGOTTEN_MONUMENT_FIRST_SCORING_TURN;
}

/**
 * Conquer a battlefield: gain control and (maybe) score.
 *
 * Callers must have verified that establishing control is legal (e.g. rule
 * 466.5.1: no Showdown or Combat staged at the location). `rng` is needed for
 * the Final Point replacement draw in case that draw Burns Out.
 *
 * `excessAssigned` is the responsible player's 467.2.c.4 excess damage from
 * the combat that produced this Conquer (combat.ts captures it at assignment
 * time). Combat supplies the assignment even when it is zero. Non-combat
 * callers omit it.
 *
 * R85 · Yone — `wasUncontrolled` is likewise captured HERE (before 471.1.b
 * writes `controllerId`) and attached only when true; callers pass nothing.
 */
export function applyConquer(
  state: GameState,
  playerId: PlayerId,
  bfIndex: number,
  rng?: Rng,
  excessAssigned?: number,
): void {
  const bf = state.battlefields[bfIndex]!;
  const player = state.players[playerId];

  // R85 · Yone (rad-181-167) — "a battlefield that was uncontrolled". The
  // printed Condition asks about the Battlefield's state BEFORE this Conquer,
  // so the snapshot MUST be taken before `controllerId` is overwritten below.
  // Re-deriving it later is impossible: once control is gained the field is
  // the conquering player, and a Battlefield can never return to null.
  const wasUncontrolled = bf.controllerId === null;

  // 471.1.b: gain control after establishing control
  bf.controllerId = playerId;
  bf.contested = false;
  bf.attackerId = null;
  bf.defenderId = null;

  // 470: only Score once per Battlefield per turn (either method)
  if (player.scoredBattlefieldIndices.includes(bfIndex)) return;

  // Forgotten Monument: no Score yet (control above is kept; the Score itself is withheld). Nothing is
  // recorded: no points, no 470 ledger entry, no Conquer Score event (473.2.c), no Final Point draw.
  if (scoringLockedHere(state, playerId, bfIndex)) return;

  if (turnLedgerFactRead(state, "conqueredFields")) ((player.turnLedger ??= {}).conqueredFields ??= []).push(bfIndex);
  if (turnLedgerFactRead(state, "conqueringUnits")) {
    const participants = (player.turnLedger ??= {}).conqueringUnits ??= [];
    for (const unit of bf.units) {
      if (unit.controllerId === playerId && isFaceUpUnit(unit) && !participants.includes(unit.instanceId)) participants.push(unit.instanceId);
    }
  }
  const event: ScoredEvent = { playerId, battlefieldIndex: bfIndex, kind: "conquer" };
  const responses = snapshotTurnEventResponses(state, { kind: "conquered", playerId, battlefieldIndex: bfIndex });
  if (responses) event.delayedResponses = responses;
  if (excessAssigned !== undefined) event.excessAssigned = excessAssigned;
  if (wasUncontrolled) event.wasUncontrolled = true;
  finishScore(state, event, rng);
}

/**
 * Hold a battlefield during the Scoring Step (315.2.b, 471.2).
 *
 * No Final Point restriction applies (473.1.a.1). Victory is NOT checked here
 * — the caller runs the Cleanup victory check (323.1).
 */
export function applyHold(state: GameState, playerId: PlayerId, bfIndex: number, rng?: Rng): void {
  const bf = state.battlefields[bfIndex]!;
  const player = state.players[playerId];

  if (bf.controllerId !== playerId) return; // only held battlefields score

  // 470: once per Battlefield per turn (either method)
  if (player.scoredBattlefieldIndices.includes(bfIndex)) return;

  // Forgotten Monument: the Hold is not a Score until the holder's third turn (no points, no event).
  if (scoringLockedHere(state, playerId, bfIndex)) return;

  const responses = snapshotTurnEventResponses(state, { kind: "held", playerId, battlefieldIndex: bfIndex });
  finishScore(state, { playerId, battlefieldIndex: bfIndex, kind: "hold", ...(responses && { delayedResponses: responses }) }, rng);
  if (!state.isGameOver) enqueueOwnerHoldReturns(state, playerId);
}

function replacesOwnTurnScorePoint(state: GameState, playerId: PlayerId): boolean {
  if (playerId !== state.turnPlayerId) return false;
  const ownTurn = ownTurnNumberOf(state, playerId);
  return ownTurn >= 1 && boardUnitsOrGears(state).some(source =>
    ownTurn <= (getCardDefinition(source.entityId)?.drawInsteadOfScorePointThroughOwnTurn ?? 0));
}

function finishScore(state: GameState, event: ScoredEvent, rng?: Rng): void {
  const player = state.players[event.playerId];
  player.scoredBattlefieldIndices.push(event.battlefieldIndex);
  if (!state.scoredEvents) state.scoredEvents = [];
  if (event.kind === "conquer" && state.trashEntryCounter !== undefined) event.trashEntryLimit = state.trashEntryCounter;
  state.scoredEvents.push(event);

  const finalPointDraw = event.kind === "conquer" && player.points >= victoryScoreFor(state) - 1 &&
    player.scoredBattlefieldIndices.length < state.battlefields.length;
  if (finalPointDraw || (replacesOwnTurnScorePoint(state, event.playerId) && canGainPoints(state, event.playerId))) {
    drawWithBurnOut(state, event.playerId, 1, rng, "scoreReplacement");
  } else {
    const before = player.points;
    gainPoints(state, event.playerId, 1, event.kind);
    if (event.kind === "hold" && player.points > before && turnLedgerFactRead(state, "holdPoints")) {
      const ledger = player.turnLedger ??= {};
      ledger.holdPoints = (ledger.holdPoints ?? 0) + player.points - before;
    }
  }
}

/**
 * Remove and return every buffered Score, in the order they happened.
 * Deletes the field so a drained state serializes exactly as before.
 */
export function drainScoredEvents(state: GameState): ScoredEvent[] {
  const events = state.scoredEvents ?? [];
  delete state.scoredEvents;
  return events;
}

/**
 * 效果性得分（"you score N point" 类效果；rules 473.1 / 473.1.a.1）。
 *
 * - 473.1.a.1: 非 Conquer 来源的得分不受 Final Point 限制（473.1.b 不适用）。
 * - 不推 scoredBattlefieldIndices（470 账本仅属 Conquer/Hold 两种计分方式）。
 * - 不记录 ScoredEvent（473.2 的 Score abilities 只由 Conquer/Hold 触发）。
 * - 不做即时胜利检查：472/323.1 规定胜利只在 cleanup 判定（checkVictoryAtCleanup）。
 */
export { gainPoints };
