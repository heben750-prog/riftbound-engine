/**
 * Add Reaction 支付窗口 — 规则 **431.3**（Core Rules 2026-10-09；活动锁 2026-07-16 的同一条为 **430.3**）。
 *
 * 为什么需要这个模块
 * ------------------
 * 引擎从来不是"先攒资源再付钱"的模型：`payEnergy` 在付款那一刻现场横置 Rune 产 Energy，
 * `payPower` 先用池子再回收 Rune。于是"在付款过程中启动一个 Add 能力"在一局动作边界上
 * **没有落点** —— `activateAbility` 是一个独立动作，要求优先权窗口；而付款发生在
 * `playCard` / `activateAbility` 的**内部**。
 *
 * 规则原文（2026-10-09）：
 *   431.3  Activated abilities that Add resources and have the Reaction tag can be
 *          activated **at any time that spells or abilities require resources be paid**.
 *          Example: … After initiating that process, **in the Pay Costs step**, they may
 *          activate Add Reactions to add Energy or Power to pay costs.
 *   431.2.a Priority and Focus will not pass from Add abilities being finalized or
 *          resolving. **Any ongoing Task or step in the FEPR process is paused** while
 *          they are being finalized and while they are resolving.
 *   431.2  … finalize immediately when they are played, **even when handling tasks or
 *          during the resolution of spells and abilities**.
 *
 * 因此本实现把一次付款期间的 Add Reaction 建模为**同一次动作内、按声明顺序原子执行**的
 * 步骤：调用方先声明要启动哪些 Add 能力，引擎按序付款并立即结算（不产生 Chain 项、
 * 不传优先权/Focus），然后才付那张牌/那个能力的费用。
 * 这不是简化语义：431.2.a 明确"进行中的步骤被暂停、期间无人获得优先权"，而规则又禁止
 * 对 Add 能力作出反应（"Abilities that add resources can't be reacted to."），所以
 * **任何对手都无法在这些激活之间插入动作** —— 批式声明与逐个交互在可观测行为上等价。
 *
 * 来源范围（LEGEND-10，2026-11-20）：Board 永久物 **以及 Legend Zone 中的 Legend**
 * （`addReactionSourceOf`）。放行与否仍只由能力的印刷 Reaction 标签 + 即时应验
 * 决定（`isAddReactionSpec` / `addReactionError`），不因 Legend 身份无条件放行。
 *
 * **430.3**；本头注释及旧注释中的 "431.3" 与该原文编号不符（2026-07-16 版同一条的
 * 编号亦未找到核对项）。旧注释本批未改动，待 owner 裁定；新增注释统一引用 430.3。
 */
import type { CardInstance, GameState, PlayerId, AddReactionRequest } from "./types.js";
import { activatedEnergyDue } from "./primitives-prod-cm.js";
import { activatedAbilityAt, activatedAbilitiesOf, activationUseConditionError, invokeActivatedResolve, type ActivatedAbilitySpec } from "./activated.js";
import { boardUnitsOrGears, findBoardCard, killGear } from "./gear.js";
import { markExhausted } from "./became-exhausted.js";
import { moveCardToZone } from "./effects.js";
import { findLegendZoneCard, legendZoneCardsOf } from "./legend-zone.js";
import { findBoardRune, recycleRuneToDeck, getAvailableEnergy, payEnergy, payPower } from "./resources.js";
import { pushActivationPaidEvent } from "./triggers.js";

/** 一次声明式 Add Reaction：来源实例 + 该来源的印刷能力序号（定义在 types.ts）。 */
export type { AddReactionRequest } from "./types.js";

/** 与 actions.ts 的 `maxSpendableEnergy` 同义：池 + 未横置的 Rune（163.1）。 */
function maxSpendableEnergy(player: GameState["players"][number]): number {
  return player.energyPool + getAvailableEnergy(player);
}

