/**
 * Round 55 · WP-B — `deck-manipulation` primitives (top/bottom Main Deck order).
 *
 * The 20260909 pool contains no "search your deck" printing, so this work
 * package implements the fallback semantics: control over the ORDER of the top
 * of a Main Deck. `look-deck` already owns "look at N and TAKE 0..N into
 * hand/trash"; this module owns the other half — putting the looked/rest cards
 * back on the top or bottom of the owner's Main Deck.
 *
 * ── Primitives ───────────────────────────────────────────────
 *  - `topOfDeckIds(state, player, count)` — pure, clamped top-first view.
 *  - `reorderTopOfDeck(state, player, orderedIds)` — reorder exactly the cards
 *    already in the top `orderedIds.length` window. Validation happens BEFORE
 *    mutation; the only write is one splice + the re-push of the same objects.
 *  - `placeCardOnDeck(state, player, card, "top" | "bottom")` — move a card
 *    from any Non-Board/Board zone into its OWNER's Main Deck (107.6.f), with
 *    the 124.1 new-object reset and 436.4.b detachment.
 *  - `submitDeckPlacementChoice(...)` — write the owner's top/bottom answer into
 *    the existing replayable `GameState.predictChoice` slot (no new field).
 *
 * Deck convention (same as predict.ts / look-deck.ts / drawCardsEffect): the
 * top of the Main Deck is the LAST array element. `topOfDeckIds(...)[0]` is the
 * topmost card and `reorderTopOfDeck(..., ordered)[0]` becomes the new top.
 *
 * Determinism: every primitive is a pure function of the current arrays (no
 * RNG), so the same seed + same choices produce the same state.
 */
import { clearEmpowerStacks } from "./empower-stacks.js";
import { applyAction, validateAction } from "./actions.js";
import {
  consumePredictChoiceFromState,
  isPendingDeckPlacement,
  submitDeckPlacementToState,
} from "./predict.js";
import { mulberry32, type Rng } from "./rng.js";
import type { CardInstance, ChoosePredictAction, GameState, PlayerId } from "./types.js";
import { recordRecycledCards } from "./occurrences.js";
import { clearMarkedDamage } from "./effects.js";
import { clearBoardTypeState } from "./unit-type.js";
import type { ChosenCardsEffect } from "./carddefs.js";

const PREFIX = "deck-manipulation";

/** Where a card is placed relative to its owner's Main Deck. */
export type DeckPlacement = "top" | "bottom";

export function placeOneOnMainDeck(destination: PlayerId | "controller", placement: DeckPlacement): ChosenCardsEffect {
  assertPlacement(placement);
  return (state, controller, chosenIds) => {
    if (chosenIds.length !== 1) throw new Error(`${PREFIX}: choose exactly one card to place`);
    const card = findCardInAnyZone(state, chosenIds[0]!);
    if (!card) throw new Error(`${PREFIX}: chosen card is no longer present`);
    placeCardOnDeck(state, destination === "controller" ? controller : destination, card, placement);
  };
}

export const DECK_MANIPULATION_SOURCE_ENTITY_ID = PREFIX;

function playerOf(state: GameState, playerId: PlayerId) {
  const player = state.players[playerId];
  if (player === undefined) {
    throw new Error(`${PREFIX}: player ${String(playerId)} does not exist`);
  }
  return player;
}

function assertCount(count: number): void {
  if (!Number.isInteger(count) || count < 0) {
    throw new Error(`${PREFIX}: count must be a non-negative integer (got ${String(count)})`);
  }
}

function assertPlacement(placement: DeckPlacement): void {
  if (placement !== "top" && placement !== "bottom") {
    throw new Error(`${PREFIX}: placement must be "top" or "bottom" (got ${String(placement)})`);
  }
}

/**
 * The instance ids in the top `count` cards, top-first (clamped to the deck
 * size, exactly like Predict 436.4). Pure: no card is moved and no RNG is used. // RULE-DELETED-IN-1.5: 待语义复核
 */
