/**
 *
 * PURE module: importing it registers nothing. `cards-real.ts` calls
 * `registerR85Batch32All()` next to the batch 17–31 calls.
 *
 * (`text.richText.body` + `cardImage.accessibilityText`), cross-checked against
 *   Nilah Joyful Ascetic      unl-115-219  Unit 3 Body / 4, [Accelerate] [Ganking]; when I move gain 1 XP
 *   Jhin Murderous Artist     unl-022-219  Unit 4 Fury / 4, [Deflect] [Ganking]; when I move Add 1 + rainbow
 *   Corina Veraza             sfd-179-221  Unit 7 Order / 6, [Accelerate]; move to battlefield → 3 Recruit here
 *   Tasty Faefolk             ogn-075-298  Unit 7 Calm / 6, [Accelerate]; [Deathknell] channel 2 exhausted + draw 1
 *   Ekko Recurrent            ogn-110-298  Unit 5 Mind / 5, [Accelerate]; [Deathknell] recycle me + ready your runes
 *   Thousand-Tailed Watcher   ogn-116-298  Unit 7 Mind / 7, [Accelerate]; play → enemy units -3 Might this turn (min 1)
 *   World Atlas               sfd-086-221  Gear 3 Mind, [Equip] Mind; when I hold → two Gold tokens exhausted
 *   Find Your Center          ogn-047-298  Spell 3 Calm, [Action]; near-victory discount; draw 1 + channel 1 exhausted
 *   Shuriken Flip             ven-140-166  Spell 1 + 1 fury/calm; deal 2 then move a friendly unit; [Flow] 3 + rainbow
 *   Decree of Discord         ven-107-166  Spell 1 + 1 Chaos; bounce any number of enemy Order units, total Might ≤ 5
 *
 * Engine seams (all additive, documented at the call sites):
 *  - `victory.ts::isScoreNearVictory / opponentScoreNearVictory` is the ONE
 *    helper for Find Your Center's "within 3 points of the Victory Score"
 *    condition, exposed through `costReductionIf.kind =
 *    "opponent-score-near-victory"` and the shared `costReductionFor` reader.
 *  - `tokens.ts::createToken(s)` + the existing "Recruit::base" spec cover
 *    Corina's three tokens; `createGearToken` covers World Atlas' Gold tokens.
 *
 * Status: 10 FULL. Shuriken Flip is FULL on both entry paths: the hand path
 * (damage → move with a chosen Destination) and the [Flow] alternate entry
 * (flow.ts: variable-count final target group 355.8, Move Destination carried
 * on FlowPlayAction / ChainItem 355.4, 829.1.b.1 delayed banish).
 *
 * The only other deliberate semantic limit is Thousand-Tailed Watcher's "to a
 * minimum of 1": the shared Might primitive has no per-effect floor, so the
 * definition pushes a per-unit delta that leaves the unit at exactly 1 Might
 * (documented at the resolver). Deathknell and the "any number / total Might"
 * targeting shape are supported by existing primitives, not helper-only
 * approximations.
 */
import type {
  CardDefinition,
  ResolveContext,
  TargetSpec,
} from "./carddefs.js";
import type { CardInstance, GameState } from "./types.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { isAccelerateCard, registerAccelerateCost } from "./accelerate.js";
import {
  addEnergyEffect,
  addPowerEffect,
  addXpEffect,
  dealDamage,
  drawCards,
  effectiveMight,
  findUnit,
  modifyMight,
  moveCardToZone,
  moveUnitByEffect,
} from "./effects.js";
import { channelRunes, readyAllRunes } from "./resources.js";
import { playGearToken, playTokens } from "./actions.js";
import { deathknellAbility } from "./cards-deathknell.js";
import { hereLocation, RECRUIT_SPEC } from "./cards-token.js";
import { recycleOne } from "./recycle.js";
import { hasFlowCost, registerFlowCost } from "./flow.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared helpers ─────────────────────────────────────────

