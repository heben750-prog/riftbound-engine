/**
 * Turn structure: processes the automatic phases of a turn.
 *
 * Core Rules 2026-07-16:
 * - 315: Start of Turn
 *   - 315.1: Awaken Phase — Ready all game objects (rule 415)
 *   - 315.2: Beginning Phase — Beginning Step + Scoring Step (rule 467)
 *   - 315.3: Channel Phase — Channel 2 runes (3 for second player's first turn, rule 487.7)
 *   - 315.4: Draw Phase — Draw 1 card (Burn Out if empty, rule 431)
 * - 316: Main Phase — Rune Pool empties (rule 167), player takes actions
 * - 317: Ending Phase — Heal units, expire effects, clear pool
 *
 * Victory is NEVER checked inline here: after the Scoring Step the Cleanup
 * victory task runs (323.1 — points >= Victory Score AND more than any
 * opponent). See victory.ts / scoring.ts.
 *
 * These functions operate IN-PLACE on the state (they are called by
 * applyAction, which already deep-cloned the state).
 */
import { isUnitInstance } from "./unit-type.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { getCardDefinition, isReadyBlocked } from "./carddefs.js";
import { bearerOf, killGear } from "./gear.js";
import { clearTurnLedgers } from "./turn-ledger.js";
import { UnsupportedRule, killBoardCard } from "./effects.js";
import { channelRunes, clearRunePool, readyAllRunes } from "./resources.js";
import { drawWithBurnOut } from "./burnout.js";
import { applyHold } from "./scoring.js";
import { checkVictoryAtCleanup } from "./victory.js";
import { loseUnoccupiedBattlefields, runCleanupTasks } from "./cleanup.js";
import { clearMarkedDamage, expireModifiers, hasGrantedKeyword } from "./effects.js";
import { expireNextCardDiscounts, KILL_AT_END_OF_TURN_KEYWORD } from "./next-card-discount.js";
import { expireCopyEffectsAtEndOfTurn } from "./copy.js";
import { baseCardsControlledBy } from "./base-control.js";
import { clearFacedownViewGrants } from "./facedown-view.js";
import { isTokenEntity } from "./tokens.js";
import { hasTemporary } from "./temporary.js";
import {
  runTriggerPass,
  clearTriggerPerformances,
  autoFinalizeTriggers,
  collectTriggeredAbilities,
  drainScoreTriggerEvents,
  pendingTriggers,
  triggerQueueOf,
  pushTriggerEvent,
} from "./triggers.js";
import type { Rng } from "./rng.js";
import { resolveNewestFinalized } from "./timing.js";
// 423.1.a: the discard pause signal (import-free module, so no timing/discard cycle here).
import { DiscardPauseSignal } from "./discard-signal.js";
import { resetPlayedThisTurn } from "./legion.js";
import { enqueueDelayedEffects, expireCombatWinWatches } from "./delayed-effect.js";
import { excessFacedownField } from "./hidden.js";
import { resolveDelayedTokensAtEndOfTurn, pendingDelayedTokenBattlefield } from "./delayed-token.js";
import { clearDamageModifiersForTurn } from "./damage-modifiers.js";
import { clearDamageKillWatchesForTurn } from "./damage-kill-watch.js";
import { clearDeathWatchesForTurn } from "./death-watch.js";
import { dropDanglingDamageOrder } from "./damage-order.js";
import { unitsDontReadyInAwakenActive } from "./entry-ready.js";
import { markReady } from "./became-ready-stunned.js";
import { advanceTurnOwner, recordOwnTurnStarted } from "./additional-turns.js";
import { emitRuleEvent } from "./rule-events.js";

/**
 * Process the start of a turn: Awaken → Beginning → Channel → Draw → Main.
 *
 * Called after mulligan completes and after each endTurn transition.
 * If the game ends (e.g., victory score reached during the Cleanup after
 * scoring), processing stops and the phase is set to "gameOver".
 *
 * RNG is required for Burn Out (shuffling trash into main deck, rule 431);
 * if a Burn Out shuffle is needed without RNG the engine throws
 * UnsupportedRule instead of silently skipping the randomization.
 */
export function processTurnStart(state: GameState, rng?: Rng): void {
  if (state.isGameOver) return;
  emitRuleEvent(state, () => ({ type: "TurnStarted", playerId: state.turnPlayerId }), 2);
  const player = state.players[state.turnPlayerId];
  // Own-turn count for "your first/second/third turn" (Ol' Poro) — only once materialised.
  recordOwnTurnStarted(state);

  // Reset per-turn counters at the very start (before any scoring, rule 470)
  player.scoredBattlefieldIndices = [];
  player.actionsThisTurn = 0;
  resetPlayedThisTurn(state, state.turnPlayerId);

  // 315.1: Awaken Phase — Ready all game objects (rule 415)
  state.phase = "awaken";
  readyAllRunes(player);
  readyAllUnits(state, state.turnPlayerId);
  runTriggerPass(state, drainScoreTriggerEvents(state));
  if (state.isGameOver || turnProcedureBlocked(state)) return;
  enterBeginningPhase(state, rng);
}

