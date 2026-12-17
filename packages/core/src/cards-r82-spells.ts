/**
 * Round 82 · SLOT spells — eight real Spell definitions.
 *
 * (printed text, printed cost, printing id) and grep-confirmed as NOT registered
 * anywhere else in `packages/core/src`:
 *
 *   - Public Execution   ven-154-166  "Choose a friendly unit. Kill an enemy unit
 *                                      with less Might than it. [Flow] 5 + 2 rainbow"
 *   - Existential Dread  unl-134-219  "[Action] [Repeat] 2 Energy. Stun an attacking
 *                                      enemy unit. If it's already stunned, return
 *                                      it to its owner's hand instead."
 *   - Zenith Blade       ogn-262-298  "[Action] Stun an enemy unit at a battlefield.
 *                                      You may move a friendly unit to that
 *                                      enemy unit's battlefield."
 *   - Showstopper        ogn-270-298  "Buff a friendly unit in your base, then move
 *                                      it to a battlefield."
 *   - Stormbringer       ogn-250-298  "Choose a friendly unit in your base. Deal
 *                                      damage equal to its Might to all enemy units
 *                                      at a battlefield, then move your unit there."
 *   - Downwell           sfd-147-221  "Return all units and gear to their owners'
 *                                      hands."
 *   - Iterative Design   ven-051-166  "Play a 3 [M] Mech unit token.
 *                                      [Flow] 2 Energy + Mind"
 *   - Stare Down         unl-107-219  "Choose a friendly unit and a battlefield.
 *                                      Move all enemy units at that battlefield with
 *                                      less Might than the chosen unit to their base.
 *                                      Gain 1 XP."
 *
 * Only mechanics listed in `mechanics.ts::IMPLEMENTED_MECHANICS` are declared:
 *
 *   - targeting / multi-target : carddefs TargetSpec groups + actions.ts
 *                                enumeration/validation (355.8-355.13)
 *   - kill                     : effects.ts::destroyUnitEffect (428)
 *   - damage / deal-action     : effects.ts::dealDamage + Cleanup 323.4
 *   - stun                     : stun.ts::stunUnit (424.1 / 424.1.a)
 *   - repeat                   : CardDefinition.repeatCost (820.1.c/d) // RULE-DELETED-IN-1.5: 待语义复核
 *   - move / forced-move       : effects.ts::moveUnitByEffect (355.4 / 355.4.a)
 *   - return-to-hand           : effects.ts::moveCardToZone (107.6.f/056.2, 435)
 *   - battlefield-choice       : ChainItem.battlefieldChoice (355.10.d)
 *   - buff / buff-resource     : buffs.ts::buffUnit + effects.ts::modifyMight
 *                                (143.2.c / 823.1.b)
 *   - token-create             : tokens.ts::createUnitToken (440.1/440.2, 187.4)
 *   - xp                       : effects.ts::addXpEffect (824)
 *   - flow                     : flow.ts::registerFlowCost (829.1.b); the Flow
 *                                alternate cost is registered by this module
 *   - power-payment / action / default / showdown timing
 *
 * No [Reaction], [Ambush], [Hidden] or [Banish] card is used. `Public Execution`
 * and `Iterative Design` print a [Flow] clause whose alternate cost is
 * registered through the public `flow.ts` seam (never at import time).
 * `Public Execution`'s two target groups are validated group-by-group by the
 * Flow play path (R84 E1), so its [Flow] clause is fully playable.
 *
 * Registration entry: `registerR82Spells()`. The module deliberately does NOT
 * register on import — the integrator wires the call, and the behaviour tests
 * invoke it explicitly.
 */
import { isBattlefieldIndex } from "./battlefield-slot.js";
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import {
  addXpEffect,
  dealDamage,
  destroyUnitEffect,
  effectiveMight,
  findUnit,
  isAttacker,
  moveCardToZone,
  moveUnitByEffect,
} from "./effects.js";
import { buffUnit } from "./buffs.js";
import { hasFlowCost, registerFlowCost } from "./flow.js";
import { stunUnit } from "./stun.js";
import { playCreatedUnitToken } from "./actions.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";
import { boardUnitsOrGears } from "./gear.js";

// ─── Shared board lookups ───────────────────────────────────

/** A Unit physically on the Board (Base or Battlefield; 355.9.a.1). */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (!unit || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

/** A Unit in its controller's Base (145.2 / 355.9.a). */
function baseUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = boardUnit(state, instanceId);
  return unit !== undefined && unit.zone === "base" ? unit : undefined;
}

