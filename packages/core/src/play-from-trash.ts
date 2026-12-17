/**
 * Playing a Unit card from the Trash via the [Legion] trash-play clause.
 *
 * Rule basis: unl-025-219 — "You may play me from your trash for [3][Fury]."
 * The "[Legion]" keyword makes this ability CONDITIONAL on legionConditionMet
 * (rule 135.2.e.7.a): "you've played another card this turn."
 *
 *  - Distinct action `playFromTrash{instanceId, bindingId}` — NOT a subset of
 *    `playCard` (hand-only) and NOT a subset of `flow` (829.1.a — Spells only).
 *  - `trashPlayCost` on CardDefinition is the ALTERNATE cost; the card's base
 *    `cost` is unchanged and governs hand plays.
 *  - Unit is not put on the Chain (same as applyPlayUnit); it enters the board
 *    directly.
 *  - `payEnergy` / `payPower` and the payment snapshot/restore from rollback.ts
 *    are reused unchanged.
 *  - Timing: own-turn Main Phase, Neutral Open State only (chain must be empty).
 *    A trash-played Unit is never Reaction-timed in this slice.
 *  - `legionConditionMet` is evaluated against `currentInstanceId` so the card
 *    itself is excluded from the "another card" count (rule 135.2.e.7.a).
 *  - Enumeration: appended AFTER hand plays; no RNG call, no state change —
 *    determinism is unaffected for games without this card in their trash.
 *  - `unitPlayed` / `markCardPlayed` / `pushCardPlayedEvents` are reused so
 *    triggered abilities ("When you play me") and the Legion ledger work
 *    identically to a hand play.
 *  - Cost reductions (costReductionFor, levelCostReductionFor, etc.) are NOT
 *    applied to the trash-play alternate cost — `trashPlayCost` is the FULL
 *    printed cost that replaces the base cost only and does not interact with
 *    on-board reducers in this slice (UnsupportedRule guard kept in apply).
 */
import type { CardInstance, GameState, PlayerId, PlayPaymentReceipt, ValidationResult } from "./types.js";
import { stampBoardEntry } from "./board-entry.js";
import { UnsupportedRule, applyContestedOnArrival, clearMarkedDamage } from "./effects.js";
import { unitPlayEntryField } from "./battlefield-slot.js";
import { permitsPlayDestination } from "./turn-ledger.js";
import { assertPlayAllowed, cardPlayLockRejection } from "./play-lock.js";
import { executionBindingFor } from "./compiled-execution.js";
import { getCardDefinition } from "./carddefs.js";
import { legionConditionMet } from "./legion.js";
import { getAvailablePower, payEnergy, payPlaySurcharge, payPower } from "./resources.js";
import { entersReadyConditionMet } from "./battlefield-control.js";
import { entryReadyReplacement } from "./entry-ready.js";
import { battlefieldCostReductionFor, markBattlefieldCostReduction } from "./cost-modification.js";
import { restorePayment, snapshotPayment } from "./rollback.js";
// Circular import (actions.ts <-> here) is safe: only called at runtime.
import { canAffordTrashPlayCost, canPlayUnitToBattlefield, trashPlayCostFor } from "./actions.js";
import { electedOptionalCost } from "./next-card-discount.js";
import { grantedAccelerateCostFor } from "./played-from-zone-grant.js";

const PREFIX = "PlayFromTrash";

/**
 * Why a trash card cannot be played from the Trash in this slice.
 *
 * - `not-in-trash`:     the card is not in the player's trash.
 * - `not-unit`:         only Units are playable from trash via this path.
 * - `no-trash-cost`:    the CardDefinition has no `trashPlayCost`.
 * - `legion-not-met`:   the Legion condition (another card played this turn) is
 *                        not satisfied (rule 135.2.e.7.a / 727.1.b).
 * - `cannot-afford`:    insufficient Energy or Power for the trash-play cost.
 * - `binding`:          the play is not pinned to the card's execution binding.
 */
export type PlayFromTrashRejection =
  | "not-in-trash"
  | "not-unit"
  | "no-trash-cost"
  | "legion-not-met"
  | "cannot-afford"
  | "binding"
  | "timing"
  | "battlefield"
  | "extra-cost"
  | "no-accelerate";

export interface PlayFromTrashSupport {
  supported: boolean;
  reason?: PlayFromTrashRejection;
  error?: string;
  card?: CardInstance;
}

