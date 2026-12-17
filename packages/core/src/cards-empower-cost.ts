/**
 * Round 66 — `empower` (rule 827): the Empower [Cost] ACTIVATED KEYWORD.
 *
 * RULE (re-verified R67 against the CURRENT official Core Rules, last updated
 * 2026-10-09, effective with the 2026-10-16 Radiance update — the R66 text was
 * the 2026-07-16 lock and numbered the Empower game action 441):
 *  827.1   Empower is an Activated Ability keyword.
 *  827.1.b has a cost; when the cost is paid it Empowers the SOURCE.
 *  827.1.b.1 the source is NOT a target of the ability.
 *  827.1.c.1 functionally short for "[Cost]: Empower this. Play only if not
 *            Empowered."
 *  827.1.c.2 costs may include resource AND non-resource components.
 *  827.1.c.3 text that alters the Empower cost is taken into account.
 *  827.1.c.4 text that alters the ability's timing is allowed.
 *  827.1.c.5 (NEW in 2026-10-09) an object with permission to be Empowered
 *            multiple times ignores the "Play only if not Empowered" clause.
 *  827.2   when the Empower ACTION completes the source becomes Empowered.
 *  827.2.a that is an event other effects can reference.
 *  827.3   multiple instances are separate abilities, each activatable.
 *  827.4   "has Empower" is a characteristic.
 *  442.1.a / 442.1.c.1 Empowered is normally binary. A card can grant
 *          permission to stack the status up to its printed limit.
 *
 * WHY THIS IS NOT `empowerUnit`:
 *  `empower.ts::empowerUnit` is the Mournful Witness slice — it also pushes a
 *  `whileOnBoard` +Might modifier, which is that card's [Empowered][>] clause,
 *  not the keyword. The keyword's effect is the status only
 *  (`empower.ts::empowerSource`). Reusing `empowerUnit` here would grant every
 *  Empower [Cost] card a Might bonus it never printed.
 *
 * WHY `requiresSourceNotEmpowered`:
 *  827.1.c.1's second sentence is a legality restriction, not an effect. It is
 *  enforced in `actions.ts` (enumeration + validation read the same spec field),
 *  using the source's current status count and limit (827.1.c.5).
 *
 * TARGETS: none (827.1.b.1). The keyword never targets anything.
 */
import { appliedByActivated, appliedByItem } from "./seam-events-s1.js";
import type { CardDefinition, ResolveContext, TriggerTargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { declarativeCard } from "./card-effects-spec.js";
import type { ActivatedAbilitySpec } from "./activated.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { findEmpowerSource, empowerSource } from "./empower.js";
import { empowerStackCount } from "./empower-stacks.js";
import { registerPermanentMightAura } from "./permanent-modifier.js";
import { registerEmpoweredSpellDiscount } from "./spell-discounts.js";
import { effectiveMight, findUnit, moveCardToZone, registerContinuousKeywordGrant, type ContinuousKeywordGrant } from "./effects.js";

/** Resource components of an Empower cost (827.1.c.2). */
export interface EmpowerCost {
  /** Energy component, paid through the ordinary 356 payment path. */
  energy?: number;
  /** Rune component (amount + domain), paid through `resources.payPower`. */
  power?: { amount: number; domain: string };
  /** prod-cm — live Energy reduction of the Empower cost (827.1.c.3); see primitives-prod-cm.ts. */
  energyReducedBy?: ActivatedAbilitySpec["costEnergyReduction"];
}

/**
 * Build the ActivatedAbilitySpec for one printed `[Empower] [Cost]` instance.
 * Non-resource costs (Exhaust / Kill this / XP) are already expressible on
 * `ActivatedAbilitySpec`; a card supplies them itself when it prints them.
 */
export function empowerCostAbility(cost: EmpowerCost): ActivatedAbilitySpec {
  return {
    activatedKeyword: "empower",
    snapshotSourceObject: true,
    ...(cost.energy === undefined ? {} : { costEnergy: cost.energy }),
    ...(cost.power === undefined ? {} : { costPower: cost.power }),
    ...(cost.energyReducedBy === undefined ? {} : { costEnergyReduction: cost.energyReducedBy }),
    requiresSourceNotEmpowered: true,
    effectText: "Empower this. Play only if not Empowered.",
    resolve: (ctx) => {
      // 124 / 827.1.b.1: Empower refers to the original source object, not a
      // target or the physical card after it leaves and returns. Board moves
      // preserve this key; a Non-Board zone change clears it. Legend sources
      // use the same activation snapshot and resolve from their Legend Zone.
      const source = findEmpowerSource(ctx.state, ctx.instanceId);
      if (!source || ctx.sourceObjectKey === undefined || source.boardObjectKey !== ctx.sourceObjectKey) {
        ctx.log(`Empower: source ${ctx.instanceId} is no longer the original object — no effect (124)`);
        return;
      }
      const gained = empowerSource(ctx.state, ctx.instanceId, appliedByActivated(ctx));
      ctx.log(
        gained
          ? `Empower: ${ctx.instanceId} becomes Empowered (827.2)`
          : `Empower: ${ctx.instanceId} was already Empowered — nothing happens (442.1.c)`,
      );
    },
  };
}

// ─── Real consumer: Applied Researchers (ven-055-166) ─────────
//

//   4 Energy, no Power, 4 Might, domain ["Mind"].
// Printed text:
//   "[Empower] [3]: Empower me. Use only if not Empowered.
//    [Empowered][>] Your spells cost [1][rainbow] less, to a minimum of [1]."
//

export const APPLIED_RESEARCHERS_ENTITY_ID = "Applied Researchers::Unit";

/** `[Empower] [3]` — a pure Energy cost (827.1.c.2). */
export const APPLIED_RESEARCHERS_EMPOWER_ENERGY = 3;

export const AppliedResearchers: CardDefinition = {
  entityId: APPLIED_RESEARCHERS_ENTITY_ID,
  name: "Applied Researchers",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "" },
  targets: [],
  requires: ["empower"],
  supportNotes: [],
  ruleBasis:
    "ven-055-166; '[Empower] [3]: Empower me. Use only if not Empowered.'; " +
    "827.1.b (cost Empowers the source), 827.1.c.1 (play only if not Empowered), " +
    "827.2 (source becomes Empowered), 443.1 / 443.2 (binary state, board only)",
  resolve: () => {},
};

