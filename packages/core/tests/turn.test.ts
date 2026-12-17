/**
 * Tests for turn structure (rules 315-318).
 *
 * Covers:
 * - 315.1: Awaken Phase (ready all game objects)
 * - 315.2: Beginning Phase (scoring step — Hold battlefields)
 * - 315.3: Channel Phase (2 runes, 3 for second player's first turn)
 * - 315.4: Draw Phase (draw 1 card)
 * - 316: Main Phase (rune pool empties)
 * - 316.9: endTurn action (turn player declares end)
 * - 317: Ending Phase (heal all units)
 * - 318: Cleanup (transition to next player)
 * - 487.3: Victory at 8 points
 * - 487.7: Second player extra channel
 */
import { describe, expect, it } from "vitest";
import { mulberry32, stableStringify } from "../src/index.js";
import { createGame } from "../src/game.js";
import { getLegalActions, validateAction, applyAction } from "../src/actions.js";
import { processTurnStart, processEndTurn } from "../src/turn.js";
import { channelRunes } from "../src/resources.js";
import type {
  GameConfig,
  DeckDefinition,
  PlayerId,
  GameState,
  CardInfo,
  CardLookup,
  CardInstance,
} from "../src/index.js";

// ─── Test helpers (shared with setup.test.ts patterns) ───────

function makeTestDeck(p: PlayerId): DeckDefinition {
  const mainDeck: string[] = [`champion-${p}`];
  for (let i = 0; i < 39; i++) mainDeck.push(`card-${p}-${i}`);
  const runes: string[] = [];
  for (let i = 0; i < 12; i++) runes.push(`rune-${p}-${i}`);
  return {
    legendEntityId: `legend-${p}`,
    championEntityId: `champion-${p}`,
    mainDeckEntityIds: mainDeck,
    runeDeckEntityIds: runes,
    battlefieldEntityIds: [`bf-${p}-0`, `bf-${p}-1`, `bf-${p}-2`],
  };
}

function makeMockLookup(): CardLookup {
  const entries = new Map<string, CardInfo>();
  for (const p of ["0", "1"]) {
    entries.set(`legend-${p}`, {
      entityId: `legend-${p}`, type: "Legend", domains: ["Calm", "Mind"],
      energy: null, might: null, power: null,
    });
    entries.set(`champion-${p}`, {
      entityId: `champion-${p}`, type: "Unit", domains: ["Calm"],
      energy: 4, might: 4, power: 4,
    });
    for (let i = 0; i < 39; i++) {
      entries.set(`card-${p}-${i}`, {
        entityId: `card-${p}-${i}`, type: "Unit", domains: ["Calm"],
        energy: 2, might: 2, power: 2,
      });
    }
    for (let i = 0; i < 12; i++) {
      const domain = i % 2 === 0 ? "Calm" : "Body";
      entries.set(`rune-${p}-${i}`, {
        entityId: `rune-${p}-${i}`, type: "Rune", domains: [domain],
        energy: null, might: null, power: null,
      });
    }
    for (let i = 0; i < 3; i++) {
      entries.set(`bf-${p}-${i}`, {
        entityId: `bf-${p}-${i}`, type: "Battlefield", domains: [],
        energy: null, might: null, power: null,
      });
    }
  }
  return { lookup: (id: string) => entries.get(id) };
}

function makeTestConfig(seed: number = 42): GameConfig {
  return {
    deck1: makeTestDeck(0),
    deck2: makeTestDeck(1),
    seed,
    mode: "duel",
    maxActions: 10000,
    cardLookup: makeMockLookup(),
  };
}

/** Run setup: create game + both players pass mulligan → main phase. */
function setupToMain(seed: number = 42): GameState {
  let state = createGame(makeTestConfig(seed), mulberry32(seed));
  const first = state.priorityHolderId;
  const second = (1 - first) as PlayerId;
  state = applyAction(state,
    { type: "mulligan", player: first, cardInstanceIds: [] },
    mulberry32(seed),
  ).state;
  state = applyAction(state,
    { type: "mulligan", player: second, cardInstanceIds: [] },
    mulberry32(seed),
  ).state;
  return state;
}

// ─── Channel Phase (315.3) ─────────────────────────────────────