/** A Unit at any Battlefield (355.9). */
function battlefieldUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = boardUnit(state, instanceId);
  return unit !== undefined && unit.zone === "battlefield" ? unit : undefined;
}

/** True when `unit` is an enemy of `controllerId` (182: control, not ownership). */
function isEnemy(unit: CardInstance, controllerId: PlayerId): boolean {
  return unit.controllerId !== controllerId;
}

// ─── Shared target specs ────────────────────────────────────

/** "a friendly unit" (Board Unit controlled by the spell's controller). */
const friendlyBoardUnit: TargetSpec = {
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

/** "a friendly unit in your base" (Showstopper / Stormbringer). */
const friendlyBaseUnit: TargetSpec = {
  description: "a friendly unit in your base",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = baseUnit(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

/** "an enemy unit" (Board Unit controlled by another player). */
const enemyBoardUnit: TargetSpec = {
  description: "an enemy unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && isEnemy(unit, controllerId);
  },
};

/** "an enemy unit at a battlefield" (Zenith Blade). */
const enemyUnitAtBattlefield: TargetSpec = {
  description: "an enemy unit at a battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = battlefieldUnit(state, instanceId);
    return unit !== undefined && isEnemy(unit, controllerId);
  },
};

/** "an attacking enemy unit" (Existential Dread; 807.1.d). */
const attackingEnemyUnit: TargetSpec = {
  description: "an attacking enemy unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && isEnemy(unit, controllerId) && isAttacker(state, unit);
  },
};

/**
 * "an enemy unit with less Might than it" (Public Execution).
 *
 * 355.9: the two groups must name different objects. 143.2.c: the comparison
 * uses CURRENT effective Might (base + modifiers + Gear + buffs), and 359.3.e.2
 * re-checks it at resolution.
 */
const enemyUnitWithLessMight: TargetSpec = {
  description: "an enemy unit with less Might than the chosen friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && isEnemy(unit, controllerId);
  },
  isValidInGroupContext: (state, instanceId, _chosen, allChosen, controllerId) => {
    if (allChosen.includes(instanceId)) return false;
    const friendlyId = allChosen[0];
    const friendly = friendlyId === undefined ? undefined : boardUnit(state, friendlyId);
    const enemy = boardUnit(state, instanceId);
    if (friendly === undefined || enemy === undefined) return false;
    if (friendly.controllerId !== controllerId) return false;
    if (!isEnemy(enemy, controllerId)) return false;
    return effectiveMight(state, enemy) < effectiveMight(state, friendly);
  },
};

