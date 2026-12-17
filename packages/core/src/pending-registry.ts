/**
 * P3.1 step 1 — pending registry (read-only declarations).
 *
 * This module is DATA ONLY. It declares, at compile time, two exhaustive
 * tables that a later step can consult when it replaces the hand-written
 * pending predicates in turn.ts / actions.ts:
 *
 *   1. STATE_KEY_CLASS — every GameState key, classified as
 *      "pending" (an outstanding choice / pause / queue that must be answered
 *      or drained before the game moves on) or "passive" (everything else).
 *      `satisfies Record<keyof GameState, …>` makes a newly added GameState key
 *      without a classification a compile error.
 *
 *   2. ACTION_ANSWER — every Action type, declaring which pending slot it
 *      answers, or "not-answer". `satisfies Record<Action["type"], …>` makes a
 *      newly added Action type without a declaration a compile error.
 *
 * Nothing in this file is consulted at runtime by the engine. No predicate in
 * turn.ts / actions.ts reads these tables yet, so behaviour is unchanged.
 *
 * Nested pending slots (inside activeShowdown / PlayerState) are not top-level
 * GameState keys; they are named explicitly in `PendingAnswer` so that an
 * answer relation can still point at them without widening GameState.
 *
 * Rule references: 355.10 (choices at resolution), 355.14 (split damage),
 * 372/373 (replacement order), 436 (Predict), 425 (Reveal), 826.4.b (Backline
 * order), 467.2.c.5 (Combat damage order), 750–753 (Remake), 398–407 (Playing a
 * triggered ability). The ruleBasis prefix for new entries is core-20261009:.
 */
import type { Action, GameState } from "./types.js";

/** Classification of a GameState key. */
export type StateKeyClass = "pending" | "passive";

/**
 * GameState key → class. Pending keys are outstanding tasks (a paused
 * resolution, an open choice, an open reveal/predict, or a queue of events
 * awaiting their trigger pass). Everything else is passive state.
 */
export const STATE_KEY_CLASS = {
  // ── passive: configuration, structure, counters, audit, hashes ──
  executionConfig: "passive",
  players: "passive",
  gearControlEffects: "passive",
  deathRecallGrants: "passive",
  spellDamageForCleanup: "passive",
  damageControllerForCleanup: "passive",
  turnPlayerId: "passive",
  firstPlayerId: "passive",
  phase: "passive",
  turnCount: "passive",
  hideIgnoreCostsThisTurn: "passive",
  cantPlayCardsThisTurn: "passive",
  activatedUsesThisTurn: "passive",
  damageModifiers: "passive",
  damageKillWatches: "passive",
  deathWatches: "passive",
  damageModifierSeq: "passive",
  battlefields: "passive",
  chain: "passive",
  nextTokenSerial: "passive",
  tokenReplacementAnswers: "passive",
  damageLedgerActive: "passive",
  turnLedgerActive: "passive",
  turnLedgerReads: "passive",
  priorityHolderId: "passive",
  turnState: "passive",
  focusHolderId: "passive",
  activeShowdown: "passive",
  chainPassSequence: "passive",
  showdownPassSequence: "passive",
  finalizationCounter: "passive",
  chainItemIdCounter: "passive",
  boardEntryCounter: "passive",
  trashEntryCounter: "passive",
  chainResolutionRecords: "passive",
  ruleEvents: "passive",
  recordEvents: "passive",
  eventVocabularyVersion: "passive",
  effectEventSeq: "passive",
  resolutionTraces: "passive",
  // B3 — admission mode marker (strict only): read-only config, never a pending answer.
  admission: "passive",
  isGameOver: "passive",
  winnerId: "passive",
  gameOverReason: "passive",
  totalActions: "passive",
  maxActions: "passive",
  versions: "passive",
  seed: "passive",
  movesThisTurn: "passive",
  trackAllUnitMoves: "passive",
  deathBatch: "passive",
  copyEffects: "passive",
  imposedTargetRestrictions: "passive",
  mightySnapshots: "passive",
  appliedMightReductions: "passive",
  predictRecords: "passive",
  additionalTurnQueue: "passive",
  regularTurnPlayerId: "passive",
  ownTurnsStarted: "passive",
  triggerPerformances: "passive",
  dealActions: "passive",
  preventions: "passive",
  // INTERCEPT-1 — 370.2 applied-interceptor ledger: bookkeeping, not an outstanding choice.
  proposalInterceptions: "passive",

  // ── pending: outstanding choices / pauses ──
  pendingDamageOrder: "pending",
  pendingInstructionCost: "pending",
  pendingWeaponmaster: "pending",
  pendingGearCopy: "pending",
  pendingNeekoLegend: "pending",
  pendingHandChoice: "pending",
  pendingSequentialChoice: "pending",
  pendingTokenPlacement: "pending",
  pendingSplit: "pending",
  pendingRevealPlay: "pending",
  pendingLookRecycle: "pending",
  pendingDiscard: "pending",
  pendingPlay: "pending", // includes the ShowOff / NameTag / additional-cost kinds
  playTimeWindow: "pending",
  pendingRemake: "pending",
  pendingTriggerCost: "pending",
  pendingCounterPayment: "pending",
  pendingRuneChoice: "pending", // DIANA-R2 P3 — "ready up to N runes" (Hwei)
  pendingSpellX: "pending", // XCOST-REBUILD — settlement X of a "Pay any amount" Spell (204.3.a)
  pendingCombatResume: "pending", // Combat
  pendingReplacementChoice: "pending",
  pendingEffectCount: "pending",
  predictChoice: "pending", // Predict
  handReveals: "pending", // Reveal (open hand reveals)
  deckReveals: "pending", // Reveal (open deck reveals)
  turnStartResume: "pending",
  expirationPending: "pending",

  // ── pending: queues awaiting their trigger pass (383.2.c) ──
  triggerQueue: "pending",
  scoredEvents: "pending",
  movedEvents: "pending",
  attackEvents: "pending",
  deathEvents: "pending",
  banishEvents: "pending",
  pendingTriggerEvents: "pending",
} as const satisfies Record<keyof GameState, StateKeyClass>;

