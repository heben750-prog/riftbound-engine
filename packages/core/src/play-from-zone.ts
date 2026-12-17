/**
 * P3 — effect-made play of a Unit from a non-Board zone (Trash / Banishment / Hand).
 *
 * Single entry point for the "play a unit from <zone> to <location>, ignoring its cost"
 * family: Portal Rescue, Temporal Breach, Thrill of the Hunt, The Harrowing, Soulgorger,
 * Flame Chompers (cards-prod-nh.ts). Cards pass the player, the zone, the destination and
 * how much of the printed cost is waived; nothing here knows a card by name.
 *
 * Rule basis:
 *  - 356.1 "ignoring its cost": `ignore: "all"` waives Energy AND Power; `ignore: "energy"`
 *    waives Energy only, the printed Power is still paid ("You must still pay its Power
 *    cost"). `energyReduction` is the 131.2.a reduction (Energy only, clamped at 0).
 *  - 356/357 + 358.5: the payment happens BEFORE the card leaves its zone; Energy and Power
 *    are one atomic payment (a Power failure restores the Energy).
 *  - 148.1.a: a Unit played with no stated location enters the player's Base; 355.2: a
 *    Battlefield destination must exist (explicit rejection, no clamp).
 *  - 108.6.a / 428.1: Banishment is the OWNER's; the card is taken from there by the owner's
 *    container, and its CONTROLLER becomes the player who plays it.
 *  - 143.4 / 369.3: default exhausted; a printed or conditional "enters ready" is an entry
 *    state (entry-ready.ts). 124.1: the card is a new object on the Board.
 *  - 383.4.a: `played`, `unitPlayed` and `cardPlayed` facts are emitted exactly as for a hand
 *    play, so "when you play me" and Legion bookkeeping behave identically.
 *
 * Atomicity contract (for callers that banish first, e.g. Portal Rescue): `playFromZoneRejection`
 * is a pure read. A caller that must banish before playing checks it FIRST, so a play that
 * cannot happen never leaves a banish behind by accident. Once the check passes, `playUnitFromZone`
 * cannot fail: payment is pre-checked and the zone removal is the last step before placement.
 *
 * Dragon Roost (ven-157-166, 355.1.a / 355.2.b): `payDragonRoost` is the paid optional additional
 * cost "Any player may pay [rainbow][rainbow] … If they do, they play it to this battlefield." It is
 * a choice the effect path cannot ask for, so it is an explicit option: absent = not paid. A paid
 * Dragon is played to the Roost (and only there); a Dragon may not be placed on the Roost unpaid.
 *
 * 423.3: a discard additional cost requires the full set of hand payers before placement.
 */
import type { CardInstance, GameState, PlayerId, PlayPaymentReceipt } from "./types.js";
import { payDiscardCostFromHand, publishNamedDiscardCost, DiscardPauseSignal } from "./discard.js";
import { instructedShowOffElections } from "./show-off.js";
import { isDeepStrictEqual } from "node:util";
import type { CardDefinition, CostSpec } from "./carddefs.js";
import {
  canPayAdditionalXp, canPayKillUnit, canPayKillUnitOrGear, canPayReturnGear,
  canPaySpendBuff, exhaustUnitCandidates, killUnitCandidates, killUnitOrGearCandidates,
  payAdditionalXp, payExhaustUnit, payKillUnit, payKillUnitOrGear, payReturnGear,
  paySpendBuff, returnGearCandidates, spendBuffCandidates,
  canPayKillGear, canPayReturnUnit, killGearCandidates, returnUnitCandidates, payKillGear, payReturnUnit,
  hasPayerDiscount, legalPayerSet, priceFromPayers, readyLegendPayers, payExhaustLegend, usesElectedPayment,
} from "./additional-cost.js";
import { stampBoardEntry } from "./board-entry.js";
import { UnsupportedRule, applyContestedOnArrival, clearMarkedDamage } from "./effects.js";
import { unitPlayEntryField } from "./battlefield-slot.js";
import { findBoardCard } from "./gear.js";
import { isTokenEntity } from "./tokens.js";
import { costOfObject, getCardDefinition } from "./carddefs.js";
import { applyUnitEntryState, entryReadyPaymentDomain, validImmobileEntry } from "./entry-ready.js";
import { markCardPlayed } from "./legion.js";
import { applyNextCardDiscount, electedOptionalCost, additionalResourceQuotes, nextPlayEffects } from "./next-card-discount.js";
import { applyPlayEnergyDiscounts } from "./spell-discounts.js";
import { battlefieldCostReductionFor, costAfterTurnLedgerReduction, withPlaySurcharge } from "./cost-modification.js";
import { assertPlayAllowed, cardPlayLockRejection } from "./play-lock.js";
import { payEnergy, payPlaySurcharge, payPower } from "./resources.js";
import { permitsPlayDestination } from "./turn-ledger.js";
import { restorePayment, snapshotPayment } from "./rollback.js";
import { PendingPlayCancelled } from "./transaction.js";
import { pushTriggerEvent } from "./triggers.js";
// Circular import (actions.ts <-> here) is safe: only called at runtime (same as play-from-trash.ts).
import { canAffordWithPowerFees, canAffordTrashPlayCost, finishUnitPlay, prepayRestricted, reduceCostByRestricted, unitPlayCostAfterCardEffectsFor } from "./actions.js";
import { paymentContextFor } from "./restricted-resources.js";
import { accelerateCostForPlay, grantedAccelerateCostFor } from "./played-from-zone-grant.js";
import { DRAGON_ROOST_ENTITY_ID, dragonRoostCost } from "./cards-dragon-roost.js";
import { isDragonIdentity } from "./unit-identity.js";

