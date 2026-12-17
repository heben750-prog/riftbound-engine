import { describe, expect, it } from "vitest";
import {
  applyAction, createGame, declareGameWonByEffect, gainPoints, getLegalActions, getLegalActionsWithDiagnostics,
  getObservation, mulberry32, processTurnStart,
  replayStateHash, semanticStateHash, validateAction, type Action, type CardInfo, type GameState,
  type PlayerId, type RewindableRng,
} from "../src/index.js";
import { drawWithBurnOut } from "../src/burnout.js";
import { checkVictoryAtCleanup } from "../src/victory.js";

const seats = [0, 1] as const;
const lab = "Dusk Rose Lab::Battlefield";

function freshGame(maxActions = 100) {
  const deck = {
    legendEntityId: "test-legend", championEntityId: "test-unit",
    mainDeckEntityIds: Array<string>(40).fill("test-unit"),
    runeDeckEntityIds: Array<string>(12).fill("test-rune"), battlefieldEntityIds: [lab],
  };
  const seed = 101;
  const rng = mulberry32(seed);
  const types: Record<string, CardInfo["type"]> = {
    "test-unit": "Unit", "test-rune": "Rune", "test-legend": "Legend", [lab]: "Battlefield",
  };
  const state = createGame({
    deck1: deck, deck2: deck, seed, mode: "duel", maxActions, recordEvents: true,
    cardLookup: { lookup: entityId => ({ entityId, type: types[entityId]!,
      energy: 1, might: 1, power: 0, domains: ["Mind"] }) },
  }, rng);
  return { state, rng };
}

function keepHand(state: GameState, rng: RewindableRng) {
  const result = applyAction(state, { type: "mulligan", player: state.priorityHolderId, cardInstanceIds: [] }, rng);
  expect(result.error).toBeUndefined();
  return result.state;
}

function winOnPoints(state: GameState) {
  state.players[0].points = 8;
  checkVictoryAtCleanup(state);
  expect(state).toMatchObject({ isGameOver: true, winnerId: 0, gameOverReason: expect.stringContaining("8 points") });
}

function expectRejected(state: GameState, action: Action, rng: RewindableRng) {
  const before = structuredClone(state);
  const semantic = semanticStateHash(state);
  const replay = replayStateHash(state);
  const rngBefore = rng.getState();
  const verdict = validateAction(state, action);
  const result = applyAction(state, action, rng);
  expect({ semantic: semanticStateHash(result.state), replay: replayStateHash(result.state) }).toEqual({ semantic, replay });
  expect(verdict.valid).toBe(false);
  expect(verdict.error).toBeTruthy();
  if (before.isGameOver) expect(verdict.error).toBe("Game is already over");
  expect(result.error).toBe(verdict.error);
  expect(result.events).toEqual([]);
  expect(result.state).toBe(state);
  expect(state).toStrictEqual(before);
  expect(rng.getState()).toEqual(rngBefore);
}

