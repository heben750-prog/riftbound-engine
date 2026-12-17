/**
 * F-D 族 · 全卡表生产 W1 — 已注册部分的定义与注册入口（任务书 20 张中的 6 张）。
 *
 * REGISTERED (6) — 每张卡的同形参照实现（file:line）写在对应定义的注释里：
 *   Sea Monkey::Unit            2E Body. "You may pay [1] as an additional cost to play me. When you play me,
 *                               if you paid the additional cost, buff me."
 *                               同形：cards-additional-cost.ts GustMonk（pay-energy optional + played 触发读
 *                               additionalCostPaid），去掉 banish 段，buff 自身（buffs.ts buffUnit，427.1.b）。
 *   Masa Crashing Thunder::Unit 4E Order. "You may pay [Order rune] as an additional cost to play me. When you play
 *                               me, if you paid the additional cost, [Stun] an enemy unit at a battlefield."
 *                               同形：cards-additional-cost.ts FrostcoatCub（pay-energy + powerDomain 的付费 +
 *                               played 触发）+ cards-prod-w3.ts Lost to the Sands / stun.ts stunUnit（424.1）。
 *   Pyke Dockside Butcher::Unit 3E Fury. "You may pay [Fury rune] as an additional cost to play me. When you play me,
 *                               if you paid the additional cost, ready me and give me +2 [M] this turn."
 *                               同形：cards-additional-cost.ts FrostcoatCub（付费形状）+ cards-prod-w3.ts Eclipse
 *                               Herald（readyUnit + modifyMight untilEndOfTurn）。
 *   Poppy Paragon::Unit         5E Body. "[Deflect] When you play me, if an opponent's score is within 3 points of
 *                               the Victory Score, ready me and gain 3 XP."
 *                               同形：victory.ts opponentScoreNearVictory（R85 batch32 Find Your Center 的同一判定）；
 *                               effects.ts addXpEffect（XP 增益）；readyUnit（cards-prod-w3.ts Eclipse Herald）。
 *   Oasis Raider::Unit          4E Fury. "If you control fewer runes than an opponent at the start of your Beginning
 *                               Phase, give me +2 [M] and [Ganking] this turn."
 *                               同形：cards-r78-tokens.ts Sprite Queen（beginningPhase 触发 + event.playerId 条件）；
 *                               effects.ts grantKeyword（untilEndOfTurn，参见 cards-auto-b4.ts Tank 授予）。
 *   Pakaa Protector::Unit       5E Calm. "When I move, reveal the top card of your Main Deck. If it's a unit, draw it.
 *                               Otherwise, put it in your trash and give me +2 [M] this turn."
 *                               同形：cards-move-reveal.ts Apprentice Smith（moved 触发 + revealFromDeck/closeDeckReveal
 *                               的 try/finally 结构）。分支改为「Unit 抽牌 / 否则入 Trash + 自身 +2」。
 *
 * BLOCKED (11) — 证据见 W1 报告：Zaun Punk（无「弃/杀友方 Gear」附加费用种类）、Hungry Wolf（无「本回合选过敌方
 * Unit」记录）、Revna the Lorekeeper / Forgotten Library（played 事件无「花费能量」事实）、Kayn Unleashed / Kayn
 * （未找到条件免伤同形）、Smoke and Mirrors / Azir Ascendant（无「互换两单位位置」原语）、Death from Below（击杀事件
 * 无「被杀单位的力量」快照 + 条件性从 Trash 打出，未找到同形）、Shadow Dash（cards-prod-mt.ts:212 既有 BLOCKED 证据）、
 * Hallowed Tomb（未找到「从 Trash 补充 Champion Zone」同形）。
 * DEFERRED (3) — 有同形种子，本批时间盒内未做: KhaZix（defend 事件 triggers.ts:423）、Sivir Ambitious /
 * Vi Piltover Enforcer（excessDamageAssignedAtLeast，cards-b3c-trigger-units.ts 同 seam）。
 *
 * Idempotent global registration: `registerProdFdAll()` is called from cards-real.ts (appended LAST).
 */
