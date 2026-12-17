/**
 * PROD P2 — keyword-heavy production batch (Empower cluster feasibility).
 *
 * Registered GLOBALLY (default registry) through `registerProdP2All()`, called
 * once from `cards-real.ts`. Every definition is built ONLY from existing
 * helpers / keyword tables — no new field, no new mechanism:
 *
 *   Empower [Cost]        cards-empower-cost.ts::empowerCostAbility (827.1.c.1,
 *                         827.2, 443.1 — status only; 442.1.b/c no re-Empower)
 *   Empowered Might       permanent self-aura (permanent-modifier.ts, amountWhenEmpowered) —
 *                         live read of `empowered` (828.1.b / 443.1.a); no modifier pushed
 *   Empowered keywords    registerContinuousKeywordGrant (828.1.b, live read of
 *                         `empowered`): Deflect (809.2) and Shield (814.2) are
 *                         read from grantedKeywordInstances
 *   Empowered Assault     registerContinuousKeywordGrant("Assault N") — read live by
 *                         effects.ts::assaultValue (807.2); no modifier pushed
 *   Disempower this       costDisempowerSource (443.1.a / 442.1.a.1)
 *   Alternative cost      costOptions (204.1.b)
 *   Equip                 gear.equipCost (818.1.c.2)
 *
 * Cards in this module (rule basis: Core Rules 2026-10-09, `core-20261009:`):
 *   Legion Marauder       ven-074-166  Unit 2 Body / 2  [Empower] 1 Energy or Body
 *   Serene Ascetic        ven-030-166  Unit 3 Calm / 3  [Empower] 3 Energy
 *   Shadow Fiend          ven-014-166  Unit 2 Fury / 2  [Empower] 2 Energy + Fury
 *   Solari Sunhawk        ven-122-166  Unit 3 Order / 3 [Empower] 2 Energy
 *   Questionable Tome     ven-054-166  Gear 3 Mind      [Empower] exhaust
 *   Rabadon's Deathcrown  sfd-191-221  Gear 4 Calm+Mind [Unique] [Equip] rainbow
 *
 * NOT in this module:
 *   Punching Poro (ven-007-166) — BLOCKED_MECHANISM: its Empower cost is
 *     "Discard 1" and `ActivatedAbilitySpec` has no hand-discard cost component
 *     (activated.ts). The only discard-cost path is the play-time DiscardCostSpec.
 *   Staunch Survivor, Wrath of the Freljord, Trinket Peddler, Siren of the
 *     Shallows, Nazuman Ntofo — RAD opt-in domain (cards-rad.ts header: RAD cards
 *     are deliberately NOT default-registered). Already defined there; not
 *     re-defined here.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { ActivatedAbilitySpec } from "./activated.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { empowerCostAbility } from "./cards-empower-cost.js";
import { drawCards, registerContinuousKeywordGrant } from "./effects.js";
import { registerPermanentMightAura } from "./permanent-modifier.js";
import { registerBonusDamageGrant, type BonusDamageGrant } from "./bonus-damage.js";
import { bearerOf, boardGears } from "./gear.js";
import type { CardInstance, GameState } from "./types.js";

// ─── Shared helpers ─────────────────────────────────────────

/** 828.1.b: the Empowered clause is held while the live status is held. */
const isEmpoweredUnit = (_state: GameState, unit: CardInstance): boolean =>
  unit.empowered === true;

/**
 * Q4 — 828.1.b: "[Empowered][>] I have +N [M]" is a CONTINUOUS clause, derived
 * from the live `empowered` status on every read (443.1.a). It is registered as
 * a permanent self-aura with `amount: 0` off-status and `amountWhenEmpowered: N`
 * on-status (permanent-modifier.ts::auraAmount). Nothing is pushed onto
 * `unit.modifiers`, so Disempower (443.1.a) removes the bonus by clearing the
 * status alone, and a re-Empower cannot stack it (442.1.b / 442.1.c). Because
 * the bonus follows the status, it also applies when the status is granted by
 * another effect (e.g. Sanction), not only by this card's own Empower.
 */
function registerEmpoweredSelfMight(entityId: string, mightBonus: number): void {
  registerPermanentMightAura(entityId, [
    { amount: 0, amountWhenEmpowered: mightBonus, scope: { kind: "self" } },
  ]);
}

