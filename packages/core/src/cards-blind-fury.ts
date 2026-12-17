/**
 * R85 SLOT=`reveal-banish-top` — "reveal the top card … banish it, then play it,
 * ignoring its cost."
 *
 * Card implemented here:
 *
 *   Blind Fury  ogn-???  (Origins, Spell — 4 Energy + 2 Fury Power)
 *       "[Action] (Play on your turn or in showdowns.) Each opponent reveals
 *        the top card of their Main Deck. Choose one and banish it, then play
 *        it, ignoring its cost. Then recycle the rest."
 *
 * RULE BASIS
 * ──────────
 *  - 159.2.a — [Action]: playable on the controller's turn and in showdowns.
 *    Declared through `timing: ["action"]`; the shared play gates (310/317 /
 *    343) enforce it, nothing here re-implements them.
 *  - 425.1 / 425.3.a — a Reveal is presented to ALL players and its content is
 *    a SNAPSHOT taken when the Reveal opens. The snapshot here is exactly one
 *    card per opponent: the top of that opponent's Main Deck (`mainDeck` top =
 *    LAST array element). `openDeckReveal` is the slice that owns this record
 *    and the `revealedDecks` projection; this module does not keep its own
 *    reveal state.
 *  - 424.1.a.3 — with no stated duration the Reveal lasts until the resolving
 *    ability finishes. `closeDeckReveal` is called LAST, in a `finally`, so a
 *    throwing branch can never leave a stale open Reveal behind.
 *  - 428.1 / 428.2 — Banish = place the card directly into its OWNER's
 *    Banishment (108.6.a/b); it is neither a Kill nor a Discard. The whole move
 *    is the shared primitive `effects.ts::moveCardToZone`, so the 124.1/124.2
 *    new-object reset, owner routing and the banish record are identical to
 *    every other banish.
 *  - "play it, ignoring its cost" — the play is made by the SPELL'S controller
 *    (the player who cast Blind Fury), not by the card's owner: the instruction
 *    reads "play it", addressed to the controller of the resolving spell. The
 *    card's OWNER is unchanged (108.6.a has already routed it to that owner's
 *    Banishment; playing it does not re-own it), and its CONTROLLER becomes the
 *    player who played it (the player who plays a card controls
 *    it), which is the same fact every forced play records.
 *  - "ignoring its cost" (356.1) — no Energy, no Power, no additional cost, no
 *    optional cost (Accelerate/Show Off) and no cost REDUCTION is applied: the
 *    reduction machinery only ever subtracts from a cost that is paid, and
 *    nothing is paid here. The play is therefore made through a dedicated
 *    forced path that never touches the resource pools.
 *
 * WHAT THIS CARD OWNS
 *  - the per-opponent reveal + the choice of WHICH revealed card to act on;
 *  - the banish of that card;
 *  - the free play of the banished card, including the legality gate that
 *    decides whether it may be played at all.
 *
 * WHAT IT DOES NOT OWN
 *  - the Reveal record (`look-hand.ts`), the Banish move (`effects.ts`), the
 *    Unit entry state (143.4 + the shared entry conditions) or the Chain
 *    finalization of a played Spell. All are reused, not re-implemented.
 *
 * The resolver visits each opponent's deck once. A single revealed card is selected
 * automatically. Multiple cards require the controller's election, and the remaining
 * physical cards return to the bottoms of their owners' decks.
 *
 * HONEST GAP (see `supportNotes`)
 * ───────────────────────────────
 *  - A revealed card whose play would need a play-time choice this slice cannot
 *    make (a target, a battlefield choice, a move destination, a paid
 *    instruction cost, [Repeat] …) is BANISHED AND NOT PLAYED, with an explicit
 *    log line. That is a real, declared gap: the printed instruction would try
 *    to play it. The card therefore carries `supportNotes` and is PARTIAL — it
 *    never claims FULL.
 *  - A card with a mandatory additional cost is refused the same way
 *    (`freePlayBlocker`): "ignoring its cost" waives the printed energy/power
 *    cost, and this slice does NOT fabricate an additional cost's payment. The
 *    card stays banished rather than being played as if the cost were paid.
 *    Tested in `blind-fury.test.ts` ("cost layers").
 *
 * ZONE INVARIANT
 * ──────────────
 *  - The card is Banished (owner-routed, 428.1) and then played FROM Banishment.
 *    `takeFromBanishment` removes the container entry before the play places it
 *    in `base` (Unit) / the Chain→`trash` (Spell), so the same instance is never
 *    listed in two zones at once. It is only removed on the PLAYED path — a
 *    card that is banished-and-not-played stays in Banishment.
 */
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import { getCardDefinition, hasCardDefinition, refuseXSpellOffPlayCard, registerCard } from "./carddefs.js";
import { payRevealPlayCost, revealPlayCostFor } from "./actions.js";
import type { CardInstance, ChainItem, GameState, PlayerId, PlayPaymentReceipt } from "./types.js";
import {
  UnsupportedRule,
  applyContestedOnArrival,
  clearMarkedDamage,
  findUnit,
  moveCardToZone,
} from "./effects.js";
import { closeDeckReveal } from "./look-hand.js";
import { withResolutionOption } from "./sequential-choice.js";
import { offerBanishedPlay } from "./reveal-play.js";
import { revealFromDeck } from "./reveal-from-deck.js";
import { executionBindingFor } from "./compiled-execution.js";
import { entersReadyConditionMet } from "./battlefield-control.js";
import { entryReadyReplacement } from "./entry-ready.js";
import { unitPlayEntryField } from "./battlefield-slot.js";
import { stampBoardEntry } from "./board-entry.js";
import { permitsPlayDestination } from "./turn-ledger.js";
import { markCardPlayed } from "./legion.js";
import { assertPlayAllowed, cardPlayLockRejection } from "./play-lock.js";
import { pushTriggerEvent } from "./triggers.js";
import { grantsAccelerateOnNonHandPlay } from "./played-from-zone-grant.js";
import { emitChainItemCreated } from "./rule-events.js";

