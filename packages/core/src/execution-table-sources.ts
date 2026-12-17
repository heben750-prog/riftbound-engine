/**
 * Behaviour-bearing module-level tables that are NOT carried by
 * `ExecutionBinding` (schemaVersion 2 fingerprint, ADJ-1.6).
 *
 * Every table listed here is hashed into `ExecutionConfiguration.tables` and
 * therefore into `configId`. A table can change engine behaviour through
 * registration alone, so it must be fingerprinted; otherwise a drifted
 * implementation could still restore against an old configId.
 *
 * Each source names the module-level container it reads (`declaration`,
 * "file.ts:IDENT"). The source-scan test in
 * `packages/core/tests/execution-tables.test.ts` fails when a module-level
 * `new Map/Set/WeakMap/WeakSet` or `[]` container is neither listed here nor in
 * `EXECUTION_TABLE_EXEMPTIONS` with a reason. Adding a new behaviour table
 * therefore requires an explicit decision.
 *
 * Shapes:
 *  - "keyed"   : `read()` returns `[key, value]` pairs; hashing sorts by key, so
 *                insertion order does not matter. Sets are `[id, null]`.
 *  - "ordered" : `read()` returns items in dispatch order; order IS hashed,
 *                because reordering dispatch changes behaviour.
 *
 * Hashed values go through the same normalisation as `definitionData`
 * (functions via `toString()`, sorted object keys, undefined handling).
 */
import {
  accelerateCostTableEntries,
} from "./accelerate.js";
import {
  activatedAbilityRegistryEntries,
} from "./activated.js";
import {
  bonusDamageGrantTableEntries,
} from "./bonus-damage.js";
import {
  registryView,
  tokenTriggeredAbilityTableEntries,
} from "./carddefs.js";
import {
  continuousKeywordGrantTableEntries,
} from "./effects.js";
import {
  deflectIgnoringCardTableEntries,
} from "./deflect.js";
import {
  flowCostTableEntries,
} from "./flow.js";
import {
  negativeMightModifierTableEntries,
} from "./negative-modifier.js";
import {
  permanentMightAuraTableEntries,
} from "./permanent-modifier.js";
import {
  quickDrawHandGrantorTableEntries,
} from "./quick-draw.js";
import {
  replacementEffects,
} from "./replacement.js";
import {
  revealConsumerTableEntries,
  revealedHookTableEntries,
} from "./reveal-from-deck.js";
import {
  staticSpecTableEntries,
} from "./static-derive.js";
import { empoweredDiscountTableEntries } from "./spell-discounts.js";
import {
  taggedKeywordGrants,
} from "./tagged-keyword-grant.js";
import {
  combatDamageImmunityTableEntries,
} from "./tank.js";
import {
  gearShieldValueTableEntries,
  shieldValueTableEntries,
} from "./shield.js";

export interface ExecutionTableSource {
  /** Key under `ExecutionConfiguration.tables`. */
  readonly name: string;
  /** Module-level container this table reads, "file.ts:IDENT" (scan anchor). */
  readonly declaration: string;
  readonly shape: "keyed" | "ordered";
  /** Snapshot read; keyed → `[key, value]` pairs, ordered → items in dispatch order. */
  readonly read: () => readonly unknown[];
}

const cardScope = (scope: "battlefield" | "rune") => (): readonly unknown[] =>
  registryView(scope).map((def) => [def.entityId, def] as const);

