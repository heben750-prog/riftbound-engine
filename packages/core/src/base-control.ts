/**
 * BATCH-1 — logical view of a player's Base.
 *
 * PHYSICAL STORAGE vs LOGICAL CONTROL (182 / 183 / 188 / 458.1):
 *  - `players[p].base` is OWNER-KEYED storage. A Unit whose control changed
 *    (Possession ogn-203-298 / Conscription unl-140-219, through
 *    `card-control.ts::changeCardControl`) is recalled to its OWNER's Base
 *    `card-control.ts`. Keeping storage owner-keyed is what lets invariant
 *    056 (a Base holds only its owner's cards) stay true.
 *  - Everything the RULES ask ("your base", "units you control in your base",
 *    a player's own view of the Base) is about CONTROL, not storage.
 *
 * `baseUnitsControlledBy` is the ONE helper that answers the logical question.
 * It returns, in a stable order:
 *   1. the entries of `players[p].base` whose `controllerId === p` (array
 *      order — i.e. exactly `players[p].base` when nothing was ever taken);
 *   2. then entries of every OTHER player's `base` (ascending player index)
 *      whose `controllerId === p` (a recalled, controlled-not-owned Unit).
 *
 * With no control change the result is item-for-item identical to
 * `players[p].base`, so every consumer switched to it keeps the same ordering,
 * the same semantic hash and the same golden replay.
 *
 * It is a pure read: no state, no RNG, no mutation.
 */
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

/**
 * Every card physically in a Base that `playerId` currently CONTROLS, in the
 * deterministic order described above. Cards are returned by object identity;
 * the caller applies its own card-type / hidden filters (148.2: Gear live in
 * the same array and are not Units).
 */
export function baseCardsControlledBy(state: GameState, playerId: PlayerId): CardInstance[] {
  const out: CardInstance[] = [];
  const own = state.players[playerId];
  if (own !== undefined) {
    for (const card of own.base) {
      if (card.controllerId === playerId) out.push(card);
    }
  }
  for (const player of state.players) {
    if (player.id === playerId) continue;
    for (const card of player.base) {
      if (card.controllerId === playerId) out.push(card);
    }
  }
  return out;
}

/**
 * Units (148.2: `cardType === "Unit"`) a player controls in a Base — the
 * typed counterpart of `baseCardsControlledBy`, used by every "units in your
 * base" rule read.
 */
export function baseUnitsControlledBy(state: GameState, playerId: PlayerId): CardInstance[] {
  return baseCardsControlledBy(state, playerId).filter((card) => isUnitInstance(card));
}
