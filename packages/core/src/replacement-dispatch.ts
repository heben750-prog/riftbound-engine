/**
 * 通用替代效果分派器 — 规则 **369–370**（活动锁 Core Rules 2026-07-16；2026-10-09 同条号未变）。
 *
 * 为什么要有它
 * ------------
 * 在 R71 之前，唯一能替代死亡的实现是 `effects.ts::attemptDeathReplacement()` 里一段
 * **写死 Guardian Angel** 的分支：它按 `GUARDIAN_ANGEL_ENTITY_ID` 找 Gear、然后照着
 * 那张牌的效果硬编码"杀死它 → 治疗 → 横置 → 召回"。第二个替代效果无处可放，
 * 于是 `replacement-effect` 长期 BLOCKED。
 *
 * 本模块只做三件事，**不认识任何具体卡**：
 *   1. 定义一个最小事件形状 {@link PendingEvent}（369.1 / 370.1.a：一个 Game Action
 *      或状态变化产生的那个"时刻"）；
 *   2. 一张注册表 {@link registerReplacementEffect}（370.1：由能力自己声明适用条件）；
 *   3. 一个分派入口 {@link dispatchReplacementEffects}（370.1.a.1：替代成功 = 原事件
 *      没有发生，调用方据此跳过原路径）。
 *
 * R84 — 第二种事件：`trash-destination`
 * ------------------------------------
 * 367 / 369 说的是"替代效果作用于**事件 / 游戏动作**"，而 429.1 说"死亡就是
 * 从场上进入弃牌堆"。因此"would die"与"would go to trash"是**同一个事件**，
 * 不是 chained 的两段：一张牌要从某区域进弃牌堆的那一刻就是可替代的那一个
 * 事件，无论触发它的动作叫"击杀"还是"放逐/弃置"。
 *
 * 所以本片定义第二个事件种类 {@link TrashDestinationEvent}：卡牌即将从
 * `originZone` 进入 `trashPlayerId` 的弃牌堆。
 *
 * **NO_CONSUMER**：本片只做事件模型与分派器，不注册 Smite / Endless Riches，
 * 也不把任何生产路径的 trash 写入改接到这里（`effects.ts` 的写点保持原样）。
 * `dispatchTrashDestinationReplacement` 是一个显式入口，当前零调用者；
 * 它不是 dead code —— 它是后续卡牌接入的契约面（见
 *
 * 刻意不做的
 * ----------
 * - 不建"覆盖所有未来事件"的通用事件系统：只有 kill / trash-destination 两种，
 *   就只定义这两个。
 * - 不新增顶层 `GameState` 字段：事件与快照都是**每次调用的局部值**（暂停中的
 *   选择仍然落在既有的 `pendingReplacementChoice` 上，kind 只是放宽了取值域）。
 * - 370.2 的"选择语义"由 `pendingReplacementChoice` + `resolveReplacementChoice`
 *   承担：同一事件出现两个及以上适用效果时**不静默取第一个**，而是暂停等选择。
 */
import type { CardInstance, GameState, IncomingUnitEffect, PlayerId, ProposedEventDescriptor, UnitEffectChange, Zone } from "./types.js";
import { currentEffect } from "./effect-choices.js";
import type { DeathCause } from "./effects.js";
import { getCardDefinition } from "./carddefs.js";
import { baseUnitsControlledBy } from "./base-control.js";
import type { TokenReplacementAnswer, UnitTokenPlay } from "./types.js";

export interface ChannelEvent {
  readonly reason: "phase" | "effect";
  readonly playerId: PlayerId;
  readonly arrivalsExhausted: readonly boolean[];
}

export function replaceChannel(state: GameState, event: ChannelEvent): readonly boolean[] {
  if (!event.arrivalsExhausted.length) return event.arrivalsExhausted;
  const sources = [...baseUnitsControlledBy(state, event.playerId), ...state.battlefields.flatMap(field => field.units)];
  let originalCount = event.arrivalsExhausted.length;
  let extraExhausted = 0;
  for (const source of sources) {
    if (source.hidden) continue;
    const definition = getCardDefinition(source.entityId);
    if (event.reason === "phase" && source.zone === "battlefield" && definition?.channelPhaseCapAtBattlefield !== undefined) {
      originalCount = Math.min(originalCount, definition.channelPhaseCapAtBattlefield);
    }
    if (source.controllerId === event.playerId) extraExhausted += definition?.channelExtraExhausted ?? 0;
  }
  return event.arrivalsExhausted.slice(0, originalCount).concat(Array<boolean>(extraExhausted).fill(true));
}

