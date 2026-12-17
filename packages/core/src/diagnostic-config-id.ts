/**
 * Diagnostic-only derived identity for one game's card/token set.
 *
 * NOT an execution selector: it is never read by createGame, restore, the
 * legal-action gate, or the semantic hash. Reports and drift checks may use it
 * to ask "did the cards this game actually uses change?" without the answer
 * being disturbed by unrelated global registrations (which do move the full
 * `ExecutionConfiguration.configId`).
 *
 * Inputs are explicit: the caller names the deck entities and the token
 * entities. Deck entities are resolved against the game's own locked
 * `executionConfig` snapshot (not the global registry); token entities are
 * resolved against the static token spec tables, only for the IDs listed.
 */
import { createHash } from "node:crypto";
import type { ExecutionConfiguration } from "./compiled-execution.js";
import { stableStringify } from "./rng.js";
import { NON_UNIT_TOKEN_SPECS, TOKEN_SPECS } from "./tokens.js";

export interface DiagnosticConfigInput {
  /** Entity IDs of the cards in this game's decks (any order, duplicates ignored). */
  readonly deckEntityIds: readonly string[];
  /** Entity IDs of the tokens this game is known to create (any order, duplicates ignored). */
  readonly tokenEntityIds: readonly string[];
}

const DIAGNOSTIC_SCHEMA_VERSION = 1;
const sha256 = (value: unknown): string => createHash("sha256").update(stableStringify(value)).digest("hex");
const hasOwn = (table: object, key: string): boolean => Object.prototype.hasOwnProperty.call(table, key);

/**
 * Derive the diagnostic identity. Order and duplicates in the input do not
 * change the result; an ID with no snapshot binding or token spec throws
 * rather than being silently dropped (failure explicit, 失败显式化).
 */
export function diagnosticConfigId(config: ExecutionConfiguration, input: DiagnosticConfigInput): string {
  const deckIds = [...new Set(input.deckEntityIds)].sort();
  const tokenIds = [...new Set(input.tokenEntityIds)].sort();
  const bindingByEntity = new Map(config.bindings.map((binding) => [binding.entityId, binding]));

  const deckBindings = deckIds.map((entityId) => {
    const binding = bindingByEntity.get(entityId);
    if (!binding) throw new Error(`Diagnostic config id: no execution binding for deck entity ${entityId}`);
    return {
      entityId,
      definitionHash: binding.definitionHash,
      effectHash: binding.effectHash,
      executionMode: binding.executionMode,
    };
  });

  const tokenSpecs = tokenIds.map((entityId) => {
    const spec = hasOwn(TOKEN_SPECS, entityId)
      ? TOKEN_SPECS[entityId]
      : hasOwn(NON_UNIT_TOKEN_SPECS, entityId) ? NON_UNIT_TOKEN_SPECS[entityId] : undefined;
    if (!spec) throw new Error(`Diagnostic config id: no token spec for ${entityId}`);
    return {entityId, specHash: sha256(spec)};
  });

  return sha256({
    schemaVersion: DIAGNOSTIC_SCHEMA_VERSION,
    engineVersion: config.engineVersion,
    rulesVersion: config.rulesVersion,
    deckBindings,
    tokenSpecs,
  });
}
