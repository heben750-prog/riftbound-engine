/**
 *
 * PURE module: importing it registers nothing. `cards-real.ts` calls
 * `registerR85Batch23GlobalDefinitions()` next to the batch 17–22 calls.
 *
 * unl-070-219, ogn-288-298, unl-207-219, ven-080-166, sfd-219-221,
 * ogn-282-298, sfd-176-221, sfd-094-221, ogn-011-298, ogn-201-298), never
 * from the brief.
 *
 * Brief divergences (verified against canonical data before writing):
 *  - Startipped Peak, Amateur Recital and The Papertree print "When you
 *    HOLD here", not "when you conquer here". They are implemented as `held`
 *    Score triggers.
 *  - Invert Timelines costs 3 Energy + 1 Chaos Power (the brief omitted the
 *    Power component).
 *
 * Tiny helpers introduced (one per card family):
 *  - `entersReadyIf: "two-other-units-in-base"` (#7) and
 *    `"control-another-dragon"` (#8): two members of the existing closed
 *    `EntersReadyCondition` vocabulary, read by
 *    battlefield-control.ts::entersReadyConditionMet.
 *  - `otherFriendlyUnitsEnterReady` (#9): one static flag read at the two
 *    entry-state points (actions.ts::applyPlayUnit / tokens.ts::insertToken).
 *  - `maxEnergyCostAtMostSourceMight` (#4): one trigger-target data flag,
 *    enforced by triggers.ts::triggerTargetWithinSourceMight from both the
 *    enumerator and the finalize validator.
 *  - `discardHandEffect` (#10): one bulk discard primitive in discard.ts that
 *    publishes the same `discarded` / `discarding` events as the ordinary path.
 */
import type { CardDefinition, ResolveContext, TriggerTargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerBattlefieldCard, registerCard } from "./carddefs.js";
import { drawCards } from "./effects.js";
import { UnsupportedRule } from "./effects.js";
import { statusPayers, triggerTargetWithinSourceMight } from "./triggers.js";
import { paySpendBuff } from "./additional-cost.js";
import { channelRunes } from "./resources.js";
import { findBoardCard, killGear, recallUnitToBase } from "./gear.js";
import { discardHandEffect } from "./discard.js";
import { isFaceUpGear, isUnitInstance } from "./unit-type.js";

// ─── Shared helpers ─────────────────────────────────────────

/** Battlefields are never played: they print no cost. 0 is the inert placeholder. */
const BATTLEFIELD_COST = { energy: 0, powerAmount: 0, powerDomain: "Colorless" };

/** A non-hidden Gear on the Board (Base, Battlefield, or Deploy Gear). */
function boardGear(state: Parameters<typeof findBoardCard>[0], instanceId: string) {
  const card = findBoardCard(state, instanceId);
  return isFaceUpGear(card) ? card : undefined;
}

/** A non-hidden Unit at a Battlefield. */
function unitAtBattlefield(state: Parameters<typeof findBoardCard>[0], instanceId: string) {
  const card = findBoardCard(state, instanceId);
  return card !== undefined &&
    isUnitInstance(card) &&
    !card.hidden &&
    card.zone === "battlefield"
    ? card
    : undefined;
}

/** "a gear" — either player's Board Gear. */
const anyGear: TriggerTargetSpec = {
  description: "a gear",
  countMin: 1,
  countMax: 1,
  cardTypes: ["Gear"],
  isValid: (state, instanceId) => boardGear(state, instanceId) !== undefined,
};

// ─── 1. Turn to Dust (unl-070-219) ─────────────────────────

export const TURN_TO_DUST_ENTITY_ID = "Turn to Dust::Spell";

/**
 * 化尘 — Spell, 2 Energy (Mind).
 *   "Give a gear [Temporary]. (Kill it at the start of its controller's
 *    Beginning Phase, before scoring.)"
 *
 * 816.1.b: the grant writes `CardInstance.temporary`, which
 * turn.ts::removeTemporaryPermanents reads in the Beginning Step (before
 * scoring) alongside the printed keyword. The target is any board Gear,
 * either player's (355.9: "a gear" is unrestricted).
 */
