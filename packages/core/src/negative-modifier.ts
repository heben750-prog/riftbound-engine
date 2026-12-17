/** Round 56 WP-C: live, negative Might modifiers derived from the Board. */
import { isUnitInstance } from "./unit-type.js";
import { effectiveMight } from "./effects.js";
import { rulesTextSources } from "./copyable-keywords.js";
import { hasWhenConsumer } from "./trigger-event-buffer.js";
import type { TriggerEvent } from "./triggers.js";
import type { CardInstance, GameState } from "./types.js";

export interface NegativeMightModifier {
  /** Positive amount to subtract from Might. */
  readonly amount: number;
  readonly scope: "enemyUnitsHere" | "stunnedEnemyUnitsHere";
  readonly minimum?: number;
}

export type AppliedMightReduction = (source: CardInstance, amount: number) => void;

const MODIFIERS = new Map<string, readonly NegativeMightModifier[]>();

/** Read-only snapshot for the execution-table fingerprint (execution-table-sources.ts). */
export function negativeMightModifierTableEntries(): readonly (readonly [string, readonly NegativeMightModifier[]])[] {
  return [...MODIFIERS.entries()];
}

export function registerNegativeMightModifier(
  entityId: string,
  modifiers: readonly NegativeMightModifier[],
): void {
  if (modifiers.some(({ amount }) => !Number.isFinite(amount) || amount < 0)) {
    throw new Error("negative Might penalties must be finite positive values");
  }
  if (modifiers.some(({ minimum }) => minimum !== undefined && (!Number.isFinite(minimum) || minimum < 0))) {
    throw new Error("negative Might minimum must be finite and nonnegative");
  }
  MODIFIERS.set(entityId, Object.freeze([...modifiers]));
}

export function negativeMightPenalty(state: GameState, unitInstanceId: string): number {
  const target = findBoardUnit(state, unitInstanceId);
  let total = 0;
  if (target) effectiveMight(state, target, (_source, amount) => { total += amount; });
  return total;
}

export function appliedNegativeMight(state: GameState, target: CardInstance, might: number, observe?: AppliedMightReduction): number {
  if (target.hidden || target.zone !== "battlefield" || target.battlefieldIndex === undefined || !isUnitInstance(target)) return 0;
  const units = state.battlefields[target.battlefieldIndex]?.units;
  if (!units?.some(unit => unit.instanceId === target.instanceId)) return 0;
  let penalty = 0;
  for (const source of units) {
    if (source.hidden || source.controllerId === target.controllerId) continue;
    const before = penalty;
    const modifiers = rulesTextSources(state, source).flatMap(id => MODIFIERS.get(id) ?? []);
    for (const modifier of modifiers) {
      if (modifier.scope === "stunnedEnemyUnitsHere" && !target.stunned) continue;
      const available = modifier.minimum === undefined ? modifier.amount : Math.max(0, might - penalty - modifier.minimum);
      penalty += Math.min(modifier.amount, available);
    }
    if (penalty > before) observe?.(source, penalty - before);
  }
  return penalty;
}

export function drainAuraReductions(state: GameState): TriggerEvent[] {
  const previous = state.appliedMightReductions;
  const next: NonNullable<GameState["appliedMightReductions"]> = [];
  const events: TriggerEvent[] = [];
  for (const field of state.battlefields) {
    if (!field.units.some(unit => rulesTextSources(state, unit).some(id => MODIFIERS.has(id)))) continue;
    const observed = hasWhenConsumer(state, "youReduceEnemyMightHere");
    for (const target of field.units) {
      effectiveMight(state, target, (source, applied) => {
        const prior = previous?.find(entry => entry.targetId === target.instanceId && entry.sourceId === source.instanceId &&
          entry.targetKey === target.boardObjectKey && entry.sourceKey === source.boardObjectKey && entry.actor === source.controllerId);
        const key = `might-${state.totalActions}-${state.chainItemIdCounter}`;
        next.push({ targetId: target.instanceId, targetKey: target.boardObjectKey ??= key, sourceId: source.instanceId,
          sourceKey: source.boardObjectKey ??= key, actor: source.controllerId, amount: applied });
        const amount = applied - (prior?.amount ?? 0);
        if (observed && amount >= 1) events.push({ kind: "mightReduced", sourceInstanceId: target.instanceId,
          reducingInstanceId: source.instanceId, playerId: target.controllerId, actorPlayerId: source.controllerId,
          amount, zone: "battlefield", battlefieldIndex: target.battlefieldIndex });
      });
    }
  }
  if (next.length) state.appliedMightReductions = next;
  else delete state.appliedMightReductions;
  return events;
}

function findBoardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  for (const unit of boardUnits(state)) {
    if (unit.instanceId === instanceId && isUnitInstance(unit)) return unit;
  }
  return undefined;
}

function* boardUnits(state: GameState): Generator<CardInstance> {
  for (const player of state.players) for (const card of player.base) yield card;
  for (const battlefield of state.battlefields) for (const card of battlefield.units) yield card;
}
