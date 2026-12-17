/**
 *
 * The definitions are appended to the RAD domain list in `cards-rad.ts`, so
 * they enter the engine only through `registerRadCardDefinitions()` (RAD
 * opt-in). `allCardDefinitions()` and every census/coverage data file are
 * untouched.
 *
 * sidecar), never from a summary. Every one of the ten brief entries matches
 * the card face; no divergence had to be resolved this batch.
 *
 *  1. Mysterious Chronomancer rad-050-167 Unit 5/4 Mind; when played Predict 2;
 *     [Disarm 2].
 *  2. Hush                  rad-041-167 Spell 1 + 2 Power, [Reaction]; counter
 *     a spell with Power cost 2 or more.
 *  3. Consult the Heavens   rad-025-167 Spell 1 Calm, [Reaction]; give a unit
 *     [Shield 2] this turn; [Predict].
 *  4. Raucous Anthem        rad-134-167 Spell 7 + 1 Power; ready your units and
 *     give them +3 [M] this turn.
 *  5. Rally for War         rad-007-167 Spell 3 + 1 Fury; choose an occupied
 *     enemy battlefield; play three 1 [M] Recruit tokens there.
 *  6. Pillaged Armory       rad-073-167 Gear 1 Calm, [Deploy]; when you play
 *     this or conquer here, [Buff] a friendly unit.
 *  7. Concert Poster        rad-116-167 Gear 1 Order, [Deploy]; when you play
 *     this or conquer here, you may pay 1 to play a 1 [M] Recruit token to Base.
 *  8. Primordial Roar       rad-082-167 Spell 4 + 2 Body; [Show Off] a unit;
 *     if you showed off, deal damage equal to that unit's Might to a unit.
 *  9. Armored Tusker        rad-078-167 Unit 6/4 Body; [Shield 3] [Tank]; when I
 *     move, you may deal damage equal to my [Shield] to a unit at a battlefield.
 * 10. Satchel Charge        rad-096-167 Spell 3 + 1 Chaos, [Action]; move a
 *     friendly unit, then play a Bomb gear token to a battlefield.
 *
 * stored in `BattlefieldState.deployGears` (830.1.b.3) and the completed-play
 * trigger event previously only looked in a Base array, so a "When you play
 * this" Play Effect on Deploy Gear could not fire at all. actions.ts::
 * collectActionTriggerEvents now also reads the Deploy-Gear container (the
 * event lookup only; the card's zone and every other path are unchanged).
 * Without that the played half of cards 6 and 7 would be dead data.
 */
