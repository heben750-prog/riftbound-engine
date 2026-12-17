/**
 * Round 85 — PERSISTENT facedown-view permission (the `persistent-permission`
 * mechanism's first real consumer: Scuttle Crab, unl-053-219).
 *
 * Printed shape: "[Deathknell] Choose an opponent. They reveal their hand. You
 * can look at their facedown cards this turn. Gain 1 XP."
 *
 * Rule evidence (Core Rules 2026-07-16):
 *  - 129.4 / 811.6.a: a facedown card's front face is Private Information; the
 *    PRESENCE and location of the card are public, its identity is not.
 *  - 128.4: face-reading rights normally belong to the controller only.
 *  - 425.1 / 425.1.b: a Reveal presents cards to ALL players. The Scuttle Crab
 *    clause is NOT a Reveal — it grants ONE player the right to look, so it
 *    cannot be modelled by `GameState.handReveals` or a public projection.
 *  - 317.2.c: "this turn" effects expire in the Ending Phase's Expiration Step.
 *
 * Why a new grant record and not a hand reveal
 * ─────────────────────────────────────────────
 *  `handReveals` is an id snapshot over a HAND (424.3.a.1). The printed
 *  permission is over the opponent's BOARD facedowns and is PERSISTENT (it
 *  outlives the ability that granted it, unlike a Reveal, which ends when the
 *  ability finishes — 424.1.a.3). Reusing the reveal registry would either
 *  (a) close with the ability (wrong duration) or (b) leak the hand for a whole
 *  turn (wrong scope). So the grant is its own record.
 *
 * Boundary this module enforces
 * ─────────────────────────────
 *  1. VIEWING ONLY. A grant never makes a facedown card a legal target, never
 *     makes it a "Unit" (355.9.a.3), and never lets the viewer move or control
 *     it. `isHiddenFromOpponent` / `isFacedownCard` are untouched: they are
 *     selection gates, not a knowledge projection.
 *  2. ONE owner, ONE viewer. A grant is keyed by (viewerId, ownerId) and is
 *     consulted only for cards controlled by `ownerId`. It never widens any
 *     third player's view (the record is read per viewer).
 *  3. TURN-SCOPED, TWICE. The record carries the `turnCount` it was opened in
 *     and is (a) deleted wholesale by `clearFacedownViewGrants` in the Ending
 *     Phase (317.2.c), and (b) ignored at read time when `turnCount` no longer
 *     matches. A stale record can therefore never outlive its turn even if a
 *     suspended Ending Phase is never resumed.
 *  4. PLAIN DATA. Ids only, never card faces, so structuredClone / JSON /
 *     replay preserve it. The grants live on the VIEWER's own `PlayerState`
 *     (`players[viewerId].facedownViewGrants`) — the permission is a knowledge
 *     edge held by one player, so it is neither a `GameState` top-level field
 *     nor a public fact. The optional key is DELETED when empty, so a game
 *     that never grants the permission serialises exactly as before
 *     (hash-neutral).
 *  5. SEMANTIC. While present it changes what a player knows and therefore the
 *     observations an AI player may act on, which is part of rule-equivalence —
 *     it participates in `semanticStateHash` for the turns it is open. Opening
 *     a grant is a deliberate semantic change (not a golden-replay field gain:
 *     no golden game plays Scuttle Crab).
 *
 * Status: FULL for the printed clause. The remaining Scuttle Crab text
 * (draw 1, Reveal, 1 XP) lives in `cards-look-hand.ts`; nothing is stubbed.
 */

import type { CardInstance, GameState, PlayerId } from "./types.js";
import { observedEntityId } from "./hidden.js";

const PREFIX = "facedown-view";

export class FacedownViewError extends Error {
  readonly code: "invalid-state" | "invalid-viewer" | "invalid-owner" | "invalid-grant" | "not-opponent";

  constructor(code: FacedownViewError["code"], detail: string) {
    // `detail` is argument-shaped only: it must never carry a card identity.
    super(`${PREFIX}: ${detail}`);
    this.name = "FacedownViewError";
    this.code = code;
  }
}

/** A persistent "you may look at their facedown cards this turn" grant. */
export interface FacedownViewGrant {
  /** Stable id chosen by the resolving effect (unique per game state). */
  grantId: string;
  /** The player who may look. */
  viewerId: PlayerId;
  /** The player whose facedown cards may be looked at. */
  ownerId: PlayerId;
  /** The granting card/ability, for audit only. */
  sourceEntityId: string;
  /** `GameState.turnCount` at open time; the grant dies with that turn. */
  turnCount: number;
}

export interface OpenFacedownViewOptions {
  readonly grantId: string;
  readonly viewerId: PlayerId;
  readonly ownerId: PlayerId;
  readonly sourceEntityId: string;
}

function grantsOf(state: GameState, viewerId: PlayerId): FacedownViewGrant[] {
  return state.players[viewerId].facedownViewGrants ?? [];
}

function assertPlayer(value: unknown, label: "viewerId" | "ownerId"): asserts value is PlayerId {
  if (value !== 0 && value !== 1) {
    throw new FacedownViewError(label === "viewerId" ? "invalid-viewer" : "invalid-owner", `${label} must be player 0 or 1`);
  }
}

