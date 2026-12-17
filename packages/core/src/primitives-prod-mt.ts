/**
 * P1 — multi-target / split-damage family (prod-mt batch). New primitives live here so
 * the shared target and split files stay untouched.
 *
 * PRIMITIVE 1 — same-battlefield Unit group (`sameBattlefieldUnits`).
 *
 *   Scorched Earth (rad-006-167):  "Deal 5 damage split among units at a single battlefield."
 *   Switcheroo (sfd-145-221):      "Swap the Might of two units at the same battlefield this turn."
 *
 * Why a new seam: `TargetSpec.isValid` sees one candidate, and `isValidInGroupContext` can only
 * compare against the chosen set. Nothing in the existing spec vocabulary says "every chosen Unit
 * is at the battlefield the first chosen Unit is at". That constraint is the printed one in both
 * cards, and it must hold at target choice (355.9), not be repaired afterwards.
 *
 * Legal candidate = a face-up Unit on a Battlefield (zone "battlefield", 355.9.a). A Unit at a
 * Base is not "at a battlefield", so it is never a candidate. Either player's Unit qualifies: both
 * cards name no controller. The count bounds (`countMin` / `countMax`) are the card's own limits.
 *
 * Reuse: the split pause for Scorched Earth is the existing `split-damage.ts` (355.14); nothing
 * here duplicates it. Switcheroo's Might swap is a card-level resolve over the existing
 * `modifyMight` / `effectiveMight` (one consumer, so it is deliberately NOT a primitive).
 */
import { isUnitInstance } from "./unit-type.js";
import type { TargetSpec } from "./carddefs.js";
import { findUnit } from "./effects.js";
import type { CardInstance, GameState } from "./types.js";

/** The Battlefield index a candidate Unit stands on, or undefined when it is not a battlefield Unit. */
export function battlefieldUnitOf(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit) || unit.hidden) return undefined;
  if (unit.zone !== "battlefield" || unit.battlefieldIndex === undefined) return undefined;
  return state.battlefields[unit.battlefieldIndex] === undefined ? undefined : unit;
}

/**
 * A target group of Units that must all share one Battlefield (355.9). The first chosen Unit
 * fixes the Battlefield; every later candidate must stand on that same Battlefield.
 *
 * The constraint lives in `isValid`, not `isValidInGroupContext`: `isValid` receives the chosen
 * prefix on every path (enumeration and the single-group validator in actions.ts), while the
 * single-group validator never calls `isValidInGroupContext`. Both consumers are single-group.
 */
export function sameBattlefieldUnits(opts: { description: string; countMin: number; countMax: number }): TargetSpec {
  return {
    description: opts.description,
    countMin: opts.countMin,
    countMax: opts.countMax,
    isValid: (state, instanceId, chosen) => {
      const candidate = battlefieldUnitOf(state, instanceId);
      if (candidate === undefined) return false;
      const first = chosen[0];
      if (first === undefined) return true;
      const anchor = battlefieldUnitOf(state, first);
      return anchor !== undefined && anchor.battlefieldIndex === candidate.battlefieldIndex;
    },
  };
}
