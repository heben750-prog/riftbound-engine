/**
 * Round 43 WP-C — Forgotten Signpost (unl-045-219).
 *
 * The snapshot records 2 Energy, null Might and null Power. It has no
 * `equipCost` or `mightBonus` fields. Like other Gear without printed Equip,
 * this definition uses the engine's non-equippable placeholder values so the
 * Gear play path can register the card without inventing an Equip ability.
 *
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { findBoardCard } from "./gear.js";
import { isFaceUpUnit } from "./unit-type.js";
import { registerActivatedAbilities } from "./activated.js";

export const FORGOTTEN_SIGNPOST_ENTITY_ID = "Forgotten Signpost::Gear";

export const ForgottenSignpost: CardDefinition = {
  entityId: FORGOTTEN_SIGNPOST_ENTITY_ID,
  name: "Forgotten Signpost",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Calm" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Calm" },
    equippable: false,
  },
  targets: [],
  // R43 WP-C: activated exhaust cost (activated.ts costExhaust +
  // costExhaustUnit, 416.1.b/416.2). Tagged in R60 WP-A.
  requires: ["exhaust", "targeting", "move"],
  supportNotes: [],
  ruleBasis:
    "unl-045-219; [Action][>]: Exhaust a Unit you control, [Exhaust]: Move a " +
    "different Unit you control to its location. Rules 377.1/377.3 (Activated " +
    "Ability), 203/203.1 (cost before effect), 143.3/415 (Exhaust cost and " +
    "Ready/Exhaust state), and 403.4 " +
    "(no legal candidate means no action). 355.4 fixes the destination when the unit pays.",
  resolve: () => {},
};

let abilitiesRegistered = false;

export function registerForgottenSignpostAbilities(): void {
  if (abilitiesRegistered) return;
  abilitiesRegistered = true;
  registerActivatedAbilities(FORGOTTEN_SIGNPOST_ENTITY_ID, [
    {
      costExhaust: true,
      costExhaustUnit: { scope: "friendly" },
      effectText:
        "Exhaust a Unit you control, [Exhaust]: Move a different Unit you " +
        "control to the location of the Unit exhausted for this ability.",
      targets: [{ kind: "unit", scope: "friendly", location: "board" }],
      effects: [{ op: "move", destination: "exhaustedUnitLocation", target: {
        description: "a different unit you control", countMin: 1, countMax: 1,
        isValid: (state, id, _chosen, player) => {
          const unit = findBoardCard(state, id);
          return unit !== undefined && isFaceUpUnit(unit) && unit.controllerId === player;
        },
      } }],
    },
  ]);
}

export function registerActivateCards(): void {
  if (!hasCardDefinition(ForgottenSignpost.entityId)) {
    registerCard(ForgottenSignpost);
  }
  registerForgottenSignpostAbilities();
}

registerActivateCards();
