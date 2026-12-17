/**
 * R52 · WP-B — `look-deck`: "Look at the top N cards of your Main Deck."
 *
 * ── What this is (and is NOT) ────────────────────────────────
 * `predict` (436) is "look at ONE card and may Recycle it"; its N-card form is
 * still a Predict (436.1.a: look at N, Recycle any number, rest back in any // RULE-DELETED-IN-1.5: 待语义复核
 * order) and lives in `predict.ts`. `look-deck` is the OTHER printing family:
 * look at N cards, then TAKE 0..N of them somewhere (hand / trash), or put the
 * untouched part back in a stated order. Those cards never say "Predict", so
 * they must not be resolved through `predict()`:
 *
 *   - `predict()` moves only Recycle/return-to-top; it has no "into hand" or
 *     "into trash" outcome;
 *   - a look-deck choice may TAKE a card, which `PredictResult` cannot express;
 *   - a look-deck resolution must NOT append a `predictRecords` entry.
 *
 * This module is therefore the single look-deck implementation. `predict.ts`
 * is untouched and read-only for this work package.
 *
 * ── Engine primitives ────────────────────────────────────────
 *  - `lookDeckIds(state, player, count)` — pure top-first view (clamped).
 *  - `validateLookDeckChoice(...)` — pure partition validation (no mutation).
 *  - `lookDeck(state, player, count, choice)` — the ONE mutating primitive.
 *  - `LookDeckSpec` + `resolveLookDeckFor(ctx, spec, name)` — the card seam.
 *
 * Deck convention (identical to `predict.ts` / `drawCardsEffect`): the top of
 * the Main Deck is the LAST array element, so `looked[0]` is the topmost card
 * and `topOrder[0]` becomes the new top card. Recycled cards go to the FRONT
 * (bottom) in placement order (417.1 / 417.1.a / 416.1.c). Every card that // RULE-DELETED-IN-1.5: 待语义复核
 * changes to a Non-Board zone becomes a NEW object (124.1): damage, temporary
 * modifiers, buffs and statuses are cleared, and control returns to the owner.
 *
 * Failure contract: all arguments are validated BEFORE any mutation. An
 * unknown / duplicated id in any bucket, or a `topOrder` that is not exactly
 * the unplaced rest, throws and leaves the deck, hand and trash byte-identical.
 * A look that asks for more cards than the Main Deck holds looks at as many as
 * possible (436.4 / 437.4.a analog) and never causes a Burn Out. // RULE-DELETED-IN-1.5: 待语义复核
 *
 * ── Pausing for the choice (no new GameState fields) ─────────
 * The engine already has exactly ONE replayable "the player is looking at
 * private top cards" slot: `GameState.predictChoice` (types.ts), written by
 * `predict.ts::submitPredictChoiceToState`, consumed by
 * `consumePredictChoiceFromState`, blocked by `actions.ts` until answered
 * (436.1.a) and purged at end of turn. This module REUSES that slot rather than // RULE-DELETED-IN-1.5: 待语义复核
 * inventing a field (the WP red line): `submitLookDeckChoice` validates with
 * look-deck's own partition rules and writes the same shape.
 *
 * The stored `recycle` list means "these are Recycled"; `topOrder` is the kept
 * cards' order. For a TAKE card, the taken card is the first card of the kept
 * order that matches the printed filter (a player who wants a specific card
 * Recycles the others), so the ordinary `choosePredict` action enumerates a
 * total, legal answer set for every Recycle subset. No `predictRecords` entry
 * is ever written here, and a choice made about a different look is consumed
 * and discarded by the shared helper (never applied to another deck).
 *
 * The scan `look at the top` / `top N cards of your deck` returns 39 raw hits;
 * after collapsing the 3 exact duplicate rows and the reprints below, 36
 * distinct printings remain. `LOOK_DECK_CONSUMERS` classifies every one:
 * `implemented` (real engine definition here), `predict-family` (the hit is
 * the 436 Predict primitive, handled by `predict.ts`, not look-deck),
 * `variant` (same face, different collector treatment) or `out-of-scope`
 * (look-deck plus a clause no existing primitive can express).
 */
import { putInTrash } from "./trash-source.js";
import { clearEmpowerStacks } from "./empower-stacks.js";
import { cardTagsOf } from "./card-tags.js";
import { DiscardPauseSignal } from "./discard-signal.js";
import { closeDeckReveal } from "./look-hand.js";
import { revealFromDeck } from "./reveal-from-deck.js";
import { interceptTopCards, openPrivateTopLook, privateLookCount } from "./top-card-look.js";
import { spellInstructions } from "./spell-instructions.js";
import type {
  CardDefinition,
  ResolveContext,
  TriggeredAbilityDefinition,
} from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { clearMarkedDamage } from "./effects.js";
import { recordDrawGroup, recordRecycledCards } from "./occurrences.js";
import { consumePredictChoiceFromState } from "./predict.js";
import { dispatchTrashDestinationReplacement } from "./replacement.js";
import type { CardInstance, DeckRevealRecord, GameState, PlayerId, PredictChoiceState } from "./types.js";
import { drawIntoHand } from "./burnout.js";

const PREFIX = "look-deck";

/** Default `sourceEntityId` for a submission that does not name the card. */
export const LOOK_DECK_SOURCE_ENTITY_ID = "look-deck";

/** Where the cards that are neither taken nor Recycled go. */
export type LookDeckRestDestination = "recycle" | "trash" | "top";

/**
 * The card-level instruction: how many cards are looked at, how many may be
 * taken into hand, which of them are eligible, and what happens to the rest.
 *
 * `takeMax` is an UPPER bound ("You may reveal a unit … and draw it"); 0 means
 * a pure Recycle/reorder look. `eligible` is the printed restriction on the
 * taken card (no restriction = every looked card qualifies).
 */
export interface LookDeckSpec {
  /** Printed N ("look at the top N cards"). */
  readonly count: number;
  /** Maximum number of looked cards taken into hand (0 = none). */
  readonly takeMax: number;
  readonly revealTaken?: boolean;
  /**
   * PRIM-REVEAL-FROM-DECK: MINIMUM taken ("put N into your hand" is mandatory). Absent/0 = the take is
   * optional. Enforced at submission and at resolution; a mandatory look with no recorded answer fails
   * closed instead of falling back to "take none" (core-20261009: 414.1; 107.6.f analog).
   */
  readonly takeMin?: number;
  /**
   * PRIM-REVEAL-FROM-DECK: 417.5 — when 2+ cards are Recycled simultaneously they go to the bottom in a
   * RANDOM order (injected RNG). Opt-in per spec: existing look-deck consumers keep their placement-order
   * behaviour (changing it would move their RNG consumption). Fails closed when no RNG is available.
   */
  readonly randomRecycleOrder?: boolean | "from-look-order";
  /** Printed restriction on the taken card. Absent = any looked card. */
  readonly eligible?: (card: CardInstance) => boolean;
  /** Destination of the cards that are not taken (the printed "the rest"). */
  readonly restTo: LookDeckRestDestination;
  /** Printed text + rule sections this spec implements. */
  readonly ruleBasis: string;
}