/** A non-hidden Unit on the Board (Base or Battlefield) — 355.9.a.1. */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/** "a friendly unit" — either zone, controller-owned, non-hidden. */
const friendlyBoardUnit: TargetSpec = {
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  sourceZones: ["board"],
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

/** "up to one enemy unit at a battlefield" (355.13: zero is legal). */
const upToEnemyUnitAtBattlefield: TargetSpec = {
  description: "up to one enemy unit at a battlefield",
  countMin: 0,
  countMax: 1,
  sourceZones: ["board"],
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return (
      unit !== undefined &&
      unit.zone === "battlefield" &&
      unit.controllerId !== controllerId
    );
  },
};

// ─── 1. Nilah Joyful Ascetic (unl-115-219) ─────────────────

export const NILAH_JOYFUL_ASCETIC_ENTITY_ID = "Nilah Joyful Ascetic::Unit";

/**
 * Nilah - Joyful Ascetic — Unit (Champion), 3 Energy + 1 Body, Might 4.
 *   "[Accelerate] [Ganking] When I move, gain 1 XP."
 *
 * 355.1.a/356.1 (Accelerate registered below), 810/144.4.c (printed Ganking),
 * 383.1/383.4 (the `moved` condition), 824 (`addXpEffect` is the one XP
 * primitive). A Recall (458.1) is not a Move and never fires the trigger.
 */
export const NilahJoyfulAscetic: CardDefinition = {
  entityId: NILAH_JOYFUL_ASCETIC_ENTITY_ID,
  name: "Nilah - Joyful Ascetic",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  requires: ["accelerate", "ganking", "triggered-ability", "xp"],
  supportNotes: [],
  ruleBasis:
    "unl-115-219; '[Accelerate] [Ganking] When I move, gain 1 XP.' — 355.1.a/" +
    "356.1 (Accelerate), 810/144.4.c (Ganking), 383.1/383.4 (moved), 824 " +
    "(gain XP).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "moved",
      ruleBasis: "unl-115-219 — 'When I move, gain 1 XP.' (383.1, 824)",
      resolve: (ctx: ResolveContext) => {
        addXpEffect(ctx.state, ctx.item.controllerId, 1);
        ctx.log(
          `Nilah Joyful Ascetic: moved — controller ${ctx.item.controllerId} gains 1 XP (383.1/824)`,
        );
      },
    },
  ],
};

// ─── 2. Jhin Murderous Artist (unl-022-219) ────────────────

export const JHIN_MURDEROUS_ARTIST_ENTITY_ID = "Jhin Murderous Artist::Unit";

/**
 * Jhin - Murderous Artist — Unit (Champion), 4 Energy + 1 Fury, Might 4.
 *   "[Deflect] [Ganking] When I move, [Add] [1][rainbow].
 *    (Abilities that add resources can't be reacted to.)"
 *
 * 809.1 (printed Deflect), 810/144.4.c (printed Ganking), 383.1/383.4
 * (`moved`), 430.1/430.2 (Add resolves immediately; `addsResources` keeps the
 * printed no-reaction rule). [rainbow] = the engine's "Universal" Power
 * bucket (163.2.b).
 *
 * NOTE: this card prints NO [Accelerate] and must stay out of
 * `BATCH32_ACCELERATE_COSTS` — the only printed keywords are Deflect/Ganking.
 */
export const JhinMurderousArtist: CardDefinition = {
  entityId: JHIN_MURDEROUS_ARTIST_ENTITY_ID,
  name: "Jhin - Murderous Artist",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requires: ["deflect", "ganking", "triggered-ability", "add-resource"],
  supportNotes: [],
  ruleBasis:
    "unl-022-219; '[Deflect] [Ganking] When I move, [Add] [1][rainbow].' — " +
    "809.1 (Deflect), 810/144.4.c (Ganking), 383.1/383.4 (moved), " +
    "430.1/430.2 (Add), 163.2.b (Universal Power).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "moved",
      addsResources: true,
      ruleBasis:
        "unl-022-219 — 'When I move, [Add] [1][rainbow].' (383.1, 430.1/430.2)",
      resolve: (ctx: ResolveContext) => {
        addEnergyEffect(ctx.state, ctx.item.controllerId, 1);
        addPowerEffect(ctx.state, ctx.item.controllerId, "Universal", 1);
        ctx.log(
          `Jhin Murderous Artist: moved — controller ${ctx.item.controllerId} adds 1 Energy + 1 rainbow (430.2)`,
        );
      },
    },
  ],
};

