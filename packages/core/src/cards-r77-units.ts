/**
 *
 * Eight REAL Unit rules entities from the pinned 2026-09-09 snapshot. Each
 * card's entire printed text is covered by mechanisms already registered in
 * `mechanics.ts::IMPLEMENTED_MECHANICS`; no engine file is touched here.
 *
 * Shared effect shapes (the reason these cards were chosen together):
 *  - "When you play me, play a <Might> <variety> token here." → ONE helper
 *    (`playTokensHere`) over `actions.ts::playCreatedUnitToken`.
 *  - "When you play me, gain N XP." → the existing `addXpEffect` primitive.
 *  - Passive combat keywords ([Tank] / [Ganking]) and the entry-state
 *    replacement "I enter ready." → existing `tank.ts` / `effects.ts::
 *    hasKeyword` / `CardDefinition.entersReady` paths.
 *
 * Rule references (Core Rules 2026-10-09):
 *  - 383.4.a / 383.4.a.2  "When you play me" Play Effect (played event).
 *  - 441.1-440.5          Creating is the act of producing a new Game Object;
 *                         the effect names its location ("Create [X] at [Y]");
 *                         440.4 — the creating player owns it. // RULE-DELETED-IN-1.5: 待语义复核
 *  - 143.4 / 184.1        a Unit enters the Board exhausted; the creating
 *                         effect may state a different entry state.
 *  - 187.1 / 187.3 / 187.7 Recruit / Sand Soldier / Bird token bodies.
 *  - 815.1 [Tank], 810 [Ganking], 143.4 "I enter ready.", 728/730.1 XP.
 */

import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { hereLocation } from "./cards-token.js";
import { addXpEffect } from "./effects.js";
import { countUnitsOnBoard } from "./counts.js";
import { playCreatedUnitToken } from "./actions.js";
import { drawWithBurnOut } from "./burnout.js";
import { channelRunes } from "./resources.js";

// ─── Shared effect helpers ──────────────────────────────────

/** 441.1-440.5: create `count` copies of one Unit-token variety at "here". */
function playTokensHere(
  ctx: ResolveContext,
  tokenEntityId: string,
  count: number,
  label: string,
): void {
  const location = hereLocation(ctx.state, ctx.item.instanceId, label);
  if (location === undefined) return;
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

// ─── Token-creating Units ───────────────────────────────────

/**
 * Faithful Manufactor — ogn-211-298. Unit (Order), 3 Energy, 2 Might.
 * "When you play me, play a 1 [M] Recruit unit token here."
 */
export const FaithfulManufactor: CardDefinition = {
  entityId: "Faithful Manufactor::Unit",
  name: "Faithful Manufactor",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "ogn-211-298; 'When you play me, play a 1 [M] Recruit unit token here.'; " +
    "rules 383.4.a/383.4.a.2 (played), 441.1-440.5 (Creating: the effect " +
    "names the location, 440.4 owner = creating player), 143.4 (Unit entry " +
    "state exhausted), 187.1 (1 Might Recruit token).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      resolve: (ctx) => {
        playTokensHere(ctx, "Recruit 271 Buff::Unit", 1, "Faithful Manufactor");
      },
      ruleBasis:
        "ogn-211-298 — 'When you play me, play a 1 [M] Recruit unit token " +
        "here.' (383.4.a/383.4.a.2, 440.1/440.2, 187.1)",
    },
  ],
};

/**
 * Royal Guard — sfd-157-221. Unit (Order), 4 Energy, 2 Might.
 * "When you play me, play a 2 [M] Sand Soldier unit token here."
 */
export const RoyalGuard: CardDefinition = {
  entityId: "Royal Guard::Unit",
  name: "Royal Guard",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "sfd-157-221; 'When you play me, play a 2 [M] Sand Soldier unit token " +
    "here.'; rules 383.4.a/383.4.a.2, 441.1-440.5 (Creating / location / " +
    "owner), 143.4 (exhausted entry), 187.3 (2 Might Sand Soldier token).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      resolve: (ctx) => {
        playTokensHere(ctx, "Sand Soldier::Unit", 1, "Royal Guard");
      },
      ruleBasis:
        "sfd-157-221 — 'When you play me, play a 2 [M] Sand Soldier unit " +
        "token here.' (383.4.a/383.4.a.2, 440.1/440.2, 187.3)",
    },
  ],
};

