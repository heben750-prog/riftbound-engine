/**
 * Prod-mt batch — multi-target / split-damage family (11-card brief, P1).
 *
 * REGISTERED (2 new):
 *   - Scorched Earth::Spell (rad-006-167, RAD)  — "[Action] Deal 5 damage split among units at a
 *       single battlefield." Targets: 1..5 Units at one battlefield (primitives-prod-mt.ts). The
 *       split is the existing 355.14 pause (split-damage.ts); forced when it has one allocation.
 *       RAD printing: enters ONLY through `registerRadCardDefinitions()` (cards-rad.ts).
 *   - Switcheroo::Spell (sfd-145-221, global) — "[Hidden] [Action] Swap the Might of two units at the
 *       same battlefield this turn." Targets: exactly two Units at one battlefield. The Might swap is
 *       two this-turn Might modifiers, so later Might changes still add on top of the swapped value.
 *
 * BLOCKED — see `PROD_MT_BLOCKED` below for the file:line evidence of each missing seam.
 *
 * ALREADY REGISTERED before this batch (not re-registered, existing tests cited in the report):
 *   Alpha Strike, Singularity, Kinkou Monk, Keeper of Law, Guerilla Warfare (global) and
 *   Bilgewater Tracker (RAD opt-in).
 *
 */
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { dealDamage, effectiveMight, modifyMight } from "./effects.js";
import { findBoardCard } from "./gear.js";
import { isFaceUpUnit } from "./unit-type.js";
import { declarativeModalCard } from "./card-effects-spec.js";
import { resolveLookDeckFor } from "./cards-look-deck.js";
import { spellInstructions } from "./spell-instructions.js";
import { playUnitTokenBatch } from "./token-placement.js";
import { DiscardPauseSignal } from "./discard.js";
import { beginSplit, forcedSplitAllocation, isForcedSplit } from "./split-damage.js";
import { spellSplitLimitAtPlay, splitTotalWithBonus } from "./bonus-damage.js";
import { battlefieldUnitOf, sameBattlefieldUnits } from "./primitives-prod-mt.js";
import { captureSpellBoardTargets } from "./board-target.js";
import { withResolutionOption } from "./sequential-choice.js";

// ─── Scorched Earth (rad-006-167) ─────────────────────────────

export const SCORCHED_EARTH_ENTITY_ID = "Scorched Earth::Spell";

/** Printed total: "Deal 5 damage split among units at a single battlefield." */
export const SCORCHED_EARTH_DAMAGE = 5;

/**
 * Scorched Earth — rad-006-167 (Radiance, Common). Spell, 4 Energy + 1 Fury Power.
 *   "[Action] (Play on your turn or in showdowns.) Deal 5 damage split among units at a single battlefield."
 *
 * Rule basis:
 *  - 355.9 / 355.14.a–c: the Units are targets chosen on the Chain; at most D = 5 of them, all at the
 *    single battlefield (sameBattlefieldUnits).
 *  - 355.14.e: the controller divides the 5 damage at resolution; each target gets >= 1 (355.14.f/g),
 *    and the shares sum to 5 — the existing split pause (split-damage.ts), never a repaired allocation.
 *  - 359.3.e.5: a target no longer on the Board is not a target any more; the damage is split among the
 *    rest. A spell whose targets all left is a no-op (logged).
 *  - 323.4: lethal damage is removed in the trailing Cleanup, not here.
 */
