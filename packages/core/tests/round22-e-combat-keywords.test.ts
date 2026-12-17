/**
 *
 *   Ambush     822 / 355.2.a-b / 813.3.a — play-permission to Battlefields.
 *   Ganking    144.4.c / 810            — Battlefield → Battlefield Move.
 *   Accelerate shared additional cost    — pay [1] + 1 Domain rune, enter ready.
 *   Assault    807.1.b-d / 807.2        — +X Might while the Unit is an attacker.
 *
 * Every behavioural case drives the REAL public path:
 *   createGame → getLegalActions / validateAction → applyAction.
 * Fixtures only inject units into hand/base/Battlefield arrays (the same shape
 * the engine produces) so a single mechanism can be isolated without owning
 * card-data registrations. Same-seed determinism is pinned at the end.
 *
 * Audit note (Ambush): the location permission is implemented in
 * actions.ts::canPlayUnitToBattlefield, but the printed "[Ambush] (You may play
 * me as a [Reaction] …)" timing branch is NOT implemented (units are gated to
 * Neutral Open Main Phase and rejected in Showdown/Closed states). Those tests
 * document the current gap and are handed to Stream A; this stream may not edit
 * actions.ts / types.ts.
 */
import { beginFixtureCombat } from "./helpers/begin-fixture-combat.js";
import { describe, expect, it } from "vitest";
import {
  applyAction,
  assaultValue,
  attachCardToUnit,
  createGame,
  effectiveMight,
  getCardDefinition,
  getLegalActions,
  grantAssault,
  isAttacker,
  isDefender,
  mulberry32,
  printedAssaultValue,
  registerCard,
  semanticStateHash,
  validateAction,
  type Action,
  type CardInfo,
  type CardInstance,
  type CardLookup,
  type DeckDefinition,
  type GameConfig,
  type GameState,
  type PlayerId,
  type Zone,
} from "../src/index.js";

// ─── Fixture entities ───────────────────────────────────────

const AMBUSH = "R22-E Ambush Scout::Unit";
const AMBUSH_ENEMY = "R22-E Ambush Hunter::Unit";
const PLAIN = "R22-E Plain Scout::Unit";
const GANKER = "R22-E Ganker::Unit";
const LEVEL_GANKER = "R22-E Level Ganker::Unit";
const BRUISER = "R22-E Assault Bruiser::Unit";
const LEVEL_BRUISER = "R22-E Level Bruiser::Unit";
const BLAZING = "Blazing Scorcher::Unit";
const PORO = "Stalwart Poro::Unit";
const TEST_GEAR = "R22-E Test Blade::Gear";

type FixtureInfo = Omit<CardInfo, "entityId">;

const FIXTURES: Record<string, FixtureInfo> = {
  [AMBUSH]: {
    type: "Unit", domains: ["Calm"], energy: 2, might: 2, power: 0,
    keywords: ["Ambush"],
  },
  [AMBUSH_ENEMY]: {
    type: "Unit", domains: ["Chaos"], energy: 2, might: 3, power: 0,
    keywords: ["Ambush"], ambushScope: "enemyUnits",
  },
  [PLAIN]: {
    type: "Unit", domains: ["Calm"], energy: 1, might: 2, power: 0,
    keywords: [],
  },
  [GANKER]: {
    type: "Unit", domains: ["Chaos"], energy: 2, might: 3, power: 0,
    keywords: ["Ganking"],
  },
  [LEVEL_GANKER]: {
    type: "Unit", domains: ["Chaos"], energy: 2, might: 3, power: 0,
    keywords: [],
  },
  [BRUISER]: {
    type: "Unit", domains: ["Fury"], energy: 3, might: 4, power: 0,
    keywords: ["Assault 2"],
  },
  [LEVEL_BRUISER]: {
    type: "Unit", domains: ["Fury"], energy: 3, might: 3, power: 0,
    keywords: ["Assault 2"],
  },
  [BLAZING]: {
    type: "Unit", domains: ["Fury"], energy: 5, might: 5, power: 0,
    keywords: [],
  },
  [PORO]: {
    type: "Unit", domains: ["Calm"], energy: 2, might: 2, power: 0,
    keywords: ["Shield"],
  },
  [TEST_GEAR]: {
    type: "Gear", domains: ["Fury"], energy: 1, might: null, power: null,
    keywords: [],
  },
};

/** Definitions needed for Level / Gear derived reads (never for card data). */
function registerFixtures(): void {
  if (!getCardDefinition(LEVEL_GANKER)) {
    registerCard({
      entityId: LEVEL_GANKER,
      name: "R22-E Level Ganker",
      cardType: "Unit",
      cost: { energy: 2, powerAmount: 0, powerDomain: "" },
      targets: [],
      ruleBasis: "824.1.b / 824.1.c / 810 — Level-gated Ganking",
      requires: [],
      resolve: () => {},
      levelGanking: 6,
    });
  }
  if (!getCardDefinition(LEVEL_BRUISER)) {
    registerCard({
      entityId: LEVEL_BRUISER,
      name: "R22-E Level Bruiser",
      cardType: "Unit",
      cost: { energy: 3, powerAmount: 0, powerDomain: "" },
      targets: [],
      ruleBasis: "824.1.b.1 / 807.2 — Level Might + printed Assault stack",
      requires: [],
      resolve: () => {},
      levelMight: [{ atLeast: 11, amount: 4 }],
    });
  }
  if (!getCardDefinition(TEST_GEAR)) {
    registerCard({
      entityId: TEST_GEAR,
      name: "R22-E Test Blade",
      cardType: "Gear",
      cost: { energy: 1, powerAmount: 0, powerDomain: "" },
      targets: [],
      ruleBasis: "435.1.d — Gear Might Bonus stacking fixture",
      requires: [],
      resolve: () => {},
      gear: {
        mightBonus: 3,
        equipCost: { energy: 0, powerAmount: 0, powerDomain: "" },
      },
    });
  }
}

// ─── Game scaffolding ───────────────────────────────────────

