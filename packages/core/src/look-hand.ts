/**
 * Look-hand access boundary (Round 25 · Stream I).
 *
 * Rule evidence (Core Rules 2026-07-16):
 *  - 108.7.c: the cards in a player's hand are Private Information.
 *  - 108.7.d: a hand is unordered; sequence carries no meaning.
 *  - 108.7.e: the NUMBER of cards in a hand is Public Information.
 *  - 128.4: Private means only the controller of a card on the Board, or the
 *    OWNER of a card in any other zone, may read or look at its face. Cards in
 *    a hand are owned by that player; only that player may read their faces.
 *  - 128.5: Public means any player may read or look at the face.
 *  - 425.1 / 425.1.b: Revealing presents cards to ALL players; it is a
 *    temporary information state, not a zone, and does nothing beyond making
 *    the cards temporarily known.
 *  - 424.1.a.2: revealed cards stay in their zone (a revealed hand card is
 *    still in its owner's hand).
 *  - 424.3.a.1: the Revealed state applies to the cards present when the
 *    reveal is executed; cards added to that zone afterwards do NOT become
 *    revealed.
 *  - 425.4: while cards are Revealed, an effect may further manipulate or
 *    access them (selection/movement is a separate permission from viewing).
 *
 * Boundary this module enforces
 * ─────────────────────────────
 *  1. VIEWING IS NOT SELECTION, MOVEMENT, OR A CONTROL CHANGE. A player who
 *     is allowed to see a hand is not thereby allowed to choose from it, move
 *     cards out of it, or change who controls them. See HAND_ACCESS_RULES.
 *  2. There is no private "look at an opponent's hand" rule. Rule 128.4 gives
 *     face-reading rights to the owner only; rule 424 is the *public* reveal.
 *     Accordingly the only accepted sources are:
 *       - { kind: "private" }        → owner of that hand only (128.4)
 *       - { kind: "public-reveal" }  → cards covered by an ACTIVE reveal
 *                                      grant opened with openHandReveal (424)
 *     A future card that privately inspects an opponent's hand would need a
 *     rules-level grant type of its own; it is deliberately not invented here.
 *  3. A reveal grant is plain data in `GameState.handReveals` (ids only, no
 *     card faces; Round 31 A), so it survives structuredClone, serialization
 *     and replay. lookAtHand only honours an id recorded there by
 *     openHandReveal, and never widens what a non-covered viewer can read.
 *  4. lookAtHand is pure: no mutation, no RNG, no log/trace/event writes. It
 *     returns COPIES (frozen), never live CardInstance objects.
 *  5. Denial is a value, not an exception: unauthorized viewers get
 *     `mode: "denied"`, zero cards, and only the public hand COUNT (108.7.e).
 *     Malformed arguments (invalid player id, unknown source kind) throw a
 *     fixed LookHandAccessError whose message carries no card identity.
 *  6. The result is NOT a public-state projection. It is the view of ONE
 *     viewer. Public/serialized state (PlayerObservation) continues to expose
 *     no opponent hand contents — this module never widens it.
 *
 * Status: REVEAL COMPLETE (R57 WP-B) — all seven printed hand-Reveal
 * consumers have a definition in `cards-look-hand.ts`: Sabotage (recycle a
 * non-unit), Mindsplitter (discard), Decree of Strength (recycle a Mind card),
 * Insightful Investigator (2 XP, discard + draw), Ashe, Focused (banish/
 * return), Bone Skewer (choose a Unit; forced play left out) and Scuttle Crab
 * ([Deathknell] reveal; facedown look left out). Sabotage is the first one
 * wired end to end: `handChoice` + `openHandChoiceReveal` pause the Revelation,
 * `chooseHandCard` answers it, and the card's resolve moves + closes the grant.
 * Clauses outside the Reveal itself stay declared as supportNotes/seams
 * (`forced-play`, `persistent-permission`, …), never approximated here.
 */

import { putInTrash } from "./trash-source.js";
import { clearEmpowerStacks } from "./empower-stacks.js";
import type {
  CardInstance,
  ChainItem,
  DeckRevealRecord,
  GameState,
  HandRevealRecord,
  PendingHandChoice,
  PlayerId,
} from "./types.js";
import { getCardDefinition } from "./carddefs.js";
import { dispatchTrashDestinationReplacement } from "./replacement.js";
import { clearMarkedDamage, moveCardToZone } from "./effects.js";
import { recordRecycledCards } from "./occurrences.js";
import { returnOnNextOwnerHold } from "./delayed-effect.js";
import { choicesForInstructedPlay, resolveInstructedPlay, type PlayInstruction } from "./play-instruction.js";
import { parsePlayerTarget } from "./target-selection.js";
import type { ResolveContext } from "./carddefs.js";

