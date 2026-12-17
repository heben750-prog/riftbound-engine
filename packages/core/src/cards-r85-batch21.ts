/**
 * GLOBALLY.
 *
 * PURE module: importing it registers nothing. `cards-real.ts` calls
 * `registerR85Batch21GlobalDefinitions()` next to the batch 17–20 calls, so all
 * ten definitions enter the ordinary registry and none is RAD-only.
 *
 * (pinned gallery: unl-039-219, sfd-016-221, sfd-172-221, ogn-017-298,
 * unl-149-219, ogn-030-298, ogn-028-298, ogn-015-298, unl-126-219, ogn-076-298),
 * never from the brief.
 *
 *  1. Soul Sword            灵剑        unl-039 Gear 1 Calm, Might Bonus 1,
 *                                       Equip [Calm].
 *  2. Recurve Bow           反曲弓      sfd-016 Gear 2 Fury, Might Bonus 0,
 *                                       Equip [Fury].
 *  3. Sacred Shears         圣剪        sfd-172 Gear 2 + 1 Order, Might Bonus 1,
 *                                       Equip [Order].
 *  4. Iron Ballista         铁弩炮      ogn-017 Gear 3 Fury; enters exhausted;
 *                                       "[E]: Deal 2 to a unit at a battlefield."
 *  5. Diana, No Longer Human 黛安娜     unl-149 Unit 4 + 1 Chaos / 3.
 *     "[Ambush] When you play a spell, give me +2 [M] this turn."
 *  6. Jinx, Demolitionist   金克丝      ogn-030 Unit 3 + 1 Fury / 4.
 *     "[Accelerate] [Assault 2] When you play me, discard 2."
 *  7. Draven, Showboat      德莱文      ogn-028 Unit 5 + 1 Fury / 3.
 *     "My Might is increased by your points."
 *  8. Captain Farron        法伦上尉    ogn-015 Unit 4 + 1 Fury / 5.
 *     "Other friendly units here have [Assault]."
 *  9. Megatusk              巨牙        unl-126 Unit 6 Chaos / 6.
 *     "Spend 3 XP: Give your units here [Ganking] this turn."
 * 10. Yasuo, Remorseful     亚索        ogn-076 Unit 6 + 2 Calm / 6.
 *     "When I attack, deal damage equal to my Might to an enemy unit here."
 *
 * Capability re-check (only two deliberately tiny helpers are introduced):
 *  - `mightPerPoint` (#7, effects.ts::effectiveMight + layers.ts): N × the
 *    controller's current score, derived on read.
 *  - `assaultAura.excludeSource` (#8): the existing static Assault aura skips
 *    its own source ("OTHER friendly units").
 *  - #1/#2/#3 reuse the existing `gear` block + `equip-attach`.
 *  - #4 reuses `entersExhausted` (gear-entry.ts) plus the existing activated
 *    ability `costExhaust` + target group + `dealDamage` (377.1/377.3, 418.6).
 *  - #5 reuses `spellPlayed` (383.4.a) + `modifyMight` ("this turn", 317.2.c);
 *    [Ambush] is the CardLookup keyword read by ambush.ts.
 *  - #6 reuses `accelerate.ts`, the printed [Assault 2] keyword list, and the
 *    played-trigger discard pause (423.1.a).
 *  - #9 reuses the activated `costXp` base cost (204.1.b) + `grantKeyword`
 *    ("Ganking" untilEndOfTurn).
 *  - #10 reuses the `attacked` trigger with the "enemy unit here" target spec
 *    plus `effectiveMight`/`dealDamage`.
 */
import type {
  CardDefinition,
  ResolveContext,
  TriggerTargetSpec,
} from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { accelerateCostOf, registerAccelerateCost } from "./accelerate.js";
import {
  activatedAbilitiesOf,
  registerActivatedAbilities,
} from "./activated.js";
import { beginDiscard, DiscardPauseSignal } from "./discard.js";
import {
  dealDamage,
  effectiveMight,
  findUnit,
  grantKeyword,
  modifyMight,
} from "./effects.js";
import type { GearEntryCardDefinition } from "./gear-entry.js";
import { combatDamageHere } from "./bearer-effects.js";
import { SPELL_PLAYED_TRIGGER_WHEN, findBoardInstance } from "./triggers.js";
import type { GameState, PlayerId } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared helpers ─────────────────────────────────────────

