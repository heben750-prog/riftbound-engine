/**
 * Tag-scoped continuous keyword grant (G1-B, Rumble Mechanized Menace).
 *
 * "Your Mechs have [Shield]." is a static ability that grants a keyword to every
 * Unit that matches a predicate, not only to its own printed card. The per-entity
 * registry in effects.ts (`registerContinuousKeywordGrant`) cannot express this,
 * so this leaf module holds the predicate-scoped grants and effects.ts reads them
 * in `hasKeyword` and `grantedKeywordInstances`.
 *
 * Pure registry: no state, no RNG. `appliesTo` is a live read over the current
 * GameState, so the grant ends the moment its source or the tag condition stops
 * holding (no bookkeeping). Idempotent by `sourceEntityId` + keyword list.
 *
 * Leaf module: imports only types, so effects.ts can depend on it without a cycle.
 */
import type { CardInstance, GameState } from "./types.js";

export interface TaggedKeywordGrant {
  /** entityId of the printed static ability's source card. */
  readonly sourceEntityId: string;
  /** Keywords granted to every matching Unit while the source is active. */
  readonly keywords: readonly string[];
  readonly scope?: "everywhere";
  readonly onlyIfMissing?: boolean;
  /** Physical sources for triggered keywords. Passive grants may return a count or predicate. */
  readonly appliesTo: (state: GameState, unit: CardInstance) => CardInstance[] | boolean | number;
}

const taggedGrants: TaggedKeywordGrant[] = [];

/** Register a tag-scoped grant (idempotent on sourceEntityId + keywords). */
export function registerTaggedKeywordGrant(grant: TaggedKeywordGrant): void {
  if (grant.keywords.length === 0) {
    throw new Error("registerTaggedKeywordGrant: at least one keyword is required");
  }
  const key = grant.keywords.join(",").toLowerCase();
  if (taggedGrants.some((g) => g.sourceEntityId === grant.sourceEntityId && g.keywords.join(",").toLowerCase() === key)) {
    return;
  }
  taggedGrants.push(grant);
}

/** Every registered tag-scoped grant (read-only view, registration order). */
export function taggedKeywordGrants(): readonly TaggedKeywordGrant[] {
  return taggedGrants;
}

export function forEachTaggedKeyword(
  state: GameState, card: CardInstance, matches: (keyword: string) => boolean,
  visit: (keyword: string, sourceInstanceId: string | undefined, onlyIfMissing?: boolean) => void,
): void {
  if (card.hidden) return;
  const onBoard = card.zone === "base" || card.zone === "battlefield";
  for (const grant of taggedGrants) {
    if ((!onBoard && grant.scope !== "everywhere") || !grant.keywords.some(matches)) continue;
    const sources = grant.appliesTo(state, card);
    const count = Array.isArray(sources) ? sources.length : Number(sources);
    const keywords = grant.keywords.filter(matches);
    for (let index = 0; index < count; index++) {
      for (const keyword of keywords) visit(keyword, Array.isArray(sources) ? sources[index]!.instanceId : undefined, grant.onlyIfMissing);
      if (grant.onlyIfMissing) break;
    }
  }
}

export function taggedKeywordsFor(
  state: GameState, card: CardInstance, matches: (keyword: string) => boolean, ifMissing?: string[],
): string[] {
  const keywords: string[] = [];
  forEachTaggedKeyword(state, card, matches, (keyword, _source, missing) => (missing ? ifMissing : keywords)?.push(keyword));
  return keywords;
}