/** "up to one friendly unit" (Zenith Blade's optional move; 355.13). */
const upToOneFriendlyUnit: TargetSpec = {
  description: "up to one friendly unit to move",
  countMin: 0,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

// ─── 1. Public Execution ────────────────────────────────────

/**
 * Public Execution — ven-154-166 (Vendetta #154, Uncommon, Body/Order). Spell.
 * Printed: "Choose a friendly unit. Kill an enemy unit with less Might than it.
 * [Flow] 5 Energy + 2 rainbow runes."
 * Data: 2 Energy + 1 Power, domains ["Body", "Order"] (135.2.e.6.c: either
 * listed Domain pays the Power).
 *
 * The Kill is the unconditional spell-effect exit `destroyUnitEffect`
 * (428: owner's Trash). Lethality is irrelevant — this is not damage. The
 * comparative restriction is re-read from CURRENT effective Might at
 * resolution (143.2.c / 359.3.e.2); if it no longer holds, the instruction is
 * ignored rather than killing a now-illegal target.
 *
 * The printed [Flow] clause is registered as an alternate play-from-Trash cost
 * through `flow.ts::registerFlowCost` (829.1.b). Both target groups are
 * validated independently by the Flow play path (R84 E1), so the alternate
 * entry is fully playable and no support note is recorded.
 */
export const PUBLIC_EXECUTION_ENTITY_ID = "Public Execution::Spell";
/** Printed "[Flow] 5 Energy + 2 rainbow" alternate cost (829.1.b). */
export const PUBLIC_EXECUTION_FLOW_COST = Object.freeze({
  energy: 5,
  powerAmount: 2,
  powerDomain: "Universal",
});

export const PublicExecution: CardDefinition = {
  entityId: PUBLIC_EXECUTION_ENTITY_ID,
  name: "Public Execution",
  cardType: "Spell",
  timing: ["default"],
  cost: {
    energy: 2,
    powerAmount: 1,
    powerDomain: "Body",
    powerDomains: ["Body", "Order"],
  },
  targets: [friendlyBoardUnit, enemyUnitWithLessMight],
  requires: [
    "targeting",
    "multi-target",
    "kill",
    "flow",
    "power-payment",
    "default-timing",
  ],
  // Fully supported: the Flow play path validates each target group against
  // its own spec (R84 E1), so the printed [Flow] clause yields real actions.
  supportNotes: [],
  ruleBasis:
    "ven-154-166; 'Choose a friendly unit. Kill an enemy unit with less Might " +
    "than it. [Flow] 5 Energy + 2 rainbow.'; rules 310.1.a (default timing), " +
    "355.9 (two target groups, distinct objects), 143.2.c (current effective " +
    "Might), 359.3.e.2/.5 (re-check at resolution), 428 (killed Unit goes to " +
    "its owner's Trash), 829.1/829.1.b (Flow alternate entry from Trash, then " +
    "banish), 135.2.e.6.c (either printed Domain pays the Power)",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const [friendlyId, enemyId] = item.targetInstanceIds;
    const friendly = friendlyId === undefined ? undefined : boardUnit(state, friendlyId);
    const enemy = enemyId === undefined ? undefined : boardUnit(state, enemyId);
    if (friendly === undefined || friendly.controllerId !== item.controllerId) {
      ctx.log(
        "Public Execution: friendly target mistargeted — kill instruction ignored (359.3.e.5)",
      );
      return;
    }
    if (enemy === undefined || !isEnemy(enemy, item.controllerId)) {
      ctx.log("Public Execution: enemy target mistargeted — kill instruction ignored (359.3.e.5)");
      return;
    }
    if (effectiveMight(state, enemy) >= effectiveMight(state, friendly)) {
      ctx.log(
        `Public Execution: ${enemyId} now has Might ${effectiveMight(state, enemy)} ` +
          `(not less than ${effectiveMight(state, friendly)}) — kill ignored (359.3.e.2)`,
      );
      return;
    }
    const ownerId = enemy.ownerId;
    destroyUnitEffect(state, enemyId!);
    ctx.log(
      `Public Execution: killed ${enemyId} (owner ${ownerId}'s trash, 428; ` +
        `${effectiveMight(state, friendly)} > ${effectiveMight(state, enemy)})`,
    );
  },
};

// ─── 2. Existential Dread ───────────────────────────────────

/**
 * Existential Dread — unl-134-219 (Unleashed #134, Common, Chaos). Spell.
 * Printed: "[Action] [Repeat] 2 Energy. Stun an attacking enemy unit. If it's
 * already stunned, return it to its owner's hand instead."
 * Data: 1 Energy + 1 Chaos Power.
 *
 * 424.1/424.1.a: Stun is the binary Board status. The "instead" branch reads
 * that status: a Stunned target is not re-Stunned (423.1.a.1 would be a no-op)
 * but returned to its owner's hand through `moveCardToZone` (107.6.f / 056.2,
 * 435 detach). Repeat (820.1.c/d) executes the same body again, so paying the // RULE-DELETED-IN-1.5: 待语义复核
 * repeat on a not-yet-Stunned unit Stuns it first and then bounces it — exactly
 * what the printed trigger would observe.
 */
export const EXISTENTIAL_DREAD_ENTITY_ID = "Existential Dread::Spell";

