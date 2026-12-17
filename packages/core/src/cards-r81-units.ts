/**
 * Round 81 — `SLOT=units` (3 REAL Unit rules entities).
 *
 * Batch family: **"trigger → give ME +2 [M] this turn"**. All three cards are
 * one printed effect shape over one engine primitive
 * (`effects.ts::modifyMight(..., "untilEndOfTurn")`, expired by
 * `expireModifiers` in the Ending Phase), differing only in the TRIGGER
 * condition they hang it on:
 *
 *  - Reluctant Leader  — "When you play another unit"  → `unitPlayed` event
 *  - Harpoon Squad     — "When I move from a battlefield" → `moved` event
 *  - Dune Drake        — "When I attack" (+ a conditional at resolution)
 *
 * Census / selection evidence (pinned 2026-09-09 snapshot, consulted through
 *  - every entity id, cost, Might and rule text below was READ from the pool,
 *    never invented;
 *  - `grep -r "<name>" packages/core/src/*.ts` showed each entity was NOT yet
 *    registered before this batch;
 *  - every `requires` tag is present in `mechanics.ts::IMPLEMENTED_MECHANICS`;
 *  - none of the three prints [Ambush] / [Reaction] / [Hidden] / [Banish].
 *
 * Rule references (Core Rules 2026-10-09):
 *  - 383.1            "When" + game event = Triggered Ability; 383.2.c the
 *                     Condition is evaluated after the event was processed.
 *  - 383.4.a / .a.2   "When you play" — the `unitPlayed` event.
 *  - 383.4.e.2        the Attacker designation event ("When I attack").
 *  - 383.2.a.1        a conditional statement that is NOT immediately after
 *                     the Condition is part of the EFFECT (Loose Cannon
 *                     example), so Dune Drake's "if there is a ready enemy
 *                     unit here" is checked at RESOLUTION, not as a trigger
 *                     condition.
 *  - 143.2.c          a Might modifier is a Trait-Altering/arithmetic effect.
 *  - 317.2.c          "this turn" modifiers expire in the Ending Phase.
 *  - 416.3            "Ready" is a board state other effects can reference.
 *  - 355.9.b          "another" excludes the source object.
 *
 * Registration entry: `registerR81Units()`. This module deliberately does NOT
 * register on import — the integrator decides where the call belongs (R78–R80
 * precedent) and the behaviour tests call it explicitly.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { findUnit, modifyMight } from "./effects.js";
import { resolveBoardSourceUnit } from "./board-target.js";
import { UNIT_PLAYED_TRIGGER_WHEN } from "./triggers.js";

// ─── Shared resolver ────────────────────────────────────────

const MIGHT_BONUS = 2;

/**
 * "give me +2 [M] this turn" — the batch's one effect shape.
 *
 * 143.2.c: the bonus is a Might modifier, not base Might. 317.2.c: the
 * "this turn" duration is `untilEndOfTurn`, so the Ending Phase's Expiration
 * Step removes it. 055: applied only while the source is still a Board Unit.
 */
function giveMePlusTwoThisTurn(ctx: ResolveContext, label: string): void {
  const sourceId = ctx.item.instanceId;
  const unit = resolveBoardSourceUnit(ctx.state, sourceId, ctx.item.triggerSourceObjectKey);
  if (!unit) {
    // 359.3.e.12: a source that left the Board is no longer affected.
    ctx.log(`${label}: source is no longer a Board Unit — bonus not applied (055)`);
    return;
  }
  modifyMight(
    ctx.state,
    sourceId,
    MIGHT_BONUS,
    "untilEndOfTurn",
    ctx.item.entityId,
    sourceId,
  );
  ctx.log(
    `${label}: ${sourceId} gets +${MIGHT_BONUS} Might this turn (143.2.c/317.2.c)`,
  );
}

// ─── 1. Reluctant Leader ───────────────────────────────────

/** Reluctant Leader — ven-121-166 (Vendetta #121, Rare, Order). Unit. */
export const RELUCTANT_LEADER_ENTITY_ID = "Reluctant Leader::Unit";

/**
 * Printed: 4 Energy, 1 Order Power, 3 Might.
 * "When you play another unit, give me +2 [M] this turn."
 *
 * The engine emits ONE `unitPlayed` event per successfully placed Unit
 * (actions.ts, 383.4.a). triggers.ts already requires the event's player to be
 * this source's controller ("you"); the "another" half (355.9.b) is the
 * ability's own condition — the event must describe a DIFFERENT instance.
 */
export const ReluctantLeader: CardDefinition = {
  entityId: RELUCTANT_LEADER_ENTITY_ID,
  name: "Reluctant Leader",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "temporary-modifier"],
  supportNotes: [],
  ruleBasis:
    "ven-121-166; 'When you play another unit, give me +2 [M] this turn.' — " +
    "rules 383.4.a/383.4.a.2 (unitPlayed), 355.9.b ('another' excludes the " +
    "source), 383.2.a.1 (the event identity is part of the Condition), " +
    "143.2.c (Might modifier), 317.2.c ('this turn' expires in the Ending Phase).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: UNIT_PLAYED_TRIGGER_WHEN,
      snapshotSourceObject: true,
      condition: (_state, source, event) =>
        event?.kind === "unitPlayed" && event.instanceId !== source.instanceId,
      ruleBasis:
        "383.4.a / 355.9.b / 143.2.c / 317.2.c — 'When you play another unit, " +
        "give me +2 [M] this turn.'",
      resolve: (ctx) => giveMePlusTwoThisTurn(ctx, "Reluctant Leader"),
    },
  ],
};

