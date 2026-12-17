/**
 * Real cards that produce Unit tokens through `tokens.ts::createUnitToken`.
 *
 * Round 20 Stream A registered the first one (Deserts Call, Sand Soldier).
 * expanded Mech variety.
 * Round 24 Stream B adds two real consumers of the Gold Gear token (187.5):
 * Treasure Hunter (move trigger) and Honest Broker ([Deathknell]). Both reuse
 * shared primitives (`createGearToken`, `deathknellAbility`); neither
 * re-implements the other card's trigger frame.
 * Round 25 Stream B adds four real consumers of the variant entry point
 * (`createToken` / `createTokens`), chosen because their ENTIRE printed text is
 * token creation — no other unimplemented mechanism is involved:
 *   Sprite Mother     — ogn-106-298, played → ready Sprite + [Temporary] here
 *   Trove Golem       — sfd-174-221, played → four exhausted Gold tokens
 *   Noxian Drummer    — ogn-222-298, movedToBattlefield → Recruit here
 *   Machine Evangel   — ogn-239-298, [Deathknell] → three Recruit tokens
 * Together they cover the `played`, `moved` and `died` trigger frames, Base and
 * Battlefield placement, a ready/[Temporary] token, and 1/3/4-token batches.
 * Round 29 Stream B registers NO new consumer. It exercises two of these real
 * cards end-to-end through the shared token lifecycle: Sprite Mother
 * (playCard → resolve → ready [Temporary] token → Battlefield/Combat → cease)
 * and Deserts Call (playCard → resolve → Sand Soldier; Repeat = two distinct
 * tokens). Their handlers are unchanged; the fixes live in tokens.ts /
 * cleanup.ts so every consumer benefits.
 *
 * Round 30 Stream B implements the Gold gear token's OWN printed Activated
 * Ability (187.5) as a registry entry — not as a special case in any creating
 * card: "Kill this, [E]: [Reaction] — [Add] [A]." The two real Gold creators
 * (Treasure Hunter, Honest Broker) are the production path used to prove that
 * a token made by an actual card can be activated, paid for, resolved and
 * cleaned up.
 *
 * Round 31 Stream D does not add a card: the creating cards below are the real
 * consumers that now yield tokens carrying their printed 187.1–187.11 tags
 * (Sprite Mother → Fae, Noxian Drummer / Machine Evangel → Recruit, Deserts
 * Call / Azir → Shurima). Tags are written once in tokens.ts, so no handler
 * branches on them.
 *
 * Round 32 Stream C adds Possession (ogn-203-298) as the real consumer of
 * token CONTROL change (182/183/188): an enemy token at a Battlefield becomes
 * controlled by the caster and is recalled to Base (458.1) through the single
 * `tokens.ts::changeTokenControl` primitive. Ownership never moves, so the
 * token keeps its creator as owner and its [Temporary] cleanup follows the new
 * controller (816.1.c). The card stays PARTIAL because a non-token card Unit
 * target cannot be controlled yet; its resolver fails loud instead of
 * pretending. Details in the definition and in tokens.ts.
 *
 *   Deserts Call — sfd-031-221 (Spiritforged #031, Common, Calm). Spell.
 *   Printed text: "[Repeat] 2 Energy (You may pay the additional cost to
 *   repeat this spell's effect.) Play a 2 Might Sand Soldier unit token."
 *
 * Data (authoritative card image, cross-checked against
 * ["Calm"]): 2 Energy; no Power.
 *
 * Rules under implementation:
 *  - 820.1.b/820.1.c: [Repeat] 2 Energy is an optional Additional Cost paid // RULE-DELETED-IN-1.5: 待语义复核
 *    during the steps of playing the spell. The generic play path in
 *    `actions.ts` already supports it (`payRepeat`); this module only declares
 *    `repeatCost`.
 *  - 820.1.d: when Repeat is paid the timing engine runs `resolve` a second
 *    time, so the same handler naturally creates a second token. No branch on
 *    `repeatPaid` is needed — the instruction is simply executed twice.
 *  - 185.2/440.2: the effect plays the token directly to Base.
 *  - 182/183/440.4.a: owner and controller are the controller of the effect.
 *  - 185.2.b: the token is a 2-Might Unit. // RULE-DELETED-IN-1.5: 待语义复核
 *
 * The card is target-less (`targets: []`), so Repeat introduces no second
 * target choice (820.2.a is not reached). `supportNotes` stays empty: the
 * whole printed text is implemented.
 */
