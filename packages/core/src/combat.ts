/**
 * Combat resolution: Showdown → Combat Damage Step → Resolution.
 *
 * Core Rules 2026-07-16:
 * - 341-348: Showdown (Window of Opportunity)
 * - 465: Combat Damage Step (sum Might, assign damage, deal simultaneously)
 * - 466: Resolution Step (cleanup, recall, determine result, establish control)
 * - 143.2.b: Unit is Killed when damage >= Might
 * - 143.3.b.2: Damage healed during Combat Cleanup
 * - 468.5/468.5.d (1.5; old 466.5/466.5.d): Establishing Control → Conquer
 *   (via scoring.applyConquer,
 *   which enforces 470 once-per-Battlefield-per-turn and 471.1.b Final Point) // RULE-DELETED-IN-1.5: 待语义复核
 * - Victory is NEVER decided here: it is checked at Cleanup (323.1/472).
 *
 * Phase 1 simplification: The Showdown's Window of Opportunity (playing
 * spells/abilities via Chain/Focus) is not yet implemented. Both players
 * auto-pass Focus, and combat resolves immediately. The damage assignment
 * and resolution rules are fully implemented (not "total power wins").
 */
import type { GameState, PlayerId, CardInstance, BattlefieldState, DamageOrderChoice, TriggerQueueEntry } from "./types.js";
import type { Rng } from "./rng.js";
import { isFaceUpUnit, isUnitInstance } from "./unit-type.js";
import { applyConquer } from "./scoring.js";
import { clearMarkedDamage, effectiveMight as effectsEffectiveMight, expireModifiers, findUnit, friendlyGearAtBattlefield, isLethal, killSimultaneousUnits, markDamage } from "./effects.js";
import { getCardDefinition } from "./carddefs.js";
import { boardUnitsOrGears } from "./gear.js";
import { withDeathBatch } from "./death-batch.js";
import { killLethallyDamagedUnits } from "./cleanup.js";
import { dispatchProposedEventReplacement } from "./replacement-dispatch.js";
import { autoFinalizeTriggers, collectTriggeredAbilities, drainScoreTriggerEvents, enqueueCombatWonTriggers, hasWhenConsumer, pendingTriggers, pushDefendEvent, pushTriggerEvent, runTriggerPass, triggerQueueOf } from "./triggers.js";
import { ACTION_ANSWER, type PendingAnswer } from "./pending-registry.js";
import { applyCombatDoubles, mixedCombatPrevention } from "./lotus-combat.js";
import {
  allocateCombatDamage,
  damageAssignmentPriority,
  ignoresTankWhileAssigning,
  isExemptFromMandatoryAssignment,
  type DamageAssignmentOptions,
} from "./tank.js";
import { empowerCombatEndParticipants } from "./cards-empower.js";
import { dealsNoCombatDamage } from "./primitives-g1-b.js";
import { excessFacedownField, removeHiddenCardsNotSharingControl as removeHiddenNotSharing } from "./hidden.js";
import { emitUnitMoved } from "./rule-events.js";

/**
 * Trigger a Showdown at a battlefield: mark it as contested and set
 * attacker/defender designations.
 *
 * Rule 316.7: Combat occurs when opposing units are at the same Battlefield.
 * Rule 341: Showdown is the Window of Opportunity before Combat Damage Step.
 */
export function triggerShowdown(
  state: GameState,
  bfIndex: number,
  attackerId: PlayerId,
): void {
  const bf = state.battlefields[bfIndex]!;
  const defenderId = (1 - attackerId) as PlayerId;

  // 383.4.e.2.a / 464.2.c.3: a Unit gains the Attacker designation when this
  // Combat starts, and only once per Combat. A Battlefield that was already
  // Contested belongs to a Combat whose designations were assigned earlier, so
  // re-staging (another Move into the same Combat) must not produce a second
  // Attack Trigger for the same Unit.
  const combatAlreadyStarted = bf.contested && bf.attackerId !== null;

  bf.contested = true;
  bf.attackerId = attackerId;
  bf.defenderId = defenderId;

  if (!combatAlreadyStarted) {
    recordAttackerDesignations(state, bf, attackerId);
    // B4 — "When you defend here": the defender designation is new with this
    // Combat, so the defend event is produced once per Combat (same guard).
    pushDefendEvent(state, bfIndex, defenderId);
  }
}

/**
 * 383.4.e / 464.2.c.3 — record one Attack event per Unit controlled by the
 * player who applied Contested status.
 *
 * This is the combat-staging producer used by `triggerShowdown`. The effect
 * Move staging in `effects.ts::moveUnitByEffect` writes the same record inline
 * (it cannot import this module without a cycle). The trigger pass drains the
 * buffer after the Combat was staged (383.2.c: conditions are evaluated after
 * the inciting event was processed) and matches each record against the live
 * source instance (383.2.c.1). Hidden (facedown) cards are not Units
 * (355.9.a.3 / 422.3) and never gain the Attacker designation.
 */
