import { tokenBodies } from "./token-specs.js";
import { emitRuleEvent } from "./rule-events.js";
import type { GameState, PlayerState } from "./types.js";

export const TOKEN_ENTITY_IDS: ReadonlySet<string> = new Set(tokenBodies.map(body => body.entityId));

/** 185.1: true when this entity id names a token body rather than a card. */
export function isTokenEntityId(entityId: string): boolean {
  return TOKEN_ENTITY_IDS.has(entityId);
}

export function ceaseTokenAt(state: GameState, player: PlayerState,
  zone: "hand" | "mainDeck" | "runeDeck" | "trash" | "banishment" | "runeBoard", index: number): boolean {
  const cards = player[zone];
  const card = cards[index];
  if (!card || !isTokenEntityId(card.entityId)) return false;
  cards.splice(index, 1);
  if (!card.hidden) emitRuleEvent(state, () => ({ type: "TokenLeft", instanceId: card.instanceId, entityId: card.entityId }));
  state.resolutionTraces.push(`token-cease-non-board:${card.entityId}/${card.instanceId}@${zone} (186.1)`);
  return true;
}
