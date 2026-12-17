/**
 * The definitions are appended to the RAD list in `cards-rad.ts`, so they enter the engine only through
 * `registerRadCardDefinitions()` (RAD opt-in); the global registry / ExecutionConfiguration are untouched.
 *
 * No new primitive: both cards consume the existing Show Off window (show-off.ts, rule 832).
 * Spec extensions (declaration-time constants): `ShowOffSpec.requiresTag` (Incorrigible: "a Mech") and
 * `ShowOffSpec.recordPowerCost` (Empyrean: opt-in `ShowOffRecord.powerCost`).
 *
 * Text sources. The pinned snapshot only retains the clause fragments "a mech" / "a card" (the object noun
 * corroboration only — it never overrides `cards-20260909.json`):
 *  - rad-011-167 Incorrigible Construct (Unit, Fury, 4 Energy, 4 Might):
 *      "[Show Off] a Mech. (As you play me, you may reveal a Mech from hand or pick another friendly Mech.)
 *       I enter ready if you showed off."
 *  - rad-060-167 The Empyrean (Unit, Mind, 8 Energy, 8 Might, tag Dragon):
 *      "[Show Off] a card. (As you play me, you may reveal a card from hand or pick another friendly one.)
 *       When you play me, if you showed off a card, [Predict] equal to its Power cost, then draw 2."
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { drawCards } from "./effects.js";
import { didShowOff, showOffChoice, showOffRecordsOf } from "./show-off.js";
import { resolveTriggeredPredict } from "./triggered-predict.js";

export const INCORRIGIBLE_CONSTRUCT_ENTITY_ID = "Incorrigible Construct::Unit";
export const INCORRIGIBLE_CONSTRUCT_SHOW_OFF_CHOICE_ID = "incorrigible-construct-show-off";
export const THE_EMPYREAN_ENTITY_ID = "The Empyrean::Unit";
export const THE_EMPYREAN_SHOW_OFF_CHOICE_ID = "the-empyrean-show-off";
/** "draw 2" printed on The Empyrean. */
export const THE_EMPYREAN_DRAW_COUNT = 2;

/**
 * Unit, 4 Energy, 4 Might (Fury). 832.1.c: "[Show Off] a Mech" = as you play me, you may reveal a Mech from
 * hand or pick ANOTHER friendly Mech on the board (the played card is excluded, 354). Facedown cards cannot
 * be shown (FAQ 2026-10-26, enforced by showOffCandidates). "I enter ready if you showed off" is a 369.3 entry
 * replacement read ONCE at placement from the play's locked records (`entersReadyIfShowedOff`,
 * actions.ts::applyPlayUnit) — never a post-entry ready trigger. 832.1.c.4: a shown object leaving before
 * resolution still counts (records are a snapshot).
 */
export const IncorrigibleConstruct: CardDefinition = {
  entityId: INCORRIGIBLE_CONSTRUCT_ENTITY_ID,
  name: "Incorrigible Construct",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["show-off"],
  supportNotes: [],
  entersReadyIfShowedOff: true,
  playTimeChoices: [
    showOffChoice(INCORRIGIBLE_CONSTRUCT_SHOW_OFF_CHOICE_ID, {
      targetKind: "card",
      requiresTag: "Mech",
      count: 1,
    }),
  ],
  ruleBasis:
    "core-20261009: rad-011-167 '[Show Off] a Mech. I enter ready if you showed off.' — 355.1/832.1.c.2 (play-time " +
    "Show Off), 832.1.b.1/832.1.c (a Mech from hand or another friendly Mech on the board; facedown excluded by " +
    "FAQ 2026-10-26), 832.1.c.1 (locked records), 832.1.c.4 (shown object may leave), 369.3/143.4 (entry-state " +
    "replacement, not a ready trigger). Full text from the official gallery (RAD sidecar); the pinned snapshot " +
    "keeps only the fragment 'a mech'. The Show Off choice follows the 354.1 pending Chain move.",
  resolve: () => {},
};

