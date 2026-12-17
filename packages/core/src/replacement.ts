import type { CardInstance, GameState, Zone } from "./types.js";
import type { TokenPlayEvent } from "./replacement-dispatch.js";
import { dispatchReplacementEffects, recordProposalInterception, replacementEffects, REPLACEMENT_DECLINE_EFFECT_ID, type KillEvent, type PendingEvent, type PendingEventCause, type ProposedEvent, type TrashDestinationEvent } from "./replacement-dispatch.js";
import { withDeathBatch } from "./death-batch.js";
import { selectChainExitReplacement } from "./chain-exit.js";
import { finishSimultaneousKills, killBoardCard } from "./effects.js";
import { boardUnitsOrGears, findBoardCard } from "./gear.js";
import { isFaceUpUnit } from "./unit-type.js";

export * from "./replacement-dispatch.js";

/** kill 事件的受影响对象：必须仍在 board 上（base / bf.units）。 */
function findKillTarget(state: GameState, instanceId: string): CardInstance | undefined {
  const playerOwned = state.players.flatMap((p) => [...p.base, ...p.trash]).find((c) => c.instanceId === instanceId);
  if (playerOwned) return playerOwned;
  for (const battlefield of state.battlefields) {
    const unit = battlefield.units.find((c) => c.instanceId === instanceId);
    if (unit) return unit;
  }
  return undefined;
}

/**
 * trash-destination 的受影响对象可以来自任何区域（手牌 / 牌库 / 场上 / chain）。
 * 只按 instanceId 查找，不按区域过滤：事件暂停期间卡牌可能已经被别的效果挪走，
 * 只要还在这局里，`replace()` 就需要拿到那个实例。
 */
function findAnyCard(state: GameState, instanceId: string): CardInstance | undefined {
  const inPlayerZones = (p: GameState["players"][number]): CardInstance | undefined =>
    p.base.find((c) => c.instanceId === instanceId) ??
    p.trash.find((c) => c.instanceId === instanceId) ??
    p.hand.find((c) => c.instanceId === instanceId) ??
    p.mainDeck.find((c) => c.instanceId === instanceId) ??
    p.runeDeck.find((c) => c.instanceId === instanceId) ??
    p.runeBoard.find((c) => c.instanceId === instanceId) ??
    p.banishment.find((c) => c.instanceId === instanceId);
  for (const player of state.players) {
    const found = inPlayerZones(player);
    if (found) return found;
  }
  for (const battlefield of state.battlefields) {
    const found =
      battlefield.units.find((c) => c.instanceId === instanceId) ??
      battlefield.facedownCards?.find((c) => c.instanceId === instanceId);
    if (found) return found;
  }
  return undefined;
}

/** 从暂停记录重建 kill 事件（372 的 chooser 即 controllerId，见 `chooserFor`）。 */
function killEventFromPending(
  pending: Exclude<ReplacementChoice, { kind: "unit-effect" | "proposed-event" | "token-play" }>,
  card: CardInstance,
): KillEvent {
  const zone: "base" | "battlefield" = card.zone === "battlefield" ? "battlefield" : "base";
  return {
    kind: "kill",
    card,
    ...(pending.killerController !== undefined && { killerController: pending.killerController }),
    ...(pending.killingSpellController !== undefined && { killingSpellController: pending.killingSpellController }),
    cause: pending.cause as KillEvent["cause"],
    trashPlayerId: pending.trashPlayerId,
    snapshot: {
      ownerId: card.ownerId,
      controllerId: card.controllerId,
      zone,
      ...(zone === "battlefield" && card.battlefieldIndex !== undefined
        ? { battlefieldIndex: card.battlefieldIndex }
        : {}),
    },
  };
}

/**
 * 从暂停记录重建 trash-destination 事件。`originZone` 由暂停记录携带
 * （`PendingReplacementEntry.originZone`）；缺失时退回卡牌当前区域 —— 但那只在
 * 卡牌尚未被移走时才是对的，所以分派期一律写入该字段。
 */
