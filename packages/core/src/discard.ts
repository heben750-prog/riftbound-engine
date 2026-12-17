/**
 * Discard — rule 422 (Round 43 · Stream A).
 *
 * Rule evidence (Core Rules 2026-07-16):
 *  - 423.1: discarding moves a card from a player's hand directly into their
 *    trash without activating or executing its normal rules text.
 *  - 423.1.a: the player performing the discard chooses which cards to send to
 *    their trash, and may use Private Information to do so.
 *  - 423.1.b: "When I am discarded" / discard-triggered abilities execute
 *    after discarding has occurred. (No such ability is registered in this
 *    slice; the ordering hook is stated as a remaining gap, not simulated.)
 *  - 423.2 / 423.2.a: Discard is a Limited Action; a player must discard when
 *    instructed by a game effect or cost.
 *  - 422.4: when Discard is part of an effect, the player discards as many // RULE-DELETED-IN-1.5: 待语义复核
 *    cards as possible; if instructed to discard more than the hand holds, the
 *    rest of the DISCARD instruction is ignored. With no cards in hand the
 *    entire discard instruction is ignored.
 *  - 108.7.c: a hand is Private Information, so only its owner can choose from
 *    it. Discard therefore reads the owner's OWN hand and never opens a Reveal
 *    (that would publish cards that the rules keep private).
 *  - 429.2 / owner attribution: the discarded card enters its OWNER's trash.
 *
 * Pause protocol
 * ──────────────
 * A discard instruction sits inside a spell/ability `resolve`, which is driven
 * by `timing.ts::resolveNewestFinalized`. That function owns the post-resolve
 * steps (trash the spell, pop the Chain), so a plain `return` from `resolve`
 * would let them run while the choice is unanswered. The resolving card throws
 * `DiscardPauseSignal` after `beginDiscard` wrote the pause; `actions.ts` (the
 * action boundary) catches THAT signal only, leaving the Chain Item on the
 * Chain and every post-resolve step unexecuted. `applyDiscardChoice` completes
 * the instruction and resumes through the normal `resolveNewestFinalized`
 * path; the item's `discardAnswered` marker stops the instruction from asking
 * again.
 *
 * This module introduces no zones and no RNG; it moves cards, owns exactly one
 * pending slot, and publishes one `discarded` event per card trashed (Discarded Trigger).
 */
import { putInTrash } from "./trash-source.js";
import { clearEmpowerStacks } from "./empower-stacks.js";
import type {
  CardInstance,
  ChooseDiscardCardAction,
  DiscardCostContinuation,
  GameState,
  PendingDiscard,
  PlayerId,
} from "./types.js";
import type { Rng } from "./rng.js";
import { DiscardPauseSignal } from "./discard-signal.js";
import { resolveNewestFinalized } from "./timing.js";
import { pushTriggerEvent } from "./triggers.js";
import { recordCardDiscardedThisTurn } from "./turn-ledger.js";
import { dispatchTrashDestinationReplacement } from "./replacement.js";
import type { PendingEventCause } from "./replacement.js";
import { clearMarkedDamage } from "./effects.js";

export type { PendingDiscard } from "./types.js";

/** A discard-as-cost requirement attached to a play/repeat instruction. */
export interface DiscardCostSpec { count: number; optional: boolean }

/** Open a discard-cost pause for the calling play or repeat payment flow. */
export function beginDiscardCost(
  state: GameState,
  cost: DiscardCostSpec,
  context: {
    kind: "play" | "repeat";
    playerId: PlayerId;
    chainItemId?: string;
    /**
     * R46 — a card that is in the hand but not available to pay this cost.
     * A play-time "discard 1 as an additional cost to play me" excludes the
     * card being played, because it is still in the hand while the pause is
     * open (it must be discarded from somewhere else).
     */
    excludeInstanceId?: string;
  },
): boolean {
  assertCount(cost.count);
  if (state.pendingDiscard !== undefined) {
    throw new Error(`discard: a discard is already pending on chain item ${state.pendingDiscard.chainItemId}`);
  }
  if (context.playerId !== 0 && context.playerId !== 1) {
    throw new Error(`discard: invalid player ${String(context.playerId)}`);
  }
  const player = state.players[context.playerId];
  if (player === undefined) throw new Error(`discard: player ${context.playerId} does not exist`);
  if (cost.count === 0) return false;
  // R46: the card being played is not a legal payment for its own cost.
  const excluded = context.excludeInstanceId === undefined ? [] : [context.excludeInstanceId];
  const available = player.hand.filter((card) => !excluded.includes(card.instanceId));
  // 422.3: unlike an effect discard (422.4), a cost is unavailable unless it // RULE-DELETED-IN-1.5: 待语义复核
  // can be paid in full. Optional costs with no cards are simply not offered.
  if (available.length < cost.count) return false;
  state.pendingDiscard = {
    chainItemId: context.chainItemId ?? `discard-cost:${context.kind}:${context.playerId}`,
    playerId: context.playerId,
    remaining: cost.count,
    picked: [],
    kind: "cost",
    optional: cost.optional,
    resume: { kind: context.kind, chainItemId: context.chainItemId },
    ...(excluded.length > 0 ? { excludeInstanceIds: excluded } : {}),
  };
  return true;
}