import type { CardDefinition, TargetSpec } from "./carddefs.js";
import { getCardDefinition, hasCardDefinition, registerCard } from "./carddefs.js";
import { legendZoneCardsOf } from "./legend-zone.js";
import { deathknellAbility } from "./cards-deathknell.js";
import { findBoardCard } from "./gear.js";
import { enemyBattlefieldUnit, takeUnitControl } from "./card-control.js";
import { addEnergyEffect, addPowerEffect, UnsupportedRule } from "./effects.js";
import { registerActivatedAbilities } from "./activated.js";
import type { GameState, PlayerId } from "./types.js";
import type { TokenLocation } from "./tokens.js";
import { playGearToken, playToken, playTokens, playCreatedUnitToken } from "./actions.js";

/** Token variety played by Deserts Call (2 Might, Colorless — 185.2.b). */ // RULE-DELETED-IN-1.5: 待语义复核
export const SAND_SOLDIER_TOKEN = "Sand Soldier::Unit";

/** Token variety played by Ferrous Forerunner (3 Might, Colorless — 187.4). */
export const MECH_TOKEN = "Mech::Unit";

/** Gold Gear token played by Treasure Hunter / Honest Broker (187.5). */
export const GOLD_TOKEN = "Gold::Gear";

/**
 * Round 30 Stream B — the Gold gear token's printed Activated Ability.
 *
 * Printed (pinned snapshot sfd-t03, accessibility text + rules 187.5):
 *   "Kill this, [E]: [Reaction] — [Add] [A].
 *    (Abilities that add resources can't be reacted to.)"
 *
 * Cost: "Kill this" (429.2 — the token itself is killed) AND [E]/exhaust
 * (143.3). Effect: Add 1 Power of any Domain ([A], rules 430.1 / 430.5).
 * Timing: [Reaction] and 430.2/430.2.a — an Add ability resolves as soon as it
 * is finalized, so Priority/Focus never pass (the printed reminder).
 *
 * The ability is registered as DATA in activated.ts under the token entity ID,
 * never as a per-card branch: enumeration, validation and payment in actions.ts
 * read the same table.
 */
export const GOLD_TOKEN_ABILITY_INDEX = 0;
/** "[A]" = 1 Power of any Domain (430.5). Represented as wildcard Power. */
export const GOLD_TOKEN_ADDED_POWER = 1;
/**
 * The engine's established wildcard-Power marker ("[A] can be spent to pay a
 * Power cost of any Domain", 163.2.b). Round 41 closed the former gap:
 * resources.ts::payPower and both canAffordCost gates now spend this bucket on
 * domain-specific costs (round41-payment-universal.test.ts).
 */
export const GOLD_TOKEN_ADDED_POWER_DOMAIN = "Universal";

/** Creation variants (Round 25 Stream B) — see `tokens.ts`. */
export const RECRUIT_SPEC = "Recruit::base";
export const SPRITE_READY_SPEC = "Sprite::ready-temporary";
export const REFLECTION_READY_SPEC = "Reflection::ready-temporary";
export const SAND_SOLDIER_WEAPONMASTER_SPEC = "Sand Soldier::weaponmaster";
export const GOLD_EXHAUSTED_SPEC = "Gold::exhausted";

/**
 * Resolve "here" at resolution. A source that left the Board has no location
 * (359.3.e.12), so the instruction requiring that location is skipped (055).
 */