export const BLIND_FURY_ENTITY_ID = "Blind Fury::Spell";

/** Deterministic reveal id (replay-stable; 108.7.d: never a fresh random id). */
export function blindFuryRevealId(chainItemId: string, ownerId: PlayerId): string {
  return `blind-fury:${chainItemId}:${ownerId}`;
}

/**
 * The "Choose one" instruction is answered by exactly one revealed card in a
 * duel. Any other seat count is an explicit refusal — the multiplayer branch
 * ("choose one of several, recycle the rest") is not implemented and must never
 * be silently reduced to the duel behaviour.
 */
export function assertRevealSeats(state: GameState): void {
  if (state.players.length < 2 || state.players.length > 4 || state.players.some((seat, index) => seat.id !== index)) {
    throw new UnsupportedRule(
      BLIND_FURY_ENTITY_ID,
      "Expected two to four distinct seats in seat order",
    );
  }
}

/**
 * Whether the revealed card can be played by `playerId` with NO play-time
 * choice at all. Returns `undefined` when the play is representable, or a
 * human-readable reason when it is not.
 *
 * The test is deliberately structural rather than card-specific: a definition
 * that declares ANY play-time question needs an answer this slice has no way to
 * collect (the "play it" instruction carries no choices), so the card is only
 * banished. Returning a reason keeps the refusal visible in the log instead of
 * dropping the instruction silently.
 */