// ─── 3. Corina Veraza (sfd-179-221) ────────────────────────

export const CORINA_VERAZA_ENTITY_ID = "Corina Veraza::Unit";

/**
 * Corina Veraza — Unit, 7 Energy + 1 Order, Might 6.
 *   "[Accelerate] When I move to a battlefield, play three 1 [M] Recruit unit
 *    tokens here."
 *
 * 355.1.a/356.1 (Accelerate), 383.1/383.4 (the narrower
 * `movedToBattlefield` frame), 440.1/440.2 (one atomic three-token creation
 * into the destination battlefield), 187.1 (1-Might Recruit), 184.1
 * (exhausted default entry).
 */
export const CorinaVeraza: CardDefinition = {
  entityId: CORINA_VERAZA_ENTITY_ID,
  name: "Corina Veraza",
  cardType: "Unit",
  cost: { energy: 7, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: ["accelerate", "triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "sfd-179-221; '[Accelerate] When I move to a battlefield, play three 1 [M] " +
    "Recruit unit tokens here.' — 355.1.a/356.1, 383.1/383.4, 440.1/440.2, " +
    "187.1, 184.1.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "movedToBattlefield",
      ruleBasis:
        "sfd-179-221 — 'When I move to a battlefield, play three 1 [M] Recruit " +
        "unit tokens here.' (383.1, 440.1/440.2, 187.1)",
      resolve: (ctx: ResolveContext) => {
        const location = hereLocation(ctx.state, ctx.item.instanceId, "Corina Veraza");
        if (location === undefined) return;
        const tokens = playTokens(ctx.state, {
          specId: RECRUIT_SPEC,
          controllerId: ctx.item.controllerId,
          location,
          count: 3,
        });
        ctx.log(
          `Corina Veraza: moved to a battlefield — created ${tokens.length} Recruit token(s) ` +
            `(${tokens.map((t) => t.instanceId).join(", ")}) (440.2/187.1)`,
        );
      },
    },
  ],
};

// ─── 4. Tasty Faefolk (ogn-075-298) ────────────────────────

export const TASTY_FAEFOLK_ENTITY_ID = "Tasty Faefolk::Unit";

/**
 * Tasty Faefolk — Unit, 7 Energy (Calm), Might 6.
 *   "[Accelerate] [Deathknell] — Channel 2 runes exhausted and draw 1."
 *
 * 355.1.a/356.1 (Accelerate), 382-383 (the shared deathknell frame reads the
 * controller at death from the snapshot), 431.2 ([exhausted] arrival),
 * 431 (draw with Burn Out).
 */
