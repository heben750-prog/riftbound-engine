/**
 * Keyword-grant expression — the ONE general, parameterised way to say
 * "<keyword> <level> to <scope>" in PRODUCTION card wiring (class-B seam).
 *
 * A printed card supplies only data, e.g.
 *
 *   { keyword: "Vision", level: 1, scope: "otherFriendly" }                       // Gemcraft Seer
 *   { keyword: "Vision", level: 1, scope: { kind: "tag", tag: "Mech", identity } } // Forecaster
 *   { keyword: "Shield", level: 2, scope: { kind: "chosen", duration: "untilEndOfTurn" } } // Consult the Heavens
 *
 * It is a thin adapter, not a new rule: every branch calls an EXISTING engine
 * primitive —
 *   self            → effects.ts::registerContinuousKeywordGrant (self-only gate)
 *   friendly/tag/conditional → tagged-keyword-grant.ts::registerTaggedKeywordGrant (live read)
 *   chosen target   → effects.ts::grantShield / grantKeyword (resolution-time ledger)
 * so no per-card branch exists here. Static grants are
 * read live: removing the source (or hiding it / changing its control) ends the grant
 * on the next read, with no bookkeeping.
 *
 * Rule basis: 479.3 (continuous keyword grant), 817.1.b (Vision = Predict 1 when played;
 * granting is not playing, so a grant never runs a Predict by itself), 814.1.b.2 (Shield N),
 * 317.2.c (this turn), 359.3.e.5 (mistargeted chosen grant is ignored), 187.4 (Mech identity).
 *
 */
import { findUnit, grantKeyword, grantShield, registerContinuousKeywordGrant } from "./effects.js";
import { registerTaggedKeywordGrant } from "./tagged-keyword-grant.js";
import { isUnitInstance } from "./unit-type.js";
import { cardTagsOf } from "./card-tags.js";
import { hasBuff } from "./buffs.js";
import { boardUnitsOrGears } from "./gear.js";
import { rulesTextSources } from "./copyable-keywords.js";
import type { CardInstance, GameState, ModifierDuration, PlayerId } from "./types.js";

/** Scope of a keyword grant. `chosen` is resolution-time; every other value is static. */
export type KeywordGrantScope =
  | "self"
  | "allFriendly"
  | "friendlyAtSourceBattlefield"
  | "otherFriendly"
  | {
      readonly kind: "conditional";
      readonly condition: "buffed";
      readonly recipients: "self" | "allFriendly";
      readonly onlyIfMissing?: boolean;
    }
  | {
      readonly kind: "tag";
      readonly tag: string;
      /** Identity fallback for Units whose tags are not on the instance (187.4 Mech identity). */
      readonly identity?: (entityId: string, tags: readonly string[]) => boolean;
    }
  | { readonly kind: "chosen"; readonly duration: ModifierDuration };

export interface KeywordGrantExpression {
  /** Printed keyword name, e.g. "Vision" / "Shield". */
  readonly keyword: string;
  /** Numeric level: Shield 2 → 2, Vision → 1. */
  readonly level: number;
  readonly scope: KeywordGrantScope;
}

/** Printed keyword text for a grant: level 1 → "Vision", level 2 → "Shield 2". */
export function keywordGrantText(expression: KeywordGrantExpression): string {
  const level = expression.level;
  if (!Number.isInteger(level) || level < 1) {
    throw new Error(`keywordGrantExpression: level must be a positive integer (got ${String(level)})`);
  }
  return level === 1 ? expression.keyword : `${expression.keyword} ${level}`;
}

/** A face-up Unit on the Board (Base or Battlefield). Hidden (facedown) cards are not active (811 / 107.3). */
function isActiveBoardUnit(unit: CardInstance): boolean {
  return isUnitInstance(unit) && unit.hidden !== true && (unit.zone === "base" || unit.zone === "battlefield");
}

/** Face-up source cards named `entityId` controlled by `controllerId` (Base or Battlefield). */
export function keywordGrantSources(state: GameState, controllerId: PlayerId, entityId: string): CardInstance[] {
  return boardUnitsOrGears(state, controllerId).flatMap(card => rulesTextSources(state, card).filter(id => id === entityId).map(() => card));
}