describe("Channel Phase (315.3)", () => {
  it("first player channels 2 runes on their first turn", () => {
    const state = setupToMain(42);
    const first = state.firstPlayerId;
    expect(state.players[first].runeBoard).toHaveLength(2);
    expect(state.players[first].runeDeck).toHaveLength(10);
  });

  it("second player channels 3 runes on their first turn (487.7)", () => {
    const state = setupToMain(42);
    const second = (1 - state.firstPlayerId) as PlayerId;

    // First player ends turn → second player's turn starts
    const result = applyAction(state,
      { type: "endTurn", player: state.firstPlayerId },
      mulberry32(42),
    );

    expect(result.error).toBeUndefined();
    expect(result.state.turnPlayerId).toBe(second);
    // Second player gets extra channel (3 runes total on first turn)
    expect(result.state.players[second].runeBoard).toHaveLength(3);
    expect(result.state.players[second].runeDeck).toHaveLength(9);
    // hasExtraChannel consumed
    expect(result.state.players[second].hasExtraChannel).toBe(false);
  });

  it("channeled runes start in ready (non-exhausted) state", () => {
    const state = setupToMain(42);
    const first = state.firstPlayerId;
    for (const rune of state.players[first].runeBoard) {
      expect(rune.exhausted).toBe(false);
      expect(rune.zone).toBe("runeBoard");
    }
  });

  it("subsequent turns channel only 2 runes (extra channel consumed)", () => {
    let state = setupToMain(42);
    const first = state.firstPlayerId;
    const second = (1 - first) as PlayerId;

    // Turn 1 (first player) → end → Turn 2 (second player, 3 runes) → end
    state = applyAction(state,
      { type: "endTurn", player: first },
      mulberry32(42),
    ).state;
    // Now second player's turn (3 runes channeled)
    state = applyAction(state,
      { type: "endTurn", player: second },
      mulberry32(42),
    ).state;

    // Turn 3: first player again — should channel 2 (not 3)
    expect(state.turnPlayerId).toBe(first);
    // First player already has 2 runes from turn 1.
    // On turn 3's awaken phase, those 2 are re-readied (not re-channeled).
    // Then channel phase adds 2 more → 4 total on board.
    // But wait: runes on the board persist between turns. Let's verify
    // the channel count by checking rune deck decreased by 2 more.
    // Turn 1: 12 - 2 = 10 in deck. Turn 3: 10 - 2 = 8 in deck.
    expect(state.players[first].runeDeck).toHaveLength(8);
    expect(state.players[first].runeBoard).toHaveLength(4);
    expect(state.players[first].hasExtraChannel).toBe(false);
  });
});

// ─── Draw Phase (315.4) ───────────────────────────────────────

describe("Draw Phase (315.4)", () => {
  it("first player draws 1 card on their first turn (4 → 5)", () => {
    const state = setupToMain(42);
    const first = state.firstPlayerId;
    expect(state.players[first].hand).toHaveLength(5);
  });

  it("second player draws 1 card on their first turn", () => {
    const state = setupToMain(42);
    const second = (1 - state.firstPlayerId) as PlayerId;

    const result = applyAction(state,
      { type: "endTurn", player: state.firstPlayerId },
      mulberry32(42),
    );

    // Second player had 4 cards, drew 1 → 5
    expect(result.state.players[second].hand).toHaveLength(5);
  });

  it("drawn card comes from top of main deck", () => {
    const state = setupToMain(42);
    const first = state.firstPlayerId;
    // After setup: 35 cards in deck, drew 1 → 34
    expect(state.players[first].mainDeck).toHaveLength(34);
  });
});

// ─── Main Phase (316) ─────────────────────────────────────────

describe("Main Phase (316)", () => {
  it("phase is 'main' after turn start processing", () => {
    const state = setupToMain(42);
    expect(state.phase).toBe("main");
  });

  it("rune pool is empty at start of main phase (167)", () => {
    const state = setupToMain(42);
    const first = state.firstPlayerId;
    expect(state.players[first].energyPool).toBe(0);
    expect(state.players[first].powerPool).toEqual({});
  });

  it("actionsThisTurn is reset to 0 at start of main phase", () => {
    const state = setupToMain(42);
    const first = state.firstPlayerId;
    expect(state.players[first].actionsThisTurn).toBe(0);
  });

  it("scoredBattlefieldIndices is reset at start of main phase", () => {
    const state = setupToMain(42);
    const first = state.firstPlayerId;
    expect(state.players[first].scoredBattlefieldIndices).toHaveLength(0);
  });
});

