/**
 * R85 — Tryndamere Barbarian: "When I conquer after an attack, if you assigned
 * 5 or more excess damage to enemy units, you score 1 point."
 * 7 Energy / 2 Fury / Might 8.
 *
 * Seam (no core change): `excessDamageAssignedAtLeast` (carddefs.ts) reads the
 * 467.2.c.4 excess carried on the `conquered` Score event. combat.ts attaches
 * `excessAssigned` only for a combat Conquer, so "after an
 * attack" is structurally guaranteed: a non-combat Conquer (cleanup / timing)
 * never carries the key and the Condition is unmet. The Effect is effect-driven
 * scoring (473.1.a.1: no Final Point limit, no 470 ledger, no ScoredEvent) via
 * `gainPoints`; one trigger per Conquer event ⇒ at most +1.
 */
import type { CardDefinition } from "./carddefs.js";
import { excessDamageAssignedAtLeast, hasCardDefinition, registerCard } from "./carddefs.js";
import { gainPoints } from "./scoring.js";

export const TRYNDAMERE_BARBARIAN_ENTITY_ID = "Tryndamere Barbarian::Unit";

export const TryndamereBarbarian: CardDefinition = {
  entityId: TRYNDAMERE_BARBARIAN_ENTITY_ID,
  name: "Tryndamere Barbarian",
  cardType: "Unit",
  cost: { energy: 7, powerAmount: 2, powerDomain: "Fury" },
  targets: [],
  requires: ["triggered-ability", "score-modification"],
  supportNotes: [],
  ruleBasis:
    "When I conquer after an attack, if you assigned 5+ excess damage to enemy units, score 1 " +
    "(467.2.c.4, 473.2.a, 383.2.a.1, 473.1.a.1)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      condition: excessDamageAssignedAtLeast(5),
      ruleBasis: "467.2.c.4 / 473.2.a — excess >= 5 gate on a Conquer Effect; 473.1.a.1 score 1",
      resolve: (ctx) => {
        gainPoints(ctx.state, ctx.item.controllerId, 1);
        ctx.log("Tryndamere Barbarian: conquer with >= 5 excess damage; controller scores 1 point");
      },
    },
  ],
};

export function registerTryndamereBarbarian(): void {
  if (!hasCardDefinition(TRYNDAMERE_BARBARIAN_ENTITY_ID)) registerCard(TryndamereBarbarian);
}
