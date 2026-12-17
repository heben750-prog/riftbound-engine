/**
 * Blast Cone (unl-133-219, Unleashed #133, Uncommon, Chaos Gear, 4 Energy, 1 Power).
 *
 *   "When you play this, you may move an enemy unit.
 *    When you move an enemy unit, you may exhaust this to [Stun] it.
 *    (It doesn't deal combat damage this turn.)"
 *
 * Rule basis (core-20261009):
 *  - 383.4.a.1 / 383.2.a: "When you play this" — the Gear's own play (`when: "played"`).
 *  - 403.1 / 383.3.a.2: "you may" — the play ability is optional and stays Pending until its
 *    controller finalizes (perform or decline). Declining removes it; nothing moves.
 *  - 355.9 / 403.2: "an enemy unit" — a face-up Board Unit controlled by the other player.
 *  - 355.4 / 355.4.a: the Move's Location is chosen while playing the ability
 *    (`finalizeTrigger.moveDestination`), validated by `legalMoveDestinationsFor`, and rides to
 *    resolution on the ChainItem's `moveDestination` (the field effect Moves already use).
 *  - 383.3.a: "When you move an enemy unit" is a TRIGGER, not a same-resolution effect. It is
 *    evaluated from the `moved` event: `actorPlayerId` is the performing player ("you", the Blast
 *    Cone's controller, never the moved unit's controller), and `playerId` is the moved Unit's
 *    controller (the enemy). One Move fulfils it once (383.1.b).
 *  - 403.1.b.1 / 405.1 / 416.1.b: "you may exhaust this" — the exhaust is a cost within the
 *    instruction, paid at finalization. An unpayable cost (already exhausted) rejects the
 *    finalize; declining moves nothing further and stuns nothing. The Move itself is already done.
 *  - 424.1 / 423.1.a.1: "[Stun] it" — the moved Unit (the event subject, not a new target), via
 *    `stunUnit` (idempotent: an already-Stunned Unit is a no-op). 359.3.e.5: a moved Unit that has
 *    left the Board when the Stun resolves is ignored.
 */
import type { CardDefinition, ResolveContext, TriggerTargetSpec, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { findUnit, moveUnitByEffect } from "./effects.js";
import { legalMoveDestinationsFor } from "./move-destinations.js";
import { stunUnit } from "./stun.js";
import { appliedByItem } from "./seam-events-s1.js";
import { YOU_MOVE_ENEMY_UNIT_TRIGGER_WHEN } from "./triggers.js";
import type { CardInstance, ChainItem, GameState, PlayerId } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

export const BLAST_CONE_ENTITY_ID = "Blast Cone::Gear";

/** A face-up Board Unit (Base or Battlefield) — 355.9.a.1; facedown cards are not Units. */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/** "an enemy unit" — a face-up Board Unit controlled by the OTHER player (355.9). */
const enemyBoardUnit: TriggerTargetSpec = {
  description: "an enemy unit",
  countMin: 1,
  countMax: 1,
  isValid: (state: GameState, instanceId: string, _chosen: string[], controllerId: PlayerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId !== controllerId;
  },
};

/** "When you play this, you may move an enemy unit." (383.4.a.1, 403.1, 355.4) */
const playMoveEnemyUnit: TriggeredAbilityDefinition = {
  when: "played",
  optional: true,
  targets: [enemyBoardUnit],
  requiresMoveDestination: true,
  ruleBasis:
    "core-20261009: unl-133-219 — 'When you play this, you may move an enemy unit.' " +
    "(383.4.a.1, 403.1 / 383.3.a.2, 403.2 / 355.9, 355.4 / 355.4.a)",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
    // 359.3.e.5: a target that is no longer a face-up enemy Board Unit is ignored.
    if (unit === undefined || unit.controllerId === ctx.item.controllerId) {
      ctx.log("Blast Cone (play): target is no longer an enemy Board unit — no move (359.3.e.5)");
      return;
    }
    const destination = ctx.item.moveDestination;
    if (destination === undefined) {
      // A required Move Destination is chosen at finalization (355.4); missing = broken hand-off.
      throw new Error("Blast Cone (play): Move Destination missing on the Chain item (355.4)");
    }
    if (!legalMoveDestinationsFor(ctx.state, unit.instanceId).includes(destination)) {
      ctx.log(`Blast Cone (play): destination ${String(destination)} is no longer legal — no move (359.3.e.5)`);
      return;
    }
    // 383.3.a: the Move is performed by the Blast Cone's controller (the actor), not the enemy unit's controller.
    moveUnitByEffect(ctx.state, unit.instanceId, destination, "effectMove", ctx.item.controllerId);
    ctx.log(`Blast Cone (play): moved ${unit.instanceId} to ${String(destination)} (355.4, effect Move)`);
  },
};

/** "When you move an enemy unit, you may exhaust this to [Stun] it." (383.3.a, 403.1.b.1, 424.1) */
const moveEnemyUnitExhaustStun: TriggeredAbilityDefinition = {
  when: YOU_MOVE_ENEMY_UNIT_TRIGGER_WHEN,
  optional: true,
  costWithinInstruction: { kind: "exhaustSelf" },
  ruleBasis:
    "core-20261009: unl-133-219 — 'When you move an enemy unit, you may exhaust this to [Stun] it.' " +
    "(383.3.a, 403.1 / 403.1.b.1 / 416.1.b, 424.1 / 423.1.a.1, 359.3.e.5)",
  resolve: (ctx: ResolveContext) => {
    // The moved Unit is the event subject ("it"), carried on the Chain item from the `moved` event.
    const movedId = (ctx.item as ChainItem & { triggerEventSourceInstanceId?: string }).triggerEventSourceInstanceId;
    const unit = movedId === undefined ? undefined : boardUnit(ctx.state, movedId);
    if (unit === undefined) {
      ctx.log("Blast Cone (move): the moved unit is no longer a face-up Board unit — no Stun (359.3.e.5)");
      return;
    }
    // 424.1 / 423.1.a.1: Stun is idempotent; re-stunning is a no-op.
    const newlyStunned = stunUnit(ctx.state, unit.instanceId, appliedByItem(ctx.item));
    ctx.log(
      newlyStunned
        ? `Blast Cone (move): stunned ${unit.instanceId} (424.1)`
        : `Blast Cone (move): ${unit.instanceId} was already stunned — no-op (423.1.a.1)`,
    );
  },
};

export const BlastCone: CardDefinition = {
  entityId: BLAST_CONE_ENTITY_ID,
  name: "Blast Cone",
  cardType: "Gear",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "targeting", "stun", "exhaust"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-133-219; 'When you play this, you may move an enemy unit. When you move an " +
    "enemy unit, you may exhaust this to [Stun] it.' — 383.4.a.1 / 383.3.a (play and move triggers), " +
    "403.1 / 403.2 / 355.9 (optional, enemy unit), 355.4 / 355.4.a (Move Destination), 403.1.b.1 / 416.1.b " +
    "(exhaust cost within instruction), 424.1 / 423.1.a.1 (Stun, idempotent).",
  // A Gear is not a spell: its printed effects are its triggered abilities only.
  resolve: () => {},
  triggeredAbilities: [playMoveEnemyUnit, moveEnemyUnitExhaustStun],
};

let registered = false;

/** Register Blast Cone (default registry) with its two printed triggered abilities. Idempotent. */
export function registerBlastCone(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(BlastCone.entityId)) registerCard(BlastCone);
}

registerBlastCone();
