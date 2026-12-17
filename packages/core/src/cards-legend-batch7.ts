/**
 * LEGEND-7 — Draven - Glorious Executioner and Kha'Zix - Voidreaver (both Legends; the
 * combat-won producer is the Legend-Zone branch of `triggers.ts::enqueueCombatWonTriggers`).
 *
 * Printed text, verbatim from canonical-1110.json (`rulesTextRaw`; the Legend printings are the
 * same across their printings):
 *
 *  Draven - Glorious Executioner (canonical `Draven Glorious Executioner::Legend`; opp-185-221):
 *    "When you win a combat, draw 1. (You win if only your units remain after combat.)"
 *
 *  Kha'Zix - Voidreaver (canonical `KhaZix Voidreaver::Legend`; unl-201-219):
 *    "When you win a combat, gain 1 XP.Spend 1 XP, :rb_exhaust:: [Buff] a unit.Spend 2 XP,
 *     :rb_exhaust:: Move an exhausted friendly unit from a battlefield to its base."
 *
 * Rule basis:
 *  - 468.3 / 383: "When you win a combat" — the winning PLAYER (the side with Units remaining,
 *    "You win if only your units remain after combat"). A tie or a loss queues nothing.
 *  - 174.2.b / 384.2: a Legend is an active source only from its Legend Zone; the trigger is
 *    declared `sourceZone: "legendZone"` and the Condition's control is the Legend's controller
 *    (383.3.a). A Legend that declares no combatWon ability is never queued.
 *  - 730.1 / 730.2: "gain 1 XP" = `addXpEffect`; "Spend N XP" = `costXp` (reduced from the player's
 *    XP before the effect, 203.1). A Spend with too little XP is refused by the activation path.
 *  - 377.1 / 377.3: the two activated abilities go on the Chain; their cost `:rb_exhaust:` is the
 *    source's own exhaust (143.3 / 416.1.b — the Legend is exhausted on activation).
 *  - 355.9.a.1 / 143.3 / 144.4.b: "[Buff] a unit" targets a Board Unit (any controller).
 *    "Move an exhausted friendly unit from a battlefield to its base" is an effect Move (355.4 /
 *    144.4.b): the Unit is NOT exhausted by the Move, and the destination is the Base. From a
 *    Battlefield the only legal Location is the Base, so no Move Destination is chosen (the
 *    `requiresMoveDestination` machinery would add a choice that does not exist here).
 *  - 359.3.e.5: a target that is no longer a legal target when the ability resolves is ignored.
 *
 * Status:
 *  - Draven: FULL (combat-won draw; reuses `drawCards` as Nidalee does).
 *  - Kha'Zix: FULL (combat-won 1 XP; Spend 1 XP buff; Spend 2 XP exhausted-friendly Move).
 *
 * Default registry: both register on import (`registerLegendBatch7()`), like batch5.
 */
import type { CardDefinition, ResolveContext, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities, type ActivatedAbilitySpec } from "./activated.js";
import { addXpEffect, drawCards, findUnit, moveUnitByEffect } from "./effects.js";
import { buffUnit } from "./buffs.js";
import { appliedByActivated } from "./seam-events-s1.js";
import { COMBAT_WON_TRIGGER_WHEN } from "./triggers.js";
import { isUnitInstance } from "./unit-type.js";

export const DRAVEN_GLORIOUS_EXECUTIONER_ENTITY_ID = "Draven Glorious Executioner::Legend";
export const KHAZIX_VOIDREAVER_ENTITY_ID = "KhaZix Voidreaver::Legend";

/** "When you win a combat, gain 1 XP." (730.1) */
export const KHAZIX_VOIDREAVER_WIN_XP = 1;
/** "Spend 1 XP, [Exhaust]: [Buff] a unit." (730.2) */
export const KHAZIX_VOIDREAVER_BUFF_XP = 1;
/** "Spend 2 XP, [Exhaust]: Move an exhausted friendly unit from a battlefield to its base." (730.2) */
export const KHAZIX_VOIDREAVER_MOVE_XP = 2;

