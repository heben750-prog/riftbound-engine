/**
 *
 * Eight REAL rules entities from the pinned 2026-09-09 snapshot whose printed
 * text creates Unit tokens. Every card's entire printed text is covered by
 * mechanisms already registered in `mechanics.ts::IMPLEMENTED_MECHANICS`; no
 * engine file is touched here and nothing self-registers on import.
 *
 * Shared effect shapes (the reason these cards were chosen together):
 *  - "play a <Might> <variety> unit token here / to your base" → ONE helper
 *    (`createUnitTokensAt`) over `tokens.ts::createUnitToken` /
 *    `createTokens` / `createToken`.
 *  - "[Deathknell] …" → the shared `deathknellAbility` trigger frame.
 *  - "When I hold, …" → the `held` TriggeredAbility shape (383.4.d).
 *  - "for each Equipment you control" → `for-each` at resolution.
 *
 * Rule references (Core Rules 2026-10-09):
 *  - 383.4.a / 383.4.a.2  "When you play me" Play Effect (played event).
 *  - 383.4.d / 473.2.b    "When I hold" Score trigger.
 *  - 383.1.b              one death = one [Deathknell] trigger opportunity.
 *  - 440.1/440.2/441.1-440.5  Creating: the effect names the zone; 440.4 the // RULE-DELETED-IN-1.5: 待语义复核
 *                         creating player owns the token.
 *  - 182/183              controller / owner of a created token.
 *  - 143.4 / 184.1        a Unit enters exhausted; the creating effect may
 *                         state READY instead.
 *  - 187.1/187.2/187.3/187.4/187.7/187.10  printed token bodies.
 *  - 816                  [Temporary].
 *  - 416.1                "ready one Unit" primitive (Arise).
 */

import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { getCardDefinition, hasCardDefinition, registerCard } from "./carddefs.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { SPRITE_READY_SPEC, hereLocation } from "./cards-token.js";
import { readyUnit } from "./effects.js";
import { hasFlowCost, registerFlowCost } from "./flow.js";
import { deathknellAbility } from "./cards-deathknell.js";
import { TOKEN_SPECS } from "./tokens.js";
import { playToken, playCreatedUnitToken } from "./actions.js";
import { playUnitTokenBatch } from "./token-placement.js";
import type { TokenLocation } from "./tokens.js";
import { baseCardsControlledBy } from "./base-control.js";

// ─── Shared effect helpers ──────────────────────────────────

/** Printed token bodies used by this batch, read from the spec table. */
const BIRD_TOKEN = "Bird::Unit";
const RECRUIT_TOKEN = "Recruit 271 Buff::Unit";
const TENTACLE_TOKEN = "Tentacle::Unit";
const SAND_SOLDIER_TOKEN = "Sand Soldier::Unit";

/** 440.1/440.2: create `count` copies of one canonical Unit-token body. */
function playUnitTokensAt(
  ctx: ResolveContext,
  tokenEntityId: string,
  count: number,
  location: TokenLocation,
  label: string,
): void {
  if (TOKEN_SPECS[tokenEntityId] === undefined) {
    throw new Error(`${label}: token entity ${tokenEntityId} is not in TOKEN_SPECS`);
  }
  for (let i = 0; i < count; i++) {
    const token = playCreatedUnitToken(ctx.state, {
      tokenEntityId,
      controllerId: ctx.item.controllerId,
      location,
    });
    if (!token) return;
    ctx.log(
      `${label}: created ${token.entityId} ${token.instanceId} at ${location} ` +
        `(controller ${token.controllerId})`,
    );
  }
}

/** The player who is NOT the effect's controller, in a two-player game. */
function opposingPlayer(state: GameState, controllerId: PlayerId): PlayerId {
  const opponent = state.players.find((p) => p.id !== controllerId);
  if (opponent === undefined) {
    throw new Error(`no opposing player for controller ${controllerId}`);
  }
  return opponent.id;
}

