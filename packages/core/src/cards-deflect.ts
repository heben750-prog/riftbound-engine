import type { CardDefinition } from "./carddefs.js";
import { registerCard, hasCardDefinition } from "./carddefs.js";

/**
 * Allay, Eager Admirer — unl-041-219 (Unleashed #041, Uncommon, Calm).
 * Unit — Yordle.
 *
 * Printed text:
 *   "[Deflect] (Opponents must pay [rainbow] to choose me with a spell or ability.)
 *    While I'm at a battlefield, your other units here have [Deflect]."
 *
 * Stats & Characteristics:
 *   - Type: Unit
 *   - Cost: 3 Energy + 0 Power (Calm)
 *   - Might: 3
 *   - Domain: Calm
 *   - Keywords: Deflect (printed on CardInstance / card-data snapshot)
 *
 * Static Ability:
 *   - deflectAura: { amount: 1, scope: "otherFriendlyUnitsAtSourceBattlefield" }
 *   - While Allay is at a battlefield, other friendly units at that battlefield receive +1 Deflect.
 *   - Allay herself does not receive the aura (only her printed Deflect).
 *   - While in Base or upon leaving the battlefield / dying, the aura ceases immediately.
 */
export const AllayEagerAdmirer: CardDefinition = {
  entityId: "Allay Eager Admirer::Unit",
  name: "Allay, Eager Admirer",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  deflectAura: {
    amount: 1,
    scope: "otherFriendlyUnitsAtSourceBattlefield",
  },
  requires: [],
  supportNotes: [],
  ruleBasis:
    "unl-041-219; 131.2 (3 Energy), 148.2 (Unit), 809.1 (printed Deflect), " +
    "809.2 (granted Deflect aura: while at a battlefield, other friendly units here have Deflect)",
  resolve: () => {},
};

export function registerAllay(): void {
  if (!hasCardDefinition(AllayEagerAdmirer.entityId)) {
    registerCard(AllayEagerAdmirer);
  }
}

registerAllay();
