/**
 * were investigated and DROPPED instead of being padded in).
 *
 * Selection evidence (pinned 2026-09-09 snapshot, read through
 *  - every entityId / printed cost / Might / domain / rule text below was READ
 *    from the pool, never invented;
 *  - each entity was NOT registered before this batch (absent from
 *    `packages/core/src/*.ts`);
 *  - every `requires` tag is present in `mechanics.ts::IMPLEMENTED_MECHANICS`;
 *  - none prints [Ambush] / [Reaction] / [Hidden] / [Banish], and none needs a
 *    Chain-transmitted `X`.
 *
 * Batch family: **"When you play me / when I hold, apply ONE effect whose
 * whole value is a mechanism the engine already owns"**, plus the two printed
 * pure-keyword bodies that the same trigger frame (383.4.a Play Effect) and
 * combat readers already cover:
 *  - `triggered-ability`  triggers.ts (398-406 place, 340.1 resolve);
 *  - `targeting`          actions.ts trigger-target enumeration (403.2/403.4);
 *  - `ganking`            effects.ts::hasGanking/grantKeyword (810.1/144.4.c);
 *  - `mighty` + `for-each` might.ts::isMighty + counts.ts (707/359.3.d);
 *  - `discard`            discard.ts::beginDiscard pause/resume (423.1.a/422.4);
 *  - `draw`               burnout.ts::drawWithBurnOut (431);
 *  - `assault`             effects.ts::printedAssaultValue (807.1.b);
 *  - `return-to-hand`     effects.ts::moveCardToZone (107.6.f/056.2). // RULE-LEGACY-1.1
 * No engine file is touched and no parallel event system is introduced.
 *
 * Rule references (Core Rules 2026-10-09):
 *  - 383.4.a / 383.4.a.2  "When you play me" — the `played` Play Effect.
 *  - 383.1 / 383.2.c      the Condition is checked after the event is processed.
 *  - 471.2 / 473.2.b      "When I hold" — the Hold Score event (383.4.d.2).
 *  - 403.2 / 403.4        a trigger's choices are TARGETS chosen during
 *                         finalization; too few legal options removes the
 *                         ability from the Chain instead of guessing.
 *  - 383.3.a / 403.1      "you may" as the first part of the Effect is decided
 *                         by the controller during finalization.
 *  - 810.1 / 144.4.c      [Ganking] — Battlefield → Battlefield Standard Move.
 *  - 707 / 359.3.d        [Mighty] (5+ effective Might) counted for "each".
 *  - 423.1.a / 422.4      the discarding player chooses; an empty hand ignores
 *                         the instruction (the rest still happens).
 *  - 806 / 807            printed [Shield N] / [Assault N] Might modifiers.
 *
 * Registration entry: `registerR83Units()`. This module deliberately does NOT
 * register on import — the integrator calls it from the registry wiring point
 * (R78–R82 precedent), and the behaviour tests call it explicitly.
 */
import type {
  CardDefinition,
  ResolveContext,
  TriggerTargetSpec,
} from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { CardInstance, GameState } from "./types.js";
import { findUnit, grantKeyword, moveCardToZone } from "./effects.js";
import { drawCards } from "./effects.js";
import { isMighty } from "./mighty.js";
import { countUnitsOnBoard } from "./counts.js";
import { beginDiscard, DiscardPauseSignal } from "./discard.js";
import { findBoardCard } from "./gear.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared target predicates ───────────────────────────────

/** A Board Unit (Base or Battlefield), never a facedown card (811.1.c.1). */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (!unit) return undefined;
  if (!isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/** 355.9: "a unit" — either controller's Board Unit. */
const anyBoardUnit: TriggerTargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

/** 108.2: "a unit or gear from your trash" — the trigger controller's Trash. */
const ownTrashUnitOrGear: TriggerTargetSpec = {
  description: "a unit or gear in your trash",
  countMin: 1,
  countMax: 1,
  sourceZones: ["trash"],
  cardTypes: ["Unit", "Gear"],
  isValid: (state, instanceId, _chosen, controllerId) => {
    const card = state.players[controllerId].trash.find(
      (c) => c.instanceId === instanceId,
    );
    return card !== undefined && (card.cardType === "Unit" || card.cardType === "Gear");
  },
};

/** Read a finalized trigger target and log the 359.3.e.5 no-op otherwise. */
function finalizedTarget(
  ctx: ResolveContext,
  label: string,
): CardInstance | undefined {
  const targetId = ctx.item.targetInstanceIds[0];
  if (targetId === undefined) {
    ctx.log(`${label}: trigger resolved with no target — instructions ignored (403.4)`);
    return undefined;
  }
  return findBoardCard(ctx.state, targetId);
}

// ─── 1. Gem Jammer ─────────────────────────────────────────

export const GEM_JAMMER_ENTITY_ID = "Gem Jammer::Unit";

/**
 * Gem Jammer — opp-007-221 (Organized Play Promo #007, Fury). Unit.
 * Printed: 2 Energy, 0 Power, 2 Might.
 * "When you play me, give a unit [Ganking] this turn."
 */
export const GemJammer: CardDefinition = {
  entityId: GEM_JAMMER_ENTITY_ID,
  name: "Gem Jammer",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["triggered-ability", "targeting", "ganking"],
  supportNotes: [],
  ruleBasis:
    "opp-007-221; 'When you play me, give a unit [Ganking] this turn.' — rules " +
    "383.4.a/383.4.a.2 (Play Effect), 403.2 (target chosen at finalization), " +
    "810.1 ([Ganking]: Battlefield → Battlefield Standard Move 144.4.c), " +
    "317.2.c ('this turn' expires in the Ending Phase).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [anyBoardUnit],
      ruleBasis:
        "opp-007-221 — 'When you play me, give a unit [Ganking] this turn.' " +
        "(383.4.a/383.4.a.2, 403.2, 810.1/144.4.c)",
      resolve: (ctx) => {
        const target = finalizedTarget(ctx, "Gem Jammer");
        if (!target || !isUnitInstance(target)) return;
        grantKeyword(
          ctx.state,
          target.instanceId,
          "Ganking",
          "untilEndOfTurn",
          GEM_JAMMER_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(
          `Gem Jammer: ${target.instanceId} gains [Ganking] until end of turn (810.1)`,
        );
      },
    },
  ],
};

