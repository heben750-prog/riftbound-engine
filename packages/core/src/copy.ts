/**
 * Copy characteristics — rule 206 (printed or copied cost) and rule 479.1.b
 * (Copy effects are applied in the Trait-Altering layer).
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * `effects.ts::applyCopiedCharacteristics` is the engine's declared copy seam
 * and deliberately throws `UnsupportedRule` — no copy effect is wired into the
 * play/resolution paths yet. This module builds the smallest model that can be
 * wired in later WITHOUT changing the frozen seams (`types.ts`, `effects.ts`,
 * `actions.ts`, `combat.ts`, `timing.ts`, `index.ts`).
 *
 * It applies real characteristics to a real `CardInstance` (never an empty
 * return), keeps a semantic record on the state so the change is replay-visible
 * and reversible, and exposes explicit expiry/pruning entry points.
 *
 * WHAT IS COPIED (current rule 479.1.b.1, 2026-10-09)
 * ------------------------------------------------
 * "The copyable traits of a Game Object are all of the printed—or if a copy
 * effect is applied, copied—traits of that Game Object. In the case of a Token,
 * they are the traits the token had when it was Created."
 * The official example enumerates: Name, Supertype, Type, Tags, Cost, Domain,
 * Rules Text, Effect Text, **Might, Might Bonus**, Flavor Text, Art.
 *
 * Mapping onto this engine's `CardInstance`:
 *
 *   Tags        -> `CardInstance.tags` (479.1.b.1). Written by apply, restored by
 *                  expiry, and read by the one tag primitive (`cardTagsOf`), so a
 *                  copy is a valid target for "a unit with the named tag" (The List).
 *   Name / Super Type / Rules Text / Effect Text / Flavor / Art
 *       -> not stored on `CardInstance`; preserved on the copy record so a
 *          future type extension has the snapshot, and exposed through
 *          `copiedTraitsOf()`.
 *   Type        -> `cardType`
 *   Cost        -> `energy` (Energy cost). The Power component of the cost is
 *                  NOT represented on `CardInstance` (see BLOCKED below).
 *   Domain      -> `domains`
 *   Rules Text  -> `keywords` and the executable definition in `copiedRulesEntityId`.
 *   Might       -> `might` (the BASE value; see the next block)
 *
 * MIGHT IS COPYABLE; LAYER-MODIFIED VALUES ARE NOT
 * ------------------------------------------------
 * R67 correction: the previous lock (2026-07-16, 477.1.b.1.a) listed only
 * Name/Super Type/Type/Tags/Cost/Domain/Rules Text and this module therefore
 * excluded Might. The CURRENT official rules (479.1.b.1) list Might and Might
 * Bonus explicitly, and 479.1.b even ships a Mirror Image example. So `might`
 * is now part of the default set — a Reflection token copying a 3-Might unit
 * becomes a 3-Might unit.
 *
 * What is copied is the source's PRINTED-or-copied value (`CardInstance.might`),
 * never its current effective value: 479.1.c separates copyable traits from the
 * actual traits, "which may be modified by subsequent applied Layer effects".
 * Buffs / gear bonuses live in `modifiers`, so they are NOT carried over.
 *
 * `power` (a unit's printed [P]) stays opt-in: the 479.1.b.1 example does not
 * name it, and no printing in the 947-entity pool carries a power stat, so
 * copying it by default would be an unobservable behaviour change.
 * "Might Bonus" has no `CardInstance` field for Units (it exists only on
 * `GearDefinition`), so a Unit's bonus is expressed as a modifier and is
 * covered by the previous paragraph.
 *
 * WHAT IS NEVER COPIED (instance state, not traits)
 * ------------------------------------------------
 * ownerId, controllerId, zone, battlefieldIndex, attachedToInstanceId,
 * exhausted, damage, tapped (not modelled separately), modifiers/buffs,
 * hidden, empowered, stunned. These belong to the Game Object, not to its
 * copyable traits (479.1.b.1; the copy replaces traits, not identity).
 *
 * DURATION / SOURCE DEPARTURE
 * ---------------------------
 * A copy effect SNAPSHOTS the source's current copyable traits when applied
 * (479.1.b.1: a copy of a copy copies the updated traits). The snapshot is
 * self-contained, so by default the copy survives the source leaving the board
 * — unless the effect's duration makes it source-dependent:
 *
 *   "permanent"          never expires on its own
 *   "untilEndOfTurn"     expires in the Ending Phase (317.2.c)
 *   "whileOnBoard"       ends when the TARGET leaves the Board (124.1/124.2)
 *   "whileSourceOnBoard" ends when the SOURCE leaves the Board
 *   "whileAttached"      ends when the source Gear is no longer attached to
 *                        the target ("for as long as this is attached")
 *
 * Every duration ends when the target leaves the Board: copied traits are not
 * carried into a Non-Board zone.
 *
 * Copy P0 (lifecycle plumbing — closed)
 * -------------------------------------
 *  1. CLOSED: `types.ts::GameState.copyEffects?` is now a first-class field.
 *     This module still owns the record shape and the empty-key deletion
 *     convention, so a game that never copied serializes exactly as before.
 *  2. `CardInstance` has no name / rulesText / power-cost fields,
 *     so those traits are snapshot-only and cannot be read by the engine.
 *     Tags are NOT in that list: they are a copyable characteristic (see
 *     `CopyableCharacteristic`) written onto `CardInstance.tags`.
 *  3. `effects.ts::applyCopiedCharacteristics` (the ChainItem `copiedCost`
 *     seam) still throws `UnsupportedRule` on purpose: wiring it is a
 *     semantic change (Chain-scope copied cost), NOT lifecycle plumbing.
 *     P0 does not fake it.
 *  4. CLOSED: `turn.ts` calls `expireCopyEffectsAtEndOfTurn` in the Ending
 *     Phase (317.2.c) and `effects.ts::moveCardToZone` calls
 *     `removeCopyEffectsForTarget` on a Board exit (124.1/124.2).
 *  5. CLOSED: `index.ts` re-exports this module.
 */
