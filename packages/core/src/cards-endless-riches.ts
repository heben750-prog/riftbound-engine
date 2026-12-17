/**
 * Endless Riches — ven-022-166 (Vendetta #22, Epic, Fury). Gear.
 *
 * Printed text (cards-20260909.json, verbatim):
 *   "When you play this, banish your hand and trash, then [Burn 7].
 *    Skip your Draw Phase.
 *    You may play cards from your trash.
 *    If a card would go to your trash from anywhere other than your Main Deck,
 *    banish it instead."
 * Data: 5 Energy + 1 Fury Power; type Gear; domains ["Fury"].
 *
 * IMPLEMENTED IN THIS SLICE
 * -------------------------
 *  1. "When you play this, banish your hand and trash, then [Burn 7]"
 *     (383.4.a / 383.4.a.2 Play Effect; 428.1-428.3 Banish; 432.1 Burn).
 *     Both halves run inside ONE play effect, top to bottom (158.1): the hand
 *     and trash are banished first (into their owners' Banishment, 108.6.a/b),
 *     then the controller burns 7 from the Main Deck.
 *  2. The continuous Replacement Effect behind
 *       "If a card would go to your trash from anywhere other than your Main
 *        Deck, banish it instead."
 *     Registered in `replacement.ts` as a `trash-destination` consumer
 *     (367 / 369 / 370 / 429.1). It is BOUND TO THE SOURCE ENTITY and applies
 *     only while that Gear is on the Board; it never affects the other player.
 *     Every existing production trash-destination write point already routes
 *     through `dispatchTrashDestinationReplacement` (burn, look-deck, discard,
 *     gear death, hidden removal, look-hand), so no write point changes here.
 *  3. "自身被摧毁：自身也被放逐" — the replacement is not exempt for its own
 *     source: if the Gear itself would go to its controller's trash from the
 *     Board, the same effect banishes it (370.1.a.1: the move to trash does
 *     not happen). `killGear` returns `"applied"` and performs none of its own
 *     Trash writes, so there is exactly one dispatch and one zone change.
 *
 * NOT IMPLEMENTED (declared, never silently dropped — supportNotes)
 *   - (BATCH-7A: "Skip your Draw Phase" IS now implemented — static
 *     `skipsControllerDrawPhase` flag read live by `turn.ts` each turn start;
 *     444.1.b / 444.2 / 444.4. No GameState field was added.)
 *   - (M7: "…from anywhere other than your Main Deck" NOW covers Board deaths.
 *     429.1 makes "would die" a case of "would go to your trash", and
 *     `killBoardCard` dispatches that as a `kill` event, so the clause is served
 *     by the second consumer `endless-riches:death-destination-banish`. A
 *     friendly Unit or Gear dying on the Board is banished instead of trashed;
 *     its [Deathknell] does not fire (the death never happened, 370.1.a.1) and
 *     no death record is written. The prior gap note
 *     `unit-death-not-routed-through-trash-destination` is removed.)
 *   - "You may play cards from your trash": the general play-source-zone
 *     mechanism (other cards declare this same gap as `play-from-trash`).
 *
 * RULE NOTES
 *  - 370.1.a.1: a replaced event did not happen — callers must skip their
 *    normal Trash write. They already do (`dispatchTrashDestinationReplacement`
 *    returning `"applied"`/`"pending"` makes every write point `continue`).
 *  - 370.2: the dispatcher applies one effect at most once per event; the
 *    replacement itself moves the card straight to Banishment, which is NOT a
 *    trash-destination event, so there is no re-dispatch loop.
 *  - 372: two Endless Riches controlled by the same player are two identical
 *    candidates; `candidateKeys` names each source instance so the dispatcher
 *    pauses for the chooser's order instead of picking one silently.
 *  - 124.1 / 428.1: `moveCardToZone` is the single zone-move primitive for a
 *    Banish — it resets the new object and records the BanishRecord.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { moveCardToZone } from "./effects.js";
import { burnCards } from "./burn.js";
import { baseCardsControlledBy } from "./base-control.js";
import { isTokenEntity } from "./tokens.js";
import {
  registerReplacementEffect,
  type KillEvent,
  type TrashDestinationEvent,
} from "./replacement.js";


export const ENDLESS_RICHES_ENTITY_ID = "Endless Riches::Gear";
/** Printing used for verification/coverage evidence. */
export const ENDLESS_RICHES_PRINTING_ID = "ven-022-166";
/** Printed [Burn 7]. */
export const ENDLESS_RICHES_BURN_COUNT = 7;
/** Stable id of the registered Replacement Effect (audit / trace / 372 choice). */
export const ENDLESS_RICHES_REPLACEMENT_ID = "endless-riches:trash-destination-banish";
/** `BanishRecord.source` tag for the play effect's hand/trash banish. */
const BANISH_SOURCE_PLAY = "endless-riches:play";
/** `BanishRecord.source` tag for the replacement's banish. */
const BANISH_SOURCE_REPLACEMENT = ENDLESS_RICHES_REPLACEMENT_ID;