const PREFIX = "look-hand";

// ─── Public result shapes ────────────────────────────────────

export type LookHandMode = "full" | "revealed" | "denied";

export type LookHandDenialReason =
  | "not-owner"
  | "no-active-reveal"
  | "reveal-owner-mismatch";

/**
 * The authorization under which a caller asks for a hand view.
 *
 *  - "private":       rule 128.4 — valid only for the owner of the hand.
 *  - "public-reveal": rule 424 — valid only while the named reveal grant is
 *                     open and covers this owner's hand.
 */
export type LookHandSource =
  | { readonly kind: "private" }
  | { readonly kind: "public-reveal"; readonly revealId: string };

/** A detached, read-only projection of one card the viewer may read. */
export interface VisibleHandCard {
  readonly instanceId: string;
  readonly entityId: string;
  readonly ownerId: PlayerId;
  readonly controllerId: PlayerId;
  readonly cardType: string;
  readonly domains: readonly string[];
  readonly energy: number | null;
  readonly might: number | null;
  readonly power: number | null;
  readonly keywords: readonly string[];
}

export interface LookHandResult {
  readonly viewerId: PlayerId;
  readonly ownerId: PlayerId;
  readonly mode: LookHandMode;
  /** Visible cards only. Empty when denied. Frozen. */
  readonly cards: readonly VisibleHandCard[];
  /** Public hand size (108.7.e) — always available, even when denied. */
  readonly count: number;
  readonly visibleCount: number;
  /** Cards in the hand that this viewer may NOT read (count only). */
  readonly hiddenCount: number;
  /** True when at least one card in the hand is not in `cards`. */
  readonly redacted: boolean;
  readonly reason: LookHandDenialReason | null;
}

/** Fixed, information-free error for malformed look-hand calls. */
export class LookHandAccessError extends Error {
  readonly code: "invalid-state" | "invalid-viewer" | "invalid-owner" | "invalid-source" | "invalid-reveal";

  constructor(
    code: LookHandAccessError["code"],
    detail: string,
  ) {
    // `detail` is supplied only by engine call sites and must never contain a
    // card identity. Callers below pass argument names / source kinds only.
    super(`${PREFIX}: ${detail}`);
    this.name = "LookHandAccessError";
    this.code = code;
  }
}

// ─── Access-semantics matrix ────────────────────────────────

export type HandAccessKind =
  | "private-view"
  | "public-reveal"
  | "select"
  | "move"
  | "change-control";

export interface HandAccessRule {
  /** May a player exercising this permission read card faces? */
  readonly readsFaces: boolean;
  /** Does this permission let a player choose a card in the hand? */
  readonly grantsSelection: boolean;
  /** Does this permission move a card out of the hand? */
  readonly movesCard: boolean;
  /** Does this permission change a card's controller? */
  readonly changesController: boolean;
  /** Rule basis for the boundary. */
  readonly rule: string;
}

/**
 * Explicit separation of "look at" from "choose", "move", and
 * "change control". Holding one permission never implies another.
 */
export const HAND_ACCESS_RULES: Readonly<Record<HandAccessKind, HandAccessRule>> = Object.freeze({
  "private-view": Object.freeze({
    readsFaces: true,
    grantsSelection: false,
    movesCard: false,
    changesController: false,
    rule: "108.7.c / 128.4 — only the owner may read a hand's faces",
  }),
  "public-reveal": Object.freeze({
    readsFaces: true,
    grantsSelection: false,
    movesCard: false,
    changesController: false,
    rule: "425.1 / 425.1.b — reveal only makes cards temporarily known; it does not manipulate them",
  }),
  select: Object.freeze({
    readsFaces: false,
    grantsSelection: true,
    movesCard: false,
    changesController: false,
    rule: "425.4 — selecting from a revealed hand requires the effect that instructs it; selection alone reveals nothing",
  }),
  move: Object.freeze({
    readsFaces: false,
    grantsSelection: false,
    movesCard: true,
    changesController: false,
    rule: "445 — movement changes location; it does not grant face-reading rights",
  }),
  "change-control": Object.freeze({
    readsFaces: false,
    grantsSelection: false,
    movesCard: false,
    changesController: true,
    rule: "128.4 — hand privacy follows ownership, not control; changing control reveals nothing",
  }),
});

export function handAccessRule(kind: HandAccessKind): HandAccessRule {
  return HAND_ACCESS_RULES[kind];
}

// ─── Reveal grant registry (rule 424) ───────────────────────