function tagMatches(
  state: GameState,
  unit: CardInstance,
  scope: { readonly tag: string; readonly identity?: (entityId: string, tags: readonly string[]) => boolean },
): boolean {
  if (cardTagsOf(unit, state).includes(scope.tag)) return true;
  return scope.identity?.(unit.entityId, unit.tags ?? []) ?? false;
}

/**
 * Install a STATIC grant (`self` / `allFriendly` / `otherFriendly` / `tag` / `conditional`) for `sourceEntityId`.
 * Idempotent per the underlying registry. Call this from the production registration function of
 * the card (the same place a card's other static abilities are registered). A `chosen` scope
 * registers nothing here: it is applied at resolution by `grantChosenKeyword`.
 */
export function installStaticKeywordGrant(sourceEntityId: string, expression: KeywordGrantExpression): void {
  const keywords = [keywordGrantText(expression)];
  const scope = expression.scope;
  if (scope === "self") {
    registerContinuousKeywordGrant({
      entityId: sourceEntityId,
      keywords,
      condition: (_state, unit) => isActiveBoardUnit(unit),
    });
    return;
  }
  const conditional = typeof scope === "object" && scope.kind === "conditional" ? scope : undefined;
  if (scope === "allFriendly" || scope === "otherFriendly" || scope === "friendlyAtSourceBattlefield" || conditional) {
    registerTaggedKeywordGrant({
      sourceEntityId,
      keywords,
      onlyIfMissing: conditional?.onlyIfMissing,
      appliesTo: (state, unit) => {
        if (!isActiveBoardUnit(unit) || (conditional?.condition === "buffed" && !hasBuff(unit))) return [];
        const sources = keywordGrantSources(state, unit.controllerId, sourceEntityId);
        if (conditional?.recipients === "self") return sources.filter(source => source.instanceId === unit.instanceId);
        if (scope === "friendlyAtSourceBattlefield") return unit.zone === "battlefield"
          ? sources.filter(source => source.zone === "battlefield" && source.battlefieldIndex === unit.battlefieldIndex) : [];
        return scope === "otherFriendly"
          ? sources.filter((source) => source.instanceId !== unit.instanceId)
          : sources;
      },
    });
    return;
  }
  if (typeof scope === "object" && scope.kind === "tag") {
    registerTaggedKeywordGrant({
      sourceEntityId,
      keywords,
      appliesTo: (state, unit) => {
        if (!isActiveBoardUnit(unit) || !tagMatches(state, unit, scope)) return [];
        return keywordGrantSources(state, unit.controllerId, sourceEntityId);
      },
    });
  }
}

/**
 * Apply a `chosen` grant to the already-validated target (the caller performs its own target check
 * and keeps its own log line, so the card's resolution text is unchanged). Uses the existing
 * resolution-time grant primitives: Shield through grantShield (814.1.b.2), any other keyword
 * through grantKeyword.
 */
export function grantChosenKeyword(
  expression: KeywordGrantExpression,
  state: GameState,
  targetInstanceId: string,
  sourceEntityId: string,
  sourceInstanceId: string,
): void {
  const scope = expression.scope;
  if (typeof scope !== "object" || scope.kind !== "chosen") {
    throw new Error("grantChosenKeyword: expression scope is not 'chosen'");
  }
  if (expression.keyword.toLowerCase() === "shield") {
    grantShield(state, targetInstanceId, expression.level, scope.duration, sourceEntityId, sourceInstanceId);
  } else {
    grantKeyword(state, targetInstanceId, keywordGrantText(expression), scope.duration, sourceEntityId, sourceInstanceId);
  }
}

/** The printed `a unit` target check used by chosen grants (355.9; face-up Board Unit). */
export function isChosenKeywordTarget(state: GameState, instanceId: string): boolean {
  const unit = findUnit(state, instanceId);
  return unit !== undefined && isActiveBoardUnit(unit);
}
