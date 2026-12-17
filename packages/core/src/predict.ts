/**
 * Predict shared primitive (Core Rules 2026-10-09, rule 437).
 *
 * Rule evidence:
 *  - 437.1: Predicting a card is looking at a single card from the top of the
 *    Main Deck and choosing whether or not to Recycle it.
 *  - 437.1.a: when more than one card is Predicted, the player looks at that
 *    many cards, Recycles any number of them, then puts the rest back on top
 *    of their Main Deck in any order.
 *  - 437.2: Predicting is a Limited Action — only when a game effect
 *    instructs it. This module is therefore invoked by effects; it is NOT a
 *    Discretionary Action and is not enumerated by getLegalActions.
 *  - 437.4: Predicting more cards than are in the Main Deck Predicts as many
 *    as possible; it does NOT cause a Burn Out (437.4.a).
 *
 * The engine stores the top of the Main Deck as the LAST array element
 * (`drawCardsEffect` pops). This primitive preserves that convention:
 * `looked[0]` is the topmost card, and `topOrder[0]` becomes the new top card.
 * Rule 417.5 randomizes simultaneous Main Deck recycles with the injected RNG.
 *
 * Failure contract: all arguments are validated BEFORE any mutation. An
 * unknown / duplicated recycle id, or a topOrder that is not exactly the
 * unrecycled set, throws and leaves the deck byte-identical.
 *
 * Round 25 Stream F: `predictLookedIds` and `validatePredictChoice` expose the
 * same validation WITHOUT mutation. A real card consumer needs the looked ids
 * BEFORE it resolves a player's choice (and to validate that choice before
 * paying/mutating anything); `predict` itself is now just "validate, then
 * mutate" over the verified plan. Both helpers preserve the exact error
 * messages of the original primitive.
 *
 * Individual card consumers provide their resolution RNG.
 *
 * Round 29 Stream A: the CHOICE is now GameState. A Predict looks at the top
 * cards and THEN asks the player what to do with them (437.1.a), which is a
 * decision the engine cannot derive. It used to live in a module-level queue,
 * which meant a replay had to re-submit the same choices out-of-band and two
 * runs of the same seed could diverge. The choice is now written to
 * `GameState.predictChoice` (one slot — a player looks at one set at a time),
 * validated BEFORE it is stored, and every resolved Predict appends a
 * `GameState.predictRecords` entry. Both keys are deleted (never emptied) when
 * empty, so a game without Predict keeps its exact serialized shape.
 */
import { clearEmpowerStacks } from "./empower-stacks.js";
import type {
  CardInstance,
  ChoosePredictAction,
  GameState,
  PlayerId,
  PredictChoiceState,
  PredictRecord,
} from "./types.js";
import { clearMarkedDamage } from "./effects.js";
import { recordRecycledCards } from "./occurrences.js";
import type { Rng } from "./rng.js";


export type PredictPlacement = "top" | "bottom";

const PLACEMENT_KIND = "placement";

export interface PredictChoice {
  /** Looked cards selected to Recycle; submission order does not determine placement. */
  recycle?: readonly string[];
  /**
   * The unrecycled cards in their new top-to-bottom order. Must contain
   * exactly the looked cards that were not recycled. Omitted = keep their
   * original top-to-bottom order.
   */
  topOrder?: readonly string[];
}

export interface PredictResult {
  /** The cards looked at, top first. */
  looked: string[];
  /** The cards Recycle'd to the bottom, in placement order. */
  recycled: string[];
  /** The cards returned to the top, top first. */
  topOrder: string[];
}

/** A fully validated Predict plan. Internal shape shared by both entries. */
export interface ValidatedPredict {
  /** Looked cards, top first. */
  looked: string[];
  lookedCards: CardInstance[];
  /** Cards to Recycle, in placement order. */
  recycled: string[];
  /** Unrecycled cards in their new top-to-bottom order. */
  topOrder: string[];
}

const PREFIX = "predict";

function assertCount(count: number): void {
  if (!Number.isInteger(count) || count < 0) {
    throw new Error(`${PREFIX}: count must be a non-negative integer (got ${String(count)})`);
  }
}

function playerOf(state: GameState, playerId: PlayerId) {
  const player = state.players[playerId];
  if (player === undefined) {
    throw new Error(`${PREFIX}: player ${String(playerId)} does not exist`);
  }
  return player;
}

/**
 * The instance ids an instructed Predict of `count` cards would look at,
 * top-first. Pure: no card is moved and no RNG is consumed.
 */
