/**
 * G1-B cards — Jaull Fish, Plaza Guardian, Galio Indefatigable (cost / combat
 * static clauses on existing Unit bodies).
 *
 * Registered GLOBALLY by `registerG1B()` (idempotent, hasCardDefinition guard).
 * Each clause is backed by a pure-read primitive in primitives-g1-b.ts:
 *
 *   Jaull Fish            Unit  Body 7 Energy + 2 Power, Might 6.
 *                         [Accelerate] (1 Energy + Body rune, 1 Energy additional
 *                         cost, `accelerate.ts` registry) and "I cost 2 less for
 *                         each of your Mighty units." → cost-modification.ts
 *                         costReductionFor → jaullFishMightyReduction.
 *
 *   Plaza Guardian        Unit  Mind 10 Energy, Might 8.
 *                         "I cost 1 less for each gear you control." and [Deflect]
 *                         (printed keyword, CardInfo.keywords). Cost reduction →
 *                         plazaGuardianGearReduction.
 *
 *   Galio Indefatigable   Champion Unit  Order 3 Energy + 1 Power, Might 6.
 *                         [Deflect] and [Tank] (printed keywords, CardInfo.keywords
 *                         + tank.ts registry) and "I don't deal combat damage." →
 *                         combat.ts::sumMight → dealsNoCombatDamage.
 *
 * Units carry no own effect: `resolve` is the no-op of every printed-keyword Unit
 * (Mystic Poro, Blazing Scorcher); the clauses above are the only live behaviour.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { accelerateCostOf, registerAccelerateCost } from "./accelerate.js";
import { registerTaggedKeywordGrant } from "./tagged-keyword-grant.js";
import { legendZoneCardsOf } from "./legend-zone.js";
import { cardTagsOf } from "./cost-modification.js";
import { isUnitInstance } from "./unit-type.js";
import {
  GALIO_INDEFATIGABLE_ENTITY_ID,
  JAULL_FISH_ENTITY_ID,
  PLAZA_GUARDIAN_ENTITY_ID,
  RUMBLE_MECHANIZED_MENACE_ENTITY_ID,
  SYNDRA_TRANSCENDENT_ENTITY_ID,
  rumbleMechShieldGrantCount,
} from "./primitives-g1-b.js";
import { identicalLegendFamily } from "./legend-printing-ids.js";

export const JaullFishG1B: CardDefinition = {
  entityId: JAULL_FISH_ENTITY_ID,
  name: "Jaull Fish",
  cardType: "Unit",
  cost: { energy: 7, powerAmount: 2, powerDomain: "Body" },
  targets: [],
  requires: ["accelerate", "power-payment", "cost-modification"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Jaull Fish — '[Accelerate] (You may pay [1][Body rune] as an additional " +
    "cost to have me enter ready.) I cost [2] less for each of your [Mighty] units.' — " +
    "356.4.c.1 (Energy-only reduction), 131.2.a (clamp at zero), 143.4 / 355.1.a (Accelerate), " +
    "mighty.ts (5+ effective Might).",
  resolve: () => {},
};

export const PlazaGuardianG1B: CardDefinition = {
  entityId: PLAZA_GUARDIAN_ENTITY_ID,
  name: "Plaza Guardian",
  cardType: "Unit",
  cost: { energy: 10, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["deflect", "cost-modification"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Plaza Guardian — 'I cost [1] less for each gear you control. [Deflect] " +
    "(Opponents must pay [rainbow] to choose me with a spell or ability.)' — 356.4.c.1 " +
    "(Energy-only), 131.2.a (clamp), 148.2 / 435.1.c (Gear you control), 809.1 (Deflect).",
  resolve: () => {},
};

export const GalioIndefatigableG1B: CardDefinition = {
  entityId: GALIO_INDEFATIGABLE_ENTITY_ID,
  name: "Galio Indefatigable",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: ["deflect", "tank"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Galio Indefatigable — '[Deflect] [Tank] (I must be assigned combat damage " +
    "first.) I don't deal combat damage.' — 809.1 (Deflect), 815.1 (Tank), 467.2.a/b (Might " +
    "summed into combat damage excludes this Unit), 424.1.c (still a damage recipient).",
  resolve: () => {},
};

export const RumbleMechanizedMenaceG1B: CardDefinition = {
  entityId: RUMBLE_MECHANIZED_MENACE_ENTITY_ID,
  name: "Rumble Mechanized Menace",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["shield", "continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Rumble Mechanized Menace — 'Your Mechs have [Shield]. (+1 Might while " +
    "they're defenders.)' — 174.2.b (Legend Zone source), 187.4 (Mech tag), 814.2 (Shield " +
    "granted to every matching Unit), 814.1.c (+1 Might while defending).",
  resolve: () => {},
};

export const SyndraTranscendentG1B: CardDefinition = {
  entityId: SYNDRA_TRANSCENDENT_ENTITY_ID,
  name: "Syndra Transcendent",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Chaos" },
  targets: [],
  requires: ["repeat", "showdown-timing"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Syndra Transcendent — 'While I'm in a showdown, your spells have [Repeat] " +
    ":rb_energy_2::rb_rune_chaos:.' — 820.1 / 820.1.b (Repeat cost of a spell), 341-348 " +
    "(showdown state read live), 131.2 (6 Energy, 1 Chaos Power).",
  resolve: () => {},
};

export const G1B_DEFINITIONS: readonly CardDefinition[] = Object.freeze([
  JaullFishG1B,
  PlazaGuardianG1B,
  GalioIndefatigableG1B,
  RumbleMechanizedMenaceG1B,
  SyndraTranscendentG1B,
]);

/** Idempotent global registration (definitions + Jaull Fish [Accelerate] cost). */
export function registerG1B(): void {
  for (const def of G1B_DEFINITIONS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
  if (accelerateCostOf(JAULL_FISH_ENTITY_ID) === undefined) {
    registerAccelerateCost(JAULL_FISH_ENTITY_ID, { energy: 1, powerDomain: "Body" });
  }
  registerTaggedKeywordGrant({
    sourceEntityId: RUMBLE_MECHANIZED_MENACE_ENTITY_ID,
    keywords: ["Shield"],
    appliesTo: rumbleMechShieldGrantCount,
  });
  for (const sourceEntityId of identicalLegendFamily(RUMBLE_MECHANIZED_MENACE_ENTITY_ID).slice(1)) {
    registerTaggedKeywordGrant({
      sourceEntityId, keywords: ["Shield"],
      appliesTo: (state, unit) => isUnitInstance(unit) && !unit.hidden && cardTagsOf(unit, state).includes("Mech")
        ? legendZoneCardsOf(state.players[unit.controllerId]).filter(source => !source.hidden && source.entityId === sourceEntityId).length : 0,
    });
  }
}