export const ScorchedEarth: CardDefinition = {
  entityId: SCORCHED_EARTH_ENTITY_ID,
  name: "Scorched Earth",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 4, powerAmount: 1, powerDomain: "Fury" },
  targets: [{ ...sameBattlefieldUnits({ description: "units at a single battlefield", countMin: 1, countMax: SCORCHED_EARTH_DAMAGE }),
    countMaxAtPlay: (state, controller, chosen) => spellSplitLimitAtPlay(state, { sourceType: "spell", responsiblePlayerId: controller,
      sourceObjectId: SCORCHED_EARTH_ENTITY_ID, originatingEffectId: SCORCHED_EARTH_ENTITY_ID, targetUnitId: chosen[0] ?? "", baseAmount: SCORCHED_EARTH_DAMAGE }),
  }],
  requires: ["targeting", "damage"],
  onPlay: captureSpellBoardTargets,
  resolvesIndependentInstructionsOnMistarget: true,
  ruleBasis:
    "core-20261009: Scorched Earth (rad-006-167); '[Action] Deal 5 damage split among units at a single battlefield.' — " +
    "355.11.b.1 (elect a complete same-field group), 355.14.a–c (at most D targets), 355.14.e–h (controller allocates at resolution, " +
    "each >= 1, exactly min(n, D) kept), 359.3.e.5 (illegal target dropped, never substituted), 323.4 (lethal in Cleanup).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const groups = new Map<string, string[]>();
    for (const id of item.targetInstanceIds) {
      const unit = battlefieldUnitOf(state, id);
      if (!unit || !unit.boardObjectKey || unit.boardObjectKey !== item.targetBoardObjectKeys?.[id]) continue;
      const field = `battlefield:${unit.battlefieldIndex}`;
      const group = groups.get(field);
      if (group) group.push(id);
      else groups.set(field, [id]);
    }
    const fields = [...groups.keys()];
    if (!fields.length) return;
    if (fields.length === 1) splitScorchedDamage(ctx, groups.get(fields[0]!)!);
    else withResolutionOption(state, item, item.controllerId, fields, field => splitScorchedDamage(ctx, groups.get(field)!));
  },
};

function splitScorchedDamage(ctx: ResolveContext, legal: string[]): void {
  const { state, item } = ctx;
  const total = splitTotalWithBonus(state, { sourceObjectId: item.instanceId, sourceType: "spell", responsiblePlayerId: item.controllerId,
    originatingEffectId: item.entityId, targetUnitId: legal[0]!, baseAmount: SCORCHED_EARTH_DAMAGE }, SCORCHED_EARTH_DAMAGE);
  let allocation = item.splitAllocation;
  if (item.splitAnswered !== true) {
    if (isForcedSplit(total, legal.length)) {
      allocation = forcedSplitAllocation(total, legal);
    } else {
      beginSplit(state, item.chainItemId, item.controllerId, item.instanceId, total, legal);
      ctx.log(`Scorched Earth: controller allocates ${total} damage among ${legal.length} targets (355.14.e)`);
      throw new DiscardPauseSignal();
    }
  }
  for (const id of legal) {
    const share = allocation?.[id];
    if (share === undefined) continue; // dropped from the split (355.14.h) — never substituted
    dealDamage(state, {
      sourceObjectId: item.instanceId,
      sourceType: "spell",
      responsiblePlayerId: item.controllerId,
      targetUnitId: id,
      baseAmount: share,
      splitShare: true,
      damageProperties: {},
      originatingEffectId: item.entityId,
    });
    ctx.log(`Scorched Earth: deals ${share} to ${id}`);
  }
}

// ─── Switcheroo (sfd-145-221) ─────────────────────────────────

export const SWITCHEROO_ENTITY_ID = "Switcheroo::Spell";

/**
 * Switcheroo — sfd-145-221 (Spiritforged, Rare). Spell, 2 Energy + 2 Power (Chaos).
 *   "[Hidden] (Hide now for :rb_rune_rainbow: to react with later for :rb_energy_0:.)
 *    [Action] (Play on your turn or in showdowns.) Swap the Might of two units at the same battlefield this turn."
 *
 * Rule basis:
 *  - 355.9: two Units chosen on the Chain, both on the same battlefield (sameBattlefieldUnits). A Unit at a
 *    Base is not at a battlefield; either player's Units qualify.
 *  - 811.1.a: Hidden; the facedown path is the allow-listed Spell path (hidden.ts).
 *  - 317.2.c: the swap is a this-turn effect, so each Unit gets an untilEndOfTurn Might modifier.
 *  - 359.3.e.5: fewer than two legal Units at one battlefield => nothing is swapped.
 *
 * The swap is written as two deltas taken from the effective Might at resolution (b − a to A, a − b to B).
 * Each Unit ends at the other's old Might, and a later +/− on either Unit still applies on top of it.
 */
