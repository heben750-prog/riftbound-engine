/**
 * R86 — Became Exhausted Trigger primitive (中文：变为耗竭触发).
 *
 * Every write that turns a Board permanent from READY to EXHAUSTED goes through
 * `markExhausted`. It is the single producer of the `becameExhausted`
 * TriggerEvent, so no card has to sniff `.exhausted` itself.
 *
 * RULE BASIS
 *  - 416.2        Exhaust = turn sideways. Only ready→exhausted is a "become".
 *  - 143.4        Entering the board exhausted is NOT a become (there was no
 *                 ready state to leave); those writes deliberately do not call
 *                 this primitive.
 *  - 383.1.b      one ready→exhausted transition = one event. Writing an
 *                 already-exhausted object emits nothing.
 *  - 383.3.a      The individual event names the object's controller. The
 *                 occurrence names the actor and snapshots each changed object.
 *  - 383.2.c.1    the event is evaluated by the ordinary Board walk, so a source
 *                 that has left the Board by the trigger pass does not trigger.
 *
 * DESIGN
 *  - The event rides the shared FIFO `GameState.pendingTriggerEvents` buffer,
 *    exactly like the R85 zone-transition event. No GameState field is added.
 *  - Each event is emitted only for a declared consumer. That keeps unrelated
 *    serialised state and `semanticStateHash` byte-identical (golden replays).
 *  - Runes are NOT routed here (out of this slice's scope; see the report).
 */
import { hasWhenConsumer, pushTriggerEvent } from "./trigger-event-buffer.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

/** The `when` string a card declares for "When I become exhausted". */
export const BECAME_EXHAUSTED_WHEN = "becameExhausted";

/**
 * Exhaust the objects named by one instruction or payment. An already
 * exhausted card stays outside the returned transitions (383.1.b).
 *
 * Call it AFTER the card is in its final board position, so the event snapshot
 * (controller, battlefield index) describes the permanent as it now stands.
 */
export function markExhausted(state: GameState, card: CardInstance, actor?: PlayerId): CardInstance[];
export function markExhausted(state: GameState, batch: readonly CardInstance[], actor: PlayerId): CardInstance[];
export function markExhausted(state: GameState, subjects: CardInstance | readonly CardInstance[], actor?: PlayerId): CardInstance[] {
  const changed: CardInstance[] = [];
  for (const card of "instanceId" in subjects ? [subjects] : subjects) {
    if (card.exhausted) continue;
    card.exhausted = true;
    changed.push(card);
  }
  if (!changed.length) return changed;
  if (hasWhenConsumer(state, BECAME_EXHAUSTED_WHEN)) {
    for (const card of changed) {
      pushTriggerEvent(state, {
        kind: "becameExhausted", sourceInstanceId: card.instanceId, entityId: card.entityId,
        cardType: card.cardType, playerId: card.controllerId, ownerId: card.ownerId, zone: "none",
        ...(card.zone === "battlefield" && card.battlefieldIndex !== undefined && { battlefieldIndex: card.battlefieldIndex }),
      });
    }
  }
  if (actor !== undefined && hasWhenConsumer(state, "exhaustOccurrence")) {
    pushTriggerEvent(state, {
      kind: "exhaustOccurrence", playerId: actor, zone: "none",
      objects: changed.map(card => ({ instanceId: card.instanceId, controllerId: card.controllerId, isUnit: isUnitInstance(card) })),
    });
  }
  return changed;
}
