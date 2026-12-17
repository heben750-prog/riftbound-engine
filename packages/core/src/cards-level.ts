/**
 * Round 18 Stream A — the [Level N] static-Might branch.
 *
 * Rule 824: Level is a Dependent Keyword, formatted "[Level N][>] <Text>". It
 * is functionally short for "While you have N or more XP, this card gains
 * '<Text>'" (824.1.b.1). The Dependent Ability becomes Active as long as the
 * card's controller has N+ XP (824.1.c) and Inactive the moment they have less
 * (824.1.d) — a live gate, not a one-time trigger.
 *
 * SCOPE OF THIS STREAM (explicit):
 *   IMPLEMENTED — the static Might modifier branch only, through
 *                 CardDefinition.levelMight and effects.ts::effectiveMight().
 *   NOT IMPLEMENTED — the other Level branches: Level-gated [Deflect],
 *                 Level-gated [Ganking], Level-gated "I enter ready", and
 *                 Level-gated cost changes. This module must not be read as
 *                 "Level is fully implemented"; a card printing one of those
 *                 branches still needs its own gap recorded in `supportNotes`.
 *
 * The engine reads `levelMight` on every effectiveMight() call, so an XP gain
 * or loss is reflected immediately with no new action, phase or cached state.
 *
 * Cards are registered once at module load, in the same side-effect style as
 * cards-hunt.ts / cards-temporary.ts.
 */
import type { CardDefinition } from "./carddefs.js";
import { registerCard, hasCardDefinition, getCardDefinition } from "./carddefs.js";
import { huntScoreAbility } from "./cards-hunt.js";

/** Entity key shared with cards-real.ts (the existing Master Yi registration). */
const MASTER_YI_TEMPERED = "Master Yi Tempered::Unit";

/**
 * Targonian Visionary — unl-098-219. Unit (Body, Common).
 *
 * Data (verified against the print): 6 Energy, 0 Power, 6 Might, Domain Body.
 * Printed text: "[Level 11][>] I have +4 [M]. (While you have 11+ XP, get the
 * effect.)" — the ONLY printed clause, and it is a static Might modifier, so
 * it is fully covered by this stream's scope (supportNotes is empty).
 *
 * Might itself is a card characteristic supplied by CardData (CardInstance
 * .might), never part of CardDefinition; only the conditional +4 lives here.
 *
 * Rule basis: 824.1.b.1 ("While you have N or more XP, this card gains
 * '[Text]'"), 824.1.c (active while the controller has N+ XP), 824.1.d
 * (inactive below N), 143.2.c (Might modifiers). The XP threshold is inclusive.
 */
export const TargonianVisionary: CardDefinition = {
  entityId: "Targonian Visionary::Unit",
  name: "Targonian Visionary",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  levelMight: [{ atLeast: 11, amount: 4 }],
  // "xp" is the Level gate (PlayerState.xp); "buff"/effectiveMight is the
  // single Might computation that applies the bonus. Both are IMPLEMENTED
  // mechanics — this stream adds no new mechanic tag (the Level keyword's
  // other branches stay out of scope, see the module header).
  requires: ["level", "xp", "buff"],
  supportNotes: [],
  ruleBasis:
    "unl-098-219; [Level 11][>] I have +4 [M] — rules 824.1.b.1, 824.1.c, " +
    "824.1.d (inclusive 11+ XP gate), 143.2.c (Might modifier).",
  // A Unit is not a spell: playing it runs no effect of its own (mirrors the
  // other registered Unit definitions). The Level bonus is a static read.
  resolve: () => {},
};

/**
 * Master Yi Tempered — unl-113-219. Unit (Champion, Body, Rare).
 *
 * Data (verified against the cards-20260909 snapshot): 4 Energy, 0 Power,
 * 4 Might, Domain Body.
 * Printed text: "[Hunt 2] [Level 6][>] I have [Deflect] and [Ganking]."
 *
 * Round 19 Stream B note — this entity is ALREADY registered by
 * cards-real.ts (Round 10, Stream B), which is outside this stream's write
 * scope. A second registerCard would throw at module load. This module
 * therefore AUGMENTS the existing definition in place with the two Level
 * branches instead of re-registering it:
 *   - levelDeflect  → deflect.ts::levelDeflectValue (824 + 809)
 *   - levelGanking  → actions.ts::hasGanking (824 + 810)
 * and attaches the [Hunt 2] pair through the SHARED cards-hunt.ts factory.
 *
 * Batch K: the `supportNotes` (hunt-2 / level-6 / deflect / ganking) were audited
 * against real-action tests and cleared in cards-real.ts; behavior is unchanged.
 *
 * Rule basis: 824.1.b.1 / 824.1.c / 824.1.d (inclusive 6+ XP gate, live),
 * 809.1 (Deflect), 810 / 144.4.c (Ganking), 471.1 / 473.2.a / 383.4.c and
 * 471.2 / 473.2.b / 383.4.d ([Hunt 2] conquer/hold XP).
 */
export function augmentMasterYiTempered(): void {
  const def = getCardDefinition(MASTER_YI_TEMPERED);
  if (!def) return; // cards-real.ts not loaded: nothing to augment
  def.levelDeflect = [{ atLeast: 6, amount: 1 }];
  def.levelGanking = 6;
  // The Level branches are now backed by tested engine code; `xp` and
  // `triggered-ability` are the Hunt 2 dependencies.
  def.requires = ["xp", "triggered-ability"];
  def.triggeredAbilities = [
    huntScoreAbility("conquered", 2, "Master Yi Tempered"),
    huntScoreAbility("held", 2, "Master Yi Tempered"),
  ];
}

/**
 * Bandle Soldier — unl-151-219. Unit (Order, Common).
 *
 * Data (verified against the cards-20260909 snapshot): 4 Energy, 1 Power,
 * 5 Might, Domain Order. (The snapshot is authoritative: 4 Energy + 1 Order
 * Power, not a 0-Power Body cost.)
 * Printed text: "[Level 3][>] I enter ready. (While you have 3+ XP, get the
 * effect.)"
 *
 * At 3+ XP the Unit's entry state becomes READY; below it the ordinary
 * exhausted entry (143.4) applies. The gate is read at the moment the Unit
 * becomes a board object — this is an entry-STATE replacement, not a
 * post-entry "ready me" trigger (416.1), so no trigger machinery is involved
 * and no action/phase is added.
 *
 * Rule basis: 824.1.b.1 / 824.1.c / 824.1.d (inclusive 3+ XP gate), 143.4
 * (default exhausted entry).
 */
export const BandleSoldier: CardDefinition = {
  entityId: "Bandle Soldier::Unit",
  name: "Bandle Soldier",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  levelEntersReady: 3,
  requires: ["level", "xp"],
  supportNotes: [],
  ruleBasis:
    "unl-151-219; [Level 3][>] I enter ready — rules 824.1.b.1, 824.1.c, " +
    "824.1.d (inclusive 3+ XP gate), 143.4 (default exhausted entry).",
  // A Unit is not a spell: playing it runs no effect of its own. The entry
  // state is decided by the play path from levelEntersReady.
  resolve: () => {},
};

export function registerLevelCards(): void {
  if (!hasCardDefinition(TargonianVisionary.entityId)) {
    registerCard(TargonianVisionary);
  }
  if (!hasCardDefinition(BandleSoldier.entityId)) {
    registerCard(BandleSoldier);
  }
  augmentMasterYiTempered();
}

registerLevelCards();
