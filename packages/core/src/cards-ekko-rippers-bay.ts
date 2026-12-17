/**
 * UNL-214/219 "Ripper's Bay"; canonical entity `Rippers Bay::Battlefield`).
 *
 * Official text (cards-20261031.json, `text.plain`, verbatim):
 *   "When a unit here is returned to a player's hand, that player may pay :rb_energy_1: to channel 1 rune
 *    exhausted."
 *
 * IMPLEMENTED. A Battlefield-sourced `zoneTransition` triggered ability with `actsForReturnedUnitOwner`,
 * collected by `triggers.ts::collectBattlefieldUnitReturnedTriggers`.
 *
 *  - Condition: a Unit moved from THIS Battlefield (`fromBattlefieldIndex`) to its OWNER's hand (056.2 /
 *    108.6). Other moves (to Trash, Banishment, another Battlefield, Base) do not fulfil it.
 *  - Acting player: "that player" = the player whose hand the Unit entered (the Unit's owner), not the
 *    Battlefield's Controller (383.3.a snapshot on the zone-transition event).
 *  - Optional cost (403.1.b.1 / 405.1): `cost: { energy: 1 }` is answered by `chooseTriggerCost`. Paying
 *    spends [1] Energy from the acting player's Rune Pool; declining removes the item without channelling.
 *  - Effect: channel 1 rune EXHAUSTED for the acting player (431.2 / 431.5). The rune enters exhausted
 *    (431.2.a: runes are channelled readied by default; "exhausted" overrides it).
 *
 * RAD-only: registered through `registerRadCardDefinitions()` (RAD opt-in), into the battlefield scope.
 * The default profile never calls it, so the default registry does not change.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { getCardDefinition, registerBattlefieldCard } from "./carddefs.js";
import { channelRunes } from "./resources.js";
import { ZONE_TRANSITION_TRIGGER_WHEN } from "./triggers.js";
import { isUnitInstance } from "./unit-type.js";

export const RIPPERS_BAY_ENTITY_ID = "Rippers Bay::Battlefield";

/** The printed payment: ":rb_energy_1:" = 1 Energy, no Power. */
const RIPPERS_BAY_COST = { energy: 1, powerAmount: 0, powerDomain: "Colorless" };

/** Battlefields are never played: they print no cost. 0 is the inert placeholder. */
const BATTLEFIELD_COST = { energy: 0, powerAmount: 0, powerDomain: "Colorless" };

export const RippersBay: CardDefinition = {
  entityId: RIPPERS_BAY_ENTITY_ID,
  name: "Rippers Bay",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "channel-rune", "energy-payment"],
  // Empty: a non-empty supportNotes is a PARTIAL marker and blocks strict readiness.
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-214-219 (\"Ripper's Bay\") — 'When a unit here is returned to a player's hand, that " +
    "player may pay [1] to channel 1 rune exhausted.' — 056.2 / 108.6 (the Unit enters its OWNER's hand), " +
    "383.3.a (the acting player is that player, not the Battlefield Controller), 403.1.b.1 / 405.1 (\"may pay\" " +
    "is an optional ability base cost), 431.2 / 431.5 (channel 1 rune exhausted)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: ZONE_TRANSITION_TRIGGER_WHEN,
      actsForReturnedUnitOwner: true,
      ruleBasis:
        "core-20261009: unl-214-219 — 'When a unit here is returned to a player's hand, that player may pay [1] " +
        "to channel 1 rune exhausted.' (056.2, 108.6, 383.3.a, 403.1.b.1 / 405.1, 431.2 / 431.5)",
      condition: (_state, _source, event) => {
        // 056.2: the subject is a Unit that left THIS Battlefield for its owner's hand. The collector already
        // applies this shape; the condition restates it so the printed clause is visible on the definition.
        if (event === undefined || event.kind !== "zoneTransition") return false;
        return isUnitInstance(event) && event.toZone === "hand" && event.fromZone === "battlefield";
      },
      cost: RIPPERS_BAY_COST,
      resolve: (ctx: ResolveContext) => {
        // Acting player = the player whose hand the Unit entered (the queue entry's controllerId).
        const playerId = ctx.item.controllerId;
        const channeled = channelRunes(ctx.state, playerId, 1, { arriveExhausted: true });
        ctx.log(
          `Rippers Bay: returned unit — player ${playerId} paid [1] and channelled ${channeled.length} rune(s) exhausted (431.2)`,
        );
      },
    },
  ],
};

/**
 * RAD opt-in registration (idempotent). Called from `registerRadCardDefinitions()` only, so the default
 * profile never sees this Battlefield (fail-closed: BLOCKED / unregistered there, as before).
 */
export function registerRippersBayRad(): void {
  if (getCardDefinition(RIPPERS_BAY_ENTITY_ID) === undefined) {
    registerBattlefieldCard(RippersBay);
  }
}
