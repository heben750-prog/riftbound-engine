import { hasCardDefinition, registerBattlefieldCard } from "./carddefs.js";
import { addXpEffect } from "./effects.js";

const entityId = "Gardens of Becoming::Battlefield";

export function registerGardensOfBecoming(): void {
  if (hasCardDefinition(entityId)) return;
  registerBattlefieldCard({
    entityId, name: "Gardens of Becoming", cardType: "Battlefield",
    cost: { energy: 0, powerAmount: 0, powerDomain: "Colorless" }, targets: [], supportNotes: [],
    requires: ["continuous-effect", "activated-ability", "exhaust", "xp"],
    ruleBasis: "core-20261009, unl-213-219. Units here (107.2.b, 376) have [Exhaust] (203.1, 415.1.b): Gain 1 XP (730.1).",
    unitActivatedGrantsHere: [{ entityId, abilityIndex: 0, granted: true }],
    grantsActivatedAbilities: [{ costExhaust: true, effectText: "Gain 1 XP.",
      resolve: ({ state, playerId }) => { addXpEffect(state, playerId, 1); },
    }],
    resolve: () => {},
  });
}
