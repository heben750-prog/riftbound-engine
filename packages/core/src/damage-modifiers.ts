/**
 * Lotus L1 — turn-scoped damage modifier ledger (structure only, behaviour-neutral).
 *
 * This module records "damage modifiers" so later Lotus layers (L2–L4) have a
 * single place to read and expire them. In L1:
 *  - NOTHING is registered (no card calls `addDamageModifier` yet);
 *  - NOTHING reads the ledger for damage (`dealDamage` / combat / tank are untouched);
 *  - therefore no damage value, Rule Event, or Golden/replay artifact changes.
 *
 * Storage: `GameState.damageModifiers` (optional). Every helper that removes
 * entries deletes the key when the array empties, so an untouched game carries no
 * field and its semantic hash is unchanged. `GameState.damageModifierSeq` is the
 * monotonic `createdAt` counter; it is only written by `addDamageModifier`.
 *
 * Lifetime rules (L1 records them; they are not yet executed against damage):
 *  - 317.2.c  "this turn" effects expire in the Ending Phase Expiration Step:
 *             `clearDamageModifiersForTurn` runs from turn.ts there.
 *  - Target leaves the Battlefield: its entries are discarded
 *             (`dropDamageModifiersForCard`; wiring to the departure paths is L2+).
 *  - Source leaves: entries are KEPT (delayed-ability semantics, 359.3.f.3.a);
 *             L1 only records `sourceEntityId`, it does not act on it.
 */
import type { DamageModifier, GameState } from "./types.js";

/**
 * Record a damage modifier for the CURRENT turn.
 * Pure bookkeeping: no damage is computed here.
 */
export function addDamageModifier(
  state: GameState,
  input: { targetInstanceId: string; kind: "double"; sourceEntityId: string },
): DamageModifier {
  const createdAt = (state.damageModifierSeq ?? 0) + 1;
  state.damageModifierSeq = createdAt;
  const modifier: DamageModifier = {
    id: `dmg-mod-${createdAt}`,
    targetInstanceId: input.targetInstanceId,
    kind: input.kind,
    createdTurn: state.turnCount,
    sourceEntityId: input.sourceEntityId,
    createdAt,
  };
  (state.damageModifiers ??= []).push(modifier);
  return modifier;
}

/** Delete the `damageModifiers` key when no entry remains (hash-neutral when empty). */
function pruneEmpty(state: GameState): void {
  if (state.damageModifiers !== undefined && state.damageModifiers.length === 0) {
    delete state.damageModifiers;
  }
}

/**
 * 317.2.c — drop every modifier created on or before the turn now ending.
 * Entries of later turns (none are reachable in normal flow) are kept.
 */
export function clearDamageModifiersForTurn(state: GameState): DamageModifier[] {
  const list = state.damageModifiers;
  if (list === undefined) return [];
  const expired = list.filter((m) => m.createdTurn <= state.turnCount);
  if (expired.length === 0) return [];
  state.damageModifiers = list.filter((m) => m.createdTurn > state.turnCount);
  pruneEmpty(state);
  return expired;
}

/**
 * Discard every modifier whose TARGET is `targetInstanceId` (the target left the
 * Battlefield). Source-leave is deliberately not handled here (see module header).
 */
export function dropDamageModifiersForCard(state: GameState, targetInstanceId: string): DamageModifier[] {
  const list = state.damageModifiers;
  if (list === undefined) return [];
  const dropped = list.filter((m) => m.targetInstanceId === targetInstanceId);
  if (dropped.length === 0) return [];
  state.damageModifiers = list.filter((m) => m.targetInstanceId !== targetInstanceId);
  pruneEmpty(state);
  return dropped;
}

/** Read-only view: the modifiers currently recorded against `targetInstanceId`, in creation order. */
export function damageModifiersForTarget(state: GameState, targetInstanceId: string): readonly DamageModifier[] {
  return (state.damageModifiers ?? []).filter((m) => m.targetInstanceId === targetInstanceId);
}
