import { activatedAbilitiesOf, registerActivatedAbilities, type ActivatedAbilityContext } from "./activated.js";
import { registerCardIfNeeded } from "./carddefs.js";
import { dealDamage, grantKeyword, readyUnit } from "./effects.js";
import { findBoardCard } from "./gear.js";
import { appliedByActivated } from "./seam-events-s1.js";
import { stunUnit } from "./stun.js";
import { isFaceUpUnit } from "./unit-type.js";

const entityId = "Udyr Wildman::Unit";
const battlefieldTarget = {
  targets: [{ kind: "unit", scope: "any", location: "battlefield" }], captureSingleBoardTarget: true,
} as const;

function chosenUnit(ctx: ActivatedAbilityContext) {
  const targetId = ctx.targetInstanceIds?.[0];
  const unit = targetId === undefined ? undefined : findBoardCard(ctx.state, targetId);
  return unit?.zone === "battlefield" && isFaceUpUnit(unit) ? unit : undefined;
}

function sourceUnit(ctx: ActivatedAbilityContext) {
  const unit = findBoardCard(ctx.state, ctx.instanceId);
  return unit && unit.boardObjectKey === ctx.sourceObjectKey && isFaceUpUnit(unit) ? unit : undefined;
}

export function registerUdyrWildman(): void {
  registerCardIfNeeded("global", {
    entityId, name: "Udyr, Wildman", cardType: "Unit", cost: { energy: 6, powerAmount: 1, powerDomain: "Body" },
    targets: [], requires: ["activated-ability", "buff-resource", "targeting", "damage", "stun", "ready", "ganking"],
    supportNotes: [], ruleBasis: "ogn-157-298 / 377.3 / 403.2 / 823.1.b / 810", resolve: () => {},
  });
  if (activatedAbilitiesOf(entityId).length) return;
  registerActivatedAbilities(entityId, [
    {
      costSpendBuff: 1, oncePerPlayerTurn: { mode: "damage" }, ...battlefieldTarget,
      effectText: "Deal 2 to a unit at a battlefield.",
      resolve: ctx => {
        const unit = chosenUnit(ctx);
        if (unit) dealDamage(ctx.state, {
          sourceObjectId: ctx.instanceId, sourceType: "ability", responsiblePlayerId: ctx.playerId,
          targetUnitId: unit.instanceId, baseAmount: 2, damageProperties: {}, originatingEffectId: ctx.chainItemId ?? ctx.instanceId,
        });
      },
    },
    {
      costSpendBuff: 1, oncePerPlayerTurn: { mode: "stun" }, ...battlefieldTarget,
      effectText: "Stun a unit at a battlefield.",
      resolve: ctx => {
        const unit = chosenUnit(ctx);
        if (unit) stunUnit(ctx.state, unit.instanceId, appliedByActivated(ctx));
      },
    },
    {
      costSpendBuff: 1, oncePerPlayerTurn: { mode: "ready" }, effectText: "Ready me.",
      resolve: ctx => {
        const unit = sourceUnit(ctx);
        if (unit) readyUnit(ctx.state, unit.instanceId, ctx.playerId);
      },
    },
    {
      costSpendBuff: 1, oncePerPlayerTurn: { mode: "ganking" }, effectText: "Give me [Ganking] this turn.",
      resolve: ctx => {
        const unit = sourceUnit(ctx);
        if (unit) grantKeyword(ctx.state, unit.instanceId, "Ganking", "untilEndOfTurn", entityId, ctx.instanceId);
      },
    },
  ]);
}
