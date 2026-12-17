import { registerCardIfNeeded, type TargetSpec } from "./carddefs.js";
import { drawCards, moveOrigin, moveUnitByEffect, targetRestrictionViolation } from "./effects.js";
import { armGearCopyChoice, attachCardToUnit, findBoardCard } from "./gear.js";
import { legalMoveDestinationsFor } from "./move-destinations.js";
import { isEquipmentGear } from "./quick-draw.js";
import { materializeTargetSelector } from "./spec-v2.js";
import { watchThisTurn } from "./turn-event-listener.js";
import type { ChainItem, GameState } from "./types.js";

const friendly = materializeTargetSelector({ kind: "chosenUnit", controller: "self" });
const equipment: TargetSpec = {
  description: "up to one Equipment with the same controller", countMin: 0, countMax: 1, cardTypes: ["Gear"],
  isValid: (state, id, _chosen, controller) => {
    const card = findBoardCard(state, id);
    return !!card && !card.hidden && isEquipmentGear(card) && card.controllerId === controller;
  },
};

function boardTarget(state: GameState, item: ChainItem, index: number, spec: TargetSpec) {
  const id = item.targetInstanceIds[index];
  if (!id || !spec.isValid(state, id, [], item.controllerId) || targetRestrictionViolation(state, item.targetRestrictions, id)) return;
  const target = findBoardCard(state, id);
  const key = item.targetLocationSnapshots?.[index]?.objectKey;
  if (target && (!key || target.boardObjectKey === key)) return target;
}

export function registerTurnEventListenerSpells(): void {
  registerCardIfNeeded("global", {
    entityId: "Rally the Troops::Spell", name: "Rally the Troops", cardType: "Spell", timing: ["action"],
    cost: { energy: 2, powerAmount: 0, powerDomain: "Order" }, targets: [],
    ruleBasis: "sfd-166-221 / 391.2 / 317.2.c", requires: ["triggered-ability", "turn-expiration", "buff", "draw", "showdown-timing"],
    resolve: ({ state, item, rng }) => {
      watchThisTurn(state, item, { when: "unitPlayed", filter: "friendly", effect: "buff" });
      drawCards(state, item.controllerId, 1, rng);
    },
  });
  registerCardIfNeeded("global", {
    entityId: "Relentless Pursuit::Spell", name: "Relentless Pursuit", cardType: "Spell", timing: ["action"],
    cost: { energy: 2, powerAmount: 1, powerDomain: "Body", powerDomains: ["Body", "Fury"] },
    targets: [friendly, equipment], requiresMoveDestination: true, resolvesIndependentInstructionsOnMistarget: true,
    ruleBasis: "sfd-184-221 / UNLERRATA-20260402-02 / 383.4.c.2 / 124.1 / 317.2.c",
    requires: ["targeting", "move", "gear-attach", "triggered-ability", "turn-expiration", "showdown-timing"],
    onPlay: (state, _player, _instance, targets) => {
      const item = state.chain.at(-1)!;
      item.targetLocationSnapshots = targets.map(instanceId => {
        const target = findBoardCard(state, instanceId)!;
        return { instanceId, origin: moveOrigin(target), objectKey: target.boardObjectKey ??= item.chainItemId };
      });
    },
    resolve: ({ state, item }) => {
      const bearer = boardTarget(state, item, 0, friendly);
      if (!bearer) return;
      const destination = item.moveDestination;
      if (destination !== undefined && legalMoveDestinationsFor(state, bearer.instanceId).includes(destination)) {
        moveUnitByEffect(state, bearer.instanceId, destination, "effectMove", item.controllerId);
      }
      const gear = boardTarget(state, item, 1, equipment);
      if (gear && gear.attachedToInstanceId !== bearer.instanceId) {
        attachCardToUnit(state, gear, bearer, item.controllerId);
        if (gear.attachedToInstanceId === bearer.instanceId) armGearCopyChoice(state, item.controllerId, gear, bearer);
      }
      watchThisTurn(state, item, { when: "conquered", filter: "self", effect: "mayMoveToBase", bearer });
    },
  });
}
