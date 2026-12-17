/**
 * Round 83 · SLOT spells — eight real Spell / Kill / [Deathknell] / replacement
 * entities.
 *
 * (entityId + printed text + printed cost + printing id) and grep-confirmed as
 * NOT registered anywhere else in `packages/core/src` before this module was
 * written. Only mechanics present in `mechanics.ts::IMPLEMENTED_MECHANICS` are
 * declared:
 *
 *   - targeting / multi-group  actions.ts target enumeration + play-time
 *                              validation (355.8-355.13)
 *   - kill                   effects.ts::destroyUnitEffect → killBoardCard
 *                            (single unconditional death exit; owner's Trash)
 *   - damage / deal-action   effects.ts::dealDamage + Cleanup 323.4
 *   - empower                empower.ts::disempowerUnit (443.1/443.1.a)
 *   - ready                  effects.ts::readyUnit (416.1)
 *   - assault                effects.ts::grantAssault + assaultValue (807.2)
 *   - move / forced-move     effects.ts::moveUnitByEffect (355.4/355.4.a)
 *   - deathknell             cards-deathknell.ts::deathknellAbility over the
 *                            one death exit + triggers.ts `died` snapshot
 *   - channel-rune           resources.ts::channelRunes (431.1/431.2.a)
 *   - discard / draw         discard.ts::beginDiscard (423.1.a) +
 *                            effects.ts::drawCards (431 Burn Out)
 *   - burn                   burn.ts::burnCards (432.1-431.3, mill) // RULE-DELETED-IN-1.5: 待语义复核
 *   - token-create           tokens.ts::createUnitToken (440.1/440.2, 187.11)
 *   - replacement-effect     replacement.ts registry + effects.killBoardCard
 *                            dispatch (369-370)
 *   - heal / exhaust / backline  healEffect (418), exhaustEffect (416.2),
 *                            printed [Backline] (826)
 *   - flow                   flow.ts::registerFlowCost (829.1.b)
 *   - power-payment / action-timing / showdown-timing / default-timing
 *
 * No [Reaction], [Ambush], [Hidden] or [Banish] card is used. `Lacerate`,
 * `Perfect Execution`, `Death Mark` and `Twilight Step` print an implemented
 * [Flow] clause, registered through the public `flow.ts` seam (never at import
 * time). `Soraka Wanderer` is the batch's replacement effect; it is registered
 * only by `registerR83Spells()`, never on module import.
 *
 * Registration entry: `export function registerR83Spells(): void`. The module
 * deliberately does NOT self-register — the integrator owns the production call
 * and the behaviour tests invoke it explicitly.
 */
import type {
  CardDefinition,
  ResolveContext,
  TargetSpec,
  TriggerTargetSpec,
} from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import {
  dealDamage,
  destroyUnitEffect,
  discardEffectOutcome,
  drawCards,
  resolveInstructions,
  type Instruction,
  effectiveMight,
  exhaustEffect,
  findUnit,
  grantAssault,
  healEffect,
  moveUnitByEffect,
  readyUnit,
} from "./effects.js";
import { findBoardCard, recallUnitToBase } from "./gear.js";
import { channelRunes } from "./resources.js";
import { burnCards } from "./burn.js";
import { playCreatedUnitToken } from "./actions.js";
import { beginDiscard, DiscardPauseSignal } from "./discard.js";
import { deathknellAbility } from "./cards-deathknell.js";
import { disempowerUnit } from "./empower.js";
import { hasFlowCost, registerFlowCost } from "./flow.js";
import { registerReplacementEffect, type KillEvent } from "./replacement.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared board lookups ───────────────────────────────────

/** A Unit physically on the Board (Base or Battlefield; 355.9.a.1). */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (!unit || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

/** True when `unit` is controlled by the other player (182: control, not ownership). */
function isEnemy(unit: CardInstance, controllerId: PlayerId): boolean {
  return unit.controllerId !== controllerId;
}

/** "a unit" — either player's Board Unit (355.9). */
const anyBoardUnit: TargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

/**
 * "a unit with 3 [M] or less" (Twilight Step).
 *
 * 143.2.c: the comparison uses the CURRENT effective Might (base + modifiers +
 * attached Gear + buffs). 359.3.e.2 re-checks the restriction at resolution.
 */
const boardUnitMightAtMost3: TargetSpec = {
  description: "a unit with 3 might or less",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && effectiveMight(state, unit) <= 3;
  },
};