export interface OpenHandRevealOptions {
  /** Stable id chosen by the resolving effect (unique per game state). */
  readonly revealId: string;
  /** Owner of the hand being revealed. */
  readonly ownerId: PlayerId;
  /** Effect/ability instance that authorizes the reveal (audit only). */
  readonly sourceEffectId: string;
  /**
   * Cards to reveal. Omitted = every card currently in the hand (425.3.a:
   * "reveal [Zone]" = all cards currently there). The snapshot is taken NOW;
   * later additions do not become revealed (424.3.a.1).
   */
  readonly cardInstanceIds?: readonly string[];
}

export interface HandRevealGrant {
  readonly revealId: string;
  readonly ownerId: PlayerId;
  readonly sourceEffectId: string;
  /** Snapshot of the revealed instance ids at open time. */
  readonly cardInstanceIds: readonly string[];
}

/**
 * Round 31 A: grants live in `GameState.handReveals` (plain data: ids only,
 * never card faces), so structuredClone / serialization / replay keep them.
 * The key is removed when no reveal is open.
 */
// The hand and deck reveal arrays share one CRUD (425.1: same Reveal, different
// zone); only the GameState key differs.
type RevealKey = "handReveals" | "deckReveals";
type RevealRecordOf<K extends RevealKey> = NonNullable<GameState[K]>[number];

function recordsOf<K extends RevealKey>(state: GameState, key: K): RevealRecordOf<K>[] {
  return (state[key] ?? []) as RevealRecordOf<K>[];
}

function findRecord<K extends RevealKey>(state: GameState, key: K, revealId: string): RevealRecordOf<K> | undefined {
  return recordsOf(state, key).find((r) => r.revealId === revealId);
}

function removeRecord(state: GameState, key: RevealKey, revealId: string): void {
  const rest = recordsOf(state, key).filter((r) => r.revealId !== revealId);
  if (rest.length === 0) delete state[key];
  else (state as unknown as Record<RevealKey, unknown>)[key] = rest;
}

function revealsOf(state: GameState): HandRevealRecord[] {
  return recordsOf(state, "handReveals");
}

function findReveal(state: GameState, revealId: string): HandRevealRecord | undefined {
  return findRecord(state, "handReveals", revealId);
}

function removeReveal(state: GameState, revealId: string): void {
  removeRecord(state, "handReveals", revealId);
}

function assertState(state: GameState): void {
  if (state === null || typeof state !== "object" || !Array.isArray(state.players)) {
    throw new LookHandAccessError("invalid-state", "state is not a game state");
  }
}

function assertPlayerId(value: unknown, label: string): asserts value is PlayerId {
  if (value !== 0 && value !== 1) {
    throw new LookHandAccessError(
      label === "viewerId" ? "invalid-viewer" : "invalid-owner",
      `${label} must be player 0 or 1`,
    );
  }
}

function assertRevealId(value: unknown): asserts value is string {
  if (typeof value !== "string" || value.length === 0) {
    throw new LookHandAccessError("invalid-reveal", "revealId must be a non-empty string");
  }
}

/**
 * Open a public reveal over (a snapshot of) a hand — rule 424.
 *
 * The resolving effect MUST call closeHandReveal when its duration ends
 * (424.1.a.3: with no stated duration, the reveal lasts until the spell or
 * ability finishes resolving). Grants are capabilities: only ids returned by
 * this registry are honoured by lookAtHand, and a grant never becomes part of
 * serialized state.
 *
 * @throws LookHandAccessError on malformed arguments, and Error when the
 *         revealId is already active or a named card is not in the owner's
 *         hand (state is untouched in every failure case).
 */
export function openHandReveal(
  state: GameState,
  options: OpenHandRevealOptions,
): HandRevealGrant {
  assertState(state);
  assertPlayerId(options.ownerId, "ownerId");
  assertRevealId(options.revealId);
  if (typeof options.sourceEffectId !== "string" || options.sourceEffectId.length === 0) {
    throw new LookHandAccessError("invalid-source", "sourceEffectId must be a non-empty string");
  }

  if (findReveal(state, options.revealId) !== undefined) {
    throw new Error(`${PREFIX}: reveal "${options.revealId}" is already active`);
  }

  const hand = state.players[options.ownerId].hand;
  const handIds = new Set(hand.map((card) => card.instanceId));
  const requested = options.cardInstanceIds ?? [...handIds];

  const snapshot: string[] = [];
  const seen = new Set<string>();
  for (const instanceId of requested) {
    if (typeof instanceId !== "string" || instanceId.length === 0) {
      throw new LookHandAccessError("invalid-reveal", "cardInstanceIds must contain non-empty strings");
    }
    if (!handIds.has(instanceId)) {
      throw new Error(`${PREFIX}: reveal "${options.revealId}" names a card that is not in the owner's hand`);
    }
    if (seen.has(instanceId)) {
      throw new Error(`${PREFIX}: reveal "${options.revealId}" lists a duplicate card`);
    }
    seen.add(instanceId);
    snapshot.push(instanceId);
  }

  const record: HandRevealRecord = {
    revealId: options.revealId,
    ownerId: options.ownerId,
    sourceEffectId: options.sourceEffectId,
    cardInstanceIds: snapshot,
  };
  state.handReveals = [...revealsOf(state), record];

  return Object.freeze({
    revealId: record.revealId,
    ownerId: record.ownerId,
    sourceEffectId: record.sourceEffectId,
    cardInstanceIds: Object.freeze([...snapshot]),
  });
}

