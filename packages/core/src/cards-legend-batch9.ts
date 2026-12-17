/**
 * LEGEND-9 — Vi - Piltover Enforcer (unl-229-219) and Pyke - Bloodharbor Ripper (unl-185-219). Both Legends.
 *
 *   Vi:   "When you conquer, if you assigned 3 or more excess damage, you may exhaust me to ready a unit."
 *   Pyke: ":rb_energy_1:, :rb_exhaust:: Return a friendly unit at a battlefield to its owner's hand.
 *          Play a Gold gear token exhausted. (It has "[Reaction][>] Kill this, :rb_exhaust:: [Add] :rb_rune_rainbow:.")"
 *
 * Status: FULL (pending the LEGEND-9 acceptance run; see tests/legend-batch9-vi-pyke.test.ts).
 *
 * Vi - Piltover Enforcer (Conquer half):
 *  - 473.2.a / 383.4.c / 174.2.b / 384.2: "When you conquer" is a Conquer Score ability of a Legend in its
 *    controller's Legend Zone (`sourceZone: "legendZone"`). Control is 383.4.c.2.b.
 *  - 383.2.a.1 / 467.2.c.4: "if you assigned 3 or more excess damage" is part of the Trigger CONDITION
 *    (`excessDamageAssignedAtLeast(3)`), reading the assigned-excess snapshot carried on the Conquer event
 *    (triggers.ts `conquered.excessAssigned`). A non-combat Conquer carries no snapshot and is not fulfilled.
 *  - 403.1 / 403.1.b.1 / 405.1 / 416.1.b: "you may exhaust me" is an optional cost WITHIN the instruction
 *    (`costWithinInstruction: exhaustSelf`), paid at finalization. An Exhausted Vi cannot pay it, so the
 *    ability is not performed (triggers.ts costWithinInstructionRejection).
 *  - 403.2 / 355.9.a.1: "ready a unit" — the controller CHOOSES one Board Unit (either controller, Base or
 *    Battlefield) as the target at finalization. No legal Unit → 403.4: removed from the Chain.
 *  - 416.2: readying the chosen unit goes through `readyUnit` (effects.ts). A Ready unit is not readied again
 *    (416.1.b); `readyUnit` reports that and nothing changes.
 *  - 359.3.e.5: a chosen unit that has left the Board at resolution is ignored.
 *
 * Pyke - Bloodharbor Ripper (activated half):
 *  - 204.1.b / 356 / 163.1: ":rb_energy_1:" is 1 Energy, paid through the existing activated-cost path.
 *  - 143.3 / 416.1: ":rb_exhaust:" is the source's own [Exhaust] cost (Pyke is exhausted on activation).
 *  - 174.8 / 174.2.b: a Legend is an activated-ability source only from its Legend Zone.
 *  - 355.9.a.1 / 355.9: "a friendly unit at a battlefield" — a Unit controlled by the activator at a Battlefield
 *    (`location: "battlefield"`). A friendly Unit at its Base is NOT a legal target.
 *  - 403.2 / 377.1: the target is chosen when the ability is activated; with no such Unit the ability is not
 *    activatable (355.8-style: no legal target, no activation).
 *  - 107.6.f / 056.2: "return … to its owner's hand" is `moveCardToZone(…, "hand")`, routed to the OWNER's hand
 *    (the same primitive Existential Dread uses). Gear attached to the Unit detach (435).
 *  - 359.3.e.5: a target that is no longer a friendly Unit at a Battlefield is ignored; the Return instruction
 *    does nothing.
 *  - "Play a Gold gear token exhausted": a separate instruction. It is performed whether or not the Return
 *    instruction had a legal target. The token is created with `createGearToken` at the activator's Base
 *    (440.2, owner = creating player 440.4), entering exhausted (187.5). Gold is the existing Gold gear token
 *    (`Gold::Gear`, shared with Renata and the Gold-token cards); nothing new is defined.
 *  - This is NOT the Gold token's own [Reaction] ability — that is the token's printed ability, already
 *    modelled by the Gold gear token definition (187.5).
 *
 * Default registry: both Legends are Spiritforged/Unleashed Legends in the default registry (like Irelia and
 * Yasuo). `registerLegendBatch9()` runs at module load.
 *
 * No new field enters `semanticStateHash`: the only state written is the existing unit/card zone, exhaustion,
 * and token fields (readyUnit / moveCardToZone / createGearToken), plus the existing trigger/chain entries.
 */
