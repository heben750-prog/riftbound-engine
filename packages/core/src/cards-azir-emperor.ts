/**
 * Azir, Emperor of the Sands (sfd-197-221) — Legend. Azir batch (azir-emperor-of-the-sands deck).
 *
 * (sfd-197-221, collector 197, rarity Rare):
 *   "Your Sand Soldiers have [Weaponmaster].
 *    :rb_energy_1:, :rb_exhaust:: Play a 2 :rb_might: Sand Soldier unit token to your base.
 *    Use only if you've played an Equipment this turn."
 *
 * Implemented here:
 *  - Static grant "Your Sand Soldiers have [Weaponmaster]": a tag-scoped keyword grant
 *    (tagged-keyword-grant.ts, the same mechanism as Rumble's "Your Mechs have [Shield]").
 *    It reaches every Sand Soldier YOU control, both card and token bodies (matched by
 *    entity id `Sand Soldier::Unit`, 187.3). It is live: it ends as soon as Azir is no
 *    longer in your Legend Zone (174.2.b).
 *  - Legend Activated Ability (174.8 / 377.1 / 377.3): cost [1 Energy] + [Exhaust] (143.3 /
 *    416.2), then "Play a 2 Might Sand Soldier unit token to your base" (440.1 / 440.2).
 *    Use condition "Use only if you've played an Equipment this turn": read live from
 *    `PlayerState.cardsPlayedThisTurn` (legion.ts, 317.2.c "this turn"), resolving each
 *    played instance to its card and asking whether that card is Equipment (150.1 / 818.5).
 *    No new state is stored, so games that never play an Equipment keep their hashes.
 *
 * Explicit limit (not silently simplified):
 *  - [Weaponmaster] granted by this ability DOES open the play-time equip pause (AZIR-R7).
 *    Azir's ability says "PLAY a 2 Might Sand Soldier unit token" (185.2.a / 440.2.c), so the
 *    token goes through `playCreatedUnitToken` (actions.ts): it emits the `unitPlayed` event
 *    and arms `pendingWeaponmaster` on the effective keyword (821.1.c, `hasKeyword`), exactly
 *    as a hand play does. Nothing is attached automatically; declining is always legal.
 */
import type { ActivatedAbilitySpec } from "./activated.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { isEquipmentGear } from "./quick-draw.js";
import { identicalLegendPrintingBase } from "./legend-printing-ids.js";
import { legendZoneCardsOf } from "./legend-zone.js";
import { registerTaggedKeywordGrant } from "./tagged-keyword-grant.js";
import { playCreatedUnitToken } from "./actions.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

export const AZIR_EMPEROR_OF_THE_SANDS_ENTITY_ID = "Azir Emperor of the Sands::Legend";
const SAND_SOLDIER_ENTITY_ID = "Sand Soldier::Unit";

export const AzirEmperorOfTheSands: CardDefinition = {
  entityId: AZIR_EMPEROR_OF_THE_SANDS_ENTITY_ID,
  name: "Azir - Emperor of the Sands",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["token-create", "activated-ability", "continuous-effect", "weaponmaster"],
  supportNotes: [],
  ruleBasis:
    "sfd-197-221 (snapshot cards-20261031): 'Your Sand Soldiers have [Weaponmaster].' + " +
    "':rb_energy_1:, :rb_exhaust:: Play a 2 :rb_might: Sand Soldier unit token to your base. " +
    "Use only if you've played an Equipment this turn.' — 174.2.b / 384.2 (Legend Zone source), " +
    "174.8 / 377.1 / 377.3 (Legend Activated Ability), 143.3 / 416.2 ([E]/[Exhaust] cost), " +
    "440.1 / 440.2 (token to base), 187.3 (2 Might Sand Soldier, Shurima), 150.1 / 818.5 " +
    "(Equipment), 317.2.c (this turn), 810 (keyword grant).",
  resolve: () => {},
};

/**
 * 317.2.c "this turn" + 150.1: true when the player played an Equipment this turn.
 * Each `cardsPlayedThisTurn` entry names an instance; the instance is located in its
 * current zone (a played card may since have died or been recycled) and tested for
 * the Equipment predicate. An entry whose instance cannot be found is an engine defect
 * and fails loudly — it is never assumed to be a non-Equipment.
 */