/** A face-up Unit on the Board (Base or Battlefield) — 355.9.a.1. */
function boardUnit(state: GameState, instanceId: string) {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/**
 * Effect targets of the activated ability currently resolving. The activated
 * resolution context does not carry them (timing.ts reads the Chain item), so
 * the Chain item is the single source, exactly as for the other activated
 * abilities already registered.
 */
function activatedChainTarget(state: GameState, instanceId: string): string | undefined {
  const item = [...state.chain].reverse().find(
    (candidate) => candidate.instanceId === instanceId && candidate.itemType === "activatedAbility",
  );
  return item?.targetInstanceIds?.[0];
}

/** "an enemy unit here" — 355.10.a; the source's own Battlefield. */
const enemyUnitHere: TriggerTargetSpec = {
  description: "an enemy unit here",
  countMin: 1,
  countMax: 1,
  sourceZones: ["battlefield"],
  scopeToSourceBattlefield: true,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId !== controllerId;
  },
};

// ─── 1. Soul Sword (unl-039-219) ────────────────────────────

export const SOUL_SWORD_ENTITY_ID = "Soul Sword::Gear";
export const SOUL_SWORD_MIGHT_BONUS = 1;

/**
 * 灵剑 — Gear (Equipment), 1 Energy (Calm), Might Bonus 1.
 *   "[Equip] [Calm]"
 */
export const SoulSword: CardDefinition = {
  entityId: SOUL_SWORD_ENTITY_ID,
  name: "Soul Sword",
  levelMight: [{ atLeast: 3, amount: 1 }],
  cardType: "Gear",
  cost: { energy: 1, powerAmount: 0, powerDomain: "Calm" },
  gear: {
    mightBonus: SOUL_SWORD_MIGHT_BONUS,
    equipCost: { energy: 0, powerAmount: 1, powerDomain: "Calm" },
  },
  targets: [],
  requires: ["gear", "gear-attach", "equip-attach", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "unl-039-219; '[Equip] [Calm]' — 818.1.c.2 (Equip ability), 137/150.2/" +
    "435.1.d (Might Bonus 1), 434/435 (Attach/Detach).",
  resolve: () => {},
};

// ─── 2. Recurve Bow (sfd-016-221) ───────────────────────────

export const RECURVE_BOW_ENTITY_ID = "Recurve Bow::Gear";
export const RECURVE_BOW_MIGHT_BONUS = 0;

/**
 * 反曲弓 — Gear (Equipment), 2 Energy (Fury), Might Bonus 0.
 *   "[Equip] [Fury]"
 */
export const RecurveBow: CardDefinition = {
  entityId: RECURVE_BOW_ENTITY_ID,
  name: "Recurve Bow",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Fury" },
  gear: {
    mightBonus: RECURVE_BOW_MIGHT_BONUS,
    equipCost: { energy: 0, powerAmount: 1, powerDomain: "Fury" },
  },
  triggeredAbilities: combatDamageHere(2),
  targets: [],
  requires: ["gear", "gear-attach", "equip-attach", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "sfd-016-221; '[Equip] [Fury]' — 818.1.c.2, 137/150.2/435.1.d (printed " +
    "Might Bonus 0 declared explicitly), 434/435.",
  resolve: () => {},
};

// ─── 3. Sacred Shears (sfd-172-221) ─────────────────────────

export const SACRED_SHEARS_ENTITY_ID = "Sacred Shears::Gear";
export const SACRED_SHEARS_MIGHT_BONUS = 1;

/**
 * 圣剪 — Gear (Equipment), 2 Energy + 1 Order Power, Might Bonus 1.
 *   "[Equip] [Order]"
 */
export const SacredShears: CardDefinition = {
  entityId: SACRED_SHEARS_ENTITY_ID,
  name: "Sacred Shears",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 1, powerDomain: "Order" },
  gear: {
    mightBonus: SACRED_SHEARS_MIGHT_BONUS,
    equipCost: { energy: 0, powerAmount: 1, powerDomain: "Order" },
  },
  targets: [],
  triggeredAbilities: [{
    when: "died", keyword: "deathknell", appendedToBearer: true,
    ruleBasis: "sfd-172-221; 136.2.c, 383, 414: the equipped unit has Deathknell — Draw 1.",
    effects: [{ op: "draw", count: 1 }],
  }],
  requires: ["gear", "gear-attach", "equip-attach", "power-payment", "deathknell", "draw"],
  supportNotes: [],
  ruleBasis:
    "sfd-172-221; '[Equip] [Order]' — 818.1.c.2, 137/150.2/435.1.d (Might " +
    "Bonus 1), 434/435, 808 (bearer Deathknell), 414 (draw).",
  resolve: () => {},
};

// ─── 4. Iron Ballista (ogn-017-298) ─────────────────────────

export const IRON_BALLISTA_ENTITY_ID = "Iron Ballista::Gear";
export const IRON_BALLISTA_DAMAGE = 2;

/**
 * 铁弩炮 — Gear, 3 Energy (Fury).
 *   "This enters exhausted.
 *    [E]: Deal 2 to a unit at a battlefield."
 *
 * 143.4 entry state is the existing `entersExhausted` declaration (applied by
 * actions.ts::applyPlayGear). 377.1/377.3: the [E] ability is an Activated
 * Ability paid on activation (203/203.1) and resolved through the Chain.
 * 355.9: the target is any Unit at a battlefield (Base excluded). 418.6:
 * damage flows through `dealDamage` with ability attribution.
 */
export const IronBallista: GearEntryCardDefinition = {
  entityId: IRON_BALLISTA_ENTITY_ID,
  name: "Iron Ballista",
  cardType: "Gear",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Fury" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Fury" },
    equippable: false,
  },
  targets: [],
  requires: ["gear", "exhaust", "damage", "deal-action", "activated-ability", "targeting"],
  entersExhausted: true,
  supportNotes: [],
  ruleBasis:
    "ogn-017-298; 'This enters exhausted. [E]: Deal 2 to a unit at a " +
    "battlefield.' — 143.4 + gear-entry.ts (printed entry-state replacement), " +
    "377.1/377.3 (Activated Ability on the Chain), 203/203.1 (cost before " +
    "effect), 143.3/416 (Exhaust cost), 355.9 (unit at a battlefield), " +
    "418.6.a/418.6.b (ability damage attribution).",
  resolve: () => {},
};

