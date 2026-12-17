import { registerCardIfNeeded } from "./carddefs.js";
import { findUnit } from "./effects.js";
import { moveUnitToDestination } from "./primitives-prod-mv.js";
import type { GameState, PlayerId } from "./types.js";
import { isFaceUpUnit } from "./unit-type.js";

function openField(state: GameState, index: number): boolean {
  const field = state.battlefields[index];
  return field?.controllerId === null && !field.units.some(isFaceUpUnit);
}

function friendlyUnit(state: GameState, id: string, controller: PlayerId): boolean {
  const unit = findUnit(state, id);
  return unit?.controllerId === controller && (unit.zone === "base" || unit.zone === "battlefield") && isFaceUpUnit(unit);
}

export function registerPhysicalPayerCards(): void {
  registerCardIfNeeded("global", {
    entityId: "Bard Mercurial::Unit", name: "Bard, Mercurial", cardType: "Unit",
    cost: { energy: 4, powerAmount: 1, powerDomain: "Mind", additionalCost: { kind: "exhaust-legend", optional: true } },
    targets: [], requires: ["additional-cost", "exhaust", "triggered-ability", "targeting", "move", "power-payment"],
    ruleBasis: "core-20261009: sfd-079-221 / 357.2, 416.2", resolve: () => {},
    triggeredAbilities: [{ when: "played", optional: true, requiresBattlefieldChoice: true, battlefieldChoiceAllowed: openField,
      ruleBasis: "core-20261009: sfd-079-221 / 355.4, 355.10.d, 355.13, 383.4.a",
      condition: (_state, _source, event) => event?.kind === "played" && event.additionalCostPaid === true,
      targets: [{ description: "any number of your units", cardTypes: ["Unit"], countMin: 0, countMax: Number.MAX_SAFE_INTEGER,
        isValid: (state, id, _chosen, player) => friendlyUnit(state, id, player) }],
      resolve: ({ state, item }) => {
        const field = item.battlefieldChoice;
        if (field === undefined || !openField(state, field)) return;
        for (const id of item.targetInstanceIds) {
          if (friendlyUnit(state, id, item.controllerId)) moveUnitToDestination(state, id, field);
        }
      },
    }],
  });
  registerCardIfNeeded("global", {
    entityId: "Blade of the Ruined King::Gear", name: "Blade of the Ruined King", cardType: "Gear",
    cost: { energy: 3, powerAmount: 1, powerDomain: "Order" }, targets: [], resolve: () => {},
    gear: { mightBonus: 4, equipCost: { energy: 0, powerAmount: 1, powerDomain: "Order" },
      equipAdditionalCost: { kind: "kill-unit", optional: false } },
    requires: ["gear-attach", "kill", "power-payment"], ruleBasis: "core-20261009: sfd-178-221 / 357.2, 818.1.c.3",
  });
}
