/**
 * PROD X1 — first production batch (50-card brief, partial: 2 REGISTERED, the rest BLOCKED).
 *
 * REGISTERED (2), each built only from existing seams:
 *   - Arcane Shift::Spell (SFD) — "[Action] Banish a friendly unit, then its owner plays it, ignoring
 *       its cost. Deal 3 to an enemy unit at a battlefield. Banish this."
 *       Seams: playFromZone banish-then-play (cards-prod-nh.ts pattern, play-from-zone.ts),
 *       effects.ts::dealDamageEach, timing.ts resolveDestination "banishment" (cards-time-warp.ts).
 *       Power: 1 of either printed Domain (135.2.e.6.c, `powerDomains`).
 *   - Spectral Matron::Unit (OGN) — "When you play me, you may play a unit costing no more than
 *       3 Energy and no more than [A] from your trash, ignoring its cost."
 *       Seams: optional `played` trigger (Soulgorger pattern), play-from-zone with ignore "all".
 *       The printed-cost cap is read from the candidate's CardDefinition.cost.
 * BLOCKED (not registered here):
 *   - Graves (RAD, rad-only printing) — BLOCKED_POLICY. The RAD printing is opt-in only
 *       (carddefs.ts `allRadCardDefinitions` / cards-rad.ts `registerRadCardDefinitions`); a global
 *       registration would break the RAD opt-in policy (cards-prod-p5.ts header). Its mechanics are
 *       otherwise in place: attacked/defend triggers, effects.ts::dealDamageEach, and the 467.2 "I don't deal
 *       combat damage" clause, which today exists only as an entity-id check (primitives-g1-b.ts:89, Galio).
 *
 */
import type { CardDefinition, ResolveContext, TargetSpec, TriggeredAbilityDefinition, TriggerTargetSpec } from "./carddefs.js";
import { getCardDefinition, hasCardDefinition, registerCard } from "./carddefs.js";
import { banishThenPlay, electGrantedPlay, offerZonePlay } from "./reveal-play.js";
import { hasInstructedPlay } from "./play-instruction.js";
import { dealDamageEach, findUnit } from "./effects.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import {
  playFromZoneSupport,
  playUnitFromZone,
} from "./play-from-zone.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared target vocabulary ────────────────────────────────

/** A Unit on the Board (base or battlefield), any controller. */
function isBoardUnit(unit: CardInstance | undefined): unit is CardInstance {
  return unit !== undefined && isUnitInstance(unit) && (unit.zone === "base" || unit.zone === "battlefield");
}

/** "a friendly unit" — a Unit on the Board controlled by the spell's controller (355.9.a.1). */
const friendlyBoardUnit: TargetSpec = {
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    return isBoardUnit(unit) && unit.controllerId === controllerId;
  },
};

/** "an enemy unit at a battlefield" — another player's Unit on a Battlefield (not a Base); 355.9 distinct groups. */
const enemyUnitAtBattlefield: TargetSpec = {
  description: "an enemy unit at a battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    return isBoardUnit(unit) && unit.zone === "battlefield" && unit.controllerId !== controllerId;
  },
  isValidInGroupContext: (_state, instanceId, _chosen, allChosen) => !allChosen.includes(instanceId),
};

/** A Unit in the spell controller's own trash (355.9.a.1 / 355.10.a). */
function unitInControllerTrash(state: GameState, instanceId: string, controllerId: PlayerId): CardInstance | undefined {
  return state.players[controllerId]?.trash.find((c) => c.instanceId === instanceId && c.cardType === "Unit" && c.zone === "trash");
}

/**
 * Printed-cost cap for Spectral Matron: "a unit costing no more than 3 Energy and no more than [A]".
 * Reads the candidate's printed CardDefinition.cost (the cost Matron's text names), never the cost-modified
 * value. A candidate with no registered definition is not offered (fail closed, 355.9).
 */
function withinMatronCostCap(state: GameState, unit: CardInstance, player: PlayerId): boolean {
  const cost = getCardDefinition(unit.entityId)?.cost;
  if (cost === undefined) return false;
  return cost.energy <= 3 && cost.powerAmount <= 1 && (!cost.additionalCost || hasInstructedPlay(state, player, unit, { from: "trash", destination: "base", ignore: "all" }));
}