// ─── 2. Kadregrin the Infernal ─────────────────────────────

export const KADREGRIN_THE_INFERNAL_ENTITY_ID = "Kadregrin the Infernal::Unit";

/**
 * Kadregrin the Infernal — ogn-038-298 (Origins #038, Fury). Unit.
 * Printed: 9 Energy, 2 Fury Power, 9 Might.
 * "When you play me, draw 1 for each of your [Mighty] units."
 *
 * The Play Effect resolves after the source is on the Board (383.4.a.2), so
 * Kadregrin (9 Might) counts itself: "your Mighty units" is every Unit the
 * effect's controller controls with 5+ effective Might (707).
 */
export const KadregrinTheInfernal: CardDefinition = {
  entityId: KADREGRIN_THE_INFERNAL_ENTITY_ID,
  name: "Kadregrin the Infernal",
  cardType: "Unit",
  cost: { energy: 9, powerAmount: 2, powerDomain: "Fury" },
  targets: [],
  requires: ["triggered-ability", "for-each", "mighty", "draw", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-038-298; 'When you play me, draw 1 for each of your [Mighty] units.' " +
    "— rules 383.4.a/383.4.a.2 (Play Effect), 707-711 (Mighty = 5+ effective " +
    "Might), 359.3.d/359.3.e.2 (a 'for each' count is read at resolution, never " +
    "stored), 431 (draw with Burn Out).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "ogn-038-298 — 'When you play me, draw 1 for each of your [Mighty] " +
        "units.' (383.4.a.2, 707, 359.3.d, 431)",
      resolve: (ctx) => {
        const controllerId = ctx.item.controllerId;
        const count = countUnitsOnBoard(
          ctx.state,
          (unit) =>
            unit.controllerId === controllerId &&
            !unit.hidden &&
            isMighty(ctx.state, unit),
        );
        drawCards(ctx.state, controllerId, count, ctx.rng);
        ctx.log(
          `Kadregrin the Infernal: ${count} friendly Mighty unit(s) — draws ${count} (707/431)`,
        );
      },
    },
  ],
};

// ─── 3. Chemtech Enforcer ──────────────────────────────────

export const CHEMTECH_ENFORCER_ENTITY_ID = "Chemtech Enforcer::Unit";

/**
 * Chemtech Enforcer — ogn-003-298 (Origins #003, Fury). Unit.
 * Printed: 2 Energy, 0 Power, 2 Might, "[Assault 2]".
 * "[Assault 2] When you play me, discard 1."
 */
export const ChemtechEnforcer: CardDefinition = {
  entityId: CHEMTECH_ENFORCER_ENTITY_ID,
  name: "Chemtech Enforcer",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["assault", "triggered-ability", "discard"],
  supportNotes: [],
  // 1.5: 422.1.a -> 423.1.a — number migrated; the literal below is frozen (feeds semanticStateHash).
  ruleBasis:
    "ogn-003-298; '[Assault 2] When you play me, discard 1.' — rules 807.1.b " +
    "(printed Assault 2, read from CardLookup), 383.4.a/383.4.a.2 (Play " +
    "Effect), 423.1/422.1.a (the discarding player chooses from their own " +
    "hand), 423.4 (1.5; old 422.4 — an empty hand ignores the instruction), " +
    "429.2 (owner Trash).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      // 1.5: 422.1.a -> 423.1.a — number migrated; the literal below is frozen (feeds semanticStateHash).
      ruleBasis:
        "ogn-003-298 — 'When you play me, discard 1.' (383.4.a/383.4.a.2, " +
        "422.1.a, 423.4)", // 1.5: 422.4 is now the facedown-card reveal rule
      resolve: (ctx) => {
        const item = ctx.item;
        if (item.discardAnswered !== true) {
          if (beginDiscard(ctx.state, item.chainItemId, item.controllerId, 1)) {
            ctx.log(
              `Chemtech Enforcer: player ${item.controllerId} must discard 1 (423.1.a)`,
            );
            throw new DiscardPauseSignal();
          }
          ctx.log("Chemtech Enforcer: no card in hand — discard ignored (423.4)");
        }
      },
    },
  ],
};

