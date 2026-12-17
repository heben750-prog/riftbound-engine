/**
 * P1b-2a — two of the three clauses scoped for this slice (the third, Void Rush, is NOT
 * registered here; see the blocker note at the bottom of this header).
 *
 *  - Black Market#2 (rad-158-167, Uncommon Battlefield, RAD):
 *    "[A][A]: Draw 1. Each player may use this ability once on their turn (even if they don't
 *    control this battlefield)."
 *    A Battlefield has no CardInstance, so the ability is activated through the Battlefield
 *    pseudo-source id (`activated.ts::battlefieldAbilitySourceId`). `anyPlayerMayActivate` waives
 *    the controller check; the activator pays with their own runes and, as the controller of the
 *    resulting Chain Item, draws. `oncePerPlayerTurn` keeps one counter per
 *    (source object, player, turn) in `GameState.activatedUsesThisTurn`; the use is consumed when
 *    the costs are paid, so a Counter does not refund it. Each Black Market has its own source id
 *    (`battlefield-source:<index>`), so two Battlefields never share a counter. Timing is the
 *    default own-turn Main Phase of the ACTIVATOR (145.2 / 381).
 *    Registered in the RAD domain (opt-in via `registerRadCardDefinitions`), like Cosmic Vista.
 *
 *  - Lucian Purifier#1 (sfd-183-221, Rare Legend): "Your Equipment each give [Assault]."
 *    `CardDefinition.equipmentGrantsAssault` is read live by effects.ts::assaultValue: each attached
 *    Equipment controlled by the Legend's controller adds 1 Assault to its bearer (807.2 sums with
 *    printed Assault and with other Equipment); only the EQUIPMENT'S controller matters. Assault is
 *    +1 Might only while the bearer is an attacker (807.1.c), so a defender gets +0.
 *
 *  - [SUPERSEDED by the reveal-play slice: Void Rush is now implemented in cards-void-rush.ts / reveal-play.ts
 *    (errata SFERRATA-20260113-15, dedicated pendingRevealPlay pause). The paragraph below is the historical P1b-2a blocker note.]
 *  - Void Rush#3 — BLOCKER (not registered, no definition): "Reveal the top 2 cards of your Main
 *    Deck. You may play one of them, reducing its cost by [2]. Draw any you did not play this way."
 *    needs a mid-resolution PLAYER decision (which revealed card, whether to play it, its targets
 *    and payment) and a reveal-play-pay-then-draw continuation. The engine has no pause/answer
 *    action for a resolving spell that plays a card from the Revealed deck with a cost reduction
 *    (`pendingHandChoice` only moves a chosen card to a zone; Blind Fury plays one forced card
 *    ignoring cost). Faking it with an automatic choice would invent the player's decision
 *
 * Registration entry: `registerP1b2aDefinitions()` (global; Lucian) is called from cards-real.ts;
 * `registerP1b2aRad()` (Black Market) is called from `registerRadCardDefinitions()`.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard, registerBattlefieldCard } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { drawCards } from "./effects.js";

export const BLACK_MARKET_ENTITY_ID = "Black Market::Battlefield";
export const LUCIAN_PURIFIER_ENTITY_ID = "Lucian Purifier::Legend";

/**
 * Black Market — rad-158-167. The Battlefield definition is a metadata carrier (it is never
 * played or resolved); its printed Activated Ability lives in the activated-ability registry.
 */
export const BlackMarket: CardDefinition = {
  entityId: BLACK_MARKET_ENTITY_ID,
  name: "Black Market",
  cardType: "Battlefield",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Colorless" },
  targets: [],
  requires: ["activated-ability", "draw", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "rad-158-167; '[A][A]: Draw 1. Each player may use this ability once on their turn (even if they " +
    "don't control this battlefield).' — core-20261009: 377.1 / 203.1 (activated ability, cost paid on " +
    "activation), 145.2 / 381 (activator's own-turn Main Phase), 432 (draw). Per (source object, player, " +
    "turn) counter consumed when costs are paid (a later Counter does not refund it).",
  resolve: () => {},
};

/**
 * Lucian - Purifier — sfd-183-221 (Legend, Fury + Body). CardDefinition has no "Legend" cardType;
 * Legend-zone cards are typed "Other" (cards-p1a-entry-ready.ts::THE_EXILE).
 */
export const LucianPurifier: CardDefinition = {
  entityId: LUCIAN_PURIFIER_ENTITY_ID,
  name: "Lucian Purifier",
  cardType: "Other",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["continuous-effect", "assault"],
  equipmentGrantsAssault: 1,
  supportNotes: [],
  ruleBasis:
    "sfd-183-221; 'Your Equipment each give [Assault].' — core-20261009: 807.1.b / 807.2 (Assault Values " +
    "sum), 807.1.c (+1 [M] only while the bearer attacks), 818.3 / 435.4 (an attached Equipment, its " +
    "Top-Most Card), 174.8 (Legend static from the Legend Zone). Only the Equipment's controller " +
    "matters through a change of bearer control (718.5.f).",
  resolve: () => {},
};

/** Register the global P1b-2a definition (Lucian). Idempotent. */
export function registerP1b2aDefinitions(): void {
  if (!hasCardDefinition(LUCIAN_PURIFIER_ENTITY_ID)) registerCard(LucianPurifier);
}

/** Register Black Market (battlefield scope) and its Activated Ability. Idempotent. */
export function registerP1b2aRad(): void {
  if (!hasCardDefinition(BLACK_MARKET_ENTITY_ID)) registerBattlefieldCard(BlackMarket);
  if (activatedAbilitiesOf(BLACK_MARKET_ENTITY_ID).length === 0) {
    registerActivatedAbilities(BLACK_MARKET_ENTITY_ID, [
      {
        // [A][A]: two Power of any domain (the printed rainbow rune symbols).
        costPower: { amount: 2, domain: "Universal" },
        anyPlayerMayActivate: true,
        oncePerPlayerTurn: true,
        effectText: "Draw 1.",
        // "Draw 1" is read by the activator: the Chain Item's controller is the player who paid.
        resolve: (ctx) => {
          drawCards(ctx.state, ctx.playerId, 1, ctx.rng);
          ctx.log(`Black Market: player ${ctx.playerId} drew 1 card`);
        },
      },
    ]);
  }
}
