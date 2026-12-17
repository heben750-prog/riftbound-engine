/**
 * Kennen, Keeper of Balance (ven-135-166, Vendetta #135, Rare, Order, Champion Unit,
 * 3 Energy, 2 Might) — BOTH printed clauses.
 *
 * Printed:
 *   "[Hidden] (Hide now for :rb_rune_rainbow: to react with later for :rb_energy_0:.)"
 *   "When you play me or I attack, you may pay :rb_energy_2: to [Stun] a unit.
 *    (It doesn't deal combat damage this turn.)"
 *   "While there's a stunned enemy unit here, I have +2 :rb_might:."
 *
 * Clause 1 (feat/attack-declaration) — "When you play me or I attack":
 *  - 383.4.a.1 ("When you play me"): `when: "played"` on this card's own play.
 *  - 383.4.e.2 / 383.4.b ("When I attack"): `when: "attacked"`. The Attacker
 *    designation is produced by the real Move path (`actions.ts` moveUnit →
 *    `combat.ts::triggerShowdown` → `attackEvents` → `triggers.ts` `attacked`),
 *    once per Unit per Combat (464.2.c.3). The event carries the attacking Unit's
 *    instance id, controller and Battlefield, so no event shape change is needed.
 *  - 403.1.b.1 / 405.1: "you may pay [2]" is an optional ability BASE cost,
 *    answered by `chooseTriggerCost`; declining removes the item with no effect.
 *  - 403.2 / 355.9: "a unit" is any face-up Board Unit (either player's, Base or
 *    any Battlefield). It is NOT scoped to "here", so `sourceZones` stays at the
 *    default `board`.
 *  - 423/424.1 / 423.1.a.1: [Stun] via `stun.ts::stunUnit`, idempotent.
 *
 * Clause 2 (feat/conditional-static-might) — "While there's a stunned enemy unit
 * here, I have +2 [M]":
 *  - A derived `selfWhileStunnedEnemyHere` Might aura, read live on every
 *    `effectiveMight` call (permanent-modifier.ts). No base might is written;
 *    nothing is stored (652.2.c).
 *
 * With both clauses present `supportNotes` is empty (the card is no longer refused
 * at admission). Merged by INTEGRATE-BB4; the two branches each previously listed
 * the other clause as unimplemented.
 */
import type { CardDefinition, ResolveContext, TriggerTargetSpec, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { findUnit } from "./effects.js";
import { registerPermanentMightAura } from "./permanent-modifier.js";
import { stunUnit } from "./stun.js";
import { appliedByItem } from "./seam-events-s1.js";
import type { CardInstance, GameState } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

export const KENNEN_KEEPER_OF_BALANCE_ENTITY_ID = "Kennen Keeper of Balance::Unit";

/** Kennen's printed energy cost for the optional Stun. Printed `:rb_energy_2:`. */
export const KENNEN_KEEPER_STUN_COST = Object.freeze({ energy: 2, powerAmount: 0, powerDomain: "Universal" });

/** A face-up Board Unit (Base or Battlefield) — 355.9.a.1; facedown cards are not Units. */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/** "a unit" — either player's face-up Board Unit (355.9; no "here" restriction). */
const anyBoardUnit: TriggerTargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

/**
 * The shared body of the two Kennen timings. Both timings are one printed
 * ability ("When you play me or I attack") with the same optional cost, target
 * and effect; they differ only in `when`.
 */
function kennenStunBody(
  label: string,
  ruleBasis: string,
): Pick<TriggeredAbilityDefinition, "cost" | "targets" | "ruleBasis" | "resolve"> {
  return {
    cost: KENNEN_KEEPER_STUN_COST,
    targets: [anyBoardUnit],
    ruleBasis,
    resolve: (ctx: ResolveContext) => {
      // 359.3.e.5: the chosen unit must still be a face-up Board Unit at resolution.
      const targetId = ctx.item.targetInstanceIds[0];
      const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
      if (target === undefined) {
        ctx.log(`${label}: target is no longer a face-up Board Unit — no Stun (359.3.e.5)`);
        return;
      }
      // 424.1 / 423.1.a.1: Stun is idempotent; re-stunning is a no-op.
      const newlyStunned = stunUnit(ctx.state, target.instanceId, appliedByItem(ctx.item));
      ctx.log(
        newlyStunned
          ? `${label}: stunned ${target.instanceId} (424.1)`
          : `${label}: ${target.instanceId} was already stunned — no-op (423.1.a.1)`,
      );
    },
  };
}

/** Printed "…I have +2 [M]." */
export const KENNEN_KEEPER_STUNNED_ENEMY_AMOUNT = 2;

/**
 * The derived static aura. `selfWhileStunnedEnemyHere` judges the live
 * predicate `stunnedEnemyUnitHere` at the source's location; the affected set is
 * the source alone.
 */
export const KENNEN_KEEPER_OF_BALANCE_AURAS = Object.freeze([
  {
    amount: KENNEN_KEEPER_STUNNED_ENEMY_AMOUNT,
    scope: { kind: "selfWhileStunnedEnemyHere" } as const,
  },
]);

/** Kennen, Keeper of Balance — see the file header for the rule basis. */
export const KennenKeeperOfBalance: CardDefinition = {
  entityId: KENNEN_KEEPER_OF_BALANCE_ENTITY_ID,
  name: "Kennen, Keeper of Balance",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: [
    "hidden",
    "triggered-ability",
    "targeting",
    "stun",
    "power-payment",
    "permanent-modifier",
    "continuous-effect",
  ],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ven-135-166; '[Hidden] When you play me or I attack, you may pay [2] to " +
    "[Stun] a unit. While there's a stunned enemy unit here, I have +2 [M].' — 811 (Hidden " +
    "keyword), 383.4.a.1 (play trigger), 383.4.e.2/383.4.b (attack trigger, once per Combat per " +
    "Unit: 464.2.c.3), 403.1.b.1/405.1 (optional [2] base cost), 403.2/355.9 ('a unit', no " +
    "'here' scope), 424.1/423.1.a.1 (Stun, idempotent); static: 143.2.c (Might modifier), " +
    "812.1/812.2 (static ability continuously active while on the Board), 424.1.a (Stunned is a " +
    "binary status), 652.2.c (derived, never stored). 'Here' = the same Battlefield, or the Base " +
    "when both are in the Base.",
  // A Unit is not a spell: playing it runs no effect of its own.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ...kennenStunBody(
        "Kennen Keeper of Balance (play)",
        "core-20261009: ven-135-166 — 'When you play me, you may pay [2] to [Stun] a unit.' " +
          "(383.4.a.1, 403.1.b.1/405.1, 403.2/355.9, 424.1/423.1.a.1)",
      ),
    },
    {
      when: "attacked",
      ...kennenStunBody(
        "Kennen Keeper of Balance (attack)",
        "core-20261009: ven-135-166 — 'When I attack, you may pay [2] to [Stun] a unit.' " +
          "(383.4.e.2/383.4.b, 464.2.c.3, 403.1.b.1/405.1, 403.2/355.9, 424.1/423.1.a.1)",
      ),
    },
  ],
};

/**
 * Register Kennen's definition and her derived stunned-enemy Might aura (idempotent;
 * global scope: a standard ven printing, not RAD).
 */
export function registerKennenKeeperOfBalance(): void {
  if (!hasCardDefinition(KennenKeeperOfBalance.entityId)) {
    registerCard(KennenKeeperOfBalance);
  }
  registerPermanentMightAura(
    KENNEN_KEEPER_OF_BALANCE_ENTITY_ID,
    KENNEN_KEEPER_OF_BALANCE_AURAS,
  );
}