import type { CardInstance, GameState } from "./types.js";
import { copyableTagsOf } from "./card-tags.js";
import { copyableKeywords } from "./copyable-keywords.js";
// 206/WP-C2: the Cost trait is copied through the SAME unified lookup the rest
// of the engine reads ("printed or copied cost"). carddefs.ts does not import
// this module, so the dependency is acyclic.
import { costOfObject, getCardDefinition, type CostSpec } from "./carddefs.js";
import { canonicalCardName } from "./cost-modification.js";
// `isTokenEntity` is a pure table lookup; tokens.ts does not import this module,
// so the dependency stays acyclic.
import { isTokenEntity } from "./tokens.js";
import { legendZoneCardsOf } from "./legend-zone.js";
// Copy P0 — effects.ts reaches back through this hook (types-only module) so
// the Board-exit cleanup does not close the runtime cycle
// effects.ts → copy.ts → tokens.ts → effects.ts.
import { registerCopyBoardExitHook, registerCopyDetachHook } from "./copy-exit-hook.js";

// ─── Public types ────────────────────────────────────────────

/**
 * One copyable characteristic in the engine's representation.
 *
 * `cardType`, `domains`, `energy`, `keywords` and `might` are the default set
 * (current rule 479.1.b.1; Might was added to the official list in the
 * 2026-10-09 revision). `power` stays opt-in — the official example does not
 * name it and no pool printing carries a power stat.
 */
export type CopyableCharacteristic =
  | "name"
  | "cardType"
  | "supertype"
  | "tags"
  | "domains"
  | "energy"
  | "keywords"
  | "rulesText"
  | "effectText"
  | "might"
  | "power";

/**
 * Rule 479.1.b.1's copyable traits, as far as `CardInstance` can represent them.
 *
 * `might` is included: the 2026-10-09 rules list "Might, Might Bonus" among the
 * copyable traits (the 2026-07-16 lock did not, which is why R25/R65 excluded
 * it). `power` remains opt-in — see the module header.
 */
export const DEFAULT_COPY_CHARACTERISTICS: readonly CopyableCharacteristic[] =
  Object.freeze(["name", "cardType", "supertype", "tags", "domains", "energy", "keywords", "rulesText", "might"]);

/** How long a copy effect lasts. */
export type CopyDuration =
  | "permanent"
  | "untilEndOfTurn"
  | "whileOnBoard"
  | "whileSourceOnBoard"
  | "whileAttached";

/** The duration conditions that are independent of the source's presence. */
const SOURCE_INDEPENDENT_DURATIONS: readonly CopyDuration[] = Object.freeze([
  "permanent",
  "untilEndOfTurn",
  "whileOnBoard",
]);

/**
 * Snapshot of a Game Object's copyable traits.
 *
 * The metadata fields name/rulesText are not on `CardInstance`; they
 * are carried for completeness and future readers. `tags` is the exception: it
 * is a copyable characteristic written onto `CardInstance.tags` (479.1.b.1). Cost is
 * the printed Energy cost (`energy`); the Power component is metadata only
 * (`powerCost`) because `CardInstance` has no Power-cost field.
 */
export interface CopyTraits {
  rulesEntityId?: string;
  name?: string;
  superType?: string;
  cardType: string;
  /** Printed-or-copied Tags (479.1.b.1); written onto `CardInstance.tags`. */
  tags?: string[];
  energy: number | null;
  powerCost?: { amount: number; domain: string };
  /**
   * 206/WP-C2 — the FULL Cost trait (Energy + Power) read through
   * `costOfObject()`, so a copy's cost predicate sees the source's
   * printed-or-copied cost. Written onto the target's `costSnapshot` together
   * with the `energy` characteristic (this engine represents "Cost" as the
   * `energy` characteristic; `energy` above stays the Energy component alone).
   */
  cost?: CostSpec;
  domains: string[];
  keywords: string[];
  rulesText?: string;
  /** Base (printed-or-copied) Might; copied by default since R67 (479.1.b.1). */
  might?: number | null;
  /** Snapshot only unless `"power"` is explicitly copied. */
  power?: number | null;
  ambushScope?: "units" | "enemyUnits";
}

/**
 * Where the copied characteristics come from.
 *
 * - `instanceId`: read the CURRENT traits of a live Game Object. If that object
 *   is itself a copy, its already-updated traits are used (479.1.b.1).
 * - `traits`: an explicit snapshot for a source that is not a live instance
 *   (a card on the Chain, a printed card definition, a synthetic fixture).
 *   A partial snapshot is completed with safe defaults; `cardType` is
 *   required.
 * - Both may be supplied: the explicit traits override the instance's base
 *   fields (`cardType`, `energy`, `domains`, `keywords`, `might`, `power`,
 *   `cost`) and the metadata fields (`name`, `superType`, `tags`,
 *   `rulesText`); any field the explicit traits omit falls back to the
 *   instance. The instance still supplies the duration owner (`instanceId`),
 *   which is what lets a `whileAttached` copy take its traits from a
 *   different unit than the Gear that owns it (see `applyAttachedGearCopy`).
 */
