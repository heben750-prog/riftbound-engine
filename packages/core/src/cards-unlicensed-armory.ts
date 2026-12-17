import { registerActivatedAbilities } from "./activated.js";
import { registerCard } from "./carddefs.js";
import { findBoardCard } from "./gear.js";
import { grantDeathRecall, registerGrantedDeathRecall } from "./granted-death-recall.js";
import { isFaceUpUnit } from "./unit-type.js";

export function registerUnlicensedArmory(): void {
  const entityId = "Unlicensed Armory::Gear";
  registerCard({ entityId, name: "Unlicensed Armory", cardType: "Gear", cost: { energy: 2, powerAmount: 0, powerDomain: "Fury" },
    gear: { mightBonus: 0, equipCost: { energy: 99, powerAmount: 0, powerDomain: "Fury" }, equippable: false },
    targets: [], requires: ["replacement-effect", "discard-cost", "power-payment"], supportNotes: [],
    ruleBasis: "core-20261009: ogn-023-298 / 203.1, 370.1, 429.1, 458.1. Grant a one-use paid recall this turn.", resolve: () => {},
  });
  registerGrantedDeathRecall();
  registerActivatedAbilities(entityId, [{ costExhaust: true, costDiscardFromHand: { count: 1, types: ["Unit", "Gear", "Spell"] },
    targets: [{ kind: "unit", scope: "friendly", location: "board" }], captureSingleBoardTarget: true,
    resolve: ctx => {
      const target = findBoardCard(ctx.state, ctx.targetInstanceIds?.[0] ?? "");
      if (target && isFaceUpUnit(target) && target.controllerId === ctx.playerId && ctx.chainItemId) {
        grantDeathRecall(ctx.state, target, ctx.playerId, "Fury", ctx.chainItemId);
      }
    },
  }]);
}