/**
 * B5 / E8 + E9 — the ONE X-cost decision for every producer.
 *
 * `activateAbility`（枚举 / 校验 / 支付）与 431.3 付款窗口（`addReactionError` /
 * `executeAddReaction`）都调用本函数，因此不存在第二套可负担性算法：真实支付原语
 * （`payEnergy` / `payPower`）在玩家的一次性克隆上按 apply 的真实顺序试付。
 *
 * 口径（377 / 356）：
 *  - 无 `xCost` 却给 `x` → 显式拒绝，绝不静默 no-op；
 *  - 有 `xCost` 却省略 `x` → 要求选择（`min` 由调用方按印刷 "any amount" 归一）；
 *  - 非整数 / 小于 `min` / 大于 `max` → 拒绝；
 *  - 固定分量在此**故意重算**：Energy/Power 由固定分量与 X 共享，"各自付得出"
 *    不等于"一起付得出"。
 *
 * 本函数在 `add-reaction.ts` 而非 `actions.ts`，是因为两者都依赖本模块（无环），
 * 搬出共享文件即可让两条路径共用同一判定，而不必复制公式。
 */
export function activatedXAmountError(
  state: GameState,
  playerId: PlayerId,
  spec: ActivatedAbilitySpec,
  x: unknown,
  source?: CardInstance,
): string | null {
  const xCost = spec.xCost;
  const label = `ability of player ${playerId}`;
  if (xCost === undefined) {
    if (x === undefined) return null;
    return `This activated ability has no X cost, but x=${String(x)} was supplied (356)`;
  }
  if (x === undefined) {
    return `This ability requires choosing a value for X (minimum ${xCost.min}, rule 356)`;
  }
  if (typeof x !== "number" || !Number.isInteger(x) || Number.isNaN(x)) {
    return `X must be an integer, got ${String(x)} (rule 356)`;
  }
  if (x < xCost.min) {
    return `X must be at least ${xCost.min}, got ${x} (rule 356)`;
  }
  if (xCost.max !== undefined && x > xCost.max) {
    return `X must be at most ${xCost.max}, got ${x} (rule 356)`;
  }
  const scratch = structuredClone(state.players[playerId]);
  const fixedEnergy = source ? activatedEnergyDue(state, source, spec) : spec.costEnergy ?? 0;
  if (fixedEnergy > 0 && !payEnergy(scratch, fixedEnergy)) {
    return `Not enough Energy: ability costs ${fixedEnergy} Energy, player ${playerId} cannot pay it (rule 356 / 163.1)`;
  }
  if (xCost.kind === "energy" && !payEnergy(scratch, x)) {
    const available = maxSpendableEnergy(state.players[playerId]);
    return `Not enough Energy for X=${x}: ${label} needs ${fixedEnergy} + ${x} Energy, player ${playerId} can produce ${available} (rule 356 / 163.1)`;
  }
  const fixedPower = spec.costPower;
  if (fixedPower && fixedPower.amount > 0 && !payPower(scratch, fixedPower.domain, fixedPower.amount)) {
    return `Not enough ${fixedPower.domain} Power: ability costs ${fixedPower.amount}, player ${playerId} cannot pay it (rule 356 / 163.2)`;
  }
  if (xCost.kind === "power") {
    const domain = xCost.domain ?? "Universal";
    if (!payPower(scratch, domain, x)) {
      return `Not enough ${domain} Power for X=${x}: ${label} needs ${x} ${domain} Power, player ${playerId} cannot pay it (rule 356 / 163.2)`;
    }
  }
  return null;
}

/**
 * B5 / E9 — 付款窗口内的 X 归一化。
 *
 * 印刷形是 "Pay any amount of <R>"（204.3.a），`min` 即"可付的最小值"（两张真实卡
 * 都是 0）。**省略 `x` 等同于 `x = min`**，因此旧请求（不带 x 字段）行为逐字节不变；
 * 新增的只是"可以显式挑一个非零 X"。无 `xCost` 时归一化结果仍是 `undefined`，
 * 此时若请求带了 `x`，`activatedXAmountError` 会显式报错。
 */
function normalizedAddReactionX(spec: ActivatedAbilitySpec, request: AddReactionRequest): number | undefined {
  if (spec.xCost === undefined) return undefined;
  return request.x ?? spec.xCost.min;
}

