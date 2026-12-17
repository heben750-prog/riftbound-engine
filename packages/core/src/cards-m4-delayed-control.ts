/**
 *
 *  - Hostile Takeover (sfd-202-221, Signature Spell) — "[Hidden] Take control of
 *    an enemy unit at a battlefield. Ready it. (Start a combat if other enemies are
 *    there. Otherwise, conquer.) Lose control of that unit and recall it at end of
 *    turn. (Send it to base. This isn't a move.)"
 *
 *    #1 (D12): control transfer ONLY — the Unit stays at its Battlefield under the
 *       new controller (`changeCardControl(..., { recall: false })`), Contested is
 *       evaluated for the arrival (190.3.a.2), and the Unit is readied (416.1).
 *    #2: "Ready it." — the same resolution, after the control change.
 *    #3 (D8/D10/D11): a Delayed Ability snapshotted at resolution (359.3.f.3.a): the
 *       PREVIOUS controller (not the owner) regains control and the Unit is recalled.
 *       It is a Pending trigger entry at 317.1 and resolves from the Chain (391.1);
 *       it is never executed directly. The creating spell is in Trash by then (393).
 *
 */
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { enemyBattlefieldUnit, takeUnitControl } from "./card-control.js";
import { scheduleDelayedEffect } from "./delayed-effect.js";
import { readyUnit } from "./effects.js";

export const HOSTILE_TAKEOVER_ENTITY_ID = "Hostile Takeover::Spell";

const enemyUnitAtBattlefield: TargetSpec = {
  description: "an enemy unit at a battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, id, _chosen, player) => enemyBattlefieldUnit(state, id, player) !== undefined,
};

export const HostileTakeover: CardDefinition = {
  entityId: HOSTILE_TAKEOVER_ENTITY_ID,
  name: "Hostile Takeover",
  cardType: "Spell",
  // No [Action]/[Reaction] keyword → default timing (310.1.a).
  timing: ["default"],
  cost: {
    energy: 5,
    powerAmount: 2,
    // Primary Domain for display; the payment gate uses the full set.
    powerDomain: "Mind",
    powerDomains: ["Mind", "Order"],
  },
  targets: [enemyUnitAtBattlefield],
  facedownPlay: {},
  requires: ["targeting", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "sfd-202-221; 'Take control of an enemy unit at a battlefield. Ready it. Lose control of that unit and " +
    "recall it at end of turn.' — 188/182 (control), 190.3.a.2 / 450 (Contested on arrival), 416.1 (ready), " +
    "355.9.a.1 (Board unit), 359.3.e.5 (mistargeting at resolution), 359.3.f.3.a (information snapshotted at " +
    "creation), 359.3.e.16 (no delayed ability once the Ending Step has begun), 317.1 / 391.1 (delayed ability on the " +
    "Chain), 393 (source gone, ability still resolves), 458.1 (recall is not a move).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds?.[0];
    const unit = enemyBattlefieldUnit(state, targetId, item.controllerId);
    if (!unit) {
      ctx.log("Hostile Takeover: target mistargeted — control instruction ignored (359.3.e.5)");
      return;
    }
    // D8 / 359.3.f.3.a: the controller BEFORE the takeover is the one that gets the Unit back.
    const previousControllerId = unit.controllerId;
    takeUnitControl(state, unit, item.controllerId, { recall: false, reason: "Hostile Takeover" });
    // "Ready it." (416.1) — after control changes, before any combat it starts.
    readyUnit(state, unit.instanceId);

    // #3: the delayed return. 359.3.e.16: nothing is generated once the Ending Step has begun.
    const record = scheduleDelayedEffect(state, {
      kind: "returnControl",
      sourceSpell: { entityId: item.entityId, instanceId: item.instanceId },
      controller: item.controllerId,
      targetInstanceId: unit.instanceId,
      previousControllerId,
    });
    ctx.log(
      record === undefined
        ? `Hostile Takeover: p${item.controllerId} took control of ${unit.instanceId}; the Ending Step has begun, so no delayed return is created (359.3.e.16)`
        : `Hostile Takeover: p${item.controllerId} took control of ${unit.instanceId} (no recall, 458.1 n/a) and readied it; delayed return to p${previousControllerId} scheduled at end of turn (359.3.f.3.a)`,
    );
  },
};

let registered = false;

/** Register the M4 delayed-control cards. Idempotent; called from cards-real.ts. */
export function registerM4DelayedControlCards(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(HostileTakeover.entityId)) registerCard(HostileTakeover);
}
