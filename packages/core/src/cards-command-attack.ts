import type { CardDefinition, TargetSpec } from "./carddefs.js";
import { isDeployGear } from "./deploy.js";
import { findBoardCard } from "./gear.js";
import { lookAtCards, resolveLookAtCards } from "./look-at-expression.js";
import { moveGroupToChosenDestination } from "./move-destinations.js";

const friendlyDeployGear: TargetSpec = {
  description: "a friendly gear with Deploy", countMin: 1, countMax: 1,
  isValid: (state, id, _chosen, player) => {
    const card = findBoardCard(state, id);
    return !!card && !card.hidden && card.controllerId === player && isDeployGear(card);
  },
};

const lookFive = lookAtCards({
  sourceZone: "mainDeck", count: 5, filter: card => card.cardType === "Gear",
  next: { kind: "chooseOne" }, ruleBasis: "rad-033-167 / 417, 425, 431",
});

export const commandAttack: CardDefinition = {
  entityId: "Command: Attack::Spell", name: "Command: Attack", cardType: "Spell",
  cost: { energy: 1, powerAmount: 1, powerDomain: "Calm" }, targets: [],
  requires: ["targeting", "move", "look-deck", "reveal", "draw", "recycle"],
  ruleBasis: "core-20261009 / rad-033-167 / 355.3, 355.4.a, 421, 718.5.c, 830.1.b.2",
  moveDestinationAllowed: (_state, destination) => destination !== "base",
  modes: [
    { id: "move", targets: [friendlyDeployGear], requiresMoveDestination: true, resolve: moveGroupToChosenDestination(friendlyDeployGear) },
    { id: "look", targets: [], resolve: ctx => { resolveLookAtCards(ctx, lookFive); } },
  ],
  resolve: () => {},
};
