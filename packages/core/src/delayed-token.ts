/**
 * Delayed End-of-Turn Token — generic primitive.
 *
 * Printed shape it serves:
 *   "Kill any number of friendly Bomb tokens. At end of turn, play that many
 *    Bomb tokens to a single battlefield."            (Hexplosive Minefield,
 *                                                      rad-142-167)
 *
 * Rules:
 *  - 317.1  Ending Step: end-of-turn game effects run here, BEFORE the 317.2
 *           Expiration Step. The tokens therefore exist while the turn is
 *           still the turn that scheduled them (they are not affected by
 *           `expireModifiers("untilEndOfTurn")`).
 *  - 440.1/440.2  Creating a token puts the object directly in the named zone
 *           (no play steps, no Chain), so this is a creation call at
 *           resolution time, not at scheduling time.
 *  - 182/183  Controller and owner are captured at SCHEDULE time and replayed
 *           verbatim: a delayed effect is independent of its source. The
 *           source leaving the Board does not cancel it (recorded, never
 *           re-derived from the current board).
 *  - 322/323  The record is consumed exactly once. The Ending Phase clears
 *           every record belonging to the ending turn.
 *
 * Storage: `PlayerState.delayedTokenEffects` (an OPTIONAL player field, not a
 * new GameState top-level field). It is materialised only once something is
 * scheduled, so games that never use the primitive serialize exactly as
 * before. It is SEMANTIC while present: it decides which tokens exist after
 * the Ending Step, so it participates in `stateHash` / `semanticStateHash`.
 */
import type { GameState, PlayerId } from "./types.js";
import { UnsupportedRule } from "./effects.js";
import { TOKEN_CREATION_SPECS, createTokens } from "./tokens.js";
import { playTokens } from "./actions.js";

/** One scheduled "at end of turn, create tokens" record. */
export interface DelayedTokenAtEndOfTurn {
  viaPlay?: true;
  /**
   * Battlefield the tokens are created at (440.2). ABSENT means "the
   * battlefield is still to be chosen" — the printed "to a SINGLE battlefield"
   * (Hexplosive Minefield) picks it in the Ending Step, not at schedule time.
   * A record with no battlefield suspends the Ending Phase until
   * `chooseDelayedTokenBattlefield` answers it; the field is then written and
   * the record settles like any other.
   */
  battlefieldIndex?: number;
  /** Key of `TOKEN_CREATION_SPECS`. NEVER an entity id. */
  specId: string;
  /** 182 — controller of the created tokens, captured at schedule time. */
  controllerId: PlayerId;
  /** 183 — owner of the created tokens; defaults to the controller. */
  ownerId?: PlayerId;
  /** How many tokens this record creates. Positive integer. */
  count: number;
  /**
   * Source that scheduled the effect (audit only). The record is NOT owned by
   * the source: it stays scheduled after the source leaves the Board.
   */
  sourceEntityId: string;
  sourceInstanceId: string;
  /** Turn whose Ending Phase resolves this record (317.1). */
  scheduledTurn: number;
  /**
   * Set by the Ending Step resolver when this record is the one waiting on its
   * battlefield answer (355.10.d). Only a parked record is a pending choice,
   * so a main-phase record (or one scheduled mid-Chain) never blocks play.
   */
  awaitingBattlefield?: true;
}

/** Options for `scheduleDelayedTokenAtEndOfTurn`. */
export interface ScheduleDelayedTokenOptions {
  viaPlay?: true;
  /**
   * Battlefield the tokens are created at (440.2). Omit it when the printed
   * text chooses the battlefield LATER ("play that many … to a single
   * battlefield"): the Ending Step then suspends on
   * `chooseDelayedTokenBattlefield` instead of settling this record.
   */
  battlefieldIndex?: number;
  specId: string;
  controllerId: PlayerId;
  ownerId?: PlayerId;
  count: number;
  sourceEntityId: string;
  sourceInstanceId: string;
}

/**
 * Record "at end of turn, create `count` tokens of `specId` at
 * `battlefieldIndex`" for the CURRENT turn.
 *
 * Every failure mode (unknown spec, illegal controller, nonexistent
 * battlefield, negative or non-integer count) is raised before the state is
 * touched, so a rejected schedule leaves the state byte-identical.
 *
 * A `count` of 0 is LEGAL and schedules nothing (355.13 "any number": zero is
 * a legal choice, and the printed text then plays no tokens), so it returns
 * `undefined` rather than recording a no-op that would still have to be
 * consumed at the Ending Step.
 *
 * @returns the scheduled record, or `undefined` when `count` is 0.
 * @throws UnsupportedRule when `specId` is not a known creation variant (439).
 */
