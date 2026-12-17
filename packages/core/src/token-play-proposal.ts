import { replayTokenChoicePrefix } from "./damage-order.js";
import { unitsRestrictedToBase } from "./turn-ledger.js";
import { dispatchReplacementEffects, REPLACEMENT_DECLINE_EFFECT_ID, resolveReplacementChoice, type TokenPlayEvent } from "./replacement.js";
import { isRewindableRng, type Rng } from "./rng.js";
import type { Action, ActionResult, GameState, TokenReplacementAnswer, UnitTokenPlay } from "./types.js";

type TokenChoice = Extract<NonNullable<GameState["pendingReplacementChoice"]>, { kind: "token-play" }>;

class TokenProposalPause extends Error {
  constructor(readonly state: GameState, readonly choice: TokenChoice) { super("Awaiting unit token replacement"); }
}

export function proposeUnitTokenPlay(state: GameState, token: UnitTokenPlay, ordinal = 0,
  proposalId = `token-play:${state.nextTokenSerial ?? 0}:${ordinal}`, applied: TokenPlayEvent["applied"] = []): UnitTokenPlay[] {
  const event: TokenPlayEvent = { kind: "token-play", proposalId, token, applied };
  if (token.location !== "base" && unitsRestrictedToBase(state, token.controllerId)) return [];
  let outcome = dispatchReplacementEffects(state, event);
  while (outcome === "pending") {
    const active = state.pendingReplacementChoice!;
    const choice = [active, ...(active.queue ?? [])].find(entry => entry.kind === "token-play" && entry.cardInstanceId === proposalId);
    if (choice?.kind !== "token-play") throw new Error(`Missing replacement choice for ${proposalId}`);
    const answer = state.tokenReplacementAnswers?.[0];
    if (answer?.proposalId !== proposalId) throw new TokenProposalPause(state, choice);
    state.tokenReplacementAnswers!.shift();
    if (!state.tokenReplacementAnswers!.length) delete state.tokenReplacementAnswers;
    resolveReplacementChoice(state, answer.effectId, answer.sourceKey, { event, choice });
    outcome = answer.effectId === REPLACEMENT_DECLINE_EFFECT_ID
      ? dispatchReplacementEffects(state, event, { declinedOptional: true, recordedCandidates: choice.candidates }) : "applied";
  }
  if (outcome === "none") return [token];
  if (!event.replacement || !event.chosen) throw new Error(`Missing replacement plays for ${proposalId}`);
  return event.replacement.flatMap((next, index) => proposeUnitTokenPlay(state, next, ordinal,
    `${proposalId}/${index}`, [...applied, event.chosen!]));
}

export function withTokenPlayChoices(state: GameState, action: Action, rng: Rng,
  apply: (before: GameState, action: Action, rng: Rng) => ActionResult): ActionResult {
  const pending = state.pendingReplacementChoice;
  const choice = pending?.kind === "token-play" && action.type === "chooseReplacementEffect" ? pending : undefined;
  const resume = choice?.resume;
  const before = resume?.before ?? state;
  const proposingAction = resume?.action ?? action;
  const answers: TokenReplacementAnswer[] = [...(resume?.answers ?? [])];
  if (choice && action.type === "chooseReplacementEffect") {
    const candidate = choice.candidates.find(entry => entry.effectId === action.effectId && entry.sourceKey === action.sourceKey);
    if (!candidate || !resume) throw new Error("Missing token play continuation");
    answers.push({ proposalId: choice.cardInstanceId, effectId: candidate.effectId, sourceKey: candidate.sourceKey });
  }
  const input = answers.length ? { ...before, tokenReplacementAnswers: [...(before.tokenReplacementAnswers ?? []), ...answers] } : before;
  const samples = [...(resume?.samples ?? [])];
  const rewindable = isRewindableRng(rng) ? rng : undefined;
  const rngStart = resume?.rngStart ?? rewindable?.getState();
  if (resume?.rngStart) rewindable?.setState(resume.rngStart);
  try {
    const result = apply(input, proposingAction, rewindable ?? replayTokenChoicePrefix(rng, samples));
    if (resume) result.state.totalActions += answers.length;
    return result;
  } catch (error) {
    if (!(error instanceof TokenProposalPause)) throw error;
    if (rngStart) rewindable?.setState(rngStart);
    const paused = error.state;
    paused.pendingReplacementChoice = { ...error.choice, resume: {
      before: structuredClone(before), action: proposingAction, answers, samples, ...(rngStart && { rngStart }),
    } };
    paused.totalActions += answers.length;
    return { state: paused, events: [] };
  }
}