import { isBattlefieldIndex } from "./battlefield-slot.js";
import { occupiedEnemyBattlefield } from "./move-destinations.js";
import type {
  CardDefinition,
  ResolveContext,
  TargetSpec,
  TriggerTargetSpec,
} from "./carddefs.js";
import { printedOrCopiedCostOf } from "./carddefs.js";
import {
  counterChainItem,
  dealDamage,
  findUnit,
  modifyMight,
  moveUnitByEffect,
  readyUnit,
} from "./effects.js";
import { buffUnit } from "./buffs.js";
import { grantChosenKeyword, type KeywordGrantExpression } from "./keyword-grant-expression.js";
import { playToken, playTokens } from "./actions.js";
import { shieldValue } from "./shield.js";
import { didShowOff, showOffChoice, showOffRecordsOf, shownMight } from "./show-off.js";
import { resolveTriggeredPredict } from "./triggered-predict.js";
import { predictInstruction, spellInstructions } from "./spell-instructions.js";
import { findBoardInstance } from "./triggers.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { baseUnitsControlledBy } from "./base-control.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";
import { resolveBoardSourceUnit } from "./board-target.js";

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
  // BATCH-1: "your units" in the Base is the control view (182 / 188).
  for (const card of baseUnitsControlledBy(state, playerId)) {
    if (!card.hidden) {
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

/** "a unit" — either player's non-hidden Board Unit (355.9). */
const anyBoardUnit: TargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

/** "a friendly unit" — the resolving player's non-hidden Board Unit. */
const friendlyBoardUnit: TargetSpec = {
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  cardTypes: ["Unit"],
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

/** Trigger-side spelling of "a friendly unit" (403.2). */
const friendlyUnitTriggerTarget: TriggerTargetSpec = {
  targetKind: "object",
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  cardTypes: ["Unit"],
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

/** "a unit at a battlefield" — a non-hidden Battlefield Unit (355.9.a.1). */
const unitAtBattlefieldTriggerTarget: TriggerTargetSpec = {
  targetKind: "object",
  description: "a unit at a battlefield",
  countMin: 1,
  countMax: 1,
  // B4/E11 location granularity: enumerate only Battlefield Units. No
  // `cardTypes`: the location pool already carries Unit-only candidates and
  // the trigger-shaped type check only understands the board/trash pools.
  sourceZones: ["battlefield"],
  isValid: (state, instanceId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.zone === "battlefield";
  },
};

// ─── 1. Mysterious Chronomancer (rad-050-167) ──────────────

export const MYSTERIOUS_CHRONOMANCER_ENTITY_ID = "Mysterious Chronomancer::Unit";
/** Printed "Predict 2". */
export const MYSTERIOUS_CHRONOMANCER_PREDICT_COUNT = 2;

/**
 * Unit, 5 Energy, Might 4 (Mind). Printed:
 *   "When you play me, [Predict 2]. (Look at the top 2 cards of your Main Deck.
 *    Recycle any of them and put the rest back in any order.)"
 *   "[Disarm 2] (When I attack, give an enemy unit here -2 [M] this turn.)"
 *
 * 383.4.a/383.4.a.2: the Predict is a Play Effect; the shared Predict primitive
 * runs it (436.1.a look-at-N, 437.1 may Recycle, 437.2 Limited Action).
 * [Disarm 2] is a printed keyword read from the instance's denormalized
 * keyword list (831.1.b/831.1.c.2); disarm.ts owns the single Attack Trigger,
 * so declaring a `triggeredAbilities` entry for it would duplicate the trigger
 * (831.1.d.1).
 */
export const MysteriousChronomancer: CardDefinition = {
  entityId: MYSTERIOUS_CHRONOMANCER_ENTITY_ID,
  name: "Mysterious Chronomancer",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "predict", "disarm"],
  supportNotes: [],
  ruleBasis:
    "rad-050-167; 'When you play me, [Predict 2]. [Disarm 2].' — " +
    "383.4.a/383.4.a.2 (Play Effect), 436.1.a/437.1/437.2 (Predict 2; look at " +
    "two, may Recycle any, rest back in any order), 831.1.b/831.1.c.2/" +
    "831.1.d.1 (Disarm 2 Attack Trigger, one summed trigger).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "rad-050-167 — 'When you play me, [Predict 2].' (383.4.a.2, 436.1.a, " +
        "437.1, 437.2)",
      resolve: (ctx: ResolveContext) => {
        resolveTriggeredPredict(
          ctx,
          "Mysterious Chronomancer",
          MYSTERIOUS_CHRONOMANCER_PREDICT_COUNT,
        );
      },
    },
  ],
};

// ─── 2. Hush (rad-041-167) ─────────────────────────────────

export const HUSH_ENTITY_ID = "Hush::Spell";
/** Printed "Power cost [rainbow][rainbow] or more" — two Power of any Domain. */
export const HUSH_MIN_POWER = 2;

/**
 * Spell, 1 Energy + 2 Power (Colorless printing). Printed:
 *   "[Reaction] (Play any time, even before spells and abilities resolve.)"
 *   "Counter a spell with Power cost [A][A] or more."
 *
 * 159.2.b/813.1.b: Reaction timing. 426.3: the counter's target is a Chain
 * Item, identified by `chainItemId` (never a board card). 426.1.a: an already
 * countered item is no longer a legal target. 206/206.1: "Power cost 2 or
 * more" reads the PRINTED (or copied) cost — never the amount actually paid,
 * so a discount or an additional Repeat payment does not relax it. The target
 * must be a SPELL (`itemType === "spell"`), not an ability (same predicate
 * Repulse uses).
 */
export const Hush: CardDefinition = {
  entityId: HUSH_ENTITY_ID,
  name: "Hush",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 1, powerAmount: 2, powerDomain: "Calm" },
  targets: [],
  requiresChainTarget: true,
  chainTargetCountMin: 1,
  chainTargetCountMax: 1,
  validateChainTarget: (_state, targetItem) => {
    if (targetItem.itemType !== "spell") return false;
    if (targetItem.status === "countered") return false; // 426.1.a
    const cost = printedOrCopiedCostOf(targetItem);
    return cost !== undefined && cost.powerAmount >= HUSH_MIN_POWER;
  },
  requires: ["reaction", "counter", "chain-target", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "rad-041-167; '[Reaction] Counter a spell with Power cost [A][A] or more.' " +
    "— 159.2.b/813.1.b (Reaction), 426.1/426.1.a (Counter; a countered item " +
    "does nothing and is no longer a legal target), 426.3 (chain target, not " +
    "a board object), 206/206.1 (printed-or-copied Power cost >= 2), 357.1/163 " +
    "(1 Energy + 2 Calm Power payment).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetChainItemId = item.targetChainItemIds[0];
    if (targetChainItemId === undefined) {
      ctx.log("Hush: no chain target — counter skipped (426.3)");
      return;
    }
    const ok = counterChainItem(
      state,
      targetChainItemId,
      item.chainItemId,
      item.entityId,
      item.controllerId,
    );
    ctx.log(
      ok
        ? `Hush: countered chain item ${targetChainItemId} (426.1)`
        : `Hush: chain target ${targetChainItemId} already countered or not found — no-op (426.1.a)`,
    );
  },
};

// ─── 3. Consult the Heavens (rad-025-167) ──────────────────

export const CONSULT_THE_HEAVENS_ENTITY_ID = "Consult the Heavens::Spell";
/** Printed "Give a unit [Shield 2] this turn". */
export const CONSULT_THE_HEAVENS_SHIELD = 2;
/** Printed "[Predict]" — one card. */
export const CONSULT_THE_HEAVENS_PREDICT_COUNT = 1;

/** Printed "Give a unit [Shield 2] this turn" as a keyword-grant expression (chosen scope). */
export const CONSULT_THE_HEAVENS_SHIELD_GRANT: KeywordGrantExpression = {
  keyword: "Shield",
  level: CONSULT_THE_HEAVENS_SHIELD,
  scope: { kind: "chosen", duration: "untilEndOfTurn" },
};

/**
 * Spell, 1 Energy (Calm). Printed:
 *   "[Reaction]"
 *   "Give a unit [Shield 2] this turn. (+2 [M] while it's a defender.)"
 *   "[Predict]. (Look at the top card of your Main Deck. You may recycle it.)"
 *
 * 813.1.b: Reaction. 355.9: "a unit" is one mandatory target (either player's
 * non-hidden Board Unit). 814.1.b.2/814.1.c: the granted Shield 2 adds +2 [M]
 * only while the unit is a defender; the modifier expires in the Ending Phase
 * (317.2.c). The printed order is Shield first, then Predict (158.1, 437.2.a).
 */
export const ConsultTheHeavens: CardDefinition = {
  entityId: CONSULT_THE_HEAVENS_ENTITY_ID,
  name: "Consult the Heavens",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 1, powerAmount: 0, powerDomain: "Calm" },
  targets: [anyBoardUnit],
  requires: [
    "reaction",
    "targeting",
    "shield",
    "temporary-modifier",
    "turn-expiration",
    "predict",
    "sequential-instructions",
  ],
  supportNotes: [],
  ruleBasis:
    "rad-025-167; '[Reaction] Give a unit [Shield 2] this turn. [Predict].' — " +
    "813.1.b (Reaction), 355.9 (a unit), 814.1.b.2/814.1.c/814.2 (Shield 2, " +
    "defender-only Might), 317.2.c (this turn), 436.1.a/437.1/437.2 (Predict; " +
    "look at one, may Recycle), 158.1 (printed instruction order).",
  ...spellInstructions(
    ctx => {
      const targetId = ctx.item.targetInstanceIds[0];
      const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
      if (targetId === undefined || target === undefined) {
        ctx.log("Consult the Heavens: target mistargeted — Shield ignored (359.3.e.5)");
      } else {
        grantChosenKeyword(
          CONSULT_THE_HEAVENS_SHIELD_GRANT,
          ctx.state,
          targetId,
          CONSULT_THE_HEAVENS_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(
          `Consult the Heavens: ${targetId} gets Shield ${CONSULT_THE_HEAVENS_SHIELD} this turn (814.1.b.2)`,
        );
      }
    },
    predictInstruction("Consult the Heavens", CONSULT_THE_HEAVENS_PREDICT_COUNT),
  ),
};

// ─── 4. Raucous Anthem (rad-134-167) ───────────────────────

export const RAUCOUS_ANTHEM_ENTITY_ID = "Raucous Anthem::Spell";
/** Printed "+3 [M] this turn". */
export const RAUCOUS_ANTHEM_MIGHT_BONUS = 3;

/**
 * Spell, 7 Energy + 1 Power (Colorless printing). Printed:
 *   "Ready your units and give them +3 [M] this turn."
 *
 * "your units" is the whole set of Board Units controlled by the spell's
 * controller — Base plus every Battlefield (355.9.a.1), Gear excluded (148.2).
 * There is no choice, so `targets` is empty. Every unit is readied through the
 * one primitive (416.1; already-ready is a no-op, 415.1.c) and then gets one
 * `untilEndOfTurn` +3 Might modifier (143.2.c/317.2.c). The affected set is
 * snapshotted before any mutation (355.10.d style), so readying can never
 * change membership.
 */
export const RaucousAnthem: CardDefinition = {
  entityId: RAUCOUS_ANTHEM_ENTITY_ID,
  name: "Raucous Anthem",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 7, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: [
    "ready",
    "temporary-modifier",
    "turn-expiration",
    "sequential-instructions",
    "default-timing",
  ],
  supportNotes: [],
  ruleBasis:
    "rad-134-167; 'Ready your units and give them +3 [M] this turn.' — " +
    "355.9.a.1/148.2 ('your units' = every controlled Board Unit, Gear " +
    "excluded), 416.1/415.1.c (Ready; already ready is a no-op), " +
    "143.2.c/317.2.c (+3 Might this turn), 158.1 (ready then buff).",
  resolve: (ctx: ResolveContext) => {
    const units = controlledBoardUnits(ctx.state, ctx.item.controllerId);
    let readied = 0;
    for (const unit of units) {
      if (unit.exhausted) readied += 1;
      readyUnit(ctx.state, unit.instanceId);
    }
    for (const unit of units) {
      modifyMight(
        ctx.state,
        unit.instanceId,
        RAUCOUS_ANTHEM_MIGHT_BONUS,
        "untilEndOfTurn",
        RAUCOUS_ANTHEM_ENTITY_ID,
        ctx.item.instanceId,
      );
    }
    ctx.log(
      `Raucous Anthem: readied ${readied} of ${units.length} unit(s) and gave each +${RAUCOUS_ANTHEM_MIGHT_BONUS} [M] this turn (416.1 / 143.2.c)`,
    );
  },
};

// ─── 5. Rally for War (rad-007-167) ────────────────────────

export const RALLY_FOR_WAR_ENTITY_ID = "Rally for War::Spell";
/** Printed "Play three 1 [M] Recruit unit tokens there". */
export const RALLY_FOR_WAR_TOKEN_COUNT = 3;

/**
 * Spell, 3 Energy + 1 Power (Fury). Printed:
 *   "Choose an occupied enemy battlefield. Play three 1 [M] Recruit unit tokens
 *    there."
 *
 * The chosen battlefield is stored on ChainItem.battlefieldChoice.
 * 170.11.a: "occupied" means it has a Unit present; "enemy"
 * means the Battlefield is controlled by an opponent (740.1.b). The card-side
 * restriction runs for enumeration, validation and the resolution guard alike.
 * 440.2/187.1/184.1: three 1-Might Recruit tokens are created directly at the
 * chosen Battlefield, exhausted on entry.
 */
export const RallyForWar: CardDefinition & {
  battlefieldChoiceSpec: {
    isValid: (state: GameState, battlefieldIndex: number, controllerId: PlayerId) => boolean;
  };
} = {
  entityId: RALLY_FOR_WAR_ENTITY_ID,
  name: "Rally for War",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 3, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requiresBattlefieldChoice: true,
  battlefieldChoiceSpec: { isValid: occupiedEnemyBattlefield },
  requires: ["battlefield-choice", "token-create", "default-timing"],
  supportNotes: [],
  ruleBasis:
    "rad-007-167; 'Choose an occupied enemy battlefield. Play three 1 [M] " +
    "Recruit unit tokens there.' — 355.7 / 355.9.a (chosen battlefield zone, " +
    "ChainItem.battlefieldChoice, action alias " +
    "battlefieldIndex), 170.11.a (occupied = has a Unit), 740.1.b (enemy = an " +
    "opponent's controller), 440.2 (created directly at the named Battlefield), " +
    "187.1 (1-Might Recruit), 184.1 (exhausted entry).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const chosen = item.battlefieldChoice;
    if (!isBattlefieldIndex(ctx.state, chosen)) {
      ctx.log(
        `Rally for War: no valid battlefield choice (${String(chosen)}) — no tokens (355.8)`,
      );
      return;
    }
    if (!occupiedEnemyBattlefield(state, chosen, item.controllerId)) {
      ctx.log(
        `Rally for War: battlefield ${chosen} is not an occupied enemy battlefield — no tokens (170.11.a)`,
      );
      return;
    }
    const tokens = playTokens(state, {
      specId: "Recruit::base",
      controllerId: item.controllerId,
      location: chosen,
      count: RALLY_FOR_WAR_TOKEN_COUNT,
    });
    ctx.log(
      `Rally for War: played ${tokens.length} Recruit token(s) at battlefield ${chosen} (440.2 / 187.1)`,
    );
  },
};

