import type { CardInstance, GameState, PlayerId } from "./types.js";
import { getCardDefinition } from "./carddefs.js";

export function ordinaryPlayPile(card: CardInstance): "hand" | "banishment" | "trash" {
  return card.zone === "banishment" || card.zone === "trash" ? card.zone : "hand";
}

export function* ordinaryPlayCards(state: GameState, playerId: PlayerId): IterableIterator<CardInstance> {
  const player = state.players[playerId];
  yield* player.hand;
  if (player.championZone?.cardType === "Unit") yield player.championZone;
  const grantsTrashPlay = (source: CardInstance) => !source.hidden && source.controllerId === playerId &&
    getCardDefinition(source.entityId)?.grantsControllerTrashPlay === true;
  if (player.trash.length && (state.players.some(owner => owner.base.some(grantsTrashPlay)) ||
      state.battlefields.some(field => field.units.some(grantsTrashPlay) || field.deployGears?.some(grantsTrashPlay)))) yield* player.trash;
  for (const owner of state.players) {
    for (const card of owner.banishment) {
      if (card.banishmentPermission?.controllerId === playerId) yield card;
    }
  }
}

export function hasGrantedFlow(state: GameState, card: CardInstance): boolean {
  return card.cardType === "Spell" && card.zone === "trash" && card.grantedFlowTurn === state.turnCount;
}

export function findPlayableCard(state: GameState, playerId: PlayerId, instanceId: string): CardInstance | undefined {
  for (const card of ordinaryPlayCards(state, playerId)) {
    if (card.instanceId === instanceId) return card;
  }
  return state.players[playerId].trash.find(card => card.instanceId === instanceId && hasGrantedFlow(state, card));
}

export function clearBanishmentVisit(card: CardInstance): void {
  delete card.banishmentVisit;
  delete card.banishmentPermission;
  delete card.banishedByInstanceId;
}
