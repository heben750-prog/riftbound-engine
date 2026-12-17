/**
 * Ambush reaction timing — the shared entry for [Ambush] as a timing
 * permission (Core Rules 2026-07-16, rules 811 / 813 / 822).
 *
 * Why this module exists
 * ----------------------
 * `actions.ts::canPlayUnitToBattlefield` already implements Ambush's LOCATION
 * permission (822.1.b / 822.1.d), but `getPlayUnitActions` is only reached in
 * the Neutral Open Main Phase and `validatePlayUnitAction` hard-rejects Closed
 * States and Showdowns. That makes an Ambush Unit unplayable exactly when its
 * Reaction permission matters.
 *
 * This module is the single timing layer that answers, without touching the
 * ordinary play pipeline:
 *
 *   1. WHICH timing window is open for this player      (812/331/343/347/338)
 *   2. WHICH battlefields Ambush may be played to       (822.1.b / 822.1.d)
 *   3. WHETHER the chosen destination grants [Reaction] (822.1.b)
 *   4. WHETHER a target is still legal before finalize   (822.3)
 *   5. HOW the play settles Priority/Focus afterwards    (337.2/337.4/347.1.b) // RULE-DELETED-IN-1.5: 待语义复核
 *
 * It deliberately does NOT re-implement Play: cost payment, target choices,
 * enter-the-board state, "When you play me" triggers and Cleanups stay in the
 * ordinary `actions.ts` path. `getAmbushReactionActions` only enumerates the
 * structural candidates; the caller may pass its own affordability predicate
 * (the one source of truth in actions.ts) so enumeration and validation cannot
 * diverge on cost.
 *
 * Rule notes that matter for the timing entry
 * -------------------------------------------
 * - 822.1.b: Ambush is short for (i) "I may be played to a battlefield where
 *   you control Units" AND (ii) "I have [Reaction] as long as I'm being played
 *   to a battlefield where you control Units." The Reaction grant is therefore
 *   DESTINATION-CONDITIONAL. It is never granted for the Base, nor for a
 *   battlefield where the player has no Units.
 * - 813.2: Reaction is inclusive — legal in Closed States (338.1.a.2), in
 *   Showdowns (347.1 / 159.2.a.1), and in ordinary Open States. Ambush's
 *   Reaction grant therefore also covers a Showdown, not only a Chain.
 * - 813.3.a: the inherent location restriction still applies (Base or a
 *   battlefield you control). Ambush only ADDS the "battlefield where you
 *   control Units" location; it never grants Base play in a Reaction window
 *   (playing to Base is not "being played to a battlefield where you control
 *   Units", so clause (ii) is false).
 * - 822.1.d: a card whose printed text expands Ambush ("…enemy units, even if
 *   you don't have units there", Rengar) is played "with the permissions of the
 *   Ambush keyword". This module reads that expansion as extending the whole
 *   Ambush permission — including its Reaction grant — to a battlefield with
 *   enemy Units. That is the documented reading used by
 *   `canPlayUnitToBattlefield` for locations; the timing layer stays
 *   consistent with it rather than offering a location that could not be
 *   played as a Reaction. A bare "enemy units" mention on a non-Ambush card
 *   (e.g. Vilemaw's static ability) does not qualify: only
 *   `CardInstance.ambushScope === "enemyUnits"` does (the card-data extractor
 *   owns that distinction).
 * - 822.2: multiple Ambush instances are redundant → exactly one candidate per
 *   (card, battlefield), never one per printed keyword.
 * - 822.3: if no Units remain at the chosen location before Finalization
 *   completes, Ambush's permission is gone. `revalidateAmbushTarget` is the
 *   same predicate applied immediately before finalization. In this engine a
 *   Unit finalizes synchronously (`337.2`), so the play-time validation and
 *   the finalization revalidation happen back-to-back; the helper exists so a
 *   future Pending-Unit model cannot skip the check.
 * - 337.2: a finalized Unit resolves immediately (it never lingers on the
 *   Chain). `settleAmbushReactionTiming` therefore performs the post-play
 *   steps the ordinary Neutral play never needs:
 *     · a new item was added → the Priority pass round resets (339.1) and the
 *       Showdown pass sequence resets (347.2.a);
 *     · inside a Closed State the controller of the next (newest remaining)
 *       Chain Item gains Priority (337.4); Focus is retained (313.3);
 *     · if the play closed the Chain during a Showdown, Focus passes to the
 *       next player in turn order (340.2.a / 347.1.b). // RULE-DELETED-IN-1.5: 待语义复核
 *
 * Hidden interaction (811 / 421)
 * ------------------------------
 * - A facedown card is NOT a Unit (355.9.a.3 / 422.3 / 811.1.c.1). It can
 *   never satisfy "a battlefield where you control Units", so a Hidden card
 *   alone at a battlefield does not unlock Ambush.
 * - Hidden cards that are FACE DOWN gain Reaction from 811.6 and are played // RULE-DELETED-IN-1.5: 待语义复核
 *   through the Hidden path, not through this module. This module only covers
 *   the printed [Ambush] timing permission of a card played from hand /
 *   Champion Zone; it never claims 811.6 coverage. // RULE-DELETED-IN-1.5: 待语义复核
 * - A card that prints BOTH Hidden and Ambush may be played face-up for its
 *   cost as normal (811.3); that play uses this module's Ambush permission.
 *
 * Combat / entry triggers / repeated plays
 * ----------------------------------------
 * - Ambushing into a Contested battlefield is legal (822.1.b is about Unit
 *   control, not battlefield control); whether the Showdown close-out becomes
 *   Combat still depends on visible Units on both sides (348.1).
 * - Ambush changes WHEN and WHERE a Unit is played, never what it does. The
 *   play effect ("When you play me", 383.4.a.2) is still added exactly once by
 *   the ordinary trigger pass after the Unit enters. This module emits no
 *   events and starts no triggers, so a repeated enumeration or a settle call
 *   can never duplicate an entry trigger.
 */