const PREFIX = "PlayFromZone";

/** Where the Unit is played to. `base`: 148.1.a. `battlefield`: 355.2 (index must exist). */
export type PlayFromZoneDestination =
  | { readonly kind: "base" }
  | { readonly kind: "battlefield"; readonly battlefieldIndex: number };

/** The zone the card is taken from. `trash` / `hand` = the playing player's; `banishment` = the owner's. */
// REKSAI-BATCH — "mainDeck": the playing player's own Main Deck (Rek'sai, Void Burrower reveals a
// card and may play it). Additive: hand / trash / banishment callers are byte-unchanged.
export type PlayFromZoneSource = "hand" | "trash" | "banishment" | "mainDeck";

export interface PlayFromZoneOptions {
  namedTag?: string;
  discardInstanceId?: string;
  discardPayerIds?: string[];
  discardCostDeclined?: boolean;
  showOffRecords?: import("./types.js").ShowOffRecord[];
  showOffDeclined?: boolean;
  /** The player who plays the Unit; becomes its controller (and the player whose "played" facts fire). */
  readonly playerId: PlayerId;
  readonly instanceId: string;
  readonly from: PlayFromZoneSource;
  readonly sourceOwnerId?: PlayerId;
  readonly destination: PlayFromZoneDestination;
  /**
   * 356.1: `all` = no Energy and no Power; `energy` = Energy waived, printed Power paid. Absent = none.
   * PLAYED-FROM-ZONE (ruling, core-20261009:356.1.b.3 Legion Rearguard example): `ignore: "all"` zeroes only the
   * BASE cost. A granted [Accelerate] (805.1.b) is an optional additional cost and is NOT exempted: when
   * `payAccelerate: true`, the 1 Energy + 1 Power is added to the Total Cost and paid (see placeFromZone).
   */
  readonly ignore?: "all" | "energy";
  readonly alternateCost?: Pick<CostSpec, "energy" | "powerAmount" | "powerDomain">;
  /** 131.2.a: Energy-only reduction, clamped at zero (Here to Help-style). Absent = 0. */
  readonly energyReduction?: number;
  /**
   * PLAYED-FROM-ZONE: answer for the optional [Accelerate] cost a friendly Rek'Sai - Breacher grants to a
   * non-hand play (805.1.b). Required when the grant applies: this effect path cannot ask the player,
   * so an absent answer is refused (`accelerate-choice`), never silently treated as "not paid".
   * `true` pays 1 Energy + 1 Power of the unit's Domain and the unit enters ready (805.6).
   */
  readonly payAccelerate?: boolean;
  readonly payEntryReady?: true;
  readonly enterReadyImmobile?: true;
  readonly keywordEnergyCredits?: number;
  /**
   * 356.1.b / 422.3 — the answer to the card's printed non-discard additional cost
   * (`cost.additionalCost`). "Ignoring its cost" waives only the BASE cost; an
   * additional cost is still quoted and collected on the instructed play. This
   * effect path cannot ask the player, so the answer must be supplied explicitly
   * (`pay: true` + `targetId` for a target-based form). Omitted on a card that
   * prints one is refused (`additional-cost-choice`), never silently skipped.
   */
  readonly additionalCost?: AdditionalCostAnswer;
  /**
   * ven-157-166 Dragon Roost: `true` pays the [rainbow][rainbow] fee (2 Power of any Domain) on
   * top of the base cost and plays the Dragon to the Dragon Roost. Valid only for a Dragon Unit
   * whose destination is a Dragon Roost in play; a Roost destination requires it.
   */
  readonly payDragonRoost?: true;
}

export type PlayFromZoneRejection =
  | "not-in-zone"
  | "not-unit"
  | "no-definition"
  | "extra-cost"
  | "additional-cost-choice"
  | "additional-cost-target"
  | "additional-cost"
  | "destination"
  | "cannot-afford"
  | "play-locked"
  | "accelerate-choice"
  | "no-accelerate"
  | "dragon-roost";

export interface PlayFromZoneSupport {
  readonly supported: boolean;
  readonly reason?: PlayFromZoneRejection;
  readonly error?: string;
  readonly card?: CardInstance;
  /** The Energy and Power the play actually pays (after waiver and reduction). */
  readonly cost?: CostSpec;
  readonly accelerate?: CostSpec;
  readonly entryReadyDomain?: string;
  readonly pool?: CostSpec;
  readonly fee?: CostSpec;
}

