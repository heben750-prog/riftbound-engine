/**
 * Execution scope identity (hash contract 2026-11-17, layer 2).
 *
 * `executionScopeId` answers one question: "which DECLARED implementation of the entities
 * this game actually used did it run on?" It is a sha256 over, for each used entity in
 * `entityId` order: the stable id plus the declared version contract of its binding
 * (`executionMode`, `implementationVersion`, `rulesRevisionId`).
 *
 * Deliberately EXCLUDED (and why):
 *  - `function.toString()` / bundler output (`__vite_ssr_import_N__`, minified names): the
 *    same rules must give the same id in vitest, in a build, or under node directly.
 *  - `definitionHash`: it is derived from function source text (see compiled-execution.ts
 *    `definitionData`), so it is exactly the packaging-sensitive value this layer must avoid.
 *  - global registry / registration order / import order: only the used entities contribute,
 *    and they are sorted. An unrelated registered card therefore cannot move the id.
 *  - the full `executionConfig` / `configId`: that is the global registry and moves with any
 *    unrelated registration by design (see configid-baseline-diagnostic.test.ts).
 *
 * LIMITATION (must be read with the id, not around it):
 *   If someone changes a handler's or IR's BEHAVIOUR but does not bump the declared
 *   `implementationVersion` (see `DECLARED_IMPLEMENTATION_VERSIONS`), this id does NOT change.
 *   The scope id detects declared version changes only. It does NOT automatically identify
 *   all semantic changes. Behavioural drift is caught by `semanticStateHash` on real games
 *   (finalSemanticHash) and by targeted rule tests — not by this id.
 */
import { createHash } from "node:crypto";
import type { ExecutionConfiguration } from "./compiled-execution.js";
import { foldedAliasForLoserEntityId } from "./folded-name-aliases.js";
import { identicalLegendPrintingBase } from "./legend-printing-ids.js";
import { stableStringify } from "./rng.js";
import { isTokenEntity } from "./tokens.js";
import type { GameState } from "./types.js";

const EXECUTION_SCOPE_SCHEMA_VERSION = 1;

/** Keys whose string values name a card/token entity used by the game (state fields, not debug text). */
const ENTITY_KEYS: ReadonlySet<string> = new Set(["entityId", "cardEntityId", "legendEntityId", "championEntityId"]);

/**
 * Add every entityId the state references (zones, battlefields, chain items, legends) into `into`.
 * `executionConfig` is skipped (it is the registry, not the game). Called once per visited state,
 * so an entity that was only briefly on the chain or a Battlefield (e.g. a token that later ceased)
 * is still part of the game's scope.
 */
export function collectUsedEntityIds(state: GameState, into: Set<string>): void {
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const child of value) visit(child);
      return;
    }
    if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        if (key === "executionConfig") continue;
        if (ENTITY_KEYS.has(key) && typeof child === "string") into.add(child);
        else visit(child);
      }
    }
  };
  visit(state);
}

export interface ExecutionScopeEntry {
  readonly entityId: string;
  /** "bound": a card with an execution binding; "token": a token spec (no card binding); "unversioned": neither. */
  readonly kind: "bound" | "token" | "unversioned";
  readonly rulesRevisionId?: string;
  readonly executionMode?: string;
  readonly implementationVersion?: string;
}

/**
 * The declared, packaging-independent description of the used entities. Exposed for reports and
 * for tests; `executionScopeId` is its hash. Unknown ids are recorded as "unversioned", never
 * dropped (failure explicit): the engine itself refuses to play an unhandled card.
 */
export function executionScopeEntries(
  config: ExecutionConfiguration,
  entityIds: Iterable<string>,
): ExecutionScopeEntry[] {
  const bindingByEntity = new Map(config.bindings.map((b) => [b.entityId, b] as const));
  const unique = [...new Set(entityIds)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return unique.map((entityId): ExecutionScopeEntry => {
    // Reviewed printings and folded Legends share the base/winner binding (mirrors executionBindingFor).
    const bindingEntityId = bindingByEntity.has(entityId)
      ? entityId
      : identicalLegendPrintingBase(entityId) ?? foldedAliasForLoserEntityId(entityId)?.winnerEntityId ?? entityId;
    const binding = bindingByEntity.get(bindingEntityId);
    if (binding) {
      return {
        entityId,
        kind: "bound",
        rulesRevisionId: binding.rulesRevisionId,
        executionMode: binding.executionMode,
        implementationVersion: binding.implementationVersion,
      };
    }
    if (isTokenEntity(entityId)) return {entityId, kind: "token"};
    return {entityId, kind: "unversioned"};
  });
}

/**
 * sha256 over the declared scope of the entities this game used. Same rules + same declared
 * versions → same id, regardless of registry size, registration order or bundler.
 */
export function executionScopeId(config: ExecutionConfiguration, entityIds: Iterable<string>): string {
  const entries = executionScopeEntries(config, entityIds);
  return createHash("sha256")
    .update(stableStringify({schemaVersion: EXECUTION_SCOPE_SCHEMA_VERSION, entries}))
    .digest("hex");
}
