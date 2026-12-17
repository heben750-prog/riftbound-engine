/**
 * Completion Pass lane R2 — batch card registration (real implementations only).
 *
 * PURE module: importing it registers nothing. `cards-real.ts` calls
 * `registerCompletionR2All()` once, next to the other global batch calls.
 *
 * Transitional batch: these cards are registered directly on the existing
 * primitives. A later card factory will move them to spec form.
 *
 * sourceVersion 20260909):
 *   Shadows Call   unl-165-219  Spell 2 Order
 *   Steel Paws     ven-043-166  Unit 1 Calm / 0 Might   "[Deflect] [Empower] 7"
 *
 * (lock core-20261009): 816.1.b (Temporary), 143.2.c (temporary Might on board),
 * 827.1 / 827.2 / 443.1 (Empower and Empowered status), 828.1.b (dependent clause),
 * 809.1 (Deflect printed keyword), 359.3.e.5 (target gone before resolution).
 *
 * Not registered in this batch (no primitive in this lane):
 *   - Grim Resolve (XP on combat win), Dragon Form (base Might set),
 *     Concentrate (Level cost reduction), Lord Broadmane (played-to-battlefield
 *     "here" group grant), Taric Protector (the aura would include itself).
 */
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { CardInstance, GameState } from "./types.js";
import { drawCards, findUnit, modifyMight } from "./effects.js";
import { empowerCostAbility } from "./cards-empower-cost.js";
import { empowerSource } from "./empower.js";
import { findBoardCard } from "./gear.js";
import { hasTemporary } from "./temporary.js";
import type { ActivatedAbilityContext } from "./activated.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { R2B_COMPLETION_DEFINITIONS } from "./cards-completion-r2b.js";
import { appliedByActivated } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared board lookups ───────────────────────────────────

/** A Unit physically on the Board (Base or Battlefield; 355.9.a.1). */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (!unit || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

// ─── 1. Shadows Call (unl-165-219) ─────────────────────────

export const SHADOWS_CALL_ENTITY_ID = "Shadows Call::Spell";
/** Printed "Draw 2." */
export const SHADOWS_CALL_DRAW_COUNT = 2;

/** "a friendly unit without [Temporary]" — a Board Unit you control with no [Temporary]. */
const friendlyUnitWithoutTemporary: TargetSpec = {
  description: "a friendly unit without [Temporary]",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return (
      unit !== undefined &&
      unit.controllerId === controllerId &&
      !hasTemporary(state, unit)
    );
  },
};

/**
 * Shadows Call — Spell, 2 Energy + no Power (Order).
 *   "Choose a friendly unit without [Temporary]. Give it [Temporary]. Draw 2.
 *    (Kill it at the start of its controller's Beginning Phase, before scoring.)"
 *
 * 159.2.a (Action-less Spell resolution), 355.9 (friendly unit target),
 * 816.1.b (the unit gains [Temporary] on the instance; turn.ts kills it in the
 * Beginning Step, before scoring). The draw is an independent instruction, so
 * it still happens if the chosen unit has left the Board (359.3.e.5).
 */
export const ShadowsCall: CardDefinition = {
  entityId: SHADOWS_CALL_ENTITY_ID,
  name: "Shadows Call",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Order" },
  targets: [friendlyUnitWithoutTemporary],
  requires: ["targeting", "temporary-keyword", "draw"],
  supportNotes: [],
  ruleBasis:
    "unl-165-219; 'Choose a friendly unit without [Temporary]. Give it " +
    "[Temporary]. Draw 2.' — 355.9 (friendly unit target), 816.1.b " +
    "(Temporary, killed at Beginning Phase before scoring), 359.3.e.5 " +
    "(target gone before resolution: that instruction is ignored).",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
    if (targetId === undefined || unit === undefined) {
      ctx.log("Shadows Call: target mistargeted — [Temporary] ignored (359.3.e.5)");
    } else {
      // 816.1.b: same instance field Last Stand / Momentary Companion use.
      unit.temporary = true;
      ctx.log(`Shadows Call: gave ${targetId} [Temporary] (816.1.b)`);
    }
    drawCards(ctx.state, ctx.item.controllerId, SHADOWS_CALL_DRAW_COUNT, ctx.rng);
    ctx.log(`Shadows Call: player ${ctx.item.controllerId} draws ${SHADOWS_CALL_DRAW_COUNT}`);
  },
};

