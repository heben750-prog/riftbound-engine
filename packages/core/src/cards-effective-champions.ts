import { isFaceUpGear } from "./unit-type.js";
import { registerActivatedAbilities } from "./activated.js";
import { registerCard, type TriggeredAbilityDefinition } from "./carddefs.js";
import { enemyUnitHere } from "./cards-r85-batch18.js";
import { liveSourceAndEnemyHere } from "./cards-r85-batch-j.js";
import { Yone } from "./cards-rad.js";
import { dealDamage, effectiveMight, findUnit, modifyMight, moveUnitByEffect, registerContinuousKeywordGrant } from "./effects.js";
import { empowerSource } from "./empower.js";
import { appliedByItem } from "./seam-events-s1.js";
import { lookDeck } from "./cards-look-deck.js";
import { hasHiddenKeyword } from "./hidden.js";
import { closeDeckReveal } from "./look-hand.js";
import { revealFromDeck } from "./reveal-from-deck.js";
import { attachedGearOf, attachCardToUnit, boardGears, findBoardCard, takeGearUntilSourceLeaves } from "./gear.js";
import { isEquipmentGear } from "./quick-draw.js";
import { resolveBoardSourceUnit } from "./board-target.js";

const ezreal = "Ezreal Dashing::Unit";
const riven = "Riven Shattered::Unit";
const ezrealRule = "core-20261009: sfd-082-221 / 383.4, 355.10, 418.6, 467.2, 806.1";
const rivenRule = "core-20261009: ven-041-166 / 821.1, 383.4, 355.10, 435.1, 418.6";

export function damageEnemyHere(when: "attacked" | "defend", basis: "equipment" | "might", ruleBasis: string): TriggeredAbilityDefinition {
  return {
    when, targets: [enemyUnitHere], ruleBasis,
    resolve: ctx => {
      const live = liveSourceAndEnemyHere(ctx, ctx.item.entityId);
      if (!live) return;
      const amount = basis === "equipment"
        ? 2 * attachedGearOf(ctx.state, live.source).filter(isEquipmentGear).length
        : effectiveMight(ctx.state, live.source);
      if (amount <= 0) return;
      dealDamage(ctx.state, {
        sourceObjectId: `${ctx.item.instanceId}#ability${ctx.item.triggerAbilityIndex ?? 0}`,
        sourceType: "ability", responsiblePlayerId: ctx.item.controllerId, originatingEffectId: ctx.item.entityId,
        targetUnitId: live.target.instanceId, baseAmount: amount, damageProperties: {},
      });
    },
  };
}

