/**
 * TRANSITIONAL whitelist (NOT a permanent alias): engine entityIds registered
 * before the canonical-1110 gate whose punctuation differs from the canonical
 * accepted as-is by registration; no silent resolution to the canonical id.
 * Remove an entry once the card's id is corrected. Count: 9 (measured from the
 * registry after cards-real + registerRadCardDefinitions at baseline fc87c3a).
 * W2g (D2 Legend fold): +9 "folded-duplicate" entries (Legend loser ids folded into canonical winners);
 * total 18. W4x (2026-11-13): the 2 loser ids that were still engine-registered (Eye of Twilight::Legend, Master of Shadows::Legend) are retired; the remaining 7 loser ids are not registered either. All 9 entries are now input aliases (deck/loader name resolution) + createGame admission/CardInfo fallback; not engine registrations. The registration gate is NOT widened.
 *
 * Every entry carries an explicit mapping, no vague reasons:
 *  - "punctuation-fold": the legacy id equals `target` after dropping all
 *    non-alphanumeric characters from the name part (apostrophe / hyphen / comma
 *    differences only), and `target` is in canonical-1110. Verified by
 *    packages/core/tests/legacy-entity-ids-mapping.test.ts.
 *  - "pending-migration": no canonical id exists to map to; carries a migration
 *    item id plus the evidence. Verified by the same test.
 *  - "folded-duplicate": the legacy id is a Legend rules entity folded into `target` by the
 *    `target` must be canonical and list the legacy id in its mergedEntityIds. Verified by the same test.
 */
export type LegacyMapping =
  | { readonly kind: "punctuation-fold"; readonly target: string; readonly note: string }
  | { readonly kind: "folded-duplicate"; readonly target: string; readonly note: string }
  | {
      readonly kind: "pending-migration";
      readonly migrationItem: string;
      readonly foldedCandidate: string;
      readonly evidence: string;
    };

export const LEGACY_ENTITY_ID_MAPPINGS: Readonly<Record<string, LegacyMapping>> = {
  "Grove of the God-Willow::Battlefield": {
    kind: "punctuation-fold",
    target: "Grove of the God Willow::Battlefield",
    note: "hyphen is a separator in canonical",
  },
  "Hunters' Circle::Battlefield": {
    kind: "punctuation-fold",
    target: "Hunters Circle::Battlefield",
    note: "trailing apostrophe dropped in canonical",
  },
  "Protector's Shield::Gear": {
    kind: "punctuation-fold",
    target: "Protector s Shield::Gear",
    note: "apostrophe -> space in canonical",
  },
  "Reaver's Row::Battlefield": {
    kind: "punctuation-fold",
    target: "Reavers Row::Battlefield",
    note: "apostrophe dropped in canonical",
  },
  "The Waters' Wage::Spell": {
    kind: "punctuation-fold",
    target: "The Waters Wage::Spell",
    note: "trailing apostrophe dropped in canonical",
  },
  "Rogue Assassin::Legend": {
    kind: "folded-duplicate",
    target: "Akali Rogue Assassin::Legend",
    note: "W2g D2 fold: same printings (shared riftboundId); loser rules entity folded into the full-name winner",
  },
  "Matriarch of War::Legend": {
    kind: "folded-duplicate",
    target: "Ambessa Matriarch of War::Legend",
    note: "W2g D2 fold: same printings (shared riftboundId); loser rules entity folded into the full-name winner",
  },
  "Butcher of the Sands::Legend": {
    kind: "folded-duplicate",
    target: "Renekton Butcher of the Sands::Legend",
    note: "W2g D2 fold: same printings (shared riftboundId); loser rules entity folded into the full-name winner",
  },
  "Curator of the Sands::Legend": {
    kind: "folded-duplicate",
    target: "Nasus Curator of the Sands::Legend",
    note: "W2g D2 fold: same printings (shared riftboundId); loser rules entity folded into the full-name winner",
  },
  "Defender of Tomorrow::Legend": {
    kind: "folded-duplicate",
    target: "Jayce Defender of Tomorrow::Legend",
    note: "W2g D2 fold: same printings (shared riftboundId); loser rules entity folded into the full-name winner",
  },
  "Eye of Twilight::Legend": {
    kind: "folded-duplicate",
    target: "Shen Eye of Twilight::Legend",
    note: "W2g D2 fold: same printings (shared riftboundId); loser rules entity folded into the full-name winner",
  },
  "Heart of the Tempest::Legend": {
    kind: "folded-duplicate",
    target: "Yordle Kennen Heart of the Tempest::Legend",
    note: "W2g D2 fold: same printings (shared riftboundId); loser rules entity folded into the full-name winner",
  },
  "Master of Shadows::Legend": {
    kind: "folded-duplicate",
    target: "Zed Master of Shadows::Legend",
    note: "W2g D2 fold: same printings (shared riftboundId); loser rules entity folded into the full-name winner",
  },
  "Soul s Reflection::Legend": {
    kind: "folded-duplicate",
    target: "Mel Souls Reflection::Legend",
    note: "W2g D2 fold: same printings (shared riftboundId); loser rules entity folded into the full-name winner",
  },
};

export const LEGACY_ENTITY_IDS: ReadonlySet<string> = new Set<string>(
  Object.keys(LEGACY_ENTITY_ID_MAPPINGS),
);

/**
 * BLOCKER-BATCH-3 identity align (An Offer You Can't Refuse): the engine id moved from the
 * apostrophe spelling to the canonical-1110 no-apostrophe id. This table is a READ-SIDE
 * definition alias only, so Replay/artifacts that still carry the legacy id resolve through
 * `getCardDefinition` (carddefs.ts `lookup`). It is NOT a registration whitelist entry
 * (`isRegistrableEntityId` ignores it), creates no second definition, and never rewrites the
 * instance's entityId. Exact key only; no fuzzy matching.
 */
export const LEGACY_DEFINITION_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  "Jax Unmatched Alternate Art::Unit": "Jax Unmatched::Unit",
  "An Offer You Can't Refuse::Spell": "An Offer You Can t Refuse::Spell",
  "Protector s Shield::Gear": "Protector's Shield::Gear",
  "K'Sante Courageous::Unit": "K'Sante, Courageous::Unit",
  "Reaver's Row::Battlefield": "Reavers Row::Battlefield",
  "Hunters' Circle::Battlefield": "Hunters Circle::Battlefield",
  "Heisho, Shell of the World::Battlefield": "Heisho Shell of the World::Battlefield",
  "Masa, Crashing Thunder::Unit": "Masa Crashing Thunder::Unit",
  "Ambessa, The Wolf::Unit": "Ambessa The Wolf::Unit",
  "Kayle, Justified::Unit": "Kayle Justified::Unit",
  "Renekton, Brute::Unit": "Renekton Brute::Unit",
  "Swain, Visionary::Unit": "Swain Visionary::Unit",
  "Tail-Cloaked Matriarch::Unit": "Tail Cloaked Matriarch::Unit",
  "Ahri Confident::Unit": "Ahri::Unit",
  "Akali Brash::Unit": "Akali::Unit",
  "Neeko Blending In::Unit": "Neeko::Unit",
  "Evelynn Consuming::Unit": "Evelynn::Unit",
  "For Demacia::Spell": "For Demacia!::Spell",
  "Graves Blasting Through::Unit": "Graves::Unit",
  "Ziggs Short Fused::Unit": "Ziggs::Unit",
});
