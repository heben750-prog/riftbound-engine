import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { registerCardIfNeeded, type CardDefinition, type ResolveContext } from "./carddefs.js";
import { findBoardCard } from "./gear.js";
import { legionConditionMet } from "./legion.js";
import { grantNextPlayThisTurn } from "./next-card-discount.js";
import { printedRegistrations } from "./p0a-registration.generated.js";
import { appliedByItem } from "./seam-events-s1.js";
import { stunUnit } from "./stun.js";
import type { NextPlayEffect } from "./types.js";
import { isFaceUpUnit } from "./unit-type.js";

function bind(entityId: string, binding: Partial<CardDefinition>) {
  const row = printedRegistrations.find(entry => entry.entityId === entityId)!;
  registerCardIfNeeded(row.type === "Battlefield" ? "battlefield" : row.profile === "rad" ? "rad" : "global", {
    entityId, name: row.name, cardType: row.type, targets: [], requires: ["triggered-ability"],
    cost: { energy: row.energy ?? 0, powerAmount: row.power ?? 0, powerDomain: row.domains[0]!,
      ...(row.domains.length > 1 && { powerDomains: [...row.domains] }) },
    ruleBasis: `core-20261009: ${row.printingIdForText}: ${row.rulesText}`, resolve: () => {}, ...binding,
  });
  return row;
}

function grant(effect: NextPlayEffect) {
  return ({ state, item }: ResolveContext) => grantNextPlayThisTurn(state, item.controllerId, item, effect);
}

function exhaustGrant(entityId: string, effect: NextPlayEffect, requiresLegion = false) {
  const row = bind(entityId, { requires: ["gear", "activated-ability"], gear: { equippable: false, mightBonus: 0,
    equipCost: { energy: 0, powerAmount: 0, powerDomain: "Universal" } } });
  if (!activatedAbilitiesOf(entityId).length) registerActivatedAbilities(entityId, [{ costExhaust: true, effectText: row.rulesText,
    resolve: ({ state, playerId, instanceId }) => {
      if (!requiresLegion || legionConditionMet(state, playerId, instanceId)) grantNextPlayThisTurn(state, playerId, { entityId, instanceId }, effect);
    },
  }]);
}

export function registerNextPlayCards(): void {
  exhaustGrant("Ravenborn Tome::Gear", { scope: "Spell", bonusDamage: 1 });
  exhaustGrant("Sun Disc::Gear", { scope: "Unit", entersReady: true }, true);
  bind("The Academy::Battlefield", { triggeredAbilities: [{ when: "held", ruleBasis: "unl-216-219 / 473.2.b, 820",
    resolve: grant({ scope: "Spell", repeatAtBaseCost: true }) }] });
  bind("Nami Headstrong::Unit", { cost: { energy: 3, powerAmount: 0, powerDomain: "Calm",
    additionalCost: { kind: "pay-energy", amount: 1, powerDomain: "Calm", optional: true } }, triggeredAbilities: [
    { when: "played", ruleBasis: "unl-052-219 / 383.2.a.1, 424", condition: (_state, _source, event) => event?.kind === "played" && event.additionalCostPaid === true,
      targets: [{ description: "an enemy unit", countMin: 1, countMax: 1, isValid: (state, id, _chosen, player) => {
        const unit = findBoardCard(state, id);
        return !!unit && isFaceUpUnit(unit) && unit.controllerId !== player;
      } }], resolve: ({ state, item }) => {
        const target = findBoardCard(state, item.targetInstanceIds[0]!);
        if (target && isFaceUpUnit(target) && target.controllerId !== item.controllerId) stunUnit(state, target.instanceId, appliedByItem(item));
      } },
    { when: "held", ruleBasis: "unl-052-219 / 473.2.b, 416, 427", resolve: grant({ scope: "Unit", onPlay: "readyAndBuff" }) },
  ] });
}

export function registerRadNextPlayCards(): void {
  bind("Firelights Hideout::Battlefield", { triggeredAbilities: [{ when: "conquered", ruleBasis: "rad-162-167 / 473.2.a, 805",
    resolve: grant({ scope: "Unit", accelerate: true }) }] });
  bind("Last Caress::Spell", { timing: ["reaction"], requires: ["reaction", "buff"], resolve: grant({ scope: "Unit", anyBattlefield: true, onPlay: "buff" }) });
}