export const TurnToDust: CardDefinition = {
  entityId: TURN_TO_DUST_ENTITY_ID,
  name: "Turn to Dust",
  cardType: "Spell",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Mind" },
  targets: [
    {
      description: "a gear",
      countMin: 1,
      countMax: 1,
      isValid: (state, instanceId) => boardGear(state, instanceId) !== undefined,
    },
  ],
  requires: ["targeting", "temporary-grant"],
  supportNotes: [],
  ruleBasis:
    "unl-070-219; 'Give a gear [Temporary].' — 355.9 (a board Gear, either " +
    "player's), 816.1.b (Temporary is killed at the controller's Beginning " +
    "Phase before scoring), turn.ts::isTemporaryDefinition reads the instance " +
    "flag.",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const gear = targetId === undefined ? undefined : boardGear(ctx.state, targetId);
    if (gear === undefined) {
      ctx.log("Turn to Dust: target is no longer a board Gear — no effect (359.3.e.5)");
      return;
    }
    gear.temporary = true;
    ctx.log(`Turn to Dust: ${gear.instanceId} gains [Temporary] (816.1.b)`);
  },
};

// ─── 2. Startipped Peak (ogn-288-298) ──────────────────────

export const STARTIPPED_PEAK_ENTITY_ID = "Startipped Peak::Battlefield";

/**
 * 星尖峰 — Battlefield, Colorless.
 *   "When you hold here, you may channel 1 rune exhausted."
 *
 * 473.2.b (Hold Score ability at the Battlefield that Scored), 383.3.a
 * ("you" = the controller), 431.2 (channeled runes arrive exhausted).
 */
export const StartippedPeak: CardDefinition = {
  entityId: STARTIPPED_PEAK_ENTITY_ID,
  name: "Startipped Peak",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "channel-rune"],
  supportNotes: [],
  ruleBasis:
    "ogn-288-298; 'When you hold here, you may channel 1 rune exhausted.' — " +
    "473.2.b (Hold Score ability), 383.3.a (controller is 'you'), 431.1/431.2 " +
    "(channel; exhausted arrival condition).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      optional: true,
      ruleBasis:
        "ogn-288-298 — 'When you hold here, you may channel 1 rune exhausted.' " +
        "(473.2.b, 383.3.a, 431.2)",
      targets: [],
      resolve: (ctx: ResolveContext) => {
        const channeled = channelRunes(ctx.state, ctx.item.controllerId, 1, {
          arriveExhausted: true,
        });
        ctx.log(
          `Startipped Peak: controller ${ctx.item.controllerId} channels ${channeled.length} rune(s) exhausted (431.2)`,
        );
      },
    },
  ],
};

// ─── 3. Amateur Recital (unl-207-219) ──────────────────────

export const AMATEUR_RECITAL_ENTITY_ID = "Amateur Recital::Battlefield";

/**
 * 业余演出 — Battlefield, Colorless.
 *   "When you hold here, you may move a unit at a battlefield to its base."
 *
 * 458.1: "move … to its base" is a Recall, not a Move — no "When I move"
 * trigger fires. 355.9: "a unit at a battlefield" is either player's Unit, and
 * the pool is narrowed to Battlefield residents by the source zone.
 */
export const AmateurRecital: CardDefinition = {
  entityId: AMATEUR_RECITAL_ENTITY_ID,
  name: "Amateur Recital",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "targeting", "move"],
  supportNotes: [],
  ruleBasis:
    "unl-207-219; 'When you hold here, you may move a unit at a battlefield " +
    "to its base.' — 473.2.b (Hold Score ability), 383.3.a (controller), 355.9 " +
    "('a unit at a battlefield'), 458.1 (Recall is not a Move).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      optional: true,
      ruleBasis:
        "unl-207-219 — 'When you hold here, you may move a unit at a battlefield " +
        "to its base.' (473.2.b, 383.3.a, 355.9, 458.1)",
      targets: [
        {
          description: "a unit at a battlefield",
          countMin: 1,
          countMax: 1,
          sourceZones: ["battlefield"],
          isValid: (state, instanceId) => unitAtBattlefield(state, instanceId) !== undefined,
        },
      ],
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const unit = targetId === undefined ? undefined : unitAtBattlefield(ctx.state, targetId);
        if (unit === undefined) {
          ctx.log("Amateur Recital: target mistargeted — instruction ignored (359.3.e.5)");
          return;
        }
        recallUnitToBase(ctx.state, unit);
        ctx.log(`Amateur Recital: ${unit.instanceId} returned to its base (458.1)`);
      },
    },
  ],
};