import type { CardDefinition, ResolveContext, TriggerTargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { addXpEffect, drawCards, findUnit, grantKeyword, modifyMight, moveCardToZone, readyUnit } from "./effects.js";
import { buffUnit } from "./buffs.js";
import { stunUnit } from "./stun.js";
import { opponentScoreNearVictory } from "./victory.js";
import { closeDeckReveal } from "./look-hand.js";
import { revealFromDeck } from "./reveal-from-deck.js";
import type { TriggerEvent } from "./triggers.js";
import type { GameState, PlayerId } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared helpers ──────────────────────────────────────────

/** A Unit on the Board (Base or Battlefield), 383.2.c.2 re-check. */
function boardUnitOf(state: GameState, instanceId: string) {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit) || unit.hidden) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

/**
 * "if you paid the additional cost" (383.2.a.1): the fact rides on the `played`
 * event and is present ONLY when the optional cost was actually paid.
 * Same reader as cards-additional-cost.ts gustMonkAdditionalCostPaid.
 */
function additionalCostPaidOnPlay(_state: GameState, _source: unknown, event?: TriggerEvent): boolean {
  return event !== undefined && "additionalCostPaid" in event && event.additionalCostPaid === true;
}

/** "an enemy unit at a battlefield" (403.2): chosen at finalization, re-checked at resolution. */
const enemyBattlefieldUnitTarget: TriggerTargetSpec = {
  targetKind: "object",
  description: "an enemy unit at a battlefield",
  countMin: 1,
  countMax: 1,
  sourceZones: ["board"],
  cardTypes: ["Unit"],
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnitOf(state, instanceId);
    return unit !== undefined && unit.zone === "battlefield" && unit.controllerId !== controllerId;
  },
};

// ─── Sea Monkey (Body Unit) ──────────────────────────────────

export const SEA_MONKEY_ENTITY_ID = "Sea Monkey::Unit";

/**
 * "You may pay [1] as an additional cost to play me. When you play me, if you
 * paid the additional cost, buff me." — 355.1.a / 356.4.f (optional cost),
 * 383.2.a.1 (paid-fact Condition), 427.1.b / 427.1.b.1 (Buff, no stacking).
 */
export const SeaMonkey: CardDefinition = {
  entityId: SEA_MONKEY_ENTITY_ID,
  name: "Sea Monkey",
  cardType: "Unit",
  cost: {
    energy: 2,
    powerAmount: 0,
    powerDomain: "Body",
    additionalCost: { kind: "pay-energy", amount: 1, optional: true },
  },
  targets: [],
  requires: ["additional-cost", "triggered-ability", "buff"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: 'You may pay [1] as an additional cost to play me. When you play me, if you paid " +
    "the additional cost, buff me.' — 131.2/356.1, 355.1.a (optional additional cost), 383.2.a.1 " +
    "(paid-fact Condition), 427.1.b / 427.1.b.1 (Buff, no stacking).",
  resolve: () => {
    // A Unit runs no effect of its own when played.
  },
  triggeredAbilities: [
    {
      when: "played",
      condition: additionalCostPaidOnPlay,
      ruleBasis: "core-20261009: 'When you play me, if you paid the additional cost, buff me.' — 383.2.a.1, 427.1.b",
      resolve: (ctx: ResolveContext) => {
        const self = boardUnitOf(ctx.state, ctx.item.instanceId);
        if (self === undefined) {
          ctx.log("Sea Monkey: source is no longer a Board Unit — no effect (383.2.c.2)");
          return;
        }
        const gained = buffUnit(ctx.state, self.instanceId, {
          playerId: ctx.item.controllerId,
          instanceId: ctx.item.instanceId,
        });
        ctx.log(
          gained
            ? `Sea Monkey: buffed ${self.instanceId} (+1 [M]; 427.1.b)`
            : `Sea Monkey: ${self.instanceId} already buffed — no additional buff (427.1.b.1)`,
        );
      },
    },
  ],
};

// ─── Masa Crashing Thunder (Order Unit) ──────────────────────

export const MASA_CRASHING_THUNDER_ENTITY_ID = "Masa Crashing Thunder::Unit";

/**
 * "You may pay [Order rune] as an additional cost to play me. When you play me,
 * if you paid the additional cost, [Stun] an enemy unit at a battlefield."
 * Cost: `pay-energy` with powerDomain "Order" (Power from the Rune Pool, 131.2 /
 * 356.1; cards-additional-cost.ts FrostcoatCub is the same payment shape).
 * Effect: stunUnit (424.1) with the source as the stunner snapshot (383.3.a).
 */
export const MasaCrashingThunder: CardDefinition = {
  entityId: MASA_CRASHING_THUNDER_ENTITY_ID,
  name: "Masa, Crashing Thunder",
  cardType: "Unit",
  cost: {
    energy: 4,
    powerAmount: 0,
    powerDomain: "Order",
    additionalCost: { kind: "pay-energy", amount: 1, optional: true, powerDomain: "Order" },
  },
  targets: [],
  requires: ["additional-cost", "triggered-ability", "stun"],
  supportNotes: [],
  ruleBasis:
    "ven-120-166; 'You may pay [Order rune] as an additional cost to play me. When you play me, if you paid " +
    "the additional cost, [Stun] an enemy unit at a battlefield.' — 355.1.a, 383.2.a.1, 403.2 (target at " +
    "finalization), 424.1 (Stun), 383.3.a (stunner snapshot).",
  resolve: () => {
    // A Unit runs no effect of its own when played.
  },
  triggeredAbilities: [
    {
      when: "played",
      condition: additionalCostPaidOnPlay,
      targets: [enemyBattlefieldUnitTarget],
      ruleBasis: "ven-120-166; 383.2.a.1 (paid-fact Condition), 403.2 (target), 424.1 (Stun)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const targetId = item.targetInstanceIds[0];
        const unit = targetId === undefined ? undefined : boardUnitOf(state, targetId);
        if (unit === undefined || unit.zone !== "battlefield" || unit.controllerId === item.controllerId) {
          ctx.log(`Masa Crashing Thunder: target ${String(targetId)} is not an enemy battlefield unit — no effect (359.3.e.5)`);
          return;
        }
        const newlyStunned = stunUnit(state, unit.instanceId, {
          playerId: item.controllerId,
          instanceId: item.instanceId,
        });
        ctx.log(
          newlyStunned
            ? `Masa Crashing Thunder: stunned ${unit.instanceId} (424.1)`
            : `Masa Crashing Thunder: ${unit.instanceId} already Stunned (423.1.a.1)`,
        );
      },
    },
  ],
};

