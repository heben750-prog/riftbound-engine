/** P2-4: Calm-only declarations. Shared engine contracts stay unchanged. */
import { registerCardIfNeeded, type TargetSpec } from "./carddefs.js";
import { declarativeCard } from "./card-effects-spec.js";
import { playCreatedUnitToken } from "./actions.js";
import { counterChainItem, findUnit, modifyMight, readyLegendById } from "./effects.js";
import { moveChosenUnits } from "./move-destinations.js";
import { stunUnit } from "./stun.js";
import { findLegendZoneCard } from "./legend-zone.js";
import { isFaceUpUnit } from "./unit-type.js";

const ruleBasis = "core-20261009: 355.9, 359.3.e.5, 421, 426, 440, 467.2, 811";
const battlefieldFriends: TargetSpec = {
  description: "any number of friendly units at a battlefield", countMin: 0, countMax: Number.MAX_SAFE_INTEGER,
  isValid: (state, id, _chosen, controller) => {
    const unit = findUnit(state, id);
    return !!unit && isFaceUpUnit(unit) && unit.zone === "battlefield" && unit.controllerId === controller;
  },
};

export function registerCalmProduction(): void {
  registerCardIfNeeded("global", declarativeCard({
    deckScopedBinding: true, entityId: "Vilemaw::Unit", name: "Vilemaw", cardType: "Unit", targets: [],
    cost: { energy: 8, powerAmount: 2, powerDomain: "Calm" }, requires: ["ambush", "continuous-effect", "triggered-ability", "draw"],
    ruleBasis: "unl-060-219 / 822, 467.2, 473.2.b", suppressesWeakerEnemyCombatDamageHere: true,
    triggeredAbilities: [{ when: "held", ruleBasis: "unl-060-219 / 473.2.b", effects: [{ op: "draw", count: 1 }] }],
  }, []));
  registerCardIfNeeded("global", {
    deckScopedBinding: true, entityId: "Flurry of Feathers::Spell", name: "Flurry of Feathers", cardType: "Spell", timing: ["reaction"],
    cost: { energy: 4, powerAmount: 2, powerDomain: "Calm" }, targets: [],
    requires: ["reaction", "counter", "chain-target", "token-create"], ruleBasis: "unl-044-219 / 403.2, 426, 440", resolve: () => {},
    modes: [{ id: "counter", targets: [], requiresChainTarget: true, validateChainTarget: (_state, target) => target.itemType === "spell",
      resolve: ({ state, item }) => { counterChainItem(state, item.targetChainItemIds[0]!, item.chainItemId, item.entityId, item.controllerId); } },
      { id: "birds", targets: [], resolve: ({ state, item }) => {
        for (let index = 0; index < 4; index++) playCreatedUnitToken(state, {
          tokenEntityId: "Bird::Unit", controllerId: item.controllerId, location: "base",
        });
      } }],
  });
  const enemy: TargetSpec = { description: "an enemy unit", countMin: 1, countMax: 1,
    isValid: (state, id, _chosen, player) => {
      const unit = findUnit(state, id);
      return !!unit && isFaceUpUnit(unit) && unit.controllerId !== player;
    } };
  const levelSixCount: NonNullable<TargetSpec["countMinAtPlay"]> = (state, player) => Number(state.players[player].xp >= 6);
  const moveEnemy = moveChosenUnits([enemy]);
  registerCardIfNeeded("global", {
    deckScopedBinding: true, entityId: "Skyward Strike::Spell", name: "Skyward Strike", cardType: "Spell",
    cost: { energy: 2, powerAmount: 1, powerDomain: "Calm" }, requiresMoveDestination: true,
    targets: [enemy, { ...enemy, allowDuplicateAcrossGroups: true, countMinAtPlay: levelSixCount, countMaxAtPlay: levelSixCount }],
    ruleBasis: "unl-038-219 / 355.4, 355.9, 424, 824", requires: ["targeting", "move", "stun", "level"],
    resolve: ctx => {
      moveEnemy(ctx);
      const target = ctx.item.targetInstanceIds[1];
      if (target && levelSixCount(ctx.state, ctx.item.controllerId) && enemy.isValid(ctx.state, target, [], ctx.item.controllerId)) {
        stunUnit(ctx.state, target, { playerId: ctx.item.controllerId, instanceId: ctx.item.instanceId });
      }
    },
  });
  const soul = "Heartening Soul::Unit";
  registerCardIfNeeded("rad", {
    deckScopedBinding: true, entityId: soul, name: "Heartening Soul", cardType: "Unit", targets: [],
    cost: { energy: 7, powerAmount: 1, powerDomain: "Calm" }, resolve: () => {},
    ruleBasis: "rad-040-167 / 380, 383.4.a, 416", requires: ["ready", "triggered-ability", "activated-ability", "continuous-effect"],
    triggeredAbilities: [{ when: "played", ruleBasis: "rad-040-167 / 416", targets: [{
      description: "a friendly legend", countMin: 1, countMax: 1, sourceZones: ["legendZone"], cardTypes: ["Legend"],
      isValid: (state, id, _chosen, player) => findLegendZoneCard(state, id)?.controllerId === player,
    }], resolve: ({ state, item }) => { readyLegendById(state, item.targetInstanceIds[0]!); } }],
    friendlyLegendActivatedGrantsWhileControlled: [{ entityId: soul, abilityIndex: 0, granted: true }],
    grantsActivatedAbilities: [{ costExhaust: true, effectText: "Give a unit +3 Might this turn.",
      targets: [{ kind: "unit", scope: "any", location: "board" }],
      resolve: ({ state, instanceId, targetInstanceIds }) => {
        const unit = findUnit(state, targetInstanceIds![0]!);
        if (unit && isFaceUpUnit(unit)) modifyMight(state, unit.instanceId, 3, "untilEndOfTurn", soul, instanceId);
      },
    }],
  });
  registerCardIfNeeded("global", declarativeCard({
    entityId: "Emperors Divide::Spell", name: "Emperor's Divide", cardType: "Spell", timing: ["action"],
    cost: { energy: 2, powerAmount: 0, powerDomain: "Calm" }, targets: [battlefieldFriends], facedownPlay: {},
    requires: ["hidden", "move", "targeting"], supportNotes: [], ruleBasis: `${ruleBasis}; sfd-043-221`,
  }, [{ op: "move", target: battlefieldFriends, destination: "base" }]));

  registerCardIfNeeded("rad", declarativeCard({
    entityId: "Orianna Exquisite::Unit", name: "Orianna, Exquisite", cardType: "Unit",
    cost: { energy: 3, powerAmount: 0, powerDomain: "Calm" }, targets: [],
    noCombatDamageUnlessFriendlyGearHere: true,
    requires: ["shield"], supportNotes: [], ruleBasis: `${ruleBasis}; rad-042-167 / 814`,
  }, []));
}
