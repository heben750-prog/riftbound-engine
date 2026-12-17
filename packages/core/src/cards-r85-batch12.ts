/**
 *
 * The definitions are appended to the RAD domain list in `cards-rad.ts`, so
 * they enter the engine only through `registerRadCardDefinitions()` (RAD
 * opt-in). `allCardDefinitions()` and every census/coverage data file are
 * untouched.
 *
 * sidecar), never from a summary. Three brief lines are narrower than the card
 * face; the official text wins and the differences are reported in the batch
 * report:
 *  - Nazuman Ntofo also prints "[Shield 2]" in effect text (the brief lists only
 *    [Equip] and Might 0).
 *  - Protector's Shield also prints "[Tank]" in effect text (the brief lists
 *    only [Quick-Draw] / [Equip] and +1 Might). The Tank half is a recorded
 *    gap: no primitive appends a non-Shield keyword from attached Gear.
 *  - Rousing Display's pinned text carries the dirty tail "disa"; it is ignored
 *    as data noise, the sentence before it is the rule.
 *
 *  1. Nazuman Ntofo        rad-071-167  Gear 1 Order, Might 0, [Equip]:1,
 *     effect "[Shield 2]".
 *  2. Siren of the Shallows rad-097-167 Unit 2/1 Chaos, [Disarm] [Ganking].
 *  3. Protector's Shield   rad-123-167  Gear 2 + 1 Power, Might +1,
 *     [Quick-Draw] [Equip]:1, effect "[Tank]" (gap).
 *  4. Gutter Guardian      rad-103-167  Unit 3/3 Chaos, [Hidden],
 *     [Show Off] a card with [Hidden]; if shown, [Add] rainbow.
 *  5. Rousing Display      rad-127-167  Spell 5 Order, [Show Off] an Energy 7+
 *     card; play two 1-Might Recruit tokens to Base, four if shown.
 *  6. High Note            rad-048-167  Spell 3 Mind, [Reaction]; give a unit
 *     -M this turn equal to your exhausted units.
 *  7. Raving Witness       rad-074-167  Unit 3/3 Body; when I move, reveal the
 *     top card: [Mighty] -> draw, otherwise recycle.
 *  8. Stoic Ferryman       rad-031-167  Unit 4/2 Calm, [Shield 3]; when played
 *     to a battlefield, may move another friendly unit here to Base.
 *  9. Improvised Projectile rad-056-167 Spell 3 + 1 Mind, [Action]; choose a
 *     friendly Gear, deal its Energy cost as damage to a unit at a battlefield.
 * 10. Trifarian Captain    rad-129-167  Unit 2/1 Order; when played, look at
 *     top 4, may take a Unit/Gear with Energy <= 3 and Power <= 1, recycle rest.
 */
import { clearEmpowerStacks } from "./empower-stacks.js";
import type {
  CardDefinition,
  ResolveContext,
  TargetSpec,
  TriggerTargetSpec,
} from "./carddefs.js";
import {
  addPowerEffect,
  clearMarkedDamage,
  dealDamage,
  drawCards,
  findUnit,
  modifyMight,
} from "./effects.js";
import { recallUnitToBase } from "./gear.js";
import { closeDeckReveal } from "./look-hand.js";
import { revealFromDeck } from "./reveal-from-deck.js";
import { MIGHTY_THRESHOLD } from "./mighty.js";
import { didShowOff, showOffChoice } from "./show-off.js";
import { playToken } from "./actions.js";
import {
  openTriggeredLookDeckWindow,
  resolveLookDeckFor,
  type LookDeckSpec,
} from "./cards-look-deck.js";
import { DiscardPauseSignal } from "./discard-signal.js";
import { findBoardInstance } from "./triggers.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { isFaceUpGear, isUnitInstance } from "./unit-type.js";

// ─── Shared helpers ─────────────────────────────────────────

/** A non-hidden Board Unit (Base or Battlefield) — 355.9.a.1 / 811.1.c.1. */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/** Every non-hidden Board Unit controlled by `playerId`, in canonical order. */
function controlledBoardUnits(state: GameState, playerId: PlayerId): CardInstance[] {
  const result: CardInstance[] = [];
  for (const card of state.players[playerId].base) {
    if (
      isUnitInstance(card) &&
      !card.hidden &&
      card.controllerId === playerId
    ) {
      result.push(card);
    }
  }
  for (const battlefield of state.battlefields) {
    for (const card of battlefield.units) {
      if (isUnitInstance(card) && !card.hidden && card.controllerId === playerId) {
        result.push(card);
      }
    }
  }
  return result;
}