// ─── 5. Diana, No Longer Human (unl-149-219) ────────────────

export const DIANA_NO_LONGER_HUMAN_ENTITY_ID = "Diana No Longer Human::Unit";
export const DIANA_SPELL_MIGHT_BONUS = 2;

/**
 * 黛安娜, 不再为人 — Unit, 4 Energy + 1 Chaos Power, Might 3.
 *   "[Ambush] When you play a spell, give me +2 [M] this turn."
 *
 * [Ambush] is the printed CardLookup keyword read by ambush.ts (822.1.b /
 * 822.1.d). 383.4.a/P1: `spellPlayed` carries the caster as `playerId`;
 * 143.2.c/317.2.c: +2 Might until the Ending Phase for each completed spell.
 */
export const DianaNoLongerHuman: CardDefinition = {
  entityId: DIANA_NO_LONGER_HUMAN_ENTITY_ID,
  name: "Diana No Longer Human",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Chaos" },
  targets: [],
  requires: [
    "ambush",
    "triggered-ability",
    "temporary-modifier",
    "turn-expiration",
    "power-payment",
  ],
  supportNotes: [],
  ruleBasis:
    "unl-149-219; '[Ambush] When you play a spell, give me +2 [M] this turn.' " +
    "— 822.1.b/822.1.d (Ambush keyword), 383.4.a/P1 (spellPlayed, controller " +
    "condition), 143.2.c/317.2.c (+2 Might this turn).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: SPELL_PLAYED_TRIGGER_WHEN,
      condition: (_state, source, event) =>
        event?.kind === "spellPlayed" && event.playerId === source.controllerId,
      ruleBasis:
        "unl-149-219 — 'When you play a spell, give me +2 [M] this turn.' " +
        "(383.4.a/P1, 143.2.c/317.2.c)",
      resolve: (ctx: ResolveContext) => {
        // 383.2.c.2 — "me" is the source. If it has left the Board before this ability resolves, nothing to pump.
        if (findBoardInstance(ctx.state, ctx.item.instanceId) === undefined) {
          ctx.log("Diana No Longer Human: source left the Board — no +2 [M] (383.2.c.2)");
          return;
        }
        modifyMight(
          ctx.state,
          ctx.item.instanceId,
          DIANA_SPELL_MIGHT_BONUS,
          "untilEndOfTurn",
          DIANA_NO_LONGER_HUMAN_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(
          `Diana No Longer Human: controller played a spell — +${DIANA_SPELL_MIGHT_BONUS} [M] this turn (143.2.c)`,
        );
      },
    },
  ],
};

