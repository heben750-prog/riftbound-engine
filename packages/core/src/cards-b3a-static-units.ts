/**
 * B3a — static-keyword Unit batch (5 cards, one batch — no per-card engine
 * branches).
 *
 * Scope: five Units whose whole printed text is a PASSIVE keyword (or none):
 *
 *   - Mega Mech          (ogn-088-298) — vanilla (no rules text).
 *   - Sunlit Guardian    (ogn-054-298) — [Shield] [Tank].
 *   - Zephyr Sage        (ogs-005-024) — [Shield].
 *   - Mutated Mouser     (unl-036-219) — [Shield 2] [Tank].
 *   - Towering Combatant (unl-099-219) — [Shield 2] [Tank].
 *
 * No GameState field is added. Every effect is a READ from an existing
 * entityId-keyed primitive:
 *
 *   - [Shield]  → shield.ts::SHIELD_VALUES (registered here) + effects.ts::
 *     effectiveMight, which adds the Shield Value only while the Unit is a
 *     defender (814.1.c/814.1.d).
 *   - [Tank]    → tank.ts::TANK_UNIT_ENTITY_IDS. The three Tank entities in
 *     this batch are ALREADY present in that frozen registry (they were seeded
 *     for the string-only API), so this module does NOT (and cannot) re-add
 *     them — see the report. The keyword reader consults the same registry.
 *
 * These are Units, so they register in the GLOBAL playable-card registry
 * (`registerCard`) — unlike B1a/B1b Battlefields, which use the separate
 * `battlefieldRegistry`. `allCardDefinitions()` therefore GROWS by 5; the
 * census/coverage golden is deliberately left red (this batch does not touch
 * census/coverage files).
 */
import type { CardDefinition } from "./carddefs.js";
import { getCardDefinition, registerCard } from "./carddefs.js";
import { isShieldUnit, registerShieldValue } from "./shield.js";

export const MEGA_MECH_ENTITY_ID = "Mega Mech::Unit";
export const SUNLIT_GUARDIAN_ENTITY_ID = "Sunlit Guardian::Unit";
export const ZEPHYR_SAGE_ENTITY_ID = "Zephyr Sage::Unit";
export const MUTATED_MOUSER_ENTITY_ID = "Mutated Mouser::Unit";
export const TOWERING_COMBATANT_ENTITY_ID = "Towering Combatant::Unit";

/**
 * Mega Mech — ogn-088-298 (Origins #088, Common, Mind). Unit.
 * Printed: no rules text (vanilla). Data: 7 Energy, 0 Power, Might 8, Mind.
 */
