import { cardTagsOf } from "./card-tags.js";
import { UnsupportedRule } from "./effects.js";
import type { CardInstance } from "./types.js";

export type MainDeckCardType = "Unit" | "Spell" | "Gear";
const mainDeckTypes: ReadonlySet<string> = new Set(["Unit", "Spell", "Gear"]);

export interface CardPoolConfig {
  countMin?: number;
  countMax?: number;
  cardTypes?: readonly MainDeckCardType[];
  tags?: readonly string[];
}

export function mainDeckCardPool(zone: "trash" | "hand", config: CardPoolConfig) {
  const { cardTypes, tags, countMin = 1, countMax = 1 } = config;
  const rule = zone === "hand" ? "108.7" : "355.10.a/108.2";
  if (!Number.isSafeInteger(countMin) || !Number.isSafeInteger(countMax) || countMin < 0 || countMax < 1 || countMin > countMax) {
    throw new UnsupportedRule(rule, `invalid ${zone} count range ${countMin}..${countMax}`);
  }
  if (cardTypes !== undefined && (!Array.isArray(cardTypes) || !cardTypes.length || !cardTypes.every(type => mainDeckTypes.has(type)))) {
    throw new UnsupportedRule(rule, "cardTypes must name one or more Main Deck card types");
  }
  if (tags !== undefined && (!Array.isArray(tags) || !tags.length || !tags.every(tag => typeof tag === "string" && tag.trim()))) {
    throw new UnsupportedRule(rule, "tags must name one or more non-empty tags");
  }
  const types = cardTypes && [...cardTypes];
  const allowedTypes: ReadonlySet<string> = types ? new Set(types) : mainDeckTypes;
  const allowedTags = tags && new Set(tags);
  const qualifies = (card: CardInstance) => card.zone === zone && allowedTypes.has(card.cardType) &&
    (!allowedTags || cardTagsOf(card).some(tag => allowedTags.has(tag)));
  return { countMin, countMax, types, qualifies };
}
