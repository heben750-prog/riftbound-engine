/**
 * Rule effects append snapshots here in execution order. A payload factory
 * runs synchronously when the game captures its vocabulary version.
 */
import type { CardInstance, GameState, ChainItem, PlayerId, RuleEvent, PaidCost } from "./types.js";
import { isFaceUpUnit } from "./unit-type.js";

/** Distributive Omit (T is a naked type parameter → union distributes). */
type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;
/** Each union variant without the stamped metadata, with `type` retained. */
type RuleEventWithoutMeta = DistributiveOmit<RuleEvent, "sequence" | "turnCount">;

export function emitRuleEvent(state: GameState, makeEvent: () => RuleEventWithoutMeta, since: 1 | 2 = 1): void {
  if (state.recordEvents === false || since > (state.eventVocabularyVersion ?? 1)) return;
  const events = state.ruleEvents ??= [];
  events.push({
    ...makeEvent(),
    sequence: events.length,
    turnCount: state.turnCount,
  });
}

export function emitUnitMoved(state: GameState, unit: CardInstance, fromBattlefield: number | null): void {
  if (!isFaceUpUnit(unit)) return;
  emitRuleEvent(state, () => ({ type: "UnitMoved", playerId: unit.controllerId, cardInstanceId: unit.instanceId,
    fromBattlefield, fromBase: fromBattlefield === null, toBattlefield: unit.battlefieldIndex ?? null }), 2);
}

/** A spell/ability became a finalized ChainItem (rules 354/359.3.a). */
export function emitChainItemCreated(
  state: GameState,
  item: ChainItem,
  paidCost: PaidCost,
): void {
  emitRuleEvent(state, () => ({
    type: "ChainItemCreated",
    chainItemId: item.chainItemId,
    instanceId: item.instanceId,
    sourceEntityId: item.entityId,
    controllerId: item.controllerId,
    itemType: item.itemType,
    finalizedOrder: item.finalizedOrder ?? -1,
    targetInstanceIds: [...item.targetInstanceIds],
    targetChainItemIds: [...item.targetChainItemIds],
    paidCost: { ...paidCost },
    repeatPaid: item.repeatPaid,
  }));
}

/**
 * A ChainItem on the chain was chosen as a target by another newly
 * finalized item (rule 425.3). Emitted once per targeted chain item. // RULE-DELETED-IN-1.5: 待语义复核
 */
export function emitChainItemTargeted(
  state: GameState,
  target: ChainItem,
  by: ChainItem,
): void {
  emitRuleEvent(state, () => ({
    type: "ChainItemTargeted",
    targetChainItemId: target.chainItemId,
    targetedByChainItemId: by.chainItemId,
    targetSourceEntityId: target.entityId,
    targetingSourceEntityId: by.entityId,
    responsiblePlayerId: by.controllerId,
  }));
}

/** A ChainItem was countered (rule 426.1). Emitted at counter resolution. */
export function emitChainItemCountered(
  state: GameState,
  args: {
    target: ChainItem;
    counteringChainItemId: string;
    counterSourceEntityId: string;
    responsiblePlayerId: PlayerId;
  },
): void {
  emitRuleEvent(state, () => ({
    type: "ChainItemCountered",
    targetChainItemId: args.target.chainItemId,
    counteringChainItemId: args.counteringChainItemId,
    targetSourceEntityId: args.target.entityId,
    counterSourceEntityId: args.counterSourceEntityId,
    responsiblePlayerId: args.responsiblePlayerId,
  }));
}

/** A ChainItem resolved normally and executed its instructions (rule 340.1). */
export function emitChainItemResolved(
  state: GameState,
  item: ChainItem,
  executions: number,
): void {
  emitRuleEvent(state, () => ({
    type: "ChainItemResolved",
    chainItemId: item.chainItemId,
    sourceEntityId: item.entityId,
    controllerId: item.controllerId,
    executions,
  }));
}

/**
 * A ChainItem failed to complete (reserved seam — no rule path in the
 * current engine subset produces this; the type and emitter exist so the
 * audit schema is closed and future failure modes have one entry point).
 */
export function emitChainItemFailed(
  state: GameState,
  item: ChainItem,
  reason: string,
): void {
  emitRuleEvent(state, () => ({
    type: "ChainItemFailed",
    chainItemId: item.chainItemId,
    sourceEntityId: item.entityId,
    controllerId: item.controllerId,
    reason,
  }));
}
