import type { CardInstance, GameState } from "./types.js";

export function attachedEffectText(state: GameState, bearer: CardInstance) {
  return state.copyEffects?.filter(record => record.attachmentBearerId === bearer.instanceId && record.characteristics.includes("effectText")) ?? [];
}

export function rulesTextBindings(state: GameState, card: CardInstance) {
  const sources: { entityId: string; effectTextSourceId?: string }[] = [{ entityId: card.copiedRulesEntityId ?? card.entityId }];
  for (const record of attachedEffectText(state, card)) {
    if (record.traits.rulesEntityId) sources.push({ entityId: record.traits.rulesEntityId, effectTextSourceId: record.targetInstanceId });
  }
  return sources;
}

export function rulesTextSources(state: GameState, card: CardInstance): string[] {
  return state.copyEffects ? rulesTextBindings(state, card).map(binding => binding.entityId) : [card.copiedRulesEntityId ?? card.entityId];
}

export function copyableKeywords(card: CardInstance, state?: GameState): readonly string[] {
  const record = state?.copyEffects?.find(copy => copy.targetInstanceId === card.instanceId);
  return record?.characteristics.includes("keywords") ? record.traits.keywords : card.keywords ?? [];
}