// ─── 1. Nazuman Ntofo (rad-071-167) ────────────────────────

export const NAZUMAN_NTOFO_ENTITY_ID = "Nazuman Ntofo::Gear";

/**
 * Gear, 1 Energy, Might 0 (Order). Printed:
 *   "Equip :rb_energy_1: (:rb_energy_1:: Attach this to a unit you control.)"
 * Effect text: "[Shield 2] (+2 [M] while I'm a defender.)"
 *
 * 818.1.c.2 is the active Equip path; 137/150.2 the Might Bonus (0 here).
 * 136.2.c / 435.1.c appends Effect Text to the bearer, so [Shield 2] is
 * registered in `shield.ts::GEAR_SHIELD_VALUES` by the RAD opt-in (814.2).
 * The brief omitted the Shield clause; the pinned card face includes it.
 */
export const NazumanNtofo: CardDefinition = {
  entityId: NAZUMAN_NTOFO_ENTITY_ID,
  name: "Nazuman Ntofo",
  cardType: "Gear",
  cost: { energy: 1, powerAmount: 0, powerDomain: "Order" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 1, powerAmount: 0, powerDomain: "Order" },
  },
  targets: [],
  requires: ["gear", "gear-attach", "equip-attach", "shield"],
  supportNotes: [],
  ruleBasis:
    "rad-071-167; 'Equip 1' + effect '[Shield 2] (+2 [M] while I'm a defender.)' — " +
    "818.1.c.2 (Equip :rb_energy_1:), 137/150.2 (Might Bonus 0), " +
    "136.2.c/435.1.c (Gear Effect Text applies to the bearer), " +
    "814.1.b.2/814.2 (Shield 2, summed with other Shield sources).",
  // Gear is not a Chain item in this engine; Equip is an off-chain action.
  resolve: () => {
    throw new Error(
      "Nazuman Ntofo::Gear has no chain-resolve path (Gear; Equip is off-chain)",
    );
  },
};

// ─── 2. Siren of the Shallows (rad-097-167) ────────────────

export const SIREN_OF_THE_SHALLOWS_ENTITY_ID = "Siren of the Shallows::Unit";

/**
 * Unit, 2 Energy, Might 1 (Chaos). Printed:
 *   "[Disarm] (When I attack, give an enemy unit here -1 [M] this turn.)"
 *   "[Ganking] (I can move from battlefield to battlefield.)"
 *
 * Both are printed keywords read from the CardInstance's denormalized
 * `keywords` (831.1.b / 810.1). Their triggers and Move permission are owned by
 * disarm.ts / ganking.ts; declaring a `triggeredAbilities` entry here would
 * create a duplicate Disarm trigger (831.1.d.1).
 */
export const SirenOfTheShallows: CardDefinition = {
  entityId: SIREN_OF_THE_SHALLOWS_ENTITY_ID,
  name: "Siren of the Shallows",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["disarm", "ganking"],
  supportNotes: [],
  ruleBasis:
    "rad-097-167; '[Disarm] [Ganking]' — 831.1.b (Disarm Attack Trigger), " +
    "831.1.c.3 (omitted X = 1), 831.1.d/831.1.d.1 (one trigger per attack, " +
    "summed value), 810.1/810.1.b/144.4.c (Ganking Battlefield→Battlefield " +
    "Standard Move permission).",
  resolve: () => {},
};

// ─── 3. Protector's Shield (rad-123-167) ───────────────────

export const PROTECTORS_SHIELD_ENTITY_ID = "Protector's Shield::Gear";

/**
 * Gear, 2 Energy + 1 Power (Colorless printing), Might +1. Printed:
 *   "[Quick-Draw] (This has [Reaction]. When you play it, attach it to a unit
 *    you control.)"
 *   "[Equip] :rb_energy_1: (:rb_energy_1:: Attach this to a unit you control.)"
 * Effect text: "[Tank] (I must be assigned combat damage first.)"
 *
 * Implemented: Gear card type, active Equip 1, printed Quick-Draw (819), and
 * the +1 Might Bonus (137/150.2/435.1.d).
 *
 * GAP: the [Tank] half of the Effect Text is NOT applied to the bearer.
 * `effects.ts::hasKeyword` special-cases only attached-Gear SHIELD; there is no
 * primitive that appends an arbitrary keyword (Tank) from attached Gear to the
 * Top-Most card. `tank.ts::hasTank` has no attached-Gear read. Per the batch
 * rule the missing primitive is recorded here instead of inventing a new
 * keyword-aura layer. The brief omitted this clause; the card face has it.
 */
