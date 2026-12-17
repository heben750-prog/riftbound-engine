/**
 * DIANA-R2 P2 — Hard Bargain (sfd-136-221), Spell, Chaos, 2 Energy.
 *
 * Printed:
 *   "[Reaction] (Play any time, even before spells and abilities resolve.)"
 *   "[Repeat] :rb_energy_2: (You may pay the additional cost to repeat this spell's effect.)"
 *   "Counter a spell unless its controller pays :rb_energy_2:."
 *
 * Rule basis:
 *  - 159.2.b / 813.1.b: [Reaction] timing.
 *  - 820.1 / 820.1.b / 820.2: [Repeat] is an optional additional cost; each paid
 *    Repeat re-runs this effect, and each execution asks the counter question
 *    again (`timing.ts` resumes the paused item at the next execution).
 *  - 426.1 / 426.1.a / 426.3: a Countered item does nothing and is cleared; the
 *    target is a Chain Item (spell only), and an already countered target is no
 *    longer legal.
 *  - The "unless its controller pays" pause: `counter-unless-pays.ts`
 *    (RULE_UNKNOWN: no official "unless" counter rule is in the locked
 *    20261009 text, so the pause follows the printed card text only).
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { getCardDefinition, hasCardDefinition, registerCard } from "./carddefs.js";
import { requestCounterUnlessPays } from "./counter-unless-pays.js";

export const HARD_BARGAIN_ENTITY_ID = "Hard Bargain::Spell";
/** Printed "pays [2]" — the Energy the target's controller may pay to stop the counter. */
export const HARD_BARGAIN_UNLESS_ENERGY = 2;

export const HardBargain: CardDefinition = {
  entityId: HARD_BARGAIN_ENTITY_ID,
  name: "Hard Bargain",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  repeatCost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requiresChainTarget: true,
  chainTargetCountMin: 1,
  chainTargetCountMax: 1,
  validateChainTarget: (_state, targetItem) => {
    // 426.3: a Chain Item target; "a spell" → itemType spell (not an ability).
    if (targetItem.itemType !== "spell") return false;
    // 426.1.a: an already countered item is no longer a legal target.
    if (targetItem.status === "countered") return false;
    // 426.1: "can't be countered" is a printed static modifier on the target.
    return getCardDefinition(targetItem.entityId)?.uncounterable !== true;
  },
  requires: ["reaction", "counter", "chain-target", "repeat"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Hard Bargain — '[Reaction] [Repeat] [2] Counter a spell unless its " +
    "controller pays [2].' — 159.2.b/813.1.b (Reaction), 820.1/820.1.b/820.2 (Repeat; each " +
    "execution asks again), 426.1/426.1.a/426.3 (counter a Chain Item; countered items do " +
    "nothing), 203.1/163 (2 Energy, payable by the target's controller only).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetChainItemId = item.targetChainItemIds[0];
    if (targetChainItemId === undefined) {
      ctx.log("Hard Bargain: no chain target — counter skipped (426.3)");
      return;
    }
    const paused = requestCounterUnlessPays(state, targetChainItemId, item, HARD_BARGAIN_UNLESS_ENERGY);
    ctx.log(
      paused
        ? `Hard Bargain: paused — ${targetChainItemId}'s controller may pay ${HARD_BARGAIN_UNLESS_ENERGY} (unless, 426.1)`
        : `Hard Bargain: ${targetChainItemId} countered or not payable — no question (426.1 / 426.1.a)`,
    );
  },
};

/** Idempotent global registration. */
export function registerHardBargain(): void {
  if (!hasCardDefinition(HARD_BARGAIN_ENTITY_ID)) registerCard(HardBargain);
}
