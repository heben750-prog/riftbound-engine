/**
 * LEGEND-3 — Irelia - Blade Dancer (Legend, sfd-195-221; canonical `Irelia Blade Dancer::Legend`).
 *
 *   "When you choose a friendly unit, you may exhaust me and pay :rb_rune_rainbow: to ready it.
 *    When you conquer, you may pay :rb_energy_1: to ready me."
 *
 * Status: FULL — both halves are registered (LEGEND-4 completes the Choose half).
 *
 * Choose half (LEGEND-4):
 *   - 355.7 / 174.2.b: "When you choose a friendly unit" is the `chosen` shape with a Legend-zone source
 *     (`sourceZone: "legendZone"`). triggers.ts `emitChosenEvents` opens its gate for a Legend whose `chosen`
 *     ability declares that source. The relation filter uses the chooser and the chosen Unit's controller
 *     at choice time to match "you" and "friendly".
 *   - 204.1.c / 404.1.b.1: "you may exhaust me and pay [rainbow]" is one optional BASE cost (the first part of
 *     the effect). It is `cost: { powerAmount: 1, powerDomain: "Universal", exhaustSelf: true }`, answered by
 *     `chooseTriggerCost` (405.1 / 405.2). `CostSpec.exhaustSelf` is the exhaust component; it is paid together
 *     with the Power, after the Power is checked on a scratch pool, and it is refused unless the Legend is Ready.
 *   - "ready it" reads the chosen unit: the event subject, carried on the Chain item as
 *     `triggerEventSourceInstanceId` (cards-r85-batch10.ts precedent).
 *   - costViable: the chosen unit must still be on the Board and Exhausted (416.1.b, 355.4.a).
 *
 * Conquer half (implemented, LEGEND-3):
 *   - 473.2.a / 383.4.c: `when: "conquered"`, `sourceZone: "legendZone"` (Legend in its controller's
 *     Legend Zone, 174.2.b / 384.2). Control is 383.4.c.2.b (the conquering player controls the source).
 *   - 403.1 / 403.1.b.1 / 405.1: "you may pay [Energy]" is an optional base `cost`, answered by
 *     `chooseTriggerCost` (the R85 batch29 optional-cost shape). The cost is 1 Energy (163 / 131.2.a).
 *   - `costViable` (R85 batch29): the Effect "ready me" is a no-op when the Legend is already Ready
 *     (416.1.b), so the cost is not offered in that case — paying would spend Energy for nothing.
 *   - 416.2: "ready me" sets the Legend's exhausted flag to false, the same write `Sett - The Boss`
 *     uses for its Conquer half.
 *
 * RAD / default registry: this is a Spiritforged Legend, so it joins the default registry
 * (`registerLegendBatch3()`), not the RAD-only registry.
 */
