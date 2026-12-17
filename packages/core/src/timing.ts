/**
 * Timing engine: Priority, Focus, Chain (FEPR), and Showdown windows.
 *
 * Implements Core Rules 2026-07-16:
 * - 307/331/343: States of the Turn — Closed (a Chain exists), Open
 *   (Neutral: no Chain, no Showdown/Combat) or Showdown Open.
 * - 312: Priority — up to one player at a time; granted at Neutral Open
 *   Main Phase (turn player), on gaining Focus in a Showdown State, in a
 *   Closed State when pending items finish finalizing (controller of the
 *   next item), and to the next player in turn order when the holder passes.
 * - 313: Focus — up to one player, only in a Showdown State; gaining Focus
 *   grants Priority (313.2); passing Priority retains Focus (313.3).
 * - 336-340: FEPR (Finalize, Execute, Pass, Resolve):
 *   - 337.1: oldest Pending item is finalized first (in append order).
 *   - 337.4: when nothing is Pending, the controller of the next item on
 *     the Chain gains Priority → Execute.
 *   - 338.1.a.2: in a Closed State only Reaction-timed cards may be played.
 *   - 339.1: if all players passed Priority in sequence without adding
 *     items → Resolve. 339.2: otherwise Priority passes in turn order.
 *   - 340.1: the NEWEST Finalized item resolves in its entirety (LIFO).
 *   - 340.2: Chain empty → Open State; during a Showdown Focus passes to
 *     the next player in turn order (unless the Chain was opened by a
 *     triggered ability or an Add ability — none exist in this subset).
 *   - 340.4: Chain not empty, nothing Pending → controller of the newest
 *     item gains Priority.
 * - 341-348: Showdowns — a Window of Opportunity with alternating Focus:
 *   - 345: the player who applied Contested status gains Focus.
 *   - 347.1: with Focus, play a legally-timed card (Action or Reaction,
 *     159.2.a.1/159.2.b.1); when that Chain closes, Focus passes.
 *   - 347.2: Pass — if all players passed once in sequence the Showdown
 *     ends (348); otherwise Focus passes to the next player in turn order.
 *   - 348.1: a Combat Showdown proceeds with the remaining steps of Combat.
 * - 159.2/155: timing permissions for spells (Action/Reaction).
 * - 820: Repeat — effect executes one additional time at resolution.
 * - 359.3.d: a resolving spell is placed in its owner's Trash.
 * - 158.3: while a spell resolves, nothing else finalizes or resolves.
 *
 * Determinism: every function here is a pure state transition on the
 * (already-cloned) GameState; resolution order is fully rule-derived
 * (LIFO by finalization order), never chosen by AI or frontend.
 */
import type { GameState, PlayerId, ChainItem, DamageOrderChoice } from "./types.js";
import { repeatChoicesOf } from "./repeat.js";
import type { Rng } from "./rng.js";
import { attachCardToUnit, armGearCopyChoice, findBoardCard } from "./gear.js";
import { isFaceUpUnit } from "./unit-type.js";
import { resolveBoardTarget } from "./board-target.js";
import { resolveDelayedEffect } from "./delayed-effect.js";
import { registerNewestFinalizedResolver, withDamageOrderScope } from "./damage-order.js";
import { withDeckRevealScope } from "./reveal-from-deck.js";
import { stateHash } from "./rng.js";
import { chainItemRulesEntityId, getCardDefinition, invokeTriggeredResolve, isTokenTriggerEntity, triggeredAbilitiesOf, withSpellMode, type ResolveContext } from "./carddefs.js";
import { UnsupportedCard, addXpEffect, expireModifiers, instructionCostCandidates, instructionCostSpecForItem } from "./effects.js";
import { emitChainItemResolved, emitRuleEvent } from "./rule-events.js";
import {
  backlineOrderChoiceNeeded,
  combatDamageOrderUnitsNeeding,
  resolveCombat,
  recordAttackerDesignations,
  type CombatDamageAssignmentChoices,
} from "./combat.js";
import { applyConquer } from "./scoring.js";
import { executionBindingFor } from "./compiled-execution.js";
import { withOccurrenceActor } from "./occurrences.js";
import { withEffectChoices } from "./effect-choices.js";
import { executeCompiledEffect } from "./ast-interpreter.js";
import { checkAndFinalizeTriggers, drainScoreTriggerEvents, findBoardInstance, findInvalidTriggerTarget, isBattlefieldSourceInstanceId, pushDefendEvent, pushTriggerEvent, releaseReflexiveTriggers, triggerKillCount } from "./triggers.js";
import { referencedAbility, invokeActivatedResolve, isBattlefieldGrant } from "./activated.js";
import { handChoiceSpecFor, openHandChoiceReveal } from "./look-hand.js";
import { resolveTokenGrantedAbility } from "./tokens.js";
import { placeLeavingCard } from "./chain-exit.js";
import { continueInstructedPlays } from "./reveal-play.js";
import { isDeployGear, killDeployGear, opponentHoldsHere } from "./deploy.js";
import { MISTARGETED_TARGET, classifyMistargeted, maskImmuneTargets } from "./targeting-immunity.js";
import { chainItemTargetsLegalForController } from "./remake.js";
import { MISTARGET_TOLERANT_SPELLS } from "./mistarget-tolerant.js";
import { disarmValue, resolveDisarmTrigger } from "./disarm.js";
import { isClosedState, nextInTurnOrder } from "./timing-queries.js";
import { resolveVisionPredictInState } from "./vision-predict.js";

// ─── State Queries ───────────────────────────────────────────

export { isClosedState, nextInTurnOrder };

/** Rule 343.1: the turn is in a Showdown State iff a Showdown/Combat is in progress. */
export function isShowdownState(state: GameState): boolean {
  return state.activeShowdown !== null;
}

/** Rule 343.2: Neutral State — no Showdown/Combat in progress. */
export function isNeutralState(state: GameState): boolean {
  return state.activeShowdown === null;
}

/**
 * Rule 340.1: the newest Finalized Chain Item (highest finalization order).
 * All items in state.chain are Finalized in this subset — Pending items
 * finalize synchronously during the Play task (rules 352-359).
 */
function newestFinalizedItem(state: GameState): ChainItem | undefined {
  let newest: ChainItem | undefined;
  for (const item of state.chain) {
    if (newest === undefined) {
      newest = item;
      continue;
    }
    const a = item.finalizedOrder ?? -1;
    const b = newest.finalizedOrder ?? -1;
    if (a > b) newest = item;
  }
  return newest;
}

// ─── Showdown Window (rules 341-348) ─────────────────────────

/**
 * Open a Showdown at the given battlefield (rules 344/323.11/323.12).
 * The instigator (the player who applied Contested status — recorded as
 * bf.contestedBy) gains Focus (rule 345), and therefore Priority (313.2).
 *
 * If opposing units are present this is a Combat Showdown: combat resolves
 * when the window closes (348.1). Otherwise it is a Non-Combat Showdown and
 * the close-out establishes control at sole occupancy (348.2.a, cleanup).
 */