/** "an enemy unit" — a Board Unit controlled by another player (Ruined Rex). */
const enemyBoardUnit: TriggerTargetSpec = {
  description: "an enemy unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && isEnemy(unit, controllerId);
  },
};

// ─── 1. Lacerate ────────────────────────────────────────────

/**
 * Lacerate — ven-127-166 (Vendetta #127, Common, Order). Spell.
 * Printed: "Choose a unit. If it's [Empowered], disempower it. Then kill it if
 * it has 3 [M] or less.
 * [Flow] 4 Energy + 2 Order runes."
 * Data: 2 Energy + 1 Order Power, domains ["Order"].
 *
 * Two printed instructions in order (158.1):
 *   1. Disempower if the target holds the Empowered STATUS (443.1.a). The
 *      engine primitive `disempowerUnit` also removes the status-dependent
 *      `[Empowered][>]` Might modifier it granted, so the SECOND instruction
 *      sees the post-disempower Might (442.1.a.1).
 *   2. Kill through `destroyUnitEffect` → `killBoardCard` when the CURRENT
 *      effective Might is ≤ 3 (143.2.c / 359.3.e.2). The death uses the single
 *      unconditional exit (owner's Trash, 369/370 replacement window).
 *
 * The printed [Flow] alternate entry is registered through `flow.ts`
 * (829.1.b): play from Trash for 4 Energy + 2 Order, then banish.
 */
export const LACERATE_ENTITY_ID = "Lacerate::Spell";
/** Printed "[Flow] 4 Energy + 2 Order" alternate cost (829.1.b). */
export const LACERATE_FLOW_COST = Object.freeze({
  energy: 4,
  powerAmount: 2,
  powerDomain: "Order",
});

export const Lacerate: CardDefinition = {
  entityId: LACERATE_ENTITY_ID,
  name: "Lacerate",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 2, powerAmount: 1, powerDomain: "Order" },
  targets: [anyBoardUnit],
  requires: [
    "targeting",
    "empower",
    "kill",
    "flow",
    "power-payment",
    "showdown-timing",
  ],
  supportNotes: [],
  ruleBasis:
    "ven-127-166; 'Choose a unit. If it's [Empowered], disempower it. Then " +
    "kill it if it has 3 [M] or less. [Flow] 4 Energy + 2 Order runes.'; rules " +
    "159.2.a (Action timing), 158.1 (instructions in printed order), 355.9 " +
    "(targeting), 359.3.e.2/.5 (Might re-check / mistarget at resolution), " +
    "443.1/443.1.a/442.1.a.1 (Empowered status and Disempower), 143.2.c " +
    "(current effective Might), 428 (killed Unit → owner's Trash), 369/370 " +
    "(replacement window), 829.1/829.1.b (Flow alternate entry from Trash, " +
    "then banish)",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : boardUnit(state, targetId);
    if (targetId === undefined || unit === undefined) {
      ctx.log("Lacerate: target mistargeted — instruction ignored (359.3.e.5)");
      return;
    }
    if (unit.empowered === true) {
      const changed = disempowerUnit(state, targetId);
      ctx.log(
        `Lacerate: ${targetId} was Empowered — disempowered (${changed ? "status removed" : "no-op"}, 443.1.a)`,
      );
    } else {
      ctx.log(`Lacerate: ${targetId} is not Empowered — Disempower does nothing (442.1.a.1)`);
    }
    if (effectiveMight(state, unit) > 3) {
      ctx.log(
        `Lacerate: ${targetId} has Might ${effectiveMight(state, unit)} — not killed (359.3.e.2)`,
      );
      return;
    }
    const ownerId = unit.ownerId;
    destroyUnitEffect(state, targetId);
    ctx.log(
      `Lacerate: killed ${targetId} (Might ${effectiveMight(state, unit)} ≤ 3; owner ` +
        `${ownerId}'s trash, 428)`,
    );
  },
};

// ─── 2. Perfect Execution ───────────────────────────────────

