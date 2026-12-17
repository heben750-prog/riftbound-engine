/**
 * R85 slice `legend-unit-activated` — two cards whose printed ability is an
 * ACTIVATED ability on a Legend (Legend Zone source) and on a Unit (Board
 * source):
 *
 *  - Lee Sin Blind Monk::Legend (ogn-257-298, OGN) —
 *      "[1 Energy], [Exhaust]: Buff a friendly unit."
 *    Printed parenthetical "(If it doesn't have a buff, it gets a +1 [M]
 *    buff.)" is the `buffUnit` semantics (427.1 / 823.1), already implemented.
 *    The source is the Legend, which lives in the Legend Zone (174.2.b) and may
 *    have Activated Abilities (174.8 / 376). Target: a friendly unit at any
 *    board location (355.9.a.1, "a unit").
 *
 *  - Dragonsoul Sage::Unit (UNL, 2 Energy, Body, Might 1) —
 *      "[Reaction][>] [E]: [Add] [1 Energy]. (Abilities that add resources
 *       can't be reacted to.)"
 *    Add-type ability: resolves as soon as it is finalized (429.2 / 430.2), so
 *    it is paid AND resolved inside `activateAbility` with no Chain item and no
 *    response window. Printed `[Reaction]` is carried by the two fields the
 *    Honeyfruit precedent uses: `reactionTag` (431.3 Add-reaction payment
 *    window) and `reactionTimed` (813.1.c.2 timing).
 *
 * Both are registered ONLY by `registerR85LegendUnitActivated()` (no import-time
 * side effect), same convention as cards-r78-activated-add.ts.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import type { ActivatedAbilitySpec } from "./activated.js";
import { addEnergyEffect } from "./effects.js";
import { buffUnit } from "./buffs.js";
import { findBoardCard } from "./gear.js";
import { appliedByActivated } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Lee Sin Blind Monk (Legend) ─────────────────────────────

export const LEE_SIN_BLIND_MONK_ENTITY_ID = "Lee Sin Blind Monk::Legend";

/** Legend: no printed play cost; `cardType` "Other" is the Legend carrier (see cards-rad.ts). */
export const LeeSinBlindMonk: CardDefinition = {
  entityId: LEE_SIN_BLIND_MONK_ENTITY_ID,
  name: "Lee Sin - Blind Monk",
  cardType: "Other",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["buff", "targeting", "activated-ability"],
  supportNotes: [],
  ruleBasis:
    "ogn-257-298; '[1 Energy], [Exhaust]: Buff a friendly unit. (If it doesn't have a " +
    "buff, it gets a +1 [M] buff.)' — 174.8 / 376 (Legend Activated Ability), 174.2.b / " +
    "384.2 (Legend Zone source), 377.1 / 377.3 / 203.1 (cost before effect), 143.3 / 416.2 " +
    "([E] cost: source must be Ready), 355.9.a.1 / 403.2 (a friendly unit target), " +
    "427.1 / 823.1 (Buff).",
  resolve: () => {},
};

/**
 * Lee Sin ability #0 — `[1 Energy], [Exhaust]: Buff a friendly unit.`
 * The target is a friendly unit anywhere on the board (355.9.a.1 "a unit").
 * Enemy targets are rejected by the generic target validator (`scope: "friendly"`).
 */
function leeSinBuffAbility(): ActivatedAbilitySpec {
  return {
    costEnergy: 1,
    costExhaust: true,
    targets: [{ kind: "unit", scope: "friendly", location: "board" }],
    effectText: "[1 Energy], [Exhaust]: Buff a friendly unit.",
    resolve: (ctx) => {
      const targetId = ctx.targetInstanceIds?.[0];
      if (targetId === undefined) {
        throw new Error("Lee Sin Blind Monk: buff ability resolved without a target (355.9)");
      }
      // 403.2: a target that left the board before resolution is no
      // longer legal — the effect does nothing (no throw).
      const live = findBoardCard(ctx.state, targetId);
      if (!live || !isUnitInstance(live) || (live.zone !== "base" && live.zone !== "battlefield")) {
        ctx.log(`Lee Sin Blind Monk: target ${targetId} left the board — nothing happens (403.2)`);
        return;
      }
      const gained = buffUnit(ctx.state, targetId, appliedByActivated(ctx));
      ctx.log(
        gained
          ? `Lee Sin Blind Monk: ${targetId} gained a Buff`
          : `Lee Sin Blind Monk: ${targetId} already had a Buff — nothing happens (823.1)`,
      );
    },
  };
}

// ─── Dragonsoul Sage (Unit) ──────────────────────────────────

export const DRAGONSOUL_SAGE_ENTITY_ID = "Dragonsoul Sage::Unit";

export const DragonsoulSage: CardDefinition = {
  entityId: DRAGONSOUL_SAGE_ENTITY_ID,
  name: "Dragonsoul Sage",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["exhaust", "add-resource"],
  supportNotes: [],
  ruleBasis:
    "unl-093-219 / opp-093-219; '[Reaction][>] [E]: [Add] [1 Energy]. (Abilities that add " +
    "resources can't be reacted to.)' — 377.1 / 377.3 (Activated Ability on a Unit, 145.2), " +
    "143.3 / 416.2 ([E] cost), 429.2 / 430.2 (Add resolves as soon as finalized, no Chain " +
    "item, no response window), 431.3 / 430.3 (printed [Reaction] = Add-reaction payment " +
    "window), 813.1.c.2 (Reaction timing: Closed States on any player's turn).",
  resolve: () => {},
};

/**
 * Dragonsoul Sage ability #0 — `[Reaction][>] [E]: [Add] [1 Energy].`
 * Pays the [E] cost (source must be Ready, becomes Exhausted — 143.3), then adds
 * 1 Energy immediately. Nothing is put on the Chain (430.2): the add cannot be
 * responded to, so Priority/Focus never pass for it.
 */
function dragonsoulSageAddAbility(): ActivatedAbilitySpec {
  return {
    costExhaust: true,
    resolvesImmediately: true,
    reactionTag: true,
    reactionTimed: true,
    effectText:
      "[Reaction][>] [E]: [Add] [1 Energy]. (Abilities that add resources can't be reacted to.)",
    resolve: (ctx) => {
      addEnergyEffect(ctx.state, ctx.playerId, 1);
      ctx.log(
        `Dragonsoul Sage: Added 1 Energy to player ${ctx.playerId} ` +
          "(430.1/429.2, source exhausted as a cost, 143.3)",
      );
    },
  };
}

let registered = false;

/**
 * Register Lee Sin Blind Monk and Dragonsoul Sage with their activated
 * abilities. Idempotent. Call once from the registry wiring point.
 */
export function registerR85LegendUnitActivated(): void {
  if (registered) return;
  registered = true;
  for (const definition of [LeeSinBlindMonk, DragonsoulSage]) {
    if (!hasCardDefinition(definition.entityId)) registerCard(definition);
  }
  if (activatedAbilitiesOf(LEE_SIN_BLIND_MONK_ENTITY_ID).length === 0) {
    registerActivatedAbilities(LEE_SIN_BLIND_MONK_ENTITY_ID, [leeSinBuffAbility()]);
  }
  if (activatedAbilitiesOf(DRAGONSOUL_SAGE_ENTITY_ID).length === 0) {
    registerActivatedAbilities(DRAGONSOUL_SAGE_ENTITY_ID, [dragonsoulSageAddAbility()]);
  }
}
