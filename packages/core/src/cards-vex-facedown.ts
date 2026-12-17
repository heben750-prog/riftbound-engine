/**
 * VEX-1 — "played from face down" Play Effects: Evelynn - Entrancing (unl-141-219) and Tornado Warrior
 * (ven-099-166).
 *
 *   - Evelynn - Entrancing  (unl-141-219, Unit, Chaos 2 / Might 2) "[Hidden] [Backline] When you play me
 *       from face down on your turn, you may move an enemy unit at a different location to my battlefield."
 *   - Tornado Warrior       (ven-099-166, Unit, Chaos 3 / Might 3) "[Hidden] When you play me from face down,
 *       you may empower something here. Disempower it at end of turn."
 *
 * The shared fact: a play FROM THE FACEDOWN ZONE is a real play (811.1.c.3). Its `played` event carries
 * `fromFacedown: true` (actions.ts::collectActionTriggerEvents, `playFromHidden` branch), which the trigger
 * pass copies onto the queue entry (triggers.ts `playedFromFacedown`) and the Chain Item
 * (`triggerPlayedFromFacedown`). A play from HAND never carries the fact, so the conditions below are false
 * for an ordinary play. `when: "played"` matches only the played card itself (triggers.ts conditionFulfilled,
 * 383.4.a), so no other card's facedown play can fire these abilities.
 *
 * Rule basis (core-20261009):
 *   811.1.c.3 — a play from the Facedown Zone is a play; the `played` event is the Play Effect moment.
 *   383.2.a.1 — "you" = the source's controller; "your turn" = the turn player is the controller.
 *   383.4.a.2 / 403.1 / 403.1.b.1 — Play Effect; "you may" is an optional ability (declining = no effect).
 *   811.1.d.3 — a play effect of a hidden permanent played from facedown chooses its targets from options at
 *       the battlefield it was played to, UNLESS the ability explicitly restricts targeting in a way that makes
 *       this impossible (the Tideturner example). Evelynn's "enemy unit at a different location" is exactly that
 *       case, so its targets are free: the gate is bypassed for `differentLocationFromSource` specs (actions.ts
 *       enumeration sites and triggers.ts finalization). Tornado Warrior's "something here" keeps the restriction.
 *   355.4 / 355.4.a / 144.4.b — Evelynn's Move to my battlefield (moveUnitToDestination).
 *   442 / 443.1 / 443.2 — Empowered is a status. The GENERIC Empower game action grants no Might (empower.ts
 *       R66 note), so Tornado Warrior uses `empowerSource`, NOT `empowerUnit` (which carries Mournful Witness's
 *       +2 Might clause).
 *   359.3.f.3.a / 359.3.e.16 — "Disempower it at end of turn" is a delayed ability created when the instruction
 *       executes; reuses the `disempowerAtEnd` delayed-effect kind (Sanction precedent).
 *
 * Edge of Night (cards-d3.ts) uses the same play-event battlefield after Cleanup recalls the Equipment.
 */
