import { isUnitInstance } from "./unit-type.js";
import { turnLedgerCount, turnLedgerOf } from "./turn-ledger.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import type { CardDefinition, CostSpec } from "./carddefs.js";
import { getCardDefinition } from "./carddefs.js";
import { hasSpellReactionTiming } from "./spell-timing.js";
import { effectiveMight, hasKeyword } from "./effects.js";
import { ambushGrantsReaction, isAmbushUnit } from "./ambush.js";
import { isQuickDrawGear } from "./quick-draw.js";
import { isMechIdentity } from "./unit-identity.js";
import { isTokenEntity } from "./tokens.js";
import { opponentScoreNearVictory } from "./victory.js";
import { baseUnitsControlledBy } from "./base-control.js";
import {
  JAULL_FISH_ENTITY_ID,
  PLAZA_GUARDIAN_ENTITY_ID,
  jaullFishMightyReduction,
  plazaGuardianGearReduction,
} from "./primitives-g1-b.js";

export const DAISY_ENTITY_ID = "Daisy::Unit";

export function reactionPlaySurcharge(state: GameState, player: PlayerId, card: CardInstance, destination?: number,
  definition?: CardDefinition): number {
  if (!state.activeShowdown) return 0;
  const field = state.battlefields[state.activeShowdown.battlefieldIndex];
  const surcharge = field && getCardDefinition(field.cardEntityId)?.showdownReactionPlaySurcharge;
  if (!surcharge) return 0;
  const printed = definition ?? getCardDefinition(card.entityId);
  const reaction = card.hidden || (printed && hasSpellReactionTiming(state, player, printed)) ||
    hasKeyword(state, card, "Reaction") || isQuickDrawGear(card, state) ||
    (destination !== undefined && isAmbushUnit(card) && ambushGrantsReaction(state, player, card, destination));
  return reaction ? surcharge : 0;
}

export function addTurnUnitPlaySurcharge(state: GameState, player: PlayerId, energy: number): void {
  const ledger = state.players[player].turnLedger ??= {};
  ledger.nonTokenUnitPlayEnergyIncrease = (ledger.nonTokenUnitPlayEnergyIncrease ?? 0) + energy;
}

export function withPlaySurcharge(state: GameState, player: PlayerId, card: CardInstance, cost: CostSpec, destination?: number): CostSpec {
  const surchargePower = reactionPlaySurcharge(state, player, card, destination);
  const increase = turnLedgerOf(state, player).nonTokenUnitPlayEnergyIncrease;
  const energy = increase && card.cardType === "Unit" && !isTokenEntity(card.entityId) ? increase : 0;
  if (!energy && !surchargePower) return cost;
  return { ...cost, energy: cost.energy + energy, ...(surchargePower && { surchargePower }) };
}

import { cardTagsOf } from "./card-tags.js";
export { cardTagsOf } from "./card-tags.js";

export const DAISY_TAGS: ReadonlySet<string> = new Set(["Bird", "Cat", "Dog", "Poro"]);


/**
 * (`cleanName::type`), with reprint suffixes removed so an Alternate Art /
 * Overnumbered print counts as the same card name.
 *
 * Used by the single same-name counter `cardsNamedInTrash` for Shadowblade
 * Lurker's "for each card with my name in your trash" cost reduction.
 */
export function canonicalCardName(entityId: string): string {
  const base = entityId.split("::")[0] ?? entityId;
  return base
    .replace(/ (?:Alternate Art|Overnumbered|Signature|Metal)$/i, "")
    .trim();
}

/**
 * How many cards in `playerId`'s Trash have the printed name `name`
 * (canonical-name comparison, so reprints count). Pure read; no GameState
 * field. Consumer: `per-card-with-name-in-trash` in
 * actions.ts::conditionalCostReductionFor.
 */
export function cardsNamedInTrash(
  state: GameState,
  playerId: PlayerId,
  name: string,
): number {
  const wanted = canonicalCardName(name);
  return state.players[playerId].trash.filter(
    (card) => canonicalCardName(card.entityId) === wanted,
  ).length;
}

/**
 * 356.4.c.1: a reduction applies only to the cost component it names.
 * Daisy!'s reduction is Energy-only, so the Power component is never reduced.
 */
export function costReductionForComponent(
  state: GameState,
  playerId: PlayerId,
  def: CardDefinition,
  component: "energy" | "power",
): number {
  if (component === "energy") return costReductionFor(state, playerId, def);
  return ledgerReduction(state, playerId, def, component);
}

function ledgerReduction(state: GameState, playerId: PlayerId, def: CardDefinition, component: "energy" | "power"): number {
  const discount = def.ledgerCostReduction;
  if (!discount) return 0;
  const controller = discount.controller === "opponent" ? (playerId === 0 ? 1 : 0) : playerId;
  const count = turnLedgerCount(state, controller, discount.fact);
  return (discount.once ? Math.min(1, count) : count) * discount[component];
}

