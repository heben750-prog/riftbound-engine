/**
 * Deterministic, injectable pseudo-random source.
 *
 * Hard requirement for the lab: identical seed + identical decks + identical
 * policy versions MUST reproduce an identical game. The engine is the only
 *
 * mulberry32 is a small, fast, well-understood 32-bit PRNG with stable
 * output across platforms (pure integer/float arithmetic, no engine-specific
 * sort randomness).
 */
export interface Rng {
  /** Next float in [0, 1). */
  next(): number;
  /** Integer in [min, max] inclusive. */
  nextInt(min: number, max: number): number;
  /** Fisher–Yates shuffle; returns a new array, input is not mutated. */
  shuffle<T>(items: readonly T[]): T[];
  /** Pick one element at random. */
  pick<T>(items: readonly T[]): T;
}

/**
 * Base 358.5 — serialized internal state of a deterministic RNG.
 *
 * `values` is the generator's complete mutable state as plain integers, so a
 * caller can capture it before an action and restore it if the action is
 * cancelled ("actions undone, effects never happened" — 358.5). Nothing here
 * is derived from wall-clock time or platform state: same values → same
 * continuation of the stream.
 */
export interface RngState {
  readonly values: readonly number[];
}

/**
 * Base 358.5 — an `Rng` whose position in the stream can be read and
 * restored. `mulberry32` implements this; the plain `Rng` interface does not
 * require it, so injected custom generators remain source-compatible.
 */
export interface RewindableRng extends Rng {
  /** Snapshot of the current internal state. */
  getState(): RngState;
  /**
   * Restore a snapshot taken by `getState()` on THIS generator. Throws on a
   * foreign or malformed snapshot — a mismatched restore would silently
   * desynchronize determinism, so it fails loud instead.
   */
  setState(state: RngState): void;
}

/** True when `rng` supports state snapshot/restore (Base 358.5). */
export function isRewindableRng(rng: Rng): rng is RewindableRng {
  const candidate = rng as Partial<RewindableRng>;
  return typeof candidate.getState === "function" && typeof candidate.setState === "function";
}

export function mulberry32(seed: number): RewindableRng {
  let state = seed >>> 0;

  function next(): number {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function nextInt(min: number, max: number): number {
    if (max < min) throw new Error(`nextInt: max (${max}) < min (${min})`);
    return min + Math.floor(next() * (max - min + 1));
  }

  function shuffle<T>(items: readonly T[]): T[] {
    const out = items.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  }

  function pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new Error("pick: empty items");
    return items[Math.floor(next() * items.length)]!;
  }

  // Base 358.5: the mutable state is exactly one uint32, so a snapshot is
  // that integer. Restoring it rewinds the stream bit-for-bit — the next
  // `next()` after `setState(getState())` is the same float.
  function getState(): RngState {
    return { values: [state] };
  }

  function setState(snapshot: RngState): void {
    const v = snapshot.values;
    if (!Array.isArray(v) || v.length !== 1 || !Number.isInteger(v[0]) || v[0]! < 0 || v[0]! > 0xffffffff) {
      throw new Error("mulberry32.setState: snapshot does not match this generator (expected one uint32)");
    }
    state = v[0]! >>> 0;
  }

  return { next, nextInt, shuffle, pick, getState, setState };
}

/**
 * A deterministic hash for state snapshots and replays.
 * Uses SHA-256 over a canonical JSON string (keys sorted stably).
 */
