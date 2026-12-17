/**
 * Scheduled triggered abilities, including Ending Step effects and next-Main Add.
 *
 * Serves "Lose control of that unit and recall it at end of turn." (Hostile
 * Takeover). Unlike `delayed-token.ts` (an instruction executed directly in the
 * Ending Step), this is a Delayed TRIGGERED Ability: the record is turned into a
 * Pending trigger entry at 317.1, finalized onto the Chain (391.1/391.2), and
 * resolved by the ordinary FEPR loop. It is NEVER executed directly.
 *
 * Rulings implemented:
 *  - D8  return goes to the PREVIOUS controller snapshotted at creation (not the
 *        owner). "Lose control" runs first, then "recall". If the taker no longer
 *        controls the unit the lose-control half is Negated; recall still runs.
 *  - D10 several delayed effects: the CONTROLLER orders them through the pending-
 *        trigger entry point (`finalizeTrigger` index). `createdSeq` is only the
 *        queue tie-break; when exactly one is pending for a controller there is
 *        no ordering decision, so it is finalized automatically (triggers.ts).
 *  - D11 the creating spell is gone by then (it is in Trash); the ability still
 *        resolves (393). The record carries everything it needs.
 *  - 359.3.e.16 a Delayed Ability whose duration already ended is not generated:
 *        scheduling during the Ending Phase creates nothing.
 *  - 359.3.f.3.a information is referenced when the delayed ability is CREATED
 *        (previous controller, target) — snapshotted into the record.
 *
 * Storage: `PlayerState.delayedEffects` (optional, omitted while empty).
 */
import { isFaceUpUnit, isUnitInstance } from "./unit-type.js";
import type { TargetSpec } from "./carddefs.js";
import type { TriggerAbilitySpecification } from "./triggers.js";
import { captureBoardTarget, resolveBoardTarget } from "./board-target.js";
import { currentBoardEntry } from "./board-entry.js";
import { legalMoveDestinationsFor } from "./move-destinations.js";
import type { CardInstance, ChainItem, GameState, PlayerId } from "./types.js";
import { queueDelayedEffect } from "./trigger-event-buffer.js";
import { findBoardCard, recallUnitToBase } from "./gear.js";
import { disempowerUnit, empowerUnit } from "./empower.js";
import { requestRuneChoice } from "./rune-choice.js";
import { buffUnit } from "./buffs.js";
import { drawCards, readyUnit } from "./effects.js";
import type { Rng } from "./rng.js";
import { addPowerEffect, addXpEffect, destroyUnitEffect, moveCardToZone, moveUnitByEffect, UnsupportedRule } from "./effects.js";
import { playGearToken } from "./actions.js";

export type DelayedEffectKind =
  | "draw" | "buff" | "readyAndBuff"
  | "gainXpOnCombatWin"
  | "addPowerAtNextMain"
  | "mayMoveEnemyToBattlefield"
  | "mayMoveToBase"
  | "returnBanishedToHand"
  | "returnControl"
  | "empowerAtEnd"
  | "disempowerAtEnd"
  | "readyRunesAtEnd"
  /** Imperial Decree — "When any unit takes damage this turn, kill it." (damage-kill-watch.ts). */
  | "killDamagedUnit"
  /** Deadly Flourish — "When it dies this turn, play a Gold gear token exhausted." (death-watch.ts). */
  | "goldTokenOnDeath";

type NextMainPower = { kind: "addPowerAtNextMain"; domain: string; amount: number };

type MoveToBattlefield = {
  kind: "mayMoveEnemyToBattlefield"; when: "nextControllerMain";
  battlefieldIndex: number; battlefieldEntityId: string;
};

type DelayedInstruction<Kind extends DelayedEffectKind> =
  | { kind: Exclude<Kind, NextMainPower["kind"] | MoveToBattlefield["kind"]> }
  | Extract<NextMainPower | MoveToBattlefield, { kind: Kind }>;

