import type { GameState, PlayerId } from "./types.js";

/** Rule 331.1: the turn is in a Closed State iff a Chain exists. */
export function isClosedState(state: GameState): boolean {
  return state.chain.length > 0;
}

/** In a duel, the next player in turn order is the opponent. */
export function nextInTurnOrder(playerId: PlayerId, playerCount = 2): PlayerId {
  return ((playerId + 1) % playerCount) as PlayerId;
}