export function openShowdown(state: GameState, bfIndex: number): void {
  const bf = state.battlefields[bfIndex]!;
  const instigator = bf.contestedBy ?? bf.attackerId;
  if (instigator === null) {
    // Contested status always records its applier in this engine; reaching
    // here means inconsistent state — fail loudly rather than guessing.
    throw new Error(
      `Cannot open Showdown at battlefield ${bfIndex}: no Contested applier recorded`,
    );
  }
  const combat = bf.stagedShowdown === "combat";
  delete bf.stagedShowdown;
  state.activeShowdown = { battlefieldIndex: bfIndex, combat: false };
  state.turnState = "showdown";
  state.phase = "showdown";
  // 345: the player who applied Contested status gains Focus.
  state.focusHolderId = instigator;
  // 313.2: a player who gains Focus also gains Priority.
  state.priorityHolderId = instigator;
  // DIANA-R2 P1 — "When a showdown begins here": the Showdown has begun at this
  // Battlefield (323.11 / 323.12), so its event is buffered for the trigger pass.
  if (combat) beginCombatInShowdown(state, bfIndex, true);
  else pushTriggerEvent(state, { kind: "showdownBegan", battlefieldIndex: bfIndex, playerId: instigator, zone: "none" });
  // 347.2.a: a fresh window starts with an empty pass sequence.
  state.showdownPassSequence = [];
}

export function beginCombatInShowdown(state: GameState, battlefieldIndex: number, openingShowdown = false): void {
  const field = state.battlefields[battlefieldIndex];
  if (!field) return;
  const showdown = state.activeShowdown;
  const attacker = field.contestedBy ?? field.attackerId;
  if (!showdown || showdown.combat || attacker === null) return;
  field.attackerId = attacker;
  const defender = nextInTurnOrder(attacker);
  field.defenderId = defender;
  showdown.combat = true;
  emitRuleEvent(state, () => ({ type: "CombatStarted", battlefieldIndex, attackerPlayerId: attacker,
    defenderPlayerId: defender, attackingUnits: field.units
      .filter(unit => unit.controllerId === attacker && isFaceUpUnit(unit)).map(unit => unit.instanceId) }), 2);
  pushTriggerEvent(state, { kind: "showdownBegan", battlefieldIndex, playerId: attacker, zone: "none",
    beginnings: openingShowdown ? ["showdown", "combat"] : ["combat"] });
  recordAttackerDesignations(state, field, field.attackerId);
  pushDefendEvent(state, battlefieldIndex, field.defenderId);
}

/**
 * Rule 347.2: the Focus holder passes.
 *  - 347.2.a: if all players have passed once in sequence, the Showdown ends.
 *  - 347.2.b: otherwise Focus passes to the next player in turn order // RULE-DELETED-IN-1.5: 待语义复核
 *    (who also gains Priority, rule 313.2).
 *
 * Rule 348 close-out: if the Showdown is a Combat Showdown (opposing units
 * still present), the remaining steps of Combat proceed (348.1). Otherwise
 * the window closes with no combat; control establishment at sole occupancy
 * happens at close (348.2.a).
 */
export function passFocus(state: GameState, rng?: Rng): void {
  const bfIndex = state.activeShowdown?.battlefieldIndex;
  if (bfIndex === undefined) {
    throw new Error("passFocus called with no active Showdown");
  }

  state.showdownPassSequence.push(state.focusHolderId!);

  const allPassed = state.players.every((p) =>
    state.showdownPassSequence.includes(p.id),
  );

  if (!allPassed) {
    // 347.2.b: Focus passes to the next player in turn order. // RULE-DELETED-IN-1.5: 待语义复核
    const next = nextInTurnOrder(state.focusHolderId!);
    state.focusHolderId = next;
    state.priorityHolderId = next; // 313.2
    return;
  }

  // 347.2.a → 348: all players passed once in sequence — the Showdown closes.
  closeShowdown(state, rng);
}

/**
 * Close the Showdown window (rule 348) and proceed:
 *  - Combat Showdown (opposing units present): remaining steps of Combat
 *    (348.1 → resolveCombat implements 465/466).
 *  - Non-combat: settle control from sole occupancy at close (348.2.a).
 */
export function closeShowdown(state: GameState, rng?: Rng): void {
  const bfIndex = state.activeShowdown?.battlefieldIndex;
  if (bfIndex === undefined) return;
  const damageOrders = state.activeShowdown?.combatDamageOrders;
  const carried = damageOrders !== undefined ? { combatDamageOrders: damageOrders } : {};

  if (state.activeShowdown?.combat === false) {
    finishShowdownClose(state, bfIndex, rng);
    return;
  }

  // Lotus L4 — 467.2.c.5: a Unit with BOTH a Prevent and a Double is ordered by its controller
  // BEFORE assignment, so the allocation follows the order. Nothing has been dealt yet, so the
  // pause needs no rollback; the Showdown stays open (no Cleanup reopen) until every order is in.
  const pendingDamage = combatDamageOrderUnitsNeeding(state, bfIndex, damageOrders);
  if (pendingDamage.length > 0) {
    state.activeShowdown = { battlefieldIndex: bfIndex, combat: true, pendingCombatDamageOrder: pendingDamage, ...carried };
    state.turnState = "neutral";
    state.focusHolderId = null;
    state.showdownPassSequence = [];
    state.phase = "main";
    return;
  }

  // R63 — 826.3 / 826.4.b: Combat cannot resolve until the assigning player
  // has chosen the Backline order, but only when a real choice exists (two or
  // more Backline targets AND the order changes the outcome). The Showdown
  // stays open with the candidate lists attached, so the choice is the only
  // outstanding task and no new top-level pending slot is needed.
  const pendingOrder = backlineOrderChoiceNeeded(state, bfIndex, damageOrders);
  if (pendingOrder !== null) {
    state.activeShowdown = { battlefieldIndex: bfIndex, combat: true, pendingBacklineOrder: pendingOrder, ...carried };
    state.turnState = "neutral";
    state.focusHolderId = null;
    state.showdownPassSequence = [];
    state.phase = "main";
    return;
  }

  finishShowdownClose(state, bfIndex, rng, damageOrders !== undefined ? { combatDamageOrders: damageOrders } : undefined);
}

/**
 * Lotus L4 — record one Prevent/Double order for a combat Unit, then re-run the close-out. The
 * re-run recomputes what is still pending from live state, so the next pause (another Unit, then
 * the Backline choice) or the finish happens in the same place as the first close.
 */
export function applyCombatDamageOrderAnswer(state: GameState, instanceId: string, order: DamageOrderChoice, rng?: Rng): void {
  const showdown = state.activeShowdown!;
  state.activeShowdown = {
    battlefieldIndex: showdown.battlefieldIndex,
    combat: true,
    combatDamageOrders: { ...(showdown.combatDamageOrders ?? {}), [instanceId]: order },
  };
  closeShowdown(state, rng);
}


/**
 * R63 — the second half of {@link closeShowdown}: everything that happens once
 * the Backline order is settled (or was never needed). Split out so
 * `chooseBacklineOrder` can resume exactly where the pause left off.
 */