export function hereLocation(
  state: GameState,
  instanceId: string,
  operation: string,
): TokenLocation | undefined {
  const source = findBoardCard(state, instanceId);
  if (source === undefined) return undefined;
  if (source.zone === "base") return "base";
  if (
    source.zone === "battlefield" &&
    source.battlefieldIndex !== undefined
  ) {
    return source.battlefieldIndex;
  }
  throw new Error(
    `${operation}: source ${instanceId} has no legal "here" location (zone ${source.zone})`,
  );
}

export const DesertsCall: CardDefinition = {
  entityId: "Deserts Call::Spell",
  name: "Deserts Call",
  cardType: "Spell",
  // Printed text has neither [Action] nor [Reaction]: default timing
  // (310.1.a) — playable only on the controller's own Main Phase.
  timing: ["default"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Calm" },
  // 820.1.c: the Repeat cost is paid in addition to the printed cost. // RULE-DELETED-IN-1.5: 待语义复核
  repeatCost: { energy: 2, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["repeat", "token-create", "default-timing"],
  supportNotes: [],
  ruleBasis:
    "sfd-031-221; rules 310.1.a (default timing), 820.1.b/820.1.c/820.1.d " +
    "(Repeat additional cost, one additional execution), 440.1/440.2 (token " +
    "created directly into Base), 182/183/440.4.a (owner/controller), 185.2.b " +
    "(token Might).",
  resolve: (ctx) => {
    const { state, item } = ctx;
    // 820.1.d: with Repeat paid this runs twice and therefore creates two
    // distinct tokens (the deterministic serial comes from the state scan).
    const token = playCreatedUnitToken(state, {
      tokenEntityId: SAND_SOLDIER_TOKEN,
      controllerId: item.controllerId,
      location: "base",
    });
    ctx.log(
      `Deserts Call: created ${token.entityId} ${token.instanceId} at Base ` +
        `(controller ${token.controllerId}${item.repeatPaid ? "; repeat execution" : ""})`,
    );
  },
};

/**
 * Round 23 Stream B — the first real card that consumes a NEW token variety.
 *
 *   Ferrous Forerunner — sfd-021-221 (Spiritforged #021, Common, Fury). Unit.
 *   Printed text: "[Deathknell] — Play two 3 Might Mech unit tokens to your
 *   base. (When I die, get the effect.)"
 *
 * Data (pinned snapshot): 6 Energy, 1 Fury Power, 6 Might, Fury, no other
 * rules text. The whole printed text is implemented: the Deathknell frame is
 * the shared `deathknellAbility` (Round 20 Stream C), and the effect is two
 * `createUnitToken` calls for the 3-Might Mech variety.
 *
 * Rules under implementation:
 *  - 383.1.b: one death = one trigger opportunity.
 *  - 383.3.a: the ability resolves for the controller of the source at death
 *    (`ChainItem.controllerId` is copied from the death snapshot).
 *  - 340.1: the trigger resolves through the ordinary FEPR path.
 *  - 185.2/440.2: each token is played directly to Base.
 *  - 182/183/440.4.a: owner and controller are the creating effect's
 *    controller.
 *  - 185.2.b / 187.4: each token is a 3-Might domainless Mech Unit. // RULE-DELETED-IN-1.5: 待语义复核
 *
 * No [Temporary], no tag field and no token-specific branch: the card only
 * chooses a spec identity from `TOKEN_SPECS` (via `createUnitToken`), which is
 * exactly the reusable seam this stream is expanding.
 */
export const FerrousForerunner: CardDefinition = {
  entityId: "Ferrous Forerunner::Unit",
  name: "Ferrous Forerunner",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requires: ["deathknell", "triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "sfd-021-221; [Deathknell] — 'Play two 3 Might Mech unit tokens to your " +
    "base.'; rules 383.1.b (one trigger per death), 383.3.a (controller at " +
    "death), 340.1 (ordinary FEPR resolution), 440.1/440.2 (created directly " +
    "into Base), 182/183/440.4.a (owner/controller), 185.2.b/187.4 (3-Might " +
    "domainless Mech token).",
  // A Unit is not a spell: its printed text is a Triggered Ability.
  resolve: () => {},
  triggeredAbilities: [
    deathknellAbility(
      (ctx) => {
        const { state, item } = ctx;
        for (let i = 0; i < 2; i++) {
          const token = playCreatedUnitToken(state, {
            tokenEntityId: MECH_TOKEN,
            controllerId: item.controllerId,
            location: "base",
          });
          ctx.log(
            `Ferrous Forerunner: created ${token.entityId} ${token.instanceId} at Base ` +
              `(controller ${token.controllerId})`,
          );
        }
      },
      "sfd-021-221 — '[Deathknell] — Play two 3 Might Mech unit tokens to " +
        "your base.' (rules 383.1.b, 383.3.a, 440.1/440.2, 187.4)",
    ),
  ],
};

/**
 * Round 24 Stream B — real consumer #1 of the Gold Gear token.
 *
 *   Treasure Hunter — sfd-130-221 (Spiritforged #130, Common, Chaos). Unit.
 *   Printed text: "When I move, play a Gold gear token exhausted."
 *
 * Data (pinned snapshot): 2 Energy, no Power, 1 Might, Chaos. The whole
 * printed text is implemented: the standard `moved` trigger (383.1) runs the
 * shared `createGearToken` primitive with `ready: false` (the creating text
 * says "exhausted"), and 440.2 places it in Base.
 *
 * The Gold token's own activated ability is not part of this card: it is
 * registered ONCE against the token entity (registerGoldTokenAbilities) so
 * every Gold creator — this one included — yields a token that can be
 * activated. No new mechanism is required for this consumer.
 */
export const TreasureHunter: CardDefinition = {
  entityId: "Treasure Hunter::Unit",
  name: "Treasure Hunter",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["move", "triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "sfd-130-221; 'When I move, play a Gold gear token exhausted.'; rules " +
    "383.1 (moved trigger), 440.1/440.2 (created directly, Base), " +
    "182/183/440.4.a (owner/controller), 187.5 (Gold gear token).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "moved",
      resolve: (ctx) => {
        const token = playGearToken(ctx.state, {
          tokenEntityId: GOLD_TOKEN,
          controllerId: ctx.item.controllerId,
          location: "base",
          ready: false,
        });
        ctx.log(
          `Treasure Hunter: created ${token.entityId} ${token.instanceId} at Base ` +
            `exhausted (controller ${token.controllerId})`,
        );
      },
      ruleBasis:
        "sfd-130-221 — 'When I move, play a Gold gear token exhausted.' " +
        "(rules 383.1, 440.1/440.2, 187.5)",
    },
  ],
};

/**
 * Round 24 Stream B — real consumer #2 of the Gold Gear token.
 *
 *   Honest Broker — sfd-155-221 (Spiritforged #155, Common, Chaos). Unit.
 *   Printed text: "[Deathknell] — Play a Gold gear token exhausted. (When I
 *   die, get the effect.)"
 *
 * Data (pinned snapshot): 2 Energy, no Power, 2 Might, Chaos. The trigger
 * frame is the shared `deathknellAbility` used by Ferrous Forerunner; this
 * definition only supplies a different effect body, so the Deathknell
 * lifecycle is not re-implemented.
 */
export const HonestBroker: CardDefinition = {
  entityId: "Honest Broker::Unit",
  name: "Honest Broker",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["deathknell", "triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "sfd-155-221; '[Deathknell] — Play a Gold gear token exhausted.'; rules " +
    "383.1.b (one trigger per death), 383.3.a (controller at death), 340.1 " +
    "(ordinary FEPR), 440.1/440.2 (created directly, Base), 182/183/440.4.a " +
    "(owner/controller), 187.5 (Gold gear token).",
  resolve: () => {},
  triggeredAbilities: [
    deathknellAbility(
      (ctx) => {
        const token = playGearToken(ctx.state, {
          tokenEntityId: GOLD_TOKEN,
          controllerId: ctx.item.controllerId,
          location: "base",
          ready: false,
        });
        ctx.log(
          `Honest Broker: created ${token.entityId} ${token.instanceId} at Base ` +
            `exhausted (controller ${token.controllerId})`,
        );
      },
      "sfd-155-221 — '[Deathknell] — Play a Gold gear token exhausted.' " +
        "(rules 383.1.b, 383.3.a, 440.1/440.2, 187.5)",
    ),
  ],
};

// ─── Round 25 Stream B — real consumers of the variant interface ───

/**
 * Sprite Mother — ogn-106-298 (Origins #106, Common, Mind). Unit.
 * Printed text: "When you play me, play a ready 3 [M] Sprite unit token with
 * [Temporary] here."
 *
 * Data (pinned snapshot): 4 Energy, 1 Mind Power, 3 Might, Mind, Fae.
 * The whole printed text is implemented: the `played` Play Effect frame
 * (383.4.a / 383.4.a.2) plus the `Sprite::ready-temporary` variant.
 *
 * Rules exercised:
 *  - 383.4.a/383.4.a.2: the `played` event fires after the permanent is on the
 *    Board, so "here" is readable from the source's current zone.
 *  - 185.2/440.2: the token is played directly to that zone.
 *  - 182/183/440.4.a: owner and controller are the effect's controller.
 *  - 187.2/184.1/816: 3-Might Fae Sprite, enters READY, has [Temporary].
 */
export const SpriteMother: CardDefinition = {
  entityId: "Sprite Mother::Unit",
  name: "Sprite Mother",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "ogn-106-298; 'When you play me, play a ready 3 [M] Sprite unit token " +
    "with [Temporary] here.'; rules 383.4.a/383.4.a.2 (played), 440.1/440.2 " +
    "(created directly, same zone), 182/183/440.4.a (owner/controller), " +
    "187.2 (3-Might Sprite), 184.1 (ready entry), 816 (Temporary).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      resolve: (ctx) => {
        const location = hereLocation(ctx.state, ctx.item.instanceId, "Sprite Mother");
        if (location === undefined) return;
        const token = playToken(ctx.state, {
          specId: SPRITE_READY_SPEC,
          controllerId: ctx.item.controllerId,
          location,
        });
        if (!token) return;
        ctx.log(
          `Sprite Mother: created ${token.entityId} ${token.instanceId} ready with ` +
            `[Temporary] at ${token.zone === "base" ? "Base" : `battlefield ${token.battlefieldIndex}`} ` +
            `(controller ${token.controllerId})`,
        );
      },
      ruleBasis:
        "ogn-106-298 — 'When you play me, play a ready 3 [M] Sprite unit token " +
        "with [Temporary] here.' (rules 383.4.a/383.4.a.2, 440.1/440.2, 187.2, " +
        "184.1, 816)",
    },
  ],
};

