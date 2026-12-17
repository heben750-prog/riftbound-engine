/**
 * The Arena's Greatest — ogn-290-298 (Origins #290, Uncommon, Colorless Battlefield).
 * Text: "At the start of each player's first Beginning Phase, that player gains 1 point."
 *
 * IMPLEMENTED. A Battlefield-sourced triggered ability registered in the separate
 * `battlefieldRegistry` (carddefs.ts), so `allCardDefinitions()` is unchanged.
 *
 *  - Window: per GAME per player. The first Beginning Phase of each player queues the
 *    ability once; the spent mark is `PlayerState.firstBeginningPhaseSpent`, written
 *    only at that queue step (optional; untouched games keep their serialised bytes).
 *  - Collector: `triggers.ts::collectBattlefieldFirstBeginningPhaseTriggers`, a dedicated
 *    walk that does not depend on Battlefield control (190.6.b).
 *  - Acting player: the Turn Player whose Beginning Phase it is ("that player").
 *  - Effect: `gainPoints` (473.1.a.1) — the same primitive as the other effect-driven
 *    point gains; no Score event is recorded and no Conquer/Hold ledger is touched.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { registerCardIfNeeded } from "./carddefs.js";
import { gainPoints } from "./scoring.js";

export const ARENAS_GREATEST_ENTITY_ID = "The Arenas Greatest::Battlefield";

/** Battlefields are never played: they print no cost. 0 is the inert placeholder. */
const BATTLEFIELD_COST = { energy: 0, powerAmount: 0, powerDomain: "Colorless" };

/** Printed effect: "that player gains 1 point." */
export const ARENAS_GREATEST_POINTS = 1;

export const ArenasGreatest: CardDefinition = {
  entityId: ARENAS_GREATEST_ENTITY_ID,
  name: "The Arena's Greatest",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability"],
  // Empty: a non-empty supportNotes is a PARTIAL marker and blocks strict readiness.
  supportNotes: [],
  ruleBasis:
    "core-20261009: ogn-290-298 — 'At the start of each player's first Beginning Phase, " +
    "that player gains 1 point.' — 315.2.a / 383.2.a (the Beginning Phase is the trigger point), " +
    "190.6.b (uncontrolled Battlefield: the Turn Player adds the ability to the Chain), " +
    "473.1.a.1 (effect-driven point gain, not a Conquer/Hold Score)",
  triggeredAbilities: [
    {
      when: "beginningPhase",
      firstBeginningPhaseEachPlayer: true,
      ruleBasis:
        "core-20261009: ogn-290-298 — first Beginning Phase per player (315.2.a, 383.2.a, 190.6.b)",
      targets: [],
      resolve: (ctx: ResolveContext) => {
        gainPoints(ctx.state, ctx.item.controllerId, ARENAS_GREATEST_POINTS);
        ctx.log(
          `The Arena's Greatest: player ${ctx.item.controllerId} gains ${String(ARENAS_GREATEST_POINTS)} point (first Beginning Phase, 473.1.a.1)`,
        );
      },
    },
  ],
  // A Battlefield is never a Chain item on its own; its effect is the triggered ability above.
  resolve: () => {},
};

/**
 * Register The Arena's Greatest (idempotent). OPT-IN, deliberately not a module side effect:
 * `battlefieldDefinitions` (execution-table-sources.ts) digests the Battlefield registry into
 * `executionConfig.configId`, so a default-on registration would change the full state hash of
 * every game in the engine, including games that never contain this Battlefield. Callers that
 * admit or play a deck listing it call this first (see scripts/export-real-match.mts and
 * scripts/master-yi-hartford-verify.mts). Un-registered, the card is BLOCKED (fail-closed).
 */
export function registerArenasGreatest(): void {
  registerCardIfNeeded("battlefield", ArenasGreatest);
}