export const ProtectorsShield: CardDefinition = {
  entityId: PROTECTORS_SHIELD_ENTITY_ID,
  name: "Protector's Shield",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 1, powerDomain: "Universal" },
  gear: {
    mightBonus: 1,
    equipCost: { energy: 1, powerAmount: 0, powerDomain: "Universal" },
  },
  targets: [],
  requires: ["gear", "gear-attach", "equip-attach", "quick-draw"],
  supportNotes: ["attached-gear-tank-not-implemented"],
  ruleBasis:
    "rad-123-167; '[Quick-Draw] [Equip] 1' + effect '[Tank]' — 819.1.b/c/d " +
    "(Quick-Draw: [Reaction] in hand + attach on play), 818.1.c.2 (Equip 1), " +
    "137/150.2/435.1.d (Might Bonus +1), 815.1 (Tank). 未实现: [Tank] printed " +
    "in Gear Effect Text is not appended to the bearer — only Shield has an " +
    "attached-Gear read (shield.ts); no arbitrary attached-Gear keyword " +
    "primitive exists, so Tank is declared in supportNotes rather than " +
    "approximated.",
  resolve: () => {
    throw new Error(
      "Protector's Shield::Gear has no chain-resolve path (Gear; Equip is off-chain)",
    );
  },
};

// ─── 4. Gutter Guardian (rad-103-167) ──────────────────────

export const GUTTER_GUARDIAN_ENTITY_ID = "Gutter Guardian::Unit";
export const GUTTER_GUARDIAN_SHOW_OFF_CHOICE_ID = "gutter-guardian-show-off";

/**
 * Unit, 3 Energy, Might 3 (Chaos). Printed:
 *   "[Hidden]"
 *   "[Show Off] a card with [Hidden]. (As you play me, you may reveal such a
 *    card from hand or pick another friendly one on the board.)"
 *   "When you play me, if you showed off, [Add] :rb_rune_rainbow:."
 *
 * [Hidden] is a CardLookup keyword owned by hidden.ts (811). The Show Off
 * clause is a 355.1 play-time choice (832.1.c.2) declared through
 * `showOffChoice` with `targetKind: "card"`, `requiresKeyword: "Hidden"`.
 * The FAQ 2026-10-26 rule is already enforced by `showOffCandidates`: a facedown
 * board card is never showable.
 *
 * 354 vs the pause: the rules move the card to the Chain (354) BEFORE the 355
 * choice, so the played card can never be its own Show Off object. This engine
 * pauses on the show-off question while the card is still physically in hand
 * (actions.ts::openPlayShowOff), so every candidate/answer path passes
 * `excludeInstanceIds: [the played card]` (832.1.c). The candidate list and
 * validation therefore match the rules; the underlying pause-before-move
 * ordering remains and is recorded in supportNotes.
 *
 * The linked instruction is a 383.4.a.2 Play Effect. It Adds a resource, so
 * 430.2 makes it finalize and resolve immediately (no Chain item). "If you
 * showed off" reads the LOCKED records (832.1.c.1); the play-time records are
 * carried from the `played` event onto this triggered item by
 * triggers.ts::finalizeTrigger (`showOff` propagation), never re-read from the
 * board.
 */
export const GutterGuardian: CardDefinition = {
  entityId: GUTTER_GUARDIAN_ENTITY_ID,
  name: "Gutter Guardian",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: [
    "hidden",
    "show-off",
    "triggered-ability",
    "add-resource",
  ],
  supportNotes: [], // P2-5: public hand/Board/decline witnesses prove the current Show Off path.
  playTimeChoices: [
    showOffChoice(GUTTER_GUARDIAN_SHOW_OFF_CHOICE_ID, {
      targetKind: "card",
      requiresKeyword: "Hidden",
      count: 1,
    }),
  ],
  ruleBasis:
    "rad-103-167; '[Hidden] [Show Off] a card with [Hidden]. When you play me, " +
    "if you showed off, [Add] :rb_rune_rainbow:.' — 811 (Hidden), " +
    "355.1/832.1.c.2 (play-time Show Off), 832.1.b.1/832.1.c (hand + board, " +
    "facedown excluded by FAQ 2026-10-26), 832.1.c.1 (read the locked records), " +
    "383.4.a.2 (Play Effect), 430.2/430.2.a (an Add ability finalizes and " +
    "resolves immediately; no Chain item, Priority/Focus never pass), " +
    "166/163.2.b ([A] = one Power of any Domain). 已修正: 354 要求打出牌先进 " +
    "Chain，本引擎在暂停 Show Off 时牌仍在手牌，故每次候选枚举/答案校验都用 " +
    "`excludeInstanceIds` 排除正在打出的这张牌，自己不再能展示自己。残留: 暂停 " +
    "发生在 354 移入 Chain 之前（真实顺序仍是先暂停后移动），故保留 PARTIAL。",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      addsResources: true,
      ruleBasis:
        "rad-103-167 — 'When you play me, if you showed off, [Add] " +
        ":rb_rune_rainbow:.' (383.4.a.2, 832.1.c.1, 430.2, 166/163.2.b)",
      resolve: (ctx: ResolveContext) => {
        if (!didShowOff(ctx.item)) {
          ctx.log(
            "Gutter Guardian: no card with [Hidden] was shown — Add skipped (832.1.c.1)",
          );
          return;
        }
        addPowerEffect(ctx.state, ctx.item.controllerId, "Universal", 1);
        ctx.log(
          `Gutter Guardian: showed off — controller ${ctx.item.controllerId} adds 1 rainbow rune (Universal Power; 430.2)`,
        );
      },
    },
  ],
};