/** True only for the cost path; legacy pauses without kind remain effects. */
export function isPendingDiscardCost(state: GameState): boolean {
  return state.pendingDiscard?.kind === "cost";
}

/** Decline an optional discard cost. Empty `discardPicked` records non-payment. */
export function declineDiscardCost(state: GameState): void {
  const pending = state.pendingDiscard;
  if (pending?.kind !== "cost" || pending.optional !== true || pending.picked.length > 0) {
    throw new Error("discard: there is no optional discard cost to decline");
  }
  const item = pending.resume?.chainItemId === undefined
    ? undefined
    : state.chain.find((entry) => entry.chainItemId === pending.resume!.chainItemId);
  if (item !== undefined) {
    item.discardAnswered = true;
    item.discardPicked = [];
  }
  delete state.pendingDiscard;
  // R46: a declined play-time cost also abandons the suspended play. Direct
  // callers that want to resume the play must read `pendingPlay` FIRST; the
  // action boundary (`actions.ts`) does exactly that.
  delete state.pendingPlay;
}

/** Pay one answer of a cost pause; caller owns the continuation. */
export function completeDiscardCost(state: GameState, action: ChooseDiscardCardAction): string[] {
  const pending = state.pendingDiscard;
  if (pending?.kind !== "cost") throw new Error("chooseDiscardCard: no discard cost is pending");
  if (pending.playerId !== action.player || pending.chainItemId !== action.chainItemId) {
    throw new Error("chooseDiscardCard: action does not answer the pending discard cost");
  }
  if (pending.excludeInstanceIds?.includes(action.instanceId) === true) {
    throw new Error(
      `chooseDiscardCard: ${action.instanceId} is the card being played and cannot pay its own discard cost (R46)`,
    );
  }
  if (!payDiscardCostFromHand(state, action.player, action.instanceId, { kind: "choice", answer: action })) return pending.picked;
  return finishDiscardCostPick(state, action.instanceId);
}

export function finishDiscardCostPick(state: GameState, instanceId: string): string[] {
  const pending = state.pendingDiscard;
  if (pending?.kind !== "cost") throw new Error("No discard cost awaiting completion");
  const picked = [...pending.picked, instanceId];
  const remaining = pending.remaining - 1;
  if (remaining > 0) {
    state.pendingDiscard = { ...pending, remaining, picked };
    return picked;
  }
  if (pending.resume?.chainItemId !== undefined) {
    const item = state.chain.find((entry) => entry.chainItemId === pending.resume!.chainItemId);
    if (item !== undefined) {
      item.discardAnswered = true;
      item.discardPicked = picked;
    }
  }
  delete state.pendingDiscard;
  // 423.1.b says discard triggers execute after the discard. Costs are still
  // discards (423.2.a/422.3), so publish one aggregate event after payment; // RULE-DELETED-IN-1.5: 待语义复核
  // trigger resolution remains the caller's responsibility (203.1/383.1).
  pushTriggerEvent(state, { kind: "discarding", playerId: pending.playerId, count: picked.length, zone: "none" });
  return picked;
}

/**
 * R85 — 403.1.b.1 / 423.1.a / 423.2.a: pay a single-card discard COST named by
 * the player at finalization time (LeBlanc Deceiver: "discard 1 and exhaust
 * me"). The named card stays in hand until the replacement is decided.
 */
