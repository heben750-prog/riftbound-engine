/**
 * Round 47 Stream B — non-discard ADDITIONAL COSTS paid when playing a card.
 *
 * Consumer implemented in this slice:
 *  - Meditation (ogn-048-298): "[Reaction] As an additional cost to play this,
 *    you may exhaust a friendly unit. If you do, draw 2. Otherwise, draw 1."
 *
 * Round 48 adds the second cost form: "pay [N]" (Gust Monk ven-101-166). The
 * payment is taken from the Energy ALREADY in the Rune Pool; it never
 * readies/exhausts a Rune (that is the base-cost payment path, 131.2.a).
 *
 * Rule evidence (Core Rules 2026-07-16):
 *  - 131.2 / 356.1: an additional cost is part of the total cost of playing a
 *    card; it is paid before the card is finalized (moved to the Chain).
 *  - 422.3 (applied to costs generally): a cost must be COMPLETABLE to be // RULE-DELETED-IN-1.5: 待语义复核
 *    payable. With no ready friendly Unit the optional exhaust cost is not
 *    offered at all; `canPayExhaustUnit` is that single gate.
 *  - 416.2: Exhaust = turn the object sideways. The engine's representation is
 *    `CardInstance.exhausted`; this module reuses `effects.exhaustEffect`, the
 *    same primitive every other Exhaust path uses (no new state).
 *  - 383.2.a.1 / 383.4.a.2 analogy: "If you do … Otherwise …" is a pair of
 *    branches keyed on the PAID fact, not a target. `resolveMeditationBranch`
 *    is the one place that maps paid → draw 2 / draw 1.
 *  - 431: drawing goes through `effects.drawCards`, so Burn Out applies.
 *
 * The module owns NO pause slot and NO game state of its own. The play-time
 * suspension lives in `actions.ts` (`GameState.pendingPlay` + the R46 seam);
 * the wiring contract is documented in the R47 report.
 */
import { recordPowerSpent } from "./turn-ledger.js";
import { payPower } from "./resources.js";
import { hasEffectiveType, isFaceUpUnit, isUnitInstance } from "./unit-type.js";
import type { CardInstance, GameState, PlayerId, PlayPaymentReceipt } from "./types.js";
import { drawCards, exhaustEffect, findUnit, killBoardCard, moveCardToZone } from "./effects.js";
import { boardGears, boardUnitsOrGears, findBoardCard, killGear } from "./gear.js";
import { effectiveTagsOf } from "./named-tag.js";
import { isMighty } from "./mighty.js";
import { baseCardsControlledBy } from "./base-control.js";
import { hasBuff, spendBuff } from "./buffs.js";
import { markExhausted } from "./became-exhausted.js";
import { legendZoneCardsOf } from "./legend-zone.js";
import { costOfObject, type AdditionalCostSpec, type CostSpec } from "./carddefs.js";
import { isTokenEntity } from "./tokens.js";

type PricedPayment = Extract<AdditionalCostSpec, { kind: "kill-unit" | "spend-buff" }> & { payerDiscount: "base-cost" | "power-per-payer" };

export function hasPayerDiscount(spec?: AdditionalCostSpec): spec is PricedPayment {
  return spec !== undefined && "payerDiscount" in spec && spec.payerDiscount !== undefined;
}

type ElectedPayment = PricedPayment | Extract<AdditionalCostSpec, { kind: "exhaust-legend" }>;

export function usesElectedPayment(spec?: AdditionalCostSpec): spec is ElectedPayment {
  return spec?.kind === "exhaust-legend" || hasPayerDiscount(spec);
}

export function readyLegendPayers(state: GameState, player: PlayerId) {
  return legendZoneCardsOf(state.players[player]).filter(legend =>
    legend.zone === "legendZone" && legend.cardType === "Legend" && legend.controllerId === player && !legend.exhausted);
}

