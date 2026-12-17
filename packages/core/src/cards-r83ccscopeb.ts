/**
 * Might-modifier axis.
 *
 * Batch boundary
 * --------------
 * The two Unit/Gear producers of the static aura table live on another line.
 * This module delivers the OTHER half of the same axis for cards whose printed
 * type is Spell / Other:
 *
 *  - Overt Operation  ogn-153-298  "[Action] … Then buff all friendly units."
 *                     → applies the persistent [Buff] resource (+1 [M] while
 *                       on the Board) to the whole friendly team.
 *  - Moonfall         unl-198-219  "[Action] … give enemy units there -2 [M]
 *                     this turn."
 *                     → group Might debuff through effects.ts::modifyMight.
 *  - Strike Down      sfd-107-221  "It deals damage equal to its Might …"
 *                     → consumes effects.ts::effectiveMight, which includes
 *                       every permanent aura derived by
 *                       permanent-modifier.ts::permanentMightBonus.
 *
 * Why these three and not a printed static-aura Spell
 * ---------------------------------------------------
 * Legend / Rune printing whose static Might clause is scannable by
 * `permanent-modifier.ts::boardUnits` (that traversal only yields Units in a
 * player's Base or a Battlefield's unit list). A Spell also leaves the Board
 * after resolution, so it can never be the source of a permanent aura. The
 * therefore-admissible non-Unit/Gear consumers are the group-Might spells and
 * the effective-Might readers below. Cards that print [Reaction] / [Hidden] /
 * [Ambush] / [Banish]-dependent text were excluded by the task's hard rules;
 * so were Siphon Power (Reaction), Stand United (Hidden), Rally the Troops
 * (no delayed-trigger event shape) and Shadow Dash (Flow/banish clause).
 *
 * Every definition only declares mechanics present in
 * `mechanics.ts::IMPLEMENTED_MECHANICS`. Registration entry:
 * `registerR83ccscopeb()`. This module deliberately does NOT register on
 * import — the integrator owns the production call and the behaviour tests
 * invoke it explicitly.
 */
import { isBattlefieldIndex } from "./battlefield-slot.js";
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import {
  dealDamage,
  effectiveMight,
  findUnit,
  modifyMight,
  moveUnitByEffect,
} from "./effects.js";
import { hasBuff, spendBuff } from "./buffs.js";
import { attachedGearOf, detachCard } from "./gear.js";
import { readyUnit } from "./effects.js";
import { withResolutionOption } from "./sequential-choice.js";
import { spellInstructions } from "./spell-instructions.js";
import { implicitTarget, resolveEffectSpecs } from "./card-effects-spec.js";
import { isEquipmentGear } from "./quick-draw.js";
import { DiscardPauseSignal } from "./discard-signal.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared board lookups ───────────────────────────────────

