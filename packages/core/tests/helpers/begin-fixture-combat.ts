import { expect } from "vitest";
import { applyAction, createUnitToken, getLegalActions, mulberry32, openShowdown, type Action, type CardInstance, type GameState, type PlayerId } from "../../src/index.js";
import { runCleanupTasks } from "../../src/cleanup.js";

function stagedAction(state: GameState, battlefieldIndex?: 0 | 1) {
  const begin = getLegalActions(state, state.turnPlayerId).find(action =>
    action.type === "beginShowdown" && (battlefieldIndex === undefined || action.battlefieldIndex === battlefieldIndex),
  );
  if (!begin) throw new Error(`No legal beginShowdown for battlefield ${battlefieldIndex ?? "(staged)"}`);
  return begin;
}

export function beginFixtureCombat(state: GameState, battlefieldIndex: 0 | 1, seed: number): GameState {
  const result = applyAction(state, stagedAction(state, battlefieldIndex), mulberry32(seed));
  if (result.error !== undefined) throw new Error(result.error);
  return result.state;
}

export function openFixtureCombatBeforeTriggerPass(state: GameState, battlefieldIndex: 0 | 1): void {
  runCleanupTasks(state);
  expect(state.battlefields[battlefieldIndex].stagedShowdown).toBe("combat");
  const begin = stagedAction(state, battlefieldIndex);
  if (begin.type !== "beginShowdown") throw new Error("Expected a legal beginShowdown");
  openShowdown(state, begin.battlefieldIndex);
}

export function designateFixtureCombat(state: GameState, battlefieldIndex: 0 | 1, attacker: PlayerId, seed: number): GameState {
  if (state.battlefields[battlefieldIndex].stagedShowdown !== "combat") return state;
  const otherIndex = battlefieldIndex === 0 ? 1 : 0;
  if (state.battlefields[otherIndex].stagedShowdown === "noncombat") {
    const closed = finishFixtureShowdown(beginAndPassFixtureShowdown(state, otherIndex, seed), seed);
    if (closed.error !== undefined) throw new Error(closed.error);
    state = closed.state;
  }
  const designated = beginFixtureCombat(state, battlefieldIndex, seed);
  expect(designated.battlefields[battlefieldIndex]).toMatchObject({ attackerId: attacker, defenderId: 1 - attacker });
  return designated;
}

export function applyFixtureMove(state: GameState, move: Extract<Action, { type: "moveUnit" }>, seed: number) {
  const legal = getLegalActions(state, move.player).find(action =>
    action.type === "moveUnit" && action.instanceId === move.instanceId && action.destination === move.destination,
  );
  if (!legal) throw new Error(`No legal move for ${move.instanceId} to ${move.destination}`);
  const result = applyAction(state, legal, mulberry32(seed));
  const moved = result.error !== undefined || move.destination === "base"
    ? result.state
    : designateFixtureCombat(result.state, move.destination, move.player, seed);
  return { state: moved, error: result.error };
}

export function attackWithFixtureUnit(state: GameState, unit: CardInstance, seed = 900) {
  return applyFixtureMove(state, {
    type: "moveUnit", player: unit.controllerId, instanceId: unit.instanceId, destination: 0,
  }, seed);
}

export function endFixtureTurn(state: GameState, seed: number): GameState {
  const end = getLegalActions(state, state.turnPlayerId).find(action => action.type === "endTurn");
  if (!end) throw new Error("No legal endTurn");
  const result = applyAction(state, end, mulberry32(seed));
  if (result.error !== undefined) throw new Error(result.error);
  return result.state;
}

export function playAndAwakenFixtureUnit(state: GameState, seed: number) {
  const player = state.turnPlayerId;
  const unit = state.players[player].hand.find(card => card.cardType === "Unit");
  if (!unit) throw new Error("Expected a unit in hand");
  const played = applyAction(state, { type: "playCard", player, instanceId: unit.instanceId }, mulberry32(seed));
  if (played.error !== undefined) throw new Error(played.error);
  return { state: endFixtureTurn(endFixtureTurn(played.state, seed), seed), instanceId: unit.instanceId };
}

export function occupyFixtureBattlefield(state: GameState, tokenEntityId: string, battlefieldIndex: 0 | 1, seed: number): GameState {
  state = endFixtureTurn(state, seed);
  const defender = createUnitToken(state, { tokenEntityId, controllerId: state.turnPlayerId, location: "base", ready: true });
  const moved = applyFixtureMove(state, {
    type: "moveUnit", player: defender.controllerId, instanceId: defender.instanceId, destination: battlefieldIndex,
  }, seed);
  if (moved.error !== undefined) throw new Error(moved.error);
  const closed = finishFixtureShowdown(beginAndPassFixtureShowdown(moved.state, battlefieldIndex, seed), seed);
  if (closed.error !== undefined) throw new Error(closed.error);
  expect(closed.state.battlefields[battlefieldIndex].controllerId).toBe(defender.controllerId);
  return endFixtureTurn(closed.state, seed);
}

function legalPass(state: GameState) {
  const onChain = state.chain.length > 0;
  const holder = onChain ? state.priorityHolderId : state.focusHolderId;
  const type = onChain ? "passPriority" : "passInShowdown";
  if (holder === null || (!onChain && !state.activeShowdown)) throw new Error(`No holder for ${type}`);
  const pass = getLegalActions(state, holder).find(action => action.type === type);
  if (!pass) throw new Error(`No legal ${type} for player ${holder}`);
  return pass;
}

export function beginAndPassFixtureShowdown(staged: GameState, battlefieldIndex: 0 | 1, seed: number) {
  const state = beginFixtureCombat(staged, battlefieldIndex, seed);
  if (!state.activeShowdown) throw new Error("Expected an active fixture showdown");
  return applyAction(state, legalPass(state), mulberry32(seed));
}

export function finishFixtureShowdown(result: ReturnType<typeof applyAction>, seed: number) {
  for (let steps = 0; result.state.activeShowdown && result.error === undefined; steps++) {
    if (steps >= 60) throw new Error("Fixture showdown did not close");
    result = applyAction(result.state, legalPass(result.state), mulberry32(seed));
  }
  return result;
}

export function closeFixtureNoncombat(state: GameState, battlefieldIndex: 0 | 1, seed: number): GameState {
  if (state.battlefields[battlefieldIndex].stagedShowdown !== "noncombat") throw new Error("Expected a staged noncombat showdown");
  const closed = finishFixtureShowdown(beginAndPassFixtureShowdown(state, battlefieldIndex, seed), seed);
  if (closed.error !== undefined) throw new Error(closed.error);
  return closed.state;
}

export function driveFixtureCombat(
  state: GameState,
  step: (state: GameState, action: Action) => GameState,
  stopAtPendingTrigger = false,
): GameState {
  for (let steps = 0; steps < 60; steps++) {
    if (state.chain.length || state.activeShowdown) {
      state = step(state, legalPass(state));
    } else if (state.pendingReplacementChoice || state.pendingCombatResume) {
      throw new Error("Fixture combat requires a replacement choice");
    } else if (state.triggerQueue?.some(entry => entry.pending)) {
      if (stopAtPendingTrigger) return state;
      throw new Error("Fixture combat requires a trigger choice");
    } else if (state.battlefields.some(field => field.stagedShowdown)) {
      state = step(state, stagedAction(state));
    } else {
      return state;
    }
  }
  throw new Error("Fixture combat did not settle");
}