type CombatWinXp = {
  kind: "gainXpOnCombatWin"; when: "onCombatWin"; amount: number;
  targetInstanceId: string; targetBoardObjectKey: string;
};

type OtherDelayedEffect = DelayedInstruction<Exclude<DelayedEffectKind, "gainXpOnCombatWin">> & {
  when: "endOfTurn" | "nextControllerMain" | "onDamage" | "onDeath" | "onOwnerHold" | "onPlay" | "onConquer";
};

export type DelayedEffectRecord = (CombatWinXp | OtherDelayedEffect) & {
  sourceSpell: { entityId: string; instanceId: string };
  /** 182 — controller of the Delayed Ability when created. */
  controller: PlayerId;
  /**
   * Snapshotted target ("that unit"). Absent for a kind that names no object
   * ("readyRunesAtEnd": the Effect acts on the controller's runes, 416.1.b).
   */
  targetInstanceId?: string;
  /** D8 — the controller of the unit BEFORE it was taken. */
  previousControllerId?: PlayerId;
  /** R85 — Board-entry stamp of the snapshotted unit (board-entry.ts); Sanction records only. */
  targetBoardEntrySeq?: number;
  targetBoardObjectKey?: string;
  /** Deterministic creation order; tie-break only (D10). */
  createdSeq: number;
  ownerId?: PlayerId;
  banishmentVisit?: string;
  /** Turn of creation. Only current-turn effects expire at that turn's Ending Step. */
  scheduledTurn: number;
};

export type ScheduleDelayedEffectInput = DelayedInstruction<Exclude<DelayedEffectKind, "returnBanishedToHand" | "gainXpOnCombatWin" | "mayMoveToBase">> & {
  sourceSpell: { entityId: string; instanceId: string };
  controller: PlayerId;
  targetInstanceId?: string;
  previousControllerId?: PlayerId;
};

/**
 * Record the instruction until the specified phase. A current-turn Ending
 * Step ability expires when that step begins (359.3.e.16).
 */
export function scheduleDelayedEffect(
  state: GameState,
  input: ScheduleDelayedEffectInput,
): DelayedEffectRecord | undefined {
  const when = "when" in input ? input.when : input.kind === "addPowerAtNextMain" ? "nextControllerMain" : "endOfTurn";
  if (when === "endOfTurn" && state.phase === "ending") return undefined; // 359.3.e.16
  if (input.controller !== 0 && input.controller !== 1) {
    throw new Error(`scheduleDelayedEffect: controller ${String(input.controller)} is not a legal player (182)`);
  }
  if (when === "endOfTurn" && input.kind !== "readyRunesAtEnd" && input.targetInstanceId === undefined) {
    throw new Error(`scheduleDelayedEffect: ${input.kind} needs a targetInstanceId`);
  }
  // R85 — Sanction: snapshot the unit's Board entry so a later re-entry (same instanceId) is not targeted.
  const isSanction = input.kind === "empowerAtEnd" || input.kind === "disempowerAtEnd";
  let targetBoardEntrySeq: number | undefined;
  if (isSanction && input.targetInstanceId !== undefined) {
    const unit = findBoardCard(state, input.targetInstanceId);
    if (unit !== undefined) {
      // core-20261009: 359.3.f.3.a — scheduling only REFERENCES the unit's current Board entry; it is
      // not a new entry. Allocating a number here would invalidate an earlier record on the same unit.
      targetBoardEntrySeq = currentBoardEntry(state, unit);
    }
  }
  const target = input.kind === "returnControl" && input.targetInstanceId ? findBoardCard(state, input.targetInstanceId) : undefined;
  const record: DelayedEffectRecord = {
    when,
    ...input,
    sourceSpell: { ...input.sourceSpell },
    ...(target && { targetBoardObjectKey: target.boardObjectKey ??= `control-${state.chainItemIdCounter}` }),
    ...(targetBoardEntrySeq === undefined ? {} : { targetBoardEntrySeq }),
    // chainItemIdCounter is monotonic per game and deterministic (no RNG, no clock).
    createdSeq: state.chainItemIdCounter,
    scheduledTurn: state.turnCount,
  };
  const player = state.players[input.controller];
  (player.delayedEffects ??= []).push(record);
  return record;
}

