/**
 * F-B — this-turn ledger cards (本回合账本). PURE definitions; registration is
 * `registerFBLedgerCards()`, called once from cards-real.ts.
 *
 * REGISTERED (1 of 11 in the F-B family so far):
 *   Towering Pairofant::Unit   unl-008-219, Unit 6E 6M Fury
 *       "[Assault] (+1 [M] while I'm an attacker.) If a unit died this turn, I enter ready."
 *       [Assault] is printed data (CardLookup, the same seam as Sharkling). The entry-ready
 *       clause is the `entersReadyIf: "unit-died-this-turn"` condition, read at placement
 *       (143.4) from the this-turn ledger (turn-ledger.ts).
 *
 * NOT YET REGISTERED (see the F-B report): Jhin Meticulous Killer, Prepared Neophyte, Sivir
 * Mercenary, Spoils of War, Raging Soul, Wily Newtfish, Hold Em, Azir Emperor of the Sands,
 * Swain Visionary, Crescent Guardian. Each needs a this-turn fact the engine does not expose
 * yet (energy spent, discarded this turn, XP gained this turn, spell-played counts for these
 * cost shapes) or a Hold/Conquer trigger seam; none is invented here.
 *
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";

export const TOWERING_PAIROFANT_ENTITY_ID = "Towering Pairofant::Unit";

export const ToweringPairofant: CardDefinition = {
  entityId: TOWERING_PAIROFANT_ENTITY_ID,
  name: "Towering Pairofant",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Fury" },
  entersReadyIf: "unit-died-this-turn",
  targets: [],
  requires: ["conditional", "assault"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Towering Pairofant (unl-008-219, Unit, Fury); '[Assault] (+1 [M] while I'm an attacker.) " +
    "If a unit died this turn, I enter ready.' — 143.4 (entry-state replacement, read at placement), " +
    "807.1.b / 807.2 ([Assault] printed value), turn-ledger.ts::unitDiedThisTurn (any Unit, either side; " +
    "cleared at the Ending Phase, 317.2.c).",
  resolve: () => {},
};

const F_B_DEFINITIONS: readonly CardDefinition[] = Object.freeze([ToweringPairofant]);

/** Idempotent global registration. */
export function registerFBLedgerCards(): void {
  for (const def of F_B_DEFINITIONS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
}
