/**
 * R56 — real consumer of the `kill-unit` ADDITIONAL COST.
 *
 * Cruel Patron — ogn-208-298 (Chaos Unit, 4 Energy, 6 Might, no Power).
 *   "As an additional cost to play me, kill a friendly unit."
 *
 * Rule basis:
 *  - 423.2.a / 422.3 — an additional cost is paid in full or not at all, and a // RULE-DELETED-IN-1.5: 待语义复核
 *    required cost whose target does not exist is not playable.
 *  - 428.2 (1.5: 429.2) — a Kill sends the permanent to its OWNER's Trash through the
 *    death pipeline, so [Deathknell] and death triggers resolve normally (this
 *    is why the cost uses `killBoardCard`, never a raw zone move). In 1.5,
 *    429.2.a restricts "Killed" to permanents whose origin was a Board zone.
 *  - 108.3 is Champion Zones in both rule versions; the correct cite for
 *    "only Board Units can be killed" is 429.2.a (1.5) / 428.2 (0716 lineage).
 *  - The pause is expressed through the EXISTING `GameState.pendingPlay`
 *    (`kind: "kill-unit"`); no new Game State field was added.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";

export const CRUEL_PATRON_ENTITY_ID = "Cruel Patron::Unit";

export const CruelPatron: CardDefinition = {
  entityId: CRUEL_PATRON_ENTITY_ID,
  name: "Cruel Patron",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Chaos", additionalCost: { kind: "kill-unit", optional: false } },
  targets: [],
  requires: ["additional-cost"],
  supportNotes: [],
  // FROZEN-TEXT: 1.5 = 429.2; 108.3 is Champion Zones
  ruleBasis:
    "ogn-208-298; 'As an additional cost to play me, kill a friendly unit.' " +
    "422.3 (the cost must be completable to be offered), 154.2 (a Kill goes " +
    "through the death pipeline), 108.3 (only Board Units can be killed).",
  resolve: () => {},
};

export function registerCruelPatron(): void {
  if (!hasCardDefinition(CruelPatron.entityId)) registerCard(CruelPatron);
}

registerCruelPatron();
