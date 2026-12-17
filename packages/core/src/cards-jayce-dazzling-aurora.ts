/**
 * JAYCE-1 — Dazzling Aurora (ogn-160-298), Gear, 9 Energy + 2 Body Power.
 *
 * Printed (cards-20261031 snapshot, text.plain):
 *   "At the end of your turn, reveal cards from the top of your Main Deck until you
 *    reveal a unit. Play it, ignoring its cost, and recycle the rest."
 *
 * Rule basis (core-20261009):
 *  - 317.1 / 383.2.c: "At the end of your turn" is a Triggered Ability of this Gear, controlled by
 *    the player who controls the Gear ("your" = the trigger's controller). Condition 383.2.a.1: the
 *    Gear is on the Board (Base or Battlefield); a Gear in Trash / hand does not trigger.
 *  - 425.1 / 425.3.a: the reveal is a SNAPSHOT of the top of the Main Deck, read top-first up to and
 *    including the first Unit. It is opened through `revealFromDeck` (the single reveal throat) and
 *    closed in a `finally` (424.1.a.3), so a throwing branch never leaves a stale Reveal behind.
 *  - "until you reveal a unit": the revealed run is every card from the top down to the first Unit.
 *    No Unit in the Main Deck: the whole deck is revealed (425.3), nothing is played (no choice).
 *  - "Play it, ignoring its cost" (356.1): the Unit is placed through the shared play-from-zone
 *    primitive with `ignore: "all"` — Energy AND Power are waived (no partial waiver: the Power of a
 *    Unit is part of its cost too). Base placement (148.1.a); entry state per 143.4 / 369.3.
 *  - "and recycle the rest" (417.1.a / 417.1.c): every other revealed card goes to the bottom of the
 *    controller's own Main Deck. 417 does not fix the order among the recycled cards; the order is the
 *    fixed snapshot order (top-first), the same convention as Rek'sai.
 *
 * Fail-closed (never fabricated):
 *  - A revealed Unit that the free play cannot perform (a declared additional cost, play-time
 *    choice, [Repeat] cost, accelerate grant, play lock, ...) is refused by `freePlayBlocker` BEFORE
 *    anything moves; the resolution throws UnsupportedRule. The instruction is never silently
 *    skipped or recycled in place of a play that the printed text requires.
 *
 * Shared machinery (reused, not re-implemented):
 *  - the Reveal record (`reveal-from-deck.ts` / `look-hand.ts`), the free Unit play
 *    (`play-from-zone.ts::playUnitFromZone`), the blocker read (`cards-blind-fury.ts::freePlayBlocker`),
 *    the end-of-turn event (`triggers.ts::END_OF_TURN_TRIGGER_WHEN`). The bottom-of-deck placement
 *    mirrors Rek'sai (`cards-reksai-void-burrower.ts::recycleToBottom`).
 */
