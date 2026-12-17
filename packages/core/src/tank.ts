/**
 * Tank / Backline — combat damage-assignment priorities.
 *
 * Core Rules 2026-07-16:
 * - 815.1    Tank is a Passive Ability keyword. It is present on Units.
 * - 815.1.b  "I must be assigned lethal damage before any other unit with the
 *            same controller as me that does not have [Tank] during the
 *            Combat Damage step."
 * - 815.1.c  It alters how players elect to assign combat damage.
 * - 815.1.c.1 Lethal damage must still be assigned to a unit before moving on.
 * - 815.1.c.2 With several Tank Units under the same controller, damage may be
 *            assigned to any of them; Units without Tank are invalid
 *            assignments until every Tank Unit has lethal damage assigned.
 * - 815.2    Multiple instances of Tank are redundant.
 * - 826      Backline is the opposite priority: "I must be assigned combat
 *            damage last."
 * - 467.2.c.6  A player must obey all requirements/restrictions if able.
 * - 467.2.c.7  Equal priorities may be ordered any way. The assigning player
 *            makes that choice: `DamageAssignmentOptions.backlineOrder` orders
 *            the last bucket; without it the engine uses instanceId.
 * - 467.2.c.8-c.9  A Unit with exclusionary requirements (Tank + Backline)
 *            applies exactly ONE of them; the assigning player chooses per
 *            Unit.
 * - 467.2.c.10 A Unit that cannot be dealt damage is exempt from mandatory
 *            assignment (prevention is NOT immunity — see the rule's example).
 *
 * ROUND 31 B — one allocation primitive
 * ------------------------------------
 * `allocateCombatDamage` is the SINGLE implementation of the Combat Damage
 * Step assignment order. combat.ts::assignDamage is a thin wrapper around it,
 * so printed Tank, granted Tank, Backline, the Tank+Backline exclusivity
 * choice, immunity exemption and the ignore-Tank branch all flow through the
 * same comparator. `resolveCombat` still computes the per-player ignore flag
 * from the live board and passes it in.
 *
 * Sources recognised by the keyword readers:
 *  1. printed — the CardInstance keyword list denormalized from card data
 *     (`keywords`), plus the entityId registries below for string-only reads;
 *  2. granted — effects.ts::grantKeyword("Tank" | "Backline", …) ledger on the
 *     instance (temporary / while-on-board; 801.3 / 317.2.c / 124.1);
 *  3. continuous — `hasTank(state, …)` also consults effects.ts::hasKeyword,
 *     which covers registered static grants.
 *
 * 764-767 ignore branch: Dune Surfer (ven-004-166) is the real printed
 * consumer. `IGNORE_TANK_ENTITY_IDS` + `ignoresTankWhileAssigning` decide the
 * flag for the assigning player; the comparator and allocator treat [Tank] as
 * inactive for that assignment only. Backline is NOT ignored (only Tank is
 * named by the card), so a Tank+Backline Unit with Tank ignored falls back to
 * its Backline requirement.
 *
 * EXPLICIT GAPS (never silently approximated):
 *  - (Closed in Round 35 A) Kinkou Temple's "+1 [M] to [Tank] Units here" is
 *    `kinkouTempleMightBonus`, summed inside effects.ts::effectiveMight.
 *  - Damage immunity is exposed as a live predicate registry
 *    (`registerCombatDamageImmunity`), because no currently registered core
 *    card can be damage-immune DURING the Combat Damage Step: Ambessa is
 *    immune only outside combat, and Kayn needs a move counter this engine does
 *    not track. The primitive is complete; the card consumers are not.
 */
import { isUnitInstance } from "./unit-type.js";
import { protectionSource } from "./protection.js";
import { getCardDefinition } from "./carddefs.js";
import type { CardInstance, DamageOrderChoice, GameState, PlayerId } from "./types.js";
import { combatDoubleCount, combatLethalRaw, mixedCombatPrevention } from "./lotus-combat.js";
import {
  damageLedgerActive,
  effectiveMight,
  elderOverrideAppliesTo,
  findUnit,
  hasKeyword,
  hasGrantedKeyword,
  UnsupportedRule,
} from "./effects.js";

