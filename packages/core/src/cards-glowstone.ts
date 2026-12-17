/**
 * Glowstone (ven-133-166) — Gear, Order, Rare, 2 Energy. Glowstone G2 (whole card).
 *
 * Printed text (pinned 2026-09-09 snapshot):
 *   "[Empower] [A][A] (Empower me. Use only if not Empowered.)
 *    Disempower this, [exhaust]: Choose a player. They gain control of this and
 *    recall it. (Send it to their base.)
 *    At the end of your turn, kill this and deal 5 to all units you control."
 *
 * THREE PRINTED CLAUSES, ONE CARD:
 *  1. [Empower] [A][A] — the Empower [Cost] keyword (827.1.c.1). Reuses
 *     `cards-empower-cost.ts::empowerCostAbility` with a Universal Power cost; the
 *     effect is the Empowered STATUS only (`empower.ts::empowerSource`, 827.2).
 *  2. Disempower this, [exhaust]: choose a player; they gain control of this and
 *     recall it. The cost removes the Empowered status (443.1.a) and exhausts the
 *     Gear, paid at activation before the effect (203.1). The effect is the
 *     G1 control primitive `gear.ts::gainControlOfGear` (182 / 188), which ends the
 *     Gear in its controller's Base. The player is a chosen target (355.7), so the
 *     chooser may be the activator itself.
 *  3. "At the end of your turn" — a Triggered Ability whose event is the Ending
 *     Step of a turn (317.1 / 383.2.a). "Your" is the CURRENT controller of the
 *     Gear (383.4), so a Gear that changed hands fires at its new controller's end
 *     of turn. The effect: kill this (148.1.a.4 — the Gear goes to its OWNER's
 *     Trash, G1 `killGear`), then deal 5 to each Unit the same player controls at
 *     resolution (715.1, `dealDamageEach`).
 *
 * SOURCE LEFT THE BOARD (383.2.c.2 / 443.2): an ability on the Chain resolves even
 * if its Gear has left the Board. Clause 2 then has no object to give away and logs
 * a no-op. Clause 3 uses the live state: a Gear no longer on the Board is not killed
 * and deals no damage to any player.
 *
 *  - 442 Empower game action / 442.1.a.1 Disempower no-op / 442.1.b-c no re-Empower
 *  - 443.1.a Disempower (binary status, Board objects, 443.2)
 *  - 827.1.b / 827.1.c.1 Empower [Cost] keyword; 827.2 the action Empowers the source
 *  - 355.7 choose a player; 203.1 cost before effect; 203.3 unpayable cost = no action
 *  - 182 / 188 control of Gear, 056 Base storage is owner-keyed
 *  - 317.1 Ending Step; 383.2.a / 383.4 "your turn" = controller of the source
 *  - 148.1.a.4 Gear is killed to its owner's Trash; 715.1 Deal per unit
 */