// ─── 6. Pillaged Armory (rad-073-167) ──────────────────────

export const PILLAGED_ARMORY_ENTITY_ID = "Pillaged Armory::Gear";

/**
 * Gear, 1 Energy (Calm), non-equippable. Printed:
 *   "[Deploy] (Play this only to a battlefield. When an opponent holds here,
 *    kill this.)"
 *   "When you play this or when you conquer here, [Buff] a friendly unit."
 *
 * 830.1.a/830.1.b: Deploy is carried by the CardLookup keyword (Battlefield
 * play only; opponent-hold self-kill); a Gear has no Chain-resolve path.
 * 383.4.a.2: "when you play this" is the `played` Play Effect — a Deploy Gear
 * rests in `bf.deployGears` (830.1.b.3), which the completed-play event lookup
 * now also reads (see the module header). 473.2.a: "when you conquer here" is
 * the `conquered` Score ability, matched only when this Gear is present at the
 * Battlefield that Scored and its controller scored. 427.1.b: [Buff] gives one
 * +1 Might buff if the unit has none (buffs.ts::buffUnit, 823.1.b resource).
 */
export const PillagedArmory: CardDefinition = {
  entityId: PILLAGED_ARMORY_ENTITY_ID,
  name: "Pillaged Armory",
  cardType: "Gear",
  cost: { energy: 1, powerAmount: 0, powerDomain: "Calm" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Calm" },
    equippable: false,
  },
  targets: [],
  requires: ["gear", "deploy", "triggered-ability", "targeting", "buff"],
  supportNotes: [],
  ruleBasis:
    "rad-073-167; '[Deploy] When you play this or when you conquer here, " +
    "[Buff] a friendly unit.' — 830.1.a/830.1.b (Deploy), 383.4.a.2 (played " +
    "Play Effect; Deploy Gear rests in bf.deployGears per 830.1.b.3), 473.2.a " +
    "(conquer here), 427.1.b (one Buff counter if it has none), 823.1.b " +
    "(buff resource).",
  // Gear never resolves as a Chain item; both halves are triggered abilities.
  resolve: () => {
    throw new Error(
      "Pillaged Armory::Gear has no chain-resolve path (Gear; Deploy is off-chain)",
    );
  },
  triggeredAbilities: [
    {
      when: "played",
      targets: [friendlyUnitTriggerTarget],
      ruleBasis:
        "rad-073-167 — 'When you play this, [Buff] a friendly unit.' " +
        "(383.4.a.2, 403.2, 427.1.b)",
      resolve: (ctx: ResolveContext) => {
        buffFriendlyUnitFor(ctx, "Pillaged Armory");
      },
    },
    {
      when: "conquered",
      targets: [friendlyUnitTriggerTarget],
      ruleBasis:
        "rad-073-167 — 'When you conquer here, [Buff] a friendly unit.' " +
        "(473.2.a, 383.4.c.2, 403.2, 427.1.b)",
      resolve: (ctx: ResolveContext) => {
        buffFriendlyUnitFor(ctx, "Pillaged Armory");
      },
    },
  ],
};

