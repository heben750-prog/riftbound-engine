/**
 *
 * PURE module: importing it registers nothing. `cards-real.ts` calls
 * `registerR85Batch25GlobalDefinitions()` next to the batch 17–24 calls.
 *
 * (printings ven-024-166, ogn-119-298, ogn-125-298, sfd-121-221, ven-002-166,
 * unl-109-219, ogn-026-298, sfd-081-221, rad-055-167, sfd-123-221), never from
 * the brief:
 *  - Ahri Inquisitive and Corrupt Enforcer each print 1 Power; the brief omits
 *    the Power component ("3E Mind" / "3E Chaos").
 *  - Brynhir Thundersong is Might 5 (the brief does not state Might).
 *
 * Engine helpers reused (no new GameState field):
 *  - `keyword-grant-expression.ts::installStaticKeywordGrant` for Bilgewater Bully
 *    ("While I'm buffed, I have [Ganking]") — live condition, no bookkeeping.
 *  - `buffs.ts::hasBuff` as that condition.
 *  - `tokens.ts::createGearToken("Gold::Gear")` — 187.5 exhausted entry.
 *  - `burn.ts::burnCards` — [Burn 1] is a mill (432.1).
 *  - `effects.ts::addXpEffect` + `activated.ts::costXp` for Blood Rose.
 *  - `discard.ts::beginDiscard` for Corrupt Enforcer's Move trigger.
 *
 * RAD-only exception: Clanging Sentry (rad-055-167) is defined here but is
 * registered only by the explicit `registerClangingSentryRad()` opt-in (the
 * Durand Memorial precedent). Keeping it out of the default registry is what
 * report, which lists the card as unregistered.
 *
 * The `defend` trigger is widened for a UNIT source (previously Battlefield
 * only) in `triggers.ts::conditionFulfilled`, which is what lets Ahri
 * Inquisitive's "When I attack or defend" fire on defence.
 *
 */
import type { CardDefinition, ResolveContext, TriggerTargetSpec } from "./carddefs.js";
import type { ActivatedAbilitySpec } from "./activated.js";
import type { GameState, PlayerId } from "./types.js";
import { prohibitCardPlaysThisTurn } from "./play-lock.js";
import { hasCardDefinition } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { installStaticKeywordGrant } from "./keyword-grant-expression.js";
import { burnCards } from "./burn.js";
import { beginDiscard, DiscardPauseSignal } from "./discard.js";
import {
  addXpEffect,
  effectiveMight,
  findUnit,
  modifyMight,
  readyUnit,
} from "./effects.js";
import { parsePlayerTarget } from "./target-selection.js";
import { playGearToken } from "./actions.js";
import { withResolutionOption } from "./sequential-choice.js";
import { COMBAT_END_TRIGGER_WHEN, CARD_PLAYED_TRIGGER_WHEN } from "./triggers.js";
// KEEP THIS IMPORT LAST. vitest's SSR transform numbers imports by position (`__vite_ssr_import_N__`),
// and compiled-execution.ts hashes handler source text via Function#toString. Inserting an import above
// the others renumbers every later import, which changes the definitionHash of unrelated cards.
import { opponentOf } from "./opponent-move.js";
import { isUnitInstance } from "./unit-type.js";
import { registerBclassSource } from "./cards-bclass-bind.js";
import { captureBoardTarget, resolveBoardTarget } from "./board-target.js";

// ─── Shared helpers ─────────────────────────────────────────

/** A face-up Unit on the Board (Base or Battlefield) — 355.9.a.1. */
function boardUnit(state: GameState, instanceId: string) {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/** "an enemy unit here" — see cards-r85-batch18 for the same shape. */
const enemyUnitHere: TriggerTargetSpec = {
  description: "an enemy unit here",
  countMin: 1,
  countMax: 1,
  sourceZones: ["battlefield"],
  scopeToSourceBattlefield: true,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId !== controllerId;
  },
};

