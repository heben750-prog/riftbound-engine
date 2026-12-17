/**
 * R85 conquer-choices slice — Hall of Legends (sfd-210-221) and Emperor's Dais
 * (sfd-207-221). Both are Battlefields with a "When you conquer here, you may
 * pay [1] ..." ability (473.2.a conquer Score ability; 403.1.b.1/405.1 optional
 * [1] ability cost answered by `chooseTriggerCost`). Registered in the separate
 * `battlefieldRegistry`, so `allCardDefinitions()` is unchanged.
 *
 * Hall of Legends: ready the controller's Champion Legend (415.3). A Legend in
 * the Legend Zone is not a Board Unit, so `readyUnit` is not used; the Legend's
 * `exhausted` flag is cleared directly. Already-ready = no-op.
 * 355.10.g: with 2+ Legends in the Legend Zone the controller chooses ONE to ready.
 * That choice is the mandatory `readyLegend` pause (sequential-choice.ts), answered
 * by `chooseSequentialUnit`. 0 Legends = nothing to ready (no-op, 359.3.e).
 * Proof tests: packages/core/tests/azir-batch-r3.test.ts.
 *
 * Emperor's Dais: printed "pay [1] and return a unit you control here to its
 * owner's hand. If you do, play a 2 Might Sand Soldier token here." The [1] is
 * the optional base cost (chooseTriggerCost). The returned unit is NOT a trigger
 * target: it is chosen at RESOLUTION, after payment, from the live Board
 * (sequential-choice.ts `returnOwnUnitHere`). 0 candidates → "If you do" not met;
 * exactly 1 → forced; 2+ → a mandatory pause answered by chooseSequentialUnit.
 * Proof tests: packages/core/tests/emperors-dais-resolution-choice.test.ts.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { getCardDefinition, registerBattlefieldCard } from "./carddefs.js";
import { moveCardToZone } from "./effects.js";
import { legendZoneCardsOf } from "./legend-zone.js";
import { DiscardPauseSignal } from "./discard-signal.js";
import {
  beginReadyLegendChoice,
  beginReturnOwnUnitHereChoice,
  ownUnitsHereCandidates,
} from "./sequential-choice.js";
import { playCreatedUnitToken } from "./actions.js";
import type { CardInstance, PlayerState } from "./types.js";

export const HALL_OF_LEGENDS_R85_ENTITY_ID = "Hall of Legends::Battlefield";
/** B2 — canonical-1110 identity (canonical-entity-ids.ts): no apostrophe, no fuzzy match. */
export const EMPERORS_DAIS_ENTITY_ID = "Emperors Dais::Battlefield";

const BATTLEFIELD_COST = { energy: 0, powerAmount: 0, powerDomain: "Colorless" };
const PAY_ONE = { energy: 1, powerAmount: 0, powerDomain: "Colorless" };

/** 415.3: ready one Legend in the Legend Zone (a ready Legend stays ready). */
function readyLegendCard(ctx: ResolveContext, legend: CardInstance): void {
  if (legend.exhausted) {
    legend.exhausted = false; // 415.3
    ctx.log(`Hall of Legends: paid [1]; readied legend ${legend.instanceId} (415.3)`);
  } else {
    ctx.log("Hall of Legends: paid [1]; legend already ready — nothing happens (415.3)");
  }
}

export const HallOfLegends: CardDefinition = {
  entityId: HALL_OF_LEGENDS_R85_ENTITY_ID,
  name: "Hall of Legends",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability"],
  supportNotes: [],
  ruleBasis:
    "sfd-210-221; 'When you conquer here, you may pay [1] to ready your legend.' — " +
    "473.2.a, 403.1.b.1/405.1, 415.3",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      cost: PAY_ONE,
      ruleBasis: "sfd-210-221 — conquer here, pay [1], ready your legend (473.2.a, 415.3, 355.10.g)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const player: PlayerState = state.players[item.controllerId]!;
        if (item.sequentialChoiceAnswered === true) {
          // Resumed after the `readyLegend` pause: ready exactly the recorded legend.
          const chosenId = item.sequentialChoiceInstanceId;
          const chosen = chosenId === undefined
            ? undefined
            : legendZoneCardsOf(player).find((l) => l.instanceId === chosenId);
          if (chosen === undefined) {
            ctx.log("Hall of Legends: chosen legend no longer in your Legend Zone — nothing readied (359.3.e.5)");
            return;
          }
          readyLegendCard(ctx, chosen);
          return;
        }
        const legends = legendZoneCardsOf(player);
        // No Legend in the Legend Zone: there is nothing to ready (359.3.e). No throw.
        if (legends.length === 0) {
          ctx.log("Hall of Legends: paid [1]; no legend in your Legend Zone — nothing to ready (359.3.e)");
          return;
        }
        if (legends.length === 1) {
          readyLegendCard(ctx, legends[0]!);
          return;
        }
        // 355.10.g: the controller chooses ONE of the 2+ Legends; the engine never picks.
        beginReadyLegendChoice(state, item.chainItemId, item.controllerId);
        ctx.log("Hall of Legends: paid [1]; the controller chooses one legend to ready (355.10.g)");
        throw new DiscardPauseSignal();
      },
    },
  ],
};

