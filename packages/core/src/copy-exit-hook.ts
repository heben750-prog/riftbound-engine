/**
 * Copy P0 — the Board-exit hook seam (124.1/124.2, 479.1.b).
 *
 * WHY THIS INDIRECTION EXISTS
 * ---------------------------
 * `effects.ts::moveCardToZone` must drop a copied permanent's record when it
 * leaves the Board. A direct `import { removeCopyEffectsForTarget } from
 * "./copy.js"` inside effects.ts would close a RUNTIME CYCLE —
 * `effects.ts → copy.ts → tokens.ts → effects.ts` — which reorders module
 * initialization and breaks `carddefs.ts`'s registry (observed as
 * "Cannot access 'registry' before initialization" in 8 test files).
 *
 * So `copy.ts` (the only writer of `CopyEffectRecord`s) registers its cleanup
 * at module load, and `effects.ts` calls through this hook. If `copy.ts` was
 * never loaded, no copy record can exist and the hook is a no-op — the
 * invariant is maintained by construction, not by convention.
 *
 * This module imports TYPES ONLY, so it can never participate in a runtime
 * cycle.
 */
import type { GameState } from "./types.js";

/** Called after a card has physically left the Board for a Non-Board zone. */
export type CopyBoardExitHook = (state: GameState, targetInstanceId: string) => void;

let hook: CopyBoardExitHook | undefined;

/** Registered by `copy.ts` at module load (idempotent: last registration wins). */
export function registerCopyBoardExitHook(fn: CopyBoardExitHook): void {
  hook = fn;
}

/** Run the registered hook; a no-op when no copy module was ever loaded. */
export function runCopyBoardExitHook(state: GameState, targetInstanceId: string): void {
  hook?.(state, targetInstanceId);
}

/**
 * Copy P1 — the Gear-detach hook seam (435.4, 479.1.b `whileAttached`).
 *
 * `gear.ts::detachCard` must drop a `whileAttached` copy the moment its Gear
 * leaves the bearer. `copy.ts` registers the prune at module load, exactly as
 * for the Board-exit hook above, so `gear.ts` never imports `copy.ts`.
 */
export type CopyDetachHook = (state: GameState, gearInstanceId: string) => void;

let detachHook: CopyDetachHook | undefined;

/** Registered by `copy.ts` at module load (idempotent: last registration wins). */
export function registerCopyDetachHook(fn: CopyDetachHook): void {
  detachHook = fn;
}

/** Run the registered detach hook; a no-op when no copy module was ever loaded. */
export function runCopyDetachHook(state: GameState, gearInstanceId: string): void {
  detachHook?.(state, gearInstanceId);
}
