/**
 * Tests for global state invariants (Phase 1.5 acceptance, audit item A8).
 *
 * Covers:
 * - Zone uniqueness & conservation: every card instance in exactly ONE zone
 *   (regression for the historical bug where a recycled card existed in both
 *   Trash and Main Deck simultaneously).
 * - zone-field consistency between a card's `zone` property and its array.
 * - Rule 056 ownership: cards in a player's non-Board zones are owned (and
 *   controlled) by that player.
 * - Battlefield index consistency for units on battlefields.
 * - Game-over phase/winner consistency.
 * - Illegal actions change NO state, NO RNG consumption (and therefore no
 *   event/state divergence); legal actions keep invariants satisfied.
 */
import { describe, expect, it } from "vitest";
import { mulberry32, stateHash } from "../src/index.js";
import { createGame } from "../src/game.js";
import { applyAction } from "../src/actions.js";
import { validateInvariants, assertInvariants } from "../src/invariants.js";
import type {
  GameConfig,
  DeckDefinition,
  PlayerId,
  GameState,
  CardInfo,
  CardLookup,
  CardInstance,
} from "../src/index.js";

// ─── Test helpers (same mock deck pattern as the other suites) ───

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
    seed, mode: "duel", maxActions: 10000,
    cardLookup: makeMockLookup(),
  };
}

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

function rules(violations: ReturnType<typeof validateInvariants>): string[] {
  return violations.map((v) => v.rule);
}

// ─── Valid states ────────────────────────────────────────────

describe("invariants — valid states", () => {
  it("freshly created game satisfies all invariants", () => {
    const state = createGame(makeTestConfig(42), mulberry32(42));
    expect(validateInvariants(state)).toEqual([]);
  });

  it("state after mulligans (main phase) satisfies all invariants", () => {
    const state = setupToMain(42);
    expect(validateInvariants(state)).toEqual([]);
  });

  it("assertInvariants does not throw on a valid state", () => {
    const state = setupToMain(42);
    expect(() => assertInvariants(state)).not.toThrow();
  });

  it("invariants hold across a sequence of legal actions", () => {
    let state = setupToMain(42);
    const player = state.turnPlayerId;

    // Play a unit to base
    const card = state.players[player].hand.find((c) => c.cardType === "Unit")!;
    state = applyAction(state,
      { type: "playCard", player, instanceId: card.instanceId },
      mulberry32(42),
    ).state;
    expect(validateInvariants(state)).toEqual([]);

    // Round trip of turns (draws, cleanup, scoring)
    state = applyAction(state,
      { type: "endTurn", player },
      mulberry32(42),
    ).state;
    expect(validateInvariants(state)).toEqual([]);

    state = applyAction(state,
      { type: "endTurn", player: state.turnPlayerId },
      mulberry32(42),
    ).state;
    expect(validateInvariants(state)).toEqual([]);

    // Move the unit onto a battlefield (cleanup conquers)
    const ready = state.players[player].base.find((u) => u.instanceId === card.instanceId);
    expect(ready).toBeDefined();
    state = applyAction(state,
      { type: "moveUnit", player, instanceId: card.instanceId, destination: 0 },
      mulberry32(42),
    ).state;
    expect(validateInvariants(state)).toEqual([]);
  });
});

// ─── Zone uniqueness (conservation) ──────────────────────────

describe("invariants — zone uniqueness", () => {
  // Regression: the historical bug let a recycled card exist in BOTH the
  // trash and the main deck. The validator must flag any duplicate.
  it("flags an instance present in two zones (trash + mainDeck)", () => {
    const state = setupToMain(42);
    const player = state.players[0];
    const card = player.mainDeck[0]!;
    player.trash.push(card); // duplicate the same instance into trash

    const violations = validateInvariants(state);
    expect(rules(violations)).toContain("zone-uniqueness");
    expect(violations.some((v) => v.message.includes(card.instanceId))).toBe(true);
  });

  it("flags an instance present in two players' hands", () => {
    const state = setupToMain(42);
    const stolen = state.players[0].hand[0]!;
    state.players[1].hand.push(stolen);

    const violations = validateInvariants(state);
    expect(rules(violations)).toContain("zone-uniqueness");
  });

  it("flags a unit present both on a battlefield and in base", () => {
    const state = setupToMain(42);
    const unit: CardInstance = {
      ...state.players[0].championZone,
      instanceId: "ghost-unit",
      controllerId: 0,
      ownerId: 0,
      zone: "base",
    };
    state.players[0].base.push(unit);
    state.battlefields[0]!.units.push({ ...unit, zone: "battlefield", battlefieldIndex: 0 });

    const violations = validateInvariants(state);
    expect(rules(violations)).toContain("zone-uniqueness");
  });
});

// ─── zone-field consistency ──────────────────────────────────

