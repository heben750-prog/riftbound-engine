/**
 * Persistent and inline damage-prevention records used by `dealDamage`.
 *
 * `GameState.preventions` is the persistent ledger for card effects. Damage
 * events apply records in ledger order and consume their absorbed amount.
 * `once` records are consumed by one event, `untilEndOfTurn` records retain
 * their unused pool until exhausted or the turn ends, and `continuous` records
 * remain active. Cleanup expires turn-scoped records and removes protections
 * for Units that left the Board. The inline `PreventDamageRecord` contract is
 * also retained for effects that attach prevention directly to one damage
 * event.
 */

import { isUnitInstance } from "./unit-type.js";
import type { GameState } from "./types.js";

/** Rule 418.6.b source-type vocabulary shared with `DealAction.sourceType`. */
export type DamageSourceType = "unit" | "spell" | "ability";

/** Inline prevention record accepted today by `effects.ts::dealDamage`. */
export interface PreventDamageRecord {
  amount: number;
  source: string;
  duration: "once" | "continuous";
  targetUnitIds: readonly string[] | "any";
  /**
   * R85 — optional source-type filter. Absent = every damage source (legacy
   * behaviour unchanged). Present = only events whose `DealAction.sourceType`
   * is listed are absorbed.
   */
  sourceTypes?: readonly DamageSourceType[];
  /**
   * R85 — absorb the whole damage event regardless of `amount` (Unyielding
   * Spirit: "Prevent all spell and ability damage this turn."). `amount`
   * must stay finite; it is never decremented for an unlimited record.
   */
  unlimited?: boolean;
  /** Set by dealDamage when an applicable positive damage event consumes this record. */
  consumed?: boolean;
}

/**
 * Prevention record stored in the persistent game-state ledger.
 *
 * Duration semantics:
 *  - "once":           applies to one applicable positive damage event, then
 *                      `consumePreventions` sets `consumed = true`;
 *  - "continuous":     applies to every applicable damage event while the
 *                      record remains in the ledger;
 *  - "untilEndOfTurn": applies only while `currentTurn <= expiresAfterTurn`
 *                      and retains its unused amount for later events.
 */
export interface DamagePrevention {
  /** Stable record id (required so consumption is auditable). */
  id: string;
  /** Amount prevented. Must be finite and non-negative. */
  amount: number;
  duration: "once" | "continuous" | "untilEndOfTurn";
  /** "any" or the exact Unit instance ids this record protects. */
  targetUnitIds: readonly string[] | "any";
  /** Rules entity / instance that created the record (replay trace). */
  source: string;
  /**
   * R85 — optional source-type filter ("spell and ability damage"). Absent =
   * all damage sources, exactly like a pre-R85 record.
   */
  sourceTypes?: readonly DamageSourceType[];
  /**
   * R85 — "prevent ALL damage" semantics. When true the record absorbs the
   * entire qualifying event and never loses `amount`; `amount` remains a
   * finite, non-negative audit value (never a stand-in for infinity).
   */
  unlimited?: boolean;
  /** Set when an applicable positive damage event consumed the record. */
  consumed?: boolean;
  /** Turn on which the record was created (audit/replay). */
  createdTurn?: number;
  /**
   * Last turn on which an "untilEndOfTurn" record still applies. Defaults to
   * `createdTurn` when omitted. Ignored by the other durations.
   */
  expiresAfterTurn?: number;
}

/** Outcome of a single damage event against a prevention ledger. */
export interface PreventionApplication {
  /** Damage that still applies after prevention (never below zero). */
  finalAmount: number;
  /** Amount actually prevented (baseAmount - finalAmount for positive damage). */
  preventedAmount: number;
  /** Ids of the records that absorbed part of this event, in ledger order. */
  appliedPreventionIds: string[];
  /** Absorbed amount for each id, aligned with `appliedPreventionIds`. */
  appliedAmounts: number[];
  /** Ledger index for each applied id, aligned with the other applied fields. */
  appliedRecordIndices: number[];
}

/** Throws for a malformed amount; used by every helper below. */
function assertAmount(amount: number): void {
  if (!Number.isFinite(amount) || amount < 0) {
    throw new Error(
      `preventDamageAmount: prevention amount must be finite and non-negative (got ${amount})`,
    );
  }
}

