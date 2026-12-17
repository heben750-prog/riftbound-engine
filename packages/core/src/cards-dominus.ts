import { grantActivatedAbility } from "./activated.js";
import type { CardDefinition } from "./carddefs.js";
import { effectiveMight, findUnit, modifyMight, readyUnit } from "./effects.js";
import { isUnitInstance } from "./unit-type.js";

export const Dominus: CardDefinition = {
  name: "Dominus", entityId: "Dominus::Spell", cardType: "Spell", timing: ["action"],
  cost: { energy: 4, powerAmount: 0, powerDomain: "Body", powerDomains: ["Body", "Fury"] },
  ruleBasis: "ven-142-166, 124.1, 391, 479.3 — This turn, double a unit's Might and give it '[A][A]: Ready me.'",
  requires: ["activated-ability", "temporary-modifier"],
  targets: [{ countMin: 1, countMax: 1, description: "a unit", isValid: (state, id) => {
    const unit = findUnit(state, id);
    return !!unit && !unit.hidden && isUnitInstance(unit) && (unit.zone === "base" || unit.zone === "battlefield");
  } }],
  grantsActivatedAbilities: [{ costPower: { amount: 2, domain: "Universal" }, effectText: "Ready me.",
    resolve: ({ state, instanceId, sourceObjectKey }) => {
      const unit = findUnit(state, instanceId);
      if (unit && unit.boardObjectKey === sourceObjectKey) readyUnit(state, instanceId);
    } }],
  resolve: ({ state, item }) => {
    const id = item.targetInstanceIds[0];
    if (!id || !Dominus.targets[0]!.isValid(state, id, [], item.controllerId)) return;
    const unit = findUnit(state, id)!;
    modifyMight(state, id, effectiveMight(state, unit), "untilEndOfTurn", item.entityId, item.instanceId);
    grantActivatedAbility(unit, Dominus.entityId, 0, "untilEndOfTurn");
  },
};
