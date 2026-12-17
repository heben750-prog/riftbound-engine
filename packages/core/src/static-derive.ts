/**
 * Static (E) derivation + the single StaticSpec registry the engine reads.
 *
 * Leaf module: only TYPE imports from spec-v2 (erased) plus function-level use of
 * effects.ts / permanent-modifier.ts, so effects.ts (hasKeyword) and
 * permanent-modifier.ts (permanentMightBonus -> effectiveMight AND the layers.ts
 * copy path) can import it without changing module load order.
 *
 * Wiring points (derived live on every read; no GameState field, 652.2.c):
 *   Might   -> permanent-modifier.ts::permanentMightBonus
 *   Keyword -> effects.ts::hasKeyword
 * Aura-registry decision: permanent-modifier.ts's AURAS table and
 * registerContinuousKeywordGrant stay the sole path for hand-written cards. They
 * cannot express StaticSpec (no enemyUnits scope, no minControllerPoints, keyword
 * grant is self-only), so StaticSpec uses the same call sites through this
 * separate, explicitly-registered table — and registering one entity in BOTH is
 * refused (no double counting, no two live sources of truth).
 */
import { keywordStacks, parseKeyword } from "./keyword-characteristic.js";
import { rulesTextSources } from "./copyable-keywords.js";
import { isUnitInstance } from "./unit-type.js";
import { UnsupportedRule, hasContinuousKeywordGrantFor } from "./effects.js";
import { permanentMightAurasFor } from "./permanent-modifier.js";
import type { StaticCondition, StaticScope, StaticSpec } from "./spec-v2.js";
import type { GameState, CardInstance } from "./types.js";

// ─── Static derivation (E): modifyMight / grantKeyword from Board state ───

/** entityId → the StaticSpecs that card prints. Supplied by the caller; nothing is registered here. */
export type StaticSpecLookup = (entityId: string) => readonly StaticSpec[] | undefined;

function staticScopeCanonical(scope: StaticScope): "self" | "friendlyUnits" | "enemyUnits" | "allUnitsAtBattlefield" {
  if (scope === "allFriendlyUnits") return "friendlyUnits";
  if (scope === "allEnemyUnits") return "enemyUnits";
  return scope;
}

/** Live gate check against the SOURCE's controller (824.1.c style; never stored). */
function staticConditionHolds(state: GameState, source: CardInstance, condition: StaticCondition | undefined): boolean {
  if (condition === undefined) return true;
  const player = state.players[source.controllerId];
  if (!player) return false;
  switch (condition.kind) {
    case "minControllerXp": return (player.xp ?? 0) >= condition.amount;
    case "minControllerRunes": return (player.runeBoard?.length ?? 0) >= condition.amount;
    case "minControllerPoints": return (player.points ?? 0) >= condition.amount;
    default:
      throw new UnsupportedRule("core-20261009:317.2", `StaticCondition: kind "${String((condition as { kind: unknown }).kind)}" is not implemented`);
  }
}

/** Every Board card (Base row incl. Gear, then each Battlefield's units), in a fixed order. */
function boardCardsInOrder(state: GameState): CardInstance[] {
  const out: CardInstance[] = [];
  for (const player of state.players) for (const card of player.base) out.push(card);
  for (const bf of state.battlefields ?? []) for (const unit of bf.units) out.push(unit);
  return out;
}

/**
 * Does `spec`, printed by the Board permanent `source`, currently reach `target`?
 * Pure read of the live Board — nothing is stored, so the source leaving the Board,
 * changing control or its gate failing ends the effect on the very next read.
 * 811.1.c.1: face-down cards print no active text and are not Units.
 */
export function staticSpecApplies(state: GameState, source: CardInstance, spec: StaticSpec, target: CardInstance): boolean {
  if (source.hidden === true) return false;
  if (source.zone !== "base" && source.zone !== "battlefield") return false;
  if (!isUnitInstance(target) || target.hidden === true) return false;
  if (target.zone !== "base" && target.zone !== "battlefield") return false;
  if (!staticConditionHolds(state, source, spec.condition)) return false;
  switch (staticScopeCanonical(spec.scope)) {
    case "self":
      return source.instanceId === target.instanceId;
    case "friendlyUnits":
      return source.controllerId === target.controllerId;
    case "enemyUnits":
      return source.controllerId !== target.controllerId;
    case "allUnitsAtBattlefield":
      return (
        source.zone === "battlefield" &&
        target.zone === "battlefield" &&
        source.battlefieldIndex !== undefined &&
        source.battlefieldIndex === target.battlefieldIndex
      );
    default:
      throw new UnsupportedRule("core-20261009:317.2", `StaticSpec: scope "${String(spec.scope)}" is not implemented`);
  }
}

