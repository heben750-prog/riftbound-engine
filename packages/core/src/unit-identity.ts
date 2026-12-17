/**
 * Unit-type identity — leaf module (no imports).
 *
 * The engine does not denormalize printed `tags` onto `CardInstance` for real
 * cards (`CardInfo` has no tags; `CardInstance.tags` is written for tokens
 * only), so a printed restriction like "another Dragon" has to be answered
 * from the entity id, plus the instance tags when they exist.
 *
 * Lives in a leaf module so BOTH the card layer (`cards-up-to-n.ts`) and the
 * pure engine predicates (`battlefield-control.ts`) can read the same set
 * without either importing the other.
 */

/** Printed Dragon Units in the pinned snapshot. */
export const DRAGON_ENTITY_IDS: ReadonlySet<string> = Object.freeze(
  new Set<string>(
    [
      "Gentle Gemdragon", "Blazing Scorcher", "Fae Dragon", "Elder Dragon", "Ocean Drake",
      "Corrupted Dragon", "Cloud Drake", "Eclipse Dragon", "Harnessed Dragon", "Mindsplitter",
      "Kadregrin the Infernal", "Whiteflame Protector", "Raging Firebrand", "Mountain Drake",
      "Dune Drake", "Perched Grimwyrm", "Eager Drakehound", "Inviolus Vox", "Direwing",
    ].map((name) => `${name}::Unit`),
  ),
);

/** True when the entity id (or a token tag) names a Dragon. */
export function isDragonIdentity(
  entityId: string,
  unitTypes: readonly string[] = [],
): boolean {
  return unitTypes.includes("Dragon") || DRAGON_ENTITY_IDS.has(entityId);
}

/**
 * Printed Mech Units in the pinned snapshot (187.4). The 3-Might `Mech::Unit`
 * token carries the Mech tag on the instance, so the tag check below covers
 * tokens; this set covers printed Mechs whose CardLookup omits tags.
 */
export const MECH_ENTITY_IDS: ReadonlySet<string> = Object.freeze(
  new Set<string>([
    "Breakneck Mech::Unit",
    "Mega Mech::Unit",
    // 187.4 — 3-Might Mech unit token body.
    "Mech::Unit",
  ]),
);

/** True when the entity id (or a token tag) names a Mech (187.4). */
export function isMechIdentity(
  entityId: string,
  unitTypes: readonly string[] = [],
): boolean {
  return unitTypes.includes("Mech") || MECH_ENTITY_IDS.has(entityId);
}
