import type { CardDefinition } from "./carddefs.js";
import type { MoveTax } from "./move-tax.js";

export const moveTaxGear = [{
  entityId: "Gravity Field::Gear", name: "Gravity Field", cardType: "Gear",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Mind" },
  opposingMoveCostHere: { energy: 1, powerAmount: 1, powerDomains: ["Universal"] },
  targets: [], requires: ["gear", "deploy", "deathknell", "draw"],
  supportNotes: [],
  ruleBasis: "core-20261009: rad-062-167 / 178.2.a / 204.4.c / 358.5 / 830.1.b / 808.1",
  resolve: () => {},
  triggeredAbilities: [{ when: "died", keyword: "deathknell", ruleBasis: "[Deathknell][>] Draw 1.", effects: [{ op: "draw", count: 1 }] }],
}] satisfies (CardDefinition & { opposingMoveCostHere: MoveTax })[];

export const moveTaxUnits = [{
  entityId: "Mageseeker Investigator::Unit", name: "Mageseeker Investigator", cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Order" },
  opposingMoveCostHere: { energy: 0, powerAmount: 1, powerDomains: ["Universal"], perUnitBeyondFirst: true },
  targets: [], requires: ["cost-modification"],
  ruleBasis: "core-20261009: unl-163-219 / 204.4.c, 359.3.e.5, 421. Opponents must pay :rb_rune_rainbow: for each unit beyond the first to move multiple units to my battlefield at the same time.",
  resolve: () => {},
}] satisfies (CardDefinition & { opposingMoveCostHere: MoveTax })[];
