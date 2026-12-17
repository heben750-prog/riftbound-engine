/**
 * Input-name aliases for the 9 Legend pairs folded by the W2g / W4x identity
 * kind "folded-duplicate").
 *
 * INPUT LAYER, plus `createGame` engine reads: Legend admission and initial Legend
 * CardInfo resolution (game.ts consumes {@link foldedAliasForLoserEntityId} in
 * `assertLegendAdmitted` and in `createPlayerState`; the winner's CardInfo is used
 * only when the loser has no Legend entry of its own).
 * These entries let a deck list that prints a folded loser's short name resolve to
 * the surviving winner entity, and let `createGame` admit a loser Legend ID whose
 * winner is a registered Legend. They are not engine registrations:
 *  - the ID is never rewritten to the winner (the player keeps the loser's
 *    `legendEntityId`, and the Legend instance keeps it as `entityId`);
 *  - no second card definition is generated for a loser, so `allCardDefinitions()`
 *    is unaffected;
 *  - deck identity is unchanged by admission.
 *
 * Consumers: deck-adapter.ts (@riftbound/compiler) and validator.ts
 * (@riftbound/deck) for name resolution; game.ts `createGame` for admission and
 * initial Legend CardInfo resolution (loser entry first, winner entry as fallback).
 * The replay read path does NOT resolve aliases: recorded replays carry resolved
 * entity IDs and stay explicit about any loser ID.
 *
 * Every entry is explicit (no printings-wide index), so each resolution is
 * auditable from this file alone.
 */

/** One folded Legend pair: the loser's accepted input names and the winner entity. */
export interface FoldedLegendAlias {
  /** Names a deck list may print for the loser. Matched after {@link foldedNameKey}. */
  readonly inputNames: readonly string[];
  /** Entity ID the loser had in the raw card snapshot (kept for audit). */
  readonly loserEntityId: string;
  /**
   * Other spellings of the same loser entity ID that legacy decks / replays carry
   * (legacy-entity-ids.ts key). Resolved to the same winner as `loserEntityId`.
   */
  readonly legacyEntityIdSpellings?: readonly string[];
  /** Canonical winner entity ID (`${cleanName}::Legend`). */
  readonly winnerEntityId: string;
}

/** Audit record: one deck-list entry resolved through a folded alias. */
export interface DeckNormalization {
  /** The name or entry as printed in the deck list. */
  readonly input: string;
  /** The winner entity ID the entry resolved to. */
  readonly resolvedEntityId: string;
  readonly reason: "folded-legend-alias";
}

export const FOLDED_LEGEND_ALIASES: readonly FoldedLegendAlias[] = [
  {
    inputNames: ["Rogue Assassin"],
    loserEntityId: "Rogue Assassin::Legend",
    winnerEntityId: "Akali Rogue Assassin::Legend",
  },
  {
    inputNames: ["Matriarch of War"],
    loserEntityId: "Matriarch of War::Legend",
    winnerEntityId: "Ambessa Matriarch of War::Legend",
  },
  {
    inputNames: ["Butcher of the Sands"],
    loserEntityId: "Butcher of the Sands::Legend",
    winnerEntityId: "Renekton Butcher of the Sands::Legend",
  },
  {
    inputNames: ["Curator of the Sands"],
    loserEntityId: "Curator of the Sands::Legend",
    winnerEntityId: "Nasus Curator of the Sands::Legend",
  },
  {
    inputNames: ["Defender of Tomorrow"],
    loserEntityId: "Defender of Tomorrow::Legend",
    winnerEntityId: "Jayce Defender of Tomorrow::Legend",
  },
  {
    inputNames: ["Eye of Twilight"],
    loserEntityId: "Eye of Twilight::Legend",
    winnerEntityId: "Shen Eye of Twilight::Legend",
  },
  {
    inputNames: ["Heart of the Tempest"],
    loserEntityId: "Heart of the Tempest::Legend",
    winnerEntityId: "Yordle Kennen Heart of the Tempest::Legend",
  },
  {
    inputNames: ["Master of Shadows"],
    loserEntityId: "Master of Shadows::Legend",
    winnerEntityId: "Zed Master of Shadows::Legend",
  },
  {
    inputNames: ["Soul's Reflection", "Soul s Reflection"],
    loserEntityId: "Soul's Reflection::Legend",
    legacyEntityIdSpellings: ["Soul s Reflection::Legend"],
    winnerEntityId: "Mel Souls Reflection::Legend",
  },
];

/** Case- and punctuation-insensitive key: "Soul's Reflection" and "Soul s Reflection" share one key. */
export function foldedNameKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

const aliasByKey = new Map<string, FoldedLegendAlias>();
for (const alias of FOLDED_LEGEND_ALIASES) {
  for (const input of alias.inputNames) aliasByKey.set(foldedNameKey(input), alias);
}

// Exact entity-ID index (no punctuation folding): the canonical loser ID and each
// legacy spelling map to the same alias. Unknown IDs are not resolved.
const aliasByLoserEntityId = new Map<string, FoldedLegendAlias>();
for (const alias of FOLDED_LEGEND_ALIASES) {
  for (const id of [alias.loserEntityId, ...(alias.legacyEntityIdSpellings ?? [])]) {
    aliasByLoserEntityId.set(id, alias);
  }
}

/** The folded alias whose input name matches `name`, or undefined. */
export function resolveFoldedLegendAlias(name: string): FoldedLegendAlias | undefined {
  return aliasByKey.get(foldedNameKey(name));
}

/**
 * The folded alias whose loser entity is `entityId` (canonical or legacy spelling),
 * or undefined. Used by card lookup so a loser ID runs the winner's definition.
 */
export function foldedAliasForLoserEntityId(entityId: string): FoldedLegendAlias | undefined {
  return aliasByLoserEntityId.get(entityId);
}
