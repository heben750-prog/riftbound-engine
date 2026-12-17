/**
 * Round 20 Stream D — [Tank] representative card.
 *
 * Horns of the Dragon — ven-118-166 (Vendetta #118, Common, Order).
 * Unit. Printed text: "[Tank] (I must be assigned combat damage first.)"
 * Stats (pinned card snapshot): 6 Energy, 0 Power, 6 Might, Order.
 *
 * The keyword itself is the shared mechanism in tank.ts; combat.ts::
 * assignDamage applies the 815.1.b priority. This definition only registers
 * the printed play cost (6 Energy, no Power) and the entityId that tank.ts
 * recognises. It has no resolve behaviour and no triggered abilities.
 */
import type { CardDefinition } from "./carddefs.js";
import { registerCard, hasCardDefinition } from "./carddefs.js";

export const HornsOfTheDragon: CardDefinition = {
  entityId: "Horns of the Dragon::Unit",
  name: "Horns of the Dragon",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  // [Tank] is a passive keyword implemented globally (tank.ts + combat.ts).
  requires: ["tank"],
  supportNotes: [],
  ruleBasis:
    "ven-118-166; [Tank] = 815.1/815.1.b/815.1.c (must be assigned lethal " +
    "combat damage before any non-Tank unit with the same controller); " +
    "131.2 (6 Energy), 148.2 (Unit), 467.2.c.3 (lethal-first assignment).",
  resolve: () => {},
};

export function registerTankCards(): void {
  if (!hasCardDefinition(HornsOfTheDragon.entityId)) {
    registerCard(HornsOfTheDragon);
  }
}

registerTankCards();
