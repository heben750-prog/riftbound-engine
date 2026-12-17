import { registerActivatedAbilities, type ActivatedAbilitySpec, type BoardTargetGroup } from "./activated.js";
import { playGearToken, playToken } from "./actions.js";
import { registerArenasGreatest } from "./cards-arenas-greatest.js";
import { empowerCostAbility } from "./cards-empower-cost.js";
import { burnThenMayPlayUnit } from "./burn-then-play.js";
import { registerAccelerateCost } from "./accelerate.js";
import { findReadyableObject, readyByCardType, somethingExhausted } from "./cards-jayce-brilliant-inventor.js";
import { registerTaggedKeywordGrant } from "./tagged-keyword-grant.js";
import { isTokenEntityId } from "./token-identity.js";
import { recycleCardsToOwnersDecks } from "./recycle.js";
import { runesControlledCount } from "./primitives-prod-cm.js";
import { declarativeCard, implicitTarget, type EffectSpec } from "./card-effects-spec.js";
import { getCardDefinition, registerCardIfNeeded, type RegistryScope, type CardDefinition, type ResolveContext, type TargetSpec, type TriggeredAbilityDefinition } from "./carddefs.js";
import { addEnergyEffect, addPowerEffect, addXpEffect, dealDamage, dealDamageEach, drawCards, effectiveMight, findUnit, isAttacker, killBoardCard, modifyMight, otherFriendlyAtBattlefieldCount, registerContinuousKeywordGrant } from "./effects.js";
import { empowerSource } from "./empower.js";
import { findBoardCard } from "./gear.js";
import { keywordGrantSources } from "./keyword-grant-expression.js";
import { registerPermanentMightAura } from "./permanent-modifier.js";
import { printedRegistrations } from "./p0a-registration.generated.js";
import { battlefieldUnitOf } from "./primitives-prod-mt.js";
import { resolveTriggeredPredict } from "./triggered-predict.js";
import { ACTIVATION_PAID_TRIGGER_WHEN, BECAME_EXHAUSTED_TRIGGER_WHEN, UNIT_DIED_TRIGGER_WHEN, CARD_PLAYED_TRIGGER_WHEN, COMBAT_WON_TRIGGER_WHEN, SPELL_PLAYED_TRIGGER_WHEN } from "./triggers.js";
import { isFaceUpGear, isUnitInstance } from "./unit-type.js";
import { repeatChoicesOf } from "./repeat.js";

import { cardTagsOf } from "./cost-modification.js";
import { channelRunes } from "./resources.js";
import { addDeathWatch } from "./death-watch.js";
import { currentBoardEntry } from "./board-entry.js";
import { captureBoardTarget, resolveBoardTarget } from "./board-target.js";
import { addDamageKillWatch } from "./damage-kill-watch.js";
import { legionConditionMet } from "./legion.js";
import { declareGameWonByEffect } from "./victory.js";
import { honeyfruitAddAbility } from "./cards-r78-activated-add.js";

const self = implicitTarget("self", "this unit");
const oneUnit: TargetSpec = { description: "a unit", countMin: 1, countMax: 1,
  isValid: (state, id) => { const unit = findUnit(state, id); return !!unit && isUnitInstance(unit) && !unit.hidden && (unit.zone === "base" || unit.zone === "battlefield"); } };
const fieldUnit: TargetSpec = { description: "a unit at a battlefield", countMin: 1, countMax: 1,
  isValid: (state, id) => battlefieldUnitOf(state, id) !== undefined };

function inCombatOrChosenByEnemy(domain: string): TargetSpec {
  return {
    ...oneUnit,
    description: `a friendly unit in combat with an enemy ${domain} unit or chosen by an enemy ${domain} spell`,
    isValid(state, id, chosen, controller) {
      const unit = findUnit(state, id);
      if (!unit || unit.controllerId !== controller || !oneUnit.isValid(state, id, chosen, controller)) return false;
      const field = state.battlefields[unit.battlefieldIndex ?? -1];
      if (field?.contested && field.attackerId != null && field.defenderId != null && field.units.some(enemy =>
        !enemy.hidden && isUnitInstance(enemy) && enemy.controllerId !== controller && enemy.domains.includes(domain))) return true;
      return state.chain.some(item => item.itemType === "spell" && !item.resolved && item.controllerId !== controller &&
        item.card?.domains.includes(domain) && (item.targetInstanceIds.includes(id) || repeatChoicesOf(item).targets?.some(group => group.includes(id))));
    },
  };
}
const chosenAgainstFury = inCombatOrChosenByEnemy("Fury");