import { findPlayableCard, ordinaryPlayCards } from "./ordinary-play-source.js";
import { isUnitInstance } from "./unit-type.js";
import type {
  Action,
  CardInstance,
  ChainItem,
  GameState,
  PlayerId,
  ValidationResult,
} from "./types.js";
import { isClosedState, nextInTurnOrder } from "./timing-queries.js";

// ─── Public shapes ──────────────────────────────────────────

/** The timing window that governs the current play permission. */
export type AmbushTiming = "neutralOpen" | "showdown" | "closed";

export interface AmbushReactionWindow {
  /** True only when THIS player may use the Ambush Reaction entry now. */
  allowed: boolean;
  timing: AmbushTiming | "none";
  /** Machine-stable explanation (never user prose in a rule decision). */
  reason: string;
}

/**
 * Why a battlefield is a legal destination. `controlled` is the ordinary
 * 355.2.a location (no Ambush needed); the two `ambush*` reasons are the
 * permissions Ambush adds (822.1.b / 822.1.d).
 */
export type AmbushBattlefieldPermission =
  | "controlled"
  | "ambushFriendlyUnits"
  | "ambushEnemyUnits";

/** A structural (cost-agnostic) Ambush Reaction candidate. */
export interface AmbushReactionCandidate {
  instanceId: string;
  entityId: string;
  battlefieldIndex: number;
  /** 420.1.a: a Unit Chosen Champion may be played from the Champion Zone. */
  fromChampionZone: boolean;
  permission: Exclude<AmbushBattlefieldPermission, "controlled">;
}

// ─── Card / board queries ──────────────────────────────────

/** 822.1.a: [Ambush] is normally present on Units. */
export function isAmbushUnit(card: CardInstance): boolean {
  return card.cardType === "Unit"
    && (card.keywords ?? []).some((keyword) => /^ambush$/i.test(keyword.trim()));
}