/**
 * Locate a trash card and determine whether this slice may play it.
 *
 * Single source of truth shared by enumeration, `validateAction` and apply,
 * so an offered action can never be rejected later and a rejected one leaves
 * no residue. Does NOT check timing (own-turn/main-phase) — that is done
 * separately in validate so the error message is accurate.
 */
export function playFromTrashTimingError(state: GameState, playerId: PlayerId): string | undefined {
  if (state.phase !== "main") {
    return `Cannot play from trash in "${state.phase}" phase — only Main Phase is legal (rule 135.2.e.7.a)`;
  }
  if (state.turnPlayerId !== playerId) {
    return "Playing from trash is only legal on your own turn (rule 135.2.e.7.a)";
  }
  // 343.1.a: no Unit plays during a Showdown, even with an empty Chain.
  if (state.activeShowdown !== null && state.activeShowdown !== undefined) {
    return "Cannot play from trash during a Showdown (rule 343.1.a)";
  }
  if (state.chain && state.chain.length > 0) {
    return "Cannot play from trash while the Chain is not empty (rule 331.1 — Closed State)";
  }
  return undefined;
}

export function playFromTrashSupport(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
  destination?: number | "base",
  payAccelerate = false,
  keywordEnergyCredits?: number,
): PlayFromTrashSupport {
  const timing = playFromTrashTimingError(state, playerId);
  if (timing !== undefined) return { supported: false, reason: "timing", error: timing };
  const player = state.players[playerId];
  const card = player.trash.find((c) => c.instanceId === instanceId);
  if (!card) return { supported: false, reason: "not-in-trash" };
  if (card.cardType !== "Unit") return { supported: false, reason: "not-unit", card };

  const def = getCardDefinition(card.entityId);
  if (!def || def.trashPlayCost === undefined) {
    return { supported: false, reason: "no-trash-cost", card };
  }
  // Printed additional costs / play-time choices are not modelled on this
  // path: reject explicitly rather than silently ignore them.
  if (def.cost.additionalCost !== undefined || def.cost.discardCost !== undefined || def.playTimeChoices !== undefined) {
    return {
      supported: false,
      reason: "extra-cost",
      card,
      error: `Card ${instanceId} prints an additional cost / play-time choice that the play-from-trash path does not support`,
    };
  }

  // 355.2: the destination Battlefield must exist (explicit rejection, no clamp).
  const battlefieldIndex = destination === "base" ? undefined : destination;
  if (destination !== "base" && (
    battlefieldIndex === undefined || !Number.isInteger(battlefieldIndex)
    || battlefieldIndex < 0
    || battlefieldIndex >= state.battlefields.length
  )) {
    return {
      supported: false,
      reason: "battlefield",
      card,
      error: `invalid battlefieldIndex ${String(battlefieldIndex)} for card ${instanceId}`,
    };
  }

  if (!(battlefieldIndex === undefined ? permitsPlayDestination(state, playerId, card) :
    canPlayUnitToBattlefield(state, playerId, card, battlefieldIndex))) {
    return { supported: false, reason: "battlefield", card, error: "Illegal unit play destination" };
  }

  // 135.2.e.7.a / 727.1.b: Legion condition — another card must have been
  // played this turn (the card itself is excluded by instanceId).
  if (!legionConditionMet(state, playerId, instanceId)) {
    return { supported: false, reason: "legion-not-met", card };
  }

  // Affordability against the SAME cost apply pays (Battlefield reduction incl.).
  // PLAYED-FROM-ZONE: the granted Accelerate is an optional additional cost, priced only when asked for.
  const cost = trashPlayCostFor(state, card, def.trashPlayCost, battlefieldIndex);
  const accelerate = payAccelerate ? electedOptionalCost(state, playerId, grantedAccelerateCostFor(state, card, "trash", playerId), keywordEnergyCredits) : undefined;
  if ((payAccelerate || keywordEnergyCredits !== undefined) && accelerate === undefined) {
    return {
      supported: false,
      reason: "no-accelerate",
      card,
      error: `Card ${instanceId} has no granted [Accelerate] for a trash play; payAccelerate is not a legal choice`,
    };
  }
  if (!canAffordTrashPlayCost(player, cost, accelerate)) {
    return { supported: false, reason: "cannot-afford", card };
  }

  return { supported: true, card };
}