/** Register the Empowered-status keyword grant (idempotent by the registry). */
function grantWhileEmpowered(entityId: string, keywords: readonly string[]): void {
  registerContinuousKeywordGrant({ entityId, keywords, condition: isEmpoweredUnit });
}

/** Printed-value cards are registered once; re-running a pass is a no-op. */
function registerOnce(def: CardDefinition): void {
  if (!hasCardDefinition(def.entityId)) registerCard(def);
}

// ─── 1. Legion Marauder (ven-074-166) ────────────────────────

export const LEGION_MARAUDER_ENTITY_ID = "Legion Marauder::Unit";

/** "[Empowered][>] I have +1 [M]." */
export const LEGION_MARAUDER_MIGHT_BONUS = 1;

export const LegionMarauder: CardDefinition = {
  entityId: LEGION_MARAUDER_ENTITY_ID,
  name: "Legion Marauder",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["empower", "empowered", "activated-ability"],
  supportNotes: [],
  ruleBasis:
    "ven-074-166; '[Empower] — 1 Energy or 1 Body (Pay either cost: Empower me. Use only if not Empowered.) " +
    "[Empowered][>] I have +1 Might.' — 827.1.b/827.1.b.1/827.1.c.1 (Empower activated keyword), " +
    "827.1.c.2 (alternative cost, costOptions 204.1.b), 827.2/443.1 (status), " +
    "442.1.b/442.1.c (no re-Empower), 828.1.b ([Empowered][>] clause held with the status), " +
    "143.2.c (+1 Might while on the Board).",
  resolve: () => {},
};

// ─── 2. Serene Ascetic (ven-030-166) ─────────────────────────

export const SERENE_ASCETIC_ENTITY_ID = "Serene Ascetic::Unit";

export const SereneAscetic: CardDefinition = {
  entityId: SERENE_ASCETIC_ENTITY_ID,
  name: "Serene Ascetic",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["empower", "empowered", "deflect", "shield"],
  supportNotes: [],
  ruleBasis:
    "ven-030-166; '[Empower] 3 (Empower me. Use only if not Empowered.) [Empowered][>] I have [Deflect] and " +
    "[Shield 3].' — 827.1.c.1 (Empower), 827.2/443.1 (status), 442.1.b/c (no re-Empower), " +
    "828.1.b (clause held with the status), 809.2 (Deflect), 814.2 (Shield 3).",
  resolve: () => {},
};

// ─── 3. Shadow Fiend (ven-014-166) ───────────────────────────

export const SHADOW_FIEND_ENTITY_ID = "Shadow Fiend::Unit";

/** "[Empowered][>] I have [Assault 3]." */
export const SHADOW_FIEND_ASSAULT = 3;

export const ShadowFiend: CardDefinition = {
  entityId: SHADOW_FIEND_ENTITY_ID,
  name: "Shadow Fiend",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["empower", "empowered", "assault"],
  supportNotes: [],
  ruleBasis:
    "ven-014-166; '[Empower] 2 + Fury (Empower me. Use only if not Empowered.) [Empowered][>] I have [Assault 3].' — " +
    "827.1.c.1 (Empower), 827.2/443.1 (status), 442.1.b/c (no re-Empower), 828.1.b (clause held with the status), " +
    "807.1.b.2/807.2 (Assault granted; Assault Value summed).",
  resolve: () => {},
};

// ─── 4. Solari Sunhawk (ven-122-166) ─────────────────────────

export const SOLARI_SUNHAWK_ENTITY_ID = "Solari Sunhawk::Unit";

/** "[Empowered][>] I have +1 [M] and [Deflect 2]." */
export const SOLARI_SUNHAWK_MIGHT_BONUS = 1;
export const SOLARI_SUNHAWK_DEFLECT = 2;

export const SolariSunhawk: CardDefinition = {
  entityId: SOLARI_SUNHAWK_ENTITY_ID,
  name: "Solari Sunhawk",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["empower", "empowered", "deflect"],
  supportNotes: [],
  ruleBasis:
    "ven-122-166; '[Empower] 2 (Empower me. Use only if not Empowered.) [Empowered][>] I have +1 Might and " +
    "[Deflect 2].' — 827.1.c.1 (Empower), 827.2/443.1 (status), 442.1.b/c (no re-Empower), " +
    "828.1.b (clause held with the status), 143.2.c (+1 Might), 809.2 (Deflect 2).",
  resolve: () => {},
};

