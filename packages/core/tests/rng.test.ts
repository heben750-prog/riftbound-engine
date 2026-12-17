import { describe, expect, it } from "vitest";
import { canonicalHash, mulberry32, stableStringify } from "../src/index.js";

describe("deterministic RNG (mulberry32)", () => {
  it("produces an identical sequence for an identical seed", () => {
    const a = mulberry32(12345);
    const b = mulberry32(12345);
    const seqA = Array.from({ length: 100 }, () => a.next());
    const seqB = Array.from({ length: 100 }, () => b.next());
    expect(seqA).toEqual(seqB);
  });

  it("produces different sequences for different seeds", () => {
    const a = mulberry32(1).next();
    const b = mulberry32(2).next();
    expect(a).not.toEqual(b);
  });

  it("nextInt stays within bounds", () => {
    const rng = mulberry32(7);
    for (let i = 0; i < 1000; i++) {
      const v = rng.nextInt(3, 9);
      expect(v).toBeGreaterThanOrEqual(3);
      expect(v).toBeLessThanOrEqual(9);
      expect(Number.isInteger(v)).toBe(true);
    }
  });

  it("shuffle is a permutation and does not mutate the input", () => {
    const rng = mulberry32(99);
    const original = [1, 2, 3, 4, 5, 6, 7, 8];
    const snapshot = original.slice();
    const shuffled = rng.shuffle(original);
    expect([...shuffled].sort((x, y) => x - y)).toEqual(snapshot);
    expect(original).toEqual(snapshot); // input untouched
  });

  it("same seed → same shuffle (replay determinism foundation)", () => {
    const deck = Array.from({ length: 40 }, (_, i) => `card-${i}`);
    const s1 = mulberry32(20260909).shuffle(deck);
    const s2 = mulberry32(20260909).shuffle(deck);
    expect(s1).toEqual(s2);
  });

  it("pick throws on empty input", () => {
    const rng = mulberry32(1);
    expect(() => rng.pick([])).toThrow();
  });
});

describe("canonicalHash", () => {
  it("is independent of object key order", async () => {
    const h1 = await canonicalHash({ a: 1, b: [1, 2], c: { x: true, y: "z" } });
    const h2 = await canonicalHash({ c: { y: "z", x: true }, b: [1, 2], a: 1 });
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
  });

  it("changes when content changes", async () => {
    const h1 = await canonicalHash({ turn: 1 });
    const h2 = await canonicalHash({ turn: 2 });
    expect(h1).not.toBe(h2);
  });

  it("stableStringify sorts nested keys", () => {
    expect(stableStringify({ b: 2, a: { d: 4, c: 3 } })).toBe(
      stableStringify({ a: { c: 3, d: 4 }, b: 2 }),
    );
  });
});
