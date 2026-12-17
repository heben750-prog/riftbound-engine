/**
 * Copy P1 — the layer pipeline for a Unit's Might.
 *
 * -------------------------------------------------------------
 *   475 / 476 / 477   Layers are the mechanism through which Game Effects alter
 *                     the traits of Game Objects; they only exist to fix an
 *                     application order (477.1).
 *   478.1             Layers are applied and evaluated continuously — every
 *                     value here is derived on read and never cached.
 *   479.1             Layer 1 — Copy Effects. When a Copy effect is applied,
 *                     the traits it specifies replace / are added to the
 *                     copyable traits of the copied Game Object; naming no
 *                     traits replaces all of them (479.1.b).
 *   479.1.b.1         Copyable traits include Might.
 *   479.1.c           Copyable traits are distinct from the ACTUAL traits,
 *                     "which may be modified by subsequent applied Layer
 *                     effects" — so a copy contributes a BASE Might and every
 *                     later layer still applies on top of it.
 *   479.2.a           Layer 2 — Trait-Altering Effects: "its base Might becomes N"
 *                     assigns an ABSOLUTE value that replaces the Layer 1 output
 *                     (P2.1 / ADJ-7: Dragon Form, Herald of the Emperor, Lulu).
 *                     479.2.b / 482.x: among several assignments the latest
 *                     Timestamp is applied last and wins; they never stack.
 *                     Recorded as `{stat:"baseMight", amount}` modifiers.
 *   479.3             Layer 3 — Ability-Altering Effects: keywords, passive
 *                     abilities, appended rules text. Assault / Shield / Level
 *                     clauses are read here.
 *   479.4             Layer 4 — Arithmetic Effects: the mathematics of
 *                     increasing / decreasing numeric traits.
 *   143.2.c           Effective Might floored at 0 ("treated as 0").
 *
 * WHY THIS FILE EXISTS — AND WHAT IT DELIBERATELY IS
 * --------------------------------------------------
 * Copy P0 gave `GameState.copyEffects` a lifecycle. P1 makes the READ side
 * layer-aware, opt-in, and byte-neutral for games that never copy:
 *
 *   `effects.ts::effectiveMight` keeps its existing body verbatim and only
 *   gains one entry branch:
 *
 *       state.copyEffects === undefined ? <legacy body> : effectiveMightWithLayers(...)
 *
 * A game that never copies anything has no `copyEffects` key at all (copy.ts
 * DELETES the key when the last record goes), so it takes the legacy path on
 * every read: same arithmetic, same order, same `semanticStateHash`.
 *
 * WHAT P1 DOES NOT DO (explicitly, so nothing here is a silent simplification)
 * ---------------------------------------------------------------------------
 *  - Base Might assignment is now modelled (P2.1, Layer 2, `assignBaseMight`);
 *    the former "no card prints it" note is obsolete. The effectiveMight gate also
 *    routes any unit carrying a `baseMight` record through this pipeline.
 *  - Zilean is outside the scope of these Might layers.
 *  - No dependency ordering (478.1.a-c / 479.2 "Dependency" in the older
 *    numbering). The integer additions in layer 4 are order-independent, so
 *    the ordering question does not arise for them today.
 *
 * LAYER 2 / 3 AND THE LEGACY ORDER
 * --------------------------------
 * The legacy `effectiveMight` sums, in this order: modifiers, attached-gear
 * Might Bonus, per-friendly-gear bonus, Assault (while attacker), Level
 * clauses, Shield (while defender), Kinkou Temple aura, Forbidding Waste
 * penalty, permanent bonuses, negative penalties. Every term is an integer, so
 * regrouping them into "layer 3 (ability-granted)" and "layer 4 (arithmetic)"
 * yields the IDENTICAL total. P1 therefore changes structure, not arithmetic:
 * `copy-p1-layers.test.ts` asserts the two paths agree on every copy-active
 * fixture. The pipeline exists so a later slice can introduce a real
 * layer-local rule (Base Might assignment, dependency ordering) without
 * touching `effects.ts` again.
 */
