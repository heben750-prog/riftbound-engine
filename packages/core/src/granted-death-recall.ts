import { exhaustEffect, healEffect } from "./effects.js";
import { recallUnitToBase } from "./gear.js";
import { registerReplacementEffect, type PendingEvent } from "./replacement-dispatch.js";
import { payPower } from "./resources.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";

export function grantDeathRecall(state: GameState, target: CardInstance, playerId: PlayerId, powerDomain: string | null, grantId: string): void {
  const targetKey = target.boardObjectKey ??= grantId;
  (state.deathRecallGrants ??= []).push({ grantId, targetId: target.instanceId, targetKey, playerId, powerDomain });
}

function matchingGrants(state: GameState, event: PendingEvent, paid: boolean) {
  if (event.kind !== "kill") return [];
  return state.deathRecallGrants?.filter(grant => grant.targetId === event.card.instanceId &&
    grant.targetKey === event.card.boardObjectKey && (grant.powerDomain !== null) === paid &&
    (grant.powerDomain === null || payPower(structuredClone(state.players[grant.playerId]), grant.powerDomain, 1))) ?? [];
}

export function registerGrantedDeathRecall(): void {
  for (const paid of [true, false]) {
    registerReplacementEffect({
      id: paid ? "granted-death-recall" : "granted-death-recall-free", sourceEntityId: "rule:granted-death-recall", optional: paid,
      appliesTo: (state, event) => matchingGrants(state, event, paid).length > 0,
      candidateKeys: (state, event) => matchingGrants(state, event, paid).map(grant => grant.grantId),
      ...(paid && { paymentChooser: (state, event, key) => matchingGrants(state, event, paid).find(grant => grant.grantId === key)?.playerId }),
      replace: (state, event, key) => {
        const grant = matchingGrants(state, event, paid).find(candidate => candidate.grantId === key);
        if (event.kind !== "kill" || !grant || (grant.powerDomain !== null && !payPower(state.players[grant.playerId], grant.powerDomain, 1))) {
          throw new Error("Death recall requires a live grant and its payment");
        }
        state.deathRecallGrants = state.deathRecallGrants!.filter(candidate => candidate !== grant);
        if (!state.deathRecallGrants.length) delete state.deathRecallGrants;
        healEffect(state, event.card.instanceId);
        exhaustEffect(state, event.card.instanceId, event.card.controllerId);
        recallUnitToBase(state, event.card);
      },
    });
  }
}