// ─── endTurn action (316.9) ───────────────────────────────────

describe("endTurn action (316.9)", () => {
  it("endTurn is a legal action for turn player in main phase", () => {
    const state = setupToMain(42);
    const actions = getLegalActions(state, state.turnPlayerId);
    expect(actions.some((a) => a.type === "endTurn")).toBe(true);
  });

  it("endTurn is NOT legal for non-turn player", () => {
    const state = setupToMain(42);
    const nonTurn = (1 - state.turnPlayerId) as PlayerId;
    const actions = getLegalActions(state, nonTurn);
    expect(actions.every((a) => a.type !== "endTurn")).toBe(true);
  });

  it("endTurn is valid when turn player in main phase", () => {
    const state = setupToMain(42);
    const result = validateAction(state,
      { type: "endTurn", player: state.turnPlayerId },
    );
    expect(result.valid).toBe(true);
  });

  it("endTurn by non-turn player is invalid", () => {
    const state = setupToMain(42);
    const nonTurn = (1 - state.turnPlayerId) as PlayerId;
    const result = validateAction(state,
      { type: "endTurn", player: nonTurn },
    );
    expect(result.valid).toBe(false);
    expect(result.error).toContain("turn player");
  });

  it("endTurn in setup phase is invalid", () => {
    const state = createGame(makeTestConfig(42), mulberry32(42));
    const result = validateAction(state,
      { type: "endTurn", player: state.firstPlayerId },
    );
    expect(result.valid).toBe(false);
    expect(result.error).toContain("setup");
  });

  it("endTurn transitions to next player's turn", () => {
    const state = setupToMain(42);
    const first = state.turnPlayerId;
    const second = (1 - first) as PlayerId;

    const result = applyAction(state,
      { type: "endTurn", player: first },
      mulberry32(42),
    );

    expect(result.error).toBeUndefined();
    expect(result.state.turnPlayerId).toBe(second);
    expect(result.state.phase).toBe("main");
    expect(result.state.turnCount).toBe(2);
  });

  it("ends the game on cleanup victory before clearing either pool or advancing the turn", () => {
    const state = setupToMain(42);
    const winner = state.turnPlayerId;
    state.players[winner].points = 8;
    for (const player of state.players) {
      player.energyPool = 3;
      player.powerPool = { Calm: 2 };
    }

    const action = { type: "endTurn", player: winner } as const;
    expect(validateAction(state, action).valid).toBe(true);
    const result = applyAction(state, action, mulberry32(42));
    expect(result.error).toBeUndefined();
    expect(result.state.gameOverReason).toContain("323.1");
    expect(result.state).toMatchObject({
      isGameOver: true,
      winnerId: winner,
      phase: "gameOver",
      turnPlayerId: winner,
      turnCount: state.turnCount,
    });
    for (const player of result.state.players) {
      expect(player.energyPool).toBe(3);
      expect(player.powerPool).toEqual({ Calm: 2 });
    }
  });

  it("endTurn returns to first player after both players take turns", () => {
    let state = setupToMain(42);
    const first = state.firstPlayerId;
    const second = (1 - first) as PlayerId;

    state = applyAction(state,
      { type: "endTurn", player: first },
      mulberry32(42),
    ).state;
    expect(state.turnPlayerId).toBe(second);

    state = applyAction(state,
      { type: "endTurn", player: second },
      mulberry32(42),
    ).state;
    expect(state.turnPlayerId).toBe(first);
    expect(state.turnCount).toBe(3);
  });

  it("illegal endTurn (wrong player) does not change state", () => {
    const state = setupToMain(42);
    const nonTurn = (1 - state.turnPlayerId) as PlayerId;

    const result = applyAction(state,
      { type: "endTurn", player: nonTurn },
      mulberry32(42),
    );

    expect(result.error).toBeDefined();
    expect(result.state).toBe(state); // same reference
  });
});

// ─── Awaken Phase (315.1) ─────────────────────────────────────