// ─── 4. Noxian Demolitionist (ven-080-166) ─────────────────

export const NOXIAN_DEMOLITIONIST_ENTITY_ID = "Noxian Demolitionist::Unit";

/**
 * 诺克萨斯爆破手 — Unit, 2 Energy (Body), Might 1.
 *   "When I conquer, you may kill a gear with Energy cost no more than my
 *    Might."
 *
 * 383.4.c (Conquer trigger for the source Unit), 355.9 (a Gear target),
 * 131/356.1 (printed Energy cost), 143.2.c (current effective Might).
 * The Might cap is the trigger-target data flag
 * `maxEnergyCostAtMostSourceMight`, enforced by the same shared predicate at
 * enumeration and finalization.
 */
export const NoxianDemolitionist: CardDefinition = {
  entityId: NOXIAN_DEMOLITIONIST_ENTITY_ID,
  name: "Noxian Demolitionist",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "targeting", "kill"],
  supportNotes: [],
  ruleBasis:
    "ven-080-166; 'When I conquer, you may kill a gear with Energy cost no more " +
    "than my Might.' — 383.4.c (Conquer trigger), 355.9 (a Gear), " +
    "131/356.1 (printed Energy cost), 143.2.c (effective Might), 428.2 (Kill).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      optional: true,
      ruleBasis:
        "ven-080-166 — 'When I conquer, you may kill a gear with Energy cost no " +
        "more than my Might.' (383.4.c, 355.9, 131/356.1, 143.2.c, 428.2)",
      targets: [
        {
          ...anyGear,
          maxEnergyCostAtMostSourceMight: true,
        },
      ],
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const gear = targetId === undefined ? undefined : boardGear(ctx.state, targetId);
        if (
          gear === undefined ||
          !triggerTargetWithinSourceMight(ctx.state, ctx.item.instanceId, gear.instanceId)
        ) {
          ctx.log(
            "Noxian Demolitionist: target is not a legal Gear — instruction ignored (355.9)",
          );
          return;
        }
        killGear(ctx.state, gear, "effect-kill");
        ctx.log(`Noxian Demolitionist: killed ${gear.instanceId} (428.2)`);
      },
    },
  ],
};

// ─── 5. The Papertree (sfd-219-221) ────────────────────────

export const THE_PAPERTREE_ENTITY_ID = "The Papertree::Battlefield";

/**
 * 纸树 — Battlefield, Colorless.
 *   "When you hold here, each player channels 1 rune exhausted."
 *
 * 473.2.b (Hold Score ability), 431.2 (exhausted arrival). The controller
 * performs the instruction for BOTH players; no player choice is involved.
 */
export const ThePapertree: CardDefinition = {
  entityId: THE_PAPERTREE_ENTITY_ID,
  name: "The Papertree",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "channel-rune"],
  supportNotes: [],
  ruleBasis:
    "sfd-219-221; 'When you hold here, each player channels 1 rune exhausted.' " +
    "— 473.2.b (Hold Score ability), 431.1/431.2 (channel, exhausted arrival), " +
    "108.2 (each player's own Rune Deck).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      ruleBasis:
        "sfd-219-221 — 'When you hold here, each player channels 1 rune " +
        "exhausted.' (473.2.b, 431.2, 108.2)",
      targets: [],
      resolve: (ctx: ResolveContext) => {
        for (const playerId of [0, 1] as const) {
          const channeled = channelRunes(ctx.state, playerId, 1, {
            arriveExhausted: true,
          });
          ctx.log(
            `The Papertree: player ${playerId} channels ${channeled.length} rune(s) exhausted (431.2)`,
          );
        }
      },
    },
  ],
};

// ─── 6. Monastery of Hirana (ogn-282-298) ──────────────────

export const MONASTERY_OF_HIRANA_ENTITY_ID = "Monastery of Hirana::Battlefield";