/**
 * 431.3 的准入判据：一个能力只有在**即时应验**（431.2：结算不经过 Chain）且
 * 印刷了 Reaction 标签时，才允许在付款过程中被启动。
 * `resolvesImmediately` 单独不够 —— 它只说明"结算不入链"，不说明"何时可启动"。
 */
export function isAddReactionSpec(spec: ActivatedAbilitySpec | undefined): boolean {
  return spec !== undefined && spec.resolvesImmediately === true && (spec.reactionTag === true || spec.reactionTimed === true);
}

export function permanentAddReactions(state: GameState, playerId: PlayerId): AddReactionRequest[] {
  const sources = [...boardUnitsOrGears(state, playerId), ...legendZoneCardsOf(state.players[playerId])];
  return sources.flatMap(source => activatedAbilitiesOf(source, state).flatMap((spec, abilityIndex) => {
    if (!isAddReactionSpec(spec)) return [];
    const request = { instanceId: source.instanceId, abilityIndex };
    const requests = spec.costBanishFromTrash ? state.players[playerId].trash.map(card => ({ ...request, costBanishInstanceIds: [card.instanceId] })) : [request];
    return requests.filter(candidate => addReactionError(state, playerId, candidate) === null);
  }));
}

/**
 * 430.3 的来源查找：印刷了 Add Reaction 的 Board 永久物，或位于 Legend Zone 的 Legend。
 * 174.8 / 376：Legend 的 Activated Abilities 自 Legend Zone 起作用，与 `activateAbility` 的
 * 来源解析（actions.ts::activatedAbilitySourceOf）同一口径。Legend 不在 Legend Zone 时
 * （已被替换 / 移出）两处都找不到 → 显式拒绝，不产生 Add。
 */
function addReactionSourceOf(state: GameState, instanceId: string): CardInstance | undefined {
  return findBoardCard(state, instanceId) ?? findLegendZoneCard(state, instanceId) ?? findBoardRune(state, instanceId);
}

export function activatedBanishCostError(
  state: GameState,
  playerId: PlayerId,
  spec: NonNullable<ReturnType<typeof activatedAbilityAt>>,
  costBanishInstanceIds: readonly string[] | undefined,
): string | null {
  const banish = spec.costBanishFromTrash;
  const ids = costBanishInstanceIds;
  if (banish === undefined) {
    return ids !== undefined && ids.length > 0
      ? `This ability does not banish cards from your trash as a cost, but ${ids.length} card(s) were supplied`
      : null;
  }
  if (!Array.isArray(ids) || ids.length !== banish.count) {
    return `This ability requires selecting exactly ${banish.count} ${banish.types.join(" or ")} from your trash as its banish cost (rule 428.1)`;
  }
  const seen = new Set<string>();
  for (const instanceId of ids) {
    if (typeof instanceId !== "string" || instanceId.length === 0) {
      return "Invalid banish cost selection: instance ids must be non-empty strings";
    }
    if (seen.has(instanceId)) {
      return `Invalid banish cost selection: duplicate card "${instanceId}"`;
    }
    seen.add(instanceId);
    const card = state.players[playerId].trash.find((c) => c.instanceId === instanceId);
    if (!card) {
      return `Invalid banish cost selection: card "${instanceId}" is not in player ${playerId}'s trash`;
    }
    if (card.zone !== "trash") {
      return `Invalid banish cost selection: card "${instanceId}" has zone "${card.zone}", expected "trash"`;
    }
    if (card.ownerId !== playerId) {
      return `Invalid banish cost selection: card "${instanceId}" is owned by player ${card.ownerId}, not ${playerId}`;
    }
    if (!(banish.types as readonly string[]).includes(card.cardType)) {
      return `Invalid banish cost selection: "${instanceId}" is a ${card.cardType}; only ${banish.types.join(" or ")} may be banished for this cost (rule 428.1)`;
    }
  }
  return null;
}

export function payActivatedBanishCost(state: GameState, source: CardInstance, playerId: PlayerId, ids: readonly string[] | undefined): void {
  for (const instanceId of ids ?? []) {
    const card = state.players[playerId].trash.find(candidate => candidate.instanceId === instanceId)!;
    moveCardToZone(state, card, "banishment", { banishSource: `activated-cost:${source.entityId}` });
  }
}

