/**
 * Round 81 · SLOT spells — three real Spell definitions.
 *
 * (printed text, printed cost, printing id) and is not registered anywhere else
 * in `packages/core/src`:
 *
 *   - Thwonk                 — sfd-040-221
 *   - Heroic Charge          — unl-155-219
 *   - Gentlemen's Duel       — ogs-008-024
 *
 * Only mechanics listed in `mechanics.ts::IMPLEMENTED_MECHANICS` are declared:
 *
 *   - targeting / multi-target : carddefs.TargetSpec groups + actions.ts
 *                                enumeration/validation (355.8-355.13)
 *   - stun                     : stun.ts::stunUnit (424.1 / 424.1.a)
 *   - buff / temporary-modifier / turn-expiration :
 *                                effects.ts::modifyMight + effectiveMight
 *                                (143.2.c, 317.2.c)
 *   - fight                    : effects.ts::fight (spell-driven 1v1,
 *                                418.6.b damage attribution; death in Cleanup
 *                                323.4 — NOT a Combat Showdown 465/466)
 *   - repeat                   : CardDefinition.repeatCost (820)
 *   - power-payment / showdown-timing / action timing (159.2.a)
 *
 * No [Reaction], [Ambush], [Hidden] or banish-dependent card is used.
 *
 * Registration entry: `registerR81Spells()`. The module deliberately does NOT
 * register on import — the integrator wires the call, and the behaviour tests
 * invoke it explicitly.
 */
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { CardInstance, GameState } from "./types.js";
import { effectiveMight, fight, findUnit, isAttacker, modifyMight } from "./effects.js";
import { stunUnit } from "./stun.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared board lookups ───────────────────────────────────

/** A Unit physically on the Board (Base or Battlefield; 355.9.a.1). */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (!unit || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

/**
 * A Unit's Location (146.1: "the Base or Battlefield it currently occupies";
 * 197/198.1: Bases and Battlefields are the Locations). Two Units are at the
 * same Location iff this key matches.
 */
function locationKey(state: GameState, unit: CardInstance): string | undefined {
  if (unit.zone === "battlefield") {
    return unit.battlefieldIndex === undefined ? undefined : `bf:${unit.battlefieldIndex}`;
  }
  if (unit.zone !== "base") return undefined;
  const holder = state.players.findIndex((p) => p.base.some((c) => c.instanceId === unit.instanceId));
  return holder < 0 ? undefined : `base:${holder}`;
}

// ─── Shared target specs ────────────────────────────────────

/** "a friendly unit" — a Board Unit controlled by the spell's controller. */
const friendlyBoardUnit: TargetSpec = {
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

/** "an enemy unit" — a Board Unit controlled by another player. */
const enemyBoardUnit: TargetSpec = {
  description: "an enemy unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId !== controllerId;
  },
  // 355.9: the same object can not fill two target groups.
  isValidInGroupContext: (_state, instanceId, _chosen, allChosen) =>
    !allChosen.includes(instanceId),
};

/**
 * "an attacking unit" (Thwonk).
 *
 * 807.1.d: the Attacker designation is the Battlefield's `attackerId` (set
 * while a Combat is staged / ongoing, cleared when it ends). A Unit is an
 * attacker iff it is at that Battlefield and its controller holds the
 * designation — `effects.ts::isAttacker` is the single authority.
 */
const attackingUnit: TargetSpec = {
  description: "an attacking unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && isAttacker(state, unit);
  },
};

/**
 * "an enemy unit at its location" (Heroic Charge).
 *
 * The cross-group constraint is the Location equality (146.1 / 198.2):
 * `isValidInGroupContext` sees the already-chosen friendly Unit in `allChosen`
 * and rejects an enemy Unit anywhere else.
 */
const enemyBoardUnitAtSameLocation: TargetSpec = {
  description: "an enemy unit at the friendly unit's location",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId !== controllerId;
  },
  isValidInGroupContext: (state, instanceId, _chosen, allChosen) => {
    const friendlyId = allChosen[0];
    const friendly = friendlyId === undefined ? undefined : boardUnit(state, friendlyId);
    const enemy = boardUnit(state, instanceId);
    if (friendly === undefined || enemy === undefined) return false;
    if (allChosen.includes(instanceId)) return false; // 355.9: distinct objects
    return locationKey(state, friendly) === locationKey(state, enemy);
  },
};

// ─── 1. Thwonk ──────────────────────────────────────────────