/** Shared [Buff] instruction for both Pillaged Armory halves. */
function buffFriendlyUnitFor(ctx: ResolveContext, cardName: string): void {
  const targetId = ctx.item.targetInstanceIds[0];
  const unit = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
  if (
    unit === undefined ||
    unit.controllerId !== ctx.item.controllerId
  ) {
    ctx.log(`${cardName}: target mistargeted — Buff ignored (359.3.e.5)`);
    return;
  }
  const buffed = buffUnit(ctx.state, unit.instanceId, appliedByItem(ctx.item));
  ctx.log(
    buffed
      ? `${cardName}: buffed ${unit.instanceId} (+1 Might; 427.1.b)`
      : `${cardName}: ${unit.instanceId} already has a buff — no additional buff (427.1.b.1)`,
  );
}

// ─── 7. Concert Poster (rad-116-167) ───────────────────────

export const CONCERT_POSTER_ENTITY_ID = "Concert Poster::Gear";

/**
 * Gear, 1 Energy (Order), non-equippable. Printed:
 *   "[Deploy]"
 *   "When you play this or when you conquer here, you may pay [1] to play a
 *    1 [M] Recruit unit token to your base."
 *
 * Deploy and the two trigger points are identical to Pillaged Armory's.
 * 403.1.b.1/405.1: "you may pay [1]" is an optional ability base cost, declared
 * as `cost: { energy: 1 }`; the trigger stays Pending until `chooseTriggerCost`
 * pays or declines (a decline removes the item without creating a token).
 * 440.2/187.1/184.1: the paid Recruit is created directly in the controller's
 * Base, exhausted.
 */
