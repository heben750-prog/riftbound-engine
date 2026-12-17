import { registerBattlefieldCard, type CardDefinition } from "./carddefs.js";
import { SHOWDOWN_BEGAN_TRIGGER_WHEN } from "./triggers.js";
import { addEnergyEffect } from "./effects.js";

const battlefield = {
  cardType: "Battlefield", cost: { energy: 0, powerAmount: 0, powerDomain: "Colorless" },
  targets: [], supportNotes: [], resolve: () => {},
} satisfies Partial<CardDefinition>;

export function registerRisenAltarAndThreshold(): void {
  registerBattlefieldCard({
    ...battlefield, entityId: "Risen Altar::Battlefield", name: "Risen Altar",
    activatedDiscountHere: { keyword: "empower", sourceType: "Unit", friendlyOnly: true, energyOrPower: 1 },
    requires: ["empower"], ruleBasis: "core-20261009, ven-163-166, 190.6 / 356.4.c / 827.1.c.3",
  });
  registerBattlefieldCard({
    ...battlefield, entityId: "Threshold of the Gray::Battlefield", name: "Threshold of the Gray",
    requires: ["triggered-ability", "add-energy"], ruleBasis: "core-20261009, ven-166-166, 166 / 430.2 / 466.2.b",
    triggeredAbilities: [{
      when: SHOWDOWN_BEGAN_TRIGGER_WHEN, beginning: "combat", addsResources: true,
      ruleBasis: "core-20261009, 464 / 466.1 / 466.2.b / 430.2, each of the two combatants Adds one Energy",
      resolve: ({ state }) => {
        const combat = state.battlefields[state.activeShowdown!.battlefieldIndex]!;
        addEnergyEffect(state, combat.attackerId!, 1);
        addEnergyEffect(state, combat.defenderId!, 1);
      },
    }],
  });
}
