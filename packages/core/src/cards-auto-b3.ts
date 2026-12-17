/**
 * Auto B3 — READY 11-card registration batch (pins untouched).
 *
 * and against the `similarRegistered` implementation it was pointed at.
 *
 * REGISTERED (6):
 *   - Gemhand Hunter (unl-094-219)       Unit, Hunt + Level 6 +1 Might + [Ambush].
 *       Shape: Gustwalker (cards-r85-batch19.ts) — `huntScoreAbility` pair + `levelMight`.
 *   (Sprite (274) // Buff is a token variety in `TOKEN_SPECS` / `TOKEN_TAGS` (tokens.ts),
 *   not a card: it is deliberately NOT registered here.)
 *   - Lillia - Fae Fawn (unl-082-219)    Unit, [Accelerate] + "When I move from a location,
 *       play a 3 Might Sprite token with [Temporary] there."
 *       Shape: Accelerate via `registerAccelerateCost`; moved trigger + `createUnitToken`.
 *   - Shadow Order Disciple (ven-095-166) Unit, "When I move, you may [Burn 1] to give me
 *       +1 Might this turn."  Shape: Blade Twirler (cards-r85-batch25.ts) moved trigger +
 *       `burnCards`; optional (383.3.a).
 *   - Lucian - Merciless (sfd-113-221)   Unit, [Weaponmaster] + "The first time I conquer
 *       each turn, ready me."  Shape: Combat Chef (weaponmaster) + conquered/onceEachTurn.
 *   - Ultrasoft Poro (opp-160-219 / unl-160-219 family) Unit, ":rb_exhaust:: Play two
 *       1 Might Bird tokens with [Deflect]. Use only while I'm at a battlefield."
 *       Shape: exhaust-activated token creation; `extraUseCondition` gate.
 *   - Zed - Master of Shadows (ven-143-166) Legend, "When you banish a card you own, empower
 *       me." + "[Action] Disempower me, [Exhaust]: Discard 1, then draw 1."
 *       Shape: `zoneTransition` (toZone "banishment", owner == controller) from the Legend
 *       Zone (`sourceZone: "legendZone"`); activated `costDisempowerSource` + `costExhaust`.
 *
 * BLOCKED — NOT registered (each names the missing engine piece; no definition is invented):
 *   - Forge of the Future (ogn-212-298) — BLOCKED_MECHANISM. The printed "Recycle up to 4
 *       cards from trashes" is an ACTIVATED EFFECT over trash cards, but
 *       `activated.ts` `ActivatedTargetGroup` admits only `kind: "unit"` (Board Units,
 *       activated.ts:83); there is no trash-card target pool for activated effects. The only
 *       recycle surface is the cost `costRecycleFromTrash` (own trash, paid before the chain).
 *   - Taric - Protector (ogn-074-298) — BLOCKED_MECHANISM. "Other friendly units here have
 *       [Shield]" needs a shield aura that excludes its own source. `ShieldAuraSpec`
 *       (carddefs.ts:899-903) has no `excludeSource` (only `AssaultAuraSpec` does, R85
 *       batch21, carddefs.ts:714), and `shield.ts::shieldAuraTotal` (shield.ts:173-186) counts
 *       every aura source including Taric itself. Same finding as cards-prod-p5.ts:27.
 *   - Loyal Pup (sfd-126-221) — BLOCKED_MECHANISM. "When you defend at a battlefield, you may
 *       move me there." Unit-sourced `defend` fires only while the Unit sits at the defended
 *       Battlefield (triggers.ts:2039-2050). Loyal Pup at its base can never fire the trigger,
 *       so the printed ability is unreachable from the card's normal location.
 *   - Malzahar - Fanatic (ogn-113-298) — BLOCKED_MECHANISM. "Kill a friendly unit or gear,
 *       [Exhaust]: [Action] Add RR" needs an ACTIVATED base cost that kills a friendly
 *       Unit-or-Gear. `activated.ts` has only `costKillSource` (kill THIS, activated.ts:252);
 *       `kill-unit-or-gear` (carddefs.ts:137) is a PLAY additional cost only.
 *
 *
 * Registered by `registerCardsAutoB3()` (idempotent), wired from cards-real.ts.
 */
