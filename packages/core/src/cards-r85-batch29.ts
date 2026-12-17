/**
 *
 * PURE module: importing it registers nothing. `cards-real.ts` calls
 * `registerR85Batch29All()` next to the batch 17–28 calls.
 *
 *   Morgana Vindictive    ven-017-166  Unit 5 + 1 Fury / 5, [Ambush]
 *   Mask Mother           ven-094-166  Unit 3 Chaos / 3
 *   Blastcone Fae         ogn-097-298  Unit 2 + 1 Mind / 2, [Hidden]
 *   Forsaken Baccai       ven-005-166  Unit 2 Fury / 2
 *   Eclipse Dragon        ven-016-166  Unit 8 Fury / 8, [Accelerate]
 *   Vi Peacekeeper        unl-176-219  Unit 5 + 1 Order / 5, [Ambush]
 *   Ocean Drake           ven-115-166  Unit 8 + 2 Chaos / 7
 *   Scrapyard Champion    ogn-020-298  Unit 5 + 1 Fury / 5, [Legion]
 *   Fae Porter            sfd-125-221  Unit 4 Chaos / 4
 *   Shadowblade Lurker    ven-096-166  Unit 5 Chaos / 5
 *
 * Small additive engine seams used here (all documented at their call sites):
 *  - `costReductionIf` gains `"per-card-with-name-in-trash"` (Shadowblade
 *    Lurker), read by `actions.ts::conditionalCostReductionFor`. The single
 *    same-name counting helper lives in `cost-modification.ts`.
 *  - Mask Mother uses the EXISTING `discarded` TriggerEvent (triggers.ts
 *    queueDiscardedTriggers, 423.1.b), added after the b3c batch was written.
 *
 * Status: 10 FULL.
 */
import { isBattlefieldIndex } from "./battlefield-slot.js";
import type {
  CardDefinition,
  ResolveContext,
  TargetSpec,
  TriggerTargetSpec,
} from "./carddefs.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { resolveBoardSourceUnit } from "./board-target.js";
import { isAccelerateCard, registerAccelerateCost } from "./accelerate.js";
import { beginDiscard, DiscardPauseSignal } from "./discard.js";
import {
  dealDamage,
  drawCards,
  effectiveMight,
  findUnit,
  modifyMight,
  moveCardToZone,
  moveUnitByEffect,
} from "./effects.js";
import { legionConditionMet } from "./legion.js";
import { stunUnit } from "./stun.js";
import { isDragonIdentity } from "./unit-identity.js";
import { DISCARDED_TRIGGER_WHEN } from "./triggers.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared helpers ─────────────────────────────────────────

