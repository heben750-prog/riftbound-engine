/**
 * PRIM-EMPOWER-COST (2026-11-19) — Legends that become Empowered on the
 * "empoweredAnother" event (827.2.a / S1) and have a Disempower+Exhaust
 * activated effect.
 *
 *   Mel, Soul's Reflection   (ven-151-166 / ven-195-166, "Mel Souls Reflection::Legend")
 *     "When you empower something else, empower me.
 *      Disempower me, [Exhaust]: Give a unit at a battlefield -2 [M] this turn."
 *
 *   Ambessa, Matriarch of War (ven-171-166, "Ambessa Matriarch of War::Legend")
 *     "When you empower something else, empower me.
 *      Disempower me, [rainbow], [Exhaust]: Ready a unit."
 *
 * RULE BASIS (Core Rules 2026-10-09):
 *   827.2.a   Empowering is an event other effects can reference.
 *   442.1.b/c Already-Empowered objects cannot be Empowered again.
 *   443.1.a   Disempower removes the Empowered status.
 *   416.2     [Exhaust] as an activated cost.
 *   355.9.a.1 "a unit" target.
 *   143.2.c   Temporary Might modifier.
 *   825.1     Ready a unit.
 *
 * Both Legends live in their Legend Zone (174.2.b); trigger + activation
 * semantics follow the Zed / Jayce pattern (cards-auto-b3.ts, cards-jayce-defender-of-tomorrow.ts).
 *
 * NOT IMPLEMENTED in this slice (recorded in supportNotes, never faked):
 *   Mel: the "(I become Empowered if I'm not already.)" reminder is captured by
 *     442.1.b/c + the idempotent empowerSource path — no extra clause.
 *   Ambessa: same as Mel.
 */
import type { ActivatedAbilityContext } from "./activated.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { disempowerSource, empowerSource } from "./empower.js";
import { findUnit, modifyMight, readyUnit } from "./effects.js";
import { appliedByActivated, appliedByItem } from "./seam-events-s1.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";

// ─── Shared helpers ──────────────────────────────────────────

/** S1 event predicate: someone the controller empowered that is NOT this Legend. */
function empoweredAnotherByController(
  source: CardInstance,
  event: { kind: string; byPlayerId?: PlayerId; sourceInstanceId?: string } | undefined,
): boolean {
  if (!event || event.kind !== "empowered") return false;
  if (event.byPlayerId === undefined) return false;
  if (event.byPlayerId !== source.controllerId) return false;
  if (event.sourceInstanceId === source.instanceId) return false;
  return true;
}

/** "Give a unit at a battlefield N [M] this turn." (743.1 / 143.2.c / 317.2.c) */
function modifyMightAtBattlefield(
  state: GameState,
  targetInstanceId: string,
  amount: number,
  sourceEntityId: string,
  sourceInstanceId: string,
): void {
  const unit = findUnit(state, targetInstanceId);
  if (!unit || unit.zone !== "battlefield") return;
  modifyMight(state, targetInstanceId, amount, "untilEndOfTurn", sourceEntityId, sourceInstanceId);
}

// ─── Mel, Soul's Reflection (ven-151-166 / ven-195-166) ──────
//
// "When you empower something else, empower me.
//  Disempower me, [Exhaust]: Give a unit at a battlefield -2 [M] this turn."
//
// Canonical entity: "Mel Souls Reflection::Legend" (canonical-1110 winner; printings
//                   ven-151-166 and ven-195-166, identity-map.json).
// Folded loser:     "Soul's Reflection::Legend" / "Soul s Reflection::Legend" → winner
//                   via folded-name-aliases.ts. The loser id is NEVER registered (X2 gate).
// Previous ruleBasis cited ven-129-166, which is Sacred Protector (corrected 2026-11-20).

export const SOULS_REFLECTION_ENTITY_ID = "Mel Souls Reflection::Legend";
/** "-2 [M] this turn" */
export const SOULS_REFLECTION_MIGHT_REDUCTION = -2;

export const SoulsReflection: CardDefinition = {
  entityId: SOULS_REFLECTION_ENTITY_ID,
  name: "Mel - Soul's Reflection",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "" },
  targets: [],
  requires: ["empower", "empowered", "triggered-ability", "activated-ability", "exhaust", "temporary-modifier"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ven-151-166 / ven-195-166; 'When you empower something else, empower me. (I become Empowered if not already.) " +
    "Disempower me, [Exhaust]: Give a unit at a battlefield -2 [M] this turn.' — " +
    "827.2.a (empowered event), 442.1.b/c (idempotent), 174.2.b (Legend Zone source), " +
    "443.1.a (Disempower cost), 416.2 (Exhaust cost), 355.9.a.1 (a unit), " +
    "143.2.c / 317.2.c (-2 Might until end of turn).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "empoweredAnother",
      sourceZone: "legendZone",
      condition: (state, source, event) =>
        empoweredAnotherByController(source, event as Parameters<typeof empoweredAnotherByController>[1]),
      ruleBasis:
        "core-20261009: ven-151-166 / ven-195-166 — 'When you empower something else, empower me.' (827.2.a, 442.1.b/c, 174.2.b)",
      resolve: (ctx: ResolveContext) => {
        const gained = empowerSource(ctx.state, ctx.item.instanceId, appliedByItem(ctx.item));
        ctx.log(
          gained
            ? "Mel, Soul's Reflection: empowered (827.2.a)"
            : "Mel, Soul's Reflection: already Empowered — no change (442.1.b)",
        );
      },
    },
  ],
};

