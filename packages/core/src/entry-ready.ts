// packages/core/src/entry-ready.ts
// P1a — 369.3 entry replacement: the single read point for the "enters ready"
// replacements that depend on HOW a Unit entered the Board (143.4 / 184.1).
// `entryReadyReplacement` reads only the replacement effects that live on other
// permanents or on the turn record.
// P4-A1 — `unitEntryState` is the single formula for a Unit's entry state when
// it is played (143.4 / 369.3): it ORs the card-printed states (entersReady,
// entersReadyIf, levelEntersReady, entersReadyIfShowedOff, paid [Accelerate])
// with `entryReadyReplacement`. Call sites keep the assignment
// (`card.exhausted = !unitEntryState(...).ready`) and every other entry step.
// Pure reads of live state: no cache, no new GameState field, no side effects.
import type { CardInstance, GameState, PlayerId, ShowOffRecord } from "./types.js";
import type { CardDefinition } from "./carddefs.js";
import { getCardDefinition } from "./carddefs.js";
import { didShowOff } from "./show-off.js";
import { playedSpellThisTurn } from "./turn-ledger.js";
import { nextPlayEffects } from "./next-play-entitlement.js";
import { baseUnitsControlledBy } from "./base-control.js";
import { entersReadyConditionMet, friendlyUnitsEnterReadyFor } from "./battlefield-control.js";

/** 369.3 — one entry of a Unit (or token) into the Board, described by the facts the replacements read. */
export interface EntryReplacement {
  /** The entering object. `instanceId` decides "other" (never the source itself). */
  unit: { instanceId: string; cardType: string; entityId: string };
  /** Controller of the object at the moment it becomes a Board object (182). */
  controllerAtEntry: PlayerId;
  /**
   * True only for a play (383.4 / 811): hand, trash, facedown, or an effect that
   * plays the Unit. Create token, move and placement by effect are false.
   */
  viaPlay: boolean;
  /** The player performing the play; for non-play entries, the player whose effect places the object. */
  playingPlayer: PlayerId;
  /** Where the object enters: Base, or a Battlefield. */
  destination: "base" | "battlefield";
  /** Controller of the destination Battlefield at entry; undefined for Base, null for an uncontrolled Battlefield. */
  destinationControllerAtEntry: PlayerId | null | undefined;
}

/**
 * 369.3 — true when a replacement effect makes this entry READY. Every predicate
 * requires a Unit (Gear tokens keep their exhausted default, 184.1 / 187.5).
 */
export function entryReadyReplacement(state: GameState, entry: EntryReplacement): boolean {
  if (entry.unit.cardType !== "Unit") return false;
  return friendlyUnitsEnterReadyFor(state, entry.controllerAtEntry)
    || (entry.viaPlay && nextPlayEffects(state, entry.playingPlayer, "Unit").some(effect => effect.entersReady))
    || bushwhackReady(state, entry)
    || confrontReady(state, entry)
    || allUnitsReady(state, entry)
    || playedToControlledBattlefieldReady(state, entry);
}

/** The card-printed fields `unitEntryState` reads; a `CardDefinition` satisfies it. */
export type EntryReadySource = Pick<
  CardDefinition,
  "entersReady" | "entersReadyIf" | "levelEntersReady" | "entersReadyIfShowedOff" | "entryReadyPayment"
> & { optionalImmobileEntry?: true };

export function immobileEntryElections<Choice extends object>(def: EntryReadySource | undefined, plays: Choice[]): Choice[] {
  return def?.optionalImmobileEntry ? plays.flatMap(play => [play, { ...play, enterReadyImmobile: true }]) : plays;
}

export function validImmobileEntry(def: EntryReadySource | undefined, elected: unknown): boolean {
  return elected === undefined || (elected === true && def?.optionalImmobileEntry === true);
}

export function applyUnitEntryState(state: GameState, unit: CardInstance, def: EntryReadySource | undefined,
  facts: UnitEntryFacts, enterReadyImmobile?: true): void {
  if (!validImmobileEntry(def, enterReadyImmobile)) throw new Error("Unavailable immobile entry election");
  unit.exhausted = !(enterReadyImmobile || unitEntryState(state, unit, def, facts).ready);
  if (enterReadyImmobile) unit.cannotMoveThisTurn = true;
}

export function entryReadyPaymentDomain(state: GameState, player: PlayerId, def?: EntryReadySource): string | undefined {
  const payment = def?.entryReadyPayment;
  return payment?.condition === "played-spell-this-turn" && playedSpellThisTurn(state, player) ? payment.powerDomain : undefined;
}

/**
 * Per-entry facts for `unitEntryState`: the `EntryReplacement` fields plus the
 * optional play-time facts only some paths know. An omitted optional fact is NOT
 * evaluated (its term contributes false) — a path that cannot supply it keeps
 * its current behaviour.
 */
