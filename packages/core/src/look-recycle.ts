/**
 * "When you conquer here, look at the top two cards of your Main Deck. You may
 * recycle one or both of them. Put those you don't back in any order."
 *
 * This is NOT a Predict: no Predict event, no `predictRecords` entry, no use of
 * the shared `predictChoice` slot. It reuses the look-deck placement primitive
 * (`lookDeck`: recycle to the bottom, rest back on top in a stated order).
 *
 * Decisions that cannot be derived are the PLAYER'S (never defaulted, never
 * chosen for them): which looked cards are recycled, and the order of those not
 * recycled. The order is requested only when 2+ cards remain; with 0/1 kept there
 * is nothing to order. Recycling 2+ cards at once is randomized by the injected
 * RNG (417.5) — the player's listed order for them is ignored; 0 or 1 recycled
 * card consumes no RNG. A deck shorter than N is looked at in full and never
 * causes a Burn Out (432.1.c).
 *
 * Pause: `GameState.pendingLookRecycle` while waiting; answer `chooseLookRecycle`.
 * The looked ids reach ONLY the looking player's observation.
 */
import { lookDeck, lookDeckIds } from "./cards-look-deck.js";
import { interceptTopCards } from "./top-card-look.js";
import type { Rng } from "./rng.js";
import { DiscardPauseSignal } from "./discard-signal.js";
import { resolveNewestFinalized } from "./timing.js";
import type { ChooseLookRecycleAction, GameState, PlayerId } from "./types.js";

/** Open the window. Returns false (nothing opened) when the Main Deck is empty. */
export function beginLookRecycle(
  state: GameState,
  chainItemId: string,
  playerId: PlayerId,
  count: number,
  revealWindow?: NonNullable<GameState["pendingLookRecycle"]>["revealWindow"],
): boolean {
  if (state.pendingLookRecycle !== undefined) {
    throw new Error(`lookRecycle: a window is already pending on ${state.pendingLookRecycle.chainItemId}`);
  }
  const item = state.chain.find(entry => entry.chainItemId === chainItemId);
  const owner = revealWindow?.ownerId ?? playerId;
  const runeDeck = revealWindow?.zone === "runeDeck";
  const ids = runeDeck ? state.players[owner].runeDeck.slice(-count).reverse().map(card => card.instanceId) : lookDeckIds(state, owner, count);
  const looked = item && !runeDeck ? interceptTopCards(state, item, owner, `recycle:${revealWindow?.key ?? ""}`, ids) : ids;
  if (looked.length === 0) return false; // 432.1.c: nothing to look at, no Burn Out
  state.pendingLookRecycle = { chainItemId, playerId, looked, count: looked.length < ids.length ? looked.length : count, ...(revealWindow === undefined ? {} : { revealWindow }) };
  return true;
}

export function validateLookRecycleAnswer(
  state: GameState,
  action: ChooseLookRecycleAction,
): { valid: true } | { valid: false; error: string } {
  const pending = state.pendingLookRecycle;
  if (pending === undefined) return { valid: false, error: "No look window is pending" };
  if (pending.chainItemId !== action.chainItemId) {
    return { valid: false, error: `The pending look belongs to chain item ${pending.chainItemId}` };
  }
  if (pending.playerId !== action.player) return { valid: false, error: `Only player ${pending.playerId} may answer now` };
  if (pending.revealWindow?.keys ? !pending.revealWindow.keys.includes(action.sourceKey ?? "") : action.sourceKey !== undefined) {
    return { valid: false, error: "Choose an applicable reveal replacement" };
  }
  const seen = new Set<string>();
  for (const id of action.recycle) {
    if (!pending.looked.includes(id)) return { valid: false, error: `${id} is not among the looked cards` };
    if (seen.has(id)) return { valid: false, error: `duplicate recycle id ${id}` };
    seen.add(id);
  }
  const kept = pending.looked.filter((id) => !seen.has(id));
  if (kept.length >= 2) {
    if (action.order === undefined) return { valid: false, error: `the order of the ${kept.length} remaining cards is required (D7)` };
    if (action.order.length !== kept.length || new Set(action.order).size !== kept.length || !action.order.every((id) => kept.includes(id))) {
      return { valid: false, error: "order must be exactly the cards not recycled, each once" };
    }
  } else if (action.order !== undefined) {
    const same = action.order.length === kept.length && action.order.every((id, i) => id === kept[i]);
    if (!same) return { valid: false, error: "order must be absent (or exactly the single kept card) when fewer than 2 cards remain" };
  }
  return { valid: true };
}