import type { CardDefinition, ResolveContext, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { registerActivatedAbilities, activatedAbilitiesOf, type ActivatedAbilityContext } from "./activated.js";
import { empowerCostAbility } from "./cards-empower-cost.js";
import { findBoardCard, gainControlOfGear, killGear } from "./gear.js";
import { dealDamageEach } from "./effects.js";
import { baseUnitsControlledBy } from "./base-control.js";
import { END_OF_TURN_TRIGGER_WHEN } from "./triggers.js";
import { parsePlayerTarget } from "./target-selection.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

export const GLOWSTONE_ENTITY_ID = "Glowstone::Gear";

/** `[Empower] [A][A]` — two Universal Power (Rune) components (827.1.c.2). */
export const GLOWSTONE_EMPOWER_POWER = { amount: 2, domain: "Universal" } as const;

/** "At the end of your turn, kill this and deal 5 to all units you control." */
export const GLOWSTONE_END_OF_TURN_DAMAGE = 5;

/**
 * Every Unit the player CONTROLS on the Board, in a deterministic order: Bases
 * first (control view, base-control.ts), then Battlefields by index. Hidden
 * Units are not Units on the Board for this purpose (422.3).
 */
function unitsControlledOnBoard(state: GameState, playerId: PlayerId): CardInstance[] {
  const out: CardInstance[] = baseUnitsControlledBy(state, playerId).filter((u) => !u.hidden);
  for (const bf of state.battlefields) {
    for (const unit of bf.units) {
      if (unit.controllerId === playerId && isUnitInstance(unit) && !unit.hidden) out.push(unit);
    }
  }
  return out;
}

/**
 * "At the end of your turn, kill this and deal 5 to all units you control."
 *
 * The producer (`turn.ts::processEndTurn`) matches "your" to the source's live
 * controller. The resolution re-reads the Gear's live controller BEFORE it is
 * killed, because `killGear` resets `controllerId` to the owner (G1). The damage
 * is then dealt to that player's Units, so the previous controller is never hit
 * after a control change (383.3.a / 359.3.e).
 */
const GLOWSTONE_END_OF_TURN: TriggeredAbilityDefinition = {
  when: END_OF_TURN_TRIGGER_WHEN,
  ruleBasis:
    "ven-133-166 'At the end of your turn, kill this and deal 5 to all units you control.'; " +
    "317.1 (Ending Step), 383.2.a / 383.4 ('your' = controller of the source), " +
    "148.1.a.4 (kill a Gear), 715.1 (Deal to each unit)",
  resolve: (ctx: ResolveContext) => {
    const gear = findBoardCard(ctx.state, ctx.item.instanceId);
    if (gear === undefined || gear.cardType !== "Gear") {
      ctx.log(
        `Glowstone: source ${ctx.item.instanceId} is no longer on the Board — no kill, no damage (383.2.c.2)`,
      );
      return;
    }
    // 383.4: the damage is dealt by the Gear's CURRENT controller at resolution.
    const controllerId = gear.controllerId;
    killGear(ctx.state, gear, "glowstone-end-of-turn");
    const units = unitsControlledOnBoard(ctx.state, controllerId);
    if (units.length > 0) {
      // 715.1: one Deal per Unit; lethal Units die together after all are marked.
      dealDamageEach(
        ctx.state,
        units.map((unit) => unit.instanceId),
        {
          sourceObjectId: GLOWSTONE_ENTITY_ID,
          sourceType: "ability",
          responsiblePlayerId: controllerId,
          baseAmount: GLOWSTONE_END_OF_TURN_DAMAGE,
          damageProperties: {},
          originatingEffectId: GLOWSTONE_ENTITY_ID,
        },
      );
    }
    ctx.log(
      `Glowstone: end of turn — killed; dealt ${GLOWSTONE_END_OF_TURN_DAMAGE} to ${units.length} unit(s) controlled by player ${controllerId} (383.4 / 715.1)`,
    );
  },
};

/**
 * "Disempower this, [exhaust]: Choose a player. They gain control of this and
 * recall it." Index 1 of the Glowstone activated abilities.
 */
const GLOWSTONE_DISEMPOWER_ABILITY = {
  costDisempowerSource: true,
  costExhaust: true,
  choosePlayer: true,
  effectText: "Choose a player. They gain control of this and recall it. (Send it to their base.)",
  resolve: (ctx: ActivatedAbilityContext) => {
    const chosen = ctx.targetInstanceIds?.[0];
    const newController = chosen === undefined ? undefined : parsePlayerTarget(chosen, ctx.state.players.length);
    if (newController === undefined) {
      ctx.log(`Glowstone: no chosen player on the chain item — no effect (355.7)`);
      return;
    }
    // 443.2 / 383.2.c.2: a Gear that left the Board is a different object — no control change.
    const gear = findBoardCard(ctx.state, ctx.instanceId);
    if (gear === undefined) {
      ctx.log(`Glowstone: source ${ctx.instanceId} left the board — nothing to give away (443.2)`);
      return;
    }
    const changed = gainControlOfGear(ctx.state, gear, newController.playerId);
    ctx.log(
      changed
        ? `Glowstone ${ctx.instanceId}: player ${newController.playerId} gains control and it is recalled to Base (182 / 188)`
        : `Glowstone ${ctx.instanceId}: player ${newController.playerId} already controls it — no change (182)`,
    );
  },
};

export const Glowstone: CardDefinition = {
  entityId: GLOWSTONE_ENTITY_ID,
  name: "Glowstone",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Order" },
    equippable: false,
  },
  targets: [],
  requires: ["gear", "empower", "exhaust", "triggered-ability"],
  supportNotes: [],
  ruleBasis:
    "ven-133-166 Glowstone (Gear, Order, 2 Energy). [Empower] [A][A] (827.1.c.1 / 442); " +
    "Disempower this, [exhaust]: Choose a player — gain control and recall (443.1.a, 355.7, " +
    "182 / 188, gear.ts::gainControlOfGear); At the end of your turn, kill this and deal 5 " +
    "to all units you control (317.1, 383.4, 148.1.a.4, 715.1).",
  // A Gear is not a spell: playing it runs no effect of its own.
  resolve: () => {},
  triggeredAbilities: [GLOWSTONE_END_OF_TURN],
};

export function registerGlowstoneCard(): void {
  if (!hasCardDefinition(Glowstone.entityId)) registerCard(Glowstone);
  if (activatedAbilitiesOf(Glowstone.entityId).length === 0) {
    registerActivatedAbilities(Glowstone.entityId, [
      // [Empower] [A][A] — index 0 (printed first).
      empowerCostAbility({ power: { amount: GLOWSTONE_EMPOWER_POWER.amount, domain: GLOWSTONE_EMPOWER_POWER.domain } }),
      // Disempower this, [exhaust]: Choose a player — index 1.
      GLOWSTONE_DISEMPOWER_ABILITY,
    ]);
  }
}

registerGlowstoneCard();
