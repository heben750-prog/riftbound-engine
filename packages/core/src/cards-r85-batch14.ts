/**
 *
 * The definitions are appended to the RAD domain list in `cards-rad.ts`, so
 * they enter the engine only through `registerRadCardDefinitions()` (RAD
 * opt-in). `allCardDefinitions()` and every census/coverage data file are
 * untouched.
 *
 * sidecar), never from a summary. All ten brief entries match the card face;
 * no divergence had to be resolved this batch.
 *
 *  1. Iridescent Avian       rad-027-167 Unit 3/3 Calm; ":rb_exhaust: [Buff] a
 *     unit. If it's already buffed, give it +2 [M] this turn instead."
 *  2. Explosimian            rad-094-167 Unit 6/6 Chaos; "When I hold, play
 *     three Bomb gear tokens to a single battlefield."
 *  3. The Good Stuff         rad-106-167 Gear 3 + 1 Body, [Deploy]; when you
 *     play this, discard 1 then draw 3; when you hold here, return this to its
 *     owner's hand.
 *  4. Demacian Illuminators  rad-131-167 Unit 3 + 1 Order / 3; when one or
 *     more friendly units die, [Buff] a friendly unit.
 *  5. Ruined Monastery       rad-166-167 Battlefield; when you conquer here,
 *     you may discard 1 and channel 1 rune exhausted.
 *  6. Disposal Expert        rad-093-167 Unit 4/3 Fury; I enter ready if you
 *     control no other units; [Disarm 2].
 *  7. Evelynn                rad-090-167 Unit 5 + 1 Body / 5, [Ambush]; when you
 *     play a card from face down, ready me and give me +1 [M] this turn.
 *  8. Sett                   rad-183-167 Unit 4 + 1 Order / 5, [Tank]; I get +1
 *     [M] for each buffed friendly unit at my battlefield.
 *  9. Dune Devourer          rad-125-167 Unit 7 + 1 Order / 7, [Deflect]; you
 *     may kill a friendly unit as an additional cost; if you do, I cost 2 less.
 * 10. Shimmering Swimmer     rad-014-167 Unit 3/3 Fury; you may kill a friendly
 *     unit or gear as an additional cost; if you did, when you play me deal 2
 *     to a unit.
 *
 *  - `AdditionalCostSpec` gained `kill-unit-or-gear` and an optional
 *    `energyReduction` on the kill forms (Shimmering Swimmer / Dune Devourer).
 *  - `EntersReadyCondition` gained `you-control-no-other-units` (Disposal
 *    Expert).
 *  - `CardDefinition.mightPerBuffedFriendlyUnitAtBattlefield` (Sett).
 *  - `TriggerEvent.cardPlayed` gained the optional `fromFacedown` fact, emitted
 *    by `playFromHidden`, so Evelynn's source-other trigger can see it.
 * All four are additive: no existing card declares them, so the old pool's
 * behaviour and semantic hashes are unchanged.
 */
import { isBattlefieldIndex } from "./battlefield-slot.js";
import { resolveBoardObject } from "./board-target.js";
import type {
  CardDefinition,
  ResolveContext,
  TargetSpec,
  TriggerTargetSpec,
} from "./carddefs.js";
import type { ActivatedAbilitySpec } from "./activated.js";
import {
  dealDamage,
  discardEffectOutcome,
  drawCards,
  findUnit,
  modifyMight,
  moveCardToZone,
  readyUnit,
  resolveInstructions,
  type Instruction,
} from "./effects.js";
import { buffUnit, hasBuff } from "./buffs.js";
import { beginDiscard, DiscardPauseSignal } from "./discard.js";
import { playTokens } from "./actions.js";
import { channelRunes } from "./resources.js";
import { findBoardCard } from "./gear.js";
import {
  CARD_PLAYED_TRIGGER_WHEN,
  UNIT_DIED_TRIGGER_WHEN,
} from "./triggers.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { appliedByActivated, appliedByItem } from "./seam-events-s1.js";
import { isFaceUpUnit, isUnitInstance } from "./unit-type.js";

// ─── Shared helpers ─────────────────────────────────────────

/** A non-hidden Board Unit (Base or Battlefield) — 355.9.a.1 / 811.1.c.1. */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/** "a unit" — either player's non-hidden Board Unit (355.9). */
const anyBoardUnit: TargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

