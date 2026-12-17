/**
 * Canonical compiled-effect IR (Phase 2A.2.1, section 3 — Compiler Bridge).
 *
 * This is the STABLE execution instruction schema exported by Core. The
 * compiler package (@riftbound/compiler) lowers a RulesAST into this IR; the
 * AST interpreter (ast-interpreter.ts) executes it. Core NEVER depends on the
 * analysis package — the IR is the boundary.
 *
 * Guarantees:
 *  - The IR describes target REFERENCE RELATIONSHIPS (`TargetRef`), never the
 *    concrete in-game instance id of a particular match. Instance ids are
 *    bound at RESOLUTION time from the target choices that were locked when
 *    the spell was legally played (ChainItem.targetInstanceIds).
 *  - Only verified, engine-implemented primitives are representable. There is
 *    no eval / arbitrary JavaScript channel.
 *  - Every instruction is schema-validated by the compiler before it can be
 *    registered or executed.
 */

// ─── Target references (bound at runtime, never at compile time) ──────────

/**
 * A reference to a target chosen at legal-play time.
 *
 *  - { kind: "selected", slot } — the `slot`-th entry of the ChainItem's
 *    flat, group-ordered targetInstanceIds list (rule 355 target groups are
 *    flattened in declaration order). The concrete instance id is read at
 *    resolution, so the same compiled effect is valid for every game.
 *  - { kind: "self" } — the card/object the effect originates from.
 *  - { kind: "slot", name } — the id(s) an earlier instruction in the SAME
 *    resolution bound with `bindAs: name` (BATCH-4 · C-3 Step 1). The slot must
 *    hold exactly one id at the time it is read; an empty or ambiguous slot is
 *    an illegal reference and is skipped per 359.3.e.5 (never thrown).
 */
export type TargetRef =
  | { kind: "selected"; slot: number }
  | { kind: "self" }
  | { kind: "slot"; name: string };

/**
 * Named resolution slots (C-3). Written by `bindAs` on an executed instruction,
 * read by `TargetRef { kind: "slot" }`. Scoped to one resolution: the
 * interpreter uses the caller's map when `ResolveContext.slots` is supplied and
 * a fresh empty map otherwise.
 */
export type IRSlots = Record<string, string[]>;

/** Slot names that would address `Object.prototype` members; never usable. */
const RESERVED_SLOT_NAMES: ReadonlySet<string> = new Set(["__proto__", "prototype", "constructor"]);

/**
 * A usable slot name: a string with non-whitespace content that is not a
 * prototype key. Shared by the validator (compile time) and the interpreter
 * (runtime) so the two can never disagree.
 */
export function isValidSlotName(name: unknown): name is string {
  return typeof name === "string" && name.trim().length > 0 && !RESERVED_SLOT_NAMES.has(name);
}

/** A fresh, prototype-less slot map (no inherited keys to collide with). */
export function createSlots(): IRSlots {
  return Object.create(null) as IRSlots;
}

// ─── Score conditions (383.2.a.1) ─────────────────────────────────────────

/**
 * Structured Trigger Condition for Score abilities. Evaluated ONCE at
 * trigger-judgement time (383.2.c) against the state after the Score event was
 * processed; never snapshotted beforehand, never re-checked at resolution.
 * Only facts the event itself rewrites (`wasUncontrolled`, `excessAssigned`)
 * are read from event fields.
 */
export type ScoreConditionIR =
  | { kind: "excessAssignedAtLeast"; n: number }
  | { kind: "friendlyUnitsAtScoredBf"; cmp: ">=" | "=="; n: number; excludeSelf: boolean }
  | { kind: "controlledRunesAtMost"; n: number }
  | { kind: "wasUncontrolled" };

// ─── Instructions ──────────────────────────────────────────────────────────

export type IRPlayer = "controller";
export type IRDuration = "untilEndOfTurn";

export type IRInstruction =
  | {
      op: "DRAW_CARDS";
      count: number;
      player: IRPlayer;
      // Writes the drawn card instance ids (hand cards it moved) to this slot.
      bindAs?: string;
    }
  | {
      op: "MODIFY_MIGHT";
      target: TargetRef;
      amount: number;
      duration: IRDuration;
      // Writes the affected unit's instance id to this slot when executed.
      bindAs?: string;
    }
  | {
      // Deal `amount` damage to a single board unit (rule 143.2.b: damage
      // accumulates on the unit; 323.4: a unit whose damage >= its Might is
      // killed in the Cleanup). Damage is instantaneous — it has no duration.
      // The target is a symbolic reference bound at resolution time from the
      // play-time-locked target choices (rule 355.9); 359.3.e.5 retargets a
      // target no longer on the board.
      op: "DEAL_DAMAGE";
      target: TargetRef;
      amount: number;
      // Writes the damaged unit's instance id to this slot when executed.
      bindAs?: string;
    };

/** Operation discriminators (used by validators/tests). */
export type IROp = IRInstruction["op"];

export const IR_SCHEMA_VERSION = 1 as const;

export interface IRValidationError {
  code: "UNSUPPORTED_TARGET" | "INVALID_AMOUNT" | "UNSUPPORTED_ACTION" | "UNSUPPORTED_DURATION" | "EMPTY_EFFECT";
  message: string;
}

/**
 * A fully compiled, self-describing card effect.
 *
 * `rulesRevisionId` locks the exact rules text revision this IR was compiled
 * from; `sourceText` retains that text for audit.
 */
export interface CompiledCardEffect {
  schemaVersion: typeof IR_SCHEMA_VERSION;
  entityId: string;
  rulesRevisionId: string;
  sourceText: string;
  instructions: IRInstruction[];
}

// ─── Runtime target binding ────────────────────────────────────────────────

/**
 * Resolve a TargetRef to a concrete instance id using the chain item's
 * play-time-locked targets. Returns null when the referenced slot was not
 * filled (e.g. an optional target that was not chosen).
 *
 * This is the ONLY place a symbolic target reference becomes an instance id,
 * and it happens inside the formal resolution flow — never at compile time.
 */
export function bindTargetRef(
  ref: TargetRef,
  lockedTargetIds: readonly string[],
  selfInstanceId: string,
  slots?: Readonly<IRSlots>,
): string | null {
  switch (ref.kind) {
    case "selected":
      return lockedTargetIds[ref.slot] ?? null;
    case "self":
      return selfInstanceId;
    case "slot": {
      // 359.3.e.5: an unfilled, malformed or ambiguous slot names no legal
      // target. The name check and own-property check keep prototype keys
      // ("constructor", "__proto__") from matching; a runtime value that is
      // not a string[] (caller-supplied map) is skipped, never thrown on.
      if (slots === undefined || !isValidSlotName(ref.name) || !Object.hasOwn(slots, ref.name)) return null;
      const bound: unknown = slots[ref.name];
      if (!Array.isArray(bound) || bound.length !== 1) return null;
      const id: unknown = bound[0];
      return typeof id === "string" ? id : null;
    }
  }
}