/** True iff this card may be played from Trash by `playerId` onto `battlefieldIndex`. */
export function isPlayableFromTrash(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
  battlefieldIndex?: number | "base",
): boolean {
  return playFromTrashSupport(state, playerId, instanceId, battlefieldIndex).supported;
}

/**
 * The single legality gate for `Action.playFromTrash`.
 *
 * Validates timing, support, and binding. Energy/Power affordability is
 * already checked inside `playFromTrashSupport` so validation and apply
 * always agree.
 */
export function validatePlayFromTrash(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
  bindingId: string,
  battlefieldIndex?: number | "base",
  payAccelerate = false,
  keywordEnergyCredits?: number,
): ValidationResult {
  if (state.isGameOver) return { valid: false, error: "Game is already over" };

  // Brynhir Thundersong (350.1, 383.4.a.1, 317.2.c): the shared play-lock judgement lives at this public entry.
  const lockError = cardPlayLockRejection(state, playerId, { instanceId });
  if (lockError !== undefined) return { valid: false, error: lockError };

  const timing = playFromTrashTimingError(state, playerId);
  if (timing !== undefined) return { valid: false, error: timing };

  const player = state.players[playerId];
  if (!player) return { valid: false, error: `Player ${playerId} does not exist` };

  // Pending-task guard: the same conditions `applyPlayUnit` checks.
  if (
    state.pendingInstructionCost !== undefined
    || state.pendingWeaponmaster !== undefined
    || state.pendingGearCopy !== undefined
  ) {
    return {
      valid: false,
      error: "An outstanding task must be answered before playing from trash (332, 355.10.c.1)",
    };
  }

  const support = playFromTrashSupport(state, playerId, instanceId, battlefieldIndex, payAccelerate, keywordEnergyCredits);
  if (!support.supported) {
    switch (support.reason) {
      case "timing":
      case "battlefield":
      case "extra-cost":
        return { valid: false, error: support.error ?? `Card ${instanceId} cannot be played from trash` };
      case "no-accelerate":
        return { valid: false, error: support.error ?? `Card ${instanceId} has no granted [Accelerate] for a trash play` };

      case "not-in-trash":
        return { valid: false, error: `Card ${instanceId} is not in player ${playerId}'s trash` };
      case "not-unit":
        return {
          valid: false,
          error: `Card ${instanceId} is a ${support.card?.cardType ?? "non-Unit"} — only Units may be played from trash via this path`,
        };
      case "no-trash-cost":
        return {
          valid: false,
          error: `Card ${instanceId} (${support.card?.entityId ?? "unknown"}) has no trashPlayCost — it cannot be played from trash`,
        };
      case "legion-not-met":
        return {
          valid: false,
          error: `Card ${instanceId} requires [Legion] (another card played this turn) to be played from trash (rule 135.2.e.7.a / 727.1.b)`,
        };
      case "cannot-afford":
        return {
          valid: false,
          error: `Cannot afford the trash-play cost for card ${instanceId} — insufficient Energy or Power`,
        };
      default:
        return { valid: false, error: `Card ${instanceId} cannot be played from trash` };
    }
  }

  // Binding contract: the play carries the per-card execution binding.
  if (typeof bindingId !== "string" || bindingId.length === 0) {
    return {
      valid: false,
      error: `Playing card ${instanceId} from trash requires its execution bindingId`,
    };
  }
  let expected: string;
  try {
    expected = executionBindingFor(state, support.card!.entityId).bindingId;
  } catch (error) {
    return {
      valid: false,
      error: `Card ${instanceId} has no execution binding in this configuration: ${(error as Error).message}`,
    };
  }
  if (bindingId !== expected) {
    return {
      valid: false,
      error: `Execution binding mismatch for card ${instanceId}: the play is pinned to a different implementation`,
    };
  }

  return { valid: true };
}

/**
 * Apply a validated `playFromTrash` action to an already-cloned state.
 *
 * The card moves from Trash → Battlefield (same mechanics as applyPlayUnit for
 * the placement step, without the hand search). Resources are paid before the
 * card moves (356/357 ordering). The caller is responsible for firing
 * `unitPlayed`, `markCardPlayed` and `pushCardPlayedEvents` (mirrors the
 * `applyPlayUnit` contract). Returns the placed CardInstance for the caller.
 */