export function payExhaustLegend(state: GameState, player: PlayerId, id: string): boolean {
  const legend = readyLegendPayers(state, player).find(candidate => candidate.instanceId === id);
  if (!legend) return false;
  markExhausted(state, legend, player);
  return true;
}

export function legalPayerSet(state: GameState, player: PlayerId, spec: ElectedPayment, ids: readonly string[]): boolean {
  if (spec.kind === "exhaust-legend") return ids.length === 1 && readyLegendPayers(state, player).some(legend => legend.instanceId === ids[0]);
  if (!Array.isArray(ids) || !ids.length || (spec.payerDiscount === "base-cost" && ids.length !== 1) || new Set(ids).size !== ids.length) return false;
  const candidates = spec.kind === "spend-buff" ? spendBuffCandidates(state, player) : killUnitCandidates(state, player, spec.filter);
  return ids.every(id => candidates.includes(id));
}

export function priceFromPayers(state: GameState, spec: PricedPayment, ids: readonly string[], base: CostSpec, extra?: CostSpec) {
  const payer = spec.payerDiscount === "base-cost" ? findBoardCard(state, ids[0]!) : undefined;
  const printed = payer && costOfObject(state, { kind: isTokenEntity(payer.entityId) ? "token" : "boardCard", instanceId: payer.instanceId });
  const energy = printed?.energy ?? payer?.energy ?? 0;
  const power = spec.payerDiscount === "base-cost" ? printed?.powerAmount ?? payer?.power ?? 0 : ids.length;
  return {
    cost: { ...base, energy: Math.max(0, base.energy - energy), powerAmount: Math.max(0, base.powerAmount - power) },
    accelerate: extra && { ...extra, energy: Math.max(0, extra.energy - Math.max(0, energy - base.energy)),
      powerAmount: extra.powerDomain === base.powerDomain ? Math.max(0, extra.powerAmount - Math.max(0, power - base.powerAmount)) : extra.powerAmount },
  };
}

/** Stable result shape for candidate enumeration (ordering is documented). */
export interface ExhaustUnitCandidates {
  instanceIds: string[];
}

/**
 * 422.3 — can this player pay "exhaust a friendly unit" right now? // RULE-DELETED-IN-1.5: 待语义复核
 *
 * True iff they control at least one READY Unit in Base or at a Battlefield.
 * An exhausted Unit is already "used" and cannot pay (416.1.b/416.2); a Unit
 * card in hand, deck, trash or on the Chain is not a board object.
 */
export function canPayExhaustUnit(state: GameState, playerId: PlayerId): boolean {
  return exhaustUnitCandidates(state, playerId).length > 0;
}

/**
 * Legal payers for "exhaust a friendly unit", in stable order:
 *   1. the controller's Base, in array order;
 *   2. each Battlefield in `state.battlefields` order, in its `units` order.
 *
 * Excludes: other players' Units, non-Unit cards stored in Base (Gear, 148.2),
 * already-exhausted Units, and anything not on the Board. Pure: no mutation,
 * safe to call from legal-action enumeration.
 */
export function exhaustUnitCandidates(state: GameState, playerId: PlayerId): string[] {
  const candidates: ExhaustUnitCandidates = { instanceIds: [] };
  const add = (card: { instanceId: string; controllerId: PlayerId; cardType: string; exhausted: boolean }): void => {
    if (card.controllerId === playerId && isUnitInstance(card) && !card.exhausted) {
      candidates.instanceIds.push(card.instanceId);
    }
  };
  // Rule 108.3: Base and Battlefields are the Board zones where Units live.
  // 182/188: every candidate here is controller-scoped, so read the Base
  // through the CONTROL view (a taken Unit sits in its owner's array).
  for (const card of baseCardsControlledBy(state, playerId)) add(card);
  for (const battlefield of state.battlefields) {
    for (const card of battlefield.units) add(card);
  }
  return candidates.instanceIds;
}

