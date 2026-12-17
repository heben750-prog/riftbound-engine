/**
 * R85 — Sett Brawler (ogn-164-298): "When I'm played and when I conquer, buff
 * me. Spend my buff: Give me +4 [M] this turn."
 *
 * Canonical: cards-20260909.json `ogn-164-298` — Unit · Champion · Body ·
 * 5 Energy / 1 Power / MIGHT 4. (Might 4, not 5: the cost line's 5 is Energy.)
 *
 * Seam: `ActivatedAbilitySpec.costSpendBuff` (activated.ts) — the self
 * "Spend my buff" base cost (823.1.b), enumerated/validated/paid in
 * actions.ts. Only the self-buff variant is modelled; the printed clause offers
 * no friendly-unit choice, so nothing is collapsed away.
 *
 * COVERAGE (why `supportNotes` is empty — i.e. why this counts as FULL):
 * every printed clause is executed AND asserted through the public API in
 * tests/spend-buff-cost.test.ts:
 *   1. "When I'm played … buff me"  → playCard path (enumerator-driven) grants
 *      exactly 1 buff, Might 4 → 5.
 *   2. "… and when I conquer, buff me" → applyConquer + trigger pass grants
 *      1 buff, and a re-buff of an already-buffed Unit is a no-op (383.4).
 *   3. "Spend my buff: +4 Might this turn" → offered while buffed, rejected
 *      without one, buff spent atomically, +4 expires at end of turn.
 * The activated ability has NO energy/rune cost of its own, so mixed-cost
 * atomicity is inapplicable and is pinned as such in the test file rather than
 * left unstated.
 */
import type { CardDefinition, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { modifyMight } from "./effects.js";
import { buffUnit } from "./buffs.js";
import { findBoardCard } from "./gear.js";
import { appliedByItem } from "./seam-events-s1.js";

export const SETT_BRAWLER_ENTITY_ID = "Sett Brawler::Unit";

function buffMe(when: "played" | "conquered"): TriggeredAbilityDefinition {
  return {
    when,
    ruleBasis: `ogn-164-298; when I'm played and when I conquer, buff me (823.1.b, 383.4)`,
    resolve: (ctx) => {
      if (!findBoardCard(ctx.state, ctx.item.instanceId)) return;
      const gained = buffUnit(ctx.state, ctx.item.instanceId, appliedByItem(ctx.item));
      ctx.log(`Sett Brawler: ${when}; ${gained ? "gained a buff" : "already buffed"}`);
    },
  };
}

export const SettBrawler: CardDefinition = {
  entityId: SETT_BRAWLER_ENTITY_ID,
  name: "Sett Brawler",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  requires: ["buff-resource", "activated-ability", "temporary-modifier", "triggered-ability"],
  supportNotes: [],
  ruleBasis:
    "ogn-164-298; when I'm played / conquer, buff me (823.1.b, 383.4); " +
    "Spend my buff: +4 Might this turn (377.1/377.3, 204.1.b, 203.1, 143.2.c).",
  resolve: () => {},
  triggeredAbilities: [buffMe("played"), buffMe("conquered")],
};

export function registerSettBrawler(): void {
  if (!hasCardDefinition(SETT_BRAWLER_ENTITY_ID)) registerCard(SettBrawler);
  if (activatedAbilitiesOf(SETT_BRAWLER_ENTITY_ID).length === 0) {
    registerActivatedAbilities(SETT_BRAWLER_ENTITY_ID, [
      {
        costSpendBuff: 1,
        effectText: "Spend my buff: Give me +4 [M] this turn.",
        resolve: (ctx) => {
          if (!findBoardCard(ctx.state, ctx.instanceId)) {
            ctx.log("Sett Brawler: source left the board — +4 Might has no effect");
            return;
          }
          modifyMight(ctx.state, ctx.instanceId, 4, "untilEndOfTurn", SETT_BRAWLER_ENTITY_ID, ctx.instanceId);
          ctx.log("Sett Brawler: spent its buff; +4 Might this turn");
        },
      },
    ]);
  }
}
