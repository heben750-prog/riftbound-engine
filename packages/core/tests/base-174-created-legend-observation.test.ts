/**
 * base 174.2.b (cont.) — CREATED LEGENDS IN THE OBSERVATION AND DEFLECT READERS.
 *
 * The model commit (621229a) filed created legends in
 * `PlayerState.createdLegends` and 707efd0 taught `legendZoneCardsOf`,
 * `findLegend`, auras and target restrictions to see them. Two readers still
 * only looked at the Champion slot:
 *
 *  - `getObservation` exposed one `myLegend` / `opponentLegend` entityId, so an
 *    AI could not see a created legend at all (174.2.b / 107.4.d.1).
 *  - `deflectTaxForTargets` resolved targets through `findBoardCard` only, so a
 *    legend carrying [Deflect] was silently un-taxed (809.1.c: the tax applies
 *    to any Game Object an opponent chooses, and a Legend is a Permanent,
 *    174.6).
 *
 * WHAT THIS SUITE PINS
 *  - absent created legends ⇒ the old observation bytes and hash (no new keys);
 *  - created legends ⇒ Champion first, then creation order, `isChampion` right;
 *  - the AI sees the opponent's created legend;
 *  - a created legend's Deflect is taxed (printed, and summed with grants);
 *  - no Deflect ⇒ no tax;
 *  - removal drops it from observation AND from the tax;
 *  - a corrupt container / wrong-id double count fails LOUDLY;
 *  - same seed ⇒ same hashes and same observation bytes.
 *
 * NO CONSUMER: no printing in the pinned snapshot creates a legend (Neeko is
 * deliberately NOT registered), and no snapshot legend prints Deflect. Every
 * keyword below is placed on a test-only instance.
 */
import { describe, expect, it } from "vitest";
import {
  createGame,
  createLegend,
  removeLegend,
  getObservation,
  mulberry32,
  semanticStateHash,
  stateHash,
  deflectTaxForTargets,
  deflectValueWithAuras,
  registerDeflectIgnoringCard,
  validateInvariants,
  type CardInfo,
  type CardInstance,
  type CardLookup,
  type DeckDefinition,
  type GameConfig,
  type GameState,
  type PlayerId,
} from "../src/index.js";

const P0 = 0 as PlayerId;
const P1 = 1 as PlayerId;

/** A Legend entity that prints [Deflect] — test-only, never registered. */
const DEFLECT_LEGEND_ENTITY = "174.2.b Observe Legend Deflect::Legend";
/** A Legend entity with no Deflect at all — the negative control. */
const PLAIN_LEGEND_ENTITY = "174.2.b Observe Legend Plain::Legend";

/** 766: a spell whose own play cost ignores Deflect. Test-only registration. */
const DEFLECT_IGNORING_CASTER = "174.2.b Observe Ignore Spell::Spell";
registerDeflectIgnoringCard(DEFLECT_IGNORING_CASTER);

// ─── Fixtures ─────────────────────────────────────────────────────────────

