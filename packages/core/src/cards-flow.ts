/**
 * Round 25 Stream G — real Flow card: Onslaught (ven-081-166).
 *
 * Printed text (cards-20260909 snapshot):
 *   "Give a unit +6 [M] this turn.
 *    [Flow] [4] (You may play this from your trash for its Flow cost. Then
 *    banish it.)"
 *
 * Snapshot facts: Spell, Body, energy 4, power null, no [Action]/[Reaction].
 * Base cost = 4 Energy; Flow alternate cost = 4 Energy (829.1.c.1).
 *
 * This definition is deliberately narrow so the Flow entry path can be proven
 * end to end with existing primitives:
 *  - the effect is the shared `modifyMight(..., "untilEndOfTurn")` primitive
 *    (143.2.c / 317.2.c), identical to Punch First / Primal Strength;
 *  - targeting is "a unit" on the Board (355.9), validated by the real
 *    CardDefinition TargetSpec;
 *  - the card is registered normally, so its normalized hand play remains
 *    available through `actions.ts` — the Flow path is an ADDITIONAL entry
 *    from Trash, never a replacement of the hand path.
 *
 * 829.1.b.1 closure (Round 27 Stream A2): the alternate entry marks its
 * ChainItem with `resolveDestination: "banishment"`, and
 * `timing.ts::resolveNewestFinalized` moves the card straight to Banishment at
 * the ordinary 359.3.d step — before `settleTriggeredAbilities`. No delayed
 * Trash window remains, so Onslaught is fully supported (no supportNotes).
 *
 * The Flow cost itself lives in flow.ts's explicit registry (registerFlowCost)
 * because adding a `flowCost` field to CardDefinition would change every
 * definition hash; see flow.ts for the ownership rationale.
 */
import type { CardDefinition, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { effectiveMight, findUnit, modifyMight } from "./effects.js";
import { hasFlowCost, registerFlowCost } from "./flow.js";

export const ONSLAUGHT_ENTITY_ID = "Onslaught::Spell";
/** Printed "[Flow] [4]" — 4 Energy, no Power (829.1.c). */ // RULE-DELETED-IN-1.5: 待语义复核
export const ONSLAUGHT_FLOW_COST = Object.freeze({
  energy: 4,
  powerAmount: 0,
  powerDomain: "Body",
}) as { energy: number; powerAmount: number; powerDomain: string };

/** "Give a unit +6 [M] this turn." — any Board unit. */
const anyBoardUnit: TargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId): boolean => {
    const unit = findUnit(state, instanceId);
    if (!unit) return false;
    // 108.3 / 355.9.a.1: only Base / Battlefield objects are Board Units.
    return unit.zone === "base" || unit.zone === "battlefield";
  },
};

export const Onslaught: CardDefinition = {
  entityId: ONSLAUGHT_ENTITY_ID,
  name: "Onslaught",
  cardType: "Spell",
  // Printed card has neither [Action] nor [Reaction] → default timing (310.1.a).
  timing: ["default"],
  cost: { energy: 4, powerAmount: 0, powerDomain: "Body" },
  targets: [anyBoardUnit],
  requires: ["targeting", "buff", "turn-expiration", "temporary-modifier", "flow"],
  // Fully supported: Flow's delayed banishment has no Trash observation
  // window any more (Round 27 Stream A2), so nothing remains to record.
  supportNotes: [],
  ruleBasis:
    "ven-081-166; 'Give a unit +6 [M] this turn.' — rules 143.2, 317.2.c, " +
    "355.9; '[Flow] [4]' — rules 829.1.a/b/c, 829.1.b.1 (delayed banish), " +
    "829.1.b.2 (timing unchanged).",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId ? findUnit(state, targetId) : undefined;
    // 359.3.e.5: a target that left the Board is unaffected; the spell still
    // resolves and (for a Flow play) is still banished.
    if (unit && (unit.zone === "base" || unit.zone === "battlefield")) {
      modifyMight(state, targetId!, 6, "untilEndOfTurn", ONSLAUGHT_ENTITY_ID, item.instanceId);
      ctx.log(
        `Onslaught: ${targetId} gets +6 [M] this turn (effective=${effectiveMight(state, unit)})`,
      );
    } else {
      ctx.log("Onslaught: target mistargeted — +6 [M] instruction ignored (359.3.e.5)");
    }
  },
};

export function registerFlowCards(): void {
  if (!hasFlowCost("Lightning Rush::Spell")) {
    registerFlowCost("Lightning Rush::Spell", { energy: 2, powerAmount: 1, powerDomain: "Universal" });
  }
  if (!hasCardDefinition(Onslaught.entityId)) {
    registerCard(Onslaught);
  }
  // Separate registry so the alternate cost never leaks into base-cost paths.
  // Idempotent for the same module side effect; a DIFFERENT cost would still
  // fail loud inside registerFlowCost.
  if (!hasFlowCost(ONSLAUGHT_ENTITY_ID)) {
    registerFlowCost(ONSLAUGHT_ENTITY_ID, ONSLAUGHT_FLOW_COST);
  }
}

registerFlowCards();
