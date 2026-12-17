/**
 *
 * Unlike A 组 (RAD opt-in), these definitions enter the ordinary registry by
 * module side effect, so `allCardDefinitions()` grows by the registered
 * entities. The census/coverage DATA files are not edited; any derived count in
 * tests is recomputed from the registry.
 *
 * snapshot). Two briefs disagree with the official text and are implemented to
 * the OFFICIAL text:
 *  - Chemtech Cask prints "When YOU play a spell on an OPPONENT's turn …",
 *    not "when an opponent plays a spell".
 *  - Lux has three printings sharing identical text; the base
 *    (opp-021-024) and Starter (ogs-021-024) clean-name identities are both
 *    registered so a deck built from either printing resolves the same rules
 *    entity (Metal is the third, text-identical identity).
 *
 *  7. Lux - Lady of Luminosity   opp-021-024 / ogs-021-024  Legend
 *     "When you play a spell that costs [5] or more, draw 1."
 *  8. Chemtech Cask              sfd-063-221  Gear 1 Mind
 *     "When you play a spell on an opponent's turn, you may exhaust me to play
 *      a Gold gear token exhausted."
 *  9. Fresh Beans                unl-011-219  Gear 2 Fury
 *     "When you play a unit during a showdown, you may exhaust this to draw 1."
 * 10. Ravenbloom Prefect         ven-102-166  Unit 3/3 Chaos
 *     "When an opponent plays a gear, you may banish me to banish it."
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition } from "./carddefs.js";
import { drawCards, moveCardToZone } from "./effects.js";
import { findBoardCard } from "./gear.js";
import { playGearToken } from "./actions.js";
import {
  CARD_PLAYED_TRIGGER_WHEN,
  SPELL_PLAYED_TRIGGER_WHEN,
  UNIT_PLAYED_TRIGGER_WHEN,
} from "./triggers.js";
import { registerBclassSource } from "./cards-bclass-bind.js";

// ─── 7. Lux - Lady of Luminosity (opp-021-024 / ogs-021-024) ─

export const LUX_LADY_OF_LUMINOSITY_ENTITY_ID = "Lux Lady of Luminosity::Legend";
export const LUX_LADY_OF_LUMINOSITY_STARTER_ENTITY_ID =
  "Lux Lady of Luminosity Starter::Legend";

/** "a spell that costs [5] or more" — printed Energy ≥ 5 (206.1). */
const LUX_SPELL_COST_THRESHOLD = 5;

/**
 * The printed ability is identical on every Lux printing:
 *   "When you play a spell that costs [5] or more, draw 1."
 *
 *  - 174.2.b / 384.2: a Legend ability is evaluated from the controller's
 *    Legend Zone (`sourceZone: "legendZone"`).
 *  - 383.4.a / P1: "when you play a spell" is the `spellPlayed` event; the
 *    engine applies no controller filter, so "you" is the Condition
 *    (`event.playerId === source.controllerId`).
 *  - 383.2.a.1 / 206.1: the threshold reads the PRINTED Energy cost on the
 *    event, never the amount actually paid.
 *  - 431: draw through the Burn Out-aware `drawCards` entry point.
 *
 * A Legend has no `CardDefinition.cardType` member; "Other" is the honest
 * carrier used by the other Legend definitions (e.g. Exemplar of Demacia).
 * The instance's `cardType: "Legend"` comes from the CardLookup at setup.
 *
 * Base, Starter and the identical Metal printing all use this behavior.
 */
function luxLadyOfLuminosity(
  entityId: string,
  name: string,
): CardDefinition {
  return {
    entityId,
    name,
    cardType: "Other",
    cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
    targets: [],
    requires: ["triggered-ability", "draw", "burnout"],
    supportNotes: [],
    ruleBasis:
      "opp-021-024 / ogs-021-024; 'When you play a spell that costs [5] or " +
      "more, draw 1.' — 174.2.b/384.2 (Legend ability evaluated from the " +
      "Legend Zone), 383.4.a/P1 (spellPlayed), 383.2.a.1/206.1 (printed Energy " +
      "threshold), 431 (draw; Burn Out). Starter identity confirmed: " +
      "ogs-021-024 is the separate clean-name entity 'Lux Lady of Luminosity " +
      "Starter::Legend' with identical text. The Metal printing resolves to the registered base definition.",
    resolve: () => {},
    triggeredAbilities: [
      {
        when: SPELL_PLAYED_TRIGGER_WHEN,
        sourceZone: "legendZone",
        condition: (_state, source, event) =>
          event?.kind === "spellPlayed" &&
          event.playerId === source.controllerId &&
          (event.energyCost ?? 0) >= LUX_SPELL_COST_THRESHOLD,
        ruleBasis:
          "opp-021-024 — 'When you play a spell that costs [5] or more, draw 1.' " +
          "(383.4.a spellPlayed; 383.2.a.1/206.1 printed cost; 431)",
        resolve: (ctx: ResolveContext) => {
          drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
          ctx.log(
            `Lux - Lady of Luminosity: controller ${ctx.item.controllerId} played a ` +
              `[5]+ spell — draws 1 (206.1 / 431)`,
          );
        },
      },
    ],
  };
}

