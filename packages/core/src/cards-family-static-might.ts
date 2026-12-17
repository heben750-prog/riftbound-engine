/**
 * FAM-MIGHT (STATIC-MIGHT-AURA family, owner-directed whole-family pass) —
 * per-match static Might consumers.
 *
 * Both printings are Units whose ONLY printed clause that changes Might is a
 * continuous "I have +N [M] for each …" count. They consume the FAM-MIGHT
 * predicate layer in permanent-modifier.ts (`perMatch`):
 *
 *  - Petal Pixie (unl-076-219, Mind, 2 Energy / 2 Might):
 *    "I have +1 [M] for each of your units with [Temporary] at my battlefield."
 *    → `{ scope: self, amount: 1, perMatch: friendlyKeywordUnitsAtSourceBattlefield "Temporary" }`
 *  - Spiderling (ven-097-166, Chaos, 3 Energy / 1 Might, [Hidden]):
 *    "I have +1 [M] for each other unit you control here with my name."
 *    → `{ scope: self, amount: 1, perMatch: otherSameNameUnitsHere }`
 *    ([Hidden] is a passive keyword read by hidden.ts; no extra seam.)
 *    The "Your deck can have any number of cards named Spiderling" clause is a
 *    deck-construction rule (deck validator), NOT an engine clause; it is
 *    reported as a residual in the FAM-MIGHT report, not implemented here.
 *
 * Rule basis: 143.2.c (Might modifier), 652.2.c (derived static, nothing stored),
 * 812.1/812.2 (static ability continuously active on the Board), 811.1.c.1
 * (face-down cards print no active text), 816 ([Temporary] keyword).
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { registerPermanentMightAura } from "./permanent-modifier.js";

export const PETAL_PIXIE_ENTITY_ID = "Petal Pixie::Unit";
export const SPIDERLING_ENTITY_ID = "Spiderling::Unit";

/** Petal Pixie — unl-076-219. Unit (Mind). */
export const PetalPixie: CardDefinition = {
  entityId: PETAL_PIXIE_ENTITY_ID,
  name: "Petal Pixie",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["permanent-modifier", "continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-076-219; 'I have +1 [M] for each of your units with " +
    "[Temporary] at my battlefield.' — rules 143.2.c (Might modifier), 652.2.c " +
    "(derived static, live count), 816 ([Temporary]); 'at my battlefield' = the " +
    "source's own Battlefield (a Base source counts nothing).",
  // A Unit is not a spell: playing it runs no effect of its own.
  resolve: () => {},
};

/** Spiderling — ven-097-166. Unit (Chaos, [Hidden]). */
export const Spiderling: CardDefinition = {
  entityId: SPIDERLING_ENTITY_ID,
  name: "Spiderling",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["permanent-modifier", "continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ven-097-166; [Hidden] (passive keyword, 811.1.a-e) and 'I have " +
    "+1 [M] for each other unit you control here with my name.' — rules 143.2.c " +
    "(Might modifier), 652.2.c (derived static, live count), 811.1.c.1 (face-down " +
    "Units are not counted); 'here' = the same Base or the same Battlefield.",
  resolve: () => {},
};

registerPermanentMightAura(PETAL_PIXIE_ENTITY_ID, [
  {
    amount: 1,
    scope: { kind: "self" },
    perMatch: { kind: "friendlyKeywordUnitsAtSourceBattlefield", keyword: "Temporary" },
  },
]);
registerPermanentMightAura("Dr Mundo Expert::Unit", [
  { amount: 1, scope: { kind: "self" }, perMatch: { kind: "controllerTrash" } },
]);
registerPermanentMightAura(SPIDERLING_ENTITY_ID, [
  {
    amount: 1,
    scope: { kind: "self" },
    perMatch: { kind: "otherSameNameUnitsHere" },
  },
]);

export function registerFamilyStaticMightCards(): void {
  if (!hasCardDefinition(PETAL_PIXIE_ENTITY_ID)) {
    registerCard(PetalPixie);
  }
  if (!hasCardDefinition(SPIDERLING_ENTITY_ID)) {
    registerCard(Spiderling);
  }
}

registerFamilyStaticMightCards();