/** A non-hidden Unit on the Board (Base or Battlefield) — 355.9.a.1. */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/** "a unit" — either controller, Base or Battlefield (355.9). */
const anyBoardUnit: TriggerTargetSpec = {
  targetKind: "object",
  description: "a unit",
  countMin: 1,
  countMax: 1,
  sourceZones: ["board"],
  cardTypes: ["Unit"],
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

/** "a friendly unit" — controller matches the ability's controller. */
const friendlyBoardUnit: TriggerTargetSpec = {
  targetKind: "object",
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  sourceZones: ["board"],
  cardTypes: ["Unit"],
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

/** "an enemy unit here" — enemy of the source's controller, at its Battlefield. */
const enemyUnitHere: TriggerTargetSpec = {
  targetKind: "object",
  description: "an enemy unit here",
  countMin: 1,
  countMax: 1,
  cardTypes: ["Unit"],
  scopeToSourceBattlefield: true,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return (
      unit !== undefined &&
      unit.zone === "battlefield" &&
      unit.controllerId !== controllerId
    );
  },
};

/** "a non-Dragon unit" on the Board (355.9 / 143.2). */
const nonDragonBoardUnit: TriggerTargetSpec = {
  targetKind: "object",
  description: "a non-Dragon unit",
  countMin: 1,
  countMax: 1,
  sourceZones: ["board"],
  cardTypes: ["Unit"],
  isValid: (state, instanceId) => {
    const unit = boardUnit(state, instanceId);
    return (
      unit !== undefined &&
      !isDragonIdentity(unit.entityId, unit.tags ?? [])
    );
  },
};

/** "-N Might this turn, to a minimum of 1" (143.2.c + minimum-1 clamp). */
function reduceMightToMinimumOne(
  state: GameState,
  instanceId: string,
  amount: number,
  sourceEntityId: string,
  sourceInstanceId: string,
): number {
  const unit = boardUnit(state, instanceId);
  if (unit === undefined) return 0;
  const reduction = Math.min(amount, Math.max(0, effectiveMight(state, unit) - 1));
  if (reduction > 0) {
    modifyMight(state, instanceId, -reduction, "untilEndOfTurn", sourceEntityId, sourceInstanceId, 1);
  }
  return reduction;
}

/** Runes the player currently controls (431.1: the Rune Board). */
function runeCount(state: GameState, playerId: PlayerId): number {
  return state.players[playerId].runeBoard.length;
}

// ─── 1. Morgana Vindictive (ven-017-166) ────────────────────

export const MORGANA_VINDICTIVE_ENTITY_ID = "Morgana Vindictive::Unit";

/**
 * 摩根娜, 复仇者 — Unit (Champion), 5 Energy + 1 Fury Power, Might 5.
 *   "[Ambush] When you play me, deal damage to a unit equal to the damage
 *    marked on it."
 *
 * 822 (Ambush is the printed passive keyword, read from CardInfo), 383.4.a.2
 * (played trigger), 355.9 (a unit), 143.2.b (damage marked), 418.6 (source).
 * The amount is read at RESOLUTION, so it sees the current marked damage.
 */
export const MorganaVindictive: CardDefinition = {
  entityId: MORGANA_VINDICTIVE_ENTITY_ID,
  name: "Morgana Vindictive",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requires: ["ambush", "triggered-ability", "targeting", "damage", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ven-017-166; '[Ambush] When you play me, deal damage to a unit equal to " +
    "the damage marked on it.' — 822.1 (Ambush), 383.4.a.2 (played), 355.9 " +
    "(a unit), 143.2.b (damage marked), 418.6 (damage source).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [anyBoardUnit],
      ruleBasis:
        "ven-017-166 — 'When you play me, deal damage to a unit equal to the " +
        "damage marked on it.' (383.4.a.2, 355.9, 143.2.b, 418.6)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
        if (target === undefined) {
          ctx.log("Morgana Vindictive: target mistargeted — damage ignored (359.3.e.5)");
          return;
        }
        const amount = target.damage;
        dealDamage(ctx.state, {
          sourceObjectId: `${ctx.item.instanceId}#ability${ctx.item.triggerAbilityIndex ?? 0}`,
          sourceType: "ability",
          responsiblePlayerId: ctx.item.controllerId,
          targetUnitId: target.instanceId,
          baseAmount: amount,
          damageProperties: {},
          originatingEffectId: MORGANA_VINDICTIVE_ENTITY_ID,
        });
        ctx.log(
          `Morgana Vindictive: dealt ${amount} to ${target.instanceId}, equal to its marked damage (143.2.b / 418.6)`,
        );
      },
    },
  ],
};

// ─── 2. Mask Mother (ven-094-166) ───────────────────────────

export const MASK_MOTHER_ENTITY_ID = "Mask Mother::Unit";
export const MASK_MOTHER_MIGHT_BONUS = 2;

/**
 * 面具母亲 — Unit, 3 Energy (Chaos), Might 3.
 *   "When you discard me, you may pay [1] to give a friendly unit +2 [Might]
 *    this turn."
 *
 * 423.1.b / 429.2: "When I am discarded" is the existing source-self
 * `discarded` event; triggers.ts::queueDiscardedTriggers evaluates the Trash
 * snapshot (the b3c batch predates that producer). "You may pay [1]" is an
 * optional ability base cost answered by `chooseTriggerCost` (403.1.b.1 /
 * 405.1). 143.2.c / 317.2.c: +2 Might this turn.
 */