/**
 * Pay "exhaust a friendly unit" by Exhausting `instanceId`.
 *
 * ATOMIC: every legality check runs before the mutation. An illegal target
 * (opponent's Unit, already-exhausted Unit, missing instance, non-Unit card in
 * Base — 148.2) returns false and leaves the Game State byte-for-byte
 * unchanged. Paying the same Unit twice returns false the second time.
 */
/**
 * R56 — legal payers for "kill a friendly unit" (Cruel Patron ogn-208-298).
 *
 * Same Board scan and stable order as `exhaustUnitCandidates`: the controller's
 * Base first, then every Battlefield. Excludes other players' Units, non-Unit
 * cards in Base (148.2) and anything off the Board. Unlike Exhausting, the Unit
 * need NOT be ready — a Kill does not care about 416.1.b.
 */
type KillFilter = Extract<AdditionalCostSpec, { kind: "kill-unit" }>["filter"];

function matchesKillFilter(state: GameState, unit: CardInstance, filter: KillFilter): boolean {
  if (!filter) return true;
  if (filter === "mighty") return isMighty(state, unit);
  return filter.tags.some(tag => effectiveTagsOf(unit, state).includes(tag));
}

export function killUnitCandidates(
  state: GameState,
  playerId: PlayerId,
  filter?: KillFilter,
): string[] {
  const ids: string[] = [];
  const add = (card: CardInstance): void => {
    if (card.controllerId !== playerId || !isFaceUpUnit(card)) return;

    // [Mighty] is the live 5+ effective-Might condition (mighty.ts::isMighty,
    // rule 143.2.c / 5+ Might); the filter is evaluated for the same Board
    // Unit the Kill would target, never a cached snapshot.
    if (!matchesKillFilter(state, card, filter)) return;
    ids.push(card.instanceId);
  };
  // 182/188: every candidate here is controller-scoped, so read the Base
  // through the CONTROL view (a taken Unit sits in its owner's array).
  for (const card of baseCardsControlledBy(state, playerId)) add(card);
  for (const battlefield of state.battlefields) {
    for (const card of battlefield.units) add(card);
  }
  return ids;
}

export function canPayKillUnit(
  state: GameState,
  playerId: PlayerId,
  filter?: KillFilter,
): boolean {
  return killUnitCandidates(state, playerId, filter).length > 0;
}

/**
 * Swimmer rad-014-167).
 *
 * Includes every controlled Unit AND every controlled Gear on the Board:
 *  - Base (unattached Gear and attached Gear physically live there);
 *  - each Battlefield's `units` (Unit tokens, and Gear tokens created directly
 *    at a Battlefield, e.g. Bomb);
 *  - each Battlefield's `deployGears` (830.1.b.3).
 * Stable order: Base array, then each Battlefield's `units` then `deployGears`.
 * Identity-deduped so a mis-bucketed object can never be offered twice.
 */
export function killUnitOrGearCandidates(state: GameState, playerId: PlayerId): string[] {
  return boardUnitsOrGears(state, playerId).map(card => card.instanceId);
}

export function canPayKillUnitOrGear(state: GameState, playerId: PlayerId): boolean {
  return killUnitOrGearCandidates(state, playerId).length > 0;
}

/** 356.1 — friendly face-up Board Gear, including attached and Deploy Gear. */
export function killGearCandidates(state: GameState, playerId: PlayerId): string[] {
  return boardGears(state, playerId).map(card => card.instanceId);
}

export function canPayKillGear(state: GameState, playerId: PlayerId): boolean {
  return killGearCandidates(state, playerId).length > 0;
}

export function payKillGear(state: GameState, playerId: PlayerId, instanceId: string): boolean {
  if (!killGearCandidates(state, playerId).includes(instanceId)) return false;
  killGear(state, findBoardCard(state, instanceId)!, "additional-cost");
  return true;
}

/** 356.1 — friendly face-up Board Units; readiness does not restrict a return. */
export function returnUnitCandidates(state: GameState, playerId: PlayerId): string[] {
  return boardUnitsOrGears(state, playerId).filter(isUnitInstance).map(card => card.instanceId);
}

