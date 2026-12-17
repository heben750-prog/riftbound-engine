/**
 * B5b — Conscription (unl-140-219, Unleashed, Rare Spell, Chaos).
 *   "You may spend 5 XP as an additional cost to play this. Choose an enemy
 *    unit at a battlefield with 3 [Might] or less. If you paid the additional
 *    cost, choose any enemy unit at a battlefield instead. Take control of it,
 *    exhaust it, and recall it."
 * Printed cost: 5 Energy + 2 Chaos Power (attributes.energy=5, power=2).
 * No [Action] / [Reaction] keyword: a plain Spell, played in the Neutral Open
 * State on your own turn (155), never in a Showdown (313.1.a).
 *
 * Rule evidence:
 *  - 131.2 / 356.1: the optional XP is part of the total cost, paid before the
 *    spell is finalized (pendingPlay pay-xp, additional-cost.ts).
 *  - 422.3: the paid option is offered only when the WHOLE play stays payable
 *    (XP ≥ 5 AND the printed cost). With less XP it is not offered and the
 *    play is judged unpaid (the 3-Might limit binds).
 *  - 355.9 / 359.3.e.5: the target is chosen at play under the rule in force
 *    (`TargetSpec.isValidWhenOptionalCostUnpaid`, actions.ts) and re-checked
 *    at resolution; a mistargeted spell performs nothing.
 *  - 188 / 182 / 183 / 458.1: control change + recall through the SAME
 *    primitives as Possession — `card-control.ts::changeCardControl` for a
 *    card Unit, `tokens.ts::changeTokenControl` for a token (B5a).
 *  - 416.2: "exhaust it" after the recall (Exhaust is not a Move).
 *
 * The paid fact is read from `ChainItem.paidAdditionalCost` (written only when
 * true, so an unpaid play serializes exactly as before). No ChainItem field is
 * added.
 */
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { enemyBattlefieldUnit, takeUnitControl } from "./card-control.js";
import { effectiveMight, exhaustEffect } from "./effects.js";
import { findBoardCard } from "./gear.js";

export const CONSCRIPTION_ENTITY_ID = "Conscription::Spell";
/** Printed additional cost: spend 5 XP (fixed, not a range). */
export const CONSCRIPTION_XP_COST = 5;
/** Printed limit on the unpaid choice: 3 [Might] or less. */
export const CONSCRIPTION_MIGHT_LIMIT = 3;

/** Structural read of the paid fact without widening the shared ChainItem type. */
function additionalCostPaid(item: ResolveContext["item"]): boolean {
  return (item as unknown as { paidAdditionalCost?: boolean }).paidAdditionalCost === true;
}

const conscriptionTarget: TargetSpec = {
  description: "an enemy unit at a battlefield (3 [might] or less unless the additional cost is paid)",
  countMin: 1,
  countMax: 1,
  // Paid (or the paid option is payable while the target is chosen): any enemy unit.
  isValid: (state, instanceId, _chosen, controllerId) =>
    enemyBattlefieldUnit(state, instanceId, controllerId) !== undefined,
  // Unpaid: 3 [Might] or less.
  isValidWhenOptionalCostUnpaid: (state, instanceId, _chosen, controllerId) =>
    enemyBattlefieldUnit(state, instanceId, controllerId) !== undefined
    && effectiveMight(state, findBoardCard(state, instanceId)!) <= CONSCRIPTION_MIGHT_LIMIT,
};

export const Conscription: CardDefinition = {
  entityId: CONSCRIPTION_ENTITY_ID,
  name: "Conscription",
  cardType: "Spell",
  cost: {
    energy: 5,
    powerAmount: 2,
    powerDomain: "Chaos",
    additionalCost: { kind: "pay-xp", amount: CONSCRIPTION_XP_COST, optional: true },
  },
  targets: [conscriptionTarget],
  requires: ["targeting", "power-payment", "additional-cost"],
  supportNotes: [],
  ruleBasis:
    "unl-140-219; printed 'You may spend 5 XP as an additional cost to play this. " +
    "Choose an enemy unit at a battlefield with 3 [Might] or less. If you paid the " +
    "additional cost, choose any enemy unit at a battlefield instead. Take control " +
    "of it, exhaust it, and recall it.'; 131.2/356.1 (optional cost paid before " +
    "finalization); 422.3 (unpayable optional cost is not offered); 355.9 / " +
    "359.3.e.5 (target legality under the rule in force, re-checked at resolution); " +
    "182/183/188 (control); 458.1 (recall is not a move); 416.2 (exhaust)",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = enemyBattlefieldUnit(state, targetId, item.controllerId);
    const paid = additionalCostPaid(item);
    // 359.3.e.5: the rule in force is re-checked at resolution. Unpaid, the
    // 3-Might limit still binds even if the Unit's Might changed meanwhile.
    if (
      unit === undefined
      || (!paid && effectiveMight(state, unit) > CONSCRIPTION_MIGHT_LIMIT)
    ) {
      ctx.log("Conscription: target mistargeted — control/exhaust/recall instruction ignored (359.3.e.5)");
      return;
    }
    takeUnitControl(state, unit, item.controllerId, { recall: true, reason: "Conscription" });
    exhaustEffect(state, unit.instanceId, item.controllerId);
    ctx.log(
      `Conscription: took control of ${unit.entityId} ${unit.instanceId}, exhausted it and recalled it ` +
        `(${paid ? "additional cost paid: any enemy unit" : "unpaid: 3 might or less"}) (188/458.1/416.2)`,
    );
  },
};

export function registerConscriptionCards(): void {
  if (!hasCardDefinition(Conscription.entityId)) {
    registerCard(Conscription);
  }
}

// Registering on import mirrors every other card module (cards-token.ts, …).
registerConscriptionCards();
