/**
 * Battlefield family 1 (BATTLEFIELD-FAMILY-1, 20261119) — two Battlefield-sourced mechanism families,
 * each carried by one real consumer card.
 *
 *  FAMILY A — delayed "end of this turn" effect (Targon's Peak, ogn-289-298):
 *    "When you conquer here, ready up to 2 runes at the end of this turn."
 *    Implemented by the NEW delayed kind `readyRunesAtEnd` (delayed-effect.ts): the conquer Score ability
 *    schedules a Delayed Ability for the current turn; it resolves in the Ending Step (317.1) through the
 *    ordinary Delayed-Ability Chain path and offers the controller a rune choice.
 *
 *  FAMILY B — Battlefield spellPlayed routed to the player who played the spell (Abandoned Hall, unl-205-219):
 *    "When a player plays a spell, they may give a unit they control here +1 [M] this turn."
 *    Implemented by the `routeToSpellPlayer` trigger flag (carddefs.ts) + `collectBattlefieldSpellPlayedRoutedTriggers`
 *    (triggers.ts): the acting player is the spell's player, not the Battlefield's controller. The printed
 *    text carries NO once-per-turn limit, so no per-player window is modelled (原文为准).
 *
 * Uses the effective rules text for cards-20261031.
 */
import type { CardDefinition, ResolveContext, TriggerTargetSpec } from "./carddefs.js";
import { getCardDefinition, registerBattlefieldCard } from "./carddefs.js";
import { scheduleDelayedEffect } from "./delayed-effect.js";
import { attachCardToUnit, findBoardCard } from "./gear.js";
import { modifyMight } from "./effects.js";
import { SPELL_PLAYED_TRIGGER_WHEN, findBoardInstance } from "./triggers.js";
import type { GameState } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

/** Battlefields are never played: they print no cost. 0 is the inert placeholder. */
const BATTLEFIELD_COST = { energy: 0, powerAmount: 0, powerDomain: "Colorless" };

// ─── Family A · Targon's Peak ──────────────────────────────

/** Entity id as used by canonical-entity-ids.ts (the printed name is "Targon's Peak"). */
export const TARGONS_PEAK_ENTITY_ID = "Targons Peak::Battlefield";

/** Maximum number of exhausted runes the controller may ready. */
export const TARGONS_PEAK_RUNES = 2;

/**
 * Targon's Peak — ogn-289-298 (Origins #289, Battlefield, Colorless).
 *   "When you conquer here, ready up to 2 runes at the end of this turn."
 *
 * Conquer is the Battlefield's own Score ability (473.2.a, source = `bf:<index>`, acting player = the
 * scorer per 383.4.c.2.b). "at the end of this turn" is a Delayed Ability created now (359.3.f.3):
 * `scheduleDelayedEffect` records it for `state.turnCount`, so it is generated only in THIS turn's Ending
 * Step (317.1) and never carries over (enqueueDelayedEffects drops records of other turns). Created during
 * the Ending Phase it is not generated at all (359.3.e.16, handled by scheduleDelayedEffect).
 */
export const TargonsPeak: CardDefinition = {
  entityId: TARGONS_PEAK_ENTITY_ID,
  name: "Targon's Peak",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "delayed-effect", "rune"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: effective ogn-289-298 — ready up to 2 runes at the end of this turn. " +
    "473.2.a (Conquer Score ability), 383.4.c.2.b (scorer acts), 317.1 (Ending Step), 359.3.f.3 / " +
    "359.3.e.16 (delayed ability for this turn only), 416.1.b (only exhausted runes ready)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      ruleBasis:
        "core-20261009: effective ogn-289-298 — ready up to 2 runes at the end of this turn. " +
        "(473.2.a, 383.4.c.2.b, 359.3.f.3, 317.1, 416.1.b)",
      targets: [],
      resolve: (ctx: ResolveContext) => {
        // "you" = the scorer, the Chain item's controller for a Battlefield Score ability (383.4.c.2.b).
        const record = scheduleDelayedEffect(ctx.state, {
          kind: "readyRunesAtEnd",
          sourceSpell: { entityId: TARGONS_PEAK_ENTITY_ID, instanceId: ctx.item.instanceId },
          controller: ctx.item.controllerId,
        });
        if (record === undefined) {
          ctx.log("Targon's Peak: conquered during the Ending Phase — ready 2 runes not generated (359.3.e.16)");
          return;
        }
        ctx.log(
          `Targon's Peak: player ${ctx.item.controllerId} conquered — ready up to ${String(TARGONS_PEAK_RUNES)} rune(s) ` +
            `at the end of this turn (359.3.f.3, 317.1)`,
        );
      },
    },
  ],
};

// ─── Family B · Abandoned Hall ──────────────────────────────

/** Entity id as used by canonical-entity-ids.ts. */
export const ABANDONED_HALL_ENTITY_ID = "Abandoned Hall::Battlefield";

/** Printed "+1 [M] this turn". */
export const ABANDONED_HALL_MIGHT_BONUS = 1;

/** A non-hidden Unit at a Battlefield (a facedown card is not a Unit, 355.9.a.3). */
function isUnitAtBattlefield(state: GameState, instanceId: string): boolean {
  const card = findBoardInstance(state, instanceId);
  return card !== undefined && isUnitInstance(card) && card.hidden !== true && card.zone === "battlefield";
}

/**
 * "a unit they control here" — `scopeToSourceBattlefield` pins the pool to THIS Battlefield (the synthetic
 * `bf:<index>` source); `isValid` pins it to the player who played the spell (the trigger's controller,
 * which the routing sets to `event.playerId`).
 */
