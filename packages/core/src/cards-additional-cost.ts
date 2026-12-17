/**
 * Round 47 Stream B — the first REAL card whose additional cost is
 * "exhaust a friendly unit" (not a discard).
 *
 * Meditation — ogn-048-298 (Origins #48, Spell, Common, Calm).
 *   "[Reaction] As an additional cost to play this, you may exhaust a friendly
 *    unit. If you do, draw 2. Otherwise, draw 1."
 * Printed cost: 2 Energy + 0 Power (attributes.energy=2, power=null).
 *
 * Rule evidence:
 *  - 159.2.b / 813.1.c: printed [Reaction] timing — legal in every Open State
 *    and in a Closed State.
 *  - 131.2 / 356.1: the optional exhaust is part of the total cost and is paid
 *    before the spell is finalized on the Chain.
 *  - 422.3: with no ready friendly Unit the option is simply not offerable. // RULE-DELETED-IN-1.5: 待语义复核
 *  - 416.2: paying it Exhausts the chosen Unit (additional-cost.ts).
 *  - 431: both branches draw through the Burn Out-aware `drawCards`.
 *
 * Both branches are implemented (`resolveMeditationBranch`), so `supportNotes`
 * is empty. The paid fact reaches this `resolve` through
 * `ChainItem.paidAdditionalCost`, written by the play path when the cost was
 * actually paid (the same seam R46 uses for `paidDiscardCost`). If the field is
 * absent the card resolves the "Otherwise, draw 1" branch, which is also the
 * correct outcome for a declined optional cost.
 *
 * Round 48 adds Gust Monk (ven-101-166): "You may pay [1] as an additional cost
 * to play me. When you play me, if you paid the additional cost, banish a card
 * from any trash to give a unit [Assault 2] this turn."
 *
 * Mech 3551 — BOTH halves are now implemented:
 *   1. The COST form (`pay-energy` in `additional-cost.ts`), as before.
 *   2. The PAID BRANCH as a registered "played" TriggeredAbility whose
 *      `condition` reads `TriggerEvent.additionalCostPaid` (383.2.a.1: the
 *      "if you paid the additional cost" clause is part of the Condition, not
 *      the Effect, so an unpaid play never puts the ability on the Chain).
 *      The banish is a cost WITHIN the instruction (355.10.c.1 /
 *      740.4.a.1): `instructionCost: { kind: "banishFromAnyTrash" }`, chosen at
 *      resolution and paid by `effects.ts::payInstructionCost`. "a card from any
 *      trash" is a RESOLUTION-TIME cost pool, NOT a trigger target — the
 *      ability's single target is the Unit that receives [Assault 2].
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import type { CardInstance, GameState } from "./types.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { resolveMeditationBranch } from "./additional-cost.js";
import type { TriggerEvent } from "./triggers.js";
import {
  findUnit,
  grantAssault,
  modifyMight,
  payInstructionCost,
} from "./effects.js";

export const MEDITATION_ENTITY_ID = "Meditation::Spell";
export const GUST_MONK_ENTITY_ID = "Gust Monk::Unit";
/** WP-A / 355.1.a — the stable id of Gust Monk's optional "+[1]" play-time choice. */
export const GUST_MONK_PAY_CHOICE_ID = "gust-monk-pay-1";

/** Printed cost verified from the pinned snapshot: 2 Energy + 0 Power (Calm). */
export const MEDITATION_COST = Object.freeze({
  energy: 2,
  powerAmount: 0,
  powerDomain: "Calm",
});

/** Structural read of the paid fact without widening the shared ChainItem type. */
function additionalCostPaid(item: ResolveContext["item"]): boolean {
  return (item as unknown as { paidAdditionalCost?: boolean }).paidAdditionalCost === true;
}