/**
 * A complete look-deck decision. Every looked card is placed in exactly one of
 * the four buckets; `topOrder` omitted means "the remaining cards keep their
 * looked (top-first) order".
 */
export interface LookDeckChoice {
  /** Cards put into their owner's hand, in take order. */
  toHand?: readonly string[];
  /** Cards Recycled to the bottom of their owner's Main Deck (placement order). */
  recycle?: readonly string[];
  /** Cards put into their owner's Trash, in placement order. */
  toTrash?: readonly string[];
  /** Remaining cards' new top-to-bottom order. */
  topOrder?: readonly string[];
}

/** A fully validated look-deck plan. */
export interface LookDeckPlan {
  /** Looked cards, top first (clamped to the Main Deck size). */
  looked: string[];
  lookedCards: CardInstance[];
  toHand: string[];
  recycled: string[];
  trashed: string[];
  /** Cards returned to the top, top first. */
  topOrder: string[];
}

export interface LookDeckResult {
  revealedCards?: readonly { readonly instanceId: string; readonly entityId: string; readonly tags: readonly string[] }[];
  looked: string[];
  toHand: string[];
  recycled: string[];
  trashed: string[];
  topOrder: string[];
}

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
 * The instance ids an instructed look at `count` cards would see, top-first.
 * Pure: no card is moved, no RNG is consumed, and no Burn Out can occur
 * (the same clamp as the 436.4 Predict rule). // RULE-DELETED-IN-1.5: 待语义复核
 */
export function lookDeckIds(state: GameState, playerId: PlayerId, count: number): string[] {
  assertCount(count);
  const player = playerOf(state, playerId);
  const actual = Math.min(count, player.mainDeck.length);
  return player.mainDeck
    .slice(player.mainDeck.length - actual)
    .reverse()
    .map((card) => card.instanceId);
}

/**
 * Validate a look-deck choice against the CURRENT Main Deck, without mutating
 * anything. Throws exactly like `lookDeck` on a malformed choice.
 *
 * The four buckets must be a partition of the looked cards:
 *   toHand ⊎ recycle ⊎ toTrash ⊎ topOrder = looked.
 */
export function validateLookDeckChoice(
  state: GameState,
  playerId: PlayerId,
  count: number,
  choice: LookDeckChoice = {},
): LookDeckPlan {
  assertCount(count);
  const player = playerOf(state, playerId);

  // 436.4 analog: look at as many as are actually there. // RULE-DELETED-IN-1.5: 待语义复核
  const actual = Math.min(count, player.mainDeck.length);
  const lookedCards = player.mainDeck.slice(player.mainDeck.length - actual).reverse();
  const looked = lookedCards.map((card) => card.instanceId);
  const lookedSet = new Set(looked);

  const seen = new Set<string>();
  const bucket = (name: "toHand" | "recycle" | "toTrash", ids: readonly string[] | undefined): string[] => {
    const out: string[] = [];
    for (const instanceId of ids ?? []) {
      if (!lookedSet.has(instanceId)) {
        throw new Error(`${PREFIX}: ${name} id "${instanceId}" is not among the looked cards`);
      }
      if (seen.has(instanceId)) {
        throw new Error(`${PREFIX}: duplicate ${name} id "${instanceId}"`);
      }
      seen.add(instanceId);
      out.push(instanceId);
    }
    return out;
  };

  const toHand = bucket("toHand", choice.toHand);
  const recycled = bucket("recycle", choice.recycle);
  const trashed = bucket("toTrash", choice.toTrash);

  const remaining = looked.filter((instanceId) => !seen.has(instanceId));
  let topOrder: string[];
  if (choice.topOrder === undefined) {
    topOrder = remaining;
  } else {
    topOrder = [...choice.topOrder];
    if (topOrder.length !== remaining.length) {
      throw new Error(
        `${PREFIX}: topOrder must contain exactly the ${remaining.length} unplaced card(s) (got ${topOrder.length})`,
      );
    }
    const ordered = new Set<string>();
    for (const instanceId of topOrder) {
      if (!remaining.includes(instanceId)) {
        throw new Error(`${PREFIX}: topOrder id "${instanceId}" is not an unplaced looked card`);
      }
      if (ordered.has(instanceId)) {
        throw new Error(`${PREFIX}: duplicate topOrder id "${instanceId}"`);
      }
      ordered.add(instanceId);
    }
  }

  return { looked, lookedCards, toHand, recycled, trashed, topOrder };
}

/**
 * 124.1: a Main Deck card changing to a Non-Board zone becomes a NEW object.
 * Mirrors the reset `predict.ts` applies to Recycled cards (it is not exported
 * there, and `predict.ts` is read-only for this work package).
 */
function resetNonBoardObject(card: CardInstance, zone: "hand" | "trash" | "mainDeck"): void {
  card.zone = zone;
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
}

/**
 * Execute an instructed look at the top `count` cards for `playerId`.
 *
 * Placement (rules 107.6.f / 124.1 / 417.1 / 428 + the printed clause):
 *   - `toHand`   → the owner's hand (owner-routed, 107.6.f);
 *   - `recycle`  → the bottom of the owner's Main Deck (front), 417.1.a;
 *   - `toTrash`  → the owner's Trash;
 *   - `topOrder` → the top, `topOrder[0]` topmost.
 *
 * @throws Error when `count` is not a non-negative integer or the choice is not
 *         a partition of the looked cards; state unchanged in every such case.
 */