function trashDestinationEventFromPending(
  pending: Exclude<ReplacementChoice, { kind: "unit-effect" | "proposed-event" | "token-play" }>,
  card: CardInstance,
): TrashDestinationEvent {
  const originZone: Zone = pending.originZone ?? card.zone;
  const boardZone = originZone === "base" || originZone === "battlefield" ? originZone : undefined;
  return {
    kind: "trash-destination",
    card,
    originZone,
    cause: pending.cause as PendingEventCause,
    trashPlayerId: pending.trashPlayerId,
    snapshot: {
      ownerId: card.ownerId,
      controllerId: pending.chooser,
      zone: originZone,
      ...(boardZone === "battlefield" && card.battlefieldIndex !== undefined
        ? { battlefieldIndex: card.battlefieldIndex }
        : {}),
    },
  };
}

/**
 * INTERCEPT-1 — rebuild a paused proposal (372). The descriptor was captured
 * when the proposal was offered, so the interceptor is handed the same plan
 * (same `proposalId`, same targets) the proposing effect declared.
 */
function proposedEventFromPending(
  pending: Extract<ReplacementChoice, { kind: "proposed-event" }>,
  card: CardInstance,
): ProposedEvent {
  const zone: Zone = card.zone;
  const boardZone = zone === "base" || zone === "battlefield" ? zone : undefined;
  return {
    kind: "proposed-event",
    card,
    proposal: pending.proposal,
    cause: pending.cause as PendingEventCause,
    snapshot: {
      ownerId: card.ownerId,
      controllerId: pending.chooser,
      zone,
      ...(boardZone === "battlefield" && card.battlefieldIndex !== undefined
        ? { battlefieldIndex: card.battlefieldIndex }
        : {}),
    },
  };
}

/**
 * 应用玩家的选择（372）。`effectId` 必须是**当初记录的候选之一** —— 不许在
 * 暂停期间用注册表的新状态替换候选列表。
 */
type TokenProposal = { event: TokenPlayEvent; choice: Extract<ReplacementChoice, { kind: "token-play" }> };

export function replacementKillPayers(state: GameState, effectId: string): CardInstance[] | undefined {
  const pending = state.pendingReplacementChoice;
  const effect = replacementEffects().find(candidate => candidate.id === effectId);
  if (pending?.kind !== "kill" || pending.orderBeforePayment || !effect?.costKillFriendlyUnit) return undefined;
  return boardUnitsOrGears(state, pending.chooser).filter(isFaceUpUnit);
}