import type { CardDefinition, ResolveContext, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { closeDeckReveal } from "./look-hand.js";
import { revealFromDeck } from "./reveal-from-deck.js";
import { electGrantedPlay, remainingAfterRevealedPlay } from "./reveal-play.js";
import { freePlayBlocker } from "./cards-blind-fury.js";
import { playFromZoneSupport, playUnitFromZone } from "./play-from-zone.js";
import { UnsupportedRule } from "./effects.js";
import { END_OF_TURN_TRIGGER_WHEN } from "./triggers.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";

export const DAZZLING_AURORA_ENTITY_ID = "Dazzling Aurora::Gear";

const PREFIX = "Dazzling Aurora";

/** Deterministic reveal id (replay-stable; 108.7.d). One reveal per resolving trigger. */
export function dazzlingAuroraRevealId(chainItemId: string, ownerId: PlayerId): string {
  return `dazzling-aurora:${chainItemId}:${ownerId}`;
}

/**
 * The revealed run, top-first: every card from the top of the Main Deck down to and including the
 * first Unit (425.3.a). Without a Unit, the whole deck. Main Deck top = LAST array element.
 */
function revealRunTopFirst(state: GameState, playerId: PlayerId): { run: CardInstance[]; unit: CardInstance | undefined } {
  const deck = state.players[playerId].mainDeck;
  const run: CardInstance[] = [];
  for (let i = deck.length - 1; i >= 0; i--) {
    const card = deck[i]!;
    run.push(card);
    if (card.cardType === "Unit") return { run, unit: card };
  }
  return { run, unit: undefined };
}

/**
 * 417.1.a / 417.1.c: move the given cards to the bottom (array front) of the OWNER's Main Deck, keeping
 * the order given (snapshot order, top-first). Each must still be in that deck (validated by the caller).
 */
function recycleToBottom(state: GameState, playerId: PlayerId, cards: readonly CardInstance[]): void {
  const deck = state.players[playerId].mainDeck;
  for (const card of cards) {
    const index = deck.indexOf(card);
    if (index < 0) throw new Error(`${PREFIX}: ${card.instanceId} is not in the Main Deck (engine defect)`);
    deck.splice(index, 1);
    card.zone = "mainDeck";
    card.battlefieldIndex = undefined;
    card.attachedToInstanceId = undefined;
    card.exhausted = false;
    card.hidden = false;
    card.controllerId = card.ownerId;
  }
  deck.unshift(...cards);
}

/** "play it, ignoring its cost" (356.1): Energy AND Power waived, Base placement (148.1.a). */
function playRevealedUnitFree(state: GameState, playerId: PlayerId, card: CardInstance): void {
  const options = {
    playerId,
    instanceId: card.instanceId,
    from: "mainDeck" as const,
    destination: { kind: "base" as const },
    ignore: "all" as const,
  };
  const support = playFromZoneSupport(state, options);
  if (!support.supported) {
    throw new Error(
      `${PREFIX}: validated Unit ${card.instanceId} is not playable from the Main Deck (${support.reason ?? "unknown"}) (validation/apply divergence)`,
    );
  }
  playUnitFromZone(state, options);
}

const AURORA_END_OF_TURN: TriggeredAbilityDefinition = {
  when: END_OF_TURN_TRIGGER_WHEN,
  // 383.2.a.1: the Gear must be on the Board (Base or Battlefield) for the trigger to exist.
  condition: (_state, source) => source.zone === "base" || source.zone === "battlefield",
  ruleBasis:
    "core-20261009: ogn-160-298; 'At the end of your turn, reveal cards from the top of your Main Deck until you " +
    "reveal a unit. Play it, ignoring its cost, and recycle the rest.' - 317.1 (Ending Step), 383.2.a.1 / 383.2.c " +
    "(controller's trigger), 425.1 / 425.3.a (reveal snapshot), 424.1.a.3 (Reveal ends with the ability), " +
    "356.1 (ignoring its cost), 148.1.a (Base), 417.1.a / 417.1.c (recycle the rest to the bottom).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const playerId = item.controllerId;
    const revealId = dazzlingAuroraRevealId(item.chainItemId, playerId);
    const remaining = remainingAfterRevealedPlay(state, item, revealId);
    if (remaining) {
      recycleToBottom(state, playerId, remaining);
      closeDeckReveal(state, revealId);
      return;
    }
    const { run, unit } = revealRunTopFirst(state, playerId);
    if (run.length === 0) {
      ctx.log("Dazzling Aurora: Main Deck is empty — nothing revealed (425.3)");
      return;
    }
    // Refuse BEFORE the reveal or any move: an unsupported Unit is an explicit failure, never a silent skip.
    if (unit !== undefined && (!item.interceptedView || item.interceptedView.remaining.includes(unit.instanceId))) {
      const blocker = freePlayBlocker(state, unit, playerId);
      if (blocker !== undefined) {
        throw new UnsupportedRule(PREFIX, `revealed Unit ${unit.instanceId} cannot be played for free: ${blocker}`);
      }
    }

    const record = revealFromDeck(state, {
      revealId,
      revealingPlayerId: playerId,
      ownerId: playerId,
      sourceEntityId: item.entityId,
      zone: "mainDeck",
      cardInstanceIds: run.map((c) => c.instanceId),
    });
    try {
      if (unit !== undefined && record.cardInstanceIds.includes(unit.instanceId)) {
        if (!electGrantedPlay(state, item, unit, { from: "mainDeck", destination: "ordinary", ignore: "all" })) playRevealedUnitFree(state, playerId, unit);
        ctx.log(`Dazzling Aurora: played ${unit.instanceId} from the Main Deck for free (356.1)`);
      } else {
        ctx.log("Dazzling Aurora: no Unit in the Main Deck — nothing is played (425.3)");
      }
      const rest = run.filter(card => card !== unit && record.cardInstanceIds.includes(card.instanceId));
      recycleToBottom(state, playerId, rest);
      if (rest.length > 0) {
        ctx.log(`Dazzling Aurora: recycled ${rest.map((c) => c.instanceId).join(", ")} to the bottom of the Main Deck (417.1.a)`);
      }
    } finally {
      // 424.1.a.3: the Reveal ends with the resolving ability.
      if (state.pendingRevealPlay?.chainItemId !== item.chainItemId) closeDeckReveal(state, revealId);
    }
  },
};

export const DazzlingAurora: CardDefinition = {
  entityId: DAZZLING_AURORA_ENTITY_ID,
  name: "Dazzling Aurora",
  cardType: "Gear",
  cost: { energy: 9, powerAmount: 2, powerDomain: "Body" },
  // No [Equip] on Dazzling Aurora: `equippable: false` keeps it out of the Equip enumeration (Zhonya precedent).
  gear: { mightBonus: 0, equipCost: { energy: 0, powerAmount: 0, powerDomain: "Body" }, equippable: false },
  targets: [],
  requires: ["gear", "triggered-ability", "reveal", "recycle"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ogn-160-298; 'At the end of your turn, reveal cards from the top of your Main Deck until you " +
    "reveal a unit. Play it, ignoring its cost, and recycle the rest.' - 131.2 (9 Energy + 2 Body Power), " +
    "317.1, 383.2.c, 425.3.a, 356.1, 417.1.a / 417.1.c.",
  // A Gear's own play runs no effect; the instruction is its end-of-turn trigger.
  resolve: () => {},
  triggeredAbilities: [AURORA_END_OF_TURN],
};

export function registerJayceDazzlingAurora(): void {
  if (!hasCardDefinition(DazzlingAurora.entityId)) registerCard(DazzlingAurora);
}