/**
 * entityIds that PRINT [Tank] as a card keyword (815.1). The authoritative
 * per-instance read is the denormalized `keywords` array; this registry exists
 * for the string-only API and for entity-level audits.
 */
export const TANK_UNIT_ENTITY_IDS: Readonly<Record<string, true>> = Object.freeze({
  "Alpha Wildclaw::Unit": true,
  "Blitzcrank Impassive::Unit": true,
  "Galio Indefatigable::Unit": true,
  "Horns of the Dragon::Unit": true,
  "Lecturing Yordle::Unit": true,
  "Maddened Marauder::Unit": true,
  "Mutated Mouser::Unit": true,
  "Needlessly Large Yordle::Unit": true,
  "Poppy Defender of the Meek::Unit": true,
  "Rell Magnetic::Unit": true,
  "Sett Kingpin::Unit": true,
  "Shen Kinkou::Unit": true,
  "Stormclaw Ursine::Unit": true,
  "Sunlit Guardian::Unit": true,
  "Taric Protector::Unit": true,
  "Towering Combatant::Unit": true,
  "Vex Mocking::Unit": true,
  "Volibear Imposing::Unit": true,
  "Xin Zhao Vigilant::Unit": true,
});

/** entityIds that PRINT [Backline] as a card keyword (826). */
export const BACKLINE_UNIT_ENTITY_IDS: Readonly<Record<string, true>> = Object.freeze({
  "Enthusiastic Promoter::Unit": true,
  "Evelynn Entrancing::Unit": true,
  "LeBlanc Everywhere At Once::Unit": true,
  "Pyke Returned::Unit": true,
});

/**
 * entityId registry for the printed ignore-Tank ability (rules 764-767).
 *
 * Dune Surfer — ven-004-166: "You ignore [Tank] while assigning combat damage
 * here." The printed ability is a static, location-scoped permission of the
 * Unit's CONTROLLER: the Tank keyword of the OPPOSING group is inactive while
 * that player assigns combat damage at the Dune Surfer's Battlefield.
 */
export const IGNORE_TANK_ENTITY_IDS: Readonly<Record<string, true>> = Object.freeze({
  "Dune Surfer::Unit": true,
});

/**
 * Kinkou Temple — ven-159-166 (Battlefield): "Units here with [Tank] have
 * +1 [M]." A static, location-scoped Might aura (143.2 / 124.1). Read live by // RULE-DELETED-IN-1.5: 待语义复核
 * effects.ts::effectiveMight on every call, so control changes, keyword
 * loss/gain and leaving the Battlefield re-evaluate with no cached state.
 */
export const KINKOU_TEMPLE_ENTITY_ID = "Kinkou Temple::Battlefield";
export const KINKOU_TEMPLE_MIGHT_BONUS = 1;

/** +1 Might while `unit` is a [Tank] Unit at a Battlefield that is Kinkou Temple. */
export function kinkouTempleMightBonus(state: GameState, unit: CardInstance): number {
  if (!isUnitInstance(unit) || unit.hidden) return 0; // 355.9.a.3 / 811.1.c.1
  if (unit.zone !== "battlefield" || unit.battlefieldIndex === undefined) return 0;
  const bf = state.battlefields[unit.battlefieldIndex];
  if (!bf || bf.cardEntityId !== KINKOU_TEMPLE_ENTITY_ID) return 0;
  if (!bf.units.includes(unit)) return 0; // "here" = currently at this Battlefield
  const hasTank = hasTankKeyword(unit) || hasKeyword(state, unit, "Tank");
  return hasTank ? KINKOU_TEMPLE_MIGHT_BONUS : 0;
}