/** A Unit physically on the Board (Base or Battlefield; 355.9.a.1). */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (!unit || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

/** Every non-hidden Unit controlled by `controllerId` on the Board. */
function controlledUnits(state: GameState, controllerId: PlayerId): CardInstance[] {
  const units: CardInstance[] = [];
  for (const player of state.players) {
    for (const card of player.base) {
      if (isUnitInstance(card) && !card.hidden && card.controllerId === controllerId) {
        units.push(card);
      }
    }
  }
  for (const battlefield of state.battlefields) {
    for (const unit of battlefield.units) {
      if (isUnitInstance(unit) && !unit.hidden && unit.controllerId === controllerId) {
        units.push(unit);
      }
    }
  }
  return units;
}

/** Every non-hidden Unit at Battlefield `index`. */
function unitsAt(state: GameState, index: number): CardInstance[] {
  return (state.battlefields[index]?.units ?? []).filter(
    (unit) => isUnitInstance(unit) && !unit.hidden,
  );
}

function hasFriendlyUnitAtBattlefield(
  state: GameState,
  index: number,
  controllerId: PlayerId,
): boolean {
  return unitsAt(state, index).some((unit) => unit.controllerId === controllerId);
}

// ─── 1. Overt Operation ─────────────────────────────────────

/** Overt Operation — ogn-153-298 (Origins #153, Rare, Body). Spell. */
export const OVERT_OPERATION_ENTITY_ID = "Overt Operation::Spell";
/** Printed "buff all friendly units" = one [Buff] resource each (+1 [M]). */
export const OVERT_OPERATION_BUFF_AMOUNT = 1;

/**
 * Data (cards-20260909): 5 Energy + 2 Body Power, Action timing.
 * Printed: "[Action] (Play on your turn or in showdowns.) For each friendly
 * unit, you may spend its buff to ready it. Then buff all friendly units.
 * (Each one that doesn't have a buff gets a +1 [M] buff.)"
 *
 * The second instruction is fully live: every friendly Board Unit receives the
 * persistent [Buff] resource through `buffs.ts::buffUnit`, which stores a
 * `whileOnBoard` +1 Might modifier (143.2.c / 823.1.b). The resource is
 * idempotent per Unit (`hasBuff` short-circuits a second buff) and disappears
 * when the Unit leaves the Board (124.1/124.2). Enemy Units are never touched.
 *
 * The first instruction is a per-Unit "you may spend its buff to ready it"
 * loop. P2-3 composes the existing resolution-option pause with physical buff
 * spending, then runs the Factory group Buff only after all elections finish.
 */
export const OvertOperation: CardDefinition = {
  entityId: OVERT_OPERATION_ENTITY_ID,
  name: "Overt Operation",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 5, powerAmount: 2, powerDomain: "Body" },
  targets: [],
  requires: ["buff", "sequential-instructions", "showdown-timing", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ogn-153-298; '[Action] For each friendly unit, you may spend its buff to " +
    "ready it. Then buff all friendly units.' — rules 159.2.a (Action timing), " +
    "158.1 (instructions top to bottom), 823.1.b ([Buff] is a persistent +1 " +
    "Might resource), 143.2.c (Might modifier), 124.1/124.2 (the whileOnBoard " +
    "modifier ceases on leaving the Board), 055 (as much as possible), 355.10 (independent resolution choices).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    item.remainingBuffSpendIds ??= controlledUnits(state, item.controllerId).filter(hasBuff).map(unit => unit.instanceId);
    while (item.remainingBuffSpendIds.length) {
      const id = item.remainingBuffSpendIds[0]!;
      const unit = boardUnit(state, id);
      if (!unit || unit.hidden || unit.controllerId !== item.controllerId || !hasBuff(unit)) {
        item.remainingBuffSpendIds.shift();
        continue;
      }
      // 355.10 / 158.1: finish each election before the next; never repeat a paid spend on resume.
      withResolutionOption(state, item, item.controllerId, ["Spend buff", "Decline"], option => {
        if (option === "Spend buff" && spendBuff(state, id)) {
          readyUnit(state, id, item.controllerId, item);
        }
        item.remainingBuffSpendIds!.shift();
      });
      if (state.pendingSequentialChoice) throw new DiscardPauseSignal();
    }
    delete item.remainingBuffSpendIds;
    resolveEffectSpecs(ctx, [{ op: "buff", target: implicitTarget("allFriendlyUnits", "all friendly units") }]);
  },
};

// ─── 2. Moonfall ────────────────────────────────────────────

/** Moonfall — unl-198-219 (Unleashed #198, Epic, Mind/Chaos). Spell. */
export const MOONFALL_ENTITY_ID = "Moonfall::Spell";
/** Printed "-2 [M] this turn". */
export const MOONFALL_MIGHT_PENALTY = 2;

/** "up to one enemy unit" (355.13: the move is optional). */
const upToOneEnemyUnit: TargetSpec = {
  description: "up to one enemy unit",
  countMin: 0,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId !== controllerId;
  },
};

