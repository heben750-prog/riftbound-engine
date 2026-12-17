/**
 * Vex — Apathetic (unl-150-219, Unit, Epic, 4 Energy + 1 Chaos, 4 Might).
 *
 * Official text (cards-20261031.json, verbatim):
 *   "[Deflect]
 *    When an opponent plays a unit while I'm at a battlefield, [Stun] it.
 *    They can't move it this turn."
 *
 * Rule basis (core-20261009):
 *  - 809.1 / 809.1.c: [Deflect] — opponents pay one rainbow rune to choose
 *    this card as a spell or ability target. The keyword is registered as a
 *    definition flag (`deflect: true`); `deflect.ts` handles the tax at play
 *    time. Existing behavior, not new here.
 *  - 383.2.c / 383.2.c.2: "while I'm at a battlefield" — the source (Vex)
 *    must be on the Board in zone "battlefield" when the trigger is evaluated.
 *    Implemented as a `condition` check (`source.zone === "battlefield"`).
 *  - 383.4.a: "When an opponent plays a unit" — the `unitPlayed` event with
 *    `event.playerId !== source.controllerId` (the playing player is an opponent).
 *  - 355.9.b: "it" = the unit that was played — `ctx.item.eventSourceInstanceId`.
 *    Populated onto the queue entry by triggers.ts (VEX addition).
 *  - 424.1 / 423.1.a.1: [Stun] the target unit. `stunUnit` is idempotent.
 *  - "They can't move it this turn." — sets `CardInstance.cannotMoveThisTurn = true`
 *    on the same target. Restriction is read by BOTH move enumeration and move
 *    validation in actions.ts (`unitCannotMoveThisTurn`). Expires at end-of-turn
 *    cleanup in turn.ts (`clearCannotMoveThisTurn`, 317.2.c).
 *  - The restriction is MANDATORY (not "may") and fires even on a unit that is
 *    already Stunned — the two effects are independent (424.1 / 143.4).
 *  - Vex does NOT stun/restrict friendly units played to the same battlefield,
 *    nor units played by the opponent to their own base (zone check on `unitPlayed`
 *    event: 383.4.a only triggers on the event that matches; "while I'm at a
 *    battlefield" narrows the window, not the target's location).
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { getCardDefinition, registerCard } from "./carddefs.js";
import { OPPONENT_UNIT_PLAYED_TRIGGER_WHEN } from "./triggers.js";
import { stunUnit } from "./stun.js";
import { findBoardCard } from "./gear.js";

export const VEX_APATHETIC_ENTITY_ID = "Vex Apathetic::Unit";

/**
 * Vex — Apathetic (unl-150-219). See the file header for the rule basis.
 */
export const VexApathetic: CardDefinition = {
  entityId: VEX_APATHETIC_ENTITY_ID,
  name: "Vex - Apathetic",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["deflect", "triggered-ability", "stun", "cannot-move-this-turn"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-150-219; '[Deflect] When an opponent plays a unit while I'm at a " +
    "battlefield, [Stun] it. They can't move it this turn.' — 809.1/809.1.c (Deflect), " +
    "383.4.a (unitPlayed), 383.2.c/383.2.c.2 (while I'm at a battlefield = source.zone " +
    "battlefield), 383.3.a (opponent = event.playerId !== source.controllerId), 424.1 (Stun), " +
    "423.1.a.1 (idempotent), 317.2.c (cannotMoveThisTurn expires end of turn).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: OPPONENT_UNIT_PLAYED_TRIGGER_WHEN,
      ruleBasis:
        "core-20261009: unl-150-219 — 'When an opponent plays a unit while I'm at a battlefield, " +
        "[Stun] it. They can't move it this turn.' (383.4.a, 383.2.c.2, 383.3.a, 424.1, 317.2.c)",
      condition: (_state, source, _event) =>
        // 383.2.c.2: "while I'm at a battlefield" — source must be in zone "battlefield"
        source.zone === "battlefield",
      resolve: (ctx: ResolveContext) => {
        const targetId = (ctx.item as typeof ctx.item & { triggerEventSourceInstanceId?: string })
          .triggerEventSourceInstanceId;
        if (targetId === undefined) {
          ctx.log(
            "Vex Apathetic: no eventSourceInstanceId on trigger entry — effect skipped (defensive, 355.9.b)",
          );
          return;
        }
        const target = findBoardCard(ctx.state, targetId);
        if (target === undefined) {
          // 359.3.e.5: target left the board before resolution — instruction ignored.
          ctx.log(
            `Vex Apathetic: target ${targetId} is no longer on the Board — effect ignored (359.3.e.5)`,
          );
          return;
        }
        // 424.1: [Stun] it.
        const newlyStunned = stunUnit(ctx.state, targetId, {
          playerId: ctx.item.controllerId,
          instanceId: ctx.item.instanceId,
        });
        ctx.log(
          `Vex Apathetic: stunned ${targetId} (${newlyStunned ? "newly stunned" : "already stunned — no-op per 423.1.a.1"}) (424.1)`,
        );
        // "They can't move it this turn." — instance-level, turn-scoped restriction.
        // Set regardless of whether the stun was a no-op; the two effects are independent.
        target.cannotMoveThisTurn = true;
        ctx.log(
          `Vex Apathetic: ${targetId} cannotMoveThisTurn = true — expires end of turn (317.2.c)`,
        );
      },
    },
  ],
};

/**
 * Vex — Apathetic is a standard UNL printing (non-RAD): registered in the
 * main unit scope via `registerCard`. Idempotent guard matches the project
 * convention (see registerStarSpring, registerProdW3All).
 */
export function registerVexApathetic(): void {
  if (getCardDefinition(VEX_APATHETIC_ENTITY_ID) === undefined) {
    registerCard(VexApathetic);
  }
}
