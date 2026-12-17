import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { DAISY_ENTITY_ID } from "./cost-modification.js";
import { DAISY_ATTACK_STUN_ABILITY } from "./cards-r85-batch-j.js";

/**
 * Daisy! — unl-196-219 (Unleashed, Signature Unit).
 * Printed: 9 Energy + 2 Power, enter ready; reduce cost by 1 for each
 * friendly Unit tag among Bird, Cat, Dog, and Poro. Batch J: "When I attack
 * while your units have all 4 tags, [Stun] an enemy unit here." is the
 * `attacked` trigger in cards-r85-batch-j.ts (condition + Stun).
 */
export const Daisy: CardDefinition = {
  entityId: DAISY_ENTITY_ID,
  name: "Daisy!",
  cardType: "Unit",
  cost: {
    energy: 9,
    powerAmount: 2,
    powerDomain: "Calm",
    powerDomains: ["Calm", "Order"],
  },
  entersReady: true,
  targets: [],
  requires: ["cost-modification", "triggered-ability", "targeting", "stun"],
  supportNotes: [],
  ruleBasis:
    "unl-196-219; 9 Energy + 2 Power ([Calm]/[Order]); 'I enter ready' " +
    "(143.4); reduce cost by [1] for each distinct friendly Bird, Cat, Dog, " +
    "and Poro Unit tag (356.1). core-20261009: 'When I attack while your units " +
    "have all 4 tags, [Stun] an enemy unit here.' — 383.4.e.2 (attacked), " +
    "383.2.a.1 (while-condition is part of the trigger), 355.10.a (here), 423/424 (Stun).",
  resolve: () => {},
  triggeredAbilities: [DAISY_ATTACK_STUN_ABILITY],
};

export function registerCostModificationCards(): void {
  if (!hasCardDefinition(Daisy.entityId)) registerCard(Daisy);
}

registerCostModificationCards();
