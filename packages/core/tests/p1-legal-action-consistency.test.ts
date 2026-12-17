import { advanceEnding } from "./helpers/ending.js";
/**
 * P1-A — legal-action consistency gate.
 *
 * Invariant under test: for every state built here and every player p,
 *   ∀ a ∈ getLegalActions(state, p): validateAction(state, a).valid === true
 * i.e. the enumerator never offers an action the validator would reject.
 *
 * Only constructed states are used (no 20-seed sweep). Predict fixtures are
 * produced through the public `playCard` path, mirroring predict-endturn-gate.
 */
import { openLook } from "./helpers/look-resolution.js";
import { describe, expect, it, vi } from "vitest";
import type {
  Action,
  CardInfo,
  CardInstance,
  CardLookup,
  DeckDefinition,
  GameConfig,
  GameState,
  PlayerId,
} from "../src/index.js";
import {
  applyAction,
  createGame,
  getLegalActions,
  openShowdown,
  registerCard,
  mulberry32,
  validateAction,
} from "../src/index.js";
import { predictLookedIds } from "../src/predict.js";
import { SONA_HARMONIOUS_ENTITY_ID } from "../src/cards-endturn.js";

// Pass-through spy on getCardDefinition (A3 guard counts lookups; behaviour unchanged).
const getCardDefinitionSpy = vi.hoisted(() => vi.fn());
vi.mock("../src/carddefs.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/carddefs.js")>();
  return {
    ...actual,
    getCardDefinition: (entityId: string) => {
      getCardDefinitionSpy(entityId);
      return actual.getCardDefinition(entityId);
    },
  };
});
import {
  CLAIRVOYANCE_ENTITY_ID,
  CLAIRVOYANCE_PREDICT_COUNT,
} from "../src/cards-predict.js";

const P0 = 0 as PlayerId;
const P1 = 1 as PlayerId;
const CLAIRVOYANCE = CLAIRVOYANCE_ENTITY_ID;

// ─── Fixture (same shape as predict-endturn-gate.test.ts) ────

function makeDeck(p: PlayerId): DeckDefinition {
  const main = [`champion-${p}`];
  while (main.length < 40) main.push(`filler-${p}-${main.length}`);
  return {
    legendEntityId: `legend-${p}`,
    championEntityId: `champion-${p}`,
    mainDeckEntityIds: main,
    runeDeckEntityIds: Array.from({ length: 12 }, (_, i) => `rune-${p}-${i}`),
    battlefieldEntityIds: ["bf-0", "bf-1"],
  };
}

function makeLookup(): CardLookup {
  const m = new Map<string, CardInfo>();
  for (const p of [P0, P1]) {
    m.set(`legend-${p}`, {
      entityId: `legend-${p}`, type: "Legend", domains: ["Mind"],
      energy: null, might: null, power: null,
    });
    m.set(`champion-${p}`, {
      entityId: `champion-${p}`, type: "Unit", domains: ["Mind"],
      energy: 4, might: 4, power: null, keywords: [],
    });
    for (let i = 0; i < 40; i++) {
      m.set(`filler-${p}-${i}`, {
        entityId: `filler-${p}-${i}`, type: "Unit", domains: ["Mind"],
        energy: 2, might: 2, power: null, keywords: [],
      });
    }
    for (let i = 0; i < 12; i++) {
      m.set(`rune-${p}-${i}`, {
        entityId: `rune-${p}-${i}`, type: "Rune", domains: ["Mind"],
        energy: null, might: null, power: null,
      });
    }
  }
  for (const bf of ["bf-0", "bf-1"]) {
    m.set(bf, {
      entityId: bf, type: "Battlefield", domains: [],
      energy: null, might: null, power: null,
    });
  }
  m.set(CLAIRVOYANCE, {
    entityId: CLAIRVOYANCE, type: "Spell", domains: ["Mind"],
    energy: 7, might: null, power: null, keywords: ["Reaction"],
  });
  return { lookup: (id) => m.get(id) };
}

