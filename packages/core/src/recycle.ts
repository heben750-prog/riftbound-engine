/**
 * Round 21 Stream D — Recycle shared base (trash → Main Deck bottom).
 *
 * Rules under implementation (Core Rules 2026-07-16):
 *  - 417.1   Recycling takes one or more cards from a specified zone and puts
 *            them on the bottom of the corresponding deck.
 *  - 417.1.a Main Deck cards are Recycled to the Main Deck.
 *  - 416.1.c Each player Recycles cards to their OWN Main Deck, regardless of // RULE-DELETED-IN-1.5: 待语义复核
 *            which player was instructed to perform the Recycle action. This is
 *            why the destination is derived from `ownerId` and never from a
 *            spell's controller.
 *  - 124.1   A Game Object changing zones to/from a Non-Board zone becomes a
 *            new object: Damage, Temporary Modifications and all statuses
 *            (Exhausted / Stunned / Empowered / Hidden / Attached) are cleared.
 *  - 417.4   When part of an effect, the player Recycles as many cards as
 *            possible from the specified zone. Callers therefore pass a list
 *            that is already legal for the effect; this primitive rejects an
 *            illegal list instead of silently recycling a subset.
 *
 * Scope boundary — deliberate:
 *  - This is the MAIN DECK primitive only. Rule 417.1.b sends Runes to the
 *    Rune Deck; a Rune in Trash is not a legal input here, so it is rejected
 *    explicitly. `effects.ts::recycleEffect` remains the separate
 *    corresponding-deck helper and is NOT renamed or rewritten.
 *  - No card definition is registered by this module. It is card-independent.
 *  - No RNG is consumed. Rule 417.5 randomizes the order of cards Recycled to
 *    the Main Deck simultaneously; callers that need that behaviour must pass
 *    an already-randomized list (the injected RNG belongs to the caller).
 *    This primitive places cards in the caller's order, which also keeps the
 *    engine deterministic for a fixed call sequence.
 *
 * Failure contract (all-or-nothing):
 *  The complete input is validated BEFORE the first mutation. If any id is
 *  missing, not physically in that owner's Trash, owned by someone else,
 *  duplicated, or a Rune, the call throws and the state is untouched.
 */
import { clearEmpowerStacks } from "./empower-stacks.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { UnsupportedRule, clearMarkedDamage } from "./effects.js";
import { recordRecycledCards } from "./occurrences.js";
import { ceaseTokenAt } from "./token-identity.js";

/** Error prefix shared by every rejection in this module. */
const PREFIX = "recycleCardsToDeckBottom";
/** Error prefix for the multi-owner helper (kept distinct for diagnostics). */
const MULTI_PREFIX = "recycleCardsToOwnersDecks";

/**
 * Recycle cards from `ownerId`'s Trash to the bottom of that owner's Main Deck.
 *
 * "Bottom" is the front of the `mainDeck` array (the same representation used
 * by `effects.ts::recycleEffect` and `actions.ts`). Cards are inserted in the
 * caller's order, so for `[a, b, c]` the deck's first three entries become
 * `[a, b, c]`.
 *
 * @param state          Game state (mutated only after full validation).
 * @param ownerId        Owner of the Trash and of the destination Main Deck.
 * @param cardInstanceIds Cards to recycle, in placement order. May be empty.
 * @returns The number of cards moved (0 for an empty list).
 * @throws Error / UnsupportedRule when the list is not legal; state unchanged.
 */