/**
 * The card as it sits in the source zone, or undefined. `hand` / `trash` look in the playing
 * player's container; `banishment` looks in the OWNER's (108.6.a) — the instanceId is unique,
 * so the owner is found by scanning both Banishments.
 */
export function findInPlayFromZoneSource(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
  from: PlayFromZoneSource,
  sourceOwnerId?: PlayerId,
): CardInstance | undefined {
  if (from !== "banishment" || sourceOwnerId !== undefined) {
    return state.players[sourceOwnerId ?? playerId]?.[from].find(card => card.instanceId === instanceId);
  }
  for (const player of state.players) {
    const card = player.banishment.find((c) => c.instanceId === instanceId);
    if (card !== undefined) return card;
  }
  return undefined;
}

/** 356.1.b — the elected answer to a printed `cost.additionalCost` on an effect-made play. */
export interface AdditionalCostAnswer {
  readonly pay: boolean;
  readonly energyCredits?: number;
  /** The Board object paying a target-based cost (exhaust / kill / return / spend-buff). */
  readonly targetId?: string;
  readonly targetIds?: readonly string[];
}

type AdditionalCostSpec = NonNullable<CardDefinition["cost"]["additionalCost"]>;

/** 422.3 — legal payers for a target-based additional cost, in stable order. */
export function additionalTargetCandidates(
  state: GameState,
  playerId: PlayerId,
  spec: AdditionalCostSpec,
): string[] {
  switch (spec.kind) {
    case "exhaust-legend": return readyLegendPayers(state, playerId).map(legend => legend.instanceId);
    case "exhaust-unit": return exhaustUnitCandidates(state, playerId);
    case "kill-unit": return killUnitCandidates(state, playerId, spec.filter);
    case "kill-unit-or-gear": return killUnitOrGearCandidates(state, playerId);
    case "kill-gear": return killGearCandidates(state, playerId);
    case "return-unit": return returnUnitCandidates(state, playerId);
    case "return-gear": return returnGearCandidates(state, playerId);
    case "spend-buff": return spendBuffCandidates(state, playerId);
    default: return [];
  }
}

function additionalTargetPayable(
  state: GameState,
  playerId: PlayerId,
  spec: AdditionalCostSpec,
): boolean {
  switch (spec.kind) {
    case "exhaust-legend":
    case "exhaust-unit": return additionalTargetCandidates(state, playerId, spec).length > 0;
    case "kill-unit": return canPayKillUnit(state, playerId, spec.filter);
    case "kill-unit-or-gear": return canPayKillUnitOrGear(state, playerId);
    case "kill-gear": return canPayKillGear(state, playerId);
    case "return-unit": return canPayReturnUnit(state, playerId);
    case "return-gear": return canPayReturnGear(state, playerId);
    case "spend-buff": return canPaySpendBuff(state, playerId);
    default: return false;
  }
}

export function payAdditionalTarget(
  state: GameState,
  playerId: PlayerId,
  spec: AdditionalCostSpec,
  targetId: string,
  receipt?: PlayPaymentReceipt,
): boolean {
  const payer = receipt && (findBoardCard(state, targetId) ?? readyLegendPayers(state, playerId).find(card => card.instanceId === targetId));
  const printed = payer && costOfObject(state, { kind: isTokenEntity(payer.entityId) ? "token" : "boardCard", instanceId: targetId });
  const entry = payer && { kind: "payer" as const, payment: spec.kind, instanceId: targetId, entityId: payer.entityId,
    printedEnergy: printed?.energy ?? payer.energy ?? 0, printedPower: printed?.powerAmount ?? payer.power ?? 0,
    ...(payer.zone === "battlefield" && { battlefieldIndex: payer.battlefieldIndex }) };
  if (!collectAdditionalTarget(state, playerId, spec, targetId)) return false;
  if (entry) receipt!.push(entry);
  return true;
}

function collectAdditionalTarget(
  state: GameState,
  playerId: PlayerId,
  spec: AdditionalCostSpec,
  targetId: string,
): boolean {
  switch (spec.kind) {
    case "exhaust-legend": return payExhaustLegend(state, playerId, targetId);
    case "exhaust-unit": return payExhaustUnit(state, playerId, targetId);
    case "kill-unit": return payKillUnit(state, playerId, targetId, spec.filter);
    case "kill-unit-or-gear": return payKillUnitOrGear(state, playerId, targetId);
    case "kill-gear": return payKillGear(state, playerId, targetId);
    case "return-unit": return payReturnUnit(state, playerId, targetId);
    case "return-gear": return payReturnGear(state, playerId, targetId);
    case "spend-buff": return paySpendBuff(state, playerId, targetId);
    default: return false;
  }
}

