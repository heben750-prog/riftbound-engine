import { registerCardIfNeeded, type TriggeredAbilityDefinition } from "./carddefs.js";
import { DAISY_TAGS, friendlyDaisyTagSet } from "./cost-modification.js";
import { gainPoints } from "./points.js";

const ruleBasis = "unl-177-219 / 355.1, 473.2.a–b. Choose a tag as you play me. When I conquer or hold, score 1 point if your units have all four tags.";

function scoreWithAllTags(when: "conquered" | "held"): TriggeredAbilityDefinition {
  return {
    when, pairedScoreTrigger: true, ruleBasis,
    resolve: ({ state, item }) => {
      if (friendlyDaisyTagSet(state, item.controllerId, true).size === DAISY_TAGS.size) {
        gainPoints(state, item.controllerId, 1);
      }
    },
  };
}

export function registerIvernFriendToAll(): void {
  registerCardIfNeeded("global", {
    entityId: "Ivern Friend to All::Unit", name: "Ivern, Friend to All", cardType: "Unit",
    cost: { energy: 6, powerAmount: 0, powerDomain: "Order" }, targets: [], requires: ["triggered-ability", "score-modification"],
    playTimeChoices: [{ kind: "name-tag", id: "name-tag", optional: false, gainOneOf: [...DAISY_TAGS] }],
    triggeredAbilities: [scoreWithAllTags("conquered"), scoreWithAllTags("held")],
    ruleBasis, resolve: () => {},
  });
}
