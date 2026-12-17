/**
 * Mystic Reversal (ogn-080-298) - Spell, Calm, 4 Energy + 3 Calm.
 *
 * Printed text (cards-20260909 snapshot):
 *   "[Reaction] (Play any time, even before spells and abilities resolve.)
 *    Gain control of a spell. You may make new choices for it."
 *
 * Rules (core-20261009):
 *  - 750-755: making new choices for a finalized chain item. NOT a Counter (426):
 *    the target spell is not negated; it keeps its Chain position and resolves later,
 *    for its NEW controller.
 *  - `effects.ts::gainControlOfChainItem` is the sole writer of `ChainItem.controllerId`.
 *    The Chain position, `chainItemId`, `executionBindingId` and the card's `ownerId` are
 *    unchanged, so the resolved spell still goes to its OWNER's Trash (359.3.d) while
 *    "you / your / enemy" read the new controller at resolution.
 *  - "You may make new choices" reuses the existing remake pause (`remake.ts::beginRemake`,
 *    requester = new controller, `optional`): answer = `remakeChoices` (753: ALL targets
 *    remade, legal set = TargetSpec + frozen targetRestrictions 753.3, no cost 755) or
 *    `remakeChoices { decline: true }` (abandonRemake). A spell with no target choice
 *    negates the remake (753.2) but the steal still stands.
 *  - A target NOT remade must still be legal for the new controller, else the spell
 *    mistargets at resolution (359.3.e.5, timing.ts).
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { chainItemControlTransferError } from "./effects.js";
import { takeSpellAndOfferRemake } from "./remake.js";

export const MYSTIC_REVERSAL_ENTITY_ID = "Mystic Reversal::Spell";

export const MysticReversal: CardDefinition = {
  entityId: MYSTIC_REVERSAL_ENTITY_ID,
  name: "Mystic Reversal",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 4, powerAmount: 3, powerDomain: "Calm" },
  targets: [],
  requiresChainTarget: true,
  chainTargetCountMin: 1,
  chainTargetCountMax: 1,
  validateChainTarget: (state, targetItem) => chainItemControlTransferError(state, targetItem) === undefined,
  requires: ["reaction", "chain-target", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ogn-080-298; '[Reaction] Gain control of a spell. You may make new choices for it.' - " +
    "159.2.b/338.1.a.2 (Reaction), 750-753.3 (remake: all choices, no legal choice negates, restrictions apply), " +
    "755 (no cost), 359.3.d (resolved card goes to its owner's Trash), 359.3.e.5 (mistarget). Not a Counter (426).",
  resolve: takeSpellAndOfferRemake,
};

let registered = false;

/** Idempotent; wired from index.ts. */
export function registerR85MysticReversal(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(MysticReversal.entityId)) registerCard(MysticReversal);
}