// ─── 6. Jinx, Demolitionist (ogn-030-298) ───────────────────

export const JINX_DEMOLITIONIST_ENTITY_ID = "Jinx Demolitionist::Unit";
export const JINX_DISCARD_COUNT = 2;
export const JINX_ACCELERATE = Object.freeze({
  energy: 1,
  powerDomain: "Fury",
});

/**
 * 金克丝, 爆破专家 — Unit, 3 Energy + 1 Fury Power, Might 4.
 *   "[Accelerate] [Assault 2] When you play me, discard 2."
 *
 * [Accelerate] is the shared optional additional cost (accelerate.ts).
 * [Assault 2] is the printed keyword read by effects.ts::assaultValue.
 * 383.4.a.2/423.1.a: the play trigger pauses for the controller's discard
 * choice; 423.4 clamps to the hand and an empty hand ignores the instruction.
 */
export const JinxDemolitionist: CardDefinition = {
  entityId: JINX_DEMOLITIONIST_ENTITY_ID,
  name: "Jinx Demolitionist",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requires: [
    "accelerate",
    "assault",
    "triggered-ability",
    "discard",
    "power-payment",
  ],
  supportNotes: [],
  ruleBasis:
    "ogn-030-298; '[Accelerate] [Assault 2] When you play me, discard 2.' — " +
    "355.1.a/356.1 (Accelerate), 807.1.b/807.2 (printed Assault 2 read from " +
    "CardLookup), 383.4.a.2 (Play Effect), 423.1.a (the player chooses from " +
    "their own hand), 423.4 (clamped to hand; empty hand ignores).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "ogn-030-298 — 'When you play me, discard 2.' (383.4.a.2, 423.1.a, " +
        "423.4)",
      resolve: (ctx: ResolveContext) => {
        const item = ctx.item;
        if (item.discardAnswered === true) return;
        if (beginDiscard(ctx.state, item.chainItemId, item.controllerId, JINX_DISCARD_COUNT)) {
          ctx.log(
            `Jinx Demolitionist: player ${item.controllerId} must discard ${JINX_DISCARD_COUNT} (423.1.a)`,
          );
          throw new DiscardPauseSignal();
        }
        ctx.log("Jinx Demolitionist: hand too small — discard ignored (423.4)");
      },
    },
  ],
};

// ─── 7. Draven, Showboat (ogn-028-298) ──────────────────────

export const DRAVEN_SHOWBOAT_ENTITY_ID = "Draven Showboat::Unit";
export const DRAVEN_MIGHT_PER_POINT = 1;

/**
 * 德莱文, 爱现 — Unit, 5 Energy + 1 Fury Power, Might 3.
 *   "My Might is increased by your points."
 *
 * Derived on every `effectiveMight` read as `mightPerPoint` × the controller's
 * current `PlayerState.points` (143.2.c); never cached, so scoring and losing
 * points are reflected immediately.
 */
