import { registerCardIfNeeded } from "./carddefs.js";
import { boardGears } from "./gear.js";
import { registerReplacementEffect, type PendingEvent } from "./replacement-dispatch.js";
import type { GameState } from "./types.js";

const symbol = "Symbol of the Solari::Gear";

function attackingSymbols(state: GameState, event: PendingEvent) {
  if (event.kind !== "proposed-event" || !event.proposal.combatTie) return [];
  return boardGears(state, event.proposal.actorId).filter(gear => (gear.copiedRulesEntityId ?? gear.entityId) === symbol);
}

export function registerSymbolOfTheSolari(): void {
  registerCardIfNeeded("global", {
    entityId: symbol, name: "Symbol of the Solari", cardType: "Gear",
    gear: { mightBonus: 0, equipCost: { energy: 0, powerAmount: 0, powerDomain: "Order" }, equippable: false },
    cost: { energy: 1, powerAmount: 0, powerDomain: "Order" }, targets: [], requires: ["gear", "replacement-effect"],
    ruleBasis: "ogn-227-298 / 369–372, 467–468. Replace the attacking player's post-damage tie with Recall of all units in that combat.",
    resolve: () => {},
  });
  registerReplacementEffect({
    id: "symbol-of-the-solari:recall-all", sourceEntityId: symbol, optional: true,
    appliesTo: (state, event) => attackingSymbols(state, event).length > 0,
    candidateKeys: (state, event) => attackingSymbols(state, event).map(gear => gear.instanceId),
    replace(_state, event) {
      if (event.kind === "proposed-event" && event.proposal.combatTie) {
        event.recallInstanceIds = event.proposal.targetInstanceIds;
      }
    },
  });
}