export const ConcertPoster: CardDefinition = {
  entityId: CONCERT_POSTER_ENTITY_ID,
  name: "Concert Poster",
  cardType: "Gear",
  cost: { energy: 1, powerAmount: 0, powerDomain: "Order" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Order" },
    equippable: false,
  },
  targets: [],
  requires: ["gear", "deploy", "triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "rad-116-167; '[Deploy] When you play this or when you conquer here, you " +
    "may pay [1] to play a 1 [M] Recruit unit token to your base.' — " +
    "830.1.a/830.1.b (Deploy), 383.4.a.2 (played Play Effect; Deploy Gear " +
    "rests in bf.deployGears per 830.1.b.3), 473.2.a (conquer here), " +
    "403.1.b.1/405.1 (optional [1] ability cost), 440.2/187.1/184.1 (Recruit " +
    "token to Base, exhausted).",
  resolve: () => {
    throw new Error(
      "Concert Poster::Gear has no chain-resolve path (Gear; Deploy is off-chain)",
    );
  },
  triggeredAbilities: [
    {
      when: "played",
      cost: { energy: 1, powerAmount: 0, powerDomain: "Universal" },
      ruleBasis:
        "rad-116-167 — 'When you play this, you may pay [1] to play a 1 [M] " +
        "Recruit unit token to your base.' (383.4.a.2, 403.1.b.1/405.1, 440.2)",
      resolve: (ctx: ResolveContext) => {
        playRecruitToBaseFor(ctx, "Concert Poster");
      },
    },
    {
      when: "conquered",
      cost: { energy: 1, powerAmount: 0, powerDomain: "Universal" },
      ruleBasis:
        "rad-116-167 — 'When you conquer here, you may pay [1] to play a 1 [M] " +
        "Recruit unit token to your base.' (473.2.a, 403.1.b.1/405.1, 440.2)",
      resolve: (ctx: ResolveContext) => {
        playRecruitToBaseFor(ctx, "Concert Poster");
      },
    },
  ],
};

/** Shared paid instruction for both Concert Poster halves. */
function playRecruitToBaseFor(ctx: ResolveContext, cardName: string): void {
  const token = playToken(ctx.state, {
    specId: "Recruit::base",
    controllerId: ctx.item.controllerId,
    location: "base",
  });
  ctx.log(
    `${cardName}: paid [1] — played ${token.entityId} ${token.instanceId} in p${ctx.item.controllerId} Base (440.2 / 187.1)`,
  );
}

// ─── 8. Primordial Roar (rad-082-167) ──────────────────────

export const PRIMORDIAL_ROAR_ENTITY_ID = "Primordial Roar::Spell";
export const PRIMORDIAL_ROAR_SHOW_OFF_CHOICE_ID = "primordial-roar-show-off";

/**
 * Spell, 4 Energy + 2 Power (Body). Printed:
 *   "[Show Off] a unit. (As you play this, you may reveal a unit from hand or
 *    pick a friendly unit.)"
 *   "If you showed off a unit, deal damage equal to that unit's Might to a
 *    unit."
 *
 * 832.1.c.2: the Show Off clause is a play-time choice (`showOffChoice`,
 * targetKind "unit"; hand or friendly board object per 832.1.b.1). 832.1.d.1
 * and the Radiance FAQ: the damage amount reads the LOCKED snapshot's Might —
 * `shownMight(record)` — so later changes to the shown object are ignored.
 * 832.1.c.1: "if you showed off" reads the locked records on the Chain item.
 * 355.9: the damage target is one unit, either player's; 418.6.a/418.6.b: the
 * spell is the source and its controller is responsible.
 */
export const PrimordialRoar: CardDefinition = {
  entityId: PRIMORDIAL_ROAR_ENTITY_ID,
  name: "Primordial Roar",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 4, powerAmount: 2, powerDomain: "Body" },
  targets: [anyBoardUnit],
  requires: ["show-off", "targeting", "damage", "deal-action", "default-timing"],
  supportNotes: [],
  playTimeChoices: [
    showOffChoice(PRIMORDIAL_ROAR_SHOW_OFF_CHOICE_ID, {
      targetKind: "unit",
      count: 1,
    }),
  ],
  ruleBasis:
    "rad-082-167; '[Show Off] a unit. If you showed off a unit, deal damage " +
    "equal to that unit's Might to a unit.' — 355.1/832.1.c.2 (play-time Show " +
    "Off), 832.1.b.1 (a unit from hand or a friendly board object), " +
    "832.1.c.1/832.1.d.1 + Radiance FAQ (locked snapshot Might; later changes " +
    "ignored), 355.9 (damage target), 418.6.a/418.6.b (spell source and " +
    "responsible player), 158.1 (instructions top to bottom).",
  resolve: (ctx: ResolveContext) => {
    if (!didShowOff(ctx.item)) {
      ctx.log("Primordial Roar: no unit was shown off — no damage (832.1.c.1)");
      return;
    }
    const record = showOffRecordsOf(ctx.item)[0];
    const amount = record === undefined ? null : shownMight(record);
    if (amount === null || amount <= 0) {
      ctx.log(
        "Primordial Roar: the shown unit has no positive Might — no damage (832.1.d.1)",
      );
      return;
    }
    const targetId = ctx.item.targetInstanceIds[0];
    const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
    if (targetId === undefined || target === undefined) {
      ctx.log("Primordial Roar: damage target mistargeted — damage ignored (359.3.e.5)");
      return;
    }
    dealDamage(ctx.state, {
      sourceObjectId: ctx.item.instanceId,
      sourceType: "spell",
      responsiblePlayerId: ctx.item.controllerId,
      targetUnitId: targetId,
      baseAmount: amount,
      damageProperties: {},
      originatingEffectId: ctx.item.entityId,
    });
    ctx.log(
      `Primordial Roar: dealt ${amount} to ${targetId} (shown unit ${record?.instanceId ?? "?"} locked Might; 832.1.d.1)`,
    );
  },
};