/**
 * Thwonk — sfd-040-221 (Spiritforged #040, Common, Calm). Spell.
 * Printed: "[Action] [Repeat] 2 Energy. Stun an attacking unit."
 * Data: 2 Energy, no Power, domains ["Calm"].
 *
 * The only legal target is an attacking Unit (807.1.d). The Stun itself is the
 * binary Board status owned by `stunUnit` (424.1 / 424.1.a); a repeat that
 * re-Stuns the same Unit is a no-op (423.1.a.1). Repeat is the printed
 * additional cost (820.1.c) and the timing engine executes `resolve` once per // RULE-DELETED-IN-1.5: 待语义复核
 * paid repeat (820.1.d), re-reading `repeatTargetInstanceIds`.
 */
export const THWONK_ENTITY_ID = "Thwonk::Spell";

export const Thwonk: CardDefinition = {
  entityId: THWONK_ENTITY_ID,
  name: "Thwonk",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Calm" },
  repeatCost: { energy: 2, powerAmount: 0, powerDomain: "Calm" },
  targets: [attackingUnit],
  requires: ["targeting", "stun", "repeat", "showdown-timing"],
  ruleBasis:
    "sfd-040-221; '[Action] [Repeat] 2 Energy. Stun an attacking unit.'; rules " +
    "159.2.a (Action timing), 355.8/355.9 (targeting), 359.3.e.2/.5 (legality " +
    "re-check at resolution), 807.1.d (Attacker designation), 424.1/424.1.a/" +
    "423.1.a.1 (Stun status, re-Stun is a no-op), 820.1.c/820.1.d (Repeat)",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
    if (targetId === undefined || unit === undefined || !isAttacker(ctx.state, unit)) {
      ctx.log(
        "Thwonk: target is no longer an attacking unit — Stun instruction ignored (359.3.e.2)",
      );
      return;
    }
    const newlyStunned = stunUnit(ctx.state, targetId, appliedByItem(ctx.item));
    ctx.log(
      `Thwonk: ${newlyStunned ? "stunned" : "re-stunned (no-op)"} ${targetId}` +
        `${ctx.item.repeatPaid ? " (repeat execution)" : ""} (424.1/423.1.a.1)`,
    );
  },
};

// ─── 2. Heroic Charge ───────────────────────────────────────

/**
 * Heroic Charge — unl-155-219 (Unleashed #155, Common, Order). Spell.
 * Printed: "[Action] Give a friendly unit +1 [M] this turn and [Stun] an
 * enemy unit at its location."
 * Data: 3 Energy, no Power, domains ["Order"].
 *
 * Two target groups (355.9): a friendly Board Unit, then an enemy Board Unit
 * at the SAME Location (146.1). Both instructions are independent: the +1
 * Might is a temporary modifier (143.2.c) that expires this turn (317.2.c),
 * and the Stun is the binary status (424.1). At resolution each target is
 * re-checked (359.3.e.2/.5) — a Unit that moved away is no longer at "its
 * location", so the Stun is ignored for it.
 */
export const HEROIC_CHARGE_ENTITY_ID = "Heroic Charge::Spell";

export const HeroicCharge: CardDefinition = {
  entityId: HEROIC_CHARGE_ENTITY_ID,
  name: "Heroic Charge",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 3, powerAmount: 0, powerDomain: "Order" },
  targets: [friendlyBoardUnit, enemyBoardUnitAtSameLocation],
  requires: [
    "targeting",
    "multi-target",
    "buff",
    "temporary-modifier",
    "turn-expiration",
    "stun",
    "showdown-timing",
  ],
  ruleBasis:
    "unl-155-219; '[Action] Give a friendly unit +1 [M] this turn and [Stun] " +
    "an enemy unit at its location.'; rules 159.2.a, 355.9 (two target groups), " +
    "146.1/197/198.2 (Unit Location), 359.3.e.2/.5 (re-check at resolution), " +
    "143.2.c (temporary Might modifier), 317.2.c ('this turn' expires), " +
    "424.1/424.1.a (Stun status)",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const [friendlyId, enemyId] = item.targetInstanceIds;
    const friendly = friendlyId === undefined ? undefined : boardUnit(state, friendlyId);
    if (friendly === undefined || friendly.controllerId !== item.controllerId) {
      ctx.log(
        "Heroic Charge: friendly target mistargeted — +1 Might instruction ignored (359.3.e.5)",
      );
    } else {
      modifyMight(
        state,
        friendlyId!,
        1,
        "untilEndOfTurn",
        item.entityId,
        item.instanceId,
      );
      ctx.log(
        `Heroic Charge: ${friendlyId} gets +1 Might this turn ` +
          `(effective=${effectiveMight(state, friendly)}, 143.2.c/317.2.c)`,
      );
    }

    const enemy = enemyId === undefined ? undefined : boardUnit(state, enemyId);
    if (enemyId === undefined || enemy === undefined) {
      ctx.log("Heroic Charge: enemy target mistargeted — Stun instruction ignored (359.3.e.5)");
      return;
    }
    if (
      friendly !== undefined &&
      locationKey(state, friendly) !== locationKey(state, enemy)
    ) {
      ctx.log(
        `Heroic Charge: ${enemyId} is no longer at the friendly unit's location — ` +
          "Stun ignored (359.3.e.2)",
      );
      return;
    }
    const newlyStunned = stunUnit(state, enemyId, appliedByItem(ctx.item));
    ctx.log(
      `Heroic Charge: ${newlyStunned ? "stunned" : "re-stunned (no-op)"} ${enemyId} (424.1)`,
    );
  },
};

