/**
 * LEGEND-20 (G2) — Ahri, Nine-Tailed Fox (Legend; canonical `Ahri Nine Tailed Fox::Legend`).
 *
 *   "When an enemy unit attacks a battlefield you control, give it -1 Might this turn,
 *    to a minimum of 1 Might."
 *
 * Status: FULL — single triggered ability, Legend-zone source (sourceZone "legendZone").
 *
 * Rule basis (core-20261009):
 *  - 383.4.e.2 / 383.4.e: "attacks" is the attacker designation of a Unit (the `attacked` event). The Unit that
 *    gains the Attacker designation is the event subject; each attacking Unit is a separate fulfilment (383.1.b).
 *  - 174.2.b / 384.2: a Legend's ability is evaluated from its controller's Legend Zone.
 *  - 383.3.a / "a battlefield you control": the Battlefield's controller at the trigger pass is the Legend's
 *    controller, and the attacker is an ENEMY Unit (the attacking player is not the Legend's controller).
 *  - 143.2.c / 317.2.c: "-1 Might this turn, to a minimum of 1 Might" — the same minimum-1 clamp as
 *    `Ahri Inquisitive` (cards-r85-batch25.ts) / Orb of Regret.
 *
 * Attacker identity (LEGEND-20): the trigger shape `ENEMY_UNIT_ATTACKS_YOUR_BATTLEFIELD_TRIGGER_WHEN`
 * writes the attacking Unit's instance on the queue entry (`eventSourceInstanceId`), which finalizeTrigger carries
 * to the Chain item as `triggerEventSourceInstanceId`. Other `attacked` shapes are unchanged.
 *
 * Registered at module load (default registry), like `cards-legend-batch3.ts`.
 */
import type { CardDefinition, ResolveContext, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { effectiveMight, findUnit, modifyMight } from "./effects.js";
import { ENEMY_UNIT_ATTACKS_YOUR_BATTLEFIELD_TRIGGER_WHEN } from "./triggers.js";
import type { ChainItem } from "./types.js";

export const AHRI_NINE_TAILED_FOX_ENTITY_ID = "Ahri Nine Tailed Fox::Legend";

/** "give it -1 Might this turn" (printed reduction). */
export const AHRI_NINE_TAILED_FOX_MIGHT_REDUCTION = 1;

/** The attacking Unit's instance, carried on the Chain item (triggers.ts finalizeTrigger). */
function attackerSubjectOf(item: ChainItem): string | undefined {
  return (item as ChainItem & { triggerEventSourceInstanceId?: string }).triggerEventSourceInstanceId;
}

/**
 * "When an enemy unit attacks a battlefield you control, give it -1 Might this turn, to a minimum of 1 Might."
 * 383.4.e.2 (attack trigger, the attacker is the subject), 174.2.b / 384.2 (Legend Zone source), 143.2.c (-1 Might
 * this turn, minimum 1). No target is printed ("it" is the attacking Unit), so no targeting or cost is involved.
 */
const ahriNineTailedFoxAttackDebuff: TriggeredAbilityDefinition = {
  when: ENEMY_UNIT_ATTACKS_YOUR_BATTLEFIELD_TRIGGER_WHEN,
  sourceZone: "legendZone",
  ruleBasis:
    "core-20261009: ogn-255-298; 'When an enemy unit attacks a battlefield you control, give it -1 Might this turn, " +
    "to a minimum of 1 Might.' — 383.4.e.2 (attack; attacker is the event subject), 174.2.b / 384.2 (Legend Zone " +
    "source), 143.2.c (-1 Might this turn, minimum 1).",
  resolve: (ctx: ResolveContext) => {
    const attackerId = attackerSubjectOf(ctx.item);
    if (attackerId === undefined) {
      // The shape always carries the attacking Unit (383.4.e.2). Missing means a broken hand-off: fail loud.
      throw new Error("Ahri, Nine-Tailed Fox: attacking unit identity missing on the Chain item (383.4.e.2)");
    }
    const unit = findUnit(ctx.state, attackerId);
    if (unit === undefined) {
      ctx.log("Ahri, Nine-Tailed Fox: the attacking unit is no longer on the Board — nothing to reduce (383.2.c.2)");
      return;
    }
    // 143.2.c: reduce by the printed amount, but never below 1 Might.
    const reduction = Math.min(
      AHRI_NINE_TAILED_FOX_MIGHT_REDUCTION,
      Math.max(0, effectiveMight(ctx.state, unit) - 1),
    );
    if (reduction > 0) {
      modifyMight(
        ctx.state,
        unit.instanceId,
        -reduction,
        "untilEndOfTurn",
        AHRI_NINE_TAILED_FOX_ENTITY_ID,
        ctx.item.instanceId,
      );
    }
    ctx.log(`Ahri, Nine-Tailed Fox: enemy attack — ${reduction} Might removed (minimum 1; 143.2.c)`);
  },
};

export const AhriNineTailedFox: CardDefinition = {
  entityId: AHRI_NINE_TAILED_FOX_ENTITY_ID,
  name: "Ahri - Nine-Tailed Fox",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["triggered-ability", "temporary-modifier"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ogn-255-298; 'When an enemy unit attacks a battlefield you control, give it -1 Might this turn, " +
    "to a minimum of 1 Might.' — 383.4.e.2, 174.2.b / 384.2, 143.2.c.",
  resolve: () => {},
  triggeredAbilities: [ahriNineTailedFoxAttackDebuff],
};

let registered = false;

/** Register Ahri, Nine-Tailed Fox (default registry). Idempotent. */
export function registerLegendAhri(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(AhriNineTailedFox.entityId)) registerCard(AhriNineTailedFox);
}

registerLegendAhri();
