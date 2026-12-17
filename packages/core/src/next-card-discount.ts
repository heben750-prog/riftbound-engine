/**
 * Shared "your next card costs less" credit (Astral Heron, ven-044-166).
 *
 * One generic mechanism, no per-card special case:
 *  - `grantNextCardDiscount` — called by a trigger's resolve when its printed
 *    "your next card costs … less" text takes effect. Adds one credit to the
 *    player's `nextCardDiscounts`, stamped with the current turn.
 *  - `applyNextCardDiscount` — the ONE pricing function. Every play path that
 *    prices a card (Unit / Gear / Spell / trash play / reveal play) passes its
 *    total base cost through it. Pure: it never writes state, so enumeration,
 *    validation and apply observe the same number by construction.
 *  - `consumeNextCardDiscounts` — called only from `markCardPlayed`, the single
 *    point where a card play COMPLETES (paid, and not a token). The next card
 *    consumes every matching live credit; a countered play does not return them (426.1.c),
 *    and an action rejected/cancelled as a whole (358.5) never reaches this call.
 *  - `expireNextCardDiscounts` — drops every credit during the Expiration Step
 *    (the window is "this turn", 420.5 / 317.2). Live reads also ignore credits
 *    stamped with an earlier turn, so the window holds even before cleanup.
 *
 * Rule notes:
 *  - 356.4.c.1 / 356.4.c.2: a discount reduces one cost component and never below
 *    zero. Energy and Power (the Rainbow component) are clamped separately.
 *  - 356.6: Energy and Power costs can't be reduced below 0.
 *  - Summing non-negative reductions and clamping once equals clamping after each
 *    one, so stacked credits (two Herons, −4 / −4) clamp identically in any order.
 *
 * Optional state: `PlayerState.nextCardDiscounts` is absent unless a credit is
 * live, so games that never use it keep their serialised bytes and semantic hash.
 */
import type { CardInstance, GameState, HandGearEnergyCredit, NextCardDiscount, PlayerId } from "./types.js";
import type { CardDefinition, CostSpec } from "./carddefs.js";
import { legendZoneCardsOf } from "./legend-zone.js";
import { getCardDefinition } from "./carddefs.js";
import { boardUnitsOrGears } from "./gear.js";
import { rulesTextSources } from "./copyable-keywords.js";

export { grantNextPlayThisTurn, nextPlayEffects } from "./next-play-entitlement.js";

/** Credits granted by `playerId` that are valid in the current turn. Read-only. */
export function liveNextCardDiscounts(state: GameState, playerId: PlayerId): readonly NextCardDiscount[] {
  const credits = state.players[playerId]?.nextCardDiscounts;
  if (credits === undefined) return [];
  return credits.filter((credit): credit is NextCardDiscount => "energy" in credit && credit.turnNumber === state.turnCount);
}

export function grantHandGearEnergyCredit(state: GameState, playerId: PlayerId, grantId: string, maxPrintedEnergy: number): void {
  (state.players[playerId].nextCardDiscounts ??= []).push({ grantId, maxPrintedEnergy, turnNumber: state.turnCount });
}

export function handGearEnergyCredits(state: GameState, playerId: PlayerId, def: CardDefinition): HandGearEnergyCredit[] {
  return state.players[playerId].nextCardDiscounts?.filter((credit): credit is HandGearEnergyCredit =>
    "grantId" in credit && credit.turnNumber === state.turnCount && def.cardType === "Gear" && def.cost.energy <= credit.maxPrintedEnergy) ?? [];
}

export function consumeHandGearEnergyCredit(state: GameState, playerId: PlayerId, grantId: string): void {
  const player = state.players[playerId];
  const credits = player.nextCardDiscounts;
  const index = credits?.findIndex(credit => "grantId" in credit && credit.grantId === grantId);
  if (!credits || index === undefined || index < 0) throw new Error("Missing elected hand Gear credit");
  credits.splice(index, 1);
  if (!credits.length) delete player.nextCardDiscounts;
}

