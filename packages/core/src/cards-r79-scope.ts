/**
 * new global / battlefield-wide static Might scopes added to
 * `permanent-modifier.ts`.
 *
 * Boundary (unchanged from `cards-permanent-modifier.ts` / R78):
 * a printed clause with NO "this turn" wording is a PERMANENT modifier. It is
 * never stored on `CardInstance.modifiers`; `permanent-modifier.ts::
 * permanentMightBonus` derives it from the current Board on every
 * `effects.ts::effectiveMight` read (812.1/812.2, 143.2.c). A clause with
 * "this turn" belongs to the temporary-modifier path and must NOT be
 * registered here.
 *
 * The four printings below are the pinned-snapshot cards whose text maps onto
 * a NEW scope without inventing a shape:
 *
 *  - Baron Nashor            "Other friendly units have +2 [M]."   → otherFriendlyUnits
 *  - Rage Amplifier          "Your units have +1 [M]. If I'm [Empowered],
 *                             they have +2 [M] instead."            → allFriendlyUnits
 *  - Aurok General           "[Empowered][>] Your units that are [Empowered]
 *                             have +2 [M] (including me)."          → allFriendlyUnits
 *                                                                    (+ targetMustBe empowered)
 *  - Lee Sin, Centered       "Other buffed friendly units at my
 *                             battlefield have +2 [M]."             → otherFriendlyUnitsAt
 *                                                                    (+ targetMustBe buffed)
 *
 * Every printed clause that this batch does NOT implement is recorded in
 * `supportNotes` instead of being faked (the same convention as R78's
 * Undertitan). Each card only declares mechanics present in
 * `mechanics.ts::IMPLEMENTED_MECHANICS`: "permanent-modifier",
 * "continuous-effect" and (where the card reads the status) "empowered".
 *
 * Registration entry: `registerR79Scope()`. This module deliberately does NOT
 * register on import — the integrator decides where the call belongs and the
 * behaviour tests call it explicitly (R78 precedent).
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition } from "./carddefs.js";
import { registerPermanentMightAura } from "./permanent-modifier.js";
import { registerBclassSource } from "./cards-bclass-bind.js";

// ─── 1. Baron Nashor ────────────────────────────────────────

/** Baron Nashor — unl-147-219 (Unleashed #147, Epic, Chaos). Unit. */
export const BARON_NASHOR_ENTITY_ID = "Baron Nashor::Unit";
/** Printed "Other friendly units have +2 [M]." */
export const BARON_NASHOR_AURA_AMOUNT = 2;

/**
 * Data (cards-20260909): 10 Energy, 3 Chaos Power, 12 Might, tag "The Void".
 * Printed text: "As you play me, add the Baron Pit battlefield token to the
 * board if it's not there already. If you do, I enter there.
 * I can't be chosen by enemy spells and abilities.
 * Other friendly units have +2 [M]."
 *
 * The aura clause has NO "here" and NO "this turn": it is Board-wide and
 * permanent. Every other friendly Unit on the Board — Base and both
 * Battlefields — gets +2, the opponent's Units get nothing, and Baron Nashor
 * itself is excluded by "other" (143.2.c, 812.1/812.2).
 */
export const BARON_NASHOR_AURAS = Object.freeze([
  { amount: BARON_NASHOR_AURA_AMOUNT, scope: "otherFriendlyUnits" as const },
]);

export const BaronNashor: CardDefinition = {
  entityId: BARON_NASHOR_ENTITY_ID,
  name: "Baron Nashor",
  cardType: "Unit",
  cost: { energy: 10, powerAmount: 3, powerDomain: "Chaos" },
  targets: [],
  requires: ["permanent-modifier", "continuous-effect", "targeting-immunity"],
  enterNewBattlefieldIfAbsent: "Baron Pit::Battlefield",
  cannotBeChosenByEnemies: true,
  ruleBasis:
    "unl-147-219; 'Other friendly units have +2 [M].' — rules 143.2.c (Might " +
    "modifier), 812.1/812.2 (static ability continuously active while the " +
    "permanent is on the Board). No 'here' word, so the affected set is every " +
    "other friendly Unit on the Board; 'other' excludes Baron Nashor itself.",
  // A Unit is not a spell: playing it runs no effect of its own.
  resolve: () => {},
};

