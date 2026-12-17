// packages/core/src/cards-bb2-prim1.ts
// BB2 PRIMITIVE-BATCH-1 — predicate and small-primitive wiring (new file; shared
// files only receive enum / registration / read-point edits).
//
// PRIM1-① EntersReadyCondition expansion (battlefield-control.ts::entersReadyConditionMet)
//   Consumed by actions.ts::applyPlayUnit at placement (143.4). Cards wired here:
//
//   Monch            unl-035-219  "If an opponent controls a stunned unit, I cost [2] less
//                                  and enter ready."  FULLY expressible: the cost clause is
//                                  costReductionIf "opponent-controls-stunned-unit" (read by
//                                  actions.ts::conditionalCostReductionFor), the entry clause is
//                                  entersReadyIf "opponent-controls-stunned-unit".
//   Corrupted Dragon ven-091-166 "If your score is not within 3 points of the Victory Score,
//                                  I enter ready." P2-3 also binds the attack move through the
//                                  existing Factory interpreter with the captured attack location.
//   Leona - Zealot   ogn-079-298 "If an opponent's score is within 3 points of the Victory Score,
//                                  I enter ready." Also grants a bounded penalty to stunned enemies here.
//   Breakneck Mech   sfd-071-221 "I enter ready if you control another Mech." — entry clause real;
//                                  PARTIAL: "Your Mechs have [Deflect] and [Ganking]" (tag-scoped
//                                  grant) and the battlefield-to-battlefield move are not wired here.
//
// PRIM1-③ static keyword grant [Vision]. Read live through the G1-B tag-scoped grant registry
//   (tagged-keyword-grant.ts → effects.ts::hasKeyword / grantedKeywordInstances). Granting Vision
//   is NOT playing the unit, so the grant itself never runs a Predict; the GRANTED instance's
//   "when this is played, predict" is the 817.1.b keyword-trigger path (triggers.ts::
//   queueKeywordTriggers → timing.ts::resolveKeywordTrigger → vision-predict.ts), wired by
//   commit 96f4631a / merge 93b6c373.
//
// PRIM1-FIX-R2 (registration decision, 2026-11-19) — only the cards whose printed text is FULLY
//   implemented are registered (registerBb2Prim1All):
//     REGISTERED  Monch (no supportNotes); Breakneck Mech (C: its "Your Mechs have [Deflect] and
//                 [Ganking]" is now a tag-scoped keyword grant, supportNotes cleared);
//                 Gemcraft Seer and Forecaster (2026-11-25: the played Predict of a granted
//                 Vision is now real — 817.1.b — so their supportNotes are cleared and they
//                 join the registered set).
//     P2-3 (2026-11-27): Corrupted Dragon joins the registered set with both clauses.
//   The two Vision keyword grants are installed from registerBb2Prim1All: they only fire for a
//   face-up source on the Board and are read live.
//