export function payDiscardCostFromHand(state: GameState, playerId: PlayerId, instanceId: string, resume: DiscardCostContinuation): boolean {
  const card = state.players[playerId].hand.find(candidate => candidate.instanceId === instanceId);
  if (!card) throw new Error(`discard cost: ${instanceId} is not in player ${playerId}'s hand`);
  const outcome = trashFromHand(state, card, "discard");
  if (outcome === "pending") {
    state.pendingReplacementChoice!.discardCost = structuredClone(resume);
    return false;
  }
  if (outcome === "none") writeUnreplacedDiscardCost(state, card, playerId);
  if (resume.kind === "trigger" || resume.kind === "activation") publishNamedDiscardCost(state, playerId);
  return true;
}

export function writeUnreplacedDiscardCost(state: GameState, card: CardInstance, playerId: PlayerId): void {
  const hand = state.players[playerId].hand;
  const at = hand.indexOf(card);
  if (at < 0) throw new Error(`discard cost: ${card.instanceId} vanished from the hand`);
  hand.splice(at, 1);
  const controllerId = card.controllerId;
  clearNonBoardStatus(card);
  putInTrash(state, card);
  pushDiscardedEvent(state, card, controllerId, state.pendingDiscard ?? { kind: "cost", chainItemId: "", playerId, remaining: 0, picked: [] });
}

export function publishNamedDiscardCost(state: GameState, playerId: PlayerId, count = 1): void {
  pushTriggerEvent(state, { kind: "discarding", playerId, count, zone: "none" });
}

/**
 * Marker thrown to unwind `resolveNewestFinalized` without running its tail.
 * Defined in `discard-signal.ts` (import-free) so `damage-order.ts`, reached from `effects.ts`,
 * can throw it without importing this module's timing/combat graph (import-cycle fix, Lotus L5).
 */
export { DiscardPauseSignal };

export function isDiscardPauseSignal(value: unknown): value is DiscardPauseSignal {
  return value instanceof DiscardPauseSignal;
}

function assertCount(count: number): void {
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0) {
    throw new Error(`discard: count must be a non-negative integer, got ${String(count)}`);
  }
}

/**
 * Open the pause for "Discard `count`" by `playerId`.
 *
 * 422.4 clamps the instruction to the hand: with `count` cards or more the // RULE-DELETED-IN-1.5: 待语义复核
 * player discards exactly `count`; with fewer, they discard the whole hand and
 * the rest is ignored. A zero-card hand never pauses (the instruction is
 * ignored), and `count <= 0` is not a discard instruction at all.
 *
 * @returns true when the resolution must pause; false when it may continue.
 * @throws Error when a discard is already pending (one slot) or the player is
 *         malformed. State is untouched on every failure.
 */
export function beginDiscard(
  state: GameState,
  chainItemId: string,
  playerId: PlayerId,
  count: number,
): boolean {
  assertCount(count);
  if (count === 0 || chainItemId.length === 0) return false;
  if (playerId !== 0 && playerId !== 1) {
    throw new Error(`discard: invalid player ${String(playerId)}`);
  }
  if (state.pendingDiscard !== undefined) {
    throw new Error(
      `discard: a discard is already pending on chain item ${state.pendingDiscard.chainItemId}`,
    );
  }
  const player = state.players[playerId];
  if (player === undefined) {
    throw new Error(`discard: player ${playerId} does not exist`);
  }
  // 422.4: never ask for more cards than the hand holds; an empty hand means // RULE-DELETED-IN-1.5: 待语义复核
  // the entire discard instruction is ignored.
  const remaining = Math.min(count, player.hand.length);
  if (remaining === 0) return false;
  state.pendingDiscard = {
    chainItemId,
    playerId,
    remaining,
    picked: [],
  };
  return true;
}

/**
 * ogn-201-298). The instruction names no count the player could choose from:
 * EVERY card in the hand is discarded, so there is no per-card choice window
 * (423.1.a's choice is about WHICH cards; here all of them are named). This
 * helper therefore performs the whole-hand discard deterministically and keeps
 * the two published event shapes identical to the ordinary discard path:
 * one `discarded` per card (423.1.b) and one aggregate `discarding` event per
 * completed instruction (423.1 / 429.2).
 *
 * 422.4: an empty hand is an ordinary no-op and publishes nothing.
 *
 * @returns how many cards actually left the hand for the Trash.
 */
