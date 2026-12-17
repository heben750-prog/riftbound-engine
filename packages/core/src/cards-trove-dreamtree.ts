import { registerActivatedAbilities } from "./activated.js";
import { declarativeCard } from "./card-effects-spec.js";
import { registerBattlefieldCard, registerCard } from "./carddefs.js";
import { drawCards } from "./effects.js";
import { channelRunes } from "./resources.js";

const trove = "Treasure Trove::Gear";
const troveRules = "core-20261009 ogn-186-298 / 383.2, 383.3.a, 429, 431, 431.2.a";
const treeRules = "core-20261009 ogn-292-298 / 355.7, 383.2, 383.3.a, 383.3.e.1, 431";

export function registerTreasureTrove(): void {
  registerCard(declarativeCard({
    entityId: trove, name: "Treasure Trove", cardType: "Gear",
    cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" }, targets: [], ruleBasis: troveRules,
    requires: ["triggered-ability", "draw", "channel-rune", "activated-ability", "power-payment", "exhaust", "kill"],
    triggeredAbilities: [{
      when: "zoneTransition", filter: { event: "zoneTransition", relation: "self", fromZone: "board" }, ruleBasis: troveRules,
      resolve: ({ state, item, rng }) => {
        drawCards(state, item.controllerId, 1, rng);
        if (!state.isGameOver) channelRunes(state, item.controllerId, 1, { arriveExhausted: true });
      },
    }],
  }, []));
  registerActivatedAbilities(trove, [{
    costPower: { amount: 1, domain: "Chaos" }, costExhaust: true, effects: [{ op: "killSource" }],
  }]);
}

export function registerDreamingTree(): void {
  registerBattlefieldCard(declarativeCard({
    entityId: "The Dreaming Tree::Battlefield", name: "The Dreaming Tree", cardType: "Battlefield",
    cost: { energy: 0, powerAmount: 0, powerDomain: "Colorless" }, targets: [], ruleBasis: treeRules,
    requires: ["chosen", "triggered-ability", "draw"],
    triggeredAbilities: [{
      when: "chosen", firstMatchingEventEachTurnPerPlayer: true, ruleBasis: treeRules,
      filter: { event: "chosen", relation: "friendly", subjectType: "Unit", choosingItemType: "spell", battlefield: "sameAsSource" },
      effects: [{ op: "draw", count: 1 }],
    }],
  }, []));
}
