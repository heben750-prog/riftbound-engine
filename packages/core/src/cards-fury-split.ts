import { declarativeCard } from "./card-effects-spec.js";
import { registerCard, registerCardIfNeeded, type TriggerTargetSpec } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { DiscardPauseSignal } from "./discard.js";
import { dealDamage, exhaustEffect, findUnit, healEffect, moveCardToZone } from "./effects.js";
import { battlefieldUnitOf } from "./primitives-prod-mt.js";
import { beginSplit, forcedSplitAllocation, isForcedSplit } from "./split-damage.js";
import { splitTotalWithBonus } from "./bonus-damage.js";
import { isAccelerateCard, registerAccelerateCost } from "./accelerate.js";
import { recallUnitToBase } from "./gear.js";
import { registerReplacementEffect } from "./replacement-dispatch.js";
import { isFaceUpUnit } from "./unit-type.js";

const enemiesHere: TriggerTargetSpec = {
  description: "any number of enemy units here, up to the damage available", countMin: 0,
  countMax: Number.MAX_SAFE_INTEGER, scopeToSourceBattlefield: true,
  isValid: (state, id, chosen, controller) => {
    const unit = battlefieldUnitOf(state, id);
    // 355.14.c / 715.3: Bonus Damage increases the target limit as well as the split total.
    return unit !== undefined && unit.controllerId !== controller && chosen.length < splitTotalWithBonus(state, {
      sourceObjectId: "Volibear Furious::Unit", sourceType: "ability", responsiblePlayerId: controller,
      originatingEffectId: "Volibear Furious::Unit", targetUnitId: id, baseAmount: 5,
    }, 5);
  },
};
const ruleBasis = "core-20261009: ogn-041-298 / 383.4.e.2, 355.9, 355.10.a, 355.14, 418.6 — When I attack, deal 5 damage split among any number of enemy units here.";

export function registerFurySplit(): void {
  registerCard(declarativeCard({
    entityId: "Volibear Furious::Unit", name: "Volibear, Furious", cardType: "Unit",
    cost: { energy: 10, powerAmount: 2, powerDomain: "Fury" }, targets: [],
    requires: ["deflect", "triggered-ability", "targeting", "damage"], ruleBasis,
    triggeredAbilities: [{ when: "attacked", targets: [enemiesHere], ruleBasis, resolve: ({ state, item }) => {
      // 355.14: targets are chosen at finalization; allocation is chosen at resolution.
      const source = battlefieldUnitOf(state, item.instanceId);
      const legal = item.targetInstanceIds.filter(id => {
        const unit = battlefieldUnitOf(state, id);
        return source && unit && unit.controllerId !== item.controllerId && unit.battlefieldIndex === source.battlefieldIndex;
      });
      if (!legal.length) return;
      const damage = { sourceObjectId: item.instanceId, sourceType: "ability" as const,
        responsiblePlayerId: item.controllerId, originatingEffectId: item.entityId, targetUnitId: legal[0]!, baseAmount: 5 };
      const total = splitTotalWithBonus(state, damage, 5);
      let allocation = item.splitAllocation;
      if (!item.splitAnswered) {
        if (isForcedSplit(total, legal.length)) allocation = forcedSplitAllocation(total, legal);
        else {
          beginSplit(state, item.chainItemId, item.controllerId, item.instanceId, total, legal);
          throw new DiscardPauseSignal();
        }
      }
      for (const id of legal) {
        const share = allocation?.[id];
        if (share !== undefined) dealDamage(state, { ...damage, targetUnitId: id, baseAmount: share,
          splitShare: true, damageProperties: {} });
      }
    } }],
  }, []));
}

/** rad-021-167: bind the effective split owner, using native activation costs
 * and the existing instructed-play continuation for the new board object. */
export function registerEkkoRevolutionary(): void {
  const entityId = "Ekko Revolutionary::Unit";
  registerCardIfNeeded("rad", {
    entityId, name: "Ekko, Revolutionary", cardType: "Unit",
    cost: { energy: 5, powerAmount: 1, powerDomain: "Fury" }, targets: [],
    entersReady: true, requires: ["ready", "assault", "activated-ability", "discard-cost", "banish", "play-from-zone"],
    ruleBasis: "core-20261009: rad-021-167 / 359.2, 806, 416, 423, 428, 420 — enter ready; Assault; Action exhaust, discard 1 and pay 1 Energy + 1 Fury to banish then play me to base ignoring cost.",
    resolve: () => {},
  });
  if (activatedAbilitiesOf(entityId).length) return;
  registerActivatedAbilities(entityId, [{
    actionTimed: true, snapshotSourceObject: true, costExhaust: true, costEnergy: 1, costPower: { amount: 1, domain: "Fury" },
    costDiscardFromHand: { count: 1, types: ["Unit", "Gear", "Spell"] },
    resolve: ({ state, instanceId, sourceObjectKey, chainItemId, playerId }) => {
      const item = state.chain.find(entry => entry.chainItemId === chainItemId);
      if (!item) throw new Error("Ekko Revolutionary requires its activated Chain item");
      const source = findUnit(state, instanceId);
      if (!source || (sourceObjectKey !== undefined && source.boardObjectKey !== sourceObjectKey)) return;
      moveCardToZone(state, source, "banishment");
      item.instructedPlays = [{ chooser: playerId, candidates: [{ instanceId, owner: source.ownerId }],
        instruction: { from: "banishment", destination: "base", ignore: "all" } }];
    },
  }]);
}

/** rad-020-167: the elected kill is payment, with its own replacement window. */
export function registerMordekaiserTwiceSlain(): void {
  const entityId = "Mordekaiser Twice Slain::Unit";
  const effectId = "mordekaiser-twice-slain";
  registerCardIfNeeded("rad", {
    entityId, name: "Mordekaiser, Twice Slain", cardType: "Unit", targets: [],
    cost: { energy: 7, powerAmount: 1, powerDomain: "Fury" },
    requires: ["accelerate", "assault", "replacement-effect", "kill", "heal", "exhaust", "recall"],
    ruleBasis: "core-20261009: rad-020-167 / 002, 357.2.a, 369-372, 429, 419, 415, 456-458 — Once each turn, if I would die, you may kill a friendly unit to heal me, exhaust me, and recall me instead.",
    resolve: () => {},
  });
  if (!isAccelerateCard(entityId)) registerAccelerateCost(entityId, { energy: 1, powerDomain: "Fury" });
  // The existing turn ledger is cleared at the Expiration Step. Board identity
  // distinguishes separate copies and a newly played object from an old one.
  const useKey = (card: { instanceId: string; boardObjectKey?: string }) =>
    `replacement:${effectId}:${card.instanceId}:${card.boardObjectKey ?? ""}`;
  registerReplacementEffect({
    id: effectId, sourceEntityId: entityId, optional: true, costKillFriendlyUnit: true,
    appliesTo: (state, event) => event.kind === "kill" && event.card.entityId === entityId &&
      isFaceUpUnit(event.card) && !state.triggerPerformances?.[useKey(event.card)],
    candidateKeys: (_state, event) => event.kind === "kill" ? [event.card.instanceId] : [],
    onPayKillCost: (state, event) => { (state.triggerPerformances ??= {})[useKey(event.card)] = 1; },
    replace: (state, event) => {
      if (event.kind !== "kill") throw new Error("Mordekaiser requires a pending kill");
      healEffect(state, event.card.instanceId);
      exhaustEffect(state, event.card.instanceId, event.card.controllerId);
      recallUnitToBase(state, event.card);
    },
  });
}