// ─── Real consumers: Punching Poro (ven-007-166) / Escaped Grayback (ven-124-166) ──
//
// Punching Poro:    "[Empower] — Discard 1 (Pay the cost: Empower me. Use only if
//                   not Empowered.) [Empowered][>] I have +1 [M]."   Energy 2, Might 2.
// Escaped Grayback: "[Empower] — Kill a friendly unit (Pay the cost: Empower me. Use
//                   only if not Empowered.) [Empowered][>] I have +2 [M]."  Energy 3, Might 3.
//
// Both Empower costs are NON-RESOURCE components (827.1.c.2): a hand discard
// (`costDiscardFromHand`, 423.1.a) and a friendly-unit kill (`costKillFriendlyUnit`,
// 056.2). Neither cost is a target (827.1.b.1). Both [Empowered][>] Might clauses are
// derived self-auras (828.1.b, permanent-modifier.ts `amountWhenEmpowered`): they
// follow the live status, so Disempower and a re-Empower need no bookkeeping.

export const PUNCHING_PORO_ENTITY_ID = "Punching Poro::Unit";
export const ESCAPED_GRAYBACK_ENTITY_ID = "Escaped Grayback::Unit";

/** "[Empowered][>] I have +1 [M]." (Punching Poro) */
export const PUNCHING_PORO_MIGHT_WHEN_EMPOWERED = 1;
/** "[Empowered][>] I have +2 [M]." (Escaped Grayback) */
export const ESCAPED_GRAYBACK_MIGHT_WHEN_EMPOWERED = 2;

export const PunchingPoro: CardDefinition = {
  entityId: PUNCHING_PORO_ENTITY_ID,
  name: "Punching Poro",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "" },
  targets: [],
  requires: ["empower", "empowered", "discard"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ven-007-166; '[Empower] — Discard 1 (Pay the cost: Empower me. Use only if not Empowered.) " +
    "[Empowered][>] I have +1 Might.' — 827.1.b/827.1.b.1 (cost Empowers the source, not a target), " +
    "827.1.c.1 (play only if not Empowered), 827.1.c.2 (non-resource cost: discard 1), 423.1.a (discard), " +
    "827.2/443.1 (status), 442.1.b/442.1.c (no re-Empower), 828.1.b (clause held with the status), " +
    "143.2.c (+1 Might).",
  resolve: () => {},
};