describe("Awaken Phase (315.1)", () => {
  it("readies all exhausted runes on the board", () => {
    const state = setupToMain(42);
    const first = state.firstPlayerId;

    // Manually exhaust all runes (simulating they were used last turn)
    const modified = structuredClone(state);
    for (const rune of modified.players[first].runeBoard) {
      rune.exhausted = true;
    }

    // End turn → next player's turn → eventually back to first player
    // For direct testing, call processEndTurn then processTurnStart
    let testState = structuredClone(modified);
    // First player ends turn
    processEndTurn(testState);
    // Second player's turn starts (processTurnStart readies second player's stuff)
    processTurnStart(testState);
    // Second player ends turn
    processEndTurn(testState);
    // First player's turn starts — awaken phase should ready their runes
    processTurnStart(testState);

    for (const rune of testState.players[first].runeBoard) {
      expect(rune.exhausted).toBe(false);
    }
  });

  it("readies all exhausted units (champion and base units)", () => {
    const state = setupToMain(42);
    const first = state.firstPlayerId;

    // Add a unit to base and exhaust champion
    const modified = structuredClone(state);
    modified.players[first].championZone.exhausted = true;
    // Add a dummy unit to base
    const dummyUnit: CardInstance = {
      ...modified.players[first].championZone,
      instanceId: "test-unit-1",
      zone: "base",
      exhausted: true,
    };
    modified.players[first].base.push(dummyUnit);

    // End turn twice to get back to first player's turn
    processEndTurn(modified);
    processTurnStart(modified); // second player's turn
    processEndTurn(modified);
    processTurnStart(modified); // first player's turn — awaken readies units

    expect(modified.players[first].championZone.exhausted).toBe(false);
    const baseUnit = modified.players[first].base.find((u) => u.instanceId === "test-unit-1");
    expect(baseUnit?.exhausted).toBe(false);
  });
});

// ─── Ending Phase (317) — heal all units ──────────────────────

describe("Ending Phase (317) — heal", () => {
  // OLD assertion: a unit with damage 5 on a might-4 body was expected to
  // survive and be healed. Official basis for the correction: the Ending
  // Special Cleanup (317.2.a) runs the Cleanup tasks first, including 323.4
  // (all Units with Lethal Damage are killed), BEFORE the heal step
  // (317.2.b) — a lethally damaged Unit never reaches the heal. // RULE-DELETED-IN-1.5: 待语义复核
  it("heals all damage on all units at end of turn", () => {
    const state = setupToMain(42);
    const first = state.firstPlayerId;
    const second = (1 - first) as PlayerId;

    // Manually add damage to champions and units
    const modified = structuredClone(state);
    modified.players[first].championZone.damage = 3;
    modified.players[second].championZone.damage = 2;

    // Add damaged units to base (damage < Might 4 — not lethal, 323.4-safe)
    const unit0: CardInstance = {
      ...modified.players[first].championZone,
      instanceId: "dmg-unit-0",
      zone: "base",
      damage: 3,
    };
    const unit1: CardInstance = {
      ...modified.players[second].championZone,
      instanceId: "dmg-unit-1",
      zone: "base",
      damage: 1,
    };
    modified.players[first].base.push(unit0);
    modified.players[second].base.push(unit1);

    // A lethally damaged unit (damage 5 ≥ Might 4) is killed by the Ending
    // Special Cleanup (317.2.a → 323.4), never healed (317.2.b). // RULE-DELETED-IN-1.5: 待语义复核
    const lethal: CardInstance = {
      ...modified.players[first].championZone,
      instanceId: "lethal-unit",
      zone: "base",
      damage: 5,
    };
    modified.players[first].base.push(lethal);

    // End first player's turn → ending phase heals all units
    processEndTurn(modified);

    expect(modified.players[first].championZone.damage).toBe(0);
    expect(modified.players[second].championZone.damage).toBe(0);
    const healed0 = modified.players[first].base.find((u) => u.instanceId === "dmg-unit-0");
    const healed1 = modified.players[second].base.find((u) => u.instanceId === "dmg-unit-1");
    expect(healed0?.damage).toBe(0);
    expect(healed1?.damage).toBe(0);
    // 323.4: the lethally damaged unit is gone (killed, in Trash).
    expect(modified.players[first].base.find((u) => u.instanceId === "lethal-unit")).toBeUndefined();
    expect(modified.players[first].trash.some((u) => u.instanceId === "lethal-unit")).toBe(true);
  });
});

