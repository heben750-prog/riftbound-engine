/**
 * P4 — move-to-destination family (prod-mv batch). New primitives live here so the shared Move
 * path (effects.ts) and the Move-destination enumeration (actions.ts) stay untouched.
 *
 * PRIMITIVE 1 — moveUnitToDestination: the validated door for "move this Unit to a chosen
 * Destination" by an effect (355.4 / 144). The Destination is an explicit argument ("base" or a
 * Battlefield index). The primitive does NOT move the Unit itself: it checks the Destination and
 * delegates to moveUnitByEffect (effects.ts), the single effect-Move entry, so leave-Location
 * cleanup, Contested evaluation, the `moved` record and the trigger pass all run through the
 * existing path. It never writes `zone` / `battlefieldIndex`.
 *
 * What the existing entry did NOT give a card: a structured outcome. moveUnitByEffect throws on an
 * unknown Battlefield and silently returns when a Unit cannot move to base (144.4.b). A card needs to
 * know which of those happened so its instruction can be logged and ignored (359.3.e.5), not guessed.
 *
 * Battlefields have no unit cap in the rules, so there is no "full Battlefield" refusal here.
 */
import { isUnitInstance } from "./unit-type.js";
import { findUnit, moveUnitByEffect } from "./effects.js";
import type { GameState } from "./types.js";
import { isBattlefieldIndex } from "./battlefield-slot.js";

/** A Move Destination (355.4): the Base, or a Battlefield index. */
export type MoveDestination = "base" | number;

/** Result of one Move attempt. A refused Move changes nothing. */
export type MoveOutcome =
  | { moved: true }
  | {
      moved: false;
      reason: "not-a-board-unit" | "invalid-destination" | "current-location" | "cannot-move-to-base";
    };

/**
 * Move the Unit `unitId` to `destination` as an effect Move (355.4). Validate-then-mutate:
 *  - the Unit must be a Unit on the Board (base or a Battlefield);
 *  - the Destination must be "base" or an existing Battlefield index;
 *  - the Destination must not be the Unit's current Location (355.4.a);
 *  - a Unit that cannot move to base stays where it is (144.4.b) — reported, not thrown.
 */
export function moveUnitToDestination(
  state: GameState,
  unitId: string,
  destination: MoveDestination,
): MoveOutcome {
  const unit = findUnit(state, unitId);
  if (unit === undefined || !isUnitInstance(unit) || (unit.zone !== "base" && unit.zone !== "battlefield")) {
    return { moved: false, reason: "not-a-board-unit" };
  }
  if (destination !== "base" && !isBattlefieldIndex(state, destination)) {
    return { moved: false, reason: "invalid-destination" };
  }
  const current = unit.zone === "base" ? "base" : unit.battlefieldIndex;
  // 355.4.a: a valid Move Destination is not the unit's current Location.
  if (current === destination) return { moved: false, reason: "current-location" };

  moveUnitByEffect(state, unitId, destination, "effectMove");

  // moveUnitByEffect returns without moving when "can't move to base" binds (144.4.b).
  const arrived =
    destination === "base"
      ? unit.zone === "base"
      : unit.zone === "battlefield" && unit.battlefieldIndex === destination;
  if (!arrived) return { moved: false, reason: "cannot-move-to-base" };
  return { moved: true };
}
