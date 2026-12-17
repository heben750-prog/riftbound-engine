/**
 * Bonus Damage — rules 712–715 (with 417.6.b.2.a / 417.6.b.4 for the source
 * and 437.1.a.1 for Prevent).
 *
 * Bonus Damage is an intrinsic property of a Deal action (713). It is granted
 * by game objects and the engine asks every registered grant, once per Deal
 * action, how much it adds:
 *  - 714: all instances applied to one Deal action are SUMMED and applied once.
 *    Each grant returns the sum over its own instances; `bonusDamageFor` sums
 *    the grants.
 *  - 714.1 / 714.2: only a positive value is applied. A grant contributing 0
 *    or a negative value is ignored, so the total is never negative.
 *  - 715.1 / 715.2: a Deal action is evaluated per target by `dealDamage`, so
 *    each target of a multi-target Deal receives its own Bonus Damage.
 *  - 715.3: for a Split, the Bonus Damage is added to the TOTAL that will be
 *    split (once), not to each share. `splitTotalWithBonus` is that addition.
 *  - 715.4: no Bonus Damage applies when no damage is dealt (baseAmount 0);
 *    `dealDamage` checks this before asking for the bonus.
 *  - 437.1.a.1 / 715.4.a: Prevent includes the Bonus Damage in the total it
 *    reduces, so `dealDamage` adds the bonus before the prevention pass.
 *
 * Determinism: grants are kept in a Map and iterated in registration order.
 * A grant must be a pure function of (state, action); it must not draw RNG.
 */
import type { GameState } from "./types.js";
import type { DealAction } from "./effects.js";
import { currentEffect } from "./effect-choices.js";
import { nextPlayEffects } from "./next-play-entitlement.js";

/** The fields of a Deal action that a Bonus Damage grant may inspect. */
export type BonusDamageAction = Pick<
  DealAction,
  | "sourceObjectId"
  | "sourceType"
  | "responsiblePlayerId"
  | "targetUnitId"
  | "baseAmount"
  | "originatingEffectId"
>;

/** A game-object source of Bonus Damage (713). */
export interface BonusDamageGrant {
  /** Stable registry key. Registering the same object again is a no-op. */
  readonly id: string;
  /** Rule and printed-text basis, for audit / trace. */
  readonly ruleBasis: string;
  /**
   * Total Bonus Damage this grant adds to one Deal action, summed over all of
   * its instances (714). Zero when the grant does not apply.
   */
  amountFor(state: GameState, action: BonusDamageAction): number;
}

const grants = new Map<string, BonusDamageGrant>();

/** Read-only snapshot for the execution-table fingerprint (execution-table-sources.ts). */
export function bonusDamageGrantTableEntries(): readonly (readonly [string, BonusDamageGrant])[] {
  return [...grants.entries()];
}

/**
 * Register a Bonus Damage grant. Idempotent for the same object; a different
 * object under an existing id is a registry error (no silent replacement).
 */
export function registerBonusDamageGrant(grant: BonusDamageGrant): void {
  const existing = grants.get(grant.id);
  if (existing === grant) return;
  if (existing !== undefined) {
    throw new Error(`registerBonusDamageGrant: duplicate grant id ${grant.id}`);
  }
  grants.set(grant.id, grant);
}

/**
 * The Bonus Damage one Deal action receives (714 / 714.2). Only positive
 * contributions are summed; the result is a non-negative integer.
 */
export function bonusDamageFor(state: GameState, action: BonusDamageAction): number {
  const occurrenceBonus = action.sourceType === "spell" ? currentEffect(state)?.spellBonusDamage ?? 0 : 0;
  return occurrenceBonus + continuousBonusDamage(state, action);
}

export function spellSplitLimitAtPlay(state: GameState, action: BonusDamageAction): number {
  return action.baseAmount + continuousBonusDamage(state, action) + nextPlayEffects(state, action.responsiblePlayerId, "Spell")
    .reduce((total, effect) => total + (effect.bonusDamage ?? 0), 0);
}

function continuousBonusDamage(state: GameState, action: BonusDamageAction): number {
  let total = 0;
  for (const grant of grants.values()) {
    const amount = grant.amountFor(state, action);
    // 714.1 / 714.2: a non-positive contribution is not applied.
    if (Number.isInteger(amount) && amount > 0) total += amount;
  }
  return total;
}

/**
 * 715.3: the amount that will be Split, including Bonus Damage. The bonus is
 * added once to the total, before it is distributed among the targets.
 * `action.baseAmount` is ignored; `totalAmount` is the Split total before bonus.
 * 715.4: nothing is added when no damage is dealt.
 */
export function splitTotalWithBonus(
  state: GameState,
  action: BonusDamageAction,
  totalAmount: number,
): number {
  if (totalAmount <= 0) return totalAmount;
  return totalAmount + bonusDamageFor(state, { ...action, baseAmount: totalAmount });
}

/** Test/inspection helper: whether a grant id is registered. */
export function hasBonusDamageGrant(id: string): boolean {
  return grants.has(id);
}