/**
 * Forbidding Waste — unl-210-219 (Battlefield): "While a unit here is defending
 * alone, it has -2 [M]. (It's alone if there are no other friendly units
 * here.)"
 *
 * A static, location-scoped Might penalty. Like Kinkou Temple above, the
 * Battlefield is keyed by `BattlefieldState.cardEntityId` (a Battlefield is not
 * a CardDefinition) and the read is live on every `effectiveMight` call, so
 * contest/defender changes, arrivals, departures and control changes are
 * reflected with no cached state.
 *
 * Two conditions, both required:
 *  - "defending": the Defending player designation is `BattlefieldState.
 *    defenderId` (814.1.d; set by combat.ts::triggerShowdown, cleared at 468.7).
 *    Read inline rather than via shield.ts::isDefender to keep the existing
 *    effects.ts ⇄ tank.ts import direction intact.
 *  - "alone": no OTHER friendly Units at this Battlefield. A facedown hidden
 *    card is not a Unit (355.9.a.3 / 811.1.c.1), so it neither breaks "alone"
 *    nor is itself affected.
 *
 * Returns a NEGATIVE delta (the caller adds it), matching the store of the
 * aura; `effectiveMight` clamps the final value at 0.
 */
export const FORBIDDING_WASTE_ENTITY_ID = "Forbidding Waste::Battlefield";
export const FORBIDDING_WASTE_MIGHT_PENALTY = 2;

/** -2 Might while `unit` defends alone at a Battlefield that is Forbidding Waste. */
export function forbiddingWasteMightPenalty(state: GameState, unit: CardInstance): number {
  if (!isUnitInstance(unit) || unit.hidden) return 0; // 355.9.a.3 / 811.1.c.1
  if (unit.zone !== "battlefield" || unit.battlefieldIndex === undefined) return 0;
  const bf = state.battlefields[unit.battlefieldIndex];
  if (!bf || bf.cardEntityId !== FORBIDDING_WASTE_ENTITY_ID) return 0;
  if (!bf.units.includes(unit)) return 0; // "here" = currently at this Battlefield
  if (bf.defenderId === null || bf.defenderId !== unit.controllerId) return 0;
  const otherFriendly = bf.units.some(
    (other) => other !== unit && other.controllerId === unit.controllerId && !other.hidden,
  );
  return otherFriendly ? 0 : -FORBIDDING_WASTE_MIGHT_PENALTY;
}

/** True iff this rules entity prints an ignore-[Tank] ability. */
export function isIgnoreTankUnit(entityId: string): boolean {
  return Object.prototype.hasOwnProperty.call(IGNORE_TANK_ENTITY_IDS, entityId);
}

/**
 * The minimum shape a combat-keyword query needs. A real `CardInstance`
 * satisfies it structurally.
 */
export interface TankKeywordCarrier {
  entityId: string;
  /** Instance identity (deterministic tiebreak only). */
  instanceId?: string;
  cardType?: string;
  zone?: string;
  hidden?: boolean;
  /** Printed keyword list (denormalized from card data). */
  keywords?: readonly string[];
  /** Granted passive-keyword ledger (effects.ts::grantKeyword). */
  grantedKeywords?: readonly { keyword: string }[];
}

/** True iff this rules entity PRINTS [Tank] (815.1). */
export function isPrintedTankUnit(entityId: string): boolean {
  return Object.prototype.hasOwnProperty.call(TANK_UNIT_ENTITY_IDS, entityId);
}

/** True iff this rules entity PRINTS [Backline] (826). */
export function isPrintedBacklineUnit(entityId: string): boolean {
  return Object.prototype.hasOwnProperty.call(BACKLINE_UNIT_ENTITY_IDS, entityId);
}

function normalizeKeyword(keyword: string): string {
  return keyword.trim().toLowerCase();
}

function carrierHasKeyword(card: TankKeywordCarrier, keyword: string): boolean {
  const want = normalizeKeyword(keyword);
  if ((card.keywords ?? []).some((printed) => normalizeKeyword(printed) === want)) {
    return true;
  }
  return (card.grantedKeywords ?? []).some(
    (entry) => normalizeKeyword(entry.keyword) === want,
  );
}

