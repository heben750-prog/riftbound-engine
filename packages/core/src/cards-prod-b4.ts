/**
 * PROD B4 (G4) — cards built for the 50-card batch (task brief G4).
 *
 * REGISTERED (1)
 *   Assembly Rig::Gear      Gear 4E Fury. "1 Energy + Fury, Recycle a unit from your trash,
 *                           exhaust: Play a 3 Might Mech unit token to your base."
 *                           Activated ability: costEnergy 1 + costPower Fury 1,
 *                           costRecycleFromTrash 1 restricted to a Unit (costRecycleCardType),
 *                           costExhaust; resolve = createUnitToken(Mech::Unit, base).
 *                           Rules: 416.1 (costs), 416.1.c / 417.1 (Recycle), 440.1 (token).
 *
 *   ActivatedAbilitySpec.costRecycleCardType ("Unit") — activated.ts (field + registration
 *   check) and actions.ts::activatedRecycleCostError (type check on the recycled card).
 *
 * BLOCKED here (no registration, reasons in the report)
 *   Frozen Fortress::Battlefield — a Battlefield-sourced `beginningPhase` trigger is not
 *   fulfilled by the engine: triggers.ts (battlefield-source Condition) accepts only a Score
 *   (473.2.a / 473.2.b) or the unitDied / moved / defend shapes. Verified by test: the
 *   trigger never queued, damage stayed 0.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { playCreatedUnitToken } from "./actions.js";

// ─── Assembly Rig (Gear) ─────────────────────────────────────

export const ASSEMBLY_RIG_ENTITY_ID = "Assembly Rig::Gear";
/** Printed "Play a 3 Might Mech unit token to your base." (Mech::Unit is 3 Might, tokens.ts:348). */
export const ASSEMBLY_RIG_TOKEN_SPEC_ID = "Mech::Unit";

export const AssemblyRig: CardDefinition = {
  entityId: ASSEMBLY_RIG_ENTITY_ID,
  name: "Assembly Rig",
  cardType: "Gear",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Fury" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Fury" },
    equippable: false,
  },
  targets: [],
  // Behaviour lives in the activated ability below (same shape as Poro Snax, cards-r82-activated.ts).
  resolve: () => {},
  requires: ["token-create", "power-payment", "recycle", "activated-ability"],
  supportNotes: [],  ruleBasis:
    "Assembly Rig (canonical rulesText): '1 Energy + Fury, Recycle a unit from your trash, exhaust: " +
    "Play a 3 Might Mech unit token to your base.' — 416.1 / 416.1.c (cost selection from own trash), " +
    "417.1 (recycled card goes to the bottom of the owner's Main Deck), 440.1 (token created at base).",
};

export function registerAssemblyRig(): void {
  if (hasCardDefinition(AssemblyRig.entityId)) return;
  registerCard(AssemblyRig);
  if (activatedAbilitiesOf(ASSEMBLY_RIG_ENTITY_ID).length === 0) {
    registerActivatedAbilities(ASSEMBLY_RIG_ENTITY_ID, [
      {
        costEnergy: 1,
        costPower: { amount: 1, domain: "Fury" },
        costRecycleFromTrash: 1,
        costRecycleCardType: "Unit",
        costExhaust: true,
        effectText: "1 Energy + Fury, Recycle a unit from your trash, exhaust: Play a 3 Might Mech unit token to your base.",
        // Hand-written resolve over the existing token primitive (tokens.ts::createUnitToken,
        // 440.1 — created directly to base). Mech::Unit is in TOKEN_SPECS (tokens.ts:348) but
        // has no TOKEN_CREATION_SPECS variant, so the declarative createToken op is not used.
        resolve: (ctx) => {
          playCreatedUnitToken(ctx.state, {
            tokenEntityId: ASSEMBLY_RIG_TOKEN_SPEC_ID,
            controllerId: ctx.playerId,
            location: "base",
          });
          ctx.log(`Assembly Rig: player ${ctx.playerId} plays a 3 Might Mech unit token to base (440.1)`);
        },
      },
    ]);
  }
}

// ─── Registration ────────────────────────────────────────────

export function registerProdB4(): void {
  registerAssemblyRig();
}