/** "choose a player": exactly one player, any player (355.7). */
const chooseAPlayer: TriggerTargetSpec = {
  targetKind: "player",
  description: "choose a player",
  countMin: 1,
  countMax: 1,
  isValid: (state, target) => parsePlayerTarget(target, state.players.length) !== undefined,
};

/** Activated resolution fallback: read the target off the Chain item. */
function activatedTargetFromChain(state: GameState, instanceId: string): string | undefined {
  const item = [...state.chain]
    .reverse()
    .find(
      (candidate) =>
        candidate.instanceId === instanceId &&
        candidate.itemType === "activatedAbility",
    );
  return item?.targetInstanceIds[0];
}

/** "-2 Might this turn, to a minimum of 1" (143.2.c + the minimum-1 clamp). */
function reduceMightToMinimumOne(
  state: GameState,
  instanceId: string,
  amount: number,
  sourceEntityId: string,
  sourceInstanceId: string,
  controllerId: PlayerId,
): number {
  const unit = boardUnit(state, instanceId);
  const source = boardUnit(state, sourceInstanceId);
  // 359.3.e.2 / 359.3.e.5: "an enemy unit here" must still be legal at resolution.
  if (unit === undefined || unit.controllerId === controllerId || unit.zone !== "battlefield" ||
      source?.zone !== "battlefield" || source.battlefieldIndex === undefined ||
      unit.battlefieldIndex !== source.battlefieldIndex) return 0;
  const reduction = Math.min(amount, Math.max(0, effectiveMight(state, unit) - 1));
  if (reduction > 0) {
    modifyMight(state, instanceId, -reduction, "untilEndOfTurn", sourceEntityId, sourceInstanceId, 1);
  }
  return reduction;
}

// ─── 1. Affectionate Poro (ven-024-166) ────────────────────

export const AFFECTIONATE_PORO_ENTITY_ID = "Affectionate Poro::Unit";

export const AffectionatePoro: CardDefinition = {
  entityId: AFFECTIONATE_PORO_ENTITY_ID,
  name: "Affectionate Poro",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "draw"],
  supportNotes: [],
  triggeredAbilities: [{ when: COMBAT_END_TRIGGER_WHEN, ruleBasis: "ven-024-166 / 468.7, 431",
    condition: (state, source) => source.lastDamagedTurn !== state.turnCount,
    effects: [{ op: "draw", count: 1 }], }],
  ruleBasis:
    "ven-024-166; 'When a combat that I was in ends, if I haven't been dealt " +
    "damage this turn, draw 1.' — 383.2.c.1 / 442.2 (combat-end participant), " +
    "468.7 (combat end), 466.1.a.1 (cleanup heals damage, so `damage` cannot " +
    "answer 'dealt damage this turn'), 431 (draw).",
  resolve: () => {},
};

// ─── 2. Ahri Inquisitive (ogn-119-298) ─────────────────────

export const AHRI_INQUISITIVE_ENTITY_ID = "Ahri Inquisitive::Unit";
/** Printed "-2 Might this turn, to a minimum of 1". */
export const AHRI_MIGHT_REDUCTION = 2;

/**
 * 好奇的阿狸 — Unit, 3 Energy + 1 Mind Power, Might 3.
 *   "When I attack or defend, give an enemy unit here -2 Might this turn, to a
 *    minimum of 1 Might."
 *
 * 383.4.e.2 (Attacker designation → `attacked`) and 383.4.e (defender
 * designation → `defend`). The `defend` shape was Battlefield-only; the
 * condition now also accepts a UNIT source sitting at the defended
 * Battlefield and controlled by the defending player. 355.10.a scopes "here"
 * to the source's Battlefield. 359.3.e.4–5 requires the elected Board object
 * to survive until resolution. The reduction is the same minimum-1 clamp as
 * Orb of Regret (143.2.c / 317.2.c).
 */
