/**
 *
 * Duel-only register (Vex "or an ally" clause = N/A_DUEL_ONLY):
 *
 * PURE module: importing it registers nothing. `cards-real.ts` calls
 * `registerR85Batch27GlobalDefinitions()` next to the batch 17–26 calls.
 *
 *   Rengar Pridestalker::Legend          unl-183-219
 *   Garen Might of Demacia::Legend       (canonical OGS legend identity)
 *   Mushroom Pouch::Gear                 ogn-101-298
 *   Vex Gloomist::Legend                 unl-193-219
 *   Back Alley Bar::Battlefield          ogn-277-298
 *   Wuju Apprentice::Unit                unl-040-219
 *   Noxus Hopeful::Unit                  ogn-012-298
 *   Xerath Freed::Unit                   unl-026-219
 *   Solari Shrine::Gear                  ogn-072-298
 *   Fiora Peerless::Unit                 sfd-110-221
 *
 * Engine helpers reused (no GameState field added):
 *  - `triggers.ts` unitPlayed / played / beginningPhase / held / conquered /
 *    moved / attacked / defend / unitDied events.
 *  - `effects.ts::modifyMight` (143.2.c / 317.2.c), `drawCards` (431),
 *    `dealDamage` (418.6), `effectiveMight` (143.2).
 *  - `legion.ts::legionConditionMet` for Noxus Hopeful's [Legion] cost.
 *  - `hidden.ts::facedownCardsAt` for Mushroom Pouch.
 *
 * Two very small engine helpers are added (documented at their call sites):
 *  - `ConditionalCostReduction` gains a `"legion"` branch (Noxus Hopeful #7).
 *  - `DeathRecord.wasStunned` snapshots the Stunned status before the death
 *    reset (Solari Shrine #9).
 *
 * Solari Shrine reads the killer and Stunned status from the death event.
 */
import type {
  CardDefinition,
  ResolveContext,
  TriggerTargetSpec,
} from "./carddefs.js";
import type { GameState, CardInstance } from "./types.js";
import { hasCardDefinition, registerBattlefieldCard, registerCard } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { dealDamage, drawCards, effectiveMight, findUnit, modifyMight } from "./effects.js";
import { facedownCardsAt } from "./hidden.js";
import { huntScoreAbility } from "./cards-hunt.js";
import {
  UNIT_DIED_TRIGGER_WHEN,
  UNIT_PLAYED_TRIGGER_WHEN,
} from "./triggers.js";
import { isUnitInstance } from "./unit-type.js";
import { resolveBoardSourceUnit } from "./board-target.js";

// ─── Shared helpers ─────────────────────────────────────────

/** A face-up Unit on the Board (Base or Battlefield) — 355.9.a.1. */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/** "a unit" — either controller, on the Board (355.9.a). */
const anyBoardUnit: TriggerTargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  cardTypes: ["Unit"],
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

/** Non-hidden Units of `controllerId` at a Battlefield. */
function unitsAt(state: GameState, index: number, controllerId: number): CardInstance[] {
  return state.battlefields[index]!.units.filter(
    (unit) => !unit.hidden && unit.controllerId === controllerId && isUnitInstance(unit),
  );
}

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

/** "one on one" — exactly one non-hidden Unit on each side at the Battlefield. */
function isOneOnOne(state: GameState, index: number, controllerId: number): boolean {
  const battlefield = state.battlefields[index]!;
  const mine = unitsAt(state, index, controllerId).length;
  const theirs = battlefield.units.filter(
    (unit) => !unit.hidden && unit.controllerId !== controllerId && isUnitInstance(unit),
  ).length;
  return mine === 1 && theirs === 1;
}

// ─── 1. Rengar Pridestalker (unl-183-219) ──────────────────

export const RENGAR_PRIDESTALKER_ENTITY_ID = "Rengar Pridestalker::Legend";

/**
 * 雷恩加尔 — Legend, Body/Fury.
 *   "When you play a unit, give a unit +1 [M] this turn."
 *
 * 174.2.b / 384.2 (Legend ability from the Legend Zone), 383.4.a.1
 * (unitPlayed), 403.2/355.9 (one unit target), 143.2.c/317.2.c (+1 Might
 * until end of turn).
 */