describe("terminal action contract", () => {
  it("still starts a live turn and awards normal effect points", () => {
    const { state, rng } = freshGame();
    const start = state.ruleEvents.length;
    const player = state.turnPlayerId;
    const handSize = state.players[player].hand.length;
    processTurnStart(state, rng);
    expect(state.phase).toBe("main");
    expect(state.players[player].hand).toHaveLength(handSize + 1);
    expect(state.ruleEvents[start]).toMatchObject({ type: "TurnStarted", playerId: player });
    gainPoints(state, player, 2);
    expect(state.players[player].points).toBe(2);
    expect(state.ruleEvents.at(-1)).toMatchObject({ type: "ScoreGained", playerId: player, total: 2, reason: "effect" });
  });

  it.each(["effect", "cleanup", "burnOut", "limit"] as const)("reveals exactly once on %s without altering the board", ending => {
    const { state, rng } = freshGame();
    const card = state.players[0].hand.pop()!;
    Object.assign(card, { zone: "battlefield", battlefieldIndex: 0, hidden: true });
    state.battlefields[0]!.units.push(card);
    const board = structuredClone(state.battlefields);
    const before = rng.getState();
    let final = state;
    if (ending === "effect") declareGameWonByEffect(state, 0, lab);
    if (ending === "cleanup") winOnPoints(state);
    if (ending === "burnOut") {
      state.players[1].mainDeck = [];
      state.players[0].points = 6;
      drawWithBurnOut(state, 1, 1, rng);
      expect(state.ruleEvents.slice(-3, -1)).toMatchObject([
        { type: "ScoreGained", reason: "burnOut", total: 7 }, { type: "ScoreGained", reason: "burnOut", total: 8 },
      ]);
    }
    if (ending === "limit") {
      state.maxActions = state.totalActions;
      final = keepHand(state, rng);
      expect(final).toMatchObject({ phase: "setup", gameOverReason: "max actions reached (deadlock prevention)" });
    }
    expect(final).toMatchObject({ isGameOver: true, winnerId: ending === "limit" ? null : 0 });
    expect(final.battlefields).toStrictEqual(board);
    expect(rng.getState()).toEqual(before);
    expect(final.ruleEvents.filter(event => event.type === "TerminalFacedownReveal")).toMatchObject([
      { cards: [{ instanceId: card.instanceId, entityId: card.entityId, controllerId: 0, battlefieldIndex: 0 }] },
    ]);
    const terminal = structuredClone(final);
    checkVictoryAtCleanup(final);
    declareGameWonByEffect(final, 1, "second win");
    expectRejected(final, { type: "concede", player: 0 }, rng);
    expect(final).toStrictEqual(terminal);
  });

  it.each(["v1", "silent"])("keeps terminal faces observable with %s capture", mode => {
    const { state, rng } = freshGame();
    if (mode === "silent") state.recordEvents = false;
    else delete state.eventVocabularyVersion;
    const card = state.players[1].hand.pop()!;
    Object.assign(card, { zone: "base", hidden: true });
    state.players[1].base.push(card);
    const final = applyAction(state, { type: "concede", player: 0 }, rng).state;
    expect(final.ruleEvents).toStrictEqual(state.ruleEvents);
    expect(getObservation(final, 0).terminalReveals).toEqual([{ entityId: card.entityId, controllerId: 1, battlefieldIndex: null }]);
  });

  it("terminal menu is empty", () => {
    const { state } = freshGame();
    state.pendingEffectCount = { playerId: 0, effectId: "test-count", sourceEntityId: lab, max: 1 };
    expect(getLegalActions(state, 0)).toContainEqual({ type: "chooseEffectCount", player: 0, count: 1 });
    winOnPoints(state);
    for (const seat of seats) {
      expect(getLegalActions(state, seat)).toEqual([]);
      expect(getLegalActionsWithDiagnostics(state, seat)).toEqual({ actions: [], diagnostics: [] });
    }
  });

  it("terminal concede is rejected", () => {
    const { state, rng } = freshGame();
    winOnPoints(state);
    for (const player of seats) expectRejected(state, { type: "concede", player }, rng);
  });

  it("terminal finalizeTrigger is rejected", () => {
    const { state, rng } = freshGame();
    state.phase = "beginning";
    state.battlefields[0]!.controllerId = 0;
    state.triggerQueue = [{ entityId: lab, instanceId: "bf:0", controllerId: 0, abilityIndex: 0,
      eventKind: "beginningPhase", pending: true }];
    const decline = { type: "finalizeTrigger", player: 0, triggerIndex: 0, perform: false } as const;
    expect(validateAction(state, decline)).toEqual({ valid: true });
    expect(getLegalActions(state, 0)).toContainEqual(decline);
    winOnPoints(state);
    expectRejected(state, decline, rng);
    expect(getLegalActionsWithDiagnostics(state, 0).actions).toEqual([]);
  });

  it("normal concede still works", () => {
    for (const player of seats) {
      const { state, rng } = freshGame();
      const action = { type: "concede", player } as const;
      expect(validateAction(state, action)).toEqual({ valid: true });
      const result = applyAction(state, action, rng);
      expect(result.error).toBeUndefined();
      expect(result.state).toMatchObject({ isGameOver: true, winnerId: 1 - player, gameOverReason: "concession" });
      expect(result.events).toHaveLength(1);
      expect(result.state.ruleEvents).toStrictEqual(state.ruleEvents);
      expect(getObservation(result.state, player)).not.toHaveProperty("terminalReveals");
      expect(state.isGameOver).toBe(false);
      for (const seat of seats) expectRejected(result.state, { type: "endTurn", player: seat }, rng);
    }
  });

  it("a legal concession at the action limit records the opponent as winner", () => {
    const { state, rng } = freshGame(1);
    const atLimit = keepHand(state, rng);
    expect(atLimit.totalActions).toBe(atLimit.maxActions);
    const result = applyAction(atLimit, { type: "concede", player: 0 }, rng);
    expect(result.error).toBeUndefined();
    expect(result.state).toMatchObject({ isGameOver: true, winnerId: 1, gameOverReason: "concession" });
  });

  it("rejected terminal action leaves semantic and replay hashes unchanged", () => {
    const { state, rng } = freshGame();
    state.players[0].energyPool = 3;
    state.players[0].powerPool = { Mind: 2 };
    state.pendingEffectCount = { playerId: 0, effectId: "test-count", sourceEntityId: lab, max: 1 };
    winOnPoints(state);
    for (const player of seats) {
      expectRejected(state, { type: "endTurn", player }, rng);
      expectRejected(state, { type: "chooseEffectCount", player, count: 1 }, rng);
      expectRejected(state, { type: "concede", player }, rng);
    }
  });

  it("legal action list validates and applies on a clone", () => {
    const { state, rng } = freshGame();
    const second = keepHand(state, rng);
    const main = keepHand(second, rng);
    expect(main.phase).toBe("main");
    for (const position of [state, second, main]) {
      for (const seat of seats) {
        const menu = getLegalActions(position, seat);
        expect(menu.length).toBeGreaterThan(0);
        expect(getLegalActionsWithDiagnostics(position, seat).actions).toEqual(menu);
        for (const action of menu) {
          const clone = structuredClone(position);
          expect(validateAction(clone, action).valid).toBe(true);
          const result = applyAction(clone, action, mulberry32(101));
          expect(result.error).toBeUndefined();
          expect(result.state.totalActions).toBe(position.totalActions + 1);
          expect(clone).toStrictEqual(position);
        }
      }
    }
  });

  it("wrong-seat and wrong-phase actions preserve the input", () => {
    const { state, rng } = freshGame();
    const waiting = state.priorityHolderId === 0 ? 1 : 0;
    expectRejected(state, { type: "mulligan", player: waiting, cardInstanceIds: [] }, rng);
    expectRejected(state, { type: "endTurn", player: state.priorityHolderId }, rng);
    const main = keepHand(keepHand(state, rng), rng);
    expectRejected(main, { type: "mulligan", player: main.turnPlayerId, cardInstanceIds: [] }, rng);
    expectRejected(main, { type: "endTurn", player: main.turnPlayerId === 0 ? 1 : 0 }, rng);
  });

  it("independent expected action set on a fresh game", () => {
    const { state, rng } = freshGame();
    const player = state.priorityHolderId;
    const waiting: PlayerId = player === 0 ? 1 : 0;
    const hand = state.players[player].hand;
    expect(hand).toHaveLength(4);
    const exchanges = [[], [0], [1], [2], [3], [0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
    const expected: Action[] = exchanges.map(indices => ({ type: "mulligan", player,
      cardInstanceIds: indices.map(index => hand[index]!.instanceId) }));
    expected.push({ type: "concede", player });
    const menu = getLegalActions(state, player);
    expect(menu).toHaveLength(expected.length);
    expect(menu).toEqual(expect.arrayContaining(expected));
    expect(getLegalActions(state, waiting)).toEqual([{ type: "concede", player: waiting }]);
    const main = keepHand(keepHand(state, rng), rng);
    expect(getLegalActions(main, main.turnPlayerId)).toContainEqual({ type: "endTurn", player: main.turnPlayerId });
  });
});
