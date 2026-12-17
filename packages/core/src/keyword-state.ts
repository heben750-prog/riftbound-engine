/**
 * WP-F — Dependent Keyword activation state (rule 727, core-20261009).
 *
 * Rule basis:
 *  - 727.1.b.2  the Dependent Ability is Active exactly as written while the
 *               Condition is true.
 *  - 721.2      Inactive Abilities do not trigger, do not apply, and cannot be
 *               activated.
 *  - 727.1.c.1  a Triggered Ability of a Dependent Keyword must be Active for
 *               its trigger to be evaluated.
 *  - 727.1.c.1.b  if the Condition causes the Triggered Ability to become
 *               Inactive AFTER it has been added to the chain as a Pending
 *               Item, that chain item is NOT affected and proceeds normally.
 *
 * Determinism: pure reads of state, no RNG, no I/O.
 */
import type { GameState, PlayerId, TriggerQueueEntry } from "./types.js";
import {
  allEntityDefinitions,
  getCardDefinition,
  type DependentKeywordDeclaration,
} from "./carddefs.js";

/**
 * The three states a Dependent Ability can be in (rule 720 Inactive /
 * 727.1.b.2 Active):
 *
 *  - "active"   — the Condition is met, the ability is active as written.
 *  - "inactive" — the ability is present but Inactive (721.2: it does not
 *                 trigger, does not apply, cannot be activated). 727.1.b.1:
 *                 the text is still present for reference/evaluation.
 *  - "removed"  — the ability no longer exists on the object at all (the
 *                 definition no longer exposes that ability index). Distinct
 *                 from "inactive": nothing can revive it, and a queued entry
 *                 for it has no text left to resolve.
 */
export type KeywordActivation = "active" | "inactive" | "removed";

/** @deprecated Use registeredDependentKeywords() to inspect the active registry profile. */
export const ZERO_CARD_DEPENDENCY = false;

/** The subset of a queue entry the classifier needs (402.1 Pending Item). */
export interface DependentKeywordEntryRef {
  entityId: string;
  instanceId: string;
  abilityIndex: number;
  controllerId?: PlayerId;
}

/** The declaration a queued ability carries, if any (undefined = not gated). */
export function dependentKeywordDeclarationOf(
  entry: { entityId: string; abilityIndex: number },
): DependentKeywordDeclaration | undefined {
  return getCardDefinition(entry.entityId)?.triggeredAbilities?.[entry.abilityIndex]
    ?.dependentKeyword;
}

/**
 * Classify a triggered ability's Dependent Keyword activation (727.1.b.2 /
 * 721.2 / 727.1.c.1).
 *
 * The optional `declaration` argument exists so the classifier can be exercised
 * against a synthetic Dependent Keyword without mutating the card registry
 * (WP-F contract tests, zero-card slice). Production callers omit it and read
 * the declaration off the registered definition.
 */
export function dependentKeywordStateOf(
  state: GameState,
  entry: DependentKeywordEntryRef | TriggerQueueEntry,
  declaration: DependentKeywordDeclaration | undefined = dependentKeywordDeclarationOf(entry),
): KeywordActivation {
  // 727.1.b.1: while Inactive the text is still present. "removed" is the case
  // where even that is gone — the ability index no longer exists. Checked FIRST
  // so a stale queue entry for a vanished ability never reads as "active".
  const ability = getCardDefinition(entry.entityId)?.triggeredAbilities?.[entry.abilityIndex];
  if (ability === undefined && declaration !== undefined) return "removed";

  // No Dependent Keyword on this ability: the activation question does not
  // arise, so the ability is exactly as active as it always was. This is what
  // keeps every existing card's behaviour byte-identical.
  if (declaration === undefined) return "active";

  // A declaration that names an ability the definition does not expose is a
  // stale entry: nothing is left to resolve.
  if (ability === undefined) return "removed";

  const controllerId =
    (entry as { controllerId?: PlayerId }).controllerId ?? state.turnPlayerId;
  return declaration.isActive(state, controllerId, entry.instanceId)
    ? "active"
    : "inactive";
}

/** Every triggered ability declaring a Dependent Keyword in the active profile. */
export function registeredDependentKeywords(): Array<{
  entityId: string;
  abilityIndex: number;
  keyword: string;
}> {
  const found: Array<{ entityId: string; abilityIndex: number; keyword: string }> = [];
  for (const def of allEntityDefinitions()) {
    const abilities = def.triggeredAbilities ?? [];
    for (let abilityIndex = 0; abilityIndex < abilities.length; abilityIndex += 1) {
      const declaration = abilities[abilityIndex]?.dependentKeyword;
      if (declaration !== undefined) {
        found.push({ entityId: def.entityId, abilityIndex, keyword: declaration.keyword });
      }
    }
  }
  return found;
}