export const RengarPridestalker: CardDefinition = {
  entityId: RENGAR_PRIDESTALKER_ENTITY_ID,
  name: "Rengar - Pridestalker",
  cardType: "Other",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["triggered-ability", "targeting", "temporary-modifier"],
  supportNotes: [],
  ruleBasis:
    "unl-183-219; 'When you play a unit, give a unit +1 [M] this turn.' — " +
    "174.2.b/384.2 (Legend Zone source), 383.4.a.1 (unitPlayed), 355.9 " +
    "(a unit target), 143.2.c/317.2.c (this turn).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: UNIT_PLAYED_TRIGGER_WHEN,
      sourceZone: "legendZone",
      targets: [anyBoardUnit],
      condition: (_state, source, event) =>
        event?.kind === "unitPlayed" && event.playerId === source.controllerId,
      ruleBasis:
        "unl-183-219 — 'When you play a unit, give a unit +1 [M] this turn.' " +
        "(174.2.b/384.2, 383.4.a.1, 355.9, 143.2.c)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        if (targetId === undefined || boardUnit(ctx.state, targetId) === undefined) {
          ctx.log("Rengar - Pridestalker: target unit left the Board — no buff (359.3.e.5)");
          return;
        }
        modifyMight(
          ctx.state,
          targetId,
          1,
          "untilEndOfTurn",
          RENGAR_PRIDESTALKER_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(
          `Rengar - Pridestalker: ${targetId} gains +1 [M] this turn (143.2.c)`,
        );
      },
    },
  ],
};

// ─── 2. Garen Might of Demacia (base opp-023-024 + Starter ogs-023-024) ─

export const GAREN_MIGHT_OF_DEMACIA_ENTITY_ID = "Garen Might of Demacia::Legend";
/** Starter printing (ogs-023-024) — its own canonical identity, not folded into the base. */
export const GAREN_MIGHT_OF_DEMACIA_STARTER_ENTITY_ID = "Garen Might of Demacia Starter::Legend";

/**
 * 盖伦 — Legend, Body/Order. Printed text (identical on both printings):
 *   "When you conquer, if you have 4+ units at that battlefield, draw 2."
 *
 * 383.2.a.1: "if you have 4+ units at that battlefield" sits immediately after
 * the Condition ("When you conquer"), so it is part of the Trigger Condition and
 * is evaluated when the conquer event is processed (trigger time, 383.2.c). It is
 * NOT an Effect condition, so the Effect does not re-check it at resolution.
 * (Contrast Jinx Loose Cannon, where "if you have one or fewer cards in your
 * hand" follows the draw and is an Effect condition checked at resolution.)
 *
 * 174.2.b/384.2 (Legend Zone source), 473.2.a/383.4.c (Conquer Score ability),
 * 431 (draw).
 *
 * One factory builds both printings so the behaviour exists exactly once; only
 * the identity and the ruleBasis text differ.
 */
function garenMightOfDemacia(
  entityId: string,
  name: string,
  cardRuleBasis: string,
  abilityRuleBasis: string,
): CardDefinition {
  return {
    entityId,
    name,
    cardType: "Other",
    cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
    targets: [],
    requires: ["triggered-ability", "draw", "battlefield-control"],
    supportNotes: [],
    ruleBasis: cardRuleBasis,
    resolve: () => {},
    triggeredAbilities: [
      {
        when: "conquered",
        sourceZone: "legendZone",
        // 383.2.a.1 — the 4+ check is part of the Condition (trigger time).
        condition: (state, source, event) =>
          event?.kind === "conquered" &&
          event.playerId === source.controllerId &&
          unitsAt(state, event.battlefieldIndex, source.controllerId).length >= 4,
        ruleBasis: abilityRuleBasis,
        // No second count here: the Effect is unconditional once the trigger exists.
        resolve: (ctx: ResolveContext) => {
          drawCards(ctx.state, ctx.item.controllerId, 2, ctx.rng);
          ctx.log(
            `${name}: conquer with 4+ units — controller ${ctx.item.controllerId} draws 2 (431)`,
          );
        },
      },
    ],
  };
}

