/**
 * Lotus L4 — Double and Prevent/Double order for COMBAT damage (465 / 467.2.c).
 *
 * Rules applied:
 *  - 467.2.c.5: the damage assignment already counts Double modifiers. Lethal damage is judged
 *    on the doubled (effective) amount, so the RAW assigned amount is the only value that is
 *    doubled: it is written once and dealt once, never doubled a second time at deal time.
 *  - Prevent + Double on one Unit: the controller of the damaged Unit orders the two effects
 *    before assignment (the same chooser as the L3 non-combat order). The minimum raw lethal
 *    depends on that order, so the choice is made first and the allocation follows it.
 *  - Without a Prevent pool on a doubled Unit, and without any Double, every number is the
 *    pre-L4 number (see `combatLethalRaw`), so a game with no modifiers is unchanged.
 *
 * Notation: T = effective threshold (142.4, incl. the Elder override), F = 2^n for n Doubles,
 * P = live prevention pool on the Unit (persistent records only; combat has no inline ones).
 */
import type { DamageOrderChoice, GameState } from "./types.js";
import { damageModifiersForTarget } from "./damage-modifiers.js";
import { activePreventions, consumeDamagePreventions, type ConsumedPreventionApplication } from "./prevent-damage.js";

/** Number of Double modifiers recorded against `unitId` (the L2 exponent n). */
export function combatDoubleCount(state: GameState, unitId: string): number {
  return damageModifiersForTarget(state, unitId).length;
}

/**
 * The live prevention pool that would absorb combat damage to a Unit that ALSO has a Double,
 * or `undefined` when the Unit has no Double or no pool (no Prevent+Double: no order needed).
 * An unlimited Prevent has no finite threshold for the order to act on: it returns `Infinity`,
 * and the allocator (tank.ts, which owns the UnsupportedRule import) fails closed on it.
 */
export function mixedCombatPrevention(state: GameState, unitId: string): number | undefined {
  if (combatDoubleCount(state, unitId) === 0) return undefined;
  let pool = 0;
  for (const record of activePreventions(state.preventions ?? [], unitId, state.turnCount)) {
    pool += record.unlimited === true ? Infinity : record.amount;
  }
  return pool > 0 ? pool : undefined;
}

/**
 * Minimum RAW assigned damage that is lethal for a Unit (467.2.c.3).
 *  - no mixed order: ceil(T / F), at least 1 while T > 0 (142.4.b non-zero rule);
 *  - doubleFirst:    the Double lands before Prevent absorbs: F·A − P ≥ T  →  A ≥ ceil((T+P)/F);
 *  - preventFirst:   Prevent absorbs first, Double follows: F·(A − P) ≥ T  →  A ≥ P + ceil(T/F).
 * With F = 1 and no mixed order this is exactly T, the pre-L4 allocation.
 */
export function combatLethalRaw(
  threshold: number,
  doubles: number,
  mixed?: { prevention: number; order: DamageOrderChoice },
): number {
  if (threshold <= 0) return 0;
  const factor = 2 ** doubles;
  if (mixed === undefined) return Math.max(1, Math.ceil(threshold / factor));
  if (mixed.order === "doubleFirst") return Math.ceil((threshold + mixed.prevention) / factor);
  return mixed.prevention + Math.ceil(threshold / factor);
}

/**
 * Apply Prevent and Double to one RAW assigned amount and return the consumed application.
 * `finalAmount` is the damage actually dealt. The assigned value is doubled here, once.
 * `order` is only read when the Unit has a mixed Prevent+Double (see `mixedCombatPrevention`).
 */
export function applyCombatDoubles(
  state: GameState,
  unitId: string,
  assigned: number,
  order?: DamageOrderChoice,
): ConsumedPreventionApplication {
  const factor = 2 ** combatDoubleCount(state, unitId);
  if (factor === 1) return consumeDamagePreventions(state, unitId, assigned, state.turnCount);
  if (order === "doubleFirst") return consumeDamagePreventions(state, unitId, assigned * factor, state.turnCount);
  // preventFirst, or a Double with no Prevent pool (the pool is then 0, so this is just ×F).
  const application = consumeDamagePreventions(state, unitId, assigned, state.turnCount);
  return { ...application, finalAmount: application.finalAmount * factor };
}