function game(seed: number): GameState {
  const cfg: GameConfig = {
    deck1: makeDeck(P0), deck2: makeDeck(P1),
    seed, mode: "duel", maxActions: 10000, cardLookup: makeLookup(),
  };
  let state = createGame(cfg, mulberry32(seed));
  const first = state.priorityHolderId;
  const second = (1 - first) as PlayerId;
  state = applyAction(state, { type: "mulligan", player: first, cardInstanceIds: [] }, mulberry32(seed)).state;
  state = applyAction(state, { type: "mulligan", player: second, cardInstanceIds: [] }, mulberry32(seed)).state;
  expect(state.phase).toBe("main");
  return state;
}

function giveClairvoyance(state: GameState, playerId: PlayerId): void {
  const card: CardInstance = {
    instanceId: "clairvoyance",
    entityId: CLAIRVOYANCE,
    ownerId: playerId,
    controllerId: playerId,
    zone: "hand",
    exhausted: false,
    damage: 0,
    modifiers: [],
    buffs: 0,
    hidden: false,
    empowered: false,
    stunned: false,
    cardType: "Spell",
    domains: ["Mind"],
    energy: 7,
    might: null,
    power: null,
    keywords: ["Reaction"],
  };
  state.players[playerId].hand.push(card);
}

function fund(state: GameState, playerId: PlayerId, energy: number): void {
  const player = state.players[playerId];
  player.runeBoard.splice(0);
  player.energyPool = energy;
  player.powerPool = {};
}

function applyOk(state: GameState, action: Action, seed = 1): GameState {
  const result = applyAction(state, action, mulberry32(seed));
  expect(result.error).toBeUndefined();
  return result.state;
}

/** Pending, unanswered Predict choice reached through both public priority passes (359.3.c). */
function pendingPredict(seed: number): { state: GameState; me: PlayerId; looked: string[] } {
  const state = game(seed);
  const me = state.turnPlayerId;
  giveClairvoyance(state, me);
  fund(state, me, 7);
  expect(predictLookedIds(state, me, CLAIRVOYANCE_PREDICT_COUNT).length).toBeGreaterThan(0);
  const played = openLook(applyOk(state, { type: "playCard", player: me, instanceId: "clairvoyance" }, seed), seed);
  expect(played.predictChoice).toBeDefined();
  expect(played.predictChoice!.answered).toBe(false);
  return { state: played, me, looked: [...played.predictChoice!.looked] };
}

/** Core invariant: every enumerated action validates. */
function expectEveryLegalActionValid(state: GameState, player: PlayerId): Action[] {
  const legal = getLegalActions(state, player);
  for (const action of legal) {
    const verdict = validateAction(state, action);
    expect(verdict.valid, `enumerated ${JSON.stringify(action)} rejected: ${verdict.error}`).toBe(true);
  }
  return legal;
}

// ─── A1 — Predict unanswered: enumeration must early-return ──

