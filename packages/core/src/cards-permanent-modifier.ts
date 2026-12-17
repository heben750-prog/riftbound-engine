/**
 * Round 54 WP-B — real-card consumers for `permanent-modifier`.
 *
 * These are continuously-applied STATIC Might modifiers: their printed text
 * contains no "this turn" wording, so they never enter CardInstance.modifiers
 * and never expire through turn.ts. They are derived live by
 * permanent-modifier.ts::permanentMightBonus from the current Board.
 *
 * Boundary with `temporary-modifier` (cards-real.ts / cards-flow.ts etc.):
 * "gets +N [M] this turn" is temporary; "have +N [M]" / "I have +N [M]" with
 * no duration is permanent. Do NOT register a "this turn" card here.
 *
 * Consumers (the only two static Might clauses with a self-contained
 * condition in the pinned snapshot):
 *  - Garen Commander — "Other friendly units have +1 [M] here."
 *  - Trusty Ramhound  — "While you have another unit here, I have +1 [M]."
 *
 * Both definitions are Units whose ONLY printed clause is the static bonus,
 * so no supportNotes gap is hidden: a Unit's resolve is the ordinary play
 * path (a Unit is not a spell and runs no effect of its own).
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { registerPermanentMightAura } from "./permanent-modifier.js";

export const GAREN_COMMANDER_ENTITY_ID = "Garen Commander::Unit";
export const TRUSTY_RAMHOUND_ENTITY_ID = "Trusty Ramhound::Unit";

/**
 * Garen Commander — opp-013-024. Unit (Champion, Order, Promo).
 *
 * Data (cards-20260909): 6 Energy, 1 Order Power, 5 Might.
 * Printed text: "Other friendly units have +1 [M] here."
 * "Here" is the source's location: other friendly Units at the same Base or
 * at the same Battlefield. Garen itself never receives its own aura.
 *
 * Rule basis: 143.2.c (Might modifiers), 812.1/812.2 (static abilities are
 * continuously active while the permanent is on the Board), "here" = the
 * source's location.
 */
export const GarenCommander: CardDefinition = {
  entityId: GAREN_COMMANDER_ENTITY_ID,
  name: "Garen Commander",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: ["permanent-modifier", "continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "opp-013-024; 'Other friendly units have +1 [M] here.' — rules 143.2.c " +
    "(Might modifier), 812.1/812.2 (static ability continuously active while " +
    "on the Board); 'here' is the source's current location.",
  // A Unit is not a spell: playing it runs no effect of its own. The static
  // aura is read by effects.ts::effectiveMight on every computation.
  resolve: () => {},
};

/**
 * Trusty Ramhound — sfd-159-221. Unit (Order, Common).
 *
 * Data (cards-20260909): 2 Energy, 0 Power, 2 Might.
 * Printed text: "While you have another unit here, I have +1 [M]."
 * The condition counts a DIFFERENT friendly Unit at the same location; the
 * bonus is self-only.
 *
 * Rule basis: 143.2.c (Might modifier), 812.1/812.2 (static ability
 * continuously active while the permanent is on the Board).
 */
export const TrustyRamhound: CardDefinition = {
  entityId: TRUSTY_RAMHOUND_ENTITY_ID,
  name: "Trusty Ramhound",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["permanent-modifier", "continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "sfd-159-221; 'While you have another unit here, I have +1 [M].' — rules " +
    "143.2.c (Might modifier), 812.1/812.2 (static ability continuously active " +
    "while on the Board).",
  resolve: () => {},
};

/**
 * Declarative wiring: which printing grants which static aura. Kept next to
 * the definitions so a coverage audit can see the complete consumer set.
 */
registerPermanentMightAura(GAREN_COMMANDER_ENTITY_ID, [
  { amount: 1, scope: "otherFriendlyUnitsHere" },
]);
registerPermanentMightAura(TRUSTY_RAMHOUND_ENTITY_ID, [
  { amount: 1, scope: "selfWhileAnotherFriendlyUnitHere" },
]);

export function registerPermanentModifierCards(): void {
  if (!hasCardDefinition(GAREN_COMMANDER_ENTITY_ID)) {
    registerCard(GarenCommander);
  }
  if (!hasCardDefinition(TRUSTY_RAMHOUND_ENTITY_ID)) {
    registerCard(TrustyRamhound);
  }
}

registerPermanentModifierCards();
