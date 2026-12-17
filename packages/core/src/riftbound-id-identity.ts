/**
 * IDFIX-2 identity contract for `riftbound_id` deck entries, shared by the deck adapter
 * (packages/compiler/src/deck-adapter.ts) and the formal validator (packages/deck/src/validator.ts).
 * Both call {@link resolveRiftboundIdIdentity} with the same input, so they reach the same verdict.
 *
 * Contract (every branch below is one of these):
 *  1. A unique legal mapping (printing id → one canonical entity whose printed name matches) → accept.
 *  2. One printing id claimed by several entities is never resolved by last-write. Claimants are
 *     narrowed by the printed name first; what remains must collapse to ONE engine target
 *     (the caller's collapse, e.g. the canonical-1110 engineIdAliases table). Otherwise → ambiguous, fail loud.
 *  3. Name ↔ id mismatch → refuse. The printed name is compared WITH its parenthetical label
 *     (strict tiers: exact, ", " ↔ " - ", confirmed variants). Stripping "(Metal)" / "(Starter)" to
 *     compare base names is never accepted; a same-base but different-label printing is reported as
 *     `labelOnly`.
 *  4. A Metal printing without its own reviewed execution identity or an engine-id alias → refused
 *     as `metal-printing` (UnsupportedCard-class: the canonical base is not registered for this printing).
 *     No silent conversion to the base entity.
 *  5. No candidate, or several candidates without a unique engine target → fail-closed.
 *  6. The resolver never picks a Legend other than the one the printed id names (no cross-Legend swap).
 *
 * Pure function over entity shapes; no I/O. core has no dependency on other workspace packages.
 *
 * IDFIX-4: the engine-target steps shared by the deck adapter and the validator ({@link collapseClaimantsToEngineTarget},
 * {@link applyEngineIdAlias}) live here too, so both paths read one table with one rule (no second judgement table).
 */
import { foldedAliasForLoserEntityId } from "./folded-name-aliases.js";
import { REVIEWED_LEGEND_PRINTINGS } from "./legend-printing-ids.js";
import { restoreSubtitleKey, subtitleKeyForSpelling, subtitlePrintingName } from "./subtitle-identity.js";

/** A printing of a card entity as the resolver reads it (a name is optional; the snapshot always has one). */
export interface IdentityPrinting {
  readonly riftbound_id: string;
  readonly name?: string;
}

/** The entity fields the resolver reads. */
export interface IdentityEntity {
  readonly entityId: string;
  readonly name: string;
  readonly riftboundId: string;
  readonly printings: readonly IdentityPrinting[];
}

export type IdentityResolution<E extends IdentityEntity> =
  | { readonly kind: "unique"; readonly entity: E }
  | { readonly kind: "unknown-id" }
  | { readonly kind: "name-mismatch"; readonly claimants: readonly E[]; readonly labelOnly: boolean }
  | { readonly kind: "ambiguous"; readonly candidates: readonly E[] }
  | { readonly kind: "metal-printing"; readonly entity: E };

export interface IdentityOptions<E extends IdentityEntity> {
  /**
   * Extra acceptance of a claimant by name (the folded-Legend alias: the printed name is a folded alias whose winner is
   * this claimant's winner). Used only for the folded-Legend path; never widens the strict name tiers otherwise.
   */
  readonly acceptName?: (entity: E) => boolean;
  /** Claimants whose catalog display name is a verified spelling of the submitted name. */
  readonly matchesCatalogName?: (entity: E) => boolean;
  /**
   * Collapses several name-matched claimants onto ONE engine entity (rules duplicates that share an engine target).
   * Returns `undefined` when no unique target exists; the resolver then reports `ambiguous`.
   */
  readonly collapse?: (candidates: readonly E[]) => E | undefined;
}

/** Base name: a trailing parenthetical label removed. Shared by the adapter and the validator. */
export function printedBase(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*$/, "");
}

