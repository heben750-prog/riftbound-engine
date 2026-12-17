/**
 *
 * Printed text (rad-20261031 / cards-20260909; no errata in qa-errata-map.json):
 *   "[Deploy] (Play this only to a battlefield. When an opponent holds here, kill this.)"
 *   "[Ganking] (While this is a unit, it can move from battlefield to battlefield.)"
 *   "When you play or move this, choose one — Draw 1. / Deal 2 to enemy units here."
 *
 *  - [Deploy] (830.1.b): the existing `deploy` pipeline. `requires` carries "deploy", so the Gear has no Base
 *    play (830.1.b) and rests in `bf.deployGears` (830.1.b.3); the opponent-hold kill is deploy.ts.
 *  - [Ganking] (810.1.c / 144.4.c) permits a Battlefield-to-Battlefield Move while the Ball is a Unit.
 *  - "When you play or move this, choose one" (383.4.a.2 / 403.2): both events share the modal trigger
 *    (`modes` -> `chosenMode`, as Qiyana, Victorious). Neither mode has a printed target (355.5.b).
 *  - "Draw 1" (431): `drawCards`, Burn Out aware.
 *  - "Deal 2 to enemy units here" (715.1): `dealDamageEach` over the enemy Units at the Ball's Battlefield, one
 *    Deal per Unit, no unit choice needed.
 *
 * Rule basis: 144.4.c / 810 (Ganking, Unit-only), 355.3 / 403.2 (choose one mode at the trigger), 355.5.b (no
 * printed target), 383.4.a.2 (played Play Effect), 417 (Deploy Gear stays on its Battlefield), 431 (draw),
 * 715.1 (per-unit Deal), 830.1.b / 830.1.b.3 (Deploy).
 *
 * Registered at module load (same pattern as cards-r85-batch-g.ts), re-exported from index.ts.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { getCardDefinition, registerCard } from "./carddefs.js";
import { dealDamageEach, drawCards } from "./effects.js";
import { findBoardCard } from "./gear.js";
import { isUnitInstance } from "./unit-type.js";

export const THE_BALL_ENTITY_ID = "The Ball::Gear";

/** "Deal 2 to enemy units here" (715.1; printed value). */
export const THE_BALL_DEAL_DAMAGE = 2;

/** The two modes of "choose one" (403.2). */
export const THE_BALL_MODES = ["draw", "deal"] as const;

export const TheBall: CardDefinition = {
  entityId: THE_BALL_ENTITY_ID,
  name: "The Ball",
  cardType: "Gear",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Calm", powerDomains: ["Calm", "Mind"] },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Calm" },
    equippable: false,
  },
  targets: [],
  requires: ["gear", "deploy", "triggered-ability", "draw", "damage"],
  ruleBasis:
    "core-20261009: rad-146-167 The Ball; '[Deploy] [Ganking] When you play or move this, choose one — Draw 1. / " +
    "Deal 2 to enemy units here.' — 830.1.b / 830.1.b.3 (Deploy), 810.1.c / 144.4.c (Ganking, Unit-only), 355.3 / 403.2 " +
    "(choose one mode), 383.4.a.2 (played Play Effect), 355.5.b (no printed target), 431 (draw), 715.1 (per-unit Deal).",
  // The played and moved triggers resolve on the Chain.
  resolve: () => {
    throw new Error("The Ball::Gear has no chain-resolve path (Gear; Deploy is off-chain)");
  },
  triggeredAbilities: [
    {
      when: "played",
      snapshotSourceObject: true,
      additionalSelfEvent: "moved",
      modes: THE_BALL_MODES,
      ruleBasis:
        "rad-146-167 — 'When you play or move this, choose one — Draw 1. / Deal 2 to enemy units here.' (383.4.a.2, 403.2, 431, 715.1)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const controller = item.controllerId;
        if (item.chosenMode === "draw") {
          drawCards(state, controller, 1, ctx.rng);
          ctx.log("The Ball: played — draws 1 (431)");
          return;
        }
        if (item.chosenMode === "deal") {
          const source = findBoardCard(state, item.instanceId);
          if (!source || source.hidden || (item.triggerSourceObjectKey && source.boardObjectKey !== item.triggerSourceObjectKey)) return;
          const location = source.zone === "base" ? state.players[source.controllerId].base : state.battlefields[source.battlefieldIndex!]?.units;
          const targets = (location ?? []).filter(unit => isUnitInstance(unit) && !unit.hidden && unit.controllerId !== controller).map(unit => unit.instanceId);
          if (targets.length > 0) {
            dealDamageEach(state, targets, {
              sourceObjectId: `${item.instanceId}#ability${item.triggerAbilityIndex ?? 0}`,
              sourceType: "ability",
              responsiblePlayerId: controller,
              baseAmount: THE_BALL_DEAL_DAMAGE,
              damageProperties: {},
              originatingEffectId: item.entityId,
            });
          }
          ctx.log(`The Ball: played — dealt ${THE_BALL_DEAL_DAMAGE} to ${targets.length} enemy unit(s) here (715.1)`);
          return;
        }
        // 403.2: finalizeTrigger rejects a missing/undeclared mode.
        throw new Error("The Ball::Gear: no declared mode on the chain item (rule 403.2)");
      },
    },
  ],
};

let registered = false;

/** Idempotent; module side effect like the other cards-r85-batch-*.ts files. */
export function registerR85BatchH(): void {
  if (registered) return;
  registered = true;
  if (getCardDefinition(THE_BALL_ENTITY_ID) === undefined) {
    registerCard(TheBall);
  }
}

registerR85BatchH();
