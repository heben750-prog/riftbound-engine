/**
 * Cleanup tasks (Core Rules 2026-07-16, rule 323).
 *
 * A Cleanup runs after every completed action (rule 453: "When a Move action
 * is complete, perform a Cleanup"), after the Scoring Step (rule 319.2) and
 * at other state-changing moments (319.1-319.8). Implemented in official
 * task order:
 *
 *  - Task 1 (323.1): victory — points >= Victory Score AND more points than
 *    any opponent (see victory.ts).
 *  - Task 3b (323.4): all Units with Lethal Damage marked on them are killed
 *    and placed in their owners' Trash (rule 142.4). This is how spell
 *    damage kills (e.g. Bellows Breath) — combat kills happen inside
 *    resolveCombat (465/466) and leftovers are caught here.
 *  - Rule 186.1: after those kills, any TOKEN that the generic card paths put
 *    into Trash/hand/etc. ceases to exist (sweep in tokens.ts::ceaseTokens-
 *    OutsideBoard). Tokens are not cards and must never persist in a
 *    Non-Board zone; repeated passes are idempotent (322).
 *  - Task 4 (323.5): "Players lose control of any controlled Battlefields
 *    without their Units occupying them if the turn is in an Open State and
 *    there is no Showdown or Combat ongoing there." Battlefields with an
 *    active Showdown are skipped.
 *  - Task 5 (459.1, 1.5; old 457.1): recall all unattached non-Unit Gear present at a
 *    Battlefield to their controller's Base. Gear always lives in the
 *    controller's base array; this task updates zone fields for any Gear
 *    whose bearer died or was detached this pass.
 *  - Tasks 6-10a (323.7-13): stage each eligible battlefield and upgrade an
 *    ongoing showdown to combat when opposing units are present. The turn
 *    player selects a staged battlefield through beginShowdown.
 *
 * Rule 322: if an event during a Cleanup qualifies for another Cleanup, it
 * repeats until stable — runCleanupTasks loops until no task changes state.
 */
import type { CardInstance, GameState } from "./types.js";
import type { Rng } from "./rng.js";
import { checkVictoryAtCleanup } from "./victory.js";
import { beginCombatInShowdown } from "./timing.js";
import { pushDefendEvent } from "./triggers.js";
import { applyContestedOnArrival, isLethal, killSimultaneousUnits } from "./effects.js";
import { expireGearControl, recallGearToBase } from "./gear.js";
import { isFaceUpUnit, isUnitInstance } from "./unit-type.js";
import { isRecallExemptDeployGear } from "./deploy.js";
import { removeHiddenCardsNotSharingControl } from "./hidden.js";
import { expireDamagePreventions, removePreventionsForMissingUnits } from "./prevent-damage.js";
import { ceaseTokensOutsideBoard } from "./tokens.js";
import { cancelStalePendingNeekoLegend, removeNeekoGrantedLegends } from "./neeko.js";
import { withDeathBatch } from "./death-batch.js";

/**
 * Run the Cleanup tasks in official order, looping until stable (rule 322).
 * Idempotent and safe to call after every action.
 * The turn-ending Cleanup supplies the next turn count as the expiry boundary
 * because it runs before `state.turnCount` advances.
 */
export function runCleanupTasks(
  state: GameState,
  _rng?: Rng,
  preventionExpiryTurn = state.turnCount,
  specialTasksAfterLethal?: (state: GameState) => void,
): void {

  // passes — is one simultaneous batch, so one death-batch scope covers the loop.
  withDeathBatch(state, () => {
    for (let i = 0; i < 32; i++) {
      const changed = runCleanupPass(state, preventionExpiryTurn, i === 0 ? specialTasksAfterLethal : undefined);
      if (!changed || state.isGameOver) return;
    }
  });
  if (!state.pendingReplacementChoice && state.deathWatches?.some(watch => watch.cleanupReflexiveIndex !== undefined)) {
    state.deathWatches = state.deathWatches.filter(watch => watch.cleanupReflexiveIndex === undefined);
    if (!state.deathWatches.length) delete state.deathWatches;
  }
  if (!state.pendingReplacementChoice) {
    delete state.spellDamageForCleanup;
    delete state.damageControllerForCleanup;
  }
}