/** 被替代的原始事件之一：一个永久物即将被杀死（370.1.a 的第一个例子）。 */
export interface KillEvent {
  readonly killerController?: PlayerId;
  readonly killingSpellController?: PlayerId;
  readonly kind: "kill";
  /** 即将被杀的永久物（替代生效时它必须仍然在场 —— 见 370.3 的"进入区域前"要求）。 */
  readonly card: CardInstance;
  /** 触发这次死亡的来源（审计 + 适用性判断用，不参与状态变更）。 */
  readonly cause: DeathCause;
  /** 死亡后要接收这张牌的玩家（正常路径写 trash 的目标）。 */
  readonly trashPlayerId: PlayerId;
  /**
   * 替代**之前**必须保留的快照：377.3 / 383.2.c.3.b 意义上的"来源信息"。
   * 一旦替代真的执行，卡牌可能已经离场（被治疗、被召回、被放逐），
   * 之后再读 `card.zone` / `controllerId` 就不再是死亡那一刻的值。
   */
  readonly snapshot: {
    readonly ownerId: PlayerId;
    readonly controllerId: PlayerId;
    readonly zone: "base" | "battlefield";
    readonly battlefieldIndex?: number;
  };
}

/**
 * R84 — 一张牌即将从 `originZone` 进入某个玩家的弃牌堆（367 / 369 / 429.1）。
 *
 * 与 {@link KillEvent} 的关系：**不是**先后两级。死亡 = 从场上进弃牌堆
 * （429.1），所以"would die"就是这个事件的一个特例；两者并列存在是为了让
 * 既有 kill 消费者（Guardian Angel / Soraka）不必改签名，新消费者（Smite /
 * Endless Riches，后续批次）可以只认"进坟场"这件事本身。
 *
 * `originZone` 记录事件发生**之前**卡牌所在的区域；它可以是 `base` /
 * `battlefield` / `hand` / `mainDeck` / `chain` 等任意非 trash 区域。
 * `snapshot` 保存替代生效前必须保留的来源信息（377.3 / 383.2.c.3.b）。
 */
export interface TrashDestinationEvent {
  readonly kind: "trash-destination";
  /** 即将进入弃牌堆的卡（替代生效时它必须**仍在** `originZone`）。 */
  readonly card: CardInstance;
  /** 事件发生前卡牌所在区域（不是即将进入的 trash）。 */
  readonly originZone: Zone;
  /** 触发这次移动的来源/原因（审计 + 适用性判断用，不参与状态变更）。 */
  readonly cause: PendingEventCause;
  /** 接收这张牌的玩家（正常路径写 trash 的目标）。 */
  readonly trashPlayerId: PlayerId;
  /**
   * 替代**之前**的快照：一旦替代真的执行，卡牌可能已经离场或被改写，
   * 之后再读 `card.zone` / `card.controllerId` 不再可信。
   */
  readonly snapshot: {
    readonly ownerId: PlayerId;
    readonly controllerId: PlayerId;
    readonly zone: Zone;
    readonly battlefieldIndex?: number;
  };
}

/**
 * 事件的"原因"标签。kill 事件用 `DeathCause`；trash-destination 还要能表达
 * 非死亡动作（banish / discard / mill），所以是两者并集，且保留 `string`
 * 兜底以兼容 `pendingReplacementChoice.cause: string` 的既有序列化。
 */
export type PendingEventCause = DeathCause | "banish" | "discard" | (string & {});

/**
 * INTERCEPT-1 — 369.1 / 370.1: an event that another effect **proposes** and
 * has not yet performed. `card` is the primary affected object (the first
 * target) so the existing paused-choice plumbing (372) keeps one anchor.
 *
 * The difference from kill / trash-destination is that nothing has happened
 * yet: the proposal is a plan. `replace()` substitutes the plan's outcome; the
 * caller sees `applied`/`pending` and skips the planned instruction.
 */