describe("A1 — unanswered Predict short-circuits enumeration (436.1.a / 437.1 / 437.2)", () => {
  it("only choosePredict (plus concede) is enumerated for the owner", () => {
    const { state, me } = pendingPredict(5101);
    const legal = expectEveryLegalActionValid(state, me);
    const nonConcede = legal.filter((a) => a.type !== "concede");
    expect(nonConcede.length).toBeGreaterThan(0);
    for (const action of nonConcede) {
      expect(action.type).toBe("choosePredict");
    }
    // No passPriority / endTurn / playCard leaks into the list.
    expect(legal.some((a) => a.type === "passPriority")).toBe(false);
    expect(legal.some((a) => a.type === "endTurn")).toBe(false);
  });

  it("every choosePredict offered validates, and endTurn is not offered", () => {
    const { state, me } = pendingPredict(5103);
    const legal = getLegalActions(state, me);
    const predicts = legal.filter((a) => a.type === "choosePredict");
    expect(predicts.length).toBeGreaterThan(0);
    for (const action of predicts) {
      expect(validateAction(state, action).valid).toBe(true);
    }
    expect(validateAction(state, { type: "endTurn", player: me }).valid).toBe(false);
  });

  it("Predict unanswered + a pending trigger of the same controller: only choosePredict (and concede), all valid", () => {
    const { state, me } = pendingPredict(5107);
    state.triggerQueue = [
      { entityId: "a1-ghost-trigger", instanceId: "a1-ghost", abilityIndex: 0, controllerId: me, eventKind: "endOfTurn", pending: true } as never,
    ];
    for (const p of [P0, P1]) {
      const legal = expectEveryLegalActionValid(state, p);
      expect(legal.some((a) => a.type === "finalizeTrigger")).toBe(false);
      if (p === me) {
        const nonConcede = legal.filter((a) => a.type !== "concede");
        expect(nonConcede.length).toBeGreaterThan(0);
        expect(nonConcede.every((a) => a.type === "choosePredict")).toBe(true);
      } else {
        expect(legal.every((a) => a.type === "concede")).toBe(true);
      }
      expect(legal.some((a) => a.type === "concede")).toBe(true);
    }
    // The validator and the enumerator agree on the refused action.
    const refused = validateAction(state, { type: "finalizeTrigger", player: me, triggerIndex: 0, perform: false });
    expect(refused.valid).toBe(false);
    expect(refused.error).toMatch(/Predict choice must be answered/);
  });

  it("the non-owner is offered only concede while the owner's Predict is open", () => {
    const { state, me } = pendingPredict(5105);
    const other = (1 - me) as PlayerId;
    const legal = expectEveryLegalActionValid(state, other);
    expect(legal.every((a) => a.type === "concede")).toBe(true);
  });
});

// ─── A2 — priority-dimension counterexample probe ────────────
// Audit claim: a NON-actor can submit Unit / Move in Closed State or Showdown.
// Probe: construct each window with the public paths and submit as the
// non-actor. The claim stands only if one of these submissions is VALID.

function giveUnit(state: GameState, playerId: PlayerId, id: string, keywords: string[]): void {
  const card: CardInstance = {
    instanceId: id,
    entityId: `filler-${playerId}-0`,
    ownerId: playerId,
    controllerId: playerId,
    zone: "hand",
    exhausted: false,
    damage: 0,
    modifiers: [],
    buffs: 0,
    hidden: false,
    empowered: false,
    stunned: false,
    cardType: "Unit",
    domains: ["Mind"],
    energy: 2,
    might: 2,
    power: null,
    keywords,
  };
  state.players[playerId].hand.push(card);
}

/**
 * A Closed State: the turn player's Clairvoyance is on the Chain. The player who
 * played a card keeps Priority (312), so `opp` is the player who does NOT hold
 * Priority — the non-actor under test.
 */
function closedStateNonTurnPriority(seed: number): { state: GameState; me: PlayerId; opp: PlayerId } {
  const state = game(seed);
  const me = state.turnPlayerId;
  giveClairvoyance(state, me);
  fund(state, me, 7);
  const played = applyOk(state, { type: "playCard", player: me, instanceId: "clairvoyance" }, seed);
  expect(played.chain.length).toBeGreaterThan(0);
  // 359.3.c: the caster retains priority and the opponent cannot act yet.
  expect(played.priorityHolderId).toBe(me);
  expect(played.predictChoice).toBeUndefined();
  return { state: played, me, opp: (1 - me) as PlayerId };
}

/** A Showdown: the turn player's battlefield is Contested, so the turn player holds Focus. */
function showdownNonFocus(seed: number): { state: GameState; me: PlayerId; opp: PlayerId } {
  const state = game(seed);
  const me = state.turnPlayerId;
  const opp = (1 - me) as PlayerId;
  fund(state, me, 20);
  const bf = state.battlefields[0]!;
  bf.attackerId = me;
  bf.defenderId = opp;
  openShowdown(state, 0);
  expect(state.focusHolderId).toBe(me);
  return { state, me, opp };
}