export const TastyFaefolk: CardDefinition = {
  entityId: TASTY_FAEFOLK_ENTITY_ID,
  name: "Tasty Faefolk",
  cardType: "Unit",
  cost: { energy: 7, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["accelerate", "deathknell", "triggered-ability", "channel-rune", "draw"],
  supportNotes: [],
  ruleBasis:
    "ogn-075-298; '[Accelerate] [Deathknell] — Channel 2 runes exhausted and " +
    "draw 1.' — 355.1.a/356.1, 382-383 (Deathknell), 431.2 (exhausted " +
    "arrival), 431 (draw).",
  resolve: () => {},
  triggeredAbilities: [
    deathknellAbility(
      (ctx: ResolveContext) => {
        const channeled = channelRunes(ctx.state, ctx.item.controllerId, 2, {
          arriveExhausted: true,
        });
        drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log(
          `Tasty Faefolk: Deathknell — controller ${ctx.item.controllerId} channels ` +
            `${channeled.length} rune(s) exhausted and draws 1 (382/383, 431)`,
        );
      },
      "ogn-075-298 — '[Deathknell] Channel 2 runes exhausted and draw 1.' " +
        "(382-383, 431.2, 431)",
    ),
  ],
};

// ─── 5. Ekko Recurrent (ogn-110-298) ───────────────────────

export const EKKO_RECURRENT_ENTITY_ID = "Ekko Recurrent::Unit";

/** Locate a card in any player's trash by instance id (death destination). */
function cardInTrash(state: GameState, instanceId: string): CardInstance | undefined {
  for (const player of state.players) {
    const card = player.trash.find((c) => c.instanceId === instanceId);
    if (card !== undefined) return card;
  }
  return undefined;
}

/**
 * Ekko - Recurrent — Unit (Champion), 5 Energy + 1 Mind, Might 5.
 *   "[Accelerate] [Deathknell] — Recycle me to ready your runes."
 *
 * 355.1.a/356.1 (Accelerate), 382-383 (Deathknell; the source is already in
 * Trash, so the card is located there and recycled through 417.1/416.1.c),
 * 416.1/416.3.b (readying runes), 417.1 (Recycle to the Main Deck bottom).
 */
export const EkkoRecurrent: CardDefinition = {
  entityId: EKKO_RECURRENT_ENTITY_ID,
  name: "Ekko - Recurrent",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Mind" },
  targets: [],
  requires: ["accelerate", "deathknell", "triggered-ability", "recycle", "ready"],
  supportNotes: [],
  ruleBasis:
    "ogn-110-298; '[Accelerate] [Deathknell] — Recycle me to ready your runes.' " +
    "— 355.1.a/356.1, 382-383, 417.1 (Recycle), 416.1/416.3.b (Ready).",
  resolve: () => {},
  triggeredAbilities: [
    deathknellAbility(
      (ctx: ResolveContext) => {
        const instanceId = ctx.item.instanceId;
        const card = cardInTrash(ctx.state, instanceId);
        if (card === undefined) {
          ctx.log(
            `Ekko Recurrent: Deathknell — ${instanceId} is no longer in Trash; recycle skipped (359.3.e.5)`,
          );
          return;
        }
        recycleOne(ctx.state, card.ownerId, instanceId);
        readyAllRunes(ctx.state.players[ctx.item.controllerId]);
        ctx.log(
          `Ekko Recurrent: Deathknell — recycled ${instanceId} to its owner's Main Deck ` +
            `and readied controller ${ctx.item.controllerId}'s runes (417.1/416.1)`,
        );
      },
      "ogn-110-298 — '[Deathknell] Recycle me to ready your runes.' " +
        "(382-383, 417.1, 416.1/416.3.b)",
    ),
  ],
};

// ─── 6. Thousand-Tailed Watcher (ogn-116-298) ──────────────

export const THOUSAND_TAILED_WATCHER_ENTITY_ID = "Thousand Tailed Watcher::Unit";

/** The printed penalty amount ("-3 [M] this turn"). */
export const THOUSAND_TAILED_WATCHER_PENALTY = 3;
/** The printed floor ("to a minimum of 1 [M]"). */
export const THOUSAND_TAILED_WATCHER_MIN_MIGHT = 1;

/**
 * Thousand-Tailed Watcher — Unit, 7 Energy + 1 Mind, Might 7.
 *   "[Accelerate] When you play me, give enemy units -3 [M] this turn, to a
 *    minimum of 1 [M]."
 *
 * 355.1.a/356.1 (Accelerate), 383.4.a (play trigger), 143.2.c / 317.2.c
 * ("this turn" Might modifier expiring in the Ending Phase). The printed
 * minimum is represented by pushing a per-unit delta that lands the unit on
 * exactly 1 Might when its current Might is below the penalty; the shared
 * Might primitive itself has no per-effect floor.
 */
export const ThousandTailedWatcher: CardDefinition = {
  entityId: THOUSAND_TAILED_WATCHER_ENTITY_ID,
  name: "Thousand-Tailed Watcher",
  cardType: "Unit",
  cost: { energy: 7, powerAmount: 1, powerDomain: "Mind" },
  targets: [],
  requires: ["accelerate", "triggered-ability", "temporary-modifier", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "ogn-116-298; '[Accelerate] When you play me, give enemy units -3 [M] this " +
    "turn, to a minimum of 1 [M].' — 355.1.a/356.1, 383.4.a, 143.2.c, 317.2.c.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "ogn-116-298 — 'When you play me, give enemy units -3 [M] this turn, to " +
        "a minimum of 1 [M].' (383.4.a, 143.2.c, 317.2.c)",
      resolve: (ctx: ResolveContext) => {
        const enemies: CardInstance[] = [];
        for (const player of ctx.state.players) {
          for (const card of player.base) {
            if (card.controllerId !== ctx.item.controllerId && isUnitInstance(card) && !card.hidden) {
              enemies.push(card);
            }
          }
        }
        for (const battlefield of ctx.state.battlefields) {
          for (const card of battlefield.units) {
            if (card.controllerId !== ctx.item.controllerId && isUnitInstance(card) && !card.hidden) {
              enemies.push(card);
            }
          }
        }
        for (const enemy of enemies) {
          const live = findUnit(ctx.state, enemy.instanceId);
          if (live === undefined) continue;
          const current = effectiveMight(ctx.state, live);
          const delta = -Math.min(
            THOUSAND_TAILED_WATCHER_PENALTY,
            Math.max(0, current - THOUSAND_TAILED_WATCHER_MIN_MIGHT),
          );
          if (delta === 0) continue;
          modifyMight(
            ctx.state,
            live.instanceId,
            delta,
            "untilEndOfTurn",
            THOUSAND_TAILED_WATCHER_ENTITY_ID,
            ctx.item.instanceId,
          );
        }
        ctx.log(
          `Thousand-Tailed Watcher: gave ${enemies.length} enemy unit(s) -3 [M] this turn, ` +
            "floored at 1 [M] (383.4.a, 317.2.c)",
        );
      },
    },
  ],
};