/**
 * "for each Equipment you control" (Arise).
 *
 * Equipment is a Gear whose registered definition has not marked itself
 * `equippable: false` — the project's own Equipment predicate
 * (actions.ts::isEquipmentCandidate). Control is read through the logical Base
 * view (base-control.ts): Base storage is OWNER-keyed, so an Equipment taken by
 * gainControlOfGear sits in its owner's array and is NOT in
 * `state.players[controllerId].base`. An ATTACHED Gear still counts as
 * controlled. Read-only and deterministic.
 */
export function equipmentControlledBy(state: GameState, controllerId: PlayerId): CardInstance[] {
  return baseCardsControlledBy(state, controllerId).filter((card) => {
    if (card.cardType !== "Gear" || card.controllerId !== controllerId) return false;
    const def = getCardDefinition(card.entityId);
    return def?.gear?.equippable !== false;
  });
}

// ─── Units ──────────────────────────────────────────────────

/**
 * Carrion Dredger — unl-153-219. Unit (Order), 2 Energy, 1 Might.
 * "[Deathknell] Play a 1 [M] Bird unit token with [Deflect] to your base."
 */
export const CarrionDredger: CardDefinition = {
  entityId: "Carrion Dredger::Unit",
  name: "Carrion Dredger",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["deathknell", "triggered-ability", "token-create", "deflect"],
  supportNotes: [],
  ruleBasis:
    "unl-153-219; '[Deathknell] Play a 1 [M] Bird unit token with [Deflect] to " +
    "your base.'; rules 383.1.b (one trigger per death), 383.3.a (controller at " +
    "death), 340.1 (ordinary FEPR resolution), 440.1/440.2 (created directly " +
    "into Base), 182/183/440.4.a (owner/controller), 187.7/809 (1 Might Bird " +
    "token with Deflect), 143.4 (exhausted entry).",
  resolve: () => {},
  triggeredAbilities: [
    deathknellAbility(
      (ctx) => {
        playUnitTokensAt(ctx, BIRD_TOKEN, 1, "base", "Carrion Dredger");
      },
      "unl-153-219 — '[Deathknell] Play a 1 [M] Bird unit token with [Deflect] " +
        "to your base.' (383.1.b, 383.3.a, 440.1/440.2, 187.7, 809)",
    ),
  ],
};

/**
 * Trevor Snoozebottom — unl-048-219. Unit (Calm), 3 Energy, 3 Might.
 * "[Shield] When I hold, play a ready 3 [M] Sprite unit token with [Temporary]
 * here."
 *
 * The `held` frame already enforces the two halves of 383.4.d.2 (the source is
 * present at the Battlefield that scored, and it triggers for the player who
 * controls it), so the resolve only creates the token at "here".
 */
export const TrevorSnoozebottom: CardDefinition = {
  entityId: "Trevor Snoozebottom::Unit",
  name: "Trevor Snoozebottom",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "token-create", "shield"],
  supportNotes: [],
  ruleBasis:
    "unl-048-219; '[Shield] When I hold, play a ready 3 [M] Sprite unit token " +
    "with [Temporary] here.'; rules 814 (Shield), 471.2/473.2.b/383.4.d.2 " +
    "(Hold trigger), 440.1/440.2 (created directly into the named zone), " +
    "182/183/440.4.a (owner/controller), 187.2 (3 Might Sprite), 184.1 (ready " +
    "entry), 816 (Temporary lifecycle).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      resolve: (ctx) => {
        const location = hereLocation(ctx.state, ctx.item.instanceId, "Trevor Snoozebottom");
        if (location === undefined) return;
        const token = playToken(ctx.state, {
          specId: SPRITE_READY_SPEC,
          controllerId: ctx.item.controllerId,
          location,
        });
        if (!token) return;
        ctx.log(
          `Trevor Snoozebottom: created ${token.entityId} ${token.instanceId} ready ` +
            `with [Temporary] at ${token.zone} (controller ${token.controllerId})`,
        );
      },
      ruleBasis:
        "unl-048-219 — '[Shield] When I hold, play a ready 3 [M] Sprite unit " +
        "token with [Temporary] here.' (471.2/473.2.b, 383.4.d.2, 440.1/440.2, " +
        "187.2, 184.1, 816)",
    },
  ],
};

