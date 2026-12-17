import { playGearToken } from "./actions.js";
import { declarativeCard } from "./card-effects-spec.js";
import { registerCardIfNeeded } from "./carddefs.js";
import { findBoardGear, findUnit } from "./effects.js";
import { attachCardToUnit } from "./gear.js";
import { materializeTargetSelector } from "./spec-v2.js";

const friendly = materializeTargetSelector({ kind: "chosenUnit", controller: "self" });
const upToFourFriendly = { ...friendly, countMin: 0, countMax: 4 };
const faeBasis = "core-20261009 sfd-101-221 / 383.2 / 823 / 440.2 — buff up to four friendly units on play and play an exhausted Gold for each buff spent.";
const faeDragon = declarativeCard({
  entityId: "Fae Dragon::Unit", name: "Fae Dragon", cardType: "Unit",
  cost: { energy: 7, powerAmount: 1, powerDomain: "Body" }, targets: [],
  requires: ["triggered-ability", "targeting", "buff", "token-create"], ruleBasis: faeBasis,
  triggeredAbilities: [
    { when: "played", targets: [upToFourFriendly], effects: [{ op: "buff", target: upToFourFriendly }], ruleBasis: faeBasis },
    { when: "buffSpent", ruleBasis: faeBasis, resolve: ({ state, item }) => {
      playGearToken(state, { tokenEntityId: "Gold::Gear", controllerId: item.controllerId, location: "base", ready: false });
    } },
  ],
}, []);

const edgeBasis = "core-20261009 sfd-139-221 / 811.1.d / 459.1 / 434 / 818 — attach on facedown play at the original battlefield. Equip for one Chaos Power.";
const edgeOfNight = declarativeCard({
  entityId: "Edge of Night::Gear", name: "Edge of Night", cardType: "Gear",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Chaos" }, targets: [],
  requires: ["hidden", "triggered-ability", "targeting", "gear-attach"], ruleBasis: edgeBasis,
  gear: { equippable: true, mightBonus: 2, equipCost: { energy: 0, powerAmount: 1, powerDomain: "Chaos" } },
  triggeredAbilities: [{ when: "played", ruleBasis: edgeBasis, targets: [friendly],
    condition: (_state, _source, event) => event?.kind === "played" && event.fromFacedown === true,
    resolve: ({ state, item }) => {
      const gear = findBoardGear(state, item.instanceId);
      const target = findUnit(state, item.targetInstanceIds[0]!);
      if (gear && gear.boardObjectKey === item.triggerSourceObjectKey && target && !target.hidden &&
          target.controllerId === item.controllerId && target.zone === "battlefield" && target.battlefieldIndex === item.triggerEventBattlefieldIndex) {
        attachCardToUnit(state, gear, target, item.controllerId);
      }
    },
  }],
}, []);

export function registerD3Cards(): void {
  registerCardIfNeeded("global", edgeOfNight);
  registerCardIfNeeded("global", faeDragon);
}