// ─── 7. World Atlas (sfd-086-221) ──────────────────────────

export const WORLD_ATLAS_ENTITY_ID = "World Atlas::Gear";

/**
 * World Atlas — Gear (Equipment), 3 Energy (Mind), Might Bonus +2 (official face).
 *   "[Equip] [Mind] ... When I hold, play two Gold gear tokens exhausted."
 *
 * 818.1.c.2 (Equip, registered through `gear.equipCost`), 137/150.2/435.1.d
 * (Might Bonus 2), 471.2/473.2.b/383.4.d (Hold Score event; an attached Gear's
 * location is its bearer's per 435.4), 440.1/440.2 + 187.5 (two Gold Gear
 * tokens, exhausted entry), 148.1.a.1 (Gear enter Base).
 */
export const WorldAtlas: CardDefinition = {
  entityId: WORLD_ATLAS_ENTITY_ID,
  name: "World Atlas",
  cardType: "Gear",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Mind" },
  gear: {
    mightBonus: 2,
    equipCost: { energy: 0, powerAmount: 1, powerDomain: "Mind" },
    equippable: true,
  },
  targets: [],
  requires: ["gear", "equip-attach", "gear-attach", "triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "sfd-086-221; '[Equip] [Mind] ... When I hold, play two Gold gear tokens " +
    "exhausted.' — 818.1.c.2, 137/150.2/435.1.d, 473.2.b/383.4.d, " +
    "440.1/440.2, 187.5, 148.1.a.1.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      appendedToBearer: true,
      ruleBasis:
        "sfd-086-221 — 'When I hold, play two Gold gear tokens exhausted.' " +
        "(473.2.b, 440.2, 187.5)",
      resolve: (ctx: ResolveContext) => {
        for (let i = 0; i < 2; i++) {
          const token = playGearToken(ctx.state, {
            tokenEntityId: "Gold::Gear",
            controllerId: ctx.item.controllerId,
            location: "base",
          });
          ctx.log(
            `World Atlas: hold — created Gold gear token ${token.instanceId} exhausted ` +
              `(440.2/187.5)`,
          );
        }
      },
    },
  ],
};

// ─── 8. Find Your Center (ogn-047-298) ─────────────────────

export const FIND_YOUR_CENTER_ENTITY_ID = "Find Your Center::Spell";