/** Throws for a malformed record (amount / id / expiry / sourceTypes). */
function assertRecord(record: DamagePrevention): void {
  assertAmount(record.amount);
  if (typeof record.id !== "string" || record.id.length === 0) {
    throw new Error("preventDamage: prevention record id must be a non-empty string");
  }
  if (
    record.expiresAfterTurn !== undefined &&
    !Number.isInteger(record.expiresAfterTurn)
  ) {
    throw new Error(
      `preventDamage: expiresAfterTurn must be an integer (got ${String(record.expiresAfterTurn)})`,
    );
  }
  assertSourceTypes(record.sourceTypes, record.id);
}

function targetsUnit(
  record: Pick<DamagePrevention, "targetUnitIds"> | Pick<PreventDamageRecord, "targetUnitIds">,
  targetUnitId: string | undefined,
): boolean {
  return (
    record.targetUnitIds === "any" ||
    (targetUnitId !== undefined && record.targetUnitIds.includes(targetUnitId))
  );
}

/**
 * R85 — source-type gate. A record WITHOUT `sourceTypes` matches every source
 * (pre-R85 behaviour preserved). A record WITH `sourceTypes` matches only when
 * the event carries a `sourceType` that is listed; an untyped event never
 * matches a typed record.
 */
function matchesSourceType(
  record: Pick<DamagePrevention, "sourceTypes"> | Pick<PreventDamageRecord, "sourceTypes">,
  sourceType: DamageSourceType | undefined,
): boolean {
  if (record.sourceTypes === undefined) return true;
  return sourceType !== undefined && record.sourceTypes.includes(sourceType);
}

function assertSourceTypes(
  sourceTypes: readonly DamageSourceType[] | undefined,
  id: string,
): void {
  if (sourceTypes === undefined) return;
  if (!Array.isArray(sourceTypes) || sourceTypes.length === 0) {
    throw new Error(
      `preventDamage: ${id} sourceTypes must be a non-empty array when present`,
    );
  }
  for (const sourceType of sourceTypes) {
    if (sourceType !== "unit" && sourceType !== "spell" && sourceType !== "ability") {
      throw new Error(
        `preventDamage: ${id} has unknown sourceType ${String(sourceType)}`,
      );
    }
  }
}

function isExpired(record: DamagePrevention, currentTurn: number | undefined): boolean {
  if (record.duration === "continuous" || currentTurn === undefined) return false;

  // that unit would be dealt damage this turn", Counter Strike). It expires
  // with the turn even if never consumed; an un-anchored "untilEndOfTurn"
  // record remains live (the creator is responsible for stamping createdTurn).
  const lastTurn =
    record.expiresAfterTurn ??
    (record.duration === "untilEndOfTurn" ? record.createdTurn : undefined);
  if (lastTurn === undefined) return false;
  return currentTurn > lastTurn;
}

function isUsable(
  record: DamagePrevention,
  targetUnitId: string | undefined,
  currentTurn: number | undefined,
  sourceType?: DamageSourceType,
): boolean {
  if (record.duration === "once" && record.consumed) return false;
  if (record.duration === "untilEndOfTurn" && record.consumed) return false;
  if (isExpired(record, currentTurn)) return false;
  if (!matchesSourceType(record, sourceType)) return false;
  return targetsUnit(record, targetUnitId);
}

/** R85 — the amount an applicable record absorbs from `remaining`. */
function absorbedBy(record: DamagePrevention, remaining: number): number {
  return record.unlimited === true ? remaining : Math.min(remaining, record.amount);
}

/** R85 — the same absorption rule for the inline (non-ledger) records. */
function absorbedByInline(record: PreventDamageRecord, remaining: number): number {
  return record.unlimited === true ? remaining : Math.min(remaining, record.amount);
}

/**
 * Return the remaining damage without mutating the records.
 * (Pre-R85 contract; `sourceType` is optional so legacy callers are unchanged.)
 */
export function preventDamageAmount(
  baseAmount: number,
  prevention: readonly PreventDamageRecord[],
  targetUnitId?: string,
  sourceType?: DamageSourceType,
): number {
  if (baseAmount <= 0) return baseAmount;

  let remaining = baseAmount;
  for (const record of prevention) {
    assertAmount(record.amount);
    if (record.duration === "once" && record.consumed) continue;
    if (!matchesSourceType(record, sourceType)) continue;
    if (!targetsUnit(record, targetUnitId)) continue;
    remaining -= absorbedByInline(record, remaining);
    if (remaining <= 0) return 0;
  }
  return Math.max(0, remaining);
}

