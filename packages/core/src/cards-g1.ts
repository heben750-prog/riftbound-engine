/**
 * G1 — first 50-card production batch (cards-g1-a … cards-g1-e).
 *
 * Each group module exports an idempotent `registerG1X()` (guarded by
 * hasCardDefinition). This aggregator calls them in group order. It is wired
 * into the default registry from `cards-real.ts` as the LAST registration, so
 * no earlier batch's relative order moves.
 *
 * Group ownership (see each module header for per-card verdicts):
 *   A  Empower / Gear-target cluster     cards-g1-a.ts  (Baccai Witherclaw, Noxian Emissary)
 *   B  static grants / cost / Syndra     cards-g1-b.ts  (Jaull Fish, Plaza Guardian, Galio, Rumble, Syndra)
 *   C  Legend / Token                    cards-g1-c.ts  (Master Yi Wuju Bladesman base)
 *   D  Battlefield / play-to             cards-g1-d.ts  (Forbidding Waste, Bandle Tree, Marai Spire,
 *                                                         Sai Scout, Dauntless Vanguard, Deadbloom Predator)
 *   E  Spell / Equip-gear                cards-g1-e.ts  (Concentrate, Dragon Form)
 */
import { registerG1A } from "./cards-g1-a.js";
import { registerG1B } from "./cards-g1-b.js";
import { registerG1C } from "./cards-g1-c.js";
import { registerG1D } from "./cards-g1-d.js";
import { registerG1E } from "./cards-g1-e.js";

export function registerCardsG1(): void {
  registerG1A();
  registerG1B();
  registerG1C();
  registerG1D();
  registerG1E();
}
