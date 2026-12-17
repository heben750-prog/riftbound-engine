/**
 * Trigger "up to N" target batch — Kinkou Monk (ogn-141-298) is the first card
 * on the variable-count trigger shape (one group, countMin 0, countMax 2).
 *
 *   - Kinkou Monk — "When you play me, buff up to two other friendly units.
 *     (Each one that doesn't have a buff gets a +1 [S] buff.)"
 *     Condition = `played` (383.4.a / 383.4.a.2). Choice = 0..2 distinct FRIENDLY
 *     Board Units other than the source (355.13 "up to", 355.9.b "other").
 *     Effect = buffs.ts::buffUnit per chosen unit (823.1.b, no stacking).
 *
 * Data: 4 Energy, 1 Body Power, Might 4. No GameState field is added.
 */
import type { CardDefinition, ResolveContext, TriggerTargetSpec } from "./carddefs.js";
import { getCardDefinition, registerCard } from "./carddefs.js";
import { buffUnit } from "./buffs.js";
import { findBoardInstance } from "./triggers.js";
import type { CardInstance, GameState } from "./types.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

export const KINKOU_MONK_ENTITY_ID = "Kinkou Monk::Unit";

/** A non-hidden Board Unit (Base or Battlefield), never a facedown card (811.1.c.1). */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findBoardInstance(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit) || unit.hidden) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

/**
 * "up to two other friendly units" — a Board Unit controlled by the trigger's
 * controller. "other" is the data-layer `excludeSource` (355.9.b), so the
 * source is never passed to this predicate as a legal choice.
 */
const upToTwoOtherFriendlyUnits: TriggerTargetSpec = {
  description: "up to two other friendly units",
  countMin: 0,
  countMax: 2,
  excludeSource: true,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

/**
 * Kinkou Monk — ogn-141-298 (Origins #141, Uncommon, Body). Unit.
 * Printed: 4 Energy, 1 Body Power, Might 4.
 * "When you play me, buff up to two other friendly units."
 *
 * 383.4.a / 383.4.a.2: the `played` event. The choice is 0..2 (355.13), so the
 * ability is Pending until its controller finalizes it (403.2); a zero-target
 * finalize is a legal "up to" choice, not a 403.4 removal.
 *
 * Resolution re-checks each chosen unit (383.2.c.2 / 359.3.e.5): a unit that
 * left the Board or changed control before resolution is skipped, and the
 * other chosen unit is still buffed — the instructions are independent.
 */
export const KinkouMonk: CardDefinition = {
  entityId: KINKOU_MONK_ENTITY_ID,
  name: "Kinkou Monk",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "targeting", "buff"],
  supportNotes: [],
  ruleBasis:
    "ogn-141-298; 'When you play me, buff up to two other friendly units. (Each " +
    "one that doesn't have a buff gets a +1 [S] buff.)' — rules 383.4.a/383.4.a.2 " +
    "(played), 403.2 (target choice), 355.13 (up to: zero allowed), 355.9.b " +
    "('other' excludes the source), 355.9 (distinct targets), 823.1.b (buff, no " +
    "stacking).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "ogn-141-298 — 'When you play me, buff up to two other friendly units.' " +
        "(rules 383.4.a, 403.2, 355.13, 355.9.b, 823.1.b)",
      targets: [upToTwoOtherFriendlyUnits],
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        for (const targetId of item.targetInstanceIds) {
          const unit = boardUnit(state, targetId);
          if (unit === undefined || unit.controllerId !== item.controllerId) {
            ctx.log(`Kinkou Monk: ${targetId} is no longer a friendly Board unit — skipped (359.3.e.5)`);
            continue;
          }
          const buffed = buffUnit(state, targetId, appliedByItem(item));
          ctx.log(
            buffed
              ? `Kinkou Monk: buffs ${targetId} (+1 Might)`
              : `Kinkou Monk: ${targetId} already has a buff (no stacking, 823.1.b)`,
          );
        }
      },
    },
  ],
};

/**
 * Register Kinkou Monk (idempotent; module side effect, like every other
 * cards-*.ts batch). A playable Unit → GLOBAL registry.
 */
export function registerTriggerUpToNUnits(): void {
  if (getCardDefinition(KINKOU_MONK_ENTITY_ID) === undefined) {
    registerCard(KinkouMonk);
  }
}

registerTriggerUpToNUnits();