/**
 * Data (cards-20260909): 3 Energy + 1 Power, domains ["Mind", "Chaos"],
 * Action timing (a printed Power symbol can be paid with either listed Domain:
 * 135.2.e.6.c).
 * Printed: "[Action] Choose a battlefield where you have units. You may move
 * up to one enemy unit to that battlefield. Then give enemy units there
 * -2 [M] this turn."
 *
 * Implementation:
 *  - the Battlefield is a Location choice (`requiresBattlefieldChoice`,
 *    355.10.d), never a card target;
 *  - the enemy Unit is an optional target (countMin 0) and is moved with the
 *    effect-Move primitive (355.4; not a Standard Move 144);
 *  - after the move, EVERY enemy Unit currently at the chosen Battlefield gets
 *    one `untilEndOfTurn` -2 Might modifier (143.2.c), removed by the Ending
 *    Phase cleanup (317.2.c). The affected set is read after the move, so the
 *    moved Unit is included and Units at the other Battlefield are not.
 *
 * `battlefieldChoiceSpec.isValid` is the shared card-side restriction used by
 * legal-action enumeration, action validation, and this resolution guard.
 */
export const Moonfall: CardDefinition & {
  battlefieldChoiceSpec: {
    isValid: (state: GameState, battlefieldIndex: number, controllerId: PlayerId) => boolean;
  };
} = {
  entityId: MOONFALL_ENTITY_ID,
  name: "Moonfall",
  cardType: "Spell",
  timing: ["action"],
  cost: {
    energy: 3,
    powerAmount: 1,
    powerDomain: "Mind",
    powerDomains: ["Mind", "Chaos"],
  },
  targets: [upToOneEnemyUnit],
  resolvesIndependentInstructionsOnMistarget: true,
  requiresBattlefieldChoice: true,
  battlefieldChoiceSpec: {
    isValid: hasFriendlyUnitAtBattlefield,
  },
  requires: [
    "targeting",
    "battlefield-choice",
    "forced-move",
    "temporary-modifier",
    "turn-expiration",
    "sequential-instructions",
    "showdown-timing",
    "power-payment",
  ],
  supportNotes: [],
  ruleBasis:
    "unl-198-219; '[Action] Choose a battlefield where you have units. You may " +
    "move up to one enemy unit to that battlefield. Then give enemy units there " +
    "-2 [M] this turn.' — rules 159.2.a, 135.2.e.6.c (either listed Domain pays " +
    "the Power), 355.10.d (Battlefield Location choice), 355.4/355.4.a (effect " +
    "Move, destination not the current Location), 158.1 (ordered " +
    "instructions), 143.2.c (temporary Might modifier), 317.2.c ('this turn' " +
    "expires in the Ending Phase), 055.",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const chosen = item.battlefieldChoice;
    if (!isBattlefieldIndex(ctx.state, chosen)) {
      ctx.log(
        `Moonfall: no valid battlefield choice (${String(chosen)}) — instruction ignored (355.10.d)`,
      );
      return;
    }
    const battlefield = state.battlefields[chosen];
    if (battlefield === undefined) {
      ctx.log(
        `Moonfall: no Battlefield ${chosen} — instruction ignored (355.10.d)`,
      );
      return;
    }
    const controllerHasUnits = hasFriendlyUnitAtBattlefield(state, chosen, item.controllerId);
    if (!controllerHasUnits) {
      ctx.log(
        `Moonfall: no friendly unit at battlefield ${chosen} — "where you have units" not met (355.10.d)`,
      );
      return;
    }

    // 158.1: move first, then debuff the enemy Units that are there.
    const targetId = item.targetInstanceIds[0];
    if (targetId !== undefined) {
      const enemy = boardUnit(state, targetId);
      if (enemy === undefined || enemy.controllerId === item.controllerId) {
        ctx.log("Moonfall: move target mistargeted — move ignored (359.3.e.5)");
      } else {
        const alreadyThere =
          enemy.zone === "battlefield" && enemy.battlefieldIndex === chosen;
        if (alreadyThere) {
          ctx.log(
            `Moonfall: ${targetId} is already at battlefield ${chosen} — move is a no-op (355.4.a)`,
          );
        } else {
          // 355.12: choosing the target does not commit the caster to the move.
          withResolutionOption(state, item, item.controllerId, ["Move", "Decline"], option => {
            if (option === "Move") {
              moveUnitByEffect(state, targetId, chosen, "effectMove", item.controllerId);
              if (enemy.zone === "battlefield" && enemy.battlefieldIndex === chosen) {
                ctx.log(`Moonfall: moved ${targetId} to battlefield ${chosen} (355.4)`);
              }
            }
          });
          if (state.pendingSequentialChoice?.chainItemId === item.chainItemId) return;
        }
      }
    }

    const enemies = unitsAt(state, chosen).filter(
      (unit) => unit.controllerId !== item.controllerId,
    );
    if (enemies.length === 0) {
      ctx.log(
        `Moonfall: no enemy units at battlefield ${chosen} — Might penalty does nothing (055)`,
      );
      return;
    }
    for (const enemy of enemies) {
      modifyMight(
        state,
        enemy.instanceId,
        -MOONFALL_MIGHT_PENALTY,
        "untilEndOfTurn",
        item.entityId,
        item.instanceId ?? item.entityId,
      );
    }
    ctx.log(
      `Moonfall: gave ${enemies.length} enemy unit(s) at battlefield ${chosen} ` +
        `-${MOONFALL_MIGHT_PENALTY} Might this turn (143.2.c/317.2.c)`,
    );
  },
};