export function finishShowdownClose(
  state: GameState,
  bfIndex: number,
  rng?: Rng,
  choices?: CombatDamageAssignmentChoices,
): void {
  const combat = state.activeShowdown?.combat;
  state.activeShowdown = null;
  state.priorityHolderId = state.turnPlayerId;
  state.turnState = "neutral";
  state.focusHolderId = null; // 313.5: no Focus in a Neutral State
  state.showdownPassSequence = [];
  state.phase = "main";

  const bf = state.battlefields[bfIndex]!;
  // 355.9.a.3: a facedown Hidden card is not a Unit; it cannot supply the
  // attacker/defender presence that upgrades this close-out into Combat (348.1).
  const visibleUnits = bf.units.filter(isFaceUpUnit);
  const hasAttackerUnits = visibleUnits.some(unit => unit.controllerId === bf.attackerId);
  const hasDefenderUnits = visibleUnits.some(unit => unit.controllerId === bf.defenderId);

  if (combat ?? (hasAttackerUnits && hasDefenderUnits)) {
    // 348.1: Combat Showdown → remaining steps of Combat (465/466).
    resolveCombat(state, bfIndex, rng, choices);
  } else {
    // 323.10: no Showdown/Combat ongoing → contested status is removed.
    bf.contested = false;
    delete bf.contestedBy;
    bf.attackerId = null;
    bf.defenderId = null;
    // B4 — a "this combat" grant from a defend trigger has no Combat to end
    // with (no Combat was staged), so it expires with the Showdown close-out.
    expireModifiers(state, "untilEndOfCombat");
    // 348.2.a: sole occupant of an uncontrolled-by-them battlefield
    // Establishes Control (→ Conquer). No opposing units remain.
    if (visibleUnits.length > 0) {
      const sole = visibleUnits[0]!.controllerId;
      if (!visibleUnits.some((u) => u.controllerId !== sole) && bf.controllerId !== sole) {
        applyConquer(state, sole, bfIndex, rng);
      }
    }
  }
}

// ─── Chain FEPR (rules 336-340) ──────────────────────────────

/**
 * Rule 338.1.b / 339: the Priority holder passes during a Closed State.
 *  - 339.1: if all players passed in sequence without adding items,
 *    proceed to Step 4: Resolve (340.1).
 *  - 339.2: otherwise Priority passes to the next player in turn order
 *    and we return to Step 2: Execute.
 */
export function passPriority(state: GameState, rng?: Rng): void {
  if (!isClosedState(state)) {
    throw new Error("passPriority called with no Chain (not a Closed State)");
  }

  state.chainPassSequence.push(state.priorityHolderId);

  const allPassed = state.players.every((p) =>
    state.chainPassSequence.includes(p.id),
  );

  if (allPassed) {
    // 339.1 → 340.1: resolve the newest Finalized item.
    resolveNewestFinalized(state, rng);
    return;
  }

  // 339.2: Priority passes to the next player in turn order.
  state.priorityHolderId = nextInTurnOrder(state.priorityHolderId, state.players.length);
}

/**
 * FEPR continuation after any ChainItem leaves the Chain (rules 340.2-340.4).
 *
 *  - Chain empty → Open State; during a Showdown Focus passes to the next
 *    player in turn order (340.2.a — exception 346.1 for triggered/Add
 *    abilities does not apply: no such items exist in this subset); in a
 *    Neutral Main Phase the Turn Player receives Priority (335).
 *  - Chain not empty → controller of the newest item gains Priority (340.4).
 *    (340.3 cannot occur: Pending items finalize synchronously at play time.)
 *
 * Shared by normal resolution and countered-item clearing so the post-chain
 * priority/Focus logic is identical (rule 340 applies to both cases).
 */
type ShowdownChainState = GameState & { deferredShowdownClose?: "pass" | "retain" };

function passesFocus(resolved?: ChainItem): boolean {
  return !resolved?.initiatedByTrigger || resolved.chainOpenedByPlayedCard === true;
}

export function finishDeferredShowdownChain(state: ShowdownChainState): void {
  if (state.deferredShowdownClose && !state.chain.length && !state.triggerQueue?.some(entry => entry.pending)) {
    continueAfterChainResolution(state);
  }
}

function settleAfterResolution(state: ShowdownChainState, resolved: ChainItem): void {
  const removedLast = state.chain.length === 0;
  settleTriggeredAbilities(state);
  const pending = state.triggerQueue?.some(entry => entry.pending);
  if (removedLast && state.activeShowdown && (state.chain.length || pending)) {
    state.deferredShowdownClose ??= passesFocus(resolved) ? "pass" : "retain";
  }
  if (pending) { state.chainPassSequence = []; return; }
  continueAfterChainResolution(state, resolved);
}

function continueAfterChainResolution(state: ShowdownChainState, resolved?: ChainItem): void {
  // 339→340 loop: after a resolution play returns to the Execute step with a
  // FRESH Priority pass round. Stale passes from the previous round must not
  // carry over, or the next Chain item would resolve without giving players
  // their reaction window (338.1.a.2 / 339.1).
  state.chainPassSequence = [];

  if (state.chain.length === 0) {
    const passFocus = state.deferredShowdownClose ? state.deferredShowdownClose === "pass" : passesFocus(resolved);
    delete state.deferredShowdownClose;
    // 340.2: play proceeds in an Open State.
    if (state.activeShowdown !== null) {
      // 346 / 340.2.a: Focus passes to the next player in turn order.
      // 346.1 EXCEPTION: Focus does NOT pass this way when the chain opened as
      // a result of a TRIGGERED ability being added to it (nor an Add ability
      // — none exist in this subset). The Focus holder keeps Focus and simply
      // continues the Showdown window (347).
      // A2-FIX2: not when the Chain was opened by a played card (347.1.b).
      if (!passFocus) {
        // Focus unchanged (313.3); the holder retains Priority (313.2).
        state.priorityHolderId = state.focusHolderId ?? state.turnPlayerId;
        return;
      }
      const next = nextInTurnOrder(state.focusHolderId ?? state.turnPlayerId);
      state.focusHolderId = next;
      state.priorityHolderId = next; // 313.2
    } else {
      // 335: Neutral Open Main Phase — the Turn Player receives Priority.
      state.focusHolderId = null; // 313.5
      state.priorityHolderId = state.turnPlayerId;
    }
  } else {
    // 340.4: controller of the newest item on the Chain gains Priority.
    const next = newestFinalizedItem(state);
    if (next) {
      state.priorityHolderId = next.controllerId;
      state.focusHolderId = state.activeShowdown !== null
        ? state.focusHolderId // Focus is retained through the Closed State (313.3)
        : null;
    }
  }
}


/**
 * B7 — resolve ONE triggered-keyword Chain Item (830 Deploy / 831 Disarm).
 *
 * Both keywords are re-read from the LIVE board at resolution (the same
 * contract the Assault value follows): nothing is snapshotted at detection, so
 * a value changed between detection and resolution is the value that applies.
 * A source that left the Board by resolution time makes the instruction
 * impossible and is a logged no-op (055) — never a substitute and never an
 * error, exactly as a mistargeted instruction is handled.
 */
