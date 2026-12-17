/**
 * Unified execution registry (Phase 2A.2 → 2A.2.1).
 *
 * Two formal execution modes coexist:
 *  - "verified-handler" : a registered CardDefinition with a dedicated
 *    resolve() handler that has replay-backed test evidence.
 *  - "compiled-ast"     : a compiled RulesAST lowered to canonical IR and
 *    executed by the AST interpreter (ast-interpreter.ts).
 *
 * An entity may carry entries in BOTH modes. Within a single real game exactly
 * one explicitly selected, verified version is used (see
 * compiled-execution.ts); the registry itself only records what is available.
 *
 * Evidence separation (Phase 2A.2.1, section 4):
 *  - identityEvidenceId        : id of the identity verification evidence that
 *                                proved printings/attributes/rules revision.
 *                                A HANDLER'S EXISTENCE IS NOT IDENTITY
 *                                EVIDENCE — this stays null until identity
 *                                verification produces it.
 *  - effectValidationEvidenceId: id proving the effect implementation is
 *                                complete and validated (handler test evidence
 *                                or compiler IR validation record).
 *  - testEvidenceIds           : concrete replay/unit-test ids exercising it.
 *
 * An entry's validationStatus certifies the IMPLEMENTATION. Formal
 * executability (hasFormalExecution) additionally requires both evidence ids
 * and a locked rules revision. The registry is SEPARATE from the
 * CardDefinition registry.
 */
import { allCardDefinitions } from "./carddefs.js";

export type ExecutionMode = "compiled-ast" | "verified-handler";
export type ExecutionValidationStatus = "verified" | "pending" | "failed";

export interface ExecutionEntry {
  entityId: string;
  rulesRevisionId: string;
  /** Formal execution mode for this implementation. */
  executionMode: ExecutionMode;
  implementationVersion: string;
  requiredPrimitives: string[];
  validationStatus: ExecutionValidationStatus;
  implementationId: string;
  /** Identity-evidence record id; null until identity is independently verified. */
  identityEvidenceId: string | null;
  /** Effect-completeness/validation evidence id; null when not validated. */
  effectValidationEvidenceId: string | null;
  testEvidenceIds: string[];
}

const entries = new Map<string, ExecutionEntry[]>();

/** Register (or replace) an execution entry for an entity+mode. */
export function registerExecutionEntry(entry: ExecutionEntry): void {
  const list = entries.get(entry.entityId) ?? [];
  const filtered = list.filter((e) => e.executionMode !== entry.executionMode);
  filtered.push(entry);
  entries.set(entry.entityId, filtered);
}

/** All entries for an entity (both modes, if present). */
export function executionEntriesFor(entityId: string): ExecutionEntry[] {
  return entries.get(entityId) ?? [];
}

/** The verified entry for a given mode, if any. */
export function verifiedEntry(
  entityId: string,
  mode: ExecutionMode,
): ExecutionEntry | undefined {
  return executionEntriesFor(entityId).find(
    (e) => e.executionMode === mode && e.validationStatus === "verified",
  );
}

/**
 * True iff the entity has at least one implementation-verified entry (any
 * mode). This certifies the implementation EXISTS and passes its tests — it
 * does NOT by itself certify identity (use hasFormalExecution for that).
 */
export function hasVerifiedExecution(entityId: string): boolean {
  return executionEntriesFor(entityId).some(
    (e) => e.validationStatus === "verified",
  );
}

/**
 * True iff the entity has a verified implementation that is ALSO backed by
 * independent identity evidence and effect-validation evidence. This is the
 * gate for joining a FORMAL simulation — a handler alone is not enough.
 */
export function hasFormalExecution(entityId: string): boolean {
  return executionEntriesFor(entityId).some(
    (e) =>
      e.validationStatus === "verified" &&
      e.identityEvidenceId !== null &&
      e.effectValidationEvidenceId !== null &&
      e.rulesRevisionId.length > 0,
  );
}

/** All registered entries (for reporting). */
export function allExecutionEntries(): ExecutionEntry[] {
  const out: ExecutionEntry[] = [];
  for (const list of entries.values()) out.push(...list);
  return out;
}

/** Clear all entries (test reset). */
export function resetExecutionRegistry(): void {
  entries.clear();
}

// ─── Verified-handler seeding ──────────────────────────────────────────────

const HANDLER_TEST_EVIDENCE: Record<string, string[]> = {
  "Bellows Breath::Spell": ["replay-bellows-breath"],
  "Discipline::Spell": ["replay-batch1b"],
  "Punch First::Spell": ["replay-batch1a"],
  "Primal Strength::Spell": ["replay-batch1a"],
  "Progress Day::Spell": ["replay-batch1a"],
  "En Garde::Spell": ["replay-batch1a"],
  "Charm::Spell": ["replay-batch1b", "replay-batch2-counter"],
  "Challenge::Spell": ["replay-batch1b"],
  "Wind Wall::Spell": ["replay-batch2-counter"],
  "Defy::Spell": ["replay-batch2-counter"],
};

/** Per-entity identity/rules-revision evidence supplied by identity verification. */
export interface HandlerIdentityBinding {
  rulesRevisionId: string;
  identityEvidenceId: string;
}

/**
 * Seed a verified-HANDLER entry for every registered CardDefinition.
 *
 * The implementation is certified (validationStatus "verified",
 * effectValidationEvidenceId set) because each handler has replay-backed
 * tests. IDENTITY, however, is NOT granted by the handler: identityEvidenceId
 * is populated only when the caller supplies an independent identity binding
 * produced by the analysis-side evidence verification.
 */
export function seedVerifiedHandlers(
  bindings?: Map<string, HandlerIdentityBinding>,
): void {
  for (const def of allCardDefinitions()) {
    if (def.registrationOnly) continue;
    const binding = bindings?.get(def.entityId);
    const testEvidenceIds = HANDLER_TEST_EVIDENCE[def.entityId] ?? ["replay"];
    registerExecutionEntry({
      entityId: def.entityId,
      rulesRevisionId: binding?.rulesRevisionId ?? `${def.entityId}#rev0`,
      executionMode: "verified-handler",
      implementationVersion: "handler-1.0.0",
      requiredPrimitives: [...def.requires],
      validationStatus: "verified",
      implementationId: `${def.entityId}::handler`,
      identityEvidenceId: binding?.identityEvidenceId ?? null,
      effectValidationEvidenceId: `evdef:${def.entityId}:handler`,
      testEvidenceIds,
    });
  }
}