// ─── 3. Gentlemen's Duel ────────────────────────────────────

/**
 * Gentlemen's Duel — ogs-008-024 (Origins Promo #008, Common, Body). Spell.
 * Printed: "[Action] Give a friendly unit +3 [M] this turn. Then choose an
 * enemy unit. They deal damage equal to their Mights to each other."
 * Data: 6 Energy + 1 Body Power, domains ["Body"].
 *
 * 158.1: the instructions execute top to bottom — the +3 modifier (143.2.c,
 * expires 317.2.c) is applied BEFORE the fight, so `fight` reads the boosted
 * effectiveMight (143.2.b). Both Units deal simultaneously and each is the
 * source of its own damage (418.6.b); neither is removed inline — the trailing
 * Cleanup kills lethal-damage Units (323.4).
 */
export const GENTLEMENS_DUEL_ENTITY_ID = "Gentlemens Duel::Spell";

export const GentlemensDuel: CardDefinition = {
  entityId: GENTLEMENS_DUEL_ENTITY_ID,
  name: "Gentlemen's Duel",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 6, powerAmount: 1, powerDomain: "Body" },
  targets: [friendlyBoardUnit, enemyBoardUnit],
  requires: [
    "targeting",
    "multi-target",
    "buff",
    "temporary-modifier",
    "turn-expiration",
    "fight",
    "damage",
    "deal-action",
    "power-payment",
    "showdown-timing",
  ],
  ruleBasis:
    "ogs-008-024; '[Action] Give a friendly unit +3 [M] this turn. Then choose " +
    "an enemy unit. They deal damage equal to their Mights to each other.'; " +
    "rules 159.2.a, 158.1 (top-to-bottom), 355.9 (two target groups), " +
    "359.3.e.5 (mistarget at resolution), 143.2.c/317.2.c (temporary Might), " +
    "418.6.b (each Unit is its own damage source), 323.4 (lethal kill in Cleanup)",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const [friendlyId, enemyId] = item.targetInstanceIds;
    const friendly = friendlyId === undefined ? undefined : boardUnit(state, friendlyId);
    const enemy = enemyId === undefined ? undefined : boardUnit(state, enemyId);

    if (friendly === undefined || friendly.controllerId !== item.controllerId) {
      ctx.log(
        "Gentlemen's Duel: friendly target mistargeted — +3 Might instruction ignored (359.3.e.5)",
      );
    } else {
      modifyMight(
        state,
        friendlyId!,
        3,
        "untilEndOfTurn",
        item.entityId,
        item.instanceId,
      );
      ctx.log(
        `Gentlemen's Duel: ${friendlyId} gets +3 Might this turn ` +
          `(effective=${effectiveMight(state, friendly)}, 143.2.c)`,
      );
    }

    if (friendlyId === undefined || enemyId === undefined || friendly === undefined || enemy === undefined) {
      ctx.log("Gentlemen's Duel: a duelist is missing — no damage dealt (359.3.e.5)");
      return;
    }
    if (enemy.controllerId === item.controllerId) {
      ctx.log("Gentlemen's Duel: enemy target mistargeted — no damage dealt (359.3.e.5)");
      return;
    }
    const result = fight(state, friendlyId, enemyId, item.entityId);
    ctx.log(
      `Gentlemen's Duel: ${friendlyId} (${result.mightA}) and ${enemyId} ` +
        `(${result.mightB}) deal damage to each other (418.6.b); deaths in Cleanup (323.4)`,
    );
  },
};

// ─── Registration ───────────────────────────────────────────

const R81_SPELL_CARDS: readonly CardDefinition[] = [
  Thwonk,
  HeroicCharge,
  GentlemensDuel,
];

/**
 * Register the Round 81 Spell batch. Idempotent: a definition already present
 * is skipped so a second call from the integrator is harmless.
 */
export function registerR81Spells(): void {
  for (const def of R81_SPELL_CARDS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
}
