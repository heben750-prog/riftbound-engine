import type { CardDefinition, ResolveContext } from "./carddefs.js";
import type { LookDeckResult } from "./cards-look-deck.js";
import { DiscardPauseSignal } from "./discard-signal.js";
import {
  appendPredictRecord,
  consumePredictChoiceFromState,
  predict,
  predictLookedIds,
  type PredictChoice,
  type PredictResult,
} from "./predict.js";
import { openPrivateTopLook, privateLookCount } from "./top-card-look.js";

type Resolve = (ctx: ResolveContext) => void;

interface LookInstruction {
  look: number;
  takeMin?: number;
  resolve: (ctx: ResolveContext) => LookDeckResult | PredictResult;
}

export function spellInstructions(
  ...steps: (Resolve | LookInstruction)[]
): Pick<CardDefinition, "resolve" | "predictCount" | "predictTakeMin"> {
  const firstLook = steps.find((step): step is LookInstruction => typeof step !== "function");
  steps = steps.map((step, instruction) => {
    if (typeof step === "function") return (ctx: ResolveContext) => {
      step(ctx);
      const pending = ctx.state.pendingSequentialChoice;
      if (pending?.kind === "resolutionOption" && pending.chainItemId === ctx.item.chainItemId) {
        ctx.item.resumeInstruction = instruction;
        throw new DiscardPauseSignal();
      }
    };
    return { ...step, resolve(ctx: ResolveContext) {
      const result = step.resolve(ctx);
      const { item } = ctx;
      if (instruction < steps.length - 1 || item.selectedModes || item.repeatPaid) {
        (item.priorLooks ??= []).push({ playerId: item.controllerId, instruction,
          ...(item.chosenMode && { mode: item.chosenMode }),
          ...(item.repeatPaid && { execution: item.resumeExecution ?? 0 }), ...structuredClone(result) });
      }
      return result;
    } };
  });
  return {
    ...(firstLook && { predictCount: firstLook.look, predictTakeMin: firstLook.takeMin }),
    resolve(ctx) {
      const { item, state } = ctx;
      if (item.triggeredPredictWindow === "open") return;
      for (let index = item.resumeInstruction ?? 0; index < steps.length; index++) {
        const step = steps[index]!;
        if (typeof step === "function") {
          step(ctx);
          if (state.pendingReplacementChoice?.kind === "chain-exit") {
            item.resumeInstruction = index + 1;
            return;
          }
          continue;
        }
        if (item.triggeredPredictWindow !== "answered") {
          const looked = predictLookedIds(state, item.controllerId, step.look);
          if (index > 0) item.resumeInstruction = index;
          const pending = openPrivateTopLook(state, item, item.controllerId, looked);
          if (step.takeMin !== undefined && (!pending.interceptedLook || pending.looked.length)) pending.takeMin = step.takeMin;
          item.triggeredPredictWindow = "open";
          return;
        }
        delete item.triggeredPredictWindow;
        delete item.resumeInstruction;
        step.resolve(ctx);
      }
      delete item.resumeInstruction;
    },
  };
}

export function predictInstruction(name: string, count: number): LookInstruction {
  return { look: count, resolve: ctx => resolvePredictFor(ctx, name, count) };
}

export function resolvePredictFor(
  ctx: ResolveContext,
  entityName: string,
  count: number,
  sourceEntityId: string = entityName,
): PredictResult {
  const playerId = ctx.item.controllerId;
  count = privateLookCount(ctx.state, playerId, count);
  const awaiting = ctx.state.predictChoice;
  if (awaiting !== undefined && awaiting.playerId === playerId && awaiting.answered !== true) {
    throw new Error(`${entityName}: Predict choice is pending and unanswered (436.1.a)`); // RULE-DELETED-IN-1.5: 待语义复核
  }
  if (awaiting === undefined || awaiting.playerId !== playerId) {
    throw new Error(`${entityName}: no pending Predict choice for ${String(playerId)} at resolution (436.1.a)`); // RULE-DELETED-IN-1.5: 待语义复核
  }
  const looked = predictLookedIds(ctx.state, playerId, count);
  // Only a choice made about THIS look is usable; a stale one is consumed and
  // discarded inside the helper (436.1.a: the answer is about the cards the // RULE-DELETED-IN-1.5: 待语义复核
  // player actually saw).
  const pending = consumePredictChoiceFromState(ctx.state, playerId, looked);

  let choice: PredictChoice = {};
  if (pending === undefined) {
    ctx.log(
      `${entityName}: Predict ${count} — no recycle chosen (default: keep the looked cards, original order; 437.1)`,
    );
  } else {
    choice = pending.choice;
  }

  const result = predict(ctx.state, playerId, count, choice, ctx.rng);
  appendPredictRecord(ctx.state, {
    playerId,
    sourceEntityId,
    looked: result.looked,
    recycled: result.recycled,
    topOrder: result.topOrder,
  });

  ctx.log(
    `${entityName}: Predict ${count} — looked [${result.looked.join(", ")}], ` +
      `recycled [${result.recycled.join(", ")}], top order [${result.topOrder.join(", ")}] (436.1.a)`, // RULE-DELETED-IN-1.5: 待语义复核
  );
  return result;
}