export interface CopySource {
  attachmentBearerId?: string;
  instanceId?: string;
  entityId?: string;
  traits?: Partial<CopyTraits>;
}

/** Declarative copy effect (source + duration + trait subset). */
export interface CopySpec {
  readonly source: CopySource;
  readonly duration: CopyDuration;
  /**
   * 479.1.b: an effect may copy only specified traits. Defaults to
   * `DEFAULT_COPY_CHARACTERISTICS`.
   */
  readonly characteristics?: readonly CopyableCharacteristic[];
}

/** The target's own (pre-copy) traits, kept so expiry can restore them. */
export interface TargetTraitSnapshot {
  name?: string;
  supertype?: string;
  copiedRulesEntityId?: string;
  copiedEffectTextEntityId?: string;
  copiedTags?: true;
  cardType: string;
  /** The target's own Tags before the copy; absent = it had none (restored by deleting the key). */
  tags?: string[];
  domains: string[];
  energy: number | null;
  /** 206/WP-C2: the target's own cost snapshot before the copy (may be absent). */
  cost?: CostSpec;
  keywords: string[];
  might: number | null;
  power: number | null;
  ambushScope?: "units" | "enemyUnits";
}

/** One active copy effect. SEMANTIC: it is part of the state snapshot. */
export interface CopyEffectRecord {
  /** Deterministic id (`copy-<n>`), unique among active records. */
  copyId: string;
  targetInstanceId: string;
  sourceInstanceId?: string;
  sourceEntityId?: string;
  duration: CopyDuration;
  attachmentBearerId?: string;
  characteristics: CopyableCharacteristic[];
  /** Snapshot taken at application time (479.1.b.1). */
  traits: CopyTraits;
  /** The target's trait values before this copy was applied. */
  original: TargetTraitSnapshot;
  /** `GameState.turnCount` at application (audit / deterministic replay). */
  appliedTurnCount: number;
}

/**
 * Explicit failure type for copy misuse. A copy that cannot be applied must
 * FAIL LOUDLY and must not leave a half-applied overlay.
 */
export class CopyRuleError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`CopyRuleError [${code}]: ${message}`);
    this.name = "CopyRuleError";
    this.code = code;
  }
}

// ─── State access ────────────────────────────────────────────

/**
 * Copy P0 — the records live on the first-class `GameState.copyEffects` field
 * (`types.ts`), declared as a TYPE-ONLY import there, so this module remains
 * the single owner of the record shape and the runtime graph stays acyclic.
 * Like the other optional semantic buffers (`triggerQueue`, `movedEvents`) the
 * key is DELETED when no copy is active, so a game that never copied anything
 * serializes and hashes byte-identically to before.
 */
function recordsOf(state: GameState): CopyEffectRecord[] | undefined {
  return state.copyEffects;
}

/** Active copy effects in application order (never exposed for mutation). */
export function getCopyEffects(state: GameState): readonly CopyEffectRecord[] {
  return recordsOf(state) ?? [];
}

/** The active copy effect on one instance, if any. */
export function getCopyEffect(
  state: GameState,
  instanceId: string,
): CopyEffectRecord | undefined {
  return getCopyEffects(state).find((r) => r.targetInstanceId === instanceId);
}

/**
 * The copied traits currently in force on an instance, or undefined when the
 * instance is not copied. This is the reader a future effect uses for Name /
 * Tags / Rules Text (fields `CardInstance` cannot store).
 */
export function copiedTraitsOf(
  state: GameState,
  instanceId: string,
): CopyTraits | undefined {
  return getCopyEffect(state, instanceId)?.traits;
}

// ─── Trait snapshot / comparison helpers ─────────────────────

function printedCardName(entityId: string): string {
  return canonicalCardName(getCardDefinition(entityId)?.name ?? entityId);
}

export function boardCardName(instance: CardInstance, state?: GameState): string {
  const record = state && getCopyEffect(state, instance.instanceId);
  let entityId = instance.entityId;
  if (record && (record.characteristics.includes("name") || (record.original.name === undefined &&
    DEFAULT_COPY_CHARACTERISTICS.every(trait => trait === "name" || record.characteristics.includes(trait))))) {
    if (record.traits.name !== undefined) return record.traits.name;
    entityId = record.traits.rulesEntityId || record.sourceEntityId || entityId;
  }
  return printedCardName(entityId);
}

/** Read the copyable traits of a live instance (current values, incl. copies). */
export function copyTraitsOf(instance: CardInstance, state?: GameState): CopyTraits {
  const traits: CopyTraits = {
    name: boardCardName(instance, state),
    ...(instance.supertype && { superType: instance.supertype }),
    rulesEntityId: instance.copiedRulesEntityId ?? instance.entityId,
    cardType: instance.cardType,
    energy: instance.energy,
    domains: [...instance.domains],
    keywords: [...copyableKeywords(instance, state)],
    might: instance.might,
    power: instance.power,
  };
  if (instance.costSnapshot !== undefined) {
    // A copied token already carries its source's cost; a copy of a copy must
    // read the copied cost (479.1.b.1), which the snapshot holds.
    traits.cost = snapshotCost(instance.costSnapshot);
  }
  // 479.1.b.1: Tags are copyable. Written only when present so an untagged
  // source keeps the record shape it had before Tags were copyable.
  const tags = copyableTagsOf(instance);
  if (tags.length) traits.tags = [...tags];
  if (instance.ambushScope !== undefined) traits.ambushScope = instance.ambushScope;
  return traits;
}

