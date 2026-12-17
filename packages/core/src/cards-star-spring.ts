/**
 * Star Spring — unl-215-219 (Battlefield, Uncommon, Colorless).
 *
 * Official text (cards-20261031.json, verbatim):
 *   "The first time a player plays a non-token unit here each turn, they may
 *    move another unit they control here to its base."
 *
 * Rule basis (core-20261009):
 *  - 383.2.a / 383.3.a: the Battlefield is the source; the ability acts for the
 *    player who played the Unit ("they"), not for the Battlefield's controller.
 *    Collected by `triggers.ts::collectBattlefieldFirstPlayTriggers`.
 *  - 383.3.e.1 / 317.2: "first time each turn" per player per Battlefield — the
 *    window lives in the per-turn `triggerPerformances` ledger (`firstPlayKey`).
 *  - 185.1: a token is not a card; a token play never opens the window.
 *  - 383.4.a: "plays a unit here" = the `unitPlayed` event with
 *    `zone === "battlefield"` and `battlefieldIndex` naming this Battlefield.
 *  - 355.9.b: "another unit" excludes the Unit whose play fired the ability
 *    (`excludeEventSource`).
 *  - 383.2.a.1 / 403.1 / 403.2: "they may" — an optional ability. The engine
 *    never assumes the choice; the controller accepts or declines through
 *    `finalizeTrigger`.
 *  - 355.4 / 144.4.b: "move … to its base" is an effect Move from the Battlefield
 *    to the Base (the `moveUnitToDestination` primitive used by the other
 *    "move … to its base" cards), so the `moved` event fires as for any Move.
 */
import type { CardDefinition, ResolveContext, TriggerTargetSpec } from "./carddefs.js";
import { getCardDefinition, registerBattlefieldCard } from "./carddefs.js";
import { moveUnitToDestination } from "./primitives-prod-mv.js";
import { findBoardInstance, UNIT_PLAYED_TRIGGER_WHEN } from "./triggers.js";
import { isUnitInstance } from "./unit-type.js";

export const STAR_SPRING_ENTITY_ID = "Star Spring::Battlefield";

/** Battlefields are never played: they print no cost. 0 is the inert placeholder. */
const STAR_SPRING_COST = { energy: 0, powerAmount: 0, powerDomain: "Colorless" };

/**
 * "another unit they control here" — a non-hidden Unit on the Battlefield that
 * the ability is scoped to, controlled by the acting player, and not the Unit
 * whose play fired the ability (`excludeEventSource`, 355.9.b).
 */
const ANOTHER_UNIT_THEY_CONTROL_HERE: TriggerTargetSpec = {
  description: "another unit you control here",
  countMin: 1,
  countMax: 1,
  sourceZones: ["battlefield"],
  scopeToSourceBattlefield: true,
  excludeEventSource: true,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findBoardInstance(state, instanceId);
    return (
      unit !== undefined &&
      isUnitInstance(unit) &&
      unit.zone === "battlefield" &&
      unit.hidden !== true &&
      unit.controllerId === controllerId
    );
  },
};

/**
 * Star Spring (unl-215-219). See the file header for the rule basis.
 */
export const StarSpring: CardDefinition = {
  entityId: STAR_SPRING_ENTITY_ID,
  name: "Star Spring",
  cardType: "Battlefield",
  cost: STAR_SPRING_COST,
  targets: [],
  requires: ["triggered-ability", "targeting", "move"],
  // Empty by design: any supportNotes entry counts as a readiness block
  // (compiler real-deck-readiness.ts supportNotesBlock). Status is documented in
  // the file header above.
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-215-219; 'The first time a player plays a non-token unit " +
    "here each turn, they may move another unit they control here to its base.' — " +
    "383.2.a / 383.3.a (the playing player acts), 383.3.e.1 (first time each turn), " +
    "185.1 (token excluded), 383.4.a (plays a unit here), 355.9.b ('another'), " +
    "383.2.a.1 / 403.2 (may), 355.4 / 144.4.b (move to base).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: UNIT_PLAYED_TRIGGER_WHEN,
      firstPlayEachTurnPerPlayer: true,
      optional: true,
      ruleBasis:
        "core-20261009: unl-215-219 — 'The first time a player plays a non-token unit " +
        "here each turn, they may move another unit they control here to its base.' " +
        "(383.2.a, 383.3.a, 383.3.e.1, 185.1, 383.4.a, 355.9.b, 403.2, 355.4)",
      targets: [ANOTHER_UNIT_THEY_CONTROL_HERE],
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        if (targetId === undefined) {
          ctx.log("Star Spring: no unit chosen — instruction ignored (383.2.a.1)");
          return;
        }
        const outcome = moveUnitToDestination(ctx.state, targetId, "base");
        if (!outcome.moved) {
          ctx.log(
            `Star Spring: ${targetId} could not be moved to its base (${outcome.reason}) — instruction ignored (359.3.e.5)`,
          );
          return;
        }
        ctx.log(`Star Spring: ${targetId} moved from here to its base (355.4 / 144.4.b)`);
      },
    },
  ],
};

/** Star Spring is a standard (non-RAD) printing: registered in the battlefield scope, idempotent. */
export function registerStarSpring(): void {
  if (getCardDefinition(STAR_SPRING_ENTITY_ID) === undefined) {
    registerBattlefieldCard(StarSpring);
  }
}
