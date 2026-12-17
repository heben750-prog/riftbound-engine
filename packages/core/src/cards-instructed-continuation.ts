import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { cardTagsOf } from "./card-tags.js";
import { getCardDefinition, registerCardIfNeeded, type CardDefinition, type ResolveContext, type TargetSpec } from "./carddefs.js";
import { decodeStoredChoice, lookDeckIds, openTriggeredLookDeckWindow } from "./cards-look-deck.js";
import { recycleToBottom } from "./cards-reksai-void-burrower.js";
import { dealDamage, effectiveMight, findUnit, killBoardCard, moveCardToZone } from "./effects.js";
import { boardUnitsOrGears, findBoardCard, killGear } from "./gear.js";
import { recordRecycledCards } from "./occurrences.js";
import { printedRegistrations } from "./p0a-registration.generated.js";
import type { InstructedPlayStep, PlayInstruction } from "./play-instruction.js";
import { consumePredictChoiceFromState } from "./predict.js";
import { isEquipmentGear } from "./quick-draw.js";
import { resolveTriggeredPredict } from "./triggered-predict.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { isFaceUpUnit } from "./unit-type.js";
import { battlefieldUnitOf } from "./primitives-prod-mt.js";
import { trashSourceInstance } from "./trash-source.js";
import { createReflexiveTrigger } from "./triggers.js";

const freeReturn: PlayInstruction = { from: "banishment", destination: "ordinary", ignore: "all" };
const waiveEnergy: PlayInstruction = { ...freeReturn, ignore: "energy" };
const freeTrash: PlayInstruction = { ...freeReturn, from: "trash" };

function step(chooser: PlayerId, instruction: PlayInstruction, cards: CardInstance[], options: Partial<Pick<InstructedPlayStep, "optional" | "remaining" | "attachTo">> = {}): InstructedPlayStep {
  return { chooser, instruction, candidates: cards.map(card => ({ instanceId: card.instanceId, owner: card.ownerId })), ...options };
}

function within(card: CardInstance, energy: number, power: number): boolean {
  const cost = getCardDefinition(card.entityId)?.cost;
  return !!cost && cost.energy <= energy && cost.powerAmount <= power;
}

const boardUnit: TargetSpec = { description: "a unit", countMin: 1, countMax: 1, isValid: (state, id) => {
  const unit = findUnit(state, id);
  return !!unit && isFaceUpUnit(unit);
} };

function banishLinked(state: GameState, card: CardInstance, source: string): void {
  moveCardToZone(state, card, "banishment", { banishSource: source });
  if (card.zone === "banishment") card.banishedByInstanceId = source;
}

function linked(state: GameState, source: string): CardInstance[] {
  return state.players.flatMap(player => player.banishment.filter(card => card.banishedByInstanceId === source && card.cardType === "Unit"));
}

const privateLook = { count: 5, takeMin: 1, takeMax: 1, restTo: "recycle", ruleBasis: "ogn-115-298" } as const;

function promisingFuture({ state, item, rng }: ResolveContext): void {
  const selections = item.privateLookSelections ??= [];
  for (const player of [item.controllerId, (1 - item.controllerId) as PlayerId].slice(selections.length)) {
    const looked = lookDeckIds(state, player, privateLookCount(state, player, 5));
    if (!looked.length && !item.interceptedView && item.triggeredPredictWindow !== "answered") { selections.push({ player, looked }); continue; }
    if (item.triggeredPredictWindow !== "answered") {
      openTriggeredLookDeckWindow(state, { ...item, controllerId: player }, privateLook);
      item.triggeredPredictWindow = "open";
      return;
    }
    delete item.triggeredPredictWindow;
    const answer = consumePredictChoiceFromState(state, player, looked)!;
    const cards = state.players[player].mainDeck.slice(state.players[player].mainDeck.length - looked.length).reverse();
    selections.push({ player, looked, chosen: decodeStoredChoice(privateLook, cards, answer.choice).toHand![0] });
  }
  item.instructedPlays = [];
  for (const { player, looked, chosen } of selections) {
    const deck = state.players[player].mainDeck;
    const card = deck.find(entry => entry.instanceId === chosen);
    if (card) {
      moveCardToZone(state, card, "banishment", { banishSource: item.entityId });
      item.instructedPlays.unshift(step(player, waiveEnergy, [card]));
    }
    const rest = deck.filter(entry => looked.includes(entry.instanceId));
    recycleToBottom(state, player, rest.length > 1 ? rng!.shuffle(rest) : rest);
    recordRecycledCards(state, player, rest.map(entry => entry.instanceId));
  }
  delete item.privateLookSelections;
}