export function lookDeck(
  state: GameState,
  playerId: PlayerId,
  count: number,
  choice: LookDeckChoice = {},
  handInstruction: "put" | "draw" = "put",
): LookDeckResult {
  const plan = validateLookDeckChoice(state, playerId, count, choice);
  const player = playerOf(state, playerId);
  const actual = plan.looked.length;
  const byId = new Map(plan.lookedCards.map((card) => [card.instanceId, card]));

  // ── Mutate only after full validation ───────────────────────
  // Remove the looked block (the last `actual` elements) by position; the
  // validation above already proved every id belongs to exactly that block.
  player.mainDeck.splice(player.mainDeck.length - actual, actual);

  const handSizeBefore = player.hand.length;
  for (const instanceId of plan.toHand) {
    const card = byId.get(instanceId)!;
    resetNonBoardObject(card, "hand");
    if (handInstruction === "draw") drawIntoHand(state, card.ownerId, card, "effect");
    else state.players[card.ownerId]!.hand.push(card);
  }
  if (handInstruction === "draw") recordDrawGroup(state, playerId, handSizeBefore);

  // 417.1.a: Recycled cards go to the bottom (array front) in placement order.
  const recycledCards: CardInstance[] = [];
  for (const instanceId of plan.recycled) {
    const card = byId.get(instanceId)!;
    resetNonBoardObject(card, "mainDeck");
    recycledCards.push(card);
  }
  if (recycledCards.length > 0) player.mainDeck.splice(0, 0, ...recycledCards);
  recordRecycledCards(state, playerId, plan.recycled);

  const trashedCards: string[] = [];
  for (const instanceId of plan.trashed) {
    const card = byId.get(instanceId)!;
    // 367 / 369 / 370 / 429.1: the "would go to Trash" moment is replaceable.
    // Origin is the Main Deck. With no registered effect this returns "none"
    // and the write below is byte-for-byte the pre-dispatch path; `applied` /
    // `pending` mean the card does NOT enter the Trash (370.1.a.1 / 372).
    const replacement = dispatchTrashDestinationReplacement(
      state,
      card,
      "mainDeck",
      "look-deck",
      card.ownerId,
    );
    if (replacement !== "none") continue;
    resetNonBoardObject(card, "trash");
    putInTrash(state, card);
    trashedCards.push(instanceId);
  }

  // Engine top = last element, so push the reversed list (topOrder[0] on top).
  for (const instanceId of [...plan.topOrder].reverse()) {
    const card = byId.get(instanceId)!;
    resetNonBoardObject(card, "mainDeck");
    player.mainDeck.push(card);
  }

  return {
    looked: plan.looked,
    toHand: plan.toHand,
    recycled: plan.recycled,
    // Identical to `plan.trashed` whenever nothing replaced (the only
    // production case today); a replaced card never reached the Trash.
    trashed: trashedCards,
    topOrder: plan.topOrder,
  };
}

// ─── The card seam: decode the shared pending choice ─────────

function isEligible(spec: LookDeckSpec, card: CardInstance): boolean {
  return spec.eligible === undefined || spec.eligible(card);
}

/**
 * The printed default when the player submitted no answer: decline every
 * "you may", then apply the mandatory part ("the rest <destination>").
 * For a pure look this is exactly "put them back in the original order".
 */
function defaultChoice(spec: LookDeckSpec, looked: readonly string[]): LookDeckChoice {
  if (spec.restTo === "recycle") return { recycle: [...looked] };
  if (spec.restTo === "trash") return { toTrash: [...looked] };
  return { topOrder: [...looked] };
}

/**
 * Turn a stored `predictChoice.choice` into a look-deck choice.
 *
 * `recycle` is taken literally. The kept cards are returned by the player as
 * `topOrder` when they chose an order; otherwise they keep looked order. Up to
 * `spec.takeMax` eligible kept cards (top-first) are taken into hand, and every
 * remaining kept card goes to `spec.restTo`.
 */
export function decodeStoredChoice(
  spec: LookDeckSpec,
  lookedCards: readonly CardInstance[],
  stored: { recycle: readonly string[]; topOrder?: readonly string[] },
): LookDeckChoice {
  const looked = lookedCards.map((card) => card.instanceId);
  const byId = new Map(lookedCards.map((card) => [card.instanceId, card]));
  const lookedSet = new Set(looked);

  const recycled: string[] = [];
  for (const instanceId of stored.recycle) {
    if (!lookedSet.has(instanceId)) {
      throw new Error(`${PREFIX}: stored recycle id "${instanceId}" is not among the looked cards`);
    }
    if (recycled.includes(instanceId)) {
      throw new Error(`${PREFIX}: duplicate stored recycle id "${instanceId}"`);
    }
    recycled.push(instanceId);
  }

  const kept = looked.filter((instanceId) => !recycled.includes(instanceId));
  const ordered = stored.topOrder === undefined ? kept : [...stored.topOrder];
  if (ordered.length !== kept.length) {
    throw new Error(
      `${PREFIX}: stored top order must contain exactly the ${kept.length} kept card(s) (got ${ordered.length})`,
    );
  }
  const seen = new Set<string>();
  for (const instanceId of ordered) {
    if (!kept.includes(instanceId)) {
      throw new Error(`${PREFIX}: stored top order id "${instanceId}" is not a kept card`);
    }
    if (seen.has(instanceId)) {
      throw new Error(`${PREFIX}: duplicate stored top order id "${instanceId}"`);
    }
    seen.add(instanceId);
  }

  const toHand: string[] = [];
  for (const instanceId of ordered) {
    if (toHand.length >= spec.takeMax) break;
    const card = byId.get(instanceId)!;
    if (isEligible(spec, card)) toHand.push(instanceId);
  }
  // PRIM-REVEAL-FROM-DECK: a stored answer for a mandatory take must actually take (fail closed, no silent take-none).
  if ((spec.takeMin ?? 0) > 0 && lookedCards.length > 0 && toHand.length < (spec.takeMin ?? 0)) {
    throw new Error(`${PREFIX}: mandatory take of ${spec.takeMin} not satisfied by the stored answer`);
  }
  const rest = ordered.filter((instanceId) => !toHand.includes(instanceId));

  if (spec.restTo === "recycle") {
    return { toHand, recycle: [...recycled, ...rest] };
  }
  if (spec.restTo === "trash") {
    return { toHand, recycle: recycled, toTrash: rest };
  }
  return { toHand, recycle: recycled, topOrder: rest };
}

/**
 * Store the player's look-deck answer in the engine's single pending-look slot
 * (`GameState.predictChoice`, the only replayable, hash-participating choice
 * structure; see the module header).
 *
 * The answer is validated by look-deck's own partition rules BEFORE anything is
 * written, so a malformed submission leaves the state byte-identical. The slot
 * is written as `answered: true`: the answer is complete, so priority may pass
 * and the effect resolves with it. A submission for a DIFFERENT player while
 * one is pending throws (one look at a time).
 *
 * A `toHand`-empty answer is the printed default (decline the "may", then the
 * mandatory rest placement); it is not inferred from hidden information.
 *
 * @throws Error on an invalid choice, an ineligible taken card, a trash
 *         destination (not expressible in the shared slot), or a conflicting
 *         pending answer from the other player.
 */
