/**
 * Completion Pass lane R3 — batch card registration (real implementations only).
 *
 * PURE module: importing it registers nothing. `cards-real.ts` calls
 * `registerCompletionR3All()` once, next to the other global batch calls.
 *
 * sorted by entityId descending, LATER half (this lane); R2 owns the earlier half.
 * Only cards whose every printed clause is served by an existing primitive are
 * registered. Nothing is approximated; see "Skipped" in the lane report.
 *
 *
 * Dedup (integ2): Maddened Marauder and Combat Experience were registered by both R2
 * (cards-completion-r2b.ts) and R3; the R2 definitions are kept, R3 copies removed.
 *
 *   Lord Broadmane     Unit 5E+1 Fury Might 5 "[Ambush] … When you play me, give your other
 *                      units here [Assault] this turn."  (822.1.b, 807.2)
 *   Body/Calm/Chaos/Fury/Mind/Order Rune — printed "[NO TEXT]" Rune cards (rune registry).
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import {
  getCardDefinition,
  hasCardDefinition,
  registerCard,
  registerRuneCard,
} from "./carddefs.js";
import { registerActivatedAbilities } from "./activated.js";
import { addEnergyEffect, addPowerEffect, findUnit, grantAssault } from "./effects.js";
import type { CardInstance, GameState } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

/** A Unit physically on the Board (Base or Battlefield; 355.9.a.1), not facedown. */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (!unit || !isUnitInstance(unit) || unit.hidden === true) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

// ─── 1. Lord Broadmane ─────────────────────────────────────

export const LORD_BROADMANE_ENTITY_ID = "Lord Broadmane::Unit";

export const LordBroadmane: CardDefinition = {
  entityId: LORD_BROADMANE_ENTITY_ID,
  name: "Lord Broadmane",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requires: ["ambush", "triggered-ability", "assault", "temporary-modifier"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: '[Ambush] When you play me, give your other units here [Assault] this turn.' — " +
    "822.1.b (Ambush), 383.4.a.2 (Play Effect), 807.1.b/807.2 (Assault 1 grant), 317.2.c (this turn), " +
    "383.2.c.2 (source left the Board: no 'here')",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "core-20261009: 383.4.a.2 / 807.2 / 317.2.c — 'give your other units here [Assault] this turn.'",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const self = boardUnit(state, item.instanceId);
        if (self === undefined) {
          ctx.log("Lord Broadmane: source left the Board — no 'here' (383.2.c.2)");
          return;
        }
        const here: CardInstance[] =
          self.zone === "battlefield"
            ? state.battlefields[self.battlefieldIndex ?? 0]!.units
            : state.players[self.controllerId].base;
        const targets = here.filter(
          (u) =>
            u.instanceId !== self.instanceId &&
            u.controllerId === item.controllerId &&
            isUnitInstance(u) &&
            u.hidden !== true,
        );
        for (const u of targets) {
          grantAssault(state, u.instanceId, 1, "untilEndOfTurn", LORD_BROADMANE_ENTITY_ID, item.instanceId);
        }
        ctx.log(`Lord Broadmane: gave Assault 1 this turn to ${targets.length} other unit(s) here (807.2)`);
      },
    },
  ],
};

// ─── 2. Basic Rune cards (printed "[NO TEXT]") ─────────────

const RUNE_DOMAINS = ["Body", "Calm", "Chaos", "Fury", "Mind", "Order"] as const;

function runeDefinition(domain: (typeof RUNE_DOMAINS)[number]): CardDefinition {
  return {
    entityId: `${domain} Rune::Rune`,
    name: `${domain} Rune`,
    cardType: "Other",
    cost: { energy: 0, powerAmount: 0, powerDomain: domain },
    targets: [],
    requires: [],
    supportNotes: [],
    ruleBasis:
      `core-20261009: ${domain} Rune — printed '[NO TEXT]' Rune card; channel/exhaust/recycle ` +
      "behaviour is the engine rune pool (431, 416, 129), no card-level effect.",
    resolve: () => {},
  };
}

export const R3_RUNE_DEFINITIONS: readonly CardDefinition[] = Object.freeze(
  RUNE_DOMAINS.map(runeDefinition),
);

// ─── Registration ──────────────────────────────────────────

export const R3_COMPLETION_DEFINITIONS: readonly CardDefinition[] = Object.freeze([
  LordBroadmane,
]);

/** Idempotent global registration of every lane R3 definition. */
export function registerCompletionR3All(): void {
  for (const def of R3_COMPLETION_DEFINITIONS) {
    if (hasCardDefinition(def.entityId)) continue;
    registerCard(def);
  }
  for (const def of R3_RUNE_DEFINITIONS) {
    if (getCardDefinition(def.entityId) !== undefined) continue;
    registerRuneCard(def);
    registerActivatedAbilities(def.entityId, [
      { reactionTimed: true, resolvesImmediately: true, costExhaust: true, effectText: "Exhaust: Add 1 Energy.",
        resolve: ({ state, playerId }) => addEnergyEffect(state, playerId, 1) },
      { reactionTimed: true, resolvesImmediately: true, costRecycleSource: true, effectText: `Recycle this: Add 1 ${def.cost.powerDomain} Power.`,
        resolve: ({ state, playerId }) => addPowerEffect(state, playerId, def.cost.powerDomain, 1) },
    ]);
  }
}