// ─── Pyke Dockside Butcher (Fury Champion Unit) ──────────────

export const PYKE_DOCKSIDE_BUTCHER_ENTITY_ID = "Pyke Dockside Butcher::Unit";

/**
 * "[Hidden] [Ganking] You may pay [Fury rune] as an additional cost to play me.
 * When you play me, if you paid the additional cost, ready me and give me +2
 * [M] this turn." — [Hidden] / [Ganking] are card-data keywords (global engine
 * handling); the paid branch is the played-trigger below.
 */
export const PykeDockside: CardDefinition = {
  entityId: PYKE_DOCKSIDE_BUTCHER_ENTITY_ID,
  name: "Pyke, Dockside Butcher",
  cardType: "Unit",
  cost: {
    energy: 3,
    powerAmount: 0,
    powerDomain: "Fury",
    additionalCost: { kind: "pay-energy", amount: 1, optional: true, powerDomain: "Fury" },
  },
  targets: [],
  requires: ["additional-cost", "triggered-ability", "ready", "temporary-modifier", "turn-expiration", "hidden", "ganking"],
  supportNotes: [],
  ruleBasis:
    "unl (Pyke Dockside Butcher); 'When you play me, if you paid the additional cost, ready me and give me +2 " +
    "[M] this turn.' — 131.2/356.1, 383.2.a.1 (paid-fact Condition), 416.1 (Ready), 143.2.c / 317.2.c (+2 [M] " +
    "this turn), 383.2.c.2 (source must remain a Board Unit).",
  resolve: () => {
    // A Unit runs no effect of its own when played.
  },
  triggeredAbilities: [
    {
      when: "played",
      condition: additionalCostPaidOnPlay,
      ruleBasis: "383.2.a.1; 416.1 (Ready); 143.2.c (+2 [M] untilEndOfTurn)",
      capturePaymentReceipt: true,
      resolve: (ctx: ResolveContext) => {
        const self = boardUnitOf(ctx.state, ctx.item.instanceId);
        if (self === undefined) {
          ctx.log("Pyke Dockside Butcher: source is no longer a Board Unit — no effect (383.2.c.2)");
          return;
        }
        readyUnit(ctx.state, self.instanceId);
        modifyMight(ctx.state, self.instanceId, 2, "untilEndOfTurn", PYKE_DOCKSIDE_BUTCHER_ENTITY_ID, ctx.item.instanceId);
        ctx.log(`Pyke Dockside Butcher: readied and +2 [M] this turn (143.2.c)`);
      },
    },
  ],
};

