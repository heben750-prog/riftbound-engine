/**
 * Player observation: a filtered view of the game state.
 *
 * Hides information the player should not see:
 * - Opponent's hand contents (only count is visible)
 * - Either player's deck order (only count is visible)
 *
 * Everything else (trash, base, rune board, battlefields, chain) is public.
 */
import type {
  GameState,
  LegendObservation,
  PlayerId,
  PlayerObservation,
  PlayerState,
} from "./types.js";
import { triggerQueueOf } from "./triggers.js";
import { revealedDecksView, revealedHandsView } from "./look-hand.js";
import { observableEntityId } from "./facedown-view.js";
import { terminalFacedownReveals } from "./hidden.js";
import { legendZoneCardsOf } from "./legend-zone.js";
import { baseCardsControlledBy } from "./base-control.js";
import { activeRetentionGroup } from "./sequential-choice.js";

/**
 * 174.2.b / 107.4.d.1 / 107.4.d — materialise the Legend Zone for observation.
 *
 * Returns `undefined` when the player has no created legend, which is what
 * keeps a no-created-legend observation byte-identical to the old one-field
 * shape. When a created legend exists, the Champion Legend comes FIRST
 * (107.4.d: it cannot be removed or displaced, so it is always the first entry)
 * and created legends follow in creation order — the same enumeration
 * `legendZoneCardsOf` gives every other reader.
 *
 * A corrupt container (wrong zone, non-Legend, duplicate instance) makes
 * `legendZoneCardsOf` throw; observation deliberately propagates that instead
 * of hiding a legend from the observing player.
 */
function observedLegendsOf(player: PlayerState): LegendObservation[] | undefined {
  if ((player.createdLegends?.length ?? 0) === 0) return undefined;
  return legendZoneCardsOf(player).map((card) => ({
    instanceId: card.instanceId,
    entityId: card.entityId,
    controllerId: card.controllerId,
    exhausted: card.exhausted,
    isChampion: card.instanceId === player.legendZone.instanceId,
  }));
}

interface ObservationOptions {
  /** Core action callers only; transport adapters supply decision-local handles instead. */
  includeHandInstances?: boolean;
}

declare module "./types.js" {
  interface PlayerObservation {
    /** Faces in the same order as predictLooked or lookRecycleLooked; never contains transport handles. */
    lookedEntities?: (string | null)[];
  }
}

function lookedFaces(deck: PlayerState["mainDeck"], granted: readonly string[]): (string | null)[] {
  const faces = new Map(deck.map(card => [card.instanceId, card.entityId]));
  return granted.map(id => faces.get(id) ?? null);
}

type SeatObservation = PlayerObservation & { myHandCards?: { instanceId: string; entityId: string }[] };

