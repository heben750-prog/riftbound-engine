/**
 * Prod-mv batch — move-to-destination family (P4).
 *
 * REGISTERED (Janna - Savior, PRIM-FORCED-MOVE 2026-11-19; Imposing Challenger, MOVE-B3 2026-11-20). The move primitive is in primitives-prod-mv.ts and is covered by prod-mv.test.ts.
 *
 * ALREADY REGISTERED (not re-registered): Reaver's Row — printed "Reavers Row::Battlefield" in the
 *   canonical list, registered as "Reaver's Row::Battlefield" (cards-b4-defend-battlefields.ts:141,
 *   legacy-entity-ids.ts:70). Its defend trigger already moves a friendly unit to base.
 *
 * NO LONGER BLOCKED (2026-11-19 header correction; earlier BLOCKED entries were stale):
 *   - Janna - Savior (sfd-053-221): registered below; "from here" is enforced by `scopeToSourceBattlefield`.
 *   - Azir - Sovereign (sfd-177-221): registered in cards-azir-batch.ts (token identity = `isTokenEntity`, tokens.ts).
 *
 * BLOCKED (not registered; file:line evidence):
 *   - Skyward Strike (unl-038-219) — "Move an enemy unit. [Level 6][>] [Stun] an enemy unit." The
 *       Level-6 Stun is a second, separate enemy target that is mandatory only at Level 6. There is no
 *       level-conditional target group: a target group is fixed at play time (355.9), and a countMin:0
 *       group would make the Stun optional when the card makes it mandatory. The Move part alone is
 *       expressible (requiresMoveDestination, actions.ts:7311; Showstopper precedent), but a partial
 *       card is not registered.
 *   - Yasuo - Unforgiven (opp-259-298) — ":rb_energy_2:, :rb_exhaust:: Move a friendly unit to or
 *       from its base." An activated ability has no Move-destination chooser: ActivatedTargetGroup
 *       admits only kind "unit" (activated.ts:83), and a Unit at base needs a Battlefield choice.
 *       Same finding as cards-g1-c.ts:45-50.
 *   - Loyal Pup (sfd-126-221) — "When you defend at a battlefield, you may move me there." Existing
 *       record cards-auto-b3.ts:40-43: the Unit-sourced defend trigger fires only while the Unit sits
 *       at the defended Battlefield, so the printed ability cannot fire from its base. Not re-fixed here.
 *   - Stealthy Pursuer (ogn-177-298 / opp-177-298) — "When a friendly unit moves from my location, I
 *       may be moved with it." The moved event is visible to `condition` only (carddefs.ts:477);
 *       `resolve` gets a ResolveContext (carddefs.ts:856-869) and a ChainItem (types.ts:970) with no
 *       triggering event, so the follower's destination is unknown at resolution. Reading the mover's
 *       location at resolution would guess when another effect moved it first. Needs a trigger-event seam.
 *   - Temptation (sfd-129-221) — "[Repeat] :rb_energy_2: Move an enemy unit to a location where there's
 *       a unit with the same controller." The destination filter is not per-card: legalMoveDestinationsFor
 *       (actions.ts:3615) returns every other Location, and validation (actions.ts:7311) checks no
 *       card-specific destination. The Repeat instruction also needs its own destination per repeat.
 *
 */