export function equipmentPlayedThisTurn(state: GameState, playerId: PlayerId): boolean {
  return state.players[playerId].cardsPlayedThisTurn.some((entry) => {
    if (entry.turnNumber !== state.turnCount) return false;
    const card = findInstanceAnywhere(state, entry.instanceId);
    if (card === undefined) {
      throw new Error(
        `Azir Emperor of the Sands: played instance ${entry.instanceId} not found in any zone (cardsPlayedThisTurn)`,
      );
    }
    return isEquipmentGear(card);
  });
}

/** Every zone that can hold a card instance, both players and both Battlefields. */
function findInstanceAnywhere(state: GameState, instanceId: string): CardInstance | undefined {
  for (const player of state.players) {
    const lists: (readonly CardInstance[] | undefined)[] = [
      player.hand, player.mainDeck, player.runeDeck, player.trash, player.banishment,
      player.base, player.runeBoard, player.createdLegends,
      player.legendZone ? [player.legendZone] : undefined,
    ];
    for (const list of lists) {
      const hit = list?.find((c) => c.instanceId === instanceId);
      if (hit !== undefined) return hit;
    }
  }
  for (const bf of state.battlefields) {
    const lists: (readonly CardInstance[] | undefined)[] = [bf.units, bf.deployGears, bf.facedownCards];
    for (const list of lists) {
      const hit = list?.find((c) => c.instanceId === instanceId);
      if (hit !== undefined) return hit;
    }
  }
  return undefined;
}

/**
 * "Your Sand Soldiers have [Weaponmaster]" — a Sand Soldier (card or token) that is a
 * face-up Unit you control at a base or battlefield, while Azir is in your Legend Zone.
 * Pure predicate over live state; the grant ends with the source (no bookkeeping).
 */
export function azirWeaponmasterAppliesTo(state: GameState, unit: CardInstance): boolean {
  if (!isUnitInstance(unit) || unit.hidden === true) return false;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return false;
  if (unit.entityId !== SAND_SOLDIER_ENTITY_ID) return false;
  const owner = state.players[unit.controllerId];
  if (owner === undefined) return false;
  return legendZoneCardsOf(owner).some(card => (identicalLegendPrintingBase(card.entityId) ?? card.entityId) === AZIR_EMPEROR_OF_THE_SANDS_ENTITY_ID);
}

/**
 * Azir ability #0 — "[1 Energy], [Exhaust]: Play a 2 Might Sand Soldier unit token to your
 * base. Use only if you've played an Equipment this turn."
 */
export function azirSandSoldierAbility(): ActivatedAbilitySpec {
  return {
    costEnergy: 1,
    costExhaust: true,
    effectText:
      ":rb_energy_1:, :rb_exhaust:: Play a 2 :rb_might: Sand Soldier unit token to your base. " +
      "Use only if you've played an Equipment this turn.",
    extraUseCondition: (state, playerId) =>
      equipmentPlayedThisTurn(state, playerId)
        ? null
        : "Azir - Emperor of the Sands: use only if you've played an Equipment this turn",
    resolve: (ctx) => {
      // 185.2.a / 440.2.c: "Play a ... token" — the play seam (AZIR-R7), not bare creation.
      const token = playCreatedUnitToken(ctx.state, {
        tokenEntityId: SAND_SOLDIER_ENTITY_ID,
        controllerId: ctx.playerId,
        location: "base",
      });
      ctx.log(
        `Azir Emperor of the Sands: played a 2 Might Sand Soldier token ${token.instanceId} to base for player ${ctx.playerId} (440.1 / 440.2, 187.3)`,
      );
    },
  };
}

let registered = false;

/** Register Azir's Legend definition, Legend ability and Weaponmaster grant. Idempotent. */
export function registerAzirEmperorOfTheSands(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(AZIR_EMPEROR_OF_THE_SANDS_ENTITY_ID)) registerCard(AzirEmperorOfTheSands);
  if (activatedAbilitiesOf(AZIR_EMPEROR_OF_THE_SANDS_ENTITY_ID).length === 0) {
    registerActivatedAbilities(AZIR_EMPEROR_OF_THE_SANDS_ENTITY_ID, [azirSandSoldierAbility()]);
  }
  registerTaggedKeywordGrant({
    sourceEntityId: AZIR_EMPEROR_OF_THE_SANDS_ENTITY_ID,
    keywords: ["Weaponmaster"],
    appliesTo: azirWeaponmasterAppliesTo,
  });
}
