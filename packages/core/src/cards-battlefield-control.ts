/**
 * Round 52 WP-C2 / Round 53 WP-B — battlefield-control consumers.
 *
 * Vayne - Hunter (ogn-035-298): "If an opponent controls a battlefield, I enter
 * ready." Entry hook: `CardDefinition.entersReadyIf`, read once by
 * `actions.ts::applyPlayUnit` through `entersReadyConditionMet`.
 *
 * Keeper of Law (ven-119-166): "I cost [2][Order] less if you control a
 * battlefield with exactly two units there." Cost hook:
 * `CardDefinition.costReductionIf`, applied inside
 * `actions.ts::unitPlayCostFor` (the one cost function used by enumeration,
 * validation and payment).
 *
 * Both cards additionally print ordinary clauses that are wired here without
 * new mechanisms:
 *  - Vayne: [Assault 3] comes from the pinned CardLookup; "When I conquer, you
 *    may pay [1] to return me to my owner's hand" is a `conquered` Triggered
 *    Ability whose optional base cost uses the Round 45 `chooseTriggerCost`
 *    machinery and the single `moveCardToZone` primitive.
 *  - Keeper: no other clause.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { GameState, PlayerId } from "./types.js";
import { controlsBattlefieldWithExactly, opponentControlsAnyBattlefield } from "./battlefield-control.js";
import { findUnit, moveCardToZone } from "./effects.js";

export const VAYNE_HUNTER_ENTITY_ID = "Vayne Hunter::Unit";
export const KEEPER_OF_LAW_ENTITY_ID = "Keeper of Law::Unit";

/** Vayne - Hunter: does the entry-state replacement "I enter ready" apply for `controllerId`? */
export function vayneEntersReady(state: GameState, controllerId: PlayerId): boolean {
  return opponentControlsAnyBattlefield(state, controllerId);
}

/** Keeper of Law: is the [2][Order] cost reduction condition met for `controllerId`? */
export function keeperOfLawDiscountApplies(state: GameState, controllerId: PlayerId): boolean {
  return controlsBattlefieldWithExactly(state, controllerId, 2);
}

/**
 * Vayne - Hunter — ogn-035-298 (Origins #035, Rare, Fury; Champion). Unit.
 *  - Cost (131.2): 4 Energy + 1 Fury Power; Might 2; [Assault 3] is printed on
 *    the pinned CardLookup (807.1.b, read by `effectiveMight`).
 *  - "If an opponent controls a battlefield, I enter ready." — entry-STATE
 *    replacement (143.4), not a post-entry ready trigger. `entersReadyIf`
 *    makes `applyPlayUnit` place the Unit READY when the condition holds at
 *    that moment; otherwise the ordinary exhausted entry applies.
 *  - "When I conquer, you may pay [1] to return me to my owner's hand." — a
 *    Conquer Score Triggered Ability (471.1 / 473.2.a / 383.4.c). The optional
 *    [1] is an ability base cost (403.1.b.1) answered by `chooseTriggerCost`;
 *    the effect re-checks the source on the Board at resolution and uses the
 *    one owner-routed zone-move primitive (107.6.f / 056.2 / 124 / 436.4.b). // RULE-DELETED-IN-1.5: 待语义复核
 */
export const VayneHunter: CardDefinition = {
  entityId: VAYNE_HUNTER_ENTITY_ID,
  name: "Vayne Hunter",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  entersReadyIf: "opponent-controls-battlefield",
  requires: ["assault", "battlefield-control", "triggered-ability", "return-to-hand", "conditional"],
  supportNotes: [],
  // 1.5: 435.4.b -> 436.4.b — number migrated; the literal below is frozen (feeds semanticStateHash).
  ruleBasis:
    "ogn-035-298; rules 131.2/356.1 (4 Energy + 1 Fury Power), 807.1.b " +
    "([Assault 3]), 143.4 / 383.2.a.1 (conditional 'I enter ready'), " +
    "471.1 / 473.2.a / 383.4.c ('When I conquer'), 403.1.b.1 (optional [1] " +
    "ability cost), 107.6.f / 056.2 / 124 / 435.4.b (owner-routed return to hand)", // RULE-DELETED-IN-1.5: 待语义复核
  // A Unit's own play resolves no effect; both printed clauses are static /
  // triggered.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      optional: true,
      cost: { energy: 1, powerAmount: 0, powerDomain: "Universal" },
      ruleBasis:
        "ogn-035-298; 471.1 / 473.2.a / 383.4.c ('When I conquer'), 403.1 " +
        "('you may'), 403.1.b.1 / 405.1 ([1] ability cost), 107.6.f / 056.2 " +
        "('return me to my owner's hand')",
      resolve: (ctx) => {
        // 383.2.c.2 / 359.3.e.5: the effect needs a live Board object. A source
        // that already changed zones has no permanent to return.
        const unit = findUnit(ctx.state, ctx.item.instanceId);
        if (unit === undefined || (unit.zone !== "base" && unit.zone !== "battlefield")) {
          ctx.log(
            `Vayne Hunter: source ${ctx.item.instanceId} is no longer on the Board — return ignored`,
          );
          return;
        }
        const ownerId = unit.ownerId;
        moveCardToZone(ctx.state, unit, "hand");
        ctx.log(`Vayne Hunter: conquer — paid [1]; returned to owner ${ownerId}'s hand`);
      },
    },
  ],
};

/**
 * Keeper of Law — ven-119-166 (Vendetta #119, Common, Order). Unit.
 *  - Cost (131.2): 5 Energy + 1 Order Power; Might 5.
 *  - "I cost [2][Order] less if you control a battlefield with exactly two
 *    units there." — `costReductionIf` on the EXISTING cost model. The
 *    condition is read live through `controlsBattlefieldWithExactly`, and the
 *    reduction is applied inside `unitPlayCostFor` so enumeration, validation
 *    and payment cannot diverge. With the condition met the payable cost is
 *    3 Energy + 0 Order Power (each component clamps at zero, 131.2.a).
 */
export const KeeperOfLaw: CardDefinition = {
  entityId: KEEPER_OF_LAW_ENTITY_ID,
  name: "Keeper of Law",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  costReductionIf: {
    kind: "you-control-battlefield-with-exactly-units",
    units: 2,
    energy: 2,
    powerAmount: 1,
    powerDomain: "Order",
  },
  requires: ["battlefield-control", "conditional"],
  supportNotes: [],
  ruleBasis:
    "ven-119-166; rules 131.2/356.1 (5 Energy + 1 Order Power), 131.2.a " +
    "(components clamp at zero), 356.1 / 359 ('I cost [2][Order] less if you " +
    "control a battlefield with exactly two units there')",
  resolve: () => {},
};

/** Register both real definitions (idempotent, module side effect). */
export function registerBattlefieldControlCards(): void {
  if (!hasCardDefinition(VAYNE_HUNTER_ENTITY_ID)) registerCard(VayneHunter);
  if (!hasCardDefinition(KEEPER_OF_LAW_ENTITY_ID)) registerCard(KeeperOfLaw);
}

registerBattlefieldControlCards();
