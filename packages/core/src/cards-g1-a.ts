/**
 * G1 batch A — Empower / Gear-target cluster (9 candidates, 2 registered).
 *
 * Registered GLOBALLY through `registerG1A()` (idempotent; called from the
 * G1 wiring in cards-g1.ts, never from cards-real.ts by this batch).
 *
 * REGISTERED (2):
 *   Baccai Witherclaw   Unit 4E 4 Might  [Empower] 1 Energy + 2 rainbow;
 *                       [Empowered][>] I have +2 Might;
 *                       [Empowered][>>][Deathknell] Channel 2 runes exhausted.
 *   Noxian Emissary     Unit 2E 2 Might  [Empower] 1 Energy + 1 Order;
 *                       [Empowered][>>][Deathknell] Play two 1 Might Recruit tokens to your base.
 *
 *   New primitive (shared, minimal): `DeathRecord.wasEmpowered` snapshot
 *   (types.ts DeathRecord, effects.ts killBoardCard, triggers.ts died event)
 *   — the Empowered status read from the pre-death snapshot, the same way
 *   `wasStunned` is carried (443.1 / 828.1; "[Empowered][>>][Deathknell]").
 *
 * BLOCKED (7) — each reason names the missing component:
 *   Punching Poro            [Empower] cost "Discard 1": ActivatedAbilitySpec has
 *                            no hand-discard cost component (activated.ts:184-260
 *                            field list; actions.ts activation enumeration
 *                            ~7960-9020 pays only resource/exhaust/kill/recycle).
 *   Escaped Grayback         [Empower] cost "Kill a friendly unit": only
 *                            `costKillSource` (kill THIS, activated.ts:252) exists.
 *   Apprentice Mage          "When I become [Empowered], [Predict 2]": no
 *                            becomes-Empowered trigger event (triggers.ts
 *                            TriggerEvent union; empower.ts:106 sets the status
 *                            with no event). Predict also needs a pending choice
 *                            created at play time (actions.ts:6871), not from a
 *                            trigger, so the Predict half is unsupported too.
 *   Defender of Tomorrow     [Empowered] "Ready 2 gear" / "Ready a gear":
 *   Jayce Defender of        activated target groups are kind "unit" only
 *   Tomorrow                 (activated.ts:83; actions.ts:8351). No gear target.
 *   Hextech Formula          "[Exhaust]: Empower another gear": needs a gear
 *                            target group (same gap as above, activated.ts:83).
 *   Risen Altar is implemented in cards-bf-risen-threshold.ts via activatedDiscountHere.
 */
