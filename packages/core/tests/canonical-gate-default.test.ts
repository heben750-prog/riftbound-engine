/**
 * Foundation — canonical entityId gate: production default is STRICT.
 *
 * The project-wide vitest setup (vitest.setup.ts) sets
 * RIFTBOUND_ALLOW_SYNTHETIC_IDS=1 so fixture-only tests can synthesise ids. These
 * tests remove it and prove the gate rejects non-canonical ids without the escape,
 * i.e. what a production process (which never sets the variable) actually gets.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/cards-real.js";
import {
  SYNTHETIC_ID_ENV,
  allCardDefinitions,
  allowsSyntheticEntityIds,
  getCardDefinition,
  registerBattlefieldCard,
  registerCard,
  registerRadCard,
  registerRuneCard,
  type CardDefinition,
} from "../src/index.js";

function mk(entityId: string, cardType: CardDefinition["cardType"] = "Spell"): CardDefinition {
  const base = allCardDefinitions().find((d) => d.cardType === "Spell")!;
  return { ...base, entityId, name: entityId, cardType };
}

describe("canonical gate without the test escape (production default)", () => {
  let saved: string | undefined;
  beforeAll(() => {
    saved = process.env[SYNTHETIC_ID_ENV];
    delete process.env[SYNTHETIC_ID_ENV];
  });
  afterAll(() => {
    if (saved === undefined) delete process.env[SYNTHETIC_ID_ENV];
    else process.env[SYNTHETIC_ID_ENV] = saved;
  });

  it("escape is off when the variable is absent", () => {
    expect(allowsSyntheticEntityIds()).toBe(false);
  });

  it("rejects a synthetic id in every scope", () => {
    const id = "Production Strictness Probe::Spell";
    expect(() => registerCard(mk(id))).toThrow(/UnsupportedCard \[Production Strictness Probe::Spell\]/);
    expect(() => registerRadCard(mk(id))).toThrow(/UnsupportedCard/);
    expect(() => registerBattlefieldCard(mk(id, "Battlefield"))).toThrow(/UnsupportedCard/);
    expect(() => registerRuneCard(mk(id, "Other"))).toThrow(/UnsupportedCard/);
    expect(getCardDefinition(id)).toBeUndefined();
  });

  it("other env values do not enable the escape", () => {
    for (const v of ["0", "true", "", "yes"]) {
      process.env[SYNTHETIC_ID_ENV] = v;
      expect(allowsSyntheticEntityIds(), `value ${JSON.stringify(v)}`).toBe(false);
    }
    delete process.env[SYNTHETIC_ID_ENV];
  });
});