function enterBeginningPhase(state: GameState, rng?: Rng): void {
  // 315.2: Beginning Phase
  state.phase = "beginning";
  // 315.2.a: Beginning Step. Rule 383.2.a / 391.2: "at" the start of the
  // Beginning Phase is a point in time a Trigger's Condition can name, so the
  // step's arrival is the processed event triggers are evaluated against
  // (383.2.c). Its chain items must settle before the Scoring Step begins
  // (315.2.a: Beginning precedes Scoring; 335: no pending chain item may be
  // passed; 330 / 331: a chain item is a Closed State).
  runTriggerPass(state, [{ kind: "beginningPhase", playerId: state.turnPlayerId, zone: "none" }]);
  if (state.isGameOver) {
    state.phase = "gameOver";
    return;
  }
  // 816.1.b (Temporary "before scoring") is a STATE action, not a Chain item:
  // it runs at this boundary, unchanged, whether or not the Beginning chain
  // is settled. Only the Scoring Step waits for the Beginning Step to settle.
  // 323.5 (Cleanup task 4): a kill is a state change, so Battlefield control must
  // be settled BEFORE the Scoring Step reads `bf.controllerId` (scoring.ts::applyHold).
  // Deliberately NOT a full runCleanupTasks: that pass also kills lethal damage,
  // may Conquer, removes hidden cards and opens Showdowns — an observable
  // semantic change for matches that never hit this defect. Only the single
  // control-recompute task runs (no events, no other queues), and only when
  // something was actually removed.
  if (removeTemporaryPermanents(state)) loseUnoccupiedBattlefields(state);
  // Segment 1 (Beginning Step) ends here; the remainder runs once it settles.
  runBeginningStepTail(state, rng);
}

/**
 * 335 / 402 — the absolute "may the turn procedure advance" predicate. True
 * while the Chain holds anything, or any player answer is owed. It names the
 * same suspensions `drainEndOfTurnChain` / `endingPhaseOwesNonTriggerAnswer`
 * name, plus the Pending trigger queue. Absolute (not a delta): at a step
 * boundary the question is "is anything still open", not "did this pass add
 * work".
 *
 * `handReveals` / `deckReveals` are observable state (425.1.a.3), not an owed
 * answer, so they do not appear here. `predictChoice` is intercepted by the
 * action gate in `validateAction`, so it does not enter this predicate either.
 */
function turnProcedureBlocked(state: GameState): boolean {
  return pendingTriggers(state).length > 0 || turnProcedureOwesNonTriggerAnswer(state);
}

function turnProcedureOwesNonTriggerAnswer(state: GameState): boolean {
  return (
    state.chain.length > 0 ||
    state.pendingTriggerCost !== undefined ||
    state.pendingCounterPayment !== undefined ||
    state.pendingRuneChoice !== undefined ||
    state.pendingSpellX !== undefined ||
    state.pendingDiscard !== undefined ||
    state.pendingTokenPlacement !== undefined ||
    state.pendingSequentialChoice !== undefined ||
    state.pendingSplit !== undefined ||
    state.pendingDamageOrder !== undefined ||
    state.pendingRevealPlay !== undefined ||
    state.pendingLookRecycle !== undefined ||
    state.pendingInstructionCost !== undefined ||
    state.pendingEffectCount !== undefined ||
    state.pendingHandChoice !== undefined ||
    excessFacedownField(state) !== undefined ||
    state.pendingWeaponmaster !== undefined ||
    state.pendingGearCopy !== undefined ||
    state.pendingNeekoLegend !== undefined ||
    state.pendingPlay !== undefined ||
    state.pendingRemake !== undefined ||
    state.pendingReplacementChoice !== undefined ||
    state.playTimeWindow !== undefined ||
    state.pendingCombatResume !== undefined ||
    pendingDelayedTokenBattlefield(state) !== undefined
  );
}

/**
 * Beginning Step tail (315.2.a → 315.2.b): once the Beginning Step's chain is
 * settled, Temporary permanents "before scoring" are killed (816.1.b), then
 * the Scoring Step runs. If the Beginning Step is still open, the turn start
 * suspends at "afterBeginningStep" and nothing past it runs (334.2.a).
 */
function runBeginningStepTail(state: GameState, rng?: Rng): void {
  if (turnProcedureBlocked(state)) {
    state.turnStartResume = "afterBeginningStep";
    return;
  }
  // 315.2.b.2: the turn player Holds all their controlled battlefields in one task.
  scoreBattlefields(state, rng);
  if (state.isGameOver) return;

  const events = drainScoreTriggerEvents(state);
  collectTriggeredAbilities(state, events);
  if (events.filter(event => event.kind === "held").length > 1) {
    const queue = triggerQueueOf(state);
    const holds = queue.filter(entry => entry.eventKind === "held");
    if (holds.length > 1) {
      const group = queue.reduce((highest, entry) => Math.max(highest, entry.simultaneousGroup ?? 0), 0) + 1;
      for (const entry of holds) entry.simultaneousGroup = group;
    }
  }

  // Cleanup after the scoring step (319.2) — victory task (323.1)
  checkVictoryAtCleanup(state);
  if (state.isGameOver) return;
  autoFinalizeTriggers(state);

  // Hold-side convergence contract (spec R1 / 334.2.a): a Scoring Step that
  // put an ability on the Chain (or left one Pending) suspends the turn start
  // at "afterScoring" until it settles.
  if (turnProcedureBlocked(state)) {
    state.turnStartResume = "afterScoring";
    return;
  }

  continueTurnStartAfterScoring(state, rng);
}

/**
 * 444.1.b Example: true while `playerId` controls a permanent on their Board
 * whose definition carries the static "Skip your Draw Phase"
 * (`skipsControllerDrawPhase`). Gears live in the controller's `base` array.
 */
