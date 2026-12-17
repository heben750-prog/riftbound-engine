/**
 *
 * Printed text (snapshot, no errata):
 *   "If you would reveal cards from a deck, look at the top card first. You may recycle it.
 *    Then reveal those cards."
 *
 * `reveal-from-deck` throat (`reveal-from-deck.ts::revealFromDeck`). It applies when its controller is the
 * player performing the reveal ("If YOU would reveal", 369.1) and it is a Unit in play. The look/recycle
 * decision reuses `pendingLookRecycle` (count 1; answer `chooseLookRecycle`): the looked card is visible
 * only to the looker, recycling puts it on the bottom of the same deck (417.1.a, no RNG for one card), and
 * the resolution then re-runs so the caller reveals the post-recycle top cards ("then reveal those cards").
 *
 * Each Main or Rune Deck reveal identifies its owner and revealer separately. The revealer chooses
 * the order of their Hatchlings. Each source can apply once to each occurrence (370.2).
 *
 * Rule basis: 369–370 (replacement; 370.1.a.2 modification), 370.2 (once per event), 370.3 (applies only
 * while in play), 417.1.a (recycle to the bottom), 425.1 (reveal is public), 432.1.c (short deck).
 * Registered by `registerR85BatchB2()` (idempotent), wired from cards-real.ts.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { registerRevealConsumer, type RevealFromDeckEvent } from "./reveal-from-deck.js";
import type { CardInstance, GameState } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

export const VOID_HATCHLING_ENTITY_ID = "Void Hatchling::Unit";
export const VOID_HATCHLING_REVEAL_CONSUMER_ID = "void-hatchling:reveal";

export const VoidHatchling: CardDefinition = {
  entityId: VOID_HATCHLING_ENTITY_ID,
  name: "Void Hatchling",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["replacement-effect", "look-deck", "reveal", "recycle"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: sfd-018-221 'If you would reveal cards from a deck, look at the top card first. You may recycle it. " +
    "Then reveal those cards.' — 369–370.1.a (replacement), 370.2 (once per event), 370.3 (applicable zone), " +
    "417.1.a (recycle to bottom), 425.1 (public reveal), 432.1.c (short deck).",
  // A Unit with no activated / triggered ability: resolve (play) does nothing.
  resolve: () => {},
};

/** Hatchlings in play (base or Battlefield) controlled by `controllerId`, instanceId order (deterministic). */
function activeHatchlingsFor(state: GameState, controllerId: number): CardInstance[] {
  const out: CardInstance[] = [];
  for (const player of state.players) {
    for (const c of player.base) out.push(c);
  }
  for (const bf of state.battlefields) for (const c of bf.units) out.push(c);
  return out
    .filter((c) => c.entityId === VOID_HATCHLING_ENTITY_ID && isUnitInstance(c) && c.controllerId === controllerId)
    .sort((a, b) => (a.instanceId < b.instanceId ? -1 : a.instanceId > b.instanceId ? 1 : 0));
}

/** Idempotent per id (re-registration after `resetRevealConsumersForTests` is intentional). */
export function registerR85BatchB2(): void {
  if (!hasCardDefinition(VoidHatchling.entityId)) registerCard(VoidHatchling);
  registerRevealConsumer({
    id: VOID_HATCHLING_REVEAL_CONSUMER_ID,
    sourceEntityId: VOID_HATCHLING_ENTITY_ID,
    // "If YOU would reveal": the controller of the Hatchling must be the revealing player; the deck owner is irrelevant.
    appliesTo: (state: GameState, event: RevealFromDeckEvent) =>
      activeHatchlingsFor(state, event.revealingPlayerId).length > 0,
    candidateKeys: (state: GameState, event: RevealFromDeckEvent) =>
      activeHatchlingsFor(state, event.revealingPlayerId).map((c) => c.instanceId),
  });
}