// ─── 3. Strike Down ─────────────────────────────────────────

/** Strike Down — sfd-107-221 (Spiritforged #107, Uncommon, Body). Spell. */
export const STRIKE_DOWN_ENTITY_ID = "Strike Down::Spell";

/** "an equipped friendly unit" — a friendly Board Unit with attached Equipment. */
const equippedFriendlyUnit: TargetSpec = {
  description: "an equipped friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return (
      unit !== undefined &&
      unit.controllerId === controllerId &&
      attachedGearOf(state, unit).some(isEquipmentGear)
    );
  },
};

/** "an enemy unit" — any enemy Board Unit. */
const enemyBoardUnit: TargetSpec = {
  description: "an enemy unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId !== controllerId;
  },
};

/**
 * Data (cards-20260909): 3 Energy + 1 Body Power, no timing keyword (default
 * timing).
 * Printed: "Choose an equipped friendly unit. It deals damage equal to its
 * Might to an enemy unit. Then detach an Equipment from it."
 *
 * The damage amount is `effects.ts::effectiveMight` at resolution — the single
 * authoritative computation (143.2.c). That read includes attached-Gear Might
 * (435.1.d), Assault while attacking (807.1.c), Shield while defending
 * (814.1.c) AND every permanent aura derived by
 * `permanent-modifier.ts::permanentMightBonus` (812.1/812.2), so this card is a
 * real consumer of the permanent-modifier table: a +2 aura changes its damage.
 * The damage source is the chosen Unit (418.6.b). The detach happens after the
 * damage (158.1) through gear.ts::detachCard (435.1/435.4). // RULE-DELETED-IN-1.5: 待语义复核
 *
 * P2-3 uses the existing resolution-option pause for the Equipment choice and
 * spellInstructions to resume after damage without repeating it.
 */
