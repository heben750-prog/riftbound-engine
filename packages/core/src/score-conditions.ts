/**
 * Score-condition evaluator (383.2.a.1 / 383.2.c).
 *
 * Evaluates a `ScoreConditionIR` at TRIGGER-JUDGEMENT time (triggers.ts
 * `conditionFulfilled`), i.e. against the state after the Score event was
 * processed and before the trigger enters the Chain. No pre-event snapshot, no
 * re-check at resolution. Pure and deterministic: no RNG, no mutation.
 */
import { isUnitInstance } from "./unit-type.js";
import type { ScoreConditionIR } from "./compiled-ir.js";
import type { CardInstance, GameState } from "./types.js";
import type { TriggerEvent } from "./triggers.js";
import { UnsupportedRule } from "./effects.js";

export function evalScoreCondition(
  state: GameState,
  source: CardInstance,
  event: TriggerEvent | undefined,
  cond: ScoreConditionIR,
): boolean {
  if (event === undefined || (event.kind !== "conquered" && event.kind !== "held")) {
    // Fail closed: a Score condition is meaningless off a Score event.
    return false;
  }
  switch (cond.kind) {
    case "excessAssignedAtLeast": // 467.2.c.4: read from the event, never recomputed
      return event.kind === "conquered" && event.excessAssigned !== undefined && event.excessAssigned >= cond.n;
    case "friendlyUnitsAtScoredBf": {
      // Current (post-event) count of the scoring player's Units at the scored battlefield.
      const bf = state.battlefields[event.battlefieldIndex];
      if (bf === undefined) {
        throw new UnsupportedRule("383.2.a.1", `score condition: no battlefield ${event.battlefieldIndex}`);
      }
      const n = bf.units.filter(
        (u) =>
          !u.hidden &&
          isUnitInstance(u) &&
          u.controllerId === event.playerId &&
          !(cond.excludeSelf && u.instanceId === source.instanceId),
      ).length;
      return cond.cmp === ">=" ? n >= cond.n : n === cond.n;
    }
    case "controlledRunesAtMost":
      return state.players[event.playerId]!.runeBoard.length <= cond.n;
    case "wasUncontrolled": // event-carried snapshot (471.1.b rewrites the controller)
      return event.kind === "conquered" && event.wasUncontrolled === true;
  }
}

/** Lower a ScoreConditionIR to the existing `def.condition` predicate shape. */
export function compileScoreCondition(
  cond: ScoreConditionIR,
): (state: GameState, source: CardInstance, event?: TriggerEvent) => boolean {
  return (state, source, event) => evalScoreCondition(state, source, event, cond);
}
