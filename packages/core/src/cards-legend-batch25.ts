/**
 * LEGEND-25 (MYI-2) — Master Yi - Wuju Master (unl-191-219). Printed text verbatim from
 *
 *   "[Level 6][>] Your units have +1 :rb_might:.[Level 11][>] Your units enter ready."
 *
 * Level 6 — "[Level 6][>] Your units have +1 [M]." (824.1.c / 143.2.c / 174.2.b / 652.2.c):
 *  - Static `PermanentMightAura { scope: "allFriendlyUnits", amount: 1, minControllerXp: 6 }`
 *    (permanent-modifier.ts). The XP gate is read live from the SOURCE's controller on every
 *    evaluation (permanent-modifier.ts::sourceMeetsXpGate); nothing is stored.
 *
 * Level 11 — "[Level 11][>] Your units enter ready." (824.1.c / 143.4 / 369.3):
 *  - `CardDefinition.friendlyUnitsEnterReadyMinXp = 11`, read live at entry by
 *    battlefield-control.ts::friendlyEntryReadyClauseHolds (hand / trash / facedown / token).
 *    Never retroactive: a Unit that entered before the XP was reached stays as it entered (369.3).
 *
 * Source: a Legend in its controller's Legend Zone (174.2.b / 384.2, 174.6). Both clauses read
 * the controller's XP, so an opponent's Legend never affects my Units.
 *
 * Tests: packages/core/tests/legend25-master-yi-wuju-master.test.ts (the real entity id).
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { registerPermanentMightAura } from "./permanent-modifier.js";
import { identicalLegendFamily } from "./legend-printing-ids.js";

export const MASTER_YI_WUJU_MASTER_ENTITY_ID = "Master Yi Wuju Master::Legend";

/** "[Level 6][>] Your units have +1 [M]." — printed XP threshold (824.1.c). */
export const MASTER_YI_MIGHT_MIN_XP = 6;
/** "[Level 11][>] Your units enter ready." — printed XP threshold (824.1.c). */
export const MASTER_YI_ENTER_READY_MIN_XP = 11;

export const MasterYiWujuMaster: CardDefinition = {
  entityId: MASTER_YI_WUJU_MASTER_ENTITY_ID,
  name: "Master Yi - Wuju Master",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["permanent-modifier", "continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-191-219; '[Level 6][>] Your units have +1 [M].' and '[Level 11][>] Your units enter ready.' — " +
    "824.1.b.1 / 824.1.c (XP-gated clauses, read from the source controller), 174.2.b / 384.2 (Legend Zone source), " +
    "143.2.c (Might), 143.4 / 369.3 (entry state read at the moment the Unit becomes a Board object, never retroactive), " +
    "652.2.c (derived, nothing stored).",
  resolve: () => {},
  friendlyUnitsEnterReadyMinXp: MASTER_YI_ENTER_READY_MIN_XP,
};

// ─── Registration ────────────────────────────────────────────

let registered = false;

/** Register Master Yi - Wuju Master and its Level-6 Might aura (default registry). Idempotent. */
export function registerLegendBatch25(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(MasterYiWujuMaster.entityId)) registerCard(MasterYiWujuMaster);
  for (const source of identicalLegendFamily(MASTER_YI_WUJU_MASTER_ENTITY_ID)) {
    registerPermanentMightAura(source, [{ amount: 1, scope: "allFriendlyUnits", minControllerXp: MASTER_YI_MIGHT_MIN_XP }]);
  }
}

registerLegendBatch25();