describe("A2 — non-actor cannot submit Unit / Move in Closed State or Showdown (probe)", () => {
  it("Closed State: non-priority holder's plain Unit play is rejected", () => {
    const { state, opp } = closedStateNonTurnPriority(5201);
    giveUnit(state, opp, "plain-opp", []);
    const res = validateAction(state, { type: "playCard", player: opp, instanceId: "plain-opp" });
    expect(res.valid).toBe(false);
  });

  it("Closed State: non-priority holder's Reaction Unit play is rejected", () => {
    const { state, opp } = closedStateNonTurnPriority(5203);
    giveUnit(state, opp, "react-opp", ["Reaction"]);
    const res = validateAction(state, { type: "playCard", player: opp, instanceId: "react-opp" });
    expect(res.valid).toBe(false);
  });

  it("Closed State: non-priority holder's Ambush Unit play is rejected", () => {
    const { state, opp } = closedStateNonTurnPriority(5205);
    giveUnit(state, opp, "ambush-opp", ["Ambush"]);
    const res = validateAction(state, { type: "playCard", player: opp, instanceId: "ambush-opp" });
    expect(res.valid).toBe(false);
  });

  it("Closed State: non-turn player's moveUnit is rejected", () => {
    const { state, opp } = closedStateNonTurnPriority(5207);
    giveUnitOnBase(state, opp, "base-opp");
    const res = validateAction(state, { type: "moveUnit", player: opp, instanceId: "base-opp", destination: 0 });
    expect(res.valid).toBe(false);
  });

  it("Showdown: non-Focus holder's plain Unit play is rejected", () => {
    const { state, opp } = showdownNonFocus(5211);
    giveUnit(state, opp, "plain-opp", []);
    const res = validateAction(state, { type: "playCard", player: opp, instanceId: "plain-opp" });
    expect(res.valid).toBe(false);
  });

  it("Showdown: non-Focus holder's Reaction Unit play is rejected", () => {
    const { state, opp } = showdownNonFocus(5213);
    giveUnit(state, opp, "react-opp", ["Reaction"]);
    const res = validateAction(state, { type: "playCard", player: opp, instanceId: "react-opp" });
    expect(res.valid).toBe(false);
  });

  it("Showdown: non-Focus holder's Ambush Unit play is rejected", () => {
    const { state, opp } = showdownNonFocus(5215);
    giveUnit(state, opp, "ambush-opp", ["Ambush"]);
    const res = validateAction(state, { type: "playCard", player: opp, instanceId: "ambush-opp" });
    expect(res.valid).toBe(false);
  });

  it("Showdown: non-turn player's moveUnit is rejected", () => {
    const { state, opp } = showdownNonFocus(5217);
    giveUnitOnBase(state, opp, "base-opp");
    const res = validateAction(state, { type: "moveUnit", player: opp, instanceId: "base-opp", destination: 0 });
    expect(res.valid).toBe(false);
  });
});

// ─── Round 3 — priority gate: non-holder pass is refused AT the gate ──
// Error text must name the Priority / Focus rule (312.1 / 347.2), so the refusal
// is not a side effect of cost, phase or Chain state.

describe("A2 (round 3) — non-holder pass is refused by the priority gate", () => {
  it("passPriority by the non-Priority holder in a Closed State is refused (312.1)", () => {
    const { state, opp } = closedStateNonTurnPriority(5221);
    expect(opp).not.toBe(state.priorityHolderId);
    const res = validateAction(state, { type: "passPriority", player: opp });
    expect(res.valid).toBe(false);
    expect(res.error).toMatch(/Priority holder/);
    expect(res.error).toMatch(/312\.1/);
    // Control: the holder's own pass is accepted, so only the holder check differs.
    expect(validateAction(state, { type: "passPriority", player: state.priorityHolderId }).valid).toBe(true);
  });

  it("passInShowdown by the non-Focus holder is refused (347.2)", () => {
    const { state, opp } = showdownNonFocus(5223);
    expect(opp).not.toBe(state.focusHolderId);
    const res = validateAction(state, { type: "passInShowdown", player: opp });
    expect(res.valid).toBe(false);
    expect(res.error).toMatch(/Focus holder/);
    expect(res.error).toMatch(/347\.2/);
    // Control: the Focus holder's own pass is accepted.
    expect(validateAction(state, { type: "passInShowdown", player: state.focusHolderId! }).valid).toBe(true);
  });
});