export const StrikeDown: CardDefinition = {
  entityId: STRIKE_DOWN_ENTITY_ID,
  name: "Strike Down",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 3, powerAmount: 1, powerDomain: "Body" },
  targets: [equippedFriendlyUnit, enemyBoardUnit],
  requires: [
    "targeting",
    "multi-target",
    "damage",
    "deal-action",
    "gear-attach",
    "default-timing",
    "power-payment",
  ],
  supportNotes: [],
  resolvesIndependentInstructionsOnMistarget: true,
  ruleBasis:
    "core-20261009: sfd-107-221; 'Choose an equipped friendly unit. It deals damage equal to " +
    "its Might to an enemy unit. Then detach an Equipment from it.' — rules " +
    "355.9 (targeting), 359.3.e.2/.5 (play-time and resolution legality), " +
    "158.1 (ordered instructions), 143.2.c / 418.6.b (current effective Might, " +
    "source is the Unit), 435.1.d (attached Gear Might), 812.1/812.2 " +
    "(permanent auras are part of that Might), 435.1/435.4 (detach).", // RULE-DELETED-IN-1.5: 待语义复核
  ...spellInstructions((ctx: ResolveContext) => {
    const { state, item } = ctx;
    const friendlyId = item.targetInstanceIds[0];
    const enemyId = item.targetInstanceIds[1];
    const friendly =
      friendlyId === undefined ? undefined : boardUnit(state, friendlyId);
    const enemy = enemyId === undefined ? undefined : boardUnit(state, enemyId);
    if (
      friendly === undefined ||
      friendly.controllerId !== item.controllerId ||
      !attachedGearOf(state, friendly).some(isEquipmentGear)
    ) {
      ctx.log("Strike Down: friendly target mistargeted — instruction ignored (359.3.e.5)");
      return;
    }
    if (enemy === undefined || enemy.controllerId === item.controllerId) {
      ctx.log("Strike Down: enemy target mistargeted — instruction ignored (359.3.e.5)");
      return;
    }

    const amount = effectiveMight(state, friendly);
    dealDamage(state, {
      sourceObjectId: friendly.instanceId,
      sourceType: "unit",
      responsiblePlayerId: friendly.controllerId,
      targetUnitId: enemy.instanceId,
      baseAmount: amount,
      damageProperties: {},
      originatingEffectId: item.entityId,
    });
    ctx.log(
      `Strike Down: ${friendly.instanceId} deals ${amount} to ${enemy.instanceId} ` +
        `(effective Might, 143.2.c/418.6.b)`,
    );

  }, ({ state, item }) => {
    const friendly = boardUnit(state, item.targetInstanceIds[0]!);
    if (!friendly || friendly.hidden || friendly.controllerId !== item.controllerId) return;
    const equipment = attachedGearOf(state, friendly).filter(isEquipmentGear);
    if (!equipment.length) return;
    // 158.1 / 355.10: choice follows damage, and resuming it must not deal damage twice.
    if (equipment.length === 1) detachCard(state, equipment[0]!, item.entityId);
    else withResolutionOption(state, item, item.controllerId, equipment.map(card => card.instanceId), id => {
      const chosen = attachedGearOf(state, friendly).find(card => card.instanceId === id && isEquipmentGear(card));
      if (chosen) detachCard(state, chosen, item.entityId);
    });
  }),
};

// ─── Registration entry ─────────────────────────────────────

/** Every entity id this module registers, in registration order. */
export const R83CCSCOPEB_ENTITY_IDS: readonly string[] = Object.freeze([
  OVERT_OPERATION_ENTITY_ID,
  MOONFALL_ENTITY_ID,
  STRIKE_DOWN_ENTITY_ID,
]);

/** The definitions registered by `registerR83ccscopeb()`. */
export const R83CCSCOPEB_CARDS: readonly CardDefinition[] = Object.freeze([
  OvertOperation,
  Moonfall,
  StrikeDown,
]);

/**
 * Register the Round 83 non-Unit/Gear group-Buff / Might-consumer batch.
 *
 * Idempotent: an already-registered definition is left untouched. The module
 * stays side-effect free on import; the integrator wires this call.
 */
export function registerR83ccscopeb(): void {
  for (const definition of R83CCSCOPEB_CARDS) {
    if (!hasCardDefinition(definition.entityId)) registerCard(definition);
  }
}