/** "a unit" in trigger shape (403.2). */
const anyUnitTriggerTarget: TriggerTargetSpec = {
  targetKind: "object",
  description: "a unit",
  countMin: 1,
  countMax: 1,
  sourceZones: ["board"],
  cardTypes: ["Unit"],
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

/** "a friendly unit" in trigger shape (403.2). */
const friendlyUnitTriggerTarget: TriggerTargetSpec = {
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

// ─── 1. Iridescent Avian (rad-027-167) ─────────────────────

export const IRIDESCENT_AVIAN_ENTITY_ID = "Iridescent Avian::Unit";
/** Printed ":rb_exhaust: ... If it's already buffed ... +2 [M] this turn." */
export const IRIDESCENT_AVIAN_ALTERNATE_MIGHT = 2;

/**
 * Unit, 3 Energy, Might 3 (Calm). Printed:
 *   ":rb_exhaust:: [Buff] a unit. If it's already buffed, give it +2 [M] this
 *    turn instead. (To buff a unit, give it a +1 [M] buff if it doesn't have
 *    one.)"
 *
 * 377.1/203.1: the leading ":rb_exhaust:" is a base cost — the source must be
 * ready and becomes exhausted. The effect is one mandatory target, "a unit"
 * (either player's Board Unit, 355.9). `buffs.ts::hasBuff` is the one [Buff]
 * predicate: when the target already carries a buff resource the alternative
 * clause applies and the +2 is a `untilEndOfTurn` Might modifier
 * (143.2.c/317.2.c); otherwise the one Buff primitive runs (427.1.b, no
 * stacking).
 *
 * The activated ability itself is registered by the RAD opt-in in
 * `cards-rad.ts` (this module is pure).
 */
export const IridescentAvian: CardDefinition = {
  entityId: IRIDESCENT_AVIAN_ENTITY_ID,
  name: "Iridescent Avian",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["activated-ability", "buff", "targeting", "temporary-modifier", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "rad-027-167; ':rb_exhaust:: [Buff] a unit. If it's already buffed, give " +
    "it +2 [M] this turn instead.' — 377.1/203.1 (activated ability; Exhaust " +
    "base cost), 355.9 (a unit), 427.1.b/823.1.b (Buff, no stacking), " +
    "143.2.c/317.2.c (+2 Might this turn), 158.1 (alternative branch), 416.2 " +
    "(Exhaust).",
  resolve: () => {},
};

/** The printed activated ability, registered by the RAD opt-in. */
export const IRIDESCENT_AVIAN_ACTIVATION: ActivatedAbilitySpec = {
  costExhaust: true,
  targets: [{ kind: "unit", scope: "any", location: "board" }],
  effectText: "[T]: [Buff] a unit. If it's already buffed, give it +2 [M] this turn instead.",
  resolve: (ctx) => {
    const targetId =
      ctx.targetInstanceIds?.[0] ?? activatedTargetFromChain(ctx.state, ctx.instanceId);
    if (targetId === undefined) {
      throw new Error("Iridescent Avian activated ability resolved without its target");
    }
    const target = boardUnit(ctx.state, targetId);
    if (target === undefined) {
      ctx.log(
        `Iridescent Avian: target ${targetId} is no longer a Board Unit — no effect (359.3.e.5)`,
      );
      return;
    }
    if (hasBuff(target)) {
      modifyMight(
        ctx.state,
        target.instanceId,
        IRIDESCENT_AVIAN_ALTERNATE_MIGHT,
        "untilEndOfTurn",
        IRIDESCENT_AVIAN_ENTITY_ID,
        ctx.instanceId,
      );
      ctx.log(
        `Iridescent Avian: ${target.instanceId} was already buffed — gave +${IRIDESCENT_AVIAN_ALTERNATE_MIGHT} [M] this turn instead (143.2.c)`,
      );
      return;
    }
    const gained = buffUnit(ctx.state, target.instanceId, appliedByActivated(ctx));
    ctx.log(
      gained
        ? `Iridescent Avian: buffed ${target.instanceId} (+1 [M]; 427.1.b)`
        : `Iridescent Avian: ${target.instanceId} already has a buff — no additional buff (427.1.b.1)`,
    );
  },
};

/**
 * Activated resolution reads the target off the Chain item when the context
 * does not carry it (same seam as cards-b3d-scan-batch.ts). Kept local so the
 * card module owns no registry.
 */
function activatedTargetFromChain(state: GameState, instanceId: string): string | undefined {
  const item = [...state.chain]
    .reverse()
    .find(
      (candidate) =>
        candidate.instanceId === instanceId &&
        candidate.itemType === "activatedAbility",
    );
  return item?.targetInstanceIds[0];
}

// ─── 2. Explosimian (rad-094-167) ──────────────────────────

export const EXPLOSIMIAN_ENTITY_ID = "Explosimian::Unit";
/** Printed "play three Bomb gear tokens to a single battlefield". */
export const EXPLOSIMIAN_BOMB_COUNT = 3;

/**
 * Unit, 6 Energy, Might 6 (Chaos). Printed:
 *   "When I hold, play three Bomb gear tokens to a single battlefield. (They
 *    have [Deploy]. When each dies, deal 2 to an enemy there and kill your
 *    other Bombs there.)"
 *
 * 471.2/473.2.b/383.4.d.2: the Hold Score event names the Battlefield that
 * Scored; presence is a location fact on the source. "to a single battlefield"
 * is a LOCATION choice (355.10.d), declared as `requiresBattlefieldChoice` so
 * the controller picks it at finalization and it arrives on
 * `ChainItem.battlefieldChoice` — never as a card target. 440.2/184.1 create
 * the three `Bomb::base` Gear tokens at that Battlefield, exhausted.
 */
export const Explosimian: CardDefinition = {
  entityId: EXPLOSIMIAN_ENTITY_ID,
  name: "Explosimian",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "battlefield-choice", "token-create"],
  supportNotes: [],
  ruleBasis:
    "rad-094-167; 'When I hold, play three Bomb gear tokens to a single " +
    "battlefield.' — 471.2/473.2.b/383.4.d.2 (Hold Score event), 355.10.d " +
    "(Battlefield Location choice, not a card target), 440.2/184.1 (three " +
    "Bomb Gear tokens at that Battlefield, exhausted), 187.12 (Bomb token " +
    "body).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      requiresBattlefieldChoice: true,
      ruleBasis:
        "rad-094-167 — 'When I hold, play three Bomb gear tokens to a single " +
        "battlefield.' (473.2.b, 355.10.d, 440.2, 184.1)",
      resolve: (ctx: ResolveContext) => {
        const chosen = ctx.item.battlefieldChoice;
        if (!isBattlefieldIndex(ctx.state, chosen)) {
          ctx.log(
            `Explosimian: no valid battlefield choice (${String(chosen)}) — no tokens (355.10.d)`,
          );
          return;
        }
        if (ctx.state.battlefields[chosen] === undefined) {
          ctx.log("Explosimian: chosen battlefield does not exist — no tokens (355.10.d)");
          return;
        }
        const tokens = playTokens(ctx.state, {
          specId: "Bomb::base",
          controllerId: ctx.item.controllerId,
          location: chosen,
          count: EXPLOSIMIAN_BOMB_COUNT,
        });
        ctx.log(
          `Explosimian: played ${tokens.length} Bomb token(s) at battlefield ${chosen} (473.2.b / 440.2)`,
        );
      },
    },
  ],
};