type Condition = NonNullable<TriggeredAbilityDefinition["condition"]>;
const empowered: NonNullable<TriggeredAbilityDefinition["dependentKeyword"]> = {
  keyword: "Empowered", isActive: (state, _player, source) => findBoardCard(state, source)?.empowered === true,
};
const ownTokenUnitPlayed: Condition = (_state, source, event) => event?.kind === "cardPlayed" &&
  event.playerId === source.controllerId && event.cardType === "Unit" && isTokenEntityId(event.entityId);
const runesAtMost = (maximum: number): Condition => (state, source) => runesControlledCount(state, source.controllerId) <= maximum;
const hereTarget = { ...fieldUnit, scopeToSourceBattlefield: true };
const weakerEnemyHere = { ...hereTarget, mightLessThanSource: true, isValid: ((state, id, _chosen, controller) => {
  const unit = battlefieldUnitOf(state, id);
  return unit !== undefined && unit.controllerId !== controller;
}) satisfies TargetSpec["isValid"] };
const withUnitHere = (effect: (ctx: ResolveContext, source: NonNullable<ReturnType<typeof findUnit>>, target: NonNullable<ReturnType<typeof findUnit>>) => void) => (ctx: ResolveContext) => {
  const source = battlefieldUnitOf(ctx.state, ctx.item.instanceId);
  const target = battlefieldUnitOf(ctx.state, ctx.item.targetInstanceIds[0]!);
  if (source && target && source.battlefieldIndex === target.battlefieldIndex) effect(ctx, source, target);
};
const increaseToTargetPlus = (bonus: number) => (ctx: ResolveContext) => {
  const { state, item } = ctx;
  const source = findBoardCard(state, item.instanceId);
  if (!source || source.hidden) return;
  const target = battlefieldUnitOf(state, item.targetInstanceIds[0]!);
  if (target && source.battlefieldIndex === target.battlefieldIndex) {
    const delta = Math.max(0, effectiveMight(state, target) - effectiveMight(state, source));
    if (delta) modifyMight(state, source.instanceId, delta, "untilEndOfTurn", item.entityId, item.instanceId);
  }
  modifyMight(state, source.instanceId, bonus, "untilEndOfTurn", item.entityId, item.instanceId);
};
const killWeakerEnemy = withUnitHere(({ state, item }, source, target) => {
  if (target.controllerId !== item.controllerId && effectiveMight(state, target) < effectiveMight(state, source))
    killBoardCard(state, target, "effect-kill", target.ownerId);
});
const damageEnemiesHere = (amount: number) => ({ state, item }: ResolveContext) => {
  const source = battlefieldUnitOf(state, item.instanceId);
  if (!source) return;
  const targets = state.battlefields[source.battlefieldIndex!]!.units.filter(unit => !unit.hidden && isUnitInstance(unit) && unit.controllerId !== item.controllerId);
  dealDamageEach(state, targets.map(unit => unit.instanceId), { sourceObjectId: item.instanceId, sourceType: "ability",
    responsiblePlayerId: item.controllerId, baseAmount: amount, damageProperties: {}, originatingEffectId: item.entityId });
};
const readyChosen = ({ state, item }: ResolveContext) => {
  const target = findReadyableObject(state, item.targetInstanceIds[0]!);
  if (target?.exhausted && !target.hidden && target.instanceId !== item.instanceId) readyByCardType(state, target.instanceId, target.cardType);
};
const activateSequence = (cost: Partial<ActivatedAbilitySpec>, ...steps: NonNullable<CardDefinition["resolve"]>[]): ActivatedAbilitySpec => ({
  ...cost, resolve(ctx) {
    const item = ctx.state.chain.find(candidate => candidate.chainItemId === ctx.chainItemId);
    if (!item) throw new Error("A resolving activated sequence requires its chain item");
    for (const step of steps) step({ state: ctx.state, item, rng: ctx.rng, log: ctx.log });
  },
});
const draw = (count: number) => ({ state, item, rng }: ResolveContext) => drawCards(state, item.controllerId, count, rng);
const gainXp = (amount: number) => ({ state, item }: ResolveContext) => addXpEffect(state, item.controllerId, amount);
const recycleOpposingTrash = (maximum: number) => {
  const target: TargetSpec = { description: `up to ${maximum} cards from opponents' trashes`, countMin: 0, countMax: maximum,
    sourceZones: ["allTrashes"], isValid: (state, id, _chosen, player) => state.players.some(owner => owner.id !== player && owner.trash.some(card => card.instanceId === id)) };
  return { id: "recycle", targets: [target], resolve: ({ state, item, rng }: ResolveContext) => {
    const selected = item.targetInstanceIds.filter(id => target.isValid(state, id, [], item.controllerId));
    if (selected.length > 1 && !rng) throw new Error("Recycling multiple cards requires the resolution RNG");
    recycleCardsToOwnersDecks(state, selected.length > 1 ? rng!.shuffle(selected) : selected);
  } };
};
const ownSpellEnergyAtLeast = (minimum: number): Condition => (_state, source, event) =>
  event?.kind === "spellPlayed" && event.playerId === source.controllerId && (event.energyPaid ?? 0) >= minimum;