// ─── 5. Rousing Display (rad-127-167) ──────────────────────

export const ROUSING_DISPLAY_ENTITY_ID = "Rousing Display::Spell";
export const ROUSING_DISPLAY_SHOW_OFF_CHOICE_ID = "rousing-display-show-off";

/** Printed "a card with Energy cost [7] or more" — 206.1 printed Energy. */
const ROUSING_DISPLAY_MIN_ENERGY = 7;

/**
 * Spell, 5 Energy (Order). Printed:
 *   "[Show Off] a card with Energy cost :rb_energy_7: or more."
 *   "Play two 1 [M] Recruit unit tokens to your base. If you showed off, play
 *    four to your base instead."
 * The pinned text ends "...instead.disa"; the tail is dirty data, ignored.
 *
 * 355.1/832.1.c.2: the Show Off clause is a play-time choice with
 * `targetKind: "card"`, `minEnergy: 7`. 832.1.c.1: the linked instruction reads
 * the LOCKED records. 440.1/440.2: Recruit tokens are created directly into the
 * controller's Base; 187.1 fixes the 1-Might Recruit body and 184.1 its
 * exhausted entry.
 */
export const RousingDisplay: CardDefinition = {
  entityId: ROUSING_DISPLAY_ENTITY_ID,
  name: "Rousing Display",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 5, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["show-off", "token-create"],
  supportNotes: [],
  playTimeChoices: [
    showOffChoice(ROUSING_DISPLAY_SHOW_OFF_CHOICE_ID, {
      targetKind: "card",
      minEnergy: ROUSING_DISPLAY_MIN_ENERGY,
      count: 1,
    }),
  ],
  ruleBasis:
    "rad-127-167; '[Show Off] a card with Energy cost [7] or more. Play two 1 " +
    "[M] Recruit unit tokens to your base. If you showed off, play four to your " +
    "base instead.' — 355.1/832.1.c.2 (play-time Show Off), 832.1.b.1/206.1 " +
    "(printed Energy >= 7), 832.1.c.1 (locked records), 440.1/440.2 (created " +
    "directly into Base), 187.1 (1-Might Recruit), 184.1 (exhausted entry). " +
    "The pinned text's trailing 'disa' is dirty data and is ignored.",
  resolve: (ctx: ResolveContext) => {
    const count = didShowOff(ctx.item) ? 4 : 2;
    for (let i = 0; i < count; i += 1) {
      const token = playToken(ctx.state, {
        specId: "Recruit::base",
        controllerId: ctx.item.controllerId,
        location: "base",
      });
      ctx.log(
        `Rousing Display: created ${token.entityId} ${token.instanceId} in p${ctx.item.controllerId} Base (440.2)`,
      );
    }
    ctx.log(
      `Rousing Display: played ${count} Recruit token(s) — showed off: ${didShowOff(ctx.item)} (832.1.c.1)`,
    );
  },
};

// ─── 6. High Note (rad-048-167) ────────────────────────────

export const HIGH_NOTE_ENTITY_ID = "High Note::Spell";

/** "a unit" — either player's non-hidden Board Unit (355.9). */
const anyBoardUnit: TargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

/**
 * Spell, 3 Energy (Mind). Printed:
 *   "[Reaction]"
 *   "Give a unit –:rb_might: this turn equal to the number of exhausted units
 *    you control."
 *
 * 813.1.b: Reaction timing (`timing: ["reaction"]`, legal even while a Chain
 * item is pending). 359.3.d: the count is evaluated when the instruction
 * resolves. 143.2.c / 317.2.c: a negative Might modifier until end of turn via
 * the single `modifyMight` entry point. "You" is the spell controller
 * (383.3.a), so the count is that player's exhausted, non-hidden Board Units.
 */
