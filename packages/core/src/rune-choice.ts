/**
 * DIANA-R2 P3 — "Ready up to N runes" (Hwei - Brooding Painter, unl-080-219, Gear branch).
 *
 * Printed: "… based on the discarded card's type: … Gear → Ready up to 2 runes."
 *
 * Rule basis:
 *  - 416.1.b / 415.1.c: only an exhausted object can be Readied (`resources.ts::readyRunes`).
 *  - 416.2: Ready changes the state only — no zone move, no Rune Pool entry.
 *  - "up to N" (printed): the controller chooses 0..N runes, so zero is a legal answer.
 *    The engine never picks for the player (no silent readyRunes(2)).
 *  - No exhausted rune → no choice exists → no pause (nothing to ready).
 *
 * The choice is a state slot (`GameState.pendingRuneChoice`), so the answer is part of
 * the semantic hash. The resolution pauses with the item on the Chain (same shape as
 * the counter and instruction-cost pauses); on answer it resumes the SAME execution.
 */
import type { ChainItem, GameState, PlayerId } from "./types.js";
import { isReadyBlocked } from "./carddefs.js";

/**
 * Open the "ready up to `max` runes" question for `item` if at least one exhausted
 * rune exists. Returns true when the pause was recorded (the caller must stop and
 * leave the item on the Chain), false when there is nothing to ready.
 */
export function requestRuneChoice(
  state: GameState,
  item: ChainItem,
  playerId: PlayerId,
  max: number,
): boolean {
  const player = state.players[playerId];
  const candidates = player.runeBoard
    .filter((rune) => rune.exhausted && !isReadyBlocked(rune))
    .map((rune) => rune.instanceId);
  if (candidates.length === 0) return false;
  state.pendingRuneChoice = { chainItemId: item.chainItemId, playerId, max, candidates };
  return true;
}

/** Validate a chosen set against the pending question: 0..max distinct legal candidates. */
export function validateRuneChoice(
  pending: { max: number; candidates: readonly string[] },
  runeInstanceIds: readonly string[],
): string | undefined {
  if (runeInstanceIds.length > pending.max) {
    return `at most ${pending.max} rune(s) may be readied ("up to ${pending.max}")`;
  }
  if (new Set(runeInstanceIds).size !== runeInstanceIds.length) {
    return "a rune may be chosen only once";
  }
  for (const id of runeInstanceIds) {
    if (!pending.candidates.includes(id)) {
      return `rune ${id} is not an exhausted rune that may be readied (416.1.b)`;
    }
  }
  return undefined;
}

/**
 * Apply the answer: ready exactly the chosen runes (416.2) and mark the item answered.
 * Each chosen rune is readied by instance id, so the answer is exact (no board-order
 * guess the way `readyRunes(count)` would take).
 */
export function applyRuneChoice(state: GameState, item: ChainItem, runeInstanceIds: readonly string[]): number {
  delete state.pendingRuneChoice;
  let readied = 0;
  const player = state.players[item.controllerId];
  for (const id of runeInstanceIds) {
    const rune = player.runeBoard.find((r) => r.instanceId === id);
    if (rune && rune.exhausted && !isReadyBlocked(rune)) {
      rune.exhausted = false;
      readied++;
    }
  }
  item.runeChoiceAnswered = true;
  if (item.delayedEffect) state.resolutionTraces.push(`Rune choice: player ${item.controllerId} readied ${readied} rune(s) (416.2)`);
  return readied;
}

/**
 * Every legal answer to a pending rune question: each subset of 0..max candidates, in
 * a fixed order (none, then singles, then pairs in candidate order). Used by both
 * enumeration and validation so the offered actions and the accepted ones never differ.
 */
export function legalRuneChoices(pending: { max: number; candidates: readonly string[] }): string[][] {
  // Hwei is the only printed user ("up to 2"); a larger N needs its own enumeration.
  if (pending.max > 2) throw new Error(`legalRuneChoices: max ${pending.max} is not enumerated (only up to 2 is supported)`);
  const out: string[][] = [[]];
  const c = pending.candidates;
  if (pending.max >= 1) {
    for (let a = 0; a < c.length; a++) out.push([c[a]!]);
  }
  if (pending.max >= 2) {
    for (let a = 0; a < c.length; a++) {
      for (let b = a + 1; b < c.length; b++) out.push([c[a]!, c[b]!]);
    }
  }
  return out;
}
