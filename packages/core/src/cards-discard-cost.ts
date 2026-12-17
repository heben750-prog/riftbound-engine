/**
 * R46 — real cards that print "discard N as an additional cost to play me".
 *
 * Consumers implemented in this slice:
 *  - Brazen Buccaneer (ogn-002-298): "As you play me, you may discard 1 as an
 *    additional cost. If you do, reduce my cost by [2]." Cost only — no other
 *    rules text.
 *  - Zed, From the Shadows (ven-023-166): "You may discard 1 as an additional
 *    cost to play me. When you play me, if you paid the additional cost, play
 *    a 0 Might Shadow Clone unit token." The token body is defined by
 *    `tokens.ts` (TOKEN_SPECS["Shadow Clone::Unit"], 187.11).
 *
 * The payment seam lives in actions.ts (`openPlayDiscardCost` +
 * `GameState.pendingPlay`); `discard.ts` owns the pause and the discard move.
 * This module is data + the one card-specific paid branch.
 */
import type { DiscardCostSpec } from "./discard.js";
import type { GameState, PlayerId } from "./types.js";
import { registerCard, type CardDefinition } from "./carddefs.js";
import { playCreatedUnitToken } from "./actions.js";

export const ZED_FROM_THE_SHADOWS_DISCARD_COST: DiscardCostSpec = Object.freeze({
  count: 1,
  optional: true,
});

/** ven-023-166: "a 0 Might Shadow Clone unit token" (187.11). */
export const SHADOW_CLONE_TOKEN_ENTITY_ID = "Shadow Clone::Unit";

/**
 * Zed's paid branch: create the 0 Might Shadow Clone token at its
 * controller's Base ("play a ... token", 440.1/440.2). The token body and its
 * printed attack ability are already part of `tokens.ts`.
 */
export function resolveZedDiscardCostBranch(state: GameState, playerId: PlayerId, paid: boolean): void {
  if (!paid) return;
  playCreatedUnitToken(state, {
    tokenEntityId: SHADOW_CLONE_TOKEN_ENTITY_ID,
    controllerId: playerId,
    location: "base",
  });
}

// ─── Brazen Buccaneer (ogn-002-298) ──────────────────────────

/**
 * Brazen Buccaneer — Unit, Fury, Energy 6, Might 5, no Power (verified against
 *
 * "As you play me, you may discard 1 as an additional cost. If you do, reduce
 * my cost by [2]." There is no other rules text: the whole card is the cost
 * model (`discardCost.energyReduction`) plus the standard Unit play.
 */
export const BrazenBuccaneer: CardDefinition = {
  entityId: "Brazen Buccaneer::Unit",
  name: "Brazen Buccaneer",
  cardType: "Unit",
  cost: {
    energy: 6,
    powerAmount: 0,
    powerDomain: "Fury",
    discardCost: { count: 1, optional: true, energyReduction: 2 },
  },
  targets: [],
  // R46 discard-cost play model + R60 WP-A: "discard" attributes the underlying
  // hand→Trash primitive (discard.ts); "discard-cost" attributes the optional
  // additional-cost PLAY MODEL (CardDefinition.cost.discardCost).
  requires: ["discard-cost", "discard"],
  supportNotes: [],
  ruleBasis:
    "ogn-002-298 (Fury Unit, 6 Energy / 5 Might); rules 131/356.1 (cost), " +
    "423.2.a/422.3 (discard as an additional cost, paid in full or not at " +
    "all), 356.1 (printed cost reduction tied to paying it) — 'As you play " +
    "me, you may discard 1 as an additional cost. If you do, reduce my cost " +
    "by [2].'",
  resolve: () => {},
};
registerCard(BrazenBuccaneer);

// ─── Zed, From the Shadows (ven-023-166) ─────────────────────

/**
 * Zed, From the Shadows — Unit, Fury, Energy 4, Power 1, Might 4 (verified
 *
 * The optional discard is the play-time additional cost. The linked Play
 * Effect is CONDITIONAL, not optional: it fires exactly when the additional
 * cost was paid (`CardInstance.paidDiscardCost`, 383.2.a.1) and creates a
 * Shadow Clone token at Base (187.11 / 439).
 */
export const ZedFromTheShadows: CardDefinition = {
  entityId: "Zed From the Shadows::Unit",
  name: "Zed, From the Shadows",
  cardType: "Unit",
  cost: {
    energy: 4,
    powerAmount: 1,
    powerDomain: "Fury",
    discardCost: { count: 1, optional: true },
  },
  targets: [],
  // R46 + R60 WP-A: "discard" for the hand→Trash primitive; "discard-cost" for
  // the optional additional-cost play model; "triggered-ability" and
  // "token-create" for the when-played Shadow Clone branch.
  requires: ["discard-cost", "discard", "triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "ven-023-166 (Fury Champion Unit, 4 Energy / 1 Power / 4 Might); rules " +
    "423.2.a/422.3 (optional discard additional cost), 383.4.a/383.4.a.2 " +
    "(when you play me), 383.2.a.1 (if you paid the additional cost), 187.11 " +
    "(0 Might Shadow Clone token), 439 (create the token) — 'You may discard " +
    "1 as an additional cost to play me. When you play me, if you paid the " +
    "additional cost, play a 0 Might Shadow Clone unit token.'",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      // 383.2.a.1: the "if you paid the additional cost" clause belongs to the
      // trigger Condition. The marker is written by the unit play path only
      // when the discard cost was actually paid.
      condition: (_state, source) => source.paidDiscardCost === true,
      ruleBasis:
        "383.4.a / 383.4.a.2 / 383.2.a.1 / 187.11 / 439 — 'When you play me, " +
        "if you paid the additional cost, play a 0 Might Shadow Clone unit " +
        "token.'",
      resolve: (ctx) => {
        resolveZedDiscardCostBranch(ctx.state, ctx.item.controllerId, true);
        ctx.log(
          `Zed, From the Shadows: additional discard cost paid — created a Shadow Clone token (187.11)`,
        );
      },
    },
  ],
};
registerCard(ZedFromTheShadows);
