/**
 * Control change of a NON-TOKEN card Unit (rules 182 / 183 / 188 / 458.1).
 *
 * The token twin is `tokens.ts::changeTokenControl`, which is left unchanged
 * (its "non-token is rejected" contract is pinned by round32-c-token-control).
 * This primitive is the ONE path that moves control of a card Unit; the card
 * consumers (Possession ogn-203-298, Conscription unl-140-219) call it and do
 * not write a parallel implementation.
 *
 * What changes:
 *  - The Unit leaves its Battlefield and `controllerId` becomes the new
 *    controller; `zone` becomes "base" (recall, 458.1: sending it to base is
 *    not a Move).
 *  - Physical storage: the Unit is placed in its OWNER's Base array, the same
 *    owner-keyed model `tokens.ts::changeTokenControl` and `gear.ts` recall use
 *    (R74/T7). Control is carried by `controllerId`, not by the array. See the
 *
 * What NEVER changes:
 *  - `ownerId` (183): ownership is independent of control.
 *  - The Unit's printed characteristics and instance identity (188).
 *
 * placed in the NEW controller's Base array, with `player.base` holding only
 * controlled-by-that-player instances. That contradicts the engine invariant
 * `invariants.ts` 056-ownership, which `invariants.test.ts` pins ("flags a base
 * unit owned by the opponent"), and the owner-keyed recall decision in
 * `gear.ts` (R74/T7). Changing that invariant would change an existing test's
 * meaning, which the project rules forbid, so this primitive keeps owner-keyed
 * storage and carries control in `controllerId`.
 *
 * Open risk of this choice: the printed "send it to your base" means the
 * CONTROLLER's Base, but the Unit's array position is the owner's. Any consumer
 * that reads `players[p].base` as "p's units" instead of by `controllerId` will
 * mis-attribute a controlled card Unit. The B5 suite pins the storage and the
 * invariant; it does not audit every reader.
 *
 * Failure is explicit and atomic: every precondition is checked BEFORE the
 * first mutation, so a rejected call leaves the state byte-identical. Anything
 * not modelled here throws `UnsupportedRule` instead of being silently skipped
 */
import { isUnitInstance } from "./unit-type.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { UnsupportedRule, applyContestedOnArrival } from "./effects.js";
import { findBoardCard, recallUnitToBase } from "./gear.js";
import { changeTokenControl, isTokenEntity } from "./tokens.js";

/** Options for `changeCardControl`. */
export interface ChangeCardControlOptions {
  /**
   * 458.1 — the instruction says "recall it" (Possession).
   * Takeover #1): the Unit stays on its Battlefield under the new controller and
   * Contested is evaluated for the arrival (190.3.a.2 / 450). A Unit taken this
   * way that finds no other enemy there is left to the Cleanup conquer path.
   */
  recall: boolean;
  /**
   * Human-readable source of the change, appended to the audit trace
   * (e.g. "Possession"). Never read by any rule; purely for replay/audit.
   */
  reason?: string;
}

export function enemyBattlefieldUnit(state: GameState, instanceId: string | undefined, player: PlayerId): CardInstance | undefined {
  const unit = instanceId === undefined ? undefined : findBoardCard(state, instanceId);
  return unit && isUnitInstance(unit) && !unit.hidden && unit.zone === "battlefield" &&
    unit.battlefieldIndex !== undefined && unit.controllerId !== player ? unit : undefined;
}

export function takeUnitControl(state: GameState, unit: CardInstance, player: PlayerId, options: ChangeCardControlOptions): boolean {
  return isTokenEntity(unit.entityId)
    ? changeTokenControl(state, unit, player, options)
    : changeCardControl(state, unit, player, options);
}

/**
 * Move CONTROL of a non-token Unit on a Battlefield to another player and
 * recall it to that player's Base (182 / 183 / 188 / 458.1).
 *
 * @returns true when the control change was applied.
 * @throws UnsupportedRule for every case not modelled, before any mutation:
 *         a token (use `changeTokenControl`), a non-Unit (Gear / Spell), a
 *         hidden or Champion Zone card, a Unit already in a Base, a Unit not on
 *         a Battlefield, an illegal
 *         new controller, and a Unit the new controller already controls.
 */