export const AhriInquisitive: CardDefinition = {
  entityId: AHRI_INQUISITIVE_ENTITY_ID,
  name: "Ahri Inquisitive",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "targeting", "temporary-modifier", "turn-expiration", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-119-298; 'When I attack or defend, give an enemy unit here -2 Might " +
    "this turn, to a minimum of 1 Might.' — 383.4.e.2 (attack), 383.4.e " +
    "(defend), 355.10.a ('here'), 359.3.e.4–5 (elected Board object), 143.2.c/317.2.c (this turn + minimum-1 " +
    "clamp), triggers.ts::conditionFulfilled 'defend' Unit branch.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "attacked",
      targets: [enemyUnitHere],
      onFinalize: captureBoardTarget,
      ruleBasis:
        "ogn-119-298 — 'When I attack ... give an enemy unit here -2 Might this " +
        "turn, to a minimum of 1 Might.' (383.4.e.2, 355.10.a, 143.2.c)",
      resolve: (ctx: ResolveContext) => {
        const targetId = resolveBoardTarget(ctx.state, ctx.item)?.instanceId;
        const reduction = targetId === undefined
          ? 0
          : reduceMightToMinimumOne(
              ctx.state,
              targetId,
              AHRI_MIGHT_REDUCTION,
              AHRI_INQUISITIVE_ENTITY_ID,
              ctx.item.instanceId,
              ctx.item.controllerId,
            );
        ctx.log(`Ahri Inquisitive: attack — ${reduction} Might removed (minimum 1; 143.2.c)`);
      },
    },
    {
      when: "defend",
      targets: [enemyUnitHere],
      onFinalize: captureBoardTarget,
      ruleBasis:
        "ogn-119-298 — 'When I ... defend, give an enemy unit here -2 Might " +
        "this turn, to a minimum of 1 Might.' (383.4.e, 355.10.a, 143.2.c)",
      resolve: (ctx: ResolveContext) => {
        const targetId = resolveBoardTarget(ctx.state, ctx.item)?.instanceId;
        const reduction = targetId === undefined
          ? 0
          : reduceMightToMinimumOne(
              ctx.state,
              targetId,
              AHRI_MIGHT_REDUCTION,
              AHRI_INQUISITIVE_ENTITY_ID,
              ctx.item.instanceId,
              ctx.item.controllerId,
            );
        ctx.log(`Ahri Inquisitive: defend — ${reduction} Might removed (minimum 1; 143.2.c)`);
      },
    },
  ],
};

// ─── 3. Bilgewater Bully (ogn-125-298) ─────────────────────

export const BILGEWATER_BULLY_ENTITY_ID = "Bilgewater Bully::Unit";

/**
 * 比尔吉沃特恶霸 — Unit, 6 Energy (Body), Might 6.
 *   "While I'm buffed, I have [Ganking]."
 *
 * A continuous static ability evaluated on every keyword read. `hasBuff`
 * (427.1.b [Buff] resource) is the live condition, so gaining/spending the
 * buff changes Ganking with no cached state (801.3, 810 / 144.4.c).
 */
