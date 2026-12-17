/**
 * JAYCE-1 — Rocket Barrage (sfd-077-221), Spell, 4 Energy + 1 Mind; [Repeat] 4 Energy + 1 Mind.
 *
 * Printed (cards-20261031 snapshot, text.plain):
 *   "[Repeat] 4E+1 Mind (You may pay the additional cost to repeat this spell's effect, and may make
 *    different choices.) Choose one — Deal 4 to a unit in a base. / Kill a gear."
 *
 * Rule basis (core-20261009):
 *  - 403.2: the mode is chosen when the spell is played (`chosenMode`); each mode carries its own
 *    target group (355.8 / 355.9). An illegal mode / target is rejected as-is, never fixed up.
 *  - 418.6: "Deal 4" is performed by the spell (source = the spell), marked by its controller (142.3.a).
 *  - 428.2: "Kill a gear" kills the Gear (to its owner's Trash, 148.1.a.4).
 *  - 359.3.e.5: a target that has left its zone at resolution is Ignored, never redirected.
 *  - 820.1.b (Repeat is an additional cost, a separate action) and 820.2.a ("may make different
 *    choices": the additional execution makes its own targets AND its own mode). The mode switch is
 *    carried by `repeatChosenModes` / ChainItem.repeatModes and swapped per execution in timing.ts.
 *  - 131.2: Energy and Power are the printed cost; the Repeat cost is the same 4 Energy + 1 Mind.
 *
 * Boundaries exercised by tests/jayce-batch1-rocket-barrage.test.ts: no legal unit in a base (the
 * damage mode is not offered); no gear on the Board (the kill mode is not offered); repeat 0 / 1 times;
 * both modes once; repeat with the same or the other mode; replay determinism.
 */
import type { CardDefinition, CardMode, ResolveContext, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { dealDamage, findUnit } from "./effects.js";
import { findBoardCard, killGear } from "./gear.js";
import { isFaceUpGear, isUnitInstance } from "./unit-type.js";

export const ROCKET_BARRAGE_ENTITY_ID = "Rocket Barrage::Spell";

/** "Deal 4" (418.6). */
export const ROCKET_BARRAGE_DAMAGE = 4;

/** "a unit in a base" (355.9): a face-up Unit in a Base, either player's. */
const baseUnitTarget: TargetSpec = {
  description: "a unit in a base",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => {
    const unit = findUnit(state, instanceId);
    return unit !== undefined && isUnitInstance(unit) && unit.zone === "base" && !unit.hidden;
  },
};

/** "a gear" (355.9): a Gear on the Board (Base or Battlefield). */
const boardGearTarget: TargetSpec = {
  description: "a gear",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => isFaceUpGear(findBoardCard(state, instanceId)),
};

export const RocketBarrage: CardDefinition = {
  entityId: ROCKET_BARRAGE_ENTITY_ID,
  name: "Rocket Barrage",
  cardType: "Spell",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Mind" },
  // 820.1.b: "[Repeat] 4E+1 Mind" — the optional additional cost that repeats this spell's effect.
  repeatCost: { energy: 4, powerAmount: 1, powerDomain: "Mind" },
  targets: [],
  requires: ["targeting", "power-payment", "damage", "kill", "repeat"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: sfd-077-221; 'Choose one — Deal 4 to a unit in a base. / Kill a gear.' with [Repeat] 4E+1 Mind " +
    "(You may pay the additional cost to repeat this spell's effect, and may make different choices.) — " +
    "403.2 (mode chosen at play), 355.8 / 355.9 (per-mode targets), 418.6 (Deal 4 from the spell), " +
    "142.3.a (responsible player), 428.2 (Kill), 148.1.a.4 (Gear to Trash), 359.3.e.5 (target no longer legal → Ignored), " +
    "820.1.b (Repeat additional cost), 820.2.a (each additional execution chooses its own targets and mode), " +
    "131.2 (4 Energy + 1 Mind).",
  resolve: () => {
    throw new Error("Rocket Barrage resolves through its chosen mode (403.2); no mode was dispatched");
  },
  modes: [
    {
      id: "damage",
      targets: [baseUnitTarget],
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const unit = targetId === undefined ? undefined : findUnit(ctx.state, targetId);
        if (unit === undefined || !isUnitInstance(unit) || unit.zone !== "base" || unit.hidden) {
          ctx.log("Rocket Barrage (damage): target is no longer a unit in a base — Ignored (359.3.e.5)");
          return;
        }
        dealDamage(ctx.state, {
          sourceObjectId: ctx.item.instanceId,
          sourceType: "spell",
          responsiblePlayerId: ctx.item.controllerId,
          targetUnitId: unit.instanceId,
          baseAmount: ROCKET_BARRAGE_DAMAGE,
          damageProperties: {},
          originatingEffectId: ctx.item.entityId,
        });
        ctx.log(`Rocket Barrage: dealt ${ROCKET_BARRAGE_DAMAGE} to ${unit.instanceId} in a base (418.6)`);
      },
    },
    {
      id: "kill",
      targets: [boardGearTarget],
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const gear = targetId === undefined ? undefined : findBoardCard(ctx.state, targetId);
        if (!isFaceUpGear(gear)) {
          ctx.log("Rocket Barrage (kill): target is no longer a gear on the Board — Ignored (359.3.e.5)");
          return;
        }
        killGear(ctx.state, gear, "effect-kill");
        ctx.log(`Rocket Barrage: killed gear ${gear.instanceId} (428.2)`);
      },
    },
  ] satisfies CardMode[],
};

export function registerJayceRocketBarrage(): void {
  if (!hasCardDefinition(RocketBarrage.entityId)) registerCard(RocketBarrage);
}
