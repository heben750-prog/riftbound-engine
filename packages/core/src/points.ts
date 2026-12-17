import { getCardDefinition } from "./carddefs.js";
import type { GameState, PlayerId, RuleEvent } from "./types.js";
import { emitRuleEvent } from "./rule-events.js";

type ScoreReason = Extract<RuleEvent, { type: "ScoreGained" }>["reason"];

export function canGainPoints(state: GameState, playerId: PlayerId): boolean {
  return !state.battlefields.some(field => field.units.some(source =>
    !source.hidden && source.controllerId !== playerId && getCardDefinition(source.entityId)?.preventsOpponentPointGainAtBattlefield));
}

export function gainPoints(state: GameState, playerId: PlayerId, amount: number, reason: ScoreReason = "effect"): void {
  if (state.isGameOver) return;
  if (canGainPoints(state, playerId)) applyPointGain(state, playerId, amount, reason);
}

export function applyPointGain(state: GameState, playerId: PlayerId, amount: number, reason: ScoreReason): void {
  if (state.isGameOver) return;
  const total = state.players[playerId].points += amount;
  if (amount > 0) emitRuleEvent(state, () => ({ type: "ScoreGained", playerId, amount, total, reason }), 2);
}