export function addReactionError(
  state: GameState,
  playerId: PlayerId,
  request: AddReactionRequest,
): string | null {
  const source = addReactionSourceOf(state, request.instanceId);
  if (!source) return `Add Reaction source ${request.instanceId} is not on the board or in a Legend Zone (430.3 / 174.2.b)`;
  if (source.controllerId !== playerId) {
    return `Add Reaction source ${request.instanceId} is controlled by player ${source.controllerId}, not ${playerId}`;
  }
  const spec = activatedAbilityAt(source, request.abilityIndex, state);
  if (!spec) {
    return `${source.entityId} has no activated ability #${request.abilityIndex}`;
  }
  if (spec.reactionTag !== true && spec.reactionTimed !== true) {
    return `${source.entityId}#${request.abilityIndex} is not printed with the [Reaction] tag; only Add Reactions may be activated while costs are being paid (431.3)`;
  }
  if (spec.resolvesImmediately !== true) {
    return `${source.entityId}#${request.abilityIndex} is not an Add ability that resolves immediately (431.2); it needs the ordinary Chain window (377.3)`;
  }
  const banishError = activatedBanishCostError(state, playerId, spec, request.costBanishInstanceIds);
  if (banishError !== null) return banishError;
  const useError = activationUseConditionError(state, playerId, source, spec);
  if (useError !== null) return useError; // 377.2.b: the same gate as actions.ts
  if (spec.costXp !== undefined && spec.costXp > state.players[playerId].xp) {
    return `${source.entityId}#${request.abilityIndex} needs ${spec.costXp} XP`;
  }
  if (spec.costSpendBuff !== undefined) {
    return `${source.entityId}#${request.abilityIndex} has a Spend-buff cost, which is not modelled for Add Reactions`;
  }
  if (spec.costExhaust === true && source.exhausted) {
    return `${source.entityId} is exhausted and cannot pay the [Exhaust] cost of its Add Reaction`;
  }
  // B5 / E9: the X component of the payment window. `normalizedAddReactionX`
  // turns an omitted X into the printed minimum (0 for "any amount"), so a
  // request that never mentions X keeps its exact previous behaviour, while an
  // X on an ability with no xCost is rejected instead of silently dropped.
  // The affordability probe runs the REAL payment primitives on a clone in the
  // same order executeAddReaction pays them: fixed Energy → X Energy → fixed
  // Power → X Power.
  const x = normalizedAddReactionX(spec, request);
  const xError = activatedXAmountError(state, playerId, spec, x, source);
  if (xError !== null) return `${source.entityId}#${request.abilityIndex}: ${xError}`;
  const energy = activatedEnergyDue(state, source, spec);
  if (energy > 0 && !canProduceEnergy(state.players[playerId], energy)) {
    return `${source.entityId}#${request.abilityIndex} needs ${energy} Energy that is not available`;
  }
  if (spec.costPower && spec.costPower.amount > 0) {
    const { amount, domain } = spec.costPower;
    if (!canProducePower(state.players[playerId], domain, amount)) {
      return `${source.entityId}#${request.abilityIndex} needs ${amount} ${domain} Power that is not available`;
    }
  }
  return null;
}

/** 只读探测：用一次性克隆跑 `payEnergy`，不触碰真实玩家状态。 */
function canProduceEnergy(player: GameState["players"][number], amount: number): boolean {
  const scratch = structuredClone(player);
  return payEnergy(scratch, amount);
}

/** 只读探测：用一次性克隆跑 `payPower`，不触碰真实玩家状态。 */
function canProducePower(
  player: GameState["players"][number],
  domainOrDomains: string | readonly string[],
  amount: number,
): boolean {
  const scratch = structuredClone(player);
  return payPower(scratch, domainOrDomains, amount);
}

/**
 * 执行一条 Add Reaction（付款 + 即时应验）。**必须在已经克隆过的 state 上调用**：
 * 失败时抛错，由 `applyAction` 丢弃克隆，调用方状态永不留半付。
 *
 * 顺序固定：Energy → Power → [Exhaust] → [Kill this] → 效果（431.2 / 203.1）。
 */