/**
 * Sprite Queen — unl-084-219. Unit (Mind), 7 Energy + 1 Mind Power, 6 Might.
 * "When you play me or at the start of your Beginning Phase, play a ready
 * 3 [M] Sprite unit token with [Temporary] to your base."
 *
 * Two separate Triggered Abilities (printed order). The `beginningPhase` shape
 * is a point in time (391.2); the printed "your" restricts it to the
 * controller's own Beginning Phase, expressed as the additional Trigger
 * Condition 383.2.a.1 (`event.playerId === source.controllerId`).
 */
export const SpriteQueen: CardDefinition = {
  entityId: "Sprite Queen::Unit",
  name: "Sprite Queen",
  cardType: "Unit",
  cost: { energy: 7, powerAmount: 1, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "unl-084-219; 'When you play me or at the start of your Beginning Phase, " +
    "play a ready 3 [M] Sprite unit token with [Temporary] to your base.'; " +
    "rules 383.4.a/383.4.a.2 (played), 391.2/383.2.a.1 (Beginning Phase point in " +
    "time, 'your' as a Trigger Condition), 440.1/440.2 (created directly into " +
    "Base), 182/183/440.4.a, 187.2 (3 Might Sprite), 184.1 (ready entry), 816 " +
    "(Temporary).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      resolve: (ctx) => {
        const token = playToken(ctx.state, {
          specId: SPRITE_READY_SPEC,
          controllerId: ctx.item.controllerId,
          location: "base",
        });
        ctx.log(
          `Sprite Queen: created ${token.entityId} ${token.instanceId} ready with ` +
            `[Temporary] at Base (controller ${token.controllerId})`,
        );
      },
      ruleBasis:
        "unl-084-219 — 'When you play me … play a ready 3 [M] Sprite unit token " +
        "with [Temporary] to your base.' (383.4.a/383.4.a.2, 440.1/440.2, 187.2)",
    },
    {
      when: "beginningPhase",
      condition: (_state, source, event) =>
        event !== undefined && event.kind === "beginningPhase" && event.playerId === source.controllerId,
      resolve: (ctx) => {
        const token = playToken(ctx.state, {
          specId: SPRITE_READY_SPEC,
          controllerId: ctx.item.controllerId,
          location: "base",
        });
        ctx.log(
          `Sprite Queen: Beginning Phase — created ${token.entityId} ` +
            `${token.instanceId} ready with [Temporary] at Base`,
        );
      },
      ruleBasis:
        "unl-084-219 — 'at the start of your Beginning Phase, play a ready 3 [M] " +
        "Sprite unit token with [Temporary] to your base.' (391.2, 383.2.a.1, " +
        "440.1/440.2, 187.2, 816)",
    },
  ],
};

/**
 * Walking Roost — unl-130-219. Unit (Chaos), 5 Energy, 6 Might.
 * "[Deflect] When you play me, choose an opponent. They play a 1 [M] Bird unit
 * token with [Deflect]."
 *
 * "Choose an opponent" in a two-player game names the only opponent, so the
 * choice is fully determined. The token is created by THAT player's effect
 * (182/183): the opponent controls it and owns it.
 */