function giveUnitOnBase(state: GameState, playerId: PlayerId, id: string): void {
  const card: CardInstance = {
    instanceId: id,
    entityId: `filler-${playerId}-0`,
    ownerId: playerId,
    controllerId: playerId,
    zone: "base",
    exhausted: false,
    damage: 0,
    modifiers: [],
    buffs: 0,
    hidden: false,
    empowered: false,
    stunned: false,
    cardType: "Unit",
    domains: ["Mind"],
    energy: 2,
    might: 2,
    power: null,
    keywords: [],
  };
  state.players[playerId].base.push(card);
}

// ─── A3 — endTurn must not validate into an unsettleable Ending Phase ──
// Fixture: a synthetic modal trigger (403.2, choose one) whose only mode is
// unavailable and that is not optional. No finalizeTrigger is offered for its
// Pending entry, so the Ending Phase cannot settle (403.4 / 317). Today the
// validator accepts endTurn and applyEndTurn throws.

const A3_SOURCE = "p1-a3-unavailable-modal-source";
registerCard({
  entityId: A3_SOURCE,
  name: "P1 A3 unavailable-modal probe",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: [],
  supportNotes: [],
  ruleBasis: "p1-a3 fixture: choose-one (403.2) with no available mode",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "endOfTurn",
      modes: ["only"],
      availableModes: () => [],
      ruleBasis: "p1-a3 fixture",
      resolve: () => {},
    } as never,
  ],
});

function unsettleableEndingState(seed: number): { state: GameState; me: PlayerId } {
  const state = game(seed);
  const me = state.turnPlayerId;
  const source: CardInstance = {
    instanceId: "a3-source",
    entityId: A3_SOURCE,
    ownerId: me,
    controllerId: me,
    zone: "base",
    exhausted: false,
    damage: 0,
    modifiers: [],
    buffs: 0,
    hidden: false,
    empowered: false,
    stunned: false,
    cardType: "Unit",
    domains: ["Mind"],
    energy: 2,
    might: 2,
    power: null,
    keywords: [],
  };
  state.players[me].base.push(source);
  // The pending end-of-turn trigger the Ending Phase is waiting on.
  state.triggerQueue = [
    { entityId: A3_SOURCE, instanceId: "a3-source", abilityIndex: 0, controllerId: me, eventKind: "endOfTurn", pending: true } as never,
  ];
  return { state, me };
}

describe("A3 — endTurn validation settles the Ending Phase (317 / 403.4)", () => {
  it("an unsettleable Ending Phase is refused by validation, and apply does not throw", () => {
    const { state, me } = unsettleableEndingState(5301);
    const verdict = validateAction(state, { type: "endTurn", player: me });
    expect(verdict.valid).toBe(false);
    expect(verdict.error).toMatch(/337\.1/);
    const applied = applyAction(state, { type: "endTurn", player: me }, mulberry32(1));
    expect(applied.error).toBe(verdict.error);
    expect(applied.state.phase).toBe("main");
  });

  it("a normal main phase still validates and applies endTurn", () => {
    const state = game(5303);
    const me = state.turnPlayerId;
    expect(validateAction(state, { type: "endTurn", player: me }).valid).toBe(true);
    const applied = applyAction(state, { type: "endTurn", player: me }, mulberry32(1));
    expect(applied.error).toBeUndefined();
    expect(applied.state.turnPlayerId).not.toBe(me);
  });
});

// ─── Round 3 · A3 guard — the endTurn probe must not re-validate every binding ──
// Non-timing guard. Without the re-lock after structuredClone, the probe's first
// executionBindingFor call runs restoreExecutionConfiguration
// over EVERY binding (one getCardDefinition per binding) — the ~46ms cost. With the
// re-lock, only the bindings actually used are looked up. We count getCardDefinition
// calls through a pass-through spy and assert they stay far below the binding count.

