/**
 * M2 — death-batch hook (extra-trigger sources, 383.2.c.2 / 383.2.c.3, 370.1.a.2).
 *
 * `effects.ts::killBoardCard` and `gear.ts::killGear` both sit BELOW
 * `triggers.ts` in the import graph (triggers imports them), so they cannot
 * import the extra-trigger snapshotter directly. `triggers.ts` registers its
 * snapshotter here at module load; the kill sites call `noteDeathBatchStart`
 * BEFORE the dying permanent leaves the Board and store the returned sources on
 * their own death record.
 *
 * BATCH LIFECYCLE (370.1.a.2 — deaths are simultaneous only when they result
 * from the same Game Action or change in state):
 *  - A batch is OPENED by `withDeathBatch(state, fn)` around one Game Action
 *    (one multi-target Kill instruction, one combat damage step) or one Cleanup.
 *    Every death produced inside `fn` shares ONE snapshot, taken at the first
 *    death: a source that dies in the same batch still counts for its siblings
 *  - A kill with NO open scope is its own Game Action: it takes a fresh
 *    snapshot and never inherits one from an earlier kill. Serial kills
 *    (e.g. "kill a friendly unit. If you do, kill an enemy unit") are two batches,
 *    even when no trigger drain happened in between.
 *  - A batch CLOSES when its scope returns; nothing outlives it. The snapshot
 *    lives on each death record (`DeathRecord.extraSources`, pending Gear
 *    `died` events), so the drain never has to guess which batch a death
 *    belonged to.
 *
 * Deterministic: the only module state is the registered snapshotter; the
 */
import { attachedEffectText } from "./copyable-keywords.js";
import { getCardDefinition } from "./carddefs.js";
import { isFaceUpUnit } from "./unit-type.js";
import type {
  CardInstance, BoardUnitLocationSnapshot,
  DeathRecord,
  ExtraTriggerSourceSnapshot,
  GameState,
} from "./types.js";
import type { TriggerEvent } from "./triggers.js";

export function grantedDeathknells(state: GameState, source: CardInstance, event: Extract<TriggerEvent, { kind: "died" }>) {
  if (source.hidden) return [];
  const copied = attachedEffectText(state, source).flatMap(record => {
    const entityId = record.traits.rulesEntityId!;
    return (getCardDefinition(entityId)?.triggeredAbilities ?? []).flatMap((ability, abilityIndex) =>
      ability.when === "died" && (!ability.condition || ability.condition(state, source, event))
        ? [{ entityId, instanceId: source.instanceId, abilityIndex, effectTextSourceId: record.targetInstanceId }] : []);
  });
  return [...copied, ...(source.grantedAbilities ?? []).flatMap(grant => {
    if (grant.kind !== "triggered" || grant.timing !== "died" || typeof grant.runtime !== "object") return [];
    const { abilityIndex } = grant.runtime;
    const ability = getCardDefinition(grant.sourceEntityId)?.triggeredAbilities?.[abilityIndex];
    if (ability?.when !== "died" || ability.keyword !== "deathknell") throw new Error(`Invalid granted Deathknell: ${grant.sourceEntityId}#${abilityIndex}`);
    if (ability.condition && !ability.condition(state, source, event)) return [];
    return [{ entityId: grant.sourceEntityId, instanceId: source.instanceId, abilityIndex }];
  })];
}

export function diedEventOf(death: DeathRecord): Extract<TriggerEvent, { kind: "died" }> {
  return {
    kind: "died", sourceInstanceId: death.instanceId, entityId: death.entityId,
    ...(death.copiedRulesEntityId !== undefined && { copiedRulesEntityId: death.copiedRulesEntityId }),
    playerId: death.controllerId, ownerId: death.ownerId, zone: "none", zoneAtDeath: death.zoneAtDeath,
    ...(death.battlefieldIndex !== undefined && { battlefieldIndex: death.battlefieldIndex }),
    ...(death.extraSources && { extraSources: death.extraSources }),
    ...(death.diedAlone && { diedAlone: true }),
    ...(death.wasMighty && { wasMighty: true }),
    ...(death.wasEmpowered && { wasEmpowered: true }),
    ...((death.wasInCombat || death.cause === "combat-damage") && { wasInCombat: true }),
    ...(death.wasBuffed && { wasBuffed: true }),
    ...(death.appendedAbilities && { appendedAbilities: death.appendedAbilities }),
  };
}

