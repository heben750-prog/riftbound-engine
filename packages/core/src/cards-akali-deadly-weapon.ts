/**
 * Akali, Deadly Weapon (ven-021-166) — Unit, 3 Energy, 0 Power, 3 Might, Fury.
 *
 * and text.richText.body, cross-checked against card-pool-entities.json printings):
 *   [Empower] :rb_energy_2::rb_rune_fury: (Empower me. Use only if not Empowered.)
 *   When I move, you may deal 1 to a unit at a battlefield I moved to or from.
 *   If I'm [Empowered], deal 2 instead.
 *   [Empowered][>] I have +1 Might.
 *
 * Mechanisms and where they come from (no new Empower machinery):
 *  - `[Empower] 2 Energy + 1 Fury` is the Empower [Cost] keyword (827.1.b, 827.1.c.1,
 *    827.1.c.2). It is built by `cards-empower-cost.ts::empowerCostAbility`, which
 *    charges the printed cost through the ordinary 356 payment path, refuses an
 *    already-Empowered source (requiresSourceNotEmpowered), and applies the STATUS
 *    only (827.2 / 443.1). The source is not a target (827.1.b.1).
 *  - `[Empowered][>] I have +1 Might` is a derived self-aura that follows the live
 *    status (828.1.b, 443.1.a; permanent-modifier.ts `amountWhenEmpowered`), exactly
 *    as Punching Poro / Escaped Grayback. A re-Empower cannot stack it (442.1.b/c).
 *  - "When I move" is a `moved` trigger on this source (383.1 / 383.4). A Recall is
 *    not a Move and never fires it (458.1). The event snapshot records the Move's
 *    destination (`eventBattlefieldIndex`) and, when it started on a Battlefield, its
 *    origin (`eventFromBattlefieldIndex`).
 *  - "you may" is `optional: true` (383.3.a / 403.1): the controller may decline at
 *    finalization. The target is "a unit at a battlefield I moved to or from": the
 *    spec's `eventBattlefields: "movedToOrFrom"` restricts candidates to a Unit on the
 *    destination or origin Battlefield (triggers.ts::triggerTargetWithinEventBattlefields),
 *    enforced at enumeration AND validation through the one shared predicate.
 *  - "If I'm [Empowered], deal 2 instead" reads the LIVE status at resolution (the
 *    instruction's own condition), so the amount is 2 only while the status is held.
 *  - The damage is Akali's own Deal (418.6, sourceType "unit"). It goes through the
 *    shared `dealDamage` primitive, so prevention, bonus and the Deal event behave as
 *    for every other Deal. A target that left the scope before resolution is Ignored
 *    (359.3.e.5), and no damage is dealt.
 *
 * Boundaries deliberately NOT guessed:
 *  - A Base→Battlefield Move has no origin Battlefield, so only the destination is
 *    eligible. A Battlefield→Base Move has no destination Battlefield, so only the
 *    origin is eligible. Those are the literal rules of "moved to or from".
 *  - Akali may target herself when she is a Unit at the Battlefield she moved to or
 *    from. The printed text has no "another" restriction, so none is added.
 *
 */
