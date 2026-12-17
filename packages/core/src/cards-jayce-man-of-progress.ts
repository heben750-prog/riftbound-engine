import { isFaceUpGear } from "./unit-type.js";
import { captureBoardTarget, resolveBoardTarget } from "./board-target.js";
import { declarativeCard } from "./card-effects-spec.js";
import { registerCardIfNeeded, type TriggerTargetSpec } from "./carddefs.js";
import { boardGears, killGear } from "./gear.js";
import { grantHandGearEnergyCredit } from "./next-card-discount.js";

const friendlyGear: TriggerTargetSpec = {
  description: "a friendly gear", countMin: 1, countMax: 1, sourceZones: ["board"], cardTypes: ["Gear"],
  isValid: (state, id, _previous, controller) => boardGears(state, controller).some(card => card.instanceId === id),
};

export function registerJayceManOfProgress(): void {
  const ruleBasis = "sfd-084-221 / 383.4.a / 359.3.e.14 / 356.4 — kill a friendly Gear to earn an optional hand Gear play this turn, ignoring Energy.";
  registerCardIfNeeded("global", declarativeCard({
    entityId: "Jayce Man of Progress::Unit", name: "Jayce, Man of Progress", cardType: "Unit",
    cost: { energy: 4, powerAmount: 0, powerDomain: "Mind" }, targets: [], ruleBasis,
    requires: ["triggered-ability", "targeting", "kill", "cost-modification"],
    triggeredAbilities: [{
      when: "played", optional: true, targets: [friendlyGear], onFinalize: captureBoardTarget, ruleBasis,
      resolve: ({ state, item }) => {
        if (item.resumeInstruction === 1) {
          delete item.resumeInstruction;
          if (!state.deathEvents?.some(death => death.instanceId === item.targetInstanceIds[0] && death.cause === "effect-kill")) return;
        } else {
          const gear = resolveBoardTarget(state, item);
          if (!isFaceUpGear(gear) || gear.controllerId !== item.controllerId) return;
          const replacement = killGear(state, gear);
          if (replacement === "pending" && state.pendingReplacementChoice?.kind === "kill") {
            item.awaitingInstructionKillReplacement = true;
            item.resumeInstruction = 1;
          }
          if (replacement !== "none") return;
        }
        grantHandGearEnergyCredit(state, item.controllerId, item.chainItemId, 7);
      },
    }],
  }, []));
}