/** Top-level GameState keys classified as pending. */
export type PendingStateKey = {
  [K in keyof typeof STATE_KEY_CLASS]: (typeof STATE_KEY_CLASS)[K] extends "pending" ? K : never;
}[keyof typeof STATE_KEY_CLASS];

/**
 * Nested pending slots that an Action may answer but that are not top-level
 * GameState keys.
 */
export type NestedPendingAnswer =
  | "battlefields.excessFacedown"
  | "activeShowdown.pendingBacklineOrder" // 826.4.b
  | "activeShowdown.pendingCombatDamageOrder" // 467.2.c.5
  | "players.delayedTokenEffects"; // Ending Phase delayed token battlefield choice

/** Every pending slot an Action can answer. */
export type PendingAnswer = PendingStateKey | NestedPendingAnswer;

/** What an Action type answers: a pending slot, or nothing (not-answer). */
export type AnswerOf = PendingAnswer | "not-answer";

/**
 * Action type → the pending slot it answers, or "not-answer".
 * Exhaustive over `Action["type"]` by `satisfies`.
 */
export const ACTION_ANSWER = {
  chooseExcessFacedown: "battlefields.excessFacedown",
  // ── not-answer: structural / always-legal / initiating actions ──
  mulligan: "not-answer",
  passPriority: "not-answer",
  beginShowdown: "not-answer",
  passInShowdown: "not-answer",
  endTurn: "not-answer",
  drawCard: "not-answer",
  channelRunes: "not-answer",
  concede: "not-answer",
  playCard: "not-answer",
  flowPlay: "not-answer",
  hideCard: "not-answer",
  playFromHidden: "not-answer",
  playFromTrash: "not-answer",
  moveUnit: "not-answer",
  // IVERN-REPLACE-1 — priority actions (439.3 / 439.7); they answer no pending slot.
  replaceBattlefield: "not-answer",
  swapBackBattlefield: "not-answer",
  equipGear: "not-answer",
  activateAbility: "not-answer",
  // Combat damage assignment has no player-facing producer in actions.ts
  // (combat.ts::assignDamage is an engine function); see report.
  assignDamage: "not-answer",

  // ── answers (1:1 with a pending slot) ──
  choosePredict: "predictChoice",
  chooseTriggerCost: "pendingTriggerCost",
  chooseCounterPayment: "pendingCounterPayment",
  chooseRuneReady: "pendingRuneChoice",
  chooseSpellX: "pendingSpellX",
  chooseAdditionalCostTarget: "pendingPlay",
  cancelPendingPlay: "pendingPlay",
  payAdditionalCost: "pendingPlay",
  declineAdditionalCost: "pendingPlay",
  choosePlayTimeOption: "playTimeWindow",
  declinePlayTimeOption: "playTimeWindow",
  chooseHandCard: "pendingHandChoice",
  chooseDiscardCard: "pendingDiscard",
  declineDiscardCost: "pendingDiscard",
  chooseOpponentMove: "pendingDiscard",
  chooseSequentialUnit: "pendingSequentialChoice",
  chooseResolutionOption: "pendingSequentialChoice",
  chooseSpellName: "pendingSequentialChoice",
  chooseTokenDestination: "pendingTokenPlacement",
  chooseSplit: "pendingSplit",
  chooseDamageOrder: "pendingDamageOrder",
  chooseCombatDamageOrder: "activeShowdown.pendingCombatDamageOrder",
  chooseBacklineOrder: "activeShowdown.pendingBacklineOrder",
  chooseRevealPlay: "pendingRevealPlay",
  chooseLookRecycle: "pendingLookRecycle",
  chooseEffectCount: "pendingEffectCount",
  chooseBuffUnit: "pendingEffectCount",
  chooseDelayedTokenBattlefield: "players.delayedTokenEffects",
  remakeChoices: "pendingRemake",
  chooseInstructionCost: "pendingInstructionCost",
  chooseWeaponmasterEquip: "pendingWeaponmaster",
  chooseGearCopy: "pendingGearCopy",
  chooseNeekoLegend: "pendingNeekoLegend",
  chooseReplacementEffect: "pendingReplacementChoice",
  finalizeTrigger: "triggerQueue",
} as const satisfies Record<Action["type"], AnswerOf>;

/** Action types that answer some pending slot (every non-"not-answer" entry). */
export type AnsweringActionType = {
  [T in keyof typeof ACTION_ANSWER]: (typeof ACTION_ANSWER)[T] extends "not-answer" ? never : T;
}[keyof typeof ACTION_ANSWER];