// ─── Draven - Glorious Executioner ───────────────────────────

/**
 * "When you win a combat, draw 1." (468.3 / 383; 174.2.b Legend-zone source.)
 * Produced ONLY by the Legend-Zone branch of enqueueCombatWonTriggers (combat.ts winner).
 */
const dravenWinCombatDraw: TriggeredAbilityDefinition = {
  when: COMBAT_WON_TRIGGER_WHEN,
  sourceZone: "legendZone",
  ruleBasis:
    "opp-185-221; 'When you win a combat, draw 1. (You win if only your units remain after combat.)' — " +
    "468.3 / 383 (combat won by the controller's side), 174.2.b / 384.2 (Legend Zone source), 383.3.a (control).",
  resolve: (ctx: ResolveContext) => {
    drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
    ctx.log(`Draven - Glorious Executioner: won a combat — controller ${ctx.item.controllerId} draws 1`);
  },
};

export const DravenGloriousExecutioner: CardDefinition = {
  entityId: DRAVEN_GLORIOUS_EXECUTIONER_ENTITY_ID,
  name: "Draven - Glorious Executioner",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["draw"],
  supportNotes: [],
  ruleBasis:
    "opp-185-221; 'When you win a combat, draw 1.' — 468.3 / 383 (combat won), 174.2.b / 384.2 (Legend Zone), " +
    "383.3.a (control), draw 1 via effects.ts::drawCards.",
  resolve: () => {},
  triggeredAbilities: [dravenWinCombatDraw],
};

// ─── Kha'Zix - Voidreaver ───────────────────────────────────

/**
 * "When you win a combat, gain 1 XP." (468.3 / 383; 730.1.)
 */
const khazixVoidreaverWinCombatXp: TriggeredAbilityDefinition = {
  when: COMBAT_WON_TRIGGER_WHEN,
  sourceZone: "legendZone",
  ruleBasis:
    "unl-201-219; 'When you win a combat, gain 1 XP.' — 468.3 / 383 (combat won), 174.2.b / 384.2 (Legend Zone), " +
    "383.3.a (control), 730.1 (gain XP via addXpEffect).",
  resolve: (ctx: ResolveContext) => {
    addXpEffect(ctx.state, ctx.item.controllerId, KHAZIX_VOIDREAVER_WIN_XP);
    ctx.log(`Kha'Zix - Voidreaver: won a combat — controller ${ctx.item.controllerId} gains ${KHAZIX_VOIDREAVER_WIN_XP} XP (730.1)`);
  },
};