export const BilgewaterBully: CardDefinition = {
  entityId: BILGEWATER_BULLY_ENTITY_ID,
  name: "Bilgewater Bully",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["buff", "ganking", "continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "ogn-125-298; 'While I'm buffed, I have [Ganking].' — 427.1.b ([Buff] " +
    "resource), 801.3 (continuous static ability), 810/144.4.c (Ganking), " +
    "keyword-grant-expression.ts::installStaticKeywordGrant + buffs.ts::hasBuff.",
  resolve: () => {},
};

// ─── 4. Black Market Broker (sfd-121-221) ──────────────────

export const BLACK_MARKET_BROKER_ENTITY_ID = "Black Market Broker::Unit";

/**
 * 黑市经纪人 — Unit, 3 Energy (Chaos), Might 3.
 *   "When you play a card from face down, play a Gold gear token exhausted."
 *
 * The generic `cardPlayed` event carries `fromFacedown` (811.1.b/811.1.c.3);
 * the source-other condition only keeps plays by this source's controller
 * (383.2.a.1 "you"). The token is created directly into Base and enters
 * exhausted (440.1/440.2, 187.5).
 */
export const BlackMarketBroker: CardDefinition = {
  entityId: BLACK_MARKET_BROKER_ENTITY_ID,
  name: "Black Market Broker",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "sfd-121-221; 'When you play a card from face down, play a Gold gear token " +
    "exhausted.' — 383.2.a.1 ('you'), 811.1.b/811.1.c.3 (play from face down), " +
    "440.1/440.2 (Gold gear token into Base), 187.5 (exhausted entry).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: CARD_PLAYED_TRIGGER_WHEN,
      condition: (_state, source, event) =>
        event?.kind === "cardPlayed" &&
        event.fromFacedown === true &&
        event.playerId === source.controllerId,
      ruleBasis:
        "sfd-121-221 — 'When you play a card from face down, play a Gold gear " +
        "token exhausted.' (383.2.a.1, 811.1.c.3, 187.5)",
      resolve: (ctx: ResolveContext) => {
        const token = playGearToken(ctx.state, {
          tokenEntityId: "Gold::Gear",
          controllerId: ctx.item.controllerId,
          location: "base",
        });
        ctx.log(
          `Black Market Broker: card played from face down — Gold gear token ` +
            `${token.instanceId} created exhausted (187.5)`,
        );
      },
    },
  ],
};

// ─── 5. Blade Twirler (ven-002-166) ────────────────────────

export const BLADE_TWIRLER_ENTITY_ID = "Blade Twirler::Unit";

/**
 * 舞刃者 — Unit, 4 Energy (Fury), Might 4.
 *   "The first time I move each turn, choose a player. They [Burn 1]."
 *
 * 383.1 ("When I move", one completed Move event) + 383.3.e.1
 * (`onceEachTurn`, the shared performance ledger). The chosen player is a
 * player target (355.7) and burns the top card of their own Main Deck (432.1).
 */
export const BladeTwirler: CardDefinition = {
  entityId: BLADE_TWIRLER_ENTITY_ID,
  name: "Blade Twirler",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["triggered-ability", "targeting", "burn"],
  supportNotes: [],
  ruleBasis:
    "ven-002-166; 'The first time I move each turn, choose a player. They " +
    "[Burn 1].' — 383.1 (moved), 383.3.e.1 (once each turn), 355.7 (player " +
    "target), 432.1 ([Burn] = mill).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "moved",
      onceEachTurn: true,
      targets: [chooseAPlayer],
      ruleBasis:
        "ven-002-166 — 'The first time I move each turn, choose a player. They " +
        "[Burn 1].' (383.1, 383.3.e.1, 355.7, 432.1)",
      resolve: (ctx: ResolveContext) => {
        const chosen = parsePlayerTarget(
          ctx.item.targetInstanceIds[0] ?? "",
          ctx.state.players.length,
        );
        if (chosen === undefined) {
          throw new Error("Blade Twirler: no chosen player on the chain item (rule 355.7)");
        }
        const burned = burnCards(ctx.state, chosen.playerId, 1, ctx.rng);
        ctx.log(
          `Blade Twirler: first move this turn — player ${chosen.playerId} ` +
            `burned ${burned} card(s) (432.1)`,
        );
      },
    },
  ],
};

// ─── 6. Blood Rose (unl-109-219) ───────────────────────────

export const BLOOD_ROSE_ENTITY_ID = "Blood Rose::Gear";
export const BLOOD_ROSE_XP_GAIN = 1;
export const BLOOD_ROSE_READY_XP_COST = 3;

/**
 * 血玫瑰 — Gear, 1 Energy (Body).
 *   "When you play a unit, you may pay [1] to gain 1 XP.
 *    Spend 3 XP, [T]: Ready a unit."
 *
 * The first clause is a triggered ability with an optional base cost
 * (403.1.b.1/405.1): paying [1] gains 1 XP (730.1). The second is an activated
 * ability whose XP is paid by the activation resolver (204.1.b/730.2) and whose
 * [T] is `costExhaust` (143.3); the effect readies one Unit (416.1).
 */
