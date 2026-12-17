/**
 *
 *  - Acceptable Losses (ogn-179-298)  — "[Action] Each player kills one of their
 *    gear." Serial killOwn choice (scope "gear"); see sequential-choice.ts.
 *  - Alpha Strike (unl-192-219)       — "[Action] Choose a friendly unit. It
 *    deals damage equal to its Might split among enemy units at battlefields.
 *    Then for each unit this kills, do this: Gain 1 XP." Split rules 355.14.
 *  - The Candlelit Sanctum (ogn-291-298) — conquer-here look/recycle/order
 *    window (look-recycle.ts). NOT a Predict.
 */
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerBattlefieldCard, registerCard } from "./carddefs.js";
import { splitTotalWithBonus } from "./bonus-damage.js";
import { DiscardPauseSignal } from "./discard.js";
import { addDeathWatch } from "./death-watch.js";
import { addXpEffect, captureMoveLocations, dealDamage, effectiveMight, findUnit, isLethal, moveParticipant } from "./effects.js";
import { beginLookRecycle } from "./look-recycle.js";
import { beginKillOwnChoice } from "./sequential-choice.js";
import { beginSplit, forcedSplitAllocation, isForcedSplit } from "./split-damage.js";
import type { GameState, PlayerId, TargetLocationSnapshot } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

export const ACCEPTABLE_LOSSES_ENTITY_ID = "Acceptable Losses::Spell";
export const ALPHA_STRIKE_ENTITY_ID = "Alpha Strike::Spell";
export const CANDLELIT_SANCTUM_ENTITY_ID = "The Candlelit Sanctum::Battlefield";

export const AcceptableLosses: CardDefinition = {
  entityId: ACCEPTABLE_LOSSES_ENTITY_ID,
  name: "Acceptable Losses",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 1, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["kill"],
  supportNotes: [],
  ruleBasis:
    "ogn-179-298; '[Action] Each player kills one of their gear.' — 148.1.a.4 (kill Gear), " +
    "Serial, Turn Player first, player-chosen (no gear => Negated).",
  resolve: (ctx: ResolveContext) => {
    if (ctx.item.sequentialChoiceAnswered === true) {
      ctx.log("Acceptable Losses: every player has killed one of their gear");
      return;
    }
    if (beginKillOwnChoice(ctx.state, ctx.item.chainItemId, "gear")) {
      ctx.log("Acceptable Losses: players choose one of their own gear in Turn Order (D4)");
      throw new DiscardPauseSignal();
    }
    ctx.log("Acceptable Losses: no player controls a Gear — Negated, no effect (D5)");
  },
};

// ─── Alpha Strike ────────────────────────────────────────────

function isBoardUnit(state: GameState, id: string, snapshot?: TargetLocationSnapshot) {
  const unit = moveParticipant(state, id, snapshot);
  return unit !== undefined && isUnitInstance(unit) && (unit.zone === "base" || unit.zone === "battlefield") ? unit : undefined;
}

/** D (355.14.c): the friendly unit's Might + Bonus Damage added once (715.3). */
function damageAvailable(state: GameState, sourceId: string, controllerId: PlayerId): number {
  const src = isBoardUnit(state, sourceId);
  if (src === undefined) return 0;
  return splitTotalWithBonus(
    state,
    {
      sourceObjectId: src.instanceId,
      sourceType: "unit",
      responsiblePlayerId: controllerId,
      targetUnitId: src.instanceId,
      baseAmount: 0,
      originatingEffectId: ALPHA_STRIKE_ENTITY_ID,
    },
    Math.max(0, effectiveMight(state, src)),
  );
}

const friendlyUnit: TargetSpec = {
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  // "Choose a friendly unit": the source may be at base or any battlefield.
  isValid: (state, id, _chosen, controllerId) => isBoardUnit(state, id)?.controllerId === controllerId,
};

const enemyUnitsAtBattlefields: TargetSpec = {
  description: "enemy units at battlefields (no more than the damage available — 355.14.c)",
  countMin: 1,
  countMax: 99,
  isValid: (state, id, _chosen, controllerId) => {
    const u = isBoardUnit(state, id);
    return u !== undefined && u.zone === "battlefield" && u.controllerId !== controllerId;
  },
  // 355.14.c: never more targets than the damage available when played.
  isValidInGroupContext: (state, _id, chosen, allChosen, controllerId) => {
    const source = allChosen[0];
    if (source === undefined) return false;
    return chosen.length < damageAvailable(state, source, controllerId);
  },
};

