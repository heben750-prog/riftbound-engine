import { assertValidCostSnapshot, getCardDefinition, registerCardIfNeeded, type TargetSpec } from "./carddefs.js";
import { assignBaseMight, captureMoveLocations, drawCards, swapUnitLocations } from "./effects.js";
import { findBoardCard } from "./gear.js";
import { printedRegistrations } from "./p0a-registration.generated.js";
import { hasTemporary } from "./temporary.js";
import { CARD_PLAYED_TRIGGER_WHEN } from "./triggers.js";
import type { CardInstance, GameState } from "./types.js";
import { isFaceUpUnit } from "./unit-type.js";

const friendlyUnit: TargetSpec = {
  description: "a unit you control", countMin: 1, countMax: 1, sourceZones: ["board"], cardTypes: ["Unit"],
  isValid: (state, id, _chosen, player) => {
    const card = findBoardCard(state, id);
    return !!card && isFaceUpUnit(card) && card.controllerId === player;
  },
};

function differentLocation(first: CardInstance, second: CardInstance): boolean {
  return first.zone !== second.zone || (first.zone === "battlefield" && first.battlefieldIndex !== second.battlefieldIndex);
}

/** 359.3.f: the referenced physical card may already have left the Chain or Board. */
function playedCard(state: GameState, id: string): CardInstance | undefined {
  return state.chain.find(item => item.instanceId === id)?.card ??
    findBoardCard(state, id) ??
    state.players.flatMap(player => [player.base, player.hand, player.trash, player.banishment, player.mainDeck, player.championZone ? [player.championZone] : []]).flat()
      .find(card => card.instanceId === id);
}

export function registerMindExtras(): void {
  const smoke = printedRegistrations.find(row => row.entityId === "Smoke and Mirrors::Spell")!;
  registerCardIfNeeded("global", {
    entityId: smoke.entityId, name: smoke.name, cardType: "Spell", timing: ["action"], facedownPlay: { offFieldTargetIndices: [1] },
    cost: { energy: 2, powerAmount: 0, powerDomain: "Mind" },
    requires: ["hidden", "targeting", "move", "draw"],
    ruleBasis: `core-20261009: ${smoke.printingIdForText} / 355.9, 359.3.e.5, 446.3, 431, 811.1.d.2 — ${smoke.rulesText}`,
    targets: [friendlyUnit, { ...friendlyUnit, description: "another unit you control at a different location",
      isValidInGroupContext: (state, id, _group, allChosen) => {
        const first = findBoardCard(state, allChosen[0]!);
        const second = findBoardCard(state, id);
        return !!first && !!second && differentLocation(first, second);
      },
    }],
    resolvesIndependentInstructionsOnMistarget: true,
    onPlay: (state, _player, instance, targets) => {
      const item = state.chain.find(entry => entry.instanceId === instance)!;
      item.targetLocationSnapshots = captureMoveLocations(state, targets);
    },
    resolve: ({ state, item, rng }) => {
      const ids = item.targetInstanceIds;
      const units = ids.map(id => {
        const unit = findBoardCard(state, id);
        return unit && isFaceUpUnit(unit) && unit.controllerId === item.controllerId ? unit : undefined;
      });
      // 359.3.e.5: ignore an illegal half; the independent draw still resolves.
      if (units.some(unit => unit && hasTemporary(state, unit))) {
        const missing = (item.targetLocationSnapshots ?? []).flatMap((snapshot, index) =>
          units[index] ? [] : [{ ...snapshot, instanceId: ids[index]! }]);
        swapUnitLocations(state, item.controllerId, ids[0]!, ids[1]!, undefined, missing);
      }
      drawCards(state, item.controllerId, 1, rng);
    },
  });

  const guidebot = printedRegistrations.find(row => row.entityId === "Piltovan Guidebot::Unit")!;
  registerCardIfNeeded("rad", {
    entityId: guidebot.entityId, name: guidebot.name, cardType: "Unit",
    cost: { energy: 4, powerAmount: 0, powerDomain: "Mind" }, targets: [],
    requires: ["triggered-ability", "temporary-modifier"],
    ruleBasis: `core-20261009: ${guidebot.printingIdForText} / 383.3.a, 143.2, 317.2.c — ${guidebot.rulesText}`,
    resolve: () => {}, triggeredAbilities: [{
      when: CARD_PLAYED_TRIGGER_WHEN, optional: true,
      condition: (_state, source, event) => event?.kind === "cardPlayed" && event.playerId === source.controllerId,
      ruleBasis: "core-20261009: rad-057-167 / 383.3.a, 143.2, 317.2.c — optional assignment from the triggering card's Energy cost, not Energy paid.",
      resolve: ({ state, item }) => {
        const source = findBoardCard(state, item.instanceId);
        if (!source || !isFaceUpUnit(source)) return;
        const card = playedCard(state, item.triggerEventSourceInstanceId!);
        if (!card) throw new Error("Guidebot's triggering card is missing");
        const energy = card.costSnapshot === undefined ? getCardDefinition(card.entityId)?.cost.energy ?? card.energy
          : assertValidCostSnapshot(card.costSnapshot, "Guidebot triggering card").energy;
        if (energy === null || energy === undefined) throw new Error("Guidebot's triggering card has no Energy cost");
        assignBaseMight(state, source.instanceId, energy, "untilEndOfTurn", item.entityId, item.instanceId);
      },
    }],
  });
}