function controlsDrawPhaseSkipper(state: GameState, playerId: PlayerId): boolean {
  return baseCardsControlledBy(state, playerId).some(
    (card) =>
      card.controllerId === playerId &&
      card.zone === "base" &&
      getCardDefinition(card.entityId)?.skipsControllerDrawPhase === true,
  );
}

/**
 * The remaining automatic phases once the Scoring Step and its trigger check
 * are settled: Channel → Draw → Main (315.3 / 315.4 / 316).
 *
 * Split out of processTurnStart so it can also be driven by
 * `resumeTurnStartIfSettled` after a Score-triggered Chain has finished
 * resolving without duplicating any of the phase logic.
 */
function continueTurnStartAfterScoring(state: GameState, rng?: Rng): void {
  const player = state.players[state.turnPlayerId];

  // 315.3: Channel Phase — channel 2 runes (3 if extra channel, rule 487.7)
  state.phase = "channel";
  const channelCount = player.hasExtraChannel ? 3 : 2;
  channelRunes(state, player.id, channelCount, { reason: "phase" });
  player.hasExtraChannel = false;

  // 444.1.b / 444.2 / 444.4: "Skip your Draw Phase" is a Replacement
  // Effect that replaces the Draw Phase with nothing (the phase never occurs,
  // so nothing is drawn and no Burn Out can happen; 444.2.a nothing triggers
  // on it). Read live from the turn player's Board.
  if (!controlsDrawPhaseSkipper(state, state.turnPlayerId)) {
    // 315.4: Draw Phase — draw 1 card (Burn Out if empty, rule 431)
    state.phase = "draw";
    drawWithBurnOut(state, state.turnPlayerId, 1, rng, "drawPhase");
    if (state.isGameOver) {
      // 431.3.c.1 immediate win already set gameOver
      state.phase = "gameOver";
      return;
    }
  }

  // 316: Main Phase
  state.phase = "main";
  state.priorityHolderId = state.turnPlayerId;
  // 316.3: Rune Pool empties (rule 167)
  state.players.forEach(clearRunePool);
  enqueueDelayedEffects(state, "nextControllerMain");
  runTriggerPass(state, [{ kind: "mainPhase", playerId: state.turnPlayerId, zone: "none" }]);
}

/**
 * Resume a turn start suspended at a segment boundary (334.2.a: complete the
 * step, pause for the tasks it raised, then continue).
 *
 * Reentrant and absolute: it does nothing unless the recorded position is
 * open AND `turnProcedureBlocked` is false (340.2 Open State, 402 nothing
 * Pending). Otherwise it advances from the recorded boundary to the next
 * boundary that must pause, or to the Main Phase, and records a new pause if
 * one is needed. A call on a still-blocked state is a no-op; it never skips a
 * boundary.
 *
 * `afterBeginningStep`: Temporary removal (816.1.b), Scoring Step, Score
 * trigger pass, victory check, then the Channel/Draw/Main segment.
 * `afterScoring`: the Channel/Draw/Main segment.
 *
 * The caller owns the FEPR loop; this function never resolves anything itself.
 *
 * @returns true when the turn start advanced past a suspension.
 */
export function resumeTurnStartIfSettled(state: GameState, rng?: Rng): boolean {
  const resume = state.turnStartResume;
  if (resume === undefined && state.phase !== "awaken") return false;
  if (state.isGameOver) return false;
  if (turnProcedureBlocked(state)) return false;
  delete state.turnStartResume;
  if (state.phase === "awaken") {
    enterBeginningPhase(state, rng);
  } else if (resume === "afterBeginningStep") {
    runBeginningStepTail(state, rng);
  } else {
    continueTurnStartAfterScoring(state, rng);
  }
  return true;
}

/** Upper bound on Chain resolutions inside one Ending Step (self-trigger guard). */
export const END_OF_TURN_RESOLVE_LIMIT = 64;

/**
 * Resolve the Chain built by the 317.1 Ending Step until it is empty or a
 * player answer is owed.
 *
 * @returns true when the Chain is empty and nothing is awaiting an answer.
 * @throws Error when more than END_OF_TURN_RESOLVE_LIMIT resolutions happen
 *   (a trigger re-arming itself).
 */
export function drainEndOfTurnChain(
  state: GameState,
  rng?: Rng,
  resolve: (s: GameState, r?: Rng) => void = resolveNewestFinalized,
): boolean {
  let resolved = 0;
  while (!state.isGameOver) {
    if (
      state.pendingTriggerCost !== undefined ||
    state.pendingCounterPayment !== undefined ||
    state.pendingRuneChoice !== undefined ||
    state.pendingSpellX !== undefined ||
      state.pendingDiscard !== undefined ||
      state.pendingTokenPlacement !== undefined ||
      state.pendingSequentialChoice !== undefined ||
      state.pendingSplit !== undefined ||
      state.pendingDamageOrder !== undefined ||
      state.pendingRevealPlay !== undefined ||
      state.pendingLookRecycle !== undefined ||
      state.pendingInstructionCost !== undefined ||
      // R47 — an "up to N" choice or an outstanding additional cost blocks the
      // Ending Step: the Chain must not be drained past an unanswered question.
      state.pendingEffectCount !== undefined ||
      pendingTriggers(state).length > 0
    ) {
      return false;
    }
    if (state.chain.length === 0) return true;
    if (resolved >= END_OF_TURN_RESOLVE_LIMIT) {
      throw new Error(
        `Ending Step: more than ${END_OF_TURN_RESOLVE_LIMIT} chain resolutions — a triggered ability is re-arming itself`,
      );
    }
    const before = state.chain.slice();
    try {
      resolve(state, rng);
    } catch (error) {
      // 317.1 / 437.1: the top item stays open after publishing its Predict choice
      // until choosePredict resumes it.
      if (!(error instanceof DiscardPauseSignal) ||
          (!state.pendingDiscard && !state.pendingRevealPlay && !state.pendingTokenPlacement &&
           state.chain.at(-1)?.triggeredPredictWindow !== "open")) throw error;
      return false;
    }
    resolved++;
    // Nothing left the Chain and no new item arrived: the resolution paused on
    // an answer this loop cannot give (e.g. a hand choice) — hand control back.
    if (state.chain.length === before.length && before.every((i, k) => state.chain[k] === i)) {
      return false;
    }
  }
  return true;
}

