/**
 * Triggered Ability engine (Core Rules 2026-07-16, rules 382-388 / 398-406).
 *
 * SCOPE OF THIS SLICE — a minimal but RULE-CORRECT vertical slice:
 *
 *  - Trigger DETECTION runs as a post-action pass ("check the game state for
 *    triggered abilities" — one of rule 319.3's Cleanup moments). An event
 *    hook firing mid-process would violate 383.2.c ("the Condition of a
 *    Trigger is evaluated AFTER a potentially inciting event has been
 *    PROCESSED") and rule 334 ("HOT FEPR": Handle Outstanding Tasks FIRST,
 *    then Finalize / Execute / Pass / Resolve).
 *  - Each fulfilled ability is appended to the Chain as a FINALIZED ChainItem
 *    with itemType "triggeredAbility". From that point it behaves like an
 *    activated ability (383.3) and is resolved by the SAME FEPR machinery
 *    (340.1) as any spell — there is no second resolver.
 *  - Only abilities needing NO choice are auto-finalized. An ability with a
 *    "you may" (403.1) or a target choice (403.2) stays PENDING until its
 *    controller submits a `finalizeTrigger` action: the engine may not invent
 *    a player's choice.
 *
 * RULE BASIS (quoted at each check below):
 *  - 383.2.c.1  a trigger fires if its source is in the active zone when the
 *               condition is fulfilled.
 *  - 383.2.c.2  a trigger canNOT evaluate if its source leaves the zone at the
 *               same time the condition is satisfied.
 *  - 383.3.d    simultaneous triggers of ONE player → that player orders them.
 *  - 383.3.d.1  simultaneous triggers of SEVERAL players → starting with the
 *               Turn Player and proceeding in Turn Order, each player orders
 *               their own.
 *  - 383.3.e.1  "once each turn" / "N times each turn" performance limits.
 *  - 340.2.a / 346.1  when a chain opened by a TRIGGERED ability closes during
 *               a Showdown, Focus does NOT pass.
 *  - 403.4/403.4.a  not enough legal choices → removed from the Chain; this is
 *               explicitly NOT an ability being countered.
 *
 * EXPLICIT GAPS (fail loud — see UnsupportedTriggerCondition):
 *  - Event shapes outside the TriggerEvent union throw; never silently ignored.
 *  - Off-board sources require a declared active zone (385/385.2).
 *  - "You may" choices and trigger targets are surfaced as Pending entries, so
 *    a caller that never finalizes them leaves them Pending — visible, never
 *    silently dropped.
 *  - Trigger target specs are enumerated from the Board by default. A spec
 *    may also declare `sourceZones: ["trash"]` (the controller's own trash,
 *    108.2), but ONLY in the single-target (1/1) shape; multi-group or
 *    variable-count trash targeting THROWS (UnsupportedRule) instead of
 *    silently offering zero candidates. Unsupported zones (anything other
 *    than board/trash) also THROW.
 *    See `assertTriggerTargetSpecsSupported`.
 *
 * Determinism: no RNG is consumed here. Simultaneous-trigger ordering is fully
 * derived from state (Turn Player first, then Turn Order, then board position,
 * then printed ability index) — never chosen by an AI or a frontend.
 */
import { isFaceUpGear, hasEffectiveType, hasLessMight, isFaceUpUnit, isUnitInstance } from "./unit-type.js";
import type { Rng } from "./rng.js";
import { isImmuneToChooser } from "./targeting-immunity.js";
import { recordGearActivation } from "./turn-ledger.js";
import { recordEnemyChoice } from "./enemy-choice-tally.js";
import { grantedAbilitiesOfToken } from "./tokens.js";
import type {
  GameState,
  BattlefieldState,
  PlayerId,
  ChainItem,
  CardInstance,
  PendingEffectCount,
  TriggerQueueEntry,
  TriggerSourceZone,
  TokenGrantedAbility,
  ShowOffRecord,
  TargetLocationSnapshot,
  ExtraTriggerSourceSnapshot,
  AttachmentEvent,
  DeathRecord,
} from "./types.js";
import { diedEventOf, registerDeathBatchSnapshotter, withDeathBatch } from "./death-batch.js";
import { UnsupportedRule } from "./effects.js";
import { grantedVisionSources, keywordCharacteristic } from "./effects.js";
import { legalMoveDestinationsFor } from "./move-destinations.js";
import { payDiscardCostFromHand } from "./discard.js";
import { effectiveMight } from "./effects.js";
import { drainAuraReductions } from "./negative-modifier.js";
import { killSimultaneousPermanents } from "./effects.js";
import { moveCardToZone, readyUnit } from "./effects.js";
import { currentInstructionSource } from "./effect-choices.js";
import { findUnit } from "./effects.js";
import type { DeathCause } from "./effects.js";
import { MIGHTY_THRESHOLD } from "./mighty.js";
import { BECAME_EXHAUSTED_WHEN, markExhausted } from "./became-exhausted.js";
import { BECAME_READY_WHEN, BECAME_STUNNED_WHEN } from "./became-ready-stunned.js";
import { trashSourceInstance } from "./trash-source.js";
import { drainScoredEvents } from "./scoring.js";
import { executionBindingFor } from "./compiled-execution.js";
import {
  chainItemRulesEntityId,
  getCardDefinition,
  invokeTriggeredResolve,
  isTokenTriggerEntity,
  relationTriggerFilter,
  triggeredAbilitiesOf,
  referencesBoardSelf,
  type DeathLocation,
  type ResolveContext,
  type TriggerRelationFilter,
  type TokenTriggeredAbility,
  type TriggerTargetSpec,
  type TriggeredAbilityDefinition,
} from "./carddefs.js";
import { hasBuff, spendBuff } from "./buffs.js";
import { disempowerSource, disempowerUnit } from "./empower.js";
import { empowerStackCount } from "./empower-stacks.js";
import { channelRunes } from "./resources.js";
import { commitRunePayment, getAvailableEnergy, payEnergy, payPower } from "./resources.js";
import { canPayAdditionalXp, payAdditionalXp } from "./additional-cost.js";
import { finishDeferredShowdownChain, nextInTurnOrder, resolveNewestFinalized } from "./timing.js";
import { rulesTextBindings, rulesTextSources } from "./copyable-keywords.js";
import { attachedGearOf, bearerOf, boardUnitsOrGears, findBoardCard, sharesHoldAndConquer } from "./gear.js";
import { groupSimultaneousTriggers, pushTriggerEvent, hasWhenConsumer, observesOwnBoardExit, queueDelayedEffect } from "./trigger-event-buffer.js";
import { snapshotTurnEventResponses } from "./turn-event-listener.js";
import { legendZoneCardsOf } from "./legend-zone.js";
import { canPayDeflect, deflectTaxForTargets, payDeflect } from "./deflect.js";
import { isHiddenFromOpponent } from "./hidden.js";
import { triggerTargetCandidates } from "./trigger-target-candidates.js";
import { parsePlayerTarget } from "./target-selection.js";
import { readyRunes } from "./resources.js";
import { dependentKeywordStateOf } from "./keyword-state.js";
import { delayedEffectSpec, enqueueDelayedCombatWins, resolveDelayedEffect, type DelayedEffectRecord } from "./delayed-effect.js";
import { cloneShowOffRecord } from "./show-off.js";
// First Death per Turn (185.1): a leaf module with no imports, so it is safe
// from this position in the graph (tokens.ts would close a cycle).
import { isTokenEntityId } from "./token-identity.js";
import { baseCardsControlledBy } from "./base-control.js";
import {
  DEPLOY_TRIGGER_KEYWORD,
  opponentHoldsHere,
} from "./deploy.js";
import {
  DISARM_TRIGGER_KEYWORD,
  disarmValue,
  disarmTargetsAt,
} from "./disarm.js";

// ─── Up-to-N count choice (R47 · 388.1.b / 388.2) ────────────

/**
 * "Ready up to N runes": with no exhausted rune there is nothing to choose, so
 * it resolves as 0 without pausing (359.3.e). Otherwise park the effect in
 * `state.pendingEffectCount`; `chooseEffectCount` resumes it.
 */
export function beginUpToRunes(
  state: GameState,
  playerId: PlayerId,
  max: number,
  sourceEntityId: string,
): void {
  if (state.pendingEffectCount !== undefined) {
    throw new Error("beginUpToRunes: an effect count choice is already pending");
  }
  if (!state.players[playerId].runeBoard.some((r) => r.exhausted)) return;
  state.pendingEffectCount = { playerId, effectId: "ready-runes", max, sourceEntityId };
}

/**
 * R64 — "spend any number of buffs. For each buff spent, channel 1 rune
 * exhausted." (Albus Ferros, ogn-230-298).
 *
 * Reuses the R47 up-to-N pause (388.1.b / 388.2) but with its own effectId:
 * the legal answers are 0..(number of friendly board Units that actually carry
 * a buff). With nothing to spend the effect resolves as 0 and never pauses
 * (359.3.e). The scope is FRIENDLY board Units: a buff lives on the Unit it
 * was given to, and only their controller may spend it (702.2.b / 702.2.b.2).
 */
export function beginUpToBuffSpend(
  state: GameState,
  playerId: PlayerId,
  sourceEntityId: string,
): void {
  if (state.pendingEffectCount !== undefined) {
    throw new Error("beginUpToBuffSpend: an effect count choice is already pending");
  }
  const max = buffedFriendlyUnits(state, playerId).length;
  if (max === 0) return;
  state.pendingEffectCount = { playerId, effectId: "spend-buffs-channel", max, sourceEntityId };
}

/** Friendly board Units that currently carry a buff (702.2.b.2). */
export function buffedFriendlyUnits(state: GameState, playerId: PlayerId): CardInstance[] {
  const out: CardInstance[] = [];

  // token sits in its OWNER's Base while another player controls it
  // (tokens.ts::insertToken / changeTokenControl; Possession ogn-203-298 is the
  // real consumer). Scanning only "my own Base" would therefore (a) count a
  // unit I do NOT control — and then spend its buff, violating 702.2.b.2 — and
  // (b) miss a unit I DO control that lives in another player's Base. Both the
  // owner filter and the controller filter are needed; the controller check is
  // the rule-relevant one.
  for (const owner of state.players) {
    for (const card of owner.base) {
      if (
        card.controllerId === playerId &&
        isUnitInstance(card) &&
        hasBuff(card)
      ) {
        out.push(card);
      }
    }
  }
  for (const bf of state.battlefields) {
    for (const card of bf.units) {
      if (card.controllerId === playerId && isUnitInstance(card) && hasBuff(card)) out.push(card);
    }
  }
  return out;
}

function spendBuffsAndChannel(state: GameState, playerId: PlayerId, unitIds: string[]): number {
  let spent = 0;
  for (const instanceId of unitIds) {
    if (spendBuff(state, instanceId)) spent++;
  }
  if (spent > 0) channelRunes(state, playerId, spent, { arriveExhausted: true });
  return spent;
}

export function remainingBuffUnitIds(state: GameState, pending: PendingEffectCount): string[] {
  const chosen = new Set(pending.buffSelection?.unitIds);
  return buffedFriendlyUnits(state, pending.playerId).map(unit => unit.instanceId).filter(id => !chosen.has(id));
}

export function buffUnitChoiceError(state: GameState, player: PlayerId, instanceId: string): string | undefined {
  const pending = state.pendingEffectCount;
  if (!pending?.buffSelection) return "No buff unit choice is pending";
  if (pending.playerId !== player) return `Player ${pending.playerId} must choose the buff`;
  if (!remainingBuffUnitIds(state, pending).includes(instanceId)) return "Choose a different friendly unit with a buff";
  return undefined;
}

export function chooseBuffUnit(state: GameState, instanceId: string): void {
  const pending = state.pendingEffectCount!;
  const selection = pending.buffSelection!;
  selection.unitIds.push(instanceId);
  if (selection.unitIds.length === selection.count) {
    spendBuffsAndChannel(state, pending.playerId, selection.unitIds);
    delete state.pendingEffectCount;
  }
}
// ─── Guards! (sfd-154-221) — "You may pay [Order] to ready it." ───────────

/** effectId of the Guards! optional [Order] pay: `chooseEffectCount` 0 = decline, 1 = pay. */
export const GUARDS_PAY_READY_EFFECT_ID = "guards-pay-order-ready";

/**
 * Guards! — the Sand Soldier token was just played to the controller's Base (it enters exhausted,
 * 184.1 default). The optional [Order] payment is a resolution-time choice answered through the
 * R47 up-to-1 pause (388.2). It is offered only when the controller can pay [Order] now
 * (422.3 / 355.4.a: an unpayable optional cost is not offered, so no pause opens).
 */
export function beginGuardsPayReady(
  state: GameState,
  playerId: PlayerId,
  tokenInstanceId: string,
  sourceEntityId: string,
): void {
  if (state.pendingEffectCount !== undefined) {
    throw new Error("beginGuardsPayReady: an effect count choice is already pending");
  }
  if (!payPower(structuredClone(state.players[playerId]), "Order", 1)) return;
  state.pendingEffectCount = {
    playerId,
    effectId: GUARDS_PAY_READY_EFFECT_ID,
    readySource: currentInstructionSource(state),
    max: 1,
    sourceEntityId,
    targetInstanceId: tokenInstanceId,
  };
}

/** Resume of the Guards! pay: 0 leaves the token exhausted; 1 pays [Order] and readies it (416.1). */
function resumeGuardsPayReady(state: GameState, pending: PendingEffectCount, count: number): number {
  if (count === 0) return 0;
  // 359.3.e.5: the token must still be the controller's Unit on the Board; otherwise nothing is paid.
  const token = pending.targetInstanceId === undefined ? undefined : findBoardCard(state, pending.targetInstanceId);
  if (token === undefined || !isUnitInstance(token) || token.controllerId !== pending.playerId) return 0;
  const player = state.players[pending.playerId];
  const scratch = structuredClone(player);
  if (!payPower(scratch, "Order", 1)) {
    throw new Error("Guards!: the [Order] payment failed after it was offered (422.3)");
  }
  commitRunePayment(player, scratch);
  const cause = pending.readySource ?? { controllerId: pending.playerId, itemType: "spell" as const };
  return readyUnit(state, token.instanceId, pending.playerId, cause) ? 1 : 0;
}

/** The legal answers to the pending choice: 0..max inclusive (388.2). */
export function validEffectCount(state: GameState, player: PlayerId, count: number): string | undefined {
  const pending = state.pendingEffectCount;
  if (pending === undefined) return "No effect count choice is pending";
  if (pending.playerId !== player) return `Player ${pending.playerId} must answer the pending effect count`;
  if (pending.buffSelection) return "The count is already chosen. Choose a buff unit";
  if (!Number.isInteger(count) || count < 0 || count > pending.max) {
    return `Count must be an integer in 0..${pending.max}, got ${String(count)}`;
  }
  return undefined;
}

/** Clear the pause and resume the effect named by `effectId` with `count`. */
export function resumeEffectCount(state: GameState, count: number, rng?: Rng): number {
  const pending = state.pendingEffectCount;
  if (pending === undefined) throw new Error("resumeEffectCount: nothing is pending");
  const error = validEffectCount(state, pending.playerId, count);
  if (error) throw new Error(error);
  if (pending.effectId === "spend-buffs-channel") {
    const eligible = remainingBuffUnitIds(state, pending);
    if (count > 0 && count < eligible.length) {
      pending.buffSelection = { count, unitIds: [] };
      return 0;
    }
    delete state.pendingEffectCount;
    return spendBuffsAndChannel(state, pending.playerId, count === 0 ? [] : eligible);
  }
  delete state.pendingEffectCount;
  if (pending.reflexive) {
    const { chainItemId, abilityIndex, referents } = pending.reflexive;
    const item = state.chain.find(candidate => candidate.chainItemId === chainItemId);
    if (!item) throw new Error(`Missing resolving parent ${chainItemId}`);
    if (count === 1) createReflexiveTrigger({ item }, abilityIndex, referents);
    resolveNewestFinalized(state, rng);
    return count;
  }
  switch (pending.effectId) {
    case "ready-runes":
      return readyRunes(state.players[pending.playerId], count);
    case GUARDS_PAY_READY_EFFECT_ID:
      return resumeGuardsPayReady(state, pending, count);
    default:
      throw new UnsupportedRule("388.2", `pendingEffectCount effect "${pending.effectId}"`);
  }
}

// ─── Errors ──────────────────────────────────────────────────

/**
 * Thrown when an ability declares a trigger condition this slice cannot
 * evaluate. NEVER silently skipped: an un-evaluatable condition means the
 * engine cannot know whether the ability should have triggered.
 */
export class UnsupportedTriggerCondition extends Error {
  constructor(entityId: string, abilityIndex: number, detail: string) {
    super(
      `UnsupportedTriggerCondition [${entityId} ability #${abilityIndex}]: ${detail}`,
    );
    this.name = "UnsupportedTriggerCondition";
  }
}

// ─── Trigger events ──────────────────────────────────────────

/**
 * A processed game event that trigger conditions are matched against
 * (383.2.c: conditions are evaluated once the event has been processed).
 *
 * Only events in this union may be matched. Adding a trigger timing means
 * adding a variant here AND a producer; an ability whose condition names no
 * known event throws instead of silently never firing.
 */
/**
 * LEGEND-16 — the zone a played card came FROM (`cardPlayed.originZone`). `facedown` = the Facedown Zone
 * (811.1.b); the others are the owner's / player's zones named by the producing play path.
 */
export type PlayOriginZone = "hand" | "championZone" | "mainDeck" | "trash" | "banishment" | "facedown" | "chain";

export type TriggerEvent = TriggerEventPayload & { batchOrdinal?: number; trashEntryLimit?: number };

type TriggerEventPayload =
  | AttachmentEvent
  | { kind: "mightReduced"; sourceInstanceId: string; playerId: PlayerId; actorPlayerId: PlayerId;
      reducingInstanceId?: string; amount: number; zone: "base" | "battlefield"; battlefieldIndex?: number }
  | { kind: "cardsDrawn"; playerId: PlayerId; instanceIds: string[]; handSizeBefore: number; zone: "none";
      /** DRAW-ORDINAL (414.1): this player's draw count before/after this group; present only when a deck reads `cardsDrawnThisTurn`. */
      turnDrawCountBefore?: number; turnDrawCountAfter?: number }
  | { kind: "cardsRecycled"; playerId: PlayerId; instanceIds: string[]; zone: "none" }
  | { kind: "soloCombat"; playerId: PlayerId; sourceInstanceId: string; battlefieldIndex: number;
      designation: "attacker" | "defender"; zone: "battlefield" }
  | {
      /** A permanent WAS played and its Play Effect moment arrived (383.4.a.2). */
      kind: "played";
      paymentReceipt?: import("./types.js").PlayPaymentReceipt;
      /** The instance that was played (may already have left the board). */
      sourceInstanceId: string;
      /** The permanent's location after being played (383.4.a.2). */
      zone: TriggerSourceZone;
      /** Battlefield index when zone is "battlefield". */
      battlefieldIndex?: number;
      /** Its controller. */
      playerId: PlayerId;
      /**
       * Mech 3551 — the "if you paid the additional cost" fact (383.2.a.1).
       * Present ONLY when the optional additional cost of THIS play was paid,
       * so a consumer distinguishes "not paid" from "card has no such cost"
       * without a per-card field, and an event from a card without the cost
       * serializes exactly as before. Absent ⇒ not paid.
       */
      additionalCostPaid?: boolean;
      /**
       * (811.1.b / 811.1.c.3, actions.ts::applyPlayFromHidden). Written ONLY
       * when true; an ordinary hand play serializes exactly as before.
       */
      fromFacedown?: true;
      /**
       * finalized (832.1.c.1). Present ONLY when at least one object was shown,
       * so every pre-existing event serializes byte-identically. A "When you
       * play me, if you showed off" Play Effect reads this snapshot.
       */
      showOff?: ShowOffRecord[];
    }
  | {
      /**
       * Round 20 Stream C — a board permanent DIED: it moved from the Board
       * (Base or a Battlefield) to Trash via the single death exit
       * (`killBoardCard`). This is the [Deathknell] event ("When I die").
       *
       * It is deliberately NOT produced for:
       *  - a return to hand / banish / any other zone change (those are not
       *    deaths; `moveCardToZone` writes no record),
       *  - a death REPLACED by the 442 window (e.g. Guardian Angel), which
       *    never reaches the Trash,
       *  - a card that was already in Trash (nothing dies there).
       *
       * The event carries a death SNAPSHOT (controller / owner / location).
       * The source is in Trash when the Condition is evaluated, so a "died"
       * ability must be matched against this snapshot — never by asking the
       * (now removed) board object. This is the one intentional exception to
       * 383.2.c.2: a "when I die" Condition is fulfilled BY the source leaving
       * the Board.
       */
      kind: "died";
      copiedRulesEntityId?: string;
      appendedAbilities?: DeathRecord["appendedAbilities"];
      sourceInstanceId: string;
      entityId: string;
      /** The source's controller AT DEATH — the player it triggers for. */
      playerId: PlayerId;
      /** Owner at death (snapshot). */
      ownerId: PlayerId;
      /** Not a board Location: the source is already in Trash. */
      zone: "none";
      /** Where it died (snapshot). */
      zoneAtDeath: "base" | "battlefield";
      /** Battlefield index at death, iff zoneAtDeath is "battlefield". */
      battlefieldIndex?: number;
      /**
       * this death's BATCH began (`DeathRecord.extraSources`, see
       * `death-batch.ts`), carried over by `drainScoreTriggerEvents`. Absent
       * when no such source existed, so every other `died` event is unchanged.
       * Never serialized into state.
       */
      extraSources?: readonly ExtraTriggerSourceSnapshot[];
      /**
       * R87 — 740.2.a: the source was alone when it left the Board (no other
       * friendly Unit at the same location). Absent unless true, so every
       * card that does not read it is unaffected.
       */
      diedAlone?: true;
      /** G1-A — 443.1: the source was Empowered at death (snapshot). Present only when true. */
      wasEmpowered?: true;
      wasInCombat?: true;
      /** buff-at-death-snapshot — 427.1.b: the source carried a Buff when it died. Present only when true. */
      wasBuffed?: true;
      /** R87 — 708: the source was Mighty (Might ≥ 5) when it died. */
      wasMighty?: true;
    }
  | {
      /**
       * A unit completed a Move: a Standard Move (144, Base→Battlefield,
       * Battlefield→Base 144.4.b, Battlefield→Battlefield via Ganking) or an
       * effect Move (355.4). Rule 458.1: a Recall is NOT a Move and never
       * produces this event.
       */
      kind: "moved";
      cardType?: "Gear";
      sourceInstanceId: string;
      /** Destination Location kind. */
      zone: "battlefield" | "base";
      /** Destination Battlefield; present iff zone is "battlefield". */
      battlefieldIndex?: number;
      playerId: PlayerId;
      /** Where the unit moved from. */
      from: { zone: "base" | "battlefield"; battlefieldIndex?: number };
      /** True for an effect Move (355.4), false for a Standard Move (144). */
      effectMove: boolean;
      /**
       * 383.2.a — the moving unit's Nth-time ordinal this turn (see
       * `MoveRecord.moveOrdinal`). Present only for an Nth-time-tracked unit.
       */
      moveOrdinal?: number;
      /**
       * The origin Battlefield's controller AT THE MOVE (383.3.a), snapshotted
       * by `recordMove` before the trailing Cleanup can clear it (323.5). A
       * Battlefield-sourced "When a unit moves from here" ability (Back Alley
       * Bar, ogn-277-298) belongs to that controller; without the snapshot the
       * per-controller Battlefield walk would find `controllerId === null` and
       * silently skip the ability. Present only when the origin was a
       * controlled Battlefield.
       */
      fromBattlefieldControllerId?: PlayerId;
      /**
       * 383.3.a — the player who PERFORMED the Move (施动者). Distinct from `playerId`,
       * which is the moved Unit's controller (被移动对象). Read only by the
       * "When you move an enemy unit" shape; absent ⇒ that shape fails closed.
       */
      actorPlayerId?: PlayerId;
    }
  | {
      /**
       * 383.4.e / 464.2.c.3 — a Unit gained the Attacker designation for the
       * first time in this Combat. Produced by `combat.ts::triggerShowdown`
       * through `recordAttackerDesignations`; one event per Unit.
       */
      kind: "attacked";
      sourceInstanceId: string;
      battlefieldIndex: number;
      /** The controller that applied Contested (the Attacker). */
      playerId: PlayerId;
      zone: "battlefield";
    }
  | {
      /** The Beginning Phase arrived (315.2.a) — an "at" point in time. */
      kind: "beginningPhase";
      playerId: PlayerId;
      zone: "none";
    }
  | {
      kind: "mainPhase";
      playerId: PlayerId;
      zone: "none";
    }
  | {
      /**
       * A Battlefield was HELD: its controller Scored it during their
       * Beginning Phase's Scoring Step (471.2 / 473.2.b). Produced only past
       * rule 470's once-per-Battlefield check, so it is one Score = one event
       * (473.2.c).
       *
       * Note what this event does NOT carry: an instance id. A Hold Effect is
       * defined by a Unit being PRESENT at the Battlefield when the point is
       * gained (383.4.d.2), not by that Unit's identity — the same permanent
       * may have arrived after the Battlefield was established, and a unit
       * that left before the Hold was processed is not "present" any more.
       */
      kind: "held";
      delayedResponses?: DelayedEffectRecord[];
      zone: "battlefield";
      /** The Battlefield that Scored (473.2.b). */
      battlefieldIndex: number;
      /** The player that performed the Hold (383.4.d.2.b). */
      playerId: PlayerId;
    }
  | {
      /**
       * First Defender designations at this Battlefield (383.4.f.2 / 466.2.c.3).
       * Only Combat opening also designates the defending player.
       */
      kind: "defend";
      defenderObjectKeys?: Record<string, string>;
      unitsOnly?: true;
      zone: "battlefield";
      /** The Battlefield where the Combat takes place. */
      battlefieldIndex: number;
      /** The defending player (the printed "you"). */
      playerId: PlayerId;
    }
  | {
      /**
       * A Battlefield was CONQUERED: a player Established Control of it
       * (471.1) during combat (466.5.d), a non-combat Showdown close-out // RULE-DELETED-IN-1.5: 待语义复核
       * (348.2.a) or the Cleanup's sole-occupancy task. Produced only past
       * rule 470's once-per-Battlefield check, so it is one Score = one event
       * (473.2.c). The ScoredEvent is buffered even when 471.1.b replaces the // RULE-DELETED-IN-1.5: 待语义复核
       * point with a draw — a Conquer Effect triggers on the Score ACTION, not
       * on the point landing (383.4.c.2.c).
       *
       * Field-for-field the mirror of the `held` event above (473.2.a is the
       * Conquer half of the same "abilities trigger at the Battlefield that
       * Scored" rule). It likewise carries NO instance id: a Conquer Effect is
       * defined by a Unit being PRESENT at the Battlefield (383.4.c.2.a) and
       * controlled by the player that Conquered it (383.4.c.2.b), not by that
       * Unit's identity.
       */
      kind: "conquered";
      delayedResponses?: DelayedEffectRecord[];
      zone: "battlefield";
      /** The Battlefield that Scored (473.2.a). */
      battlefieldIndex: number;
      /** The player that Conquered (383.4.c.2.b). */
      playerId: PlayerId;
      /**
       * 467.2.c.4 excess damage the Conquering player assigned in the combat
       * that produced this Conquer. Carried straight from the ScoredEvent
       * (scoring.ts), including zero. A non-combat Conquer carries no
       * key. This is a value snapshot of what was ASSIGNED, not a re-derivation
       * — the excess condition (`excessDamageAssignedAtLeast`) reads it here.
       */
      excessAssigned?: number;
      /**
       * R85 · Yone (rad-181-167) — the Battlefield had NO controller
       * (`controllerId === null`) at the moment this Conquer happened. Carried
       * straight from the ScoredEvent (scoring.ts), present only when true;
       * a Conquer of an already-controlled Battlefield carries no key. This is
       * a pre-Conquer SNAPSHOT, never re-derived from the post-Conquer
       * controller — the `battlefieldWasUncontrolled` predicate reads it here.
       */
      wasUncontrolled?: true;
    }
  | {
      /**
       * DIANA-R2 P1 — "When a showdown begins here" (Diana - Lunari, unl-079-219).
       *
       * 345 / 466.1 / 466.2.b: the Showdown, Combat, or both began here.
       * Older records with no beginnings carry the original Showdown condition.
       */
      kind: "showdownBegan";
      beginnings?: readonly ("showdown" | "combat")[];
      battlefieldIndex: number;
      /** The player who applied Contested status (345 / 466.2.c.1). */
      playerId: PlayerId;
      /** Point-in-time event; see `discarding.zone`. */
      zone: "none";
    }
  | {
      /**
       * Round 44 · Stream A — "When you discard one or more cards" (423.1.b).
       *
       * ONE event per COMPLETED discard INSTRUCTION, never one per card: the
       * printed condition is "discard one or more", so a single "Discard 2"
       * triggers once (aggregation is what the producer in discard.ts
       * guarantees). `count` is the number of cards ACTUALLY discarded after
       * 422.4's clamp; a zero-card discard emits no event at all. // RULE-DELETED-IN-1.5: 待语义复核
       */
      kind: "discarding";
      /** The player who discarded (the condition's "you"). */
      playerId: PlayerId;
      /** Cards actually discarded by this one instruction (>= 1). */
      count: number;
      /**
       * Point-in-time event: no board Location. Present because the existing
       * `TriggerEvent["zone"]` indexed access (actions.ts) requires every union
       * member to expose this key; "none" is the same convention as
       * `beginningPhase`.
       */
      zone: "none";
    }
  | {
      /**
       * Discarded Trigger — "When I am discarded" (423.1 / 429.2).
       *
       * ONE event per card that ACTUALLY reached its owner's Trash from a hand
       * discard, pushed only after the Trash write (never for a replaced or
       * still-pending discard). Source-SELF shape: the subject is already in
       * Trash, so it is evaluated from the live instance (383.2.c.2), exactly
       * like `banished`. Not produced for Main Deck → Trash moves (those are
       * `zoneTransition`, not discards).
       */
      kind: "discarded";
      /** The discarded card (the event's subject and the ability source). */
      sourceInstanceId: string;
      /** Its CardEntity.entityId. */
      entityId: string;
      /** Printed card type. */
      cardType: "Unit" | "Spell" | "Gear";
      /** Controller AT THE DISCARD (383.3.a snapshot, taken before the 124.1 reset). */
      playerId: PlayerId;
      /** Owner (the Trash that received it, 429.2). */
      ownerId: PlayerId;
      /** Origin zone: a discard always comes from the hand (422 / 423.1). */
      fromZone: "hand";
      /** Destination: always the owner's Trash. */
      toZone: "trash";
      /** Point-in-time event; see `discarding.zone`. */
      zone: "none";
      /** "effect" = a Discard instruction; "cost" = a discard additional cost. */
      cause: "effect" | "cost";
      /**
       * The Chain Item source card that caused the discard, when one is known.
       * Absent for a discard with no resolving source (e.g. a cost paid before
       * its Chain Item exists) — a consumer must not assume a source is present.
       */
      causeSourceInstanceId?: string;
    }
  | {
      /**
       * Round 44 · Stream A — "When a unit you control becomes [Mighty]"
       * (5+ effective Might by default, or the ability's declared threshold).
       *
       * Produced only on an UPWARD crossing (4→5, 4→7): a Unit that is
       * already Mighty gaining +1 again does NOT produce it, and a decrease
       * never produces it — crossing again later produces a fresh event.
       *
       * `sourceInstanceId` is the Unit that crossed (NOT the ability's source,
       * which is the card that printed the trigger, e.g. Fiora Worthy).
       */
      kind: "becomesMighty";
      mightThreshold?: number;
      /** The Unit whose effective Might crossed the threshold. */
      sourceInstanceId: string;
      /** That Unit's definition id. */
      entityId: string;
      /** Its controller at the moment of the crossing (383.3.a). */
      playerId: PlayerId;
      /** Battlefield index when the Unit is at a Battlefield. */
      battlefieldIndex?: number;
      /** Point-in-time trigger event; see `discarding.zone`. */
      zone: "none";
    }
  | {
      /**
       * Round 44 · Stream A — "At the end of your turn". CONTRACT ONLY in this
       * slice: no producer exists yet (WP-B owns the Ending Phase hook); the
       * matching branch below is frozen so WP-B needs no trigger-engine change.
       */
      kind: "endOfTurn";
      /** The player whose turn ended (the condition's "your"). */
      playerId: PlayerId;
      /** Point-in-time trigger event; see `discarding.zone`. */
      zone: "none";
    }
  | {
      /**
       * R48 — a Unit finished being played (383.4.a "when you play me /
       * another <type>"). Emitted once per played Unit, after it is placed,
       * with the printed card facts a consumer needs to filter on.
       */
      kind: "unitPlayed";
      paymentReceipt?: import("./types.js").PlayPaymentReceipt;
      delayedResponses?: DelayedEffectRecord[];
      playerId: PlayerId;
      /** The Unit that was played. */
      instanceId: string;
      /** Its printed entity id (filters like "another Dragon"). */
      entityId: string;
      /**
       * Printed types/tags known to the engine for this instance
       * (`CardInstance.tags`; empty for printed cards — the engine does not
       * denormalize printed tags, so consumers fall back to entity-id sets).
       */
      unitTypes: string[];
      zone: "base" | "battlefield";
      /**
       * Star Spring / 383.2.a — the Battlefield the Unit was played to. Present
       * ONLY when `zone === "battlefield"`; absent for a Base play, so the
       * legacy serialization of every Base play (and every consumer that does
       * not read it) is unchanged. Read by Battlefield-sourced `unitPlayed`
       * abilities ("… plays a unit here").
       */
      battlefieldIndex?: number;
      /**
       * Mech 3551 — same paid fact as the `played` event (383.2.a.1). Present
       * ONLY when the optional additional cost was paid; absent otherwise, so
       * the legacy serialization of a cost-less play is unchanged.
       */
      additionalCostPaid?: boolean;
    }
  | {
      /**
       * P1 generic play event — a card of ANY type (Unit / Spell / Gear) was
       * played and its play completed (383.4.a). Emitted once per completed
       * play by `actions.ts::applyPlayCard`, after the type-specific events
       * (`played`, `unitPlayed`). Source-other readable: any Board or Chain
       * source may name it.
       *
       * There is NO controller filter here (deliberately, as for `unitDied`):
       * "you play a card" / "an opponent plays a card" / "a Spell" are the
       * ability's own `condition` (383.2.a.1), read from `playerId`.
       */
      kind: "cardPlayed";
      /** Collector-assigned completed-play occurrence, unique within the global turn. */
      completedPlaySequence?: number;
      /** 383.2.a / 420.4: stamped by the collector for this exact first-play occurrence. */
      firstCardOfTurn?: boolean;
      /** The instance that was played (already placed / on the Chain). */
      sourceInstanceId: string;
      /**
       * LEGEND-16 — the zone the card was played FROM (the origin, not where it went). Written on every
       * completed play by the producer that knows it: `hand` (playCard), `trash`, `banishment`, `mainDeck`,
       * `facedown`. Kennen (ven-155-166) reads "a card from anywhere other than your hand" off it. Absent
       * only on a producer that does not know its origin, and a consumer must then NOT treat it as a
       * non-hand play (fail closed).
       */
      originZone?: PlayOriginZone;
      /**
       * LEGEND-16 — the Battlefield index when the played card is on a Battlefield after the play (a Unit or
       * a Gear). Written only when known, so a play that stays off the Board serializes exactly as before.
       */
      battlefieldIndex?: number;
      /**
       * LEGEND-16 — the Energy this Spell's play actually SPENT: the base Energy after cost reductions, plus
       * the Energy of a paid Repeat. This is the real payment, not the printed cost (206.1 governs the printed
       * `energyCost` above). Written only for Spells whose payment is known; a Unit or Gear play does not carry
       * it. Jhin (unl-181-219) reads "if you spent [4 Energy] or more" off it.
       */
      energyPaid?: number;
      /** Its printed entity id. */
      entityId: string;
      /** The player who played it (its controller at the play, 383.3.a). */
      playerId: PlayerId;
      cardType: "Unit" | "Spell" | "Gear";
      /**
       * Printed Energy cost (206 / 206.1: effects read the printed or copied
       * cost, never what was actually paid). Falls back to the instance's
       * Energy for a Unit with no registered definition.
       */
      energyCost: number;
      /** Printed Power cost amount (206 / 206.1, same basis as `energyCost`). */
      powerCost: number;
      /**
       * (`playFromHidden`, 811.1.b / 811.1.c.3). Present only when true, so
       * pre-existing events serialize unchanged. Evelynn (rad-090-167) reads
       * it: "When you play a card from face down, ready me and give me +1 [M]
       * this turn."
       */
      fromFacedown?: true;
    }
  | {
      /**
       * P1 generic play event — a SPELL was played. Emitted alongside
       * `cardPlayed` (same facts, `cardType` always "Spell") and only for
       * Spells, so "when you play a spell" needs no type filter in its
       * condition beyond the kind itself.
       */
      kind: "spellPlayed";
      sourceInstanceId: string;
      entityId: string;
      playerId: PlayerId;
      cardType: "Spell";
      energyCost: number;
      powerCost: number;
      /**
       * JHIN-2 — the Energy this Spell's play actually SPENT (the Chain item's `paidCost.energy` after reductions,
       * plus a paid Repeat's Energy). Real payment, never the printed `energyCost` (206.1). Written only when the
       * Spell's resolution knows it; Jhin - Virtuoso (unl-181-219) reads "if you spent [4 Energy] or more" off it.
       */
      energyPaid?: number;
    }
  | {
      /**
       * B4 · E10 — a Board permanent DIED and this event is evaluated by
       * OTHER board sources ("When another unit dies", 383.2.c / 383.4).
       *
       * This is the sibling of the `died` event above and exists precisely
       * because `died` cannot serve both roles:
       *
       *  - `died` is a SOURCE-SELF event. Its detection path
       *    (`queueDiedTriggers`) evaluates ONLY the card that died, from its
       *    death SNAPSHOT, because 383.2.c.2 forbids a source that left the
       *    Board from being evaluated from the Board walk. It therefore
       *    physically cannot reach a survivor that wants to react.
       *  - `unitDied` is a SOURCE-OTHER event. The ability's source is a
       *    DIFFERENT, still-on-the-Board permanent, so it is evaluated by the
       *    ordinary board walk and the event merely states what died.
       *
       * Both are produced from the SAME `DeathRecord` in one drain, so one
       * death yields exactly one `died` and one `unitDied` — never two of
       * either (383.1.b).
       *
       * Rule basis for "another": 355.9.b's exclusion of the source is
       * expressed for targeting as `excludeSource`; for a death condition the
       * equivalent is the identity test below — an ability whose own source
       * is the subject belongs to the `died` shape, not this one.
       */
      kind: "unitDied";
      killerController?: PlayerId;
      killingSpellController?: PlayerId;
      /** The permanent that DIED (the event's subject). */
      sourceInstanceId: string;
      /** Its CardEntity.entityId. */
      entityId: string;
      /**
       * Controller AT DEATH (383.3.a snapshot) — the player the death happened
       * "to". Consumers matching "a unit YOU control" read this, never the
       * live (already reset / Trash) object.
       */
      playerId: PlayerId;
      /** Owner at death (snapshot; may differ from the controller). */
      ownerId: PlayerId;
      /** Where it died (snapshot). */
      zoneAtDeath: "base" | "battlefield";
      /** Battlefield index at death, iff zoneAtDeath is "battlefield". */
      battlefieldIndex?: number;
      /** Not a board Location: the subject is already in Trash. */
      zone: "none";
      /**
       * What killed it. "replaced" is NEVER produced: a death substituted by
       * the 369/370 window never reaches the Trash and writes no record, so
       * it can never satisfy a "died" condition (`killBoardCard` returns
       * "replaced" before the snapshot is written). `undefined` only for a
       * record written before the cause field existed.
       */
      deathCause?: DeathCause;
      /** True when an instruction/cost killed it rather than damage. */
      killedByEffect: boolean;
      /**
       * Read from the pre-death snapshot so "a stunned enemy unit" can be
       * checked after the 124.1 reset. Present only when true.
       */
      wasStunned?: true;
      /**
       * same `DeathRecord` as `wasStunned`. Absent unless true.
       */
      diedAlone?: true;
      wasMighty?: true;
      /**
       * buff-at-death-snapshot — 427.1.b: the Unit carried a Buff at the moment
       * of death. Read from the pre-death snapshot so "a buffed friendly unit
       * dies" can be checked after the 124.1 reset (which drops the modifier).
       * Present only when true.
       */
      wasBuffed?: true;
    }
  | {
      /**
       * Gear Died (148.1.a.4 / 435.4) — a GEAR card was killed from the Board
       * to Trash by `gear.ts::killGear`. Source-OTHER, like `unitDied`: the
       * ability's source is a different, still-on-Board permanent ("When a
       * friendly gear at a battlefield dies", Battlefield Armorer). Includes token Gear before it ceases (186.1).
       *
       * Snapshot fields are read before the detach / Trash reset in killGear.
       */
      kind: "gearDied";
      /** The Gear that DIED (the event's subject). */
      sourceInstanceId: string;
      /** Its CardEntity.entityId. */
      entityId: string;
      /** Controller AT DEATH (383.3.a snapshot). "your gear" reads this. */
      playerId: PlayerId;
      /** Owner at death (snapshot). */
      ownerId: PlayerId;
      /**
       * Where the Gear was when it died (snapshot). An attached Gear's location
       * is its bearer's (435.4), so this reflects the bearer's zone.
       */
      deathLocation: "base" | "battlefield";
      /** Battlefield index at death, iff deathLocation is "battlefield". */
      battlefieldIndex?: number;
      /** Not a board Location: the subject is already in Trash. */
      zone: "none";
      /** The reason string passed to `killGear` (e.g. "killed", "death-replacement"). */
      cause: string;
    }
  | {
      /**
       * R84 — a card WAS banished: it entered Banishment through the single
       * zone-move primitive (`effects.ts::moveCardToZone`), which records one
       * `BanishRecord` per card (428.1/428.2) before the 124.1 reset.
       *
       * Source-self shape, exactly like `died`: "When this is banished" is
       * fulfilled BY the source leaving its zone (383.2.c.2's exclusion is a
       * trigger-evaluation guard, not a prohibition on the card's own
       * departure event), so the ability is evaluated from this snapshot and
       * never re-read from the live object (which the reset rewrote).
       *
       * 383.1.b: one banish = one trigger opportunity. A card already in
       * Banishment never produces a second event — the move primitive rejects
       * `source.zone === "banishment"`.
       */
      kind: "banished";
      copiedRulesEntityId?: string;
      /** The card that was banished (the event's subject). */
      sourceInstanceId: string;
      /** Its CardEntity.entityId. */
      entityId: string;
      /**
       * Controller AT THE BANISH — the player the trigger fires for (383.3.a).
       * May differ from `ownerId` when control had changed (188).
       */
      playerId: PlayerId;
      /** Owner — the player whose Banishment received it (108.6.a/b). */
      ownerId: PlayerId;
      /** The zone it was banished FROM (428.1). */
      fromZone: "base" | "battlefield" | "hand" | "trash" | "mainDeck";
      /** Not a board Location: the subject is already in Banishment. */
      zone: "none";
      /** Audit-only engine cause tag (never matched against). */
      source?: string;
    }
  | {
      /**
       * R85 — a card completed a zone transition through the single zone-move
       * primitive (`effects.ts::moveCardToZone`): from a board zone, hand or
       * trash to Hand or Banishment. Emitted exactly ONCE per completed move,
       * after the card is placed, with the PRE-reset snapshot (124.1 rewrites
       * the live object: controller, zone, damage, Attached).
       *
       * Other sources observe the event normally. An explicitly self-scoped
       * board departure observes the departing object as it was on the Board.
       *
       * Additional-zone cases (Battlefield → Battlefield, Deck, attach/detach)
       * are NOT produced here: a Standard Move is `moved`, and Attach/Detach
       * changes no zone (435/436).
       */
      kind: "zoneTransition";
      departureSource?: CardInstance;
      gainedTypes?: CardInstance["gainedTypes"];
      /** The card that moved (the event's subject). */
      sourceInstanceId: string;
      /** Its CardEntity.entityId. */
      entityId: string;
      /** Printed card type, so a consumer can filter without a lookup. */
      cardType: "Unit" | "Spell" | "Gear";
      /** Controller AT THE MOVE (383.3.a snapshot, pre-reset). */
      playerId: PlayerId;
      /** Owner (108.6 / 056.2 routing). */
      ownerId: PlayerId;
      /** Origin zone (428.1 / 124): the zone the card was in before the move. */
      fromZone: "base" | "battlefield" | "hand" | "trash" | "mainDeck" | "championZone" | "banishment";
      /** Battlefield index at the origin, iff fromZone is "battlefield". */
      fromBattlefieldIndex?: number;
      /** Destination zone. */
      toZone: "hand" | "banishment" | "trash";
      /** Not a board Location: the subject is already off the board. */
      zone: "none";
      /** Audit-only engine cause tag (the move's banishSource / reason). */
      source?: string;
    }
  | {
      /**
       * Bandle Scouts' Academy (rad-157-167) — "When you hide a card here" (811.1.b). Produced by
       * `pushCardHiddenEvent` from `actions.ts::applyHideCard` AFTER the hide has completed. The
       * subject is the hidden card (not a Board source of its own); the Battlefield at
       * `battlefieldIndex` is the source, walked by `collectBattlefieldCardHiddenTriggers`.
       */
      kind: "cardHidden";
      /** The card that was hidden (the event's subject). */
      sourceInstanceId: string;
      entityId: string;
      cardType: "Unit" | "Spell" | "Gear";
      /** The hiding player (= controller of the Battlefield, 811.1.b). */
      playerId: PlayerId;
      ownerId: PlayerId;
      battlefieldIndex: number;
      zone: "none";
    }
  | {
      /**
       * Irelia - Fervent (sfd-057-221) — "When you choose me" (355.7: a card Chooses a Game Object, which
       * makes it Targeted). Produced by `emitChosenEvents` when a spell or ability is put on the Chain
       * with a Board Unit as a target (355.5 / 355.8). `playerId` is the player who controls the
       * spell/ability that made the choice. A Pick (355.7, not Targeted) produces no event.
       */
      kind: "chosen";
      /** The chosen Unit (the event's subject). */
      sourceInstanceId: string;
      entityId: string;
      cardType: "Unit";
      /** The player who made the choice (the controller of the choosing spell/ability). */
      playerId: PlayerId;
      chosenControllerId: PlayerId;
      ownerId: PlayerId;
      choosingItemType?: ChainItem["itemType"];
      battlefieldIndex?: number;
      zone: "none";
    }
  | {
      /**
       * Exhaust (415.1). Produced by
       * `became-exhausted.ts::markExhausted` exactly once per ready→exhausted
       * transition of a Board permanent. The board walk matches the event
       * subject against each observer's declaration (default: self).
       */
      kind: "becameExhausted";
      /** The permanent that became exhausted (the event's subject). */
      sourceInstanceId: string;
      /** Its CardEntity.entityId. */
      entityId: string;
      /** Printed card type, so a consumer can filter without a lookup. */
      cardType: CardInstance["cardType"];
      /** Controller at the moment of the transition (383.3.a). */
      playerId: PlayerId;
      /** Owner (108.6). */
      ownerId: PlayerId;
      /** Battlefield index when the permanent is at a Battlefield. */
      battlefieldIndex?: number;
      /** Not a board Location: the subject is an event, not a zone move. */
      zone: "none";
    }
  | {
      kind: "exhaustOccurrence";
      playerId: PlayerId;
      objects: readonly { instanceId: string; controllerId: PlayerId; isUnit: boolean }[];
      zone: "none";
    }
  | {
      /**
       * R87 — "When I become ready" (415.3). Produced by
       * `became-ready-stunned.ts::markReady` from the ONE Ready exit
       * (`effects.ts::readyUnit`), exactly once per exhausted→ready transition
       * (383.1.b). Source-SELF: evaluated by the ordinary Board walk.
       */
      kind: "becameReady";
      actorPlayerId?: PlayerId;
      /** The permanent that became ready (the event's subject). */
      sourceInstanceId: string;
      /** Its CardEntity.entityId. */
      entityId: string;
      /** Printed card type, so a consumer can filter without a lookup. */
      cardType: "Unit" | "Gear";
      /** Controller at the moment of the transition (383.3.a). */
      playerId: PlayerId;
      /** Owner (108.6). */
      ownerId: PlayerId;
      /** Battlefield index when the permanent is at a Battlefield. */
      battlefieldIndex?: number;
      /** Not a board Location: the subject is an event, not a zone move. */
      zone: "none";
    }
  | {
      /**
       * R87 — "When I become stunned" (424.1). Produced by
       * `became-ready-stunned.ts::markStunned` from the ONE Stun exit
       * (`stun.ts::stunUnit`), exactly once per ready→stunned transition
       * (423.1.a.1: re-stunning is a no-op, so it emits nothing).
       * Source-SELF: evaluated by the ordinary Board walk.
       */
      kind: "becameStunned";
      /** The Unit that became stunned (the event's subject). */
      sourceInstanceId: string;
      /** Its CardEntity.entityId. */
      entityId: string;
      /** Printed card type (424.1: only a Unit can be Stunned). */
      cardType: "Unit";
      /** Controller at the moment of the transition (383.3.a). */
      playerId: PlayerId;
      /** Owner (108.6). */
      ownerId: PlayerId;
      /** Battlefield index when the Unit is at a Battlefield. */
      battlefieldIndex?: number;
      /** Not a board Location: the subject is an event, not a zone move. */
      zone: "none";
      /**
       * S1 — stunner identity (383.3.a snapshot), OPTIONAL and additive. Written
       * only when the Stun call site supplies its applier (stun.ts::stunUnit `by`).
       * Absent = applier unknown; a `stunInflicted` ability then fails closed.
       */
      stunnedByPlayerId?: PlayerId;
      /** S1 — instanceId of the effect source that stunned the Unit (optional). */
      stunnedByInstanceId?: string;
    }
  | {
      /**
       * S1 — "When I am empowered" (442 / 443.1.a) and, through `byPlayerId`,
       * "When you empower a unit". Produced by `seam-events-s1.ts::markEmpowered`
       * from the ONE Empowered exit (`empower.ts`), once per transition
       * (442.1.b / 442.1.c: re-empowering emits nothing).
       */
      kind: "empowered";
      /** The Board object that became Empowered (the event's subject). */
      sourceInstanceId: string;
      entityId: string;
      /** Printed card type. */
      cardType: "Unit" | "Gear";
      /** Controller of the subject at the transition (383.3.a). */
      playerId: PlayerId;
      ownerId: PlayerId;
      battlefieldIndex?: number;
      zone: "none";
      /** The player who performed the Empower (optional — absent when unknown). */
      byPlayerId?: PlayerId;
      /** The effect source that performed the Empower (optional). */
      byInstanceId?: string;
    }
  | {
      /**
       * S1 — "When you buff a friendly unit" (427.1.b). Produced by
       * `seam-events-s1.ts::markBuffed` from the ONE Buff exit (`buffs.ts::buffUnit`)
       * only when a buff was actually gained (a Unit that already had a buff emits
       * nothing). Distinct from the `[Buff]` resource: this is an EVENT.
       */
      kind: "buffed";
      /** The Unit that gained the buff (the event's subject). */
      sourceInstanceId: string;
      entityId: string;
      cardType: "Unit";
      /** Controller of the buffed Unit at the transition (383.3.a). */
      playerId: PlayerId;
      ownerId: PlayerId;
      battlefieldIndex?: number;
      zone: "none";
      /** The player who performed the Buff (optional — absent when unknown). */
      byPlayerId?: PlayerId;
      /** The effect source that performed the Buff (optional). */
      byInstanceId?: string;
    }
  | { kind: "buffSpent"; sourceInstanceId: string; playerId: PlayerId; zone: "none" }
  | {
      /**
       * LEGEND-19 — an activated ability was PAID and put on the Chain (or resolved at once for an Add).
       * Produced by `actions.ts::applyActivateAbility` after every cost component has been paid (377.3 /
       * 203.1), so a cancelled or unpaid activation never produces it. Read by "When you play ... activated
       * ability with Energy cost N or more" (Nasus Curator of the Sands). Written ONLY when a Board or
       * Legend-zone source declares an `activationPaid` trigger (`hasWhenConsumer`), so no other game sees it.
       */
      kind: "activationPaid";
      gearActivationOrdinal?: number;
      /** The activating source (the permanent or Legend whose ability was activated). */
      sourceInstanceId: string;
      entityId: string;
      /** The player who activated and paid it (the source's controller, 383.3.a). */
      playerId: PlayerId;
      /** Card type of the source (the activated ability's printed owner). */
      sourceCardType: CardInstance["cardType"];
      /** Index of the activated ability on its source. */
      abilityIndex: number;
      /** PRINTED Energy cost of the ability (206.1: the printed value, before reductions). */
      energyCost: number;
      /** Energy actually spent on the ability's cost (base after reductions, plus X Energy). */
      energyPaid: number;
    }
  | {
      /**
       * LEGEND-19 — a Rune moved from the Rune Board to the bottom of its Rune Deck (417.1.b, Recycle). Produced
       * by `triggers.ts::pushRuneRecycledEvents` from the one board-to-deck diff at the end of
       * `actions.ts::applyAction` (every recycle path — cost payment, Sigil of the Storm, Coalesced Energy — moves
       * the rune through the same `runeBoard` → `runeDeck` change). Written ONLY when a source declares a
       * `runeRecycled` trigger. "You" = the rune's controller (`playerId`), 383.3.a.
       */
      kind: "runeRecycled";
      /** The recycled Rune's instance id (the event's subject). */
      sourceInstanceId: string;
      entityId: string;
      /** The Rune's controller at the recycle (its Rune Board's owner). */
      playerId: PlayerId;
      /** The Rune's Domains as they were on the Rune Board. */
      domains: readonly string[];
      /** Whether the Rune was Exhausted when it was recycled. */
      exhausted: boolean;
    };