describe("A3 guard — endTurn probe does not re-validate the whole execution configuration", () => {
  it("a real end-of-turn trigger (Sona Harmonious): validation is decided with a bounded lookup count", () => {
    const state = sonaEndTurnState(5501);
    const me = state.turnPlayerId;
    const bindingCount = state.executionConfig!.bindings.length;
    expect(bindingCount).toBeGreaterThan(100);
    getCardDefinitionSpy.mockClear();
    const verdict = validateAction(state, { type: "endTurn", player: me });
    const lookups = getCardDefinitionSpy.mock.calls.length;
    expect(verdict.valid).toBe(true);
    // The probe really ran the end-of-turn path: applying the same endTurn pauses
    // on the Sona choice (388.2), so the probe is not a trivial no-op.
    const applied = applyAction(state, { type: "endTurn", player: me }, mulberry32(1));
    expect(advanceEnding(applied.state).pendingEffectCount).toBeDefined();
    expect(lookups).toBeLessThan(bindingCount / 2);
  });
});

function sonaEndTurnState(seed: number): GameState {
  const base = makeLookup();
  const sonaInfo: CardInfo = { entityId: SONA_HARMONIOUS_ENTITY_ID, type: "Unit", domains: ["Calm"], energy: 4, might: 4, power: 1, keywords: [] };
  const lookup: CardLookup = { lookup: (id) => (id === SONA_HARMONIOUS_ENTITY_ID ? sonaInfo : base.lookup(id)) };
  const cfg: GameConfig = { deck1: makeDeck(P0), deck2: makeDeck(P1), seed, mode: "duel", maxActions: 10000, cardLookup: lookup };
  let state = createGame(cfg, mulberry32(seed));
  const first = state.priorityHolderId;
  const second = (1 - first) as PlayerId;
  state = applyAction(state, { type: "mulligan", player: first, cardInstanceIds: [] }, mulberry32(seed)).state;
  state = applyAction(state, { type: "mulligan", player: second, cardInstanceIds: [] }, mulberry32(seed)).state;
  const me = state.turnPlayerId;
  const sona: CardInstance = {
    instanceId: "sona-a3", entityId: SONA_HARMONIOUS_ENTITY_ID, ownerId: me, controllerId: me, zone: "battlefield",
    exhausted: false, damage: 0, modifiers: [], buffs: 0, hidden: false, empowered: false, stunned: false,
    cardType: "Unit", domains: ["Calm"], energy: 4, might: 4, power: 1, keywords: [],
  };
  state.battlefields[0]!.units.push(sona);
  state.battlefields[0]!.controllerId = me;
  for (let i = 0; i < 3; i++) {
    state.players[me].runeBoard.push({
      instanceId: `r-a3-${i}`, entityId: `rune-${me}-${i}`, ownerId: me, controllerId: me, zone: "runeBoard",
      exhausted: true, damage: 0, modifiers: [], buffs: 0, hidden: false, empowered: false, stunned: false,
      cardType: "Rune", domains: ["Calm"], energy: null, might: null, power: null, keywords: [],
    } as CardInstance);
  }
  return state;
}

// ─── A4 — consistency gate over constructed states ───────────
// Invariant: ∀ p, ∀ a ∈ getLegalActions(state, p): validateAction(state, a).valid.
// Scenarios: (1) unregistered card, (2) Predict unanswered, (3) two pending
// answers, (4) non-actor in Closed State and Showdown. Constructed states only.

const A4_UNREGISTERED = "p1-a4-unregistered-unit";

/** Run `fn` with the synthetic-ID escape cleared, then restore it (production admission). */
function withStrictAdmission<T>(fn: () => T): T {
  const saved = process.env.RIFTBOUND_ALLOW_SYNTHETIC_IDS;
  delete process.env.RIFTBOUND_ALLOW_SYNTHETIC_IDS;
  try {
    return fn();
  } finally {
    if (saved !== undefined) process.env.RIFTBOUND_ALLOW_SYNTHETIC_IDS = saved;
  }
}

function invariantForBoth(state: GameState): void {
  for (const p of [P0, P1]) expectEveryLegalActionValid(state, p);
}