/**
 * 317 / 402 — does a suspended Ending Phase owe a answer other than the answer
 * to a Pending triggered ability? Names the same pauses `drainEndOfTurnChain`
 * and `processEndTurn` return on, plus the Chain itself (340.2: a resolution
 * waits on Priority). A Pending trigger in the queue is NOT included here: its
 * answer is a `finalizeTrigger`, which `applyEndTurn` checks per entry.
 */
export function endingPhaseOwesNonTriggerAnswer(state: GameState): boolean {
  if (state.expirationPending) return turnProcedureOwesNonTriggerAnswer(state);
  return (
    state.chain.length > 0 ||
    state.pendingTriggerCost !== undefined ||
    state.pendingCounterPayment !== undefined ||
    state.pendingRuneChoice !== undefined ||
    state.pendingSpellX !== undefined ||
    state.pendingDiscard !== undefined ||
    state.pendingTokenPlacement !== undefined ||
    state.pendingSequentialChoice !== undefined ||
    state.pendingSplit !== undefined ||
    state.pendingDamageOrder !== undefined ||
    state.pendingRevealPlay !== undefined ||
    state.pendingLookRecycle !== undefined ||
    state.pendingInstructionCost !== undefined ||
    state.pendingEffectCount !== undefined ||
    pendingDelayedTokenBattlefield(state) !== undefined
  );
}

/**
 * 317 / 402 — does a suspended Ending Phase owe any answer? A suspension for
 * which this is false has no answer any player can give, so `applyEndTurn`
 * refuses it explicitly instead of parking the game in an Ending Phase nobody
 * can leave.
 */
export function endingPhaseOwesAnswer(state: GameState): boolean {
  return endingPhaseOwesNonTriggerAnswer(state) || pendingTriggers(state).length > 0;
}

/**
 * Process the end of a turn: Ending Phase → transition to next player.
 *
 * Called by the endTurn action. After this, processTurnStart is called
 * for the next player (unless the game is over).
 */
export function processEndTurn(
  state: GameState,
  rng?: Rng,
  options: { resumeAfterDelayedTokenChoice?: boolean; resumeEndStepDrain?: boolean } = {},
): boolean {
  if (state.expirationPending) {
    if (turnProcedureBlocked(state)) return false;
    delete state.expirationPending;
    return processExpiration(state, rng);
  }
  if (state.phase !== "ending") {
    for (const owner of state.players) {
      for (const card of owner.banishment) {
        if (card.banishmentPermission?.controllerId === state.turnPlayerId) delete card.banishmentPermission;
      }
    }
  }
  state.phase = "ending";

  // Resumption (only via the chooseDelayedTokenBattlefield action) after a
  // suspended delayed-token battlefield choice. The
  // end-of-turn trigger pass already ran and settled for THIS turn, so it must
  // not run a second time (an end-of-turn trigger would fire twice, 383.3.e.1).
  // The phase re-enters directly at the delayed-token settlement below.
  if (options.resumeAfterDelayedTokenChoice !== true) {
    // 317.1: Ending Step — end-of-turn game effects run here, before the
    // 317.2 Expiration Step's cleanup, so "at the end of your turn" abilities
    // see the board as it was at the end of the turn (383.2.c evaluates the
    // Condition after the named point is processed).
    // Batch K: `resumeEndStepDrain` re-enters ONLY the Chain drain after a paused
    // end-of-turn "up to N" choice (Sona Harmonious, 388.2) was answered — the
    // endOfTurn event and trigger pass already ran for this turn (383.3.e.1).
    if (options.resumeEndStepDrain !== true) {
    pushTriggerEvent(state, { kind: "endOfTurn", playerId: state.turnPlayerId, zone: "none" });
    // M4 (D10): Delayed Abilities created this turn are generated now as Pending
    // trigger entries (queued AFTER the ordinary end-of-turn triggers detected by the
    // same pass); the controller orders several, a lone one is finalized onto the
    // Chain. They are never executed directly (391.1/391.2).
    if (state.players.some((p) => p.delayedEffects !== undefined)) {
      collectTriggeredAbilities(state, drainScoreTriggerEvents(state));
      enqueueDelayedEffects(state);
      autoFinalizeTriggers(state);
    } else {
      runTriggerPass(state, drainScoreTriggerEvents(state));
    }
    }
    // 317.1 / 340.1: the abilities that just went on the Chain resolve BEFORE
    // 317.3 hands the turn over (and before 317.2 cleanup), else they would be
    // resolved on the opponent's turn against a changed board.
    const settled = drainEndOfTurnChain(state, rng);
    if (state.isGameOver) {
      state.phase = "gameOver";
      return false;
    }
    // A player answer is owed (trigger cost / discard / instruction cost, or a
    // Pending trigger): the Ending Phase stays suspended, nothing past it runs.
    if (!settled) return false;
  }

  // 317.1 / 440.1: delayed "at end of turn, create tokens" effects resolve
  // here — after the end-of-turn trigger pass has settled and BEFORE the
  // 317.2 Expiration Step, so the tokens exist while the turn that scheduled
  // them is still that turn. The records were captured at schedule time
  // (controller / spec / count), so the source leaving the Board does not
  // cancel them. Each record is consumed exactly once.
  resolveDelayedTokensAtEndOfTurn(state);
  if (state.isGameOver) {
    state.phase = "gameOver";
    return false;
  }
  // 355.10.d "to a SINGLE battlefield": the battlefield is chosen NOW, in the
  // Ending Step, not when the effect was scheduled. The record parks itself
  // and the whole Ending Phase suspends until its controller answers
  // (`chooseDelayedTokenBattlefield` → applyAction → this function again).
  if (pendingDelayedTokenBattlefield(state) !== undefined) return false;

  // Boy Who Shattered Time (rad-139-167): a unit given "Kill me at end of turn." is killed in the Ending
  // Step (317.1), before the Expiration Step removes the rider (317.2.c). Direct pass, the same shape as
  // the Temporary removal (816.1.b); no event is queued, so the Ending Step cannot re-enter here.
  killUnitsWithEndOfTurnRider(state);
  if (state.isGameOver) {
    state.phase = "gameOver";
    return false;
  }

  return processExpiration(state, rng);
}

