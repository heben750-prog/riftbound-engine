import { getCardDefinition, type CostSpec } from "./carddefs.js";
import { isCombatParticipant } from "./effects.js";
import { countExhaustedFriendlyUnits } from "./counts.js";
import { cardTagsOf } from "./card-tags.js";
import { boardUnitsOrGears } from "./gear.js";
import { rulesTextSources } from "./copyable-keywords.js";
import type { CardInstance, GameState, PlayerId, Zone } from "./types.js";

export interface SpellDiscount {
  energy: number;
  power: number;
  minimumEnergy: number;
}

const empoweredDiscounts = new Map<string, SpellDiscount>();

export function empoweredDiscountTableEntries(): readonly (readonly [string, SpellDiscount])[] {
  return [...empoweredDiscounts.entries()];
}

export function registerEmpoweredSpellDiscount(entityId: string, discount: SpellDiscount): void {
  empoweredDiscounts.set(entityId, discount);
}

export function spellDiscountsFrom(unit: CardInstance, state?: GameState): SpellDiscount[] {
  if (!unit.empowered) return [];
  const sources = state ? rulesTextSources(state, unit) : [unit.copiedRulesEntityId ?? unit.entityId];
  return sources.flatMap(id => empoweredDiscounts.get(id) ?? []);
}

interface PlayContext { from?: Zone; hasFlow?: boolean }

export function playEnergyDiscounts(state: GameState, player: PlayerId, card: CardInstance, context: PlayContext = {}): SpellDiscount[] {
  const discounts: SpellDiscount[] = [];
  const origin = context.from ?? card.zone;
  const otherSources = boardUnitsOrGears(state, player).filter(source => source.instanceId !== card.instanceId);
  for (const source of [...otherSources, card]) {
    for (const id of rulesTextSources(state, source)) {
      const spec = getCardDefinition(id)?.playEnergyDiscount;
      if (!spec || spec.cardType !== card.cardType || (spec.source === "self") !== (source === card)) continue;
      if (spec.source === "friendlyBattlefield" && source.zone !== "battlefield") continue;
      if (spec.whileInCombat && !isCombatParticipant(state, source)) continue;
      if (spec.tag && !cardTagsOf(card).includes(spec.tag)) continue;
      if (spec.from === "outsideOwnHand" && origin === "hand" && card.ownerId === player) continue;
      if (spec.from === "ownTrash" && (origin !== "trash" || card.ownerId !== player)) continue;
      if (spec.keyword === "Flow" && !context.hasFlow) continue;
      const matches = spec.perExhaustedFriendlyUnit ? countExhaustedFriendlyUnits(state, player) : 1;
      discounts.push({ energy: spec.energy * matches, minimumEnergy: spec.minimumEnergy, power: spec.power ?? 0 });
    }
  }
  return discounts;
}

export function energySaved(energy: number, discount: SpellDiscount): number {
  return Math.min(discount.energy, Math.max(0, energy - discount.minimumEnergy));
}

export function applyPlayEnergyDiscounts(state: GameState, player: PlayerId, card: CardInstance, cost: CostSpec, context?: PlayContext): CostSpec {
  const discounts = playEnergyDiscounts(state, player, card, context);
  const energy = discounts.reduce((due, discount) => due - energySaved(due, discount), cost.energy);
  return energy === cost.energy ? cost : { ...cost, energy };
}