export function changeCardControl(
  state: GameState,
  card: CardInstance,
  newControllerId: PlayerId,
  options: ChangeCardControlOptions,
): boolean {
  // ── Validate (no mutation, no RNG) ──────────────────────────────
  if (typeof options.recall !== "boolean") {
    throw new UnsupportedRule("458.1", `changeCardControl: recall must be an explicit boolean`);
  }
  if (isTokenEntity(card.entityId)) {
    throw new UnsupportedRule(
      "188",
      `changeCardControl: ${card.instanceId} is a token; token control goes through tokens.ts::changeTokenControl`,
    );
  }
  if (!isUnitInstance(card)) {
    throw new UnsupportedRule(
      "188",
      `changeCardControl: ${card.instanceId} is a ${card.cardType}; only a Unit's control can change here`,
    );
  }
  if (card.hidden) {
    throw new UnsupportedRule(
      "188",
      `changeCardControl: ${card.instanceId} is a hidden (facedown) card; it is not a legal Unit target (355.9.a.3)`,
    );
  }
  if (card.zone === "championZone") {
    throw new UnsupportedRule(
      "188",
      `changeCardControl: ${card.instanceId} is in a Champion Zone (Non-Board); control can only change for a Battlefield Unit`,
    );
  }
  // Locate by OBJECT IDENTITY on a Battlefield. A Unit already in a Base (or
  // off the Board) is not a Battlefield target for "take control of it and
  // recall it".
  for (const player of state.players) {
    if (player.base.includes(card)) {
      throw new UnsupportedRule(
        "188",
        `changeCardControl: ${card.instanceId} is already in a Base; only a Unit at a Battlefield can be taken`,
      );
    }
  }
  let battlefieldIndex = -1;
  for (let b = 0; b < state.battlefields.length; b++) {
    const index = state.battlefields[b]!.units.indexOf(card);
    if (index >= 0) {
      battlefieldIndex = b;
      break;
    }
  }
  if (battlefieldIndex < 0) {
    throw new UnsupportedRule(
      "188",
      `changeCardControl: ${card.instanceId} is not on a Battlefield (not on the Board exactly once)`,
    );
  }
  if (newControllerId !== 0 && newControllerId !== 1) {
    throw new UnsupportedRule(
      "182",
      `changeCardControl: newControllerId ${String(newControllerId)} is not a legal player (182)`,
    );
  }
  const newController = state.players[newControllerId];
  if (newController === undefined || newController.id !== newControllerId) {
    throw new UnsupportedRule(
      "182",
      `changeCardControl: state has no player ${String(newControllerId)} (182)`,
    );
  }
  if (card.controllerId === newControllerId) {
    throw new UnsupportedRule(
      "188",
      `changeCardControl: ${card.instanceId} is already controlled by player ${newControllerId}; a friendly Unit is not a legal target`,
    );
  }
  // ── Mutate (every precondition has passed) ──────────────────────
  const previousControllerId = card.controllerId;
  if (options.recall === false) {
    // M4 / D12: control transfer only — the Unit stays at its Battlefield.
    card.controllerId = newControllerId;
    // 190.3.a.2 / 450: other enemies of the new controller here => Contested,
    // the new controller is the attacker.
    applyContestedOnArrival(state, battlefieldIndex, newControllerId);
    const noRecallSuffix = options.reason === undefined ? "" : ` ${options.reason}`;
    state.resolutionTraces.push(
      `card-control-change:${card.entityId}/${card.instanceId} p${previousControllerId}->p${newControllerId} owner p${card.ownerId} stays at battlefield ${battlefieldIndex}${noRecallSuffix} (188/182/183; no recall; contested 190.3.a.2)`,
    );
    return true;
  }
  recallUnitToBase(state, card);
  card.controllerId = newControllerId;

  const suffix = options.reason === undefined ? "" : ` ${options.reason}`;
  state.resolutionTraces.push(
    `card-control-change:${card.entityId}/${card.instanceId} p${previousControllerId}->p${newControllerId} owner p${card.ownerId} from battlefield ${battlefieldIndex}${suffix} (188/182/183/458.1; recall is not a move)`,
  );
  return true;
}
