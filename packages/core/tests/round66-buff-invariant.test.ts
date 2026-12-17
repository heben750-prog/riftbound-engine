/**
 * Round 66 · WP-B — `buff-resource` state-invariant tests.
 *
 * R65 left one open question: `triggers.ts::buffedFriendlyUnits` has a Base
 * branch that filters only `cardType === "Unit" && hasBuff(card)`, while its
 * Battlefield branch also requires `controllerId === playerId`. That is sound
 * ONLY IF every Unit in `state.players[p].base` is controlled by p.
 *
 * The engine's storage model says otherwise: Base arrays are OWNER-keyed
 * (056). `tokens.ts::insertToken` stores a Base token in
 * `state.players[ownerId].base` even when 182 gave control to the other
 * player, and `changeTokenControl` recalls a battlefield token into its
 * OWNER's Base while the new controller keeps `controllerId` (182/183/188;
 * real consumer: Possession, ogn-203-298). Control change is not leaving
 * play, so 705 does not remove the buff.
 *
 * 056 is also the only Base-array invariant `invariants.ts` enforces — it
 * requires owner match and explicitly allows controller != owner in Base.
 *
 * These tests use the real production primitives (`createUnitToken`,
 * `buffUnit`, `changeTokenControl`, `beginUpToBuffSpend`, `validateAction`,
 * `resumeEffectCount`) — never a test-authored throw.
 */
import { describe, expect, it } from "vitest";
import {
  ALBUS_FERROS_ENTITY_ID,
  applyAction,
  beginUpToBuffSpend,
  buffedFriendlyUnits,
  buffUnit,
  createExecutionConfiguration,
  createUnitToken,
  getLegalActions,
  hasBuff,
  mulberry32,
  resumeEffectCount,
  validateAction,
  validateInvariants,
  type CardInstance,
  type GameState,
  type PlayerId,
} from "../src/index.js";
// `changeTokenControl` is the ONE control-change primitive; the index does not
// re-export it (round32-c-token-control.test.ts imports it from here too).
import { changeTokenControl } from "../src/tokens.js";

const P0 = 0 as PlayerId;
const P1 = 1 as PlayerId;
const SPRITE_TOKEN = "Sprite 274 Buff::Unit";

function card(overrides: Partial<CardInstance> & { instanceId: string }): CardInstance {
  return {
    entityId: "R66 Fixture::Card",
    ownerId: P0,
    controllerId: P0,
    zone: "base",
    exhausted: false,
    damage: 0,
    modifiers: [],
    buffs: 0,
    hidden: false,
    empowered: false,
    stunned: false,
    cardType: "Unit",
    domains: ["Order"],
    energy: 1,
    might: 2,
    power: 0,
    keywords: [],
    ...overrides,
  } as CardInstance;
}

function legend(id: PlayerId): CardInstance {
  return card({
    instanceId: `legend-${id}`,
    entityId: `Legend::${id}`,
    ownerId: id,
    controllerId: id,
    zone: "legendZone",
    cardType: "Legend",
    energy: 0,
    might: 0,
  });
}

function rune(instanceId: string, ownerId: PlayerId): CardInstance {
  return card({
    instanceId,
    entityId: "Rune::Rune",
    ownerId,
    controllerId: ownerId,
    zone: "runeDeck",
    cardType: "Rune",
    might: 0,
    energy: 0,
  });
}

function player(id: PlayerId) {
  return {
    id,
    legendEntityId: `legend-${id}`,
    championEntityId: `champion-${id}`,
    points: 0,
    xp: 0,
    hand: [],
    mainDeck: [],
    runeDeck: [rune(`rune-${id}-1`, id), rune(`rune-${id}-2`, id)],
    trash: [],
    banishment: [],
    base: [] as CardInstance[],
    runeBoard: [] as CardInstance[],
    legendZone: legend(id),
    championZone: null,
    scoredBattlefieldIndices: [],
    mulliganDone: true,
    hasExtraChannel: false,
    actionsThisTurn: 0,
    cardsPlayedThisTurn: [],
    energyPool: 0,
    powerPool: {},
  };
}