import type { CardDefinition, ResolveContext, TriggeredAbilityDefinition, TriggerTargetSpec } from "./carddefs.js";
import { excessDamageAssignedAtLeast, hasCardDefinition, registerCard } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities, type ActivatedAbilitySpec } from "./activated.js";
import { findUnit, readyUnit } from "./effects.js";
import type { CardInstance, GameState } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

export const VI_PILTOVER_ENFORCER_ENTITY_ID = "Vi Piltover Enforcer::Legend";
export const PYKE_BLOODHARBOR_RIPPER_ENTITY_ID = "Pyke Bloodharbor Ripper::Legend";

/** "if you assigned 3 or more excess damage" — 467.2.c.4 / 383.2.a.1 (Condition threshold). */
export const VI_EXCESS_THRESHOLD = 3;

/** ":rb_energy_1:" — one Energy (163.1). */
export const PYKE_ACTIVATION_ENERGY = 1;

// ─── Shared helpers ─────────────────────────────────────────

/** A face-up Unit on the Board (Base or Battlefield) — 355.9.a.1. */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

// ─── Vi - Piltover Enforcer ─────────────────────────────────

/**
 * "a unit" — either controller, on the Board (355.9.a). Chosen at finalization (403.2). Ready-ing an already Ready
 * unit is a legal choice whose effect is a no-op (416.1.b), so the only restriction is "is a Unit on the Board".
 */
const viReadyTarget: TriggerTargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  cardTypes: ["Unit"],
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

/**
 * "When you conquer, if you assigned 3 or more excess damage, you may exhaust me to ready a unit."
 * (473.2.a / 383.4.c, 174.2.b, 383.2.a.1, 467.2.c.4, 403.1.b.1, 416.2, 416.1.b, 355.9.a.1, 403.2).
 */
const viConquerReadyUnit: TriggeredAbilityDefinition = {
  when: "conquered",
  sourceZone: "legendZone",
  optional: true,
  costWithinInstruction: { kind: "exhaustSelf" },
  condition: excessDamageAssignedAtLeast(VI_EXCESS_THRESHOLD),
  targets: [viReadyTarget],
  ruleBasis:
    "core-20261009: unl-229-219; 'When you conquer, if you assigned 3 or more excess damage, you may exhaust me " +
    "to ready a unit.' — 473.2.a / 383.4.c (Conquer), 174.2.b / 384.2 (Legend Zone source), 383.2.a.1 / 467.2.c.4 " +
    "(assigned excess >= 3 is part of the Condition), 403.1 / 403.1.b.1 / 405.1 (you may; exhaust me is a cost " +
    "within the instruction), 416.1.b / 416.2 (exhaust me; ready a unit), 355.9.a.1 / 403.2 (the unit is chosen), " +
    "403.4 (no legal unit: removed from the Chain).",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    if (targetId === undefined || boardUnit(ctx.state, targetId) === undefined) {
      ctx.log("Vi - Piltover Enforcer: the chosen unit is no longer on the Board — nothing to ready (359.3.e.5)");
      return;
    }
    const readied = readyUnit(ctx.state, targetId); // 416.2; false = already Ready (416.1.b)
    ctx.log(
      readied
        ? `Vi - Piltover Enforcer: readied ${targetId} (416.2)`
        : `Vi - Piltover Enforcer: ${targetId} is already Ready — no change (416.1.b)`,
    );
  },
};

