/**
 * Frozen Fortress — unl-212-219 (Unleashed #212, Uncommon, Colorless Battlefield; printed in the
 * official gallery snapshot cards-20261031.json, the RAD-profile card source).
 *
 * Official text (cards-20261031.json, `text.plain`, verbatim):
 *   "At the start of each player's Beginning Phase, deal 1 to each unit here.
 *    (This happens before scoring.)"
 *
 * IMPLEMENTED. A Battlefield-sourced `beginningPhase` triggered ability with `everyBeginningPhase: true`,
 * collected by `triggers.ts::collectBattlefieldEveryBeginningPhaseTriggers` (the one trigger hook change:
 * the generic Battlefield walk only accepts `beginningPhase` for the Battlefield's own controller, which
 * this printed text does not restrict).
 *
 *  - Condition: every Beginning Phase (315.2.a), whichever player controls the Battlefield.
 *  - Effect: one Deal of 1 to each Unit at this Battlefield (face-up Units only; a facedown card is not a
 *    Unit), one Deal action per target (418.6). Units left with Lethal Damage are killed at Cleanup
 *    (323.4), as for every other Deal, so no separate death handling is needed here.
 *  - Acting player: the Battlefield's Controller when it has one, else the Turn Player (190.6.b / 190.6.d).
 *    The Deal's responsible player is that same ability controller.
 *
 * RAD-only: registered through `registerRadCardDefinitions()` (RAD opt-in), into the `battlefield` scope a
 * Battlefield zone expects (deck admission: scope-mismatch otherwise). The default profile never calls it, so
 * the default registry and `allCardDefinitions()` do not change.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { getCardDefinition, registerBattlefieldCard } from "./carddefs.js";
import { dealDamageEach } from "./effects.js";
import { sourceBattlefieldIndexOf } from "./triggers.js";
import { isUnitInstance } from "./unit-type.js";

export const FROZEN_FORTRESS_ENTITY_ID = "Frozen Fortress::Battlefield";

/** Printed amount: "deal 1 to each unit here." */
export const FROZEN_FORTRESS_DAMAGE = 1;

/** Battlefields are never played: they print no cost. 0 is the inert placeholder. */
const BATTLEFIELD_COST = { energy: 0, powerAmount: 0, powerDomain: "Colorless" };

export const FrozenFortress: CardDefinition = {
  entityId: FROZEN_FORTRESS_ENTITY_ID,
  name: "Frozen Fortress",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "damage"],
  // Empty: a non-empty supportNotes is a PARTIAL marker and blocks strict readiness.
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-212-219 — 'At the start of each player's Beginning Phase, deal 1 to each unit here. " +
    "(This happens before scoring.)' — 315.2.a (Beginning Step: the trigger point), 383.2.a (the Condition is " +
    "every Beginning Phase, not only the controller's), 190.6.b / 190.6.d (Battlefield ability: Controller, " +
    "else the Turn Player), 418.6 (Deal to each Unit here, one Deal per target), 323.4 (lethal Units are " +
    "killed at Cleanup)",
  triggeredAbilities: [
    {
      when: "beginningPhase",
      everyBeginningPhase: true,
      ruleBasis:
        "core-20261009: unl-212-219 — every Beginning Phase (315.2.a, 383.2.a); acting player per 190.6.b / 190.6.d",
      targets: [],
      resolve: (ctx: ResolveContext) => {
        const index = sourceBattlefieldIndexOf(ctx.item.instanceId);
        if (index === undefined) {
          // The ability is queued only with a `bf:<index>` source; anything else is a registry/queue fault.
          throw new Error(`Frozen Fortress: triggered ability source ${ctx.item.instanceId} is not a Battlefield`);
        }
        // Face-up Units at THIS Battlefield, both players' (the printed text names no player). A facedown
        // card is not a Unit, so it is never dealt to (355.9.a.3, as dealDamageEach enforces).
        const battlefield = ctx.state.battlefields[index];
        const targets = (battlefield?.units ?? [])
          .filter((u) => isUnitInstance(u) && u.hidden !== true)
          .map((u) => u.instanceId);
        if (targets.length === 0) {
          ctx.log(`Frozen Fortress: no unit at battlefield ${index} — nothing dealt (418.6)`);
          return;
        }
        dealDamageEach(ctx.state, targets, {
          sourceObjectId: FROZEN_FORTRESS_ENTITY_ID,
          sourceType: "ability",
          responsiblePlayerId: ctx.item.controllerId,
          baseAmount: FROZEN_FORTRESS_DAMAGE,
          damageProperties: {},
          originatingEffectId: FROZEN_FORTRESS_ENTITY_ID,
        });
        ctx.log(`Frozen Fortress: dealt ${FROZEN_FORTRESS_DAMAGE} to each unit at battlefield ${index} (${targets.length} unit(s), 418.6)`);
      },
    },
  ],
  // A Battlefield is never a Chain item on its own; its effect is the triggered ability above.
  resolve: () => {},
};

/**
 * RAD opt-in registration (idempotent). Called from `registerRadCardDefinitions()` only, so the default
 * profile never sees this Battlefield (fail-closed: BLOCKED / unregistered there, as before).
 */
export function registerFrozenFortressRad(): void {
  if (getCardDefinition(FROZEN_FORTRESS_ENTITY_ID) === undefined) {
    registerBattlefieldCard(FrozenFortress);
  }
}
