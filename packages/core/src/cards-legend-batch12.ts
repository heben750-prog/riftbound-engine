/**
 * LEGEND-12 — Agony's Embrace (rad-153-167; RAD set, Legend, Body / Chaos).
 *
 *   "Once each turn, when you play a card from face down, draw 1. Then, if it's not your turn, discard 1."
 *
 * Status: FULL (pending the LEGEND-12 acceptance run; see tests/legend-batch12-agony-embrace.test.ts).
 *
 *  - 174.2.b / 384.2 / 174.8: the Legend is an ACTIVE permanent in its controller's Legend Zone, so the
 *    ability is declared `sourceZone: "legendZone"` and walked by triggers.ts `collectLegendSourcedTriggers`.
 *  - 811.1.c.3 / 811.1.b: "play a card from face down" is a play; the existing `cardPlayed` event carries
 *    `fromFacedown: true` (actions.ts playFromHidden branch). A Hand play carries no `fromFacedown`.
 *  - 383.2.a.1: "you" is the Legend's controller — `event.playerId === source.controllerId`. An opponent's
 *    face-down play does not fulfil the Condition.
 *  - 383.3.e.1 "Once each turn": the existing `onceEachTurn` performance window, written to the existing
 *    `triggerPerformances` ledger at Chain placement (triggers.ts placement site) and cleared at end of turn
 *    (317.2). No new GameState field, so `semanticStateHash` is unchanged for every other game.
 *    The window covers the WHOLE ability (draw AND the conditional discard), because the printed text is one
 *    ability: a second face-down play in the same turn does not trigger it at all.
 *  - 121 draw 1: `drawCards` (effects.ts) with the injected RNG (determinism unchanged).
 *  - "Then, if it's not your turn, discard 1": the discard is performed AFTER the draw (linked, in text order).
 *    The condition is evaluated at resolution — `state.turnPlayerId !== controller`. Discard is a forced
 *    instruction (no "you may"), so it uses the existing discard pause (423.1.a via `beginDiscard`).
 *    An empty hand after the draw makes the instruction negated (422.4 / 423.4) — `beginDiscard` returns false
 *    and no pause is written.
 *  - Resume safety: a paused discard re-enters `resolve` with `item.discardAnswered === true`. The draw has
 *    already happened at that point, so the resume returns without drawing again (same guard shape as
 *    Corrupt Enforcer / batch25).
 *
 * No new semanticStateHash field: the state written is the existing hand / deck / trash zones, the existing
 * discard pause, and the existing `triggerPerformances` ledger.
 */
import type { CardDefinition, ResolveContext, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { drawCards } from "./effects.js";
import { beginDiscard, DiscardPauseSignal } from "./discard.js";
import { CARD_PLAYED_TRIGGER_WHEN } from "./triggers.js";

export const AGONY_EMBRACE_ENTITY_ID = "Agony s Embrace::Legend";

/** "draw 1" — 121 / 431. */
export const AGONY_EMBRACE_DRAW_COUNT = 1;
/** "discard 1" — 423.1.a. */
export const AGONY_EMBRACE_DISCARD_COUNT = 1;

/**
 * "Once each turn, when you play a card from face down, draw 1. Then, if it's not your turn, discard 1."
 * (383.2.a.1 "you", 811.1.c.3 play from face down, 383.3.e.1 once each turn, 174.2.b / 384.2 Legend Zone).
 */
const agonyFaceDownPlay: TriggeredAbilityDefinition = {
  when: CARD_PLAYED_TRIGGER_WHEN,
  sourceZone: "legendZone",
  onceEachTurn: true,
  condition: (_state, source, event) =>
    event?.kind === "cardPlayed" &&
    event.fromFacedown === true &&
    event.playerId === source.controllerId,
  ruleBasis:
    "core-20261009: rad-153-167; 'Once each turn, when you play a card from face down, draw 1. Then, if it's not " +
    "your turn, discard 1.' — 383.3.e.1 (once each turn, whole ability), 811.1.c.3 / 811.1.b (play from face " +
    "down), 383.2.a.1 ('you' = controller), 174.2.b / 384.2 (Legend Zone source), 121 (draw), 423.1.a / 422.4 " +
    "(discard; empty hand negates).",
  resolve: (ctx: ResolveContext) => {
    const item = ctx.item;
    const controllerId = item.controllerId;
    // Resume after an answered discard: the draw already happened before the pause (guard, see header).
    if (item.discardAnswered === true) return;

    // Instruction 1 — draw 1.
    drawCards(ctx.state, controllerId, AGONY_EMBRACE_DRAW_COUNT, ctx.rng);
    ctx.log(`Agony's Embrace: player ${controllerId} draws ${AGONY_EMBRACE_DRAW_COUNT} (face-down play, once each turn)`);

    // Instruction 2 — "Then, if it's not your turn, discard 1."
    if (ctx.state.turnPlayerId === controllerId) {
      ctx.log("Agony's Embrace: it is your turn — no discard");
      return;
    }
    if (beginDiscard(ctx.state, item.chainItemId, controllerId, AGONY_EMBRACE_DISCARD_COUNT)) {
      ctx.log(`Agony's Embrace: not your turn — player ${controllerId} must discard ${AGONY_EMBRACE_DISCARD_COUNT} (423.1.a)`);
      throw new DiscardPauseSignal();
    }
    ctx.log("Agony's Embrace: not your turn, but hand is empty — discard negated (422.4 / 423.4)");
  },
};

export const AgonysEmbrace: CardDefinition = {
  entityId: AGONY_EMBRACE_ENTITY_ID,
  name: "Agony's Embrace",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["triggered-ability", "draw", "discard", "hidden"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: rad-153-167; 'Once each turn, when you play a card from face down, draw 1. Then, if it's not " +
    "your turn, discard 1.' — 174.2.b / 384.2 (Legend Zone), 383.3.e.1 (once each turn), 811.1.c.3 (play from " +
    "face down), 121 (draw 1), 423.1.a / 422.4 (discard 1; empty hand negates).",
  resolve: () => {},
  triggeredAbilities: [agonyFaceDownPlay],
};

// ─── Registration ────────────────────────────────────────────

let registered = false;

/** Register Agony's Embrace (default registry). Idempotent. */
export function registerLegendBatch12(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(AgonysEmbrace.entityId)) registerCard(AgonysEmbrace);
}

registerLegendBatch12();
