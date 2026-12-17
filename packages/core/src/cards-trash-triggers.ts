import { declarativeCard } from "./card-effects-spec.js";
import { getCardDefinition, registerCardIfNeeded, type CostSpec, type TargetSpec, type TriggeredAbilityDefinition } from "./carddefs.js";
import { findUnit, moveCardToZone } from "./effects.js";
import { trashSourceInstance } from "./trash-source.js";
import { CARD_PLAYED_TRIGGER_WHEN } from "./triggers.js";
import { isFaceUpUnit } from "./unit-type.js";

const unit: TargetSpec = { description: "a unit", countMin: 1, countMax: 1, isValid: (state, id) => {
  const card = findUnit(state, id);
  return !!card && isFaceUpUnit(card);
} };

function playFromTrash(ruleBasis: string, alternateCost: CostSpec, banishAfterPlay = false): TriggeredAbilityDefinition {
  return {
    ruleBasis, sourceZone: "trash", when: CARD_PLAYED_TRIGGER_WHEN, optional: true,
    condition: (_state, source, event) => event?.kind === "cardPlayed" && event.playerId === source.controllerId &&
      (getCardDefinition(event.entityId)?.cost.energy ?? event.energyCost) >= 7,
    resolve: ({ state, item }) => {
      const card = trashSourceInstance(state, item.controllerId, item.instanceId, item.triggerSourceObjectKey);
      if (!card) return;
      item.instructedPlays = [{ chooser: item.controllerId, candidates: [{ owner: card.ownerId, instanceId: card.instanceId }],
        instruction: { from: "trash", destination: "ordinary", alternateCost,
          ...(banishAfterPlay && { exitReplacement: { destination: "banishment", sourceKey: item.chainItemId, sourceEntityId: item.entityId } }) } }];
    },
  };
}

export function registerRadTrashTriggers(): void {
  registerCardIfNeeded("rad", declarativeCard({
    entityId: "Forbidden Technique::Spell", name: "Forbidden Technique", cardType: "Spell", ruleBasis: "rad-010-167 / RADERRATA-20261009-03",
    cost: { energy: 2, powerAmount: 0, powerDomain: "Fury" }, targets: [unit], requires: ["triggered-ability", "play-from-zone", "ready"],
    triggeredAbilities: [playFromTrash("rad-010-167", { energy: 1, powerAmount: 2, powerDomain: "Fury" }, true)],
  }, [{ op: "ready", target: unit }]));
  registerCardIfNeeded("rad", {
    entityId: "Meticulous Restorationist::Unit", name: "Meticulous Restorationist", cardType: "Unit", ruleBasis: "rad-120-167 / RADFAQ-20261026-03",
    cost: { energy: 2, powerAmount: 0, powerDomain: "Order" }, targets: [], requires: ["triggered-ability", "play-from-zone"], resolve: () => {},
    triggeredAbilities: [playFromTrash("rad-120-167", { energy: 0, powerAmount: 1, powerDomain: "Order" })],
  });
}

export function registerRocketTrashTrigger(): void {
  registerCardIfNeeded("global", declarativeCard({
    entityId: "Super Mega Death Rocket::Spell", name: "Super Mega Death Rocket!, Jinx", cardType: "Spell", ruleBasis: "ogn-252-298",
    cost: { energy: 4, powerAmount: 1, powerDomain: "Chaos", powerDomains: ["Chaos", "Fury"] }, targets: [unit], requires: ["triggered-ability", "discard", "damage"],
    triggeredAbilities: [{ sourceZone: "trash", when: "conquered", optional: true, costWithinInstruction: { kind: "discard", discardHand: 1 },
      ruleBasis: "ogn-252-298 / 403.1", resolve: ({ state, item }) => {
        const card = trashSourceInstance(state, item.controllerId, item.instanceId, item.triggerSourceObjectKey);
        if (card) moveCardToZone(state, card, "hand");
      } }],
  }, [{ op: "dealDamage", target: unit, amount: 5 }]));
}