export interface ProposedEvent {
  readonly kind: "proposed-event";
  /** Primary affected object (targets[0]); must still be in the game when an interceptor applies. */
  readonly card: CardInstance;
  readonly proposal: ProposedEventDescriptor;
  recallInstanceIds?: readonly string[];
  readonly cause: PendingEventCause;
  readonly snapshot: {
    readonly ownerId: PlayerId;
    readonly controllerId: PlayerId;
    readonly zone: Zone;
    readonly battlefieldIndex?: number;
  };
}

/** 当前引擎支持的全部可替代事件。加事件种类时在这里扩，并新增对应入口。 */
export interface TokenPlayEvent {
  readonly kind: "token-play";
  readonly proposalId: string;
  readonly token: UnitTokenPlay;
  readonly applied: readonly Pick<TokenReplacementAnswer, "effectId" | "sourceKey">[];
  replacement?: UnitTokenPlay[];
  chosen?: Pick<TokenReplacementAnswer, "effectId" | "sourceKey">;
}

export type PendingEvent = KillEvent | TrashDestinationEvent | ProposedEvent | TokenPlayEvent | {
  readonly kind: "unit-effect";
  readonly card: CardInstance;
  readonly incoming: IncomingUnitEffect;
};

export function dispatchUnitEffect(state: GameState, card: CardInstance, change: UnitEffectChange): DispatchOutcome {
  const effect = currentEffect(state);
  if (!effect || (card.zone !== "base" && card.zone !== "battlefield")) return "none";
  return dispatchReplacementEffects(state, { kind: "unit-effect", card, incoming: { ...effect, ...change } });
}

/** 一个已注册的替代效果。 */
export interface ReplacementEffect {
  /** 稳定标识（审计/trace 用）。 */
  readonly id: string;
  /** 提供该效果的实体（卡/衍生物/规则）；只用于审计与错误信息，不参与分派。 */
  readonly sourceEntityId: string;
  /**
   * 370.1 / 370.1.a：这个效果此刻是否适用于该事件。
   * **必须只读**：分派器会在决定是否替代之前调用它，任何副作用都会污染状态。
   * 返回 false 时事件必须继续走正常路径（不得吞掉事件）。
   */
  appliesTo(state: GameState, event: PendingEvent): boolean;
  /**
   * 372 needs the candidates to be **identifiable individually**: two copies of
   * the same card are two different effects, and the player must be able to pick
   * which one applies. Each key names one source instance; the chosen key is
   * handed back to `replace()`. Absent = a single keyless candidate.
   */
  candidateKeys?(state: GameState, event: PendingEvent): string[];
  /**
   * 执行替代（370.1.a.1：替代一个事件 = 产生它的那个 Game Action 没有发生）。
   * 调用方会跳过原有的死亡路径，因此本函数必须**自己完成**全部替代后果
   * （例如 Guardian Angel 的"杀死它、治疗、横置、召回"）。
   */
  replace(state: GameState, event: PendingEvent, sourceKey?: string): void;
  /**
   * SETT-2 — "you may" replacement (e.g. Sett - The Boss: "you may pay … instead").
   * An optional effect that applies is NEVER auto-applied: the dispatcher always
   * opens the controller's choice (372) and adds {@link REPLACEMENT_DECLINE_EFFECT_ID}
   * as a candidate. Choosing the decline re-dispatches the event with optional
   * effects excluded (`declinedOptional`), so the event proceeds unless another,
   * non-optional replacement still applies.
   */
  readonly optional?: boolean;
  /** 357.2 / 369: a physical payer, separate from the replacement source. */
  readonly costKillFriendlyUnit?: true;
  /** Consume a limited use before killing the payer (which may be this source). */
  onPayKillCost?(state: GameState, event: KillEvent, sourceKey?: string): void;
  paymentChooser?(state: GameState, event: PendingEvent, sourceKey: string): PlayerId | undefined;
}

/** Id of the synthetic "decline an optional replacement" candidate (370.1 "may"). */
export const REPLACEMENT_DECLINE_EFFECT_ID = "replacement:decline-optional";

/** Options for {@link dispatchReplacementEffects}. */
export interface DispatchOptions {
  /** Set when the controller declined an optional replacement: optional effects are not offered again. */
  readonly declinedOptional?: boolean;
  readonly recordedCandidates?: NonNullable<GameState["pendingReplacementChoice"]>["candidates"];
}

const registry: ReplacementEffect[] = [];
const seen = new Set<string>();