export const EscapedGrayback: CardDefinition = {
  entityId: ESCAPED_GRAYBACK_ENTITY_ID,
  name: "Escaped Grayback",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "" },
  targets: [],
  requires: ["empower", "empowered", "kill"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ven-124-166; '[Empower] — Kill a friendly unit (Pay the cost: Empower me. Use only if not Empowered.) " +
    "[Empowered][>] I have +2 Might.' — 827.1.b/827.1.b.1 (cost Empowers the source, not a target), " +
    "827.1.c.1 (play only if not Empowered), 827.1.c.2 (non-resource cost: kill a friendly unit), " +
    "056.2 / 429.2 (kill → owner's Trash), 827.2/443.1 (status), 442.1.b/442.1.c, 828.1.b, 143.2.c (+2 Might). " +
    "The printed text names no exclusion, so the source itself may be the unit killed.",
  resolve: () => {},
};

// ─── Mel, Defiant Soul (ven-110-166) ─────────────────────────────────────────
//
// "[Empower] — Discard a spell (Pay the cost: Empower me. Use only if not Empowered.)
//  When I become [Empowered], banish an enemy unit at a battlefield with 3 [M] or less."
//
// Energy 5, Might 4. The Empower cost is a non-resource hand discard restricted to Spells
// (423.1.a / 827.1.c.2). The banish clause is a source-self "empowered" trigger (827.2.a):
// it fires when Mel herself becomes Empowered; its target is chosen when the trigger is put
// on the Chain (403.2). Only opponent units are legal targets ("an enemy unit").
// Alternate Art / Overnumbered printings are separate entities and are NOT registered here.

export const MEL_DEFIANT_SOUL_ENTITY_ID = "Mel Defiant Soul::Unit";
/** "banish an enemy unit at a battlefield with 3 [M] or less" */
export const MEL_DEFIANT_SOUL_BANISH_MIGHT_MAX = 3;

const enemyBattlefieldUnitAtMost3: TriggerTargetSpec = {
  description: "an enemy unit at a battlefield with 3 Might or less",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    return (
      unit !== undefined &&
      unit.zone === "battlefield" &&
      unit.controllerId !== controllerId &&
      effectiveMight(state, unit) <= MEL_DEFIANT_SOUL_BANISH_MIGHT_MAX
    );
  },
};

export const MelDefiantSoul: CardDefinition = {
  entityId: MEL_DEFIANT_SOUL_ENTITY_ID,
  name: "Mel - Defiant Soul",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "" },
  targets: [],
  requires: ["empower", "empowered", "discard", "triggered-ability", "banish"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ven-110-166; '[Empower] — Discard a spell (Pay the cost: Empower me. Use only if not Empowered.) " +
    "When I become [Empowered], banish an enemy unit at a battlefield with 3 [M] or less.' — " +
    "827.1.b/827.1.b.1 (cost Empowers the source, not a target), 827.1.c.1 (play only if not Empowered), " +
    "827.1.c.2 (non-resource cost: discard a Spell), 423.1.a (discard), 827.2.a (source-self empowered event), " +
    "442.1.b/c (no re-Empower), 403.2 (trigger target), 403.4 (no legal target → removed), 383.4 (trigger).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "empowered",
      targets: [enemyBattlefieldUnitAtMost3],
      ruleBasis:
        "core-20261009: ven-110-166 — 'When I become [Empowered], banish an enemy unit at a battlefield with 3 [M] or less.' " +
        "(827.2.a, 403.2, 403.4, 383.4.a)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const unit = targetId === undefined ? undefined : findUnit(ctx.state, targetId);
        if (
          unit === undefined ||
          unit.zone !== "battlefield" ||
          unit.controllerId === ctx.item.controllerId ||
          effectiveMight(ctx.state, unit) > MEL_DEFIANT_SOUL_BANISH_MIGHT_MAX
        ) {
          ctx.log("Mel, Defiant Soul: target is no longer a legal enemy unit at a battlefield with 3 Might or less — no banish");
          return;
        }
        moveCardToZone(ctx.state, unit, "banishment", { banishSource: MEL_DEFIANT_SOUL_ENTITY_ID });
        ctx.log(`Mel, Defiant Soul: banished ${unit.instanceId} (enemy unit, 3 Might or less)`);
      },
    },
  ],
};

function melDefiantSoulAbilities(): ActivatedAbilitySpec[] {
  return [
    {
      ...empowerCostAbility({}),
      costDiscardFromHand: { count: 1, types: ["Spell"] },
      effectText: "Empower this (discard a Spell). Play only if not Empowered.",
    },
  ];
}

