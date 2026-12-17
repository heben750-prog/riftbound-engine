/**
 * Draw with Burn Out handling (rule 431).
 *
 * Moved out of turn.ts so that Conquer's Final Point replacement draw
 * (rule 471.1.b.1) and the Draw Phase (315.4) share one rule-correct
 * implementation.
 *
 * 432.1: Burning Out happens when a player must move more cards out of their
 *        Main Deck than remain in it.
 * 431.2: sequence — (a) do as much as possible, (b) recycle trash into the // RULE-DELETED-IN-1.5: 待语义复核
 *        main deck (randomized, 432.2.b), (c) an opponent gains 1 point
 *        (432.2.c), (d) complete the rest of the action.
 * 431.3: if the trash is also empty, each further attempt burns out again. // RULE-DELETED-IN-1.5: 待语义复核
 * 432.3.b: points gained *after the first Burn Out* in the sequence cannot be
 *        replaced or prevented.
 * 431.3.c.1: such points that reach/pass the Victory Score (with more points
 *        than any opponent) win the game **immediately** — no cleanup wait.
 *        The FIRST Burn Out point of a sequence is a regular point and is
 *        only checked at the next Cleanup (323.1).
 *
 * RNG is mandatory in spirit: rule 432.2.b requires randomization. If rng is
 * undefined when a shuffle is actually needed we throw UnsupportedRule instead
 * of silently skipping the shuffle (unsupported behaviour must fail loudly).
 */
import type { CardInstance, GameState, PlayerId, RuleEvent } from "./types.js";
import type { Rng } from "./rng.js";
import { UnsupportedRule } from "./effects.js";
import { endDuel, hasMorePointsThanAnyOpponent, victoryScoreFor } from "./victory.js";
import { applyPointGain, gainPoints } from "./points.js";
import { recordDrawGroup, recordRecycledCards } from "./occurrences.js";
import { emitRuleEvent } from "./rule-events.js";

/**
 * `CardDefinition.supportNotes` marker for a card whose ACTIVATED ability
 * draws on a resolution path that carries no RNG (`ActivatedAbilityContext`).
 * When such a draw would Burn Out with a non-empty Trash, the mandatory
 * randomized recycle (432.2.b) cannot happen, so the activation must not be
 * offered/validated in that state instead of throwing at resolution.
 *
 * Recorded by cards-r82-activated.ts::PoroSnaxR82 ("Kill this: Draw 1").
 */
export const ACTIVATED_DRAW_RNG_SUPPORT_NOTE = "activated-ability-rng-context";

type DrawReason = Extract<RuleEvent, { type: "CardDrawn" }>["reason"];

export function drawIntoHand(state: GameState, playerId: PlayerId, card: CardInstance, reason: DrawReason): void {
  card.zone = "hand";
  state.players[playerId].hand.push(card);
  emitRuleEvent(state, () => ({ type: "CardDrawn", playerId, cardInstanceId: card.instanceId,
    fromZone: "deck", toZone: "hand", reason, ...(reason === "setup" && { actionSeq: 0 }) }), 2);
}

export function drawWithBurnOut(
  state: GameState,
  playerId: PlayerId,
  count: number,
  rng?: Rng,
  reason: DrawReason = "effect",
): void {
  const player = state.players[playerId];
  const handSizeBefore = player.hand.length;
  moveFromDeckWithBurnOut(state, playerId, count, rng, card => {
    drawIntoHand(state, playerId, card, reason);
  });
  recordDrawGroup(state, playerId, handSizeBefore);
}

export function moveFromDeckWithBurnOut(
  state: GameState, playerId: PlayerId, count: number, rng: Rng | undefined,
  moveCard: (card: CardInstance) => void,
): void {
  const player = state.players[playerId];
  const opponentId = (1 - playerId) as PlayerId;
  let burnOutsInSequence = 0;
  let remaining = count;

  while (remaining > 0 && !state.isGameOver) {
    const card = player.mainDeck.pop();
    if (card) {
      moveCard(card);
      remaining--;
      continue;
    }

    // ── Burn Out (432.1.a → 431.2) ── // RULE-DELETED-IN-1.5: 待语义复核
    burnOutsInSequence++;

    if (player.trash.length > 0) {
      // 432.2.b: recycle trash into main deck — MUST be randomized
      if (!rng) {
        throw new UnsupportedRule(
          "432.2.b",
          "Burn Out requires randomized recycle of trash into the main deck, but no RNG was provided",
        );
      }
      const shuffled = rng.shuffle(player.trash);
      player.trash = [];
      for (const c of shuffled) {
        c.zone = "mainDeck";
      }
      player.mainDeck = shuffled;
      recordRecycledCards(state, playerId, shuffled.map(card => card.instanceId));
    }

    // 432.2.c: choose an opponent to gain 1 point (duel: the only opponent)
    if (burnOutsInSequence === 1) gainPoints(state, opponentId, 1, "burnOut");
    else applyPointGain(state, opponentId, 1, "burnOut");

    // 431.3.c.1: points gained after the FIRST Burn Out of the sequence that
    // reach/pass the Victory Score (and more than any opponent) win immediately.
    if (burnOutsInSequence > 1) {
      const opponent = state.players[opponentId];
      if (opponent.points >= victoryScoreFor(state) && hasMorePointsThanAnyOpponent(state, opponentId)) {
        endDuel(state, opponentId, `Burn Out: opponent reached ${opponent.points} points (immediate win, rule 431.3.c.1)`);
        return;
      }
    }

    // 431.3: "A player's Main Deck may remain empty as they Burn Out... When // RULE-DELETED-IN-1.5: 待语义复核
    // they attempt to perform the original action again, it will cause another
    // Burn Out." Because the Burn Out itself ends with "then draws 1" (431.2) // RULE-DELETED-IN-1.5: 待语义复核
    // and 315.4.b.2 ("After completing the Burn Out the Turn Player still
    // Draws 1"), the sequence CONTINUES while deck and trash are both empty —
    // it does not stop after one Burn Out per outstanding card. 432.3.a: this
    // repeats "until an opponent passes the Victory Score and wins the game",
    // which is guaranteed to terminate the loop in a duel (the opponent gains
    // 1 point per iteration and wins immediately from the 2nd Burn Out onward,
    // rule 431.3.c.1). Decrementing `remaining` here would truncate the
    // sequence and let the first-Burn-Out point escape the 431.3.c.1 check.
  }
}

/**
 * 432.2.b support probe: would drawing `count` cards require the randomized
 * Trash recycle (the one step that needs an `Rng`)?
 *
 * Drawing never adds cards to Trash, so the answer is simply "does the draw
 * run past the Main Deck while the Trash is not empty". A caller that pays
 * costs BEFORE the draw can pass the post-cost Trash size (`trashAfterCosts`,
 * e.g. `costKillSource` puts the source itself into Trash, 203.1 / 429.2).
 *
 * Pure: no state is read beyond the two zone sizes and nothing is mutated.
 * Callers that cannot supply an RNG (the activated-ability resolution path)
 * use this to refuse the action up front instead of throwing at resolution.
 */
export function burnOutRequiresRandomRecycle(
  state: GameState,
  playerId: PlayerId,
  count: number,
  trashAfterCosts: number = state.players[playerId].trash.length,
): boolean {
  if (!Number.isFinite(count) || count <= 0) return false;
  if (count <= state.players[playerId].mainDeck.length) return false;
  return trashAfterCosts > 0;
}