/**
 * Find Your Center — Spell, 3 Energy (Calm), [Action].
 *   "If an opponent's score is within 3 points of the Victory Score, this
 *    costs [2] less. Draw 1 and channel 1 rune exhausted."
 *
 * 159.2.a (Action), 356.4.c.1 + 131.2.a (Energy-only reduction, clamped at
 * zero) through `costReductionIf.kind = "opponent-score-near-victory"` and the
 * single `costReductionFor` reader used by spell enumeration/validation/
 * payment, 431 (draw), 431.2 (channeled rune is exhausted).
 */
export const FindYourCenter: CardDefinition = {
  entityId: FIND_YOUR_CENTER_ENTITY_ID,
  name: "Find Your Center",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 3, powerAmount: 0, powerDomain: "Calm" },
  costReductionIf: { kind: "opponent-score-near-victory", energy: 2, within: 3 },
  targets: [],
  requires: ["action-timing", "cost-modification", "draw", "channel-rune"],
  supportNotes: [],
  ruleBasis:
    "ogn-047-298; '[Action] If an opponent's score is within 3 points of the " +
    "Victory Score, this costs [2] less. Draw 1 and channel 1 rune exhausted.' " +
    "— 159.2.a, 356.4.c.1/131.2.a, 487.3, 431, 431.2.",
  resolve: (ctx: ResolveContext) => {
    drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
    const channeled = channelRunes(ctx.state, ctx.item.controllerId, 1, {
      arriveExhausted: true,
    });
    ctx.log(
      `Find Your Center: player ${ctx.item.controllerId} draws 1 and channels ` +
        `${channeled.length} rune(s) exhausted (431/431.2)`,
    );
  },
};

// ─── 9. Shuriken Flip (ven-140-166) ────────────────────────

export const SHURIKEN_FLIP_ENTITY_ID = "Shuriken Flip::Spell";
/** Printed "[Flow] 3 Energy + 1 rainbow" alternate cost (829.1.b). */
export const SHURIKEN_FLIP_FLOW_COST = Object.freeze({
  energy: 3,
  powerAmount: 1,
  powerDomain: "Universal",
});

/**
 * Shuriken Flip — Spell, 1 Energy + 1 Fury/Calm Power, default timing.
 *   "Deal 2 to up to one enemy unit at a battlefield, then move a friendly
 *    unit. [Flow] 3 Energy + rainbow."
 *
 * 355.9 (two target groups; the enemy half is optional, 355.13), 355.4/
 * 355.4.a (the friendly unit's Move Destination is chosen as a play choice;
 * the FIRST target group is the moved unit, matching the engine's
 * `requiresMoveDestination` contract), 158.1 (damage then move), 418.6
 * (damage source), 829.1.b (Flow entry, registered in the batch registration).
 */
