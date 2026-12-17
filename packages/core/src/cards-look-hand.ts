/**
 * Round 32 Stream D — the first REAL Look-hand consumer.
 *
 * Sabotage — ogn-156-298 (Origins #156, Uncommon, Chaos). Spell.
 * Printed text: "Choose an opponent. They reveal their hand. Choose a non-unit
 * card from it, and recycle that card."
 *
 * Rule evidence (Core Rules 2026-07-16):
 *  - 108.7.c / 128.4: a hand is Private; only its owner may read its faces.
 *  - 425.1 / 425.1.b: Revealing presents the cards to ALL players and does
 *    nothing else beyond making them temporarily known.
 *  - 424.1.a.2: revealed cards stay in their zone (the hand).
 *  - 424.1.a.3: with no stated duration, the Reveal lasts until this spell's
 *    resolution finishes — so the grant is closed at the end of `resolve`.
 *  - 425.3.a / 424.3.a.1: "reveal their hand" = every card present at that
 *    moment; cards added later never become revealed.
 *  - 425.4: while Revealed, a card may be further manipulated/accessed. This
 *    is a SEPARATE permission from viewing — `HAND_ACCESS_RULES` keeps
 *    "public-reveal" (reads faces, no selection/move) apart from the effect's
 *    own selection, which is what makes the choice legal here.
 *  - 417.1 / 417.1.a / 416.1.c: Recycling puts the card on the bottom of the // RULE-DELETED-IN-1.5: 待语义复核
 *    owner's own Main Deck.
 *  - 128.6: an effect may not compel a player to act on Private cards by type;
 *    here the OWNER reveals (they are not forced to choose), and the choosing
 *    player sees only what the Reveal made public.
 *
 * ── The chain (authorize → view → choose → clean up) ─────────
 * `CardDefinition.handChoice` declares the filter. `timing.ts` opens the
 * Reveal with `look-hand.ts::openHandChoiceReveal` and pauses in
 * `GameState.pendingHandChoice`. `actions.ts` accepts ONLY `chooseHandCard`
 * while paused, enumerating the eligible cards through
 * `look-hand.ts::handChoiceCandidates` (which is a read of the same access
 * boundary, not a second copy of it). On the answer, this `resolve` moves the
 * chosen card and closes the grant.
 *
 * No opponent hand content is exposed outside the Reveal: the pause stores the
 * reveal id and player ids only, the chosen card is never logged by id/name,
 * and `PlayerObservation` keeps exposing nothing beyond the open Reveal.
 *
 * Scope: the hand-Reveal consumers. Sabotage, Mindsplitter, Insightful
 * Investigator, Ashe Focused and Decree of Strength are registered (some only
 * through explicit `register*` functions); R57 adds the last two printed
 * consumers — Bone Skewer (choose a unit, forced play left out) and Scuttle
 * Crab (Deathknell reveal, facedown look left out).
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import type { HandChoiceDestination, HandChoiceSpec } from "./look-hand.js";
import { addXpEffect, drawCards } from "./effects.js";
import { playForcedHandUnit } from "./reveal-play.js";
import { stunUnit } from "./stun.js";
import { findBoardCard } from "./gear.js";
import { canPayAdditionalXp, payAdditionalXp } from "./additional-cost.js";
import { drawWithBurnOut } from "./burnout.js";
import { deathknellAbility } from "./cards-deathknell.js";
import { openFacedownViewGrant } from "./facedown-view.js";
import {
  closeHandChoiceReveal,
  closeHandReveal,
  handChoiceSpecFor,
  isHandRevealActive,
  moveChosenCardTo,
  openHandReveal,
  revealedHandsView,
  resolveChosenHandMove,
} from "./look-hand.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

/** R53: the declared destination of the item's hand choice (undefined = recycle). */
function handChoiceDestinationOf(item: ResolveContext["item"]): HandChoiceDestination | undefined {
  return handChoiceSpecFor(item)?.destination;
}

export const SABOTAGE_ENTITY_ID = "Sabotage::Spell";

/** Cast cost verified from the pinned snapshot: 1 Energy, 1 Body Power. */
export const SABOTAGE_COST = Object.freeze({ energy: 1, powerAmount: 1, powerDomain: "Body" });