export const ExistentialDread: CardDefinition = {
  entityId: EXISTENTIAL_DREAD_ENTITY_ID,
  name: "Existential Dread",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 1, powerAmount: 1, powerDomain: "Chaos" },
  repeatCost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [attackingEnemyUnit],
  requires: [
    "targeting",
    "stun",
    "repeat",
    "return-to-hand",
    "power-payment",
    "showdown-timing",
  ],
  ruleBasis:
    "unl-134-219; '[Action] [Repeat] 2 Energy. Stun an attacking enemy unit. If " +
    "it's already stunned, return it to its owner's hand instead.'; rules " +
    "159.2.a (Action timing), 807.1.d (Attacker designation), 424.1/424.1.a/" +
    "423.1.a.1 (Stun status; re-Stun is a no-op), 107.6.f/056.2 (owner-routed " +
    "hand move), 435 (attached Gear detaches), 820.1.c/820.1.d (Repeat), " +
    "359.3.e.5 (mistarget at resolution)",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : boardUnit(state, targetId);
    if (targetId === undefined || unit === undefined || !isEnemy(unit, item.controllerId)) {
      ctx.log(
        "Existential Dread: target mistargeted — instruction ignored (359.3.e.5)",
      );
      return;
    }
    if (!isAttacker(state, unit)) {
      ctx.log(
        "Existential Dread: target is no longer an attacking unit — instruction ignored (359.3.e.2)",
      );
      return;
    }
    if (unit.stunned) {
      moveCardToZone(state, unit, "hand");
      ctx.log(
        `Existential Dread: ${targetId} was already Stunned — returned to its owner's hand ` +
          `instead (423.1.a.1 / 107.6.f)`,
      );
      return;
    }
    const newlyStunned = stunUnit(state, targetId, appliedByItem(item));
    ctx.log(
      `Existential Dread: ${newlyStunned ? "stunned" : "re-stunned (no-op)"} ${targetId}` +
        `${item.repeatPaid ? " (repeat execution)" : ""} (424.1)`,
    );
  },
};

// ─── 3. Zenith Blade ────────────────────────────────────────

/**
 * Zenith Blade — ogn-262-298 (Origins #262, Common, Calm/Order). Spell.
 * Printed: "[Action] Stun an enemy unit at a battlefield. You may move a
 * friendly unit to that enemy unit's battlefield."
 * Data: 3 Energy + 2 Power, domains ["Calm", "Order"].
 *
 * The move is optional (355.13: `countMin: 0`), and its destination is NOT a
 * free choice — it is the Stunned enemy's Battlefield, read at resolution
 * (355.4). The move is an EFFECT move (moveUnitByEffect), so it neither
 * exhausts nor requires a ready Unit; 355.4.a makes "already there" a no-op.
 */
export const ZENITH_BLADE_ENTITY_ID = "Zenith Blade::Spell";

export const ZenithBlade: CardDefinition = {
  entityId: ZENITH_BLADE_ENTITY_ID,
  name: "Zenith Blade",
  cardType: "Spell",
  timing: ["action"],
  cost: {
    energy: 3,
    powerAmount: 2,
    powerDomain: "Calm",
    powerDomains: ["Calm", "Order"],
  },
  targets: [enemyUnitAtBattlefield, upToOneFriendlyUnit],
  requires: [
    "targeting",
    "stun",
    "move",
    "forced-move",
    "power-payment",
    "showdown-timing",
  ],
  ruleBasis:
    "ogn-262-298; '[Action] Stun an enemy unit at a battlefield. You may move a " +
    "friendly unit to that enemy unit's battlefield.'; rules 159.2.a, 355.9 " +
    "(target groups), 355.13 ('you may' → zero targets), 355.4 (effect Move), " +
    "355.4.a (destination is not the current Location), 359.3.e.5, " +
    "424.1/424.1.a (Stun status)",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const [enemyId, friendlyId] = item.targetInstanceIds;
    const enemy = enemyId === undefined ? undefined : battlefieldUnit(state, enemyId);
    if (enemyId === undefined || enemy === undefined || !isEnemy(enemy, item.controllerId)) {
      ctx.log("Zenith Blade: enemy target mistargeted — instruction ignored (359.3.e.5)");
      return;
    }
    const bfIndex = enemy.battlefieldIndex;
    const newlyStunned = stunUnit(state, enemyId, appliedByItem(item));
    ctx.log(
      `Zenith Blade: ${newlyStunned ? "stunned" : "re-stunned (no-op)"} ${enemyId} (424.1)`,
    );

    if (friendlyId === undefined) {
      ctx.log("Zenith Blade: controller declined the optional move (355.13)");
      return;
    }
    const friendly = boardUnit(state, friendlyId);
    if (friendly === undefined || friendly.controllerId !== item.controllerId) {
      ctx.log("Zenith Blade: friendly target mistargeted — move ignored (359.3.e.5)");
      return;
    }
    if (!isBattlefieldIndex(ctx.state, bfIndex)) {
      ctx.log("Zenith Blade: target has no Battlefield — move ignored (355.4)");
      return;
    }
    const alreadyThere = friendly.zone === "battlefield" && friendly.battlefieldIndex === bfIndex;
    if (alreadyThere) {
      ctx.log(
        `Zenith Blade: ${friendlyId} is already at battlefield ${bfIndex} — move is a no-op (355.4.a)`,
      );
      return;
    }
    moveUnitByEffect(state, friendlyId, bfIndex, "effectMove");
    ctx.log(
      `Zenith Blade: moved ${friendlyId} to battlefield ${bfIndex} (effect move, 355.4)`,
    );
  },
};

