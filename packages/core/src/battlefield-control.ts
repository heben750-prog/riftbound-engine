// packages/core/src/battlefield-control.ts
// Pure, derived predicates for "you/an opponent control(s) a battlefield".
// Reads BattlefieldState.controllerId (the authoritative control field); adds no state.
import type { CardInstance, GameState, PlayerId } from "./types.js";
import type { CardDefinition, EntersReadyCondition } from "./carddefs.js";
import { getCardDefinition } from "./carddefs.js";
import { isDragonIdentity, isMechIdentity } from "./unit-identity.js";
import { cardTagsOf } from "./card-tags.js";
import { attachedGearOf } from "./gear.js";
import { baseUnitsControlledBy } from "./base-control.js";
import { isUnitInstance } from "./unit-type.js";
import { turnLedgerCount, unitDiedThisTurn } from "./turn-ledger.js";
import { legendZoneCardsOf } from "./legend-zone.js";
import { isScoreNearVictory, opponentScoreNearVictory, victoryScoreFor } from "./victory.js";

/** Indices of battlefields currently controlled by `playerId`. */
export function battlefieldsControlledBy(state: GameState, playerId: PlayerId): number[] {
  const out: number[] = [];
  for (let i = 0; i < state.battlefields.length; i += 1) {
    if (state.battlefields[i]!.controllerId === playerId) out.push(i);
  }
  return out;
}

export function controlsAnyBattlefield(state: GameState, playerId: PlayerId): boolean {
  return battlefieldsControlledBy(state, playerId).length > 0;
}

export function opponentControlsAnyBattlefield(state: GameState, playerId: PlayerId): boolean {
  const other: PlayerId = playerId === 0 ? 1 : 0;
  return controlsAnyBattlefield(state, other);
}

/** "a battlefield with exactly N units there" — `playerId` controls it and has exactly N units at it. */
export function controlsBattlefieldWithExactly(
  state: GameState, playerId: PlayerId, n: number,
): boolean {
  for (const i of battlefieldsControlledBy(state, playerId)) {
    // A facedown (Hidden) card is not a Unit (107.3 / 811.6): it is not counted.
    const count = state.battlefields[i]!.units.filter(
      (u) => u.controllerId === playerId && u.hidden !== true,
    ).length;
    if (count === n) return true;
  }
  return false;
}

/**
 * Round 53 WP-B — resolve a `CardDefinition.entersReadyIf` condition at the
 * moment a Unit becomes a board object (143.4). The single read point is
 * `actions.ts::applyPlayUnit`; the union is closed so an unknown condition can
 * never silently pass.
 */
export function entersReadyConditionMet(
  state: GameState,
  playerId: PlayerId,
  condition: EntersReadyCondition,
  sourceEntityId?: string,
  playDestination?: "base" | "battlefield",
): boolean {
  switch (condition) {
    case "played-to-battlefield":
      return playDestination === "battlefield";
    case "opponent-controls-battlefield":
      return opponentControlsAnyBattlefield(state, playerId);
    case "you-control-no-other-units":
      return controlledUnitCount(state, playerId) === 0;
    case "hand-at-most-2":
      // sfd-027-221 — "If you have two or fewer cards in your hand, I enter
      // ready." The played card has already left the hand.
      return state.players[playerId].hand.length <= 2;
    case "two-other-units-in-base":

      // have two or more other units in your base." The played card is not yet
      // on the Board, so every Unit in the controller's Base is an "other"
      // unit (same read point as `you-control-no-other-units`).
      return baseUnitCount(state, playerId) >= 2;
    case "control-another-dragon":

      // another Dragon." Again the played card is not on the Board yet, so a
      // Dragon already controlled (Base or any Battlefield) satisfies it.
      return controlsAnotherDragon(state, playerId);
    case "card-with-my-name-in-trash": {

      // a card with my name in your trash." The played card is not in the
      // Trash yet, so only cards already there count. Names come from the
      // registered definitions; an unregistered id falls back to its entity id
      // stem so the comparison is never silently empty.
      if (sourceEntityId === undefined) return false;
      const myName = cardNameOf(sourceEntityId);
      return state.players[playerId].trash.some((card) => cardNameOf(card.entityId) === myName);
    }
    case "friendly-unit-died-in-beginning-phase":
      // R86 — Shadow Watcher (unl-037-219): the controller's Beginning Phase
      // death record (set in effects.ts::killBoardCard, cleared at end of turn).
      return state.players[playerId].unitDiedInBeginningPhaseThisTurn === true;
    case "friendly-unit-or-gear-died-this-turn":
      // TURN-HISTORY — Lingering Animus (rad-005-167): the controller's own Unit or Gear death this turn.
      return turnLedgerCount(state, playerId, "unitsDiedControlled") + turnLedgerCount(state, playerId, "gearDiedControlled") > 0;
    case "unit-died-this-turn":
      // F-B — Towering Pairofant (unl-008-219): "If a unit died this turn, I enter ready."
      // Any Unit, either side (turn-ledger.ts). The played card has not died.
      return unitDiedThisTurn(state);
    case "opponent-controls-stunned-unit":
      // PRIM1 — Monch (unl-035-219): "If an opponent controls a stunned unit, I enter ready."
      return opponentControlsStunnedUnit(state, playerId);
    case "controller-score-not-within-3":
      // PRIM1 — Corrupted Dragon (ven-091-166): "If your score is not within 3 points of
      // the Victory Score, I enter ready." Live read; the negation is part of the printed text.
      return !isScoreNearVictory(state.players[playerId].points, 3, victoryScoreFor(state));
    case "opponent-score-within-3":
      // PRIM1 — Leona - Zealot (ogn-079-298): "If an opponent's score is within 3 points of
      // the Victory Score, I enter ready." Same read as the Find Your Center cost condition.
      return opponentScoreNearVictory(state, playerId, 3);
    case "control-another-mech":
      // PRIM1 — Breakneck Mech (sfd-071-221): "I enter ready if you control another Mech."
      // 187.4 Mech identity; the played card is not on the Board yet, so every controlled Mech is "another".
      return controlsAnotherMech(state, playerId);
  }
}

