import { getCardDefinition, type CostSpec } from "./carddefs.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";

type GearQuote = { cost: CostSpec; gearDiscountSourceIds?: string[]; handGearCreditId?: string };

function useKey(state: GameState, source: CardInstance): string {
  return JSON.stringify(["gearDiscount", state.turnCount, source.instanceId, source.boardObjectKey]);
}

export function gearDiscountQuotes(state: GameState, player: PlayerId, base: GearQuote[]): GearQuote[] {
  const quotes = [...base];
  for (const field of state.battlefields) {
    for (const source of field.units) {
      if (source.controllerId !== player) continue;
      const discount = getCardDefinition(source.copiedRulesEntityId ?? source.entityId)?.electedGearDiscountAtBattlefield;
      if (!discount || state.triggerPerformances?.[useKey(state, source)]) continue;
      for (const quote of quotes.slice()) {
        const energy = Math.max(0, quote.cost.energy - discount.energy);
        const powerAmount = Math.max(0, quote.cost.powerAmount - discount.power);
        if (energy === quote.cost.energy && powerAmount === quote.cost.powerAmount) continue;
        quotes.push({ ...quote, cost: { ...quote.cost, energy, powerAmount },
          gearDiscountSourceIds: [...quote.gearDiscountSourceIds ?? [], source.instanceId] });
      }
    }
  }
  return quotes;
}

export function electedGearQuote(quotes: GearQuote[], action: Omit<GearQuote, "cost">): GearQuote | undefined {
  const ids = action.gearDiscountSourceIds;
  return quotes.find(quote => quote.handGearCreditId === action.handGearCreditId && (ids === undefined
    ? quote.gearDiscountSourceIds === undefined : Array.isArray(ids) && ids.length === quote.gearDiscountSourceIds?.length &&
      quote.gearDiscountSourceIds.every(id => ids.includes(id))));
}

export function consumeGearDiscounts(state: GameState, sourceIds: string[]): void {
  for (const field of state.battlefields) for (const source of field.units) {
    if (sourceIds.includes(source.instanceId)) (state.triggerPerformances ??= {})[useKey(state, source)] = 1;
  }
}
