import { isFaceUpGear } from "./unit-type.js";
import type { ChainItem, GameState } from "./types.js";
import { grantUnitType, revokeUnitType } from "./gear.js";
import { captureBoardTarget, resolveBoardTarget } from "./board-target.js";

export function finalizeChosenUnitGrant(state: GameState, item: ChainItem): void {
  const chosen = captureBoardTarget(state, item);
  for (const pending of state.chain) {
    if (pending.instanceId === item.instanceId && pending.targetBoardObjectKey !== item.targetBoardObjectKey) {
      delete pending.targetBoardObjectKey;
    }
  }
  const permanents = [...state.players.flatMap(player => player.base), ...state.battlefields.flatMap(field => field.units)];
  for (const previous of permanents) {
    if (previous === chosen || !previous.unitTypeSources?.includes(item.instanceId)) continue;
    previous.unitTypeSources = previous.unitTypeSources.filter(source => source !== item.instanceId);
    if (previous.unitTypeSources.length === 0) {
      delete previous.unitTypeSources;
      revokeUnitType(state, previous);
    }
  }
}

export function resolveChosenUnitGrant(state: GameState, item: ChainItem): void {
  const chosen = resolveBoardTarget(state, item);
  if (!isFaceUpGear(chosen) || chosen.controllerId !== item.controllerId) return;
  grantUnitType(state, chosen);
  const sources = chosen.unitTypeSources ??= [];
  if (!sources.includes(item.instanceId)) sources.push(item.instanceId);
}
