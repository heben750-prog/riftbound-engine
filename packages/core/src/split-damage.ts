/**
 *
 * Rules (core-20260716 355.14):
 *  - 355.14.a/b  each Unit the damage is split among is a TARGET, chosen when the
 *                spell is finalized on the Chain (the normal target step);
 *  - 355.14.c    at most D targets, D = the damage available when played;
 *  - 355.14.e    HOW the damage is divided is decided at RESOLUTION, by the
 *                player who controls the effect (this module's pause);
 *  - 355.14.f/g  every target receives a positive integer (>= 1);
 *  - 355.14.h    when more targets remain than damage, the controller decides
 *                which targets cease to be targets; 355.14.h.1 they cannot drop
 *                more than (n - D), i.e. exactly min(n, D) targets are kept;
 *  - 359.3.e.2/5 a target that is no longer legal is simply not a target any
 *                more; the damage is split among the REMAINING legal targets;
 *  - 715.3       Bonus Damage is added to the amount that will be split (once).
 *
 * An allocation is therefore valid iff: it names only still-legal targets, no
 * target twice (a record key is unique by construction), exactly min(n, D)
 * targets, each an integer >= 1, and the shares sum to D. A 0 share / a missing
 * target / the same unit twice are all rejected — never "repaired".
 *
 * Pause: `GameState.pendingSplit` exists only while paused; the answer is
 * `chooseSplit`. No RNG is consumed. When exactly ONE allocation exists (n = 1,
 * or n = D so every target gets exactly 1) the allocation is forced, so no
 * prompt is opened and it is applied directly.
 */
import type { ChooseSplitAction, GameState, PlayerId } from "./types.js";
import { resolveNewestFinalized } from "./timing.js";

/** Whether exactly one valid allocation exists (no real decision to make). */
export function isForcedSplit(total: number, targetCount: number): boolean {
  return targetCount === 1 || targetCount === total;
}

/** The forced allocation when {@link isForcedSplit} holds (targets in chain order). */
export function forcedSplitAllocation(total: number, targets: readonly string[]): Record<string, number> {
  if (targets.length === 1) return { [targets[0]!]: total };
  const out: Record<string, number> = {};
  for (const id of targets) out[id] = 1;
  return out;
}

/** Open the split pause (the caller then throws DiscardPauseSignal). */
export function beginSplit(
  state: GameState,
  chainItemId: string,
  playerId: PlayerId,
  sourceInstanceId: string,
  total: number,
  targets: readonly string[],
): void {
  if (state.pendingSplit !== undefined) {
    throw new Error(`split: an allocation is already pending on ${state.pendingSplit.chainItemId}`);
  }
  if (!Number.isInteger(total) || total < 1) throw new Error(`split: total must be a positive integer (got ${total})`);
  if (targets.length === 0) throw new Error("split: no targets");
  state.pendingSplit = { chainItemId, playerId, sourceInstanceId, total, targets: [...targets] };
}

/**
 * Pure validation of an allocation against (total, still-legal targets).
 * Exported for the legal-action enumerator and tests.
 */
export function validateSplitAllocation(
  total: number,
  targets: readonly string[],
  allocation: Readonly<Record<string, number>>,
): { valid: true } | { valid: false; error: string } {
  const keys = Object.keys(allocation);
  const expected = Math.min(targets.length, total);
  let sum = 0;
  for (const id of keys) {
    if (!targets.includes(id)) return { valid: false, error: `${id} is not a legal target of this split (355.14.h)` };
    const amount = allocation[id]!;
    if (!Number.isInteger(amount)) return { valid: false, error: `share for ${id} must be an integer (355.14.g)` };
    if (amount < 1) return { valid: false, error: `share for ${id} must be at least 1 (355.14.f/g)` };
    sum += amount;
  }
  if (keys.length !== expected) {
    return {
      valid: false,
      error:
        targets.length > total
          ? `exactly ${expected} targets must be kept when targets exceed damage (355.14.h.1); got ${keys.length}`
          : `every target must receive a share (355.14.f); expected ${expected}, got ${keys.length}`,
    };
  }
  if (sum !== total) return { valid: false, error: `shares must sum to ${total} (355.14.e); got ${sum}` };
  return { valid: true };
}

export function validateSplitAnswer(
  state: GameState,
  action: ChooseSplitAction,
): { valid: true } | { valid: false; error: string } {
  const pending = state.pendingSplit;
  if (pending === undefined) return { valid: false, error: "No split allocation is pending" };
  if (pending.chainItemId !== action.chainItemId) {
    return { valid: false, error: `The pending split belongs to chain item ${pending.chainItemId}` };
  }
  if (pending.playerId !== action.player) {
    return { valid: false, error: `Only player ${pending.playerId} (the effect's controller) may allocate (355.14.h)` };
  }
  return validateSplitAllocation(pending.total, pending.targets, action.allocation);
}

/** Every valid allocation (for getLegalActions). Targets keep chain order. */
export function enumerateSplitAllocations(total: number, targets: readonly string[]): Array<Record<string, number>> {
  const k = Math.min(total, targets.length);
  const out: Array<Record<string, number>> = [];
  const pickSubsets = (start: number, chosen: string[]): void => {
    if (chosen.length === k) {
      compose(chosen, 0, total, {});
      return;
    }
    for (let i = start; i < targets.length; i++) pickSubsets(i + 1, [...chosen, targets[i]!]);
  };
  const compose = (ids: string[], idx: number, left: number, acc: Record<string, number>): void => {
    if (idx === ids.length - 1) {
      if (left >= 1) out.push({ ...acc, [ids[idx]!]: left });
      return;
    }
    const remainingSlots = ids.length - idx - 1;
    for (let a = 1; a <= left - remainingSlots; a++) compose(ids, idx + 1, left - a, { ...acc, [ids[idx]!]: a });
  };
  pickSubsets(0, []);
  return out;
}

/**
 * Record a valid answer: closes the pause, stores the allocation on the Chain
 * Item and resumes resolution (the card's resolve then applies it).
 */
export function applySplitAnswer(state: GameState, action: ChooseSplitAction): void {
  const check = validateSplitAnswer(state, action);
  if (!check.valid) throw new Error(`chooseSplit: ${check.error}`);
  const item = state.chain.find((entry) => entry.chainItemId === action.chainItemId);
  if (item === undefined) throw new Error(`chooseSplit: chain item ${action.chainItemId} vanished`);
  delete state.pendingSplit;
  item.splitAllocation = { ...action.allocation };
  item.splitAnswered = true;
  resolveNewestFinalized(state);
}