export type TriggerEventKind = TriggerEvent["kind"];

// ─── Round 44 · Stream A — frozen `when` vocabulary ──────────
//
// `TriggeredAbilityDefinition.when` (carddefs.ts) is owned by another stream
// and does not yet list these three shapes. Declaring the runtime values here
// — via ONE documented cast, the same pattern as COMBAT_END_TRIGGER_WHEN below
// — lets real card definitions name them without editing a file this stream
// does not own. `conditionFulfilled` widens its local switch to this union so
// the new branches are type-checked NOW, and when carddefs.ts widens its union
// these constants become plain members with no behavioural change.
export const DISCARDING_TRIGGER_WHEN =
  "discarding" as TriggeredAbilityDefinition["when"];
export const BECOMES_MIGHTY_TRIGGER_WHEN =
  "becomesMighty" as TriggeredAbilityDefinition["when"];
/** Discarded Trigger — "When I am discarded" (423.1); see TriggerEvent "discarded". */
export const DISCARDED_TRIGGER_WHEN =
  "discarded" as TriggeredAbilityDefinition["when"];
/** Exhaust (415.1), evaluated against the declared subject. */
export const BECAME_EXHAUSTED_TRIGGER_WHEN = BECAME_EXHAUSTED_WHEN;
/** R87 — "When I become ready" (415.3); see TriggerEvent "becameReady". */
export const BECAME_READY_TRIGGER_WHEN =
  BECAME_READY_WHEN as TriggeredAbilityDefinition["when"];
/** R87 — "When I become stunned" (424.1); see TriggerEvent "becameStunned". */
export const BECAME_STUNNED_TRIGGER_WHEN =
  BECAME_STUNNED_WHEN as TriggeredAbilityDefinition["when"];
export const END_OF_TURN_TRIGGER_WHEN =
  "endOfTurn" as TriggeredAbilityDefinition["when"];
/** LEGEND-19 — "When you play ... an activated ability with Energy cost N or more"; see TriggerEvent "activationPaid". */
export const ACTIVATION_PAID_TRIGGER_WHEN =
  "activationPaid" as TriggeredAbilityDefinition["when"];
/** LEGEND-19 — "When you recycle a rune"; see TriggerEvent "runeRecycled". */
export const RUNE_RECYCLED_TRIGGER_WHEN =
  "runeRecycled" as TriggeredAbilityDefinition["when"];
/** R48 — same documented-cast pattern: "When you play another <type>". */
export const UNIT_PLAYED_TRIGGER_WHEN =
  "unitPlayed" as TriggeredAbilityDefinition["when"];
/** VEX — "When an opponent plays a unit" (383.4.a / 383.3.a); inverse of UNIT_PLAYED_TRIGGER_WHEN. */
export const OPPONENT_UNIT_PLAYED_TRIGGER_WHEN =
  "opponentUnitPlayed" as TriggeredAbilityDefinition["when"];

/** Sumpworks Map — "When an opponent scores" (470.1 / 383.4.c.2.b); matched against the shared
 *  `held`/`conquered` events, with no battlefield-presence requirement. */
export const OPPONENT_SCORED_TRIGGER_WHEN =
  "opponentScored" as TriggeredAbilityDefinition["when"];
/** P1 — "When you play a card" (any type); see TriggerEvent "cardPlayed". */
export const CARD_PLAYED_TRIGGER_WHEN =
  "cardPlayed" as TriggeredAbilityDefinition["when"];
/** P1 — "When you play a spell"; see TriggerEvent "spellPlayed". */
export const SPELL_PLAYED_TRIGGER_WHEN =
  "spellPlayed" as TriggeredAbilityDefinition["when"];

/**
 * B4 · E10 — "When another unit dies". Same documented-cast pattern as the
 * constants above: `TriggeredAbilityDefinition.when` (carddefs.ts) is owned by
 * another stream, so the runtime value is declared here and the switch below
 * is widened to type-check its branch NOW. No card registers this shape in
 * this batch.
 *
 * It is deliberately a DISTINCT value from "died": "died" is the source-self
 * [Deathknell] shape (evaluated from the death snapshot, source already in
 * Trash), while this one is evaluated by a DIFFERENT, still-on-Board source
 * through the ordinary board walk.
 */
export const UNIT_DIED_TRIGGER_WHEN =
  "unitDied" as TriggeredAbilityDefinition["when"];

/**
 * Standard rad-156-167). Source-OTHER relative to the attacker: the ability's
 * source is a Gear sitting at the Battlefield, while the event names the Unit
 * that gained the Attacker designation. The event shape is the existing
 * `attacked` event; this `when` value only widens the controller/location test
 * so a non-attacker source can evaluate it.
 */
export const FRIENDLY_UNIT_ATTACKED_HERE_TRIGGER_WHEN =
  "friendlyUnitAttackedHere" as TriggeredAbilityDefinition["when"];

/**
 * LEGEND-20 (G2) — "When an enemy unit attacks a battlefield you control" (Ahri, Nine-Tailed Fox,
 * core-20261009 383.4.e.2 / 174.2.b). Legend-zone source only (`sourceZone: "legendZone"`); the
 * event is the existing `attacked` event. Unlike the `attacked` shape, the queue entry of THIS shape
 * carries the attacker's instance (`eventSourceInstanceId`) to resolution, because "give it" names
 * the attacking Unit. No other shape writes that field for `attacked`, so existing cards are unchanged.
 */
export const ENEMY_UNIT_ATTACKS_YOUR_BATTLEFIELD_TRIGGER_WHEN =
  "enemyUnitAttacksYourBattlefield" as TriggeredAbilityDefinition["when"];

/**
 * Blast Cone (unl-133-219) — "When you move an enemy unit". Source-OTHER: the
 * source is a Gear, the event is the `moved` event of a Unit. "You" is the
 * PERFORMING player (`event.actorPlayerId`), and "enemy unit" is a Unit whose
 * controller at the Move (`event.playerId`) is not the source's controller. The
 * Move producer records `actorPlayerId` only when it was threaded; an absent actor
 * fails closed.
 */
export const YOU_MOVE_ENEMY_UNIT_TRIGGER_WHEN =
  "youMoveEnemyUnit" as TriggeredAbilityDefinition["when"];


/**
 * R84 — "When this is banished" (428.1/428.2). Same documented-cast pattern:
 * `TriggeredAbilityDefinition.when` (carddefs.ts) is owned by another stream,
 * so the runtime value is declared here and the switch below type-checks its
 * branch via `KnownTriggerWhen`. No production card registers this shape in
 * this slice — the event is produced, drained and matchable, so a definition
 * can adopt it without touching the trigger engine.
 */
export const BANISHED_TRIGGER_WHEN =
  "banished" as TriggeredAbilityDefinition["when"];

/**
 * R85 — "When another card moves to Hand / Banishment from a zone" shape. The
 * event is evaluated by the ordinary board walk, and `conditionFulfilled`
 * rejects the ability's OWN source as the subject: a card's departure or
 * arrival never triggers that card (no self-recursion). Zone / player / type
 * filters belong to the ability's `condition`.
 */
export const ZONE_TRANSITION_TRIGGER_WHEN =
  "zoneTransition" as TriggeredAbilityDefinition["when"];

/**
 * DIANA-R2 P1 — "When a showdown begins here" (Diana - Lunari); see TriggerEvent
 * "showdownBegan". Either a Unit here or the Battlefield can be the source.
 */
export const SHOWDOWN_BEGAN_TRIGGER_WHEN =
  "showdownBegan" as TriggeredAbilityDefinition["when"];

/**
 * Gear Died (148.1.a.4) — "When a friendly gear at a battlefield dies" shape.
 * Same documented-cast pattern as the constants above: the runtime value is
 * declared here and type-checked by the `KnownTriggerWhen` switch branch.
 */
export const GEAR_DIED_TRIGGER_WHEN =
  "gearDied" as TriggeredAbilityDefinition["when"];

/** Bandle Scouts' Academy — "When you hide a card here" (811.1.b); see TriggerEvent "cardHidden". */
export const CARD_HIDDEN_TRIGGER_WHEN =
  "cardHidden" as TriggeredAbilityDefinition["when"];

/** Irelia - Fervent — "When you choose me" (355.7); see TriggerEvent "chosen". */
export const CHOSEN_TRIGGER_WHEN = "chosen" as TriggeredAbilityDefinition["when"];

/**
 * Volibear - Imposing (ogn-158-298) — "When an opponent moves to a battlefield
 * other than mine" (383.1 / 383.2.a; 383.3.a — "an opponent" is the performing
 * player, `event.playerId`, the moved Unit's controller at the Move). The source
 * observes from the Battlefield it occupies: the destination must be a
 * Battlefield (144; "(Bases are not battlefield.)") and must differ from the
 * source's own Battlefield. A source not at a Battlefield has no referent for
 * "mine" → the Condition fails closed.
 */
export const OPPONENT_MOVED_TO_OTHER_BATTLEFIELD_TRIGGER_WHEN =
  "opponentMovedToOtherBattlefield" as TriggeredAbilityDefinition["when"];

/** The `when` vocabulary this module can evaluate (frozen union + the five above). */
type KnownTriggerWhen =
  | TriggeredAbilityDefinition["when"]
  | "discarding"
  | "discarded"
  | "showdownBegan"
  | "becomesMighty"
  | "endOfTurn"
  | "unitPlayed"
  | "opponentUnitPlayed"
  | "cardPlayed"
  | "spellPlayed"
  | "unitDied"
  | "gearDied"
  | "banished"
  | "zoneTransition"
  | "becameExhausted"
  | "becameReady"
  | "becameStunned"
  | "friendlyUnitAttackedHere"
  | "enemyUnitAttacksYourBattlefield"
  | "youMoveEnemyUnit"
  | "empowered"
  | "empoweredAnother"
  | "buffed"
  | "stunInflicted"
  | "activationPaid"
  | "runeRecycled"
  | "cardHidden"
  | "chosen";

export { pushTriggerEvent, hasWhenConsumer } from "./trigger-event-buffer.js";

/** LEGEND-19 — a Rune on a Rune Board, as it was before an action (see `pushRuneRecycledEvents`). */
export interface RuneBoardWatch {
  playerId: PlayerId;
  instanceId: string;
  entityId: string;
  domains: readonly string[];
  exhausted: boolean;
}

/**
 * LEGEND-19 — snapshot every Rune on both Rune Boards, but ONLY when a `runeRecycled` consumer exists
 * (`undefined` otherwise, so the diff below is skipped entirely).
 */
export function snapshotRuneBoardsForRecycle(state: GameState): RuneBoardWatch[] | undefined {
  if (!hasWhenConsumer(state, RUNE_RECYCLED_TRIGGER_WHEN)) return undefined;
  const out: RuneBoardWatch[] = [];
  state.players.forEach((player, playerId) => {
    for (const rune of player.runeBoard) {
      out.push({
        playerId: playerId as PlayerId,
        instanceId: rune.instanceId,
        entityId: rune.entityId,
        domains: [...rune.domains],
        exhausted: rune.exhausted === true,
      });
    }
  });
  return out;
}

/**
 * LEGEND-19 — the ONE recycle producer. A Rune that was on a Rune Board before the action and is now at the
 * bottom of its Rune Deck was Recycled (417.1.b): every recycle path (payPower's cost recycle, the Sigil /
 * Coalesced Energy effect recycles, recycleRuneForPower / recycleRuneToDeck / recycleAllRunes) moves the same
 * CardInstance from `runeBoard` to `runeDeck`, so one diff covers them all without threading `state` into the
 * resource primitives. A Rune that left the Board for any other zone emits nothing.
 */
export function pushRuneRecycledEvents(before: RuneBoardWatch[] | undefined, after: GameState): void {
  if (before === undefined) return;
  for (const watch of before) {
    const player = after.players[watch.playerId];
    if (player.runeBoard.some((r) => r.instanceId === watch.instanceId)) continue;
    if (!player.runeDeck.some((r) => r.instanceId === watch.instanceId)) continue;
    pushTriggerEvent(after, {
      kind: "runeRecycled",
      sourceInstanceId: watch.instanceId,
      entityId: watch.entityId,
      playerId: watch.playerId,
      domains: watch.domains,
      exhausted: watch.exhausted,
    });
  }
}

/**
 * LEGEND-19 — the activation producer, called by `actions.ts::applyActivateAbility` once every cost component is
 * paid. Gated on a declared `activationPaid` consumer (see `hasWhenConsumer`).
 */
export function pushActivationPaidEvent(
  state: GameState,
  source: CardInstance,
  fact: { playerId: PlayerId; abilityIndex: number; energyCost: number; energyPaid: number },
): void {
  const gearActivationOrdinal = recordGearActivation(state, fact.playerId, source);
  if (!hasWhenConsumer(state, ACTIVATION_PAID_TRIGGER_WHEN)) return;
  pushTriggerEvent(state, {
    kind: "activationPaid",
    ...(gearActivationOrdinal !== undefined && { gearActivationOrdinal }),
    sourceInstanceId: source.instanceId,
    entityId: source.entityId,
    playerId: fact.playerId,
    sourceCardType: source.cardType,
    abilityIndex: fact.abilityIndex,
    energyCost: fact.energyCost,
    energyPaid: fact.energyPaid,
  });
}

export function recordNewDefenders(state: GameState, field: BattlefieldState, defenderId: PlayerId): Record<string, string> {
  const seen: Record<string, string> = field.defenderObjectKeys ??= {};
  const newDefenders: Record<string, string> = {};
  for (const unit of field.units) {
    if (!isFaceUpUnit(unit) || unit.controllerId !== defenderId) continue;
    const key = unit.boardObjectKey ??= `defend-${state.totalActions}-${state.chainItemIdCounter}-${unit.instanceId}`;
    if (seen[unit.instanceId] === key) continue;
    seen[unit.instanceId] = key;
    newDefenders[unit.instanceId] = key;
  }
  return newDefenders;
}

export function pushDefendEvent(
  state: GameState,
  battlefieldIndex: number,
  defenderId: PlayerId,
  phase: "opening" | "arrivals" = "opening",
): void {
  const field = state.battlefields[battlefieldIndex]!;
  if (phase === "opening") field.defenderObjectKeys = {};
  const newDefenders = recordNewDefenders(state, field, defenderId);
  if (phase === "arrivals" && !Object.keys(newDefenders).length) return;
  pushTriggerEvent(state, {
    kind: "defend",
    defenderObjectKeys: newDefenders,
    ...(phase === "arrivals" && { unitsOnly: true }),
    zone: "battlefield",
    battlefieldIndex,
    playerId: defenderId,
  });
}


// ─── Combat-end trigger shape (Round 25 · Stream D, rule 468.7) ─

/**
 * The "When a combat that I was in ends…" trigger shape.
 *
 * The two shared vocabularies that normally carry a trigger shape
 * (`TriggeredAbilityDefinition.when` in carddefs.ts and
 * `TriggerQueueEntry.eventKind` in types.ts) are owned by other streams and do
 * not have a combat-end member yet. Declaring the value here — as a member of
 * the existing unions via ONE documented cast — keeps the card data honest
 * ("the condition is combat end", not "it is secretly a move") and keeps the
 * runtime path inside the existing trigger/chain machinery:
 *
 *  - `conditionFulfilled` refuses this shape, so the generic post-action event
 *    walk can never fulfil it from a look-alike event;
 *  - `enqueueCombatEndTrigger` is the ONE producer, called by the combat
 *    finalizer after 468.7 has ended the combat;
 *  - from the queue the ability is finalized and resolved by the SAME
 *    `autoFinalizeTriggers` / `finalizeTrigger` / FEPR steps as every other
 *    triggered ability (340.1), so there is no parallel resolution system.
 *
 * When a later stream widens the unions, this constant becomes a plain member
 * and the casts can be dropped with no behavioural change.
 */
export const COMBAT_END_TRIGGER_WHEN =
  "combatEnd" as TriggeredAbilityDefinition["when"];

/**
 * Round 25 · Stream D — the ONLY producer of the combat-end trigger shape.
 *
 * Called by `combat.ts::resolveCombat` once, AFTER rule 468.7 has cleared the
 * combat designations, with every still-on-Board participant (383.2.c.1: the
 * source must be in an active zone when the Condition is fulfilled; a
 * participant killed earlier in the resolution is in Trash and is skipped —
 * 442.2). The entry is a normal Pending trigger: `autoFinalizeTriggers` places
 * it on the Chain, which opens the 377.3.b.2 Closed-State response window.
 *
 * @returns true iff a Pending entry was added (383.1.b: never twice for the
 *          same source ability in one detection pass).
 */
export function enqueueCombatEndTrigger(
  state: GameState,
  source: {
    entityId: string;
    instanceId: string;
    controllerId: PlayerId;
    abilityIndex: number;
    effectTextSourceId?: string;
  },
): boolean {
  if (alreadyQueued(state, source, source.abilityIndex)) return false;
  pushTrigger(state, {
    entityId: source.entityId,
    instanceId: source.instanceId,
    abilityIndex: source.abilityIndex,
    // 383.3.a: the controller of the ability's source at trigger time.
    controllerId: source.controllerId,
    ...(source.effectTextSourceId && { effectTextSourceId: source.effectTextSourceId }),
    eventKind: "combatEnd" as TriggerQueueEntry["eventKind"],
    pending: true,
  }, findBoardInstance(state, source.instanceId));
  return true;
}

/**
 * R86 · Nidalee Cat Form — "When I win a combat, draw 1." (468.3 / 383).
 *
 * Shape produced ONLY by the combat finalizer (`combat.ts::resolveCombat`),
 * the same single-producer pattern as COMBAT_END_TRIGGER_WHEN: the generic
 * post-action event walk refuses it (`conditionFulfilled` returns false), so a
 * look-alike event can never misfire it. Only a Unit left standing on the
 * winning side at the result is a winner — a tie or a loss enqueues nothing.
 */
export const COMBAT_WON_TRIGGER_WHEN =
  "combatWon" as TriggeredAbilityDefinition["when"];

/**
 * The ONLY producer of the combat-won trigger shape.
 *
 * `winners` is the winning side's Units still on the Board after the result
 * (468.3). Each live, face-up Unit that prints a `combatWon` ability is queued
 * once per ability index (383.1.b), in the snapshot order given. A Unit that
 * left the Board before this point is in Trash and is skipped (383.2.c.1).
 *
 * LEGEND-7 — the Legend Zone branch (`winnerId` given): a Legend whose OWN
 * definition declares a `combatWon` ability with `sourceZone: "legendZone"`
 * (174.2.b / 384.2) is queued when its controller is the winning player
 * (468.3 — "you win a combat" is decided by the side, not by any one Unit).
 * A Legend that declares no combatWon ability is never queued here, so the
 * producer is not unconditionally open to Legends. Board Units are handled by
 * the unchanged loop above, so non-Legend consumers see no difference.
 *
 * @returns the instanceIds whose trigger entry was added (Pending; the caller
 *          finalizes them with `autoFinalizeTriggers`).
 */
export function enqueueCombatWonTriggers(
  state: GameState,
  winners: readonly CardInstance[],
  winnerId?: PlayerId,
  battlefieldIndex?: number,
): string[] {
  const queued: string[] = [];
  const seen = new Set<string>();
  for (const winner of winners) {
    if (seen.has(winner.instanceId)) continue;
    seen.add(winner.instanceId);
    const live = findBoardCard(state, winner.instanceId);
    if (live === undefined || !isUnitInstance(live) || live.hidden) continue;
    for (const { entityId: rulesId, abilityIndex, ability, effectTextSourceId } of boardTriggerBindings(state, live)) {
      if (ability.when !== COMBAT_WON_TRIGGER_WHEN) continue;
      if (ability.onceEachTurn && triggerOpportunitySpent(state, rulesId, live.instanceId, abilityIndex, effectTextSourceId)) continue;
      if (alreadyQueued(state, { instanceId: live.instanceId, effectTextSourceId }, abilityIndex)) continue;
      pushTrigger(state, {
        entityId: rulesId,
        instanceId: live.instanceId,
        abilityIndex,
        ...(effectTextSourceId && { effectTextSourceId }),
        // 383.3.a: the controller of the ability's source at trigger time.
        controllerId: live.controllerId,
        eventKind: "combatWon" as TriggerQueueEntry["eventKind"],
        pending: true,
      }, live);
      queued.push(live.instanceId);
    }
  }
  // LEGEND-7 — 468.3 / 174.2.b: the winning side's Legend Zone sources.
  if (winnerId !== undefined) {
    for (const legend of legendZoneCardsOf(state.players[winnerId]!)) {
      if (legend.controllerId !== winnerId || legend.cardType !== "Legend") continue;
      const abilities = getCardDefinition(legend.entityId)?.triggeredAbilities ?? [];
      abilities.forEach((def, abilityIndex) => {
        if ((def.when as string) !== (COMBAT_WON_TRIGGER_WHEN as string)) return;
        if (def.sourceZone !== "legendZone") return;
        if (def.onceEachTurn && triggerOpportunitySpent(state, legend.entityId, legend.instanceId, abilityIndex)) return;
        if (alreadyQueued(state, legend.instanceId, abilityIndex)) return;
        pushTrigger(state, {
          entityId: legend.entityId,
          instanceId: legend.instanceId,
          abilityIndex,
          // 383.3.a: the Legend's controller (the winning player).
          controllerId: winnerId,
          eventKind: "combatWon" as TriggerQueueEntry["eventKind"],
          pending: true,
        });
        queued.push(legend.instanceId);
      });
    }
  }
  // "When you win a combat here" (468.3 / 383.2.a): a Gear whose effective location is THIS
  // Battlefield and whose controller is the winning player. Location is the shared
  // `effectiveLocation` read (435.4): a Deploy Gear rests in `bf.deployGears`, and an attached
  // Gear takes its bearer's location, so a Gear on a surviving winner counts while a Gear whose
  // bearer died in this combat falls back to its own Base field and does not. Candidate Gear is
  // the Battlefield's Deploy container plus the Gear attached to the surviving winners.
  if (winnerId !== undefined && battlefieldIndex !== undefined) {
    const bf = state.battlefields[battlefieldIndex];
    const candidates: CardInstance[] = [...(bf?.deployGears ?? [])];
    for (const winner of winners) candidates.push(...attachedGearOf(state, winner));
    const seenGear = new Set<string>();
    for (const gear of candidates) {
      if (seenGear.has(gear.instanceId)) continue;
      seenGear.add(gear.instanceId);
      if (gear.cardType !== "Gear" || gear.hidden || gear.controllerId !== winnerId) continue;
      const at = effectiveLocation(state, gear);
      if (at.zone !== "battlefield" || at.battlefieldIndex !== battlefieldIndex) continue;
      const rulesId = gear.copiedRulesEntityId ?? gear.entityId;
      const abilities = getCardDefinition(rulesId)?.triggeredAbilities ?? [];
      abilities.forEach((def, abilityIndex) => {
        if ((def.when as string) !== (COMBAT_WON_TRIGGER_WHEN as string)) return;
        if (def.sourceZone === "legendZone") return;
        if (def.onceEachTurn && triggerOpportunitySpent(state, rulesId, gear.instanceId, abilityIndex)) return;
        if (alreadyQueued(state, gear.instanceId, abilityIndex)) return;
        pushTrigger(state, {
          entityId: rulesId,
          instanceId: gear.instanceId,
          abilityIndex,
          // 383.3.a: the controller of the Gear at trigger time (the winning player).
          controllerId: gear.controllerId,
          eventKind: "combatWon" as TriggerQueueEntry["eventKind"],
          pending: true,
        });
        queued.push(gear.instanceId);
      });
    }
  }
  return queued.concat(enqueueDelayedCombatWins(state, winners));
}