export function costAfterTurnLedgerReduction(state: GameState, playerId: PlayerId, def: CardDefinition, cost = def.cost): CostSpec {
  if (!def.ledgerCostReduction) return cost;
  return { ...cost, energy: Math.max(0, cost.energy - costReductionForComponent(state, playerId, def, "energy")),
    powerAmount: Math.max(0, cost.powerAmount - costReductionForComponent(state, playerId, def, "power")) };
}

/**
 * 443.2: "you control something that's [Empowered]" — any face-up Board object
 * (Unit or Gear, Base or Battlefield) controlled by `playerId` holds the status.
 * Live read; no GameState field.
 */
function controlsEmpoweredObject(state: GameState, playerId: PlayerId): boolean {
  const onBoard = [
    ...state.players.flatMap((player) => player.base),
    ...state.battlefields.flatMap((battlefield) => [...battlefield.units, ...(battlefield.deployGears ?? [])]),
  ];
  return onBoard.some((card) => card.controllerId === playerId && !card.hidden && card.empowered === true);
}

/** Current Energy reduction for Daisy!, based on distinct tags among friendly Board Units. */
export function costReductionFor(
  state: GameState,
  playerId: PlayerId,
  def: CardDefinition,
): number {
  if (def.ledgerCostReduction) return ledgerReduction(state, playerId, def, "energy");

  // highest Might among units you control." Read LIVE (143.2/478.1); hidden
  // units are face-down cards, not units with a Might. Energy-only
  // (356.4.c.1) and clamped at zero (131.2.a).
  if (def.costReductionByHighestFriendlyMight === true) {
    let highest = 0;
    // 182/188: "units YOU control" — control view of both Bases (182/188).
    for (const unit of baseUnitsControlledBy(state, playerId)) {
      if (unit.hidden) continue;
      highest = Math.max(highest, effectiveMight(state, unit));
    }
    for (const battlefield of state.battlefields) {
      for (const unit of battlefield.units) {
        if (unit.controllerId !== playerId || !isUnitInstance(unit) || unit.hidden) continue;
        highest = Math.max(highest, effectiveMight(state, unit));
      }
    }
    return Math.min(def.cost.energy, highest);
  }


  // Mech." Read live from every friendly Board Unit (printed Mech or token /
  // tag carrying "Mech", 187.4). Energy-only (356.4.c.1), clamped at zero
  // (131.2.a). This is the one read point used by spell enumeration,
  // validation and payment (`actions.ts::validatePlaySpellAction` /
  // `applyPlaySpell` both subtract `costReductionFor`).
  const conditional = def.costReductionIf;
  if (conditional?.kind === "opponent-score-near-victory") {

    // opponents' scores; Energy-only and clamped at zero (131.2.a).
    if (!opponentScoreNearVictory(state, playerId, conditional.within)) return 0;
    return Math.min(def.cost.energy, conditional.energy);
  }
  if (conditional?.kind === "you-control-mech") {
    if (!controlsMech(state, playerId)) return 0;
    return Math.min(def.cost.energy, conditional.energy);
  }
  // Vendetta — Shock Blast: "costs [2] less if you control something that's [Empowered]."
  // The status is read live (443.2); Energy-only and clamped at zero (356.4.c.1 / 131.2.a).
  if (conditional?.kind === "you-control-empowered") {
    if (!controlsEmpoweredObject(state, playerId)) return 0;
    return Math.min(def.cost.energy, conditional.energy);
  }
  // G1-E — Concentrate: "[Level 6] This costs [2] less. [Level 11] ... [4] less instead."
  // 824.1.c (inclusive, live XP read); only the highest met tier applies (824.1, "instead").
  if (conditional?.kind === "xp-level-tiers") {
    const xp = state.players[playerId]?.xp ?? 0;
    let best = 0;
    let bestAt = -1;
    for (const tier of conditional.tiers) {
      if (xp >= tier.atLeast && tier.atLeast > bestAt) {
        best = tier.energy;
        bestAt = tier.atLeast;
      }
    }
    return Math.min(def.cost.energy, best);
  }

  // G1-B (primitives-g1-b.ts): Jaull Fish "2 less per your Mighty unit" and
  // Plaza Guardian "1 less per gear you control" — live Board counts, Energy-only,
  // clamped at zero (356.4.c.1 / 131.2.a).
  if (def.entityId === JAULL_FISH_ENTITY_ID) {
    return Math.min(def.cost.energy, jaullFishMightyReduction(state, playerId));
  }
  if (def.entityId === PLAZA_GUARDIAN_ENTITY_ID) {
    return Math.min(def.cost.energy, plazaGuardianGearReduction(state, playerId));
  }

  if (def.entityId !== DAISY_ENTITY_ID) return 0;

  return Math.min(def.cost.energy, friendlyDaisyTagSet(state, playerId).size);
}