/**
 * Trove Golem — sfd-174-221 (Spiritforged #174, Common, Order). Unit.
 * Printed text: "When you play me, play four Gold gear tokens exhausted."
 *
 * Data (pinned snapshot): 8 Energy, 2 Order Power, 9 Might, Order, Freljord.
 * Implemented through one atomic `createTokens({ count: 4 })` call: four
 * DISTINCT Gold tokens, all exhausted, all owned/controlled by the effect's
 * controller, all in Base. A rejected play must leave zero tokens behind.
 */
export const TroveGolem: CardDefinition = {
  entityId: "Trove Golem::Unit",
  name: "Trove Golem",
  cardType: "Unit",
  cost: { energy: 8, powerAmount: 2, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "sfd-174-221; 'When you play me, play four Gold gear tokens exhausted.'; " +
    "rules 383.4.a/383.4.a.2 (played), 440.1/440.2 (created directly, Base), " +
    "182/183/440.4.a (owner/controller), 187.5 (Gold gear token), 184.1 " +
    "(exhausted entry). Each created Gold token carries the printed " +
    "activated ability registered for the Gold entity (registerGoldTokenAbilities).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      resolve: (ctx) => {
        const tokens = playTokens(ctx.state, {
          specId: GOLD_EXHAUSTED_SPEC,
          controllerId: ctx.item.controllerId,
          location: "base",
          count: 4,
        });
        ctx.log(
          `Trove Golem: created ${tokens.length} Gold gear tokens at Base exhausted ` +
            `(${tokens.map((t) => t.instanceId).join(", ")})`,
        );
      },
      ruleBasis:
        "sfd-174-221 — 'When you play me, play four Gold gear tokens exhausted.' " +
        "(rules 383.4.a/383.4.a.2, 440.1/440.2, 187.5, 184.1)",
    },
  ],
};