export function payElectedPayers(state: GameState, player: PlayerId, spec: AdditionalCostSpec, ids: readonly string[], receipt?: PlayPaymentReceipt): void {
  for (const id of ids) {
    if (!payAdditionalTarget(state, player, spec, id, receipt)) throw new PendingPlayCancelled(`Could not collect the elected payment from ${id} (358.2)`);
  }
}

/** Sum two optional cost components into the single `extra` slot affordability takes. */
function sumCosts(a: CostSpec | undefined, b: CostSpec | undefined): CostSpec | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return {
    energy: a.energy + b.energy,
    powerAmount: a.powerAmount + b.powerAmount,
    powerDomain: b.powerAmount > 0 ? b.powerDomain : a.powerDomain,
    ...(b.powerAmount > 0 && b.powerDomains !== undefined ? { powerDomains: b.powerDomains } : {}),
  };
}

export function instructedBaseCost(printed: CostSpec, options: Pick<PlayFromZoneOptions, "ignore" | "energyReduction" | "alternateCost">): CostSpec {
  if (options.alternateCost) return { ...printed, ...options.alternateCost, powerDomains: undefined };
  return {
    ...printed,
    energy: options.ignore === undefined ? Math.max(0, printed.energy - (options.energyReduction ?? 0)) : 0,
    powerAmount: options.ignore === "all" ? 0 : printed.powerAmount,
  };
}

type DiscardElection = Pick<PlayFromZoneOptions, "discardInstanceId" | "discardPayerIds">;

function electedDiscardPayers(election: DiscardElection): string[] | undefined {
  return election.discardPayerIds ?? (election.discardInstanceId === undefined ? undefined : [election.discardInstanceId]);
}

type ZonePricing = DiscardElection & Pick<PlayFromZoneOptions, "playerId" | "ignore" | "energyReduction" | "alternateCost" | "additionalCost"> & {
  from?: PlayFromZoneSource; destination?: PlayFromZoneDestination;
};

export function supportsInstructedEnergyReduction(spec?: AdditionalCostSpec) {
  return spec?.kind === "return-gear" || spec?.kind === "pay-xp" || spec?.kind === "kill-unit" || spec?.kind === "kill-unit-or-gear";
}

function playFromZoneQuote(
  state: GameState,
  card: CardInstance,
  options: ZonePricing,
  accelerate?: CostSpec,
) {
  const def = getCardDefinition(card.entityId);
  if (def === undefined) return undefined;
  // Q1d: an effect-caused play from a zone is a play, so the player's "next card"
  // credit (Astral Heron) prices it too. The shared function, not a local copy.
  const field = options.destination?.kind === "battlefield" ? options.destination.battlefieldIndex : undefined;
  const printed = instructedBaseCost(def.cost, { ignore: options.ignore, alternateCost: options.alternateCost });
  const priced = card.cardType === "Unit" && !options.ignore && !options.alternateCost
    ? unitPlayCostAfterCardEffectsFor(state, options.playerId, card, field)
    : costAfterTurnLedgerReduction(state, options.playerId, def, withPlaySurcharge(state, options.playerId, card, printed, field));
  const cost = applyPlayEnergyDiscounts(state, options.playerId, card, priced, { from: options.from ?? card.zone });
  const instructionDiscount = options.alternateCost || options.ignore ? 0 : options.energyReduction ?? 0;
  const discardDiscount = electedDiscardPayers(options)?.length ? def.cost.discardCost?.energyReduction ?? 0 : 0;
  const answer = options.additionalCost;
  const spec = def.cost.additionalCost;
  const additionalDiscount = answer?.pay && supportsInstructedEnergyReduction(spec) ? spec.energyReduction ?? 0 : 0;
  const discount = instructionDiscount + discardDiscount + additionalDiscount + battlefieldCostReductionFor(state, options.playerId, card.cardType, field);
  const base = discount ? { ...cost, energy: Math.max(0, cost.energy - discount) } : cost;
  const quote = answer?.pay && hasPayerDiscount(spec) ? priceFromPayers(state, spec, answer.targetIds ?? [answer.targetId!], base, accelerate)
    : { cost: base, accelerate };
  return { cost: applyNextCardDiscount(state, options.playerId, quote.cost, def.cardType), accelerate: quote.accelerate };
}

export function playFromZoneCostFor(state: GameState, card: CardInstance, options: ZonePricing): CostSpec | undefined {
  return playFromZoneQuote(state, card, options)?.cost;
}

/**
 * Pure legality read for a card that is ALREADY known (the zone-membership check is the caller's).
 * Used directly by banish-then-play callers, which check the play before banishing.
 */
