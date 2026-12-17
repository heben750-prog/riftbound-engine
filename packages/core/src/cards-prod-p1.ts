/**
 * P1 · 未注册卡生产试点（10 张单条款卡）— 真实产能测量批次。
 *
 * 每张卡按任务书规则处理：先核对 canonical rulesText 与现有引擎能力，缺机制则
 * BLOCKED_MECHANISM（不写定义、不伪造实现），能力对齐才写 CardDefinition 并注册。
 *
 * ── 逐张结论（证据见各条 file:line；ruleBasis 新增条目前缀 core-20261009:）──
 *
 *  REGISTERED
 *   - Annie Dark Child Starter::Legend (ogs-017-024) — "At the end of your turn, ready 2 runes."
 *   - Annie Dark Child::Legend (opp-017-024)         — 同文本，同实现。
 *     机制：endOfTurn 事件 + Legend Zone 源（triggers.ts collectLegendSourcedTriggers，
 *     sourceZone "legendZone"；END_OF_TURN 的 "your" 匹配在 triggers.ts 的 endOfTurn case）；
 *     resolve 调 resources.ts::readyRunes(player, 2)（416.1.b：只有 exhausted rune 能 Ready，
 *     不足 2 张则 Ready 现有的全部 exhausted rune）。无选择、无目标、无费用。
 *
 *  BLOCKED_MECHANISM（未注册，无定义）— 下列 Abandoned Hall 条目已由 BATTLEFIELD-FAMILY-1 解锁
 *   （cards-battlefield-family1.ts，routeToSpellPlayer）；本注释保留为该批次的历史记录。
 *   - Abandoned Hall::Battlefield — "When a player plays a spell, they may give a unit they
 *     control here +1 [M] this turn." 缺：由「打出法术的玩家」而非 Battlefield 控制者
 *     路由的 spellPlayed 战场触发。现有的按玩家路由仅 `firstDeathEachTurnPerPlayer`
 *     （carddefs.ts，仅服务 died 事件）。
 *   - Acceleration Gate::Spell — "Ready up to 4 units, gear, and/or runes." 缺：混合
 *     Unit/Gear/Rune 的 Ready 目标组；cards-completion-r1.ts:26 已明确记为 deferred。
 *   - Ahri Nine Tailed Fox::Legend — "When an enemy unit attacks a battlefield you control,
 *     give it -1 [M] this turn, to a minimum of 1 [M]." Legend-zone 的 attacked 触发可行
 *     （collectLegendSourcedTriggers），但 "give it" 需要攻击者 instanceId：`attacked` 队列
 *     条目不携带 eventSourceInstanceId（triggers.ts:1558-1562 只为 unitDied / moved 写入；
 *     types.ts:176+ TriggerQueueEntry）；GameState 的战斗记录只有 attackerId（玩家，types.ts:613）。
 *     需要 engine 改动（为 attacked 写入 eventSourceInstanceId），超出本任务允许的文件范围。
 *   - Ahri::Unit (rad) — "[Disarm] When you reduce the Might of an enemy unit here by 1 or
 *     more, give me +1 [M] this turn." Disarm 本身存在（disarm.ts），但不存在「Might 被降低」
 *     的 TriggerEvent（全仓无 mightReduced / reduced 事件种类）。
 *   - Altar of Blood::Battlefield — "If a unit here would die during combat, its controller
 *     may pay 3 rainbow runes to heal it instead." 现有死亡替换只有固定去向
 *     （cards-endless-riches.ts:229 的 banish）；缺「可选付费的死亡替换 + 治疗/横置/召回」
 *     的玩家决定窗口。
 *   - Altar of Memories::Gear (sfd) — "When a friendly unit dies, you may exhaust me to draw 1,
 *     then put a card from your hand on the top or bottom of your Main Deck." 死亡源与
 *     costWithinInstruction.exhaustSelf 存在（unitDied 为 source-OTHER 事件，triggers.ts:669），
 *     但「从手牌选一张并由所有者选顶/底」无 seam：top/bottom 的所有者选择仅有
 *     cards-deck-manipulation.ts（Keeper's Verdict）使用的单一 predictChoice 槽，且只服务于
 *     战场牌。
 *   - Assembly Rig::Gear (sfd) — "1 Energy + Fury, Recycle a unit from your trash, exhaust:
 *     Play a 3 Might Mech unit token to your base." 缺：Recycle 费用的卡牌类型过滤。
 *     activated.ts::costRecycleFromTrash 与 actions.ts::activatedRecycleCostError 只校验
 *     数量 / 重复 / 所有者 / 非 Rune（417.1.b），不校验 "unit"，会接受法术与装备 → 不忠实。
 *     另：任务书写 "to your battlefield"，canonical 原文为 "to your base"（以 canonical 为准，
 *     未写定义故未落地）。Mech::Unit 令牌存在（tokens.ts:348）。
 *
 *  SKIPPED（不属于机制阻塞，属于注册范围决定，未擅自改动）
 *   - Amateur Demolitionist::Unit (rad-001-167) — 已有实现 cards-r85-batch15.ts:127，
 *     但仅经 RAD opt-in 注册（cards-rad.ts 引入）。全局注册会改变 RAD 归属与 scope，需
 *     项目所有者决定；本批次不重复注册（重复注册会触发 registryScopeOf 的跨 scope 冲突）。
 */
