/**
 * RUMBLE-1 — Rumble - Scrapper (sfd-089-221, entity `Rumble Scrapper::Unit`). Printed text verbatim from
 *
 *   "Your Mechs have +1 :rb_might: (including me).When I hold, play a 3 :rb_might: Mech unit token to your base."
 *
 * Unit, 5 Energy + 1 Mind Power, 4 Might, tags ["Mech","Yordle","Rumble","Bandle City"].
 *
 * Clause 1 — "Your Mechs have +1 [M] (including me)." (143.2.c / 812.1 / 812.2 / 187.4):
 *  - Static `PermanentMightAura { scope: { kind: "friendlyUnitsWithTag", tag: "Mech", range: "anywhere" }, amount: 1 }`.
 *    The affected set is friendly Units whose `CardInstance.tags` include "Mech", anywhere on the Board
 *    (Base and every Battlefield). "(including me)" is automatic: Rumble carries the Mech tag itself.
 *    Derived live on every `effectiveMight()` read; nothing is written into GameState.
 *
 * Clause 2 — "When I hold, play a 3 [M] Mech unit token to your base." (471.2 / 473.2.b / 383.4.d):
 *  - `held` TriggeredAbility (same frame as Trevor Snoozebottom). The token is created directly into the
 *    controller's Base (440.1 / 440.2) with the canonical `Mech::Unit` body (3 [M], tag "Mech", 187.4).
 *    No "ready" wording, so the token keeps the default exhausted entry (143.4).
 *
 * Registration is performed on import by `registerRumbleScrapper()` (idempotent), mirroring
 * cards-legend-batch25.ts. Tests: packages/core/tests/rumble-scrapper.test.ts.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { playCreatedUnitToken } from "./actions.js";
import { registerPermanentMightAura } from "./permanent-modifier.js";

export const RUMBLE_SCRAPPER_ENTITY_ID = "Rumble Scrapper::Unit";
/** Printed trait the aura keys on (tags ["Mech","Yordle","Rumble","Bandle City"]). */
export const RUMBLE_SCRAPPER_MECH_TAG = "Mech";
/** "Your Mechs have +1 [M]." */
export const RUMBLE_SCRAPPER_MIGHT_BONUS = 1;
/** Canonical 3 [M] Mech token body (tokens.ts TOKEN_SPECS["Mech::Unit"], 187.4). */
export const RUMBLE_SCRAPPER_MECH_TOKEN = "Mech::Unit";

export const RumbleScrapper: CardDefinition = {
  entityId: RUMBLE_SCRAPPER_ENTITY_ID,
  name: "Rumble - Scrapper",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Mind" },
  targets: [],
  requires: ["permanent-modifier", "continuous-effect", "triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: sfd-089-221; 'Your Mechs have +1 [M] (including me).' and 'When I hold, play a 3 [M] " +
    "Mech unit token to your base.' — 143.2.c (Might modifier), 812.1/812.2 (static ability continuously " +
    "active, derived from the Board), 187.4 (3 [M] Mech token with the Mech tag), 471.2/473.2.b/383.4.d " +
    "(When I hold), 440.1/440.2 (token created directly into the Base), 182/183/440.4.a (owner/controller), " +
    "143.4 (token enters exhausted: no 'ready' wording).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      resolve: (ctx) => {
        const token = playCreatedUnitToken(ctx.state, {
          tokenEntityId: RUMBLE_SCRAPPER_MECH_TOKEN,
          controllerId: ctx.item.controllerId,
          location: "base",
        });
        ctx.log(
          `Rumble Scrapper: created ${token.entityId} ${token.instanceId} at base ` +
            `(controller ${token.controllerId})`,
        );
      },
      ruleBasis:
        "sfd-089-221 — 'When I hold, play a 3 [M] Mech unit token to your base.' (471.2/473.2.b, 383.4.d, " +
        "440.1/440.2, 187.4, 143.4)",
    },
  ],
};

// ─── Registration ────────────────────────────────────────────

let registered = false;

/** Register Rumble - Scrapper and its tag-scoped Mech aura (default registry). Idempotent. */
export function registerRumbleScrapper(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(RumbleScrapper.entityId)) registerCard(RumbleScrapper);
  registerPermanentMightAura(RUMBLE_SCRAPPER_ENTITY_ID, [
    {
      amount: RUMBLE_SCRAPPER_MIGHT_BONUS,
      scope: { kind: "friendlyUnitsWithTag", tag: RUMBLE_SCRAPPER_MECH_TAG, range: "anywhere" },
    },
  ]);
}

registerRumbleScrapper();