function resolveKeywordTrigger(
  ctx: ResolveContext,
  triggerKeyword: NonNullable<ChainItem["triggerKeyword"]>,
): void {
  const { state, item, log } = ctx;
  if (typeof triggerKeyword === "object" && triggerKeyword.kind === "hunt") {
    addXpEffect(state, item.controllerId, triggerKeyword.value);
    log(`${item.entityId}: Hunt grants ${triggerKeyword.value} XP`);
    return;
  }
  if (triggerKeyword === "vision") {
    resolveVisionPredictInState(ctx, item.entityId);
    return;
  }
  const source = findBoardInstance(state, item.instanceId);
  if (source === undefined) {
    log(`${item.entityId}: keyword "${triggerKeyword}" source left the Board — instruction negated (383.2.c.2 / 055)`);
    return;
  }
  if (triggerKeyword === "deploy") {
    // 830.1.b — "When an opponent holds here, kill this." The `held` event
    // itself is not carried on the ChainItem, so the condition is re-evaluated
    // here for the recorded controller: the item only exists because detection
    // already matched it, and "opponent" is a fact of the gear's controller.
    if (!isDeployGear(source)) {
      log(`${item.entityId}: Deploy trigger on a non-Deploy Gear — ignored (830.1.a)`);
      return;
    }
    if (source.zone !== "battlefield") {
      log(`${item.entityId}: Deploy Gear is no longer at a Battlefield — nothing to kill (830.1.b)`);
      return;
    }
    killDeployGear(state, source);
    log(`${item.entityId}: opponent held here — Deploy Gear killed (830.1.b)`);
    return;
  }
  // 831.1.d — "When I attack, give an enemy unit here -X [M] this turn."
  // 831.1.d.1/831.2: ONE effect using the summed Disarm Value.
  const value = disarmValue(state, source);
  resolveDisarmTrigger(
    state,
    source.instanceId,
    source.entityId,
    item.controllerId,
    item.targetInstanceIds[0],
    value,
    log,
  );
}

/**
 * Rule 340.1: the newest Finalized Chain Item resolves — execute its game
 * effects in their entirety (359.3.d: then place the spell in its owner's
 * Trash; 820.1.d: with Repeat paid, the instructions execute one additional
 * time; 158.3: nothing else finalizes/resolves during resolution).
 *
 * Rule 426.1.a: if the item was countered, it "does nothing" — skip all
 * resolve effects. The spell card is still placed in its owner's Trash and
 * the item leaves the Chain, but no effects execute and no resolution trace
 * is produced. The chainResolutionRecord for countered items was already
 * pushed by counterChainItem() at counter time (it carries the full
 * counter-source attribution); a normal "resolved" record is pushed here
 * for non-countered items.
 */
export function resolveNewestFinalized(state: GameState, rng?: Rng): void {
  // Lotus L3: a Prevent+Double order pause rolls this resolution back and replays it
  // (damage-order.ts). Inert unless a Double is on the ledger.
  const item = newestFinalizedItem(state);
  if (!item) throw new Error("resolveNewestFinalized called with an empty Chain");
  if (state.phase === "ending" && item.status !== "resolving") {
    if (item.pending || !state.players.every(player => state.chainPassSequence.includes(player.id))) return;
    if (item.status === "finalized") item.status = "resolving";
  }
  withDamageOrderScope(state, rng, item, scopedRng =>
    withDeckRevealScope(state, item, scopedRng, revealRng =>
      withOccurrenceActor(state, item.controllerId, () => resolveNewestFinalizedBody(state, revealRng))));
  resumeInstructedParent(state, rng);
}

export function resumeInstructedParent(state: GameState, rng?: Rng): void {
  if (state.isGameOver) return;
  const parent = state.chain.at(-1);
  if (parent?.awaitingInstructedChild && !state.pendingPlay && !state.pendingWeaponmaster && !state.pendingGearCopy) {
    delete parent.awaitingInstructedChild;
    resolveNewestFinalized(state, rng);
  }
}

function prepareHandlerTargets(state: GameState, item: ChainItem, allowsPartial: boolean, resolvesIndependentInstructions = false): boolean {
  if (item.originalControllerId !== undefined && !item.targetInstanceIds.includes(MISTARGETED_TARGET) &&
      !chainItemTargetsLegalForController(state, item)) {
    state.resolutionTraces.push(
      `illegal-target-after-control-change:${item.entityId} masked=[${item.targetInstanceIds.join(",")}] (359.3.e.5, 753)`,
    );
    item.targetInstanceIds = item.targetInstanceIds.map(() => MISTARGETED_TARGET);
  }
  const mask = maskImmuneTargets(state, item.targetInstanceIds, item.controllerId);
  if (mask.masked.length > 0) {
    item.targetInstanceIds = mask.targets;
    state.resolutionTraces.push(
      `illegal-target-at-resolution:${item.entityId} masked=[${mask.masked.join(",")}] (359.3.e, 355.9)`,
    );
  }
  const verdict = classifyMistargeted(item.targetInstanceIds);
  if (verdict === "partial" && !allowsPartial) {
    throw new UnsupportedCard(item.entityId, `partially mistargeted multi-target ${item.itemType} has no declared instructions (359.3.e.5)`);
  }
  if (verdict !== "skip" || resolvesIndependentInstructions) return true;
  if (item.itemType === "spell" && MISTARGET_TOLERANT_SPELLS.has(item.entityId)) {
    state.resolutionTraces.push(
      `spell-mistarget-tolerant-continues:${item.entityId} all targets illegal; handler ignores each mistargeted instruction, independent instructions continue (359.3.e.5)`,
    );
    return true;
  }
  const kind = item.itemType === "activatedAbility" ? "activated" : item.itemType === "triggeredAbility" ? "triggered" : "spell";
  state.resolutionTraces.push(`${kind}-skipped-all-targets-illegal:${item.entityId} (359.3.e.5)`);
  return false;
}