// ─── Score events → trigger events (473.2) ───────────────────

/**
 * Take every buffered Score (471) and turn it into the trigger event its
 * method names (473.2.a Conquer / 473.2.b Hold), in the order the Scores
 * happened. The buffer is emptied by the drain, so nothing can be evaluated
 * twice — and a state that produced no Score keeps no field at all.
 *
 * R5 (cross-Battlefield granularity): the Scoring Step scores every
 * Battlefield the Turn Player controls in ONE task (315.2.b), so this can
 * return several events for one turn step. They are returned in
 * Battlefield-index order and handed to `collectTriggeredAbilities` as ONE
 * list: the event loop there is the OUTER loop, so ALL of Battlefield #0's
 * abilities are queued before any of Battlefield #1's (473.2.a/b: abilities
 * trigger "at the Battlefield that Scored" — they must never interleave).
 *
 * Both Score methods are wired (473.2.a Conquer / 473.2.b Hold), so both
 * halves produce their event here; the Conquer half is the field-for-field
 * mirror of the Hold half.
 */
export function drainScoreTriggerEvents(state: GameState): TriggerEvent[] {
  const events: TriggerEvent[] = [];
  // Deaths first (Round 20 Stream C): a permanent that went to Trash has a
  // [Deathknell] Condition to check (383.2.c — after the death was processed).
  // The buffer is emptied by the drain, so one death can never be evaluated
  // twice; a state that produced no death keeps no field at all.
  const deaths = state.deathEvents ?? [];
  delete state.deathEvents;
  for (const d of deaths) {
    events.push(diedEventOf(d));
    // B4 · E10 — the SAME death, addressed to OTHER board sources. Pushed
    // immediately after its own `died` event so one death's two events stay
    // adjacent (a consumer ordering them can never interleave two deaths).
    // Both are sourced from the same record, so neither can exist alone and
    // one death still yields at most one trigger per printed ability.
    const other: TriggerEvent = {
      kind: "unitDied",
      sourceInstanceId: d.instanceId,
      ...(d.killerController !== undefined && { killerController: d.killerController }),
      ...(d.killingSpellController !== undefined && { killingSpellController: d.killingSpellController }),
      trashEntryLimit: d.trashEntryLimit ?? 0,
      entityId: d.entityId,
      playerId: d.controllerId,
      ownerId: d.ownerId,
      zone: "none",
      zoneAtDeath: d.zoneAtDeath,
      killedByEffect: d.cause === "effect-kill",
    };
    if (d.battlefieldIndex !== undefined) other.battlefieldIndex = d.battlefieldIndex;
    if (d.cause !== undefined) other.deathCause = d.cause;
    if (d.wasStunned === true) other.wasStunned = true;
    if (d.diedAlone === true) other.diedAlone = true;
    if (d.wasMighty === true) other.wasMighty = true;
    if (d.wasBuffed === true) other.wasBuffed = true;
    events.push(other);
  }
  // R84 — banishments next. A banished card has a "When this is banished"
  // Condition to check (383.2.c: after the banish was processed). The buffer
  // is emptied by the drain, so one banish can never be evaluated twice; a
  // state that banished nothing keeps no field at all.
  const banishes = state.banishEvents ?? [];
  delete state.banishEvents;
  for (const b of banishes) {
    const e: Extract<TriggerEvent, { kind: "banished" }> = {
      kind: "banished",
      sourceInstanceId: b.instanceId,
      entityId: b.entityId,
      ...(b.copiedRulesEntityId !== undefined && { copiedRulesEntityId: b.copiedRulesEntityId }),
      playerId: b.controllerId,
      ownerId: b.ownerId,
      fromZone: b.fromZone,
      zone: "none",
    };
    if (b.source !== undefined) e.source = b.source;
    events.push(e);
  }
  // Completed Moves next (chronologically they precede the Cleanup that may
  // Score), in the order they happened.
  const moves = state.movedEvents ?? [];
  delete state.movedEvents;
  for (const m of moves) {
    const e: TriggerEvent = {
      kind: "moved",
      sourceInstanceId: m.unitInstanceId,
      ...(m.cardType && { cardType: m.cardType }),
      zone: m.to.zone,
      playerId: m.controllerId,
      from: m.from,
      effectMove: m.effectMove,
    };
    if (m.to.battlefieldIndex !== undefined) e.battlefieldIndex = m.to.battlefieldIndex;
    // 323.5 / 383.3.a — the origin Battlefield's controller at the Move, so a
    // "When a unit moves from here" source can still be walked after the
    // trailing Cleanup cleared the live controller.
    if (m.fromBattlefieldControllerId !== undefined) {
      e.fromBattlefieldControllerId = m.fromBattlefieldControllerId;
    }
    // 383.3.a — the performing player (施动者), carried alongside the moved unit's controller.
    if (m.actorPlayerId !== undefined) e.actorPlayerId = m.actorPlayerId;
    if (m.moveOrdinal !== undefined) e.moveOrdinal = m.moveOrdinal;
    events.push(e);
  }
  // Attacker designations happen when the trailing Cleanup stages the Combat,
  // i.e. AFTER the Move that caused it (323.7-323.12). One record per Unit per
  // Combat; the buffer is emptied so a replayed trigger pass cannot re-fire.
  const attacks = state.attackEvents ?? [];
  delete state.attackEvents;
  for (const a of attacks) {
    events.push({
      kind: "attacked",
      sourceInstanceId: a.unitInstanceId,
      battlefieldIndex: a.battlefieldIndex,
      playerId: a.controllerId,
      zone: "battlefield",
    });
  }
  const scored = drainScoredEvents(state);
  for (const score of scored) {
    // R2 (473.2): a Battlefield is a trigger SOURCE for its own Score abilities.
    // Its detection runs in `collectTriggeredAbilities` (synthetic `bf:<index>`
    // source), so the Score event itself is produced unconditionally here.
    if (score.kind === "conquer") {
      assertNoOffBoardSourcedScoreAbility(state);
      const conquerEvent: TriggerEvent = {
        kind: "conquered",
        ...(score.delayedResponses && { delayedResponses: score.delayedResponses }),
        ...(state.trashEntryCounter !== undefined && { trashEntryLimit: score.trashEntryLimit ?? 0 }),
        zone: "battlefield",
        battlefieldIndex: score.battlefieldIndex,
        playerId: score.playerId,
      };
      if (score.excessAssigned !== undefined) {
        conquerEvent.excessAssigned = score.excessAssigned;
      }
      // R85 · Yone: the pre-Conquer "uncontrolled" snapshot, same discipline —
      // copied only when scoring.ts set it (true), so an ordinary Conquer
      // stays key-free and every golden replay hash is unchanged.
      if (score.wasUncontrolled === true) {
        conquerEvent.wasUncontrolled = true;
      }
      events.push(conquerEvent);
      continue;
    }
    events.push({
      kind: "held",
      ...(score.delayedResponses && { delayedResponses: score.delayedResponses }),
      zone: "battlefield",
      battlefieldIndex: score.battlefieldIndex,
      playerId: score.playerId,
    });
  }
  // Round 44 · Stream A — the GENERIC buffer comes LAST. The dedicated buffers
  // above are written by the rule stage that owns the event (death / move /
  // attack / Score) and already preserve that stage's chronology; appending the
  // generic FIFO after them keeps both groups' internal order intact and can
  // never reorder an existing event, so every pre-existing trigger sequence
  // (and every golden replay hash) stays byte-identical. Within the buffer the
  // order is producer order (FIFO): a discard's "when you discard" must see the
  // events in the order the instructions actually completed.
  const pending = state.pendingTriggerEvents ?? [];
  delete state.pendingTriggerEvents;
  // M2 (D2): a Gear death (Bomb token / Scrapheap) is a `died` event produced by
  // `killGear`; it already carries its batch's sources (set at production).
  for (const event of pending) {
    if (event.kind === "cardPlayed" && state.trashEntryCounter !== undefined) event.trashEntryLimit ??= 0;
    events.push(event);
  }
  // Mighty is a LIVE computation (no mutation hook exists for Equipment,
  // Level, Assault, Shield and temporary modifiers alike), so the crossing is
  // reconciled once per pass against the previous observation. Runs after the
  // explicit events for the same reason as the FIFO above.
  events.push(...drainMightyCrossings(state));
  events.push(...drainAuraReductions(state));
  return events;
}

/**
 * Round 44 · Stream A — reconcile the Mighty state of every Board Unit and
 * emit a `becomesMighty` event for each UPWARD crossing of a declared threshold.
 *
 * Why a snapshot instead of a hook: `effectiveMight` is the single Might
 * computation and it is a PURE READ — Might can change through (a) temporary
 * modifiers (`modifyMight` / `expireModifiers`), (b) Equipment attach/detach
 * (`gear.ts::attachCardToUnit`, which mutates `attachedToInstanceId`), (c) Level
 * XP gates, (d) Assault/Shield while attacking/defending, and (e) static auras.
 * Hooking each writer would miss (b)-(e) and duplicate the threshold rule in
 * several places. Comparing the previous observed value with the current one at
 * the post-action trigger pass covers ALL of them with one comparison, and the
 * card instance itself stays free of bookkeeping (Mighty remains a live read).
 *
 *  - only Board Units (base or battlefield) are tracked — a Champion Zone /
 *    hand / trash object is not a permanent (108.3 / 148.2);
 *  - `playerId` is the Unit's CURRENT controller (383.3.a);
 *  - a new Board object seeds its own baseline, even when a previous object
 *    with the same physical instanceId left and returned between passes;
 *  - a control change re-seeds without an event (the previous controller's
 *    observation is not this controller's "becomes" event);
 *  - a decrease (5→4) stores the lower value, so crossing again later emits a
 *    fresh event; 5→6 never emits because the previous value was already >= 5.
 *
 * Tracking exists ONLY while a Board source declares a `becomesMighty`
 * trigger. Without a consumer the field is deleted and never created, so games
 * with no such card serialize exactly as before (golden replays unchanged).
 */
function drainMightyCrossings(state: GameState): TriggerEvent[] {
  const thresholds = declaredMightThresholds(state);
  if (thresholds.size === 0) {
    delete state.mightySnapshots;
    return [];
  }
  const previous = state.mightySnapshots ?? {};
  const next: NonNullable<GameState["mightySnapshots"]> = {};
  const events: TriggerEvent[] = [];
  for (const unit of boardUnitsForMighty(state)) {
    const might = effectiveMight(state, unit);
    const before = previous[unit.instanceId];
    const sameObject = unit.boardObjectKey !== undefined && unit.boardObjectKey === before?.boardObjectKey;
    const boardObjectKey = unit.boardObjectKey ??= `might-${state.totalActions}-${state.chainItemIdCounter}`;
    next[unit.instanceId] = { might, controllerId: unit.controllerId, boardObjectKey };
    if (!before || !sameObject || before.controllerId !== unit.controllerId) continue;
    for (const threshold of thresholds) {
      if (before.might >= threshold || might < threshold) continue;
      const event: TriggerEvent = {
        kind: "becomesMighty",
        ...(threshold !== MIGHTY_THRESHOLD && { mightThreshold: threshold }),
        sourceInstanceId: unit.instanceId,
        entityId: unit.entityId,
        playerId: unit.controllerId,
        zone: "none",
      };
      if (unit.zone === "battlefield" &&
          unit.battlefieldIndex !== undefined) {
        event.battlefieldIndex = unit.battlefieldIndex;
      }
      events.push(event);
    }
  }
  if (Object.keys(next).length === 0) delete state.mightySnapshots;
  else state.mightySnapshots = next;
  return events;
}

/** Board Units in the engine's stable traversal order (base → battlefield). */
function boardUnitsForMighty(state: GameState): CardInstance[] {
  const out: CardInstance[] = [];
  for (const player of state.players) {
    for (const card of player.base) {
      if (isUnitInstance(card)) out.push(card);
    }
  }
  for (const bf of state.battlefields) {
    for (const card of bf.units) {
      if (isUnitInstance(card)) out.push(card);
    }
  }
  return out;
}

/**
 * Distinct Might thresholds observed by the active sources.
 *
 * LEGEND-13 · 174.2.b / 384.2 — a Legend in its controller's Legend Zone is an
 * active source too, but only when its OWN definition declares a `becomesMighty`
 * ability (`collectOffBoardTriggers` walks it, and only declared
 * `sourceZone: "legendZone"` abilities). A Legend that declares nothing is never
 * a consumer, so the tracking field stays absent for it (byte-identical hash).
 */
function declaredMightThresholds(state: GameState): Set<number> {
  const thresholds = new Set<number>();
  const collect = (card: CardInstance): void => {
    for (const ability of triggeredAbilitiesOf(card.copiedRulesEntityId ?? card.entityId) ?? []) {
      if (ability.when === BECOMES_MIGHTY_TRIGGER_WHEN) thresholds.add(ability.mightThreshold ?? MIGHTY_THRESHOLD);
    }
  };
  for (const player of state.players) {
    player.base.forEach(collect);
    legendZoneCardsOf(player).forEach(collect);
  }
  for (const field of state.battlefields) field.units.forEach(collect);
  return thresholds;
}

/**
 * R2 · plan A — a Battlefield is a SOURCE of its own Score abilities (473.2.a
 * / 473.2.b). A Battlefield has no CardInstance, so it is addressed by the
 * synthetic id `bf:<index>`: that id is the queue entry's `instanceId`, the
 * `alreadyQueued` dedupe key, the performance key and `ChainItem.instanceId`.
 * No GameState field is added and BattlefieldState is unchanged.
 */
export interface BattlefieldTriggerSource {
  kind: "battlefield";
  index: number;
  /** Synthetic `bf:<index>` — never a CardInstance id. */
  instanceId: string;
  /** 383.3.a: the controller of the Battlefield (derived from BattlefieldState). */
  controllerId: PlayerId;
}

export function battlefieldSourceInstanceId(index: number): string {
  return `bf:${index}`;
}

export function isBattlefieldSourceInstanceId(instanceId: string): boolean {
  return instanceId.startsWith("bf:");
}

/**
 * B1b — the Battlefield index a synthetic `bf:<index>` source id names, or
 * `undefined` when the id is not a Battlefield source (or names an out-of-range
 * index). The R2 battlefield trigger uses `bf:0` / `bf:1`; this is the single
 * parse used to scope a "… here" target to the Battlefield that Scored.
 */
export function sourceBattlefieldIndexOf(instanceId: string): number | undefined {
  if (!isBattlefieldSourceInstanceId(instanceId)) return undefined;
  const suffix = instanceId.slice(3);
  const index = Number(suffix);
  return Number.isSafeInteger(index) && index >= 0 && String(index) === suffix ? index : undefined;
}

/**
 * B1b — true when `instanceId` is a board Unit sitting at the Battlefield that
 * the source id names. Returns true for a non-Battlefield source (no scoping).
 * Used by the trigger target enumerator and the finalize validator to keep a
 * `scopeToSourceBattlefield` target at "the Battlefield that Scored" (473.2).
 */
export function isAtSourceBattlefield(
  state: GameState,
  instanceId: string,
  sourceInstanceId: string,
  bearerInstanceId?: string,
): boolean {
  // A Battlefield-sourced Score trigger uses the synthetic `bf:<index>` id.

  // here") uses its own instanceId; read ITS current Battlefield instead of
  // treating an unscoped source as "no restriction".
  let index = sourceBattlefieldIndexOf(sourceInstanceId);
  if (index === undefined) {
    const source = findBoardInstance(state, bearerInstanceId ?? sourceInstanceId);
    if (source !== undefined && source.zone === "battlefield") {
      index = source.battlefieldIndex;
    }
  }
  if (index === undefined) return bearerInstanceId === undefined;
  const unit = findBoardInstance(state, instanceId);
  return unit !== undefined && unit.zone === "battlefield" && unit.battlefieldIndex === index;
}

function isBattlefieldTriggerSource(
  source: CardInstance | BattlefieldTriggerSource,
): source is BattlefieldTriggerSource {
  return "kind" in source && source.kind === "battlefield";
}

/**
 * R2 · 473.2 — detect the Score abilities printed on ONE Battlefield against ONE
 * event. Only the controller of the Battlefield is a source (383.3.a), and only
 * a Score at that Battlefield index can fulfil it (473.2.a: "at the Battlefield
 * that Scored"). Pushes a Pending entry keyed by the synthetic source id.
 */
function collectBattlefieldSourcedTriggers(
  state: GameState,
  battlefieldIndex: number,
  cardEntityId: string,
  controllerId: PlayerId,
  event: TriggerEvent,
): void {
  const abilities = getCardDefinition(cardEntityId)?.triggeredAbilities ?? [];
  if (abilities.length === 0) return;
  const source: BattlefieldTriggerSource = {
    kind: "battlefield",
    index: battlefieldIndex,
    instanceId: battlefieldSourceInstanceId(battlefieldIndex),
    controllerId,
  };
  for (let abilityIndex = 0; abilityIndex < abilities.length; abilityIndex++) {
    const ability = abilities[abilityIndex]!;
    // First Death per Turn — this ability is owned exclusively by
    // `collectBattlefieldFirstDeathTriggers` (it needs the dying player, which
    // this once-per-source walk does not model). Never queue it twice.
    if (ability.firstDeathEachTurnPerPlayer === true) continue;
    // First matching event per turn belongs to its actor, including at an uncontrolled Battlefield.
    if (ability.firstPlayEachTurnPerPlayer || ability.firstMatchingEventEachTurnPerPlayer) continue;
    if (ability.battlefieldUnitPlayed === true) continue;
    if (ability.firstBeginningPhaseEachPlayer === true) continue;
    // Every Beginning Phase, any controller — owned by collectBattlefieldEveryBeginningPhaseTriggers.
    if (ability.everyBeginningPhase === true) continue;
    // "Unit here returned to a player's hand, THAT PLAYER may …" — owned by
    // collectBattlefieldUnitReturnedTriggers (the acting player is the Unit's owner).
    if (ability.actsForReturnedUnitOwner === true) continue;
    // Spell played by ANY player, routed to that player — owned by collectBattlefieldSpellPlayedRoutedTriggers.
    if (ability.routeToSpellPlayer === true) continue;
    // 383.3.e.1: the per-turn performance limit may already be spent.
    if (ability.onceEachTurn &&
        triggerOpportunitySpent(state, cardEntityId, source.instanceId, abilityIndex)) {
      continue;
    }
    if (!conditionFulfilled(state, ability, source, event)) continue;
    if (
      dependentKeywordStateOf(state, {
        entityId: cardEntityId,
        instanceId: source.instanceId,
        abilityIndex,
        controllerId,
      }, ability.dependentKeyword) !== "active"
    ) {
      continue;
    }
    if (coalescesOccurrences(ability) && alreadyQueued(state, source.instanceId, abilityIndex)) continue;
    pushTriggerWithExtras(state, {
      entityId: cardEntityId,
      instanceId: source.instanceId,
      abilityIndex,
      controllerId,
      eventKind: event.kind,
      pending: true,
      ...(event.kind === "unitDied"
        ? { eventSourceInstanceId: event.sourceInstanceId, eventSourceIsSelf: false }
        : event.kind === "moved" || event.kind === "cardPlayed" ||
            (event.kind === "spellPlayed" && ability.captureEventSource === true)
          ? { eventSourceInstanceId: event.sourceInstanceId }
          : {}),
    }, ability, event);
  }
}

/**
 * First Death per Turn (Black Rose Sanctum, rad-159) — a Battlefield trigger
 * whose window is "for each player, the first time each turn a non-token unit
 * they control dies here".
 *
 * Why this is NOT `onceEachTurn`:
 *  - `onceEachTurn` is keyed by SOURCE (383.3.e.1 "this ability"), so the first
 *    player to lose a unit would consume the window for everyone. Here the key
 *    is (turn, dying player, Battlefield index) — `firstDeathKey`.
 *  - The window belongs to the DYING UNIT'S controller (383.3.a snapshot
 *    `event.playerId`), who is also the ability's acting player ("they play a
 *    token"), so the queue entry's `controllerId` is that player — the same
 *    shape the `defend` branch already uses. The Battlefield's own controller
 *    is irrelevant.
 *  - 185.1: token deaths never open the window (a token is not a card).
 *
 * The source id stays the synthetic `bf:<index>` (R2 plan A): the Battlefield
 * is the ability's source even when a different player controls the effect.
 */
function collectBattlefieldFirstDeathTriggers(
  state: GameState,
  battlefieldIndex: number,
  cardEntityId: string,
  event: Extract<TriggerEvent, { kind: "unitDied" }>,
): void {
  const abilities = getCardDefinition(cardEntityId)?.triggeredAbilities ?? [];
  if (abilities.length === 0) return;
  // The window is "dies HERE": the death snapshot must name this Battlefield.
  if (event.zoneAtDeath !== "battlefield" || event.battlefieldIndex !== battlefieldIndex) return;
  // 185.1 — a token is not a card: its death never opens the window.
  if (isTokenEntityId(event.entityId)) return;
  const playerId = event.playerId;
  const sourceInstanceId = battlefieldSourceInstanceId(battlefieldIndex);
  for (let abilityIndex = 0; abilityIndex < abilities.length; abilityIndex++) {
    const ability = abilities[abilityIndex]!;
    if (ability.firstDeathEachTurnPerPlayer !== true) continue;
    // 383.2.a: the Condition still has to be fulfilled (the `unitDied` shape
    // plus the ability's own extra conditional statement, e.g. "you control").
    // `when` is read through the widened vocabulary because `unitDied` is a
    // Round-44 addition to that union, not to the legacy literal type.
    if ((ability.when as string) !== "unitDied") continue;
    const source: BattlefieldTriggerSource = {
      kind: "battlefield",
      index: battlefieldIndex,
      instanceId: sourceInstanceId,
      controllerId: playerId,
    };
    if (ability.condition && !ability.condition(state, source as unknown as CardInstance, event)) continue;
    // One window per (turn, player, battlefield). The mark is written by
    // `finalizeTrigger` (383.3.e.1) and read here, so a Pending ability the
    // controller never finalizes keeps its window — the printed "first time"
    // is about the death, and the ability was still triggered by it.
    if (firstDeathSpent(state, playerId, battlefieldIndex, abilityIndex)) continue;
    if (alreadyQueued(state, sourceInstanceId, abilityIndex, undefined, undefined,
        event.sourceInstanceId)) continue;
    markFirstDeath(state, playerId, battlefieldIndex, abilityIndex);
    pushTrigger(state, {
      entityId: cardEntityId,
      instanceId: sourceInstanceId,
      abilityIndex,
      // 383.3.a — the ability acts for the player whose unit died ("they").
      controllerId: playerId,
      eventKind: "unitDied",
      pending: true,
      eventSourceInstanceId: event.sourceInstanceId,
      eventSourceIsSelf: false,
    });
  }
}

/**
 * Rippers Bay (core-20261009 · 056.2 / 383.3.a / 403.1.b.1) — "When a unit here is
 * returned to a player's hand, that player may pay [1] to channel 1 rune exhausted."
 *
 * Why a dedicated collector:
 *  - The subject is a UNIT that moved from THIS Battlefield (`fromBattlefieldIndex`)
 *    to HAND (056.2: the owner's hand). The generic walk only sees the Battlefield's
 *    Controller, but the printed "that player" is the owner the Unit was returned to.
 *  - The acting player is therefore the event's `ownerId` (108.6), and the queue
 *    entry's `controllerId` is that player (the same shape as the First Death window).
 *  - The source id stays the synthetic `bf:<index>`; the Battlefield is the ability's
 *    source even when a different player controls it.
 *  - Once per returned Unit (383.1.b): keyed by the moved Unit's instance, so two
 *    Units returned in one resolution queue two entries.
 */
/**
 * Bandle Scouts' Academy — "When you hide a card here" (811.1.b). The Battlefield at `battlefieldIndex` is the
 * source. Only the hiding player's own Battlefield fires: the hider must control it (811.1.b), and an
 * opponent's hide (`event.playerId` ≠ the Battlefield's controller) never matches. The acting player is the
 * hider (383.3.a), not the Battlefield's controller.
 */
function collectBattlefieldCardHiddenTriggers(
  state: GameState,
  battlefieldIndex: number,
  cardEntityId: string,
  event: Extract<TriggerEvent, { kind: "cardHidden" }>,
): void {
  const abilities = getCardDefinition(cardEntityId)?.triggeredAbilities ?? [];
  if (abilities.length === 0) return;
  if (event.battlefieldIndex !== battlefieldIndex) return;
  const bfController = state.battlefields[battlefieldIndex]?.controllerId;
  if (bfController === undefined || event.playerId !== bfController) return;
  const sourceInstanceId = battlefieldSourceInstanceId(battlefieldIndex);
  for (let abilityIndex = 0; abilityIndex < abilities.length; abilityIndex++) {
    const ability = abilities[abilityIndex]!;
    if ((ability.when as string) !== "cardHidden") continue;
    const source: BattlefieldTriggerSource = {
      kind: "battlefield",
      index: battlefieldIndex,
      instanceId: sourceInstanceId,
      controllerId: bfController,
    };
    if (ability.condition && !ability.condition(state, source as unknown as CardInstance, event)) continue;
    if (alreadyQueued(state, sourceInstanceId, abilityIndex, undefined, undefined, event.sourceInstanceId)) continue;
    pushTrigger(state, {
      entityId: cardEntityId,
      instanceId: sourceInstanceId,
      abilityIndex,
      controllerId: event.playerId,
      eventKind: "cardHidden",
      pending: true,
      eventSourceInstanceId: event.sourceInstanceId,
      eventSourceIsSelf: false,
    });
  }
}

/** True when some Battlefield in play declares a triggered ability with the given `when`. */
function battlefieldDeclares(state: GameState, when: string): boolean {
  return state.battlefields.some(
    (bf) =>
      getCardDefinition(bf.cardEntityId)?.triggeredAbilities?.some((ability) => (ability.when as string) === when) ===
      true,
  );
}

/**
 * Producer for "When you hide a card here" (811.1.b). Called by `actions.ts::applyHideCard` after the hide
 * completes. Battlefield and board observers share the same occurrence.
 */
export function pushCardHiddenEvent(
  state: GameState,
  card: { instanceId: string; entityId: string; cardType: string; controllerId: PlayerId; ownerId: PlayerId },
  battlefieldIndex: number,
): void {
  if (!battlefieldDeclares(state, "cardHidden") && !hasWhenConsumer(state, CARD_HIDDEN_TRIGGER_WHEN)) return;
  pushTriggerEvent(state, {
    kind: "cardHidden",
    sourceInstanceId: card.instanceId,
    entityId: card.entityId,
    cardType: card.cardType as "Unit" | "Spell" | "Gear",
    playerId: card.controllerId,
    ownerId: card.ownerId,
    battlefieldIndex,
    zone: "none",
  });
}

/**
 * 355.7: a Pick is not a Choose ("Picks ≠ Chooses"). True only when EVERY target group of the spec is a Pick
 * (`selectionMode: "picks"`); such an item selected nothing, so it must not fire `chosen`. Absent / empty
 * groups are treated as "not all picks" (the producer's own target-count gate decides).
 */
export function targetGroupsAreAllPicks(groups: readonly { readonly selectionMode?: string }[] | undefined): boolean {
  return groups !== undefined && groups.length > 0 && groups.every((g) => g.selectionMode === "picks");
}

/**
 * Producer for "When you choose me" (355.7 / 355.5). Called where a spell or ability is put on the Chain with
 * its targets fixed. Each Board Unit that is a target yields one `chosen` event whose `playerId` is the
 * choosing item's controller. Gated on a declared consumer (Board source declaring `chosen`).
 */
export function emitChosenEvents(
  state: GameState,
  item: { readonly controllerId: PlayerId; readonly targetInstanceIds: readonly string[]; readonly itemType?: ChainItem["itemType"] },
): void {
  if (!item.targetInstanceIds.length || !hasWhenConsumer(state, CHOSEN_TRIGGER_WHEN)) return;
  for (const targetId of item.targetInstanceIds) {
    const unit = findBoardCard(state, targetId);
    if (!unit || unit.hidden || !isUnitInstance(unit)) continue;
    pushTriggerEvent(state, {
      kind: "chosen",
      sourceInstanceId: unit.instanceId,
      entityId: unit.entityId,
      cardType: "Unit",
      playerId: item.controllerId,
      chosenControllerId: unit.controllerId,
      ownerId: unit.ownerId,
      ...(item.itemType !== undefined && { choosingItemType: item.itemType }),
      ...(unit.battlefieldIndex !== undefined && { battlefieldIndex: unit.battlefieldIndex }),
      zone: "none",
    });
  }
}

/**
 * Rippers Bay — unit-returned-to-hand collector. (Existing function follows.)
 */
function collectBattlefieldUnitReturnedTriggers(
  state: GameState,
  battlefieldIndex: number,
  cardEntityId: string,
  event: Extract<TriggerEvent, { kind: "zoneTransition" }>,
): void {
  const abilities = getCardDefinition(cardEntityId)?.triggeredAbilities ?? [];
  if (abilities.length === 0) return;
  if (event.toZone !== "hand" || event.fromZone !== "battlefield") return;
  if (event.fromBattlefieldIndex !== battlefieldIndex) return;
  if (!isUnitInstance(event)) return;
  const sourceInstanceId = battlefieldSourceInstanceId(battlefieldIndex);
  const bfController = state.battlefields[battlefieldIndex]?.controllerId ?? event.ownerId;
  for (let abilityIndex = 0; abilityIndex < abilities.length; abilityIndex++) {
    const ability = abilities[abilityIndex]!;
    if (ability.actsForReturnedUnitOwner !== true) continue;
    if ((ability.when as string) !== "zoneTransition") continue;
    const source: BattlefieldTriggerSource = {
      kind: "battlefield",
      index: battlefieldIndex,
      instanceId: sourceInstanceId,
      controllerId: bfController,
    };
    if (ability.condition && !ability.condition(state, source as unknown as CardInstance, event)) continue;
    if (alreadyQueued(state, sourceInstanceId, abilityIndex, undefined, undefined,
        event.sourceInstanceId)) continue;
    pushTrigger(state, {
      entityId: cardEntityId,
      instanceId: sourceInstanceId,
      abilityIndex,
      // 383.3.a / 108.6 — the ability acts for the player whose hand the Unit entered ("that player").
      controllerId: event.ownerId,
      eventKind: "zoneTransition",
      pending: true,
      eventSourceInstanceId: event.sourceInstanceId,
      eventSourceIsSelf: false,
    });
  }
}

/**
 * First qualifying occurrence per (turn, event player, Battlefield, ability).
 * Both the play and the choice carry their actor and subject into the pending trigger.
 */
function collectBattlefieldFirstMatchingTriggers(
  state: GameState,
  battlefieldIndex: number,
  cardEntityId: string,
  event: Extract<TriggerEvent, { kind: "unitPlayed" | "cardPlayed" | "chosen" }>,
): void {
  const abilities = getCardDefinition(cardEntityId)?.triggeredAbilities ?? [];
  if (abilities.length === 0) return;
  if (event.battlefieldIndex !== battlefieldIndex) return;
  // 185.1 — a token is not a card: its play never opens the window.
  if (event.kind === "unitPlayed" && (event.zone !== "battlefield" || isTokenEntityId(event.entityId))) return;
  if (event.kind === "cardPlayed" && event.cardType !== "Unit" && event.cardType !== "Gear") return;
  const subjectId = event.kind === "unitPlayed" ? event.instanceId : event.sourceInstanceId;
  const playerId = event.playerId;
  const sourceInstanceId = battlefieldSourceInstanceId(battlefieldIndex);
  for (let abilityIndex = 0; abilityIndex < abilities.length; abilityIndex++) {
    const ability = abilities[abilityIndex]!;
    if (event.kind === "cardPlayed" && isTokenEntityId(event.entityId) && !ability.includesTokenPlays) continue;
    if (ability.when !== event.kind || ability.battlefieldUnitPlayed) continue;
    if (!ability.firstMatchingEventEachTurnPerPlayer && !(event.kind === "unitPlayed" && ability.firstPlayEachTurnPerPlayer)) continue;
    const source: BattlefieldTriggerSource = {
      kind: "battlefield",
      index: battlefieldIndex,
      instanceId: sourceInstanceId,
      controllerId: playerId,
    };
    if (!conditionFulfilled(state, ability, source, event)) continue;
    // The first qualifying event spends the window at queue time, even for a later declined "may".
    if (firstPlaySpent(state, playerId, battlefieldIndex, abilityIndex)) continue;
    markFirstPlay(state, playerId, battlefieldIndex, abilityIndex);
    pushTrigger(state, {
      entityId: cardEntityId,
      instanceId: sourceInstanceId,
      abilityIndex,
      controllerId: playerId,
      eventKind: event.kind,
      pending: true,
      eventSourceInstanceId: subjectId,
      eventSourceIsSelf: false,
    });
  }
}

function collectBattlefieldUnitPlayedTriggers(
  state: GameState,
  battlefieldIndex: number,
  cardEntityId: string,
  event: Extract<TriggerEvent, { kind: "unitPlayed" }>,
): void {
  if (event.zone !== "battlefield" || event.battlefieldIndex !== battlefieldIndex) return;
  const source: BattlefieldTriggerSource = {
    kind: "battlefield",
    index: battlefieldIndex,
    instanceId: battlefieldSourceInstanceId(battlefieldIndex),
    controllerId: event.playerId,
  };
  const abilities = getCardDefinition(cardEntityId)?.triggeredAbilities ?? [];
  for (const [abilityIndex, ability] of abilities.entries()) {
    if (ability.battlefieldUnitPlayed !== true || ability.firstPlayEachTurnPerPlayer === true) continue;
    if (!conditionFulfilled(state, ability, source, event)) continue;
    if (alreadyQueued(state, source.instanceId, abilityIndex, undefined, undefined, event.instanceId)) continue;
    pushTrigger(state, {
      entityId: cardEntityId,
      instanceId: source.instanceId,
      abilityIndex,
      controllerId: event.playerId,
      eventKind: event.kind,
      pending: true,
      eventSourceInstanceId: event.instanceId,
      eventSourceIsSelf: false,
    });
  }
}

/**
 * core-20261009 · ogn-290-298 (The Arena's Greatest) — "At the start of each
 * player's first Beginning Phase, that player gains 1 point."
 *
 * The window is per GAME per player: the first Beginning Phase of each player
 * queues the ability once, and the spent mark is written then
 * (`PlayerState.firstBeginningPhaseSpent`, optional, written only here). A
 * Beginning Phase is only ever a Turn Player's, so the event names the Turn Player
 * whose window it is (315.2.a / 383.2.a). The Battlefield is uncontrolled, so the
 * ability's acting player is that Turn Player (190.6.b) and it is queued for that
 * player regardless of `BattlefieldState.controllerId`. Like the First Death
 * walk, this is a dedicated collector: the generic Battlefield walk skips the flag.
 */
function collectBattlefieldFirstBeginningPhaseTriggers(
  state: GameState,
  battlefieldIndex: number,
  cardEntityId: string,
  event: Extract<TriggerEvent, { kind: "beginningPhase" }>,
): boolean {
  const abilities = getCardDefinition(cardEntityId)?.triggeredAbilities ?? [];
  let queued = false;
  const playerId = event.playerId;
  const sourceInstanceId = battlefieldSourceInstanceId(battlefieldIndex);
  for (let abilityIndex = 0; abilityIndex < abilities.length; abilityIndex++) {
    const ability = abilities[abilityIndex]!;
    if (ability.firstBeginningPhaseEachPlayer !== true) continue;
    if ((ability.when as string) !== "beginningPhase") continue;
    // The per-game window for this player is already spent: no second entry (383.3.e.1).
    if (state.players[playerId]!.firstBeginningPhaseSpent === true) continue;
    if (alreadyQueued(state, sourceInstanceId, abilityIndex)) continue;
    queued = true;
    pushTrigger(state, {
      entityId: cardEntityId,
      instanceId: sourceInstanceId,
      abilityIndex,
      // 190.6.b — the Turn Player takes responsibility for an uncontrolled Battlefield ability.
      controllerId: playerId,
      eventKind: "beginningPhase",
      pending: true,
    });
  }
  return queued;
}

/**
 * core-20261009 · unl-205-219 (Abandoned Hall) — "When a player plays a spell, they may give a unit they
 * control here +1 [M] this turn."
 *
 * Why a dedicated collector (and not the generic Battlefield walk):
 *  - The generic walk gates every ability on `source.controllerId === playerId` (383.3.a): the Battlefield's
 *    own controller. "When a player plays a spell" names ANY player, so the gate must not apply.
 *  - The acting player is the player who played the spell (`event.playerId`, 190.6.b / 383.3.a "they"), and
 *    the queue entry's `controllerId` is that player. Each spell is its own event instance, so the per-event
 *    key is the spell's `sourceInstanceId` (383.1.b: a separate play is a separate trigger). There is NO
 *    once-per-turn window: the printed text carries none, so none is modelled.
 *  - The ability is walked ONCE per Battlefield per event, so it cannot queue twice.
 */
function collectBattlefieldSpellPlayedRoutedTriggers(
  state: GameState,
  battlefieldIndex: number,
  cardEntityId: string,
  event: Extract<TriggerEvent, { kind: "spellPlayed" }>,
): void {
  const abilities = getCardDefinition(cardEntityId)?.triggeredAbilities ?? [];
  if (abilities.length === 0) return;
  const sourceInstanceId = battlefieldSourceInstanceId(battlefieldIndex);
  for (let abilityIndex = 0; abilityIndex < abilities.length; abilityIndex++) {
    const ability = abilities[abilityIndex]!;
    if (ability.routeToSpellPlayer !== true) continue;
    if ((ability.when as string) !== "spellPlayed") continue;
    if (!conditionFulfilled(state, ability, { kind: "battlefield", index: battlefieldIndex, instanceId: sourceInstanceId, controllerId: event.playerId }, event)) continue;
    if (alreadyQueued(state, sourceInstanceId, abilityIndex, undefined, undefined, event.sourceInstanceId)) continue;
    pushTrigger(state, {
      entityId: cardEntityId,
      instanceId: sourceInstanceId,
      abilityIndex,
      // The player who played the spell acts ("they"), 190.6.b / 383.3.a.
      controllerId: event.playerId,
      eventKind: "spellPlayed",
      pending: true,
      eventSourceInstanceId: event.sourceInstanceId,
    });
  }
}

