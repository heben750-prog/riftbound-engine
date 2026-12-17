/**
 * Round 21 · Stream B — the representative Empower card.
 * Round 25 · Stream D — its combat-end trigger now resolves ON the Chain.
 *
 *   Mournful Witness — ven-028-166. Unit (Calm, Common).
 *   Printed text (pinned 2026-09-09 snapshot):
 *     "When a combat that I was in ends, empower me. (I become Empowered if
 *      I'm not already.)[Empowered][>] I have +2 :rb_might:."
 *   Stats: 2 Energy, 0 Power, 2 Might, Calm.
 *
 * TWO PRINTED CLAUSES, ONE CARD:
 *  1. "When a combat that I was in ends, empower me." — a Triggered Ability
 *     (382-383) whose event is the END of a Combat the source participated in.
 *     The engine has exactly one combat-finalization entry point
 *     (`combat.ts::resolveCombat`, rule 468.7). That entry point snapshots the
 *     participants before damage, ends the combat, and then hands the snapshot
 *     to `empowerCombatEndParticipants`, which ENQUEUES one Pending trigger per
 *     still-on-Board Witness. The choice-free trigger is finalized onto the
 *     Chain by the ordinary trigger machinery (`autoFinalizeTriggers`), which
 *     gives the opponent the 377.3.b.2 Closed-State response window
 *     (338.1.a.2 / 340.1) BEFORE the Empower happens. Resolution re-applies the
 *     effect (`empower.ts::empowerUnit`) through the same FEPR step as every
 *     other triggered ability — there is no second resolver and no off-Chain
 *     hook. A participant that died is already in Trash and never triggers
 *     (383.2.c.1 / 443.2). Repeat combat triggers again but does nothing
 *     (442.1.b / 442.1.c).
 *  2. "[Empowered][>] I have +2 [M]." — the dependent clause (828.1). It is
 *     not a separate trigger: `empower.ts::empowerUnit` grants the single
 *     `whileOnBoard` Might modifier when the status is first gained.
 *
 * SCOPE LIMIT: only this card is registered. The other Empower / Empowered
 * entities are NOT unlocked by the shared state primitive — they each need
 * their own printed clauses (costs, Disempower costs, other dependent text).
 * Declaring the primitive implemented does not register or claim them.
 */
import type { CardDefinition } from "./carddefs.js";
import { registerCard, hasCardDefinition } from "./carddefs.js";
import type { CardInstance, GameState } from "./types.js";
import { EMPOWER_MIGHT_BONUS, empowerUnit } from "./empower.js";
import { findBoardCard } from "./gear.js";
import {
  boardTriggerBindings,
  COMBAT_END_TRIGGER_WHEN,
  autoFinalizeTriggers,
  enqueueCombatEndTrigger,
} from "./triggers.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

/** Rules entity id of the representative Empowered unit. */
export const MOURNFUL_WITNESS_ENTITY_ID = "Mournful Witness::Unit";

/**
 * Index of the printed combat-end ability in `MournfulWitness.triggeredAbilities`.
 * The ChainItem carries this index (`triggerAbilityIndex`), so resolution reads
 * the ability from the card definition exactly like every other trigger.
 */
export const MOURNFUL_WITNESS_COMBAT_END_ABILITY = 0;

