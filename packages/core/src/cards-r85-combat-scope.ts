/**
 *
 *
 * Two real cards print a SELF-only static Might bonus whose condition is the
 * Unit's live combat posture:
 *
 *  - Wielder of Water (ogn-055-298)
 *      "While I'm attacking or defending alone, I have +2 [M]."
 *      → { kind: "selfWhileCombat", condition: "attackingAlone" }
 *      → { kind: "selfWhileCombat", condition: "defendingAlone" }
 *    The printed "or" is two independently-evaluating clauses; registering
 *    them as two auras means at most one is ever true (a Unit cannot hold both
 *    the Attacker and the Defender designation in the same Combat), so the
 *    total is +2, never +4.
 *  - Crimson Pigeons (unl-154-219)
 *      "I have +2 [M] while I'm attacking with another unit."
 *      → { kind: "selfWhileCombat", condition: "attackingWithAnother" }
 *
 * Batch boundary (unchanged): a clause with NO "this turn" wording is a
 * PERMANENT modifier. Nothing is stored on `CardInstance.modifiers`; the bonus
 * is derived from the current Board on every `effects.ts::effectiveMight` read
 * (143.2.c, 812.1/812.2). When the Combat ends — `contested` false, or the
 * designations cleared — the bonus disappears with no cleanup step (652.2.c).
 *
 * Registration entry: `registerR85CombatScope()`. This module deliberately does
 * NOT register on import; `index.ts` calls the entry once and tests call it
 * explicitly (R78/R79/R80 precedent).
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { registerPermanentMightAura } from "./permanent-modifier.js";

// ─── 1. Wielder of Water ────────────────────────────────────

/** Wielder of Water — ogn-055-298 (Origins #055, Common, Calm). Unit. */
export const WIELDER_OF_WATER_ENTITY_ID = "Wielder of Water::Unit";
/** Printed "…I have +2 [M]." */
export const WIELDER_OF_WATER_AURA_AMOUNT = 2;

/**
 * Data (cards-20260909): 3 Energy, no Power symbol, 2 Might, tags [Ionia].
 * Printed text: "While I'm attacking or defending alone, I have +2 [M]."
 *
 * "Alone" = no other friendly Unit at the same Battlefield (807.1.d for the
 * Attacker designation, 814.1.a for the Defender). A Unit in the Base or at a
 * different Battlefield is not "here" and never breaks the condition.
 */
export const WIELDER_OF_WATER_AURAS = Object.freeze([
  {
    amount: WIELDER_OF_WATER_AURA_AMOUNT,
    scope: { kind: "selfWhileCombat", condition: "attackingAlone" } as const,
  },
  {
    amount: WIELDER_OF_WATER_AURA_AMOUNT,
    scope: { kind: "selfWhileCombat", condition: "defendingAlone" } as const,
  },
]);