/** Validate + clone an instance cost snapshot without importing a second copy of the validator. */
function snapshotCost(value: unknown): CostSpec {
  const cost = value as Partial<CostSpec>;
  if (
    cost === null ||
    typeof cost !== "object" ||
    typeof cost.energy !== "number" ||
    typeof cost.powerAmount !== "number" ||
    typeof cost.powerDomain !== "string"
  ) {
    throw new CopyRuleError(
      "invalid-cost-snapshot",
      "the instance carries a malformed cost snapshot; refusing to copy it",
    );
  }
  const cloned: CostSpec = {
    energy: cost.energy,
    powerAmount: cost.powerAmount,
    powerDomain: cost.powerDomain,
  };
  if (Array.isArray(cost.powerDomains)) cloned.powerDomains = [...cost.powerDomains];
  return cloned;
}

/**
 * Normalize an explicit/partial trait snapshot.
 *
 * `cardType` is required because it is the anchor of the copyable Type trait;
 * every other field has a conservative default. A missing value is never
 * invented from the target — that would silently copy the wrong object.
 */
function normalizeTraits(
  partial: Partial<CopyTraits>,
  base?: CardInstance,
): CopyTraits {
  const cardType = partial.cardType ?? base?.cardType;
  if (typeof cardType !== "string" || cardType.length === 0) {
    throw new CopyRuleError(
      "source-traits-missing",
      "a copy source without a live instance must supply traits.cardType",
    );
  }
  const normalized: CopyTraits = {
    cardType,
    energy: partial.energy !== undefined ? partial.energy : (base?.energy ?? null),
    domains: [...(partial.domains ?? base?.domains ?? [])],
    keywords: [...(partial.keywords ?? base?.keywords ?? [])],
    might: partial.might !== undefined ? partial.might : (base?.might ?? null),
    power: partial.power !== undefined ? partial.power : (base?.power ?? null),
  };
  if (partial.name !== undefined) normalized.name = partial.name;
  const supertype = "superType" in partial ? partial.superType : base?.supertype;
  if (supertype !== undefined) normalized.superType = supertype;
  const tags = partial.tags ?? (base && copyableTagsOf(base));
  if (tags !== undefined && tags.length > 0) normalized.tags = [...tags];
  if (partial.rulesText !== undefined) normalized.rulesText = partial.rulesText;
  const rules = partial.rulesEntityId ?? base?.copiedRulesEntityId ?? base?.entityId;
  if (rules !== undefined) normalized.rulesEntityId = rules;
  if (partial.powerCost !== undefined) normalized.powerCost = { ...partial.powerCost };
  if (partial.cost !== undefined) normalized.cost = snapshotCost(partial.cost);
  const ambushScope = partial.ambushScope ?? base?.ambushScope;
  if (ambushScope !== undefined) normalized.ambushScope = ambushScope;
  return normalized;
}

function targetSnapshotOf(instance: CardInstance): TargetTraitSnapshot {
  const snapshot: TargetTraitSnapshot = {
    name: printedCardName(instance.entityId),
    ...(instance.supertype && { supertype: instance.supertype }),
    ...(instance.copiedTags && { copiedTags: true }),
    ...(instance.copiedEffectTextEntityId !== undefined && { copiedEffectTextEntityId: instance.copiedEffectTextEntityId }),
    ...(instance.copiedRulesEntityId !== undefined && { copiedRulesEntityId: instance.copiedRulesEntityId }),
    cardType: instance.cardType,
    domains: [...instance.domains],
    energy: instance.energy,
    keywords: [...(instance.keywords ?? [])],
    might: instance.might,
    power: instance.power,
  };
  if (instance.ambushScope !== undefined) snapshot.ambushScope = instance.ambushScope;
  // 479.1.b.1: keep the target's own Tags so expiry restores them exactly.
  if (instance.tags !== undefined) snapshot.tags = [...instance.tags];
  // 206/WP-C2: keep the target's own cost so expiry restores it.
  if (instance.costSnapshot !== undefined) snapshot.cost = snapshotCost(instance.costSnapshot);
  return snapshot;
}

// ─── Instance lookup ─────────────────────────────────────────

interface LocatedInstance {
  instance: CardInstance;
  onBoard: boolean;
}

function collectInstances(state: GameState, into: Map<string, LocatedInstance>): void {
  const add = (card: CardInstance, onBoard: boolean): void => {
    if (!into.has(card.instanceId)) into.set(card.instanceId, { instance: card, onBoard });
  };
  for (const player of state.players) {
    for (const card of player.base) add(card, true);
    for (const card of player.hand) add(card, false);
    for (const card of player.mainDeck) add(card, false);
    for (const card of player.runeDeck) add(card, false);
    for (const card of player.trash) add(card, false);
    for (const card of player.banishment) add(card, false);
    for (const card of player.runeBoard) add(card, false);
    // 174.2.b / 107.4.d.1: the Champion Legend and any Created legend.
    for (const legend of legendZoneCardsOf(player)) add(legend, false);
    if (player.championZone) add(player.championZone, false);
  }
  for (const battlefield of state.battlefields) {
    for (const unit of battlefield.units) add(unit, true);
  }
  for (const item of state.chain) {
    if (item.card) add(item.card, false);
  }
}