export const MournfulWitness: CardDefinition = {
  entityId: MOURNFUL_WITNESS_ENTITY_ID,
  name: "Mournful Witness",
  cardType: "Unit",
  // 131.2 / pinned snapshot: 2 Energy, no Power, Calm.
  cost: { energy: 2, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["empowered", "triggered-ability"],
  // The combat-end trigger is now a real Finalized ChainItem with the 377.3.b.2
  // response window, and the dependent +2 Might clause is the shared Empowered
  // status. No printed clause is left unhandled.
  supportNotes: [],
  ruleBasis:
    "ven-028-166; 'When a combat that I was in ends, empower me' " +
    "(382-383 Triggered Ability, 400-401/407.2 Pending → Finalized Chain Item, " +
    "338.1.a.2 / 340.1 / 377.3.b.2 response window, 383.2.c.1 source must be in " +
    "an active zone, 465/466 Combat, 442 Empower game action, 468.7 combat end); " +
    "'[Empowered][>] I have +2 [M]' (828.1 dependent ability, 443.1.a binary " +
    "status, 442.1.b/442.1.c no re-Empower, 443 Disempower, 124.1/124.2 " +
    "leaving the Board clears status and modifiers).",
  // A Unit is not a spell: playing it runs no effect of its own. Its only
  // printed clause is the triggered ability below.
  resolve: () => {},
  triggeredAbilities: [
    {
      // 468.7: "a combat that I was in ends". This shape is produced ONLY by
      // the combat finalizer (triggers.ts::enqueueCombatEndTrigger); the
      // generic post-action event walk refuses it, so it can never misfire on
      // a look-alike event.
      when: COMBAT_END_TRIGGER_WHEN,
      // 383.2.b: the Effect is "empower me", executed at Chain resolution.
      // 383.2.c.2: if the source left the Board during the response window the
      // effect has no object — log the no-op instead of throwing out of a
      // resolution (that would strand the Chain).
      resolve: (ctx) => {
        if (findBoardCard(ctx.state, ctx.item.instanceId) === undefined) {
          ctx.log(
            `Mournful Witness: source ${ctx.item.instanceId} left the board during the response window — Empower has no object`,
          );
          return;
        }
        const gained = empowerUnit(ctx.state, ctx.item.instanceId, appliedByItem(ctx.item));
        ctx.log(
          gained
            ? `Mournful Witness ${ctx.item.instanceId}: combat-end trigger resolved — Empowered (+${EMPOWER_MIGHT_BONUS} Might)`
            : `Mournful Witness ${ctx.item.instanceId}: combat-end trigger resolved — already Empowered, no additional effect (442.1.b/442.1.c)`,
        );
      },
      ruleBasis:
        "ven-028-166 'When a combat that I was in ends, empower me.' " +
        "(383.2.b Effect; 442 Empower game action; 468.7 combat end; " +
        "383.2.c.1 source must still be on the Board; 442.1.b/442.1.c no stacking)",
    },
  ],
};

/**
 * Combat-end entry point (rule 468.7): called by `combat.ts::resolveCombat`
 * with the snapshot of every Unit that was in that combat, after combat has
 * truly ended and its designations were cleared.
 *
 * For each participant that is STILL a Board object and prints the combat-end
 * clause, one Pending trigger is enqueued (383.2.c.1: a dead participant is in
 * Trash and is skipped — 443.2). `autoFinalizeTriggers` then finalizes the
 * choice-free ability onto the Chain (407.2), which is what opens the
 * 377.3.b.2 response window. Nothing is Empowered here: the effect runs at
 * Chain resolution, after the opponent's opportunity to respond.
 *
 * Deterministic order: the participant snapshot order (attacker's Units, then
 * defender's Units, each in board order). Simultaneous triggers of one player
 * are that player's to order (383.3.d); the fixed stand-in is printed/board
 * order — finalization order follows the queue, and 340.1 resolves the newest
 * first.
 *
 * @returns the instanceIds whose trigger was placed on the Chain.
 */
export function empowerCombatEndParticipants(
  state: GameState,
  participants: readonly CardInstance[],
): string[] {
  const queued: string[] = [];
  const seen = new Set<string>();

  for (const participant of participants) {
    // 383.1.b: one combat = one trigger opportunity per source, even if the
    // same instance somehow appears twice in the snapshot.
    if (seen.has(participant.instanceId)) continue;

    // 383.2.c.1 / 443.2: the source must be a Board object when the Condition
    // is fulfilled. A dead participant is in Trash; a hidden/facedown card is
    // not a Unit and has no active abilities (355.9.a.3 / 422.3).
    const live = findBoardCard(state, participant.instanceId);
    if (live === undefined) continue;
    if (!isUnitInstance(live) || live.hidden) continue;
    seen.add(participant.instanceId);
    for (const { entityId, abilityIndex, ability, effectTextSourceId } of boardTriggerBindings(state, live)) {
      if (ability.when !== COMBAT_END_TRIGGER_WHEN || (ability.condition && !ability.condition(state, live))) continue;
      if (enqueueCombatEndTrigger(state, { entityId, instanceId: live.instanceId, controllerId: live.controllerId, abilityIndex, effectTextSourceId })) {
        queued.push(live.instanceId);
      }
    }
  }

  // 407.2: the combat-end ability needs no choice ("empower me" has no "may"
  // and no targets), so the engine finalizes it onto the Chain itself. From
  // there it is resolved by the normal FEPR loop — this function never applies
  // the effect.
  if (queued.length > 0) autoFinalizeTriggers(state);

  return queued;
}

export function registerEmpowerCards(): void {
  if (!hasCardDefinition(MournfulWitness.entityId)) {
    registerCard(MournfulWitness);
  }
}

registerEmpowerCards();
