import type { ResolveContext } from "./carddefs.js";
import { predictLookedIds, type PredictResult } from "./predict.js";
import { resolveTriggeredPredict } from "./triggered-predict.js";

export const VISION_PREDICT_COUNT = 1;
export const VISION_SOURCE_ENTITY_ID = "vision";

/** CR 437.1 / 817.2.a: each Vision trigger offers its own look and recycle decision. */
export function resolveVisionPredictInState(ctx: ResolveContext, cardName: string): PredictResult {
  const { item, state } = ctx;
  const submitted = state.predictChoice;
  const ownsAnswer = submitted?.chainItemId !== undefined
    ? submitted.chainItemId === item.chainItemId
    : submitted?.sourceEntityId === item.entityId || submitted?.sourceEntityId === VISION_SOURCE_ENTITY_ID;
  if (!item.triggeredPredictWindow && submitted?.answered && submitted.playerId === item.controllerId && ownsAnswer) {
    const top = predictLookedIds(state, item.controllerId, VISION_PREDICT_COUNT);
    if (top.length && submitted.turnCount === state.turnCount && submitted.looked[0] === top[0]) {
      submitted.sourceEntityId = item.entityId;
      item.triggeredPredictWindow = "answered";
    } else {
      delete state.predictChoice;
    }
  }
  return resolveTriggeredPredict(ctx, cardName, VISION_PREDICT_COUNT);
}