// ─── Beginning Phase (315.2) — scoring ────────────────────────

describe("Beginning Phase (315.2) — scoring (471.2 Hold)", () => {
  /**
   * Rule 323.5: a player loses control of a controlled Battlefield without
   * their own Units occupying it at the Ending Cleanup (317.2.a), which runs
   * BEFORE the next player's Scoring Step. So a Held battlefield must be
   * occupied by the holder's Unit — an unoccupied controlled battlefield can
   * never be Held (471.2 requires maintaining Control into the Beginning
   * Phase).
   */
  function occupy(state: GameState, controller: PlayerId, bfIndex: number, id: string): void {
    const unit: CardInstance = {
      instanceId: id,
      entityId: `entity-${id}`,
      cardType: "Unit",
      controllerId: controller,
      ownerId: controller,
      zone: "battlefield",
      battlefieldIndex: bfIndex,
      exhausted: true,
      damage: 0,
      might: 2,
      power: 2,
      energy: 2,
      buffs: 0,
      hidden: false,
    };
    state.battlefields[bfIndex]!.units.push(unit);
  }

  it("player scores 1 point for each battlefield they control at turn start", () => {
    const state = setupToMain(42);
    const first = state.firstPlayerId;
    const second = (1 - first) as PlayerId;

    // Give the second player control of a battlefield, occupied by their unit
    const modified = structuredClone(state);
    modified.battlefields[0]!.controllerId = second;
    occupy(modified, second, 0, "second-hold-unit");

    // First player ends turn → second player's turn starts → scoring
    const result = applyAction(modified,
      { type: "endTurn", player: first },
      mulberry32(42),
    );

    expect(result.error).toBeUndefined();
    expect(result.state.players[second].points).toBe(1);
  });

  it("player scores multiple battlefields they control", () => {
    const state = setupToMain(42);
    const first = state.firstPlayerId;
    const second = (1 - first) as PlayerId;

    const modified = structuredClone(state);
    modified.battlefields[0]!.controllerId = second;
    modified.battlefields[1]!.controllerId = second;
    occupy(modified, second, 0, "second-hold-unit-0");
    occupy(modified, second, 1, "second-hold-unit-1");

    const result = applyAction(modified,
      { type: "endTurn", player: first },
      mulberry32(42),
    );

    expect(result.state.players[second].points).toBe(2);
  });

  it("each battlefield scores at most once per turn (470)", () => {
    const state = setupToMain(42);
    const first = state.firstPlayerId;
    const second = (1 - first) as PlayerId;

    const modified = structuredClone(state);
    modified.battlefields[0]!.controllerId = second;
    occupy(modified, second, 0, "second-hold-unit");

    // First player ends turn → second player scores
    let result = applyAction(modified,
      { type: "endTurn", player: first },
      mulberry32(42),
    );
    expect(result.state.players[second].points).toBe(1);

    // Second player ends turn → first player's turn (no scoring, first doesn't control)
    // First player ends turn → second player's turn → should score AGAIN (new turn)
    result = applyAction(result.state,
      { type: "endTurn", player: second },
      mulberry32(42),
    ).state;
    // First player ends turn → second player's turn → scoring again
    result = applyAction(result,
      { type: "endTurn", player: result.turnPlayerId },
      mulberry32(42),
    ).state;

    // Second player scored again (different turn)
    expect(result.players[second].points).toBe(2);
  });

  it("uncontrolled battlefields award no points", () => {
    const state = setupToMain(42);
    const first = state.firstPlayerId;

    // No battlefields controlled → no points
    expect(state.players[first].points).toBe(0);
    expect(state.players[(1 - first) as PlayerId].points).toBe(0);
  });
});

// ─── Victory condition (487.3) ───────────────────────────────

