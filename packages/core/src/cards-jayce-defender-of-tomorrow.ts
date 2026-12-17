/**
 * JAYCE-R2 — Jayce, Defender of Tomorrow (Legend, ven-149-166).
 *
 * Printed text (cards-20261031.json, ven-149-166, verbatim):
 *   "[Empower] :rb_energy_2::rb_rune_rainbow::rb_rune_rainbow: (:rb_energy_2::rb_rune_rainbow::rb_rune_rainbow:: Empower me. Use only if not Empowered.):rb_energy_1:, :rb_exhaust:: Ready a gear.[Empowered][>] :rb_energy_1:, :rb_exhaust:: Ready 2 gear."
 *
 * Ability index (printed order, registerActivatedAbilities):
 *   0  [Empower] [2][rainbow][rainbow]  — Empower Cost (827.1.c.1), via cards-empower-cost.ts.
 *   1  [1], [Exhaust]: Ready a gear.      — unconditional; one gear, any controller, on the Board.
 *   2  [Empowered][>] [1], [Exhaust]: Ready 2 gear. — exactly two gear (355.13 countMin = countMax = 2).
 *
 * Rule basis (core-20261009):
 *   827.1 / 827.1.c.1 / 827.2 — Empower Cost; the Legend source is Empowered from its Legend Zone (827.2).
 *   416.1 / 416.1.b / 416.1.c — Ready a Gear (readyGear primitive, effects.ts).
 *   355.9 / 355.13 / 403.2 / 403.3 — gear target groups; countMin/countMax (activated.ts).
 *   377.2.b / 824 — the [Empowered] clause is a use condition on activation (extraUseCondition),
 *   read live from the source every time (443.2 / 828.1.b: the clause exists only while Empowered).
 *
 * Empowered gate reuse: the existing `ActivatedAbilitySpec.extraUseCondition` hook (the same
 * live use-condition read by enumeration, validation, the Chain path and the 431.3 window —
 * activated.ts::activationUseConditionError). No new field is added.
 *
 * Legend source: `isEmpowered` (empower.ts) reads board objects only, so a Legend in the Legend
 * Zone is read through `findEmpowerSource` (827.2 / 174.2.b).
 */
import { isFaceUpGear } from "./unit-type.js";
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { ActivatedAbilitySpec } from "./activated.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { readyGear } from "./effects.js";
import { empowerCostAbility } from "./cards-empower-cost.js";
import { findEmpowerSource } from "./empower.js";
import { findBoardCard } from "./gear.js";
import type { GameState } from "./types.js";

export const JAYCE_DEFENDER_OF_TOMORROW_ENTITY_ID = "Jayce Defender of Tomorrow::Legend";

/** `[Empower] [2][rainbow][rainbow]` — 2 Energy + 2 rainbow Power (827.1.c.2). */
export const JAYCE_EMPOWER_ENERGY = 2;
export const JAYCE_EMPOWER_POWER = 2;

/** "Ready a gear." / "Ready 2 gear." — the printed gear counts (355.13). */
export const JAYCE_READY_GEAR_COUNT = 1;
export const JAYCE_EMPOWERED_READY_GEAR_COUNT = 2;

/** The Legend's Empowered status: a Legend in the Legend Zone is read via findEmpowerSource (827.2). */
export function jayceSourceEmpowered(state: GameState, instanceId: string): boolean {
  return findEmpowerSource(state, instanceId)?.empowered === true;
}