/** The applicable live records for this event (pure; no mutation). */
export function activePreventions(
  ledger: readonly DamagePrevention[],
  targetUnitId: string | undefined,
  currentTurn?: number,
  sourceType?: DamageSourceType,
): DamagePrevention[] {
  return ledger.filter((record) => {
    assertRecord(record);
    return isUsable(record, targetUnitId, currentTurn, sourceType);
  });
}

/**
 * Compute the result of one damage event against the ledger.
 * Pure: records are neither consumed nor reordered.
 *
 * R85: `sourceType` restricts the event to records that declare no filter or
 * declare this source type; `unlimited` records absorb the whole event.
 */
export function applyDamagePrevention(
  ledger: readonly DamagePrevention[],
  baseAmount: number,
  targetUnitId: string | undefined,
  currentTurn?: number,
  sourceType?: DamageSourceType,
): PreventionApplication {
  if (baseAmount <= 0) {
    // Zero/negative damage is not a damage event: nothing is applied or
    // consumed. (Negative base damage is preserved by the inline contract.)
    return {
      finalAmount: baseAmount,
      preventedAmount: 0,
      appliedPreventionIds: [],
      appliedAmounts: [],
      appliedRecordIndices: [],
    };
  }

  let remaining = baseAmount;
  const appliedPreventionIds: string[] = [];
  const appliedAmounts: number[] = [];
  const appliedRecordIndices: number[] = [];
  for (let index = 0; index < ledger.length; index++) {
    const record = ledger[index]!;
    assertRecord(record);
    if (!isUsable(record, targetUnitId, currentTurn, sourceType)) continue;
    const absorbed = absorbedBy(record, remaining);
    if (absorbed <= 0) continue;
    remaining -= absorbed;
    appliedPreventionIds.push(record.id);
    appliedAmounts.push(absorbed);
    appliedRecordIndices.push(index);
  }
  const finalAmount = Math.max(0, remaining);
  return {
    finalAmount,
    preventedAmount: baseAmount - finalAmount,
    appliedPreventionIds,
    appliedAmounts,
    appliedRecordIndices,
  };
}

/**
 * Consume the amounts absorbed by one event, returning a NEW ledger.
 * "once" records are consumed by the event. "untilEndOfTurn" records lose
 * only their absorbed amount and become consumed when their pool reaches zero.
 * "continuous" records stay live. The input array and records are immutable.
 */
export function consumePreventions(
  ledger: readonly DamagePrevention[],
  application: Pick<PreventionApplication, "appliedAmounts" | "appliedRecordIndices">,
): DamagePrevention[] {
  const absorbedByIndex = new Map<number, number>();
  for (let i = 0; i < application.appliedRecordIndices.length; i++) {
    const index = application.appliedRecordIndices[i]!;
    absorbedByIndex.set(index, (absorbedByIndex.get(index) ?? 0) + application.appliedAmounts[i]!);
  }
  return ledger.map((record, index) => {
    const absorbed = absorbedByIndex.get(index) ?? 0;
    if (absorbed <= 0 || record.duration === "continuous") return record;

    // `unlimited` one ("prevent it" = the whole next damage event): it is
    // consumed by that event. An `unlimited` `untilEndOfTurn` record keeps its
    // finite audit amount and is never exhausted (it expires with the turn).
    if (record.duration === "once") return { ...record, consumed: true };
    if (record.unlimited === true) return record;
    const remainingAmount = Math.max(0, record.amount - absorbed);
    return {
      ...record,
      amount: remainingAmount,
      ...(remainingAmount <= 0 ? { consumed: true } : {}),
    };
  });
}

/**
 * Cleanup pass at the end of a turn: drop expired "untilEndOfTurn" records and
 * records already consumed. Continuous records survive every turn.
 */
export function expirePreventions(
  ledger: readonly DamagePrevention[],
  currentTurn: number,
): DamagePrevention[] {
  if (!Number.isInteger(currentTurn)) {
    throw new Error(`expirePreventions: currentTurn must be an integer (got ${String(currentTurn)})`);
  }
  return ledger.filter((record) => {
    assertRecord(record);
    if (record.duration === "continuous") return true;
    if (record.consumed) return false;
    return !isExpired(record, currentTurn);
  });
}

/**
 * Leave-the-board cleanup: remove every record tied to this Unit instance.
 * "any" records are global and stay; records naming several units keep
 * protecting the units that are still on the board.
 */