export const MaskMother: CardDefinition = {
  entityId: MASK_MOTHER_ENTITY_ID,
  name: "Mask Mother",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "targeting", "temporary-modifier", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "ven-094-166; 'When you discard me, you may pay [1] to give a friendly " +
    "unit +2 [Might] this turn.' — 423.1.b/429.2 (Discarded Trigger), 403.1.b.1/" +
    "405.1 (optional [1] ability cost), 355.9 (friendly unit), 143.2.c/317.2.c.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: DISCARDED_TRIGGER_WHEN,
      cost: { energy: 1, powerAmount: 0, powerDomain: "Universal" },
      targets: [friendlyBoardUnit],
      ruleBasis:
        "ven-094-166 — 'When you discard me, you may pay [1] to give a friendly " +
        "unit +2 [Might] this turn.' (423.1.b, 403.1.b.1/405.1, 143.2.c)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
        if (target === undefined || target.controllerId !== ctx.item.controllerId) {
          ctx.log("Mask Mother: target mistargeted — no Might change (359.3.e.5)");
          return;
        }
        modifyMight(
          ctx.state,
          target.instanceId,
          MASK_MOTHER_MIGHT_BONUS,
          "untilEndOfTurn",
          MASK_MOTHER_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(
          `Mask Mother: discarded — paid [1]; ${target.instanceId} gets +${MASK_MOTHER_MIGHT_BONUS} [M] this turn (143.2.c)`,
        );
      },
    },
  ],
};

// ─── 3. Blastcone Fae (ogn-097-298) ─────────────────────────

export const BLASTCONE_FAE_ENTITY_ID = "Blastcone Fae::Unit";
export const BLASTCONE_FAE_REDUCTION = 2;

/**
 * 爆果精灵 — Unit, 2 Energy + 1 Mind Power, Might 2. [Hidden].
 *   "When you play me, give a unit -2 [Might] this turn, to a minimum of 1."
 *
 * 811 (Hidden is a passive keyword read from CardInfo), 383.4.a.2 (played),
 * 355.9 (a unit), 143.2.c + minimum-1 floor.
 */
export const BlastconeFae: CardDefinition = {
  entityId: BLASTCONE_FAE_ENTITY_ID,
  name: "Blastcone Fae",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 1, powerDomain: "Mind" },
  targets: [],
  requires: ["hidden", "triggered-ability", "targeting", "negative-modifier", "temporary-modifier"],
  supportNotes: [],
  ruleBasis:
    "ogn-097-298; '[Hidden] When you play me, give a unit -2 [Might] this " +
    "turn, to a minimum of 1 [Might].' — 811.1.a (Hidden), 383.4.a.2 (played), " +
    "355.9 (a unit), 143.2.c (temporary modifier + minimum-1 floor).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [anyBoardUnit],
      ruleBasis:
        "ogn-097-298 — 'When you play me, give a unit -2 [Might] this turn, to " +
        "a minimum of 1 [Might].' (383.4.a.2, 355.9, 143.2.c)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        if (targetId === undefined) {
          ctx.log("Blastcone Fae: no target chosen — no Might change (355.9)");
          return;
        }
        const reduction = reduceMightToMinimumOne(
          ctx.state,
          targetId,
          BLASTCONE_FAE_REDUCTION,
          BLASTCONE_FAE_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(
          `Blastcone Fae: ${targetId} gets -${reduction} [M] this turn (minimum 1; 143.2.c)`,
        );
      },
    },
  ],
};

// ─── 4. Forsaken Baccai (ven-005-166) ───────────────────────

export const FORSAKEN_BACCAI_ENTITY_ID = "Forsaken Baccai::Unit";
export const FORSAKEN_BACCAI_MIGHT_BONUS = 1;

/**
 * 被遗弃的巴凯 — Unit, 2 Energy (Fury), Might 2.
 *   "If you control fewer runes than an opponent at the start of your
 *    Beginning Phase, give me +1 [Might] this turn."
 *
 * 315.2.a (Beginning Phase point in time), 383.2.a ("your"), 383.2.a.1 (the
 * rune comparison is part of the Trigger Condition), 431.1 (Rune Board),
 * 143.2.c/317.2.c (+1 this turn).
 */
