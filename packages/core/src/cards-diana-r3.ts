/**
 * DIANA-R2 P3 wiring — Diana - Lunari (unl-079-219) and Hwei - Brooding Painter (unl-080-219).
 *
 * Diana - Lunari — Unit, 3 Energy, Might 3, Mind.
 *   "When a showdown begins here, you may pay [1]. If you do, [Predict], then reveal the
 *    top card of your Main Deck. If it's a spell, draw it."
 *   - The showdown trigger: showdown-began (P1, `SHOWDOWN_BEGAN_TRIGGER_WHEN`), Unit-sourced,
 *     so it fires only while Diana is present at the Battlefield the Showdown opened at (383.4).
 *   - "you may pay [1]. If you do" = the base trigger `cost` (403.1.b.1 / 405.1): declining
 *     removes the ability; paying lets it resolve (`chooseTriggerCost`).
 *   - After payment, Predict opens a private keep/recycle choice before the reveal (437.1).
 *
 * Hwei - Brooding Painter — Unit, 5 Energy, 1 Mind Power, Might 5.
 *   "When I move, draw 1, then discard 1. Then, do the following based on the discarded card's type:
 *    Spell → Draw 1. Gear → Ready up to 2 runes. Unit → Give me +3 [M] this turn."
 *   - Mandatory (no "you may"), `moved` trigger on itself (383.1).
 *   - Draw 1 then discard 1 (423.1.a): the controller chooses the discarded card. The draw is
 *     guarded by `ChainItem.drawAnswered` and the discard by `discardAnswered`, because a
 *     resumed resolution re-runs from the top (timing.ts).
 *   - The Gear branch opens the "up to 2" rune question (`rune-choice.ts`, 416.1.b); the
 *     answer resumes through `chooseRuneReady` (`actions.ts`).
 *   - Empty hand at the discard (423.4): nothing is discarded, so no branch runs.
 *
 * Registered by `registerDianaR3Cards()` (idempotent), wired from cards-real.ts.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { drawWithBurnOut } from "./burnout.js";
import { beginDiscard, DiscardPauseSignal } from "./discard.js";
import { modifyMight, UnsupportedRule } from "./effects.js";
import { resolveBoardSourceUnit } from "./board-target.js";
import { requestRuneChoice } from "./rune-choice.js";
import { resolveTriggeredPredict } from "./triggered-predict.js";
import { SHOWDOWN_BEGAN_TRIGGER_WHEN } from "./triggers.js";

// ─── Diana - Lunari (unl-079-219) ─────────────────────────────

export const DIANA_LUNARI_ENTITY_ID = "Diana Lunari::Unit";

export const DianaLunari: CardDefinition = {
  entityId: DIANA_LUNARI_ENTITY_ID,
  name: "Diana - Lunari",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "predict", "draw"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-079-219; 'When a showdown begins here, you may pay [1]. If you do, [Predict], " +
    "then reveal the top card of your Main Deck. If it's a spell, draw it.' — 323.11/345 (showdown begins), " +
    "383.4 (Unit present at the Battlefield), 403.1.b.1/405.1 (optional base cost), 436.1.a / 437.1 " +
    "(Predict one card, may Recycle), 431 (Burn Out-aware draw).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: SHOWDOWN_BEGAN_TRIGGER_WHEN,
      cost: { energy: 1, powerAmount: 0, powerDomain: "Universal" },
      ruleBasis:
        "core-20261009: unl-079-219 — 'When a showdown begins here, you may pay [1]. If you do, [Predict], " +
        "then reveal the top card of your Main Deck. If it's a spell, draw it.' (323.11, 383.4, 403.1.b.1, " +
        "405.1, 436.1.a, 437.1, 431)",
      resolve: (ctx: ResolveContext) => {
        const controllerId = ctx.item.controllerId;
        resolveTriggeredPredict(ctx, "Diana - Lunari", 1);
        // Reveal the top card AFTER the Predict (it may have been Recycled). The top of the
        // Main Deck is the last element (predict.ts::predictLookedIds).
        const deck = ctx.state.players[controllerId].mainDeck;
        const top = deck[deck.length - 1];
        if (top === undefined) {
          ctx.log("Diana - Lunari: Main Deck is empty — nothing to reveal");
          return;
        }
        ctx.log(`Diana - Lunari: reveals the top card ${top.entityId} (${top.cardType})`);
        if (top.cardType === "Spell") {
          drawWithBurnOut(ctx.state, controllerId, 1, ctx.rng);
          ctx.log("Diana - Lunari: the revealed card is a spell — drawn (431)");
        }
      },
    },
  ],
};

// ─── Hwei - Brooding Painter (unl-080-219) ────────────────────

export const HWEI_BROODING_PAINTER_ENTITY_ID = "Hwei Brooding Painter::Unit";

export const HweiBroodingPainter: CardDefinition = {
  entityId: HWEI_BROODING_PAINTER_ENTITY_ID,
  name: "Hwei - Brooding Painter",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "draw", "discard", "ready"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-080-219; 'When I move, draw 1, then discard 1. Then, do the following based on the " +
    "discarded card's type: Spell → Draw 1. Gear → Ready up to 2 runes. Unit → Give me +3 [M] this turn.' — " +
    "383.1 (moved), 423.1.a (controller discards), 423.4 (empty hand), 416.1.b (ready only exhausted runes), " +
    "143.2.c (+3 Might this turn), 431 (Burn Out-aware draws).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "moved",
      snapshotSourceObject: true,
      ruleBasis:
        "core-20261009: unl-080-219 — 'When I move, draw 1, then discard 1. Then …' (383.1, 423.1.a, 423.4, " +
        "416.1.b, 143.2.c, 431)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const controllerId = item.controllerId;

        // 1. Draw 1 (first instruction). Guarded: a resumed resolution re-runs from the top.
        if (item.drawAnswered !== true) {
          drawWithBurnOut(state, controllerId, 1, ctx.rng);
          item.drawAnswered = true;
          ctx.log("Hwei: draw 1 (431)");
        }

        // 2. Discard 1 — the controller chooses the card (423.1.a).
        if (item.discardAnswered !== true) {
          if (beginDiscard(state, item.chainItemId, controllerId, 1)) {
            ctx.log(`Hwei: player ${controllerId} must discard 1 (423.1.a)`);
            throw new DiscardPauseSignal();
          }
          ctx.log("Hwei: no card in hand — no discard, no branch (423.4)");
          return;
        }

        // 3. Branch on the discarded card's type.
        const discardedId = item.discardPicked?.[0];
        const discarded =
          discardedId === undefined
            ? undefined
            : state.players[controllerId].trash.find((card) => card.instanceId === discardedId);
        if (discarded === undefined) {
          ctx.log("Hwei: the discarded card could not be identified — no branch");
          return;
        }

        switch (discarded.cardType) {
          case "Spell":
            drawWithBurnOut(state, controllerId, 1, ctx.rng);
            ctx.log("Hwei: discarded a Spell — draw 1 (431)");
            return;
          case "Gear": {
            // The answered question is not asked again on the resumed resolution.
            if (item.runeChoiceAnswered === true) return;
            if (!requestRuneChoice(state, item, controllerId, 2)) {
              ctx.log("Hwei: discarded a Gear — no exhausted rune to ready (416.1.b)");
            }
            return;
          }
          case "Unit": {
            const self = resolveBoardSourceUnit(state, item.instanceId, item.triggerSourceObjectKey);
            if (self === undefined) {
              ctx.log("Hwei: no longer on the Board — +3 Might not applied (359.3.e.5)");
              return;
            }
            modifyMight(state, self.instanceId, 3, "untilEndOfTurn", HWEI_BROODING_PAINTER_ENTITY_ID, item.instanceId);
            ctx.log("Hwei: discarded a Unit — +3 Might this turn (143.2.c)");
            return;
          }
          default:
            throw new UnsupportedRule("423.1.a", `Hwei: discarded card type ${String(discarded.cardType)} has no printed branch`);
        }
      },
    },
  ],
};

/** Idempotent global registration (wired from cards-real.ts). */
export function registerDianaR3Cards(): void {
  if (!hasCardDefinition(DIANA_LUNARI_ENTITY_ID)) registerCard(DianaLunari);
  if (!hasCardDefinition(HWEI_BROODING_PAINTER_ENTITY_ID)) registerCard(HweiBroodingPainter);
}