export function recordAttackerDesignations(
  state: GameState,
  battlefield: BattlefieldState,
  attackerId: PlayerId,
): void {
  if (hasWhenConsumer(state, "soloCombat")) {
    for (const playerId of [0, 1] as const) {
      const participants = battlefield.units.filter(unit => unit.controllerId === playerId && isFaceUpUnit(unit));
      if (participants.length === 1) pushTriggerEvent(state, {
        kind: "soloCombat", playerId, designation: playerId === attackerId ? "attacker" : "defender",
        zone: "battlefield", battlefieldIndex: battlefield.index, sourceInstanceId: participants[0]!.instanceId,
      });
    }
  }
  for (const unit of battlefield.units) {
    if (unit.controllerId !== attackerId || !isFaceUpUnit(unit)) continue;
    (state.attackEvents ??= []).push({
      unitInstanceId: unit.instanceId,
      controllerId: attackerId,
      battlefieldIndex: battlefield.index,
    });
  }
}

/**
 * Round 56 — the only interactive seam of the synchronous Combat Damage Step:
 * the assigning player's order for multiple Backline targets (467.2.c.7 /
 * 826.3). Combat resolves in one call, so the choice is supplied with it and
 * is never stored on GameState (replays without a choice keep the pre-R56
 * deterministic instanceId order).
 *
 * The attacker assigns damage to the DEFENDER's Units and vice versa, so each
 * side has its own order field.
 */
export interface CombatDamageAssignmentChoices {
  /** Order used when the ATTACKER assigns damage to the defender's Units. */
  attackerBacklineOrder?: readonly string[];
  /** Order used when the DEFENDER assigns damage to the attacker's Units. */
  defenderBacklineOrder?: readonly string[];
  /**
   * Lotus L4 — the controller's Prevent/Double order for each Unit that has both (instanceId →
   * order). Answered during the Showdown close-out, before assignment (timing.ts::closeShowdown).
   */
  combatDamageOrders?: Readonly<Record<string, DamageOrderChoice>>;
}

/**
 * Resolve combat at a contested battlefield.
 *
 * This implements the full Combat Damage Step (465) and Resolution Step (466):
 * 1. Sum attacker's and defender's total Might (467.2.a/b)
 * 2. Assign damage: attacker → defender's units, defender → attacker's units (467.2.c)
 *    - Tank Units in the damaged group are assigned lethal damage first (815.1.b)
 *    - Backline Units are assigned damage last (826); Tank+Backline applies
 *      exactly one requirement, chosen per Unit (467.2.c.8-c.9)
 *    - A Unit that cannot be dealt damage is exempt from mandatory assignment
 *      (467.2.c.10)
 *    - Lethal damage to one unit before moving to the next (467.2.c.3)
 *    - Can't over-assign unless no other units remain (467.2.c.4)
 * 3. Deal all damage simultaneously (467.2.d)
 * 4. Kill units with damage >= Might (143.2.b) → move to trash
 *
 * Stun (rule 423): a Stunned Unit does not contribute its Might to the damage
 * sums (423.1.b) — it is excluded from 467.2.a/467.2.b, so it deals no combat
 * damage either as an attacker or as a defender. It is NOT excluded from the
 * damage ASSIGNMENT targets: 424.1.c requires damage equal to or greater than
 * its full Might to kill it, so it must still be assigned damage normally and
 * its lethality is judged with the unmodified effectiveMight().
 * 5. Combat Cleanup: heal all units (466.1.a.1)
 * 6. Recall attackers to base if defenders remain (466.1.a.2)
 * 7. Determine result: who has units remaining (468.3)
 * 8. Establish control / conquer (468.5 → scoring.applyConquer)
 * 9. Clear contested status (468.7)
 *
 * `rng` is forwarded to applyConquer for the Final Point replacement draw
 * (471.1.b.1) in case that draw Burns Out (432.1.a).
 */