function assertGrantId(value: unknown): asserts value is string {
  if (typeof value !== "string" || value.length === 0) {
    throw new FacedownViewError("invalid-grant", "grantId must be a non-empty string");
  }
}

/**
 * Open the this-turn facedown-view permission over ONE opponent's facedowns.
 *
 * 129.4: the permission only makes faces KNOWN to `viewerId`; it changes no
 * zone, control, or target legality. `viewerId` must be the opponent of
 * `ownerId` ("their" facedown cards).
 *
 * @throws FacedownViewError on malformed arguments; Error when `grantId` is
 *         already open (state untouched in both cases).
 */
export function openFacedownViewGrant(
  state: GameState,
  options: OpenFacedownViewOptions,
): FacedownViewGrant {
  if (state === null || typeof state !== "object" || !Array.isArray(state.players)) {
    throw new FacedownViewError("invalid-state", "state is not a game state");
  }
  assertPlayer(options.viewerId, "viewerId");
  assertPlayer(options.ownerId, "ownerId");
  assertGrantId(options.grantId);
  if (typeof options.sourceEntityId !== "string" || options.sourceEntityId.length === 0) {
    throw new FacedownViewError("invalid-grant", "sourceEntityId must be a non-empty string");
  }
  if (options.viewerId === options.ownerId) {
    throw new FacedownViewError("not-opponent", "the facedown view is over an opponent's cards");
  }
  // grantId uniqueness stays GLOBAL even though the record is stored per
  // viewer: `closeFacedownViewGrant` / `clearFacedownViewGrants` take only the
  // id, so two grants sharing one id could not be closed independently.
  const duplicate = state.players.some((p) =>
    (p.facedownViewGrants ?? []).some((g) => g.grantId === options.grantId),
  );
  if (duplicate) {
    throw new Error(`${PREFIX}: grant "${options.grantId}" is already open`);
  }

  const record: FacedownViewGrant = {
    grantId: options.grantId,
    viewerId: options.viewerId,
    ownerId: options.ownerId,
    sourceEntityId: options.sourceEntityId,
    turnCount: state.turnCount,
  };
  // Stored on the VIEWER's PlayerState: the permission is a knowledge edge
  // held by one player, not a piece of public game state.
  const viewer = state.players[options.viewerId];
  viewer.facedownViewGrants = [...grantsOf(state, options.viewerId), record];
  return record;
}

/** Close one grant. False when unknown / already closed. Idempotent. */
export function closeFacedownViewGrant(state: GameState, grantId: string): boolean {
  if (state === null || typeof state !== "object") return false;
  for (const player of state.players) {
    const all = player.facedownViewGrants ?? [];
    const rest = all.filter((g) => g.grantId !== grantId);
    if (rest.length === all.length) continue;
    if (rest.length === 0) delete player.facedownViewGrants;
    else player.facedownViewGrants = rest;
    return true;
  }
  return false;
}

/**
 * 317.2.c — every "this turn" facedown-view permission expires in the Ending
 * Expiration Step. Returns the number removed. Deleting the key (rather than
 * writing an empty array) keeps a game that never granted one hash-neutral.
 */
export function clearFacedownViewGrants(state: GameState): number {
  let count = 0;
  for (const player of state.players) {
    count += player.facedownViewGrants?.length ?? 0;
    delete player.facedownViewGrants;
  }
  return count;
}

/** True iff an OPEN, still-current grant lets `viewerId` look at `ownerId`'s facedowns. */
export function hasFacedownViewGrant(state: GameState, viewerId: PlayerId, ownerId: PlayerId): boolean {
  return grantsOf(state, viewerId).some(
    (g) => g.viewerId === viewerId && g.ownerId === ownerId && g.turnCount === state.turnCount,
  );
}

/** True iff the grant DOES cover this specific instance (owner + live turn + facedown). */
export function canLookAtFacedownCard(
  state: GameState,
  viewerId: PlayerId,
  card: CardInstance,
): boolean {
  if (card.hidden !== true) return false;
  if (card.controllerId === viewerId) return true; // own facedown: always known (128.4)
  return hasFacedownViewGrant(state, viewerId, card.controllerId);
}

/**
 * Observation projection. `observedEntityId` is the single "does this viewer
 * know this front face?" answer for every visibility surface; this wrapper adds
 * the persistent grant on top of it and is the ONLY place a facedown identity
 * may be widened:
 *  - a card that is not facedown keeps its real id (unchanged);
 *  - the card's own controller keeps its real id (unchanged, 128.4);
 *  - any other viewer gets `FACEDOWN_ENTITY_ID` unless a live grant covers it.
 *
 * It never widens `isHiddenFromOpponent` / `isFacedownCard`: knowing a face
 * does not make the card choosable (425.4 — viewing ≠ selection).
 */
export function observableEntityId(state: GameState, card: CardInstance, viewerId: PlayerId): string {
  if (card.hidden === true && card.controllerId !== viewerId && hasFacedownViewGrant(state, viewerId, card.controllerId)) {
    return card.entityId;
  }
  return observedEntityId(card, viewerId);
}
