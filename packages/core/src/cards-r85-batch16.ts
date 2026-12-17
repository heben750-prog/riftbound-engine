/**
 *
 * The definitions are appended to the RAD domain list in `cards-rad.ts`, so
 * they enter the engine only through `registerRadCardDefinitions()` (RAD
 * opt-in). `allCardDefinitions()` and every census/coverage data file are
 * untouched.
 *
 * sidecar), never from the task summary. Two entries diverged:
 *
 *  - Seraphine: the brief names `rad-005`, but RAD #005 is Lingering Animus
 *    (batch 15). The "Not Alone" Seraphine is printed as `rad-sp5-005`
 *    (E5, Might 1, 1 Order Power) 鈥?that official face is implemented here.
 *  - The Waters' Wage is RAD #100, 1 Energy, Chaos (not cost-less).
 *
 *  1. The Waters' Wage   rad-100 Spell 1 Chaos [Hidden]; play a Gold token
 *     exhausted. PARTIAL: the "three ready Gold if played from face down"
 *     branch is BLOCKED 鈥?Hidden Spells have no Facedown Zone in this slice.
 *  2. Seraphine          rad-sp5-005 Unit 5+1 Order / 1; played or became
 *     exhausted -> 1 Might Recruit to Base. PARTIAL: the static "+1 [M] for
 *     each other exhausted unit you control" has no count-based modifier.
 *  3. Hexplosive Minefield rad-142 Spell 2+1 Fury/Chaos [Action]; kill any
 *     number of friendly Bomb tokens. PARTIAL: the delayed "at end of turn,
 *     play that many Bomb tokens to a single battlefield" is BLOCKED (no
 *     delayed-trigger primitive).
 *  4. Mechanical Bandit  rad-111 Gear 4+1 Fury; Beginning Phase reveal the top
 *     of each deck, draw your revealed card if it has the lowest Energy cost,
 *     recycle the rest.
 *  5. Black Rose Sanctum rad-159 Battlefield. IMPLEMENTED: "for each player,
 *     the first time each turn a non-token unit they control dies here, they
 *     play a 1 [M] Recruit unit token to their base" — the R85 First Death
 *     per Turn primitive (`firstDeathEachTurnPerPlayer`), keyed per (turn,
 *     dying player, battlefield) in the existing per-turn ledger.
 *  6. Riven              rad-043 Unit 4/4 Calm. P2-4: uses the existing
 *     per-mode turn ledger and a target group bound only to the Stun mode.
 *  7. Angler Wyrm        rad-113 Unit 8/8 Chaos [Deflect]. PARTIAL: "[T]:
 *     Choose an opponent. They must move a unit they control to my
 *     battlefield." — the activation pauses on `pendingDiscard` kind
 *     "opponentMove" and only the chosen opponent's `chooseOpponentMove` can
 *     answer (R85 opponent-move-choice primitive; 204.3 / 355.4). Duel only.
 *  8. Watchful Curator   rad-037 Unit 3+1 Calm / 4. FULL (CRIT-2): static
 *     `deflectAura` scope "friendlyGear" (amount 1) — "Your gear have [Deflect]".
 *  9. Rakelstake         rad-165 Battlefield. BLOCKED: no non-Score Battlefield
 *     trigger ("first time each turn they play a unit or gear here").
 * 10. Hunters' Circle    rad-163 Battlefield. BLOCKED:
 *     `cost-modification.ts::costReductionFor` only implements Daisy!, and the
 *     per-player per-turn "first ... here" bookkeeping has no storage.
 */
import type {
  CardDefinition,
  ResolveContext,
  TargetSpec,
} from "./carddefs.js";
import type { ActivatedAbilitySpec } from "./activated.js";
import { getCardDefinition } from "./carddefs.js";
import { beginOpponentMove, offerOpponentMoveForSource } from "./opponent-move.js";
import { DiscardPauseSignal } from "./discard.js";
import { drawCards, findBoardGear, findUnit, readyUnit } from "./effects.js";
import { playGearToken, playTokens } from "./actions.js";
import { findBoardCard, killGear } from "./gear.js";
import { scheduleDelayedTokenAtEndOfTurn } from "./delayed-token.js";
import { predict } from "./predict.js";
import { topOfDeckIds } from "./deck-manipulation.js";
import { closeDeckReveal } from "./look-hand.js";
import { revealFromDeck } from "./reveal-from-deck.js";
import { BECAME_EXHAUSTED_TRIGGER_WHEN, CARD_PLAYED_TRIGGER_WHEN, UNIT_DIED_TRIGGER_WHEN } from "./triggers.js";
import { resolveTriggeredPredict } from "./triggered-predict.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { isUnitInstance } from "./unit-type.js";
import { buffUnit, hasBuff, spendBuff } from "./buffs.js";
import { stunUnit } from "./stun.js";
import { appliedByItem } from "./seam-events-s1.js";

