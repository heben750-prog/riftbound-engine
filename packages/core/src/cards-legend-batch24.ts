/**
 * LEGEND-24 (LANE-A-1) — two Legends, both Spiritforged, printed text verbatim from
 *
 *   Jax - Grandmaster At Arms::Legend (sfd-193-221):
 *     ":rb_energy_1:, :rb_exhaust:: Attach a detached Equipment you control to a unit you control.
 *      :rb_exhaust:: Attach an attached Equipment you control to a unit you control."
 *
 *   Renata Glasc - Chem-Baroness::Legend (sfd-201-221):
 *     "When you or an ally hold, you may exhaust me to play a Gold gear token exhausted.
 *      While your score is within 3 points of the Victory Score, your Gold [ADD] an additional :rb_energy_1:."
 *
 * Jax (G7 — gear-target + unit-target activated ability):
 *  - Ability 1 `[1 Energy], [Exhaust]`: target group 0 = a detached Equipment you control (Board, Gear,
 *    `attachment: "detached"`, `equipment: true`); group 1 = a unit you control. Resolves through the ONE
 *    attach primitive `gear.ts::attachCardToUnit` (434 / 435.1.f re-attach / 435.1.g / 435.5).
 *  - Ability 2 `[Exhaust]`: same shape with `attachment: "attached"`. Re-attaching to the current bearer is
 *    the no-op of 435.1.g / 435.1.i ("nothing additional happens") — a legal activation, nothing moves.
 *  - Candidate pools, enumeration and validation share `actions.ts::activatedTargetCandidates`, so the
 *    attachment state is read live from `CardInstance.attachedToInstanceId`; no card name is tested.
 *
 * Renata (G10 — the Gold Add modifier):
 *  - Trigger: `held` (you-or-ally = the controller's own hold in duel mode, see cards-r85-batch27.ts Vex),
 *    Legend Zone source, optional `exhaustSelf` within the instruction (403.1.b.1 / 416.1.b), resolves
 *    `GOLD_EXHAUSTED_SPEC` (440.1 / 440.2 / 187.5) to the controller's Base — the Sivir precedent.
 *  - Static: `goldAddEnergyBonus` (carddefs.ts) — live read of "score within 3 points of the Victory Score"
 *    (victory.ts::isScoreNearVictory with victoryScoreFor, the same helper Corrupted Dragon / Leona use).
 *    The Gold token's own Add resolution (cards-token.ts::goldAddEnergyBonusFor) adds that Energy on top of
 *    its printed [A]. Derived on read: NO new semantic-hash field.
 *
 * Rule basis (core-20261009):
 *  - 174.2.b / 384.2: both Legends act from the Legend Zone (sourceZone "legendZone").
 *  - 377.1 / 203.1 / 143.3 / 416.2 / 416.1.b: the [Energy] and [Exhaust] costs are paid before the effect; the
 *    Legend must be Ready for [Exhaust].
 *  - 355.9 / 355.9.a.1: the Equipment and the unit are chosen targets, each legal only at selection and at
 *    resolution (403.2: a target that has left the board does nothing).
 *  - 150.1 / 818.5: "Equipment" = Gear with an Equip ability (quick-draw.ts::isEquipmentGear).
 *  - 434 / 435.1.f / 435.1.g / 435.1.i / 435.5 / 436.1.a: attach, re-attach, no-op to the current bearer,
 *    attaching does not ready or exhaust the Equipment.
 *  - 473.2.b / 383.4.d / 403.1 / 403.1.b.1 / 431: the hold trigger and the "you may" exhaust.
 *  - 187.5 / 440.1 / 440.2: the Gold gear token is created exhausted.
 *  - 430.1 / 430.5: an Add puts resources into the Rune Pool; the extra [1] is Energy.
 *
 * Status (see tests/legend24-jax-renata.test.ts):
 *  - Jax: FULL for both abilities (the printed targets, costs, attach/re-attach and the failure edges).
 *  - Renata: FULL for the hold trigger and the Gold Add bonus (both windows of the score check and multiple
 *    Gold tokens). The Gold token's own remaining gaps are the pre-existing ones recorded in tokens.ts.
 */