export function canPayReturnUnit(state: GameState, playerId: PlayerId): boolean {
  return returnUnitCandidates(state, playerId).length > 0;
}

/** Owner routing, new-object reset and Gear detachment belong to the shared primitive (435.1 / 436.4.b). */
export function payReturnUnit(state: GameState, playerId: PlayerId, instanceId: string): boolean {
  if (!returnUnitCandidates(state, playerId).includes(instanceId)) return false;
  moveCardToZone(state, findBoardCard(state, instanceId)!, "hand");
  return true;
}

/**
 * Pay "kill a friendly unit or gear" by KILLING `instanceId`.
 *
 * ATOMIC: all legality checks run before any mutation. A Unit goes through the
 * one death pipeline (`killBoardCard`), a Gear through `killGear` (148.1.a.4).
 * An opponent's object, an off-Board card, or a missing instance returns false
 * and leaves the Game State byte-for-byte unchanged.
 */
export function payKillUnitOrGear(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): boolean {
  const card = findBoardCard(state, instanceId);
  if (card === undefined || card.hidden) return false;
  if (card.controllerId !== playerId) return false;
  if (card.zone !== "base" && card.zone !== "battlefield") return false;
  if (isUnitInstance(card)) {
    killBoardCard(state, card, "effect-kill", card.ownerId, { killerController: playerId }); // 056.2 / 429.2: owner's Trash
    return true;
  }
  if (card.cardType === "Gear") {
    killGear(state, card, "additional-cost");
    return true;
  }
  return false;
}

/**
 * (Legion Quartermaster sfd-044-221).
 *
 * Scans the same three Board containers as `killUnitOrGearCandidates`:
 *   - Base (unattached AND attached Gear physically live there);
 *   - each Battlefield's `units` (Gear tokens placed at a Battlefield);
 *   - each Battlefield's `deployGears`.
 * Stable order, identity-deduped. A Gear card in hand/trash is not a Board
 * object and is never offered.
 */
export function returnGearCandidates(state: GameState, playerId: PlayerId): string[] {
  return boardGears(state, playerId).map(card => card.instanceId);
}

/** 422.3 — is at least one friendly Board Gear available to return? */
export function canPayReturnGear(state: GameState, playerId: PlayerId): boolean {
  return returnGearCandidates(state, playerId).length > 0;
}

/**
 * Pay "return a friendly gear to its owner's hand" by returning `instanceId`.
 *
 * ATOMIC and single-primitive: `moveCardToZone(..., "hand")` is the same
 * return-to-hand path every bounce uses (107.6.f / 056.2), so an Attached Gear
 * detaches first (435.1 / 436.4.b) and the card is routed to its OWNER's hand.
 * Invalid objects (opponent's Gear, a Unit, an off-Board card) leave the state
 * byte-for-byte unchanged.
 */
export function payReturnGear(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): boolean {
  const card = findBoardCard(state, instanceId);
  if (card === undefined || card.hidden) return false;
  if (!hasEffectiveType(card, "Gear")) return false;
  if (card.controllerId !== playerId) return false;
  if (card.zone !== "base" && card.zone !== "battlefield") return false;
  moveCardToZone(state, card, "hand");
  return true;
}

/**
 * Call to Glory (ogn-207-298) — legal payers for "spend a buff as an additional
 * cost": every Board Unit the player CONTROLS that currently carries a [Buff].
 *
 * Same Board scan and stable order as `exhaustUnitCandidates` (Base first, then
 * each Battlefield's `units`), but the filter is the buff itself, not readiness:
 * a buffed exhausted Unit can still have its buff spent (823.1.b). Pure.
 */
