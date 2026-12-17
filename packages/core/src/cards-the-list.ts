/**
 * The List (unl-138-219) - Gear, Chaos, 1 Energy.
 *
 * Printed text (cards-20260909 snapshot):
 *   "As you play this, name a tag. (For example, Miss Fortune, Demacia, and Poro
 *    are tags.) [Exhaust]: Give a unit with the named tag -2 [Might] this turn."
 *
 * Rules (core-20261009):
 *  - 759-763.1 (Naming): the tag must be on the 763.1 table; see named-tag.ts. The
 *    question is a mandatory play-time choice (355.1) answered BEFORE the Gear
 *    enters the Board; the answer is copied onto `CardInstance.namedTag` as it
 *    enters (actions.ts::applyPlayGear). Gear are played straight to the Board in
 *    this engine (no Chain Item for the card itself), so the answer rides the
 *    resumed play action, not a ChainItem.
 *  - 377.1/377.3 + 143.3: the ability is an Activated Ability with an [Exhaust]
 *    cost; it goes on the Chain, so the source may leave the Board before it
 *    resolves - the Chain Item still resolves (the effect needs no live source).
 *  - 355.9: "a unit" = any Unit on the Board, either player's (scope "any",
 *    location "board"); the tag filter reads the live source's `namedTag`.
 *  - 143.2.c: "-2 [Might] this turn" is a temporary modifier (effects.ts::modifyMight);
 *    two activations stack (-4). Might may go below 0 and kills at 143.2.b.
 *  - Two copies are independent: each has its own `namedTag`. A stolen Gear keeps its
 *    `namedTag` (control change never touches it).
 *
 * Tags: a unit's effective tags come from the ONE read primitive (`cardTagsOf`): printed
 * tags are written onto the Unit's `CardInstance.tags` by createGame (CardInfo.tags,
 * 479.1.b.1), merged with token/copy tags and the legacy printed table. A copy's Tags are
 * written and restored by copy.ts (M6a).
 *
 * P2-5: the dedicated gear.ts::gainControlOfGear path preserves namedTag;
 * public steal-and-activate evidence retires the obsolete Unit-only API note.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { findUnit, modifyMight } from "./effects.js";

export const THE_LIST_ENTITY_ID = "The List::Gear";

export const TheList: CardDefinition = {
  entityId: THE_LIST_ENTITY_ID,
  name: "The List",
  cardType: "Gear",
  cost: { energy: 1, powerAmount: 0, powerDomain: "Chaos" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Chaos" },
    equippable: false,
  },
  targets: [],
  // 759-763: "As you play this, name a tag" - mandatory (no "may"), one answer per play.
  playTimeChoices: [{ kind: "name-tag", id: "name-tag", optional: false }],
  // Vocabulary tokens only (mechanics.ts::IMPLEMENTED_MECHANICS). The name-a-tag play-time choice and the
  // tag filter are recorded in ruleBasis/supportNotes; they are not (yet) vocabulary members.
  requires: ["gear", "exhaust", "activated-ability", "temporary-modifier"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-138-219; 'As you play this, name a tag. [Exhaust]: Give a unit with the named tag -2 [Might] this turn.' - " +
    "759-763.1 (naming a tag; table), 355.1 (play-time choice), 377.1/377.3 (activated ability on the Chain), " +
    "143.3 ([Exhaust] cost), 355.9 (a unit on the Board), 143.2.c (-2 Might this turn).",
  resolve: () => {
    // A Gear runs no effect of its own when played; the named tag is recorded by the play path.
  },
};

let abilitiesRegistered = false;

/** Registers the activated ability (idempotent). */
export function registerTheListAbilities(): void {
  if (abilitiesRegistered || activatedAbilitiesOf(THE_LIST_ENTITY_ID).length > 0) return;
  abilitiesRegistered = true;
  registerActivatedAbilities(THE_LIST_ENTITY_ID, [
    {
      costExhaust: true,
      // 355.9 / 759-763: either player's unit that carries the tag named on THIS source.
      targets: [{ kind: "unit", scope: "any", location: "board", tagFilter: "named-tag" }],
      effectText: "Give a unit with the named tag -2 [Might] this turn.",
      resolve: (ctx) => {
        const targetId = ctx.targetInstanceIds?.[0];
        const target = targetId !== undefined ? findUnit(ctx.state, targetId) : undefined;
        // 359.3.e.5: a target that left the Board has nothing to give -2 to.
        if (!target || (target.zone !== "base" && target.zone !== "battlefield")) {
          ctx.log(`The List: target ${String(targetId)} is no longer a board unit - no effect (359.3.e.5)`);
          return;
        }
        // The source may have left the Board while this item waited on the Chain; the
        // ability still resolves (the printed effect needs no live source). The Might
        // modifier is attributed to the source instance for audit only.
        modifyMight(ctx.state, target.instanceId, -2, "untilEndOfTurn", THE_LIST_ENTITY_ID, ctx.instanceId);
        ctx.log(`The List: ${target.instanceId} gets -2 Might this turn (143.2.c)`);
      },
    },
  ]);
}

/** Idempotent global registration. */
export function registerTheListAll(): void {
  if (!hasCardDefinition(THE_LIST_ENTITY_ID)) registerCard(TheList);
  registerTheListAbilities();
}