export function recycleCardsToDeckBottom(
  state: GameState,
  ownerId: PlayerId,
  cardInstanceIds: readonly string[],
): number {
  // 417.4: an empty instruction to recycle is a no-op, not an error.
  if (cardInstanceIds.length === 0) return 0;

  const player = state.players[ownerId];
  if (player === undefined) {
    throw new Error(`${PREFIX}: player ${String(ownerId)} does not exist`);
  }

  // ── Validate everything before mutating anything ─────────────
  const seen = new Set<string>();
  const cards: CardInstance[] = [];

  for (const instanceId of cardInstanceIds) {
    if (seen.has(instanceId)) {
      throw new Error(
        `${PREFIX}: duplicate card instance id "${instanceId}" — each card may be recycled only once`,
      );
    }
    seen.add(instanceId);

    // 416.1.c: the card must be in THIS owner's Trash. A card in the other // RULE-DELETED-IN-1.5: 待语义复核
    // player's Trash is not a legal input, even if its ownerId happens to
    // match (physical zone and owner are both checked).
    const card = player.trash.find((c) => c.instanceId === instanceId);
    if (card === undefined) {
      throw new Error(
        `${PREFIX}: card instance "${instanceId}" is not in player ${ownerId}'s trash`,
      );
    }
    if (card.zone !== "trash") {
      throw new Error(
        `${PREFIX}: card instance "${instanceId}" has zone "${card.zone}", expected "trash"`,
      );
    }
    if (card.ownerId !== ownerId) {
      throw new Error(
        `${PREFIX}: card instance "${instanceId}" is owned by player ${card.ownerId}, not ${ownerId} (416.1.c)`, // RULE-DELETED-IN-1.5: 待语义复核
      );
    }
    // 417.1.b: Runes belong to the Rune Deck. This primitive is Main Deck
    // only and must not silently put a Rune into the Main Deck.
    if (card.cardType === "Rune") {
      throw new UnsupportedRule(
        "417.1.b",
        `${PREFIX}: Rune "${instanceId}" must be recycled to the Rune Deck, not the Main Deck`,
      );
    }

    cards.push(card);
  }

  // ── Mutate (every precondition has passed) ──────────────────
  return applyRecycle(
    state,
    cards.map((card) => ({ ownerId, card })),
  );
}

/**
 * all-or-nothing call (rules 416.1.c / 417.4). // RULE-DELETED-IN-1.5: 待语义复核
 *
 * Several printed effects take cards from "opponents' trashes" or "trashes"
 * and have EACH OWNER recycle their own card (e.g. Disposal Order, Forge of
 * the Future). Calling {@link recycleCardsToDeckBottom} once per owner would
 * apply the first group before discovering that a later group is illegal,
 * breaking the all-or-nothing contract. This helper validates the COMPLETE
 * list across both trashes first, then moves every card to its OWN owner's
 * Main Deck bottom.
 *
 * Ordering: within each owner's deck, cards keep their relative order from
 * `cardInstanceIds`. Interleaving between owners in the input does not leak
 * into either deck. This is the deterministic caller order; rule 417.5's
 * randomization remains the caller's responsibility (no RNG is consumed
 * here).
 *
 * @param state           Game state (mutated only after full validation).
 * @param cardInstanceIds Cards to recycle, in placement order. May be empty.
 * @returns The number of cards moved (0 for an empty list).
 * @throws Error / UnsupportedRule when any card is missing, duplicated, not
 *         physically in its owner's Trash, or a Rune. State is unchanged.
 */
export function recycleCardsToOwnersDecks(
  state: GameState,
  cardInstanceIds: readonly string[],
): number {
  if (cardInstanceIds.length === 0) return 0;

  const seen = new Set<string>();
  const located: { ownerId: PlayerId; card: CardInstance }[] = [];

  for (const instanceId of cardInstanceIds) {
    if (seen.has(instanceId)) {
      throw new Error(
        `${MULTI_PREFIX}: duplicate card instance id "${instanceId}" — each card may be recycled only once`,
      );
    }
    seen.add(instanceId);

    // The physical Trash is authoritative for rule 416.1.c: the card is // RULE-DELETED-IN-1.5: 待语义复核
    // recycled by the player whose Trash currently holds it.
    let found: { ownerId: PlayerId; card: CardInstance } | undefined;
    for (const player of state.players) {
      const card = player.trash.find((c) => c.instanceId === instanceId);
      if (card !== undefined) {
        found = { ownerId: player.id, card };
        break;
      }
    }
    if (found === undefined) {
      throw new Error(
        `${MULTI_PREFIX}: card instance "${instanceId}" is not in any player's trash`,
      );
    }

    const { ownerId, card } = found;
    if (card.zone !== "trash") {
      throw new Error(
        `${MULTI_PREFIX}: card instance "${instanceId}" has zone "${card.zone}", expected "trash"`,
      );
    }
    if (card.ownerId !== ownerId) {
      throw new Error(
        `${MULTI_PREFIX}: card instance "${instanceId}" is owned by player ${card.ownerId} but is in player ${ownerId}'s trash (416.1.c)`, // RULE-DELETED-IN-1.5: 待语义复核
      );
    }
    if (card.cardType === "Rune") {
      throw new UnsupportedRule(
        "417.1.b",
        `${MULTI_PREFIX}: Rune "${instanceId}" must be recycled to the Rune Deck, not the Main Deck`,
      );
    }
    located.push({ ownerId, card });
  }

  return applyRecycle(state, located);
}