function bind(entityId: string, binding: Partial<CardDefinition>): void {
  const row = printedRegistrations.find(registration => registration.entityId === entityId)!;
  registerCardIfNeeded(row.profile === "rad" ? "rad" : "global", {
    entityId, name: row.name, cardType: row.type, targets: [], requires: ["play-from-zone"],
    cost: { energy: row.energy ?? 0, powerAmount: row.power ?? 0, powerDomain: row.domains[0]! },
    ruleBasis: `core-20261009: ${row.printingIdForText} — ${row.rulesText}`, resolve: () => {}, ...binding,
  });
}

export function registerInstructedContinuations(): void {
  bind("Death from Below::Spell", {
    requires: ["kill", "targeting", "triggered-ability", "play-from-zone"],
    cost: { energy: 4, powerAmount: 1, powerDomain: "Chaos", powerDomains: ["Chaos", "Fury"] },
    targets: [{ description: "a unit at a battlefield", countMin: 1, countMax: 1, isValid: (state, id) => !!battlefieldUnitOf(state, id) }],
    resolve: ctx => {
      const { state, item } = ctx;
      const unit = battlefieldUnitOf(state, item.targetInstanceIds[0]!);
      if (!unit) return;
      const might = effectiveMight(state, unit);
      killBoardCard(state, unit, "effect-kill", unit.ownerId);
      if (might <= 3) createReflexiveTrigger(ctx, 0);
      if (state.pendingReplacementChoice?.kind === "kill") item.awaitingInstructionKillReplacement = true;
    },
    triggeredAbilities: [{ when: "reflexive", sourceZone: "trash", ruleBasis: "unl-186-219 / 388", resolve: ({ state, item }) => {
      const card = trashSourceInstance(state, item.controllerId, item.instanceId, item.triggerSourceObjectKey);
      if (card) item.instructedPlays = [step(item.controllerId, { from: "trash", destination: "ordinary",
        alternateCost: { energy: 0, powerAmount: 1, powerDomain: "Universal" } }, [card], { optional: true })];
    } }],
  });
  bind("Heedless Resurrection::Spell", {
    timing: ["reaction"], cost: { energy: 2, powerAmount: 1, powerDomain: "Chaos", additionalCost: { kind: "kill-unit", optional: false } },
    resolve: ({ state, item }) => {
      const payer = item.paymentReceipt?.find(entry => entry.kind === "payer" && entry.payment === "kill-unit");
      if (payer?.kind !== "payer") throw new Error("Missing killed-unit payment receipt");
      const cards = state.players[item.controllerId].trash.filter(card => card.cardType === "Unit" && within(card, payer.printedEnergy, payer.printedPower));
      item.instructedPlays = [step(item.controllerId, freeTrash, cards)];
    },
  });
  bind("Promising Future::Spell", { resolve: promisingFuture });
  bind("Undying Loyalty::Spell", {
    targets: [{ description: "a unit costing up to 2 Energy and 1 Power in your trash", countMin: 1, countMax: 1, sourceZones: ["trash"],
      isValid: (state, id, _chosen, player) => state.players[player].trash.some(card => card.instanceId === id && card.cardType === "Unit" && within(card, 2, 1)) }],
    chosenTargetEnergyReduction: (state, player, chosen) => state.players[player].trash.some(card => chosen.includes(card.instanceId) &&
      cardTagsOf(card).some(tag => ["bird", "cat", "dog", "poro"].includes(tag.toLowerCase()))) ? 2 : 0,
    resolve: ({ state, item }) => { item.instructedPlays = [step(item.controllerId, freeTrash, state.players[item.controllerId].trash.filter(card => item.targetInstanceIds.includes(card.instanceId)))]; },
  });
  bind("Rell Magnetic::Unit", { requires: ["tank", "triggered-ability", "play-from-zone"], triggeredAbilities: [{ when: "attacked", ruleBasis: "sfd-024-221", resolve: ({ state, item }) => {
    const cards = state.players[item.controllerId].hand.filter(card => isEquipmentGear(card) && within(card, 2, Infinity));
    item.instructedPlays = [step(item.controllerId, { ...freeReturn, from: "hand" }, cards, { optional: true, attachTo: item.instanceId })];
  } }] });
  bind("Dancing Grenade::Spell", { targets: [boardUnit], resolve: ({ state, item }) => {
    const unit = findUnit(state, item.targetInstanceIds[0]!);
    if (!unit || !item.card) return;
    const prior = state.dealActions?.filter(hit => hit.sourceObjectId === item.instanceId && hit.damageProperties.replayTurn === state.turnCount && hit.finalAmount > 0).length ?? 0;
    dealDamage(state, { sourceObjectId: item.instanceId, sourceType: "spell", responsiblePlayerId: item.controllerId, targetUnitId: unit.instanceId, baseAmount: 2,
      intrinsicBonus: item.playOriginZone === "chain" ? prior : 0, originatingEffectId: item.entityId, damageProperties: { replayTurn: state.turnCount } });
    item.instructedPlays = [step(unit.controllerId, { ...freeReturn, from: "chain", replayOccurrence: item.chainItemId, instructionPower: "Universal" }, [item.card], { optional: true })];
  } });
  const drive = "The Zero Drive::Gear";
  bind(drive, { gear: { mightBonus: 2, equipCost: { energy: 1, powerAmount: 1, powerDomain: "Mind" } }, triggeredAbilities: [{
    when: "died", keyword: "deathknell", appendedToBearer: true, ruleBasis: "sfd-090-221", resolve: ({ state, item }) => {
      const bearer = state.players.flatMap(player => player.trash).find(card => card.instanceId === item.triggerBearerInstanceId);
      if (bearer) banishLinked(state, bearer, item.instanceId);
    },
  }] });
  if (!activatedAbilitiesOf(drive).length) registerActivatedAbilities(drive, [{ effectText: "Banish this to play all units banished with it", costEnergy: 3, costPower: { amount: 1, domain: "Mind" }, costBanishSource: true,
    extraUseCondition: (_state, _player, source) => source.attachedToInstanceId ? "Requires unattached Equipment" : null,
    resolve: ({ state, chainItemId, instanceId, playerId }) => {
      const item = state.chain.find(entry => entry.chainItemId === chainItemId)!;
      item.instructedPlays = linked(state, instanceId).map(card => step(playerId, freeReturn, [card]));
    },
  }]);
}