/**
 * Add one credit for `playerId`. Q4b: a single source yields at most one credit per
 * turn, so a repeated grant from the same source in the same turn is ignored.
 * Two different sources (two Herons) each add their own credit (Q4a: stacking).
 */
export function grantNextCardDiscount(
  state: GameState,
  playerId: PlayerId,
  grant: Omit<NextCardDiscount, "turnNumber">,
): void {
  const player = state.players[playerId];
  if (player === undefined) {
    throw new Error(`grantNextCardDiscount: no player ${String(playerId)}`);
  }
  const existing = player.nextCardDiscounts ?? [];
  if (existing.some((c) => "sourceInstanceId" in c && c.sourceInstanceId === grant.sourceInstanceId && c.turnNumber === state.turnCount)) {
    return;
  }
  if (!Number.isInteger(grant.energy) || grant.energy < 0 || !Number.isInteger(grant.rainbow) || grant.rainbow < 0) {
    throw new Error(`grantNextCardDiscount: amounts must be non-negative integers (${grant.energy}, ${grant.rainbow})`);
  }
  player.nextCardDiscounts = [
    ...existing,
    {
      sourceInstanceId: grant.sourceInstanceId,
      turnNumber: state.turnCount,
      energy: grant.energy,
      rainbow: grant.rainbow,
      ...(grant.cardType && { cardType: grant.cardType }),
    },
  ];
}

/**
 * Legend sources whose credit is "the next UNIT you play" (Boy Who Shattered Time, rad-139-167),
 * not "your next card". Their existing credits identify the Legend by instance alone.
 * The Legend stays in its Legend Zone for the whole game (174.2.b).
 */
export const UNIT_ONLY_NEXT_CARD_CREDIT_SOURCE_ENTITY_IDS: ReadonlySet<string> = new Set([
  "Boy Who Shattered Time::Legend",
]);

/** The printed "Kill me at end of turn." rider (Boy Who Shattered Time) — a granted passive keyword. */
export const KILL_AT_END_OF_TURN_KEYWORD = "Kill me at end of turn";

/** The entityId of the Legend that generated `credit`, when it is a unit-only credit source; else undefined. */
export function unitOnlyCreditSourceEntityId(
  state: GameState,
  playerId: PlayerId,
  credit: NextCardDiscount,
): string | undefined {
  const player = state.players[playerId];
  if (player === undefined) return undefined;
  const source = legendZoneCardsOf(player).find((card: CardInstance) => card.instanceId === credit.sourceInstanceId);
  if (source === undefined) return undefined;
  return UNIT_ONLY_NEXT_CARD_CREDIT_SOURCE_ENTITY_IDS.has(source.entityId) ? source.entityId : undefined;
}

function matchesCardType(
  state: GameState,
  playerId: PlayerId,
  credit: NextCardDiscount,
  cardType: CardDefinition["cardType"] | undefined,
): boolean {
  if (credit.cardType !== undefined) return credit.cardType === cardType;
  return cardType === "Unit" || unitOnlyCreditSourceEntityId(state, playerId, credit) === undefined;
}

/**
 * The ONE pricing function for "next card" credits. Returns `cost` unchanged (the
 * same object) when no applicable credit is live. Otherwise reduces Energy and Power
 * (the Rainbow component) by the summed applicable credits, each clamped at zero.
 * Legality is decided by the caller BEFORE or independently of this number
 * (a discount never makes an illegal play legal; it only changes the price).
 * `cardType` is the card being priced. An unknown type can only use unrestricted credits.
 */
export function applyNextCardDiscount(
  state: GameState,
  playerId: PlayerId,
  cost: CostSpec,
  cardType: CardDefinition["cardType"] | undefined,
): CostSpec {
  const live = liveNextCardDiscounts(state, playerId).filter(credit => matchesCardType(state, playerId, credit, cardType));
  if (live.length === 0) return cost;
  let energy = 0;
  let rainbow = 0;
  for (const credit of live) {
    energy += credit.energy;
    rainbow += credit.rainbow;
  }
  return applyResourceCredit(cost, energy, rainbow);
}