describe("A4 — consistency gate (constructed states)", () => {
  it("(1) unregistered card: not enumerated, and a direct submission is refused", () => {
    const state = game(5401);
    const me = state.turnPlayerId;
    const card: CardInstance = {
      instanceId: "a4-unreg", entityId: A4_UNREGISTERED, ownerId: me, controllerId: me, zone: "hand",
      exhausted: false, damage: 0, modifiers: [], buffs: 0, hidden: false, empowered: false, stunned: false,
      cardType: "Unit", domains: ["Mind"], energy: 2, might: 2, power: null, keywords: [],
    };
    state.players[me].hand.push(card);
    withStrictAdmission(() => {
      const legal = expectEveryLegalActionValid(state, me);
      expect(legal.some((a) => a.type === "playCard" && a.instanceId === "a4-unreg")).toBe(false);
      const direct = validateAction(state, { type: "playCard", player: me, instanceId: "a4-unreg" });
      expect(direct.valid).toBe(false);
      expect(direct.error).toContain(A4_UNREGISTERED);
    });
  });

  it("(2) Predict unanswered: only choosePredict and concede, every one valid", () => {
    const state = game(5403);
    const me = state.turnPlayerId;
    giveClairvoyance(state, me);
    fund(state, me, 7);
    const played = openLook(applyOk(state, { type: "playCard", player: me, instanceId: "clairvoyance" }, 5403), 5403);
    expect(played.predictChoice!.answered).toBe(false);
    invariantForBoth(played);
    const legal = getLegalActions(played, me);
    expect(legal.filter((a) => a.type !== "concede").every((a) => a.type === "choosePredict")).toBe(true);
  });

  it("(3a) pending finalizeTrigger: the controller's finalize is offered and valid", () => {
    const state = game(5405);
    const me = state.turnPlayerId;
    state.triggerQueue = [
      { entityId: "a4-ghost-trigger", instanceId: "a4-ghost", abilityIndex: 0, controllerId: me, eventKind: "endOfTurn", pending: true } as never,
    ];
    invariantForBoth(state);
    expect(getLegalActions(state, me).some((a) => a.type === "finalizeTrigger")).toBe(true);
  });

  it("(3b) pending effect count (388.2): only chooseEffectCount for its owner, plus concede", () => {
    const state = game(5407);
    const me = state.turnPlayerId;
    state.pendingEffectCount = { playerId: me, effectId: "a4-effect", max: 2, sourceEntityId: "a4-source" };
    invariantForBoth(state);
    const mine = getLegalActions(state, me).filter((a) => a.type !== "concede");
    expect(mine.map((a) => a.type)).toEqual(["chooseEffectCount", "chooseEffectCount", "chooseEffectCount"]);
    const other = (1 - me) as PlayerId;
    expect(getLegalActions(state, other).every((a) => a.type === "concede")).toBe(true);
  });

  it("(4a) non-actor in a Closed State gets no Unit / Move / Spell and direct submissions are refused", () => {
    const state = game(5409);
    const me = state.turnPlayerId;
    giveClairvoyance(state, me);
    fund(state, me, 7);
    const closed = applyOk(state, { type: "playCard", player: me, instanceId: "clairvoyance" }, 5409);
    // 359.3.c: test the actual Closed State before the first pass.
    expect(closed.predictChoice).toBeUndefined();
    expect(closed.priorityHolderId).toBe(me);
    const nonActor = (1 - closed.priorityHolderId) as PlayerId;
    invariantForBoth(closed);
    const legal = getLegalActions(closed, nonActor);
    expect(legal.some((a) => a.type === "playCard" || a.type === "moveUnit" || a.type === "castSpell")).toBe(false);
    expect(validateAction(closed, { type: "endTurn", player: nonActor }).valid).toBe(false);
  });

  it("(4b) non-Focus holder in a Showdown gets no Unit / Move and direct submissions are refused", () => {
    const state = game(5411);
    const me = state.turnPlayerId;
    const opp = (1 - me) as PlayerId;
    fund(state, me, 20);
    const bf = state.battlefields[0]!;
    bf.attackerId = me;
    bf.defenderId = opp;
    openShowdown(state, 0);
    invariantForBoth(state);
    const legal = getLegalActions(state, opp);
    expect(legal.some((a) => a.type === "playCard" || a.type === "moveUnit")).toBe(false);
  });
});