// ─── 9. Armored Tusker (rad-078-167) ───────────────────────

export const ARMORED_TUSKER_ENTITY_ID = "Armored Tusker::Unit";
/** Printed "[Shield 3]" (registered in `shield.ts` by the RAD opt-in). */
export const ARMORED_TUSKER_SHIELD = 3;

/**
 * Unit, 6 Energy + 1 Power (Body), Might 4. Printed:
 *   "[Shield 3] (+3 [M] while I'm a defender.)"
 *   "[Tank] (I must be assigned combat damage first.)"
 *   "When I move, you may deal damage equal to my [Shield] to a unit at a
 *    battlefield."
 *
 * [Shield 3] is the printed Shield Value (814.1.b.2) registered by the RAD
 * opt-in; [Tank] is the printed combat-assignment keyword (815.1). Both are
 * read from the instance's keyword list, so neither is declared as a
 * triggered ability. 383.1: "When I move" is the `moved` event (a Recall is
 * not a Move, 458.1). 383.3.a/403.1: "you may" makes the trigger optional and
 * the chosen unit is a target. 359.3.f.2: "my [Shield]" is evaluated when the
 * instruction executes, so the current Shield Value is used (814.2 sums
 * granted values too).
 */
export const ArmoredTusker: CardDefinition = {
  entityId: ARMORED_TUSKER_ENTITY_ID,
  name: "Armored Tusker",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  requires: ["shield", "tank", "triggered-ability", "targeting", "damage", "move"],
  supportNotes: [],
  ruleBasis:
    "rad-078-167; '[Shield 3] [Tank] When I move, you may deal damage equal to " +
    "my [Shield] to a unit at a battlefield.' — 814.1.b.2/814.1.c/814.2 " +
    "(printed Shield 3; defender-only Might; granted values sum), 815.1 " +
    "(Tank assignment priority), 383.1/383.4 (moved trigger; a Recall 458.1 " +
    "is not a Move), 383.3.a/403.1 (optional), 403.2/355.9.a.1 (target unit " +
    "at a battlefield), 359.3.f.2 (Shield read at execution), 418.6 " +
    "(damage source/responsibility).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "moved",
      optional: true,
      targets: [unitAtBattlefieldTriggerTarget],
      snapshotSourceObject: true,
      ruleBasis:
        "rad-078-167 — 'When I move, you may deal damage equal to my [Shield] " +
        "to a unit at a battlefield.' (383.1, 383.3.a, 403.2, 359.3.f.2)",
      resolve: (ctx: ResolveContext) => {
        const source = resolveBoardSourceUnit(ctx.state, ctx.item.instanceId, ctx.item.triggerSourceObjectKey);
        if (!source) {
          ctx.log("Armored Tusker: source is no longer a Unit — no damage (383.2.c.2)");
          return;
        }
        const amount = shieldValue(ctx.state, source);
        if (amount <= 0) {
          ctx.log("Armored Tusker: Shield Value is 0 — no damage (814.2)");
          return;
        }
        const targetId = ctx.item.targetInstanceIds[0];
        const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
        if (targetId === undefined || target === undefined || target.zone !== "battlefield") {
          ctx.log(
            "Armored Tusker: target mistargeted — no damage (359.3.e.5)",
          );
          return;
        }
        dealDamage(ctx.state, {
          sourceObjectId: ctx.item.instanceId,
          sourceType: "ability",
          responsiblePlayerId: ctx.item.controllerId,
          targetUnitId: targetId,
          baseAmount: amount,
          damageProperties: {},
          originatingEffectId: ctx.item.entityId,
        });
        ctx.log(
          `Armored Tusker: dealt ${amount} (its Shield Value) to ${targetId} (359.3.f.2)`,
        );
      },
    },
  ],
};