/**
 * Move the chosen card from the owner's hand to the bottom of the owner's Main
 * Deck (417.1 / 417.1.a / 416.1.c) as a NEW Non-Board object (124.1). // RULE-DELETED-IN-1.5: 待语义复核
 *
 * The engine's deck-top convention is the LAST array element, so the bottom is
 * the FRONT of `mainDeck` (same representation as `recycle.ts`).
 *
 * @throws Error when the card is no longer in that hand — a state/validation
 *         divergence must fail loud, never silently recycle something else.
 */
export function recycleChosenHandCard(
  state: GameState,
  ownerId: PlayerId,
  instanceId: string,
  destination?: HandChoiceDestination,
): CardInstance {
  // R52: shared movement path; no destination = recycle (417.1.a).
  // R53: resolve now passes `spec.destination` through (undefined = recycle).
  return moveChosenCardTo(state, ownerId, instanceId, destination);
}

export const MINDSPLITTER_ENTITY_ID = "Mindsplitter::Unit";

/**
 * Mindsplitter — ogn-192-298 (Origins #192, Rare, Chaos). Unit, 7 Energy,
 * 2 Chaos Power, 7 Might.
 * Printed text: "When you play me, choose an opponent. They reveal their hand.
 * Choose a card from it, and they discard that card."
 * 383.4.a "When you play me"; 425.3.a/425.4 reveal + choose any card; the owner
 * discards = Trash (destination "trash").
 */
export const MINDSPLITTER_HAND_CHOICE: HandChoiceSpec = {
  description: "a card from the revealed hand",
  owner: "opponent",
  isEligible: () => true,
  destination: "trash",
  ruleBasis:
    "425.1/425.3.a reveal the hand; 425.4 choose any revealed card; the owner " +
    "discards it (Trash); 108.7.c/128.4 privacy stays with the owner",
};

export const Mindsplitter: CardDefinition = {
  entityId: MINDSPLITTER_ENTITY_ID,
  name: "Mindsplitter",
  cardType: "Unit",
  cost: { energy: 7, powerAmount: 2, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "sequential-instructions"],
  supportNotes: [],
  ruleBasis:
    "ogn-192-298; 383.4.a 'When you play me'; 425.3.a/425.4 reveal + choose a " +
    "card; owner discards it (Trash); 124.1 (new Non-Board object).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      handChoice: MINDSPLITTER_HAND_CHOICE,
      ruleBasis: "383.4.a / 425.4 — 'choose a card from it, and they discard that card.'",
      resolve: (ctx: ResolveContext) => {
        const ownerId = (1 - ctx.item.controllerId) as PlayerId;
        const chosen = ctx.item.handChoiceCardInstanceId;
        if (chosen !== undefined) {
          moveChosenCardTo(ctx.state, ownerId, chosen, MINDSPLITTER_HAND_CHOICE.destination);
          ctx.log(`Mindsplitter: player ${ownerId} discards the chosen card from their revealed hand`);
        } else {
          ctx.log("Mindsplitter: no card was revealed — nothing is discarded (425.4)");
        }
        // 424.1.a.3: the Reveal lasts until this resolution finishes.
        closeHandChoiceReveal(ctx.state, ctx.item.chainItemId);
      },
    },
  ],
};

export const INSIGHTFUL_INVESTIGATOR_ENTITY_ID = "Insightful Investigator::Unit";
const INVESTIGATOR_XP_COST = 2;

export const INVESTIGATOR_HAND_CHOICE: HandChoiceSpec = {
  optional: true,
  description: "a card from the revealed hand (pay 2 XP)",
  owner: "opponent",
  isEligible: () => true,
  // R55: "You may pay 2 XP to choose a card" — 422.3 (a cost must be // RULE-DELETED-IN-1.5: 待语义复核
  // completable) / 425.4 (with nothing payable the effect grants no
  // selection). Gating the whole list also stops the pause from opening.
  isPayable: (state, controllerId) =>
    canPayAdditionalXp(state, controllerId, INVESTIGATOR_XP_COST),
  destination: "trash",
  ruleBasis:
    "425.1/425.3.a reveal the hand; 425.4 choose any revealed card; the owner " +
    "discards it (Trash) and draws 1; 108.7.c/128.4 privacy stays with the owner",
};