/**
 * Does this object have [Tank] from any instance-local source? (printed OR
 * granted). For the full live read including static/continuous grants use
 * `hasTank(state, …)`.
 */
export function hasTankKeyword(card: TankKeywordCarrier): boolean {
  if (isPrintedTankUnit(card.entityId)) return true;
  return carrierHasKeyword(card, "Tank");
}

/** Does this object have [Backline] from any instance-local source? */
export function hasBacklineKeyword(card: TankKeywordCarrier): boolean {
  if (isPrintedBacklineUnit(card.entityId)) return true;
  return carrierHasKeyword(card, "Backline");
}

/**
 * True iff this rules entity has [Tank] (815.1).
 *
 * Backwards-compatible overload:
 *  - string  → printed registry only (an entityId carries no instance state);
 *  - carrier → printed OR granted on the instance (`hasTankKeyword`).
 */
export function isTankUnit(cardOrEntityId: string | TankKeywordCarrier): boolean {
  if (typeof cardOrEntityId === "string") return isPrintedTankUnit(cardOrEntityId);
  return hasTankKeyword(cardOrEntityId);
}

/** True iff this rules entity has [Backline] (826). */
export function isBacklineUnit(cardOrEntityId: string | TankKeywordCarrier): boolean {
  if (typeof cardOrEntityId === "string") return isPrintedBacklineUnit(cardOrEntityId);
  return hasBacklineKeyword(cardOrEntityId);
}

/**
 * Is this CardInstance a Tank Unit on the Board right now?
 *
 * 815.1.a: Tank is present on Units, and 124.1: statuses/keywords of a card
 * that leaves the Board are not tracked on the new object. Only `base` and
 * `battlefield` are Board zones (108.3); a facedown card is not a Unit
 * (811.1.c.1).
 */
export function isTankDamageTarget(card: TankKeywordCarrier & {
  cardType: string;
  zone: string;
}): boolean {
  if (!isUnitInstance(card)) return false;
  if (card.zone !== "base" && card.zone !== "battlefield") return false;
  if (card.hidden) return false;
  return hasTankKeyword(card);
}

/** Is this CardInstance a Backline Unit on the Board right now? (826) */
export function isBacklineDamageTarget(card: TankKeywordCarrier & {
  cardType: string;
  zone: string;
}): boolean {
  if (!isUnitInstance(card)) return false;
  if (card.zone !== "base" && card.zone !== "battlefield") return false;
  if (card.hidden) return false;
  return hasBacklineKeyword(card);
}

/**
 * Live shared Tank read for card effects: printed + granted + continuous
 * (`effects.ts::hasKeyword`). Board-only, Unit-only (815.1.a, 108.3).
 */
export function hasTank(
  state: GameState,
  unitOrInstanceId: CardInstance | string,
): boolean {
  const unit = typeof unitOrInstanceId === "string"
    ? findUnit(state, unitOrInstanceId)
    : unitOrInstanceId;
  if (!unit) return false;
  if (!isUnitInstance(unit)) return false;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return false;
  if (unit.hidden) return false;
  return hasTankKeyword(unit) || hasKeyword(state, unit, "Tank");
}

/** Live shared Backline read (826), mirrored on `hasTank`. */
export function hasBackline(
  state: GameState,
  unitOrInstanceId: CardInstance | string,
): boolean {
  const unit = typeof unitOrInstanceId === "string"
    ? findUnit(state, unitOrInstanceId)
    : unitOrInstanceId;
  if (!unit) return false;
  if (!isUnitInstance(unit)) return false;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return false;
  if (unit.hidden) return false;
  return hasBacklineKeyword(unit) || hasKeyword(state, unit, "Backline");
}

/** Pure predicate form of the granted-Tank ledger read (tests / diagnostics). */
export function hasGrantedTank(unit: CardInstance): boolean {
  return hasGrantedKeyword(unit, "Tank");
}

