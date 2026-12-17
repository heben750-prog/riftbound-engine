/**
 * Shady Spectacles — ven-137-166 (Vendetta #137, Epic, Order). Gear, Equipment.
 *
 *   "[Equip] :rb_energy_1::rb_rune_order: (:rb_energy_1::rb_rune_order:: Attach
 *    this to a unit you control.)"
 *   "As this is attached to a unit, choose another friendly unit. The equipped
 *    unit becomes a copy of that unit for as long as this is attached to it."
 *
 * Data: Gear, 4 Energy, no Power, Might Bonus none (0). Equip cost is 1 Energy +
 * 1 Order Power (the Order rune symbol on the printed Equip ability).
 *
 * IMPLEMENTED
 *  - Play cost 4 Energy (131 / 356.1); Equip cost 1 Energy + 1 Order (818.1.c.2);
 *    Attach / Detach (434 / 435).
 *  - Attach-time choice: `gear.attachCopy` arms `GameState.pendingGearCopy`
 *    (actions.ts). The Gear's controller answers with `chooseGearCopy`, naming
 *    another friendly face-up Unit. With no such Unit nothing is pending.
 *  - The copy: `copy.ts::applyAttachedGearCopy`, duration `whileAttached`, owned
 *    by this Gear (479.1.b). It ends the moment the Gear is detached
 *    (`gear.ts::detachCard` → `copy-exit-hook.ts` → `pruneCopyEffects`).
 *
 * Rule basis: ven-137-166; 818.1.c.2 (Equip), 434 / 435 (Attach / Detach),
 * 435.1.f (re-attach detaches first), 435.4 (location follows the bearer),
 * 479.1.b / 479.1.b.1 (copy of copyable traits), 479.1.c (copied, not
 * layer-modified, traits), 355.9.b ("another" excludes the bearer).
 */
import { hasCardDefinition, registerCard, type CardDefinition } from "./carddefs.js";

export const SHADY_SPECTACLES_ENTITY_ID = "Shady Spectacles::Gear";

export const ShadySpectacles: CardDefinition = {
  entityId: SHADY_SPECTACLES_ENTITY_ID,
  name: "Shady Spectacles",
  cardType: "Gear",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Order" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 1, powerAmount: 1, powerDomain: "Order" },
    // "As this is attached to a unit, choose another friendly unit …"
    attachCopy: true,
  },
  targets: [],
  requires: ["gear-attach", "equip-attach", "copy"],
  supportNotes: [],
  ruleBasis:
    "ven-137-166; 818.1.c.2 (Equip 1 Energy + 1 Order); 131 / 356.1 (play cost); " +
    "434 / 435 (Attach / Detach); 479.1.b / 479.1.b.1 (copy, duration whileAttached " +
    "owned by the Gear); 479.1.c; 355.9.b ('another' excludes the bearer).",
  resolve: () => {
    throw new Error(
      "Shady Spectacles::Gear has no chain-resolve path (gear; equip is an off-chain action in this subset)",
    );
  },
};

export function registerShadySpectacles(): void {
  if (!hasCardDefinition(ShadySpectacles.entityId)) registerCard(ShadySpectacles);
}

// Registering on import mirrors the other card modules (cards-real.ts).
registerShadySpectacles();