function processExpiration(state: GameState, rng?: Rng): boolean {
  // 317.2: Expiration Step — invokes an Ending Special Cleanup (317.2.a).
  // The normal Cleanup tasks (rule 323) run within it. Critically, task
  // 323.5 ("Players lose control of any controlled Battlefields without
  // their Units occupying them...") MUST run here — BEFORE 317.3 hands the
  // turn over — so that the next player's Scoring Step (315.2.b, Hold,
  // rule 471.2) only scores Battlefields still Controlled at that time.
  // Running this cleanup only after the whole turn transition would let an
  // unoccupied Battlefield be Held for a point it should never score.
  // End-of-turn prevention expires at the boundary being crossed, while
  // turnCount still identifies the ending turn until task 317.3 below.
  runCleanupTasks(state, rng, state.turnCount + 1, applyExpirationTasks);
  // Rule 323.1 (core-rules-20261009-collapsed.txt, line 41) checks victory first.

  if (state.isGameOver) return false;

  if (!state.pendingReplacementChoice) runTriggerPass(state, drainScoreTriggerEvents(state));
  if (turnProcedureBlocked(state)) {
    state.expirationPending = true;
    return false;
  }

  const player = state.players[state.turnPlayerId];
  for (const participant of state.players) participant.scoredBattlefieldIndices = [];
  player.actionsThisTurn = 0;
  emitRuleEvent(state, () => ({ type: "TurnEnded", playerId: state.turnPlayerId }), 2);
  advanceTurnOwner(state);
  state.turnCount++;
  return true;
}