export const ForsakenBaccai: CardDefinition = {
  entityId: FORSAKEN_BACCAI_ENTITY_ID,
  name: "Forsaken Baccai",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["triggered-ability", "temporary-modifier", "turn-expiration", "channel-rune"],
  supportNotes: [],
  ruleBasis:
    "ven-005-166; 'If you control fewer runes than an opponent at the start of " +
    "your Beginning Phase, give me +1 [Might] this turn.' — 315.2.a, 383.2.a/" +
    "383.2.a.1 (condition), 431.1 (Rune Board), 143.2.c/317.2.c.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "beginningPhase",
      snapshotSourceObject: true,
      condition: (state, source, event) => {
        if (event?.kind !== "beginningPhase" || event.playerId !== source.controllerId) {
          return false;
        }
        const mine = runeCount(state, source.controllerId);
        const opponent = (1 - source.controllerId) as PlayerId;
        return mine < runeCount(state, opponent);
      },
      ruleBasis:
        "ven-005-166 — 'If you control fewer runes than an opponent at the " +
        "start of your Beginning Phase, give me +1 [Might] this turn.' (315.2.a, " +
        "383.2.a.1, 143.2.c)",
      resolve: (ctx: ResolveContext) => {
        const source = resolveBoardSourceUnit(ctx.state, ctx.item.instanceId, ctx.item.triggerSourceObjectKey);
        if (source === undefined) {
          ctx.log("Forsaken Baccai: left the Board — Might change ignored (359.3.e.5)");
          return;
        }
        modifyMight(
          ctx.state,
          source.instanceId,
          FORSAKEN_BACCAI_MIGHT_BONUS,
          "untilEndOfTurn",
          FORSAKEN_BACCAI_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(
          `Forsaken Baccai: fewer runes than the opponent — +${FORSAKEN_BACCAI_MIGHT_BONUS} [M] this turn (143.2.c)`,
        );
      },
    },
  ],
};

// ─── 5. Eclipse Dragon (ven-016-166) ────────────────────────

export const ECLIPSE_DRAGON_ENTITY_ID = "Eclipse Dragon::Unit";
export const ECLIPSE_DRAGON_RUNE_LIMIT = 4;

/**
 * 蚀日巨龙 — Unit, 8 Energy (Fury), Might 8. [Accelerate].
 *   "When I move, if you control 4 or fewer runes, draw 1."
 *
 * 355.1.a/356.1 (Accelerate optional additional cost, registered below),
 * 383.1/383.4 (moved), 383.2.a.1 (rune condition is part of the Trigger
 * Condition), 431.1 (Rune Board), 431 (draw).
 */
export const EclipseDragon: CardDefinition = {
  entityId: ECLIPSE_DRAGON_ENTITY_ID,
  name: "Eclipse Dragon",
  cardType: "Unit",
  cost: { energy: 8, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["accelerate", "triggered-ability", "draw", "channel-rune"],
  supportNotes: [],
  ruleBasis:
    "ven-016-166; '[Accelerate] When I move, if you control 4 or fewer runes, " +
    "draw 1.' — 355.1.a/356.1 (Accelerate), 383.1 (moved), 383.2.a.1 " +
    "(condition), 431.1 (Rune Board), 431 (draw).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "moved",
      condition: (state, source) =>
        runeCount(state, source.controllerId) <= ECLIPSE_DRAGON_RUNE_LIMIT,
      ruleBasis:
        "ven-016-166 — 'When I move, if you control 4 or fewer runes, draw 1.' " +
        "(383.1, 383.2.a.1, 431.1, 431)",
      resolve: (ctx: ResolveContext) => {
        drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log(
          `Eclipse Dragon: moved with 4 or fewer runes — controller ${ctx.item.controllerId} draws 1 (431)`,
        );
      },
    },
  ],
};

// ─── 6. Vi Peacekeeper (unl-176-219) ────────────────────────

export const VI_PEACEKEEPER_ENTITY_ID = "Vi Peacekeeper::Unit";

/**
 * 蔚, 和平守卫 — Unit (Champion), 5 Energy + 1 Order Power, Might 5.
 *   "[Ambush] When I attack, [Stun] an enemy unit here."
 *
 * 822.1 (Ambush), 383.4.e.2 (attacked), 355.10.a ("here" = source's
 * Battlefield), 424.1 (Stun one Unit), 424.2.a (effect-driven Stun).
 */