/**
 * 希拉娜修道院 — Battlefield, Colorless.
 *   "When you conquer here, you may spend a buff to draw 1."
 *
 * 473.2.a (Conquer Score ability), 823.1.b (a buff is a spendable resource),
 * 431 (draw). The controller picks a payer and spends its buff at finalization
 * (355.10.c.1); only the draw goes on the Chain.
 */
export const MonasteryOfHirana: CardDefinition = {
  entityId: MONASTERY_OF_HIRANA_ENTITY_ID,
  name: "Monastery of Hirana",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "buff-resource", "draw"],
  supportNotes: [],
  ruleBasis:
    "ogn-282-298; 'When you conquer here, you may spend a buff to draw 1.' — " +
    "473.2.a (Conquer Score ability), 383.3.a (controller), 823.1.b (spend a " +
    "buff), 431 (draw).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      optional: true,
      modes: ["spendBuff"],
      ruleBasis:
        "ogn-282-298 — 'When you conquer here, you may spend a buff to draw 1.' " +
        "(473.2.a, 383.3.a, 823.1.b, 431)",
      targets: [{
        description: "a friendly buffed Unit to pay with",
        selectionMode: "picks",
        sourceZones: ["board"],
        cardTypes: ["Unit"],
        countMin: 1,
        countMax: 1,
        isValid: (state, id, _chosen, controller) => statusPayers(state, controller,
          { kind: "spendControlledStatus", status: "buff" }).some(card => card.instanceId === id),
      }],
      onFinalize: (state, item) => {
        // 823.1.b / 355.10.c.1: pay once before publication; a Pick is not a target.
        const [payer] = item.targetInstanceIds;
        if (!payer || !paySpendBuff(state, item.controllerId, payer)) {
          throw new UnsupportedRule("823.1.b", "Monastery of Hirana requires a payable buff");
        }
        item.targetInstanceIds = [];
      },
      resolve: ({ state, item, rng }) => { drawCards(state, item.controllerId, 1, rng); },
    },
  ],
};

// ─── 7. Xin Zhao, Vigilant (sfd-176-221) ───────────────────

export const XIN_ZHAO_VIGILANT_ENTITY_ID = "Xin Zhao Vigilant::Unit";

/**
 * 赵信，警戒 — Unit (Champion), 3 Energy + 1 Order Power, Might 4, [Tank].
 *   "[Tank] I enter ready if you have two or more other units in your base."
 *
 * 815.1 (Tank is a passive keyword carried by the card's keyword list; no
 * definition field), 143.4 (entry-state replacement), read once at placement
 * through `entersReadyIf: "two-other-units-in-base"`.
 */
