import type { CardDefinition } from "./carddefs.js";
import { placeOneOnMainDeck } from "./deck-manipulation.js";
import { drawCards } from "./effects.js";
import { handSelector } from "./hand-selector.js";
import { UNIT_DIED_TRIGGER_WHEN } from "./triggers.js";

export const AltarOfMemories: CardDefinition = {
  entityId: "Altar of Memories::Gear",
  name: "Altar of Memories",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Order" },
  gear: { mightBonus: 0, equipCost: { energy: 99, powerAmount: 0, powerDomain: "Order" }, equippable: false },
  targets: [],
  requires: ["triggered-ability", "exhaust", "draw", "deck-manipulation"],
  ruleBasis: "core-20261009: sfd-169-221, 383.3.a (controller at death), 403.1.b.1 (optional exhaust), 431 (draw), 108.7 (private hand).",
  resolve: () => {},
  triggeredAbilities: [{
    when: UNIT_DIED_TRIGGER_WHEN,
    condition: (_state, source, event) => event?.kind === "unitDied" && event.playerId === source.controllerId,
    optional: true,
    costWithinInstruction: { kind: "exhaustSelf" },
    ruleBasis: "core-20261009: sfd-169-221, 158.1 (draw first, then choose from the resulting hand).",
    resolve: ({ state, item, rng }) => { drawCards(state, item.controllerId, 1, rng); },
    thenChooseFromHand: {
      selector: handSelector({ countMin: 1, countMax: 1 }),
      effect: { top: placeOneOnMainDeck("controller", "top"), bottom: placeOneOnMainDeck("controller", "bottom") },
    },
  }],
};
