import { declarativeCard, implicitTarget } from "./card-effects-spec.js";
import { registerCardIfNeeded, type CardDefinition } from "./carddefs.js";
import { lookAtTriggeredAbility } from "./look-at-expression.js";
import { resolveChosenHandMove } from "./look-hand.js";
import { isUnitInstance } from "./unit-type.js";

const akaliSilent = declarativeCard({
  entityId: "Akali Silent::Unit", name: "Akali, Silent", cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Calm" }, targets: [],
  requires: ["triggered-ability", "temporary-modifier"],
  protections: [{ operation: "enemyChoice", outsideCombat: true }],
  ruleBasis:
    "core-20261009: ven-038-166 — 'I can't be chosen by enemy spells and abilities unless I'm in combat. " +
    "When I move to a battlefield, give me +2 :rb_might: this turn.' — 355.9 (enemy choice protection), " +
    "383.1 / 383.3.a (self Move to a battlefield), 143.2.c / 317.2.c (this-turn Might).",
  triggeredAbilities: [{
    when: "moved",
    filter: { event: "moved", relation: "self", battlefield: "any" },
    ruleBasis:
      "core-20261009: 383.1 / 383.3.a / 144 — 'When I move to a battlefield': " +
      "the mover is this source and the destination is a battlefield; 143.2.c / 317.2.c (+2 Might this turn).",
    effects: [{ op: "modifyMight", target: implicitTarget("self", "Akali, Silent: itself"), amount: 2, duration: "untilEndOfTurn" }],
  }],
}, []);

const riftHerald: CardDefinition = {
  entityId: "Rift Herald::Unit", name: "Rift Herald", cardType: "Unit",
  cost: { energy: 8, powerAmount: 1, powerDomain: "Order" }, targets: [],
  requires: ["triggered-ability", "look-deck", "recycle", "deathknell", "play-from-zone"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-179-219 — 'When I move to a battlefield, look at the top 3 cards of your Main Deck. " +
    "You may reveal a unit from among them and draw it. Recycle the rest. [Deathknell] Play a unit from " +
    "your hand to your base, ignoring its Energy cost.' — 383.1 / 144 (self Move), 437 (look), " +
    "425 / 431 / 417 (reveal, draw, recycle), 808.1 / 356.1 (Deathknell, Energy-only waiver).",
  resolve: () => {},
  triggeredAbilities: [
    {
      ...lookAtTriggeredAbility({
        sourceZone: "mainDeck", count: 3, filter: isUnitInstance, next: { kind: "chooseOne" },
        ruleBasis: "unl-179-219 / 437 / 425 / 431 / 417 — look at the top 3, may reveal and draw a unit, recycle the rest.",
      }, "played", "Rift Herald"),
      when: "moved",
      filter: { event: "moved", relation: "self", battlefield: "any" },
    },
    {
      when: "died", keyword: "deathknell",
      ruleBasis: "core-20261009: unl-179-219 / 808.1 / 356.1 — play a unit from your hand to base; waive Energy, pay Power.",
      handChoice: {
        owner: "self", description: "a unit from your hand", isEligible: isUnitInstance,
        ruleBasis: "core-20261009: unl-179-219 / 356.1 — mandatory unit play from hand, Energy ignored.",
        play: { from: "hand", destination: "base", ignore: "energy" },
      },
      resolve: resolveChosenHandMove,
    },
  ],
};

export function registerRelationParameterCards(): void {
  registerCardIfNeeded("global", akaliSilent);
  registerCardIfNeeded("global", riftHerald);
}
