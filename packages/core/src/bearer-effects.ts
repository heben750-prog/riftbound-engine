import type { TriggeredAbilityDefinition } from "./carddefs.js";
import { playToken } from "./actions.js";
import { dealDamage, findUnit } from "./effects.js";
import { isFaceUpUnit } from "./unit-type.js";

export function moveTokenHere(specId: string): TriggeredAbilityDefinition {
  return {
    when: "moved", appendedToBearer: true,
    ruleBasis: "136.2.c, 359.3.f.2: play the token at the bearer's location.",
    resolve: ({ state, item }) => {
      const bearer = findUnit(state, item.triggerBearerInstanceId!);
      const location = bearer?.zone === "base" ? "base" : bearer?.battlefieldIndex;
      if (location !== undefined) {
        playToken(state, { specId, controllerId: item.controllerId, location });
      }
    },
  };
}

export function combatDamageHere(amount: number): TriggeredAbilityDefinition[] {
  return (["attacked", "defend"] as const).map(when => ({
    when, appendedToBearer: true,
    ruleBasis: "136.2.c, 359.3.f.2, 383.4.e: the bearer attacks or defends. Choose an enemy unit here.",
    targets: [{ description: "an enemy unit here", countMin: 1, countMax: 1, scopeToSourceBattlefield: true,
      isValid(state, instanceId, _chosen, controllerId) {
        const target = findUnit(state, instanceId);
        return !!target && isFaceUpUnit(target) && target.zone === "battlefield" && target.controllerId !== controllerId;
      } }],
    resolve: ({ state, item }) => {
      const bearer = findUnit(state, item.triggerBearerInstanceId!);
      const target = findUnit(state, item.targetInstanceIds[0]!);
      if (bearer?.zone !== "battlefield" || !target || !isFaceUpUnit(target) || target.zone !== "battlefield" ||
          target.battlefieldIndex !== bearer.battlefieldIndex || target.controllerId === item.controllerId) return;
      dealDamage(state, { sourceObjectId: bearer.instanceId, sourceType: "ability", responsiblePlayerId: item.controllerId,
        targetUnitId: target.instanceId, baseAmount: amount, damageProperties: {}, originatingEffectId: item.entityId });
    },
  }));
}