/**
 * Noxian Drummer — ogn-222-298 (Origins #222, Common, Order). Unit.
 * Printed text: "When I move to a battlefield, play a 1 [M] Recruit unit token
 * here. (It is also at the battlefield.)"
 *
 * Data (pinned snapshot): 3 Energy, no Power, 3 Might, Order, Noxian.
 * The narrower `movedToBattlefield` frame is used (not `moved`), so a move to
 * Base does not trigger it. "Here" is the destination battlefield, read from
 * the source after the Move completed.
 */
export const NoxianDrummer: CardDefinition = {
  entityId: "Noxian Drummer::Unit",
  name: "Noxian Drummer",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["move", "triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "ogn-222-298; 'When I move to a battlefield, play a 1 [M] Recruit unit " +
    "token here.'; rules 383.1 (moved condition), 383.2.c (source on the Board " +
    "when the condition is evaluated), 440.1/440.2 (created directly into the " +
    "destination battlefield), 182/183/440.4.a (owner/controller), 187.1 " +
    "(1-Might Recruit).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "movedToBattlefield",
      resolve: (ctx) => {
        const location = hereLocation(ctx.state, ctx.item.instanceId, "Noxian Drummer");
        if (location === undefined) return;
        const token = playToken(ctx.state, {
          specId: RECRUIT_SPEC,
          controllerId: ctx.item.controllerId,
          location,
        });
        if (!token) return;
        ctx.log(
          `Noxian Drummer: created ${token.entityId} ${token.instanceId} at ` +
            `battlefield ${token.battlefieldIndex} (controller ${token.controllerId})`,
        );
      },
      ruleBasis:
        "ogn-222-298 — 'When I move to a battlefield, play a 1 [M] Recruit unit " +
        "token here.' (rules 383.1, 440.1/440.2, 187.1)",
    },
  ],
};

