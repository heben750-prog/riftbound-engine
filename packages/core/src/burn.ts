/**
 * [Burn N] — "Put the top N cards of your Main Deck into your trash."
 *
 * Rule basis: 432.1-431.3. Burn is a MILL, not damage: the cards move from the // RULE-DELETED-IN-1.5: 待语义复核
 * owner's Main Deck to that owner's Trash and no Might/damage is dealt.
 *
 * Burn Out (432.1/431.2) applies exactly as it does for a draw: when more // RULE-DELETED-IN-1.5: 待语义复核
 * cards must leave the Main Deck than remain there, the shared handler in
 * `burnout.ts::moveFromDeckWithBurnOut` performs the rule-mandated sequence
 *   (a) do as much as possible,
 *   (b) recycle the Trash into the Main Deck (randomized, 432.2.b),
 *   (c) an opponent gains 1 point,
 *   (d) complete the rest of the action,
 * including the immediate-win check for points gained after the first Burn Out
 * of the sequence (431.3.c.1). This module NEVER re-implements that sequence:
 * every deck move goes through `moveFromDeckWithBurnOut`.
 *
 */
import { putInTrash } from "./trash-source.js";
import type { BurnedCardEvent, GameState, PlayerId } from "./types.js";
import type { Rng } from "./rng.js";
import { mulberry32 } from "./rng.js";
import { moveFromDeckWithBurnOut } from "./burnout.js";
import { dispatchTrashDestinationReplacement } from "./replacement.js";

/**
 * Burn `count` cards from `playerId`'s Main Deck into that player's Trash.
 *
 * @returns the number of cards that actually entered the Trash. This is lower
 *          than `count` only when the game ended during a Burn Out sequence
 *          before the remaining cards could be moved (431.3.c.1), or when a
 *          trash-destination replacement (367 / 370.1.a.1) sent a card
 *          elsewhere — a replaced card never "entered the Trash".
 *
 * `rng` is the game RNG and is only consumed if a Burn Out actually has to
 * randomize the Trash back into the Main Deck (432.2.b). When omitted, a
 * deterministic RNG derived from `state.seed` is used so the three-argument
 * signature stays replay-deterministic; callers resolving a card should pass
 * `ctx.rng` so the shared game RNG stream is used.
 */
export function burnCards(
  state: GameState,
  playerId: PlayerId,
  count: number,
  rng?: Rng,
  instruction?: { id: string; events: BurnedCardEvent[] },
): number {
  if (state.isGameOver) return 0;
  if (!Number.isFinite(count) || count <= 0) return 0;

  const player = state.players[playerId];
  let burned = 0;
  moveFromDeckWithBurnOut(state, playerId, Math.floor(count), rng ?? mulberry32(state.seed), card => {
    if (dispatchTrashDestinationReplacement(state, card, "mainDeck", "burn-out", playerId) === "none") {
      card.zone = "trash";
      putInTrash(state, card);
      burned++;
      instruction?.events.push({
        instructionId: instruction.id, instanceId: card.instanceId, cardType: card.cardType,
        might: card.cardType === "Unit" ? card.might : null,
      });
    }
  });
  return burned;
}
