/**
 * AKALI-2 — Akali - Rogue Assassin (Legend, ven-139-166; Overnumbered ven-189-166 shares the
 * canonical entity "Akali Rogue Assassin::Legend").
 *
 * Printed text (cards-20261031.json, ven-139-166, verbatim):
 *   "[Empower] :rb_energy_3::rb_rune_rainbow: (:rb_energy_3::rb_rune_rainbow:: Empower this.
 *    Use only if not Empowered.)[Action][>] :rb_exhaust:: If it's your turn, move a friendly unit
 *    in a showdown to base and if I'm [Empowered], ready it."
 *
 * Ability index (printed order, registerActivatedAbilities):
 *   0  [Empower] [3][rainbow]           — Empower Cost (827.1.c.1), via cards-empower-cost.ts.
 *   1  [Action][>] [Exhaust]: ...        — Action-timed (806.1.c.2), exhausts the Legend (416.2).
 *
 * Rule basis (core-20261009):
 *   827.1 / 827.1.c.1 / 827.2 — Empower Cost; the Legend source is Empowered from its Legend Zone.
 *   806.1.c.2 / 806.2 — "[Action][>]" on an activated ability: activatable during showdowns on any
 *     player's turn (Focus holder only in an Open Showdown, 313.4 / 347.1; no Closed-State timing,
 *     309.1.a). Outside a Showdown the default own-turn timing still applies (145.2 / 381).
 *   135.2.b.5 — the worked example for this card: "If it's your turn," is an INSTRUCTION condition
 *     that applies to every later instruction in the sentence, including "if I'm [Empowered], ready
 *     it." (second condition: only "ready it"). The rules reference therefore checks "If it's your
 *     turn" at RESOLUTION, not as an activation gate: on an opponent's turn in a showdown the
 *     ability can be activated (the cost is paid) and then does nothing. This is the rules text, and
 *     it deliberately differs from a naive "not usable on the opponent's turn" reading.
 *   403.2 / 403.4 — target legality at resolution: a unit that is no longer a friendly unit in the
 *     current showdown is an illegal target and nothing happens.
 *   355.4 / 144.4.b — "move ... to base" is an effect Move (`moveUnitToDestination`).
 *   443.2 / 827.2 — "if I'm [Empowered]" is read LIVE at resolution from the Legend Zone source
 *     (`findEmpowerSource`, 174.2.b).
 *   416.1 — "ready it" (`readyUnit`).
 *
 * Primitives used / added:
 *   - `actionTimed` (activated.ts, 806.1.c.2) — timing permission, read by actions.ts::activatedTimingError.
 *   - target filter `"in-showdown"` (activated.ts / actions.ts) — a friendly Unit at the Battlefield of the
 *     current Showdown (the Syndra "I'm in a showdown" reading, primitives-g1-b.ts). Not a guess at the
 *     filter: it is the same local-showdown predicate the engine already uses for Syndra.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { ActivatedAbilitySpec } from "./activated.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { empowerCostAbility } from "./cards-empower-cost.js";
import { findEmpowerSource } from "./empower.js";
import { findUnit, readyUnit } from "./effects.js";
import { moveUnitToDestination } from "./primitives-prod-mv.js";
import type { GameState, PlayerId } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

export const AKALI_ROGUE_ASSASSIN_ENTITY_ID = "Akali Rogue Assassin::Legend";

/** `[Empower] [3][rainbow]` — 3 Energy + 1 rainbow (Universal) Power (827.1.c.2). */
export const AKALI_EMPOWER_ENERGY = 3;
export const AKALI_EMPOWER_POWER = 1;

/** "if I'm [Empowered]" — the Legend's live Empowered status (827.2 / 174.2.b). */
export function akaliSourceEmpowered(state: GameState, instanceId: string): boolean {
  return findEmpowerSource(state, instanceId)?.empowered === true;
}

/**
 * 403.2 legality of the chosen target at resolution: still a Unit controlled by the activator,
 * on a Battlefield, at the Battlefield of the Showdown that is current now.
 */