function state(): GameState {
  return {
    players: [player(P0), player(P1)],
    battlefields: [
      {
        cardEntityId: "bf-0",
        index: 0,
        controllerId: null,
        units: [],
        contested: false,
        attackerId: null,
        defenderId: null,
      },
      {
        cardEntityId: "bf-1",
        index: 1,
        controllerId: null,
        units: [],
        contested: false,
        attackerId: null,
        defenderId: null,
      },
    ],
    phase: "main",
    turnPlayerId: P0,
    priorityHolderId: P0,
    focusHolderId: null,
    chain: [],
    chainResolutionRecords: [],
    ruleEvents: [],
    executionConfig: createExecutionConfiguration(),
    maxActions: 100,
    totalActions: 0,
    turnCount: 1,
    resolutionTraces: [],
    activeShowdown: null,
    turnState: "neutral",
    isGameOver: false,
    winnerId: null,
    playersReady: [true, true],
    actionsThisTurn: 0,
    seed: 66,
  } as unknown as GameState;
}

/**
 * Reach the control-divergent Base layout through production code, exactly as
 * Possession (ogn-203-298) does:
 *   1. a P1-owned token sits at battlefield 0 and is buffed there;
 *   2. the P0 player takes control; the recall is not a Move (429 / code's
 *      458.1), so the token stays buffed and is stored in its OWNER's Base.
 * Result: `players[P1].base` contains a Unit whose `controllerId` is P0.
 */
function possessedBuffedToken() {
  const s = state();
  const token = createUnitToken(s, {
    tokenEntityId: SPRITE_TOKEN,
    controllerId: P1,
    ownerId: P1,
    location: 0,
    ready: true,
  });
  expect(buffUnit(s, token.instanceId)).toBe(true);
  expect(changeTokenControl(s, token, P0, { reason: "Possession" })).toBe(true);
  return { s, token };
}