/**
 * Shared mutation tail: every precondition has already passed.
 *
 * Removes by object identity (never by a re-lookup of the id), applies the
 * 124.1 new-object reset, forces controller = owner (416.1.c), and inserts // RULE-DELETED-IN-1.5: 待语义复核
 * each owner's cards at the FRONT of that owner's Main Deck (bottom), keeping
 * the caller's relative order within each owner.
 */
function applyRecycle(
  state: GameState,
  located: readonly { ownerId: PlayerId; card: CardInstance }[],
): number {
  for (const { ownerId, card } of located) {
    const trash = state.players[ownerId].trash;
    const index = trash.indexOf(card);
    if (index < 0) {
      throw new Error(
        `${PREFIX}: card instance "${card.instanceId}" vanished from player ${ownerId}'s trash`,
      );
    }
    trash.splice(index, 1);
  }

  return placeRecycledCards(state, located);
}

export function recycleChainCardToDeckBottom(state: GameState, card: CardInstance): void {
  if (card.zone !== "chain" || card.cardType === "Rune") throw new Error(`Invalid chain recycle for ${card.instanceId}`);
  placeRecycledCards(state, [{ ownerId: card.ownerId, card }]);
}

export function placeRecycledCards(state: GameState, located: readonly { ownerId: PlayerId; card: CardInstance }[]): number {
  for (const { ownerId, card } of located) {
    card.zone = "mainDeck";
    // 124.1: a new object in a Non-Board zone — clear location, attachment,
    // damage, Temporary Modifications and every status.
    card.battlefieldIndex = undefined;
    card.attachedToInstanceId = undefined;
    clearMarkedDamage(card);
    card.modifiers = [];
    card.buffs = 0;
    card.exhausted = false;
    card.stunned = false;
    clearEmpowerStacks(card);
    card.hidden = false;
    // 416.1.c: the owner recycles to their own deck. Control never follows // RULE-DELETED-IN-1.5: 待语义复核
    // the player who caused the recycle.
    card.controllerId = ownerId;
  }

  // Bottom = front of each owner's array. Preserve each owner's relative
  // caller order; a player with no cards in the batch is untouched.
  const byOwner = new Map<PlayerId, CardInstance[]>();
  for (const { ownerId, card } of located) {
    const list = byOwner.get(ownerId);
    if (list === undefined) byOwner.set(ownerId, [card]);
    else list.push(card);
  }
  for (const [ownerId, cards] of byOwner) {
    const owner = state.players[ownerId];
    owner.mainDeck.unshift(...cards);
    for (let index = cards.length - 1; index >= 0; index--) ceaseTokenAt(state, owner, "mainDeck", index);
    recordRecycledCards(state, ownerId, cards.map(card => card.instanceId));
  }

  return located.length;
}

/**
 * Convenience wrapper for recycling exactly one card.
 *
 * @returns 1 on success.
 * @throws Same conditions as {@link recycleCardsToDeckBottom}.
 */
export function recycleOne(
  state: GameState,
  ownerId: PlayerId,
  cardInstanceId: string,
): number {
  return recycleCardsToDeckBottom(state, ownerId, [cardInstanceId]);
}
