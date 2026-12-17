import { findBoardCard } from "./gear.js";
import { repeatChoicesOf } from "./repeat.js";
import { isFaceUpUnit } from "./unit-type.js";
import type { CardInstance, ChainItem, GameState, PlayerId } from "./types.js";

export function captureBoardTarget(state: GameState, item: ChainItem): CardInstance {
  const chosen = findBoardCard(state, item.targetInstanceIds[0]!);
  if (!chosen) throw new Error("The chosen permanent has left the Board");
  item.targetBoardObjectKey = chosen.boardObjectKey ??= item.chainItemId;
  return chosen;
}

export function captureSpellBoardTargets(state: GameState, _player: PlayerId, instanceId: string): void {
  const item = state.chain.find(entry => entry.itemType === "spell" && entry.instanceId === instanceId)!;
  const elections = [item.targetInstanceIds, ...(repeatChoicesOf(item).targets ?? [])];
  item.targetBoardObjectKeys = {};
  for (const id of elections.flat()) {
    const target = findBoardCard(state, id);
    if (target) {
      target.boardObjectKey ??= `${item.chainItemId}:${id}`;
      item.targetBoardObjectKeys[id] = target.boardObjectKey;
    }
  }
}

export function resolveBoardTarget(state: GameState, item: ChainItem): CardInstance | undefined {
  const id = item.targetInstanceIds[0]!;
  const key = item.targetBoardObjectKeys ? item.targetBoardObjectKeys[id] : item.targetBoardObjectKey;
  return resolveBoardObject(state, id, key);
}

export function resolveBoardObject(state: GameState, instanceId: string, objectKey: string | undefined): CardInstance | undefined {
  if (objectKey === undefined) return undefined;
  const card = findBoardCard(state, instanceId);
  return card?.boardObjectKey === objectKey ? card : undefined;
}

export function resolveBoardSourceUnit(state: GameState, instanceId: string, objectKey: string | undefined): CardInstance | undefined {
  const source = objectKey === undefined ? findBoardCard(state, instanceId) : resolveBoardObject(state, instanceId, objectKey);
  return source && isFaceUpUnit(source) ? source : undefined;
}
