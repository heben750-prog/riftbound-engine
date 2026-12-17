/**
 * Round 20 Stream B — a REAL card with a [Buff] Activated Ability.
 *
 *   Enthralling Protector — unl-162-219. Unit (Order, Uncommon).
 *   Data (cards-20260909 snapshot, card-pool-entities.json): 2 Energy,
 *   power null (0), 2 Might, domain ["Order"].
 *   Printed text: "[Hunt] (When I conquer or hold, gain 1 XP.)
 *                  Spend 2 XP: [Buff] me. (Give me a +1 [M] buff if I don't
 *                  have one.)"
 *
 * Two separate mechanisms, both already implemented and tested:
 *
 *  1. [Hunt] (823.1) — the SAME shared factory as Voracious Gromp / Herald of
 *     Spring (cards-hunt.ts::huntScoreAbility). "When I Conquer or Hold, my
 *     controller gains 1 XP" is a Conquer Score ability (471.1 / 473.2.a /
 *     383.4.c) plus a Hold Score ability (471.2 / 473.2.b / 383.4.d); the XP
 *     primitive is effects.ts::addXpEffect. Nothing here changes Hunt.
 *
 *  2. "Spend 2 XP: [Buff] me." — an Activated Ability (377.1: a cost before
 *     the ":", an effect after it). Base cost = 2 XP (204.1.b / 730.2);
 *     the effect is the Buff primitive (buffs.ts::buffUnit, 1 Might while on
 *     board and no stacking when a buff is already present). The ability is
 *     registered in activated.ts keyed by this entityId and driven by the
 *     `activateAbility` action in actions.ts (145.2: a Unit's Activated
 *     Ability may be executed during the controlling player's Main Phase in
 *     an Open State, never during a Showdown).
 *
 * Scope limit (recorded, not silently dropped): activation resolves the
 * ability directly in the resolver instead of opening a Closed-State response
 * window (377.3.b.2), matching the documented off-chain Equip v0 slice. This
 * is a timing-window gap only — the cost payment, the buff and the once-per-
 * activation semantics are exactly as printed. Because of it `supportNotes`
 * stays non-empty and the entity is NOT claimed fully supported.
 *
 * Cards are registered once, at module load, in the same side-effect style as
 * cards-hunt.ts / cards-level.ts / cards-accelerate.ts.
 */
import type { CardDefinition } from "./carddefs.js";
import { registerCard, hasCardDefinition } from "./carddefs.js";
import { huntScoreAbility } from "./cards-hunt.js";
import { registerActivatedAbilities } from "./activated.js";
import { buffUnit } from "./buffs.js";
import { findBoardCard } from "./gear.js";
import { appliedByActivated } from "./seam-events-s1.js";

/** Printed "[Hunt]" with X omitted — presumed to be 1 (823.1.c.2). */
export const ENTHRALLING_PROTECTOR_HUNT = 1;
/** Printed "Spend 2 XP:" base cost (730.2). */
export const ENTHRALLING_PROTECTOR_ACTIVATE_XP = 2;

export const EnthrallingProtector: CardDefinition = {
  entityId: "Enthralling Protector::Unit",
  name: "Enthralling Protector",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  // "xp" = the Hunt gain and the activation cost; "buff" = the Buff primitive
  // the activated ability resolves; "activated-ability" is deliberately NOT
  // declared here because it is not a vocabulary entry of the mechanic
  // registry — the activation path is proven by the dedicated test instead.
  requires: ["xp", "buff"],
  // [Hunt] is backed by the shared cards-hunt.ts factory and the Buff effect
  // by buffs.ts. Round 21 Stream A placed the activated ability on the Chain
  // and added the 377.3.b.2 response window; there is no remaining printed
  // clause, so supportNotes is empty and the card is fully supported.
  supportNotes: [],
  ruleBasis:
    "unl-162-219; [Hunt] — 'When I conquer or hold, gain 1 XP' (rules 823.1, " +
    "471.1, 473.2.a, 383.4.c, 471.2, 473.2.b, 383.4.d, 730.1); " +
    "'Spend 2 XP: [Buff] me.' — activated ability (rules 377.1, 204.1.b, " +
    "145.2, 730.2, 203/203.1), [Buff] = +1 [M] while on board, no stacking " +
    "(buffs.ts, 143.2.c).",
  // A Unit is not a spell: playing it runs no effect of its own. Both printed
  // clauses are a Triggered Ability and an Activated Ability respectively.
  resolve: () => {},
  triggeredAbilities: [
    huntScoreAbility("conquered", ENTHRALLING_PROTECTOR_HUNT, "Enthralling Protector"),
    huntScoreAbility("held", ENTHRALLING_PROTECTOR_HUNT, "Enthralling Protector"),
  ],
};

/**
 * "Spend 2 XP: [Buff] me."
 *
 * The XP is spent by the ACTION resolver (actions.ts::applyActivateAbility)
 * before this runs, so a rejected activation leaves no XP behind and a
 * successful one can never resolve without paying (203.1: the Cost must be
 * paid to get the linked Effect). The effect itself is the single Buff
 * primitive — buffUnit is idempotent when a buff is already present, exactly
 * as the printed reminder says ("if I don't have one").
 */
export function registerEnthrallingProtectorAbilities(): void {
  registerActivatedAbilities(EnthrallingProtector.entityId, [
    {
      costXp: ENTHRALLING_PROTECTOR_ACTIVATE_XP,
      resolve: (ctx) => {
        // If the source permanent left the Board during the response window,
        // the ability still resolves but the effect has no object to modify.
        // Do not throw from a resolution (that would strand the Chain); log
        // the no-op instead.
        if (!findBoardCard(ctx.state, ctx.instanceId)) {
          ctx.log(`Enthralling Protector: source ${ctx.instanceId} left the board — Buff has no effect`);
          return;
        }
        const gained = buffUnit(ctx.state, ctx.instanceId, appliedByActivated(ctx));
        ctx.log(
          gained
            ? `Enthralling Protector: spent ${ENTHRALLING_PROTECTOR_ACTIVATE_XP} XP — [Buff] +1 Might`
            : `Enthralling Protector: spent ${ENTHRALLING_PROTECTOR_ACTIVATE_XP} XP — already buffed, no second buff`,
        );
      },
    },
  ]);
}

export function registerBuffCards(): void {
  if (!hasCardDefinition(EnthrallingProtector.entityId)) {
    registerCard(EnthrallingProtector);
  }
  registerEnthrallingProtectorAbilities();
}

registerBuffCards();