/**
 * core-20261009 · unl-212-219 (Frozen Fortress) — "At the start of each player's Beginning Phase, deal 1
 * to each unit here. (This happens before scoring.)"
 *
 * Why a dedicated collector (and not the generic Battlefield walk):
 *  - The generic walk gates `beginningPhase` on `source.controllerId === event.playerId` (383.2.a /
 *    383.3.a: "your" Beginning Phase). Frozen Fortress names no player: every Beginning Phase fulfils it,
 *    so the gate must not apply here.
 *  - The ability is walked ONCE per Battlefield per event (not once per player), so it cannot queue twice.
 *
 * Acting player (190.6.b / 190.6.d): a Controlled Battlefield's ability is controlled by its Controller;
 * while it is Uncontrolled the Turn Player takes responsibility for adding it to the Chain.
 * Turn order: the event fires at the Beginning Step (315.2.a), and its Chain items settle before Scoring
 * (turn.ts), which is what "This happens before scoring." requires.
 */
function collectBattlefieldEveryBeginningPhaseTriggers(
  state: GameState,
  battlefieldIndex: number,
  cardEntityId: string,
  event: Extract<TriggerEvent, { kind: "beginningPhase" }>,
): void {
  const abilities = getCardDefinition(cardEntityId)?.triggeredAbilities ?? [];
  if (abilities.length === 0) return;
  const sourceInstanceId = battlefieldSourceInstanceId(battlefieldIndex);
  const bfController = state.battlefields[battlefieldIndex]?.controllerId ?? null;
  const controllerId = bfController ?? event.playerId;
  for (let abilityIndex = 0; abilityIndex < abilities.length; abilityIndex++) {
    const ability = abilities[abilityIndex]!;
    if (ability.everyBeginningPhase !== true) continue;
    if ((ability.when as string) !== "beginningPhase") continue;
    if (alreadyQueued(state, sourceInstanceId, abilityIndex)) continue;
    pushTrigger(state, {
      entityId: cardEntityId,
      instanceId: sourceInstanceId,
      abilityIndex,
      controllerId,
      eventKind: "beginningPhase",
      pending: true,
    });
  }
}

/** Score abilities on off-board Legends and Spells must declare the zone that collects them. */
function assertNoOffBoardSourcedScoreAbility(state: GameState): void {
  for (const player of state.players) {
    const legendCards = legendZoneCardsOf(player);
    const offBoard: CardInstance[] = [
      ...legendCards,
      ...player.trash.filter((c) => c.cardType === "Spell"),
    ];
    for (const card of offBoard) {
      const abilities = getCardDefinition(card.entityId)?.triggeredAbilities;
      if (!abilities) continue;
      // EVERY Score-shaped ability, whichever method its Condition names.
      // Checking only the FIRST one would let a card whose first Score ability
      // declares `sourceZone: "legendZone"` carry a later UNDECLARED Score
      // ability past the guard — a silent, un-triggerable drop (§十).
      for (let index = 0; index < abilities.length; index++) {
        const ability = abilities[index]!;
        if (ability.when !== "held" && ability.when !== "conquered") continue;
        // 174.2.b / 384.2 — a Legend-zone source that DECLARES itself is walked
        // by collectOffBoardTriggers, so it is not a silent drop.
        if (ability.sourceZone === (legendCards.includes(card) ? "legendZone" : "trash")) {
          continue;
        }
        throw new UnsupportedRule(
          "473.2",
          `${card.entityId} declares a "${ability.when}" Score ability (ability #${index}) from an off-board zone (Legend/Trash), without a matching sourceZone declaration — the trigger would be silently un-triggerable`,
        );
      }
    }
  }
}

// ─── Board location helpers ──────────────────────────────────

/**
 * The board instance with this id, by object identity. Returns undefined as
 * soon as the card left the board (trash / hand / deck) — which is exactly the
 * rule 383.2.c.2 test.
 */
export function findBoardInstance(
  state: GameState,
  instanceId: string,
): CardInstance | undefined {
  for (const player of state.players) {
    const inBase = player.base.find((c) => c.instanceId === instanceId);
    if (inBase) return inBase;
    // 108.3 / 108.3.b: the Champion Zone is Non-Board — not a Board instance.
  }
  for (const bf of state.battlefields) {
    const found = bf.units.find((c) => c.instanceId === instanceId);
    if (found) return found;
    // B7 — 830.1.b.3: Deploy Gear rest at the Battlefield in its own container
    // (types.ts::BattlefieldState.deployGears) and are Board instances.
    const gear = bf.deployGears?.find((c) => c.instanceId === instanceId);
    if (gear) return gear;
  }
  return undefined;
}

/**
 * The CardInstance with this id in ANY zone, by object identity. Used by the
 * "died" trigger path (Round 20 Stream C): the source is in Trash after a
 * death, but it is the SAME object — so its instanceId is the trigger identity
 * even though it is no longer a Board instance.
 *
 * Returns undefined when the object cannot be located at all; callers on the
 * death path fall back to the event snapshot rather than dropping the trigger.
 */
function findInstanceAnywhere(
  state: GameState,
  instanceId: string,
): CardInstance | undefined {
  for (const player of state.players) {
    const zones: CardInstance[][] = [
      player.hand,
      player.mainDeck,
      player.runeDeck,
      player.trash,
      player.banishment,
      player.base,
      player.runeBoard,
      [...legendZoneCardsOf(player)],
    ];
    if (player.championZone) zones.push([player.championZone]);
    for (const zone of zones) {
      const found = zone.find((c) => c.instanceId === instanceId);
      if (found) return found;
    }
  }
  for (const bf of state.battlefields) {
    const found = bf.units.find((c) => c.instanceId === instanceId);
    if (found) return found;
  }
  return undefined;
}

/**
 * Round 20 Stream C — the death SNAPSHOT as a CardInstance, used only when the
 * physical instance can no longer be located. It is derived entirely from the
 * processed `died` event, so the trigger's controller / identity never depend
 * on the live (post-death) object. `zone: "trash"` is the death destination.
 */
function deathSnapshotSource(
  event: Extract<TriggerEvent, { kind: "died" }>,
): CardInstance {
  return {
    instanceId: event.sourceInstanceId,
    entityId: event.entityId,
    ownerId: event.ownerId,
    controllerId: event.playerId,
    zone: "trash",
    battlefieldIndex: event.battlefieldIndex,
    exhausted: false,
    damage: 0,
    modifiers: [],
    buffs: 0,
    hidden: false,
    empowered: false,
    stunned: false,
    cardType: "Unit",
    domains: [],
    energy: null,
    might: null,
    power: null,
    keywords: [],
  };
}

/**
 * Map a board card's physical location to the zone its abilities are active
 * from. Gear at a Battlefield live in the base array with zone "battlefield"
 * (gear.ts location model), so card.zone — never the array — is authoritative.
 */
function cardLocationZone(card: CardInstance): TriggerSourceZone {
  switch (card.zone) {
    case "battlefield": return "battlefield";
    case "base":        return "base";
    // 108.3: the Champion Zone is Non-Board — never an active trigger zone.
    default:            return "none";
  }
}

/** Rule 384.2: a permanent's triggered ability is only evaluated on the Board (108.3: not the Champion Zone). */
function isActiveInZone(zone: TriggerSourceZone): boolean {
  return zone === "base" || zone === "battlefield";
}

/**
 * The rules location a card's abilities are evaluated from.
 *
 * For an ATTACHED Gear this is DERIVED from its bearer (rule 435.4): the gear
 * physically resides in its owner's `base` array (gear.ts location model) and
 * `attachCardToUnit` never mirrors the bearer's location into the gear's own
 * fields, so reading `card.zone`/`card.battlefieldIndex` directly would silently
 * place an attached gear at Base — the presence half of a Score Condition would
 * then never match (a silent miss). Derive through `bearerOf` (435.4) instead.
 *
 * An unattached card — or one whose bearer has left the board (383.2.c.2: a
 * source that left before the event was processed cannot evaluate its
 * Condition) — falls back to its own fields; a location that no longer matches
 * simply does not fulfil the Condition.
 */
function effectiveLocation(
  state: GameState,
  card: CardInstance,
): { zone: TriggerSourceZone; battlefieldIndex?: number } {
  if (card.cardType === "Gear" && card.attachedToInstanceId !== undefined) {
    const bearer = bearerOf(state, card);
    if (bearer) {
      return { zone: cardLocationZone(bearer), battlefieldIndex: bearer.battlefieldIndex };
    }
  }
  return { zone: cardLocationZone(card), battlefieldIndex: card.battlefieldIndex };
}

/**
 * 435.4 / 719.3.a: an attached card changes location with its Top-Most card, and
 * that is NOT a Move of its own. A `moved` event therefore names the bearer,
 * while the ability's source is the attached Gear — the printed Effect Text
 * ("When I move ...", appended to the bearer per 136.2.c) must observe it.
 */
function movingInstanceIdOf(source: CardInstance): string {
  return source.cardType === "Gear" && source.attachedToInstanceId !== undefined
    ? source.attachedToInstanceId
    : source.instanceId;
}

/**
 * All trigger-capable instances currently on the board for a player.
 * Deterministic order: base (in array order), then each battlefield in index
 * order (in array order). A Champion in the Champion Zone is Non-Board
 * (108.3.b) and its abilities are not evaluated until it is played.
 */
function boardInstances(
  state: GameState,
  playerId: PlayerId,
): CardInstance[] {
  // Glowstone G2 / 182: Base storage is OWNER-keyed (056), so a Gear taken by
  // gainControlOfGear sits in its owner's array. The walk reads the CONTROL view
  // (base-control.ts) so the thief sees its triggers. With no control change the
  // result equals players[playerId].base item-for-item (same order, same hash).
  const out: CardInstance[] = [...baseCardsControlledBy(state, playerId)];
  for (const bf of state.battlefields) {
    out.push(...bf.units);
    // B7 — Deploy Gear at a Battlefield is a Board instance (830.1.b.3 keeps
    // it there); its keyword trigger must be detected like any other.
    if (bf.deployGears !== undefined) out.push(...bf.deployGears);
  }
  return out;
}

// ─── Condition evaluation ────────────────────────────────────

/**
 * Evaluate ONE printed triggered ability against ONE event. Returns true only
 * when the condition is FULFILLED (383.2.a). An additional conditional
 * statement immediately after the condition must also be true (383.2.a.1) —
 * `ability.condition` carries it, and is checked here.
 */
/**
 * RELSHAPE-1 — the six relation-variant shapes that are now expressed as
 * event + filter. Their names remain accepted in `when` as thin aliases
 * (`relationTriggerFilter`), and are consumed before the switch below.
 */
type RelationVariantWhen =
  | "opponentScored"
  | "opponentMovedToOtherBattlefield"
  | "opponentUnitPlayed"
  | "youReadyFriendlyUnit"
  | "youReduceEnemyMightHere"
  | "empoweredAnother";

/**
 * RELSHAPE-1 — match ONE processed event against a generic relation/destination
 * filter (383.1 / 383.3.a / 383.4). Pure predicate: no side effects, no RNG.
 * Every fact is read from the event's own snapshot; a fact the event does not
 * carry fails closed rather than being guessed.
 */
function relationFilterFulfilled(
  state: GameState,
  filter: TriggerRelationFilter,
  source: CardInstance | BattlefieldTriggerSource,
  event: TriggerEvent,
): boolean {
  const kinds = typeof filter.event === "string" ? [filter.event] : filter.event;
  if (!(kinds as readonly string[]).includes(event.kind)) return false;
  if (filter.choosingItemType && (event.kind !== "chosen" || event.choosingItemType !== filter.choosingItemType)) return false;
  if (filter.fromZone === "board" && (event.kind !== "zoneTransition" || (event.fromZone !== "base" && event.fromZone !== "battlefield"))) return false;
  const ev = event as {
    kind: string;
    playerId?: PlayerId;
    sourceInstanceId?: string;
    cardType?: string;
    amount?: number;
    zone?: string;
    battlefieldIndex?: number;
    byPlayerId?: PlayerId;
    actorPlayerId?: PlayerId;
  };
  if (filter.minAmount !== undefined && (ev.amount === undefined || ev.amount < filter.minAmount)) {
    return false;
  }
  const subjectType = ev.cardType ?? (event.kind === "moved" ? "Unit" : undefined);
  if (filter.subjectType !== undefined && subjectType !== filter.subjectType) return false;
  if (filter.performedBy !== undefined) {
    // The printed "you" is the chooser for a choice, the applier for an Empower,
    // or the actor for a Ready / Might reduction. Absent ⇒ fail closed.
    const performer =
      event.kind === "chosen" ? event.playerId
        : event.kind === "empowered" ? ev.byPlayerId
          : event.kind === "mightReduced" || event.kind === "becameReady" ? ev.actorPlayerId
            : undefined;
    if (performer === undefined || performer !== source.controllerId) return false;
  }
  const subjectControllerId = event.kind === "chosen" ? event.chosenControllerId : ev.playerId;
  switch (filter.relation) {
    case "self":
      if (ev.sourceInstanceId !== source.instanceId) return false;
      break;
    case "friendly":
      if (subjectControllerId !== source.controllerId) return false;
      break;
    case "opponent":
      if (subjectControllerId === undefined || subjectControllerId === source.controllerId) return false;
      break;
    case "other":
      if (ev.sourceInstanceId === undefined || ev.sourceInstanceId === source.instanceId) return false;
      break;
    case undefined:
      break;
  }
  if (filter.battlefield !== undefined) {
    if ((event.kind !== "chosen" && ev.zone !== "battlefield") || ev.battlefieldIndex === undefined) return false;
    // 435.4 — an attached card is where its bearer is; `effectiveLocation` is
    // the same referent the old `opponentMovedToOtherBattlefield` case used.
    const here = isBattlefieldTriggerSource(source)
      ? { zone: "battlefield", battlefieldIndex: source.index }
      : effectiveLocation(state, source);
    if (filter.battlefield === "sameAsSource") {
      if (here.zone !== "battlefield" || ev.battlefieldIndex !== here.battlefieldIndex) return false;
    } else if (filter.battlefield === "otherThanSource") {
      // "other than mine": the source must itself be at a Battlefield, and the
      // destination must differ from it. No referent → fail closed.
      if (here.zone !== "battlefield" || here.battlefieldIndex === undefined) return false;
      if (here.battlefieldIndex === ev.battlefieldIndex) return false;
    }
  }
  return true;
}

function conditionFulfilled(
  state: GameState,
  def: TriggeredAbilityDefinition,
  source: CardInstance | BattlefieldTriggerSource,
  event: TriggerEvent,
): boolean {
  // Round 25 · Stream D: the combat-end shape has NO generic event producer.
  // Its only producer is the combat finalizer, which places the Finalized
  // Chain Item explicitly (`enqueueCombatEndTrigger`). The post-action event
  // walk must therefore never fulfil it from a look-alike event; returning
  // false here is what keeps the shape from being silently mapped onto
  // "moved"/"conquered"/… (fail closed, never misfire).
  // Round 44 · Stream A: the switch is widened to the frozen `when`
  // vocabulary (see KnownTriggerWhen) so the three new branches below are
  // type-checked; the runtime value of `def.when` is unchanged.
  const when = (event.kind === def.additionalSelfEvent ? event.kind : def.when) as KnownTriggerWhen;
  if (when === COMBAT_END_TRIGGER_WHEN) return false;
  // R86: the combat-won shape is produced only by enqueueCombatWonTriggers.
  if ((when as string) === (COMBAT_WON_TRIGGER_WHEN as string)) return false;
  // RELSHAPE-1 — ONE generic matcher for every event + relation/destination
  // filter (383.1 / 383.3.a / 383.4). An explicit `filter` is authoritative;
  // the six legacy relation-variant `when` names resolve to the identical
  // filter through `relationTriggerFilter`, so both spellings are byte-equal.
  // For a routed Battlefield window, the source carries the event player's controller perspective.
  const relationFilter = def.filter ?? relationTriggerFilter(when);
  if (event.kind === "defend" && event.unitsOnly && (relationFilter || isBattlefieldTriggerSource(source))) return false;
  if (relationFilter !== undefined) {
    if (isBattlefieldTriggerSource(source) && !def.firstMatchingEventEachTurnPerPlayer) return false;
    if (event.kind === "zoneTransition" && event.sourceInstanceId === source.instanceId && source !== event.departureSource) return false;
    if (!relationFilterFulfilled(state, relationFilter, source, event)) return false;
    if (def.condition && !def.condition(state, source as CardInstance, event)) return false;
    return true;
  }
  if (when === "showdownBegan") {
    if (event.kind !== when || !(event.beginnings ?? ["showdown"]).includes(def.beginning ?? "showdown")) return false;
    if (isBattlefieldTriggerSource(source)) {
      if (source.index !== event.battlefieldIndex) return false;
    } else {
      if (!isUnitInstance(source) || source.hidden) return false;
      const location = effectiveLocation(state, source);
      if (location.zone !== "battlefield" || location.battlefieldIndex !== event.battlefieldIndex) return false;
    }
    return !def.condition || def.condition(state, source as CardInstance, event);
  }
  // The relation-variant names were consumed above; the switch's own cases for
  // them are unreachable fallbacks kept only to satisfy the exhaustive union.
  // R2 · 473.2.a / 473.2.b — a Battlefield source is fulfilled only by a Score
  // at that Battlefield, performed by its controller. It has no CardInstance,
  // so no other Condition (played / moved / died / …) can name it.
  if (isBattlefieldTriggerSource(source)) {
    // Battlefield Unit Died — "When a unit dies here" (383.2.a / 473.2). The
    // source is the Battlefield itself, so it is fulfilled by a Unit whose
    // death snapshot (zoneAtDeath / battlefieldIndex, 383.3.a) is THIS
    // Battlefield. The controller and friend/enemy halves are the ability's own
    // `condition`, read from `event.playerId`, exactly as for a Unit source.
    if (when === "unitDied") {
      if (event.kind !== "unitDied") return false;
      if (event.zoneAtDeath !== "battlefield" || event.battlefieldIndex !== source.index) return false;
      if (def.condition && !def.condition(state, source as unknown as CardInstance, event)) return false;
      return true;
    }

    // Battlefield source has no CardInstance, so the origin is the event's
    // `from` snapshot (421) at THIS Battlefield index.
    if (when === "moved") {
      if (event.kind !== "moved" || event.cardType === "Gear") return false;
      if (event.from.zone !== "battlefield" || event.from.battlefieldIndex !== source.index) {
        return false;
      }
      if (def.nthTimeThisTurn !== undefined) {
        throw new UnsupportedRule("383.2.a", "Nth-time Move Condition on a Battlefield-sourced ability is not supported");
      }
      if (def.condition && !def.condition(state, source as unknown as CardInstance, event)) return false;
      return true;
    }
    // S1 item 5 — "At the start of your Beginning Phase" (315.2.a) on a
    // Battlefield. The Battlefield's controller must be the Turn Player whose
    // Beginning Phase the event names (383.2.a / 383.3.a); the opponent's
    // Beginning Phase does not fulfil it. Walked per-controller by
    // collectTriggeredAbilities, so no second controller test is needed here.
    if (when === "beginningPhase" || when === "spellPlayed") {
      if (event.kind !== when) return false;
      if (source.controllerId !== event.playerId) return false;
      if (def.condition && !def.condition(state, source as unknown as CardInstance, event)) return false;
      return true;
    }
    // Star Spring — "The first time a player plays a non-token unit here each
    // turn" (383.2.a / 383.3.a). The Battlefield is the source, so the Unit's
    // play must name THIS Battlefield (383.4.a: "plays a unit here") and the
    // played Unit must be a card, not a token (185.1). The per-player
    // once-per-turn window is NOT decided here: `collectBattlefieldFirstMatchingTriggers`
    // owns it, because the acting player is the PLAYING player, not the
    // Battlefield's controller.
    if (when === "unitPlayed") {
      if (event.kind !== "unitPlayed") return false;
      if (event.zone !== "battlefield" || event.battlefieldIndex !== source.index) return false;
      if (isTokenEntityId(event.entityId)) return false;
      if (def.condition && !def.condition(state, source as unknown as CardInstance, event)) return false;
      return true;
    }
    if (when === "cardPlayed" && def.firstMatchingEventEachTurnPerPlayer) {
      return event.kind === "cardPlayed" && event.battlefieldIndex === source.index &&
        (!def.condition || def.condition(state, source as unknown as CardInstance, event));
    }
    if (when !== "held" && when !== "conquered" && when !== "defend") return false;
    if (event.kind !== when) return false;
    // 473.2.a / 473.2.b: "at the Battlefield that Scored".
    if (source.index !== event.battlefieldIndex) return false;
    // 383.4.c.2.b / 383.4.d.2.b: the Score is performed by the controller.
    if (source.controllerId !== event.playerId) return false;
    // B1b-second — 383.2.a.1: a Battlefield-sourced Score trigger also honours
    // its extra conditional statement ("When you hold here, if …"). A
    // Battlefield has no CardInstance, so the condition reads the controller
    // from `event.playerId` (the scorer = the source's controller) and must not
    // read CardInstance-only fields off `source` (which is the synthetic
    // BattlefieldTriggerSource; the double cast only satisfies the condition's
    // CardInstance-shaped `source` parameter).
    if (def.condition && !def.condition(state, source as unknown as CardInstance, event)) return false;
    return true;
  }
  switch (when) {
    case "played":
      // 383.4.a: the condition includes the permanent being played.
      if (event.kind !== "played") return false;
      if (event.sourceInstanceId !== source.instanceId) return false;
      break;
    case "moved":
      // 383.1: "When I move" — any completed Move of the source.
      if (event.kind !== "moved") return false;
      if (event.sourceInstanceId !== movingInstanceIdOf(source)) return false;
      // 383.2.a: "The Nth time I move in a turn" — only the Move whose ordinal
      // (snapshotted at THIS Move) is exactly N fulfils the Condition.
      if (def.nthTimeThisTurn !== undefined && event.moveOrdinal !== def.nthTimeThisTurn) return false;
      break;
    case "movedToBattlefield":
      // Narrower legacy shape: only a Move that arrives at a Battlefield.
      if (event.kind !== "moved") return false;
      if (event.sourceInstanceId !== movingInstanceIdOf(source)) return false;
      if (event.zone !== "battlefield") return false;
      break;
    case "attacked":
      // 383.4.e.2: the Condition is fulfilled when THIS Unit gains the
      // Attacker designation. One designation = one event (383.4.e.2.a).
      if (event.kind !== "attacked") return false;
      if (event.sourceInstanceId !== source.instanceId) return false;
      break;
    case "youMoveEnemyUnit": {
      // Blast Cone (unl-133-219) — "When you move an enemy unit". Source-OTHER (a Gear).
      // 383.3.a: "you" is the performing player (the actor), never the moved Unit's controller.
      if (event.kind !== "moved" || event.cardType === "Gear") return false;
      if (event.actorPlayerId === undefined) return false; // fail closed: actor not threaded
      if (event.actorPlayerId !== source.controllerId) return false;
      // "an enemy unit": the moved Unit is controlled by the other player at the Move.
      if (event.playerId === source.controllerId) return false;
      break;
    }
    case "friendlyUnitAttackedHere": {

      // (Demacian Standard). Source-OTHER: the source must be at the SAME
      // Battlefield and controlled by the attacking player's side; the event's
      // own instance is never the source (a Unit can also be the source, but
      // its own attack is the printed `attacked` shape above).
      if (event.kind !== "attacked") return false;
      if (event.sourceInstanceId === source.instanceId) return false;
      if (source.controllerId !== event.playerId) return false;
      const location = effectiveLocation(state, source);
      if (location.zone !== "battlefield") return false;
      if (location.battlefieldIndex !== event.battlefieldIndex) return false;
      break;
    }
    case "enemyUnitAttacksYourBattlefield": {
      // LEGEND-20 — 383.4.e.2: the attacker is an ENEMY Unit (playerId = the attacking controller)
      // and the Battlefield it attacks is one the source's controller controls at the trigger pass.
      // A null/unowned Battlefield is not "a battlefield you control" → no trigger (fail closed).
      if (event.kind !== "attacked") return false;
      if (event.playerId === source.controllerId) return false;
      const attackedBattlefield = state.battlefields[event.battlefieldIndex];
      if (attackedBattlefield === undefined || attackedBattlefield.controllerId !== source.controllerId) return false;
      break;
    }
    case "mainPhase":
      if (event.kind !== "mainPhase" || event.playerId !== source.controllerId) return false;
      break;
    case "beginningPhase":
      if (event.kind !== "beginningPhase") return false;
      break;
    case "held":
      // 383.4.d / 383.4.d.2 / 473.2.b: the Condition is "a Unit being present
      // at a Battlefield during the Beginning phase when a player scores
      // Victory Points from Holding". Two halves, both required:
      if (event.kind !== "held") return false;
      // (a) 383.4.d.2 / 383.4.d.2.a — the source is PRESENT at the Battlefield
      // that Scored. Presence is a location fact, not an identity match: the
      // card must be sitting at that very battlefieldIndex now. The location is
      // DERIVED (effectiveLocation): an attached Gear's bearer is its location
      // per 435.4 — its own zone field stays "base" (same rule the `conquered`
      // branch below already applies).
      //

      // (174.2.b/384.2), not a Battlefield permanent; its "held" ability is
      // fulfilled by the Score itself and has no battlefield presence to check.
      if (def.sourceZone !== "legendZone") {
        const heldLocation = effectiveLocation(state, source);
        if (heldLocation.zone !== "battlefield") return false;
        if (heldLocation.battlefieldIndex !== event.battlefieldIndex) return false;
      }
      // (b) 383.4.d.2.b — an ability that references the player Holding
      // triggers for the player who CONTROLS the source, so control must match
      // the player that performed the Hold.
      if (source.controllerId !== event.playerId) return false;
      break;
    case "conquered":
      // 473.2.a / 383.4.c: the Conquer half of 473.2 — the field-for-field
      // mirror of the `held` branch above. Two halves, both required:
      if (event.kind !== "conquered") return false;
      // (a) 383.4.c.2.a — the source is PRESENT at the Battlefield that Scored.
      // Presence is a location fact, not an identity match: the card must be
      // sitting at that very battlefieldIndex now (383.2.c.2: a source that
      // left before the event was processed cannot evaluate its Condition).
      // The location is DERIVED (effectiveLocation): an attached Gear's bearer
      // is its location per 435.4 — its own zone field stays "base".

      // Battlefield permanent, so only the controller half applies.
      if (def.sourceZone === undefined) {
        const location = effectiveLocation(state, source);
        if (location.zone !== "battlefield") return false;
        if (location.battlefieldIndex !== event.battlefieldIndex) return false;
      }
      // (b) 383.4.c.2.b — an ability that references the player that Conquered
      // triggers for the player who CONTROLS the source, so control must match
      // the player that performed the Conquer.
      if (source.controllerId !== event.playerId) return false;
      break;
    case "defend": {
      if (event.kind !== "defend") return false;
      if (!isUnitInstance(source) || source.hidden) return false;
      if (event.defenderObjectKeys && (source.boardObjectKey === undefined ||
          event.defenderObjectKeys[source.instanceId] !== source.boardObjectKey)) return false;
      if (source.controllerId !== event.playerId) return false;
      const location = effectiveLocation(state, source);
      if (
        location.zone !== "battlefield" ||
        location.battlefieldIndex !== event.battlefieldIndex
      ) return false;
      break;
    }
    case "died":
      // Round 20 Stream C — [Deathknell] ("When I die"). The Condition is
      // fulfilled by THIS instance dying: one death event = one trigger
      // opportunity (383.1.b). The controller is taken from the event's death
      // snapshot by the detection pass, not from the (post-death) object.
      if (event.kind !== "died") return false;
      if (event.sourceInstanceId !== source.instanceId) return false;
      break;
    case "discarding":
      // Round 44 · Stream A — "When you discard one or more cards" (423.1.b).
      // The event is the aggregated completed INSTRUCTION; the controller of
      // the ability's source must be the player who discarded ("you").
      // `count` is guaranteed >= 1 by the producer (zero cards emit nothing).
      if (event.kind !== "discarding") return false;
      if (source.controllerId !== event.playerId) return false;
      break;
    case "discarded":
      // Discarded Trigger — source-SELF: the discarded card must be this
      // ability's own source. The controller check is done at queue time from
      // the event snapshot (383.3.a), not against the Trash instance.
      if (event.kind !== "discarded") return false;
      if (event.sourceInstanceId !== source.instanceId) return false;
      break;
    case "becomesMighty":
      // Round 44 · Stream A — "When a unit you control becomes [Mighty]"
      // (5+ effective Might). The ability's source stays in play (383.2.c.1,
      // enforced by the board walk); the EVENT names the Unit that crossed,
      // so the condition is simply "that Unit is controlled by the same
      // player as this source" (383.4-style control match).
      if (event.kind !== "becomesMighty") return false;
      if ((def.mightThreshold ?? MIGHTY_THRESHOLD) !== (event.mightThreshold ?? MIGHTY_THRESHOLD)) return false;
      if (event.playerId !== source.controllerId) return false;
      break;
    case "endOfTurn":
      // Round 44 · Stream A — "At the end of your turn". CONTRACT ONLY: WP-B
      // supplies the producer; the match is frozen here so WP-B needs no
      // engine change. "your" = the controller of the ability's source.
      if (event.kind !== "endOfTurn") return false;
      if (event.playerId !== source.controllerId) return false;
      if (def.unlessSourceConqueredThisTurn && state.players.some(player => player.turnLedger?.conqueringUnits?.includes(source.instanceId))) return false;
      break;
    case "unitPlayed":
      // R48 — "When you play ... another <type>" (383.4.a): "you" = the
      // controller of the ability's source. The type/identity filter (e.g.
      // "another Dragon") is the ability's own `condition` (383.2.a.1).
      if (event.kind !== "unitPlayed") return false;
      if (event.playerId !== source.controllerId) return false;
      break;
    case "opponentUnitPlayed":
      // VEX — "When an OPPONENT plays a unit" (383.4.a / 383.3.a): inverse of
      // the `unitPlayed` shape. The event subject is the opponent's controller;
      // "while I'm at a battlefield" is the ability's own `condition`.
      if (event.kind !== "unitPlayed") return false;
      if (event.playerId === source.controllerId) return false;
      break;
    case "opponentMovedToOtherBattlefield": {
      // Volibear - Imposing (ogn-158-298). 383.1/383.3.a: "an opponent" is the
      // moved Unit's controller at the Move (event.playerId). "(Bases are not
      // battlefield.)": only a Battlefield destination can satisfy it (144).
      if (event.kind !== "moved") return false;
      if (event.playerId === source.controllerId) return false;
      if (event.zone !== "battlefield" || event.battlefieldIndex === undefined) return false;
      // "other than mine": the source must itself be at a Battlefield, and the
      // destination must differ from it. No referent → fail closed.
      const here = effectiveLocation(state, source);
      if (here.zone !== "battlefield" || here.battlefieldIndex === undefined) return false;
      if (here.battlefieldIndex === event.battlefieldIndex) return false;
      break;
    }
    case "opponentScored":
      // Sumpworks Map — "When an opponent scores" (470.1). A Score is either
      // half of 473.2 (Conquer 473.2.a / Hold 473.2.b); the shared `held` /
      // `conquered` events name the scoring player. The printed Condition
      // names ONLY the scorer, so — unlike the `held`/`conquered` branches
      // above — there is no battlefield-presence half: the Gear observes from
      // wherever it is active. One Score = one event (473.2.c), so one Gear
      // fires at most once per Score; several Gears each carry their own
      // ability and each fire once.
      if (event.kind !== "held" && event.kind !== "conquered") return false;
      if (event.playerId === source.controllerId) return false;
      break;
    case "cardPlayed":
      // P1 — any completed play, any type. No controller or type filter here:
      // the ability's own `condition` decides "you" / "an opponent" / "a
      // Spell" (383.2.a.1). Source-self is NOT excluded: a card may read its
      // own play, exactly as the event names the played instance.
      if (event.kind !== "cardPlayed") return false;
      if (isTokenEntityId(event.entityId) && !def.includesTokenPlays) return false;
      break;
    case "activationPaid":
      // LEGEND-19 — "When you play ... an activated ability with Energy cost N or more": the event is the paid
      // activation. "you" (the controller) and the printed-cost threshold are the ability's own `condition`.
      if (event.kind !== "activationPaid") return false;
      break;
    case "runeRecycled":
      // LEGEND-19 — "When you recycle a rune": a Rune was recycled. The controller filter (the rune's
      // owner) and any Domain/Exhausted filter are the ability's own `condition` (383.2.a.1).
      if (event.kind !== "runeRecycled") return false;
      break;
    case "spellPlayed":
      // P1 — a Spell was played (same no-filter contract as "cardPlayed").
      if (event.kind !== "spellPlayed") return false;
      break;
    case "unitDied":
      // B4 · E10 — "When ANOTHER unit dies". Two halves, both required:
      if (event.kind !== "unitDied") return false;
      // (a) "another": the subject must not be this ability's own source. A
      // source that died is in Trash and never reaches this walk at all
      // (383.2.c.2), but the test is stated explicitly so a future
      // non-Board walk cannot silently produce a self-trigger. The self case
      // belongs to the "died" shape, never this one.
      if (event.sourceInstanceId === source.instanceId) return false;
      // (b) NO controller test here, deliberately. The printed text is
      // "when another unit dies" — it carries no "you", so which deaths
      // qualify ("a unit you control", "an enemy unit", "a unit at a
      // battlefield") is the ability's own `condition` (383.2.a.1), which
      // reads the event's death SNAPSHOT (`event.playerId` is the
      // controller AT DEATH, 383.3.a) rather than the live object.
      // Requiring the deceased's controller to equal the source's here would
      // silently narrow every such ability to friendly deaths and make an
      // "enemy unit dies" text unrepresentable.
      break;
    case "gearDied":
      // Gear Died — "When another gear dies" shape, source-OTHER like
      // `unitDied`. (a) the subject must not be this ability's own source (a
      // Gear that died is in Trash and never walked, 383.2.c.2; the test is
      // explicit so a non-Board walk cannot self-trigger). (b) no controller
      // test here: "a friendly gear" / "an enemy gear" / "a gear at a
      // battlefield" is the ability's own `condition` (383.2.a.1), reading the
      // death SNAPSHOT (`event.playerId` = controller at death, 383.3.a).
      if (event.kind !== "gearDied") return false;
      if (event.sourceInstanceId === source.instanceId) return false;
      break;
    case "banished":
      // R84 — "When this is banished" (428.1/428.2). Source-SELF shape, the
      // exact mirror of `died`: the subject must be this ability's own source
      // instance. The controller is the event's banish snapshot (383.3.a) and
      // is applied by the detection pass, never re-read from the live card
      // (which the 124.1 reset has already rewritten).
      if (event.kind !== "banished") return false;
      if (event.sourceInstanceId !== source.instanceId) return false;
      break;
    case "becameExhausted":
      if (event.kind !== "becameExhausted") return false;
      if (def.subject === "otherFriendlyUnit") {
        if (event.cardType !== "Unit" || event.sourceInstanceId === source.instanceId || event.playerId !== source.controllerId) return false;
      } else if (event.sourceInstanceId !== source.instanceId) return false;
      break;
    case "exhaustOccurrence":
      if (event.kind !== when) return false;
      break;
    case "attached":
      if (event.kind !== "attached" || event.bearerInstanceId !== source.instanceId) return false;
      break;
    case "becameReady":
    case "youReadyFriendlyUnit":
      // R87 — "When I become ready" (415.3): source-SELF, the mirror image of
      // `becameExhausted`. Only an exhausted→ready transition produces the
      // event (an already-Ready subject never reaches the producer), and the
      // source is still on the Board (383.2.c.1, enforced by the board walk).
      if (event.kind !== "becameReady") return false;
      if (when === "youReadyFriendlyUnit") {
        if (event.actorPlayerId !== source.controllerId || event.playerId !== source.controllerId || event.cardType !== "Unit") return false;
        break;
      }
      if (event.sourceInstanceId !== source.instanceId) return false;
      break;
    case "youReduceEnemyMightHere":
      if (event.kind !== "mightReduced" || event.amount < 1 || event.actorPlayerId !== source.controllerId ||
          event.playerId === source.controllerId || source.zone !== "battlefield" || event.zone !== "battlefield" ||
          event.battlefieldIndex !== source.battlefieldIndex) return false;
      break;
    case "cardsDrawn":
      // DRAW-ORDINAL — 414.1: "When you draw your Nth card each turn": the draw group must contain this
      // player's Nth card of the turn (before < N <= after). A missing count (fact unread) fails closed.
      if (event.kind !== "cardsDrawn" || event.playerId !== source.controllerId) return false;
      if (def.drawnNthThisTurn !== undefined) {
        const nth = def.drawnNthThisTurn;
        if (event.turnDrawCountBefore === undefined || event.turnDrawCountAfter === undefined) return false;
        if (!(event.turnDrawCountBefore < nth && nth <= event.turnDrawCountAfter)) return false;
      }
      break;
    case "cardsRecycled":
    case "soloCombat":
      if (event.kind !== when || event.playerId !== source.controllerId) return false;
      break;
    case "chosen":
      // Irelia - Fervent — "When you choose me" (355.7, Targeted): source-SELF. The chosen subject must be
      // this ability's own source, and the player who made the choice must be the source's controller
      // ("you"). An opponent's choice of her (Deflect's cost is paid, the choice is theirs) does not match.
      if (event.kind !== "chosen") return false;
      if (event.playerId !== source.controllerId) return false;
      if (event.sourceInstanceId !== source.instanceId) return false;
      break;
    case "becameStunned":
      // R87 — "When I become stunned" (424.1): source-SELF. 423.1.a.1 makes
      // re-stunning a no-op, so the producer emits at most one event per
      // Stun, and the source is still on the Board (383.2.c.1).
      if (event.kind !== "becameStunned") return false;
      if (event.sourceInstanceId !== source.instanceId) return false;
      break;
    case "stunInflicted":
      // S1 — "When you Stun an enemy unit" (424.1): source-OTHER. The stunner
      // snapshot must name THIS source's controller, and the subject must be a
      // different Unit. A stun whose applier was not supplied (undefined) never
      // matches (fail closed — the applier is never guessed).
      if (event.kind !== "becameStunned") return false;
      if (event.stunnedByPlayerId === undefined) return false;
      if (event.stunnedByPlayerId !== source.controllerId) return false;
      // "an ENEMY unit": the stunned Unit's controller must not be the source's
      // controller (the event's playerId is the controller at the transition, 383.3.a).
      if (event.playerId === source.controllerId) return false;
      if (event.sourceInstanceId === source.instanceId) return false;
      break;
    case "empowered":
      // S1 — "When I am empowered" (442 / 443.1.a): source-SELF.
      if (event.kind !== "empowered") return false;
      if (event.sourceInstanceId !== source.instanceId) return false;
      break;
    case "empoweredAnother":
      // S1 — "When you empower a unit": source-OTHER. The Empower must have been
      // performed by this source's controller (byPlayerId snapshot, 383.3.a);
      // an unknown performer never matches. The subject is a different object.
      if (event.kind !== "empowered") return false;
      if (event.byPlayerId === undefined) return false;
      if (event.byPlayerId !== source.controllerId) return false;
      if (event.sourceInstanceId === source.instanceId) return false;
      break;
    case "buffSpent":
      if (event.kind !== "buffSpent" || event.playerId !== source.controllerId) return false;
      break;
    case "buffed":
      // S1 — "When you buff a friendly unit" (427.1.b). The buff must have been
      // performed by this source's controller, and the buffed Unit must be a
      // friendly one (subject controller === source controller). The shape does
      // NOT exclude the source itself: printed "buff a friendly unit" includes
      // self. "another" semantics, where printed, belong in the card's condition.
      if (event.kind !== "buffed") return false;
      if (event.byPlayerId === undefined) return false;
      if (event.byPlayerId !== source.controllerId) return false;
      if (event.playerId !== source.controllerId) return false;
      break;
    case "zoneTransition":
      // R85 — source-OTHER shape: the subject must be a different card. A
      // card that moves itself never fulfils its own ability (no recursion).
      if (event.kind !== "zoneTransition") return false;
      if (event.sourceInstanceId === source.instanceId) return false;
      break;
    case "reflexive":
      return false;
    case "cardHidden":
      if (event.kind !== "cardHidden" || event.playerId !== source.controllerId) return false;
      break;
    default: {
      // Exhaustive: an unknown `when` is never treated as "does not trigger".
      const never: never = when;
      throw new UnsupportedTriggerCondition(
        source.entityId,
        0,
        `unknown trigger condition ${JSON.stringify(never)}`,
      );
    }
  }
  // 383.2.a.1: the extra conditional statement is part of the Trigger
  // Condition, not the Effect — if it is false the Condition is not fulfilled.
  // The processed `event` is passed as an optional third argument so a
  // condition can read event-carried facts (e.g. 467.2.c.4 excess damage).
  // Existing conditions ignore it — the extra parameter is additive, so there
  // is zero behaviour change for every definition that does not use it.
  if (def.condition && !def.condition(state, source, event)) return false;
  return true;
}