// ─── 2. Rage Amplifier ──────────────────────────────────────

/** Rage Amplifier — ven-018-166 (Vendetta #18, Rare, Fury). Gear. */
export const RAGE_AMPLIFIER_ENTITY_ID = "Rage Amplifier::Gear";
/** Printed "Your units have +1 [M]." */
export const RAGE_AMPLIFIER_AURA_AMOUNT = 1;
/** Printed "If I'm [Empowered], they have +2 [M] instead." */
export const RAGE_AMPLIFIER_AURA_AMOUNT_EMPOWERED = 2;

/**
 * Data (cards-20260909): 4 Energy, 1 Fury Power. Gear (no Might of its own).
 * Printed text: "[Empower] 6 Energy + Fury Rune (Empower this. Use only if not
 * Empowered.) Your units have +1 [M]. If I'm [Empowered], they have +2 [M]
 * instead."
 *
 * "Your units" is Board-wide and includes the whole team, at every location,
 * for as long as the Gear is on the Board. The Gear is not a Unit, so the aura
 * never applies to itself; the [Empowered] branch swaps the delta to +2 through
 * the live `CardInstance.empowered` status (443.1.a).
 */
export const RAGE_AMPLIFIER_AURAS = Object.freeze([
  {
    amount: RAGE_AMPLIFIER_AURA_AMOUNT,
    scope: "allFriendlyUnits" as const,
    amountWhenEmpowered: RAGE_AMPLIFIER_AURA_AMOUNT_EMPOWERED,
  },
]);

export const RageAmplifier: CardDefinition = {
  entityId: RAGE_AMPLIFIER_ENTITY_ID,
  name: "Rage Amplifier",
  cardType: "Gear",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requires: ["permanent-modifier", "continuous-effect", "empowered"],
  // The [Empower] ability itself is an activated cost on a Gear; this batch
  // implements the static aura, which reads the resulting status. The
  // activation path is recorded, not faked.
  supportNotes: ["empower-activation-on-gear"],
  ruleBasis:
    "ven-018-166; 'Your units have +1 [M]. If I'm [Empowered], they have +2 " +
    "[M] instead.' — rules 143.2.c (Might modifier), 812.1/812.2 (static " +
    "ability continuously active), 443.1.a ([Empowered] is a live status, so " +
    "the 'instead' branch is read on every effectiveMight() call).",
  resolve: () => {},
};

// ─── 3. Aurok General ───────────────────────────────────────

/** Aurok General — ven-130-166 (Vendetta #130, Rare, Order). Unit. */
export const AUROK_GENERAL_ENTITY_ID = "Aurok General::Unit";
/** Printed "[Empowered][>] Your units that are [Empowered] have +2 [M]". */
export const AUROK_GENERAL_AURA_AMOUNT = 2;

/**
 * Data (cards-20260909): 5 Energy, 5 Might, Order. Tag "Trifarian".
 * Printed text: "[Empower] 3 Energy + Order Rune (Empower me. Use only if not
 * Empowered.) [Empowered][>] Your units that are [Empowered] have +2 [M]
 * (including me)."
 *
 * Two conditions, both read live: the source must be [Empowered] for the clause
 * to exist at all (`amount: 0` while it is not, `amountWhenEmpowered: 2`), and
 * only [Empowered] friendly Units receive it (`targetMustBe: "empowered"`).
 * "(including me)" is exactly the `allFriendlyUnits` shape — the source is a
 * Unit and is inside its own affected set.
 */
export const AUROK_GENERAL_AURAS = Object.freeze([
  {
    amount: 0,
    scope: "allFriendlyUnits" as const,
    amountWhenEmpowered: AUROK_GENERAL_AURA_AMOUNT,
    targetMustBe: "empowered" as const,
  },
]);

