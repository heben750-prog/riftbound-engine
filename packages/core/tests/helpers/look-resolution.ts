import { expect } from "vitest";
import { applyAction, getCardDefinition, getLegalActions, getObservation, mulberry32, validateAction, type GameState, type PlayerId } from "../../src/index.js";

export function predictReplaySubmissions(recycle: string[]): string[][] {
  return recycle.length > 1 ? [recycle, [...recycle], [...recycle].reverse()] : [recycle];
}

/** 359.3.c–d, 437.2.a: both players can react before the instruction exposes the owner's look. */
export function openLook(played: GameState, seed: number, previousLook?: string[]): GameState {
  const item = played.chain.at(-1)!;
  const owner = item.controllerId;
  const opponent: PlayerId = owner === 0 ? 1 : 0;
  let state = played;
  for (const player of [owner, opponent]) {
    expect(state.priorityHolderId).toBe(player);
    expect(state.chain.at(-1)?.chainItemId).toBe(item.chainItemId);
    for (const viewer of [owner, opponent]) {
      expect(getObservation(state, viewer).predictLooked).toEqual(viewer === owner ? previousLook : undefined);
      expect(getLegalActions(state, viewer).some(action => action.type === "choosePredict")).toBe(false);
      expect(validateAction(state, { type: "choosePredict", player: viewer, recycle: [] }).valid).toBe(false);
      const premature = applyAction(state, { type: "choosePredict", player: viewer, recycle: [] }, mulberry32(seed));
      expect(premature.error).toBeDefined();
      expect(premature.state).toBe(state);
    }
    expect(validateAction(state, { type: "passPriority", player: player === owner ? opponent : owner }).valid).toBe(false);
    const pass = { type: "passPriority", player } as const;
    expect(getLegalActions(state, player)).toContainEqual(pass);
    const result = applyAction(state, pass, mulberry32(seed));
    expect(result.error).toBeUndefined();
    state = result.state;
  }
  const count = getCardDefinition(item.entityId)!.predictCount!;
  const expectedLook = [...state.players[owner].mainDeck].reverse().slice(0, count).map(card => card.instanceId);
  expect(state.predictRecords).toEqual(played.predictRecords);
  expect(state.predictChoice?.looked).toEqual(expectedLook);
  expect(state.predictChoice).toMatchObject({ playerId: owner, sourceEntityId: item.entityId, answered: false });
  expect(getObservation(state, owner).predictLooked).toEqual(state.predictChoice!.looked);
  expect(getObservation(state, opponent).predictLooked).toBeUndefined();
  expect(getLegalActions(state, owner).some(action => action.type === "choosePredict")).toBe(true);
  expect(validateAction(state, { type: "choosePredict", player: opponent, recycle: [] }).valid).toBe(false);
  expect(validateAction(state, { type: "passPriority", player: state.priorityHolderId }).valid).toBe(false);
  return state;
}