/**
 * End a reveal (424.1.a.3). Returns false when the id is unknown or already
 * closed. Closing is idempotent with respect to later calls.
 */
export function closeHandReveal(state: GameState, revealId: string): boolean {
  if (state === null || typeof state !== "object") return false;
  if (findReveal(state, revealId) === undefined) return false;
  removeReveal(state, revealId);
  return true;
}

/** Close every open reveal for a state (effect/step teardown). Returns count. */
export function closeAllHandReveals(state: GameState): number {
  const count = revealsOf(state).length;
  if (count > 0) delete state.handReveals;
  return count;
}

/** True iff an id is currently open. Metadata only — exposes no card data. */
export function isHandRevealActive(state: GameState, revealId: string): boolean {
  return findReveal(state, revealId) !== undefined;
}

/**
 * Observation projection (425.1: a Reveal is presented to ALL players, so the
 * same list is correct for either viewer). Only cards still in the owner's
 * hand are listed (424.1.a.2 / 424.3.a.1); output is sorted by a stable key so
 * hand order is not leaked (108.7.d). Returns [] when nothing is revealed.
 */
export function revealedHandsView(
  state: GameState,
): { revealId: string; ownerId: PlayerId; cards: string[] }[] {
  return revealsOf(state).map((r) => {
    const inSnapshot = new Set(r.cardInstanceIds);
    const cards = state.players[r.ownerId].hand
      .filter((c) => inSnapshot.has(c.instanceId))
      .map((c) => ({ e: c.entityId, i: c.instanceId }))
      .sort((x, y) => (x.e < y.e ? -1 : x.e > y.e ? 1 : x.i < y.i ? -1 : x.i > y.i ? 1 : 0))
      .map((c) => c.e);
    return { revealId: r.revealId, ownerId: r.ownerId, cards };
  });
}

// ─── Deck reveal (425.1 over a deck zone) ────────────────────

export interface OpenDeckRevealOptions {
  readonly revealId: string;
  readonly ownerId: PlayerId;
  readonly sourceEntityId: string;
  readonly zone: "mainDeck" | "runeDeck";
  /**
   * Cards to reveal, TOP-FIRST (a deck is ordered; never sorted). Omitted =
   * the whole deck, top-first (425.3.a). Snapshot taken now; cards added later
   * are not revealed (424.3.a.1).
   */
  readonly cardInstanceIds?: readonly string[];
}

/**
 * Open a public reveal over a deck zone. Deck top is the LAST array element,
 * so the default snapshot is the zone reversed. Throws (state untouched) on
 * malformed arguments, an already-active revealId, a wrong zone, a duplicate
 * id, or a card that is not in that deck.
 */
export function openDeckReveal(state: GameState, options: OpenDeckRevealOptions): DeckRevealRecord {
  assertState(state);
  if (!Number.isInteger(options.ownerId) || state.players[options.ownerId]?.id !== options.ownerId) {
    throw new LookHandAccessError("invalid-owner", "ownerId must identify a seat");
  }
  assertRevealId(options.revealId);
  if (typeof options.sourceEntityId !== "string" || options.sourceEntityId.length === 0) {
    throw new LookHandAccessError("invalid-source", "sourceEntityId must be a non-empty string");
  }
  if (options.zone !== "mainDeck" && options.zone !== "runeDeck") {
    throw new LookHandAccessError("invalid-reveal", "zone must be mainDeck or runeDeck");
  }
  if (findRecord(state, "deckReveals", options.revealId) !== undefined) {
    throw new Error(`${PREFIX}: reveal "${options.revealId}" is already active`);
  }
  const deck = state.players[options.ownerId][options.zone];
  const deckIds = new Set(deck.map((card) => card.instanceId));
  const requested = options.cardInstanceIds ?? [...deck].reverse().map((card) => card.instanceId);

  const snapshot: string[] = [];
  const seen = new Set<string>();
  for (const instanceId of requested) {
    if (typeof instanceId !== "string" || instanceId.length === 0) {
      throw new LookHandAccessError("invalid-reveal", "cardInstanceIds must contain non-empty strings");
    }
    if (!deckIds.has(instanceId)) {
      throw new Error(`${PREFIX}: reveal "${options.revealId}" names a card that is not in the owner's ${options.zone}`);
    }
    if (seen.has(instanceId)) {
      throw new Error(`${PREFIX}: reveal "${options.revealId}" lists a duplicate card`);
    }
    seen.add(instanceId);
    snapshot.push(instanceId);
  }
  const record: DeckRevealRecord = {
    revealId: options.revealId,
    ownerId: options.ownerId,
    sourceEntityId: options.sourceEntityId,
    zone: options.zone,
    cardInstanceIds: snapshot,
  };
  state.deckReveals = [...recordsOf(state, "deckReveals"), record];
  return record;
}

