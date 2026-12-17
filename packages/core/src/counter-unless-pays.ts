/**
 * DIANA-R2 P2 — "Counter a spell unless its controller pays N" (counter-unless-pays).
 *
 * Printed (Hard Bargain, sfd-136-221): "[Reaction] … [Repeat] [2] … Counter a spell
 * unless its controller pays [2]."
 *
 * Rule basis:
 *  - 426.1 / 426.1.a: a Countered card or ability does nothing and is cleared from
 *    the chain (`effects.ts::counterChainItem`). A target that is already countered,
 *    or is "can't be countered" (426.1), is not changed and no choice is offered.
 *  - 426.3: the counter's target is a Chain Item, never a board object.
 *  - The "unless its controller pays" choice belongs to the TARGET spell's
 *    controller (the printed "its controller"), so that player answers. This is a
 *    decision of the spell's controller, not a payment by the counter's controller.
 *    text for an "unless" counter is not in the locked 20261009 collapsed rules
 *    (`grep unless` finds no counter-payment rule). The pause, the payer and the
 *    energy amount follow the printed card text; the pause keeps the counter on
 *    the Chain (same shape as pendingInstructionCost) with no separate Chain Item
 *    for the choice. If the owner rules otherwise, this module is the single place to change.
 *
 * Determinism: the pause is a plain state slot (`GameState.pendingCounterPayment`),
 * so the answer, and therefore whether the target is countered, is part of the
 * semantic hash and survives serialization.
 */
import type { ChainItem, GameState, PlayerId } from "./types.js";
import { counterChainItem } from "./effects.js";
import { protectedFromCounter } from "./protection.js";
import { payEnergy } from "./resources.js";

/**
 * Whether `playerId` can pay `energy` right now (203.1 / 163). Checked on a
 * scratch copy so a failed check cannot touch the real pools.
 */
export function canPayCounterEnergy(state: GameState, playerId: PlayerId, energy: number): boolean {
  if (energy <= 0) return true;
  const scratch = structuredClone(state.players[playerId]);
  return payEnergy(scratch, energy);
}

/**
 * Request the target spell's controller's answer to "unless its controller pays
 * `energy`" for the counter `counterItem`.
 *
 * Returns true when a pause was recorded (the caller must leave `counterItem` on
 * the Chain). Returns false when there was nothing to ask:
 *  - the target is no longer a live, uncountered Chain Item (426.1.a), or
 *    it is "can't be countered" (426.1): no change, no choice;
 *  - the target's controller cannot pay `energy`: the only legal answer would be
 *    decline, so the target is Countered at once (no meaningless question).
 */
export function requestCounterUnlessPays(
  state: GameState,
  targetChainItemId: string,
  counterItem: ChainItem,
  energy: number,
): boolean {
  const target = state.chain.find((c) => c.chainItemId === targetChainItemId);
  if (!target || target.status === "countered") return false;
  if (protectedFromCounter(state, target)) return false;

  if (!canPayCounterEnergy(state, target.controllerId, energy)) {
    counterChainItem(
      state,
      targetChainItemId,
      counterItem.chainItemId,
      counterItem.entityId,
      counterItem.controllerId,
    );
    return false;
  }

  state.pendingCounterPayment = {
    targetChainItemId,
    playerId: target.controllerId,
    counterChainItemId: counterItem.chainItemId,
    energy,
  };
  return true;
}

/**
 * Apply the target controller's answer to a recorded counter-unless-pays pause.
 * The caller has already validated the action (player, chainItemId, affordability)
 * and performs the energy payment. This function only clears the pause and, on
 * decline, Counters the target (426.1). It returns the target's chainItemId.
 */
export function clearCounterUnlessPays(
  state: GameState,
  pay: boolean,
): { targetChainItemId: string; countered: boolean } {
  const pending = state.pendingCounterPayment;
  if (pending === undefined) {
    throw new Error("clearCounterUnlessPays: no counter-unless-pays choice is pending");
  }
  delete state.pendingCounterPayment;
  if (pay) {
    return { targetChainItemId: pending.targetChainItemId, countered: false };
  }
  const counterItem = state.chain.find((c) => c.chainItemId === pending.counterChainItemId);
  if (!counterItem) {
    throw new Error(`clearCounterUnlessPays: counter chain item ${pending.counterChainItemId} vanished`);
  }
  const countered = counterChainItem(
    state,
    pending.targetChainItemId,
    counterItem.chainItemId,
    counterItem.entityId,
    counterItem.controllerId,
  );
  return { targetChainItemId: pending.targetChainItemId, countered };
}