export const Meditation: CardDefinition = {
  entityId: MEDITATION_ENTITY_ID,
  name: "Meditation",
  cardType: "Spell",
  // Printed [Reaction]: legal in Neutral Open, Showdown Open and Closed States.
  timing: ["reaction"],
  cost: {
    ...MEDITATION_COST,
    additionalCost: { kind: "exhaust-unit", optional: true },
  },
  targets: [],
  requires: ["additional-cost"],
  supportNotes: [],
  ruleBasis:
    "ogn-048-298; printed '[Reaction] As an additional cost to play this, you " +
    "may exhaust a friendly unit. If you do, draw 2. Otherwise, draw 1.'; " +
    "159.2.b (Reaction timing); 131.2/356.1 (additional cost paid before " +
    "finalization); 422.3 (unpayable optional cost is not offered); 416.2 " +
    "(Exhaust); 383.2.a.1 analogy ('if you do' reads the paid fact); 431 " +
    "(draw with Burn Out)",
  resolve: (ctx: ResolveContext) => {
    const paid = additionalCostPaid(ctx.item);
    resolveMeditationBranch(ctx.state, ctx.item.controllerId, paid, ctx.rng);
    ctx.log(
      paid
        ? `Meditation: additional exhaust cost paid — player ${ctx.item.controllerId} draws 2 (431)`
        : `Meditation: additional exhaust cost not paid — player ${ctx.item.controllerId} draws 1 (431)`,
    );
  },
};

export function registerAdditionalCostCards(): void {
  if (!hasCardDefinition(Meditation.entityId)) {
    registerCard(Meditation);
  }
  if (!hasCardDefinition(GustMonk.entityId)) {
    registerCard(GustMonk);
  }
  if (!hasCardDefinition(Poppy.entityId)) {
    registerCard(Poppy);
  }
  if (!hasCardDefinition(FrostcoatCub.entityId)) {
    registerCard(FrostcoatCub);
  }
}

/**
 * Frostcoat Cub — sfd-067-221 / opp-067-221 (Mind Unit, 3 Energy, Might 3).
 * "You may pay [Mind rune] as an additional cost to play me. When you play me,
 * if you paid the additional cost, give a unit -2 [Might] this turn."
 *
 * Cost: `pay-energy` with `powerDomain: "Mind"` deducts 1 Mind Power from the
 * Rune Pool (131.2 / 356.1); declining plays the Cub normally and the played
 * trigger's condition (383.2.a.1) fails, so it never reaches the Chain.
 * Effect: -2 Might until end of turn (143.2.c) on one chosen unit (either
 * player's, the Cub itself included).
 */
export const FROSTCOAT_CUB_ENTITY_ID = "Frostcoat Cub::Unit";
export const FrostcoatCub: CardDefinition = {
  entityId: FROSTCOAT_CUB_ENTITY_ID,
  name: "Frostcoat Cub",
  cardType: "Unit",
  cost: {
    energy: 3,
    powerAmount: 0,
    powerDomain: "Mind",
    additionalCost: { kind: "pay-energy", amount: 1, optional: true, powerDomain: "Mind" },
  },
  targets: [],
  requires: ["additional-cost", "triggered-ability"],
  supportNotes: [],
  triggeredAbilities: [
    {
      when: "played",
      condition: gustMonkAdditionalCostPaid,
      targets: [
        {
          description: "a unit",
          countMin: 1,
          countMax: 1,
          sourceZones: ["board"],
          cardTypes: ["Unit"],
          isValid: (state, instanceId) => {
            const unit = findUnit(state, instanceId);
            return !!unit && (unit.zone === "base" || unit.zone === "battlefield");
          },
        },
      ],
      ruleBasis: "sfd-067-221; 383.2.a.1 (paid-fact condition); 143.2.c (until end of turn Might modifier)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const targetId = item.targetInstanceIds[0];
        const target = targetId !== undefined ? findUnit(state, targetId) : undefined;
        if (!target || (target.zone !== "base" && target.zone !== "battlefield")) {
          ctx.log(`Frostcoat Cub: target ${String(targetId)} is no longer a board unit — no effect (359.3.e.5)`);
          return;
        }
        modifyMight(state, target.instanceId, -2, "untilEndOfTurn", FROSTCOAT_CUB_ENTITY_ID, item.instanceId);
        ctx.log(`Frostcoat Cub: ${target.instanceId} gets -2 Might this turn (143.2.c)`);
      },
    },
  ],
  ruleBasis:
    "sfd-067-221; printed 'You may pay [Mind rune] as an additional cost to play me. When you play me, if you paid the additional cost, give a unit -2 [Might] this turn.'; 131.2/356.1; 422.3",
  resolve: () => {
    // A Unit runs no effect of its own when played.
  },
};

