/**
 * LEGEND-23 — multi-target additional cost. Member: Starry Eyed Songstress (rad-151-167; canonical
 * `Starry Eyed Songstress::Legend`; printed on the Legend, rulesTextRaw verbatim from
 *
 *   "As an additional cost to play a spell, you may exhaust me and three friendly units to reduce the
 *    cost of that spell by :rb_energy_2:."
 *
 * The Legend carries no ability of its own; its effect is the spell-side option implemented in
 * `additional-cost.ts` (readySongstress / songstressPayableUnits / songstressUnitSets / paySongstress /
 * validateSongstressUnitSet) and wired in `actions.ts` (openSongstressAdditionalCost, songstressEnergyReduction,
 * the `songstress-exhaust` pending kind, and the multi-select `payAdditionalCost.instanceIds`).
 *
 * Rule basis (core-20261009):
 *  - 174.2.b / 384.2: the Legend lives in its Legend Zone; only the controller's Legend is the source.
 *  - 416.1.b / 416.2: "exhaust me" and "exhaust three units" are paid only by Ready objects; the Legend and
 *    the three units are exhausted in the same payment step.
 *  - 131.2 / 356.1 / 356.2.b.1: the option is an optional additional cost of the spell ("you may"); declining
 *    leaves the printed cost. Paid in the single payment action (one choice, not three payments).
 *  - 356.4.b: the discount "reduce the cost by [2]" lowers the Energy component; 356.6 floors it at 0, and
 *    the Power component is unchanged, so the spell is never free by this alone.
 *  - 422.3: an option is offered only when it can be completed right now (Legend Ready, three Ready friendly
 *    units, reduced spell still payable).
 *  - 426.1.c: countering a spell does not refund the costs paid to play it, so the reduction is not undone.
 *
 * Status: FULL for the spell-side option (see tests/legend23-songstress.test.ts). The Legend itself has
 * no separate card effect to implement.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";

export const SONGSTRESS_LEGEND_ENTITY_ID = "Starry Eyed Songstress::Legend";

export const StarryEyedSongstress: CardDefinition = {
  entityId: SONGSTRESS_LEGEND_ENTITY_ID,
  name: "Starry Eyed Songstress",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "" },
  targets: [],
  requires: ["additional-cost"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: 'As an additional cost to play a spell, you may exhaust me and three friendly units to reduce " +
    "the cost of that spell by [2].' — 174.2.b / 384.2 (Legend Zone), 416.1.b / 416.2 (exhaust), 131.2 / 356.1 / " +
    "356.2.b.1 (optional additional cost), 356.4.b / 356.6 (Energy reduction, floored at 0), 422.3 (completable), " +
    "426.1.c (no refund on counter).",
  resolve: () => {},
};

// ─── Registration ────────────────────────────────────────────

let registered = false;

export function registerLegendBatch23(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(StarryEyedSongstress.entityId)) registerCard(StarryEyedSongstress);
}

registerLegendBatch23();