// ─── Source lookup (the effect lives while the Gear is on the Board) ───────

/**
 * The Endless Riches instances `playerId` controls that are currently on the
 * Board. A Gear physically lives in its owner's `base` array (gear.ts
 * location model; control may differ from ownership); an attached Gear stays
 * in that array too (a Gear can be Equipment, but this one is non-Equippable, so `zone === "base"` is the only
 * reachable case — the check is still written against the physical array so a
 * future relocation cannot silently keep the effect alive off-Board).
 */
function boardSourcesOf(state: GameState, playerId: PlayerId): CardInstance[] {
  // 056 / 188: a Gear taken by gainControlOfGear stays in its OWNER's Base but is
  // controlled by someone else, so sources are collected by controller across
  // every Base (base-control.ts), never by whose Base array holds the card.
  return baseCardsControlledBy(state, playerId).filter(
    (card) =>
      card.entityId === ENDLESS_RICHES_ENTITY_ID &&
      (card.zone === "base" || card.zone === "battlefield"),
  );
}

/** True while at least one Endless Riches controlled by `playerId` is on the Board. */
export function endlessRichesOnBoard(state: GameState, playerId: PlayerId): boolean {
  return boardSourcesOf(state, playerId).length > 0;
}

/**
 * 370.1 applicability, read live from the Board (never cached):
 *  - only the `trash-destination` event kind (367 / 369 / 429.1);
 *  - the Main Deck is explicitly excluded by the printed text;
 *  - the receiving trash must be the SOURCE CONTROLLER's own trash, and the
 *    card must belong to that player (108.6.a/b: trash is owner-routed, so an
 *    opponent's card can never be "your trash" in the first place — the check
 *    makes that assumption explicit instead of relying on routing);
 *  - the source must still be on the Board at the moment of the event (370.3).
 */
function endlessRichesApplies(state: GameState, event: TrashDestinationEvent): boolean {
  if (event.originZone === "mainDeck") return false;
  // Only zones the Banish primitive can move FROM (effects.ts::moveCardToZone:
  // base / battlefield / hand; trash is rejected upstream by the dispatcher).
  // A wider origin has no zone-move primitive yet — refusing here keeps the
  // effect honest instead of throwing inside `replace()`.
  if (event.originZone !== "base" && event.originZone !== "battlefield" && event.originZone !== "hand") {
    return false;
  }
  const destination = event.trashPlayerId;
  // 056.2 / 429.2: a card goes to its OWNER's Trash; "your trash" is judged by
  // ownership only — the controller at the moment of the event is irrelevant.
  if (event.snapshot.ownerId !== destination) return false;
  if (event.card.ownerId !== destination) return false;
  // 428.1: a card already in Banishment is not "going to trash".
  if (event.card.zone === "banishment") return false;
  return boardSourcesOf(state, destination).length > 0;
}

/**
 * 370.1.a.1 — the move to Trash does not happen; the card is banished instead.
 * `moveCardToZone` owns the whole move (428.1 / 108.6.a/b / 124.1).
 */
