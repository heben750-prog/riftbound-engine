/**
 * Dragon Roost — ven-157-166 (Vendetta #157, Uncommon, Colorless Battlefield).
 * Text: "Any player may pay :rb_rune_rainbow::rb_rune_rainbow: as an additional
 * cost to play a Dragon. If they do, they play it to this battlefield."
 *
 * Scope: every play of a Dragon, through the existing payment pipelines (no parallel system):
 *  - hand play: actions.ts::canPlayUnitToBattlefield (keyed on `BattlefieldState.cardEntityId`,
 *    paid flag only) and the `payDragonRoost` variant of playCard.
 *  - effect play (play-from-zone.ts `payDragonRoost`): the same fee, as an explicit option
 *    (355.1.a: an effect cannot ask the player, so the caller answers it). A Dragon may reach the
 *    Roost only paid; a paid Dragon may reach only the Roost (355.2.b).
 *  - Hidden play (play-from-hidden.ts `payDragonRoost`, 811.1.d.1): a Dragon hidden AT the Roost may
 *    pay the fee. A Dragon hidden at any other battlefield cannot: 811.1.d.1 requires the hidden
 *    permanent to be played to that battlefield, so the Roost destination is not reachable from it.
 *    That is a rule consequence, not a gap: no paid variant is offered and validation refuses it.
 *
 * No GameState field is added and no trigger is involved (static location permission).
 *
 * The Battlefield is a metadata carrier registered in `battlefieldRegistry`
 * (carddefs.ts), so `allCardDefinitions()` is unchanged.
 */
import { optionalCostQuotes } from "./next-card-discount.js";
import type { GameState, PlayerId } from "./types.js";
import type { CardDefinition } from "./carddefs.js";
import { getCardDefinition, registerBattlefieldCard } from "./carddefs.js";

export const DRAGON_ROOST_ENTITY_ID = "Dragon Roost::Battlefield";

/** Battlefields are never played: they print no cost. 0 is the inert placeholder. */
const BATTLEFIELD_COST = { energy: 0, powerAmount: 0, powerDomain: "Colorless" };

/** Printed additional cost of the Roost: two Power of ANY Domain (rainbow rune). */
export const DRAGON_ROOST_FEE = { energy: 0, powerAmount: 2, powerDomain: "Universal" };

export function dragonRoostCost(state: GameState, player: PlayerId) {
  return optionalCostQuotes(state, player, DRAGON_ROOST_FEE)[0]!.cost;
}

export const DragonRoost: CardDefinition = {
  entityId: DRAGON_ROOST_ENTITY_ID,
  name: "Dragon Roost",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "ven-157-166 (cards-20260909 / official-gallery-20261031); " +
    "'Any player may pay [rainbow][rainbow] as an additional cost to play a " +
    "Dragon. If they do, they play it to this battlefield.' — 355.2.b (location " +
    "granted by an effect), 355.1.a (additional cost paid in the play's payment " +
    "step; also for effect and Hidden plays), 811.1.d.1 (a hidden permanent is played " +
    "to its own battlefield, so a Hidden Dragon pays only when hidden at the Roost), " +
    "652.2.c (ceases when the Battlefield is removed)",
  // A Battlefield is never a Chain item; its effect is the static permission above.
  resolve: () => {},
};

/**
 * Register the Dragon Roost definition (idempotent; module side effect, like
 * every other cards-*.ts batch).
 */
export function registerDragonRoost(): void {
  if (getCardDefinition(DRAGON_ROOST_ENTITY_ID) === undefined) {
    registerBattlefieldCard(DragonRoost);
  }
}

registerDragonRoost();