export function scheduleDelayedTokenAtEndOfTurn(
  state: GameState,
  options: ScheduleDelayedTokenOptions,
): DelayedTokenAtEndOfTurn | undefined {
  const { battlefieldIndex, specId, controllerId, ownerId, count } = options;

  if (TOKEN_CREATION_SPECS[specId] === undefined) {
    throw new UnsupportedRule(
      "439",
      `scheduleDelayedTokenAtEndOfTurn: creation spec "${specId}" is not defined in TOKEN_CREATION_SPECS`,
    );
  }
  if (controllerId !== 0 && controllerId !== 1) {
    throw new Error(
      `scheduleDelayedTokenAtEndOfTurn: controllerId ${String(controllerId)} is not a legal player (182)`,
    );
  }
  if (ownerId !== undefined && ownerId !== 0 && ownerId !== 1) {
    throw new Error(
      `scheduleDelayedTokenAtEndOfTurn: ownerId ${String(ownerId)} is not a legal player (183)`,
    );
  }
  if (battlefieldIndex !== undefined) {
    if (!Number.isInteger(battlefieldIndex) || battlefieldIndex < 0 || battlefieldIndex >= state.battlefields.length) {
      throw new Error(
        `scheduleDelayedTokenAtEndOfTurn: battlefieldIndex ${String(battlefieldIndex)} is out of range (440.2)`,
      );
    }
    if (state.battlefields[battlefieldIndex] === undefined) {
      throw new Error(
        `scheduleDelayedTokenAtEndOfTurn: battlefield ${battlefieldIndex} does not exist in this state (440.2)`,
      );
    }
  }
  if (!Number.isInteger(count) || count < 0) {
    throw new Error(
      `scheduleDelayedTokenAtEndOfTurn: count ${String(count)} is not a non-negative integer (355.13 / 440.1)`,
    );
  }
  // 355.13 — zero is a legal "any number" choice and plays no tokens; nothing
  // is recorded, so there is nothing to consume at the Ending Step.
  if (count === 0) return undefined;

  const record: DelayedTokenAtEndOfTurn = {
    ...(options.viaPlay ? { viaPlay: true } : {}),
    ...(battlefieldIndex === undefined ? {} : { battlefieldIndex }),
    specId,
    controllerId,
    ...(ownerId === undefined ? {} : { ownerId }),
    count,
    sourceEntityId: options.sourceEntityId,
    sourceInstanceId: options.sourceInstanceId,
    scheduledTurn: state.turnCount,
  };

  state.players[controllerId].delayedTokenEffects ??= [];
  state.players[controllerId].delayedTokenEffects.push(record);
  return record;
}

/**
 * Resolve every record scheduled for the ENDING turn, in schedule order, then
 * clear the list.
 *
 * Called by `turn.ts::processEndTurn` inside the Ending Step (317.1), after
 * the end-of-turn trigger pass has settled and BEFORE the 317.2 Expiration
 * Step. Creation runs through `tokens.ts::createTokens`, so instance ids,
 * ownership, entry state and Contested handling cannot diverge from any other
 * token-creating effect.
 *
 * Records scheduled for a LATER turn are not resolved (they are not due), and
 * are dropped unconditionally at the end of the Ending Phase either way: no
 * record survives its scheduling turn.
 *
 * @returns the created instances, in creation order.
 */
