/**
 * Auto B4 — two READY cards from the 13-card registration batch, implemented
 * only from existing helpers (no new mechanic):
 *
 *   1. Yuumi Magical Cat (opp-056-219) — Unit, Calm, 3 Energy + 1 Calm Power, Might 1.
 *      "When I attack or defend, give one of your other units here +3 [M] and
 *       [Tank] this turn. (It must be assigned combat damage first.)"
 *      → two triggers (`attacked`, `defend`) sharing one body. Target: one friendly
 *        Unit at Yuumi's Battlefield, other than Yuumi (`excludeSource`, 355.9.b).
 *        Effects: `modifyMight(+3, untilEndOfTurn)` (143.2.c / 317.2.c) and
 *        `grantKeyword("Tank", untilEndOfTurn)` (815.1). The "must be assigned
 *        combat damage first" clause is reminder text for [Tank] and adds no effect.
 *
 *   2. Marching Orders (sfd-114-221) — Spell, Body, 3 Energy, no Power.
 *      "[Action] [Repeat] :rb_energy_3: Choose a friendly unit anywhere and an enemy
 *       unit at a battlefield. They deal damage equal to their Mights to each other."
 *      → timing `action` (main phase or showdown). Targets: a friendly Board Unit
 *        (anywhere, 355.9.a.1) and an enemy Unit at a Battlefield (distinct objects,
 *        355.9). Resolution uses the same simultaneous `fight()` as Gentlemen's Duel
 *        (418.6.b; lethal kill in Cleanup, 323.4). [Repeat] is `repeatCost` (820).
 *
 * Not registered here (see the B4 report): Gold Buff (a 187.5 token, ability already on
 * Gold::Gear), Reavers Row (already registered as "Reaver's Row::Battlefield" via the
 * legacy alias), Kings Edict / Jayce / Sprite Call / Yone Blademaster (missing
 * mechanic — see the report), and the rest of the batch (not attempted in this slice).
 *
 * Registered by `registerAutoB4()` (idempotent), wired from cards-real.ts. This module
 * touches no census / coverage pin and no V10 registry count.
 */
import type { CardDefinition, ResolveContext, TargetSpec, TriggerTargetSpec } from "./carddefs.js";
import { getCardDefinition, registerCard } from "./carddefs.js";
import { fight, findUnit, grantKeyword, modifyMight } from "./effects.js";
import type { CardInstance, GameState } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

export const YUUMI_MAGICAL_CAT_ENTITY_ID = "Yuumi Magical Cat::Unit";
export const MARCHING_ORDERS_ENTITY_ID = "Marching Orders::Spell";

/** A Unit physically on the Board (Base or Battlefield; 355.9.a.1), never facedown (811.1.c.1). */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit) || unit.hidden) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

// ─── Yuumi Magical Cat ──────────────────────────────────────

/** "one of your other units here" — friendly, at the source's Battlefield, not Yuumi. */
const otherFriendlyUnitHere: TriggerTargetSpec = {
  description: "one of your other units here",
  countMin: 1,
  countMax: 1,
  sourceZones: ["battlefield"],
  scopeToSourceBattlefield: true,
  excludeSource: true,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return (
      unit !== undefined &&
      unit.zone === "battlefield" &&
      unit.controllerId === controllerId
    );
  },
};

function yuumiBuffAndTank(ctx: ResolveContext): void {
  const { state, item } = ctx;
  const source = findUnit(state, item.instanceId);
  const targetId = item.targetInstanceIds[0];
  const target = targetId === undefined ? undefined : boardUnit(state, targetId);
  if (
    source === undefined ||
    source.battlefieldIndex === undefined ||
    target === undefined ||
    target.zone !== "battlefield" ||
    target.battlefieldIndex !== source.battlefieldIndex ||
    target.controllerId !== item.controllerId ||
    target.instanceId === source.instanceId
  ) {
    ctx.log("Yuumi Magical Cat: target mistargeted — instruction ignored (359.3.e.5)");
    return;
  }
  modifyMight(state, target.instanceId, 3, "untilEndOfTurn", YUUMI_MAGICAL_CAT_ENTITY_ID, item.instanceId);
  grantKeyword(state, target.instanceId, "Tank", "untilEndOfTurn", YUUMI_MAGICAL_CAT_ENTITY_ID, item.instanceId);
  ctx.log(`Yuumi Magical Cat: ${target.instanceId} gains +3 [M] and [Tank] this turn (143.2.c, 815.1)`);
}

