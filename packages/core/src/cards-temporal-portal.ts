/**
 * Temporal Portal (Gear, 3 Energy / Mind).
 *   ":rb_rune_rainbow:, :rb_exhaust:: Give the next spell you play this turn
 *    [Repeat] equal to its cost."
 *
 * 820 — the grant is one optional `PlayerState.pendingRepeatGrant`, written here
 * and read/consumed by actions.ts (`effectiveRepeatCost`): the next Spell played
 * this turn may pay Repeat = its (reduced) cost. A printed `repeatCost` wins and
 * the grant is still consumed (no stacking). A non-Spell does not consume it;
 * a Spell played consumes it whether or not Repeat is paid; turn end clears it
 * (317.2, triggers.ts::clearTriggerPerformances). Hidden plays (play-from-hidden)
 * neither use nor consume it. No RuleEvent: resolutionTraces only.
 * Exhaust-gated (143.3): no once-per-turn limit; a re-readied Portal may activate again.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { registerActivatedAbilities } from "./activated.js";

export const TEMPORAL_PORTAL_ENTITY_ID = "Temporal Portal::Gear";

export const TemporalPortal: CardDefinition = {
  entityId: TEMPORAL_PORTAL_ENTITY_ID,
  name: "Temporal Portal",
  cardType: "Gear",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Mind" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Mind" },
    equippable: false,
  },
  targets: [],
  requires: ["gear", "activated-ability", "repeat"],
  supportNotes: [],
  ruleBasis:
    "Temporal Portal; ':rb_rune_rainbow:, :rb_exhaust:: Give the next spell you play this turn [Repeat] equal to its cost.' — " +
    "377 (activated ability), 143.3 (Exhaust), 820 (Repeat), 317.2 (lasts this turn).",
  resolve: () => {},
};

let abilitiesRegistered = false;

export function registerTemporalPortal(): void {
  if (!hasCardDefinition(TEMPORAL_PORTAL_ENTITY_ID)) registerCard(TemporalPortal);
  if (abilitiesRegistered) return;
  abilitiesRegistered = true;
  registerActivatedAbilities(TEMPORAL_PORTAL_ENTITY_ID, [
    {
      costPower: { amount: 1, domain: "Universal" },
      costExhaust: true,
      effectText: "Give the next spell you play this turn [Repeat] equal to its cost.",
      resolve: (ctx) => {
        // 820: a later activation the same turn (after a re-ready) simply refreshes the grant.
        ctx.state.players[ctx.playerId].pendingRepeatGrant = {
          sourceInstanceId: ctx.instanceId,
          turnNumber: ctx.state.turnCount,
        };
        ctx.log(`Temporal Portal: next spell this turn gains Repeat equal to its cost (820) [${ctx.instanceId}]`);
      },
    },
  ]);
}
