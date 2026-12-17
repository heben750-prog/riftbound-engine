import { registerActivatedAbilities } from "./activated.js";
import { registerCardIfNeeded } from "./carddefs.js";
import { addEnergyEffect, addPowerEffect } from "./effects.js";

const permission = [{ op: "banishTopUntilNextEnding" }] as const;
const akaliRules = "rad-015-167 / rad-sp2-005 / 383.2.a, 430.2, 317.1";
const anvilRules = "rad-012-167 / RADFAQ-20261026-05 through 07 / 383.2, 317.1";

export function registerBanishedPermissionCards(): void {
  registerCardIfNeeded("rad", {
    entityId: "Akali::Unit", name: "Akali, Brash", cardType: "Unit", ruleBasis: akaliRules,
    cost: { energy: 5, powerAmount: 1, powerDomain: "Fury" }, targets: [],
    requires: ["triggered-ability", "move", "banish", "play-from-zone"], resolve: () => {},
    triggeredAbilities: [
      { when: "moved", nthTimeThisTurn: 1, addsResources: true, ruleBasis: akaliRules, resolve: ({ state, item }) => {
        addEnergyEffect(state, item.controllerId, 1);
        addPowerEffect(state, item.controllerId, "Universal", 1);
      } },
      { when: "moved", nthTimeThisTurn: 2, effects: permission, ruleBasis: akaliRules },
    ],
  });
  const anvil = "Runeblade Anvil::Gear";
  registerCardIfNeeded("rad", {
    entityId: anvil, name: "Runeblade Anvil", cardType: "Gear", ruleBasis: anvilRules,
    cost: { energy: 1, powerAmount: 0, powerDomain: "Chaos" }, targets: [],
    requires: ["triggered-ability", "activated-ability", "kill", "banish", "play-from-zone"], resolve: () => {},
    triggeredAbilities: [
      { when: "played", effects: permission, ruleBasis: anvilRules },
      { when: "zoneTransition", filter: { event: "zoneTransition", relation: "self", fromZone: "board" },
        effects: permission, ruleBasis: anvilRules },
    ],
  });
  registerActivatedAbilities(anvil, [{ costEnergy: 2, costPower: { amount: 1, domain: "Chaos" }, costExhaust: true,
    effects: [{ op: "killSource" }] }]);
}
