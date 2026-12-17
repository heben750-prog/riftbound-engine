import type { Action, CardInstance, ChainExitReplacement, ChainItem, GameState, PlayerId, PlayResourcePrice } from "./types.js";
import { canPlayUnitToBattlefield, declaredNameTagChoice, forcedPlayRejection, forcePlayUnitFromHand, instructedGearChoices, instructedSpellChoices, playableGearDefinition, playInstructedGear, playInstructedSpell, unitResourcePrice } from "./actions.js";
import { additionalResourceQuotes, keywordElection, optionalCostQuotes } from "./next-card-discount.js";
import { costAfterTurnLedgerReduction } from "./cost-modification.js";
import { accelerateCostForPlay } from "./played-from-zone-grant.js";
import { nextPlayEffects } from "./next-play-entitlement.js";
import { additionalTargetCandidates, instructedBaseCost, playFromZoneCostFor, playFromZoneSupport, playUnitFromZone, supportsInstructedEnergyReduction, type PlayFromZoneOptions } from "./play-from-zone.js";
import { findBoardInstance } from "./triggers.js";
import { payPower } from "./resources.js";
import { entryReadyPaymentDomain, immobileEntryElections, validImmobileEntry } from "./entry-ready.js";
import { isDeployGear } from "./deploy.js";
import { instructedShowOffElections } from "./show-off.js";
import { getCardDefinition, type CardDefinition } from "./carddefs.js";
import { hasPayerDiscount, distinctUnitSets, usesElectedPayment } from "./additional-cost.js";

export function instructedPlayFormError(def: CardDefinition | undefined): string | undefined {
  if (!def || def.registrationOnly) return "missing playable definition";
  const choices = def.playTimeChoices ?? [];
  switch (def.cardType) {
    case "Unit":
      if (def.cost.discardCost && (!Number.isSafeInteger(def.cost.discardCost.count) || def.cost.discardCost.count < 1)) return "invalid Unit discard count";
      if (choices.some(choice => !(choice.kind === "show-off" || (choice.kind === "name-tag" && choice.gainOneOf?.length) ||
        (choice.kind === "additional-cost" && def.cost.additionalCost)))) return "unsupported Unit play-time choice";
      return undefined;
    case "Spell":
      if (choices.some(choice => choice.kind !== "additional-cost" && choice.kind !== "show-off")) return "unsupported Spell play-time choice";
      return undefined;
    case "Gear":
      if (!playableGearDefinition(def.entityId)) return "missing Gear play handler";
      if (def.cost.discardCost || (def.cost.additionalCost && !["return-gear", "kill-gear"].includes(def.cost.additionalCost.kind)) ||
        choices.some(choice => choice.kind !== "name-tag" && !(choice.kind === "additional-cost" && def.cost.additionalCost))) return "unsupported Gear payment or play-time choice";
      return undefined;
    default:
      return `cannot play a ${def.cardType} from Banishment`;
  }
}

export function banishedRevealPlayError(def: CardDefinition | undefined): string | undefined {
  const form = instructedPlayFormError(def);
  if (form || !def) return form;
  const cost = def.cost.additionalCost;
  if (def.cardType !== "Spell" && cost?.kind === "spend-buff" && cost.ignoresBaseCost) return "additional cost waiving the printed price";
  if (def.cardType !== "Spell" && cost && "energyReduction" in cost && cost.energyReduction && !supportsInstructedEnergyReduction(cost)) return "additional-cost Energy reduction";
  if (def.cardType === "Spell" && hasPayerDiscount(cost)) return "elected payer discount on a Spell";
  if (def.cardType === "Gear" && (def.costReductionIf || def.costReductionByHighestFriendlyMight)) return "conditional printed price";
  return undefined;
}

export interface ZonePlayInstruction {
  from: "hand" | "trash" | "banishment" | "mainDeck";
  destination: "base" | "here" | "controlledBattlefield" | "ordinary" | "forcedBattlefield";
  ignore?: "energy" | "all";
  energyReduction?: number;
  alternateCost?: PlayFromZoneOptions["alternateCost"];
  instructionPower?: string;
  originalField?: number;
  requiredField?: number;
  exitReplacement?: ChainExitReplacement;
}

