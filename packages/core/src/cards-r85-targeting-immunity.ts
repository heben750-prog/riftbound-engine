/**
 * R85 — Ruin Runner: "I can't be chosen by enemy spells and abilities."
 * 6 Energy / 5 Might / Body Unit (no other text). Seam: targeting-immunity.ts.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";

export const RUIN_RUNNER_ENTITY_ID = "Ruin Runner::Unit";

export const RuinRunner: CardDefinition = {
  entityId: RUIN_RUNNER_ENTITY_ID,
  name: "Ruin Runner",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["targeting-immunity"],
  supportNotes: [],
  cannotBeChosenByEnemies: true,
  ruleBasis: "Ruin Runner; static 'can't be chosen by enemy spells and abilities' (355.9, 812.1).",
  resolve: () => {},
};

export function registerRuinRunner(): void {
  if (!hasCardDefinition(RUIN_RUNNER_ENTITY_ID)) registerCard(RuinRunner);
}