/**
 * 822.1.d: does this card's printed text expand Ambush's locations to
 * battlefields occupied by enemy Units?
 */
export function hasEnemyUnitsAmbushScope(card: CardInstance): boolean {
  return card.ambushScope === "enemyUnits";
}

/**
 * Visible Units controlled by `playerId` at this battlefield.
 *
 * 355.9.a.3 / 422.3 / 811.1.c.1: a facedown Hidden card is not a Unit, even
 * for its own controller. `/ 811.4`: a Unit with several keywords is still one
 * Unit (no multiplicity here).
 */
function visibleUnitsAt(state: GameState, bfIndex: number, playerId: PlayerId): CardInstance[] {
  const bf = state.battlefields[bfIndex];
  if (!bf) return [];
  return bf.units.filter((unit) =>
    unit.controllerId === playerId
    && isUnitInstance(unit)
    && !unit.hidden,
  );
}

function enemyVisibleUnitsAt(state: GameState, bfIndex: number, playerId: PlayerId): CardInstance[] {
  const bf = state.battlefields[bfIndex];
  if (!bf) return [];
  return bf.units.filter((unit) =>
    unit.controllerId !== playerId
    && isUnitInstance(unit)
    && !unit.hidden,
  );
}

/**
 * 355.2.a / 822.1.b / 822.1.d: the location permission for this card.
 *
 * Returns null when the battlefield is not a legal destination at all.
 * `controlled` is deliberately distinguishable from the Ambush reasons: a
 * battlefield you control WITHOUT Units is legal under 355.2.a, but playing
 * there does not satisfy 822.1.b's "being played to a battlefield where you
 * control Units", so it does NOT grant Reaction.
 */
export function ambushBattlefieldPermission(
  state: GameState,
  playerId: PlayerId,
  card: CardInstance,
  bfIndex: number,
): AmbushBattlefieldPermission | null {
  const bf = state.battlefields[bfIndex];
  if (!bf) return null;

  if (visibleUnitsAt(state, bfIndex, playerId).length > 0) {
    // 822.1.b: "a battlefield where you control Units" (regardless of who
    // controls the battlefield itself).
    return "ambushFriendlyUnits";
  }
  // 355.2.a: the controller's own battlefield is a valid ordinary location,
  // but it is not an Ambush destination by itself.
  if (bf.controllerId === playerId) return "controlled";

  // 822.1.d: card text expands Ambush to enemy-occupied battlefields.
  if (hasEnemyUnitsAmbushScope(card) && enemyVisibleUnitsAt(state, bfIndex, playerId).length > 0) {
    return "ambushEnemyUnits";
  }
  return null;
}

/**
 * 822.1.b / 822.1.d: does playing this card to this battlefield grant
 * [Reaction]?
 *
 * The grant is conditional on the DESTINATION: own visible Units (822.1.b), or
 * enemy visible Units for an expanded-scope card (822.1.d, documented above).
 * It is false for Base (not a battlefield destination at all here) and for a
 * battlefield occupied only by facedown Hidden cards.
 */
export function ambushGrantsReaction(
  state: GameState,
  playerId: PlayerId,
  card: CardInstance,
  bfIndex: number,
): boolean {
  const permission = ambushBattlefieldPermission(state, playerId, card, bfIndex);
  return permission === "ambushFriendlyUnits" || permission === "ambushEnemyUnits";
}

// ─── Timing window ─────────────────────────────────────────

