/**
 * Round 24 Stream C / Round 25 Stream A — Garbage Grabber (ogn-099-298).
 *
 * Printed text: "Recycle 3 from your trash, 1E, exhaust: Draw 1."
 *
 * The Gear definition and its Activated Ability are both registered. The
 * activation costs are DATA on the ActivatedAbilitySpec (activated.ts) and are
 * paid atomically by actions.ts::applyActivateAbility BEFORE the ability goes
 * on the Chain (203.1): 1 Energy, Recycle 3 selected Trash cards to their
 * owner's Main Deck bottom (417.1.a / 416.1.c), then [Exhaust] the Gear. The // RULE-DELETED-IN-1.5: 待语义复核
 * selection travels on `costRecycleInstanceIds` — a cost-only field, never an
 * effect target.
 *
 * Resolution is only the printed effect: Draw 1, through the shared
 * Burn Out-aware draw entry point (effects.drawCards → burnout.drawWithBurnOut,
 * rules 315.4 / 431). This resolver never pays a cost: paying here would be
 * too late, because the ability is already on the Chain (377.3).
 *
 * The Chain path also supplies the 377.3.b.2 response window, so no printed
 * clause remains unimplemented and supportNotes is empty.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { registerActivatedAbilities } from "./activated.js";
import { drawCards } from "./effects.js";

export const GARBAGE_GRABBER_ENTITY_ID = "Garbage Grabber::Gear";
/** Printed "1E" activation cost. */
export const GARBAGE_GRABBER_ACTIVATE_ENERGY = 1;
/** Printed "Recycle 3 from your trash" activation cost. */
export const GARBAGE_GRABBER_ACTIVATE_RECYCLE = 3;

export const GarbageGrabber: CardDefinition = {
  entityId: GARBAGE_GRABBER_ENTITY_ID,
  name: "Garbage Grabber",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Mind" },
  // It has an activated ability, not an Equip ability. Gear currently needs
  // placeholder GearDefinitionData to be playable through the Gear path.
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Mind" },
    equippable: false,
  },
  targets: [],
  requires: ["recycle"],
  // Round 25 Stream A: the activation cost/payment path now represents
  // Energy, Exhaust and Recycle-from-Trash, so every printed clause is wired.
  supportNotes: [],
  ruleBasis:
    "ogn-099-298; 377.1/377.3 (Activated Ability and Chain, 377.3.b.2 response " +
    "window), 203.1 (cost payment before the linked effect), 380 (source " +
    "object), 356/163.1 (Energy cost), 143.3 ([Exhaust] cost), 417.1/417.1.a/" +
    "417.1.b/416.1.c (Recycle Trash cards to their owner's Main Deck bottom), " +
    "315.4/431 (draw with Burn Out handling). Printed: 'Recycle 3 from your " +
    "trash, 1E, exhaust: Draw 1.'",
  // The Gear itself is not a spell; its printed clause is the Activated
  // Ability registered in activated.ts.
  resolve: () => {},
};

let abilitiesRegistered = false;

/** Register "Recycle 3 from your trash, 1E, exhaust: Draw 1." exactly once. */
export function registerGarbageGrabberAbilities(): void {
  if (abilitiesRegistered) return;
  abilitiesRegistered = true;
  registerActivatedAbilities(GARBAGE_GRABBER_ENTITY_ID, [
    {
      costEnergy: GARBAGE_GRABBER_ACTIVATE_ENERGY,
      costExhaust: true,
      costRecycleFromTrash: GARBAGE_GRABBER_ACTIVATE_RECYCLE,
      effectText: "Recycle 3 from your trash, 1E, exhaust: Draw 1.",
      resolve: (ctx) => {
        // 315.4 / 431: the single shared draw entry point, so an empty Main
        // Deck Burns Out instead of silently skipping the draw.
        drawCards(ctx.state, ctx.playerId, 1);
        ctx.log(`Garbage Grabber: drew 1 card (Burn Out-aware, rules 315.4 / 431)`);
      },
    },
  ]);
}

export function registerRecycleCards(): void {
  if (!hasCardDefinition(GarbageGrabber.entityId)) {
    registerCard(GarbageGrabber);
  }
  registerGarbageGrabberAbilities();
}

registerRecycleCards();
