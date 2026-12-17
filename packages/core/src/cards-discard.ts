/**
 * Round 43 Stream A — the first REAL Discard consumer (rule 422).
 *
 * Lunar Boon — unl-125-219 (Unleashed #125, Spell, Chaos).
 * Printed text: "[Reaction] Discard 1, then draw 2."
 * Verified printed cost: 3 Energy + 0 Power (Universal).
 *
 * Rule evidence (Core Rules 2026-07-16):
 *  - 423.1 / 423.1.a: discard moves a card from the player's hand straight to
 *    their trash; the player performing it chooses from their own hand and may
 *    use Private Information. No Reveal is opened (108.7.c keeps the hand
 *    private).
 *  - 422.4: if the hand is empty the entire discard instruction is ignored; // RULE-DELETED-IN-1.5: 待语义复核
 *    the "then draw 2" still happens.
 *  - 423.1.b: discard-triggered abilities run after discarding. No such
 *    ability is registered in this slice (stated gap, not simulated).
 *  - 431: drawing uses the engine's single `drawCards` entry point, so Burn
 *    Out is handled exactly like every other "draw N".
 *  - 159.2.b / 310.1.a: [Reaction] timing is legal in every state.
 *
 * Pause protocol: `beginDiscard` writes `GameState.pendingDiscard` and this
 * resolve throws `DiscardPauseSignal`, so the Chain Item stays on the Chain
 * and the post-resolve tail (trash the spell, pop the Chain) does not run
 * while the choice is unanswered. `chooseDiscardCard` resumes through
 * `applyDiscardChoice`; the item's `discardAnswered` marker makes this resolve
 * continue straight to the draw on the resumed pass.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { beginDiscard, DiscardPauseSignal } from "./discard.js";
import { discardEffectOutcome, drawCards, resolveInstructions, type Instruction } from "./effects.js";

export const LUNAR_BOON_ENTITY_ID = "Lunar Boon::Spell";

/** Printed cost verified from the pinned snapshot: 3 Energy + 0 Power. */
export const LUNAR_BOON_COST = Object.freeze({ energy: 3, powerAmount: 0, powerDomain: "Universal" });

export const LunarBoon: CardDefinition = {
  entityId: LUNAR_BOON_ENTITY_ID,
  name: "Lunar Boon",
  cardType: "Spell",
  // Printed [Reaction]: legal in Neutral Open, Showdown Open and Closed States.
  timing: ["reaction"],
  cost: LUNAR_BOON_COST,
  targets: [],
  // Discard is not a mechanic dependency tag; the card needs no target spec.
  requires: [],
  // 1.5: 422.1.a -> 423.1.a — number migrated; the literal below is frozen (feeds semanticStateHash).
  ruleBasis:
    "unl-125-219; printed '[Reaction] Discard 1, then draw 2.'; " +
    "159.2.b (Reaction timing); 423.1/422.1.a (player chooses from their own " +
    "hand, no Reveal); 422.4 (empty hand ignores the discard, draw still " +
    "happens); 429.2 (card goes to its owner's trash); 431 (draw with Burn Out)",
  resolve: (ctx: ResolveContext) => {
    const item = ctx.item;
    // 158.1: two printed instructions, top to bottom. 359.3.e.14: "then draw 2"
    // is a LINKED successor of the discard (it follows that instruction in the
    // same card and only makes sense as its continuation), so its execution is
    // gated by the resolver, not by an ad-hoc flag here.
    const instructions: Instruction[] = [
      // Instruction 0 — "Discard 1."
      () => {
        if (item.discardAnswered === true) {
          // Resumed pass: the cards already moved are no longer in the hand.
          return discardEffectOutcome(
            ctx.state,
            item.controllerId,
            1,
            item.discardPicked?.length ?? 0,
          );
        }
        // 423.1.a: the discarding player chooses; the engine pauses rather than
        // picking randomly or synchronously.
        if (beginDiscard(ctx.state, item.chainItemId, item.controllerId, 1)) {
          ctx.log(
            `Lunar Boon: player ${item.controllerId} must discard 1 before drawing (423.1.a)`,
          );
          throw new DiscardPauseSignal();
        }
        // 423.4: an empty hand NEGATES the discard instruction (never "ignored").
        const outcome = discardEffectOutcome(ctx.state, item.controllerId, 1);
        ctx.log(`Lunar Boon: no card in hand — discard instruction negated (423.4)`); // RULE-DELETED-IN-1.5: 待语义复核
        return outcome;
      },
      // Instruction 1 — "then draw 2" (431, Burn Out included).
      // 359.3.e.14.b: a NEGATED discard does not stop this — "then draw 2"
      // does not reference the discard ACTION itself, so it still executes.
      () => {
        drawCards(ctx.state, item.controllerId, 2, ctx.rng);
        ctx.log(
          `Lunar Boon: player ${item.controllerId} draws 2 after discarding (423.4 / 431)`, // RULE-DELETED-IN-1.5: 待语义复核
        );
      },
    ];
    resolveInstructions(ctx.state, instructions, ctx.rng, item, { linked: [1] });
  },
};

export function registerDiscardCards(): void {
  if (!hasCardDefinition(LunarBoon.entityId)) {
    registerCard(LunarBoon);
  }
}

registerDiscardCards();
