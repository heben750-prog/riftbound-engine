import { expect } from "vitest";
import { applyAction, getLegalActions, mulberry32, type GameState } from "../../src/index.js";
import { electCollectionOrder } from "./trigger-order.js";

/** Pass the Ending response windows, retaining each real player question. */
export function advanceEnding(state: GameState): GameState {
  let current = state;
  for (let guard = 0; current.phase === "ending"; guard++) {
    if (guard > 100) throw new Error("fixture Ending did not finish");
    if (current.pendingEffectCount || current.pendingTriggerCost || current.pendingRuneChoice ||
        current.pendingSequentialChoice || current.pendingInstructionCost || current.pendingTokenPlacement) return current;
    electCollectionOrder(current);
    if (current.triggerQueue?.some(entry => entry.pending)) return current;
    const action = getLegalActions(current, current.priorityHolderId).find(action => action.type === "passPriority");
    expect(action, "Ending response pass").toBeDefined();
    const result = applyAction(current, action!, mulberry32(current.seed));
    expect(result.error).toBeUndefined();
    current = result.state;
  }
  return current;
}
