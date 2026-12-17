import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { playToken } from "./actions.js";
import { registerCardIfNeeded, type CardDefinition } from "./carddefs.js";
import { recycleCardsToOwnersDecks } from "./recycle.js";
import { trashSelector } from "./trash-target-selector.js";

const entityId = "Forge of the Future::Gear";
const targets = { kind: "trashCard", scope: "any", countMin: 0, countMax: 4 } as const;
const pool = trashSelector(targets);

const forge: CardDefinition = {
  entityId,
  name: "Forge of the Future",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Order" },
  gear: { mightBonus: 0, equipCost: { energy: 99, powerAmount: 0, powerDomain: "Order" }, equippable: false },
  targets: [],
  requires: ["activated-ability", "recycle", "triggered-ability", "token-create"],
  ruleBasis: "core-20261009: ogn-212-298, 052 (Main Deck cards), 203.1 (kill cost), 355.13 (up to four), 417 (recycle).",
  resolve: () => {},
  triggeredAbilities: [{
    when: "played",
    ruleBasis: "ogn-212-298: When you play this, play a 1 Might Recruit unit token at your base (383.4.a, 440.2, 187.1).",
    resolve: ({ state, item }) => {
      playToken(state, { specId: "Recruit::base", controllerId: item.controllerId, location: "base" });
    },
  }],
};

export function registerForgeOfTheFuture(): void {
  registerCardIfNeeded("global", forge);
  if (activatedAbilitiesOf(entityId).length) return;
  registerActivatedAbilities(entityId, [{
    effectText: "Kill this: Recycle up to 4 cards from trashes.",
    costKillSource: true,
    targets: [targets],
    resolve: ({ state, playerId, targetInstanceIds = [], rng }) => {
      const chosen = pool.remainingChosenIds(state, playerId, targetInstanceIds);
      if (chosen.length > 1 && !rng) throw new Error("Recycling multiple cards requires the resolution RNG");
      recycleCardsToOwnersDecks(state, chosen.length > 1 ? rng!.shuffle(chosen) : chosen);
    },
  }]);
}