function applyExpirationTasks(state: GameState): void {
  collectTriggeredAbilities(state, drainScoreTriggerEvents(state));
  // 317.2.b: Heal all Units (damage cleared, rule 143.3.b.1) // RULE-DELETED-IN-1.5: 待语义复核
  healAllUnits(state);

  // 423.1.a.2: "Stunned Units lose the Stunned status during step 3d of the
  // end of turn cleanup." Stun lasts for the turn only. This is a narrow,
  // targeted clear of the `stunned` status alone — it must NOT be folded into
  // a blanket "reset every modifier" pass, which would also wipe statuses
  // (Hidden, Empowered) and Temporary Modifications that survive the turn
  // boundary on their own schedules (124.1 / 317.2.c).
  clearStunnedStatus(state);
  // VEX — "can't move this turn" (Vex Apathetic, unl-150-219): instance-level
  // restriction expires with the turn (317.2.c). Delete (not false/zero) so an
  // untouched game serializes and hashes identically to before this field existed.
  clearCannotMoveThisTurn(state);

  // R86 — Shadow Watcher (unl-037-219): the Beginning Phase death record lasts
  // only for this turn. Delete (not zero) so an untouched game hashes unchanged.
  for (const player of state.players) delete player.unitDiedInBeginningPhaseThisTurn;
  // F-B — this-turn ledger (unit deaths) expires with the turn (317.2.c).
  clearTurnLedgers(state);
  expireNextCardDiscounts(state);
  // P1a — Bushwhack / Confront "units enter ready this turn" records (317.2.c).
  for (const player of state.players) delete player.unitsEnterReadyThisTurn;
  // P1b-1 — Guerilla Warfare "hide ignoring costs" and Stand United "+1 extra
  // Might on buffs" records (317.2.c). Delete, not zero, so an untouched game hashes unchanged.
  delete state.hideIgnoreCostsThisTurn;
  // Brynhir Thundersong "opponents can't play cards this turn" lock (317.2.c). Delete, not zero.
  delete state.cantPlayCardsThisTurn;
  for (const player of state.players) delete player.buffsGiveExtraMightThisTurn;
  // P1b-2a — Black Market "once on their turn" use ledger (317.2.c).
  delete state.activatedUsesThisTurn;

  // 317.2.c: All "this turn" effects expire — temporary Might modifiers
  // (rule 143.2.c) granted this turn end here. expireModifiers removes every
  // untilEndOfTurn modifier and refreshes the cached buffs sum.
  const expired = expireModifiers(state, "untilEndOfTurn");
  if (expired.length > 0) {
    state.resolutionTraces.push(
      `Ending Phase: expired ${expired.length} "this turn" Might modifier(s) (rule 317.2.c)`,
    );
  }

  // 317.2.c / 479.1.b: "this turn" COPY effects expire in the same step. The
  // copy's own traits are restored and the record is dropped, so the state
  // hash returns to what it would be without the copy. A game with no copy
  // effect writes no trace and no field (hash-neutral).
  const expiredCopies = expireCopyEffectsAtEndOfTurn(state);
  if (expiredCopies.length > 0) {
    state.resolutionTraces.push(
      `Ending Phase: expired ${expiredCopies.length} "until end of turn" copy effect(s) (${expiredCopies.join(", ")}) (rule 317.2.c)`,
    );
  }

  // 317.2.c: "this turn" facedown-view permissions (Scuttle Crab) expire here.
  // The record also carries its `turnCount`, so a suspended Ending Phase that
  // never reaches this line still cannot leak the permission into the next
  // turn (facedown-view.ts checks the turn at read time). No trace is written:
  // the grant is audit-quiet like the Reveal registry.
  clearFacedownViewGrants(state);

  // 317.2.d: Rune Pool empties (rule 167)
  state.players.forEach(clearRunePool);

  // 317.2: all "this turn" effects expire. The trigger performance ledger
  // (383.3.e.1 "once each turn") expires alongside temporary modifiers.
  clearTriggerPerformances(state);
  // Lotus L1 — "this turn" damage modifiers expire here (317.2.c). Absent key = no-op.
  clearDamageModifiersForTurn(state);
  // Imperial Decree watches are "this turn" delayed triggers (317.2.c). Absent key = no-op.
  clearDamageKillWatchesForTurn(state);
  // Deadly Flourish death watches are "this turn" delayed triggers (317.2.c). Absent key = no-op.
  clearDeathWatchesForTurn(state);
  expireCombatWinWatches(state);
  // Lotus L3: a pending damage order whose chain item is gone cannot be answered — drop it.
  dropDanglingDamageOrder(state);
}

// ─── Helpers ─────────────────────────────────────────────────

/**
 * 816 [Temporary]: "At the start of this permanent's controller's Beginning
 * Phase, before scoring, kill this."
 *
 * Runs in the Beginning Step (315.2.a), BEFORE the Scoring Step (315.2.b), as
 * a state action — never as a Chain item. The permanent's removal is therefore
 * already visible to scoring: its static auras and any Deflect it projected are
 * gone before a Battlefield is Held.
 *
 * Two sources of the keyword, because a token is not a card:
 *  - A TOKEN carries [Temporary] on its instance (`isTemporaryToken`, 816.3 /
 *    187.2) — there is no registered definition to read. A token that leaves
 *    the Board ceases to exist (186.1), so it is detached, never moved to
 *    Trash, and produces no death record.
 *  - A CARD carries it as the printed definition flag `temporary: true` and
 *    follows the pre-existing kill path (Gear → `killGear`).
 *
 * Scope and ordering:
 *  - Only permanents CONTROLLED by the TURN PLAYER: the trigger condition is
 *    the CONTROLLER's Beginning Phase starting (816.1.c), so an opponent's
 *    Temporary permanent is untouched during another player's turn.
 *  - Token scanning crosses EVERY Base array, not just the turn player's: a
 *    token's physical Base is its creator's, while 816.1.c keys on CONTROL.
 *  - Both storage areas are scanned (Base arrays and Battlefield unit arrays).
 *    Gear live in their controller's Base array; Units can be in either.
 *  - A Temporary permanent that already left the Board is simply not found
 *    and is never killed twice.
 *  - 816.2: multiple instances of Temporary are redundant — one removal.
 *
 * Temporary MIGHT/DEFLECT MODIFIERS are a different concept (143.2.c, 317.2.c)
 * and are NOT touched here; only Temporary PERMANENTS are removed.
 */
/**
 * Boy Who Shattered Time (rad-139-167) — "Kill me at end of turn." rider. Every Unit on the Board that
 * carries the rider (a ledger keyword, effects.ts::grantKeyword, 815.2-style passive grant) is killed
 * through the ordinary death pipeline. Hidden cards are not Units (811) and are skipped. A unit killed
 * earlier in this pass is not revisited (it is no longer on the Board).
 */
function killUnitsWithEndOfTurnRider(state: GameState): void {
  const doomed: CardInstance[] = [];
  for (const player of state.players) {
    for (const card of player.base) {
      if (isUnitInstance(card) && card.hidden !== true && hasGrantedKeyword(card, KILL_AT_END_OF_TURN_KEYWORD)) doomed.push(card);
    }
  }
  for (const bf of state.battlefields) {
    for (const card of bf.units) {
      if (isUnitInstance(card) && card.hidden !== true && hasGrantedKeyword(card, KILL_AT_END_OF_TURN_KEYWORD)) doomed.push(card);
    }
  }
  for (const card of doomed) {
    const outcome = killBoardCard(state, card, "effect-kill", card.ownerId);
    state.resolutionTraces.push(
      `end-of-turn-rider:${card.entityId}:${outcome} ("Kill me at end of turn", 317.1)`,
    );
  }
}

