/**
 * Shared "applied cost on a Standard Move" seam — CR 204.4.c / 358.5.
 *
 * A card can impose an Applied Cost on the Game Action "move a Unit to this
 * battlefield" (e.g. Gravity Field, rad-062-167: "Opponents must pay
 * [1][A] to move one or more units to this battlefield."). Per 204.4.c, "If a
 * player can't pay or chooses not to pay the Applied Cost, they cannot perform
 * the associated Game Action." Per 358.5, the failed attempt is treated as
 * having never happened: no exhaustion, no relocation, no exhaust trigger, no
 * combat, and no resource left spent.
 *
 * This module is the SINGLE shared seam for that cost, deliberately NOT a
 * per-card handler:
 *  - `MOVE_TAXES` is a data registry keyed by printed entityId (a card declares
 *    its tax in its definition; the shared engine code collects and charges it) —
 *    never special-case a card in `actions.ts`.
 *  - `appliedMoveCostFor` sums every opposing tax source sitting at the
 *    destination battlefield. Enumeration, validation and payment all read it,
 *    so the offered set and the accepted set cannot diverge.
 *  - `canPayAppliedMoveCost` probes on a clone (no state writes);
 *    `payAppliedMoveCost` performs the all-or-nothing debit. Both reuse the
 *    resources primitives (`payEnergy` / `payPower`), which are each
 *    all-or-nothing already.
 *
 * Standard Moves and shared-destination effect Moves debit before relocation.
 * `applyMoveUnit` debits BEFORE it
 * places/exhausts the Unit; a debit that cannot complete throws, and the
 * existing `applyActionTransactional` seam (transaction.ts) drops the clone, so
 * "paid but the move then fails" leaves resources and board exactly as before.
 */
import { payEnergy, payPower } from "./resources.js";
import { moveTaxGear, moveTaxUnits } from "./cards-move-tax.js";
import { isUnitInstance } from "./unit-type.js";
import type { CardInstance, ChainItem, GameState, PlayerId, PlayerState } from "./types.js";

/** The complete Applied Cost imposed by all opposing sources at a destination. */
export interface AppliedMoveCost {
  /** Energy component ([E]); 0 when the tax has no Energy. */
  energy: number;
  /** Power component; 0 when the tax has no Power. */
  powerAmount: number;
  /** Domains the Power may be paid with. ["Universal"] = any (rainbow). */
  powerDomains: readonly string[];
}

export type MoveTax = AppliedMoveCost & { perUnitBeyondFirst?: true };
type SharedDestination = Pick<ChainItem, "controllerId" | "moveDestination" | "targetInstanceIds">;

const MOVE_TAXES: ReadonlyMap<string, MoveTax> = new Map(
  [...moveTaxGear, ...moveTaxUnits].map(definition => [definition.entityId, definition.opposingMoveCostHere]),
);

/** The tax one card imposes, or undefined when the card imposes none. */
export function moveTaxForCard(entityId: string): MoveTax | undefined {
  return MOVE_TAXES.get(entityId);
}

function memberCost(taxes: readonly MoveTax[], beyondFirst: boolean): AppliedMoveCost | undefined {
  let energy = 0;
  let powerAmount = 0;
  const powerDomains = new Set<string>();

  for (const tax of taxes) {
    if ((tax.perUnitBeyondFirst ?? false) !== beyondFirst) continue;
    energy += tax.energy;
    powerAmount += tax.powerAmount;
    for (const domain of tax.powerDomains) powerDomains.add(domain);
  }

  if (energy === 0 && powerAmount === 0) return undefined;
  return { energy, powerAmount, powerDomains: [...powerDomains] };
}

/** Quote one Standard Move, or the nonzero shares of a shared-destination Move in declaration order. */
export function appliedMoveCostFor(state: GameState, moverId: PlayerId, destination: "base" | number): AppliedMoveCost | undefined;
export function appliedMoveCostFor(state: GameState, declaration: SharedDestination, legalMembers?: readonly string[]): AppliedMoveCost[];
export function appliedMoveCostFor(
  state: GameState,
  move: PlayerId | SharedDestination,
  destinationOrMembers?: "base" | number | readonly string[],
): AppliedMoveCost | AppliedMoveCost[] | undefined {
  const actor = typeof move === "object" ? move.controllerId : move;
  const destination = typeof move === "object" ? move.moveDestination : destinationOrMembers;
  const field = typeof destination === "number" ? state.battlefields[destination] : undefined;
  const taxes: MoveTax[] = [];
  if (field) {
    for (const card of [...field.units, ...(field.deployGears ?? [])]) {
      if (card.hidden || card.controllerId === actor) continue;
      const tax = moveTaxForCard(card.entityId);
      if (tax) taxes.push(tax);
    }
  }
  if (taxes.length === 0) return typeof move === "number" ? undefined : [];
  const first = memberCost(taxes, false);
  if (typeof move === "number") return first;
  const extra = memberCost(taxes, true);
  const members = Array.isArray(destinationOrMembers) ? destinationOrMembers : move.targetInstanceIds;
  return members.flatMap((_, index) => (index === 0 ? first : extra) ?? []);
}

export function payEffectMoveTaxes(state: GameState, actor: PlayerId, moves: readonly { subject: CardInstance; destination: "base" | number }[]): boolean {
  const groups = new Map<number, string[]>();
  for (const { subject, destination } of moves) {
    if (destination === "base" || !isUnitInstance(subject)) continue;
    const ids = groups.get(destination) ?? [];
    ids.push(subject.instanceId);
    groups.set(destination, ids);
  }
  const costs = [...groups].flatMap(([moveDestination, targetInstanceIds]) =>
    appliedMoveCostFor(state, { controllerId: actor, moveDestination, targetInstanceIds }));
  return !costs.length || (canPayAppliedMoveCost(state, actor, ...costs) && payAppliedMoveCost(state.players[actor], ...costs));
}

/**
 * 204.4.c probe: can `moverId` pay `cost` right now? Runs the real payment
 * primitives on a scratch clone, so a false answer leaves live state untouched.
 */
export function canPayAppliedMoveCost(
  state: GameState,
  moverId: PlayerId,
  ...costs: AppliedMoveCost[]
): boolean {
  return payAppliedMoveCost(structuredClone(state.players[moverId]), ...costs);
}

/**
 * Perform the debit on the live player. Callers MUST have checked
 * `canPayAppliedMoveCost` first; each primitive is all-or-nothing, and if the
 * Power component still fails after the Energy component committed, the caller
 * must treat the attempt as failed and let the transaction clone be dropped
 * (358.5) rather than keep the half-payment.
 */
export function payAppliedMoveCost(player: PlayerState, ...costs: AppliedMoveCost[]): boolean {
  for (const cost of costs) {
    if (cost.energy > 0 && !payEnergy(player, cost.energy)) return false;
    if (cost.powerAmount > 0 && !payPower(player, cost.powerDomains, cost.powerAmount)) return false;
  }
  return true;
}