// ─── 4. Showstopper ─────────────────────────────────────────

/**
 * Showstopper — ogn-270-298 (Origins #270, Common, Body/Order). Spell.
 * Printed: "Buff a friendly unit in your base, then move it to a battlefield."
 * Data: 1 Energy + 1 Power, domains ["Body", "Order"].
 *
 * "Buff" is the buff-resource primitive (823.1.b): `buffUnit` gives a +1 Might
 * buff if the Unit does not already have one (143.2.c). The contiguous "then
 * move it" is 158.1 ordered execution; the destination is a free Move
 * Destination chosen at play time (355.4, ChainItem.moveDestination).
 */
export const SHOWSTOPPER_ENTITY_ID = "Showstopper::Spell";

export const Showstopper: CardDefinition = {
  entityId: SHOWSTOPPER_ENTITY_ID,
  name: "Showstopper",
  cardType: "Spell",
  timing: ["default"],
  cost: {
    energy: 1,
    powerAmount: 1,
    powerDomain: "Body",
    powerDomains: ["Body", "Order"],
  },
  targets: [friendlyBaseUnit],
  requiresMoveDestination: true,
  requires: [
    "targeting",
    "buff",
    "buff-resource",
    "move",
    "forced-move",
    "power-payment",
    "default-timing",
  ],
  ruleBasis:
    "ogn-270-298; 'Buff a friendly unit in your base, then move it to a " +
    "battlefield.'; rules 310.1.a (default timing), 355.9 (targeting), 158.1 " +
    "(ordered instructions), 823.1.b (buff = +1 Might while on the Board), " +
    "143.2.c, 355.4/355.4.a (effect Move + destination), 359.3.e.5",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : baseUnit(state, targetId);
    if (targetId === undefined || unit === undefined || unit.controllerId !== item.controllerId) {
      ctx.log("Showstopper: target mistargeted — instruction ignored (359.3.e.5)");
      return;
    }
    const buffed = buffUnit(state, targetId, appliedByItem(item));
    ctx.log(
      `Showstopper: ${buffed ? "buffed" : "already had a buff"} ${targetId} ` +
        `(823.1.b, effective=${effectiveMight(state, unit)})`,
    );

    const dest = item.moveDestination;
    if (dest === undefined) {
      ctx.log("Showstopper: no destination chosen — move instruction ignored");
      return;
    }
    const sameLocation =
      dest === "base" || (unit.zone === "battlefield" && unit.battlefieldIndex === dest);
    if (sameLocation) {
      ctx.log(
        `Showstopper: destination ${dest} is the current Location — move ignored (355.4.a)`,
      );
      return;
    }
    moveUnitByEffect(state, targetId, dest, "effectMove");
    ctx.log(
      `Showstopper: moved ${targetId} to battlefield ${dest} (355.4)`,
    );
  },
};

// ─── 5. Stormbringer ────────────────────────────────────────

/**
 * Stormbringer — ogn-250-298 (Origins #250, Rare, Body/Fury). Spell.
 * Printed: "Choose a friendly unit in your base. Deal damage equal to its
 * Might to all enemy units at a battlefield, then move your unit there."
 * Data: 6 Energy + 2 Power, domains ["Body", "Fury"].
 *
 * "at a battlefield" is a Battlefield Location choice (355.10.d), carried in
 * `ChainItem.battlefieldChoice` — never a card target. The damage source is the
 * chosen Unit itself (418.6.b: sourceType "unit", responsible player = its
 * controller), and the amount is its CURRENT effective Might (143.2.c) at
 * resolution. The affected set is snapshotted first; lethal damage deaths are
 * handled by the trailing Cleanup (323.4). The move happens after the damage
 * (158.1) via moveUnitByEffect (355.4).
 */
export const STORMBRINGER_ENTITY_ID = "Stormbringer::Spell";