// ─── 3. The Good Stuff (rad-106-167) ───────────────────────

export const THE_GOOD_STUFF_ENTITY_ID = "The Good Stuff::Gear";
export const THE_GOOD_STUFF_DRAW_COUNT = 3;

/**
 * Gear, 3 Energy + 1 Body, non-equippable. Printed:
 *   "[Deploy] (Play this only to a battlefield. When an opponent holds here,
 *    kill this.)"
 *   "When you play this, discard 1, then draw 3."
 *   "When you hold here, return this to its owner's hand."
 *
 * 830.1.a/830.1.b: Deploy permission and opponent-hold self-kill are the
 * keyword pipeline's. 383.4.a.2: the played half runs the same discarding
 * pause as Lunar Boon (423.1.a / 422.4) and then the single `drawCards`
 * primitive (431). 473.2.b / 383.4.d.2: the Hold half is the `held` trigger
 * of the Gear present at the Battlefield that Scored; `moveCardToZone` is the
 * one owner-routed return-to-hand primitive (107.6.f / 056.2 / 435).
 */
export const TheGoodStuff: CardDefinition = {
  entityId: THE_GOOD_STUFF_ENTITY_ID,
  name: "The Good Stuff",
  cardType: "Gear",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Chaos" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Chaos" },
    equippable: false,
  },
  targets: [],
  requires: ["gear", "deploy", "triggered-ability", "discard", "draw", "return-to-hand"],
  supportNotes: [],
  ruleBasis:
    "rad-106-167; '[Deploy] When you play this, discard 1, then draw 3. When " +
    "you hold here, return this to its owner's hand.' — 830.1.a/830.1.b " +
    "(Deploy), 383.4.a.2 (played Play Effect), 423.1.a/422.4 (discard chosen " +
    "by the controller; empty hand negates it), 431 (draw 3 with Burn Out), " +
    "473.2.b/383.4.d.2 (Hold Score event), 107.6.f/056.2/435 (owner-routed " +
    "return to hand).",
  resolve: () => {
    throw new Error(
      "The Good Stuff::Gear has no chain-resolve path (Gear; Deploy is off-chain)",
    );
  },
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "rad-106-167 — 'When you play this, discard 1, then draw 3.' " +
        "(383.4.a.2, 423.1.a, 422.4, 431)",
      resolve: (ctx: ResolveContext) => {
        const item = ctx.item;
        const instructions: Instruction[] = [
          () => {
            if (item.discardAnswered === true) {
              return discardEffectOutcome(
                ctx.state,
                item.controllerId,
                1,
                item.discardPicked?.length ?? 0,
              );
            }
            if (beginDiscard(ctx.state, item.chainItemId, item.controllerId, 1)) {
              ctx.log(
                `The Good Stuff: player ${item.controllerId} must discard 1 before drawing (423.1.a)`,
              );
              throw new DiscardPauseSignal();
            }
            return discardEffectOutcome(ctx.state, item.controllerId, 1);
          },
          () => {
            drawCards(ctx.state, item.controllerId, THE_GOOD_STUFF_DRAW_COUNT, ctx.rng);
            ctx.log(
              `The Good Stuff: player ${item.controllerId} draws ${THE_GOOD_STUFF_DRAW_COUNT} after discarding (431)`,
            );
          },
        ];
        resolveInstructions(ctx.state, instructions, ctx.rng, item, { linked: [1] });
      },
    },
    {
      when: "held",
      ruleBasis:
        "rad-106-167 — 'When you hold here, return this to its owner's hand.' " +
        "(473.2.b/383.4.d.2, 107.6.f/056.2/435)",
      resolve: (ctx: ResolveContext) => {
        const gear = findBoardCard(ctx.state, ctx.item.instanceId);
        if (gear === undefined || gear.cardType !== "Gear") {
          ctx.log(
            "The Good Stuff: source is no longer a Board Gear — return ignored (383.2.c.2)",
          );
          return;
        }
        const ownerId = gear.ownerId;
        moveCardToZone(ctx.state, gear, "hand");
        ctx.log(
          `The Good Stuff: Hold at battlefield ${String(ctx.item.battlefieldChoice ?? ctx.item.instanceId)} — returned to owner ${ownerId}'s hand (473.2.b)`,
        );
      },
    },
  ],
};