export function registerEffectiveChampions(): void {
  const brute = "Renekton Brute::Unit";
  const bruteRule = "core-20261009: ven-092a-166 / 383.2, 443.1, 828.1.b";
  registerCard({
    entityId: brute, name: "Renekton, Brute", cardType: "Unit", ruleBasis: bruteRule,
    cost: { energy: 5, powerAmount: 0, powerDomain: "Body" }, targets: [], resolve: () => {},
    requires: ["activated-ability", "temporary-modifier", "triggered-ability", "empower", "empowered", "deflect", "ganking"],
    triggeredAbilities: [{ when: "becomesMighty", mightThreshold: 10, snapshotSourceObject: true, ruleBasis: bruteRule,
      condition: (_state, source, event) => event?.kind === "becomesMighty" && source.instanceId === event.sourceInstanceId,
      resolve: ({ state, item }) => {
        const unit = findBoardCard(state, item.instanceId);
        if (unit && unit.boardObjectKey === item.triggerSourceObjectKey) empowerSource(state, unit.instanceId, appliedByItem(item));
      },
    }],
  });
  registerActivatedAbilities(brute, [{ costEnergy: 1, snapshotSourceObject: true, effectText: "Give me +1 Might this turn.",
    resolve: ({ state, instanceId, sourceObjectKey }) => {
      const unit = findBoardCard(state, instanceId);
      if (unit && unit.boardObjectKey === sourceObjectKey) modifyMight(state, instanceId, 1, "untilEndOfTurn", brute, instanceId);
    },
  }]);
  registerContinuousKeywordGrant({ entityId: brute, keywords: ["Deflect", "Ganking"], condition: (_state, unit) => unit.empowered });
  const teemoRule = "core-20261009 ogn-121-298 / 135.2.b.5, 359.3.e.5, 383.4, 417.5, 418.6, 425.1, 811";
  registerCard({
    entityId: "Teemo Strategist::Unit", name: "Teemo, Strategist", cardType: "Unit",
    cost: { energy: 2, powerAmount: 1, powerDomain: "Mind" }, targets: [],
    requires: ["hidden", "triggered-ability", "targeting", "reveal", "damage", "recycle"], ruleBasis: teemoRule,
    triggeredAbilities: [{
      when: "defend", targets: [enemyUnitHere], captureEventBattlefield: true,
      resolvesIndependentInstructionsOnMistarget: true, ruleBasis: teemoRule,
      resolve: ({ state, item, rng, log }) => {
        const deck = state.players[item.controllerId].mainDeck;
        const top = deck.slice(-5).reverse();
        if (!top.length) return;
        if (top.length > 1 && !rng) throw new Error("Teemo: recycling multiple revealed cards needs the game RNG (417.5)");
        const revealed = revealFromDeck(state, {
          revealId: `${item.chainItemId}:teemo`, sourceEntityId: item.entityId, zone: "mainDeck",
          ownerId: item.controllerId, revealingPlayerId: item.controllerId, cardInstanceIds: top.map(card => card.instanceId),
        });
        try {
          const seen = top.filter(card => revealed.cardInstanceIds.includes(card.instanceId));
          log(`Teemo revealed ${seen.map(card => card.entityId).join(", ")}`);
          const amount = seen.filter(hasHiddenKeyword).length;
          const target = findUnit(state, item.targetInstanceIds[0]!);
          if (amount && target && !target.hidden && target.controllerId !== item.controllerId && target.zone === "battlefield" &&
              target.battlefieldIndex === item.triggerEventBattlefieldIndex) {
            dealDamage(state, { sourceObjectId: `${item.instanceId}#ability0`, sourceType: "ability", responsiblePlayerId: item.controllerId,
              originatingEffectId: item.entityId, targetUnitId: target.instanceId, baseAmount: amount, damageProperties: {} });
          }
          const remaining = revealed.cardInstanceIds.filter(id => deck.some(card => card.instanceId === id));
          lookDeck(state, item.controllerId, remaining.length, { recycle: remaining.length > 1 ? rng!.shuffle(remaining) : remaining });
        } finally {
          closeDeckReveal(state, revealed.revealId);
        }
      },
    }], resolve: () => {},
  });
  const akshanRule = "core-20261009 sfd-109-221 / 188, 356.1, 383.2, 435.1, 821.1";
  registerCard({
    entityId: "Akshan Mischievous::Unit", name: "Akshan, Mischievous", cardType: "Unit", weaponmaster: true,
    cost: { energy: 4, powerAmount: 0, powerDomain: "Body", additionalCost: { kind: "pay-energy", amount: 2, powerDomain: "Body", optional: true } },
    targets: [], requires: ["weaponmaster", "additional-cost", "triggered-ability", "targeting"], ruleBasis: akshanRule,
    triggeredAbilities: [{
      when: "played", ruleBasis: akshanRule, snapshotSourceObject: true,
      condition: (_state, _source, event) => event?.kind === "played" && event.additionalCostPaid === true,
      targets: [{ description: "an enemy gear", countMin: 1, countMax: 1, cardTypes: ["Gear"], sourceZones: ["board"],
        isValid: (state, id, _chosen, player) => boardGears(state).some(gear => gear.instanceId === id && gear.controllerId !== player && !gear.hidden) }],
      resolve: ({ state, item }) => {
        const source = findUnit(state, item.instanceId);
        const gear = findBoardCard(state, item.targetInstanceIds[0]!);
        if (!source || source.boardObjectKey !== item.triggerSourceObjectKey || !isFaceUpGear(gear) || gear.controllerId === item.controllerId) return;
        takeGearUntilSourceLeaves(state, source, gear, item.controllerId, item.chainItemId);
        if (isEquipmentGear(gear)) attachCardToUnit(state, gear, source, item.controllerId);
      },
    }], resolve: () => {},
  });
  const caitlyn = "Caitlyn Patrolling::Unit";
  registerCard({
    entityId: caitlyn, name: "Caitlyn, Patrolling", cardType: "Unit", targets: [],
    cost: { energy: 3, powerAmount: 1, powerDomain: "Calm" }, mustBeAssignedCombatDamageLast: true,
    requires: ["activated-ability", "damage", "targeting"], ruleBasis: "ogn-068-298 / 403, 416.2, 418.6, 467", resolve: () => {},
  });
  registerActivatedAbilities(caitlyn, [{
    snapshotSourceObject: true,
    costExhaust: true, targets: [{ kind: "unit", scope: "any", location: "battlefield" }],
    extraUseCondition: (_state, _player, source) => source.zone === "battlefield" ? null : "Caitlyn must be at a battlefield",
    effectText: "Deal damage equal to my Might to a unit at a battlefield.",
    resolve: ({ state, instanceId, sourceObjectKey, targetInstanceIds, playerId }) => {
      const source = resolveBoardSourceUnit(state, instanceId, sourceObjectKey);
      const target = targetInstanceIds?.[0];
      if (!source || !target) return;
      dealDamage(state, { sourceObjectId: `${instanceId}#ability0`, sourceType: "ability", responsiblePlayerId: playerId,
        originatingEffectId: caitlyn, targetUnitId: target, baseAmount: effectiveMight(state, source), damageProperties: {} });
    },
  }]);
  registerCard({ ...Yone, entityId: "Yone Blademaster::Unit", name: "Yone - Blademaster",
    ruleBasis: `core-20261009: sfd-116-221 / ${Yone.ruleBasis}` });
  registerCard({
    entityId: riven, name: "Riven, Shattered", cardType: "Unit", cost: { energy: 3, powerAmount: 1, powerDomain: "Calm" },
    targets: [], requires: ["weaponmaster", "triggered-ability", "targeting", "damage"], weaponmaster: true,
    ruleBasis: rivenRule, triggeredAbilities: [damageEnemyHere("attacked", "equipment", rivenRule)], resolve: () => {},
  });
  registerCard({
    entityId: ezreal, name: "Ezreal - Dashing", cardType: "Unit", cost: { energy: 4, powerAmount: 1, powerDomain: "Mind" },
    targets: [], requires: ["triggered-ability", "targeting", "damage", "activated-ability", "move"],
    ruleBasis: ezrealRule, triggeredAbilities: [damageEnemyHere("attacked", "might", ezrealRule), damageEnemyHere("defend", "might", ezrealRule)], resolve: () => {},
  });
  registerActivatedAbilities(ezreal, [{
    actionTimed: true, costPower: { amount: 1, domain: "Mind" }, effectText: "Move me to your base.",
    resolve: ({ state, instanceId, playerId, sourceObjectKey }) => {
      const source = findUnit(state, instanceId);
      if (source?.zone === "battlefield" && (!sourceObjectKey || source.boardObjectKey === sourceObjectKey)) {
        moveUnitByEffect(state, instanceId, "base", "effectMove", playerId);
      }
    },
  }]);
}