const enemiesHereEqual = (count: number): Condition => (state, source) => source.battlefieldIndex !== undefined &&
  state.battlefields[source.battlefieldIndex]!.units.filter(unit => !unit.hidden && isUnitInstance(unit) && unit.controllerId !== source.controllerId).length === count;
const predict = (count: number) => (ctx: ResolveContext) => resolveTriggeredPredict(ctx, ctx.item.entityId, count);
const tokenPlay = (specId: string) => ({ state, item }: ResolveContext) => {
  playToken(state, { specId, controllerId: item.controllerId, location: "base" });
};
const battlefieldDamage = (amount: number, attackingAmount = amount) => ({ state, item }: ResolveContext) => {
  const target = battlefieldUnitOf(state, item.targetInstanceIds[0]!);
  if (target) dealDamage(state, { sourceObjectId: item.instanceId, sourceType: "spell", responsiblePlayerId: item.controllerId,
    targetUnitId: target.instanceId, baseAmount: isAttacker(state, target) ? attackingAmount : amount, damageProperties: {}, originatingEffectId: item.entityId });
};
function targetedActivation(cost: Partial<ActivatedAbilitySpec>, group: BoardTargetGroup, effect: "empower" | number): ActivatedAbilitySpec {
  return { ...cost, targets: [group], resolve: ctx => {
    const target = findBoardCard(ctx.state, ctx.targetInstanceIds?.[0] ?? "");
    if (!target || target.hidden || (group.excludeSource && target.instanceId === ctx.instanceId)) return;
    if (effect === "empower") {
      if (isFaceUpGear(target)) empowerSource(ctx.state, target.instanceId, { playerId: ctx.playerId, instanceId: ctx.instanceId });
    } else if (battlefieldUnitOf(ctx.state, target.instanceId)) {
      dealDamage(ctx.state, { sourceObjectId: ctx.instanceId, sourceType: "ability", responsiblePlayerId: ctx.playerId,
        targetUnitId: target.instanceId, baseAmount: effect, damageProperties: {}, originatingEffectId: ctx.instanceId });
    }
  } };
}