export const GarenMightOfDemacia: CardDefinition = garenMightOfDemacia(
  GAREN_MIGHT_OF_DEMACIA_ENTITY_ID,
  "Garen - Might of Demacia",
  "OGS legend identity; 'When you conquer, if you have 4+ units at that " +
    "battlefield, draw 2.' — 174.2.b/384.2 (Legend Zone source), 473.2.a/" +
    "383.4.c (conquer), 383.2.a.1 (4+ units there), 431 (draw).",
  "OGS legend — 'When you conquer, if you have 4+ units at that " +
    "battlefield, draw 2.' (473.2.a/383.4.c, 383.2.a.1, 431)",
);

export const GarenMightOfDemaciaStarter: CardDefinition = garenMightOfDemacia(
  GAREN_MIGHT_OF_DEMACIA_STARTER_ENTITY_ID,
  "Garen - Might of Demacia (Starter)",
  "core-20261009: ogs-023-024 (Starter printing, canonical 'Garen Might of Demacia Starter::Legend'); " +
    "'When you conquer, if you have 4+ units at that battlefield, draw 2.' — " +
    "174.2.b/384.2 (Legend Zone source), 473.2.a/383.4.c (conquer), 383.2.a.1 (the " +
    "4+ units clause follows the Condition, so it is checked at trigger time), 431 (draw).",
  "core-20261009: ogs-023-024 — 'When you conquer, if you have 4+ units at that battlefield, " +
    "draw 2.' (473.2.a/383.4.c, 383.2.a.1 trigger-time Condition, 431)",
);

// ─── 3. Mushroom Pouch (ogn-101-298) ───────────────────────

export const MUSHROOM_POUCH_ENTITY_ID = "Mushroom Pouch::Gear";

/**
 * 蘑菇袋 — Gear, 2 Energy (Mind).
 *   "At the start of your Beginning Phase, if you control a facedown card at
 *    a battlefield, draw 1."
 *
 * 315.2.a (Beginning Phase), 383.2.a ("your"), 811.1.c.3 (facedown card),
 * 431 (draw).
 */
export const MushroomPouch: CardDefinition = {
  entityId: MUSHROOM_POUCH_ENTITY_ID,
  name: "Mushroom Pouch",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Mind" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Mind" },
    equippable: false,
  },
  targets: [],
  requires: ["gear", "triggered-ability", "draw"],
  supportNotes: [],
  ruleBasis:
    "ogn-101-298; 'At the start of your Beginning Phase, if you control a " +
    "facedown card at a battlefield, draw 1.' — 148.1.a.1/149.1 (Gear), " +
    "315.2.a (Beginning Phase), 383.2.a ('your'), 811.1.c.3 (facedown), 431.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "beginningPhase",
      condition: (state, source, event) => {
        if (event?.kind !== "beginningPhase" || event.playerId !== source.controllerId) {
          return false;
        }
        return state.battlefields.some((battlefield) =>
          facedownCardsAt(battlefield).some(
            (card) => card.controllerId === source.controllerId,
          ),
        );
      },
      ruleBasis:
        "ogn-101-298 — 'At the start of your Beginning Phase, if you control a " +
        "facedown card at a battlefield, draw 1.' (315.2.a, 383.2.a, 811.1.c.3, 431)",
      resolve: (ctx: ResolveContext) => {
        drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log(
          `Mushroom Pouch: controller ${ctx.item.controllerId} controls a facedown card at a battlefield — draws 1 (431)`,
        );
      },
    },
  ],
};

// ─── 4. Vex Gloomist (unl-193-219) ─────────────────────────

export const VEX_GLOOMIST_ENTITY_ID = "Vex Gloomist::Legend";