export function submitLookDeckChoice(
  state: GameState,
  playerId: PlayerId,
  spec: LookDeckSpec,
  choice: LookDeckChoice = {},
  sourceEntityId: string = LOOK_DECK_SOURCE_ENTITY_ID,
): PredictChoiceState {
  const plan = validateLookDeckChoice(state, playerId, spec.count, choice);
  playerOf(state, playerId);

  if (spec.takeMax < 0 || !Number.isInteger(spec.takeMax)) {
    throw new Error(`${PREFIX}: spec.takeMax must be a non-negative integer (got ${String(spec.takeMax)})`);
  }
  if (plan.toHand.length > spec.takeMax) {
    throw new Error(
      `${PREFIX}: cannot take ${plan.toHand.length} card(s) — the printed instruction allows at most ${spec.takeMax}`,
    );
  }
  if ((spec.takeMin ?? 0) > 0 && plan.looked.length > 0 && plan.toHand.length < (spec.takeMin ?? 0)) {
    throw new Error(
      `${PREFIX}: the printed instruction is mandatory — at least ${spec.takeMin} card(s) must be taken into hand`,
    );
  }
  for (const instanceId of plan.toHand) {
    const card = plan.lookedCards.find((candidate) => candidate.instanceId === instanceId)!;
    if (!isEligible(spec, card)) {
      throw new Error(`${PREFIX}: card "${instanceId}" does not match the printed take restriction`);
    }
  }
  if (spec.restTo === "trash") {
    throw new Error(
      `${PREFIX}: a trash destination cannot be expressed in the shared pending-look slot ` +
        `(the slot records Recycle/top order only); resolve the card through its spec instead`,
    );
  }
  if (plan.trashed.length > 0) {
    throw new Error(
      `${PREFIX}: a trash placement cannot be expressed in the shared pending-look slot ` +
        `(the slot records Recycle/top order only)`,
    );
  }
  if (plan.toHand.length === 0 && spec.takeMax > 0 && spec.restTo !== "recycle") {
    throw new Error(
      `${PREFIX}: "take none" for a "${spec.restTo}" card cannot be encoded in the shared ` +
        `pending-look slot (no take marker); submit the card through an explicit spec choice instead`,
    );
  }

  const pending = state.predictChoice;
  if (pending !== undefined && pending.playerId !== playerId) {
    throw new Error(
      `${PREFIX}: player ${String(pending.playerId)} already has an unresolved look ` +
        `(436.1.a) — player ${String(playerId)} cannot also be looking`, // RULE-DELETED-IN-1.5: 待语义复核
    );
  }

  let recycle: string[];
  let topOrder: string[] | undefined;
  if (plan.toHand.length === 0) {
    // Decline the optional take: the printed rest placement applies to
    // everything looked (for a "Recycle the rest" card that is all of them).
    const fallback = defaultChoice(spec, plan.looked);
    recycle = [...(fallback.recycle ?? [])];
    topOrder = fallback.topOrder === undefined ? undefined : [...fallback.topOrder];
  } else {
    recycle = [...plan.recycled];
    // The taken cards lead the kept order; `decodeStoredChoice` takes the first
    // eligible one and routes the remainder to the printed rest destination.
    topOrder = [...plan.toHand, ...plan.topOrder];
  }

  const entry: PredictChoiceState = {
    playerId,
    looked: [...plan.looked],
    sourceEntityId: `${PREFIX}:${sourceEntityId}`,
    choice: {
      recycle: [...recycle],
      ...(topOrder === undefined ? {} : { topOrder: [...topOrder] }),
    },
    turnCount: state.turnCount,
    answered: true,
  };
  state.predictChoice = entry;
  return entry;
}

/**
 * PRIM-LOOK-DECK-CHOICE — open the answer window for a TRIGGERED look-deck
 * (no `predictCount` spell hook; the look happens in a `played`/other trigger).
 *
 * REUSE_S1M: the `triggeredPredictWindow` state machine on {@link ChainItem}
 * (introduced by The Empyrean / `openTriggeredPredictWindow`,
 * triggered-predict.ts) is directly reusable for a look-deck, because the
 * choice is encoded in the SAME shared `GameState.predictChoice` slot
 * (recycle/topOrder) that `choosePredict` answers and `resolveLookDeckFor`
 * decodes. `actions.ts` already resumes the newest finalized Chain Item whose
 * `triggeredPredictWindow === "open"` after `choosePredict`, so no
 * `actions.ts` change is needed.
 *
 * Writes the single `GameState.predictChoice` slot UNANSWERED against the top
 * N of the owner's Main Deck NOW (bound to exactly what the player is shown),
 * so `buildChoosePredictActions` enumerates the legal answers and every other
 * action is refused (436.1.a analog) until `choosePredict` answers it. The
 * caller must then pause the resolution (`DiscardPauseSignal`) and mark
 * `item.triggeredPredictWindow = "open"`; `applyAction` resumes the item on
 * `choosePredict` via `resolveNewestFinalized`.
 *
 * A look-deck take (`spec.takeMax > 0`) is OPTIONAL by default ("you may
 * reveal … and draw it"), so `takeMin` is NOT attached: the owner may legally
 * Recycle every looked card. A mandatory take is expressed by `spec.takeMin`
 * and is written onto the pending choice, mirroring the spell-time
 * `predictTakeMin` path (Stacked Deck).
 *
 * @returns false when the Main Deck is empty (the look sees nothing, so no
 *          window and no pause — 436.4 analog); true when the window opened.
 */
export function openTriggeredLookDeckWindow(
  state: GameState,
  item: { chainItemId: string; controllerId: PlayerId; entityId: string },
  spec: LookDeckSpec,
): boolean {
  const looked = lookDeckIds(state, item.controllerId, spec.count);
  if (looked.length === 0 && !state.chain.find(entry => entry.chainItemId === item.chainItemId)?.interceptedView) return false;
  const awaiting = state.predictChoice;
  if (awaiting !== undefined && awaiting.answered !== true) {
    throw new Error(
      `${PREFIX}: ${item.entityId} triggered look-deck — another look choice is pending and unanswered (436.1.a analog)`,
    );
  }
  const entry = openPrivateTopLook(state, item, item.controllerId, looked);
  // A mandatory take constrains the legal answers (Stacked Deck semantics); an
  // optional "you may" take leaves takeMin absent so "recycle everything" stays legal.
  if ((spec.takeMin ?? 0) > 0 && entry.looked.length) entry.takeMin = spec.takeMin;
  return true;
}

