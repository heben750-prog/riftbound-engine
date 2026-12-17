/**
 * Ornn's Forge — Battlefield (sfd-213-221, Spiritforged #213, Colorless).
 *
 * Printed: "While you control this battlefield, the first friendly non-token
 * gear played each turn costs [1] less."
 *
 * Registration only. The Energy discount is a controller-scoped primitive in
 * `cost-modification.ts` (`ornnsForgeGearDiscountFor`), read by the ONE shared
 * Gear pricing function `actions.ts::gearPlayCostFor`. This file adds the
 * Battlefield-type CardDefinition carrier so `getCardDefinition` resolves the
 * canonical entity `Ornns Forge::Battlefield`. `allCardDefinitions()` is not
 * touched (the battlefield registry is separate).
 *
 * Rule basis: core-20261009:206 (first friendly gear cost reduction).
 */
import type { CardDefinition } from "./carddefs.js";
import { getCardDefinition, registerBattlefieldCard } from "./carddefs.js";
import { ORNNS_FORGE_ENTITY_ID } from "./cost-modification.js";

export { ORNNS_FORGE_ENTITY_ID } from "./cost-modification.js";

/** Battlefields are never played: they print no cost. 0 is the inert placeholder. */
const BATTLEFIELD_COST = { energy: 0, powerAmount: 0, powerDomain: "Colorless" };

export const OrnnsForge: CardDefinition = {
  entityId: ORNNS_FORGE_ENTITY_ID,
  name: "Ornn's Forge",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "sfd-213-221 (cards-20260909 / official-gallery-20261031); " +
    "'While you control this battlefield, the first friendly non-token gear " +
    "played each turn costs [1] less.' — core-20261009:206 (first friendly gear " +
    "cost reduction), 812.1/812.2 (static ability while controlled), 187.1 " +
    "(tokens are not played cards), 652.2.c (ceases when the Battlefield is removed)",
  // A Battlefield is never a Chain item; its effect is the static discount above.
  resolve: () => {},
};

/**
 * Register Ornn's Forge (idempotent; module side effect, like every other
 * cards-*.ts batch).
 */
export function registerUnblockOrnnsForge(): void {
  if (getCardDefinition(ORNNS_FORGE_ENTITY_ID) === undefined) {
    registerBattlefieldCard(OrnnsForge);
  }
}

registerUnblockOrnnsForge();
