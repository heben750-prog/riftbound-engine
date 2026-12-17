import { hasCardDefinition, registerCard, type CardDefinition, type ResolveContext } from "./carddefs.js";
import { DiscardPauseSignal } from "./discard.js";
import { recycleRevealRest, settleBanishedReveal } from "./cards-reksai-reveal.js";
import { closeDeckReveal } from "./look-hand.js";
import { revealFromDeck } from "./reveal-from-deck.js";
import { beginRevealPlay, offerZonePlay } from "./reveal-play.js";
import type { PlayerId } from "./types.js";
export { recycleToBottom } from "./cards-reksai-reveal.js";

export const REKSAI_VOID_BURROWER_ENTITY_ID = "Reksai Void Burrower::Legend";
export const OWN_DECK_REVEAL_PLAY_NOTE = "unsupported-instructed-play-forms-in-own-main-deck";

/** Deterministic reveal id (replay-stable; 108.7.d). Chain-item scoped, one reveal per resolution. */
export function voidBurrowerRevealId(chainItemId: string, ownerId: PlayerId): string {
  return `reksai-void-burrower:${chainItemId}:${ownerId}`;
}

function resolveReveal(ctx: ResolveContext, banishFirst: boolean): void {
  const { state, item } = ctx;
  const player = item.controllerId;
  const revealId = voidBurrowerRevealId(item.chainItemId, player);
  const deck = state.players[player].mainDeck;
  let record = state.deckReveals?.find(reveal => reveal.revealId === revealId);
  if (!record) {
    const top = deck.slice(-2).reverse();
    if (!top.length) return;
    record = revealFromDeck(state, { revealId, revealingPlayerId: player, ownerId: player,
      sourceEntityId: item.entityId, zone: "mainDeck", cardInstanceIds: top.map(card => card.instanceId) });
    const survivors = top.filter(card => record!.cardInstanceIds.includes(card.instanceId) && deck.includes(card));
    if (survivors.length && banishFirst) {
      beginRevealPlay(state, item.chainItemId, player, revealId, item.entityId, { banishThenPlay: true });
      throw new DiscardPauseSignal();
    }
    if (!banishFirst) offerZonePlay(state, item, { from: "mainDeck", destination: "ordinary" }, survivors, { optional: true });
  } else if (banishFirst && item.revealPlayAnswer) {
    settleBanishedReveal(ctx, player, revealId, "ordinary", item.revealPlayAnswer);
    return;
  }
  const rest = record.cardInstanceIds.flatMap(id => deck.filter(card => card.instanceId === id && id !== item.revealPlayAnswer?.play?.instanceId));
  recycleRevealRest(ctx, player, rest);
  closeDeckReveal(state, revealId);
}

function voidBurrower(entityId: string, printing: string, banishFirst: boolean): CardDefinition {
  const ruleBasis = `${printing}: When you conquer, you may exhaust me to reveal the top 2 cards of your Main Deck. ` +
    (banishFirst ? "You may banish one, then play it. Recycle the rest." : "You may play one. Then recycle the rest.") +
    " (383.4.c, 405.1, 425.3.a, 356, 417.5)";
  return {
    entityId, name: "Rek'sai - Void Burrower", cardType: "Legend", cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
    targets: [], requires: ["triggered-ability", "reveal", "play-from-zone", "recycle", ...(banishFirst ? ["banish" as const] : [])],
    supportNotes: banishFirst ? [OWN_DECK_REVEAL_PLAY_NOTE] : [],
    ruleBasis, resolve: () => {}, triggeredAbilities: [{ when: "conquered", sourceZone: "legendZone", optional: true,
      costWithinInstruction: { kind: "exhaustSelf" }, ruleBasis, resolve: ctx => resolveReveal(ctx, banishFirst) }],
  };
}

export const RekSaiVoidBurrower = voidBurrower(REKSAI_VOID_BURROWER_ENTITY_ID, "sfd-187-221 / SFERRATA-20260113-14", true);
export const RekSaiVoidBurrowerMetal = voidBurrower("Reksai Void Burrower Metal::Legend", "opp-187-221", false);

export function registerRekSaiVoidBurrower(): void {
  if (!hasCardDefinition(RekSaiVoidBurrower.entityId)) registerCard(RekSaiVoidBurrower);
}
