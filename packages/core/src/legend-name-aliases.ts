/**
 * Legend name aliases for the deck adapter (LEGEND-ALIAS, 20261119 deck acquisition).
 *
 * Three tournament lists print a Legend under a name the card snapshot does not carry verbatim:
 *  - "Champion, Subtitle" written in full while the snapshot holds only the subtitle or another form;
 *  - or the subtitle alone. The Legend itself is in the snapshot; only the printed-name form differs.
 * Each entry maps one exact printed name to one Legend entity of the snapshot.
 *
 * Location: @riftbound/core, because both consumers (resolveDeckList in @riftbound/compiler and validateDeck in
 * @riftbound/deck) depend on core and deck does not depend on compiler. The table is pure data (no dependencies).
 *
 * Rules (enforced by resolveDeckList in deck-adapter.ts and by resolveEntry in deck validator.ts):
 *  - legend slot only. The target must be an entity of type "Legend" in the snapshot. The table holds
 *    entityIds, not names, so a Unit or Gear with the same display name is never a candidate.
 *  - exact string match on the printed name. No punctuation folding, no edit distance, no prefix or substring.
 *  - the strict name tiers must not find a different entity for the same name (that would be a conflict and fails).
 *  - when the list carries a printed number (card_no), it must be a printing of the target, otherwise it fails.
 *  - when the list carries no printed number, the table's single target decides (one name, one entity).
 *  - the table never changes a canonical entry, an entity name, or an entityId. It only redirects the lookup.
 *
 *  - "Ekko, Boy Who Shattered Time" → "Boy Who Shattered Time::Legend". Printings: rad-139-167 (RAD 139),
 *    rad-168-167 (RAD 168), both on this one entity. The list prints RAD-139/167.
 *  - "Kennen, Heart of the Tempest" → "Yordle Kennen Heart of the Tempest::Legend". Printing: ven-155-166 (VEN 155).
 *    VEN 155 is also held by "Heart of the Tempest::Legend", which FOLDED_LEGEND_ALIASES (core) names as the loser
 *    whose winner is this entity. Folding leaves one entity for this printing, so the target is determined. The list
 *    prints VEN-155/246.
 *  - "Riven, The Exile" → "The Exile::Legend". Printings: rad-149-167 (RAD 149), rad-173-167 (RAD 173), both on this
 *    one entity. The list prints RAD-149/167.
 *
 * No entry is UNCERTAIN: each target is the only candidate left after the rules above.
 */

/** One printed Legend name and the snapshot Legend entity it denotes. */
export interface LegendNameAlias {
  /** The Legend name exactly as a deck list prints it (exact match). */
  readonly printedName: string;
  /** Entity ID of the snapshot Legend (type "Legend"). */
  readonly targetEntityId: string;
  /** Printing evidence for audit (see the file header). Not used for matching. */
  readonly evidence: string;
}

export const LEGEND_NAME_ALIASES: readonly LegendNameAlias[] = Object.freeze([
  {
    printedName: "Ekko, Boy Who Shattered Time",
    targetEntityId: "Boy Who Shattered Time::Legend",
    evidence: "rad-139-167 (RAD 139), rad-168-167 (RAD 168); list prints RAD-139/167",
  },
  {
    printedName: "Kennen, Heart of the Tempest",
    targetEntityId: "Yordle Kennen Heart of the Tempest::Legend",
    evidence: "ven-155-166 (VEN 155); VEN 155 is shared with the folded loser Heart of the Tempest::Legend; list prints VEN-155/246",
  },
  {
    printedName: "Riven, The Exile",
    targetEntityId: "The Exile::Legend",
    evidence: "rad-149-167 (RAD 149), rad-173-167 (RAD 173); list prints RAD-149/167",
  },
]);

/** Exact lookup of a printed Legend name. Returns undefined when the name has no alias. */
export function findLegendNameAlias(
  printedName: string,
  aliases: readonly LegendNameAlias[] = LEGEND_NAME_ALIASES,
): LegendNameAlias | undefined {
  const hits = aliases.filter((a) => a.printedName === printedName);
  if (hits.length > 1) throw new Error(`legend-name alias "${printedName}" is listed ${hits.length} times`);
  return hits[0];
}
