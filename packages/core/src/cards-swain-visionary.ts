import { declarativeCard } from "./card-effects-spec.js";
import { cardTypeOfLedgerInstance } from "./cards-jayce-brilliant-inventor.js";
import { visionAbility } from "./cards-vision.js";

const ruleBasis = "core-20261009 ven-065-166 / 473.2, 383.2.a, 817.1.b";

export const swainVisionary = declarativeCard({
  entityId: "Swain Visionary::Unit", name: "Swain, Visionary", cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Mind" }, targets: [], ruleBasis,
  requires: ["vision", "predict", "triggered-ability", "score-modification"],
  triggeredAbilities: [visionAbility("Swain, Visionary"), { when: "conquered", ruleBasis, condition: (state, source) => {
    const plays = state.players[source.controllerId].cardsPlayedThisTurn;
    const types = new Set(plays.filter(play => play.turnNumber === state.turnCount)
      .map(play => cardTypeOfLedgerInstance(state, play.instanceId)));
    return types.has("Unit") && types.has("Gear") && types.has("Spell");
  }, effects: [{ op: "gainPoints", who: "self", amount: 1 }] }],
}, []);