interface Binding {
  id: string;
  resolvedNotes?: string[];
  scope?: RegistryScope;
  patchTrigger?: Partial<TriggeredAbilityDefinition>;
  bearerKeywords?: string[];
  powerDomain?: string;
  tagGrant?: { tag: string; keyword: string };
  abilities?: () => ActivatedAbilitySpec[];
  definition?: Partial<Pick<CardDefinition, "deckScopedBinding" | "timing" | "targets" | "facedownDeflectPayment" | "onPlay" | "resolve" | "modes" | "gear" | "cost" |
    "preventsOpponentPointGainAtBattlefield" | "drawInsteadOfScorePointThroughOwnTurn" | "channelPhaseCapAtBattlefield" | "channelExtraExhausted" |
    "inheritsFriendlyExhaustAbilities" | "requires">>;
  triggers?: Omit<TriggeredAbilityDefinition, "ruleBasis">[];
  effects?: EffectSpec[];
  additionalCost?: CardDefinition["cost"]["additionalCost"];
  activated?: ActivatedAbilitySpec;
  empoweredMight?: number;
  entersExhausted?: true;
  accelerate?: string;
  keywordGrant?: Omit<Parameters<typeof registerContinuousKeywordGrant>[0], "entityId">;
  friendlyTokenKeyword?: string;
  otherFriendlyHereKeyword?: string;
}

const onAttackOrDefend = (ability: Omit<TriggeredAbilityDefinition, "when" | "ruleBasis">) =>
  (["attacked", "defend"] as const).map(when => ({ ...ability, when }));
const selfMight = (amount: number): EffectSpec => ({ op: "modifyMight", amount, target: self, duration: "untilEndOfTurn" });

const friendlyUnit: TargetSpec = { ...oneUnit, isValid: (state, id, chosen, controller) =>
  oneUnit.isValid(state, id, chosen, controller) && findUnit(state, id)?.controllerId === controller };
const ownBeginning: Condition = (_state, source, event) => event?.kind === "beginningPhase" && event.playerId === source.controllerId;
const channel = (count: number, exhausted: boolean) => ({ state, item }: ResolveContext) => {
  channelRunes(state, item.controllerId, count, { arriveExhausted: exhausted });
};
const winByEffect = ({ state, item }: ResolveContext) => declareGameWonByEffect(state, item.controllerId, getCardDefinition(item.entityId)!.name);
const ownGearPaid: Condition = (_state, source, event) => event?.kind === "activationPaid" &&
  event.playerId === source.controllerId && event.sourceCardType === "Gear";
const stunnedEnemyDiedHere: Condition = (_state, source, event) => event?.kind === "unitDied" && event.wasStunned === true &&
  event.playerId !== source.controllerId && source.zone === "battlefield" && event.battlefieldIndex === source.battlefieldIndex;
const gearTokens = (tokenEntityId: string, normal: number, hiddenOnOwnTurn: number) => ({ state, item }: ResolveContext) => {
  const enhanced = item.fromFacedown === true && state.turnPlayerId === item.controllerId;
  for (let index = 0; index < (enhanced ? hiddenOnOwnTurn : normal); index++) {
    playGearToken(state, { tokenEntityId, controllerId: item.controllerId, location: "base", ready: enhanced });
  }
};
const addResources = (energy: number, power: number): ActivatedAbilitySpec["resolve"] => ctx => {
  addEnergyEffect(ctx.state, ctx.playerId, energy);
  addPowerEffect(ctx.state, ctx.playerId, "Universal", power);
};

