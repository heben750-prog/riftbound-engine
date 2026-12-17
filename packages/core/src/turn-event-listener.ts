import type { DelayedEffectRecord } from "./delayed-effect.js";
import { findBoardCard, sharesHoldAndConquer } from "./gear.js";
import type { CardInstance, ChainItem, GameState, PlayerId } from "./types.js";
import { isFaceUpUnit } from "./unit-type.js";

type Watch = { when: "unitPlayed"; filter: "friendly"; effect: "buff" }
  | { when: "unitPlayed"; filter: "friendly"; effect: "draw"; remaining: number }
  | { when: "conquered"; filter: "self"; effect: "mayMoveToBase" };

export type TurnEventListener = Watch & Pick<DelayedEffectRecord, "controller" | "sourceSpell" | "scheduledTurn" | "createdSeq">;

export function watchThisTurn(state: GameState, item: ChainItem, watch: Extract<Watch, { filter: "friendly" }>
  | (Extract<Watch, { filter: "self" }> & { bearer: CardInstance })): void {
  const { entityId, instanceId, controllerId } = item;
  const listener = { controller: controllerId, sourceSpell: { entityId, instanceId },
    scheduledTurn: state.turnCount, createdSeq: state.chainItemIdCounter };
  if (watch.filter === "self") {
    const { bearer, ...condition } = watch;
    (bearer.turnEventListeners ??= []).push({ ...listener, ...condition });
  } else {
    (state.players[controllerId].turnEventListeners ??= []).push({ ...listener, ...watch });
  }
}

type Occurrence = { kind: "unitPlayed"; playerId: PlayerId; instanceId: string }
  | { kind: "conquered" | "held"; playerId: PlayerId; battlefieldIndex: number };

export function snapshotTurnEventResponses(state: GameState, event: Occurrence): DelayedEffectRecord[] | undefined {
  const responses: DelayedEffectRecord[] = [];
  function collect(unit: CardInstance | undefined, listeners: TurnEventListener[]) {
    for (const listener of listeners) {
      if (listener.scheduledTurn !== state.turnCount) continue;
      if (listener.when !== event.kind && !(event.kind === "held" && listener.when === "conquered" && unit && sharesHoldAndConquer(state, unit))) continue;
      const { createdSeq, scheduledTurn, effect: kind } = listener;
      if (listener.effect === "draw") {
        if (listener.remaining > 0) {
          listener.remaining--;
          responses.push({ kind: "draw", when: "onPlay", createdSeq, scheduledTurn, sourceSpell: listener.sourceSpell, controller: listener.controller });
        }
        continue;
      }
      if (!unit) continue;
      const granted = listener.filter === "self";
      responses.push({ kind, when: granted ? "onConquer" : "onPlay", createdSeq, scheduledTurn,
        sourceSpell: granted ? { entityId: unit.entityId, instanceId: unit.instanceId } : listener.sourceSpell,
        controller: granted ? unit.controllerId : listener.controller,
        targetInstanceId: unit.instanceId, targetBoardObjectKey: unit.boardObjectKey ??= `event-${state.chainItemIdCounter}-${unit.instanceId}` });
    }
  }
  if (event.kind === "unitPlayed") {
    const player = state.players[event.playerId];
    const listeners = player.turnEventListeners;
    if (listeners) {
      collect(findBoardCard(state, event.instanceId), listeners);
      player.turnEventListeners = listeners.filter(listener => listener.effect !== "draw" || listener.remaining > 0);
      if (!player.turnEventListeners.length) delete player.turnEventListeners;
    }
  } else {
    for (const unit of state.battlefields[event.battlefieldIndex]!.units) {
      if (unit.turnEventListeners && unit.controllerId === event.playerId && isFaceUpUnit(unit)) collect(unit, unit.turnEventListeners);
    }
  }
  return responses.length ? responses : undefined;
}