export function registerRadInstructedContinuations(): void {
  bind("Chronobreak::Spell", { payAnyPowerAtPlay: true,
    resolve: ({ state, item }) => {
      const candidates = boardUnitsOrGears(state, item.controllerId).filter(isFaceUpUnit).map(card => card.instanceId);
      const count = Math.min(item.additionalPowerPaid ?? 0, candidates.length);
      const pending = state.pendingSequentialChoice;
      if (count > 0 && candidates.length > 1 && !pending) {
        state.pendingSequentialChoice = { kind: "orderedUnits", chainItemId: item.chainItemId, playerId: item.controllerId, remaining: [],
          groups: [{ playerId: item.controllerId, count, candidates, chosen: [] }] };
        return;
      }
      const chosen = pending?.kind === "orderedUnits" ? pending.groups[0]!.chosen : candidates.slice(0, count);
      delete state.pendingSequentialChoice;
      item.instructedPlays = [];
      for (const id of chosen) {
        const unit = findUnit(state, id);
        if (!unit || unit.controllerId !== item.controllerId) continue;
        const originalField = unit.battlefieldIndex;
        moveCardToZone(state, unit, "banishment", { banishSource: item.entityId });
        item.instructedPlays.push(step(unit.ownerId, { ...freeReturn, destination: "base", originalField }, [unit]));
      }
    },
  });
  bind("Clocktower Guardian::Unit", { cost: { energy: 8, powerAmount: 2, powerDomain: "Mind" }, triggeredAbilities: [
    ...(["played", "held"] as const).map(when => ({ when, ruleBasis: "rad-067-167", resolve: (ctx: ResolveContext) => resolveTriggeredPredict(ctx, ctx.item.entityId, 3) })),
    { when: "died", keyword: "deathknell", ruleBasis: "rad-067-167", resolve: ({ state, item }) => {
      const card = state.players[item.controllerId].mainDeck.at(-1);
      if (!card) return;
      moveCardToZone(state, card, "banishment", { banishSource: item.entityId });
      item.instructedPlays = [step(item.controllerId, waiveEnergy, [card], { optional: true })];
    } },
  ] });
  bind("Dockside Lock Up::Gear", { requires: ["deploy", "triggered-ability", "play-from-zone"], gear: { equippable: false, mightBonus: 0, equipCost: { energy: 0, powerAmount: 0, powerDomain: "Order" } }, triggeredAbilities: [
    { when: "played", ruleBasis: "rad-136-167", targets: [{ ...boardUnit, cardTypes: ["Unit"], scopeToSourceBattlefield: true }], resolve: ({ state, item }) => {
      const unit = findUnit(state, item.targetInstanceIds[0]!);
      if (unit) banishLinked(state, unit, item.instanceId);
    } },
    { when: "held", ruleBasis: "rad-136-167", resolve: ({ state, item }) => {
      const source = findBoardCard(state, item.instanceId);
      if (!source) return;
      killGear(state, source);
      if (source.zone !== "trash") return;
      item.instructedPlays = linked(state, item.instanceId).map(card => step(item.controllerId, freeReturn, [card]));
    } },
  ] });
  bind("Remember the Fallen::Spell", { resolve: ({ state, item }) => {
    const cards = state.players[item.controllerId].trash.filter(card => (card.cardType === "Gear" || card.cardType === "Unit") && within(card, 3, 1));
    item.instructedPlays = [step(item.controllerId, freeTrash, cards, { optional: true, remaining: 3 })];
  } });
}
import { privateLookCount } from "./top-card-look.js";
