/**
 * LEGEND-21 (G8) — the GRANT semantics: Pride of Nazumah + Boy Who Shattered Time.
 *
 *   Pride of Nazumah::Legend (rad-147-167):
 *     "[1 Energy], [Exhaust]: Give a friendly unit "I have [Assault] equal to my [Shield]" this turn.
 *      (+1 [M] for each instance of Assault while it's an attacker.)"
 *   Boy Who Shattered Time::Legend (rad-139-167):
 *     "[Empower] — [1 Energy], [Exhaust] (Use only if not Empowered.)
 *      Disempower me, [Exhaust]: Reduce the cost of the next unit you play this turn by [2][rainbow]
 *      and give it "Kill me at end of turn.""
 *
 * Mechanics used (all existing seams, no new field on GameState / CardInstance / NextCardDiscount):
 *  - Pride grants a LIVE Assault: `effects.ts::grantAssaultEqualToShield` pushes a TemporaryModifier
 *    (`stat: "assaultEqualToShield"`); `assaultValue` reads `amount × shieldValue(unit)` on every call.
 *  - Boy's Empower is `cards-empower-cost.ts::empowerCostAbility` with the printed [Exhaust] added.
 *  - Boy's Disempower is `costDisempowerSource` (443.1.a) + `costExhaust` (416.2). Its effect writes one
 *    "next card" credit (next-card-discount.ts::grantNextCardDiscount) whose source is the Legend. The
 *    credit is unit-only because its source is in UNIT_ONLY_NEXT_CARD_CREDIT_SOURCE_ENTITY_IDS.
 *  - The played Unit gets the "Kill me at end of turn" rider as a ledger keyword
 *    (`effects.ts::grantKeyword`, duration untilEndOfTurn) in legion.ts::markCardPlayed.
 *  - The rider is executed in the Ending Step by turn.ts::killUnitsWithEndOfTurnRider.
 *
 * Rule basis (core-20261009):
 *  - 807.1.b / 807.2: Assault Value is summed over granted instances; "I have [Assault] equal to my
 *    [Shield]" is a granted Assault whose value is the Unit's current Shield (814.2).
 *  - 317.2.c: "this turn" grants expire at the Expiration Step.
 *  - 827.1 / 827.2 / 442.1.b-c: Empower is a binary status; an Empowered source is not Empowered again.
 *  - 443.1.a / 416.2: Disempower and Exhaust are costs paid before the effect (203.1).
 *  - 356.4.c.1 / 356.6: a cost reduction changes one component only and never goes below zero.
 *  - 426.1.c: a countered play does not refund its credit; a Unit that is not on the Board has
 *    nothing to receive the rider, so no rider is written.
 *  - 317.1: the Ending Step effects of the rider run before the Expiration Step (317.2).
 *
 * Status:
 *  - Pride of Nazumah: FULL (tests/legend21-grant-semantics.test.ts).
 *  - Boy Who Shattered Time: FULL (same test file). The rider is a direct Ending Step kill, not a
 *    Chain item. A Chain response to the rider is not modelled.
 *
 * Explicit boundaries (fail closed, never faked):
 *  - A "next unit" credit is consumed only by a completed Unit play (any Unit play path that calls
 *    markCardPlayed). A Unit played face-down (Hide) is hidden, so it receives no rider.
 */
import type { ActivatedAbilityContext, ActivatedAbilitySpec } from "./activated.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { empowerCostAbility } from "./cards-empower-cost.js";
import { findUnit, grantAssaultEqualToShield } from "./effects.js";
import { grantNextCardDiscount } from "./next-card-discount.js";

export const PRIDE_OF_NAZUMAH_ENTITY_ID = "Pride of Nazumah::Legend";
export const BOY_WHO_SHATTERED_TIME_ENTITY_ID = "Boy Who Shattered Time::Legend";

/** "[1 Energy], [Exhaust]" — the Pride activation's Energy cost. */
export const PRIDE_ENERGY_COST = 1;
/** "Reduce the cost ... by [2][rainbow]" — the Energy component of the reduction. */
export const BOY_NEXT_UNIT_ENERGY_REDUCTION = 2;
/** "... by [2][rainbow]" — the Rainbow (Power) component of the reduction. */
export const BOY_NEXT_UNIT_RAINBOW_REDUCTION = 1;
/** "[Empower] — [1 Energy], [Exhaust]" — the Empower Energy cost. */
export const BOY_EMPOWER_ENERGY_COST = 1;

// ─── Pride of Nazumah ────────────────────────────────────────

/**
 * "Give a friendly unit 'I have [Assault] equal to my [Shield]' this turn." Target: a friendly Unit on
 * the Board (base or battlefield, 355.9.a.1). If the target has left the Board when the ability
 * resolves, nothing is granted (355.9: an illegal target at resolution has no effect).
 */
