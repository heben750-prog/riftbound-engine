import { registerActivatedAbilities } from "./activated.js";
import type { CardDefinition, TargetSpec, TriggerTargetSpec } from "./carddefs.js";
import { registerCard } from "./carddefs.js";
import { findUnit } from "./unit-locations.js";

export const AZIR_ASCENDANT_ENTITY_ID = "Azir Ascendant::Unit";

const friendlyUnitElsewhere: TriggerTargetSpec & TargetSpec = {
  targetKind: "object",
  description: "a unit you control at a different location",
  countMin: 1,
  countMax: 1,
  sourceZones: ["board"],
  cardTypes: ["Unit"],
  differentLocationFromSource: true,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    return unit !== undefined && unit.cardType === "Unit" && !unit.hidden &&
      (unit.zone === "base" || unit.zone === "battlefield") && unit.controllerId === controllerId;
  },
};

export const AzirAscendant: CardDefinition = {
  entityId: AZIR_ASCENDANT_ENTITY_ID,
  name: "Azir, Ascendant",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requires: ["activated-ability", "action-timing", "power-payment", "targeting", "move", "gear-attach"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: sfd-050-221 / sfd-050a-221 — 355.4 / 355.4.a (Move to a different " +
    "Location; self and same-location targets are illegal), 446.3 (instantaneous location swap), " +
    "806.1.c.2 ([Action] timing), 383.3.e.1 (once each turn), 403.2 (target legality), " +
    "359.3.e.5 (skip the departed participant's half); optionally attach one of the partner's Equipment.",
  resolve: () => {},
};

let registered = false;

/** Production registration; repeated calls preserve the single printed ability. */
export function registerAzirAscendant(): void {
  if (registered) return;
  registerCard(AzirAscendant);
  registerActivatedAbilities(AZIR_ASCENDANT_ENTITY_ID, [{
    actionTimed: true,
    costPower: { amount: 1, domain: "Calm" },
    onceEachTurn: true,
    targets: [{ kind: "unit", scope: "friendly", location: "board", differentLocationFromSource: true }],
    effects: [{ op: "swapLocations", target: friendlyUnitElsewhere, mayTakeEquipment: true }],
    effectText: ":rb_rune_calm:: [Action] — Choose a unit you control. Move me to its location and it to my original location. If it's equipped, you may attach one of its Equipment to me. Use only once per turn.",
  }]);
  registered = true;
}
