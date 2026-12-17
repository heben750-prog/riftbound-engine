/**
 * R85 — board-entry stamp (Sanction delayed-ability identity).
 *
 * A card's `instanceId` is minted once at game creation (game.ts) and survives
 * every zone move, so a unit that leaves the Board and later re-enters it is the
 * SAME instanceId. A Delayed Ability that snapshots "that unit" by instanceId
 * would otherwise re-target the re-entered object (359.3.f.3.a / 359.3.e.5).
 *
 * The fix is a per-entry stamp. `state.boardEntryCounter` is created only by the
 * first Sanction delayed record (delayed-effect.ts::scheduleDelayedEffect), and
 * every Board entry then stamps `CardInstance.boardEntrySeq`. Games that never
 * create such a record never get the counter, so no field is added to their
 * state and their semantic hashes are unchanged.
 */
import type { CardInstance, GameState } from "./types.js";

/** Stamp a card that has just entered the Battlefield. No-op until tracking begins. */
export function stampBoardEntry(state: GameState, card: CardInstance): void {
  if (state.boardEntryCounter === undefined) return;
  state.boardEntryCounter += 1;
  card.boardEntrySeq = state.boardEntryCounter;
}

export function currentBoardEntry(state: GameState, card: CardInstance): number {
  if (card.boardEntrySeq === undefined) {
    state.boardEntryCounter ??= 0;
    stampBoardEntry(state, card);
  }
  return card.boardEntrySeq!;
}