export type PlayInstruction = ZonePlayInstruction | (Omit<ZonePlayInstruction, "from"> & { from: "chain"; replayOccurrence: string });

export interface InstructedPlayStep {
  chooser: PlayerId;
  instruction: PlayInstruction;
  candidates: { instanceId: string; owner: PlayerId }[];
  optional?: true;
  remaining?: number;
  attachTo?: string;
}

type Play = Extract<Action, { type: "playCard" }>;
type Source = Pick<ChainItem, "instanceId" | "controllerId" | "fromFacedown" | "facedownOriginField">;

export function hasGrantedPlayChoice(state: GameState, player: PlayerId, card: CardInstance): boolean {
  if (card.cardType === "Unit") return !!entryReadyPaymentDomain(state, player, getCardDefinition(card.entityId))
    || validImmobileEntry(getCardDefinition(card.entityId), true)
    || nextPlayEffects(state, player, "Unit").some(effect => effect.accelerate || effect.anyBattlefield);
  return card.cardType === "Spell" && nextPlayEffects(state, player, "Spell").some(effect => effect.repeatAtBaseCost);
}

function unitOptions(item: Source, owner: PlayerId, instruction: ZonePlayInstruction, play: Play): PlayFromZoneOptions {
  return { ...instruction, playerId: item.controllerId, sourceOwnerId: owner, instanceId: play.instanceId,
    namedTag: play.namedTag, discardInstanceId: play.discardInstanceId, discardPayerIds: play.discardPayerIds, discardCostDeclined: play.discardCostDeclined,
    showOffRecords: play.showOffRecords, showOffDeclined: play.showOffDeclined,
    destination: play.battlefieldIndex === undefined ? { kind: "base" } : { kind: "battlefield", battlefieldIndex: play.battlefieldIndex },
    payAccelerate: play.payAccelerate, keywordEnergyCredits: play.keywordEnergyCredits, payDragonRoost: play.payDragonRoost,
    payEntryReady: play.payEntryReady,
    enterReadyImmobile: play.enterReadyImmobile,
    // 356.1.b — the same elected answer the player committed on the chosen play.
    additionalCost: play.additionalCostDeclined === true
      ? { pay: false }
      : play.additionalCostPaid === true
        ? { pay: true, energyCredits: play.energyCredits, targetId: play.additionalCostTargetId, targetIds: play.additionalCostTargetIds }
        : undefined };
}

/** 422.3 — the answer variants to a printed additional cost, in stable order. */
export function additionalCostVariants(
  state: GameState,
  playerId: PlayerId,
  def: CardDefinition,
  affordabilityOnly = false,
): Partial<Play>[] {
  const spec = def.cost.additionalCost;
  if (spec === undefined) return [];
  const targets = additionalTargetCandidates(state, playerId, spec);
  let paid: Partial<Play>[];
  if (spec.kind === "pay-energy") paid = additionalResourceQuotes(state, playerId, spec).map(quote => ({ additionalCostPaid: true,
    ...(quote.energyCredits !== undefined && { energyCredits: quote.energyCredits }) }));
  else if (spec.kind === "pay-xp") paid = [{ additionalCostPaid: true }];
  else if (targets.length && hasPayerDiscount(spec) && spec.payerDiscount === "power-per-payer") {
    const sets = affordabilityOnly ? [targets] : targets.flatMap((_, index) => distinctUnitSets(targets, index + 1));
    paid = sets.map(ids => ({ additionalCostPaid: true, additionalCostTargetIds: ids }));
  } else paid = targets.map(id => ({ additionalCostPaid: true, additionalCostTargetId: id }));
  return spec.optional ? [...paid, { additionalCostDeclined: true }] : paid;
}

export function hasInstructedPlay(state: GameState, player: PlayerId, card: CardInstance, instruction: PlayInstruction): boolean {
  return choicesForInstructedPlay(state, { controllerId: player, instanceId: card.instanceId }, card.ownerId, instruction, card.instanceId).length > 0;
}