// ─── Poppy Paragon (Body Champion Unit) ──────────────────────

export const POPPY_PARAGON_ENTITY_ID = "Poppy Paragon::Unit";

/**
 * "[Deflect] When you play me, if an opponent's score is within 3 points of the
 * Victory Score, ready me and gain 3 XP." — the Condition is the shared
 * `opponentScoreNearVictory` read (victory.ts; R85 batch32 "within N points").
 * XP gain: addXpEffect. Deflect is a card-data keyword (global engine handling).
 */
export const PoppyParagon: CardDefinition = {
  entityId: POPPY_PARAGON_ENTITY_ID,
  name: "Poppy Paragon",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "ready", "xp", "deflect"],
  supportNotes: [],
  ruleBasis:
    "'[Deflect] When you play me, if an opponent's score is within 3 points of the Victory Score, ready me " +
    "and gain 3 XP.' — 383.2.a.1 (Condition), 487.3 (Victory Score), 416.1 (Ready), XP gain (addXpEffect).",
  resolve: () => {
    // A Unit runs no effect of its own when played.
  },
  triggeredAbilities: [
    {
      when: "played",
      condition: (state, source, event) =>
        event !== undefined && event.kind === "played" && opponentScoreNearVictory(state, source.controllerId, 3),
      ruleBasis: "383.2.a.1 (Condition: opponent within 3 of Victory Score); 416.1 (Ready); XP gain 3",
      resolve: (ctx: ResolveContext) => {
        const self = boardUnitOf(ctx.state, ctx.item.instanceId);
        if (self === undefined) {
          ctx.log("Poppy Paragon: source is no longer a Board Unit — no effect (383.2.c.2)");
          return;
        }
        readyUnit(ctx.state, self.instanceId);
        addXpEffect(ctx.state, ctx.item.controllerId, 3);
        ctx.log(`Poppy Paragon: readied and player ${ctx.item.controllerId} gained 3 XP`);
      },
    },
  ],
};

// ─── Oasis Raider (Fury Unit) ────────────────────────────────

export const OASIS_RAIDER_ENTITY_ID = "Oasis Raider::Unit";

/**
 * "If you control fewer runes than an opponent at the start of your Beginning
 * Phase, give me +2 [M] and [Ganking] this turn." — beginningPhase event
 * (315.2.a / 391.2), rune counts read from the live Rune Boards at the event.
 */
export const OasisRaider: CardDefinition = {
  entityId: OASIS_RAIDER_ENTITY_ID,
  name: "Oasis Raider",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["triggered-ability", "temporary-modifier", "turn-expiration", "ganking"],
  supportNotes: [],
  ruleBasis:
    "'If you control fewer runes than an opponent at the start of your Beginning Phase, give me +2 [M] and " +
    "[Ganking] this turn.' — 391.2 / 315.2.a (Beginning Phase event), 383.2.a.1 (Condition), 143.2.c (+2 [M] " +
    "untilEndOfTurn), Ganking grant (grantKeyword untilEndOfTurn).",
  resolve: () => {
    // A Unit runs no effect of its own unless its Beginning Phase trigger fires.
  },
  triggeredAbilities: [
    {
      when: "beginningPhase",
      condition: (state, source, event) =>
        event !== undefined &&
        event.kind === "beginningPhase" &&
        event.playerId === source.controllerId &&
        state.players.some(
          (p) => p.id !== source.controllerId && state.players[source.controllerId].runeBoard.length < p.runeBoard.length,
        ),
      ruleBasis: "391.2 / 315.2.a (your Beginning Phase), 383.2.a.1 (fewer runes than an opponent)",
      resolve: (ctx: ResolveContext) => {
        const self = boardUnitOf(ctx.state, ctx.item.instanceId);
        if (self === undefined) {
          ctx.log("Oasis Raider: source is no longer a Board Unit — no effect (383.2.c.2)");
          return;
        }
        modifyMight(ctx.state, self.instanceId, 2, "untilEndOfTurn", OASIS_RAIDER_ENTITY_ID, ctx.item.instanceId);
        grantKeyword(ctx.state, self.instanceId, "Ganking", "untilEndOfTurn", OASIS_RAIDER_ENTITY_ID, ctx.item.instanceId);
        ctx.log(`Oasis Raider: +2 [M] and [Ganking] this turn (143.2.c)`);
      },
    },
  ],
};

