/**
 * R85 — Opponent Move Choice primitive (Angler Wyrm: "[T]: Choose an opponent.
 * They must move a unit they control to my battlefield.").
 *
 * Who decides: the CHOSEN OPPONENT picks which of THEIR units moves — never the
 * activator. Candidates are only the chooser's own controlled, face-up Units
 * (base or battlefield) whose current Location is not the destination
 * (355.4.a). The move itself runs through the existing effect-move primitive
 * `moveUnitByEffect` (no Exhaust, no phase check), so Contested/Showdown
 * handling is unchanged.
 *
 * Explicit non-goals (kept out so nothing is faked):
 *   - No new GameState field and no new Action union member. This module is the
 *     stateless decision core: enumeration, validation, application. Wiring it
 *     to a pause (pending choice) on the Chain is a follow-up and must reuse an
 *     existing pending structure.
 *   - No card is registered here; Angler Wyrm keeps its BLOCKED note until the
 *     pending wiring lands.
 *   - A rejected/illegal choice is refused as-is (state untouched), never
 *     auto-corrected to another unit.
 */

import { isUnitInstance } from "./unit-type.js";
import { moveUnitByEffect } from "./effects.js";
import type { ChooseOpponentMoveAction } from "./types.js";
import { resolveNewestFinalized } from "./timing.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";

/** One legal answer of the chosen opponent. */
export interface OpponentMoveChoice {
  /** The player who must move a unit (the chosen opponent). */
  chooser: PlayerId;
  /** The chooser's own unit to move. */
  unitInstanceId: string;
  /** The destination battlefield (the activator's battlefield). */
  battlefieldIndex: number;
}

export type OpponentMoveValidation = { valid: true } | { valid: false; error: string };

/** The opponent of `activator` (duel: the single other player). */
export function opponentOf(activator: PlayerId): PlayerId {
  return (1 - activator) as PlayerId;
}

/**
 * Angler Wyrm's printed destination is "MY battlefield" — the Battlefield the
 * source Unit is at, chosen by the game rather than by the opponent. Returns
 * that index, or `undefined` when the source is not at a Battlefield (at Base
 * or off the Board), in which case the ability has no destination and must not
 * be offered. The opponent still chooses WHICH unit moves (204.3); it never
 * chooses WHERE — that would be a different clause.
 */
export function opponentMoveDestinationFor(
  state: GameState,
  sourceInstanceId: string,
): number | undefined {
  for (const bf of state.battlefields) {
    for (const unit of bf.units) {
      if (unit.instanceId === sourceInstanceId && unit.zone === "battlefield") {
        return unit.battlefieldIndex;
      }
    }
  }
  return undefined;
}

/** Face-up Units `chooser` controls that may legally be moved to `battlefieldIndex`. */
export function opponentMoveCandidates(
  state: GameState,
  chooser: PlayerId,
  battlefieldIndex: number,
): CardInstance[] {
  if (state.battlefields[battlefieldIndex] === undefined) return [];
  const out: CardInstance[] = [];
  const consider = (u: CardInstance): void => {
    if (u.controllerId !== chooser || !isUnitInstance(u) || u.hidden) return;
    // 355.4.a: the destination must not be the unit's current Location.
    if (u.zone === "battlefield" && u.battlefieldIndex === battlefieldIndex) return;
    out.push(u);
  };
  for (const player of state.players) for (const u of player.base) consider(u);
  for (const bf of state.battlefields) for (const u of bf.units) consider(u);
  return out;
}

/**
 * Choices offered to `chooser`. Empty when there is no movable unit: the
 * action must then not be offered at all (no fabricated "skip").
 */
export function enumerateOpponentMoveChoices(
  state: GameState,
  chooser: PlayerId,
  battlefieldIndex: number,
): OpponentMoveChoice[] {
  return opponentMoveCandidates(state, chooser, battlefieldIndex).map((u) => ({
    chooser,
    unitInstanceId: u.instanceId,
    battlefieldIndex,
  }));
}

/** Whether the chosen opponent has a move to perform at resolution. */
export function canOfferOpponentMove(
  state: GameState,
  activator: PlayerId,
  battlefieldIndex: number,
): boolean {
  return opponentMoveCandidates(state, opponentOf(activator), battlefieldIndex).length > 0;
}

/**
 * The Angler Wyrm shape as ONE decision: the destination is the activator's
 * own Battlefield (the source's), the chooser is the chosen opponent. `null`
 * when the source is not at a Battlefield. The move candidates matter at resolution.
 */
export function offerOpponentMoveForSource(
  state: GameState,
  activator: PlayerId,
  sourceInstanceId: string,
): { chooser: PlayerId; battlefieldIndex: number } | null {
  const battlefieldIndex = opponentMoveDestinationFor(state, sourceInstanceId);
  if (battlefieldIndex === undefined) return null;
  const chooser = opponentOf(activator);
  return { chooser, battlefieldIndex };
}