import type { CardDefinition, ResolveContext, TriggerTargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { findUnit } from "./effects.js";
import { empowerSource } from "./empower.js";
import { scheduleDelayedEffect } from "./delayed-effect.js";
import { appliedByItem } from "./seam-events-s1.js";
import { moveUnitToDestination } from "./primitives-prod-mv.js";
import { ENEMY_UNIT_TO_HERE } from "./cards-blitzcrank-impassive.js";
import type { PlayerId } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared facedown gate ───────────────────────────────────

/**
 * The `played` event of THIS card, played from the Facedown Zone by its controller (383.2.a.1).
 * Hand plays carry no `fromFacedown`, so they never satisfy this.
 */
function playedFromFacedownByController(
  event: { readonly kind: string; readonly fromFacedown?: true; readonly playerId?: PlayerId } | undefined,
  controllerId: PlayerId,
): boolean {
  return event?.kind === "played" && event.fromFacedown === true && event.playerId === controllerId;
}

// ─── 1. Evelynn - Entrancing (unl-141-219) ──────────────────

export const EVELYNN_ENTRANCING_ENTITY_ID = "Evelynn Entrancing::Unit";

/** Printed cost: 2 Energy (Chaos domain, no Power — snapshot attributes). */
const EVELYNN_COST = { energy: 2, powerAmount: 0, powerDomain: "Chaos" } as const;

/**
 * "an enemy unit at a different location": the restriction Blitzcrank's "to here" uses (355.4.a — a Move
 * destination is never the unit's own Location). Reused; only the printed wording differs.
 */
const ENEMY_UNIT_AT_DIFFERENT_LOCATION: TriggerTargetSpec = {
  ...ENEMY_UNIT_TO_HERE,
  description: "an enemy unit at a different location (moved to my battlefield)",
};

export const EvelynnEntrancing: CardDefinition = {
  entityId: EVELYNN_ENTRANCING_ENTITY_ID,
  name: "Evelynn - Entrancing",
  cardType: "Unit",
  cost: EVELYNN_COST,
  targets: [],
  // [Backline] is recognised through tank.ts::BACKLINE_UNIT_ENTITY_IDS (already lists this entity).
  requires: ["hidden", "triggered-ability", "targeting", "move"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-141-219; '[Hidden] [Backline] When you play me from face down on your turn, you may " +
    "move an enemy unit at a different location to my battlefield.' — 811.1.c.3 (play from facedown is a play), " +
    "383.2.a.1 ('you', 'your turn'), 383.4.a.2 / 403.1 (optional Play Effect), 811.1.d.3 (explicit different-" +
    "location restriction makes battlefield targets impossible — targets chosen freely), 355.4 / 355.4.a / 144.4.b " +
    "(Move to my battlefield), 826 (Backline).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      optional: true,
      // "When you play me from face down on your turn": the played card is me (383.4.a), played from the
      // facedown zone by my controller (811.1.c.3), and it is my turn (383.2.a.1, turn player = controller).
      condition: (state, source, event) =>
        playedFromFacedownByController(event, source.controllerId) &&
        state.turnPlayerId === source.controllerId,
      ruleBasis:
        "core-20261009: Evelynn Entrancing — 'When you play me from face down on your turn, you may move an enemy " +
        "unit at a different location to my battlefield.' (811.1.c.3, 383.2.a.1, 403.1, 811.1.d.3, 355.4)",
      targets: [ENEMY_UNIT_AT_DIFFERENT_LOCATION],
      resolve: (ctx: ResolveContext) => {
        const self = findUnit(ctx.state, ctx.item.instanceId);
        if (self === undefined || self.zone !== "battlefield" || self.battlefieldIndex === undefined) {
          ctx.log("Evelynn Entrancing: no longer at a battlefield — move ignored (359.3.e.5)");
          return;
        }
        const battlefieldIndex = self.battlefieldIndex;
        const targetId = ctx.item.targetInstanceIds[0];
        if (targetId === undefined) {
          ctx.log("Evelynn Entrancing: no unit chosen — instruction ignored (383.2.a.1)");
          return;
        }
        const target = findUnit(ctx.state, targetId);
        if (
          target === undefined ||
          !isUnitInstance(target) ||
          target.controllerId === ctx.item.controllerId ||
          (target.zone === "battlefield" && target.battlefieldIndex === battlefieldIndex)
        ) {
          ctx.log(`Evelynn Entrancing: ${targetId} is no longer a legal enemy unit to move here — ignored (403.2)`);
          return;
        }
        const outcome = moveUnitToDestination(ctx.state, targetId, battlefieldIndex);
        ctx.log(
          outcome.moved
            ? `Evelynn Entrancing: moved enemy unit ${targetId} to battlefield ${battlefieldIndex} (355.4)`
            : `Evelynn Entrancing: ${targetId} could not move to my battlefield (${outcome.reason}) (144.4.b)`,
        );
      },
    },
  ],
};

// ─── 2. Tornado Warrior (ven-099-166) ───────────────────────

export const TORNADO_WARRIOR_ENTITY_ID = "Tornado Warrior::Unit";

/** Printed cost: 3 Energy (Chaos domain, no Power — snapshot attributes). */
const TORNADO_WARRIOR_COST = { energy: 3, powerAmount: 0, powerDomain: "Chaos" } as const;

/**
 * "something here": a Unit at the Battlefield where Tornado Warrior was played (811.1.d.3 — the
 * played-from-facedown gate restricts candidates to that battlefield). Tornado Warrior itself is a Unit here
 * and is a legal choice (no "another"). Empowered is a Board status (443.2); the Disempower delayed effect is
 * Unit-only (disempowerUnit), so Gear / other objects are not offered (fail closed; recorded as a limit).
 */