export const Switcheroo: CardDefinition = {
  entityId: SWITCHEROO_ENTITY_ID,
  name: "Switcheroo",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 2, powerAmount: 2, powerDomain: "Chaos" },
  targets: [sameBattlefieldUnits({ description: "two units at the same battlefield", countMin: 2, countMax: 2 })],
  requires: ["hidden", "targeting"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Switcheroo (sfd-145-221); '[Hidden] … [Action] Swap the Might of two units at the same battlefield " +
    "this turn.' — 811.1.a (Hidden), 355.9 (two targets, one battlefield), 317.2.c (this-turn expiry), " +
    "359.3.e.5 (illegal target: nothing swapped).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const [firstId, secondId] = item.targetInstanceIds;
    const a = firstId === undefined ? undefined : battlefieldUnitOf(state, firstId);
    const b = secondId === undefined ? undefined : battlefieldUnitOf(state, secondId);
    if (a === undefined || b === undefined || a.battlefieldIndex !== b.battlefieldIndex) {
      ctx.log("Switcheroo: fewer than two legal units at one battlefield — nothing swapped (359.3.e.5)");
      return;
    }
    const mightA = effectiveMight(state, a);
    const mightB = effectiveMight(state, b);
    if (mightA === mightB) {
      ctx.log(`Switcheroo: both units have Might ${mightA} — swap changes nothing`);
      return;
    }
    modifyMight(state, a.instanceId, mightB - mightA, "untilEndOfTurn", SWITCHEROO_ENTITY_ID, item.instanceId);
    modifyMight(state, b.instanceId, mightA - mightB, "untilEndOfTurn", SWITCHEROO_ENTITY_ID, item.instanceId);
    ctx.log(`Switcheroo: ${a.instanceId} (${mightA}) and ${b.instanceId} (${mightB}) swap Might this turn`);
  },
};

// ─── Registration ─────────────────────────────────────────────

/** Global (non-RAD) definitions of this batch. */
export const PROD_MT_GLOBAL_DEFINITIONS: readonly CardDefinition[] = [Switcheroo];

const anyUnit: TargetSpec = {
  description: "a unit", countMin: 1, countMax: 1, isValid: (state, id) => {
    const card = findBoardCard(state, id);
    return card !== undefined && isFaceUpUnit(card);
  },
};
const encoreLook = { count: 2, takeMin: 1, takeMax: 1, restTo: "recycle", ruleBasis: "core-20261009: rad-152-167" } as const;
const Encore = declarativeModalCard({
  entityId: "Encore::Spell", name: "Encore", cardType: "Spell", chooseModes: 2, modeResolutionOrder: "printed",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Mind", powerDomains: ["Mind", "Order"] },
  requires: ["targeting", "damage", "token-create", "look-deck", "recycle"],
  ruleBasis: "core-20261009: rad-152-167, 355.3, 359.3.d, 359.3.e.5",
}, [
  { id: "damage", effects: [{ op: "dealDamage", amount: 2, target: anyUnit }] },
  { id: "recruits", targets: [], resolve: ctx => playUnitTokenBatch(ctx, "Recruit::base", 2) },
  { id: "might", effects: [{ op: "modifyMight", amount: 1, duration: "untilEndOfTurn",
    target: { ...anyUnit, description: "up to two units", countMin: 0, countMax: 2 } }] },
  { id: "look", targets: [], resolve: spellInstructions({ look: encoreLook.count, takeMin: encoreLook.takeMin,
    resolve: ctx => resolveLookDeckFor(ctx, encoreLook, ctx.item.entityId, "draw") }).resolve },
]);

/** RAD-printed definitions of this batch; spliced into the RAD opt-in list in cards-rad.ts. */
export const PROD_MT_RAD_DEFINITIONS: readonly CardDefinition[] = [ScorchedEarth, Encore];

/** Idempotent global registration (called from cards-real.ts). */
export function registerProdMtAll(): void {
  for (const def of PROD_MT_GLOBAL_DEFINITIONS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
}

// ─── BLOCKED records ──────────────────────────────────────────

export interface ProdMtBlocked {
  readonly name: string;
  readonly printing: string;
  readonly missing: string;
  readonly evidence: readonly string[];
}

// P2-1: Volibear now composes variable-count trigger targets and the existing split pause.
export const PROD_MT_BLOCKED: readonly ProdMtBlocked[] = [];
