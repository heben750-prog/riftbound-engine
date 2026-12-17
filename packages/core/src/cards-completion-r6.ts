/**
 * Completion Pass lane R6 — batch card registration through the declarative
 * effect layer (card-effects-spec.ts). Only cards whose every printed clause is
 * served by an existing declarative op are registered; nothing is approximated.
 *
 * PURE module: importing it registers nothing. `cards-real.ts` calls
 * `registerCompletionR6All()` once, next to the other global batch calls.
 *
 * ruleBasis prefix for every new entry: `core-20261009:`.
 *
 *   Windsinger   Unit 2E 1M Chaos   "[Hidden] When you play me, you may return another unit
 *                at a battlefield with 3 [M] or less to its owner's hand."
 *                (811 Hidden keyword from CardInfo, 403.2 / 355.8 "may" = up to one target,
 *                 355.9.b "another" = excludeSource, 107.6.f return to hand)
 */
import type { CardDefinition, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { effectiveMight, findUnit } from "./effects.js";

// ─── 1. Windsinger ─────────────────────────────────────────

export const WINDSINGER_ENTITY_ID = "Windsinger::Unit";

/** "another unit at a battlefield with 3 [M] or less" — any controller (not Base). */
// `excludeSource` is read by finalizeTrigger (TriggerTargetSpec); the declarative layer passes the same object through.
const windsingerTarget: TargetSpec & { readonly excludeSource: true } = {
  description: "another unit at a battlefield with 3 Might or less",
  // "you may": zero or one target (355.8) — declining is a legal, empty finalization.
  countMin: 0,
  countMax: 1,
  sourceZones: ["board"],
  // 355.9.b "another": the Windsinger itself is not a candidate (enforced at finalization).
  excludeSource: true,
  isValid: (state, instanceId) => {
    const unit = findUnit(state, instanceId);
    return !!unit && unit.zone === "battlefield" && effectiveMight(state, unit) <= 3;
  },
};

export const Windsinger: CardDefinition = {
  entityId: WINDSINGER_ENTITY_ID,
  name: "Windsinger",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: printed '[Hidden] When you play me, you may return another unit at a battlefield with " +
    "3 [M] or less to its owner's hand.' — 811 (Hidden is a CardInfo keyword), 383.2 (played trigger), " +
    "403.2 / 355.8 (optional single target), 355.9.b (another), 107.6.f (return to hand).",
  resolve: () => {
    // A Unit runs no effect of its own when played.
  },
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "core-20261009: 383.2 played trigger; 403.2 / 355.8 'you may' = up to one chosen target; " +
        "355.9.b excludes the source; 359.3.e.5 a target no longer legal at resolution is skipped; " +
        "107.6.f the Unit returns to its OWNER's hand.",
      targets: [windsingerTarget],
      effects: [{ op: "returnToHand", target: windsingerTarget }],
    } as never,
  ],
};

// ─── Registration ──────────────────────────────────────────

export const R6_COMPLETION_DEFINITIONS: readonly CardDefinition[] = Object.freeze([Windsinger]);

/** Idempotent global registration of every lane R6 definition. */
export function registerCompletionR6All(): void {
  for (const def of R6_COMPLETION_DEFINITIONS) {
    if (hasCardDefinition(def.entityId)) continue;
    registerCard(def);
  }
}