/** End a deck reveal (425.1.a.3). False when unknown / already closed. */
export function closeDeckReveal(state: GameState, revealId: string): boolean {
  if (state === null || typeof state !== "object") return false;
  if (findRecord(state, "deckReveals", revealId) === undefined) return false;
  removeRecord(state, "deckReveals", revealId);
  return true;
}

/** Close every open deck reveal (resolution teardown). Returns the count. */
export function closeAllDeckReveals(state: GameState): number {
  const count = recordsOf(state, "deckReveals").length;
  if (count > 0) delete state.deckReveals;
  return count;
}

export function isDeckRevealActive(state: GameState, revealId: string): boolean {
  return findRecord(state, "deckReveals", revealId) !== undefined;
}

/**
 * Observation projection: same list for both viewers (425.1). ORDERED — cards
 * follow the record's top-first snapshot order, never sorted. Cards that have
 * left the zone are dropped; relative order of the rest is unchanged.
 */
export function revealedDecksView(
  state: GameState,
): { revealId: string; ownerId: PlayerId; zone: "mainDeck" | "runeDeck"; cards: string[] }[] {
  return recordsOf(state, "deckReveals").map((r) => {
    const byInstance = new Map(state.players[r.ownerId][r.zone].map((c) => [c.instanceId, c.entityId]));
    const cards: string[] = [];
    for (const id of r.cardInstanceIds) {
      const entityId = byInstance.get(id);
      if (entityId !== undefined) cards.push(entityId);
    }
    return { revealId: r.revealId, ownerId: r.ownerId, zone: r.zone, cards };
  });
}

/**
 * Round 32 Stream D — the printed shape "Choose an opponent. They reveal their
 * hand and you choose a [filter] card from it." (Mindsplitter, Sabotage, Decree
 * of Strength, Insightful Investigator, …).
 *
 * This spec does NOT read faces itself: it only declares WHICH revealed cards
 * the choosing player may pick. The engine pauses the resolution, opens the
 * Reveal through `openHandReveal` (425.1/425.3.a) and accepts the answer as a
 * `chooseHandCard` action. What the choosing effect then does with the card
 * (recycle/discard/banish) stays in the card's own `resolve` — viewing,
 * selecting and moving remain separate permissions (425.4).
 */
export interface HandChoiceSpec {
  /** Printed restriction, e.g. "a non-unit card from it". */
  readonly description: string;
  /** 425.3.a: "reveal their hand" = every card present at that moment. */
  readonly owner: "opponent" | "self" | "referencedPlayer";
  readonly play?: Exclude<PlayInstruction, { from: "chain" }> & { readonly chosenTarget?: true };
  /** May this revealed card be chosen? */
  readonly isEligible: (card: VisibleHandCard) => boolean;
  /**
   * R55 — may the effect's controller carry out the choice AT ALL?
   *
   * Some printed instructions make the selection conditional on a cost being
   * payable ("You may pay 2 XP to choose a card"). 422.3: a cost that cannot be // RULE-DELETED-IN-1.5: 待语义复核
   * completed is not payable, so the instruction grants no selection (425.4) —
   * an offer the resolve step would refuse must not reach the action list.
   *
   * Evaluated against the LIVE state at offer/enumeration time; `undefined`
   * means the choice is unconditional (card-only filter, the pre-R55 behavior).
   * It is a state read: no mutation, no RNG, safe from legal-action listing.
   */
  readonly isPayable?: (state: GameState, controllerId: PlayerId) => boolean;
  /**
   * "You MAY choose a card" (425.4): the controller may decline even when a
   * legal card is revealed (answer `chooseHandCard` without `instanceId`).
   * `undefined`/false = mandatory (pre-existing behavior unchanged).
   */
  readonly optional?: boolean;
  /** Rule basis for the restriction + the reveal/selection split. */
  readonly ruleBasis: string;
  /**
   * Where the chosen card goes. `undefined` = the pre-R52 behavior (recycle to
   * the bottom of the owner's Main Deck, 417.1.a) so existing specs are
   * unchanged. Plain string data on an existing structure: no new state field.
   */
  readonly destination?: HandChoiceDestination;
  readonly returnOnOwnerHold?: true;
}

