/**
 * Round 47 · WP-A — REAL consumer for the "up to N" count choice (388.1.b / 388.2).
 *
 *   Gentle Gemdragon — unl-104-219 (Unit).
 *     "When you play me or another Dragon, ready up to 2 runes."
 *
 * The effect pauses in `GameState.pendingEffectCount` (triggers.ts::beginUpToRunes)
 * and `chooseEffectCount` resumes it with 0..2 (or skips the pause entirely when
 * no rune can be readied, 359.3.e).
 *
 * R48: "another Dragon" is wired through the `unitPlayed` event
 * (actions.ts::applyPlayUnit). Dragon identity uses DRAGON_ENTITY_IDS (below).
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { UNIT_PLAYED_TRIGGER_WHEN, beginUpToRunes } from "./triggers.js";
import { DRAGON_ENTITY_IDS, isDragonIdentity as isDragon } from "./unit-identity.js";

export const GENTLE_GEMDRAGON_ENTITY_ID = "Gentle Gemdragon::Unit";

/**
 * `unit-identity.ts` so engine predicates can read the same list. Re-exported
 * here for the existing consumers/tests.
 */
export { DRAGON_ENTITY_IDS };

export const GentleGemdragon: CardDefinition = {
  entityId: GENTLE_GEMDRAGON_ENTITY_ID,
  name: "Gentle Gemdragon",
  cardType: "Unit",
  // unl-104-219: 8 Energy, no Power, 8 Might (Might lives on the CardInstance).
  cost: { energy: 8, powerAmount: 0, powerDomain: "" },
  targets: [],
  requires: [],
  supportNotes: [],
  ruleBasis:
    "unl-104-219; 'When you play me or another Dragon, ready up to 2 runes.'; " +
    "383.4.a (when you play me), 388.1.b / 388.2 (up to N), 359.3.e, 416.1 (Ready)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis: "383.4.a / 388.2 / 416.1 — 'ready up to 2 runes'",
      resolve: (ctx) => {
        beginUpToRunes(ctx.state, ctx.item.controllerId, 2, GENTLE_GEMDRAGON_ENTITY_ID);
        ctx.log(`Gentle Gemdragon: ready up to 2 runes — controller ${ctx.item.controllerId}`);
      },
    },
    {
      // R48 — "or another Dragon": a `unitPlayed` event of a different Dragon
      // the same controller played (the event filter in triggers.ts checks
      // control; identity/type are checked here, 383.2.a.1).
      when: UNIT_PLAYED_TRIGGER_WHEN,
      ruleBasis: "383.4.a / 388.2 / 416.1 — 'another Dragon': ready up to 2 runes",
      condition: (_state, source, event) =>
        event?.kind === "unitPlayed" &&
        event.instanceId !== source.instanceId &&
        isDragon(event.entityId, event.unitTypes),
      resolve: (ctx) => {
        beginUpToRunes(ctx.state, ctx.item.controllerId, 2, GENTLE_GEMDRAGON_ENTITY_ID);
        ctx.log(`Gentle Gemdragon: another Dragon played — ready up to 2 runes — controller ${ctx.item.controllerId}`);
      },
    },
  ],
};

export function registerUpToNCards(): void {
  if (!hasCardDefinition(GentleGemdragon.entityId)) registerCard(GentleGemdragon);
}

registerUpToNCards();