function isFriendlyUnitInCurrentShowdown(state: GameState, unitId: string, playerId: PlayerId): boolean {
  const unit = findUnit(state, unitId);
  if (unit === undefined || !isUnitInstance(unit) || unit.zone !== "battlefield") return false;
  if (unit.controllerId !== playerId) return false;
  const showdown = state.activeShowdown;
  if (showdown === null || showdown === undefined) return false;
  return unit.battlefieldIndex === showdown.battlefieldIndex;
}

export const AkaliRogueAssassin: CardDefinition = {
  entityId: AKALI_ROGUE_ASSASSIN_ENTITY_ID,
  name: "Akali - Rogue Assassin",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["empower", "empowered", "activated-ability", "exhaust", "targeting", "move", "ready"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ven-139-166; '[Empower] [3][rainbow] (Empower this. Use only if not Empowered.)" +
    "[Action][>] [Exhaust]: If it's your turn, move a friendly unit in a showdown to base and if I'm " +
    "[Empowered], ready it.' — 827.1 / 827.1.c.1 / 827.2 (Empower Cost, Legend source), 806.1.c.2 / 806.2 " +
    "(Action timing on an activated ability), 309.1.a / 313.4 / 347.1 (Open Showdown: Focus holder), " +
    "135.2.b.5 ('If it's your turn' is an instruction condition checked at resolution; the second " +
    "condition applies only to 'ready it'), 403.2 (target legality), 355.4 / 144.4.b (Move to base), " +
    "416.1 (ready), 443.2 / 174.2.b (live Empowered status).",
  resolve: () => {},
};

function akaliMoveAndReadyAbility(): ActivatedAbilitySpec {
  return {
    costExhaust: true,
    actionTimed: true,
    targets: [{ kind: "unit", scope: "friendly", location: "battlefield", filter: "in-showdown" }],
    effectText: "[Action][>] :rb_exhaust:: If it's your turn, move a friendly unit in a showdown to base and if I'm [Empowered], ready it.",
    resolve: (ctx) => {
      // 135.2.b.5: "If it's your turn" conditions every instruction in the sentence. Checked at
      // resolution; the exhaust cost was already paid on activation.
      if (ctx.state.turnPlayerId !== ctx.playerId) {
        ctx.log("Akali, Rogue Assassin: not your turn — instruction does nothing (135.2.b.5)");
        return;
      }
      const targetId = ctx.targetInstanceIds?.[0];
      if (targetId === undefined) {
        ctx.log("Akali, Rogue Assassin: no unit chosen — nothing happens (403.4)");
        return;
      }
      if (!isFriendlyUnitInCurrentShowdown(ctx.state, targetId, ctx.playerId)) {
        ctx.log(`Akali, Rogue Assassin: ${targetId} is no longer a friendly unit in the showdown — illegal target (403.2)`);
        return;
      }
      const moved = moveUnitToDestination(ctx.state, targetId, "base");
      ctx.log(
        moved.moved
          ? `Akali, Rogue Assassin: moved ${targetId} to base (355.4)`
          : `Akali, Rogue Assassin: ${targetId} could not move to base (${moved.reason}) (144.4.b)`,
      );
      // "if I'm [Empowered], ready it" — the second condition applies only to this instruction (135.2.b.5).
      if (akaliSourceEmpowered(ctx.state, ctx.instanceId)) {
        readyUnit(ctx.state, targetId);
        ctx.log(`Akali, Rogue Assassin: Empowered — readied ${targetId} (416.1)`);
      } else {
        ctx.log("Akali, Rogue Assassin: not Empowered — the unit is not readied");
      }
    },
  };
}

let registered = false;

/** Register Akali, Rogue Assassin with its two printed abilities. Idempotent. */
export function registerAkaliRogueAssassin(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(AkaliRogueAssassin.entityId)) registerCard(AkaliRogueAssassin);
  if (activatedAbilitiesOf(AKALI_ROGUE_ASSASSIN_ENTITY_ID).length === 0) {
    registerActivatedAbilities(AKALI_ROGUE_ASSASSIN_ENTITY_ID, [
      {
        ...empowerCostAbility({
          energy: AKALI_EMPOWER_ENERGY,
          power: { amount: AKALI_EMPOWER_POWER, domain: "Universal" },
        }),
      },
      akaliMoveAndReadyAbility(),
    ]);
  }
}
