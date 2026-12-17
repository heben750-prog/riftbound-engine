/**
 * IVERN-REPLACE-1 — Replace / Swap Back primitive for a Battlefield slot.
 *
 * Rules: 439.1 (Replacing = creating a token in place of a card/token while
 * inheriting its effects/statuses), 439.1.a (the token is the same Game Object
 * for reference purposes), 439.3.b.1 (the replacing object is always a Token),
 * 439.5 / 439.5.a (the replaced object is Replaced, not Banished), 439.6 (a
 * replaced token stops existing), 439.7 / 439.7.b / 439.7.b.1 / 439.7.c (Swap
 * Back restores an eligible replaced card in the same space, inheriting current
 * effects and statuses).
 *
 *   A Battlefield card carries NO per-card mutable state. Every mutable
 *   attribute of a Battlefield (controllerId, units, facedownCards, deployGears,
 *   contested, attackerId, defenderId) lives on the SLOT (`BattlefieldState`),
 *   and every trigger/performance ledger keys on the slot's pseudo instance id
 *   (`battlefieldSourceInstanceId(index)`). So swapping the slot's
 *   `cardEntityId` is a complete, lossless representation of "which card this
 *   slot holds", and the replaced history can be a plain `string[]` of entity
 *   ids (`BattlefieldState.replacedFrom`).
 *
 * Deliberate scope limits (this file is a primitive only):
 *   - The Replaced card is NOT placed in any player's `banishment` array. The
 *     Battlefield is not a CardInstance, and putting it there would pollute the
 *     banish consumers (Jhin's `banishedByInstanceId` ledger counts Spells only).
 *     The history lives on the slot, so "Replaced" is never confused with
 *     "Banished" (439.5.a).
 *   - Replace is gated to the priority holder as a stand-in for "instructed by
 *     an effect" (439.2.a). No card emits these actions yet (Brush / Ivern are
 *     the next batch), so no legal-action enumeration changes.
 *   - IVERN-PRUNE: `replacedFrom` holds ONLY entities that still exist (439.6).
 *     A replaced token stops existing, so it is never written to the history
 *     (write-time prune) and any token entry found there is dropped when read
 *     (read-time prune). Both go through `liveReplacedHistory`, the single
 *     entrance. The original Battlefield card is therefore always retrievable.
 *
 * Imports are leaf-only (types + token-identity) so actions.ts can depend on
 * this module without creating a cycle.
 */
import type {
  GameState,
  PlayerId,
  ReplaceBattlefieldAction,
  SwapBackBattlefieldAction,
} from "./types.js";
import { isTokenEntityId } from "./token-identity.js";
import { emitRuleEvent } from "./rule-events.js";

/** Battlefield token bodies are the non-unit token entities named "<Name>::Battlefield" (187.8, 187.9). */
const BATTLEFIELD_TOKEN_SUFFIX = "::Battlefield";

/** True when the entity id names a Battlefield token body (185.1 + 187.8/187.9). */
export function isBattlefieldTokenEntityId(entityId: string): boolean {
  return isTokenEntityId(entityId) && entityId.endsWith(BATTLEFIELD_TOKEN_SUFFIX);
}

/**
 * IVERN-PRUNE single entrance (439.6): the replaced history restricted to
 * entities that still exist. A Battlefield token that was replaced (or swapped
 * back over) stops existing, so it can never be a Swap Back target. Only real
 * Battlefield cards survive; order (oldest first) is preserved. Pure: returns a
 * new array and never mutates the slot.
 */
export function liveReplacedHistory(bf: { replacedFrom?: readonly string[] }): string[] {
  return (bf.replacedFrom ?? []).filter((entityId) => !isTokenEntityId(entityId));
}

/** Write a pruned history back; the key is removed when empty so an unused slot serialises as before. */
function storeReplacedHistory(bf: { replacedFrom?: string[] }, live: string[]): void {
  if (live.length > 0) {
    bf.replacedFrom = live;
  } else {
    delete bf.replacedFrom;
  }
}

/**
 * Shared gate for both actions. Returns a rejection reason, or undefined when
 * the slot exists, the actor holds priority, and no competing choice is open.
 */
function battlefieldReplaceGate(state: GameState, player: PlayerId, index: number): string | undefined {
  if (state.battlefields[index] === undefined) {
    return `No Battlefield at index ${String(index)}`;
  }
  if (player !== state.priorityHolderId) {
    return `Player ${String(player)} does not hold priority — Replace / Swap Back is a priority action (439.2.a)`;
  }
  if (
    state.pendingReplacementChoice !== undefined ||
    state.pendingInstructionCost !== undefined ||
    state.pendingGearCopy !== undefined
  ) {
    return "Another choice is pending — only that choice's answer is legal while it is open";
  }
  return undefined;
}