export function applyPlayFromTrash(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
  bindingId: string,
  destination: number | "base",
  payAccelerate = false,
  keywordEnergyCredits?: number,
  receipt?: PlayPaymentReceipt,
): CardInstance {
  assertPlayAllowed(state, playerId, { instanceId });
  const check = validatePlayFromTrash(state, playerId, instanceId, bindingId, destination, payAccelerate, keywordEnergyCredits);
  if (!check.valid) {
    throw new UnsupportedRule(PREFIX, `card ${instanceId} cannot be played from trash: ${check.error}`);
  }

  const player = state.players[playerId];
  const card = player.trash.find((c) => c.instanceId === instanceId)!;
  const def = getCardDefinition(card.entityId)!;
  const battlefieldIndex = destination === "base" ? undefined : destination;
  const reduction = battlefieldCostReductionFor(state, playerId, "Unit", battlefieldIndex);
  const cost = trashPlayCostFor(state, card, def.trashPlayCost!, battlefieldIndex);
  const accelerate = payAccelerate ? electedOptionalCost(state, playerId, grantedAccelerateCostFor(state, card, "trash", playerId), keywordEnergyCredits) : undefined;

  // 356/357: pay BEFORE the card leaves the Trash. Energy + Power are one
  // atomic payment: a Power failure rolls the Energy back (358.5).
  const snapshot = snapshotPayment(player);
  const energyDue = cost.energy + (accelerate?.energy ?? 0);
  if (energyDue > 0 && !payEnergy(player, energyDue, receipt)) {
    restorePayment(player, snapshot);
    throw new UnsupportedRule(
      PREFIX,
      `payEnergy failed for ${def.name} (need ${energyDue} Energy) — validation/apply divergence`,
    );
  }
  if (cost.powerAmount > 0 && !payPower(player, cost.powerDomains ?? cost.powerDomain, cost.powerAmount, receipt)) {
    restorePayment(player, snapshot);
    throw new UnsupportedRule(
      PREFIX,
      `payPower failed for ${def.name} (need ${cost.powerAmount} ${cost.powerDomain} Power) — validation/apply divergence`,
    );
  }
  if (accelerate !== undefined && !payPower(player, accelerate.powerDomains ?? accelerate.powerDomain, accelerate.powerAmount, receipt)) {
    restorePayment(player, snapshot);
    throw new UnsupportedRule(
      PREFIX,
      `payPower failed for ${def.name} [Accelerate] (need ${accelerate.powerAmount} ${accelerate.powerDomain} Power) — validation/apply divergence`,
    );
  }
  payPlaySurcharge(player, cost, receipt);
  // Payment succeeded: consume the once-per-turn Battlefield window.
  if (reduction > 0 && battlefieldIndex !== undefined) markBattlefieldCostReduction(state, playerId, battlefieldIndex);

  // Remove from Trash.
  const trashIdx = player.trash.indexOf(card);
  if (trashIdx < 0) {
    throw new UnsupportedRule(PREFIX, `card ${instanceId} vanished from trash during apply`);
  }
  player.trash.splice(trashIdx, 1);

  // Reset card state for board entry (mirrors the hand-play path in
  // applyPlayUnit, rule 124.1: returning to a Non-Board zone resets state).
  const field = unitPlayEntryField(state, def, playerId, battlefieldIndex);
  card.zone = field ? "battlefield" : "base";
  if (field) card.battlefieldIndex = field.index;
  else delete card.battlefieldIndex;
  stampBoardEntry(state, card);
  card.controllerId = playerId;
  card.hidden = false;
  clearMarkedDamage(card);
  card.modifiers = [];
  card.buffs = 0;

  // 143.4: default exhausted; a printed "enters ready" is an entry state.
  // 369.3: the replacement entry states are read in entry-ready.ts (a play from trash).
  const entersReady =
    def.entersReady === true
    || (def.entersReadyIf !== undefined
      && entersReadyConditionMet(state, playerId, def.entersReadyIf, card.entityId, card.zone))
    // PLAYED-FROM-ZONE (805.6): a paid Accelerate is a delayed replacement — the unit enters ready.
    || accelerate !== undefined
    || entryReadyReplacement(state, {
      unit: card,
      controllerAtEntry: playerId,
      viaPlay: true,
      playingPlayer: playerId,
      destination: card.zone,
      destinationControllerAtEntry: field?.controllerId,
    });
  card.exhausted = !entersReady;

  if (field) {
    field.units.push(card);
    applyContestedOnArrival(state, field.index, playerId);
  } else player.base.push(card);
  player.actionsThisTurn++;

  return card;
}