// 鈹€鈹€鈹€ Shared helpers 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

/** A non-hidden Board Unit (Base or Battlefield) 鈥?355.9.a.1 / 811.1.c.1. */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/** Actual printed Energy cost of a Main Deck card (206 / def ?? instance). */
function printedEnergyOf(card: CardInstance): number {
  return getCardDefinition(card.entityId)?.cost.energy ?? card.energy ?? 0;
}

// 鈹€鈹€鈹€ 1. The Waters' Wage (rad-100-167) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

export const WATERS_WAGE_ENTITY_ID = "The Waters' Wage::Spell";
export const WATERS_WAGE_GOLD_COUNT = 1;
export const WATERS_WAGE_FACEDOWN_GOLD_COUNT = 3;

/**
 * Spell, 1 Energy, no Power (Chaos), [Hidden]. Printed:
 *   "[Hidden] (Hide now for [A] to react with later for [0].)"
 *   "Play a Gold gear token exhausted. If it's your turn and you played this
 *    from face down, play three ready Gold gear tokens instead."
 *
 * IMPLEMENTED: the unconditional Gold token, created at Base and exhausted
 * (187.5 through `createGearToken`, the same primitive Reckless Innovator
 * uses). 440.1/440.2: a token is created directly into its owner's Base.
 *
 * BLOCKED: the "three ready Gold instead" branch. 811.1.a prints Hidden on
 * Spells, but this slice's Facedown Zone holds hidden UNITS only
 * (`hidden.ts::isHideableCard` / `play-from-hidden.ts::playFromHiddenSupport`
 * reject a non-Unit with `needs-facedown-zone`), so a Spell can never be
 * played from face down and the replacement branch is unreachable. Recorded,
 * never faked.
 */
export const TheWatersWage: CardDefinition = {
  entityId: WATERS_WAGE_ENTITY_ID,
  name: "The Waters' Wage",
  cardType: "Spell",
  cost: { energy: 1, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["hidden", "token-create"],
  supportNotes: [
    "PARTIAL/blocked: facedown-spell-branch 鈥?'If it's your turn and you played this from face down, play three ready Gold gear tokens instead' is unreachable: hidden Spells are rejected by the Facedown Zone (needs-facedown-zone). The unconditional 1 exhausted Gold token is implemented.",
  ],
  ruleBasis:
    "rad-100-167; '[Hidden] Play a Gold gear token exhausted. If it's your turn " +
    "and you played this from face down, play three ready Gold gear tokens " +
    "instead.' 鈥?811.1.a ([Hidden] on a Spell), 187.5 (Gold Gear token enters " +
    "exhausted), 440.1/440.2 (token created to Base). BLOCKED: the face-down " +
    "replacement branch (no Facedown Zone for Spells in this slice).",
  resolve: (ctx: ResolveContext) => {
    const token = playGearToken(ctx.state, {
      tokenEntityId: "Gold::Gear",
      controllerId: ctx.item.controllerId,
      location: "base",
      ready: false,
    });
    ctx.log(
      `The Waters' Wage: played 1 exhausted Gold gear token at Base (${token.instanceId}; 187.5)`,
    );
  },
};

// 鈹€鈹€鈹€ 2. Seraphine (rad-sp5-005) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

export const SERAPHINE_ENTITY_ID = "Seraphine, Not Alone::Unit";
export const SERAPHINE_RECRUIT_COUNT = 1;

/**
 * Unit, 5 Energy + 1 Order Power, Might 1 (Order), "Not Alone". Printed:
 *   "When you play me or when I become exhausted, play a 1 [M] Recruit unit
 *    token to your base."
 *   "I have +1 [M] for each other exhausted unit you control."
 *
 * IMPLEMENTED: both token triggers. 383.4.a is the `played` shape; 416.2 /
 * 383.1.b is the ready鈫抏xhausted shape (`BECAME_EXHAUSTED_TRIGGER_WHEN`,
 * produced by became-exhausted.ts). 187.1 / 440.1: one 1 Might Recruit Unit
 * token to the controller's Base through `createTokens("Recruit::base")`.
 *
 */
export const Seraphine: CardDefinition = {
  entityId: SERAPHINE_ENTITY_ID,
  name: "Seraphine, Not Alone",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "rad-sp5-005 (official card face; the brief's rad-005 is Lingering Animus); " +
    "'When you play me or when I become exhausted, play a 1 [M] Recruit unit " +
    "token to your base. I have +1 [M] for each other exhausted unit you " +
    "control.' 鈥?383.4.a (played), 416.2/383.1.b (became exhausted), 187.1 " +
    "(1 [M] Recruit), 440.1 (token to Base), 143.2.c (live Might).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "rad-sp5-005 鈥?'When you play me ... play a 1 [M] Recruit unit token to " +
        "your base.' (383.4.a, 187.1, 440.1)",
      resolve: (ctx: ResolveContext) => {
        // 359.3.f.3: the Play condition was fulfilled; the token does not act on Seraphine.
        const tokens = playTokens(ctx.state, {
          specId: "Recruit::base",
          controllerId: ctx.item.controllerId,
          location: "base",
          count: SERAPHINE_RECRUIT_COUNT,
        });
        ctx.log(
          `Seraphine: played ${tokens.length} 1 [M] Recruit token(s) to Base (187.1 / 440.1)`,
        );
      },
    },
    {
      when: BECAME_EXHAUSTED_TRIGGER_WHEN,
      ruleBasis:
        "rad-sp5-005 鈥?'... or when I become exhausted, play a 1 [M] Recruit " +
        "unit token to your base.' (416.2, 383.1.b, 187.1, 440.1)",
      resolve: (ctx: ResolveContext) => {
        // 359.3.f.3: the Exhaust condition was fulfilled before the response window.
        const tokens = playTokens(ctx.state, {
          specId: "Recruit::base",
          controllerId: ctx.item.controllerId,
          location: "base",
          count: SERAPHINE_RECRUIT_COUNT,
        });
        ctx.log(
          `Seraphine: became exhausted 鈥?played ${tokens.length} 1 [M] Recruit token(s) to Base (416.2 / 440.1)`,
        );
      },
    },
  ],
};