const unitFromYourTrashCostCapped: TriggerTargetSpec = {
  description: "a unit costing no more than 3 Energy and no more than one Power from your trash",
  countMin: 1,
  countMax: 1,
  sourceZones: ["trash"],
  cardTypes: ["Unit"],
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = unitInControllerTrash(state, instanceId, controllerId);
    return unit !== undefined && withinMatronCostCap(state, unit, controllerId);
  },
};

// ─── 1. Arcane Shift (SFD) ───────────────────────────────────

export const ARCANE_SHIFT_ENTITY_ID = "Arcane Shift::Spell";

/** Printed "3 Energy + 1 Power" — Power of either domain (135.2.e.6.c). */
export const ARCANE_SHIFT_DAMAGE = 3;

export const ArcaneShift: CardDefinition = {
  entityId: ARCANE_SHIFT_ENTITY_ID,
  name: "Arcane Shift",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 3, powerAmount: 1, powerDomain: "Chaos", powerDomains: ["Chaos", "Mind"] },
  targets: [friendlyBoardUnit, enemyUnitAtBattlefield],
  requires: ["targeting", "multi-target", "banish", "play-from-zone", "damage", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Arcane Shift (SFD); '[Action] Banish a friendly unit, then its owner plays it, ignoring its cost. " +
    "Deal 3 to an enemy unit at a battlefield. Banish this.' — 159.2.a (Action), 135.2.e.6.c (Power of either Domain), " +
    "355.9 (two distinct target groups), 428.1 (banish to owner's Banishment), 356.1 (cost ignored for the play), " +
    "148.1.a (no location named: base), 359.3.e.5 (each instruction re-checks its target), 359.3.d (Banish this).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const [friendlyId, enemyId] = item.targetInstanceIds;

    // Instruction 1: banish the friendly unit, then its owner plays it (atomic, see banishThenPlay).
    const unit = friendlyId === undefined ? undefined : findUnit(state, friendlyId);
    if (friendlyId !== undefined && isBoardUnit(unit) && unit.controllerId === item.controllerId) {
      banishThenPlay(ctx, unit, unit.ownerId, { kind: "base" }, "Arcane Shift", true);
    } else {
      ctx.log("Arcane Shift: friendly target mistargeted — banish-and-play ignored (359.3.e.5)");
    }

    // Instruction 2: deal 3 to the enemy unit at a battlefield (re-checked at resolution).
    const enemy = enemyId === undefined ? undefined : findUnit(state, enemyId);
    if (enemyId !== undefined && isBoardUnit(enemy) && enemy.zone === "battlefield" && enemy.controllerId !== item.controllerId) {
      dealDamageEach(state, [enemyId], {
        sourceObjectId: ARCANE_SHIFT_ENTITY_ID,
        sourceType: "spell",
        responsiblePlayerId: item.controllerId,
        baseAmount: ARCANE_SHIFT_DAMAGE,
        damageProperties: {},
        originatingEffectId: ARCANE_SHIFT_ENTITY_ID,
      });
      ctx.log(`Arcane Shift: dealt ${ARCANE_SHIFT_DAMAGE} to ${enemyId} (715.1)`);
    } else {
      ctx.log("Arcane Shift: enemy target mistargeted — 3 damage ignored (359.3.e.5)");
    }

    // Instruction 3: Banish this (359.3.d — resolved Spell goes to Banishment, not Trash).
    item.resolveDestination = "banishment";
    ctx.log("Arcane Shift: banish this (428.1)");
  },
};

// ─── 2. Spectral Matron (OGN) ────────────────────────────────

export const SPECTRAL_MATRON_ENTITY_ID = "Spectral Matron::Unit";