/**
 * Perfect Execution — ven-012-166 (Vendetta #012, Uncommon, Fury). Spell.
 * Printed: "Ready a unit and give it [Assault 3] this turn.
 * [Flow] 3 Energy + 1 Fury rune."
 * Data: 3 Energy + 1 Fury Power, domains ["Fury"].
 *
 * "a unit" is either player's Board Unit (355.9), so the target may be an
 * enemy. Ready is the single primitive `readyUnit` (416.1; already-ready is a
 * no-op, 416.1.b) and Assault is the single grant primitive `grantAssault`
 * (807.2) with the printed "this turn" duration (317.2.c). The two are
 * sequential instructions in printed order (158.1).
 */
export const PERFECT_EXECUTION_ENTITY_ID = "Perfect Execution::Spell";
/** Printed "[Flow] 3 Energy + 1 Fury" alternate cost (829.1.b). */
export const PERFECT_EXECUTION_FLOW_COST = Object.freeze({
  energy: 3,
  powerAmount: 1,
  powerDomain: "Fury",
});

export const PerfectExecution: CardDefinition = {
  entityId: PERFECT_EXECUTION_ENTITY_ID,
  name: "Perfect Execution",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 3, powerAmount: 1, powerDomain: "Fury" },
  targets: [anyBoardUnit],
  requires: [
    "targeting",
    "ready",
    "assault",
    "temporary-modifier",
    "turn-expiration",
    "flow",
    "power-payment",
    "showdown-timing",
  ],
  supportNotes: [],
  ruleBasis:
    "ven-012-166; 'Ready a unit and give it [Assault 3] this turn. [Flow] 3 " +
    "Energy + 1 Fury rune.'; rules 159.2.a (Action timing), 158.1 (ordered " +
    "instructions), 355.9 (targeting), 359.3.e.5 (mistarget at resolution), " +
    "416.1/416.1.b (Ready one Unit; already ready is a no-op), 807.1.c/807.2 " +
    "(granted Assault 3), 317.2.c ('this turn' expires in the Ending Phase), " +
    "829.1/829.1.b (Flow alternate entry)", // RULE-DELETED-IN-1.5: 待语义复核
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : boardUnit(state, targetId);
    if (targetId === undefined || unit === undefined) {
      ctx.log("Perfect Execution: target mistargeted — instruction ignored (359.3.e.5)");
      return;
    }
    const readied = readyUnit(state, targetId);
    grantAssault(state, targetId, 3, "untilEndOfTurn", item.entityId, item.instanceId);
    ctx.log(
      `Perfect Execution: ${targetId} ${readied ? "readied" : "was already ready (416.1.b)"} ` +
        `and gained Assault 3 this turn (807.2)`,
    );
  },
};

// ─── 3. Death Mark ──────────────────────────────────────────

/** The printed "0 Might Shadow Clone unit token" body (187.11). */
const SHADOW_CLONE_TOKEN_ENTITY_ID = "Shadow Clone::Unit";

/**
 * Death Mark — ven-144-166 (Vendetta #144, Common, Chaos/Fury). Spell.
 * Printed: "[Burn 3]. (Put the top 3 cards of your Main Deck into your trash.)
 * Play a 0 [M] Shadow Clone unit token. (It has "When I attack, you may banish
 * a unit from your trash. If you do, give me [Assault 4] this turn.")
 * [Flow] 1 Energy + 2 rainbow runes."
 * Data: 2 Energy + 1 Power, domains ["Chaos", "Fury"].
 *
 * [Burn 3] is a MILL, not damage (432.1-431.3): `burnCards` puts the top 3 cards // RULE-DELETED-IN-1.5: 待语义复核
 * of the controller's Main Deck into their Trash, delegating a short deck to
 * Burn Out. The token body is read from `TOKEN_SPECS` (187.11) and created
 * directly in Base (440.1/440.2); its printed attack trigger is part of the
 * token body already implemented by tokens.ts/combat.ts. The [Flow] alternate
 * entry is registered through `flow.ts` (829.1.b).
 *
 * Power note: the card prints no Power symbol but lists two Domains, so either
 * listed Domain pays the Power (135.2.e.6.c); both are declared in the cost.
 */