import type { CardInstance, GameState } from "./types.js";
// TYPE-ONLY: the record shape is owned by copy.ts, which must not be imported
// at runtime here — that would close effects.ts → layers.ts → copy.ts →
// tokens.ts → effects.ts. A type import is erased, so no edge is created.
import type { CopyEffectRecord } from "./copy.js";
import { rulesTextSources } from "./copyable-keywords.js";
import { getCardDefinition } from "./carddefs.js";
import { turnLedgerCount } from "./turn-ledger.js";
// `assaultValue` / `isAttacker` are hoisted `function` declarations in
// effects.ts. The effects ↔ layers cycle is the same shape effects ↔ shield
// already has, and neither module touches the other during initialisation.
import {
  assaultValue,
  buffedFriendlyUnitsAt,
  buffExtraMightThisTurn,
  friendlyDeployGearAtBattlefield,
  isAttacker,
  otherFriendlyAtBattlefieldCount,
} from "./effects.js";
import { attachedGearMightBonus, friendlyGearCount } from "./gear.js";
import { isDefender, shieldValue } from "./shield.js";
import { forbiddingWasteMightPenalty, kinkouTempleMightBonus } from "./tank.js";
import { permanentMightBonus } from "./permanent-modifier.js";
import { appliedNegativeMight, type AppliedMightReduction } from "./negative-modifier.js";
import { unitBaseMight } from "./unit-type.js";

/**
 * The contribution of each layer to one Unit's Effective Might. Exposed so
 * tests and the P1 report can prove WHERE a number came from instead of
 * re-deriving it (479.1.c: copy base vs later layers).
 */
export interface MightLayerBreakdown {
  /** Layer 1 (479.1): the copy effect's base contribution, when one applies. */
  copyBase: number | undefined;
  /** Base used by layer 4: `copyBase` when a copy supplies one, else `unit.might`. Layer 1 output. */
  base: number;
  /** Layer 2 (479.2.a): the assigned absolute Base Might (latest record, 482.3); absent when none. */
  assignedBase?: number;
  /** Layer 2: the `sourceEntityId` of the winning assignment; absent when none. */
  assignedBy?: string;
  /** Layer 3 (479.3): Might granted by abilities (Assault / Shield / Level). */
  abilityGranted: number;
  /** Layer 4 (479.4): arithmetic increase (positive terms only). */
  arithmeticIncrease: number;
  /** Layer 4 (479.4): arithmetic decrease (negative terms). */
  arithmeticDecrease: number;
  /** Clamped total — the value `effectiveMight` returns. */
  total: number;
}

// ─── Layer 1 — Copy Effects (479.1) ─────────────────────────

/** Every zone of every player plus the per-player single-card zones. */
function locateInstance(state: GameState, instanceId: string): CardInstance | undefined {
  for (const player of state.players) {
    for (const card of player.base) if (card.instanceId === instanceId) return card;
    for (const card of player.hand) if (card.instanceId === instanceId) return card;
    for (const card of player.mainDeck) if (card.instanceId === instanceId) return card;
    for (const card of player.runeDeck) if (card.instanceId === instanceId) return card;
    for (const card of player.trash) if (card.instanceId === instanceId) return card;
    for (const card of player.banishment) if (card.instanceId === instanceId) return card;
    for (const card of player.runeBoard) if (card.instanceId === instanceId) return card;
    if (player.legendZone.instanceId === instanceId) return player.legendZone;
    if (player.championZone?.instanceId === instanceId) return player.championZone;
  }
  return undefined;
}

/** Board permanents only (`base` is the Board's Unit row; 108.3.b). */
function isOnBoard(state: GameState, instanceId: string): boolean {
  for (const player of state.players) {
    for (const card of player.base) if (card.instanceId === instanceId) return true;
  }
  // 108.3.b: Units on a Battlefield are Board permanents too. copy.ts::collectInstances
  // counts them as onBoard, so this must agree or a copied Unit on a Battlefield
  // would read the pre-copy `original.might` here (and diverge from the legacy sum).
  for (const battlefield of state.battlefields) {
    for (const unit of battlefield.units) if (unit.instanceId === instanceId) return true;
  }
  return false;
}

/**
 * Whether the copy's DURATION still holds, read WITHOUT mutating state.
 *
 * This mirrors `copy.ts::copyConditionHolds` (which is private) on purpose: a
 * layer read must not restore traits or delete records — `effectiveMight` is
 * called from predicates and target enumeration, and a read that mutates state
 * would break replay determinism. `copy.ts::pruneCopyEffects` remains the
 * single owner of the actual expiry.
 *
 * Duration semantics (copy.ts header): every duration ends when the target
 * leaves the Board; `whileSourceOnBoard` also ends when the source is gone;
 * `whileAttached` ends when the source Gear is no longer attached to the target.
 */