export function choicesForInstructedPlay(state: GameState, item: Source, owner: PlayerId, instruction: PlayInstruction, instanceId: string,
  prices?: Map<Play, PlayResourcePrice>): Play[] {
  if (instruction.destination === "forcedBattlefield") {
    const battlefieldIndex = instruction.requiredField;
    if (instruction.from !== "hand" || owner !== item.controllerId || battlefieldIndex === undefined || forcedPlayRejection(state, owner, instanceId, battlefieldIndex)) return [];
    const play: Play = { type: "playCard", player: owner, instanceId, battlefieldIndex };
    const plays = nextPlayEffects(state, owner, "Unit").some(effect => effect.accelerate) ? [play, { ...play, payAccelerate: true }] : [play];
    const card = state.players[owner].hand.find(candidate => candidate.instanceId === instanceId)!;
    const def = getCardDefinition(card.entityId);
    const entries: Play[] = entryReadyPaymentDomain(state, owner, def)
      ? plays.flatMap(choice => [choice, { ...choice, payEntryReady: true }]) : plays;
    const tags = declaredNameTagChoice(def)?.gainOneOf;
    return immobileEntryElections(def, tags ? entries.flatMap(entry => tags.map(namedTag => ({ ...entry, namedTag }))) : entries);
  }
  if (instruction.instructionPower) {
    const players = [...state.players] as GameState["players"];
    players[item.controllerId] = structuredClone(players[item.controllerId]);
    if (!payPower(players[item.controllerId], instruction.instructionPower, 1)) return [];
    state = { ...state, players };
  }
  const card = instruction.from === "chain"
    ? state.chain.find(entry => entry.chainItemId === instruction.replayOccurrence && entry.instanceId === instanceId)?.card
    : state.players[owner][instruction.from].find(candidate => candidate.instanceId === instanceId);
  if (!card) return [];
  const def = getCardDefinition(card.entityId);
  if (!def || (card.cardType === "Unit" && instructedPlayFormError(def))) return [];
  const player = item.controllerId;
  if (card.cardType === "Spell") {
    return instructedSpellChoices(state, player, card, instructedBaseCost(costAfterTurnLedgerReduction(state, item.controllerId, def), instruction));
  }
  if (instruction.from === "chain" || (card.cardType !== "Unit" && card.cardType !== "Gear")) return [];
  const here = item.facedownOriginField ?? findBoardInstance(state, item.instanceId)?.battlefieldIndex;
  let fields: (number | undefined)[];
  if (instruction.requiredField !== undefined) {
    fields = [instruction.requiredField];
  } else if ((item.fromFacedown && card.cardType === "Unit") || instruction.destination === "here") {
    if (here === undefined || (instruction.destination === "controlledBattlefield" && state.battlefields[here]?.controllerId !== player)) return [];
    fields = [here];
  } else if (instruction.originalField !== undefined) {
    fields = [undefined, instruction.originalField];
  } else if (instruction.destination === "controlledBattlefield") {
    fields = state.battlefields.filter(field => field.controllerId === player).map(field => field.index);
  } else if (instruction.destination === "ordinary") {
    fields = [undefined, ...state.battlefields.map(field => field.index).filter(index =>
      card.cardType === "Unit" ? canPlayUnitToBattlefield(state, player, card, index, true) : isDeployGear(card))];
  } else fields = [undefined];
  const plays: Play[] = [];
  const discard = card.cardType === "Unit" ? def.cost.discardCost : undefined;
  const discardChoices: Partial<Play>[] = discard ? distinctUnitSets(
    state.players[player].hand.filter(card => card.instanceId !== instanceId).map(card => card.instanceId), discard.count,
  ).map(ids => ids.length === 1 ? { discardInstanceId: ids[0]! } : { discardPayerIds: ids }) : [{}];
  if (discard?.optional) discardChoices.push({ discardCostDeclined: true });
  const entryReadyDomain = entryReadyPaymentDomain(state, player, def);
  const offer = (play: Play, support: ReturnType<typeof playFromZoneSupport>) => {
    if (!support.supported) return;
    plays.push(play);
    if (entryReadyDomain) {
      const paid = { ...play, payEntryReady: true as const };
      if (playFromZoneSupport(state, unitOptions(item, owner, instruction, paid)).supported) plays.push(paid);
    }
    if (prices && usesElectedPayment(def.cost.additionalCost)) prices.set(play, unitResourcePrice(support.cost!, support.accelerate));
  };
  for (const battlefieldIndex of fields) {
    const base = { type: "playCard" as const, player, instanceId, ...(battlefieldIndex !== undefined && { battlefieldIndex }) };
    if (card.cardType === "Gear") {
      for (const election of def.cost.additionalCost ? additionalCostVariants(state, player, def) : [{}]) {
        const play = { ...base, ...election };
        const cost = playFromZoneCostFor(state, card, unitOptions(item, owner, instruction, play));
        if (cost) plays.push(...instructedGearChoices(state, card, play, cost));
      }
      continue;
    }
    for (const roost of [false, true]) {
      const play = roost ? { ...base, payDragonRoost: true as const } : base;
      const costs = def.cost.additionalCost ? additionalCostVariants(state, player, def) : [{}];
      const showOff = def.playTimeChoices?.find(choice => choice.kind === "show-off");
      const withShow = showOff ? costs.flatMap(cost => instructedShowOffElections(state, player, card, showOff.spec).map(answer => ({ ...cost, ...answer }))) : costs;
      const tags = declaredNameTagChoice(def)?.gainOneOf;
      const tagged = tags ? withShow.flatMap(cost => tags.map(namedTag => ({ ...cost, namedTag }))) : withShow;
      const variants = discard ? tagged.flatMap(cost => discardChoices.map(choice => ({ ...cost, ...choice }))) : tagged;
      for (const variant of variants) {
        const elected = { ...play, ...variant };
        const options = unitOptions(item, owner, instruction, elected);
        const support = playFromZoneSupport(state, options);
        offer(elected, support);
        if (support.reason !== "accelerate-choice") continue;
        const keywords = [{ payAccelerate: false }, ...optionalCostQuotes(state, player, accelerateCostForPlay(state, card, instruction.from, player)!)
          .map(quote => ({ payAccelerate: true, ...keywordElection(quote) }))];
        for (const keyword of keywords) {
          offer({ ...elected, ...keyword }, playFromZoneSupport(state, { ...options, ...keyword }));
        }
      }
    }
  }
  return immobileEntryElections(def, plays);
}