// ─── Pakaa Protector (Calm Unit) ─────────────────────────────

export const PAKAA_PROTECTOR_ENTITY_ID = "Pakaa Protector::Unit";

/**
 * "When I move, reveal the top card of your Main Deck. If it's a unit, draw it.
 * Otherwise, put it in your trash and give me +2 [M] this turn." — same
 * move-reveal shape as Apprentice Smith (cards-move-reveal.ts): a single-card
 * Reveal snapshot (425.1 / 425.3.a), closed in `finally` (425.1.a.3).
 */
export function resolvePakaaMove(ctx: ResolveContext, playerId: PlayerId): void {
  const { state } = ctx;
  const deck = state.players[playerId].mainDeck;
  const top = deck[deck.length - 1];
  if (top === undefined) {
    ctx.log(`Pakaa Protector: player ${playerId}'s Main Deck is empty — nothing revealed`);
    return;
  }
  const revealId = `pakaa-protector:${ctx.item.chainItemId}`;
  const record = revealFromDeck(state, {
    revealId,
    revealingPlayerId: playerId,
    ownerId: playerId,
    sourceEntityId: PAKAA_PROTECTOR_ENTITY_ID,
    zone: "mainDeck",
    cardInstanceIds: [top.instanceId],
  });
  try {
    if (!record.cardInstanceIds.length) return;
    if (top.cardType === "Unit") {
      // The revealed card IS the top card: the ordinary draw path (431), no extra RNG.
      drawCards(state, playerId, 1, ctx.rng);
      ctx.log(`Pakaa Protector: revealed unit ${top.instanceId} — drawn by player ${playerId}`);
    } else {
      // "put it in your trash" — the owner's Trash (108.2), not Recycle and not Burn.
      moveCardToZone(state, top, "trash");
      const self = boardUnitOf(state, ctx.item.instanceId);
      if (self !== undefined) {
        modifyMight(state, self.instanceId, 2, "untilEndOfTurn", PAKAA_PROTECTOR_ENTITY_ID, ctx.item.instanceId);
      }
      ctx.log(`Pakaa Protector: revealed non-unit ${top.instanceId} — put in trash; +2 [M] this turn (143.2.c)`);
    }
  } finally {
    // 425.1.a.3 / 424.1.a.3: the Reveal ends with the resolving ability.
    closeDeckReveal(state, revealId);
  }
}

export const PakaaProtector: CardDefinition = {
  entityId: PAKAA_PROTECTOR_ENTITY_ID,
  name: "Pakaa Protector",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "move", "reveal", "draw", "temporary-modifier", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "'When I move, reveal the top card of your Main Deck. If it's a unit, draw it. Otherwise, put it in your " +
    "trash and give me +2 [M] this turn.' — 383.4 (moved event; Recall is not a Move), 425.1/425.3.a (Reveal " +
    "snapshot), 425.1.a.3 (Reveal ends with the ability), 431 (draw), 108.2 (trash), 143.2.c (+2 [M] this turn).",
  resolve: () => {
    // A Unit is not a spell: its printed text is a Triggered Ability.
  },
  triggeredAbilities: [
    {
      when: "moved",
      ruleBasis: "383.4 — 'When I move, reveal the top card of your Main Deck. ...' (425.3.a, 431, 108.2)",
      resolve: (ctx: ResolveContext) => resolvePakaaMove(ctx, ctx.item.controllerId),
    },
  ],
};

// ─── Registration ────────────────────────────────────────────

const DEFINITIONS: readonly CardDefinition[] = Object.freeze([
  SeaMonkey,
  MasaCrashingThunder,
  PykeDockside,
  PoppyParagon,
  OasisRaider,
  PakaaProtector,
]);

/** The F-D W1 definitions this module registers (test + probe surface). */
export const PROD_FD_DEFINITIONS: readonly CardDefinition[] = DEFINITIONS;

/** Idempotent global registration (called from cards-real.ts, appended last). */
export function registerProdFdAll(): void {
  for (const definition of DEFINITIONS) {
    if (!hasCardDefinition(definition.entityId)) registerCard(definition);
  }
}