/**
 * 薇克丝 — Legend, Calm/Chaos.
 *   "When you or an ally hold, you may exhaust me to draw 1."
 *
 * 174.2.b/384.2 (Legend Zone source), 473.2.b/383.4.d (Hold Score ability),
 * 403.1 ("you may"), 403.1.b.1/416.1.b (exhaust me at finalization), 431.
 *
 * "You or an ally" — the ally half is EXACT, not an approximation, in this engine
 * (LEGEND-BATCH-1). An ally is a teammate (740.1.a friendly by teammate; 491.8.b /
 * 491.8.g.1 teammate rules exist only in the 2v2 game mode, 491). The engine is
 * `mode: "duel"` only (types.ts GameConfig), where no teammate exists, so the set
 * of "you or an ally" holds is exactly the set of holds by the controller. The
 * "held" branch in triggers.ts requires `playerId === source.controllerId`, so an
 * opponent's hold never fires it (pinned by legend-batch1-vex.test.ts).
 *
 * The `duel-no-ally-hold` support note is therefore cleared: it recorded an
 * unverified assumption that is now evidenced. NOTE: `ruleBasis` is definitionHash
 * input and is deliberately NOT edited here (execution binding stability).
 */
export const VexGloomist: CardDefinition = {
  entityId: VEX_GLOOMIST_ENTITY_ID,
  name: "Vex - Gloomist",
  cardType: "Other",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["triggered-ability", "draw", "exhaust"],
  supportNotes: [],
  ruleBasis:
    "unl-193-219; 'When you or an ally hold, you may exhaust me to draw 1.' — " +
    "174.2.b/384.2 (Legend Zone source), 473.2.b/383.4.d (hold), 403.1 " +
    "(you may), 403.1.b.1/416.1.b (exhaust me), 431. PARTIAL: ally half not " +
    "representable in duel mode.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      sourceZone: "legendZone",
      optional: true,
      costWithinInstruction: { kind: "exhaustSelf" },
      condition: (_state, source, event) =>
        event?.kind === "held" && event.playerId === source.controllerId,
      ruleBasis:
        "unl-193-219 — 'When you or an ally hold, you may exhaust me to draw 1.' " +
        "(473.2.b/383.4.d, 403.1, 403.1.b.1, 416.1.b, 431)",
      resolve: (ctx: ResolveContext) => {
        drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log(
          `Vex - Gloomist: hold — exhausted and controller ${ctx.item.controllerId} draws 1 (431)`,
        );
      },
    },
  ],
};

// ─── 5. Back Alley Bar (ogn-277-298) ───────────────────────

export const BACK_ALLEY_BAR_ENTITY_ID = "Back Alley Bar::Battlefield";

/**
 * 后巷酒吧 — Battlefield, Colorless.
 *   "When a unit moves from here, give it +1 [M] this turn."
 *
 * 421 (movement event), 355.10.a ("from here"), 143.2.c/317.2.c. The moved
 * Unit is the event subject; it travels on the triggered ChainItem as
 * `triggerEventSourceInstanceId`.
 */
export const BackAlleyBar: CardDefinition = {
  entityId: BACK_ALLEY_BAR_ENTITY_ID,
  name: "Back Alley Bar",
  cardType: "Battlefield",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["triggered-ability", "temporary-modifier"],
  supportNotes: [],
  ruleBasis:
    "ogn-277-298; 'When a unit moves from here, give it +1 [M] this turn.' — " +
    "421 (move event), 355.10.a ('from here'), 143.2.c/317.2.c.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "moved",
      condition: (state, source, event) => {
        if (event?.kind !== "moved") return false;
        const index = (source as unknown as { index?: number }).index;
        return (
          typeof index === "number" &&
          event.from.zone === "battlefield" &&
          event.from.battlefieldIndex === index
        );
      },
      ruleBasis:
        "ogn-277-298 — 'When a unit moves from here, give it +1 [M] this turn.' " +
        "(421, 355.10.a, 143.2.c/317.2.c)",
      resolve: (ctx: ResolveContext) => {
        const movedId = (
          ctx.item as typeof ctx.item & { triggerEventSourceInstanceId?: string }
        ).triggerEventSourceInstanceId;
        if (movedId === undefined || findUnit(ctx.state, movedId) === undefined) {
          ctx.log("Back Alley Bar: moved unit is no longer on the Board — no buff (359.3.e.5)");
          return;
        }
        modifyMight(
          ctx.state,
          movedId,
          1,
          "untilEndOfTurn",
          BACK_ALLEY_BAR_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(`Back Alley Bar: ${movedId} moved from here and gains +1 [M] this turn (143.2.c)`);
      },
    },
  ],
};