export const ShurikenFlip: CardDefinition = {
  entityId: SHURIKEN_FLIP_ENTITY_ID,
  name: "Shuriken Flip",
  cardType: "Spell",
  timing: ["default"],
  cost: {
    energy: 1,
    powerAmount: 1,
    powerDomain: "Fury",
    powerDomains: ["Fury", "Calm"],
  },
  // Group order is [friendly, enemy]: `requiresMoveDestination` enumerates the
  // destination from the FIRST target group, which must be the unit that moves.
  targets: [friendlyBoardUnit, upToEnemyUnitAtBattlefield],
  requiresMoveDestination: true,
  requires: [
    "targeting",
    "multi-target",
    "damage",
    "deal-action",
    "move",
    "forced-move",
    "power-payment",
    "default-timing",
  ],
  ruleBasis:
    "ven-140-166; 'Deal 2 to up to one enemy unit at a battlefield, then move " +
    "a friendly unit. [Flow] 3 Energy + rainbow.' — 355.9/355.13, " +
    "355.4/355.4.a, 158.1, 418.6, 829.1/829.1.b, 135.2.e.6.c.",
  // FULL — the [Flow] alternate entry (829.1.b) is playable: flow.ts enumerates
  // the variable "up to one enemy unit" group (355.8, final group only) and the
  // friendly unit's Move Destination (355.4 / 355.4.a) via the shared hand-path
  // helper; the play is banished afterwards (829.1.b.1).
  supportNotes: [],
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    // Group order is [friendly, enemy] so the engine's Move Destination
    // enumeration reads the unit that actually moves; the printed effect
    // order (damage, then move) is honoured below.
    const friendlyId = item.targetInstanceIds[0];
    const enemyId = item.targetInstanceIds[1];

    if (enemyId !== undefined) {
      const enemy = boardUnit(state, enemyId);
      if (
        enemy === undefined ||
        enemy.zone !== "battlefield" ||
        enemy.controllerId === item.controllerId
      ) {
        ctx.log(
          `Shuriken Flip: ${enemyId} is no longer an enemy unit at a battlefield — damage ignored (359.3.e.5)`,
        );
      } else {
        dealDamage(state, {
          sourceObjectId: item.instanceId,
          sourceType: "spell",
          responsiblePlayerId: item.controllerId,
          targetUnitId: enemy.instanceId,
          baseAmount: 2,
          damageProperties: {},
          originatingEffectId: SHURIKEN_FLIP_ENTITY_ID,
        });
        ctx.log(`Shuriken Flip: dealt 2 to ${enemy.instanceId} (418.6)`);
      }
    }

    const friendly = friendlyId === undefined ? undefined : boardUnit(state, friendlyId);
    if (friendly === undefined || friendly.controllerId !== item.controllerId) {
      ctx.log(
        `Shuriken Flip: friendly target ${String(friendlyId)} is no longer a friendly unit — move ignored (359.3.e.5)`,
      );
      return;
    }
    const destination = item.moveDestination;
    if (destination === undefined) {
      ctx.log("Shuriken Flip: no Move destination chosen — move ignored (355.4)");
      return;
    }
    const sameLocation =
      destination === "base"
        ? friendly.zone === "base"
        : friendly.zone === "battlefield" && friendly.battlefieldIndex === destination;
    if (sameLocation) {
      ctx.log("Shuriken Flip: destination is the unit's current Location — move is a no-op (355.4.a)");
      return;
    }
    moveUnitByEffect(state, friendly.instanceId, destination, "effectMove");
    ctx.log(
      `Shuriken Flip: moved ${friendly.instanceId} to ${String(destination)} (effect move, 355.4)`,
    );
  },
};

// ─── 10. Decree of Discord (ven-107-166) ───────────────────

export const DECREE_OF_DISCORD_ENTITY_ID = "Decree of Discord::Spell";
/** Printed total-Might cap. */
export const DECREE_OF_DISCORD_TOTAL_MIGHT = 5;

/** Is this board unit an enemy Order unit (187.3 domain identity)? */
function isEnemyOrderUnit(
  state: GameState,
  instanceId: string,
  controllerId: number,
): CardInstance | undefined {
  const unit = boardUnit(state, instanceId);
  if (unit === undefined) return undefined;
  if (unit.controllerId === controllerId) return undefined;
  if (!(unit.domains ?? []).includes("Order")) return undefined;
  return unit;
}

/**
 * "any number of enemy Order units with total Might 5 or less" (355.13:
 * zero legal). The aggregate cap is enforced incrementally by summing the
 * already-chosen members with the candidate — the target enumerator prunes
 * supersets as soon as the prefix exceeds the cap, and validation reads the
 * same predicate.
 */
const anyNumberOfEnemyOrderUnits: TargetSpec = {
  description: "any number of enemy Order units with total Might 5 or less",
  countMin: 0,
  countMax: Number.MAX_SAFE_INTEGER,
  sourceZones: ["board"],
  isValid: (state, instanceId, chosen, controllerId) => {
    const candidate = isEnemyOrderUnit(state, instanceId, controllerId);
    if (candidate === undefined) return false;
    let total = effectiveMight(state, candidate);
    for (const id of chosen) {
      const chosenUnit = isEnemyOrderUnit(state, id, controllerId);
      if (chosenUnit === undefined) continue;
      total += effectiveMight(state, chosenUnit);
    }
    return total <= DECREE_OF_DISCORD_TOTAL_MIGHT;
  },
};