export function playFromZoneRejection(
  state: GameState,
  card: CardInstance,
  options: PlayFromZoneOptions,
): PlayFromZoneSupport {
  // Brynhir Thundersong (350.1, 383.4.a.1, 317.2.c): an effect-made play is still a play by the
  // player; the shared lock judgement (play-lock.ts) applies on this route exactly as on actions.
  const lockError = cardPlayLockRejection(state, options.playerId, card);
  if (lockError !== undefined) return { supported: false, reason: "play-locked", card, error: lockError };
  if (card.cardType !== "Unit") return { supported: false, reason: "not-unit", card };
  const def = getCardDefinition(card.entityId);
  if (def === undefined || def.registrationOnly) return { supported: false, reason: "no-definition", card };
  if (!validImmobileEntry(def, options.enterReadyImmobile)) return { supported: false, reason: "extra-cost", card, error: "Unavailable immobile entry election" };

  // 356.1.b — "ignoring its cost" waives only the BASE cost. A printed non-discard
  // additional cost is still quoted and collected on the instructed play, so it is
  // answered explicitly here by the instructed play's chooser.
  const discard = def.cost.discardCost;
  const payers = electedDiscardPayers(options);
  if (discard || payers || options.discardCostDeclined) {
    const valid = discard && Number.isSafeInteger(discard.count) && discard.count > 0 && (options.discardCostDeclined
      ? discard.optional && payers === undefined
      : payers?.length === discard.count && new Set(payers).size === discard.count &&
        (options.discardInstanceId === undefined || options.discardPayerIds === undefined) &&
        payers.every(id => id !== card.instanceId && state.players[options.playerId].hand.some(payer => payer.instanceId === id)));
    if (!valid) return { supported: false, reason: "extra-cost", card, error: "Choose a legal discard payment or decline the optional cost" };
  }
  if (options.namedTag !== undefined && !def.playTimeChoices?.some(choice => choice.kind === "name-tag" && choice.gainOneOf?.includes(options.namedTag!))) {
    return { supported: false, reason: "extra-cost", card, error: "Invalid named tag" };
  }
  if (def.playTimeChoices?.some(choice => {
    if (choice.kind === "name-tag") return !choice.gainOneOf?.includes(options.namedTag ?? "");
    if (choice.kind === "show-off") return !instructedShowOffElections(state, options.playerId, card, choice.spec).some(answer =>
      answer.showOffDeclined === options.showOffDeclined && isDeepStrictEqual(answer.showOffRecords, options.showOffRecords));
    return choice.kind !== "additional-cost" || !def.cost.additionalCost;
  })) {
    return {
      supported: false,
      reason: "extra-cost",
      card,
      error: `Card ${card.instanceId} prints a discard cost / play-time choice that the play-from-zone path does not support`,
    };
  }
  const additional = def.cost.additionalCost;
  if (additional !== undefined) {
    const answer = options.additionalCost;
    if (answer === undefined) {
      return { supported: false, reason: "additional-cost-choice", card,
        error: `Card ${card.instanceId} prints an additional cost; the effect path requires an explicit answer (356.1.b)` };
    }
    if (answer.pay === false && !additional.optional) {
      return { supported: false, reason: "additional-cost", card,
        error: `Card ${card.instanceId} prints a MANDATORY additional cost (${additional.kind}); it cannot be declined` };
    }
    if (answer.pay === true) {
      if (additional.kind === "pay-xp") {
        if (!canPayAdditionalXp(state, options.playerId, additional.amount)) {
          return { supported: false, reason: "additional-cost", card,
            error: `Card ${card.instanceId}: not enough XP for the additional cost (${additional.amount})` };
        }
      } else if (usesElectedPayment(additional)) {
        if (!legalPayerSet(state, options.playerId, additional, answer.targetIds ?? (answer.targetId ? [answer.targetId] : []))) {
          return { supported: false, reason: "additional-cost-target", card, error: "Invalid physical payment election" };
        }
      } else if (additional.kind !== "pay-energy") {
        const target = answer.targetId;
        const candidates = additionalTargetCandidates(state, options.playerId, additional);
        if (target === undefined || !candidates.includes(target)) {
          return { supported: false, reason: "additional-cost-target", card,
            error: `Card ${card.instanceId}: additional cost ${additional.kind} needs a legal friendly target` };
        }
        if (!additionalTargetPayable(state, options.playerId, additional)) {
          return { supported: false, reason: "additional-cost", card,
            error: `Card ${card.instanceId}: the additional cost ${additional.kind} cannot be paid (422.3)` };
        }
      }
    }
  }

  // 355.2: the destination must exist (explicit rejection, no clamp). Base needs no index.
  const { destination } = options;
  if (!permitsPlayDestination(state, options.playerId, card, destination.kind === "battlefield" ? destination.battlefieldIndex : undefined)) {
    return { supported: false, reason: "destination", card, error: "Illegal unit play destination" };
  }
  if (destination.kind === "battlefield") {
    const index = destination.battlefieldIndex;
    if (!Number.isInteger(index) || index < 0 || index >= state.battlefields.length ||
      getCardDefinition(state.battlefields[index]!.cardEntityId)?.unitsCannotBePlayedHere) {
      return {
        supported: false,
        reason: "destination",
        card,
        error: `invalid battlefieldIndex ${String(index)} for card ${card.instanceId}`,
      };
    }
  }

  // ven-157-166 Dragon Roost — 355.2.b: the Roost is a legal location for a Dragon only as the paid
  // additional cost. A paid fee needs a Dragon and the Roost as the destination; a Dragon sent to
  // the Roost needs the fee. Both directions are refused explicitly.
  const roostDestination = destination.kind === "battlefield"
    && state.battlefields[destination.battlefieldIndex]!.cardEntityId === DRAGON_ROOST_ENTITY_ID;
  const dragon = isDragonIdentity(card.entityId, card.tags ?? []);
  if (options.payDragonRoost === true) {
    if (!dragon) {
      return { supported: false, reason: "dragon-roost", card, error: `${def.name} is not a Dragon; payDragonRoost is not a legal choice (ven-157-166)` };
    }
    if (!roostDestination) {
      return { supported: false, reason: "dragon-roost", card, error: "payDragonRoost requires the Dragon Roost as the destination (ven-157-166, 355.2.b)" };
    }
  } else if (roostDestination && dragon && !nextPlayEffects(state, options.playerId, "Unit").some(effect => effect.anyBattlefield)) {
    return { supported: false, reason: "dragon-roost", card, error: `Dragon ${card.instanceId} may be played to the Dragon Roost only with its paid fee (ven-157-166)` };
  }

  // 356.1 / 131.2.a: affordability against the SAME cost apply pays.
  // PLAYED-FROM-ZONE (805.1.b): the granted [Accelerate] is an optional additional cost. It is paid
  // only on an explicit `payAccelerate: true`; the grant applying with no answer is refused.
  const accelerateForPlay = options.from === "banishment" || usesElectedPayment(additional) ? accelerateCostForPlay : grantedAccelerateCostFor;
  const accelerateCost = accelerateForPlay(state, card, options.from, options.playerId);
  if (accelerateCost && options.payAccelerate === undefined) {
    return {
      supported: false,
      reason: "accelerate-choice",
      card,
      error: `Choose whether to pay the [Accelerate] cost for ${card.instanceId} (805.1)`,
    };
  }
  if (options.payAccelerate === true && !accelerateCost) {
    return {
      supported: false,
      reason: "no-accelerate",
      card,
      error: `Card ${card.instanceId} has no [Accelerate] cost for this play`,
    };
  }
  const electedAccelerate = options.payAccelerate ? electedOptionalCost(state, options.playerId, accelerateCost, options.keywordEnergyCredits) : undefined;
  const player = state.players[options.playerId];
  // 356.1.b — the additional-cost pool charge is quoted on top of the (waived) base cost.
  const answer = options.additionalCost;
  const pool = answer?.pay && additional?.kind === "pay-energy"
    ? additionalResourceQuotes(state, options.playerId, additional).find(quote => quote.energyCredits === answer.energyCredits)?.cost : undefined;
  if ((options.payAccelerate || options.keywordEnergyCredits !== undefined) && !electedAccelerate ||
      (answer?.energyCredits !== undefined || answer?.pay && additional?.kind === "pay-energy") && !pool) {
    return { supported: false, reason: "additional-cost-choice", card, error: "Invalid optional cost discount election (356.2.b)" };
  }
  const fee = options.payDragonRoost ? dragonRoostCost(state, options.playerId) : undefined;
  const { cost, accelerate } = playFromZoneQuote(state, card, options, electedAccelerate)!;
  const extra = sumCosts(accelerate, pool);
  const payable = options.alternateCost ? reduceCostByRestricted(player, cost, paymentContextFor(state, "play", card.cardType)) : cost;
  const entryReadyDomain = options.payEntryReady && entryReadyPaymentDomain(state, options.playerId, def);
  if (options.payEntryReady && !entryReadyDomain) return { supported: false, reason: "additional-cost", card, error: "Entry-ready payment is unavailable" };
  const affordable = player !== undefined && (fee || entryReadyDomain
    ? canAffordWithPowerFees(player, payable, undefined, fee?.powerAmount ?? 0, extra, entryReadyDomain)
    : canAffordTrashPlayCost(player, payable, extra));
  if (!player || !affordable) {
    return { supported: false, reason: "cannot-afford", card, cost };
  }
  return { supported: true, card, cost, ...(accelerate && { accelerate }), ...(pool && { pool }), ...(fee && { fee }), ...(entryReadyDomain && { entryReadyDomain }) };
}

