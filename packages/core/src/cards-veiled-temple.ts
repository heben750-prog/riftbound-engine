import { getCardDefinition, registerBattlefieldCard, type CardDefinition, type TriggerTargetSpec } from "./carddefs.js";
import { readyGear } from "./effects.js";
import { detachCard, findBoardCard } from "./gear.js";
import { isEquipmentGear } from "./quick-draw.js";

export const VEILED_TEMPLE_ENTITY_ID = "Veiled Temple::Battlefield";

const ruleBasis =
  "core-20261009, sfd-221-221: 'When you conquer here, you may ready a friendly gear. " +
  "If it's an Equipment, you may detach it.' — 190.6.a / 190.6.d (controller and 'you'), " +
  "383.2.a / 383.4.c.2 / 473.2.a (conquer here), 383.3.a / 403.1 / 403.2 " +
  "(optional performance and detach decision at finalization), 355.9.a.1 / 355.9.b " +
  "(one friendly Board gear), 403.4 (insufficient legal choices), 359.3.e.5 (illegal target " +
  "at resolution), 416.1 (ready), 150.1 / 818.5 (Equipment), 436.1 / 436.1.a.1 / " +
  "436.2.a / 436.4 (detach; unattached no-op; inherit bearer's location).";

const FRIENDLY_GEAR: TriggerTargetSpec = {
  description: "a friendly gear",
  countMin: 1,
  countMax: 1,
  cardTypes: ["Gear"],
  isValid: (state, id, _chosen, controllerId) => {
    const gear = findBoardCard(state, id);
    return gear !== undefined && gear.cardType === "Gear" && gear.hidden !== true &&
      (gear.zone === "base" || gear.zone === "battlefield") && gear.controllerId === controllerId;
  },
  isValidForMode: (state, id, mode) => {
    const gear = findBoardCard(state, id);
    return mode === "ready" || (mode === "ready-and-detach" && gear !== undefined && isEquipmentGear(gear));
  },
};

export const VeiledTemple: CardDefinition = {
  entityId: VEILED_TEMPLE_ENTITY_ID,
  name: "Veiled Temple",
  cardType: "Battlefield",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Colorless" },
  targets: [],
  requires: ["triggered-ability", "targeting", "ready-gear", "gear-attach"],
  supportNotes: [],
  ruleBasis,
  resolve: () => {},
  triggeredAbilities: [{
    // The existing battlefield conquered predicate checks both "here" and the conquering controller.
    when: "conquered",
    optional: true,
    targets: [FRIENDLY_GEAR],
    modes: ["ready", "ready-and-detach"],
    ruleBasis,
    resolve: ({ state, item, log }) => {
      const id = item.targetInstanceIds[0];
      if (id === undefined || !FRIENDLY_GEAR.isValid(state, id, [], item.controllerId)) {
        log("Veiled Temple: chosen gear is no longer legal (359.3.e.5)");
        return;
      }
      const gear = findBoardCard(state, id)!;
      readyGear(state, id);
      if (item.chosenMode === "ready-and-detach" && isEquipmentGear(gear)) {
        detachCard(state, gear);
      }
    },
  }],
};

export function registerVeiledTemple(): void {
  if (getCardDefinition(VEILED_TEMPLE_ENTITY_ID) === undefined) {
    registerBattlefieldCard(VeiledTemple);
  }
}