// 鈹€鈹€鈹€ 3. Hexplosive Minefield (rad-142-167) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

export const HEXPLOSIVE_MINFIELD_ENTITY_ID = "Hexplosive Minefield::Spell";

/** "a friendly Bomb token" 鈥?the Bomb Gear token body (`Bomb::Gear`). */
function bombToken(
  state: GameState,
  instanceId: string,
  controllerId: PlayerId,
): CardInstance | undefined {
  const gear = findBoardGear(state, instanceId);
  if (gear === undefined) return undefined;
  if (gear.entityId !== "Bomb::Gear") return undefined;
  if (gear.controllerId !== controllerId) return undefined;
  return gear;
}

/**
 * "any number of friendly Bomb tokens" (355.13: zero is legal).
 *
 * 355.13 places no printed cap on "any number": the ceiling is the number of
 * friendly Bomb tokens actually on the Board. The target enumerator already
 * stops when no valid candidate remains, so an unbounded `countMax` enumerates
 * exactly the legal subsets of the Bombs present — never an artificial 8.
 */
const anyNumberOfFriendlyBombs: TargetSpec = {
  description: "any number of friendly Bomb tokens",
  countMin: 0,
  countMax: Number.MAX_SAFE_INTEGER,
  cardTypes: ["Gear"],
  isValid: (state, instanceId, chosen, controllerId) => {
    if (chosen.includes(instanceId)) return false;
    return bombToken(state, instanceId, controllerId) !== undefined;
  },
};

/**
 * Spell, 2 Energy + 1 Fury/Chaos Power, [Action]. Printed:
 *   "[Action] (Play on your turn or in showdowns.)"
 *   "Kill any number of friendly Bomb tokens. At end of turn, play that many
 *    Bomb tokens to a single battlefield."
 *
 * IMPLEMENTED: the Kill half. 355.13 / `countMin: 0 / unbounded countMax` is
 * the engine's "any number / up to N" target shape; each chosen Bomb is killed
 * through the single Gear death exit `gear.ts::killGear` (148.1.a.4), so the
 * Bomb's [Deathknell] window still opens.
 *
 * "At end of turn, play that many Bomb tokens to a single battlefield." is
 * scheduled through `delayed-token.ts::scheduleDelayedTokenAtEndOfTurn` with
 * the number of Bombs ACTUALLY killed (359.3.e.5 skips stale targets) and NO
 * battlefield: the Ending Step (317.1) suspends on `chooseDelayedTokenBattlefield`
 * (355.10.d) and the controller picks one battlefield. The record carries
 * count / spec / controller, so the Spell having left the Board is irrelevant;
 * zero kills schedule nothing; the record settles exactly once (440.1).
 */
