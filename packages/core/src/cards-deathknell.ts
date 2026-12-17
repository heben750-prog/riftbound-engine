/**
 * Round 20 Stream C — shared [Deathknell] mechanism (Watchful Sentry).
 *
 * [Deathknell] is a printed keyword:
 *   "[Deathknell] — <effect>. (When I die, get the effect.)"
 *
 * Rules model:
 *  - It is a TRIGGERED ABILITY whose Condition is the source permanent moving
 *    from the Board to Trash (the "died" event). It is NOT a general
 *    leave-the-board trigger: a return to hand / banish is a different zone
 *    move and produces no death event.
 *  - The death exit is `effects.ts::killBoardCard`, the single board-death
 *    path. It records a DeathRecord snapshot (controller / owner / location)
 *    BEFORE the card is reset and pushed to Trash. A death replaced by the
 *    death-replacement window (effects.ts::attemptDeathReplacement, rule basis
 *    369-370; 2026-10-09 adds 383.2.c.3.a) never reaches that point and
 *    therefore never triggers. NB: the window was previously labelled "442",
 *    which is Disempower (2026-07-16) / Empower (2026-10-09) — not a window.
 *  - `triggers.ts` drains those records as `{ kind: "died" }` events and
 *    evaluates `when: "died"` abilities against the SNAPSHOT, because the
 *    source is in Trash by the time the Condition is checked (383.2.c). The
 *    pending entry's controller is the controller at death (383.3.a).
 *  - Everything downstream is the EXISTING trigger machinery: Pending entry →
 *    auto-finalize (no choices) → ChainItem → ordinary FEPR resolution
 *    (340.1). No parallel event system, no direct draw at the death site.
 *
 * This module registers ONLY Watchful Sentry. The other 24 Deathknell
 * entities stay unregistered until their extra clauses (Mighty-at-death,
 * died-alone, Empowered gate, token creation, play-from-hand, …) are
 * implemented — a shared frame alone does not unlock them.
 */
import type { CardDefinition, ResolveContext, TriggeredAbilityDefinition } from "./carddefs.js";
import { registerCard, hasCardDefinition } from "./carddefs.js";
import { drawWithBurnOut } from "./burnout.js";

/**
 * The shared [Deathknell] frame: a `when: "died"` TriggeredAbility whose only
 * engine-side Condition is "this instance died" (triggers.ts).
 *
 * The Effect is supplied by the card. The controller is read from the
 * ChainItem (copied from the death snapshot by `finalizeTrigger`), so a
 * trigger whose source is already in Trash still resolves for the correct
 * player.
 */
export function deathknellAbility(
  effect: (ctx: ResolveContext) => void,
  ruleBasis: string,
): TriggeredAbilityDefinition {
  return {
    when: "died",
    // M2 — printed [Deathknell] keyword (808.1): the only `died` shape that
    // "friendly [deathknell] effects trigger an additional time" multiplies.
    keyword: "deathknell",
    ruleBasis,
    resolve: effect,
  };
}

/**
 * Watchful Sentry — OGN 096/298. Unit (Mind, Common).
 *
 * Printed text: "[Deathknell] — Draw 1. (When I die, get the effect.)"
 * Data (verified printing snapshot): 2 Energy, 0 Power, 1 Might, Mind.
 *
 * Implemented: the full printed text — the Deathknell trigger resolves
 * "Draw 1" for the controller at death through the existing draw primitive
 * (`drawWithBurnOut`, rules 315.4-style / 431 Burn Out included).
 */
export const WatchfulSentry: CardDefinition = {
  entityId: "Watchful Sentry::Unit",
  name: "Watchful Sentry",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["deathknell", "triggered-ability", "draw", "burnout"],
  supportNotes: [],
  ruleBasis:
    "ogn-096-298; [Deathknell] — 'Draw 1. (When I die, get the effect.)'; " +
    "383.1.b (one trigger per death), 383.2.c (condition evaluated after the " +
    "death was processed), 383.3.a (controller of the source at death), " +
    "402/407.2 (choice-free trigger finalized onto the Chain), 340.1 " +
    "(ordinary FEPR resolution), 431 (draw via Burn Out).",
  // A Unit is not a spell: its printed text is a Triggered Ability, so playing
  // the card runs no effect of its own.
  resolve: () => {},
  triggeredAbilities: [
    deathknellAbility(
      (ctx) => {
        // 383.3.a / death snapshot: the player who controlled the Sentry when
        // it died draws — `item.controllerId` was copied from the DeathRecord
        // by finalizeTrigger, never read from the card in Trash.
        drawWithBurnOut(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log(
          `Watchful Sentry: Deathknell — controller ${ctx.item.controllerId} draws 1`,
        );
      },
      "382-383 [Deathknell] — 'When I die, draw 1.' (381.2.b: the Effect is " +
        "resolved by the ordinary trigger machinery; 431 Burn Out applies).",
    ),
  ],
};

export function registerDeathknellCards(): void {
  if (!hasCardDefinition(WatchfulSentry.entityId)) {
    registerCard(WatchfulSentry);
  }
}

registerDeathknellCards();