export interface UnitEntryFacts extends Omit<EntryReplacement, "unit"> {
  /** [Accelerate] additional cost was paid for this play (Round 18 Stream C). */
  paidAccelerate?: boolean;
  paidEntryReady?: boolean;
  /** Show Off records this play locked (832.1.c.1), read for `entersReadyIfShowedOff`. */
  showOffRecords?: readonly ShowOffRecord[];
}

/**
 * 143.4 / 369.3 — the entry state of a played Unit. `ready` is true when any of
 * the printed / conditional / paid / replacement entry states applies; otherwise
 * the ordinary exhausted entry (143.4) stands. Terms short-circuit in the order
 * printed flag → entersReadyIf → replacements → paid [Accelerate] → Level XP →
 * Show Off; every term is a pure read.
 */
export function unitEntryState(
  state: GameState,
  unit: CardInstance,
  def: EntryReadySource | undefined,
  facts: UnitEntryFacts,
): { ready: boolean } {
  const ready = def?.entersReady === true
    || (def?.entersReadyIf !== undefined
      && entersReadyConditionMet(state, facts.controllerAtEntry, def.entersReadyIf, unit.entityId,
        facts.viaPlay ? facts.destination : undefined))
    || entryReadyReplacement(state, {
      unit,
      controllerAtEntry: facts.controllerAtEntry,
      viaPlay: facts.viaPlay,
      playingPlayer: facts.playingPlayer,
      destination: facts.destination,
      destinationControllerAtEntry: facts.destinationControllerAtEntry,
    })
    || facts.paidAccelerate === true
    || (facts.paidEntryReady === true && entryReadyPaymentDomain(state, facts.controllerAtEntry, def) !== undefined)
    || (def?.levelEntersReady !== undefined
      && state.players[facts.controllerAtEntry].xp >= def.levelEntersReady)
    || (def?.entersReadyIfShowedOff === true
      && didShowOff({ showOff: facts.showOffRecords }));
  return { ready };
}

/** Bushwhack (rad): "Friendly units enter ready this turn." Keyed on the controller at entry. */
function bushwhackReady(state: GameState, entry: EntryReplacement): boolean {
  return state.players[entry.controllerAtEntry].unitsEnterReadyThisTurn?.friendly === true;
}

/**
 * Confront (ogn): "Units you play this turn enter ready." Only a play (viaPlay)
 * by the recording player, under that player's control. 369.3 — create token,
 * move and effect placement are not plays.
 */
function confrontReady(state: GameState, entry: EntryReplacement): boolean {
  return entry.viaPlay
    && entry.controllerAtEntry === entry.playingPlayer
    && state.players[entry.playingPlayer].unitsEnterReadyThisTurn?.playedOnlyByPlayer === true;
}

/** Firebrand Raider#3: "Other units enter ready." Any player's face-up permanent; "other" by instanceId. */
function allUnitsReady(state: GameState, entry: EntryReplacement): boolean {
  return facedownFreeBoardPermanents(state).some((card) =>
    card.instanceId !== entry.unit.instanceId
    && getCardDefinition(card.entityId)?.allUnitsEnterReady === true,
  );
}

/**
 * The Exile (rad): "Units you play to battlefields you control enter ready."
 * `you` is the playing player; the destination Battlefield must be controlled by
 * that player at entry; the Legend must be on the Board under that player's control.
 */
function playedToControlledBattlefieldReady(state: GameState, entry: EntryReplacement): boolean {
  if (!entry.viaPlay || entry.destination !== "battlefield") return false;
  if (entry.destinationControllerAtEntry !== entry.playingPlayer) return false;
  return facedownFreeBoardPermanents(state).some((card) =>
    card.controllerId === entry.playingPlayer
    && getCardDefinition(card.entityId)?.unitsPlayedToControlledBattlefieldEnterReady === true,
  );
}

/**
 * Raider#4 (rad): "Units don't ready during the Awaken Phase." True while a
 * face-up permanent with the flag is on the Board. Read by turn.ts::readyAllUnits.
 */
export function unitsDontReadyInAwakenActive(state: GameState): boolean {
  return facedownFreeBoardPermanents(state).some((card) =>
    getCardDefinition(card.entityId)?.unitsDontReadyInAwaken === true,
  );
}

/**
 * Every face-up Board permanent (Base control view, every Battlefield's units and
 * Deploy Gear, every Legend Zone card). A facedown card (`hidden`) is not a
 * face-up permanent (107.3 / 811.6), so its printed abilities are not read.
 */
function facedownFreeBoardPermanents(state: GameState): CardInstance[] {
  const out: CardInstance[] = [];
  for (const playerId of [0, 1] as const) {
    for (const card of baseUnitsControlledBy(state, playerId)) out.push(card);
    const legend = state.players[playerId].legendZone;
    if (legend) out.push(legend);
  }
  for (const battlefield of state.battlefields) {
    for (const card of battlefield.units) out.push(card);
    for (const card of battlefield.deployGears ?? []) out.push(card);
  }
  return out.filter((card) => card.hidden !== true);
}