function soulsReflectionActivated() {
  return {
    costDisempowerSource: true,
    costExhaust: true,
    targets: [{ kind: "unit" as const, scope: "any" as const, location: "battlefield" as const }],
    effectText: "Disempower me, [Exhaust]: Give a unit at a battlefield -2 [M] this turn.",
    resolve: (ctx: ActivatedAbilityContext) => {
      const targetId = ctx.targetInstanceIds?.[0];
      if (!targetId) {
        ctx.log("Mel, Soul's Reflection (activated): no target — nothing happens");
        return;
      }
      modifyMightAtBattlefield(ctx.state, targetId, SOULS_REFLECTION_MIGHT_REDUCTION,
        SOULS_REFLECTION_ENTITY_ID, ctx.instanceId);
      ctx.log(`Mel, Soul's Reflection: gave unit ${targetId} ${SOULS_REFLECTION_MIGHT_REDUCTION} Might this turn (317.2.c)`);
    },
  };
}

// ─── Ambessa, Matriarch of War (ven-171-166) ─────────────────
//
// "When you empower something else, empower me.
//  Disempower me, [rainbow], [Exhaust]: Ready a unit."
//
// Canonical entity: "Ambessa Matriarch of War::Legend"
// Folded alias:     "Matriarch of War::Legend"

export const AMBESSA_MATRIARCH_ENTITY_ID = "Ambessa Matriarch of War::Legend";
/** Universal power cost on the activated ability. */
export const AMBESSA_MATRIARCH_POWER_COST = { amount: 1, domain: "Universal" } as const;

export const AmbessaMatriarch: CardDefinition = {
  entityId: AMBESSA_MATRIARCH_ENTITY_ID,
  name: "Ambessa - Matriarch of War",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "" },
  targets: [],
  requires: ["empower", "empowered", "triggered-ability", "activated-ability", "exhaust", "power-payment", "ready"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ven-171-166; 'When you empower something else, empower me. (I become Empowered if not already.) " +
    "Disempower me, [rainbow], [Exhaust]: Ready a unit.' — " +
    "827.2.a (empowered event), 442.1.b/c (idempotent), 174.2.b (Legend Zone source), " +
    "443.1.a (Disempower cost), 356 / 163.2 (rainbow Power cost), 416.2 (Exhaust cost), " +
    "355.9.a.1 (a unit), 825.1 (ready).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "empoweredAnother",
      sourceZone: "legendZone",
      condition: (state, source, event) =>
        empoweredAnotherByController(source, event as Parameters<typeof empoweredAnotherByController>[1]),
      ruleBasis:
        "core-20261009: ven-171-166 — 'When you empower something else, empower me.' (827.2.a, 442.1.b/c, 174.2.b)",
      resolve: (ctx: ResolveContext) => {
        const gained = empowerSource(ctx.state, ctx.item.instanceId, appliedByItem(ctx.item));
        ctx.log(
          gained
            ? "Ambessa, Matriarch of War: empowered (827.2.a)"
            : "Ambessa, Matriarch of War: already Empowered — no change (442.1.b)",
        );
      },
    },
  ],
};

function ambessaMatriarchActivated() {
  return {
    costDisempowerSource: true,
    costPower: AMBESSA_MATRIARCH_POWER_COST,
    costExhaust: true,
    targets: [{ kind: "unit" as const, scope: "any" as const, location: "board" as const }],
    effectText: "Disempower me, [rainbow], [Exhaust]: Ready a unit.",
    resolve: (ctx: ActivatedAbilityContext) => {
      const targetId = ctx.targetInstanceIds?.[0];
      if (!targetId) {
        ctx.log("Ambessa, Matriarch of War (activated): no target — nothing happens");
        return;
      }
      readyUnit(ctx.state, targetId);
      ctx.log(`Ambessa, Matriarch of War: readied unit ${targetId} (825.1)`);
    },
  };
}

// ─── Registration ────────────────────────────────────────────

let registered = false;

export function registerEmpowerLegends(): void {
  if (registered) return;
  registered = true;

  // Mel, Soul's Reflection: registered under the canonical WINNER id only. The folded loser
  // ids ("Soul's Reflection::Legend", "Soul s Reflection::Legend") stay unregistrable (X2 gate)
  // and resolve to this definition through folded-name-aliases.ts.
  if (!hasCardDefinition(SoulsReflection.entityId)) registerCard(SoulsReflection);
  if (activatedAbilitiesOf(SoulsReflection.entityId).length === 0) {
    registerActivatedAbilities(SoulsReflection.entityId, [soulsReflectionActivated()]);
  }

  if (!hasCardDefinition(AmbessaMatriarch.entityId)) registerCard(AmbessaMatriarch);
  if (activatedAbilitiesOf(AmbessaMatriarch.entityId).length === 0) {
    registerActivatedAbilities(AmbessaMatriarch.entityId, [ambessaMatriarchActivated()]);
  }
}

registerEmpowerLegends();