const UNIT_THEY_CONTROL_HERE: TriggerTargetSpec = {
  description: "a unit they control here",
  countMin: 1,
  countMax: 1,
  sourceZones: ["battlefield"],
  scopeToSourceBattlefield: true,
  isValid: (state, instanceId, _chosen, controllerId) => {
    if (!isUnitAtBattlefield(state, instanceId)) return false;
    const unit = findBoardInstance(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

/**
 * Abandoned Hall — unl-205-219 (Unleashed #205, Uncommon, Colorless Battlefield).
 *   "When a player plays a spell, they may give a unit they control here +1 [M] this turn."
 *
 * 383.4.a / P1 (`spellPlayed`, fulfilled by ANY player's spell), 190.6.b / 383.3.a ("they" = the player who
 * played the spell: the routed acting player), "may" = optional (403.1 / 383.3.a.2), "a unit they control
 * here" = a Unit at this Battlefield controlled by that player (355.9; facedown is not a Unit), 143.2.c /
 * 317.2.c (+1 [M] until the Ending Phase). No once-per-turn limit exists in the printed text.
 */
export const AbandonedHall: CardDefinition = {
  entityId: ABANDONED_HALL_ENTITY_ID,
  name: "Abandoned Hall",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "targeting", "temporary-modifier", "turn-expiration"],
  // Empty: a non-empty supportNotes is a PARTIAL marker and blocks strict readiness.
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-205-219 — 'When a player plays a spell, they may give a unit they control here " +
    "+1 [M] this turn.' — 383.4.a / P1 (spellPlayed, any player), 190.6.b / 383.3.a (acting player = " +
    "the spell's player), 403.1 (optional), 355.9 ('a unit they control here'), 143.2.c / 317.2.c (+1 [M])",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: SPELL_PLAYED_TRIGGER_WHEN,
      routeToSpellPlayer: true,
      optional: true,
      ruleBasis:
        "core-20261009: unl-205-219 — 'When a player plays a spell, they may give a unit they control here " +
        "+1 [M] this turn.' (383.4.a, 190.6.b, 383.3.a, 403.1, 355.9, 143.2.c, 317.2.c)",
      targets: [UNIT_THEY_CONTROL_HERE],
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        if (targetId === undefined || !isUnitAtBattlefield(ctx.state, targetId)) {
          ctx.log("Abandoned Hall: target is no longer a unit here — Might not changed (359.3.e.5)");
          return;
        }
        const target = findBoardInstance(ctx.state, targetId);
        if (target === undefined || target.controllerId !== ctx.item.controllerId) {
          ctx.log("Abandoned Hall: target is no longer controlled by the spell's player — ignored (359.3.e.5)");
          return;
        }
        modifyMight(
          ctx.state,
          targetId,
          ABANDONED_HALL_MIGHT_BONUS,
          "untilEndOfTurn",
          ABANDONED_HALL_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(
          `Abandoned Hall: player ${ctx.item.controllerId} played a spell — ${targetId} gains +${String(ABANDONED_HALL_MIGHT_BONUS)} [M] this turn (143.2.c)`,
        );
      },
    },
  ],
};

/** Register both battlefield family-1 cards (global scope). Idempotent. */
export function registerBattlefieldFamily1Definitions(): void {
  const forge = "Forge of the Fluft::Battlefield";
  if (!getCardDefinition(forge)) registerBattlefieldCard({
    entityId: forge, name: "Forge of the Fluft", cardType: "Battlefield", cost: BATTLEFIELD_COST,
    targets: [], requires: ["continuous-effect", "activated-ability", "exhaust", "gear-attach"],
    resolve: () => {}, ruleBasis: "core-20261009, sfd-208-221, 434 / 435",
    friendlyLegendActivatedGrantsWhileControlled: [{ entityId: forge, abilityIndex: 0, granted: true }],
    grantsActivatedAbilities: [{ costExhaust: true, effectText: "Attach an Equipment you control to a unit you control.",
      targets: [{ kind: "gear", scope: "friendly", location: "board", equipment: true },
        { kind: "unit", scope: "friendly", location: "board" }],
      resolve: ({ state, targetInstanceIds, playerId }) => {
        const gear = findBoardCard(state, targetInstanceIds![0]!);
        const unit = findBoardCard(state, targetInstanceIds![1]!);
        if (gear && unit && gear.controllerId === playerId && unit.controllerId === playerId && isUnitInstance(unit)) {
          attachCardToUnit(state, gear, unit, playerId);
        }
      },
    }],
  });
  if (!getCardDefinition("Reckoners Arena::Battlefield")) registerBattlefieldCard({
    entityId: "Reckoners Arena::Battlefield", name: "Reckoner's Arena", cardType: "Battlefield", cost: BATTLEFIELD_COST,
    targets: [], requires: ["triggered-ability"], resolve: () => {}, ruleBasis: "ogn-286-298 / 383.4.g.1–2",
    triggeredAbilities: [{ when: "held", captureEventBattlefield: true, ruleBasis: "When you hold here, activate the conquer effects of units here.",
      effects: [{ op: "activateUnitScoreEffectsHere", kind: "conquered" }] }],
  });
  if (getCardDefinition(TARGONS_PEAK_ENTITY_ID) === undefined) registerBattlefieldCard(TargonsPeak);
  if (getCardDefinition(ABANDONED_HALL_ENTITY_ID) === undefined) registerBattlefieldCard(AbandonedHall);
}