import type { CardDefinition, ResolveContext, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { ActivatedAbilitySpec } from "./activated.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { empowerCostAbility } from "./cards-empower-cost.js";
import { findBoardCard } from "./gear.js";
import { modifyMight } from "./effects.js";
import { channelRunes } from "./resources.js";
import { playCreatedUnitToken } from "./actions.js";
import type { CardInstance, GameState } from "./types.js";

// ─── Shared helpers ─────────────────────────────────────────

/** Printed-value cards are registered once; re-running a pass is a no-op. */
function registerOnce(def: CardDefinition): void {
  if (!hasCardDefinition(def.entityId)) registerCard(def);
}

/**
 * 443.1 / 828.1: an Empowering that really happens (false -> true) applies the
 * one-time Empowered Might clause; a re-Empower is impossible (442.1.b), but
 * the guard keeps the modifier single regardless.
 */
function withEmpoweredMight(
  base: ActivatedAbilitySpec,
  entityId: string,
  mightBonus: number,
): ActivatedAbilitySpec {
  const baseResolve = base.resolve;
  if (baseResolve === undefined) throw new Error(`withEmpoweredMight: ${entityId} Empower spec has no resolver`);
  return {
    ...base,
    resolve: (ctx) => {
      const wasEmpowered = findBoardCard(ctx.state, ctx.instanceId)?.empowered === true;
      baseResolve(ctx);
      if (wasEmpowered) return;
      if (findBoardCard(ctx.state, ctx.instanceId)?.empowered !== true) return;
      modifyMight(ctx.state, ctx.instanceId, mightBonus, "whileOnBoard", entityId, ctx.instanceId);
    },
  };
}

/**
 * "[Empowered][>>][Deathknell] — ... (When I die while Empowered, get the effect.)"
 * 383.1 / 383.2.c: the Condition is the death itself; the Empowered gate is read
 * from the death snapshot (`died.wasEmpowered`), because the source is already
 * in Trash with its status reset when the Condition is evaluated.
 */
function empoweredDeathknell(
  effect: (ctx: ResolveContext) => void,
  ruleBasis: string,
): TriggeredAbilityDefinition {
  return {
    when: "died",
    keyword: "deathknell",
    condition: (_state: GameState, _source: CardInstance, event) =>
      event?.kind === "died" && event.wasEmpowered === true,
    ruleBasis,
    resolve: effect,
  };
}

// ─── 1. Baccai Witherclaw (ogn/ven, Body Unit 4 Energy / 4 Might) ─────

export const BACCAI_WITHERCLAW_ENTITY_ID = "Baccai Witherclaw::Unit";

/** "[Empowered][>] I have +2 [M]." */
export const BACCAI_WITHERCLAW_MIGHT_BONUS = 2;

/** "[Empowered][>>][Deathknell] Channel 2 runes exhausted." */
export const BACCAI_WITHERCLAW_CHANNEL_COUNT = 2;

export const BaccaiWitherclaw: CardDefinition = {
  entityId: BACCAI_WITHERCLAW_ENTITY_ID,
  name: "Baccai Witherclaw",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["empower", "empowered", "deathknell", "triggered-ability", "channel-rune"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Baccai Witherclaw; '[Empower] :rb_energy_1::rb_rune_rainbow::rb_rune_rainbow: " +
    "[Empowered][>] I have +2 Might. [Empowered][>>][Deathknell] Channel 2 runes exhausted. " +
    "(When I die while Empowered, get the effect.)' — 827.1.c.1 (Empower), 827.1.b.1 (not a target), " +
    "443.1 / 442.1.b (binary status, no re-Empower), 828.1.b (clause held with the status), " +
    "143.2.c (+2 Might on the Board), 383.1 / 383.2.c / 383.3.a (died condition, controller at death), " +
    "431.1 / 431.2.a (channel 2 runes, they enter exhausted).",
  resolve: () => {},
};

// ─── 2. Noxian Emissary (Order Unit 2 Energy / 2 Might) ─────

export const NOXIAN_EMISSARY_ENTITY_ID = "Noxian Emissary::Unit";

/** "[Empowered][>>][Deathknell] Play two 1 Might Recruit unit tokens to your base." */
export const NOXIAN_EMISSARY_TOKEN_COUNT = 2;

/** The 1 Might Recruit variety (ogn-271-298; 187.1). Same token used by cards-r77-units.ts. */
export const NOXIAN_EMISSARY_RECRUIT_TOKEN_ENTITY_ID = "Recruit 271 Buff::Unit";

export const NoxianEmissary: CardDefinition = {
  entityId: NOXIAN_EMISSARY_ENTITY_ID,
  name: "Noxian Emissary",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["empower", "empowered", "deathknell", "triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Noxian Emissary; '[Empower] :rb_energy_1::rb_rune_order: [Empowered][>>][Deathknell] " +
    "Play two 1 Might Recruit unit tokens to your base. (When I die while Empowered, get the effect.)' — " +
    "827.1.c.1 (Empower), 827.1.b.1 (not a target), 443.1 / 442.1.b (binary status), " +
    "383.1 / 383.2.c / 383.3.a (died condition, controller at death), 440.1 / 440.2 (token created " +
    "directly in your Base), 187.1 (1 Might Recruit).",
  resolve: () => {},
};

// ─── Registration ────────────────────────────────────────────

/** Empower [Cost] for Baccai Witherclaw: "[Empower] 1 Energy + 2 rainbow" (827.1.c.2). */
function baccaiEmpowerAbility(): ActivatedAbilitySpec {
  return withEmpoweredMight(
    empowerCostAbility({ energy: 1, power: { amount: 2, domain: "Universal" } }),
    BACCAI_WITHERCLAW_ENTITY_ID,
    BACCAI_WITHERCLAW_MIGHT_BONUS,
  );
}

/** Empower [Cost] for Noxian Emissary: "[Empower] 1 Energy + 1 Order" (827.1.c.2). */
function noxianEmpowerAbility(): ActivatedAbilitySpec {
  return empowerCostAbility({ energy: 1, power: { amount: 1, domain: "Order" } });
}

export function registerG1A(): void {
  registerOnce({
    ...BaccaiWitherclaw,
    triggeredAbilities: [
      empoweredDeathknell(
        (ctx) => {
          const channeled = channelRunes(ctx.state, ctx.item.controllerId, BACCAI_WITHERCLAW_CHANNEL_COUNT, {
            arriveExhausted: true,
          });
          ctx.log(
            `Baccai Witherclaw: Empowered Deathknell — controller ${ctx.item.controllerId} channeled ` +
              `${channeled.length} rune(s) exhausted (431.2.a)`,
          );
        },
        "core-20261009: [Empowered][>>][Deathknell] Channel 2 runes exhausted — 383.1 / 383.2.c / " +
          "383.3.a / 431.2.a.",
      ),
    ],
  });
  if (activatedAbilitiesOf(BACCAI_WITHERCLAW_ENTITY_ID).length === 0) {
    registerActivatedAbilities(BACCAI_WITHERCLAW_ENTITY_ID, [baccaiEmpowerAbility()]);
  }

  registerOnce({
    ...NoxianEmissary,
    triggeredAbilities: [
      empoweredDeathknell(
        (ctx) => {
          for (let i = 0; i < NOXIAN_EMISSARY_TOKEN_COUNT; i++) {
            playCreatedUnitToken(ctx.state, {
              tokenEntityId: NOXIAN_EMISSARY_RECRUIT_TOKEN_ENTITY_ID,
              controllerId: ctx.item.controllerId,
              location: "base",
            });
          }
          ctx.log(
            `Noxian Emissary: Empowered Deathknell — controller ${ctx.item.controllerId} plays ` +
              `${NOXIAN_EMISSARY_TOKEN_COUNT} Recruit tokens to base (440.1)`,
          );
        },
        "core-20261009: [Empowered][>>][Deathknell] Play two 1 Might Recruit unit tokens to your base — " +
          "383.1 / 383.2.c / 383.3.a / 440.1.",
      ),
    ],
  });
  if (activatedAbilitiesOf(NOXIAN_EMISSARY_ENTITY_ID).length === 0) {
    registerActivatedAbilities(NOXIAN_EMISSARY_ENTITY_ID, [noxianEmpowerAbility()]);
  }
}