export function spendBuffCandidates(state: GameState, playerId: PlayerId): string[] {
  const ids: string[] = [];
  const add = (card: { instanceId: string; controllerId: PlayerId; cardType: string }): void => {
    if (card.controllerId !== playerId || !isUnitInstance(card)) return;
    const unit = findBoardCard(state, card.instanceId);
    if (unit === undefined || !hasBuff(unit)) return;
    ids.push(card.instanceId);
  };
  // 182/188: controller-scoped scan, so the Base is read through the CONTROL view.
  for (const card of baseCardsControlledBy(state, playerId)) add(card);
  for (const battlefield of state.battlefields) {
    for (const card of battlefield.units) add(card);
  }
  return ids;
}

/** 422.3 — can this player pay "spend a buff" right now (a buffed friendly Unit)? */
export function canPaySpendBuff(state: GameState, playerId: PlayerId): boolean {
  return spendBuffCandidates(state, playerId).length > 0;
}

/**
 * Pay "spend a buff" by spending the [Buff] of `instanceId` (823.1.b, via the
 * single `buffs.ts::spendBuff` primitive — the same one Sett Brawler uses).
 *
 * ATOMIC: an opponent's Unit, a Unit without a buff, or an off-Board object
 * returns false and leaves the Game State byte-for-byte unchanged.
 */
export function paySpendBuff(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): boolean {
  const card = findBoardCard(state, instanceId);
  if (card === undefined) return false;
  if (!isUnitInstance(card)) return false; // 148.2
  if (card.controllerId !== playerId) return false;
  if (card.zone !== "base" && card.zone !== "battlefield") return false; // 108.3
  if (!hasBuff(card)) return false;
  return spendBuff(state, instanceId);
}

/**
 * Pay "kill a friendly unit" by KILLING `instanceId` (428.2 (1.5: 429.2): "When
 * a permanent is killed it is placed directly in the trash from its place of
 * origin" — a Kill moves the permanent to its OWNER's Trash through the death
 * pipeline, so [Deathknell] and death triggers fire and replacements may apply.
 * 1.5: 429.2.a restricts "Killed" to Board origins).
 *
 * ATOMIC: every legality check runs before any mutation. An illegal target
 * (opponent's Unit, missing instance, non-Unit in Base) returns false and
 * leaves the state untouched.
 */
export function payKillUnit(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
  filter?: KillFilter,
): boolean {
  const unit = findUnit(state, instanceId);
  if (unit === undefined) return false;
  if (!isFaceUpUnit(unit)) return false;
  if (unit.controllerId !== playerId) return false;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return false; // 108.3

  // Mighty RIGHT NOW (143.2.c). Re-checked here so validation/apply agree.
  if (!matchesKillFilter(state, unit, filter)) return false;
  killBoardCard(state, unit, "effect-kill", unit.ownerId, { killerController: playerId }); // 056.2 / 429.2: owner's Trash
  return true;
}

export function payExhaustUnit(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): boolean {
  const unit = findUnit(state, instanceId);
  if (unit === undefined) return false;
  if (!isUnitInstance(unit)) return false; // 148.2: Gear in Base is not a Unit.
  if (unit.controllerId !== playerId) return false;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return false; // 108.3 Board only.
  if (unit.exhausted) return false; // 416.1.b: already used, cannot pay.
  exhaustEffect(state, instanceId, playerId); // 416.2 — the single Exhaust primitive.
  return true;
}

/**
 * 131.2.a / 166.1 — can this player pay `amount` additional Energy right now?
 *
 * The pool must ALREADY hold the full amount: no partial payment and no
 * channeling (Runes are the base-cost path's job; paying twice would double
 * charge). A non-positive/non-integer amount is never payable.
 */