/**
 * Insightful Investigator — unl-135-219 (Unleashed #135, Uncommon, Chaos). Unit,
 * 3 Energy, 3 Might. Printed: "When you play me, choose an opponent. They reveal
 * their hand. You may pay 2 XP to choose a card from their hand. If you do, they
 * discard that card and draw 1."
 * XP: answering chooseHandCard WITH a card = "pay 2 XP"; answering without one
 * declines. The XP is paid at resolution through `payAdditionalXp` (R49). The
 * offer cannot see XP (eligibility is card-only), so if the controller cannot
 * pay when a card is chosen, nothing is paid and nothing moves (rule-correct:
 * the "may pay" is impossible) — the choose action is merely over-offered.
 */
export const InsightfulInvestigator: CardDefinition = {
  entityId: INSIGHTFUL_INVESTIGATOR_ENTITY_ID,
  name: "Insightful Investigator",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "sequential-instructions"],
  supportNotes: [],
  ruleBasis:
    "unl-135-219; 383.4.a 'When you play me'; 425.3.a/425.4 reveal + choose; " +
    "pay 2 XP (R49 payAdditionalXp); owner discards (Trash) then draws 1 (431).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      handChoice: INVESTIGATOR_HAND_CHOICE,
      ruleBasis: "383.4.a / 425.4 — 'You may pay 2 XP to choose a card... they discard that card and draw 1.'",
      resolve: (ctx: ResolveContext) => {
        const ownerId = (1 - ctx.item.controllerId) as PlayerId;
        const chosen = ctx.item.handChoiceCardInstanceId;
        if (chosen === undefined) {
          ctx.log("Insightful Investigator: no card chosen — nothing is paid or discarded");
        } else if (!payAdditionalXp(ctx.state, ctx.item.controllerId, INVESTIGATOR_XP_COST)) {
          ctx.log("Insightful Investigator: cannot pay 2 XP — nothing is discarded");
        } else {
          moveChosenCardTo(ctx.state, ownerId, chosen, INVESTIGATOR_HAND_CHOICE.destination);
          drawCards(ctx.state, ownerId, 1, ctx.rng);
          ctx.log(`Insightful Investigator: player ${ownerId} discards the chosen card and draws 1`);
        }
        // 424.1.a.3: the Reveal lasts until this resolution finishes.
        closeHandChoiceReveal(ctx.state, ctx.item.chainItemId);
      },
    },
  ],
};

export const ASHE_FOCUSED_ENTITY_ID = "Ashe - Focused::Unit";

export const ASHE_HAND_CHOICE: HandChoiceSpec = {
  description: "a card from the revealed hand",
  owner: "opponent",
  isEligible: () => true,
  destination: "banish",
  returnOnOwnerHold: true,
  ruleBasis: "425.1/425.3.a reveal the hand; 425.4 choose a revealed card; banish it",
};

/**
 * Ashe - Focused — opp-169-219 / unl-169-219 (two printings, ONE definition;
 * Origins-style entity ids map by name). Unit, 5 Energy, 1 Order Power, 4 Might.
 * Printed: "When you play me, choose an opponent. They reveal their hand. Choose
 * a card revealed this way and banish it. When they hold, return it to their
 * hand (even if I'm no longer on the board)."
 */
export const AsheFocused: CardDefinition = {
  entityId: ASHE_FOCUSED_ENTITY_ID,
  name: "Ashe - Focused",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "sequential-instructions"],
  supportNotes: [],
  ruleBasis: "opp-169-219/unl-169-219, 383.4.a, 425.3.a, 391, 395",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      handChoice: ASHE_HAND_CHOICE,
      ruleBasis: "425.4 / 391 — Choose a card revealed this way and banish it. When they hold, return it to their hand.",
      resolve: resolveChosenHandMove,
    },
  ],
};

export function registerInsightfulInvestigator(): void {
  if (!hasCardDefinition(InsightfulInvestigator.entityId)) registerCard(InsightfulInvestigator);
}

export function registerAsheFocused(): void {
  if (!hasCardDefinition(AsheFocused.entityId)) registerCard(AsheFocused);
}

