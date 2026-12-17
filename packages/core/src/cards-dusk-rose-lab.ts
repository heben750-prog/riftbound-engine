import { getCardDefinition, registerBattlefieldCard, type CardDefinition, type TriggerTargetSpec } from "./carddefs.js";
import { destroyUnitEffect, drawCards } from "./effects.js";
import { findBoardInstance, isAtSourceBattlefield } from "./triggers.js";
import { isUnitInstance } from "./unit-type.js";

export const DUSK_ROSE_LAB_ENTITY_ID = "Dusk Rose Lab::Battlefield";

const ruleBasis =
  "core-20261009, unl-209-219: 'At the start of your Beginning Phase, you may kill a unit you control here to draw 1. " +
  "(This happens before scoring.)' — 315.2.a / 315.2.a.1 (Beginning Step), 190.6.a / 190.6.d ('your' = controller), " +
  "383.2.a (trigger condition), 383.3.a / 403.1 (optional finalization), 403.2 / 355.9.a.1 / 355.9.b " +
  "(choose a friendly Board unit here), 403.4 (insufficient legal choices), 359.3.e.5 (illegal target on resolution), " +
  "429.1 / 429.2 (Kill), " +
  "414.1 / 414.1.a (draw from Main Deck). Beginning precedes the Scoring Step (315.2.b).";

const UNIT_YOU_CONTROL_HERE: TriggerTargetSpec = {
  description: "a unit you control here",
  countMin: 1,
  countMax: 1,
  sourceZones: ["battlefield"],
  scopeToSourceBattlefield: true,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findBoardInstance(state, instanceId);
    return unit !== undefined && isUnitInstance(unit) && unit.hidden !== true &&
      unit.zone === "battlefield" && unit.controllerId === controllerId;
  },
};

export const DuskRoseLab: CardDefinition = {
  entityId: DUSK_ROSE_LAB_ENTITY_ID,
  name: "Dusk Rose Lab",
  cardType: "Battlefield",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Colorless" },
  targets: [],
  requires: ["triggered-ability", "targeting", "kill", "draw"],
  supportNotes: [],
  ruleBasis,
  resolve: () => {},
  triggeredAbilities: [{
    when: "beginningPhase",
    optional: true,
    targets: [UNIT_YOU_CONTROL_HERE],
    ruleBasis,
    resolve: ({ state, item, rng, log }) => {
      const targetId = item.targetInstanceIds[0];
      if (targetId === undefined || !UNIT_YOU_CONTROL_HERE.isValid(state, targetId, [], item.controllerId) ||
          !isAtSourceBattlefield(state, targetId, item.instanceId)) {
        log("Dusk Rose Lab: chosen unit is no longer legal here — no kill or draw (359.3.e.5)");
        return;
      }
      // As in Hidden Blade, perform the Kill instruction and its draw in the same resolution.
      // The existing Beginning Step already settles this ability before scoring (315.2.a / 315.2.b).
      const outcome = destroyUnitEffect(state, targetId);
      drawCards(state, item.controllerId, 1, rng);
      log(`Dusk Rose Lab: kill ${targetId} -> ${outcome}; player ${item.controllerId} draws 1`);
    },
  }],
};

export function registerDuskRoseLab(): void {
  if (getCardDefinition(DUSK_ROSE_LAB_ENTITY_ID) === undefined) {
    registerBattlefieldCard(DuskRoseLab);
  }
}