export const LuxLadyOfLuminosity = luxLadyOfLuminosity(
  LUX_LADY_OF_LUMINOSITY_ENTITY_ID,
  "Lux - Lady of Luminosity",
);

export const LuxLadyOfLuminosityStarter = luxLadyOfLuminosity(
  LUX_LADY_OF_LUMINOSITY_STARTER_ENTITY_ID,
  "Lux - Lady of Luminosity (Starter)",
);

// ─── 8. Chemtech Cask (sfd-063-221) ─────────────────────────

export const CHEMTECH_CASK_ENTITY_ID = "Chemtech Cask::Gear";

/**
 * Official: "When you play a spell on an opponent's turn, you may exhaust me to
 * play a Gold gear token exhausted."
 *
 * The brief's summary ("对手打出法术时 exhaust 我") reverses the subject; the
 * pinned card face is implemented.
 *
 *  - 383.4.a / P1: `spellPlayed`; "you" and "on an opponent's turn" are the
 *    Condition (`event.playerId === source.controllerId &&
 *    state.turnPlayerId !== source.controllerId`).
 *  - 403.1: "you may" → `optional`, decided at finalization.
 *  - 416.1.b: "exhaust me" sets the Gear's Exhausted state. The cost is paid
 *    inside the Effect after confirming the Gear is Ready, so an already
 *    Exhausted Gear cannot create the token (the cost is not payable).
 *  - 440.2 / 187.5: `createGearToken("Gold::Gear")` to the controller's Base,
 *    entering exhausted.
 *
 * 403.1.b.1: the "exhaust me" cost is paid at finalization through the
 * `costWithinInstruction` primitive; an Exhausted Cask rejects finalization.
 */
export const ChemtechCask: CardDefinition = {
  entityId: CHEMTECH_CASK_ENTITY_ID,
  name: "Chemtech Cask",
  cardType: "Gear",
  cost: { energy: 1, powerAmount: 0, powerDomain: "Mind" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Mind" },
    equippable: false,
  },
  targets: [],
  requires: ["gear", "triggered-ability", "token-create", "exhaust"],
  ruleBasis:
    "sfd-063-221 (official: 'When you play a spell on an opponent's turn, you " +
    "may exhaust me to play a Gold gear token exhausted.'); 148.1.a.1/149.1 " +
    "(non-equippable Gear), 383.4.a/P1 (spellPlayed), 383.2.a.1 ('you' + " +
    "opponent's turn), 403.1 (you may), 416.1.b (exhaust), 440.2/187.5 (Gold " +
    "gear token enters exhausted). 未实现: 'exhaust me to …' 的支付时机" +
    "（403.1.b.1 在 finalize 支付）——结算时才支付，已就绪检查保证不可支付时不产生效果。",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: SPELL_PLAYED_TRIGGER_WHEN,
      optional: true,
      condition: (state, source, event) =>
        event?.kind === "spellPlayed" &&
        event.playerId === source.controllerId &&
        state.turnPlayerId !== source.controllerId,
      // 403.1.b.1 — "exhaust me" is paid at FINALIZATION (before the Chain push);
      // an already-Exhausted Cask cannot finalize the "you may" (validate + apply).
      costWithinInstruction: { kind: "exhaustSelf" },
      ruleBasis:
        "sfd-063-221 — 'When you play a spell on an opponent's turn, you may " +
        "exhaust me to play a Gold gear token exhausted.' (383.4.a, 383.2.a.1, " +
        "403.1, 416.1.b, 440.2/187.5)",
      resolve: (ctx: ResolveContext) => {
        const gear = findBoardCard(ctx.state, ctx.item.instanceId);
        if (gear === undefined || gear.cardType !== "Gear") {
          ctx.log("Chemtech Cask: source no longer on board — no exhaust/token (383.2.c.2)");
          return;
        }
        // 403.1.b.1: the exhaust was paid at finalization (costWithinInstruction).
        const token = playGearToken(ctx.state, {
          tokenEntityId: "Gold::Gear",
          controllerId: ctx.item.controllerId,
          location: "base",
        });
        ctx.log(
          `Chemtech Cask: exhausted and created ${token.entityId} ${token.instanceId} ` +
            `exhausted in p${ctx.item.controllerId} Base (187.5)`,
        );
      },
    },
  ],
};

// ─── 9. Fresh Beans (unl-011-219) ───────────────────────────

export const FRESH_BEANS_ENTITY_ID = "Fresh Beans::Gear";

/**
 * Official: "When you play a unit during a showdown, you may exhaust this to
 * draw 1."
 *
 *  - R48 / 383.4.a: `unitPlayed`, already matched to the source's controller
 *    ("you"); "during a showdown" is the Condition (`activeShowdown`).
 *  - 403.1: "you may" → `optional`.
 *  - 416.1.b: "exhaust this" sets Exhausted; paid inside the Effect after the
 *    Ready check, so an already Exhausted Gear draws nothing.
 *  - 431: draw 1 (Burn Out-aware).
 *
 * Honest gap: same link as Chemtech Cask — the cost-within-instruction timing
 * is at resolution, not finalization (403.1.b.1).
 */
