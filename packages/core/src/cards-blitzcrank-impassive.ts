/**
 * BLITZCRANK-2 — Blitzcrank - Impassive (Unit, ogn-067-298; RAD printing opp-067-298 shares the
 * canonical entity "Blitzcrank Impassive::Unit").
 *
 * Printed text (cards-20261031.json, ogn-067-298, verbatim):
 *   "[Tank] (I must be assigned combat damage first.)When you play me to a battlefield, you may move
 *    an enemy unit to here.When I hold, return me to my owner's hand."
 * Cost 5 Energy + 1 Calm Power, Might 5 (snapshot attributes).
 *
 * Rule basis (core-20261009):
 *   815.1 — [Tank]: a printed keyword (tank.ts::TANK_UNIT_ENTITY_IDS; the per-instance keyword is read
 *     through `hasKeyword`). No ability is added here.
 *   383.4.a.2 / 383.4.a — "When you play me to a battlefield": the `played` event with
 *     `zone === "battlefield"` (Mischievous Marai precedent, cards-prod-w1.ts). Playing the Unit
 *     to a Base is a different event and does not fire it.
 *   403.1 / 403.1.b.1 — "you may": an optional ability; declining removes the item (Star Spring).
 *   355.9.a / 355.10.a — "an enemy unit ... to here": the target is an enemy Unit on the Board that is
 *     NOT already at the Battlefield this Unit entered (355.4.a: a Move Destination is never the
 *     unit's current Location, so such a unit is not a legal choice — `differentLocationFromSource`).
 *   355.4 / 144.4.b — the effect Move to the Battlefield (`moveUnitToDestination`).
 *   471.2 / 473.2.b / 383.4.d — "When I hold": the `held` Score event for a Unit present at the
 *     Battlefield that scored (triggers.ts `held` branch).
 *   107.6.f / 056.2 / 124 — "return me to my owner's hand": the owner-routed zone move
 *     (`moveCardToZone(…, "hand")`, Vayne Hunter precedent).
 *
 * Both printings (ogn-067-298 and opp-067-298) carry the same text and the same canonical entity,
 * so one definition serves both.
 */
import type { CardDefinition, ResolveContext, TriggerTargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { findUnit, moveCardToZone } from "./effects.js";
import { moveUnitToDestination } from "./primitives-prod-mv.js";
import type { GameState, PlayerId } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

export const BLITZCRANK_IMPASSIVE_ENTITY_ID = "Blitzcrank Impassive::Unit";

/** Printed cost: 5 Energy + 1 Calm Power (snapshot attributes). */
const BLITZCRANK_COST = { energy: 5, powerAmount: 1, powerDomain: "Calm" } as const;

/**
 * "an enemy unit" (to here): an enemy Unit on the Board (Base or a Battlefield), not hidden. The
 * "here" restriction is `differentLocationFromSource`: a unit already at this Battlefield is not a
 * legal choice (355.4.a), and no `isValid` can see the source, so the trigger path enforces it.
 */
export const ENEMY_UNIT_TO_HERE: TriggerTargetSpec = {
  description: "an enemy unit (moved to here)",
  countMin: 1,
  countMax: 1,
  differentLocationFromSource: true,
  isValid: (state: GameState, instanceId: string, _chosen: string[], controllerId: PlayerId) => {
    const unit = findUnit(state, instanceId);
    return (
      unit !== undefined &&
      isUnitInstance(unit) &&
      unit.hidden !== true &&
      (unit.zone === "base" || unit.zone === "battlefield") &&
      unit.controllerId !== controllerId
    );
  },
};

/** The Battlefield this Unit is at now (undefined when it is no longer a Battlefield Unit). */
function blitzcrankBattlefieldIndex(state: GameState, instanceId: string): number | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || unit.zone !== "battlefield") return undefined;
  return unit.battlefieldIndex;
}

