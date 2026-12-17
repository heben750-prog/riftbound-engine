/** P2-5: Chaos bindings and compositions on existing engine contracts. */
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { playGearToken } from "./actions.js";
import { declarativeCard, implicitTarget } from "./card-effects-spec.js";
import { registerCardIfNeeded, type TargetSpec } from "./carddefs.js";
import { hexplosivesExpertPlayBombAbility } from "./cards-legend-batch14.js";
import { Lulu } from "./cards-prod-w2.js";
import { findUnit } from "./effects.js";
import { facedownCardsAt } from "./hidden.js";
import { currentLocationOf, moveGroupToChosenDestination } from "./move-destinations.js";
import { COMBAT_WON_TRIGGER_WHEN } from "./triggers.js";
import { isFaceUpUnit } from "./unit-type.js";

const ruleBasis = "core-20261009: 355.4, 355.9, 359.3.e.5, 383.3, 403.1.b.1, 440, 467.2, 811, 820";
const enemyUnit: TargetSpec = {
  description: "an enemy unit", countMin: 1, countMax: 1,
  isValid: (state, id, _chosen, controller) => {
    const unit = findUnit(state, id);
    return !!unit && isFaceUpUnit(unit) && unit.controllerId !== controller && currentLocationOf(unit) !== undefined;
  },
};
const moveEnemy = moveGroupToChosenDestination(enemyUnit);

export function registerChaosProduction(): void {
  registerCardIfNeeded("global", {
    entityId: "Draven Audacious::Unit", name: "Draven, Audacious", cardType: "Unit",
    cost: { energy: 6, powerAmount: 1, powerDomain: "Chaos" }, targets: [], requires: ["triggered-ability"],
    ruleBasis: "sfd-148-221 / 468.3 / 383.3.e.1", resolve: () => {},
    triggeredAbilities: [
      { when: COMBAT_WON_TRIGGER_WHEN, onceEachTurn: true, ruleBasis: "sfd-148-221 / 468.3",
        effects: [{ op: "gainPoints", who: "self", amount: 1 }] },
      { when: "died", condition: (_state, _source, event) => event?.kind === "died" && event.wasInCombat === true,
        ruleBasis: "sfd-148-221 / 383.2.c.2", effects: [{ op: "gainPoints", who: "opponent", amount: 1 }] },
    ],
  });
  registerCardIfNeeded("global", {
    entityId: "Vex Cheerless::Unit", name: "Vex, Cheerless", cardType: "Unit",
    cost: { energy: 5, powerAmount: 1, powerDomain: "Chaos" }, targets: [], requires: ["cost-modification"],
    playEnergyDiscount: { source: "friendlyBoard", cardType: "Spell", energy: 1, minimumEnergy: 1, power: 1, whileInCombat: true },
    opposingSpellSurcharge: { energy: 1, power: 1, whileInCombat: true },
    ruleBasis: "sfd-146-221: adjust friendly and enemy Spell Energy and Power while in combat (356).", resolve: () => {},
  });
  registerCardIfNeeded("global", {
    entityId: "Kayn Unleashed::Unit", name: "Kayn, Unleashed", cardType: "Unit",
    cost: { energy: 6, powerAmount: 1, powerDomain: "Chaos" }, targets: [], requires: [],
    protections: [{ operation: "damage", minMovesThisTurn: 2 }],
    ruleBasis: "ogn-189-298: Ganking (810). After two Moves this turn, I don't take damage (418).",
    resolve: () => {},
  });
  // The Factory has no base-Might assignment op; retain the existing Layer 2 resolver.
  registerCardIfNeeded("rad", { ...Lulu, entityId: "Lulu Whimsical::Unit", name: "Lulu, Whimsical" });

  registerCardIfNeeded("rad", declarativeCard({
    entityId: "Evelynn In Control::Unit", name: "Evelynn, In Control", cardType: "Unit",
    cost: { energy: 4, powerAmount: 1, powerDomain: "Chaos" }, targets: [],
    requires: ["disarm", "hidden", "triggered-ability"], supportNotes: [], ruleBasis: `${ruleBasis}; rad-109-167`,
    triggeredAbilities: [{
      when: "held", ruleBasis,
      condition: (state, source) => source.battlefieldIndex !== undefined &&
        facedownCardsAt(state.battlefields[source.battlefieldIndex]!).some(card => card.controllerId === source.controllerId),
      effects: [{ op: "gainPoints", who: "self", amount: 1 }],
    }],
  }, []));

  // The Factory has no Gear-play op. Reuse the existing Gold play/ready composition.
  registerCardIfNeeded("rad", {
    entityId: "The Waters Wage::Spell", name: "The Waters' Wage", cardType: "Spell",
    cost: { energy: 1, powerAmount: 0, powerDomain: "Chaos" }, targets: [], facedownPlay: {}, supportNotes: [],
    requires: ["hidden", "token-create"],
    ruleBasis: `${ruleBasis}; rad-100-167 — Gold play replaces one exhausted token with three ready tokens only on own-turn facedown play.`,
    resolve: ({ state, item }) => {
      const enhanced = item.fromFacedown === true && state.turnPlayerId === item.controllerId;
      for (let index = 0; index < (enhanced ? 3 : 1); index++) playGearToken(state, {
        tokenEntityId: "Gold::Gear", controllerId: item.controllerId, location: "base", ready: enhanced,
      });
    },
  });

  // 355.4: the destination is an elected Location, not a Unit target. The existing
  // callback can express its occupancy restriction (the engine's player set is 0/1).
  const destinationAllowed = (state: Parameters<TargetSpec["isValid"]>[0], destination: "base" | number, player: 0 | 1) =>
    state.players.flatMap(owner => owner.base).concat(state.battlefields.flatMap(field => field.units)).some(unit =>
      isFaceUpUnit(unit) && unit.controllerId !== player && currentLocationOf(unit) === destination);
  registerCardIfNeeded("global", {
    entityId: "Temptation::Spell", name: "Temptation", cardType: "Spell",
    cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" }, repeatCost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
    targets: [enemyUnit], requiresMoveDestination: true, moveDestinationAllowed: destinationAllowed,
    requires: ["move", "repeat", "targeting"], supportNotes: [], ruleBasis: `${ruleBasis}; sfd-129-221`,
    resolve: ctx => { if (ctx.item.moveDestination !== undefined && destinationAllowed(ctx.state, ctx.item.moveDestination, ctx.item.controllerId)) moveEnemy(ctx); },
  });

  registerCardIfNeeded("rad", declarativeCard({
    entityId: "Ziggs Explosive::Unit", name: "Ziggs, Explosive", cardType: "Unit",
    cost: { energy: 4, powerAmount: 0, powerDomain: "Chaos" }, targets: [],
    requires: ["token-create", "activated-ability"], supportNotes: [],
    ruleBasis: `${ruleBasis}; rad-112-167`,
    triggeredAbilities: [{ when: "defend", optional: true, costWithinInstruction: { kind: "killFriendlyGear" },
      ruleBasis: "rad-112-167 / 403.1.b.1", effects: [{ op: "modifyMight", target: implicitTarget("self", "me"), amount: 2, duration: "untilEndOfTurn" }] }],
  }, []));
  if (!activatedAbilitiesOf("Ziggs Explosive::Unit").length) {
    registerActivatedAbilities("Ziggs Explosive::Unit", [{ ...hexplosivesExpertPlayBombAbility, costPower: undefined,
      effectText: "1 Energy, Exhaust: Play a Bomb gear token to a battlefield." }]);
  }
}