export const HighNote: CardDefinition = {
  entityId: HIGH_NOTE_ENTITY_ID,
  name: "High Note",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 3, powerAmount: 0, powerDomain: "Mind" },
  targets: [anyBoardUnit],
  requires: [
    "targeting",
    "reaction",
    "negative-modifier",
    "temporary-modifier",
    "turn-expiration",
  ],
  supportNotes: [],
  ruleBasis:
    "rad-048-167; '[Reaction] Give a unit –[M] this turn equal to the number of " +
    "exhausted units you control.' — 813.1.b (Reaction), 355.9 (a unit), " +
    "359.3.d (count evaluated at resolution), 143.2.c/317.2.c (negative Might, " +
    "this turn), 383.3.a ('you' = the spell controller).",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
    if (targetId === undefined || target === undefined) {
      ctx.log("High Note: target mistargeted — Might instruction ignored (359.3.e.5)");
      return;
    }
    const exhausted = controlledBoardUnits(ctx.state, ctx.item.controllerId).filter(
      (unit) => unit.exhausted,
    ).length;
    modifyMight(
      ctx.state,
      targetId,
      -exhausted,
      "untilEndOfTurn",
      HIGH_NOTE_ENTITY_ID,
      ctx.item.instanceId,
    );
    ctx.log(
      `High Note: ${targetId} gets -${exhausted} [M] this turn (${exhausted} exhausted unit(s); 359.3.d)`,
    );
  },
};

// ─── 7. Raving Witness (rad-074-167) ───────────────────────

export const RAVING_WITNESS_ENTITY_ID = "Raving Witness::Unit";

/** Deterministic reveal id (replay-stable; 108.7.d: never a fresh random id). */
export function ravingWitnessRevealId(chainItemId: string): string {
  return `raving-witness:${chainItemId}`;
}

/**
 * Unit, 3 Energy, Might 3 (Body). Printed:
 *   "When I move, reveal the top card of your Main Deck. If it's [Mighty],
 *    draw it. Otherwise, recycle it. (A unit is Mighty while it has 5+ [M].)"
 *
 * 383.1/383.4: "When I move" is the `moved` event (a Recall is not a Move,
 * 458.1). 425.1/425.3.a: one-card Reveal + snapshot; 425.1.a.3 closes it with
 * the resolving ability. The revealed object is a deck card, not a Board Unit,
 * so `isMighty` (which requires a Board Unit) cannot be used; the printed Might
 * characteristic is the only information the card has. A Unit with printed
 * Might 5+ is Mighty (707/143.2.c), a non-Unit or < 5 is not.
 *
 * Draw path: the revealed card IS the top card, so the ordinary Burn Out-aware
 * `drawCards` takes that same card (431). Otherwise the card is removed from its
 * Main Deck and put on the bottom (417.1.a/417.1.c); a card already in a Main
 * Deck cannot go through `placeCardOnDeck` (it throws), so the splice is the
 * same explicit path Ravenbloom Conservatory uses.
 */
