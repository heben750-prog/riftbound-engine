/**
 * Imperial Decree — "[Action] When any unit takes damage this turn, kill it."
 * (ogn-221-298). Rule basis: core-20261009.
 *
 * Model (decided, not approximated):
 *  - Creating the watch at resolution is the creation of a Delayed Triggered Ability
 *    (391.2, 359.3.f.3.a: the Delayed Ability exists from resolution to end of turn).
 *    The watch is turn-scoped and expires in the Ending Phase Expiration Step (317.2.c).
 *    It is NOT stored in `PlayerState.delayedEffects`: that list is consumed wholesale at
 *    the Ending Step (delayed-effect.ts::enqueueDelayedEffects) and would fire there.
 *  - Trigger: a damage event that leaves a Board Unit with damage (damage > 0 is applied,
 *    i.e. after Prevent/Double, 437/438). A 0-damage event, or one prevented in full, does
 *    not reach `markDamage` with a positive amount and therefore triggers nothing.
 *  - The trigger is queued as a PENDING delayed-trigger entry (kind `killDamagedUnit`) and is
 *    finalized onto the Chain by the ordinary trigger pass; it resolves through
 *    delayed-effect.ts::resolveDelayedEffect, which calls the single kill exit
 *    (destroyUnitEffect -> killBoardCard, so the 370 replacement window still applies).
 *  - Timing: the kill is NOT a replacement for the damage. The damage lands first (it is
 *    marked in markDamage); the kill is a later Chain item. Prevention/Double act before
 *    the mark, so a prevented event never reaches the trigger at all.
 *  - Several live watches: one trigger per damage event per target. Each additional watch
 *    would only produce a second kill of the same already-dead object, which 359.3.e.5
 *    ignores; queueing one entry avoids a pointless ordering prompt for the controller
 *    (D10 path in triggers.ts) and yields the identical state.
 *  - A unit that is already dead when the trigger resolves: Ignored (359.3.e.5), no throw.
 *
 * Storage: `GameState.damageKillWatches` (optional, deleted when empty — hash-neutral).
 */
import { isUnitInstance } from "./unit-type.js";
import type { CardInstance, DamageKillWatch, GameState, PlayerId, TriggerQueueEntry } from "./types.js";
import type { DelayedEffectRecord } from "./delayed-effect.js";
import { currentBoardEntry } from "./board-entry.js";

/**
 * Create the watch for the CURRENT turn.
 * @returns the watch, or `undefined` once the Ending Step has begun (359.3.e.16: the
 *          Delayed Ability is not generated).
 */
export function addDamageKillWatch(
  state: GameState,
  input: { sourceEntityId: string; sourceInstanceId: string; controller: PlayerId; target?: CardInstance },
): DamageKillWatch | undefined {
  if (state.phase === "ending") return undefined; // 359.3.e.16
  const id = `dkw-${state.turnCount}-${state.chainItemIdCounter}-${input.controller}`;
  const watch: DamageKillWatch = {
    id,
    sourceEntityId: input.sourceEntityId,
    sourceInstanceId: input.sourceInstanceId,
    controller: input.controller,
    ...(input.target && { nextDamageTo: { instanceId: input.target.instanceId, boardObjectKey: input.target.boardObjectKey ??= id } }),
    createdTurn: state.turnCount,
  };
  (state.damageKillWatches ??= []).push(watch);
  return watch;
}

/**
 * 317.2.c — drop every watch created on or before the turn now ending. Called from
 * turn.ts in the Ending Phase Expiration Step, beside clearDamageModifiersForTurn.
 */
export function clearDamageKillWatchesForTurn(state: GameState): void {
  const list = state.damageKillWatches;
  if (list === undefined) return;
  const kept = list.filter((w) => w.createdTurn > state.turnCount);
  if (kept.length === list.length) return;
  if (kept.length === 0) delete state.damageKillWatches;
  else state.damageKillWatches = kept;
}

/**
 * Called by `markDamage` (effects.ts) for every positive damage write. If a live watch
 * exists and the damaged object is a Board Unit, queue ONE pending kill trigger for it
 * (unless one is already pending for that unit). Queues only; never finalizes or resolves.
 */
export function queueDamageKillTriggers(state: GameState, card: CardInstance): void {
  const watches = state.damageKillWatches;
  if (watches === undefined || watches.length === 0) return;
  // 418 / 355.9.a.1: a Board Unit. Champions (Legend), Gear, facedown hidden cards and
  // anything off the Board are not "a unit on the Board" for this trigger.
  if (!isUnitInstance(card) || card.hidden === true) return;
  if (card.zone !== "battlefield" && card.zone !== "base") return;
  const live = watches.filter((w) => w.createdTurn === state.turnCount);
  const matched = live.filter(watch => watch.nextDamageTo?.instanceId === card.instanceId && watch.nextDamageTo.boardObjectKey === card.boardObjectKey);
  for (const watch of matched) queueKill(state, card, watch);
  if (matched.length) {
    const remaining = watches.filter(watch => !matched.includes(watch));
    if (remaining.length) state.damageKillWatches = remaining;
    else delete state.damageKillWatches;
  }
  const watch = live.find(watch => !watch.nextDamageTo);
  if (watch === undefined) return;
  const queue = state.triggerQueue ?? [];
  const alreadyPending = queue.some(
    (e) =>
      e.pending &&
      e.delayedEffect?.kind === "killDamagedUnit" &&
      e.delayedEffect.sourceSpell.entityId === watch.sourceEntityId &&
      e.delayedEffect.targetInstanceId === card.instanceId,
  );
  if (alreadyPending) return;
  queueKill(state, card, watch);
}

function queueKill(state: GameState, card: CardInstance, watch: DamageKillWatch): void {
  const record: DelayedEffectRecord = {
    kind: "killDamagedUnit",
    sourceSpell: { entityId: watch.sourceEntityId, instanceId: watch.sourceInstanceId },
    controller: watch.controller,
    targetInstanceId: card.instanceId,
    ...(watch.nextDamageTo ? { targetBoardObjectKey: watch.nextDamageTo.boardObjectKey }
      : { targetBoardEntrySeq: currentBoardEntry(state, card) }),
    createdSeq: state.chainItemIdCounter,
    when: "onDamage",
    scheduledTurn: state.turnCount,
  };
  const entry: TriggerQueueEntry = {
    entityId: watch.sourceEntityId,
    instanceId: watch.sourceInstanceId,
    abilityIndex: -1,
    controllerId: watch.controller,
    eventKind: "delayedEffect",
    delayedEffect: record,
    pending: true,
  };
  (state.triggerQueue ??= []).push(entry);
}