export function removePreventionsForUnit(
  ledger: readonly DamagePrevention[],
  instanceId: string,
): DamagePrevention[] {
  const out: DamagePrevention[] = [];
  for (const record of ledger) {
    assertRecord(record);
    if (record.targetUnitIds === "any") {
      out.push(record);
      continue;
    }
    const remainingTargets = record.targetUnitIds.filter((id) => id !== instanceId);
    if (remainingTargets.length === 0) continue;
    if (remainingTargets.length === record.targetUnitIds.length) {
      out.push(record);
    } else {
      out.push({ ...record, targetUnitIds: remainingTargets });
    }
  }
  return out;
}

/**
 * Adapter to the inline shape `effects.ts::dealDamage` accepts today.
 *
 * The returned records are COPIES: dealDamage may set `consumed` on them
 * without touching the persistent ledger. Call `consumePreventions` with the
 * ids reported by `applyDamagePrevention` to keep the ledger in sync.
 */
export function toDealPreventions(
  ledger: readonly DamagePrevention[],
  targetUnitId: string | undefined,
  currentTurn?: number,
  sourceType?: DamageSourceType,
): PreventDamageRecord[] {
  return activePreventions(ledger, targetUnitId, currentTurn, sourceType).map((record) => ({
    amount: record.amount,
    source: record.source,
    duration: record.duration === "continuous" ? "continuous" : "once",
    targetUnitIds: record.targetUnitIds === "any" ? "any" : [...record.targetUnitIds],
    ...(record.sourceTypes === undefined ? {} : { sourceTypes: [...record.sourceTypes] }),
    ...(record.unlimited === undefined ? {} : { unlimited: record.unlimited }),
  }));
}

/** A prevention record the engine can actually persist today (inline shape). */
export function makePreventDamageRecord(
  amount: number,
  source: string,
  targetUnitIds: readonly string[] | "any" = "any",
  duration: "once" | "continuous" = "once",
): PreventDamageRecord {
  assertAmount(amount);
  return { amount, source, targetUnitIds, duration };
}

export interface ConsumedPreventionApplication {
  finalAmount: number;
  preventedAmount: number;
  appliedIds: string[];
}

function setLedger(state: GameState, ledger: DamagePrevention[]): void {
  const current = state.preventions;
  if (ledger.length === 0) {
    if (current === undefined || current.length === 0) return;
    delete state.preventions;
    return;
  }
  if (
    current !== undefined &&
    current.length === ledger.length &&
    current.every((record, index) => record === ledger[index])
  ) return;
  state.preventions = ledger;
}

export function addDamagePrevention(state: GameState, record: DamagePrevention): void {
  assertRecord(record);
  setLedger(state, [...(state.preventions ?? []), { ...record }]);
}

/** Consume persistent records atomically in ledger order for one damage event. */
export function consumeDamagePreventions(
  state: GameState,
  targetUnitId: string,
  baseAmount: number,
  currentTurn: number,
  sourceType?: DamageSourceType,
): ConsumedPreventionApplication {
  if (baseAmount <= 0) return { finalAmount: baseAmount, preventedAmount: 0, appliedIds: [] };
  const ledger = state.preventions ?? [];
  const application = applyDamagePrevention(ledger, baseAmount, targetUnitId, currentTurn, sourceType);
  setLedger(state, consumePreventions(ledger, application));
  return {
    finalAmount: application.finalAmount,
    preventedAmount: application.preventedAmount,
    appliedIds: application.appliedPreventionIds,
  };
}

export function expireDamagePreventions(state: GameState, currentTurn: number): void {
  if (state.preventions === undefined) return;
  setLedger(state, expirePreventions(state.preventions, currentTurn));
}

export function removePreventionsForMissingUnits(state: GameState): void {
  if (state.preventions === undefined) return;
  const liveIds = new Set<string>();
  for (const player of state.players) {
    for (const card of player.base) if (isUnitInstance(card)) liveIds.add(card.instanceId);
  }
  for (const battlefield of state.battlefields) {
    for (const unit of battlefield.units) liveIds.add(unit.instanceId);
  }
  let ledger = state.preventions;
  for (const record of [...ledger]) {
    if (record.targetUnitIds === "any") continue;
    for (const id of record.targetUnitIds) if (!liveIds.has(id)) ledger = removePreventionsForUnit(ledger, id);
  }
  setLedger(state, ledger);
}