export const HexplosiveMinefield: CardDefinition = {
  entityId: HEXPLOSIVE_MINFIELD_ENTITY_ID,
  name: "Hexplosive Minefield",
  cardType: "Spell",
  timing: ["action"],
  cost: {
    energy: 2,
    powerAmount: 1,
    powerDomain: "Fury",
    powerDomains: ["Fury", "Chaos"],
  },
  targets: [anyNumberOfFriendlyBombs],
  requires: ["action-timing", "targeting", "kill", "token-create"],
  // S12: the former FULL note described implemented behavior, not a gap.
  // Preserve its semantics here: killGear counts Bombs actually killed;
  // scheduleDelayedTokenAtEndOfTurn recreates that count, with battlefield
  // elected in the Ending Step via chooseDelayedTokenBattlefield.
  // CR 317.1 / 355.10.d / 440.1; public kill -> end-turn choice -> once-only recreation:
  // packages/core/tests/census15-public.test.ts ::
  // S12 Hexplosive Minefield recreates the killed Bomb at the chosen end-turn battlefield once
  supportNotes: [],
  ruleBasis:
    "rad-142-167; '[Action] Kill any number of friendly Bomb tokens. At end of " +
    "turn, play that many Bomb tokens to a single battlefield.' 鈥?310.1.a " +
    "([Action]), 355.13 (any number; zero legal), 148.1.a.4/428.2 (Kill to " +
    "Trash through killGear), 187.12 (Bomb [Deathknell] window). The " +
    "delayed end-of-turn spawn (317.1, 355.10.d, 440.1).",
  resolve: (ctx: ResolveContext) => {
    let killed = 0;
    for (const instanceId of ctx.item.targetInstanceIds) {
      const bomb = bombToken(ctx.state, instanceId, ctx.item.controllerId);
      if (bomb === undefined) {
        ctx.log(
          `Hexplosive Minefield: ${instanceId} is no longer a friendly Bomb token 鈥?skipped (359.3.e.5)`,
        );
        continue;
      }
      const outcome = killGear(ctx.state, bomb, "Hexplosive Minefield");
      // "that many" counts Bombs that actually reached Trash: a replaced or
      // suspended kill (369/370) leaves the Bomb in play and counts nothing.
      if (outcome === "none" && findBoardCard(ctx.state, bomb.instanceId) === undefined) killed += 1;
    }
    // 440.1: zero kills schedule nothing (the primitive also returns undefined).
    if (killed > 0) {
      scheduleDelayedTokenAtEndOfTurn(ctx.state, {
        viaPlay: true,
        specId: "Bomb::base",
        controllerId: ctx.item.controllerId,
        count: killed,
        sourceEntityId: HEXPLOSIVE_MINFIELD_ENTITY_ID,
        sourceInstanceId: ctx.item.instanceId,
      });
    }
    ctx.log(
      `Hexplosive Minefield: killed ${killed} friendly Bomb token(s); will play that many at end of turn`,
    );
  },
};

// 鈹€鈹€鈹€ 4. Mechanical Bandit (rad-111-167) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

export const MECHANICAL_BANDIT_ENTITY_ID = "Mechanical Bandit::Gear";

/** One revealed card from the Beginning Phase reveal. */
interface RevealedTop {
  playerId: PlayerId;
  card: CardInstance;
  energy: number;
}

/** Deterministic reveal id per chain item and owner (108.7.d: never random). */
export function mechanicalBanditRevealId(chainItemId: string, playerId: PlayerId): string {
  return `mechanical-bandit:${chainItemId}:${playerId}`;
}

/**
 * Gear, 4 Energy + 1 Fury Power, non-equippable. Printed:
 *   "At the start of your Beginning Phase, each player reveals the top card of
 *    their Main Deck. If you revealed a card with the lowest Energy cost, draw
 *    it. Recycle the rest."
 *
 * 383.2.a: "your Beginning Phase" is part of the condition 鈥?the event names
 * the player whose Beginning Phase started, and it must be the controller.
 * 425.1 / 425.3.a: every revealed top card is published through
 * `look-hand.ts::openDeckReveal` (one deterministic id per owner) and each
 * Reveal is closed with the resolving ability (425.1.a.3).
 * 436.2 / deck-manipulation.ts::topOfDeckIds is the single top-of-deck read
 * (top-first; the array's end is the top). The controller's qualifying card is
 * drawn through `drawCards` (431.1), which consumes exactly that top card; every
 * other revealed card is put on the bottom of its owner's Main Deck through
 * `recycle.ts::recycleOne` (417.1.a "Recycle"). Ties satisfy "a card with the
 * lowest Energy cost" (383.2.a.1) 鈥?the printed text does not require
 * uniqueness.
 *
 * Support gap: a player with an empty Main Deck reveals nothing and simply
 * takes no part in the comparison (432 Burn Out is unaffected).
 */