/**
 * Which permission window is open for `playerId`, and whether the Ambush
 * Reaction entry belongs there.
 *
 * - Closed State (331.1): only the Priority holder may act (338.1); only
 *   Reaction-timed cards are legal (338.1.a.2). Ambush's destination grant
 *   makes an Ambush Unit Reaction-timed (822.1.b).
 * - Showdown Open State (343.1 / 347.1): only the Focus holder may act;
 *   Action AND Reaction cards are legal (159.2.a.1), so Ambush is legal too.
 * - Neutral Open (343.2): the ordinary Main Phase path already enumerates
 *   Units (`getPlayUnitActions`). This module must NOT add a second entry, or
 *   the same (card, battlefield) would be offered twice.
 *
 * Outstanding non-discretionary tasks (a pending instruction-cost payer or a
 * Weaponmaster choice) suppress the entry exactly like `validateAction` does:
 * only the answer to that task is legal until it settles.
 */
export function getAmbushReactionWindow(
  state: GameState,
  playerId: PlayerId,
): AmbushReactionWindow {
  if (state.isGameOver) {
    return { allowed: false, timing: "none", reason: "game-over" };
  }
  if (state.phase === "setup") {
    return { allowed: false, timing: "none", reason: "setup" };
  }
  if (state.pendingInstructionCost !== undefined) {
    return { allowed: false, timing: "none", reason: "pending-instruction-cost" };
  }
  if (state.pendingWeaponmaster !== undefined) {
    return { allowed: false, timing: "none", reason: "pending-weaponmaster" };
  }
  if (state.pendingGearCopy !== undefined) {
    return { allowed: false, timing: "none", reason: "pending-gear-copy" };
  }

  if (isClosedState(state)) {
    // 338.1 / 338.1.a.2: Priority holder, Reaction timing only.
    if (state.priorityHolderId !== playerId) {
      return { allowed: false, timing: "closed", reason: "not-priority-holder" };
    }
    return { allowed: true, timing: "closed", reason: "closed-priority-holder" };
  }

  if (state.activeShowdown !== null) {
    // 343.1 / 347.1: Focus holder, Action or Reaction.
    if (state.focusHolderId !== playerId) {
      return { allowed: false, timing: "showdown", reason: "not-focus-holder" };
    }
    return { allowed: true, timing: "showdown", reason: "showdown-focus-holder" };
  }

  // 343.2 / 316.5: ordinary Main Phase — handled by getPlayUnitActions.
  return { allowed: false, timing: "neutralOpen", reason: "ordinary-play-path" };
}

// ─── Enumeration ───────────────────────────────────────────

/**
 * Structural Ambush Reaction candidates for the current window.
 *
 * Cost is NOT decided here: `canPay` lets the caller apply the ordinary
 * `canAffordCost(player, unitPlayCostFor(state, card))` gate (the single
 * source of truth in actions.ts). Omitting it is only appropriate for
 * inspection/tests; a legal-action enumeration must pass it.
 *
 * 822.2 (redundant Ambush instances) is enforced by emitting at most one
 * candidate per (card, battlefield). 813.2 (inclusive timing) is enforced by
 * allowing the entry in a Showdown as well as a Closed State; the Neutral path
 * is intentionally excluded to avoid duplicating `getPlayUnitActions`.
 */
export function getAmbushReactionCandidates(
  state: GameState,
  playerId: PlayerId,
  canPay?: (card: CardInstance, battlefieldIndex: number) => boolean,
): AmbushReactionCandidate[] {
  if (!getAmbushReactionWindow(state, playerId).allowed) return [];

  const out: AmbushReactionCandidate[] = [];
  const seen = new Set<string>();
  for (const card of ordinaryPlayCards(state, playerId)) {
    if (!isAmbushUnit(card)) continue;
    for (let bfIndex = 0; bfIndex < state.battlefields.length; bfIndex++) {
      const permission = ambushBattlefieldPermission(state, playerId, card, bfIndex);
      if (permission !== "ambushFriendlyUnits" && permission !== "ambushEnemyUnits") continue;
      if (canPay && !canPay(card, bfIndex)) continue;
      const key = `${card.instanceId}#${bfIndex}`;
      if (seen.has(key)) continue; // 822.2
      seen.add(key);
      out.push({
        instanceId: card.instanceId,
        entityId: card.entityId,
        battlefieldIndex: bfIndex,
        fromChampionZone: card.zone === "championZone",
        permission,
      });
    }
  }
  return out;
}