export const Sabotage: CardDefinition = {
  entityId: SABOTAGE_ENTITY_ID,
  name: "Sabotage",
  cardType: "Spell",
  // No [Action]/[Reaction] printed: default timing (310.1.a).
  timing: ["default"],
  cost: SABOTAGE_COST,
  // "Choose an opponent" targets a PLAYER; with exactly two players the choice
  // is forced, so it is not a card target and never enters targetInstanceIds.
  targets: [],
  requires: ["look-hand", "recycle", "sequential-instructions"],
  handChoice: {
    description: "a non-unit card from the revealed hand",
    owner: "opponent",
    // 148.2: Gear/Spell cards are non-Units. A hand can never hold a Rune.
    isEligible: (card) => card.cardType !== "Unit",
    ruleBasis:
      "425.1/425.3.a reveal the hand; 425.4 choose one revealed card; " +
      "108.7.c/128.4 privacy stays with the owner",
  },
  ruleBasis:
    "ogn-156-298; Choose an opponent (forced in a duel); 425.3.a (reveal every " +
    "card currently in the hand, 424.3.a.1 snapshot only); 425.4 (choose a " +
    "revealed card); 417.1/417.1.a/416.1.c (owner recycles to their own Main " +
    "Deck bottom); 124.1 (new Non-Board object); 355.8 (no card targets); " +
    "310.1.a (no Action/Reaction = default timing); 131.2 (1 Energy + 1 Chaos " +
    "Power). Printed: 'Choose an opponent. They reveal their hand. Choose a " +
    "non-unit card from it, and recycle that card.'",
  resolve: (ctx: ResolveContext) => {
    const ownerId = (1 - ctx.item.controllerId) as PlayerId;
    const chosen = ctx.item.handChoiceCardInstanceId;
    if (chosen === undefined) {
      // No eligible revealed card: the choice instruction is impossible
      // (425.4) and nothing is moved. The Reveal still ends with resolution.
      ctx.log("Sabotage: no non-unit card was eligible — nothing is recycled (425.4)");
      closeHandChoiceReveal(ctx.state, ctx.item.chainItemId);
      return;
    }
    recycleChosenHandCard(ctx.state, ownerId, chosen, handChoiceDestinationOf(ctx.item));
    // 424.1.a.3: the Reveal lasts until this resolution finishes.
    closeHandChoiceReveal(ctx.state, ctx.item.chainItemId);
    ctx.log(
      `Sabotage: player ${ownerId} recycles the chosen card from their revealed hand ` +
        `(1 card; 417.1.a / 416.1.c)`, // RULE-DELETED-IN-1.5: 待语义复核
    );
  },
};

export const DECREE_OF_STRENGTH_ENTITY_ID = "Decree of Strength::Spell";

/**
 * Decree of Strength — ven-085-166 (Vendetta #85, Rare, Body). Spell.
 * Printed text: "Choose an opponent. They reveal their hand and you choose a
 * Mind card from it. They recycle that card."
 * Cost from the pinned snapshot: 1 Energy, no Power.
 */
export const DecreeOfStrength: CardDefinition = {
  entityId: DECREE_OF_STRENGTH_ENTITY_ID,
  name: "Decree of Strength",
  cardType: "Spell",
  timing: ["default"],
  cost: Object.freeze({ energy: 1, powerAmount: 0, powerDomain: "Body" }),
  targets: [],
  requires: ["look-hand", "recycle", "sequential-instructions"],
  handChoice: {
    description: "a Mind card from the revealed hand",
    owner: "opponent",
    // A card's Domain list is printed data; any card carrying Mind qualifies.
    isEligible: (card) => card.domains.includes("Mind"),
    ruleBasis:
      "425.1/425.3.a reveal the hand; 425.4 choose one revealed Mind card; " +
      "108.7.c/128.4 privacy stays with the owner",
  },
  ruleBasis:
    "ven-085-166; Choose an opponent (forced in a duel); 425.3.a/425.4 reveal + " +
    "choose a Mind card; 417.1/417.1.a/416.1.c (owner recycles to their own Main " +
    "Deck bottom); 124.1 (new Non-Board object); 310.1.a (default timing); " +
    "131.2 (1 Energy).",
  resolve: (ctx: ResolveContext) => {
    const ownerId = (1 - ctx.item.controllerId) as PlayerId;
    const chosen = ctx.item.handChoiceCardInstanceId;
    if (chosen === undefined) {
      ctx.log("Decree of Strength: no Mind card was eligible — nothing is recycled (425.4)");
      closeHandChoiceReveal(ctx.state, ctx.item.chainItemId);
      return;
    }
    recycleChosenHandCard(ctx.state, ownerId, chosen, handChoiceDestinationOf(ctx.item));
    // 424.1.a.3: the Reveal lasts until this resolution finishes.
    closeHandChoiceReveal(ctx.state, ctx.item.chainItemId);
    ctx.log(
      `Decree of Strength: player ${ownerId} recycles the chosen Mind card from their ` +
        `revealed hand (1 card; 417.1.a / 416.1.c)`, // RULE-DELETED-IN-1.5: 待语义复核
    );
  },
};