/**
 * The distinct Bird / Cat / Dog / Poro tags among `playerId`'s Board Units.
 * Single read for Daisy!'s cost reduction (356.1, default) and for her attack
 * trigger's "your units have all 4 tags" condition (383.2.a.1,
 * `skipHidden = true`: a face-down card is not a Unit with tags — 811).
 * Pure derived read; no GameState field.
 */
export function friendlyDaisyTagSet(
  state: GameState,
  playerId: PlayerId,
  skipHidden = false,
): Set<string> {
  const boardUnits = [
    ...state.players.flatMap((player) => player.base),
    ...state.battlefields.flatMap((battlefield) => battlefield.units),
  ];
  const presentTags = new Set<string>();
  for (const unit of boardUnits) {
    if (
      unit.controllerId !== playerId ||
      !isUnitInstance(unit) ||
      (unit.zone !== "base" && unit.zone !== "battlefield")
    ) continue;
    if (skipHidden && unit.hidden) continue;

    for (const tag of cardTagsOf(unit)) {
      if (DAISY_TAGS.has(tag)) presentTags.add(tag);
    }
  }
  return presentTags;
}

/** True iff `playerId` controls a Board Unit that is a Mech (187.4). */
function controlsMech(state: GameState, playerId: PlayerId): boolean {
  const units = [
    // 182/188: "a Mech YOU control" is control-scoped (base-control.ts).
    ...baseUnitsControlledBy(state, playerId),
    ...state.battlefields.flatMap((battlefield) => battlefield.units),
  ];
  return units.some(
    (unit) =>
      unit.controllerId === playerId &&
      isUnitInstance(unit) &&
      !unit.hidden &&
      isMechIdentity(unit.entityId, cardTagsOf(unit, state)),
  );
}

// ─── Battlefield Cost Reduction ──────────────────────────────
//
// "For each player, the first unit or gear they play here on their turn costs
// [1] less." (Hunters' Circle, rad-163-167).
//
// The effect is STATIC but location-scoped and once-per-turn-per-player, so it
// needs two things the Daisy! path does not:
//   1. a registry keyed on `BattlefieldState.cardEntityId` (a Battlefield is
//      never a CardInstance), and
//   2. per-(turn, player, battlefield) memory of whether the discount was
//      already taken.
//
// Memory reuses `GameState.triggerPerformances` — the SAME per-turn ledger the
// First-Death-per-Turn primitive writes to — so no GameState field is added and
// 317.2's End-Phase expiry resets it with every other "this turn" effect. Keys
// begin with `~bfCost`, disjoint from `performanceKey` (`entity@instance#n`)
// and `~firstDeath…` like the existing families.

/** Energy reduction granted by each Battlefield that prints this effect. */
export const BATTLEFIELD_COST_REDUCTION_AMOUNT = 1;

/**
 * Battlefield entityIds whose printed text reduces the first unit/gear played
 * there each turn. Adding a card to this table is the ONLY registration step.
 */
const BATTLEFIELD_COST_REDUCTION: ReadonlySet<string> = new Set([
  "Hunters' Circle::Battlefield",
  "Hunters Circle::Battlefield",
]);

export function battlefieldGrantsCostReduction(entityId: string): boolean {
  return BATTLEFIELD_COST_REDUCTION.has(entityId);
}

function battlefieldCostReductionKey(
  turn: number,
  playerId: PlayerId,
  battlefieldIndex: number,
): string {
  return `~bfCost@t${turn}~p${playerId}~bf${battlefieldIndex}`;
}

/** Has `playerId` already taken the "first play here" discount this turn? */
export function battlefieldCostReductionSpent(
  state: GameState,
  playerId: PlayerId,
  battlefieldIndex: number,
): boolean {
  return (
    (state.triggerPerformances?.[
      battlefieldCostReductionKey(state.turnCount, playerId, battlefieldIndex)
    ] ?? 0) > 0
  );
}

/**
 * Consume the once-per-turn window (383.3.e.1 / 317.2). Called ONLY by the
 * apply path of a play that was actually paid at the reduced price, so a
 * rejected or re-priced action can never burn another player's window.
 */
export function markBattlefieldCostReduction(
  state: GameState,
  playerId: PlayerId,
  battlefieldIndex: number,
): void {
  if (!state.triggerPerformances) state.triggerPerformances = {};
  const key = battlefieldCostReductionKey(state.turnCount, playerId, battlefieldIndex);
  state.triggerPerformances[key] = (state.triggerPerformances[key] ?? 0) + 1;
}