const bindings: Binding[] = [
  { id: "Heimerdinger Inventor::Unit", definition: {
    inheritsFriendlyExhaustAbilities: true, requires: ["continuous-effect", "activated-ability", "exhaust"],
  } },
  { id: "Forgotten Relic::Gear", definition: { deckScopedBinding: true }, triggers: [
    { when: "played", effects: [{ op: "burn", count: 1, subject: "Unit", reflexiveAbilityIndex: 2 }] },
    { when: "beginningPhase", condition: ownBeginning, effects: [{ op: "burn", count: 1, subject: "Unit", reflexiveAbilityIndex: 2 }] },
    { when: "reflexive", targets: [friendlyUnit], effects: [{ op: "modifyMight", target: friendlyUnit, amount: "burnedCardMight", duration: "untilEndOfTurn" }] },
  ] },
  { id: "Blade of the Exile::Gear", scope: "rad", definition: {
    cost: { energy: 3, powerAmount: 1, powerDomain: "Calm", powerDomains: ["Calm", "Chaos"] },
    gear: { mightBonus: 3, grantsKeywords: ["Ganking"], equipCost: { energy: 0, powerAmount: 1, powerDomain: "Universal" }, alternativeEquipCost: "exhaust-unit" },
  } },
  { id: "Sandstone Chimera::Unit", definition: { channelPhaseCapAtBattlefield: 1 } },
  { id: "Seraphic Wyvern::Unit", scope: "rad", definition: { channelExtraExhausted: 1 } },
  { id: "Tianna Crownguard::Unit", definition: { preventsOpponentPointGainAtBattlefield: true } },
  { id: "Otterpus::Unit", definition: { drawInsteadOfScorePointThroughOwnTurn: 2 } },
  { id: "Aurok General::Unit", resolvedNotes: ["empower-activation"], activated: empowerCostAbility({ energy: 3, power: { amount: 1, domain: "Order" } }) },
  { id: "Clanging Sentry::Unit", resolvedNotes: ["mech-keyword-aura-not-implemented"], scope: "rad", tagGrant: { tag: "Mech", keyword: "Disarm" } },
  { id: "Confront::Spell", resolvedNotes: ["PARTIAL: 'Play on your turn or in showdowns' timing is enforced by the generic Action path, not re-checked here (P1a)"], definition: { timing: ["action"] } },
  { id: "Corrupt Enforcer::Unit", resolvedNotes: ["win-combat-draw-not-implemented"], triggers: [{ when: COMBAT_WON_TRIGGER_WHEN, effects: [{ op: "draw", who: "self", count: 1 }] }] },
  { id: "Divining Shells::Gear", resolvedNotes: ["activated-ability-cost-unrepresentable"], activated: { actionTimed: true, costExhaust: true, costKillSource: true,
    targets: [{ kind: "unit", scope: "any", location: "board" }], effects: [{ op: "modifyMight", target: oneUnit, amount: 2, duration: "untilEndOfTurn" }] } },
  { id: "Fresh Beans::Gear", resolvedNotes: ["cost-within-instruction-not-prepaid"], patchTrigger: { costWithinInstruction: { kind: "exhaustSelf" }, resolve: draw(1) } },
  { id: "Honeyfruit::Gear", resolvedNotes: ["level-6-ability-not-implemented"], abilities: () => [honeyfruitAddAbility(),
    { ...honeyfruitAddAbility(), minControllerXp: 6, effectText: "[Level 6] [Reaction] Exhaust: Add 1 Energy and 1 Power.", resolve: addResources(1, 1) }] },
  { id: "Lee Sin Centered::Unit", resolvedNotes: ["accelerate-additional-cost"], accelerate: "Body" },
  { id: "Poro Snax::Gear", resolvedNotes: ["activated-ability-rng-context"], activated: activateSequence({ effectText: "1 Energy, 1 Calm Power, exhaust, Kill this: Draw 1.", costEnergy: 1, costPower: { amount: 1, domain: "Calm" }, costExhaust: true, costKillSource: true }, draw(1)) },
  { id: "Prize of Progress::Unit", triggers: [{ when: ACTIVATION_PAID_TRIGGER_WHEN, condition: ownGearPaid, effects: [selfMight(1)] }] },
  { id: "Protector's Shield::Gear", resolvedNotes: ["attached-gear-tank-not-implemented"], scope: "rad", powerDomain: "Order", bearerKeywords: ["Tank"] },
  { id: "Rage Amplifier::Gear", resolvedNotes: ["empower-activation-on-gear"], activated: empowerCostAbility({ energy: 6, power: { amount: 1, domain: "Fury" } }) },
  { id: "Resplendent Rostrum::Gear", resolvedNotes: ["activated-ability-rng-context", "became-exhausted-trigger"], scope: "rad", activated: activateSequence({ costExhaust: true }, draw(1), channel(1, true)),
    triggers: [{ when: BECAME_EXHAUSTED_TRIGGER_WHEN, targets: [friendlyUnit], effects: [{ op: "modifyMight", amount: 3, target: friendlyUnit, duration: "untilEndOfTurn" }] }] },
  { id: "Storm Raptor::Unit", resolvedNotes: ["stunned-enemy-dies-draw"], scope: "rad", triggers: [{ when: UNIT_DIED_TRIGGER_WHEN, condition: stunnedEnemyDiedHere, effects: [{ op: "draw", count: 1 }] }] },
  { id: "The Grand Plaza::Battlefield", scope: "battlefield", resolvedNotes: ["win-game-not-implemented"], patchTrigger: { resolve: winByEffect } },
  { id: "The Waters' Wage::Spell", resolvedNotes: ["PARTIAL/blocked: facedown-spell-branch 鈥?'If it's your turn and you played this from face down, play three ready Gold gear tokens instead' is unreachable: hidden Spells are rejected by the Facedown Zone (needs-facedown-zone). The unconditional 1 exhausted Gold token is implemented."], scope: "rad", definition: { resolve: gearTokens("Gold::Gear", 1, 3) } },
  { id: "Obelisk of Power::Battlefield", scope: "battlefield", triggers: [{ when: "beginningPhase", firstBeginningPhaseEachPlayer: true, resolve: channel(1, false) }] },
  { id: "Decree of Focus::Spell", definition: { timing: ["reaction"], targets: [chosenAgainstFury] },
    effects: [{ op: "modifyMight", target: chosenAgainstFury, amount: 4, duration: "untilEndOfTurn" }] },
  { id: "Disposal Order::Spell", definition: { timing: ["reaction"], modes: [recycleOpposingTrash(3), { id: "draw", targets: [], resolve: draw(1) }] } },
  { id: "Draven Vanquisher::Unit", triggers: [
    { when: COMBAT_WON_TRIGGER_WHEN, resolve: tokenPlay("Gold::exhausted") },
    ...onAttackOrDefend({ cost: { energy: 0, powerAmount: 1, powerDomain: "Fury" }, effects: [selfMight(2)] }),
  ] },
  { id: "Dame the Despoiler::Unit",
    activated: empowerCostAbility({ energy: 5, power: { amount: 1, domain: "Body" } }),
    triggers: onAttackOrDefend({ dependentKeyword: empowered, targets: [hereTarget], resolve: increaseToTargetPlus(1) }) },
  { id: "Ambessa Respected and Feared::Unit",
    activated: empowerCostAbility({ energy: 1, power: { amount: 2, domain: "Order" } }),
    keywordGrant: { keywords: ["Assault 2"], condition: (_state, unit) => unit.empowered === true },
    triggers: [{ when: "attacked", dependentKeyword: empowered, targets: [weakerEnemyHere], resolve: killWeakerEnemy }] },
  { id: "Renekton Rage Fueled::Unit", accelerate: "Fury", triggers: [{ when: "attacked", condition: runesAtMost(4), resolve: damageEnemiesHere(2) }] },
  { id: "Disciple of Shen::Unit", keywordGrant: { keywords: ["Shield 3"], condition: (state, unit) => otherFriendlyAtBattlefieldCount(unit, state, false) === 1 } },
  { id: "Lillia Protector of Dreams::Unit", friendlyTokenKeyword: "Tank", triggers: [
    { when: CARD_PLAYED_TRIGGER_WHEN, includesTokenPlays: true, condition: ownTokenUnitPlayed, effects: [selfMight(1)] },
  ] },
  { id: "Miss Fortune Captain::Unit", accelerate: "Body", triggers: [{ when: "moved", nthTimeThisTurn: 1, optional: true, targets: [somethingExhausted], resolve: readyChosen }] },
  { id: "Scryers Bloom::Gear", entersExhausted: true, activated: activateSequence({ costKillSource: true, costEnergy: 1, costExhaust: true }, predict(2), draw(1), gainXp(1)) },
  { id: "Taric Protector::Unit", otherFriendlyHereKeyword: "Shield" },
  { id: "Wallop::Spell", definition: { timing: ["action"], targets: [oneUnit] }, effects: [{ op: "ready", target: oneUnit }], additionalCost: { kind: "spend-buff", optional: true, ignoresBaseCost: true } },
  { id: "Apprentice Mage::Unit", activated: empowerCostAbility({ energy: 2 }), empoweredMight: 1, triggers: [{ when: "empowered", resolve: predict(2) }] },
  { id: "Kharox::Unit", activated: empowerCostAbility({ energy: 6, power: { amount: 2, domain: "Chaos" } }),
    triggers: burnThenMayPlayUnit("empowered", 3, { destination: "ordinary", ignore: "all" }) },
  { id: "Revna the Lorekeeper::Unit", triggers: [{ when: SPELL_PLAYED_TRIGGER_WHEN, condition: ownSpellEnergyAtLeast(4), effects: [{ op: "ready", target: self }] }] },
  { id: "Forgotten Library::Battlefield", scope: "battlefield", definition: { requires: ["triggered-ability", "predict"] },
    triggers: [{ when: SPELL_PLAYED_TRIGGER_WHEN, condition: ownSpellEnergyAtLeast(4), resolve: predict(1) }] },
  { id: "Hextech Formula::Gear", entersExhausted: true, activated: targetedActivation({ costExhaust: true }, { kind: "gear", scope: "any", location: "board", excludeSource: true }, "empower") },
  { id: "Sky Cruiser::Unit", activated: targetedActivation({ costExhaust: true, costEnergy: 1, costDiscardFromHand: { count: 1, types: ["Gear"] } }, { kind: "unit", scope: "any", location: "battlefield" }, 4) },
  { id: "KhaZix Mutating Horror::Unit", triggers: onAttackOrDefend({
    condition: enemiesHereEqual(1), effects: [selfMight(2), { op: "addXp", who: "self", amount: 2 }],
  }) },
  { id: "Sudden Storm::Spell", definition: { timing: ["action"], facedownDeflectPayment: true, targets: [fieldUnit], resolve: battlefieldDamage(2, 4) } },
  { id: "Siphoning Strike::Spell", definition: { targets: [fieldUnit], requires: ["targeting", "damage", "channel-rune", "triggered-ability"], resolve: ctx => {
    const { state, item } = ctx;
    const unit = battlefieldUnitOf(state, item.targetInstanceIds[0]!);
    if (!unit) return;
    addDeathWatch(state, { targetInstanceId: unit.instanceId, targetBoardEntrySeq: currentBoardEntry(state, unit),
      sourceEntityId: item.entityId, sourceInstanceId: item.instanceId, controller: item.controllerId, onDeathAbilityIndex: 0 });
    battlefieldDamage(runesControlledCount(state, item.controllerId) >= 7 ? 7 : 4)(ctx);
  } }, triggers: [{ when: "reflexive", resolve: channel(1, true) }] },
  { id: "Noxian Guillotine::Spell", definition: { timing: ["action"], targets: [oneUnit], requires: ["kill", "legion", "triggered-ability"],
    cost: { energy: 4, powerAmount: 1, powerDomain: "Fury", powerDomains: ["Fury", "Order"] },
    onPlay: (state, _player, instanceId) => { captureBoardTarget(state, state.chain.find(item => item.instanceId === instanceId)!); },
    resolve: ({ state, item }) => {
      // 359.3.e.4: a physical card replayed from hand is a new game object.
      const target = resolveBoardTarget(state, item);
      if (!target || !oneUnit.isValid(state, target.instanceId, [], item.controllerId)) return;
      if (legionConditionMet(state, item.controllerId, item.instanceId)) killBoardCard(state, target, "effect-kill", target.ownerId);
      else addDamageKillWatch(state, { target, sourceEntityId: item.entityId, sourceInstanceId: item.instanceId, controller: item.controllerId });
    } } },
];