/** Confirmed equivalences only: ’ → ', — → -, runs of whitespace → one space, trimmed. */
export function foldConfirmedVariant(s: string): string {
  const name = s.replace(/’/g, "'").replace(/—/g, "-").replace(/\s+/g, " ").trim();
  return subtitleKeyForSpelling(`${name}::Unit`)?.split("::")[0] ?? name;
}

export type StrictNameTier = "exact" | "punctuation" | "confirmed-variant";

/**
 * The strict tier at which a printed name equals a candidate name, or `undefined`. Full names only: the
 * parenthetical label is part of the name. ", " and " - " are equivalent in both directions.
 */
export function strictNameTier(printed: string, candidate: string): StrictNameTier | undefined {
  if (printed === candidate) return "exact";
  if (
    printed.replace(/, /g, " - ") === candidate ||
    printed.replace(/ - /g, ", ") === candidate
  ) {
    return "punctuation";
  }
  if (foldConfirmedVariant(printed) === foldConfirmedVariant(candidate)) return "confirmed-variant";
  return undefined;
}

/** True when the printed name carries the Metal printing label, e.g. "Yasuo - Unforgiven (Metal)". */
export function isMetalPrintingName(name: string): boolean {
  return /\(Metal\)\s*$/.test(name);
}

/** True when the entity claims this printing id (its own id or one of its printings). */
export function claimsRiftboundId(entity: IdentityEntity, riftboundId: string): boolean {
  return entity.riftboundId === riftboundId || entity.printings.some((p) => p.riftbound_id === riftboundId);
}

/** The printed names this entity carries for the id: its printings with that id, else its own name. */
function namesFor(entity: IdentityEntity, riftboundId: string): string[] {
  const names = entity.printings
    .filter((p) => p.riftbound_id === riftboundId && p.name !== undefined)
    .map((p) => p.name!);
  return names.length > 0 ? names : [entity.name];
}

/**
 * Resolve a deck entry that carries a `riftbound_id` (see the contract at the top of this file).
 * `entities` is the full card snapshot (or any superset); claimants are found by printing id.
 */
export function resolveRiftboundIdIdentity<E extends IdentityEntity>(
  printedName: string,
  riftboundId: string,
  entities: readonly E[],
  options: IdentityOptions<E> = {},
): IdentityResolution<E> {
  const claimants = entities.filter((e) => claimsRiftboundId(e, riftboundId));
  if (claimants.length === 0) return { kind: "unknown-id" };
  const owner = subtitlePrintingName(riftboundId);
  if (owner && restoreSubtitleKey(`${printedName}::Unit`, riftboundId) === `${owner}::Unit`) {
    printedName = owner;
  }

  const labelled = isLabelledName(printedName);
  const submittedNamesFor = (entity: E) => {
    if (!labelled && entity.name !== printedName && options.matchesCatalogName?.(entity)) return [printedName, entity.name];
    return [printedName];
  };
  // Tier A: the printed name, label included, equals one of the claimed printing names (strict tiers).
  let named = claimants.filter(
    (e) =>
      (options.acceptName?.(e) ?? false) ||
      namesFor(e, riftboundId).some(n => submittedNamesFor(e).some(name => strictNameTier(name, n) !== undefined)),
  );
  // Tier B: a printed name WITHOUT a label (the card's base name, e.g. the verified Master Yi list with the Starter id)
  // may match the base of a labelled printing. A printed label is never stripped; it must match in tier A.
  if (named.length === 0 && !labelled) {
    named = claimants.filter(e => namesFor(e, riftboundId).some(n => submittedNamesFor(e).includes(printedBase(n))));
  }
  if (named.length === 0) {
    const labelOnly = claimants.some((e) =>
      namesFor(e, riftboundId).some((n) => printedBase(n) === printedBase(printedName)),
    );
    return { kind: "name-mismatch", claimants, labelOnly };
  }

  const distinct = [...new Set(named.map((e) => e.entityId))];
  let entity: E | undefined;
  if (distinct.length === 1) {
    entity = named[0];
  } else {
    entity = options.collapse?.(named);
    if (entity === undefined) return { kind: "ambiguous", candidates: named };
  }

  // A chosen entity whose every printing for this id is a Metal printing is a Metal printing (no silent base).
  if (namesFor(entity!, riftboundId).every(isMetalPrintingName) && REVIEWED_LEGEND_PRINTINGS.get(entity!.entityId) !== riftboundId) {
    return { kind: "metal-printing", entity: entity! };
  }
  return { kind: "unique", entity: entity! };
}