function prideActivated(): ActivatedAbilitySpec {
  return {
    costEnergy: PRIDE_ENERGY_COST,
    costExhaust: true,
    targets: [{ kind: "unit", scope: "friendly", location: "board" }],
    effectText: "[1], [Exhaust]: Give a friendly unit \"I have [Assault] equal to my [Shield]\" this turn.",
    resolve: (ctx: ActivatedAbilityContext) => {
      const targetId = ctx.targetInstanceIds?.[0];
      const target = targetId === undefined ? undefined : findUnit(ctx.state, targetId);
      if (targetId === undefined || target === undefined || target.hidden === true ||
          (target.zone !== "base" && target.zone !== "battlefield")) {
        ctx.log("Pride of Nazumah (activated): no friendly unit on the Board — nothing is granted (355.9)");
        return;
      }
      grantAssaultEqualToShield(ctx.state, targetId, "untilEndOfTurn", PRIDE_OF_NAZUMAH_ENTITY_ID, ctx.instanceId);
      ctx.log(`Pride of Nazumah: unit ${targetId} has Assault equal to its Shield this turn (807.2, 317.2.c)`);
    },
  };
}

export const PrideOfNazumah: CardDefinition = {
  entityId: PRIDE_OF_NAZUMAH_ENTITY_ID,
  name: "Pride of Nazumah",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "" },
  targets: [],
  requires: ["activated-ability", "exhaust", "assault-equal-to-shield-grant"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: rad-147-167; '[1 Energy], [Exhaust]: Give a friendly unit \"I have [Assault] equal to my " +
    "[Shield]\" this turn.' — 807.1.b / 807.2 (granted Assault instances sum), 814.2 (Shield Value read live), " +
    "416.2 (Exhaust cost), 355.9.a.1 (a friendly unit), 317.2.c (this turn).",
  resolve: () => {},
};

// ─── Boy Who Shattered Time ──────────────────────────────────

/**
 * "Disempower me, [Exhaust]: Reduce the cost of the next unit you play this turn by [2][rainbow] and give
 * it 'Kill me at end of turn.'" The credit is written here (the cost); the rider is written when that Unit
 * play completes (legion.ts::markCardPlayed).
 */
function boyDisempowerActivated(): ActivatedAbilitySpec {
  return {
    costDisempowerSource: true,
    costExhaust: true,
    effectText:
      "Disempower me, [Exhaust]: Reduce the cost of the next unit you play this turn by [2][rainbow] " +
      "and give it \"Kill me at end of turn.\"",
    resolve: (ctx: ActivatedAbilityContext) => {
      grantNextCardDiscount(ctx.state, ctx.playerId, {
        sourceInstanceId: ctx.instanceId,
        energy: BOY_NEXT_UNIT_ENERGY_REDUCTION,
        rainbow: BOY_NEXT_UNIT_RAINBOW_REDUCTION,
      });
      ctx.log(
        `Boy Who Shattered Time: next unit p${ctx.playerId} plays this turn costs ${BOY_NEXT_UNIT_ENERGY_REDUCTION}E + ` +
        `${BOY_NEXT_UNIT_RAINBOW_REDUCTION} rainbow less, and gains "Kill me at end of turn" (356.4.c.1)`,
      );
    },
  };
}

/** "[Empower] — [1 Energy], [Exhaust] (Use only if not Empowered.)" */
function boyEmpowerActivated(): ActivatedAbilitySpec {
  return { ...empowerCostAbility({ energy: BOY_EMPOWER_ENERGY_COST }), costExhaust: true };
}

export const BoyWhoShatteredTime: CardDefinition = {
  entityId: BOY_WHO_SHATTERED_TIME_ENTITY_ID,
  name: "Boy Who Shattered Time",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "" },
  targets: [],
  requires: ["empower", "empowered", "activated-ability", "exhaust", "cost-reduction-next-unit", "granted-keyword"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: rad-139-167; '[Empower] — [1 Energy], [Exhaust] (Use only if not Empowered.) Disempower me, " +
    "[Exhaust]: Reduce the cost of the next unit you play this turn by [2][rainbow] and give it \"Kill me at end " +
    "of turn.\"' — 827.1 / 827.1.c.1 / 442.1.b (Empower, only if not Empowered), 443.1.a (Disempower cost), 416.2 " +
    "(Exhaust cost), 356.4.c.1 / 356.6 (Energy and Power reduced separately, never below 0), 426.1.c (a countered " +
    "play does not refund), 317.1 (Ending Step kill), 317.2.c (this turn).",
  resolve: () => {},
};

// ─── Registration ────────────────────────────────────────────

let registered = false;

/** Register Pride of Nazumah and Boy Who Shattered Time (default registry). Idempotent. */
export function registerLegendBatch21(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(PrideOfNazumah.entityId)) registerCard(PrideOfNazumah);
  if (!hasCardDefinition(BoyWhoShatteredTime.entityId)) registerCard(BoyWhoShatteredTime);
  if (activatedAbilitiesOf(PrideOfNazumah.entityId).length === 0) {
    registerActivatedAbilities(PrideOfNazumah.entityId, [prideActivated()]);
  }
  if (activatedAbilitiesOf(BoyWhoShatteredTime.entityId).length === 0) {
    registerActivatedAbilities(BoyWhoShatteredTime.entityId, [boyEmpowerActivated(), boyDisempowerActivated()]);
  }
}

registerLegendBatch21();