/**
 * The candidates as ordinary `playCard` Actions (same shape as
 * `getPlayUnitActions`), for direct injection into the Closed/Showdown
 * branches of `getLegalActions`.
 */
export function getAmbushReactionActions(
  state: GameState,
  playerId: PlayerId,
  canPay?: (card: CardInstance, battlefieldIndex: number) => boolean,
): Action[] {
  return getAmbushReactionCandidates(state, playerId, canPay).map((candidate) => ({
    type: "playCard",
    player: playerId,
    instanceId: candidate.instanceId,
    battlefieldIndex: candidate.battlefieldIndex,
  }));
}

// ─── Validation ────────────────────────────────────────────

/**
 * Validate only the Ambush TIMING contract of a Unit play.
 *
 * The ordinary `validatePlayUnitAction` remains responsible for cost
 * affordability and the rest of the Play process; an integration must call
 * this helper when the ordinary Neutral-only gates would reject, then let the
 * existing cost/location checks run unchanged.
 *
 * Rejections produce no state change (pure).
 */
export function validateAmbushReactionTiming(
  state: GameState,
  action: { type: "playCard"; player: PlayerId; instanceId: string; battlefieldIndex?: number },
): ValidationResult {
  const window = getAmbushReactionWindow(state, action.player);
  if (window.timing === "neutralOpen") {
    return {
      valid: false,
      error:
        "Ambush Reaction entry is not used in a Neutral Open State — the ordinary play path enumerates Units there (rule 316.5)",
    };
  }
  if (!window.allowed) {
    return {
      valid: false,
      error: `Ambush Reaction is not available (${window.reason}; rules 338.1, 343.1, 347.1)`,
    };
  }

  if (action.battlefieldIndex === undefined) {
    return {
      valid: false,
      error:
        "An Ambush Unit played as a Reaction must be played to a battlefield where you control Units (rule 822.1.b; Base play is not Reaction-timed)",
    };
  }
  if (
    !Number.isInteger(action.battlefieldIndex)
    || action.battlefieldIndex < 0
    || action.battlefieldIndex >= state.battlefields.length
  ) {
    return { valid: false, error: `Invalid battlefield index ${String(action.battlefieldIndex)}` };
  }

  const card = findPlayableCard(state, action.player, action.instanceId);
  if (!card) {
    return { valid: false, error: `Card ${action.instanceId} is not a playable Unit in hand or the Champion Zone` };
  }
  if (!isAmbushUnit(card)) {
    return {
      valid: false,
      error: `Card ${card.entityId} does not have [Ambush]; it is not Reaction-timed in this window (rule 822.1.b)`,
    };
  }
  if (!ambushGrantsReaction(state, action.player, card, action.battlefieldIndex)) {
    return {
      valid: false,
      error:
        "Ambush grants [Reaction] only while being played to a battlefield where you control Units (rule 822.1.b), or to an enemy-occupied battlefield for an expanded-scope card (rule 822.1.d)",
    };
  }
  return { valid: true };
}

/**
 * 822.3: re-check the destination immediately before finalization.
 *
 * The location must STILL grant the Ambush permission. The card must still be
 * the one being finalized (it may have left its origin zone). This is separate
 * from timing: Priority/Focus may have changed while the item was Pending, but
 * that never restores an invalid Ambush location.
 */