export const EXECUTION_TABLE_SOURCES: readonly ExecutionTableSource[] = [
  {name: "empoweredDiscounts", declaration: "spell-discounts.ts:empoweredDiscounts", shape: "keyed", read: empoweredDiscountTableEntries},
  {name: "accelerateCosts", declaration: "accelerate.ts:accelerateCosts", shape: "keyed", read: accelerateCostTableEntries},
  {name: "activatedAbilities", declaration: "activated.ts:registry", shape: "keyed", read: activatedAbilityRegistryEntries},
  {name: "bonusDamageGrants", declaration: "bonus-damage.ts:grants", shape: "keyed", read: bonusDamageGrantTableEntries},
  {name: "battlefieldDefinitions", declaration: "carddefs.ts:battlefieldRegistry", shape: "keyed", read: cardScope("battlefield")},
  {name: "runeDefinitions", declaration: "carddefs.ts:runeRegistry", shape: "keyed", read: cardScope("rune")},
  {name: "tokenTriggeredAbilities", declaration: "carddefs.ts:tokenTriggeredRegistry", shape: "keyed", read: tokenTriggeredAbilityTableEntries},
  {name: "combatDamageImmunity", declaration: "tank.ts:combatDamageImmunityChecks", shape: "keyed", read: combatDamageImmunityTableEntries},
  {name: "continuousKeywordGrants", declaration: "effects.ts:continuousKeywordGrants", shape: "ordered", read: continuousKeywordGrantTableEntries},
  {name: "taggedKeywordGrants", declaration: "tagged-keyword-grant.ts:taggedGrants", shape: "ordered", read: taggedKeywordGrants},
  {name: "deflectIgnoringCards", declaration: "deflect.ts:deflectIgnoringCardRegistry", shape: "keyed", read: () => deflectIgnoringCardTableEntries().map((id) => [id, null] as const)},
  // executionEntries (execution-registry.ts:entries) is NOT fingerprinted: see EXECUTION_TABLE_EXEMPTIONS.
  {name: "flowCosts", declaration: "flow.ts:flowCosts", shape: "keyed", read: flowCostTableEntries},
  {name: "gearShieldValues", declaration: "shield.ts:gearShieldValues", shape: "keyed", read: gearShieldValueTableEntries},
  {name: "shieldValues", declaration: "shield.ts:shieldValues", shape: "keyed", read: shieldValueTableEntries},
  {name: "negativeMightModifiers", declaration: "negative-modifier.ts:MODIFIERS", shape: "keyed", read: negativeMightModifierTableEntries},
  {name: "permanentMightAuras", declaration: "permanent-modifier.ts:AURAS", shape: "keyed", read: permanentMightAuraTableEntries},
  {name: "quickDrawHandGrantors", declaration: "quick-draw.ts:quickDrawHandGrantors", shape: "keyed", read: () => quickDrawHandGrantorTableEntries().map((id) => [id, null] as const)},
  // Card registration fixes the dispatch order that the fingerprint covers (replacement-dispatch.ts, registerReplacementEffect).
  {name: "replacementEffects", declaration: "replacement-dispatch.ts:registry", shape: "ordered", read: replacementEffects},
  {name: "revealConsumers", declaration: "reveal-from-deck.ts:consumers", shape: "ordered", read: revealConsumerTableEntries},
  // SEAL-FIX-2: the revealed-from-deck hook list is cross-call shared state that changes what a reveal does (it is
  // filled by registerR78GlobalBuffs -> registerRevealedHook), so it is registered like its sibling `consumers`
  // list rather than exempted. Ordered; deduplicated by id on registration.
  {name: "revealedHooks", declaration: "reveal-from-deck.ts:revealedHooks", shape: "ordered", read: revealedHookTableEntries},
  {name: "staticSpecs", declaration: "static-derive.ts:STATIC_SPEC_REGISTRY", shape: "keyed", read: staticSpecTableEntries},
];

/**
 * Module-level containers deliberately NOT fingerprinted, each with the reason.
 * Keys are "file.ts:IDENT". The scan test checks that every entry still exists.
 * Scanned: Map/Set/WeakMap/WeakSet/[] containers, mutable `: Record` objects, and module-level `let`
 * slots that are re-assigned at runtime. Boolean `let X = false` registration guards are excluded by rule.
 */