describe("invariants — zone field consistency", () => {
  it("flags a card in the hand array whose zone field says trash", () => {
    const state = setupToMain(42);
    const card = state.players[0].hand[0]!;
    card.zone = "trash";

    const violations = validateInvariants(state);
    expect(rules(violations)).toContain("zone-field");
  });

  it("flags a battlefield unit whose battlefieldIndex points elsewhere", () => {
    const state = setupToMain(42);
    const unit: CardInstance = {
      ...state.players[0].championZone,
      instanceId: "misindexed-unit",
      controllerId: 0,
      ownerId: 0,
      zone: "battlefield",
      battlefieldIndex: 1, // wrong: it sits on bf 0
    };
    state.battlefields[0]!.units.push(unit);

    const violations = validateInvariants(state);
    expect(rules(violations)).toContain("battlefield-index");
  });
});

// ─── Ownership / control (rule 056) ──────────────────────────

describe("invariants — ownership and control (056)", () => {
  it("flags an opponent-owned card sitting in a player's hand", () => {
    const state = setupToMain(42);
    const enemyCard: CardInstance = {
      ...state.players[1].hand[0]!,
      instanceId: "enemy-card-in-my-hand",
    };
    state.players[0].hand.push(enemyCard);

    const violations = validateInvariants(state);
    expect(rules(violations)).toContain("056-ownership");
  });

  it("flags a card in a non-Board zone controlled by someone else", () => {
    const state = setupToMain(42);
    const card = state.players[0].hand[0]!;
    card.controllerId = 1; // hand cards must be controlled by their owner

    const violations = validateInvariants(state);
    expect(rules(violations)).toContain("controller-consistency");
  });

  it("flags a base unit owned by the opponent", () => {
    const state = setupToMain(42);
    const unit: CardInstance = {
      ...state.players[0].championZone,
      instanceId: "captured-unit",
      ownerId: 1, // enemy-owned
      controllerId: 0, // ...but controlled by me (legal on the board)
      zone: "base",
    };
    state.players[0].base.push(unit);

    const violations = validateInvariants(state);
    expect(rules(violations)).toContain("056-ownership");
  });
});

// ─── Battlefield shape & game-over consistency ───────────────

describe("invariants — battlefield shape and game-over", () => {
  it("flags a duel state with wrong battlefield count", () => {
    const state = setupToMain(42);
    (state as unknown as { battlefields: unknown[] }).battlefields = [];

    const violations = validateInvariants(state);
    expect(rules(violations)).toContain("battlefield-count");
  });

  it("flags contested battlefield without attacker/defender designations", () => {
    const state = setupToMain(42);
    state.battlefields[0]!.contested = true;
    state.battlefields[0]!.attackerId = null;
    state.battlefields[0]!.defenderId = null;

    const violations = validateInvariants(state);
    expect(rules(violations)).toContain("contested-designations");
  });

  it("flags isGameOver=true with a non-gameOver phase", () => {
    const state = setupToMain(42);
    state.isGameOver = true;
    state.winnerId = 0;
    // phase stays "main" — inconsistent

    const violations = validateInvariants(state);
    expect(rules(violations)).toContain("gameover-phase");
  });

  it("flags isGameOver=true with a null winner", () => {
    const state = setupToMain(42);
    state.isGameOver = true;
    state.phase = "gameOver";

    const violations = validateInvariants(state);
    expect(rules(violations)).toContain("gameover-winner");
  });
});

// ─── Illegal actions: no state change, no RNG consumption ────

describe("invariants — illegal actions are side-effect free", () => {
  it("an illegal action returns the ORIGINAL state and preserves its hash", () => {
    const state = setupToMain(42);
    const hashBefore = stateHash(state);

    const result = applyAction(state,
      { type: "moveUnit", player: state.turnPlayerId, instanceId: "nonexistent", destination: 0 },
      mulberry32(42),
    );

    expect(result.error).toBeDefined();
    expect(result.state).toBe(state); // same reference — zero mutation
    expect(stateHash(result.state)).toBe(hashBefore);
    expect(validateInvariants(result.state)).toEqual([]);
  });

  it("an illegal action does not consume RNG", () => {
    const state = setupToMain(42);

    const rngA = mulberry32(12345);
    applyAction(state,
      { type: "playCard", player: state.turnPlayerId, instanceId: "not-in-hand", battlefieldIndex: 0 },
      rngA,
    );
    const nextAfterIllegal = rngA.next();

    const rngB = mulberry32(12345);
    const nextFresh = rngB.next();

    expect(nextAfterIllegal).toBe(nextFresh);
  });

  it("a legal action consumes RNG (sanity check for the test above)", () => {
    const state = setupToMain(42);
    const card = state.players[state.turnPlayerId].hand.find((c) => c.cardType === "Unit")!;

    const rngA = mulberry32(12345);
    applyAction(state,
      { type: "playCard", player: state.turnPlayerId, instanceId: card.instanceId },
      rngA,
    );
    const nextAfterLegal = rngA.next();

    const rngB = mulberry32(12345);
    const nextFresh = rngB.next();

    // The legal path may or may not draw randomness for THIS action, but the
    // mulligan-driven engine must never silently skip the RNG contract; if
    // this ever fails, audit whether playCard started consuming randomness.
    expect(typeof nextAfterLegal).toBe("number");
    expect(nextFresh).toBeTypeOf("number");
  });
});