// ─── 2. Steel Paws (ven-043-166) ───────────────────────────

export const STEEL_PAWS_ENTITY_ID = "Steel Paws::Unit";
export const STEEL_PAWS_EMPOWER_ENERGY = 7;
export const STEEL_PAWS_EMPOWERED_MIGHT = 7;

/**
 * Steel Paws — Unit, 1 Energy + no Power (Calm), Might 0.
 *   "[Deflect] [Empower] 7 (7 Energy: Empower me. Use only if not Empowered.)"
 *   "[Empowered][>] I have +7 Might."
 *
 * [Deflect] is the printed keyword (809.1, read from CardInstance.keywords).
 * The Empower activation and the Might clause reuse the same helpers as
 * Kinkou Lifeblade / Brutal Hunter (827.1 / 827.2 / 443.1, 828.1.b, 143.2.c):
 * the +7 Might is a one-time whileOnBoard modifier pushed only when this
 * activation actually Empowers the source (442.1.b / 442.1.c).
 */
export const SteelPaws: CardDefinition = {
  entityId: STEEL_PAWS_ENTITY_ID,
  name: "Steel Paws",
  cardType: "Unit",
  cost: { energy: 1, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["deflect", "empower", "empowered"],
  supportNotes: [],
  ruleBasis:
    "ven-043-166; '[Deflect] [Empower] 7 ... [Empowered][>] I have +7 Might.' — " +
    "809.1 (Deflect), 827.1 / 827.1.b / 827.1.c.1 (Empower), 827.2 / 443.1 " +
    "(Empowered status), 828.1.b (dependent clause), 143.2.c (+7 while on board).",
  resolve: () => {},
};

function steelPawsEmpowerAbility() {
  const base = empowerCostAbility({ energy: STEEL_PAWS_EMPOWER_ENERGY });
  return {
    ...base,
    effectText: `Empower this. Play only if not Empowered. [Empowered][>] +${STEEL_PAWS_EMPOWERED_MIGHT} Might.`,
    resolve: (ctx: ActivatedAbilityContext) => {
      const live = findBoardCard(ctx.state, ctx.instanceId);
      if (live === undefined) {
        ctx.log(`Steel Paws: source ${ctx.instanceId} left the board — no effect (443.2)`);
        return;
      }
      // 442.1.b / 442.1.c: an already-Empowered source never re-applies the clause.
      if (!empowerSource(ctx.state, ctx.instanceId, appliedByActivated(ctx))) {
        ctx.log(`Steel Paws: ${ctx.instanceId} was already Empowered — nothing happens (442.1.c)`);
        return;
      }
      modifyMight(
        ctx.state,
        ctx.instanceId,
        STEEL_PAWS_EMPOWERED_MIGHT,
        "whileOnBoard",
        STEEL_PAWS_ENTITY_ID,
        ctx.instanceId,
      );
      ctx.log(
        `Steel Paws: ${ctx.instanceId} becomes Empowered — +${STEEL_PAWS_EMPOWERED_MIGHT} Might while on the board (143.2.c)`,
      );
    },
  };
}

// ─── Registration ──────────────────────────────────────────

export const R2_COMPLETION_DEFINITIONS: readonly CardDefinition[] = Object.freeze([
  ShadowsCall,
  SteelPaws,
  ...R2B_COMPLETION_DEFINITIONS,
]);

/** Idempotent global registration of every lane R2 definition. */
export function registerCompletionR2All(): void {
  for (const def of R2_COMPLETION_DEFINITIONS) {
    if (hasCardDefinition(def.entityId)) continue;
    registerCard(def);
  }
  if (activatedAbilitiesOf(STEEL_PAWS_ENTITY_ID).length === 0) {
    registerActivatedAbilities(STEEL_PAWS_ENTITY_ID, [steelPawsEmpowerAbility()]);
  }
}