export function predictLookedIds(
  state: GameState,
  playerId: PlayerId,
  count: number,
): string[] {
  assertCount(count);
  const player = playerOf(state, playerId);
  const actual = Math.min(count, player.mainDeck.length);
  return player.mainDeck
    .slice(player.mainDeck.length - actual)
    .reverse()
    .map((card) => card.instanceId);
}

/**
 * Validate a choice against an EXPLICIT top-first looked list, without
 * touching the deck. Shared by `validatePredictChoice` (which derives the
 * looked list from the current Main Deck) and by
 * `submitPredictChoiceToState` (which receives the list the player was
 * actually shown).
 */
function validateChoiceAgainstLooked(
  looked: readonly string[],
  choice: PredictChoice = {},
): { recycled: string[]; topOrder: string[] } {
  const lookedSet = new Set(looked);

  const recycled = [...(choice.recycle ?? [])];
  const recycleSet = new Set<string>();
  for (const instanceId of recycled) {
    if (!lookedSet.has(instanceId)) {
      throw new Error(`${PREFIX}: recycle id "${instanceId}" is not among the predicted cards`);
    }
    if (recycleSet.has(instanceId)) {
      throw new Error(`${PREFIX}: duplicate recycle id "${instanceId}"`);
    }
    recycleSet.add(instanceId);
  }

  const remaining = looked.filter((instanceId) => !recycleSet.has(instanceId));
  let topOrder: string[];
  if (choice.topOrder === undefined) {
    topOrder = remaining;
  } else {
    topOrder = [...choice.topOrder];
    if (topOrder.length !== remaining.length) {
      throw new Error(
        `${PREFIX}: topOrder must contain exactly the ${remaining.length} unrecycled card(s) (got ${topOrder.length})`,
      );
    }
    const seen = new Set<string>();
    for (const instanceId of topOrder) {
      if (!remaining.includes(instanceId)) {
        throw new Error(`${PREFIX}: topOrder id "${instanceId}" is not an unrecycled predicted card`);
      }
      if (seen.has(instanceId)) {
        throw new Error(`${PREFIX}: duplicate topOrder id "${instanceId}"`);
      }
      seen.add(instanceId);
    }
  }

  return { recycled, topOrder };
}

/**
 * Round 30 Stream A — validate a `choosePredict` answer against the stored
 * look, reused by `actions.ts` so the action and the state seam share ONE
 * validation contract. Throws the same errors as `validateChoiceAgainstLooked`;
 * returns nothing (the caller only needs the decision).
 */
export function validateChoosePredictChoice(
  looked: readonly string[],
  choice: PredictChoice = {},
): void {
  validateChoiceAgainstLooked(looked, choice);
}

/**
 * Keeper's Verdict): exactly one looked card, and a placement that the
 * `recycle` / `topOrder` fields actually encode.
 *
 * The encoding is the one `submitDeckPlacementChoice` writes and the card
 * resolver reads: TOP = `topOrder: [id]`, BOTTOM = `recycle: [id]` (417.1.a).
 * An action that states a `placement` disagreeing with its own encoding is
 * rejected rather than silently trusting one half — the answer determines a
 * card's zone, so an ambiguous answer is a failure, not a default.
 *
 * @throws Error when the look is not a single card, the placement value is not
 *         `"top"`/`"bottom"`, or it contradicts `recycle`/`topOrder`.
 */
export function validateChoosePredictPlacement(
  looked: readonly string[],
  choice: PredictChoice & { placement?: PredictPlacement },
): PredictPlacement {
  if (looked.length !== 1) {
    throw new Error(
      `${PREFIX}: a deck placement answers exactly one card (got ${looked.length})`,
    );
  }
  const placement = choice.placement;
  if (placement !== undefined && placement !== "top" && placement !== "bottom") {
    throw new Error(
      `${PREFIX}: placement must be "top" or "bottom" (got ${String(placement)})`,
    );
  }
  const instanceId = looked[0]!;
  const recycled = choice.recycle ?? [];
  const topOrder = choice.topOrder ?? [];
  for (const id of [...recycled, ...topOrder]) {
    if (id !== instanceId) {
      throw new Error(`${PREFIX}: a deck placement may only name the placed card "${instanceId}"`);
    }
  }
  if (recycled.length > 0 && topOrder.length > 0) {
    throw new Error(`${PREFIX}: a deck placement cannot be both "top" and "bottom" (417.1.a)`);
  }
  // The encoding alone decides the destination when the field is absent, so
  // the state seam and this action share one source of truth.
  const encoded: PredictPlacement = recycled.length > 0 ? "bottom" : "top";
  if (placement !== undefined && placement !== encoded) {
    throw new Error(
      `${PREFIX}: placement "${placement}" contradicts the answer's encoding ` +
        `(${encoded === "bottom" ? "recycle" : "topOrder"} names "${instanceId}")`,
    );
  }
  return placement ?? encoded;
}