// ─── 4. Demacian Illuminators (rad-131-167) ────────────────

export const DEMACIAN_ILLUMINATORS_ENTITY_ID = "Demacian Illuminators::Unit";

/**
 * Unit, 3 Energy + 1 Order, Might 3. Printed:
 *   "When one or more friendly units die, [Buff] a friendly unit."
 *
 * 383.2.c/383.4: "when a unit dies" is the `unitDied` source-OTHER event; the
 * "friendly" restriction is the ability Condition reading the death snapshot
 * (`event.playerId`, controller at death, 383.3.a). The printed "one or more"
 * is the trigger pass's existing per-ability de-duplication (383.1.b): several
 * deaths in one drain queue at most one instance of this ability. The effect
 * is the one Buff primitive (427.1.b, no stacking).
 */
export const DemacianIlluminators: CardDefinition = {
  entityId: DEMACIAN_ILLUMINATORS_ENTITY_ID,
  name: "Demacian Illuminators",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "targeting", "buff"],
  supportNotes: [],
  ruleBasis:
    "rad-131-167; 'When one or more friendly units die, [Buff] a friendly " +
    "unit.' — 383.2.c/383.4 (unitDied event), 383.2.a.1 (friendly, read from " +
    "the death snapshot 383.3.a), 383.1.b (one trigger per simultaneous " +
    "fulfilment), 403.2 (target chosen at finalization), 427.1.b (Buff, no " +
    "stacking).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: UNIT_DIED_TRIGGER_WHEN,
      oneOrMorePerBatch: true,
      targets: [friendlyUnitTriggerTarget],
      condition: (_state, source, event) =>
        event?.kind === "unitDied" && event.playerId === source.controllerId,
      ruleBasis:
        "rad-131-167 — 'When one or more friendly units die, [Buff] a friendly " +
        "unit.' (383.2.c/383.4, 383.2.a.1, 383.3.a, 403.2, 427.1.b)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const unit = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
        if (unit === undefined || unit.controllerId !== ctx.item.controllerId) {
          ctx.log(
            "Demacian Illuminators: target mistargeted — Buff ignored (359.3.e.5)",
          );
          return;
        }
        const gained = buffUnit(ctx.state, unit.instanceId, appliedByItem(ctx.item));
        ctx.log(
          gained
            ? `Demacian Illuminators: buffed ${unit.instanceId} (+1 [M]; 427.1.b)`
            : `Demacian Illuminators: ${unit.instanceId} already buffed — no additional buff (427.1.b.1)`,
        );
      },
    },
  ],
};

