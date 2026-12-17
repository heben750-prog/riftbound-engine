/**
 * SpecV2 `SequenceSpec` execution (158.1): "A, then B" resolves A fully, then B; `repeat`
 * resolves the same steps N times. This is the pause-free interpreter for sequences.
 *
 * Every step's effect list runs through the existing `resolveEffectSpecs` (the same
 * top-to-bottom interpreter a card's own `effects` uses), so a sequence step and a
 * card-level list cannot disagree on any op.
 *
 * Refusal is up front: the whole tree is validated before the first instruction runs,
 * and validation reads nothing but the spec. A shape this layer cannot resume safely
 * (discard / a choice pause, a chosen group inside a repeat, several chosen groups,
 * nesting past MAX_SEQUENCE_DEPTH, a repeat count outside 1..MAX_SEQUENCE_REPEAT)
 * throws `UnsupportedRule` with state, RNG and hash untouched. A sequence never
 * half-executes and then fails.
 */
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import { isValidChoiceRange, resolveEffectSpecs, validateEffectSpecs } from "./card-effects-spec.js";
import { UnsupportedRule } from "./effects.js";
import { MAX_SEQUENCE_DEPTH, type SequenceSpec, type SequenceStep } from "./spec-v2.js";

/** Strict cap on `repeat.times` (a typo guard, like MAX_TOKEN_COUNT). Raise deliberately. */
export const MAX_SEQUENCE_REPEAT = 8;

/**
 * Resolve one sequence on the Chain item in `ctx`. Validates the whole tree first; a
 * refused shape throws before any state, RNG draw or log line is produced.
 */
export function resolveSequence(ctx: ResolveContext, sequence: SequenceSpec): void {
  validateSequence(ctx.item.entityId, sequence, { depth: 0, inRepeat: false, chosenGroups: 0 });
  runSequence(ctx, sequence);
}

/**
 * Registration-time gate: refuses an unsupported tree with `UnsupportedRule` without
 * evaluating anything. `declarativeSequenceCard` calls this when it is built.
 */
export function assertSequence(owner: string, sequence: SequenceSpec): void {
  validateSequence(owner, sequence, { depth: 0, inRepeat: false, chosenGroups: 0 });
}

/**
 * Deep-enough copy that freezes every step and effect list. The TargetSpec objects are
 * kept by reference, so the card's `targets` and the interpreter's groups stay one object.
 */
function freezeSequence(sequence: SequenceSpec): SequenceSpec {
  const steps = sequence.steps.map((step): SequenceStep =>
    step.kind === "effects"
      ? Object.freeze({ kind: "effects", effects: Object.freeze([...step.effects]) })
      : Object.freeze({ kind: "nested", sequence: freezeSequence(step.sequence) }),
  );
  return Object.freeze({ ...sequence, steps: Object.freeze(steps) });
}

/** Every chosen target group in the tree, in printed order (pure: validates, evaluates nothing). */
function sequenceTargetGroups(owner: string, sequence: SequenceSpec): TargetSpec[] {
  const groups: TargetSpec[] = [];
  const walk = (current: SequenceSpec, where: string): void => {
    current.steps.forEach((step, index) => {
      const at = `${where}.steps[${index}]`;
      if (step.kind === "effects") groups.push(...validateEffectSpecs(at, step.effects, "card"));
      else walk(step.sequence, `${at}.sequence`);
    });
  };
  walk(sequence, owner);
  return groups;
}

/**
 * Build a CardDefinition whose `resolve` runs a SpecV2 SequenceSpec through
 * `resolveSequence` (158.1). The whole tree is checked here, at module load: an
 * unsupported shape (discard, a chosen target inside a repeat, two chosen groups, bad
 * repeat count, too deep) throws `UnsupportedRule` before anything is registered, never
 * at resolution. The single chosen group (if any) becomes `def.targets` (same object), so
 * enumeration and validateAction read the same legality predicate as resolution.
 *
 * The frozen tree is carried in the declared `CardDefinition.sequence` field, so it is part
 * of definitionData (definitionHash): two sequences with the same resolve source still hash
 * differently, and a definition without it hashes exactly as before.
 */
