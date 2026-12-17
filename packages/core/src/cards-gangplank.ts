import { registerActivatedAbilities } from "./activated.js";
import { registerCard } from "./carddefs.js";
import { empowerCostAbility } from "./cards-empower-cost.js";
import { modifyMight } from "./effects.js";
import { empowerStackCount } from "./empower-stacks.js";
import { registerReplacementEffect } from "./replacement-dispatch.js";

export const GANGPLANK_NAVAL_ENTITY_ID = "Gangplank Naval::Unit";

export function registerGangplankNaval(): void {
  const entityId = GANGPLANK_NAVAL_ENTITY_ID;
  registerCard({
    entityId, name: "Gangplank, Naval", cardType: "Unit",
    cost: { energy: 6, powerAmount: 0, powerDomain: "Body" },
    targets: [], requires: ["empower", "empowered", "replacement-effect", "temporary-modifier"],
    ruleBasis: "VENERRATA-20260723-07 (all Gangplank, Naval printings), CR 369–370, 317.2.c, 827–828. Empower [Body][Body]. While Empowered, replace a chosen stun, Might loss or return to hand with +3 Might this turn.",
    resolve: () => {},
  });
  registerActivatedAbilities(entityId, [empowerCostAbility({ power: { amount: 2, domain: "Body" } })]);
  registerReplacementEffect({
    id: `${entityId}:empowered-chosen-effect`, sourceEntityId: entityId,
    appliesTo: (_state, event) => event.kind === "unit-effect" && !event.card.hidden &&
      (event.card.copiedRulesEntityId ?? event.card.entityId) === entityId && empowerStackCount(event.card) > 0 &&
      event.incoming.chosenInstanceIds.includes(event.card.instanceId) &&
      ["stun", "might-loss", "return-to-hand"].includes(event.incoming.outcome),
    replace: (state, event) => {
      if (event.kind !== "unit-effect") return;
      const unit = event.card;
      modifyMight(state, unit.instanceId, 3, "untilEndOfTurn", entityId, unit.instanceId);
      state.resolutionTraces.push(`replacement:${event.incoming.outcome}:${unit.instanceId}:+3 Might this turn (370.1.b)`);
    },
  });
}
