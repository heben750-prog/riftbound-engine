import { declarativeCard } from "./card-effects-spec.js";
import { registerCardIfNeeded } from "./carddefs.js";
import { beginDiscard, DiscardPauseSignal } from "./discard.js";
import { drawCards } from "./effects.js";

export function registerEzrealProdigy(): void {
  const ruleBasis = "ven-sp5-006 / 383.4.a / 423 / 431 / 356.2.b / 445 — discard 1, then draw 2. Optional additional costs cost one Energy or one rainbow Power less.";
  registerCardIfNeeded("global", declarativeCard({
    entityId: "Ezreal Prodigy::Unit", name: "Ezreal, Prodigy", cardType: "Unit", targets: [],
    cost: { energy: 3, powerAmount: 1, powerDomain: "Chaos" }, optionalCostDiscount: "energy-or-rainbow",
    requires: ["triggered-ability", "discard", "draw", "cost-modification"], ruleBasis,
    triggeredAbilities: [{ when: "played", ruleBasis, resolve: ({ state, item, rng }) => {
      if (!item.discardAnswered && beginDiscard(state, item.chainItemId, item.controllerId, 1)) throw new DiscardPauseSignal();
      drawCards(state, item.controllerId, 2, rng);
    } }],
  }, []));
}