export const YuumiMagicalCat: CardDefinition = {
  entityId: YUUMI_MAGICAL_CAT_ENTITY_ID,
  name: "Yuumi Magical Cat",
  cardType: "Unit",
  // 131.2: 3 Energy + 1 Calm Power.
  cost: { energy: 3, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "targeting", "buff", "tank", "temporary-modifier", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "opp-056-219; 'When I attack or defend, give one of your other units here +3 [M] and " +
    "[Tank] this turn. (It must be assigned combat damage first.)' — 383.4.e (attacked / " +
    "defend), 383.3.a (controller), 403.2 (target choice), 355.9.b (another: source excluded), " +
    "143.2.c / 317.2.c (+3 Might this turn), 815.1 (Tank), 468/317.2 (this turn ends at End Phase).",
  // A Unit is not a spell: playing it runs no effect of its own.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "attacked",
      ruleBasis:
        "opp-056-219 — 'When I attack … give one of your other units here +3 [M] and [Tank] this turn.' " +
        "(rules 383.4.e, 403.2, 355.9.b, 143.2.c, 815.1)",
      targets: [otherFriendlyUnitHere],
      resolve: yuumiBuffAndTank,
    },
    {
      when: "defend",
      ruleBasis:
        "opp-056-219 — 'When I defend … give one of your other units here +3 [M] and [Tank] this turn.' " +
        "(rules 383.4.e, 403.2, 355.9.b, 143.2.c, 815.1)",
      targets: [otherFriendlyUnitHere],
      resolve: yuumiBuffAndTank,
    },
  ],
};

// ─── Marching Orders ────────────────────────────────────────

/** "a friendly unit anywhere" — a Board Unit controlled by the spell's controller. */
const friendlyUnitAnywhere: TargetSpec = {
  description: "a friendly unit anywhere",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

/** "an enemy unit at a battlefield" — another player's Unit on a Battlefield (not Base). */
const enemyUnitAtBattlefield: TargetSpec = {
  description: "an enemy unit at a battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.zone === "battlefield" && unit.controllerId !== controllerId;
  },
  // 355.9: the same object can not fill both target groups.
  isValidInGroupContext: (_state, instanceId, _chosen, allChosen) => !allChosen.includes(instanceId),
};

export const MarchingOrders: CardDefinition = {
  entityId: MARCHING_ORDERS_ENTITY_ID,
  name: "Marching Orders",
  cardType: "Spell",
  timing: ["action"],
  // 131.2: 3 Energy, no Power, Body domain.
  cost: { energy: 3, powerAmount: 0, powerDomain: "Body" },
  // 820.1: [Repeat] :rb_energy_3: — pay again to repeat the whole effect.
  repeatCost: { energy: 3, powerAmount: 0, powerDomain: "Body" },
  targets: [friendlyUnitAnywhere, enemyUnitAtBattlefield],
  requires: ["targeting", "multi-target", "fight", "damage", "repeat", "showdown-timing"],
  supportNotes: [],
  ruleBasis:
    "sfd-114-221; '[Action] [Repeat] :rb_energy_3: Choose a friendly unit anywhere and an enemy " +
    "unit at a battlefield. They deal damage equal to their Mights to each other.' — 159.2.a " +
    "(Action), 820.1 (Repeat), 355.9 (two distinct target groups), 355.9.a.1 (unit anywhere), " +
    "359.3.e.5 (mistarget at resolution), 418.6.b (each Unit is its own damage source), " +
    "323.4 (lethal kill in Cleanup).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const [friendlyId, enemyId] = item.targetInstanceIds;
    const friendly = friendlyId === undefined ? undefined : boardUnit(state, friendlyId);
    const enemy = enemyId === undefined ? undefined : boardUnit(state, enemyId);
    if (
      friendlyId === undefined ||
      enemyId === undefined ||
      friendly === undefined ||
      enemy === undefined ||
      friendly.controllerId !== item.controllerId ||
      enemy.zone !== "battlefield" ||
      enemy.controllerId === item.controllerId
    ) {
      ctx.log("Marching Orders: a target is mistargeted — no damage dealt (359.3.e.5)");
      return;
    }
    const result = fight(state, friendlyId, enemyId, item.entityId);
    ctx.log(
      `Marching Orders: ${friendlyId} (${result.mightA}) and ${enemyId} (${result.mightB}) ` +
        "deal damage to each other (418.6.b); deaths in Cleanup (323.4)",
    );
  },
};

// ─── Registration ───────────────────────────────────────────

const AUTO_B4_CARDS: readonly CardDefinition[] = [YuumiMagicalCat, MarchingOrders];

/** Register the Auto B4 batch into the default registry (idempotent). */
export function registerAutoB4(): void {
  for (const def of AUTO_B4_CARDS) {
    if (getCardDefinition(def.entityId) === undefined) registerCard(def);
  }
}
