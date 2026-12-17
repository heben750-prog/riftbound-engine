/**
 * Ganking (Core Rules 2026-07-16, rule 810 / 144.4.c).
 *
 *  - 810      Ganking is a Passive Ability keyword, present on Units. It is
 *             functionally short for "I can move from battlefield to
 *             battlefield."
 *  - 144.4.c  Battlefield → Battlefield is a legal Standard Move destination
 *             ONLY for a Unit with [Ganking]. Base → Battlefield (144.4.a)
 *             and Battlefield → Base (144.4.b) never need it.
 *
 * This module owns the MOVE-LEG rule. The keyword PRESENCE read is
 * effects.ts::hasGanking — the single predicate for every source:
 *  1. printed [Ganking] on the CardInstance (`keywords`);
 *  2. granted [Ganking] in `grantedKeywords` (effects.ts::grantKeyword);
 *  3. a registered continuous grant whose condition holds right now
 *     (cards-mighty.ts — Fiora Victorious "While I'm [Mighty], I have
 *     [Ganking]");
 *  4. "[Level N][>] I have [Ganking]" (824) read live from the controller's XP;
 *  5. a Battlefield static aura ("Units here have [Ganking]", Windswept
 *     Hillock) — effects.ts::GANKING_BATTLEFIELD_ENTITY_IDS, read only while
 *     the Unit is at that Battlefield.
 *
 * actions.ts used to keep a private predicate that consulted only sources 1
 * and 4, so granted/continuous Ganking was invisible to move enumeration and
 * validation. Round 30 Stream C deletes that copy: both paths now call the
 * helpers below, which delegate to effects.ts::hasGanking. There is exactly
 * one implementation of "has Ganking" and exactly one implementation of
 * "may make a battlefield-to-battlefield Move".
 *
 * Evidence boundary (never silently approximated): "Skip the next time that
 * unit would move" (443) and multiplayer destination restrictions (447.2.a) // RULE-DELETED-IN-1.5: 待语义复核
 * are other mechanisms and are not implemented by this module.
 */
import { isUnitInstance } from "./unit-type.js";
import { NON_UNIT_TOKEN_SPECS } from "./token-specs.js";
import type { CardInstance, GameState } from "./types.js";
import { hasGanking as effectsHasGanking } from "./effects.js";

/**
 * 144.4.c: may this Unit make a Battlefield → Battlefield Standard Move?
 *
 * Pure permission read. It does NOT check "ready", phase, turn player or
 * closed states — those are separate costs/restrictions owned by
 * actions.ts::validateMoveUnitAction, which calls this only after the Unit is
 * known to be a ready Board Unit at a Battlefield.
 */
export function canMoveBattlefieldToBattlefield(
  state: GameState,
  unit: CardInstance,
  destination?: number,
): boolean {
  if (!isUnitInstance(unit)) return false;
  if (unit.zone !== "battlefield" || unit.battlefieldIndex === undefined) return false;
  const field = destination === undefined ? undefined : state.battlefields[destination];
  if (field && NON_UNIT_TOKEN_SPECS[field.cardEntityId]?.unitsMayMoveHereFromAnywhere) return true;
  return effectsHasGanking(state, unit);
}

/**
 * 144.4.c destinations for a Unit that is already at a Battlefield: every
 * OTHER Battlefield, in ascending index order, or [] without [Ganking].
 *
 * Used by move enumeration, and by validation through
 * `canMoveBattlefieldToBattlefield` (same predicate, so an offered action is
 * always valid).
 */
export function gankingBattlefieldDestinations(
  state: GameState,
  unit: CardInstance,
): number[] {
  const origin = unit.battlefieldIndex;
  const destinations: number[] = [];
  for (let index = 0; index < state.battlefields.length; index++) {
    if (index !== origin && canMoveBattlefieldToBattlefield(state, unit, index)) destinations.push(index);
  }
  return destinations;
}