// ─── Queue primitives ────────────────────────────────────────

/**
 * The Pending trigger entries, or an empty array.
 *
 * The `triggerQueue` field is DELETED when it would be empty: a state that has
 * no outstanding trigger must serialize exactly as it did before this system
 * existed, which is what keeps every golden replay hash identical.
 */
export function triggerQueueOf(state: GameState): TriggerQueueEntry[] {
  return state.triggerQueue ?? [];
}

function isEndingTrigger(entry: TriggerQueueEntry): boolean {
  return entry.eventKind === "endOfTurn" || entry.delayedEffect?.when === "endOfTurn";
}

export function nextTriggerChoices(state: GameState): TriggerQueueEntry[] {
  const pending = triggerQueueOf(state).filter(entry => entry.pending);
  const first = pending[0];
  if (!first || first.awaitingKillPayment || state.pendingTriggerCost) return [];
  if (state.chain.at(-1)?.triggeredPredictWindow === "open") return [];
  let simultaneous = [first];
  if (state.phase === "ending" && isEndingTrigger(first)) {
    simultaneous = pending.filter(isEndingTrigger);
  } else if (first.simultaneousGroup !== undefined) {
    simultaneous = pending.filter(entry => entry.simultaneousGroup === first.simultaneousGroup);
  }
  const controller = simultaneous.find(entry => entry.controllerId === state.turnPlayerId)?.controllerId ?? first.controllerId;
  return simultaneous.filter(entry => entry.controllerId === controller);
}

function pushTrigger(state: GameState, entry: TriggerQueueEntry, boardSource?: CardInstance): void {
  if (boardSource && referencesBoardSelf(entry.entityId, triggeredAbilitiesOf(entry.entityId)?.[entry.abilityIndex]?.effects)) {
    entry.sourceObjectKey = boardSource.boardObjectKey ??= `chain-${state.chainItemIdCounter}`;
  }
  if (!state.triggerQueue) state.triggerQueue = [];
  state.triggerQueue.push(entry);
}

export function createReflexiveTrigger({ item }: Pick<ResolveContext, "item">, abilityIndex: number, referents: readonly string[] = [], burnedCard?: TriggerQueueEntry["burnedCard"]): void {
  const entityId = chainItemRulesEntityId(item);
  const ability = triggeredAbilitiesOf(entityId)?.[abilityIndex];
  if (ability?.when !== "reflexive") {
    throw new UnsupportedRule("388", `${entityId} has no reflexive ability at index ${abilityIndex}`);
  }
  (item.createdReflexiveTriggers ??= []).push({
    entityId, abilityIndex, instanceId: item.instanceId, controllerId: item.controllerId,
    ...(referencesBoardSelf(entityId, ability.effects) && { sourceObjectKey: item.triggerSourceObjectKey ?? item.activatedSourceObjectKey }),
    eventKind: "reflexive", pending: true, reflexiveReferents: [...referents],
    ...(burnedCard && { burnedCard }),
  });
}

export function releaseReflexiveTriggers(state: GameState, creator: ChainItem): void {
  if (!creator.createdReflexiveTriggers) return;
  for (const entry of creator.createdReflexiveTriggers) {
    if (triggeredAbilitiesOf(entry.entityId)?.[entry.abilityIndex]?.sourceZone === "trash") {
      const source = trashSourceInstance(state, entry.controllerId, entry.instanceId);
      if (!creator.card || !source || creator.card.zone !== "trash") continue;
      entry.sourceObjectKey = String(source.trashEntrySeq ?? 0);
    }
    pushTrigger(state, entry);
  }
  delete creator.createdReflexiveTriggers;
}

/**
 * M2 — the extra-trigger sources (`CardDefinition.extraTriggers`) currently on
 * the Board, all players, as location snapshots. Unit / Gear only (a Battlefield
 * or Legend never declares one); a facedown card (811.1.c.1) has no active
 * ability (384.2).
 */
function extraSourcesOnBoard(state: GameState): ExtraTriggerSourceSnapshot[] {
  const out: ExtraTriggerSourceSnapshot[] = [];
  // Defensive: legacy test fixtures may omit players / battlefields.
  if (!Array.isArray(state?.players) || !Array.isArray(state.battlefields)) return out;
  // `boardInstances` also lists every Battlefield card (either player's), so a
  // card is visited once per player — dedupe by instance.
  const seen = new Set<string>();
  for (const [index, player] of state.players.entries()) {
    // A fixture player without `id` is addressed by array index.
    const playerId = (player?.id ?? index) as PlayerId;
    if (state.players[playerId] === undefined) continue;
    for (const card of boardInstances(state, playerId)) {
      if (seen.has(card.instanceId)) continue;
      seen.add(card.instanceId);
      if (card.cardType !== "Unit" && card.cardType !== "Gear") continue;
      if (card.hidden) continue;
      const multipliers = rulesTextSources(state, card).filter(id => getCardDefinition(id)?.extraTriggers?.length);
      if (!multipliers.length) continue;
      const location = effectiveLocation(state, card);
      if (location.zone !== "base" && location.zone !== "battlefield") continue;
      for (const rulesId of multipliers) out.push({
        instanceId: card.instanceId,
        entityId: card.entityId,
        ...(rulesId !== card.entityId && { rulesEntityId: rulesId }),
        controllerId: card.controllerId,
        zone: location.zone,
        ...(location.zone === "battlefield" && location.battlefieldIndex !== undefined
          ? { battlefieldIndex: location.battlefieldIndex }
          : {}),
      });
    }
  }
  return out;
}

/**
 * Returns `undefined` when there is none, so no death record gains a field.
 */
function snapshotExtraSourcesForDeathBatch(state: GameState): ExtraTriggerSourceSnapshot[] | undefined {
  const sources = extraSourcesOnBoard(state);
  return sources.length > 0 ? sources : undefined;
}
registerDeathBatchSnapshotter(snapshotExtraSourcesForDeathBatch);


/**
 * M2 — "Your <conquer|hold|deathknell> effects trigger an additional time."
 * How many EXTRA copies of `entry` (an ability just fulfilled by `event`) the
 *  - D1/O2: sources ACCUMULATE — N sources = original + N copies; copies never
 *    multiply again (383.3: each additional time is one extra item).
 *  - D2: a Deathknell's sources come from the death BATCH snapshot
 *    (`event.extraSources`, see `noteExtraSourcesForDeathBatch`), never from
 *    the Board after collection (383.2.c.2 / 383.2.c.3 / 808.1.d.2).
 *  - O1: Battlefield- and Legend-sourced Conquer/Hold effects count too
 *    (383.4.c.2.b / 383.4.d.2.b: abilities that reference the Scoring player).
 *    Conquer/Hold sources are read from the live Board (no batch concept).
 *    rule text: 383.3.e.1 gives no explicit answer for "additional time" vs
 *    once-each-turn; the conservative reading (the additional trigger would be
 *    a second performance) is kept.
 *  - O5: Deathknell = a printed `keyword: "deathknell"` ability, including a
 *    token Bomb (187.12) and a granted binding captured at death.
 *  - D3/O6: the copy keeps the original event snapshot (Condition not
 *    re-evaluated); targets / may / cost are decided per copy at finalization.
 * "here" = the source's location equals where the event happened (conquer/hold:
 * the Scored Battlefield; deathknell: where the permanent died, Base included).
 * "Your / friendly": the source's controller must be the entry's controller.
 */
function extraTriggerCount(
  state: GameState,
  entry: TriggerQueueEntry,
  ability: Pick<TriggeredAbilityDefinition, "keyword" | "onceEachTurn">,
  event: TriggerEvent,
): number {
  if (entry.tokenGrantedAbilityId !== undefined || typeof entry.triggerKeyword === "string") return 0;
  if (ability.onceEachTurn) return 0;
  let kind: "conquer" | "hold" | "deathknell";
  let eventZone: "base" | "battlefield" | undefined;
  let eventBattlefield: number | undefined;
  let sources: readonly ExtraTriggerSourceSnapshot[];
  if (event.kind === "conquered" || event.kind === "held") {
    kind = event.kind === "conquered" ? "conquer" : "hold";
    eventZone = "battlefield";
    eventBattlefield = event.battlefieldIndex;
    sources = extraSourcesOnBoard(state);
  } else if (event.kind === "died" && ability.keyword === "deathknell") {
    kind = "deathknell";
    eventZone = event.zoneAtDeath;
    eventBattlefield = event.zoneAtDeath === "battlefield" ? event.battlefieldIndex : undefined;
    sources = event.extraSources ?? [];
  } else {
    return 0;
  }
  let count = 0;
  for (const source of sources) {
    if (source.controllerId !== entry.controllerId) continue;
    const declared = getCardDefinition(source.rulesEntityId ?? source.entityId)?.extraTriggers;
    if (declared === undefined) continue;
    for (const extra of declared) {
      if (extra.kind !== kind) continue;
      if (extra.scope === "here") {
        if (eventZone === undefined || source.zone !== eventZone) continue;
        if (eventZone === "battlefield" && source.battlefieldIndex !== eventBattlefield) continue;
      }
      count++;
    }
  }
  return count;
}

/**
 * M2 — push `entry`, then one independent COPY per extra trigger (O6: same
 * event snapshot / condition; targets are chosen per copy at finalization.
 * O7: copies carry `extraOrdinal`, so the 383.1.b dedupe never absorbs them).
 */
function pushTriggerWithExtras(
  state: GameState,
  entry: TriggerQueueEntry,
  ability: Partial<TriggeredAbilityDefinition>,
  event: TriggerEvent,
  namedActivation = false,
  boardSource?: CardInstance,
): void {
  // 359.3.f.3: capture condition referents before queueing or copying the
  // ability. The same seam covers Board, Legend and Battlefield sources.
  if (ability.effects?.some(effect => effect.op === "move" && effect.destination === "eventLocation")) {
    if (event.kind === "moved" && event.zone === "base") entry.chosenMoveDestination = "base";
    else if ("battlefieldIndex" in event && event.battlefieldIndex !== undefined) entry.chosenMoveDestination = event.battlefieldIndex;
  }
  if (event.kind === "moved" && ability.captureMoveOrigin === true) {
    entry.eventMoveOrigin = event.from.zone === "base" ? "base" : event.from.battlefieldIndex;
  }
  if (ability.captureEventBattlefield && "battlefieldIndex" in event && event.battlefieldIndex !== undefined) {
    entry.eventBattlefieldIndex = event.battlefieldIndex;
    if (ability.captureEventBattlefield === "identity") entry.eventBattlefieldEntityId = state.battlefields[event.battlefieldIndex]!.cardEntityId;
  }
  if (ability.captureEventSource && "sourceInstanceId" in event) entry.eventSourceInstanceId = event.sourceInstanceId;
  if ((event.kind === "unitPlayed" || event.kind === "played") && ability.capturePaymentReceipt) entry.paymentReceipt = event.paymentReceipt ?? [];
  if (event.kind === "conquered" && event.excessAssigned !== undefined) entry.excessAssigned = event.excessAssigned;
  if (event.kind === "attached") entry.attachment = event;
  if (event.batchOrdinal !== undefined && (event.kind === "cardsRecycled" || event.kind === "cardsDrawn" || event.kind === "mightReduced" ||
      event.kind === "soloCombat" || (ability.captureEventSource && (event.kind === "gearDied" || event.kind === "becameReady")))) {
    entry.eventOrdinal = event.batchOrdinal;
  }
  pushTrigger(state, entry, boardSource);
  if (namedActivation) return;
  const extras = extraTriggerCount(state, entry, ability, event);
  for (let ordinal = 1; ordinal <= extras; ordinal++) {
    pushTrigger(state, { ...structuredClone(entry), extraOrdinal: ordinal });
  }
}

function removeTriggerAt(state: GameState, index: number): void {
  const queue = state.triggerQueue;
  if (!queue) return;
  queue.splice(index, 1);
  if (queue.length === 0) delete state.triggerQueue;
}

// ─── Performance limits (383.3.e) ────────────────────────────

function performanceKey(entityId: string, instanceId: string, abilityIndex: number, effectTextSourceId?: string): string {
  return `${entityId}@${instanceId}#${abilityIndex}${effectTextSourceId ? `@${effectTextSourceId}` : ""}`;
}

/**
 * First Death per Turn (Black Rose Sanctum) — ledger key for ONE player's ONE
 * window at ONE Battlefield in the current turn.
 *
 * It lives in the SAME `triggerPerformances` record as `performanceKey` so no
 * GameState field is added; the `~` separators make the two key families
 * disjoint (a `CardEntity.entityId` can never contain `@`, `#` or `~`).
 * The turn number is part of the key even though the ledger is cleared each
 * turn: a stale mark from a checkpoint/restore cannot then be read as this
 * turn's.
 */
function firstDeathKey(
  turn: number,
  playerId: PlayerId,
  battlefieldIndex: number,
  abilityIndex: number,
): string {
  return `~firstDeath@t${turn}~p${playerId}~bf${battlefieldIndex}~a${abilityIndex}`;
}

function firstDeathSpent(
  state: GameState,
  playerId: PlayerId,
  battlefieldIndex: number,
  abilityIndex: number,
): boolean {
  return (
    (state.triggerPerformances?.[
      firstDeathKey(state.turnCount, playerId, battlefieldIndex, abilityIndex)
    ] ?? 0) > 0
  );
}

function markFirstDeath(
  state: GameState,
  playerId: PlayerId,
  battlefieldIndex: number,
  abilityIndex: number,
  effectTextSourceId?: string,
): void {
  if (!state.triggerPerformances) state.triggerPerformances = {};
  const key = firstDeathKey(state.turnCount, playerId, battlefieldIndex, abilityIndex);
  state.triggerPerformances[key] = (state.triggerPerformances[key] ?? 0) + 1;
}

/**
 * First Play per Turn (Star Spring) — ledger key for ONE player's ONE play
 * window at ONE Battlefield in the current turn. Same `triggerPerformances`
 * record and `~` separator discipline as `firstDeathKey`; the `firstPlay`
 * family is disjoint from `firstDeath` so the two never share a window.
 */
function firstPlayKey(
  turn: number,
  playerId: PlayerId,
  battlefieldIndex: number,
  abilityIndex: number,
): string {
  return `~firstPlay@t${turn}~p${playerId}~bf${battlefieldIndex}~a${abilityIndex}`;
}

function firstPlaySpent(
  state: GameState,
  playerId: PlayerId,
  battlefieldIndex: number,
  abilityIndex: number,
): boolean {
  return (
    (state.triggerPerformances?.[
      firstPlayKey(state.turnCount, playerId, battlefieldIndex, abilityIndex)
    ] ?? 0) > 0
  );
}

function markFirstPlay(
  state: GameState,
  playerId: PlayerId,
  battlefieldIndex: number,
  abilityIndex: number,
  effectTextSourceId?: string,
): void {
  if (!state.triggerPerformances) state.triggerPerformances = {};
  const key = firstPlayKey(state.turnCount, playerId, battlefieldIndex, abilityIndex);
  state.triggerPerformances[key] = (state.triggerPerformances[key] ?? 0) + 1;
}

function triggerOpportunitySpent(
  state: GameState,
  entityId: string,
  instanceId: string,
  abilityIndex: number,
  effectTextSourceId?: string,
): boolean {
  return state.triggerPerformances?.[performanceKey(entityId, instanceId, abilityIndex, effectTextSourceId)] !== undefined;
}

/** Record one performance of an ability this turn (383.3.e.1). */
export function recordTriggerPerformance(
  state: GameState,
  entityId: string,
  instanceId: string,
  abilityIndex: number,
  effectTextSourceId?: string,
): void {
  if (!state.triggerPerformances) state.triggerPerformances = {};
  const key = performanceKey(entityId, instanceId, abilityIndex, effectTextSourceId);
  state.triggerPerformances[key] = (state.triggerPerformances[key] ?? 0) + 1;
}

/**
 * Clear the per-turn performance ledger (317.2: all "this turn" effects expire
 * in the Ending Phase's Expiration Step).
 */
export function clearTriggerPerformances(state: GameState): void {
  delete state.triggerPerformances;
  // 383.2.a / 317.2 — the Nth-time Move count is a "this turn" tally.
  delete state.movesThisTurn;
  // 820 / 317.2 — a Temporal Portal Repeat grant lasts only this turn.
  for (const pl of Object.values(state.players ?? {})) delete pl.pendingRepeatGrant;
}

function firstCardPlayKey(state: GameState, playerId: PlayerId): string {
  return `~firstCardPlay@t${state.turnCount}~p${playerId}`;
}

/** core-20261009: 383.2.a / 420.4 — record the occurrence even without an active observer. */
function observeFirstCardPlay(state: GameState, event: Extract<TriggerEvent, { kind: "cardPlayed" }>): boolean {
  if (isTokenEntityId(event.entityId)) return false;
  // Only completed plays emit cardPlayed (420.4.a); countered / aborted plays
  // never reach this point. Finalization order and physical card IDs cannot
  // identify this occurrence: reactions may finish first and Flow reuses IDs.
  const observations = state.triggerPerformances ??= {};
  const sequenceKey = `~completedCardPlaySequence@t${state.turnCount}`;
  const sequence = (observations[sequenceKey] ?? 0) + 1;
  observations[sequenceKey] = sequence;
  event.completedPlaySequence = sequence;
  // (turn, sequence) identifies the completed event. Bind the player's first
  // window to it even when no source can observe it. End Phase clears both.
  const key = firstCardPlayKey(state, event.playerId);
  observations[key] ??= sequence;
  return observations[key] === sequence;
}

function coalescesOccurrences(ability: TriggeredAbilityDefinition): boolean {
  return ability.onceEachTurn === true || ability.nthTimeThisTurn !== undefined ||
    ability.when === FRIENDLY_UNIT_ATTACKED_HERE_TRIGGER_WHEN;
}

function alreadyQueued(
  state: GameState,
  source: string | Pick<TriggerQueueEntry, "instanceId" | "effectTextSourceId">,
  abilityIndex: number,
  tokenGrantedAbilityId?: string,
  triggerKeyword?: TriggerQueueEntry["triggerKeyword"],
  eventSourceInstanceId?: string,
  // M2 — an extra-trigger COPY is its own entry (never swallowed by the 383.1.b
  // dedupe, O7). Every existing caller omits it, so it matches only originals
  // (which never carry `extraOrdinal`) exactly as before.
  extraOrdinal?: number,
  // LEGEND-11 · 473.2.b — a `held` event's instance is the Battlefield Held (472: one Hold per
  // Battlefield per turn). Two Holds of two Battlefields are two Score events, so an ability
  // of one source must not be swallowed by the other. Written only by the Legend-sourced walk
  // for `held`; the entry's `eventBattlefieldIndex` (already serialized) is the key, so no new
  // hashed field is introduced.
  eventBattlefieldIndex?: number,
): boolean {
  return triggerQueueOf(state).some(
    (e) =>
      e.instanceId === (typeof source === "string" ? source : source.instanceId) &&
      e.effectTextSourceId === (typeof source === "string" ? undefined : source.effectTextSourceId) &&
      e.extraOrdinal === extraOrdinal &&
      // Event-instance key (383.1.b exception is Nth-time-only): when given,
      // entries produced by a DIFFERENT event instance are distinct triggers.
      (eventSourceInstanceId === undefined || e.eventSourceInstanceId === eventSourceInstanceId) &&
      (eventBattlefieldIndex === undefined || e.eventBattlefieldIndex === eventBattlefieldIndex) &&
      e.abilityIndex === abilityIndex &&
      e.tokenGrantedAbilityId === tokenGrantedAbilityId &&
      e.triggerKeyword === triggerKeyword,
  );
}

// ─── Detection ───────────────────────────────────────────────

/**
 * Round 20 Stream C — detect [Deathknell] abilities for ONE processed death.
 *
 * Split out of the board walk because the source is in Trash by now: 383.2.c.2
 * ("cannot evaluate if the source leaves the zone") is the ordinary case, but
 * a "when I die" Condition is precisely a departure from the Board, so the
 * ability is evaluated from the DEATH SNAPSHOT carried by the event.
 *
 * One death event yields at most one trigger per printed ability (383.1.b /
 * alreadyQueued). The queue entry's `controllerId` is the snapshot controller,
 * so a control change before death belongs to the last controller (383.3.a),
 * and a card already sitting in Trash (no death event) never reaches here.
 */
function queueDiedTriggers(
  state: GameState,
  event: Extract<TriggerEvent, { kind: "died" }>,
): void {
  const rulesId = event.copiedRulesEntityId ?? event.entityId;
  const abilities = triggeredAbilitiesOf(rulesId) ?? [];
  if (!abilities.length && !event.appendedAbilities?.length) return;
  // Identity comes from the event snapshot. The physical instance (in Trash)
  // is preferred only as a richer condition input; the controller is ALWAYS
  // the event's snapshot, never the object's current field.
  const source = findInstanceAnywhere(state, event.sourceInstanceId)
    ?? deathSnapshotSource(event);
  // A token-body ability ("here" at death, 187.12) needs where it died; a
  // card definition that declares `targetsAtDeath` (R85 batch10 Mournful
  // Spirit) needs the same snapshot. The field is written ONLY for those
  // abilities so every pre-existing card entry serializes unchanged.
  const needsDeathLocation = isTokenTriggerEntity(rulesId) ||
    abilities.some((ability) => ability.targetsAtDeath !== undefined);
  const deathLocation: DeathLocation = event.zoneAtDeath === "battlefield"
    ? { zone: "battlefield", battlefieldIndex: event.battlefieldIndex }
    : { zone: "base" };

  for (let abilityIndex = 0; abilityIndex < abilities.length; abilityIndex++) {
    const ability = abilities[abilityIndex]!;
    if (ability.when !== "died" || ability.appendedToBearer) continue;
    // 383.3.e.1: the per-turn performance limit may already be spent.
    if (ability.onceEachTurn &&
        triggerOpportunitySpent(state, rulesId, event.sourceInstanceId, abilityIndex)) {
      continue;
    }
    if (!conditionFulfilled(state, ability, source, event)) continue;
    // 383.1.b: one trigger per simultaneous fulfillment.
    if (alreadyQueued(state, event.sourceInstanceId, abilityIndex)) continue;

    pushTriggerWithExtras(state, {
      entityId: rulesId,
      instanceId: event.sourceInstanceId,
      abilityIndex,
      // 383.3.a: the controller of the ability's source AT THE TIME IT DIED.
      controllerId: event.playerId,
      eventKind: "died",
      pending: true,
      ...(needsDeathLocation && { deathLocation }),
    }, ability, event);
  }
  for (const binding of event.appendedAbilities ?? []) {
    const ability = triggeredAbilitiesOf(binding.entityId)![binding.abilityIndex]!;
    if (ability.onceEachTurn && (triggerOpportunitySpent(state, binding.entityId, binding.instanceId, binding.abilityIndex, binding.effectTextSourceId) ||
        alreadyQueued(state, binding, binding.abilityIndex))) continue;
    pushTriggerWithExtras(state, {
      ...binding, bearerInstanceId: event.sourceInstanceId, controllerId: event.playerId,
      eventKind: "died", pending: true, deathLocation,
    }, ability, event);
  }
}

function grantedTriggeredAbilities(card: CardInstance): readonly TokenGrantedAbility[] {
  return grantedAbilitiesOfToken(card).filter(
    (ability) => ability.kind === "triggered",
  );
}

/**
 * R84 — detect "When this is banished" abilities for ONE processed banish.
 *
 * Split out of the board walk for the same reason as `queueDiedTriggers`: the
 * source has left its active zone (383.2.c.2) AND the 124.1/124.2 reset has
 * already rewritten the live object's controller/statuses, so the ability is
 * evaluated from the `BanishRecord` SNAPSHOT carried by the event. The queued
 * entry's `controllerId` is that snapshot controller (383.3.a).
 *
 * One banish event yields at most one trigger per printed ability (383.1.b /
 * alreadyQueued). A card that was never banished produces no event at all.
 */
/**
 * Discarded Trigger — queue "When I am discarded" for the discarded card.
 *
 * 383.3.a: the controller is the event's discard-time snapshot. The instance is
 * looked up in Trash; a missing instance fails closed (no trigger) rather than
 * inventing a source. One discard → one event → at most one trigger per ability
 * (383.1.b, via `alreadyQueued`).
 */
function queueDiscardedTriggers(
  state: GameState,
  event: Extract<TriggerEvent, { kind: "discarded" }>,
): void {
  const abilities = triggeredAbilitiesOf(event.entityId);
  if (!abilities) return;
  const source = findInstanceAnywhere(state, event.sourceInstanceId);
  if (source === undefined) return;

  for (let abilityIndex = 0; abilityIndex < abilities.length; abilityIndex++) {
    const ability = abilities[abilityIndex]!;
    if (ability.when !== DISCARDED_TRIGGER_WHEN) continue;
    // 383.3.e.1: the per-turn performance limit may already be spent.
    if (ability.onceEachTurn &&
        triggerOpportunitySpent(state, event.entityId, event.sourceInstanceId, abilityIndex)) {
      continue;
    }
    if (!conditionFulfilled(state, ability, source, event)) continue;
    // 383.1.b: one trigger per simultaneous fulfillment.
    if (alreadyQueued(state, event.sourceInstanceId, abilityIndex)) continue;

    pushTrigger(state, {
      entityId: event.entityId,
      instanceId: event.sourceInstanceId,
      abilityIndex,
      // 383.3.a: the controller at the moment of the discard (pre-reset).
      controllerId: event.playerId,
      eventKind: "discarded",
      pending: true,
    });
  }
}

function queueBanishedTriggers(
  state: GameState,
  event: Extract<TriggerEvent, { kind: "banished" }>,
): void {
  const rulesId = event.copiedRulesEntityId ?? event.entityId;
  const abilities = triggeredAbilitiesOf(rulesId);
  if (!abilities) return;
  // Identity and control come from the event snapshot. The physical instance
  // (now in Banishment, already reset) is only ever a richer condition input.
  const source = findInstanceAnywhere(state, event.sourceInstanceId)
    ?? banishedSnapshotSource(event);

  for (let abilityIndex = 0; abilityIndex < abilities.length; abilityIndex++) {
    const ability = abilities[abilityIndex]!;
    if (ability.when !== BANISHED_TRIGGER_WHEN) continue;
    // 383.3.e.1: the per-turn performance limit may already be spent.
    if (ability.onceEachTurn &&
        triggerOpportunitySpent(state, rulesId, event.sourceInstanceId, abilityIndex)) {
      continue;
    }
    if (!conditionFulfilled(state, ability, source, event)) continue;
    // 383.1.b: one trigger per simultaneous fulfillment.
    if (alreadyQueued(state, event.sourceInstanceId, abilityIndex)) continue;

    pushTrigger(state, {
      entityId: rulesId,
      instanceId: event.sourceInstanceId,
      abilityIndex,
      // 383.3.a: the controller of the ability's source AT THE TIME IT WAS
      // BANISHED (the 124.1 reset would otherwise report the owner).
      controllerId: event.playerId,
      eventKind: "banished",
      pending: true,
    });
  }
}

/**
 * R84 — the banish SNAPSHOT as a CardInstance, used only when the physical
 * instance can no longer be located. `zone: "banishment"` is the destination;
 * every other field is what the `BanishRecord` knows, which is exactly what a
 * banish-triggered Condition may read (383.3.a snapshot discipline).
 */
function banishedSnapshotSource(
  event: Extract<TriggerEvent, { kind: "banished" }>,
): CardInstance {
  return {
    instanceId: event.sourceInstanceId,
    entityId: event.entityId,
    ownerId: event.ownerId,
    controllerId: event.playerId,
    zone: "banishment",
    battlefieldIndex: undefined,
    exhausted: false,
    damage: 0,
    modifiers: [],
    buffs: 0,
    hidden: false,
    empowered: false,
    stunned: false,
    cardType: "Unit",
    domains: [],
    energy: null,
    might: null,
    power: null,
    keywords: [],
  };
}

/**
 * 184.3 / 187.11 — evaluate a token body's triggered ability against ONE
 * processed event. A token has no CardDefinition, so the condition is the
 * descriptor's named timing (`"attacked"`) plus the identity/controller checks
 * every Attack Trigger needs (383.4.e.2 / 383.3.a).
 */
function tokenGrantedConditionFulfilled(
  card: CardInstance,
  ability: TokenGrantedAbility,
  event: TriggerEvent,
): boolean {
  if (ability.timing === "attacked") {
    if (event.kind !== "attacked") return false;
    // 383.4.e.2: the SOURCE itself must have gained the designation.
    if (event.sourceInstanceId !== card.instanceId) return false;
    // 383.3.a: the trigger belongs to the controller of that source.
    if (event.playerId !== card.controllerId) return false;
    return true;
  }
  // Only the attack timing has a producer in this slice. An unrecognised
  // timing is inert data, never silently mapped onto another event.
  return false;
}

/**
 * The target pool a token body's triggered ability requires, expressed in the
 * SAME `TargetSpec` shape registered abilities use. The descriptor carries
 * only serializable data (no closures), so the predicate is built here; it
 * reads the trigger CONTROLLER's trash ("your trash", 108.2) and the printed
 * card-type restriction.
 */
function tokenTriggerTargetSpecs(
  ability: TokenGrantedAbility,
): readonly TriggerTargetSpec[] {
  const target = ability.triggerTarget;
  if (target === undefined) return [];
  return [
    {
      description: target.description,
      countMin: target.countMin,
      countMax: target.countMax,
      sourceZones: [...target.sourceZones],
      ...(target.cardTypes === undefined
        ? {}
        : { cardTypes: [...target.cardTypes] }),
      isValid: (state, instanceId, _chosen, controllerId) => {
        const zones = target.sourceZones;
        if (zones.includes("trash")) {
          const card = state.players[controllerId].trash.find(
            (candidate) => candidate.instanceId === instanceId,
          );
          if (card === undefined || card.zone !== "trash") return false;
          if (
            target.cardTypes !== undefined &&
            !(target.cardTypes as readonly string[]).includes(card.cardType)
          ) {
            return false;
          }
          return true;
        }
        return false;
      },
    },
  ];
}

/**
 * The ability specification behind a Pending trigger entry, for BOTH card
 * definitions and token-instance granted abilities. Shared by `getLegalActions`
 * (enumeration), `validateFinalizeTriggerAction` (legality) and
 * `finalizeTrigger` (application) so the three surfaces can never diverge.
 *
 * Returns undefined when the source/ability cannot be located — callers on the
 * card path keep their historical fail-loud behaviour, while a token source
 * that left the Board is a 383.2.c.2 removal (the finalizer handles it).
 */
export interface TriggerAbilitySpecification {
  onFinalize?: TriggeredAbilityDefinition["onFinalize"];
  optional: boolean;
  targets: readonly TriggerTargetSpec[];
  text: string;
  tokenGrantedAbilityId?: string;
  /** B7 — set when this entry is a TRIGGERED KEYWORD (830/831). */
  triggerKeyword?: TriggerQueueEntry["triggerKeyword"];
  /**
   * R85 — 355.10.b / 355.10.d: playing this ability requires choosing ONE
   * Battlefield as a LOCATION choice (not a target). The choice travels in
   * `finalizeTrigger.battlefieldIndex` and lands on
   * `ChainItem.battlefieldChoice`. Absent/false ⇒ no such choice.
   */
  requiresBattlefieldChoice?: boolean;
  battlefieldChoiceAllowed?: TriggeredAbilityDefinition["battlefieldChoiceAllowed"];
  /** 355.4 — the Move this ability performs needs a Move Destination chosen while playing it (see TriggeredAbilityDefinition). */
  requiresMoveDestination?: boolean;
  /** R85 — 403.2: the declared choose-one modes (absent ⇒ no mode choice). */
  modes?: readonly string[];
  /** R85 — per-mode once-per-turn memory (see CardDefinition.modeOncePerTurn). */
  modeOncePerTurn?: boolean;
  /** 403.1.b.1 — cost within the instruction, paid at finalization (absent ⇒ none). */
  costWithinInstruction?: TriggeredAbilityDefinition["costWithinInstruction"];
  /**
   * P0-1 — the ability's text is a declarative `effects` list (card-effects-spec.ts).
   * Its chosen group may be variable-count ("up to N" / several), so the trigger
   * path enforces distinct targets for it (355.9). Absent on every other ability.
   */
  declarativeEffects?: true;
}

function captureShadowCloneTrashTarget(state: GameState, item: ChainItem): void {
  const target = trashSourceInstance(state, item.controllerId, item.targetInstanceIds[0]!);
  if (!target) throw new Error("Shadow Clone's chosen unit has left its controller's trash");
  if (target.trashEntrySeq === undefined) {
    state.trashEntryCounter = (state.trashEntryCounter ?? 0) + 1;
    target.trashEntrySeq = state.trashEntryCounter;
  }
  item.targetTrashEntrySeq = target.trashEntrySeq;
}

export function triggerAbilitySpecForEntry(
  state: GameState,
  entry: { entityId: string; instanceId: string; abilityIndex: number; tokenGrantedAbilityId?: string; triggerKeyword?: TriggerQueueEntry["triggerKeyword"]; deathLocation?: DeathLocation; delayedEffect?: DelayedEffectRecord },
): TriggerAbilitySpecification | undefined {
  if (entry.delayedEffect !== undefined) {
    return delayedEffectSpec(entry.delayedEffect);
  }
  // B7 — a TRIGGERED KEYWORD has no CardDefinition entry, so its spec is
  // derived from the rule text and the LIVE board (831.1.d's "an enemy unit
  // here"). Built per entry so the source instance travels in the closure;
  // `isValid` stays the single legality authority (355.9).
  if (entry.triggerKeyword !== undefined) {
    if (typeof entry.triggerKeyword === "object" && entry.triggerKeyword.kind === "hunt") {
      return { optional: false, targets: [], text: `823.1 — Gain ${entry.triggerKeyword.value} XP.`, triggerKeyword: entry.triggerKeyword };
    }
    const card = findBoardInstance(state, entry.instanceId);
    // 383.2.c.2: the source left the Board before finalization.
    if (card === undefined) return undefined;
    if (entry.triggerKeyword === "disarm") {
      const sourceInstanceId = entry.instanceId;
      return {
        optional: false,
        targets: [
          {
            description: "an enemy unit here",
            countMin: 1,
            countMax: 1,
            // 831.1.d: "here" = the source's own Battlefield, and only an
            // ENEMY unit qualifies. The location half is a printed
            // restriction, so the pool is narrowed to battlefield Units and
            // `isValid` enforces the controller/source-Battlefield halves.
            sourceZones: ["battlefield"],
            isValid: (s, instanceId, _chosen, controllerId) => {
              const src = findBoardInstance(s, sourceInstanceId);
              if (!src || src.zone !== "battlefield" || src.battlefieldIndex === undefined) return false;
              const bf = s.battlefields[src.battlefieldIndex];
              if (!bf) return false;
              const unit = bf.units.find((candidate) => candidate.instanceId === instanceId);
              // 355.9.a.3: a facedown card is not a Unit.
              return unit !== undefined && !unit.hidden && unit.controllerId !== controllerId;
            },
          },
        ],
        text: "831.1.d — When I attack, give an enemy unit here -X [M] this turn.",
        triggerKeyword: "disarm",
      };
    }
    // 817.1.b — "When this is played, predict." on a GRANTED Vision (not a printed one).
    if (entry.triggerKeyword === "vision") {
      return { optional: false, targets: [], text: "817.1.b — When this is played, predict.", triggerKeyword: "vision" };
    }
    // 830.1.b — "When an opponent holds here, kill this." No choice.
    return {
      optional: false,
      targets: [],
      text: "830.1.b — When an opponent holds here, kill this.",
      triggerKeyword: "deploy",
    };
  }
  if (entry.tokenGrantedAbilityId !== undefined) {
    const card = findBoardInstance(state, entry.instanceId);
    const ability = card && grantedAbilitiesOfToken(card).find(
      (candidate) => candidate.abilityId === entry.tokenGrantedAbilityId,
    );
    if (ability === undefined || ability.kind !== "triggered") return undefined;
    return {
      optional: ability.optional === true,
      targets: tokenTriggerTargetSpecs(ability),
      onFinalize: ability.runtime === "shadow-clone-attack" ? captureShadowCloneTrashTarget : undefined,
      text: ability.text,
      tokenGrantedAbilityId: ability.abilityId,
    };
  }
  const ability = triggeredAbilitiesOf(entry.entityId)?.[entry.abilityIndex];
  if (ability === undefined) return undefined;
  // A target pool that depends on where the source died ("here") is built
  // from the entry's death snapshot. This covers token bodies (187.12 Bomb)
  // AND card definitions that declare `targetsAtDeath` (R85 batch10 Mournful
  // Spirit). Without a snapshot the pool cannot be stated, so refuse (loud).
  const deathTargets = ability.targetsAtDeath;
  if (deathTargets !== undefined) {
    if (entry.deathLocation === undefined) return undefined;
    return {
      optional: ability.optional === true,
      targets: deathTargets(entry.deathLocation),
      text: ability.ruleBasis,
    };
  }
  return {
    optional: ability.optional === true,
    targets: ability.targets ?? [],
    text: ability.ruleBasis,
    // R85 — absent on every pre-R85 ability, so the spec is unchanged for them.
    ...(ability.requiresBattlefieldChoice === true ? { requiresBattlefieldChoice: true } : {}),
    ...(ability.battlefieldChoiceAllowed && { battlefieldChoiceAllowed: ability.battlefieldChoiceAllowed }),
    // 355.4 — absent on every ability without a Move Destination choice, so the spec is unchanged for them.
    ...(ability.requiresMoveDestination === true ? { requiresMoveDestination: true } : {}),
    // R85 — 403.2: absent on every pre-R85 ability, so the spec is unchanged for them.
    ...(ability.modes === undefined ? {} : { modes: ability.modes }),

    // or enumeration/validation would silently re-widen the declared modes.
    ...(ability.availableModes === undefined
      ? {}
      : { availableModes: ability.availableModes }),
    ...(ability.modeOncePerTurn === true ? { modeOncePerTurn: true } : {}),
    // 403.1.b.1 — absent on every ability without an in-instruction cost.
    ...(ability.costWithinInstruction === undefined ? {} : { costWithinInstruction: ability.costWithinInstruction }),
    ...(ability.effects === undefined ? {} : { declarativeEffects: true as const }),
  };
}

