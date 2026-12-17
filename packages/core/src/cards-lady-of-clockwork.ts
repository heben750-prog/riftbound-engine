import { isFaceUpGear } from "./unit-type.js";
import { registerCard } from "./carddefs.js";
import { finalizeChosenUnitGrant, resolveChosenUnitGrant } from "./chosen-unit-grant.js";
import { findBoardCard } from "./gear.js";

registerCard({
  entityId: "Lady of Clockwork::Legend",
  name: "Lady of Clockwork",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["triggered-ability", "targeting", "gear"],
  ruleBasis: "core-20261009: rad-145-167, Main Phase (316), optional paid choice (403–405), RAD rulings 05–07.",
  resolve: () => {},
  triggeredAbilities: [{
    when: "mainPhase",
    sourceZone: "legendZone",
    optional: true,
    costWithinInstruction: { kind: "energy", amount: 1 },
    targets: [{
      description: "a friendly gear",
      countMin: 1,
      countMax: 1,
      cardTypes: ["Gear"],
      isValid: (state, instanceId, _chosen, controllerId) => {
        const card = findBoardCard(state, instanceId);
        return isFaceUpGear(card) && card.controllerId === controllerId;
      },
    }],
    onFinalize: finalizeChosenUnitGrant,
    resolve: ({ state, item }) => resolveChosenUnitGrant(state, item),
    ruleBasis: "core-20261009: 143.5, 190.3, 323.7–12, 403.1.b.1, 479.2.",
  }],
});
