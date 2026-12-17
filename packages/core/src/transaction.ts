/**
 * Base 358.5 — transactional finalization (opt-in wrapper over applyAction).
 *
 * runs every mutation on a `structuredClone` of its input and never touches
 * the input `state`. The input IS the pre-finalization snapshot, covering
 * zones / resources / Chain / pending / traces / ruleEvents / counters at
 * once, with no event-id model. A failure inside finalization therefore only
 * needs the clone (and its events) to be DROPPED: "actions undone, effects
 * never happened, action cancelled" (358.5).
 *
 * What this adds: `applyAction` signals such a failure by THROWING (fail-loud
 * UnsupportedRule / validation-apply divergence). `applyActionTransactional`
 * converts a throw after validation into an explicit cancelled result that
 * carries the ORIGINAL state reference. Nothing is swallowed: the error text
 * and name are returned. Success path = a direct `applyAction` call.
 *
 * Scope limit: the engine has no rule-legal check that fails AFTER mutation
 * for Standard Move (validateMoveUnitAction runs first, applyMoveUnit has no
 * checks), so this is the generic seam, not a new rule check. Retroactive
 * "never happened" marking of effects already COMMITTED by earlier actions is
 * out of scope.
 *
 * Base 358.5 (effect-event ids): a cancelled action must not advance the
 * random stream either — otherwise the retry would draw different cards than
 * the un-poisoned run and determinism ("same seed → same game") breaks. The
 * RNG position is captured before the call and restored on cancel when the
 * generator is rewindable. A non-rewindable generator cannot be restored, so
 * `rngAdvanced: true` reports it explicitly instead of pretending the stream
 * is untouched.
 */
import { applyAction } from "./actions.js";
import { isRewindableRng } from "./rng.js";
import type { Rng, RngState } from "./rng.js";
import type { Action, ActionResult, GameState } from "./types.js";

export class PendingPlayCancelled extends Error {}

export interface TransactionalActionResult extends ActionResult {
  /** True when finalization threw and the action was cancelled (358.5). */
  cancelled: boolean;
  /** `Error.name` of the finalization failure, when cancelled. */
  failureName?: string;
  /**
   * Base 358.5 — true when the RNG stream could NOT be rewound after a
   * cancelled action (the generator exposes no state snapshot/restore), so the
   * caller must treat the random position as advanced. Always false when the
   * RNG was restored, and false on the success path.
   */
  rngAdvanced: boolean;
}

export function applyActionTransactional(
  state: GameState,
  action: Action,
  rng: Rng,
): TransactionalActionResult {
  return runFinalizationTransaction(rng, () => applyAction(state, action, rng), failure => ({
    state, error: `358.5 finalization failed, action cancelled: ${failure.message}`,
  }));
}

export function runFinalizationTransaction(
  rng: Rng,
  apply: () => ActionResult,
  rollback: (failure: Error) => Pick<ActionResult, "state" | "error" | "cancellationReason">,
): TransactionalActionResult {
  const rewindable = isRewindableRng(rng);
  const rngSnapshot: RngState | undefined = rewindable ? rng.getState() : undefined;
  try {
    return { cancelled: false, rngAdvanced: false, ...apply() };
  } catch (error) {
    // 358.5: drop the clone — the input state is the untouched snapshot.
    const failure = error instanceof Error ? error : new Error(String(error));
    const outcome = rollback(failure);
    let rngAdvanced = true;
    if (rewindable && rngSnapshot) {
      try {
        rng.setState(rngSnapshot);
        rngAdvanced = false;
      } catch {
        // A generator that accepted getState but rejects its own snapshot is
        // broken; keep rngAdvanced true rather than claiming a rewind.
        rngAdvanced = true;
      }
    }
    return {
      ...outcome,
      events: [],
      cancelled: true,
      failureName: failure.name,
      rngAdvanced,
    };
  }
}