export const EXECUTION_TABLE_EXEMPTIONS: Readonly<Record<string, string>> = {
  // Card definitions: already hashed per binding (definitionHash) for the global and RAD domains.
  "carddefs.ts:registry": "global card registry; covered by ExecutionBinding.definitionHash",
  "carddefs.ts:radRegistry": "RAD card registry; covered by ExecutionBinding (allRadCardDefinitions)",
  "move-tax.ts:MOVE_TAXES": "read-only projection of printed move tax definitions by entityId. Each registered source's definitionHash includes opposingMoveCostHere and feeds configId",
  // Derived guards and caches, not independent behaviour.
  "spell-name.ts:bannedNames": "constructed ban-list names from banned-cards.json, read only at module load to filter Fallen Feline's nameable spell choices",
  "spell-name.ts:nameableSpells": "read-only catalog derived from canonical Spell IDs, aliases and the constructed ban list. Actions enumerate and validate chooseSpellName against it. The chosen name is stored on the source unit's battlefieldSpellProhibition modifier, which play-lock checks against the candidate spell's canonical name",
  "subtitle-identity.ts:nameByPrinting": "read-only reverse index of the fixed printingsByName catalog",
  "subtitle-identity.ts:fullKeys": "read-only normalized full names derived from printingsByName",
  "subtitle-identity.ts:bareKeys": "read-only normalized short names derived from printingsByName",
  "legend-printing-ids.ts:REVIEWED_LEGEND_PRINTINGS": "read-only admission and identity index built once from the Sett, Azir, LeBlanc and identical-printing constants. The source file's Git blob hashes the exact printing pairs. Registered definitions are covered by definitionHash",
  "replacement-dispatch.ts:seen": "registerReplacementEffect records each registered effect ID alongside its ordered entry (replacement-dispatch.ts)",
  "effects.ts:evaluatingGrants": "transient recursion guard; empty between actions",
  "reveal-from-deck.ts:activeReveals": "transient Set<string> slot introduced by 8d5b265d; tracks reveal IDs within withDeckRevealScope to preserve earlier reveals across a pause, and is cleared in finally; per-resolution state, not registered configuration",
  "compiled-execution.ts:validated": "validation cache only (WeakSet of already-checked configs)",
  "execution-registry.ts:HANDLER_TEST_EVIDENCE": "literal evidence-id map; no runtime writes (grep-verified); feeds only the registry metadata excluded above",
  "occurrences.ts:actors": "per-game resolving actor, scoped by try/finally and never registered as configuration",
  "effect-choices.ts:resolvingEffects": "per-game instruction source snapshot and chosen targets during resolution, restored by withEffectChoices in finally",
  "card-effects-spec.ts:declarativeResolves": "WeakMap memo keyed by resolve fn; derived from declared effects carried by the activated/triggered specs",
  // Registry metadata, not game behaviour: no engine/compiler code reads it (only analysis census/support and scripts,
  // via verifiedEntry/hasFormalExecution/allExecutionEntries). Populated by seedVerifiedHandlers(), which census.ts calls,
  // so its content depends on whether analysis ran in this process. Fingerprinting it would make configId depend on
  // process history, so it is excluded by design.
  "execution-registry.ts:entries": "registry metadata read only by analysis/census (not by the game engine); content depends on seedVerifiedHandlers() having run in this process",
  // Single-slot hooks written at module wiring (top-level register calls in copy.ts / triggers.ts / timing.ts /
  // actions.ts / card-effects-spec.ts): set once per process from source, not per-game state. Their behaviour is
  // the source code of the registered closure, which ENGINE_VERSION governs. Not fingerprinted (known gap: a
  // closure's identity is not hashed); the written-let scan makes any new unlisted slot fail.
  "copy-exit-hook.ts:hook": "single-slot hook set by registerCopyBoardExitHook (copy.ts module wiring); source-fixed, not per-game",
  "copy-exit-hook.ts:detachHook": "single-slot hook set by registerCopyDetachHook (copy.ts module wiring); source-fixed, not per-game",
  "damage-order.ts:resolveNewestFinalized": "single-slot resolver set by registerNewestFinalizedResolver (timing.ts module wiring); source-fixed",
  "damage-order.ts:activeScope": "transient damage-order scope; set and cleared inside one resolution, empty between actions",
  "death-batch.ts:snapshotter": "single-slot snapshotter set by registerDeathBatchSnapshotter (triggers.ts module wiring); source-fixed",
  "effect-hooks.ts:installed": "single-slot declaration hooks set by installEffectDeclarationHooks (card-effects-spec.ts module wiring); source-fixed",
  "remake.ts:targetEnumerator": "single-slot enumerator set by registerRemakeTargetEnumerator (actions.ts module wiring); source-fixed",
  "remake.ts:targetLegality": "single-slot legality check set by registerChainItemTargetLegality (actions.ts module wiring); source-fixed",
  // Folded-Legend lookup indexes (INT-1 merge of feat/ident-retire): both are read-only Maps filled once at module init from
  // the readonly FOLDED_LEGEND_ALIASES array (folded-name-aliases.ts; typed `readonly`, not Object.freeze'd); no runtime
  // writes (grep-verified). They are derived from that constant and serve only deck normalisation (packages/deck,
  // packages/compiler) and createGame Legend admission + CardInfo resolution (INT-FIX1 assertLegendAdmitted; INT-FIX6
  // winner CardInfo fallback when the loser has no Legend entry); the derived Maps are read-only and never rewrite IDs. Fingerprinting the source constant instead would change configId for every game; that is a
  // separate decision.
  "folded-name-aliases.ts:aliasByKey": "derived index of FOLDED_LEGEND_ALIASES (module-init only, read-only); deck-normalisation lookup, not execution",
  "folded-name-aliases.ts:aliasByLoserEntityId": "derived index of FOLDED_LEGEND_ALIASES (module-init only, read-only); deck normalisation + createGame Legend admission/CardInfo resolution; derived Map is read-only; never rewrites IDs",
  // Hash contract v2 (owner-approved 2026-11-17) module-level containers.
  "compiled-execution.ts:DECLARED_IMPLEMENTATION_VERSIONS": "WHAT: reviewed `entityId -> implementationVersion` declaration Map. WHY module-level: binding construction (compiled-execution.ts) reads it at registration time, like the other registries. HASH: NOT hashed as a table; it is carried by ExecutionBinding.implementationVersion, so it moves bindingId/configId (and executionScopeId) and is re-derived at restore; never part of semanticStateHash",
  "execution-scope.ts:ENTITY_KEYS": "WHAT: literal set of state field names whose string values name an entity (entityId/cardEntityId/legendEntityId/championEntityId), used by executionScopeId to collect referenced entities. WHY module-level: source-fixed code constant, never mutated at runtime. HASH: not hashed itself; changing it is a source edit governed by EXECUTION_SCOPE_SCHEMA_VERSION; not part of semanticStateHash",
  "rng.ts:V2_ONLY_NON_SEMANTIC_FIELDS": "WHAT: literal set of keys (executionConfig, executionBindingId) that the v1 semantic hash still contained and the v2 hash excludes. WHY module-level: source-fixed code constant, same class as NON_SEMANTIC_FIELDS; kept so v1 artifacts still verify. HASH: defines which fields are dropped from semanticStateHash v2; the set itself is not hashed and is pinned by the hash-contract tests",
  // Sentinel empty lists (never pushed to; tests assert emptiness).
  "cards-r85-batch23.ts:R85_BATCH23_SKIPPED": "empty sentinel list, asserted empty by tests",
  "cards-r85-batch24.ts:R85_BATCH24_SKIPPED": "empty sentinel list, asserted empty by tests",
  "cards-r85-batch25.ts:R85_BATCH25_SKIPPED": "empty sentinel list, asserted empty by tests",
  "cards-prod-mt.ts:PROD_MT_BLOCKED": "readonly empty array sentinel since 2fd09134 retired the Volibear blocker; only read by prod-mt.test.ts, which asserts emptiness; no runtime writes or execution configuration",
  "gear.ts:NO_GEAR_KEYWORDS": "empty sentinel",
  "tokens.ts:NO_GRANTED_ABILITIES": "empty sentinel",
  // Source-literal vocabularies (code constants; change only with a source change, like TOKEN_CREATION_SPECS).
  "canonical-entity-ids.ts:CANONICAL_ENTITY_IDS": "code constant (literal set)",
  "effective-split-ids.generated.ts:EFFECTIVE_SPLIT_IDS": "source-fixed ReadonlySet<string> introduced by 3ef98983; generated from the effective release by gen-effective-split-ids.mjs and only queried by carddefs.ts:isRegistrableEntityId for admission; registered definitions are covered by ExecutionBinding.definitionHash",
  "legacy-entity-ids.ts:LEGACY_ENTITY_IDS": "code constant (literal set)",
  "compiled-execution.ts:NON_SEMANTIC_DEFINITION_KEYS": "code constant; already part of definitionData normalisation",
  "compiled-execution.ts:IR_UNSUPPORTED_CONTROL_ENTITIES": "code constant (literal set)",
  "compiled-ir.ts:RESERVED_SLOT_NAMES": "code constant (literal set)",
  "rng.ts:NON_SEMANTIC_FIELDS": "code constant (semantic-hash exclusion list)",
  "mechanics.ts:IMPLEMENTED_MECHANICS": "code constant (literal set)",
  "mechanics.ts:UNSUPPORTED_MECHANICS": "code constant (literal set)",
  "hidden.ts:HIDDEN_SPELL_MODE_ENTITY_IDS": "code constant (literal set)",
  // Facedown-Gear allow-list (Zhonyas Hourglass, R-A-HIDDEN-PLAY). Module-level Set on purpose, like
  // HIDDEN_SPELL_MODE_ENTITY_IDS: kept out of CardDefinition so the execution-config hash of every card
  // is unchanged. Source-fixed; changing it is a source edit, reviewed with hidden.ts.
  "hidden.ts:HIDDEN_GEAR_MODE_ENTITY_IDS": "code constant (literal set); facedown-Gear allow-list, same class as HIDDEN_SPELL_MODE_ENTITY_IDS",
  "mistarget-tolerant.ts:MISTARGET_TOLERANT_SPELLS": "code constant (literal set); source-fixed, same class as HIDDEN_SPELL_MODE_ENTITY_IDS",
  "deflect.ts:DEFLECT_IGNORING_BATTLEFIELD_ENTITY_IDS": "code constant (literal set)",
  "flow.ts:FLOW_CANDIDATE_TYPES": "code constant (literal set)",
  "cost-modification.ts:DAISY_TAGS": "code constant (literal set)",
  "cost-modification.ts:BATTLEFIELD_COST_REDUCTION": "code constant (literal set)",
  "named-tag.ts:NAMEABLE_TAG_SET": "code constant (literal set)",
  "show-off.ts:SUPPORTED_TARGET_KINDS": "code constant (literal set)",
  "main-deck-card-pool.ts:mainDeckTypes": "private read-only set built once from the Unit, Spell and Gear literals for hand/trash selection. The source file's Git blob hashes this fixed vocabulary",
  "trigger-spec-adapter.ts:CARD_TRIGGER_EVENTS": "code constant (literal set)",
  "spec-v2.ts:STATIC_KINDS": "code constant (literal set)",
  "spec-v2.ts:STATIC_SCOPES": "code constant (literal set)",
  "spec-v2.ts:STATIC_CONDITION_KINDS": "code constant (literal set)",
  "spec-v2.ts:CHOICE_KINDS": "code constant (literal set)",
  "spec-v2.ts:COST_KINDS": "code constant (literal set)",
  "spec-v2.ts:POWER_DOMAINS": "code constant (literal set)",
  "spec-v2.ts:SEQUENCE_KINDS": "code constant (literal set)",
  "card-effects-spec.ts:TARGETED_OPS": "code constant (literal set)",
  "card-effects-spec.ts:CHOSEN_UNIT_ONLY_OPS": "code constant (literal set)",
  "card-effects-spec.ts:POWER_DOMAINS": "code constant (literal set)",
  "card-effects-spec.ts:GRANT_DURATIONS": "code constant (literal set)",
  "card-effects-spec.ts:DEFERRED_OPS": "code constant (literal map)",
  "card-effects-spec.ts:DEFERRED_KEYS": "code constant (literal map)",
  "card-effects-spec.ts:IMPLICIT_KINDS": "code constant (literal set)",
  "cards-b3c-trigger-units.ts:BIRD_CAT_DOG_PORO": "code constant (literal set)",
  "cards-r85-batch26.ts:RECRUIT_TOKEN_ENTITY_IDS": "code constant (literal set)",
  "token-identity.ts:TOKEN_ENTITY_IDS": "fixed membership set built from token body IDs at module load and only queried for token identity",
  "token-specs.ts:byKey": "private key-to-body index populated only at module load from token definitions, with ordered entries pinned in execution-tables.test.ts",
  // TOKEN_CREATION_SPECS is a source constant governed by ENGINE_VERSION (not listed here: it is not a Map/Set/[]).
};