export function resolveCombat(
  state: GameState,
  bfIndex: number,
  rng?: Rng,
  assignmentChoices?: CombatDamageAssignmentChoices,
): void {
  const bf = state.battlefields[bfIndex]!;
  if (!bf.contested || bf.attackerId === null || bf.defenderId === null) return;

  const attackerId = bf.attackerId;
  const defenderId = bf.defenderId;

  // Separate attacker's and defender's units at this battlefield.
  // 355.9.a.3 / 422.3 / 811.1.c.1: a facedown hidden card is not a Unit — it is
  // neither an attacker nor a defender, contributes no Might, receives no
  // combat damage, and cannot keep a Conquer alive (468.5 counts "Units
  // remaining here"). It stays in bf.units untouched (the Facedown Zone).
  const attackerUnits = bf.units.filter((u) => isUnitInstance(u) && u.controllerId === attackerId && !u.hidden);
  const defenderUnits = bf.units.filter((u) => isUnitInstance(u) && u.controllerId === defenderId && !u.hidden);

  // Combat-end participant snapshot (rule 468.7 / 442.2). "A combat that I was
  // in" is fixed when Combat starts: every Unit present for either side is a
  // participant, even if it is killed or moved later in this resolution. The
  // snapshot is taken HERE so damage assignment/kills can never lose a
  // participant; the Empower hook runs once, after combat has truly ended.
  const combatParticipants: CardInstance[] = [...attackerUnits, ...defenderUnits];

  // 467.2.a: Sum attacker's Might — a Stunned attacker contributes nothing
  // (423.1.b: "does not contribute its might to damage in the combat damage // RULE-DELETED-IN-1.5: 待语义复核
  // step"). It stays in attackerUnits as a damage RECIPIENT (424.1.c).
  const attackerMight = sumMight(state, attackerUnits, defenderUnits);
  // 467.2.b: Sum defender's Might — Stunned defenders likewise contribute 0.
  const defenderMight = sumMight(state, defenderUnits, attackerUnits);

  // 467.2.c: Assign damage (Tank first, normal, Backline last). Inside the
  // Backline bucket the assigning player's `backlineOrder` choice wins; without
  // one the order is deterministic by instanceId (467.2.c.7). The whole
  // allocation has exactly ONE implementation:
  // tank.ts::allocateCombatDamage (this function is a thin wrapper).
  // Tank+Backline exclusivity (467.2.c.8-c.9) and 467.2.c.10 immunity
  // exemption are handled there as well.
  //
  // 764-767 / Dune Surfer: an assigning player who controls an ignore-Tank
  // Unit at this Battlefield assigns as if the opposing [Tank] abilities were
  // inactive. The flag is per assigning player (never global) and computed
  // from the live board at assignment time.
  const attackerIgnoresTank = ignoresTankWhileAssigning(state, attackerId, bfIndex);
  const defenderIgnoresTank = ignoresTankWhileAssigning(state, defenderId, bfIndex);
  //
  // The returned `excess` is the 467.2.c.4 remainder — the amount that could
  // not be assigned because no further legal targets remained. It is captured
  // HERE (at assignment time), before 467.2.d applies it and long before
  // 466.1.a.1 heals it away, and is bucketed by the responsible player: the
  // attacker assigns against the defender's units, the defender against the
  // attacker's.
  const attackerAssignment = assignDamage(state, attackerMight, defenderUnits, {
    ignoreTank: attackerIgnoresTank,
    assigningPlayerId: attackerId,
    ...(assignmentChoices?.attackerBacklineOrder !== undefined
      ? { backlineOrder: assignmentChoices.attackerBacklineOrder }
      : {}),
    ...(assignmentChoices?.combatDamageOrders !== undefined
      ? { damageOrders: assignmentChoices.combatDamageOrders }
      : {}),
  });
  const defenderAssignment = assignDamage(state, defenderMight, attackerUnits, {
    ignoreTank: defenderIgnoresTank,
    assigningPlayerId: defenderId,
    ...(assignmentChoices?.defenderBacklineOrder !== undefined
      ? { backlineOrder: assignmentChoices.defenderBacklineOrder }
      : {}),
    ...(assignmentChoices?.combatDamageOrders !== undefined
      ? { damageOrders: assignmentChoices.combatDamageOrders }
      : {}),
  });
  const attackerAssignments = attackerAssignment.assignments;
  const defenderAssignments = defenderAssignment.assignments;
  const attackerExcess = attackerAssignment.excess;
  const defenderExcess = defenderAssignment.excess;

  // 163 / 467.2.d: apply prevention to each assigned damage event, then deal
  // the remaining damage simultaneously. Ki Barrier ("Prevent the next 7
  // damage that would be dealt to it this turn. (Opponents can assign it extra
  // combat damage to kill it.)") confirms prevention does not reduce the
  // amount assigned; excess assignment can still overcome the prevention.
  // Lotus L4 — 467.2.c.5: Double is applied here to the RAW assignment, once; the
  // assigned value is never doubled again when it is dealt (applyCombatDoubles).
  const damageAfterPrevention = [
    ...attackerAssignments.map((assignment) => ({ ...assignment, responsible: attackerId })),
    ...defenderAssignments.map((assignment) => ({ ...assignment, responsible: defenderId })),
  ].map(({ unit, amount, responsible }) => {
    const application = applyCombatDoubles(
      state,
      unit.instanceId,
      amount,
      assignmentChoices?.combatDamageOrders?.[unit.instanceId],
    );
    if (application.preventedAmount > 0) {
      if (!state.resolutionTraces) state.resolutionTraces = [];
      state.resolutionTraces.push(
        `Damage prevention: ${unit.instanceId} prevented ${application.preventedAmount} (${amount} -> ${application.finalAmount})`,
      );
    }
    return { unit, amount: application.finalAmount, responsible };
  });
  // 142.3.a: each entry is marked by the player who assigned it (the attacker's
  // assignments are the attacker's damage, the defender's the defender's).
  for (const { unit, amount, responsible } of damageAfterPrevention) {
    markDamage(state, unit, amount, responsible);
  }

  // 143.2.b: Kill units with damage >= Might → move to trash. Both sides are
  // one combat-damage game action, so their deaths form one batch (370.1.a.2).
  withDeathBatch(state, () => {
    killUnitsSimultaneously(state, bf, [attackerId, defenderId]);
  });

  // R75/T5 — 372: pause BEFORE the heal/recall/result steps. The damage is
  // already applied; the simultaneous kills and everything after this point
  // must wait for the order choice, otherwise the pending unit is healed back to
  // life and the result is computed on a board that never resolved.
  const resume = {
    battlefieldIndex: bfIndex, attackerExcess, defenderExcess,
    participantInstanceIds: combatParticipants.map(unit => unit.instanceId),
  };
  if (state.pendingReplacementChoice !== undefined) {
    state.pendingCombatResume = resume;
    state.resolutionTraces.push(
      "combat-paused-for-replacement-choice:372 (heal/recall/result deferred to the resume)",
    );
    return;
  }

  // No pause: finish the combat immediately (the same tail a paused combat
  // resumes into, so both paths share exactly one implementation).
  finishCombatResolution(state, resume, rng);
}