export const MegaMech: CardDefinition = {
  entityId: MEGA_MECH_ENTITY_ID,
  name: "Mega Mech",
  cardType: "Unit",
  cost: { energy: 7, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: [],
  supportNotes: [],
  ruleBasis:
    "ogn-088-298; rules 131/356.1 — vanilla Unit, no rules text " +
    "(7 Energy / 0 Power / 8 Might / Mind).",
  resolve: () => {},
};

/**
 * Sunlit Guardian — ogn-054-298 (Origins #054, Common, Calm). Unit.
 * Printed: "[Shield] (+1 [M] while I'm a defender.) [Tank] (I must be assigned
 * combat damage first.)"
 * Data: 3 Energy, 0 Power, Might 3, Calm.
 */
export const SunlitGuardian: CardDefinition = {
  entityId: SUNLIT_GUARDIAN_ENTITY_ID,
  name: "Sunlit Guardian",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  // [Shield] is a passive keyword (not a `requires` tag, per cards-shield.ts);
  // [Tank] IS a requires tag (per cards-tank.ts).
  requires: ["tank"],
  supportNotes: [],
  ruleBasis:
    "ogn-054-298 (cards-20260909 / official-gallery-20261031); " +
    "[Shield] = 814.1/814.1.b.3 (omitted X is 1)/814.1.c/814.1.d; " +
    "[Tank] = 815.1/815.1.b/815.1.c; 131.2 (3 Energy), 148.2 (Unit).",
  resolve: () => {},
};

/**
 * Zephyr Sage — ogs-005-024 (Proving Grounds #005, Uncommon, Calm). Unit.
 * Printed: "[Shield] (+1 [M] while I'm a defender.)"
 * Data: 6 Energy, 1 Power, Might 6, Calm.
 */
export const ZephyrSage: CardDefinition = {
  entityId: ZEPHYR_SAGE_ENTITY_ID,
  name: "Zephyr Sage",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requires: [],
  supportNotes: [],
  ruleBasis:
    "ogs-005-024 (cards-20260909 / official-gallery-20261031); " +
    "[Shield] = 814.1/814.1.b.3 (omitted X is 1)/814.1.c/814.1.d; " +
    "131.2 (6 Energy), 131.3/163.2 (1 Calm Power), 148.2 (Unit).",
  resolve: () => {},
};

/**
 * Mutated Mouser — unl-036-219 (Unleashed #036, Common, Calm). Unit.
 * Printed: "[Shield 2] (+2 [M] while I'm a defender.) [Tank] (I must be
 * assigned combat damage first.)"
 * Data: 2 Energy, 0 Power, Might 1, Calm.
 */
export const MutatedMouser: CardDefinition = {
  entityId: MUTATED_MOUSER_ENTITY_ID,
  name: "Mutated Mouser",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["tank"],
  supportNotes: [],
  ruleBasis:
    "unl-036-219 (cards-20260909 / official-gallery-20261031); " +
    "[Shield 2] = 814.1/814.1.b.2 (X = 2)/814.1.c/814.1.d; " +
    "[Tank] = 815.1/815.1.b/815.1.c; 131.2 (2 Energy), 148.2 (Unit).",
  resolve: () => {},
};

/**
 * Towering Combatant — unl-099-219 (Unleashed #099, Common, Body). Unit.
 * Printed: "[Shield 2] (+2 [M] while I'm a defender.) [Tank] (I must be
 * assigned combat damage first.)"
 * Data: 4 Energy, 0 Power, Might 3, Body.
 */
export const ToweringCombatant: CardDefinition = {
  entityId: TOWERING_COMBATANT_ENTITY_ID,
  name: "Towering Combatant",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["tank"],
  supportNotes: [],
  ruleBasis:
    "unl-099-219 (cards-20260909 / official-gallery-20261031); " +
    "[Shield 2] = 814.1/814.1.b.2 (X = 2)/814.1.c/814.1.d; " +
    "[Tank] = 815.1/815.1.b/815.1.c; 131.2 (4 Energy), 148.2 (Unit).",
  resolve: () => {},
};

/**
 * Register the B3a static-keyword Units (idempotent; module side effect, like
 * every other cards-*.ts batch). The three [Tank] entities are NOT re-added to
 * `TANK_UNIT_ENTITY_IDS` — they are already present there (frozen registry),
 * so only the four printed [Shield] values are newly registered.
 */
export function registerB3aStaticUnits(): void {
  if (getCardDefinition(MEGA_MECH_ENTITY_ID) === undefined) {
    registerCard(MegaMech);
  }
  if (getCardDefinition(SUNLIT_GUARDIAN_ENTITY_ID) === undefined) {
    registerCard(SunlitGuardian);
  }
  if (getCardDefinition(ZEPHYR_SAGE_ENTITY_ID) === undefined) {
    registerCard(ZephyrSage);
  }
  if (getCardDefinition(MUTATED_MOUSER_ENTITY_ID) === undefined) {
    registerCard(MutatedMouser);
  }
  if (getCardDefinition(TOWERING_COMBATANT_ENTITY_ID) === undefined) {
    registerCard(ToweringCombatant);
  }

  // Printed [Shield] / [Shield 2] values (814.1.b.2 / 814.1.b.3).
  if (!isShieldUnit(SUNLIT_GUARDIAN_ENTITY_ID)) {
    registerShieldValue(SUNLIT_GUARDIAN_ENTITY_ID, 1);
  }
  if (!isShieldUnit(ZEPHYR_SAGE_ENTITY_ID)) {
    registerShieldValue(ZEPHYR_SAGE_ENTITY_ID, 1);
  }
  if (!isShieldUnit(MUTATED_MOUSER_ENTITY_ID)) {
    registerShieldValue(MUTATED_MOUSER_ENTITY_ID, 2);
  }
  if (!isShieldUnit(TOWERING_COMBATANT_ENTITY_ID)) {
    registerShieldValue(TOWERING_COMBATANT_ENTITY_ID, 2);
  }
}

registerB3aStaticUnits();