function locate(state: GameState, instanceId: string): LocatedInstance | undefined {
  const all = new Map<string, LocatedInstance>();
  collectInstances(state, all);
  return all.get(instanceId);
}

// ─── Apply ───────────────────────────────────────────────────

/**
 * Apply a copy effect to a board permanent (rule 479.1.b, layer 1).
 *
 * The source's copyable traits are snapshot at call time; the selected
 * characteristics are written onto the target immediately, so every existing
 * reader (`effectiveMight` keyword readers, cost readers, domain readers) sees
 * the copy without touching those files.
 *
 * Repeat application on the same target REPLACES the earlier copy (479.1.b.1:
 * the object's copyable traits become the new traits; copies do not stack).
 * The first original snapshot is preserved, so one expiry restores the target
 * to its own traits.
 *
 * @returns the active `CopyEffectRecord`.
 * @throws CopyRuleError when the target is not a board permanent, the source
 *         cannot be resolved, or a source-dependent duration has no live
 *         source. No copy overlay is written before every check passes (effects
 *         whose duration has already ended may be pruned first).
 */
export function applyCopyCharacteristics(
  state: GameState,
  target: CardInstance,
  source: CopySource,
  duration: CopyDuration,
  characteristicsOverride?: readonly CopyableCharacteristic[],
): CopyEffectRecord {
  // Expire effects whose duration already ended before reading traits, so a
  // stale copy on the source cannot be snapshotted into the new copy.
  pruneCopyEffects(state);

  // 479.1.b applies to Game Objects on the Board; a copy of a card in a
  // Non-Board zone is not a permanents-layer operation in this model.
  const locatedTarget = locate(state, target.instanceId);
  if (locatedTarget === undefined) {
    throw new CopyRuleError(
      "target-missing",
      `target ${target.instanceId} is not present in this state`,
    );
  }
  if (locatedTarget.instance !== target) {
    throw new CopyRuleError(
      "target-mismatch",
      `target object is not the instance with id ${target.instanceId} in this state`,
    );
  }
  if (!locatedTarget.onBoard) {
    throw new CopyRuleError(
      "target-not-on-board",
      `target ${target.instanceId} is not a board permanent (zone "${target.zone}")`,
    );
  }

  // Resolve the source BEFORE mutating anything (atomic failure).
  const sourceInstance =
    source.instanceId !== undefined ? locate(state, source.instanceId) : undefined;
  if (source.instanceId !== undefined && sourceInstance === undefined) {
    throw new CopyRuleError(
      "source-missing",
      `copy source ${source.instanceId} is not present in this state`,
    );
  }
  if (source.instanceId === undefined && source.traits === undefined) {
    throw new CopyRuleError(
      "source-traits-missing",
      "a copy source must name an instanceId or supply explicit traits",
    );
  }
  if (
    sourceInstance === undefined &&
    !SOURCE_INDEPENDENT_DURATIONS.includes(duration)
  ) {
    throw new CopyRuleError(
      "source-unverifiable",
      `duration "${duration}" requires a live source instance; an explicit trait snapshot cannot be watched`,
    );
  }

  const characteristics = normalizeCharacteristics(characteristicsOverride);
  const traits = normalizeTraits({
    ...(sourceInstance && characteristics.includes("name") && { name: boardCardName(sourceInstance.instance, state) }),
    ...(sourceInstance && { keywords: [...copyableKeywords(sourceInstance.instance, state)] }),
    ...source.traits,
  }, sourceInstance?.instance);
  // 206/WP-C2 — the Cost trait comes from the unified "printed or copied cost"
  // lookup, so a copy of a copy reads the copied cost (479.1.b.1) and a copied
  // token reads its own printed cost. Only a live source can be looked up; an
  // explicit trait snapshot must supply `cost` itself (never guessed).
  if (traits.cost === undefined && sourceInstance !== undefined) {
    let sourceCost: CostSpec | undefined;
    try {
      sourceCost = costOfObject(state, {
        kind: isTokenEntity(sourceInstance.instance.entityId) ? "token" : "boardCard",
        instanceId: sourceInstance.instance.instanceId,
      });
    } catch (cause) {
      // A malformed snapshot on the SOURCE is a copy failure, so it must leave
      // through this module's own explicit error type rather than a bare Error
      // from the shared cost reader (206 / 479.1.b.1).
      throw new CopyRuleError(
        "invalid-cost-snapshot",
        `the copy source's cost snapshot is malformed: ${(cause as Error).message}`,
      );
    }
    if (sourceCost !== undefined) traits.cost = snapshotCost(sourceCost);
  }

  const records = ensureRecords(state);
  const existingIndex = records.findIndex((r) => r.targetInstanceId === target.instanceId);
  const existing = existingIndex >= 0 ? records[existingIndex] : undefined;

  // 479.1.b.1: the new copy replaces the old copy's copyable traits. Keep the
  // FIRST original so a single expiry returns the object to its own traits, and
  // restore it first so a narrowed trait subset cannot inherit the old copy's
  // traits (a copy effect replaces; it never merges two copy overlays).
  const original = existing?.original ?? targetSnapshotOf(target);
  if (existingIndex >= 0) records.splice(existingIndex, 1);
  if (existing !== undefined) restoreTraits(target, existing.original, ALL_RESTORABLE);

  // Capture before writing; used by prune/expiry.
  const record: CopyEffectRecord = {
    copyId: nextCopyId(records),
    targetInstanceId: target.instanceId,
    duration,
    characteristics: [...characteristics],
    traits: cloneTraits(traits),
    original: original.name === undefined ? { ...original, name: printedCardName(target.entityId) } : original,
    appliedTurnCount: state.turnCount,
    ...(duration === "whileAttached" && source.attachmentBearerId !== undefined && { attachmentBearerId: source.attachmentBearerId }),
    ...(source.instanceId !== undefined ? { sourceInstanceId: source.instanceId } : {}),
    ...(source.entityId !== undefined ? { sourceEntityId: source.entityId } : {}),
  };

  applyTraits(target, traits, characteristics);
  records.push(record);
  return record;
}