export const ViPeacekeeper: CardDefinition = {
  entityId: VI_PEACEKEEPER_ENTITY_ID,
  name: "Vi Peacekeeper",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: ["ambush", "stun", "triggered-ability", "targeting", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "unl-176-219; '[Ambush] When I attack, [Stun] an enemy unit here.' — 822.1 " +
    "(Ambush), 383.4.e.2 (attacked), 355.10.a ('here'), 424.1/424.2.a (Stun).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "attacked",
      targets: [enemyUnitHere],
      ruleBasis:
        "unl-176-219 — 'When I attack, [Stun] an enemy unit here.' (383.4.e.2, " +
        "355.10.a, 424.1)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
        if (target === undefined || target.zone !== "battlefield") {
          ctx.log("Vi Peacekeeper: target mistargeted — Stun ignored (359.3.e.5)");
          return;
        }
        const newlyStunned = stunUnit(ctx.state, target.instanceId, appliedByItem(ctx.item));
        ctx.log(
          newlyStunned
            ? `Vi Peacekeeper: Stunned ${target.instanceId} at battlefield ${String(target.battlefieldIndex)} (424.1)`
            : `Vi Peacekeeper: ${target.instanceId} was already Stunned — no-op (423.1.a.1)`,
        );
      },
    },
  ],
};

// ─── 7. Ocean Drake (ven-115-166) ───────────────────────────

export const OCEAN_DRAKE_ENTITY_ID = "Ocean Drake::Unit";

/**
 * 海洋巨龙 — Unit, 8 Energy + 2 Chaos Power, Might 7.
 *   "You may play me to an open battlefield.
 *    When you play me, you may return a non-Dragon unit to its owner's hand."
 *
 * 355.2.b (effect-granted play location; `playableToOpenBattlefield`),
 * 383.4.a.2 (played), 403.1 ("you may"), 355.9 (a unit target), 143.2
 * (Dragon identity read through `isDragonIdentity`), 107.6.f/056.2 (owner
 * routing in `moveCardToZone`).
 */
export const OceanDrake: CardDefinition = {
  entityId: OCEAN_DRAKE_ENTITY_ID,
  name: "Ocean Drake",
  cardType: "Unit",
  cost: { energy: 8, powerAmount: 2, powerDomain: "Chaos" },
  targets: [],
  playableToOpenBattlefield: true,
  requires: ["play-location", "triggered-ability", "targeting", "return-to-hand", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ven-115-166; 'You may play me to an open battlefield. When you play me, " +
    "you may return a non-Dragon unit to its owner's hand.' — 355.2.b, " +
    "383.4.a.2, 403.1, 355.9, 143.2 (Dragon), 107.6.f/056.2.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      optional: true,
      targets: [nonDragonBoardUnit],
      ruleBasis:
        "ven-115-166 — 'When you play me, you may return a non-Dragon unit to " +
        "its owner's hand.' (383.4.a.2, 403.1, 355.9, 143.2)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
        if (
          target === undefined ||
          isDragonIdentity(target.entityId, target.tags ?? [])
        ) {
          ctx.log(
            "Ocean Drake: target mistargeted or is a Dragon — return ignored (359.3.e.5 / 143.2)",
          );
          return;
        }
        const ownerId = target.ownerId;
        moveCardToZone(ctx.state, target, "hand");
        ctx.log(
          `Ocean Drake: returned ${targetId} to owner ${ownerId}'s hand (107.6.f)`,
        );
      },
    },
  ],
};

// ─── 8. Scrapyard Champion (ogn-020-298) ────────────────────

export const SCRAPYARD_CHAMPION_ENTITY_ID = "Scrapyard Champion::Unit";
export const SCRAPYARD_CHAMPION_DISCARD = 2;
export const SCRAPYARD_CHAMPION_DRAW = 2;

