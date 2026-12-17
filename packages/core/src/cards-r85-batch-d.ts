/**
 * share one entity). Text: "Increase the points needed to win the game by 1."
 *
 * The whole effect is the static `victoryScoreModifier` on the Battlefield
 * definition (812.1/812.2). `victory.ts::victoryScoreFor` reads it live for
 * every victory-point consumer, so no GameState field is added (semantic hash
 * unchanged for games without the card) and leaving the Board restores the
 * default Victory Score on the next read. Two copies add (+2).
 */
import type { CardDefinition } from "./carddefs.js";
import { getCardDefinition, registerBattlefieldCard } from "./carddefs.js";

export const ASPIRANTS_CLIMB_ENTITY_ID = "Aspirants Climb::Battlefield";

/** Battlefields are never played: they print no cost. 0 is the inert placeholder. */
const BATTLEFIELD_COST = { energy: 0, powerAmount: 0, powerDomain: "Colorless" };

/**
 * Aspirant's Climb — the Battlefield carrier. The modifier is the printed +1;
 * victory.ts rejects any other value at read time (fail-closed, no clamping).
 */
export const AspirantsClimb: CardDefinition = {
  entityId: ASPIRANTS_CLIMB_ENTITY_ID,
  name: "Aspirant's Climb",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Aspirant's Climb (cards-20260909 / official-gallery-20261031); " +
    "'Increase the points needed to win the game by 1.' — 487.3 (Victory Score), " +
    "812.1/812.2 (static ability while on the Board), 652.2.c (ceases when the " +
    "Battlefield is removed)",
  victoryScoreModifier: 1,
  // A Battlefield is never a Chain item; its effect is the static modifier above.
  resolve: () => {},
};

/**
 * Register the Batch D definitions (idempotent; module side effect, like every
 * other cards-*.ts batch).
 */
export function registerR85BatchD(): void {
  if (getCardDefinition(ASPIRANTS_CLIMB_ENTITY_ID) === undefined) {
    registerBattlefieldCard(AspirantsClimb);
  }
}

registerR85BatchD();