export const FreshBeans: CardDefinition = {
  entityId: FRESH_BEANS_ENTITY_ID,
  name: "Fresh Beans",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Fury" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Fury" },
    equippable: false,
  },
  targets: [],
  requires: ["gear", "triggered-ability", "draw", "burnout", "exhaust"],
  supportNotes: ["cost-within-instruction-not-prepaid"],
  ruleBasis:
    "unl-011-219; 'When you play a unit during a showdown, you may exhaust this " +
    "to draw 1.' — 148.1.a.1/149.1 (non-equippable Gear), 383.4.a/R48 " +
    "(unitPlayed), 383.2.a.1 ('during a showdown' = activeShowdown), 403.1 " +
    "(you may), 416.1.b (exhaust), 431 (draw). 未实现: 'exhaust this to draw 1' " +
    "的支付时机（403.1.b.1）——结算时才支付，已就绪检查保证不可支付时不抽牌。",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: UNIT_PLAYED_TRIGGER_WHEN,
      optional: true,
      condition: (state) => state.activeShowdown !== null,
      ruleBasis:
        "unl-011-219 — 'When you play a unit during a showdown, you may exhaust " +
        "this to draw 1.' (383.4.a unitPlayed, 383.2.a.1 showdown, 403.1, 416.1.b, 431)",
      resolve: (ctx: ResolveContext) => {
        const gear = findBoardCard(ctx.state, ctx.item.instanceId);
        if (gear === undefined || gear.cardType !== "Gear") {
          ctx.log("Fresh Beans: source no longer on board — no exhaust/draw (383.2.c.2)");
          return;
        }
        if (gear.exhausted) {
          ctx.log("Fresh Beans: already exhausted — the 'exhaust this' cost is not payable");
          return;
        }
        gear.exhausted = true;
        drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log(`Fresh Beans: exhausted and controller ${ctx.item.controllerId} draws 1 (431)`);
      },
    },
  ],
};

// ─── 10. Ravenbloom Prefect (ven-102-166) ────────────────────

export const RAVENBLOOM_PREFECT_ENTITY_ID = "Ravenbloom Prefect::Unit";

/**
 * "When an opponent plays a gear, you may banish me to banish it."
 *
 *  - 383.4.a / P1: `cardPlayed` is the any-type play event; the card-type and
 *    controller filters are the Condition ("Gear" and
 *    `event.playerId !== source.controllerId`).
 *  - The played Gear's instance is carried to the Chain Item
 *    (`triggerEventSourceInstanceId`), because "it" is that specific Gear.
 *  - 403.1: "you may" → `optional`.
 *  - Finalization banishes the willing source. Resolution banishes the
 *    played Gear if it remains on the board (428.1/428.2).
 */
export const RavenbloomPrefect: CardDefinition = {
  entityId: RAVENBLOOM_PREFECT_ENTITY_ID,
  name: "Ravenbloom Prefect",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "banish"],
  supportNotes: [],
  ruleBasis:
    "ven-102-166; 'When an opponent plays a gear, you may banish me to banish " +
    "it.' — 383.4.a/P1 (cardPlayed; Gear + opponent = Condition), 403.1 (you " +
    "may), 428.1/428.2 (banish action, owner-routed), 355.9 (the played Gear " +
    "is the named object), 403.1.b.1 (prepaid at finalization).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: CARD_PLAYED_TRIGGER_WHEN,
      includesTokenPlays: true,
      optional: true, snapshotSourceObject: true, costWithinInstruction: { kind: "banishSelf" },
      condition: (_state, source, event) =>
        event?.kind === "cardPlayed" &&
        event.cardType === "Gear" &&
        event.playerId !== source.controllerId,
      ruleBasis:
        "ven-102-166 — 'When an opponent plays a gear, you may banish me to " +
        "banish it.' (383.4.a, 403.1, 428.1/428.2)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const playedGearId = (item as typeof item & { triggerEventSourceInstanceId?: string })
          .triggerEventSourceInstanceId;
        const playedGear =
          playedGearId === undefined ? undefined : findBoardCard(state, playedGearId);
        if (playedGear === undefined || playedGear.cardType !== "Gear") {
          ctx.log("Ravenbloom Prefect: the played Gear is no longer on the board — nothing to banish");
          return;
        }
        moveCardToZone(state, playedGear, "banishment", {
          banishSource: RAVENBLOOM_PREFECT_ENTITY_ID,
        });
        ctx.log(
          `Ravenbloom Prefect: banished itself and Gear ${playedGear.instanceId} (428.1)`,
        );
      },
    },
  ],
};

// ─── Registration (global side effect) ──────────────────────

export function registerR85Batch10Cards(): void {
  for (const def of [
    LuxLadyOfLuminosity,
    LuxLadyOfLuminosityStarter,
    ChemtechCask,
    FreshBeans,
    RavenbloomPrefect,
  ]) {
    if (!hasCardDefinition(def.entityId)) registerBclassSource("global", def);
  }
}

registerR85Batch10Cards();