export const MechanicalBandit: CardDefinition = {
  entityId: MECHANICAL_BANDIT_ENTITY_ID,
  name: "Mechanical Bandit",
  cardType: "Gear",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Chaos" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Chaos" },
    equippable: false,
  },
  targets: [],
  requires: ["gear", "triggered-ability", "draw", "recycle"],
  // S12: these two former notes describe implemented rules, not missing behavior.
  // Empty Main Decks reveal no card; compare the remaining revealed cards.
  // Equal Energy values all satisfy "a card with the lowest Energy cost".
  // CR 383.2.a.1 / 425 / 431 / 417; public tied and empty-deck cases:
  // census15-boundaries-public.test.ts, S12 Mechanical Bandit.
  supportNotes: [],
  ruleBasis:
    "rad-111-167; 'At the start of your Beginning Phase, each player reveals the " +
    "top card of their Main Deck. If you revealed a card with the lowest Energy " +
    "cost, draw it. Recycle the rest.' 鈥?315.2.a (Beginning Phase), 383.2.a " +
    "('your'), 436.2/topOfDeckIds (top card), 425.1/425.3.a (public deck " +
    "Reveal), 431.1 (Draw), 417.1.a (Recycle to the bottom of the Main Deck).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "beginningPhase",
      condition: (_state, source, event) =>
        event?.kind === "beginningPhase" && event.playerId === source.controllerId,
      ruleBasis:
        "rad-111-167 鈥?'At the start of your Beginning Phase, each player reveals " +
        "the top card of their Main Deck.' (315.2.a, 383.2.a)",
      resolve: (ctx: ResolveContext) => {
        const controllerId = ctx.item.controllerId;
        const revealed: RevealedTop[] = [];
        const openRevealIds: string[] = [];
        for (const player of ctx.state.players) {
          const topId = topOfDeckIds(ctx.state, player.id, 1)[0];
          if (topId === undefined) {
            ctx.log(
              `Mechanical Bandit: player ${player.id} has an empty Main Deck 鈥?nothing revealed`,
            );
            continue;
          }
          const card = player.mainDeck.find((c) => c.instanceId === topId);
          if (card === undefined) continue;
          // 425.1 / 425.3.a: make the reveal public — snapshot exactly this one
          // top card. Each player gets its own deterministic, replay-stable id.
          const revealId = mechanicalBanditRevealId(ctx.item.chainItemId, player.id);
          const record = revealFromDeck(ctx.state, {
            revealId,
            // B2 ruling: each player reveals their own Main Deck (ordinal 0 = controller, 1 = opponent).
            revealingPlayerId: player.id,
            ownerId: player.id,
            sourceEntityId: ctx.item.entityId,
            zone: "mainDeck",
            cardInstanceIds: [card.instanceId],
          });
          openRevealIds.push(revealId);
          if (!record.cardInstanceIds.length) continue;
          revealed.push({ playerId: player.id, card, energy: printedEnergyOf(card) });
        }
        try {
          if (revealed.length === 0) {
            ctx.log("Mechanical Bandit: no cards revealed 鈥?nothing to draw or recycle");
            return;
          }
          const lowest = Math.min(...revealed.map((entry) => entry.energy));
          const mine = revealed.find((entry) => entry.playerId === controllerId);
          const drawsIt = mine !== undefined && mine.energy === lowest;
          if (drawsIt) {
            drawCards(ctx.state, controllerId, 1, ctx.rng);
            ctx.log(
              `Mechanical Bandit: revealed the lowest Energy cost (${lowest}) 鈥?drew 1 (431.1)`,
            );
          }
          for (const entry of revealed) {
            if (drawsIt && entry.playerId === controllerId) continue;
            predict(ctx.state, entry.playerId, 1, {
              recycle: [entry.card.instanceId],
            });
            ctx.log(
              `Mechanical Bandit: recycled player ${entry.playerId}'s revealed ${entry.card.entityId} (417.1.a)`,
            );
          }
        } finally {
          // 425.1.a.3 / 424.1.a.3: each Reveal ends with the resolving ability.
          for (const revealId of openRevealIds) closeDeckReveal(ctx.state, revealId);
        }
      },
    },
  ],
};

// 鈹€鈹€鈹€ 5. Black Rose Sanctum (rad-159-167) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

export const BLACK_ROSE_SANCTUM_ENTITY_ID = "Black Rose Sanctum::Battlefield";