export function canPayAdditionalEnergy(
  state: GameState,
  playerId: PlayerId,
  amount: number,
  powerDomain?: string,
  alsoEnergy = 0,
): boolean {
  if (!Number.isInteger(amount) || amount < 1) return false;
  if (!Number.isInteger(alsoEnergy) || alsoEnergy < 0) return false;
  const player = state.players[playerId];
  if (player === undefined) return false;
  // "pay [Mind rune]" (Frostcoat Cub) — Power of the named domain from the Rune Pool.
  // "pay [1][Fury rune]" (Blast Corps Cadet) — the Power AND `alsoEnergy` Energy,
  // both from the Rune Pool, both required (131.2 / 356.1: the whole cost).
  if (powerDomain !== undefined) {
    if (player.energyPool < alsoEnergy) return false;
    return powerDomain === "Universal"
      ? payPower({ ...player, powerPool: { ...player.powerPool }, runeBoard: [] }, powerDomain, amount)
      : (player.powerPool[powerDomain] ?? 0) >= amount;
  }
  return player.energyPool >= amount;
}

/**
 * Deduct `amount` from the Rune Pool atomically.
 *
 * Returns false and changes NOTHING when the pool cannot cover the amount.
 * Never touches Runes: paying additional Energy does not channel or recycle —
 * 167 resets the pool each turn. The Energy can therefore never go negative.
 */
export function payAdditionalEnergy(
  state: GameState,
  playerId: PlayerId,
  amount: number,
  powerDomain?: string,
  alsoEnergy = 0,
  receipt?: PlayPaymentReceipt,
): boolean {
  if (!canPayAdditionalEnergy(state, playerId, amount, powerDomain, alsoEnergy)) return false;
  if (powerDomain !== undefined) {
    const player = state.players[playerId];
    if (powerDomain === "Universal") {
      if (!payPower({ ...player, runeBoard: [] }, powerDomain, amount, receipt)) return false;
    } else {
      player.powerPool[powerDomain] = (player.powerPool[powerDomain] ?? 0) - amount;
      receipt?.push({ kind: "power", source: "pool", domain: powerDomain, amount });
    }
    if (alsoEnergy > 0) receipt?.push({ kind: "energy", source: "pool", amount: alsoEnergy });
    recordPowerSpent(player, amount);
    state.players[playerId].energyPool -= alsoEnergy;
    return true;
  }
  receipt?.push({ kind: "energy", source: "pool", amount });
  state.players[playerId].energyPool -= amount;
  return true;
}

/**
 * R49 — can this player spend `amount` XP as an additional cost right now?
 * Reads `PlayerState.xp` only; the Rune Pool and Runes are never consulted.
 */
export function canPayAdditionalXp(state: GameState, playerId: PlayerId, amount: number): boolean {
  if (!Number.isInteger(amount) || amount < 1) return false;
  const player = state.players[playerId];
  if (player === undefined) return false;
  return player.xp >= amount;
}

/** Atomic: returns false and changes nothing when XP is short. */
export function payAdditionalXp(state: GameState, playerId: PlayerId, amount: number): boolean {
  if (!canPayAdditionalXp(state, playerId, amount)) return false;
  state.players[playerId].xp -= amount;
  return true;
}

/**
 * Meditation's branch settlement: paid → draw 2, not paid → draw 1 (431).
 *
 * `rng` is only consumed if Burn Out has to randomize the trash into the deck;
 * the ordinary "deck has cards" path is deterministic.
 */
export function resolveMeditationBranch(
  state: GameState,
  playerId: PlayerId,
  paid: boolean,
  rng?: import("./rng.js").Rng,
): void {
  drawCards(state, playerId, paid ? 2 : 1, rng);
}

// ─── LEGEND-23 — Starry Eyed Songstress (rad-151-167) ───────────────────────
//
// "As an additional cost to play a spell, you may exhaust me and three friendly
// units to reduce the cost of that spell by [2]." The option is granted by the
// LEGEND (another card), not printed on the spell, so it is NOT an
// `AdditionalCostSpec` on the spell's definition. It is offered to a spell its
// controller plays, from the controller's own Legend Zone only (an opponent's
// Songstress never applies). One payment action carries the whole set of three
// units; the Legend's own exhaust is part of that same payment (354/356.2.b.1).

