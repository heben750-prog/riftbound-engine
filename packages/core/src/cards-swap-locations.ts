/**
 * Swap Locations — Tideturner (ogn-199-298). PURE: this module registers
 * nothing by itself; `registerTideturner()` is the explicit opt-in, so the
 * global census and coverage data are untouched until the owner bumps them.
 *
 * Printed (Unit, 2 Energy / 1 Chaos, [Hidden]):
 *   "When you play me, you may choose a friendly unit. Move me to its location
 *    and it to my original location."
 *
 * 355.9 / 355.4.a: the friendly unit is a target whose Location differs from
 * Tideturner's own (`differentLocationFromSource`); choosing itself or a unit
 * sharing its Location is refused at selection, never resolved as a no-op.
 * 383.4.a.2 / 383.3.a / 403.1: the Play Effect is optional ("you may").
 * Execution is `effects.ts::swapUnitLocations` (448.3, 359.3.e.5 partial).
 */
import type { CardDefinition, ResolveContext, TriggerTargetSpec } from "./carddefs.js";
import { registerCard, hasCardDefinition } from "./carddefs.js";
import { findUnit, swapUnitLocations } from "./unit-locations.js";
import { captureBoardTarget, resolveBoardSourceUnit, resolveBoardTarget } from "./board-target.js";

export const TIDETURNER_ENTITY_ID = "Tideturner::Unit";

/**
 * "a friendly unit" — a board Unit this trigger's controller controls, at a
 * Location different from Tideturner's (355.4.a, checked by the source-aware
 * flag). Hidden (facedown) cards are never offered (355.9.a.3 / 811.1.c.1).
 */
const aFriendlyUnitElsewhere: TriggerTargetSpec = {
  targetKind: "object",
  description: "a friendly unit at a different location",
  countMin: 1,
  countMax: 1,
  sourceZones: ["board"],
  cardTypes: ["Unit"],
  differentLocationFromSource: true,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    return (
      unit !== undefined &&
      unit.cardType === "Unit" &&
      !unit.hidden &&
      (unit.zone === "base" || unit.zone === "battlefield") &&
      unit.controllerId === controllerId
    );
  },
};

/**
 * Unit, 2 Energy, 1 Chaos Power, [Hidden]. The Hidden keyword is read from the
 * CardLookup (811.1.a) and is not re-declared here.
 *
 * Hide-then-play-from-facedown for Units is not wired in this slice (see
 * play-from-hidden.ts: only facedown Spells open the play path), so the Play
 * Effect is exercised through a `played` event like the other Play Effects.
 */
export const Tideturner: CardDefinition = {
  entityId: TIDETURNER_ENTITY_ID,
  name: "Tideturner",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["hidden", "triggered-ability", "targeting", "move"],
  supportNotes: [],
  ruleBasis:
    "ogn-199-298; 'When you play me, you may choose a friendly unit. Move me to " +
    "its location and it to my original location.' — 448.3 (Move is instantaneous, " +
    "two Moves in sequence), 355.4.a (Destination is not the current Location), " +
    "359.3.e.5 (illegal half is skipped; partial execution), 383.4.a.2 / 383.3.a / " +
    "403.1 (optional Play Effect), 811.1.a (Hidden).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      optional: true,
      condition: (_state, _source, event) => event?.kind === "played",
      targets: [aFriendlyUnitElsewhere],
      snapshotSourceObject: true,
      onFinalize: (state, item) => {
        if (item.targetInstanceIds.length) captureBoardTarget(state, item);
      },
      ruleBasis:
        "ogn-199-298 — 'When you play me, you may choose a friendly unit. Move me " +
        "to its location and it to my original location.' (383.4.a.2, 383.3.a, " +
        "403.2, 355.4.a, 448.3, 359.3.e.4–5, 359.3.e.12)",
      resolve: (ctx: ResolveContext) => {
        const friendlyId = ctx.item.targetInstanceIds[0];
        if (friendlyId === undefined) {
          ctx.log("Tideturner: no friendly unit chosen — swap skipped (355.10)");
          return;
        }
        const source = resolveBoardSourceUnit(ctx.state, ctx.item.instanceId, ctx.item.triggerSourceObjectKey);
        const partner = ctx.item.targetBoardObjectKey === undefined ? findUnit(ctx.state, friendlyId) : resolveBoardTarget(ctx.state, ctx.item);
        if (!source || !partner || partner.hidden || partner.controllerId !== ctx.item.controllerId) return;
        swapUnitLocations(ctx.state, ctx.item.controllerId, ctx.item.instanceId, friendlyId);
      },
    },
  ],
};

/** Explicit opt-in. Idempotent. */
export function registerTideturner(): void {
  if (!hasCardDefinition(Tideturner.entityId)) registerCard(Tideturner);
}
