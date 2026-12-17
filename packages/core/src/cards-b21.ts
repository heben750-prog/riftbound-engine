import { declarativeCard, implicitTarget } from "./card-effects-spec.js";
import { registerCardIfNeeded, type TriggerTargetSpec } from "./carddefs.js";
import { empowerSource, findEmpowerSource } from "./empower.js";
import { appliedByItem } from "./seam-events-s1.js";

// Leading trigger costs are paid at finalization (383.3.b.1 / 740.4.a.2).
// Preserve the existing status registrations and their execution fingerprints.

const recipient: TriggerTargetSpec = {
  description: "a legend, unit, or gear", countMin: 1, countMax: 1,
  sourceZones: ["board", "legendZone"], cardTypes: ["Legend", "Unit", "Gear"],
  isValid: (state, id) => {
    const card = findEmpowerSource(state, id);
    return card !== undefined && !card.hidden;
  },
};
const self = implicitTarget("self", "me");

export function registerStatusPaymentCards(): void {
  const unit = { cardType: "Unit" as const, cost: { energy: 4, powerAmount: 0, powerDomain: "Body" }, targets: [] };
  const profiteerText = "core-20261009 ven-082-166 — disempower something you control to empower a legend, unit, or gear (740.4.a.2, 442, 443).";
  registerCardIfNeeded("global", declarativeCard({
    ...unit, entityId: "Profiteer::Unit", name: "Profiteer", requires: ["triggered-ability", "empowered", "targeting"],
    ruleBasis: profiteerText, triggeredAbilities: [{
      when: "played", optional: true, targets: [recipient], ruleBasis: profiteerText,
      costWithinInstruction: { kind: "spendControlledStatus", status: "empowered" },
      resolve: ({ state, item }) => {
        const id = item.targetInstanceIds[0];
        if (id && recipient.isValid(state, id, [], item.controllerId)) empowerSource(state, id, appliedByItem(item));
      },
    }],
  }, []));
  const shamanText = "core-20261009 ogn-147-298 — spend a buff to buff me and ready me (740.4.a.2, 823, 416.1).";
  registerCardIfNeeded("global", declarativeCard({
    ...unit, entityId: "Wildclaw Shaman::Unit", name: "Wildclaw Shaman", requires: ["triggered-ability", "buff-resource", "ready"],
    ruleBasis: shamanText, triggeredAbilities: [{
      when: "played", optional: true, ruleBasis: shamanText,
      costWithinInstruction: { kind: "spendControlledStatus", status: "buff" },
      effects: [{ op: "buff", target: self }, { op: "ready", target: self }],
    }],
  }, []));
}

export function registerB21Cards(): void {
  const ruleBasis = "core-20261009: ven-067-166 — at the start of your Main Phase, you may kill 3 other friendly units and/or gear to score 1 point (316.4 / 355.10.c.1 / 383.3.b.1 / 429.2 / 740.4.a.2).";
  registerCardIfNeeded("global", declarativeCard({
    entityId: "Bottled Constellation::Gear", name: "Bottled Constellation", cardType: "Gear",
    cost: { energy: 10, powerAmount: 2, powerDomain: "Mind" }, targets: [],
    requires: ["triggered-ability", "kill", "score-modification", "power-payment"], ruleBasis,
    triggeredAbilities: [{
      when: "mainPhase", optional: true, ruleBasis,
      // 355.10.c.1: the three distinct other permanents pay the cost; they are not targets.
      // The existing payment validates the whole tuple and completes its death batch
      // before publishing the ability, including any death replacement choices (357.2.a).
      costWithinInstruction: { kind: "killOtherFriendlyUnitsOrGear", amount: 3 },
      effects: [{ op: "gainPoints", who: "self", amount: 1 }],
    }],
  }, []));
}
