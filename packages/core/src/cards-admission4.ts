// packages/core/src/cards-admission4.ts
// ADMISSION4 lane — registration of SLICE-T8 stubs whose printed clause maps onto existing primitives
// (class A: existing composition). Anything needing new engine semantics is class D and stays
// UNREGISTERED here — no fake definitions, no card-name special cases in engine code.
//
// Jae Medarda (sfd-142-221) — "When you choose me with a spell, draw 1." — CLASS A, REGISTERED.
//   Mapping: `chosen` event (355.7, emitChosenEvents, source-SELF: triggers.ts conditionFulfilled
//   `chosen` branch) + condition on the event's `choosingItemType === "spell"` (the event carries the
//   choosing Chain item type, triggers.ts emitChosenEvents) + `draw` op (431, self).
//


import type { CardDefinition, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { GameState } from "./types.js";

export const JAE_MEDARDA_ENTITY_ID = "Jae Medarda::Unit";
export { SPIRIT_WHEEL_ENTITY_ID, SpiritWheel } from "./cards-spirit-wheel.js";

export const JaeMedarda: CardDefinition = {
  entityId: JAE_MEDARDA_ENTITY_ID,
  name: "Jae Medarda",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 2, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "chosen"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: sfd-142-221 Jae Medarda — 'When you choose me with a spell, draw 1.' — 355.7 (choose = " +
    "Targeted; the chosen subject is Jae, source-SELF), 355.5 / 355.8 (choice made when the spell is put on " +
    "the Chain), 383.2.c.1 (source is on the Board), 431 (draw 1 for you).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "chosen",
      condition: (_state: GameState, _source, event) =>
        event !== undefined && event.kind === "chosen" && event.choosingItemType === "spell",
      ruleBasis:
        "core-20261009: sfd-142-221 — 'When you choose me with a spell, draw 1.' — 355.7 / 355.5 (chosen by a " +
        "spell Chain item), 431 (draw 1).",
      effects: [{ op: "draw", count: 1 }],
    } as TriggeredAbilityDefinition,
  ],
};

/** Idempotent production registration. Called once from cards-real.ts (ADMISSION4 lane). */
export function registerAdmission4All(): void {
  if (!hasCardDefinition(JaeMedarda.entityId)) registerCard(JaeMedarda);
}
