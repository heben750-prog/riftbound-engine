/** Immutable, serializable execution selection owned by one game. */
import { createHash } from "node:crypto";
import { allCardDefinitions, allRadCardDefinitions, getCardDefinition, registryView, type CardDefinition } from "./carddefs.js";
import type { CompiledCardEffect } from "./compiled-ir.js";
import { validateCompiledEffect } from "./instruction-validator.js";
import { EXECUTION_TABLE_SOURCES, type ExecutionTableSource } from "./execution-table-sources.js";
import { UnsupportedCard } from "./effects.js";
import { stableStringify } from "./rng.js";
import type { GameState } from "./types.js";
import { VERSIONS } from "./version.js";
// Preserve dependency traversal: replacement registration order is fingerprinted.
import { activatedAbilitiesOf } from "./activated.js";

export interface ExecutionBinding {
  readonly bindingId: string;
  readonly entityId: string;
  readonly rulesRevisionId: string;
  readonly executionMode: "verified-handler" | "compiled-ast";
  readonly implementationVersion: string;
  readonly effectHash: string;
  readonly definitionHash: string;
  readonly effect?: CompiledCardEffect;
}
interface ExecutionConfigurationBase {
  readonly configId: string;
  readonly engineVersion: string;
  readonly rulesVersion: string;
  readonly bindings: readonly ExecutionBinding[];
}
/** Legacy: bindings only. Restorable, but its module-level tables are NOT verified. */
export interface ExecutionConfigurationV1 extends ExecutionConfigurationBase {
  readonly schemaVersion: 1;
}
/** Bindings + table content hashes (table name → sha256). `configId` covers `tables`. */
export interface ExecutionConfigurationV2 extends ExecutionConfigurationBase {
  readonly schemaVersion: 2;
  readonly tables: Readonly<Record<string, string>>;
}
export type ExecutionConfiguration = ExecutionConfigurationV1 | ExecutionConfigurationV2;

const hash = (value: unknown): string => createHash("sha256").update(stableStringify(value)).digest("hex");
// Validation cache only, never a game selection or mutable implementation directory.
const validated = new WeakSet<ExecutionConfiguration>();
const revision = (def: CardDefinition): string => def.rulesRevisionId ?? `${def.entityId}#rev0`;
const implementation = (mode: ExecutionBinding["executionMode"]): string =>
  `${mode === "compiled-ast" ? "ir-v1" : "handler-v1"}@${VERSIONS.ENGINE_VERSION}`;

/**
 * Declared implementation-version contract (hash contract 2026-11-17, layer 2).
 *
 * A card's binding `implementationVersion` defaults to the mode+engine string above. When the
 * owner changes a card's handler/IR behaviour and wants that change to be visible to the
 * execution scope (`executionScopeId`, execution-scope.ts), the change is DECLARED here:
 * `entityId -> version`. The declared value is written into the binding, so it moves that
 * binding's `bindingId` and the configuration `configId`, and it is re-derived identically at
 * restore (fail-closed: a stored binding that disagrees with the declaration is refused).
 *
 * This is a declaration, not detection. A behaviour change WITHOUT a declared bump is invisible
 * to the scope; it is caught only by `semanticStateHash` on real games and by targeted rule tests.
 * Populated by reviewed changes to handler semantics.
 */
export const DECLARED_IMPLEMENTATION_VERSIONS: Map<string, string> = new Map([
  ["Trifarian Captain::Unit", "captain-random-recycle-v2"],
]);

/**
 * Descriptive metadata keys excluded from the execution fingerprint. Adding a
 * key here declares "changing it is not an execution-semantic change"; the set
 * is pinned by tests so the escape surface stays closed.
 */
export const NON_SEMANTIC_DEFINITION_KEYS: ReadonlySet<string> = new Set(["supportNotes"]);

// Include target predicates and resolve functions, not only JSON card fields.
function definitionData(value: unknown): unknown {
  if (typeof value === "function") return value.toString();
  if (Array.isArray(value)) return value.map(definitionData);
  if (value && typeof value === "object") return Object.fromEntries(
    Object.entries(value)
      .filter(([key, child]) =>
        !NON_SEMANTIC_DEFINITION_KEYS.has(key) &&
        // M2 — the `keyword: "deathknell"` tag on a TriggeredAbilityDefinition is
        // read only by triggers.ts (extra-trigger multiplier). It is excluded
        // here so pre-existing Deathknell cards keep their definitionHash /
        // bindingId (and every Golden replay hash) byte-identical.
        !(key === "keyword" && child === "deathknell"))
      .map(([key, child]) => [key, definitionData(child)]),
  );
  return value;
}
/** The definitionHash `makeBinding` records for a definition. Pure; used for registry fingerprints. */
export function definitionHashOf(def: CardDefinition): string {
  return hash(definitionData(def));
}
function freezeDeep<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
}
/**
 * B5 — the compiled IR has no control-change instruction (188). Possession and
 * Conscription therefore run ONLY through their verified handlers; a compiled
 * binding for either is refused explicitly instead of silently simplified.
 */