/**
 * look. Every other module (cards-predict / look-deck / vision) treats the
 * slot as a look, so they ask this first instead of guessing from `looked`.
 */
export function isPendingDeckPlacement(pending: PredictChoiceState | undefined): boolean {
  return pending !== undefined && pending.kind === PLACEMENT_KIND;
}

/**
 * pending slot (`kind: "placement"`). Written UNANSWERED: exactly like a
 * Predict look, the owner answers with the `choosePredict` action, and only
 * `applyAction` sets `answered`. The card's resolver then consumes the answer
 * through `consumePredictChoiceFromState` and calls `placeCardOnDeck`.
 *
 * The same one-slot contract as a Predict applies (436.1.a): a DIFFERENT
 * player cannot already hold an unresolved choice; the same player's earlier
 * answer is replaced.
 *
 * @throws Error on a missing player, a look that is not one card, or another
 *         player's unresolved choice.
 */
export function submitDeckPlacementToState(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
  sourceEntityId: string,
): PredictChoiceState {
  playerOf(state, playerId);
  const looked = [instanceId];
  const pending = state.predictChoice;
  if (pending !== undefined && pending.playerId !== playerId) {
    throw new Error(
      `${PREFIX}: player ${String(pending.playerId)} already has an unresolved Predict ` +
        `(rule 436.1.a) — player ${String(playerId)} cannot also be looking`, // RULE-DELETED-IN-1.5: 待语义复核
    );
  }
  const entry: PredictChoiceState = {
    playerId,
    looked,
    sourceEntityId,
    // No answer yet: an empty `recycle` + absent `topOrder` reads as "keep on
    // top", which is only the DEFAULT contract of a look. For a placement the
    // resolver refuses to run on an unanswered entry, so no silent top.
    choice: { recycle: [] },
    turnCount: state.turnCount,
    answered: false,
    kind: PLACEMENT_KIND,
  };
  state.predictChoice = entry;
  return entry;
}

/**
 * Validate a Predict choice against the current Main Deck WITHOUT mutating
 * anything. Throws exactly like `predict` on a malformed choice.
 */
export function validatePredictChoice(
  state: GameState,
  playerId: PlayerId,
  count: number,
  choice: PredictChoice = {},
): ValidatedPredict {
  assertCount(count);
  const player = playerOf(state, playerId);

  // 436.4: predict as many as possible, never a Burn Out. // RULE-DELETED-IN-1.5: 待语义复核
  const actual = Math.min(count, player.mainDeck.length);
  // Top = last element; return top-first for the caller.
  const lookedCards = player.mainDeck.slice(player.mainDeck.length - actual).reverse();
  const looked = lookedCards.map((card) => card.instanceId);

  const { recycled, topOrder } = validateChoiceAgainstLooked(looked, choice);
  return { looked, lookedCards, recycled, topOrder };
}

/**
 * Execute an instructed Predict of `count` cards for `playerId`.
 *
 * @throws Error when `count` is not a non-negative integer or a choice names a
 *         card outside the looked set / duplicates a card; state unchanged.
 */
