import { isAccelerateCard, registerAccelerateCost } from "./accelerate.js";
import { DiscardPauseSignal } from "./discard.js";
import { registerCardIfNeeded, type CardDefinition } from "./carddefs.js";
import { findBoardCard } from "./gear.js";
import { printedRegistrations } from "./p0a-registration.generated.js";
import { beginKillOwnChoice } from "./sequential-choice.js";
import { nextInTurnOrder } from "./timing-queries.js";

export function registerPaymentPriceUnits(): void {
  const bind = (entityId: string, additionalCost: NonNullable<CardDefinition["cost"]["additionalCost"]>,
    requires: string[], triggeredAbilities?: CardDefinition["triggeredAbilities"]) => {
    const row = printedRegistrations.find(entry => entry.entityId === entityId)!;
    registerCardIfNeeded("global", { entityId, name: row.name, cardType: "Unit", targets: [],
      cost: { energy: row.energy!, powerAmount: row.power!, powerDomain: row.domains[0]!, additionalCost },
      requires: ["additional-cost", "power-payment", ...requires], ruleBasis: `core-20261009: ${row.printingIdForText} — ${row.rulesText}`,
      ...(triggeredAbilities && { triggeredAbilities }), resolve: () => {},
    });
  };
  bind("Atakhan::Unit", { kind: "kill-unit", optional: true, payerDiscount: "base-cost" }, ["kill", "ganking", "triggered-ability"], [{
    when: "attacked", ruleBasis: "unl-170-219 — the defender kills one of their units here (359.3.f.2)",
    resolve: ({ state, item }) => {
      if (item.sequentialChoiceAnswered) return;
      const field = findBoardCard(state, item.instanceId)?.battlefieldIndex;
      if (field !== undefined && beginKillOwnChoice(state, item.chainItemId, "unit", [nextInTurnOrder(item.controllerId, state.players.length)], field)) {
        throw new DiscardPauseSignal();
      }
    },
  }]);
  bind("Commander Ledros::Unit", { kind: "kill-unit", optional: true, payerDiscount: "power-per-payer" }, ["kill", "deflect", "ganking"]);
  bind("Kraken Hunter::Unit", { kind: "spend-buff", optional: true, payerDiscount: "power-per-payer" }, ["buff", "accelerate", "assault"]);
  if (!isAccelerateCard("Kraken Hunter::Unit")) registerAccelerateCost("Kraken Hunter::Unit", { energy: 1, powerDomain: "Body" });
}