export const DEATH_MARK_ENTITY_ID = "Death Mark::Spell";
/** Printed "[Flow] 1 Energy + 2 rainbow" alternate cost (829.1.b). */
export const DEATH_MARK_FLOW_COST = Object.freeze({
  energy: 1,
  powerAmount: 2,
  powerDomain: "Universal",
});

export const DeathMark: CardDefinition = {
  entityId: DEATH_MARK_ENTITY_ID,
  name: "Death Mark",
  cardType: "Spell",
  timing: ["default"],
  cost: {
    energy: 2,
    powerAmount: 1,
    powerDomain: "Chaos",
    powerDomains: ["Chaos", "Fury"],
  },
  targets: [],
  requires: [
    "burn",
    "token-create",
    "flow",
    "power-payment",
    "default-timing",
  ],
  supportNotes: [],
  ruleBasis:
    "ven-144-166; '[Burn 3]. Play a 0 [M] Shadow Clone unit token. [Flow] 1 " +
    "Energy + 2 rainbow runes.'; rules 310.1.a (default timing), 432.1-431.3 " +
    "([Burn N] = mill N to Trash, Burn Out on a short deck), 440.1/440.2 " +
    "(token created directly in Base), 187.11 (0 Might Shadow Clone body with " +
    "its printed attack trigger), 135.2.e.6.c (either listed Domain pays the " +
    "Power), 829.1/829.1.b (Flow alternate entry from Trash, then banish)", // RULE-DELETED-IN-1.5: 待语义复核
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const burned = burnCards(state, item.controllerId, 3, ctx.rng);
    ctx.log(`Death Mark: burned ${burned} card(s) from the top of the Main Deck (432.1)`);
    const token = playCreatedUnitToken(state, {
      tokenEntityId: SHADOW_CLONE_TOKEN_ENTITY_ID,
      controllerId: item.controllerId,
      location: "base",
    });
    ctx.log(
      `Death Mark: created ${token.instanceId} (${SHADOW_CLONE_TOKEN_ENTITY_ID}, 0 Might, ` +
        `187.11/440.1)`,
    );
  },
};

// ─── 4. Twilight Step ───────────────────────────────────────

/**
 * Twilight Step — ven-105-166 (Vendetta #105, Common, Chaos). Spell.
 * Printed: "Move a unit with 3 [M] or less.
 * [Flow] 4 Energy + 1 Chaos rune."
 * Data: 2 Energy + 1 Chaos Power, domains ["Chaos"].
 *
 * The Move is an EFFECT Move (355.4), not a Standard Move (144): it neither
 * exhausts the Unit nor requires it to be ready, and it cannot target the
 * Unit's current Location (355.4.a, enforced by the destination enumeration).
 * The "3 [M] or less" restriction is a targeting requirement checked with
 * CURRENT effective Might (143.2.c) and re-checked at resolution (359.3.e.2).
 * The [Flow] alternate entry is registered through `flow.ts` (829.1.b).
 */
export const TWILIGHT_STEP_ENTITY_ID = "Twilight Step::Spell";
/** Printed "[Flow] 4 Energy + 1 Chaos" alternate cost (829.1.b). */
export const TWILIGHT_STEP_FLOW_COST = Object.freeze({
  energy: 4,
  powerAmount: 1,
  powerDomain: "Chaos",
});

export const TwilightStep: CardDefinition = {
  entityId: TWILIGHT_STEP_ENTITY_ID,
  name: "Twilight Step",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 2, powerAmount: 1, powerDomain: "Chaos" },
  targets: [boardUnitMightAtMost3],
  requiresMoveDestination: true,
  requires: [
    "targeting",
    "move",
    "forced-move",
    "flow",
    "power-payment",
    "default-timing",
  ],
  supportNotes: [],
  ruleBasis:
    "ven-105-166; 'Move a unit with 3 [M] or less. [Flow] 4 Energy + 1 Chaos " +
    "rune.'; rules 310.1.a (default timing), 355.9 (targeting), 143.2.c " +
    "(current effective Might ≤ 3), 359.3.e.2/.5 (re-check at resolution), " +
    "355.4/355.4.a (effect Move + Move Destination is not the current " +
    "Location), 458.1 (a Move is not a Recall), 829.1/829.1.b (Flow alternate " +
    "entry from Trash, then banish)",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : boardUnit(state, targetId);
    if (targetId === undefined || unit === undefined) {
      ctx.log("Twilight Step: target mistargeted — move ignored (359.3.e.5)");
      return;
    }
    if (effectiveMight(state, unit) > 3) {
      ctx.log(
        `Twilight Step: ${targetId} now has Might ${effectiveMight(state, unit)} — move ignored (359.3.e.2)`,
      );
      return;
    }
    const dest = item.moveDestination;
    if (dest === undefined) {
      ctx.log("Twilight Step: no destination chosen — move ignored (355.4)");
      return;
    }
    const sameLocation =
      dest === "base"
        ? unit.zone === "base"
        : unit.zone === "battlefield" && unit.battlefieldIndex === dest;
    if (sameLocation) {
      ctx.log(
        `Twilight Step: destination ${dest} is the current Location — move ignored (355.4.a)`,
      );
      return;
    }
    moveUnitByEffect(state, targetId, dest, "effectMove");
    ctx.log(
      `Twilight Step: moved ${targetId} to ${dest === "base" ? "base" : `battlefield ${dest}`} ` +
        `(effect move, 355.4)`,
    );
  },
};