export function predict(
  state: GameState,
  playerId: PlayerId,
  count: number,
  choice: PredictChoice = {},
  rng?: Rng,
): PredictResult {
  const { looked, lookedCards, recycled: selected, topOrder } = validatePredictChoice(
    state,
    playerId,
    count,
    choice,
  );
  const player = state.players[playerId];
  const actual = looked.length;
  if (selected.length > 1 && !rng) throw new Error("predict: simultaneous Recycle requires the resolution RNG (417.5)");
  const recycled = selected.length > 1 ? rng!.shuffle(looked.filter(id => selected.includes(id))) : selected;

  // ── Mutate only after full validation ───────────────────────
  // Remove the looked block from the deck by object identity. Because the
  // block is the last `actual` elements, preserve everything below it.
  const lookedObjects = new Map<string, CardInstance>(
    lookedCards.map((card) => [card.instanceId, card]),
  );
  player.mainDeck.splice(player.mainDeck.length - actual, actual);

  // 417.1.a / 124.1: recycled Main Deck cards go to the bottom (front) as new
  // Non-Board objects; statuses and attachments are cleared.
  const recycledCards: CardInstance[] = [];
  for (const instanceId of recycled) {
    const card = lookedObjects.get(instanceId)!;
    card.zone = "mainDeck";
    card.battlefieldIndex = undefined;
    card.attachedToInstanceId = undefined;
    clearMarkedDamage(card);
    card.modifiers = [];
    card.buffs = 0;
    card.exhausted = false;
    card.stunned = false;
    clearEmpowerStacks(card);
    card.hidden = false;
    card.controllerId = card.ownerId;
    recycledCards.push(card);
  }
  player.mainDeck.splice(0, 0, ...recycledCards);
  recordRecycledCards(state, playerId, recycled);

  // Return the rest to the top in the chosen order. The engine's top is the
  // last array element, so push the reversed list (topOrder[0] ends on top).
  for (const instanceId of [...topOrder].reverse()) {
    const card = lookedObjects.get(instanceId)!;
    card.zone = "mainDeck";
    player.mainDeck.push(card);
  }

  return { looked, recycled, topOrder };
}

// ─── Choice as GameState (Round 29 Stream A) ─────────────────

/** How many resolved Predicts `predictRecords` keeps (newest retained). */
export const PREDICT_RECORD_LIMIT = 16;

/**
 * Store a player's answer to a pending Predict in the GameState.
 *
 * The choice is validated against `looked` BEFORE anything is written, so a
 * malformed submission leaves the state byte-identical (no residue that could
 * be consumed by a later Predict). `looked` is the top-first list the player
 * was actually shown; a caller that does not know it may pass
 * `predictLookedIds(...)` from the same state.
 *
 * A second submission for the SAME player at the same turn replaces the first
 * (one slot, latest answer wins); a submission for a DIFFERENT player while one
 * is pending throws, because two players cannot both hold an unresolved look.
 *
 * @throws Error on an invalid choice or a conflicting pending choice.
 */
export function submitPredictChoiceToState(
  state: GameState,
  playerId: PlayerId,
  looked: readonly string[],
  choice: PredictChoice = {},
  sourceEntityId = "predict",
): PredictChoiceState {
  playerOf(state, playerId);

  // Validate first: nothing below may run on a malformed choice.
  const { recycled, topOrder } = validateChoiceAgainstLooked(looked, choice);

  const pending = state.predictChoice;
  if (pending !== undefined && pending.playerId !== playerId) {
    throw new Error(
      `${PREFIX}: player ${String(pending.playerId)} already has an unresolved Predict ` +
        `(rule 436.1.a) — player ${String(playerId)} cannot also be looking`, // RULE-DELETED-IN-1.5: 待语义复核
    );
  }

  const entry: PredictChoiceState = {
    playerId,
    looked: [...looked],
    sourceEntityId,
    choice: {
      recycle: [...recycled],
      // Omit `topOrder` entirely when the caller did not choose an order: the
      // stored shape then means "keep the original top-to-bottom order", which
      // is exactly what `validatePredictChoice` does with an undefined field.
      ...(choice.topOrder === undefined ? {} : { topOrder: [...topOrder] }),
    },
    turnCount: state.turnCount,
    answered: false,
  };
  state.predictChoice = entry;
  return entry;
}

/**
 * Round 32 A: mark the pending Predict choice answered (436.1.a). Priority may // RULE-DELETED-IN-1.5: 待语义复核
 * pass and the Predict may resolve only after this. No-op when nothing pends.
 */
export function markPredictChoiceAnswered(state: GameState): void {
  if (state.predictChoice !== undefined) state.predictChoice.answered = true;
}

/**
 * Remove and return the pending Predict choice for `playerId`.
 *
 * When `expectedLooked` is supplied, the pending choice is only returned if it
 * was made about exactly that multiset of cards (top-first order is not part of
 * the identity — a look is a set of cards the player saw). A choice made about
 * a different look is STALE: it is deleted and `undefined` is returned, so a
 * resolution falls back to the legal default and the answer can never be
 * applied to a deck the player did not look at (436.1.a). Either way the answer // RULE-DELETED-IN-1.5: 待语义复核
 * is consumed — an unresolved answer must never leak into a later Predict.
 *
 * Returns `undefined` when nothing is pending, when the pending choice belongs
 * to another player, or when it was submitted in an earlier turn.
 *
 * The key is DELETED, never set to an empty value, so consuming the last choice
 * restores the exact pre-Predict serialized shape.
 */