function makeDeck(p: PlayerId): DeckDefinition {
  const main: string[] = [`champion-${p}`];
  while (main.length < 40) main.push(`filler-${p}-${main.length}`);
  const runes: string[] = [];
  for (let i = 0; i < 12; i++) runes.push(`rune-${p}-${i}`);
  return {
    legendEntityId: `legend-${p}`,
    championEntityId: `champion-${p}`,
    mainDeckEntityIds: main,
    runeDeckEntityIds: runes,
    battlefieldEntityIds: ["bf-0", "bf-1"],
  };
}

function makeLookup(): CardLookup {
  const m = new Map<string, CardInfo>();
  for (const p of [0, 1]) {
    m.set(`legend-${p}`, {
      entityId: `legend-${p}`, type: "Legend", domains: ["Calm", "Fury"],
      energy: null, might: null, power: null,
    });
    m.set(`champion-${p}`, {
      entityId: `champion-${p}`, type: "Unit", domains: ["Calm", "Fury"],
      energy: 4, might: 4, power: 4, keywords: [],
    });
    for (let i = 0; i < 40; i++) {
      m.set(`filler-${p}-${i}`, {
        entityId: `filler-${p}-${i}`, type: "Unit", domains: ["Calm"],
        energy: 2, might: 2, power: 2, keywords: [],
      });
    }
    for (let i = 0; i < 12; i++) {
      m.set(`rune-${p}-${i}`, {
        entityId: `rune-${p}-${i}`, type: "Rune", domains: ["Calm"],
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
  for (const [entityId, info] of Object.entries(FIXTURES)) {
    m.set(entityId, { entityId, ...info });
  }
  return { lookup: (id) => m.get(id) };
}

function game(seed: number): GameState {
  registerFixtures();
  const cfg: GameConfig = {
    deck1: makeDeck(0),
    deck2: makeDeck(1),
    seed,
    mode: "duel",
    maxActions: 10000,
    cardLookup: makeLookup(),
  };
  let state = createGame(cfg, mulberry32(seed));
  const first = state.priorityHolderId;
  const second = (1 - first) as PlayerId;
  state = applyAction(state, { type: "mulligan", player: first, cardInstanceIds: [] }, mulberry32(seed)).state;
  state = applyAction(state, { type: "mulligan", player: second, cardInstanceIds: [] }, mulberry32(seed)).state;
  expect(state.phase).toBe("main");
  return state;
}

function cardOf(
  playerId: PlayerId,
  entityId: string,
  instanceId: string,
  zone: Zone,
): CardInstance {
  const info = FIXTURES[entityId]!;
  return {
    instanceId,
    entityId,
    ownerId: playerId,
    controllerId: playerId,
    zone,
    exhausted: false,
    damage: 0,
    modifiers: [],
    buffs: 0,
    hidden: false,
    empowered: false,
    stunned: false,
    cardType: info.type,
    domains: [...info.domains],
    energy: info.energy,
    might: info.might,
    power: info.power,
    keywords: [...(info.keywords ?? [])],
    ...(info.ambushScope !== undefined ? { ambushScope: info.ambushScope } : {}),
  };
}

function giveCard(
  state: GameState,
  playerId: PlayerId,
  entityId: string,
  instanceId: string,
): CardInstance {
  const card = cardOf(playerId, entityId, instanceId, "hand");
  state.players[playerId].hand.push(card);
  return card;
}

function cardInBase(
  state: GameState,
  playerId: PlayerId,
  entityId: string,
  instanceId: string,
): CardInstance {
  const card = cardOf(playerId, entityId, instanceId, "base");
  state.players[playerId].base.push(card);
  return card;
}

function unitAt(
  state: GameState,
  playerId: PlayerId,
  entityId: string,
  instanceId: string,
  bfIndex: 0 | 1,
): CardInstance {
  const card = cardOf(playerId, entityId, instanceId, "battlefield");
  card.battlefieldIndex = bfIndex;
  state.battlefields[bfIndex]!.units.push(card);
  return card;
}

/** Fund from the pool only (all channeled runes exhausted) to make costs exact. */
function fund(
  state: GameState,
  playerId: PlayerId,
  energy = 10,
  power: Record<string, number> = {},
): void {
  const player = state.players[playerId];
  player.energyPool = energy;
  player.powerPool = { ...power };
  for (const rune of player.runeBoard) rune.exhausted = true;
}

function playCardActions(state: GameState, playerId: PlayerId, instanceId: string): Action[] {
  return getLegalActions(state, playerId).filter(
    (a) => a.type === "playCard" && a.instanceId === instanceId,
  );
}

function moveActions(state: GameState, playerId: PlayerId, instanceId: string): Action[] {
  return getLegalActions(state, playerId).filter(
    (a) => a.type === "moveUnit" && a.instanceId === instanceId,
  );
}

function applyOk(state: GameState, action: Action, seed = 1): GameState {
  const result = applyAction(state, action, mulberry32(seed));
  expect(result.error).toBeUndefined();
  return result.state;
}

function battlefieldUnits(state: GameState, bf: 0 | 1): CardInstance[] {
  return state.battlefields[bf]!.units;
}

// ─── Ambush (822 / 355.2) ──────────────────────────────────

describe("Ambush — play permission to Battlefields (822 / 355.2.a-b)", () => {
  it("A1: Ambush adds battlefields where you have units and battlefields you control", () => {
    const state = game(2201);
    const me = state.turnPlayerId;
    fund(state, me, 20);
    unitAt(state, me, PLAIN, "a1-friendly", 0); // not controlled, friendly unit present
    state.battlefields[1]!.controllerId = me;    // controlled, empty

    giveCard(state, me, AMBUSH, "a1-ambush");
    giveCard(state, me, PLAIN, "a1-plain");

    const ambush = playCardActions(state, me, "a1-ambush").map((a) =>
      a.type === "playCard" ? a.battlefieldIndex ?? "base" : "x",
    );
    expect(ambush).toEqual(["base", 0, 1]);

    const plain = playCardActions(state, me, "a1-plain").map((a) =>
      a.type === "playCard" ? a.battlefieldIndex ?? "base" : "x",
    );
    expect(plain).toEqual(["base", 1]);
    expect(plain).not.toContain(0);
  });

  it("A2: plays the Ambush unit to an uncontrolled battlefield where you have units", () => {
    const state0 = game(2202);
    const me = state0.turnPlayerId;
    fund(state0, me, 10);
    unitAt(state0, me, PLAIN, "a2-friendly", 0);
    giveCard(state0, me, AMBUSH, "a2-ambush");

    const action: Action = {
      type: "playCard", player: me, instanceId: "a2-ambush", battlefieldIndex: 0,
    };
    expect(validateAction(state0, action)).toEqual({ valid: true });

    const played = applyOk(state0, action, 2202);
    expect(played.players[me].hand.some((c) => c.instanceId === "a2-ambush")).toBe(false);
    expect(played.players[me].energyPool).toBe(8); // 2 Energy printed cost
    const arrived = battlefieldUnits(played, 0).find((u) => u.instanceId === "a2-ambush");
    expect(arrived).toBeDefined();
    expect(arrived!.zone).toBe("battlefield");
    expect(arrived!.battlefieldIndex).toBe(0);
    expect(arrived!.exhausted).toBe(true); // 143.4 default entry state
    expect(played.players[me].base.some((c) => c.instanceId === "a2-ambush")).toBe(false);
  });

  it("A3: an EMPTY uncontrolled battlefield is not a legal Ambush location (zero residue)", () => {
    const state0 = game(2203);
    const me = state0.turnPlayerId;
    fund(state0, me, 10);
    giveCard(state0, me, AMBUSH, "a3-ambush");

    const action: Action = {
      type: "playCard", player: me, instanceId: "a3-ambush", battlefieldIndex: 0,
    };
    const validation = validateAction(state0, action);
    expect(validation.valid).toBe(false);
    expect(validation.error).toContain("355.2.a");
    expect(validation.error).toContain("822");

    const before = JSON.stringify(state0);
    const result = applyAction(state0, action, mulberry32(2203));
    expect(result.error).toBeDefined();
    expect(result.state).toBe(state0); // rejected before any clone/mutation
    expect(JSON.stringify(state0)).toBe(before);
    expect(state0.players[me].energyPool).toBe(10);
    expect(state0.players[me].hand.some((c) => c.instanceId === "a3-ambush")).toBe(true);
    expect(battlefieldUnits(state0, 0)).toHaveLength(0);
  });

  it("A4: default Ambush scope does NOT cover a battlefield with only enemy units", () => {
    const state = game(2204);
    const me = state.turnPlayerId;
    const opp = (1 - me) as PlayerId;
    fund(state, me, 10);
    unitAt(state, opp, PLAIN, "a4-enemy", 0);
    giveCard(state, me, AMBUSH, "a4-ambush");

    const action: Action = {
      type: "playCard", player: me, instanceId: "a4-ambush", battlefieldIndex: 0,
    };
    const validation = validateAction(state, action);
    expect(validation.valid).toBe(false);
    expect(validation.error).toContain("355.2.a");
    // Not enumerated either.
    expect(playCardActions(state, me, "a4-ambush")).toHaveLength(1); // base only
  });

  it("A5: ambushScope \"enemyUnits\" (822.1.d) permits an enemy-only battlefield", () => {
    const state0 = game(2205);
    const me = state0.turnPlayerId;
    const opp = (1 - me) as PlayerId;
    fund(state0, me, 10);
    unitAt(state0, opp, PLAIN, "a5-enemy", 0);
    giveCard(state0, me, AMBUSH_ENEMY, "a5-hunter");

    const action: Action = {
      type: "playCard", player: me, instanceId: "a5-hunter", battlefieldIndex: 0,
    };
    expect(validateAction(state0, action)).toEqual({ valid: true });

    const played = applyOk(state0, action, 2205);
    const arrived = battlefieldUnits(played, 0).find((u) => u.instanceId === "a5-hunter");
    expect(arrived).toBeDefined();
    expect(arrived!.controllerId).toBe(me);
    expect(played.players[me].energyPool).toBe(8);
    // The opposing unit is still there — the combat state itself is Stream A's
    // applyPlayUnit concern; this audit pins the LOCATION permission only.
    expect(battlefieldUnits(played, 0).some((u) => u.instanceId === "a5-enemy")).toBe(true);
  });

  it("A6: no Ambush keyword means no friendly-unit battlefield permission", () => {
    const state = game(2206);
    const me = state.turnPlayerId;
    fund(state, me, 10);
    unitAt(state, me, PLAIN, "a6-friendly", 0);
    giveCard(state, me, PLAIN, "a6-plain");

    const validation = validateAction(state, {
      type: "playCard", player: me, instanceId: "a6-plain", battlefieldIndex: 0,
    });
    expect(validation.valid).toBe(false);
    expect(validation.error).toContain("355.2.a");
  });

  it("A7: a controlled battlefield is legal for any Unit without Ambush (355.2.a)", () => {
    const state0 = game(2207);
    const me = state0.turnPlayerId;
    fund(state0, me, 10);
    state0.battlefields[0]!.controllerId = me;
    giveCard(state0, me, PLAIN, "a7-plain");

    const action: Action = {
      type: "playCard", player: me, instanceId: "a7-plain", battlefieldIndex: 0,
    };
    expect(validateAction(state0, action)).toEqual({ valid: true });

    const played = applyOk(state0, action, 2207);
    const arrived = battlefieldUnits(played, 0).find((u) => u.instanceId === "a7-plain");
    expect(arrived).toBeDefined();
    expect(played.players[me].energyPool).toBe(9); // plain fixture costs 1
  });

  it("A8: Ambush is not Accelerate, and Accelerate is not Ambush", () => {
    const state0 = game(2208);
    const me = state0.turnPlayerId;
    fund(state0, me, 20, { Fury: 1 });
    unitAt(state0, me, PLAIN, "a8-friendly", 0);
    giveCard(state0, me, AMBUSH, "a8-ambush");
    giveCard(state0, me, BLAZING, "a8-blazing");

    // [Accelerate] is a printed additional cost, not a location permission.
    const accelerateAmbush = validateAction(state0, {
      type: "playCard", player: me, instanceId: "a8-ambush", payAccelerate: true,
    });
    expect(accelerateAmbush.valid).toBe(false);
    expect(accelerateAmbush.error).toContain("does not have [Accelerate]");

    // Conversely, Blazing Scorcher may not use Ambush's location permission.
    const blazingToFriendly = validateAction(state0, {
      type: "playCard", player: me, instanceId: "a8-blazing", battlefieldIndex: 0,
    });
    expect(blazingToFriendly.valid).toBe(false);
    expect(blazingToFriendly.error).toContain("355.2.a");
  });

  it("A9: an Ambush Unit may be played as a Reaction during a Showdown (822.1.b / 813.2)", () => {
    // Round 26 Stream A closed the original gap: "[Ambush] (You may play me as
    // a [Reaction] …)" now reaches the real play path in a Showdown too
    // (813.2: Reaction is inclusive). The Focus holder is the only actor (347.1).
    const state0 = game(2209);
    const me = state0.turnPlayerId;
    fund(state0, me, 10);
    unitAt(state0, me, PLAIN, "a9-friendly", 0); // 822.1.b location permission
    giveCard(state0, me, AMBUSH, "a9-ambush");

    state0.activeShowdown = { battlefieldIndex: 0 };
    state0.turnState = "showdown";
    state0.focusHolderId = me;
    state0.priorityHolderId = me;

    expect(
      getLegalActions(state0, me).some(
        (a) => a.type === "playCard" && a.instanceId === "a9-ambush",
      ),
    ).toBe(true);

    const action: Action = {
      type: "playCard", player: me, instanceId: "a9-ambush", battlefieldIndex: 0,
    };
    expect(validateAction(state0, action)).toEqual({ valid: true });

    const played = applyOk(state0, action, 2209);
    expect(
      battlefieldUnits(played, 0).some((u) => u.instanceId === "a9-ambush"),
    ).toBe(true);

    // The other half of the contract is unchanged: WITHOUT a friendly Unit at
    // the destination, 822.1.b grants no Reaction and the play is refused.
    const noUnits = game(2209);
    fund(noUnits, me, 10);
    giveCard(noUnits, me, AMBUSH, "a9-ambush");
    noUnits.activeShowdown = { battlefieldIndex: 0 };
    noUnits.turnState = "showdown";
    noUnits.focusHolderId = me;
    noUnits.priorityHolderId = me;
    expect(
      getLegalActions(noUnits, me).some(
        (a) => a.type === "playCard" && a.instanceId === "a9-ambush",
      ),
    ).toBe(false);
  });

  it("A10: an Ambush Unit is a legal Reaction in a Closed State (822.1.b / 338.1.a.2)", () => {
    // Round 26 Stream A: the Priority holder may play the Ambush Unit as a
    // Reaction. It is offered by getLegalActions, validates, and applies —
    // while a card WITHOUT [Ambush] keeps the old Closed-State refusal.
    const state0 = game(2210);
    const me = state0.turnPlayerId;
    fund(state0, me, 10);
    unitAt(state0, me, PLAIN, "a10-friendly", 0);
    giveCard(state0, me, AMBUSH, "a10-ambush");
    giveCard(state0, me, PLAIN, "a10-plain");
    // A Chain makes the state Closed (331.1).
    state0.chain = [{}] as unknown as GameState["chain"];
    state0.priorityHolderId = me;

    const action: Action = {
      type: "playCard", player: me, instanceId: "a10-ambush", battlefieldIndex: 0,
    };
    expect(validateAction(state0, action)).toEqual({ valid: true });
    expect(
      getLegalActions(state0, me).some(
        (a) => a.type === "playCard" && a.instanceId === "a10-ambush",
      ),
    ).toBe(true);

    // 338.1.a.2: only Reaction-timed cards. A plain Unit is still refused.
    const plainAction: Action = {
      type: "playCard", player: me, instanceId: "a10-plain", battlefieldIndex: 0,
    };
    const plainValidation = validateAction(state0, plainAction);
    expect(plainValidation.valid).toBe(false);
    expect(plainValidation.error).toContain("Closed State");
  });
});

// ─── Ganking (144.4.c / 810) ───────────────────────────────

describe("Ganking — Battlefield → Battlefield Move (144.4.c / 810)", () => {
  it("G1: enumeration — Ganking adds bf→bf, base→bf is always legal", () => {
    const state = game(2221);
    const me = state.turnPlayerId;
    unitAt(state, me, GANKER, "g1-ganker", 0);
    unitAt(state, me, PLAIN, "g1-plain", 0);
    cardInBase(state, me, PLAIN, "g1-base");

    const ganker = moveActions(state, me, "g1-ganker").map((a) =>
      a.type === "moveUnit" ? a.destination : "x",
    );
    expect(ganker).toEqual(["base", 1]);

    const plain = moveActions(state, me, "g1-plain").map((a) =>
      a.type === "moveUnit" ? a.destination : "x",
    );
    expect(plain).toEqual(["base"]);

    const fromBase = moveActions(state, me, "g1-base").map((a) =>
      a.type === "moveUnit" ? a.destination : "x",
    );
    expect(fromBase).toEqual([0, 1]);
  });

  it("G2: applies bf→bf, exhausts the Unit, charges no resources, counts one action", () => {
    const state0 = game(2222);
    const me = state0.turnPlayerId;
    unitAt(state0, me, GANKER, "g2-ganker", 0);
    fund(state0, me, 7, { Fury: 2 });
    const actionsBefore = state0.players[me].actionsThisTurn;

    const action: Action = {
      type: "moveUnit", player: me, instanceId: "g2-ganker", destination: 1,
    };
    expect(validateAction(state0, action)).toEqual({ valid: true });

    const moved = applyOk(state0, action, 2222);
    expect(battlefieldUnits(moved, 0).some((u) => u.instanceId === "g2-ganker")).toBe(false);
    const unit = battlefieldUnits(moved, 1).find((u) => u.instanceId === "g2-ganker");
    expect(unit).toBeDefined();
    expect(unit!.zone).toBe("battlefield");
    expect(unit!.battlefieldIndex).toBe(1);
    expect(unit!.exhausted).toBe(true); // 144.2 cost of moving
    expect(moved.players[me].energyPool).toBe(7); // no Energy cost
    expect(moved.players[me].powerPool).toEqual({ Fury: 2 });
    expect(moved.players[me].actionsThisTurn).toBe(actionsBefore + 1);
  });

  it("G3: Base → Battlefield remains legal WITHOUT Ganking", () => {
    const state0 = game(2223);
    const me = state0.turnPlayerId;
    cardInBase(state0, me, PLAIN, "g3-base");

    const action: Action = {
      type: "moveUnit", player: me, instanceId: "g3-base", destination: 0,
    };
    expect(validateAction(state0, action)).toEqual({ valid: true });

    const moved = applyOk(state0, action, 2223);
    const unit = battlefieldUnits(moved, 0).find((u) => u.instanceId === "g3-base");
    expect(unit).toBeDefined();
    expect(unit!.exhausted).toBe(true);
    expect(moved.players[me].base.some((u) => u.instanceId === "g3-base")).toBe(false);
  });

  it("G4: bf→bf without Ganking / same battlefield / base→base are illegal (zero residue)", () => {
    const state0 = game(2224);
    const me = state0.turnPlayerId;
    unitAt(state0, me, PLAIN, "g4-plain", 0);
    cardInBase(state0, me, PLAIN, "g4-base");

    const withoutGanking: Action = {
      type: "moveUnit", player: me, instanceId: "g4-plain", destination: 1,
    };
    const noGanking = validateAction(state0, withoutGanking);
    expect(noGanking.valid).toBe(false);
    expect(noGanking.error).toContain("Ganking");

    const sameBf: Action = {
      type: "moveUnit", player: me, instanceId: "g4-plain", destination: 0,
    };
    expect(validateAction(state0, sameBf).error).toContain("already at this battlefield");

    const baseToBase: Action = {
      type: "moveUnit", player: me, instanceId: "g4-base", destination: "base",
    };
    expect(validateAction(state0, baseToBase).error).toContain("Can only move to base from a battlefield");

    const before = JSON.stringify(state0);
    for (const action of [withoutGanking, sameBf, baseToBase]) {
      const result = applyAction(state0, action, mulberry32(2224));
      expect(result.error).toBeDefined();
      expect(result.state).toBe(state0);
    }
    expect(JSON.stringify(state0)).toBe(before);
    expect(battlefieldUnits(state0, 0).some((u) => u.instanceId === "g4-plain")).toBe(true);
    expect(state0.players[me].base.some((u) => u.instanceId === "g4-base")).toBe(true);
  });

  it("G5: Level 6 Ganking is live-gated on the controller's XP (824.1.c/d)", () => {
    const state0 = game(2225);
    const me = state0.turnPlayerId;
    unitAt(state0, me, LEVEL_GANKER, "g5-level", 0);
    const action: Action = {
      type: "moveUnit", player: me, instanceId: "g5-level", destination: 1,
    };

    state0.players[me].xp = 5;
    expect(moveActions(state0, me, "g5-level")).toHaveLength(1); // base only
    const below = validateAction(state0, action);
    expect(below.valid).toBe(false);
    expect(below.error).toContain("Ganking");

    state0.players[me].xp = 6;
    expect(
      moveActions(state0, me, "g5-level").some(
        (a) => a.type === "moveUnit" && a.destination === 1,
      ),
    ).toBe(true);
    expect(validateAction(state0, action)).toEqual({ valid: true });

    const moved = applyOk(state0, action, 2225);
    expect(battlefieldUnits(moved, 1).some((u) => u.instanceId === "g5-level")).toBe(true);
    expect(battlefieldUnits(moved, 0).some((u) => u.instanceId === "g5-level")).toBe(false);
  });

  it("G6: Ganking into an enemy-occupied battlefield contests it and opens the Showdown", () => {
    const state0 = game(2226);
    const me = state0.turnPlayerId;
    const opp = (1 - me) as PlayerId;
    unitAt(state0, me, GANKER, "g6-ganker", 0);
    unitAt(state0, opp, PLAIN, "g6-defender", 1);

    const staged = applyOk(state0, {
      type: "moveUnit", player: me, instanceId: "g6-ganker", destination: 1,
    }, 2226);
    expect(staged.battlefields[1]).toMatchObject({ stagedShowdown: "combat", attackerId: null });
    const moved = beginFixtureCombat(staged, 1, 2226);

    const bf = moved.battlefields[1]!;
    expect(bf.contested).toBe(true);
    expect(bf.attackerId).toBe(me);
    expect(bf.defenderId).toBe(opp);
    expect(moved.activeShowdown).toEqual({ battlefieldIndex: 1, combat: true });
    expect(moved.turnState).toBe("showdown");
    const attacker = bf.units.find((u) => u.instanceId === "g6-ganker")!;
    expect(isAttacker(moved, attacker)).toBe(true);
  });

  it("G7: an exhausted Unit cannot Gank and the rejected action leaves no residue", () => {
    const state0 = game(2227);
    const me = state0.turnPlayerId;
    const ganker = unitAt(state0, me, GANKER, "g7-ganker", 0);
    ganker.exhausted = true;

    const action: Action = {
      type: "moveUnit", player: me, instanceId: "g7-ganker", destination: 1,
    };
    const validation = validateAction(state0, action);
    expect(validation.valid).toBe(false);
    expect(validation.error).toContain("exhausted");

    const result = applyAction(state0, action, mulberry32(2227));
    expect(result.error).toBeDefined();
    expect(result.state).toBe(state0);
    expect(battlefieldUnits(state0, 0).some((u) => u.instanceId === "g7-ganker")).toBe(true);
    expect(battlefieldUnits(state0, 1)).toHaveLength(0);
  });
});

// ─── Accelerate (additional cost + ready entry) ────────────

describe("Accelerate — optional [1] + one Domain rune for a ready entry", () => {
  it("C1: ordinary play pays the printed 5 Energy and enters exhausted (143.4)", () => {
    const state0 = game(2231);
    const me = state0.turnPlayerId;
    fund(state0, me, 10, { Fury: 1 });
    giveCard(state0, me, BLAZING, "c1-blazing");

    const played = applyOk(state0, {
      type: "playCard", player: me, instanceId: "c1-blazing",
    }, 2231);
    const player = played.players[me];
    expect(player.energyPool).toBe(5);
    expect(player.powerPool.Fury).toBe(1);
    const unit = player.base.find((c) => c.instanceId === "c1-blazing");
    expect(unit).toBeDefined();
    expect(unit!.exhausted).toBe(true);
    expect(played.chain).toHaveLength(0);
  });

  it("C2: accelerated play pays 5 + 1 Energy and 1 Fury, entering READY", () => {
    const state0 = game(2232);
    const me = state0.turnPlayerId;
    fund(state0, me, 10, { Fury: 1 });
    giveCard(state0, me, BLAZING, "c2-blazing");

    const action: Action = {
      type: "playCard", player: me, instanceId: "c2-blazing", payAccelerate: true,
    };
    expect(validateAction(state0, action)).toEqual({ valid: true });

    const played = applyOk(state0, action, 2232);
    const player = played.players[me];
    expect(player.energyPool).toBe(4); // 10 − 5 − 1
    expect(player.powerPool.Fury ?? 0).toBe(0);
    const unit = player.base.find((c) => c.instanceId === "c2-blazing");
    expect(unit!.exhausted).toBe(false); // entry-state replacement, ready
    expect(played.chain).toHaveLength(0);
  });

  it("C3: both options are enumerated only while the FULL total is affordable", () => {
    const state0 = game(2233);
    const me = state0.turnPlayerId;
    fund(state0, me, 10, { Fury: 1 });
    giveCard(state0, me, BLAZING, "c3-rich");

    const rich = playCardActions(state0, me, "c3-rich");
    expect(rich).toHaveLength(2);
    expect(rich.filter((a) => a.type === "playCard" && a.payAccelerate === true)).toHaveLength(1);
    for (const action of rich) expect(validateAction(state0, action)).toEqual({ valid: true });

    // Same Energy, no Fury: the ordinary play stays, the accelerate offer goes.
    const state1 = game(2234);
    const me1 = state1.turnPlayerId;
    fund(state1, me1, 10, {});
    for (const rune of state1.players[me1].runeBoard) rune.domains = ["Calm"];
    giveCard(state1, me1, BLAZING, "c3-poor");

    const poor = playCardActions(state1, me1, "c3-poor");
    expect(poor).toHaveLength(1);
    expect((poor[0] as { payAccelerate?: boolean }).payAccelerate).toBeUndefined();
    expect(validateAction(state1, poor[0]!)).toEqual({ valid: true });
  });

  it("C4: missing the 6th Energy rejects the accelerated play with zero residue", () => {
    const state0 = game(2235);
    const me = state0.turnPlayerId;
    fund(state0, me, 5, { Fury: 1 }); // exactly the printed 5 Energy
    giveCard(state0, me, BLAZING, "c4-blazing");

    const action: Action = {
      type: "playCard", player: me, instanceId: "c4-blazing", payAccelerate: true,
    };
    const validation = validateAction(state0, action);
    expect(validation.valid).toBe(false);
    expect(validation.error).toContain("need 6, have 5");

    // The ordinary play is still legal.
    expect(validateAction(state0, {
      type: "playCard", player: me, instanceId: "c4-blazing",
    })).toEqual({ valid: true });

    const before = JSON.stringify(state0);
    const result = applyAction(state0, action, mulberry32(2235));
    expect(result.error).toBeDefined();
    expect(result.state).toBe(state0);
    expect(JSON.stringify(state0)).toBe(before);
    expect(state0.players[me].energyPool).toBe(5);
    expect(state0.players[me].powerPool).toEqual({ Fury: 1 });
    expect(state0.players[me].hand.some((c) => c.instanceId === "c4-blazing")).toBe(true);
  });

  it("C5: no Fury source rejects the accelerated play (zero residue)", () => {
    const state0 = game(2236);
    const me = state0.turnPlayerId;
    fund(state0, me, 10, {});
    for (const rune of state0.players[me].runeBoard) rune.domains = ["Calm"];
    giveCard(state0, me, BLAZING, "c5-blazing");

    const action: Action = {
      type: "playCard", player: me, instanceId: "c5-blazing", payAccelerate: true,
    };
    const validation = validateAction(state0, action);
    expect(validation.valid).toBe(false);
    expect(validation.error).toContain("Fury");

    const before = JSON.stringify(state0);
    const result = applyAction(state0, action, mulberry32(2236));
    expect(result.error).toBeDefined();
    expect(result.state).toBe(state0);
    expect(JSON.stringify(state0)).toBe(before);
    expect(state0.players[me].energyPool).toBe(10);
    expect(state0.players[me].hand.some((c) => c.instanceId === "c5-blazing")).toBe(true);
  });

  it("C6: a non-Accelerate Unit cannot buy a free ready entry", () => {
    const state0 = game(2237);
    const me = state0.turnPlayerId;
    fund(state0, me, 10, { Fury: 1 });
    giveCard(state0, me, PLAIN, "c6-plain");

    const action: Action = {
      type: "playCard", player: me, instanceId: "c6-plain", payAccelerate: true,
    };
    const validation = validateAction(state0, action);
    expect(validation.valid).toBe(false);
    expect(validation.error).toContain("does not have [Accelerate]");

    const result = applyAction(state0, action, mulberry32(2237));
    expect(result.error).toBeDefined();
    expect(result.state).toBe(state0);
    expect(state0.players[me].hand.some((c) => c.instanceId === "c6-plain")).toBe(true);
    // Ordinary play remains legal.
    expect(validateAction(state0, {
      type: "playCard", player: me, instanceId: "c6-plain",
    })).toEqual({ valid: true });
  });

  it("C7: Accelerate composes with a legal Battlefield location", () => {
    const state0 = game(2238);
    const me = state0.turnPlayerId;
    fund(state0, me, 10, { Fury: 1 });
    state0.battlefields[0]!.controllerId = me;
    giveCard(state0, me, BLAZING, "c7-blazing");

    const action: Action = {
      type: "playCard", player: me, instanceId: "c7-blazing",
      battlefieldIndex: 0, payAccelerate: true,
    };
    expect(validateAction(state0, action)).toEqual({ valid: true });

    const played = applyOk(state0, action, 2238);
    const unit = battlefieldUnits(played, 0).find((u) => u.instanceId === "c7-blazing");
    expect(unit).toBeDefined();
    expect(unit!.exhausted).toBe(false);
    expect(played.players[me].energyPool).toBe(4);
    expect(played.players[me].powerPool.Fury ?? 0).toBe(0);
  });
});

// ─── Assault (807) ─────────────────────────────────────────

const applyFixtureAction = applyOk;
describe("Assault — attacker-only Might (807.1.b-d / 807.2)", () => {
  function applyOk(state: GameState, move: Extract<Action, { type: "moveUnit" }>, seed: number) {
    const staged = applyFixtureAction(state, move, seed);
    const battlefield = move.destination;
    if (battlefield === "base") throw new Error("Assault fixture requires a battlefield destination");
    expect(staged.battlefields[battlefield]!.stagedShowdown).toBe("combat");
    return beginFixtureCombat(staged, battlefield, seed);
  }
  it("S1: printed Assault Value parses omitted X, explicit X, case and sources", () => {
    const unit = cardOf(0, BRUISER, "s1", "hand");
    unit.keywords = ["Assault"];
    expect(printedAssaultValue(unit)).toBe(1); // omitted X = 1 (807.1.b.3)
    unit.keywords = ["Assault 2"];
    expect(printedAssaultValue(unit)).toBe(2);
    unit.keywords = ["assault 2", "Assault 3", "Shield 1"];
    expect(printedAssaultValue(unit)).toBe(5); // multiple printed sources sum (807.2)
    unit.keywords = ["Shield 1", "Ganking"];
    expect(printedAssaultValue(unit)).toBe(0);
  });

  it("S2: granted Assault sums into the characteristic and rejects non-positive values", () => {
    const state = game(2241);
    const me = state.turnPlayerId;
    const unit = cardInBase(state, me, BRUISER, "s2-bruiser");
    expect(assaultValue(state, unit)).toBe(2);
    grantAssault(state, "s2-bruiser", 3, "untilEndOfTurn", "test", "s2-src");
    expect(assaultValue(state, unit)).toBe(5); // printed 2 + granted 3 (807.2)
    expect(unit.modifiers.filter((m) => m.stat === "assault")).toHaveLength(1);
    expect(() => grantAssault(state, "s2-bruiser", 0, "untilEndOfTurn", "test", "s2-src"))
      .toThrow(/positive integer/);
  });

  it("S3: the Assault bonus appears only after the Unit becomes an attacker", () => {
    const state0 = game(2242);
    const me = state0.turnPlayerId;
    const opp = (1 - me) as PlayerId;
    const attacker = cardInBase(state0, me, BRUISER, "s3-attacker");
    unitAt(state0, opp, PLAIN, "s3-defender", 0);

    expect(isAttacker(state0, attacker)).toBe(false);
    expect(effectiveMight(state0, attacker)).toBe(4); // base only

    const moved = applyOk(state0, {
      type: "moveUnit", player: me, instanceId: "s3-attacker", destination: 0,
    }, 2242);
    const attackerNow = battlefieldUnits(moved, 0)
      .find((u) => u.instanceId === "s3-attacker")!;
    expect(isAttacker(moved, attackerNow)).toBe(true);
    expect(effectiveMight(moved, attackerNow)).toBe(6); // 4 + Assault 2 (807.1.c)
  });

  it("S4: a defender with Assault does not add its Assault Value", () => {
    const state0 = game(2243);
    const me = state0.turnPlayerId;
    const opp = (1 - me) as PlayerId;
    unitAt(state0, me, GANKER, "s4-mover", 0);
    const defender = unitAt(state0, opp, BRUISER, "s4-defender", 1);

    // The real Move is the contested applier; the opposing Assault Unit is the
    // defender, so its Assault Value must stay out of Might.
    expect(isAttacker(state0, defender)).toBe(false);
    const moved = applyOk(state0, {
      type: "moveUnit", player: me, instanceId: "s4-mover", destination: 1,
    }, 2243);

    const defenderNow = battlefieldUnits(moved, 1)
      .find((u) => u.instanceId === "s4-defender")!;
    expect(isAttacker(moved, defenderNow)).toBe(false);
    expect(isDefender(moved, defenderNow)).toBe(true);
    // The mover (no Assault) is the attacker; the defender keeps base Might.
    expect(effectiveMight(moved, defenderNow)).toBe(4);
    expect(assaultValue(moved, defenderNow)).toBe(2); // characteristic still readable (807.3)
  });

  it("S5: Assault stacks additively with a Gear Might Bonus and a Level Might clause", () => {
    const state0 = game(2244);
    const me = state0.turnPlayerId;
    const opp = (1 - me) as PlayerId;
    const attacker = cardInBase(state0, me, LEVEL_BRUISER, "s5-attacker");
    const gear = cardOf(me, TEST_GEAR, "s5-gear", "base");
    state0.players[me].base.push(gear);
    attachCardToUnit(state0, gear, attacker);
    state0.players[me].xp = 11;
    unitAt(state0, opp, PLAIN, "s5-defender", 0);

    // Base 3 + Gear 3 + Level 4 = 10 while not an attacker.
    expect(effectiveMight(state0, attacker)).toBe(10);

    const moved = applyOk(state0, {
      type: "moveUnit", player: me, instanceId: "s5-attacker", destination: 0,
    }, 2244);
    const attackerNow = battlefieldUnits(moved, 0)
      .find((u) => u.instanceId === "s5-attacker")!;
    expect(isAttacker(moved, attackerNow)).toBe(true);
    // 3 + 3 + 4 + Assault 2 = 12 (807.2 stacking, one Might computation).
    expect(effectiveMight(moved, attackerNow)).toBe(12);
  });

  it("S6: the Level Might clause is live-gated, while printed Assault is unconditional", () => {
    const state0 = game(2245);
    const me = state0.turnPlayerId;
    const unit = cardInBase(state0, me, LEVEL_BRUISER, "s6-level");

    state0.players[me].xp = 10;
    expect(effectiveMight(state0, unit)).toBe(3); // below threshold: base only
    state0.players[me].xp = 11;
    expect(effectiveMight(state0, unit)).toBe(7); // 3 + Level 4
    expect(assaultValue(state0, unit)).toBe(2);   // characteristic independent of role
    expect(effectiveMight(state0, unit)).toBe(7); // still no Assault at base
  });

  it("S7: Assault and Shield never cross roles (attacker +X, defender +Y)", () => {
    const state0 = game(2246);
    const me = state0.turnPlayerId;
    const opp = (1 - me) as PlayerId;
    cardInBase(state0, me, BRUISER, "s7-attacker");
    const poro = unitAt(state0, opp, PORO, "s7-poro", 0);

    const moved = applyOk(state0, {
      type: "moveUnit", player: me, instanceId: "s7-attacker", destination: 0,
    }, 2246);
    const attackerNow = battlefieldUnits(moved, 0)
      .find((u) => u.instanceId === "s7-attacker")!;
    const poroNow = battlefieldUnits(moved, 0).find((u) => u.instanceId === "s7-poro")!;
    expect(isAttacker(moved, attackerNow)).toBe(true);
    expect(isDefender(moved, attackerNow)).toBe(false);
    expect(effectiveMight(moved, attackerNow)).toBe(6); // 4 + Assault 2, no Shield

    // Defender Poro: 2 + Shield 1; Assault granted to it still does not apply.
    grantAssault(moved, poroNow.instanceId, 2, "untilEndOfTurn", "test", "s7-src");
    expect(isDefender(moved, poroNow)).toBe(true);
    expect(isAttacker(moved, poroNow)).toBe(false);
    expect(effectiveMight(moved, poroNow)).toBe(3);
    expect(assaultValue(moved, poroNow)).toBe(2);
  });

  it("S8: reading Assault/Might is pure — base Might and modifiers are unchanged", () => {
    const state0 = game(2247);
    const me = state0.turnPlayerId;
    const opp = (1 - me) as PlayerId;
    const attacker = cardInBase(state0, me, BRUISER, "s8-attacker");
    unitAt(state0, opp, PLAIN, "s8-defender", 0);

    const moved = applyOk(state0, {
      type: "moveUnit", player: me, instanceId: "s8-attacker", destination: 0,
    }, 2247);
    const unit = battlefieldUnits(moved, 0).find((u) => u.instanceId === "s8-attacker")!;
    const baseMight = unit.might;
    const modifierCount = unit.modifiers.length;
    const buffs = unit.buffs;

    for (let i = 0; i < 5; i++) expect(effectiveMight(moved, unit)).toBe(6);
    expect(unit.might).toBe(baseMight);
    expect(unit.might).toBe(4);
    expect(unit.modifiers).toHaveLength(modifierCount);
    expect(unit.buffs).toBe(buffs);
    expect(assaultValue(moved, unit)).toBe(2);
  });
});

// ─── Determinism ───────────────────────────────────────────

describe("Same-seed determinism across the audited paths", () => {
  it("builds, enumerates and applies identically for the same seed", () => {
    const build = (): { state: GameState; me: PlayerId } => {
      const state = game(2255);
      const me = state.turnPlayerId;
      fund(state, me, 20, { Fury: 1 });
      unitAt(state, me, GANKER, "det-ganker", 0);
      giveCard(state, me, AMBUSH, "det-ambush");
      giveCard(state, me, BLAZING, "det-blazing");
      state.battlefields[1]!.controllerId = me;
      return { state, me };
    };

    const a = build();
    const b = build();
    expect(semanticStateHash(a.state)).toBe(semanticStateHash(b.state));
    expect(getLegalActions(a.state, a.me)).toEqual(getLegalActions(b.state, b.me));

    const move = getLegalActions(a.state, a.me).find(
      (x) => x.type === "moveUnit" && x.instanceId === "det-ganker" && x.destination === 1,
    );
    expect(move).toBeDefined();
    const a1 = applyOk(a.state, move!, 2255);
    const b1 = applyOk(b.state, move!, 2255);
    expect(semanticStateHash(a1)).toBe(semanticStateHash(b1));
    expect(JSON.stringify(a1.events)).toBe(JSON.stringify(b1.events));

    const accelerate = getLegalActions(a1, a.me).find(
      (x) => x.type === "playCard" && x.instanceId === "det-blazing" && x.payAccelerate === true,
    );
    expect(accelerate).toBeDefined();
    const a2 = applyOk(a1, accelerate!, 2255);
    const b2 = applyOk(b1, accelerate!, 2255);
    expect(semanticStateHash(a2)).toBe(semanticStateHash(b2));
    expect(
      a2.players[a.me].base.find((c) => c.instanceId === "det-blazing")!.exhausted,
    ).toBe(false);
  });
});