// ─── 5. Black Rose Dignitary ────────────────────────────────

/**
 * Black Rose Dignitary — unl-152-219 (Unleashed #152, Common, Order). Unit.
 * Printed: "[Assault] (+1 [M] while I'm an attacker.)
 * [Deathknell] — Channel 1 rune exhausted. (When I die, get the effect.)"
 * Data: 3 Energy, no Power, Might 2, domains ["Order"].
 *
 * [Assault] is a printed keyword carried by the card instance (807.1.b: +1
 * Might while an attacker) and needs no definition field. The whole triggered
 * text is the shared `deathknellAbility` frame over the one death exit; the
 * effect is `channelRunes(player, 1, { arriveExhausted: true })` (431.1 and
 * 431.2.a: the rune ENTERS exhausted). Channeling as many as possible is the
 * printed "as much as possible" default (431.3), never an error.
 */
export const BLACK_ROSE_DIGNITARY_ENTITY_ID = "Black Rose Dignitary::Unit";

export const BlackRoseDignitary: CardDefinition = {
  entityId: BLACK_ROSE_DIGNITARY_ENTITY_ID,
  name: "Black Rose Dignitary",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["deathknell", "triggered-ability", "channel-rune", "assault"],
  supportNotes: [],
  ruleBasis:
    "unl-152-219; '[Assault] (+1 [M] while I'm an attacker.) [Deathknell] — " +
    "Channel 1 rune exhausted. (When I die, get the effect.)'; rules 807.1.b " +
    "(printed Assault), 383.1.b (one death = one trigger), 383.2.c (condition " +
    "evaluated after the death), 383.3.a (controller at death), 431.1/431.2.a " +
    "(channel 1 rune, entering exhausted), 431.3 (channel as many as possible)",
  resolve: () => {},
  triggeredAbilities: [
    deathknellAbility(
      (ctx: ResolveContext) => {
        const channeled = channelRunes(ctx.state, ctx.item.controllerId, 1, {
          arriveExhausted: true,
        });
        ctx.log(
          `Black Rose Dignitary: Deathknell — controller ${ctx.item.controllerId} ` +
            `channeled ${channeled.length} rune(s) exhausted (431.1/431.2.a)`,
        );
      },
      "unl-152-219 — [Deathknell] 'Channel 1 rune exhausted.' (431.1/431.2.a/431.3)",
    ),
  ],
};

// ─── 6. Ruined Rex ──────────────────────────────────────────

/**
 * Ruined Rex — unl-067-219 (Unleashed #067, Common, Mind). Unit.
 * Printed: "[Deathknell] — Deal 4 to an enemy unit. (When I die, get the
 * effect.)"
 * Data: 6 Energy + 1 Mind Power, Might 6, domains ["Mind"].
 *
 * The Deathknell effect requires a choice of enemy Unit (403.2), so the ability
 * stays Pending until its controller finalizes it with a legal target. The
 * target pool is enumerated from the CURRENT Board (both Base and
 * Battlefield), and `dealDamage` (418.6.b: the ability is the source, its
 * controller is responsible) applies the 4; a lethal amount becomes a Kill in
 * the trailing Cleanup (323.4), never by this handler.
 */