const IR_UNSUPPORTED_CONTROL_ENTITIES: ReadonlySet<string> = new Set(["Possession::Spell", "Conscription::Spell"]);

function makeBinding(def: CardDefinition, effect?: CompiledCardEffect): ExecutionBinding {
  if (def.registrationOnly) throw new UnsupportedCard(def.entityId, def.registrationOnly.status);
  if (effect && IR_UNSUPPORTED_CONTROL_ENTITIES.has(def.entityId)) {
    throw new UnsupportedCard(def.entityId, "control change (188) has no compiled IR instruction; use the verified handler");
  }
  if (effect) {
    const validation = validateCompiledEffect(effect);
    if (!validation.ok) throw new Error(`Invalid compiled effect: ${validation.errors.map((e) => e.message).join("; ")}`);
    if (effect.entityId !== def.entityId || effect.rulesRevisionId !== revision(def)) {
      throw new Error(`Execution rules revision/entity mismatch: ${def.entityId}`);
    }
  }
  const mode = effect ? "compiled-ast" : "verified-handler";
  const definitionHash = hash(definitionData(def));
  const data = {
    entityId: def.entityId, rulesRevisionId: revision(def), executionMode: mode,
    implementationVersion: DECLARED_IMPLEMENTATION_VERSIONS.get(def.entityId) ?? implementation(mode),
    effectHash: effect ? hash(effect) : definitionHash, definitionHash,
    ...(effect ? {effect} : {}),
  } as const;
  return {...data, bindingId: hash(data)};
}

/** Table name → sha256 of its normalised content. */
export type ExecutionTableHashes = Readonly<Record<string, string>>;

/**
 * Content hash of one table. Keyed tables are sorted by key (registration order
 * is irrelevant); ordered tables keep their dispatch order (it is semantic).
 * Values use the same normalisation as `definitionData`; an empty table hashes
 * to a constant.
 */
function tableHash(source: ExecutionTableSource, boundEntities?: ReadonlySet<string>): string {
  const entries = source.read();
  const items = source.name === "activatedAbilities" && boundEntities
    ? entries.filter(entry => !Array.isArray(entry) || boundEntities.has(entry[0]) || !getCardDefinition(entry[0])?.deckScopedBinding)
    : entries;
  if (source.shape === "ordered") return hash(items.map(definitionData));
  const pairs = items.map((item) => {
    if (!Array.isArray(item) || item.length !== 2 || typeof item[0] !== "string") {
      throw new Error(`Execution table ${source.name}: keyed entries must be [string, value] pairs`);
    }
    return item as unknown as readonly [string, unknown];
  });
  const sorted = [...pairs].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]![0] === sorted[i - 1]![0]) throw new Error(`Execution table ${source.name}: duplicate key ${sorted[i]![0]}`);
  }
  return hash(sorted.map(([key, value]) => [key, definitionData(value)]));
}