export function executeAddReaction(
  state: GameState,
  playerId: PlayerId,
  request: AddReactionRequest,
): void {
  const reason = addReactionError(state, playerId, request);
  if (reason !== null) throw new Error(`Add Reaction rejected: ${reason}`);

  const source = addReactionSourceOf(state, request.instanceId)!;
  const spec = activatedAbilityAt(source, request.abilityIndex, state)!;
  const player = state.players[playerId];

  const costEnergy = activatedEnergyDue(state, source, spec);
  if (costEnergy > 0 && !payEnergy(player, costEnergy)) {
    throw new Error(`Add Reaction: payEnergy failed for ${source.entityId} (need ${costEnergy})`);
  }
  // B5 / E9: the X component, paid after the fixed Energy and before the fixed
  // Power — the exact order `activatedXAmountError` probes. `xAmount` is the
  // same number validation accepted and the same number handed to `resolve`.
  const x = normalizedAddReactionX(spec, request);
  const xAmount = x ?? 0;
  const xPowerDomain = spec.xCost?.kind === "power" ? spec.xCost.domain ?? "Universal" : undefined;
  if (spec.xCost?.kind === "energy" && xAmount > 0 && !payEnergy(player, xAmount)) {
    throw new Error(
      `Add Reaction: payEnergy failed for ${source.entityId} (need ${xAmount} Energy for X, 356)`,
    );
  }
  if (spec.costPower && spec.costPower.amount > 0) {
    if (!payPower(player, spec.costPower.domain, spec.costPower.amount)) {
      throw new Error(
        `Add Reaction: payPower failed for ${source.entityId} (need ${spec.costPower.amount} ${spec.costPower.domain})`,
      );
    }
  }
  if (spec.xCost?.kind === "power" && xAmount > 0 && !payPower(player, xPowerDomain!, xAmount)) {
    throw new Error(
      `Add Reaction: payPower failed for ${source.entityId} (need ${xAmount} ${xPowerDomain} Power for X, 356)`,
    );
  }
  payActivatedBanishCost(state, source, playerId, request.costBanishInstanceIds);
  if (spec.costExhaust === true) markExhausted(state, source, playerId);
  if (spec.costRecycleSource && !recycleRuneToDeck(player, source.instanceId)) throw new Error("Rune recycle cost unpaid");
  if (spec.costKillSource === true) killGear(state, source, "add-reaction-cost");
  if (spec.costXp !== undefined) player.xp -= spec.costXp;

  pushActivationPaidEvent(state, source, { playerId, abilityIndex: request.abilityIndex, energyCost: spec.costEnergy ?? 0,
    energyPaid: costEnergy + (spec.xCost?.kind === "energy" ? xAmount : 0) });
  invokeActivatedResolve(spec, {
    state,
    instanceId: source.instanceId,
    playerId,
    targetInstanceIds: [],
    // 204.3.a: the amount paid in this window is the amount the resolver sees.
    ...(x === undefined ? {} : { x }),
    log: (message) => state.resolutionTraces.push(message),
  });
  state.resolutionTraces.push(
    `add-reaction-payment-window:${source.entityId}#${request.abilityIndex}` +
      `${x === undefined ? "" : ` X=${x}`} (431.3 / 旧 430.3)`,
  );
}

/** 按声明顺序执行一串 Add Reaction（431.2.a：整段期间不传优先权）。 */
export function executeAddReactions(
  state: GameState,
  playerId: PlayerId,
  requests: readonly AddReactionRequest[],
): void {
  const seen = new Set<string>();
  for (const request of requests) {
    const key = `${request.instanceId}#${request.abilityIndex}`;
    // 同一能力在一次付款里被声明两次：第二条必然付不出（已横置/已死亡），
    // 但显式拒绝比让 costExhaust 分支报错更清楚。
    if (seen.has(key)) {
      throw new Error(`Add Reaction ${key} was declared twice in one payment`);
    }
    seen.add(key);
    executeAddReaction(state, playerId, request);
  }
}
