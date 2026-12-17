/**
 * abilities that were still recorded as gaps:
 *
 *  - Lucian - Gunslinger (sfd-028-221):
 *      "[Assault] … When I attack, deal damage equal to my [Assault] to an enemy
 *       unit here."
 *  - Daisy! (unl-196-219):
 *      "… When I attack while your units have all 4 tags, [Stun] an enemy unit
 *       here."
 *
 * Both reuse the existing attack-trigger wiring (`when: "attacked"`, 383.4.e.2)
 * and the same `scopeToSourceBattlefield` "here" target group that Crackshot
 * Corsair / Leona Determined use (cards-r85-batch18.ts). Nothing is recomputed:
 *  - the damage amount is read from `effects.ts::assaultValue` (807.1.b/807.2/
 *    807.3 — the characteristic, whether or not the source is an attacker),
 *  - damage is dealt through `effects.ts::dealDamage` (143.2.b / 418.6),
 *  - the tag condition reads `cost-modification.ts::friendlyDaisyTagSet`, the
 *    same read Daisy!'s cost reduction uses,
 *  - Stun is `stun.ts::stunUnit` (423/424; 423.1.a.1 repeat is a no-op).
 *
 * Fail-closed (359.3.e.5): when the source has left a Battlefield, or the
 * chosen target is no longer an enemy Unit at the source's Battlefield, the
 * instruction is ignored — nothing is substituted.
 */
import type { ResolveContext, TriggeredAbilityDefinition } from "./carddefs.js";
import { friendlyDaisyTagSet } from "./cost-modification.js";
import { assaultValue, dealDamage, findUnit } from "./effects.js";
import { stunUnit } from "./stun.js";
import { enemyUnitHere } from "./cards-r85-batch18.js";
import type { CardInstance, GameState } from "./types.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

const DAISY_ALL_TAGS = 4;

/** A face-up Board Unit by instance id. */
function boardUnitOf(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/**
 * The still-valid (source, target) pair of an "enemy unit here" attack trigger,
 * or undefined (with a log line) when either side no longer holds (359.3.e.5).
 */
export function liveSourceAndEnemyHere(
  ctx: ResolveContext,
  label: string,
): { source: CardInstance; target: CardInstance } | undefined {
  const source = findUnit(ctx.state, ctx.item.instanceId);
  if (
    source === undefined ||
    !isUnitInstance(source) ||
    source.zone !== "battlefield" ||
    source.battlefieldIndex === undefined
  ) {
    ctx.log(`${label}: source is not at a Battlefield — instruction ignored (359.3.e.5)`);
    return undefined;
  }
  const targetId = ctx.item.targetInstanceIds[0];
  const target = targetId === undefined ? undefined : boardUnitOf(ctx.state, targetId);
  if (
    target === undefined ||
    target.controllerId === ctx.item.controllerId ||
    target.zone !== "battlefield" ||
    target.battlefieldIndex !== source.battlefieldIndex
  ) {
    ctx.log(`${label}: enemy target mistargeted — instruction ignored (359.3.e.5)`);
    return undefined;
  }
  return { source, target };
}

/**
 * Lucian - Gunslinger: "When I attack, deal damage equal to my [Assault] to an
 * enemy unit here." 383.4.e.2 (attacked), 355.10.a (here), 807.3 (Assault is a
 * readable characteristic), 143.2.b (damage).
 */
export const LUCIAN_GUNSLINGER_ATTACK_ABILITY: TriggeredAbilityDefinition = {
  when: "attacked",
  targets: [enemyUnitHere],
  ruleBasis:
    "sfd-028-221 — 'When I attack, deal damage equal to my [Assault] to an enemy " +
    "unit here.' (383.4.e.2, 355.10.a, 807.3, 143.2.b)",
  resolve: (ctx: ResolveContext) => {
    const live = liveSourceAndEnemyHere(ctx, "Lucian Gunslinger");
    if (live === undefined) return;
    // 807.1.b.2 / 807.2 / 807.3: the CURRENT Assault Value at resolution.
    const amount = assaultValue(ctx.state, live.source);
    if (amount <= 0) {
      ctx.log("Lucian Gunslinger: Assault Value is 0 — no damage (143.2.b)");
      return;
    }
    dealDamage(ctx.state, {
      sourceObjectId: `${ctx.item.instanceId}#ability${ctx.item.triggerAbilityIndex ?? 0}`,
      sourceType: "ability",
      responsiblePlayerId: ctx.item.controllerId,
      targetUnitId: live.target.instanceId,
      baseAmount: amount,
      damageProperties: {},
      originatingEffectId: ctx.item.entityId,
    });
    ctx.log(
      `Lucian Gunslinger: deal ${amount} (my Assault) to ${live.target.instanceId} here (143.2.b / 807.3)`,
    );
  },
};

/**
 * Daisy!: "When I attack while your units have all 4 tags, [Stun] an enemy unit
 * here." 383.2.a.1: "while your units have all 4 tags" is part of the TRIGGER
 * CONDITION (checked when the attack event is processed), not of the Effect.
 * Hidden (face-down) cards are not Units with tags and are not counted.
 */
export const DAISY_ATTACK_STUN_ABILITY: TriggeredAbilityDefinition = {
  when: "attacked",
  condition: (state, source) =>
    friendlyDaisyTagSet(state, source.controllerId, true).size === DAISY_ALL_TAGS,
  targets: [enemyUnitHere],
  ruleBasis:
    "unl-196-219 — 'When I attack while your units have all 4 tags, [Stun] an " +
    "enemy unit here.' (383.4.e.2, 383.2.a.1, 355.10.a, 423/424)",
  resolve: (ctx: ResolveContext) => {
    const live = liveSourceAndEnemyHere(ctx, "Daisy!");
    if (live === undefined) return;
    const newlyStunned = stunUnit(ctx.state, live.target.instanceId, appliedByItem(ctx.item));
    ctx.log(
      newlyStunned
        ? `Daisy!: Stunned ${live.target.instanceId} here (424.1)`
        : `Daisy!: ${live.target.instanceId} was already Stunned — no-op (423.1.a.1)`,
    );
  },
};