/** One Cleanup pass. Returns true if any task changed the state. */
function runCleanupPass(
  state: GameState,
  preventionExpiryTurn: number,
  specialTasksAfterLethal?: (state: GameState) => void,
): boolean {
  if (state.isGameOver || state.pendingReplacementChoice) return false;
  let changed = expireGearControl(state);

  // Task 1 (323.1): victory check.
  const pointsBefore = state.players.map((p) => p.points);
  const trashSizesBefore = state.players.map((p) => p.trash.length);
  checkVictoryAtCleanup(state);
  if (state.isGameOver) return true;
  if (state.players.some((p, i) => p.points !== pointsBefore[i]) ||
      state.players.some((p, i) => p.trash.length !== trashSizesBefore[i])) {
    changed = true;
  }

  // Task 3b (323.4): kill all Units with Lethal Damage (rule 142.4).
  changed = killLethallyDamagedUnits(state) || changed;
  if (state.pendingReplacementChoice) return changed;
  specialTasksAfterLethal?.(state);

  // 186.1: tokens cannot exist in a Non-Board zone (except the Chain). A
  // lethal/combat kill or a return-to-hand reaches Trash/hand through a
  // generic card path that has no token awareness, so the token is detached
  // from that array here instead of surviving as a phantom "card". This is a
  // state-based cleanup, idempotent by construction (322).
  changed = ceaseTokensOutsideBoard(state) > 0 || changed;

  // rad-167-167 / 107.4.d.2: a legend granted by a Neeko that is no longer on the
  // Board moves to Banishment. Runs after the Task 3b kills above, so a Neeko
  // killed this pass takes its legend with it in the same Cleanup.
  changed = removeNeekoGrantedLegends(state) || changed;
  // rad-167-167: an unanswered legend choice whose Neeko has left the Board is cancelled
  // (otherwise the pending gate leaves only concede). Not counted in `changed`: it adds
  // no new Cleanup work and emits nothing.
  cancelStalePendingNeekoLegend(state);

  const preventionLedger = state.preventions;
  expireDamagePreventions(state, preventionExpiryTurn);
  removePreventionsForMissingUnits(state);
  if (state.preventions !== preventionLedger) changed = true;

  // Task 4 (323.5): lose control of Battlefields without own Units —
  // only when no Showdown/Combat is ongoing there.
  changed = loseUnoccupiedBattlefields(state) || changed;

  // Task 5 (459.1, 1.5; old 457.1): recall all unattached non-Unit Gear present at a
  // Battlefield to their controller's Base.
  changed = recallUnattachedBattlefieldGear(state) || changed;

  // Task 4b (107.3.c-d): a facedown card may occupy a Facedown Zone only
  // while its controller controls the associated Battlefield (318/422.4).
  changed = removeOrphanedHiddenCards(state) || changed;

  changed = updateStagedShowdowns(state) || changed;

  return changed;
}

/**
 * Task 3a (rule 323.4): all Units with lethal damage
 * are killed and placed in their owners' Trash.
 */
export function killLethallyDamagedUnits(state: GameState): boolean {
  // 143.2.b / 142.4.a: lethality is judged for every board card BEFORE any death
  // resolves. An Elder-class static (142.4.c) that dies in this pass must not change
  // whether the other units die in the same pass, so the lethal set is fixed first.
  const candidates: CardInstance[] = [];
  for (const player of state.players) {
    if (player.championZone) candidates.push(player.championZone);
    candidates.push(...player.base);
  }
  for (const bf of state.battlefields) candidates.push(...bf.units);
  const doomed = candidates.filter((card) => isKillableLethal(state, card));
  if (doomed.length === 0) return false;
  killSimultaneousUnits(state, doomed, "lethal-damage");
  return true;
}

/** A lethal card the Cleanup lethal pass may kill now (see killLethallyDamagedUnits). */
function isKillableLethal(state: GameState, card: CardInstance): boolean {
  // Champion death is out of scope (rule 108.3). Guard before lethality check
  // so killBoardCard's pre-condition never fires on a champion.
  if (!isUnitInstance(card) || card === state.players[card.controllerId].championZone) return false;
  // 142.4.b (R74/T1): NON-ZERO damage >= Might is lethal — a 0-Might unit is
  // killed by 1+ damage. The old `might > 0` guard made 0-Might units immortal.
  return isLethal(state, card);
}

/**
 * Task 5 (rule 459.1, 1.5; old 457.1): recall all unattached non-Unit Gear present at a
 * Battlefield to their controller's Base. Gear physically lives in each
 * controller's base array; after a bearer dies or detaches, the Gear's zone
 * fields are left pointing at the battlefield until this task fixes them.
 */