/** A Board Unit (Base or Battlefield; 355.9.a.1), any controller. */
function boardUnitOf(state: ResolveContext["state"], instanceId: string | undefined) {
  if (instanceId === undefined) return undefined;
  const unit = findUnit(state, instanceId);
  if (!unit || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

/**
 * "Spend 1 XP, [Exhaust]: [Buff] a unit." (377.1 / 377.3; 730.2 Spend XP; 143.3 source Exhaust.)
 * The XP is spent by the activation path (costXp) before this runs, so a rejected activation
 * leaves no XP behind. Target: any Board Unit. A target that left the Board is ignored (359.3.e.5).
 */
export const KHAZIX_VOIDREAVER_BUFF_ABILITY: ActivatedAbilitySpec = {
  costXp: KHAZIX_VOIDREAVER_BUFF_XP,
  costExhaust: true,
  targets: [{ kind: "unit", scope: "any", location: "board", countMin: 1, countMax: 1 }],
  effectText: "Spend 1 XP, :rb_exhaust:: [Buff] a unit.",
  resolve: (ctx) => {
    const target = boardUnitOf(ctx.state, ctx.targetInstanceIds?.[0]);
    if (target === undefined) {
      ctx.log("Kha'Zix - Voidreaver: [Buff] target is no longer a Board unit — ignored (359.3.e.5)");
      return;
    }
    const gained = buffUnit(ctx.state, target.instanceId, appliedByActivated(ctx));
    ctx.log(
      gained
        ? `Kha'Zix - Voidreaver: spent ${KHAZIX_VOIDREAVER_BUFF_XP} XP — [Buff] ${target.instanceId}`
        : `Kha'Zix - Voidreaver: spent ${KHAZIX_VOIDREAVER_BUFF_XP} XP — ${target.instanceId} already has a Buff`,
    );
  },
};

/**
 * "Spend 2 XP, [Exhaust]: Move an exhausted friendly unit from a battlefield to its base."
 * (355.4 / 144.4.b effect Move; the destination is the Base — the only legal Location from a
 * Battlefield.) Target: a friendly Unit at a Battlefield that is exhausted at activation.
 * `moveUnitByEffect` owns the 144.4.b "can't move to base" check and the 450 Contested update.
 */
export const KHAZIX_VOIDREAVER_MOVE_ABILITY: ActivatedAbilitySpec = {
  costXp: KHAZIX_VOIDREAVER_MOVE_XP,
  costExhaust: true,
  targets: [
    {
      kind: "unit",
      scope: "friendly",
      location: "battlefield",
      filter: "exhausted",
      countMin: 1,
      countMax: 1,
    },
  ],
  effectText: "Spend 2 XP, :rb_exhaust:: Move an exhausted friendly unit from a battlefield to its base.",
  resolve: (ctx) => {
    const unit = boardUnitOf(ctx.state, ctx.targetInstanceIds?.[0]);
    if (
      unit === undefined ||
      unit.zone !== "battlefield" ||
      unit.controllerId !== ctx.playerId ||
      unit.exhausted !== true
    ) {
      ctx.log("Kha'Zix - Voidreaver: Move target is no longer a friendly exhausted battlefield unit — ignored (359.3.e.5)");
      return;
    }
    moveUnitByEffect(ctx.state, unit.instanceId, "base", "effectMove");
    ctx.log(`Kha'Zix - Voidreaver: spent ${KHAZIX_VOIDREAVER_MOVE_XP} XP — moved ${unit.instanceId} to its base (355.4)`);
  },
};

export const KhaZixVoidreaver: CardDefinition = {
  entityId: KHAZIX_VOIDREAVER_ENTITY_ID,
  name: "Kha'Zix - Voidreaver",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["xp", "buff", "exhaust"],
  supportNotes: [],
  ruleBasis:
    "unl-201-219; 'When you win a combat, gain 1 XP.' (468.3 / 383, 174.2.b, 730.1); " +
    "'Spend 1 XP, [Exhaust]: [Buff] a unit.' (377.1 / 377.3, 730.2, 143.3, 359.3.e.5); " +
    "'Spend 2 XP, [Exhaust]: Move an exhausted friendly unit from a battlefield to its base.' " +
    "(355.4, 144.4.b, 730.2, 143.3, 359.3.e.5).",
  resolve: () => {},
  triggeredAbilities: [khazixVoidreaverWinCombatXp],
};

let registered = false;

/** Register Draven and Kha'Zix (default registry) with their printed abilities. Idempotent. */
export function registerLegendBatch7(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(DravenGloriousExecutioner.entityId)) registerCard(DravenGloriousExecutioner);
  if (!hasCardDefinition(KhaZixVoidreaver.entityId)) registerCard(KhaZixVoidreaver);
  if (activatedAbilitiesOf(KHAZIX_VOIDREAVER_ENTITY_ID).length === 0) {
    registerActivatedAbilities(KHAZIX_VOIDREAVER_ENTITY_ID, [
      KHAZIX_VOIDREAVER_BUFF_ABILITY,
      KHAZIX_VOIDREAVER_MOVE_ABILITY,
    ]);
  }
}

registerLegendBatch7();
