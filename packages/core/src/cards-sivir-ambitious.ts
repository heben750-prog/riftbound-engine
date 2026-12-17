import { excessDamageAssignedAtLeast, registerCardIfNeeded, type TriggerTargetSpec } from "./carddefs.js";
import { dealDamage } from "./effects.js";
import { findBoardCard } from "./gear.js";
import { isFaceUpUnit } from "./unit-type.js";

const enemyUnit: TriggerTargetSpec = {
  description: "an enemy unit", countMin: 1, countMax: 1,
  isValid: (state, id, _chosen, controller) => {
    const unit = findBoardCard(state, id);
    return !!unit && isFaceUpUnit(unit) && unit.controllerId !== controller;
  },
};

export function registerSivirAmbitious(): void {
  const ruleBasis = "sfd-120-221 / 809.1, 473.2.a, 467.2.c.4, 418.6";
  registerCardIfNeeded("global", {
    entityId: "Sivir Ambitious::Unit", name: "Sivir, Ambitious", cardType: "Unit", ruleBasis,
    cost: { energy: 6, powerAmount: 3, powerDomain: "Body" }, targets: [],
    requires: ["deflect", "triggered-ability", "targeting", "damage"], resolve: () => {},
    triggeredAbilities: [{
      when: "conquered", condition: excessDamageAssignedAtLeast(5), optional: true, targets: [enemyUnit], ruleBasis,
      resolve: ({ state, item }) => {
        const target = item.targetInstanceIds[0];
        if (target === undefined || !enemyUnit.isValid(state, target, [], item.controllerId)) return;
        if (item.excessAssigned === undefined) throw new Error("Combat Conquer trigger is missing its excess assignment");
        dealDamage(state, {
          sourceObjectId: `${item.instanceId}#ability${item.triggerAbilityIndex}`, sourceType: "ability",
          responsiblePlayerId: item.controllerId, originatingEffectId: item.entityId,
          targetUnitId: target, baseAmount: item.excessAssigned, damageProperties: {},
        });
      },
    }],
  });
}