/**
 * 注册一个替代效果（幂等：同 id 重复注册被忽略，避免多次 import 造成重复分派）。
 * 生产代码在模块加载时调用；测试可用 {@link resetReplacementEffectsForTests} 清理。
 */
export function registerReplacementEffect(effect: ReplacementEffect): void {
  if (seen.has(effect.id)) return;
  if (typeof effect.appliesTo !== "function" || typeof effect.replace !== "function") {
    throw new Error(`registerReplacementEffect: ${effect.id} must provide appliesTo/replace`);
  }
  seen.add(effect.id);
  registry.push(effect);
}

/** 已注册效果的只读快照（顺序 = 分派顺序）。 */
export function replacementEffects(): readonly ReplacementEffect[] {
  return registry;
}

/** **仅供测试**：清空注册表。生产路径永远不该调用它。 */
export function resetReplacementEffectsForTests(): void {
  registry.length = 0;
  seen.clear();
}

/**
 * 372：同一事件有多个替代效果适用时，**由"被作用对象的控制者"决定应用顺序**。
 * 372.1：若被作用的是玩家，由该玩家决定。372.2：不受控战场则由当前回合玩家决定。
 * 370.2：一个替代效果对同一事件只能应用一次；被替代后产生的新事件另算。
 *
 * 因此分派器有三种结果：
 *   - `none`    没有适用效果 → 调用方继续正常路径（绝不吞事件）；
 *   - `applied` 恰好一个适用效果 → 直接应用（无需选择）；
 *   - `pending` 多个适用效果 → 事件**暂停**，把候选与被作用对象的控制者记进
 *               `state.pendingReplacementChoice`，等 `chooseReplacementEffect`。
 *               "暂停"不是可选的：在玩家选定之前，那个永久物既没有死、也没有被
 *               替代，任何一步抢跑都会给出错误状态。
 */
export type DispatchOutcome = "applied" | "pending" | "none";

/**
 * 被作用对象当前的控制者（372）。
 * - kill：受影响的是永久物，取快照里的 controllerId；
 * - trash-destination：同样取快照 controllerId（若卡牌已无控制者则退回 ownerId，
 *   例如从手牌/牌库进坟场时的弃置）。
 * 372.1（受作用者是玩家）与 372.2（不受控战场）在当前事件集合里都退化为这一条。
 */
function chooserFor(event: PendingEvent): PlayerId {
  switch (event.kind) {
    case "token-play":
      return event.token.controllerId;
    case "unit-effect":
      return event.card.controllerId;
    case "kill":
      return event.snapshot.controllerId;
    case "trash-destination":
      return event.snapshot.controllerId ?? event.snapshot.ownerId;
    case "proposed-event":
      // 372: the controller of the affected object orders the interceptors.
      return event.snapshot.controllerId ?? event.snapshot.ownerId;
  }
}

/** 事件的稳定标识：同一事件被重复分派时据此去重（370.2 / cleanup 重复扫描）。 */
function eventKeyOf(event: PendingEvent): string {
  if (event.kind === "token-play") return event.proposalId;
  if (event.kind === "unit-effect") return `${event.incoming.outcome}:${event.card.instanceId}`;
  if (event.kind === "proposed-event") return `proposal:${event.proposal.proposalId}`;
  return event.kind === "kill"
    ? `kill:${event.card.instanceId}`
    : `trash-destination:${event.card.instanceId}:${event.originZone}`;
}

/**
 * True when this instance already has a replacement order waiting (active or
 * queued). Cleanup repeats until the board is stable, so the same lethal unit
 * can be re-examined several times in one pass — it must not be dispatched twice.
 *
 * `eventKind`/`originZone` narrow the match so a kill and a trash-destination
 * event on the same card are never mistaken for one another (they are distinct
 * events even though 429.1 makes "dead" a case of "goes to trash").
 */
export function isReplacementPendingFor(
  state: GameState,
  instanceId: string,
  eventKind?: NonNullable<GameState["pendingReplacementChoice"]>["kind"],
  originZone?: Zone,
): boolean {
  const matches = (entry: { kind: string; cardInstanceId: string; originZone?: Zone }): boolean => {
    if (entry.cardInstanceId !== instanceId) return false;
    if (eventKind !== undefined && entry.kind !== eventKind) return false;
    if (eventKind === "trash-destination" && originZone !== undefined && entry.originZone !== originZone) {
      return false;
    }
    return true;
  };
  const pending = state.pendingReplacementChoice;
  if (!pending) return false;
  if (matches(pending)) return true;
  return (pending.queue ?? []).some(matches);
}