/**
 * R75 — the part of a combat that runs AFTER the damage step (466.1.a.1 heal →
 * 466.1.a.2 recall → 468.3 result → 468.5 control/conquer → 468.5.c hidden
 * removal → 468.7 end). Split out so a paused 372 replacement choice can resume
 * exactly this tail instead of re-running (and double-dealing) the damage step.
 *
 * Every input is a snapshot taken when the pause happened: the excess damage was
 * captured at assignment time (467.2.c.4) and the participant list at combat
 * start (468.7 / 442.2), neither of which can be re-derived after units died.
 */
export function finishCombatResolution(
  state: GameState,
  resume: NonNullable<GameState["pendingCombatResume"]>,
  rng: Rng | undefined,
): void {
  const bfIndex = resume.battlefieldIndex;
  const bf = state.battlefields[bfIndex]!;
  const attackerId = bf.attackerId;
  const defenderId = bf.defenderId;
  if (attackerId === null || defenderId === null) return;
  withDeathBatch(state, () => killLethallyDamagedUnits(state));
  if (state.pendingReplacementChoice) {
    state.pendingCombatResume = resume;
    return;
  }
  const attackers = bf.units.filter(unit => isFaceUpUnit(unit) && unit.controllerId === attackerId);
  const defenders = bf.units.filter(unit => isFaceUpUnit(unit) && unit.controllerId === defenderId);
  let recallInstanceIds: readonly string[] = [];
  if (attackers.length && defenders.length) {
    const proposalId = resume.tieProposalId ?? `combat-tie:${state.totalActions}:${bfIndex}`;
    if (resume.tieProposalId === undefined) {
      const survivors = [...attackers, ...defenders].map(({ instanceId, controllerId, damage }) => ({ instanceId, controllerId, damage }));
      const answer = dispatchProposedEventReplacement(state, attackers[0]!, {
        proposalId, verb: "combat-tie", actorId: attackerId, targetInstanceIds: survivors.map(unit => unit.instanceId),
        combatTie: { battlefieldIndex: bfIndex, defenderId, survivors },
      });
      if (answer === "pending") {
        state.pendingCombatResume = { ...resume, tieProposalId: proposalId };
        return;
      }
    }
    const replacement = state.proposalInterceptions?.find(entry => entry.proposalId === proposalId);
    recallInstanceIds = replacement ? replacement.recallInstanceIds ?? [] : attackers.map(unit => unit.instanceId);
  }
  for (const unit of boardUnitsOrGears(state)) {
    if (isFaceUpUnit(unit)) clearMarkedDamage(unit);
  }

  // 466.1.a.2: Recall attackers to base if defenders remain (non-hidden only:
  // a facedown card is not a Unit and does not "remain" as a defender).
  if (recallInstanceIds.length) recallToBase(state, bf, recallInstanceIds);

  const result = { ...resume, recalledDuringCleanup: recallInstanceIds.length > 0 };
  const earlierTriggers = new Set(pendingTriggers(state));
  const events = drainScoreTriggerEvents(state);
  const deaths = events.filter(event => event.kind === "died" || event.kind === "unitDied");
  if (deaths.length) {
    const firstDeathTrigger = triggerQueueOf(state).length;
    collectTriggeredAbilities(state, deaths);
    const queue = triggerQueueOf(state);
    const simultaneous = queue.splice(firstDeathTrigger);
    queue.push(...simultaneous.filter(entry => entry.controllerId === state.turnPlayerId),
      ...simultaneous.filter(entry => entry.controllerId !== state.turnPlayerId));
  }
  runTriggerPass(state, events.filter(event => event.kind !== "died" && event.kind !== "unitDied"));
  if (combatResponsePending(state, earlierTriggers)) {
    state.pendingCombatResume = result;
    return;
  }
  determineCombatResult(state, result, rng);
}