/** Pure predicate form of the granted-Backline ledger read. */
export function hasGrantedBackline(unit: CardInstance): boolean {
  return hasGrantedKeyword(unit, "Backline");
}

// ─── Damage immunity (467.2.c.10) ───────────────────────────

/**
 * 467.2.c.10: "If a unit cannot be dealt damage, then no amount of damage can
 * be considered lethal. Such a unit is exempt from any considerations of
 * mandatory assignment."
 *
 * The check is a LIVE predicate keyed by entityId, never a cached flag on the
 * instance. `preventions` deliberately do NOT participate: a prevention
 * replacement effect can still be dealt damage and is therefore still subject
 * to mandatory assignment (the rule's Counter Strike example).
 */
export type CombatDamageImmunityCheck = (
  state: GameState,
  unit: CardInstance,
) => boolean;

const combatDamageImmunityChecks = new Map<string, CombatDamageImmunityCheck>();

/** Read-only snapshot for the execution-table fingerprint (execution-table-sources.ts). */
export function combatDamageImmunityTableEntries(): readonly (readonly [string, CombatDamageImmunityCheck])[] {
  return [...combatDamageImmunityChecks.entries()];
}

/** Register a card's true damage immunity (idempotent per entityId). */
export function registerCombatDamageImmunity(
  entityId: string,
  condition: CombatDamageImmunityCheck = () => true,
): void {
  if (!entityId) {
    throw new Error("registerCombatDamageImmunity: entityId is required");
  }
  combatDamageImmunityChecks.set(entityId, condition);
}

/** Remove every registered immunity (test isolation / re-registration). */
export function clearCombatDamageImmunities(): void {
  combatDamageImmunityChecks.clear();
}

/** True iff this Unit cannot be dealt damage right now (467.2.c.10). */
export function isCombatDamageImmune(
  state: GameState,
  unit: CardInstance,
): boolean {
  const check = combatDamageImmunityChecks.get(unit.entityId);
  return !!check?.(state, unit) || protectionSource(state, unit, "damage") !== undefined;
}

/** 467.2.c.10: exempt from mandatory assignment. */
export function isExemptFromMandatoryAssignment(
  state: GameState,
  unit: CardInstance,
): boolean {
  return isCombatDamageImmune(state, unit);
}

// ─── Assignment priority (Tank / Backline) ──────────────────

/** The player's 467.2.c.8 choice for a Unit that has both Tank and Backline. */
export type ExclusiveDamagePriority = "Tank" | "Backline";

/** Effective 467.2.c.6 priority bucket. */
export type DamageAssignmentPriority = "first" | "normal" | "last";

export interface DamageAssignmentOptions {
  /** 765/766: [Tank] is inactive for THIS assignment (Dune Surfer). */
  ignoreTank?: boolean;
  /**
   * 142.3.a / 142.4.c: the player assigning (and so responsible for) this damage.
   * Required while the Elder damage ledger is active; it decides which enemy units
   * the lethal threshold lowers to 1 for this assignment.
   */
  assigningPlayerId?: PlayerId;
  /**
   * 467.2.c.8-c.9: per-Unit choice for a Unit that has BOTH Tank and Backline.
   * Keyed by instanceId. Missing entries use `defaultExclusivePriority`.
   */
  exclusivePriority?: Readonly<Record<string, ExclusiveDamagePriority>>;
  /**
   * Deterministic rendering of the assigning player's free 467.2.c.8 choice
   * when no explicit choice was supplied. Defaults to "Tank".
   */
  defaultExclusivePriority?: ExclusiveDamagePriority;
  /**
   * Round 56 — 467.2.c.7 / 826.3: the assigning player's explicit order for
   * the LAST (Backline) bucket. Listed instanceIds are assigned first, in the
   * given order; any remaining last-bucket Unit follows in the deterministic
   * instanceId order. The choice is per assignment and never stored on the
   * state. Omitted → the pre-R56 deterministic instanceId order.
   *
   * Only Units whose effective bucket is "last" may be listed; duplicate,
   * unknown, immune or earlier-bucket ids are invalid and throw. This is the
   * single choice seam for multiple Backline targets — there is no interactive
   * pending-choice slot in the (synchronous) Combat Damage Step.
   */
  backlineOrder?: readonly string[];
  /**
   * Lotus L4 — 467.2.c.5: the controller's Prevent/Double order for each Unit that has BOTH
   * (keyed by instanceId). Read before assignment; required for such a Unit (fails closed).
   */
  damageOrders?: Readonly<Record<string, DamageOrderChoice>>;
}