const SOMETHING_HERE: TriggerTargetSpec = {
  description: "something here (a unit at this battlefield)",
  countMin: 1,
  countMax: 1,
  cardTypes: ["Unit"],
  isValid: (state, instanceId) => {
    const unit = findUnit(state, instanceId);
    return unit !== undefined && isUnitInstance(unit) && unit.hidden !== true && unit.zone === "battlefield";
  },
};

export const TornadoWarrior: CardDefinition = {
  entityId: TORNADO_WARRIOR_ENTITY_ID,
  name: "Tornado Warrior",
  cardType: "Unit",
  cost: TORNADO_WARRIOR_COST,
  targets: [],
  requires: ["hidden", "triggered-ability", "targeting", "empowered", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ven-099-166; '[Hidden] When you play me from face down, you may empower something here. " +
    "Disempower it at end of turn.' — 811.1.c.3 (play from facedown is a play), 383.4.a.2 / 403.1 (optional Play " +
    "Effect), 811.1.d.3 (targets from options at the battlefield played to), 442 Empower / 442.1.c (no-op if " +
    "already Empowered), 443.1.a Disempower, 359.3.f.3.a (delayed ability created when the instruction executes), " +
    "359.3.e.5 (mistarget at resolution), 359.3.e.16 (no delayed ability once the Ending Step has begun).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      optional: true,
      condition: (_state, source, event) => playedFromFacedownByController(event, source.controllerId),
      ruleBasis:
        "core-20261009: Tornado Warrior — 'When you play me from face down, you may empower something here. " +
        "Disempower it at end of turn.' (811.1.c.3, 403.1, 811.1.d.3, 442, 443.1.a, 359.3.f.3.a)",
      targets: [SOMETHING_HERE],
      resolve: (ctx: ResolveContext) => {
        const self = findUnit(ctx.state, ctx.item.instanceId);
        if (self === undefined || self.zone !== "battlefield" || self.battlefieldIndex === undefined) {
          ctx.log("Tornado Warrior: no longer at a battlefield — empower ignored (359.3.e.5)");
          return;
        }
        const targetId = ctx.item.targetInstanceIds[0];
        if (targetId === undefined) {
          ctx.log("Tornado Warrior: nothing chosen — instruction ignored (383.2.a.1)");
          return;
        }
        const target = findUnit(ctx.state, targetId);
        if (
          target === undefined ||
          !isUnitInstance(target) ||
          target.zone !== "battlefield" ||
          target.battlefieldIndex !== self.battlefieldIndex
        ) {
          ctx.log(`Tornado Warrior: ${targetId} is no longer a unit here — empower ignored (403.2)`);
          return;
        }
        // 442 — the generic Empower action: status only, no Might (empower.ts R66). Not `empowerUnit`.
        const gained = empowerSource(ctx.state, target.instanceId, appliedByItem(ctx.item));
        ctx.log(
          `Tornado Warrior: ${target.instanceId} ${gained ? "Empowered" : "already Empowered — no additional effect (442.1.c)"}`,
        );
        // 359.3.f.3.a: the Disempower-at-end is created now; none if the Ending Step has begun (359.3.e.16).
        const record = scheduleDelayedEffect(ctx.state, {
          kind: "disempowerAtEnd",
          sourceSpell: { entityId: ctx.item.entityId, instanceId: ctx.item.instanceId },
          controller: ctx.item.controllerId,
          targetInstanceId: target.instanceId,
        });
        ctx.log(
          record === undefined
            ? "Tornado Warrior: the Ending Step has begun, so no end-of-turn Disempower is created (359.3.e.16)"
            : `Tornado Warrior: Disempower of ${target.instanceId} scheduled at end of turn (359.3.f.3.a)`,
        );
      },
    },
  ],
};

// ─── Registration ───────────────────────────────────────────

export const VEX_FACEDOWN_DEFINITIONS: readonly CardDefinition[] = [EvelynnEntrancing, TornadoWarrior];

let registered = false;

/** Idempotent; wired from cards-real.ts next to registerR85BatchB1(). */
export function registerVexFacedownCards(): void {
  if (registered) return;
  registered = true;
  for (const def of VEX_FACEDOWN_DEFINITIONS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
}