/**
 * Resolve an instructed look-deck for a card, using the answer submitted for
 * THIS look when one exists, otherwise the printed legal default.
 *
 * The current top is re-read at resolution time (the deck may have changed
 * while the card sat on the Chain); a stored answer about a different look is
 * consumed and discarded by `consumePredictChoiceFromState`, never applied.
 *
 * @throws Error when a choice for this player is pending and UNANSWERED (that
 *         would mean resolution bypassed the 436.1.a priority block). // RULE-DELETED-IN-1.5: 待语义复核
 */
export function resolveLookDeckFor(
  ctx: ResolveContext,
  spec: LookDeckSpec,
  cardName: string = ctx.item.entityId,
  handInstruction: "put" | "draw" = "put",
  revealed?: DeckRevealRecord,
): LookDeckResult {
  const playerId = ctx.item.controllerId;
  const awaiting = ctx.state.predictChoice;
  const expectedCount = spec.revealTaken && ctx.item.revealLookDone?.length && awaiting?.sourceEntityId === ctx.item.entityId
    ? awaiting.looked.length : privateLookCount(ctx.state, playerId, spec.count);
  const ids = lookDeckIds(ctx.state, playerId, expectedCount);
  const looked = revealed?.cardInstanceIds ?? (awaiting ? ids : interceptTopCards(ctx.state, ctx.item, playerId, "look", ids));
  const count = looked.length;
  if (awaiting !== undefined && awaiting.playerId === playerId && awaiting.answered !== true) {
    throw new Error(`${cardName}: look-deck choice is pending and unanswered (436.1.a)`); // RULE-DELETED-IN-1.5: 待语义复核
  }

  const pending = consumePredictChoiceFromState(ctx.state, playerId, looked);
  // PRIM-REVEAL-FROM-DECK: no recorded answer for a mandatory take = the answer was lost (look changed, or
  // resolution bypassed the pause). The printed default "recycle everything" would take nothing, so refuse.
  if (pending === undefined && (spec.takeMin ?? 0) > 0 && looked.length > 0) {
    throw new Error(`${cardName}: mandatory look-deck take has no recorded answer (fail closed, no default take)`);
  }
  const player = playerOf(ctx.state, playerId);
  const actual = looked.length;
  const lookedCards = player.mainDeck.slice(player.mainDeck.length - actual).reverse();
  const choice =
    pending === undefined
      ? defaultChoice(spec, looked)
      : decodeStoredChoice(spec, lookedCards, pending.choice);
  let reveal: DeckRevealRecord | undefined;
  try {
    let revealedCards: LookDeckResult["revealedCards"];
    if (spec.revealTaken && choice.toHand?.length) {
      reveal = revealFromDeck(ctx.state, {
        revealId: `${ctx.item.chainItemId}:take`, revealingPlayerId: playerId, ownerId: playerId, zone: "mainDeck",
        sourceEntityId: ctx.item.entityId, cardInstanceIds: choice.toHand, alreadyLooked: true,
      });
      revealedCards = reveal.cardInstanceIds.map(instanceId => {
        const card = lookedCards.find(candidate => candidate.instanceId === instanceId)!;
        return { instanceId, entityId: card.entityId, tags: [...cardTagsOf(card)] };
      });
    }
    let resolved = choice;
    if (spec.randomRecycleOrder && choice.recycle && choice.recycle.length >= 2) {
      if (ctx.rng === undefined) {
        throw new Error(`${cardName}: 417.5 random recycle order needs the injected RNG (fail closed)`);
      }
      const group = spec.randomRecycleOrder === "from-look-order"
        ? looked.filter(id => choice.recycle!.includes(id)) : choice.recycle;
      resolved = { ...choice, recycle: ctx.rng.shuffle(group) };
    }

    const result = lookDeck(ctx.state, playerId, count, resolved, handInstruction);
    ctx.log(
      `${cardName}: look at the top ${spec.count} (look-deck) — looked [${result.looked.join(", ")}], ` +
        `hand [${result.toHand.join(", ")}], recycled [${result.recycled.join(", ")}], ` +
        `trashed [${result.trashed.join(", ")}], top [${result.topOrder.join(", ")}]`,
    );
    return revealedCards ? { ...result, revealedCards } : result;
  } catch (error) {
    if (error instanceof DiscardPauseSignal && !reveal && pending && choice.toHand?.length) {
      ctx.state.predictChoice = {
        ...pending, choice: { recycle: [...(choice.recycle ?? [])], topOrder: [...choice.toHand, ...(choice.topOrder ?? [])] },
      };
    }
    throw error;
  } finally {
    if (reveal) closeDeckReveal(ctx.state, reveal.revealId);
  }
}

// ─── Real consumers ──────────────────────────────────────────

export const DOUBLE_TROUBLE_ENTITY_ID = "Double Trouble::Spell";
/** Printed "Look at the top 3 cards". */
export const DOUBLE_TROUBLE_LOOK_COUNT = 3;

/**
 * Double Trouble — unl-032-219 (Unleashed #032, Common, Calm). Spell.
 *
 * Printed: "[Repeat] [2] (You may pay the additional cost to repeat this
 * spell's effect.) Look at the top 3 cards of your Main Deck. You may reveal a
 * unit from among them and draw it. Recycle the rest."
 *
 * Pinned data: 2 Energy, no Power, Calm, no targets.
 * Rules: 158.1 (ordered instructions), 820 (Repeat), 436.1.a analog (look at // RULE-DELETED-IN-1.5: 待语义复核
 * N), 417.1.a (Recycle to the bottom), 124.1 (new Non-Board objects).
 */
export const DOUBLE_TROUBLE_SPEC: LookDeckSpec = Object.freeze({
  count: DOUBLE_TROUBLE_LOOK_COUNT,
  takeMax: 1,
  eligible: (card: CardInstance) => card.cardType === "Unit",
  restTo: "recycle",
  ruleBasis:
    "unl-032-219; look at the top 3, take at most one Unit into hand, Recycle " +
    "the rest (417.1/417.1.a/416.1.c), new Non-Board object (124.1).", // RULE-DELETED-IN-1.5: 待语义复核
});