function choiceOwner(state: GameState, item: ChainItem, spec: HandChoiceSpec): PlayerId | undefined {
  if (spec.owner === "referencedPlayer") return parsePlayerTarget(item.reflexiveReferents?.[0] ?? "", state.players.length)?.playerId;
  return spec.owner === "self" ? item.controllerId : (1 - item.controllerId) as PlayerId;
}

export function resolveChosenHandMove({ state, item }: ResolveContext): void {
  const spec = handChoiceSpecFor(item)!;
  const owner = choiceOwner(state, item, spec);
  if (owner !== undefined && item.handChoiceCardInstanceId !== undefined) {
    if (spec.play) {
      if (item.instructedPlay) resolveInstructedPlay(state, item, owner, spec.play, item.instructedPlay);
    } else {
      const card = moveChosenCardTo(state, owner, item.handChoiceCardInstanceId, spec.destination);
      if (spec.returnOnOwnerHold) returnOnNextOwnerHold(state, item, card);
    }
  }
  closeHandChoiceReveal(state, item.chainItemId);
}

/** R52: explicit destinations for a chosen revealed hand card. */
export type HandChoiceDestination = "hand" | "top-of-deck" | "banish" | "trash";

/**
 * The single movement path for a chosen hand card (425.4 manipulation, 445
 * movement). The card must still be in the owner's hand — a state/validation
 * divergence throws, never moves something else.
 *
 *  - undefined     → bottom of Main Deck (417.1.a; deck bottom = array front)
 *  - "top-of-deck" → top of Main Deck (deck top = LAST element)
 *  - "banish"      → owner's Banishment zone
 *  - "trash"       → owner's Trash
 *  - "hand"        → stays in the hand (no zone change, 424.1.a.2); nothing reset
 * Every real zone change is a new Non-Board object (124.1).
 */
export function moveChosenCardTo(
  state: GameState,
  ownerId: PlayerId,
  instanceId: string,
  destination?: HandChoiceDestination,
): CardInstance {
  const player = state.players[ownerId];
  const index = player.hand.findIndex((card) => card.instanceId === instanceId);
  if (index < 0) {
    throw new Error(`Sabotage: chosen card ${instanceId} is no longer in player ${ownerId}'s hand`);
  }
  const found = player.hand[index];
  if (found === undefined) {
    throw new Error(`Sabotage: chosen card ${instanceId} vanished from the hand`);
  }
  if (destination === "hand") return found;
  if (destination === "banish") {
    moveCardToZone(state, found, "banishment");
    return found;
  }
  if (
    destination !== undefined && destination !== "top-of-deck" &&
    destination !== "trash"
  ) {
    throw new LookHandAccessError("invalid-source", "unknown hand choice destination");
  }
  if (destination === "trash") {
    // 367 / 369 / 370 / 429.1: "would go to Trash" is the replaceable event and
    // the card must still be in the Hand when it is dispatched (370.3), so this
    // runs BEFORE the splice/reset below. "none" (the only outcome while no
    // effect is registered) continues to the unchanged Trash write.
    const replacement = dispatchTrashDestinationReplacement(
      state,
      found,
      "hand",
      "look-hand",
      ownerId,
    );
    if (replacement !== "none") return found;
  }
  const [card] = player.hand.splice(index, 1) as [CardInstance];
  // 124.1: a zone change to a Non-Board zone produces a new object.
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
  card.controllerId = card.ownerId;
  switch (destination) {
    case "trash":
      card.zone = "trash";
      putInTrash(state, card);
      break;
    case "top-of-deck":
      card.zone = "mainDeck";
      player.mainDeck.push(card);
      break;
    default:
      // 417.1.a: recycle = bottom of the owner's Main Deck.
      card.zone = "mainDeck";
      player.mainDeck.unshift(card);
      recordRecycledCards(state, ownerId, [card.instanceId]);
  }
  return card;
}

/**
 * R53: the hand-choice spec a chain item resolves with. A played spell uses the
 * card's `handChoice`; a TRIGGERED ability (383.2.b — its Effect is its own
 * ability, not the card's spell) uses that ability's `handChoice`. Token-granted
 * abilities have no definition and never carry one.
 */