type CombatResultTask = NonNullable<GameState["pendingCombatResume"]> & { recalledDuringCleanup: boolean };

function isCombatResultTask(task: GameState["pendingCombatResume"]): task is CombatResultTask {
  return task !== undefined && "recalledDuringCleanup" in task;
}

type CombatAnswerSlot = Extract<(typeof ACTION_ANSWER)[keyof typeof ACTION_ANSWER], keyof GameState>;
const answerSlots = [...new Set<PendingAnswer | "not-answer">(Object.values(ACTION_ANSWER))].filter(
  (slot): slot is CombatAnswerSlot => slot !== "triggerQueue" && slot !== "not-answer" && !slot.includes("."),
);

function combatResponsePending(state: GameState, earlierTriggers?: ReadonlySet<TriggerQueueEntry>): boolean {
  return state.chain.length > 0 || pendingTriggers(state).some(entry => !earlierTriggers?.has(entry)) ||
    answerSlots.some(slot => state[slot] !== undefined) || excessFacedownField(state) !== undefined;
}

export function resumeCombatResultIfSettled(state: GameState, rng?: Rng): boolean {
  const task = state.pendingCombatResume;
  if (!isCombatResultTask(task) || state.isGameOver || combatResponsePending(state)) return false;
  delete state.pendingCombatResume;
  determineCombatResult(state, task, rng);
  return true;
}

export function resumeCombatAfterReplacement(state: GameState, rng?: Rng): void {
  const task = state.pendingCombatResume;
  if (!task || state.pendingReplacementChoice || isCombatResultTask(task)) return;
  delete state.pendingCombatResume;
  finishCombatResolution(state, task, rng);
}

function determineCombatResult(state: GameState, task: CombatResultTask, rng?: Rng): void {
  const { battlefieldIndex: bfIndex, attackerExcess, defenderExcess, recalledDuringCleanup } = task;
  const bf = state.battlefields[bfIndex]!;
  const { attackerId, defenderId } = bf;
  if (attackerId === null || defenderId === null) return;
  const participants = task.participantInstanceIds.flatMap(id => findUnit(state, id) ?? []);
  // 468.3: Determine Combat Result — Units only (465/466 count Units; a
  // facedown card remaining at the location is not one).
  const attackersAfterRecall = bf.units.filter((u) => isUnitInstance(u) && u.controllerId === attackerId && !u.hidden);
  const defendersAfterRecall = bf.units.filter((u) => isUnitInstance(u) && u.controllerId === defenderId && !u.hidden);

  const onlyAttackers = attackersAfterRecall.length > 0 && defendersAfterRecall.length === 0;
  const onlyDefenders = defendersAfterRecall.length > 0 && attackersAfterRecall.length === 0;
  const attackerWon = !recalledDuringCleanup && onlyAttackers;
  const defenderWon = !recalledDuringCleanup && onlyDefenders;

  // 468.5 (1.5; old 466.5): Establish Control — "the player with Units remaining here
  // Establishes Control if they didn't already control this Battlefield".
  // Establishing Control results in a Conquer if they have not yet Scored
  // this Battlefield this turn (468.5.d → 471.1). applyConquer enforces 470
  // and the 471.1.b Final Point restriction; it never checks victory — // RULE-DELETED-IN-1.5: 待语义复核
  // that happens at Cleanup (323.1).
  if (onlyAttackers) {
    if (bf.controllerId !== attackerId) {
      applyConquer(state, attackerId, bfIndex, rng, attackerExcess);
    }
  } else if (onlyDefenders) {
    if (bf.controllerId !== defenderId) {
      applyConquer(state, defenderId, bfIndex, rng, defenderExcess);
    }
  } else {
    // No result: both have units (shouldn't happen after recall) or neither
    if (attackersAfterRecall.length === 0 && defendersAfterRecall.length === 0) {
      // 468.5.b: no Units remaining → the Battlefield becomes Uncontrolled
      bf.controllerId = null;
    }
    // 468.3.d.1: if both players have units remaining, a Showdown and Combat
    // are staged again at this battlefield. Unreachable with the current
    // recall logic (attackers recall whenever defenders remain) — guarded by
    // an assertion in tests (A7 in docs/phase1-correctness-audit.md).
  }

  // 468.5.c: "Remove all Hidden cards from this Battlefield that do not share
  // a controller with the Battlefield." They go to their owner's Trash
  // (323.7). This is a removal, not a Kill — no death record, no Deathknell // RULE-DELETED-IN-1.5: 待语义复核
  // (142.4 / 374.1 define death as a Unit being Killed; a facedown card is
  // not a Unit).
  removeHiddenCardsNotSharingControl(state, bf);

  // 468.7: Combat ends — clear designations
  delete bf.defenderObjectKeys;
  bf.contested = false;
  delete bf.contestedBy;
  bf.attackerId = null;
  bf.defenderId = null;
  // B4 — "this combat" grants (e.g. a defend trigger's [Shield]/[Tank]) end
  // with the Combat that granted them (468.7). Only one Combat is staged at a
  // time, so the expiry cannot reach another Battlefield's grant.
  expireModifiers(state, "untilEndOfCombat");

  // 468.7 / 441 / 383: "When a combat that I was in ends, empower me."
  // The single combat-finalization point. Rather than applying the effect
  // here, the trigger is ENQUEUED and finalized onto the Chain, so the
  // opponent gets the 377.3.b.2 response window before the Empower resolves
  // (338.1.a.2 / 340.1). Each still-on-Board participant gets exactly one
  // trigger per combat; a participant killed earlier in this resolution is in
  // Trash and is skipped (383.2.c.1 / 442.2). Damage assignment never calls
  // this, so there can never be one trigger per damage event.
  empowerCombatEndParticipants(state, participants);

  // R86 · 468.3 / 383: "When I win a combat, draw 1." Only the side that won
  // the result (tie or loss enqueues nothing). Appended AFTER the combat-end
  // enqueue so every existing trigger's queue position is unchanged; the extra
  // finalize pass is a no-op when no combat-won Unit is present.
  const winningUnits = attackerWon
    ? attackersAfterRecall
    : defenderWon
      ? defendersAfterRecall
      : [];
  // LEGEND-7 — the winning PLAYER (not a Unit) is passed so a Legend in that player's Legend Zone
  // whose own combatWon ability is declared (174.2.b) is queued too. Tie/loss: no winner.
  const winnerId = attackerWon ? attackerId : defenderWon ? defenderId : undefined;
  // 468.3 / 383.2.a: the won Battlefield (bfIndex) is passed so a Gear "here" is walked too.
  if (enqueueCombatWonTriggers(state, winningUnits, winnerId, bfIndex).length > 0) {
    autoFinalizeTriggers(state);
  }
}