import { appliedByItem } from "./seam-events-s1.js";
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import type { ActivatedAbilityContext } from "./activated.js";
import { registerAccelerateCost, ACCELERATE_COSTS } from "./accelerate.js";
import { huntScoreAbility } from "./cards-hunt.js";
import { burnCards } from "./burn.js";
import { beginDiscard, DiscardPauseSignal } from "./discard.js";
import { drawCards, modifyMight, readyUnit } from "./effects.js";
import { resolveBoardSourceUnit } from "./board-target.js";
import { empowerSource } from "./empower.js";
import { playCreatedUnitToken } from "./actions.js";
import { ZONE_TRANSITION_TRIGGER_WHEN } from "./triggers.js";

// ─── Gemhand Hunter (unl-094-219) ─────────────────────────────

export const GEMHAND_HUNTER_ENTITY_ID = "Gemhand Hunter::Unit";
export const GEMHAND_HUNTER_HUNT = 1;
export const GEMHAND_HUNTER_LEVEL = 6;

/**
 * Unit, 2 Energy + 0 Power (Body domain), Might 2.
 *   "[Hunt] [Level 6][>] I have +1 [M]. [Ambush]"
 * [Hunt] (no number) = gain 1 XP on conquer or hold (823.1); the Level clause is the
 * shared static `levelMight` (824.1.b.1, inclusive 6+ XP gate). [Ambush] is read from the
 * card-data keyword list (822.1.b), as in Soulspinner (cards-completion-r1.ts).
 */
export const GemhandHunter: CardDefinition = {
  entityId: GEMHAND_HUNTER_ENTITY_ID,
  name: "Gemhand Hunter",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  levelMight: [{ atLeast: GEMHAND_HUNTER_LEVEL, amount: 1 }],
  requires: ["ambush", "xp", "triggered-ability", "hunt", "level"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-094-219; '[Hunt] [Level 6][>] I have +1 [M]. [Ambush]' — 823.1 (Hunt), " +
    "824.1.b.1/824.1.c/824.1.d (inclusive 6+ XP gate), 143.2.c (Might modifier), 822.1.b (Ambush).",
  resolve: () => {},
  triggeredAbilities: [
    huntScoreAbility("conquered", GEMHAND_HUNTER_HUNT, "Gemhand Hunter"),
    huntScoreAbility("held", GEMHAND_HUNTER_HUNT, "Gemhand Hunter"),
  ],
};

// ─── Sprite (274) // Buff — token variety id (NOT a card definition) ───────

/**
 * Entity id of the Sprite token variety (187.2). Token varieties live in `TOKEN_SPECS` /
 * `TOKEN_TAGS` (tokens.ts) and must NOT be registered as CardDefinitions (no registry
 * pollution); this constant is only the `tokenEntityId` passed to `createUnitToken`.
 */
export const SPRITE_274_BUFF_ENTITY_ID = "Sprite 274 Buff::Unit";

// ─── Lillia - Fae Fawn (unl-082-219) ─────────────────────────

export const LILLIA_FAE_FAWN_ENTITY_ID = "Lillia Fae Fawn::Unit";
/** Printed [Accelerate] cost: "(You may pay :rb_energy_1::rb_rune_mind: …)". */
const LILLIA_ACCELERATE = { energy: 1, powerDomain: "Mind" } as const;

/**
 * Unit, 3 Energy + Mind Power, Might 3 (Champion).
 *   "[Accelerate] When I move from a location, play a 3 [M] Sprite unit token with
 *    [Temporary] there."
 *
 * "When I move from a location" = any Standard Move of this Unit (383.1), because a
 * Unit can only move from its Base or a Battlefield (both are Locations). "there" is
 * the Move's captured ORIGIN, even if Lillia leaves the Board (359.3.f.3).
 * Token entering exhausted (184.1 default — the
 * printed text does not say "ready").
 */
export const LillaFaeFawn: CardDefinition = {
  entityId: LILLIA_FAE_FAWN_ENTITY_ID,
  name: "Lillia - Fae Fawn",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["accelerate", "triggered-ability", "token-create", "temporary-keyword"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-082-219; '[Accelerate] When I move from a location, play a 3 [M] Sprite " +
    "unit token with [Temporary] there.' — 383.1 (moved), 440.1/440.2 (created to that Location), " +
    "187.2 (3 Might Sprite token, Temporary), 816.1.b, 184.1 (token enters exhausted), " +
    "359.3.f.3 (there = captured Move origin), accelerate.ts (Accelerate additional cost).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "moved",
      captureMoveOrigin: true,
      ruleBasis:
        "unl-082-219 — 'When I move from a location, play a 3 [M] Sprite unit token with " +
        "[Temporary] there.' (383.1, 440.2, 187.2, 816.1.b)",
      resolve: (ctx: ResolveContext) => {
        const location = ctx.item.triggerEventMoveOrigin;
        if (location === undefined) {
          throw new Error("Lillia - Fae Fawn: triggering Move origin was not captured (359.3.f.3)");
        }
        playCreatedUnitToken(ctx.state, {
          tokenEntityId: SPRITE_274_BUFF_ENTITY_ID,
          controllerId: ctx.item.controllerId,
          location,
        });
        ctx.log(`Lillia - Fae Fawn: played a 3 Might Sprite [Temporary] token at ${String(location)} (440.2)`);
      },
    },
  ],
};