export const BloodRose: CardDefinition = {
  entityId: BLOOD_ROSE_ENTITY_ID,
  name: "Blood Rose",
  cardType: "Gear",
  cost: { energy: 1, powerAmount: 0, powerDomain: "Body" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Body" },
    equippable: false,
  },
  targets: [],
  requires: ["gear", "triggered-ability", "xp", "exhaust", "ready"],
  supportNotes: [],
  ruleBasis:
    "unl-109-219; 'When you play a unit, you may pay [1] to gain 1 XP.' " +
    "(383.4.a, 403.1.b.1/405.1 optional ability cost, 730.1 XP); " +
    "'Spend 3 XP, [T]: Ready a unit.' (377.1/377.3 activated ability, " +
    "204.1.b/730.2 XP cost, 143.3 Exhaust cost, 416.1 Ready).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: CARD_PLAYED_TRIGGER_WHEN,
      includesTokenPlays: true,
      condition: (_state, source, event) =>
        event?.kind === "cardPlayed" &&
        event.cardType === "Unit" &&
        event.playerId === source.controllerId,
      cost: { energy: 1, powerAmount: 0, powerDomain: "Colorless" },
      ruleBasis:
        "unl-109-219 — 'When you play a unit, you may pay [1] to gain 1 XP.' " +
        "(383.4.a, 403.1.b.1/405.1, 730.1)",
      resolve: (ctx: ResolveContext) => {
        addXpEffect(ctx.state, ctx.item.controllerId, BLOOD_ROSE_XP_GAIN);
        ctx.log(
          `Blood Rose: paid [1] — controller ${ctx.item.controllerId} gains ` +
            `${BLOOD_ROSE_XP_GAIN} XP (730.1)`,
        );
      },
    },
  ],
};

/** "Spend 3 XP, [T]: Ready a unit." — activated ability (377.1). */
export const BLOOD_ROSE_ACTIVATION: ActivatedAbilitySpec = {
  costXp: BLOOD_ROSE_READY_XP_COST,
  costExhaust: true,
  targets: [{ kind: "unit", scope: "any", location: "board" }],
  effectText: "Spend 3 XP, [E]: Ready a unit.",
  resolve: (ctx) => {
    const targetId = ctx.targetInstanceIds?.[0] ?? activatedTargetFromChain(ctx.state, ctx.instanceId);
    const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
    if (target === undefined) {
      ctx.log("Blood Rose: target mistargeted — Ready has no object (359.3.e.5)");
      return;
    }
    const readied = readyUnit(ctx.state, target.instanceId);
    ctx.log(
      `Blood Rose: spent ${BLOOD_ROSE_READY_XP_COST} XP — ` +
        `${readied ? `readied ${target.instanceId}` : `${target.instanceId} was already ready`} (416.1)`,
    );
  },
};

// ─── 7. Brynhir Thundersong (ogn-026-298) ──────────────────

export const BRYNHIR_THUNDERSONG_ENTITY_ID = "Brynhir Thundersong::Unit";

/**
 * 雷鸣者布林希尔 — Unit, 6 Energy (Fury), Might 5.
 *   "When you play me, opponents can't play cards this turn."
 *
 * FULL. The play trigger (383.4.a.1) sets `state.cantPlayCardsThisTurn[opponent]`; while that
 * record is set, validateAction rejects every play-a-card action of the opponent and
 * getLegalActions omits them (play-lock.ts::cardPlayLockedFor). Hide, Move, Equip, activated
 * abilities and concede are unaffected (only "play a card" is prohibited). The record is deleted
 * at end of turn (317.2.c, turn.ts), so the lock lasts exactly this turn.
 */