export const Stormbringer: CardDefinition = {
  entityId: STORMBRINGER_ENTITY_ID,
  name: "Stormbringer",
  cardType: "Spell",
  timing: ["default"],
  cost: {
    energy: 6,
    powerAmount: 2,
    powerDomain: "Body",
    powerDomains: ["Body", "Fury"],
  },
  targets: [friendlyBaseUnit],
  requiresBattlefieldChoice: true,
  requires: [
    "targeting",
    "battlefield-choice",
    "damage",
    "deal-action",
    "move",
    "forced-move",
    "power-payment",
    "default-timing",
  ],
  ruleBasis:
    "ogn-250-298; 'Choose a friendly unit in your base. Deal damage equal to " +
    "its Might to all enemy units at a battlefield, then move your unit there.'; " +
    "rules 310.1.a, 355.10.d (Battlefield Location choice), 158.1 (ordered " +
    "instructions), 418.6.b (the Unit is the damage source), 143.2.b/b " +
    "(current effective Might), 359.3.e, 323.4 (lethal deaths in Cleanup), " +
    "355.4 (effect Move), 355.4.a",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : baseUnit(state, targetId);
    if (targetId === undefined || unit === undefined || unit.controllerId !== item.controllerId) {
      ctx.log("Stormbringer: target mistargeted — instruction ignored (359.3.e.5)");
      return;
    }
    const chosen = item.battlefieldChoice;
    if (!isBattlefieldIndex(ctx.state, chosen)) {
      ctx.log(
        `Stormbringer: no valid battlefield choice (${String(chosen)}) — instruction ignored (355.10.d)`,
      );
      return;
    }
    const battlefield = state.battlefields[chosen];
    if (battlefield === undefined) {
      ctx.log(
        `Stormbringer: no valid battlefield choice (${String(chosen)}) — instruction ignored (355.10.d)`,
      );
      return;
    }

    const amount = effectiveMight(state, unit);
    // 418.6.b: snapshot the affected set before any damage is marked.
    const enemyIds = battlefield.units
      .filter((candidate) => isEnemy(candidate, item.controllerId))
      .map((candidate) => candidate.instanceId);
    for (const enemyId of enemyIds) {
      const enemy = findUnit(state, enemyId);
      if (!enemy || enemy.zone !== "battlefield" || enemy.battlefieldIndex !== chosen) continue;
      dealDamage(state, {
        sourceObjectId: unit.instanceId,
        sourceType: "unit",
        responsiblePlayerId: unit.controllerId,
        targetUnitId: enemyId,
        baseAmount: amount,
        damageProperties: {},
        originatingEffectId: item.entityId,
      });
      ctx.log(
        `Stormbringer: ${unit.instanceId} deals ${amount} to ${enemyId} at battlefield ${chosen} (418.6.b)`,
      );
    }

    const sameLocation = unit.zone === "battlefield" && unit.battlefieldIndex === chosen;
    if (sameLocation) {
      ctx.log(
        `Stormbringer: ${targetId} is already at battlefield ${chosen} — move is a no-op (355.4.a)`,
      );
      return;
    }
    moveUnitByEffect(state, targetId, chosen, "effectMove");
    ctx.log(
      `Stormbringer: moved ${targetId} to battlefield ${chosen} (effect move, 355.4); ` +
        `lethal deaths in Cleanup (323.4)`,
    );
  },
};

// ─── 6. Downwell ────────────────────────────────────────────

/**
 * Downwell — sfd-147-221 (Spiritforged #147, Rare, Chaos). Spell.
 * Printed: "Return all units and gear to their owners' hands."
 * Data: 8 Energy + 2 Chaos Power.
 *
 * Every Board Unit and every Board Gear (Gear live in their owner's Base array;
 * 435) is returned through the ONE zone-move primitive, owner-routed
 * (107.6.f / 056.2): modifiers, damage, buffs and statuses reset (124.1) and
 * attached Gear detaches (435). A token returned this way ceases to exist at
 * the next Cleanup (186.1) instead of lingering in a hand — the engine's
 * `ceaseTokensOutsideBoard` sweep owns that, so no token-specific branch is
 * written here.
 *
 * 811.1.c.1 / 355.9.a.3: a facedown (hidden) card is NOT a Unit, so it is
 * excluded from the affected set and stays where it is.
 */
export const DOWNWELL_ENTITY_ID = "Downwell::Spell";

