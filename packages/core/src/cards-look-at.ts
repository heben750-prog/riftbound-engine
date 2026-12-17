/**
 * LOOK-AT-EXPRESSION consumers (class B wiring) — the two cards unlocked by the
 * general look-at declaration in `look-at-expression.ts`. Both resolve through
 * the SAME production registry path as every other real card (`cards-real.ts` →
 * `registerLookAtCardDefinitions()` before `registerP0a("default")`), so their
 * printed rows stop being NOT_IMPLEMENTED stubs.
 *
 * Ivern - Nurturer (unl-051-219, Calm, 5/1, 4 Might):
 *   "When you play me or when I hold, look at the top 3 cards of your Main Deck.
 *    You may reveal a unit from among them and draw it. Recycle the rest. Then
 *    if you revealed a Bird, Cat, Dog, or Poro, do this: [Buff] a friendly unit."
 *
 * Ornn - Blacksmith (sfd-058-221, Calm, 5/1, 5 Might):
 *   "When you play me or when I hold, look at the top 4 cards of your Main Deck.
 *    You may reveal a gear from among them and draw it. Then recycle the rest."
 *
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { lookAtCards, lookAtTriggeredAbility, type LookAtCardsExpression } from "./look-at-expression.js";
import type { CardInstance } from "./types.js";
import { materializeTargetSelector } from "./spec-v2.js";

export const IVERN_NURTURER_ENTITY_ID = "Ivern Nurturer::Unit";
export const ORNN_BLACKSMITH_ENTITY_ID = "Ornn Blacksmith::Unit";

/** "a unit" — the typed take filter for Ivern. */
const isUnit = (card: CardInstance): boolean => card.cardType === "Unit";
/** "a gear" — the typed take filter for Ornn. */
const isGear = (card: CardInstance): boolean => card.cardType === "Gear";
const friendlyUnit = materializeTargetSelector({ kind: "chosenUnit", controller: "self" });

export const IVERN_NURTURER_LOOK: LookAtCardsExpression = Object.freeze({
  sourceZone: "mainDeck",
  count: 3,
  filter: isUnit,
  next: {
    kind: "chooseOne",
    thenIfRevealed: { anyTag: ["Bird", "Cat", "Dog", "Poro"], reflexiveAbilityIndex: 2 },
  } as const,
  ruleBasis:
    "unl-051-219; look at the top 3, may reveal a Unit and draw it, Recycle the rest " +
    "(417.1/417.5/425.1.a.1). A qualifying reveal creates the reflexive Buff (355.5.b/388.1-2).",
});

export const ORNN_BLACKSMITH_LOOK: LookAtCardsExpression = Object.freeze({
  sourceZone: "mainDeck",
  count: 4,
  filter: isGear,
  next: { kind: "chooseOne" } as const,
  ruleBasis:
    "sfd-058-221; look at the top 4, may reveal a Gear and draw it, recycle the rest " +
    "(417.1/417.1.a/416.1.c); new Non-Board object (124.1); look-at expression (class B)",
});

// Fail loud at module load if the expression itself is not expressible.
lookAtCards(IVERN_NURTURER_LOOK);
lookAtCards(ORNN_BLACKSMITH_LOOK);

export const IvernNurturer: CardDefinition = {
  entityId: IVERN_NURTURER_ENTITY_ID,
  name: "Ivern - Nurturer",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "look-deck", "reveal", "recycle", "buff"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-051-219 — When you play me or when I hold, look at the top 3 " +
    "cards of your Main Deck. You may reveal a Unit and draw it. Recycle the rest. " +
    "Then if you revealed a Bird, Cat, Dog, or Poro, do this: Buff a friendly unit. " +
    "383.4.d / 425.1.a.1 / 359.3.e.14 / 388.1-2 / 355.5.b / 427.1.b.",
  resolve: () => {},
  triggeredAbilities: [
    lookAtTriggeredAbility(IVERN_NURTURER_LOOK, "played", "Ivern - Nurturer"),
    lookAtTriggeredAbility(IVERN_NURTURER_LOOK, "held", "Ivern - Nurturer"),
    {
      when: "reflexive", targets: [friendlyUnit], effects: [{ op: "buff", target: friendlyUnit }],
      ruleBasis: "core-20261009: 388.1 / 355.5.b / 427.1.b — choose and Buff a friendly unit.",
    },
  ],
};

export const OrnnBlacksmith: CardDefinition = {
  entityId: ORNN_BLACKSMITH_ENTITY_ID,
  name: "Ornn - Blacksmith",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "look-deck", "recycle"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: sfd-058-221 — When you play me or when I hold, look at the top 4 " +
    "cards of your Main Deck. You may reveal a Gear and draw it. Then recycle the rest.",
  resolve: () => {},
  triggeredAbilities: [
    lookAtTriggeredAbility(ORNN_BLACKSMITH_LOOK, "played", "Ornn - Blacksmith"),
    lookAtTriggeredAbility(ORNN_BLACKSMITH_LOOK, "held", "Ornn - Blacksmith"),
  ],
};

export const LOOK_AT_CARD_DEFINITIONS: readonly CardDefinition[] = Object.freeze([
  IvernNurturer,
  OrnnBlacksmith,
]);

/**
 * Production registration — called once from `cards-real.ts` BEFORE
 * `registerP0a("default")`, so the real definitions win over the printed
 * NOT_IMPLEMENTED stubs (registerP0a skips already-implemented ids).
 */
export function registerLookAtCardDefinitions(): void {
  for (const def of LOOK_AT_CARD_DEFINITIONS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
}