// ─── 5. Ruined Monastery (rad-166-167) ─────────────────────

export const RUINED_MONASTERY_ENTITY_ID = "Ruined Monastery::Battlefield";
/** Battlefields are never played: 0 is the inert placeholder cost. */
export const RUINED_MONASTERY_COST = Object.freeze({
  energy: 0,
  powerAmount: 0,
  powerDomain: "Colorless",
});

/**
 * Battlefield (Colorless). Printed:
 *   "When you conquer here, you may discard 1 and channel 1 rune exhausted."
 *
 * 473.2.a/383.4.c.2: the Conquer Score event names the Battlefield that
 * Scored. 403.1: "you may" makes the whole trigger optional, answered by
 * `finalizeTrigger` (`perform: false` declines it). Once performed, the two
 * instructions are printed in order (158.1): the discard uses the same pause
 * as Zaun Warrens (423.1.a / 422.4) and the channel is
 * `resources.ts::channelRunes(..., { arriveExhausted: true })` (431.2).
 */
export const RuinedMonastery: CardDefinition = {
  entityId: RUINED_MONASTERY_ENTITY_ID,
  name: "Ruined Monastery",
  cardType: "Battlefield",
  cost: RUINED_MONASTERY_COST,
  targets: [],
  requires: ["triggered-ability", "discard", "channel-rune"],
  supportNotes: [],
  ruleBasis:
    "rad-166-167; 'When you conquer here, you may discard 1 and channel 1 " +
    "rune exhausted.' — 473.2.a/383.4.c.2 (Conquer Score ability), 403.1 " +
    "('you may' decided at finalization), 423.1.a/422.4 (discard), 431.2 " +
    "(channeled runes enter exhausted), 431.3 (channel as many as possible), " +
    "158.1 (printed instruction order).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      optional: true,
      ruleBasis:
        "rad-166-167 — 'When you conquer here, you may discard 1 and channel " +
        "1 rune exhausted.' (473.2.a, 403.1, 423.1.a, 431.2)",
      resolve: (ctx: ResolveContext) => {
        const item = ctx.item;
        const instructions: Instruction[] = [
          () => {
            if (item.discardAnswered === true) {
              return discardEffectOutcome(
                ctx.state,
                item.controllerId,
                1,
                item.discardPicked?.length ?? 0,
              );
            }
            if (beginDiscard(ctx.state, item.chainItemId, item.controllerId, 1)) {
              ctx.log(
                `Ruined Monastery: player ${item.controllerId} must discard 1 (423.1.a)`,
              );
              throw new DiscardPauseSignal();
            }
            return discardEffectOutcome(ctx.state, item.controllerId, 1);
          },
          () => {
            const channeled = channelRunes(ctx.state, item.controllerId, 1, {
              arriveExhausted: true,
            });
            ctx.log(
              `Ruined Monastery: channeled ${channeled.length} rune(s) exhausted (431.2)`,
            );
          },
        ];
        resolveInstructions(ctx.state, instructions, ctx.rng, item, { linked: [1] });
      },
    },
  ],
};

