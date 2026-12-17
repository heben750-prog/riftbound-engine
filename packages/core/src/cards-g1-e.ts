/**
 * G1 batch — E group (Spells / Gear). Registered by `registerG1E()`, which is
 * idempotent (`hasCardDefinition` guard). `cards-real.ts` is NOT edited here;
 * the G1 integrator wires this module in.
 *
 * REGISTERED
 *   Concentrate        unl-091-219  Spell 5 Body   "Draw 2. [Level 6][>] This costs [2]
 *                                                   less. [Level 11][>] This costs [4] less instead."
 *                                                   — costReductionIf kind "xp-level-tiers"
 *                                                   (carddefs.ts / cost-modification.ts), 824.1.c.
 *   Dragon Form        ven-116-166  Spell 3 Order  "Choose a unit. Its base Might becomes 5 this turn.
 *                                                   [Flow] [3] (You may play this from your trash for its
 *                                                   Flow cost. Then banish it.)" — Layer 2 base Might
 *                                                   assignment (479.2.a, assignBaseMight, P2.1 / ADJ-7);
 *                                                   Flow via flow.ts registry, 829.1.
 *
 *   Square Up, Skyward Strike, Acceleration Gate, Imperial Decree,
 *   Blade of the Ruined King, Last Rites.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { assignBaseMight, drawCards, findUnit } from "./effects.js";
import { hasFlowCost, registerFlowCost } from "./flow.js";
import type { CardInstance, GameState } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Concentrate (unl-091-219) ──────────────────────────────

export const CONCENTRATE_ENTITY_ID = "Concentrate::Spell";
/** Printed "Draw 2." */
export const CONCENTRATE_DRAW_COUNT = 2;

export const Concentrate: CardDefinition = {
  entityId: CONCENTRATE_ENTITY_ID,
  name: "Concentrate",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 5, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["draw", "level", "cost-modification"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-091-219; 'Draw 2. [Level 6][>] This costs [2] less. [Level 11][>] This costs [4] less instead.' — " +
    "824.1.b.1 / 824.1.c (Level gate, inclusive, live XP read), 824.1 ('instead': only the highest met tier applies), " +
    "356.4.c.1 (Energy-only reduction), 131.2.a (clamp at zero), 122 / 431 (draw).",
  resolve: (ctx: ResolveContext) => {
    drawCards(ctx.state, ctx.item.controllerId, CONCENTRATE_DRAW_COUNT, ctx.rng);
    ctx.log(`Concentrate: player ${ctx.item.controllerId} draws ${CONCENTRATE_DRAW_COUNT}`);
  },
};

// Level cost discount is attached to the definition below (costReductionIf) so the
// spell play paths (validation, enumeration, payment) all read the same tier table.
Object.assign(Concentrate, {
  costReductionIf: {
    kind: "xp-level-tiers",
    tiers: [
      { atLeast: 6, energy: 2 },
      { atLeast: 11, energy: 4 },
    ],
  },
});

// ─── Dragon Form (ogn, Order Spell) ─────────────────────────

export const DRAGON_FORM_ENTITY_ID = "Dragon Form::Spell";
/** Printed "Its base Might becomes 5 this turn." */
export const DRAGON_FORM_BASE_MIGHT = 5;
/** Printed "[Flow] [3]". */
export const DRAGON_FORM_FLOW_COST = Object.freeze({ energy: 3, powerAmount: 0, powerDomain: "Order" });

/** Board Unit (base or battlefield, 355.9.a.1) — "Choose a unit." */
function isBoardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (!unit || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

export const DragonForm: CardDefinition = {
  entityId: DRAGON_FORM_ENTITY_ID,
  name: "Dragon Form",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 3, powerAmount: 0, powerDomain: "Order" },
  targets: [
    {
      description: "a unit",
      countMin: 1,
      countMax: 1,
      isValid: (state, instanceId) => isBoardUnit(state, instanceId) !== undefined,
    },
  ],
  requires: ["targeting", "temporary-modifier", "turn-expiration", "flow"],
  // Layer 2 Base Might assignment (479.2.a, ADJ-7): "its base Might becomes 5 this turn".
  // The value is ABSOLUTE and replaces the Layer 1 base; Layer 4 modifiers still stack on it.
  // Re-casting replaces this source's own record (idempotent), so nothing accumulates.
  supportNotes: [],
  ruleBasis:
    "core-20261009: ven-116-166 Dragon Form; 'Choose a unit. Its base Might becomes 5 this turn. [Flow] [3]' — " +
    "479.2.a (Layer 2 base Might assignment, absolute value), 479.2.b (Layer 2 applies after Layer 1), " +
    "482.3 (latest assignment wins; no stacking), 143.2.a.1 (base Might is the Might before modifiers), " +
    "143.2.c (effective Might floored at 0), 317.2.c ('this turn' expiry), 355.9 (unit target), " +
    "829.1 (Flow: play from trash for Flow cost, then banish).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : isBoardUnit(state, targetId);
    if (targetId === undefined || unit === undefined || unit.might === null) {
      ctx.log("Dragon Form: target mistargeted — base Might instruction ignored (359.3.e.5)");
      return;
    }
    assignBaseMight(state, targetId, DRAGON_FORM_BASE_MIGHT, "untilEndOfTurn", DRAGON_FORM_ENTITY_ID, item.instanceId);
    ctx.log(`Dragon Form: ${targetId} base Might becomes ${DRAGON_FORM_BASE_MIGHT} this turn`);
  },
};

// ─── Registration ───────────────────────────────────────────

export function registerG1E(): void {
  if (!hasCardDefinition(Concentrate.entityId)) registerCard(Concentrate);
  if (!hasCardDefinition(DragonForm.entityId)) registerCard(DragonForm);
  if (!hasFlowCost(DRAGON_FORM_ENTITY_ID)) registerFlowCost(DRAGON_FORM_ENTITY_ID, DRAGON_FORM_FLOW_COST);
}