/**
 * Unit, 8 Energy, 8 Might (Mind). "[Show Off] a card" (any card from hand or another friendly object).
 * "When you play me, if you showed off a card, [Predict] equal to its Power cost, then draw 2." The Power
 * cost is read from the LOCKED record (`ShowOffRecord.powerCost`, written because this spec declares
 * `recordPowerCost`, 832.1.d.1) — never from the live object. No Power cost = 0 -> Predict 0 is a no-op (no
 * pause, no record), then draw 2 (drawCards -> drawWithBurnOut). Predict > deck looks at the whole deck.
 *
 * B-1 (437.1 / 355.1): the trigger-time Predict opens its own answer window. The first resolution writes the
 * shared `predictChoice` slot (enumerated by getLegalActions as `choosePredict`) and pauses (`triggeredPredictWindow
 * = "open"`); `choosePredict` resumes this item, which then consumes the answer, Predicts, and draws 2 (437.1 before
 * the draw, as printed). The owner always has a legal answer (recycle none = the printed default, 437.1).
 */
export const TheEmpyrean: CardDefinition = {
  entityId: THE_EMPYREAN_ENTITY_ID,
  name: "The Empyrean",
  cardType: "Unit",
  cost: { energy: 8, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["show-off", "triggered-ability", "predict"],
  // 354.1/354.2 → 355.1 (step 2) → 832.1.c.2: the Show Off question is asked on the Pending Chain Item (the card
  // has already moved to the Chain, state Closed, nothing paid). Code: actions.ts::openPlayShowOff + moveToPendingChain.
  playTimeChoices: [
    showOffChoice(THE_EMPYREAN_SHOW_OFF_CHOICE_ID, {
      targetKind: "card",
      count: 1,
      recordPowerCost: true,
    }),
  ],
  ruleBasis:
    "core-20261009: rad-060-167 '[Show Off] a card. When you play me, if you showed off a card, [Predict] equal to " +
    "its Power cost, then draw 2.' — 355.1/832.1.c.2 (play-time Show Off), 832.1.c.1 (if you showed off), 832.1.d.1 " +
    "(Power cost read from the locked record), 383.4.a.2 (Play Effect), 437.1/437.4 (Predict N), Burn Out via " +
    "drawWithBurnOut. Full text from the official gallery (RAD sidecar); the pinned snapshot keeps only the " +
    "fragment 'a card'. The Show Off pause follows the 354.1/354.2 move (a Pending item) and is decided in 355 step 2 (832.1.c.2).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "core-20261009: rad-060-167 — 'When you play me, if you showed off a card, [Predict] equal to its Power cost, " +
        "then draw 2.' (383.4.a.2, 832.1.c.1, 832.1.d.1, 437.1, 437.4)",
      resolve: (ctx: ResolveContext) => {
        if (!didShowOff(ctx.item)) {
          ctx.log("The Empyrean: no card was shown — Predict and draw skipped (832.1.c.1)");
          return;
        }
        const shown = showOffRecordsOf(ctx.item)[0]!;
        // 832.1.d.1: the LOCKED Power cost; a record without one (no Power cost) is 0.
        const powerCost = shown.powerCost ?? 0;
        if (powerCost > 0) {
          resolveTriggeredPredict(ctx, "The Empyrean", powerCost);
        } else {
          ctx.log("The Empyrean: shown card has no Power cost — Predict 0 is a no-op (437.1)");
        }
        drawCards(ctx.state, ctx.item.controllerId, THE_EMPYREAN_DRAW_COUNT, ctx.rng);
        ctx.log(`The Empyrean: drew ${THE_EMPYREAN_DRAW_COUNT} (Burn Out applies)`);
      },
    },
  ],
};

/** Consumed by cards-rad.ts (RAD opt-in). */
export const R85_BATCH_C_RAD_DEFINITIONS: readonly CardDefinition[] = [IncorrigibleConstruct, TheEmpyrean];