/** Every legal answer (for getLegalActions). */
export function enumerateLookRecycleAnswers(
  looked: readonly string[],
): Array<{ recycle: string[]; order?: string[] }> {
  const out: Array<{ recycle: string[]; order?: string[] }> = [];
  const permutations = (ids: string[]): string[][] =>
    ids.length <= 1 ? [ids] : ids.flatMap((id, i) => permutations([...ids.slice(0, i), ...ids.slice(i + 1)]).map((p) => [id, ...p]));
  for (let mask = 0; mask < 1 << looked.length; mask++) {
    const recycle = looked.filter((_, i) => (mask & (1 << i)) !== 0);
    const kept = looked.filter((_, i) => (mask & (1 << i)) === 0);
    if (kept.length >= 2) for (const order of permutations(kept)) out.push({ recycle, order });
    else out.push({ recycle });
  }
  return out;
}

/** Apply a validated answer, then resume the paused resolution. */
export function applyLookRecycleAnswer(state: GameState, action: ChooseLookRecycleAction, rng: Rng): void {
  const check = validateLookRecycleAnswer(state, action);
  if (!check.valid) throw new Error(`chooseLookRecycle: ${check.error}`);
  const pending = state.pendingLookRecycle!;
  if (pending.replay && pending.revealWindow?.revealId) {
    const { before, samples } = pending.replay;
    const item = before.chain.find(entry => entry.chainItemId === pending.chainItemId)!;
    const window = pending.revealWindow;
    (item.revealAnswers ??= []).push({ revealId: window.revealId!, consumerId: window.consumerId,
      sourceKey: action.sourceKey ?? window.key, looked: pending.looked[0]!, recycle: action.recycle.length > 0 });
    if (samples.length) item.revealRandomPrefix = samples;
    for (const key of Object.keys(state) as (keyof GameState)[]) {
      if (key !== "executionConfig") Reflect.deleteProperty(state, key);
    }
    const { executionConfig: _locked, ...fields } = before;
    Object.assign(state, fields);
    try { resolveNewestFinalized(state, rng); } catch (error) { if (!(error instanceof DiscardPauseSignal)) throw error; }
    return;
  }
  // Normalize to looked order first so the player's listing order never matters.
  let recycle = pending.looked.filter((id) => action.recycle.includes(id));
  // 417.5: 2+ cards Recycled simultaneously go to the bottom in RANDOM order.
  if (recycle.length >= 2) recycle = rng.shuffle(recycle);
  const kept = pending.looked.filter((id) => !action.recycle.includes(id));
  const topOrder = kept.length >= 2 ? [...action.order!] : kept;
  const owner = pending.revealWindow?.ownerId ?? pending.playerId;
  if (pending.revealWindow?.zone === "runeDeck") {
    const deck = state.players[owner].runeDeck;
    if (deck.at(-1)?.instanceId !== pending.looked[0]) throw new Error("Looked rune left the top of its deck");
    if (recycle.length) deck.unshift(deck.pop()!);
  } else lookDeck(state, owner, pending.count, { recycle, topOrder });
  delete state.pendingLookRecycle;
  const item = state.chain.find((entry) => entry.chainItemId === action.chainItemId);
  if (item === undefined) throw new Error(`chooseLookRecycle: chain item ${action.chainItemId} vanished`);
  item.lookRecycleAnswered = true;
  // B2: a Void Hatchling window is consumed once per reveal resolution (370.2).
  if (pending.revealWindow !== undefined) {
    const window = pending.revealWindow;
    item.revealLookDone = [...(item.revealLookDone ?? []), `${window.revealId ?? ""}:${window.consumerId}:${action.sourceKey ?? window.key}`];
    const answered = state.predictChoice;
    if (item.triggeredPredictWindow === "answered" && answered?.sourceEntityId === item.entityId && answered.playerId === pending.playerId) {
      const remaining = (ids: string[]) => ids.filter(id => !recycle.includes(id));
      answered.looked = remaining(answered.looked);
      answered.choice.recycle = remaining(answered.choice.recycle);
      if (answered.choice.topOrder) answered.choice.topOrder = remaining(answered.choice.topOrder);
    }
  }
  // B2: the resumed resolution may open the NEXT Void Hatchling window (serial, 370.2); that pause is a
  // legitimate end state of this answer (the new pendingLookRecycle is already written).
  try {
    resolveNewestFinalized(state, rng);
  } catch (error) {
    if (!(error instanceof DiscardPauseSignal)) throw error;
  }
}