describe("R66 — buff ceiling vs Base ownership semantics (056 / 702.2.b.2)", () => {
  it("chooses two distinct controlled buffs across bases and channels only the available rune", () => {
    const { s: initial, token } = possessedBuffedToken();
    const keeper = card({ instanceId: "keeper" });
    const payer = card({ instanceId: "payer" });
    const enemy = card({ instanceId: "enemy", ownerId: P1, controllerId: P1 });
    initial.players[P0].base.push(keeper, payer);
    initial.players[P1].base.push(enemy);
    for (const unit of [keeper, payer, enemy]) expect(buffUnit(initial, unit.instanceId)).toBe(true);
    initial.players[P0].runeDeck = [rune("only-rune", P0)];
    beginUpToBuffSpend(initial, P0, ALBUS_FERROS_ENTITY_ID);
    const rng = mulberry32(66);
    const count = applyAction(initial, { type: "chooseEffectCount", player: P0, count: 2 }, rng);
    expect(count.error).toBeUndefined();
    const first = applyAction(count.state, { type: "chooseBuffUnit", player: P0, instanceId: token.instanceId }, rng);
    expect(first.error).toBeUndefined();
    expect(first.state.players[P0].runeBoard).toHaveLength(0);
    expect(buffedFriendlyUnits(first.state, P0)).toHaveLength(3);
    expect(getLegalActions(first.state, P0).filter(action => action.type === "chooseBuffUnit").map(action => action.instanceId)).toEqual([keeper.instanceId, payer.instanceId]);
    for (const instanceId of [enemy.instanceId, token.instanceId]) {
      const rejected = applyAction(first.state, { type: "chooseBuffUnit", player: P0, instanceId }, rng);
      expect(rejected.error).toMatch(/buff/);
      expect(rejected.state).toBe(first.state);
    }
    const final = applyAction(first.state, { type: "chooseBuffUnit", player: P0, instanceId: payer.instanceId }, rng);
    expect(final.error).toBeUndefined();
    expect(final.state.pendingEffectCount).toBeUndefined();
    expect(buffedFriendlyUnits(final.state, P0).map(unit => unit.instanceId)).toEqual([keeper.instanceId]);
    expect(buffedFriendlyUnits(final.state, P1).map(unit => unit.instanceId)).toEqual([enemy.instanceId]);
    expect(final.state.players[P0].runeDeck).toEqual([]);
    expect(final.state.players[P0].runeBoard).toEqual([expect.objectContaining({ instanceId: "only-rune", exhausted: true })]);
  });

  it("① an enemy-controlled buffed Unit in the opponent's Base is not counted", () => {
    const s = state();
    const enemy = card({ instanceId: "enemy-base", ownerId: P1, controllerId: P1 });
    s.players[P1].base.push(enemy);
    buffUnit(s, "enemy-base");

    // Enemy Base is never scanned for P0's ceiling.
    expect(buffedFriendlyUnits(s, P0)).toEqual([]);
    beginUpToBuffSpend(s, P0, ALBUS_FERROS_ENTITY_ID);
    expect(s.pendingEffectCount).toBeUndefined(); // max 0 → resolves without pausing

    // Sanity: it IS friendly to its actual controller.
    expect(buffedFriendlyUnits(s, P1).map((u) => u.instanceId)).toEqual(["enemy-base"]);
  });

  it("② a friendly Unit in the player's own Base counts", () => {
    const s = state();
    s.players[P0].base.push(card({ instanceId: "own-base" }));
    buffUnit(s, "own-base");

    expect(buffedFriendlyUnits(s, P0).map((u) => u.instanceId)).toEqual(["own-base"]);
    beginUpToBuffSpend(s, P0, ALBUS_FERROS_ENTITY_ID);
    expect(s.pendingEffectCount?.max).toBe(1);
    // The real validator accepts the legal answer.
    expect(
      validateAction(s, {
        type: "chooseEffectCount",
        player: P0,
        count: 1,
      } as Parameters<typeof validateAction>[1]),
    ).toEqual({ valid: true });
  });

  it("③ own-controlled Unit recalled into the OWNER's Base still counts for its controller (702.2.b.2) — RED", () => {
    const { s, token } = possessedBuffedToken();

    // The divergent layout is legal 056 storage, not a corrupt fixture.
    expect(token.ownerId).toBe(P1);
    expect(token.controllerId).toBe(P0);
    expect(s.players[P1].base).toContain(token);
    expect(s.players[P0].base).not.toContain(token);
    expect(hasBuff(token)).toBe(true);
    expect(validateInvariants(s)).toEqual([]);

    // 702.2.b.2 / friendly = controlled (462.8.d): this IS a friendly buffed
    // Unit for P0, so it MUST be part of P0's ceiling. The current Base branch
    // only scans `players[P0].base`, so it misses the token (false negative).
    // This assertion is expected to FAIL until the Base branch scans by
    // controller across every Base array.
    expect(buffedFriendlyUnits(s, P0).map((u) => u.instanceId)).toEqual([token.instanceId]);
  });

  it("④ FIXED in R66 — an enemy-controlled token in my Base does not inflate my ceiling (702.2.b.2)", () => {
    const { s, token } = possessedBuffedToken();

    // 702.2.b.2: P1 may not spend a buff on a Unit P0 controls, so P1's ceiling
    // is 0 and no pause is created. Before the R66 fix this reported max=1 and
    // let P1 spend P0's buff and channel a rune for itself.
    beginUpToBuffSpend(s, P1, ALBUS_FERROS_ENTITY_ID);
    expect(s.pendingEffectCount).toBeUndefined();
    expect(hasBuff(token)).toBe(true); // the buff is still P0's to spend

    // The owning player (P0) DOES see it: it is one of P0's own buffed Units.
    const forOwner = possessedBuffedToken();
    beginUpToBuffSpend(forOwner.s, P0, ALBUS_FERROS_ENTITY_ID);
    expect(forOwner.s.pendingEffectCount?.max).toBe(1);
  });
});
