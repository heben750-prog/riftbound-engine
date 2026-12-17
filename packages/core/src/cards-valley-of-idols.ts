import { buffUnit } from "./buffs.js";
import { getCardDefinition, registerBattlefieldCard, type CardDefinition } from "./carddefs.js";
import { findBoardCard } from "./gear.js";
import { appliedByItem } from "./seam-events-s1.js";
import { UNIT_PLAYED_TRIGGER_WHEN } from "./triggers.js";

export const VALLEY_OF_IDOLS_ENTITY_ID = "Valley of Idols::Battlefield";

const ruleBasis =
  "core-20261009, unl-218-219: 'When a player plays a unit here' (383.2.a / 383.4.a), " +
  "'they may pay :rb_energy_1:' (190.6.c / 383.3.a / 403.1.b.1 / 405.1), 'to [Buff] it' " +
  "(427.1.b.1: 'If the unit already has a Buff Counter on it, it does not get another one.').";

export const ValleyOfIdols: CardDefinition = {
  entityId: VALLEY_OF_IDOLS_ENTITY_ID,
  name: "Valley of Idols",
  cardType: "Battlefield",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Colorless" },
  targets: [],
  requires: ["triggered-ability", "energy-payment"],
  supportNotes: [],
  ruleBasis,
  resolve: () => {},
  triggeredAbilities: [{
    when: UNIT_PLAYED_TRIGGER_WHEN,
    battlefieldUnitPlayed: true,
    cost: { energy: 1, powerAmount: 0, powerDomain: "Colorless" },
    ruleBasis,
    resolve: ({ state, item, log }) => {
      const unitId = item.triggerEventSourceInstanceId;
      if (unitId === undefined || !findBoardCard(state, unitId)) {
        log("Valley of Idols: the played unit has left the board");
        return;
      }
      const buffed = buffUnit(state, unitId, appliedByItem(item));
      log(`Valley of Idols: ${unitId} ${buffed ? "gained a +1 Might buff" : "already has a buff"}`);
    },
  }],
};

export function registerValleyOfIdols(): void {
  if (getCardDefinition(VALLEY_OF_IDOLS_ENTITY_ID) === undefined) {
    registerBattlefieldCard(ValleyOfIdols);
  }
}