// ─── Shadow Order Disciple (ven-095-166) ─────────────────────

export const SHADOW_ORDER_DISCIPLE_ENTITY_ID = "Shadow Order Disciple::Unit";

/**
 * Unit, 2 Energy + 0 Power (Chaos domain), Might 2 (Ionia).
 *   "When I move, you may [Burn 1] to give me +1 [M] this turn."
 *
 * Optional (383.3.a / 403.2): the controller decides at finalization. The Burn is the cost
 * of the +1: it is paid at resolution, and the +1 is granted only if a card was actually
 * burned (an empty Main Deck makes [Burn 1] unpayable, so no bonus).
 */
export const ShadowOrderDisciple: CardDefinition = {
  entityId: SHADOW_ORDER_DISCIPLE_ENTITY_ID,
  name: "Shadow Order Disciple",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "burn"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ven-095-166; 'When I move, you may [Burn 1] to give me +1 [M] this turn.' — " +
    "383.1 (moved), 383.3.a / 403.2 (optional), 432.1 ([Burn] = mill 1), 143.2.c (+1 Might this turn).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "moved",
      optional: true,
      snapshotSourceObject: true,
      ruleBasis:
        "ven-095-166 — 'When I move, you may [Burn 1] to give me +1 [M] this turn.' " +
        "(383.1, 383.3.a, 403.2, 432.1, 143.2.c)",
      resolve: (ctx: ResolveContext) => {
        const controllerId = ctx.item.controllerId;
        const burned = burnCards(ctx.state, controllerId, 1, ctx.rng);
        if (burned < 1) {
          ctx.log("Shadow Order Disciple: [Burn 1] could not be paid — no +1 Might (432.1)");
          return;
        }
        const self = resolveBoardSourceUnit(ctx.state, ctx.item.instanceId, ctx.item.triggerSourceObjectKey);
        if (self === undefined) {
          ctx.log("Shadow Order Disciple: no longer on the Board — +1 Might not applied (359.3.e.5)");
          return;
        }
        modifyMight(ctx.state, self.instanceId, 1, "untilEndOfTurn", SHADOW_ORDER_DISCIPLE_ENTITY_ID, ctx.item.instanceId);
        ctx.log(`Shadow Order Disciple: burned ${burned} card(s); +1 Might this turn (143.2.c)`);
      },
    },
  ],
};

// ─── Lucian - Merciless (sfd-113-221) ────────────────────────

export const LUCIAN_MERCILESS_ENTITY_ID = "Lucian Merciless::Unit";

/**
 * Champion Unit, 3 Energy + Body Power, Might 3.
 *   "[Weaponmaster] The first time I conquer each turn, ready me."
 * Weaponmaster is the shared flag (818.1.c.2; Combat Chef). The ready is the
 * once-each-turn conquered trigger (383.3.e.1) resolving through `readyUnit` (416.1).
 */