/**
 * R49 — Poppy, Defender of the Meek — unl-178-219 (Unleashed, Epic Champion
 * Unit, Order). 6 Energy / 1 Power, Might 5, [Ambush] [Tank] (both are global
 * keywords handled by ambush/tank.ts + combat.ts, not `requires` tags).
 * "You may spend 3 XP as an additional cost to play me. If you do, I cost [3]
 * less." Cost side fully implemented: XP comes from `PlayerState.xp`
 * (`payAdditionalXp`), the 3-Energy discount applies on the replay only when the
 * XP was actually spent (131.2 / 356.1; floor at 0 via reduceCostEnergy).
 */
export const POPPY_ENTITY_ID = "Poppy Defender of the Meek::Unit";

export const Poppy: CardDefinition = {
  entityId: POPPY_ENTITY_ID,
  name: "Poppy, Defender of the Meek",
  cardType: "Unit",
  cost: {
    energy: 6,
    powerAmount: 1,
    powerDomain: "Order",
    additionalCost: { kind: "pay-xp", amount: 3, optional: true, energyReduction: 3 },
  },
  targets: [],
  requires: ["additional-cost", "tank"],
  supportNotes: [],
  ruleBasis:
    "unl-178-219; printed 'You may spend 3 XP as an additional cost to play me. " +
    "If you do, I cost [3] less.'; 131.2/356.1 (additional cost paid before " +
    "finalization); 422.3 (unpayable optional cost is not offered); [Ambush] " +
    "822.1.b; [Tank] 815.1",
  resolve: () => {
    // A Unit runs no effect of its own when played.
  },
};

/**
 * Gust Monk — ven-101-166 (Vendetta #101, Uncommon, Chaos). Unit, 2 Energy /
 * 0 Power, 2 Might, keyword [Assault] is printed on the card data ("Assault 2"
 * in the reminder text refers to the triggered grant, not the Unit itself).
 *
 * Cost side: the optional +1 Energy is declared here and paid from the Rune
 * Pool by `payAdditionalEnergy`. The paid branch (Mech 3551) is the
 * `triggeredAbilities[0]` below.
 */
export const GUST_MONK_COST = Object.freeze({
  energy: 2,
  powerAmount: 0,
  powerDomain: "Chaos",
});

/** "You paid the additional cost" — read from the play event (383.2.a.1). */
function gustMonkAdditionalCostPaid(
  _state: GameState,
  _source: CardInstance,
  event?: TriggerEvent,
): boolean {
  // The event carries the fact ONLY when the cost was actually paid, so an
  // absent flag is "not paid" (the module's `additionalCostPaid` helper says
  // the same thing for a resolved ChainItem).
  return event !== undefined && "additionalCostPaid" in event && event.additionalCostPaid === true;
}

