import { getCardDefinition } from "./carddefs.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";

export function putInTrash(state: GameState, card: CardInstance): void {
  delete card.grantedFlowTurn;
  // 124.1 / 359.3.e.4: a tracked target returning to trash is a new object too.
  if (card.trashEntrySeq !== undefined || getCardDefinition(card.entityId)?.triggeredAbilities?.some(ability => ability.sourceZone === "trash")) {
    state.trashEntryCounter = (state.trashEntryCounter ?? 0) + 1;
    card.trashEntrySeq = state.trashEntryCounter;
    card.controllerId = card.ownerId;
  }
  state.players[card.ownerId].trash.push(card);
}

export function trashSourceInstance(state: GameState, controller: PlayerId, instanceId: string, objectKey?: string): CardInstance | undefined {
  return state.players[controller].trash.find(card => card.zone === "trash" && card.instanceId === instanceId &&
    (objectKey === undefined || objectKey === String(card.trashEntrySeq ?? 0)));
}
