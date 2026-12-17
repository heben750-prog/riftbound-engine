/**
 * Foundation P0 — registryView(scope) + canonical entityId gate.
 * Layer note: canonical-1110 = printing layer (ID validation only); 947 = rules-entity
 * layer (coverage denominator). Never mixed here.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/cards-real.js";
import { registerCardIfNeeded } from "../src/carddefs.js";
import { EFFECTIVE_SPLIT_IDS } from "../src/effective-split-ids.generated.js";
import { IDENTICAL_LEGEND_PRINTINGS, identicalLegendPrintingBase } from "../src/legend-printing-ids.js";
import {
  CANONICAL_ENTITY_IDS,
  LEGACY_ENTITY_IDS,
  SYNTHETIC_ID_ENV,
  allCardDefinitions,
  getCardDefinition,
  registerBattlefieldCard,
  registerCard,
  registerRadCard,
  registerRadCardDefinitions,
  registerRuneCard,
  registryView,
  type CardDefinition,
  type RegistryScope,
} from "../src/index.js";

const SCOPES: RegistryScope[] = ["global", "battlefield", "rune", "rad"];

function mk(entityId: string, cardType: CardDefinition["cardType"] = "Spell"): CardDefinition {
  const base = allCardDefinitions().find((d) => d.cardType === "Spell")!;
  return { ...base, entityId, name: entityId, cardType };
}
// Canonical ids that no existing definition registers (found at runtime, not hard-coded).
function freeCanonical(n: number): string[] {
  const used = new Set(
    [...SCOPES.flatMap((s) => registryView(s).map((d) => d.entityId))],
  );
  const out: string[] = [];
  for (const id of CANONICAL_ENTITY_IDS) if (!used.has(id) && out.length < n) out.push(id);
  return out;
}

describe("canonical entityId gate", () => {
  // This block asserts the STRICT behaviour, so it must run with the
  // project-wide test escape (vitest.setup.ts) switched off.
  let saved: string | undefined;
  beforeAll(() => {
    saved = process.env[SYNTHETIC_ID_ENV];
    delete process.env[SYNTHETIC_ID_ENV];
  });
  afterAll(() => {
    if (saved === undefined) delete process.env[SYNTHETIC_ID_ENV];
    else process.env[SYNTHETIC_ID_ENV] = saved;
  });

  it("canonical set has 1103 ids after four CR 132.4 splits", () => expect(CANONICAL_ENTITY_IDS.size).toBe(1103));

  it("rejects a non-canonical id with UnsupportedCard naming the id", () => {
    const id = "Definitely Not A Card::Spell";
    expect(() => registerCard(mk(id))).toThrow(/UnsupportedCard \[Definitely Not A Card::Spell\]/);
    expect(() => registerRadCard(mk(id))).toThrow(/UnsupportedCard/);
    expect(() => registerBattlefieldCard(mk(id, "Battlefield"))).toThrow(/UnsupportedCard/);
    expect(() => registerRuneCard(mk(id, "Other"))).toThrow(/UnsupportedCard/);
    expect(getCardDefinition(id)).toBeUndefined();
  });

  it("accepts a canonical id (rune scope)", () => {
    const [id] = freeCanonical(1);
    registerRuneCard(mk(id!, "Other"));
    expect(registryView("rune").map((d) => d.entityId)).toContain(id);
  });

  it("whitelist is the 14 documented legacy ids (5 punctuation + 9 W2g folded-duplicate), none canonical", () => {
    // P1-B2: the Emperor's Dais punctuation-fold entry was removed (9 -> 8 punctuation/pending).
    // BLOCKER-3: the An Offer You Can't Refuse punctuation-fold entry was removed (8 -> 7); its legacy
    // spelling is now a read-side definition alias (LEGACY_DEFINITION_ALIASES), not a registration key. W2g: 9 folded-duplicate Legend losers.
    expect(LEGACY_ENTITY_IDS.size).toBe(14);
    for (const id of LEGACY_ENTITY_IDS) expect(CANONICAL_ENTITY_IDS.has(id)).toBe(false);
  });

  it("every registered definition (all scopes) is canonical or whitelisted", () => {
    registerRadCardDefinitions();
    for (const s of SCOPES) {
      const whitelisted = new Set(LEGACY_ENTITY_IDS);
      // F2-01's generated effective identities are admitted separately from canonical-1110.
      if (s === "rad") for (const id of EFFECTIVE_SPLIT_IDS) whitelisted.add(id);
      if (s === "global") {
        whitelisted.add("Azir Emperor of the Sands Overnumbered::Legend");
        whitelisted.add("LeBlanc Deceiver Signature::Legend");
        whitelisted.add("Reksai Void Burrower Metal::Legend");
        for (const label of ["Metal", "Overnumbered", "Signature"]) whitelisted.add(`Sett The Boss ${label}::Legend`);
      }
      if (s === "battlefield") whitelisted.add("Brush::Battlefield");
      for (const d of registryView(s)) {
        expect(CANONICAL_ENTITY_IDS.has(d.entityId) || whitelisted.has(d.entityId), d.entityId).toBe(true);
      }
    }
  });
});

describe("registryView", () => {
  it("reviewed identical Legend printings share base definitions without adding registry rows", () => {
    const definitions = registryView("global");
    expect(Object.keys(IDENTICAL_LEGEND_PRINTINGS)).toHaveLength(91);
    for (const entityId of Object.keys(IDENTICAL_LEGEND_PRINTINGS)) {
      const base = getCardDefinition(identicalLegendPrintingBase(entityId)!);
      expect(base, entityId).toBeDefined();
      expect(getCardDefinition(entityId), entityId).toBe(base);
      expect(definitions.some(definition => definition.entityId === entityId)).toBe(false);
    }
  });

  it("each scope is frozen and sorted by entityId", () => {
    registerRadCardDefinitions();
    for (const s of SCOPES) {
      const v = registryView(s);
      expect(Object.isFrozen(v)).toBe(true);
      const ids = v.map((d) => d.entityId);
      expect(ids).toEqual([...ids].sort());
    }
    expect(registryView("global").length).toBeGreaterThan(0);
  });

  it("allCardDefinitions() equals the global scope (same set)", () => {
    const a = allCardDefinitions().map((d) => d.entityId).sort();
    expect(a).toEqual(registryView("global").map((d) => d.entityId));
  });

  it("same id cannot be registered twice or in two scopes", () => {
    const [id] = freeCanonical(1);
    registerRuneCard(mk(id!, "Other"));
    expect(() => registerRuneCard(mk(id!, "Other"))).toThrow(/already registered/);
    expect(() => registerCard(mk(id!))).toThrow(/already registered/);
    expect(() => registerCardIfNeeded("global", mk(id!))).toThrow(/already registered/);
    expect(() => registerBattlefieldCard(mk(id!, "Battlefield"))).toThrow(/already registered/);
    expect(registryView("global").some((d) => d.entityId === id)).toBe(false);
  });

  it("an unrelated registration does not mutate an earlier view", () => {
    const before = registryView("battlefield");
    const n = before.length;
    const [id] = freeCanonical(1);
    registerRuneCard(mk(id!, "Other"));
    expect(before.length).toBe(n);
    expect(registryView("battlefield").length).toBe(n);
  });

  it("unknown scope throws", () => {
    expect(() => registryView("nope" as RegistryScope)).toThrow(/unknown scope/);
  });
});
