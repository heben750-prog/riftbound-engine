import { registerCardIfNeeded, type ResolveContext } from "./carddefs.js";
import { decodeStoredChoice, lookDeckIds, openTriggeredLookDeckWindow, type LookDeckSpec } from "./cards-look-deck.js";
import { recycleToBottom } from "./cards-reksai-void-burrower.js";
import { moveCardToZone } from "./effects.js";
import { empowerSource } from "./empower.js";
import { findBoardCard } from "./gear.js";
import { recordRecycledCards } from "./occurrences.js";
import { consumePredictChoiceFromState } from "./predict.js";
import { offerZonePlay } from "./reveal-play.js";
import { appliedByItem } from "./seam-events-s1.js";
import { createReflexiveTrigger } from "./triggers.js";

const look: LookDeckSpec = {
  count: 5, takeMax: 1, restTo: "recycle", eligible: card => card.cardType === "Unit" || card.cardType === "Gear",
  ruleBasis: "ven-089-166 / 417.5 — Look at the top 5. You may banish a unit or gear from among them.",
};

const reinforceLook: LookDeckSpec = { ...look, eligible: card => card.cardType === "Unit", ruleBasis: "ogn-062-298 / 417.5" };

function resolveDiscountedPlay(ctx: ResolveContext, look: LookDeckSpec, empower: boolean): void {
  const { state, item } = ctx;
  const player = item.controllerId;
  const deck = state.players[player].mainDeck;
  if (!item.remainingLookIds) {
    if (item.triggeredPredictWindow !== "answered") {
      if (openTriggeredLookDeckWindow(state, item, look)) item.triggeredPredictWindow = "open";
      return;
    }
    delete item.triggeredPredictWindow;
    const looked = lookDeckIds(state, player, privateLookCount(state, player, look.count));
    const answer = consumePredictChoiceFromState(state, player, looked);
    if (!answer) throw new Error(`${item.entityId} lost its private look choice`);
    const cards = deck.slice(deck.length - looked.length).reverse();
    const chosenId = decodeStoredChoice(look, cards, answer.choice).toHand?.[0];
    item.remainingLookIds = looked.filter(id => id !== chosenId);
    const chosen = cards.find(card => card.instanceId === chosenId);
    if (chosen) {
      moveCardToZone(state, chosen, "banishment", { banishSource: item.entityId });
      offerZonePlay(state, item, { from: "banishment", destination: "ordinary", energyReduction: 5 }, [chosen]);
    }
  }

  const rest = item.remainingLookIds.flatMap(id => deck.filter(card => card.instanceId === id));
  if (rest.length > 1 && !ctx.rng) throw new Error(`${item.entityId} requires an RNG to recycle multiple cards (417.5)`);
  recycleToBottom(state, player, rest.length > 1 ? ctx.rng!.shuffle(rest) : rest);
  recordRecycledCards(state, player, rest.map(card => card.instanceId));
  delete item.remainingLookIds;
  const playedId = item.revealPlayAnswer?.play?.instanceId;
  const played = playedId && findBoardCard(state, playedId);
  if (empower && played) createReflexiveTrigger(ctx, 0, [played.instanceId, played.boardObjectKey ??= item.chainItemId]);
}

export function registerWildClaw(): void {
  registerCardIfNeeded("global", {
    entityId: "Reinforce::Spell", name: "Reinforce", cardType: "Spell", timing: ["default"],
    cost: { energy: 5, powerAmount: 0, powerDomain: "Calm" }, targets: [],
    supportNotes: [], requires: ["look-deck", "banish", "play-from-zone", "recycle"],
    ruleBasis: "ogn-062-298 / 356, 389.1, 417.5", resolve: ctx => resolveDiscountedPlay(ctx, reinforceLook, false),
  });
  registerCardIfNeeded("global", {
    entityId: "Wild Claw::Spell", name: "Wild Claw", cardType: "Spell", timing: ["default"],
    cost: { energy: 7, powerAmount: 1, powerDomain: "Body" }, targets: [],
    supportNotes: [],
    requires: ["look-deck", "banish", "play-from-zone", "recycle", "triggered-ability", "empowered"],
    ruleBasis: "ven-089-166 / 356 / 417.5 / 389.1 / 391.5 — Play the banished pick for 5 less Energy. Then you may do this: Empower it.",
    resolve: ctx => resolveDiscountedPlay(ctx, look, true),
    triggeredAbilities: [{
      when: "reflexive", optional: true, ruleBasis: "ven-089-166 / 388.4 / 391.5.a / 443 — Empower the played object.",
      resolve: ({ state, item }) => {
        const [id, key] = item.reflexiveReferents ?? [];
        const card = id && findBoardCard(state, id);
        if (card && card.boardObjectKey === key) empowerSource(state, card.instanceId, appliedByItem(item));
      },
    }],
  });
}
import { privateLookCount } from "./top-card-look.js";