export function topOfDeckIds(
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
 * Reorder the current top `orderedInstanceIds.length` cards of `playerId`'s
 * Main Deck to the requested top-first order.
 *
 * The ids MUST be exactly the cards already in that top window (same multiset,
 * each once). The window is expressed by the list length, so a caller that
 * wants "look at N, clamped" passes `topOfDeckIds(state, p, N)`; passing an id
 * outside the window, a duplicate, or more ids than the deck holds throws and
 * leaves the deck byte-identical.
 */
export function reorderTopOfDeck(
  state: GameState,
  playerId: PlayerId,
  orderedInstanceIds: readonly string[],
): void {
  const player = playerOf(state, playerId);
  const ordered = [...orderedInstanceIds];
  const n = ordered.length;
  if (n > player.mainDeck.length) {
    throw new Error(
      `${PREFIX}: cannot reorder ${n} card(s) — the Main Deck holds ${player.mainDeck.length}`,
    );
  }
  if (n === 0) return;

  const topBlock = player.mainDeck.slice(player.mainDeck.length - n);
  const byId = new Map<string, CardInstance>();
  for (const card of topBlock) byId.set(card.instanceId, card);

  const seen = new Set<string>();
  for (const instanceId of ordered) {
    if (!byId.has(instanceId)) {
      throw new Error(
        `${PREFIX}: id "${instanceId}" is not in the top ${n} card(s) of player ${String(playerId)}'s Main Deck`,
      );
    }
    if (seen.has(instanceId)) {
      throw new Error(`${PREFIX}: duplicate id "${instanceId}" in the top order`);
    }
    seen.add(instanceId);
  }

  // ── Mutate only after full validation ───────────────────────
  // One splice removes the old window; re-pushing it reversed makes ordered[0]
  // the new top (the array tail).
  player.mainDeck.splice(player.mainDeck.length - n, n);
  for (const instanceId of [...ordered].reverse()) {
    player.mainDeck.push(byId.get(instanceId)!);
  }
}

/** Locate the physical container holding `card`, by object identity. */
function locateCardContainer(
  state: GameState,
  card: CardInstance,
): { container: CardInstance[]; zone: string } | undefined {
  for (const player of state.players) {
    if (player.base.includes(card)) return { container: player.base, zone: "base" };
    if (player.hand.includes(card)) return { container: player.hand, zone: "hand" };
    if (player.trash.includes(card)) return { container: player.trash, zone: "trash" };
    if (player.mainDeck.includes(card)) return { container: player.mainDeck, zone: "mainDeck" };
  }
  for (const battlefield of state.battlefields) {
    if (battlefield.units.includes(card)) {
      return { container: battlefield.units, zone: "battlefield" };
    }
  }
  return undefined;
}

/**
 * 436.4.b (1.5; was 435.4.b): cards Attached to a Top-Most card detach at its
 * last location. DUAL BASIS with 719.5, which orders the detach itself when the
 * Top-Most card leaves a board zone; this helper supplies the destination.
 */
function detachAttachedFrom(state: GameState, bearer: CardInstance): void {
  for (const player of state.players) {
    for (const candidate of player.base) {
      if (candidate.attachedToInstanceId !== bearer.instanceId) continue;
      candidate.attachedToInstanceId = undefined;
      candidate.zone = bearer.zone;
      candidate.battlefieldIndex = bearer.battlefieldIndex;
    }
  }
  for (const battlefield of state.battlefields) {
    for (const candidate of battlefield.units) {
      if (candidate.attachedToInstanceId !== bearer.instanceId) continue;
      candidate.attachedToInstanceId = undefined;
      candidate.zone = bearer.zone;
      candidate.battlefieldIndex = bearer.battlefieldIndex;
    }
  }
}

/**
 * Put `card` on the TOP or BOTTOM of its owner's Main Deck.
 *
 * Owner routing is mandatory (107.6.f / 056.2): `playerId` must be
 * `card.ownerId`; putting a card into a non-owner's deck throws. The card may
 * come from Base, a Battlefield, Hand or Trash. A card already in a Main Deck is
 * rejected (this primitive places a card INTO a deck; use `reorderTopOfDeck`
 * to reorder one).
 *
 * The destination object is reset per 124.1 (new Non-Board object): damage,
 * temporary modifiers, buffs, statuses and control are cleared. Attached Gear
 * detaches at the bearer's last board location (436.4.b; 1.5 — was 435.4.b,
 * with 719.5 supplying the detach itself).
 *
 * @throws Error on a missing player, a non-owner destination, a card that is
 *         not physically located, or a card already in a Main Deck. Every check
 *         runs before any mutation.
 */
export function placeCardOnDeck(
  state: GameState,
  playerId: PlayerId,
  card: CardInstance,
  placement: DeckPlacement,
): void {
  assertPlacement(placement);
  playerOf(state, playerId);
  if (card.ownerId !== playerId) {
    throw new Error(
      `${PREFIX}: card "${card.instanceId}" is owned by player ${String(card.ownerId)}; ` +
        `it can only be placed in its owner's Main Deck (107.6.f / 056.2), not player ` +
        `${String(playerId)}'s`,
    );
  }

  const located = locateCardContainer(state, card);
  if (located === undefined) {
    throw new Error(
      `${PREFIX}: card "${card.instanceId}" is not in Base, a Battlefield, Hand, Trash or a Main Deck`,
    );
  }
  if (located.zone === "mainDeck") {
    throw new Error(
      `${PREFIX}: card "${card.instanceId}" is already in a Main Deck — ` +
        `use reorderTopOfDeck to change its order`,
    );
  }

  const sourceIndex = located.container.indexOf(card);
  if (sourceIndex < 0) {
    throw new Error(`${PREFIX}: card "${card.instanceId}" vanished from its source container`);
  }

  // ── Mutate only after full validation ───────────────────────
  if (card.attachedToInstanceId !== undefined) {
    // A Unit cannot be Attached; only a Gear can. Detach the Gear from the
    // bearer being placed into the deck.
    card.attachedToInstanceId = undefined;
  }
  detachAttachedFrom(state, card);

  located.container.splice(sourceIndex, 1);

  // 124.1 / 124.2: new Non-Board object.
  clearBoardTypeState(card);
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

  if (placement === "top") state.players[playerId].mainDeck.push(card);
  else {
    state.players[playerId].mainDeck.unshift(card);
    recordRecycledCards(state, playerId, [card.instanceId]);
  }
}

/** Find a card by instance id in any zone this module can place from. */
export function findCardInAnyZone(
  state: GameState,
  instanceId: string,
): CardInstance | undefined {
  for (const player of state.players) {
    const found =
      player.base.find((c) => c.instanceId === instanceId) ??
      player.hand.find((c) => c.instanceId === instanceId) ??
      player.trash.find((c) => c.instanceId === instanceId) ??
      player.mainDeck.find((c) => c.instanceId === instanceId);
    if (found !== undefined) return found;
  }
  for (const battlefield of state.battlefields) {
    const found = battlefield.units.find((c) => c.instanceId === instanceId);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * Open the OWNER's pending top/bottom question for `instanceId` (107.6.f) in
 * the shared `predictChoice` slot, marked `kind: "placement"` and UNANSWERED.
 *
 * This is the instruction half: an effect that says "its owner places it on
 * the top or bottom of their Main Deck" must ask before it resolves. The
 * answer is an ordinary `choosePredict` action (see
 * `submitDeckPlacementChoice`), so a replay reproduces the top/bottom decision
 * from the action log alone.
 *
 * @throws Error when the player/card does not exist, the card is not owned by
 *         `playerId`, is already in a Main Deck, or the other player holds an
 *         unresolved choice (one private look at a time, 436.1.a). // RULE-DELETED-IN-1.5: 待语义复核
 */
export function openDeckPlacementChoice(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
  sourceEntityId: string = DECK_MANIPULATION_SOURCE_ENTITY_ID,
): void {
  assertPlaceable(state, playerId, instanceId);
  submitDeckPlacementToState(state, playerId, instanceId, sourceEntityId);
}

/** Shared guard for both halves: the card exists, is the owner's, and is not
 *  already in a Main Deck (placing a deck card into a deck is not a placement). */
function assertPlaceable(state: GameState, playerId: PlayerId, instanceId: string): void {
  playerOf(state, playerId);
  const card = findCardInAnyZone(state, instanceId);
  if (card === undefined) {
    throw new Error(`${PREFIX}: card "${instanceId}" does not exist`);
  }
  if (card.ownerId !== playerId) {
    throw new Error(
      `${PREFIX}: player ${String(playerId)} cannot choose the placement of ` +
        `"${instanceId}" — the owner is player ${String(card.ownerId)}`,
    );
  }
  if (card.zone === "mainDeck") {
    throw new Error(`${PREFIX}: card "${instanceId}" is already in a Main Deck`);
  }
}

/**
 * Answer the OWNER's pending top/bottom placement as a real `choosePredict`
 * action (R55 WP-B).
 *
 * The answer is NOT written into the state here: it goes through
 * `validateAction` + `applyAction`, so the placement decision is a legal
 * engine action exactly like a Predict answer — validated by the same
 * contract, refused when illegal, and `answered` set by `applyChoosePredict`
 * alone. A replay that carries the action reproduces the placement with no
 * out-of-band call.
 *
 * When no placement is pending for this card the question is opened first
 * (`openDeckPlacementChoice`), so an effect that asked can be answered
 * directly. An existing pending question for the SAME card is reused; a
 * different card or a different pending player is refused.
 *
 * `applyAction` returns a NEW state (it never mutates its input), so the
 * resulting fields are copied back onto `state` here — the module's other
 * primitives stay in-place, and a caller that holds `state` keeps seeing the
 * updated game.
 *
 * @throws Error when the card/player is invalid, the placement value is not
 *         `"top"`/`"bottom"`, the choice was already answered, or the engine
 *         rejects the action. The state is left byte-identical on a throw.
 */
export function submitDeckPlacementChoice(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
  placement: DeckPlacement,
  sourceEntityId: string = DECK_MANIPULATION_SOURCE_ENTITY_ID,
  rng: Rng = mulberry32(0),
): void {
  assertPlacement(placement);
  assertPlaceable(state, playerId, instanceId);

  const pending = state.predictChoice;
  const reuse =
    pending !== undefined &&
    pending.playerId === playerId &&
    isPendingDeckPlacement(pending) &&
    pending.looked.length === 1 &&
    pending.looked[0] === instanceId;
  if (!reuse) openDeckPlacementChoice(state, playerId, instanceId, sourceEntityId);

  // 417.1.a encoding, identical to a one-card look: TOP = topOrder,
  // BOTTOM = recycle (a Recycle'd Main Deck card goes to the bottom).
  const action: ChoosePredictAction =
    placement === "top"
      ? { type: "choosePredict", player: playerId, recycle: [], topOrder: [instanceId], placement }
      : { type: "choosePredict", player: playerId, recycle: [instanceId], placement };

  const validation = validateAction(state, action);
  if (!validation.valid) {
    throw new Error(`${PREFIX}: placement answer rejected — ${validation.error}`);
  }
  const result = applyAction(state, action, rng);
  if (result.error !== undefined) {
    throw new Error(`${PREFIX}: placement answer rejected — ${result.error}`);
  }

  // applyAction is copy-on-write: publish the new state onto the caller's
  // object so the in-place primitives in this module keep their contract.
  adoptState(state, result.state);
}

/** Replace `target`'s own fields with `source`'s (exact serialized shape). */
function adoptState(target: GameState, source: GameState): void {
  const src = source as unknown as Record<string, unknown>;
  const dst = target as unknown as Record<string, unknown>;
  for (const key of Object.keys(dst)) if (!(key in src)) delete dst[key];
  for (const key of Object.keys(src)) {
    // A key that already holds the same object needs no write — `executionConfig`
    // is locked as non-writable AND non-configurable (it is the immutable,
    // per-game ExecutionConfiguration), and the clone shares that exact object.
    if (dst[key] === src[key]) continue;
    Object.defineProperty(dst, key, {
      value: src[key],
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
}
