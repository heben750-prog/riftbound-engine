import { declarativeCard } from "./card-effects-spec.js";
import { registerCardIfNeeded, type TargetSpec, type TriggerTargetSpec } from "./carddefs.js";
import { findUnit } from "./effects.js";
import { boardGears, findBoardCard, killGear } from "./gear.js";

const gearTarget: TriggerTargetSpec = {
  description: "a gear", countMin: 1, countMax: 1,
  sourceZones: ["board"], cardTypes: ["Gear"],
  isValid: (state, id) => boardGears(state).some(card => card.instanceId === id),
};

const battlefieldUnit: TargetSpec = {
  description: "a unit at a battlefield", countMin: 1, countMax: 1,
  isValid: (state, id) => {
    const unit = findUnit(state, id);
    return unit !== undefined && !unit.hidden && unit.zone === "battlefield";
  },
};

export function registerB20Cards(): void {
  registerCardIfNeeded("global", declarativeCard({
    entityId: "Zaun Punk::Unit", name: "Zaun Punk", cardType: "Unit",
    cost: { energy: 3, powerAmount: 0, powerDomain: "Order", additionalCost: { kind: "kill-gear", optional: true } },
    targets: [], requires: ["additional-cost", "triggered-ability", "targeting", "kill"], supportNotes: [],
    ruleBasis: "core-20261009: sfd-160-221 — optional friendly Gear kill (356.1); paid play condition (383.2.a.1); kill a Gear (429.2).",
    triggeredAbilities: [{
      when: "played",
      condition: (_state, _source, event) => event?.kind === "played" && event.additionalCostPaid === true,
      targets: [gearTarget],
      ruleBasis: "core-20261009: sfd-160-221 — 383.2.a.1 / 355.9 / 359.3.e.5: only a paid play triggers; recheck its chosen Gear on resolution.",
      resolve: ({ state, item }) => {
        const id = item.targetInstanceIds[0];
        if (id && gearTarget.isValid(state, id, [], item.controllerId)) killGear(state, findBoardCard(state, id)!);
      },
    }],
  }, []));
}

/** Keep the Radiance card in the existing opt-in registry. */
export function registerB20RadCards(): void {
  registerCardIfNeeded("rad", declarativeCard({
    entityId: "Parallel Convergence::Spell", name: "Parallel Convergence", cardType: "Spell",
    cost: { energy: 2, powerAmount: 1, powerDomain: "Mind", additionalCost: { kind: "return-unit", optional: false } },
    targets: [battlefieldUnit], requires: ["additional-cost", "return-to-hand", "targeting", "damage", "power-payment"], supportNotes: [],
    ruleBasis: "core-20261009: rad-051-167 — mandatory friendly Unit return (356.1), owner's hand (107.6.f), detach Gear (435.1 / 436.4.b); deal 5 at a Battlefield (355.9 / 418.6).",
  }, [{ op: "dealDamage", target: battlefieldUnit, amount: 5 }]));
}
