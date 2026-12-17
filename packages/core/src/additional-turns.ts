/**
 * Additional Turns (734–738): the turn queue that Time Warp feeds.
 *
 * 735: "take a turn after this" creates a temporary Additional Turn owned by a
 * player, inserted into the turn queue after the current turn.
 * 737: an Additional Turn does not change the Turn Order. After it is taken the
 * queue proceeds to its previously queued turns, and then to the regular
 * alternation, which resumes from the last REGULAR turn.
 * 738: several queued Additional Turns are ordered by the Game Effects that
 *
 * Fields (all optional; absent in every game without an Additional Turn, so the
 * semantic hash of a Time-Warp-free game is unchanged):
 *  - `additionalTurnQueue`: Additional Turn owners, next turn first.
 *  - `regularTurnPlayerId`: the regular turn player while an Additional Turn is
 *    queued or being taken. Invariant: present iff the queue is non-empty or the
 *    current turn is an Additional Turn. Deleted when play returns to the
 *    regular alternation.
 *  - `ownTurnsStarted`: lazily materialised per-player started-turn counts, used
 *    by "your first, second, or third turn" (Ol' Poro). Once materialised, every
 *    started turn increments its owner's count; `turnCount` alone no longer
 *    yields a player's own turn number because Additional Turns advance it too.
 */
import type { GameState, PlayerId } from "./types.js";

/**
 * 738: insert an Additional Turn for `playerId` at the FRONT of the queue. It is
 * taken after the current turn, ahead of any earlier-queued Additional Turn.
 *
 * Also materialises `ownTurnsStarted` and `regularTurnPlayerId` on first use:
 * the current turn is a regular turn when nothing is queued yet (invariant).
 */
export function enqueueAdditionalTurn(state: GameState, playerId: PlayerId): void {
  materializeOwnTurnsStarted(state);
  state.regularTurnPlayerId ??= state.turnPlayerId;
  state.additionalTurnQueue = [playerId, ...(state.additionalTurnQueue ?? [])];
}

/**
 * 317.3 / 737: hand the turn to the next turn owner.
 *
 * A queued Additional Turn is taken first and leaves the regular alternation
 * untouched. When the queue is empty, the next REGULAR turn belongs to the
 * opponent of the last regular turn player. Fields absent (no Additional Turn
 * was ever queued) fall back to plain alternation.
 */
export function advanceTurnOwner(state: GameState): void {
  const queue = state.additionalTurnQueue;
  if (queue !== undefined && queue.length > 0) {
    const next = queue.shift()!;
    if (queue.length === 0) delete state.additionalTurnQueue;
    state.turnPlayerId = next;
    return;
  }
  const lastRegular = state.regularTurnPlayerId ?? state.turnPlayerId;
  state.turnPlayerId = (1 - lastRegular) as PlayerId;
  // The next turn is regular and nothing is queued: the invariant no longer holds.
  delete state.regularTurnPlayerId;
  delete state.additionalTurnQueue;
}

/**
 * Turn start (315): count the turn for its owner once `ownTurnsStarted` exists.
 * A game that never materialised the field writes nothing here.
 */
export function recordOwnTurnStarted(state: GameState): void {
  if (state.ownTurnsStarted === undefined) return;
  state.ownTurnsStarted[state.turnPlayerId] += 1;
}

/**
 * Materialise `ownTurnsStarted` from the global turn count, using the original
 * alternation formula. Called before the first Additional Turn is queued, while
 * every turn started so far still alternates, so the seeded counts are exact.
 * The current (already started) turn is included.
 */
export function materializeOwnTurnsStarted(state: GameState): void {
  if (state.ownTurnsStarted !== undefined) return;
  const count = (playerId: PlayerId): number =>
    state.firstPlayerId === playerId
      ? Math.ceil(state.turnCount / 2)
      : Math.floor(state.turnCount / 2);
  state.ownTurnsStarted = [count(0 as PlayerId), count(1 as PlayerId)];
}

/**
 * A player's own turn number (1-based), counting every turn that player has started, Additional Turns
 * included once `ownTurnsStarted` exists. Read by "your first, second, or third turn" (Ol' Poro,
 * actions.ts) and by "can't score here until their third turn" (Forgotten Monument, scoring.ts).
 * Before the field is materialised, the turn count alternates exactly, so the formula is exact.
 */
export function ownTurnNumberOf(state: GameState, playerId: PlayerId): number {
  if (state.ownTurnsStarted !== undefined) return state.ownTurnsStarted[playerId];
  return state.firstPlayerId === playerId
    ? Math.ceil(state.turnCount / 2)
    : Math.floor(state.turnCount / 2);
}
