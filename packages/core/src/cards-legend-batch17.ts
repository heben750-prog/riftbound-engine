/**
 * LEGEND-17 (G6) — cost-shape extensions. Batch member so far: Renekton Butcher of the Sands
 * (canonical `Renekton Butcher of the Sands::Legend`; printed on the Legend, rulesTextRaw verbatim from
 *
 *   "[Reaction][>] :rb_rune_rainbow::rb_rune_rainbow:, :rb_exhaust:: [Add] :rb_energy_2:.
 *    Spend this Energy only to play units or activated abilities of units."
 *
 * Status: FULL for Renekton (see tests/legend17-renekton.test.ts). Teemo Swift Scout and Starry Eyed
 * Songstress are NOT implemented in LEGEND-17 (no partial registration; see the commit message).
 *
 * Rule basis:
 *  - 430.1 / 430.2: an Add ability puts Energy into a restricted bucket immediately; it is not a Chain item.
 *  - 203.1 / 428.1 / 416.2 / 143.3: the Power component ([A][A], Universal) and [Exhaust] are costs, paid on
 *    activation before the Add resolves.
 *  - 430.3: the ability carries `reactionTag` (it is offered in the Add-reaction window) and `reactionTimed`.
 *  - FWBG-6 assumptions (RULE_UNKNOWN, not conclusions; proof tests in tests/fwbg6-reaction-proof.test.ts):
 *    R-1 an immediate Add is treated as NOT joining the Chain (no Chain item); R-2 the printed
 *    `[Reaction][>]` is treated as equivalent to `[Reaction], [Legion] —` (same two permissions).
 *  - 163.2.b: the two Universal Power pay any Domain (payPower "Universal").
 *  - "units or activated abilities of units": the `unit-ability` ResourceUse (restricted-resources.ts) — a
 *    direct play of a Unit, or an activation whose source is a Unit. Gear, Spell and Legend sources do not
 *    qualify, and Renekton's own Add (sourced from a Legend) is not an activation it can fund.
 *  - 167: the restricted bucket empties with the Rune Pool at the end of the turn (clearRestrictedPool).
 */
import type { ActivatedAbilitySpec } from "./activated.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { addRestrictedEnergy } from "./restricted-resources.js";

export const RENEKTON_BUTCHER_OF_THE_SANDS_ENTITY_ID = "Renekton Butcher of the Sands::Legend";

/** "[Add] [2]" — the printed Energy amount banked by the ability. */
export const RENEKTON_BUTCHER_ADD_AMOUNT = 2;

/** "[A][A]" — the printed Universal Power cost of the ability (163.2.b). */
export const RENEKTON_BUTCHER_POWER_COST = 2;

export const RenektonButcherOfTheSands: CardDefinition = {
  entityId: RENEKTON_BUTCHER_OF_THE_SANDS_ENTITY_ID,
  name: "Renekton, Butcher of the Sands",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "" },
  targets: [],
  requires: ["exhaust", "add-resource", "activated-ability"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: 'Reaction [>] [A][A], [Exhaust]: [Add] [2]. Spend this Energy only to play units or " +
    "activated abilities of units.' — 430.1/430.2 (Add), 431.3 (Reaction window), 163.2.b (Universal Power), " +
    "416.2/143.3 (Exhaust cost), 167 (bucket empties with the Rune Pool).",
  resolve: () => {},
};

function renektonAddAbility(): ActivatedAbilitySpec {
  return {
    costPower: { amount: RENEKTON_BUTCHER_POWER_COST, domain: "Universal" },
    costExhaust: true,
    resolvesImmediately: true,
    reactionTag: true,
    reactionTimed: true,
    effectText:
      "[Reaction][>] [A][A], [exhaust]: [Add] [2]. Spend this Energy only to play units or activated abilities of units. (Abilities that add resources can't be reacted to.)",
    resolve: (ctx) => {
      addRestrictedEnergy(ctx.state, ctx.playerId as 0 | 1, "unit-ability", RENEKTON_BUTCHER_ADD_AMOUNT);
      ctx.log(
        `Renekton Butcher of the Sands: restricted Energy ${RENEKTON_BUTCHER_ADD_AMOUNT} for player ${ctx.playerId} ` +
          "(430.1/430.2, Power and [exhaust] as costs, 428.1; spend only on units / unit abilities)",
      );
    },
  };
}

// ─── Registration ────────────────────────────────────────────

let registered = false;

export function registerLegendBatch17(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(RenektonButcherOfTheSands.entityId)) registerCard(RenektonButcherOfTheSands);
  if (activatedAbilitiesOf(RENEKTON_BUTCHER_OF_THE_SANDS_ENTITY_ID).length === 0) {
    registerActivatedAbilities(RENEKTON_BUTCHER_OF_THE_SANDS_ENTITY_ID, [renektonAddAbility()]);
  }
}

registerLegendBatch17();