export function handChoiceSpecFor(item: ChainItem): HandChoiceSpec | undefined {
  const def = getCardDefinition(item.entityId);
  if (item.itemType === "triggeredAbility") {
    if (item.triggerGrantedAbilityId !== undefined) return undefined;
    return def?.triggeredAbilities?.[item.triggerAbilityIndex ?? -1]?.handChoice;
  }
  return def?.handChoice;
}

/**
 * Deterministic reveal id for a paused hand choice. Derived from the ChainItem
 * (not a counter) so a replay re-creates the same grant.
 */
export function handChoiceRevealId(chainItemId: string): string {
  return `hand-choice:${chainItemId}`;
}

/**
 * Open the hand Reveal for a resolving hand-choice item and write the pause.
 *
 * Returns TRUE when a choice is required (>= 1 eligible revealed card); the
 * caller must return without resolving. Returns FALSE when no eligible card
 * exists — the printed instruction is then impossible (417.4/425.4 analog: no
 * card to choose), the Reveal is left open for the resolution to close, and the
 * caller resolves normally. Never invents a choice.
 *
 * The reveal covers the WHOLE hand snapshot (425.3.a). Cards added afterwards
 * never become revealed (424.3.a.1), and no other hand is touched.
 */
export function openHandChoiceReveal(
  state: GameState,
  item: ChainItem,
  spec: HandChoiceSpec,
): boolean {
  const ownerId = choiceOwner(state, item, spec);
  if (ownerId === undefined) return false;
  const revealId = handChoiceRevealId(item.chainItemId);
  if (ownerId !== item.controllerId && (!spec.play || spec.play.from === "hand") && !isHandRevealActive(state, revealId)) {
    openHandReveal(state, {
      revealId,
      ownerId,
      sourceEffectId: item.entityId,
    });
  }
  const pending: PendingHandChoice = {
    chainItemId: item.chainItemId,
    playerId: item.controllerId,
    ownerId,
    revealId,
    sourceEntityId: item.entityId,
  };
  if (handChoiceCandidates(state, pending, spec).every(card => spec.play &&
    choicesForInstructedPlay(state, item, ownerId, spec.play, card.instanceId).length === 0)) return false;
  state.pendingHandChoice = pending;
  return true;
}

/**
 * The currently chooseable cards: revealed, still in the hand, and matching the
 * printed filter. Sorted by (entityId, instanceId) so enumeration never leaks
 * the hand's order (108.7.d). Returns [] when the reveal was closed, the owner
 * changed, or nothing matches — denial is a value, never a throw.
 *
 * R55: `spec.isPayable` gates the WHOLE list. A conditional selection whose
 * cost the controller cannot pay grants no selection at all (422.3 / 425.4), // RULE-DELETED-IN-1.5: 待语义复核
 * so it enumerates exactly like an empty revealed hand — which is also what
 * `openHandChoiceReveal` uses to decide not to pause.
 */
export function handChoiceCandidates(
  state: GameState,
  pending: PendingHandChoice,
  spec: HandChoiceSpec,
): VisibleHandCard[] {
  if (spec.isPayable !== undefined && !spec.isPayable(state, pending.playerId)) return [];
  const target = spec.play?.chosenTarget
    ? state.chain.find(item => item.chainItemId === pending.chainItemId)?.targetInstanceIds[0] : undefined;
  const eligible = (card: VisibleHandCard) => (!spec.play?.chosenTarget || card.instanceId === target) && spec.isEligible(card);
  if (spec.play && (spec.owner === "self" || spec.play.from !== "hand")) {
    const cards = state.players[pending.ownerId][spec.play.from];
    return cards.map(toVisibleCard).filter(eligible)
      .sort((first, second) => first.instanceId.localeCompare(second.instanceId));
  }
  if (pending.revealId === undefined) return [];
  const stored = findReveal(state, pending.revealId);
  if (stored === undefined || stored.ownerId !== pending.ownerId) return [];
  const view = lookAtHand(state, pending.playerId, pending.ownerId, {
    kind: "public-reveal",
    revealId: pending.revealId,
  });
  if (view.mode === "denied") return [];
  return view.cards
    .filter(eligible)
    .slice()
    .sort((x, y) =>
      x.entityId < y.entityId ? -1 : x.entityId > y.entityId ? 1
        : x.instanceId < y.instanceId ? -1 : x.instanceId > y.instanceId ? 1 : 0,
    );
}

/** Close the Reveal opened for a hand choice (424.1.a.3). Idempotent. */
export function closeHandChoiceReveal(state: GameState, chainItemId: string): boolean {
  return closeHandReveal(state, handChoiceRevealId(chainItemId));
}

// ─── The access boundary ────────────────────────────────────

