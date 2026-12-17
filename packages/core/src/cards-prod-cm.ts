/**
 * PROD CM — static cost modification production batch (P2 primitive family).
 *
 * Registered GLOBALLY (default registry) through `registerProdCmAll()`, called
 * once from `cards-real.ts`. The shared primitive is the LIVE activated-ability
 * Energy reduction (`ActivatedAbilitySpec.costEnergyReduction`, read through
 * primitives-prod-cm.ts::activatedEnergyDue). Every definition below is built on
 * that primitive plus existing helpers — no card-private cost logic.
 *
 * Cards in this module (rule basis: Core Rules 2026-10-09, `core-20261009:`):
 *   Frostcoat Mother        Unit 3 Energy + Calm, 3 Might. [Empower] [12] — costs [1] less per rune
 *                           you control. [Empowered][>] +3 Might.
 *   Grumpy Rockbear         Unit 4 Energy + Mind, 4 Might. [Empower] [12] — costs [1] less per rune
 *                           you control. [Empowered][>] [Deflect] and [Shield 3].
 *   Baccai Sandspinner      Unit 6 Energy + Fury, 6 Might. [Empower] [5] — costs [3] less if you
 *                           control 4 or fewer runes. [Empowered][>] [Deflect] and [Assault 2].
 *   Lillia Bashful Bloom    Legend (Calm/Mind). [4 Energy][Exhaust]: play a ready 3 Might Sprite
 *                           unit token with [Temporary]; this ability costs [1] less for each
 *                           friendly unit with [Temporary].
 *
 * BLOCKED (not registered; each reason names the missing component):
 *   Monch                   "If an opponent controls a stunned unit, I cost [2] less and enter ready."
 *                           — no "opponent controls a stunned unit" cost condition in
 *                           costReductionIf, and no matching EntersReadyCondition.
 *   Atakhan                 "[Kill a friendly unit] cost reduction by the killed unit's Energy/Power"
 *                           — `energyReduction` on kill forms is a fixed number (actions.ts
 *                           additional-cost path), not per killed unit. The attack-time "defender must
 *                           kill one of their units here" clause was not audited in this batch.
 *   Needlessly Large Yordle "I cost [2][Calm] less for each point you scored from holding this turn."
 *                           — grep finds no per-turn points-scored-from-holding ledger.
 *   Void Drone              "I cost [2] less to play from anywhere other than your hand." — the
 *                           play-source zone is not carried into the Unit cost function for every
 *                           non-hand path (trash / banish reveal / face-down); not audited in this batch.
 *   Party Crasher           RAD-domain only (cards-rad.ts); cost clause needs an exhausted-unit count
 *                           (not in costReductionIf). Default-registration of RAD cards is out of scope.
 *   Dune Devourer           RAD-domain only (cards-r85-batch14.ts). Mechanics exist; promotion to the
 *                           default registry is a registry-scope decision for the owner.
 *   Bloodscent Swarm        RAD-domain only; "for each battlefield you've conquered this turn" needs a
 *                           turn-stamped Conquer ledger (cards-rad.ts header).
 *   Skystrike Squadron      RAD-domain only (RAD-075/167); "return a friendly gear … If you do, I cost
 *                           [2] less" — `return-gear` is not priced in the undecided additional-cost path
 *                           (actions.ts additional-cost energy reduction), so a reduction cannot be
 *                           offered yet. Recorded as a follow-up; no card-private workaround.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { ActivatedAbilitySpec } from "./activated.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { empowerCostAbility } from "./cards-empower-cost.js";
import { findBoardCard } from "./gear.js";
import { grantAssault, modifyMight, registerContinuousKeywordGrant } from "./effects.js";
import { playTokens } from "./actions.js";
import {
  friendlyTemporaryUnitCount,
  runesControlledCount,
} from "./primitives-prod-cm.js";
import type { CardInstance, GameState } from "./types.js";

// ─── Shared helpers ─────────────────────────────────────────

/** Printed-value cards are registered once; re-running a pass is a no-op. */
function registerOnce(def: CardDefinition): void {
  if (!hasCardDefinition(def.entityId)) registerCard(def);
}

/** 828.1.b: the Empowered clause is held while the live status is held. */
const isEmpoweredUnit = (_state: GameState, unit: CardInstance): boolean =>
  unit.empowered === true;

/** Empowered keyword grant (live, condition-gated) — the Serene Ascetic / Solari Sunhawk pattern. */
function grantWhileEmpowered(entityId: string, keywords: readonly string[]): void {
  registerContinuousKeywordGrant({ entityId, keywords, condition: isEmpoweredUnit });
}

/**
 * Wrap an Empower [Cost] spec so an Empowered effect that is NOT a keyword
 * (a stat / Assault stack) is applied exactly once, on the Empowering that
 * actually happens (442.1.b / 442.1.c). The base resolver (827.2) runs unchanged;
 * `apply` runs only when this call turned `empowered` from false to true.
 */