// ─── 10. Satchel Charge (rad-096-167) ──────────────────────

export const SATCHEL_CHARGE_ENTITY_ID = "Satchel Charge::Spell";

/**
 * Spell, 3 Energy + 1 Power (Chaos). Printed:
 *   "[Action] (Play on your turn or in showdowns.)"
 *   "Move a friendly unit, then play a Bomb gear token to a battlefield. (It
 *    has [Deploy]. When it dies, deal 2 to an enemy there and kill your other
 *    Bombs there.)"
 *
 * 159.2.a: Action timing. The Move is an EFFECT Move through
 * `moveUnitByEffect` (355.4; not a Standard Move 144 — it neither exhausts the
 * unit nor needs it ready). Its destination is a Relevant Choice made at play
 * time (`requiresMoveDestination`; 355.4.a forbids the current Location). The
 * Bomb's Battlefield is a second, independent Location choice
 * (`requiresBattlefieldChoice`, 355.10.d), so both choices ride on one
 * ChainItem; 440.2/184.1 create the `Bomb::base` Gear token there, exhausted.
 * 158.1: the two instructions are printed in order; "then" does not link the
 * second to the first, so a failed Move never suppresses the token.
 */
export const SatchelCharge: CardDefinition = {
  entityId: SATCHEL_CHARGE_ENTITY_ID,
  name: "Satchel Charge",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 3, powerAmount: 1, powerDomain: "Chaos" },
  targets: [friendlyBoardUnit],
  requiresMoveDestination: true,
  requiresBattlefieldChoice: true,
  requires: [
    "targeting",
    "move",
    "battlefield-choice",
    "token-create",
    "sequential-instructions",
    "action-timing",
    "power-payment",
  ],
  supportNotes: [],
  ruleBasis:
    "rad-096-167; '[Action] Move a friendly unit, then play a Bomb gear token " +
    "to a battlefield.' — 159.2.a (Action), 355.4/355.4.a (effect Move and " +
    "Move Destination), 355.10.d (Bomb's Battlefield Location choice), " +
    "440.2/184.1 (Bomb gear token at that Battlefield, exhausted entry), " +
    "158.1 (instructions in printed order; 'then' is not a linked 'if you " +
    "do'), 185.2/440.2 (played Gear token).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const unitId = item.targetInstanceIds[0];
    const unit = unitId === undefined ? undefined : boardUnit(state, unitId);
    const destination = item.moveDestination;

    if (unit === undefined || unit.controllerId !== item.controllerId) {
      ctx.log("Satchel Charge: move target mistargeted — move ignored (359.3.e.5)");
    } else if (destination === undefined) {
      ctx.log("Satchel Charge: no Move destination chosen — move ignored (355.4)");
    } else {
      const sameLocation =
        destination === "base"
          ? unit.zone === "base"
          : unit.zone === "battlefield" && unit.battlefieldIndex === destination;
      if (sameLocation) {
        ctx.log(
          `Satchel Charge: destination ${destination} is the current Location — move ignored (355.4.a)`,
        );
      } else {
        moveUnitByEffect(state, unit.instanceId, destination, "effectMove");
        ctx.log(
          `Satchel Charge: moved ${unit.instanceId} to ${destination === "base" ? "base" : `battlefield ${destination}`} (effect Move, 355.4)`,
        );
      }
    }

    const bombBattlefield = item.battlefieldChoice;
    if (!isBattlefieldIndex(ctx.state, bombBattlefield)) {
      ctx.log(
        `Satchel Charge: no valid battlefield choice (${String(bombBattlefield)}) — no Bomb (355.10.d)`,
      );
      return;
    }
    if (state.battlefields[bombBattlefield] === undefined) {
      ctx.log("Satchel Charge: chosen battlefield does not exist — no Bomb (355.10.d)");
      return;
    }
    const bomb = playToken(state, {
      specId: "Bomb::base",
      controllerId: item.controllerId,
      location: bombBattlefield,
    });
    if (!bomb) return;
    ctx.log(
      `Satchel Charge: played Bomb ${bomb.instanceId} at battlefield ${bombBattlefield} (440.2 / 184.1)`,
    );
  },
};

// ─── Batch 13 list (consumed by cards-rad.ts) ──────────────

export const R85_BATCH13_RAD_DEFINITIONS: readonly CardDefinition[] = [
  MysteriousChronomancer,
  Hush,
  ConsultTheHeavens,
  RaucousAnthem,
  RallyForWar,
  PillagedArmory,
  ConcertPoster,
  PrimordialRoar,
  ArmoredTusker,
  SatchelCharge,
];
