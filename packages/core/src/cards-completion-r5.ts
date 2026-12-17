/**
 * Completion Pass lane R5 — batch card registration using the R5 engine
 * capabilities. Scope is deliberately narrow: only cards whose every printed
 * clause is served by an existing primitive are registered here. Nothing is
 * approximated.
 *
 * PURE module: importing it registers nothing. `cards-real.ts` calls
 * `registerCompletionR5All()` once, next to the other global batch calls.
 *
 * ruleBasis prefix for every new entry: `core-20261009:`.
 *
 *   Blast Corps Cadet   Unit 2E 2M Fury   "You may pay [1][Fury rune] as an additional
 *                       cost to play me. When you play me, if you paid the additional
 *                       cost, deal 2 to a unit at a battlefield."
 *                       (383.2.a.1 paid-fact condition, 131.2 / 356.1 optional cost,
 *                        403.2 one chosen target, 715/418 Deal 2 to the chosen Unit)
 */
import type { CardDefinition, ResolveContext, TriggeredAbilityDefinition } from "./carddefs.js";
import { getCardDefinition, registerCard } from "./carddefs.js";
import type { CardInstance, GameState } from "./types.js";
import { dealDamage, findUnit } from "./effects.js";
import type { TriggerEvent } from "./triggers.js";

// ─── 1. Blast Corps Cadet ──────────────────────────────────

export const BLAST_CORPS_CADET_ENTITY_ID = "Blast Corps Cadet::Unit";

/** "if you paid the additional cost" — read from the play event (383.2.a.1). */
function cadetAdditionalCostPaid(_state: GameState, _source: CardInstance, event?: TriggerEvent): boolean {
  // The event carries the fact ONLY when the cost was actually paid.
  return event !== undefined && "additionalCostPaid" in event && event.additionalCostPaid === true;
}

export const BlastCorpsCadet: CardDefinition = {
  entityId: BLAST_CORPS_CADET_ENTITY_ID,
  name: "Blast Corps Cadet",
  cardType: "Unit",
  cost: {
    energy: 2,
    powerAmount: 0,
    powerDomain: "Fury",
    // "[1][Fury rune]" = 1 Fury Power AND 1 Energy, both from the Rune Pool (131.2).
    additionalCost: { kind: "pay-energy", amount: 1, optional: true, powerDomain: "Fury", alsoEnergy: 1 },
  },
  targets: [],
  requires: ["additional-cost", "triggered-ability", "damage"],
  supportNotes: [],
  triggeredAbilities: [
    {
      when: "played",
      // 383.2.a.1: "if you paid the additional cost" is part of the CONDITION.
      condition: cadetAdditionalCostPaid,
      targets: [
        {
          description: "a unit at a battlefield",
          countMin: 1,
          countMax: 1,
          sourceZones: ["board"],
          cardTypes: ["Unit"],
          isValid: (state, instanceId) => {
            const unit = findUnit(state, instanceId);
            // Printed "at a battlefield": a base Unit is not a legal target.
            return !!unit && unit.zone === "battlefield";
          },
        },
      ],
      ruleBasis:
        "core-20261009: '... if you paid the additional cost, deal 2 to a unit at a battlefield.' — " +
        "383.2.a.1 (paid-fact condition), 131.2 / 356.1 (optional additional cost), " +
        "403.2 (one chosen target at a battlefield), 359.3.e.5 (target left the Board: no effect), " +
        "418.6 (Deal 2 from the Cadet as source).",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const targetId = item.targetInstanceIds[0];
        const target = targetId !== undefined ? findUnit(state, targetId) : undefined;
        if (!target || target.zone !== "battlefield") {
          ctx.log(`Blast Corps Cadet: target ${String(targetId)} is no longer at a battlefield — no effect (359.3.e.5)`);
          return;
        }
        dealDamage(state, {
          sourceObjectId: item.entityId,
          sourceType: "unit",
          responsiblePlayerId: item.controllerId,
          targetUnitId: target.instanceId,
          baseAmount: 2,
          damageProperties: {},
          originatingEffectId: item.entityId,
        });
        ctx.log(`Blast Corps Cadet: deal 2 to ${target.instanceId} (418.6)`);
      },
    } as TriggeredAbilityDefinition,
  ],
  ruleBasis:
    "core-20261009: printed 'You may pay [1][Fury rune] as an additional cost to play me. When you play me, " +
    "if you paid the additional cost, deal 2 to a unit at a battlefield.'; 131.2/356.1 (optional cost paid " +
    "before the Unit is finalized); 383.2.a.1 (condition); 403.2 (target); 418.6.",
  resolve: () => {
    // A Unit runs no effect of its own when played.
  },
};

// ─── Registration ──────────────────────────────────────────

export const R5_COMPLETION_DEFINITIONS: readonly CardDefinition[] = Object.freeze([
  BlastCorpsCadet,
]);

/** Idempotent global registration of every lane R5 definition. */
export function registerCompletionR5All(): void {
  for (const def of R5_COMPLETION_DEFINITIONS) {
    if (getCardDefinition(def.entityId)) continue;
    registerCard(def);
  }
}