/** Canonical entity id of the Legend (canonical-entity-ids.ts). */
export const SONGSTRESS_ENTITY_ID = "Starry Eyed Songstress::Legend";
/** "exhaust me and three friendly units" — the number of friendly units paid. */
export const SONGSTRESS_UNIT_COUNT = 3;
/** "reduce the cost of that spell by [2]" — Energy only (356.4.b), clamped at 0 (356.6). */
export const SONGSTRESS_ENERGY_REDUCTION = 2;

/** The controller's Songstress in its Legend Zone, only while it is Ready (416.1.b / 416.2). */
export function readySongstress(
  state: GameState,
  playerId: PlayerId,
): GameState["players"][PlayerId]["legendZone"] | undefined {
  const legend = state.players[playerId].legendZone;
  if (legend === undefined || legend.entityId !== SONGSTRESS_ENTITY_ID) return undefined;
  return legend.exhausted ? undefined : legend;
}

/**
 * The stable candidate list for the three-unit payment: the Ready friendly Units
 * (same enumeration as "exhaust a friendly unit"). Empty unless the Legend itself
 * is Ready AND at least `SONGSTRESS_UNIT_COUNT` units can be exhausted (422.3 — a
 * cost must be completable to be offered).
 */
export function songstressPayableUnits(state: GameState, playerId: PlayerId): string[] {
  if (readySongstress(state, playerId) === undefined) return [];
  const units = exhaustUnitCandidates(state, playerId);
  return units.length >= SONGSTRESS_UNIT_COUNT ? units : [];
}

/**
 * C(n, k) subsets of `ids` in lexicographic index order. The enumeration and the
 * validation both use this, so an answer is legal iff it is one of these sets.
 */
export function distinctUnitSets(ids: readonly string[], count: number): string[][] {
  const out: string[][] = [];
  const pick = (start: number, chosen: string[]): void => {
    if (chosen.length === count) {
      out.push([...chosen]);
      return;
    }
    for (let i = start; i <= ids.length - (count - chosen.length); i++) {
      chosen.push(ids[i]!);
      pick(i + 1, chosen);
      chosen.pop();
    }
  };
  pick(0, []);
  return out;
}

export function songstressUnitSets(ids: readonly string[]): string[][] {
  return distinctUnitSets(ids, SONGSTRESS_UNIT_COUNT);
}

/**
 * Pay the Songstress additional cost: exhaust the Legend and the three named
 * units. Caller has validated the set (`validateSongstressUnitSet`); this only
 * performs the exhausts through the single Exhaust primitives. Returns false
 * (writing nothing) if any part is no longer payable.
 */
export function paySongstress(state: GameState, playerId: PlayerId, instanceIds: readonly string[]): boolean {
  if (!validateSongstressUnitSet(state, playerId, instanceIds).valid) return false;
  const legend = readySongstress(state, playerId)!;
  markExhausted(state, [legend, ...instanceIds.map(id => findUnit(state, id)!)], playerId);
  return true;
}

/** Why a named three-unit set is not payable right now, or valid. Pure. */
export function validateSongstressUnitSet(
  state: GameState,
  playerId: PlayerId,
  instanceIds: readonly string[] | undefined,
): { valid: true } | { valid: false; error: string } {
  if (readySongstress(state, playerId) === undefined) {
    return { valid: false, error: "Starry Eyed Songstress is not a Ready Legend you control (416.1.b)" };
  }
  if (instanceIds === undefined || instanceIds.length !== SONGSTRESS_UNIT_COUNT) {
    return { valid: false, error: `Songstress needs exactly ${SONGSTRESS_UNIT_COUNT} friendly units (LEGEND-23)` };
  }
  if (new Set(instanceIds).size !== instanceIds.length) {
    return { valid: false, error: "Songstress units must be three different units" };
  }
  const payable = new Set(exhaustUnitCandidates(state, playerId));
  for (const id of instanceIds) {
    if (!payable.has(id)) {
      return { valid: false, error: `${id} is not a Ready friendly unit you control (416.1.b)` };
    }
  }
  return { valid: true };
}
