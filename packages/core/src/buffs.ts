/**
 * Buff-resource Primitive (Core Rules / Mechanism Contract - Round 19 Stream C).
 *
 * `[Buff]`: Give a Unit a +1 Might buff; if it already has a buff, do not give a second.
 * Buff is a persistent resource that can be spent via "spend a buff", cleared on leaving the board.
 *
 * Real state is stored in `unit.modifiers` (TemporaryModifier with stat="might",
 * sourceEntityId="buff", duration="whileOnBoard", sourceInstanceId=instanceId).
 */
import { isUnitInstance } from "./unit-type.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { findBoardCard } from "./gear.js";
import { modifyMight, readyUnit } from "./effects.js";
import { getCardDefinition } from "./carddefs.js";
import { markBuffed } from "./seam-events-s1.js";
import { hasWhenConsumer, pushTriggerEvent } from "./trigger-event-buffer.js";

/**
 * Checks if a unit currently has a buff resource modifier.
 *
 * Looks in `unit.modifiers` for a modifier with:
 * `stat === "might"`, `sourceEntityId === "buff"`, and `amount > 0`.
 */
export function hasBuff(unit: CardInstance): boolean {
  if (!unit.modifiers || unit.modifiers.length === 0) return false;
  return unit.modifiers.some(
    (m) => m.stat === "might" && m.sourceEntityId === "buff" && m.amount > 0,
  );
}

/**
 * Give a Unit a +1 Might buff.
 *
 * - The target must be a Board Unit (cardType === "Unit", physically in Base or Battlefield).
 *   Throws an error if missing, not a Unit, or off-board (e.g. Champion Zone, hand, trash).
 * - If the unit already has a buff (`hasBuff`), idempotently returns `false` (no stacking).
 * - Otherwise calls `modifyMight(state, instanceId, +1, "whileOnBoard", "buff", instanceId)`
 *   and returns `true`.
 */
export function buffUnit(
  state: GameState,
  instanceId: string,
  by?: { readonly playerId: PlayerId; readonly instanceId: string },
): boolean {
  const card = findBoardCard(state, instanceId);
  if (!card) {
    throw new Error(
      `buffUnit: target card ${instanceId} not found on the board`,
    );
  }
  if (!isUnitInstance(card)) {
    throw new Error(
      `buffUnit: target card ${instanceId} is a ${card.cardType}, not a Unit`,
    );
  }
  if (card.zone !== "base" && card.zone !== "battlefield") {
    throw new Error(
      `buffUnit: target card ${instanceId} is in zone "${card.zone}", not on the board`,
    );
  }

  if (hasBuff(card)) {
    return false;
  }

  modifyMight(state, instanceId, 1, "whileOnBoard", "buff", instanceId);
  // S1 — "When you buff a friendly unit" (427.1.b): the Buff was just gained, so
  // the event describes a real transition (a no-op returned above). `by` is the
  // optional applier snapshot; absent when the call site has no chain context.
  markBuffed(state, card, by);

  // sfd-047-221). The [Buff] resource was just applied (427.1.b); ready the
  // same Unit through the single Ready primitive (416.1). A Unit that already
  // had a buff returned above, so "when you buff" never fires for a no-op.
  if (getCardDefinition(card.entityId)?.readyWhenBuffed === true) {
    readyUnit(state, instanceId, card.controllerId, { itemType: "triggeredAbility", controllerId: card.controllerId, instanceId });
  }
  return true;
}

/**
 * Spend a buff from a Unit.
 *
 * - The target must be a Board Unit. Throws if missing, not a Unit, or off-board.
 * - If the unit has a buff, removes one buff modifier, refreshes `unit.buffs` cache,
 *   and returns `true`.
 * - If the unit has no buff, returns `false`.
 * - Must NOT remove normal Might modifiers, gear bonuses, or Level bonuses.
 */
export function spendBuff(state: GameState, instanceId: string): boolean {
  const card = findBoardCard(state, instanceId);
  if (!card) {
    throw new Error(
      `spendBuff: target card ${instanceId} not found on the board`,
    );
  }
  if (!isUnitInstance(card)) {
    throw new Error(
      `spendBuff: target card ${instanceId} is a ${card.cardType}, not a Unit`,
    );
  }
  if (card.zone !== "base" && card.zone !== "battlefield") {
    throw new Error(
      `spendBuff: target card ${instanceId} is in zone "${card.zone}", not on the board`,
    );
  }

  if (!card.modifiers || card.modifiers.length === 0) {
    return false;
  }

  const buffIdx = card.modifiers.findIndex(
    (m) => m.stat === "might" && m.sourceEntityId === "buff" && m.amount > 0,
  );
  if (buffIdx === -1) {
    return false;
  }

  card.modifiers.splice(buffIdx, 1);
  if (hasWhenConsumer(state, "buffSpent")) {
    pushTriggerEvent(state, { kind: "buffSpent", sourceInstanceId: instanceId, playerId: card.controllerId, zone: "none" });
  }
  // Refresh cached display sum (matching modifyMight / effects.ts)
  card.buffs = card.modifiers.reduce(
    (s, m) => s + (m.stat === "might" ? m.amount : 0),
    0,
  );

  return true;
}
