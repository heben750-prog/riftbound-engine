import { declarativeModalCard } from "./card-effects-spec.js";
import type { TargetSpec } from "./carddefs.js";
import { findUnit } from "./effects.js";
import { isFaceUpUnit } from "./unit-type.js";

function unitAt(zone: "base" | "battlefield"): TargetSpec {
  return {
    description: `a unit at a ${zone}`, countMin: 1, countMax: 1,
    isValid: (state, id) => {
      const unit = findUnit(state, id);
      return unit !== undefined && isFaceUpUnit(unit) && unit.zone === zone;
    },
  };
}

const battlefieldUnit = unitAt("battlefield");
export const curtainCall = declarativeModalCard({
  entityId: "Curtain Call::Spell", name: "Curtain Call", cardType: "Spell",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Fury" },
  repeatCosts: [
    { energy: 1, powerAmount: 0, powerDomain: "Universal" },
    { energy: 0, powerAmount: 1, powerDomain: "Universal" },
    { energy: 1, powerAmount: 1, powerDomain: "Universal" },
  ],
  distinctRepeatModes: true,
  requires: ["repeat", "power-payment", "targeting", "draw", "damage", "temporary-modifier", "turn-expiration"],
  ruleBasis: "core-20261009: unl-182-219 / 355.3, 355.8, 357.1, 403.2, 820.1.c, 820.2.a, 820.3",
}, [
  { id: "draw", effects: [{ op: "draw", count: 1 }] },
  { id: "battlefieldDamage", effects: [{ op: "dealDamage", amount: 2, target: battlefieldUnit }] },
  { id: "baseDamage", effects: [{ op: "dealDamage", amount: 3, target: unitAt("base") }] },
  { id: "reduceMight", effects: [{ op: "modifyMight", amount: -4, duration: "untilEndOfTurn", target: battlefieldUnit }] },
]);
