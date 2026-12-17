/**
 * Round 7 Stream A — registerCard cost validation (data boundary).
 *
 * Before the guard, `registerCard` accepted any value in CostSpec.energy /
 * powerAmount. Call sites gate on `powerAmount > 0` / `energy > available`,
 * so NaN, undefined, and negative values were silently treated as "no cost"
 * and the card could be played for free (rules 131.2.a / 131.3 / 356.1).
 *
 * Assertions: explicit failure (bare Error, `registerCard: invalid ...`),
 * no partial registration, legal values (incl. 0) untouched.
 */
import { describe, expect, it } from "vitest";
import {
  registerCard,
  hasCardDefinition,
  getCardDefinition,
  allCardDefinitions,
} from "../src/index.js";
import type { CardDefinition, CostSpec } from "../src/carddefs.js";

let seq = 0;
function def(over: Partial<CardDefinition> & { cost: CostSpec }): CardDefinition {
  return {
    entityId: `R7CostGuard-${seq++}::Spell`,
    name: "R7 cost guard fixture",
    cardType: "Spell",
    timing: ["default"],
    targets: [],
    resolve: () => {},
    requires: [],
    ruleBasis: "test fixture: registerCard cost validation (131.2.a / 131.3)",
    ...over,
  };
}
const ok = (energy = 1, powerAmount = 1): CostSpec => ({ energy, powerAmount, powerDomain: "Calm" });
const bad = (v: unknown) => v as number;

const ILLEGAL: Array<[string, unknown]> = [
  ["NaN", NaN],
  ["+Infinity", Infinity],
  ["-Infinity", -Infinity],
  ["negative", -1],
  ["string", "1"],
  ["undefined", undefined],
  ["null", null],
  ["non-integer 0.5", 0.5],
];

describe("registerCard — illegal cost values fail loudly", () => {
  for (const field of ["energy", "powerAmount"] as const) {
    for (const [name, value] of ILLEGAL) {
      it(`rejects cost.${field} = ${name}`, () => {
        const d = def({ cost: { ...ok(), [field]: bad(value) } });
        const before = allCardDefinitions().length;
        let err: unknown;
        try { registerCard(d); } catch (e) { err = e; }
        expect(err).toBeInstanceOf(Error);
        expect((err as Error).constructor).toBe(Error); // bare Error, not UnsupportedRule
        expect((err as Error).message).toContain(`registerCard: invalid cost.${field}`);
        expect((err as Error).message).toContain(d.entityId);
        // No partial registration / state pollution.
        expect(hasCardDefinition(d.entityId)).toBe(false);
        expect(getCardDefinition(d.entityId)).toBeUndefined();
        expect(allCardDefinitions().length).toBe(before);
        // The id is still free: a legal definition can register under it.
        registerCard({ ...d, cost: ok() });
        expect(getCardDefinition(d.entityId)!.cost).toEqual(ok());
      });
    }
  }

  it("rejects a non-object cost", () => {
    const d = def({ cost: undefined as unknown as CostSpec });
    expect(() => registerCard(d)).toThrow(/registerCard: invalid cost for /);
    expect(hasCardDefinition(d.entityId)).toBe(false);
  });

  it("covers repeatCost and gear.equipCost (same CostSpec boundary)", () => {
    const r = def({ cost: ok(), repeatCost: { ...ok(), powerAmount: NaN } });
    expect(() => registerCard(r)).toThrow(/registerCard: invalid repeatCost\.powerAmount/);
    expect(hasCardDefinition(r.entityId)).toBe(false);

    const g = def({
      entityId: `R7CostGuard-gear-${seq++}::Gear`,
      cardType: "Gear",
      cost: ok(),
      gear: { mightBonus: 0, equipCost: { ...ok(), energy: -1 } },
    });
    expect(() => registerCard(g)).toThrow(/registerCard: invalid gear\.equipCost\.energy/);
    expect(hasCardDefinition(g.entityId)).toBe(false);
  });

  it("legal cost + legal repeatCost still registers (guard does not over-reject)", () => {
    const d = def({ cost: ok(2, 1), repeatCost: ok(1, 0) });
    expect(() => registerCard(d)).not.toThrow();
    expect(getCardDefinition(d.entityId)).toBe(d); // same object, untouched
  });
});

describe("registerCard — legal costs are accepted unchanged", () => {
  it.each([
    ["zero / zero", 0, 0],
    ["zero energy, positive power", 0, 2],
    ["positive energy, zero power", 8, 0],
    ["positive / positive", 3, 2],
  ])("accepts %s", (_n, energy, powerAmount) => {
    const d = def({ cost: ok(energy, powerAmount) });
    registerCard(d);
    expect(getCardDefinition(d.entityId)).toBe(d);
    expect(d.cost).toEqual({ energy, powerAmount, powerDomain: "Calm" });
  });

  it("still rejects duplicate entityIds with the original message", () => {
    const d = def({ cost: ok() });
    registerCard(d);
    expect(() => registerCard(d)).toThrow(`CardDefinition already registered: ${d.entityId}`);
  });
});