import type { CardDefinition, ResolveContext, TargetSpec, TriggerTargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { effectiveMight, fight, findUnit, healEffect, modifyMight, moveParticipant } from "./effects.js";
import { battlefieldSourceInstanceId, createReflexiveTrigger } from "./triggers.js";
import { hasFlowCost, registerFlowCost } from "./flow.js";
import type { GameState, PlayerId } from "./types.js";
import { moveUnitToDestination } from "./primitives-prod-mv.js";
import { moveGroupToChosenDestination } from "./move-destinations.js";
import { DiscardPauseSignal } from "./discard-signal.js";
import { beginMoveFriendlyUnitThereChoice, friendlyUnitsMoveCandidates } from "./sequential-choice.js";
import { materializeTargetSelector } from "./spec-v2.js";
import { isFaceUpUnit, isUnitInstance } from "./unit-type.js";

// ─── Janna - Savior (sfd-053-221) ─────────────────────────────

export const JANNA_SAVIOR_ENTITY_ID = "Janna Savior::Unit";

/** "an enemy unit at a battlefield" — another player's Unit on a Battlefield (not Base). */
const enemyUnitAtBattlefieldTrigger: TriggerTargetSpec = {
  description: "up to one enemy unit here",
  countMin: 0,
  countMax: 1,
  // "from here" = Janna's own Battlefield. Enforced at enumeration (actions.ts) and at finalize
  // (triggers.ts, rule 473.2 scope check) via the source instanceId — no isValid signature change.
  scopeToSourceBattlefield: true,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    return (
      unit !== undefined &&
      isUnitInstance(unit) &&
      unit.zone === "battlefield" &&
      unit.controllerId !== controllerId
    );
  },
};

/**
 * Janna - Savior — sfd-053-221 (Spiritforged, Rare). Unit, 3 Energy + 1 Power (Calm), 3 Might.
 *   "[Reaction] (Play any time, even before spells and abilities resolve, including to a battlefield
 *    you control.) When you play me, heal your units here, then move up to one enemy unit from here to its base."
 *
 * Rule basis:
 *  - 383.4.a: "When you play me" is a played-trigger of this Unit.
 *  - 355.9: the enemy Unit is a target chosen on the Chain (enemyUnitAtBattlefieldTrigger).
 *  - "here" is Janna's Battlefield at resolution. Janna at base has no "here": nothing happens.
 *  - 158.1: heal first, then move (ordered instructions).
 *  - 355.4 / 144.4.b: the Move is an effect Move to base (moveUnitToDestination).
 *  - 359.3.e.5: a target no longer at Janna's Battlefield is not moved (instruction ignored).
 */
export const JannaSavior: CardDefinition = {
  entityId: JANNA_SAVIOR_ENTITY_ID,
  name: "Janna - Savior",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "targeting", "heal", "move"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: sfd-053-221, SFERRATA-20260113-08; '[Reaction] When you play me, heal your units here, then move up to one enemy " +
    "unit from here to its base.' — 383.4.a (When you play me), 355.9 (target), 158.1 (heal, then move), " +
    "355.4 / 144.4.b (effect Move to base), 359.3.e.5 (no longer here: ignored).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [enemyUnitAtBattlefieldTrigger],
      resolvesIndependentInstructionsOnMistarget: true,
      ruleBasis:
        "SFERRATA-20260113-08 — 'When you play me, heal your units here, then move up to one enemy unit from here to its " +
        "base.' (383.4.a, 355.9, 158.1, 355.4, 359.3.e.5, 813.3.a)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const janna = findUnit(state, item.instanceId);
        const here = janna?.zone === "battlefield" ? janna.battlefieldIndex : undefined;
        if (here === undefined) {
          ctx.log("Janna Savior: not at a battlefield — no 'here', nothing healed or moved");
          return;
        }
        for (const unit of [...state.battlefields[here]!.units]) {
          if (unit.controllerId === item.controllerId && isUnitInstance(unit)) {
            healEffect(state, unit.instanceId);
          }
        }
        ctx.log(`Janna Savior: healed your units at battlefield ${here}`);

        const targetId = item.targetInstanceIds[0];
        const target = targetId === undefined ? undefined : findUnit(state, targetId);
        if (
          targetId === undefined ||
          target === undefined ||
          !isUnitInstance(target) ||
          target.zone !== "battlefield" ||
          target.battlefieldIndex !== here ||
          target.controllerId === item.controllerId
        ) {
          ctx.log("Janna Savior: target is no longer an enemy unit here — move ignored (359.3.e.5)");
          return;
        }
        const outcome = moveUnitToDestination(state, targetId, "base");
        ctx.log(
          outcome.moved
            ? `Janna Savior: moved ${targetId} from battlefield ${here} to its base (355.4)`
            : `Janna Savior: ${targetId} not moved (${outcome.reason})`,
        );
      },
    },
  ],
};