export const AurokGeneral: CardDefinition = {
  entityId: AUROK_GENERAL_ENTITY_ID,
  name: "Aurok General",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["permanent-modifier", "continuous-effect", "empowered"],
  supportNotes: ["empower-activation"],
  ruleBasis:
    "ven-130-166; '[Empowered][>] Your units that are [Empowered] have +2 [M] " +
    "(including me).' — rules 143.2.c (Might modifier), 812.1/812.2 (static " +
    "ability continuously active), 443.1.a ([Empowered] status read live on " +
    "both the source and the affected Units).",
  resolve: () => {},
};

// ─── 4. Lee Sin, Centered ───────────────────────────────────

/** Lee Sin, Centered — ogn-151-298 (Origins #151, Rare, Body). Unit (Champion). */
export const LEE_SIN_CENTERED_ENTITY_ID = "Lee Sin Centered::Unit";
/** Printed "Other buffed friendly units at my battlefield have +2 [M]." */
export const LEE_SIN_CENTERED_AURA_AMOUNT = 2;

/**
 * Data (cards-20260909): 6 Energy, 6 Might, Body. Supertype Champion.
 * Printed text: "[Accelerate] (You may pay 1 Energy + Body Rune as an
 * additional cost to have me enter ready.) Other buffed friendly units at my
 * battlefield have +2 [M]."
 *
 * "At my battlefield" is location-scoped to the source's OWN Battlefield: the
 * Base is not a battlefield, so a Lee Sin in the Base buffs nobody, and Units at
 * the other Battlefield are untouched. "buffed" is the [Buff] resource filter
 * (`targetMustBe: "buffed"`), and "other" excludes Lee Sin itself.
 */
export const LEE_SIN_CENTERED_AURAS = Object.freeze([
  {
    amount: LEE_SIN_CENTERED_AURA_AMOUNT,
    scope: "otherFriendlyUnitsAt" as const,
    targetMustBe: "buffed" as const,
  },
]);

export const LeeSinCentered: CardDefinition = {
  entityId: LEE_SIN_CENTERED_ENTITY_ID,
  name: "Lee Sin, Centered",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["permanent-modifier", "continuous-effect", "buff"],
  // [Accelerate] has no implemented mechanic tag; recorded rather than faked.
  supportNotes: ["accelerate-additional-cost"],
  ruleBasis:
    "ogn-151-298; 'Other buffed friendly units at my battlefield have +2 [M].' " +
    "— rules 143.2.c (Might modifier), 812.1/812.2 (static ability " +
    "continuously active), 143.2 (a buffed Unit is one with the [Buff] " +
    "resource), 'my battlefield' = the source's current Battlefield.",
  resolve: () => {},
};

// ─── Registration entry ─────────────────────────────────────

/** Every entity id this module registers, in registration order. */
export const R79_SCOPE_ENTITY_IDS: readonly string[] = Object.freeze([
  BARON_NASHOR_ENTITY_ID,
  RAGE_AMPLIFIER_ENTITY_ID,
  AUROK_GENERAL_ENTITY_ID,
  LEE_SIN_CENTERED_ENTITY_ID,
]);

/**
 * Register the Round 79 PermanentMightScope batch.
 *
 * Idempotent: an already-registered definition is left untouched, and the aura
 * table is rewritten with the same frozen data (`registerPermanentMightAura` is
 * a `Map.set`). The integrator calls this once; tests call it explicitly so the
 * module stays side-effect free on import.
 */
export function registerR79Scope(): void {
  for (const definition of [
    BaronNashor,
    RageAmplifier,
    AurokGeneral,
    LeeSinCentered,
  ]) {
    if (!hasCardDefinition(definition.entityId)) registerBclassSource("global", definition);
  }
  registerPermanentMightAura(BARON_NASHOR_ENTITY_ID, BARON_NASHOR_AURAS);
  registerPermanentMightAura(RAGE_AMPLIFIER_ENTITY_ID, RAGE_AMPLIFIER_AURAS);
  registerPermanentMightAura(AUROK_GENERAL_ENTITY_ID, AUROK_GENERAL_AURAS);
  registerPermanentMightAura(LEE_SIN_CENTERED_ENTITY_ID, LEE_SIN_CENTERED_AURAS);
}