export const RavingWitness: CardDefinition = {
  entityId: RAVING_WITNESS_ENTITY_ID,
  name: "Raving Witness",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "move", "reveal", "draw", "recycle", "mighty"],
  supportNotes: [],
  ruleBasis:
    "rad-074-167; 'When I move, reveal the top card of your Main Deck. If it's " +
    "[Mighty], draw it. Otherwise, recycle it.' — 383.1/383.4 (moved; a Recall " +
    "458.1 is not a Move), 425.1/425.3.a (Reveal + snapshot), " +
    "425.1.a.3/424.1.a.3 (Reveal ends with the ability), 707/143.2.c (Mighty = " +
    "5+ Might; a deck card has only its printed Might), 431 (draw; Burn Out), " +
    "417.1/417.1.a/417.1.c (Recycle to the owner's Main Deck bottom), 417.4 " +
    "(empty deck).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "moved",
      ruleBasis:
        "rad-074-167 — 'When I move, reveal the top card of your Main Deck. If " +
        "it's [Mighty], draw it. Otherwise, recycle it.' (383.1, 425.3.a, " +
        "417.1.a, 431)",
      resolve: (ctx: ResolveContext) => {
        const playerId = ctx.item.controllerId;
        const deck = ctx.state.players[playerId].mainDeck;
        const top = deck[deck.length - 1];
        if (top === undefined) {
          ctx.log(
            `Raving Witness: player ${playerId}'s Main Deck is empty — nothing revealed (417.4)`,
          );
          return;
        }

        const revealId = ravingWitnessRevealId(ctx.item.chainItemId);
        const record = revealFromDeck(ctx.state, {
          revealId,
          revealingPlayerId: playerId,
          ownerId: playerId,
          sourceEntityId: ctx.item.entityId,
          zone: "mainDeck",
          cardInstanceIds: [top.instanceId],
        });
        try {
          if (!record.cardInstanceIds.length) return;
          const mighty =
            top.cardType === "Unit" &&
            (top.might ?? 0) >= MIGHTY_THRESHOLD;
          if (mighty) {
            drawCards(ctx.state, playerId, 1, ctx.rng);
            ctx.log(
              `Raving Witness: revealed [Mighty] ${top.instanceId} (Might ${String(top.might)}) — drawn by player ${playerId} (431)`,
            );
            return;
          }
          deck.splice(deck.length - 1, 1);
          top.zone = "mainDeck";
          top.battlefieldIndex = undefined;
          top.attachedToInstanceId = undefined;
          clearMarkedDamage(top);
          top.modifiers = [];
          top.buffs = 0;
          top.exhausted = false;
          top.stunned = false;
          clearEmpowerStacks(top);
          top.hidden = false;
          top.controllerId = top.ownerId;
          deck.unshift(top); // bottom = front of the array
          ctx.log(
            `Raving Witness: revealed non-Mighty ${top.instanceId} (${top.cardType}) — recycled to player ${playerId}'s deck bottom (417.1.a)`,
          );
        } finally {
          closeDeckReveal(ctx.state, revealId);
        }
      },
    },
  ],
};

// ─── 8. Stoic Ferryman (rad-031-167) ───────────────────────

export const STOIC_FERRYMAN_ENTITY_ID = "Stoic Ferryman::Unit";

/**
 * "another unit you control here" — a non-hidden Unit at the source's
 * Battlefield, excluding the source itself (355.9.b, 355.10.a "here").
 */
const anotherFriendlyUnitHere: TriggerTargetSpec = {
  targetKind: "object",
  description: "another unit you control here",
  countMin: 1,
  countMax: 1,
  sourceZones: ["battlefield"],
  scopeToSourceBattlefield: true,
  excludeSource: true,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return (
      unit !== undefined &&
      unit.zone === "battlefield" &&
      unit.controllerId === controllerId
    );
  },
};

/**
 * Unit, 4 Energy, Might 2 (Calm). Printed:
 *   "[Shield 3] (+3 [M] while I'm a defender.)"
 *   "When you play me to a battlefield, you may move another unit you control
 *    here to your base."
 *
 * 814.1.b.2: [Shield 3] is the printed Shield Value, registered in
 * `unitShieldValues` by the RAD opt-in. 383.4.a.2: the Play Effect triggers on
 * `played` and is gated to `event.zone === "battlefield"` (a Base play never
 * triggers it). 383.3.a/403.1: "you may" is `optional`; the chosen Unit is a
 * target (403.2). 458.1: the return to Base is the shared `recallUnitToBase`
 * primitive (not a Move), so no "When I move" trigger fires.
 */
export const StoicFerryman: CardDefinition = {
  entityId: STOIC_FERRYMAN_ENTITY_ID,
  name: "Stoic Ferryman",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["shield", "triggered-ability", "targeting", "move"],
  supportNotes: [],
  ruleBasis:
    "rad-031-167; '[Shield 3] When you play me to a battlefield, you may move " +
    "another unit you control here to your base.' — 814.1.b.2 (Shield 3), " +
    "383.4.a.2 (Play Effect), 383.4.a.2 + event.zone (only a battlefield play), " +
    "383.3.a/403.1 (optional), 403.2/355.9/355.10.a (target at the source's " +
    "Battlefield), 458.1 (return to Base is a Recall, not a Move).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      optional: true,
      condition: (_state, _source, event) =>
        event?.kind === "played" && event.zone === "battlefield",
      targets: [anotherFriendlyUnitHere],
      ruleBasis:
        "rad-031-167 — 'When you play me to a battlefield, you may move another " +
        "unit you control here to your base.' (383.4.a.2, 383.3.a, 403.2, " +
        "355.10.a, 458.1)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const unit = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
        if (unit === undefined) {
          ctx.log("Stoic Ferryman: target mistargeted — move ignored (359.3.e.5)");
          return;
        }
        recallUnitToBase(ctx.state, unit);
        ctx.log(`Stoic Ferryman: ${unit.instanceId} moved to Base (458.1)`);
      },
    },
  ],
};