// ─── Imposing Challenger (unl-105-219) ─────────────────────────

export const IMPOSING_CHALLENGER_ENTITY_ID = "Imposing Challenger::Unit";

/**
 * "an enemy unit here with less Might than me" (355.9). `isValid` has no source parameter, so the
 * Board-Unit / enemy filter lives in isValid and the "here" + "less Might" halves are data flags
 * (`scopeToSourceBattlefield`, `mightLessThanSource`) read by the enumerator and the finalize validator.
 */
const enemyUnitHereWithLessMightTrigger: TriggerTargetSpec = {
  description: "an enemy unit here with less Might than me",
  countMin: 1,
  countMax: 1,
  scopeToSourceBattlefield: true,
  mightLessThanSource: true,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    return (
      unit !== undefined &&
      isUnitInstance(unit) &&
      unit.zone === "battlefield" &&
      unit.controllerId !== controllerId
    );
  },
};

/**
 * Imposing Challenger — unl-105-219 (Unleashed, Uncommon). Unit, 5 Energy + Body (no Power), 5 Might.
 *   "When I move, you may move an enemy unit here with less Might than me to a different battlefield."
 *
 * Rule basis:
 *  - 383.1 / 383.2: "When I move" — a completed Move of THIS Unit (the `moved` event, source-self).
 *  - 383.3.a / 403.1: "you may" — the controller decides at finalization; a decline changes nothing.
 *  - 355.9 / 403.2: the enemy Unit is a caster-chosen target; "here" = this Unit's Battlefield at
 *    finalization (scopeToSourceBattlefield, 355.10.a).
 *  - "less Might than me": CURRENT effective Might (143.2.c) of both Units, compared strictly
 *    (mightLessThanSource). Equal Might is not a legal target.
 *  - 355.4 / 355.4.a: the Move Destination is "a different battlefield" — the one the enemy Unit is NOT
 *    at. With two Battlefields that is the other index, so no destination choice is needed.
 *  - 359.3.e.5: at resolution the target is re-checked (still an enemy here, still less Might, still
 *    on the Board); if not, the Move is ignored.
 *  - 359.3.f.2: if this Unit is no longer at a Battlefield, "here" is null and nothing moves.
 */
export const ImposingChallenger: CardDefinition = {
  entityId: IMPOSING_CHALLENGER_ENTITY_ID,
  name: "Imposing Challenger",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["move", "triggered-ability", "targeting"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-105-219; 'When I move, you may move an enemy unit here with less Might than me to a " +
    "different battlefield.' — 383.1 / 383.2 (When I move), 383.3.a / 403.1 (you may), 355.9 (target), " +
    "355.10.a ('here'), 143.2.c (current Might), 355.4 / 355.4.a (Move Destination, a different battlefield), " +
    "359.3.e.5 / 359.3.f.2 (resolution re-check; 'here' is null off the Board).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "moved",
      optional: true,
      targets: [enemyUnitHereWithLessMightTrigger],
      ruleBasis:
        "unl-105-219 — 'When I move, you may move an enemy unit here with less Might than me to a different " +
        "battlefield.' (383.1, 403.1, 355.9, 355.4.a, 143.2.c, 359.3.e.5)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const challenger = findUnit(state, item.instanceId);
        if (
          challenger === undefined ||
          challenger.zone !== "battlefield" ||
          challenger.battlefieldIndex === undefined
        ) {
          ctx.log("Imposing Challenger: not at a battlefield — no 'here', nothing moved (359.3.f.2)");
          return;
        }
        const here = challenger.battlefieldIndex;
        const targetId = item.targetInstanceIds[0];
        const target = targetId === undefined ? undefined : findUnit(state, targetId);
        if (
          targetId === undefined ||
          target === undefined ||
          !isUnitInstance(target) ||
          target.zone !== "battlefield" ||
          target.battlefieldIndex !== here ||
          target.controllerId === item.controllerId ||
          effectiveMight(state, target) >= effectiveMight(state, challenger)
        ) {
          ctx.log("Imposing Challenger: target is no longer an enemy unit here with less Might — move ignored (359.3.e.5)");
          return;
        }
        // 355.4.a: "a different battlefield" — the Battlefield the target is not at (two Battlefields in a duel).
        const destination: number = here === 0 ? 1 : 0;
        const outcome = moveUnitToDestination(state, targetId, destination);
        ctx.log(
          outcome.moved
            ? `Imposing Challenger: moved ${targetId} from battlefield ${here} to battlefield ${destination} (355.4)`
            : `Imposing Challenger: ${targetId} not moved (${outcome.reason})`,
        );
      },
    },
  ],
};

