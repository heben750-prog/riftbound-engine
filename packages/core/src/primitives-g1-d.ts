/**
 * G1-D primitives — two location-scoped static readers, both read LIVE from the
 * Battlefield state (no field is stored in GameState):
 *
 *  - bandleTreeFacedownBonus: Bandle Tree (ogn-???) "You may hide an additional
 *    card here." — 107.3.b.1: the maximum occupancy of a Facedown Zone can
 *    increase. Consumed by hidden.ts::facedownCapacity.
 *  - maraiSpireRepeatReduction: Marai Spire "While you control this battlefield,
 *    friendly [Repeat] costs cost [1] less." — read by actions.ts::effectiveRepeatCost
 *    for every Repeat cost the controlling player pays (355.4 / 820.1).
 *
 * Imports are type-only so this module adds no dependency cycle.
 */
import type { GameState, PlayerId } from "./types.js";

export const BANDLE_TREE_ENTITY_ID = "Bandle Tree::Battlefield";
export const MARAI_SPIRE_ENTITY_ID = "Marai Spire::Battlefield";

/** 107.3.b.1: "You may hide an additional card here." — +1 Facedown Zone occupancy. */
export function bandleTreeFacedownBonus(battlefield: { readonly cardEntityId: string }): number {
  return battlefield.cardEntityId === BANDLE_TREE_ENTITY_ID ? 1 : 0;
}

/**
 * Marai Spire: 1 Energy off each friendly Repeat cost while the player controls
 * a Battlefield carrying Marai Spire. Returns 0 when no such Battlefield is
 * controlled by `playerId` (the opponent controlling it grants nothing).
 */
export function maraiSpireRepeatReduction(state: GameState, playerId: PlayerId): number {
  return state.battlefields.some(
    (bf) => bf.cardEntityId === MARAI_SPIRE_ENTITY_ID && bf.controllerId === playerId,
  )
    ? 1
    : 0;
}