function* appliedStaticSpecs(
  state: GameState,
  target: CardInstance,
  lookup: StaticSpecLookup,
): Generator<{ spec: StaticSpec; source: CardInstance }> {
  for (const source of boardCardsInOrder(state)) {
    const specs = rulesTextSources(state, source).flatMap(id => lookup(id) ?? []);
    for (const spec of specs) {
      if (spec.kind === "restriction") {
        // Declared for shape only: refuse rather than silently ignore a restriction.
        throw new UnsupportedRule("core-20261009:317.2", `StaticSpec: kind "restriction" is not implemented`);
      }
      if (staticSpecApplies(state, source, spec, target)) yield { spec, source };
    }
  }
}

/**
 * Sum of every `modifyMight` static currently reaching `target` (479.4 arithmetic;
 * signed). NOT clamped — `effectiveMight` owns the single floor-at-0 (143.2.c).
 */
export function derivedStaticMightBonus(state: GameState, target: CardInstance, lookup: StaticSpecLookup): number {
  let total = 0;
  for (const { spec } of appliedStaticSpecs(state, target, lookup)) {
    if (spec.kind === "modifyMight") total += spec.amount ?? 0;
  }
  return total;
}

/**
 * Keywords every `grantKeyword` static currently grants `target` (479.3). Deduplicated
 * case-insensitively (815.2: instances of one passive keyword are redundant), first
 * spelling kept, in Board order — so the result is deterministic and idempotent.
 */
export function derivedStaticKeywords(state: GameState, target: CardInstance, lookup: StaticSpecLookup,
  onGrant?: (keyword: string, sourceInstanceId: string) => void): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const { spec, source } of appliedStaticSpecs(state, target, lookup)) {
    if (spec.kind !== "grantKeyword" || spec.keyword === undefined) continue;
    const key = spec.keyword.trim().toLowerCase();
    if (seen.has(key) && !keywordStacks(parseKeyword(key).keywordId)) continue;
    seen.add(key);
    out.push(spec.keyword);
    onGrant?.(spec.keyword, source.instanceId);
  }
  return out;
}


// ─── Registry ───

const STATIC_SPEC_REGISTRY = new Map<string, readonly StaticSpec[]>();

/** Read-only snapshot for the execution-table fingerprint (execution-table-sources.ts). */
export function staticSpecTableEntries(): readonly (readonly [string, readonly StaticSpec[]])[] {
  return [...STATIC_SPEC_REGISTRY.entries()];
}

/** Lookup consumed by the engine wiring; `undefined` for every unregistered entity. */
export const registeredStaticSpecs: StaticSpecLookup = (entityId) => STATIC_SPEC_REGISTRY.get(entityId);

/** True when at least one entity has registered StaticSpecs (fast path for the hot reads). */
export function hasRegisteredStaticSpecs(): boolean {
  return STATIC_SPEC_REGISTRY.size > 0;
}

/**
 * Register the StaticSpecs one card prints (idempotent: re-registering replaces).
 * Refuses an entity that already prints the same kind through the legacy aura /
 * continuous-keyword tables.
 */
export function registerStaticSpecs(entityId: string, specs: readonly StaticSpec[]): void {
  if (!entityId) throw new Error("registerStaticSpecs: entityId is required");
  for (const spec of specs) {
    if (spec.kind === "restriction") {
      throw new UnsupportedRule("core-20261009:317.2", `StaticSpec: kind "restriction" is not implemented`);
    }
    if (spec.kind === "modifyMight" && permanentMightAurasFor(entityId).length > 0) {
      throw new Error(`registerStaticSpecs: ${entityId} already has a permanent-modifier aura; refusing a second Might source`);
    }
    if (spec.kind === "grantKeyword" && hasContinuousKeywordGrantFor(entityId)) {
      throw new Error(`registerStaticSpecs: ${entityId} already has a continuous keyword grant; refusing a second keyword source`);
    }
  }
  STATIC_SPEC_REGISTRY.set(entityId, Object.freeze([...specs]));
}

/** Remove every registered StaticSpec (test isolation). */
export function clearStaticSpecs(): void {
  STATIC_SPEC_REGISTRY.clear();
}
