/**
 * Stun (Core Rules 2026-07-16, rule 423).
 *
 * - 424.1:  Stunning is the act of selecting one or more Units on the Board and
 *           rendering them Stunned.
 * - 424.1.a: Stunned is a binary state — a Unit is Stunned or it isn't.
 * - 423.1.a.1: A Stunned Unit can not be Stunned again. Re-stunning is a no-op
 *           (it does NOT re-apply, refresh, or retrigger "when you stun").
 * - 423.1.a.2: Stunned Units lose the Stunned status during step 3d of the end
 *           of turn cleanup (implemented in turn.ts::processEndTurn).
 * - 423.1.b: A Stunned Unit does not contribute its Might to damage in the // RULE-DELETED-IN-1.5: 待语义复核
 *           Combat Damage Step (implemented in combat.ts). It is NOT removed
 *           from combat: it still receives damage (424.1.c).
 * - 424.1.c: A Stunned Unit must still have damage applied to it equal to or
 *           greater than its full Might to be killed. Lethality therefore keeps
 *           using effectiveMight() unchanged — Stun never alters the damaged
 *           unit's own toughness.
 * - 424.2:  Stunning is a Limited Action. Players may only Stun Units when
 *           directed to by Game Effects (`424.2.a`), so there is no player
 *           action for this; effects call `stunUnit` directly.
 *
 * The status itself is stored on `CardInstance.stunned` — a real, semantic
 * field (it changes future Combat Damage Steps), so it participates in
 * `semanticStateHash`. It is cleared when the card leaves the Board for a
 * Non-Board zone (124.1: statuses cease to be tracked on a new object), which
 * effects.ts::moveCardToZone already does.
 *
 * Scope: this is the shared mechanism only. No card is registered against it
 * in this round (no representative card is fully implemented).
 */
import { isUnitInstance } from "./unit-type.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { findBoardCard } from "./gear.js";
import { markStunned } from "./became-ready-stunned.js";
import { dispatchUnitEffect } from "./replacement-dispatch.js";

/**
 * Render a Unit on the Board Stunned (rule 424.1).
 *
 * A legal target is a Unit on the Board: `cardType === "Unit"` physically in a
 * player's Base array or at a Battlefield. The Champion Zone is a Non-Board
 * zone (rule 108.3 / 124.1), so a Champion is not a legal Stun target.
 *
 * Idempotent per 423.1.a.1: if the Unit is already Stunned this is a no-op and
 * returns `false`, so callers can honour "when you Stun one or more units"
 * triggers (e.g. Eclipse Herald, Leona Radiant Dawn) without double-firing.
 *
 * Invalid targets fail loudly rather than being silently skipped (a missing
 * card, a non-Unit, or a card outside the Board).
 *
 * @returns true when this call newly Stunned the Unit; false when it was
 *          already Stunned.
 */
export function stunUnit(
  state: GameState,
  instanceId: string,
  by?: { readonly playerId: PlayerId; readonly instanceId: string },
): boolean {
  const card = findBoardCard(state, instanceId);
  if (!card) {
    throw new Error(
      `stunUnit: no card with instanceId ${instanceId} on the Board (rule 424.1 requires a Unit on the Board)`,
    );
  }
  if (!isUnitInstance(card)) {
    throw new Error(
      `stunUnit: card ${instanceId} is a ${card.cardType}, not a Unit (rule 424.1)`,
    );
  }
  // Board = Base or Battlefield. findBoardCard only returns those two, but the
  // champion zone is stored separately and is Non-Board, so it can never reach
  // here; assert the zone explicitly so a future board-container change fails
  // loudly instead of silently Stunning an off-Board object.
  if (card.zone !== "base" && card.zone !== "battlefield") {
    throw new Error(
      `stunUnit: card ${instanceId} is in zone "${card.zone}", which is not a Board zone (rule 424.1)`,
    );
  }

  // 423.1.a.1: a Stunned Unit can not be Stunned again — no state change.
  if (card.stunned === true) return false;
  if (dispatchUnitEffect(state, card, { outcome: "stun" }) !== "none") return false;

  card.stunned = true;
  // R87 — the ONE Stun exit emits "becameStunned" (424.1). Emission is gated on
  // a source declaring it, so states without such a card serialize identically.
  // S1 — `by` (optional) snapshots the stunner for "When you Stun …".
  markStunned(state, card, by);
  state.resolutionTraces.push(`stun:${card.instanceId} (424.1)`);
  return true;
}

/**
 * Read-only helper: is this card currently Stunned? (424.1.a — binary.)
 * Non-Board cards can never be Stunned; the flag is cleared on leaving the
 * Board, so no zone check is needed here.
 */
export function isStunned(card: CardInstance): boolean {
  return card.stunned === true;
}