export const WalkingRoost: CardDefinition = {
  entityId: "Walking Roost::Unit",
  name: "Walking Roost",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "token-create", "deflect"],
  supportNotes: [],
  ruleBasis:
    "unl-130-219; '[Deflect] When you play me, choose an opponent. They play a " +
    "1 [M] Bird unit token with [Deflect].'; rules 809 (Deflect), " +
    "383.4.a/383.4.a.2 (played), 182/183/440.4.a (the creating player — the " +
    "chosen opponent — controls and owns the token), 440.1/440.2 (created into " +
    "that player's Base), 187.7 (1 Might Bird with Deflect), 143.4.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      resolve: (ctx) => {
        const opponent = opposingPlayer(ctx.state, ctx.item.controllerId);
        const token = playCreatedUnitToken(ctx.state, {
          tokenEntityId: BIRD_TOKEN,
          controllerId: opponent,
          ownerId: opponent,
          location: "base",
        });
        ctx.log(
          `Walking Roost: opponent ${opponent} plays ${token.entityId} ` +
            `${token.instanceId} at their Base (controller ${token.controllerId})`,
        );
      },
      ruleBasis:
        "unl-130-219 — 'When you play me, choose an opponent. They play a 1 [M] " +
        "Bird unit token with [Deflect].' (383.4.a/383.4.a.2, 182/183, " +
        "440.1/440.2, 187.7)",
    },
  ],
};

// ─── Spells ─────────────────────────────────────────────────

/**
 * Sprite Burst — unl-069-219. Spell (Mind), 5 Energy.
 * "Play two ready 3 [M] Sprite unit tokens with [Temporary]."
 */
export const SpriteBurst: CardDefinition = {
  entityId: "Sprite Burst::Spell",
  name: "Sprite Burst",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 5, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["token-create", "default-timing"],
  supportNotes: [],
  ruleBasis:
    "unl-069-219; 'Play two ready 3 [M] Sprite unit tokens with [Temporary].'; " +
    "rules 310.1.a (default timing), 355.2/440.2.c (each token's play location), " +
    "182/183/440.4.a, 187.2 (3 Might Sprite), 184.1 (ready entry), 816 " +
    "(Temporary lifecycle).",
  resolve: ctx => playUnitTokenBatch(ctx, SPRITE_READY_SPEC, 2),
};

/**
 * Recruit the Vanguard — ogs-015-024. Spell (Order), 6 Energy.
 * "[Action] Play four 1 [M] Recruit unit tokens."
 */
export const RecruitTheVanguard: CardDefinition = {
  entityId: "Recruit the Vanguard::Spell",
  name: "Recruit the Vanguard",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 6, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["token-create", "action-timing"],
  supportNotes: [],
  ruleBasis:
    "ogs-015-024; '[Action] Play four 1 [M] Recruit unit tokens.'; rules " +
    "159.2.a/308.1.a (Action timing), 355.2/440.2.c (each token's play location), " +
    "182/183/440.4.a, 187.1 (1 Might Recruit token, Recruit tag), 143.4.",
  resolve: ctx => playUnitTokenBatch(ctx, "Recruit::base", 4),
};

/**
 * Up from the Deep — ven-100-166. Spell (Chaos), 3 Energy.
 * "Play two 1 [M] Tentacle unit tokens from Bilgewater. [Flow] [3]"
 *
 * The Flow cost is registered in the shared `flow.ts` table (the seam the
 * engine reads for a trash play), so the whole printed text is wired.
 */
export const UpFromTheDeep: CardDefinition = {
  entityId: "Up from the Deep::Spell",
  name: "Up from the Deep",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 3, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["token-create", "flow", "default-timing"],
  supportNotes: [],
  ruleBasis:
    "ven-100-166; 'Play two 1 [M] Tentacle unit tokens from Bilgewater. " +
    "[Flow] [3]'; rules 310.1.a (default timing), 829 (Flow cost / play from " +
    "trash), 440.1/440.2 (created directly into Base), 182/183/440.4.a, 187.10 " +
    "(1 Might Tentacle, Bilgewater tag), 143.4.",
  resolve: (ctx) => {
    const tokens: CardInstance[] = [];
    for (let i = 0; i < 2; i++) {
      tokens.push(
        playCreatedUnitToken(ctx.state, {
          tokenEntityId: TENTACLE_TOKEN,
          controllerId: ctx.item.controllerId,
          location: "base",
        }),
      );
    }
    ctx.log(
      `Up from the Deep: created ${tokens.length} Tentacle tokens at Base ` +
        `(${tokens.map((t) => t.instanceId).join(", ")})`,
    );
  },
};