// ─── 4. Laurent Bladekeeper ────────────────────────────────

export const LAURENT_BLADEKEEPER_ENTITY_ID = "Laurent Bladekeeper::Unit";

/**
 * Laurent Bladekeeper — sfd-096-221 (Spiritforged #096, Body). Unit.
 * Printed: 3 Energy, 0 Power, 3 Might.
 * "Ganking (I can move from battlefield to battlefield.)"
 *
 * The whole printed text is the [Ganking] keyword: the permission is read live
 * by ganking.ts/effects.ts::hasGanking from the instance's printed keywords, so
 * this definition carries no resolve body.
 */
export const LaurentBladekeeper: CardDefinition = {
  entityId: LAURENT_BLADEKEEPER_ENTITY_ID,
  name: "Laurent Bladekeeper",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["ganking"],
  supportNotes: [],
  ruleBasis:
    "sfd-096-221; 'Ganking (I can move from battlefield to battlefield.)' — " +
    "rules 810.1/810.1.b (the Standard-Move permission; 144.4.c Battlefield → " +
    "Battlefield only with [Ganking]).",
  resolve: () => {},
};

// ─── 5. Guardian of the Passage ────────────────────────────

export const GUARDIAN_OF_THE_PASSAGE_ENTITY_ID = "Guardian of the Passage::Unit";

/**
 * Guardian of the Passage — sfd-035-221 (Spiritforged #035, Calm). Unit.
 * Printed: 6 Energy, 0 Power, 6 Might.
 * "When I hold, you may return a unit or gear from your trash to your hand."
 */
export const GuardianOfThePassage: CardDefinition = {
  entityId: GUARDIAN_OF_THE_PASSAGE_ENTITY_ID,
  name: "Guardian of the Passage",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "targeting", "return-to-hand"],
  supportNotes: [],
  ruleBasis:
    // RULE-LEGACY-1.1: v1.1 编号（core-20261009 已重编号），原号保留，字符串内容未改。
    "sfd-035-221; 'When I hold, you may return a unit or gear from your trash " +
    "to your hand.' — rules 471.2/473.2.b/383.4.d.2 (Hold Score event), " +
    "383.3.a/403.1 ('you may' decided during finalization), 403.2 (the card is " +
    "a TARGET chosen then), 108.2 ('your trash'), 404.1/107.6.f (return to its " +
    "owner's hand through the one zone-move primitive).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      optional: true,
      targets: [ownTrashUnitOrGear],
      ruleBasis:
        // RULE-LEGACY-1.1: v1.1 编号（core-20261009 已重编号），原号保留，字符串内容未改。
        "sfd-035-221 — 'When I hold, you may return a unit or gear from your " +
        "trash to your hand.' (471.2/473.2.b, 383.3.a, 403.2, 107.6.f)",
      resolve: (ctx) => {
        const targetId = ctx.item.targetInstanceIds[0];
        if (targetId === undefined) {
          ctx.log(
            "Guardian of the Passage: finalized without a target — instructions ignored (403.4)",
          );
          return;
        }
        const card = ctx.state.players[ctx.item.controllerId].trash.find(
          (c) => c.instanceId === targetId,
        );
        if (card === undefined) {
          ctx.log(
            `Guardian of the Passage: ${targetId} is no longer in the trash — instructions ignored (055)`,
          );
          return;
        }
        moveCardToZone(ctx.state, card, "hand");
        ctx.log(
          // RULE-LEGACY-1.1: v1.1 编号（core-20261009 已重编号），原号保留，字符串内容未改。
          `Guardian of the Passage: returned ${card.instanceId} from trash to its owner's hand (107.6.f)`,
        );
      },
    },
  ],
};

// ─── Registration entry ────────────────────────────────────


export const R83_UNIT_ENTITY_IDS = Object.freeze([
  GEM_JAMMER_ENTITY_ID,
  KADREGRIN_THE_INFERNAL_ENTITY_ID,
  CHEMTECH_ENFORCER_ENTITY_ID,
  LAURENT_BLADEKEEPER_ENTITY_ID,
  GUARDIAN_OF_THE_PASSAGE_ENTITY_ID,
]);

const R83_UNITS: readonly CardDefinition[] = Object.freeze([
  GemJammer,
  KadregrinTheInfernal,
  ChemtechEnforcer,
  LaurentBladekeeper,
  GuardianOfThePassage,
]);

/**
 * Idempotent registration. The integrator (index.ts owner) calls this once;
 * this module never registers on import.
 */
export function registerR83Units(): void {
  for (const definition of R83_UNITS) {
    if (!hasCardDefinition(definition.entityId)) registerCard(definition);
  }
}
