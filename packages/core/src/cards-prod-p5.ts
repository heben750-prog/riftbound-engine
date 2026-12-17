/**
 * PROD P5 — combat-keyword production batch (Assault / Shield / Tank cluster).
 *
 * Registered GLOBALLY (default registry) through `registerProdP5All()`, called
 * once from `cards-real.ts`. Every definition is built ONLY from existing
 * helpers — no new field, no new mechanism:
 *
 *   Legend activated ability   cards-legend-simple.ts pattern (174.8 / 377.1):
 *                              costExhaust + targets + grantKeyword
 *   [Tank] grant               effects.ts::grantKeyword "Tank" untilEndOfTurn
 *                              (815.1 / 815.2; tank.ts::hasTank reads hasKeyword)
 *   Printed [Shield] value     shield.ts::registerShieldValue (814.1.b.2)
 *   Defender-only +1 Might     effects.ts::effectiveMight via shieldValue (814.1.c)
 *   Buff (stacking)            effects.ts::modifyMight, sourceEntityId "buff"
 *                              (427.1.b.2 — a Buff-granting effect may ignore the
 *                              once-per-unit restriction; buffs.ts::buffUnit keeps
 *                              the non-stacking default for every other card)
 *
 * Cards in this module (rule basis: Core Rules 2026-10-09, `core-20261009:`):
 *   Shen Eye of Twilight  Legend  Calm/Order  [Action][>] :rb_exhaust:: Give a friendly unit [Tank] this turn.
 *                                             (reminder text on Tank only). W4x: the former separate
 *                                             "Eye of Twilight::Legend" entity was folded into this winner
 *                                             (D2, shared riftboundId) and its engine registration retired;
 *                                             the old id survives only as a folded-duplicate input alias
 *                                             (legacy-entity-ids.ts / deck input layer).
 *   Lee Sin Ascetic       Unit 5 Energy + 1 Calm, 5 Might   [Shield] (+1 Might while defender);
 *                                                            :rb_exhaust:: Buff me. I can have any number of buffs.
 *
 *   Rumble Mechanized Menace  BLOCKED_MECHANISM — no tag-scoped Shield aura
 *   Taric Protector           BLOCKED_MECHANISM — Shield aura cannot exclude its own source
 *   Square Up                 BLOCKED_MECHANISM — Repeat cost has no hand-discard component
 *   Banner of Conquest, Brawl, Consult the Heavens, For Demacia!, K'Sante Courageous,
 *   Party Crasher            already implemented, but RAD-domain only (cards-rad.ts /
 *                            cards-r85-batch10-a.ts / cards-r85-batch13.ts /
 *                            cards-r85-batch17.ts); not default-registered by policy
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { ActivatedAbilitySpec } from "./activated.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { grantKeyword, modifyMight } from "./effects.js";
import { findBoardCard } from "./gear.js";
import { isShieldUnit, registerShieldValue } from "./shield.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared helpers ─────────────────────────────────────────

/**
 * "[Exhaust]: Give a friendly unit [Tank] this turn." — shared by the two Eye of
 * Twilight Legends. The target is a friendly Board Unit (355.9.a.1, "a friendly
 * unit"); a target that left the Board or changed control before resolution is
 * no longer legal and nothing happens (403.2).
 */
function tankGrantAbility(sourceEntityId: string, effectText: string): ActivatedAbilitySpec {
  return {
    costExhaust: true,
    targets: [{ kind: "unit", scope: "friendly", location: "board" }],
    effectText,
    resolve: (ctx) => {
      const targetId = ctx.targetInstanceIds?.[0];
      if (targetId === undefined) {
        throw new Error(`${sourceEntityId}: [Tank] ability resolved without a target (355.9)`);
      }
      const live = findBoardCard(ctx.state, targetId);
      if (
        !live ||
        !isUnitInstance(live) ||
        (live.zone !== "base" && live.zone !== "battlefield") ||
        live.controllerId !== ctx.playerId
      ) {
        ctx.log(`${sourceEntityId}: target ${targetId} is no longer a friendly Board unit — nothing happens (403.2)`);
        return;
      }
      grantKeyword(ctx.state, targetId, "Tank", "untilEndOfTurn", sourceEntityId, ctx.instanceId);
      ctx.log(`${sourceEntityId}: ${targetId} gains [Tank] this turn (815.1 / 317.2.c)`);
    },
  };
}

// ─── 1. Shen Eye of Twilight (Legend, canonical "Shen Eye of Twilight::Legend") ──

export const SHEN_EYE_OF_TWILIGHT_ENTITY_ID = "Shen Eye of Twilight::Legend";

