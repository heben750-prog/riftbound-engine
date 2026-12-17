import { registerCard } from "./carddefs.js";
import { retainEach } from "./retain-each.js";

export function registerCataclysmCards(): void {
  registerCard({
    entityId: "Cataclysmic Duel::Spell", name: "Cataclysmic Duel", cardType: "Spell",
    cost: { energy: 8, powerDomain: "Body", powerAmount: 3 }, targets: [], requires: ["kill", "power-payment"], supportNotes: [],
    ruleBasis: "core-20261009: ven-090-166 / 355.10.e / 359.3.e / 429.2",
    resolve: retainEach({ chooser: "eachPlayer", pools: [{ zone: "board", cardType: "Unit", count: 1, scope: "controlled" }], disposition: "kill" }),
  });
  registerCard({
    entityId: "Divine Judgment::Spell", name: "Divine Judgment", cardType: "Spell",
    cost: { energy: 7, powerDomain: "Order", powerAmount: 2 }, targets: [], requires: ["recycle", "power-payment"], supportNotes: [],
    ruleBasis: "core-20261009: ogn-244-298 / 355.9.a.1 / 355.10.e / 417.1 / 417.4–5.a",
    resolve: retainEach({ chooser: "eachPlayer", pools: [
      { zone: "board", cardType: "Unit", count: 2, scope: "any" },
      { zone: "board", cardType: "Gear", count: 2, scope: "any" },
      { zone: "board", cardType: "Rune", count: 2, scope: "any" },
      { zone: "hand", count: 2 },
    ], disposition: "recycle" }),
  });
}
