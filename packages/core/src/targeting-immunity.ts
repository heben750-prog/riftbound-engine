/**
 * R85 — Targeting immunity: "I can't be chosen by enemy spells and abilities."
 *
 * One shared predicate, used by every target-legality site (play-time
 * enumeration + validation, trigger/ability targeting, Reaction/Chain, AND the
 * resolution re-check in timing.ts), so the play-time and resolution views can
 * never disagree. The chooser is the controller of the spell/ability; only a
 * DIFFERENT controller is blocked (own spells/abilities may still choose the
 * unit). Non-Board / non-Unit / controller-less / non-instance ids (player,
 * zone, hand cards, Gear) are never affected.
 *
 * Rule basis: 355.9 (a target must satisfy the spell's targeting requirement)
 * read with 359.3.e.2/359.3.e.5 — a target that stops meeting the requirement
 * before resolution is illegal and that object is unaffected as the spell
 * resolves (the "unless I'm in combat" example is exactly this re-check).
 */
import { isUnitInstance } from "./unit-type.js";
import { getCardDefinition } from "./carddefs.js";
import { findBoardCard } from "./gear.js";
import { protectionSource } from "./protection.js";
import type { CardInstance, GameState, ModifierDuration, PlayerId } from "./types.js";

export function grantEnemyChoiceImmunity(unit: CardInstance, duration: ModifierDuration, sourceEntityId: string, sourceInstanceId: string): void {
  (unit.modifiers ??= []).push({ stat: "enemyChoiceImmunity", amount: 1, duration, sourceEntityId, sourceInstanceId });
}

/**
 * Sentinel written into a resolving ChainItem's target list in place of a
 * target that has become immune (see `maskImmuneTargets`). It is a valid
 * `string` so positions/indices are preserved, but it can never name a Board
 * object (explicit non-empty marker, NOT ""), so the instruction is skipped per
 * 359.3.e.5 instead of hitting the wrong object or shifting a later target into
 * this slot. Handlers that read a target directly MUST check
 * `isMistargeted(target)` and skip the instruction.
 */
export const MISTARGETED_TARGET = "\u0000illegal-target";

export function isMistargeted(target: string | undefined): boolean {
  return target === MISTARGETED_TARGET;
}

/**
 * 359.3.e.5 — three-state guard run once per execution BEFORE any dispatcher, so
 * the sentinel never reaches a handler.
 *   none    -> "proceed" (no trace)
 *   all     -> "skip"   (caller traces + skips). KNOWN OVER-BROAD (backlog): the
 *              rule only voids instructions that involve the illegal target;
 *              skipping the whole item is a conservative approximation.
 *   partial -> throws UnsupportedCard (never filter the array: index shift).
 */
export function classifyMistargeted(targets: readonly string[]): "proceed" | "skip" | "partial" {
  if (targets.length === 0) return "proceed";
  const n = targets.filter((t) => isMistargeted(t)).length;
  if (n === 0) return "proceed";
  return n === targets.length ? "skip" : "partial";
}

export function isImmuneToChooser(state: GameState, targetId: string, chooserId: PlayerId): boolean {
  // P1.3 guard: only a Unit on the Board is a "spell or ability" target.
  // Player/zone ids, hand/trash cards and Gear never answer true.
  if (typeof targetId !== "string" || targetId.length === 0) return false;
  const card = findBoardCard(state, targetId);
  if (card === undefined) return false;
  if (!isUnitInstance(card)) return false;
  // P1.3 guard: a Board object with no controller (or a live null controller)
  // has no "enemy" relation — never protected, never blocked.
  if (card.controllerId === undefined || card.controllerId === null) return false;
  if (card.controllerId === chooserId) return false;
  return getCardDefinition(card.copiedRulesEntityId ?? card.entityId)?.cannotBeChosenByEnemies === true ||
    card.modifiers?.some(modifier => modifier.stat === "enemyChoiceImmunity") ||
    protectionSource(state, card, "enemyChoice") !== undefined;
}

/**
 * 359.3.e.2/.5 — re-check at resolution. Returns a positionally identical copy
 * of `targets` where every target that has become immune to `chooserId` is
 * replaced by `MISTARGETED_TARGET`, plus the ids that were masked (for the
 * deterministic resolution trace). The original array is never mutated.
 */
export function maskImmuneTargets(
  state: GameState,
  targets: readonly string[],
  chooserId: PlayerId,
): { targets: string[]; masked: string[] } {
  const masked: string[] = [];
  const out = targets.map((target) => {
    if (!isImmuneToChooser(state, target, chooserId)) return target;
    masked.push(target);
    return MISTARGETED_TARGET;
  });
  return { targets: out, masked };
}