export function discardHandEffect(
  state: GameState,
  chainItemId: string,
  players: PlayerId | readonly PlayerId[],
): number {
  const item = state.chain.find(entry => entry.chainItemId === chainItemId);
  const saved = item?.wholeHandDiscard;
  const hands = saved?.hands ?? (typeof players === "number" ? [players] : players).map(playerId => ({
    playerId, remaining: state.players[playerId].hand.map(card => card.instanceId), count: 0,
  }));
  let total = saved?.total ?? 0;
  while (hands.length) {
    const group = hands[0]!;
    const { playerId } = group;
    const hand = state.players[playerId].hand;
    const pending: PendingDiscard = { chainItemId, playerId, remaining: group.remaining.length, picked: [] };
    while (group.remaining.length) {
      const id = group.remaining[0]!;
      const card = hand.find(card => card.instanceId === id);
      const answered = item?.wholeHandDiscard?.awaiting === id;
      if (card) {
        const outcome = answered ? "none" : trashFromHand(state, card, "effect");
        if (outcome === "pending") {
          if (!item) throw new Error("A whole-hand discard choice requires a resolving Chain item");
          item.wholeHandDiscard = { hands, total, awaiting: id };
          throw new DiscardPauseSignal();
        }
        if (outcome === "none") {
          hand.splice(hand.indexOf(card), 1);
          const controllerId = card.controllerId;
          clearNonBoardStatus(card);
          putInTrash(state, card);
          pushDiscardedEvent(state, card, controllerId, pending);
        }
      }
      if (card || answered) group.count++;
      group.remaining.shift();
      if (answered) delete item!.wholeHandDiscard;
    }
    if (group.count) pushTriggerEvent(state, { kind: "discarding", playerId, count: group.count, zone: "none" });
    total += group.count;
    hands.shift();
  }
  return total;
}

export function beginPlayerDiscards(state: GameState, chainItemId: string, players: PlayerId[], count: number): boolean {
  for (const [index, player] of players.entries()) {
    if (!beginDiscard(state, chainItemId, player, count)) continue;
    state.pendingDiscard!.nextDiscards = { players: players.slice(index + 1), count };
    return true;
  }
  return false;
}

/**
 * Validate one answer to a pending discard.
 *
 * Only the discarding player may answer, the action must name the paused Chain
 * Item, and the card must still be in THAT player's hand (423.1.a: the player
 * chooses from their own hand). Duplicate answers are impossible because each
 * chosen card leaves the hand immediately.
 */
export function validateDiscardChoice(
  state: GameState,
  action: ChooseDiscardCardAction,
): { valid: true } | { valid: false; error: string } {
  const pending = state.pendingDiscard;
  if (pending === undefined) {
    return { valid: false, error: "No discard is pending (423.1)" };
  }
  if (pending.kind === "opponentMove") {
    return { valid: false, error: "The pending pause is an opponent movement, not a discard" };
  }
  if (pending.remaining <= 0) {
    return { valid: false, error: "The pending discard instruction is already complete (422.4)" }; // RULE-DELETED-IN-1.5: 待语义复核
  }
  if (pending.playerId !== action.player) {
    return { valid: false, error: `Only player ${pending.playerId} may answer the pending discard` };
  }
  if (pending.chainItemId !== action.chainItemId) {
    return {
      valid: false,
      error: `Chain item ${action.chainItemId} is not the item awaiting a discard (423.1.a)`,
    };
  }
  // R46: a play-time discard cost has no Chain Item. Its suspension lives in
  // `pendingPlay`, which is the identity token for this pause instead.
  const playSuspension = pending.kind === "cost" && state.pendingPlay !== undefined;
  if (playSuspension) {
    if (state.pendingPlay!.playerId !== action.player) {
      return { valid: false, error: `Only player ${state.pendingPlay!.playerId} may answer the pending discard` };
    }
  } else if (!state.chain.some((item) => item.chainItemId === pending.chainItemId)) {
    return {
      valid: false,
      error: `Chain item ${pending.chainItemId} is no longer on the Chain (340.1)`,
    };
  }
  if (typeof action.instanceId !== "string" || action.instanceId.length === 0) {
    return { valid: false, error: "A discard must name a card instance (423.1.a)" };
  }
  if (pending.excludeInstanceIds?.includes(action.instanceId) === true) {
    return {
      valid: false,
      error: `${action.instanceId} is the card being played and cannot pay its own discard cost (R46)`,
    };
  }
  if (!state.players[action.player].hand.some((card) => card.instanceId === action.instanceId)) {
    return {
      valid: false,
      error: `${action.instanceId} is not in player ${action.player}'s hand (423.1.a / 108.7.c)`,
    };
  }
  return { valid: true };
}