// ─── 6. Disposal Expert (rad-093-167) ──────────────────────

export const DISPOSAL_EXPERT_ENTITY_ID = "Disposal Expert::Unit";

/**
 * Unit, 4 Energy, Might 3 (Fury). Printed:
 *   "I enter ready if you control no other units."
 *   "[Disarm 2] (When I attack, give an enemy unit here -2 [M] this turn.)"
 *
 * 143.4: the entry state is a one-time replacement, evaluated before the played
 * card is placed, so every controlled Board Unit is an "other" unit. The new
 * closed `EntersReadyCondition` member is read only by
 * `battlefield-control.ts::entersReadyConditionMet`. [Disarm 2] is a printed
 * keyword read from the instance list (831.1.b/831.1.c.2); the keyword pipeline
 * owns its single Attack Trigger (831.1.d.1).
 */
export const DisposalExpert: CardDefinition = {
  entityId: DISPOSAL_EXPERT_ENTITY_ID,
  name: "Disposal Expert",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  entersReadyIf: "you-control-no-other-units",
  requires: ["disarm", "conditional"],
  supportNotes: [],
  ruleBasis:
    "rad-093-167; 'I enter ready if you control no other units. [Disarm 2]' " +
    "— 143.4 (entry-state replacement), 831.1.b/831.1.c.2/831.1.d.1 (Disarm 2 " +
    "Attack Trigger, one summed trigger), 143.2.c/317.2.c (-2 Might until end " +
    "of turn via disarm.ts).",
  resolve: () => {},
};

// ─── 7. Evelynn (rad-090-167) ──────────────────────────────

export const EVELYNN_ENTITY_ID = "Evelynn::Unit";
/** Printed "+1 [M] this turn". */
export const EVELYNN_MIGHT_BONUS = 1;

/**
 * Unit, 5 Energy + 1 Body, Might 5, [Ambush]. Printed:
 *   "[Ambush] (You may play me as a [Reaction] to a battlefield where you
 *    have units.)"
 *   "When you play a card from face down, ready me and give me +1 [M] this
 *    turn."
 *
 * 822.1.b: [Ambush] is the printed keyword, read from the CardLookup list by
 * `ambush.ts`; the definition only declares the dependency. 811.1.b/811.1.c.3:
 * playing from the Facedown Zone is a real play, and the generic `cardPlayed`
 * event now carries `fromFacedown: true` for that path. The trigger is
 * source-OTHER (the played card is the event subject), so `cardPlayed` — not
 * `played` — is the correct shape; its Condition requires the player to be this
 * source's controller ("you"). The effect readies the source (416.1/415.1.c)
 * and adds +1 Might this turn (143.2.c/317.2.c), re-checking that the source is
 * still the same Board object at resolution (124).
 */
