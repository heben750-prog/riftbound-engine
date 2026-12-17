import { activatedUseRecorded, recordActivatedUse } from "./activated.js";
import { registerCardIfNeeded } from "./carddefs.js";
import { registerReplacementEffect, type PendingEvent } from "./replacement-dispatch.js";
import type { GameState } from "./types.js";
import { isFaceUpUnit } from "./unit-type.js";

function registerTokenReplacer(entityId: string, name: string, printing: string, outcome: "mech" | "copy") {
  const copy = outcome === "copy";
  const id = `${entityId}:token-play`;
  registerCardIfNeeded(copy ? "global" : "rad", {
    entityId, name, cardType: "Unit", cost: { energy: copy ? 5 : 6, powerAmount: 1, powerDomain: copy ? "Mind" : "Order" },
    targets: [], resolve: () => {}, requires: ["replacement-effect", "token-create"],
    ruleBasis: `${printing} / 185.2.a, 369–372, 440.2.c`,
  });
  function sources(state: GameState, event: PendingEvent) {
    if (event.kind !== "token-play") return [];
    return state.battlefields.flatMap(field => field.units).filter(unit =>
      isFaceUpUnit(unit) && (unit.copiedRulesEntityId ?? unit.entityId) === entityId && unit.controllerId === event.token.controllerId &&
      (!copy || !state.players.some(player => activatedUseRecorded(state, unit, player.id, id))));
  }
  registerReplacementEffect({
    id, sourceEntityId: entityId, optional: true,
    appliesTo: (state, event) => sources(state, event).length > 0,
    candidateKeys: (state, event) => sources(state, event).map(source => source.instanceId),
    replace(state, event, key) {
      if (event.kind !== "token-play") return;
      if (copy) {
        const source = sources(state, event).find(unit => unit.instanceId === key)!;
        recordActivatedUse(state, source, source.controllerId, id);
        event.replacement = [event.token, { ...event.token }];
      } else {
        event.replacement = [{ tokenEntityId: "Mech::Unit", controllerId: event.token.controllerId, location: event.token.location }];
      }
    },
  });
}

export function registerZileanTimeMage(): void {
  registerTokenReplacer("Zilean Time Mage::Unit", "Zilean, Time Mage", "opp-086-219", "copy");
}

export function registerHeimerdingerAcademyInstructor(): void {
  registerTokenReplacer("Heimerdinger::Unit", "Heimerdinger, Academy Instructor", "rad-132-167", "mech");
}