function banishInsteadOfTrash(state: GameState, event: TrashDestinationEvent, sourceKey?: string): void {
  const card = event.card;
  if (card.zone !== event.originZone) {
    // 370.3: the event was examined before the object changed zones. Reaching
    // here means another effect moved it in between — refuse rather than
    // banish from a zone the event never named.
    throw new Error(
      `Endless Riches replacement: card ${card.instanceId} is in "${card.zone}" but the event origin was "${event.originZone}" (370.3)`,
    );
  }
  const sources = boardSourcesOf(state, event.trashPlayerId);
  const source = sourceKey === undefined
    ? sources[0]
    : sources.find((candidate) => candidate.instanceId === sourceKey);
  if (source === undefined) {
    // The dispatcher only calls replace() after appliesTo said yes; a missing
    // source is a stale candidate (the Gear left between pause and answer).
    throw new Error(
      `Endless Riches replacement: source ${sourceKey ?? "(any)"} is no longer on the Board (370.1)`,
    );
  }
  moveCardToZone(state, card, "banishment", { banishSource: BANISH_SOURCE_REPLACEMENT });
  state.resolutionTraces.push(
    `endless-riches:banish-instead-of-trash:${card.instanceId}:from=${event.originZone}:player=${event.trashPlayerId} (370.1.a.1 / 428.1)`,
  );
}

/**
 * The replacement effect. Registered once per process (idempotent in
 * `registerReplacementEffect`); the per-game binding is the LIVE Board check in
 * `appliesTo`/`replace`, so nothing survives the source leaving the Board or
 * leaks to the other player.
 */
export function registerEndlessRichesReplacement(): void {
  registerReplacementEffect({
    id: ENDLESS_RICHES_REPLACEMENT_ID,
    sourceEntityId: ENDLESS_RICHES_ENTITY_ID,
    appliesTo: (state, event) =>
      event.kind === "trash-destination" && endlessRichesApplies(state, event),
    // 372: one candidate per source instance controlled by the affected player.
    candidateKeys: (state, event) => {
      if (event.kind !== "trash-destination") return [];
      return boardSourcesOf(state, event.trashPlayerId).map((card) => card.instanceId);
    },
    replace: (state, event, sourceKey) => {
      if (event.kind !== "trash-destination") {
        throw new Error(`Endless Riches replacement: unexpected event kind "${event.kind}"`);
      }
      banishInsteadOfTrash(state, event, sourceKey);
    },
  });
  registerEndlessRichesDeathReplacement();
}

// ─── 429.1 — a Unit death is the SAME event (kill → trash) ─────────────────

/**
 * Rules 367 / 369 / 429.1: a permanent dying on the Board and a card being sent
 * to Trash are not two events — "would die" is one case of "would go to your
 * trash". Endless Riches prints **from anywhere other than your Main Deck**, so
 * a friendly Unit (or Gear) dying on the Board is squarely inside the printed
 * text and must be banished instead of trashed.
 *
 * This consumer registers on the `kill` event because that is the shape
 * `effects.ts::killBoardCard` dispatches; it is the SAME printed clause the
 * `trash-destination` consumer above serves, so the two share the audit id
 * prefix and the applicability predicate.
 *
 * NO ENGINE WRITE POINT CHANGES: `killBoardCard` already returns `"replaced"`
 * for any non-`none` outcome and skips its own Trash push, its death record and
 * its [Deathknell] snapshot. The banish is performed here with the ordinary
 * zone-move primitive (428.1 / 108.6.a/b / 124.1), which also detaches attached
 * Gear (436.4.b) and resets the object exactly as the death path would.
 *
 * NOT APPLIED TO (explicit, tested):
 *  - a TOKEN: a token is not a card and never enters a Trash; there is nothing
 *    to banish (428.1 governs cards). Left to the ordinary death path.
 *  - a kill whose Trash destination is the OPPONENT's trash: the clause is
 *    "your trash" only. `killBoardCard` always routes to the card OWNER's
 *    trash (056.2 / 429.2), so the destination is read from the event. Owner and
 *    controller are judged separately: a Unit I own but an opponent controls dies
 *    into MY trash and IS replaced; a Unit I control but an opponent owns is not.
 */
