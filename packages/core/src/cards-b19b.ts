import { playCreatedUnitToken } from "./actions.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { declarativeCard } from "./card-effects-spec.js";
import { registerCardIfNeeded, type TargetSpec } from "./carddefs.js";
import { findBoardCard } from "./gear.js";
import { hasFlowCost, registerFlowCost } from "./flow.js";
import { registerPermanentMightAura } from "./permanent-modifier.js";
import { materializeTargetSelector } from "./spec-v2.js";
import { playUnitTokenBatch } from "./token-placement.js";

const friendlyUnit = materializeTargetSelector({ kind: "chosenUnit", controller: "self" });
const shroud = declarativeCard({
  entityId: "Twilight Shroud::Spell", name: "Twilight Shroud", cardType: "Spell", timing: ["default"],
  cost: { energy: 1, powerAmount: 0, powerDomain: "Calm" }, targets: [friendlyUnit],
  requires: ["targeting", "temporary-modifier", "flow"],
  ruleBasis: "core-20261009: ven-031-166 / 355.9 / 317.2.c / 829 — +1 Might and enemy choice immunity this turn, Flow 2.",
}, [
  { op: "modifyMight", target: friendlyUnit, amount: 1, duration: "untilEndOfTurn" },
  { op: "grantEnemyChoiceImmunity", target: friendlyUnit, duration: "untilEndOfTurn" },
]);

const illaoiBasis = "core-20261009: ven-109-166 / 383.4 / 473.2 / 440.2 / 187.10 — play a Tentacle when played and on each score, +1 Might per controlled token unit.";
const illaoi = declarativeCard({
  entityId: "Illaoi Prophet of the Great Kraken::Unit", name: "Illaoi, Prophet of the Great Kraken", cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Chaos" }, targets: [],
  requires: ["triggered-ability", "token-create", "permanent-modifier"], ruleBasis: illaoiBasis,
  triggeredAbilities: (["played", "conquered", "held"] as const).map(when => ({
    when, ...(when !== "played" && { pairedScoreTrigger: true }), ruleBasis: illaoiBasis, resolve: ctx => playUnitTokenBatch(ctx, "Tentacle::base", 1),
  })),
}, []);

const cloneId = "Shadow Clone::Unit";
const cloneElsewhere: TargetSpec & { differentLocationFromSource: true } = {
  ...friendlyUnit, description: "a controlled Shadow Clone at another location", differentLocationFromSource: true,
  isValid: (state, id, chosen, player) => friendlyUnit.isValid(state, id, chosen, player) && findBoardCard(state, id)?.entityId === cloneId,
};
const zedBasis = "core-20261009: ven-112-166 / 473.2 / 187.11 / 806 / 446.3 — conquer plays a Shadow Clone to base, pay 1 Energy and 1 Chaos to exchange locations.";
const zed = declarativeCard({
  entityId: "Zed Without a Sound::Unit", name: "Zed, Without a Sound", cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Chaos" }, targets: [],
  requires: ["triggered-ability", "token-create", "activated-ability", "power-payment", "move"], ruleBasis: zedBasis,
  triggeredAbilities: [{
    when: "conquered", ruleBasis: zedBasis,
    resolve: ({ state, item }) => { playCreatedUnitToken(state, { tokenEntityId: cloneId, controllerId: item.controllerId, location: "base" }); },
  }],
}, []);

export function registerB19bCards(): void {
  for (const card of [illaoi, shroud, zed]) registerCardIfNeeded("global", card);
  registerPermanentMightAura(illaoi.entityId, [{ amount: 1, scope: { kind: "self" }, perMatch: { kind: "controllerTokenUnits" } }]);
  if (!hasFlowCost(shroud.entityId)) registerFlowCost(shroud.entityId, { energy: 2, powerAmount: 0, powerDomain: "Calm" });
  if (!activatedAbilitiesOf(zed.entityId).length) registerActivatedAbilities(zed.entityId, [{
    actionTimed: true, costEnergy: 1, costPower: { amount: 1, domain: "Chaos" },
    targets: [{ kind: "unit", scope: "friendly", location: "board", namePrefix: cloneId, differentLocationFromSource: true }],
    effects: [{ op: "swapLocations", target: cloneElsewhere }],
  }]);
}
