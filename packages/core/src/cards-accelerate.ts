/**
 * Round 18 Stream C — [Accelerate] representative card.
 *
 * [Accelerate] is a shared additional-cost keyword (accelerate.ts). This module
 * registers the one card this stream implements end to end:
 *
 *   Blazing Scorcher — ogn-001-298 / opp-001-298. Unit (Fury, Common).
 *   Printed text: "[Accelerate] (You may pay [1][Fury] as an additional cost
 *   to have me enter ready.)"
 *
 * Data (authoritative card image, cross-checked against
 * domains ["Fury"]): 5 Energy; 5 Might; Fury.
 *
 * The definition carries only the printed play cost. The OPTIONAL ready entry
 * is not `entersReady` (which models the unconditional "I enter ready."): it is
 * driven at play time by the `payAccelerate` action field and the
 * ACCELERATE_COSTS table, because the player chooses whether to pay.
 *
 * Rule basis: ogn-001-298 / opp-001-298; rules 143.4 (default exhausted
 * entry), 355.1.a/356.1 (additional cost paid during the steps of playing),
 * core-20260716 accelerate keyword frame (pay [1] + one Domain rune to enter
 * ready).
 */
import type { CardDefinition } from "./carddefs.js";
import { registerCard, hasCardDefinition } from "./carddefs.js";

export const BlazingScorcher: CardDefinition = {
  entityId: "Blazing Scorcher::Unit",
  name: "Blazing Scorcher",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  // Only the printed play cost is paid at registration. `power-payment` is the
  // existing primitive the optional Accelerate cost also uses (payPower).
  requires: ["accelerate", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-001-298 / opp-001-298; [Accelerate] (optional [1] + one Fury rune " +
    "additional cost to enter ready); rules 143.4, 355.1.a, 356.1; " +
    "core-20260716 accelerate keyword frame.",
  // A Unit is not a spell: its printed keyword is handled by the play path
  // (payAccelerate), so resolving the definition runs no effect of its own.
  resolve: () => {},
};

export function registerAccelerateCards(): void {
  if (!hasCardDefinition(BlazingScorcher.entityId)) {
    registerCard(BlazingScorcher);
  }
}

registerAccelerateCards();