/**
 * 废料场冠军 — Unit, 5 Energy + 1 Fury Power, Might 5. [Legion].
 *   "[Legion] — When you play me, discard 2, then draw 2."
 *
 * 135.2.e.7.a (Legion via `legionConditionMet` at the Condition), 383.4.a.2
 * (played), 423.1/422.4 (discard pause and clamp), 431 (draw).
 */
export const ScrapyardChampion: CardDefinition = {
  entityId: SCRAPYARD_CHAMPION_ENTITY_ID,
  name: "Scrapyard Champion",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requires: ["legion", "triggered-ability", "discard", "draw", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-020-298; '[Legion] — When you play me, discard 2, then draw 2.' — " +
    "135.2.e.7.a (Legion), 383.4.a.2 (played), 423.1/422.4 (discard), 431 (draw).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      condition: (state, source) =>
        legionConditionMet(state, source.controllerId, source.instanceId),
      ruleBasis:
        "ogn-020-298 — '[Legion] When you play me, discard 2, then draw 2.' " +
        "(135.2.e.7.a, 383.4.a.2, 423.1, 431)",
      resolve: (ctx: ResolveContext) => {
        const item = ctx.item;
        if (item.discardAnswered !== true) {
          if (
            beginDiscard(
              ctx.state,
              item.chainItemId,
              item.controllerId,
              SCRAPYARD_CHAMPION_DISCARD,
            )
          ) {
            ctx.log(
              `Scrapyard Champion: player ${item.controllerId} must discard ${SCRAPYARD_CHAMPION_DISCARD} first (423.1.a)`,
            );
            throw new DiscardPauseSignal();
          }
          ctx.log("Scrapyard Champion: no cards in hand — discard instruction ignored (422.4)");
        }
        drawCards(ctx.state, item.controllerId, SCRAPYARD_CHAMPION_DRAW, ctx.rng);
        ctx.log(
          `Scrapyard Champion: player ${item.controllerId} draws ${SCRAPYARD_CHAMPION_DRAW} after discarding (431)`,
        );
      },
    },
  ],
};

// ─── 9. Fae Porter (sfd-125-221) ────────────────────────────

export const FAE_PORTER_ENTITY_ID = "Fae Porter::Unit";

/**
 * The Move Fae Porter would make, or `undefined` when it would do nothing.
 * Shared by the pay gate (`costViable`, checked BEFORE the Chaos is spent) and
 * the resolver, so "worth paying" and "does something" cannot diverge.
 *   - the chosen unit must still be a unit its controller controls on the Board
 *     (355.9 / 359.3.e.5);
 *   - the destination is the battlefield the source moved to (383.1);
 *   - a unit already at that destination is not moved (355.4.a).
 */
function faePorterMove(
  state: GameState,
  item: { targetInstanceIds: readonly string[]; controllerId: PlayerId; triggerEventBattlefieldIndex?: number; instanceId: string },
): { target: CardInstance; destination: number } | undefined {
  const targetId = item.targetInstanceIds[0];
  const target = targetId === undefined ? undefined : boardUnit(state, targetId);
  if (target === undefined || target.controllerId !== item.controllerId) return undefined;
  const source = findUnit(state, item.instanceId);
  const destination =
    item.triggerEventBattlefieldIndex ??
    (source?.zone === "battlefield" ? source.battlefieldIndex : undefined);
  if (!isBattlefieldIndex(state, destination)) return undefined;
  if (target.zone === "battlefield" && target.battlefieldIndex === destination) return undefined;
  return { target, destination };
}

/**
 * 妖精搬运工 — Unit, 4 Energy (Chaos), Might 4.
 *   "When I move to a battlefield, you may pay [Chaos] to move a unit you
 *    control to the same battlefield."
 *
 * 383.1 (movedToBattlefield), 403.1.b.1/405.1 (optional 1 Chaos Power ability
 * cost, answered by `chooseTriggerCost`), 403.2/355.9 (a unit you control),
 * 355.4 (effect Move) with 355.4.a guarding the no-op destination.
 */