export const Downwell: CardDefinition = {
  entityId: DOWNWELL_ENTITY_ID,
  name: "Downwell",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 8, powerAmount: 2, powerDomain: "Chaos" },
  targets: [],
  requires: ["return-to-hand", "power-payment", "default-timing"],
  ruleBasis:
    "sfd-147-221; 'Return all units and gear to their owners' hands.'; rules " +
    "310.1.a (default timing), 355.1 (no target — the effect chooses the set), " +
    "107.6.f/056.2 (owner-routed hand move), 124.1/124.2 (new Non-Board " +
    "object), 435 (attached Gear detaches), 186.1 (a token leaving the Board " +
    "ceases in Cleanup)",
  resolve: (ctx: ResolveContext) => {
    const { state } = ctx;
    // 811.1.c.1 / 355.9.a.3: a facedown (hidden) card is a "facedown card", not
    // a Unit, and it is not Gear either. It never joins the affected set, even
    // though this slice stores facedown cards in `BattlefieldState.units` (the
    // same gate hidden.ts::isFacedownCard / facedownCardsAt apply).
    const affected = boardUnitsOrGears(state);
    const units = affected.filter(isUnitInstance);
    const gears = affected.filter(card => !isUnitInstance(card));
    for (const card of units) {
      moveCardToZone(state, card, "hand");
      ctx.log(`Downwell: returned unit ${card.instanceId} to owner ${card.ownerId}'s hand (107.6.f)`);
    }
    for (const card of gears) {
      moveCardToZone(state, card, "hand");
      ctx.log(`Downwell: returned gear ${card.instanceId} to owner ${card.ownerId}'s hand (435)`);
    }
    if (units.length + gears.length === 0) {
      ctx.log("Downwell: no units or gear on the Board — instruction does nothing (055)");
    }
  },
};

// ─── 7. Iterative Design ────────────────────────────────────

/** The printed "3 Might Mech unit token" body (187.4 / TOKEN_SPECS). */
const MECH_TOKEN_ENTITY_ID = "Mech::Unit";

/**
 * Iterative Design — ven-051-166 (Vendetta #051, Common, Mind). Spell.
 * Printed: "Play a 3 [M] Mech unit token. [Flow] 2 Energy + Mind"
 * Data: 4 Energy, no Power, domains ["Mind"].
 *
 * The token is created directly in its controller's Base through
 * `createUnitToken` (440.1/440.2); its body (3 Might, Mech tag) is read from the
 * token table, never hard-coded (187.4). A token enters exhausted unless the
 * effect says otherwise (184.1). The [Flow] alternate entry is registered
 * through the public `flow.ts` seam (829.1.b).
 */
export const ITERATIVE_DESIGN_ENTITY_ID = "Iterative Design::Spell";
/** Printed "[Flow] 2 Energy + Mind" alternate cost (829.1.b). */
export const ITERATIVE_DESIGN_FLOW_COST = Object.freeze({
  energy: 2,
  powerAmount: 1,
  powerDomain: "Mind",
});

export const IterativeDesign: CardDefinition = {
  entityId: ITERATIVE_DESIGN_ENTITY_ID,
  name: "Iterative Design",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 4, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["token-create", "flow", "default-timing"],
  ruleBasis:
    "ven-051-166; 'Play a 3 [M] Mech unit token. [Flow] 2 Energy + Mind'; " +
    "rules 310.1.a (default timing), 440.1/440.2 (token created directly in " +
    "Base), 187.4 (3 Might Mech body), 184.1 (Unit token enters exhausted " +
    "unless stated ready), 829.1/829.1.b (Flow alternate entry from Trash, " +
    "then banish)",
  resolve: (ctx: ResolveContext) => {
    const token = playCreatedUnitToken(ctx.state, {
      tokenEntityId: MECH_TOKEN_ENTITY_ID,
      controllerId: ctx.item.controllerId,
      location: "base",
    });
    ctx.log(
      `Iterative Design: created ${token.instanceId} (${MECH_TOKEN_ENTITY_ID}, 3 Might, ` +
        `exhausted, 187.4/440.1)`,
    );
  },
};

// ─── 8. Stare Down ──────────────────────────────────────────