// ─── R57: the last two printed hand-Reveal consumers ─────────

export const BONE_SKEWER_ENTITY_ID = "Bone Skewer::Spell";

/** unle-139-219: 2 Energy + 1 Chaos Power. */
export const BONE_SKEWER_COST = Object.freeze({ energy: 2, powerAmount: 1, powerDomain: "Chaos" });

/**
 * "You may choose a unit from it." 425.4 grants selection over the revealed
 * cards; the printed filter is Unit only (a revealed Spell/Gear is visible but
 * not chooseable). The chosen Unit does NOT change zones (424.1.a.2), which is
 * exactly what `destination: "hand"` encodes.
 */
export const BONE_SKEWER_HAND_CHOICE: HandChoiceSpec = {
  description: "a unit card from the revealed hand",
  owner: "opponent",
  isEligible: (card) => card.cardType === "Unit",
  // "You MAY choose a unit from it" — declining is legal (425.4).
  optional: true,
  destination: "hand",
  ruleBasis:
    "425.1/425.3.a reveal the hand; 425.4 choose a revealed Unit; 424.1.a.2 " +
    "the Unit stays in its owner's hand until the (unimplemented) forced play",
};

/**
 * Bone Skewer — unl-139-219 (Unleashed #139, Rare, Chaos). Spell, 2 Energy,
 * 1 Chaos Power. Printed: "[Hidden] Choose a battlefield. An opponent reveals
 * their hand. You may choose a unit from it. They play that unit to that
 * battlefield, ignoring any and all costs. When they do, [Stun] it."
 *
 * Implemented (R85): battlefield choice, Reveal, Unit-only selection, the forced
 *  play (owner plays the Unit free to that battlefield via the ordinary Unit
 *  placement with ignoreCosts) and the linked Stun. No Unit chosen/eligible =
 *  nothing happens; the Unit stays in hand then.
 *
 * Fully supported: the [Hidden] play mode is implemented by the Hidden Spell
 * slice (hidden.ts / play-from-hidden.ts / actions.ts::applyPlayFacedownSpell,
 * rules 107.3.a-d / 422.4 / 811.1.b-c / 811.6), so this definition carries no
 * supportNotes.
 */