import type { CardDefinition, ResolveContext, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { legendZoneCardsOf } from "./legend-zone.js";
import { readyUnit } from "./effects.js";
import { findBoardInstance } from "./triggers.js";
import type { ChainItem, GameState, PlayerId } from "./types.js";
import { isUnitInstance } from "./unit-type.js";
import { identicalLegendFamily } from "./legend-printing-ids.js";

export const IRELIA_BLADE_DANCER_ENTITY_ID = "Irelia Blade Dancer::Legend";
const ireliaSources = identicalLegendFamily(IRELIA_BLADE_DANCER_ENTITY_ID);

/** "pay :rb_energy_1:" — one Energy (131.2.a). */
export const IRELIA_BLADE_DANCER_CONQUER_ENERGY = 1;

/** The Legend in `playerId`'s Legend Zone with this instance id, if any (383.2.c.2). */
function legendInZone(state: GameState, playerId: PlayerId, instanceId: string) {
  const player = state.players[playerId];
  if (player === undefined) return undefined;
  return legendZoneCardsOf(player).find(
    (card) => card.instanceId === instanceId && ireliaSources.includes(card.entityId),
  );
}

/**
 * "When you conquer, you may pay [Energy] to ready me." (473.2.a, 383.4.c, 174.2.b).
 * Offered only while the Legend is exhausted: a Ready Legend makes the Effect a no-op (416.1.b).
 */
const ireliaConquerReady: TriggeredAbilityDefinition = {
  when: "conquered",
  sourceZone: "legendZone",
  optional: true,
  cost: { energy: IRELIA_BLADE_DANCER_CONQUER_ENERGY, powerAmount: 0, powerDomain: "Universal" },
  costViable: (state: GameState, item: ChainItem) => {
    const legend = legendInZone(state, item.controllerId, item.instanceId);
    return legend !== undefined && legend.exhausted === true;
  },
  ruleBasis:
    "core-20261009: sfd-195-221; 'When you conquer, you may pay [Energy] to ready me.' — 473.2.a / 383.4.c " +
    "(Conquer), 174.2.b / 384.2 (Legend Zone source), 403.1 / 403.1.b.1 / 405.1 (optional cost), " +
    "131.2.a (Energy), 416.1.b / 416.2 (ready me; no-op when already Ready).",
  resolve: (ctx: ResolveContext) => {
    const legend = legendInZone(ctx.state, ctx.item.controllerId, ctx.item.instanceId);
    if (legend === undefined) {
      ctx.log("Irelia - Blade Dancer: not in the Legend Zone — nothing to ready (383.2.c.2)");
      return;
    }
    if (legend.exhausted !== true) {
      ctx.log("Irelia - Blade Dancer: already ready — no change (416.1.b)");
      return;
    }
    legend.exhausted = false; // 416.2: ready me
    ctx.log("Irelia - Blade Dancer: conquered — readied me (416.2)");
  },
};

/** The `chosen` subject (355.7): the unit that was chosen, carried on the Chain item (triggers.ts finalizeTrigger). */
function chosenSubjectOf(item: ChainItem): string | undefined {
  return (item as ChainItem & { triggerEventSourceInstanceId?: string }).triggerEventSourceInstanceId;
}

/**
 * "When you choose a friendly unit, you may exhaust me and pay [rainbow] to ready it." (355.7, 174.2.b).
 *
 * One optional BASE cost (204.1.c / 404.1.b.1): "exhaust me and pay [A]" is the first part of the effect, so
 * both components are paid together or not at all (405.1), and declining removes the ability (405.2).
 * `cost.exhaustSelf` exhausts the Legend (416.2) through `chooseTriggerCost`; `powerAmount: 1, Universal`
 * is [A], Power of any Domain (135.2.e.5.a).
 *
 * costViable (355.4.a): the chosen unit must still be on the Board and Exhausted, otherwise readying it is a no-op.
 */
const ireliaChooseReady: TriggeredAbilityDefinition = {
  when: "chosen",
  sourceZone: "legendZone",
  filter: { event: "chosen", relation: "friendly", performedBy: "sourceController" },
  optional: true,
  cost: { energy: 0, powerAmount: 1, powerDomain: "Universal", exhaustSelf: true },
  costViable: (state: GameState, item: ChainItem) => {
    const subject = chosenSubjectOf(item);
    const unit = subject === undefined ? undefined : findBoardInstance(state, subject);
    return unit !== undefined && isUnitInstance(unit) && unit.exhausted === true;
  },
  ruleBasis:
    "core-20261009: sfd-195-221; 'When you choose a friendly unit, you may exhaust me and pay [rainbow] to ready it.' — " +
    "355.7 / 174.2.b (Legend Zone source; the chosen unit is the event subject, not the source), 403.1 (you may), " +
    "204.1.c / 404.1.b.1 (one base cost: exhaust me and pay [A]), 405.1 / 405.2 (pay or decline), 135.2.e.5.a ([A] is " +
    "Power of any Domain), 415.1 / 416.2 (exhaust me; ready it), 416.1.b (a Ready unit is not readied again).",
  resolve: (ctx: ResolveContext) => {
    const subject = chosenSubjectOf(ctx.item);
    if (subject === undefined) {
      // A `chosen` trigger always carries its subject (355.7). Missing means a broken hand-off: fail loud.
      throw new Error("Irelia - Blade Dancer: chosen subject missing on the Chain item (355.7)");
    }
    const unit = findBoardInstance(ctx.state, subject);
    if (unit === undefined || !isUnitInstance(unit)) {
      ctx.log("Irelia - Blade Dancer: the chosen unit is no longer on the Board — nothing to ready (383.2.c.2)");
      return;
    }
    const readied = readyUnit(ctx.state, unit.instanceId); // 416.2; false = already Ready (416.1.b)
    ctx.log(readied ? "Irelia - Blade Dancer: readied the chosen unit (416.2)" : "Irelia - Blade Dancer: the chosen unit is already Ready (416.1.b)");
  },
};

export const IreliaBladeDancer: CardDefinition = {
  entityId: IRELIA_BLADE_DANCER_ENTITY_ID,
  name: "Irelia - Blade Dancer",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["triggered-ability", "exhaust"],
  ruleBasis:
    "core-20261009: sfd-195-221; 'When you conquer, you may pay [Energy] to ready me.' — 473.2.a / 383.4.c, " +
    "174.2.b / 384.2, 403.1 / 405.1, 416.2; 'When you choose a friendly unit, you may exhaust me and pay [rainbow] " +
    "to ready it.' — 355.7 / 174.2.b, 403.1, 204.1.c / 404.1.b.1, 405.1 / 405.2, 135.2.e.5.a, 415.1 / 416.2.",
  resolve: () => {},
  triggeredAbilities: [ireliaConquerReady, ireliaChooseReady],
};

let registered = false;

/** Register Irelia - Blade Dancer (default registry). Idempotent. */
export function registerLegendBatch3(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(IreliaBladeDancer.entityId)) registerCard(IreliaBladeDancer);
}

registerLegendBatch3();
