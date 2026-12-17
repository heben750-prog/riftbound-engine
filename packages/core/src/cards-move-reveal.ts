/**
 * R85 SLOT=`move-reveal` — the FIRST production consumer of the deck-Reveal
 * slice (`look-hand.ts::openDeckReveal` / `revealedDecksView` / `closeDeckReveal`).
 *
 * Card implemented here:
 *
 *   Apprentice Smith  sfd-041-221  (Spiritforged #041, Uncommon, Calm)
 *       Unit — 2 Energy, 0 Power, 2 Might.
 *       "When I move, reveal the top card of your Main Deck. If it's a gear,
 *        draw it. Otherwise, recycle it."
 *
 * Rule basis
 * ──────────
 *  - 383.1 / 383.4 — "When I move" is a Triggered Ability naming the `moved`
 *    event (144/355.4). A Recall (458.1) is NOT a Move and never produces the
 *    event, so the trigger cannot fire from one. The `moved` shape is matched
 *    by `triggers.ts::conditionFulfilled` against the completing Move of THIS
 *    source instance.
 *  - 425.1 / 425.3.a — a Reveal is presented to ALL players; the revealed set
 *    is a SNAPSHOT taken when the Reveal opens. Here it is exactly one card:
 *    the top card of the controller's Main Deck (`mainDeck` top = last array
 *    element).
 *  - 425.1.a.3 / 424.1.a.3 — with no stated duration the Reveal lasts until
 *    the resolving ability finishes. `closeDeckReveal` is therefore called
 *    LAST, in a `finally`, so a throwing branch can never leave a stale open
 *    Reveal in persisted state.
 *  - "If it's a gear, draw it" — the revealed card goes to its OWNER's hand
 *    (107.6.f). Because the revealed card IS the top card, this is the ordinary
 *    draw path (`drawCards` → 431 Burn Out) and the drawn card is that very
 *    card. No extra RNG is consumed: only a Burn Out (which cannot happen here,
 *    the card is known to be in the deck) would draw.
 *  - "Otherwise, recycle it" — Recycle (417.1/417.1.a/417.1.c) puts
 *    the Main Deck card on the BOTTOM of its owner's Main Deck, deterministic
 *    for a single card (417.5 only randomizes 2+ simultaneous cards).
 *
 * Why a dedicated module
 * ──────────────────────
 * `cards-r80-misc.ts` was "no new engine capability" by construction; this card
 * is the first caller of the deck-Reveal slice, so it gets its own module and
 * its own registration guard, exactly like every later batch module.
 *
 * Registration is deliberately NOT performed at import time: `index.ts` calls
 * `registerMoveRevealCards()`, so importing this module cannot move the global
 * registry for untouched tests.
 */
import { clearEmpowerStacks } from "./empower-stacks.js";
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { clearMarkedDamage, drawCards } from "./effects.js";
import { closeDeckReveal } from "./look-hand.js";
import { revealFromDeck } from "./reveal-from-deck.js";
import type { GameState, PlayerId } from "./types.js";

// ─── Apprentice Smith ───────────────────────────────────────

export const APPRENTICE_SMITH_ENTITY_ID = "Apprentice Smith::Unit";

/** Deterministic reveal id (replay-stable; 108.7.d: never a fresh random id). */
export function apprenticeSmithRevealId(chainItemId: string): string {
  return `apprentice-smith:${chainItemId}`;
}

/**
 * Resolve the printed clause for the player who controls the moved Unit.
 * `playerId` is `chainItem.controllerId` — 383.3.a: a Triggered Ability acts for
 * the player who controls its source.
 */
export function resolveApprenticeSmithMove(
  ctx: ResolveContext,
  playerId: PlayerId,
): void {
  const { state } = ctx;
  const deck = state.players[playerId].mainDeck;
  const top = deck[deck.length - 1];
  if (top === undefined) {
    // 417.4: an instruction to Recycle must Recycle as many as possible — here
    // there is nothing to reveal. A Reveal of an empty deck reveals nothing.
    ctx.log(`Apprentice Smith: player ${playerId}'s Main Deck is empty — nothing revealed`);
    return;
  }

  const revealId = apprenticeSmithRevealId(ctx.item.chainItemId);
  // 425.1 / 425.3.a: snapshot = this one card, top-first.
  const record = revealFromDeck(state, {
    revealId,
    revealingPlayerId: playerId,
    ownerId: playerId,
    sourceEntityId: ctx.item.entityId,
    zone: "mainDeck",
    cardInstanceIds: [top.instanceId],
  });
  try {
    if (!record.cardInstanceIds.length) return;
    if (top.cardType === "Gear") {
      // 107.6.f: the revealed card is drawn by (and into) its owner's hand.
      // The top card is known present, so this consumes no RNG and cannot
      // Burn Out; the 431 path is kept for uniformity with every other draw.
      drawCards(state, playerId, 1, ctx.rng);
      ctx.log(`Apprentice Smith: revealed gear ${top.instanceId} — drawn by player ${playerId}`);
    } else {
      // 417.1.a / 417.1.c: bottom of its OWNER's Main Deck.
      const index = deck.indexOf(top);
      if (index >= 0) deck.splice(index, 1);
      top.zone = "mainDeck";
      top.battlefieldIndex = undefined;
      top.attachedToInstanceId = undefined;
      clearMarkedDamage(top);
      top.modifiers = [];
      top.buffs = 0;
      top.exhausted = false;
      top.stunned = false;
      clearEmpowerStacks(top);
      top.hidden = false;
      top.controllerId = top.ownerId;
      deck.unshift(top); // bottom = front of the array
      ctx.log(
        `Apprentice Smith: revealed non-gear (${top.cardType}) ${top.instanceId} — recycled to player ${playerId}'s deck bottom`,
      );
    }
  } finally {
    // 425.1.a.3 / 424.1.a.3: the Reveal ends with the resolving ability.
    closeDeckReveal(state, revealId);
  }
}

export const ApprenticeSmith: CardDefinition = {
  entityId: APPRENTICE_SMITH_ENTITY_ID,
  name: "Apprentice Smith",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "move", "reveal", "draw"],
  supportNotes: [],
  ruleBasis:
    "sfd-041-221; 'When I move, reveal the top card of your Main Deck. If it's " +
    "a gear, draw it. Otherwise, recycle it.' — 383.1/383.4 (moved event; a " +
    "Recall 458.1 is not a Move), 425.1/425.3.a (Reveal + snapshot), " +
    "425.1.a.3/424.1.a.3 (Reveal ends with the ability), 431 (draw), " +
    "417.1/417.1.a/417.1.c (Recycle to the owner's Main Deck bottom).",
  // A Unit is not a spell: its printed text is a Triggered Ability.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "moved",
      ruleBasis:
        "383.4 — 'When I move, reveal the top card of your Main Deck. If it's " +
        "a gear, draw it. Otherwise, recycle it.' (425.3.a, 431, 417.1.a)",
      resolve: (ctx: ResolveContext) =>
        resolveApprenticeSmithMove(ctx, ctx.item.controllerId),
    },
  ],
};

const DEFINITIONS: readonly CardDefinition[] = Object.freeze([ApprenticeSmith]);

export function registerMoveRevealCards(): void {
  for (const definition of DEFINITIONS) {
    if (!hasCardDefinition(definition.entityId)) registerCard(definition);
  }
}