// ─── Combat Helpers ─────────────────────────────────────────

/**
 * Effective Might of a unit (rules 143.2.c + 435.1.d): base Might + temporary
 * buffs + Might Bonus of attached gear, floored at 0 when referenced by
 * spells/abilities and when summing Might for the Combat Damage Step.
 * Delegates to effects.effectiveMight so that the modifier sum is computed in
 * exactly one place (the gear sum is included there — never recomputed here).
 */
function effectiveMight(state: GameState, u: CardInstance): number {
  return effectsEffectiveMight(state, u);
}

/**
 * Sum the (effective) Might of a set of units (rule 143.2.c, 467.2.a/b).
 *
 * Rule 423.1.b: a Stunned Unit "does not contribute its might to damage in the // RULE-DELETED-IN-1.5: 待语义复核
 * combat damage step". Stunned units are therefore skipped here — the damaged
 * side's Might is what it deals, so a Stunned unit contributes 0 whether it is
 * an attacker or a defender. This is the ONLY place Stun touches the Combat
 * Damage Step: the unit remains a legal damage recipient (424.1.c) and its
 * lethality threshold is still its full effectiveMight().
 */
function sumMight(state: GameState, units: CardInstance[], enemies: CardInstance[]): number {
  // G1-B: Galio Indefatigable "I don't deal combat damage" (467.2.a/b) — see primitives-g1-b.ts.
  return units.reduce((sum, unit) => {
    if (unit.stunned || dealsNoCombatDamage(unit)) return sum;
    const definition = getCardDefinition(unit.copiedRulesEntityId ?? unit.entityId);
    if (definition?.contributesCombatDamage && !definition.contributesCombatDamage(state, unit)) return sum;
    if (definition?.noCombatDamageUnlessFriendlyGearHere && !friendlyGearAtBattlefield(unit, state)) return sum;
    const might = effectiveMight(state, unit);
    if (enemies.some(enemy => getCardDefinition(enemy.copiedRulesEntityId ?? enemy.entityId)?.suppressesWeakerEnemyCombatDamageHere &&
        effectiveMight(state, enemy) > might)) return sum;
    return sum + might;
  }, 0);
}