/** 124.1: a Non-Board zone change clears combat/attachment status. */
function clearNonBoardStatus(card: CardInstance): void {
  card.zone = "trash";
  card.battlefieldIndex = undefined;
  clearMarkedDamage(card);
  card.modifiers = [];
  card.buffs = 0;
  delete card.grantedKeywords;
  delete card.grantedActivations;
  card.exhausted = false;
  card.stunned = false;
  clearEmpowerStacks(card);
  card.hidden = false;
  card.attachedToInstanceId = undefined;
  // 422 does not change ownership or control; the card simply changes zone.
  card.controllerId = card.ownerId;
}

/**
 * 367 / 369 / 370 / 429.1 — one discard's Trash write, behind the replacement
 * dispatcher.
 *
 * The card must still be in the HAND when the event is dispatched (370.3: the
 * replacement looks at the object *before* it changes zones), so the caller
 * splices it out of the hand only after this returns `"none"`. A replaced
 * discard (`"applied"`) never reaches the hand-exit or the Trash push.
 *
 * Returns the dispatch outcome. `"pending"` (372) means the choice is still
 * open: the card is in NEITHER hand NOR trash until the choice is answered, and
 * the caller must not record it in `picked` — see `applyDiscardChoice`.
 */
/**
 * Discarded Trigger — 423.1 / 429.2: publish "When I am discarded" for a card
 * that has JUST reached its owner's Trash from a hand discard. Called only after
 * the Trash write, so a replaced (`applied`) or still-pending (`pending`) discard
 * never produces it, and each card produces it exactly once.
 *
 * `controllerId` is the pre-reset snapshot (383.3.a); `clearNonBoardStatus`
 * rewrites the live field to the owner. The chain source is looked up from the
 * paused Chain Item when one exists; otherwise the event carries no source.
 */
function pushDiscardedEvent(
  state: GameState,
  card: CardInstance,
  controllerId: PlayerId,
  pending: PendingDiscard,
): void {
  // TURN-HISTORY — the single hand-to-trash discard producer: the discarding player's this-turn count.
  recordCardDiscardedThisTurn(state, controllerId);
  const causeSourceInstanceId = state.chain.find(
    (entry) => entry.chainItemId === pending.chainItemId,
  )?.instanceId;
  pushTriggerEvent(state, {
    kind: "discarded",
    sourceInstanceId: card.instanceId,
    entityId: card.entityId,
    cardType: card.cardType as "Unit" | "Spell" | "Gear",
    playerId: controllerId,
    ownerId: card.ownerId,
    fromZone: "hand",
    toZone: "trash",
    zone: "none",
    cause: pending.kind === "cost" ? "cost" : "effect",
    ...(causeSourceInstanceId === undefined ? {} : { causeSourceInstanceId }),
  });
}

function trashFromHand(
  state: GameState,
  card: CardInstance,
  cause: PendingEventCause,
): "applied" | "pending" | "none" {
  return dispatchTrashDestinationReplacement(state, card, "hand", cause, card.ownerId);
}

/**
 * Apply one answered discard.
 *
 * Moves the named card from the player's hand to its OWNER's trash (423.1 /
 * 429.2), records it on the pending instruction, and either keeps the pause
 * open for the next card or — once the instruction is complete — deletes the
 * pause and resumes the interrupted resolution exactly once. 422.4 is enforced // RULE-DELETED-IN-1.5: 待语义复核
 * here too: if the hand emptied early, the remaining discards are ignored.
 *
 * @throws Error when there is no matching pause or card. `actions.ts` validates
 *         first; reaching these throws is an engine defect.
 */