export function resolveDelayedTokensAtEndOfTurn(state: GameState) {
  const endingTurn = state.turnCount;
  const created: import("./types.js").CardInstance[] = [];
  let resolvedRecords = 0;

  for (const player of state.players) {
    const records = player.delayedTokenEffects;
    if (records === undefined || records.length === 0) continue;

    const due = records.filter((r) => r.scheduledTurn === endingTurn);
    // 317.2 / 383.2.c: a record belongs to exactly ONE turn; others are dropped.
    delete player.delayedTokenEffects;

    for (let i = 0; i < due.length; i++) {
      const record = due[i]!;
      // "to a SINGLE battlefield" — the battlefield is a CHOICE made in the
      // Ending Step. Park this record AND every record behind it (317.1 runs
      // the effects in order; none may be lost), then suspend. Later players'
      // records are untouched because we return here.
      if (record.battlefieldIndex === undefined) {
        record.awaitingBattlefield = true;
        player.delayedTokenEffects = due.slice(i);
        if (resolvedRecords > 0) {
          state.resolutionTraces.push(
            `Ending Phase: resolved ${resolvedRecords} delayed token effect(s) (317.1)`,
          );
        }
        return created;
      }
      const placeTokens = record.viaPlay ? playTokens : createTokens;
      const tokens = placeTokens(state, {
        specId: record.specId,
        controllerId: record.controllerId,
        ...(record.ownerId === undefined ? {} : { ownerId: record.ownerId }),
        location: record.battlefieldIndex,
        count: record.count,
      });
      created.push(...tokens);
      resolvedRecords++;
      state.resolutionTraces.push(
        `Delayed End-of-Turn Token: ${record.specId} x${record.count} -> battlefield ${record.battlefieldIndex} for player ${record.controllerId} (source ${record.sourceInstanceId}, 317.1/440.1)`,
      );
    }
  }

  if (resolvedRecords > 0) {
    state.resolutionTraces.push(
      `Ending Phase: resolved ${resolvedRecords} delayed token effect(s) (317.1)`,
    );
  }
  return created;
}

/** Number of records currently scheduled for `playerId` (diagnostics/tests). */
export function delayedTokenEffectCount(state: GameState, playerId: PlayerId): number {
  return state.players[playerId].delayedTokenEffects?.length ?? 0;
}

// ─── Ending-step battlefield choice (355.10.d "to a single battlefield") ───

/** The record whose battlefield the Ending Step is waiting on, if any. */
export function pendingDelayedTokenBattlefield(
  state: GameState,
): DelayedTokenAtEndOfTurn | undefined {
  // Only the Ending Phase can be waiting on this choice.
  if (state.phase !== "ending") return undefined;
  for (const player of state.players) {
    const found = player.delayedTokenEffects?.find(
      (r) =>
        r.scheduledTurn === state.turnCount &&
        r.battlefieldIndex === undefined &&
        r.awaitingBattlefield === true,
    );
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * Validate the answer to a suspended delayed-token battlefield choice.
 *
 * The pending record names its own controller (182 — the player who
 * controlled the effect that scheduled it), so only that player may answer.
 * Every legal answer is an existing battlefield index (440.2); the record's
 * count/spec are NOT re-choosable here, and 355.13 does not let the answer
 * change them.
 *
 * @returns `undefined` when legal, else the rejection reason.
 */
export function validateDelayedTokenBattlefieldChoice(
  state: GameState,
  playerId: PlayerId,
  battlefieldIndex: number,
): string | undefined {
  const record = pendingDelayedTokenBattlefield(state);
  if (record === undefined) return "No delayed token battlefield choice is pending";
  if (record.controllerId !== playerId) {
    return `Player ${record.controllerId} must choose the battlefield for ${record.specId} x${record.count} (182)`;
  }
  if (!Number.isInteger(battlefieldIndex) || battlefieldIndex < 0 || battlefieldIndex >= state.battlefields.length) {
    return `Battlefield ${String(battlefieldIndex)} is out of range (440.2)`;
  }
  if (state.battlefields[battlefieldIndex] === undefined) {
    return `Battlefield ${battlefieldIndex} does not exist in this state (440.2)`;
  }
  return undefined;
}

/**
 * Answer a suspended battlefield choice: write the chosen battlefield onto the
 * parked record. The record then settles on the next
 * `resolveDelayedTokensAtEndOfTurn` pass — this function creates nothing
 * itself, so the tokens can never be created twice.
 *
 * @returns the record that was answered.
 * @throws Error when no choice is pending or the answer is not legal.
 */
export function applyDelayedTokenBattlefieldChoice(
  state: GameState,
  playerId: PlayerId,
  battlefieldIndex: number,
): DelayedTokenAtEndOfTurn {
  const error = validateDelayedTokenBattlefieldChoice(state, playerId, battlefieldIndex);
  if (error !== undefined) throw new Error(`applyDelayedTokenBattlefieldChoice: ${error}`);
  const record = pendingDelayedTokenBattlefield(state)!;
  record.battlefieldIndex = battlefieldIndex;
  delete record.awaitingBattlefield;
  return record;
}