function applyChosenReplacement(state: GameState, effectId: string, sourceKey?: string, proposal?: TokenProposal, payerId?: string): CardInstance | undefined {
  const pending = proposal?.choice ?? state.pendingReplacementChoice;
  if (!pending) throw new Error("resolveReplacementChoice: no pending replacement choice");
  const candidate = pending.candidates.find(
    (c) => c.effectId === effectId && (sourceKey === undefined || c.sourceKey === sourceKey),
  );
  if (!candidate) {
    throw new Error(
      `resolveReplacementChoice: ${effectId} is not one of the candidates (${pending.candidates
        .map((c) => c.effectId)
        .join(", ")})`,
    );
  }
  if (pending.kind === "chain-exit") {
    selectChainExitReplacement(state, pending.chainItemId, effectId, candidate.sourceKey, pending.cause === "external-counter");
    delete state.pendingReplacementChoice;
    if (pending.queue) resumeReplacementQueue(state, pending.queue);
    return;
  }
  const effect = replacementEffects().find((e) => e.id === effectId);
  if (!effect) throw new Error(`resolveReplacementChoice: effect ${effectId} is no longer registered`);
  if (pending.kind === "token-play") {
    if (!proposal) throw new Error("Token play choices resume their proposing action");
    const active = state.pendingReplacementChoice!;
    if (active === pending) delete state.pendingReplacementChoice;
    else active.queue = active.queue!.filter(entry => entry !== pending);
    proposal.event.chosen = candidate;
    effect.replace(state, proposal.event, candidate.sourceKey);
    state.resolutionTraces.push(`replacement-chosen:${effectId}:${proposal.event.proposalId} (372)`);
    return;
  }

  const card =
    pending.kind === "kill" ? findKillTarget(state, pending.cardInstanceId) : findAnyCard(state, pending.cardInstanceId);
  if (!card) {
    throw new Error(
      pending.kind === "kill"
        ? `resolveReplacementChoice: affected object ${pending.cardInstanceId} left the board while the choice was open`
        : `resolveReplacementChoice: affected object ${pending.cardInstanceId} left the game while the choice was open`,
    );
  }
  // R84: rebuild the SAME kind of event that was paused — a trash-destination
  // choice must hand `replace()` a trash-destination event, never a kill one.
  const event: PendingEvent =
    pending.kind === "kill"
      ? killEventFromPending(pending, card)
      : pending.kind === "unit-effect"
        ? { kind: pending.kind, incoming: pending.incoming, card }
        : pending.kind === "proposed-event"
          ? proposedEventFromPending(pending, card)
          : trashDestinationEventFromPending(pending, card);
  if (event.kind === "kill" && pending.orderBeforePayment && effect.optional) {
    delete pending.orderBeforePayment;
    pending.chooser = effect.paymentChooser?.(state, event, candidate.sourceKey) ?? event.snapshot.controllerId;
    pending.remainingOnDecline = pending.candidates.filter(other => other !== candidate);
    pending.candidates = [candidate, { effectId: REPLACEMENT_DECLINE_EFFECT_ID, sourceEntityId: "rule:369.1-may", sourceKey: "" }];
    return;
  }
  if (event.kind === "kill" && pending.remainingOnDecline && effectId === REPLACEMENT_DECLINE_EFFECT_ID) {
    delete state.pendingReplacementChoice;
    if (dispatchReplacementEffects(state, event, { recordedCandidates: pending.remainingOnDecline }) === "none") {
      killBoardCard(state, card, event.cause, event.trashPlayerId, { skipReplacement: true, killerController: event.killerController, killingSpellController: event.killingSpellController });
    }
    if (pending.queue) resumeReplacementQueue(state, pending.queue);
    return;
  }
  // 370.3 / 370.4: a Replacement Effect is evaluated in the zone its ability is
  // active in, and applies only if it is there *before* the event occurs. While
  // the choice was open the interceptor's source may have left (or the proposal
  // may no longer qualify), so re-check at application time. A departed
  // interceptor is dropped; if none remain the proposal proceeds unchanged.
  if (pending.kind === "proposed-event" && effectId === REPLACEMENT_DECLINE_EFFECT_ID) {
    delete state.pendingReplacementChoice;
    dispatchReplacementEffects(state, event, { declinedOptional: true, recordedCandidates: pending.candidates });
    if (pending.queue) resumeReplacementQueue(state, pending.queue);
    return;
  }
  if (pending.kind === "proposed-event" && !effect.appliesTo(state, event)) {
    state.resolutionTraces.push(
      `replacement-candidate-dropped:${effectId}:${card.instanceId} (370.3/370.4; source no longer qualifies)`,
    );
    delete state.pendingReplacementChoice;
    const remaining = pending.candidates.filter((c) => !(c.effectId === effectId && c.sourceKey === candidate.sourceKey));
    if (remaining.length > 0) {
      const outcome = dispatchReplacementEffects(state, event, { recordedCandidates: remaining });
      if (outcome !== "none") {
        if (pending.queue) resumeReplacementQueue(state, pending.queue);
        return;
      }
    }
    if (pending.queue) resumeReplacementQueue(state, pending.queue);
    return;
  }
  delete state.pendingReplacementChoice;
  state.resolutionTraces.push(
    `replacement-chosen:${candidate.effectId}:${card.instanceId} (372; chooser was ${pending.chooser})`,
  );
  if (event.kind === "kill" && effect.costKillFriendlyUnit) {
    const payer = boardUnitsOrGears(state, pending.chooser).find(card => card.instanceId === payerId && isFaceUpUnit(card));
    if (!payer) throw new Error("Choose a friendly unit to pay the replacement kill cost (357.2)");
    const objectKey = card.boardObjectKey ??= `replacement-${state.totalActions}-${card.instanceId}`;
    const payment = { choice: pending, effectId, sourceKey, objectKey };
    effect.onPayKillCost?.(state, event, sourceKey);
    // Like trigger kill payment, use the ordinary kill/replacement machinery.
    withDeathBatch(state, () => killBoardCard(state, payer, "effect-kill", payer.ownerId));
    resumeReplacementKillPayments(state, [payment]);
    return;
  }
  let unreplacedDiscard: CardInstance | undefined;
  if (event.kind === "trash-destination" && effectId === REPLACEMENT_DECLINE_EFFECT_ID &&
      (pending.discardCost || state.chain.some(item => item.wholeHandDiscard?.awaiting === card.instanceId))) {
    const outcome = dispatchReplacementEffects(state, event, { declinedOptional: true, recordedCandidates: pending.candidates });
    if (outcome === "pending" && pending.discardCost) state.pendingReplacementChoice!.discardCost = pending.discardCost;
    if (outcome === "none" && pending.discardCost) unreplacedDiscard = card;
  } else {
    effect.replace(state, event, candidate.sourceKey === "" ? undefined : candidate.sourceKey);
  }
  recordProposalInterception(state, event, effectId, candidate.sourceKey);

  // 373 (R74/T4): a queued simultaneous event becomes the active choice now.
  // SETT-2: a declined optional replacement re-dispatches the event, which may
  // open a NEW choice inside replace(); the queue then waits behind that choice.
  if (pending.queue) resumeReplacementQueue(state, pending.queue);
  return unreplacedDiscard;
}