// ─── 5. Questionable Tome (ven-054-166) ──────────────────────

export const QUESTIONABLE_TOME_ENTITY_ID = "Questionable Tome::Gear";

export const QuestionableTome: CardDefinition = {
  entityId: QUESTIONABLE_TOME_ENTITY_ID,
  name: "Questionable Tome",
  cardType: "Gear",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["empower", "empowered", "gear", "draw"],
  supportNotes: [],
  ruleBasis:
    "ven-054-166; '[Empower] — [Exhaust] (Pay the cost: Empower me. Use only if not Empowered.) " +
    "Disempower this, [1], [Exhaust]: Draw 1.' — 827.1.c.1 (Empower), 143.3 (Exhaust cost), " +
    "443.1.a / 442.1.a.1 (Disempower this as a cost; no effect if not Empowered), 431 (draw 1).",
  resolve: () => {},
};

// ─── 6. Rabadon's Deathcrown (sfd-191-221) ───────────────────

export const RABADONS_DEATHCROWN_ENTITY_ID = "Rabadons Deathcrown::Gear";

const deathcrownDamage: BonusDamageGrant = {
  id: RABADONS_DEATHCROWN_ENTITY_ID,
  ruleBasis: "SFD-191/221, 713-714: three bonus damage while attached.",
  amountFor(state, action) {
    if (action.sourceType === "unit") return 0;
    return 3 * boardGears(state).filter(gear => gear.entityId === RABADONS_DEATHCROWN_ENTITY_ID &&
      bearerOf(state, gear)?.controllerId === action.responsiblePlayerId).length;
  },
};