function removeTemporaryPermanents(state: GameState): boolean {
  const turnPlayerId = state.turnPlayerId;

  // Snapshot the affected permanents first: killing mutates the arrays being
  // scanned (killGear splices the Base array), so iterating live would skip
  // entries. Deterministic order: Base arrays in player order, then
  // Battlefield order. A Set keeps a token from being queued twice when it is
  // both a token and (hypothetically) definition-temporary.
  const doomed: CardInstance[] = [];
  const seen = new Set<string>();
  const queue = (card: CardInstance): void => {
    if (seen.has(card.instanceId)) return;
    seen.add(card.instanceId);
    doomed.push(card);
  };

  const consider = (card: CardInstance): void => {
    if (card.controllerId !== turnPlayerId || !hasTemporary(state, card) || survivesWhileAttached(card)) return;
    const location = bearerOf(state, card) ?? card;
    const field = location.battlefieldIndex === undefined ? undefined : state.battlefields[location.battlefieldIndex];
    if (location.zone === "battlefield" && field?.units.some(source => source.controllerId === card.controllerId &&
      getCardDefinition(source.copiedRulesEntityId ?? source.entityId)?.suppressesFriendlyTemporaryHere)) return;
    queue(card);
  };
  for (const player of state.players) {
    for (const card of player.base) consider(card);
  }
  for (const battlefield of state.battlefields) {
    for (const card of battlefield.units) consider(card);
    for (const gear of battlefield.deployGears ?? []) consider(gear);
  }

  // True iff a Temporary Unit or token actually left the Board (a replaced or
  // already-gone kill does not count) — the caller's trigger for a Cleanup.
  // Only Units/tokens occupy Battlefields, so only they can change control.
  let removed = false;
  for (const card of doomed) {
    // 816.1.b / 186.1 / 187.2: "kill this" is a death for a Temporary TOKEN too —
    // it dies through the shared death path (death record, Beginning Phase
    // record, Deathknell), lands in Trash, and THEN ceases to exist (186.1).
    // A replacement window that takes the kill is not a death: the token stays.
    // A token already gone is skipped (idempotent repeated cleanup).
    if (isTokenEntity(card.entityId)) {
      const onBoard =
        state.players.some((p) => p.base.includes(card)) ||
        state.battlefields.some((bf) => bf.units.includes(card) || (bf.facedownCards ?? []).includes(card));
      if (!onBoard) continue;
      if (killBoardCard(state, card, "effect-kill", card.ownerId) !== "killed") continue;
      removed = true;
      state.resolutionTraces.push(
        `temporary-token-cease:${card.entityId}@beginning (816.1.b, before scoring; 186.1)`,
      );
      continue;
    }

    if (card.cardType === "Gear" && !isUnitInstance(card)) {
      // Gear is not a Unit and never occupies a Battlefield (323.5 counts Units
      // only), so a Gear kill cannot change control and is not a Cleanup trigger.
      killGear(state, card, "temporary");
    } else if (isUnitInstance(card)) {
      // 816.1.b / 148.1.a.4: "kill this" — a Temporary Unit dies through the
      // shared death path, so it goes to its owner's Trash, its attached Gear
      // detaches (436.4.b), and [Deathknell] is raised (428). A replacement
      // window that takes the kill leaves the Unit on the Board (370.1.a.1).
      if (killBoardCard(state, card, "effect-kill", card.ownerId) !== "killed") continue;
      removed = true;
    } else {
      throw new UnsupportedRule(
        "816",
        `[Temporary] removal of cardType "${card.cardType}" is not implemented — instanceId ${card.instanceId}`,
      );
    }
    state.resolutionTraces.push(
      `temporary-kill:${card.entityId}@beginning (816.1.b, before scoring)`,
    );
  }
  return removed;
}

/**
 * True when the card prints the ATTACHED-CONDITIONAL variant of [Temporary]
 * (Spinning Axe: "If this is unattached, kill it …") and is currently attached.
 */
function survivesWhileAttached(card: CardInstance): boolean {
  const def = getCardDefinition(card.entityId);
  return def?.temporaryUnattachedOnly === true && card.attachedToInstanceId !== undefined;
}

/**
 * Ready all units controlled by the given player.
 * Rule 416.3.a: During the Awakening Phase, players Ready all non-spell
 * Game Objects they Control.
 *
 * Round 45 WP-B — 416.1.b: an object whose definition says "I can't be
 * readied." ignores the Awakening Ready as well; the restriction is static
 * and continuous, not a one-shot effect shield. The unit keeps its current
 * Exhausted/Ready state and nothing is thrown (415.1.c: nothing happens). // RULE-DELETED-IN-1.5: 待语义复核
 * Every Ready entry point consults `isReadyBlocked` (the same predicate as
 * effects.ts::readyUnit and the rune readies).
 *
 * @returns how many units actually changed state (observable for tests/logs;
 *          callers in the turn pipeline may ignore it).
 */