/**
 * PRIM1 — "an opponent controls a stunned unit" (Monch). Every face-up Unit an
 * opponent controls, Base or Battlefield, with `CardInstance.stunned` set (424.1).
 * Facedown (Hidden) cards are not Units (107.3 / 811.6) and are skipped. Live
 * read: the condition ends the moment the stun is removed (124.1 reset).
 */
export function opponentControlsStunnedUnit(state: GameState, playerId: PlayerId): boolean {
  const other: PlayerId = playerId === 0 ? 1 : 0;
  const isStunnedUnit = (card: { cardType: string; controllerId: PlayerId; stunned: boolean; hidden?: boolean }): boolean =>
    isUnitInstance(card) && card.controllerId === other && card.hidden !== true && card.stunned === true;
  if (baseUnitsControlledBy(state, other).some((card) => card.stunned === true && card.hidden !== true)) return true;
  for (const battlefield of state.battlefields) {
    if (battlefield.units.some(isStunnedUnit)) return true;
  }
  return false;
}

/** PRIM1 — "I enter ready if you control another Mech." (Breakneck Mech, 187.4). */
function controlsAnotherMech(state: GameState, playerId: PlayerId): boolean {
  const isMech = (card: CardInstance): boolean =>
    card.controllerId === playerId && isUnitInstance(card) && card.hidden !== true &&
    isMechIdentity(card.entityId, cardTagsOf(card, state));
  if (baseUnitsControlledBy(state, playerId).some(isMech)) return true;
  for (const battlefield of state.battlefields) {
    if (battlefield.units.some(isMech)) return true;
  }
  return false;
}

/** Printed card name (`A::Unit` → definition name, else the entity-id stem). */
function cardNameOf(entityId: string): string {
  return getCardDefinition(entityId)?.name ?? entityId.split("::")[0] ?? entityId;
}

/** Turn-scoped movement prohibition, shared by Standard and effect Moves (317.2.c). */
export function unitCannotMoveThisTurn(unit: CardInstance): boolean {
  return unit.cannotMoveThisTurn === true;
}

export function effectMoveProhibited(state: GameState, unit: CardInstance, sourceController?: PlayerId): boolean {
  return unitCannotMoveThisTurn(unit) || (sourceController !== undefined && sourceController !== unit.controllerId &&
    attachedGearOf(state, unit).some(gear => getCardDefinition(gear.entityId)?.preventsEnemyEffectMovesOfBearer));
}

/**
 * base." The single read point for every Standard Move destination check
 * (enumeration + validation + effect Move destinations), so the two card
 * restrictions can never diverge:
 *  - the source's own printed `cannotMoveToBase` (batch22, Determined Sentry);
 *  - the source Battlefield's `unitsCannotMoveFromHereToBase` (Vilemaws Lair);
 *  - any board permanent with `allUnitsCannotMoveToBase` (Minotaur Reckoner).
 */
export function unitCannotMoveToBase(state: GameState, unit: { entityId: string; zone: string; battlefieldIndex?: number; hidden?: boolean }): boolean {
  if (getCardDefinition(unit.entityId)?.cannotMoveToBase === true) return true;
  if (unit.zone === "battlefield" && unit.battlefieldIndex !== undefined) {
    const battlefield = state.battlefields[unit.battlefieldIndex];
    if (battlefield !== undefined &&
        getCardDefinition(battlefield.cardEntityId)?.unitsCannotMoveFromHereToBase === true) {
      return true;
    }
  }
  const isAura = (card: { entityId: string; hidden?: boolean }): boolean =>
    card.hidden !== true && getCardDefinition(card.entityId)?.allUnitsCannotMoveToBase === true;
  for (const player of state.players) {
    if (player.base.some(isAura)) return true;
  }
  for (const battlefield of state.battlefields) {
    if (battlefield.units.some(isAura)) return true;
    if ((battlefield.deployGears ?? []).some(isAura)) return true;
  }
  return false;
}