/** Convenience wrapper for a declarative `CopySpec`. */
export function applyCopySpec(
  state: GameState,
  target: CardInstance,
  spec: CopySpec,
): CopyEffectRecord {
  return applyCopyCharacteristics(
    state,
    target,
    spec.source,
    spec.duration,
    spec.characteristics,
  );
}

// ─── Apply / restore helpers ─────────────────────────────────

const ALL_RESTORABLE: readonly CopyableCharacteristic[] = Object.freeze([
  "name",
  "cardType",
  "supertype",
  "tags",
  "domains",
  "energy",
  "keywords",
  "rulesText",
  "effectText",
  "might",
  "power",
]);

function normalizeCharacteristics(
  characteristics: readonly CopyableCharacteristic[] | undefined,
): CopyableCharacteristic[] {
  if (characteristics === undefined) return [...DEFAULT_COPY_CHARACTERISTICS];
  const seen = new Set<CopyableCharacteristic>();
  for (const characteristic of characteristics) {
    if (!ALL_RESTORABLE.includes(characteristic)) {
      throw new CopyRuleError(
        "unknown-characteristic",
        `"${String(characteristic)}" is not a copyable characteristic`,
      );
    }
    seen.add(characteristic);
  }
  // Preserve the canonical order regardless of caller order: deterministic.
  return ALL_RESTORABLE.filter((c) => seen.has(c));
}

function applyTraits(
  target: CardInstance,
  traits: CopyTraits,
  characteristics: readonly CopyableCharacteristic[],
): void {
  for (const characteristic of characteristics) {
    switch (characteristic) {
      case "cardType":
        target.cardType = traits.cardType;
        break;
      case "supertype":
        if (traits.superType === undefined) delete target.supertype;
        else target.supertype = traits.superType;
        break;
      case "tags":
        target.copiedTags = true;
        // 479.1.b.1: the copy replaces the target's Tags (copies do not stack).
        if (traits.tags !== undefined && traits.tags.length > 0) {
          target.tags = [...traits.tags];
        } else {
          delete target.tags;
        }
        break;
      case "domains":
        target.domains = [...traits.domains];
        break;
      case "energy":
        target.energy = traits.energy;
        // 206/WP-C2: "Cost" is the Energy characteristic in this engine's
        // copyable set, so writing it also writes the full cost (Energy +
        // Power) snapshot that costOfObject()/Defy read.
        if (traits.cost !== undefined) {
          target.costSnapshot = {
            ...traits.cost,
            ...(traits.cost.powerDomains
              ? { powerDomains: [...traits.cost.powerDomains] }
              : {}),
          };
        }
        break;
      case "keywords":
        target.keywords = [...traits.keywords];
        // 479.1.b: Rules Text includes the [Ambush] scope qualifier.
        if (traits.ambushScope !== undefined) {
          target.ambushScope = traits.ambushScope;
        } else {
          delete target.ambushScope;
        }
        break;
      case "effectText":
        target.copiedEffectTextEntityId = traits.rulesEntityId;
        break;
      case "rulesText":
        target.copiedRulesEntityId = traits.rulesEntityId ?? "";
        break;
      case "might":
        target.might = traits.might ?? null;
        break;
      case "power":
        target.power = traits.power ?? null;
        break;
    }
  }
}

function restoreTraits(
  target: CardInstance,
  original: TargetTraitSnapshot,
  characteristics: readonly CopyableCharacteristic[],
): void {
  for (const characteristic of characteristics) {
    switch (characteristic) {
      case "cardType":
        target.cardType = original.cardType;
        break;
      case "supertype":
        if (original.supertype === undefined) delete target.supertype;
        else target.supertype = original.supertype;
        break;
      case "tags":
        if (original.copiedTags) target.copiedTags = true;
        else delete target.copiedTags;
        if (original.tags !== undefined) {
          target.tags = [...original.tags];
        } else {
          delete target.tags;
        }
        break;
      case "domains":
        target.domains = [...original.domains];
        break;
      case "energy":
        target.energy = original.energy;
        // 206/WP-C2: expiry returns the object to its OWN cost. An absent
        // original snapshot means the object had none (a card reads its
        // registered definition; a token reads 0) — omit the key so the
        // serialized shape is exactly what it was before the copy.
        if (original.cost !== undefined) {
          target.costSnapshot = {
            ...original.cost,
            ...(original.cost.powerDomains
              ? { powerDomains: [...original.cost.powerDomains] }
              : {}),
          };
        } else {
          delete target.costSnapshot;
        }
        break;
      case "keywords":
        target.keywords = [...original.keywords];
        if (original.ambushScope !== undefined) {
          target.ambushScope = original.ambushScope;
        } else {
          delete target.ambushScope;
        }
        break;
      case "effectText":
        if (original.copiedEffectTextEntityId !== undefined) target.copiedEffectTextEntityId = original.copiedEffectTextEntityId;
        else delete target.copiedEffectTextEntityId;
        break;
      case "rulesText":
        if (original.copiedRulesEntityId !== undefined) target.copiedRulesEntityId = original.copiedRulesEntityId;
        else delete target.copiedRulesEntityId;
        break;
      case "might":
        target.might = original.might;
        break;
      case "power":
        target.power = original.power;
        break;
    }
  }
}