export const RUINED_REX_ENTITY_ID = "Ruined Rex::Unit";

export const RuinedRex: CardDefinition = {
  entityId: RUINED_REX_ENTITY_ID,
  name: "Ruined Rex",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Mind" },
  targets: [],
  requires: [
    "deathknell",
    "triggered-ability",
    "targeting",
    "damage",
    "deal-action",
    "power-payment",
  ],
  supportNotes: [],
  ruleBasis:
    "unl-067-219; '[Deathknell] — Deal 4 to an enemy unit. (When I die, get " +
    "the effect.)'; rules 383.1.b (one death = one trigger), 383.2.c/383.3.a " +
    "(death snapshot), 403.2 (the chosen enemy is a target), 355.9 (enemy " +
    "unit), 359.3.e.5 (mistarget at resolution), 418.6.a/418.6.b (ability " +
    "source and responsible player), 143.2.b (damage marked), 323.4 " +
    "(Cleanup lethal → Kill)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "died",
      // M2 (O5) — printed [Deathknell] keyword: the shape the extra-trigger multiplier reads.
      keyword: "deathknell",
      targets: [enemyBoardUnit],
      ruleBasis:
        "unl-067-219 — [Deathknell] 'Deal 4 to an enemy unit.' (403.2 targeting, " +
        "418.6.b damage attribution, 323.4 lethal in Cleanup)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
        if (targetId === undefined || target === undefined || !isEnemy(target, ctx.item.controllerId)) {
          ctx.log("Ruined Rex: target mistargeted — damage ignored (359.3.e.5)");
          return;
        }
        dealDamage(ctx.state, {
          sourceObjectId: `${ctx.item.instanceId}#ability0`,
          sourceType: "ability",
          responsiblePlayerId: ctx.item.controllerId,
          targetUnitId: targetId,
          baseAmount: 4,
          damageProperties: {},
          originatingEffectId: ctx.item.entityId,
        });
        ctx.log(
          `Ruined Rex: Deathknell dealt 4 to ${targetId} ` +
            `(damage now ${findUnit(ctx.state, targetId)?.damage ?? 0}; 418.6.b)`,
        );
      },
    },
  ],
};

// ─── 7. Undercover Agent ────────────────────────────────────

/**
 * Undercover Agent — ogn-178-298 (Origins #178, Common, Chaos). Unit.
 * Printed: "[Deathknell] — Discard 2, then draw 2. (When I die, get the
 * effect.)"
 * Data: 5 Energy + 1 Chaos Power, Might 5, domains ["Chaos"].
 *
 * "Discard 2" makes the CONTROLLER choose from their own hand (423.1/423.1.a),
 * so the resolution pauses in `GameState.pendingDiscard` and resumes through
 * `chooseDiscardCard` (the same protocol as Lunar Boon). 422.4 clamps the // RULE-DELETED-IN-1.5: 待语义复核
 * instruction to the hand. "Then draw 2" executes after the discard completed
 * (158.1) through the single draw entry point (431, Burn Out included).
 */
export const UNDERCOVER_AGENT_ENTITY_ID = "Undercover Agent::Unit";