/** Pure validation; never mutates. */
export function validateOpponentMoveChoice(
  state: GameState,
  activator: PlayerId,
  choice: OpponentMoveChoice,
): OpponentMoveValidation {
  if (choice.chooser === activator) {
    return { valid: false, error: "the chooser must be an opponent, not the activating player" };
  }
  if (choice.chooser !== opponentOf(activator)) {
    return { valid: false, error: `player ${String(choice.chooser)} is not the chosen opponent` };
  }
  if (state.battlefields[choice.battlefieldIndex] === undefined) {
    return { valid: false, error: `invalid destination battlefield ${String(choice.battlefieldIndex)}` };
  }
  const candidates = opponentMoveCandidates(state, choice.chooser, choice.battlefieldIndex);
  if (candidates.length === 0) {
    return { valid: false, error: "the chosen opponent controls no unit that can be moved there" };
  }
  if (!candidates.some((u) => u.instanceId === choice.unitInstanceId)) {
    return { valid: false, error: `unit ${choice.unitInstanceId} is not a legal unit for the chooser to move` };
  }
  return { valid: true };
}

/**
 * Apply the opponent's choice. An illegal choice throws and leaves the state
 * untouched (validation runs before any mutation).
 */
export function applyOpponentMoveChoice(
  state: GameState,
  activator: PlayerId,
  choice: OpponentMoveChoice,
): void {
  const check = validateOpponentMoveChoice(state, activator, choice);
  if (!check.valid) throw new Error(`applyOpponentMoveChoice: ${check.error}`);
  moveUnitByEffect(state, choice.unitInstanceId, choice.battlefieldIndex, "effectMove", choice.chooser, activator);
}

/**
 * R85 — Angler Wyrm: open the "the chosen opponent moves a unit" pause. It
 * REUSES `pendingDiscard` (kind "opponentMove") so no GameState field is added;
 * `playerId` is the OPPONENT who must answer. Returns false (and opens nothing)
 * when the opponent has no movable unit — the ability is then not offered
 * (requirement 3: never a fabricated skip).
 */
export function beginOpponentMove(
  state: GameState,
  chainItemId: string,
  activator: PlayerId,
  battlefieldIndex: number,
  sourceInstanceId: string,
): boolean {
  if (state.pendingDiscard !== undefined) {
    throw new Error(`opponentMove: a pause is already pending on ${state.pendingDiscard.chainItemId}`);
  }
  if (!canOfferOpponentMove(state, activator, battlefieldIndex)) return false;
  state.pendingDiscard = {
    chainItemId,
    playerId: opponentOf(activator),
    remaining: 1,
    picked: [],
    kind: "opponentMove",
    opponentMove: { activatorId: activator, battlefieldIndex, sourceInstanceId },
  };
  return true;
}

/**
 * R85 — validate the chosen opponent's answer. Only the named opponent may
 * answer, only for the paused Chain Item, and only with one of THEIR legal
 * units (`opponent-move.ts` decides legality; never auto-corrected).
 */
export function validateOpponentMoveAnswer(
  state: GameState,
  action: ChooseOpponentMoveAction,
): { valid: true } | { valid: false; error: string } {
  const pending = state.pendingDiscard;
  if (pending?.kind !== "opponentMove" || pending.opponentMove === undefined) {
    return { valid: false, error: "No opponent movement is pending (204.3)" };
  }
  if (pending.chainItemId !== action.chainItemId) {
    return { valid: false, error: `The pending opponent movement belongs to chain item ${pending.chainItemId}` };
  }
  if (pending.playerId !== action.player) {
    return { valid: false, error: `Only player ${pending.playerId} (the chosen opponent) may answer` };
  }
  const check = validateOpponentMoveChoice(state, pending.opponentMove.activatorId, {
    chooser: action.player,
    unitInstanceId: action.instanceId,
    battlefieldIndex: pending.opponentMove.battlefieldIndex,
  });
  if (!check.valid) return { valid: false, error: check.error };
  return { valid: true };
}

/** R85 — apply the answer: move through `opponent-move.ts`, close the pause. */
export function applyOpponentMoveAnswer(state: GameState, action: ChooseOpponentMoveAction): void {
  const check = validateOpponentMoveAnswer(state, action);
  if (!check.valid) throw new Error(`chooseOpponentMove: ${check.error}`);
  const pending = state.pendingDiscard!;
  const info = pending.opponentMove!;
  applyOpponentMoveChoice(state, info.activatorId, {
    chooser: action.player,
    unitInstanceId: action.instanceId,
    battlefieldIndex: info.battlefieldIndex,
  });
  delete state.pendingDiscard;
  const item = state.chain.find((entry) => entry.chainItemId === action.chainItemId);
  if (item === undefined) {
    throw new Error(`chooseOpponentMove: chain item ${action.chainItemId} vanished`);
  }
  item.opponentMoveAnswered = true;
  // Resume the paused resolution through the ONE resolver (timing.ts).
  resolveNewestFinalized(state);
}
