import { getCardDefinition, registerBattlefieldCard, type CardDefinition } from "./carddefs.js";
import { exhaustEffect, healEffect } from "./effects.js";
import { recallUnitToBase } from "./gear.js";
import { registerReplacementEffect } from "./replacement.js";
import { payPower } from "./resources.js";
import { isFaceUpUnit } from "./unit-type.js";

export const ALTAR_OF_BLOOD_ENTITY_ID = "Altar of Blood::Battlefield";
const powerCost = 3;

export const AltarOfBlood: CardDefinition = {
  entityId: ALTAR_OF_BLOOD_ENTITY_ID,
  name: "Altar of Blood",
  cardType: "Battlefield",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Colorless" },
  targets: [],
  requires: ["replacement-effect", "power-payment", "heal", "exhaust"],
  supportNotes: [],
  ruleBasis: "core-20261009, unl-206-219. 369.1 / 370.1 / 370.1.a.1 / 370.1.c replace a qualifying kill " +
    "(429.1) before it happens. Combat includes the showdown and damage steps (466 / 467) through 468.7. " +
    "The unit's controller may pay three Power of any domain (135.2.e.5.a / 203.3 / 445.2). " +
    "Heal marked damage (419.1), exhaust (415.1 / 415.1.c) and recall to base (457 / 458.1).",
  resolve: () => {},
};

export function registerAltarOfBlood(): void {
  if (getCardDefinition(ALTAR_OF_BLOOD_ENTITY_ID) !== undefined) return;
  registerBattlefieldCard(AltarOfBlood);
  registerReplacementEffect({
    id: "altar-of-blood:pay-to-recall",
    sourceEntityId: ALTAR_OF_BLOOD_ENTITY_ID,
    optional: true,
    appliesTo: (state, event) => {
      if (event.kind !== "kill" || !isFaceUpUnit(event.card) || event.snapshot.zone !== "battlefield") return false;
      const field = event.snapshot.battlefieldIndex;
      if (field === undefined || state.battlefields[field]?.cardEntityId !== ALTAR_OF_BLOOD_ENTITY_ID) return false;
      const duringCombat = event.cause === "combat-damage" || state.activeShowdown?.combat === true || state.pendingCombatResume !== undefined;
      return duringCombat && payPower(structuredClone(state.players[event.snapshot.controllerId]), "Universal", powerCost);
    },
    replace: (state, event) => {
      if (event.kind !== "kill" || !payPower(state.players[event.snapshot.controllerId], "Universal", powerCost)) {
        throw new Error("Altar of Blood requires a payable kill replacement");
      }
      healEffect(state, event.card.instanceId);
      exhaustEffect(state, event.card.instanceId, event.snapshot.controllerId);
      recallUnitToBase(state, event.card);
    },
  });
}
