import { captureBoardTarget, resolveBoardTarget } from "./board-target.js";
import { registerCardIfNeeded } from "./carddefs.js";
import { watchCombatWinsForXp } from "./delayed-effect.js";
import { modifyMight } from "./effects.js";
import { materializeTargetSelector } from "./spec-v2.js";

export function registerGrimResolve(): void {
  const friendly = materializeTargetSelector({ kind: "chosenUnit", controller: "self" });
  registerCardIfNeeded("global", {
    entityId: "Grim Resolve::Spell", name: "Grim Resolve", cardType: "Spell", timing: ["action"],
    cost: { energy: 2, powerAmount: 0, powerDomain: "Body" }, targets: [friendly], supportNotes: [],
    requires: ["targeting", "temporary-modifier", "turn-expiration", "triggered-ability", "xp", "showdown-timing"],
    ruleBasis: "unl-095-219 / 143.2.c / 317.2.c / 391.2 / 468.3 / 730.1 — Give a friendly unit +3 Might this turn. When it wins a combat this turn, gain 2 XP.",
    onPlay: state => { captureBoardTarget(state, state.chain[state.chain.length - 1]!); },
    resolve: ({ state, item }) => {
      const target = resolveBoardTarget(state, item);
      if (!target || !friendly.isValid(state, target.instanceId, [], item.controllerId)) return;
      modifyMight(state, target.instanceId, 3, "untilEndOfTurn", item.entityId, item.instanceId);
      watchCombatWinsForXp(state, item, target, 2);
    },
  });
}