export function freePlayBlocker(state: GameState, card: CardInstance, playerId: PlayerId): string | undefined {
  // Brynhir Thundersong (350.1, 383.4.a.1, 317.2.c): the free play is still a play by `playerId`;
  // the card is then only banished (the same visible refusal as any other blocker).
  if (!permitsPlayDestination(state, playerId, card)) return "the play to base is prohibited";
  const lockError = cardPlayLockRejection(state, playerId, card);
  if (lockError !== undefined) return lockError;
  const def = getCardDefinition(card.entityId);
  if (def === undefined) {
    return `no CardDefinition is registered for ${card.entityId}`;
  }
  if (card.cardType !== "Unit" && card.cardType !== "Spell") {
    return `${card.cardType} cards are not playable by this instruction (only Unit / Spell)`;
  }
  // Every declared play-time question is a blocker: the instruction names no
  // answer, and inventing one would be a fabricated decision.
  if (def.targets.length > 0) return "it needs a target";
  if (def.modes?.length) return "it declares spell modes";
  if (def.requiresChainTarget === true) return "it needs a Chain target";
  if (def.requiresMoveDestination === true) return "it needs a Move Destination";
  if (def.requiresBattlefieldChoice === true) return "it needs a Battlefield choice";
  if (def.instructionCost !== undefined) return "it declares a cost within the instruction";
  if (def.repeatCost !== undefined) return "it declares a [Repeat] cost";
  if (def.handChoice !== undefined) return "it declares a hand choice";
  if (def.cost.additionalCost !== undefined) return "it has a mandatory additional cost";
  if (def.cost.discardCost !== undefined) return "it declares a discard cost";
  // PLAYED-FROM-ZONE (805.1.b): a friendly Rek'Sai - Breacher gives a Unit played from a non-hand zone
  // [Accelerate]. Every free-play caller takes the card from a non-hand zone (Main Deck / Banishment), and
  // the free play has no way to ask for that optional cost: the card is refused visibly, never entered
  // without the choice.
  if (grantsAccelerateOnNonHandPlay(state, card, playerId)) {
    return "it gains [Accelerate] from Rek'Sai - Breacher, an optional additional cost the free play cannot offer (805.1)";
  }
  // 355.1 / 832.1: a declared play-time window (Show Off, optional additional
  // cost, ...) is a choice the free-play path would silently skip. Refuse; the
  // card stays in Banishment (never settled with a fabricated default).
  if (def.playTimeChoices !== undefined && def.playTimeChoices.length > 0) {
    return "it declares play-time choices (355.1)";
  }
  // A Spell must go onto the Chain: its execution binding has to exist so the
  // shared resolver can dispatch it (timing.ts "Missing execution binding").
  try {
    executionBindingFor(state, card.entityId);
  } catch (error) {
    return `it has no execution binding in this configuration (${(error as Error).message})`;
  }
  return undefined;
}

/**
 * Take `card` out of its owner's Banishment immediately before it is played.
 *
 * 428.1/428.2 put the card into the owner's Banishment; "play it" then moves it
 * OUT of that zone. The two steps share ONE card instance (124.2), so unless the
 * container entry is removed here the same instance would be listed in BOTH
 * `banishment` and `base` (Unit) or `trash` (Spell) — a state no rule describes.
 * The removal is done here, before the placement below, so that at every point
 * of the play the card is in exactly one zone.
 *
 * A missing/stale container entry is a programming error, not a rule outcome:
 * `moveCardToZone` has just pushed the card, so it MUST be there.
 */
function takeFromBanishment(state: GameState, card: CardInstance, origin: "banishment" | "mainDeck" = "banishment"): void {
  const owner = state.players[card.ownerId];
  if (owner === undefined) {
    throw new Error(
      `Blind Fury: card ${card.instanceId} has no owner player ${card.ownerId} to take it out of Banishment`,
    );
  }
  // REKSAI-SWARM-QUEEN — the same one-zone-at-a-time removal for a card revealed from the owner's Main Deck.
  if (origin === "mainDeck") {
    if (card.zone !== "mainDeck") {
      throw new Error(`Swarm Queen: card ${card.instanceId} must be in "mainDeck" before it is played, but its zone is "${card.zone}"`);
    }
    const deckIndex = owner.mainDeck.indexOf(card);
    if (deckIndex < 0) throw new Error(`Swarm Queen: card ${card.instanceId} is not in player ${card.ownerId}'s Main Deck`);
    owner.mainDeck.splice(deckIndex, 1);
    delete card.banishedByInstanceId;
    return;
  }
  if (card.zone !== "banishment") {
    throw new Error(
      `Blind Fury: card ${card.instanceId} must be in "banishment" before it is played, but its zone is "${card.zone}"`,
    );
  }
  const index = owner.banishment.indexOf(card);
  if (index < 0) {
    throw new Error(
      `Blind Fury: card ${card.instanceId} is not in player ${card.ownerId}'s banishment container`,
    );
  }
  owner.banishment.splice(index, 1);
  delete card.banishmentVisit;
  delete card.banishmentPermission;
  // JHIN-2 — leaving Banishment clears the "banished with" ledger reference (the card is no longer banished).
  delete card.banishedByInstanceId;
}

/**
 * Play a banished card for free, on behalf of `playerId`.
 *
 * "ignoring its cost" (356.1) is honoured by never entering a payment step: the
 * Unit path below places the card directly and the Spell path finalizes the
 * Chain item with `paidCost: 0`. Cost REDUCTION is not consulted either — it
 * only ever modifies a cost being paid. Additional costs are likewise NOT paid
 * and NOT demanded: a card that declares one is refused by `freePlayBlocker`
 * rather than played without it (the declared gap), so this path can never
 * pretend a cost was satisfied when it was not.
 *
 * A Unit's entry state still follows the ordinary rules: 143.4 default
 * exhausted, replaced by a printed/condition/aura "enters ready" (the same
 * three sources the hand and trash paths read). That is not a cost.
 */