/** Number of delayed effects currently scheduled for a controller (tests / diagnostics). */
export function delayedEffectCount(state: GameState, playerId: PlayerId): number {
  return state.players[playerId].delayedEffects?.length ?? 0;
}

/**
 * Queue records due at this phase. At Main, only the turn player's records
 * are eligible. At Ending, current-turn records use turn order (383.3.d.1).
 *
 * @returns the number of entries queued.
 */
export function enqueueDelayedEffects(state: GameState, when: "endOfTurn" | "nextControllerMain" = "endOfTurn"): number {
  const order = [state.turnPlayerId];
  if (when === "endOfTurn") order.push(state.turnPlayerId === 0 ? 1 : 0);
  let queued = 0;
  for (const pid of order) {
    const player = state.players[pid];
    const records = player.delayedEffects;
    if (records === undefined) continue;
    const remaining = records.filter(record => record.when !== when);
    if (remaining.length) player.delayedEffects = remaining;
    else delete player.delayedEffects;
    const due = records
      .filter(record => record.when === when && (when === "nextControllerMain" || record.scheduledTurn === state.turnCount))
      .sort((a, b) => a.createdSeq - b.createdSeq);
    for (const record of due) {
      queueDelayedEffect(state, record);
      queued++;
    }
  }
  return queued;
}

export function watchCombatWinsForXp(state: GameState, item: ChainItem, target: CardInstance, amount: number): void {
  (state.players[item.controllerId].delayedEffects ??= []).push({
    kind: "gainXpOnCombatWin", when: "onCombatWin", amount, controller: item.controllerId,
    sourceSpell: { entityId: item.entityId, instanceId: item.instanceId },
    targetInstanceId: target.instanceId, targetBoardObjectKey: target.boardObjectKey ??= item.chainItemId,
    createdSeq: state.chainItemIdCounter, scheduledTurn: state.turnCount,
  });
}

export function enqueueDelayedCombatWins(state: GameState, winners: readonly CardInstance[]): string[] {
  const queued: string[] = [];
  for (const player of state.players) {
    for (const record of player.delayedEffects ?? []) {
      if (record.when !== "onCombatWin" || record.scheduledTurn !== state.turnCount) continue;
      if (!winners.some(unit => unit.instanceId === record.targetInstanceId && unit.boardObjectKey === record.targetBoardObjectKey)) continue;
      queueDelayedEffect(state, record);
      queued.push(record.sourceSpell.instanceId);
    }
  }
  return queued;
}

export function expireCombatWinWatches(state: GameState): void {
  for (const player of state.players) {
    if (!player.delayedEffects?.some(record => record.when === "onCombatWin")) continue;
    const remaining = player.delayedEffects.filter(record => record.when !== "onCombatWin");
    if (remaining.length) player.delayedEffects = remaining;
    else delete player.delayedEffects;
  }
}

export function returnOnNextOwnerHold(state: GameState, item: ChainItem, card: CardInstance): void {
  const owner = state.players[card.ownerId];
  if (!owner.banishment.includes(card)) throw new Error("Hold return requires the selected banished card");
  card.banishmentVisit = item.chainItemId;
  (owner.nextHoldReturns ??= []).push({
    kind: "returnBanishedToHand", when: "onOwnerHold", controller: item.controllerId,
    ownerId: card.ownerId, targetInstanceId: card.instanceId, banishmentVisit: card.banishmentVisit,
    sourceSpell: { instanceId: item.instanceId, entityId: item.entityId },
    createdSeq: state.chainItemIdCounter, scheduledTurn: state.turnCount,
  });
}