/**
 * The Energy reduction a play of `card` to `battlefieldIndex` (undefined = Base)
 * receives from the Battlefield it is played to.
 *
 * Pure: reads the destination Battlefield's definition and the live ledger; it
 * NEVER marks anything. Enumeration, validation and apply must all call this one
 * function so they observe the same total by construction; the apply path is
 * the sole writer (see `markBattlefieldCostReduction`).
 *
 * Returns 0 for Base plays, for unregistered/non-qualifying Battlefields, for
 * plays by a player who is not the turn player, once the window is spent, and
 * for card types the effect does not cover (only
 * Unit and Gear — Spells and Battlefields never qualify).
 */
export function battlefieldCostReductionFor(
  state: GameState,
  playerId: PlayerId,
  cardType: CardInstance["cardType"],
  battlefieldIndex: number | undefined,
): number {
  if (battlefieldIndex === undefined) return 0;
  if (cardType !== "Unit" && cardType !== "Gear") return 0;
  // "…on their turn": only the turn player's plays qualify, so a non-turn
  // player's Reaction-window play to a Battlefield is never discounted.
  if (playerId !== state.turnPlayerId) return 0;
  const battlefield = state.battlefields[battlefieldIndex];
  if (!battlefield) return 0;
  if (!battlefieldGrantsCostReduction(battlefield.cardEntityId)) return 0;
  if (battlefieldCostReductionSpent(state, playerId, battlefieldIndex)) return 0;
  return BATTLEFIELD_COST_REDUCTION_AMOUNT;
}

// ─── Ornn's Forge (core-20261009:206) ─────────────────────────
//
// "While you control this battlefield, the first friendly non-token gear played
// each turn costs [1] less." Unlike Hunters' Circle this is CONTROLLER-scoped,
// not location-scoped: the discount follows the controller's Gear plays to ANY
// destination (Base or a Battlefield) and is NOT restricted to the turn player,
// because "each turn" counts every turn in which the controller played Gear.
//
// Memory is one per-(turn, player) entry in the SAME optional
// `GameState.triggerPerformances` ledger (`~ornnForge@t…~p…`), so no GameState
// field is added: the entry is written only when a discount is actually taken
// and is removed by 317.2 (`clearTriggerPerformances`) at the end of the turn.
// A game without Ornn's Forge never reads or writes it, so its semantic hash is
// unchanged.

/** Canonical entity of Ornn's Forge (sfd-213-221, Spiritforged #213). */
export const ORNNS_FORGE_ENTITY_ID = "Ornns Forge::Battlefield";

/** Energy reduction granted by Ornn's Forge to its controller's first Gear each turn. */
export const ORNNS_FORGE_GEAR_DISCOUNT_AMOUNT = 1;

function ornnsForgeKey(turn: number, playerId: PlayerId): string {
  return `~ornnForge@t${turn}~p${playerId}`;
}

/** Does `playerId` currently control a Battlefield carrying Ornn's Forge? */
export function controlsOrnnsForge(state: GameState, playerId: PlayerId): boolean {
  return state.battlefields.some(
    (bf) => bf.cardEntityId === ORNNS_FORGE_ENTITY_ID && bf.controllerId === playerId,
  );
}

/**
 * The Energy reduction Ornn's Forge gives this Gear play (0 or
 * `ORNNS_FORGE_GEAR_DISCOUNT_AMOUNT`). Pure: it never marks anything. Validation,
 * enumeration, preview and apply all price through `actions.ts::gearPlayCostFor`,
 * which calls this; only `markOrnnsForgeGearDiscount` (apply path) writes.
 *
 * Tokens (187.1) are never a played card, so a token Gear never qualifies and
 * never consumes the window.
 */
export function ornnsForgeGearDiscountFor(
  state: GameState,
  playerId: PlayerId,
  card: CardInstance,
): number {
  if (card.cardType !== "Gear") return 0;
  if (isTokenEntity(card.entityId)) return 0;
  if (!controlsOrnnsForge(state, playerId)) return 0;
  if ((state.triggerPerformances?.[ornnsForgeKey(state.turnCount, playerId)] ?? 0) > 0) return 0;
  return ORNNS_FORGE_GEAR_DISCOUNT_AMOUNT;
}

/**
 * Consume this player's once-per-turn Ornn's Forge window. Called ONLY by the
 * apply path of a Gear play that has already been paid at the discounted price.
 */
export function markOrnnsForgeGearDiscount(state: GameState, playerId: PlayerId): void {
  if (!state.triggerPerformances) state.triggerPerformances = {};
  const key = ornnsForgeKey(state.turnCount, playerId);
  state.triggerPerformances[key] = (state.triggerPerformances[key] ?? 0) + 1;
}