import type { CardDefinition, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { isMechIdentity } from "./unit-identity.js";
import { cardTagsOf } from "./card-tags.js";
import { registerTaggedKeywordGrant } from "./tagged-keyword-grant.js";
import { registerNegativeMightModifier } from "./negative-modifier.js";
import { visionAbility } from "./cards-vision.js";
import { isUnitInstance } from "./unit-type.js";
import { installStaticKeywordGrant, keywordGrantSources, type KeywordGrantExpression } from "./keyword-grant-expression.js";
import { effectiveMight, findUnit } from "./effects.js";
import { declarativeCard, resolveEffectSpecs } from "./card-effects-spec.js";

export const MONCH_ENTITY_ID = "Monch::Unit";
export const CORRUPTED_DRAGON_ENTITY_ID = "Corrupted Dragon::Unit";
export const LEONA_ZEALOT_ENTITY_ID = "Leona Zealot::Unit";
export const BREAKNECK_MECH_ENTITY_ID = "Breakneck Mech::Unit";
export const GEMCRAFT_SEER_ENTITY_ID = "Gemcraft Seer::Unit";
export const FORECASTER_ENTITY_ID = "Forecaster::Unit";

/**
 * Monch (unl-035-219) — Unit, 6 Energy (Calm), Might 6.
 * "If an opponent controls a stunned unit, I cost [2] less and enter ready."
 * Both clauses are real primitives; nothing is left out.
 */
export const Monch: CardDefinition = {
  entityId: MONCH_ENTITY_ID,
  name: "Monch",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Calm" },
  entersReadyIf: "opponent-controls-stunned-unit",
  costReductionIf: { kind: "opponent-controls-stunned-unit", energy: 2 },
  targets: [],
  requires: ["conditional", "cost-modification", "stun"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Monch — 'If an opponent controls a stunned unit, I cost [2] less and enter " +
    "ready.' — 356.1 (conditional cost, Energy-only 356.4.c.1, clamp 131.2.a), 143.4 / 383.2.a.1 " +
    "(conditional entry-state replacement), 424.1 (stunned state read live).",
  resolve: () => {},
};

/**
 * Corrupted Dragon (ven-091-166) — Unit, 10 Energy + 2 Body Power, Might 10.
 * P2-3: both the existing score-conditioned entry and the Factory attack Move are bound.
 */
const dragonEnemies: TargetSpec & { scopeToSourceBattlefield: true } = {
  description: "any number of enemy units here each with 5 Might or less",
  countMin: 0, countMax: Number.MAX_SAFE_INTEGER,
  scopeToSourceBattlefield: true,
  isValid: (state: GameState, id: string, chosen: string[], controller: PlayerId) => {
    const unit = findUnit(state, id);
    return !!unit && isUnitInstance(unit) && !unit.hidden && unit.zone === "battlefield" &&
      unit.controllerId !== controller && effectiveMight(state, unit) <= 5;
  },
};

export const CorruptedDragon: CardDefinition = declarativeCard({
  entityId: CORRUPTED_DRAGON_ENTITY_ID,
  name: "Corrupted Dragon",
  cardType: "Unit",
  cost: { energy: 10, powerAmount: 2, powerDomain: "Body" },
  entersReadyIf: "controller-score-not-within-3",
  targets: [],
  requires: ["conditional", "triggered-ability", "targeting", "move"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Corrupted Dragon — 'If your score is not within 3 points of the Victory Score, " +
    "I enter ready.' — 143.4 / 383.2.a.1 (conditional entry), 487.3 (Victory Score), " +
    "victory.ts::isScoreNearVictory (within 3). When I attack, optionally move any number of enemy units here " +
    "with live Might <= 5 to their base (383.4.e.2 / 355.13 / 355.4 / 359.3.e.5).",
  triggeredAbilities: [{ when: "attacked", optional: true, captureEventBattlefield: true,
    ruleBasis: "core-20261009: ven-091-166 / 383.4.e.2, 355.13, 355.4, 359.3.e.5",
    targets: [dragonEnemies],
    // 359.3.f / 055: Factory target predicates lack the item/event context needed
    // to retain "here" after a response moves the source or one chosen enemy.
    // Bind that one predicate, then use the existing Factory Move interpreter.
    resolve: ctx => {
      const field = ctx.item.triggerEventBattlefieldIndex;
      if (field === undefined) throw new Error("Corrupted Dragon attack lost its event Battlefield");
      resolveEffectSpecs(ctx, [{ op: "move", destination: "base", target: {
        ...dragonEnemies,
        isValid: (state, id, chosen, controller) => dragonEnemies.isValid(state, id, chosen, controller) &&
          findUnit(state, id)?.battlefieldIndex === field,
      } }]);
    },
  }],
}, []);

/**
 * Leona - Zealot (ogn-079-298) — Champion Unit, 6 Energy + 1 Calm Power, Might 6.
 */
export const LeonaZealot: CardDefinition = {
  entityId: LEONA_ZEALOT_ENTITY_ID,
  name: "Leona - Zealot",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Calm" },
  entersReadyIf: "opponent-score-within-3",
  targets: [],
  requires: ["conditional", "negative-modifier"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Leona - Zealot — 'If an opponent's score is within 3 points of the Victory Score, " +
    "I enter ready.' — 143.4 / 383.2.a.1 (conditional entry), victory.ts::opponentScoreNearVictory " +
    "(within 3). 'Stunned enemy units here have -8 [Might], to a minimum of 1 [Might].' (479.4, RADRULINGS-20261009-10)",
  resolve: () => {},
};

/**
 * Breakneck Mech (sfd-071-221) — Unit, 8 Energy + 2 Mind Power, Might 7.
 * FULL (PRIM1-FIX-R2): the entry clause is real; "Your Mechs have [Deflect] and [Ganking]" is the
 * tag-scoped keyword grant below (registered in registerBb2Prim1All). The battlefield-to-battlefield
 * move is the Ganking keyword itself (144.4.c), read live by effects.ts::hasKeyword.
 */
export const BREAKNECK_MECH_GRANT_KEYWORDS: readonly string[] = Object.freeze(["Deflect", "Ganking"]);

/**
 * "Your Mechs have [Deflect] and [Ganking]." (Breakneck Mech). A face-up Mech Unit the source's
 * controller controls, while a face-up Breakneck Mech of that controller is on the Board. The source
 * is itself a Mech (187.4, MECH_ENTITY_IDS) and so is its own recipient ("Your Mechs" includes me).
 */
function breakneckMechGrantCount(state: GameState, unit: CardInstance): number {
  if (!isActiveBoardUnit(unit) || !isMechIdentity(unit.entityId, cardTagsOf(unit, state))) return 0;
  return keywordGrantSources(state, unit.controllerId, BREAKNECK_MECH_ENTITY_ID).length;
}

export const BreakneckMech: CardDefinition = {
  entityId: BREAKNECK_MECH_ENTITY_ID,
  name: "Breakneck Mech",
  cardType: "Unit",
  cost: { energy: 8, powerAmount: 2, powerDomain: "Mind" },
  entersReadyIf: "control-another-mech",
  targets: [],
  requires: ["conditional"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Breakneck Mech — 'Your Mechs have [Deflect] and [Ganking]. (Opponents must pay " +
    "[rainbow rune] to choose us with a spell or ability. We can move from battlefield to battlefield.) " +
    "I enter ready if you control another Mech.' — 143.4 / 383.2.a.1 (conditional entry), 187.4 (Mech " +
    "identity, unit-identity.ts::isMechIdentity), 479.3 (static tag-scoped keyword grant, " +
    "tagged-keyword-grant.ts), 809 (Deflect), 144.4.c / 810 (Ganking).",
  resolve: () => {},
};

// ─── PRIM1-③ static keyword grant [Vision] (keyword only, no Predict on grant) ───

/** Is `unit` a face-up Unit on the Board (Base or Battlefield)? */
function isActiveBoardUnit(unit: CardInstance): boolean {
  return isUnitInstance(unit) && unit.hidden !== true &&
    (unit.zone === "base" || unit.zone === "battlefield");
}

/**
 * PRIM1-③ grants are expressed through the production keyword-grant expression
 * (keyword-grant-expression.ts::installStaticKeywordGrant) — no per-card predicate:
 *   Gemcraft Seer  "Other friendly units have [Vision]." → Vision 1, otherFriendly
 *     (a lone Seer gets nothing from itself, by instance identity).
 *   Forecaster     "Your Mechs have [Vision]."            → Vision 1, tag Mech (187.4 identity)
 *     (the source must be a face-up Forecaster its controller controls).
 */
const GEMCRAFT_SEER_VISION_GRANT: KeywordGrantExpression = { keyword: "Vision", level: 1, scope: "otherFriendly" };
const FORECASTER_VISION_GRANT: KeywordGrantExpression = {
  keyword: "Vision",
  level: 1,
  scope: { kind: "tag", tag: "Mech", identity: isMechIdentity },
};

/**
 * Gemcraft Seer (ogn-100-298) — Unit, 3 Energy + 1 Mind Power, Might 3.
 * FULL (2026-11-25): its own printed [Vision] is the real 817.1.b path
 * (cards-vision.ts::visionAbility), "Other friendly units have [Vision]" is the
 * keyword grant below, and the played Predict of a GRANTED instance is the
 * 817.1.b keyword-trigger path (triggers.ts::queueKeywordTriggers → vision-predict.ts).
 * REGISTERED.
 */
export const GemcraftSeer: CardDefinition = {
  entityId: GEMCRAFT_SEER_ENTITY_ID,
  name: "Gemcraft Seer",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Mind" },
  targets: [],
  requires: ["vision", "triggered-ability", "continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Gemcraft Seer — '[Vision] (When you play me, look at the top card of your Main Deck. " +
    "You may recycle it.) Other friendly units have [Vision].' — 817.1.b (printed and granted Vision = " +
    "Predict 1 on play), 437.1 / 436.1.a, 817.2 (each Vision instance triggers separately), 479.3 (static " +
    "keyword grant, tags keyword-only — granting is not playing), 131.2 (3 Energy, 1 Mind Power).",
  resolve: () => {},
  triggeredAbilities: [visionAbility("Gemcraft Seer")],
};

/**
 * Forecaster (sfd-065-221) — Unit, 2 Energy + Mind, Might 2.
 * FULL (2026-11-25): "Your Mechs have [Vision]" is the tag-scoped grant below and the
 * played Predict of a granted instance is the 817.1.b keyword-trigger path.
 * REGISTERED.
 */
export const Forecaster: CardDefinition = {
  entityId: FORECASTER_ENTITY_ID,
  name: "Forecaster",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["vision", "continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Forecaster — 'Your Mechs have [Vision].' — 479.3 (static keyword grant), 187.4 (Mech), " +
    "817.1.b ('When this is played, [Predict]' — a Mech that GAINS Vision predicts when it is played; " +
    "817.3 — Vision is a characteristic of the permanent).",
  resolve: () => {},
};

/** Every PRIM1 definition (registered or not). Use BB2_PRIM1_REGISTERED_DEFINITIONS for the registry. */
export const BB2_PRIM1_DEFINITIONS: readonly CardDefinition[] = Object.freeze([
  Monch,
  CorruptedDragon,
  LeonaZealot,
  BreakneckMech,
  GemcraftSeer,
  Forecaster,
]);

/** The subset registered globally: fully implemented printed text only. */
export const BB2_PRIM1_REGISTERED_DEFINITIONS: readonly CardDefinition[] = Object.freeze([
  Monch,
  CorruptedDragon,
  LeonaZealot,
  BreakneckMech,
  GemcraftSeer,
  Forecaster,
]);

/**
 * Idempotent global registration: the fully implemented definitions and the static keyword grants
 * (Vision: Gemcraft Seer / Forecaster; Deflect+Ganking: Breakneck Mech).
 */
export function registerBb2Prim1All(): void {
  for (const def of BB2_PRIM1_REGISTERED_DEFINITIONS) {
    if (hasCardDefinition(def.entityId)) continue;
    registerCard(def);
  }
  installStaticKeywordGrant(GEMCRAFT_SEER_ENTITY_ID, GEMCRAFT_SEER_VISION_GRANT);
  installStaticKeywordGrant(FORECASTER_ENTITY_ID, FORECASTER_VISION_GRANT);
  registerNegativeMightModifier(LEONA_ZEALOT_ENTITY_ID, [{ scope: "stunnedEnemyUnitsHere", amount: 8, minimum: 1 }]);
  registerTaggedKeywordGrant({
    sourceEntityId: BREAKNECK_MECH_ENTITY_ID,
    keywords: [...BREAKNECK_MECH_GRANT_KEYWORDS],
    appliesTo: breakneckMechGrantCount,
  });
}