function cloneTraits(traits: CopyTraits): CopyTraits {
  const clone: CopyTraits = {
    cardType: traits.cardType,
    energy: traits.energy,
    domains: [...traits.domains],
    keywords: [...traits.keywords],
    might: traits.might,
    power: traits.power,
  };
  if (traits.name !== undefined) clone.name = traits.name;
  if (traits.superType !== undefined) clone.superType = traits.superType;
  if (traits.tags !== undefined) clone.tags = [...traits.tags];
  if (traits.rulesText !== undefined) clone.rulesText = traits.rulesText;
  if (traits.rulesEntityId !== undefined) clone.rulesEntityId = traits.rulesEntityId;
  if (traits.powerCost !== undefined) clone.powerCost = { ...traits.powerCost };
  if (traits.cost !== undefined) {
    clone.cost = {
      ...traits.cost,
      ...(traits.cost.powerDomains ? { powerDomains: [...traits.cost.powerDomains] } : {}),
    };
  }
  if (traits.ambushScope !== undefined) clone.ambushScope = traits.ambushScope;
  return clone;
}

// ─── Expiry / pruning ────────────────────────────────────────

/**
 * Remove every `"untilEndOfTurn"` copy (rule 317.2.c). Call from the Ending
 * Phase — turn.ts is out of scope in this stream, so the entry point is public
 * and tested directly.
 *
 * @returns the removed copyIds, in deterministic application order.
 */
export function expireCopyEffectsAtEndOfTurn(state: GameState): string[] {
  const records = recordsOf(state);
  if (records === undefined) return [];
  const removed: string[] = [];
  const kept: CopyEffectRecord[] = [];
  for (const record of records) {
    if (record.duration === "untilEndOfTurn") {
      restoreRecord(state, record);
      removed.push(record.copyId);
    } else {
      kept.push(record);
    }
  }
  writeRecords(state, kept);
  return removed;
}

/**
 * Remove copy effects whose duration condition no longer holds:
 *  - the target is no longer a board permanent (all durations, 124.1/124.2);
 *  - `"whileSourceOnBoard"` and the source is gone or left the Board;
 *  - `"whileAttached"` and the source Gear no longer attaches to the target.
 *
 * Idempotent. Returns the removed copyIds. Call this from the Board-exit seam
 * (effects.ts::moveCardToZone) once integration is authorised.
 */
export function pruneCopyEffects(state: GameState): string[] {
  const records = recordsOf(state);
  if (records === undefined) return [];
  const removed: string[] = [];
  const kept: CopyEffectRecord[] = [];
  for (const record of records) {
    if (copyConditionHolds(state, record)) {
      kept.push(record);
    } else {
      restoreRecord(state, record);
      removed.push(record.copyId);
    }
  }
  if (removed.length > 0) writeRecords(state, kept);
  return removed;
}

/**
 * Remove every copy effect on one target. Intended for a Board-exit hook; also
 * useful when an effect explicitly ends early.
 */
export function removeCopyEffectsForTarget(
  state: GameState,
  targetInstanceId: string,
): string[] {
  const records = recordsOf(state);
  if (records === undefined) return [];
  const removed: string[] = [];
  const kept: CopyEffectRecord[] = [];
  for (const record of records) {
    if (record.targetInstanceId === targetInstanceId) {
      restoreRecord(state, record);
      removed.push(record.copyId);
    } else {
      kept.push(record);
    }
  }
  writeRecords(state, kept);
  return removed;
}

/** Remove one copy effect by id (explicit early end). */
export function expireCopyEffect(state: GameState, copyId: string): boolean {
  const records = recordsOf(state);
  if (records === undefined) return false;
  const index = records.findIndex((r) => r.copyId === copyId);
  if (index < 0) return false;
  const record = records[index];
  if (record === undefined) return false;
  restoreRecord(state, record);
  const kept = records.filter((r) => r.copyId !== copyId);
  writeRecords(state, kept);
  return true;
}

function copyConditionHolds(state: GameState, record: CopyEffectRecord): boolean {
  const target = locate(state, record.targetInstanceId);
  if (target === undefined) return false;
  if (!target.onBoard) return false;

  if (record.duration === "whileSourceOnBoard") {
    if (record.sourceInstanceId === undefined) return false;
    const source = locate(state, record.sourceInstanceId);
    return source !== undefined && source.onBoard;
  }
  if (record.duration === "whileAttached") {
    if (record.sourceInstanceId === undefined) return false;
    const source = locate(state, record.sourceInstanceId);
    if (source === undefined) return false;
    return source.onBoard && source.instance.attachedToInstanceId === (record.attachmentBearerId ?? record.targetInstanceId);
  }
  return true;
}

function restoreRecord(state: GameState, record: CopyEffectRecord): void {
  const target = locate(state, record.targetInstanceId)?.instance;
  // Restore only the fields this copy actually wrote; unrelated fields may have
  // been changed by other effects while the copy was active.
  if (target !== undefined) {
    restoreTraits(target, record.original, record.characteristics);
  }
}

// ─── Record storage ─────────────────────────────────────────

