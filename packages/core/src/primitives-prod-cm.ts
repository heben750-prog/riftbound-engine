/**
 * PROD CM — static cost modification primitive family (P2).
 *
 * Primitive: the LIVE Energy reduction of an activated ability's printed
 * `costEnergy` (`ActivatedAbilitySpec.costEnergyReduction`). The reduction is a
 * function of the live state, so it is re-evaluated on every affordability
 * check, validation and payment — never cached at play or activation time.
 * `activatedEnergyDue` is the ONE read: enumeration (`activatedEnergyCostError`
 * via `getLegalActions`), validation and apply all call it, so they cannot
 * disagree.
 *
 * Consumers (each one is a real printed clause, not a private copy):
 *   Frostcoat Mother   [Empower] [12] — "costs [1] less for each rune you control."
 *   Grumpy Rockbear    [Empower] [12] — "costs [1] less for each rune you control."
 *   Baccai Sandspinner [Empower] [5]  — "costs [3] less if you control 4 or fewer runes."
 *   Lillia Bashful Bloom (Legend ability) — "costs [1] less for each friendly unit
 *                        with [Temporary]."
 *
 * Shared counters (pure reads, no GameState field):
 *   runesControlledCount        "rune you control" = the rune board (exhausted runes included).
 *   friendlyTemporaryUnitCount  "friendly unit with [Temporary]" = live Board Units that have
 *                               [Temporary] through temporary.ts::hasTemporary (816.1.b / 816.3);
 *                               face-down cards are not Units with keywords (811) and are skipped.
 *
 * Rule basis (Core Rules 2026-10-09, `core-20261009:`): 356.4.c.1 (a reduction
 * applies only to the component it names — Energy here), 131.2.a (no component
 * below zero), 827.1.c.3 (text that alters the Empower cost is taken into
 * account), 174.8 / 377.1 (Legend activated ability cost), 816 ([Temporary]).
 */
import { firstGearActivationDiscount } from "./turn-ledger.js";
import { hasEffectiveType, isUnitInstance } from "./unit-type.js";
import { getCardDefinition } from "./carddefs.js";
import type { ActivatedAbilitySpec } from "./activated.js";
import { baseUnitsControlledBy } from "./base-control.js";
import { hasTemporary } from "./temporary.js";
import type { ActivatedCostOption, CardInstance, GameState, PlayerId } from "./types.js";

/**
 * 356.4.c.1 / 131.2.a — the Energy an activated ability's base cost demands
 * right now: the printed `costEnergy` less the live reduction, clamped at zero.
 * Power is never reduced here. An ability with no `costEnergyReduction` keeps its
 * printed Energy exactly (the pre-existing behaviour).
 */
export function activatedEnergyDue(
  state: GameState,
  source: CardInstance,
  spec: ActivatedAbilitySpec,
): number {
  const printed = spec.costEnergy ?? 0;
  const reduction = Math.max(0, spec.costEnergyReduction?.(state, source) ?? 0) +
    (hasEffectiveType(source, "Gear") ? firstGearActivationDiscount(state, source.controllerId) : 0);
  return Math.max(0, printed - reduction);
}

export function activatedCostSpecHere(state: GameState, source: CardInstance, spec: ActivatedAbilitySpec): ActivatedAbilitySpec {
  if (!spec.activatedKeyword || source.hidden || source.zone !== "battlefield" || source.battlefieldIndex === undefined) return spec;
  const field = state.battlefields[source.battlefieldIndex];
  const discount = field && getCardDefinition(field.cardEntityId)?.activatedDiscountHere;
  if (!discount || discount.keyword !== spec.activatedKeyword || !hasEffectiveType(source, discount.sourceType) ||
      (discount.friendlyOnly && field.controllerId !== source.controllerId)) return spec;

  const { costEnergy, costPower, costXp, costExhaust } = spec;
  const bases = spec.costOptions ?? [{ id: "", costEnergy, costPower, costXp, costExhaust }];
  const options: ActivatedCostOption[] = [];
  for (const base of bases) {
    const prefix = base.id ? `${base.id}:` : "";
    const hasEnergy = activatedEnergyDue(state, source, { ...spec, costEnergy: base.costEnergy }) > 0;
    const hasPower = (base.costPower?.amount ?? 0) > 0;
    if (hasEnergy) options.push({ ...base, id: `${prefix}reduce-energy`, costEnergy: Math.max(0, base.costEnergy! - discount.energyOrPower) });
    if (hasPower) options.push({ ...base, id: `${prefix}reduce-power`, costPower: {
      ...base.costPower!, amount: Math.max(0, base.costPower!.amount - discount.energyOrPower),
    } });
    if (!hasEnergy && !hasPower && base.id) options.push(base);
  }
  return options.length ? { ...spec, costOptions: options } : spec;
}

/** "for each rune you control" — every Rune on the controller's rune board (exhausted included). */
export function runesControlledCount(state: GameState, playerId: PlayerId): number {
  return state.players[playerId]?.runeBoard.length ?? 0;
}

/**
 * "for each friendly unit with [Temporary]" — the controller's live Board Units
 * (Base and every Battlefield) that have [Temporary] right now, through the single
 * read `temporary.ts::hasTemporary` (816.1.b / 816.3: printed flag, granted flag, or
 * the Temporary keyword a token carries). Hidden (face-down) units are skipped: a
 * face-down card has no keywords.
 */
export function friendlyTemporaryUnitCount(state: GameState, playerId: PlayerId): number {
  const units = [
    ...baseUnitsControlledBy(state, playerId),
    ...state.battlefields.flatMap((battlefield) => battlefield.units),
  ];
  return units.filter(
    (unit) =>
      unit.controllerId === playerId &&
      isUnitInstance(unit) &&
      !unit.hidden &&
      hasTemporary(state, unit),
  ).length;
}