export const BrynhirThundersong: CardDefinition = {
  entityId: BRYNHIR_THUNDERSONG_ENTITY_ID,
  name: "Brynhir Thundersong",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["triggered-ability"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ogn-026-298 'When you play me, opponents can't play cards this turn.' — 383.4.a.1 (play " +
    "trigger), 383.3.a (the opponent is the other player), 317.2.c (lock ends with the turn); enforced by " +
    "actions.ts::validateAction + getLegalActionsWithDiagnostics via state.cantPlayCardsThisTurn.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "core-20261009: ogn-026-298 — 'When you play me, opponents can't play cards this turn.' (383.4.a.1, 317.2.c)",
      resolve: (ctx: ResolveContext) => {
        const opponent = opponentOf(ctx.item.controllerId);
        prohibitCardPlaysThisTurn(ctx.state, opponent);
        ctx.log(`Brynhir Thundersong: player ${opponent} can't play cards this turn (317.2.c)`);
      },
    },
  ],
};

// ─── 8. Card Sharp (sfd-081-221) ───────────────────────────

export const CARD_SHARP_ENTITY_ID = "Card Sharp::Unit";

/**
 * 老千 — Unit, 3 Energy (Mind), Might 3.
 *   "When you play me, you and each opponent may play a Gold gear token
 *    exhausted. For each opponent who did, you play a Gold gear token
 *    exhausted."
 */
export const CardSharp: CardDefinition = {
  entityId: CARD_SHARP_ENTITY_ID,
  name: "Card Sharp",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "sfd-081-221; 'When you play me, you and each opponent may play a Gold " +
    "gear token exhausted. For each opponent who did, you play a Gold gear " +
    "token exhausted.' — 383.4.a.1 (play trigger), 383.3.a ('may'), " +
    "440.1/440.2 + 187.5 (Gold token, Base, exhausted).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
        ruleBasis: "sfd-081-221 / 383.4.a.1, 383.3.a, 187.5",
        resolve: ({ state, item }) => {
          const controller = item.controllerId;
          const opponent = opponentOf(controller);
          const gold = (player: PlayerId) => playGearToken(state, {
            tokenEntityId: "Gold::Gear", controllerId: player, location: "base", ready: false,
          });
          if (item.resumeInstruction === undefined) {
            withResolutionOption(state, item, controller, ["play", "decline"], option => {
              if (option === "play") gold(controller);
              item.resumeInstruction = 1;
            });
            if (state.pendingSequentialChoice) return;
          }
          withResolutionOption(state, item, opponent, ["play", "decline"], option => {
            if (option === "play") {
              gold(opponent);
              gold(controller);
            }
            delete item.resumeInstruction;
          });
      },
    },
  ],
};

// ─── 9. Clanging Sentry (rad-055-167) ──────────────────────

export const CLANGING_SENTRY_ENTITY_ID = "Clanging Sentry::Unit";

/**
 * 铿锵哨兵 — Unit, 3 Energy (Mind), Might 2.
 *   "Your Mechs have [Disarm]."
 *
 * PARTIAL. A "your <tag> have <keyword>" aura needs a way to recognise Mechs;
 * the pinned CardLookup omits printed Tags, so the only Mech identity in the
 * engine is the token tag plus a hand-maintained entity-id list (the same gap
 * recorded for Forecaster's "Your Mechs have [Vision]"). `disarmValue` also
 * has no cross-Unit aura input. Not registered rather than approximated.
 */
export const ClangingSentry: CardDefinition = {
  entityId: CLANGING_SENTRY_ENTITY_ID,
  name: "Clanging Sentry",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["continuous-effect", "disarm"],
  supportNotes: ["mech-keyword-aura-not-implemented"],
  ruleBasis:
    "rad-055-167; 'Your Mechs have [Disarm].' — 831.1/831.1.d (Disarm), " +
    "801.3 (continuous static ability); printed Mech Tags are absent from " +
    "CardLookup and disarm.ts has no aura input.",
  resolve: () => {},
};

// ─── 10. Corrupt Enforcer (sfd-123-221) ────────────────────

export const CORRUPT_ENFORCER_ENTITY_ID = "Corrupt Enforcer::Unit";