function installBinding(binding: Binding, base: CardDefinition): void {
  const existing = getCardDefinition(binding.id);
  if (existing && !existing.registrationOnly) return;
  const additions = binding.triggers?.map(trigger => ({ ...trigger, ruleBasis: base.ruleBasis }));
  const definition = { ...base, ...binding.definition };
  if (binding.resolvedNotes) {
    const remaining = base.supportNotes?.filter(note => !binding.resolvedNotes!.includes(note));
    if (remaining?.length) definition.supportNotes = remaining;
    else delete definition.supportNotes;
  }
  if (binding.powerDomain) definition.cost = { ...base.cost, powerDomain: binding.powerDomain };
  if (binding.patchTrigger) {
    if (base.triggeredAbilities?.length !== 1) throw new Error(`Expected one trigger on ${binding.id}`);
    definition.triggeredAbilities = [{ ...base.triggeredAbilities[0]!, ...binding.patchTrigger }];
  }
  if (additions) definition.triggeredAbilities = [...(definition.triggeredAbilities ?? []), ...additions];
  if (binding.bearerKeywords) definition.gear = { ...base.gear!, grantsKeywords: binding.bearerKeywords };
  registerCardIfNeeded(binding.scope ?? "global", definition);
  if (binding.activated) registerActivatedAbilities(binding.id, [binding.activated]);
  if (binding.abilities) registerActivatedAbilities(binding.id, binding.abilities());
  const grant = binding.tagGrant;
  if (grant) registerTaggedKeywordGrant({ sourceEntityId: binding.id, keywords: [grant.keyword], appliesTo: (state, unit) =>
    isUnitInstance(unit) && cardTagsOf(unit, state).includes(grant.tag) ? keywordGrantSources(state, unit.controllerId, binding.id) : [] });
  if (binding.accelerate) registerAccelerateCost(binding.id, { energy: 1, powerDomain: binding.accelerate });
  if (binding.keywordGrant) registerContinuousKeywordGrant({ entityId: binding.id, ...binding.keywordGrant });
  if (binding.friendlyTokenKeyword) registerTaggedKeywordGrant({ sourceEntityId: binding.id, keywords: [binding.friendlyTokenKeyword], appliesTo: (state, unit) =>
    isTokenEntityId(unit.entityId) && isUnitInstance(unit) ? keywordGrantSources(state, unit.controllerId, binding.id) : [] });
  if (binding.empoweredMight) registerPermanentMightAura(binding.id, [{ amount: 0, amountWhenEmpowered: binding.empoweredMight, scope: { kind: "self" } }]);
  if (binding.otherFriendlyHereKeyword) registerTaggedKeywordGrant({
    sourceEntityId: binding.id, keywords: [binding.otherFriendlyHereKeyword], appliesTo(state, unit) {
      if (!isUnitInstance(unit) || unit.hidden) return 0;
      return keywordGrantSources(state, unit.controllerId, binding.id).filter(source => source.instanceId !== unit.instanceId &&
        source.zone === unit.zone && (unit.zone === "base" || source.battlefieldIndex === unit.battlefieldIndex));
    },
  });
}