/** 439.3 — "Replace [X] with [Y]": Y must be a Battlefield token (439.3.b.1). */
export function validateBattlefieldReplace(state: GameState, action: ReplaceBattlefieldAction): string | undefined {
  const gateError = battlefieldReplaceGate(state, action.player, action.battlefieldIndex);
  if (gateError !== undefined) return gateError;
  if (!isBattlefieldTokenEntityId(action.tokenEntityId)) {
    return `"${action.tokenEntityId}" is not a Battlefield token — Replace creates a Battlefield token (439.3.b.1)`;
  }
  return undefined;
}

/**
 * 439.7 — Swap Back: the slot's current card must be a Replace-created token,
 * there must be something that still exists to return to (439.7.c), and
 * `historyIndex` indexes the LIVE history (`liveReplacedHistory`). A token that
 * was replaced stopped existing (439.6) and is not in that list, so it can never
 * be selected: its former position is simply out of range (439.7.b.1).
 */
export function validateBattlefieldSwapBack(state: GameState, action: SwapBackBattlefieldAction): string | undefined {
  const gateError = battlefieldReplaceGate(state, action.player, action.battlefieldIndex);
  if (gateError !== undefined) return gateError;
  const bf = state.battlefields[action.battlefieldIndex]!;
  const history = liveReplacedHistory(bf);
  if (history.length === 0) {
    return `Nothing in Banishment to swap back to at Battlefield ${String(action.battlefieldIndex)} (439.7.c)`;
  }
  if (!isTokenEntityId(bf.cardEntityId)) {
    return `Battlefield ${String(action.battlefieldIndex)} holds "${bf.cardEntityId}", which was not created by Replace — only a Replace token can be swapped back (439.7)`;
  }
  if (!Number.isInteger(action.historyIndex) || action.historyIndex < 0 || action.historyIndex >= history.length) {
    return `historyIndex ${String(action.historyIndex)} is outside the replaced history (length ${String(history.length)}) — a replaced token has stopped existing and is not in it (439.6, 439.7.b.1)`;
  }
  return undefined;
}

/**
 * Apply a validated Replace. If the current card is a real Battlefield card it
 * is appended to `replacedFrom` (oldest first). If it is a token it stops
 * existing (439.6) and is NOT recorded. The slot now holds the new token.
 * Slot-level state (controller, units, contested, showdown roles) is not
 * touched, so the Battlefield's control is never lost (439.1.a).
 */
export function applyBattlefieldReplace(
  state: GameState,
  action: ReplaceBattlefieldAction,
): { replacedEntityId: string; tokenEntityId: string } {
  const bf = state.battlefields[action.battlefieldIndex]!;
  const replacedEntityId = bf.cardEntityId;
  // Pruning the existing history too heals any stray token entry on write.
  const live = liveReplacedHistory(bf);
  if (!isTokenEntityId(replacedEntityId)) live.push(replacedEntityId);
  storeReplacedHistory(bf, live);
  bf.cardEntityId = action.tokenEntityId;
  if (isTokenEntityId(replacedEntityId)) emitRuleEvent(state, () => ({ type: "BattlefieldTokenLeft", entityId: replacedEntityId, battlefieldIndex: bf.index }));
  emitRuleEvent(state, () => ({ type: "TokenReplaced", entityId: bf.cardEntityId, battlefieldIndex: bf.index }));
  return { replacedEntityId, tokenEntityId: action.tokenEntityId };
}

/**
 * Apply a validated Swap Back to live history entry `historyIndex` (439.7.b.1).
 * The current token stops existing; the chosen card returns to the same slot.
 * The remaining history is the live entries below the chosen one; the field is
 * deleted when that is empty so an unused slot serialises exactly as before.
 */
export function applyBattlefieldSwapBack(
  state: GameState,
  action: SwapBackBattlefieldAction,
): { restoredEntityId: string; stoppedEntityIds: string[] } {
  const bf = state.battlefields[action.battlefieldIndex]!;
  const history = liveReplacedHistory(bf);
  const restoredEntityId = history[action.historyIndex]!;
  const stoppedEntityIds = [...history.slice(action.historyIndex + 1), bf.cardEntityId];
  emitRuleEvent(state, () => ({ type: "BattlefieldTokenLeft", entityId: bf.cardEntityId, battlefieldIndex: bf.index }));
  bf.cardEntityId = restoredEntityId;
  storeReplacedHistory(bf, history.slice(0, action.historyIndex));
  return { restoredEntityId, stoppedEntityIds };
}
