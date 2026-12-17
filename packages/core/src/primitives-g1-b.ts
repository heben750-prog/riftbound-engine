/**
 * G1-B primitives — board-count cost reductions and a combat-damage exemption.
 *
 * Every helper here is a PURE READ over live state (no stored field, no RNG),
 * so the same seed and operations give the same semanticStateHash (determinism).
 *
 *   jaullFishMightyReduction   Jaull Fish — "I cost 2 less for each of your Mighty units."
 *                              core-20261009: Energy-only (356.4.c.1), clamped at zero
 *                              (131.2.a); Mighty = 5+ effective Might (mighty.ts).
 *   plazaGuardianGearReduction Plaza Guardian — "I cost 1 less for each gear you control."
 *                              core-20261009: counts Gear you control on your Base, on a
 *                              Battlefield (deploy Gear), and attached to a Unit you control
 *                              (148.2 / 435.1.c). Energy-only, clamped at zero.
 *   dealsNoCombatDamage        Galio Indefatigable — "I don't deal combat damage."
 *                              core-20261009: the Unit's Might is excluded from the damage
 *                              sum of the Combat Damage Step (467.2.a/b). It remains a legal
 *                              damage recipient (424.1.c) and keeps its full lethality.
 *
 * Consumers: cost-modification.ts::costReductionFor (cost reductions) and
 * combat.ts::sumMight (combat damage). Both are one-line call sites.
 */
import { LEGACY_DEFINITION_ALIASES } from "./legacy-entity-ids.js";
import { isUnitInstance } from "./unit-type.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { baseCardsControlledBy } from "./base-control.js";
import { friendlyGearCount } from "./gear.js";
import { isMighty } from "./mighty.js";
import { cardTagsOf } from "./cost-modification.js";
import { legendZoneCardsOf } from "./legend-zone.js";

export const JAULL_FISH_ENTITY_ID = "Jaull Fish::Unit";
export const PLAZA_GUARDIAN_ENTITY_ID = "Plaza Guardian::Unit";
export const GALIO_INDEFATIGABLE_ENTITY_ID = "Galio Indefatigable::Unit";
/**
 * SETT-2: Graves - Blasting Through (rad-085-167) — "I don't deal combat damage." (467.2.a/b).
 * INTEGRATE-BB13: id aligned to the canonical-1110 entityId `Graves::Unit` (the gate in
 * carddefs.ts::assertCanonicalEntityId rejects any other id outside vitest). RAD-only
 * (canonical-manifest radOnlyEntityIds) → registered only via registerRadCardDefinitions().
 */
export const GRAVES_BLASTING_THROUGH_ENTITY_ID = "Graves::Unit";
export const RUMBLE_MECHANIZED_MENACE_ENTITY_ID = "Rumble Mechanized Menace::Legend";
export const SYNDRA_TRANSCENDENT_ENTITY_ID = "Syndra Transcendent::Unit";

/** Syndra's printed Repeat cost for your spells: [Repeat] :rb_energy_2::rb_rune_chaos: (820.1). */
export const SYNDRA_SPELL_REPEAT_COST = { energy: 2, powerAmount: 1, powerDomain: "Chaos" } as const;

/** "I cost [2] less for each of your Mighty units." — the Energy reduction. */
export const JAULL_FISH_REDUCTION_PER_MIGHTY = 2;

/** "I cost [1] less for each gear you control." — the Energy reduction per Gear. */
export const PLAZA_GUARDIAN_REDUCTION_PER_GEAR = 1;

/** Units you control on your Base or a Battlefield, face-up, in Board zones. */
function boardUnitsControlledBy(state: GameState, playerId: PlayerId): CardInstance[] {
  const out: CardInstance[] = [];
  for (const card of baseCardsControlledBy(state, playerId)) {
    if (isUnitInstance(card) && !card.hidden) out.push(card);
  }
  for (const battlefield of state.battlefields) {
    for (const unit of battlefield.units) {
      if (unit.controllerId === playerId && isUnitInstance(unit) && !unit.hidden) out.push(unit);
    }
  }
  return out;
}

