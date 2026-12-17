/**
 * WP-A · Rule 355.1 — the Play-Time Choice Window.
 *
 * Rule evidence (Core Rules, rule lock core-20261009):
 *  - 355.1: the choices a player makes "as they play" a card are made BEFORE
 *    the card becomes a Chain Item / enters a Battlefield. 355.1.a spells out
 *    that this includes the choice of whether or not to pay an OPTIONAL
 *    ADDITIONAL COST.
 *  - 131.2 / 356.1: an additional cost is part of the total cost and is paid
 *    before finalization.
 *  - 422.3: a cost must be COMPLETABLE to be payable, so an optional cost with
 *    no legal payment is simply not offered. // RULE-DELETED-IN-1.5: 待语义复核
 *
 * WHAT THIS MODULE OWNS
 *   The window is the single record of "this play is between 'I chose the card'
 *   and 'the card is on the Chain', and these play-time choices are still
 *   unanswered". It is a pause: while `GameState.playTimeWindow` exists and is
 *   not committed, no other `playCard` may be validated (355.1 — the play-time
 *   step has not finished).
 *
 * WHAT THIS MODULE DOES NOT OWN
 *   The RUNTIME of each choice kind. Paying an additional cost still runs
 *   through `additional-cost.ts` and the `actions.ts` resume seam; this module
 *   only records that the choice exists, who owes the answer, and whether it
 *   has been committed. That keeps the 32-card rollout (deferred-1.5.json,
 *   `355.1`) additive: a card opts in by DECLARING `playTimeChoices`, and the
 *   declaration is what turns the window on for it.
 *
 * SLICE SCOPE (WP-A first slice): the `additional-cost` arm is wired
 * end-to-end (Gust Monk ven-101-166). The `instruction` arm is DECLARED and
 * enumerated but has no runtime resolver yet — a card that declares it and
 * reaches the window without a committer throws `UnsupportedRule` at commit
 * time rather than silently playing with the choice dropped.
 */
import type { GameState, PlayTimeChoice, PlayTimeChoiceId, PlayerId } from "./types.js";

/**
 * The minimal window shape stored on `GameState`.
 *
 * Minimal on purpose: the ANSWER is not stored here — it travels on the
 * resuming `playCard` action (`playTimeChoices` / `playTimeDeclined`, WP-0), so
 * the window holds no second source of truth. Only four facts are kept:
 * who owes the answer, which card is waiting, what is being asked, and whether
 * the window has been committed.
 */
export interface PlayTimeWindowState {
  playerId: PlayerId;
  instanceId: string;
  choices: readonly PlayTimeChoice[];
  committed: boolean;
}

/** A committed answer: the choice id, plus whether it was declined. */
export interface PlayTimeDecision {
  choiceId: PlayTimeChoiceId;
  declined: boolean;
}

/** Stable result shape for enumeration; `error` is set only on a real refusal. */
export interface PlayTimeChoiceOffer {
  choiceId: PlayTimeChoiceId;
  /** True when the choice is optional (355.1.a: "may"); only these can be declined. */
  optional: boolean;
  /** 422.3: a choice that cannot be completed is not offered at all. */ // RULE-DELETED-IN-1.5: 待语义复核
  payable: boolean;
}

/**
 * 355.1 — is a play-time choice window currently open?
 *
 * True iff `state.playTimeWindow` exists. A committed window is still "open"
 * until its owner closes it (`closePlayTimeWindow`), because the play has not
 * finished: the caller must not treat a committed-but-unclosed window as
 * permission to start another play.
 */
export function playTimeWindowOpen(state: GameState): boolean {
  return state.playTimeWindow !== undefined;
}

/**
 * 355.1 — open the window for a play that is suspended between "chosen" and
 * "on the Chain".
 *
 * Idempotent in the sense that matters: re-opening for the SAME pending play
 * (same player + same instance) refreshes the choice list instead of stacking a
 * second window, and opening for a different play while one is open is a
 * caller bug — it throws rather than silently dropping the outstanding answer.
 * The caller is the play path, which has already established that the play is
 * pausing (no second window is possible there).
 */
export function openPlayTimeWindow(
  state: GameState,
  init: { playerId: PlayerId; instanceId: string; choices: readonly PlayTimeChoice[] },
): PlayTimeWindowState {
  const open = state.playTimeWindow;
  if (open !== undefined) {
    if (open.playerId !== init.playerId || open.instanceId !== init.instanceId) {
      throw new Error(
        `openPlayTimeWindow: player ${open.playerId} still owes play-time choices for ${open.instanceId} (355.1) — ` +
          `cannot open a second window for player ${init.playerId} / ${init.instanceId}`,
      );
    }
  }
  const window: PlayTimeWindowState = {
    playerId: init.playerId,
    instanceId: init.instanceId,
    choices: [...init.choices],
    committed: false,
  };
  state.playTimeWindow = window;
  return window;
}

