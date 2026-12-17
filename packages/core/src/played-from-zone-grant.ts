/**
 * PLAYED-FROM-ZONE — the zone a Unit is played from, and the static grant that reads it.
 *
 * Implementation shape (derived, not stored):
 *  - Every play path already knows the zone it takes the Unit from (hand / Champion Zone in
 *    actions.ts; Trash in play-from-trash.ts; Main Deck / Banishment / Trash in play-from-zone.ts).
 *    That zone is passed to the predicates below AT THE MOMENT OF THE PLAY. Nothing is written to
 *    a board object, so no new state field exists and no semantic hash input moves.
 *  - The zone is not needed afterwards: Accelerate has no function on the Board (805.3), and the
 *    entry state it produces is recorded by the existing `paidAccelerate` entry fact (805.6).
 *
 * Consumer: Rek'Sai - Breacher (sfd-029-221). Printed: "Friendly units played from anywhere other
 * than a player's hand have [Accelerate]."
 *
 * Rule basis (core-20261009):
 *  - 805.1.b: Accelerate is "you may pay [1][C] as an additional cost. If you do, I enter ready."
 *  - 805.1.b.1 / 805.1.b.2: the Power portion matches one of the unit's Domains; a domainless unit
 *    pays it with [A] (Power of any Domain). The payable CostSpec is built from the unit's domains.
 *  - 805.2 / 355.1.a: the optional cost is paid as the unit is played (same payment step).
 *  - 805.4: multiple instances of Accelerate are redundant. A unit that already prints Accelerate
 *    keeps its printed cost and the grant adds nothing (no doubled cost, no second entry fact).
 *  - 805.6: a paid Accelerate is a delayed replacement: the unit enters ready.
 *  - 805.5 / 805.3: Accelerate is a characteristic of the unit; it has no function once on the Board.
 *
 * Breacher's continuous grant requires its presence on the Board and a non-hand origin.
 * A one-play Accelerate entitlement belongs to the playing player and applies across origins.
 */
import type { CardInstance, GameState, PlayerId } from "./types.js";
import type { CostSpec } from "./carddefs.js";
import { accelerateCostOf } from "./accelerate.js";
import { nextPlayEffects } from "./next-play-entitlement.js";

/** The zone a Unit is played from, at the moment of the play. */
export type PlayedFromZone = "hand" | "championZone" | "trash" | "banishment" | "mainDeck" | "facedown";

export const REKSAI_BREACHER_ENTITY_ID = "RekSai Breacher::Unit";

/** True iff a Rek'Sai Breacher controlled by `playerId` is on the Board (Base or a Battlefield). */
export function rekSaiBreacherOnBoardFor(state: GameState, playerId: PlayerId): boolean {
  const player = state.players[playerId];
  if (player === undefined) return false;
  const onBase = player.base.some(
    (c) => c.entityId === REKSAI_BREACHER_ENTITY_ID && c.controllerId === playerId,
  );
  if (onBase) return true;
  return state.battlefields.some((bf) =>
    bf.units.some((c) => c.entityId === REKSAI_BREACHER_ENTITY_ID && c.controllerId === playerId),
  );
}

/**
 * The grant applies to this Unit as a play by `playerId` from a non-hand zone, with no printed
 * Accelerate (805.4). Pure read; never writes state.
 */
export function grantsAccelerateOnNonHandPlay(state: GameState, card: CardInstance, playerId: PlayerId): boolean {
  if (card.cardType !== "Unit") return false;
  if (accelerateCostOf(card.entityId) !== undefined) return false; // 805.4: printed one already applies
  return rekSaiBreacherOnBoardFor(state, playerId);
}

/** The one-play grant applies in every source zone. Breacher's continuous grant excludes the hand. */
export function grantsAccelerateOnPlay(
  state: GameState,
  card: CardInstance,
  playedFrom: PlayedFromZone,
  playerId: PlayerId,
): boolean {
  if (card.cardType === "Unit" && nextPlayEffects(state, playerId, "Unit").some(effect => effect.accelerate)) return true;
  if (playedFrom === "hand") return false;
  return grantsAccelerateOnNonHandPlay(state, card, playerId);
}

/**
 * The payable cost of the granted Accelerate for this unit (805.1.b): 1 Energy + 1 Power, the Power
 * of one of the unit's Domains (805.1.b.1), or [A] when the unit is domainless (805.1.b.2).
 */
export function grantedAccelerateCost(card: Pick<CardInstance, "domains">): CostSpec {
  const domains = (card.domains ?? []).filter(domain => domain !== "Colorless");
  if (domains.length === 0) {
    return { energy: 1, powerAmount: 1, powerDomain: "Universal" };
  }
  return {
    energy: 1,
    powerAmount: 1,
    powerDomain: domains[0]!,
    ...(domains.length > 1 ? { powerDomains: [...domains] } : {}),
  };
}

/** The granted Accelerate cost for a non-hand play, or undefined when the grant does not apply. */
export function grantedAccelerateCostFor(
  state: GameState,
  card: CardInstance,
  playedFrom: PlayedFromZone,
  playerId: PlayerId,
): CostSpec | undefined {
  if (!grantsAccelerateOnPlay(state, card, playedFrom, playerId)) return undefined;
  const printed = accelerateCostOf(card.entityId);
  return printed ? { energy: printed.energy, powerAmount: 1, powerDomain: printed.powerDomain } : grantedAccelerateCost(card);
}

/**
 * The single truth for "what [Accelerate] cost does this play offer": the printed cost (805.1) if
 * the unit prints the keyword, else the granted cost for a non-hand play. Printed-first keeps the
 * existing printed cost when a grant overlaps it.
 */
export function accelerateCostForPlay(
  state: GameState,
  card: CardInstance,
  playedFrom: PlayedFromZone,
  playerId: PlayerId,
): CostSpec | undefined {
  const printed = accelerateCostOf(card.entityId);
  if (printed !== undefined) return { energy: printed.energy, powerAmount: 1, powerDomain: printed.powerDomain };
  return grantedAccelerateCostFor(state, card, playedFrom, playerId);
}
