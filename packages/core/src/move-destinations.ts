/**
 * Shared Move-destination enumeration (355.4 / 355.4.a) — the SAME helper the hand path
 * (actions.ts) and the [Flow] alternate entry (flow.ts) both call, so the two entry paths
 * can never disagree on legal Move Destinations.
 *
 * Lives in a leaf module on purpose: flow.ts and actions.ts import each other, and a
 * load-time cycle between them changes module evaluation order under vitest mocks
 * (hidden-spell-bone-skewer / AKALI-1 regression). This file imports only leaf helpers,
 * so neither actions.ts nor flow.ts needs the other to be loaded first.
 */
import { isBattlefieldIndex } from "./battlefield-slot.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { isFaceUpUnit, isUnitInstance } from "./unit-type.js";
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import { moveParticipant, relocateMoveSubject } from "./effects.js";
import { effectMoveProhibited, unitCannotMoveToBase } from "./battlefield-control.js";
import { appliedMoveCostFor, payEffectMoveTaxes } from "./move-tax.js";
import { permanentAddReactions } from "./add-reaction.js";

export function occupiedEnemyBattlefield(state: GameState, location: number | "base", player: PlayerId): boolean {
  if (location === "base") return false;
  const field = state.battlefields[location];
  return field !== undefined && field.controllerId !== null && field.controllerId !== player && field.units.some(isFaceUpUnit);
}

/** The unit's current Location (base or a Battlefield index), if on the board. */
export function currentLocationOf(unit: CardInstance): "base" | number | undefined {
  if (unit.zone === "base") return "base";
  if (unit.zone === "battlefield" && unit.battlefieldIndex !== undefined) {
    return unit.battlefieldIndex;
  }
  return undefined;
}

export function legalMoveDestinationsFor(
  state: GameState,
  targetInstanceId: string | undefined,
): Array<"base" | number> {
  const subject = targetInstanceId !== undefined ? moveParticipant(state, targetInstanceId) : undefined;
  if (!subject) return [];
  const current = currentLocationOf(subject);
  if (current === undefined) return [];

  const destinations: Array<"base" | number> = [];
  for (let bf = 0; bf < state.battlefields.length; bf++) {
    if (current !== bf) destinations.push(bf);
  }
  if (current !== "base" && !(isUnitInstance(subject) && unitCannotMoveToBase(state, subject))) destinations.push("base");
  return destinations;
}

type Location = "base" | number;

export function spellMoveDestinations(state: GameState, def: CardDefinition, targets: readonly string[], player: PlayerId): Location[] {
  let destinations = legalMoveDestinationsFor(state, targets[0]);
  if (def.requiresMoveDestination === "group") {
    if (targets.length === 0) destinations = [...state.battlefields.keys(), "base"];
    for (const target of targets.slice(1)) {
      const legal = legalMoveDestinationsFor(state, target);
      destinations = destinations.filter(destination => legal.includes(destination));
    }
  }
  return destinations.filter(destination => def.moveDestinationAllowed?.(state, destination, player) !== false);
}

export function moveGroupToChosenDestination(target: TargetSpec): (ctx: ResolveContext) => void {
  return ({ state, item }) => {
    const paid = item.appliedMoveCostPaid;
    delete item.appliedMoveCostPaid;
    if (paid === false) return;
    const destination = item.moveDestination;
    if (destination === undefined) return;
    const movers: CardInstance[] = [];
    for (const [index, id] of item.targetInstanceIds.entries()) {
      const subject = moveParticipant(state, id, item.targetLocationSnapshots?.[index]);
      if (subject && !effectMoveProhibited(state, subject, item.controllerId) && legalMoveDestinationsFor(state, id).includes(destination) &&
          target.isValid(state, id, movers.map(card => card.instanceId), item.controllerId)) {
        movers.push(subject);
      }
    }
    if (movers.length === 0) return;
    if (!paid) {
      const costs = appliedMoveCostFor(state, item, movers.filter(isUnitInstance).map(card => card.instanceId));
      if (costs.length && permanentAddReactions(state, item.controllerId).length) {
        state.pendingTriggerCost = {
          chainItemId: item.chainItemId, playerId: item.controllerId, entityId: item.entityId,
          instanceId: item.instanceId, abilityIndex: item.triggerAbilityIndex ?? 0, appliedMoveCosts: costs,
          cost: { energy: costs.reduce((sum, cost) => sum + cost.energy, 0),
            powerAmount: costs.reduce((sum, cost) => sum + cost.powerAmount, 0), powerDomain: "Universal" },
        };
        return;
      }
      if (!payEffectMoveTaxes(state, item.controllerId, movers.map(subject => ({ subject, destination })))) return;
    }
    for (const subject of movers) relocateMoveSubject(state, subject, destination, "effectMove", item.controllerId);
  };
}

export function isValidBattlefieldChoice(state: GameState, def: CardDefinition, field: number, player: PlayerId, targets: readonly string[]): boolean {
  const spec = def.battlefieldChoiceSpec;
  return !spec || (spec.isValid(state, field, player) && (spec.isValidWithTargets?.(state, field, player, targets) ?? true));
}

export function moveDestinationTuples(state: GameState, targets: readonly string[], count: number): Location[][] {
  if (targets.length !== count) return [];
  let tuples: Location[][] = [[]];
  for (const target of targets) {
    const destinations = legalMoveDestinationsFor(state, target);
    tuples = tuples.flatMap(tuple => destinations.map(destination => [...tuple, destination]));
  }
  return tuples;
}

export function validMoveTuple(state: GameState, targets: readonly string[], count: number, destinations?: Location[]): boolean {
  return targets.length === count && Array.isArray(destinations) && destinations.length === count &&
    targets.every((id, index) => legalMoveDestinationsFor(state, id).includes(destinations[index]!));
}

export function moveChosenUnits(targets: readonly TargetSpec[]): (ctx: ResolveContext) => void {
  return ({ state, item }) => {
    const destinations = item.moveDestinations ?? [item.moveDestination, item.battlefieldChoice];
    const moves: { subject: CardInstance; destination: Location }[] = [];
    for (const [index, target] of targets.entries()) {
      const id = item.targetInstanceIds[index];
      const destination = destinations[index];
      if (!id || (destination !== "base" && !isBattlefieldIndex(state, destination))) continue;
      const subject = moveParticipant(state, id, item.targetLocationSnapshots?.[index]);
      if (!subject || effectMoveProhibited(state, subject, item.controllerId)) continue;
      if (!target.isValid(state, id, item.targetInstanceIds.slice(0, index), item.controllerId) || !legalMoveDestinationsFor(state, id).includes(destination)) continue;
      moves.push({ subject, destination });
    }
    if (!payEffectMoveTaxes(state, item.controllerId, moves)) return;
    for (const { subject, destination } of moves) relocateMoveSubject(state, subject, destination, "effectMove", item.controllerId);
    const arrivals = moves.map(move => move.destination);
    const field = arrivals[0];
    if (field === undefined || field === "base" || arrivals.length < 2 || !arrivals.every(location => location === field)) return;
    const battlefield = state.battlefields[field]!;
    if (battlefield.controllerId !== item.controllerId && state.activeShowdown?.battlefieldIndex !== field) {
      battlefield.contestedBy = item.controllerId;
    }
  };
}