// ─── 6. Wuju Apprentice (unl-040-219) ──────────────────────

export const WUJU_APPRENTICE_ENTITY_ID = "Wuju Apprentice::Unit";

/** 无极学徒 — Unit, 2 Energy (Calm), Might 2. */
export const WujuApprentice: CardDefinition = {
  entityId: WUJU_APPRENTICE_ENTITY_ID,
  name: "Wuju Apprentice",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["hunt", "xp", "triggered-ability", "draw"],
  supportNotes: [],
  ruleBasis:
    "unl-040-219; '[Hunt] (When I conquer or hold, gain 1 XP.) [Level 6][>] " +
    "When you play me, draw 1.' — 823.1/471.1/473.2.a/383.4.c, 471.2/" +
    "473.2.b/383.4.d, 824.1.b.1/824.1.c (Level gate), 383.4.a.2 (play me), 431.",
  resolve: () => {},
  triggeredAbilities: [
    huntScoreAbility("conquered", 1, "Wuju Apprentice"),
    huntScoreAbility("held", 1, "Wuju Apprentice"),
    {
      when: "played",
      condition: (state, source) => state.players[source.controllerId].xp >= 6,
      ruleBasis:
        "unl-040-219 — '[Level 6][>] When you play me, draw 1.' (824.1.b.1/" +
        "824.1.c, 383.4.a.2, 431)",
      resolve: (ctx: ResolveContext) => {
        drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log("Wuju Apprentice: Level 6+ — controller draws 1 (431)");
      },
    },
  ],
};

// ─── 7. Noxus Hopeful (ogn-012-298) ────────────────────────

export const NOXUS_HOPEFUL_ENTITY_ID = "Noxus Hopeful::Unit";

/**
 * 诺克萨斯新兵 — Unit, 4 Energy (Fury), Might 4.
 *   "[Legion] — I cost [2] less. (Get the effect if you've played another card
 *    this turn.)"
 *
 * The reduction is evaluated by `actions.ts::conditionalCostReductionFor` from
 * `PlayerState.cardsPlayedThisTurn` through the existing `legionConditionMet`
 * (135.2.e.7.a / 356.1). Enumeration, validation and payment share the same
 * computed total.
 */
export const NoxusHopeful: CardDefinition = {
  entityId: NOXUS_HOPEFUL_ENTITY_ID,
  name: "Noxus Hopeful",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["cost-modification", "legion"],
  supportNotes: [],
  ruleBasis:
    "ogn-012-298; '[Legion] — I cost [2] less.' — 135.2.e.7.a (Legion), " +
    "356.1 (cost), costReductionIf 'legion' branch.",
  resolve: () => {},
  costReductionIf: { kind: "legion", energy: 2 },
};

// ─── 8. Xerath Freed (unl-026-219) ─────────────────────────

export const XERATH_FREED_ENTITY_ID = "Xerath Freed::Unit";

/**
 * 泽拉斯 — Unit, 5 Energy (Fury), Might 5.
 *   "[Fury], [Exhaust]: Deal 3 to a unit. Use this ability only while I'm at a
 *    battlefield."
 *
 * 377.1/377.3 (activated ability), 163.2 (Fury Power), 143.3 (Exhaust),
 * 417/418.6 (Deal 3), 377.2.b (printed use restriction, read live).
 */
export const XerathFreed: CardDefinition = {
  entityId: XERATH_FREED_ENTITY_ID,
  name: "Xerath - Freed",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["activated-ability", "damage", "power-payment", "exhaust"],
  supportNotes: [],
  ruleBasis:
    "unl-026-219; '[Fury], [Exhaust]: Deal 3 to a unit. Use this ability only " +
    "while I'm at a battlefield.' — 377.1/377.3, 163.2, 143.3, 418.6, 377.2.b.",
  resolve: () => {},
};

// ─── 9. Solari Shrine (ogn-072-298) ────────────────────────

export const SOLARI_SHRINE_ENTITY_ID = "Solari Shrine::Gear";