/**
 * Stare Down — unl-107-219 (Unleashed #107, Common, Body). Spell.
 * Printed: "Choose a friendly unit and a battlefield. Move all enemy units at
 * that battlefield with less Might than the chosen unit to their base. Gain 1
 * XP."
 * Data: 2 Energy, no Power, domains ["Body"].
 *
 * The Battlefield is a Location choice (355.10.d, ChainItem.battlefieldChoice);
 * the chosen friendly Unit is the only card target. The affected set is every
 * ENEMY Unit at that Battlefield whose CURRENT effective Might (143.2.c) is
 * strictly lower than the chosen Unit's. Each leaves through moveUnitByEffect
 * (355.4) to its controller's Base — NOT a Recall (458.1) and not a Move Action.
 * "Gain 1 XP" uses the one XP primitive (addXpEffect, 824).
 */
export const STARE_DOWN_ENTITY_ID = "Stare Down::Spell";

export const StareDown: CardDefinition = {
  entityId: STARE_DOWN_ENTITY_ID,
  name: "Stare Down",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Body" },
  targets: [friendlyBoardUnit],
  requiresBattlefieldChoice: true,
  requires: [
    "targeting",
    "battlefield-choice",
    "move",
    "forced-move",
    "xp",
    "default-timing",
  ],
  ruleBasis:
    "unl-107-219; 'Choose a friendly unit and a battlefield. Move all enemy " +
    "units at that battlefield with less Might than the chosen unit to their " +
    "base. Gain 1 XP.'; rules 310.1.a, 355.10.d (Battlefield Location choice), " +
    "143.2.c (comparison on current effective Might), 355.4 (effect Move), " +
    "355.9/359.3.e.5 (targeting), 824.1 (gain 1 XP)",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const chosenUnit = targetId === undefined ? undefined : boardUnit(state, targetId);
    if (targetId === undefined || chosenUnit === undefined || chosenUnit.controllerId !== item.controllerId) {
      ctx.log("Stare Down: chosen unit mistargeted — instruction ignored (359.3.e.5)");
      return;
    }
    const chosenBf = item.battlefieldChoice;
    if (!isBattlefieldIndex(ctx.state, chosenBf)) {
      ctx.log(
        `Stare Down: no valid battlefield choice (${String(chosenBf)}) — move ignored (355.10.d)`,
      );
      return;
    }
    const battlefield = state.battlefields[chosenBf];
    if (battlefield === undefined) {
      ctx.log(
        `Stare Down: no valid battlefield choice (${String(chosenBf)}) — move ignored (355.10.d)`,
      );
      return;
    }

    const threshold = effectiveMight(state, chosenUnit);
    const enemyIds = battlefield.units
      .filter(
        (candidate) =>
          candidate.controllerId !== item.controllerId &&
          effectiveMight(state, candidate) < threshold,
      )
      .map((candidate) => candidate.instanceId);
    for (const enemyId of enemyIds) {
      const enemy = findUnit(state, enemyId);
      if (!enemy || enemy.zone !== "battlefield" || enemy.battlefieldIndex !== chosenBf) continue;
      moveUnitByEffect(state, enemyId, "base", "effectMove");
      ctx.log(
        `Stare Down: moved ${enemyId} (Might ${effectiveMight(state, enemy)} < ${threshold}) ` +
          `to its base (355.4)`,
      );
    }
    if (enemyIds.length === 0) {
      ctx.log(
        `Stare Down: no enemy unit at battlefield ${chosenBf} had less Might than ${threshold} (055)`,
      );
    }

    addXpEffect(state, item.controllerId, 1);
    ctx.log(`Stare Down: player ${item.controllerId} gains 1 XP (824.1)`);
  },
};

// ─── Registration ───────────────────────────────────────────

const R82_SPELL_CARDS: readonly CardDefinition[] = [
  PublicExecution,
  ExistentialDread,
  ZenithBlade,
  Showstopper,
  Stormbringer,
  Downwell,
  IterativeDesign,
  StareDown,
];

/**
 * Register the Round 82 Spell batch. Idempotent: a definition already present
 * is skipped, and the two Flow costs are registered only when absent (the
 * flow table throws on a duplicate).
 */
export function registerR82Spells(): void {
  for (const def of R82_SPELL_CARDS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
  if (!hasFlowCost(PUBLIC_EXECUTION_ENTITY_ID)) {
    registerFlowCost(PUBLIC_EXECUTION_ENTITY_ID, PUBLIC_EXECUTION_FLOW_COST);
  }
  if (!hasFlowCost(ITERATIVE_DESIGN_ENTITY_ID)) {
    registerFlowCost(ITERATIVE_DESIGN_ENTITY_ID, ITERATIVE_DESIGN_FLOW_COST);
  }
}
