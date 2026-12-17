/**
 * Printed-[Reaction] Unit timing (Core Rules 2026-07-16, rule 813).
 *
 * `ambush.ts` owns the Ambush flavour of "a Unit that may be played as a
 * Reaction" (822.1.b). This module covers the other source: a Unit that PRINTS
 * [Reaction] itself (e.g. Rengar - Pouncing). It is a pure judgement layer —
 * cost payment, placement and settlement stay in `actions.ts` / `ambush.ts`.
 *
 * - 813.1.b: Reaction grants the card all abilities and permissions of Action.
 * - 813.1.c.1: on cards, "This can be played during Closed States on any
 *   player's turn." 338.1.a.1 forbids cards in a Closed State by default;
 *   338.1.a.2 permits the ones with Reaction (or that will have it when played
 *   under the appropriate circumstances — 813.4, not implemented here), and
 *   338.1.a.3 keeps any other exception a card's own text creates.
 * - 813.2: not restricted to Closed States or Showdowns; inclusive of all other
 *   timings. Hence both a Closed State (Priority holder, 338.1) and a Showdown
 *   (Focus holder, 343.1 / 347.1) are legal windows.
 * - 813.3.a: playing a Unit with Reaction keeps the inherent restriction of
 *   playing Units: its controller's Base or a battlefield they control (355.2.a).
 * - 143.4 / 337.2 / 337.4 / 340.2.a: enter exhausted; finalized Unit resolves
 *   immediately; Priority/Focus settle afterwards (via `settleReactionWindowTiming`).
 *
 * A Unit printing both [Ambush] and [Reaction] may be produced by both
 * `getAmbushReactionActions` and this module; `actions.ts` dedups identical
 * Actions. The window truth source is `ambush.ts::getAmbushReactionWindow`.
 *
 * SCOPE / MECHANISM STATUS
 * - This module implements the printed-[Reaction] PLAY TIMING of a Unit only.
 * - Mechanism `reaction` stays PARTIAL: Gear Reaction (Quick-Draw) and Activated
 *   Ability Reaction (813.1.c.2), and conditional Reaction (813.4), are NOT
 *   covered here.
 * - 338.1.a.1 forbids playing cards in a Closed State by default; 338.1.a.2
 *   permits a card with Reaction — or one that will have Reaction when played
 *   under the appropriate circumstances (813.4).
 */

import { findPlayableCard, ordinaryPlayCards } from "./ordinary-play-source.js";
import { permitsPlayDestination } from "./turn-ledger.js";
import type {
  Action,
  CardInstance,
  GameState,
  PlayerId,
  ValidationResult,
} from "./types.js";
import {
  getAmbushReactionWindow,
  settleReactionWindowTiming,
} from "./ambush.js";

/** 813.1: the Unit prints the [Reaction] keyword (same source as isAmbushUnit). */
export function isReactionUnit(card: CardInstance): boolean {
  return card.cardType === "Unit"
    && (card.keywords ?? []).some((keyword) => /^reaction$/i.test(keyword.trim()));
}

/**
 * 355.2.a / 813.3.a: destination legality is NOT implemented here. `actions.ts`
 * injects its `canPlayUnitToBattlefield` as this predicate so there is a single
 * location-legality implementation. `bfIndex` is always in range when called.
 */
export type ReactionUnitLocationPredicate = (card: CardInstance, bfIndex: number) => boolean;

/**
 * `playCard` Actions for printed-Reaction Units in a Closed State / Showdown.
 * Returns [] outside the Reaction window. 813.3.a: Base (no index) plus every
 * battlefield the player controls.
 */
export function getReactionUnitActions(
  state: GameState,
  playerId: PlayerId,
  canEnter: ReactionUnitLocationPredicate,
  canPay?: (card: CardInstance) => boolean,
): Action[] {
  const window = getAmbushReactionWindow(state, playerId);
  if (!window.allowed || (window.timing !== "closed" && window.timing !== "showdown")) return [];
  const player = state.players[playerId];
  if (!player) return [];

  const out: Action[] = [];
  for (const card of ordinaryPlayCards(state, playerId)) {
    if (!isReactionUnit(card)) continue;
    if (canPay !== undefined && !canPay(card)) continue;
    if (permitsPlayDestination(state, playerId, card)) out.push({ type: "playCard", player: playerId, instanceId: card.instanceId });
    for (let bfIndex = 0; bfIndex < state.battlefields.length; bfIndex++) {
      if (canEnter(card, bfIndex)) {
        out.push({ type: "playCard", player: playerId, instanceId: card.instanceId, battlefieldIndex: bfIndex });
      }
    }
  }
  return out;
}

/** Pure timing + location check for a printed-Reaction Unit play (no cost check). */
export function validateReactionUnitTiming(
  state: GameState,
  action: { type: "playCard"; player: PlayerId; instanceId: string; battlefieldIndex?: number },
  canEnter: ReactionUnitLocationPredicate,
): ValidationResult {
  const window = getAmbushReactionWindow(state, action.player);
  if (window.timing === "neutralOpen") {
    return { valid: false, error: "Reaction Unit entry is not used in a Neutral Open State — the ordinary play path applies (rule 316.5)" };
  }
  if (!window.allowed) {
    return { valid: false, error: `Reaction Unit play is not available (${window.reason}; rules 338.1, 343.1, 347.1)` };
  }
  const card = findPlayableCard(state, action.player, action.instanceId);
  if (!card) {
    return { valid: false, error: `Card ${action.instanceId} is not a playable Unit in hand or the Champion Zone` };
  }
  if (card.cardType !== "Unit") {
    return { valid: false, error: `Card ${card.entityId} is not a Unit` };
  }
  if (!isReactionUnit(card)) {
    return { valid: false, error: `Card ${card.entityId} does not have [Reaction]; only Reaction may be played in this window (rules 338.1.a.2, 813.1.c.1)` };
  }
  if (action.battlefieldIndex === undefined) return { valid: true }; // Base, 813.3.a
  if (
    !Number.isInteger(action.battlefieldIndex)
    || action.battlefieldIndex < 0
    || action.battlefieldIndex >= state.battlefields.length
    || !canEnter(card, action.battlefieldIndex)
  ) {
    return {
      valid: false,
      error: "A Reaction Unit can only be played to its controller's Base or a battlefield they control (rules 813.3.a, 355.2.a)",
    };
  }
  return { valid: true };
}

/**
 * Settle Priority/Focus for a Reaction Unit played to BASE. `settleAmbushReactionTiming`
 * returns early for a Base play because Ambush never plays to Base (822.1.b); a
 * printed-Reaction Unit does (813.3.a), and the same 337.2 / 337.4 / 339.1 /
 * 340.2.a / 347.2.a settlement applies to it via `settleReactionWindowTiming`.
 * Returns false (and does nothing) for any other action.
 */
export function settleReactionUnitBasePlay(
  state: GameState,
  action: { type: string; battlefieldIndex?: number },
): boolean {
  if (action.type !== "playCard" || action.battlefieldIndex !== undefined) return false;
  return settleReactionWindowTiming(state);
}