/** Jaull Fish: 2 Energy per friendly Mighty Unit (core-20261009, Energy-only). */
export function jaullFishMightyReduction(state: GameState, playerId: PlayerId): number {
  let mighty = 0;
  for (const unit of boardUnitsControlledBy(state, playerId)) {
    if (isMighty(state, unit)) mighty += 1;
  }
  return mighty * JAULL_FISH_REDUCTION_PER_MIGHTY;
}

/** Plaza Guardian: 1 Energy per Gear you control on the Board. */
export function plazaGuardianGearReduction(state: GameState, playerId: PlayerId): number {
  return friendlyGearCount(state, playerId) * PLAZA_GUARDIAN_REDUCTION_PER_GEAR;
}

/** Galio Indefatigable: its Might never enters the combat damage sum (467.2.a/b). */
export function dealsNoCombatDamage(unit: CardInstance): boolean {
  return unit.entityId === GALIO_INDEFATIGABLE_ENTITY_ID || unit.entityId === "Ezreal Dashing::Unit" || unit.entityId === GRAVES_BLASTING_THROUGH_ENTITY_ID ||
    LEGACY_DEFINITION_ALIASES[unit.entityId] === GRAVES_BLASTING_THROUGH_ENTITY_ID;
}

/**
 * Rumble Mechanized Menace: "Your Mechs have [Shield]." — a face-up Mech Unit you
 * control on the Base or a Battlefield, while Rumble is in your Legend Zone
 * (174.2.b). Tag identity is read through cardTagsOf (187.4 / 479.1.b.1).
 */
export function rumbleMechShieldGrantCount(state: GameState, unit: CardInstance): number {
  if (!isUnitInstance(unit) || unit.hidden) return 0;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return 0;
  if (!cardTagsOf(unit, state).includes("Mech")) return 0;
  const legend = state.players[unit.controllerId];
  if (legend === undefined) return 0;
  return legendZoneCardsOf(legend).filter(card => !card.hidden && card.entityId === RUMBLE_MECHANIZED_MENACE_ENTITY_ID).length;
}

/**
 * Syndra Transcendent: "While I'm in a showdown, your spells have [Repeat]
 * :rb_energy_2::rb_rune_chaos:." Returns the Repeat cost for a spell `playerId`
 * controls right now, or undefined.
 *
 * "I'm in a showdown" is LOCAL: Syndra herself must be a unit AT the battlefield
 * where the showdown is happening (`state.activeShowdown.battlefieldIndex`). A
 * Syndra in a Base, or at a different battlefield, is not in the showdown and
 * grants nothing. She must also be controlled by `playerId` and face-up.
 *
 * The showdown is located through `activeShowdown`, not `turnState`: while a Combat
 * is paused (e.g. for a Backline order, 826.4.b) `activeShowdown` stays set but
 * `turnState` may be "neutral" — Syndra is still in that showdown. With
 * `activeShowdown === null` there is no battlefield to locate, so nothing is granted
 * (even if `turnState === "showdown"`; a real state does not reach that).
 *
 * The printed Repeat of a spell wins — the caller checks `repeatCost` first.
 */
export function syndraSpellRepeatCost(state: GameState, playerId: PlayerId): { energy: number; powerAmount: number; powerDomain: "Chaos" } | undefined {
  const showdown = state.activeShowdown;
  if (showdown === null || showdown === undefined) return undefined;
  const bf = state.battlefields[showdown.battlefieldIndex];
  if (bf === undefined) return undefined;
  const inShowdown = bf.units.some(
    (c) => c.entityId === SYNDRA_TRANSCENDENT_ENTITY_ID && c.controllerId === playerId && isUnitInstance(c) && !c.hidden,
  );
  return inShowdown ? { ...SYNDRA_SPELL_REPEAT_COST } : undefined;
}