/**
 * 467.2.c.6-c.9 — compute the Unit's effective priority bucket.
 *
 * - Tank only            → "first"
 * - Backline only        → "last"
 * - neither              → "normal"
 * - both                 → exactly ONE applies (the player's choice); the
 *                          other requirement is not applied, so the Unit is
 *                          first or last, never "normal".
 * - Tank ignored + both  → Tank is inactive, Backline remains → "last".
 */
export function damageAssignmentPriority(
  unit: TankKeywordCarrier,
  options?: DamageAssignmentOptions,
): DamageAssignmentPriority {
  const tank = !options?.ignoreTank && hasTankKeyword(unit);
  const assignLast = hasBacklineKeyword(unit) || getCardDefinition(unit.entityId)?.mustBeAssignedCombatDamageLast === true;

  if (tank && assignLast) {
    const chosen = (unit.instanceId !== undefined
      ? options?.exclusivePriority?.[unit.instanceId]
      : undefined) ?? options?.defaultExclusivePriority ?? "Tank";
    return chosen === "Tank" ? "first" : "last";
  }
  if (tank) return "first";
  if (assignLast) return "last";
  return "normal";
}

const PRIORITY_RANK: Readonly<Record<DamageAssignmentPriority, number>> =
  Object.freeze({ first: 0, normal: 1, last: 2 });

/**
 * Position of a Unit in the assigning player's explicit Backline order.
 * `Infinity` for "not listed" (or an instance without an id), so listed
 * Units always precede unlisted ones.
 */
function backlineOrderIndex(
  unit: TankKeywordCarrier,
  options?: DamageAssignmentOptions,
): number {
  const order = options?.backlineOrder;
  if (order === undefined || order.length === 0 || unit.instanceId === undefined) {
    return Number.POSITIVE_INFINITY;
  }
  const index = order.indexOf(unit.instanceId);
  return index < 0 ? Number.POSITIVE_INFINITY : index;
}

/**
 * Deterministic comparator over 467.2.c priorities: first → normal → last,
 * then instanceId ascending inside a bucket (467.2.c.7 renders "any order").
 *
 * Round 56: inside the LAST bucket an explicit `backlineOrder` wins over
 * instanceId; units not listed keep the deterministic instanceId order after
 * the listed ones.
 */
export function compareDamageAssignmentPriority(
  a: TankKeywordCarrier,
  b: TankKeywordCarrier,
  options?: DamageAssignmentOptions,
): number {
  const rankA = PRIORITY_RANK[damageAssignmentPriority(a, options)];
  const rankB = PRIORITY_RANK[damageAssignmentPriority(b, options)];
  if (rankA !== rankB) return rankA - rankB;
  if (rankA === PRIORITY_RANK.last) {
    const orderA = backlineOrderIndex(a, options);
    const orderB = backlineOrderIndex(b, options);
    if (orderA !== orderB) return orderA < orderB ? -1 : 1;
  }
  const aId = a.instanceId ?? a.entityId;
  const bId = b.instanceId ?? b.entityId;
  return aId < bId ? -1 : aId > bId ? 1 : 0;
}

/** Backwards-compatible Tank-priority alias (same single implementation). */
export function compareTankPriority(
  a: TankKeywordCarrier,
  b: TankKeywordCarrier,
  options?: { ignoreTank?: boolean },
): number {
  return compareDamageAssignmentPriority(a, b, options);
}