/**
 * 355.1 — the choices this player still has to answer, in declaration order.
 *
 * Pure: enumerates from the open window, never mutates. Returns `[]` when no
 * window is open, when the window belongs to another player, or when it is
 * already committed (a committed window is answered — WP-A decision 4: one
 * shot, no re-selection).
 *
 * `payable` is the 422.3 gate and is supplied by the caller (the play path // RULE-DELETED-IN-1.5: 待语义复核
 * knows whether the cost can be paid); the default predicate offers every
 * choice, which is correct for the `instruction` arm (a choice whose legality
 * is only known at resolution).
 */
export function enumeratePlayTimeChoices(
  state: GameState,
  playerId: PlayerId,
  payable: (choice: PlayTimeChoice) => boolean = () => true,
): PlayTimeChoiceOffer[] {
  const window = state.playTimeWindow;
  if (window === undefined) return [];
  if (window.playerId !== playerId) return [];
  if (window.committed) return [];
  return window.choices.map((choice) => ({
    choiceId: choice.id,
    optional: choice.optional,
    payable: payable(choice),
  }));
}

/**
 * 355.1 — commit the window with the player's answer.
 *
 * Every choice id in `decisions` must belong to the open window, and no id may
 * be answered twice. Declining is only legal for an OPTIONAL choice (355.1.a
 * reads the optional additional cost as a yes/no). On any violation the state
 * is left byte-for-byte unchanged and an error string is returned — the play
 * path turns that into an explicit refusal, never a silent default.
 *
 * On success the window is marked `committed: true`. Closing it is a separate,
 * explicit step (`closePlayTimeWindow`) so the caller can commit, resume the
 * play, and only then drop the record.
 */
export function commitPlayTimeWindow(
  state: GameState,
  decisions: readonly PlayTimeDecision[],
): { ok: true; committed: PlayTimeChoiceId[] } | { ok: false; error: string } {
  const window = state.playTimeWindow;
  if (window === undefined) {
    return { ok: false, error: "No play-time choice window is open (355.1)" };
  }
  if (window.committed) {
    // 355.1: the play-time step happens once. A second answer is not a legal
    // play — the window does not reopen (WP-A: one shot).
    return { ok: false, error: "The play-time choice window is already committed (355.1)" };
  }
  const seen = new Set<PlayTimeChoiceId>();
  for (const decision of decisions) {
    if (seen.has(decision.choiceId)) {
      return { ok: false, error: `Play-time choice ${decision.choiceId} was answered twice (355.1)` };
    }
    seen.add(decision.choiceId);
    const choice = window.choices.find((c) => c.id === decision.choiceId);
    if (choice === undefined) {
      return {
        ok: false,
        error: `Play-time choice ${decision.choiceId} is not part of this window (355.1)`,
      };
    }
    if (decision.declined && !choice.optional) {
      return {
        ok: false,
        error: `Play-time choice ${decision.choiceId} is not optional and cannot be declined (355.1.a)`,
      };
    }
  }
  window.committed = true;
  return { ok: true, committed: decisions.map((d) => d.choiceId) };
}

/**
 * 355.1 — drop the window once the play it belonged to has finished.
 *
 * After this call the game serializes exactly as it did before the window
 * existed, which is what keeps every non-participating card's `semanticStateHash`
 * unchanged.
 */
export function closePlayTimeWindow(state: GameState): void {
  delete state.playTimeWindow;
}

/**
 * 422.3 — can this choice actually be completed right now? // RULE-DELETED-IN-1.5: 待语义复核
 *
 * The window itself does not know how a cost is paid; the play path does. This
 * default is the conservative reading: an `instruction` choice has no cost gate
 * (its legality is decided at resolution), and an `additional-cost` choice is
 * payable when some runtime for its `costKind` exists. Callers that know the
 * real answer (the play path) pass their own predicate to
 * `enumeratePlayTimeChoices`.
 */
export function playTimeChoiceIsPayable(choice: PlayTimeChoice): boolean {
  if (choice.kind === "instruction") return true;
  // 832.1.c — a Show Off is always answerable when a candidate exists; whether
  // one does is state-dependent, so the play path supplies the real predicate.
  // Reaching here means "the window machinery does not gate it" — never
  // "the player may show anything".
  if (choice.kind === "show-off") return true;
  // 759–763 — naming a tag always has a legal answer (the 763.1 table is never empty).
  if (choice.kind === "name-tag") return true;
  // 422.3: an additional cost is offered only when its runtime can be paid.
  return choice.costKind === "energy"
    || choice.costKind === "xp"
    || choice.costKind === "exhaust-unit"
    || choice.costKind === "kill-unit";
}