export interface BanishedPlayOptions {
  /**
   * The cost ACTUALLY paid for this play (Void Rush: reduced, then paid by the
   * caller before this function runs). Absent = nothing was paid (Blind Fury,
   * 356.1 "ignoring its cost") — the default path is byte-identical to before.
   */
  readonly paymentReceipt?: PlayPaymentReceipt;
  readonly paid?: { readonly energy: number; readonly powerAmount: number };
  /** Source name used in trace lines (default "Blind Fury"). */
  readonly sourceLabel?: string;
  /**
   * REKSAI-SWARM-QUEEN — where the card is taken from (default: Banishment). `mainDeck` is a Spell only:
   * a Unit from the Main Deck is placed by the play-from-zone primitive, never here.
   */
  readonly origin?: "banishment" | "mainDeck";
}

export function freePlayBanished(
  ctx: ResolveContext,
  card: CardInstance,
  playerId: PlayerId,
  options?: BanishedPlayOptions,
): void {
  const { state } = ctx;
  // BRYNHIR-FIX3 — this is an exported placement primitive, so it judges the play lock at its own
  // entry (350.1, 383.4.a.1, 317.2.c) before anything moves. The callers' `freePlayBlocker` pre-check
  // reads the same query and is not a substitute: a direct call must be refused by itself.
  assertPlayAllowed(state, playerId, card);
  if (!permitsPlayDestination(state, playerId, card)) return;
  const def = getCardDefinition(card.entityId)!;
  refuseXSpellOffPlayCard(def, "a play from Banishment (Blind Fury / free play)");
  const receipt = options?.paymentReceipt ?? [];
  let paid = options?.paid;
  if (!paid) {
    const cost = revealPlayCostFor(state, card, playerId, "ignore");
    if (!payRevealPlayCost(state, playerId, card, cost, receipt)) {
      ctx.log(`${card.entityId}: cannot pay the play cost increase, stays in Banishment`);
      return;
    }
    if (cost.energy || cost.powerAmount || cost.surchargePower) {
      paid = { energy: cost.energy, powerAmount: cost.powerAmount + (cost.surchargePower ?? 0) };
    }
  }
  const paidEnergy = paid?.energy ?? 0;
  const paidPower = paid?.powerAmount ?? 0;
  const sourceLabel = options?.sourceLabel ?? "Blind Fury";
  const origin = options?.origin ?? "banishment";
  if (origin === "mainDeck" && card.cardType !== "Spell") {
    throw new Error(`Swarm Queen: freePlayBanished takes only a Spell from the Main Deck (${card.instanceId} is a ${card.cardType})`);
  }
  const fromLabel = origin === "mainDeck" ? "the Main Deck" : "Banishment";
  const costNote = paid === undefined
    ? "for free (ignoring its cost, 356.1)"
    : `paying ${paidEnergy} Energy + ${paidPower} Power (cost reduced)`;

  // The play takes the card OUT of Banishment first (one zone at a time).
  takeFromBanishment(state, card, origin);

  if (card.cardType === "Unit") {
    // Base placement (no Battlefield was named by the instruction, and this
    // slice cannot ask for one): 148.1.a — a Unit played this way enters the
    // player's Base.
    const player = state.players[playerId];
    const entreesReady =
      def.entersReady === true
      || (def.entersReadyIf !== undefined
        && entersReadyConditionMet(state, playerId, def.entersReadyIf, card.entityId))
      // 369.3: an effect-performed Play (viaPlay) into the playing player's Base; the
      // shared hook reads Bushwhack / Confront / Raider#3 / friendly-enter-ready.
      || entryReadyReplacement(state, {
        unit: card,
        controllerAtEntry: playerId,
        viaPlay: true,
        playingPlayer: playerId,
        destination: "base",
        destinationControllerAtEntry: undefined,
      });
    // 124.1: a card arriving on the Board is a new object; the fields the banish
    // reset already cleared are re-cleared here for the same invariant.
    const field = unitPlayEntryField(state, def, playerId, undefined);
    card.zone = field ? "battlefield" : "base";
    card.battlefieldIndex = field?.index;
    card.controllerId = playerId; // the player who played it controls it
    card.hidden = false;
    clearMarkedDamage(card);
    card.modifiers = [];
    card.buffs = 0;
    card.exhausted = !entreesReady; // 143.4
    if (field) {
      stampBoardEntry(state, card);
      field.units.push(card);
      applyContestedOnArrival(state, field.index, playerId);
    } else player.base.push(card);
    player.actionsThisTurn++;

    markCardPlayed(state, playerId, card.instanceId, card.entityId);
    // 383.4.a: the same "when you play me / another <type>" facts a hand play
    // produces. `collectActionTriggerEvents` is keyed on a playCard Action this
    // instruction never had, so the two events are pushed directly.
    pushTriggerEvent(state, {
      kind: "played",
      sourceInstanceId: card.instanceId,
      zone: card.zone,
      battlefieldIndex: field?.index,
      playerId,
    });
    pushTriggerEvent(state, {
      kind: "unitPlayed",
      paymentReceipt: receipt,
      playerId,
      instanceId: card.instanceId,
      entityId: card.entityId,
      unitTypes: [...(card.tags ?? [])],
      zone: card.zone,
      ...(field && { battlefieldIndex: field.index }),
    });
    pushTriggerEvent(state, {
      kind: "cardPlayed",
      cardType: "Unit",
      sourceInstanceId: card.instanceId,
      entityId: card.entityId,
      playerId,
      // 356.1 — the printed cost is IGNORED: nothing was paid, so nothing is
      // reported as paid (a reveal-play reports what it really paid).
      energyCost: paidEnergy,
      powerCost: paidPower,
      // LEGEND-16 — a free play from Banishment: the origin is Banishment, not the hand.
      originZone: "banishment",
      ...(field && { battlefieldIndex: field.index }),
    });
    ctx.log(
      `${sourceLabel}: player ${playerId} played ${card.entityId} from Banishment ${costNote} ` +
        `— it enters ${entreesReady ? "ready" : "exhausted"} (143.4)`,
    );
    return;
  }

  // ── Spell: finalize onto the Chain (354/359.3.a) ─────────────
  // The banished card leaves Banishment for the Chain; 359.3.d later sends it
  // to its owner's Trash through `placeResolvedCard` (timing.ts), so no zone
  // bookkeeping is duplicated here.
  state.finalizationCounter++;
  state.chainItemIdCounter++;
  const item: ChainItem = {
    executionBindingId: executionBindingFor(state, card.entityId).bindingId,
    chainItemId: `chain-${state.chainItemIdCounter}`,
    instanceId: card.instanceId,
    entityId: card.entityId,
    controllerId: playerId,
    itemType: "spell",
    effectText: def.ruleBasis,
    pending: false,
    resolved: false,
    status: "finalized",
    targetInstanceIds: [],
    targetChainItemIds: [],
    repeatPaid: false,
    // 356.1 — nothing was paid. Recorded explicitly so the audit trail states
    // the free play rather than leaving the cost unaccounted for.
    playOriginZone: origin,
    paidCost: { energy: paidEnergy, powerAmount: paidPower, powerDomain: def.cost.powerDomain },
    finalizedOrder: state.finalizationCounter,
    card,
  };
  card.zone = "chain";
  card.battlefieldIndex = undefined;
  card.controllerId = playerId;
  state.chain.push(item);

  emitChainItemCreated(state, item, item.paidCost!);
  // 339.1 / 347.2.a: a new Chain item resets the pass sequences; 337.4: its
  // controller has Priority in the resulting Closed State.
  state.chainPassSequence = [];
  if (state.activeShowdown !== null) state.showdownPassSequence = [];
  state.priorityHolderId = playerId;

  markCardPlayed(state, playerId, card.instanceId, card.entityId);
  state.players[playerId].actionsThisTurn++;
  ctx.log(
    `${sourceLabel}: player ${playerId} played ${card.entityId} from ${fromLabel} ${costNote} ` +
      `— it is on the Chain`,
  );
}