export const FaePorter: CardDefinition = {
  entityId: FAE_PORTER_ENTITY_ID,
  name: "Fae Porter",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "targeting", "forced-move", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "sfd-125-221; 'When I move to a battlefield, you may pay [Chaos] to move a " +
    "unit you control to the same battlefield.' — 383.1 (movedToBattlefield), " +
    "403.1.b.1/405.1 (optional Chaos Power cost), 355.9 (a unit you control), " +
    "355.4/355.4.a (effect Move; destination may not be the current one).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "movedToBattlefield",
      cost: { energy: 0, powerAmount: 1, powerDomain: "Chaos" },
      targets: [friendlyBoardUnit],
      // 355.4.a / 403.1.b.1: offer and accept the Chaos payment only when the
      // Move would actually happen; otherwise the payment is wasted (355.4.a).
      costViable: (state, item) => faePorterMove(state, item) !== undefined,
      ruleBasis:
        "sfd-125-221 — 'When I move to a battlefield, you may pay [Chaos] to " +
        "move a unit you control to the same battlefield.' (383.1, 403.1.b.1, " +
        "355.9, 355.4)",
      resolve: (ctx: ResolveContext) => {
        const move = faePorterMove(ctx.state, ctx.item);
        if (move === undefined) {
          ctx.log("Fae Porter: no legal Move after payment — Move ignored (359.3.e.5 / 355.4.a)");
          return;
        }
        moveUnitByEffect(ctx.state, move.target.instanceId, move.destination, "effectMove");
        ctx.log(
          `Fae Porter: paid [Chaos] — moved ${move.target.instanceId} to battlefield ${move.destination} (355.4)`,
        );
      },
    },
  ],
};

// ─── 10. Shadowblade Lurker (ven-096-166) ───────────────────

export const SHADOWBLADE_LURKER_ENTITY_ID = "Shadowblade Lurker::Unit";
export const SHADOWBLADE_LURKER_REDUCTION_PER_COPY = 2;

/**
 * 影刃潜伏者 — Unit, 5 Energy (Chaos), Might 5.
 *   "I cost [2] less for each card with my name in your trash."
 *
 * 356.1/356.4.c.1 (Energy-only reduction), 131.2.a (clamp at zero), 108.2
 * (your Trash). The count is read live through
 * `actions.ts::conditionalCostReductionFor` and the same-name helper in
 * `cost-modification.ts`, so enumeration, validation and payment agree.
 */
export const ShadowbladeLurker: CardDefinition = {
  entityId: SHADOWBLADE_LURKER_ENTITY_ID,
  name: "Shadowblade Lurker",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  costReductionIf: {
    kind: "per-card-with-name-in-trash",
    energyPerCard: SHADOWBLADE_LURKER_REDUCTION_PER_COPY,
  },
  requires: ["cost-modification"],
  supportNotes: [],
  ruleBasis:
    "ven-096-166; 'I cost [2] less for each card with my name in your trash.' " +
    "— 356.1/356.4.c.1 (Energy-only), 131.2.a (clamp at zero), 108.2 (your " +
    "Trash), actions.ts::conditionalCostReductionFor.",
  resolve: () => {},
};

// ─── Batch 29 list / registration ──────────────────────────

export const R85_BATCH29_GLOBAL_DEFINITIONS: readonly CardDefinition[] = [
  MorganaVindictive,
  MaskMother,
  BlastconeFae,
  ForsakenBaccai,
  EclipseDragon,
  ViPeacekeeper,
  OceanDrake,
  ScrapyardChampion,
  FaePorter,
  ShadowbladeLurker,
];

/** Idempotent global registration. */
export function registerR85Batch29GlobalDefinitions(): void {
  for (const def of R85_BATCH29_GLOBAL_DEFINITIONS) {
    if (hasCardDefinition(def.entityId)) continue;
    registerCard(def);
  }
}

/** Idempotent [Accelerate] cost registration (Eclipse Dragon). */
export function registerR85Batch29Accelerate(): void {
  if (isAccelerateCard(ECLIPSE_DRAGON_ENTITY_ID)) return;
  registerAccelerateCost(ECLIPSE_DRAGON_ENTITY_ID, { energy: 1, powerDomain: "Fury" });
}

/** Everything this batch registers, in one call. */
export function registerR85Batch29All(): void {
  registerR85Batch29GlobalDefinitions();
  registerR85Batch29Accelerate();
}
