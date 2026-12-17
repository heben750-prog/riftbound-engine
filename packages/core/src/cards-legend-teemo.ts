/**
 * LEGEND-18 (G6) — Teemo Swift Scout (Legend, canonical `Teemo Swift Scout::Legend`; printing ogn-263-298).
 *
 *   "You may pay :rb_energy_1: to hide a card with [Hidden] instead of :rb_rune_rainbow:.:rb_energy_1:,
 *    :rb_exhaust:: Put a Teemo unit you own into your hand from your Champion Zone or the board."
 *
 * Status: PARTIAL-FREE — both clauses are implemented (see tests/legend18-teemo-swift-scout.test.ts).
 *
 *  ① Hide alternative — hidden.ts::HIDE_ENERGY_ALTERNATIVE_LEGEND_IDS / hideEnergyAlternativeFor. While this
 *    Legend is in the Legend Zone, the controller may pay [1] (Energy) instead of [A] (Universal Power) to Hide a
 *    Hidden Unit (811.1.b, 163.1, 163.2.b). The [1] is an explicit choice on the `hideCard` action
 *    (`payWithEnergy`), offered alongside — never replacing — the [A] option.
 *  ② Activated ability — `[1]`, `[Exhaust]`: put a Teemo unit you own into your hand.
 *    - Target: a Unit (355.9 / 108.6) whose OWNER is the activating player (`owner: "self"`), whose printed name
 *      begins "Teemo " (`namePrefix`), located on the Board or in the owner's Champion Zone (`includeChampionZone`).
 *    - Champion Zone → hand: effects.ts::moveCardToZone (124.1 new object; 705.1 no Buffs retained).
 *    - Board → hand: the ordinary return-to-hand primitive (owner routing, 107.6.f / 056.2).
 *
 * Rule basis:
 *  - 204.1.b / 356 / 163.1: ":rb_energy_1:" is 1 Energy, paid through the existing activated-cost path.
 *  - 143.3 / 416.2: ":rb_exhaust:" is the Legend's own exhaust cost (Legend Zone source, 174.8 / 174.2.b).
 *  - 377.1 / 377.3: the ability is an Activated Ability with an effect after the ":" and goes on the Chain.
 *  - 355.9.a.5 / 108.6: the target is the owner's own Unit; the Champion Zone is a public zone (355.10.a.1).
 *  - 124.1 / 124.2: a card entering the hand from a Non-Board zone is a new object.
 *  - 811.1.b / 163.1 / 163.2.b: Hide cost alternative (see ①).
 *
 * Deck note: Teemo Swift Scout is not in any locked deck (data/decks/*); this card is registered for the MVP
 * roster extension only.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities, type ActivatedAbilitySpec } from "./activated.js";
import { moveCardToZone } from "./effects.js";
import type { CardInstance, GameState } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

export const TEEMO_SWIFT_SCOUT_ENTITY_ID = "Teemo Swift Scout::Legend";

/** ":rb_energy_1:" — one Energy (163.1). */
export const TEEMO_SWIFT_SCOUT_ENERGY = 1;

/** Printed name prefix of the "Teemo unit" the ability returns (matches Teemo Scout / Teemo Strategist ...). */
export const TEEMO_UNIT_NAME_PREFIX = "Teemo ";

/**
 * The Teemo unit `instanceId` the activating player OWNS, on the Board (Base or a Battlefield) or in its
 * owner's Champion Zone (355.9 re-check at resolution; enumeration uses the same pool via activated targets).
 */
function ownedTeemoUnitIn(state: GameState, instanceId: string, playerId: number): CardInstance | undefined {
  const candidates: (CardInstance | null | undefined)[] = [
    ...state.players.flatMap((p) => p.base),
    ...state.battlefields.flatMap((bf) => bf.units),
    ...state.players.map((p) => p.championZone),
  ];
  return candidates.find(
    (card): card is CardInstance =>
      card !== undefined && card !== null &&
      card.instanceId === instanceId &&
      isUnitInstance(card) &&
      card.ownerId === playerId &&
      card.entityId.startsWith(TEEMO_UNIT_NAME_PREFIX),
  );
}

/**
 * "[1], [Exhaust]: Put a Teemo unit you own into your hand from your Champion Zone or the board."
 * (204.1.b, 163.1, 143.3, 377.3, 355.9, 108.6.)
 */
export const teemoSwiftScoutReturnAbility: ActivatedAbilitySpec = {
  costEnergy: TEEMO_SWIFT_SCOUT_ENERGY,
  costExhaust: true,
  targets: [
    {
      kind: "unit",
      scope: "any",
      location: "board",
      owner: "self",
      namePrefix: TEEMO_UNIT_NAME_PREFIX,
      includeChampionZone: true,
    },
  ],
  effectText:
    ":rb_energy_1:, :rb_exhaust:: Put a Teemo unit you own into your hand from your Champion Zone or the board.",
  resolve: (ctx) => {
    const targetId = ctx.targetInstanceIds?.[0];
    const card = targetId === undefined ? undefined : ownedTeemoUnitIn(ctx.state, targetId, ctx.playerId);
    // 355.9: a target that is no longer a legal Teemo unit the player owns at resolution fizzles (no effect).
    if (card === undefined) {
      ctx.log(`Teemo Swift Scout: ${String(targetId)} is no longer a Teemo unit you own on the board or in your Champion Zone — skipped (355.9)`);
      return;
    }
    const fromChampionZone = card.zone === "championZone";
    moveCardToZone(ctx.state, card, "hand");
    ctx.log(
      `Teemo Swift Scout: ${card.instanceId} put into hand from ${fromChampionZone ? "the Champion Zone" : "the board"} (124.1, 108.6)`,
    );
  },
};

export const TeemoSwiftScout: CardDefinition = {
  entityId: TEEMO_SWIFT_SCOUT_ENTITY_ID,
  name: "Teemo, Swift Scout",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "" },
  targets: [],
  requires: ["exhaust", "hidden", "return-to-hand", "activated-ability"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ogn-263-298; 'You may pay [1] to hide a card with [Hidden] instead of [A]. [1], [Exhaust]: Put " +
    "a Teemo unit you own into your hand from your Champion Zone or the board.' — 811.1.b (Hide), 163.1 / 163.2.b " +
    "(Energy / Universal Power), 143.3 / 416.2 ([Exhaust]), 174.8 / 174.2.b (Legend Zone source), 377.3 (Chain), " +
    "355.9 / 108.6 (owned Unit target), 124.1 (new object in hand).",
  resolve: () => {},
};

let registered = false;

/** Register Teemo Swift Scout (default registry) with its printed activated ability. Idempotent. */
export function registerLegendTeemo(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(TeemoSwiftScout.entityId)) registerCard(TeemoSwiftScout);
  if (activatedAbilitiesOf(TEEMO_SWIFT_SCOUT_ENTITY_ID).length === 0) {
    registerActivatedAbilities(TEEMO_SWIFT_SCOUT_ENTITY_ID, [teemoSwiftScoutReturnAbility]);
  }
}

registerLegendTeemo();
