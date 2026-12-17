/**
 * Deadly Flourish — "Deal 3 to an enemy unit. When it dies this turn, play a Gold gear token
 * exhausted." (unl-073-219). Rule basis: core-20261009.
 *
 * Model (mirrors damage-kill-watch.ts, the Imperial Decree watch):
 *  - Creating the watch at resolution is the creation of a Delayed Triggered Ability (391.2,
 *    359.3.f.3.a). It is turn-scoped and expires in the Ending Phase Expiration Step (317.2.c).
 *    It is NOT stored in `PlayerState.delayedEffects` (that list is consumed at the Ending Step).
 *  - The watch is created BEFORE the damage is dealt, so a Unit that dies to that very damage
 *    (lethal damage is killed in Cleanup, 323.4) is still observed.
 *  - Trigger: the single death exit (effects.ts::killBoardCard) records a Unit death. A live
 *    watch whose target is that exact Board object queues ONE pending delayed-trigger entry
 *    (kind `goldTokenOnDeath`) and is consumed. A prevented/replaced death never reaches the
 *    exit, so it triggers nothing (370.1.a.1).
 *  - "it" is the Board object, not the instanceId alone: the watch carries the Unit's
 *    boardEntrySeq at creation, so a Unit that left and re-entered under the same instanceId
 *    is a different object and does not match (359.3.f.3.a, as Sanction does).
 *  - The trigger is finalized onto the Chain by the ordinary trigger pass and resolves through
 *    delayed-effect.ts::resolveDelayedEffect, which creates the Gold token for the caster (187.5).
 *
 * Storage: `GameState.deathWatches` (optional, deleted when empty — hash-neutral).
 */
import type { DeathRecord, DeathWatch, GameState, PlayerId, TriggerQueueEntry } from "./types.js";
import type { DelayedEffectRecord } from "./delayed-effect.js";
import { groupSimultaneousTriggers } from "./trigger-event-buffer.js";

/**
 * Create the watch for the CURRENT turn.
 * @returns the watch, or `undefined` once the Ending Step has begun (359.3.e.16: the
 *          Delayed Ability is not generated).
 */
export function addDeathWatch(
  state: GameState,
  input: {
    targetInstanceId: string;
    targetBoardEntrySeq?: number;
    sourceEntityId: string;
    sourceInstanceId: string;
    controller: PlayerId;
    cleanupReflexiveIndex?: number;
    onDeathAbilityIndex?: number;
  },
): DeathWatch | undefined {
  if (state.phase === "ending" && input.cleanupReflexiveIndex === undefined) return undefined;
  const watch: DeathWatch = {
    id: `dw-${state.turnCount}-${state.chainItemIdCounter}-${input.controller}`,
    targetInstanceId: input.targetInstanceId,
    ...(input.targetBoardEntrySeq !== undefined ? { targetBoardEntrySeq: input.targetBoardEntrySeq } : {}),
    sourceEntityId: input.sourceEntityId,
    sourceInstanceId: input.sourceInstanceId,
    controller: input.controller,
    createdTurn: state.turnCount,
    ...(input.cleanupReflexiveIndex !== undefined && { cleanupReflexiveIndex: input.cleanupReflexiveIndex }),
    ...(input.onDeathAbilityIndex !== undefined && { onDeathAbilityIndex: input.onDeathAbilityIndex }),
  };
  (state.deathWatches ??= []).push(watch);
  return watch;
}

/**
 * 317.2.c — drop every watch created on or before the turn now ending. Called from
 * turn.ts in the Ending Phase Expiration Step, beside clearDamageKillWatchesForTurn.
 */
export function clearDeathWatchesForTurn(state: GameState): void {
  const list = state.deathWatches;
  if (list === undefined) return;
  const kept = list.filter((w) => w.createdTurn > state.turnCount);
  if (kept.length === 0) delete state.deathWatches;
  else state.deathWatches = kept;
}

/**
 * Called from `killBoardCard` once a Unit has left the Board to Trash. Every live watch that names
 * this exact Board object queues its OWN pending trigger (each Deadly Flourish is a separate
 * delayed ability with its own caster, 391.2) and is consumed. Queues only; never finalizes or
 * resolves.
 *
 * @param boardEntrySeqAtDeath the Unit's boardEntrySeq read BEFORE the death reset clears it.
 */
export function queueDeathWatchTriggers(
  state: GameState,
  death: DeathRecord,
  boardEntrySeqAtDeath: number | undefined,
): void {
  const watches = state.deathWatches;
  if (watches === undefined || watches.length === 0) return;
  const matched = watches.filter(
    (w) =>
      w.createdTurn === state.turnCount &&
      w.targetInstanceId === death.instanceId &&
      (w.targetBoardEntrySeq === undefined || w.targetBoardEntrySeq === boardEntrySeqAtDeath),
  );
  if (matched.length === 0) return;
  // Consumed: a Unit dies once per Board object, so each watch fires at most once.
  const kept = watches.filter((w) => !matched.includes(w));
  if (kept.length === 0) delete state.deathWatches;
  else state.deathWatches = kept;
  const entries: TriggerQueueEntry[] = [];
  for (const watch of matched) {
    const abilityIndex = watch.onDeathAbilityIndex ?? watch.cleanupReflexiveIndex;
    if (abilityIndex !== undefined) {
      if (watch.onDeathAbilityIndex !== undefined || death.cause === "lethal-damage") entries.push({
        entityId: watch.sourceEntityId, instanceId: watch.sourceInstanceId, controllerId: watch.controller,
        abilityIndex, eventKind: "reflexive", pending: true,
      });
      continue;
    }
    const record: DelayedEffectRecord = {
      kind: "goldTokenOnDeath",
      sourceSpell: { entityId: watch.sourceEntityId, instanceId: watch.sourceInstanceId },
      controller: watch.controller,
      targetInstanceId: death.instanceId,
      createdSeq: state.chainItemIdCounter,
      when: "onDeath",
      scheduledTurn: state.turnCount,
    };
    entries.push({
      entityId: watch.sourceEntityId,
      instanceId: watch.sourceInstanceId,
      abilityIndex: -1,
      controllerId: watch.controller,
      eventKind: "delayedEffect",
      delayedEffect: record,
      pending: true,
    });
  }
  if (entries.length) {
    const queue = state.triggerQueue ??= [];
    groupSimultaneousTriggers(queue, [entries]);
    queue.push(...entries);
  }
}