/**
 * 腐败执法者 — Unit, 3 Energy + 1 Chaos Power, Might 4.
 *   "When I move to a battlefield, discard 1.
 *    When I win a combat, draw 1."
 *
 * PARTIAL. The Move trigger is implemented: `movedToBattlefield` (383.1) opens
 * the Discard pause for this source's controller (423.1.a), and an empty hand
 * negates it (423.4). "When I win a combat" has no event: `resolveCombat`
 * computes `attackerWon`/`defenderWon` internally but never buffers a
 * `combatWon` TriggerEvent, so that clause is not registered.
 */
export const CorruptEnforcer: CardDefinition = {
  entityId: CORRUPT_ENFORCER_ENTITY_ID,
  name: "Corrupt Enforcer",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "discard", "draw", "power-payment"],
  supportNotes: ["win-combat-draw-not-implemented"],
  ruleBasis:
    "sfd-123-221; 'When I move to a battlefield, discard 1.' — 383.1 " +
    "(moved), 423.1.a (discard pause), 423.4 (empty hand negates). " +
    "'When I win a combat, draw 1.' — no combat-won TriggerEvent exists " +
    "(combat.ts computes the result but does not buffer it).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "movedToBattlefield",
      ruleBasis:
        "sfd-123-221 — 'When I move to a battlefield, discard 1.' " +
        "(383.1, 423.1.a, 423.4)",
      resolve: (ctx: ResolveContext) => {
        if (ctx.item.discardAnswered === true) return;
        if (beginDiscard(ctx.state, ctx.item.chainItemId, ctx.item.controllerId, 1)) {
          ctx.log(`Corrupt Enforcer: controller must discard 1 (423.1.a)`);
          throw new DiscardPauseSignal();
        }
        ctx.log("Corrupt Enforcer: empty hand — discard negated (423.4)");
      },
    },
  ],
};

// ─── Batch 25 list ─────────────────────────────────────────

/** Ten approved legacy-pool cards, registered globally by cards-real.ts. */
export const R85_BATCH25_GLOBAL_DEFINITIONS: readonly CardDefinition[] = [
  AffectionatePoro,
  AhriInquisitive,
  BilgewaterBully,
  BlackMarketBroker,
  BladeTwirler,
  BloodRose,
  BrynhirThundersong,
  CardSharp,
  ClangingSentry,
  CorruptEnforcer,
];

/**
 * Brief items deliberately NOT written in this batch, with the evidence that
 * disqualified them. Kept as data so the report and tests cite the same facts.
 */
export const R85_BATCH25_SKIPPED: readonly { entityId: string; reason: string }[] = [];

/** Idempotent global registration (definitions + activated abilities + static grants). */
export function registerR85Batch25GlobalDefinitions(): void {
  for (const def of R85_BATCH25_GLOBAL_DEFINITIONS) {
    // Clanging Sentry is RAD-only. Following the Durand Memorial precedent it
    // is NOT part of the global census: registering it here would make

    // edit) claim a registration it does not list. `registerClangingSentryRad`
    // is the explicit opt-in.
    if (def.entityId === CLANGING_SENTRY_ENTITY_ID) continue;
    if (hasCardDefinition(def.entityId)) continue;
    registerBclassSource("global", def);
  }

  // Bilgewater Bully — "While I'm buffed, I have [Ganking]."
  installStaticKeywordGrant(BILGEWATER_BULLY_ENTITY_ID, {
    keyword: "Ganking", level: 1, scope: { kind: "conditional", condition: "buffed", recipients: "self" },
  });

  // Blood Rose — "Spend 3 XP, [E]: Ready a unit."
  if (activatedAbilitiesOf(BLOOD_ROSE_ENTITY_ID).length === 0) {
    registerActivatedAbilities(BLOOD_ROSE_ENTITY_ID, [BLOOD_ROSE_ACTIVATION]);
  }
}

/**
 * RAD-only explicit opt-in for Clanging Sentry (idempotent). Writes the RAD
 * registry only. The standard RAD profile installs the printed registration.
 * This opt-in installs the partial definition with its specific support gap.
 */
export function registerClangingSentryRad(): void {
  registerBclassSource("rad", ClangingSentry);
}