function resolveNewestFinalizedBody(state: GameState, rng?: Rng): void {
  const item = newestFinalizedItem(state);
  if (!item) {
    throw new Error("resolveNewestFinalized called with an empty Chain");
  }

  // DIANA-R2 P2/P3 — a counter or a rune choice paused this item: it stays on the Chain
  // until its answer (chooseCounterPayment / chooseRuneReady) resumes it. A pause only
  // exists when its slot is set: an absent slot must never match an item whose id is
  // also absent (undefined === undefined would stall every such item).
  if (state.pendingCounterPayment !== undefined && state.pendingCounterPayment.counterChainItemId === item.chainItemId) return;
  if (item.awaitingChainExitChoice || item.awaitingInstructionKillReplacement) return;
  if (state.pendingHandChoice && state.pendingHandChoice.chainItemId === item.chainItemId) return;
  if ((state.pendingSequentialChoice?.kind === "nameSpell" || state.pendingSequentialChoice?.kind === "resolutionOption") &&
      state.pendingSequentialChoice.chainItemId === item.chainItemId) return;
  if (state.pendingRuneChoice !== undefined && state.pendingRuneChoice.chainItemId === item.chainItemId) return;
  if (state.pendingTokenPlacement && state.pendingTokenPlacement.chainItemId === item.chainItemId) return;
  // XCOST-REBUILD — 204.3.a / 355.10.c.1: a settlement X choice paused this item (see the X block below).
  if (state.pendingSpellX !== undefined && state.pendingSpellX.chainItemId === item.chainItemId) return;

  // 355.10.c.1 / 740.4.a.1: the payer of a cost within the instruction is
  // chosen AT RESOLUTION. If the item carries one, has no payer yet and a
  // legal payer exists, resolution PAUSES: nothing executes, the item stays
  // on the Chain, and only its controller's chooseInstructionCost can resume
  // it. With no legal candidate the resolution proceeds unpaid (the dependent
  // effect is skipped by payInstructionCost).
  if (item.status !== "countered") {
    const pauseSpec = instructionCostSpecForItem(item);
    if (pauseSpec && item.instructionCostPayer === undefined && !item.instructionCostDeclined) {
      const candidates = instructionCostCandidates(
        state,
        pauseSpec,
        item.controllerId,
        item.targetInstanceIds,
        item.instanceId,
      );
      if (candidates.length > 0) {
        state.pendingInstructionCost = {
          chainItemId: item.chainItemId,
          playerId: item.controllerId,
          description: pauseSpec.description,
          candidates,
        };
        return;
      }
    }
  }

  // Rule 426.1.a: a countered ChainItem "does nothing" and is cleared from
  // the chain → trash. Skip all resolve effects; the card still goes to
  // Trash and the item still leaves the Chain.
  if (item.status === "countered") {
    // 359.3.d / 426.1.a / 829.1.b.1: the spell card is placed in its
    // destination (Trash by default, Banishment for a Flow play).
    if (!placeLeavingCard(state, item, "counter-clear")) {
      item.awaitingChainExitChoice = true;
      return;
    }

    // 340.1: the countered item leaves the Chain.
    const idx = state.chain.indexOf(item);
    if (idx >= 0) state.chain.splice(idx, 1);

    // Note: the chainResolutionRecord was already pushed by
    // counterChainItem() at counter time with full counter-source info.
    // We do NOT push a duplicate here.

    settleAfterResolution(state, item);
    return;
  }

  const definitionEntityId = chainItemRulesEntityId(item);
  const def = getCardDefinition(definitionEntityId);
  const tokenGrantedAbilityId = item.triggerGrantedAbilityId;
  const triggerKeyword = item.triggerKeyword;
  // M4 — a Delayed Ability item (delayed-effect.ts): no definition ability, no binding.
  const delayedItem = item.delayedEffect !== undefined;
  // 187.12 — a token-body triggered ability (the Bomb's [Deathknell]): no
  // CardDefinition and no execution binding; its own resolve owns the effect.
  const tokenBodyTrigger = item.itemType === "triggeredAbility" &&
    tokenGrantedAbilityId === undefined && triggerKeyword === undefined && !delayedItem &&
    isTokenTriggerEntity(item.entityId);
  if (!def && tokenGrantedAbilityId === undefined && triggerKeyword === undefined && !delayedItem && !tokenBodyTrigger) {
    // Every playable card must be registered (play-time validation guards
    // this); reaching here means an unregistered entity was placed on the
    // Chain — fail loudly instead of silently skipping the effect.
    throw new UnsupportedCard(item.entityId, "no CardDefinition registered");
  }

  // B7 — a TRIGGERED KEYWORD (830 Deploy / 831 Disarm) has no
  // `triggeredAbilities` entry. It owns its own effect and resolves through
  // this SAME FEPR step, exactly like a triggered ability (401.1). The effect
  // is executed below in the instruction loop; nothing else about the item
  // (targets, Deflect, 359.3.d) differs.
  if (triggerKeyword !== undefined && item.itemType !== "triggeredAbility") {
    throw new UnsupportedCard(
      item.entityId,
      `chain item ${item.chainItemId} carries triggerKeyword="${triggerKeyword}" but itemType="${item.itemType}" (only a triggered ability may come from a keyword)`,
    );
  }

  // Round 32 Stream D — "reveal their hand, then choose a card from it"
  // (425.3.a / 425.4). The reveal is opened here, at the start of resolution;
  // if at least one revealed card is eligible the resolution PAUSES and only
  // the controller's chooseHandCard can resume it. With no eligible card the
  // instruction is impossible and the resolution continues (the card's own
  // resolve closes the Reveal).
  const handChoiceSpec = handChoiceSpecFor(item);
  if (
    handChoiceSpec !== undefined &&
    item.handChoiceAnswered !== true &&
    item.handChoiceCardInstanceId === undefined
  ) {
    if (openHandChoiceReveal(state, item, handChoiceSpec)) return;
  }

  // 158.1 + 820.1.d: execute the rules text top to bottom; Repeat executes
  // the instructions one additional time. Each execution re-checks target
  // legality (359.3.e) inside the effect implementation.
  //
  // The creation-time configuration owns exactly one binding per entity.
  // The chain pins its identifier; there is no process-global selection or
  // fallback when a binding is absent/mismatched.
  // Battlefield ability definitions are pinned in the battlefieldDefinitions execution table.
  const battlefieldAbility = (item.itemType === "triggeredAbility" && isBattlefieldSourceInstanceId(item.instanceId)) ||
    (item.itemType === "activatedAbility" && isBattlefieldGrant(item.activatedAbilityRef));
  if (!item.executionBindingId && tokenGrantedAbilityId === undefined && triggerKeyword === undefined && !delayedItem && !tokenBodyTrigger && !battlefieldAbility) {
    throw new Error(`Missing execution binding: ${item.entityId}`);
  }
  const binding = tokenGrantedAbilityId === undefined && triggerKeyword === undefined && !delayedItem && !tokenBodyTrigger && !battlefieldAbility
    ? executionBindingFor(state, definitionEntityId, item.executionBindingId)
    : undefined;
  const compiledEffect = binding?.effect;
  const resolveCtx = {
    state,
    item,
    rng,
    // Resolution trace lines are part of the deterministic state (rule 158.1
    // execution order) and therefore of the replay hash.
    log: (message: string) => {
      state.resolutionTraces.push(message);
    },
  };

  // A TRIGGERED ability's effect is its own TriggeredAbilityDefinition.resolve
  // (383.2.b: "the Effect is the Instructions that are not part of the
  // Condition"), NOT the card's spell/activated resolve. Rule 401.1: an ability
  // finishing the steps of playing becomes a Finalized Chain Item "just like a
  // Spell" — so it resolves through this same step, dispatching to the ability.
  const triggerAbility = item.itemType === "triggeredAbility" && tokenGrantedAbilityId === undefined && triggerKeyword === undefined && !delayedItem
    ? triggeredAbilitiesOf(item.entityId)?.[item.triggerAbilityIndex ?? -1]
    : undefined;
  if (triggerKillCount(triggerAbility?.costWithinInstruction) && !item.paidKillPayerIds) {
    throw new Error(`Missing confirmed kill payment for ${item.chainItemId} (357.2.a)`);
  }
  if (
    item.itemType === "triggeredAbility" &&
    tokenGrantedAbilityId === undefined &&
    triggerKeyword === undefined && !delayedItem &&
    !triggerAbility
  ) {
    // A trigger item whose ability cannot be located is a registration/
    // bookkeeping defect — fail loud rather than resolve a no-op.
    throw new UnsupportedCard(
      item.entityId,
      `triggered ability #${String(item.triggerAbilityIndex)} is not registered`,
    );
  }

  // 377.3 / 145.2: an ACTIVATED ability resolves through its own registered
  // spec (activated.ts), NOT through the unit's card `resolve` (a Unit's
  // spell resolve is empty — it is not a spell). Its source permanent stays on
  // the Board: there is no card to send to Trash (359.3.d is spell-only).
  const isEquip = item.itemType === "activatedAbility" && item.activatedKeyword === "equip";
  const activatedAbility = item.itemType === "activatedAbility" && !isEquip
    ? referencedAbility(item.activatedAbilityRef ?? { entityId: item.entityId, abilityIndex: item.activatedAbilityIndex ?? -1 })
    : undefined;
  if (item.itemType === "activatedAbility" && !isEquip && !activatedAbility) {
    throw new UnsupportedCard(
      item.entityId,
      `activated ability #${String(item.activatedAbilityIndex)} is not registered`,
    );
  }

  // 820.1.d / Repeat applies to spells. A triggered or activated ability is
  // never given Repeat through the play path, so it always executes once.
  const repeats = repeatChoicesOf(item);
  const executions = item.itemType === "spell" && item.repeatPaid ? 1 + repeats.count : 1;
  // XCOST-REBUILD — 204.3.a: a Spell whose printed cost is "Pay any amount of …" settles its X
  // per execution (820.2). The X is written to `item.x` only for the execution being resolved.
  const settlesX = item.itemType === "spell" && def?.xCost !== undefined;
  if (settlesX && def!.xCost!.min !== 0) {
    // Only min 0 is implemented: a minimum above 0 would need an unpayable-pause policy that is not specified.
    throw new UnsupportedCard(item.entityId, `settlement X with minimum ${def!.xCost!.min} is not implemented (204.3.a)`);
  }
  // 820.2.a: each additional execution may carry its own play-time choices
  // (item.repeatTargets[i - 1]); without them it re-uses the initial targets.
  const repeatTargets = repeats.targets;
  if (repeatTargets !== undefined && repeatTargets.length !== executions - 1) {
    // 820.2: choices are made per paid Repeat. A mismatch is a bookkeeping
    // defect — fail loud, never fall back to the initial targets.
    throw new Error(
      `Chain item ${item.chainItemId}: repeatTargets has ${repeatTargets.length} entries for ${executions - 1} additional execution(s)`,
    );
  }
  const initialTargets = item.targetInstanceIds;
  const initialDestination = item.moveDestination;
  const initialBattlefield = item.battlefieldChoice;
  const repeatFields = repeats.battlefields;
  if (repeatFields && repeatFields.length !== executions - 1) {
    throw new Error(`Chain item ${item.chainItemId}: expected ${executions - 1} Repeat battlefield choices, got ${repeatFields.length}`);
  }
  // JAYCE-1 / 820.2.a — each additional execution may carry its own MODE ("may make different choices").
  // Absent = every execution uses the initial mode (the item's chosenMode is never touched).
  const repeatModes = repeats.modes;
  const initialChosenMode = item.chosenMode;
  if (repeatModes !== undefined && repeatModes.length !== executions - 1) {
    throw new Error(
      `Chain item ${item.chainItemId}: repeatModes has ${repeatModes.length} entries for ${executions - 1} additional execution(s)`,
    );
  }
  try {
    // DIANA-R2 P2 — 820.2: a paused counter resumes at the next Repeat execution.
    const selectedModes = item.selectedModes;
    for (let position = item.resumeMode ?? item.resumeExecution ?? 0; position < (selectedModes?.length ?? executions); position++) {
      const i = selectedModes ? 0 : position;
      if (item.instructedPlays) {
        continueInstructedPlays(state, item);
        if (item.instructedPlays) return;
        continue;
      }
      if (selectedModes) {
        const mode = selectedModes[position]!;
        item.resumeMode = position;
        item.chosenMode = mode.id;
        item.targetInstanceIds = [...mode.targets];
      }
      // Handlers and the AST interpreter both read item.targetInstanceIds, so
      // the per-execution set is swapped in here and restored in `finally`
      // (nothing leaks between executions or after resolution).
      if (item.repeatMoveDestinations) item.moveDestination = i ? item.repeatMoveDestinations[i - 1] ?? initialDestination : initialDestination;
      if (repeatFields) item.battlefieldChoice = i === 0 ? initialBattlefield : repeatFields[i - 1];
      if (repeatModes !== undefined) {
        item.chosenMode = i === 0 ? initialChosenMode : repeatModes[i - 1]!;
        if (i > 0) {
          state.resolutionTraces.push(
            `repeat-execution:${item.entityId}#${i} mode=${item.chosenMode} (820.2.a)`,
          );
        }
      }
      if (repeatTargets !== undefined) {
        item.targetInstanceIds = i === 0 ? initialTargets : [...repeatTargets[i - 1]!];
        if (i > 0) {
          state.resolutionTraces.push(
            `repeat-execution:${item.entityId}#${i} targets=[${item.targetInstanceIds.join(",")}] (820.2.a)`,
          );
        }
      } else if (repeatModes !== undefined && i > 0) {
        // JAYCE-1 / 820.2.a — a Repeat that switches to a target-less mode has no targets to choose again;
        // the initial mode's targets belong to the initial execution and are not re-used.
        item.targetInstanceIds = [];
      }
      const spellUsesInstructions = item.itemType === "spell" && !compiledEffect &&
        (def?.effects !== undefined || def?.sequence !== undefined || def?.modes?.find(mode => mode.id === item.chosenMode)?.effects !== undefined);
      const usesInstructions = spellUsesInstructions || activatedAbility?.effects !== undefined || triggerAbility?.effects !== undefined;
      if (triggerAbility?.when === "reflexive" && item.targetInstanceIds.length > 0) {
        item.targetInstanceIds = item.targetInstanceIds.map((target, index, chosen) =>
          findInvalidTriggerTarget(state, item, triggerAbility, [target], item.battlefieldChoice, chosen.slice(0, index))
            ? MISTARGETED_TARGET : target);
      }
      if (!usesInstructions && item.targetInstanceIds.length > 0 &&
          !prepareHandlerTargets(state, item, item.itemType === "spell" && !!(def?.moveTargetCount || def?.requiresMoveDestination === "group" || def?.resolvesIndependentInstructionsOnMistarget),
            item.itemType === "spell" ? def?.resolvesIndependentInstructionsOnMistarget : triggerAbility?.resolvesIndependentInstructionsOnMistarget)) continue;
      // XCOST-REBUILD — 204.3.a / 820.2: this execution's X is chosen and paid at settlement. Until the
      // controller answers (chooseSpellX) the item PAUSES here: nothing executes and `item.x` is absent.
      // Once answered, `item.x` is written for THIS execution only and the handler reads it from there.
      if (settlesX) {
        delete item.x;
        const answered = item.spellXChoices?.[i];
        if (answered === undefined) {
          state.pendingSpellX = { chainItemId: item.chainItemId, playerId: item.controllerId, executionIndex: i };
          item.resumeExecution = i;
          return;
        }
        if (answered > 0) item.x = answered;
      }
      if (delayedItem) {
        // M4 (D8/D11): Delayed Ability resolves from its snapshotted record.
        withEffectChoices(state, item, () => resolveDelayedEffect(state, item, resolveCtx.log, resolveCtx.rng));
      } else if (tokenGrantedAbilityId !== undefined) {
        // 184.3 / 187.11: a token body's printed ability has no CardDefinition
        // and no execution binding. Its single runtime owns the effect; this is
        // the SAME chain item/FEPR path as every other triggered ability.
        resolveTokenGrantedAbility(
          state,
          item.instanceId,
          tokenGrantedAbilityId,
          item.targetInstanceIds[0] === undefined
            ? {}
            : {
                banishInstanceId: item.targetInstanceIds[0],
                // 359.3.e.7: a target that left the Trash before resolution is
                // mistargeted; the banish (and its "If you do") is ignored.
                mistargetIsNoOp: true,
              },
          item,
        );
      } else if (triggerAbility) {
        invokeTriggeredResolve(triggerAbility, resolveCtx);
        if (item.awaitingInstructionKillReplacement) {
          item.resumeExecution = i;
          return;
        }
        const selection = triggerAbility.thenChooseFromHand?.selector;
        if (selection && !state.isGameOver && selection.candidates(state, item.controllerId).length >= selection.countMin) {
          state.pendingHandChoice = {
            chainItemId: item.chainItemId, playerId: item.controllerId, ownerId: item.controllerId, sourceEntityId: item.entityId,
          };
          item.resumeExecution = i + 1;
          return;
        }
      } else if (triggerKeyword !== undefined) {
        // B7 — 830.1.b / 831.1.d: a TRIGGERED KEYWORD owns its own effect; it
        // has no definition entry (checked above) and no execution binding.
        // Resolution reads the LIVE source, the same contract Assault's value
        // follows: nothing about the keyword is snapshotted at detection.
        resolveKeywordTrigger(resolveCtx, triggerKeyword);
      } else if (isEquip) {
        const gear = findBoardCard(state, item.instanceId);
        const bearer = findBoardCard(state, item.targetInstanceIds[0]!);
        if (gear && gear.cardType === "Gear" && !gear.hidden && !isFaceUpUnit(gear) &&
            bearer && isFaceUpUnit(bearer) && bearer.controllerId === item.controllerId) {
          attachCardToUnit(state, gear, bearer, item.controllerId);
          armGearCopyChoice(state, item.controllerId, gear, bearer);
        }
      } else if (activatedAbility) {
        // 377.3: the ability's own effect — never the unit's `def.resolve`
        // (a Unit's spell resolve is empty) and never a compiled spell effect.
        //
        // B5 / E8: X travels on the ChainItem (204.3.a — the amount IS the
        // amount paid at activation). It is read from the item ONLY; resolution
        // never re-derives it from the Rune Pool. An item carrying `x` for an
        // ability with no `xCost` is a bookkeeping defect: fail loud instead of
        // dropping the field silently.
        if (item.x !== undefined && activatedAbility.xCost === undefined) {
          throw new UnsupportedCard(
            item.entityId,
            `chain item ${item.chainItemId} carries x=${item.x} but activated ability #${String(item.activatedAbilityIndex)} has no X cost (356)`,
          );
        }
        invokeActivatedResolve(activatedAbility, {
          state,
          instanceId: item.instanceId,
          ...(item.activatedSourceObjectKey && { sourceObjectKey: item.activatedSourceObjectKey }),
          chainItemId: item.chainItemId,
          playerId: item.controllerId,
          // 403.2: the effect targets chosen at activation travel on the item.
          targetInstanceIds: activatedAbility.captureSingleBoardTarget && !resolveBoardTarget(state, item) ? [] : [...item.targetInstanceIds],
          ...(item.x === undefined ? {} : { x: item.x }),
          // LEGEND-5 — 355.4: the Move Destination chosen at activation (Chain item, never re-derived).
          ...(item.moveDestination === undefined ? {} : { moveDestination: item.moveDestination }),
          // 355.10.d — the Battlefield chosen at activation (Chain item, never re-derived).
          ...(item.battlefieldChoice === undefined ? {} : { battlefieldChoice: item.battlefieldChoice }),

          // printed draw can perform the 432.2.b randomized Burn Out recycle.
          ...(rng === undefined ? {} : { rng }),
          log: resolveCtx.log,
        });
      } else if (compiledEffect) {
        // XCOST-1 — a compiled spell path does not read `item.x`; an X item must never run through it.
        if (item.x !== undefined) {
          throw new UnsupportedCard(
            item.entityId,
            `chain item ${item.chainItemId} carries x=${item.x} but its compiled resolution has no X cost (204.3.a)`,
          );
        }
        state.resolutionTraces.push(
          `execution-version:${item.entityId}=compiled-ast(${compiledEffect.rulesRevisionId})`,
        );
        withEffectChoices(state, item, () => executeCompiledEffect(state, compiledEffect, resolveCtx));
      } else {
        // R85 — 403.2: a choose-one spell runs the chosen mode's resolution.
        // XCOST-1 — an item carrying X must be a Spell that declares an X cost; a payload
        // field on any other spell is a bookkeeping defect, so it fails loud (never a silent no-op).
        if (item.x !== undefined && def!.xCost === undefined) {
          throw new UnsupportedCard(
            item.entityId,
            `chain item ${item.chainItemId} carries x=${item.x} but the spell declares no X cost (204.3.a)`,
          );
        }
        try {
          withEffectChoices(state, item, () => withSpellMode(def!, item.chosenMode).resolve(resolveCtx));
        } catch (error) {
          if (executions > 1 && (item.wholeHandDiscard || state.pendingSplit?.chainItemId === item.chainItemId || state.pendingRevealPlay?.chainItemId === item.chainItemId ||
              (state.pendingSequentialChoice?.kind === "resolutionOption" && state.pendingSequentialChoice.chainItemId === item.chainItemId))) item.resumeExecution = i;
          throw error;
        }
        if (item.awaitingInstructionKillReplacement) {
          item.resumeExecution = i + 1;
          return;
        }
        if (item.splitAnswered && i + 1 < executions) {
          delete item.splitAllocation;
          delete item.splitAnswered;
        }
        if (item.revealPlayAnswer && i + 1 < executions) delete item.revealPlayAnswer;
        if (state.pendingReplacementChoice?.kind === "chain-exit" && item.resumeInstruction !== undefined) {
          item.awaitingChainExitChoice = true;
          item.resumeExecution = i;
          return;
        }
        if (item.triggeredPredictWindow === "open") {
          item.resumeExecution = i;
          return;
        }
      }
      if (state.isGameOver) {
        if (!item.card) {
          recordChainResolution(state, item, executions);
          state.chain = state.chain.filter(entry => entry !== item);
        }
        return;
      }
      if (item.instructedPlays) {
        item.resumeExecution = position;
        continueInstructedPlays(state, item);
        if (item.instructedPlays) return;
      }
      if (state.pendingReplacementChoice?.kind === "chain-exit") item.awaitingChainExitChoice = true;
      if (state.pendingTokenPlacement || item.awaitingChainExitChoice) {
        if (selectedModes) item.resumeMode = position + 1;
        else item.resumeExecution = position + 1;
        return;
      }
      if (state.pendingEffectCount?.reflexive?.chainItemId === item.chainItemId) {
        item.resumeExecution = i + 1;
        return;
      }
      if (state.pendingRemake && i + 1 < executions) {
        state.pendingRemake.resumeChainItemId = item.chainItemId;
        item.resumeExecution = i + 1;
        return;
      }
      if ((state.pendingSequentialChoice?.kind === "retainEach" || state.pendingSequentialChoice?.kind === "orderedUnits" ||
          state.pendingSequentialChoice?.kind === "resolutionOption") && state.pendingSequentialChoice.chainItemId === item.chainItemId) {
        item.resumeExecution = i;
        return;
      }
      if ((state.pendingSequentialChoice?.kind === "transferEquipment" || state.pendingSequentialChoice?.kind === "nameSpell") &&
          state.pendingSequentialChoice.chainItemId === item.chainItemId) {
        item.resumeExecution = i + 1;
        return;
      }
      // DIANA-R2 P2/P3 — this execution paused: keep the item on the Chain (not finalized,
      // not placed) and record where to resume. A counter-unless-pays answer completes
      // this execution's ask, so the next Repeat execution resumes (820.2). A rune
      // choice is answered INSIDE this execution, so it re-runs this execution and its
      // answered step is skipped by the card (runeChoiceAnswered).
      if (state.pendingRuneChoice !== undefined && state.pendingRuneChoice.chainItemId === item.chainItemId) {
        item.resumeExecution = i;
        return;
      }
      if (state.pendingTriggerCost?.appliedMoveCosts && state.pendingTriggerCost.chainItemId === item.chainItemId) {
        if (selectedModes) item.resumeMode = position;
        else item.resumeExecution = i;
        return;
      }
      if (state.pendingCounterPayment !== undefined && state.pendingCounterPayment.counterChainItemId === item.chainItemId) {
        item.resumeExecution = i + 1;
        return;
      }
    }
  } finally {
    item.targetInstanceIds = initialTargets;
    if (item.repeatMoveDestinations) item.moveDestination = initialDestination;
    if (repeatFields) item.battlefieldChoice = initialBattlefield;
    // XCOST-REBUILD — the settled X lives only while its execution resolves (never after a pause or exit).
    if (settlesX) delete item.x;
    if (repeatModes !== undefined) item.chosenMode = initialChosenMode;
    if (item.selectedModes) delete item.chosenMode;
  }
  if (!placeLeavingCard(state, item, "resolution")) {
    item.awaitingChainExitChoice = true;
    if (item.selectedModes) item.resumeMode = item.selectedModes.length;
    else item.resumeExecution = executions;
    return;
  }
  delete item.resumeExecution;
  delete item.resumeMode;

  recordChainResolution(state, item, executions);

  // SPELLTIMING-1 · 420.4.a — "When you play a spell" fires when the play has been COMPLETED by the resolution of
  // the card, i.e. after its effect has run and it has been placed (359.3.d). Emitted only on this non-countered
  // path (the countered branch above returns first, so 420.4.a.1 holds), and never while the effect executes
  // (158.3 / 402.2). The Finalized fact (420.4.b) is the played ledger (markCardPlayed), written at Finalization.
  if (item.itemType === "spell") {
    // JHIN-2 — the real Energy spent: the base after reductions (paidCost, 206 audit basis for the payment) plus a
    // paid Repeat's Energy (820). Deflect tax is Power and adds nothing here.
    const repeatEnergy = item.repeatPaid === true ? (item.grantedRepeatEnergyPaid ?? def?.repeatCost?.energy ?? 0) : 0;
    const additionalEnergy = "additionalEnergyPaid" in item && typeof item.additionalEnergyPaid === "number" ? item.additionalEnergyPaid : 0;
    const energyPaid = (item.paidCost?.energy ?? 0) + repeatEnergy + additionalEnergy;
    const facts = {
      cardType: "Spell" as const,
      sourceInstanceId: item.instanceId,
      entityId: item.entityId,
      playerId: item.originalControllerId ?? item.controllerId,
      energyCost: def?.cost.energy ?? 0,
      powerCost: def?.cost.powerAmount ?? 0,
      energyPaid,
    };
    pushTriggerEvent(state, {
      kind: "cardPlayed",
      ...facts,
      originZone: item.fromFacedown ? "facedown" : item.playOriginZone ?? "hand",
      ...(item.fromFacedown ? { fromFacedown: true } : {}),
    });
    pushTriggerEvent(state, { kind: "spellPlayed", ...facts });
  }

  // 340.1: the item leaves the Chain (319.5: a Cleanup becomes outstanding —
  // the caller's post-action Cleanup covers it).
  const idx = state.chain.indexOf(item);
  if (idx >= 0) state.chain.splice(idx, 1);

  releaseReflexiveTriggers(state, item);
  settleAfterResolution(state, item);
}