import type { CardDefinition, ResolveContext, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { END_OF_TURN_TRIGGER_WHEN } from "./triggers.js";
import { readyRunes } from "./resources.js";

export const ANNIE_DARK_CHILD_STARTER_ENTITY_ID = "Annie Dark Child Starter::Legend";
export const ANNIE_DARK_CHILD_ENTITY_ID = "Annie Dark Child::Legend";

/**
 * "At the end of your turn, ready 2 runes." — the Legend's ability is evaluated from its
 * controller's Legend Zone (sourceZone "legendZone", 174.2.b / 384.2). "Your" is enforced by
 * the endOfTurn match in triggers.ts (event player == source controller).
 * 416.1.b: only exhausted runes can be readied; with fewer than 2 exhausted, ready what is
 * there (readyRunes returns the actual count). No choice, no target, no cost.
 */
function annieEndOfTurnAbility(): TriggeredAbilityDefinition {
  return {
    when: END_OF_TURN_TRIGGER_WHEN,
    sourceZone: "legendZone",
    ruleBasis:
      "ogs-017-024 / opp-017-024; 'At the end of your turn, ready 2 runes.' — 174.2.b / 384.2 " +
      "(Legend Zone source), 317.1 (Ending Step), 383.2.c, 416.1.b (only exhausted runes ready; " +
      "fewer than 2 exhausted readies those present)",
    resolve: (ctx: ResolveContext) => {
      const player = ctx.state.players[ctx.item.controllerId];
      const readied = readyRunes(player, 2);
      ctx.log(`Annie Dark Child: end of turn — player ${ctx.item.controllerId} readied ${readied} rune(s)`);
    },
  };
}

/** Annie Dark Child Starter — ogs-017-024 (Legend, Chaos + Fury). Legend-zone cards are typed "Other". */
export const AnnieDarkChildStarter: CardDefinition = {
  entityId: ANNIE_DARK_CHILD_STARTER_ENTITY_ID,
  name: "Annie Dark Child Starter",
  cardType: "Other",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["triggered-ability"],
  supportNotes: [],
  ruleBasis:
    "ogs-017-024; 'At the end of your turn, ready 2 runes.' — 174.2.b/384.2 (Legend Zone source), " +
    "317.1, 383.2.c, 416.1.b (core-20261009)",
  resolve: () => {},
  triggeredAbilities: [annieEndOfTurnAbility()],
};

/** Annie Dark Child — opp-017-024 (Promo Legend, Chaos + Fury). Same printed ability. */
export const AnnieDarkChild: CardDefinition = {
  entityId: ANNIE_DARK_CHILD_ENTITY_ID,
  name: "Annie Dark Child",
  cardType: "Other",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["triggered-ability"],
  supportNotes: [],
  ruleBasis:
    "opp-017-024; 'At the end of your turn, ready 2 runes.' — 174.2.b/384.2 (Legend Zone source), " +
    "317.1, 383.2.c, 416.1.b (core-20261009)",
  resolve: () => {},
  triggeredAbilities: [annieEndOfTurnAbility()],
};

/** Register the P1 pilot definitions (global scope). Idempotent. */
export function registerProdP1Definitions(): void {
  if (!hasCardDefinition(ANNIE_DARK_CHILD_STARTER_ENTITY_ID)) registerCard(AnnieDarkChildStarter);
  if (!hasCardDefinition(ANNIE_DARK_CHILD_ENTITY_ID)) registerCard(AnnieDarkChild);
}
