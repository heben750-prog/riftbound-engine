import { getCardDefinition } from "./carddefs.js";
import { DiscardPauseSignal } from "./discard-signal.js";
import { moveCardToZone } from "./effects.js";
import { offerZonePlay } from "./reveal-play.js";
import { submitPredictChoiceToState } from "./predict.js";
import type { ChainItem, GameState, PlayerId } from "./types.js";

export function interceptTopCards(state: GameState, item: ChainItem, owner: PlayerId, key: string, ids: readonly string[]): string[] {
  const deck = state.players[owner].mainDeck;
  let view = item.interceptedView;
  if (view?.key !== key || view.owner !== owner) {
    const candidates = ids.filter((id, index) => {
      const card = deck.at(-1 - index);
      return card?.instanceId === id && card.ownerId === owner && getCardDefinition(card.entityId)?.asSeenFromDeck;
    });
    if (!candidates.length) return [...ids];
    item.interceptedView = view = { key, owner, remaining: [...ids], candidates };
  }
  const id = view.candidates[0];
  if (id !== undefined) {
    const card = deck.find(candidate => candidate.instanceId === id)!;
    state.pendingSequentialChoice = { kind: "resolutionOption", chainItemId: item.chainItemId, playerId: owner,
      remaining: [], choiceId: state.totalActions, options: ["decline", "banish"], asSeen: { instanceId: id, entityId: card.entityId } };
    throw new DiscardPauseSignal();
  }
  delete item.interceptedView;
  return view.remaining;
}

export function answerTopCardLook(state: GameState, item: ChainItem, option: string): void {
  const view = item.interceptedView!;
  const id = view.candidates.shift()!;
  if (option === "decline") return;
  const card = state.players[view.owner].mainDeck.find(candidate => candidate.instanceId === id)!;
  const alternateCost = getCardDefinition(card.entityId)!.asSeenFromDeck!.banishToPlay;
  view.remaining = view.remaining.filter(candidate => candidate !== id);
  moveCardToZone(state, card, "banishment", { banishSource: card.entityId });
  offerZonePlay(state, { ...item, controllerId: view.owner, fromFacedown: undefined },
    { from: "banishment", destination: "ordinary", alternateCost }, [card], { optional: true, asSeen: true });
}

export function openPrivateTopLook(state: GameState, item: Pick<ChainItem, "chainItemId" | "entityId" | "controllerId">, owner: PlayerId, ids: string[]) {
  const parent = state.chain.find(entry => entry.chainItemId === item.chainItemId);
  const intercepted = parent?.interceptedView?.key === "look";
  const remaining = parent ? interceptTopCards(state, parent, owner, "look", ids) : ids;
  const pending = submitPredictChoiceToState(state, owner, remaining, {}, item.entityId);
  if (intercepted) pending.interceptedLook = true;
  return pending;
}

export function privateLookCount(state: GameState, owner: PlayerId, count: number): number {
  const pending = state.predictChoice;
  return pending?.interceptedLook && pending.playerId === owner ? pending.looked.length : count;
}