/** Locate the card in its source zone, then run the pure legality read. */
export function playFromZoneSupport(state: GameState, options: PlayFromZoneOptions): PlayFromZoneSupport {
  const card = findInPlayFromZoneSource(state, options.playerId, options.instanceId, options.from, options.sourceOwnerId);
  if (card === undefined) return { supported: false, reason: "not-in-zone" };
  return playFromZoneRejection(state, card, options);
}

/**
 * Play the Unit. Throws UnsupportedRule when the play is not supported: callers check
 * `playFromZoneSupport` (or `playFromZoneRejection` before banishing) first, so a throw here is
 * a validation/apply divergence, never a normal outcome.
 */
export function playUnitFromZone(state: GameState, options: PlayFromZoneOptions): CardInstance {
  const support = playFromZoneSupport(state, options);
  if (!support.supported || support.card === undefined || support.cost === undefined) {
    throw new UnsupportedRule(PREFIX, `card ${options.instanceId} cannot be played from ${options.from}: ${support.reason ?? "unknown"}`);
  }
  if (electedDiscardPayers(options)) {
    const { cost, accelerate, pool, fee, entryReadyDomain } = support;
    const resume: ZoneDiscardPayment = { kind: "zonePlay", options, cost, fees: { accelerate, pool, fee, entryReadyDomain },
      parentId: state.chain.at(-1)?.chainItemId, nextPayerIndex: 0 };
    const placed = finishZoneDiscardPayment(state, resume);
    if (!placed) throw new DiscardPauseSignal();
    return placed;
  }
  return placeFromZone(state, options, support.card, support.cost, support);
}