export const WielderOfWater: CardDefinition = {
  entityId: WIELDER_OF_WATER_ENTITY_ID,
  name: "Wielder of Water",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["permanent-modifier", "continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "ogn-055-298; 'While I'm attacking or defending alone, I have +2 [M].' — " +
    "rules 143.2.c (Might modifier), 807.1.d (Attacker designation), 814.1.a " +
    "(Defender designation), 812.1/812.2 (static ability continuously active " +
    "while the permanent is on the Board). 'Alone' = no other friendly Unit at " +
    "the same Battlefield; the clause is read live, never stored.",
  // A Unit is not a spell: playing it runs no effect of its own.
  resolve: () => {},
};

// ─── 2. Crimson Pigeons ─────────────────────────────────────

/** Crimson Pigeons — unl-154-219 (Unleashed #154, Common, Order). Unit. */
export const CRIMSON_PIGEONS_ENTITY_ID = "Crimson Pigeons::Unit";
/** Printed "…I have +2 [M]." */
export const CRIMSON_PIGEONS_AURA_AMOUNT = 2;

/**
 * Data (cards-20260909): 3 Energy, no Power symbol, 3 Might, tags [Bird,
 * Noxus]. Printed text: "I have +2 [M] while I'm attacking with another unit."
 *
 * "Attacking with another unit" = the source holds the Attacker designation
 * AND at least one other friendly Unit is at the same Battlefield. The other
 * Unit need not be an Attacker itself (the print says "attacking with", not
 * "another attacker"); it only has to be there.
 */
export const CRIMSON_PIGEONS_AURAS = Object.freeze([
  {
    amount: CRIMSON_PIGEONS_AURA_AMOUNT,
    scope: { kind: "selfWhileCombat", condition: "attackingWithAnother" } as const,
  },
]);

export const CrimsonPigeons: CardDefinition = {
  entityId: CRIMSON_PIGEONS_ENTITY_ID,
  name: "Crimson Pigeons",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["permanent-modifier", "continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "unl-154-219; 'I have +2 [M] while I'm attacking with another unit.' — " +
    "rules 143.2.c (Might modifier), 807.1.d (Attacker designation), " +
    "812.1/812.2 (static ability continuously active while the permanent is " +
    "on the Board). 'With another unit' = another friendly Unit at the same " +
    "Battlefield; read live, never stored.",
  resolve: () => {},
};

// ─── 3. Master Yi, Meditative ───────────────────────────────

/** Master Yi, Meditative — ogs-004-024 (Proving Grounds #004, Rare, Calm). */
export const MASTER_YI_MEDITATIVE_ENTITY_ID = "Master Yi Meditative::Unit";
/** Printed "…I have +4 [M]." */
export const MASTER_YI_MEDITATIVE_AURA_AMOUNT = 4;
/** Printed "While you have 8+ runes, …". */
export const MASTER_YI_MEDITATIVE_MIN_CONTROLLER_RUNES = 8;

/**
 * Data (cards-20260909): 5 Energy, 1 Power (Calm), 4 Might, Champion,
 * tags [Master Yi, Ionia]. Printed text:
 * "While you have 8+ runes, I have +4 [M]."
 *
 * The gate counts the SOURCE CONTROLLER's runes on the Rune Board
 * (`PlayerState.runeBoard`), read live: runes still in the rune deck do not
 * count, an opponent's runes never count, and channeling/removing a rune
 * flips the aura on the very next Might read. The affected set is the source
 * alone and the print has no "here" word, so the bonus applies in the Base as
 * well as at a Battlefield (`{ kind: "self" }`).
 */
export const MASTER_YI_MEDITATIVE_AURAS = Object.freeze([
  {
    amount: MASTER_YI_MEDITATIVE_AURA_AMOUNT,
    scope: { kind: "self" } as const,
    minControllerRunes: MASTER_YI_MEDITATIVE_MIN_CONTROLLER_RUNES,
  },
]);

export const MasterYiMeditative: CardDefinition = {
  entityId: MASTER_YI_MEDITATIVE_ENTITY_ID,
  name: "Master Yi - Meditative",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requires: ["permanent-modifier", "continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "ogs-004-024; 'While you have 8+ runes, I have +4 [M].' — rules 143.2.c " +
    "(Might modifier) and 812.1/812.2 (static ability continuously active " +
    "while the permanent is on the Board). 'You have 8+ runes' counts the " +
    "source controller's Rune Board; the clause is read live from GameState " +
    "and never stored, so a rune crossing the 8 threshold re-derives the " +
    "bonus on the next read.",
  // A Unit is not a spell: playing it runs no effect of its own.
  resolve: () => {},
};

// ─── 4. Master Yi - Wuju Bladesman (Legend, B2) ─────────────

/**
 * Master Yi Wuju Bladesman (Starter) — ogs-019-024 (Proving Grounds #019,
 * Rare, Calm/Body). Legend.
 *
 * entityId is the MEASURED value from `toDeckDefinition` on
 * data/decks/master-yi-wuju-bladesman.json (`legendEntityId`) and equals the
 * canonical entry `Master Yi Wuju Bladesman Starter::Legend`
 * (canonical-entity-ids.ts). The base `Master Yi Wuju Bladesman::Legend`
 * (opp-019-024) is a separate printing and is NOT registered here.
 */
export const MASTER_YI_WUJU_BLADESMAN_ENTITY_ID = "Master Yi Wuju Bladesman Starter::Legend";
/** Printed "…it gets +2 [M]." */
export const MASTER_YI_WUJU_BLADESMAN_AURA_AMOUNT = 2;

/**
 * Printed text: "While a friendly unit defends alone, it gets +2 [M]."
 *
 * Aura source is the Legend Zone card (174.6, `kind: "legendZone"`), so the
 * controller is its owner. The affected set is every friendly Unit; each one
 * is judged on its own Battlefield posture (`friendlyUnitsWhileCombat`), so
 * the bonus stays on the single Unit that defends alone. Derived live (652.2.c).
 */
export const MASTER_YI_WUJU_BLADESMAN_AURAS = Object.freeze([
  {
    amount: MASTER_YI_WUJU_BLADESMAN_AURA_AMOUNT,
    scope: { kind: "friendlyUnitsWhileCombat", condition: "defendingAlone" } as const,
  },
]);

export const MasterYiWujuBladesman: CardDefinition = {
  entityId: MASTER_YI_WUJU_BLADESMAN_ENTITY_ID,
  name: "Master Yi - Wuju Bladesman (Starter)",
  cardType: "Other",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["permanent-modifier", "continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ogs-019-024; 'While a friendly unit defends alone, it gets +2 [M].' — " +
    "174.6 / 174.2.b (Legend Zone source, a Legend is not a Permanent, 175), " +
    "143.2.c (Might modifier), 807.1.d (Attacker designation), 814.1.a (Defender " +
    "designation), 190.6.b (Uncontrolled Battlefield reaches nobody), " +
    "812.1/812.2 (static ability continuously active). 'Defends alone' = the unit " +
    "holds the Defender designation and no other friendly Unit is at its Battlefield.",
  // A Legend's static ability is a passive aura; it runs nothing on play.
  resolve: () => {},
};

// ─── Registration entry ─────────────────────────────────────

/** Every entity id this module registers, in registration order. */
export const R85_COMBAT_SCOPE_ENTITY_IDS: readonly string[] = Object.freeze([
  WIELDER_OF_WATER_ENTITY_ID,
  CRIMSON_PIGEONS_ENTITY_ID,
  MASTER_YI_MEDITATIVE_ENTITY_ID,
  MASTER_YI_WUJU_BLADESMAN_ENTITY_ID,
]);

/**
 * Register the Round 85 self-while-combat batch.
 *
 * Idempotent: an already-registered definition is left untouched, and the aura
 * table is rewritten with the same frozen data (`registerPermanentMightAura`
 * is a `Map.set`). The integrator calls this once; tests call it explicitly so
 * the module stays side-effect free on import.
 */
export function registerR85CombatScope(): void {
  if (!hasCardDefinition(WielderOfWater.entityId)) {
    registerCard(WielderOfWater);
  }
  if (!hasCardDefinition(CrimsonPigeons.entityId)) {
    registerCard(CrimsonPigeons);
  }
  if (!hasCardDefinition(MasterYiMeditative.entityId)) {
    registerCard(MasterYiMeditative);
  }
  if (!hasCardDefinition(MasterYiWujuBladesman.entityId)) {
    registerCard(MasterYiWujuBladesman);
  }
  registerPermanentMightAura(WIELDER_OF_WATER_ENTITY_ID, WIELDER_OF_WATER_AURAS);
  registerPermanentMightAura(CRIMSON_PIGEONS_ENTITY_ID, CRIMSON_PIGEONS_AURAS);
  registerPermanentMightAura(
    MASTER_YI_MEDITATIVE_ENTITY_ID,
    MASTER_YI_MEDITATIVE_AURAS,
  );
  registerPermanentMightAura(
    MASTER_YI_WUJU_BLADESMAN_ENTITY_ID,
    MASTER_YI_WUJU_BLADESMAN_AURAS,
  );
}