/** Sort by 467.2.c priority (copy; never mutates input). */
export function sortByDamageAssignmentPriority<T extends TankKeywordCarrier>(
  units: readonly T[],
  options?: DamageAssignmentOptions,
): T[] {
  return [...units].sort((a, b) =>
    compareDamageAssignmentPriority(a, b, options)
  );
}

/** Backwards-compatible Tank-priority alias (same single implementation). */
export function sortByTankPriority<T extends TankKeywordCarrier>(
  units: readonly T[],
  options?: DamageAssignmentOptions,
): T[] {
  return sortByDamageAssignmentPriority(units, options);
}

// ─── The allocation primitive ───────────────────────────────

export interface DamageAssignment {
  unit: CardInstance;
  amount: number;
}

export interface DamageAllocationResult {
  assignments: DamageAssignment[];
  /**
   * 467.2.c.4 remainder folded into the LAST assignment because no further
   * legal targets remained. Sole definition of excess damage.
   */
  excess: number;
}

/**
 * Round 56 — reject an explicit Backline order that could not be a real
 * player choice. Every listed id must name exactly one non-immune Unit in the
 * target group whose effective 467.2.c bucket is "last"; duplicates and ids
 * outside the group are invalid. Partial orders are legal (the rest keep the
 * deterministic order).
 */
function validateBacklineOrder(
  state: GameState,
  targetUnits: readonly CardInstance[],
  options: DamageAssignmentOptions,
): void {
  const order = options.backlineOrder;
  if (order === undefined) return;

  const byId = new Map<string, CardInstance>();
  for (const unit of targetUnits) {
    if (unit.instanceId !== undefined) byId.set(unit.instanceId, unit);
  }

  const seen = new Set<string>();
  for (const id of order) {
    if (typeof id !== "string" || id.length === 0) {
      throw new Error("Backline order entries must be non-empty instanceIds");
    }
    if (seen.has(id)) {
      throw new Error(`Backline order lists duplicate instanceId: ${id}`);
    }
    seen.add(id);

    const unit = byId.get(id);
    if (unit === undefined) {
      throw new Error(`Backline order id is not among the target Units: ${id}`);
    }
    if (isExemptFromMandatoryAssignment(state, unit)) {
      throw new Error(`Backline order id is exempt from mandatory assignment: ${id}`);
    }
    if (damageAssignmentPriority(unit, options) !== "last") {
      throw new Error(
        `Backline order id is not in the last (Backline) bucket: ${id}`,
      );
    }
  }
}

/**
 * Assign `totalDamage` among `targetUnits` (one controller's damaged group).
 *
 * This is the SINGLE damage-assignment implementation (rules 467.2.c, 815,
 * 826). It:
 *  1. removes 467.2.c.10 immune Units from mandatory assignment (they are
 *     never assigned damage; assigning to them could not produce lethal);
 *  2. orders the rest by `damageAssignmentPriority` (Tank first, Backline last,
 *     Tank+Backline resolved to exactly one);
 *  3. assigns lethal damage to one Unit in full before moving on
 *     (467.2.c.3) and never over-assigns past lethal unless no further legal
 *     targets remain (467.2.c.4);
 *  4. returns the 467.2.c.4 remainder as `excess`.
 *
 * The total, lethal thresholds and excess are identical to the pre-Tank
 * baseline; only the ORDER changes. `options.ignoreTank` ignores Tank for this
 * assignment but leaves Backline active.
 */