export const XinZhaoVigilant: CardDefinition = {
  entityId: XIN_ZHAO_VIGILANT_ENTITY_ID,
  name: "Xin Zhao Vigilant",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Order" },
  entersReadyIf: "two-other-units-in-base",
  targets: [],
  requires: ["conditional", "tank", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "sfd-176-221; '[Tank] I enter ready if you have two or more other units in " +
    "your base.' — 815.1 ([Tank] passive keyword), 143.4 (entry-state " +
    "replacement), battlefield-control.ts::entersReadyConditionMet.",
  resolve: () => {},
};

// ─── 8. Direwing (sfd-094-221) ─────────────────────────────

export const DIREWING_ENTITY_ID = "Direwing::Unit";

/**
 * 恐翼 — Unit, 7 Energy (Body), Might 7.
 *   "I enter ready if you control another Dragon."
 *
 * 143.4 (entry-state replacement). Dragon identity is the shared leaf-module
 * set (unit-identity.ts), the same list cards-up-to-n.ts uses for "another
 * Dragon"; the played card is not yet on the Board, so any Dragon already
 * controlled satisfies "another".
 */
export const Direwing: CardDefinition = {
  entityId: DIREWING_ENTITY_ID,
  name: "Direwing",
  cardType: "Unit",
  cost: { energy: 7, powerAmount: 0, powerDomain: "Body" },
  entersReadyIf: "control-another-dragon",
  targets: [],
  requires: ["conditional"],
  supportNotes: [],
  ruleBasis:
    "sfd-094-221; 'I enter ready if you control another Dragon.' — 143.4 " +
    "(entry-state replacement), unit-identity.ts::DRAGON_ENTITY_IDS (same " +
    "identity set as cards-up-to-n.ts), read by " +
    "battlefield-control.ts::entersReadyConditionMet.",
  resolve: () => {},
};

// ─── 9. Magma Wurm (ogn-011-298) ───────────────────────────

export const MAGMA_WURM_ENTITY_ID = "Magma Wurm::Unit";

/**
 * 熔岩蠕虫 — Unit, 8 Energy + 1 Fury Power, Might 8.
 *   "Other friendly units enter ready."
 *
 * 143.4 / 184.1: a static entry-state aura. Read at every Unit entry point:
 * actions.ts::applyPlayUnit (hand), play-from-trash.ts, play-from-hidden.ts
 * (facedown, R85 B-4b) and tokens.ts::insertToken (Unit token). The source is
 * never a recipient ("other"), and its own entry state is decided before it is
 * placed. Hidden/trash: a Wurm in the Trash is not read; a facedown Wurm still
 * sitting in `battlefield.units` IS read (the helper does not check `hidden`).
 * That is an open question for B-4b follow-up, not decided here.
 */
export const MagmaWurm: CardDefinition = {
  entityId: MAGMA_WURM_ENTITY_ID,
  name: "Magma Wurm",
  cardType: "Unit",
  cost: { energy: 8, powerAmount: 1, powerDomain: "Fury" },
  otherFriendlyUnitsEnterReady: true,
  targets: [],
  requires: ["continuous-effect", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-011-298; 'Other friendly units enter ready.' — 143.4 (default " +
    "exhausted entry) / 184.1 (token default), read by " +
    "battlefield-control.ts::friendlyUnitsEnterReadyFor at play and token " +
    "placement.",
  resolve: () => {},
};

// ─── 10. Invert Timelines (ogn-201-298) ────────────────────

export const INVERT_TIMELINES_ENTITY_ID = "Invert Timelines::Spell";

/**
 * 倒转时间线 — Spell, 3 Energy + 1 Chaos Power.
 *   "Each player discards their hand, then draws 4."
 *
 * 423.1 / 429.2: every card goes to its OWNER's Trash. Because the whole hand
 * is named, there is no per-card choice window; discard.ts::discardHandEffect
 * performs both discards deterministically and publishes the ordinary
 * `discarded` / `discarding` events. 158.1 / 359.3.e.14.b: "then draws 4"
 * follows both discards.
 */
export const InvertTimelines: CardDefinition = {
  entityId: INVERT_TIMELINES_ENTITY_ID,
  name: "Invert Timelines",
  cardType: "Spell",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Chaos" },
  targets: [],
  requires: ["discard", "draw", "power-payment"],
  supportNotes: [],
  ruleBasis: "ogn-201-298; 423.1/429.2, 372: discard both hands in order, then draw four each (431).",
  resolve: (ctx: ResolveContext) => {
    discardHandEffect(ctx.state, ctx.item.chainItemId, [0, 1]);
    for (const playerId of [0, 1] as const) {
      drawCards(ctx.state, playerId, 4, ctx.rng);
      ctx.log(`Invert Timelines: player ${playerId} draws 4 (431)`);
    }
  },
};

// ─── Batch 23 list ─────────────────────────────────────────

/** Ten approved legacy-pool cards, registered globally by cards-real.ts. */
export const R85_BATCH23_GLOBAL_DEFINITIONS: readonly CardDefinition[] = [
  TurnToDust,
  StartippedPeak,
  AmateurRecital,
  NoxianDemolitionist,
  ThePapertree,
  MonasteryOfHirana,
  XinZhaoVigilant,
  Direwing,
  MagmaWurm,
  InvertTimelines,
];

/**
 * Brief items deliberately NOT written in this batch, with the evidence that
 * disqualified them. Kept as data so the report and tests cite the same facts.
 */
export const R85_BATCH23_SKIPPED: readonly { entityId: string; reason: string }[] = [];

/** Idempotent global registration (definitions + Battlefield registry). */
export function registerR85Batch23GlobalDefinitions(): void {
  for (const def of R85_BATCH23_GLOBAL_DEFINITIONS) {
    if (hasCardDefinition(def.entityId)) continue;
    if (def.cardType === "Battlefield") registerBattlefieldCard(def);
    else registerCard(def);
  }
}
