/**
 * (`otherFriendlyUnits` / `allFriendlyUnits` / `otherFriendlyUnitsAt`).
 *
 * Batch boundary (unchanged from R79): a printed clause with NO "this turn"
 * wording is a PERMANENT modifier. It is never stored on
 * `CardInstance.modifiers`; `permanent-modifier.ts::permanentMightBonus`
 * derives it from the current Board on every `effects.ts::effectiveMight`
 * read (143.2.c, 812.1/812.2). A clause with "this turn" belongs to the
 * temporary-modifier path and must NOT be registered here.
 *
 * Census result (whole pinned snapshot, 947 rules entities — see
 * registered the four cards that introduced the three scopes, exactly ONE
 * further rules entity prints a clause these scopes can express without
 * widening or narrowing the affected set:
 *
 *  - Baron Nashor (Ultimate)  "Other friendly units have +2 [M]."
 *                             → otherFriendlyUnits
 *
 * The remaining printings in the snapshot are either already registered
 * (Baron Nashor / Rage Amplifier / Aurok General / Lee Sin Centered /
 * Garen Commander / Darius Executioner / Trusty Ramhound), need a target
 * filter this module does not have (Mech tag, token flag, [Tank] keyword,
 * XP level), or are not Might auras at all ([Assault]/[Deflect]/[Vision]
 * grants). Registering any of them would either buff the wrong Units or
 * buff Units before their printed gate is satisfied, so they stay
 *
 * Registration entry: `registerR80Scope()`. This module deliberately does
 * NOT register on import — the integrator decides where the call belongs and
 * the behaviour tests call it explicitly (R78/R79 precedent).
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { registerPermanentMightAura } from "./permanent-modifier.js";

// ─── 1. Baron Nashor (Ultimate) ─────────────────────────────

/** Baron Nashor (Ultimate) — unl-238-219 (Unleashed #238, Epic, Chaos). Unit. */
export const BARON_NASHOR_ULTIMATE_ENTITY_ID = "Baron Nashor Ultimate::Unit";
/** Printed "Other friendly units have +2 [M]." */
export const BARON_NASHOR_ULTIMATE_AURA_AMOUNT = 2;

/**
 * Data (cards-20260909): 10 Energy, 3 Chaos Power, 12 Might.
 * Printed text: "As you play me, add the Baron Pit battlefield token to the
 * board if it's not there already. If you do, I enter there.
 * I can't be chosen by enemy spells and abilities.
 * Other friendly units have +2 [M]."
 *
 * The aura clause has NO "here" and NO "this turn": it is Board-wide and
 * permanent, textually identical to the `Baron Nashor::Unit` printing already
 * registered in R79. Every other friendly Unit on the Board — Base and both
 * Battlefields — gets +2, the opponent's Units get nothing, and the source is
 * excluded by "other" (143.2.c, 812.1/812.2). It is a SEPARATE rules entity
 * from `Baron Nashor::Unit`, so both may sit on the Board at once and each
 * contributes its own +2 (two permanents, two instances of the same static
 * ability — the R80 test ③ pins that they stack rather than dedupe).
 */
export const BARON_NASHOR_ULTIMATE_AURAS = Object.freeze([
  {
    amount: BARON_NASHOR_ULTIMATE_AURA_AMOUNT,
    scope: "otherFriendlyUnits" as const,
  },
]);

export const BaronNashorUltimate: CardDefinition = {
  entityId: BARON_NASHOR_ULTIMATE_ENTITY_ID,
  name: "Baron Nashor (Ultimate)",
  cardType: "Unit",
  cost: { energy: 10, powerAmount: 3, powerDomain: "Chaos" },
  targets: [],
  requires: ["permanent-modifier", "continuous-effect", "targeting-immunity"],
  enterNewBattlefieldIfAbsent: "Baron Pit::Battlefield",
  cannotBeChosenByEnemies: true,
  ruleBasis:
    "unl-238-219; 'Other friendly units have +2 [M].' — rules 143.2.c (Might " +
    "modifier), 812.1/812.2 (static ability continuously active while the " +
    "permanent is on the Board). No 'here' word, so the affected set is every " +
    "other friendly Unit on the Board; 'other' excludes the source itself.",
  // A Unit is not a spell: playing it runs no effect of its own.
  resolve: () => {},
};

// ─── Registration entry ─────────────────────────────────────

/** Every entity id this module registers, in registration order. */
export const R80_SCOPE_ENTITY_IDS: readonly string[] = Object.freeze([
  BARON_NASHOR_ULTIMATE_ENTITY_ID,
]);

/**
 * Register the Round 80 global-Might batch.
 *
 * Idempotent: an already-registered definition is left untouched, and the aura
 * table is rewritten with the same frozen data (`registerPermanentMightAura`
 * is a `Map.set`). The integrator calls this once; tests call it explicitly so
 * the module stays side-effect free on import.
 */
export function registerR80Scope(): void {
  if (!hasCardDefinition(BaronNashorUltimate.entityId)) {
    registerCard(BaronNashorUltimate);
  }
  registerPermanentMightAura(
    BARON_NASHOR_ULTIMATE_ENTITY_ID,
    BARON_NASHOR_ULTIMATE_AURAS,
  );
}
