/**
 * Bandle Scouts' Academy — rad-157-167 (RAD Battlefield, canonical `Bandle Scouts Academy::Battlefield`).
 *
 *   "When you hide a card here, play a Gold gear token exhausted. (It has "[Reaction][>] Kill this,
 *    :rb_exhaust:: [Add] :rb_rune_rainbow:.")"
 *
 * IMPLEMENTED. A Battlefield-sourced triggered ability on the `cardHidden` event:
 *  - Producer: `actions.ts::applyHideCard` → `triggers.ts::pushCardHiddenEvent`, after the hide completes
 *    (811.1.b). Hiding is a Discretionary Action, not a Play (811.1.c.1), so no Chain item is opened for the
 *    hide itself (811.1.c.2); the Gold token is the ability's Effect.
 *  - Collector: `triggers.ts::collectBattlefieldCardHiddenTriggers` — the hiding player must control this
 *    Battlefield (811.1.b), so an opponent's hide never matches. The acting player is the hider (383.3.a).
 *  - Effect: play one Gold gear token exhausted at the controller's Base (187.5 exhausted entry; 440.2 / the
 *    Gear's Base placement). Mandatory: no "may pay" cost (no 403.1.b.1 base cost).
 *  - The token's own ability ([Reaction] Kill this, [Exhaust]: [Add] 1 rainbow rune) is the existing Gold
 *    token definition (cards-token.ts), not re-implemented here.
 *
 * RAD-only: registered through `registerRadCardDefinitions()` into the battlefield scope. The default profile
 * never calls it.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { getCardDefinition, registerBattlefieldCard } from "./carddefs.js";
import { CARD_HIDDEN_TRIGGER_WHEN } from "./triggers.js";
import { playGearToken } from "./actions.js";

export const BANDLE_SCOUTS_ACADEMY_ENTITY_ID = "Bandle Scouts Academy::Battlefield";

/** Battlefields are never played: they print no cost. 0 is the inert placeholder. */
const BATTLEFIELD_COST = { energy: 0, powerAmount: 0, powerDomain: "Colorless" };

export const BandleScoutsAcademy: CardDefinition = {
  entityId: BANDLE_SCOUTS_ACADEMY_ENTITY_ID,
  name: "Bandle Scouts' Academy",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "token-create"],
  // Empty: a non-empty supportNotes is a PARTIAL marker and blocks strict readiness.
  supportNotes: [],
  ruleBasis:
    "core-20261009: rad-157-167 (\"Bandle Scouts' Academy\") — 'When you hide a card here, play a Gold gear token " +
    "exhausted.' — 811.1.b (the hide happens at a battlefield you control), 811.1.c.1 / 811.1.c.2 (Hide is not " +
    "Play and opens no Chain item), 383.3.a (acting player = the hider), 187.5 (Gold gear token, exhausted entry), " +
    "440.2 (created directly to the controller's Base)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: CARD_HIDDEN_TRIGGER_WHEN,
      ruleBasis:
        "core-20261009: rad-157-167 — 'When you hide a card here, play a Gold gear token exhausted.' " +
        "(811.1.b, 811.1.c.2, 383.3.a, 187.5, 440.2)",
      resolve: (ctx: ResolveContext) => {
        // The acting player is the hider = the queue entry's controllerId (383.3.a).
        const token = playGearToken(ctx.state, {
          tokenEntityId: "Gold::Gear",
          controllerId: ctx.item.controllerId,
          location: "base",
        });
        ctx.log(
          `Bandle Scouts' Academy: hid a card here — player ${ctx.item.controllerId} played Gold gear token ` +
            `${token.instanceId} exhausted (187.5)`,
        );
      },
    },
  ],
};

/**
 * RAD opt-in registration (idempotent). Called from `registerRadCardDefinitions()` only.
 */
export function registerBandleScoutsAcademyRad(): void {
  if (getCardDefinition(BANDLE_SCOUTS_ACADEMY_ENTITY_ID) === undefined) {
    registerBattlefieldCard(BandleScoutsAcademy);
  }
}
