/**
 * Call to Glory — ogn-207-298 (Origins #207, Spell, Common, Order). [Reaction].
 *
 *   "[Reaction] (Play any time, even before spells and abilities resolve.)
 *    As you play this, you may spend a buff as an additional cost. If you do,
 *    ignore this spell's cost.
 *    Give a unit +3 [M] this turn."
 * Printed cost: 3 Energy + 0 Power (attributes.energy=3, power=null), Order.
 *
 * Rule evidence:
 *  - 159.2.b / 813.1.c: printed [Reaction] timing (`timing: ["reaction"]`).
 *  - 131.2 / 356.1: the optional spend is an additional cost paid BEFORE the
 *    spell is finalized on the Chain (actions.ts `openPlayAdditionalCost`
 *    pauses the play, answered by `chooseAdditionalCostTarget`).
 *  - 823.1.b: spending a buff removes that buff — the single `buffs.ts::spendBuff`
 *    primitive, shared with Sett Brawler's own "Spend my buff". Only a friendly
 *    Unit's buff can pay (`additional-cost.ts::spendBuffCandidates`).
 *  - 356.1 "ignoring its cost": when the spend is paid the whole printed base cost
 *    (Energy AND Power) is waived — `actions.ts::spellCostWaivedByAdditionalCost`.
 *    This is a waiver, not an Energy reduction.
 *  - 422.3: with no buffed friendly Unit the optional cost is not offered, so the
 *    spell is paid normally (3 Energy). // RULE-DELETED-IN-1.5: 待语义复核
 *  - 143.2.c / 317.2.c: "+3 [M] this turn" is a temporary Might modifier that
 *    expires at end of turn (`effects.ts::modifyMight`, "untilEndOfTurn").
 *  - 359.3.e.5: the target is re-checked at resolution; a unit that has left the
 *    Board takes no effect (the spell still resolves, the instruction does not).
 *
 * Boundary cases (see tests/call-to-glory.test.ts):
 *  - buff present, spend answered → Energy 0 and Power 0, +3 Might this turn;
 *  - buff present, spend declined → normal 3 Energy, +3 Might this turn;
 *  - no buff anywhere → the spend is not offered, normal 3 Energy;
 *  - buff present but no Energy → the spend is the only way to play it (the
 *    waiver is offered optimistically; a decline is refused with the printed cost
 *    still unpayable, 422.3);
 *  - illegal target (off-board or missing) → refused by validation; a target
 *    lost at resolution is a logged no-op (359.3.e.5).
 *
 * Not modelled (refused explicitly by validation/registration, never silently):
 *  - Deflect tax is paid separately even when the base cost is waived (809.1.c is
 *    a tax on targeting, not part of "this spell's cost").
 */
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { findUnit, modifyMight } from "./effects.js";
import type { CardInstance, GameState } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

export const CALL_TO_GLORY_ENTITY_ID = "Call to Glory::Spell";

/** Printed cost verified from the pinned snapshot: 3 Energy + 0 Power (Order). */
export const CALL_TO_GLORY_COST = Object.freeze({
  energy: 3,
  powerAmount: 0,
  powerDomain: "Order",
});

/** Printed "+3 [M] this turn" (143.2.c). */
export const CALL_TO_GLORY_MIGHT = 3;

/** "a unit" — either player's Board Unit (355.9). Mirrors the Heroic Charge target. */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (!unit || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

const aUnit: TargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

export const CallToGlory: CardDefinition = {
  entityId: CALL_TO_GLORY_ENTITY_ID,
  name: "Call to Glory",
  cardType: "Spell",
  timing: ["reaction"],
  cost: {
    ...CALL_TO_GLORY_COST,
    // 131.2 / 356.1 / 823.1.b — "you may spend a buff as an additional cost. If you
    // do, ignore this spell's cost." Optional: a declined spend pays the printed cost.
    additionalCost: { kind: "spend-buff", optional: true, ignoresBaseCost: true },
  },
  targets: [aUnit],
  requires: ["additional-cost", "targeting", "buff", "temporary-modifier", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "ogn-207-298; printed '[Reaction] As you play this, you may spend a buff as an " +
    "additional cost. If you do, ignore this spell's cost. Give a unit +3 [M] this turn.'; " +
    "159.2.b (Reaction timing); 131.2/356.1 (additional cost paid before finalization; " +
    "'ignoring its cost' waives the base cost); 823.1.b (spend a buff); 422.3 (an " +
    "unpayable optional cost is not offered); 143.2.c/317.2.c (temporary +3 Might); " +
    "359.3.e.5 (target re-checked at resolution); 124.1 (new Non-Board object)", // RULE-DELETED-IN-1.5: 待语义复核
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : boardUnit(state, targetId);
    if (targetId === undefined || unit === undefined) {
      ctx.log("Call to Glory: target is no longer a Board Unit — +3 Might has no effect (359.3.e.5)");
      return;
    }
    modifyMight(state, targetId, CALL_TO_GLORY_MIGHT, "untilEndOfTurn", item.entityId, item.instanceId);
    ctx.log(`Call to Glory: ${targetId} gets +${CALL_TO_GLORY_MIGHT} Might this turn (143.2.c)`);
  },
};

export function registerCallToGlory(): void {
  if (!hasCardDefinition(CallToGlory.entityId)) {
    registerCard(CallToGlory);
  }
}

registerCallToGlory();
