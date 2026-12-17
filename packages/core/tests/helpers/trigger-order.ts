import { expect } from "vitest";
import { applyAction, getLegalActions, mulberry32, type GameState } from "../../src/index.js";
import { triggerAbilitySpecForEntry } from "../../src/triggers.js";

/** Fixture election: play mandatory, choice-free items in collection order.
 * Targets, optional performance, modes and payments belong to the scenario.
 * Mutates the fixture reference, like runTriggerPass, through legal actions.
 */
export function electCollectionOrder(state: GameState): void {
  for (let guard = 0; state.triggerQueue?.some(entry => entry.pending); guard++) {
    if (guard > 100) throw new Error("fixture trigger ordering did not finish");
    const offers = state.players.flatMap(player => getLegalActions(state, player.id))
      .filter(action => action.type === "finalizeTrigger");
    const action = offers.find(action => {
      const spec = triggerAbilitySpecForEntry(state, state.triggerQueue![action.triggerIndex]!);
      return !spec?.optional && !spec?.costWithinInstruction &&
        Object.keys(action).every(key => ["type", "player", "triggerIndex"].includes(key));
    });
    if (!action) return;
    const result = applyAction(state, action, mulberry32(state.seed));
    expect(result.error, JSON.stringify(action)).toBeUndefined();
    for (const key of Object.keys(state)) if (!(key in result.state)) delete (state as unknown as Record<string, unknown>)[key];
    for (const [key, value] of Object.entries(result.state)) {
      if (Object.getOwnPropertyDescriptor(state, key)?.writable !== false) {
        (state as unknown as Record<string, unknown>)[key] = value;
      }
    }
  }
}