// ─── Registration ─────────────────────────────────────────────

/** Global definitions of this batch, in registration order. */
export const PROD_MV_GLOBAL_DEFINITIONS: readonly CardDefinition[] = Object.freeze([JannaSavior, ImposingChallenger]);

/** Register every definition of this batch. Idempotent: an existing entity is left untouched. */
export function registerProdMvAll(): void {
  const tentacles = "Tricksy Tentacles::Spell";
  const enemyGroup: TargetSpec = {
    description: "any number of enemy units with the same controller and total Might 8 or less",
    countMin: 0, countMax: Number.MAX_SAFE_INTEGER,
    isValid: (state, id, chosen, player) => {
      const unit = findUnit(state, id);
      if (!unit || !isFaceUpUnit(unit) || (unit.zone !== "base" && unit.zone !== "battlefield") || unit.controllerId === player) return false;
      let total = effectiveMight(state, unit);
      for (const memberId of chosen) {
        const member = findUnit(state, memberId);
        if (!member || member.controllerId !== unit.controllerId) return false;
        total += effectiveMight(state, member);
      }
      return total <= 8;
    },
  };
  if (!hasCardDefinition(tentacles)) registerCard({
    entityId: tentacles, name: "Tricksy Tentacles", cardType: "Spell", timing: ["default"],
    cost: { energy: 4, powerAmount: 1, powerDomain: "Calm" },
    targets: [enemyGroup], requiresMoveDestination: "group", resolve: moveGroupToChosenDestination(enemyGroup),
    requires: ["targeting", "multi-target", "move", "forced-move", "power-payment", "default-timing"],
    ruleBasis: "core-20261009: unl-054-219 / 355.4, 355.9, 355.13, 359.3.e.5, 421",
  });
  const rage = "Dragons Rage::Spell";
  const rageRule = "core-20261009 ogn-258-298 / 355.4, 359.3.e.5, 388, 389.1, 418.6, 421";
  const otherEnemy: TriggerTargetSpec = {
    description: "another enemy unit at the moved unit's destination", countMin: 1, countMax: 1, cardTypes: ["Unit"],
    isValid: (state, id, _chosen, player, referents) => {
      const unit = findUnit(state, id);
      if (!unit || unit.hidden || unit.controllerId === player || id === referents?.[0]) return false;
      const location = unit.battlefieldIndex !== undefined && unit.zone === "battlefield"
        ? battlefieldSourceInstanceId(unit.battlefieldIndex) : unit.zone === "base" ? `base:${unit.controllerId}` : undefined;
      return location !== undefined && location === referents?.[2];
    },
  };
  if (!hasCardDefinition(rage)) registerCard({
    entityId: rage, name: "Dragon's Rage, Lee Sin", cardType: "Spell",
    cost: { energy: 4, powerAmount: 1, powerDomain: "Body", powerDomains: ["Body", "Calm"] },
    targets: [materializeTargetSelector({ kind: "chosenUnit", controller: "opponent" })], moveTargetCount: 1,
    requires: ["targeting", "move", "triggered-ability", "damage"], ruleBasis: rageRule,
    resolve: ctx => {
      const { state, item } = ctx;
      const destination = item.moveDestinations?.[0] ?? item.moveDestination;
      const source = moveParticipant(state, item.targetInstanceIds[0]!, item.targetLocationSnapshots?.[0]);
      if (destination === undefined || !source || source.hidden || source.controllerId === item.controllerId) return;
      if (moveUnitToDestination(state, source.instanceId, destination).moved) {
        const location = destination === "base" ? `base:${source.controllerId}` : battlefieldSourceInstanceId(destination);
        createReflexiveTrigger(ctx, 0, [source.instanceId, source.boardObjectKey!, location]);
      }
    },
    triggeredAbilities: [{ when: "reflexive", targets: [otherEnemy], ruleBasis: rageRule, resolve: ({ state, item }) => {
      const referents = item.reflexiveReferents;
      const source = referents && findUnit(state, referents[0]!);
      const other = item.targetInstanceIds[0];
      if (source && source.boardObjectKey === referents?.[1] && other && otherEnemy.isValid(state, other, [], item.controllerId, referents)) {
        fight(state, source.instanceId, other, rage);
      }
    } }],
  });
  const dash = "Shadow Dash::Spell";
  const friendlyUnits = (state: GameState, field: number, player: PlayerId) =>
    state.battlefields[field]!.units.filter(card => isUnitInstance(card) && !card.hidden && card.controllerId === player);
  if (!hasCardDefinition(dash)) registerCard({
    entityId: dash, name: "Shadow Dash", cardType: "Spell",
    cost: { energy: 2, powerAmount: 1, powerDomain: "Calm", powerDomains: ["Calm", "Order"] },
    targets: [materializeTargetSelector({ kind: "chosenUnit", controller: "opponent" })], requiresMoveDestination: true,
    moveDestinationAllowed: (state, destination, player) => typeof destination === "number" && friendlyUnits(state, destination, player).length > 0,
    requires: ["targeting", "move", "flow"], ruleBasis: "core-20261009 ven-148-166 / 355.4, 421, 829.1",
    resolve: ({ state, item }) => {
      const field = item.moveDestination;
      if (typeof field !== "number") return;
      const enemy = findUnit(state, item.targetInstanceIds[0]!);
      if (enemy && !enemy.hidden && enemy.controllerId !== item.controllerId && friendlyUnits(state, field, item.controllerId).length) {
        moveUnitToDestination(state, enemy.instanceId, field);
      }
      const allies = friendlyUnits(state, field, item.controllerId);
      if (allies.length === 2) for (const ally of allies) {
        modifyMight(state, ally.instanceId, 1, "untilEndOfTurn", dash, item.instanceId);
      }
    },
  });
  if (!hasFlowCost(dash)) registerFlowCost(dash, { energy: 5, powerAmount: 2, powerDomain: "Universal" });
  const call = "Call to Battle::Spell";
  if (!hasCardDefinition(call)) registerCard({
    entityId: call, name: "Call to Battle", cardType: "Spell", cost: { energy: 3, powerAmount: 0, powerDomain: "Body" },
    targets: [materializeTargetSelector({ kind: "chosenUnit", controller: "self" })], requiresMoveDestination: true,
    moveDestinationAllowed: (state, destination, player) => typeof destination === "number" && state.battlefields[destination]?.controllerId === player,
    requires: ["targeting", "move"], ruleBasis: "core-20261009: unl-101-219 / 355.4, 355.10, 421",
    resolve: ({ state, item }) => {
      const field = item.moveDestination;
      if (typeof field !== "number") return;
      const opponent = state.players.find(player => player.id !== item.controllerId)!;
      if (!item.sequentialChoiceAnswered) {
        const ally = findUnit(state, item.targetInstanceIds[0]!);
        if (ally?.controllerId === item.controllerId && state.battlefields[field]?.controllerId === item.controllerId) {
          moveUnitToDestination(state, ally.instanceId, field);
        }
      }
      const candidates = friendlyUnitsMoveCandidates(state, opponent.id, field);
      if (!item.sequentialChoiceAnswered && candidates.length > 1) {
        beginMoveFriendlyUnitThereChoice(state, item.chainItemId, opponent.id, field);
        throw new DiscardPauseSignal();
      }
      const mover = item.sequentialChoiceAnswered
        ? candidates.find(card => card.instanceId === item.sequentialChoiceInstanceId)
        : candidates[0];
      if (mover) moveUnitToDestination(state, mover.instanceId, field);
    },
  });
  for (const def of PROD_MV_GLOBAL_DEFINITIONS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
}