/** The opponents of `playerId`, in seat order (duel: exactly one). */
function opponentsOf(state: GameState, playerId: PlayerId): PlayerId[] {
  const out: PlayerId[] = [];
  for (const player of state.players) {
    if (player.id !== playerId) out.push(player.id);
  }
  return out;
}

export function resolveOpponentRevealPlay(ctx: ResolveContext, opponentsReveal: boolean): void {
  const { state, item } = ctx;
  const player = item.controllerId;
  assertRevealSeats(state);
  const progress = item.opponentRevealPlay ??= { revealed: [] };
  for (const owner of opponentsOf(state, player)) {
    if (progress.revealed.some(row => row.owner === owner)) continue;
    const deck = state.players[owner].mainDeck;
    const top = deck.at(-1);
    if (!top) {
      ctx.log(`${item.entityId}: player ${owner}'s Main Deck is empty`);
      progress.revealed.push({ owner });
      continue;
    }
    const revealId = blindFuryRevealId(item.chainItemId, owner);
    const record = revealFromDeck(state, { revealId, revealingPlayerId: opponentsReveal ? owner : player, ownerId: owner,
      sourceEntityId: item.entityId, zone: "mainDeck", cardInstanceIds: [top.instanceId] });
    progress.revealed.push({ owner, revealId, instanceId: record.cardInstanceIds[0] });
    if (record.cardInstanceIds.length) ctx.log(`${item.entityId}: player ${owner} revealed ${record.cardInstanceIds[0]}`);
  }
  const ids = progress.revealed.flatMap(row => row.instanceId ? [row.instanceId] : []);
  if (ids.length && !progress.chosen) {
    if (ids.length === 1) progress.chosen = ids[0];
    else withResolutionOption(state, item, player, ids, answer => { progress.chosen = answer; });
    if (!progress.chosen) return;
  }
  if (progress.chosen && !item.revealPlayAnswer?.play) {
    const row = progress.revealed.find(entry => entry.instanceId === progress.chosen)!;
    const chosen = state.players[row.owner].mainDeck.find(card => card.instanceId === row.instanceId);
    if (chosen) {
      moveCardToZone(state, chosen, "banishment", { banishSource: item.entityId });
      ctx.log(`${item.entityId}: banished ${chosen.instanceId} into player ${chosen.ownerId}'s Banishment`);
      const blocker = freePlayBlocker(state, chosen, player);
      offerBanishedPlay(state, item, chosen, row.revealId!, blocker === undefined ? 2 : 1);
      if (blocker) ctx.log(`${item.entityId}: ${chosen.instanceId} was banished but is NOT played — ${blocker}`);
      else freePlayBanished(ctx, chosen, player, { sourceLabel: item.entityId });
    }
  }
  for (const row of progress.revealed) {
    if (row.instanceId && row.instanceId !== progress.chosen) {
      const deck = state.players[row.owner].mainDeck;
      const index = deck.findIndex(card => card.instanceId === row.instanceId);
      if (index !== -1) deck.unshift(...deck.splice(index, 1));
    }
    if (row.revealId) closeDeckReveal(state, row.revealId);
  }
  delete item.opponentRevealPlay;
}