export function dispatchReplacementEffects(
  state: GameState,
  event: PendingEvent,
  options: DispatchOptions = {},
): DispatchOutcome {
  const candidates: Array<{ effect: ReplacementEffect; key: string }> = [];
  for (const effect of registry) {
    const recorded = options.recordedCandidates?.filter(candidate => candidate.effectId === effect.id);
    if (recorded?.length === 0) continue;
    if (options.declinedOptional === true && effect.optional === true) continue;
    // 370.2: an interceptor already applied to this proposal cannot apply again —
    // not to it, nor to any event that replaced it.
    if (event.kind === "proposed-event" && proposalAlreadyIntercepted(state, event.proposal.proposalId, effect.id)) continue;
    if (!effect.appliesTo(state, event)) continue;
    const keys = effect.candidateKeys?.(state, event) ?? [""];
    for (const key of keys) {
      if (event.kind === "token-play" && event.applied.some(previous => previous.effectId === effect.id && previous.sourceKey === key)) continue;
      if (event.kind === "unit-effect" && event.incoming.outcome === "might-loss" &&
          event.incoming.applied?.some(previous => previous.effectId === effect.id && previous.sourceKey === key)) continue;
      if (!recorded || recorded.some(candidate => candidate.sourceKey === key)) candidates.push({ effect, key });
    }
  }
  if (candidates.length === 0) return "none";

  // SETT-2: an applicable optional ("may") replacement is never auto-applied —
  // the controller is asked, even when it is the only candidate.
  const optionalPresent = candidates.some(({ effect }) => effect.optional === true);
  if (candidates.length === 1 && !optionalPresent) {
    const only = candidates[0]!;
    if (event.kind === "token-play") event.chosen = { effectId: only.effect.id, sourceKey: only.key };
    only.effect.replace(state, event, only.key === "" ? undefined : only.key);
    recordProposalInterception(state, event, only.effect.id, only.key);
    return "applied";
  }

  // 372: two or more apply — the controller of the affected object orders them.
  const affected = chooserFor(event);
  const separatePayment = candidates.some(({ effect, key }) => {
    const payer = effect.paymentChooser?.(state, event, key);
    return payer !== undefined && payer !== affected;
  });
  const orderBeforePayment = separatePayment && candidates.length > 1;
  const only = candidates[0]!;
  const chooser = candidates.length === 1 ? only.effect.paymentChooser?.(state, event, only.key) ?? affected : affected;
  const candidatesView = [
    ...candidates.map(({ effect, key }) => ({
      effectId: effect.id,
      sourceEntityId: effect.sourceEntityId,
      sourceKey: key,
    })),
    ...(optionalPresent && !orderBeforePayment
      ? [{ effectId: REPLACEMENT_DECLINE_EFFECT_ID, sourceEntityId: "rule:369.1-may", sourceKey: "" }]
      : []),
  ];
  return offerReplacementChoice(state, {
    cardInstanceId: event.kind === "token-play" ? event.proposalId : event.card.instanceId,
    ...(event.kind === "token-play" ? { kind: event.kind, token: event.token } : event.kind === "unit-effect"
      ? { kind: event.kind, incoming: { ...event.incoming, chosenInstanceIds: [...event.incoming.chosenInstanceIds] } }
      : event.kind === "proposed-event"
        ? { kind: event.kind, proposal: { ...event.proposal, targetInstanceIds: [...event.proposal.targetInstanceIds] }, cause: event.cause }
        : { kind: event.kind, cause: event.cause, trashPlayerId: event.trashPlayerId }),
    chooser,
    candidates: candidatesView,
    ...(event.kind === "kill" && event.killerController !== undefined && { killerController: event.killerController }),
    ...(event.kind === "kill" && event.killingSpellController !== undefined && { killingSpellController: event.killingSpellController }),
    ...(orderBeforePayment && { orderBeforePayment: true }),
    ...(separatePayment && { affectedController: affected }),
    ...(event.kind === "trash-destination" ? { originZone: event.originZone } : {}),
  }, eventKeyOf(event));
}