type ZoneFees = Pick<PlayFromZoneSupport, "accelerate" | "pool" | "fee" | "entryReadyDomain">;
export interface ZoneDiscardPayment {
  kind: "zonePlay";
  options: PlayFromZoneOptions;
  cost: CostSpec;
  fees: ZoneFees;
  parentId?: string;
  nextPayerIndex?: number;
}

export function finishZoneDiscardPayment(state: GameState, resume: ZoneDiscardPayment): CardInstance | undefined {
  const { options, cost, fees } = resume;
  const sourceCard = (): CardInstance => {
    const card = findInPlayFromZoneSource(state, options.playerId, options.instanceId, options.from, options.sourceOwnerId);
    if (!card) throw new Error("The instructed Unit left its source while paying its discard cost");
    return card;
  };
  const payers = electedDiscardPayers(options);
  if (payers?.length) {
    assertPlayAllowed(state, options.playerId, sourceCard());
    for (let index = resume.nextPayerIndex ?? payers.length; index < payers.length; index++) {
      if (!payDiscardCostFromHand(state, options.playerId, payers[index]!, { ...resume, nextPayerIndex: index + 1 })) return;
    }
    publishNamedDiscardCost(state, options.playerId, payers.length);
  }
  return placeFromZone(state, options, sourceCard(), cost, fees);
}