export const ViPiltoverEnforcer: CardDefinition = {
  entityId: VI_PILTOVER_ENFORCER_ENTITY_ID,
  name: "Vi - Piltover Enforcer",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  // "excess-damage" is NOT a registered mechanic id: the excess clause is a Trigger CONDITION
  // (excessDamageAssignedAtLeast, 383.2.a.1 / 467.2.c.4), same as Hextech Gauntlets / Yeti Brawler /
  // Tryndamere, which declare only "triggered-ability" (+ effect ids). Declaring it fails the
  // requires ⊆ IMPLEMENTED_MECHANICS invariant (cards-real.test.ts).
  requires: ["triggered-ability", "exhaust", "ready"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-229-219; 'When you conquer, if you assigned 3 or more excess damage, you may exhaust me " +
    "to ready a unit.' — 473.2.a / 383.4.c / 174.2.b (Legend Zone Conquer), 383.2.a.1 / 467.2.c.4 (excess >= 3 " +
    "Condition), 403.1.b.1 / 405.1 (exhaust me, cost within the instruction), 416.2 (exhaust / ready), 355.9.a.1 " +
    "(a unit), 403.2 / 403.4 (chosen target; removed if none).",
  resolve: () => {},
  triggeredAbilities: [viConquerReadyUnit],
};

// ─── Pyke - Bloodharbor Ripper ──────────────────────────────

/**
 * ":rb_energy_1:, :rb_exhaust:: Return a friendly unit at a battlefield to its owner's hand. Play a Gold gear token
 * exhausted." (204.1.b, 355.9.a.1, 143.3, 107.6.f, 056.2, 435, 440.2, 440.4, 187.5, 377.1).
 */
export const pykeBloodharborRipperActivated: ActivatedAbilitySpec = {
  costEnergy: PYKE_ACTIVATION_ENERGY,
  costExhaust: true,
  targets: [{ kind: "unit", scope: "friendly", location: "battlefield", countMin: 1, countMax: 1 }],
  effectText:
    ":rb_energy_1:, :rb_exhaust:: Return a friendly unit at a battlefield to its owner's hand. Play a Gold gear token exhausted.",
  effects: [
    { op: "returnToHand", target: { description: "a friendly unit at a battlefield", countMin: 1, countMax: 1,
      isValid: (state, id, _chosen, controller) => {
        const unit = boardUnit(state, id);
        return unit?.zone === "battlefield" && unit.controllerId === controller;
      } } },
    { op: "createToken", specId: "Gold::exhausted", location: "base", viaPlay: true },
  ],
};

export const PykeBloodharborRipper: CardDefinition = {
  entityId: PYKE_BLOODHARBOR_RIPPER_ENTITY_ID,
  name: "Pyke - Bloodharbor Ripper",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["activated-ability", "exhaust", "return-to-hand", "token-create", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-185-219; ':rb_energy_1:, :rb_exhaust:: Return a friendly unit at a battlefield to its owner's " +
    "hand. Play a Gold gear token exhausted.' — 204.1.b / 356 / 163.1 (Energy cost), 143.3 (source [Exhaust] cost), " +
    "174.8 / 174.2.b (Legend Zone activated source), 377.1 / 377.3 (activated ability on the Chain), 355.9.a.1 (a " +
    "friendly unit at a battlefield), 107.6.f / 056.2 / 435 (return to owner's hand; Gear detaches), 359.3.e.5 " +
    "(target no longer legal: ignored), 440.2 / 440.4 / 187.5 (Gold gear token created at Base, exhausted).",
  resolve: () => {},
};

// ─── Registration ────────────────────────────────────────────

let registered = false;

/** Register Vi - Piltover Enforcer and Pyke - Bloodharbor Ripper (default registry). Idempotent. */
export function registerLegendBatch9(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(ViPiltoverEnforcer.entityId)) registerCard(ViPiltoverEnforcer);
  if (!hasCardDefinition(PykeBloodharborRipper.entityId)) registerCard(PykeBloodharborRipper);
  if (activatedAbilitiesOf(PYKE_BLOODHARBOR_RIPPER_ENTITY_ID).length === 0) {
    registerActivatedAbilities(PYKE_BLOODHARBOR_RIPPER_ENTITY_ID, [pykeBloodharborRipperActivated]);
  }
}

registerLegendBatch9();
