import type { CardInstance, GameState } from "./types.js";
import { getCardDefinition } from "./carddefs.js";
import { attachedGearOf } from "./gear.js";

// Legacy table for lookups that do not supply printed tags (CardInfo.tags); merged with instance tags by cardTagsOf.
const PRINTED_UNIT_TAGS: Readonly<Record<string, readonly string[]>> = {
  "Frisky Hunter::Unit": ["Cat"],
  "Rengar Unseen Alternate Art::Unit": ["Cat"],
  "Rengar Unseen::Unit": ["Cat"],
  "Gustwalker::Unit": ["Dog"],
  "Starhound::Unit": ["Dog"],
  "Rengar Trophy Hunter::Unit": ["Cat"],
  "Yuumi Magical Cat::Unit": ["Cat"],
  "Ultrasoft Poro::Unit": ["Poro"],
  "Loyal Poro::Unit": ["Poro"],
  "Mosstomper::Unit": ["Dog"],
  "Mutated Mouser::Unit": ["Cat"],
  "Sinister Poro::Unit": ["Poro"],
  "Scorchclaw::Unit": ["Dog"],
  "Alpha Wildclaw::Unit": ["Cat"],
  "Warwick Hunter::Unit": ["Dog"],
  "Daring Poro Overnumbered::Unit": ["Poro"],
  "Pakaa Cub::Unit": ["Cat"],
  "Pouty Poro::Unit": ["Poro"],
  "Stalwart Poro::Unit": ["Poro"],
  "Mystic Poro Overnumbered::Unit": ["Poro"],
  "Veteran Poro Overnumbered::Unit": ["Poro"],
  "Plundering Poro Overnumbered::Unit": ["Poro"],
  "Lonely Poro Overnumbered::Unit": ["Poro"],
  "Pouty Poro Overnumbered::Unit": ["Poro"],
  "Stalking Wolf::Unit": ["Dog"],
  "Crimson Pigeons::Unit": ["Bird"],
  "Daring Poro::Unit": ["Poro"],
  "Frostcoat Cub::Unit": ["Dog"],
  "Astral Heron::Unit": ["Bird"],
  "Steel Paws::Unit": ["Cat"],
  "Punching Poro::Unit": ["Poro"],
  "Patched Porobot::Unit": ["Poro"],
  "Ol Poro::Unit": ["Poro"],
  "Nasus Guardian of Knowledge Alternate Art::Unit": ["Dog"],
  "Nasus Guardian of Knowledge::Unit": ["Dog"],
  "Nasus Ascended Alternate Art::Unit": ["Dog"],
  "Nasus Ascended::Unit": ["Dog"],
  "Frostcoat Mother::Unit": ["Dog"],
  "Pakaa Protector::Unit": ["Cat"],
  "Solari Sunhawk::Unit": ["Bird"],
  "Affectionate Poro::Unit": ["Poro"],
  "Fallen Feline::Unit": ["Cat"],
  "Nasus, Guardian of Knowledge::Unit": ["Dog"],
  "Hungry Wolf::Unit": ["Dog"],
  "Fretful Feline::Unit": ["Cat"],
  "Nasus, Ascended::Unit": ["Dog"],
  "Rengar, Trophy Hunter::Unit": ["Cat"],
  "Ol' Poro::Unit": ["Poro"],
  "Soaring Scout::Unit": ["Bird"],
  "Mystic Poro::Unit": ["Poro"],
  "Cemetery Attendant::Unit": ["Dog"],
  "Zephyr Sage::Unit": ["Bird"],
  "Eclipse Herald::Unit": ["Bird"],
  "Anivia Primal::Unit": ["Bird"],
  "Trusty Ramhound::Unit": ["Dog"],
  "Eager Drakehound::Unit": ["Dog"],
  "Rengar Trophy Hunter Alternate Art::Unit": ["Cat"],
  "Nidalee Cat Form::Unit": ["Cat"],
  "Plundering Poro::Unit": ["Poro"],
  "Loyal Pup::Unit": ["Dog"],
  "Veteran Poro::Unit": ["Poro"],
  "Azir Sovereign::Unit": ["Bird"],
  "Azir Sovereign Alternate Art::Unit": ["Bird"],
  "Lonely Poro::Unit": ["Poro"],
  "Azir Ascendant::Unit": ["Bird"],
  "Azir Ascendant Alternate Art::Unit": ["Bird"],
  "Rengar Pouncing::Unit": ["Cat"],
};

/**
 * Printed + instance Tags for a board card, in the engine's canonical
 * (capitalised) form. Tokens carry their Tags on the instance
 * (`CardInstance.tags`, 187.1–187.11); printed Unit tags are written onto the
 * instance by game.ts::makeInstance from `CardInfo.tags` (479.1.b.1). The legacy
 * `PRINTED_UNIT_TAGS` table is merged in for lookups that supply no tags.
 *
 * This is the single read primitive for "a <tag> unit" conditions (Daisy!'s
 * Bird/Cat/Dog/Poro cost reduction, and any "if you control a <tag>" trigger,
 * e.g. Poro Herder). Pure derived read — no GameState field.
 */
export function cardTagsOf(card: CardInstance, state?: GameState): readonly string[] {
  let tags = copyableTagsOf(card);
  if (card.electedTag !== undefined && !tags.includes(card.electedTag)) tags = [...tags, card.electedTag];
  if (state && !card.hidden && (card.zone === "base" || card.zone === "battlefield")) {
    for (const gear of attachedGearOf(state, card)) {
      const tag = getCardDefinition(gear.entityId)?.gear?.grantsTag;
      if (tag && !tags.includes(tag)) tags = [...tags, tag];
    }
  }
  return tags;
}

export function copyableTagsOf(card: CardInstance): readonly string[] {
  if (card.copiedTags) return card.tags ?? [];
  const printed = PRINTED_UNIT_TAGS[card.entityId];
  if (card.tags === undefined) return printed ?? [];
  if (printed === undefined) return card.tags;
  // Instance tags (printed-from-lookup / token / copy) merged with the legacy printed table, deduplicated.
  return [...new Set<string>([...card.tags, ...printed])];
}