type ReplacementChoice = NonNullable<GameState["pendingReplacementChoice"]>;

function resumeReplacementQueue(state: GameState, queue: NonNullable<ReplacementChoice["queue"]>): void {
  for (const [index, next] of queue.entries()) {
    if (state.pendingReplacementChoice) {
      const active = state.pendingReplacementChoice;
      active.queue = [...(active.queue ?? []), ...queue.slice(index)];
      return;
    }
    if (next.kind === "kill") {
      const card = findKillTarget(state, next.cardInstanceId);
      if (!card || (card.zone !== "base" && card.zone !== "battlefield")) continue;
      const event = killEventFromPending(next, card);
      const outcome = dispatchReplacementEffects(state, event, { recordedCandidates: next.candidates });
      if (outcome === "none") {
        const kills = state.deathBatch?.unmodifiedKills;
        if (kills) kills.push({ instanceId: card.instanceId, cause: event.cause, killerController: event.killerController, killingSpellController: event.killingSpellController });
        else killBoardCard(state, card, event.cause, event.trashPlayerId, { skipReplacement: true, killerController: event.killerController, killingSpellController: event.killingSpellController });
      }
      if (outcome !== "pending") continue;
    } else {
      state.pendingReplacementChoice = { ...next };
    }
    const active = state.pendingReplacementChoice as ReplacementChoice;
    state.resolutionTraces.push(`replacement-choice-next:${active.cardInstanceId}:${active.candidates.length} candidates;chooser=${active.chooser} (373)`);
  }
}

type KillPayment = NonNullable<NonNullable<GameState["pendingReplacementChoice"]>["afterKillPayment"]>[number];

function resumeReplacementKillPayments(state: GameState, payments: KillPayment[]): void {
  for (const [index, payment] of payments.entries()) {
    if (state.pendingReplacementChoice) {
      const active = state.pendingReplacementChoice;
      active.afterKillPayment = [...(active.afterKillPayment ?? []), ...payments.slice(index)];
      return;
    }
    const { choice, effectId, sourceKey, objectKey } = payment;
    const card = findBoardCard(state, choice.cardInstanceId);
    // Self-payment can kill the affected object; a later object cannot inherit rescue.
    if (card && card.boardObjectKey === objectKey && choice.kind === "kill") {
      replacementEffects().find(effect => effect.id === effectId)!.replace(state, killEventFromPending(choice, card), sourceKey);
    }
    if (choice.queue) resumeReplacementQueue(state, choice.queue);
  }
}

export function resolveReplacementChoice(state: GameState, effectId: string, sourceKey?: string, proposal?: TokenProposal, payerId?: string): CardInstance | undefined {
  if (proposal) return applyChosenReplacement(state, effectId, sourceKey, proposal);
  const payments = state.pendingReplacementChoice?.afterKillPayment;
  if (payments) delete state.pendingReplacementChoice!.afterKillPayment;
  const batch = state.pendingReplacementChoice?.killBatch;
  const finish = () => {
    const unreplacedDiscard = applyChosenReplacement(state, effectId, sourceKey, undefined, payerId);
    if (batch) finishSimultaneousKills(state, batch);
    if (payments) resumeReplacementKillPayments(state, payments);
    return unreplacedDiscard;
  };
  return batch ? withDeathBatch(state, finish, batch) : finish();
}