/**
 * Frisky Hunter — unl-033-219. Unit (Calm), 4 Energy, 3 Might.
 * "When you play me, play a 1 [M] Bird unit token with [Deflect] here."
 */
export const FriskyHunter: CardDefinition = {
  entityId: "Frisky Hunter::Unit",
  name: "Frisky Hunter",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "token-create", "deflect"],
  supportNotes: [],
  ruleBasis:
    "unl-033-219; 'When you play me, play a 1 [M] Bird unit token with " +
    "[Deflect] here.'; rules 383.4.a/383.4.a.2, 441.1-440.5 (Creating / " +
    "owner), 143.4 (exhausted entry), 187.7 (1 Might Bird token with " +
    "Deflect), 809 (Deflect).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      resolve: (ctx) => {
        playTokensHere(ctx, "Bird::Unit", 1, "Frisky Hunter");
      },
      ruleBasis:
        "unl-033-219 — 'When you play me, play a 1 [M] Bird unit token with " +
        "[Deflect] here.' (383.4.a/383.4.a.2, 440.1/440.2, 187.7, 809)",
    },
  ],
};

// ─── Play-effect Units (XP / draw) ──────────────────────────

/**
 * Demacian Diplomat — unl-092-219. Unit (Body), 2 Energy, 2 Might.
 * "When you play me, gain 1 XP."
 */
export const DemacianDiplomat: CardDefinition = {
  entityId: "Demacian Diplomat::Unit",
  name: "Demacian Diplomat",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "xp"],
  supportNotes: [],
  ruleBasis:
    "unl-092-219; 'When you play me, gain 1 XP.'; rules 383.4.a/383.4.a.2 " +
    "(played), 728/729/730.1 (XP is a player resource; gaining XP increases " +
    "the marked value), 340.1 (ordinary FEPR resolution).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      resolve: (ctx) => {
        addXpEffect(ctx.state, ctx.item.controllerId, 1);
        ctx.log(`Demacian Diplomat: player ${ctx.item.controllerId} gained 1 XP`);
      },
      ruleBasis:
        "unl-092-219 — 'When you play me, gain 1 XP.' (383.4.a/383.4.a.2, " +
        "728/730.1)",
    },
  ],
};

/**
 * Scrutinizing Sergeant — unl-157-219. Unit (Order), 6 Energy, 6 Might.
 * "When you play me, gain 1 XP for each friendly unit."
 *
 * The Play Effect resolves after the source is on the Board, so the source
 * counts itself: "each friendly unit" is every Unit controlled by the effect's
 * controller at resolution (both Bases and Battlefields).
 */
export const ScrutinizingSergeant: CardDefinition = {
  entityId: "Scrutinizing Sergeant::Unit",
  name: "Scrutinizing Sergeant",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "xp", "for-each"],
  supportNotes: [],
  ruleBasis:
    "unl-157-219; 'When you play me, gain 1 XP for each friendly unit.'; " +
    "rules 383.4.a/383.4.a.2, 359.3.d/359.3.e.2 (for each), 728/729/730.1 (XP), " +
    "148.2/355.9.a.1 (a unit is a Board object).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      resolve: (ctx) => {
        const controller = ctx.item.controllerId;
        const friendly = countUnitsOnBoard(
          ctx.state,
          (unit) => unit.controllerId === controller,
        );
        addXpEffect(ctx.state, controller, friendly);
        ctx.log(
          `Scrutinizing Sergeant: player ${controller} gained ${friendly} XP ` +
            `for ${friendly} friendly unit(s)`,
        );
      },
      ruleBasis:
        "unl-157-219 — 'When you play me, gain 1 XP for each friendly unit.' " +
        "(383.4.a/383.4.a.2, 359.3.d/359.3.e.2, 728/730.1)",
    },
  ],
};

