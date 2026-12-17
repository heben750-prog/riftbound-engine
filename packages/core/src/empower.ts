import { isUnitInstance } from "./unit-type.js";
import type { CardInstance, GameState, PlayerId, TemporaryModifier } from "./types.js";
import { modifyMight } from "./effects.js";
import { findBoardCard } from "./gear.js";
import { legendZoneCardsOf } from "./legend-zone.js";
import { markEmpowered } from "./seam-events-s1.js";
import { permanentMightAurasFor } from "./permanent-modifier.js";
import { empowerStackCount, gainEmpowerStack, removeEmpowerStack } from "./empower-stacks.js";

function hasDerivedEmpoweredMight(entityId: string): boolean {
  return permanentMightAurasFor(entityId).some((aura) =>
    aura.amountWhenEmpowered !== undefined || aura.perMatch?.kind === "sourceEmpowerStacks");
}

export const EMPOWER_MIGHT_BONUS = 2;

export function isEmpowered(state: GameState, instanceId: string): boolean {
  const card = findBoardCard(state, instanceId);
  return card !== undefined && empowerStackCount(card) > 0;
}

export function empowerUnit(
  state: GameState,
  instanceId: string,
  by?: { readonly playerId: PlayerId; readonly instanceId: string },
): boolean {
  const card = findBoardCard(state, instanceId);
  if (!card || !isUnitInstance(card) || !gainEmpowerStack(card)) return false;
  if (empowerStackCount(card) === 1 && !hasDerivedEmpoweredMight(card.copiedRulesEntityId ?? card.entityId)) {
    modifyMight(state, instanceId, EMPOWER_MIGHT_BONUS, "whileOnBoard", card.entityId, instanceId);
  }
  markEmpowered(state, card, by);
  return true;
}

/** 827.2 includes both board permanents and legends in their Legend Zone. */
export function findEmpowerSource(state: GameState, instanceId: string): CardInstance | undefined {
  const board = findBoardCard(state, instanceId);
  if (board) return board;
  for (const player of state.players) {
    const legend = legendZoneCardsOf(player).find((card) => card.instanceId === instanceId);
    if (legend) return legend;
  }
  return undefined;
}

export function empowerSource(
  state: GameState,
  instanceId: string,
  by?: { readonly playerId: PlayerId; readonly instanceId: string },
): boolean {
  const card = findEmpowerSource(state, instanceId);
  if (!card || !gainEmpowerStack(card)) return false;
  markEmpowered(state, card, by);
  return true;
}

function isEmpowerMightModifier(mod: TemporaryModifier, unit: CardInstance): boolean {
  return (
    mod.stat === "might" &&
    mod.duration === "whileOnBoard" &&
    mod.amount === EMPOWER_MIGHT_BONUS &&
    mod.sourceEntityId === unit.entityId &&
    mod.sourceInstanceId === unit.instanceId
  );
}

export function disempowerSource(state: GameState, instanceId: string): boolean {
  const card = findEmpowerSource(state, instanceId);
  return card !== undefined && removeEmpowerStack(card);
}

export function disempowerUnit(state: GameState, instanceId: string): boolean {
  const card = findBoardCard(state, instanceId);
  if (!card || !isUnitInstance(card) || !removeEmpowerStack(card)) return false;
  if (!card.empowered && !hasDerivedEmpoweredMight(card.copiedRulesEntityId ?? card.entityId)) {
    card.modifiers = (card.modifiers ?? []).filter((mod) => !isEmpowerMightModifier(mod, card));
    card.buffs = card.modifiers.reduce((sum, mod) => sum + (mod.stat === "might" ? mod.amount : 0), 0);
  }
  return true;
}