/**
 * Assign `totalDamage` among `targetUnits` (one controller's damaged group).
 *
 * Thin wrapper around the SINGLE allocation primitive,
 * `tank.ts::allocateCombatDamage`, which implements:
 * - Tank first (815.1.b/815.1.c.2), Backline last (826), normal between
 *   (467.2.c.6);
 * - Tank+Backline exclusionary choice, one requirement only (467.2.c.8-c.9);
 * - immunity exemption — a Unit that cannot be dealt damage is never a
 *   mandatory target (467.2.c.10);
 * - lethal damage in full before moving on (467.2.c.3), no over-assignment
 *   unless no further legal targets remain (467.2.c.4).
 *
 * Ordering is deterministic (first → normal → last). Inside the last bucket an
 * explicit `options.backlineOrder` is the assigning player's 467.2.c.7 choice;
 * without one the pre-R56 instanceId order applies. Tank never changes the
 * total, lethal thresholds, excess, or simultaneous-kill rules — only the order
 * in which damage is assigned.
 *
 * `options.ignoreTank` is the 765/766 ignore branch: [Tank] is inactive for
 * THIS assignment (Dune Surfer, ven-004-166); Backline stays active.
 *
 * Exported for the Round 20/30/31 mechanism tests; production callers stay in
 * this module (resolveCombat).
 */
export function assignDamage(
  state: GameState,
  totalDamage: number,
  targetUnits: CardInstance[],
  options?: DamageAssignmentOptions,
): { assignments: { unit: CardInstance; amount: number }[]; excess: number } {
  return allocateCombatDamage(state, totalDamage, targetUnits, options);
}


/**
 * R63 — 826.3 / 826.4.b: does closing this Showdown require the assigning
 * player to CHOOSE the Backline order?
 *
 * 826.4.a assigns lethal to each earlier bucket before moving on; 826.4.b lets
 * the assigning player order the Backline targets "in any order". A choice only
 * exists when damage actually reaches a Backline bucket holding TWO OR MORE
 * candidates AND the order changes who takes what — otherwise asking would be a
 * no-op interruption (R62 review: the old gate "might > 0 && last bucket >= 2"
 * fired even when Tank/normal units soaked every point).
 *
 * The test is empirical and pure: run the real allocator twice (default order
 * and reversed order) and compare the Backline amounts. Nothing is mutated, and
 * the same allocator that will execute the choice decides whether it matters.
 */
export function backlineOrderChoiceNeeded(
  state: GameState,
  bfIndex: number,
  combatDamageOrders?: Readonly<Record<string, DamageOrderChoice>>,
): { attacker?: string[]; defender?: string[] } | null {
  const bf = state.battlefields[bfIndex];
  if (!bf || !bf.contested || bf.attackerId === null || bf.defenderId === null) return null;

  const attackerUnits = bf.units.filter((u) => isUnitInstance(u) && u.controllerId === bf.attackerId && !u.hidden);
  const defenderUnits = bf.units.filter((u) => isUnitInstance(u) && u.controllerId === bf.defenderId && !u.hidden);

  const request: { attacker?: string[]; defender?: string[] } = {};
  const attackerSide = sideNeedsBacklineOrder(
    state,
    sumMight(state, attackerUnits, defenderUnits),
    defenderUnits,
    ignoresTankWhileAssigning(state, bf.attackerId, bfIndex),
    bf.attackerId,
    combatDamageOrders,
  );
  if (attackerSide) request.attacker = attackerSide;
  const defenderSide = sideNeedsBacklineOrder(
    state,
    sumMight(state, defenderUnits, attackerUnits),
    attackerUnits,
    ignoresTankWhileAssigning(state, bf.defenderId, bfIndex),
    bf.defenderId,
    combatDamageOrders,
  );
  if (defenderSide) request.defender = defenderSide;

  return request.attacker || request.defender ? request : null;
}

/**
 * Lotus L4 — 467.2.c.5: the Units of this Combat that have BOTH a Prevent and a Double and are
 * damaged by a side with Might still need their controller's order before assignment. Answered
 * entries are skipped; Units that left the Battlefield drop out on their own (live state).
 * Empty for every non-Combat Showdown and for every Combat without a Prevent+Double.
 */
export function combatDamageOrderUnitsNeeding(
  state: GameState,
  bfIndex: number,
  answered: Readonly<Record<string, DamageOrderChoice>> = {},
): { instanceId: string; chooserId: PlayerId }[] {
  const bf = state.battlefields[bfIndex];
  if (!bf || !bf.contested || bf.attackerId === null || bf.defenderId === null) return [];
  const attackerUnits = bf.units.filter((u) => isUnitInstance(u) && u.controllerId === bf.attackerId && !u.hidden);
  const defenderUnits = bf.units.filter((u) => isUnitInstance(u) && u.controllerId === bf.defenderId && !u.hidden);
  if (attackerUnits.length === 0 || defenderUnits.length === 0) return [];
  const attackerMight = sumMight(state, attackerUnits, defenderUnits);
  const defenderMight = sumMight(state, defenderUnits, attackerUnits);

  const needing: { instanceId: string; chooserId: PlayerId }[] = [];
  for (const unit of bf.units) {
    if (!isFaceUpUnit(unit) || answered[unit.instanceId] !== undefined) continue;
    // The side that assigns against this Unit is the opposing side (467.2.c.1).
    const assignedMight = unit.controllerId === bf.attackerId ? defenderMight : attackerMight;
    if (assignedMight <= 0 || isExemptFromMandatoryAssignment(state, unit)) continue;
    if (mixedCombatPrevention(state, unit.instanceId) === undefined) continue;
    needing.push({ instanceId: unit.instanceId, chooserId: unit.controllerId });
  }
  return needing;
}