function ensureRecords(state: GameState): CopyEffectRecord[] {
  if (state.copyEffects === undefined) state.copyEffects = [];
  return state.copyEffects;
}

/**
 * Write records back, deleting the key entirely when empty. This mirrors the
 * repo convention for optional semantic fields (`triggerQueue`, `movedEvents`):
 * a state that never copied anything serializes byte-identically to before.
 */
function writeRecords(state: GameState, records: CopyEffectRecord[]): void {
  if (records.length === 0) {
    delete state.copyEffects;
  } else {
    state.copyEffects = records;
  }
}

const COPY_ID_PATTERN = /^copy-(\d+)$/;

function nextCopyId(records: readonly CopyEffectRecord[]): string {
  let highest = 0;
  for (const record of records) {
    const match = COPY_ID_PATTERN.exec(record.copyId);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return `copy-${highest + 1}`;
}

// ─── Introspection for tests / callers ──────────────────────

/** True when the instance currently carries a copy effect. */
export function isCopied(state: GameState, instanceId: string): boolean {
  return getCopyEffect(state, instanceId) !== undefined;
}

/**
 * The characteristics a copy record actually wrote onto its target. This is
 * the immutable record of what was copied (as opposed to the target's current
 * values, which other effects may have modified afterwards).
 */
export function copiedCharacteristicsOf(
  state: GameState,
  instanceId: string,
): CopyableCharacteristic[] | undefined {
  const record = getCopyEffect(state, instanceId);
  return record === undefined ? undefined : [...record.characteristics];
}

// ─── Board-exit hook registration (Copy P0) ─────────────────
//
// `effects.ts::moveCardToZone` cannot import this module directly without
// closing `effects.ts → copy.ts → tokens.ts → effects.ts`, so it dispatches
// through `copy-exit-hook.ts`, which this module populates at load time.
// Registering at load is sufficient: a record can only exist if this module
// was loaded, so the hook is never missing for a live copy effect.
registerCopyBoardExitHook((state, targetInstanceId) => {
  // Only an instance that actually carries a copy pays for a lookup; a game
  // with no copy effect keeps its exact previous behaviour (hash-neutral).
  if (getCopyEffect(state, targetInstanceId) !== undefined) {
    removeCopyEffectsForTarget(state, targetInstanceId);
  }
});

// ─── Gear-detach hook registration (Copy P1) ────────────────
//
// `gear.ts::detachCard` runs this on every detach, so a `whileAttached` copy
// ends the moment its Gear leaves the bearer (435.4 / 479.1.b), without waiting
// for the next prune. Cleanup is targeted at the detached Gear's own
// `whileAttached` records, so an unrelated copy is never touched. Hash-neutral
// when no copy record exists (returns before any write).
registerCopyDetachHook((state, gearInstanceId) => {
  removeAttachedCopyEffectsForGear(state, gearInstanceId);
});

/**
 * Targeted detach cleanup (435.4, 479.1.b): drop only the `whileAttached`
 * records owned by `gearInstanceId`. Unlike `pruneCopyEffects` it never
 * evaluates or removes any other record. Returns the removed copyIds.
 */
export function removeAttachedCopyEffectsForGear(
  state: GameState,
  gearInstanceId: string,
): string[] {
  const records = recordsOf(state);
  if (records === undefined) return [];
  const removed: string[] = [];
  const kept: CopyEffectRecord[] = [];
  for (const record of records) {
    if (record.duration === "whileAttached" && record.sourceInstanceId === gearInstanceId) {
      restoreRecord(state, record);
      removed.push(record.copyId);
    } else {
      kept.push(record);
    }
  }
  if (removed.length > 0) writeRecords(state, kept);
  return removed;
}

export function copyBearerRulesText(state: GameState, gear: CardInstance, bearer: CardInstance): void {
  applyCopyCharacteristics(state, gear, { instanceId: gear.instanceId, attachmentBearerId: bearer.instanceId, traits: copyTraitsOf(bearer, state) }, "whileAttached", ["effectText"]);
}

// ─── Attached-Gear copy (Shady Spectacles, ven-137-166) ─────

/**
 * "As this is attached to a unit, choose another friendly unit. The equipped
 * unit becomes a copy of that unit for as long as this is attached to it."
 *
 * The copy's TRAIT source is the chosen unit, but its DURATION owner is the
 * Gear: `whileAttached` ends when `record.sourceInstanceId` (the Gear) stops
 * attaching to the bearer. `applyCopyCharacteristics` uses one source for both
 * roles, so the Gear is passed as the live instance and the chosen unit's
 * traits are supplied explicitly. Explicit traits override the instance's base
 * fields (`normalizeTraits`), and `cost` is passed explicitly so it is never
 * read from the Gear.
 *
 * Precondition (checked by the caller): `chosen` is a Board Unit other than
 * the bearer. 479.1.b.1: the copyable traits of the chosen unit (copy-of-copy
 * reads the copied values) — never its layer-modified Might (479.1.c).
 */
export function applyAttachedGearCopy(
  state: GameState,
  bearer: CardInstance,
  gear: CardInstance,
  chosen: CardInstance,
): CopyEffectRecord {
  const cost = costOfObject(state, {
    kind: isTokenEntity(chosen.entityId) ? "token" : "boardCard",
    instanceId: chosen.instanceId,
  });
  return applyCopyCharacteristics(
    state,
    bearer,
    { instanceId: gear.instanceId, traits: { ...copyTraitsOf(chosen, state), superType: chosen.supertype, cost } },
    "whileAttached",
  );
}