export function offerReplacementChoice(state: GameState, choice: NonNullable<GameState["pendingReplacementChoice"]>, eventKey: string): "pending" {
  if (state.pendingReplacementChoice !== undefined) {
    // Same event dispatched twice (Cleanup repeats until stable): never enqueue
    // a duplicate — the event is already waiting for its own answer.
    if (
      choice.kind !== "unit-effect" && isReplacementPendingFor(
        state,
        choice.cardInstanceId,
        choice.kind,
        choice.originZone,
      )
    ) {
      return "pending";
    }
    // 373 (R74/T4): simultaneous events are handled ONE AT A TIME. Instead of
    // throwing, queue this event behind the open choice; it becomes active as
    // soon as the current one is resolved. Nothing is applied early and no
    // player loses their ordering right.
    const pending = state.pendingReplacementChoice;
    pending.queue = [...(pending.queue ?? []), choice];
    state.resolutionTraces.push(
      `replacement-choice-queued:${eventKey}:${choice.candidates.length} candidates;chooser=${choice.chooser} (373)`,
    );
    return "pending";
  }
  state.pendingReplacementChoice = choice;
  state.resolutionTraces.push(
    `replacement-choice-pending:${eventKey}:${choice.candidates.length} candidates;chooser=${choice.chooser} (372)`,
  );
  return "pending";
}

/**
 * R84 — 显式入口：一张牌即将从 `originZone` 进入 `trashPlayerId` 的弃牌堆。
 *
 * 367 / 369.1：替代效果作用于这个事件；429.1：死亡只是它的一个特例，所以
 * "would die"和"would go to trash"是同一个事件，调用方**不应**把 kill 与
 * trash-destination 串联成两级查询。
 *
 * **NO_CONSUMER（本片）**：没有任何生产路径调用它，注册表中也没有 Smite /
 * Endless Riches。返回值语义与 {@link dispatchReplacementEffects} 完全一致：
 * `none` = 事件未发生，调用方照常写 trash；`applied` / `pending` = 卡牌
 * **不得**进入 trash（`pending` 期间它既没被移走也没被替代，372）。
 */
export function dispatchTrashDestinationReplacement(
  state: GameState,
  card: CardInstance,
  originZone: Zone,
  cause: PendingEventCause,
  trashPlayerId: PlayerId,
): DispatchOutcome {
  if (originZone === "trash") {
    throw new Error(
      `dispatchTrashDestinationReplacement: card ${card.instanceId} is already in trash — originZone must be a non-trash zone`,
    );
  }
  return dispatchReplacementEffects(state, trashDestinationEventFor(card, originZone, cause, trashPlayerId));
}

/**
 * R86 / M7 — **只读预检**：这张牌进 `trashPlayerId` 弃牌堆的事件会不会让分派器
 * 暂停（372：候选 ≥ 2 → `pending`）。
 *
 * 为什么需要它
 * ------------
 * `dispatchReplacementEffects` 在候选 ≥ 2 时把事件塞进
 * `state.pendingReplacementChoice` 并**不执行任何替代、也不写 trash**。多张牌的
 * 批量指令（例如 Invert Timelines 的"每个玩家弃掉手牌"，`discard.ts::
 * discardHandEffect`）没有逐个回答选择窗口的表面，于是只有两条路：
 *   - 弃到一半才抛错 → 已经写进去的牌回不来（部分写入，状态被污染）；
 *   - 开跑之前先问清楚 → 一张都不写就抛错（原子失败）。
 * 本函数只提供第二条路所需的那一比特。
 *
 * **纯读**：与 `appliesTo` 同一纪律，绝不修改 state（不建暂停记录、不写 trace）。
 * 与真实分派共用同一份注册表与同一个 `candidateKeys` 计数，所以"预检说不会暂停"
 * 与"分派时真的没暂停"不会因为口径不同而分叉。
 *
 * @returns true 表示该事件一旦分派就会进入 `pending` 等待选择。
 */
