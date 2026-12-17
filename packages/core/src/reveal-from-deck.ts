/**
 * B2 throat — the ONLY sanctioned way to reveal cards from a deck (425.1 / 425.3.a).
 *
 * Every "reveal the top card of a deck" instruction in the engine goes through
 * {@link revealFromDeck}. The raw `openDeckReveal` (look-hand.ts) stays the state
 * writer, but is no longer called from card code: `reveal-from-deck.test.ts` fails
 * on any `openDeckReveal(` call site or `deckReveals` write outside this module
 * and look-hand.ts. That gate is what makes a future "would reveal" replacement
 * (Void Hatchling, errata-free text: "If you would reveal cards from a deck, look at
 * the top card first") impossible to bypass silently.
 *
 * Event: {@link RevealFromDeckEvent} (`kind: "reveal-from-deck"`) — the moment a
 * player is about to reveal from a deck (main or rune). `revealingPlayerId` is the
 * player who performs the reveal ("you" in "if you would reveal"); `deckOwnerId` is
 * whose deck it is. The two are independent: a player may reveal from an opponent's
 * deck (Blind Fury) and a player may reveal from their own deck for an opponent's
 * effect.
 *
 * ("If you would reveal cards from a deck, look at the top card first. You may recycle it. Then
 * reveal those cards.") is registered by `cards-r85-batch-b2.ts`. A later private window retains the
 * resolution entry state and random prefix. Replaying the chosen answer at its reveal preserves
 * preceding instructions and lets the revealer order multiple sources (370.2).
 *  - No applicable consumer: dispatch is "none", zero writes (byte-identical to `openDeckReveal`).
 * A consumer without `candidateKeys` cannot open a window and fails closed.
 *
 * Determinism: the throat itself reads no RNG and writes no state beyond the reveal
 * record. With no consumer registered, `revealFromDeck` is byte-identical to the
 * former direct `openDeckReveal` call.
 */
import { replayTokenChoicePrefix } from "./damage-order.js";
import type { Rng } from "./rng.js";
import { DiscardPauseSignal } from "./discard-signal.js";
import { UnsupportedRule } from "./effects.js";
import { openDeckReveal, type OpenDeckRevealOptions } from "./look-hand.js";
import { beginLookRecycle } from "./look-recycle.js";
import { interceptTopCards } from "./top-card-look.js";
import type { ChainItem, DeckRevealRecord, GameState, PlayerId } from "./types.js";

/** The moment a player is about to reveal cards from a deck (425.1, 425.3.a). */
export interface RevealFromDeckEvent {
  readonly kind: "reveal-from-deck";
  /** The player performing the reveal ("you" in "if you would reveal"). */
  readonly revealingPlayerId: PlayerId;
  /** Whose deck the cards come from. */
  readonly deckOwnerId: PlayerId;
  readonly deckKind: "main" | "rune";
  /** Number of cards about to be revealed (the snapshot length). */
  readonly count: number;
  /** Source of the reveal (audit only; no state effect). */
  readonly cause: string;
}

/** A replacement consumer of the reveal event (read-only `appliesTo`, 370.1). */
export interface RevealConsumer {
  readonly id: string;
  readonly sourceEntityId: string;
  appliesTo(state: GameState, event: RevealFromDeckEvent): boolean;
  /**
   * Source instance ids (sorted, deterministic) of the effects that apply — one "look at the top
   * card first" window each. Absent = the consumer cannot open a window (fails closed).
   */
  candidateKeys?(state: GameState, event: RevealFromDeckEvent): string[];
}

/** Input to the throat: the `openDeckReveal` options plus who reveals. */
export interface RevealFromDeckSpec extends OpenDeckRevealOptions {
  readonly alreadyLooked?: true;
  readonly revealingPlayerId: PlayerId;
  /** Audit label for the event (e.g. the card name). */
  readonly cause?: string;
}

const consumers: RevealConsumer[] = [];

let activeReveals: Set<string> | undefined;

export function withDeckRevealScope(state: GameState, item: ChainItem, rng: Rng | undefined, resolve: (rng?: Rng) => void): void {
  const sources = new Set(consumers.map(consumer => consumer.sourceEntityId));
  const onBoard = state.players.some(player => player.base.some(card => sources.has(card.entityId))) ||
    state.battlefields.some(field => field.units.some(card => sources.has(card.entityId)));
  if (!onBoard || activeReveals) return resolve(rng);
  const before = structuredClone(state);
  const samples = [...(item.revealRandomPrefix ?? [])];
  delete item.revealRandomPrefix;
  activeReveals = new Set();
  try {
    resolve(rng && replayTokenChoicePrefix(rng, samples));
  } catch (error) {
    if (error instanceof DiscardPauseSignal && state.pendingLookRecycle?.revealWindow && activeReveals.size > 1) {
      state.pendingLookRecycle.replay = { before, samples };
    }
    throw error;
  } finally {
    activeReveals = undefined;
  }
}

