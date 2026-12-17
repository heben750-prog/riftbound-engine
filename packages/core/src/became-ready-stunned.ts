/**
 * R87 — Became Ready / Became Stunned Trigger primitives
 * (中文：变为就绪触发 / 变为眩晕触发).
 *
 * The two mirror-image transitions of the R86 `becameExhausted` slice:
 *
 *  - `becameReady`   — a Board permanent went EXHAUSTED → READY.
 *  - `becameStunned` — a Board permanent gained the Stunned status.
 *
 * Both are emitted from the EXISTING single exit of their transition, never
 * from a second status path:
 *
 *  - `readyUnit` (effects.ts) is the one Ready entry point for an effect; it
 *    already refuses an already-Ready subject and a statically barred one, so
 *    it is the only place the ready event can be produced.
 *  - `stunUnit` (stun.ts) is the one Stun entry point; 423.1.a.1 already
 *    makes re-stunning a no-op, so re-stunning emits nothing.
 *
 * Neither primitive writes the status itself for callers that use the
 * dedicated entry points — they call these helpers at the point where the
 * state write has ALREADY been decided (and, for `markReady`, after the write,
 * so the event snapshot describes the permanent as it now stands).
 *
 * RULE BASIS
 *  - 415.3        Ready = turn upright; only exhausted→ready is a "become".
 *  - 416.1.b/c    an already-Ready object does nothing → no event (383.1.b). // RULE-DELETED-IN-1.5: 待语义复核
 *  - 424.1 / 423.1.a.1  Stunned is binary; a Stunned Unit can not be Stunned
 *                 again → no second event.
 *  - 383.1.b      one transition = one event.
 *  - 383.3.a      `playerId` is the controller at the moment of the transition.
 *  - 383.2.c.1    evaluated by the ordinary Board walk, so a source that left
 *                 the Board before the trigger pass does not trigger.
 *
 * DESIGN
 *  - Same contract as R86: events ride the shared FIFO
 *    `GameState.pendingTriggerEvents`; NO GameState field is added.
 *  - Emission is gated on some Board source DECLARING the matching `when`, so
 *    a game with no such card serialises byte-identically to before (golden
 *    replays / `semanticStateHash` unchanged).
 *  - Runes, Legends and Gears are NOT routed here (this slice covers the Board
 *    permanent Unit shape; see the report).
 */
import { getCardDefinition } from "./carddefs.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import type { TriggerEvent } from "./triggers.js";

/** The `when` string a card declares for "When I become ready". */
export const BECAME_READY_WHEN = "becameReady";

/** The `when` string a card declares for "When I become stunned". */
export const BECAME_STUNNED_WHEN = "becameStunned";

/** Is any Board source able to consume an event of `kind` right now? */
function hasConsumer(state: GameState, kind: string): boolean {
  const declares = (card: CardInstance): boolean =>
    getCardDefinition(card.entityId)?.triggeredAbilities?.some(
      (ability) => (ability.when as string) === kind,
    ) === true;
  for (const player of state.players) {
    if (player.base.some(declares)) return true;
  }
  // Same Board range as triggers.ts::boardInstances (units + deploy Gears), so
  // an event is queued exactly when the trigger walk can fulfil it (B7 / 830.1.b.3).
  for (const bf of state.battlefields) {
    if (bf.units.some(declares)) return true;
    if (bf.deployGears?.some(declares)) return true;
  }
  // W3 (Leona Radiant Dawn) — a Legend-sourced ability is walked from the Legend Zone
  // (174.2.b / 384.2, triggers.ts collectLegendSourcedTriggers). The Champion slot and the
  // created Legends both count, so a Legend-only consumer still queues the event.
  for (const player of state.players) {
    if (player.legendZone && declares(player.legendZone)) return true;
    if (player.createdLegends?.some(declares)) return true;
  }
  return false;
}

/**
 * Append one became-event for `card`. Shared by both transitions so the two
 * events can never drift in shape.
 */
function pushBecame(
  state: GameState,
  kind: "becameReady" | "becameStunned",
  card: CardInstance,
  by?: { readonly playerId: PlayerId; readonly instanceId: string },
  readyActor?: PlayerId,
): void {
  // 424.1 / 415.3: both shapes name a Board permanent; `becameStunned` is only
  // ever reachable for a Unit (stunUnit rejects anything else), so the narrower
  // member type is honest rather than a cast.
  const event: TriggerEvent =
    kind === "becameStunned"
      ? {
          kind,
          sourceInstanceId: card.instanceId,
          entityId: card.entityId,
          cardType: "Unit",
          playerId: card.controllerId,
          ownerId: card.ownerId,
          zone: "none",
          ...(atBattlefield(card) ? { battlefieldIndex: card.battlefieldIndex } : {}),
          // S1 — stunner identity, present only when the Stun call site supplied it.
          ...(by === undefined ? {} : { stunnedByPlayerId: by.playerId, stunnedByInstanceId: by.instanceId }),
        }
      : {
          kind,
          sourceInstanceId: card.instanceId,
          entityId: card.entityId,
          cardType: card.cardType as "Unit" | "Gear",
          ...(readyActor === undefined ? {} : { actorPlayerId: readyActor }),
          playerId: card.controllerId,
          ownerId: card.ownerId,
          zone: "none",
          ...(atBattlefield(card) ? { battlefieldIndex: card.battlefieldIndex } : {}),
        };
  (state.pendingTriggerEvents ??= []).push(event);
}

function atBattlefield(card: CardInstance): boolean {
  return (
    card.zone === "battlefield" &&
    card.battlefieldIndex !== undefined
  );
}

/**
 * Record that a Board permanent became Ready.
 *
 * Call it AFTER the status write has been applied, so the snapshot
 * (controller, battlefield index) describes the permanent as it now stands.
 * Idempotency is the CALLER's contract — every Ready entry point already
 * refuses an already-Ready subject, so no second event is possible.
 *
 * @returns true when an event was recorded (a consumer existed), false when
 *          no source declared `becameReady`.
 */
export function markReady(state: GameState, card: CardInstance, actor?: PlayerId): boolean {
  const observesActor = actor !== undefined && card.cardType === "Unit" && hasConsumer(state, "youReadyFriendlyUnit");
  if (!observesActor && !hasConsumer(state, BECAME_READY_WHEN)) return false;
  pushBecame(state, "becameReady", card, undefined, observesActor ? actor : undefined);
  return true;
}

/**
 * Record that a Board permanent became Stunned.
 *
 * Call it immediately AFTER `card.stunned = true` in `stun.ts::stunUnit`.
 *
 * @returns true when an event was recorded, false when no source declared
 *          `becameStunned`.
 */
export function markStunned(
  state: GameState,
  card: CardInstance,
  by?: { readonly playerId: PlayerId; readonly instanceId: string },
): boolean {
  // S1 — `stunInflicted` ("When you Stun an enemy unit") consumes the same event.
  if (!hasConsumer(state, BECAME_STUNNED_WHEN) && !hasConsumer(state, "stunInflicted")) return false;
  pushBecame(state, "becameStunned", card, by);
  return true;
}
