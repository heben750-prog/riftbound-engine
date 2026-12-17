/**
 * Round 64 · WP-B — first REAL consumer of `buff-resource`.
 *
 *   Albus Ferros — ogn-230-298. Unit (Order, Rare). Data
 *   4 Energy, no Power (0), 3 Might, domain ["Order"].
 *   Printed text:
 *     "When you play me, spend any number of buffs. For each buff spent,
 *      channel 1 rune exhausted."
 *
 * Why this closes `buff-resource` and not just its tag:
 *
 *  1. "spend any number of buffs" is the R47 up-to-N choice (388.1.b / 388.2)
 *     with a buff-count ceiling — `triggers.ts::beginUpToBuffSpend` counts the
 *     FRIENDLY board Units that actually carry a buff and parks the pause with
 *     its own `effectId` ("spend-buffs-channel"). With nothing to spend the
 *     effect resolves as 0 and never pauses (359.3.e).
 *  2. `chooseEffectCount` sets the amount. For a partial spend the controller
 *     names each unit with `chooseBuffUnit` as the instruction executes (742.1).
 *     `triggers.ts::spendBuffsAndChannel` calls `buffs.ts::spendBuff` once per
 *     chosen buff and then `resources.ts::channelRunes(player, spent,
 *     { arriveExhausted: true })` — "channel 1 rune exhausted" per buff.
 *
 * Nothing here changes `actions.ts` or `combat.ts`; the pause rides on the
 * existing `pendingEffectCount` slot, so no new GameState field is introduced.
 *
 * is the printed whole of Albus Ferros — the card has no second clause.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { beginUpToBuffSpend } from "./triggers.js";

export const ALBUS_FERROS_ENTITY_ID = "Albus Ferros::Unit";

export const AlbusFerros: CardDefinition = {
  entityId: ALBUS_FERROS_ENTITY_ID,
  name: "Albus Ferros",
  cardType: "Unit",
  // ogn-230-298: 4 Energy, no Power, 3 Might (Might lives on the CardInstance).
  cost: { energy: 4, powerAmount: 0, powerDomain: "" },
  targets: [],
  requires: ["buff-resource", "triggered-ability"],
  supportNotes: [],
  ruleBasis:
    "ogn-230-298; 'When you play me, spend any number of buffs. For each buff " +
    "spent, channel 1 rune exhausted.'; 383.4.a (when you play me), 388.1.b / " +
    "388.2 (up to N), 359.3.e, 702.2.b (spending a buff), 431.2 (Channel " +
    "with an arrival condition)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis: "383.4.a / 388.2 / 702.2.b / 431.2 — 'spend any number of buffs, then channel'",
      resolve: (ctx) => {
        beginUpToBuffSpend(ctx.state, ctx.item.controllerId, ALBUS_FERROS_ENTITY_ID);
        ctx.log(
          `Albus Ferros: spend any number of buffs — controller ${ctx.item.controllerId}`,
        );
      },
    },
  ],
};

export function registerAlbusFerros(): void {
  if (!hasCardDefinition(AlbusFerros.entityId)) registerCard(AlbusFerros);
}

registerAlbusFerros();