/** Registration-order snapshot for the execution-table fingerprint (order = dispatch order). */
export function revealConsumerTableEntries(): readonly RevealConsumer[] {
  return [...consumers];
}

/** Register a reveal consumer (idempotent by id). Production code only. */
export function registerRevealConsumer(consumer: RevealConsumer): void {
  if (consumers.some((c) => c.id === consumer.id)) return;
  consumers.push(consumer);
}

/** **Tests only**: clear the consumer list. */
export function resetRevealConsumersForTests(): void {
  consumers.length = 0;
}

/** The reveal event for a spec, built before any consumer or state read. */
export function revealEventFor(
  state: GameState,
  spec: RevealFromDeckSpec,
): RevealFromDeckEvent {
  const deck = state.players[spec.ownerId][spec.zone];
  const count = spec.cardInstanceIds?.length ?? deck.length;
  return {
    kind: "reveal-from-deck",
    revealingPlayerId: spec.revealingPlayerId,
    deckOwnerId: spec.ownerId,
    deckKind: spec.zone === "runeDeck" ? "rune" : "main",
    count,
    cause: spec.cause ?? spec.sourceEntityId,
  };
}

/** The chain item being resolved (newest finalized), if any. Read-only. */
function resolvingItem(state: GameState): ChainItem | undefined {
  let newest: ChainItem | undefined;
  for (const item of state.chain) {
    if (newest === undefined || (item.finalizedOrder ?? -1) > (newest.finalizedOrder ?? -1)) newest = item;
  }
  return newest;
}

/** Reveal records already opened by this chain item (every card-side reveal id embeds the chain item id). */
function revealOrdinal(state: GameState, chainItemId: string): number {
  return (state.deckReveals ?? []).filter((r) => r.revealId.split(":").includes(chainItemId)).length;
}

/**
 * Reveal cards from a deck through the single throat.
 *
 * @throws UnsupportedRule when a consumer has no source key or resolving chain item.
 * @throws DiscardPauseSignal while the revealing player chooses whether to recycle.
 * @throws Error / LookHandAccessError on the same malformed input as `openDeckReveal`.
 */
export function revealFromDeck(state: GameState, spec: RevealFromDeckSpec): DeckRevealRecord {
  activeReveals?.add(spec.revealId);
  const item = resolvingItem(state);
  const prior = item?.priorDeckReveals?.find(record => record.revealId === spec.revealId);
  if (prior) return prior;
  if (item?.interceptedView) {
    const previous = state.deckReveals?.find(record => record.revealId === spec.revealId);
    if (previous) return previous;
  }
  const record = revealFromDeckInner(state, spec);
  // REKSAI-BATCH — "As I'm revealed from your deck": fire the revealed-from-deck hooks AFTER the
  // reveal is actually open. Opt-in: with no hook registered this is a no-op (zero writes).
  runRevealedHooks(state, spec, record);
  return record;
}

