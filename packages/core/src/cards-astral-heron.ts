/**
 * Astral Heron (ven-044-166) — Unit, 7 Energy, Calm, Might 7. Bird.
 *   "When you play your first card each turn, if I'm at a battlefield, the next
 *    card you play this turn costs {2 Energy}{2 Rainbow} less."
 *
 * Only the trigger lives here. The discount itself is the shared mechanism in
 * next-card-discount.ts (grant on resolve; price through applyNextCardDiscount;
 * consume on the completed play in markCardPlayed) — no card-specific pricing.
 *
 * Rule anchors:
 *  - 420.4.a (`cardPlayed`, any card type), 383.2.a.1 (additional condition).
 *  - "first card each turn": the shared event collector observes the first
 *    completed-play occurrence even while Heron is absent. Its identity is
 *    (turn, completion sequence), independent of physical IDs or finalization
 *    order. Countered / aborted plays never emit a completed-play event.
 *    Plays on EITHER player's turn count (the card says "each turn", not "your
 *    turn"; the first-completion window is per player and per turn number).
 *  - "if I'm at a battlefield": part of the fulfilled trigger condition,
 *    checked once; moving or removing the source later does not undo it
 *    (383.2.a.1, 359.3.f.3).
 *  - Activated abilities, Hide, and tokens never count as completed card plays
 *    (Q1a/Q1c/Q1d).
 *  - 420.5 / 317.2: the granted credit is "this turn" only; see
 *    next-card-discount.ts (expireNextCardDiscounts).
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import type { GameState } from "./types.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { grantNextCardDiscount } from "./next-card-discount.js";
import { CARD_PLAYED_TRIGGER_WHEN } from "./triggers.js";

export const ASTRAL_HERON_ENTITY_ID = "Astral Heron::Unit";
/** Printed "{2 Energy}" reduction of the next card. */
export const ASTRAL_HERON_ENERGY_REDUCTION = 2;
/** Printed "{2 Rainbow}" reduction of the next card's Power component. */
export const ASTRAL_HERON_RAINBOW_REDUCTION = 2;

/** 383.2.a.1 / "if I'm at a battlefield": the Unit is on a Battlefield (not a Base). */
function isAtBattlefield(state: GameState, instanceId: string): boolean {
  return state.battlefields.some((battlefield) =>
    battlefield.units.some((unit) => unit.instanceId === instanceId),
  );
}

export const AstralHeron: CardDefinition = {
  entityId: ASTRAL_HERON_ENTITY_ID,
  name: "Astral Heron",
  cardType: "Unit",
  cost: { energy: 7, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability"],
  supportNotes: [],
  ruleBasis:
    "ven-044-166; 'When you play your first card each turn, if I'm at a battlefield, " +
    "the next card you play this turn costs {2 Energy}{2 Rainbow} less.' — core-20261009: 420.4.a (cardPlayed), " +
    "383.2.a.1, 359.3.f.3 (condition checked at fulfilment), 420.5 / 317.2 (the " +
    "credit lasts this turn), 356.4.c.1 / 356.4.c.2 / 356.6 (component clamp).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: CARD_PLAYED_TRIGGER_WHEN,
      condition: (state, source, event) =>
        event?.kind === "cardPlayed" &&
        event.playerId === source.controllerId &&
        event.firstCardOfTurn === true &&
        isAtBattlefield(state, source.instanceId),
      ruleBasis:
        "ven-044-166 — 'When you play your first card each turn, if I'm at a battlefield, " +
        "the next card you play this turn costs {2 Energy}{2 Rainbow} less.' (core-20261009: 383.2.a.1, 384.2, 420.4.a, 420.5)",
      resolve: (ctx: ResolveContext) => {
        // 383.2.a.1 / 359.3.f.3: the condition already held at fulfilment.
        grantNextCardDiscount(ctx.state, ctx.item.controllerId, {
          sourceInstanceId: ctx.item.instanceId,
          energy: ASTRAL_HERON_ENERGY_REDUCTION,
          rainbow: ASTRAL_HERON_RAINBOW_REDUCTION,
        });
        ctx.log(
          `Astral Heron: first card this turn — your next card costs ` +
            `${ASTRAL_HERON_ENERGY_REDUCTION} Energy and ${ASTRAL_HERON_RAINBOW_REDUCTION} Rainbow less (this turn)`,
        );
      },
    },
  ],
};

/** Idempotent global registration. */
export function registerAstralHeronDefinitions(): void {
  if (hasCardDefinition(AstralHeron.entityId)) return;
  registerCard(AstralHeron);
}