/**
 * Check the game state for triggered abilities whose condition the processed
 * events fulfilled, and append them to state.triggerQueue as PENDING entries
 * (rule 402.1: a triggered ability is added as a Pending Chain Item).
 *
 * Ordering of the produced queue (383.3.d / 383.3.d.1): starting with the TURN
 * PLAYER and proceeding in Turn Order, each player's simultaneously triggered
 * abilities remain available for that player's ordering election.
 *
 */
/**
 * 303.2.a / 383.3.d.1 — simultaneous token-body deaths (Bombs) are queued in
 * Turn Order. Only the token-body `died` events are reordered, and only among
 * their own slots, so every other event keeps its position and queue order.
 */
function orderSimultaneousTokenDeaths(
  events: readonly TriggerEvent[],
  playerOrder: readonly PlayerId[],
): readonly TriggerEvent[] {
  const slots: number[] = [];
  const deaths: TriggerEvent[] = [];
  events.forEach((event, index) => {
    if (event.kind === "died" && isTokenTriggerEntity(event.copiedRulesEntityId ?? event.entityId)) {
      slots.push(index);
      deaths.push(event);
    }
  });
  if (deaths.length < 2) return events;
  const rank = (playerId: PlayerId): number => playerOrder.indexOf(playerId);
  const sorted = [...deaths].sort((a, b) => rank(a.playerId) - rank(b.playerId));
  const out = [...events];
  slots.forEach((slot, k) => {
    out[slot] = sorted[k]!;
  });
  return out;
}

export function collectTriggeredAbilities(
  state: GameState,
  events: readonly TriggerEvent[],
): void {
  collectOccurrences(state, events, false);
}

export function activateUnitScoreEffectsHere(state: GameState, battlefieldIndex: number, kind: "held" | "conquered"): void {
  const controllers = new Set(state.battlefields[battlefieldIndex]!.units.map(unit => unit.controllerId));
  for (const playerId of controllers) {
    collectOccurrences(state, [{ kind, playerId, zone: "battlefield", battlefieldIndex }], true);
  }
}

function collectOccurrences(state: GameState, events: readonly TriggerEvent[], namedActivation: boolean): void {
  if (events.length === 0) return;

  // Player order: Turn Player first, then Turn Order (383.3.d.1).
  const turnPlayer = state.turnPlayerId;
  const playerOrder: PlayerId[] = [turnPlayer, nextInTurnOrder(turnPlayer)];

  const grouped = new Map<CardInstance, Set<string>>();
  const combatDeaths = new Set(events.flatMap(event => event.kind === "unitDied" && event.deathCause === "combat-damage" ? [event.sourceInstanceId] : []));
  const boundaries: { start: number; occurrence: string }[] = [];
  for (const [index, processed] of orderSimultaneousTokenDeaths(events, playerOrder).entries()) {
    const event = namedActivation ? processed : { ...processed, batchOrdinal: index + 1 };
    let occurrence = String(index);
    if (event.kind === "played" || event.kind === "cardPlayed" || event.kind === "spellPlayed" || event.kind === "unitPlayed") {
      occurrence = `play:${event.kind === "unitPlayed" ? event.instanceId : event.sourceInstanceId}`;
    } else if (event.kind === "attacked" || event.kind === "defend" || event.kind === "soloCombat") {
      occurrence = `designation:${event.battlefieldIndex}`;
    } else if (event.kind === "died" || event.kind === "unitDied") {
      occurrence = combatDeaths.has(event.sourceInstanceId) ? "combat-damage" : `death:${event.sourceInstanceId}`;
    }
    boundaries.push({ start: triggerQueueOf(state).length, occurrence });
    // core-20261009: 383.2.a.1 / 384.2 — first-card history precedes the Board
    // scan; a source entering later cannot claim a replay as the first event.
    if (event.kind === "cardPlayed") event.firstCardOfTurn = observeFirstCardPlay(state, event);
    if (event.kind === "unitPlayed" || event.kind === "conquered" || event.kind === "held") {
      const responses = namedActivation ? snapshotTurnEventResponses(state, event) : event.delayedResponses;
      for (const response of responses ?? []) queueDelayedEffect(state, response);
    }
    // A death event is evaluated against its snapshot, not the board walk: its
    // source has already left the Board (Round 20 Stream C).
    if (event.kind === "died") {
      queueDiedTriggers(state, event);
      continue;
    }
    // Discarded Trigger — the source is in Trash, so it is evaluated directly
    // (383.2.c.2), never through the Board walk.
    if (event.kind === "discarded") {
      queueDiscardedTriggers(state, event);
      continue;
    }
    // R84 — a banish is likewise a source-SELF event: the subject has already
    // left its zone (383.2.c.2) and the 124.1 reset rewrote its live fields,
    // so it is evaluated from the BanishRecord snapshot, never the board walk.
    if (event.kind === "banished") {
      queueBanishedTriggers(state, event);
      continue;
    }
    // First Death per Turn — the window belongs to the DYING player, so this
    // walks every Battlefield regardless of who controls it (the per-player
    // walk below is keyed by the source's controller and cannot express it).
    if (event.kind === "unitDied") {
      for (const bf of state.battlefields) {
        collectBattlefieldFirstDeathTriggers(state, bf.index, bf.cardEntityId, event);
      }
    }
    // Play and choice windows belong to the event player at the matching Battlefield.
    if (event.kind === "unitPlayed" || event.kind === "chosen" || event.kind === "cardPlayed") {
      for (const bf of state.battlefields) {
        collectBattlefieldFirstMatchingTriggers(state, bf.index, bf.cardEntityId, event);
        if (event.kind === "unitPlayed") collectBattlefieldUnitPlayedTriggers(state, bf.index, bf.cardEntityId, event);
      }
    }
    // core-20261009 · ogn-290-298 — first Beginning Phase of each player, every Battlefield (190.6.b).
    if (event.kind === "beginningPhase") {
      let queuedFirstPhase = false;
      for (const bf of state.battlefields) {
        if (collectBattlefieldFirstBeginningPhaseTriggers(state, bf.index, bf.cardEntityId, event)) queuedFirstPhase = true;
        collectBattlefieldEveryBeginningPhaseTriggers(state, bf.index, bf.cardEntityId, event);
      }
      if (queuedFirstPhase) state.players[event.playerId].firstBeginningPhaseSpent = true;
    }
    // Bandle Scouts' Academy — "When you hide a card here" (811.1.b): the Battlefield is the source.
    if (event.kind === "cardHidden") {
      for (const bf of state.battlefields) {
        collectBattlefieldCardHiddenTriggers(state, bf.index, bf.cardEntityId, event);
      }
    }
    // Rippers Bay — "When a unit here is returned to a player's hand" (056.2); acting player is the owner.
    if (event.kind === "zoneTransition") {
      const source = event.departureSource;
      if (source) {
        const entityId = source.copiedRulesEntityId ?? source.entityId;
        for (const [abilityIndex, ability] of (triggeredAbilitiesOf(entityId) ?? []).entries()) {
          if (!observesOwnBoardExit(ability) || !conditionFulfilled(state, ability, source, event)) continue;
          pushTriggerWithExtras(state, {
            entityId, instanceId: source.instanceId, abilityIndex, controllerId: event.playerId,
            eventKind: event.kind, pending: true, eventSourceInstanceId: source.instanceId, eventSourceIsSelf: true,
          }, ability, event);
        }
      }
      for (const bf of state.battlefields) {
        collectBattlefieldUnitReturnedTriggers(state, bf.index, bf.cardEntityId, event);
      }
    }
    // core-20261009 · unl-205-219 — "When a player plays a spell" routed to the player who played it.
    if (event.kind === "spellPlayed") {
      for (const bf of state.battlefields) {
        collectBattlefieldSpellPlayedRoutedTriggers(state, bf.index, bf.cardEntityId, event);
      }
    }
    for (const playerId of playerOrder) {
      // R2 · 473.2 — Battlefield-sourced Score abilities. The source is the
      // Battlefield itself, controlled by its BattlefieldState.controllerId
      // (383.3.a), so it is walked here, not through `boardInstances`.
      for (const bf of namedActivation ? [] : state.battlefields) {
        // B4 — "When you defend here": the source is the Battlefield at the
        // Combat, and "you" is the DEFENDER (the event's player), so the
        // Battlefield's own controller is not consulted for this shape.
        if (event.kind === "defend") {
          if (bf.index === event.battlefieldIndex && playerId === event.playerId) {
            collectBattlefieldSourcedTriggers(state, bf.index, bf.cardEntityId, playerId, event);
          }
          continue;
        }

        // source Battlefield's controller AT THE MOVE was snapshotted onto the
        // event by `recordMove` (383.3.a), because the Cleanup that follows the
        // Move may already have cleared the live `controllerId` (323.5: a
        // player who no longer occupies a Battlefield loses control of it).
        // Reading the snapshot keeps the ability walked for the controller it
        // belongs to instead of being skipped entirely.
        const sourceControllerId = event.kind === "moved" &&
          event.from.zone === "battlefield" &&
          event.from.battlefieldIndex === bf.index &&
          event.fromBattlefieldControllerId !== undefined
          ? event.fromBattlefieldControllerId
          : bf.controllerId ?? (event.kind === "showdownBegan" ? state.turnPlayerId : null);
        if (sourceControllerId !== playerId) continue;
        collectBattlefieldSourcedTriggers(state, bf.index, bf.cardEntityId, playerId, event);
      }
      for (const card of boardInstances(state, playerId)) {
        // Control may have changed since the event; the ability triggers for
        // whoever controls its source (383.3.a).
        if (card.controllerId !== playerId) continue;

        // 383.2.c.2: cannot evaluate if the source left the zone.
        if (findBoardInstance(state, card.instanceId) !== card) continue;
        // 384.2: only evaluated while the ability is active on the Board.
        if (!isActiveInZone(cardLocationZone(card))) continue;

        const rulesId = card.copiedRulesEntityId ?? card.entityId;
        const hunt = huntWithGrantsAtScore(state, card, event);
        for (const binding of boardTriggerBindings(state, card)) {
          const { entityId: rulesId, abilityIndex, ability, effectTextSourceId } = binding;
          if (hunt > 0 && ability.keyword === "hunt") continue;
          // 384.2 / 174.2.b: a Legend-sourced ability is walked from the Legend
          // Zone (collectOffBoardTriggers), never from the Board. A Board
          // permanent declaring it is a definition error — fail loud.
          if (ability.sourceZone === "trash") continue;
          if (ability.sourceZone !== undefined) {
            throw new UnsupportedRule(
              "384.2",
              `${card.entityId} declares sourceZone "${ability.sourceZone}" on a Board permanent (${card.cardType}); only a Legend may be a legend-zone source (174.2.b)`,
            );
          }
          // 383.3.e.1: the per-turn performance limit may already be spent.
          if (ability.onceEachTurn &&
              triggerOpportunitySpent(state, rulesId, card.instanceId, abilityIndex, effectTextSourceId)) {
            continue;
          }
          const source = ability.appendedToBearer ? bearerOf(state, card) : card;
          if (!source || (ability.appendedToBearer && source.hidden)) continue;
          if (namedActivation && (!isUnitInstance(source) || source.hidden)) continue;
          let matchingEvent = event;
          const method = ability.when;
          if ((event.kind === "held" || event.kind === "conquered") && (method === "held" || method === "conquered") &&
              event.kind !== method && !ability.pairedScoreTrigger && ability.keyword !== "hunt" && !ability.filter && sharesHoldAndConquer(state, source)) {
            matchingEvent = { ...event, kind: method };
          }
          if (!conditionFulfilled(state, ability, source, matchingEvent)) continue;
          // WP-F — 727.1.c.1: a Triggered Ability of a Dependent Keyword must
          // be ACTIVE for its trigger to be evaluated. 727.1.c.1.a: if it
          // becomes active at the same moment its condition is fulfilled, the
          // activation predicate is already true at this point and it triggers.
          // Absent a declaration the classifier returns "active" (no change).
          if (
            dependentKeywordStateOf(state, {
              entityId: rulesId,
              instanceId: card.instanceId,
              abilityIndex,
              controllerId: playerId,
            }, ability.dependentKeyword) !== "active"
          ) {
            continue;
          }
          if (ability.oneOrMorePerBatch) {
            const indices = grouped.get(card) ?? new Set<string>();
            const key = `${effectTextSourceId ?? ""}#${abilityIndex}`;
            if (indices.has(key)) continue;
            indices.add(key);
            grouped.set(card, indices);
          }
          if (coalescesOccurrences(ability) && alreadyQueued(state, { instanceId: card.instanceId, effectTextSourceId }, abilityIndex)) continue;

          pushTriggerWithExtras(state, {
            ...(effectTextSourceId && { effectTextSourceId }),
            entityId: rulesId,
            instanceId: card.instanceId,
            ...((ability.snapshotSourceObject || getCardDefinition(rulesId)?.linksBanishedCards || (card.cardType === "Gear" && event.kind === "played" && event.fromFacedown)) &&
              { sourceObjectKey: card.boardObjectKey ??= `chain-${state.chainItemIdCounter}` }),
            abilityIndex,
            controllerId: source.controllerId,
            eventKind: event.kind,
            pending: true,
            ...((ability.snapshotBearer || ability.appendedToBearer) && card.attachedToInstanceId !== undefined
              ? { bearerInstanceId: card.attachedToInstanceId }
              : {}),
            ...(event.kind === "becomesMighty" || (event.kind === "spellPlayed" && ability.captureEventSource === true)
              ? { eventSourceInstanceId: event.sourceInstanceId }
              : {}),
            // B4 · E10 — the death's subject travels with the entry so the
            // "another" half is auditable in the queue. Always false here: a
            // source equal to the deceased is filtered in
            // `conditionFulfilled` and, physically, is in Trash and never
            // walked (383.2.c.2).
            ...(event.kind === "unitDied"
              ? {
                  eventSourceInstanceId: event.sourceInstanceId,
                  eventSourceIsSelf: event.sourceInstanceId === card.instanceId,
                }
              : {}),

            // Gear's own instance to banish "it" (not the source). Written
            // only for cardPlayed, so no other event serializes differently.
            // VEX — "When an opponent plays a unit" (unitPlayed) also needs
            // the played unit's instance to stun "it" and restrict "it".
            // Uses event.instanceId (unitPlayed) vs event.sourceInstanceId
            // (cardPlayed/moved) — the two event shapes differ.
            ...(event.kind === "cardPlayed" || event.kind === "moved"
              ? { eventSourceInstanceId: event.sourceInstanceId }
              : {}),
            ...(event.kind === "unitPlayed"
              ? { eventSourceInstanceId: event.instanceId }
              : {}),

            // triggering Move's DESTINATION, not wherever the source happens to
            // be at resolution. Present only for a Move onto a Battlefield.
            ...(event.kind === "moved" &&
            event.zone === "battlefield" &&
            event.battlefieldIndex !== undefined
              ? { eventBattlefieldIndex: event.battlefieldIndex }
              : {}),
            // Akali, Deadly Weapon — "a unit at a battlefield I moved to or from":
            // the ORIGIN Battlefield, when the Move started on one. Written ONLY for an
            // ability whose target spec declares `eventBattlefields` (INTEGRATE-BB17): an
            // unconditional write changed the chain item and semanticStateHash of every
            // existing moved-from-battlefield trigger (Diana replay, step 83).
            ...(event.kind === "moved" &&
            event.from.zone === "battlefield" &&
            event.from.battlefieldIndex !== undefined &&
            ability.targets?.some((t) => t.eventBattlefields !== undefined) === true
              ? { eventFromBattlefieldIndex: event.from.battlefieldIndex }
              : {}),

            ...(event.kind === "played" && event.fromFacedown === true
              ? { playedFromFacedown: true as const, eventBattlefieldIndex: event.battlefieldIndex }
              : {}),

            // LOCKED play-time records from the event onto the queue entry.
            ...(event.kind === "played" &&
            event.showOff !== undefined &&
            event.showOff.length > 0
              ? { showOff: event.showOff.map(cloneShowOffRecord) }
              : {}),
          }, ability, event, namedActivation, card);
        }
        if (hunt > 0) {
          pushTriggerWithExtras(state, {
            entityId: rulesId, instanceId: card.instanceId, abilityIndex: -1, controllerId: playerId,
            eventKind: event.kind, pending: true, triggerKeyword: { kind: "hunt", value: hunt },
          }, { keyword: "hunt" }, event, namedActivation);
        }

        // 184.3 / 187.11: a TOKEN body has no CardDefinition, so its printed
        // triggered abilities live on the INSTANCE (`grantedAbilities`). They
        // are detected through this same pass and finalized/resolved by the
        // same trigger machinery; the id travels on the queue entry because a
        // token has no definition array to index.
        if (namedActivation) continue;
        const granted = grantedTriggeredAbilities(card);
        for (let abilityIndex = 0; abilityIndex < granted.length; abilityIndex++) {
          const ability = granted[abilityIndex]!;
          if (!tokenGrantedConditionFulfilled(card, ability, event)) continue;
          if (alreadyQueued(state, card.instanceId, abilityIndex, ability.abilityId)) continue;

          pushTrigger(state, {
            entityId: rulesId,
            instanceId: card.instanceId,
            abilityIndex,
            controllerId: playerId,
            eventKind: event.kind,
            pending: true,
            tokenGrantedAbilityId: ability.abilityId,
            sourceObjectKey: card.boardObjectKey ??= `chain-${state.chainItemIdCounter}`,
          });
        }

        // B7 — TRIGGERED KEYWORDS (830 Deploy / 831 Disarm). A keyword is not
        // a printed `triggeredAbilities` entry, so it is detected here against
        // the SAME processed event and then flows through the SAME queue /
        // finalization / resolution pipeline. `abilityIndex` is -1 by
        // convention (there is no definition array to index) and the queue
        // entry carries `triggerKeyword` as its identity.
        queueKeywordTriggers(state, card, playerId, event);
      }
      // 384.2 / 174.2.b — Legend-sourced abilities, walked from the Legend Zone.
      if (!namedActivation) {
        collectOffBoardTriggers(state, playerId, event, "legendZone");
        if (event.kind === "cardPlayed" || event.kind === "conquered" || event.kind === "unitDied") collectOffBoardTriggers(state, playerId, event, "trash");
      }
    }
  }
  const queue = triggerQueueOf(state);
  const byOccurrence = new Map<string, TriggerQueueEntry[]>();
  for (const [index, boundary] of boundaries.entries()) {
    const entries = queue.slice(boundary.start, boundaries[index + 1]?.start ?? queue.length);
    if (!entries.length) continue;
    const previous = byOccurrence.get(boundary.occurrence);
    if (previous) previous.push(...entries);
    else byOccurrence.set(boundary.occurrence, entries);
  }
  groupSimultaneousTriggers(queue, byOccurrence.values());
}

function collectOffBoardTriggers(state: GameState, playerId: PlayerId, event: TriggerEvent, zone: "legendZone" | "trash"): void {
  const player = state.players[playerId];
  const sources = zone === "trash" ? player.trash : legendZoneCardsOf(player);
  for (const card of sources) {
    if (zone === "trash" && (card.zone !== zone || (card.trashEntrySeq ?? 0) > (event.trashEntryLimit ?? Infinity))) continue;
    if (card.controllerId !== playerId) continue;
    const abilities = getCardDefinition(card.entityId)?.triggeredAbilities ?? [];
    for (let abilityIndex = 0; abilityIndex < abilities.length; abilityIndex++) {
      const ability = abilities[abilityIndex]!;
      if (ability.sourceZone !== zone) continue;
      if (ability.onceEachTurn &&
          triggerOpportunitySpent(state, card.entityId, card.instanceId, abilityIndex)) {
        continue;
      }
      if (!conditionFulfilled(state, ability, card, event)) continue;
      const chosenSubject = event.kind === "chosen" ? event.sourceInstanceId : undefined;
      // LEGEND-20 · 383.4.e.2 — "When an enemy unit attacks a battlefield you control": one trigger per
      // attacking Unit (each gains the Attacker designation separately). Only this shape carries the
      // attacker's instance on the queue entry ("give it" names it); other `attacked` shapes are unchanged.
      const attackerSubject =
        event.kind === "attacked" && ability.when === ENEMY_UNIT_ATTACKS_YOUR_BATTLEFIELD_TRIGGER_WHEN
          ? event.sourceInstanceId
          : undefined;
      if (coalescesOccurrences(ability) && alreadyQueued(state, card.instanceId, abilityIndex)) continue;
      pushTriggerWithExtras(state, {
        entityId: card.entityId,
        instanceId: card.instanceId,
        abilityIndex,
        controllerId: playerId,
        ...(zone === "trash" && { sourceObjectKey: String(card.trashEntrySeq ?? 0) }),
        eventKind: event.kind,
        pending: true,
        // Irelia - Blade Dancer — "ready it" reads the chosen unit (the event subject, 355.7).
        ...(chosenSubject === undefined ? {} : { eventSourceInstanceId: chosenSubject }),
        // EXEMPLAR-3 · 383.4.a — the trigger's subject for a `cardPlayed` event is the PLAYED card (not the
        // Legend source). Same field the Board walk writes (collectTriggeredAbilities, "R85 batch10"), so
        // both walks queue a cardPlayed entry identically; "that battlefield" / "it" read it at resolution.
        ...(event.kind === "cardPlayed" ? { eventSourceInstanceId: event.sourceInstanceId } : {}),
        // LEGEND-20 — Ahri, Nine-Tailed Fox — "give it -1 Might" reads the attacking Unit.
        ...(attackerSubject === undefined ? {} : { eventSourceInstanceId: attackerSubject }),
        // JHIN-2 · 383.2.c — a Legend's `spellPlayed` ability that opts in (`captureEventSource`) names the played Spell
        // as "it". Same field + opt-in gate as the Board walk (collectTriggeredAbilities / collectBattlefieldSourcedTriggers);
        // no other Legend ability declares it, so every other queue entry is unchanged.
        ...(event.kind === "spellPlayed" && ability.captureEventSource === true
          ? { eventSourceInstanceId: event.sourceInstanceId }
          : {}),
        // R85 legend — a Score-shaped ("that battlefield") Legend ability must
        // read the Scored Battlefield at resolution. Written only for
        // conquered/held events that carry an index. NOTE: this is NOT
        // "byte-identical for every pre-existing entry" — a pre-existing
        // Legend `held` source (e.g. Vex Gloomist) now gains a serializable
        // `eventBattlefieldIndex` (and its chain item a
        // `triggerEventBattlefieldIndex`). The Golden replay files show no
        // diff and replay semantics are unchanged; only the serialized shape
        // of those entries gained an optional field.
        ...((event.kind === "conquered" || event.kind === "held") &&
        event.battlefieldIndex !== undefined
          ? { eventBattlefieldIndex: event.battlefieldIndex }
          : {}),
      }, ability, event);
    }
  }
}

/**
 * Locate a queued ability's source in its declared active zone. Trash sources
 * retain their visit identity across the interval between queuing and resolution.
 * Undefined means the source has genuinely left its zone (383.2.c.2).
 */
export function findTriggerSourceInstance(
  state: GameState,
  entry: { entityId: string; instanceId: string; abilityIndex: number; controllerId: PlayerId; triggerKeyword?: unknown; tokenGrantedAbilityId?: unknown; sourceObjectKey?: string },
): CardInstance | undefined {
  if (entry.abilityIndex >= 0 && triggeredAbilitiesOf(entry.entityId)?.[entry.abilityIndex]?.sourceZone === "trash") {
    return trashSourceInstance(state, entry.controllerId, entry.instanceId, entry.sourceObjectKey);
  }
  const board = findBoardInstance(state, entry.instanceId);
  if (board !== undefined) return board;
  if (entry.triggerKeyword !== undefined || entry.tokenGrantedAbilityId !== undefined) return undefined;
  if (triggeredAbilitiesOf(entry.entityId)?.[entry.abilityIndex]?.sourceZone !== "legendZone") return undefined;
  return legendZoneCardsOf(state.players[entry.controllerId]).find(
    (c) => c.instanceId === entry.instanceId,
  );
}

export function* boardTriggerBindings(state: GameState, card: CardInstance) {
  for (const source of rulesTextBindings(state, card)) {
    for (const [abilityIndex, ability] of (triggeredAbilitiesOf(source.entityId) ?? []).entries()) yield { ...source, abilityIndex, ability };
  }
}

function huntWithGrantsAtScore(state: GameState, card: CardInstance, event: TriggerEvent): number {
  if (event.kind !== "held" && event.kind !== "conquered") return 0;
  if (!isUnitInstance(card) || card.hidden || card.controllerId !== event.playerId ||
      card.zone !== "battlefield" || card.battlefieldIndex !== event.battlefieldIndex) return 0;
  const hunt = keywordCharacteristic(state, card, "Hunt").value;
  return hunt > keywordCharacteristic(state, card, "Hunt", "PRINTED_ONLY").value ? hunt : 0;
}

/**
 * B7 — detect the triggered keywords on ONE board instance against ONE event.
 *
 *  - 831 Disarm (Attack Trigger, 831.1.b): "When I attack, give an enemy unit
 *    here -X [M] this turn." 831.1.d.1: however many instances the Unit has,
 *    it triggers ONCE with the summed value — hence a single queue entry keyed
 *    by the keyword, never one per instance.
 *  - 830 Deploy (Triggered Ability half, 830.1.b): "When an opponent holds
 *    here, kill this." "Here" is the effective location (435.4 derivation for
 *    an attached gear), and "opponent" is decided by the `held` event's player.
 *
 * Both are presence/keyword checks on the source instance, so a card that does
 * not carry the keyword is never affected (byte-identical for every pre-B7
 * game). The Disarm X value is NOT snapshotted here: it is read at resolution
 * (disarm.ts::disarmValue), the same live-read contract Assault uses.
 */
function queueKeywordTriggers(
  state: GameState,
  card: CardInstance,
  playerId: PlayerId,
  event: TriggerEvent,
): void {
  // 831.1.b — Attack Trigger. The condition is THIS instance gaining the
  // Attacker designation (383.4.e.2), exactly like a printed `attacked`
  // ability; the enemy-unit choice is a 403.2 target made at finalization.
  if (event.kind === "attacked" && event.sourceInstanceId === card.instanceId) {
    if (!alreadyQueued(state, card.instanceId, -1, undefined, DISARM_TRIGGER_KEYWORD)) {
      // 831.1.d.1: one trigger with the TOTAL value. A Unit with no Disarm at
      // all never queues anything.
      if (disarmValue(state, card) > 0) {
        // 403.4: with no enemy unit here the ability has no legal choice and
        // is removed from the Chain at finalization; queueing it keeps the
        // "triggered but unfulfillable" history visible instead of silently
        // pretending nothing happened.
        pushTrigger(state, {
          entityId: card.entityId,
          instanceId: card.instanceId,
          abilityIndex: -1,
          controllerId: playerId,
          eventKind: event.kind,
          pending: true,
          triggerKeyword: DISARM_TRIGGER_KEYWORD,
        });
      }
    }
  }

  // 830.1.b — "When an opponent holds here, kill this."
  if (event.kind === "held") {
    const location = effectiveLocation(state, card);
    if (
      opponentHoldsHere(card, location, event) &&
      !alreadyQueued(state, card.instanceId, -1, undefined, DEPLOY_TRIGGER_KEYWORD)
    ) {
      pushTrigger(state, {
        entityId: card.entityId,
        instanceId: card.instanceId,
        abilityIndex: -1,
        controllerId: playerId,
        eventKind: event.kind,
        pending: true,
        triggerKeyword: DEPLOY_TRIGGER_KEYWORD,
      });
    }
  }

  if (event.kind === "played" && event.sourceInstanceId === card.instanceId) {
    const sources = grantedVisionSources(state, card);
    for (const source of sources) {
      pushTrigger(state, {
        entityId: card.entityId,
        instanceId: card.instanceId,
        abilityIndex: -1,
        controllerId: playerId,
        eventKind: event.kind,
        pending: true,
        triggerKeyword: "vision",
        ...(sources.length > 1 && { visionGrantSourceInstanceId: source }),
      });
    }
  }
}

// ─── Finalization (rules 402-406) ────────────────────────────

/**
 * The target-source pools the trigger path can enumerate. `["board"]` is the
 * TargetSpec default, so a spec that omits `sourceZones` behaves exactly as
 * before Round 9. `["trash"]` (the controller's own trash, 108.2) and both
 * together are supported for the single-target shape only.
 */
const DEFAULT_TRIGGER_TARGET_SOURCE_ZONES = ["board"] as const;

/**
 * Shared source-zone vocabulary. The trigger path enumerates "board" (default),
 * the controller's own "trash", both players' trashes ("allTrashes", the
 * printed plural "any trash" — 108.2), and — B4 · E11 — the board LOCATION
 * refinements "base" / "battlefield" / "all".
 *
 * Mech 3551 — `allTrashes` is now a legal TRIGGER pool, not only a spell one:
 * Gust Monk's Play Effect banishes "a card from any trash". It is enumerated
 * in player order and, like every other DECLARED pool, its membership is part
 * of the targeting rule (never silently degraded to the board).
 */
type TriggerTargetSourceZone =
  | "board"
  | "trash"
  | "allTrashes"
  | "base"
  | "battlefield"
  | "all"
  | "runeBoard"
  | "legendZone";

/**
 * B4 · E11 — the board LOCATIONS a spec's `sourceZones` allow.
 *
 * Returns `undefined` when the spec names no board location at all (trash-only),
 * and throws `UnsupportedRule` when the declaration is self-contradictory: a
 * whole-board member ("board" / "all") alongside a narrower one ("base" /
 * "battlefield") cannot be honoured both ways, and silently widening the
 * narrower member would offer candidates the printed restriction excludes.
 */
function boardLocationsOf(
  zones: readonly TriggerTargetSourceZone[],
  entityId: string,
  abilityIndex: number,
  description: string,
): ReadonlySet<"base" | "battlefield"> | undefined {
  const whole = zones.includes("board") || zones.includes("all");
  const wantsBase = zones.includes("base");
  const wantsBattlefield = zones.includes("battlefield");
  if (whole && (wantsBase || wantsBattlefield)) {
    throw new UnsupportedRule(
      "355.9.a / 355.10.a",
      `triggered ability ${entityId} #${abilityIndex} target "${description}" declares both a whole-board zone ("board"/"all") and a narrower board location ("base"/"battlefield"); the narrower restriction would be silently ignored`,
    );
  }
  if (!whole && !wantsBase && !wantsBattlefield) return undefined;
  const out = new Set<"base" | "battlefield">();
  if (whole) {
    out.add("base");
    out.add("battlefield");
  }
  if (wantsBase) out.add("base");
  if (wantsBattlefield) out.add("battlefield");
  return out;
}

function usesTrashTriggerSource(spec: TriggerTargetSpec): boolean {
  const zones = spec.sourceZones ?? DEFAULT_TRIGGER_TARGET_SOURCE_ZONES;
  // Mech 3551 — "allTrashes" is a trash-sourced pool too, so it obeys the same
  // single-target shape restriction (and fails loud outside it).
  return zones.includes("trash") || zones.includes("allTrashes");
}

/**
 * B4 · E11 — the board LOCATIONS a triggered target spec restricts its pool
 * to, for callers OUTSIDE this module (actions.ts enumerates the candidate
 * pool). `undefined` = the spec names no board restriction (trash-only).
 * Throws `UnsupportedRule` on a self-contradictory declaration, so enumeration
 * can never silently widen a printed restriction.
 */
export function triggerBoardLocationsOf(
  spec: { description: string; sourceZones?: readonly TriggerTargetSourceZone[] },
  entityId: string,
  abilityIndex: number,
): ReadonlySet<"base" | "battlefield"> | undefined {
  const zones = spec.sourceZones;
  if (zones === undefined) return new Set<"base" | "battlefield">(["base", "battlefield"]);
  return boardLocationsOf(zones, entityId, abilityIndex, spec.description);
}

/**
 * `undefined`, explicit `["board"]` and explicit `["all"]` are the pre-existing
 * Board default: finalization keeps its historical behaviour (legality is
 * `isValid`'s job). Any other DECLARED pool (trash, or board+trash, or a board
 * LOCATION restriction) additionally requires each submitted target to be a
 * member of the declared zones.
 */
function isBoardOnlyTriggerSourceZones(
  zones: readonly TriggerTargetSourceZone[] | undefined,
): boolean {
  if (zones === undefined) return true;
  if (zones.length !== 1) return false;
  return zones[0] === "board" || zones[0] === "all";
}

/**
 * Is this instance a legal member of the declared candidate pool?
 *
 * B4 · E11 — the board half is LOCATION-AWARE: `["base"]` accepts only a Unit
 * sitting in a Base, `["battlefield"]` only one sitting at a Battlefield, and
 * `["board"]` / `["all"]` accept both (unchanged). Location is read from the
 * instance's own `zone`/`battlefieldIndex`, the same fields the rest of the
 * engine treats as authoritative for board placement.
 */
function isInTriggerSourceZones(
  state: GameState,
  instanceId: string,
  controllerId: PlayerId,
  zones: readonly TriggerTargetSourceZone[],
  entityId: string,
  abilityIndex: number,
  description: string,
): boolean {
  const boardLocations = boardLocationsOf(zones, entityId, abilityIndex, description);
  if (boardLocations !== undefined) {
    const onBoard = findBoardInstance(state, instanceId);
    if (onBoard !== undefined) {
      const location = onBoard.zone === "battlefield" ? "battlefield" : "base";
      if (boardLocations.has(location)) return true;
    }
  }
  if (
    zones.includes("trash") &&
    state.players[controllerId].trash.some((c) => c.instanceId === instanceId)
  ) {
    return true;
  }
  // Mech 3551 — "any trash" (108.2): BOTH players' trashes are declared pools.
  // Player order is the enumeration order; a card is in exactly one trash, so
  // this is a membership test, not a preference.
  if (
    zones.includes("allTrashes") &&
    state.players.some((p) => p.trash.some((c) => c.instanceId === instanceId))
  ) {
    return true;
  }
  // 107.1.c / 416.1 — a Rune on either player's Rune Board; 107.4 / 355.9.a.4 — a Legend
  // in either player's Legend Zone. Membership only; `isValid` judges the restriction.
  if (
    zones.includes("runeBoard") &&
    state.players.some((p) => p.runeBoard.some((c) => c.instanceId === instanceId))
  ) {
    return true;
  }
  if (
    zones.includes("legendZone") &&
    state.players.some((p) => legendZoneCardsOf(p).some((c) => c.instanceId === instanceId))
  ) {
    return true;
  }
  return false;
}

/** Is every declared member a zone this module can enumerate? */
function isSupportedTriggerSourceZones(
  zones: readonly TriggerTargetSourceZone[],
): boolean {
  return (
    zones.length > 0 &&
    zones.every(
      (zone) =>
        zone === "board" ||
        zone === "trash" ||
        zone === "allTrashes" ||
        zone === "base" ||
        zone === "battlefield" ||
        zone === "all" ||
        zone === "runeBoard" ||
        zone === "legendZone",
    )
  );
}

/**
 * Round 9 / Round 5 guard: the trigger path only knows how to enumerate Board
 * and the controller's trash candidates. Anything else (banishment, deck,
 * hand, championZone, …) must FAIL LOUD instead of silently enumerating an
 * empty/board pool — which would look like an ordinary "not enough legal
 * choices" (403.4) outcome.
 *
 * DEFAULT BEHAVIOUR IS UNCHANGED: `undefined` and explicit `["board"]` are
 * accepted and return before touching state; every pre-existing triggered
 * spec falls into one of those two cases.
 */
export function assertTriggerTargetSourceZonesSupported(
  spec: {
    description: string;
    sourceZones?: readonly TriggerTargetSourceZone[];
  },
  entityId: string,
  abilityIndex: number,
): void {
  const zones = spec.sourceZones;
  if (zones === undefined) return;
  if (!isSupportedTriggerSourceZones(zones)) {
    throw new UnsupportedRule(
      "355.9.a / 355.10.a",
      `triggered ability ${entityId} #${abilityIndex} target "${spec.description}" declares unsupported sourceZones [${zones
        .map((zone) => JSON.stringify(zone))
        .join(", ")}]; triggered targets support only "board"/"all", the board locations "base"/"battlefield", and the trashes "trash" (controller's own, 108.2) / "allTrashes" (both players', 108.2)`,
    );
  }
  // B4 · E11 — a self-contradictory location declaration fails HERE, before
  // any caller enumerates a pool from it (see `boardLocationsOf`).
  boardLocationsOf(zones, entityId, abilityIndex, spec.description);
}