function punchingPoroAbilities(): ActivatedAbilitySpec[] {
  return [
    {
      ...empowerCostAbility({}),
      costDiscardFromHand: { count: 1, types: ["Unit", "Gear", "Spell"] },
      effectText: "Empower this (discard 1). Play only if not Empowered.",
    },
  ];
}

function escapedGraybackAbilities(): ActivatedAbilitySpec[] {
  return [
    {
      ...empowerCostAbility({}),
      costKillFriendlyUnit: { scope: "friendly" },
      effectText: "Empower this (kill a friendly unit). Play only if not Empowered.",
    },
  ];
}

const kayle = declarativeCard({
  entityId: "Kayle Justified::Unit", name: "Kayle, Justified", cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "" }, targets: [],
  requires: ["empower", "empowered", "permanent-modifier", "deflect", "ganking"], empowerStackLimit: 3,
  ruleBasis: "core-20261009: ven-134-166 / ven-185-166, 442.1.c.1, 443.1.b, 827.1.c.5",
}, []);

const hasThreeEmpowerStacks: ContinuousKeywordGrant["condition"] = (_state, unit) => empowerStackCount(unit) >= 3;

export function registerEmpowerCostCards(): void {
  if (!hasCardDefinition(kayle.entityId)) registerCard(kayle);
  registerActivatedAbilities(kayle.entityId, [{ ...empowerCostAbility({ energy: 3 }), effectText: "Empower me." }]);
  registerPermanentMightAura(kayle.entityId, [{ scope: { kind: "self" }, amount: 2, perMatch: { kind: "sourceEmpowerStacks" } }]);
  registerContinuousKeywordGrant({ entityId: kayle.entityId, keywords: ["Deflect 3", "Ganking"], condition: hasThreeEmpowerStacks });
  const helm: CardDefinition = {
    entityId: "Helm of Suppression::Gear", name: "Helm of Suppression", cardType: "Gear",
    cost: { energy: 4, powerAmount: 1, powerDomain: "Calm" }, targets: [], requires: ["empower"],
    opposingSpellSurcharge: { energy: 1, universalPowerWhileEmpowered: 1 },
    ruleBasis: "core-20261009: ven-045-166, 356.3, 827.1.c.1", resolve: () => {},
  };
  if (!hasCardDefinition(helm.entityId)) registerCard(helm);
  if (!activatedAbilitiesOf(helm.entityId).length) {
    registerActivatedAbilities(helm.entityId, [empowerCostAbility({ energy: 4, power: { amount: 1, domain: "Calm" } })]);
  }
  registerEmpoweredSpellDiscount(AppliedResearchers.entityId, { energy: 1, power: 1, minimumEnergy: 1 });
  if (!hasCardDefinition(AppliedResearchers.entityId)) registerCard(AppliedResearchers);
  registerActivatedAbilities(AppliedResearchers.entityId, [
    empowerCostAbility({ energy: APPLIED_RESEARCHERS_EMPOWER_ENERGY }),
  ]);

  if (!hasCardDefinition(PunchingPoro.entityId)) registerCard(PunchingPoro);
  if (activatedAbilitiesOf(PunchingPoro.entityId).length === 0) {
    registerActivatedAbilities(PunchingPoro.entityId, punchingPoroAbilities());
  }
  // Idempotent: the aura table is keyed by entityId.
  registerPermanentMightAura(PunchingPoro.entityId, [
    { amount: 0, amountWhenEmpowered: PUNCHING_PORO_MIGHT_WHEN_EMPOWERED, scope: { kind: "self" } },
  ]);

  if (!hasCardDefinition(MelDefiantSoul.entityId)) registerCard(MelDefiantSoul);
  if (activatedAbilitiesOf(MelDefiantSoul.entityId).length === 0) {
    registerActivatedAbilities(MelDefiantSoul.entityId, melDefiantSoulAbilities());
  }

  if (!hasCardDefinition(EscapedGrayback.entityId)) registerCard(EscapedGrayback);
  if (activatedAbilitiesOf(EscapedGrayback.entityId).length === 0) {
    registerActivatedAbilities(EscapedGrayback.entityId, escapedGraybackAbilities());
  }
  registerPermanentMightAura(EscapedGrayback.entityId, [
    { amount: 0, amountWhenEmpowered: ESCAPED_GRAYBACK_MIGHT_WHEN_EMPOWERED, scope: { kind: "self" } },
  ]);
}

registerEmpowerCostCards();