export function applyDiscardChoice(
  state: GameState,
  action: ChooseDiscardCardAction,
  rng?: Rng,
): void {
  const pending = state.pendingDiscard;
  if (pending === undefined) {
    throw new Error(`chooseDiscardCard: no discard is pending (${action.chainItemId})`);
  }
  if (pending.kind === "cost") {
    throw new Error("chooseDiscardCard: pending discard is a cost; use completeDiscardCost");
  }
  if (pending.playerId !== action.player || pending.chainItemId !== action.chainItemId) {
    throw new Error(
      `chooseDiscardCard: ${action.instanceId} does not answer the pending discard on ${pending.chainItemId}`,
    );
  }
  const hand = state.players[action.player].hand;
  const index = hand.findIndex((card) => card.instanceId === action.instanceId);
  if (index < 0) {
    throw new Error(
      `chooseDiscardCard: ${action.instanceId} is not in player ${action.player}'s hand`,
    );
  }
  const found = hand[index];
  if (found === undefined) {
    throw new Error(`chooseDiscardCard: ${action.instanceId} vanished from the hand`);
  }
  // R84: 367 / 369 / 370 / 429.1 — replaceable Trash write. 370.3 requires the
  // event to be examined while the card is still in its origin zone, so the
  // dispatch runs BEFORE the hand-exit: a consumer that performs the
  // replacement (`moveCardToZone`) locates its source container by identity and
  // would fail on a card spliced out first. No pre-Endless-Riches consumer
  // moved anything, which is why the old after-splice order went unnoticed.
  //
  // "pending" (372) keeps the documented pause contract — the paused card is
  // in NEITHER hand NOR trash and must NOT enter `picked` — so it is removed
  // from the hand here and nowhere else.
  const outcome = trashFromHand(state, found, "discard");
  if (outcome === "pending") {
    const parkedIndex = hand.indexOf(found);
    if (parkedIndex < 0) {
      throw new Error(`chooseDiscardCard: ${action.instanceId} vanished from the hand`);
    }
    hand.splice(parkedIndex, 1);
    return;
  }
  const stillInHand = hand.indexOf(found);
  if (outcome === "applied") {
    // The replacement already moved the card; a second splice would remove an
    // unrelated card from the hand.
    if (stillInHand >= 0) {
      throw new Error(
        `chooseDiscardCard: ${action.instanceId} was replaced but is still in the hand (370.1.a.1)`,
      );
    }
  } else {
    if (stillInHand < 0) {
      throw new Error(`chooseDiscardCard: ${action.instanceId} vanished from the hand`);
    }
    hand.splice(stillInHand, 1);
    const controllerId = found.controllerId;
    clearNonBoardStatus(found);
    // 423.1 / 429.2: the card goes to its OWNER's trash.
    putInTrash(state, found);
    pushDiscardedEvent(state, found, controllerId, pending);
  }
  const card = found;

  const picked = [...pending.picked, card.instanceId];
  const remaining = pending.remaining - 1;

  // 422.4: "discard as many cards as possible" — if the hand ran out, the rest // RULE-DELETED-IN-1.5: 待语义复核
  // of this discard instruction is ignored and resolution continues now.
  if (remaining > 0 && state.players[pending.playerId].hand.length > 0) {
    state.pendingDiscard = { ...pending, remaining, picked };
    return;
  }

  const item = state.chain.find((c) => c.chainItemId === pending.chainItemId);
  if (item === undefined) {
    // validateDiscardChoice guarantees the item; failing loudly beats resuming
    // a resolution that no longer exists.
    throw new Error(`chooseDiscardCard: chain item ${pending.chainItemId} vanished`);
  }
  delete state.pendingDiscard;

  // 423.1.b / Round 44 · Stream A — "When you discard one or more cards".
  // The printed condition is ONE OR MORE, so this is exactly ONE aggregate
  // event per COMPLETED instruction. Emitting
  // per card would fire every such trigger N times for a "Discard N".
  // 422.4 truncation is already reflected here (the instruction completes on // RULE-DELETED-IN-1.5: 待语义复核
  // the last card actually discarded). A zero-card discard never pauses (see
  // beginDiscard) and therefore never reaches this point.
  const discardedCount = picked.length;
  if (discardedCount > 0) {
    pushTriggerEvent(state, {
      kind: "discarding",
      playerId: pending.playerId,
      count: discardedCount,
      zone: "none",
    });
  }

  if (pending.nextDiscards && beginPlayerDiscards(state, item.chainItemId, pending.nextDiscards.players, pending.nextDiscards.count)) return;
  item.discardAnswered = true;
  item.discardPicked = picked;
  resolveNewestFinalized(state, rng);
}