export const BoneSkewer: CardDefinition = {
  entityId: BONE_SKEWER_ENTITY_ID,
  name: "Bone Skewer",
  cardType: "Spell",
  // No [Action]/[Reaction] printed: default timing (310.1.a).
  timing: ["default"],
  cost: BONE_SKEWER_COST,
  // "Choose a battlefield" is a LOCATION choice (355.10.d), not a card target:
  // it rides on ChainItem.battlefieldChoice.
  targets: [],
  requiresBattlefieldChoice: true,
  requires: ["sequential-instructions", "forced-play"],
  facedownPlay: { unitPlayAtChosenField: true },
  handChoice: BONE_SKEWER_HAND_CHOICE,
  ruleBasis:
    "unl-139-219; 355.10.d battlefield location choice; 425.3.a/425.4 reveal the " +
    "opponent hand and choose a revealed Unit; the OWNER then plays that Unit to " +
    "the chosen battlefield ignoring all costs (forced-play; legality gate " +
    "actions.ts::forcedPlayRejection) and the played Unit is Stunned (423/424.1). " +
    "108.7.c/128.4 privacy stays with the owner. [Hidden] play mode: 107.3.a-d " +
    "Facedown Zone, 811.1.b/c/d play from facedown (base cost ignored) onto the " +
    "Chain, 811.6 the turn after, 422.4 reveal on zone change.",
  resolve: (ctx: ResolveContext) => {
    const ownerId = (1 - ctx.item.controllerId) as PlayerId;
    const chosen = ctx.item.handChoiceCardInstanceId;
    const battlefield = ctx.item.battlefieldChoice;
    // 424.1.a.3: the Reveal lasts until this resolution finishes.
    const closeReveal = () => closeHandChoiceReveal(ctx.state, ctx.item.chainItemId);
    if (chosen === undefined) {
      // "You may choose": no Unit eligible / none chosen — nothing is played.
      ctx.log("Bone Skewer: no Unit was chosen — nothing is played (425.4)");
      closeReveal();
      return;
    }
    closeReveal();
    if (battlefield === undefined) {
      ctx.log("Bone Skewer: no battlefield was chosen — nothing is played (355.10.d)");
      return;
    }
    const rejection = playForcedHandUnit(ctx.state, ctx.item, ownerId, chosen, battlefield);
    if (rejection !== undefined) {
      ctx.log(`Bone Skewer: forced play refused — ${rejection}`);
      return;
    }
    ctx.log(`Bone Skewer: player ${ownerId} plays the chosen Unit to battlefield ${battlefield}, ignoring all costs`);
    // "When they do, [Stun] it." — linked to the successful play. If the Unit
    // already left the Board, there is nothing to stun.
    const unit = findBoardCard(ctx.state, chosen);
    if (unit !== undefined && isUnitInstance(unit)) {
      stunUnit(ctx.state, chosen, appliedByItem(ctx.item));
      ctx.log("Bone Skewer: the played Unit is Stunned (424.1)");
    }
  },
};

export const SCUTTLE_CRAB_ENTITY_ID = "Scuttle Crab::Unit";

/** Deterministic reveal id for the Deathknell Reveal (replay-stable). */
export function scuttleCrabRevealId(chainItemId: string): string {
  return `scuttle-crab:${chainItemId}`;
}

/**
 * Open the Deathknell hand Reveal (425.3.a) for the opponent of `item`'s
 * controller. Exposed so the reveal-only clause can be checked (and closed)
 * independently of the facedown-look permission, which is a separate seam.
 * Idempotent for the same chain item, so a resumed resolution never reopens.
 */
export function openScuttleCrabReveal(state: GameState, item: { chainItemId: string; entityId: string; controllerId: PlayerId }): string {
  const ownerId = (1 - item.controllerId) as PlayerId;
  const revealId = scuttleCrabRevealId(item.chainItemId);
  if (!isHandRevealActive(state, revealId)) {
    openHandReveal(state, {
      revealId,
      ownerId,
      sourceEffectId: item.entityId,
    });
  }
  return revealId;
}

/** Deterministic grant id for the Deathknell facedown-view permission (replay-stable). */
export function scuttleCrabFacedownGrantId(chainItemId: string): string {
  return `scuttle-crab-facedown:${chainItemId}`;
}

/**
 * Scuttle Crab — unl-053-219 (Unleashed #53, Rare, Calm). Unit, 2 Energy,
 * 0 Power, 0 Might. Printed: "(Units with 0 Might can conquer and hold.)
 * When you play me, draw 1. [Deathknell] Choose an opponent. They reveal their
 * hand. You can look at their facedown cards this turn. Gain 1 XP."
 *
 * FULL. Every clause has an implementation:
 *  - "When you play me, draw 1" — 431 Burn Out via drawWithBurnOut.
 *  - [Deathknell] frame (382-383) with the opponent forced to be the other player.
 *  - "They reveal their hand" — 425.3.a snapshot via openScuttleCrabReveal,
 *    closed when the ability finishes (424.1.a.3).
 *  - "You can look at their facedown cards this turn" — a PERSISTENT, viewer-
 *    scoped, turn-scoped permission (`openFacedownViewGrant`, facedown-view.ts).
 *    It is NOT a Reveal: it widens exactly the controller's observation of that
 *    opponent's facedown cards for the rest of the turn, then expires (317.2.c).
 *    Choosing/moving a facedown card remains forbidden (425.4).
 *  - "Gain 1 XP" — addXpEffect (728).
 */