function revealFromDeckInner(state: GameState, spec: RevealFromDeckSpec): DeckRevealRecord {
  if (spec.revealingPlayerId === undefined || state.players[spec.revealingPlayerId] === undefined) {
    throw new Error(`revealFromDeck: unknown revealingPlayerId ${String(spec.revealingPlayerId)}`);
  }
  const event = revealEventFor(state, spec);
  const applicable = consumers.filter((c) => c.appliesTo(state, event));
  const item = resolvingItem(state);
  const ordinal = item === undefined ? 0 : revealOrdinal(state, item.chainItemId);
  const fail = (consumer: RevealConsumer, key: string, why: string): never => {
    throw new UnsupportedRule(
      "reveal-from-deck",
      `replacement "${consumer.id}" (${consumer.sourceEntityId}) card ${key} applies to reveal ordinal ${ordinal} ` +
        `(${spec.sourceEntityId}): ${why} (B2 ruling B, fail-closed)`,
    );
  };
  for (const consumer of applicable) {
    const keys = consumer.candidateKeys?.(state, event) ?? [];
    if (keys.length === 0) fail(consumer, consumer.sourceEntityId, "consumer cannot open a look window");
    if (item === undefined) fail(consumer, keys[0]!, "no resolving chain item to resume");
    for (const answer of item!.revealAnswers?.filter(answer => answer.revealId === spec.revealId && answer.consumerId === consumer.id) ?? []) {
      const key = `${spec.revealId}:${consumer.id}:${answer.sourceKey}`;
      if (item!.revealLookDone?.includes(key)) continue;
      const deck = state.players[spec.ownerId][spec.zone];
      if (!keys.includes(answer.sourceKey) || deck.at(-1)?.instanceId !== answer.looked) throw new Error("Deck reveal replay diverged");
      if (answer.recycle) {
        const positions = spec.cardInstanceIds?.map(id => deck.findIndex(card => card.instanceId === id));
        if (positions?.some(position => position < 0)) throw new Error("Deck reveal selection left its deck");
        const top = deck.pop()!;
        deck.unshift(top);
        if (positions) spec = { ...spec, cardInstanceIds: positions.map(position => deck[position]!.instanceId) };
      }
      (item!.revealLookDone ??= []).push(key);
    }
    const done = item!.revealLookDone ?? [];
    const remaining = keys.filter(key => !done.includes(`${spec.revealId}:${consumer.id}:${key}`));
    const next = remaining[0];
    if (next === undefined) continue; // this consumer's effects are all spent for this reveal (370.2)
    // 432.1.c: nothing to look at -> no window (callers do not reveal an empty deck anyway).
    if (!state.players[spec.ownerId][spec.zone].length) continue;
    const prefix = state.deckReveals?.filter(record => record.revealId.split(":").includes(item!.chainItemId));
    if (prefix?.length) item!.priorDeckReveals = [...new Map([...(item!.priorDeckReveals ?? []), ...prefix].map(record => [record.revealId, record])).values()];
    if (!beginLookRecycle(state, item!.chainItemId, spec.revealingPlayerId, 1, { consumerId: consumer.id, key: next,
      ownerId: spec.ownerId, zone: spec.zone, revealId: spec.revealId, ...(remaining.length > 1 && { keys: remaining }) })) {
      item!.revealLookDone = [...done, `${spec.revealId}:${consumer.id}:${next}`];
      return revealFromDeckInner(state, { ...spec, cardInstanceIds: spec.cardInstanceIds?.filter(id =>
        state.players[spec.ownerId][spec.zone].some(card => card.instanceId === id)) });
    }
    throw new DiscardPauseSignal();
  }
  if (item && spec.zone === "mainDeck" && spec.revealingPlayerId === spec.ownerId && !spec.alreadyLooked) {
    const ids = spec.cardInstanceIds ?? state.players[spec.ownerId].mainDeck.map(card => card.instanceId).reverse();
    const remaining = interceptTopCards(state, item, spec.ownerId, spec.revealId, ids);
    return openDeckReveal(state, { ...spec, cardInstanceIds: remaining });
  }
  return openDeckReveal(state, spec);
}

/**
 * REKSAI-BATCH — a "when revealed from deck" hook: called once per opened reveal with the revealed
 * cards (top-first snapshot). Unlike a replacement consumer it never pauses and never changes the
 * reveal; it only reports which cards were revealed so the card's own ability can act on them.
 */
export interface RevealedHook {
  readonly id: string;
  readonly sourceEntityId: string;
  /** Called with the (owner, revealed instance ids, top-first) for each reveal opened through the throat. */
  onRevealed(state: GameState, ownerId: PlayerId, revealedInstanceIds: readonly string[]): void;
}

const revealedHooks: RevealedHook[] = [];

/** Register a revealed-from-deck hook (idempotent by id). Production code only. */
export function registerRevealedHook(hook: RevealedHook): void {
  if (revealedHooks.some((h) => h.id === hook.id)) return;
  revealedHooks.push(hook);
}

/** Execution-table read (SEAL-FIX-2): the registered hooks in registration order (same shape as revealConsumerTableEntries). */
export function revealedHookTableEntries(): readonly RevealedHook[] {
  return [...revealedHooks];
}

/** **Tests only**: clear the revealed-hook list. */
export function resetRevealedHooksForTests(): void {
  revealedHooks.length = 0;
}

function runRevealedHooks(state: GameState, spec: RevealFromDeckSpec, record: DeckRevealRecord): void {
  if (revealedHooks.length === 0) return;
  for (const hook of revealedHooks) hook.onRevealed(state, spec.ownerId, record.cardInstanceIds);
}
