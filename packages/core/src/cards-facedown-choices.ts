import { registerCardIfNeeded, type ResolveContext } from "./carddefs.js";
import { findUnit, grantKeyword, modifyMight } from "./effects.js";
import { moveUnitToDestination } from "./primitives-prod-mv.js";
import { materializeTargetSelector } from "./spec-v2.js";
import type { BattlefieldState } from "./types.js";
import { isFaceUpUnit } from "./unit-type.js";

const friendly = materializeTargetSelector({ kind: "chosenUnit", controller: "self" });

function isOpen(field: BattlefieldState | undefined): boolean {
  return field?.controllerId === null && !field.units.some(isFaceUpUnit);
}

function chosenFriendlyUnit({ state, item }: ResolveContext) {
  const unit = findUnit(state, item.targetInstanceIds[0]!);
  return unit && isFaceUpUnit(unit) && unit.controllerId === item.controllerId ? unit : undefined;
}

function shadeTarget(ctx: ResolveContext) {
  const unit = chosenFriendlyUnit(ctx);
  const origin = ctx.item.facedownOriginField;
  return origin === undefined || unit?.battlefieldIndex === origin ? unit : undefined;
}

export function registerDemonShade(): void {
  registerCardIfNeeded("rad", {
    entityId: "Demon Shade::Spell", name: "Demon Shade", cardType: "Spell",
    cost: { energy: 3, powerAmount: 0, powerDomain: "Fury" }, targets: [friendly], facedownPlay: {},
    requires: ["hidden", "targeting", "move", "ganking", "turn-expiration"],
    ruleBasis: "rad-102-167 / 355.3, 355.4, 811.1.d.2, 810",
    moveDestinationAllowed: (state, field) => typeof field === "number" && isOpen(state.battlefields[field]),
    resolve: () => {},
    modes: [
      { id: "move", targets: [friendly], requiresMoveDestination: true, resolve: ctx => {
        const unit = shadeTarget(ctx);
        const { moveDestination } = ctx.item;
        if (unit && typeof moveDestination === "number" && isOpen(ctx.state.battlefields[moveDestination])) {
          moveUnitToDestination(ctx.state, unit.instanceId, moveDestination);
        }
      } },
      { id: "ganking", targets: [friendly], resolve: ctx => {
        const unit = shadeTarget(ctx);
        const { entityId, instanceId } = ctx.item;
        if (unit && !ctx.state.battlefields.some(isOpen)) {
          grantKeyword(ctx.state, unit.instanceId, "Ganking", "untilEndOfTurn", entityId, instanceId);
        }
      } },
    ],
  });
}

export function registerResonatingStrike(): void {
  registerCardIfNeeded("global", {
    entityId: "Resonating Strike::Spell", name: "Resonating Strike", cardType: "Spell", timing: ["reaction"],
    cost: { energy: 2, powerAmount: 1, powerDomain: "Calm" }, targets: [friendly], requiresBattlefieldChoice: true,
    facedownPlay: { targetsChosenField: true, offFieldTargetIndices: [0] },
    battlefieldChoiceSpec: {
      isValid: (state, field, player) => state.battlefields[field]?.controllerId === player,
      isValidWithTargets: (state, field, _player, targets) => findUnit(state, targets[0]!)?.battlefieldIndex !== field,
    },
    requires: ["hidden", "reaction", "targeting", "battlefield-choice", "move", "temporary-modifier"],
    ruleBasis: "ven-034-166 / VENERRATA-20260723-08 / 355.9, 359.3.e, 811.1.d.2, 811.1.d.4",
    resolve: ctx => {
      const unit = chosenFriendlyUnit(ctx);
      const { battlefieldChoice, controllerId, entityId, instanceId } = ctx.item;
      if (!unit || battlefieldChoice === undefined || unit.battlefieldIndex === battlefieldChoice) return;
      if (ctx.state.battlefields[battlefieldChoice]?.controllerId === controllerId) {
        moveUnitToDestination(ctx.state, unit.instanceId, battlefieldChoice);
      }
      modifyMight(ctx.state, unit.instanceId, 2, "untilEndOfTurn", entityId, instanceId);
    },
  });
}