function placeFromZone(
  state: GameState,
  options: PlayFromZoneOptions,
  card: CardInstance,
  cost: CostSpec,
  { accelerate, pool, fee, entryReadyDomain }: ZoneFees,
): CardInstance {
  const { playerId, destination } = options;
  assertPlayAllowed(state, playerId, card);
  const player = state.players[playerId];
  const def = getCardDefinition(card.entityId)!;

  // 356/357 + 358.5: pay BEFORE the card leaves its zone; a Power failure restores the Energy.
  // PLAYED-FROM-ZONE: the granted Accelerate (805.1.b) is paid in the same atomic payment step.
  // 356.1.b — an elected printed additional cost is collected FIRST (a target-based cost can
  // change the board: a Kill goes through the death pipeline), then the base/accelerate step.
  const receipt: PlayPaymentReceipt = [];
  const additionalSpec = def.cost.additionalCost;
  const additionalAnswer = options.additionalCost;
  if (additionalSpec !== undefined && additionalAnswer?.pay === true && !usesElectedPayment(additionalSpec)) {
    const paid = additionalSpec.kind === "pay-xp"
      ? payAdditionalXp(state, playerId, additionalSpec.amount)
      : additionalSpec.kind === "pay-energy"
        ? true // collected inside the atomic Energy payment below
        : payAdditionalTarget(state, playerId, additionalSpec, additionalAnswer.targetId!, receipt);
    if (!paid) {
      throw new UnsupportedRule(PREFIX, `additional cost ${additionalSpec.kind} failed for ${def.name} — validation/apply divergence`);
    }
  }
  const snapshot = snapshotPayment(player);
  const payable = options.alternateCost ? prepayRestricted(player, cost, paymentContextFor(state, "play", card.cardType), receipt) : cost;
  const energyDue = payable.energy + (accelerate?.energy ?? 0) + (pool?.energy ?? 0);
  if (energyDue > 0 && !payEnergy(player, energyDue, receipt)) {
    restorePayment(player, snapshot);
    throw new UnsupportedRule(PREFIX, `payEnergy failed for ${def.name} (need ${energyDue} Energy) — validation/apply divergence`);
  }
  if (payable.powerAmount > 0 && !payPower(player, payable.powerDomains ?? payable.powerDomain, payable.powerAmount, receipt)) {
    restorePayment(player, snapshot);
    throw new UnsupportedRule(PREFIX, `payPower failed for ${def.name} (need ${cost.powerAmount} ${cost.powerDomain} Power) — validation/apply divergence`);
  }
  if (pool !== undefined && pool.powerAmount > 0
    && !payPower(player, pool.powerDomains ?? pool.powerDomain, pool.powerAmount, receipt)) {
    restorePayment(player, snapshot);
    throw new UnsupportedRule(PREFIX, `payPower failed for ${def.name} additional cost (need ${pool.powerAmount} ${pool.powerDomain} Power) — validation/apply divergence`);
  }
  if (accelerate !== undefined && !payPower(player, accelerate.powerDomains ?? accelerate.powerDomain, accelerate.powerAmount, receipt)) {
    restorePayment(player, snapshot);
    throw new UnsupportedRule(PREFIX, `payPower failed for ${def.name} [Accelerate] (need ${accelerate.powerAmount} ${accelerate.powerDomain} Power) — validation/apply divergence`);
  }
  // ven-157-166 — the Roost fee is its own Universal Power payment, after the base (applyPlayUnit order).
  if (entryReadyDomain && !payPower(player, entryReadyDomain, 1, receipt)) {
    restorePayment(player, snapshot);
    throw new UnsupportedRule(PREFIX, `Entry-ready payment failed for ${def.name}`);
  }
  if (fee && !payPower(player, fee.powerDomain, fee.powerAmount, receipt)) {
    restorePayment(player, snapshot);
    throw new UnsupportedRule(PREFIX, `payPower failed for ${def.name} Dragon Roost fee — validation/apply divergence`);
  }
  payPlaySurcharge(player, cost, receipt);
  if (additionalAnswer?.pay && usesElectedPayment(additionalSpec)) {
    payElectedPayers(state, playerId, additionalSpec, additionalAnswer.targetIds ?? [additionalAnswer.targetId!], receipt);
  }

  // Leave the source zone (the owner's Banishment for `banishment`, 108.6.a).
  const container = state.players[options.sourceOwnerId ?? (options.from === "banishment" ? card.ownerId : playerId)][options.from];
  const index = container.indexOf(card);
  if (index < 0) {
    throw new UnsupportedRule(PREFIX, `card ${card.instanceId} vanished from its source zone during apply`);
  }
  container.splice(index, 1);
  delete card.banishmentVisit;
  delete card.banishmentPermission;
  delete card.banishedByInstanceId;

  // 124.1: a card arriving on the Board is a new object; reset the zone-independent state.
  const chosenIndex = destination.kind === "battlefield" ? destination.battlefieldIndex : undefined;
  const field = unitPlayEntryField(state, def, playerId, chosenIndex);
  const battlefieldIndex = field?.index;
  const zone = field ? "battlefield" : "base";
  card.zone = zone;
  card.battlefieldIndex = battlefieldIndex;
  stampBoardEntry(state, card);
  card.controllerId = playerId;
  card.hidden = false;
  if (options.namedTag !== undefined) card.electedTag = options.namedTag;
  if (electedDiscardPayers(options)) card.paidDiscardCost = true;
  else delete card.paidDiscardCost;
  clearMarkedDamage(card);
  card.modifiers = [];
  card.buffs = 0;

  // 143.4 / 369.3: default exhausted; a printed or conditional "enters ready" replaces it.
  const battlefieldController = chosenIndex === undefined
    ? undefined
    : state.battlefields[chosenIndex]!.controllerId;
  applyUnitEntryState(state, card, def, {
    controllerAtEntry: playerId,
    viaPlay: true,
    playingPlayer: playerId,
    destination: destination.kind,
    destinationControllerAtEntry: battlefieldController,
    paidAccelerate: accelerate !== undefined,
    paidEntryReady: !!entryReadyDomain,
    showOffRecords: options.showOffRecords,
  }, options.enterReadyImmobile);

  if (field) {
    field.units.push(card);
    applyContestedOnArrival(state, field.index, playerId);
  } else state.players[playerId].base.push(card);
  state.players[playerId].actionsThisTurn++;

  // 383.4.a: the same play facts a hand play produces.
  markCardPlayed(state, playerId, card.instanceId, card, chosenIndex);
  pushTriggerEvent(state, {
    kind: "played",
    sourceInstanceId: card.instanceId,
    ...(options.showOffRecords?.length && { showOff: options.showOffRecords }),
    ...(additionalAnswer?.pay && { additionalCostPaid: true }),
    zone,
    battlefieldIndex: battlefieldIndex,
    playerId,
  });
  finishUnitPlay(state, card, playerId, def?.weaponmaster, additionalAnswer?.pay, receipt);
  pushTriggerEvent(state, {
    kind: "cardPlayed",
    cardType: "Unit",
    sourceInstanceId: card.instanceId,
    entityId: card.entityId,
    playerId,
    energyCost: cost.energy + (accelerate?.energy ?? 0),
    powerCost: cost.powerAmount + (cost.surchargePower ?? 0) + (accelerate?.powerAmount ?? 0) + (entryReadyDomain ? 1 : 0),
    // LEGEND-16 — the origin is the zone this play took the card from (playFromZone's `from`), and a
    // battlefield arrival names its Battlefield.
    originZone: options.from,
    ...(zone === "battlefield" && battlefieldIndex !== undefined
      ? { battlefieldIndex: battlefieldIndex }
      : {}),
  });
  return card;
}