function copyDurationHolds(state: GameState, record: CopyEffectRecord): boolean {
  if (!isOnBoard(state, record.targetInstanceId)) return false;
  if (record.duration === "whileSourceOnBoard") {
    if (record.sourceInstanceId === undefined) return false;
    return isOnBoard(state, record.sourceInstanceId);
  }
  if (record.duration === "whileAttached") {
    if (record.sourceInstanceId === undefined) return false;
    const source = locateInstance(state, record.sourceInstanceId);
    return source !== undefined && source.attachedToInstanceId === (record.attachmentBearerId ?? record.targetInstanceId);
  }
  return true;
}

function copyRecordFor(
  state: GameState,
  instanceId: string,
): CopyEffectRecord | undefined {
  return state.copyEffects?.find((record) => record.targetInstanceId === instanceId);
}

/**
 * Layer 1 read: the Base Might this Unit's copy effect contributes.
 *
 * Three cases, each with a rule reason:
 *
 *   no record                     → undefined; the Unit's own `might` is the base.
 *   record, Might not copied      → undefined (479.1.b: only the traits the
 *                                   effect specifies are replaced; a copy of
 *                                   `["cardType"]` does not touch Might just
 *                                   because `traits.might` was snapshotted).
 *   record, duration no longer holds
 *                                 → `original.might` (the pre-copy base). The
 *                                   duration has ended, so the copied traits no
 *                                   longer apply (124.1/124.2); `copy.ts` has
 *                                   simply not been pruned at this instant yet.
 *   record, live                  → `traits.might`.
 *
 * A `null` (a printed "-" Might, e.g. the Reflection token body, 187.6) reads
 * as 0 — a Unit with no Might contributes nothing to the layer arithmetic.
 */
function copyBaseMight(
  state: GameState,
  instanceId: string,
): number | undefined {
  const record = copyRecordFor(state, instanceId);
  if (record === undefined) return undefined;
  if (!record.characteristics.includes("might")) return undefined;
  if (!copyDurationHolds(state, record)) return record.original.might ?? 0;
  return record.traits.might ?? 0;
}

// ─── Layer 2 — Trait-Altering: Base Might assignment (479.2.a) ──

/**
 * The winning Base Might assignment, if any. Records are appended in Timestamp
 * order (effects.ts::assignBaseMight), and 482.3 applies the latest last, so the
 * last `baseMight` modifier is the one that holds.
 */
function assignedBaseMight(unit: CardInstance): { amount: number; sourceEntityId: string } | undefined {
  const mods = unit.modifiers;
  if (mods === undefined) return undefined;
  for (let i = mods.length - 1; i >= 0; i--) {
    const mod = mods[i]!;
    if (mod.stat === "baseMight") return { amount: mod.amount, sourceEntityId: mod.sourceEntityId };
  }
  return undefined;
}

// ─── Layer 3 — Ability-Altering (479.3) ─────────────────────

/**
 * Might granted by the Unit's current abilities, read live (478.1).
 *
 * These are exactly the "While I am …, I have +X [M]" shapes the engine
 * already models; each one is a keyword or an ability clause rather than a
 * stored number:
 *   807.1.c  Assault, while the Unit is an attacker
 *   824.1.b.1/824.1.c  "[Level N][>] I have +X [M]", while the controller has N+ XP
 *   814.1.c/814.1.d    Shield Value, while the Unit is a defender
 */
function mightAbilityDefinitions(state: GameState, unit: CardInstance) {
  return rulesTextSources(state, unit).map(entityId => getCardDefinition(entityId));
}

function abilityGrantedMight(state: GameState, unit: CardInstance): number {
  let total = 0;
  if (isAttacker(state, unit)) total += assaultValue(state, unit);
  for (const level of mightAbilityDefinitions(state, unit).flatMap(def => def?.levelMight ?? [])) {
    if (state.players[unit.controllerId].xp >= level.atLeast) total += level.amount;
  }
  if (isDefender(state, unit)) total += shieldValue(state, unit);
  return total;
}

// ─── Layer 4 — Arithmetic (479.4) ───────────────────────────

/**
 * Layer 4 terms, split into increases and decreases so the breakdown is
 * meaningful. The split is purely descriptive: every term is an integer and
 * the total is identical to the legacy sum (see the module header).
 */