function applyResourceCredit(cost: CostSpec, energy: number, rainbow: number): CostSpec {
  if (energy === 0 && rainbow === 0) return cost;
  return {
    ...cost,
    energy: Math.max(0, cost.energy - energy),
    powerAmount: Math.max(0, cost.powerAmount - rainbow),
    ...(cost.surchargePower && { surchargePower: Math.max(0, cost.surchargePower - Math.max(0, rainbow - cost.powerAmount)) }),
  };
}

/**
 * Consume the credits a completed play of a `cardType` card uses (mutating). Called by the
 * card-played ledger when the play COMPLETES. Credits for other card types stay pending.
 * Deletes the field instead of leaving an empty array, so the serialised state is unchanged
 * when nothing is live.
 */
export function consumeNextCardDiscounts(state: GameState, playerId: PlayerId, cardType: CardDefinition["cardType"] | undefined): void {
  const player = state.players[playerId];
  if (player === undefined || player.nextCardDiscounts === undefined) return;
  const kept = player.nextCardDiscounts.filter(credit => !("energy" in credit) || !matchesCardType(state, playerId, credit, cardType));
  if (kept.length === 0) delete player.nextCardDiscounts;
  else if (kept.length !== player.nextCardDiscounts.length) player.nextCardDiscounts = kept;
}

/**
 * The unit-only credits a Unit play is about to consume (read BEFORE consumption). Returns the
 * source Legend's entityId and instanceId for each; empty when no unit-only credit is live.
 */
export function unitOnlyCreditsConsumedByUnit(
  state: GameState,
  playerId: PlayerId,
): readonly { sourceEntityId: string; sourceInstanceId: string }[] {
  const out: { sourceEntityId: string; sourceInstanceId: string }[] = [];
  for (const credit of liveNextCardDiscounts(state, playerId)) {
    const sourceEntityId = unitOnlyCreditSourceEntityId(state, playerId, credit);
    if (sourceEntityId !== undefined) out.push({ sourceEntityId, sourceInstanceId: credit.sourceInstanceId });
  }
  return out;
}

/**
 * Drop every player's credits during the ending turn's Expiration Step (317.2).
 */
export function expireNextCardDiscounts(state: GameState): void {
  for (const player of state.players) {
    if (player.nextCardDiscounts !== undefined) delete player.nextCardDiscounts;
  }
}

export function optionalCostQuotes(state: GameState, player: PlayerId, cost: CostSpec): { energyCredits?: number; cost: CostSpec }[] {
  const credits = boardUnitsOrGears(state, player).flatMap(source => rulesTextSources(state, source))
    .filter(entityId => getCardDefinition(entityId)?.optionalCostDiscount === "energy-or-rainbow").length;
  const usable = Math.min(credits, cost.energy + cost.powerAmount);
  const minEnergy = Math.max(0, usable - cost.powerAmount);
  const maxEnergy = Math.min(usable, cost.energy);
  return Array.from({ length: maxEnergy - minEnergy + 1 }, (_, index) => {
    const energy = minEnergy + index;
    return { ...(minEnergy !== maxEnergy && { energyCredits: energy }), cost: applyResourceCredit(cost, energy, usable - energy) };
  });
}

export function electedOptionalCost(state: GameState, player: PlayerId, cost: CostSpec | undefined, energyCredits?: number): CostSpec | undefined {
  return cost && optionalCostQuotes(state, player, cost).find(quote => quote.energyCredits === energyCredits)?.cost;
}

export function keywordElection(quote: { energyCredits?: number }) {
  return quote.energyCredits === undefined ? {} : { keywordEnergyCredits: quote.energyCredits };
}

export function additionalResourceQuotes(state: GameState, player: PlayerId, spec: Extract<NonNullable<CostSpec["additionalCost"]>, { kind: "pay-energy" }>) {
  const cost = { energy: spec.powerDomain ? spec.alsoEnergy ?? 0 : spec.amount,
    powerAmount: spec.powerDomain ? spec.amount : 0, powerDomain: spec.powerDomain ?? "Universal" };
  return spec.optional ? optionalCostQuotes(state, player, cost) : [{ cost, energyCredits: undefined }];
}