export async function canonicalHash(value: unknown): Promise<string> {
  const canonical = stableStringify(value);
  const bytes = new TextEncoder().encode(canonical);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function stableStringify(value: unknown): string {
  return JSON.stringify(sortDeep(value));
}

/**
 * Synchronous, deterministic hash of a game state snapshot.
 * Uses djb2 over the stable (canonical) JSON string.
 * Used for replay integrity checks in events.
 *
 * NOTE: This hashes EVERYTHING including resolutionTraces (debug text).
 * For rule-equivalence checks use `semanticStateHash` instead, which
 * excludes non-semantic fields.
 */
export function stateHash(value: unknown): string {
  const str = stableStringify(value);
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = Math.imul(hash, 33) ^ str.charCodeAt(i);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function replayStateHash({ executionConfig: _config, ...state }: import("./types.js").GameState): string {
  const projection = JSON.stringify(state, (key, value) => key === "executionBindingId" ? undefined : value);
  return stateHash(JSON.parse(projection));
}

/**
 * Fields that are debug/metadata only — they do not influence future game
 * behaviour and must NOT participate in rule-equivalence comparisons.
 */
const NON_SEMANTIC_FIELDS = new Set([
  "paidPowerComponents",
  // 2026-11-17 hash contract (owner-approved), layer 1 — execution ENVIRONMENT identity, not game state.
  // `executionConfig` carries every card binding and table hash of the global registry, so registering
  // an unrelated card or changing an unrelated module table moved every semantic hash. The game's
  // rule-relevant content is fully determined by the game state itself; which execution implementation
  // produced it is identified separately (`executionScopeId`, execution-scope.ts) and verified fail-closed
  // at restore (restoreExecutionConfiguration / verifyTables). Excluding it here does not weaken either check.
  "executionConfig",
  // Layer 1, same reasoning for the per-object reference: `executionBindingId` (ChainItem / triggered and
  // activated entries, types.ts) is the bindingId of the execution implementation that produced the object.
  // It changes when a declared implementation version changes, while the game state is unchanged, so it is
  // execution identity, not game state. The check that it matches the live binding stays in place
  // (executionBindingFor, timing.ts), so a stale reference is still refused, never silently accepted.
  "executionBindingId",
  "resolutionTraces",
  "recordEvents",
  "eventVocabularyVersion",
  "ruleEvents",       // typed audit PROJECTION of chain state/records (see RuleEvent docs)
  "originalControllerId", // Audit field for CardInstance (Gear control change). NOT stripped on ChainItem (N03: still read by timing.ts:658-668) — see canonicalSemanticState
  "paidCost",         // ChainItem audit record of deducted base cost; rule 206 forbids using it, and the actual payment is already reflected in the Rune Pool
  "gameOverReason",   // human-readable string; isGameOver/winnerId carry the semantic state
  "description",      // GameEvent description (human-readable)
  "timestamp",        // GameEvent metadata
  "stateHash",        // GameEvent hash (derived, not semantic)
  "buffs",            // deprecated cached display value (auto-derived from modifiers)
  // Base 358.5 — effect-event identity. Pure audit labels over the rule-event
  // stream (itself non-semantic above): allocating or renumbering them can
  // never change future game behaviour, so old golden semantic hashes hold.
  "effectEventId",
  "actionSeq",
  "effectEventSeq",
]);

/**
 * Canonical semantic-state serializer: deep-clones the state while stripping
 * the keys listed in NON_SEMANTIC_FIELDS (debug logs, human-readable
 * descriptions, timestamps, deprecated caches, and the execution environment
 * `executionConfig`). The NON_SEMANTIC_FIELDS set above documents exactly what is
 * stripped and why.
 *
 * Honest description of the mechanism (corrected 2026-11-17): this is a DENYLIST
 * over field names, applied at every depth, plus one structural exception
 * (`originalControllerId` on a ChainItem). It is NOT an allowlist of
 * "what is semantic": a new state field is hashed by default unless someone adds
 * it to NON_SEMANTIC_FIELDS. Keep new audit/debug fields in that set deliberately.
 */
function isChainItemShape(value: object): boolean {
  const own = (k: string): unknown => (Object.hasOwn(value, k) ? (value as Record<string, unknown>)[k] : undefined);
  const itemType = own("itemType");
  return (
    typeof own("chainItemId") === "string" &&
    typeof own("instanceId") === "string" &&
    typeof own("entityId") === "string" &&
    (itemType === "spell" || itemType === "activatedAbility" || itemType === "triggeredAbility") &&
    typeof own("effectText") === "string" &&
    typeof own("pending") === "boolean" &&
    typeof own("resolved") === "boolean" &&
    Array.isArray(own("targetInstanceIds")) &&
    typeof own("status") === "string" &&
    // controllerId / targetChainItemIds / repeatPaid are likewise REQUIRED ChainItem
    // fields; demanding them excludes near-miss lookalikes that carry only the first nine.
    // (PlayerId is `0 | 1` — a number, see types.ts.)
    (own("controllerId") === 0 || own("controllerId") === 1) &&
    Array.isArray(own("targetChainItemIds")) &&
    typeof own("repeatPaid") === "boolean"
  );
}

/** Keys that the v1 semantic hash still contained (hash contract 2026-11-17: v2 dropped them). */
const V2_ONLY_NON_SEMANTIC_FIELDS: ReadonlySet<string> = new Set(["executionConfig", "executionBindingId"]);

function canonicalSemanticState(value: unknown, legacyV1 = false): unknown {
  if (Array.isArray(value)) return value.map((child) => canonicalSemanticState(child, legacyV1));
  if (value && typeof value === "object") {
    const result: Record<string, unknown> = {};
    // N03 hash stop-gap: on a ChainItem, `originalControllerId` still drives a
    // rules branch (timing.ts:658-668), so it MUST participate in the semantic
    // hash. On every other object (e.g. CardInstance/Gear control change) it
    // stays a non-semantic audit field. TODO(P5): once the field no longer
    // affects behaviour, re-review and restore it to non-semantic for ChainItem.
    //
    // `chainItemId` alone is NOT a safe discriminator: Pending* choices,
    // ChainResolutionRecord, RuleEvent variants, several Actions,
    // ActivatedAbilityContext, FlowResolveResult and ObjectRef all carry it.
    // Hence a full structural check on OWN properties (inherited ones ignored).
    const isChainItem = isChainItemShape(value);
    for (const [k, v] of Object.entries(value)) {
      if (k === "originalControllerId" && isChainItem) {
        result[k] = canonicalSemanticState(v, legacyV1);
        continue;
      }
      if (NON_SEMANTIC_FIELDS.has(k) && !(legacyV1 && V2_ONLY_NON_SEMANTIC_FIELDS.has(k))) continue;
      result[k] = canonicalSemanticState(v, legacyV1);
    }
    return result;
  }
  return value;
}

/**
 * Semantic state hash: two game states are rule-equivalent iff this
 * hash matches. Excludes all debug/metadata fields (resolutionTraces,
 * human-readable descriptions, timestamps, deprecated caches).
 *
 * Use this for:
 *  - Determinism checks (same seed + actions → same semantic hash)
 *  - AI/simulation state caching
 *  - Replay equivalence verification
 *
 * Use `stateHash` (which includes everything) only when you need to
 * verify that debug traces are also identical.
 */
export function semanticStateHash(state: unknown): string {
  const semantic = canonicalSemanticState(state);
  return stateHash(semantic);
}

/**
 * v1 semantic hash (pre hash-contract 2026-11-17): identical to `semanticStateHash` except that
 * `executionConfig` and `executionBindingId` PARTICIPATE. Exists only so a v1 artifact's recorded
 * `finalSemanticHash` can still be verified (never relaxed); new artifacts are v2.
 */
export function legacySemanticStateHashV1(state: unknown): string {
  return stateHash(canonicalSemanticState(state, true));
}

/**
 * Hash for a complete replay artifact (the JSON file). This verifies
 * that the entire replay file is byte-identical across re-runs.
 * Unlike semanticStateHash, this includes ALL fields — the replay
 * artifact must be fully reproducible.
 */
export function replayArtifactHash(replay: unknown): string {
  return stateHash(replay);
}

function sortDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, sortDeep(v)]),
    );
  }
  return value;
}