export function revalidateAmbushTarget(
  state: GameState,
  playerId: PlayerId,
  card: CardInstance | undefined,
  bfIndex: number,
): ValidationResult {
  if (!card) {
    return { valid: false, error: "Ambush card left its origin zone before finalization (rule 822.3)" };
  }
  if (!isAmbushUnit(card)) {
    return { valid: false, error: `Card ${card.entityId} does not have [Ambush] (rule 822.1.b)` };
  }
  if (
    !Number.isInteger(bfIndex)
    || bfIndex < 0
    || bfIndex >= state.battlefields.length
  ) {
    return { valid: false, error: `Invalid battlefield index ${String(bfIndex)}` };
  }
  if (!ambushGrantsReaction(state, playerId, card, bfIndex)) {
    return {
      valid: false,
      error:
        "No Units controlled by the player remain at the chosen battlefield — the Ambush location is no longer valid (rule 822.3)",
    };
  }
  return { valid: true };
}

// ─── Post-play settlement ──────────────────────────────────

function newestChainItem(state: GameState): ChainItem | undefined {
  let newest: ChainItem | undefined;
  for (const item of state.chain) {
    if (newest === undefined) {
      newest = item;
      continue;
    }
    if ((item.finalizedOrder ?? -1) > (newest.finalizedOrder ?? -1)) newest = item;
  }
  return newest;
}

/**
 * Settle Priority/Focus after an Ambush Reaction Unit has been placed.
 *
 * Call ONCE from the Unit apply path (after the card is on the Board, before
 * the post-action Cleanup/trigger pass), and only for a play that used the
 * Reaction entry. The ordinary Neutral play must not call it: there is no
 * Chain/Showdown to settle there.
 *
 * 337.2 makes the Unit resolve immediately, so the play is already finished:
 *  - the new item resets both pass rounds (339.1, 347.2.a);
 *  - a Closed State hands Priority to the controller of the newest remaining
 *    Chain Item (337.4), keeping Focus (313.3);
 *  - a play that emptied the Chain during a Showdown passes Focus to the next
 *    player in turn order (340.2.a / 347.1.b). // RULE-DELETED-IN-1.5: 待语义复核
 *
 * No events, triggers, or card mutations happen here, so calling this helper
 * cannot produce a second "When you play me" trigger. It returns true when it
 * settled a Reaction window and false when the play was an ordinary one.
 */
export function settleAmbushReactionTiming(
  state: GameState,
  action: { type: string; battlefieldIndex?: number },
): boolean {
  // Base plays are never Reaction-timed through Ambush (822.1.b).
  if (action.type !== "playCard" || action.battlefieldIndex === undefined) return false;
  return settleReactionWindowTiming(state);
}

/**
 * Location-independent half of `settleAmbushReactionTiming`: the Priority/Focus
 * settlement after a Reaction-timed Unit play (also used by printed-Reaction
 * Units played to Base, 813.3.a). Returns false when no Reaction window is open.
 */
export function settleReactionWindowTiming(state: GameState): boolean {
  if (!isClosedState(state) && state.activeShowdown === null) return false;

  const closed = isClosedState(state);

  // 339.1 / 347.2.a: adding an item starts a fresh pass round. The Unit itself
  // resolves immediately (337.2), but the item still entered and left the
  // Chain during this play.
  state.chainPassSequence = [];

  if (state.activeShowdown !== null) {
    state.showdownPassSequence = [];
    if (!closed) {
      // 340.2.a / 347.1.b: the chain started by this card is already empty // RULE-DELETED-IN-1.5: 待语义复核
      // (337.2), so Focus passes to the next player in turn order.
      const next = nextInTurnOrder(state.focusHolderId ?? state.turnPlayerId);
      state.focusHolderId = next;
      state.priorityHolderId = next; // 313.2
      return true;
    }
    // 337.4: Priority to the controller of the next (newest) Chain Item.
    // 313.3: Focus is retained through the Closed State.
    const newest = newestChainItem(state);
    if (newest) state.priorityHolderId = newest.controllerId;
    return true;
  }

  // Closed State outside a Showdown: 337.4, no Focus exists (313.5).
  const newest = newestChainItem(state);
  if (newest) state.priorityHolderId = newest.controllerId;
  return true;
}