export function getObservation(state: GameState, playerId: PlayerId, options?: ObservationOptions): SeatObservation {
  const opponentId = (1 - playerId) as PlayerId;
  const me = state.players[playerId];
  const op = state.players[opponentId];

  const observation: SeatObservation = {
    playerId,
    phase: state.phase,
    turnPlayerId: state.turnPlayerId,
    priorityHolderId: state.priorityHolderId,
    // Rule 343: Showdown vs Neutral State (public information).
    turnState: state.turnState,
    // Rule 313: Focus holder (public — Focus permission is visible).
    focusHolderId: state.focusHolderId,
    // Rule 344: where the Showdown is happening.
    activeShowdownIndex: state.activeShowdown?.battlefieldIndex ?? null,
    turnCount: state.turnCount,
    isGameOver: state.isGameOver,
    winnerId: state.winnerId,

    // Own state — full information
    myPoints: me.points,
    myXp: me.xp,
    myHand: me.hand.map((c) => c.entityId),
    ...(options?.includeHandInstances && { myHandCards: me.hand.map(({ instanceId, entityId }) => ({ instanceId, entityId })) }),
    myMainDeckCount: me.mainDeck.length,
    myRuneDeckCount: me.runeDeck.length,
    myTrash: me.trash.map((c) => c.entityId),
    // 182/188/458.1 — "my base" is CONTROL, not storage. A Unit taken with
    // Possession / Conscription is recalled to its OWNER's array but is
    // controlled by me, so it belongs in my view of my base and in no one
    // else's. Without a control change the helper returns `me.base` verbatim.
    myBase: baseCardsControlledBy(state, playerId).map((c) => c.entityId),
    myRuneBoard: me.runeBoard.map((c) => c.entityId),
    myLegend: me.legendZone.entityId,
    myChampion: me.championZone?.entityId ?? null,

    // Opponent state — no hand contents, no deck order
    opponentPoints: op.points,
    opponentXp: op.xp,
    opponentHandCount: op.hand.length,
    opponentMainDeckCount: op.mainDeck.length,
    opponentRuneDeckCount: op.runeDeck.length,
    opponentTrash: op.trash.map((c) => c.entityId),
    // 129.4 / 811.6.a: a facedown card's front face is Private Information, so
    // the opponent's copy of a card-level `hidden` card is projected through
    // `observedEntityId` (the slot stays, the identity does not).
    // Same control-not-storage rule as `myBase`: a Unit the opponent merely
    // OWNS but I control is not in their base view (188). Byte-identical when
    // no control change ever happened.
    opponentBase: baseCardsControlledBy(state, opponentId).map((c) => observableEntityId(state, c, playerId)),
    opponentRuneBoard: op.runeBoard.map((c) => c.entityId),
    opponentLegend: op.legendZone.entityId,
    opponentChampion: op.championZone?.entityId ?? null,

    // Public zones
    battlefields: state.battlefields.map((bf) => ({
      cardEntityId: bf.cardEntityId,
      index: bf.index,
      controllerId: bf.controllerId,
      contested: bf.contested,
      ...(bf.stagedShowdown ? { stagedShowdown: bf.stagedShowdown } : {}),
      attackerId: bf.attackerId,
      defenderId: bf.defenderId,
      // 107.3.f: the Facedown Zone is public, its card is Private. The slot is
      // kept and only the placeholder identity is shown. BEHAVIOUR-NEUTRAL
      // (E4 step 1b): Hidden Units still live in `units`, so the container is
      // appended without duplicating a card that is in both.
      units: [...new Set([...bf.units, ...(bf.facedownCards ?? [])])].map((u) => observableEntityId(state, u, playerId)),
    })),

    chain: state.chain.map((ci) => ({
      entityId: ci.entityId,
      controllerId: ci.controllerId,
      itemType: ci.itemType,
    })),
  };

  // 174.2.b: the key exists only when a created legend does — otherwise the
  // observation keeps exactly its pre-174.2.b shape.
  const myLegends = observedLegendsOf(me);
  if (myLegends) observation.myLegends = myLegends;
  const opponentLegends = observedLegendsOf(op);
  if (opponentLegends) observation.opponentLegends = opponentLegends;

  // Rules 400/402: Pending triggered abilities are public, like the Chain. The
  // key exists only while something is Pending (same shape as before otherwise).
  const queue = triggerQueueOf(state);
  if (queue.some((e) => e.pending)) {
    observation.pendingTriggers = [];
    queue.forEach((e, index) => {
      if (!e.pending) return;
      observation.pendingTriggers!.push({
        index,
        entityId: e.entityId,
        controllerId: e.controllerId,
        abilityIndex: e.abilityIndex,
        eventKind: e.eventKind,
      });
    });
  }

  // Round 30 Stream A — 436.1.a: the looked cards are hidden information. They // RULE-DELETED-IN-1.5: 待语义复核
  // are surfaced ONLY to the player whose Predict choice is pending, so an
  // opponent's observation never carries the key at all (same shape as before).
  const pendingPredict = state.predictChoice;
  if (pendingPredict !== undefined && pendingPredict.playerId === playerId) {
    observation.predictLooked = [...pendingPredict.looked];
    if (pendingPredict.kind !== "placement") observation.lookedEntities = lookedFaces(me.mainDeck, pendingPredict.looked);
    const history = state.chain.at(-1)?.priorLooks?.filter(look => look.playerId === playerId);
    if (history?.length) observation.priorLooks = history.map(look => ({
      playerId: look.playerId, instruction: look.instruction,
      ...(look.mode !== undefined && { mode: look.mode }), ...(look.execution !== undefined && { execution: look.execution }),
      looked: [...look.looked], topOrder: [...look.topOrder], recycled: look.looked.filter(id => look.recycled.includes(id)),
      ...(look.toHand && { toHand: [...look.toHand] }), ...(look.trashed && { trashed: [...look.trashed] }),
    }));
  }


  const pendingLook = state.pendingLookRecycle;
  if (pendingLook !== undefined && pendingLook.playerId === playerId) {
    observation.lookRecycleLooked = [...pendingLook.looked];
    const window = pendingLook.revealWindow;
    observation.lookedEntities = lookedFaces(state.players[window?.ownerId ?? playerId][window?.zone ?? "mainDeck"], pendingLook.looked);
  }

  const pending = state.pendingSequentialChoice;
  if (pending?.kind === "resolutionOption" && pending.asSeen && pending.playerId === playerId) observation.asSeen = { ...pending.asSeen };
  if (pending?.kind === "retainEach" && pending.playerId === playerId) {
    const group = activeRetentionGroup(pending)!;
    observation.retentionChoice = {
      purpose: pending.runeOrders ? "orderRunesBottomFirst" : "keep", count: group.count, chosen: [...group.chosen],
    };
  }

  // Round 31 A — 425.1: open Reveals are visible to both players alike.
  if ((state.handReveals?.length ?? 0) > 0) {
    observation.revealedHands = revealedHandsView(state);
  }

  if ((state.deckReveals?.length ?? 0) > 0) {
    observation.revealedDecks = revealedDecksView(state);
  }

  if (state.isGameOver) {
    const revealed = terminalFacedownReveals(state);
    if (revealed.length) observation.terminalReveals = revealed.map(({ instanceId: _instanceId, ...face }) => face);
  }

  return observation;
}