export const DoubleTrouble: CardDefinition = {
  entityId: DOUBLE_TROUBLE_ENTITY_ID,
  name: "Double Trouble",
  cardType: "Spell",
  // No [Action]/[Reaction] printed: default timing (310.1.a).
  timing: ["default"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Calm" },
  // Printed "[Repeat] [2]".
  repeatCost: { energy: 2, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["look-deck", "repeat", "sequential-instructions"],
  ruleBasis:
    "unl-032-219; look at the top 3 (436.1.a analog), take at most one Unit " +
    "into hand, Recycle the rest (417.1.a), [Repeat] [2] (820.1.d: the effect " +
    "executes once more; a repeated execution without its own submitted answer " +
    "takes the printed default — decline the optional take), 124.1 (new " +
    "Non-Board object), 310.1.a (default timing), 131.2 (2 Energy, no Power). " +
    "Printed: '[Repeat] [2] Look at the top 3 cards of your Main Deck. You may " +
    "reveal a unit from among them and draw it. Recycle the rest.'",
  ...spellInstructions({
    look: DOUBLE_TROUBLE_SPEC.count,
    resolve: ctx => resolveLookDeckFor(ctx, DOUBLE_TROUBLE_SPEC, "Double Trouble", "draw"),
  }),
};

export const FATE_WEAVER_ENTITY_ID = "Fate Weaver::Unit";
/** Printed "Look at the top 4 cards". */
export const FATE_WEAVER_LOOK_COUNT = 4;

/**
 * Fate Weaver — unl-064-219 (Unleashed #064, Common, Mind). Unit.
 *
 * Printed: "When you play me, look at the top 4 cards of your Main Deck. You
 * may reveal a spell with Energy cost [4] or more from among them and draw it.
 * Recycle the rest."
 *
 * Pinned data: 5 Energy, no Power, 4 Might, Mind. Might is a CardInfo
 * characteristic, never part of CardDefinition.
 *
 * Rules: 383.4.a / 383.4.a.2 (the `played` trigger point), 436.1.a analog // RULE-DELETED-IN-1.5: 待语义复核
 * (look at N), 417.1.a (Recycle the rest), 124.1 (new Non-Board object).
 */
export const FATE_WEAVER_SPEC: LookDeckSpec = Object.freeze({
  count: FATE_WEAVER_LOOK_COUNT,
  takeMax: 1,
  revealTaken: true,
  eligible: (card: CardInstance) =>
    card.cardType === "Spell" && (card.energy ?? Number.POSITIVE_INFINITY) >= 4,
  restTo: "recycle",
  ruleBasis:
    "unl-064-219; look at the top 4, take at most one Spell with Energy cost " +
    "4+ into hand, Recycle the rest (417.1/417.1.a/416.1.c); 124.1.", // RULE-DELETED-IN-1.5: 待语义复核
});

/** 383.4.a: "When you play me" is a `played` TriggeredAbility. */
export const fateWeaverAbility: TriggeredAbilityDefinition = {
  when: "played",
  ruleBasis:
    "unl-064-219; 383.4.a / 383.4.a.2 (Play Effect moment), 436.1.a analog " +
    "(look at the top 4), 417.1.a (Recycle the rest), 124.1.",
  resolve: (ctx) => {
    if (ctx.item.triggeredPredictWindow === "open") throw new DiscardPauseSignal();
    if (ctx.item.triggeredPredictWindow !== "answered") {
      const pending = ctx.state.predictChoice;
      const looked = lookDeckIds(ctx.state, ctx.item.controllerId, FATE_WEAVER_SPEC.count);
      const submitted = pending?.answered && pending.playerId === ctx.item.controllerId &&
        [LOOK_DECK_SOURCE_ENTITY_ID, ctx.item.entityId].some(source => pending.sourceEntityId === `${PREFIX}:${source}`) &&
        pending.looked.length === looked.length && looked.every((id, index) => id === pending.looked[index]);
      if (!submitted && openTriggeredLookDeckWindow(ctx.state, ctx.item, FATE_WEAVER_SPEC)) {
        ctx.item.triggeredPredictWindow = "open";
        throw new DiscardPauseSignal();
      }
    }
    const publicChoice = ctx.item.triggeredPredictWindow === "answered";
    resolveLookDeckFor(ctx, { ...FATE_WEAVER_SPEC, randomRecycleOrder: publicChoice }, "Fate Weaver", "draw");
  },
};

export const FateWeaver: CardDefinition = {
  entityId: FATE_WEAVER_ENTITY_ID,
  name: "Fate Weaver",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["look-deck", "recycle", "triggered-ability"],
  // A Unit is not a spell: playing it runs no effect of its own; the printed
  // text is the `played` triggered ability below.
  resolve: () => {},
  ruleBasis:
    "unl-064-219; 383.4.a / 383.4.a.2 ('When you play me, …'); look at the top " +
    "4 (436.1.a analog); take at most one Spell with Energy cost 4 or more " +
    "into hand; Recycle the rest (417.1.a); 124.1 (new Non-Board object); " +
    "131.2 (5 Energy, no Power, Mind). Printed: 'When you play me, look at " +
    "the top 4 cards of your Main Deck. You may reveal a spell with Energy " +
    "cost [4] or more from among them and draw it. Recycle the rest.'",
  triggeredAbilities: [fateWeaverAbility],
};

export const STACKED_DECK_ENTITY_ID = "Stacked Deck::Spell";
/** Printed "Look at the top 3 cards of your Main Deck". */
export const STACKED_DECK_LOOK_COUNT = 3;

/**
 * Stacked Deck — ogn-183-298 (Origins, Uncommon, Chaos). Spell, 1 Energy, no Power.
 *
 * Printed: "[Action] (Play on your turn or in showdowns.) Look at the top 3 cards of your Main Deck. Put 1
 * into your hand and recycle the rest."
 *
 * Mandatory take (PRIM-REVEAL-FROM-DECK): "Put 1 into your hand" is not "may", so the answer must keep one
 * looked card; the player chooses which (the others are Recycled). `takeMin` + `predictTakeMin` make the
 * "recycle everything" answer illegal rather than a silent take-nothing default. The two Recycled cards
 * are placed in a random order (417.5, injected RNG). Rules: 417.1.a (Recycle to the bottom), 417.5 (random
 * order of 2+ simultaneous Recycles), 124.1 (new Non-Board object), 159.2.a (Action timing).
 */
export const STACKED_DECK_SPEC: LookDeckSpec = Object.freeze({
  count: STACKED_DECK_LOOK_COUNT,
  takeMax: 1,
  takeMin: 1,
  restTo: "recycle",
  randomRecycleOrder: true,
  ruleBasis:
    "core-20261009: ogn-183-298; look at the top 3 (436.1.a analog), put exactly 1 into hand (mandatory), " +
    "Recycle the rest (417.1.a) in random order (417.5), 124.1 (new Non-Board object).",
});

export const StackedDeck: CardDefinition = {
  entityId: STACKED_DECK_ENTITY_ID,
  name: "Stacked Deck",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 1, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["look-deck", "recycle"],
  ruleBasis:
    "core-20261009: ogn-183-298; [Action] (159.2.a); look at the top 3 (436.1.a analog); put exactly 1 into hand (mandatory); " +
    "Recycle the rest in random order (417.1.a, 417.5); 124.1; 131.2 (1 Energy, no Power, Chaos). " +
    "Printed: 'Look at the top 3 cards of your Main Deck. Put 1 into your hand and recycle the rest.'",
  ...spellInstructions({
    look: STACKED_DECK_SPEC.count,
    takeMin: STACKED_DECK_SPEC.takeMin,
    resolve: ctx => resolveLookDeckFor(ctx, STACKED_DECK_SPEC, "Stacked Deck"),
  }),
};

// ─── Consumer ledger: every 20260909 "look at the top" hit ───

export type LookDeckConsumerStatus =
  | "implemented"
  | "predict-family"
  | "variant"
  | "out-of-scope";

export interface LookDeckConsumerRecord {
  readonly riftboundId: string;
  readonly name: string;
  readonly status: LookDeckConsumerStatus;
  /** Registered engine definition, when this print is implemented. */
  readonly entityId?: string;
  /** Why this print is where it is — always non-empty. */
  readonly note: string;
}

export const LOOK_DECK_CONSUMERS: readonly LookDeckConsumerRecord[] = Object.freeze([
  {
    riftboundId: "unl-032-219",
    name: "Double Trouble",
    status: "implemented",
    entityId: DOUBLE_TROUBLE_ENTITY_ID,
    note: "Top 3, take at most one Unit, Recycle the rest — real look-deck consumer.",
  },
  {
    riftboundId: "unl-064-219",
    name: "Fate Weaver",
    status: "implemented",
    entityId: FATE_WEAVER_ENTITY_ID,
    note: "Top 4, take at most one 4+ Energy Spell, Recycle the rest — real look-deck consumer (played trigger).",
  },
  {
    riftboundId: "unl-062-219",
    name: "Dramatic Visionary",
    status: "predict-family",
    note: "Prints [Predict 2] (436.1.a), not a look-deck instruction; owned by predict.ts.", // RULE-DELETED-IN-1.5: 待语义复核
  },
  {
    riftboundId: "unl-136-219",
    name: "Scryer's Bloom",
    status: "predict-family",
    note: "Activated [Predict 2] + draw 1 (436); the Predict half is not look-deck.",
  },
  {
    riftboundId: "unl-161-219",
    name: "Divining Shells",
    status: "predict-family",
    note: "[Vision] reminder text = Predict 1 (817.1.b), already implemented by cards-vision.ts.",
  },
  {
    riftboundId: "unl-063-219",
    name: "Eclipse",
    status: "predict-family",
    note: "[Predict] reminder text = 436 one-card Predict.",
  },
  {
    riftboundId: "unl-211-219",
    name: "Forgotten Library",
    status: "predict-family",
    note: "Battlefield instructs [Predict] (436); not a multi-card look-deck.",
  },
  {
    riftboundId: "ven-056-166",
    name: "Clairvoyance",
    status: "predict-family",
    note: "[Predict 5] is the N-card PREDICT form (436.1.a), implemented by cards-predict.ts.", // RULE-DELETED-IN-1.5: 待语义复核
  },
  {
    riftboundId: "ven-065-166",
    name: "Swain, Visionary",
    status: "predict-family",
    note: "[Vision] = Predict 1; the conquer condition is unrelated to look-deck.",
  },
  {
    riftboundId: "ven-047-166",
    name: "Apprentice Mage",
    status: "predict-family",
    note: "Becomes-Empowered [Predict 2] (436); not look-deck.",
  },
  {
    riftboundId: "unl-079-219",
    name: "Diana - Lunari",
    status: "predict-family",
    note: "[Predict] then reveal the top card; the look is the 436 Predict primitive.",
  },
  {
    riftboundId: "ogn-235-298",
    name: "Karma - Channeler",
    status: "predict-family",
    note: "[Vision] = Predict 1; the recycle trigger is independent.",
  },
  {
    riftboundId: "ogn-174-298",
    name: "Sai Scout",
    status: "predict-family",
    note: "[Vision] = Predict 1; open-battlefield play is a separate permission.",
  },
  {
    riftboundId: "ogn-171-298",
    name: "Mystic Poro",
    status: "predict-family",
    note: "Pure [Vision] face = Predict 1 (817.1.b), implemented by cards-vision.ts.",
  },
  {
    riftboundId: "ogn-100-298",
    name: "Gemcraft Seer",
    status: "predict-family",
    note: "Self [Vision] = Predict 1; the static grant is unrelated.",
  },
  {
    riftboundId: "ogn-086-298",
    name: "Jeweled Colossus",
    status: "predict-family",
    note: "[Vision] = Predict 1; Shield is unrelated.",
  },
  {
    riftboundId: "unl-089-219",
    name: "Jhin - Meticulous Killer",
    status: "predict-family",
    note: "[Vision] = Predict 1; the alternative play cost is unrelated.",
  },
  {
    riftboundId: "unl-131-219",
    name: "Abandon",
    status: "predict-family",
    note: "[Predict] reminder text = 436 one-card Predict.",
  },
  // STALE-NOTE: 已于 2026-11-17 修正 (a `kind: "moved"` TriggerEvent exists,
  // triggers.ts:345 declared / :1306 emitted; the note now names the real blocker).
  {
    riftboundId: "unl-179-219",
    name: "Rift Herald",
    status: "out-of-scope",
    note: "Top 3 look-deck is expressible, and the 'When I move to a battlefield' trigger is covered by the existing moved TriggerEvent (triggers.ts:345, emitted at :1306). The remaining blocker is the face's [Deathknell] play-from-hand clause.",
  },
  {
    riftboundId: "ogn-183-298",
    name: "Stacked Deck",
    status: "implemented",
    entityId: STACKED_DECK_ENTITY_ID,
    note: "Top 3, put exactly 1 into hand (mandatory, PRIM-REVEAL-FROM-DECK takeMin/predictTakeMin), Recycle the rest in random order (417.5).",
  },
  {
    riftboundId: "opp-183-298",
    name: "Stacked Deck",
    status: "variant",
    note: "Organized Play promo print of ogn-183-298; same face.",
  },
  {
    riftboundId: "ven-156-166",
    name: "Lightning Rush",
    entityId: "Lightning Rush::Spell",
    status: "implemented",
    note: "Optional Draw from the top three with the rest put into Trash. The Flow registry supplies the alternate cost.",
  },
  {
    riftboundId: "unl-051-219",
    name: "Ivern - Nurturer",
    status: "implemented",
    entityId: "Ivern Nurturer::Unit",
    note: "Play and Hold look at three. A qualifying revealed unit creates the targeted reflexive Buff.",
  },
  {
    riftboundId: "unl-051a-219",
    name: "Ivern - Nurturer (Alternate Art)",
    status: "variant",
    note: "Alternate-art print of unl-051-219; same face.",
  },
  {
    riftboundId: "ven-089-166",
    name: "Wild Claw",
    status: "implemented",
    entityId: "Wild Claw::Spell",
    note: "Private top-five pick followed by a discounted play from Banishment and a linked Empower child.",
  },
  {
    riftboundId: "ogn-242-298",
    name: "Baited Hook",
    status: "out-of-scope",
    note: "Kill a friendly unit, then top 5 banish-and-play with a Might cap — needs play-from-look + instruction cost coupling.",
  },
  {
    riftboundId: "ogn-062-298",
    name: "Reinforce",
    status: "out-of-scope",
    note: "Top 5 banish-and-play with a 5-Energy reduction — play-from-look is a separate primitive.",
  },
  {
    riftboundId: "ogn-291-298",
    name: "The Candlelit Sanctum",
    status: "out-of-scope",
    note: "Top 2 Recycle-any/reorder is exactly the primitive's top destination, but Battlefields have no registered conquer-here TriggerEvent.",
  },
  {
    riftboundId: "sfd-122-221",
    name: "Called Shot",
    entityId: "Called Shot::Spell",
    status: "implemented",
    note: "Each execution requires one Draw from the top two and Recycles the other card.",
  },
  {
    riftboundId: "sfd-058-221",
    name: "Ornn - Blacksmith",
    status: "out-of-scope",
    note: "Top 4 take-one Gear is expressible; the second trigger 'when I hold' needs a hold TriggerEvent and the face couples both.",
  },
  {
    riftboundId: "sfd-058a-221",
    name: "Ornn - Blacksmith (Alternate Art)",
    status: "variant",
    note: "Alternate-art print of sfd-058-221; same face.",
  },
  {
    riftboundId: "unl-179a-219",
    name: "Rift Herald (Alternate Art)",
    status: "variant",
    note: "Alternate-art print of unl-179-219; same face.",
  },
  {
    riftboundId: "sfd-237-221",
    name: "Karma - Channeler (Overnumbered)",
    status: "variant",
    note: "Overnumbered print of ogn-235-298; same face.",
  },
  {
    riftboundId: "sfd-237*-221",
    name: "Karma - Channeler (Signature)",
    status: "variant",
    note: "Signature print of ogn-235-298; same face.",
  },
  {
    riftboundId: "sfd-065-221",
    name: "Forecaster",
    status: "out-of-scope",
    note: "Prints no self-look: 'Your Mechs have [Vision]' is a static grant; matched only by the Vision reminder text.",
  },
  {
    riftboundId: "sfd-018-221",
    name: "Void Hatchling",
    status: "out-of-scope",
    note: "'If you would reveal cards from a deck, look at the top card first' is a reveal-replacement effect, not an instructed look-deck.",
  },
]);

export function registerLookDeckCards(): void {
  const nocturne = "Nocturne Horrifying::Unit";
  if (!hasCardDefinition(nocturne)) registerCard({
    entityId: nocturne, name: "Nocturne, Horrifying", cardType: "Unit", targets: [],
    cost: { energy: 4, powerAmount: 1, powerDomain: "Chaos" },
    requires: ["ganking", "look-deck", "banish", "play-from-zone"], ruleBasis: "ogn-194-298 / 350, 369",
    asSeenFromDeck: { banishToPlay: { energy: 0, powerAmount: 1, powerDomain: "Universal" } }, resolve: () => {},
  });
  const calledShot = "Called Shot::Spell";
  const chooseOne = { ...STACKED_DECK_SPEC, count: 2, ruleBasis: "sfd-122-221 / 414, 417.5, 820" };
  if (!hasCardDefinition(calledShot)) registerCard({
    entityId: calledShot, name: "Called Shot", cardType: "Spell", targets: [], timing: ["action"],
    cost: { energy: 0, powerAmount: 1, powerDomain: "Chaos" }, repeatCost: { energy: 0, powerAmount: 1, powerDomain: "Chaos" },
    requires: ["look-deck", "draw", "recycle", "repeat"], ruleBasis: chooseOne.ruleBasis,
    ...spellInstructions({ look: 2, takeMin: 1, resolve: ctx => resolveLookDeckFor(ctx, chooseOne, "Called Shot", "draw") }),
  });
  const lightningRush = "Lightning Rush::Spell";
  const optionalDraw: LookDeckSpec = { count: 3, takeMax: 1, restTo: "trash", ruleBasis: "ven-156-166 / 414, 436, 829" };
  if (!hasCardDefinition(lightningRush)) registerCard({
    entityId: lightningRush, name: "Lightning Rush", cardType: "Spell", targets: [], timing: ["default"],
    cost: { energy: 1, powerAmount: 0, powerDomain: "Chaos", powerDomains: ["Chaos", "Order"] },
    requires: ["look-deck", "draw", "flow"], ruleBasis: optionalDraw.ruleBasis,
    ...spellInstructions({ look: 3, resolve: ({ state, item }) => {
      const player = item.controllerId;
      const looked = lookDeckIds(state, player, privateLookCount(state, player, optionalDraw.count));
      const answer = consumePredictChoiceFromState(state, player, looked);
      const cards = looked.length ? state.players[player].mainDeck.slice(-looked.length).reverse() : [];
      const toHand = answer ? decodeStoredChoice(optionalDraw, cards, answer.choice).toHand ?? [] : [];
      return lookDeck(state, player, looked.length, { toHand, toTrash: looked.filter(id => !toHand.includes(id)) }, "draw");
    } }),
  });
  if (!hasCardDefinition(DoubleTrouble.entityId)) registerCard(DoubleTrouble);
  if (!hasCardDefinition(FateWeaver.entityId)) registerCard(FateWeaver);
  if (!hasCardDefinition(StackedDeck.entityId)) registerCard(StackedDeck);
}

registerLookDeckCards();