export const ENDLESS_RICHES_DEATH_REPLACEMENT_ID = "endless-riches:death-destination-banish";

function endlessRichesDeathApplies(state: GameState, event: KillEvent): boolean {
  // 429.1: the death's Trash destination is the affected player's trash.
  const destination = event.trashPlayerId;
  // 056.2 / 429.2: a killed permanent goes to its OWNER's trash, whoever controlled it at
  // death, so "your trash" is matched on OWNERSHIP only; the snapshot controller is
  // intentionally not compared (a stolen Unit dying still goes to its owner's trash).
  if (event.snapshot.ownerId !== destination) return false;
  if (event.card.ownerId !== destination) return false;
  // A token is not a card: no Banishment to banish it into (428.1).
  if (isTokenEntity(event.card.entityId)) return false;
  // 428.1: only Board objects can die; anything else is not this event.
  if (event.snapshot.zone !== "base" && event.snapshot.zone !== "battlefield") return false;
  return boardSourcesOf(state, destination).length > 0;
}

function banishInsteadOfDeath(state: GameState, event: KillEvent, sourceKey?: string): void {
  const card = event.card;
  // 370.3: the event was examined before the object changed zones.
  if (card.zone !== event.snapshot.zone) {
    throw new Error(
      `Endless Riches death replacement: card ${card.instanceId} is in "${card.zone}" but the event snapshot was "${event.snapshot.zone}" (370.3)`,
    );
  }
  const sources = boardSourcesOf(state, event.trashPlayerId);
  const source = sourceKey === undefined
    ? sources[0]
    : sources.find((candidate) => candidate.instanceId === sourceKey);
  if (source === undefined) {
    throw new Error(
      `Endless Riches death replacement: source ${sourceKey ?? "(any)"} is no longer on the Board (370.1)`,
    );
  }
  moveCardToZone(state, card, "banishment", { banishSource: ENDLESS_RICHES_DEATH_REPLACEMENT_ID });
  state.resolutionTraces.push(
    `endless-riches:banish-instead-of-death:${card.instanceId}:zone=${event.snapshot.zone}:player=${event.trashPlayerId} (429.1 / 370.1.a.1)`,
  );
}

function registerEndlessRichesDeathReplacement(): void {
  registerReplacementEffect({
    id: ENDLESS_RICHES_DEATH_REPLACEMENT_ID,
    sourceEntityId: ENDLESS_RICHES_ENTITY_ID,
    appliesTo: (state, event) => event.kind === "kill" && endlessRichesDeathApplies(state, event),
    candidateKeys: (state, event) => {
      if (event.kind !== "kill") return [];
      return boardSourcesOf(state, event.trashPlayerId).map((card) => card.instanceId);
    },
    replace: (state, event, sourceKey) => {
      if (event.kind !== "kill") {
        throw new Error(`Endless Riches death replacement: unexpected event kind "${event.kind}"`);
      }
      banishInsteadOfDeath(state, event, sourceKey);
    },
  });
}

// ─── Play effect ────────────────────────────────────────────

/**
 * "banish your hand and trash": every card in the controller's hand and trash
 * moves to its OWNER's Banishment (428.1 / 108.6.a/b). Iteration is over a
 * snapshot because `moveCardToZone` splices the live containers. Printed order
 * is hand first, then trash — kept deterministic so the BanishRecord order and
 * therefore the semantic hash are stable.
 */
function banishHandAndTrash(state: GameState, playerId: PlayerId): number {
  const player = state.players[playerId];
  let banished = 0;
  for (const card of [...player.hand]) {
    moveCardToZone(state, card, "banishment", { banishSource: BANISH_SOURCE_PLAY });
    banished += 1;
  }
  for (const card of [...player.trash]) {
    moveCardToZone(state, card, "banishment", { banishSource: BANISH_SOURCE_PLAY });
    banished += 1;
  }
  return banished;
}