function withEmpoweredEffect(
  base: ActivatedAbilitySpec,
  entityId: string,
  apply: (state: GameState, unit: CardInstance) => void,
): ActivatedAbilitySpec {
  const baseResolve = base.resolve;
  if (baseResolve === undefined) throw new Error(`withEmpoweredEffect: ${entityId} Empower spec has no resolver`);
  return {
    ...base,
    resolve: (ctx) => {
      const wasEmpowered = findBoardCard(ctx.state, ctx.instanceId)?.empowered === true;
      baseResolve(ctx);
      if (wasEmpowered) return;
      const unit = findBoardCard(ctx.state, ctx.instanceId);
      if (unit?.empowered !== true) return;
      apply(ctx.state, unit);
    },
  };
}

// ─── 1. Frostcoat Mother (Unit) ──────────────────────────────

export const FROSTCOAT_MOTHER_ENTITY_ID = "Frostcoat Mother::Unit";

/** "[Empowered][>] I have +3 [M]." */
export const FROSTCOAT_MOTHER_MIGHT_BONUS = 3;

export const FrostcoatMother: CardDefinition = {
  entityId: FROSTCOAT_MOTHER_ENTITY_ID,
  name: "Frostcoat Mother",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["empower", "empowered"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: '[Empower] [12]: … This ability costs [1] less for each rune you control. " +
    "[Empowered][>] I have +3 [M].' — 827.1.c.3 (text altering the Empower cost), 827.2, " +
    "442.1.b/c (Might applied once per Empowering), 828.1.b (Empowered clause held while Empowered).",
  resolve: () => {},
};

function frostcoatMotherAbilities(): ActivatedAbilitySpec[] {
  return [
    withEmpoweredEffect(
      empowerCostAbility({
        energy: 12,
        energyReducedBy: (state, source) => runesControlledCount(state, source.controllerId),
      }),
      FROSTCOAT_MOTHER_ENTITY_ID,
      (state, unit) => {
        modifyMight(state, unit.instanceId, FROSTCOAT_MOTHER_MIGHT_BONUS, "whileOnBoard", FROSTCOAT_MOTHER_ENTITY_ID, unit.instanceId);
      },
    ),
  ];
}

// ─── 2. Grumpy Rockbear (Unit) ───────────────────────────────

export const GRUMPY_ROCKBEAR_ENTITY_ID = "Grumpy Rockbear::Unit";

export const GrumpyRockbear: CardDefinition = {
  entityId: GRUMPY_ROCKBEAR_ENTITY_ID,
  name: "Grumpy Rockbear",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["empower", "empowered", "deflect", "shield"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: '[Empower] [12]: … This ability costs [1] less for each rune you control. " +
    "[Empowered][>] I have [Deflect] and [Shield 3]. (+3 [M] while I'm a defender.)' — 827.1.c.3, " +
    "442.1.b/c, 828.1.b (Empowered-gated keywords), Shield 3 (defender +3 [M] is its printed reminder).",
  resolve: () => {},
};

function grumpyRockbearAbilities(): ActivatedAbilitySpec[] {
  return [
    empowerCostAbility({
      energy: 12,
      energyReducedBy: (state, source) => runesControlledCount(state, source.controllerId),
    }),
  ];
}

// ─── 3. Baccai Sandspinner (Unit) ────────────────────────────

export const BACCAI_SANDSPINNER_ENTITY_ID = "Baccai Sandspinner::Unit";

/** "[Empower] [5] … costs [3] less if you control 4 or fewer runes." */
export const BACCAI_SANDSPINNER_RUNE_LIMIT = 4;
export const BACCAI_SANDSPINNER_EMPOWER_DISCOUNT = 3;
/** "[Empowered][>] … [Assault 2]." */
export const BACCAI_SANDSPINNER_ASSAULT = 2;

export const BaccaiSandspinner: CardDefinition = {
  entityId: BACCAI_SANDSPINNER_ENTITY_ID,
  name: "Baccai Sandspinner",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["empower", "empowered", "deflect", "assault"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: '[Empower] [5]: … This ability costs [3] less if you control 4 or fewer runes. " +
    "[Empowered][>] I have [Deflect] and [Assault 2].' — 827.1.c.3, 442.1.b/c, 828.1.b " +
    "(Empowered-gated keywords; Assault 2 = +2 [M] while attacking).",
  resolve: () => {},
};

function baccaiSandspinnerAbilities(): ActivatedAbilitySpec[] {
  return [
    withEmpoweredEffect(
      empowerCostAbility({
        energy: 5,
        energyReducedBy: (state, source) =>
          runesControlledCount(state, source.controllerId) <= BACCAI_SANDSPINNER_RUNE_LIMIT
            ? BACCAI_SANDSPINNER_EMPOWER_DISCOUNT
            : 0,
      }),
      BACCAI_SANDSPINNER_ENTITY_ID,
      (state, unit) => {
        grantAssault(state, unit.instanceId, BACCAI_SANDSPINNER_ASSAULT, "whileOnBoard", BACCAI_SANDSPINNER_ENTITY_ID, unit.instanceId);
      },
    ),
  ];
}

// ─── 4. Lillia Bashful Bloom (Legend) ────────────────────────

export const LILLIA_BASHFUL_BLOOM_ENTITY_ID = "Lillia Bashful Bloom::Legend";

/** Sprite unit token with [Temporary] — "a ready 3 [M] Sprite unit token with [Temporary]" (tokens.ts). */
export const LILLIA_SPRITE_TOKEN_SPEC_ID = "Sprite::ready-temporary";

export const LilliaBashfulBloom: CardDefinition = {
  entityId: LILLIA_BASHFUL_BLOOM_ENTITY_ID,
  name: "Lillia Bashful Bloom",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["token-create", "activated-ability", "temporary-keyword"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ':rb_energy_4:, :rb_exhaust:: Play a ready 3 :rb_might: Sprite unit token with " +
    "[Temporary]. This ability costs :rb_energy_1: less for each friendly unit with [Temporary].' — " +
    "174.8 / 377.1 (Legend activated ability), 203.1, 143.3 (exhaust cost), 440.1 / 440.2 (token into " +
    "your Base), 184.1 (ready token), 816 ([Temporary]), 356.4.c.1 (Energy-only reduction).",
  resolve: () => {},
};

function lilliaBashfulBloomAbilities(): ActivatedAbilitySpec[] {
  return [
    {
      costEnergy: 4,
      costExhaust: true,
      costEnergyReduction: (state, source) => friendlyTemporaryUnitCount(state, source.controllerId),
      effectText:
        ":rb_energy_4:, :rb_exhaust:: Play a ready 3 :rb_might: Sprite unit token with [Temporary]. " +
        "This ability costs :rb_energy_1: less for each friendly unit with [Temporary].",
      resolve: (ctx) => {
        const [token] = playTokens(ctx.state, {
          specId: LILLIA_SPRITE_TOKEN_SPEC_ID,
          controllerId: ctx.playerId,
          location: "base",
          count: 1,
        });
        ctx.log(
          `Lillia Bashful Bloom: played a ready 3 Might Sprite [Temporary] token ${token?.instanceId ?? "?"} for player ${ctx.playerId} (440.2, 184.1)`,
        );
      },
    },
  ];
}

// ─── Registration ────────────────────────────────────────────

export function registerProdCmAll(): void {
  registerOnce({
    entityId: "Master Yi Unstoppable::Unit", name: "Master Yi, Unstoppable", cardType: "Unit", targets: [],
    cost: { energy: 12, powerAmount: 3, powerDomain: "Calm" },
    levelCost: [
      { atLeast: 3, energy: 2, powerAmount: 1, powerDomain: "Calm" },
      { atLeast: 6, energy: 4, powerAmount: 2, powerDomain: "Calm" },
      { atLeast: 11, energy: 6, powerAmount: 3, powerDomain: "Calm" },
    ],
    protections: [{ operation: "enemyChoice", minXp: 16 }],
    requires: ["level", "xp", "targeting", "cost-modification"], ruleBasis: "unl-059-219 / 355.9, 356.4, 824", resolve: () => {},
  });
  registerOnce(FrostcoatMother);
  registerOnce(GrumpyRockbear);
  registerOnce(BaccaiSandspinner);
  registerOnce(LilliaBashfulBloom);

  // Re-running must not re-register abilities or grants.
  if (activatedAbilitiesOf(FROSTCOAT_MOTHER_ENTITY_ID).length === 0) {
    registerActivatedAbilities(FROSTCOAT_MOTHER_ENTITY_ID, frostcoatMotherAbilities());
  }
  if (activatedAbilitiesOf(GRUMPY_ROCKBEAR_ENTITY_ID).length === 0) {
    registerActivatedAbilities(GRUMPY_ROCKBEAR_ENTITY_ID, grumpyRockbearAbilities());
  }
  if (activatedAbilitiesOf(BACCAI_SANDSPINNER_ENTITY_ID).length === 0) {
    registerActivatedAbilities(BACCAI_SANDSPINNER_ENTITY_ID, baccaiSandspinnerAbilities());
  }
  if (activatedAbilitiesOf(LILLIA_BASHFUL_BLOOM_ENTITY_ID).length === 0) {
    registerActivatedAbilities(LILLIA_BASHFUL_BLOOM_ENTITY_ID, lilliaBashfulBloomAbilities());
  }

  grantWhileEmpowered(GRUMPY_ROCKBEAR_ENTITY_ID, ["Deflect", "Shield 3"]);
  grantWhileEmpowered(BACCAI_SANDSPINNER_ENTITY_ID, ["Deflect"]);
}