export function enqueueOwnerHoldReturns(state: GameState, holder: PlayerId): void {
  const owner = state.players[holder];
  for (const delayedEffect of owner.nextHoldReturns ?? []) {
    (state.triggerQueue ??= []).push({ ...delayedEffect.sourceSpell, abilityIndex: -1,
      controllerId: delayedEffect.controller, eventKind: "delayedEffect", delayedEffect, pending: true });
  }
  delete owner.nextHoldReturns;
}

function enemyMoveTarget(record: MoveToBattlefield): TargetSpec {
  return {
    description: "an enemy unit that can move to this battlefield", countMin: 1, countMax: 1,
    isValid: (state, id, _chosen, controller) => {
      const unit = findBoardCard(state, id);
      return state.battlefields[record.battlefieldIndex]?.cardEntityId === record.battlefieldEntityId &&
        unit !== undefined && isFaceUpUnit(unit) && unit.controllerId !== controller &&
        legalMoveDestinationsFor(state, id).includes(record.battlefieldIndex);
    },
  };
}

export function delayedEffectSpec(record: DelayedEffectRecord): TriggerAbilitySpecification {
  const text = delayedEffectText(record);
  if (record.kind === "mayMoveEnemyToBattlefield") {
    return { optional: true, targets: [enemyMoveTarget(record)], text, onFinalize: captureBoardTarget };
  }
  return { optional: record.kind === "mayMoveToBase", targets: [], text };
}

export function delayedEffectText(record: DelayedEffectRecord): string {
  if (record.kind === "draw") return "Draw 1.";
  if (record.kind === "mayMoveToBase") return "You may move me to my base.";
  if (record.kind === "buff") return "Buff the played unit.";
  if (record.kind === "readyAndBuff") return "Ready and buff the played unit.";
  if (record.kind === "mayMoveEnemyToBattlefield") return "You may move an enemy unit to this battlefield.";
  if (record.kind === "gainXpOnCombatWin") return `When ${record.targetInstanceId} wins a combat this turn, gain ${record.amount} XP.`;
  if (record.kind === "addPowerAtNextMain") return `Add ${record.amount} ${record.domain} at the start of your next Main Phase.`;
  if (record.kind === "returnBanishedToHand") return "When they hold, return the banished card to its owner's hand.";
  if (record.kind === "killDamagedUnit") return `${record.sourceSpell.entityId.split("::")[0]} — Delayed (killDamagedUnit): kill ${record.targetInstanceId} (it took damage this turn, core-20261009 391.2)`;
  if (record.kind === "goldTokenOnDeath") return `Deadly Flourish — Delayed (goldTokenOnDeath): play a Gold gear token exhausted when ${record.targetInstanceId} dies this turn (core-20261009 391.2)`;
  if (record.kind === "empowerAtEnd") return `R85/Sanction — Delayed (empowerAtEnd): Empower ${record.targetInstanceId} at end of turn (359.3.f.3.a)`;
  if (record.kind === "disempowerAtEnd") return `R85/Sanction — Delayed (disempowerAtEnd): Disempower ${record.targetInstanceId} at end of turn (359.3.f.3.a)`;
  if (record.kind === "readyRunesAtEnd") return `core-20261009 — Delayed (readyRunesAtEnd): ready up to 2 runes at end of turn (317.1, 416.1.b)`;
  if (record.kind === "returnControl") return `M4/D8 — Delayed (${record.kind}): lose control of ${record.targetInstanceId} and recall it at end of turn (359.3.f.3.a, 393)`;
  // CLOSEOUT-FIX-1/CRIT-3: never label an unknown kind as returnControl.
  throw new UnsupportedRule("317.1", `delayedEffectText: unknown delayed-effect kind "${String(record.kind)}"`);
}

