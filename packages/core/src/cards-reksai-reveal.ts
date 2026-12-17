import type { ResolveContext } from "./carddefs.js";
import { getCardDefinition } from "./carddefs.js";
import type { CardInstance, PlayerId } from "./types.js";
import { closeDeckReveal } from "./look-hand.js";
import { offerZonePlay } from "./reveal-play.js";
import { choicesForInstructedPlay, resolveInstructedPlay, type PlayInstruction } from "./play-instruction.js";
import { moveCardToZone } from "./effects.js";
import { recordRecycledCards } from "./occurrences.js";

/**
 * 417.1.a / 417.1.c: move the given cards to the bottom (array front) of the OWNER's Main Deck,
 * in the order given. Each must still be in that deck (validated by the caller).
 */
export function recycleToBottom(state: ResolveContext["state"], playerId: PlayerId, cards: readonly CardInstance[]): void {
  const deck = state.players[playerId].mainDeck;
  for (const card of cards) {
    const index = deck.indexOf(card);
    if (index < 0) throw new Error(`Reksai Void Burrower: ${card.instanceId} is not in the Main Deck (engine defect)`);
    deck.splice(index, 1);
    card.zone = "mainDeck";
    card.battlefieldIndex = undefined;
    card.attachedToInstanceId = undefined;
    card.exhausted = false;
    card.hidden = false;
    card.controllerId = card.ownerId;
  }
  // bottom = front of the array; keep the cards' relative order.
  deck.unshift(...cards);
}

export function recycleRevealRest(ctx: ResolveContext, playerId: PlayerId, rest: CardInstance[]): void {
  if (rest.length > 1 && !ctx.rng) throw new Error("Recycling multiple cards requires an RNG (417.5)");
  recycleToBottom(ctx.state, playerId, rest.length > 1 ? ctx.rng!.shuffle(rest) : rest);
  recordRecycledCards(ctx.state, playerId, rest.map(card => card.instanceId));
}

/**
 * Resume: banish, then attempt the paid play; recycle only the unbanished cards.
 * A zone-play answer has already executed through applyRevealPlayAnswer; resume only the remainder.
 */
export function settleBanishedReveal(
  ctx: ResolveContext,
  playerId: PlayerId,
  revealId: string,
  destination: PlayInstruction["destination"],
  answer: NonNullable<ResolveContext["item"]["revealPlayAnswer"]>,
): void {
  const { state } = ctx;
  try {
    const record = (state.deckReveals ?? []).find((r) => r.revealId === revealId);
    if (record === undefined) {
      throw new Error(`${ctx.item.entityId}: reveal ${revealId} is not open on the resuming pass (engine defect)`);
    }
    const deck = state.players[playerId].mainDeck;
    const revealed = record.cardInstanceIds.flatMap(id => deck.filter(card => card.instanceId === id));

    let chosen: CardInstance | undefined;
    if (!answer.play && answer.instanceId !== null) {
      chosen = revealed.find((c) => c.instanceId === answer.instanceId);
      if (chosen === undefined) {
        throw new Error(`${ctx.item.entityId}: answered card ${answer.instanceId} is not in the reveal (validation/apply divergence)`);
      }
      // 428.1/428.2: this is independent of whether the subsequent play can happen.
      moveCardToZone(state, chosen, "banishment", { banishSource: ctx.item.entityId });
      ctx.log(`${ctx.item.entityId}: banished ${chosen.instanceId} into player ${chosen.ownerId}'s Banishment (428.1)`);
      playSelectedBanishedCard(ctx, chosen, { from: "banishment", destination: chosen.cardType === "Unit" ? destination : "ordinary" });
    } else if (!answer.play) {
      ctx.log(`${ctx.item.entityId}: no revealed card is banished`);
    }

    // "Recycle the rest" — the unbanished cards, even if the chosen card's play failed (359.3.e.11).
    const rest = revealed.filter(card => card.instanceId !== answer.instanceId && deck.includes(card));
    recycleRevealRest(ctx, playerId, rest);
    if (rest.length > 0) {
      ctx.log(`${ctx.item.entityId}: recycled ${rest.map((c) => c.instanceId).join(", ")} to the bottom of the Main Deck (417.1.a)`);
    }
  } finally {
    // 424.1.a.3: the Reveal ends with the resolving ability.
    if (state.pendingRevealPlay?.chainItemId !== ctx.item.chainItemId) closeDeckReveal(state, revealId);
  }
}

export function playSelectedBanishedCard(ctx: ResolveContext, card: CardInstance, instruction: PlayInstruction): void {
  const { state, item } = ctx;
  const def = getCardDefinition(card.entityId);
  const plays = def ? choicesForInstructedPlay(state, item, card.ownerId, instruction, card.instanceId) : [];
  const pendingPayment = def?.cost.additionalCost || def?.cardType === "Spell" && def.cost.discardCost;
  if (plays.length > 1 || plays[0]?.discardInstanceId || plays[0]?.discardPayerIds || (plays.length > 0 && pendingPayment)) {
    delete item.revealPlayAnswer;
    offerZonePlay(state, item, instruction, [card], { pendingPayment: true });
  } else if (plays[0]) {
    resolveInstructedPlay(state, item, card.ownerId, instruction, plays[0]);
    ctx.log(`${item.entityId}: played ${card.instanceId} from Banishment (paid, 356)`);
  } else {
    ctx.log(`${item.entityId}: play of ${card.instanceId} not executed: no supported legal play; it stays in Banishment (359.3.e.6/11 for impossible plays; supportNotes cover unsupported forms)`);
  }
}