/** Units in `playerId`'s Base (control view — see base-control.ts). */
function baseUnitCount(state: GameState, playerId: PlayerId): number {
  return baseUnitsControlledBy(state, playerId).length;
}

/** "another Dragon" — a Dragon already controlled by `playerId` on the Board. */
function controlsAnotherDragon(state: GameState, playerId: PlayerId): boolean {
  const isDragon = (card: { entityId: string; tags?: string[] }): boolean =>
    isDragonIdentity(card.entityId, card.tags ?? []);
  for (const card of baseUnitsControlledBy(state, playerId)) {
    if (isDragon(card)) return true;
  }
  for (const battlefield of state.battlefields) {
    for (const card of battlefield.units) {
      if (card.controllerId === playerId && isUnitInstance(card) && isDragon(card)) return true;
    }
    for (const card of battlefield.deployGears ?? []) {
      if (card.controllerId === playerId && isDragon(card)) return true;
    }
  }
  return false;
}

/**
 * The friendly-entry-ready clause a face-up permanent prints, read live at entry.
 *  - `otherFriendlyUnitsEnterReady` (R85 batch23): unconditional.
 *  - `friendlyUnitsEnterReadyMinXp` (LEGEND-25, "[Level N][>] Your units enter
 *    ready."): holds while the controller of THIS permanent (`playerId`, the
 *    entry controller the caller already matched) has N or more XP (824.1.c).
 *    XP is read from the entry-time state only; nothing is stored, and a Unit
 *    that already entered is never re-read (369.3).
 */
function friendlyEntryReadyClauseHolds(
  definition: CardDefinition | undefined,
  state: GameState,
  playerId: PlayerId,
): boolean {
  if (definition?.otherFriendlyUnitsEnterReady === true) return true;
  const minXp = definition?.friendlyUnitsEnterReadyMinXp;
  return minXp !== undefined && (state.players[playerId]?.xp ?? 0) >= minXp;
}

/**
 * ogn-011-298). Static aura read once at the moment a Unit becomes a board
 * object: from hand (`actions.ts::applyPlayUnit`), from the Trash
 * (`play-from-trash.ts`), from facedown (`play-from-hidden.ts`, B-4b) and at
 * token placement (`tokens.ts::insertToken`). The source itself is never a
 * recipient because its own entry state is decided before it is placed on the
 * Board. Hidden/trash (R85 B-4c): a FACEDOWN Wurm is not a source — a Hidden
 * card still sitting in `battlefield.units` with `hidden === true` is not a
 * face-up Board permanent (107.3 / 811.6), so its printed static ability is not
 * in effect until it is played from facedown (422.4). A Wurm in the Trash is
 * never scanned.
 */
export function friendlyUnitsEnterReadyFor(
  state: GameState,
  playerId: PlayerId,
): boolean {
  // R85 B-4c: `hidden !== true` — same face-up-only source rule as
  // `unitCannotMoveToBase`'s `isAura` above.
  const hasAura = (card: { entityId: string; controllerId: PlayerId; hidden?: boolean }): boolean =>
    card.hidden !== true &&
    card.controllerId === playerId &&
    friendlyEntryReadyClauseHolds(getCardDefinition(card.entityId), state, playerId);
  // BATCH-1: control view of the Base (a recalled, controlled-not-owned Unit counts).
  if (baseUnitsControlledBy(state, playerId).some(hasAura)) return true;
  // LEGEND-13 · 174.2.b / 174.6: a Legend in the controller's Legend Zone is an aura source. `hasAura`
  // reads the Legend's OWN definition flag, so only a Legend that prints this clause can match.
  if (legendZoneCardsOf(state.players[playerId]!).some(hasAura)) return true;
  for (const battlefield of state.battlefields) {
    if (battlefield.units.some(hasAura)) return true;
    if ((battlefield.deployGears ?? []).some(hasAura)) return true;
  }
  return false;
}

/** "you control no other units" — every Board Unit (Base or any Battlefield). */
function controlledUnitCount(state: GameState, playerId: PlayerId): number {
  let count = baseUnitsControlledBy(state, playerId).length;
  for (const battlefield of state.battlefields) {
    for (const card of battlefield.units) {
      // 107.3 / 811.6: a facedown (Hidden) card is not a Unit.
      if (isUnitInstance(card) && card.controllerId === playerId && card.hidden !== true) count += 1;
    }
  }
  return count;
}
