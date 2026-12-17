/**
 * Mighty — shared condition (rule 5+ Might).
 *
 * Mighty is not a keyword that changes characteristics; it is a live
 * condition read from effective Might (base + modifiers + Equipment +
 * Assault while attacking + Level + Shield while defending). This helper is
 * therefore a pure read and never mutates the card.
 */
import type { CardInstance, GameState } from "./types.js";
import { effectiveMight, findUnit, type ContinuousKeywordGrant } from "./effects.js";
import { isUnitInstance } from "./unit-type.js";

export const MIGHTY_THRESHOLD = 5;

/** True iff the Board Unit currently has 5 or more effective Might. */
export function isMighty(state: GameState, unitOrInstanceId: CardInstance | string): boolean {
  const unit = typeof unitOrInstanceId === "string"
    ? findUnit(state, unitOrInstanceId)
    : unitOrInstanceId;
  if (!unit || !isUnitInstance(unit)) return false;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return false;
  return effectiveMight(state, unit) >= MIGHTY_THRESHOLD;
}

/** The current effective Might, or 0 for a non-Board / non-Unit object. */
export function mightyValue(state: GameState, unitOrInstanceId: CardInstance | string): number {
  const unit = typeof unitOrInstanceId === "string"
    ? findUnit(state, unitOrInstanceId)
    : unitOrInstanceId;
  if (!unit || !isUnitInstance(unit)) return 0;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return 0;
  return effectiveMight(state, unit);
}

/**
 * Build the production consumer for a printed "While I'm [Mighty], I have
 * [Keyword]…" static ability.
 *
 * The returned grant is re-evaluated on every keyword read
 * (`effects.ts::hasKeyword`), so the keyword appears/disappears exactly when
 * `isMighty` flips — no activation flag is stored and no cleanup pass is
 * needed. Card modules register it once at load:
 *
 * ```ts
 * registerContinuousKeywordGrant(
 *   mightyKeywordGrant("Fiora Victorious::Unit", ["Deflect", "Ganking", "Shield"]),
 * );
 * ```
 *
 * Scope: the Ganking/Tank keyword readers honour this. Deflect/Shield value
 * readers (deflect.ts::deflectValueWithAuras / shield.ts::shieldValue) also
 * sum the grant through effects.ts::grantedKeywordInstances since Round 32 B.
 * A grant never feeds its own condition (continuousGrantActive guard), so the
 * Mighty → Shield → Might cycle resolves to the least fixpoint.
 */
export function mightyKeywordGrant(
  entityId: string,
  keywords: readonly string[],
): ContinuousKeywordGrant {
  return {
    entityId,
    keywords: [...keywords],
    condition: (state, unit) => isMighty(state, unit),
  };
}