/** Battlefields are never played: 0 is the inert placeholder cost. */
export const BLACK_ROSE_SANCTUM_COST = Object.freeze({
  energy: 0,
  powerAmount: 0,
  powerDomain: "Colorless",
});

/**
 * Battlefield (Colorless). Printed:
 *   "For each player, the first time each turn a non-token unit they control
 *    dies here, they play a 1 [M] Recruit unit token to their base."
 *
 * Now implemented by the R85 "First Death per Turn" primitive
 * (`TriggeredAbilityDefinition.firstDeathEachTurnPerPlayer`): the window is
 * keyed by (turn, DYING player, Battlefield index, ability) in the existing
 * per-turn `triggerPerformances` ledger (383.3.e.1 / 317.2), so each player
 * gets one window per turn per Battlefield and no GameState field is added.
 * Tokens never open the window (185.1). The ability acts for the dying
 * player — `ctx.item.controllerId` is that player (383.3.a), which is who
 * "they" is — and the token goes to THEIR base.
 */
export const BlackRoseSanctum: CardDefinition = {
  entityId: BLACK_ROSE_SANCTUM_ENTITY_ID,
  name: "Black Rose Sanctum",
  cardType: "Battlefield",
  cost: BLACK_ROSE_SANCTUM_COST,
  targets: [],
  requires: ["triggered-ability"],
  supportNotes: [],
  triggeredAbilities: [
    {
      when: UNIT_DIED_TRIGGER_WHEN,
      firstDeathEachTurnPerPlayer: true,
      ruleBasis:
        "rad-159-167; 'For each player, the first time each turn a non-token unit " +
        "they control dies here, they play a 1 [M] Recruit unit token to their " +
        "base.' — 383.3.a (the dying player acts), 383.3.e.1 (first time each " +
        "turn), 185.1 (a token death is excluded).",
      targets: [],
      resolve: (ctx: ResolveContext) => {
        const token = playTokens(ctx.state, {
          specId: "Recruit::base",
          controllerId: ctx.item.controllerId,
          location: "base",
          count: 1,
        });
        ctx.log(
          `Black Rose Sanctum: player ${ctx.item.controllerId} lost their first ` +
            `non-token unit here this turn — played ${String(token.length)} Recruit ` +
            `token at their base (rad-159 / 187.1)`,
        );
      },
    },
  ],
  ruleBasis:
    "rad-159-167; 'For each player, the first time each turn a non-token unit " +
    "they control dies here, they play a 1 [M] Recruit unit token to their " +
    "base.' — first-death-per-turn-per-player primitive (383.3.a / 383.3.e.1 / 185.1).",
  resolve: () => {},
};

// 鈹€鈹€鈹€ 6. Riven (rad-043-167) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

export const RIVEN_ENTITY_ID = "Riven, Broken Blade::Unit";
export const RIVEN_MODES = ["buff", "stun", "ready"] as const;

/**
 * P2-4 / 383.1 / 403.2: exhaust-trigger modes use the existing per-mode turn
 * ledger. Only Stun chooses a target; Stun and Ready spend the source's buff.
 */
export const Riven: CardDefinition = {
  entityId: RIVEN_ENTITY_ID, name: "Riven, Broken Blade", cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Calm" }, targets: [],
  requires: ["triggered-ability", "buff", "stun", "ready"], supportNotes: [],
  ruleBasis: "core-20261009: rad-043-167 / 383.1, 403.2, 427.1.b, 416.1, 424.1",
  resolve: () => {},
  triggeredAbilities: [{
    when: "becameExhausted", subject: "self", modes: RIVEN_MODES, modeOncePerTurn: true,
    availableModes: (state, _controller, id) => {
      const unit = boardUnit(state, id);
      return unit && hasBuff(unit) ? RIVEN_MODES : ["buff"];
    },
    targets: [{ description: "an enemy unit", countMin: 1, countMax: 1, onlyForMode: "stun",
      isValid: (state, id, _chosen, controller) => {
        const unit = boardUnit(state, id); return !!unit && unit.controllerId !== controller;
      } }],
    ruleBasis: "core-20261009: rad-043-167 / 383.1, 403.2, 427.1.b, 416.1, 424.1",
    // Modes and spend-buff are outside Factory effects; use the existing primitives.
    resolve: ({ state, item }) => {
      const source = boardUnit(state, item.instanceId);
      if (!source) return;
      if (item.chosenMode === "buff") { buffUnit(state, source.instanceId, appliedByItem(item)); return; }
      const target = item.chosenMode === "stun" ? boardUnit(state, item.targetInstanceIds[0]!) : undefined;
      if (item.chosenMode === "stun" && (!target || target.controllerId === item.controllerId)) return;
      if (!spendBuff(state, source.instanceId)) return;
      if (target) stunUnit(state, target.instanceId, appliedByItem(item));
      else readyUnit(state, source.instanceId, item.controllerId, item);
    },
  }],
};


