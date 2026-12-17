import type { ChainItem, GameState, InstructionSource, ResolvingEffect } from "./types.js";

const resolvingEffects = new WeakMap<GameState, { choices: ResolvingEffect; source: InstructionSource }>();

export function currentEffect(state: GameState): ResolvingEffect | undefined {
  return resolvingEffects.get(state)?.choices;
}

export function currentInstructionSource(state: GameState): InstructionSource | undefined {
  return resolvingEffects.get(state)?.source;
}

export function withEffectChoices(state: GameState, source: Pick<ChainItem, "controllerId" | "instanceId" | "itemType" | "targetInstanceIds" | "spellBonusDamage">, resolve: () => void): void {
  const previous = resolvingEffects.get(state);
  const choices = {
    controllerId: source.controllerId,
    chosenInstanceIds: source.targetInstanceIds,
    ...(source.spellBonusDamage && { spellBonusDamage: source.spellBonusDamage }),
  };
  const { controllerId, instanceId, itemType } = source;
  resolvingEffects.set(state, { choices, source: { controllerId, instanceId, itemType } });
  try {
    resolve();
  } finally {
    if (previous === undefined) resolvingEffects.delete(state);
    else resolvingEffects.set(state, previous);
  }
}