export const BlindFury: CardDefinition = {
  entityId: BLIND_FURY_ENTITY_ID,
  name: "Blind Fury",
  cardType: "Spell",
  timing: ["action"],
  // Origins printing: 4 Energy + 2 Fury Power.
  cost: { energy: 4, powerAmount: 2, powerDomain: "Fury" },
  targets: [] as TargetSpec[],
  requires: ["reveal", "banish", "forced-play"],
  // S12: the caller resumes choices through offerBanishedPlay, rather than
  // treating freePlayBlocker's fast-path refusal as a whole-card gap.
  // CR 355.1 / 356.1.b.3; census15-boundaries-public: Show Off accepted/declined
  // elections; existing blind-fury / prod-batch13 public targets and costs.
  supportNotes: [],
  ruleBasis:
    "ogn; '[Action] Each opponent reveals the top card of their Main Deck. " +
    "Choose one and banish it, then play it, ignoring its cost. Then recycle " +
    "the rest.' — 159.2.a (Action timing), 425.1/425.3.a (reveal to all " +
    "players, snapshot at open), 424.1.a.3 (reveal ends with the ability), " +
    "428.1/428.2 (Banish into the owner's Banishment, 108.6.a/b), 356.1 " +
    "(cost ignored), the player who plays it controls it, " +
    "143.4 (default exhausted entry), 417.1 (recycle the unchosen cards).",
  resolve: ctx => resolveOpponentRevealPlay(ctx, true),
};

// ─── Registration (global side effect) ──────────────────────

export function registerBlindFury(): void {
  if (!hasCardDefinition(BlindFury.entityId)) registerCard(BlindFury);
}

registerBlindFury();

// `findUnit` is imported for the shared unit-lookup contract used by callers of
// this module; it is re-exported so a test can assert the played Unit is on the
// Board without importing effects.ts directly.
export { findUnit };
