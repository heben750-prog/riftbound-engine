/**
 * Combat target slice — two real cards that close the last gaps of their
 * mechanics:
 *
 *  - Last Stand::Spell (ogn-069-298, Origins #069, Rare, Calm). 3 Energy + 1
 *    Calm Power. Printed:
 *      "[Action] (Play on your turn or in showdowns.) Double a friendly unit's
 *       Might this turn. Give it [Temporary]. (Kill it at the start of its
 *       controller's Beginning Phase, before scoring.)"
 *    Gap closed: target-selection of ONE friendly Board Unit (355.9).
 *
 *  - Nidalee - Cat Form::Unit (unl-114-219, Unleashed #114, Rare, Body).
 *    3 Energy + 1 Body Power, Might 4. Printed:
 *      "[Ambush] (You may play me as a [Reaction] to a battlefield where you
 *       have units.) When I win a combat, draw 1. (I win if I remain after
 *       combat.)"
 *    Gap closed: the `combatWon` trigger window (468.3 / 383). The combat
 *    finalizer (combat.ts) enqueues it for the winning side only.
 *
 * from the brief.
 *
 * Registration is explicit: `registerCombatTargetSliceCards()`, called once
 * from index.ts. Importing this module registers nothing.
 */
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { CardInstance, GameState } from "./types.js";
import { drawCards, effectiveMight, findUnit, modifyMight } from "./effects.js";
import { COMBAT_WON_TRIGGER_WHEN } from "./triggers.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared board lookups ───────────────────────────────────

/** A Unit physically on the Board (Base or Battlefield; 355.9.a.1). */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (!unit || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

/** "a friendly unit" — a Board Unit controlled by the spell's controller. */
const friendlyBoardUnit: TargetSpec = {
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

// ─── Last Stand (ogn-069-298) ───────────────────────────────

export const LAST_STAND_ENTITY_ID = "Last Stand::Spell";

export const LastStand: CardDefinition = {
  entityId: LAST_STAND_ENTITY_ID,
  name: "Last Stand",
  cardType: "Spell",
  timing: ["action"],
  // 131.2: 3 Energy + 1 Calm Power.
  cost: { energy: 3, powerAmount: 1, powerDomain: "Calm" },
  targets: [friendlyBoardUnit],
  requires: [
    "targeting",
    "buff",
    "temporary-modifier",
    "turn-expiration",
    "temporary-keyword",
    "power-payment",
    "showdown-timing",
  ],
  supportNotes: [],
  ruleBasis:
    "ogn-069-298; '[Action] Double a friendly unit's Might this turn. Give it " +
    "[Temporary].'; rules 159.2.a (Action, playable in showdowns), 355.9 " +
    "(friendly unit target), 143.2.c (temporary Might modifier), 317.2.c ('this " +
    "turn' expires), 816.1.b (Temporary: killed in the controller's Beginning " +
    "Step, before scoring), 479.4 (Might doubled from the CURRENT Might, " +
    "including existing modifiers).",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
    if (targetId === undefined || unit === undefined) {
      // 359.3.e.5: the target left before resolution — the instruction has no object.
      ctx.log("Last Stand: target mistargeted — Might and [Temporary] ignored (359.3.e.5)");
      return;
    }
    // 479.4: double the Might the unit has NOW (base + every modifier in place).
    const current = effectiveMight(ctx.state, unit);
    modifyMight(
      ctx.state,
      targetId,
      current,
      "untilEndOfTurn",
      ctx.item.entityId,
      ctx.item.instanceId,
    );
    // 816.1.b: the unit gains [Temporary] on the instance (same field
    // Momentary Companion uses); turn.ts kills it at its controller's Beginning Phase.
    unit.temporary = true;
    ctx.log(
      `Last Stand: doubled ${targetId} from ${current} to ${current * 2} Might this turn and gave it [Temporary] (816.1.b)`,
    );
  },
};

// ─── Nidalee - Cat Form (unl-114-219) ───────────────────────

export const NIDALEE_CAT_FORM_ENTITY_ID = "Nidalee Cat Form::Unit";

export const NidaleeCatForm: CardDefinition = {
  entityId: NIDALEE_CAT_FORM_ENTITY_ID,
  name: "Nidalee - Cat Form",
  cardType: "Unit",
  // 131.2: 3 Energy + 1 Body Power.
  cost: { energy: 3, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  requires: ["ambush", "triggered-ability", "draw"],
  supportNotes: [],
  ruleBasis:
    "unl-114-219; '[Ambush] When I win a combat, draw 1.' — 822.1 (Ambush, " +
    "Reaction to a battlefield where you have units), 468.3 (combat result: the " +
    "side with Units remaining wins), 383.2.c.1 (source must still be on the " +
    "Board), 383.3.a (controller at trigger time), 383.1.b (one trigger per " +
    "combat), 'I win if I remain after combat' (reminder).",
  resolve: () => {},
  triggeredAbilities: [
    {
      // 468.3: produced ONLY by combat.ts via triggers.ts::enqueueCombatWonTriggers.
      when: COMBAT_WON_TRIGGER_WHEN,
      // 383.2.b: the Effect is "draw 1", executed at Chain resolution.
      // 359.3.f.3: winning presence was established by the combat producer;
      // drawing does not require Nidalee to remain on the Board afterwards.
      resolve: (ctx: ResolveContext) => {
        drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log(`Nidalee - Cat Form ${ctx.item.instanceId}: won a combat — drew 1`);
      },
      ruleBasis:
        "unl-114-219 'When I win a combat, draw 1.' (468.3, 383.2.b Effect, 383.2.c.1/2)",
    },
  ],
};

/** Every definition this module owns, in registration order. */
export const COMBAT_TARGET_SLICE_DEFINITIONS: readonly CardDefinition[] = [
  LastStand,
  NidaleeCatForm,
];

/** Explicit, idempotent registration (called once from index.ts). */
export function registerCombatTargetSliceCards(): void {
  for (const def of COMBAT_TARGET_SLICE_DEFINITIONS) {
    if (hasCardDefinition(def.entityId)) continue;
    registerCard(def);
  }
}