export const LucianMerciless: CardDefinition = {
  entityId: LUCIAN_MERCILESS_ENTITY_ID,
  name: "Lucian - Merciless",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  weaponmaster: true,
  requires: ["gear-attach", "equip-attach", "weaponmaster", "triggered-ability", "ready"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: sfd-113-221; '[Weaponmaster] … The first time I conquer each turn, ready me.' — " +
    "818.1.c.2 (Equip, [Weaponmaster] option), 383.4.c (conquer), 383.3.e.1 (once each turn), 416.1 (ready).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      onceEachTurn: true,
      snapshotSourceObject: true,
      ruleBasis:
        "sfd-113-221 — 'The first time I conquer each turn, ready me.' (383.4.c, 383.3.e.1, 416.1)",
      resolve: (ctx: ResolveContext) => {
        const self = resolveBoardSourceUnit(ctx.state, ctx.item.instanceId, ctx.item.triggerSourceObjectKey);
        if (self === undefined) {
          ctx.log("Lucian - Merciless: no longer on the Board — nothing to ready (359.3.e.5)");
          return;
        }
        readyUnit(ctx.state, self.instanceId);
        ctx.log(`Lucian - Merciless: readied ${self.instanceId} on first conquer this turn (416.1)`);
      },
    },
  ],
};

// ─── Ultrasoft Poro (unl-160-219 / opp-160-219) ──────────────

export const ULTRASOFT_PORO_ENTITY_ID = "Ultrasoft Poro::Unit";

/**
 * Unit, 5 Energy + 0 Power (Order domain), Might 5 (Freljord Poro).
 *   ":rb_exhaust:: Play two 1 [M] Bird unit tokens with [Deflect]. Use this ability only
 *    while I'm at a battlefield."
 * The two Birds are created to the controller's base: the printed text names no Location,
 * so the default Play destination applies (440.2 / 187.7 body). They enter exhausted (184.1).
 * The use gate reads the Unit's current zone at activation (the ability's own precondition).
 */
export const UltrasoftPoro: CardDefinition = {
  entityId: ULTRASOFT_PORO_ENTITY_ID,
  name: "Ultrasoft Poro",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["activated-ability", "exhaust", "token-create", "deflect"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-160-219 / opp-160-219; ':rb_exhaust:: Play two 1 [M] Bird unit tokens with " +
    "[Deflect]. Use only while I'm at a battlefield.' — 377.1/377.3 (activated), 416.2 / 143.3 " +
    "(Exhaust cost), 440.1/440.2 (created), 187.7 (1 Might Bird with Deflect), 809 (Deflect), " +
    "184.1 (token enters exhausted).",
  resolve: () => {},
};

let poroAbilitiesRegistered = false;
function registerUltrasoftPoroAbilities(): void {
  if (poroAbilitiesRegistered) return;
  poroAbilitiesRegistered = true;
  registerActivatedAbilities(ULTRASOFT_PORO_ENTITY_ID, [
    {
      costExhaust: true,
      effectText: ":rb_exhaust:: Play two 1 Might Bird unit tokens with Deflect (while at a battlefield).",
      extraUseCondition: (_state, _playerId, source) =>
        source.zone === "battlefield"
          ? null
          : "Ultrasoft Poro: only while I'm at a battlefield (printed condition)",
      resolve: (ctx: ActivatedAbilityContext) => {
        for (let i = 0; i < 2; i += 1) {
          playCreatedUnitToken(ctx.state, {
            tokenEntityId: "Bird::Unit",
            controllerId: ctx.playerId,
            location: "base",
          });
        }
        ctx.log("Ultrasoft Poro: played two 1 Might Bird tokens with Deflect (440.2)");
      },
    },
  ]);
}

// ─── Zed - Master of Shadows (ven-143-166) ───────────────────

export const ZED_MASTER_OF_SHADOWS_ENTITY_ID = "Zed Master of Shadows::Legend";

/**
 * Legend, Fury + Chaos.
 *   "When you banish a card you own, empower me.
 *    [Action] Disempower me, :rb_exhaust:: Discard 1, then draw 1."
 *
 * The banish trigger is the `zoneTransition` shape (toZone "banishment") evaluated from the
 * Legend Zone (sourceZone "legendZone", 384.2 / 174.2.b). "A card you own" = the moved card's
 * owner is this Legend's controller (108.6). The [Action] ability is the Legend's activated
 * ability (174.8), paying Disempower (443.1.a) and [Exhaust] (416.2) as its costs.
 */
export const ZedMasterOfShadows: CardDefinition = {
  entityId: ZED_MASTER_OF_SHADOWS_ENTITY_ID,
  name: "Zed - Master of Shadows",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["empower", "activated-ability", "exhaust", "discard", "draw", "triggered-ability"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ven-143-166; 'When you banish a card you own, empower me.' — 384.2 / 174.2.b " +
    "(Legend Zone source), 383.1 / 383.2.c (banish event), 108.6 (owner), 827.1 (Empower); " +
    "'[Action] Disempower me, :rb_exhaust:: Discard 1, then draw 1.' — 174.8 / 377.1 (Legend " +
    "activated ability), 443.1.a (Disempower cost), 416.2 (Exhaust cost), 423.1.a (discard), 431 (draw).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: ZONE_TRANSITION_TRIGGER_WHEN,
      sourceZone: "legendZone",
      condition: (_state, source, event) =>
        event !== undefined &&
        event.kind === "zoneTransition" &&
        event.toZone === "banishment" &&
        event.ownerId === source.controllerId,
      ruleBasis:
        "ven-143-166 — 'When you banish a card you own, empower me.' (384.2, 383.1, 108.6, 827.1)",
      resolve: (ctx: ResolveContext) => {
        const self = ctx.item.instanceId;
        const changed = empowerSource(ctx.state, self, appliedByItem(ctx.item));
        ctx.log(
          changed
            ? "Zed - Master of Shadows: empowered (827.1)"
            : "Zed - Master of Shadows: already Empowered — no change (442.1.b)",
        );
      },
    },
  ],
};