import type { CardDefinition, ResolveContext, TriggerTargetSpec, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { empowerCostAbility } from "./cards-empower-cost.js";
import { dealDamage, findUnit } from "./effects.js";
import { isEmpowered } from "./empower.js";
import { registerPermanentMightAura } from "./permanent-modifier.js";

export const AKALI_DEADLY_WEAPON_ENTITY_ID = "Akali Deadly Weapon::Unit";

/** `[Empower] 2 Energy + 1 Fury` (printed; rb_energy_2 + rb_rune_fury). */
export const AKALI_DEADLY_WEAPON_EMPOWER_ENERGY = 2;
export const AKALI_DEADLY_WEAPON_EMPOWER_FURY = 1;

/** "[Empowered][>] I have +1 Might." */
export const AKALI_DEADLY_WEAPON_MIGHT_WHEN_EMPOWERED = 1;

/** "When I move, you may deal 1 … If I'm [Empowered], deal 2 instead." */
export const AKALI_DEADLY_WEAPON_DAMAGE = 1;
export const AKALI_DEADLY_WEAPON_DAMAGE_WHEN_EMPOWERED = 2;

/**
 * "a unit at a battlefield I moved to or from" — exactly one target (the "you may"
 * is the optional decline, not a count of zero). Candidates are Units at a Battlefield
 * and are further restricted to the Move's destination/origin Battlefield through
 * `eventBattlefields` (enforced by the shared trigger-target predicate).
 */
const unitAtMoveBattlefield: TriggerTargetSpec = {
  description: "a unit at a battlefield I moved to or from",
  countMin: 1,
  countMax: 1,
  sourceZones: ["battlefield"],
  eventBattlefields: "movedToOrFrom",
  isValid: (state, instanceId) => {
    const unit = findUnit(state, instanceId);
    return unit !== undefined && unit.zone === "battlefield";
  },
};

const akaliMoveTrigger: TriggeredAbilityDefinition = {
  when: "moved",
  optional: true,
  targets: [unitAtMoveBattlefield],
  ruleBasis:
    "core-20261009: ven-021-166; 'When I move, you may deal 1 to a unit at a battlefield I moved to or " +
    "from. If I'm [Empowered], deal 2 instead.' — 383.1/383.4 (moved event of this source; a Recall, 458.1, " +
    "is not a Move), 383.3.a / 403.1 (you may), 403.2 (one chosen target), 355.9.a (battlefield Unit), " +
    "418.6 (Deal from Akali), 359.3.e.5 (target left the scope: no effect), 828.1.b / 443.1 (Empowered " +
    "read live when the instruction resolves).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const target = targetId !== undefined ? findUnit(state, targetId) : undefined;
    // "a battlefield I moved to or from": re-check against the Move snapshot at
    // resolution (359.3.e.5). A Base location contributes no Battlefield.
    const inScope =
      target !== undefined &&
      target.zone === "battlefield" &&
      target.battlefieldIndex !== undefined &&
      (target.battlefieldIndex === item.triggerEventBattlefieldIndex ||
        target.battlefieldIndex === item.triggerEventFromBattlefieldIndex);
    if (target === undefined || !inScope) {
      ctx.log(
        `Akali, Deadly Weapon: target ${String(targetId)} is no longer a unit at a battlefield the Move ` +
          `touched — no effect (359.3.e.5)`,
      );
      return;
    }
    const amount = isEmpowered(state, item.instanceId)
      ? AKALI_DEADLY_WEAPON_DAMAGE_WHEN_EMPOWERED
      : AKALI_DEADLY_WEAPON_DAMAGE;
    dealDamage(state, {
      sourceObjectId: item.instanceId,
      sourceType: "unit",
      responsiblePlayerId: item.controllerId,
      targetUnitId: target.instanceId,
      baseAmount: amount,
      damageProperties: {},
      originatingEffectId: AKALI_DEADLY_WEAPON_ENTITY_ID,
    });
    ctx.log(
      `Akali, Deadly Weapon: dealt ${amount} to ${target.instanceId} for moving ` +
        `${isEmpowered(state, item.instanceId) ? "(Empowered, 828.1.b)" : "(not Empowered)"} (418.6)`,
    );
  },
};

export const AkaliDeadlyWeapon: CardDefinition = {
  entityId: AKALI_DEADLY_WEAPON_ENTITY_ID,
  name: "Akali, Deadly Weapon",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "" },
  targets: [],
  requires: ["empower", "empowered", "triggered-ability", "move", "damage"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ven-021-166; '[Empower] 2 Energy + 1 Fury (Empower me. Use only if not Empowered.) When I " +
    "move, you may deal 1 to a unit at a battlefield I moved to or from. If I'm [Empowered], deal 2 instead. " +
    "[Empowered][>] I have +1 Might.' — 827.1.b/827.1.b.1/827.1.c.1/827.1.c.2 (Empower cost), 827.2/443.1 " +
    "(status), 442.1.b/c (no re-Empower), 828.1.b (Empowered clause held with the status), 383.1/383.4 (moved " +
    "event), 383.3.a/403.1 (you may), 418.6 (Deal).",
  resolve: () => {},
  triggeredAbilities: [akaliMoveTrigger],
};

/**
 * Registration (idempotent; the registry and activated-ability table are keyed by
 * entityId). Called from cards-real.ts next to the other batch registrations.
 */
export function registerAkaliDeadlyWeaponAll(): void {
  if (!hasCardDefinition(AkaliDeadlyWeapon.entityId)) registerCard(AkaliDeadlyWeapon);
  if (activatedAbilitiesOf(AkaliDeadlyWeapon.entityId).length === 0) {
    registerActivatedAbilities(AkaliDeadlyWeapon.entityId, [
      empowerCostAbility({
        energy: AKALI_DEADLY_WEAPON_EMPOWER_ENERGY,
        power: { amount: AKALI_DEADLY_WEAPON_EMPOWER_FURY, domain: "Fury" },
      }),
    ]);
  }
  // 828.1.b: "[Empowered][>] I have +1 Might" — a derived self-aura that follows the status.
  registerPermanentMightAura(AkaliDeadlyWeapon.entityId, [
    {
      amount: 0,
      amountWhenEmpowered: AKALI_DEADLY_WEAPON_MIGHT_WHEN_EMPOWERED,
      scope: { kind: "self" },
    },
  ]);
}
