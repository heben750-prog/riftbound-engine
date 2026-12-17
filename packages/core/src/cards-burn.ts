/**
 * Round 58 WP-B — real consumer of the [Burn N] primitive.
 *
 * Kennen, Storm of Shuriken — VEN 113/166 (rules entity
 * `Kennen Storm of Shuriken::Unit`, printing `ven-113-166`).
 *
 * Printed text:
 *   "When you play me, [Burn 2]. (Put the top 2 cards of your Main Deck into
 *    your trash.)
 *    When I conquer, give a spell in your trash [Flow] equal to its cost this
 *    turn. (You may play it from your trash for its Flow cost. Then banish it.)"
 *
 * (Champion), 3 Energy + 1 Chaos Power, 4 Might, domains ["Chaos"].
 *
 * Implemented: "When you play me, [Burn 2]" through `burnCards` (432.1-431.3). // RULE-DELETED-IN-1.5: 待语义复核
 * The trigger is a plain Play Effect (383.4.a / 383.4.a.2): the trigger
 * machinery already detects `played` and finalizes the choice-free ability.
 *
 * Conquer grants Flow at the chosen trash Spell's cost until the turn ends.
 *
 * Rules: 383.4.a/383.4.a.2 (play effect), 402/407.2 (choice-free trigger),
 * 340.1 (ordinary resolution), 432.1-431.3 (Burn / Burn Out). // RULE-DELETED-IN-1.5: 待语义复核
 */
import type { CardDefinition } from "./carddefs.js";
import { registerCard, hasCardDefinition } from "./carddefs.js";
import { ownTrashSelector } from "./trash-target-selector.js";
import { burnCards } from "./burn.js";

/** Rules entity id (clean name :: type) from the card-data entity table. */
export const KENNEN_STORM_OF_SHURIKEN_ENTITY_ID = "Kennen Storm of Shuriken::Unit";
/** Printing used for verification/coverage evidence. */
export const KENNEN_STORM_OF_SHURIKEN_PRINTING_ID = "ven-113-166";
/** Printed [Burn 2] amount. */
export const KENNEN_BURN_COUNT = 2;

/**
 * Known unimplemented printed clause vocabulary entry. Kept as an exported
 * constant so the two registration vocabularies and this definition cannot
 * drift apart.
 */
export const KENNEN_CONQUER_FLOW_SUPPORT_NOTE =
  "trash-spell-flow-grant-not-implemented";

export const KennenStormOfShuriken: CardDefinition = {
  entityId: KENNEN_STORM_OF_SHURIKEN_ENTITY_ID,
  name: "Kennen, Storm of Shuriken",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Chaos" },
  targets: [],
  requires: ["burn"],
  supportNotes: [],
  ruleBasis:
    "ven-113-166; 'When you play me, [Burn 2]' — rules 383.4.a/383.4.a.2 " +
    "(Play Effect), 402/407.2 (choice-free trigger), 340.1 (ordinary " +
    "resolution), 432.1-431.3 (Burn = mill N; Burn Out sequence, including " +
    "432.2.b randomized recycle and 431.3.c.1 immediate win). On conquer grant a trash Spell Flow at its cost this turn (829).",
  // A Unit is not a spell: its printed text is a Triggered Ability, so playing
  // the card runs no effect of its own.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "383.4.a / 383.4.a.2 — 'When you play me, [Burn 2]' (432.1-431.3).", // RULE-DELETED-IN-1.5: 待语义复核
      resolve: (ctx) => {
        const burned = burnCards(
          ctx.state,
          ctx.item.controllerId,
          KENNEN_BURN_COUNT,
          ctx.rng,
        );
        ctx.log(
          `Kennen, Storm of Shuriken: played — controller ${ctx.item.controllerId} burns ${burned} card(s) ([Burn ${KENNEN_BURN_COUNT}], 432.1-431.3)`, // RULE-DELETED-IN-1.5: 待语义复核
        );
      },
    },
    {
      when: "conquered", targets: [ownTrashSelector({ description: "a spell in your trash", cardTypes: ["Spell"] }).trigger],
      ruleBasis: "ven-113-166 / 829: grant Flow equal to its cost this turn",
      resolve: ({ state, item }) => {
        const card = state.players[item.controllerId].trash.find(card => card.instanceId === item.targetInstanceIds[0] && card.cardType === "Spell");
        if (card) card.grantedFlowTurn = state.turnCount;
      },
    },
  ],
};

export function registerBurnCards(): void {
  if (!hasCardDefinition(KennenStormOfShuriken.entityId)) {
    registerCard(KennenStormOfShuriken);
  }
}

registerBurnCards();