/**
 * Machine Evangel — ogn-239-298 (Origins #239, Common, Order). Unit.
 * Printed text: "[Deathknell] — Play three 1 [M] Recruit unit tokens into your
 * base. (When I die, get the effect.)"
 *
 * Data (pinned snapshot): 5 Energy, 1 Order Power, 4 Might, Order, Piltover.
 * The shared `deathknellAbility` frame is reused; the effect is one atomic
 * `createTokens({ count: 3 })` into Base for the controller AT DEATH
 * (383.3.a), so the token owner follows the death snapshot, not the card's
 * current controller.
 */
export const MachineEvangel: CardDefinition = {
  entityId: "Machine Evangel::Unit",
  name: "Machine Evangel",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: ["deathknell", "triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "ogn-239-298; '[Deathknell] — Play three 1 [M] Recruit unit tokens into " +
    "your base.'; rules 383.1.b (one trigger per death), 383.3.a (controller " +
    "at death), 340.1 (ordinary FEPR resolution), 440.1/440.2 (created " +
    "directly, Base), 182/183/440.4.a (owner/controller), 187.1 (1-Might " +
    "Recruit).",
  resolve: () => {},
  triggeredAbilities: [
    deathknellAbility(
      (ctx) => {
        const tokens = playTokens(ctx.state, {
          specId: RECRUIT_SPEC,
          controllerId: ctx.item.controllerId,
          location: "base",
          count: 3,
        });
        ctx.log(
          `Machine Evangel: created ${tokens.length} Recruit unit tokens at Base ` +
            `(${tokens.map((t) => t.instanceId).join(", ")})`,
        );
      },
      "ogn-239-298 — '[Deathknell] — Play three 1 [M] Recruit unit tokens into " +
        "your base.' (rules 383.1.b, 383.3.a, 440.1/440.2, 187.1)",
    ),
  ],
};

// ─── Round 32 Stream C — token control change, real consumer ───

/**
 * "an enemy unit at a battlefield" (Possession, ogn-203-298).
 *
 * 355.9.a.1: "unit" means a BOARD object, so Base units are excluded by the
 * card text itself. 355.9.a.3 / 422.3: a Hidden facedown card is not a Unit
 * and is not a legal choice for anyone, including its own controller. The
 * controller comparison makes it an ENEMY target at play time; the resolver
 * re-checks the same conditions at resolution (359.3.e).
 *
 * Tokens are ordinary Units while on the Board (185.2), so a token controlled
 * by the opponent is a legal target. That is the production path exercised by
 * this stream: the target may be a card Unit (unsupported at resolution today)
 * or a token (fully supported).
 */
const possessionTarget: TargetSpec = {
  description: "an enemy unit at a battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, id, _chosen, player) => enemyBattlefieldUnit(state, id, player) !== undefined,
};

/**
 * Possession — ogn-203-298 (Origins #203, Epic, Chaos). Spell.
 * Printed text: "[Action] (Play on your turn or in showdowns.) Choose an enemy
 * unit at a battlefield. Take control of it and recall it. (Send it to your
 * base. This isn't a move.)"
 *
 * Data (pinned snapshot): 8 Energy, 3 Chaos Power, domain ["Chaos"].
 *
 * WHAT IS IMPLEMENTED:
 *  - [Action] timing (159.2.a) through the ordinary playCard/Chain path.
 *  - Targeting (355.9): one enemy Unit at a Battlefield, re-checked at
 *    resolution (359.3.e.5 — a mistargeted spell performs nothing).
 *  - Control change, both target kinds (182/183/188), with recall (458.1 — not
 *    a Move):
 *      · a TOKEN goes through `tokens.ts::changeTokenControl` (owner-keyed
 *        Base storage, unchanged);
 *      · a non-token card UNIT goes through `card-control.ts::changeCardControl`
 *        (B5a), which keeps the same owner-keyed storage and moves control
 *    The controller becomes the caster and OWNER stays the printed owner. [Temporary]
 *    is then keyed on the NEW controller (816.1.c).
 *  - No "play steps" are invented for the target: it is already a permanent;
 *    the effect only moves control and location.
 *
 * Still NOT part of this card: Hostile Takeover's paired "lose control at end
 * of turn" (a separate card).
 */
export const Possession: CardDefinition = {
  entityId: "Possession::Spell",
  name: "Possession",
  cardType: "Spell",
  // 159.2.a: printed [Action] — legal in the caster's Neutral Open State and
  // in Showdown Open States.
  timing: ["action"],
  cost: { energy: 8, powerAmount: 3, powerDomain: "Chaos" },
  targets: [possessionTarget],
  // 159.2.a timing is carried by `timing: ["action"]`; the admission gate's
  // `requires` vocabulary only lists implemented engine primitives, so this
  // card declares targeting + Power payment (its control change is the token
  // primitive, whose gap is recorded below rather than smuggled into
  // `requires`).
  requires: ["targeting", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-203-298; rules 159.2.a ([Action]), 355.9 (enemy unit at a " +
    "battlefield), 359.3.e.5 (mistargeting at resolution), 182/183 " +
    "(controller vs owner), 188 (control change), 458.1 (recall is not a " +
    "move), 816.1.c ([Temporary] follows the controller), 186.1 (a token " +
    "leaving the Board ceases to exist).",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = enemyBattlefieldUnit(state, targetId, item.controllerId);
    if (!unit) {
      ctx.log(
        "Possession: target mistargeted — control/recall instruction ignored (359.3.e.5)",
      );
      return;
    }

    const changed = takeUnitControl(state, unit, item.controllerId, { recall: true, reason: "Possession" });
    ctx.log(
      changed
        ? `Possession: took control of ${unit.entityId} ${unit.instanceId} and recalled it to Base (controller ${item.controllerId}; owner ${unit.ownerId}) (188/458.1)`
        : `Possession: ${unit.instanceId} was already controlled by player ${item.controllerId}; no control change`,
    );
  },
};

let goldAbilityRegistered = false;

/**
 * LEGEND-24 — the Energy a Gold Add of `controllerId` gains from static Legend effects (Renata
 * Glasc - Chem-Baroness: "your Gold [ADD] an additional [1]"). Sums `goldAddEnergyBonus` over the
 * controller's Legend Zone (174.2.b / 384.2): each Legend's own condition is read live; nothing is
 * stored, so no semantic-hash field is introduced. Returns 0 when no Legend contributes.
 */
export function goldAddEnergyBonusFor(state: GameState, controllerId: PlayerId): number {
  const player = state.players[controllerId];
  if (!player) return 0;
  let bonus = 0;
  for (const legend of legendZoneCardsOf(player)) {
    const def = getCardDefinition(legend.entityId);
    if (def?.goldAddEnergyBonus === undefined) continue;
    bonus += def.goldAddEnergyBonus(state, controllerId);
  }
  return bonus;
}

/**
 * Register the Gold gear token's printed Activated Ability (187.5) exactly
 * once. Registered against the TOKEN entity id, so no CardDefinition exists and
 * no creating card owns a copy of the ability.
 */
export function registerGoldTokenAbilities(): void {
  if (goldAbilityRegistered) return;
  goldAbilityRegistered = true;
  registerActivatedAbilities(GOLD_TOKEN, [
    {
      // 429.2: "Kill this" is a base cost; 143.3: [E] is a base cost.
      costKillSource: true,
      costExhaust: true,
      resolvesImmediately: true,
      reactionTag: true,
      reactionTimed: true,
      effectText:
        "Kill this, [E]: [Reaction] — [Add] [A]. (Abilities that add resources can't be reacted to.)",
      resolve: (ctx) => {
        // 430.1/430.5: Adding puts resources into the Rune Pool. "[A]" is one
        // Power of any Domain — the engine's wildcard bucket is "Universal".
        addPowerEffect(
          ctx.state,
          ctx.playerId,
          GOLD_TOKEN_ADDED_POWER_DOMAIN,
          GOLD_TOKEN_ADDED_POWER,
        );
        // LEGEND-24 — Renata's static "your Gold [ADD] an additional [1]" (Energy) (430.1 / 430.5).
        const bonus = goldAddEnergyBonusFor(ctx.state, ctx.playerId);
        if (bonus > 0) addEnergyEffect(ctx.state, ctx.playerId, bonus);
        ctx.log(
          `Gold token: added ${GOLD_TOKEN_ADDED_POWER} [${GOLD_TOKEN_ADDED_POWER_DOMAIN}] Power to player ${ctx.playerId} ` +
            `(187.5 / 430.1; source killed as a cost, 429.2)`,
        );
      },
    },
  ]);
}

export function registerTokenCards(): void {
  if (!hasCardDefinition(DesertsCall.entityId)) {
    registerCard(DesertsCall);
  }
  if (!hasCardDefinition(FerrousForerunner.entityId)) {
    registerCard(FerrousForerunner);
  }
  if (!hasCardDefinition(TreasureHunter.entityId)) {
    registerCard(TreasureHunter);
  }
  if (!hasCardDefinition(HonestBroker.entityId)) {
    registerCard(HonestBroker);
  }
  if (!hasCardDefinition(SpriteMother.entityId)) {
    registerCard(SpriteMother);
  }
  if (!hasCardDefinition(TroveGolem.entityId)) {
    registerCard(TroveGolem);
  }
  if (!hasCardDefinition(NoxianDrummer.entityId)) {
    registerCard(NoxianDrummer);
  }
  if (!hasCardDefinition(MachineEvangel.entityId)) {
    registerCard(MachineEvangel);
  }
  if (!hasCardDefinition(Possession.entityId)) {
    registerCard(Possession);
  }
  // The Gold token's own ability is not a card: it is registered under the
  // token entity ID for every creating card to share.
  registerGoldTokenAbilities();
}

// Registering on import mirrors every other card module (cards-real.ts, …).
registerTokenCards();