export const SpectralMatron: CardDefinition = {
  entityId: SPECTRAL_MATRON_ENTITY_ID,
  name: "Spectral Matron",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 2, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "targeting", "play-from-zone", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Spectral Matron (OGN); 'When you play me, you may play a unit costing no more than [3] and no more " +
    "than [A] from your trash, ignoring its cost.' — 383.4.a.2 (played), 383.3.a / 403.1 (optional), 355.9.a.1 (Unit in " +
    "your trash), 135.2.e.5 ([A] = Power of any Domain, so the cap is one Power), 356.1 (cost ignored), 148.1.a (base).",
  resolve: () => {},
  triggeredAbilities: [cappedTrashPlay("played", "core-20261009: Spectral Matron / 383.4.a.2, 403.1, 355.9.a.1, 356.1")],
};

export function cappedTrashPlay(when: "played" | "empowered", ruleBasis: string, destination: "ordinary" | "base" = "ordinary"): TriggeredAbilityDefinition {
  return {
    when, ruleBasis, optional: true, targets: [unitFromYourTrashCostCapped],
    onFinalize: (state, item) => {
      const unit = unitInControllerTrash(state, item.targetInstanceIds[0]!, item.controllerId);
      if (!unit) throw new Error("The chosen unit has left your trash");
      // 124.1 / 359.3.e.4: capture this trash visit, not just the physical card ID.
      if (unit.trashEntrySeq === undefined) {
        state.trashEntryCounter = (state.trashEntryCounter ?? 0) + 1;
        unit.trashEntrySeq = state.trashEntryCounter;
      }
      item.targetTrashEntrySeq = unit.trashEntrySeq;
    },
    resolve: ({ state, item, log }) => {
      const name = getCardDefinition(item.entityId)!.name;
      const targetId = item.targetInstanceIds[0];
      const unit = targetId === undefined ? undefined : unitInControllerTrash(state, targetId, item.controllerId);
      if (targetId === undefined || unit === undefined || item.targetTrashEntrySeq === undefined ||
          unit.trashEntrySeq !== item.targetTrashEntrySeq || !withinMatronCostCap(state, unit, item.controllerId)) {
        log(`${name}: target mistargeted — instruction ignored (359.3.e.5)`);
        return;
      }
      const options = {
        playerId: item.controllerId, instanceId: targetId, from: "trash" as const,
        destination: { kind: "base" as const }, ignore: "all" as const,
      };
      if (electGrantedPlay(state, item, unit, { from: "trash", destination, ignore: "all" })) return;
      if (!playFromZoneSupport(state, options).supported) {
        log(`${name}: ${targetId} cannot be played from trash — instruction ignored`);
        return;
      }
      playUnitFromZone(state, options);
      log(`${name}: played ${targetId} from trash to base, cost ignored (356.1)`);
    },
  };
}

// ─── Registration ───────────────────────────────────────────

const PROD_X1_DEFINITIONS: readonly CardDefinition[] = [ArcaneShift, SpectralMatron];

const mixologistRule = "core-20261009: sfd-165-221 / 808.1, 383.3.a, 403.1, 355.9.a.1, 356.1";
const glascMixologist: CardDefinition = {
  entityId: "Glasc Mixologist::Unit", name: "Glasc Mixologist", cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Order" },
  targets: [], requires: ["deathknell", "targeting", "play-from-zone"],
  // The <=3E/<=1P Unit pool uses the shared Show Off / additional-cost elections.
  supportNotes: [],
  triggeredAbilities: [{
    when: "died", keyword: "deathknell", ruleBasis: mixologistRule,
    resolve: ({ state, item }) => {
      if (item.revealPlayAnswer) return;
      const candidates = state.players[item.controllerId].trash.filter(card => {
        const cost = getCardDefinition(card.entityId)?.cost;
        return card.cardType === "Unit" && cost !== undefined && cost.energy <= 3 && cost.powerAmount <= 1;
      });
      offerZonePlay(state, item, { from: "trash", destination: "ordinary", ignore: "all" }, candidates, { optional: true });
    },
  }],
  ruleBasis: mixologistRule, resolve: () => {},
};

/** Idempotent global registration for the PROD X1 batch. */
export function registerProdX1All(): void {
  for (const def of [...PROD_X1_DEFINITIONS, glascMixologist]) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
}

/** Entity ids this batch registers (used by tests and the BLOCKED census). */
export const PROD_X1_ENTITY_IDS: readonly string[] = PROD_X1_DEFINITIONS.map((d) => d.entityId);