function arithmeticMight(
  state: GameState,
  unit: CardInstance,
): { increase: number; decrease: number } {
  const mods = unit.modifiers ?? [];
  let increase = 0;
  let decrease = 0;
  for (const mod of mods) {
    if (mod.stat === "might") {
      if (mod.amount < 0) decrease += -mod.amount;
      else increase += mod.amount;
    }
  }
  // 435.1.d: Might Bonus of every card Attached to the Unit.
  increase += attachedGearMightBonus(state, unit);
  for (const def of mightAbilityDefinitions(state, unit)) {
    // "I have +N [M] for each friendly gear".
    const perGear = def?.mightPerFriendlyGear;
    if (perGear) increase += perGear * friendlyGearCount(state, unit.controllerId);

    const perPoint = def?.mightPerPoint;
    if (perPoint) increase += perPoint * state.players[unit.controllerId].points;

    const perBuffedHere = def?.mightPerBuffedFriendlyUnitAtBattlefield;
    if (perBuffedHere) increase += perBuffedHere * buffedFriendlyUnitsAt(unit, state);

    const otherHereSpec = def?.mightIfOtherFriendlyAtBattlefield;
    if (
      otherHereSpec &&
      otherFriendlyAtBattlefieldCount(unit, state, otherHereSpec.includeGear === true) >=
        otherHereSpec.atLeast
    ) {
      increase += otherHereSpec.amount;
    }
    // TURN-HISTORY — "If you've <fact> this turn, I have +N [M]." (same live read as effects.ts::effectiveMight).
    const ledgerMight = def?.mightIfTurnLedger;
    if (ledgerMight && turnLedgerCount(state, unit.controllerId, ledgerMight.fact) >= ledgerMight.atLeast) {
      increase += ledgerMight.amount;
    }
    const deployHere = def?.mightWhileFriendlyDeployGearAtBattlefield;
    if (deployHere && friendlyDeployGearAtBattlefield(unit, state)) increase += deployHere;
  }
  // P1b-1 — Stand United "+1 extra on buffs this turn" (effects.ts::buffExtraMightThisTurn).
  increase += buffExtraMightThisTurn(state, unit);
  // Static auras / penalties derived from the Board (never stored).
  increase += kinkouTempleMightBonus(state, unit);
  // forbiddingWasteMightPenalty returns a SIGNED delta (-2 when defending alone on Forbidding Waste);
  // legacy effects.ts adds it directly. Here `total = ... + increase - decrease`, so a negative delta
  // must go to `decrease` — adding -2 to `decrease` would be +2 (baseline defect exposed by P2.1).
  const forbiddingWaste = forbiddingWasteMightPenalty(state, unit);
  if (forbiddingWaste < 0) decrease += -forbiddingWaste;
  else if (forbiddingWaste > 0) increase += forbiddingWaste;
  // Round 54 WP-B / Round 84 E2: permanent (non-"this turn") Might bonuses.
  increase += permanentMightBonus(state, unit.instanceId);
  return { increase, decrease };
}

// ─── Public entry points ────────────────────────────────────

/**
 * Same contract as `effects.ts::effectiveMight`, computed through the layer
 * order. Called ONLY when a copy effect is live on the state (the opt-in gate
 * lives in `effectiveMight` itself).
 */
export function effectiveMightWithLayers(state: GameState, unit: CardInstance, observe?: AppliedMightReduction): number {
  return mightLayerBreakdown(state, unit, observe).total;
}

/**
 * The per-layer contribution. Pure read: no writes to `unit`, `state`, or the
 * copy records, so it is safe inside predicates and target enumeration.
 */
export function mightLayerBreakdown(
  state: GameState,
  unit: CardInstance,
  observe?: AppliedMightReduction,
): MightLayerBreakdown {
  // Layer 1 (479.1): the copy contributes its copied BASE Might; later layers
  // apply on top of it (479.1.c).
  const copyBase = copyBaseMight(state, unit.instanceId);
  const base = copyBase ?? unitBaseMight(unit);

  // Layer 2 (479.2.a): a Base Might assignment overrides the Layer 1 output.
  // 482.3: the latest-Timestamp record is applied last, so the LAST record wins.
  const assigned = assignedBaseMight(unit);
  const assignedBase = assigned?.amount;

  // Layer 3 (479.3): abilities currently granted.
  const abilityGranted = abilityGrantedMight(state, unit);

  // Layer 4 (479.4): arithmetic.
  const { increase, decrease } = arithmeticMight(state, unit);

  // 143.2.c: Effective Might below 0 is treated as 0 when referenced.
  const beforeAuras = (assignedBase ?? base) + abilityGranted + increase - decrease;
  const auraPenalty = appliedNegativeMight(state, unit, beforeAuras, observe);
  const total = Math.max(0, beforeAuras - auraPenalty);
  return {
    copyBase,
    base,
    ...(assigned !== undefined
      ? { assignedBase: assigned.amount, assignedBy: assigned.sourceEntityId }
      : {}),
    abilityGranted,
    arithmeticIncrease: increase,
    arithmeticDecrease: decrease + auraPenalty,
    total,
  };
}