export const AlphaStrike: CardDefinition = {
  entityId: ALPHA_STRIKE_ENTITY_ID,
  name: "Alpha Strike",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 3, powerAmount: 1, powerDomain: "Calm", powerDomains: ["Calm", "Body"] },
  targets: [friendlyUnit, enemyUnitsAtBattlefields],
  // 359.3.e.8: the handler drops illegal enemies and splits over those remaining.
  resolvesIndependentInstructionsOnMistarget: true,
  requires: ["targeting", "damage", "xp"],
  supportNotes: [],
  ruleBasis:
    "unl-192-219; 355.14 (targets chosen on the chain; allocation at resolution by the controller; each >= 1; " +
    "n > D => controller drops n-D), 359.3.e.12 (source gone => ignored), 359.3.e.5 (illegal target dropped), " +
    "715.3 (Bonus Damage added once to the split total), 323.4 (lethal in Cleanup), 728 (XP).",
  onPlay: (state, _player, instanceId, targets) => {
    const item = state.chain.find(entry => entry.instanceId === instanceId)!;
    // 359.3.e.4: retain each elected Board object through moves, not bounce/replay.
    item.targetLocationSnapshots = captureMoveLocations(state, targets);
  },
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const [sourceId, ...chosenTargets] = item.targetInstanceIds;
    const source = sourceId === undefined ? undefined : isBoardUnit(state, sourceId, item.targetLocationSnapshots?.[0]);
    if (source === undefined || source.controllerId !== item.controllerId) {
      ctx.log("Alpha Strike: friendly source left the Board — whole instruction ignored (359.3.e.12)");
      return;
    }
    const legal = chosenTargets.filter((id, index) => {
      const u = isBoardUnit(state, id, item.targetLocationSnapshots?.[index + 1]);
      return u !== undefined && u.zone === "battlefield" && u.controllerId !== item.controllerId;
    });
    const total = damageAvailable(state, source.instanceId, item.controllerId);
    if (legal.length === 0 || total < 1) {
      ctx.log("Alpha Strike: no legal target or no damage — nothing dealt (359.3.e.5, 715.4)");
      return;
    }
    let allocation = item.splitAllocation;
    if (item.splitAnswered !== true) {
      if (isForcedSplit(total, legal.length)) {
        allocation = forcedSplitAllocation(total, legal);
      } else {
        beginSplit(state, item.chainItemId, item.controllerId, source.instanceId, total, legal);
        ctx.log(`Alpha Strike: controller allocates ${total} damage among ${legal.length} targets (355.14.e)`);
        throw new DiscardPauseSignal();
      }
    }
    for (const id of legal) {
      const share = allocation?.[id];
      if (share === undefined) continue; // ceased to be a target (355.14.h)
      const deal = dealDamage(state, {
        sourceObjectId: source.instanceId,
        sourceType: "unit",
        responsiblePlayerId: item.controllerId,
        targetUnitId: id,
        baseAmount: share,
        damageProperties: {},
        originatingEffectId: item.entityId,
      });
      const target = findUnit(state, id);
      ctx.log(`Alpha Strike: ${source.instanceId} deals ${share} to ${id} (final ${deal.finalAmount})`);
      // M3 audit P1-1: the engine's lethal condition (142.4.b / 323.4) is NON-ZERO damage
      // >= Might. Count only a target this Deal actually damaged (finalAmount > 0) that is
      // now lethal — a 0-Might unit whose damage was fully prevented stays at 0 damage.
      if (
        deal.finalAmount > 0 &&
        target !== undefined &&
        isLethal(state, target)
      ) {
        addDeathWatch(state, { targetInstanceId: id, targetBoardEntrySeq: target.boardEntrySeq,
          sourceEntityId: item.entityId, sourceInstanceId: item.instanceId, controller: item.controllerId, cleanupReflexiveIndex: 0 });
      }
    }
  },
  triggeredAbilities: [{ when: "reflexive", ruleBasis: "unl-192-219 / 389.1, 429.5.c, 728",
    resolve: ({ state, item }) => { addXpEffect(state, item.controllerId, 1); } }],
};

// ─── The Candlelit Sanctum ───────────────────────────────────

export const CandlelitSanctum: CardDefinition = {
  entityId: CANDLELIT_SANCTUM_ENTITY_ID,
  name: "The Candlelit Sanctum",
  cardType: "Battlefield",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Colorless" },
  targets: [],
  requires: ["triggered-ability", "look-deck"],
  supportNotes: [],
  ruleBasis:
    "ogn-291-298; 'When you conquer here, look at the top two cards of your Main Deck. You may recycle one or both. " +
    "Put those you don't back in any order.' — 473.2.a, 417.1 (recycle), 417.5 (random order for 2), 432.1.c " +
    "(short deck: no Burn Out). This effect is separate from Predict.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      ruleBasis: "ogn-291-298 — conquer here: look 2, recycle any, rest back in any order (D7)",
      targets: [],
      resolve: (ctx: ResolveContext) => {
        const item = ctx.item;
        if (item.lookRecycleAnswered === true) {
          ctx.log("The Candlelit Sanctum: look window answered");
          return;
        }
        if (beginLookRecycle(ctx.state, item.chainItemId, item.controllerId, 2)) {
          ctx.log("The Candlelit Sanctum: look at the top 2 — recycle any, order the rest (D7)");
          throw new DiscardPauseSignal();
        }
        ctx.log("The Candlelit Sanctum: Main Deck empty — nothing to look at (432.1.c)");
      },
    },
  ],
};

/**
 * Idempotent global registration. Spells go to the card registry; The Candlelit Sanctum is a
 * Battlefield (M3 audit P1-3) and goes ONLY to the separate `battlefieldRegistry`, so
 * `allCardDefinitions()` grows by the two Spells and never by a Battlefield.
 */
export function registerR85M3SelectionCards(): void {
  for (const def of [AcceptableLosses, AlphaStrike]) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
  if (!hasCardDefinition(CandlelitSanctum.entityId)) registerBattlefieldCard(CandlelitSanctum);
}