export function trashDestinationWouldPause(
  state: GameState,
  card: CardInstance,
  originZone: Zone,
  cause: PendingEventCause,
  trashPlayerId: PlayerId,
): boolean {
  if (originZone === "trash") return false;
  const event = trashDestinationEventFor(card, originZone, cause, trashPlayerId);
  let candidates = 0;
  for (const effect of registry) {
    if (!effect.appliesTo(state, event)) continue;
    // SETT-2: an applicable optional replacement always opens a choice.
    if (effect.optional === true) return true;
    const keys = effect.candidateKeys?.(state, event) ?? [""];
    candidates += keys.length;
    if (candidates >= 2) return true;
  }
  return false;
}

/**
 * 构造 trash-destination 事件并在**替代之前**抓取快照（与 `effects.ts` 的
 * `killEventFor` 同一纪律：替代执行后卡牌可能已经离开原区域）。
 */
export function trashDestinationEventFor(
  card: CardInstance,
  originZone: Zone,
  cause: PendingEventCause,
  trashPlayerId: PlayerId,
): TrashDestinationEvent {
  const zone: Zone = originZone;
  const boardZone = zone === "base" || zone === "battlefield" ? zone : undefined;
  return {
    kind: "trash-destination",
    card,
    originZone,
    cause,
    trashPlayerId,
    snapshot: {
      ownerId: card.ownerId,
      controllerId: card.controllerId,
      zone,
      ...(boardZone === "battlefield" && card.battlefieldIndex !== undefined
        ? { battlefieldIndex: card.battlefieldIndex }
        : {}),
    },
  };
}

/**
 * 370.2 — has this interceptor already substituted this proposal (or its replacement)?
 */
export function proposalAlreadyIntercepted(state: GameState, proposalId: string, effectId: string): boolean {
  return (state.proposalInterceptions ?? []).some(
    entry => entry.proposalId === proposalId && entry.effectId === effectId,
  );
}

/** 370.2 — record that an interceptor was applied to this proposal. */
export function recordProposalInterception(
  state: GameState,
  event: PendingEvent,
  effectId: string,
  sourceKey: string,
): void {
  if (event.kind !== "proposed-event") return;
  const entries = state.proposalInterceptions ?? (state.proposalInterceptions = []);
  if (entries.some(entry => entry.proposalId === event.proposal.proposalId && entry.effectId === effectId)) return;
  entries.push({ proposalId: event.proposal.proposalId, effectId, sourceKey,
    ...(event.recallInstanceIds && { recallInstanceIds: [...event.recallInstanceIds] }),
  });
  state.resolutionTraces.push(`proposal-intercepted:${event.proposal.proposalId}:${effectId} (370.2)`);
}

/**
 * INTERCEPT-1 — 369.1 / 370.1: explicit entry point for an effect that
 * **proposes** an event (e.g. "kill that unit", "deal 3 damage to it") before
 * performing it. The proposing caller asks whether a Replacement Effect
 * qualifies (369.1), and:
 *   - `none`    → no interceptor qualified: perform the original instruction;
 *   - `applied` → an interceptor substituted the outcome: the original MUST NOT happen (370.1.a.1);
 *   - `pending` → several qualified (372) and the affected controller is choosing;
 *                 while pending, the proposal has neither happened nor been replaced.
 *
 * No per-card logic lives here: matching is entirely `appliesTo`, substitution is
 * entirely `replace`, exactly like kill / trash-destination.
 */
export function dispatchProposedEventReplacement(
  state: GameState,
  card: CardInstance,
  proposal: ProposedEventDescriptor,
  cause: PendingEventCause = "proposal",
): DispatchOutcome {
  if (proposal.targetInstanceIds.length === 0) {
    throw new Error(`dispatchProposedEventReplacement: ${proposal.proposalId} has no targets — nothing to intercept`);
  }
  if (proposal.targetInstanceIds[0] !== card.instanceId) {
    throw new Error(
      `dispatchProposedEventReplacement: primary card ${card.instanceId} must be targets[0] (${proposal.targetInstanceIds[0]})`,
    );
  }
  const zone: Zone = card.zone;
  const boardZone = zone === "base" || zone === "battlefield" ? zone : undefined;
  const event: ProposedEvent = {
    kind: "proposed-event",
    card,
    proposal,
    cause,
    snapshot: {
      ownerId: card.ownerId,
      controllerId: card.controllerId,
      zone,
      ...(boardZone === "battlefield" && card.battlefieldIndex !== undefined
        ? { battlefieldIndex: card.battlefieldIndex }
        : {}),
    },
  };
  return dispatchReplacementEffects(state, event);
}