export function consumePredictChoiceFromState(
  state: GameState,
  playerId: PlayerId,
  expectedLooked?: readonly string[],
): PredictChoiceState | undefined {
  const pending = state.predictChoice;
  if (pending === undefined) return undefined;
  // A choice from an earlier turn is stale AND dead: delete it rather than
  // leaving a key behind that no later Predict may ever use (436.1.a). // RULE-DELETED-IN-1.5: 待语义复核
  if (pending.turnCount !== state.turnCount) {
    delete state.predictChoice;
    return undefined;
  }
  if (pending.playerId !== playerId) return undefined;
  delete state.predictChoice;
  if (expectedLooked !== undefined && !sameMultiset(pending.looked, expectedLooked)) {
    return undefined;
  }
  return pending;
}

/** Multiset equality: same cards, order irrelevant. */
function sameMultiset(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const counts = new Map<string, number>();
  for (const id of a) counts.set(id, (counts.get(id) ?? 0) + 1);
  for (const id of b) {
    const left = counts.get(id);
    if (left === undefined || left === 0) return false;
    counts.set(id, left - 1);
  }
  return true;
}

/**
 * Drop a pending Predict choice that did not resolve in the turn it was made
 * in. Called on end of turn: a "look at the top N" decision cannot legally
 * outlive the effect that created it (436.1.a), and keeping it would let a // RULE-DELETED-IN-1.5: 待语义复核
 * later Predict consume a stale answer about a different deck order.
 */
export function purgeStalePredictChoice(state: GameState): boolean {
  const pending = state.predictChoice;
  if (pending === undefined || pending.turnCount === state.turnCount) return false;
  delete state.predictChoice;
  return true;
}

/** Each permutation and cut gives one ordered top/bottom partition. Keep-all in looked order is first. */
export function buildChoosePredictActions(
  state: GameState,
  playerId: PlayerId,
): ChoosePredictAction[] {
  const pending = state.predictChoice;
  if (pending === undefined || pending.playerId !== playerId || pending.answered === true) return [];

  const looked = pending.looked;


  // (107.6.f). Enumerated in a fixed order (top, then bottom) so a policy
  // reading the list is deterministic, and each action carries `placement`
  // together with the encoding `validateChoosePredictPlacement` checks.
  if (isPendingDeckPlacement(pending) && looked.length === 1) {
    const instanceId = looked[0]!;
    return [
      { type: "choosePredict", player: playerId, recycle: [], topOrder: [instanceId], placement: "top" },
      { type: "choosePredict", player: playerId, recycle: [instanceId], placement: "bottom" },
    ];
  }

  const actions: ChoosePredictAction[] = [];
  const minKept = looked.length === 0 ? 0 : pending.takeMin ?? 0;
  function visit(ordered: string[], remaining: string[]): void {
    if (remaining.length > 0) {
      for (const card of remaining) {
        visit([...ordered, card], remaining.filter(id => id !== card));
      }
      return;
    }
    for (let keptCount = ordered.length; keptCount >= minKept; keptCount--) {
      const topOrder = ordered.slice(0, keptCount);
      const recycle = ordered.slice(keptCount);
      const original = looked.filter(id => !recycle.includes(id));
      const unchanged = topOrder.every((id, index) => id === original[index]);
      actions.push({ type: "choosePredict", player: playerId, recycle, ...(unchanged ? {} : { topOrder }) });
    }
  }
  visit([], looked);
  return actions;
}

/**
 * Append one RESOLVED Predict to the deterministic history and drop the oldest
 * entries beyond `PREDICT_RECORD_LIMIT`. Returns the stored record.
 */
export function appendPredictRecord(
  state: GameState,
  record: Omit<PredictRecord, "turnCount"> & { turnCount?: number },
): PredictRecord {
  const entry: PredictRecord = {
    playerId: record.playerId,
    sourceEntityId: record.sourceEntityId,
    looked: [...record.looked],
    recycled: [...record.recycled],
    topOrder: [...record.topOrder],
    turnCount: record.turnCount ?? state.turnCount,
  };
  const records = state.predictRecords ?? [];
  records.push(entry);
  // Oldest-first trim: the field is bounded, and which entries survive is a
  // pure function of the record sequence (deterministic).
  while (records.length > PREDICT_RECORD_LIMIT) records.shift();
  state.predictRecords = records;
  return entry;
}