/**
 * 太阳圣殿 — Gear, 3 Energy (Calm).
 *   "When you kill a stunned enemy unit, you may exhaust this to draw 1."
 *
 * 383.4 (unitDied), 424.1 (Stunned), 403.1 ("you may"), 403.1.b.1/416.1.b
 * (exhaust this), 431.
 *
 * PARTIAL: the death snapshot proves the permanent was an enemy Unit and was
 * Stunned at death. The engine does not attribute a death to the player who
 * caused it, so the "you kill" half cannot be verified; the ability is
 * implemented without inventing that attribution and is flagged PARTIAL.
 */
export const SolariShrine: CardDefinition = {
  entityId: SOLARI_SHRINE_ENTITY_ID,
  name: "Solari Shrine",
  cardType: "Gear",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Calm" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Calm" },
    equippable: false,
  },
  targets: [],
  requires: ["gear", "triggered-ability", "draw", "exhaust", "stun"],
  supportNotes: [],
  ruleBasis:
    "ogn-072-298; 'When you kill a stunned enemy unit, you may exhaust this to " +
    "draw 1.' — 383.4 (unitDied), 424.1 (Stunned), 403.1, 403.1.b.1/416.1.b, " +
    "429.5 (responsible killer), 431.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: UNIT_DIED_TRIGGER_WHEN,
      optional: true,
      costWithinInstruction: { kind: "exhaustSelf" },
      condition: (_state, source, event) =>
        event?.kind === "unitDied" &&
        event.playerId !== source.controllerId &&
        event.killerController === source.controllerId && event.wasStunned === true,
      ruleBasis:
        "ogn-072-298 — 'When you kill a stunned enemy unit, you may exhaust " +
        "this to draw 1.' (383.4, 424.1, 403.1, 403.1.b.1, 416.1.b, 431)",
      resolve: (ctx: ResolveContext) => {
        drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log(
          `Solari Shrine: enemy Stunned Unit died — exhausted and controller ${ctx.item.controllerId} draws 1 (431)`,
        );
      },
    },
  ],
};

// ─── 10. Fiora Peerless (sfd-110-221) ──────────────────────

export const FIORA_PEERLESS_ENTITY_ID = "Fiora Peerless::Unit";

/**
 * 无双剑姬 — Unit, 3 Energy + 1 Body Power, Might 3.
 *   "When I attack or defend one on one, double my Might this combat."
 *
 * 383.4.e (attack/defend combat trigger), 479.4 (double Might), 468.7
 * ("this combat" expires with `untilEndOfCombat`). "One on one" is exactly one
 * non-hidden Unit on each side at the Battlefield.
 */
export const FioraPeerless: CardDefinition = {
  entityId: FIORA_PEERLESS_ENTITY_ID,
  name: "Fiora - Peerless",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "temporary-modifier"],
  supportNotes: [],
  ruleBasis:
    "sfd-110-221; 'When I attack or defend one on one, double my Might this " +
    "combat.' — 383.4.e (combat trigger), 479.4 (double Might), 468.7 " +
    "(untilEndOfCombat).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "attacked",
      snapshotSourceObject: true,
      condition: (state, source, event) =>
        event?.kind === "attacked" &&
        event.sourceInstanceId === source.instanceId &&
        isOneOnOne(state, event.battlefieldIndex, source.controllerId),
      ruleBasis:
        "sfd-110-221 — attack one on one: double my Might this combat " +
        "(383.4.e, 479.4, 468.7)",
      resolve: (ctx: ResolveContext) => {
        const unit = resolveBoardSourceUnit(ctx.state, ctx.item.instanceId, ctx.item.triggerSourceObjectKey);
        if (unit === undefined) return;
        const amount = effectiveMight(ctx.state, unit);
        modifyMight(
          ctx.state,
          unit.instanceId,
          amount,
          "untilEndOfCombat",
          FIORA_PEERLESS_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(`Fiora - Peerless: one on one attack — Might doubles by +${amount} this combat (479.4)`);
      },
    },
    {
      when: "defend",
      snapshotSourceObject: true,
      condition: (state, source, event) =>
        event?.kind === "defend" &&
        source.controllerId === event.playerId &&
        isOneOnOne(state, event.battlefieldIndex, source.controllerId),
      ruleBasis:
        "sfd-110-221 — defend one on one: double my Might this combat " +
        "(383.4.e, 479.4, 468.7)",
      resolve: (ctx: ResolveContext) => {
        const unit = resolveBoardSourceUnit(ctx.state, ctx.item.instanceId, ctx.item.triggerSourceObjectKey);
        if (unit === undefined) return;
        const amount = effectiveMight(ctx.state, unit);
        modifyMight(
          ctx.state,
          unit.instanceId,
          amount,
          "untilEndOfCombat",
          FIORA_PEERLESS_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(`Fiora - Peerless: one on one defense — Might doubles by +${amount} this combat (479.4)`);
      },
    },
  ],
};