function toVisibleCard(card: CardInstance): VisibleHandCard {
  return Object.freeze({
    instanceId: card.instanceId,
    entityId: card.entityId,
    ownerId: card.ownerId,
    controllerId: card.controllerId,
    cardType: card.cardType,
    domains: Object.freeze([...card.domains]),
    energy: card.energy,
    might: card.might,
    power: card.power,
    keywords: Object.freeze([...(card.keywords ?? [])]),
  });
}

function buildResult(
  viewerId: PlayerId,
  ownerId: PlayerId,
  mode: LookHandMode,
  cards: readonly VisibleHandCard[],
  count: number,
  reason: LookHandDenialReason | null,
): LookHandResult {
  const visibleCount = cards.length;
  const hiddenCount = Math.max(0, count - visibleCount);
  return Object.freeze({
    viewerId,
    ownerId,
    mode,
    cards: Object.freeze([...cards]),
    count,
    visibleCount,
    hiddenCount,
    redacted: hiddenCount > 0,
    reason,
  });
}

/**
 * Read a hand as ONE viewer.
 *
 * Authorization:
 *  - The owner always sees the whole hand (128.4); no grant is required.
 *  - Any other viewer sees ONLY the cards covered by an active public reveal
 *    opened with openHandReveal (425.1). Closed/unknown reveals expose nothing.
 *  - A reveal over a different owner never exposes this owner's hand.
 *
 * Denial never throws and never includes card identity. Missing/extra cards
 * due to zone changes are handled live: revealed cards that have left the hand
 * are no longer in the result, and cards added after the reveal stay hidden
 * (424.3.a.1).
 */
export function lookAtHand(
  state: GameState,
  viewerId: PlayerId,
  ownerId: PlayerId,
  source: LookHandSource,
): LookHandResult {
  assertState(state);
  assertPlayerId(viewerId, "viewerId");
  assertPlayerId(ownerId, "ownerId");

  if (source === null || typeof source !== "object" || typeof source.kind !== "string") {
    throw new LookHandAccessError("invalid-source", "source must be a look-hand source");
  }
  if (source.kind !== "private" && source.kind !== "public-reveal") {
    throw new LookHandAccessError("invalid-source", "unknown look-hand source kind");
  }
  if (source.kind === "public-reveal") assertRevealId(source.revealId);

  const hand = state.players[ownerId].hand;
  const count = hand.length;

  // 128.4: the owner always has full face-reading rights over their own hand.
  if (viewerId === ownerId) {
    return buildResult(viewerId, ownerId, "full", hand.map(toVisibleCard), count, null);
  }

  // 128.4: a non-owner has no private face-reading right.
  if (source.kind === "private") {
    return buildResult(viewerId, ownerId, "denied", [], count, "not-owner");
  }

  const stored = findReveal(state, source.revealId);
  if (!stored) {
    return buildResult(viewerId, ownerId, "denied", [], count, "no-active-reveal");
  }
  if (stored.ownerId !== ownerId) {
    return buildResult(viewerId, ownerId, "denied", [], count, "reveal-owner-mismatch");
  }

  // 424.3.a.1: only the snapshot is revealed; 424.1.a.2: cards still reside in
  // the hand. Intersect in hand order (108.7.d: order is not meaningful).
  const revealed = new Set(stored.cardInstanceIds);
  const cards = hand.filter((card) => revealed.has(card.instanceId)).map(toVisibleCard);
  return buildResult(viewerId, ownerId, "revealed", cards, count, null);
}

/** Boolean convenience for call sites that only need a gate. */
export function canLookAtHand(
  state: GameState,
  viewerId: PlayerId,
  ownerId: PlayerId,
  source: LookHandSource,
): boolean {
  return lookAtHand(state, viewerId, ownerId, source).mode !== "denied";
}

// ─── Log-safe audit projection ──────────────────────────────

export interface HandLookAuditEntry {
  readonly viewerId: PlayerId;
  readonly ownerId: PlayerId;
  readonly mode: LookHandMode;
  readonly visibleCount: number;
  readonly hiddenCount: number;
  readonly reason: LookHandDenialReason | null;
}

/**
 * Projection safe to write to logs/traces: ids, mode, and counts only.
 * Never contains instanceId/entityId/card text. Kept separate from the full
 * result so call sites cannot accidentally log hidden card identity.
 */
export function lookHandAuditEntry(result: LookHandResult): HandLookAuditEntry {
  return Object.freeze({
    viewerId: result.viewerId,
    ownerId: result.ownerId,
    mode: result.mode,
    visibleCount: result.visibleCount,
    hiddenCount: result.hiddenCount,
    reason: result.reason,
  });
}