export function declarativeSequenceCard(
  def: Omit<CardDefinition, "resolve" | "effects" | "targets" | "modes" | "sequence">,
  sequence: SequenceSpec,
): CardDefinition {
  assertSequence(def.entityId, sequence);
  const group = sequenceTargetGroups(def.entityId, sequence)[0];
  if (group !== undefined && !isValidChoiceRange(group)) {
    throw new UnsupportedRule("355.13", `${def.entityId}: a chosen target range must satisfy 0 <= countMin <= countMax and countMax >= 1`);
  }
  const frozen = freezeSequence(sequence);
  const resolve = (ctx: ResolveContext) => resolveSequence(ctx, frozen);
  return { ...def, targets: group === undefined ? [] : [group], resolve, sequence: frozen };
}

/** Execute an already-validated sequence (158.1: each step fully, in order). */
function runSequence(ctx: ResolveContext, sequence: SequenceSpec): void {
  const times = sequence.kind === "repeat" ? sequence.times! : 1;
  for (let iteration = 0; iteration < times; iteration++) {
    for (const step of sequence.steps) {
      if (step.kind === "effects") resolveEffectSpecs(ctx, step.effects);
      else runSequence(ctx, step.sequence);
    }
  }
}

/** Walk state of one validation pass over the tree. */
interface ValidationState {
  /** Nesting depth of the sequence being checked (top level = 0). */
  depth: number;
  /** True once any enclosing sequence repeats: a chosen group there is a pause. */
  inRepeat: boolean;
  /** Chosen target groups seen so far across the WHOLE sequence (355.9: at most one). */
  chosenGroups: number;
}

/**
 * Pure shape check over the whole tree. Nothing is evaluated and nothing is mutated.
 * Called with the top-level state; `chosenGroups` accumulates across all nested steps.
 */
function validateSequence(owner: string, sequence: SequenceSpec, state: ValidationState): void {
  if (state.depth > MAX_SEQUENCE_DEPTH) {
    throw new UnsupportedRule("158.1", `${owner}: sequence nesting exceeds MAX_SEQUENCE_DEPTH (${MAX_SEQUENCE_DEPTH})`);
  }
  if (sequence.kind !== "then" && sequence.kind !== "repeat") {
    throw new UnsupportedRule("158.1", `${owner}: unknown sequence kind ${String(sequence.kind)}`);
  }
  if (sequence.kind === "repeat") {
    const times = sequence.times;
    if (times === undefined || !Number.isInteger(times) || times < 1 || times > MAX_SEQUENCE_REPEAT) {
      throw new UnsupportedRule("158.1", `${owner}: repeat "times" must be an integer 1..${MAX_SEQUENCE_REPEAT}, got ${String(times)}`);
    }
  } else if (sequence.times !== undefined) {
    throw new UnsupportedRule("158.1", `${owner}: "then" takes no "times"`);
  }
  if (!Array.isArray(sequence.steps) || sequence.steps.length === 0) {
    throw new UnsupportedRule("158.1", `${owner}: a sequence needs a non-empty steps list`);
  }
  const inRepeat = state.inRepeat || sequence.kind === "repeat";
  for (const [index, step] of sequence.steps.entries()) {
    const where = `${owner}.sequence.steps[${index}]`;
    if (step.kind === "effects") {
      if (!Array.isArray(step.effects) || step.effects.length === 0) {
        throw new UnsupportedRule("158.1", `${where}: an effects step needs a non-empty effect list`);
      }
      for (const spec of step.effects) {
        if (spec.op === "discard") {
          throw new UnsupportedRule("423.1", `${where}: discard inside a sequence has no pause/resume path`);
        }
      }
      const groups = validateEffectSpecs(where, step.effects, "card");
      if (groups.length > 0 && inRepeat) {
        throw new UnsupportedRule("355.9", `${where}: a chosen target inside a repeat would need a new choice per iteration (pause)`);
      }
      state.chosenGroups += groups.length;
      if (state.chosenGroups > 1) {
        throw new UnsupportedRule("355.9", `${owner}: more than one chosen target group across the sequence`);
      }
    } else if (step.kind === "nested") {
      // The nested pass counts its own groups; hand the total back so the budget is whole-tree.
      const nested: ValidationState = { depth: state.depth + 1, inRepeat, chosenGroups: state.chosenGroups };
      validateSequence(owner, step.sequence, nested);
      state.chosenGroups = nested.chosenGroups;
    } else {
      throw new UnsupportedRule("158.1", `${where}: unknown step kind ${String((step as { kind: unknown }).kind)}`);
    }
  }
}