// ─── Batch 27 list / registration ──────────────────────────

/**
 * Ten legacy-pool cards. Legends, Gears and Units go through the global
 * registry; Back Alley Bar uses the separate battlefield registry.
 */
export const R85_BATCH27_GLOBAL_DEFINITIONS: readonly CardDefinition[] = [
  RengarPridestalker,
  GarenMightOfDemacia,
  MushroomPouch,
  VexGloomist,
  WujuApprentice,
  NoxusHopeful,
  XerathFreed,
  SolariShrine,
  FioraPeerless,
];

/**
 * Independent printings registered by this batch. Kept apart from the list above
 * (which is the nine-card batch roster). Garen Starter reuses the base factory.
 */
export const R85_BATCH27_STARTER_DEFINITIONS: readonly CardDefinition[] = [GarenMightOfDemaciaStarter];

/** Idempotent global registration. */
export function registerR85Batch27GlobalDefinitions(): void {
  for (const def of [...R85_BATCH27_GLOBAL_DEFINITIONS, ...R85_BATCH27_STARTER_DEFINITIONS]) {
    if (hasCardDefinition(def.entityId)) continue;
    registerCard(def);
  }
}

/** Idempotent Battlefield registration. */
export function registerR85Batch27Battlefields(): void {
  if (!hasCardDefinition(BACK_ALLEY_BAR_ENTITY_ID)) {
    registerBattlefieldCard(BackAlleyBar);
  }
}

/** Idempotent activated-ability registration (Xerath Freed). */
export function registerR85Batch27Activated(): void {
  if (activatedAbilitiesOf(XERATH_FREED_ENTITY_ID).length > 0) return;
  registerActivatedAbilities(XERATH_FREED_ENTITY_ID, [
    {
      costPower: { amount: 1, domain: "Fury" },
      costExhaust: true,
      extraUseCondition: (state, _playerId, source) =>
        source.zone === "battlefield"
          ? null
          : "Xerath - Freed: use this ability only while I'm at a battlefield",
      targets: [{ kind: "unit", scope: "any", location: "board" }],
      effectText: "[Fury], [Exhaust]: Deal 3 to a unit. Use this ability only while I'm at a battlefield.",
      resolve: (ctx) => {
        const targetId =
          ctx.targetInstanceIds?.[0] ??
          activatedTargetFromChain(ctx.state, ctx.instanceId);
        const unit = targetId === undefined ? undefined : findUnit(ctx.state, targetId);
        if (unit === undefined) {
          ctx.log("Xerath - Freed: target unit left the Board — no damage (359.3.e.5)");
          return;
        }
        dealDamage(ctx.state, {
          sourceObjectId: ctx.instanceId,
          sourceType: "ability",
          responsiblePlayerId: ctx.playerId,
          targetUnitId: unit.instanceId,
          baseAmount: 3,
          damageProperties: {},
          originatingEffectId: `${XERATH_FREED_ENTITY_ID}#activated`,
        });
        ctx.log(`Xerath - Freed: dealt 3 to ${unit.instanceId} (418.6)`);
      },
    },
  ]);
}

/** Everything this batch registers, in one call. */
export function registerR85Batch27All(): void {
  registerR85Batch27GlobalDefinitions();
  registerR85Batch27Battlefields();
  registerR85Batch27Activated();
}