/**
 * Decree of Discord — Spell, 1 Energy + 1 Chaos Power, default timing.
 *   "Return any number of enemy Order ([Order]) units with total Might 5 or
 *    less to their owners' hands."
 *
 * 355.9/355.13 ("any number", zero legal), 187.3 (domain identity), 143.2.c
 * (current effective Might), 107.6.f/056.2 (owner-routed hand move), 435.1
 * (attached Gear detaches).
 */
export const DecreeOfDiscord: CardDefinition = {
  entityId: DECREE_OF_DISCORD_ENTITY_ID,
  name: "Decree of Discord",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 1, powerAmount: 1, powerDomain: "Chaos" },
  targets: [anyNumberOfEnemyOrderUnits],
  requires: [
    "targeting",
    "multi-target",
    "return-to-hand",
    "power-payment",
    "default-timing",
  ],
  supportNotes: [],
  ruleBasis:
    "ven-107-166; 'Return any number of enemy Order units with total Might 5 " +
    "or less to their owners' hands.' — 355.9/355.13, 187.3, 143.2.c, " +
    "107.6.f/056.2, 435.1.",
  resolve: (ctx: ResolveContext) => {
    let total = 0;
    for (const instanceId of ctx.item.targetInstanceIds) {
      const unit = isEnemyOrderUnit(ctx.state, instanceId, ctx.item.controllerId);
      if (unit === undefined) {
        ctx.log(
          `Decree of Discord: ${instanceId} is no longer an enemy Order unit — skipped (359.3.e.5)`,
        );
        continue;
      }
      const might = effectiveMight(ctx.state, unit);
      if (total + might > DECREE_OF_DISCORD_TOTAL_MIGHT) {
        ctx.log(
          `Decree of Discord: ${instanceId} would exceed total Might ${DECREE_OF_DISCORD_TOTAL_MIGHT} — skipped (355.9)`,
        );
        continue;
      }
      total += might;
      moveCardToZone(ctx.state, unit, "hand");
      ctx.log(
        `Decree of Discord: returned ${instanceId} to its owner's hand (total Might now ${total})`,
      );
    }
  },
};

// ─── Batch 32 list / registration ──────────────────────────

export const R85_BATCH32_GLOBAL_DEFINITIONS: readonly CardDefinition[] = [
  NilahJoyfulAscetic,
  JhinMurderousArtist,
  CorinaVeraza,
  TastyFaefolk,
  EkkoRecurrent,
  ThousandTailedWatcher,
  WorldAtlas,
  FindYourCenter,
  ShurikenFlip,
  DecreeOfDiscord,
];

/**
 * Printed [Accelerate] costs (1 Energy + one designated Domain rune).
 *
 * Jhin Murderous Artist (unl-022-219) is DELIBERATELY absent: its printed face
 * is "[Deflect] [Ganking]" with no [Accelerate]. Registering an Accelerate cost
 * for it would invent a keyword the card does not have and mis-drive
 * `accelerateCostOf` / the ready-entry choice (809.1 / 810, not 355.1.a).
 */
const BATCH32_ACCELERATE_COSTS: ReadonlyArray<readonly [string, string]> = [
  [NILAH_JOYFUL_ASCETIC_ENTITY_ID, "Body"],
  [CORINA_VERAZA_ENTITY_ID, "Order"],
  [TASTY_FAEFOLK_ENTITY_ID, "Calm"],
  [EKKO_RECURRENT_ENTITY_ID, "Mind"],
  [THOUSAND_TAILED_WATCHER_ENTITY_ID, "Mind"],
];

/** Idempotent global registration (definitions + Accelerate + Flow). */
export function registerR85Batch32All(): void {
  for (const def of R85_BATCH32_GLOBAL_DEFINITIONS) {
    if (hasCardDefinition(def.entityId)) continue;
    registerCard(def);
  }
  for (const [entityId, powerDomain] of BATCH32_ACCELERATE_COSTS) {
    if (!isAccelerateCard(entityId)) {
      registerAccelerateCost(entityId, { energy: 1, powerDomain });
    }
  }
  if (!hasFlowCost(SHURIKEN_FLIP_ENTITY_ID)) {
    registerFlowCost(SHURIKEN_FLIP_ENTITY_ID, SHURIKEN_FLIP_FLOW_COST);
  }
}