/**
 * Arise — sfd-198-221. Spell (Calm/Order), 6 Energy + 1 Power.
 * "Play a 2 [M] Sand Soldier unit token for each Equipment you control. Then
 * ready two of them."
 *
 * The count is evaluated when the instruction resolves (`for-each`), each token
 * is created exhausted (143.4), and "then ready two of them" readies up to two
 * of the JUST-created tokens through the single ready primitive (416.1).
 */
export const Arise: CardDefinition = {
  entityId: "Arise::Spell",
  name: "Arise",
  cardType: "Spell",
  timing: ["default"],
  cost: {
    energy: 6,
    powerAmount: 1,
    powerDomain: "Calm",
    powerDomains: ["Calm", "Order"],
  },
  targets: [],
  requires: ["token-create", "for-each", "ready", "power-payment", "default-timing"],
  supportNotes: [],
  ruleBasis:
    "sfd-198-221; 'Play a 2 [M] Sand Soldier unit token for each Equipment you " +
    "control. Then ready two of them.'; rules 310.1.a (default timing), " +
    "359.3.d/359.3.e.2 (for each, evaluated at resolution), 440.1/440.2 (created " +
    "directly into Base), 182/183/440.4.a, 187.3 (2 Might Sand Soldier), 143.4 " +
    "(exhausted entry), 416.1 (ready one Unit).",
  resolve: (ctx) => {
    const equipment = equipmentControlledBy(ctx.state, ctx.item.controllerId).length;
    if (equipment === 0) {
      ctx.log("Arise: no Equipment controlled — no token created");
      return;
    }
    const created: CardInstance[] = [];
    for (let i = 0; i < equipment; i++) {
      created.push(
        playCreatedUnitToken(ctx.state, {
          tokenEntityId: SAND_SOLDIER_TOKEN,
          controllerId: ctx.item.controllerId,
          location: "base",
        }),
      );
    }
    ctx.log(`Arise: created ${created.length} Sand Soldier token(s) for ${equipment} Equipment`);
    for (const token of created.slice(0, 2)) {
      const readied = readyUnit(ctx.state, token.instanceId);
      ctx.log(`Arise: ${readied ? "readied" : "did not ready"} ${token.instanceId}`);
    }
  },
};

// ─── Registration entry point ───────────────────────────────

export const SpriteCall: CardDefinition = {
  entityId: "Sprite Call::Spell", name: "Sprite Call", cardType: "Spell", timing: ["action"],
  cost: { energy: 3, powerAmount: 0, powerDomain: "Mind" }, targets: [], facedownPlay: {},
  requires: ["token-create", "action-timing"], supportNotes: [],
  ruleBasis: "core-20261009 ogn-094-298 / 184.1, 187.2, 440.2.c, 811.1.d.5, 816",
  resolve: ctx => playUnitTokenBatch(ctx, SPRITE_READY_SPEC, 1),
};

const R78_TOKEN_DEFINITIONS: readonly CardDefinition[] = [
  CarrionDredger,
  TrevorSnoozebottom,
  SpriteQueen,
  WalkingRoost,
  SpriteBurst,
  SpriteCall,
  RecruitTheVanguard,
  UpFromTheDeep,
  Arise,
];

/** Printed Flow cost of Up from the Deep (829): [3] Energy, no Power. */
const UP_FROM_THE_DEEP_FLOW_COST = {
  energy: 3,
  powerAmount: 0,
  powerDomain: "Chaos",
} as const;

/**
 * Register the R78 Token definitions. Idempotent: the integration owner
 * may call it from the card barrel without risking a double registration.
 * Deliberately NOT executed at import time.
 */
export function registerR78Tokens(): void {
  for (const def of R78_TOKEN_DEFINITIONS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
  if (!hasFlowCost(UpFromTheDeep.entityId)) {
    registerFlowCost(UpFromTheDeep.entityId, { ...UP_FROM_THE_DEEP_FLOW_COST });
  }
}

export const R78_TOKEN_ENTITY_IDS: readonly string[] = R78_TOKEN_DEFINITIONS.map(
  (def) => def.entityId,
);
