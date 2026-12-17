import type { CardDefinition } from "./carddefs.js";
import { scheduleDelayedEffect } from "./delayed-effect.js";

const ruleBasis = "unl-050-219 / 359.3.f.3.b / 391.2 / 393 / 403.1 — When I hold, at the start of your next Main Phase, you may move an enemy unit to this battlefield.";

export const Iascylla: CardDefinition = {
  entityId: "Iascylla::Unit", name: "Iascylla", cardType: "Unit",
  cost: { energy: 7, powerAmount: 1, powerDomain: "Calm" }, targets: [],
  requires: ["triggered-ability", "targeting", "move"], ruleBasis,
  resolve: () => {},
  triggeredAbilities: [{
    when: "held", captureEventBattlefield: "identity", ruleBasis,
    resolve: ({ state, item }) => {
      const { triggerEventBattlefieldIndex: battlefieldIndex, triggerEventBattlefieldEntityId: battlefieldEntityId } = item;
      if (battlefieldIndex === undefined || battlefieldEntityId === undefined) throw new Error("Hold is missing its battlefield");
      scheduleDelayedEffect(state, {
        when: "nextControllerMain", kind: "mayMoveEnemyToBattlefield", battlefieldIndex, battlefieldEntityId,
        controller: item.controllerId, sourceSpell: { entityId: item.entityId, instanceId: item.instanceId },
      });
    },
  }],
};