function makeDeck(p: PlayerId): DeckDefinition {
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

function makeLookup(): CardLookup {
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
      entries.set(`rune-${p}-${i}`, {
        entityId: `rune-${p}-${i}`, type: "Rune", domains: ["Calm"],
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
  entries.set(DEFLECT_LEGEND_ENTITY, {
    entityId: DEFLECT_LEGEND_ENTITY, type: "Legend", domains: ["Chaos"],
    energy: null, might: null, power: null,
  });
  entries.set(PLAIN_LEGEND_ENTITY, {
    entityId: PLAIN_LEGEND_ENTITY, type: "Legend", domains: ["Chaos"],
    energy: null, might: null, power: null,
  });
  return { lookup: (id: string) => entries.get(id) };
}

function makeConfig(seed = 1742): GameConfig {
  return {
    deck1: makeDeck(0),
    deck2: makeDeck(1),
    seed, mode: "duel", maxActions: 10000,
    cardLookup: makeLookup(),
  };
}

function freshGame(seed = 1742): GameState {
  return createGame(makeConfig(seed), mulberry32(seed));
}

/** A ready non-Champion Legend as an effect would build it. */
function makeLegendInstance(
  instanceId: string,
  playerId: PlayerId,
  entityId: string = PLAIN_LEGEND_ENTITY,
  overrides: Partial<CardInstance> = {},
): CardInstance {
  return {
    instanceId,
    entityId,
    ownerId: playerId,
    controllerId: playerId,
    zone: "legendZone",
    exhausted: false,
    damage: 0,
    modifiers: [],
    buffs: 0,
    hidden: false,
    empowered: false,
    stunned: false,
    cardType: "Legend",
    domains: ["Chaos"],
    energy: null,
    might: null,
    power: null,
    keywords: [],
    ...overrides,
  };
}

/** The Champion Legend of `playerId`, rebuilt with the given keywords. */
function championWithKeywords(
  state: GameState,
  playerId: PlayerId,
  keywords: string[],
): CardInstance {
  const champion = { ...state.players[playerId].legendZone, keywords };
  state.players[playerId].legendZone = champion;
  return champion;
}

// ─── 1. No created legend ⇒ the old observation bytes ─────────────────────

describe("174.2.b — no created legend keeps the pre-174.2.b observation", () => {
  it("old single-value fields are unchanged and no new keys appear", () => {
    const state = freshGame();
    const obs = getObservation(state, P0);
    expect(obs.myLegend).toBe(state.players[P0].legendZone.entityId);
    expect(obs.opponentLegend).toBe(state.players[P1].legendZone.entityId);
    expect("myLegends" in obs).toBe(false);
    expect("opponentLegends" in obs).toBe(false);
    // Byte-identical to the same read a second time (no materialisation drift).
    expect(JSON.stringify(getObservation(state, P0))).toBe(JSON.stringify(obs));
    expect(JSON.stringify(obs)).not.toContain("myLegends");
  });

  it("same seed ⇒ same state hash and same observation bytes", () => {
    const a = freshGame(1742);
    const b = freshGame(1742);
    expect(stateHash(a)).toBe(stateHash(b));
    expect(semanticStateHash(a)).toBe(semanticStateHash(b));
    expect(JSON.stringify(getObservation(a, P0))).toBe(
      JSON.stringify(getObservation(b, P0)),
    );
  });
});

// ─── 2. Champion first, creation order ────────────────────────────────────

describe("107.4.d — the Legend Zone is Champion-first in observation", () => {
  it("lists the Champion Legend first, then created legends in creation order", () => {
    const state = freshGame();
    const champion = state.players[P0].legendZone;
    createLegend(state, P0, makeLegendInstance("obs-1", P0));
    createLegend(state, P0, makeLegendInstance("obs-2", P0));

    const obs = getObservation(state, P0);
    expect(obs.myLegends).toHaveLength(3);
    expect(obs.myLegends!.map((l) => l.instanceId)).toEqual([
      champion.instanceId,
      "obs-1",
      "obs-2",
    ]);
    // 107.4.d: exactly the Champion entry is flagged.
    expect(obs.myLegends!.map((l) => l.isChampion)).toEqual([true, false, false]);
    expect(obs.myLegends![0]!.controllerId).toBe(P0);
    expect(obs.myLegends![0]!.entityId).toBe(champion.entityId);
    // The legacy single-value field is untouched by 174.2.b.
    expect(obs.myLegend).toBe(champion.entityId);
  });

  it("creation order survives an unrelated observation of the other player", () => {
    const state = freshGame();
    createLegend(state, P0, makeLegendInstance("order-a", P0));
    createLegend(state, P0, makeLegendInstance("order-b", P0));
    void getObservation(state, P1);
    expect(getObservation(state, P0).myLegends!.map((l) => l.instanceId).slice(1))
      .toEqual(["order-a", "order-b"]);
  });
});

// ─── 3. The AI sees the opponent's created legend ─────────────────────────

describe("174.2.b — an observing player sees the opponent's created legend", () => {
  it("surfaces it in opponentLegends and NOT in myLegends", () => {
    const state = freshGame();
    const champion = state.players[P1].legendZone;
    createLegend(state, P1, makeLegendInstance("opp-created", P1));

    const asP0 = getObservation(state, P0);
    expect(asP0.opponentLegends!.map((l) => l.instanceId)).toEqual([
      champion.instanceId,
      "opp-created",
    ]);
    expect(asP0.opponentLegends!.map((l) => l.isChampion)).toEqual([true, false]);
    // P0 has none of its own, so the own-side key stays absent.
    expect("myLegends" in asP0).toBe(false);
    // ...and symmetrically for P1.
    const asP1 = getObservation(state, P1);
    expect(asP1.myLegends!.map((l) => l.instanceId)).toContain("opp-created");
    expect("opponentLegends" in asP1).toBe(false);
    // The Legend Zone is public, so the entity id is visible to the opponent.
    expect(asP0.opponentLegends![1]!.entityId).toBe(PLAIN_LEGEND_ENTITY);
  });
});

// ─── 4. Deflect on a created legend is taxed ──────────────────────────────

describe("809.1.c — a created legend's Deflect is a Mandatory Additional Cost", () => {
  it("taxes an opponent choosing it, and only then", () => {
    const state = freshGame();
    const legend = makeLegendInstance("deflect-created", P0, DEFLECT_LEGEND_ENTITY, {
      keywords: ["Deflect", "Deflect 2"],
    });
    createLegend(state, P0, legend);

    // 809.1.b.3 (omitted X = 1) + 809.2 (multiple instances sum) = 3.
    expect(deflectTaxForTargets(state, P1, ["deflect-created"])).toBe(3);
    // The controller's own choice never triggers Deflect.
    expect(deflectTaxForTargets(state, P0, ["deflect-created"])).toBe(0);
    // A caster that ignores Deflect pays nothing (766).
    expect(deflectTaxForTargets(state, P1, ["deflect-created"], DEFLECT_IGNORING_CASTER)).toBe(0);
    // Each separate choice is taxed again (809.1.c, "for each time").
    expect(
      deflectTaxForTargets(state, P1, ["deflect-created", "deflect-created"]),
    ).toBe(6);
  });

  it("counts the Champion Legend's Deflect too (same reader, one tax each)", () => {
    const state = freshGame();
    championWithKeywords(state, P0, ["Deflect 2"]);
    createLegend(state, P0, makeLegendInstance("second", P0, DEFLECT_LEGEND_ENTITY, {
      keywords: ["Deflect"],
    }));
    const championId = state.players[P0].legendZone.instanceId;
    expect(deflectTaxForTargets(state, P1, [championId])).toBe(2);
    expect(deflectTaxForTargets(state, P1, [championId, "second"])).toBe(3);
  });

  it("a legend with no Deflect adds no tax", () => {
    const state = freshGame();
    createLegend(state, P0, makeLegendInstance("plain-created", P0));
    expect(deflectTaxForTargets(state, P1, ["plain-created"])).toBe(0);
    // Board tax is unchanged: the champion has no Deflect either.
    expect(deflectTaxForTargets(state, P1, [state.players[P0].legendZone.instanceId])).toBe(0);
    // Unknown ids stay free (no throw, no invented cost).
    expect(deflectTaxForTargets(state, P1, ["nobody"])).toBe(0);
  });

  it("does not route legends through the board reader", () => {
    // A legend is not a board card, so deflectValueWithAuras must not be the
    // path that taxes it — and the board reader still sees no legend.
    const state = freshGame();
    createLegend(state, P0, makeLegendInstance("board-vs-legend", P0, DEFLECT_LEGEND_ENTITY, {
      keywords: ["Deflect"],
    }));
    expect(deflectValueWithAuras(state, state.players[P0].legendZone)).toBe(0);
    expect(deflectTaxForTargets(state, P1, ["board-vs-legend"])).toBe(1);
  });
});

// ─── 5. Removal removes it from both readers ──────────────────────────────

describe("107.4.d.2 — removal drops the legend from observation and tax", () => {
  it("the key disappears and the tax returns to zero", () => {
    const state = freshGame();
    createLegend(state, P0, makeLegendInstance("gone", P0, DEFLECT_LEGEND_ENTITY, {
      keywords: ["Deflect 3"],
    }));
    createLegend(state, P0, makeLegendInstance("stays", P0));
    expect(getObservation(state, P0).myLegends).toHaveLength(3);
    expect(deflectTaxForTargets(state, P1, ["gone"])).toBe(3);

    removeLegend(state, "gone", "banishment");

    expect(deflectTaxForTargets(state, P1, ["gone"])).toBe(0);
    const after = getObservation(state, P0);
    expect(after.myLegends!.map((l) => l.instanceId)).not.toContain("gone");
    expect(after.myLegends!.map((l) => l.instanceId)).toContain("stays");

    removeLegend(state, "stays", "banishment");
    // Last created legend gone ⇒ the field is de-materialised again.
    expect("myLegends" in getObservation(state, P0)).toBe(false);
    expect("createdLegends" in state.players[P0]).toBe(false);
    expect(validateInvariants(state)).toEqual([]);
  });
});

// ─── 6. Explicit failure ─────────────────────────────────────────────────

describe("174.2.b — corrupt containers fail loudly in both readers", () => {
  it("observation refuses a created legend filed in the wrong zone (107.4.d.2)", () => {
    const state = freshGame();
    createLegend(state, P0, makeLegendInstance("bad-zone", P0));
    state.players[P0].createdLegends![0]!.zone = "hand";
    expect(() => getObservation(state, P0)).toThrow(/107\.4\.d\.2/);
    // The opponent's read fails too — a corrupt container is not hidden.
    expect(() => getObservation(state, P1)).toThrow(/107\.4\.d\.2/);
  });

  it("the tax reader refuses the same corrupt container instead of under-taxing", () => {
    const state = freshGame();
    createLegend(state, P0, makeLegendInstance("bad-zone-2", P0, DEFLECT_LEGEND_ENTITY, {
      keywords: ["Deflect"],
    }));
    state.players[P0].createdLegends![0]!.zone = "battlefield";
    expect(() => deflectTaxForTargets(state, P1, ["bad-zone-2"])).toThrow(/107\.4\.d\.2/);
  });

  it("refuses a non-Legend smuggled into createdLegends (174.2.b)", () => {
    const state = freshGame();
    state.players[P0].createdLegends = [
      makeLegendInstance("unit-in-legend", P0, PLAIN_LEGEND_ENTITY, { cardType: "Unit" }),
    ];
    expect(() => getObservation(state, P0)).toThrow(/174\.2\.b/);
    expect(() => deflectTaxForTargets(state, P1, ["unit-in-legend"])).toThrow(/174\.2\.b/);
  });

  it("refuses one instance as both Champion and created legend (zone-uniqueness)", () => {
    const state = freshGame();
    state.players[P0].createdLegends = [{ ...state.players[P0].legendZone }];
    expect(() => getObservation(state, P0)).toThrow(/twice/);
    expect(() => deflectTaxForTargets(state, P1, [state.players[P0].legendZone.instanceId]))
      .toThrow(/twice/);
    expect(validateInvariants(state).some((v) => v.rule === "zone-uniqueness")).toBe(true);
  });
});

// ─── 7. Determinism ──────────────────────────────────────────────────────

describe("174.2.b — the new readers do not perturb determinism", () => {
  function scenario(seed: number): { hash: string; obs: string } {
    const state = freshGame(seed);
    createLegend(state, P0, makeLegendInstance("det-1", P0, DEFLECT_LEGEND_ENTITY, {
      keywords: ["Deflect 2"],
    }));
    createLegend(state, P0, makeLegendInstance("det-2", P0));
    createLegend(state, P1, makeLegendInstance("det-opp", P1));
    // Exercise every new read surface: a reader that consumed RNG or mutated
    // order would change the hash or the observation bytes.
    void getObservation(state, P0).myLegends;
    void getObservation(state, P1).opponentLegends;
    void deflectTaxForTargets(state, P1, ["det-1"]);
    removeLegend(state, "det-2", "banishment");
    return {
      hash: semanticStateHash(state),
      obs: JSON.stringify(getObservation(state, P0)),
    };
  }

  it("same seed ⇒ same semantic hash and same observation bytes", () => {
    const a = scenario(1742);
    const b = scenario(1742);
    expect(a.hash).toBe(b.hash);
    expect(a.obs).toBe(b.obs);
    expect(a.hash).toMatch(/^[0-9a-f]+$/);
    // The tax is a pure read: running it again changes nothing.
    expect(scenario(1742).hash).toBe(a.hash);
  });
});