export const UndercoverAgent: CardDefinition = {
  entityId: UNDERCOVER_AGENT_ENTITY_ID,
  name: "Undercover Agent",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Chaos" },
  targets: [],
  requires: [
    "deathknell",
    "triggered-ability",
    "discard",
    "draw",
    "burnout",
    "power-payment",
  ],
  supportNotes: [],
  // 1.5: 422.1.a -> 423.1.a — number migrated; the literal below is frozen (feeds semanticStateHash).
  ruleBasis:
    "ogn-178-298; '[Deathknell] — Discard 2, then draw 2. (When I die, get " +
    "the effect.)'; rules 383.1.b (one death = one trigger), 383.2.c/383.3.a " +
    "(death snapshot), 158.1 (ordered instructions), 423.1/422.1.a (the " +
    "player chooses from their own hand), 422.4 (discard as many as possible), " +
    "429.2 (discarded card → owner's Trash), 431 (draw, Burn Out included)",
  resolve: () => {},
  triggeredAbilities: [
    deathknellAbility(
      (ctx: ResolveContext) => {
        const item = ctx.item;
        // 158.1: two printed instructions. 423.4: a short/empty hand NEGATES
        // (never ignores) the discard; "then draw 2" does not reference the
        // discard action, so it is not linked (359.3.e.14.b) and always runs.
        const instructions: Instruction[] = [
          // Instruction 0 — "Discard 2."
          () => {
            if (item.discardAnswered === true) {
              // Resumed pass: the cards already moved are no longer in the hand.
              return discardEffectOutcome(
                ctx.state,
                item.controllerId,
                2,
                item.discardPicked?.length ?? 0,
              );
            }
            if (beginDiscard(ctx.state, item.chainItemId, item.controllerId, 2)) {
              ctx.log(
                `Undercover Agent: Deathknell — player ${item.controllerId} must discard 2 (423.1.a)`,
              );
              throw new DiscardPauseSignal();
            }
            const outcome = discardEffectOutcome(ctx.state, item.controllerId, 2);
            ctx.log("Undercover Agent: empty hand — discard instruction negated (423.4)");
            return outcome;
          },
          // Instruction 1 — "then draw 2" (431, Burn Out included).
          () => {
            drawCards(ctx.state, item.controllerId, 2, ctx.rng);
            ctx.log(
              `Undercover Agent: Deathknell — controller ${item.controllerId} draws 2 (431)`,
            );
          },
        ];
        resolveInstructions(ctx.state, instructions, ctx.rng, item, { linked: [] });
      },
      "ogn-178-298 — [Deathknell] 'Discard 2, then draw 2.' (423.1.a/422.4/431)",
    ),
  ],
};

// ─── 8. Soraka Wanderer (replacement effect) ────────────────

export const SORAKA_WANDERER_ENTITY_ID = "Soraka Wanderer::Unit";
export const SORAKA_REPLACEMENT_ID = "soraka-wanderer:death-replacement";

/**
 * Soraka Wanderer — sfd-173-221 (Spiritforged #173, Rare, Order). Unit.
 * Printed: "I must be assigned combat damage last.
 * If another unit you control here would die, if it has less Might than me,
 * instead heal it, exhaust it, and recall it. (Send it to base. This isn't a
 * move.)"
 * Data: 4 Energy + 1 Order Power, Might 4, domains ["Order"].
 *
 * The second clause is a general REPLACEMENT EFFECT (369/370): registered in
 * `replacement.ts`, consulted by the single death exit `killBoardCard` before
 * it touches Trash. Applicability is evaluated live (370.1):
 *   - the dying permanent is a Unit ("unit"),
 *   - it is controlled by the same player as this Soraka ("you control"),
 *   - it is at the same location as this Soraka ("here"),
 *   - it is a different object ("another"),
 *   - its CURRENT effective Might is strictly less than Soraka's ("less
 *     Might than me", 143.2.c).
 * The replacement itself performs the full printed consequence: heal all
 * damage (419.1), exhaust (416.2), then recall to the owner's Base (454/056).
 * A death replaced this way never reaches Trash and therefore never triggers
 * [Deathknell] (369-370 / 383.2.c).
 */
