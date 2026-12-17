/**
 * Imperial Decree (ogn-221-298) — Spell, 5 Energy + 2 Order Power, [Action].
 *
 *   "[Action] (Play on your turn or in showdowns.)
 *    When any unit takes damage this turn, kill it."
 *
 * core-20261009: 159.2.a (Action: playable in an Open State and during Showdowns),
 * 391.2 / 392 (a Delayed Triggered Ability; the rules' own example is Noxian Guillotine,
 * "Kill it the next time it takes damage this turn"), 317.2.c (expires at the Ending Phase),
 * 359.3.e.16 (not generated once the Ending Step has begun), 359.3.e.5 (dead target ignored),
 * 428 (kill). The watch model and the damage/prevention interaction are documented in
 * damage-kill-watch.ts.
 *
 * Resolution creates the watch only. Nothing is killed at resolution (the trigger is
 * "when a unit takes damage", not "kill a unit now").
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { addDamageKillWatch } from "./damage-kill-watch.js";

export const IMPERIAL_DECREE_ENTITY_ID = "Imperial Decree::Spell";

export const ImperialDecree: CardDefinition = {
  entityId: IMPERIAL_DECREE_ENTITY_ID,
  name: "Imperial Decree",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 5, powerAmount: 2, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "damage", "showdown-timing"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ogn-221-298; '[Action] When any unit takes damage this turn, kill it.' — " +
    "159.2.a (Action), 391.2 / 392 (Delayed Triggered Ability, Noxian Guillotine example), " +
    "317.2.c (this turn), 359.3.e.16 (no watch once the Ending Step has begun), " +
    "359.3.e.5 (dead target ignored), 370 / 428 (kill through the death exit).",
  resolve: (ctx: ResolveContext) => {
    const watch = addDamageKillWatch(ctx.state, {
      sourceEntityId: ctx.item.entityId,
      sourceInstanceId: ctx.item.instanceId,
      controller: ctx.item.controllerId,
    });
    ctx.log(
      watch === undefined
        ? "Imperial Decree: the Ending Step has begun, so no damage watch is created (359.3.e.16)"
        : `Imperial Decree: any unit that takes damage this turn is killed (391.2, watch ${watch.id})`,
    );
  },
};

let registered = false;

/** Register Imperial Decree. Idempotent; called from cards-real.ts. */
export function registerImperialDecreeCard(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(ImperialDecree.entityId)) registerCard(ImperialDecree);
}