// ─── 2. Harpoon Squad ──────────────────────────────────────

/** Harpoon Squad — opp-137-221 (also sfd-137-221). Unit. */
export const HARPOON_SQUAD_ENTITY_ID = "Harpoon Squad::Unit";

/**
 * Printed: 4 Energy, no Power, 4 Might (Chaos).
 * "When I move from a battlefield, give me +2 [M] this turn."
 *
 * The trigger is the generic completed-Move event (383.1, emitted for every
 * Standard Move / effect Move), narrowed by the printed origin: the event's
 * `from` must be a Battlefield. Moving Base → Battlefield does NOT trigger it;
 * Battlefield → Base (144.4.b) and Battlefield → Battlefield (810 Ganking) do.
 */
export const HarpoonSquad: CardDefinition = {
  entityId: HARPOON_SQUAD_ENTITY_ID,
  name: "Harpoon Squad",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["move", "triggered-ability", "temporary-modifier"],
  supportNotes: [],
  ruleBasis:
    "opp-137-221 / sfd-137-221; 'When I move from a battlefield, give me +2 " +
    "[M] this turn.' — rules 383.1 (When I move), 144.4.b (Battlefield → Base " +
    "Standard Move), 355.4 (effect Move uses the same event), 143.2.c " +
    "(Might modifier), 317.2.c ('this turn' expires in the Ending Phase).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "moved",
      snapshotSourceObject: true,
      condition: (_state, source, event) =>
        event?.kind === "moved" &&
        event.sourceInstanceId === source.instanceId &&
        event.from.zone === "battlefield",
      ruleBasis:
        "383.1 / 144.4.b / 143.2.c / 317.2.c — 'When I move from a battlefield, " +
        "give me +2 [M] this turn.'",
      resolve: (ctx) => giveMePlusTwoThisTurn(ctx, "Harpoon Squad"),
    },
  ],
};

// ─── 3. Dune Drake ─────────────────────────────────────────

/** Dune Drake — ogn-131-298 (Origins #131, Uncommon, Body). Unit. */
export const DUNE_DRAKE_ENTITY_ID = "Dune Drake::Unit";

/**
 * Printed: 5 Energy, no Power, 5 Might (Body).
 * "When I attack, give me +2 [M] this turn if there is a ready enemy unit
 *  here."
 *
 * The Condition is "When I attack" (383.4.e.2 — THIS Unit gained the Attacker
 * designation). The trailing "if …" is NOT immediately after the Condition, so
 * by 383.2.a.1 (the rulebook's Loose Cannon example) it belongs to the EFFECT:
 * the ability always triggers on the designation, and at RESOLUTION checks
 * whether a ready (416.3) enemy Unit is at the source's battlefield. If not,
 * the Might instruction is simply not applied (055) — the ability is not
 * removed from the Chain.
 */
export const DuneDrake: CardDefinition = {
  entityId: DUNE_DRAKE_ENTITY_ID,
  name: "Dune Drake",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "temporary-modifier"],
  supportNotes: [],
  ruleBasis:
    "ogn-131-298; 'When I attack, give me +2 [M] this turn if there is a " +
    "ready enemy unit here.' — rules 383.4.e.2 (Attacker designation event), " +
    "383.2.a.1 (a conditional statement after the Effect is part of the " +
    "Effect — Loose Cannon example), 416.3 (Ready state), 143.2.c (Might " +
    "modifier), 317.2.c ('this turn' expires in the Ending Phase), 055 (an " +
    "instruction that cannot be followed is negated).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "attacked",
      ruleBasis:
        "383.4.e.2 / 383.2.a.1 / 416.3 / 143.2.c / 317.2.c — 'When I attack, " +
        "give me +2 [M] this turn if there is a ready enemy unit here.'",
      resolve: (ctx) => {
        const source = findUnit(ctx.state, ctx.item.instanceId);
        if (!source || source.zone !== "battlefield" || source.battlefieldIndex === undefined) {
          ctx.log("Dune Drake: source is not at a battlefield — no units here (055)");
          return;
        }
        const battlefield = ctx.state.battlefields[source.battlefieldIndex];
        const readyEnemyHere =
          battlefield?.units.some(
            (unit) =>
              unit.controllerId !== ctx.item.controllerId &&
              !unit.exhausted &&
              !unit.hidden,
          ) ?? false;
        if (!readyEnemyHere) {
          ctx.log(
            "Dune Drake: no ready enemy unit here at resolution — no bonus (383.2.a.1/055)",
          );
          return;
        }
        giveMePlusTwoThisTurn(ctx, "Dune Drake");
      },
    },
  ],
};

// ─── Registration entry ────────────────────────────────────


export const R81_UNIT_ENTITY_IDS = Object.freeze([
  RELUCTANT_LEADER_ENTITY_ID,
  HARPOON_SQUAD_ENTITY_ID,
  DUNE_DRAKE_ENTITY_ID,
]);

/**
 * Idempotent registration. The integrator (index.ts owner) calls this once;
 * this module never registers on import.
 */
export function registerR81Units(): void {
  for (const definition of [ReluctantLeader, HarpoonSquad, DuneDrake]) {
    if (!hasCardDefinition(definition.entityId)) registerCard(definition);
  }
}
