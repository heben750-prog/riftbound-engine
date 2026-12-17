/**
 * Round 45 WP-B — REAL consumer for "I can't be readied." (416.1.b).
 *
 *   Maduli the Gatekeeper — unl-144-219 (Unit, Chaos, Rare).
 *     "I can't be readied. :rb_rune_chaos:: Move me to an occupied enemy
 *      battlefield if my Might is greater than the total Might of enemy units
 *      there."
 *   Data: 7 Energy + 1 Chaos Power, Might 6.
 *
 * IMPLEMENTED: the first sentence, as the static CardDefinition flag
 * `cannotBeReadied: true`. It is read by every Ready entry point
 * (effects.ts::readyUnit, turn.ts::readyAllUnits for the Awakening Phase,
 * resources.ts rune readies) through carddefs.ts::isReadyBlocked. Because the
 * restriction is static and continuous, the Unit stays Exhausted across any
 * number of Ready attempts and no error is raised (415.1.c: nothing happens). // RULE-DELETED-IN-1.5: 待语义复核
 *
 * Boundary note for the other `exhausted = false` write points in the engine:
 * moves to Trash / hand / deck (effects.ts::moveUnitEffect / moveCardToZone /
 * killBoardCard, discard.ts, hidden.ts, predict.ts, recycle.ts,
 * cards-look-hand.ts, gear.ts::killGear) are 124.1 "new object" resets, not
 * Ready actions (416.1 acts on a Board object). actions.ts::applyPlayGear
 * writes it for 149.1 "Gear enter play Ready" (entry state, also not a Ready
 * action). None of those can circumvent the restriction: a Unit returning to
 * the board enters Exhausted by the normal Unit entry rule (143.4).
 */
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { effectiveMight, findUnit, moveUnitByEffect } from "./effects.js";
import { occupiedEnemyBattlefield } from "./move-destinations.js";
import { isFaceUpUnit } from "./unit-type.js";
import type { CardInstance, GameState } from "./types.js";
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";

export const MADULI_THE_GATEKEEPER_ENTITY_ID = "Maduli the Gatekeeper::Unit";

export const MaduliTheGatekeeper: CardDefinition = {
  entityId: MADULI_THE_GATEKEEPER_ENTITY_ID,
  name: "Maduli the Gatekeeper",
  cardType: "Unit",
  cost: { energy: 7, powerAmount: 1, powerDomain: "Chaos" },
  targets: [],
  requires: [],
  // 416.1.b: static, continuous — every Ready attempt is ignored.
  cannotBeReadied: true,
  supportNotes: [],
  ruleBasis:
    "unl-144-219; \"I can't be readied.\" — 416.1/416.1.b/415.1.c (static " +
    "restriction; an ignored Ready does nothing). Data: 7 Energy + 1 Chaos " +
    "Power, Might 6. 355.10.d: Move to the chosen occupied enemy battlefield if stronger than its enemies combined.",
  // A Unit is not a spell: playing it runs no effect of its own.
  resolve: () => {},
};

function maduliDestination(state: GameState, source: CardInstance, index: number): boolean {
  if (source.battlefieldIndex === index || !occupiedEnemyBattlefield(state, index, source.controllerId)) return false;
  const enemies = state.battlefields[index]!.units.filter(unit => isFaceUpUnit(unit) && unit.controllerId !== source.controllerId);
  return effectiveMight(state, source) > enemies.reduce((sum, unit) => sum + effectiveMight(state, unit), 0);
}

export function registerReadyCards(): void {
  if (!hasCardDefinition(MaduliTheGatekeeper.entityId)) {
    registerCard(MaduliTheGatekeeper);
  }
  if (!activatedAbilitiesOf(MADULI_THE_GATEKEEPER_ENTITY_ID).length) {
    registerActivatedAbilities(MADULI_THE_GATEKEEPER_ENTITY_ID, [{
      costPower: { domain: "Chaos", amount: 1 }, requiresBattlefieldChoice: true,
      snapshotSourceObject: true, battlefieldChoiceAllowed: maduliDestination,
      effectText: "Move me to an occupied enemy battlefield if my Might is greater than the total Might of enemy units there.",
      resolve: ({ state, instanceId, playerId, battlefieldChoice, sourceObjectKey }) => {
        const source = findUnit(state, instanceId);
        if (source && (!sourceObjectKey || sourceObjectKey === source.boardObjectKey) && battlefieldChoice !== undefined &&
            maduliDestination(state, source, battlefieldChoice)) moveUnitByEffect(state, instanceId, battlefieldChoice, "effectMove", playerId);
      },
    }]);
  }
}

registerReadyCards();