type DeathBatchSnapshotter = (state: GameState) => ExtraTriggerSourceSnapshot[] | undefined;

let snapshotter: DeathBatchSnapshotter | undefined;

export function registerDeathBatchSnapshotter(fn: DeathBatchSnapshotter): void {
  snapshotter = fn;
}

/**
 * Run `fn` as ONE death batch (370.1.a.2). A nested scope is its own batch: the
 * outer batch is saved and restored, so a Cleanup inside a Game Action never
 * merges its deaths into that action's snapshot.
 */
export function withDeathBatch<T>(state: GameState, fn: () => T, batch: NonNullable<GameState["deathBatch"]> = {}): T {
  const outer = state.deathBatch;
  state.deathBatch = batch;
  try {
    return fn();
  } finally {
    if (outer === undefined) delete state.deathBatch;
    else state.deathBatch = outer;
  }
}

/**
 * Called by the kill sites before the dying permanent is removed from the Board.
 * Returns the extra-trigger sources the dying permanent's death must carry, or
 * `undefined` when no source is on the Board for that batch.
 */
export function noteDeathBatchStart(state: GameState): ExtraTriggerSourceSnapshot[] | undefined {
  const batch = state.deathBatch;
  if (batch === undefined) return snapshotter?.(state);
  if (!batch.snapshotted) {
    batch.snapshotted = true;
    batch.extraSources = snapshotter?.(state);
    // R87 — 740.2.a: the Board's Units are captured at the SAME instant as
    // the extra sources, before the first of this batch's deaths leaves the
    // Board. Only Units with a controller are recorded: "friendly" (740.1.a)
    // is a relation between controllers, and a Battlefield / unzoned object
    // can never be another Unit's sibling.
    batch.boardUnits = snapshotBoardUnits(state);
  }
  return batch.extraSources;
}

/**
 * R87 — every Board Unit's controller + location, in a deterministic order:
 * player index, then that player's Base, then Battlefields by index. Used by
 * `noteDeathBatchStart` (740.2.a) and by the "alone" reader below.
 */
export function snapshotBoardUnits(state: GameState): BoardUnitLocationSnapshot[] {
  const out: BoardUnitLocationSnapshot[] = [];
  const push = (
    units: readonly CardInstance[],
    zone: "base" | "battlefield",
    battlefieldIndex?: number,
  ): void => {
    for (const unit of units) {
      if (!isFaceUpUnit(unit)) continue;
      out.push({
        instanceId: unit.instanceId,
        controllerId: unit.controllerId,
        zone,
        ...(battlefieldIndex === undefined ? {} : { battlefieldIndex }),
      });
    }
  };
  for (const player of state.players) push(player.base, "base");
  for (let i = 0; i < state.battlefields.length; i++) {
    push(state.battlefields[i]!.units, "battlefield", i);
  }
  return out;
}

/**
 * R87 — 740.2.a: "A unit is alone when there are no other friendly units at
 * the same location." Friendly is 740.1.a (same controller — teams are not
 * modelled, so "teammate" reduces to "same controller"). `location` is the
 * dying permanent's own location at death (`DeathRecord.zoneAtDeath` /
 * `battlefieldIndex`).
 *
 * Read from the BATCH snapshot when one exists, so a sibling that dies in the
 * same batch (370.1.a.2 simultaneous deaths — one combat damage sweep, one
 * Cleanup) is still "here" for its sibling. Falls back to the live Board when
 * no snapshot is present (a death outside any `withDeathBatch` scope).
 */
export function isAloneAtLocation(
  state: GameState,
  instanceId: string,
  controllerId: number,
  location: BoardUnitLocationSnapshot,
): boolean {
  const units = state.deathBatch?.boardUnits ?? snapshotBoardUnits(state);
  for (const other of units) {
    if (other.instanceId === instanceId) continue;
    if (other.controllerId !== controllerId) continue; // 740.1.a enemy
    if (other.zone !== location.zone) continue;        // 740.2.a other location
    if (location.zone === "battlefield" && other.battlefieldIndex !== location.battlefieldIndex) {
      continue;
    }
    return false;
  }
  return true;
}