export const DravenShowboat: CardDefinition = {
  entityId: DRAVEN_SHOWBOAT_ENTITY_ID,
  name: "Draven Showboat",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  mightPerPoint: DRAVEN_MIGHT_PER_POINT,
  requires: ["continuous-effect", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-028-298; 'My Might is increased by your points.' — 143.2.c (Might " +
    "modifier), 812.1/812.2 (static ability continuously active), " +
    "`mightPerPoint` derived live from PlayerState.points.",
  resolve: () => {},
};

// ─── 8. Captain Farron (ogn-015-298) ────────────────────────

export const CAPTAIN_FARRON_ENTITY_ID = "Captain Farron::Unit";
export const CAPTAIN_FARRON_ASSAULT = 1;

/**
 * 法伦上尉 — Unit, 4 Energy + 1 Fury Power, Might 5.
 *   "Other friendly units here have [Assault]."
 *
 * The existing static `assaultAura` (807.1.b/807.2), with `excludeSource: true`
 * so the printed "OTHER" never buffs Captain Farron himself. Read live by
 * effects.ts::assaultValue; never written to `modifiers`.
 */
export const CaptainFarron: CardDefinition = {
  entityId: CAPTAIN_FARRON_ENTITY_ID,
  name: "Captain Farron",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  assaultAura: {
    amount: CAPTAIN_FARRON_ASSAULT,
    scope: "friendlyUnitsAtSourceBattlefield",
    excludeSource: true,
  },
  requires: ["assault", "continuous-effect", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-015-298; 'Other friendly units here have [Assault].' — 807.1.b.3 " +
    "(omitted Assault X = 1), 807.2 (Assault Value sums), 812.1/812.2 " +
    "(continuous static ability), 355.10.a ('here' = the source's " +
    "Battlefield), `assaultAura.excludeSource` for the printed 'Other'.",
  resolve: () => {},
};

// ─── 9. Megatusk (unl-126-219) ──────────────────────────────

export const MEGATUSK_ENTITY_ID = "Megatusk::Unit";
export const MEGATUSK_XP_COST = 3;

/**
 * 巨牙 — Unit, 6 Energy (Chaos), Might 6.
 *   "Spend 3 XP: Give your units here [Ganking] this turn."
 *
 * 204.1.b/730.2: "Spend 3 XP" is an activated base cost (`costXp`), paid on
 * activation. "Your units here" is the source's own location; 810/144.4.c:
 * Ganking is granted through `grantKeyword` for the turn (317.2.c).
 */
export const Megatusk: CardDefinition = {
  entityId: MEGATUSK_ENTITY_ID,
  name: "Megatusk",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: [
    "activated-ability",
    "xp",
    "ganking",
    "turn-expiration",
  ],
  supportNotes: [],
  ruleBasis:
    "unl-126-219; 'Spend 3 XP: Give your units here [Ganking] this turn.' — " +
    "377.1/377.3 (Activated Ability), 204.1.b/730.2 (XP base cost), 203/203.1 " +
    "(cost before effect), 810/144.4.c (Ganking grant), 317.2.c (this turn).",
  resolve: () => {},
};

/** Units the controller has at the source's location ("your units here"). */
function friendlyUnitsAtSource(state: GameState, playerId: PlayerId, sourceInstanceId: string) {
  const source = findUnit(state, sourceInstanceId);
  if (source === undefined) return [];
  const out = [];
  if (source.zone === "battlefield" && source.battlefieldIndex !== undefined) {
    const bf = state.battlefields[source.battlefieldIndex];
    if (bf === undefined) return [];
    for (const unit of bf.units) {
      if (unit.controllerId === playerId && isUnitInstance(unit) && !unit.hidden) {
        out.push(unit);
      }
    }
    return out;
  }
  if (source.zone === "base") {
    for (const card of state.players[playerId].base) {
      if (card.controllerId === playerId && isUnitInstance(card) && !card.hidden) {
        out.push(card);
      }
    }
  }
  return out;
}

// ─── 10. Yasuo, Remorseful (ogn-076-298) ────────────────────

export const YASUO_REMOREFUL_ENTITY_ID = "Yasuo Remorseful::Unit";

/**
 * 亚索, 悔恨 — Unit, 6 Energy + 2 Calm Power, Might 6.
 *   "When I attack, deal damage equal to my Might to an enemy unit here."
 *
 * 383.4.b: the `attacked` event. 355.10.a: "here" is the source's Battlefield.
 * The amount is `effectiveMight` read at resolution (143.2.c — modifiers,
 * gear, Assault while attacking all count). 418.6: ability-attributed damage.
 */
export const YasuoRemorseful: CardDefinition = {
  entityId: YASUO_REMOREFUL_ENTITY_ID,
  name: "Yasuo Remorseful",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 2, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "targeting", "damage", "deal-action", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-076-298; 'When I attack, deal damage equal to my Might to an enemy " +
    "unit here.' — 383.4.b (attacked), 355.10.a ('here'), 143.2.c " +
    "(effective Might at resolution), 418.6.a/418.6.b (damage attribution).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "attacked",
      targets: [enemyUnitHere],
      ruleBasis:
        "ogn-076-298 — 'When I attack, deal damage equal to my Might to an " +
        "enemy unit here.' (383.4.b, 355.10.a, 143.2.c, 418.6)",
      resolve: (ctx: ResolveContext) => {
        const source = findUnit(ctx.state, ctx.item.instanceId);
        if (
          source === undefined ||
          source.zone !== "battlefield" ||
          source.battlefieldIndex === undefined
        ) {
          ctx.log("Yasuo Remorseful: source is not at a Battlefield — damage ignored (359.3.e.5)");
          return;
        }
        const targetId = ctx.item.targetInstanceIds[0];
        const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
        if (
          target === undefined ||
          target.controllerId === ctx.item.controllerId ||
          target.zone !== "battlefield" ||
          target.battlefieldIndex !== source.battlefieldIndex
        ) {
          ctx.log("Yasuo Remorseful: enemy target mistargeted — damage ignored (359.3.e.5)");
          return;
        }
        const amount = Math.max(0, effectiveMight(ctx.state, source));
        if (amount === 0) {
          ctx.log("Yasuo Remorseful: Might is 0 — no damage (143.2.b)");
          return;
        }
        dealDamage(ctx.state, {
          sourceObjectId: `${ctx.item.instanceId}#ability${ctx.item.triggerAbilityIndex ?? 0}`,
          sourceType: "ability",
          responsiblePlayerId: ctx.item.controllerId,
          targetUnitId: target.instanceId,
          baseAmount: amount,
          damageProperties: {},
          originatingEffectId: YASUO_REMOREFUL_ENTITY_ID,
        });
        ctx.log(
          `Yasuo Remorseful: dealt ${amount} to ${target.instanceId} (equal to its Might, 143.2.c)`,
        );
      },
    },
  ],
};

// ─── Batch 21 list ──────────────────────────────────────────

/** Ten legacy-pool cards, registered globally by cards-real.ts. */
export const R85_BATCH21_GLOBAL_DEFINITIONS: readonly CardDefinition[] = [
  SoulSword,
  RecurveBow,
  SacredShears,
  IronBallista,
  DianaNoLongerHuman,
  JinxDemolitionist,
  DravenShowboat,
  CaptainFarron,
  Megatusk,
  YasuoRemorseful,
];

/** Idempotent global registration (definitions + activated abilities + costs). */
export function registerR85Batch21GlobalDefinitions(): void {
  for (const def of R85_BATCH21_GLOBAL_DEFINITIONS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }

  // Iron Ballista — "[E]: Deal 2 to a unit at a battlefield."
  if (activatedAbilitiesOf(IRON_BALLISTA_ENTITY_ID).length === 0) {
    registerActivatedAbilities(IRON_BALLISTA_ENTITY_ID, [
      {
        costExhaust: true,
        targets: [{ kind: "unit", scope: "any", location: "battlefield" }],
        effectText: "[E]: Deal 2 to a unit at a battlefield.",
        resolve: (ctx) => {
          const targetId =
            ctx.targetInstanceIds?.[0] ?? activatedChainTarget(ctx.state, ctx.instanceId);
          const target = targetId === undefined ? undefined : findUnit(ctx.state, targetId);
          if (
            target === undefined ||
            !isUnitInstance(target) ||
            target.zone !== "battlefield" ||
            target.hidden
          ) {
            ctx.log("Iron Ballista: target mistargeted — no damage (359.3.e.5)");
            return;
          }
          dealDamage(ctx.state, {
            sourceObjectId: `${ctx.instanceId}#ability0`,
            sourceType: "ability",
            responsiblePlayerId: ctx.playerId,
            targetUnitId: target.instanceId,
            baseAmount: IRON_BALLISTA_DAMAGE,
            damageProperties: {},
            originatingEffectId: IRON_BALLISTA_ENTITY_ID,
          });
          ctx.log(
            `Iron Ballista: dealt ${IRON_BALLISTA_DAMAGE} to ${target.instanceId} (418.6)`,
          );
        },
      },
    ]);
  }

  // Megatusk — "Spend 3 XP: Give your units here [Ganking] this turn."
  if (activatedAbilitiesOf(MEGATUSK_ENTITY_ID).length === 0) {
    registerActivatedAbilities(MEGATUSK_ENTITY_ID, [
      {
        costXp: MEGATUSK_XP_COST,
        effectText: "Spend 3 XP: Give your units here [Ganking] this turn.",
        resolve: (ctx) => {
          const units = friendlyUnitsAtSource(ctx.state, ctx.playerId, ctx.instanceId);
          for (const unit of units) {
            grantKeyword(
              ctx.state,
              unit.instanceId,
              "Ganking",
              "untilEndOfTurn",
              MEGATUSK_ENTITY_ID,
              ctx.instanceId,
            );
          }
          ctx.log(
            `Megatusk: spent ${MEGATUSK_XP_COST} XP — ${units.length} unit(s) here gain [Ganking] this turn (810)`,
          );
        },
      },
    ]);
  }

  // Jinx, Demolitionist — printed [Accelerate] ([1] + one Fury rune).
  if (accelerateCostOf(JINX_DEMOLITIONIST_ENTITY_ID) === undefined) {
    registerAccelerateCost(JINX_DEMOLITIONIST_ENTITY_ID, JINX_ACCELERATE);
  }
}