export function resolveInstructedPlay(state: GameState, item: Source, owner: PlayerId, instruction: PlayInstruction, play: Play): void {
  if (instruction.destination === "forcedBattlefield" && instruction.requiredField !== undefined) {
    forcePlayUnitFromHand(state, owner, play.instanceId, instruction.requiredField, play.payAccelerate, play.payEntryReady, play.namedTag, play.enterReadyImmobile);
    return;
  }
  const occurrence = instruction.from === "chain" ? state.chain.find(entry => entry.chainItemId === instruction.replayOccurrence && entry.instanceId === play.instanceId) : undefined;
  const card = instruction.from === "chain" ? occurrence?.card : state.players[owner][instruction.from].find(candidate => candidate.instanceId === play.instanceId);
  if (!card) return;
  if (instruction.instructionPower && !payPower(state.players[item.controllerId], instruction.instructionPower, 1)) return;
  if (card.cardType === "Spell") {
    const def = getCardDefinition(card.entityId);
    if (!def) return;
    const cost = instructedBaseCost(costAfterTurnLedgerReduction(state, item.controllerId, def), instruction);
    playInstructedSpell(state, card, instruction.from, cost, play, occurrence, instruction.exitReplacement);
    return;
  }
  if (instruction.from === "chain") return;
  const options = unitOptions(item, owner, instruction, play);
  if (card.cardType === "Unit") playUnitFromZone(state, options);
  if (card.cardType === "Gear") {
    const cost = playFromZoneCostFor(state, card, options);
    if (cost) playInstructedGear(state, card, instruction.from, cost, play);
  }
}