function recallUnattachedBattlefieldGear(state: GameState): boolean {
  let changed = false;
  for (const player of state.players) {
    for (const card of [...player.base]) {
      if (
        card.cardType === "Gear" &&
        !isUnitInstance(card) &&
        card.attachedToInstanceId === undefined &&
        // B7 — 830.1.b.3: non-Unit Gear with Deploy is NOT recalled in step 5
        // of a Cleanup; it stays at its Battlefield. Every other unattached
        // battlefield Gear keeps the 459.1 recall (old 457.1) byte-for-byte.
        !isRecallExemptDeployGear(card) &&
        card.zone === "battlefield"
      ) {
        recallGearToBase(state, card);
        changed = true;
      }
    }
  }
  return changed;
}

/**
 * Task 4 (rule 323.5): a player loses control of a battlefield they control
 * but do not occupy with any of their Units — unless a Showdown/Combat is
 * ongoing there (rule 323.5's own condition).
 */
export function loseUnoccupiedBattlefields(state: GameState): boolean {
  let changed = false;
  if (state.chain.length) return false;
  for (const bf of state.battlefields) {
    if (bf.controllerId === null) continue;
    const showdownHere = state.activeShowdown?.battlefieldIndex === bf.index;
    if (showdownHere || state.pendingCombatResume?.battlefieldIndex === bf.index) continue;
    // 323.5 / 355.9.a.3: only actual Units occupy; a facedown Hidden card does not.
    const occupied = bf.units.some((u) => u.controllerId === bf.controllerId && !u.hidden && isUnitInstance(u));
    if (!occupied) {
      bf.controllerId = null;
      changed = true;
    }
  }
  return changed;
}

/**
 * Rule 107.3.c-d (with 318 / 422.4): a facedown card can exist in its
 * Facedown Zone only while its controller also controls the associated
 * Battlefield. If control changed hands (or the Battlefield became
 * Uncontrolled, `controllerId === null`), the card is removed at this
 * Cleanup — revealed and put into its owner's Trash. It is not a Kill
 * (355.9.a.3: a facedown card is not a Unit), so no death record/Deathknell.
 *
 * Removal itself is hidden.ts::removeHiddenCardsNotSharingControl, shared
 * with the 466.5.c combat-end window so the two cannot diverge. // RULE-DELETED-IN-1.5: 待语义复核
 */
function removeOrphanedHiddenCards(state: GameState): boolean {
  let changed = false;
  for (const bf of state.battlefields) {
    changed = removeHiddenCardsNotSharingControl(state, bf) || changed;
  }
  return changed;
}

function updateStagedShowdowns(state: GameState): boolean {
  let changed = false;
  for (const field of state.battlefields) {
    if (state.pendingCombatResume?.battlefieldIndex === field.index) continue;
    const units = field.units.filter(isFaceUpUnit);
    const opposed = units.some(unit => unit.controllerId !== units[0]!.controllerId);
    if (state.activeShowdown?.battlefieldIndex === field.index) {
      if (field.contested && state.turnState === "showdown" && !state.chain.length && opposed && !state.activeShowdown.combat) {
        beginCombatInShowdown(state, field.index);
        changed = true;
      } else if (state.activeShowdown.combat && field.defenderId !== null) {
        pushDefendEvent(state, field.index, field.defenderId, "arrivals");
      }
      continue;
    }
    if (field.contested && !units.some(unit => unit.controllerId === (field.contestedBy ?? field.attackerId))) {
      field.contested = false;
      delete field.contestedBy;
      field.attackerId = null;
      field.defenderId = null;
      changed = true;
    }
    if (!field.contested) {
      const claimant = units.find(unit => unit.controllerId !== field.controllerId);
      if (claimant) applyContestedOnArrival(state, field.index, claimant.controllerId);
    }
    const staged = field.contested ? (opposed ? "combat" : "noncombat") : undefined;
    if (field.stagedShowdown !== staged) {
      if (staged) field.stagedShowdown = staged;
      else delete field.stagedShowdown;
      changed = true;
    }
  }
  return changed;
}

export function stagedShowdownChoices(state: GameState): number[] {
  // Starting a play closes the state (354.1–2). Its controller finishes the pending
  // choices and costs (329.1, 337.1) before the turn player chooses a showdown (323.11–12).
  if (state.pendingPlay !== undefined) return [];
  if (state.activeShowdown || state.chain.length || state.phase !== "main" || state.turnState !== "neutral") return [];
  if (state.triggerQueue?.some(entry => entry.pending)) return [];
  const staged = state.battlefields.filter(field => field.stagedShowdown);
  const noncombat = staged.filter(field => field.stagedShowdown === "noncombat");
  return (noncombat.length ? noncombat : staged).map(field => field.index);
}
