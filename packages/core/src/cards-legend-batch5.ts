/**
 * LEGEND-5 — Yasuo - Unforgiven (Legend, canonical `Yasuo Unforgiven::Legend`; printings opp-259-298 / ogn-259-298).
 *
 *   ":rb_energy_2:, :rb_exhaust:: Move a friendly unit to or from its base."
 *
 * Status: FULL (pending the LEGEND-5 acceptance run; see the test file). Kha'Zix is NOT in this file.
 *
 * Rule basis:
 *  - 204.1.b / 356 / 163.1: the Base Cost ":rb_energy_2:" is 2 Energy, paid through the existing activated-cost path.
 *  - 143.3: "[Exhaust]" is the source's own exhaust cost (the Legend is exhausted on activation).
 *  - 174.8 / 174.2.b: a Legend is an activated-ability source only from its Legend Zone.
 *  - 377.1 / 377.3: the ability is an Activated Ability with an effect after the ":" and goes on the Chain.
 *  - 355.9.a.1: "a friendly unit" = a Unit you control in any Location (Base or Battlefield).
 *  - 355.4: "choose a valid Location as the Move Destination for each Move that will be performed." The
 *    destination is chosen at activation and travels on the Chain item (`ChainItem.moveDestination`).
 *  - 355.4.a: the Move Destination is never the Unit's current Location (`legalMoveDestinationsFor`).
 *  - "to or from its base" (printed restriction): from a Battlefield only the Base; from the Base only a Battlefield
 *    (`actions.ts::activatedMoveDestinationsFor`). A Battlefield-to-Battlefield Move is not printed here.
 *  - 355.4 "choose" is applied literally: a Unit at a Battlefield has exactly one legal Location (its Base), and the
 *    chosen value is still an explicit field of the activation (the same rule the Move spells follow).
 *  - 355.8: no activation is offered when the Move has no legal Location.
 *  - 144.4.b / 355.4 effect Move: the move goes through `effects.ts::moveUnitByEffect` (context "effectMove"); the Unit
 *    is NOT exhausted (not a Standard Move, 144.2 does not apply).
 *  - 359.3.e.5: a target that is no longer a friendly Board Unit, or whose destination is no longer legal, is ignored.
 *  - 450: a Battlefield with opposing Units becomes Contested on arrival (handled inside moveUnitByEffect).
 *
 * Default registry: the Legend registers on import (`registerLegendBatch5()` runs at module load, like Irelia).
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities, type ActivatedAbilitySpec } from "./activated.js";
import { activatedMoveDestinationsFor } from "./actions.js";
import { findUnit, moveUnitByEffect } from "./effects.js";

export const YASUO_UNFORGIVEN_ENTITY_ID = "Yasuo Unforgiven::Legend";

/** ":rb_energy_2:" — two Energy (163.1). */
export const YASUO_UNFORGIVEN_MOVE_ENERGY = 2;

/**
 * ":rb_energy_2:, :rb_exhaust:: Move a friendly unit to or from its base."
 * (204.1.b, 355.9.a.1, 355.4, 143.3, 377.1.)
 */
export const yasuoUnforgivenMoveAbility: ActivatedAbilitySpec = {
  costEnergy: YASUO_UNFORGIVEN_MOVE_ENERGY,
  costExhaust: true,
  targets: [{ kind: "unit", scope: "friendly", location: "board", countMin: 1, countMax: 1 }],
  requiresMoveDestination: "to-or-from-base",
  effectText: ":rb_energy_2:, :rb_exhaust:: Move a friendly unit to or from its base.",
  resolve: (ctx) => {
    const targetId = ctx.targetInstanceIds?.[0];
    const destination = ctx.moveDestination;
    if (destination === undefined) {
      // A Move ability always carries its destination on the Chain item (355.4). Missing means a broken hand-off.
      throw new Error("Yasuo - Unforgiven: Move Destination missing on the Chain item (355.4)");
    }
    const unit = targetId === undefined ? undefined : findUnit(ctx.state, targetId);
    if (
      unit === undefined ||
      (unit.zone !== "base" && unit.zone !== "battlefield") ||
      unit.controllerId !== ctx.playerId
    ) {
      ctx.log("Yasuo - Unforgiven: the chosen unit is no longer a friendly Board unit — move ignored (359.3.e.5)");
      return;
    }
    if (!activatedMoveDestinationsFor(ctx.state, targetId).includes(destination)) {
      ctx.log(`Yasuo - Unforgiven: destination ${String(destination)} is no longer legal — move ignored (359.3.e.5)`);
      return;
    }
    moveUnitByEffect(ctx.state, targetId!, destination, "effectMove");
    ctx.log(`Yasuo - Unforgiven: moved ${targetId} to ${String(destination)} (355.4, effect Move)`);
  },
};

export const YasuoUnforgiven: CardDefinition = {
  entityId: YASUO_UNFORGIVEN_ENTITY_ID,
  name: "Yasuo - Unforgiven",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["exhaust"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: opp-259-298; ':rb_energy_2:, :rb_exhaust:: Move a friendly unit to or from its base.' — " +
    "204.1.b / 356 (Energy cost), 143.3 ([Exhaust] cost), 174.8 / 174.2.b (Legend Zone source), 377.1 / 377.3 " +
    "(activated ability on the Chain), 355.9.a.1 (a friendly unit), 355.4 / 355.4.a (Move Destination chosen " +
    "and valid), 355.8 (no legal Location, no activation), 359.3.e.5 (target no longer legal: ignored).",
  resolve: () => {},
};

let registered = false;

/** Register Yasuo - Unforgiven (default registry) with its printed activated ability. Idempotent. */
export function registerLegendBatch5(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(YasuoUnforgiven.entityId)) registerCard(YasuoUnforgiven);
  if (activatedAbilitiesOf(YASUO_UNFORGIVEN_ENTITY_ID).length === 0) {
    registerActivatedAbilities(YASUO_UNFORGIVEN_ENTITY_ID, [yasuoUnforgivenMoveAbility]);
  }
}

registerLegendBatch5();