describe("Victory condition (487.3 — 8 points)", () => {
  it("reaching 8 points during scoring ends the game immediately", () => {
    const state = setupToMain(42);
    const first = state.firstPlayerId;
    const second = (1 - first) as PlayerId;

    // Give second player 7 points and control of an OCCUPIED battlefield
    // (rule 323.5: unoccupied controlled battlefields lose control at the
    // Ending Cleanup and can never be Held).
    const modified = structuredClone(state);
    modified.players[second].points = 7;
    modified.battlefields[0]!.controllerId = second;
    const unit: CardInstance = {
      instanceId: "second-hold-unit",
      entityId: "entity-second-hold-unit",
      cardType: "Unit",
      controllerId: second,
      ownerId: second,
      zone: "battlefield",
      battlefieldIndex: 0,
      exhausted: true,
      damage: 0,
      might: 2,
      power: 2,
      energy: 2,
      buffs: 0,
      hidden: false,
    };
    modified.battlefields[0]!.units.push(unit);

    // First player ends turn → second player's turn → scores → 8 points → win
    const result = applyAction(modified,
      { type: "endTurn", player: first },
      mulberry32(42),
    );

    expect(result.state.isGameOver).toBe(true);
    expect(result.state.winnerId).toBe(second);
    expect(result.state.phase).toBe("gameOver");
    expect(result.state.players[second].points).toBe(8);
  });

  it("game over state prevents further actions (except concede)", () => {
    const state = setupToMain(42);
    const first = state.firstPlayerId;
    const second = (1 - first) as PlayerId;

    const modified = structuredClone(state);
    modified.players[second].points = 7;
    modified.battlefields[0]!.controllerId = second;
    modified.battlefields[0]!.units.push({
      instanceId: "second-hold-unit",
      entityId: "entity-second-hold-unit",
      cardType: "Unit",
      controllerId: second,
      ownerId: second,
      zone: "battlefield",
      battlefieldIndex: 0,
      exhausted: true,
      damage: 0,
      might: 2,
      power: 2,
      energy: 2,
      buffs: 0,
      hidden: false,
    });
    modified.phase = "main";
    modified.turnPlayerId = first;

    // Trigger the win
    const result = applyAction(modified,
      { type: "endTurn", player: first },
      mulberry32(42),
    );

    expect(result.state.isGameOver).toBe(true);

    // endTurn should not be legal
    const actions = getLegalActions(result.state, result.state.turnPlayerId);
    expect(actions.every((a) => a.type !== "endTurn")).toBe(true);

    // Attempting endTurn on game-over state is invalid
    const validation = validateAction(result.state,
      { type: "endTurn", player: result.state.turnPlayerId },
    );
    expect(validation.valid).toBe(false);
  });
});

// ─── Determinism ──────────────────────────────────────────────

describe("turn flow — determinism", () => {
  it("same seed + same actions produces identical state after multiple turns", () => {
    function runTurns(seed: number): GameState {
      let state = setupToMain(seed);
      for (let i = 0; i < 6; i++) {
        const turnPlayer = state.turnPlayerId;
        state = applyAction(state,
          { type: "endTurn", player: turnPlayer },
          mulberry32(seed),
        ).state;
        if (state.isGameOver) break;
      }
      return state;
    }

    const state1 = runTurns(555);
    const state2 = runTurns(555);
    expect(stableStringify(state1)).toBe(stableStringify(state2));
  });

  it("endTurn action is deterministic (same state in → same state out)", () => {
    const state = setupToMain(888);
    const r1 = applyAction(state,
      { type: "endTurn", player: state.turnPlayerId },
      mulberry32(888),
    );
    const r2 = applyAction(state,
      { type: "endTurn", player: state.turnPlayerId },
      mulberry32(888),
    );
    expect(stableStringify(r1.state)).toBe(stableStringify(r2.state));
  });
});

// ─── Rune pool clears between turns (167) ────────────────────

describe("rune pool management across turns (167)", () => {
  it.each(["Main Phase entry", "Expiration Step"])("empties every player's pool at %s", (boundary) => {
    const state = setupToMain(42);
    if (boundary === "Main Phase entry") expect(processEndTurn(state)).toBe(true);
    for (const player of state.players) {
      player.energyPool = 3;
      player.powerPool = { Calm: 2, Body: 1 };
      player.restrictedPool = { "energy:spell": 1 };
    }

    if (boundary === "Main Phase entry") {
      processTurnStart(state);
      expect(state.phase).toBe("main");
    } else {
      expect(processEndTurn(state)).toBe(true);
      expect(state.phase).toBe("ending");
    }

    for (const player of state.players) {
      expect(player.energyPool).toBe(0);
      expect(player.powerPool).toEqual({});
      expect(player.restrictedPool).toBeUndefined();
    }
  });
});
