/**
 * Nth-time Move Condition — Yasuo Windrider (ogn-205-298, sfd-235-221).
 *
 * Printed (Unit, 5 Energy / 1 Chaos Power, Might 4, Champion):
 *   "[Ganking] (I can move from battlefield to battlefield.)
 *    The third time I move in a turn, you score 1 point."
 *
 * 383.2.a — "The Nth time …" is a Condition fulfilled only by the Nth occurrence
 * this turn. The per-instance count is `GameState.movesThisTurn`, written by the
 * single Move producer (`effects.ts::recordMove`) and snapshotted onto each
 * `moved` event (`moveOrdinal`, 383.2.c: judged against the count AT the Move).
 * Counting is per instanceId (a unit that leaves and returns is a new instance;
 * a control change keeps the count), and Hidden plays / Recalls are not Moves.
 *
 * 473.1.a.1 — the Score is effect-driven (`gainPoints`), like Tryndamere
 * Barbarian: no Battlefield Score event, no Final Point ledger entry.
 *
 * Opt-in via `registerYasuoWindrider()`, called from `cards-real.ts` so the
 * global census picks it up.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { gainPoints } from "./scoring.js";

export const YASUO_WINDRIDER_ENTITY_ID = "Yasuo Windrider::Unit";

/**
 * Unit, 5 Energy / 1 Chaos, Might 4. [Ganking] is read from the CardLookup
 * (810) and is not re-declared as an ability here.
 */
export const YasuoWindrider: CardDefinition = {
  entityId: YASUO_WINDRIDER_ENTITY_ID,
  name: "Yasuo Windrider",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "move", "ganking", "score-modification"],
  supportNotes: [],
  ruleBasis:
    "ogn-205-298; '[Ganking] … The third time I move in a turn, you score 1 point.' — " +
    "383.2.a (Nth-time Condition, per instance), 383.2.c (count judged at the Move), " +
    "383.1.b (simultaneous fulfilment triggers once), 317.2 (count cleared at turn end), " +
    "473.1.a.1 (effect-driven point), 810 (Ganking).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "moved",
      nthTimeThisTurn: 3,
      ruleBasis:
        "383.2.a — 'The third time I move in a turn, you score 1 point.' (383.2.c, 473.1.a.1)",
      resolve: (ctx) => {
        gainPoints(ctx.state, ctx.item.controllerId, 1);
        ctx.log("Yasuo Windrider: third Move this turn; controller scores 1 point (383.2.a)");
      },
    },
  ],
};

/** Idempotent global registration. */
export function registerYasuoWindrider(): void {
  if (!hasCardDefinition(YASUO_WINDRIDER_ENTITY_ID)) registerCard(YasuoWindrider);
}