/**
 * Validate EVERY target spec of a triggered ability against the shapes this
 * slice can enumerate. Shared by `finalizeTrigger` (this file) and
 * `getLegalActions` (actions.ts) so both enforcement points agree.
 *
 * - Unsupported source zones throw (see above).
 * - A trash-sourced spec is wired ONLY for the single-target shape (one group,
 *   countMin = countMax = 1). Multi-group / variable-count trash targeting
 *   throws `UnsupportedRule` instead of hanging Pending forever or silently
 *   degrading to an empty action set.
 * - Board-default multi-group / variable-count behaviour is untouched.
 */
/**
 * 355.13 / 403.2 — a single group of up to N distinct targets, including the empty choice.
 * Location-limited choices have their own enumeration.
 */
export function isUpToTriggerShape(targets: readonly TriggerTargetSpec[]): boolean {
  const [group] = targets;
  return targets.length === 1 && group?.countMin === 0 && group.countMax >= 1 && !group.onePerLocation;
}

/**
 * Elder Dragon — "choose up to one … at each location": exactly one group,
 * countMin 0, that declares `onePerLocation`. Enumerated as every combination
 * with at most one candidate per Location (including the empty choice).
 */
export function isOnePerLocationTriggerShape(targets: readonly TriggerTargetSpec[]): boolean {
  return targets.length === 1 && targets[0]!.countMin === 0 && targets[0]!.onePerLocation === true;
}

/**
 * The Location of a Board Unit: `base:<player>` for the Base that holds it, or
 * `bf:<index>` for a Battlefield. `undefined` when it is not on the Board.
 */
export function triggerTargetLocationKey(state: GameState, instanceId: string): string | undefined {
  for (let p = 0; p < state.players.length; p++) {
    if (state.players[p]!.base.some((c) => c.instanceId === instanceId)) return `base:${p}`;
  }
  for (const bf of state.battlefields) {
    if (bf.units.some((c) => c.instanceId === instanceId)) return `bf:${bf.index}`;
  }
  return undefined;
}

export function assertTriggerTargetSpecsSupported(
  ability: { targets?: readonly TriggerTargetSpec[] },
  entityId: string,
  abilityIndex: number,
): void {
  const targets = ability.targets ?? [];
  for (const spec of targets) {
    assertTriggerTargetSourceZonesSupported(spec, entityId, abilityIndex);
    // An empty cardTypes list is a truthy-but-impossible restriction: it would
    // enumerate zero candidates and silently abandon the ability via 403.4.
    // Fail loud instead of treating it as "no restriction".
    if (spec.cardTypes !== undefined && spec.cardTypes.length === 0) {
      throw new UnsupportedRule(
        "355.9",
        `triggered ability ${entityId} #${abilityIndex} target "${spec.description}" declares an empty cardTypes list; an empty card-type restriction can never select or accept a target`,
      );
    }
  }
  const singleTarget =
    targets.length === 1 &&
    targets[0]!.countMin === 1 &&
    targets[0]!.countMax === 1;
  // 355.7 — a Player candidate is wired only for the single-target shape; a
  // multi-group / variable-count player choice would silently enumerate nothing.
  // A zone selection is not wired on the trigger path at all — fail loud rather
  // than fall through to the Game Object pools.
  for (const spec of targets) {
    if (spec.targetKind === "zone") {
      throw new UnsupportedRule(
        "355.7",
        `triggered ability ${entityId} #${abilityIndex} target "${spec.description}" declares targetKind "zone", which the trigger path does not implement`,
      );
    }
  }
  const playerSpec = targets.find((spec) => spec.targetKind === "player");
  if (playerSpec !== undefined && !singleTarget) {
    throw new UnsupportedRule(
      "355.7",
      `triggered ability ${entityId} #${abilityIndex} target "${playerSpec.description}" declares targetKind "player", but a player trigger target is only wired for a single-target (countMin/countMax = 1) shape`,
    );
  }
  if (singleTarget) return;
  const trashSpec = targets.find(usesTrashTriggerSource);
  if (!trashSpec) return;
  throw new UnsupportedRule(
    "403.2",
    `triggered ability ${entityId} #${abilityIndex} target "${trashSpec.description}" declares sourceZones ["trash"], but a trash-sourced trigger target is only wired for a single-target (countMin/countMax = 1) shape; multi-group / variable-count trash targeting is not implemented`,
  );
}

/**
 * The CardInstance a submitted trigger target refers to, restricted to the
 * spec's declared source zones. Used for the `cardTypes` restriction; `isValid`
 * remains the authority on every other targeting rule.
 */
function findTriggerTargetCard(
  state: GameState,
  instanceId: string,
  controllerId: PlayerId,
  sourceZones: readonly TriggerTargetSourceZone[] | undefined,
): CardInstance | undefined {
  const zones = sourceZones ?? DEFAULT_TRIGGER_TARGET_SOURCE_ZONES;
  if (zones.includes("board")) {
    const onBoard = findBoardInstance(state, instanceId);
    if (onBoard) return onBoard;
  }
  if (zones.includes("runeBoard")) {
    const rune = state.players.flatMap((p) => p.runeBoard).find((c) => c.instanceId === instanceId);
    if (rune) return rune;
  }
  if (zones.includes("legendZone")) {
    const legend = state.players.flatMap((p) => [...legendZoneCardsOf(p)]).find((c) => c.instanceId === instanceId);
    if (legend) return legend;
  }
  if (zones.includes("trash")) {
    return state.players[controllerId].trash.find((c) => c.instanceId === instanceId);
  }
  // Mech 3551 — "any trash": BOTH players' trashes, player order.
  if (zones.includes("allTrashes")) {
    for (const player of state.players) {
      const found = player.trash.find((c) => c.instanceId === instanceId);
      if (found) return found;
    }
  }
  return undefined;
}

/**
 * 355.7 / 403.2 — legality of a Player chosen by a single-target trigger
 * ("choose a player"): a `player:<n>` id, in range, that the spec's own
 * `isValid` accepts. Pure; shared by enumeration, validation and finalize.
 */
function findInvalidPlayerTriggerTarget(
  state: GameState,
  entry: { controllerId: PlayerId; reflexiveReferents?: readonly string[] },
  spec: TriggerTargetSpec,
  targets: readonly string[],
): string | undefined {
  if (targets.length > spec.countMax) {
    return `Invalid trigger target ${targets[spec.countMax]} for "${spec.description}" (rule 355.7 / 403.2 — too many targets; maximum ${spec.countMax})`;
  }
  for (const target of targets) {
    if (parsePlayerTarget(target, state.players.length) === undefined) {
      return `Invalid trigger target ${target} for "${spec.description}" (rule 355.7 — not a player)`;
    }
    if (!spec.isValid(state, target, [], entry.controllerId, entry.reflexiveReferents)) {
      return `Invalid trigger target ${target} for "${spec.description}" (rule 355.7 — player is not a legal choice)`;
    }
  }
  return undefined;
}

/**
 * Swap Locations (Tideturner) — 355.4.a: a Move Destination is never the Unit's
 * current Location, so a "friendly unit" that shares the source's Location is
 * not a legal choice. Base and each Battlefield are distinct Locations.
 * Unknown source or target is not a legal choice.
 */
export function triggerTargetAtDifferentLocation(
  state: GameState,
  sourceInstanceId: string,
  targetInstanceId: string,
): boolean {
  const source = findBoardInstance(state, sourceInstanceId);
  const target = findBoardInstance(state, targetInstanceId);
  if (!source || !target) return false;
  if (source.zone === "base" || target.zone === "base") return source.zone !== target.zone;
  return source.battlefieldIndex !== target.battlefieldIndex;
}

/**
 * Swap Locations (Tideturner) — the Location of each chosen board Unit, frozen
 * onto the Chain Item at finalization (see `ChainItem.targetLocationSnapshots`).
 * Empty unless the spec declares `differentLocationFromSource`, so no other
 * ability's item changes shape or hash.
 */
function targetLocationSnapshotsOf(
  state: GameState,
  spec: TriggerAbilitySpecification,
  targets: readonly string[],
): { targetLocationSnapshots?: TargetLocationSnapshot[] } {
  if (!spec.targets.some((t) => t.differentLocationFromSource === true)) return {};
  const snapshots: TargetLocationSnapshot[] = [];
  for (const instanceId of targets) {
    const unit = findBoardInstance(state, instanceId);
    if (!unit) continue;
    snapshots.push({
      instanceId,
      origin: unit.zone === "battlefield"
        ? { zone: "battlefield", battlefieldIndex: unit.battlefieldIndex! }
        : { zone: "base" },
    });
  }
  return snapshots.length === 0 ? {} : { targetLocationSnapshots: snapshots };
}

/**
 * Demolitionist, ven-080-166). `isValid` cannot see the ability's source, so
 * this predicate is the single implementation shared by the enumerator
 * (actions.ts) and the finalize validator (below).
 *
 * - The source must still be a Board Unit ("my Might" = current effective
 *   Might, 143.2.c).
 * - The candidate must be a Gear on the Board; its cost is the PRINTED Energy
 *   cost (131 / 356.1), never a modified one.
 */
export function triggerTargetWithinSourceMight(
  state: GameState,
  sourceInstanceId: string,
  targetInstanceId: string,
): boolean {
  const source = findBoardInstance(state, sourceInstanceId);
  if (source === undefined || !isUnitInstance(source)) return false;
  const target = findBoardInstance(state, targetInstanceId);
  if (!isFaceUpGear(target)) return false;
  const energy = getCardDefinition(target.entityId)?.cost.energy ?? target.energy ?? 0;
  return energy <= effectiveMight(state, source);
}

/**
 * Imposing Challenger (unl-105-219) — "an enemy unit here with less Might than me". The single
 * implementation shared by the enumerator (actions.ts) and the finalize validator (below), so the two
 * cannot disagree. Both sides use CURRENT effective Might (143.2.c). The source must still be a Board
 * Unit; the candidate must be a Board Unit. Strictly less: an equal Might is not a legal target.
 */
export function triggerTargetLessMightThanSource(
  state: GameState,
  sourceInstanceId: string,
  targetInstanceId: string,
): boolean {
  const source = findBoardInstance(state, sourceInstanceId);
  if (source === undefined || !isUnitInstance(source)) return false;
  const target = findBoardInstance(state, targetInstanceId);
  if (target === undefined || !isUnitInstance(target)) return false;
  return hasLessMight(effectiveMight(state, target), effectiveMight(state, source));
}

/**
 * Pure legality check for the submitted targets of a Pending triggered ability
 * (355.9 / 403.2). Returns the rejection reason, or `undefined` when every
 * target is legal. Never mutates state: shared by validateFinalizeTriggerAction
 * (actions.ts) and finalizeTrigger so validate and apply cannot diverge.
 */
/**
 * Akali, Deadly Weapon (ven-021-166) — the event-Battlefield restriction of a
 * `moved` trigger target ("a unit at a battlefield I moved to or from").
 * A spec without `eventBattlefields` is unrestricted (returns true).
 * Otherwise the target must be a Unit on a Battlefield whose index equals the
 * Move's destination (`entry.eventBattlefieldIndex`) or origin
 * (`entry.eventFromBattlefieldIndex`). A Base origin/destination supplies no
 * Battlefield, so it contributes nothing to the allowed set. Pure, no RNG.
 */
export function triggerTargetWithinEventBattlefields(
  state: GameState,
  entry: { eventBattlefieldIndex?: number; eventFromBattlefieldIndex?: number },
  spec: TriggerTargetSpec,
  targetInstanceId: string,
): boolean {
  if (spec.eventBattlefields === undefined) return true;
  const unit = findUnit(state, targetInstanceId);
  if (unit === undefined || unit.zone !== "battlefield" || unit.battlefieldIndex === undefined) {
    return false;
  }
  return (
    (entry.eventBattlefieldIndex !== undefined && unit.battlefieldIndex === entry.eventBattlefieldIndex) ||
    (entry.eventFromBattlefieldIndex !== undefined && unit.battlefieldIndex === entry.eventFromBattlefieldIndex)
  );
}

/**
 * 811.1.d.3 (core-20261009) — a play effect of a hidden permanent that was played from the
 * Facedown Zone must choose its targets from options at the battlefield it was played to.
 * The play event retains that battlefield through Cleanup (459.1). The source must
 * still be the same board object for the effect to reference its origin (811.1.d.3.a).
 */
export function playedFromFacedownTargetWithinBattlefield(
  state: GameState,
  entry: { instanceId: string; playedFromFacedown?: true; eventBattlefieldIndex?: number; sourceObjectKey?: string },
  target: string,
): boolean {
  if (entry.playedFromFacedown !== true) return true;
  const source = findBoardInstance(state, entry.instanceId);
  if (!source || entry.eventBattlefieldIndex === undefined || (entry.sourceObjectKey && entry.sourceObjectKey !== source.boardObjectKey)) return false;
  const unit = findBoardInstance(state, target);
  return unit !== undefined && unit.zone === "battlefield" && unit.battlefieldIndex === entry.eventBattlefieldIndex;
}

export function findInvalidTriggerTarget(
  state: GameState,
  entry: {
    reflexiveReferents?: readonly string[];
    instanceId: string;
    bearerInstanceId?: string;
    controllerId: PlayerId;
    entityId?: string;
    abilityIndex?: number;
    eventSourceInstanceId?: string;
    eventBattlefieldIndex?: number;
    eventFromBattlefieldIndex?: number;
    /** 811.1.d.3 — the play that queued this ability came from the Facedown Zone. */
    playedFromFacedown?: true;
  },
  ability: { targets?: readonly TriggerTargetSpec[]; requiresBattlefieldChoice?: boolean; declarativeEffects?: true },
  targets: readonly string[],
  /**
   * R85 — 355.10.b / 355.10.d: the battlefield chosen for THIS ability. When a
   * spec declares `isValidAtBattlefield`, every submitted target must also be
   * legal AT that battlefield; a target elsewhere is rejected, never silently
   * dropped (355.9 / 403.2).
   */
  battlefieldIndex?: number,
  previouslyChosen: readonly string[] = [],
): string | undefined {
  const spec = ability.targets?.[0];
  if (!spec) return undefined;
  // 355.7 — a Player candidate is never a CardInstance: it is validated as a
  // `player:<n>` id and never reaches the Game Object checks below.
  if (spec.targetKind === "player") {
    return findInvalidPlayerTriggerTarget(state, entry, spec, targets);
  }
  // EVENT-SUBJECT BIND — the group's only legal target is the triggering
  // event's subject (`eventSourceInstanceId`). The engine injects it at
  // finalization; a player-submitted value can only ever be that subject, so a
  // different (or missing) id is rejected rather than accepted or substituted.
  if (spec.boundTo === "eventSubject") {
    if (targets.length !== 1 || targets[0] !== entry.eventSourceInstanceId) {
      return `Invalid trigger target ${targets[0] ?? "(none)"} for "${spec.description}" (355.9 — the target is the triggering event's subject${entry.eventSourceInstanceId === undefined ? ", which is missing" : ` ${entry.eventSourceInstanceId}`})`;
    }
    return undefined;
  }
  // 355.9 / 403.2: a trigger may not choose more targets than its spec allows.
  if (targets.length > spec.countMax) {
    return `Invalid trigger target ${targets[spec.countMax]} for "${spec.description}" (rule 355.9 / 403.2 — too many targets; maximum ${spec.countMax})`;
  }
  // 355.9 / 403.2 — each target in an up-to-N choice is a distinct object.
  const distinctRequired =
    isUpToTriggerShape(ability.targets ?? []) ||
    (ability.declarativeEffects === true && spec.countMax > 1);
  if (distinctRequired && new Set(targets).size !== targets.length) {
    const duplicate = targets.find((target, index) => targets.indexOf(target) !== index)!;
    return `Invalid trigger target ${duplicate} for "${spec.description}" (rule 355.9 / 403.2 — duplicate target)`;
  }
  {
    const prefix = [...previouslyChosen];
    for (const target of targets) {
      // 355.9.b targeting restriction — "another" excludes the source itself.
      // Expressed as data on the spec because isValid has no
      // source parameter; the engine knows the source instance here.
      if (spec.excludeSource && target === entry.instanceId) {
        return `Invalid trigger target ${target} for "${spec.description}" (rule 355.9.b — "another" excludes the source)`;
      }
      // 355.9.b "another" relative to the EVENT subject — Star Spring's "another
      // unit" excludes the Unit whose play fired the ability.
      if (spec.excludeEventSource === true && target === entry.eventSourceInstanceId) {
        return `Invalid trigger target ${target} for "${spec.description}" (rule 355.9.b — "another" excludes the event's unit)`;
      }

      // board+trash) is part of the targeting rule, not just enumeration. The
      // submitted target must actually be in one of the declared zones —
      // board units for ["trash"], or an opponent's trash card for ["trash"],
      // are rejected even when the spec omits `cardTypes`. `undefined` /
      // explicit ["board"] keep the historical Board path untouched.
      if (
        !isBoardOnlyTriggerSourceZones(spec.sourceZones) &&
        !isInTriggerSourceZones(
          state,
          target,
          entry.controllerId,
          spec.sourceZones!,
          entry.entityId ?? "(unknown)",
          entry.abilityIndex ?? 0,
          spec.description,
        )
      ) {
        return `Invalid trigger target ${target} for "${spec.description}" (rule 355.9.a / 355.10.a — target is not in the declared source zones [${spec.sourceZones!
            .map((zone) => JSON.stringify(zone))
            .join(", ")}])`;
      }

      // must also require Board membership — a Champion in the Champion Zone
      // (108.3) is not a Board object (355.9.a.1), whatever the spec's isValid says.
      if (
        isBoardOnlyTriggerSourceZones(spec.sourceZones) &&
        findBoardInstance(state, target) === undefined
      ) {
        return `Invalid trigger target ${target} for "${spec.description}" (108.3 / 355.9.a.1 — target is not a Board object)`;
      }
      // Round 9: a printed card-type restriction ("a Unit card in your
      // trash", …) is a data-layer targeting rule (355.9). A submitted target
      // of the wrong type is rejected — never silently dropped or substituted.
      if (spec.cardTypes) {
        const targetCard = findTriggerTargetCard(
          state,
          target,
          entry.controllerId,
          spec.sourceZones,
        );
        if (
          !targetCard ||
          !spec.cardTypes.some(type => hasEffectiveType(targetCard, type))
        ) {
          return `Invalid trigger target ${target} for "${spec.description}" (rule 355.9 — card type must be ${spec.cardTypes.join(" or ")})`;
        }
      }
      if (isImmuneToChooser(state, target, entry.controllerId)) {
        return `Invalid trigger target ${target}: can't be chosen by enemy spells and abilities (targeting immunity)`;
      }
      if (!spec.isValid(state, target, prefix, entry.controllerId, entry.reflexiveReferents)) {
        return `Invalid trigger target ${target} for "${spec.description}" (rule 355.9 / 403.2)`;
      }
      // Akali, Deadly Weapon — "a unit at a battlefield I moved to or from": the
      // candidate must sit at the Move's destination or origin Battlefield (383.4).
      if (!triggerTargetWithinEventBattlefields(state, entry, spec, target)) {
        return `Invalid trigger target ${target} for "${spec.description}" (rule 383.4 — not at a battlefield the source moved to or from)`;
      }
      // Elder Dragon — "up to one at each location": a second target at a
      // Location already holding a chosen target is rejected, never dropped.
      if (spec.onePerLocation === true) {
        const key = triggerTargetLocationKey(state, target);
        if (key === undefined || prefix.some((p) => triggerTargetLocationKey(state, p) === key)) {
          return `Invalid trigger target ${target} for "${spec.description}" (rule 355.13 — at most one target at each location)`;
        }
      }

      if (
        spec.maxEnergyCostAtMostSourceMight === true &&
        !triggerTargetWithinSourceMight(state, entry.instanceId, target)
      ) {
        return `Invalid trigger target ${target} for "${spec.description}" (rule 355.9 — Energy cost exceeds the source's Might)`;
      }
      // Imposing Challenger — "with less Might than me": equal or greater Might is not a legal target.
      if (
        spec.mightLessThanSource === true &&
        !triggerTargetLessMightThanSource(state, entry.instanceId, target)
      ) {
        return `Invalid trigger target ${target} for "${spec.description}" (rule 355.9 — Might is not less than the source's)`;
      }
      // Swap Locations (Tideturner) — 355.4.a: the target must not share the source's Location.
      if (
        spec.differentLocationFromSource === true &&
        !triggerTargetAtDifferentLocation(state, entry.instanceId, target)
      ) {
        return `Invalid trigger target ${target} for "${spec.description}" (rule 355.4.a — target shares the source's Location)`;
      }
      // B1b — 473.2: a "… here" target on a Battlefield-sourced Score trigger is
      // scoped to the Battlefield that Scored. The source has no CardInstance, so
      // it is addressed by the synthetic `bf:<index>` id on the entry; a target
      // sitting at any OTHER battlefield is rejected, never silently accepted.
      if (
        spec.scopeToSourceBattlefield === true &&
        !isAtSourceBattlefield(state, target, entry.instanceId, entry.bearerInstanceId)
      ) {
        return `Invalid trigger target ${target} for "${spec.description}" (rule 473.2 — target is not at the Battlefield that Scored)`;
      }
      // 811.1.d.3 — a play effect of a hidden permanent played from facedown: the target must be
      // at the battlefield the permanent was played to (same gate for enumeration and finalize).
      // 811.1.d.3 — an explicit different-location spec (Evelynn) is exempt: see playedFromFacedownTargetWithinBattlefield's caller in actions.ts.
      if (spec.differentLocationFromSource !== true && !playedFromFacedownTargetWithinBattlefield(state, entry, target)) {
        return `Invalid trigger target ${target} for "${spec.description}" (rule 811.1.d.3 — a play effect of a hidden permanent played from facedown must target a unit at the battlefield it was played to)`;
      }

      // ("… there") rejects a target sitting at any OTHER battlefield. The
      // choice itself is validated separately (triggerBattlefieldChoiceRejection);
      // here it is only the pair that must hold.
      if (
        spec.isValidAtBattlefield !== undefined &&
        battlefieldIndex !== undefined &&
        !spec.isValidAtBattlefield(state, target, battlefieldIndex, entry.controllerId)
      ) {
        return `Invalid trigger target ${target} for "${spec.description}" (rule 355.10.b / 355.10.d — target is not at the chosen battlefield ${battlefieldIndex})`;
      }
      prefix.push(target);
    }
  }
  return undefined;
}

/**
 * Finalize a Pending triggered ability onto the Chain (rules 402-406).
 *
 *  - 383.3.a.2 / 403.1: the controller declined a "you may" → removed from the
 *    chain and considered to have not triggered.
 *  - 403.4: not enough legal choices → removed from the Chain. 403.4.a: this
 *    is NOT an ability being countered (no counter record is written).
 *  - 407.2: otherwise the ability becomes a Finalized Chain Item.
 *
 * @param queueIndex index into state.triggerQueue.
 * @param options    the controller's choices for this ability.
 */
/**
 * R85 — pure legality check for a Battlefield chosen while PLAYING a Pending
 * triggered ability (355.10.b / 355.10.d: a Battlefield named as the scope of
 * an effect is a LOCATION choice, not a Card target).
 *
 * Returns the rejection reason, or `undefined` when the submitted index is
 * legal (or legitimately absent). Never mutates state: shared by
 * `validateFinalizeTriggerAction` (actions.ts), legal-action enumeration and
 * `finalizeTrigger` so validate and apply cannot diverge.
 */
export function triggerBattlefieldChoiceRejection(
  state: GameState,
  ability: Pick<TriggeredAbilityDefinition, "requiresBattlefieldChoice" | "battlefieldChoiceAllowed">,
  battlefieldIndex: number | undefined,
): string | undefined {
  if (ability.requiresBattlefieldChoice !== true) {
    // 355.10.d: a battlefield choice the ability's text does not name is
    // never silently ignored — the caller submitted a choice that would have
    // no effect.
    if (battlefieldIndex !== undefined) {
      return `triggered ability does not take a battlefield choice (rule 355.10.d)`;
    }
    return undefined;
  }
  if (battlefieldIndex === undefined) {
    // 403.2: the engine may not invent a player's choice.
    return `triggered ability requires choosing a battlefield (rule 355.10.d)`;
  }
  if (
    typeof battlefieldIndex !== "number" ||
    !Number.isInteger(battlefieldIndex) ||
    battlefieldIndex < 0 ||
    battlefieldIndex >= state.battlefields.length
  ) {
    return `triggered ability: battlefield choice ${String(battlefieldIndex)} is out of range (0..${state.battlefields.length - 1}, rule 355.10.d)`;
  }
  if (ability.battlefieldChoiceAllowed?.(state, battlefieldIndex) === false) return "The chosen battlefield is ineligible (355.10.d)";
  return undefined;
}

/**
 * R85 — 403.2: the same pure choose-one check `finalizeTrigger` runs at apply
 * time. An ability that declares `modes` requires exactly one declared mode
 * (the engine may not invent it, and may not accept an undeclared one); an
 * ability that declares none rejects any mode. Returns the rejection reason,
 * or `undefined`. Never mutates state.
 */
export function triggerModeRejection(
  ability: { modes?: readonly string[] },
  chosenMode: string | undefined,
  availableModes?: readonly string[],
): string | undefined {
  if (ability.modes === undefined) {
    if (chosenMode !== undefined) {
      return `triggered ability does not take a mode choice (rule 403.2)`;
    }
    return undefined;
  }
  if (chosenMode === undefined) {
    return `triggered ability requires choosing a mode (rule 403.2)`;
  }
  if (!ability.modes.includes(chosenMode)) {
    return `triggered ability: mode "${chosenMode}" is not one of the declared modes (${ability.modes.join(", ")}, rule 403.2)`;
  }
  const available = availableModes ?? ability.modes;
  if (!available.includes(chosenMode)) {
    return `triggered ability: mode "${chosenMode}" is not currently available (rule 403.2 / 203.3)`;
  }
  return undefined;
}

/**
 * choose right now. `availableModes` is the card's own live predicate (e.g.
 * "pay [Chaos]" is unavailable with no Chaos Power); the returned set is
 * intersected with the declared vocabulary so a malformed predicate can never
 * widen the choice. No RNG, no writes.
 */
export function triggerAvailableModes(
  state: GameState,
  entry: { instanceId: string; controllerId: PlayerId; entityId?: string; abilityIndex?: number },
  ability: { modes?: readonly string[]; modeOncePerTurn?: boolean; availableModes?: (state: GameState, controllerId: PlayerId, instanceId: string) => readonly string[] },
): readonly string[] {
  const declared = ability.modes;
  if (declared === undefined) return [];
  let modes = declared;
  if (ability.availableModes !== undefined) {
    const available = new Set(ability.availableModes(state, entry.controllerId, entry.instanceId));
    modes = modes.filter((mode) => available.has(mode));
  }
  // Per-Mode Once per Turn: drop modes already chosen this turn (403.2 / 383.3.e.1).
  if (ability.modeOncePerTurn === true && entry.entityId !== undefined && entry.abilityIndex !== undefined) {
    const { entityId, abilityIndex } = entry;
    modes = modes.filter((mode) => !modeChosenThisTurn(state, entityId, entry.instanceId, abilityIndex, mode));
  }
  return modes;
}

export function modalTriggerTargetChoices(state: GameState, entry: TriggerQueueEntry, ability: TriggerAbilitySpecification) {
  const [spec] = ability.targets;
  if (ability.targets.length !== 1 || !spec || spec.countMin !== 1 || spec.countMax !== 1 ||
      (spec.targetKind ?? "object") !== "object" || spec.boundTo || ability.requiresBattlefieldChoice || ability.requiresMoveDestination) {
    throw new UnsupportedRule("403.2", `triggered ability ${entry.entityId} #${entry.abilityIndex} requires a single chosen object for combined modes and targets`);
  }
  const candidates = legalSingleObjectTargets(state, entry, ability, spec);
  return triggerAvailableModes(state, entry, ability).flatMap(chosenMode => {
    if (spec.onlyForMode !== undefined && chosenMode !== spec.onlyForMode) return [{ chosenMode, targetInstanceIds: [] }];
    return candidates.filter(({ instanceId }) => spec.isValidForMode?.(state, instanceId, chosenMode, entry.controllerId) !== false)
      .map(({ instanceId }) => ({ chosenMode, targetInstanceIds: [instanceId] }));
  });
}

function legalSingleObjectTargets(state: GameState, entry: TriggerQueueEntry, ability: TriggerAbilitySpecification, spec: TriggerTargetSpec) {
  const locations = triggerBoardLocationsOf(spec, entry.entityId, entry.abilityIndex);
  return triggerTargetCandidates(state, entry.controllerId, spec.sourceZones, locations, spec.cardTypes)
    .filter(({ instanceId }) => {
      if (isHiddenFromOpponent(state, instanceId, entry.controllerId)) return false;
      if (findInvalidTriggerTarget(state, entry, ability, [instanceId]) !== undefined) return false;
      const tax = deflectTaxForTargets(state, entry.controllerId, [instanceId]);
      return tax === 0 || canPayDeflect(state.players[entry.controllerId], tax);
    });
}

export function triggerChoiceRejection(state: GameState, entry: TriggerQueueEntry, ability: TriggerAbilitySpecification | undefined,
  choice: { chosenMode?: string; targetInstanceIds?: readonly string[] }): string | undefined {
  const target = ability?.targets[0];
  if (ability?.costWithinInstruction?.kind === "xp" && target && !target.boundTo && !ability.modes &&
      (choice.targetInstanceIds?.length ?? 0) < target.countMin) return "Choose the required targets before spending XP (403.2)";
  if (ability && !ability.optional && !ability.modes && !ability.requiresBattlefieldChoice && !ability.requiresMoveDestination &&
      !ability.costWithinInstruction && !choice.targetInstanceIds?.length && ability.targets.length === 1 &&
      target?.excludeSource && target.countMin === 1 && target.countMax === 1 && !target.boundTo &&
      legalSingleObjectTargets(state, entry, ability, target).length > 0) {
    return "Another legal target is available and must be chosen (rule 403.4.b)";
  }
  if (ability?.modes && ability.targets.length) {
    const choices = modalTriggerTargetChoices(state, entry, ability);
    const targets = choice.targetInstanceIds ?? [];
    if (!choices.length && !ability.optional && choice.chosenMode === undefined && !targets.length) return undefined;
    if (!choices.some(option => option.chosenMode === choice.chosenMode && option.targetInstanceIds.length === targets.length && option.targetInstanceIds[0] === targets[0])) {
      return "Choose a legal mode and target for this triggered ability (rule 403.2)";
    }
    return undefined;
  }
  return triggerModeRejection(ability ?? {}, choice.chosenMode, triggerAvailableModes(state, entry, ability ?? {}));
}

function modeOnceKey(turn: number, entityId: string, instanceId: string, abilityIndex: number, mode: string): string {
  return `~modeOnce@t${turn}~${entityId}~${instanceId}~a${abilityIndex}~m${mode}`;
}

/** Has this ability's `mode` already been chosen this turn? Pure read. */
export function modeChosenThisTurn(
  state: GameState,
  entityId: string,
  instanceId: string,
  abilityIndex: number,
  mode: string,
): boolean {
  return (state.triggerPerformances?.[modeOnceKey(state.turnCount, entityId, instanceId, abilityIndex, mode)] ?? 0) > 0;
}

/** Record that `mode` was chosen this turn (cleared with the ledger, 317.2). */
export function recordModeChosen(
  state: GameState,
  entityId: string,
  instanceId: string,
  abilityIndex: number,
  mode: string,
): void {
  if (!state.triggerPerformances) state.triggerPerformances = {};
  const key = modeOnceKey(state.turnCount, entityId, instanceId, abilityIndex, mode);
  state.triggerPerformances[key] = (state.triggerPerformances[key] ?? 0) + 1;
}

export function triggerKillCount(cost: TriggeredAbilityDefinition["costWithinInstruction"]): number {
  if (cost?.kind === "killFriendlyGear") return 1;
  return cost?.kind === "killOtherFriendlyUnitsOrGear" ? cost.amount : 0;
}

export function triggerKillCandidates(state: GameState, entry: TriggerQueueEntry): CardInstance[] {
  const gearOnly = triggerAbilitySpecForEntry(state, entry)?.costWithinInstruction?.kind === "killFriendlyGear";
  return boardUnitsOrGears(state, entry.controllerId).filter(card => gearOnly ? isFaceUpGear(card) : card.instanceId !== entry.instanceId);
}

type StatusCost = Extract<TriggeredAbilityDefinition["costWithinInstruction"], { kind: "spendControlledStatus" }>;

export function statusPayers(state: GameState, controller: PlayerId, cost: StatusCost): CardInstance[] {
  if (cost.status === "buff") return buffedFriendlyUnits(state, controller).filter(card => !card.hidden);
  const legends = state.players.flatMap(player => legendZoneCardsOf(player));
  const pool = [...boardUnitsOrGears(state, controller), ...legends];
  return pool.filter(card => !card.hidden && card.controllerId === controller && empowerStackCount(card) > 0);
}

export function statusPaymentRejection(state: GameState, entry: TriggerQueueEntry, spec: TriggerAbilitySpecification | undefined,
  choice: { statusPayerId?: string; perform?: boolean; targetInstanceIds?: readonly string[] }): string | undefined {
  const cost = spec?.costWithinInstruction;
  if (!spec || cost?.kind !== "spendControlledStatus" || choice.perform === false) {
    return choice.statusPayerId === undefined ? undefined : "This action takes no status payer";
  }
  if (!statusPayers(state, entry.controllerId, cost).some(card => card.instanceId === choice.statusPayerId)) {
    return `Choose a controlled payer with ${cost.status} (740.4.a.2)`;
  }
  const count = choice.targetInstanceIds?.length ?? 0;
  if (count < (spec.targets[0]?.countMin ?? 0) || (spec.targets.length === 0 && count > 0)) {
    return "Invalid trigger target count for status payment";
  }
  return undefined;
}

export function selectedKillPayers(state: GameState, entry: TriggerQueueEntry, amount: number, ids: readonly string[]): CardInstance[] | undefined {
  if (ids.length !== amount || new Set(ids).size !== amount) return undefined;
  const candidates = new Map(triggerKillCandidates(state, entry).map(card => [card.instanceId, card]));
  const selected = ids.map(id => candidates.get(id));
  return selected.every((card): card is CardInstance => card !== undefined) ? selected : undefined;
}

/**
 * 403.1.b.1 — pure check: can the cost WITHIN this ability's instruction be
 * paid right now? Returns a rejection reason, or undefined when payable.
 * Shared by `validateFinalizeTriggerAction` (actions.ts) and `finalizeTrigger`
 * so validate and apply cannot diverge. Never mutates state.
 */
export function costWithinInstructionRejection(state: GameState, entry: TriggerQueueEntry): string | undefined {
  const spec = triggerAbilitySpecForEntry(state, entry);
  const cwi = spec?.costWithinInstruction;
  if (!spec || cwi === undefined) return undefined;
  const player = state.players[entry.controllerId];
  if (cwi.kind === "energy" && player.energyPool + getAvailableEnergy(player) < cwi.amount) return "Insufficient Energy to finalize";
  if (cwi.kind === "xp" && !canPayAdditionalXp(state, entry.controllerId, cwi.amount)) return "Insufficient XP to finalize";
  const source = findTriggerSourceInstance(state, entry);
  if (cwi.kind === "banishSelf" && (!source || source.controllerId !== entry.controllerId ||
      (entry.sourceObjectKey && entry.sourceObjectKey !== source.boardObjectKey))) return "Missing controlled source to banish";
  if (!spec.optional && cwi.kind === "exhaustSelf" && (!source || source.controllerId !== entry.controllerId ||
      (entry.sourceObjectKey !== undefined && entry.sourceObjectKey !== source.boardObjectKey))) return "Missing controlled source to exhaust";
  if (source === undefined) return undefined; // 383.2.c.2: removed before finalization, handled by the caller
  // 416.1.b: "exhaust me" needs a Ready source; an Exhausted source cannot pay.
  if (cwi.kind === "exhaustSelf" && source.exhausted) {
    return `triggered ability ${entry.entityId}: cost within instruction "exhaust me" is not payable (source is already exhausted, 416.1.b / 403.1.b.1)`;
  }
  // R85 — 403.1.b.1 / 423.1.a: "discard 1" needs a card in the controller's hand.
  if (cwi.discardHand !== undefined && (state.players[entry.controllerId]?.hand.length ?? 0) < cwi.discardHand) {
    return `triggered ability ${entry.entityId}: cost within instruction "discard ${String(cwi.discardHand)}" is not payable (hand is empty, 403.1.b.1 / 423.1.a)`;
  }
  return undefined;
}

/**
 * R85 — 403.1.b.1 / 423.1.a: pure check of the hand-card CHOICE that pays a
 * `discardHand` cost. The card is the PLAYER'S choice (never the engine's): it
 * is required when the ability declares the cost, must be in the controller's
 * hand, and is rejected where no such cost exists. Shared by
 * `validateFinalizeTriggerAction` and `finalizeTrigger`; never mutates state.
 */
export function costDiscardChoiceRejection(
  state: GameState,
  entry: TriggerQueueEntry,
  discardInstanceId: string | undefined,
): string | undefined {
  const cwi = triggerAbilitySpecForEntry(state, entry)?.costWithinInstruction;
  if (cwi?.discardHand === undefined) {
    return discardInstanceId === undefined
      ? undefined
      : `triggered ability ${entry.entityId}: no discard cost is declared, so discardInstanceId must be omitted (403.1.b.1)`;
  }
  if (discardInstanceId === undefined) {
    return `triggered ability ${entry.entityId}: the discard cost needs a hand card (discardInstanceId, 403.1.b.1 / 423.1.a)`;
  }
  const hand = state.players[entry.controllerId]?.hand ?? [];
  if (!hand.some((card) => card.instanceId === discardInstanceId)) {
    return `triggered ability ${entry.entityId}: ${discardInstanceId} is not in the controller's hand (423.1.a)`;
  }
  return undefined;
}

/**
 * 355.4 / 355.4.a — pure check of the Move Destination a Pending triggered
 * ability's controller names while playing it. Required iff the ability declares
 * `requiresMoveDestination`; it must be a Location `legalMoveDestinationsFor`
 * offers for the ability's target (the moved Unit, targets[0]). Shared by
 * `validateFinalizeTriggerAction` (actions.ts) and `finalizeTrigger` so validate
 * and apply cannot diverge. Never mutates state.
 */
export function triggerMoveDestinationRejection(
  state: GameState,
  ability: { requiresMoveDestination?: boolean },
  targets: readonly string[],
  moveDestination: "base" | number | undefined,
): string | undefined {
  if (ability.requiresMoveDestination !== true) {
    if (moveDestination !== undefined) {
      return `triggered ability does not take a move destination (rule 355.4)`;
    }
    return undefined;
  }
  if (moveDestination === undefined) {
    return `triggered ability requires choosing a move destination (rule 355.4)`;
  }
  const target = targets[0];
  if (target === undefined) {
    return `triggered ability: a move destination needs a target unit to move (rule 355.4)`;
  }
  if (!legalMoveDestinationsFor(state, target).includes(moveDestination)) {
    return `triggered ability: destination ${String(moveDestination)} is not a legal Move Destination for ${target} (rules 355.4 / 355.4.a)`;
  }
  return undefined;
}

