import { markExhausted } from "./became-exhausted.js";
import { isReadyBlocked, type CardDefinition } from "./carddefs.js";
import { readyLegendById } from "./effects.js";
import { findLegendZoneCard } from "./legend-zone.js";
import type { CardInstance } from "./types.js";

function canChangeLegend(legend: CardInstance, mode: string): boolean {
  if (mode === "ready") return legend.exhausted === true && !isReadyBlocked(legend);
  return mode === "exhaust" && !legend.exhausted;
}

export const RoyalEntourage: CardDefinition = {
  entityId: "Royal Entourage::Unit",
  name: "Royal Entourage",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "ready", "exhaust"],
  ruleBasis: "sfd-039-221, 383.4.a — When you play me, ready or exhaust a legend.",
  resolve: () => {},
  triggeredAbilities: [{
    when: "played",
    ruleBasis: "403.2, 107.4, 416 — Choose a mode and a legend in either Legend Zone.",
    modes: ["ready", "exhaust"],
    targets: [{
      description: "a legend", countMin: 1, countMax: 1, sourceZones: ["legendZone"], cardTypes: ["Legend"],
      isValid: (state, id) => findLegendZoneCard(state, id) !== undefined,
      isValidForMode: (state, id, mode) => {
        const legend = findLegendZoneCard(state, id);
        return legend !== undefined && canChangeLegend(legend, mode);
      },
    }],
    resolve: ({ state, item }) => {
      const legend = findLegendZoneCard(state, item.targetInstanceIds[0]!);
      const mode = item.chosenMode!;
      if (!legend || !canChangeLegend(legend, mode)) return;
      if (mode === "ready") readyLegendById(state, legend.instanceId);
      else markExhausted(state, legend, item.controllerId);
    },
  }],
};
