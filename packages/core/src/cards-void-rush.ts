/**
 * Void Rush (sfd-188-221, Epic Signature Spell, Fury + Order, 2 Energy + 1 Power).
 *
 * Official errata SFERRATA-20260113-15 (supersedes the 20260909 snapshot text
 * "You may play one of them … Draw any you did not play this way"):
 *
 *   "Reveal the top 2 of your Main Deck. You may banish one, then play it,
 *    reducing its cost by [2]. Draw any you didn't banish."
 *
 * Rule basis (core-20261009): 425.1 / 425.3.a (Reveal = snapshot of the top cards),
 * 424.1.a.3 (Reveal ends with the resolving ability), 428.1/428.2 (Banish, owner
 * routing), 131.2.a (a cost never goes below 0), 356/357 (pay costs), 432.1.c (short
 * deck: no Burn Out when revealing), 432 (draw).
 *
 * Semantics pinned by the ruling:
 *  - fewer than 2 cards: reveal what exists, no Burn Out; 0 cards: nothing happens, no pause.
 *  - the draw criterion is "banished", NOT "played": a banished card that cannot be
 *    paid / has no legal play stays in Banishment and is NOT drawn; a banished card that
 *    is later Countered is not drawn either.
 *  - the cards that were not banished are drawn top-first; they are ordinary draws of
 *    cards that really are on top, so the 432.1.a over-draw never applies.
 *  - the cost reduction is 2 Energy, floored at 0; Power is not reduced.
 *  - the play is NOT a free play: the reduced cost is paid (`actions.ts::revealPlayCostFor`
 *    / `payRevealPlayCost`).
 *
 * Execution shape (dedicated pause, no generic resolveChoice): see `reveal-play.ts`.
 * First pass: openDeckReveal + `pendingRevealPlay`, then `DiscardPauseSignal`.
 * Resume pass: banish → pay & play (attempt) → draw the unbanished → close the Reveal (finally).
 */
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { CardInstance, PlayerId } from "./types.js";
import { closeDeckReveal } from "./look-hand.js";
import { revealFromDeck } from "./reveal-from-deck.js";
import { drawCards, moveCardToZone } from "./effects.js";
import { DiscardPauseSignal } from "./discard.js";
import { freePlayBanished, freePlayBlocker } from "./cards-blind-fury.js";
import { beginRevealPlay, electGrantedPlay, remainingAfterRevealedPlay, REVEAL_PLAY_ENERGY_REDUCTION, revealPlayRevealId } from "./reveal-play.js";
import { payRevealPlayCost, revealPlayCostFor } from "./actions.js";
import { playSelectedBanishedCard } from "./cards-reksai-reveal.js";

export const VOID_RUSH_ENTITY_ID = "Void Rush::Spell";

/** Resume pass: carry out the controller's answer. The Reveal is closed LAST, on every path. */
function settleRevealPlay(ctx: ResolveContext, playerId: PlayerId, revealId: string, answer: string | null): void {
  const { state } = ctx;
  const player = state.players[playerId];
  try {
    const remaining = remainingAfterRevealedPlay(state, ctx.item, revealId);
    if (remaining) {
      if (remaining.length) drawCards(state, playerId, remaining.length, ctx.rng);
      return;
    }
    const record = (state.deckReveals ?? []).find((r) => r.revealId === revealId);
    if (record === undefined) {
      throw new Error(`Void Rush: reveal ${revealId} is not open on the resuming pass (engine defect)`);
    }
    // Snapshot order = top-first; every revealed card is still in the deck (nothing ran while paused).
    const revealed: CardInstance[] = record.cardInstanceIds.map((id) => {
      const card = player.mainDeck.find((c) => c.instanceId === id);
      if (card === undefined) {
        throw new Error(`Void Rush: revealed card ${id} is not in player ${playerId}'s Main Deck (engine defect)`);
      }
      return card;
    });

    let chosen: CardInstance | undefined;
    if (answer !== null) {
      chosen = revealed.find((c) => c.instanceId === answer);
      if (chosen === undefined) {
        throw new Error(`Void Rush: answered card ${answer} is not in the reveal (validation/apply divergence)`);
      }
      // 428.1 / 428.2: banish it (owner-routed).
      moveCardToZone(state, chosen, "banishment", { banishSource: VOID_RUSH_ENTITY_ID });
      ctx.log(`Void Rush: banished ${chosen.instanceId} into player ${chosen.ownerId}'s Banishment (428.1)`);
    } else {
      ctx.log("Void Rush: no revealed card is banished");
    }

    // "then play it, reducing its cost by [2]" — paid, floor 0, Power untouched.
    // Errata order: banish -> play (attempt) -> draw the unbanished. A failed payment does not
    // skip the draw: the chosen card stays in Banishment and the rest is still drawn.
    const instruction = { from: "banishment", destination: "ordinary", energyReduction: REVEAL_PLAY_ENERGY_REDUCTION } as const;
    if (chosen && freePlayBlocker(state, chosen, playerId) !== undefined) {
      playSelectedBanishedCard(ctx, chosen, instruction);
    } else if (chosen && !electGrantedPlay(state, ctx.item, chosen, instruction)) {
      const cost = revealPlayCostFor(state, chosen, playerId, REVEAL_PLAY_ENERGY_REDUCTION);
      const receipt: import("./types.js").PlayPaymentReceipt = [];
      if (!payRevealPlayCost(state, playerId, chosen, cost, receipt)) {
        ctx.log(
          `Void Rush: cannot pay ${cost.energy} Energy + ${cost.powerAmount} ${cost.powerDomain} Power for ` +
            `${chosen.instanceId} — the play fails; it stays in Banishment and is not drawn`,
        );
      } else {
        freePlayBanished(ctx, chosen, playerId, {
          paid: { energy: cost.energy, powerAmount: cost.powerAmount + (cost.surchargePower ?? 0) },
          paymentReceipt: receipt, sourceLabel: "Void Rush",
        });
      }
    }

    // "Draw any you didn't banish" — top-first; each one must really be on top at its turn.
    for (const card of revealed) {
      if (card === chosen) continue;
      const top = player.mainDeck[player.mainDeck.length - 1];
      if (top !== card) {
        throw new Error(`Void Rush: ${card.instanceId} is not on top of the Main Deck when drawn (engine defect)`);
      }
      drawCards(state, playerId, 1, ctx.rng);
      ctx.log(`Void Rush: drew ${card.instanceId} (not banished)`);
    }
  } finally {
    // 424.1.a.3
    if (state.pendingRevealPlay?.chainItemId !== ctx.item.chainItemId) closeDeckReveal(state, revealId);
  }
}