export const Evelynn: CardDefinition = {
  entityId: EVELYNN_ENTITY_ID,
  name: "Evelynn",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  requires: ["ambush", "triggered-ability", "ready", "temporary-modifier", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "rad-090-167; '[Ambush] When you play a card from face down, ready me and " +
    "give me +1 [M] this turn.' — 822.1.b (Ambush), 811.1.b/811.1.c.3 (a play " +
    "from facedown is a play; cardPlayed.fromFacedown), 383.2.a.1 ('you' = the " +
    "source's controller), 416.1/415.1.c (Ready), 143.2.c/317.2.c (+1 Might " +
    "this turn), 124 (both instructions refer to the original Board object).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: CARD_PLAYED_TRIGGER_WHEN,
      snapshotSourceObject: true,
      condition: (_state, source, event) =>
        event?.kind === "cardPlayed" &&
        event.fromFacedown === true &&
        event.playerId === source.controllerId,
      ruleBasis:
        "rad-090-167 — 'When you play a card from face down, ready me and give " +
        "me +1 [M] this turn.' (811.1.c.3, 383.2.a.1, 416.1, 143.2.c)",
      resolve: (ctx: ResolveContext) => {
        const self = resolveBoardObject(ctx.state, ctx.item.instanceId, ctx.item.triggerSourceObjectKey);
        if (!self || !isFaceUpUnit(self)) {
          ctx.log("Evelynn: original source is no longer a face-up Board Unit — no effect (124)");
          return;
        }
        readyUnit(ctx.state, self.instanceId);
        modifyMight(
          ctx.state,
          self.instanceId,
          EVELYNN_MIGHT_BONUS,
          "untilEndOfTurn",
          EVELYNN_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(
          `Evelynn: a card was played from face down — readied and gave herself +${EVELYNN_MIGHT_BONUS} [M] this turn (811.1.c.3 / 143.2.c)`,
        );
      },
    },
  ],
};

// ─── 8. Sett (rad-183-167) ─────────────────────────────────

export const SETT_ENTITY_ID = "Sett::Unit";
/** Printed "I get +1 [M] for each buffed friendly unit at my battlefield." */
export const SETT_MIGHT_PER_BUFFED_UNIT = 1;

/**
 * Unit, 4 Energy + 1 Order, Might 5, [Tank]. Printed:
 *   "[Tank]"
 *   "I get +1 [M] for each buffed friendly unit at my battlefield."
 *
 * [Tank] is the printed combat-assignment keyword (815.1). The static
 * per-unit Might clause is a derived characteristic: `effectiveMight` adds
 * N × the number of friendly Units with a [Buff] resource at the source's own
 * Battlefield (Base and other Battlefields never count). Nothing is stored,
 * so the bonus updates the instant a buff is gained/spent or the source moves.
 */
export const Sett: CardDefinition = {
  entityId: SETT_ENTITY_ID,
  name: "Sett",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  mightPerBuffedFriendlyUnitAtBattlefield: SETT_MIGHT_PER_BUFFED_UNIT,
  requires: ["tank", "permanent-modifier", "buff"],
  supportNotes: [],
  ruleBasis:
    "rad-183-167; '[Tank] I get +1 [M] for each buffed friendly unit at my " +
    "battlefield.' — 815.1 (Tank), 143.2.c (Buff is a Might resource), " +
    "478.1 (continuous values derived on read), 814-style derived static " +
    "Might (never stored), 355.9.a.1 ('my battlefield' restricts the count to " +
    "the source's own Battlefield).",
  resolve: () => {},
};

// ─── 9. Dune Devourer (rad-125-167) ────────────────────────

export const DUNE_DEVOURER_ENTITY_ID = "Dune Devourer::Unit";
/** Printed "If you do, I cost [2] less." */
export const DUNE_DEVOURER_COST_REDUCTION = 2;

/**
 * Unit, 7 Energy + 1 Order, Might 7, [Deflect]. Printed:
 *   "You may kill a friendly unit as an additional cost to play me. If you do,
 *    I cost [2] less."
 *   "[Deflect] (Opponents must pay [rainbow] to choose me with a spell or
 *    ability.)"
 *
 * 131.2/356.1: the optional kill is part of the total cost and is paid before
 * finalization; `additional-cost.ts::payKillUnit` sends the Unit through the
 * death pipeline (428.2 / 429.2). The reduction is applied inside the ONE
 * `unitPlayCostFor`/validation/apply cost path and only when the cost was
 * actually paid (clamped at zero, 131.2.a). [Deflect] is read from the printed
 * keyword list by `deflect.ts` (809.1).
 */
