/**
 * Trigger choose-one (modal) batch — Buhru Captain (sfd-091-221) is the first
 * card on the modal trigger shape (one choose-one set, no targets).
 *
 *   - Buhru Captain — "When you play me, you may draw 1 or buff me. (To buff a
 *     unit, give it a +1 [M] buff if it doesn't already have one.)"
 *     Condition = `played` (383.4.a / 383.4.a.2). Choice = exactly one of the
 *     declared modes `draw` / `buff`, made while PLAYING the ability (403.2).
 *     `draw`  → effects.ts::drawCards (1 card, Burn Out aware, 431).
 *     `buff`  → buffs.ts::buffUnit on itself (823.1.b, no stacking).
 *
 * The chosen mode travels `finalizeTrigger.chosenMode` → queue entry
 * `chosenMode` → `ChainItem.chosenMode`; it is never a Card target. No
 * GameState field is added.
 *
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { getCardDefinition, registerCard } from "./carddefs.js";
import { buffUnit } from "./buffs.js";
import { drawCards } from "./effects.js";
import { findBoardInstance } from "./triggers.js";
import type { CardInstance, GameState } from "./types.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

export const BUHRU_CAPTAIN_ENTITY_ID = "Buhru Captain::Unit";

/** The two declared modes; the order is the enumeration order (finalize output). */
export const BUHRU_CAPTAIN_MODES = ["draw", "buff"] as const;

/** A non-hidden Board Unit (Base or Battlefield), never a facedown card (811.1.c.1). */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findBoardInstance(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit) || unit.hidden) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

/**
 * Buhru Captain — sfd-091-221 (Spiritforged #091, Common, Body). Unit.
 * Printed: 3 Energy, 1 Body Power, Might 3.
 * "When you play me, you may draw 1 or buff me."
 */
export const BuhruCaptain: CardDefinition = {
  entityId: BUHRU_CAPTAIN_ENTITY_ID,
  name: "Buhru Captain",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "buff"],
  supportNotes: [],
  ruleBasis:
    "sfd-091-221; 'When you play me, you may draw 1 or buff me. (To buff a unit, " +
    "give it a +1 [M] buff if it doesn't already have one.)' — rules 383.4.a/" +
    "383.4.a.2 (played), 403.2 (choice made while playing), 823.1.b (buff, no " +
    "stacking), 431 (draw via drawCards).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      optional: true,
      modes: BUHRU_CAPTAIN_MODES,
      ruleBasis:
        "sfd-091-221 — 'When you play me, you may draw 1 or buff me.' " +
        "(rules 383.4.a, 403.2, 823.1.b, 431)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        if (item.chosenMode === "draw") {
          drawCards(state, item.controllerId, 1, ctx.rng);
          ctx.log("Buhru Captain: draws 1");
          return;
        }
        if (item.chosenMode === "buff") {
          // "buff me": the source is "me" — skipped if it left the Board first.
          const self = boardUnit(state, item.instanceId);
          if (self === undefined || self.controllerId !== item.controllerId) {
            ctx.log(`Buhru Captain: ${item.instanceId} is no longer a friendly Board unit — skipped (359.3.e.5)`);
            return;
          }
          const buffed = buffUnit(state, item.instanceId, appliedByItem(item));
          ctx.log(
            buffed
              ? `Buhru Captain: buffs itself (+1 Might)`
              : `Buhru Captain: already has a buff (no stacking, 823.1.b)`,
          );
          return;
        }
        // 403.2: finalizeTrigger rejects a missing or undeclared mode, so reaching
        // here is an engine bug — fail loud, never guess a mode.
        throw new Error(`Buhru Captain: no declared mode on the chain item (rule 403.2)`);
      },
    },
  ],
};

/**
 * Register Buhru Captain (idempotent; module side effect, like every other
 * cards-*.ts batch). A playable Unit → GLOBAL registry.
 */
export function registerTriggerModalUnits(): void {
  if (getCardDefinition(BUHRU_CAPTAIN_ENTITY_ID) === undefined) {
    registerCard(BuhruCaptain);
  }
}

registerTriggerModalUnits();