export function registerBclassSource(scope: RegistryScope, source: CardDefinition): void {
  const binding = bindings.find(row => row.resolvedNotes && row.id === source.entityId && (row.scope ?? "global") === scope);
  if (binding) installBinding(binding, source);
  else registerCardIfNeeded(scope, source);
}

export function registerBclassBindings(profile: "default" | "rad" = "default"): void {
  for (const binding of bindings) {
    if (binding.resolvedNotes || (binding.scope === "rad") !== (profile === "rad")) continue;
    const printed = printedRegistrations.find(row => row.entityId === binding.id)!;
    const domain = printed.domains[0]!;
    const base = { entityId: printed.entityId, name: printed.name, cardType: printed.type,
      ruleBasis: `core-20261009 · ${printed.printingIdForText}: ${printed.rulesText}`,
      cost: { energy: printed.energy ?? 0, powerAmount: printed.power ?? 0, powerDomain: domain,
        ...(binding.additionalCost && { additionalCost: binding.additionalCost }) }, targets: [], requires: [],
      ...(binding.entersExhausted && { entersExhausted: true, gear: { equippable: false, mightBonus: 0, equipCost: { energy: 0, powerAmount: 0, powerDomain: domain } } }), ...binding.definition };
    installBinding(binding, base.resolve ? { ...base, resolve: base.resolve } : declarativeCard(base, binding.effects ?? []));
  }
  if (profile === "default") registerArenasGreatest();
}