// 鈹€鈹€鈹€ 7. Angler Wyrm (rad-113-167) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

export const ANGLER_WYRM_ENTITY_ID = "Angler Wyrm::Unit";

/**
 * Unit, 8 Energy, Might 8 (Chaos), [Deflect]. Printed:
 *   "[Deflect] (Opponents must pay [A] to choose me with a spell or ability.)"
 *   "[T]: Choose an opponent. They must move a unit they control to my
 *    battlefield."
 *
 * [Deflect] is a printed keyword carried by the CardLookup list (809.1).
 *
 * R85 opponent-move-choice - the DECISION is now wired, not just the core.
 * 204.3 gives the choice of WHICH unit to move to the OPPONENT ("they must
 * move a unit they control"). The activation resolves through the Chain and
 * PAUSES in `GameState.pendingDiscard` with `kind: "opponentMove"` (reusing the
 * existing pending slot - no new GameState field, per the R85 constraint), on
 * which only the chosen opponent's `chooseOpponentMove` is legal. The pause is
 * opened only when the opponent actually controls a movable Unit; with none,
 * the ability is not offered at all (never a fabricated skip, never the
 * activator choosing for them).
 */
export const AnglerWyrm: CardDefinition = {
  entityId: ANGLER_WYRM_ENTITY_ID,
  name: "Angler Wyrm",
  cardType: "Unit",
  cost: { energy: 8, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["deflect"],
  supportNotes: [],
  ruleBasis:
    "rad-113-167; '[Deflect] [T]: Choose an opponent. They must move a unit they " +
    "control to my battlefield.' - 809.1 (Deflect keyword, printed list), 377.1 " +
    "(activated ability), 204.3 (the CHOOSING opponent decides which unit), " +
    "355.4 (move by effect). The supported game mode is duel; the opponent " +
    "chooses the Unit, and an empty candidate set does nothing (204.3).",
  resolve: () => {},
};

/**
 * The printed [Exhaust] activated ability. Paid with [T] (143.3), resolves on
 * the Chain (377.3) and parks the opponent's decision (204.3).
 */
export const ANGLER_WYRM_ACTIVATION: ActivatedAbilitySpec = {
  costExhaust: true,
  effectText: "[T]: Choose an opponent. They must move a unit they control to my battlefield.",
  extraUseCondition: (state, playerId, source) =>
    offerOpponentMoveForSource(state, playerId, source.instanceId) === null
      ? "Angler Wyrm: the source has no battlefield (355.4)"
      : null,
  resolve: (ctx) => {
    if (ctx.chainItemId === undefined) {
      throw new Error("Angler Wyrm: the opponent choice requires a Chain item (377.3)");
    }
    const item = ctx.state.chain.find((entry) => entry.chainItemId === ctx.chainItemId);
    if (item?.opponentMoveAnswered === true) {
      ctx.log("Angler Wyrm: the chosen opponent's movement was answered (204.3)");
      return;
    }
    const offer = offerOpponentMoveForSource(ctx.state, ctx.playerId, ctx.instanceId);
    if (
      offer !== null &&
      beginOpponentMove(ctx.state, ctx.chainItemId, ctx.playerId, offer.battlefieldIndex, ctx.instanceId)
    ) {
      ctx.log(
        `Angler Wyrm: player ${offer.chooser} must move one of their units to battlefield ${offer.battlefieldIndex} (204.3)`,
      );
      throw new DiscardPauseSignal();
    }
    ctx.log("Angler Wyrm: no opponent unit can be moved; the instruction does nothing (204.3)");
  },
};



// 鈹€鈹€鈹€ 8. Watchful Curator (rad-037-167) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

export const WATCHFUL_CURATOR_ENTITY_ID = "Watchful Curator::Unit";

/**
 * Unit, 3 Energy + 1 Calm Power, Might 4 (Calm). Printed:
 *   "Your gear have [Deflect]. (Opponents must pay [A] to choose each with a
 *    spell or ability.)"
 *
 * CLOSEOUT-FIX-1 / CRIT-2: implemented (was a BLOCKED identity-only stub whose
 * "friendlyGear" scope was already present in carddefs.ts / deflect.ts). The single clause is a
 * static Deflect grant of 1 ("[Deflect]" with no number is Deflect 1, 809.1; the reminder pays [A] = 1)
 * to every Gear the controller controls: Base, Battlefield and Deploy Gear, including Gear that
 * the Curator's controller plays later. The aura is read live by deflect.ts::friendlyGearAuraValue on
 * every call (809.2 sums aura sources), so nothing is cached and leaving the Board expires it at once.
 * Units are not recipients ("your gear"), and the Curator itself is a Unit, so it is never granted.
 */
export const WatchfulCurator: CardDefinition = {
  entityId: WATCHFUL_CURATOR_ENTITY_ID,
  name: "Watchful Curator",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Calm" },
  deflectAura: { amount: 1, scope: "friendlyGear" },
  targets: [],
  requires: [],
  supportNotes: [],
  ruleBasis:
    "core-20261009: 809.1 ([Deflect] with no number = 1), 809.2 (aura sources sum; Deflect granted to friendly Gear); rad-037-167 'Your gear have [Deflect].'",
  resolve: () => {},
};

// 鈹€鈹€鈹€ 9. Rakelstake (rad-165-167) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

export const RAKELSTAKE_ENTITY_ID = "Rakelstake::Battlefield";

/** Battlefields are never played: 0 is the inert placeholder cost. */
export const RAKELSTAKE_COST = Object.freeze({
  energy: 0,
  powerAmount: 0,
  powerDomain: "Colorless",
});

/**
 * Battlefield (Colorless). Printed:
 *   "For each player, the first time they play a unit or gear here each turn,
 *    they [Predict]. (They look at the top card of their Main Deck. They may
 *    recycle it.)"
 *
 */
export const Rakelstake: CardDefinition = {
  entityId: RAKELSTAKE_ENTITY_ID,
  name: "Rakelstake",
  cardType: "Battlefield",
  cost: RAKELSTAKE_COST,
  targets: [],
  requires: ["triggered-ability", "predict"], supportNotes: [],
  ruleBasis: "rad-165-167: For each player, the first time they play a unit or gear here each turn, they [Predict].",
  triggeredAbilities: [{ when: CARD_PLAYED_TRIGGER_WHEN, firstMatchingEventEachTurnPerPlayer: true,
    includesTokenPlays: true, targets: [], ruleBasis: "rad-165-167 / 383.4.a / 437.1",
    resolve: ctx => { resolveTriggeredPredict(ctx, ctx.item.entityId, 1); },
  }],
  resolve: () => {},
};

// 鈹€鈹€鈹€ 10. Hunters' Circle (rad-163-167) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

export const HUNTERS_CIRCLE_ENTITY_ID = "Hunters Circle::Battlefield";
export const HUNTERS_CIRCLE_ENERGY_REDUCTION = 1;

/** Battlefields are never played: 0 is the inert placeholder cost. */
export const HUNTERS_CIRCLE_COST = Object.freeze({
  energy: 0,
  powerAmount: 0,
  powerDomain: "Colorless",
});

/**
 * Battlefield (Colorless). Printed:
 *   "For each player, the first unit or gear they play here on their turn
 *    costs [1] less."
 *
 * IMPLEMENTED by the Battlefield Cost Reduction primitive
 * (`cost-modification.ts`): the Battlefield entityId is registered in
 * `BATTLEFIELD_COST_REDUCTION`, and `battlefieldCostReductionFor` is read by
 * every Unit/Gear cost entry point (enumeration, validation, apply). The
 * once-per-(turn, player, battlefield) window lives in the EXISTING per-turn
 * `triggerPerformances` ledger (no GameState field); 317.2's End-Phase expiry
 * resets it. Energy-only (356.4.c.1), clamped at zero (131.2.a), never applied
 * to a Base play ("play here") and never to Spells.
 */
export const HuntersCircle: CardDefinition = {
  entityId: HUNTERS_CIRCLE_ENTITY_ID,
  name: "Hunters' Circle",
  cardType: "Battlefield",
  cost: HUNTERS_CIRCLE_COST,
  targets: [],
  requires: ["continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "rad-163-167; 'For each player, the first unit or gear they play here on " +
    "their turn costs [1] less.' — 356.4.c.1 (Energy-only reduction), " +
    "131.2.a (cost never below zero), 317.2 (this-turn memory expires in the " +
    "Ending Phase).",
  resolve: () => {},
};

// 鈹€鈹€鈹€ Batch 16 list (consumed by cards-rad.ts) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

export const R85_BATCH16_RAD_DEFINITIONS: readonly CardDefinition[] = [
  TheWatersWage,
  Seraphine,
  HexplosiveMinefield,
  MechanicalBandit,
  BlackRoseSanctum,
  Riven,
  AnglerWyrm,
  WatchfulCurator,
  Rakelstake,
  HuntersCircle,
];