export const SorakaWanderer: CardDefinition = {
  entityId: SORAKA_WANDERER_ENTITY_ID,
  name: "Soraka Wanderer",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  mustBeAssignedCombatDamageLast: true,
  requires: ["replacement-effect", "heal", "exhaust", "combat-assignment-last", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "sfd-173-221; 'I must be assigned combat damage last. If another unit you " +
    "control here would die, if it has less Might than me, instead heal it, " +
    "exhaust it, and recall it. (Send it to base. This isn't a move.)'; rules " +
    "467.2.c.6 (assignment order), 369-372 (replacement effects; 370.1 " +
    "applicability, 370.1.a.1 replacement skips the original event, 370.2 one " +
    "application), 143.2.c (current effective Might comparison), 419.1 (heal " +
    "all damage), 416.2 (Exhaust), 454/456/056 (recall to owner's Base, not a " +
    "Move), 383.2.c (a replaced death never triggers [Deathknell])",
  resolve: () => {},
};

/** Candidate Soraka instances that may replace this kill event (370.1). */
function sorakaCandidates(state: GameState, event: KillEvent): CardInstance[] {
  if (event.kind !== "kill") return [];
  const dying = event.card;
  if (!isUnitInstance(dying)) return [];
  const { zone, battlefieldIndex } = event.snapshot;
  const neighbors = zone === "base"
    ? state.players.find(player => player.base.some(card => card.instanceId === dying.instanceId))?.base
    : state.battlefields[battlefieldIndex ?? -1]?.units;
  if (!neighbors) return [];
  const dyingMight = effectiveMight(state, dying);
  const candidates: CardInstance[] = [];
  for (const card of neighbors) {
    if (card.entityId !== SORAKA_WANDERER_ENTITY_ID) continue;
    if (!isUnitInstance(card)) continue;
    if (card.instanceId === dying.instanceId) continue;
    if (card.controllerId !== event.snapshot.controllerId) continue;
    if (dyingMight >= effectiveMight(state, card)) continue;
    candidates.push(card);
  }
  return candidates;
}

/**
 * Register the replacement effect exactly once. Kept out of module import so
 * the integrator owns when the batch becomes live (the tests call
 * `registerR83Spells()` explicitly).
 */
function registerSorakaReplacement(): void {
  const candidateFor = (state: GameState, event: KillEvent, sourceKey?: string): CardInstance => {
    const candidates = sorakaCandidates(state, event);
    const chosen = candidates.find(
      (card) => sourceKey === undefined || card.instanceId === sourceKey,
    );
    if (chosen === undefined) {
      throw new Error(
        `soraka-wanderer replacement: no applicable Soraka instance for ${event.card.instanceId}`,
      );
    }
    return chosen;
  };
  registerReplacementEffect({
    id: SORAKA_REPLACEMENT_ID,
    sourceEntityId: SORAKA_WANDERER_ENTITY_ID,
    appliesTo: (state, event) => event.kind === "kill" && sorakaCandidates(state, event).length > 0,
    candidateKeys: (state, event) =>
      event.kind === "kill" ? sorakaCandidates(state, event).map((card) => card.instanceId) : [],
    replace: (state, event, sourceKey) => {
      // R84: the dispatcher only ever hands a replace() the kind of event its
      // appliesTo() accepted, but the union must be narrowed explicitly.
      if (event.kind !== "kill") return;
      const soraka = candidateFor(state, event, sourceKey);
      const dying = event.card;
      state.resolutionTraces.push(
        `death-replaced:${SORAKA_WANDERER_ENTITY_ID}@${dying.instanceId} (${event.cause})`,
      );
      healEffect(state, dying.instanceId);
      state.resolutionTraces.push(
        `unit-replacement:${soraka.instanceId}:heal@${dying.instanceId}`,
      );
      exhaustEffect(state, dying.instanceId, soraka.controllerId);
      state.resolutionTraces.push(
        `unit-replacement:${soraka.instanceId}:exhaust@${dying.instanceId}`,
      );
      recallUnitToBase(state, dying);
      state.resolutionTraces.push(
        `unit-replacement:${soraka.instanceId}:recall@${dying.instanceId}`,
      );
    },
  });
}

// ─── Registration ───────────────────────────────────────────

const R83_SPELL_CARDS: readonly CardDefinition[] = [
  Lacerate,
  PerfectExecution,
  DeathMark,
  TwilightStep,
  BlackRoseDignitary,
  RuinedRex,
  UndercoverAgent,
  SorakaWanderer,
];

/**
 * Register the Round 83 Spell / Kill / Deathknell / replacement batch.
 *
 * Idempotent: a definition already present is skipped, each Flow cost is
 * registered only when absent (`flow.ts` throws on a duplicate), and the
 * replacement registry ignores a second registration of the same id.
 */
export function registerR83Spells(): void {
  for (const def of R83_SPELL_CARDS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
  for (const [entityId, cost] of [
    [LACERATE_ENTITY_ID, LACERATE_FLOW_COST],
    [PERFECT_EXECUTION_ENTITY_ID, PERFECT_EXECUTION_FLOW_COST],
    [DEATH_MARK_ENTITY_ID, DEATH_MARK_FLOW_COST],
    [TWILIGHT_STEP_ENTITY_ID, TWILIGHT_STEP_FLOW_COST],
  ] as const) {
    if (!hasFlowCost(entityId)) registerFlowCost(entityId, cost);
  }
  registerSorakaReplacement();
}