// ─── Card definition ────────────────────────────────────────

/**
 * Placeholder Equip data: this Gear prints no [Equip] ability, so it is never
 * Equipment (same convention as the R77 non-Equippable Gears / Forgotten
 * Signpost): 99 Energy, `equippable: false` keeps it out of Equip and
 * [Weaponmaster] candidate lists.
 */
const NON_EQUIPMENT_GEAR = {
  mightBonus: 0,
  equipCost: { energy: 99, powerAmount: 0, powerDomain: "Fury" },
  equippable: false,
} as const;

export const EndlessRiches: CardDefinition = {
  entityId: ENDLESS_RICHES_ENTITY_ID,
  name: "Endless Riches",
  cardType: "Gear",
  // ven-022-166: 5 Energy + 1 Fury Power.
  cost: { energy: 5, powerAmount: 1, powerDomain: "Fury" },
  gear: { ...NON_EQUIPMENT_GEAR, equipCost: { ...NON_EQUIPMENT_GEAR.equipCost } },
  targets: [],
  requires: [
    "gear",
    "burn",
    "banish",
    "replacement-effect",
    "power-payment",
  ],
  // A Gear resolves no Chain effect of its own: the printed text is a Play
  // Effect (383.4.a) plus a continuous replacement, both below.
  // BATCH-7A: static "Skip your Draw Phase" (444.1.b, 444.2, 444.4) —
  // turn.ts skips the controller's Draw Phase while this is on their Board.
  skipsControllerDrawPhase: true,
  grantsControllerTrashPlay: true,
  supportNotes: [],
  ruleBasis:
    "ven-022-166; 'When you play this, banish your hand and trash, then " +
    "[Burn 7]. Skip your Draw Phase. You may play cards from your trash. If a " +
    "card would go to your trash from anywhere other than your Main Deck, " +
    "banish it instead.' — 148.1.a.1/149.1 (Gear enters Base Ready), " +
    "383.4.a/383.4.a.2 ('when you play this' Play Effect), 158.1 (top-to-bottom " +
    "instructions), 428.1/428.2/108.6.a/b (Banish into the owner's Banishment), " +
    "432.1-431.3 (Burn 7 = mill from the Main Deck, Burn Out sequence), " +
    "367/369/370/370.1.a.1/370.3 (Replacement Effect on the trash-destination " +
    "event; 429.1 makes a Unit/Gear death on the Board the same event, served by " +
    "endless-riches:death-destination-banish), " +
    "372 (two copies = two candidates, chooser orders), 429.1 (death is " +
    "a trash-destination event), 444.1.b/444.2/444.4 ('Skip your Draw Phase' = " +
    "static Replacement Effect, turn.ts reads skipsControllerDrawPhase live). " +
    "355: You may play cards from your trash at their normal cost.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "383.4.a / 383.4.a.2 — 'When you play this, banish your hand and " +
        "trash, then [Burn 7]' (428.1, 108.6.a/b, 432.1).",
      resolve: (ctx) => {
        const controllerId = ctx.item.controllerId;
        const banished = banishHandAndTrash(ctx.state, controllerId);
        const burned = burnCards(
          ctx.state,
          controllerId,
          ENDLESS_RICHES_BURN_COUNT,
          ctx.rng,
        );
        ctx.log(
          `Endless Riches: played — controller ${controllerId} banished ${banished} card(s) from hand and trash (428.1), then burned ${burned} card(s) ([Burn ${ENDLESS_RICHES_BURN_COUNT}], 432.1)`,
        );
      },
    },
  ],
};

/** Register the definition + its replacement effect (idempotent). */
export function registerEndlessRiches(): void {
  if (!hasCardDefinition(ENDLESS_RICHES_ENTITY_ID)) {
    registerCard(EndlessRiches);
  }
  registerEndlessRichesReplacement();
}
