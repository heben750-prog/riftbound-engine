import type { GameState, PlayerId } from "./types.js";
import { hasWhenConsumer, pushTriggerEvent } from "./trigger-event-buffer.js";
import { recordCardsDrawnThisTurn } from "./turn-ledger.js";

const actors = new WeakMap<GameState, PlayerId>();

export function occurrenceActor(state: GameState): PlayerId | undefined {
  return actors.get(state);
}

export function withOccurrenceActor(state: GameState, actor: PlayerId, resolve: () => void): void {
  const previous = actors.get(state);
  actors.set(state, actor);
  try { resolve(); } finally {
    if (previous === undefined) actors.delete(state);
    else actors.set(state, previous);
  }
}

export function recordRecycledCards(state: GameState, playerId: PlayerId, instanceIds: string[]): void {
  if (instanceIds.length && hasWhenConsumer(state, "cardsRecycled")) {
    pushTriggerEvent(state, { kind: "cardsRecycled", zone: "none", playerId, instanceIds });
  }
}

export function recordDrawGroup(state: GameState, playerId: PlayerId, handSizeBefore: number): void {
  const hand = state.players[playerId].hand;
  if (hand.length <= handSizeBefore) return;
  // 414.1: every completed draw is counted here, before the consumer check (the counter is state, not an event).
  const ordinal = recordCardsDrawnThisTurn(state, playerId, hand.length - handSizeBefore);
  if (hasWhenConsumer(state, "cardsDrawn")) {
    const instanceIds = hand.slice(handSizeBefore).map(card => card.instanceId);
    pushTriggerEvent(state, {
      kind: "cardsDrawn", zone: "none", playerId, handSizeBefore, instanceIds,
      ...(ordinal !== undefined ? { turnDrawCountBefore: ordinal.before, turnDrawCountAfter: ordinal.after } : {}),
    });
  }
}