export const RabadonsDeathcrown: CardDefinition = {
  entityId: RABADONS_DEATHCROWN_ENTITY_ID,
  name: "Rabadon's Deathcrown",
  cardType: "Gear",
  // Printed "4 [Energy] 2 [Power]" with domains Calm and Mind: each Power point
  // is the multi-domain [C] shorthand (135.2.e.6.c) — `powerDomains`.
  cost: { energy: 4, powerAmount: 2, powerDomain: "Calm", powerDomains: ["Calm", "Mind"] },
  gear: {
    mightBonus: 3, // Official gallery SFD-191/221 mightBonus.value.id; CR 137.
    // "[Equip] [rainbow]" — Universal Power (818.1.c.2).
    equipCost: { energy: 0, powerAmount: 1, powerDomain: "Universal" },
  },
  targets: [],
  requires: ["gear", "gear-attach", "equip-attach", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "sfd-191-221; '[Unique] [Equip] [rainbow]' — 818.1.c.2 (Equip :rb_rune_rainbow:), 135.2.e.6.c (multi-domain " +
    "Power), 137/150.2 (official SFD-191/221 Might Bonus +3). [Unique] is a deck-construction restriction (UNIQUE_CARDS).",
  resolve: () => {
    throw new Error("Rabadon's Deathcrown::Gear has no chain-resolve path (Gear; Equip is off-chain)");
  },
};

// ─── Empower activated abilities ─────────────────────────────

/** Legion Marauder: `[Empower] — 1 Energy or 1 Body` (two Pay-either options). */
function legionMarauderAbilities(): ActivatedAbilitySpec[] {
  const base = empowerCostAbility({});
  return [
    {
      ...base,
      effectText: "Empower this. Play only if not Empowered. [Empowered][>] I have +1 Might.",
      costOptions: [
        { id: "energy", costEnergy: 1 },
        { id: "body", costPower: { amount: 1, domain: "Body" } },
      ],
    },
  ];
}

/** Serene Ascetic / Solari Sunhawk / Shadow Fiend: energy (+ Power) Empower. */
function empowerWithKeywordsAbility(
  cost: { energy: number; power?: { amount: number; domain: string } },
  effectText: string,
): ActivatedAbilitySpec {
  const base = empowerCostAbility({ energy: cost.energy });
  const withPower: ActivatedAbilitySpec = cost.power === undefined ? base : { ...base, costPower: cost.power };
  return { ...withPower, effectText };
}


/** Questionable Tome — `[Exhaust]` Empower, and `Disempower this, [1], [Exhaust]: Draw 1`. */
function questionableTomeAbilities(): ActivatedAbilitySpec[] {
  const empower: ActivatedAbilitySpec = {
    ...empowerCostAbility({}),
    costExhaust: true,
    effectText: "Empower this (pay [Exhaust]). Play only if not Empowered.",
  };
  const disempowerDraw: ActivatedAbilitySpec = {
    costDisempowerSource: true,
    costEnergy: 1,
    costExhaust: true,
    effectText: "Disempower this, [1], [Exhaust]: Draw 1.",
    resolve: (ctx) => {
      drawCards(ctx.state, ctx.playerId, 1, ctx.rng);
      ctx.log(`Questionable Tome: draws 1 (431)`);
    },
  };
  return [empower, disempowerDraw];
}

// ─── Registration ────────────────────────────────────────────

export function registerProdP2All(): void {
  registerOnce(LegionMarauder);
  registerOnce(SereneAscetic);
  registerOnce(ShadowFiend);
  registerOnce(SolariSunhawk);
  registerOnce(QuestionableTome);
  registerOnce(RabadonsDeathcrown);
  registerBonusDamageGrant(deathcrownDamage);

  // Q4: derived Empowered Might (idempotent — the aura table is keyed by entityId).
  registerEmpoweredSelfMight(LEGION_MARAUDER_ENTITY_ID, LEGION_MARAUDER_MIGHT_BONUS);
  registerEmpoweredSelfMight(SOLARI_SUNHAWK_ENTITY_ID, SOLARI_SUNHAWK_MIGHT_BONUS);

  // Re-running must not re-register abilities or grants.
  if (activatedAbilitiesOf(LEGION_MARAUDER_ENTITY_ID).length === 0) {
    registerActivatedAbilities(LEGION_MARAUDER_ENTITY_ID, legionMarauderAbilities());
  }

  grantWhileEmpowered(SERENE_ASCETIC_ENTITY_ID, ["Deflect", "Shield 3"]);
  if (activatedAbilitiesOf(SERENE_ASCETIC_ENTITY_ID).length === 0) {
    registerActivatedAbilities(SERENE_ASCETIC_ENTITY_ID, [
      empowerWithKeywordsAbility(
        { energy: 3 },
        "Empower this. Play only if not Empowered. [Empowered][>] I have [Deflect] and [Shield 3].",
      ),
    ]);
  }

  grantWhileEmpowered(SOLARI_SUNHAWK_ENTITY_ID, ["Deflect 2"]);
  if (activatedAbilitiesOf(SOLARI_SUNHAWK_ENTITY_ID).length === 0) {
    registerActivatedAbilities(SOLARI_SUNHAWK_ENTITY_ID, [
      empowerWithKeywordsAbility(
        { energy: 2 },
        "Empower this. Play only if not Empowered. [Empowered][>] I have +1 Might and [Deflect 2].",
      ),
    ]);
  }

  // Q4 — 807.2 / 828.1.b: Shadow Fiend's [Empowered][>] [Assault 3] is a live
  // continuous keyword grant, read through effects.ts::assaultValue on every
  // read. No Assault modifier is pushed, so nothing is left behind on Disempower.
  grantWhileEmpowered(SHADOW_FIEND_ENTITY_ID, [`Assault ${SHADOW_FIEND_ASSAULT}`]);
  if (activatedAbilitiesOf(SHADOW_FIEND_ENTITY_ID).length === 0) {
    registerActivatedAbilities(SHADOW_FIEND_ENTITY_ID, [
      empowerWithKeywordsAbility(
        { energy: 2, power: { amount: 1, domain: "Fury" } },
        "Empower this. Play only if not Empowered. [Empowered][>] I have [Assault 3].",
      ),
    ]);
  }

  if (activatedAbilitiesOf(QUESTIONABLE_TOME_ENTITY_ID).length === 0) {
    registerActivatedAbilities(QUESTIONABLE_TOME_ENTITY_ID, questionableTomeAbilities());
  }
}