export const GustMonk: CardDefinition = {
  entityId: GUST_MONK_ENTITY_ID,
  name: "Gust Monk",
  cardType: "Unit",
  cost: {
    ...GUST_MONK_COST,
    additionalCost: { kind: "pay-energy", amount: 1, optional: true },
  },
  targets: [],
  requires: ["additional-cost", "triggered-ability", "banish", "assault"],
  /**
   * WP-A / 355.1.a — the printed "you may pay [1]" is a play-time choice: it is
   * asked BEFORE the card becomes a Chain Item. Declaring it here is what makes
   * `additional-cost.ts` (`payAdditionalEnergy`).
   */
  playTimeChoices: [
    { kind: "additional-cost", id: GUST_MONK_PAY_CHOICE_ID, costKind: "energy", amount: 1, optional: true },
  ],
  supportNotes: [],
  triggeredAbilities: [
    {
      when: "played",
      // 383.2.a.1: "if you paid the additional cost" is part of the CONDITION.
      // An unpaid play therefore never queues the ability at all.
      condition: gustMonkAdditionalCostPaid,
      // 403.2: ONE target group — "a unit" (either player's, base or
      // battlefield). Gust Monk itself is a legal target (no `excludeSource`).
      // The Trash card is NOT a target: it is a cost within the instruction.
      targets: [
        {
          description: "a unit",
          countMin: 1,
          countMax: 1,
          sourceZones: ["board"],
          cardTypes: ["Unit"],
          isValid: (state, instanceId) => {
            const unit = findUnit(state, instanceId);
            if (!unit) return false;
            // 355.9.a.1: a board object (108.3) — the Champion Zone is not.
            return unit.zone === "base" || unit.zone === "battlefield";
          },
        },
      ],
      instructionCost: {
        kind: "banishFromAnyTrash",
        description: "Banish a card from any trash",
      },
      ruleBasis:
        "ven-101-166; 383.4.a.2 (Play Effect), 383.2.a.1 (the 'if you paid the " +
        "additional cost' clause is part of the Condition); 355.10.c.1 / " +
        "740.4.a.1 ('banish a card from any trash to …' is a cost within the " +
        "instruction, not a target); 108.2 ('any trash' = both players'); 428.1 " +
        "(banish from any zone to the owner's Banishment); 807.1/807.2 " +
        "(Assault 2 until end of turn); 403.2/403.4 (target group)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const targetId = item.targetInstanceIds[0];
        // 359.3.e.5: a target that left the Board is mistargeted; the
        // dependent instruction is skipped (the cost is not even offered).
        const target = targetId !== undefined ? findUnit(state, targetId) : undefined;
        if (!target || (target.zone !== "base" && target.zone !== "battlefield")) {
          ctx.log(`Gust Monk: target ${String(targetId)} is no longer a board unit — no Assault (359.3.e.5)`);
          return;
        }
        const paid = payInstructionCost(state, item);
        if (!paid.paid) {
          // 740.4.a.1: nothing is paid → the instruction it buys never happens.
          ctx.log(`Gust Monk: trash banish not paid (${paid.reason}) — no Assault granted`);
          return;
        }
        grantAssault(state, target.instanceId, 2, "untilEndOfTurn", GUST_MONK_ENTITY_ID, item.instanceId);
        ctx.log(
          `Gust Monk: banished ${paid.instanceId} from trash — ${target.instanceId} gets Assault 2 this turn (807.1/807.2)`,
        );
      },
    },
  ],
  ruleBasis:
    "ven-101-166; printed 'You may pay [1] as an additional cost to play me. " +
    "When you play me, if you paid the additional cost, banish a card from any " +
    "trash to give a unit [Assault 2] this turn.'; 131.2/356.1 (additional cost " +
    "paid before finalization); 166.1 (Energy in the Rune Pool); 422.3 " +
    "(unpayable optional cost is not offered); 807.1/807.2 (grant Assault 2 " +
    "until end of turn); 383.4.a/383.2.a.1 (play trigger gated on the paid fact)",
  resolve: () => {
    // A Unit is not a spell: playing it runs no effect of its own. The printed
    // "When you play me …" text is the triggered ability above.
  },
};

registerAdditionalCostCards();
