/**
 * S1 — trigger event shapes: empowered / buffed producers and shared helpers
 * (中文：事件形状 S1 — 被 Empower / 被 Buff 事件的生产者与共享辅助函数).
 *
 * Shapes added in this slice (all ADDITIVE — no existing event's field meaning changes):
 *
 *  - `empowered`  — "When I am empowered" (442 / 443.1) and, via the `byPlayerId`
 *                   snapshot, "When you empower a unit". Produced by
 *                   `empower.ts::empowerUnit` / `empowerSource`, the ONE Empowered
 *                   exit (443.1.a), exactly once per unEmpowered→Empowered
 *                   transition (442.1.b / 442.1.c: re-empowering emits nothing).
 *  - `buffed`     — "When you buff a friendly unit" (427.1.b). Produced by
 *                   `buffs.ts::buffUnit`, the ONE Buff exit, exactly once per
 *                   gained buff (an already-buffed Unit returns early → no event).
 *                   Distinct from the `[Buff]` resource (`hasBuff` / `spendBuff`):
 *                   this is an EVENT, the resource is state.
 *  - `becameStunned` gains OPTIONAL stunner identity (`stunnedByPlayerId`,
 *    `stunnedByInstanceId`) — written by `became-ready-stunned.ts::markStunned`
 *    from the `by` argument of `stun.ts::stunUnit`. Used by the `stunInflicted`
 *    `when` ("When you Stun an enemy unit").
 *
 * Battlefield `beginningPhase` (S1 item 5) needs no producer here: the Beginning
 * Phase already emits `beginningPhase` (turn.ts:90). The matching branch lives in
 * triggers.ts::conditionFulfilled (Battlefield source).
 *
 * DESIGN (same contract as R86/R87)
 *  - Events ride the shared FIFO `GameState.pendingTriggerEvents`; no GameState field.
 *  - Emission is GATED on some Board source DECLARING a consuming `when`, so a game
 *    with no such card serialises byte-identically (golden replays unchanged).
 *  - Producers take an OPTIONAL `by` snapshot (383.3.a). A call site that has no
 *    chain context leaves it undefined; the matching `when` then fails closed
 *    (it never guesses an applier).
 *
 * RULE BASIS
 *  - 442.1.b / 442.1.c  an Empowered object is not Empowered again → no event.
 *  - 443.1.a            Empowered is a binary status.
 *  - 427.1.b            Buff: one buff per Unit → no second event.
 *  - 424.1 / 423.1.a.1  Stun is binary; re-stun emits nothing.
 *  - 383.1.b            one transition = one event.
 *  - 383.3.a            `playerId` / `byPlayerId` are controllers at the transition.
 */
import { triggeredAbilitiesOf } from "./carddefs.js";
import { rulesTextSources } from "./copyable-keywords.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import type { TriggerEvent } from "./triggers.js";
import { legendZoneCardsOf } from "./legend-zone.js";

/** Source-self "When I am empowered" (442 / 443.1). */
export const S1_EMPOWERED_WHEN = "empowered";
/** Source-other "When you empower a unit" — the empowerer is the source's controller. */
export const S1_EMPOWERED_ANOTHER_WHEN = "empoweredAnother";
/** Source-other "When you buff a friendly unit" (427.1.b). */
export const S1_BUFFED_WHEN = "buffed";
/** Source-other "When you Stun an enemy unit" — the stunner is the source's controller. */
export const S1_STUN_INFLICTED_WHEN = "stunInflicted";

/** The applier of a state change (383.3.a snapshot). Both fields are optional together. */
export interface S1Applier {
  readonly playerId: PlayerId;
  readonly instanceId: string;
}

/**
 * 383.3.a — the applier snapshot of the Chain Item that is resolving: its
 * controller and its source instance. Every production Empower / Buff / Stun
 * call site inside a resolution passes this, so "When you empower / buff /
 * Stun …" can match (an absent applier fails closed).
 */
export function appliedByItem(item: {
  readonly controllerId: PlayerId;
  readonly instanceId: string;
}): S1Applier {
  return { playerId: item.controllerId, instanceId: item.instanceId };
}

/**
 * 383.3.a — the applier snapshot of an Activated Ability's resolution: the
 * player who activated it (its controller) and the ability's source instance.
 */
export function appliedByActivated(ctx: {
  readonly playerId: PlayerId;
  readonly instanceId: string;
}): S1Applier {
  return { playerId: ctx.playerId, instanceId: ctx.instanceId };
}

/**
 * Does any Board source (Base, Battlefield units, deploy Gears) or Legend in its Legend Zone
 * (174.2.b / 827.2.a) declare one of `whens`?
 */
export function hasS1Consumer(state: GameState, whens: readonly string[]): boolean {
  const declares = (card: CardInstance): boolean =>
    rulesTextSources(state, card).some(id => triggeredAbilitiesOf(id)?.some(ability => whens.includes(ability.when)));
  for (const player of state.players) {
    if (player.base.some(declares)) return true;
    // 174.2.b: a Legend's triggers are active from its Legend Zone; without this scan a
    // Legend's "When you empower something else" never sees the event (PRIM-EMPOWER-COST).
    if (legendZoneCardsOf(player).some(declares)) return true;
  }
  for (const bf of state.battlefields) {
    if (bf.units.some(declares)) return true;
    if (bf.deployGears?.some(declares)) return true;
  }
  return false;
}

function atBattlefield(card: CardInstance): boolean {
  return (
    card.zone === "battlefield" &&
    card.battlefieldIndex !== undefined
  );
}

/**
 * Record that a Board Object became Empowered (442 / 443.1.a).
 *
 * Both Empower entry points record one event per successfully gained status.
 *
 * @returns true when an event was recorded (a consumer existed).
 */
export function markEmpowered(
  state: GameState,
  card: CardInstance,
  by?: S1Applier,
): boolean {
  if (!hasS1Consumer(state, [S1_EMPOWERED_WHEN, S1_EMPOWERED_ANOTHER_WHEN])) return false;
  const event: TriggerEvent = {
    kind: "empowered",
    sourceInstanceId: card.instanceId,
    entityId: card.entityId,
    cardType: card.cardType as "Unit" | "Gear",
    playerId: card.controllerId,
    ownerId: card.ownerId,
    zone: "none",
    ...(atBattlefield(card) ? { battlefieldIndex: card.battlefieldIndex } : {}),
    ...(by === undefined ? {} : { byPlayerId: by.playerId, byInstanceId: by.instanceId }),
  };
  (state.pendingTriggerEvents ??= []).push(event);
  return true;
}

/**
 * Record that a Unit was Buffed (427.1.b). Call AFTER the buff modifier is applied.
 *
 * @returns true when an event was recorded (a consumer existed).
 */
export function markBuffed(
  state: GameState,
  card: CardInstance,
  by?: S1Applier,
): boolean {
  if (!hasS1Consumer(state, [S1_BUFFED_WHEN])) return false;
  const event: TriggerEvent = {
    kind: "buffed",
    sourceInstanceId: card.instanceId,
    entityId: card.entityId,
    cardType: "Unit",
    playerId: card.controllerId,
    ownerId: card.ownerId,
    zone: "none",
    ...(atBattlefield(card) ? { battlefieldIndex: card.battlefieldIndex } : {}),
    ...(by === undefined ? {} : { byPlayerId: by.playerId, byInstanceId: by.instanceId }),
  };
  (state.pendingTriggerEvents ??= []).push(event);
  return true;
}