/**
 * Lecturing Yordle — ogn-087-298. Unit (Mind), 3 Energy, 2 Might.
 * "[Tank] When you play me, draw 1."
 */
export const LecturingYordle: CardDefinition = {
  entityId: "Lecturing Yordle::Unit",
  name: "Lecturing Yordle",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "draw", "tank"],
  supportNotes: [],
  ruleBasis:
    "ogn-087-298; '[Tank] When you play me, draw 1.'; rules 815.1 (Tank), " +
    "383.4.a/383.4.a.2 (played), 315.4/431 (draw with Burn Out handling).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      resolve: (ctx) => {
        drawWithBurnOut(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log(`Lecturing Yordle: player ${ctx.item.controllerId} drew 1`);
      },
      ruleBasis:
        "ogn-087-298 — 'When you play me, draw 1.' (383.4.a/383.4.a.2, " +
        "315.4, 431)",
    },
  ],
};

// ─── Passive keyword / entry-state Units ────────────────────

/**
 * Stormclaw Ursine — ogn-137-298. Unit (Body), 7 Energy, 6 Might.
 * "[Tank] When you play me, channel 1 rune exhausted."
 */
export const StormclawUrsine: CardDefinition = {
  entityId: "Stormclaw Ursine::Unit",
  name: "Stormclaw Ursine",
  cardType: "Unit",
  cost: { energy: 7, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "channel-rune", "tank"],
  supportNotes: [],
  ruleBasis:
    "ogn-137-298; '[Tank] When you play me, channel 1 rune exhausted.'; " +
    "rules 815.1 (Tank), 383.4.a/383.4.a.2 (played), 431.1/431.2 (channel), " +
    "431.2.a (the rune arrives exhausted), 143.4 (normal entry).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      resolve: (ctx) => {
        const channeled = channelRunes(
          ctx.state, ctx.item.controllerId,
          1,
          { arriveExhausted: true },
        );
        ctx.log(
          `Stormclaw Ursine: player ${ctx.item.controllerId} channeled ` +
            `${channeled.length} rune(s) exhausted`,
        );
      },
      ruleBasis:
        "ogn-137-298 — 'When you play me, channel 1 rune exhausted.' " +
        "(383.4.a/383.4.a.2, 431.1/431.2, 431.2.a)",
    },
  ],
};

/**
 * Master Yi Honed — ogs-009-024 / opp-009-024. Unit (Body), 7 Energy +
 * 1 Body Power, 6 Might.
 * "[Ganking] I enter ready."
 */
export const MasterYiHoned: CardDefinition = {
  entityId: "Master Yi Honed::Unit",
  name: "Master Yi Honed",
  cardType: "Unit",
  cost: { energy: 7, powerAmount: 1, powerDomain: "Body" },
  entersReady: true,
  targets: [],
  requires: ["ganking"],
  supportNotes: [],
  ruleBasis:
    "ogs-009-024 / opp-009-024; '[Ganking] I enter ready.'; rules 810 " +
    "(Ganking), 143.4 (entry-state replacement: enters ready instead of " +
    "exhausted), 131.2/131.3 (7 Energy + 1 Body Power).",
  resolve: () => {},
};

// ─── Registration entry point ───────────────────────────────

const R77_UNIT_DEFINITIONS: readonly CardDefinition[] = [
  FaithfulManufactor,
  RoyalGuard,
  FriskyHunter,
  DemacianDiplomat,
  ScrutinizingSergeant,
  LecturingYordle,
  StormclawUrsine,
  MasterYiHoned,
];

/**
 * Register the eight R77 Unit definitions. Idempotent: the integration owner
 * may call it from the card barrel without risking a double registration.
 */
export function registerR77Units(): void {
  for (const def of R77_UNIT_DEFINITIONS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
}

export const R77_UNIT_ENTITY_IDS: readonly string[] = R77_UNIT_DEFINITIONS.map(
  (def) => def.entityId,
);