export const BlitzcrankImpassive: CardDefinition = {
  entityId: BLITZCRANK_IMPASSIVE_ENTITY_ID,
  name: "Blitzcrank - Impassive",
  cardType: "Unit",
  cost: BLITZCRANK_COST,
  targets: [],
  // "held" is NOT a declared mechanic tag: the "When I hold" trigger is the wired score-event
  // branch in triggers.ts (471.2 / 473.2.b), the same path Gemhand Hunter uses with no tag.
  // Declaring it failed round27-b-admission's "every registered definition passes the gate"
  // (INTEGRATE-BB17). The behaviour is unchanged; only the metadata tag is dropped.
  requires: ["tank", "triggered-ability", "targeting", "move", "return-to-hand"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ogn-067-298; '[Tank] When you play me to a battlefield, you may move an enemy unit " +
    "to here. When I hold, return me to my owner's hand.' — 815.1 (Tank), 383.4.a.2 (played to a " +
    "battlefield), 403.1 / 403.1.b.1 (may), 355.9 / 355.10.a / 355.4.a (enemy unit to here, not already " +
    "here), 355.4 / 144.4.b (effect Move), 471.2 / 473.2.b / 383.4.d (When I hold), 107.6.f / 056.2 " +
    "(return to owner's hand).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      optional: true,
      condition: (_state, _source, event) => event?.kind === "played" && event.zone === "battlefield",
      ruleBasis:
        "core-20261009: Blitzcrank Impassive — 'When you play me to a battlefield, you may move an enemy " +
        "unit to here.' (383.4.a.2, 403.1, 355.4.a, 355.4 / 144.4.b)",
      targets: [ENEMY_UNIT_TO_HERE],
      resolve: (ctx: ResolveContext) => {
        const battlefieldIndex = blitzcrankBattlefieldIndex(ctx.state, ctx.item.instanceId);
        if (battlefieldIndex === undefined) {
          ctx.log("Blitzcrank Impassive: no longer at a battlefield — move ignored (359.3.e.5)");
          return;
        }
        const targetId = ctx.item.targetInstanceIds[0];
        if (targetId === undefined) {
          ctx.log("Blitzcrank Impassive: no unit chosen — instruction ignored (383.2.a.1)");
          return;
        }
        const target = findUnit(ctx.state, targetId);
        if (
          target === undefined ||
          !isUnitInstance(target) ||
          target.controllerId === ctx.item.controllerId ||
          (target.zone === "battlefield" && target.battlefieldIndex === battlefieldIndex)
        ) {
          ctx.log(`Blitzcrank Impassive: ${targetId} is no longer a legal enemy unit to move here — ignored (403.2)`);
          return;
        }
        const outcome = moveUnitToDestination(ctx.state, targetId, battlefieldIndex);
        ctx.log(
          outcome.moved
            ? `Blitzcrank Impassive: moved enemy unit ${targetId} to battlefield ${battlefieldIndex} (355.4)`
            : `Blitzcrank Impassive: ${targetId} could not move here (${outcome.reason}) (144.4.b)`,
        );
      },
    },
    {
      when: "held",
      ruleBasis:
        "core-20261009: Blitzcrank Impassive — 'When I hold, return me to my owner's hand.' " +
        "(471.2 / 473.2.b / 383.4.d, 107.6.f / 056.2)",
      resolve: (ctx: ResolveContext) => {
        const unit = findUnit(ctx.state, ctx.item.instanceId);
        if (unit === undefined || (unit.zone !== "base" && unit.zone !== "battlefield")) {
          ctx.log("Blitzcrank Impassive: no longer on the Board — return ignored (359.3.e.5)");
          return;
        }
        const ownerId = unit.ownerId;
        moveCardToZone(ctx.state, unit, "hand");
        ctx.log(`Blitzcrank Impassive: held — returned to owner ${ownerId}'s hand (107.6.f)`);
      },
    },
  ],
};

let registered = false;

/** Register Blitzcrank Impassive (default registry). Idempotent. */
export function registerBlitzcrankImpassive(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(BlitzcrankImpassive.entityId)) registerCard(BlitzcrankImpassive);
}