export function allocateCombatDamage(
  state: GameState,
  totalDamage: number,
  targetUnits: readonly CardInstance[],
  options?: DamageAssignmentOptions,
): DamageAllocationResult {
  // A supplied choice must be legal even when no damage is dealt; an invalid
  // order is a caller bug, never silently ignored.
  validateBacklineOrder(state, targetUnits, options ?? {});

  if (totalDamage <= 0 || targetUnits.length === 0) {
    return { assignments: [], excess: 0 };
  }
  if (damageLedgerActive(state) && options?.assigningPlayerId === undefined) {
    throw new UnsupportedRule("467.2.c", "combat damage assignment has no assigning player; the Elder damage ledger cannot attribute it");
  }

  // 467.2.c.10: a Unit that cannot be dealt damage is exempt from mandatory
  // assignment. The engine assigns it 0 (no damage could be lethal there).
  const eligible = targetUnits.filter(
    (unit) => !isExemptFromMandatoryAssignment(state, unit),
  );
  if (eligible.length === 0) return { assignments: [], excess: 0 };

  const sorted = sortByDamageAssignmentPriority(eligible, options);

  const assignments: DamageAssignment[] = [];
  let remaining = totalDamage;

  for (const unit of sorted) {
    if (remaining <= 0) break;
    const might = effectiveMight(state, unit);
    // 142.4.b (R74/T1): a unit needs NON-ZERO damage to be lethal, so an
    // undamaged 0-Might unit still needs 1 point.
    const defaultNeeded = unit.damage === 0 ? Math.max(1, might) : Math.max(0, might - unit.damage);
    // 467.2.c.3 "lethal damage" is the 142.4.a amount, which 142.4.c may alter: for an
    // enemy unit, the assigning player's Elder-class static makes further damage from
    // that player lethal (1), or nothing more once that player already has damage marked.
    const sourcePlayer = options?.assigningPlayerId;
    const elderNeeded = sourcePlayer !== undefined && elderOverrideAppliesTo(state, unit, sourcePlayer)
      ? ((unit.damageBy?.[sourcePlayer] ?? 0) >= 1 ? 0 : 1)
      : Infinity;
    const threshold = Math.min(defaultNeeded, elderNeeded);
    // Lotus L4 — 467.2.c.5: lethal RAW damage on the doubled effective threshold; with a
    // Prevent+Double on this Unit, the controller's order (read before assignment) fixes the minimum.
    const prevention = mixedCombatPrevention(state, unit.instanceId);
    const order = options?.damageOrders?.[unit.instanceId];
    if (prevention === Infinity) {
      throw new UnsupportedRule("467.2.c", `Lotus L4: an unlimited Prevent and a Double on ${unit.instanceId} have no finite order threshold`);
    }
    if (prevention !== undefined && order === undefined) {
      throw new UnsupportedRule("467.2.c", `Lotus L4: Prevent and Double on ${unit.instanceId} need a damage order before assignment`);
    }
    const lethalNeeded = combatLethalRaw(
      threshold,
      combatDoubleCount(state, unit.instanceId),
      prevention !== undefined && order !== undefined ? { prevention, order } : undefined,
    );

    if (remaining >= lethalNeeded) {
      assignments.push({ unit, amount: lethalNeeded });
      remaining -= lethalNeeded;
    } else {
      assignments.push({ unit, amount: remaining });
      remaining = 0;
    }
  }

  // 467.2.c.4: no further legal targets — the remainder is the excess damage.
  let excess = 0;
  if (remaining > 0 && assignments.length > 0) {
    assignments[assignments.length - 1]!.amount += remaining;
    excess = remaining;
  }

  return { assignments, excess };
}

/**
 * Does `playerId` ignore [Tank] while assigning combat damage at this
 * Battlefield? (rules 764-767)
 *
 * True iff they control a live ignore-Tank Unit there. "Here" is the Unit's
 * current Battlefield, so the answer is recomputed per combat assignment; a
 * unit that left the Battlefield or changed controller no longer grants the
 * permission. Hidden facedown cards are not Units (811.1.c.1) and are skipped.
 */
export function ignoresTankWhileAssigning(
  state: GameState,
  playerId: PlayerId,
  battlefieldIndex: number,
): boolean {
  const bf = state.battlefields[battlefieldIndex];
  if (!bf) return false;
  return bf.units.some((unit) =>
    unit.controllerId === playerId &&
    isUnitInstance(unit) &&
    !unit.hidden &&
    isIgnoreTankUnit(unit.entityId),
  );
}
