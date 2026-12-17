import { getCardDefinition } from "./carddefs.js";
import type { CardInstance } from "./types.js";

export function empowerStackCount(card: CardInstance): number {
  return card.empowerStacks ?? Number(card.empowered === true);
}

export function empowerStackLimit(entityId: string): number {
  return getCardDefinition(entityId)?.empowerStackLimit ?? 1;
}

export function canGainEmpowerStack(card: CardInstance, limit = empowerStackLimit(card.copiedRulesEntityId ?? card.entityId)): boolean {
  return empowerStackCount(card) < limit;
}

export function gainEmpowerStack(card: CardInstance): boolean {
  const limit = empowerStackLimit(card.copiedRulesEntityId ?? card.entityId);
  if (!canGainEmpowerStack(card, limit)) return false;
  if (limit > 1 || card.empowerStacks !== undefined) card.empowerStacks = empowerStackCount(card) + 1;
  card.empowered = true;
  return true;
}

export function clearEmpowerStacks(card: CardInstance): void {
  if (card.empowerStacks !== undefined) card.empowerStacks = 0;
  card.empowered = false;
}

export function removeEmpowerStack(card: CardInstance): boolean {
  const count = empowerStackCount(card);
  if (count === 0) return false;
  if (count === 1) clearEmpowerStacks(card);
  else card.empowerStacks = count - 1;
  return true;
}