/** True when the printed name ends in a parenthetical label, e.g. "(Metal)", "(Starter)". */
function isLabelledName(name: string): boolean {
  return /\([^)]*\)\s*$/.test(name);
}

/** Engine target of an entity under the engine-id alias table: the table's target for an exact key, else the ID itself. */
export function engineAliasTargetOf(entityId: string, engineIdAliases: Readonly<Record<string, string>>): string {
  return Object.hasOwn(engineIdAliases, entityId) ? engineIdAliases[entityId]! : entityId;
}

/** A folded-Legend loser maps to its winner; every other entity ID maps to itself. */
export function foldWinnerEntityId(entityId: string): string {
  return foldedAliasForLoserEntityId(entityId)?.winnerEntityId ?? entityId;
}

/**
 * Contract item 2 collapse: several name-matched claimants collapse onto ONE engine entity only when every claimant
 * reaches the same engine target (fold winner, then the engineIdAliases table) and that target is exactly one entity
 * of `entities`. Otherwise `undefined` and the resolver reports `ambiguous` (no first-hit fallback).
 */
export function collapseClaimantsToEngineTarget<E extends IdentityEntity>(
  candidates: readonly E[],
  entities: readonly E[],
  engineIdAliases: Readonly<Record<string, string>>,
): E | undefined {
  const targetIds = [...new Set(candidates.map((c) => engineAliasTargetOf(foldWinnerEntityId(c.entityId), engineIdAliases)))];
  if (targetIds.length !== 1) return undefined;
  const targets = entities.filter((e) => e.entityId === targetIds[0]);
  return targets.length === 1 ? targets[0] : undefined;
}

/** Outcome of the engine-id alias step (exact key only). */
export type EngineAliasStep<E extends IdentityEntity> =
  | { readonly kind: "same" | "redirected" | "target-missing"; readonly entity: E; readonly targetId: string }
  | { readonly kind: "ambiguous"; readonly targetId: string; readonly count: number };

/**
 * Engine-id alias step, applied after the printing is resolved (deck adapter step 1.1; the validator runs the same step).
 *  - the entity ID is not a key → `same`;
 *  - the target is absent from `entities` → `target-missing`: the source entity is kept (the caller records the fallback);
 *  - the target is exactly one entity → `redirected` (or `same` when it already is that entity);
 *  - several entities carry the target ID → `ambiguous` (the caller fails; no first-hit fallback).
 */
export function applyEngineIdAlias<E extends IdentityEntity>(
  entity: E,
  entities: readonly E[],
  engineIdAliases: Readonly<Record<string, string>>,
): EngineAliasStep<E> {
  if (!Object.hasOwn(engineIdAliases, entity.entityId)) return { kind: "same", entity, targetId: entity.entityId };
  const targetId = engineIdAliases[entity.entityId]!;
  const targets = entities.filter((e) => e.entityId === targetId);
  if (targets.length === 0) return { kind: "target-missing", entity, targetId };
  if (targets.length > 1) return { kind: "ambiguous", targetId, count: targets.length };
  return { kind: targets[0] === entity ? "same" : "redirected", entity: targets[0]!, targetId };
}

/** Human-readable claimant list for failure messages, e.g. `"A" (A::Unit), "B" (B::Unit)`. */
export function describeClaimants(entities: readonly IdentityEntity[]): string {
  return entities.map((e) => `"${e.name}" (${e.entityId})`).join(", ");
}