// ─── 9. Improvised Projectile (rad-056-167) ────────────────

export const IMPROVISED_PROJECTILE_ENTITY_ID = "Improvised Projectile::Spell";

/** "a friendly gear" — the spell controller's Gear on the Board (355.9). */
const friendlyBoardGear: TargetSpec = {
  description: "a friendly gear",
  countMin: 1,
  countMax: 1,
  cardTypes: ["Gear"],
  isValid: (state, instanceId, _chosen, controllerId) => {
    const gear = findBoardInstance(state, instanceId);
    return (
      isFaceUpGear(gear) &&
      gear.controllerId === controllerId
    );
  },
};

/** "a unit at a battlefield" — a non-hidden Battlefield Unit (355.9.a.1). */
const unitAtBattlefield: TargetSpec = {
  description: "a unit at a battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.zone === "battlefield";
  },
};

/**
 * Spell, 3 Energy + 1 Power (Mind). Printed:
 *   "[Action] (Play on your turn or in showdowns.)"
 *   "Choose a friendly gear. Deal damage equal to its Energy cost to a unit at
 *    a battlefield."
 *
 * 159.2.a/308.1.a: Action timing. 355.9: the friendly Gear is a target;
 * 206.1: "its Energy cost" is the PRINTED Energy cost (`CardInstance.energy`),
 * never the amount paid. 418.6.a/418.6.b: damage is attributed to the spell and
 * its controller. 359.3.e.5: either target gone at resolution is a logged
 * no-op, never a substitute.
 */
export const ImprovisedProjectile: CardDefinition = {
  entityId: IMPROVISED_PROJECTILE_ENTITY_ID,
  name: "Improvised Projectile",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 3, powerAmount: 1, powerDomain: "Mind" },
  targets: [friendlyBoardGear, unitAtBattlefield],
  requires: ["targeting", "damage", "deal-action", "action-timing"],
  supportNotes: [],
  ruleBasis:
    "rad-056-167; '[Action] Choose a friendly gear. Deal damage equal to its " +
    "Energy cost to a unit at a battlefield.' — 159.2.a/308.1.a (Action), " +
    "355.9/355.9.a.1 (two target groups: friendly Gear, Battlefield Unit), " +
    "206.1 (printed Energy cost), 418.6.a/418.6.b (damage source and " +
    "responsible player), 359.3.e.5 (mistarget at resolution).",
  resolve: (ctx: ResolveContext) => {
    const gearId = ctx.item.targetInstanceIds[0];
    const unitId = ctx.item.targetInstanceIds[1];
    const gear = gearId === undefined ? undefined : findBoardInstance(ctx.state, gearId);
    const unit = unitId === undefined ? undefined : boardUnit(ctx.state, unitId);
    if (
      !isFaceUpGear(gear) ||
      unit === undefined ||
      unit.zone !== "battlefield"
    ) {
      ctx.log(
        "Improvised Projectile: gear or unit target mistargeted — damage ignored (359.3.e.5)",
      );
      return;
    }
    const amount = gear.energy ?? 0;
    if (amount <= 0) {
      ctx.log(
        `Improvised Projectile: gear ${gear.instanceId} has no printed Energy cost — no damage (206.1)`,
      );
      return;
    }
    dealDamage(ctx.state, {
      sourceObjectId: ctx.item.instanceId,
      sourceType: "spell",
      responsiblePlayerId: ctx.item.controllerId,
      targetUnitId: unit.instanceId,
      baseAmount: amount,
      damageProperties: {},
      originatingEffectId: ctx.item.entityId,
    });
    ctx.log(
      `Improvised Projectile: dealt ${amount} to ${unit.instanceId} (Gear ${gear.instanceId} Energy; 206.1)`,
    );
  },
};

// ─── 10. Trifarian Captain (rad-129-167) ───────────────────

export const TRIFARIAN_CAPTAIN_ENTITY_ID = "Trifarian Captain::Unit";

/** Printed "Energy cost no more than [3] and Power cost no more than [A]". */
export const TRIFARIAN_CAPTAIN_MAX_ENERGY = 3;
export const TRIFARIAN_CAPTAIN_MAX_POWER = 1;

/**
 * "a unit or gear with Energy cost no more than [3] and with Power cost no more
 * than [A]" — printed characteristics only (206.1). A missing Power cost is 0.
 */