import type { CardDefinition, ResolveContext, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { registerActivatedAbilities, type ActivatedAbilityContext } from "./activated.js";
import { GOLD_EXHAUSTED_SPEC } from "./cards-token.js";
import { attachCardToUnit, findBoardCard } from "./gear.js";
import { playTokens } from "./actions.js";
import { isScoreNearVictory, victoryScoreFor } from "./victory.js";
import { isUnitInstance } from "./unit-type.js";

export const JAX_GRANDMASTER_AT_ARMS_ENTITY_ID = "Jax Grandmaster At Arms::Legend";
export const RENATA_GLASC_CHEM_BARONESS_ENTITY_ID = "Renata Glasc Chem Baroness::Legend";

/** "within 3 points of the Victory Score" — the printed window (Renata). */
export const RENATA_SCORE_WINDOW = 3;
/** "your Gold [ADD] an additional [1]" — one Energy per Gold Add. */
export const RENATA_GOLD_ADD_BONUS_ENERGY = 1;
/** "play a Gold gear token exhausted" — one token. */
export const RENATA_GOLD_TOKEN_COUNT = 1;

// ─── Jax Grandmaster At Arms (Legend) ────────────────────────

/**
 * The shared re-attach resolution for both Jax abilities. Target order is the group order:
 * `targetInstanceIds[0]` = the Equipment, `targetInstanceIds[1]` = the unit. A target that is no
 * longer on the Board when the ability resolves does nothing (403.2) — no throw, no fallback.
 */
function jaxReattach(ctx: ActivatedAbilityContext): void {
  const gearId = ctx.targetInstanceIds?.[0];
  const unitId = ctx.targetInstanceIds?.[1];
  if (gearId === undefined || unitId === undefined) {
    throw new Error("Jax, Grandmaster At Arms: attach ability resolved without an Equipment and a unit (355.9)");
  }
  const gear = findBoardCard(ctx.state, gearId);
  const unit = findBoardCard(ctx.state, unitId);
  if (!gear || gear.cardType !== "Gear" || !unit || !isUnitInstance(unit) || (unit.zone !== "base" && unit.zone !== "battlefield")) {
    ctx.log(`Jax: a target left the board — nothing happens (403.2)`);
    return;
  }
  // 434 / 435.1.f: re-attaching detaches from the old bearer first; 435.1.g / 435.1.i: the current
  // bearer is a no-op. 435.5: attaching never readies or exhausts the Equipment.
  attachCardToUnit(ctx.state, gear, unit, ctx.playerId);
  ctx.log(`Jax: attached ${gear.entityId} ${gear.instanceId} to ${unit.entityId} ${unit.instanceId} (434 / 435)`);
}

export const JaxGrandmasterAtArms: CardDefinition = {
  entityId: JAX_GRANDMASTER_AT_ARMS_ENTITY_ID,
  name: "Jax - Grandmaster At Arms",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "" },
  targets: [],
  requires: ["activated-ability", "gear-attach", "exhaust"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: sfd-193-221; ':rb_energy_1:, :rb_exhaust:: Attach a detached Equipment you control to a unit you " +
    "control.' / ':rb_exhaust:: Attach an attached Equipment you control to a unit you control.' — 174.8 / 376 " +
    "(Legend Activated Ability), 174.2.b / 384.2 (Legend Zone source), 377.1 / 203.1 (cost before effect), 143.3 / " +
    "416.1.b / 416.2 ([E] / [Exhaust] costs), 355.9 / 355.9.a.1 (chosen targets), 150.1 / 818.5 (Equipment), " +
    "434 / 435.1.f / 435.1.g / 435.1.i / 435.5 / 436.1.a (attach, re-attach, no-op to current bearer, no ready).",
  resolve: () => {},
};

// ─── Renata Glasc - Chem-Baroness (Legend) ───────────────────

const RENATA_HOLD_ABILITY: TriggeredAbilityDefinition = {
  when: "held",
  sourceZone: "legendZone",
  optional: true,
  costWithinInstruction: { kind: "exhaustSelf" },
  condition: (_state, source, event) => {
    const e = event as { kind?: string; playerId?: number } | undefined;
    // "When you or an ally hold": duel mode has no ally hold (cards-r85-batch27.ts Vex); the controller's hold only.
    return e?.kind === "held" && e.playerId === source.controllerId;
  },
  ruleBasis:
    "core-20261009: sfd-201-221; 'When you or an ally hold, you may exhaust me to play a Gold gear token exhausted.' — " +
    "473.2.b / 383.4.d (hold), 174.2.b / 384.2 (Legend Zone source), 403.1 / 403.1.b.1 (you may; exhaust me within the " +
    "instruction), 416.1.b, 440.1 / 440.2 (Gold token exhausted), 187.5.",
  resolve: (ctx: ResolveContext) => {
    const tokens = playTokens(ctx.state, {
      specId: GOLD_EXHAUSTED_SPEC,
      controllerId: ctx.item.controllerId,
      location: "base",
      count: RENATA_GOLD_TOKEN_COUNT,
    });
    ctx.log(`Renata Glasc: hold — played ${tokens.length} Gold gear token exhausted for controller ${ctx.item.controllerId} (440.1)`);
  },
};

export const RenataGlascChemBaroness: CardDefinition = {
  entityId: RENATA_GLASC_CHEM_BARONESS_ENTITY_ID,
  name: "Renata Glasc - Chem-Baroness",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "" },
  targets: [],
  requires: ["triggered-ability", "exhaust", "token-create"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: sfd-201-221; 'When you or an ally hold, you may exhaust me to play a Gold gear token exhausted.' and " +
    "'While your score is within 3 points of the Victory Score, your Gold [ADD] an additional [1].' — 473.2.b / 383.4.d, " +
    "174.2.b / 384.2, 403.1.b.1, 416.1.b, 440.1 / 440.2, 187.5 (Gold), 430.1 / 430.5 (Add), Victory Score window " +
    "(victory.ts::isScoreNearVictory, within 3).",
  resolve: () => {},
  /** Static: the Energy each Gold Add of the controller gains while their score is within 3 of the Victory Score. */
  goldAddEnergyBonus: (state, controllerId) => {
    const player = state.players[controllerId];
    if (!player) return 0;
    return isScoreNearVictory(player.points, RENATA_SCORE_WINDOW, victoryScoreFor(state))
      ? RENATA_GOLD_ADD_BONUS_ENERGY
      : 0;
  },
  triggeredAbilities: [RENATA_HOLD_ABILITY],
};

// ─── Registration ────────────────────────────────────────────

let registered = false;

export function registerLegendBatch24(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(JaxGrandmasterAtArms.entityId)) registerCard(JaxGrandmasterAtArms);
  if (!hasCardDefinition(RenataGlascChemBaroness.entityId)) registerCard(RenataGlascChemBaroness);
  // Jax's two printed Activated Abilities. Both are [Exhaust]; ability 1 also costs [1 Energy].
  registerActivatedAbilities(JAX_GRANDMASTER_AT_ARMS_ENTITY_ID, [
    {
      costEnergy: 1,
      costExhaust: true,
      targets: [
        { kind: "gear", scope: "friendly", location: "board", attachment: "detached", equipment: true },
        { kind: "unit", scope: "friendly", location: "board" },
      ],
      effectText: ":rb_energy_1:, :rb_exhaust:: Attach a detached Equipment you control to a unit you control.",
      resolve: (ctx) => jaxReattach(ctx),
    },
    {
      costExhaust: true,
      targets: [
        { kind: "gear", scope: "friendly", location: "board", attachment: "attached", equipment: true },
        { kind: "unit", scope: "friendly", location: "board" },
      ],
      effectText: ":rb_exhaust:: Attach an attached Equipment you control to a unit you control.",
      resolve: (ctx) => jaxReattach(ctx),
    },
  ]);
}

registerLegendBatch24();
