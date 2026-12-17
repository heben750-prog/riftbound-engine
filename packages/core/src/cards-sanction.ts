/**
 * R85 — Sanction (ven-035-166, Uncommon Spell, Calm). Choose-one [Reaction] spell.
 *
 *   "[Reaction] (Play any time, even before spells and abilities resolve.)
 *    Choose one — Empower a unit. Disempower it at end of turn.
 *                 Disempower a unit that's [Empowered]. Empower it at end of turn."
 *   Cost: 3 Energy + 1 Power (Calm).
 *
 *  - mode `empower`: target any unit; Empower it now (442); Disempower it at end
 *    of turn (a Delayed Ability, 359.3.f.3.a, resolved from the Chain via 317.1 / 391.1).
 *  - mode `disempower`: target must be a currently Empowered unit; Disempower it
 *    now (443.1.a); Empower it at end of turn.
 *
 * Both delayed halves reuse `delayed-effect.ts` (kinds `disempowerAtEnd` /
 * `empowerAtEnd`). Each names the Board object snapshotted at creation; if it has
 * left the Board by the time the delayed ability resolves it is Ignored
 * (359.3.e.5) and never applied to another object.
 *
 * 359.3.e.16: a Delayed Ability created during the Ending Phase is not generated —
 * `scheduleDelayedEffect` returns `undefined` there and nothing is queued.
 *
 * Modes are declared on `CardDefinition.modes` and dispatched by
 * `carddefs.ts::withSpellMode` (chosen mode -> that mode's targets + resolve).
 */
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { scheduleDelayedEffect } from "./delayed-effect.js";
import { disempowerUnit, empowerUnit, isEmpowered } from "./empower.js";
import { findBoardCard } from "./gear.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

export const SANCTION_ENTITY_ID = "Sanction::Spell";

/** "a unit" (355.9.a.1): any Unit on the Board that is not a facedown hidden card. */
const anyUnit: TargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => {
    const unit = findBoardCard(state, instanceId);
    return unit !== undefined && isUnitInstance(unit) && !unit.hidden;
  },
};

/** "a unit that's [Empowered]" (355.9.a.1 + 443.2): a Board Unit holding the status. */
const empoweredUnit: TargetSpec = {
  description: "a unit that's [Empowered]",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => {
    const unit = findBoardCard(state, instanceId);
    return unit !== undefined && isUnitInstance(unit) && !unit.hidden && isEmpowered(state, instanceId);
  },
};

/** Shared Chain-time guard: the target object must still be a Board Unit (359.3.e.5). */
function stillOnBoard(ctx: ResolveContext, instanceId: string | undefined): string | undefined {
  if (instanceId === undefined) return undefined;
  const unit = findBoardCard(ctx.state, instanceId);
  return unit !== undefined && isUnitInstance(unit) ? instanceId : undefined;
}

export const Sanction: CardDefinition = {
  entityId: SANCTION_ENTITY_ID,
  name: "Sanction",
  cardType: "Spell",
  // [Reaction] → Closed-State timing (159.2.b).
  timing: ["reaction"],
  // 131.2 / pinned snapshot: 3 Energy, 1 Power, Calm.
  cost: { energy: 3, powerAmount: 1, powerDomain: "Calm" },
  // A choose-one spell has no card-level targets; each mode carries its own.
  targets: [],
  requires: ["targeting", "power-payment", "empowered"],
  supportNotes: [],
  ruleBasis:
    "ven-035-166; 'Choose one — Empower a unit. Disempower it at end of turn. / Disempower a unit that's " +
    "[Empowered]. Empower it at end of turn.' — 403.2 (choose-one mode), 159.2.b (Reaction), 355.9.a.1 (Board unit), " +
    "442 Empower / 442.1.a.1 / 442.1.c (no-op when already Empowered), 443.1.a Disempower, " +
    "359.3.f.3.a (delayed ability snapshots the unit at creation), 359.3.e.5 (mistargeting at resolution), " +
    "359.3.e.16 (no delayed ability once the Ending Step has begun), 317.1 / 391.1 (delayed ability on the Chain).",
  // Unused: a choose-one spell resolves through its chosen mode (`modes`).
  resolve: () => {
    throw new Error("Sanction resolves through its chosen mode (403.2); no mode was dispatched");
  },
  modes: [
    {
      id: "empower",
      targets: [anyUnit],
      resolve: (ctx) => {
        const targetId = stillOnBoard(ctx, ctx.item.targetInstanceIds?.[0]);
        if (targetId === undefined) {
          ctx.log("Sanction (empower): target is no longer a unit on the Board — Ignored (359.3.e.5)");
          return;
        }
        const gained = empowerUnit(ctx.state, targetId, appliedByItem(ctx.item));
        ctx.log(`Sanction (empower): ${targetId} ${gained ? "Empowered" : "already Empowered — no additional effect (442.1.c)"}`);
        // 359.3.f.3.a: the disempower-at-end is created now; nothing if the Ending Step began (359.3.e.16).
        const record = scheduleDelayedEffect(ctx.state, {
          kind: "disempowerAtEnd",
          sourceSpell: { entityId: ctx.item.entityId, instanceId: ctx.item.instanceId },
          controller: ctx.item.controllerId,
          targetInstanceId: targetId,
        });
        ctx.log(
          record === undefined
            ? `Sanction (empower): the Ending Step has begun, so no end-of-turn Disempower is created (359.3.e.16)`
            : `Sanction (empower): Disempower of ${targetId} scheduled at end of turn (359.3.f.3.a)`,
        );
      },
    },
    {
      id: "disempower",
      targets: [empoweredUnit],
      resolve: (ctx) => {
        const targetId = stillOnBoard(ctx, ctx.item.targetInstanceIds?.[0]);
        if (targetId === undefined) {
          ctx.log("Sanction (disempower): target is no longer a unit on the Board — Ignored (359.3.e.5)");
          return;
        }
        const removed = disempowerUnit(ctx.state, targetId);
        ctx.log(`Sanction (disempower): ${targetId} ${removed ? "Disempowered" : "not Empowered — no effect (442.1.a.1)"}`);
        const record = scheduleDelayedEffect(ctx.state, {
          kind: "empowerAtEnd",
          sourceSpell: { entityId: ctx.item.entityId, instanceId: ctx.item.instanceId },
          controller: ctx.item.controllerId,
          targetInstanceId: targetId,
        });
        ctx.log(
          record === undefined
            ? `Sanction (disempower): the Ending Step has begun, so no end-of-turn Empower is created (359.3.e.16)`
            : `Sanction (disempower): Empower of ${targetId} scheduled at end of turn (359.3.f.3.a)`,
        );
      },
    },
  ],
};

let registered = false;

/** Register Sanction. Idempotent; called from cards-real.ts. */
export function registerSanctionCard(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(Sanction.entityId)) registerCard(Sanction);
}
