/**
 * G3 — prod-b3 batch, card file (50-card brief, allowed primitive gaps).
 *
 * REGISTERED (2 of 50):
 *   - Gearhead::Unit (Mind 5E, Might 3)
 *       "[Accelerate] (…) Each Equipment attached to me gives double its base Might bonus."
 *       Shape: `registerAccelerateCost` {1 Energy + Mind} (accelerate.ts) + the doubling read in
 *       gear.ts::attachedGearMightBonus, the single Gear-Might reader used by layers.ts and effects.ts.
 *   - Poppy Keeper of the Hammer::Legend (Body/Order Legend)
 *       "When you hold, gain 1 XP. Spend 3 XP, [Exhaust]: Draw 1."
 *       Shape: `when: "held"` with `sourceZone: "legendZone"` (174.2.b / 384.2, walked by
 *       triggers.ts collectLegendSourcedTriggers) + an activated ability with `costXp: 3` and
 *       `costExhaust: true`.
 *
 *   - Taric Protector::Unit — printed [Shield] needs a SHIELD_VALUES entry, and round21-shield.test.ts
 *     pins that registry (3b exact key set, 6b "must stay unregistered"). Registering it would turn
 *     aura also needs the `excludeSource` flag on ShieldAuraSpec (mirrors AssaultAuraSpec, effects.ts:883).
 *   - Sprite Call::Spell — its [Hidden] mode needs `hidden.ts` HIDDEN_SPELL_MODE_ENTITY_IDS, but
 *     round79-hidden-card.test.ts:66 uses "Sprite Call::Spell" as its unsupported-Hidden fixture and
 *
 * carry an empty `resolve`, as every static batch in this codebase does.
 *
 * Idempotent registration: `registerProdB3All()`, called once from cards-real.ts (appended LAST).
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { getCardDefinition, registerCard } from "./carddefs.js";
import { ACCELERATE_COSTS, registerAccelerateCost } from "./accelerate.js";
import { registerActivatedAbilities, activatedAbilitiesOf, type ActivatedAbilitySpec } from "./activated.js";
import { drawCards, addXpEffect } from "./effects.js";
import { GEARHEAD_ENTITY_ID } from "./gear.js";

// ─── Gearhead (Unit) ────────────────────────────────────────

/** Printed [Accelerate] additional cost: "(You may pay :rb_energy_1::rb_rune_mind: …)". */
const GEARHEAD_ACCELERATE = { energy: 1, powerDomain: "Mind" } as const;

export const Gearhead: CardDefinition = {
  entityId: GEARHEAD_ENTITY_ID,
  name: "Gearhead",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["accelerate"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Gearhead; '[Accelerate] (…) Each Equipment attached to me gives double its base " +
    "Might bonus.' — accelerate.ts (Accelerate additional cost, 1 Energy + Mind), 137 / 150.2 / " +
    "435.1.d (Equipment Might bonus, read live by gear.ts::attachedGearMightBonus), 143.2.c.",
  resolve: () => {},
};

// ─── Poppy Keeper of the Hammer (Legend) ────────────────────

export const POPPY_KEEPER_OF_THE_HAMMER_ENTITY_ID = "Poppy Keeper of the Hammer::Legend";
/** "When you hold, gain 1 XP." */
export const POPPY_KEEPER_HOLD_XP = 1;
/** "Spend 3 XP, [Exhaust]: Draw 1." — the XP spent (730.2). */
export const POPPY_KEEPER_ACTIVATE_XP = 3;

const poppyDrawAbility: ActivatedAbilitySpec = {
  costXp: POPPY_KEEPER_ACTIVATE_XP,
  costExhaust: true,
  effectText: "Spend 3 XP, :rb_exhaust:: Draw 1.",
  resolve: (ctx) => {
    drawCards(ctx.state, ctx.playerId, 1, ctx.rng);
    ctx.log(`Poppy Keeper of the Hammer: player ${ctx.playerId} draws 1 (431, 730.2)`);
  },
};

export const PoppyKeeperOfTheHammer: CardDefinition = {
  entityId: POPPY_KEEPER_OF_THE_HAMMER_ENTITY_ID,
  name: "Poppy - Keeper of the Hammer",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["activated-ability", "xp", "draw"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Poppy Keeper of the Hammer (Legend); 'When you hold, gain 1 XP. Spend 3 XP, " +
    "[Exhaust]: Draw 1.' — 174.2.b / 384.2 (Legend Zone source), 473.2 (hold), 174.8 / 377.1 " +
    "(Legend Activated Ability), 730.2 (Spend XP), 431 (draw).",
  triggeredAbilities: [
    {
      when: "held",
      sourceZone: "legendZone",
      ruleBasis:
        "core-20261009: Poppy Keeper of the Hammer — 'When you hold, gain 1 XP.' (473.2, 174.2.b / 384.2, 730.1)",
      targets: [],
      resolve: (ctx: ResolveContext) => {
        addXpEffect(ctx.state, ctx.item.controllerId, POPPY_KEEPER_HOLD_XP);
        ctx.log(`Poppy Keeper of the Hammer: player ${ctx.item.controllerId} gains ${POPPY_KEEPER_HOLD_XP} XP (473.2)`);
      },
    },
  ],
  resolve: () => {},
};

// ─── Registration ─────────────────────────────────────────────

const B3_DEFINITIONS: readonly CardDefinition[] = Object.freeze([
  Gearhead,
  PoppyKeeperOfTheHammer,
]);

/** Idempotent global registration for the G3 batch (definitions, Accelerate cost, activations). */
export function registerProdB3All(): void {
  for (const def of B3_DEFINITIONS) {
    if (getCardDefinition(def.entityId) === undefined) registerCard(def);
  }
  if (!Object.prototype.hasOwnProperty.call(ACCELERATE_COSTS, GEARHEAD_ENTITY_ID)) {
    registerAccelerateCost(GEARHEAD_ENTITY_ID, GEARHEAD_ACCELERATE);
  }
  if (activatedAbilitiesOf(POPPY_KEEPER_OF_THE_HAMMER_ENTITY_ID).length === 0) {
    registerActivatedAbilities(POPPY_KEEPER_OF_THE_HAMMER_ENTITY_ID, [poppyDrawAbility]);
  }
}