/** Backline candidates for one assigning side, when the order is material. */
function sideNeedsBacklineOrder(
  state: GameState,
  might: number,
  targets: CardInstance[],
  ignoreTank: boolean,
  assigningPlayerId: PlayerId,
  combatDamageOrders?: Readonly<Record<string, DamageOrderChoice>>,
): string[] | null {
  const candidates = targets.filter(unit =>
    damageAssignmentPriority(unit, { ignoreTank }) === "last" && !isExemptFromMandatoryAssignment(state, unit),
  );
  if (candidates.length < 2 || might <= 0) return null;

  const ids = candidates.map((u) => u.instanceId).sort();
  const amountsFor = (order?: string[]): number[] => {
    const result = allocateCombatDamage(state, might, targets, {
      ignoreTank,
      assigningPlayerId,
      ...(order ? { backlineOrder: order } : {}),
      ...(combatDamageOrders !== undefined ? { damageOrders: combatDamageOrders } : {}),
    });
    return ids.map((id) => result.assignments.find((a) => a.unit.instanceId === id)?.amount ?? 0);
  };

  const base = amountsFor();
  const reversed = amountsFor([...ids].reverse());
  // 826.4.b: only a real difference is a real choice. Equal distribution means
  // the fallback order already satisfies every legal order the player could pick.
  return base.some((amount, i) => amount !== reversed[i]) ? ids : null;
}

/**
 * Kill units at a battlefield whose damage is lethal (143.2.b / 142.4.a).
 * Dead units are moved to their owner's trash via killBoardCard.
 *
 * Lethality is judged for ALL units of both sides before any death resolves
 * (143.2.b: simultaneous). Killing one side's Elder-class static must not change
 * whether the other side's units die in the same batch. A replaced unit (Guardian
 * Angel, B2) has already been Recalled to Base and is no longer in bf.units, so it
 * is skipped here (468.3 counts only units still present here).
 */
function killUnitsSimultaneously(state: GameState, bf: BattlefieldState, playerIds: readonly PlayerId[]): void {
  // Snapshot doomed set before any mutation (simultaneous lethality judgement).
  // 142.4.b: lethal damage is a NON-ZERO amount >= Might. A 0-Might unit is
  // therefore killed by any 1+ damage (the rulebook spells this out).
  const doomed = bf.units.filter(unit => isFaceUpUnit(unit) && playerIds.includes(unit.controllerId) && isLethal(state, unit));
  killSimultaneousUnits(state, doomed, "combat-damage");
}

/**
 * 468.5.c (1.5; old 466.5.c) / 323.7: remove every Hidden (facedown) card
 * that does not share a controller with the Battlefield, to its owner's Trash.
 *
 * Shared with the Cleanup path (107.3.c-d) — hidden.ts owns the primitive so
 * the two removal windows agree on reveal/reset/no-death semantics.
 */
function removeHiddenCardsNotSharingControl(state: GameState, bf: BattlefieldState): void {
  removeHiddenNotSharing(state, bf);
}

/**
 * Recall a player's units from a battlefield to their base (rule 454).
 * Used when attackers need to retreat after combat.
 *
 * 355.9.a.3: a facedown card is not a Unit, so it is never Recalled by 466.1.a.2.
 * It stays at the Battlefield and is then handled by the 107.3.c-d / 468.5.c
 * removal below (it belongs to the Facedown Zone, not to the recalled army).
 */
function recallToBase(state: GameState, bf: BattlefieldState, instanceIds: readonly string[]): void {
  const remaining = [...bf.units];
  bf.units = [];

  for (const unit of remaining) {
    if (instanceIds.includes(unit.instanceId) && isFaceUpUnit(unit)) {
      unit.zone = "base";
      unit.battlefieldIndex = undefined;
      // 056: Base arrays are owner-keyed. A controlled-but-not-owned token
      // recalled after combat returns to its OWNER's array. (Synthetic combat
      // fixtures may omit ownerId; fall back to the controller.)
      const owner = state.players[unit.ownerId] ?? state.players[unit.controllerId];
      owner.base.push(unit);
      emitUnitMoved(state, unit, bf.index);
    } else {
      bf.units.push(unit); // keep defender's units and any facedown card
    }
  }
}
