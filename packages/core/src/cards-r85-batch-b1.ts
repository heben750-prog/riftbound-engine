/**
 *
 * Printed text (errata OGNERRATA-20251027-31, newText — authoritative):
 *   "If a friendly unit would die, kill this instead. Heal that unit, exhaust it, and recall it.
 *    (Send it to base. This isn't a move.)"
 * The snapshot `cards-20260909.json` still carries the pre-errata oldText ("The next time … Recall that
 * unit exhausted."). The snapshot is NOT replaced (SHA-locked); the errata newText drives behaviour:
 * a Recall without Heal would leave the lethal damage on the unit and the next cleanup would kill it again.
 *
 * registered consumer of the existing `kill` event (`KillEvent`, replacement.ts). Its substitution mirrors
 * Guardian Angel (effects.ts): kill the Gear itself (killGear, reason "death-replacement" = no second
 * window), then Heal, Exhaust and Recall the unit. The Gear leaving the board IS the one-shot record:
 * a face-up Zhonya on the Board can protect at most one death.
 *
 * Rule basis: 369–370 (replacement; 370.1.a.1 substitution), 370.2 (each effect once per event),
 * 370.3 (applies while the source is face-up on the Board), 372 (multiple
 * applicable effects are ordered by the affected object's controller via pendingReplacementChoice),
 * 357.2.a (a replaced cost is still paid), 143.3.b.1 (Heal), 416.2 (Exhaust), 454/456 (Recall),
 * 811.1.a (Hidden on Gear). Hide / play-from-facedown are SUPPORTED for this card: 811.1.a + R-A-HIDDEN
 * (hidden.ts::HIDDEN_GEAR_MODE_ENTITY_IDS, Hide into the Facedown Zone) and R-A-HIDDEN-PLAY (811.1.b /
 * 811.1.d.1.a, play-from-hidden.ts). Evidence: tests/zhonya-hidden.test.ts (hide, play-from-facedown,
 * Pack-of-Wonders refusal, cost-shortfall refusal) and tests/hidden-play-gear.test.ts / hidden-gear-facedown.test.ts.
 *
 * Registered by `registerR85BatchB1()` (idempotent), wired from cards-real.ts.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { exhaustEffect, findUnit, healEffect } from "./effects.js";
import { boardGears, killGear, recallUnitToBase } from "./gear.js";
import { registerReplacementEffect, type KillEvent, type PendingEvent } from "./replacement.js";
import type { CardInstance, GameState } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

export const ZHONYAS_HOURGLASS_ENTITY_ID = "Zhonyas Hourglass::Gear";
export const ZHONYAS_HOURGLASS_REPLACEMENT_ID = "zhonyas-hourglass:death";

export const ZhonyasHourglass: CardDefinition = {
  entityId: ZHONYAS_HOURGLASS_ENTITY_ID,
  name: "Zhonya's Hourglass",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Calm" },
  // No [Equip] on Zhonya: `equippable: false` keeps it out of the Equip enumeration (Poro Snax precedent).
  gear: { mightBonus: 0, equipCost: { energy: 0, powerAmount: 0, powerDomain: "Calm" }, equippable: false },
  targets: [],
  // "recall" is not an IMPLEMENTED_MECHANICS token (Recall primitive = gear.ts::recallUnitToBase, 454/456); only vocabulary tokens are listed.
  requires: ["gear", "replacement-effect", "heal", "exhaust", "hidden"],
  ruleBasis:
    "core-20261009: ogn-077-298 errata OGNERRATA-20251027-31 newText: 'If a friendly unit would die, kill this " +
    "instead. Heal that unit, exhaust it, and recall it. (Send it to base. This isn't a move.)' — 369–370.1.a.1 " +
    "(replacement), 370.2 (once per event), 370.3 (applicable zone), 372 (controller orders multiple effects), " +
    "357.2.a (cost still paid), 143.3.b.1 (Heal), 416.2 (Exhaust), 454/456 (Recall), 811.1.a (Hidden on Gear).",
  resolve: () => {
    // Gear never resolves as a Chain item (no activated/triggered ability; replacement only).
    throw new Error("Zhonyas Hourglass::Gear has no chain-resolve path (replacement effect only)");
  },
};

function activeZhonyasFor(state: GameState, kill: KillEvent): CardInstance[] {
  return boardGears(state, kill.snapshot.controllerId).filter(
    gear => gear.entityId === ZHONYAS_HOURGLASS_ENTITY_ID && gear.instanceId !== kill.card.instanceId,
  );
}

function killEventOf(event: PendingEvent): KillEvent | undefined {
  return event.kind === "kill" ? event : undefined;
}

let registered = false;

/** Idempotent; wired from cards-real.ts (no import-time registration of the card itself). */
export function registerR85BatchB1(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(ZhonyasHourglass.entityId)) registerCard(ZhonyasHourglass);
  registerReplacementEffect({
    id: ZHONYAS_HOURGLASS_REPLACEMENT_ID,
    sourceEntityId: ZHONYAS_HOURGLASS_ENTITY_ID,
    appliesTo: (state, event) => {
      const kill = killEventOf(event);
      if (!kill || !isUnitInstance(kill.card)) return false;
      return activeZhonyasFor(state, kill).length > 0;
    },
    // 372: each face-up Zhonya is a separate effect; the controller picks which one applies.
    candidateKeys: (state, event) => {
      const kill = killEventOf(event);
      if (!kill || !isUnitInstance(kill.card)) return [];
      return activeZhonyasFor(state, kill).map((z) => z.instanceId);
    },
    replace: (state, event, sourceKey) => {
      const kill = killEventOf(event);
      if (!kill) throw new Error("zhonyas-hourglass replacement: non-kill event");
      const dying = kill.card;
      // Identity assertion (same discipline as Guardian Angel): the unit must still be the live object.
      if (findUnit(state, dying.instanceId) !== dying) {
        throw new Error(
          `zhonyas-hourglass replacement: unit ${dying.instanceId} identity mismatch — stale reference`,
        );
      }
      const zhonya = activeZhonyasFor(state, kill).find(
        (z) => sourceKey === undefined || z.instanceId === sourceKey,
      );
      if (!zhonya) {
        // appliesTo said yes a moment ago; a missing Gear means state moved underneath us. Fail loud.
        throw new Error(
          `zhonyas-hourglass replacement: source Gear disappeared for ${dying.instanceId}`,
        );
      }
      state.resolutionTraces.push(
        `death-replaced:${zhonya.entityId}@${dying.instanceId} (${kill.cause})`,
      );
      // ① Kill this (the Gear goes to Trash; "death-replacement" implies skipReplacement — no second window).
      killGear(state, zhonya, "death-replacement");
      state.resolutionTraces.push(`gear-replacement:${zhonya.entityId}:kill@${dying.instanceId}`);
      // ② Heal that unit (143.3.b.1) — without this the lethal damage stays on the unit.
      healEffect(state, dying.instanceId);
      state.resolutionTraces.push(`gear-replacement:${zhonya.entityId}:heal@${dying.instanceId}`);
      // ③ Exhaust it (416.2).
      exhaustEffect(state, dying.instanceId, kill.snapshot.controllerId);
      state.resolutionTraces.push(`gear-replacement:${zhonya.entityId}:exhaust@${dying.instanceId}`);
      // ④ Recall it to Base (454/456; not a move — no move triggers).
      recallUnitToBase(state, dying);
      state.resolutionTraces.push(`gear-replacement:${zhonya.entityId}:recall@${dying.instanceId}`);
    },
  });
}