/**
 * Resolve one delayed-effect Chain Item.
 *  - target no longer on the Board (or not a Unit): Ignored.
 *  - "lose control": only if the creator still controls it; control returns to the
 *    snapshotted previous controller (D8). Otherwise that half is Negated.
 *  - "recall": always performed when the unit is at a Battlefield (458.1, not a Move).
 *  - Sanction (R85): "empower at end of turn" / "disempower at end of turn" act on
 *    the Board Unit snapshotted at creation; a unit that left is Ignored (359.3.e.5)
 *    and the instanceId never re-targets another object.
 */
export function resolveDelayedEffect(
  state: GameState,
  item: ChainItem,
  log: (message: string) => void,
  rng?: Rng,
): void {
  const record = item.delayedEffect;
  if (record === undefined) throw new Error(`resolveDelayedEffect: ${item.chainItemId} carries no delayedEffect`);
  if (record.kind === "draw") {
    drawCards(state, item.controllerId, 1, rng);
    return;
  }
  if (record.kind === "mayMoveToBase") {
    const unit = findBoardCard(state, record.targetInstanceId!);
    if (unit?.zone === "battlefield" && isFaceUpUnit(unit) && unit.boardObjectKey === record.targetBoardObjectKey) {
      moveUnitByEffect(state, unit.instanceId, "base", "effectMove", item.controllerId);
    }
    return;
  }
  if (record.kind === "buff" || record.kind === "readyAndBuff") {
    const unit = findBoardCard(state, record.targetInstanceId!);
    if (unit && isFaceUpUnit(unit) && unit.boardObjectKey === record.targetBoardObjectKey) {
      if (record.kind === "readyAndBuff") readyUnit(state, unit.instanceId, record.controller);
      buffUnit(state, unit.instanceId, { playerId: record.controller, instanceId: record.sourceSpell.instanceId });
    }
    return;
  }
  if (record.kind === "mayMoveEnemyToBattlefield") {
    const unit = resolveBoardTarget(state, item);
    if (unit && enemyMoveTarget(record).isValid(state, unit.instanceId, [], item.controllerId)) {
      moveUnitByEffect(state, unit.instanceId, record.battlefieldIndex, "effectMove", item.controllerId);
    }
    return;
  }
  if (record.kind === "gainXpOnCombatWin") {
    addXpEffect(state, record.controller, record.amount);
    return;
  }
  if (record.kind === "addPowerAtNextMain") {
    addPowerEffect(state, record.controller, record.domain, record.amount);
    return;
  }
  if (record.kind === "returnBanishedToHand" && record.ownerId !== undefined) {
    const card = state.players[record.ownerId].banishment.find(candidate =>
      candidate.instanceId === record.targetInstanceId && candidate.banishmentVisit === record.banishmentVisit);
    if (card) moveCardToZone(state, card, "hand");
    return;
  }
  if (record.kind === "readyRunesAtEnd") {
    if (!item.runeChoiceAnswered && requestRuneChoice(state, item, record.controller, 2)) return;
    log(`Delayed readyRunesAtEnd: finished for player ${record.controller} (416.1.b)`);
    return;
  }
  if (record.kind === "goldTokenOnDeath") {
    // Deadly Flourish (unl-073-219; 391.2 triggered Delayed Ability). The watched Unit has already
    // died, so there is no Board object to check: the trigger is unconditional for its caster.
    // "play a Gold gear token exhausted" — 187.5 (the default for createGearToken is exhausted),
    // created at the caster's Base (440.2).
    const token = playGearToken(state, {
      tokenEntityId: "Gold::Gear",
      controllerId: record.controller,
      location: "base",
    });
    log(
      `Deadly Flourish: ${record.targetInstanceId} died this turn — player ${record.controller} ` +
        `played Gold gear token ${token.instanceId} at Base exhausted (187.5, 440.2)`,
    );
    return;
  }
  if (record.targetInstanceId === undefined) {
    throw new Error(`resolveDelayedEffect: ${record.kind} carries no targetInstanceId`);
  }
  if (record.kind === "killDamagedUnit") {
    // Imperial Decree (core-20261009: 391.2 triggered Delayed Ability; 428 kill). The damage has
    // already landed when this resolves; the kill is unconditional and goes through the one
    // death exit (destroyUnitEffect -> killBoardCard, 370 replacement window applies).
    const unit = findBoardCard(state, record.targetInstanceId);
    if (unit === undefined || !isUnitInstance(unit) ||
        (record.targetBoardObjectKey !== undefined && record.targetBoardObjectKey !== unit.boardObjectKey) ||
        (record.targetBoardEntrySeq !== undefined && record.targetBoardEntrySeq !== unit.boardEntrySeq)) {
      log(`${record.sourceSpell.entityId}: ${record.targetInstanceId} is no longer the damaged Unit on the Board (359.3.e.5)`);
      return;
    }
    const outcome = destroyUnitEffect(state, record.targetInstanceId);
    log(`${record.sourceSpell.entityId}: ${record.targetInstanceId} takes damage this turn — kill it (${outcome}) (391.2, 428)`);
    return;
  }
  const unit = findBoardCard(state, record.targetInstanceId);
  if (unit === undefined || !isUnitInstance(unit)) {
    log(`Delayed ${record.kind}: ${record.targetInstanceId} is no longer on the Board — Ignored (359.3.e.5)`);
    return;
  }
  if (record.kind === "empowerAtEnd" || record.kind === "disempowerAtEnd") {
    // R85 — same instanceId after a leave-and-re-enter is a different Board object (359.3.f.3.a).
    if (record.targetBoardEntrySeq === undefined || unit.boardEntrySeq !== record.targetBoardEntrySeq) {
      log(`Delayed ${record.kind}: ${record.targetInstanceId} left and re-entered the Board — Ignored (359.3.e.5)`);
      return;
    }
  }
  if (record.kind === "empowerAtEnd") {
    const gained = empowerUnit(state, unit.instanceId); // 442 — 442.1.c: no-op if already Empowered
    log(`Delayed empowerAtEnd: ${unit.instanceId} ${gained ? "Empowered" : "already Empowered — no additional effect (442.1.c)"}`);
    return;
  }
  if (record.kind === "disempowerAtEnd") {
    const removed = disempowerUnit(state, unit.instanceId); // 443.1.a / 442.1.a.1
    log(`Delayed disempowerAtEnd: ${unit.instanceId} ${removed ? "Disempowered" : "not Empowered — no effect (442.1.a.1)"}`);
    return;
  }
  // CRIT-3: the remaining branch is exactly "returnControl". An unknown kind used to fall through
  // here and be EXECUTED as a control-return + recall (wrong action, no error). Fail explicitly instead.
  if (record.kind !== "returnControl") {
    throw new UnsupportedRule("317.1", `resolveDelayedEffect: unknown delayed-effect kind "${String(record.kind)}" has no resolver`);
  }
  if (record.targetBoardObjectKey !== undefined && unit.boardObjectKey !== record.targetBoardObjectKey) {
    log(`Delayed returnControl: ${unit.instanceId} left and re-entered the Board`);
    return;
  }
  const previous = record.previousControllerId;
  if (previous === undefined) throw new Error("resolveDelayedEffect: returnControl needs previousControllerId (D8)");
  if (unit.controllerId === record.controller) {
    unit.controllerId = previous; // D8: previous controller, not owner
    log(`Delayed returnControl: p${record.controller} loses control of ${unit.instanceId}; p${previous} controls it again (D8, 188)`);
  } else {
    log(`Delayed returnControl: p${record.controller} no longer controls ${unit.instanceId} — lose control Negated, recall still performed (D8)`);
  }
  if (unit.zone === "battlefield") {
    recallUnitToBase(state, unit); // 458.1 — send to base; not a Move
    log(`Delayed returnControl: ${unit.instanceId} recalled to base (458.1)`);
  }
}