export function finalizeTrigger(
  state: GameState,
  queueIndex: number,
  options: { perform?: boolean; targetInstanceIds?: string[]; battlefieldIndex?: number; chosenMode?: string; discardInstanceId?: string; statusPayerId?: string; moveDestination?: "base" | number } = {},
): void {
  const entry = triggerQueueOf(state)[queueIndex];
  if (!entry || !entry.pending) return;

  // WP-F — 727.1.c.1.b: if the Dependent Keyword's Condition has since made
  // this Triggered Ability Inactive, the Pending Item it already became is NOT
  // affected and proceeds with being played as normal. The check runs BEFORE
  // the definition lookup / 403.4 gate so "inactive" is never confused with
  // "removed from the Chain": only "removed" (the ability no longer exists)
  // falls through to the existing failure paths. With no Dependent Keyword
  // declared the classifier returns "active" and this branch is inert
  // (ZERO_CARD_DEPENDENCY).
  const keywordActivation = dependentKeywordStateOf(state, entry);
  if (keywordActivation === "inactive") {
    // 727.1.c.1.b: the item proceeds. Recorded for the resolution trace so an
    // Inactive-after-queueing finalization is auditable, never silent.
    state.resolutionTraces.push(
      `trigger-finalize:${entry.entityId}#${entry.abilityIndex} inactive-after-queue (727.1.c.1.b: chain item unaffected)`,
    );
  }

  const remove = (): void => {
    removeTriggerAt(state, queueIndex);
  };

  const isTokenGranted = entry.tokenGrantedAbilityId !== undefined;
  const isKeyword = entry.triggerKeyword !== undefined;
  const isDelayed = entry.delayedEffect !== undefined;
  const spec = triggerAbilitySpecForEntry(state, entry);
  if (spec === undefined) {
    if (isTokenGranted) {
      // 383.2.c.2: the token body left the Board (or lost the ability) before
      // finalization, so the Condition can no longer be evaluated.
      return remove();
    }
    if (isKeyword) {
      // 383.2.c.2: the keyword's source left the Board before finalization.
      return remove();
    }
    throw new UnsupportedRule(
      "383.3",
      `triggered ability ${entry.entityId} #${entry.abilityIndex} has no registered definition`,
    );
  }
  const ability = isTokenGranted || isKeyword || isDelayed
    ? undefined
    : triggeredAbilitiesOf(entry.entityId)?.[entry.abilityIndex];

  // 383.3.a.2: declining a "you may" removes it; it never triggered.
  const statusError = statusPaymentRejection(state, entry, spec, options);
  if (statusError) throw new Error(statusError);
  if (options.perform === false) {
    if (!spec.optional && spec.costWithinInstruction) throw new Error("A mandatory instruction cost cannot be declined");
    if (spec.optional && ability?.onceEachTurn) {
      const key = performanceKey(entry.entityId, entry.instanceId, entry.abilityIndex, entry.effectTextSourceId);
      (state.triggerPerformances ??= {})[key] ??= 0;
    }
    return remove();
  }

  const picks = options.targetInstanceIds ?? [];
  let killPayers: CardInstance[] | undefined;
  const killCount = triggerKillCount(spec.costWithinInstruction);
  if (killCount) {
    killPayers = selectedKillPayers(state, entry, killCount, picks);
    if (!killPayers) throw new Error("Invalid physical kill payment (357.2)");
  }
  const targets = killPayers ? [] : [...picks];

  // Round 9 / Round 5: reject unsupported source pools and unsupported trash
  // shapes for EVERY group BEFORE the 403.4 count gate: otherwise submitting
  // zero targets would silently remove the ability as "not enough legal
  // choices", hiding the unsupported spec.
  assertTriggerTargetSpecsSupported(spec, entry.entityId, entry.abilityIndex);

  // EVENT-SUBJECT BIND — a group bound to the triggering event's subject is
  // named by the ENGINE, never the player: the subject already rides the queue
  // entry (`eventSourceInstanceId`, populated by `captureEventSource`). Inject
  // it into the resolved targets so the effect reads it like any chosen target.
  // A missing subject is no legal choice → 403.4 removal (never a silent no-op
  // and never a different unit).
  const boundSpecs = (spec.targets ?? []).filter((s) => s.boundTo === "eventSubject");
  if (boundSpecs.length > 0) {
    if (spec.targets!.length !== 1) {
      throw new UnsupportedRule(
        "403.2",
        `triggered ability ${entry.entityId} #${entry.abilityIndex} declares boundTo "eventSubject" alongside other target groups — only a single-group shape is implemented`,
      );
    }
    const subject = entry.eventSourceInstanceId;
    if (subject === undefined) return remove();
    targets.length = 0;
    targets.push(subject);
  }

  // 403.4: not enough legal choices → remove from the Chain.
  const targetSpec = spec.targets[0];
  const required = targetSpec?.onlyForMode && options.chosenMode !== undefined && options.chosenMode !== targetSpec.onlyForMode
    ? 0 : targetSpec?.countMin ?? 0;
  const modeRejection = triggerChoiceRejection(state, entry, spec, options);
  if (modeRejection !== undefined) throw new Error(modeRejection);
  if (targets.length < required) return remove();

  // 355.9 / 403.2: the choices a triggered ability requires must be LEGAL.
  // The engine may neither invent a player's choice nor silently substitute an
  // invalid one for a valid one, so a submitted target that fails the spec is
  // REJECTED (fail loud) rather than quietly dropped or accepted. Legality is
  // checked per target against the previously chosen ones, exactly as the
  // spell-target path does (actions.ts validatePlayCardAction) — the spec
  // receives the chosen set WITHIN the group.
  const invalidTarget = findInvalidTriggerTarget(
    state,
    entry,
    { targets: spec.targets, declarativeEffects: spec.declarativeEffects },
    targets,
    options.battlefieldIndex,
  );
  if (invalidTarget !== undefined) throw new Error(invalidTarget);

  // 403.1.b.1 — a cost within the instruction must be payable BEFORE any write.
  const cwiRejection = costWithinInstructionRejection(state, entry);
  if (cwiRejection !== undefined) {
    if (!spec.optional) return remove();
    throw new Error(cwiRejection);
  }
  // R85 — 403.1.b.1 / 423.1.a: the discarded hand card is the player's choice.
  const discardChoiceRejection = costDiscardChoiceRejection(state, entry, options.discardInstanceId);
  if (discardChoiceRejection !== undefined) throw new Error(discardChoiceRejection);


  // is a LOCATION choice made while PLAYING the ability (here, at
  // finalization), never a Card target and never a resolution-time decision.
  // Checked BEFORE the first state write so a bad index cannot half-finalize.
  const battlefieldRejection = triggerBattlefieldChoiceRejection(
    state,
    spec,
    options.battlefieldIndex,
  );
  if (battlefieldRejection !== undefined) throw new Error(battlefieldRejection);
  // 355.4 — the Move Destination is a LOCATION choice made while playing the ability,
  // checked against the moved Unit before the first state write (never half-finalize).
  const moveDestinationRejection = triggerMoveDestinationRejection(
    state,
    spec,
    targets,
    options.moveDestination,
  );
  if (moveDestinationRejection !== undefined) throw new Error(moveDestinationRejection);
  if (spec.requiresMoveDestination === true && options.moveDestination !== undefined) {
    entry.chosenMoveDestination = options.moveDestination;
  }
  // "缺省不写入": an ability without the requirement keeps its Pending entry
  // exactly as before (no key, byte-identical serialization).
  if (spec.requiresBattlefieldChoice === true && options.battlefieldIndex !== undefined) {
    entry.chosenBattlefieldIndex = options.battlefieldIndex;
  }
  if (spec.modes !== undefined && options.chosenMode !== undefined) {
    entry.chosenMode = options.chosenMode;
  }

  const source = findTriggerSourceInstance(state, entry);

  // located by its synthetic `bf:<index>` id and its controller snapshot.
  const battlefieldSource = isBattlefieldSourceInstanceId(entry.instanceId);
  // 383.2.c.2: the source is gone — it cannot be placed on the chain. Checked
  // BEFORE Deflect payment so a removed ability is never charged.
  //
  // Round 20 Stream C exception: a `died` ([Deathknell]) trigger is BY
  // DEFINITION sourced from a card that is no longer on the Board. Its
  // controller and identity come from the death snapshot, so the ability still
  // finalizes onto the Chain; the definition's Effect must not read the source
  // object (Watchful Sentry only draws for `item.controllerId`).
  //
  // R84 — the same exception applies to `banished`: the 124.1 reset has already
  // moved the card to Banishment, and the ability was evaluated from the
  // BanishRecord snapshot in `queueBanishedTriggers`. `entry.controllerId` is
  // that pre-reset controller; the Effect must likewise not read the live card.
  //

  // card is already in its owner's Trash when "When I am discarded" finalizes,
  // so it is not a Board source; `entry.controllerId` is the discard-time
  // snapshot taken by queueDiscardedTriggers (383.3.a).
  if (
    !source &&
    entry.eventKind !== "died" &&
    entry.eventKind !== "banished" &&
    !(entry.eventKind === "zoneTransition" && entry.eventSourceIsSelf && ability && observesOwnBoardExit(ability)) &&
    entry.eventKind !== "discarded" &&
    entry.eventKind !== "reflexive" &&
    // M4 (D11 / 393): a delayed ability outlives its creating spell (in Trash).
    entry.eventKind !== "delayedEffect" &&
    !battlefieldSource
  ) {
    return remove();
  }

  // ─── 430.2: a Triggered Ability that Adds resources resolves NOW ─────────
  //
  // "Triggered and activated abilities that Add resources finalize immediately
  //  when they are played ... and resolve as soon as they are finalized."
  // (core-20261009, 430.2.) "Priority and Focus will not pass from Add
  //  abilities being finalized or resolving. Any ongoing Task or step in the
  //  FEPR process is paused while they are being finalized and while they are
  //  resolving." (430.2.a.)
  //
  // So the Effect runs HERE, inside finalization, and the ability NEVER becomes
  // a Chain Item: there is no object for an opponent to respond to and no
  // Priority/Focus change. Everything the ordinary route below would do for an
  // item (chain push, 339.1 pass-sequence reset, 337.4 Priority handover) is
  // deliberately SKIPPED — each of those is a response window 430.2 forbids.
  //
  // The card path declares `addsResources`. The declaration is
  // validated to be choice-free, because 430.2 requires the ability to be
  // finalized the instant it triggers: a "you may" (403.1) or a target choice
  // (403.2) would demand a decision the engine may not invent.
  const delayedAdd = entry.delayedEffect?.kind === "addPowerAtNextMain" ? entry.delayedEffect : undefined;
  if (ability?.addsResources === true || delayedAdd) {
    if (
      ability?.optional === true ||
      (ability?.targets?.length ?? 0) > 0 ||
      ability?.cost !== undefined ||
      ability?.costWithinInstruction !== undefined
    ) {
      throw new UnsupportedRule(
        "430.2",
        `triggered ability ${entry.entityId} #${entry.abilityIndex} declares addsResources but requires a choice ` +
          `(optional / targets / cost) — 430.2 resolves it as soon as it is finalized and cannot pause for one`,
      );
    }
    state.finalizationCounter++;
    // No chainItemIdCounter: no Chain Item exists, so no id is consumed (the
    // counter is part of the replay-visible state and must not move for an
    // ability the Chain never saw).
    const item: ChainItem = {
      // R2 · 473.2 — a Battlefield carrier has no execution binding.
      ...(battlefieldSource ? {} : { executionBindingId: executionBindingFor(state, entry.entityId).bindingId }),
      chainItemId: `triggered-add-immediate-${state.finalizationCounter}`,
      ...(entry.excessAssigned !== undefined && { excessAssigned: entry.excessAssigned }),
      ...(entry.attachment && { attachment: entry.attachment }),
      ...(entry.paymentReceipt && { paymentReceipt: entry.paymentReceipt }),
      ...(entry.reflexiveReferents && { reflexiveReferents: entry.reflexiveReferents }),
      ...(entry.burnedCard && { burnedCard: entry.burnedCard }),
      instanceId: entry.instanceId,
      entityId: entry.entityId,
      controllerId: entry.controllerId,
      itemType: "triggeredAbility",
      effectText: spec.text,
      ...(delayedAdd && { delayedEffect: delayedAdd }),
      pending: false,
      // 430.2: resolved inside finalization; the audit fields say so, and the
      // item is never pushed to state.chain.
      resolved: true,
      status: "resolved",
      targetInstanceIds: targets,
      ...targetLocationSnapshotsOf(state, spec, targets),
      targetChainItemIds: [],
      repeatPaid: false,
      paidCost: { energy: 0, powerAmount: 0, powerDomain: "" },
      finalizedOrder: state.finalizationCounter,
      initiatedByTrigger: true,
      triggerAbilityIndex: entry.abilityIndex,

      // immediate Add ability ("When you play me, if you showed off, [Add] …").
      ...(entry.showOff === undefined || entry.showOff.length === 0
        ? {}
        : { showOff: entry.showOff.map(cloneShowOffRecord) }),
    };
    const log = (message: string) => state.resolutionTraces.push(message);
    if (ability) invokeTriggeredResolve(ability, { state, item, rng: undefined, log });
    else resolveDelayedEffect(state, item, log);
    releaseReflexiveTriggers(state, item);
    state.resolutionTraces.push(
      `triggered-add-immediate:${entry.entityId}#${entry.abilityIndex} (430.2)`,
    );
    remove();
    // 383.3.e.1: the ability WAS performed — count it against any once-each-turn
    // limit even though it never reached the Chain.
    if (!isDelayed) recordTriggerPerformance(state, entry.entityId, entry.instanceId, entry.abilityIndex, entry.effectTextSourceId);
    // Per-Mode Once per Turn: the immediate path also consumes the chosen mode.
    if (spec.modeOncePerTurn === true && entry.chosenMode !== undefined) {
      recordModeChosen(state, entry.entityId, entry.instanceId, entry.abilityIndex, entry.chosenMode);
    }
    // 430.2.a: Priority and Focus do NOT pass, and no pass sequence is broken —
    // nothing observable was added for another player to answer.
    return;
  }

  if (spec.costWithinInstruction?.discardHand !== undefined) {
    const payer = options.discardInstanceId!;
    if (!payDiscardCostFromHand(state, entry.controllerId, payer, { kind: "trigger", queueIndex, ...(targets.length && { targets }) })) return;
    recordTriggerDiscardCost(state, entry, payer);
  }
  finishTriggerCosts(state, entry, spec, targets, killPayers, options.statusPayerId);
}

function recordTriggerDiscardCost(state: GameState, entry: TriggerQueueEntry, payer: string): void {
  state.resolutionTraces.push(`trigger-cost-within-instruction:${entry.entityId}#${entry.abilityIndex} discardHand ${payer} (403.1.b.1 / 423.1.a)`);
}

export function resumeTriggerDiscardCost(state: GameState, queueIndex: number, payer: string, targets: string[] = []): void {
  const entry = triggerQueueOf(state)[queueIndex];
  const spec = entry && triggerAbilitySpecForEntry(state, entry);
  if (!entry?.pending || spec?.costWithinInstruction?.discardHand !== 1) throw new Error("Missing trigger awaiting discard payment");
  recordTriggerDiscardCost(state, entry, payer);
  finishTriggerCosts(state, entry, spec, targets);
}

function finishTriggerCosts(state: GameState, entry: TriggerQueueEntry, spec: TriggerAbilitySpecification,
  targets: string[], killPayers?: CardInstance[], statusPayerId?: string): void {
  const isTokenGranted = entry.tokenGrantedAbilityId !== undefined;
  const isKeyword = entry.triggerKeyword !== undefined;
  const isDelayed = entry.delayedEffect !== undefined;
  const ability = isTokenGranted || isKeyword || isDelayed ? undefined : triggeredAbilitiesOf(entry.entityId)?.[entry.abilityIndex];
  const battlefieldSource = isBattlefieldSourceInstanceId(entry.instanceId);
  // 403.1.b.1 / 405.1: the cost within the instruction is PAID here, at
  // finalization, before the item is placed on the Chain. The payability check
  // above guarantees this cannot fail. `exhaustSelf` (416.1.b) and `killSelf`
  // (428.1) are the two implemented shapes; both need a Board permanent source.
  if (spec.costWithinInstruction !== undefined) {
    const source = findTriggerSourceInstance(state, entry);
    if (battlefieldSource || source === undefined) {
      throw new UnsupportedRule("403.1.b.1", `costWithinInstruction on ${entry.entityId} needs a Board permanent source`);
    }
    if (spec.costWithinInstruction.kind === "spendControlledStatus") {
      const payerId = statusPayerId!;
      const status = spec.costWithinInstruction.status;
      let paid: boolean;
      if (status === "buff") paid = spendBuff(state, payerId);
      else if (isUnitInstance(findBoardCard(state, payerId))) paid = disempowerUnit(state, payerId);
      else paid = disempowerSource(state, payerId);
      if (!paid) throw new Error(`Unable to spend ${status} from ${payerId}`);
      state.resolutionTraces.push(`trigger-cost-within-instruction:${entry.entityId} spent ${status} from ${payerId} (740.4.a.2)`);
    } else if (spec.costWithinInstruction.kind === "energy") {
      if (!payEnergy(state.players[entry.controllerId], spec.costWithinInstruction.amount)) throw new Error("Insufficient Energy to finalize");
    } else if (spec.costWithinInstruction.kind === "xp") {
      if (!payAdditionalXp(state, entry.controllerId, spec.costWithinInstruction.amount)) throw new Error("Insufficient XP to finalize");
    } else if (spec.costWithinInstruction.kind === "banishSelf") {
      moveCardToZone(state, source, "banishment", { banishSource: entry.entityId });
    } else if (spec.costWithinInstruction.kind === "killSelf") {
      killPayers = [source];
    } else if (spec.costWithinInstruction.kind === "exhaustSelf") {
      // 416.1.b: exhaust the source Permanent as part of finalizing the ability.
      // Through markExhausted so the becameExhausted trigger event is emitted once.
      markExhausted(state, source, entry.controllerId);
      state.resolutionTraces.push(
        `trigger-cost-within-instruction:${entry.entityId}#${entry.abilityIndex} exhaustSelf (403.1.b.1)`,
      );
    }
  }

  if (ability?.cost) {
    state.chainItemIdCounter++;
    const item: ChainItem = {
      ...(entry.attachment && { attachment: entry.attachment }),
      ...(entry.excessAssigned !== undefined && { excessAssigned: entry.excessAssigned }),
      ...(entry.paymentReceipt && { paymentReceipt: entry.paymentReceipt }),
      ...(entry.reflexiveReferents && { reflexiveReferents: entry.reflexiveReferents }),
      ...(entry.burnedCard && { burnedCard: entry.burnedCard }),
      // R2 · 473.2 — a Battlefield carrier has no execution binding.
      ...(battlefieldSource ? {} : { executionBindingId: executionBindingFor(state, entry.entityId).bindingId }),
      chainItemId: `chain-${state.chainItemIdCounter}`,
      instanceId: entry.instanceId,
      entityId: entry.entityId,
      controllerId: entry.controllerId,
      itemType: "triggeredAbility",
      effectText: ability.ruleBasis,
      pending: true,
      resolved: false,
      status: "pending",
      targetInstanceIds: targets,
      ...targetLocationSnapshotsOf(state, spec, targets),
      targetChainItemIds: [],
      repeatPaid: false,
      paidCost: { energy: 0, powerAmount: 0, powerDomain: "" },
      finalizedOrder: null,
      initiatedByTrigger: true,
      triggerAbilityIndex: entry.abilityIndex,
      ...(entry.sourceObjectKey !== undefined && { triggerSourceObjectKey: entry.sourceObjectKey }),
      // R85 — 355.10.d: the Location choice rides to resolution on the SAME
      // ChainItem field spells use. Absent when the ability names none, so
      // every pre-R85 item serializes byte-identically.
      ...(entry.chosenBattlefieldIndex === undefined
        ? {}
        : { battlefieldChoice: entry.chosenBattlefieldIndex }),
      // R85 — 403.2: the choose-one mode rides to resolution; absent otherwise.
      ...(entry.chosenMode === undefined ? {} : { chosenMode: entry.chosenMode }),
      // 355.4 — the Move Destination rides to resolution on the cost path too (same field).
      ...(entry.chosenMoveDestination === undefined ? {} : { moveDestination: entry.chosenMoveDestination }),
      // 383.2.c: snapshotBearer rides on the cost path too (set only when the
      // ability declares snapshotBearer, so other items are unchanged).
      ...(entry.bearerInstanceId === undefined
        ? {}
        : { triggerBearerInstanceId: entry.bearerInstanceId }),
      // M2 — the fee path finalizes the copy too: an extra-trigger copy names its ordinal
      // here as well, so its cost / may decision is its own (absent on every original).
      ...(entry.extraOrdinal === undefined ? {} : { triggerExtraOrdinal: entry.extraOrdinal }),
    };
    if (entry.eventSourceInstanceId !== undefined) item.triggerEventSourceInstanceId = entry.eventSourceInstanceId;
    if (entry.eventOrdinal !== undefined) item.triggerEventOrdinal = entry.eventOrdinal;
    if (entry.eventBattlefieldIndex !== undefined) {
      item.triggerEventBattlefieldIndex = entry.eventBattlefieldIndex;
    }
    if (entry.eventMoveOrigin !== undefined) {
      item.triggerEventMoveOrigin = entry.eventMoveOrigin;
    }
    if (entry.playedFromFacedown !== undefined) {
      (item as ChainItem & { triggerPlayedFromFacedown?: true }).triggerPlayedFromFacedown =
        entry.playedFromFacedown;
    }

    // item so "if you showed off" reads the same locked snapshot.
    if (entry.showOff !== undefined && entry.showOff.length > 0) {
      item.showOff = entry.showOff.map(cloneShowOffRecord);
    }
    state.chain.push(item);
    recordEnemyChoice(state, item, spec.targets);
    // Irelia - Fervent / Blade Dancer: "When you choose …" (355.7). The targets were chosen by the player
    // just now (355.5 / 355.8), so `chosen` fires here, at the same Chain entry as the spell path.
    // A Pick (355.7, selectionMode "picks") is not a choice and does not fire it.
    if (!targetGroupsAreAllPicks(spec.targets)) emitChosenEvents(state, item);
    removeTriggerAt(state, triggerQueueOf(state).indexOf(entry));
    (state as GameState & { pendingTriggerCost?: {
      chainItemId: string;
      playerId: PlayerId;
      entityId: string;
      instanceId: string;
      abilityIndex: number;
      cost: NonNullable<TriggeredAbilityDefinition["cost"]>;
    } }).pendingTriggerCost = {
      chainItemId: item.chainItemId,
      playerId: entry.controllerId,
      entityId: entry.entityId,
      instanceId: entry.instanceId,
      abilityIndex: entry.abilityIndex,
      cost: ability.cost,
      ...(entry.effectTextSourceId && { effectTextSourceId: entry.effectTextSourceId }),
    };
    state.chainPassSequence = [];
    state.priorityHolderId = entry.controllerId;
    return;
  }

  // Deflect additional cost (rule 809.1.c / 809.1.d):
  // Opponents' choices of Deflect targets cost Universal Power.
  // Must pay BEFORE placing on the Chain and BEFORE removing from Pending.
  // If payment fails, fail loud: throw a bare Error without modifying Chain or Pending.
  if (targets.length > 0) {
    // Deflect ignore is spell-only (own play cost); abilities never ignore it. Heisho (P1b-1) is location-based and applies inside deflectTaxForTargets.
    const deflectTax = deflectTaxForTargets(state, entry.controllerId, targets);
    if (deflectTax > 0) {
      const player = state.players[entry.controllerId];
      if (!payDeflect(player, deflectTax)) {
        throw new Error(
          `finalizeTrigger: insufficient resources for triggered ability Deflect cost (requires ${deflectTax} Universal Power)`,
        );
      }
    }
  }

  // 404.1.b: no cost to pay, so Pay Costs (404) is a no-op. The item keeps an
  // audit record of 0 — never a payment (rule 206.1 forbids reading paidCost
  // for cost questions anyway).
  state.finalizationCounter++;
  state.chainItemIdCounter++;
  // A token-body triggered ability has no CardDefinition and no execution
  // binding (its effect is the token's own resolve, timing.ts).
  const tokenBody = !isTokenGranted && !isKeyword && !isDelayed && isTokenTriggerEntity(entry.entityId);
  // R2 · 473.2 — a Battlefield definition is a Battlefield-type carrier with no
  // compiled execution binding; its Effect is the ability's own `resolve`.
  const item: ChainItem = {
    ...(isTokenGranted || isKeyword || isDelayed || tokenBody || battlefieldSource
      ? {}
      : { executionBindingId: executionBindingFor(state, entry.entityId).bindingId }),
    ...(entry.reflexiveReferents === undefined ? {} : { reflexiveReferents: entry.reflexiveReferents }),
    ...(entry.attachment && { attachment: entry.attachment }),
    ...(entry.paymentReceipt && { paymentReceipt: entry.paymentReceipt }),
    ...(entry.burnedCard && { burnedCard: entry.burnedCard }),
    ...(entry.excessAssigned !== undefined && { excessAssigned: entry.excessAssigned }),
    ...(entry.sourceObjectKey && { triggerSourceObjectKey: entry.sourceObjectKey }),
    ...(entry.deathLocation === undefined ? {} : { triggerDeathLocation: entry.deathLocation }),
    ...(entry.eventOrdinal === undefined ? {} : { triggerEventOrdinal: entry.eventOrdinal }),

    // ordinary play item, so pre-existing items serialize byte-identically.
    ...(entry.playedFromFacedown === undefined
      ? {}
      : { triggerPlayedFromFacedown: entry.playedFromFacedown }),

    // ability item. Absent on every ordinary trigger, so serialization is
    // unchanged for pre-existing cards.
    ...(entry.showOff === undefined || entry.showOff.length === 0
      ? {}
      : { showOff: entry.showOff.map(cloneShowOffRecord) }),

    // Gated to cardPlayed so unitDied/becomesMighty items keep their previous
    // serialization byte-for-byte.
    ...(entry.bearerInstanceId === undefined
      ? {}
      : { triggerBearerInstanceId: entry.bearerInstanceId }),
    // VEX — unitPlayed also carries the played unit's instance to resolution.
    ...((entry.eventKind === "cardPlayed" || entry.eventKind === "moved" || entry.eventKind === "unitPlayed" ||
      entry.eventKind === "attacked" ||
      ability?.captureEventSource === true) &&
    entry.eventSourceInstanceId !== undefined
      ? { triggerEventSourceInstanceId: entry.eventSourceInstanceId }
      : {}),
    // 359.3.f.3: retain a Move destination or an opt-in event Battlefield
    // referent even after the source/event subject moves or leaves the Board.
    ...(entry.eventBattlefieldEntityId !== undefined && { triggerEventBattlefieldEntityId: entry.eventBattlefieldEntityId }),
    ...((entry.eventKind === "moved" || entry.playedFromFacedown || ability?.captureEventBattlefield) &&
    entry.eventBattlefieldIndex !== undefined
      ? { triggerEventBattlefieldIndex: entry.eventBattlefieldIndex }
      : {}),
    // Akali, Deadly Weapon — the origin Battlefield of the triggering Move (383.4).
    ...(entry.eventKind === "moved" && entry.eventFromBattlefieldIndex !== undefined
      ? { triggerEventFromBattlefieldIndex: entry.eventFromBattlefieldIndex }
      : {}),
    ...(entry.eventKind === "moved" && entry.eventMoveOrigin !== undefined
      ? { triggerEventMoveOrigin: entry.eventMoveOrigin }
      : {}),
    // R85 legend — a Score-shaped (conquered/held) source carries the Scored
    // Battlefield the same way, so a Legend's "that battlefield" can be read
    // at resolution. Not byte-identical for pre-existing Legend `held` entries
    // (Vex gains this optional field); Golden replays are unchanged and replay
    // semantics are unchanged.
    ...((entry.eventKind === "conquered" || entry.eventKind === "held") &&
    entry.eventBattlefieldIndex !== undefined
      ? { triggerEventBattlefieldIndex: entry.eventBattlefieldIndex }
      : {}),
    // R85 — 355.10.d: see the cost path above; same field, same omission rule.
    ...(entry.chosenBattlefieldIndex === undefined
      ? {}
      : { battlefieldChoice: entry.chosenBattlefieldIndex }),
    // R85 — 403.2: see the cost path above; same field, same omission rule.
    ...(entry.chosenMode === undefined ? {} : { chosenMode: entry.chosenMode }),
    // 355.4 — the Move Destination rides to resolution on the SAME ChainItem field spells use.
    ...(entry.chosenMoveDestination === undefined ? {} : { moveDestination: entry.chosenMoveDestination }),
    chainItemId: `chain-${state.chainItemIdCounter}`,
    instanceId: entry.instanceId,
    entityId: entry.entityId,
    controllerId: entry.controllerId,
    itemType: "triggeredAbility",
    effectText: isTokenGranted || isKeyword || isDelayed ? spec.text : ability!.ruleBasis,
    pending: false,
    resolved: false,
    status: "finalized",
    targetInstanceIds: targets,
    ...targetLocationSnapshotsOf(state, spec, targets),
    targetChainItemIds: [],
    repeatPaid: false,
    paidCost: { energy: 0, powerAmount: 0, powerDomain: "" },
    finalizedOrder: state.finalizationCounter,
    /**
     * 340.2.a / 346.1: this chain item was NOT "played", it was triggered. The
     * flag is what stops Focus from passing when the chain closes.
     */
    initiatedByTrigger: true,
    ...(isKeyword
      ? { triggerKeyword: entry.triggerKeyword }
      : isDelayed
        ? { delayedEffect: { ...entry.delayedEffect!, sourceSpell: { ...entry.delayedEffect!.sourceSpell } } }
        : { triggerAbilityIndex: entry.abilityIndex }),
    // M2 — an extra-trigger copy names its ordinal; absent on every original.
    ...(entry.extraOrdinal === undefined ? {} : { triggerExtraOrdinal: entry.extraOrdinal }),
    ...(entry.visionGrantSourceInstanceId !== undefined && { visionGrantSourceInstanceId: entry.visionGrantSourceInstanceId }),
    ...(isTokenGranted
      ? { triggerGrantedAbilityId: entry.tokenGrantedAbilityId }
      : {}),
    // 402.1: this Chain Item has no card representing it; the source stays put.
  };
  if (killPayers) {
    const payers = killPayers;
    const payerIds = payers.map(card => card.instanceId);
    withDeathBatch(state, () => killSimultaneousPermanents(state, payers, "effect-kill"));
    if (state.pendingReplacementChoice) {
      entry.awaitingKillPayment = { item, payerIds };
      return;
    }
    item.paidKillPayerIds = payerIds;
  }
  publishFinalizedTrigger(state, entry, item, spec);
}

export function finishTriggerKillPayment(state: GameState): void {
  if (state.pendingReplacementChoice) return;
  const entry = triggerQueueOf(state).find(candidate => candidate.awaitingKillPayment);
  if (!entry?.awaitingKillPayment) return;
  const { item, payerIds } = entry.awaitingKillPayment;
  delete entry.awaitingKillPayment;
  item.paidKillPayerIds = payerIds;
  publishFinalizedTrigger(state, entry, item, triggerAbilitySpecForEntry(state, entry)!);
}

function publishFinalizedTrigger(state: GameState, entry: TriggerQueueEntry, item: ChainItem, spec: TriggerAbilitySpecification): void {
  const ability = item.triggerAbilityIndex === undefined ? undefined : triggeredAbilitiesOf(entry.entityId)?.[item.triggerAbilityIndex];
  (spec.onFinalize ?? ability?.onFinalize)?.(state, item);
  state.chain.push(item);
  recordEnemyChoice(state, item, spec.targets);
  // Irelia - Fervent / Blade Dancer: "When you choose …" (355.7). Same producer as the spell path (355.5 / 355.8);
  // a Pick (selectionMode "picks") selects nothing and does not fire `chosen`.
  if (!targetGroupsAreAllPicks(spec.targets)) emitChosenEvents(state, item);
  removeTriggerAt(state, triggerQueueOf(state).indexOf(entry));
  finishTriggerFinalization(state, entry, spec);
}

export function finalizePaidTrigger(state: GameState, item: ChainItem, payment: NonNullable<GameState["pendingTriggerCost"]> & { effectTextSourceId?: string }): void {
  const ability = triggeredAbilitiesOf(payment.entityId)![payment.abilityIndex]!;
  item.pending = false;
  item.status = "finalized";
  item.finalizedOrder = ++state.finalizationCounter;
  item.paidCost = { energy: payment.cost.energy, powerAmount: payment.cost.powerAmount, powerDomain: payment.cost.powerDomain };
  ability.onFinalize?.(state, item);
  finishTriggerFinalization(state, { ...payment, controllerId: item.controllerId, chosenMode: item.chosenMode, extraOrdinal: item.triggerExtraOrdinal }, ability);
}

function finishTriggerFinalization(state: GameState, entry: Pick<TriggerQueueEntry, "entityId" | "instanceId" | "abilityIndex" | "controllerId" | "chosenMode" | "extraOrdinal" | "effectTextSourceId" | "delayedEffect">, spec: { modeOncePerTurn?: boolean }): void {
  const ability = triggeredAbilitiesOf(entry.entityId)?.[entry.abilityIndex];

  // 383.3.e.1: count this performance toward the once-each-turn limit. A
  // Battlefield source writes the ledger only for an ONCE-EACH-TURN ability,
  // so an ordinary Score ability never touches `triggerPerformances`.
  // M2: an extra copy is not a separate performance of the printed ability.
  if (!entry.delayedEffect && entry.extraOrdinal === undefined && (!isBattlefieldSourceInstanceId(entry.instanceId) || ability?.onceEachTurn === true)) {
    recordTriggerPerformance(state, entry.entityId, entry.instanceId, entry.abilityIndex, entry.effectTextSourceId);
  }
  // Per-Mode Once per Turn: mark ONLY the chosen mode.
  if (spec.modeOncePerTurn === true && entry.chosenMode !== undefined) {
    recordModeChosen(state, entry.entityId, entry.instanceId, entry.abilityIndex, entry.chosenMode);
  }

  // 347.2.a: a spell or ability played during a Showdown breaks the all-passed
  // Focus sequence.
  state.showdownPassSequence = [];
  // 339.1: items were added to the Chain, so the Priority pass round restarts.
  state.chainPassSequence = [];
  // 337.4: the controller of the next item on the chain gains Priority.
  state.priorityHolderId = entry.controllerId;
}

// ─── Automatic finalization of choice-free abilities ─────────

/**
 * Finalize every queued ability whose condition needs NO choice (no "you may",
 * no targets). Those are placed on the Chain by the engine itself; anything
 * requiring a decision stays Pending for the controller's `finalizeTrigger`.
 *
 * @returns the number of abilities finalized.
 */
export function autoFinalizeTriggers(state: GameState): number {
  let count = 0;
  while (true) {
    const choices = nextTriggerChoices(state);
    if (!choices.length) return count;
    if (choices.every(entry => {
      const spec = triggerAbilitySpecForEntry(state, entry);
      return !spec?.optional && spec?.costWithinInstruction?.kind === "exhaustSelf" &&
        costWithinInstructionRejection(state, entry) !== undefined;
    })) {
      for (const entry of choices) removeTriggerAt(state, triggerQueueOf(state).indexOf(entry));
      continue;
    }
    if (choices.length !== 1) return count;
    const entry = choices[0]!;
    const spec = triggerAbilitySpecForEntry(state, entry);
    if (!spec || spec.optional || spec.targets.length || spec.requiresBattlefieldChoice || spec.requiresMoveDestination ||
        spec.modes || spec.costWithinInstruction || triggeredAbilitiesOf(entry.entityId)?.[entry.abilityIndex]?.cost) return count;
    const index = triggerQueueOf(state).indexOf(entry);
    finalizeTrigger(state, index, {});
    count++;
  }
}

// ─── Detection + finalization ────────────────────────────────

/**
 * Detect the triggered abilities the given events fulfilled and finalize the
 * choice-free ones onto the Chain (383.3 / 407.2).
 *
 * Called by the post-action trigger pass and — with no new events — by
 * `timing.resolveNewestFinalized` after a resolution, so an ability triggered
 * BY a resolution is picked up before the game moves on (336.1). It never
 * resolves anything: the caller's FEPR loop owns resolution.
 *
 * @returns the number of abilities finalized.
 */
export function checkAndFinalizeTriggers(
  state: GameState,
  events: readonly TriggerEvent[] = [],
): number {
  collectTriggeredAbilities(state, events);
  return autoFinalizeTriggers(state);
}

// ─── The post-action trigger pass ────────────────────────────

/**
 * Run the trigger pass for one completed action or turn step.
 *
 * This is the SINGLE entry point for trigger handling: given the events a
 * process produced, it DETECTS the abilities they fulfilled, ORDERS them
 * (383.3.d/383.3.d.1) and FINALIZES the choice-free ones onto the Chain.
 *
 * It deliberately does NOT resolve them. A finalized triggered ability sits on
 * the Chain exactly like a played card, and other players must first get their
 * opportunity to play Reactions (338.1.a.2 / 407.4: "Other players have an
 * opportunity to play Reactions before the resolution of spells and
 * abilities"). Resolution is driven by the existing FEPR machinery —
 * passPriority → 339.1 → 340.1 resolveNewestFinalized — which this module
 * reuses rather than duplicating. That is also why no RNG is consumed here:
 * detection and ordering are pure functions of state.
 */
export function runTriggerPass(
  state: GameState,
  events: readonly TriggerEvent[],
): void {
  checkAndFinalizeTriggers(state, events);
  finishDeferredShowdownChain(state);
}

// ─── Queries used by callers ─────────────────────────────────

/** Pending trigger entries awaiting the controller's finalization (rule 402). */
export function pendingTriggers(state: GameState): TriggerQueueEntry[] {
  return triggerQueueOf(state).filter((e) => e.pending);
}

/**
 * 340.2.a / 346.1: when the last item on the chain resolves and the turn
 * returns to an Open State during a Showdown, Focus passes to the next player
 * — UNLESS the chain was initiated by a triggered ability (or an Add ability).
 * timing.ts consults this instead of passing Focus unconditionally.
 */
export function chainOpenedByTrigger(item: ChainItem): boolean {
  return item.initiatedByTrigger === true;
}
