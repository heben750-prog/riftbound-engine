import { declarativeCard } from "./card-effects-spec.js";
import { registerCardIfNeeded } from "./carddefs.js";

export function registerFallenFeline(): void {
  const ruleBasis = "ven-132-166 / 383.4.a / 762 / 350.1 — name a spell on play. Opponents cannot play it while this source is at a battlefield.";
  registerCardIfNeeded("global", declarativeCard({
    entityId: "Fallen Feline::Unit", name: "Fallen Feline", cardType: "Unit", targets: [],
    cost: { energy: 2, powerAmount: 1, powerDomain: "Order" }, requires: ["triggered-ability"], ruleBasis,
    triggeredAbilities: [{ when: "played", snapshotSourceObject: true, ruleBasis, resolve: ({ state, item }) => {
      state.pendingSequentialChoice = { kind: "nameSpell", playerId: item.controllerId, chainItemId: item.chainItemId, remaining: [] };
    } }],
  }, []));
}