/** Hash every table in `sources` (default: the registered behaviour tables). */
export function computeTableHashes(sources: readonly ExecutionTableSource[] = EXECUTION_TABLE_SOURCES, boundEntities?: ReadonlySet<string>): ExecutionTableHashes {
  const out: Record<string, string> = {};
  for (const source of sources) {
    if (Object.prototype.hasOwnProperty.call(out, source.name)) throw new Error(`Duplicate execution table: ${source.name}`);
    out[source.name] = tableHash(source, boundEntities);
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** Schema v2 restore check: every table must match, names both ways. Failure names the table. */
function verifyTables(stored: unknown, boundEntities: ReadonlySet<string>): void {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) {
    throw new Error("Execution configuration schemaVersion 2 requires a tables object");
  }
  const record = stored as Record<string, unknown>;
  const current = computeTableHashes(EXECUTION_TABLE_SOURCES, boundEntities);
  const names = [...new Set([...Object.keys(current), ...Object.keys(record)])].sort();
  for (const name of names) {
    const expected = Object.prototype.hasOwnProperty.call(record, name) ? record[name] : undefined;
    const actual = Object.prototype.hasOwnProperty.call(current, name) ? current[name] : undefined;
    if (expected !== actual) {
      throw new Error(`Execution table drift: ${name} (stored ${String(expected ?? "absent")}, current ${String(actual ?? "absent")})`);
    }
  }
}

/** Empty input explicitly snapshots the default handler path for this game. */
export function createExecutionConfiguration(effects: readonly CompiledCardEffect[] = [], deckEntities?: ReadonlySet<string>): ExecutionConfiguration {
  const copies = structuredClone(effects);
  const selected = new Map<string, CompiledCardEffect>();
  for (const effect of copies) {
    const definition = getCardDefinition(effect.entityId);
    if (!definition) throw new Error(`Unknown execution entity: ${effect.entityId}`);
    if (definition.registrationOnly) throw new UnsupportedCard(effect.entityId, definition.registrationOnly.status);
    if (selected.has(effect.entityId)) throw new Error(`Duplicate execution binding: ${effect.entityId}`);
    selected.set(effect.entityId, effect);
  }
  const activatedBattlefields = registryView("battlefield").filter(def => activatedAbilitiesOf(def.entityId).length > 0);
  const bindings = [...allCardDefinitions(), ...allRadCardDefinitions(), ...activatedBattlefields]
    .filter(def => !def.registrationOnly)
    .filter(def => !def.deckScopedBinding || !deckEntities || deckEntities.has(def.entityId) || selected.has(def.entityId))
    .sort((a, b) => a.entityId.localeCompare(b.entityId))
    .map((def) => makeBinding(def, selected.get(def.entityId)));
  const data = {
    schemaVersion: 2 as const, engineVersion: VERSIONS.ENGINE_VERSION, rulesVersion: VERSIONS.RULES_VERSION,
    tables: computeTableHashes(EXECUTION_TABLE_SOURCES, new Set(bindings.map(binding => binding.entityId))), bindings,
  };
  const config = freezeDeep({...data, configId: hash(data)});
  validated.add(config);
  return config;
}

/**
 * Verify serialized replay metadata against the available implementation.
 * schemaVersion 2 also verifies every module-level table (throws naming the
 * drifted table). schemaVersion 1 restores without table verification and is
 * recorded as such (see `executionTablesUnverified`); its input is never rewritten.
 */
export function restoreExecutionConfiguration(input: ExecutionConfiguration): ExecutionConfiguration {
  if (!input || (input.schemaVersion !== 1 && input.schemaVersion !== 2) || !Array.isArray(input.bindings) ||
      input.engineVersion !== VERSIONS.ENGINE_VERSION || input.rulesVersion !== VERSIONS.RULES_VERSION) {
    throw new Error("Invalid execution configuration version");
  }
  const seen = new Set<string>();
  for (const binding of input.bindings) {
    const def = getCardDefinition(binding.entityId);
    if (!def || seen.has(binding.entityId)) throw new Error("Invalid execution binding entity");
    seen.add(binding.entityId);
    if (binding.executionMode !== "verified-handler" && binding.executionMode !== "compiled-ast") throw new Error("Invalid execution mode");
    if ((binding.executionMode === "compiled-ast") !== Boolean(binding.effect)) throw new Error("Missing/unexpected execution effect");
    const expected = makeBinding(def, binding.effect);
    if (stableStringify(binding) !== stableStringify(expected)) throw new Error(`Execution binding/revision/hash mismatch: ${binding.entityId}`);
  }
  if (input.schemaVersion === 2) verifyTables(input.tables, seen);
  const {configId, ...data} = input;
  if (hash(data) !== configId) throw new Error("Execution configuration hash mismatch");
  const config = freezeDeep(structuredClone(input));
  validated.add(config);
  return config;
}

/**
 * Fail-closed (ADJ-6): true unless this exact object is a schemaVersion 2 configuration that has
 * passed validation in this process (table hashes verified at restore or creation). A raw v1 object,
 * or any object not yet validated, reports unverified. Derived from `validated`; nothing is stored on
 * the configuration, so v1 inputs are never mutated.
 */
export function executionTablesUnverified(config: ExecutionConfiguration): boolean {
  return !(config.schemaVersion === 2 && validated.has(config));
}

function validatedConfiguration(config: ExecutionConfiguration): ExecutionConfiguration {
  return validated.has(config) ? config : restoreExecutionConfiguration(config);
}

/** structuredClone drops frozen descriptors; every action reattaches the frozen config. */
export function lockExecutionConfiguration(state: GameState, config: ExecutionConfiguration): GameState {
  const locked = validatedConfiguration(config);
  Object.defineProperty(state, "executionConfig", {value: locked, enumerable: true, writable: false, configurable: false});
  return state;
}
export function executionBindingFor(state: GameState, entityId: string, expectedId?: string): ExecutionBinding {
  if (!state.executionConfig) throw new Error("Legacy state has no execution configuration; recreate explicitly with the default handler configuration");
  const config = validatedConfiguration(state.executionConfig);
  // X2: a folded Legend loser id is bound through its winner's binding (the loser instance keeps its id; the table is keyed by the winner definition).
  const def = getCardDefinition(entityId);
  const bindingEntityId = config.bindings.some((b) => b.entityId === entityId)
    ? entityId
    : def?.entityId ?? entityId;
  const binding = config.bindings.find((b) => b.entityId === bindingEntityId);
  if (!binding || (expectedId !== undefined && binding.bindingId !== expectedId)) throw new Error(`Execution binding mismatch: ${entityId}`);
  if (!def || hash(definitionData(def)) !== binding.definitionHash) throw new Error(`Execution definition/version changed: ${entityId}`);
  return binding;
}
