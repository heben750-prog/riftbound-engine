import { getCardDefinition, type TriggeredAbilityDefinition } from "./carddefs.js";
import { legendZoneCardsOf } from "./legend-zone.js";
import type { TriggerEvent } from "./triggers.js";
import type { CardInstance, GameState, TriggerQueueEntry } from "./types.js";
import type { DelayedEffectRecord } from "./delayed-effect.js";
import { snapshotTurnEventResponses } from "./turn-event-listener.js";

export function queueDelayedEffect(state: GameState, record: DelayedEffectRecord): void {
  (state.triggerQueue ??= []).push({
    entityId: record.sourceSpell.entityId, instanceId: record.sourceSpell.instanceId, abilityIndex: -1,
    controllerId: record.controller, eventKind: "delayedEffect", delayedEffect: record, pending: true,
  });
}

export function groupSimultaneousTriggers(queue: readonly TriggerQueueEntry[], occurrences: Iterable<readonly TriggerQueueEntry[]>): void {
  let group = queue.reduce((highest, entry) => Math.max(highest, entry.simultaneousGroup ?? 0), 0);
  for (const entries of occurrences) {
    if (entries.length < 2) continue;
    group++;
    for (const entry of entries) entry.simultaneousGroup = group;
  }
}

/**
 * Round 44 · Stream A — append ONE event to the generic pending buffer
 * (`GameState.pendingTriggerEvents`), drained FIFO by
 * `drainScoreTriggerEvents`.
 *
 * Producers use this instead of a dedicated record array when the event needs
 * no extra fields beyond the frozen union. The buffer is optional and is
 * DELETED once drained, so a game that produced no generic event serializes
 * exactly as it did before this field existed.
 */
export function pushTriggerEvent(state: GameState, event: TriggerEvent): void {
  if (event.kind === "unitPlayed") {
    const responses = snapshotTurnEventResponses(state, event);
    if (responses) event.delayedResponses = responses;
  }
  if (!state.pendingTriggerEvents) state.pendingTriggerEvents = [];
  if (event.kind === "cardPlayed" && state.trashEntryCounter !== undefined) event.trashEntryLimit = state.trashEntryCounter;
  state.pendingTriggerEvents.push(event);
}

type ZoneTransition = Extract<TriggerEvent, { kind: "zoneTransition" }>;

export function observesOwnBoardExit(ability: TriggeredAbilityDefinition): boolean {
  return ability.when === "zoneTransition" && ability.filter?.relation === "self" && ability.filter.fromZone === "board";
}

export function pushObservedTransition(state: GameState, transition: ZoneTransition): void {
  if (transition.departureSource || hasWhenConsumer(state, "zoneTransition")) pushTriggerEvent(state, transition);
}

export function snapshotZoneTransition(card: CardInstance, toZone: ZoneTransition["toZone"],
  origin: CardInstance = card, source?: string): ZoneTransition {
  const fromZone = origin.zone;
  if (fromZone !== "base" && fromZone !== "battlefield" && fromZone !== "hand" && fromZone !== "trash" && fromZone !== "banishment") {
    throw new Error(`Unsupported transition origin ${fromZone} for ${card.instanceId}`);
  }
  const snapshotSelf = (fromZone === "base" || fromZone === "battlefield") && !card.hidden &&
    getCardDefinition(card.copiedRulesEntityId ?? card.entityId)?.triggeredAbilities?.some(observesOwnBoardExit);
  return {
    kind: "zoneTransition", sourceInstanceId: card.instanceId, entityId: card.entityId,
    cardType: card.cardType as ZoneTransition["cardType"], playerId: card.controllerId, ownerId: card.ownerId,
    fromZone, toZone, zone: "none",
    ...(card.gainedTypes && { gainedTypes: card.gainedTypes }),
    ...(fromZone === "battlefield" && origin.battlefieldIndex !== undefined && { fromBattlefieldIndex: origin.battlefieldIndex }),
    ...(source !== undefined && { source }),
    ...(snapshotSelf && { departureSource: { ...structuredClone(card), zone: fromZone, battlefieldIndex: origin.battlefieldIndex } }),
  };
}

/**
 * LEGEND-19 — is any Board or Legend-zone source able to consume a trigger shape right now? The LEGEND-13
 * pattern (`hasBecomesMightyConsumer`) generalised: a producer writes its event ONLY when a declared consumer
 * exists, so a game without such a card never gains a `pendingTriggerEvents` entry and serializes as before.
 */
export function hasWhenConsumer(state: GameState, when: TriggeredAbilityDefinition["when"]): boolean {
  const declaresWhen = (entityId: string): boolean =>
    getCardDefinition(entityId)?.triggeredAbilities?.some((ability) => ability.when === when) === true;
  const declares = (card: CardInstance): boolean => declaresWhen(card.copiedRulesEntityId ?? card.entityId) ||
    (card.copiedEffectTextEntityId !== undefined && card.attachedToInstanceId !== undefined && declaresWhen(card.copiedEffectTextEntityId));
  for (const player of state.players) {
    if (player.base.some(declares)) return true;
    if (legendZoneCardsOf(player).some(declares)) return true;
  }
  for (const bf of state.battlefields) {
    if (declaresWhen(bf.cardEntityId)) return true;
    if (bf.units.some(declares)) return true;
    if (bf.deployGears?.some(declares)) return true;
  }
  return false;
}