export const ShenEyeOfTwilight: CardDefinition = {
  entityId: SHEN_EYE_OF_TWILIGHT_ENTITY_ID,
  name: "Shen - Eye of Twilight",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["tank", "targeting", "activated-ability", "exhaust", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Shen - Eye of Twilight (VEN, canonical Shen Eye of Twilight::Legend); " +
    "'[Action][>] :rb_exhaust:: Give a friendly unit [Tank] this turn. (It must be assigned combat damage first.)' — " +
    "174.8 / 377.1 / 377.3, 174.2.b / 384.2, 143.3 / 416.2, 355.9.a.1, 403.2, 815.1 / 815.2, 317.2.c. " +
    "The parenthesised reminder restates 815.1.b and adds no effect.",
  resolve: () => {},
};

// ─── 2. Lee Sin Ascetic (Unit, canonical "Lee Sin Ascetic::Unit") ──

export const LEE_SIN_ASCETIC_ENTITY_ID = "Lee Sin Ascetic::Unit";

/** Printed "[Shield]" with the omitted X presumed 1 (814.1.b.3). */
export const LEE_SIN_ASCETIC_SHIELD = 1;

export const LeeSinAscetic: CardDefinition = {
  entityId: LEE_SIN_ASCETIC_ENTITY_ID,
  name: "Lee Sin - Ascetic",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requires: ["shield", "activated-ability", "exhaust", "buff"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Lee Sin - Ascetic (OGN, canonical Lee Sin Ascetic::Unit); " +
    "'[Shield] (+1 [M] while I'm a defender.) :rb_exhaust:: Buff me. (I get a +1 [M] buff.) " +
    "I can have any number of buffs.' — 131.2 (5 Energy + 1 Calm Power), 814.1.b.2/814.1.b.3 (printed Shield 1), " +
    "814.1.c / 814.1.d (+1 Might while defender), 143.3 / 416.2 (exhaust cost), 427.1.b (Buff), " +
    "427.1.b.2 (a Buff-granting effect ignores the once-per-unit restriction), 143.2.c (Might on the Board).",
  resolve: () => {},
};

/**
 * Lee Sin ability #0 — `:rb_exhaust:: Buff me.` Each activation places one more
 * Buff on this Unit (427.1.b.2): a +1 Might buff that is a Buff resource
 * (`sourceEntityId: "buff"`), so `buffs.ts::hasBuff` and `spendBuff` see it.
 * Buffs leave with the Unit (124.1 / 124.2 — `whileOnBoard`).
 */
function leeSinBuffAbility(): ActivatedAbilitySpec {
  return {
    costExhaust: true,
    effectText: ":rb_exhaust:: Buff me. (I get a +1 Might buff.) I can have any number of buffs.",
    resolve: (ctx) => {
      const self = findBoardCard(ctx.state, ctx.instanceId);
      if (!self || !isUnitInstance(self) || (self.zone !== "base" && self.zone !== "battlefield")) {
        ctx.log(`Lee Sin Ascetic: ${ctx.instanceId} is no longer on the Board — nothing happens (403.2)`);
        return;
      }
      modifyMight(ctx.state, ctx.instanceId, 1, "whileOnBoard", "buff", ctx.instanceId);
      ctx.log(`Lee Sin Ascetic: ${ctx.instanceId} gains a Buff (427.1.b.2)`);
    },
  };
}

// ─── Registration ───────────────────────────────────────────

/** Idempotent global registration for the PROD P5 batch. */
export function registerProdP5All(): void {
  for (const def of [ShenEyeOfTwilight, LeeSinAscetic]) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
  if (!isShieldUnit(LEE_SIN_ASCETIC_ENTITY_ID)) {
    registerShieldValue(LEE_SIN_ASCETIC_ENTITY_ID, LEE_SIN_ASCETIC_SHIELD);
  }
  if (activatedAbilitiesOf(SHEN_EYE_OF_TWILIGHT_ENTITY_ID).length === 0) {
    registerActivatedAbilities(SHEN_EYE_OF_TWILIGHT_ENTITY_ID, [
      tankGrantAbility(
        SHEN_EYE_OF_TWILIGHT_ENTITY_ID,
        ":rb_exhaust:: Give a friendly unit [Tank] this turn. (It must be assigned combat damage first.)",
      ),
    ]);
  }
  if (activatedAbilitiesOf(LEE_SIN_ASCETIC_ENTITY_ID).length === 0) {
    registerActivatedAbilities(LEE_SIN_ASCETIC_ENTITY_ID, [leeSinBuffAbility()]);
  }
}