export const DuneDevourer: CardDefinition = {
  entityId: DUNE_DEVOURER_ENTITY_ID,
  name: "Dune Devourer",
  cardType: "Unit",
  cost: {
    energy: 7,
    powerAmount: 1,
    powerDomain: "Order",
    additionalCost: {
      kind: "kill-unit",
      optional: true,
      energyReduction: DUNE_DEVOURER_COST_REDUCTION,
    },
  },
  targets: [],
  requires: ["additional-cost", "deflect"],
  supportNotes: [],
  ruleBasis:
    "rad-125-167; 'You may kill a friendly unit as an additional cost to play " +
    "me. If you do, I cost [2] less. [Deflect]' — 131.2/356.1 (additional " +
    "cost before finalization; base Energy reduction), 422.3 (optional cost " +
    "offered only when payable), 428.2/429.2 (Kill goes through the death " +
    "pipeline), 131.2.a (components clamp at zero), 809.1 (Deflect).",
  resolve: () => {},
};

// ─── 10. Shimmering Swimmer (rad-014-167) ──────────────────

export const SHIMMERING_SWIMMER_ENTITY_ID = "Shimmering Swimmer::Unit";
/** Printed "deal 2 to a unit". */
export const SHIMMERING_SWIMMER_DAMAGE = 2;

/**
 * Unit, 3 Energy, Might 3 (Fury). Printed:
 *   "You may kill a friendly unit or gear as an additional cost to play me.
 *    When you play me, if you paid the additional cost, deal 2 to a unit."
 *
 * 131.2/356.1: the optional kill is paid before finalization; a Unit goes
 * through `killBoardCard` and a Gear through `killGear` (148.1.a.4), both
 * covered by the one `kill-unit-or-gear` additional cost. 383.2.a.1: "if you
 * paid" is part of the Play Effect's CONDITION, so an unpaid play never queues
 * it; the event carries `additionalCostPaid` from the play path. 355.9: the
 * damage target is one unit, either player's; 418.6.a/418.6.b: the ability is
 * the source and its controller is responsible.
 */
export const ShimmeringSwimmer: CardDefinition = {
  entityId: SHIMMERING_SWIMMER_ENTITY_ID,
  name: "Shimmering Swimmer",
  cardType: "Unit",
  cost: {
    energy: 3,
    powerAmount: 0,
    powerDomain: "Fury",
    additionalCost: { kind: "kill-unit-or-gear", optional: true },
  },
  targets: [],
  requires: ["additional-cost", "triggered-ability", "targeting", "damage", "deal-action"],
  supportNotes: [],
  ruleBasis:
    "rad-014-167; 'You may kill a friendly unit or gear as an additional cost " +
    "to play me. When you play me, if you paid the additional cost, deal 2 to " +
    "a unit.' — 131.2/356.1 (additional cost before finalization), 422.3 " +
    "(offered only when payable), 148.1.a.4/428.2 (Kill of a Gear / Unit), " +
    "383.2.a.1 ('if you paid' is part of the Condition), 355.9 (damage " +
    "target), 418.6.a/418.6.b (ability source and responsible player).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      condition: (_state, _source, event) =>
        event?.kind === "played" && event.additionalCostPaid === true,
      targets: [anyUnitTriggerTarget],
      ruleBasis:
        "rad-014-167 — 'When you play me, if you paid the additional cost, " +
        "deal 2 to a unit.' (383.4.a.2, 383.2.a.1, 355.9, 418.6)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
        if (targetId === undefined || target === undefined) {
          ctx.log(
            "Shimmering Swimmer: damage target mistargeted — damage ignored (359.3.e.5)",
          );
          return;
        }
        dealDamage(ctx.state, {
          sourceObjectId: ctx.item.instanceId,
          sourceType: "ability",
          responsiblePlayerId: ctx.item.controllerId,
          targetUnitId: targetId,
          baseAmount: SHIMMERING_SWIMMER_DAMAGE,
          damageProperties: {},
          originatingEffectId: SHIMMERING_SWIMMER_ENTITY_ID,
        });
        ctx.log(
          `Shimmering Swimmer: paid the additional cost — dealt ${SHIMMERING_SWIMMER_DAMAGE} to ${targetId} (383.2.a.1 / 418.6)`,
        );
      },
    },
  ],
};

// ─── Batch 14 list (consumed by cards-rad.ts) ──────────────

export const R85_BATCH14_RAD_DEFINITIONS: readonly CardDefinition[] = [
  IridescentAvian,
  Explosimian,
  TheGoodStuff,
  DemacianIlluminators,
  RuinedMonastery,
  DisposalExpert,
  Evelynn,
  Sett,
  DuneDevourer,
  ShimmeringSwimmer,
];