function recordChainResolution(state: GameState, item: ChainItem, executions: number): void {
  state.chainResolutionRecords.push({
    chainItemId: item.chainItemId,
    sourceEntityId: item.entityId,
    controllerId: item.controllerId,
    status: "resolved",
  });
  emitChainItemResolved(state, item, executions);
}

/**
 * Rule 334.2.a + 336.1: a resolution may make further Chain Items Pending
 * ("these will be processed by the same FEPR process that produced them").
 * Detect and finalize them here; they are then RESOLVED by whichever loop is
 * driving FEPR — never by this function, so the resolution machinery is not
 * nested inside itself.
 *
 * 473.2: any Score buffered along that path (a Conquer detected on a Cleanup
 * inside a resolution) is consumed by the same pass, so its Score abilities
 * are checked after the event was processed (383.2.c) rather than sitting in
 * the buffer until some later trigger pass.
 */
export function settleTriggeredAbilities(state: GameState): void {
  checkAndFinalizeTriggers(state, drainScoreTriggerEvents(state));
}

/**
 * Deterministic state hash including resolution traces (for replay checks
 * that must distinguish identical board states with different effect logs).
 * stateHash serializes every field, so resolutionTraces is covered.
 */
export function stateHashWithTraces(state: GameState): string {
  return stateHash(state);
}

// Lotus L3/L5: damage-order.ts resumes a paused resolution through this function; it cannot import it
// (import cycle), so it is registered at module load. Function declarations are hoisted, so this is safe.
registerNewestFinalizedResolver(resolveNewestFinalized);
