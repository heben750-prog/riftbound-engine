import type { ResolveContext } from "./carddefs.js";
import { DiscardPauseSignal } from "./discard-signal.js";
import type { ChainItem, GameState } from "./types.js";
import {
  appendPredictRecord,
  consumePredictChoiceFromState,
  predict,
  predictLookedIds,
  type PredictResult,
} from "./predict.js";
import { openPrivateTopLook, privateLookCount } from "./top-card-look.js";

function consumeTriggeredPredict(
  ctx: ResolveContext,
  cardName: string,
  count: number,
): PredictResult {
  const playerId = ctx.item.controllerId;
  count = privateLookCount(ctx.state, playerId, count);
  const looked = predictLookedIds(ctx.state, playerId, count);

  const awaiting = ctx.state.predictChoice;
  if (awaiting !== undefined && awaiting.playerId === playerId && awaiting.answered !== true) {
    throw new Error(`${cardName}: Predict choice is pending and unanswered (436.1.a)`);
  }

  const pending = looked.length > 0 || awaiting?.interceptedLook ? consumePredictChoiceFromState(ctx.state, playerId, looked) : undefined;
  if (ctx.item.triggeredPredictWindow === "answered" &&
      (pending?.answered !== true || pending.sourceEntityId !== ctx.item.entityId)) {
    throw new Error(`${cardName}: resumed Predict has no matching answer`);
  }
  const choice = pending?.choice ?? {};
  const result = predict(ctx.state, playerId, count, choice, ctx.rng);
  appendPredictRecord(ctx.state, {
    playerId,
    sourceEntityId: ctx.item.entityId,
    looked: result.looked,
    recycled: result.recycled,
    topOrder: result.topOrder,
  });
  ctx.log(
    `${cardName}: Predict ${count} — looked [${result.looked.join(", ")}], ` +
      `recycled [${result.recycled.join(", ")}], top order [${result.topOrder.join(", ")}] (436.1.a)`,
  );
  return result;
}

export function openTriggeredPredictWindow(
  state: GameState,
  item: ChainItem,
  count: number,
): boolean {
  const looked = predictLookedIds(state, item.controllerId, count);
  if (looked.length === 0 && !item.interceptedView) return false;
  const awaiting = state.predictChoice;
  if (awaiting !== undefined && awaiting.answered !== true) {
    throw new Error(`Predict ${count} (437.1): another Predict choice is pending and unanswered`);
  }
  if (awaiting) {
    item.suspendedPredictAnswer = awaiting;
    delete state.predictChoice;
  }
  openPrivateTopLook(state, item, item.controllerId, looked);
  return true;
}

export function resolveTriggeredPredict(ctx: ResolveContext, cardName: string, count: number): PredictResult {
  const { item, state } = ctx;
  if (item.triggeredPredictWindow === "open") throw new DiscardPauseSignal();
  if (item.triggeredPredictWindow !== "answered" && openTriggeredPredictWindow(state, item, count)) {
    item.triggeredPredictWindow = "open";
    ctx.log(`${cardName}: Predict ${count} — choose what to recycle (437.1)`);
    throw new DiscardPauseSignal();
  }
  const result = consumeTriggeredPredict(ctx, cardName, count);
  if (item.suspendedPredictAnswer) {
    state.predictChoice = item.suspendedPredictAnswer;
    delete item.suspendedPredictAnswer;
  }
  return result;
}
