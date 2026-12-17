import { declarativeCard, implicitTarget } from "./card-effects-spec.js";
import { registerCardIfNeeded, type TriggeredAbilityDefinition } from "./carddefs.js";
import { isShieldUnit, registerShieldValue } from "./shield.js";

const moveThere = [{ op: "move", target: implicitTarget("self", "this unit"), destination: "eventLocation" }] as const;

const followFromHere: TriggeredAbilityDefinition = {
  when: "moved", filter: { event: "moved", relation: "friendly", subjectType: "Unit" },
  condition: (_state, source, event) => event?.kind === "moved" && source.instanceId !== event.sourceInstanceId &&
    source.zone === event.from.zone && source.battlefieldIndex === event.from.battlefieldIndex,
  optional: true, effects: moveThere,
  ruleBasis: "core-20261009: ogn-177-298 / 383.3.a / 355.4 — follow a friendly unit moving from my location.",
};

const joinDefense: TriggeredAbilityDefinition = {
  when: "defend", filter: { event: "defend", relation: "friendly", battlefield: "any" },
  optional: true, effects: moveThere,
  ruleBasis: "core-20261009: sfd-126-221 / 383.3.a / 355.4 — move to the battlefield where you defend.",
};

const joinStunnedEnemy: TriggeredAbilityDefinition = {
  when: "stunInflicted",
  condition: (_state, _source, event) => event?.kind === "becameStunned" && event.battlefieldIndex !== undefined,
  optional: true, effects: moveThere,
  ruleBasis: "core-20261009: unl-055-219 / 424.1 / 355.4 — move to the battlefield where you stunned an enemy unit.",
};

export function registerEventLocationCards(): void {
  for (const [entityId, name, energy, powerAmount, powerDomain, ability] of [
    ["Stealthy Pursuer::Unit", "Stealthy Pursuer", 4, 1, "Chaos", followFromHere],
    ["Loyal Pup::Unit", "Loyal Pup", 3, 0, "Chaos", joinDefense],
    ["Vex Mocking::Unit", "Vex, Mocking", 5, 1, "Calm", joinStunnedEnemy],
  ] as const) {
    registerCardIfNeeded("global", declarativeCard({
      entityId, name, cardType: "Unit", cost: { energy, powerAmount, powerDomain }, targets: [],
      requires: ["triggered-ability", "move"], ruleBasis: ability.ruleBasis, triggeredAbilities: [ability],
    }, []));
  }
  if (!isShieldUnit("Vex Mocking::Unit")) registerShieldValue("Vex Mocking::Unit", 1);
}
