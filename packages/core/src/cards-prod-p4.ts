/**
 * PROD P4 — Empower cluster production batch (12 candidates, 1 registered).
 *
 * Registered GLOBALLY (default registry) through `registerProdP4All()`, called
 * once from `cards-real.ts`. Every definition is built ONLY from existing
 * helpers — no new field, no new mechanism.
 *
 * Cards in this module (rule basis: Core Rules 2026-10-09, `core-20261009:`):
 *   Hextech Disc          Gear 4 Energy + 1 Body   [Empower] [Exhaust]
 *                         Disempower this, [1], [Exhaust]: Play a 3 Might Mech
 *                         unit token to your base.
 *
 * BLOCKED (not registered; each reason names the missing component):
 *   Apprentice Mage       "When I become [Empowered], [Predict 2]." — no
 *                         becomes-Empowered trigger event exists (triggers.ts);
 *                         an inline Predict in the Empower resolver would skip
 *                         the trigger/Chain window (443.2 timing) — not faked.
 *   Baccai Witherclaw     [Empowered][>>][Deathknell] channel 2 runes — the
 *                         Empowered-gated Deathknell is out of scope
 *                         (cards-deathknell.ts header).
 *   Defender of Tomorrow  [Empowered] "Ready 2 gear" and "Ready a gear" — the
 *   Jayce Defender of     activated-ability target vocabulary is
 *   Tomorrow              `ActivatedTargetGroup.kind: "unit"` only (activated.ts);
 *                         no gear target group exists.
 *   Escaped Grayback      Empower cost "Kill a friendly unit" — ActivatedAbility
 *                         has `costKillSource` (kill THIS) only; no friendly-kill
 *                         cost component.
 *   Noxian Emissary       [Empowered][>][>>][Deathknell] play two 1 Might Recruit
 *                         tokens — Empowered-gated Deathknell out of scope.
 *   Risen Altar is implemented in cards-bf-risen-threshold.ts via activatedDiscountHere.
 *   Frostcoat Mother      Empower [12] "costs 1 less for each rune you control" —
 *   Grumpy Rockbear       no dynamic Empower-cost reduction primitive.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { ActivatedAbilityContext, ActivatedAbilitySpec } from "./activated.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { empowerCostAbility } from "./cards-empower-cost.js";
import { playCreatedUnitToken } from "./actions.js";

// ─── Shared helpers ─────────────────────────────────────────

/** Printed-value cards are registered once; re-running a pass is a no-op. */
function registerOnce(def: CardDefinition): void {
  if (!hasCardDefinition(def.entityId)) registerCard(def);
}

// ─── 1. Hextech Disc (Gear) ──────────────────────────────────

export const HEXTECH_DISC_ENTITY_ID = "Hextech Disc::Gear";

/** "Play a 3 [M] Mech unit token to your base." — the token variety. */
export const HEXTECH_DISC_TOKEN_ENTITY_ID = "Mech::Unit";

export const HextechDisc: CardDefinition = {
  entityId: HEXTECH_DISC_ENTITY_ID,
  name: "Hextech Disc",
  cardType: "Gear",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  requires: ["empower", "empowered", "gear", "token-create"],
  supportNotes: [],
  ruleBasis:
    "Hextech Disc (Gear, Body); '[Empower] — [Exhaust] (Pay the cost: Empower this. Use only if not Empowered.) " +
    "Disempower this, [1], [Exhaust]: Play a 3 [M] Mech unit token to your base.' — 827.1.c.1 (Empower, " +
    "exhaust cost component 143.3), 443.1.a / 442.1.a.1 (Disempower this as a cost; no effect if not Empowered), " +
    "440.1 / 440.2 (token created directly in your Base), 187.4 (3 Might Mech body), 184.1 (Unit token enters " +
    "exhausted unless stated ready).",
  resolve: () => {},
};

/** Disempower this, [1], [Exhaust]: Play a 3 [M] Mech unit token to your base. */
function hextechDiscDisempowerAbility(): ActivatedAbilitySpec {
  return {
    costDisempowerSource: true,
    costEnergy: 1,
    costExhaust: true,
    effectText: "Disempower this, [1], [Exhaust]: Play a 3 Might Mech unit token to your base.",
    resolve: (ctx: ActivatedAbilityContext) => {
      const token = playCreatedUnitToken(ctx.state, {
        tokenEntityId: HEXTECH_DISC_TOKEN_ENTITY_ID,
        controllerId: ctx.playerId,
        location: "base",
      });
      ctx.log(`Hextech Disc: created ${token.instanceId} (${HEXTECH_DISC_TOKEN_ENTITY_ID}, 440.1)`);
    },
  };
}

/** [Empower] — [Exhaust] (827.1.c.1): the exhaust cost is a non-resource component. */
function hextechDiscEmpowerAbility(): ActivatedAbilitySpec {
  return {
    ...empowerCostAbility({}),
    costExhaust: true,
    effectText: "Empower this (pay [Exhaust]). Play only if not Empowered.",
  };
}

// ─── Registration ────────────────────────────────────────────

export function registerProdP4All(): void {
  registerOnce(HextechDisc);

  // Re-running must not re-register abilities.
  if (activatedAbilitiesOf(HEXTECH_DISC_ENTITY_ID).length === 0) {
    registerActivatedAbilities(HEXTECH_DISC_ENTITY_ID, [
      hextechDiscEmpowerAbility(),
      hextechDiscDisempowerAbility(),
    ]);
  }
}