let zedAbilitiesRegistered = false;
function registerZedAbilities(): void {
  if (zedAbilitiesRegistered) return;
  zedAbilitiesRegistered = true;
  registerActivatedAbilities(ZED_MASTER_OF_SHADOWS_ENTITY_ID, [
    {
      costDisempowerSource: true,
      costExhaust: true,
      effectText: "[Action] Disempower me, :rb_exhaust:: Discard 1, then draw 1.",
      resolve: (ctx: ActivatedAbilityContext) => {
        // 423.1.a: the discarding player chooses; the engine pauses instead of picking.
        // 423.4 / 422.4: an empty hand never pauses and the instruction is ignored.
        const chainItemId = ctx.chainItemId;
        if (chainItemId === undefined) {
          throw new Error("Zed - Master of Shadows: activated resolution without a chain item (377.3)");
        }
        // A resumed pass (after the player's choice) re-runs resolve from the top: the
        // discard already happened, so it must not be asked again (same guard as
        // cards-discard.ts / cards-diana-r3.ts via ChainItem.discardAnswered).
        const resumedItem = ctx.state.chain.find((entry) => entry.chainItemId === chainItemId);
        if (resumedItem?.discardAnswered !== true) {
          if (beginDiscard(ctx.state, chainItemId, ctx.playerId, 1)) {
            ctx.log(`Zed - Master of Shadows: player ${ctx.playerId} must discard 1 first (423.1.a)`);
            throw new DiscardPauseSignal();
          }
          ctx.log("Zed - Master of Shadows: no card in hand — discard ignored (423.4)");
        }
        drawCards(ctx.state, ctx.playerId, 1, ctx.rng);
        ctx.log(`Zed - Master of Shadows: player ${ctx.playerId} draws 1 (431)`);
      },
    },
  ]);
}

// ─── Registration ─────────────────────────────────────────────

let registered = false;

/** Idempotent; wired from cards-real.ts (no import-time registration). */
export function registerCardsAutoB3(): void {
  if (registered) return;
  registered = true;
  for (const def of [
    GemhandHunter,
    LillaFaeFawn,
    ShadowOrderDisciple,
    LucianMerciless,
    UltrasoftPoro,
    ZedMasterOfShadows,
  ]) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
  if (!Object.prototype.hasOwnProperty.call(ACCELERATE_COSTS, LILLIA_FAE_FAWN_ENTITY_ID)) {
    registerAccelerateCost(LILLIA_FAE_FAWN_ENTITY_ID, LILLIA_ACCELERATE);
  }
  if (activatedAbilitiesOf(ULTRASOFT_PORO_ENTITY_ID).length === 0) registerUltrasoftPoroAbilities();
  if (activatedAbilitiesOf(ZED_MASTER_OF_SHADOWS_ENTITY_ID).length === 0) registerZedAbilities();
}