export const VoidRush: CardDefinition = {
  entityId: VOID_RUSH_ENTITY_ID,
  name: "Void Rush",
  cardType: "Spell",
  // Signature Fury + Order: each Power point may come from either Domain (135.2.e.6.c).
  cost: { energy: 2, powerAmount: 1, powerDomain: "Fury", powerDomains: ["Fury", "Order"] },
  targets: [] as TargetSpec[],
  requires: ["reveal", "banish", "draw"],
  // S16: public child Gear/Spell payments, Repeat, multi-card Unit discard and
  // cost-waiver cases cover the current executable forms (CR 356 / 423.3).
  supportNotes: [],
  ruleBasis:
    "core-20261009: sfd-188-221 (errata SFERRATA-20260113-15); 'Reveal the top 2 of your Main Deck. You may " +
    "banish one, then play it, reducing its cost by [2]. Draw any you didn't banish.' — 425.1/425.3.a " +
    "(Reveal snapshot), 424.1.a.3 (Reveal ends with the ability), 428.1/428.2 (Banish), 131.2.a (cost floor 0), " +
    "356/357 (the reduced cost is paid), 432.1.c (short deck, no Burn Out). Draw criterion = banished, not played.",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const playerId = item.controllerId;
    const revealId = revealPlayRevealId(item.chainItemId, playerId);

    // Resume pass: the controller has answered.
    if (item.revealPlayAnswer !== undefined) {
      settleRevealPlay(ctx, playerId, revealId, item.revealPlayAnswer.instanceId);
      return;
    }

    // First pass. 432.1.c / 417.4: a short deck reveals what it has; an empty one reveals nothing.
    const deck = state.players[playerId].mainDeck;
    const top: CardInstance[] = [];
    for (let i = deck.length - 1; i >= 0 && top.length < 2; i--) top.push(deck[i]!);
    if (top.length === 0) {
      ctx.log("Void Rush: Main Deck is empty — nothing revealed, no choice (425.3)");
      return;
    }
    const record = revealFromDeck(state, {
      revealId,
      revealingPlayerId: playerId,
      ownerId: playerId,
      sourceEntityId: item.entityId,
      zone: "mainDeck",
      cardInstanceIds: top.map((c) => c.instanceId),
    });
    if (!record.cardInstanceIds.length) { closeDeckReveal(state, revealId); return; }
    beginRevealPlay(state, item.chainItemId, playerId, revealId, item.entityId, { banishThenPlay: true });
    ctx.log(
      `Void Rush: player ${playerId} revealed ${top.filter(card => record.cardInstanceIds.includes(card.instanceId)).map((c) => `${c.entityId} (${c.instanceId})`).join(", ")} ` +
        `from the top of their Main Deck (425.3.a)`,
    );
    throw new DiscardPauseSignal();
  },
};

export function registerVoidRush(): void {
  if (!hasCardDefinition(VoidRush.entityId)) registerCard(VoidRush);
}

registerVoidRush();
