/**
 * [Temporary] — the single "is this permanent Temporary right now?" read
 * (816.1.a / 816.3 / 187.2).
 *
 * Three live sources, in rule order:
 *  1. the printed definition flag (`CardDefinition.temporary`) — 816.1.b;
 *  2. a [Temporary] granted to this instance at resolution (`card.temporary`,
 *     R85 batch15 Momentary Companion) — 816.1.b;
 *  3. the keyword read through `hasKeyword`: the instance's printed keywords
 *     (a Temporary token carries it here, 816.3), the granted-keyword ledger
 *     (`grantKeyword`), and any active continuous grant — 816.3 / 814.3.
 *
 * Pure read: never mutates. Death/cleanup timing stays in turn.ts; this helper
 * only answers "does the permanent have the characteristic right now" so other
 * rules (Black Flame Altar's Shield aura, 814.1) read the same answer.
 */
import type { CardInstance, GameState } from "./types.js";
import { hasKeyword } from "./effects.js";

export function hasTemporary(state: GameState, card: CardInstance): boolean {
  return hasKeyword(state, card, "Temporary");
}
