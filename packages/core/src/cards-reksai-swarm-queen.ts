/**
 * REKSAI-SWARM-QUEEN — Rek'Sai - Swarm Queen (sfd-170-221, Champion Unit, Order, 5 Energy + 1 Order Power, 5 Might).
 *
 * Effective text (official errata SFERRATA-20260113-11, replacing the snapshot):
 *   "When I attack, you may reveal the top 2 cards of your Main Deck. You may banish one,
 *    then play it. If it is a unit, you may play it here. Recycle the rest."
 *
 * Rule basis (core-20261009):
 *  - 383.4.e.2 / 383.4.b: "When I attack" is a Triggered Ability of this unit (`when: "attacked"`).
 *    "you may" = optional (`optional: true`); declined = no reveal at all (no pause, no recycle).
 *  - 425.1 / 425.3.a: the reveal is a SNAPSHOT of the top (up to) 2 cards of the Main Deck, opened through
 *    `revealFromDeck` and closed in a `finally` (424.1.a.3). A short deck reveals what it has (432.1.c: no
 *    Burn Out for a reveal); an empty deck reveals nothing and opens no pause.
 *  - "You may banish one, then play it": the optional banish uses the existing reveal-play pause.
 *    Banishment happens through moveCardToZone BEFORE querying the existing instructed-play path.
 *    No cost is waived (356); an impossible play is negated (359.3.e.6/11), leaving the card banished.
 *    Additional play decisions reuse offerZonePlay; no new resolution cursor or play mechanism.
 *  - "If it is a unit, you may play it here": `placeHere` answer; offered only for a Unit pick
 *    and only to the Battlefield THIS unit is at when the pause opens (355.2). Otherwise use ordinary play locations.
 *  - "Recycle the rest": 417.1.a / 417.1.c — every revealed card not banished goes to the bottom of its
 *    OWNER's Main Deck, in random order for a simultaneous recycle (417.5).
 *
 * Scope (fail closed, never fabricated): the unit's own `when: "attacked"` is the only trigger wired here.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { CardInstance, PlayerId } from "./types.js";
import { closeDeckReveal } from "./look-hand.js";
import { revealFromDeck } from "./reveal-from-deck.js";
import { DiscardPauseSignal } from "./discard.js";
import { beginRevealPlay } from "./reveal-play.js";
import { settleBanishedReveal } from "./cards-reksai-reveal.js";

export const REKSAI_SWARM_QUEEN_ENTITY_ID = "RekSai Swarm Queen::Unit";

/** Deterministic reveal id (replay-stable; 108.7.d). Chain-item scoped, one reveal per resolution. */
export function swarmQueenRevealId(chainItemId: string, ownerId: PlayerId): string {
  return `reksai-swarm-queen:${chainItemId}:${ownerId}`;
}

/** The Battlefield this unit sits at, or undefined when it is not on a Battlefield (355.2). */
function sourceBattlefieldIndex(state: ResolveContext["state"], sourceInstanceId: string): number | undefined {
  const index = state.battlefields.findIndex((bf) => bf.units.some((u) => u.instanceId === sourceInstanceId));
  return index >= 0 ? index : undefined;
}

export const RekSaiSwarmQueen: CardDefinition = {
  entityId: REKSAI_SWARM_QUEEN_ENTITY_ID,
  name: "Rek'Sai - Swarm Queen",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "reveal", "banish", "play-from-zone", "recycle"],
  // S16: public attack, Unit/Gear destinations, elected payments and multi-card
  // discard/replacement witnesses cover the current executable printing forms.
  // Impossible plays still remain banished under 359.3.e.11.
  supportNotes: [],
  ruleBasis:
    "core-20261009: sfd-170-221 / sfd-170a-221; errata SFERRATA-20260113-11; 'When I attack, you may reveal the top 2 cards of your Main Deck. " +
    "You may banish one, then play it. If it is a unit, you may play it here. Recycle the rest.' — 383.4.e.2 / 383.4.b " +
    "(attack trigger, optional), 425.1 / 425.3.a (Reveal snapshot), 424.1.a.3 (Reveal ends with the ability), " +
    "432.1.c (short deck, no Burn Out), 428.1/428.2 (banish first), 359.3.e.6/11 (impossible play negated; banish stands), " +
    "356 (paid play; no 'ignoring its cost' printed), 355.2 (Battlefield " +
    "destination), 417.1.a / 417.1.c (recycle the rest to the bottom of the owner's Main Deck).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "attacked",
      optional: true,
      ruleBasis:
        "sfd-170-221 / SFERRATA-20260113-11 — 'When I attack, you may reveal the top 2 cards of your Main Deck. " +
        "You may banish one, then play it. If it is a unit, you may play it here. Recycle the rest.' " +
        "(383.4.e.2, 425.3.a, 356, 417.1.a)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const playerId = item.controllerId;
        const revealId = swarmQueenRevealId(item.chainItemId, playerId);

        // Resume pass: the controller has answered the pick (validated by chooseRevealPlay).
        if (item.revealPlayAnswer !== undefined) {
            settleBanishedReveal(ctx, playerId, revealId, item.revealPlayAnswer.placeHere ? "here" : "ordinary", item.revealPlayAnswer);
          return;
        }

        // First pass. 432.1.c: a short deck reveals what it has; an empty deck reveals nothing and no pause opens.
        const deck = state.players[playerId].mainDeck;
        const top: CardInstance[] = [];
        for (let i = deck.length - 1; i >= 0 && top.length < 2; i--) top.push(deck[i]!);
        if (top.length === 0) {
          ctx.log("Rek'Sai - Swarm Queen: Main Deck is empty — nothing revealed, no choice (425.3)");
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
        const here = sourceBattlefieldIndex(state, item.instanceId);
        beginRevealPlay(state, item.chainItemId, playerId, revealId, item.entityId, {
          banishThenPlay: true,
          ...(here !== undefined ? { placeHereBattlefieldIndex: here } : {}),
        });
        ctx.log(
          `Rek'Sai - Swarm Queen: player ${playerId} revealed ${top.filter(card => record.cardInstanceIds.includes(card.instanceId)).map((c) => `${c.entityId} (${c.instanceId})`).join(", ")} ` +
            `from the top of their Main Deck (425.3.a)`,
        );
        throw new DiscardPauseSignal();
      },
    },
  ],
};

export function registerRekSaiSwarmQueen(): void {
  if (!hasCardDefinition(RekSaiSwarmQueen.entityId)) registerCard(RekSaiSwarmQueen);
}
