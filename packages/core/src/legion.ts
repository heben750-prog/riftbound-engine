import { recordBattlefieldPlay } from "./turn-ledger.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { isTokenEntity } from "./tokens.js";
import { getCardDefinition } from "./carddefs.js";
import { findUnit, grantKeyword } from "./effects.js";
import { finalizeNextPlay } from "./next-play-entitlement.js";
import {
  KILL_AT_END_OF_TURN_KEYWORD,
  consumeNextCardDiscounts,
  unitOnlyCreditsConsumedByUnit,
} from "./next-card-discount.js";

/**
 * Record that a card play was Finalized (420.4.b). Every play path calls this
 * once per card, after its cost was paid. Tokens are never played cards (187.1),
 * so they neither record nor consume a "next card" credit.
 *
 * It is also the single consumption point for "your next card costs less"
 * credits (Astral Heron): the completed play consumes them (next-card-discount.ts).
 */
export function markCardPlayed(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
  playedCard: string | CardInstance,
  battlefieldIndex?: number,
): void {
  const entityId = typeof playedCard === "string" ? playedCard : playedCard.entityId;
  if (typeof playedCard !== "string") recordBattlefieldPlay(state, playerId, playedCard, battlefieldIndex);
  if (isTokenEntity(entityId)) return;
  const played = state.players[playerId].cardsPlayedThisTurn;
  if (!played.some((entry) => entry.instanceId === instanceId && entry.turnNumber === state.turnCount)) {
    played.push({ instanceId, turnNumber: state.turnCount });
  }
  const cardType = getCardDefinition(entityId)?.cardType;
  const enteringUnit = (!cardType || cardType === "Unit") && state.players[playerId].nextCardDiscounts ? findUnit(state, instanceId) : undefined;
  finalizeNextPlay(state, playerId, instanceId, cardType ?? enteringUnit?.cardType, enteringUnit);
  // Boy Who Shattered Time (rad-139-167): "the next unit you play ... give it 'Kill me at end of turn.'"
  // Read BEFORE consumption. A Unit play that consumes a unit-only credit gives the played Unit the
  // rider. A Unit not on the Board here (countered / never entered) has nothing to give it to, so no
  // rider is written (the play itself still completes and consumes the credit, 426.1.c).
  const riders = cardType === "Unit" ? unitOnlyCreditsConsumedByUnit(state, playerId) : [];
  consumeNextCardDiscounts(state, playerId, cardType);
  for (const rider of riders) {
    const unit = findUnit(state, instanceId);
    if (unit === undefined || unit.hidden === true) continue;
    if (unit.zone !== "base" && unit.zone !== "battlefield") continue;
    grantKeyword(state, instanceId, KILL_AT_END_OF_TURN_KEYWORD, "untilEndOfTurn", rider.sourceEntityId, rider.sourceInstanceId);
  }
}

export function legionConditionMet(
  state: GameState,
  playerId: PlayerId,
  currentInstanceId?: string,
): boolean {
  return state.players[playerId].cardsPlayedThisTurn.some(
    (entry) => entry.turnNumber === state.turnCount && entry.instanceId !== currentInstanceId,
  );
}

export function resetPlayedThisTurn(state: GameState, playerId: PlayerId): void {
  state.players[playerId].cardsPlayedThisTurn = [];
}