export const TRIFARIAN_CAPTAIN_SPEC: LookDeckSpec = Object.freeze({
  count: 4,
  takeMax: 1,
  revealTaken: true,
  randomRecycleOrder: "from-look-order",
  eligible: (card: CardInstance) =>
    (card.cardType === "Unit" || card.cardType === "Gear") &&
    (card.energy ?? Number.POSITIVE_INFINITY) <= TRIFARIAN_CAPTAIN_MAX_ENERGY &&
    (card.power ?? 0) <= TRIFARIAN_CAPTAIN_MAX_POWER,
  restTo: "recycle",
  ruleBasis:
    "rad-129-167; look at the top 4, take at most one Unit or Gear with " +
    "printed Energy <= 3 and Power <= 1 into hand, Recycle the rest " +
    "(417.1/417.1.a/416.1.c); 206.1 (printed cost); 124.1 (new Non-Board " +
    "object).",
});

/**
 * Unit, 2 Energy, Might 1 (Order). Printed:
 *   "When you play me, look at the top 4 cards of your Main Deck. You may reveal
 *    from among them a unit or gear with Energy cost no more than [3] and with
 *    Power cost no more than [A] and draw it. Recycle the rest."
 *
 * 383.4.a.2: a Play Effect. 436.1.a analog: the look-deck pause; the take is
 * optional ("you may"), so an unanswered look resolves the printed default
 * (take none, recycle every looked card) — the same contract as Fate Weaver.
 */
export const TrifarianCaptain: CardDefinition = {
  entityId: TRIFARIAN_CAPTAIN_ENTITY_ID,
  name: "Trifarian Captain",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "look-deck", "recycle"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: rad-129-167; When you play me, look at the top 4 cards of " +
    "your Main Deck. You may reveal from among them a unit or gear with Energy " +
    "cost no more than [3] and with Power cost no more than [A] and draw it. " +
    "Recycle the rest. 383.4.a/383.4.a.2 (Play Effect), 436.1.a analog " +
    "(look at N), 206.1 (printed Energy/Power), 417.1/417.1.a (Recycle the " +
    "rest), 124.1 (new Non-Board object). PRIM-LOOK-DECK-CHOICE: trigger-time " +
    "look opens a real player-choice window via openTriggeredLookDeckWindow " +
    "(REUSE_S1M - same triggeredPredictWindow pause as The Empyrean); player " +
    "answers with choosePredict.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "core-20261009: rad-129-167 - 383.4.a/383.4.a.2 (Play Effect moment); " +
        "PRIM-LOOK-DECK-CHOICE: openTriggeredLookDeckWindow opens the pending " +
        "look (choosePredict answers it, triggeredPredictWindow resumes); " +
        "resolveLookDeckFor decodes the answer; 206.1 (eligibility), 417.1.a " +
        "(Recycle the rest), 124.1.",
      resolve: (ctx: ResolveContext) => {
        // PRIM-LOOK-DECK-CHOICE (REUSE_S1M): mirror The Empyrean's B-1 pattern.
        // On first entry, open the look window and pause (the Chain stays closed
        // until the owner answers choosePredict). On re-entry with the window
        // open but unanswered, re-throw to keep the pause. On re-entry with
        // "answered", fall through to resolveLookDeckFor which consumes the
        // stored choice. On empty deck, openTriggeredLookDeckWindow returns
        // false and we fall straight through (no window, no pause).
        if (ctx.item.triggeredPredictWindow !== "answered") {
          if (ctx.item.triggeredPredictWindow === "open") {
            // Re-entered while still unanswered - keep the pause.
            throw new DiscardPauseSignal();
          }
          if (openTriggeredLookDeckWindow(ctx.state, ctx.item, TRIFARIAN_CAPTAIN_SPEC)) {
            ctx.item.triggeredPredictWindow = "open";
            ctx.log("Trifarian Captain: look at the top 4 - choose which eligible Unit/Gear to draw (383.4.a.2)");
            throw new DiscardPauseSignal();
          }
          // Deck empty: no window, resolve with the empty-look default (nothing taken).
        }
        resolveLookDeckFor(ctx, TRIFARIAN_CAPTAIN_SPEC, "Trifarian Captain", "draw");
      },
    },
  ],
};

// ─── Batch 12 list (consumed by cards-rad.ts) ──────────────

export const R85_BATCH12_RAD_DEFINITIONS: readonly CardDefinition[] = [
  NazumanNtofo,
  SirenOfTheShallows,
  ProtectorsShield,
  GutterGuardian,
  RousingDisplay,
  HighNote,
  RavingWitness,
  StoicFerryman,
  ImprovisedProjectile,
  TrifarianCaptain,
];
