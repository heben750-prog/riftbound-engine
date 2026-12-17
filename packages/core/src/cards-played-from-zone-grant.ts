/**
 * PLAYED-FROM-ZONE — Rek'Sai - Breacher (sfd-029-221), Unit, Fury, Epic.
 *
 * Printed (cards-20261031, text.plain):
 *   "[Accelerate] (You may pay [1][Fury] as an additional cost to have me enter ready.)
 *    [Assault] (+1 [Might] while I'm an attacker.)
 *    Friendly units played from anywhere other than a player's hand have [Accelerate]."
 *
 * Data: energy 3, power none (0), might 3, Domain Fury.
 *
 * The card's own printed Accelerate is registered in the shared table (accelerate.ts). The static
 * grant to other units is read at play time by played-from-zone-grant.ts; it is not a board keyword.
 *
 * Rule basis: core-20261009:805.1.b (printed Accelerate), 805.4 (no doubling), 805.5 / 805.6 (grant
 * is a characteristic of the unit; entry ready), 812 (Assault), 143.4 / 355.1.a / 356.1.
 */
import type { CardDefinition } from "./carddefs.js";
import { registerCard, hasCardDefinition } from "./carddefs.js";
import { accelerateCostOf, registerAccelerateCost } from "./accelerate.js";
import { REKSAI_BREACHER_ENTITY_ID } from "./played-from-zone-grant.js";

export const RekSaiBreacher: CardDefinition = {
  entityId: REKSAI_BREACHER_ENTITY_ID,
  name: "Rek'Sai - Breacher",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["accelerate", "assault", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "sfd-029-221; [Accelerate] (printed: pay [1][Fury] to enter ready) — core-20261009:805.1.b; " +
    "[Assault] — core-20261009:812; grant of [Accelerate] to non-hand-played friendly units — " +
    "core-20261009:805.1.b / 805.2 (played-from-zone-grant.ts).",
  // A Unit is not a spell: its keywords and the grant are read by the play path, so resolving the
  // definition runs no effect of its own.
  resolve: () => {},
};

export function registerPlayedFromZoneGrantCards(): void {
  if (!hasCardDefinition(RekSaiBreacher.entityId)) {
    registerCard(RekSaiBreacher);
  }
  // 805.1: the printed [1][Fury] cost. Registered once; never overwritten.
  if (accelerateCostOf(REKSAI_BREACHER_ENTITY_ID) === undefined) {
    registerAccelerateCost(REKSAI_BREACHER_ENTITY_ID, { energy: 1, powerDomain: "Fury" });
  }
}

registerPlayedFromZoneGrantCards();