function readyAllUnits(state: GameState, playerId: PlayerId): number {
  const player = state.players[playerId];
  let readied = 0;
  // P1a / Firebrand Raider#4 — "Units don't ready during the Awaken Phase."
  // While such a permanent is on the Board, no Unit (any player's, the source
  // included) readies here. Runes, Legend and Gear are unaffected.
  const unitsHeld = unitsDontReadyInAwakenActive(state);
  const ready = (unit: CardInstance): void => {
    if (!unit.exhausted) return;
    if (isReadyBlocked(unit, state)) return;
    if (unitsHeld && isUnitInstance(unit)) return;
    unit.exhausted = false;
    // R87 — the Awakening Phase is a real ready path (416.3.a); it emits the
    // same "becameReady" event as an effect-driven Ready (gated on a consumer).
    markReady(state, unit, playerId);
    readied++;
  };

  // Champion
  if (player.championZone) ready(player.championZone);

  // Legend Zone — 416.3.a: the Legend is a non-spell Game Object (174.2.b);
  // an exhausted Legend (e.g. Lee Sin's [Exhaust] cost) readies too.
  if (player.legendZone) ready(player.legendZone);
  // 174.2.b / 416.3.a: Created Legends (Neeko etc.) live in `createdLegends`
  // and are equally non-spell Game Objects in the Legend Zone.
  for (const created of player.createdLegends ?? []) ready(created);

  // Units at base — 416.3.a "ready all game objects YOU control". 182/188:
  // a Unit taken with Possession / Conscription lives in its OWNER's array, so
  // the control view is what decides who readies it (base-control.ts).
  for (const unit of baseCardsControlledBy(state, playerId)) {
    ready(unit);
  }

  // Units on battlefields
  for (const bf of state.battlefields) {
    for (const unit of bf.units) {
      if (unit.controllerId === playerId) ready(unit);
    }
    for (const gear of bf.deployGears ?? []) {
      if (gear.controllerId === playerId) ready(gear);
    }
  }
  return readied;
}

/**
 * 423.1.a.2: Stunned Units lose the Stunned status during step 3d of the end
 * of turn cleanup. Both players' Units are cleared (Stun is not scoped to the
 * turn player). Cards in a Non-Board zone cannot carry the status — 124.1
 * clears it on the way out — so only Board locations are scanned.
 *
 * Deliberately touches `stunned` ONLY. See the call site for why a blanket
 * status/modifier reset would be wrong.
 */
function clearStunnedStatus(state: GameState): void {
  let cleared = 0;
  for (const player of state.players) {
    // Champion Zone is a Non-Board zone (108.3) and can never be Stunned.
    for (const unit of player.base) {
      if (unit.stunned) {
        unit.stunned = false;
        cleared++;
      }
    }
    for (const bf of state.battlefields) {
      for (const unit of bf.units) {
        if (unit.stunned) {
          unit.stunned = false;
          cleared++;
        }
      }
    }
  }
  if (cleared > 0) {
    state.resolutionTraces.push(
      `Ending Phase: cleared Stunned from ${cleared} unit(s) (423.1.a.2)`,
    );
  }
}

/**
 * VEX — clear instance-level "can't move this turn" restrictions (317.2.c).
 *
 * Set by Vex Apathetic (unl-150-219) on the opponent's unit that was just played.
 * Like `clearStunnedStatus`, this touches the flag ONLY and scans all Board
 * locations (Base and Battlefield). Champion Zone is Non-Board and cannot carry
 * this restriction. We delete the property rather than setting it false so the
 * field is absent in serialization and the hash of an untouched game is unchanged.
 */
function clearCannotMoveThisTurn(state: GameState): void {
  let cleared = 0;
  for (const player of state.players) {
    for (const unit of player.base) {
      if (unit.cannotMoveThisTurn) {
        delete unit.cannotMoveThisTurn;
        cleared++;
      }
    }
    for (const bf of state.battlefields) {
      for (const unit of bf.units) {
        if (unit.cannotMoveThisTurn) {
          delete unit.cannotMoveThisTurn;
          cleared++;
        }
      }
    }
  }
  if (cleared > 0) {
    state.resolutionTraces.push(
      `Ending Phase: cleared cannotMoveThisTurn from ${cleared} unit(s) (317.2.c / Vex Apathetic)`,
    );
  }
}

/**
 * Heal all damage from all units (both players).
 * Rule 317.2.b: "Heal all Units" — damage is cleared at end of turn. // RULE-DELETED-IN-1.5: 待语义复核
 */
function healAllUnits(state: GameState): void {
  for (const player of state.players) {
    // Champion
    if (player.championZone) clearMarkedDamage(player.championZone);

    // Units at base
    for (const unit of player.base) {
      clearMarkedDamage(unit);
    }

    // Units on battlefields
    for (const bf of state.battlefields) {
      for (const unit of bf.units) {
        clearMarkedDamage(unit);
      }
    }
  }
}

/**
 * Score battlefields controlled by the turn player — the Scoring Step
 * (315.2.b): "The Turn Player Holds all Battlefields they Control."
 * Rule 471.2 (Hold), 470 (once per Battlefield per turn), 471.1.a.1
 * (Final Point restriction does NOT apply to Hold).
 *
 * Victory is NOT decided here — the Cleanup victory task (323.1) runs in
 * processTurnStart right after this step.
 */
function scoreBattlefields(state: GameState, rng?: Rng): void {
  for (let i = 0; i < state.battlefields.length; i++) {
    applyHold(state, state.turnPlayerId, i, rng);
    if (state.isGameOver) return;
  }
}
