import type { CardInstance, GameState } from "./types.js";
import { registerCard, type CardDefinition } from "./carddefs.js";
import { addDamagePrevention } from "./prevent-damage.js";
import { isUnitInstance } from "./unit-type.js";

function boardUnit(state: GameState, id: string): CardInstance | undefined {
  for (const player of state.players) {
    const unit = player.base.find((card) => card.instanceId === id && isUnitInstance(card));
    if (unit) return unit;
  }
  for (const battlefield of state.battlefields) {
    const unit = battlefield.units.find((card) => card.instanceId === id && isUnitInstance(card));
    if (unit) return unit;
  }
  return undefined;
}

export const KiBarrier: CardDefinition = {
  entityId: "Ki Barrier::Spell",
  name: "Ki Barrier",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 2, powerAmount: 1, powerDomain: "Order" },
  supportNotes: [],
  targets: [{
    description: "Choose a unit",
    countMin: 1,
    countMax: 1,
    isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
  }],
  requires: ["targeting", "reaction", "power-payment", "prevent-damage"],
  ruleBasis: "ven-126-166; rules 159.2.b, 355.9, 163",
  resolve: (ctx) => {
    const targetUnitId = ctx.item.targetInstanceIds[0];
    if (!targetUnitId || !boardUnit(ctx.state, targetUnitId)) {
      ctx.log("Ki Barrier: target mistargeted; effect ignored");
      return;
    }
    addDamagePrevention(ctx.state, {
      id: `ki-barrier:${ctx.item.chainItemId}`,
      amount: 7,
      duration: "untilEndOfTurn",
      targetUnitIds: [targetUnitId],
      source: "Ki Barrier",
      createdTurn: ctx.state.turnCount,
      expiresAfterTurn: ctx.state.turnCount,
    });
    ctx.log(`Ki Barrier: prevent the next 7 damage to ${targetUnitId} this turn`);
  },
};

registerCard(KiBarrier);