/** Battlefield index of the scoring source (the Battlefield-sourced ability's instanceId suffix). */
function battlefieldIndexOfSource(instanceId: string): number {
  return Number(instanceId.split(":")[1]);
}

export const EmperorsDais: CardDefinition = {
  entityId: EMPERORS_DAIS_ENTITY_ID,
  name: "Emperor's Dais",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "sfd-207-221; 'When you conquer here, you may pay [1] and return a unit you control " +
    "here to its owner's hand. If you do, play a 2 Might Sand Soldier unit token here.' — " +
    "473.2.a, 403.1.b.1/405.1, 355.10.a, 355.10.c, 056.2, 440.2, 187.3",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      cost: PAY_ONE,
      // 355.4.a: paying [1] is only worth it when a unit you control here exists at the moment of payment.
      costViable: (state, item) =>
        ownUnitsHereCandidates(state, item.controllerId, battlefieldIndexOfSource(item.instanceId)).length > 0,
      ruleBasis: "sfd-207-221 — pay [1], then return a unit you control here (chosen at resolution); if you do, Sand Soldier here (473.2.a, 355.10.a, 056.2, 440.2)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const index = battlefieldIndexOfSource(item.instanceId);
        if (item.sequentialChoiceAnswered === true) {
          // Resumed after the `returnOwnUnitHere` pause: apply exactly the recorded choice.
          const chosenId = item.sequentialChoiceInstanceId;
          const chosen = chosenId === undefined
            ? undefined
            : ownUnitsHereCandidates(state, item.controllerId, index).find((u) => u.instanceId === chosenId);
          if (chosen === undefined) {
            ctx.log("Emperor's Dais: chosen unit no longer valid — 'if you do' not met (359.3.e.5)");
            return;
          }
          returnAndPlaySandSoldier(ctx, chosen, index);
          return;
        }
        const candidates = ownUnitsHereCandidates(state, item.controllerId, index);
        if (candidates.length === 0) {
          // 359.3.e.5 / 355.10.a: no unit you control here — the "If you do" is not met.
          ctx.log("Emperor's Dais: no unit you control here — 'if you do' not met (359.3.e.5)");
          return;
        }
        if (candidates.length === 1) {
          // Exactly one candidate: the choice is forced, no decision exists.
          returnAndPlaySandSoldier(ctx, candidates[0]!, index);
          return;
        }
        // 355.10.a: the controller chooses at resolution (after the cost); the engine never picks.
        beginReturnOwnUnitHereChoice(state, item.chainItemId, item.controllerId, index);
        ctx.log("Emperor's Dais: the controller chooses a unit you control here to return");
        throw new DiscardPauseSignal();
      },
    },
  ],
};

/** 056.2 / 440.2: return the chosen unit to its OWNER's hand, then play a 2 Might Sand Soldier token here. */
function returnAndPlaySandSoldier(ctx: ResolveContext, unit: CardInstance, index: number): void {
  moveCardToZone(ctx.state, unit, "hand");
  const token = playCreatedUnitToken(ctx.state, {
    tokenEntityId: "Sand Soldier::Unit",
    controllerId: ctx.item.controllerId,
    location: index,
  });
  if (!token) return;
  ctx.log(`Emperor's Dais: returned ${unit.instanceId}; played ${token.instanceId} here (440.2)`);
}

export function registerR85ConquerChoices(): void {
  if (getCardDefinition(HALL_OF_LEGENDS_R85_ENTITY_ID) === undefined) registerBattlefieldCard(HallOfLegends);
  if (getCardDefinition(EMPERORS_DAIS_ENTITY_ID) === undefined) registerBattlefieldCard(EmperorsDais);
}