export const JayceDefenderOfTomorrow: CardDefinition = {
  entityId: JAYCE_DEFENDER_OF_TOMORROW_ENTITY_ID,
  name: "Jayce - Defender of Tomorrow",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["empower", "empowered", "activated-ability", "exhaust", "ready-gear"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ven-149-166; '[Empower] [2][rainbow][rainbow] (Empower me. Use only if not Empowered.): " +
    "[1], [Exhaust]: Ready a gear.' '[Empowered][>] [1], [Exhaust]: Ready 2 gear.' — 827.1 / 827.1.c.1 / 827.2 " +
    "(Empower Cost; Legend source, 827.2), 174.2.b (Legend Zone source), 416.1 / 416.1.b (ready a Gear), " +
    "355.9 / 355.13 / 403.2 / 403.3 (gear target group, count 1 or exactly 2), 377.2.b (Empowered clause is a " +
    "use condition read live), 443.2 / 828.1.b (clause held only while Empowered).",
  resolve: () => {},
};

/**
 * Ready each still-legal target (403.2: a target that left the Board is no longer legal and
 * is skipped; `readyGear` itself is idempotent on a Ready Gear, 416.1.b / 415.1.c).
 */
function readyChosenGear(ctx: { state: GameState; targetInstanceIds?: string[]; log: (m: string) => void; instanceId: string }, label: string): void {
  const ids = ctx.targetInstanceIds ?? [];
  let readied = 0;
  for (const id of ids) {
    const gear = findBoardCard(ctx.state, id);
    if (!isFaceUpGear(gear)) {
      ctx.log(`${label}: target ${id} left the board — skipped (403.2)`);
      continue;
    }
    if (readyGear(ctx.state, id)) readied += 1;
  }
  ctx.log(`${label}: readied ${readied} of ${ids.length} chosen gear (416.1)`);
}

/** `[1], [Exhaust]: Ready a gear.` — unconditional. */
function jayceReadyGearAbility(): ActivatedAbilitySpec {
  return {
    costEnergy: 1,
    costExhaust: true,
    targets: [{ kind: "gear", scope: "any", location: "board", countMin: JAYCE_READY_GEAR_COUNT, countMax: JAYCE_READY_GEAR_COUNT }],
    effectText: ":rb_energy_1:, :rb_exhaust:: Ready a gear.",
    resolve: (ctx) => readyChosenGear(ctx, "Jayce, Defender of Tomorrow"),
  };
}

/** `[Empowered][>] [1], [Exhaust]: Ready 2 gear.` — gated on the live Empowered status (828.1.b). */
function jayceEmpoweredReadyGearAbility(): ActivatedAbilitySpec {
  return {
    costEnergy: 1,
    costExhaust: true,
    extraUseCondition: (state, _playerId, source) =>
      jayceSourceEmpowered(state, source.instanceId)
        ? null
        : `"${JAYCE_DEFENDER_OF_TOMORROW_ENTITY_ID}" [Empowered][>] ability may be used only while the Legend is Empowered (828.1.b / 443.2)`,
    targets: [{
      kind: "gear",
      scope: "any",
      location: "board",
      countMin: JAYCE_EMPOWERED_READY_GEAR_COUNT,
      countMax: JAYCE_EMPOWERED_READY_GEAR_COUNT,
    }],
    effectText: "[Empowered][>] :rb_energy_1:, :rb_exhaust:: Ready 2 gear.",
    resolve: (ctx) => readyChosenGear(ctx, "Jayce, Defender of Tomorrow (Empowered)"),
  };
}

let registered = false;

/** Register Jayce, Defender of Tomorrow with its three printed abilities. Idempotent. */
export function registerJayceDefenderOfTomorrow(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(JayceDefenderOfTomorrow.entityId)) registerCard(JayceDefenderOfTomorrow);
  if (activatedAbilitiesOf(JAYCE_DEFENDER_OF_TOMORROW_ENTITY_ID).length === 0) {
    registerActivatedAbilities(JAYCE_DEFENDER_OF_TOMORROW_ENTITY_ID, [
      {
        ...empowerCostAbility({
          energy: JAYCE_EMPOWER_ENERGY,
          power: { amount: JAYCE_EMPOWER_POWER, domain: "Universal" },
        }),
      },
      jayceReadyGearAbility(),
      jayceEmpoweredReadyGearAbility(),
    ]);
  }
}