export const ScuttleCrab: CardDefinition = {
  entityId: SCUTTLE_CRAB_ENTITY_ID,
  name: "Scuttle Crab",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "draw", "xp", "sequential-instructions", "persistent-permission"],
  supportNotes: [],
  ruleBasis:
    "unl-053-219; 383.4.a 'When you play me, draw 1' (431 Burn Out); " +
    "[Deathknell] (382-383 'When I die'); 355.5/425.3.a 'Choose an opponent. " +
    "They reveal their hand.'; 424.1.a.3 reveal ends with the ability; " +
    "129.4/811.6.a + 317.2.c 'You can look at their facedown cards this turn' " +
    "(viewer-scoped persistent permission, expired at end of turn); 425.4 " +
    "looking is not selecting; 728 Gain 1 XP.",
  // A Unit is not a spell: its printed text is Triggered Abilities.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis: "383.4.a / 431 — 'When you play me, draw 1.'",
      resolve: (ctx: ResolveContext) => {
        drawWithBurnOut(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log(`Scuttle Crab: controller ${ctx.item.controllerId} draws 1`);
      },
    },
    deathknellAbility(
      (ctx) => {
        const ownerId = (1 - ctx.item.controllerId) as PlayerId;
        const revealId = openScuttleCrabReveal(ctx.state, ctx.item);
        const snapshot = revealedHandsView(ctx.state).find((r) => r.revealId === revealId);
        // "You can look at their facedown cards this turn": a grant, not a
        // Reveal. It survives this resolution (persistent) and dies in 317.2.c.
        const grant = openFacedownViewGrant(ctx.state, {
          grantId: scuttleCrabFacedownGrantId(ctx.item.chainItemId),
          viewerId: ctx.item.controllerId,
          ownerId,
          sourceEntityId: ctx.item.entityId,
        });
        ctx.log(
          `Scuttle Crab: Deathknell — player ${ownerId} reveals their hand ` +
            `(${snapshot?.cards.length ?? 0} card(s)); controller ` +
            `${ctx.item.controllerId} may look at their facedown cards this turn (grant ${grant.grantId})`,
        );
        // 424.1.a.3: the hand Reveal lasts until this ability finishes.
        closeHandReveal(ctx.state, revealId);
        addXpEffect(ctx.state, ctx.item.controllerId, 1);
        ctx.log(`Scuttle Crab: controller ${ctx.item.controllerId} gains 1 XP`);
      },
      "382-383 [Deathknell] — 'Choose an opponent. They reveal their hand. " +
        "You can look at their facedown cards this turn. Gain 1 XP.'",
    ),
  ],
};

export function registerBoneSkewer(): void {
  if (!hasCardDefinition(BoneSkewer.entityId)) registerCard(BoneSkewer);
}

export function registerScuttleCrab(): void {
  if (!hasCardDefinition(ScuttleCrab.entityId)) registerCard(ScuttleCrab);
}

/**
 * R53: Mindsplitter is deliberately NOT part of `registerLookHandCards()` —
 * admitting it changes the 161-definition registry census / coverage counts
 * (owner-controlled, see docs). Call this explicitly once the census is bumped.
 */
export function registerMindsplitter(): void {
  if (!hasCardDefinition(Mindsplitter.entityId)) {
    registerCard(Mindsplitter);
  }
}

export function registerLookHandCards(): void {
  if (!hasCardDefinition(Sabotage.entityId)) {
    registerCard(Sabotage);
  }
  if (!hasCardDefinition(DecreeOfStrength.entityId)) {
    registerCard(DecreeOfStrength);
  }
  // B1 (deck-blockers): Scuttle Crab registered here (census pins NOT bumped).
  if (!hasCardDefinition(ScuttleCrab.entityId)) {
    registerCard(ScuttleCrab);
  }

}

registerLookHandCards();

// R76/H1: the two zero-gap look-hand consumers. Their definitions were written in
// R53 but left unregistered pending a census bump; R76 bumps the census and the
// derived assertions together.
registerMindsplitter();
registerInsightfulInvestigator();
