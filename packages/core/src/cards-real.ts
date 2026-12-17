/**
 * Real card definitions — Phase 2 vertical slice.
 *
 * Both cards are REAL tournament cards from the locked deck lists:
 *  - Bellows Breath  — Ornn, Fire Below the Mountain (Lille RQ 2026-04-23), 2 copies
 *  - Discipline      — Ornn deck (2 copies) AND Master Yi, Wuju Bladesman
 *                      (Hartford RQ 2026-06-21, 3 copies)
 *
 * entityIds match the card-data package: `${clean_name}::${type}`.
 *
 * Cost verification (printed play cost, rules 131/135.2.e.6):
 *  - Bellows Breath (sfd-080-221): Energy 1, Power 1 (Mind — own domain [C]);
 *    [Repeat] [1][Mind]. Verified against the printed card data
 *    (attributes.energy=1, attributes.power=1) and official retail listings —
 *    never parsed from console-garbled symbols.
 *  - Discipline (ogn-058-298 / opp-058-298): Energy 2, no Power component.
 */

import type { GameState, PlayerId, CardInstance } from "./types.js";
import { withDeathBatch } from "./death-batch.js";
import {
  registerCard,
  printedOrCopiedCostOf,
  excessDamageAssignedAtLeast,
  type CardDefinition,
  type TargetSpec,
  type TriggerTargetSpec,
} from "./carddefs.js";
import {
  dealDamage,
  dealDamageEach,
  dealDamageEffect,
  destroyUnitEffect,
  killSimultaneousUnits,
  findUnit as findUnitAnyZone,
  findBoardGear,
  modifyMight,
  drawCards,
  resolveInstructions,
  ignored,
  effectiveMight,
  moveUnitByEffect,
  moveCardToZone,
  fight,
  counterChainItem,
  readyUnit,
  grantAssault,
  assaultValue,
  payInstructionCost,
  type Instruction,
} from "./effects.js";
import {
  countBattlefieldsControlledBy,
  countUnitsAtBattlefield,
} from "./counts.js";
import { drawWithBurnOut } from "./burnout.js";
import { gainPoints } from "./scoring.js";
import { channelRunes } from "./resources.js";
import { playToken } from "./actions.js";
import { boardGears, findBoardCard, friendlyGearCount, killGear } from "./gear.js";
import { registerDeflectIgnoringCard } from "./deflect.js";
import { registerR85Batch17GlobalDefinitions } from "./cards-r85-batch17.js";
import { registerR85Batch18GlobalDefinitions } from "./cards-r85-batch18.js";
import { LUCIAN_GUNSLINGER_ATTACK_ABILITY } from "./cards-r85-batch-j.js";
import { registerR85Batch19GlobalDefinitions } from "./cards-r85-batch19.js";
import { registerR85Batch20GlobalDefinitions } from "./cards-r85-batch20.js";
import { registerPlayedFromZoneGrantCards } from "./cards-played-from-zone-grant.js";
import { registerR85Batch21GlobalDefinitions } from "./cards-r85-batch21.js";
import { registerR85Batch22GlobalDefinitions } from "./cards-r85-batch22.js";
import { registerR85Batch23GlobalDefinitions } from "./cards-r85-batch23.js";
import { registerP1aEntryReadyDefinitions } from "./cards-p1a-entry-ready.js";
import { registerP1bBatch1Definitions } from "./cards-p1b-batch1.js";
import { registerP1b2aDefinitions } from "./cards-p1b-2a.js";
import { registerR85Batch24GlobalDefinitions } from "./cards-r85-batch24.js";
import { registerFBLedgerCards } from "./cards-f-b-ledger.js";
import { registerTurnLedgerCards } from "./cards-turn-ledger.js";
import { registerR86ShadowWatcherGlobalDefinitions } from "./cards-r86-shadow-watcher.js";
import { registerR85Batch25GlobalDefinitions } from "./cards-r85-batch25.js";
import { registerR85Batch26GlobalDefinitions } from "./cards-r85-batch26.js";
import { registerAstralHeronDefinitions } from "./cards-astral-heron.js";
import { registerR85Batch27All } from "./cards-r85-batch27.js";
import { registerR85ScoreConditionCards } from "./cards-r85-score-conditions.js";
import { registerR85Batch28All } from "./cards-r85-batch28.js";
import { registerR85Batch29All } from "./cards-r85-batch29.js";
import { registerR85Batch30All } from "./cards-r85-batch30.js";
import { registerTimeWarpAll } from "./cards-time-warp.js";
import { registerTheListAll } from "./cards-the-list.js";
import { registerR85Batch31All } from "./cards-r85-batch31.js";
import { registerR85Batch32All } from "./cards-r85-batch32.js";
import { registerAkaliDeadlyWeaponAll } from "./cards-akali-deadly-weapon.js";
import { registerProdP3All } from "./cards-prod-p3.js";
import { registerCompletionR1All } from "./cards-completion-r1.js";
import { registerCompletionR2All } from "./cards-completion-r2.js";
import { registerCompletionR3All } from "./cards-completion-r3.js";
import { registerCompletionR4All } from "./cards-completion-r4.js";
import { registerCompletionR5All } from "./cards-completion-r5.js";
import { registerCompletionR6All } from "./cards-completion-r6.js";
import { registerProdP5All } from "./cards-prod-p5.js";
import { registerProdX1All } from "./cards-prod-x1.js";
import { registerFizzTricksterAll } from "./cards-fizz-trickster.js";
import { registerHardBargain } from "./cards-hard-bargain.js";
import { registerDianaR3Cards } from "./cards-diana-r3.js";
import { registerProdCmAll } from "./cards-prod-cm.js";
import { registerProdW1All } from "./cards-prod-w1.js";
import { registerRuinRunner } from "./cards-r85-targeting-immunity.js";
import { registerSettBrawler } from "./cards-r85-spend-buff.js";
import { registerTryndamereBarbarian } from "./cards-r85-tryndamere.js";
import { registerWhirlwind } from "./cards-r85-whirlwind.js";
import { registerR85M3SelectionCards } from "./cards-r85-m3-selection.js";
import { registerM4DelayedControlCards } from "./cards-m4-delayed-control.js";
import { registerSanctionCard } from "./cards-sanction.js";
import { registerImperialDecreeCard } from "./cards-imperial-decree.js";
import { registerLotusTrapCard } from "./cards-lotus-trap.js";
import { registerGlowstoneCard } from "./cards-glowstone.js";
import { registerR85BatchA } from "./cards-r85-batch-a.js";
import { registerR85BatchB1 } from "./cards-r85-batch-b1.js";
import { registerPackOfWonders } from "./cards-b1-pack-of-wonders.js";
import { registerVexFacedownCards } from "./cards-vex-facedown.js";
import { registerR85BatchB2 } from "./cards-r85-batch-b2.js";
import { AsheFocused, registerBoneSkewer } from "./cards-look-hand.js";
import { registerDeckBlockersB1 } from "./cards-deck-blockers-b1.js";
import { registerCardsAutoB3 } from "./cards-auto-b3.js";
import { registerYasuoWindrider } from "./cards-nth-time.js";
import { registerTemporalPortal } from "./cards-temporal-portal.js";
import { CrescentGuardian, CrumblingSands } from "./cards-turn-history.js";
import { registerBlindFury } from "./cards-blind-fury.js";
import { registerVoidRush } from "./cards-void-rush.js";
import { registerProdP2All } from "./cards-prod-p2.js";
import { registerProdP4All } from "./cards-prod-p4.js";
import { registerTideturner } from "./cards-swap-locations.js";
import { declarativeCard } from "./card-effects-spec.js";
import { registerProdP1Definitions } from "./cards-prod-p1.js";
import { registerBattlefieldFamily1Definitions } from "./cards-battlefield-family1.js";
// Register this real Gear alongside the existing real-card definitions. Its
// printed activation remains explicitly PARTIAL in cards-recycle.ts because
// actions.ts cannot currently pay its costs at activation.
export { GarbageGrabber, registerRecycleCards } from "./cards-recycle.js";

// ─── Shared target helpers ───────────────────────────────────

/** A unit on the Board (rule 355.9.a.1: "unit" refers to board objects). */
export function isBoardUnit(state: GameState, instanceId: string): boolean {
  const card = findBoardCard(state, instanceId);
  return card !== undefined && isFaceUpUnit(card);
}

/**
 * Board-only unit lookup shared by every target spec / resolver in this file.
 * effects.findUnit also returns a Chosen Champion still in the Champion Zone;
 * 108.3 / 108.3.b: that zone is Non-Board and 355.9.a.1: "unit" means a Board
 * object, so only `zone === "base" | "battlefield"` counts here.
 */
function findUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnitAnyZone(state, instanceId);
  return unit !== undefined && (unit.zone === "base" || unit.zone === "battlefield")
    ? unit
    : undefined;
}

/**
 * All units currently on the board (both players' bases + all battlefields).
 * Gear are excluded (rule 148.2: Gear are not Units) — the base array holds
 * units AND gear (gear.ts location model), so the units view filters by type.
 */
function allBoardUnits(state: GameState): CardInstance[] {
  const out: CardInstance[] = [];
  for (const p of state.players) {
    out.push(...p.base.filter((c) => isUnitInstance(c)));
    // 108.3 / 355.9.a.1: the Champion Zone is Non-Board — never included.
  }
  for (const bf of state.battlefields) out.push(...bf.units);
  return out;
}

/** The location of a board unit: base (per player) or battlefield index. */
function unitLocationKey(state: GameState, instanceId: string): string | null {
  const unit = findUnit(state, instanceId);
  if (!unit) return null;
  if (unit.zone === "base") return `base:${unit.controllerId}`;
  if (unit.zone === "battlefield" && unit.battlefieldIndex !== undefined) {
    return `bf:${unit.battlefieldIndex}`;
  }
  return null;
}

// ─── Target specs ────────────────────────────────────────────

/**
 * Bellows Breath: "Deal 1 to up to three units at the same location."
 * Rule 355.13: "up to" — zero targets allowed.
 * Rule 355.9.b: all targets must be units at ONE common location.
 */
const sameLocationUpToThreeUnits: TargetSpec = {
  description: "up to three units at the same location",
  countMin: 0,
  countMax: 3,
  isValid: (state, instanceId, chosen, _controllerId) => {
    if (!isBoardUnit(state, instanceId)) return false;
    const loc = unitLocationKey(state, instanceId);
    if (!loc) return false;
    // All previously chosen targets must share this location (355.9.b).
    for (const other of chosen) {
      if (unitLocationKey(state, other) !== loc) return false;
    }
    return true;
  },
};

/** Discipline: "Give a unit +2 [M] this turn." — any unit on the Board. */
const anyUnit: TargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => isBoardUnit(state, instanceId),
};

/**
 * "a friendly unit" — a unit the spell's controller controls (rule 355.9.a.1,
 * restricted by the card text to "friendly"). Used by En Garde.
 */
const friendlyUnit: TargetSpec = {
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    if (!unit || unit.controllerId !== controllerId) return false;
    // 108.3 / 355.9.a.1: only Base / Battlefield objects are Board Units.
    return unit.zone === "base" || unit.zone === "battlefield";
  },
};

// ─── Definitions ─────────────────────────────────────────────

/**
 * Bellows Breath — sfd-080-221 (Spiritforged #080).
 * Printed text: "[Action] (Play on your turn or in showdowns.) [Repeat] [1][Mind]
 * (You may pay the additional cost to repeat this spell's effect.)
 * Deal 1 to up to three units at the same location."
 *
 * Rule basis: 159.2.a (Action), 820 (Repeat — optional additional cost, the
 * instructions execute one additional time), 355.9.b/355.13 (targeting),
 * 357.1/163 (energy+power payment), 359.3.e (mistargeting at resolution),
 * 323.4 (lethal damage kills in Cleanup).
 */
export const BellowsBreath: CardDefinition = {
  entityId: "Bellows Breath::Spell",
  name: "Bellows Breath",
  cardType: "Spell",
  // Printed keyword is [Action] only (159.2.a.1: Open States + Showdown
  // Open States). It does NOT grant Closed State play — that requires
  // [Reaction] (159.2.b.2, 338.1.a.2), which this card does not have.
  timing: ["action"],
  cost: { energy: 1, powerAmount: 1, powerDomain: "Mind" },
  repeatCost: { energy: 1, powerAmount: 1, powerDomain: "Mind" },
  targets: [sameLocationUpToThreeUnits],
  requires: ["targeting", "damage", "repeat", "power-payment", "showdown-timing"],
  supportNotes: [],
  ruleBasis:
    "sfd-080-221; rules 159.2.a, 820, 355.9.b, 355.13, 357.1, 359.3.e, 323.4",
  resolve: (ctx) => {
    const { state, item } = ctx;
    // Rule 359.3.e: at execution, a target is illegal if it no longer meets
    // the targeting requirements (moved zones / left the board). Illegal
    // targets are unaffected (359.3.e.5).
    const liveTargets = item.targetInstanceIds.filter((t) => isBoardUnit(state, t));
    // Rule 355.11.b: if the remaining live targets no longer share one
    // location, only a subset at one location is affected. Deterministic
    // policy: anchor at the FIRST LIVE target's current location (the rules
    // give the controller a free choice; the engine fixes a deterministic
    // one and logs it).
    const anchorLoc = liveTargets.length > 0 ? unitLocationKey(state, liveTargets[0]!) : null;
    const finalTargets =
      anchorLoc === null
        ? liveTargets
        : liveTargets.filter((t) => unitLocationKey(state, t) === anchorLoc);
    if (finalTargets.length !== item.targetInstanceIds.length) {
      ctx.log(
        `Bellows Breath: ${item.targetInstanceIds.length - finalTargets.length} target(s) dropped at resolution (359.3.e.5 / 355.11.b deterministic subset)`,
      );
    }
    if (finalTargets.length === 0) {
      ctx.log(`Bellows Breath: resolves with no affected targets`);
    }
    for (const t of finalTargets) {
      const unit = findUnit(state, t);
      if (!unit) continue;
      // 142.3.a: the Bellows Breath spell's controller is the player responsible for the Deal
      // (418.6.b: the spell is the source). Named explicitly so the Elder ledger can attribute it.
      dealDamageEffect(state, t, 1, item.controllerId);
      ctx.log(`Bellows Breath: deal 1 to ${t} (damage now ${unit.damage}/${Math.max(0, unit.might ?? 0)})`);
    }
  },
};
registerCard(BellowsBreath);

/**
 * Discipline — ogn-058-298 (Origins #058), also printed in OPP (opp-058-298).
 * Printed text: "[Reaction] (Play any time, even before spells and abilities
 * resolve.) Give a unit +2 [M] this turn. Draw 1."
 *
 * Rule basis: 159.2.b (Reaction — legal in Closed States during the Execute
 * step, 338.1.a.2), 355.9 (unit targeting), 143.2 (buffs = temporary might, // RULE-DELETED-IN-1.5: 待语义复核
 * expire at 317.2.c "this turn"), 315.4-style draw with Burn Out (431).
 *
 * N10 C-lite: listed in MISTARGET_TOLERANT_SPELLS (mistarget-tolerant.ts). When ALL
 * targets are mistargeted the timing guard dispatches this handler with
 * targetInstanceIds[0] === MISTARGETED_TARGET; `findUnit` on the sentinel is undefined,
 * so the buff is ignored and the draw still runs. This comment sits OUTSIDE resolve()
 * on purpose: definitionHash hashes resolve().toString(), so editing the body would
 * change the execution binding.
 */
export const Discipline: CardDefinition = {
  entityId: "Discipline::Spell",
  name: "Discipline",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Universal" },
  targets: [anyUnit],
  requires: ["targeting", "buff", "turn-expiration", "draw", "burnout", "action-timing"],
  supportNotes: [],
  ruleBasis:
    "ogn-058-298 / opp-058-298; rules 159.2.b, 338.1.a.2, 355.9, 143.2, 317.2.c, 431", // RULE-DELETED-IN-1.5: 待语义复核
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId ? findUnit(state, targetId) : undefined;
    // Rule 359.3.e.5: illegal target → that instruction is ignored; the rest
    // of the spell still executes (the draw is a separate instruction,
    // 359.3.e.11/359.3.e.14: the draw is not linked to the buff).
    if (unit && isBoardUnit(state, targetId!)) {
      modifyMight(state, targetId!, 2, "untilEndOfTurn", "Discipline::Spell", item.instanceId);
      ctx.log(`Discipline: ${targetId} gets +2 [M] this turn (effective=${effectiveMight(state, unit)})`);
    } else {
      ctx.log(`Discipline: target mistargeted — buff instruction ignored (359.3.e.5)`);
    }
    // Draw 1 — separate instruction, executes even if the buff was ignored.
    drawWithBurnOut(state, item.controllerId, 1, ctx.rng);
    ctx.log(`Discipline: controller draws 1`);
  },
};
registerCard(Discipline);

// ─── Batch 1A: Punch First, Primal Strength, Progress Day, En Garde ──

/**
 * Shared effect handler for "Give a unit +N [M] this turn." spells.
 *
 * Punch First (+5) and Primal Strength (+7) differ ONLY in cost, target
 * rules (identical: any unit), and amount. They must NOT each carry their
 * own buff logic — both compose the same TemporaryMight primitive
 * (modifyMight with duration "untilEndOfTurn").
 */
function makeTemporaryMightSpell(opts: {
  entityId: string;
  name: string;
  cost: CardDefinition["cost"];
  amount: number;
  ruleBasis: string;
  requires: string[];
}): CardDefinition {
  const { entityId, name, cost, amount, ruleBasis, requires } = opts;
  return {
    entityId,
    name,
    cardType: "Spell",
    timing: ["action"],
    cost,
    targets: [anyUnit],
    requires,
    ruleBasis,
    resolve: (ctx) => {
      const { state, item } = ctx;
      const targetId = item.targetInstanceIds[0];
      const unit = targetId ? findUnit(state, targetId) : undefined;
      if (unit && isBoardUnit(state, targetId!)) {
        modifyMight(state, targetId!, amount, "untilEndOfTurn", entityId, item.instanceId);
        ctx.log(`${name}: ${targetId} gets +${amount} [M] this turn (effective=${effectiveMight(state, unit)})`);
      } else {
        ctx.log(`${name}: target mistargeted — buff instruction ignored (359.3.e.5)`);
      }
    },
  };
}

/**
 * Punch First — sfd-097-221 (Spiritforged #097).
 * Printed text: "[Action] (Play on your turn or in showdowns.)
 * Give a unit +5 [M] this turn."
 *
 * Cost (snapshot attributes.energy=1, attributes.power=2, domain=Body):
 * 1 Energy + 2 Body Power. Rule basis: 159.2.a (Action), 143.2 (temporary // RULE-DELETED-IN-1.5: 待语义复核
 * Might, expires 317.2.c), 355.9 (any unit targeting).
 */
export const PunchFirst: CardDefinition = makeTemporaryMightSpell({
  entityId: "Punch First::Spell",
  name: "Punch First",
  cost: { energy: 1, powerAmount: 2, powerDomain: "Body" },
  amount: 5,
  ruleBasis: "sfd-097-221; rules 159.2.a, 143.2, 317.2.c, 355.9", // RULE-DELETED-IN-1.5: 待语义复核
  requires: ["targeting", "buff", "turn-expiration", "temporary-modifier", "power-payment"],
});
registerCard(PunchFirst);

/**
 * Primal Strength — ogn-154-298 (Origins #154).
 * Printed text: "[Action] (Play on your turn or in showdowns.)
 * Give a unit +7 [M] this turn."
 *
 * Cost (snapshot attributes.energy=4, attributes.power=1, domain=Body):
 * 4 Energy + 1 Body Power. Shares the TemporaryMight primitive with Punch
 * First — only amount (7) and cost differ.
 */
export const PrimalStrength: CardDefinition = makeTemporaryMightSpell({
  entityId: "Primal Strength::Spell",
  name: "Primal Strength",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Body" },
  amount: 7,
  ruleBasis: "ogn-154-298; rules 159.2.a, 143.2, 317.2.c, 355.9", // RULE-DELETED-IN-1.5: 待语义复核
  requires: ["targeting", "buff", "turn-expiration", "temporary-modifier", "power-payment"],
});
registerCard(PrimalStrength);

/**
 * Progress Day — ogn-114-298 (Origins #114).
 * Printed text: "Draw 4."
 *
 * Cost (snapshot attributes.energy=6, attributes.power=1, domain=Mind):
 * 6 Energy + 1 Mind Power. No [Action] or [Reaction] keyword → timing:
 * "default" (rule 310.1.a). No targets. Draw 4 goes through the formal
 * drawCards primitive (which delegates to drawWithBurnOut), NOT a direct
 * deck splice — each of the 4 draws may independently Burn Out.
 */
export const ProgressDay: CardDefinition = {
  entityId: "Progress Day::Spell",
  name: "Progress Day",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 6, powerAmount: 1, powerDomain: "Mind" },
  targets: [],
  requires: ["draw", "burnout", "power-payment", "default-timing"],
  ruleBasis: "ogn-114-298; rules 310.1.a (default timing), 315.4, 431, 163",
  resolve: (ctx) => {
    const { state, item, rng } = ctx;
    drawCards(state, item.controllerId, 4, rng);
    ctx.log(`Progress Day: controller draws 4 (with Burn Out if deck empties, rule 431)`);
  },
};
registerCard(ProgressDay);

/**
 * En Garde — ogn-046-298 (Origins #046).
 * Printed text: "[Reaction] (Play any time, even before spells and abilities
 * resolve.) Give a friendly unit +1 [M] this turn, then an additional +1
 * [M] this turn if it is the only unit you control there."
 *
 * Cost (snapshot attributes.energy=1, attributes.power=null, domain=Calm):
 * 1 Energy, no Power component (powerAmount 0, domain Calm).
 *
 * The effect has TWO sequential instructions (rule 158.1: top-to-bottom):
 *   1. Give the friendly unit +1 [M] this turn.
 *   2. IF the unit is the only unit its controller controls at its current
 *      location (base or battlefield), give it an ADDITIONAL +1 [M] this
 *      turn.
 *
 * Instruction 2 reads the state AFTER instruction 1 has already applied the
 * first +1 — it is NOT pre-computed. Implemented via resolveInstructions so
 * that step 2 sees the mutated state.
 */
export const EnGarde: CardDefinition = {
  entityId: "En Garde::Spell",
  name: "En Garde",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 1, powerAmount: 0, powerDomain: "Calm" },
  targets: [friendlyUnit],
  requires: [
    "targeting",
    "buff",
    "turn-expiration",
    "temporary-modifier",
    "sequential-instructions",
    "reaction",
    "power-payment",
  ],
  supportNotes: [],
  ruleBasis: "ogn-046-298; rules 159.2.b, 338.1.a.2, 158.1, 143.2, 317.2.c, 355.9", // RULE-DELETED-IN-1.5: 待语义复核
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId ? findUnit(state, targetId) : undefined;

    if (!unit || !isBoardUnit(state, targetId!)) {
      ctx.log(`En Garde: target mistargeted — both instructions ignored (359.3.e.5)`);
      return;
    }

    const instructions: Instruction[] = [
      // Step 1: +1 [M] this turn.
      (s) => {
        modifyMight(s, targetId!, 1, "untilEndOfTurn", "En Garde::Spell", item.instanceId);
        ctx.log(`En Garde step 1: ${targetId} gets +1 [M] (effective=${effectiveMight(state, unit)})`);
      },
      // Step 2: additional +1 [M] ONLY IF the unit is the only unit its
      // controller controls at its current location. Reads the post-step-1
      // state via closure over `state` (which IS the mutated state).
      (s) => {
        const loc = unitLocationKey(s, targetId!);
        const sameLocationUnits = allBoardUnits(s).filter(
          (u) => u.controllerId === unit.controllerId && unitLocationKey(s, u.instanceId) === loc,
        );
        if (sameLocationUnits.length === 1) {
          modifyMight(s, targetId!, 1, "untilEndOfTurn", "En Garde::Spell", item.instanceId);
          ctx.log(`En Garde step 2: only unit at ${loc} — additional +1 [M] (effective=${effectiveMight(state, unit)})`);
        } else {
          ctx.log(`En Garde step 2: ${sameLocationUnits.length} friendly unit(s) at ${loc} — no additional buff`);
        }
      },
    ];

    resolveInstructions(state, instructions, ctx.rng);
  },
};
registerCard(EnGarde);

// ─── Batch 1B: Charm, Challenge ──────────────────────────────

/**
 * "an enemy unit" — a unit controlled by the spell controller's opponent.
 * Used by Charm.
 */
const enemyUnit: TargetSpec = {
  description: "an enemy unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    if (!unit || unit.controllerId === controllerId) return false;
    // 108.3 / 355.9.a.1: Champion Zone (and every other non-Board zone) is out.
    return unit.zone === "base" || unit.zone === "battlefield";
  },
};

/**
 * Charm — ogn-043-298 (Origins #043).
 * Printed text: "Move an enemy unit."
 *
 * Cost (snapshot attributes.energy=1, attributes.power=1, domain=Calm):
 * 1 Energy + 1 Calm Power. No [Action] or [Reaction] keyword printed →
 * timing: "default" (rule 310.1.a: playable on the controller's own turn
 * in a Neutral Open State with Priority). NOT legal in Showdown Open
 * (308.1.a requires Action/Reaction keyword) or Closed State (338.1.a.2
 * requires Reaction).
 *
 * The caster chooses at play time (rule 355.4: Make Relevant Choices):
 *   1. An enemy unit (the target).
 *   2. A destination (base or a battlefield) — encoded in moveDestination.
 * Both choices are fixed in the ChainItem and do not change even if the
 * board state changes via Reactions before Charm resolves.
 *
 * 355.4.a: the chosen destination must not be the enemy unit's current
 * Location. That is enforced when the play is validated/enumerated (the legal
 * destination set excludes the current Location); if a response moves the unit
 * into the chosen Location before resolution, the now-impossible Move is
 * ignored.
 *
 * The move is an EFFECT MOVE (moveUnitByEffect), NOT a Standard Move
 * action (rule 144). It does not exhaust the unit, does not require the
 * unit to be ready, and does not go through validateMoveUnitAction.
 *
 * Post-move Contested/Showdown is handled by the trailing Cleanup
 * (323.7-323.12), identical to Standard Move — moveUnitByEffect applies
 * Contested status inline if opposing units end up at the same battlefield.
 */
export const Charm: CardDefinition = {
  entityId: "Charm::Spell",
  name: "Charm",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 1, powerAmount: 1, powerDomain: "Calm" },
  targets: [enemyUnit],
  requiresMoveDestination: true,
  requires: ["move", "targeting", "forced-move", "power-payment", "default-timing"],
  supportNotes: [],
  // FROZEN-TEXT / 1.5 编号: 323.7-323.12（旧号 323.8-323.13 的承接条）。
  // 本字符串经 `actions.ts` 写入 `ChainItem.effectText`，而 `effectText` 参与
  // `semanticStateHash`（见 rng.ts NON_SEMANTIC_FIELDS 未剔除）——改文本 = 语义哈希漂移。

  ruleBasis: "ogn-043-298; rules 310.1.a (default timing), 308.1.a (no keyword → no Showdown), 144 (move context), 355.4, 355.9, 450, 323.8-323.13",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId ? findUnit(state, targetId) : undefined;

    if (!unit || !isBoardUnit(state, targetId!)) {
      ctx.log(`Charm: target mistargeted — move instruction ignored (359.3.e.5)`);
      return;
    }

    const dest = item.moveDestination;
    if (dest === undefined) {
      ctx.log(`Charm: no destination chosen — move instruction ignored`);
      return;
    }

    // 355.4.a: a Move Destination is never the unit's current Location. The
    // choice is validated at play time; this guard covers the RESPONSE window
    // (the unit can be moved into the chosen Location before resolution).
    const sameLocation = dest === "base"
      ? unit.zone === "base"
      : unit.zone === "battlefield" && unit.battlefieldIndex === dest;
    if (sameLocation) {
      ctx.log(
        `Charm: destination ${dest} is the current Location — move instruction ignored (355.4.a)`,
      );
      return;
    }

    moveUnitByEffect(state, targetId!, dest, "effectMove");
    ctx.log(`Charm: moved ${targetId} to ${dest === "base" ? "base" : `battlefield ${dest}`} (effect move, not Standard Move)`);
  },
};
registerCard(Charm);

/**
 * "a friendly unit" — for Challenge's first target group.
 * (Same restriction as En Garde's friendlyUnit, declared separately
 * for clarity of the multi-group structure.)
 */
const friendlyUnitForChallenge: TargetSpec = {
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    if (!unit || unit.controllerId !== controllerId) return false;
    // 108.3 / 355.9.a.1: only Base / Battlefield objects are Board Units.
    return unit.zone === "base" || unit.zone === "battlefield";
  },
};

/**
 * "an enemy unit" — for Challenge's second target group.
 * Declared separately from Charm's enemyUnit for group independence.
 */
const enemyUnitForChallenge: TargetSpec = {
  description: "an enemy unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    if (!unit || unit.controllerId === controllerId) return false;
    // 108.3 / 355.9.a.1: Champion Zone (and every other non-Board zone) is out.
    return unit.zone === "base" || unit.zone === "battlefield";
  },
  // Cross-group constraint: the two targets must be DIFFERENT units.
  // (Implicit in rule 355.9 — a single object cannot fill two groups.)
  isValidInGroupContext: (_state, instanceId, _chosen, allChosen, _controllerId) => {
    return !allChosen.includes(instanceId);
  },
};

/**
 * Challenge — ogn-128-298 (Origins #128) / opp-128-298 (OPP Promo).
 * Printed text: "[Action] (Play on your turn or in showdowns.)
 * Choose a friendly unit and an enemy unit. They deal damage equal to
 * their Mights to each other."
 *
 * Cost (snapshot attributes.energy=2, attributes.power=1, domain=Body):
 * 2 Energy + 1 Body Power.
 *
 * Two target groups:
 *   Group 0: a friendly unit (controller's own unit on the board).
 *   Group 1: an enemy unit (opponent's unit on the board).
 * The two targets must be different objects (isValidInGroupContext).
 *
 * The "fight" is NOT a Combat Showdown (465/466). It is a spell effect
 * where each unit deals damage equal to its (effective) Might to the
 * other simultaneously. Uses the `fight` primitive, which reads
 * effectiveMight() — so temporary modifiers (Punch First, Primal
 * Strength, En Garde) correctly affect the outcome.
 *
 * Death is NOT applied inline — the trailing Cleanup (323.4: kill units
 * with lethal damage) handles it, ensuring both units deal damage before
 * either is removed.
 */
export const Challenge: CardDefinition = {
  entityId: "Challenge::Spell",
  name: "Challenge",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 2, powerAmount: 1, powerDomain: "Body" },
  targets: [friendlyUnitForChallenge, enemyUnitForChallenge],
  requires: ["targeting", "multi-target", "fight", "damage", "deal-action", "power-payment"],
  // FROZEN-TEXT / 1.5 编号: 323.4 = 1.5 的「Lethal Damage 击杀」；418.6.b = 旧 417.6.b 承接条。

  ruleBasis: "ogn-128-298 / opp-128-298; rules 159.2.a (Action), 355.9 (multi-group), 143.2 (effective Might), 323.5 (lethal kill), 417.6.b (damage attribution)",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const friendlyId = item.targetInstanceIds[0];
    const enemyId = item.targetInstanceIds[1];

    // 359.3.e.5: if either target is no longer on the board, that target
    // is unaffected. The fight primitive handles this internally.
    const friendlyUnit = friendlyId ? findUnit(state, friendlyId) : undefined;
    const enemyUnit = enemyId ? findUnit(state, enemyId) : undefined;

    if (!friendlyUnit || !isBoardUnit(state, friendlyId!)) {
      ctx.log(`Challenge: friendly target mistargeted — fight skipped (359.3.e.5)`);
      return;
    }
    if (!enemyUnit || !isBoardUnit(state, enemyId!)) {
      ctx.log(`Challenge: enemy target mistargeted — fight skipped (359.3.e.5)`);
      return;
    }

    const result = fight(state, friendlyId!, enemyId!, "Challenge::Spell");
    ctx.log(`Challenge: ${friendlyId} (might ${result.mightA}) fights ${enemyId} (might ${result.mightB}) — damage dealt simultaneously via DealActions`);
    ctx.log(`Challenge: ${friendlyId} deals ${result.mightA} to ${enemyId} (source=${friendlyId}, responsible=${friendlyUnit.controllerId}); ${enemyId} deals ${result.mightB} to ${friendlyId} (source=${enemyId}, responsible=${enemyUnit.controllerId}) — lethal check in Cleanup (323.4)`);
  },
};
registerCard(Challenge);

// ─── Round 8 Stream F / Batch 2: Clash of Giants (fight) ────

/**
 * "two units" — any two Units on the Board (both players').
 * Count 2..2. The shared play-spell validation rejects duplicates both within
 * one group and across groups (rule 355.9), so "Choose two units" can never
 * pick the same object twice — which is the card's printed instruction.
 */
const twoUnitsForClash: TargetSpec = {
  description: "two units",
  countMin: 2,
  countMax: 2,
  isValid: (state, instanceId) => isBoardUnit(state, instanceId),
};

/**
 * Clash of Giants — unl-110-219 (Unleashed #110).
 * Printed text: "Choose two units. They deal damage equal to their Mights to
 * each other."
 *
 * Cost (official card image verified 2026-10-19):
 * 6 Energy + 2 Body Power.
 *
 * Unlike Challenge there is no friendly/enemy split: ONE target group of two
 * units, and either (or both) may belong to either player. The `fight`
 * primitive is reused unchanged — each unit deals damage equal to its
 * effectiveMight() to the other simultaneously (temporary modifiers apply),
 * with each unit as the damage source and its controller responsible
 * (417.6.b.3/.4). Death is left to the trailing Cleanup (323.4), so both
 * units deal their damage before either is removed.
 *
 * Timing: the printed type line is only SPELL — no [Action] / [Reaction]
 * keyword (official card image verified 2026-10-19). Rule 310.1.a: a
 * keyword-less spell is playable only on its controller's own turn in a
 * Neutral Open State; it is NOT legal in a Showdown Open State (308.1.a) or
 * a Closed State (338.1.a.2). Hence timing: ["default"].
 *
 * 359.3.e.5: if either target is no longer on the Board at resolution, that
 * target is unaffected and no fight occurs (the primitive requires both
 * participants); the skip is logged explicitly.
 */
export const ClashOfGiants: CardDefinition = {
  entityId: "Clash of Giants::Spell",
  name: "Clash of Giants",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 6, powerAmount: 2, powerDomain: "Body" },
  targets: [twoUnitsForClash],
  requires: ["targeting", "multi-target", "fight", "damage", "deal-action", "power-payment", "default-timing"],
  ruleBasis:
    "unl-110-219; rules 310.1.a (default timing), 355.9 (unit targeting), 143.2 (effective Might), 323.4 (lethal kill in Cleanup), 359.3.e.5 (mistarget at resolution), 418.6.b (damage attribution)", // RULE-DELETED-IN-1.5: 待语义复核
  resolve: (ctx) => {
    const { state, item } = ctx;
    const firstId = item.targetInstanceIds[0];
    const secondId = item.targetInstanceIds[1];

    // 359.3.e.5: both participants must still be on the Board. The fight
    // primitive is a no-op when either is gone; log the mistarget explicitly.
    if (!firstId || !isBoardUnit(state, firstId)) {
      ctx.log(`Clash of Giants: first target mistargeted — fight skipped (359.3.e.5)`);
      return;
    }
    if (!secondId || !isBoardUnit(state, secondId)) {
      ctx.log(`Clash of Giants: second target mistargeted — fight skipped (359.3.e.5)`);
      return;
    }

    const result = fight(state, firstId, secondId, "Clash of Giants::Spell");
    ctx.log(
      `Clash of Giants: ${firstId} (might ${result.mightA}) fights ${secondId} (might ${result.mightB}) — damage dealt simultaneously via DealActions`,
    );
    ctx.log(
      `Clash of Giants: ${firstId} deals ${result.mightA} to ${secondId}; ${secondId} deals ${result.mightB} to ${firstId} — lethal check in Cleanup (323.4)`,
    );
  },
};
registerCard(ClashOfGiants);

// ─── Batch 1C: Final Spark (single-target damage) ───────────

/**
 * Final Spark — ogs-022-024 (Open Sets #022) / opp-022-024 (OPP Promo).
 * Printed text: "[Action] (Play on your turn or in showdowns.) Deal 8 to a unit."
 *
 * Cost (snapshot attributes.energy=8, attributes.power=null):
 * 8 Energy, no Power component (powerAmount 0, domain Universal).
 *
 * The simplest single-target damage shape: one unrestricted "a unit" target,
 * a fixed numeric amount, no allocation, no conditions, no multi-target. The
 * Handler mirrors the AST interpreter exactly: same sourceObjectId (spell
 * entityId), same sourceType ("spell"), same responsiblePlayerId (controller),
 * same originatingEffectId — so the Handler and compiled-AST paths produce
 * identical DealAction records and rule events.
 *
 * Lethal damage is applied to unit.damage via dealDamage (rule 418.6.b); the
 * actual kill/trash happens in the trailing Cleanup (rule 323.4), exactly
 * like the AST path. Non-lethal damage persists on the unit.
 *
 * Rule basis: 159.2.a (Action), 355.9 (unit targeting), 418.6.b (damage
 * attribution), 143.2.b (damage marked on unit), 323.4 (lethal kill in
 * Cleanup), 359.3.e.5 (mistarget at resolution).
 */
export const FinalSpark: CardDefinition = {
  entityId: "Final Spark::Spell",
  name: "Final Spark",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 8, powerAmount: 0, powerDomain: "Universal" },
  targets: [anyUnit],
  requires: ["targeting", "damage", "deal-action", "power-payment"],
  ruleBasis:
    "ogs-022-024 / opp-022-024; rules 159.2.a, 355.9, 418.6.b, 143.2.b, 323.4, 359.3.e.5",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    // Rule 359.3.e.5: a target no longer on the board at resolution is
    // unaffected; the instruction is ignored.
    if (!targetId || !isBoardUnit(state, targetId)) {
      ctx.log(`Final Spark: target mistargeted — damage instruction ignored (359.3.e.5)`);
      return;
    }
    // Rule 418.6.b: spell is the damage source, controller is responsible.
    // Identical attribution to the AST interpreter's DEAL_DAMAGE case.
    dealDamage(state, {
      sourceObjectId: "Final Spark::Spell",
      sourceType: "spell",
      responsiblePlayerId: item.controllerId as PlayerId,
      targetUnitId: targetId,
      baseAmount: 8,
      damageProperties: {},
      originatingEffectId: "Final Spark::Spell",
    });
    const unit = findUnit(state, targetId);
    ctx.log(
      `Final Spark: deal 8 to ${targetId} (source=spell, responsible=${item.controllerId}) — damage now ${unit?.damage ?? 0}`,
    );
  },
};
registerCard(FinalSpark);

// ─── Batch 2: Wind Wall, Defy (Counter / Chain Interaction) ──

/**
 * Wind Wall — ogn-064-298 (Origins #064).
 * Printed text: "[Reaction] (Play any time, even before spells and abilities
 * resolve.) Counter a spell."
 *
 * Rule basis: 159.2.b (Reaction — legal in Closed States during the Execute
 * step, 338.1.a.2), 426.1 (Counter — the targeted ChainItem does nothing and
 * is cleared from the chain to trash), 426.3 (1.5; old 425.3 — targets "a card
 * or ability on the chain", identified by chainItemId — NOT a board card), 357.1/163
 * (energy+power payment).
 *
 * Wind Wall requires a ChainItem target (requiresChainTarget = true). It does
 * NOT have a regular unit target (targets = []). At resolution it calls the
 * shared primitive counterChainItem(), which marks the target as countered.
 * The actual clearing (card → trash, item removed from chain) happens in
 * resolveNewestFinalized when the countered item reaches LIFO top.
 *
 * Cost (snapshot attributes.energy=3, attributes.power=2, domain=Calm):
 * 3 Energy + 2 Calm Power.
 */
export const WindWall: CardDefinition = {
  entityId: "Wind Wall::Spell",
  name: "Wind Wall",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 3, powerAmount: 2, powerDomain: "Calm" },
  targets: [],
  requiresChainTarget: true,
  chainTargetCountMin: 1,
  chainTargetCountMax: 1,
  // No validateChainTarget — any non-countered spell on the chain is valid.
  requires: ["reaction", "counter", "chain-target", "power-payment"],
  supportNotes: [],
  // FROZEN-TEXT / 1.5 编号: 426.1 = 1.5 的 Countering 定义（旧 425.1 承接条）；
  // 串内的 425.3 在 1.5 是 Reveal，链目标应为 426.3 —— 但本串经 ChainItem.effectText
  // 进入 semanticStateHash，改字即语义哈希漂移，故保留旧号并在此记账


  ruleBasis:
    "ogn-064-298; rules 159.2.b, 338.1.a.2, 425.1, 425.3, 357.1, 163",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetChainItemId = item.targetChainItemIds[0];
    if (!targetChainItemId) {
      ctx.log(`Wind Wall: no chain target — counter skipped`);
      return;
    }
    const ok = counterChainItem(
      state,
      targetChainItemId,
      item.chainItemId,
      item.entityId,
      item.controllerId,
    );
    if (ok) {
      ctx.log(`Wind Wall: countered chain item ${targetChainItemId} (rule 426.1)`);
    } else {
      ctx.log(`Wind Wall: chain target ${targetChainItemId} already countered or not found — no-op`);
    }
  },
};
registerCard(WindWall);

/**
 * Defy — ogn-045-298 (Origins #045).
 * Printed text: "[Reaction] (Play any time, even before spells and abilities
 * resolve.) Counter a spell that costs no more than 4 Energy and no more
 * than 1 Power of any domain."
 *
 * Rule basis: 159.2.b (Reaction), 426.1/426.3 (Counter, chain target; 1.5
 * numbering — old lock: 425.1/425.3), 420.4.b
 * (example confirms Defy is a counter card), 357.1/163 (cost payment).
 *
 * Defy has the SAME counter primitive as Wind Wall, but adds a chain-target
 * legality predicate: the target spell's PRINTED OR COPIED cost must satisfy
 * Energy ≤ 4 AND Power ≤ 1 (any single domain — "of any domain" means the
 * domain does not have to match Defy's own domain).
 *
 * Cost (snapshot attributes.energy=1, attributes.power=1, domain=Calm):
 * 1 Energy + 1 Calm Power.
 *
 * Rule 206 (which uses Defy as its worked example): the check reads the
 * target's printed/base cost via printedOrCopiedCostOf() — NOT the cost
 * actually paid. Discounts do not relax the restriction, and paying the
 * Repeat additional cost does not change it (the rule's own example:
 * Rocket Barrage [4][C] with Repeat [4][C] is still a legal target). A
 * copy's copied characteristics WOULD supply the cost, but the copy engine
 * is unimplemented (applyCopiedCharacteristics throws UnsupportedRule).
 */
export const Defy: CardDefinition = {
  entityId: "Defy::Spell",
  name: "Defy",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 1, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requiresChainTarget: true,
  chainTargetCountMin: 1,
  chainTargetCountMax: 1,
  validateChainTarget: (_state, targetItem, _controllerId) => {
    if (targetItem.itemType !== "spell") return false;
    // Rule 206: "Counter a spell that costs no more than [4] and no more
    // than [A]." checks the PRINTED OR COPIED cost — never paidCost, never
    // Repeat/additional payments.
    const cost = printedOrCopiedCostOf(targetItem);
    if (!cost) return false;
    return cost.energy <= 4 && cost.powerAmount <= 1;
  },
  requires: ["reaction", "counter", "chain-target", "power-payment"],
  supportNotes: [],
  ruleBasis:
    // FROZEN-TEXT: 425.3 在 1.5 是 Reveal，链目标为 426.3；本串进 semanticStateHash，

    "ogn-045-298; rules 159.2.b, 206, 206.1, 338.1.a.2, 426.1, 425.3, 357.1, 163", // RULE-DELETED-IN-1.5: 待语义复核
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetChainItemId = item.targetChainItemIds[0];
    if (!targetChainItemId) {
      ctx.log(`Defy: no chain target — counter skipped`);
      return;
    }
    const ok = counterChainItem(
      state,
      targetChainItemId,
      item.chainItemId,
      item.entityId,
      item.controllerId,
    );
    if (ok) {
      ctx.log(`Defy: countered chain item ${targetChainItemId} (rule 426.1)`);
    } else {
      ctx.log(`Defy: chain target ${targetChainItemId} already countered or not found — no-op`);
    }
  },
};
registerCard(Defy);

/**
 * Guardian Angel — sfd-051-221 (Spiritforged #051). Gear — Equipment (Calm).
 *
 * Printed text: "[Equip] :rb_rune_calm: (:rb_rune_calm:: Attach this to a unit
 * you control.) If I would die, kill Guardian Angel instead. Heal me, exhaust
 * me, and recall me."
 * Might Bonus +1 (card-data corrections overlay 2026-10-13, camera-verified,
 * `attributes.mightBonus`).
 *
 * Rule basis: 818.1.c.2 (Equip = "[Cost]: Attach this gear to a unit you
 * control."), 137/150.2 (Might Bonus), 149.1 (Gear enter Ready), 434/435
 * (Attach/Detach), 454/457.1 (Recall), 148.1.a.4 (Gear can be Killed). // RULE-DELETED-IN-1.5: 待语义复核
 *
 * NOTE: the death-replacement text ("If I would die …") is executed by the
 * gear death-replacement handler (effects.ts attemptDeathReplacement), NOT by
 * this resolve() — gear never becomes a Chain item in this subset (Equip v0
 * runs off-chain via the `equipGear` action; explicit, documented limit).
 */
export const GuardianAngel: CardDefinition = {
  entityId: "Guardian Angel::Gear",
  name: "Guardian Angel",
  cardType: "Gear",
  ruleBasis: "818.1.c.2 (Equip); 137/150.2 (Might Bonus); 434/435 (Attach/Detach); 457.1 (Recall)", // RULE-DELETED-IN-1.5: 待语义复核
  cost: { energy: 2, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  // R76/H1: Guardian Angel is the engine's only 369-370 replacement effect
  // (registered in effects.ts), so it declares the mechanism it exercises.
  requires: ["gear-attach", "equip-attach", "power-payment", "heal", "replacement-effect"],
  gear: { mightBonus: 1, equipCost: { energy: 0, powerAmount: 1, powerDomain: "Calm" } },
  resolve: () => {
    // Gear never resolves as a Chain item in this subset (Equip v0 off-chain).
    // Reaching here means an illegal path put a Gear on the Chain — fail loudly.
    throw new Error(
      "Guardian Angel::Gear has no chain-resolve path (gear; equip is an off-chain action in this subset)",
    );
  },
};
registerCard(GuardianAngel);

/**
 * Sterak's Gage — sfd-056-221 (Spiritforged #056). Gear — Equipment (Calm).
 * Rules entity uses the clean name (no apostrophe): "Steraks Gage::Gear".
 *
 * Printed text: "[Quick-Draw] [Equip] :rb_rune_calm:"
 * Might Bonus +3 (card-data corrections overlay 2026-10-13,
 * `attributes.mightBonus`).
 *
 * Implemented: play cost 3 Energy + 2 Calm (131/356.1), Equip cost 1 Calm
 * (818.1.c.2), Might Bonus (137/150.2/435.1.d), Attach/Detach (434/435),
 * [Quick-Draw] (819 — implemented by quick-draw.ts, Round 41/42 admission).
 * Gear never resolves on the Chain in this subset (Equip v0 off-chain) —
 * resolve() fails loudly.
 */
export const SteraksGage: CardDefinition = {
  entityId: "Steraks Gage::Gear",
  name: "Sterak's Gage",
  cardType: "Gear",
  ruleBasis:
    "150.1-150.5 (Equipment & Might bonus); 818.1.c.2 (Equip); " +
    "137/150.2 (Might Bonus); 434/435 (Attach/Detach); " +
    "819.1.b/c/d, 819.2 ([Quick-Draw], quick-draw.ts).",
  cost: { energy: 3, powerAmount: 2, powerDomain: "Calm" },
  gear: {
    mightBonus: 3,
    equipCost: { energy: 0, powerAmount: 1, powerDomain: "Calm" },
  },
  targets: [],
  requires: ["gear-attach", "equip-attach", "power-payment"],
  supportNotes: [],
  resolve: () => {
    throw new Error(
      "Steraks Gage::Gear has no chain-resolve path (gear; equip is an off-chain action in this subset)",
    );
  },
};
registerCard(SteraksGage);

/**
 * Svellsongur — sfd-059-221 / jdg-059-221. Gear — Equipment (Calm).
 *
 * Printed text: "[Equip] :rb_energy_1::rb_rune_calm: … As this is attached to
 * a unit, copy that unit's text …"
 * Might Bonus 0 (card-data corrections overlay 2026-10-13, explicit verified
 * zero, `attributes.mightBonus`).
 *
 * Implemented: play cost 3 Energy + 1 Calm (131/356.1), Equip cost 1 Energy +
 * 1 Calm (818.1.c.2), Might Bonus 0 (137/150.2), Attach/Detach (434/435).
 */
export const Svellsongur: CardDefinition = {
  entityId: "Svellsongur::Gear",
  name: "Svellsongur",
  cardType: "Gear",
  ruleBasis:
    "150.1-150.5 (Equipment & Might bonus); 818.1.c.2 (Equip); " +
    "137/150.2 (Might Bonus = 0, 已双读确认); 434/435 (Attach/Detach). " +
    "479.1.b / 136.2.c / 435.1.f: at attachment, copy the unit's rules text into this Equipment's effect text. " +
    "The bearer gains that text until detach. Static Might and keyword auras read the attached text source (S16 public attachment-lifetime witnesses).",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Calm" },
  gear: {
    onAttach: copyBearerRulesText,
    mightBonus: 0,
    equipCost: { energy: 1, powerAmount: 1, powerDomain: "Calm" },
  },
  targets: [],
  requires: ["gear-attach", "equip-attach", "power-payment", "copy"],
  // S16: public aura, keyword, XP, activation and attachment-lifetime witnesses
  // in census15-boundaries-public / v109-copy-consumer / prod-calm-gaps.
  supportNotes: [],
  resolve: () => {
    throw new Error(
      "Svellsongur::Gear has no chain-resolve path of its own (Equip uses the shared ability resolver)",
    );
  },
};
registerCard(Svellsongur);

/**
 * B.F. Sword — sfd-161-221. Gear — Equipment (Order).
 *
 * Printed text: "[Equip] :rb_rune_order: (:rb_rune_order:: Attach this to a
 * unit you control.)" Might Bonus +3 (gear-batch2 verification,
 *
 * Implemented: play cost 4 Energy (131/356.1), Equip cost 1 Order
 * (818.1.c.2), Might Bonus 3 (137/150.2/435.1.d), Attach/Detach (434/435).
 * No unimplemented printed clause. Gear never resolves on the Chain in this
 * subset (Equip v0 off-chain) — resolve() fails loudly.
 */
export const BFSword: CardDefinition = {
  entityId: "BF Sword::Gear",
  name: "B.F. Sword",
  cardType: "Gear",
  ruleBasis: "818.1.c.2 (Equip); 137/150.2 (Might Bonus); 434/435 (Attach/Detach)",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["gear-attach", "equip-attach", "power-payment"],
  gear: { mightBonus: 3, equipCost: { energy: 0, powerAmount: 1, powerDomain: "Order" } },
  resolve: () => {
    throw new Error(
      "BF Sword::Gear has no chain-resolve path (gear; equip is an off-chain action in this subset)",
    );
  },
};
registerCard(BFSword);

/**
 * Boots of Swiftness — sfd-133-221. Gear — Equipment (Chaos).
 *
 * Printed text (card image, verification `textFromImage`): "[Equip] :rb_rune_chaos:
 * … +2 Might. [Ganking] (I can move from battlefield to battlefield.)" Might
 * Bonus +2 (`attributes.mightBonus`). The snapshot text omits [Ganking]; the
 * card image is authoritative here.
 *
 * Implemented: play cost 3 Energy (131/356.1), Equip cost 1 Chaos
 * (818.1.c.2), Might Bonus 2 (137/150.2/435.1.d), Attach/Detach (434/435), and
 * [Ganking] granted to the bearer while attached (`grantsKeywords`, 810 / 435.1.d).
 * resolve() fails loudly (Equip v0 off-chain).
 */
export const BootsOfSwiftness: CardDefinition = {
  entityId: "Boots of Swiftness::Gear",
  name: "Boots of Swiftness",
  cardType: "Gear",
  ruleBasis:
    "core-20261009: 818.1.c.2 (Equip); 137/150.2 (Might Bonus); 434/435 (Attach/Detach); " +
    "810 (Ganking granted to the bearer while attached — gear.ts grantsKeywords). 卡图文本：+2 Might, [Ganking].",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["gear-attach", "equip-attach", "power-payment"],
  gear: {
    mightBonus: 2,
    equipCost: { energy: 0, powerAmount: 1, powerDomain: "Chaos" },
    grantsKeywords: ["Ganking"],
  },
  resolve: () => {
    throw new Error(
      "Boots of Swiftness::Gear has no chain-resolve path (gear; equip is an off-chain action in this subset)",
    );
  },
};
registerCard(BootsOfSwiftness);

/**
 * Cloth Armor — sfd-064-221 / opp-064-221. Gear — Equipment (Mind).
 *
 * Printed text: "[Quick-Draw] (This has [Reaction]. When you play it, attach it
 * to a unit you control.) [Equip] :rb_rune_mind: … +0 Might. Shield 2
 * (+2 Might while I'm a defender.)" Might Bonus 0 (gear-batch2 verification,
 *
 * Implemented: play cost 1 Energy (131/356.1), Equip cost 1 Mind (818.1.c.2),
 * Might Bonus 0 (137/150.2), Attach/Detach (434/435), [Quick-Draw] (819 —
 * quick-draw.ts, Round 41/42 admission), Shield 2 (Round 42 WP-B/C, 812
 * shield keyword). resolve() fails loudly (Equip v0 off-chain).
 */
export const ClothArmor: CardDefinition = {
  entityId: "Cloth Armor::Gear",
  name: "Cloth Armor",
  cardType: "Gear",
  ruleBasis:
    "818.1.c.2 (Equip); 137/150.2 (Might Bonus = 0, 已双读确认); 434/435 (Attach/Detach); " +
    "819.1.b/c/d, 819.2 ([Quick-Draw], quick-draw.ts); Shield 2（关键词，Round 42 已实现）。",
  cost: { energy: 1, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["gear-attach", "equip-attach", "power-payment"],
  gear: { mightBonus: 0, equipCost: { energy: 0, powerAmount: 1, powerDomain: "Mind" } },
  supportNotes: [],
  resolve: () => {
    throw new Error(
      "Cloth Armor::Gear has no chain-resolve path (gear; equip is an off-chain action in this subset)",
    );
  },
};
registerCard(ClothArmor);

/**
 * Doran's Blade — sfd-095-221 / opp-095-221. Gear — Equipment (Body).
 *
 * Printed text: "[Equip] :rb_rune_body: (:rb_rune_body:: Attach this to a unit
 * you control.)" Might Bonus +2 (gear-batch2 verification,
 *
 * Implemented: play cost 2 Energy (131/356.1), Equip cost 1 Body (818.1.c.2),
 * Might Bonus 2 (137/150.2/435.1.d), Attach/Detach (434/435). No unimplemented
 * printed clause. resolve() fails loudly (Equip v0 off-chain).
 */
export const DoransBlade: CardDefinition = {
  entityId: "Dorans Blade::Gear",
  name: "Doran's Blade",
  cardType: "Gear",
  ruleBasis: "818.1.c.2 (Equip); 137/150.2 (Might Bonus); 434/435 (Attach/Detach)",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["gear-attach", "equip-attach", "power-payment"],
  gear: { mightBonus: 2, equipCost: { energy: 0, powerAmount: 1, powerDomain: "Body" } },
  resolve: () => {
    throw new Error(
      "Dorans Blade::Gear has no chain-resolve path (gear; equip is an off-chain action in this subset)",
    );
  },
};
registerCard(DoransBlade);

/**
 * Doran's Shield — sfd-033-221 / opp-033-221. Gear — Equipment (Calm).
 *
 * Printed text (card image, verification `textFromImage`): "[Equip] :rb_rune_calm:
 * … +1 Might. [Tank] (I must be assigned combat damage first.)" Might Bonus +1
 * (`attributes.mightBonus`). The snapshot text omits [Tank]; the card image is
 * authoritative here.
 *
 * Implemented: play cost 1 Energy (131/356.1), Equip cost 1 Calm (818.1.c.2),
 * Might Bonus 1 (137/150.2/435.1.d), Attach/Detach (434/435), and [Tank] granted
 * to the bearer while attached (`grantsKeywords`, 815 / 435.1.d).
 * resolve() fails loudly (Equip v0 off-chain).
 */
export const DoransShield: CardDefinition = {
  entityId: "Dorans Shield::Gear",
  name: "Doran's Shield",
  cardType: "Gear",
  ruleBasis:
    "core-20261009: 818.1.c.2 (Equip); 137/150.2 (Might Bonus); 434/435 (Attach/Detach); " +
    "815 (Tank granted to the bearer while attached — gear.ts grantsKeywords). 卡图文本：+1 Might, [Tank].",
  cost: { energy: 1, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["gear-attach", "equip-attach", "power-payment"],
  gear: {
    mightBonus: 1,
    equipCost: { energy: 0, powerAmount: 1, powerDomain: "Calm" },
    grantsKeywords: ["Tank"],
  },
  resolve: () => {
    throw new Error(
      "Dorans Shield::Gear has no chain-resolve path (gear; equip is an off-chain action in this subset)",
    );
  },
};
registerCard(DoransShield);

/**
 * Long Sword — sfd-022-221. Gear — Equipment (Fury).
 *
 * Printed text: "[Quick-Draw] (This has [Reaction]. When you play it, attach it
 * to a unit you control.) [Equip] :rb_rune_fury: …" Might Bonus +2
 * cross-check).
 *
 * Implemented: play cost 2 Energy + 1 Fury (131/356.1, 混合费用), Equip cost
 * 1 Fury (818.1.c.2), Might Bonus 2 (137/150.2/435.1.d), Attach/Detach
 * (434/435), [Quick-Draw] (819 — implemented by quick-draw.ts, Round 41/42
 * admission). resolve() fails loudly (Equip v0 off-chain).
 */
export const LongSword: CardDefinition = {
  entityId: "Long Sword::Gear",
  name: "Long Sword",
  cardType: "Gear",
  ruleBasis:
    "818.1.c.2 (Equip); 137/150.2 (Might Bonus); 434/435 (Attach/Detach); " +
    "819.1.b/c/d, 819.2 ([Quick-Draw], quick-draw.ts).",
  cost: { energy: 2, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requires: ["gear-attach", "equip-attach", "power-payment"],
  gear: { mightBonus: 2, equipCost: { energy: 0, powerAmount: 1, powerDomain: "Fury" } },
  supportNotes: [],
  resolve: () => {
    throw new Error(
      "Long Sword::Gear has no chain-resolve path (gear; equip is an off-chain action in this subset)",
    );
  },
};
registerCard(LongSword);

// ─── C′: Hextech Gauntlets (Equip cost reduction + Conquer excess draw) ──

/**
 * Hextech Gauntlets — unl-188-219 (Unleashed #188, Epic). Gear — Equipment.
 * Card type line: "SIGNATURE GEAR · VI · EQUIPMENT" (tags [Vi, Equipment,
 * Signature]).
 *
 * Printed text: "[Equip] 3 :rb_energy_1::rb_rune_rainbow: (3 Energy plus 1
 * Rune of any type: Attach this to a unit you control.) This ability's Energy
 * cost is reduced by the Might of the unit you choose. When I conquer, if you
 * assigned 3 or more excess damage, draw 1."
 *
 * Data (three-source verified — cards-20260909 snapshot + card-data overlay
 * 2026-10-13 + card image sha256 1935e30a…):
 *  - play cost 3 Energy (left-top = 3 pure Energy; snapshot energyCost=3,
 *    powerCost=null) → cost { energy: 3, powerAmount: 0, powerDomain:
 *    "Universal" }.
 *  - Might Bonus +3 (overlay attributes.mightBonus, card-image double read).
 *  - Equip printed cost 3 Energy + 1 Rune of any type → equipCost { energy: 3,
 *    powerAmount: 1, powerDomain: "Universal" } ([A] rainbow Rune).
 *
 * Rule basis: 818.1.c.2 (Equip + the reduction clause), 131/356 (printed cost),
 * 137/150.2 (Might Bonus), 434/435 (Attach/Detach), 457.1 (Recall), 473.2.a / // RULE-DELETED-IN-1.5: 待语义复核
 * 383.4.c ("When I conquer"), 467.2.c.4 (assigned-excess condition),
 * 383.2.a.1 (the "if …" clause is part of the Trigger Condition).
 *
 * The Equip reduction is implemented by the single hook actions.ts::
 * equipCostFor (via gear.equipCostEnergyReduction): only the Energy component
 * is reduced — by the chosen unit's current effective Might, floored at 0 —
 * while the 1 Rune of any type is always paid. Consequently the card has NO
 * unimplemented printed clause beyond reminder text, so supportNotes stays
 * empty. Gear never resolves on the Chain in this subset (Equip v0 off-chain),
 * so resolve() fails loudly.
 */
export const HextechGauntlets: CardDefinition = {
  entityId: "Hextech Gauntlets::Gear",
  name: "Hextech Gauntlets",
  cardType: "Gear",
  ruleBasis:
    "818.1.c.2 (Equip + Energy reduction); 131/356 (printed cost); " +
    "137/150.2 (Might Bonus); 434/435 (Attach/Detach); 457.1 (Recall); " + // RULE-DELETED-IN-1.5: 待语义复核

    "473.2.a / 383.4.c ('When I conquer'); 467.2.c.4 (assigned-excess ≥ 3); " +
    "383.2.a.1 ('if …' clause is part of the Trigger Condition)",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Universal" },
  gear: {
    mightBonus: 3,
    equipCost: { energy: 3, powerAmount: 1, powerDomain: "Universal" },
    // Printed clause: "This ability's Energy cost is reduced by the Might of
    // the unit you choose." — implemented by actions.ts::equipCostFor.
    equipCostEnergyReduction: "chosen-unit-might",
  },
  targets: [],
  requires: ["gear-attach", "equip-attach", "power-payment", "triggered-ability", "draw"],
  supportNotes: [],
  resolve: () => {
    throw new Error(
      "Hextech Gauntlets::Gear has no chain-resolve path (gear; equip is an off-chain action in this subset)",
    );
  },
  triggeredAbilities: [
    {
      when: "conquered",
      // 383.2.a.1 / 467.2.c.4: the "if you assigned 3 or more excess damage"
      // clause is part of the Trigger CONDITION. The threshold (3) is compared
      // verbatim against the value captured at damage-assignment time
      // (combat.ts) and carried on the Score event — never recomputed.
      condition: excessDamageAssignedAtLeast(3),
      ruleBasis:
        "473.2.a / 383.4.c — 'When I conquer, if you assigned 3 or more excess damage, draw 1'",
      resolve: (ctx) => {
        // Effect: "draw 1." Burn-Out-aware (431) via the same primitive Shen
        // and scoring.ts reuse.
        drawWithBurnOut(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log(
          `Hextech Gauntlets: conquer — assigned ≥ 3 excess damage; controller draws 1 (Burn Out applies, rule 431)`,
        );
      },
    },
  ],
};
registerCard(HextechGauntlets);

// ─── Batch L1: Shen, Scourge of Shadows (first REAL triggered card) ──

/**
 * Shen, Scourge of Shadows — ven-042-166 (Vendetta #042). Unit — Champion (Calm).
 *
 * Printed text: "When I hold, if there is exactly one other unit you control
 * here, draw 1."
 *
 * Data (three-source verified — cards-20260909 snapshot + card-data overlay +
 * print): energy 5, might 6, power 1, domain ["Calm"], supertype Champion.
 * Cost (131/135.2.e.6): 5 Energy + 1 Calm Power (the card's own Domain).
 *
 * Rule basis: 471.2 / 473.2.b ("When I hold" — a Hold Score ability at the
 * Battlefield that Scored), 383.4.d.2.a (the source must be PRESENT at the
 * Battlefield that Scored), 383.4.d.2.b (the ability triggers for the player
 * who CONTROLS the source), 383.2.a.1 ("if there is exactly one other unit you
 * control here" is an additional statement INSIDE the Trigger Condition —
 * modelled by TriggeredAbilityDefinition.condition, NOT by the Effect), 431
 * (the draw can Burn Out).
 *
 * No choice is required (no "you may", no targets, no cost within
 * instructions), so the engine auto-finalizes the ability onto the Chain
 * (402 / 407.2) — the first real `held` trigger to exercise that path.
 */
export const ShenScourgeOfShadows: CardDefinition = {
  entityId: "Shen Scourge of Shadows::Unit",
  name: "Shen, Scourge of Shadows",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "draw"],
  supportNotes: [],
  ruleBasis:
    "ven-042-166; rules 471.2, 473.2.b, 383.4.d.2.a, 383.4.d.2.b, 383.2.a.1, 431 — " +
    "'When I hold, if there is exactly one other unit you control here, draw 1'",
  // A Unit is not a spell: its printed text is a static characteristic plus a
  // Triggered Ability. Playing the card runs no effect of its own, so resolve()
  // is a no-op — mirroring every registered test-only unit.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      // 383.2.a.1: the extra clause is part of the Trigger CONDITION.
      condition: (state, source) => {
        // 383.4.d.2.a: only a Unit PRESENT at the Battlefield that Scored can
        // satisfy a Hold Effect. The engine already enforced this when matching
        // the `held` event; re-check defensively (never trust an absent index).
        if (source.zone !== "battlefield" || source.battlefieldIndex === undefined) {
          return false;
        }
        const bf = state.battlefields[source.battlefieldIndex];
        if (!bf) return false;
        // "exactly one other unit you control here": same controller, same
        // Battlefield, excluding the source itself.
        const others = bf.units.filter(
          (u) =>
            u.instanceId !== source.instanceId &&
            u.controllerId === source.controllerId,
        );
        return others.length === 1;
      },
      ruleBasis:
        "471.2 / 473.2.b / 383.4.d — 'When I hold, if there is exactly one other unit you control here, draw 1'",
      resolve: (ctx) => {
        // Effect: "draw 1." Burn-Out-aware (431) via the same primitive
        // scoring.ts reuses for the Conquer Final Point replacement draw.
        drawWithBurnOut(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log(
          `Shen, Scourge of Shadows: hold condition met — controller draws 1 (Burn Out applies, rule 431)`,
        );
      },
    },
  ],
};
registerCard(ShenScourgeOfShadows);

// ─── Batch L2.1: Ahri, Alluring (first REAL effect-driven Score card) ──

/**
 * Ahri, Alluring — ogn-066-298 (Origins #066). Unit — Champion (Calm).
 *
 * Printed text: "When I hold, you score 1 point."
 * (pr-066-298 Launch Exclusive and ogn-066a-298 Alternate Art are the same
 * rules entity — one definition, no printing-level copies.)
 *
 * Data (three-source verified — cards-20260909 snapshot + card-data overlay +
 * print): energy 5, might 4, power 1, domain ["Calm"], supertype Champion.
 * Cost (131/135.2.e.6): 5 Energy + 1 Calm Power (the card's own Domain).
 *
 * Rule basis: 471.2 / 473.2.b ("When I hold" — a Hold Score ability at the
 * Battlefield that Scored), 383.4.d.2.a (the source must be PRESENT at the
 * Battlefield that Scored), 383.4.d.2.b (the ability triggers for the player
 * who CONTROLS the source), 471.1 / 471.1.a.1 (the effect's point is not a // RULE-DELETED-IN-1.5: 待语义复核
 * Conquer, so no Final Point restriction applies).
 *
 * No choice is required (no "you may", no targets, no cost within
 * instructions), so the engine auto-finalizes the ability onto the Chain
 * (402 / 407.2).
 */
export const AhriAlluring: CardDefinition = {
  entityId: "Ahri Alluring::Unit",
  name: "Ahri, Alluring",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "score-modification"],
  supportNotes: [],
  ruleBasis:
    "ogn-066-298（+ pr-066-298 / ogn-066a-298 同实体印次）; rules 471.2, 473.2.b, " +
    "383.4.d.2.a, 383.4.d.2.b, 471.1, 471.1.a.1 — 'When I hold, you score 1 point'", // RULE-DELETED-IN-1.5: 待语义复核
  // A Unit is not a spell: its printed text is a static characteristic plus a
  // Triggered Ability. Playing the card runs no effect of its own, so resolve()
  // is a no-op — mirroring Shen and every registered test-only unit.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      ruleBasis:
        "471.2 / 473.2.b / 383.4.d — 'When I hold, you score 1 point'",
      resolve: (ctx) => {
        // Effect: "you score 1 point." Effect-driven scoring, so the generic
        // primitive owns it (471.1 / 471.1.a.1: not a Conquer, no Final Point // RULE-DELETED-IN-1.5: 待语义复核
        // restriction, no 470 ledger entry, no ScoredEvent).
        gainPoints(ctx.state, ctx.item.controllerId, 1);
        ctx.log(
          `Ahri, Alluring: hold — controller scores 1 point (rules 471.1 / 471.1.a.1)`, // RULE-DELETED-IN-1.5: 待语义复核
        );
      },
    },
  ],
};
registerCard(AhriAlluring);

// ─── Conquer Option A: Inviolus Vox (first REAL "when I conquer" card) ──

/**
 * Inviolus Vox — unl-027-219 (Unleashed #027). Unit (Fury). Epic.
 *
 * Printed text: "When I conquer, give a friendly unit +8 :rb_might: this turn."
 *
 * Data (three-source verified — cards-20260909 snapshot + card-data overlay +
 * print): energy 8, might 8, power 2, domain ["Fury"], rarity Epic. Cost
 * (131/135.2.e.6): 8 Energy + 2 Fury Power (the card's own Domain).
 *
 * Rule basis:
 *  - 471.1 / 473.2.a — "When I conquer" is a Conquer Effect: a Score ability
 *    that triggers at the Battlefield that Scored, once it is Conquered.
 *  - 383.4.c.2.a — the source must be PRESENT at the Battlefield that Scored
 *    (a Unit that has left cannot evaluate its Trigger Condition, 383.2.c.2).
 *  - 383.4.c.2.b — the ability triggers for the player who CONTROLS the source.
 *  - 403.2 / 403.4 — a target choice is required ("a friendly unit"), so the
 *    ability stays Pending until its controller finalizes it with a legal
 *    target; not enough legal choices removes it from the Chain.
 *  - 143.2.c / 317.2.c — the +8 is a temporary Might modifier that expires in
 *    the Ending Phase ("this turn").
 *
 * `buff` and `triggered-ability` are both in IMPLEMENTED_MECHANICS.
 */
export const InviolusVox: CardDefinition = {
  entityId: "Inviolus Vox::Unit",
  name: "Inviolus Vox",
  cardType: "Unit",
  cost: { energy: 8, powerAmount: 2, powerDomain: "Fury" },
  targets: [],
  requires: ["triggered-ability", "buff"],
  supportNotes: [],
  ruleBasis:
    "unl-027-219; rules 471.1, 473.2.a, 383.4.c.2.a, 383.4.c.2.b, 403.2, 403.4, " +
    "143.2.c, 317.2.c — 'When I conquer, give a friendly unit +8 :rb_might: this turn.'",
  // A Unit is not a spell: its printed text is a static characteristic plus a
  // Triggered Ability. Playing the card runs no effect of its own, so resolve()
  // is a no-op — mirroring Shen and every registered test-only unit.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      targets: [
        {
          description: "a friendly unit",
          countMin: 1,
          countMax: 1,
          // 355.9.a.1 / 403.2: a "unit" is a board object controlled by the
          // ability's controller. findUnit searches base + battlefields +
          // champion and never returns hand/deck/trash, so an off-board card is
          // never a legal choice.
          isValid: (state, instanceId, _chosen, controllerId) => {
            const unit = findUnit(state, instanceId);
            return unit !== undefined
              && isUnitInstance(unit)
              && unit.controllerId === controllerId;
          },
        },
      ],
      ruleBasis:
        '471.1 / 473.2.a / 383.4.c — \'When I conquer, give a friendly unit +8 :rb_might: this turn.\'',
      resolve: (ctx) => {
        // 403.2: the chosen target was recorded on the ChainItem at
        // finalization; the Effect reads it exactly like a spell handler does.
        const targetId = ctx.item.targetInstanceIds[0];
        if (targetId === undefined) {
          throw new Error(
            "Inviolus Vox: conquer ability resolved with no target — finalization is broken",
          );
        }
        // 143.2.c / 317.2.c: +8 Might until end of turn.
        modifyMight(ctx.state, targetId, 8, "untilEndOfTurn", "Inviolus Vox::Unit", ctx.item.instanceId);
        ctx.log(`Inviolus Vox: conquer — give ${targetId} +8 might this turn`);
      },
    },
  ],
};
registerCard(InviolusVox);

// ─── Return-to-Hand Phase 2: first real card batch ───────────

/**
 * "a unit at a battlefield" (Rebuke / Gust / Zaunite Bouncer's "another unit
 * at a battlefield"). A battlefield unit is a Unit physically located at a
 * Battlefield (355.9.a.1); base units and champion-zone cards are excluded by
 * the card text itself, not by a new mechanic.
 */
function isUnitAtBattlefield(state: GameState, instanceId: string): boolean {
  const unit = findUnit(state, instanceId);
  return !!unit && unit.zone === "battlefield" && unit.battlefieldIndex !== undefined;
}

const unitAtBattlefield: TargetSpec = {
  description: "a unit at a battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => isUnitAtBattlefield(state, instanceId),
};

/**
 * "a unit at a battlefield with 3 [M] or less" (Gust).
 *
 * 355.9 / 359.3.e.2: the Might restriction is a targeting requirement, so it
 * is checked BOTH at play time and again at resolution. 143.2.c: the value is
 * the CURRENT effective Might (base + temporary modifiers + attached Gear
 * bonuses), exactly as the rules' own 359.3.e.4 example applies it ("Might is
 * greater than 3" after a buff → no longer legal).
 */
const unitAtBattlefieldMightAtMost3: TargetSpec = {
  description: "a unit at a battlefield with 3 might or less",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => {
    if (!isUnitAtBattlefield(state, instanceId)) return false;
    const unit = findUnit(state, instanceId)!;
    return effectiveMight(state, unit) <= 3;
  },
};

/**
 * "a friendly unit" (Retreat) — a Unit on the BOARD (Base or Battlefield)
 * controlled by the spell's controller. 355.9.a.1: "unit" refers to an object
 * on the Board, so a card sitting in the Champion Zone (a Non-Board zone,
 * 108.3) is not a legal choice; a Champion Unit that has been played is an
 * ordinary board Unit and stays a legal target.
 */
const friendlyUnitOnBoard: TargetSpec = {
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    if (!unit || unit.controllerId !== controllerId) return false;
    return unit.zone === "base"
      || (unit.zone === "battlefield" && unit.battlefieldIndex !== undefined);
  },
};

/** "a gear" (Factory Recall) — any Gear on the board, either player's. */
const anyBoardGear: TargetSpec = {
  description: "a gear",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => findBoardGear(state, instanceId) !== undefined,
};

/**
 * Trigger target for Zaunite Bouncer: "another unit at a battlefield".
 *
 * 355.9.b targeting restriction: "another" excludes the source permanent itself. The exclusion is
 * declared as `excludeSource` (the spec's isValid has no source parameter) and
 * enforced by the trigger engine at finalization and during legal-action
 * enumeration. "A unit" is NOT restricted to the controller's own units, so
 * enemy units at a battlefield are legal choices.
 */
const anotherUnitAtBattlefield: TriggerTargetSpec = {
  description: "another unit at a battlefield",
  countMin: 1,
  countMax: 1,
  excludeSource: true,
  isValid: (state, instanceId) => isUnitAtBattlefield(state, instanceId),
};

/**
 * Rebuke — ogn-172-298 (Origins #172, Common, Chaos).
 * Printed text: "[Action] (Play on your turn or in showdowns.) Return a unit
 * at a battlefield to its owner's hand."
 *
 * Cost (snapshot attributes.energy=2, attributes.power=2, domain ["Chaos"]):
 * 2 Energy + 2 Chaos Power. Rule basis: 159.2.a (Action), 355.9 (targeting:
 * a unit at a battlefield), 359.3.e (mistargeting at resolution), 107.6.f / // RULE-LEGACY-1.1
 * 056.2 (owner routing — the ONE movement primitive does it), 124 (new object
 * in a Non-Board zone), 436.4.b (a returning Unit detaches its Gear).
 */
export const Rebuke: CardDefinition = {
  entityId: "Rebuke::Spell",
  name: "Rebuke",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 2, powerAmount: 2, powerDomain: "Chaos" },
  targets: [unitAtBattlefield],
  requires: ["targeting", "return-to-hand", "power-payment"],
  // 1.5: 435.4.b -> 436.4.b — number migrated; the literal below is frozen (feeds semanticStateHash).
  ruleBasis:
    // RULE-LEGACY-1.1: v1.1 编号（core-20261009 已重编号），原号保留，字符串内容未改。
    "ogn-172-298; rules 159.2.a, 355.9, 359.3.e, 107.6.f/056.2, 124, 435.4.b", // RULE-DELETED-IN-1.5: 待语义复核
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    // 359.3.e.2/359.3.e.5: re-check the targeting requirement at resolution.
    // A target that moved to Base (or left the board) is unaffected.
    if (targetId === undefined || !isUnitAtBattlefield(state, targetId)) {
      ctx.log(`Rebuke: target mistargeted — return instruction ignored (359.3.e.5)`);
      return;
    }
    const unit = findUnit(state, targetId)!;
    const ownerId = unit.ownerId;
    // The ONLY zone-move path: owner routing (107.6.f), 124 reset, 435 detach. // RULE-LEGACY-1.1
    moveCardToZone(state, unit, "hand");
    ctx.log(`Rebuke: returned ${targetId} to owner ${ownerId}'s hand`);
  },
};
registerCard(Rebuke);

/**
 * Gust — ogn-169-298 (Origins #169, Common, Chaos).
 * Printed text: "[Reaction] (Play any time, even before spells and abilities
 * resolve.) Return a unit at a battlefield with 3 [M] or less to its owner's
 * hand."
 *
 * Cost (snapshot attributes.energy=1, attributes.power=null, domain ["Chaos"]):
 * 1 Energy, no Power. Rule basis: 159.2.b (Reaction — legal in Closed States,
 * 338.1.a.2), 355.9 / 143.2.c (Might restriction against CURRENT effective
 * Might), 359.3.e.2/359.3.e.4 (re-check at resolution), 107.6.f/056.2, 124, // RULE-LEGACY-1.1
 * 436.4.b.
 */
export const Gust: CardDefinition = {
  entityId: "Gust::Spell",
  name: "Gust",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 1, powerAmount: 0, powerDomain: "Chaos" },
  targets: [unitAtBattlefieldMightAtMost3],
  requires: ["targeting", "return-to-hand", "reaction"],
  supportNotes: [],
  // 1.5: 435.4.b -> 436.4.b — number migrated; the literal below is frozen (feeds semanticStateHash).
  ruleBasis:
    // RULE-LEGACY-1.1: v1.1 编号（core-20261009 已重编号），原号保留，字符串内容未改。
    "ogn-169-298; rules 159.2.b, 338.1.a.2, 355.9, 143.2.c, 359.3.e.2/359.3.e.4, " +
    "107.6.f/056.2, 124, 435.4.b",

  // 原标记 RULE-DELETED-IN-1.5 = 仅编号过期，语义未变，待复核已清除。
  //   435.4.b -> 436.4.b（Detach；文本逐字相同，number-map renumbered/high）
  //   107.6.f -> 056.2（owner 路由：牌只能进其拥有者的非场区；1.5 已无 107.6.f，056.2 已同串引用） // RULE-LEGACY-1.1
  //   143.2.c：1.5 中 effective Might 定义为 143.2.a.1（"Might" 即 Effective Might）；143.2.c 为 <0 按 0 计
  //   159.2.b / 338.1.a.2 / 355.9 / 359.3.e.2 / 359.3.e.4 / 124 编号 1.5 不变（359.3.e.4 示例即 "3 or less Might"）。
  // 字面串冻结不改（进 semanticStateHash / definitionHash）；行为未改。
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    if (targetId === undefined || !isUnitAtBattlefield(state, targetId)) {
      ctx.log(`Gust: target mistargeted — return instruction ignored (359.3.e.5)`);
      return;
    }
    const unit = findUnit(state, targetId)!;
    // 359.3.e.4's own example: a unit that is no longer ≤ 3 Might is illegal.
    if (effectiveMight(state, unit) > 3) {
      ctx.log(
        `Gust: target mistargeted — effective Might ${effectiveMight(state, unit)} > 3 (359.3.e.4)`,
      );
      return;
    }
    const ownerId = unit.ownerId;
    moveCardToZone(state, unit, "hand");
    ctx.log(`Gust: returned ${targetId} (might ≤ 3) to owner ${ownerId}'s hand`);
  },
};
registerCard(Gust);

/**
 * "a unit from your trash" (Morbid Return) — the CONTROLLER's own trash
 * (108.2: trash is per-player; 355.10.a: a card in the Public trash is
 * targetable). 355.9.a.1: a "unit" in a non-board zone is a Unit CARD, so this
 * deliberately does NOT go through `findUnit` (which only sees board units).
 * Membership is by identity in the controller's trash bucket; the card's
 * owner is irrelevant here (it only routes the card's destination, 107.6.f). // RULE-LEGACY-1.1
 */
function unitInControllerTrash(
  state: GameState,
  instanceId: string,
  controllerId: PlayerId,
): CardInstance | undefined {
  return state.players[controllerId].trash.find(
    (c) => c.instanceId === instanceId && c.cardType === "Unit",
  );
}

const unitFromYourTrash: TargetSpec = {
  description: "a unit from your trash",
  countMin: 1,
  countMax: 1,
  sourceZones: ["trash"],
  isValid: (state, instanceId, _chosen, controllerId) =>
    unitInControllerTrash(state, instanceId, controllerId) !== undefined,
};

/**
 * Morbid Return — ogn-170-298 (Origins #170, Common, Chaos).
 * Printed text: "[Action] (Play on your turn or in showdowns.) Return a unit
 * from your trash to your hand."
 *
 * Cost (snapshot attributes.energy=2, attributes.power=null, domain
 * ["Chaos"]): 2 Energy, no Power. Rule basis: 159.2.a (Action), 355.8 (no
 * legal target → cannot be played), 355.9.a.1 / 355.10.a (a Unit card in the
 * Public trash), 359.3.e (re-check at resolution), 107.6.f / 056.2 (the card // RULE-LEGACY-1.1
 * goes to its OWNER's hand while "your trash" is the CONTROLLER's trash), 124
 * (new object), 359.3.d (the spell itself reaches the trash only after it
 * resolves, so it can never target itself).
 */
export const MorbidReturn: CardDefinition = {
  entityId: "Morbid Return::Spell",
  name: "Morbid Return",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [unitFromYourTrash],
  requires: ["targeting", "return-to-hand"],
  supportNotes: [],
  ruleBasis:
    // RULE-LEGACY-1.1: v1.1 编号（core-20261009 已重编号），原号保留，字符串内容未改。
    "ogn-170-298; rules 159.2.a, 355.8, 355.9.a.1, 355.10.a, 359.3.e, 107.6.f/056.2, 124, 359.3.d",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    // 359.3.e.2/359.3.e.5: the card must STILL be a Unit in the controller's
    // trash; otherwise ignore the instruction (never let moveCardToZone's bare
    // Error for a missing source escape as an engine crash).
    const unit = targetId === undefined
      ? undefined
      : unitInControllerTrash(state, targetId, item.controllerId);
    if (targetId === undefined || unit === undefined) {
      ctx.log(`Morbid Return: target mistargeted — return instruction ignored (359.3.e.5)`);
      return;
    }
    const ownerId = unit.ownerId;
    moveCardToZone(state, unit, "hand");
    ctx.log(`Morbid Return: returned ${targetId} from trash to owner ${ownerId}'s hand`);
  },
};
registerCard(MorbidReturn);

/**
 * Retreat — ogn-104-298 (Origins #104, Uncommon, Mind).
 * Printed text: "[Reaction] (Play any time, even before spells and abilities
 * resolve.) Return a friendly unit to its owner's hand. Its owner channels 1
 * rune exhausted."
 *
 * Cost (snapshot attributes.energy=1, attributes.power=null, domain ["Mind"]):
 * 1 Energy, no Power.
 *
 * Two instructions in printed order. "Its owner" in the second instruction
 * refers to the unit returned by the first one — LINKED instructions
 * (359.3.e.14). Therefore if the first instruction is ignored because the
 * target mistargeted, the channel does not happen either (359.3.e.14.a).
 *
 * The channel is performed for the CARD'S OWNER (ownerId, unchanged by the
 * return), not for the spell's controller; 431.2/431.2.a: "channels 1 rune
 * exhausted" means the rune ENTERS the board exhausted instead of ready.
 *
 * Rule basis: 159.2.b, 338.1.a.2, 355.9, 107.6.f/056.2, 124, 436.4.b, // RULE-DELETED-IN-1.5: 待语义复核 // RULE-LEGACY-1.1
 * 359.3.e.14/359.3.e.14.a, 431.1/431.2/431.2.a/431.3.
 */
export const Retreat: CardDefinition = {
  entityId: "Retreat::Spell",
  name: "Retreat",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 1, powerAmount: 0, powerDomain: "Mind" },
  targets: [friendlyUnitOnBoard],
  requires: [
    "targeting",
    "return-to-hand",
    "channel-rune",
    "sequential-instructions",
    "reaction",
  ],
  supportNotes: [],
  // 1.5: 435.4.b -> 436.4.b — number migrated; the literal below is frozen (feeds semanticStateHash).
  ruleBasis:
    // RULE-LEGACY-1.1: v1.1 编号（core-20261009 已重编号），原号保留，字符串内容未改。
    "ogn-104-298; rules 159.2.b, 338.1.a.2, 355.9, 107.6.f/056.2, 124, 435.4.b, " +
    "359.3.e.14/359.3.e.14.a, 431.1/431.2/431.2.a/431.3",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    // 359.3.e.14: the second instruction references the object of the first
    // one, so the two instructions are LINKED. `returnedOwnerId` is the link:
    // it is only set when the return actually executed.
    let returnedOwnerId: PlayerId | undefined;

    const instructions: Instruction[] = [
      // Instruction 1 — "Return a friendly unit to its owner's hand."
      (s) => {
        const live = targetId !== undefined ? findUnit(s, targetId) : undefined;
        if (!live || live.controllerId !== item.controllerId) {
          ctx.log(`Retreat: target mistargeted — return instruction ignored (359.3.e.5)`);
          return ignored("mistarget");
        }
        const onBoard = live.zone === "base"
          || (live.zone === "battlefield" && live.battlefieldIndex !== undefined);
        if (!onBoard) {
          ctx.log(`Retreat: target mistargeted — return instruction ignored (359.3.e.5)`);
          return ignored("mistarget");
        }
        returnedOwnerId = live.ownerId;
        moveCardToZone(s, live, "hand");
        ctx.log(`Retreat: returned ${targetId} to owner ${live.ownerId}'s hand`);
      },
      // Instruction 2 — "Its owner channels 1 rune exhausted."
      // 359.3.e.14.a: if instruction 1 was ignored, this linked instruction is
      // ignored too. 431.2/431.2.a: the rune ENTERS exhausted (not ready).
      (s, _rng, prev) => {
        if (returnedOwnerId === undefined) {
          ctx.log(`Retreat: return instruction was ignored — linked channel ignored (359.3.e.14.a)`);
          return ignored("linked-predecessor-ignored");
        }
        const channeled = channelRunes(s, returnedOwnerId, 1, { arriveExhausted: true });
        if (channeled.length === 0) {
          ctx.log(`Retreat: owner ${returnedOwnerId} has no rune to channel (431.3)`);
        } else {
          ctx.log(
            `Retreat: owner ${returnedOwnerId} channels 1 rune exhausted (${channeled[0]!.instanceId})`,
          );
        }
      },
    ];

    // 158.1 / 359.3.d: printed order, top to bottom.
    resolveInstructions(state, instructions, ctx.rng, undefined, { linked: [1] });
  },
};
registerCard(Retreat);

/**
 * Factory Recall — sfd-135-221 (Spiritforged #135, Uncommon, Chaos).
 * Printed text: "[Action] (Play on your turn or in showdowns.) Return a gear
 * to its owner's hand."
 *
 * Cost (snapshot attributes.energy=1, attributes.power=null, domain ["Chaos"]):
 * 1 Energy, no Power. Rule basis: 159.2.a (Action), 355.9 ("a gear" = any
 * Gear on the board, either player's, attached or not), 359.3.e (re-check at
 * resolution), 107.6.f/056.2 (owner hand), 124, 435.1 (a Gear returning // RULE-DELETED-IN-1.5: 待语义复核 // RULE-LEGACY-1.1
 * itself detaches from its bearer first).
 */
export const FactoryRecall: CardDefinition = declarativeCard({
  entityId: "Factory Recall::Spell",
  name: "Factory Recall",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 1, powerAmount: 0, powerDomain: "Chaos" },
  targets: [anyBoardGear],
  requires: ["targeting", "return-to-hand"],
  ruleBasis:
    // RULE-LEGACY-1.1: v1.1 编号（core-20261009 已重编号），原号保留，字符串内容未改。
    "sfd-135-221; rules 159.2.a, 355.9, 359.3.e, 107.6.f/056.2, 124, 435.1", // RULE-DELETED-IN-1.5: 待语义复核
}, [{ op: "returnToHand", target: anyBoardGear }]);
registerCard(FactoryRecall);

/**
 * Zaunite Bouncer — ogn-188-298 (Origins #188, Uncommon, Chaos). Unit.
 * Printed text: "When you play me, return another unit at a battlefield to its
 * owner's hand."
 *
 * Data (snapshot + printed card): energy 4, power 2, might 2, domain ["Chaos"],
 * no keywords. Cost (131/135.2.e.6): 4 Energy + 2 Chaos Power. The definition
 * carries cost only — Might/Keywords are card characteristics supplied by the
 * card data (CardInfo) and copied onto the instance, never part of
 * CardDefinition.
 *
 * "When you play me" is a Play Effect (383.4.a / 383.4.a.2): the `played`
 * event is produced after the permanent is on the Board; the ability triggers
 * for the player who played it. The target choice is "another unit at a
 * battlefield" (403.2) — any player's unit, excluding the source (355.9.b).
 *
 * Rule basis: 383.4.a / 383.4.a.2 (played), 403.2/403.4 (choice, insufficient
 * choices), 355.9.b ("another"), 359.3.e (re-check), 107.6.f/056.2 (owner // RULE-LEGACY-1.1
 * routing), 124, 436.4.b.
 */
export const ZauniteBouncer: CardDefinition = {
  entityId: "Zaunite Bouncer::Unit",
  name: "Zaunite Bouncer",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 2, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "return-to-hand", "power-payment"],
  supportNotes: [],
  // 1.5: 435.4.b -> 436.4.b — number migrated; the literal below is frozen (feeds semanticStateHash).
  ruleBasis:
    // RULE-LEGACY-1.1: v1.1 编号（core-20261009 已重编号），原号保留，字符串内容未改。
    "ogn-188-298; rules 383.4.a/383.4.a.2, 403.2/403.4, 355.9.b, 359.3.e, " +
    "107.6.f/056.2, 124, 435.4.b — 'When you play me, return another unit at " +
    "a battlefield to its owner's hand.'",
  // A Unit is not a spell: playing it runs no effect of its own; the printed
  // text is a Triggered Ability (mirrors Shen/Ahri/Inviolus Vox).
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [anotherUnitAtBattlefield],
      ruleBasis:
        "383.4.a / 383.4.a.2 / 403.2 — 'When you play me, return another unit " +
        "at a battlefield to its owner's hand.'",
      resolve: (ctx) => {
        const { state, item } = ctx;
        const targetId = item.targetInstanceIds[0];
        if (targetId === undefined) {
          throw new Error(
            "Zaunite Bouncer: play ability resolved with no target — finalization is broken",
          );
        }
        // 359.3.e.2 / 355.9.b: still another unit at a battlefield?
        if (!isUnitAtBattlefield(state, targetId) || targetId === item.instanceId) {
          ctx.log(`Zaunite Bouncer: target mistargeted — return instruction ignored (359.3.e.5)`);
          return;
        }
        const unit = findUnit(state, targetId)!;
        const ownerId = unit.ownerId;
        moveCardToZone(state, unit, "hand");
        ctx.log(`Zaunite Bouncer: returned another unit ${targetId} to owner ${ownerId}'s hand`);
      },
    },
  ],
};
registerCard(ZauniteBouncer);

// ─── Workstream A: A-class trial (7 production cards) ───────

/**
 * "two friendly units" (Bonds of Strength) — two DISTINCT Units on the Board
 * controlled by the spell's controller. 355.9.a.1: a "unit" is a board object,
 * so hand/deck/trash/champion-zone cards are not legal choices. The engine
 * rejects duplicate targets (355.9) before this predicate sees them twice.
 */
const twoFriendlyUnits: TargetSpec = {
  description: "two friendly units",
  countMin: 2,
  countMax: 2,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    if (!unit || unit.controllerId !== controllerId) return false;
    return unit.zone === "base"
      || (unit.zone === "battlefield" && unit.battlefieldIndex !== undefined);
  },
};

/**
 * Blast of Power — ogs-012-024 (Proving Grounds #012, Common, Order).
 * Printed text: "[Action] (Play on your turn or in showdowns.) Kill a unit at
 * a battlefield."
 *
 * Cost (snapshot attributes.energy=6, attributes.power=1, domain ["Order"]):
 * 6 Energy + 1 Order Power.
 *
 * "Kill" is the unconditional death exit (428): the unit is moved to its
 * owner's Trash regardless of marked damage. It goes through the single
 * killBoardCard path, so the 442 death-replacement window (Guardian Angel)
 * still applies — this is NOT a damage instruction.
 *
 * Rule basis: 159.2.a (Action), 355.9 (a unit at a battlefield), 359.3.e
 * (re-check at resolution), 428 (owner Trash), 442 (death replacement).
 */
export const BlastOfPower: CardDefinition = {
  entityId: "Blast of Power::Spell",
  name: "Blast of Power",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 6, powerAmount: 1, powerDomain: "Order" },
  targets: [unitAtBattlefield],
  requires: ["targeting", "kill", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogs-012-024; rules 159.2.a, 355.9, 359.3.e, 428, 442",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    // 359.3.e.2/359.3.e.5: the target must still be a unit at a battlefield.
    if (targetId === undefined || !isUnitAtBattlefield(state, targetId)) {
      ctx.log(`Blast of Power: target mistargeted — kill instruction ignored (359.3.e.5)`);
      return;
    }
    const unit = findUnit(state, targetId)!;
    const ownerId = unit.ownerId;
    // 428 + 442: single unconditional-kill path (owner Trash; replacement).
    destroyUnitEffect(state, unit.instanceId);
    ctx.log(`Blast of Power: killed ${targetId} (owner ${ownerId}'s trash, rule 428)`);
  },
};
registerCard(BlastOfPower);

/**
 * Cannon Barrage — ogn-127-298 (Origins #127, Common, Body).
 * Printed text: "[Reaction] (Play any time, even before spells and abilities
 * resolve.) Deal 2 to all enemy units in combat."
 *
 * Cost (snapshot attributes.energy=2, attributes.power=1, domain ["Body"]):
 * 2 Energy + 1 Body Power.
 *
 * "Units in combat" are the Units at the Battlefield where the current Combat
 * is ongoing — the engine models that location as `state.activeShowdown`
 * (the Showdown/Combat window, rules 341-348). Units at Base or at another
 * Battlefield are NOT in this combat and are unaffected. The affected set is
 * chosen by the effect (no player target choice, 355.1), so `targets` is empty.
 *
 * Rule basis: 159.2.b (Reaction), 338.1.a.2 (Closed State), 341/348 (Showdown
 * window), 465 (combat at one Battlefield), 418.6.b (spell is the source,
 * controller is responsible), 143.2.b / 323.4 (lethal kill in Cleanup).
 */
export const CannonBarrage: CardDefinition = {
  entityId: "Cannon Barrage::Spell",
  name: "Cannon Barrage",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 2, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  requires: ["damage", "deal-action", "reaction", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-127-298; rules 159.2.b, 338.1.a.2, 341/348, 465, 418.6.b, 143.2.b, 323.4",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const bfIndex = state.activeShowdown?.battlefieldIndex;
    if (bfIndex === undefined) {
      ctx.log(`Cannon Barrage: no combat is ongoing — no unit is in combat`);
      return;
    }
    const bf = state.battlefields[bfIndex]!;
    // Snapshot before dealing damage: the affected set is fixed at resolution.
    const enemies = bf.units.filter((u) => u.controllerId !== item.controllerId);
    if (enemies.length === 0) {
      ctx.log(`Cannon Barrage: no enemy units in combat at battlefield ${bfIndex}`);
      return;
    }
    for (const unit of enemies) {
      dealDamage(state, {
        sourceObjectId: item.entityId,
        sourceType: "spell",
        responsiblePlayerId: item.controllerId,
        targetUnitId: unit.instanceId,
        baseAmount: 2,
        damageProperties: { inCombat: true },
        originatingEffectId: item.entityId,
      });
      ctx.log(
        `Cannon Barrage: deal 2 to ${unit.instanceId} in combat at battlefield ${bfIndex} (damage now ${unit.damage})`,
      );
    }
  },
};
registerCard(CannonBarrage);

/**
 * Bonds of Strength — sfd-151-221 (Spiritforged #151, Common, Order).
 * Printed text: "[Reaction] (Play any time, even before spells and abilities
 * resolve.) [Repeat] 2 Energy (You may pay the additional cost to repeat this
 * spell's effect.) Give two friendly units each +1 Might this turn."
 *
 * Cost (snapshot attributes.energy=2, attributes.power=null, domain ["Order"]):
 * 2 Energy, no Power. Repeat: 2 Energy (820.1.c). // RULE-DELETED-IN-1.5: 待语义复核
 *
 * Two DISTINCT friendly Units are chosen (355.8/355.9). With Repeat paid the
 * timing engine runs this resolve twice (820.1.d), so each chosen unit receives
 * two +1 modifiers for a total of +2 this turn. Both are temporary modifiers
 * that expire in the Ending Phase (317.2.c).
 *
 * Rule basis: 159.2.b (Reaction), 820 (Repeat), 355.8/355.9 (two targets),
 * 359.3.e (re-check at resolution), 143.2.c / 317.2.c (temporary Might).
 */
export const BondsOfStrength: CardDefinition = {
  entityId: "Bonds of Strength::Spell",
  name: "Bonds of Strength",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Order" },
  repeatCost: { energy: 2, powerAmount: 0, powerDomain: "Order" },
  targets: [twoFriendlyUnits],
  requires: ["targeting", "buff", "turn-expiration", "multi-target", "repeat", "reaction"],
  supportNotes: [],
  ruleBasis:
    "sfd-151-221; rules 159.2.b, 820, 355.8/355.9, 359.3.e, 143.2.c, 317.2.c",
  resolve: (ctx) => {
    const { state, item } = ctx;
    for (const targetId of item.targetInstanceIds) {
      const unit = findUnit(state, targetId);
      const onBoard = !!unit && (
        unit.zone === "base"
        || (unit.zone === "battlefield" && unit.battlefieldIndex !== undefined)
      );
      if (!unit || !onBoard || unit.controllerId !== item.controllerId) {
        ctx.log(
          `Bonds of Strength: target ${targetId} mistargeted — +1 instruction ignored (359.3.e.5)`,
        );
        continue;
      }
      modifyMight(state, targetId, 1, "untilEndOfTurn", item.entityId, item.instanceId);
      ctx.log(
        `Bonds of Strength: ${targetId} gets +1 might this turn (effective=${effectiveMight(state, unit)})`,
      );
    }
  },
};
registerCard(BondsOfStrength);

/**
 * Catalyst of Aeons — ogn-138-298 (Origins #138, Uncommon, Body).
 * Printed text: "Channel 2 runes exhausted. If you couldn't channel 2 runes
 * this way, draw 1."
 *
 * Cost (snapshot attributes.energy=4, attributes.power=null, domain ["Body"]):
 * 4 Energy, no Power.
 *
 * 431.1/431.2/431.2.a: "channel 2 runes exhausted" moves up to two runes from
 * the Rune Deck to the Rune Board with the EXHAUSTED status already applied
 * (the shared channelRunes primitive). 431.3: channel as many as possible; the
 * conditional draw is LINKED to that channel action (359.3.e.14) — it executes
 * only when fewer than two runes were channeled "this way".
 *
 * Rule basis: 431.1/431.2/431.2.a/431.3, 359.3.e.14, 315.4-style draw with
 * Burn Out (431).
 */
export const CatalystOfAeons: CardDefinition = {
  entityId: "Catalyst of Aeons::Spell",
  name: "Catalyst of Aeons",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 4, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["channel-rune", "draw", "burnout", "default-timing"],
  supportNotes: [],
  ruleBasis:
    "ogn-138-298; rules 310.1.a, 431.1/431.2/431.2.a/431.3, 359.3.e.14, 431",
  resolve: (ctx) => {
    const { state, item, rng } = ctx;
    const channeled = channelRunes(state, item.controllerId, 2, { arriveExhausted: true });
    ctx.log(
      `Catalyst of Aeons: channeled ${channeled.length} rune(s) exhausted (431.2/431.3)`,
    );
    // 359.3.e.14: the draw is linked to the channel action — only when the
    // controller could not channel two runes this way.
    if (channeled.length < 2) {
      drawCards(state, item.controllerId, 1, rng);
      ctx.log(`Catalyst of Aeons: channeled fewer than 2 — draw 1 (with Burn Out, 431)`);
    }
  },
};
registerCard(CatalystOfAeons);

/**
 * Cull — sfd-134-221 (Spiritforged #134, Uncommon, Chaos). Gear — Equipment.
 * Printed text: "[Equip] Chaos Rune (Chaos Rune: Attach this to a unit you
 * control.)" Might Bonus +1 (card face / gear-batch2 verification).
 *
 * Implemented: play cost 1 Energy (131/356.1), Equip cost 1 Chaos
 * (818.1.c.2), Might Bonus (137/150.2/435.1.d), Attach/Detach (434/435).
 */
export const Cull: CardDefinition = {
  entityId: "Cull::Gear",
  name: "Cull",
  cardType: "Gear",
  cost: { energy: 1, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["gear-attach", "equip-attach", "power-payment"],
  supportNotes: [],
  gear: {
    mightBonus: 1,
    equipCost: { energy: 0, powerAmount: 1, powerDomain: "Chaos" },
  },
  triggeredAbilities: [{
    when: "conquered", appendedToBearer: true,
    ruleBasis: "sfd-134-221; 136.2.c, 383.4.c: when the bearer conquers, play an exhausted Gold.",
    resolve: ({ state, item }) => { playToken(state, { specId: "Gold::exhausted", controllerId: item.controllerId, location: "base" }); },
  }],
  ruleBasis:
    "sfd-134-221; rules 131/356.1, 818.1.c.2, 137/150.2/435.1.d, 434/435, 148.1.a.1/149.1",
  resolve: () => {
    throw new Error(
      "Cull::Gear has no chain-resolve path (gear; equip is an off-chain action in this subset)",
    );
  },
};
registerCard(Cull);

/**
 * Hand Hammer — ven-027-166 (Vendetta #027, Common, Calm). Gear — Equipment.
 * Printed text: "[Equip] Calm Rune (Calm Rune: Attach this to a unit you
 * control.)" Might Bonus +1. Effect Text: "I have +2 [M] while I'm at a
 * battlefield with exactly one other unit you control."
 */
export const HandHammer: CardDefinition = {
  entityId: "Hand Hammer::Gear",
  name: "Hand Hammer",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["gear-attach", "equip-attach", "power-payment"],
  supportNotes: [],
  gear: {
    mightBonus: 1,
    bearerMightAtBattlefield: { otherFriendlyUnits: 1, amount: 2 },
    equipCost: { energy: 0, powerAmount: 1, powerDomain: "Calm" },
  },
  ruleBasis:
    "ven-027-166; rules 136.2.c, 364.3.a, 718.3-4, 818.1.c.2",
  resolve: () => {
    throw new Error(
      "Hand Hammer::Gear has no chain-resolve path (gear; equip is an off-chain action in this subset)",
    );
  },
};
registerCard(HandHammer);

/**
 * Angler Beast — unl-132-219 (Unleashed #132, Uncommon, Chaos). Unit.
 * Printed text: "When you play me, return all units with 2 Might or less to
 * their owners' hands."
 *
 * Cost (snapshot attributes.energy=5, attributes.might=5, attributes.power=1,
 * domain ["Chaos"]): 5 Energy + 1 Chaos Power. Might 5 is card data, not part
 * of the definition.
 *
 * The Play Effect (383.4.a/383.4.a.2) has NO choice: "all units" is the whole
 * affected set, so the ability is auto-finalized (403.2 does not apply). The
 * condition is the CURRENT effective Might (143.2.c: base + modifiers +
 * attached Gear bonuses), not the printed base value. Every qualifying Unit on
 * the Board — both players', at Base or at any Battlefield — is returned to its
 * OWNER's hand through the single moveCardToZone primitive (107.6.f/056.2, // RULE-LEGACY-1.1
 * 124, 436.4.b). The affected set is snapshotted before any move, so a Unit
 * returned earlier cannot change which other Units qualify.
 *
 * Rule basis: 383.4.a/383.4.a.2 (played), 355.9.a.1 (board units), 143.2.c
 * (effective Might ≤ 2), 359.3.e (re-check), 107.6.f/056.2, 124, 436.4.b. // RULE-DELETED-IN-1.5: 待语义复核 // RULE-LEGACY-1.1
 */
export const AnglerBeast: CardDefinition = {
  entityId: "Angler Beast::Unit",
  name: "Angler Beast",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "return-to-hand", "power-payment"],
  supportNotes: [],
  // 1.5: 435.4.b -> 436.4.b — number migrated; the literal below is frozen (feeds semanticStateHash).
  ruleBasis:
    // RULE-LEGACY-1.1: v1.1 编号（core-20261009 已重编号），原号保留，字符串内容未改。
    "unl-132-219; rules 383.4.a/383.4.a.2, 355.9.a.1, 143.2.c, 359.3.e, " +
    "107.6.f/056.2, 124, 435.4.b — 'When you play me, return all units with " +
    "2 Might or less to their owners' hands.'",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "383.4.a / 383.4.a.2 — 'When you play me, return all units with 2 " +
        "Might or less to their owners' hands.'",
      resolve: (ctx) => {
        const { state } = ctx;
        // 355.9.a.1: board Units only (Base + each Battlefield). The Champion
        // Zone is a Non-Board zone (108.3), and Base also stores Gear — filter
        // by cardType so Gear is never mistaken for a Unit (148.2).
        const units: CardInstance[] = [];
        for (const player of state.players) {
          units.push(...player.base.filter((c) => isUnitInstance(c)));
        }
        for (const bf of state.battlefields) units.push(...bf.units);
        // 143.2.c: CURRENT effective Might. Snapshot the qualifying set before
        // moving anything (the returns themselves must not re-shape the set).
        const returning = units.filter((u) => effectiveMight(state, u) <= 2);
        for (const unit of returning) {
          const ownerId = unit.ownerId;
          // 107.6.f/056.2 owner routing, 124 reset, 436.4.b detach. // RULE-DELETED-IN-1.5: 待语义复核 // RULE-LEGACY-1.1
          moveCardToZone(state, unit, "hand");
          ctx.log(
            `Angler Beast: returned ${unit.instanceId} (Might ≤ 2) to owner ${ownerId}'s hand`,
          );
        }
      },
    },
  ],
};
registerCard(AnglerBeast);

// ─── Round 2 — Ready registration batch (6 cards) ───────────

/**
 * A Unit physically on the Board (Base or a Battlefield). 355.9.a.1: "unit"
 * refers to a board object; the Champion Zone is a Non-Board zone (108.3), so
 * a card sitting there is NOT a legal choice.
 */
function isUnitOnBoard(state: GameState, instanceId: string): boolean {
  const unit = findUnit(state, instanceId);
  return !!unit && (
    unit.zone === "base"
    || (unit.zone === "battlefield" && unit.battlefieldIndex !== undefined)
  );
}

/**
 * "another unit" (First Mate's Play Effect) — ANY player's board Unit except
 * the source itself. 355.9.b: "another" excludes the source permanent; the
 * exclusion is enforced by the trigger engine via `excludeSource`, which has
 * no access to the source inside `isValid`.
 */
const anotherUnitOnBoard: TriggerTargetSpec = {
  description: "another unit",
  countMin: 1,
  countMax: 1,
  excludeSource: true,
  isValid: (state, instanceId) => isUnitOnBoard(state, instanceId),
};

/** "a unit" (Upstage Comedy) — any board Unit, controlled by either player. */
const anyUnitOnBoard: TargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => isUnitOnBoard(state, instanceId),
};

/**
 * "an enemy unit at a battlefield" (Last Breath) — a board Unit located at a
 * Battlefield and controlled by a player other than the spell's controller
 * (355.9, 143.2.c applied at resolution).
 */
const enemyUnitAtBattlefield: TargetSpec = {
  description: "an enemy unit at a battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    if (!isUnitAtBattlefield(state, instanceId)) return false;
    const unit = findUnit(state, instanceId)!;
    return unit.controllerId !== controllerId;
  },
};

/**
 * Dropboarder — sfd-072-221 (Spiritforged #072, Uncommon, Mind). Unit.
 * Printed text: "When you play me, if you control two or more gear, ready me."
 *
 * Data (snapshot attributes.energy=4, attributes.power=null, might=4,
 * domains ["Mind"]): 4 Energy, no Power.
 *
 * "When you play me" is a Play Effect (383.4.a/383.4.a.2). The clause "if you
 * control two or more gear" is an additional conditional statement immediately
 * after the Condition, so it is part of the TRIGGER CONDITION (383.2.a.1),
 * not a later instruction: the ability is fulfilled only at the moment the
 * `played` event is processed while its controller controls 2+ Gear.
 *
 * Gear counting (148.2: Gear are not Units): a board Gear physically lives in
 * its CONTROLLER's base array — an ATTACHED Gear stays there too (435.4 only
 * derives its location; it is never mirrored into the bearer's arrays). The
 * count is therefore a scan of the controller's base array, by control (not
 * ownership), including attached Gear.
 *
 * "ready me" is the single ready primitive (416.1). The Unit entered the board
 * exhausted (143.4/359.2.c), so it flips ready; an already-ready source is a
 * no-op (415.1.c). If the source left the board before resolution, the // RULE-DELETED-IN-1.5: 待语义复核
 * self-referential instruction cannot be performed and is ignored (359.3.e.5).
 *
 * Rule basis: 383.4.a/383.4.a.2, 383.2.a.1, 148.2, 435.4, 416.1/415.1.c. // RULE-DELETED-IN-1.5: 待语义复核
 */
export const Dropboarder: CardDefinition = {
  entityId: "Dropboarder::Unit",
  name: "Dropboarder",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "ready"],
  supportNotes: [],
  ruleBasis:
    "sfd-072-221; rules 383.4.a/383.4.a.2, 383.2.a.1, 148.2, 435.4, " +
    "416.1/415.1.c — 'When you play me, if you control two or more gear, ready me.'", // RULE-DELETED-IN-1.5: 待语义复核
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      // 383.2.a.1: "if you control two or more gear" belongs to the Condition.
      condition: (state, source) =>
        friendlyGearCount(state, source.controllerId) >= 2,
      ruleBasis:
        "383.4.a / 383.4.a.2 / 383.2.a.1 — 'When you play me, if you control " +
        "two or more gear, ready me.'",
      resolve: (ctx) => {
        const { state, item } = ctx;
        const self = findUnit(state, item.instanceId);
        if (!self || (self.zone !== "base" && self.zone !== "battlefield")) {
          ctx.log(
            "Dropboarder: source left the board — ready instruction ignored (359.3.e.5)",
          );
          return;
        }
        const wasExhausted = self.exhausted;
        readyUnit(state, self.instanceId);
        ctx.log(
          wasExhausted
            ? "Dropboarder: readied itself (416.1; 2+ gear controlled)"
            : "Dropboarder: already ready — no-op (415.1.c)", // RULE-DELETED-IN-1.5: 待语义复核
        );
      },
    },
  ],
};
registerCard(Dropboarder);

/**
 * First Mate — ogn-132-298 (Origins #132, Common, Body). Unit.
 * Printed text: "When you play me, ready another unit."
 *
 * Data (snapshot attributes.energy=3, attributes.power=null, might=3,
 * domains ["Body"]): 3 Energy, no Power.
 *
 * Play Effect (383.4.a/383.4.a.2) with one choice (403.2): "another unit" is
 * ANY player's board Unit except the source (355.9.b). The choice cannot be
 * made by the engine, so the trigger stays Pending until finalizeTrigger.
 * Resolution re-checks the choice (359.3.e) and runs the ready primitive;
 * an already-ready chosen Unit is a no-op (415.1.c). // RULE-DELETED-IN-1.5: 待语义复核
 *
 * Rule basis: 383.4.a/383.4.a.2, 403.2/403.4, 355.9.b, 359.3.e, 416.1.
 */
export const FirstMate: CardDefinition = {
  entityId: "First Mate::Unit",
  name: "First Mate",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "ready"],
  supportNotes: [],
  ruleBasis:
    "ogn-132-298; rules 383.4.a/383.4.a.2, 403.2/403.4, 355.9.b, 359.3.e, " +
    "416.1 — 'When you play me, ready another unit.'",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [anotherUnitOnBoard],
      ruleBasis:
        "383.4.a / 383.4.a.2 / 403.2 — 'When you play me, ready another unit.'",
      resolve: (ctx) => {
        const { state, item } = ctx;
        const targetId = item.targetInstanceIds[0];
        if (targetId === undefined) {
          throw new Error(
            "First Mate: play ability resolved with no target — finalization is broken",
          );
        }
        if (targetId === item.instanceId || !isUnitOnBoard(state, targetId)) {
          ctx.log(
            "First Mate: target mistargeted — ready instruction ignored (359.3.e.5 / 355.9.b)",
          );
          return;
        }
        const unit = findUnit(state, targetId)!;
        const wasExhausted = unit.exhausted;
        readyUnit(state, targetId);
        ctx.log(
          wasExhausted
            ? `First Mate: readied another unit ${targetId} (416.1)`
            : `First Mate: ${targetId} already ready — no-op (415.1.c)`, // RULE-DELETED-IN-1.5: 待语义复核
        );
      },
    },
  ],
};
registerCard(FirstMate);

/**
 * Last Breath — ogn-260-298 (Origins #260, Epic, Calm/Chaos). Spell.
 * Printed text: "[Action] (Play on your turn or in showdowns.) Ready a
 * friendly unit. It deals damage equal to its Might to an enemy unit at a
 * battlefield."
 *
 * Cost (snapshot attributes.energy=3, attributes.power=2, domains
 * ["Calm","Chaos"]): 3 Energy + 2 Power. [Action] timing (159.2.a).
 *
 * Two LINKED instructions (359.3.e.14): "It" is the friendly unit readied by
 * instruction 1. Instruction 2's damage is equal to that unit's CURRENT
 * effective Might (143.2.c) read at RESOLUTION time, and the unit is the
 * damage source (sourceObjectId) with its controller responsible (417.6.b.3/
 * 417.6.b.4). Lethal damage is applied by the trailing Cleanup (323.4).
 *
 * Link semantics (359.3.e.14.a): if instruction 1 is ignored because the
 * friendly target is illegal/missing, instruction 2 is ignored too. If only
 * the enemy target is illegal, only instruction 2 is ignored.
 *
 * Multi-domain Power: this Calm/Chaos card's [C] component may be paid with
 * either Domain's Power (135.2.e.6.c), declared via `powerDomains`.
 *
 * Rule basis: 159.2.a, 355.9, 359.3.e, 359.3.e.14/359.3.e.14.a, 143.2.c,
 * 417.6.b.3/417.6.b.4, 323.4, 135.2.e.6.c.
 */
export const LastBreath: CardDefinition = {
  entityId: "Last Breath::Spell",
  name: "Last Breath",
  cardType: "Spell",
  timing: ["action"],
  cost: {
    energy: 3,
    powerAmount: 2,
    powerDomain: "Calm",
    powerDomains: ["Calm", "Chaos"],
  },
  targets: [friendlyUnitOnBoard, enemyUnitAtBattlefield],
  requires: [
    "targeting",
    "ready",
    "damage",
    "deal-action",
    "sequential-instructions",
    "power-payment",
  ],
  supportNotes: [],
  ruleBasis:
    "ogn-260-298; rules 159.2.a, 355.9, 359.3.e, 359.3.e.14/359.3.e.14.a, " +
    "143.2.c, 417.6.b.3/417.6.b.4, 323.4, 135.2.e.6.c",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const friendlyId = item.targetInstanceIds[0];
    const enemyId = item.targetInstanceIds[1];

    // 359.3.e.14: "It" in instruction 2 refers to the object readied by
    // instruction 1. `readiedUnitId` is the link: it is set only when
    // instruction 1 actually executed (even if the unit was already ready).
    let readiedUnitId: string | undefined;

    const instructions: Instruction[] = [
      // Instruction 1 — "Ready a friendly unit."
      (s) => {
        const unit = friendlyId !== undefined ? findUnit(s, friendlyId) : undefined;
        const legal = !!unit && (
          unit.zone === "base"
          || (unit.zone === "battlefield" && unit.battlefieldIndex !== undefined)
        ) && unit.controllerId === item.controllerId;
        if (!legal) {
          ctx.log(
            "Last Breath: friendly target mistargeted — ready instruction ignored (359.3.e.5)",
          );
          return ignored("mistarget");
        }
        readiedUnitId = unit!.instanceId;
        readyUnit(s, unit!.instanceId);
        ctx.log(`Last Breath: readied ${unit!.instanceId} (416.1)`);
      },
      // Instruction 2 — "It deals damage equal to its Might to an enemy unit
      // at a battlefield."
      (s, _rng, prev) => {
        if (readiedUnitId === undefined) {
          ctx.log(
            "Last Breath: ready instruction was ignored — linked damage ignored (359.3.e.14.a)",
          );
          return ignored("linked-predecessor-ignored");
        }
        const sourceUnit = findUnit(s, readiedUnitId);
        if (!sourceUnit) {
          ctx.log(
            "Last Breath: readied unit left the board — linked damage ignored (359.3.e.5)",
          );
          return;
        }
        const enemy = enemyId !== undefined ? findUnit(s, enemyId) : undefined;
        const enemyLegal = !!enemy && isUnitAtBattlefield(s, enemyId!) &&
          enemy.controllerId !== item.controllerId;
        if (!enemyLegal) {
          ctx.log(
            "Last Breath: enemy target mistargeted — damage instruction ignored (359.3.e.5)",
          );
          return;
        }
        // 143.2.c: CURRENT effective Might, read at resolution time.
        const amount = effectiveMight(s, sourceUnit);
        dealDamage(s, {
          sourceObjectId: sourceUnit.instanceId,
          sourceType: "unit",
          // 417.6.b.4: the controller of the damage source is responsible.
          responsiblePlayerId: sourceUnit.controllerId,
          targetUnitId: enemy!.instanceId,
          baseAmount: amount,
          damageProperties: { type: "last-breath" },
          originatingEffectId: item.entityId,
        });
        ctx.log(
          `Last Breath: ${sourceUnit.instanceId} deals ${amount} (its Might) to ${enemy!.instanceId}`,
        );
      },
    ];

    // 158.1 / 359.3.d: printed order, top to bottom.
    resolveInstructions(state, instructions, ctx.rng, undefined, { linked: [1] });
  },
};
registerCard(LastBreath);

/**
 * On the Hunt — sfd-204-221 (Spiritforged #204, Epic, Body/Chaos). Spell.
 * Printed text: "Ready your units."
 *
 * Cost (snapshot attributes.energy=1, attributes.power=2, domains
 * ["Body","Chaos"]): 1 Energy + 2 Power. No keyword -> default timing
 * (310.1.a). Multi-domain Power is payable with either Domain (135.2.e.6.c).
 *
 * "your units" is the whole set of board Units CONTROLLED by the spell's
 * controller: Base plus every Battlefield (355.9.a.1). Gear are excluded
 * (148.2) — the Base array stores Units and Gear together. There is no
 * choice (the set is determined by the effect), so `targets` is empty. Each
 * Unit is readied through the one primitive; an already-ready Unit is a no-op
 * (415.1.c). The set is a current-state scan; readying does not change // RULE-DELETED-IN-1.5: 待语义复核
 * membership.
 *
 * Rule basis: 310.1.a, 355.9.a.1, 148.2, 416.1/415.1.c, 135.2.e.6.c. // RULE-DELETED-IN-1.5: 待语义复核
 */
export const OnTheHunt: CardDefinition = {
  entityId: "On the Hunt::Spell",
  name: "On the Hunt",
  cardType: "Spell",
  timing: ["default"],
  cost: {
    energy: 1,
    powerAmount: 2,
    powerDomain: "Body",
    powerDomains: ["Body", "Chaos"],
  },
  targets: [],
  requires: ["ready", "power-payment", "default-timing"],
  supportNotes: [],
  ruleBasis:
    "sfd-204-221; rules 310.1.a, 355.9.a.1, 148.2, 416.1/415.1.c, " +
    "135.2.e.6.c — 'Ready your units.'",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const controlled: CardInstance[] = [];
    // 148.2 + 355.9.a.1: Units only (the base array also holds Gear), Base and
    // every Battlefield, controlled by the spell's controller.
    for (const card of state.players[item.controllerId].base) {
      if (isUnitInstance(card) && card.controllerId === item.controllerId) {
        controlled.push(card);
      }
    }
    for (const bf of state.battlefields) {
      for (const unit of bf.units) {
        if (unit.controllerId === item.controllerId) controlled.push(unit);
      }
    }
    let readied = 0;
    for (const unit of controlled) {
      const wasExhausted = unit.exhausted;
      readyUnit(state, unit.instanceId);
      if (wasExhausted) readied++;
    }
    ctx.log(
      `On the Hunt: readied ${readied} of ${controlled.length} controlled unit(s) (416.1; already ready = no-op)`,
    );
  },
};
registerCard(OnTheHunt);

/**
 * Ride The Wind — ogn-173-298 (Origins #173, Common, Chaos). Spell.
 * Printed text: "[Action] (Play on your turn or in showdowns.) Move a friendly
 * unit and ready it."
 *
 * Cost (snapshot attributes.energy=2, attributes.power=1, domains ["Chaos"]):
 * 2 Energy + 1 Chaos Power. [Action] timing (159.2.a).
 *
 * TWO LINKED instructions (359.3.e.14): "it" is the moved unit. The Move is an
 * EFFECT MOVE through moveUnitByEffect (355.4; it is NOT a Standard Move 144:
 * it does not exhaust the unit and does not require it to be ready). The
 * destination is a Relevant Choice made at play time (355.4) and carried on
 * the ChainItem as `moveDestination` (requiresMoveDestination) — base or a
 * Battlefield. 355.4.a: the destination must not be the unit's current
 * Location; such an impossible choice is not a legal play at all — the
 * enumeration filters it and validatePlaySpellAction rejects it. (A unit that
 * is moved into the chosen Location by a RESPONSE after the choice was made
 * still skips the now-impossible Move, and because the ready is linked to the
 * move it is skipped too — 359.3.e.14.a/355.4.a.)
 *
 * Rule basis: 159.2.a, 355.4/355.4.a, 359.3.e, 359.3.e.14/14.a, 144 (effect
 * vs Standard Move), 416.1, 450, 323.7-323.12 (trailing Cleanup).
 */
export const RideTheWind: CardDefinition = {
  entityId: "Ride The Wind::Spell",
  name: "Ride The Wind",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 2, powerAmount: 1, powerDomain: "Chaos" },
  targets: [friendlyUnitOnBoard],
  requiresMoveDestination: true,
  requires: [
    "move",
    "targeting",
    "forced-move",
    "ready",
    "sequential-instructions",
    "power-payment",
  ],
  supportNotes: [],
  ruleBasis:
    "ogn-173-298; rules 159.2.a, 355.4/355.4.a, 359.3.e, " +
    "359.3.e.14/359.3.e.14.a, 144, 416.1, 450, 323.7-323.12",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    // 359.3.e.14: the ready refers to the moved unit — the link is only set
    // when the move actually executed.
    let movedUnitId: string | undefined;

    const instructions: Instruction[] = [
      // Instruction 1 — "Move a friendly unit …"
      (s) => {
        const unit = targetId !== undefined ? findUnit(s, targetId) : undefined;
        const legal = !!unit && (
          unit.zone === "base"
          || (unit.zone === "battlefield" && unit.battlefieldIndex !== undefined)
        ) && unit.controllerId === item.controllerId;
        if (!legal) {
          ctx.log(
            "Ride The Wind: target mistargeted — move instruction ignored (359.3.e.5)",
          );
          return ignored("mistarget");
        }
        const dest = item.moveDestination;
        if (dest === undefined) {
          ctx.log("Ride The Wind: no destination chosen — move instruction ignored (355.4)");
          return ignored("no-destination");
        }
        // 355.4.a: a Move Destination is never the unit's current Location.
        const sameLocation = dest === "base"
          ? unit!.zone === "base"
          : unit!.zone === "battlefield" && unit!.battlefieldIndex === dest;
        if (sameLocation) {
          ctx.log(
            `Ride The Wind: destination ${dest} is the current Location — move instruction ignored (355.4.a)`,
          );
          return ignored("same-location");
        }
        moveUnitByEffect(s, unit!.instanceId, dest, "effectMove");
        movedUnitId = unit!.instanceId;
        ctx.log(
          `Ride The Wind: moved ${unit!.instanceId} to ${dest === "base" ? "base" : `battlefield ${dest}`} (effect move, 355.4)`,
        );
      },
      // Instruction 2 — "… and ready it."
      (s, _rng, prev) => {
        if (movedUnitId === undefined) {
          ctx.log(
            "Ride The Wind: move instruction was ignored — linked ready ignored (359.3.e.14.a)",
          );
          return ignored("linked-predecessor-ignored");
        }
        readyUnit(s, movedUnitId);
        ctx.log(`Ride The Wind: readied ${movedUnitId} (416.1)`);
      },
    ];

    // 158.1 / 359.3.d: printed order, top to bottom.
    resolveInstructions(state, instructions, ctx.rng, undefined, { linked: [1] });
  },
};
registerCard(RideTheWind);

/**
 * Upstage Comedy — opp-009-219 / unl-009-219 (Unleashed #009, Common, Fury).
 * Spell. Printed text: "[Repeat] 2 Energy (You may pay the additional cost to
 * repeat this spell's effect.) Ready a unit."
 *
 * Cost (snapshot attributes.energy=2, attributes.power=null, domains ["Fury"]):
 * 2 Energy, no Power. [Repeat] 2 Energy (820.1.c). No Action/Reaction keyword // RULE-DELETED-IN-1.5: 待语义复核
 * -> default timing (310.1.a).
 *
 * "Ready a unit" is any board Unit (either player's, 355.9). With Repeat paid
 * the timing engine resolves the effect twice (820.1.d). 820.2.a would require
 * each repetition to make its own choices, including a DIFFERENT target; the
 * playCard action carries them as repeatTargetInstanceIds (copied to
 * ChainItem.repeatTargets) and the timing layer swaps them in per execution.
 * An already-ready target is a no-op on every execution (415.1.c). // RULE-DELETED-IN-1.5: 待语义复核
 *
 * Rule basis: 310.1.a, 820.1.b/820.1.c/820.1.d, 820.2.a, 355.9, 355.1.a, // RULE-DELETED-IN-1.5: 待语义复核
 * 359.3.e, 416.1/415.1.c. // RULE-DELETED-IN-1.5: 待语义复核
 */
export const UpstageComedy: CardDefinition = {
  entityId: "Upstage Comedy::Spell",
  name: "Upstage Comedy",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Fury" },
  repeatCost: { energy: 2, powerAmount: 0, powerDomain: "Fury" },
  targets: [anyUnitOnBoard],
  requires: ["targeting", "ready", "repeat", "default-timing"],
  ruleBasis:
    "opp-009-219/unl-009-219; rules 310.1.a, 820.1.b/820.1.c/820.1.d, 820.2.a, " +
    "355.9, 355.1.a, 359.3.e, 416.1/415.1.c — '[Repeat] 2 Energy. Ready a unit.'", // RULE-DELETED-IN-1.5: 待语义复核
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    if (targetId === undefined || !isUnitOnBoard(state, targetId)) {
      ctx.log("Upstage Comedy: target mistargeted — ready instruction ignored (359.3.e.5)");
      return;
    }
    const unit = findUnit(state, targetId)!;
    const wasExhausted = unit.exhausted;
    readyUnit(state, targetId);
    ctx.log(
      wasExhausted
        ? `Upstage Comedy: readied ${targetId} (416.1${item.repeatPaid ? "; repeat execution" : ""})`
        : `Upstage Comedy: ${targetId} already ready — no-op (415.1.c)`, // RULE-DELETED-IN-1.5: 待语义复核
    );
  },
};
registerCard(UpstageComedy);

// ─── Round 2 — A-class implementation batch ─────────────────
//
// 19 cards are registered below; Firestorm is deliberately NOT registered (see
// the BLOCKED note at the end of this section). Every handler uses only the
// pre-existing primitives: dealDamage (418.6), destroyUnitEffect (428), killGear
// (148.1.a.4), modifyMight (143.2.c), drawCards (315.4/431), channelRunes (430),
// the triggered-ability framework (383.4.a) and the FEPR Repeat model (820).

/** "an enemy unit with 3 might or less" (Sandshifter) — any board location. */
const enemyUnitOnBoard: TargetSpec = {
  description: "an enemy unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    return !!unit && isUnitOnBoard(state, instanceId) && unit.controllerId !== controllerId;
  },
};

/**
 * "When you play me, kill an enemy unit with 3 [M] or less." (Sandshifter)
 *
 * 355.9.b + 143.2.c: the Might limit is a targeting requirement checked
 * against the CURRENT effective Might, both at trigger finalization (403.2)
 * and again at resolution (359.3.e.2/359.3.e.4).
 */
const enemyUnitOnBoardMightAtMost3: TriggerTargetSpec = {
  description: "an enemy unit with 3 might or less",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    if (!unit || !isUnitOnBoard(state, instanceId)) return false;
    if (unit.controllerId === controllerId) return false;
    return effectiveMight(state, unit) <= 3;
  },
};

/**
 * "[Action] Deal N to a unit at a battlefield." (Incinerate / Hextech Ray /
 * Falling Comet.) The three cards differ ONLY in cost and amount.
 *
 * 418.6.a: the spell is the damage source (no other source is specified) and
 * its controller is responsible. 359.3.e.2/359.3.e.5: a target that left the
 * battlefield before resolution is unaffected.
 */
function makeBattlefieldDamageSpell(opts: {
  entityId: string;
  name: string;
  cost: CardDefinition["cost"];
  amount: number;
  ruleBasis: string;
  requires: string[];
}): CardDefinition {
  const { entityId, name, cost, amount, ruleBasis, requires } = opts;
  return {
    entityId,
    name,
    cardType: "Spell",
    timing: ["action"],
    cost,
    targets: [unitAtBattlefield],
    requires,
    supportNotes: [],
    ruleBasis,
    resolve: (ctx) => {
      const { state, item } = ctx;
      const targetId = item.targetInstanceIds[0];
      if (targetId === undefined || !isUnitAtBattlefield(state, targetId)) {
        ctx.log(`${name}: target mistargeted — damage instruction ignored (359.3.e.5)`);
        return;
      }
      dealDamage(state, {
        sourceObjectId: item.entityId,
        sourceType: "spell",
        responsiblePlayerId: item.controllerId,
        targetUnitId: targetId,
        baseAmount: amount,
        damageProperties: {},
        originatingEffectId: item.entityId,
      });
      ctx.log(
        `${name}: deal ${amount} to ${targetId} (damage now ${findUnit(state, targetId)?.damage ?? 0})`,
      );
    },
  };
}

/**
 * Incinerate — ogs-003-024 (Proving Grounds #003, Common, Fury).
 * Printed: "[Action] Deal 2 to a unit at a battlefield." Cost: 2 Energy.
 * Rule basis: 159.2.a, 355.9, 418.6.a, 359.3.e.5, 323.4 (lethal in Cleanup).
 */
export const Incinerate = makeBattlefieldDamageSpell({
  entityId: "Incinerate::Spell",
  name: "Incinerate",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Fury" },
  amount: 2,
  ruleBasis: "ogs-003-024; rules 159.2.a, 355.9, 418.6.a, 359.3.e.5, 323.4",
  requires: ["targeting", "damage", "deal-action"],
});
registerCard(Incinerate);

/**
 * Hextech Ray — ogn-009-298 (Origins #009, Common, Fury).
 * Printed: "[Action] Deal 3 to a unit at a battlefield."
 * Cost: 1 Energy + 1 Fury Power. Same effect shape as Incinerate.
 */
export const HextechRay = makeBattlefieldDamageSpell({
  entityId: "Hextech Ray::Spell",
  name: "Hextech Ray",
  cost: { energy: 1, powerAmount: 1, powerDomain: "Fury" },
  amount: 3,
  ruleBasis: "ogn-009-298; rules 159.2.a, 355.9, 418.6.a, 359.3.e.5, 323.4",
  requires: ["targeting", "damage", "deal-action", "power-payment"],
});
registerCard(HextechRay);

/**
 * Falling Comet — ogn-085-298 (Origins #085, Common, Mind).
 * Printed: "[Action] Deal 6 to a unit at a battlefield." Cost: 5 Energy.
 */
export const FallingComet = makeBattlefieldDamageSpell({
  entityId: "Falling Comet::Spell",
  name: "Falling Comet",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Mind" },
  amount: 6,
  ruleBasis: "ogn-085-298; rules 159.2.a, 355.9, 418.6.a, 359.3.e.5, 323.4",
  requires: ["targeting", "damage", "deal-action"],
});
registerCard(FallingComet);

/**
 * Premonition — sfd-087-221 (Spiritforged #087, Common, Mind).
 * Printed: "[Reaction] Draw 3." Cost: 2 Energy + 3 Mind Power.
 *
 * 315.4 + 431: three sequential draws; each draw may Burn Out independently
 * (drawCards → drawWithBurnOut), never one spliced "draw 3".
 * Rule basis: 159.2.b, 338.1.a.2, 315.4, 431, 163.
 */
export const Premonition: CardDefinition = {
  entityId: "Premonition::Spell",
  name: "Premonition",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 2, powerAmount: 3, powerDomain: "Mind" },
  targets: [],
  requires: ["draw", "burnout", "reaction", "power-payment"],
  supportNotes: [],
  ruleBasis: "sfd-087-221; rules 159.2.b, 338.1.a.2, 315.4, 431, 163",
  resolve: (ctx) => {
    const { state, item, rng } = ctx;
    drawCards(state, item.controllerId, 3, rng);
    ctx.log("Premonition: controller draws 3 (each draw may Burn Out, rule 431)");
  },
};
registerCard(Premonition);

/**
 * Mobilize — ogn-134-298 (Origins #134, Common, Body).
 * Printed: "Channel 1 rune exhausted. If you can't, draw 1." Cost: 2 Energy.
 *
 * 431.1/431.2/431.2.a: the channeled rune ENTERS exhausted (never ready).
 * 431.3: channel as many as possible. The draw is the linked fallback: it runs
 * only when the channel action could not be performed at all ("If you can't"),
 * i.e. the Rune Deck is empty at resolution (359.3.e.14).
 * Rule basis: 310.1.a, 431.1/431.2/431.2.a/431.3, 359.3.e.14, 315.4, 431.
 */
export const Mobilize: CardDefinition = {
  entityId: "Mobilize::Spell",
  name: "Mobilize",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["channel-rune", "draw", "burnout", "default-timing"],
  supportNotes: [],
  ruleBasis:
    "ogn-134-298; rules 310.1.a, 431.1/431.2/431.2.a/431.3, 359.3.e.14, 315.4, 431",
  resolve: (ctx) => {
    const { state, item, rng } = ctx;
    const channeled = channelRunes(state, item.controllerId, 1, {
      arriveExhausted: true,
    });
    if (channeled.length === 0) {
      ctx.log("Mobilize: couldn't channel a rune — draw 1 (431.3)");
      drawCards(state, item.controllerId, 1, rng);
      return;
    }
    ctx.log(
      `Mobilize: channeled ${channeled[0]!.instanceId} exhausted (431.2/431.2.a)`,
    );
  },
};
registerCard(Mobilize);

/**
 * Soul Harvest — unl-159-219 (Unleashed #159, Common, Order).
 * Printed: "Kill a unit at a battlefield with 3 [M] or less."
 * Cost: 2 Energy + 1 Order Power. No keyword → default timing (310.1.a).
 *
 * "Kill" is the unconditional death exit (428), not damage: the unit is moved
 * to its owner's Trash regardless of marked damage. The Might limit is checked
 * against CURRENT effective Might at play time and re-checked at resolution
 * (359.3.e.2/359.3.e.4). "a unit" is any player's unit.
 */
export const SoulHarvest: CardDefinition = {
  entityId: "Soul Harvest::Spell",
  name: "Soul Harvest",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 2, powerAmount: 1, powerDomain: "Order" },
  targets: [unitAtBattlefieldMightAtMost3],
  requires: ["targeting", "kill", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "unl-159-219; rules 310.1.a, 355.9, 143.2.c, 359.3.e.2/359.3.e.4, 428, 442",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId !== undefined ? findUnit(state, targetId) : undefined;
    if (!unit || !isUnitAtBattlefield(state, targetId!)) {
      ctx.log("Soul Harvest: target mistargeted — kill instruction ignored (359.3.e.5)");
      return;
    }
    if (effectiveMight(state, unit) > 3) {
      ctx.log(
        `Soul Harvest: target mistargeted — effective Might ${effectiveMight(state, unit)} > 3 (359.3.e.4)`,
      );
      return;
    }
    const ownerId = unit.ownerId;
    destroyUnitEffect(state, unit.instanceId);
    ctx.log(`Soul Harvest: killed ${targetId} (owner ${ownerId}'s trash, rule 428)`);
  },
};
registerCard(SoulHarvest);

/**
 * Vengeance — ogn-229-298 / opp-229-298 (Origins #229, Rare, Order).
 * Printed: "Kill a unit." Cost: 4 Energy + 2 Order Power.
 *
 * "a unit" is any Unit on the Board (355.9.a.1), at Base or any Battlefield —
 * no location restriction. The Champion Zone is a Non-Board zone (108.3), so
 * a card sitting there is never a legal target.
 */
export const Vengeance: CardDefinition = {
  entityId: "Vengeance::Spell",
  name: "Vengeance",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 4, powerAmount: 2, powerDomain: "Order" },
  targets: [anyUnitOnBoard],
  requires: ["targeting", "kill", "power-payment"],
  supportNotes: [],
  ruleBasis: "ogn-229-298 / opp-229-298; rules 310.1.a, 355.9.a.1, 359.3.e, 428, 442",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    if (targetId === undefined || !isUnitOnBoard(state, targetId)) {
      ctx.log("Vengeance: target mistargeted — kill instruction ignored (359.3.e.5)");
      return;
    }
    const unit = findUnit(state, targetId)!;
    const ownerId = unit.ownerId;
    destroyUnitEffect(state, targetId);
    ctx.log(`Vengeance: killed ${targetId} (owner ${ownerId}'s trash, rule 428)`);
  },
};
registerCard(Vengeance);

/**
 * Back to Back — ogn-206-298 (Origins #206, Uncommon, Order).
 * Printed: "[Reaction] Give two friendly units each +2 [M] this turn."
 * Cost: 3 Energy.
 *
 * Two DISTINCT friendly Units (355.8/355.9; duplicate targets rejected).
 * Same shape as Bonds of Strength, differing only in amount (2 vs 1) and cost.
 * Temporary Might expires in the Ending Phase (143.2.c / 317.2.c).
 */
export const BackToBack: CardDefinition = {
  entityId: "Back to Back::Spell",
  name: "Back to Back",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 3, powerAmount: 0, powerDomain: "Order" },
  targets: [twoFriendlyUnits],
  requires: ["targeting", "buff", "turn-expiration", "multi-target", "reaction"],
  supportNotes: [],
  ruleBasis: "ogn-206-298; rules 159.2.b, 355.8/355.9, 359.3.e, 143.2.c, 317.2.c",
  resolve: (ctx) => {
    const { state, item } = ctx;
    for (const targetId of item.targetInstanceIds) {
      const unit = findUnit(state, targetId);
      const onBoard = !!unit && isUnitOnBoard(state, targetId);
      if (!unit || !onBoard || unit.controllerId !== item.controllerId) {
        ctx.log(
          `Back to Back: target ${targetId} mistargeted — +2 instruction ignored (359.3.e.5)`,
        );
        continue;
      }
      modifyMight(state, targetId, 2, "untilEndOfTurn", item.entityId, item.instanceId);
      ctx.log(
        `Back to Back: ${targetId} gets +2 might this turn (effective=${effectiveMight(state, unit)})`,
      );
    }
  },
};
registerCard(BackToBack);

/**
 * Feral Strength — sfd-034-221 (Spiritforged #034, Common, Calm).
 * Printed: "[Reaction] [Repeat] 2 Energy. Give a unit +2 [M] this turn."
 * Cost: 2 Energy. Repeat: 2 Energy (820.1.c). // RULE-DELETED-IN-1.5: 待语义复核
 *
 * 820.2.a: the additional execution makes its own choice (a DIFFERENT unit, or
 * the same one) via the playCard action's repeatTargetInstanceIds.
 */
export const FeralStrength: CardDefinition = {
  entityId: "Feral Strength::Spell",
  name: "Feral Strength",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Calm" },
  repeatCost: { energy: 2, powerAmount: 0, powerDomain: "Calm" },
  targets: [anyUnitOnBoard],
  requires: [
    "targeting",
    "buff",
    "turn-expiration",
    "temporary-modifier",
    "repeat",
    "reaction",
  ],
  ruleBasis:
    "sfd-034-221; rules 159.2.b, 820.1.b/820.1.c/820.1.d, 820.2.a, 355.9, " +
    "359.3.e, 143.2.c, 317.2.c",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    if (targetId === undefined || !isUnitOnBoard(state, targetId)) {
      ctx.log("Feral Strength: target mistargeted — buff instruction ignored (359.3.e.5)");
      return;
    }
    const unit = findUnit(state, targetId)!;
    modifyMight(state, targetId, 2, "untilEndOfTurn", item.entityId, item.instanceId);
    ctx.log(
      `Feral Strength: ${targetId} gets +2 might this turn (effective=${effectiveMight(state, unit)}${item.repeatPaid ? "; repeat execution" : ""})`,
    );
  },
};
registerCard(FeralStrength);

/**
 * Downstage Dramatics — opp-061-219 / unl-061-219 (Unleashed #061, Common, Mind).
 * Printed: "[Reaction] [Repeat] 2 Energy. Draw 1." Cost: 2 Energy.
 *
 * The effect has NO choices, so paying Repeat is fully correct: the
 * instructions execute once more (820.1.d) and draw a second card. Each draw
 * goes through drawWithBurnOut (315.4/431) independently.
 */
export const DownstageDramatics: CardDefinition = {
  entityId: "Downstage Dramatics::Spell",
  name: "Downstage Dramatics",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Mind" },
  repeatCost: { energy: 2, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["draw", "burnout", "repeat", "reaction"],
  supportNotes: [],
  ruleBasis:
    "opp-061-219 / unl-061-219; rules 159.2.b, 820.1.b/820.1.c/820.1.d, 820.2, 315.4, 431", // RULE-DELETED-IN-1.5: 待语义复核
  resolve: (ctx) => {
    const { state, item, rng } = ctx;
    drawCards(state, item.controllerId, 1, rng);
    ctx.log(
      `Downstage Dramatics: controller draws 1 (with Burn Out, 431${item.repeatPaid ? "; repeat execution" : ""})`,
    );
  },
};
registerCard(DownstageDramatics);

/**
 * Flurry of Blades — ogn-133-298 (Origins #133, Common, Body).
 * Printed: "[Reaction] Deal 1 to all units at battlefields." Cost: 1 Energy.
 *
 * "at battlefields" (plural) is programmatic selection over EVERY Battlefield:
 * there is no player choice, so the spell takes no targets (355.10.d). Units
 * at Base are not at a battlefield and are unaffected. The affected set is
 * snapshotted before any damage is dealt (355.1.a/359.3).
 */
export const FlurryOfBlades: CardDefinition = {
  entityId: "Flurry of Blades::Spell",
  name: "Flurry of Blades",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 1, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["damage", "deal-action", "reaction"],
  supportNotes: [],
  ruleBasis:
    "ogn-133-298; rules 159.2.b, 338.1.a.2, 355.10.d, 418.6.a, 143.2.b, 323.4",
  resolve: (ctx) => {
    const { state, item } = ctx;
    // Snapshot the affected set BEFORE dealing damage (the set is fixed at
    // resolution; no Unit is added or removed by marking damage).
    const units: CardInstance[] = [];
    // 355.9.a.3: a face-down card is not a Unit, so it is not dealt to.
    for (const bf of state.battlefields) {
      units.push(...bf.units.filter((unit) => isUnitInstance(unit) && !unit.hidden));
    }
    // 715.1: one Deal action per Unit; lethal Units die together after all are marked.
    dealDamageEach(state, units.map((unit) => unit.instanceId), {
      sourceObjectId: item.entityId,
      sourceType: "spell",
      responsiblePlayerId: item.controllerId,
      baseAmount: 1,
      damageProperties: {},
      originatingEffectId: item.entityId,
    });
    for (const unit of units) {
      ctx.log(
        `Flurry of Blades: deal 1 to ${unit.instanceId} at battlefield ${unit.battlefieldIndex} (damage now ${unit.damage})`,
      );
    }
    if (units.length === 0) {
      ctx.log("Flurry of Blades: no units at any battlefield — nothing to affect");
    }
  },
};
registerCard(FlurryOfBlades);

/**
 * The Ruination — unl-180-219 (Unleashed #180, Epic, Order).
 * Printed: "Kill all units." Cost: 9 Energy + 3 Order Power.
 *
 * "all units" is programmatic selection (355.10.d): both players, Base and
 * every Battlefield, no choice. The set is snapshotted before the first kill
 * (Angler Beast precedent) and each Unit dies through the single unconditional
 * death exit (428), so 436.4.b Gear detach and the 442 replacement window apply.
 * Gear are not Units (148.2) and are untouched.
 */
export const TheRuination: CardDefinition = {
  entityId: "The Ruination::Spell",
  name: "The Ruination",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 9, powerAmount: 3, powerDomain: "Order" },
  targets: [],
  requires: ["kill", "power-payment"],
  supportNotes: [],
  // 1.5: 435.4.b -> 436.4.b — number migrated; the literal below is frozen (feeds semanticStateHash).
  ruleBasis:
    "unl-180-219; rules 310.1.a, 355.10.d, 355.9.a.1, 148.2, 428, 435.4.b, 442", // RULE-DELETED-IN-1.5: 待语义复核
  resolve: (ctx) => {
    const { state } = ctx;
    const units = allBoardUnits(state);
    withDeathBatch(state, () => killSimultaneousUnits(state, units, "effect-kill"));
    for (const unit of units) {
      const ownerId = unit.ownerId;
      ctx.log(`The Ruination: killed ${unit.instanceId} (owner ${ownerId}'s trash, rule 428)`);
    }
    ctx.log(`The Ruination: killed ${units.length} unit(s); gear unaffected (148.2)`);
  },
};
registerCard(TheRuination);

/**
 * Thermo Beam — ogn-022-298 (Origins #022, Rare, Fury).
 * Printed: "[Action] Kill all gear." Cost: 5 Energy + 2 Fury Power.
 *
 * The printed verb is "Kill", and gear.ts already owns that exact death exit:
 * killGear (148.1.a.4) detaches an attached Gear (435) and moves it to its
 * owner's Trash. No new destroyGearEffect is invented. The set is snapshotted
 * before the first kill. Bearers are not affected (148.2: Gear are not Units).
 */
export const ThermoBeam: CardDefinition = {
  entityId: "Thermo Beam::Spell",
  name: "Thermo Beam",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 5, powerAmount: 2, powerDomain: "Fury" },
  targets: [],
  requires: ["kill", "gear-attach", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-022-298; rules 159.2.a, 355.10.d, 148.1.a.4, 148.2, 435, 428",
  resolve: (ctx) => {
    const { state } = ctx;
    const gears = boardGears(state);
    // Snapshot first: detaching an attached Gear writes its location fields.
    for (const gear of gears) {
      const ownerId = gear.ownerId;
      killGear(state, gear, "thermo-beam");
      ctx.log(`Thermo Beam: killed gear ${gear.instanceId} (owner ${ownerId}'s trash, 148.1.a.4)`);
    }
    ctx.log(`Thermo Beam: killed ${gears.length} gear; units unaffected (148.2)`);
  },
};
registerCard(ThermoBeam);

/**
 * Cloud Drake — ven-048-166 (Vendetta #048, Uncommon, Mind). Unit.
 * Printed: "When you play me, draw 1." Data: 6 Energy, Might 5, no Power.
 *
 * A choice-free Play Effect (383.4.a/383.4.a.2) → auto-finalized onto the
 * Chain; the draw runs at resolution through drawWithBurnOut (315.4/431).
 */
export const CloudDrake: CardDefinition = {
  entityId: "Cloud Drake::Unit",
  name: "Cloud Drake",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "draw", "burnout"],
  supportNotes: [],
  ruleBasis:
    "ven-048-166; rules 383.4.a/383.4.a.2, 340.1, 315.4, 431 — 'When you play me, draw 1.'",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis: "383.4.a / 383.4.a.2 — 'When you play me, draw 1.'",
      resolve: (ctx) => {
        const { state, item, rng } = ctx;
        drawCards(state, item.controllerId, 1, rng);
        ctx.log("Cloud Drake: controller draws 1 (with Burn Out, 431)");
      },
    },
  ],
};
registerCard(CloudDrake);

/**
 * Shared Play Effect handler for "When you play me, give a unit +N [M] this
 * turn." (Field Musicians +3, Whiteflame Protector +8).
 *
 * "a unit" is any board Unit, either player's (355.9.a.1). The choice is made
 * when the trigger is finalized (403.2), and the target is re-checked at
 * resolution (359.3.e.5). The buff is a temporary modifier (143.2.c) that
 * expires in the Ending Phase (317.2.c).
 */
function makePlayedMightBuffUnit(opts: {
  entityId: string;
  name: string;
  cost: CardDefinition["cost"];
  amount: number;
  ruleBasis: string;
}): CardDefinition {
  const { entityId, name, cost, amount, ruleBasis } = opts;
  return {
    entityId,
    name,
    cardType: "Unit",
    cost,
    targets: [],
    requires: ["triggered-ability", "buff", "turn-expiration", "temporary-modifier"],
    supportNotes: [],
    ruleBasis,
    resolve: () => {},
    triggeredAbilities: [
      {
        when: "played",
        targets: [anyUnitOnBoard],
        ruleBasis:
          `383.4.a / 383.4.a.2 / 403.2 — 'When you play me, give a unit +${amount} might this turn.'`,
        resolve: (ctx) => {
          const { state, item } = ctx;
          const targetId = item.targetInstanceIds[0];
          if (targetId === undefined) {
            throw new Error(
              `${name}: play ability resolved with no target — finalization is broken`,
            );
          }
          if (!isUnitOnBoard(state, targetId)) {
            ctx.log(`${name}: target mistargeted — buff instruction ignored (359.3.e.5)`);
            return;
          }
          const unit = findUnit(state, targetId)!;
          modifyMight(state, targetId, amount, "untilEndOfTurn", entityId, item.instanceId);
          ctx.log(
            `${name}: ${targetId} gets +${amount} might this turn (effective=${effectiveMight(state, unit)})`,
          );
        },
      },
    ],
  };
}

/**
 * Field Musicians — ven-026-166 (Vendetta #026, Common, Calm). Unit.
 * Printed: "When you play me, give a unit +3 [M] this turn."
 * Data: 4 Energy, Might 3, no Power.
 */
export const FieldMusicians = makePlayedMightBuffUnit({
  entityId: "Field Musicians::Unit",
  name: "Field Musicians",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Calm" },
  amount: 3,
  ruleBasis:
    "ven-026-166; rules 383.4.a/383.4.a.2, 403.2, 355.9, 359.3.e, 143.2.c, 317.2.c",
});
registerCard(FieldMusicians);

/**
 * Whiteflame Protector — ogn-082-298 (Origins #082, Epic, Calm). Unit.
 * Printed: "When you play me, give a unit +8 [M] this turn."
 * Data: 8 Energy + 2 Calm Power, Might 8.
 */
export const WhiteflameProtector = makePlayedMightBuffUnit({
  entityId: "Whiteflame Protector::Unit",
  name: "Whiteflame Protector",
  cost: { energy: 8, powerAmount: 2, powerDomain: "Calm" },
  amount: 8,
  ruleBasis:
    "ogn-082-298; rules 383.4.a/383.4.a.2, 403.2, 355.9, 359.3.e, 143.2.c, 317.2.c",
});
registerCard(WhiteflameProtector);

/**
 * Riptide Rex — ogn-092-298 / opp-092-298 (Origins #092, Rare, Mind). Unit.
 * Printed: "When you play me, deal 6 to an enemy unit at a battlefield."
 * Data: 6 Energy + 2 Mind Power, Might 6.
 *
 * 418.6.a/417.6.b.2.a: the printed text names no other source, and 417.6.b.2.a
 * says the damage is dealt by the Ability IN ADDITION TO the Spell or Unit that
 * created it (cf. Iron Ballista: "dealt both by a gear and by an ability"). So
 * the full rules answer is BOTH the Ability and Riptide Rex itself.
 * DealAction (effects.ts) carries a SINGLE source, so this handler records the
 * ability as that single source — an existing modeling limitation (registered
 * as R3), NOT a rules conclusion. The controller is responsible (417.6.b.4).
 * Lethal damage is applied by the trailing Cleanup (323.4). The target is
 * re-checked at resolution (359.3.e.2/359.3.e.5).
 */
export const RiptideRex: CardDefinition = {
  entityId: "Riptide Rex::Unit",
  name: "Riptide Rex",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 2, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "damage", "deal-action", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-092-298 / opp-092-298; rules 383.4.a/383.4.a.2, 403.2, 355.9, " +
    "359.3.e, 418.6.a, 417.6.b.2.a, 417.6.b.4, 143.2.b, 323.4",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [enemyUnitAtBattlefield],
      ruleBasis:
        "383.4.a / 383.4.a.2 / 403.2 — 'When you play me, deal 6 to an enemy unit at a battlefield.'",
      resolve: (ctx) => {
        const { state, item } = ctx;
        const targetId = item.targetInstanceIds[0];
        if (targetId === undefined) {
          throw new Error(
            "Riptide Rex: play ability resolved with no target — finalization is broken",
          );
        }
        const enemy = findUnit(state, targetId);
        const legal = !!enemy && isUnitAtBattlefield(state, targetId) &&
          enemy.controllerId !== item.controllerId;
        if (!legal) {
          ctx.log("Riptide Rex: target mistargeted — damage instruction ignored (359.3.e.5)");
          return;
        }
        dealDamage(state, {
          sourceObjectId: `${item.instanceId}#ability${item.triggerAbilityIndex ?? 0}`,
          sourceType: "ability",
          responsiblePlayerId: item.controllerId,
          targetUnitId: targetId,
          baseAmount: 6,
          damageProperties: {},
          originatingEffectId: item.entityId,
        });
        ctx.log(
          `Riptide Rex: deal 6 to ${targetId} (source=ability, responsible=${item.controllerId}) — damage now ${enemy!.damage}`,
        );
      },
    },
  ],
};
registerCard(RiptideRex);

/**
 * Sandshifter — sfd-158-221 (Spiritforged #158, Rare, Order). Unit.
 * Printed: "When you play me, kill an enemy unit with 3 [M] or less."
 * Data: 5 Energy + 2 Order Power, Might 6.
 *
 * Note the printed text has NO location restriction (unlike Soul Harvest):
 * any enemy Unit on the Board is a legal choice. The Might limit uses CURRENT
 * effective Might (143.2.c), checked when the ability is finalized (403.2) and
 * again at resolution (359.3.e.2/359.3.e.4). "Kill" = unconditional death (428).
 */
export const Sandshifter: CardDefinition = {
  entityId: "Sandshifter::Unit",
  name: "Sandshifter",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 2, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "kill", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "sfd-158-221; rules 383.4.a/383.4.a.2, 403.2, 355.9, 143.2.c, " +
    "359.3.e.2/359.3.e.4, 428, 442",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [enemyUnitOnBoardMightAtMost3],
      ruleBasis:
        "383.4.a / 383.4.a.2 / 403.2 — 'When you play me, kill an enemy unit with 3 might or less.'",
      resolve: (ctx) => {
        const { state, item } = ctx;
        const targetId = item.targetInstanceIds[0];
        if (targetId === undefined) {
          throw new Error(
            "Sandshifter: play ability resolved with no target — finalization is broken",
          );
        }
        const enemy = findUnit(state, targetId);
        const legal = !!enemy && isUnitOnBoard(state, targetId) &&
          enemy.controllerId !== item.controllerId;
        if (!legal) {
          ctx.log("Sandshifter: target mistargeted — kill instruction ignored (359.3.e.5)");
          return;
        }
        if (effectiveMight(state, enemy!) > 3) {
          ctx.log(
            `Sandshifter: target mistargeted — effective Might ${effectiveMight(state, enemy!)} > 3 (359.3.e.4)`,
          );
          return;
        }
        const ownerId = enemy!.ownerId;
        destroyUnitEffect(state, targetId);
        ctx.log(`Sandshifter: killed ${targetId} (owner ${ownerId}'s trash, rule 428)`);
      },
    },
  ],
};
registerCard(Sandshifter);

/**
 * Harnessed Dragon — ogn-234-298 (Origins #234, Rare, Order). Unit.
 * Printed: "When you play me, kill an enemy unit."
 * Data: 8 Energy + 2 Order Power, Might 6.
 *
 * "an enemy unit" is any enemy Unit on the Board (Base or any Battlefield;
 * 355.9.a.1). "Kill" is the unconditional death exit (428). The target is
 * re-checked at resolution (359.3.e.5).
 */
export const HarnessedDragon: CardDefinition = {
  entityId: "Harnessed Dragon::Unit",
  name: "Harnessed Dragon",
  cardType: "Unit",
  cost: { energy: 8, powerAmount: 2, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "kill", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-234-298; rules 383.4.a/383.4.a.2, 403.2, 355.9.a.1, 359.3.e, 428, 442",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [enemyUnitOnBoard],
      ruleBasis:
        "383.4.a / 383.4.a.2 / 403.2 — 'When you play me, kill an enemy unit.'",
      resolve: (ctx) => {
        const { state, item } = ctx;
        const targetId = item.targetInstanceIds[0];
        if (targetId === undefined) {
          throw new Error(
            "Harnessed Dragon: play ability resolved with no target — finalization is broken",
          );
        }
        const enemy = findUnit(state, targetId);
        const legal = !!enemy && isUnitOnBoard(state, targetId) &&
          enemy.controllerId !== item.controllerId;
        if (!legal) {
          ctx.log("Harnessed Dragon: target mistargeted — kill instruction ignored (359.3.e.5)");
          return;
        }
        const ownerId = enemy!.ownerId;
        destroyUnitEffect(state, targetId);
        ctx.log(`Harnessed Dragon: killed ${targetId} (owner ${ownerId}'s trash, rule 428)`);
      },
    },
  ],
};
registerCard(HarnessedDragon);

/**
 * Firestorm — ogs-002-024 (Proving Grounds #002, Uncommon, Fury).
 * Printed text: "Deal 3 to all enemy units at a battlefield."
 *
 * Cost (pinned snapshot attributes.energy=6, attributes.power=1, domain=Fury):
 * 6 Energy + 1 Fury Power. No [Action]/[Reaction] keyword → default timing
 * (310.1.a: the controller's own Main Phase in a Neutral Open State).
 *
 * "at a battlefield" is a Relevant Choice of ONE Battlefield (355.10.d; its
 * own example is "Kill all units at a battlefield" targets a battlefield).
 * The chosen index travels in ChainItem.battlefieldChoice — a Location choice,
 * never mixed into targetInstanceIds (which stay empty: the spell has no Card
 * target). An EMPTY battlefield is a legal choice; the instruction then does
 * as much as possible (055) and deals no damage.
 *
 * Resolution (418.6.a/b): the spell is the damage source and its controller is
 * responsible. The affected set is snapshotted first, then each ENEMY unit at
 * that battlefield is dealt 3. Only that battlefield is affected: friendly
 * units there and units at other battlefields (or base) are untouched. Lethal
 * damage is turned into a kill by the trailing Cleanup (323.4).
 *
 * Rule basis: ogs-002-024; rules 310.1.a, 355.10.d, 418.6.a/418.6.b, 143.2.b,
 * 414.1, 055, 359.3, 323.4.
 */
export const Firestorm: CardDefinition = {
  entityId: "Firestorm::Spell",
  name: "Firestorm",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 6, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requiresBattlefieldChoice: true,
  requires: ["battlefield-choice", "damage", "deal-action", "power-payment", "default-timing"],
  supportNotes: [],
  ruleBasis: "ogs-002-024; rules 310.1.a, 355.10.d, 418.6.a/418.6.b, 143.2.b, 414.1, 055, 359.3, 323.4",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const chosen = item.battlefieldChoice;
    const battlefield = chosen !== undefined ? state.battlefields[chosen] : undefined;
    if (battlefield === undefined) {
      ctx.log(
        `Firestorm: no valid battlefield choice (${String(chosen)}) — damage instruction ignored (355.10.d)`,
      );
      return;
    }

    // Snapshot the affected set BEFORE dealing any damage, then damage each
    // enemy unit at the chosen battlefield only.
    const enemyIds = battlefield.units
      .filter((unit) => unit.controllerId !== item.controllerId)
      .map((unit) => unit.instanceId);

    if (enemyIds.length === 0) {
      ctx.log(
        `Firestorm: no enemy units at battlefield ${chosen} — instruction does nothing (055)`,
      );
      return;
    }

    for (const targetId of enemyIds) {
      const unit = findUnit(state, targetId);
      // 359.3.e: a unit that left the chosen battlefield before this
      // instruction is no longer in the affected set.
      if (!unit || unit.zone !== "battlefield" || unit.battlefieldIndex !== chosen) continue;
      dealDamage(state, {
        sourceObjectId: item.entityId,
        sourceType: "spell",
        responsiblePlayerId: item.controllerId,
        targetUnitId: targetId,
        baseAmount: 3,
        damageProperties: {},
        originatingEffectId: item.entityId,
      });
      ctx.log(
        `Firestorm: deal 3 to ${targetId} at battlefield ${chosen} (damage now ${findUnit(state, targetId)?.damage ?? 0})`,
      );
    }
  },
};
registerCard(Firestorm);

/**
 * "a friendly unit at a battlefield" (Against the Odds). 355.9.a.1: a Unit
 * means a board object; the printed location restriction is a targeting
 * requirement and is re-checked at resolution (359.3.e.2/359.3.e.4).
 */
const friendlyUnitAtBattlefield: TargetSpec = {
  description: "a friendly unit at a battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) =>
    isUnitAtBattlefield(state, instanceId) &&
    findUnit(state, instanceId)!.controllerId === controllerId,
};

// ─── Round 5 Stream A: Assault + For-Each ─────────────────────

/**
 * Daring Poro — opp-210-298 (Origins promo #210, Promo, Order). Unit.
 * Printed text: "[Assault] (+1 [M] while I'm an attacker.)"
 * Data: 2 Energy, Might 2, no Power.
 *
 * The whole printed card face is the Assault keyword: 807.1.b.3 (omitted X =
 * 1), 807.1.c (while attacker +1 Might). No other clause — FULLY supported.
 * The keyword itself is a characteristic supplied by CardInfo at game
 * creation; effectiveMight() is the single place that applies it.
 */
export const DaringPoro: CardDefinition = {
  entityId: "Daring Poro::Unit",
  name: "Daring Poro",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["assault"],
  supportNotes: [],
  ruleBasis: "opp-210-298; rules 807.1.b.3, 807.1.c, 807.1.d",
  resolve: () => {},
};
registerCard(DaringPoro);

/**
 * Laurent Duelist — opp-156-221 (Origins promo #156, Promo, Order). Unit.
 * Printed text: "[Assault 2] (+2 [M] while I'm an attacker.)"
 * Data: 4 Energy, Might 3, no Power.
 *
 * No other clause — FULLY supported (807.1.b.1/b.2/b.3, 807.1.c).
 */
export const LaurentDuelist: CardDefinition = {
  entityId: "Laurent Duelist::Unit",
  name: "Laurent Duelist",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["assault"],
  supportNotes: [],
  ruleBasis: "opp-156-221; rules 807.1.b.1/807.1.b.2/807.1.b.3, 807.1.c",
  resolve: () => {},
};
registerCard(LaurentDuelist);

/**
 * Petty Officer — ogn-215-298 (Origins #215, Common, Order). Unit.
 * Printed text: "[Assault] (+1 [M] while I'm an attacker.)"
 * Data: 5 Energy, Might 5, no Power.
 *
 * No other clause — FULLY supported (807.1.b.3, 807.1.c). It is also the
 * rules' own stacking example target for Cleave (807.2: Assault 1 + 3 = 4).
 */
export const PettyOfficer: CardDefinition = {
  entityId: "Petty Officer::Unit",
  name: "Petty Officer",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["assault"],
  supportNotes: [],
  ruleBasis: "ogn-215-298; rules 807.1.b.3, 807.1.c, 807.2",
  resolve: () => {},
};
registerCard(PettyOfficer);

/**
 * Cleave — ogn-004-298 (Origins #004, Common, Fury). Spell.
 * Printed text: "[Action] (Play on your turn or in showdowns.) Give a unit
 * [Assault 3] this turn. (+3 [M] while it's an attacker.)"
 * Data: 1 Energy, no Power.
 *
 * The grant is a temporary Assault modifier expiring at 317.2.c; it stacks
 * additively with any printed/granted Assault (807.2). FULLY supported.
 */
export const Cleave: CardDefinition = {
  entityId: "Cleave::Spell",
  name: "Cleave",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 1, powerAmount: 0, powerDomain: "Fury" },
  targets: [anyUnit],
  requires: ["targeting", "assault", "temporary-modifier", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "ogn-004-298; rules 159.2.a, 355.9, 359.3.e, 801.3.a.2, 807.2, 317.2.c",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    if (targetId === undefined || !isBoardUnit(state, targetId)) {
      ctx.log("Cleave: target mistargeted — Assault grant ignored (359.3.e.5)");
      return;
    }
    grantAssault(state, targetId, 3, "untilEndOfTurn", "Cleave::Spell", item.instanceId);
    ctx.log(
      `Cleave: ${targetId} gains Assault 3 this turn (Assault Value now ${assaultValue(state, findUnit(state, targetId)!)})`,
    );
  },
};
registerCard(Cleave);

/**
 * Blood Rush — sfd-003-221 (Spiritforged #003, Common, Fury). Spell.
 * Printed text: "[Action] (Play on your turn or in showdowns.) [Repeat] [1]
 * (You may pay the additional cost to repeat this spell's effect.) Give a
 * unit [Assault 2]."
 * Data: 1 Energy, no Power.
 *
 * No duration is printed, so the grant lasts as long as the Unit remains on
 * the Board / in its current Non-Board Zone (801.3.a.3) — NOT "this turn".
 * Repeat executes the instruction a second time on a possibly different
 * target (820.2.a); each grant stacks independently (807.2). FULLY supported.
 */
export const BloodRush: CardDefinition = {
  entityId: "Blood Rush::Spell",
  name: "Blood Rush",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 1, powerAmount: 0, powerDomain: "Fury" },
  repeatCost: { energy: 1, powerAmount: 0, powerDomain: "Fury" },
  targets: [anyUnit],
  requires: ["targeting", "assault", "repeat"],
  supportNotes: [],
  ruleBasis:
    "sfd-003-221; rules 159.2.a, 355.9, 359.3.e, 801.3.a.2/801.3.a.3, 807.2, 820.1.d/820.2.a",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    if (targetId === undefined || !isBoardUnit(state, targetId)) {
      ctx.log("Blood Rush: target mistargeted — Assault grant ignored (359.3.e.5)");
      return;
    }
    grantAssault(state, targetId, 2, "whileOnBoard", "Blood Rush::Spell", item.instanceId);
    ctx.log(
      `Blood Rush: ${targetId} gains Assault 2 (Assault Value now ${assaultValue(state, findUnit(state, targetId)!)})`,
    );
  },
};
registerCard(BloodRush);

/**
 * Immortal Phoenix — ogn-037-298 (Origins #037, Epic, Fury). Unit.
 * Printed text: "[Assault 2] (+2 [M] while I'm an attacker.) When you kill a
 * unit with a spell, you may pay [1][C] to play me from your trash."
 * Data: 3 Energy + 1 Fury Power, Might 3.
 *
 */
import { UNIT_DIED_TRIGGER_WHEN } from "./triggers.js";
import { trashSourceInstance } from "./trash-source.js";
import { offerZonePlay } from "./reveal-play.js";

export const ImmortalPhoenix: CardDefinition = {
  entityId: "Immortal Phoenix::Unit",
  name: "Immortal Phoenix",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requires: ["assault"],
  supportNotes: [],
  triggeredAbilities: [{ when: UNIT_DIED_TRIGGER_WHEN, sourceZone: "trash", ruleBasis: "core-20261009: 383.2, 429.5, 420.3",
    condition: (_state, source, event) => event?.kind === "unitDied" && event.killingSpellController === source.ownerId,
    resolve: ({ state, item }) => {
      if (item.revealPlayAnswer) return;
      const source = trashSourceInstance(state, item.controllerId, item.instanceId, item.triggerSourceObjectKey);
      if (source) offerZonePlay(state, item, { from: "trash", destination: "ordinary",
        alternateCost: { energy: 1, powerAmount: 1, powerDomain: "Fury" } }, [source], { optional: true });
    },
  }],
  ruleBasis:
    "core-20261009: ogn-037-298 / 807, 383.2, 429.5, 420.3.",
  resolve: () => {},
};
registerCard(ImmortalPhoenix);

/**
 * Lucian - Gunslinger — sfd-028-221 (Spiritforged #028, Epic, Fury; Champion). Unit.
 * Printed text: "[Assault] (+1 [M] while I'm an attacker.) When I attack,
 * deal damage equal to my [Assault] to an enemy unit here."
 * Data: 3 Energy, Might 2, no Power.
 *
 * IMPLEMENTED: [Assault] static (807) and (Batch J) the "When I attack" trigger
 * dealing damage equal to my current [Assault] to an enemy unit here
 * (cards-r85-batch-j.ts; assaultValue() — 807.3).
 */
export const LucianGunslinger: CardDefinition = {
  entityId: "Lucian Gunslinger::Unit",
  name: "Lucian Gunslinger",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["assault", "triggered-ability", "targeting", "damage", "deal-action"],
  supportNotes: [],
  ruleBasis:
    "sfd-028-221; rules 807.1.b.3, 807.1.c, 807.3; core-20261009: 'When I attack, " +
    "deal damage equal to my [Assault] to an enemy unit here.' — 383.4.e.2 (attacked), " +
    "355.10.a (here), 807.3 (current Assault Value), 143.2.b (damage).",
  resolve: () => {},
  triggeredAbilities: [LUCIAN_GUNSLINGER_ATTACK_ABILITY],
};
registerCard(LucianGunslinger);

/**
 * Rengar - Pouncing — sfd-025-221 (Spiritforged #025, Rare, Fury; Champion). Unit.
 * Printed text: "[Reaction] (Play any time, even before spells and abilities
 * resolve, including to a battlefield you control.) [Assault 2] (+2 [M] while
 * I'm an attacker.) I can be played to a battlefield you're attacking."
 * Data: 3 Energy + 1 Fury Power, Might 3.
 *
 * IMPLEMENTED: [Assault 2] static (807); the [Reaction] play timing of a Unit
 * (813.1.c.1 / 813.2 / 813.3.a — Closed State / Showdown, Base or a controlled
 * battlefield; see reaction-unit.ts).
 */
export const RengarPouncing: CardDefinition = {
  entityId: "Rengar Pouncing::Unit",
  name: "Rengar Pouncing",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requires: ["assault", "action-timing"],
  playableToAttackedBattlefield: true,
  supportNotes: [],
  ruleBasis:
    "sfd-025-221; rules 355.2.b, 807.1.b.1/807.1.b.2, 807.1.c, 813.1.b, 813.1.c.1, 813.2, 813.3.a",
  resolve: () => {},
};
registerCard(RengarPouncing);

/**
 * Right of Conquest — unl-015-219 (Unleashed #015, Uncommon, Fury). Spell.
 * Printed text: "Draw 1, then draw 1 for each battlefield you or allies
 * control."
 * Data: 3 Energy + 1 Fury Power. No [Action]/[Reaction] → default timing
 * (310.1.a: controller's own Main Phase, Neutral Open State).
 *
 * "for each" is an instruction-local count expression read at resolution
 * (359.3.d / 359.3.e.2): the count is the controller's controlled
 * Battlefields AFTER the first draw (469/470 control). In the only supported
 * Mode of Play (1v1 Duel) the player has no Allies (487.2), so "you or allies"
 * is exactly the controller's own Battlefields — documented limit, not an
 * approximation for team modes. FULLY supported.
 */
export const RightOfConquest: CardDefinition = {
  entityId: "Right of Conquest::Spell",
  name: "Right of Conquest",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 3, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requires: ["for-each", "draw", "burnout", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "unl-015-219; rules 310.1.a, 359.3.d, 359.3.e.2, 355.5.a, 469/470, 487.2, 431",
  resolve: (ctx) => {
    const { state, item } = ctx;
    drawWithBurnOut(state, item.controllerId, 1, ctx.rng);
    ctx.log("Right of Conquest: draw 1");
    const controlled = countBattlefieldsControlledBy(state, item.controllerId);
    if (controlled > 0) {
      drawWithBurnOut(state, item.controllerId, controlled, ctx.rng);
    }
    ctx.log(
      `Right of Conquest: draw 1 for each controlled battlefield (count=${controlled})`,
    );
  },
};
registerCard(RightOfConquest);

/**
 * Against the Odds — sfd-001-221 (Spiritforged #001, Common, Fury). Spell.
 * Printed text: "[Reaction] (Play any time, even before spells and abilities
 * resolve.) Give a friendly unit at a battlefield +2 [M] this turn for each
 * enemy unit there."
 * Data: 2 Energy, no Power.
 *
 * The count is read when the buff instruction resolves (359.3.d/359.3.e.2),
 * over the enemy Units physically at the target's current Battlefield. A
 * count of 0 yields +0 (no modifier is pushed — nothing to apply). The target
 * must still be a friendly Unit at a battlefield (359.3.e.2/e.4). FULLY
 * supported.
 */
export const AgainstTheOdds: CardDefinition = {
  entityId: "Against the Odds::Spell",
  name: "Against the Odds",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Fury" },
  targets: [friendlyUnitAtBattlefield],
  requires: [
    "targeting",
    "for-each",
    "buff",
    "temporary-modifier",
    "turn-expiration",
    "reaction",
  ],
  supportNotes: [],
  ruleBasis:
    "sfd-001-221; rules 159.2.b, 355.9.a.1, 359.3.d, 359.3.e.2/359.3.e.4, " +
    "355.5.a, 143.2.c, 317.2.c",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : findUnit(state, targetId);
    if (
      !unit ||
      unit.controllerId !== item.controllerId ||
      unit.zone !== "battlefield" ||
      unit.battlefieldIndex === undefined
    ) {
      ctx.log("Against the Odds: target mistargeted — buff ignored (359.3.e.5)");
      return;
    }
    const bfIndex = unit.battlefieldIndex;
    const enemies = countUnitsAtBattlefield(
      state,
      bfIndex,
      (u) => u.controllerId !== item.controllerId,
    );
    const amount = 2 * enemies;
    if (amount > 0) {
      modifyMight(
        state,
        targetId!,
        amount,
        "untilEndOfTurn",
        "Against the Odds::Spell",
        item.instanceId,
      );
    }
    ctx.log(
      `Against the Odds: ${enemies} enemy unit(s) there → ${targetId} gets +${amount} [M] this turn`,
    );
  },
};
registerCard(AgainstTheOdds);

// ─── Round 8 Stream A — Batch 1 vanilla Units ─────────────────
// Four textless Units (official card image verified 2026-10-19). The whole
// printed card face is the stat line: no keywords, no triggered/activated
// abilities, no effect text, no [Repeat], no Equip. Registration is therefore
// a data entry only — resolve() is a no-op and `requires` is empty.

/**
 * Vanguard Sergeant — ogn-219-298 (Origins #219, Common, Order). Unit.
 * Printed: no rules text (flavour only). Data: 4 Energy, Might 4, no Power.
 */
const VanguardSergeant: CardDefinition = {
  entityId: "Vanguard Sergeant::Unit",
  name: "Vanguard Sergeant",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: [],
  supportNotes: [],
  ruleBasis:
    "ogn-219-298; rules 131/356.1 — vanilla Unit, no rules text " +
    "(official card image verified 2026-10-19).",
  resolve: () => {},
};
registerCard(VanguardSergeant);

/**
 * Shipyard Skulker — ogn-175-298 (Origins #175, Common, Chaos). Unit.
 * Printed: no rules text (flavour only). Data: 3 Energy, Might 3, no Power.
 */
const ShipyardSkulker: CardDefinition = {
  entityId: "Shipyard Skulker::Unit",
  name: "Shipyard Skulker",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: [],
  supportNotes: [],
  ruleBasis:
    "ogn-175-298; rules 131/356.1 — vanilla Unit, no rules text " +
    "(official card image verified 2026-10-19).",
  resolve: () => {},
};
registerCard(ShipyardSkulker);

/**
 * Playful Phantom — ogn-049-298 (Origins #049, Common, Calm). Unit.
 * Printed: no rules text (flavour only). Data: 5 Energy, Might 5, no Power.
 */
const PlayfulPhantom: CardDefinition = {
  entityId: "Playful Phantom::Unit",
  name: "Playful Phantom",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: [],
  supportNotes: [],
  ruleBasis:
    "ogn-049-298; rules 131/356.1 — vanilla Unit, no rules text " +
    "(official card image verified 2026-10-19).",
  resolve: () => {},
};
registerCard(PlayfulPhantom);

/**
 * Mountain Drake — ogn-142-298 (Origins #142, Uncommon, Body). Unit.
 * Printed: no rules text (flavour only). Data: 9 Energy, Might 10, no Power.
 */
const MountainDrake: CardDefinition = {
  entityId: "Mountain Drake::Unit",
  name: "Mountain Drake",
  cardType: "Unit",
  cost: { energy: 9, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: [],
  supportNotes: [],
  ruleBasis:
    "ogn-142-298; rules 131/356.1 — vanilla Unit, no rules text " +
    "(official card image verified 2026-10-19).",
  resolve: () => {},
};
registerCard(MountainDrake);

// ─── Round 9 Stream F: Low-risk Spells ──────────────────────────────

/**
 * Void Seeker — ogn-024-298 / opp-024-298 (Origins #024, Common, Fury).
 * Printed text: "[Action] Deal 4 to a unit at a battlefield. Draw 1."
 * Cost (official card image verified 2026-10-19): 3 Energy + 1 Fury Power.
 *
 * Rules:
 *   - 159.2.a (Action timing: Showdown Open or own Neutral Open).
 *   - 355.9 (unit at a battlefield targeting).
 *   - 418.6.b (spell is damage source, controller responsible).
 *   - 359.3.e.5 / 158.1: "Draw 1" is a separate independent instruction;
 *     even if the target unit leaves the battlefield before resolution,
 *     the spell still resolves the draw.
 *   - 323.4: lethal damage handled in Cleanup.
 */
export const VoidSeeker: CardDefinition = declarativeCard({
  entityId: "Void Seeker::Spell",
  name: "Void Seeker",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 3, powerAmount: 1, powerDomain: "Fury" },
  targets: [unitAtBattlefield],
  requires: ["targeting", "damage", "draw", "burnout", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-024-298 / opp-024-298; rules 159.2.a (action timing), 355.9 (unit at battlefield targeting), 418.6.b (damage attribution), 359.3.e.5 / 158.1 (independent draw instruction), 323.4 (cleanup lethal)",
}, [{ op: "dealDamage", amount: 4, target: unitAtBattlefield }, { op: "draw", count: 1 }]);
registerCard(VoidSeeker);

/**
 * Moonlight Affliction — unl-066-219 (Unleashed #066, Common, Mind).
 * Printed text: "[Reaction] Give a unit -10 [M] this turn."
 * Cost (official card image verified 2026-10-19): 7 Energy + 0 Power (Universal).
 *
 * Rules:
 *   - 159.2.b / 338.1.a.2 (Reaction timing: legal in Closed State).
 *   - 355.9 (unit targeting — any unit on the board).
 *   - 143.2.c (modifyMight with duration "untilEndOfTurn").
 *   - 143.2 (effective Might has floor 0). // RULE-DELETED-IN-1.5: 待语义复核
 *   - 359.3.e.5: if target leaves board before resolution, instruction is safely ignored.
 */
export const MoonlightAffliction: CardDefinition = {
  entityId: "Moonlight Affliction::Spell",
  name: "Moonlight Affliction",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 7, powerAmount: 0, powerDomain: "Universal" },
  targets: [anyUnit],
  requires: ["targeting", "buff", "turn-expiration", "reaction"],
  supportNotes: [],
  ruleBasis:
    "unl-066-219; rules 159.2.b / 338.1.a.2 (reaction timing), 355.9 (unit targeting), 143.2.c (temporary might modifier), 359.3.e.5 (mistarget at resolution)",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    if (targetId !== undefined && isBoardUnit(state, targetId)) {
      modifyMight(state, targetId, -10, "untilEndOfTurn", "Moonlight Affliction::Spell", item.instanceId);
      const unit = findUnit(state, targetId);
      ctx.log(
        `Moonlight Affliction: ${targetId} gets -10 [M] this turn (effective=${unit ? effectiveMight(state, unit) : 0})`,
      );
    } else {
      ctx.log(`Moonlight Affliction: target mistargeted — buff instruction ignored (359.3.e.5)`);
    }
  },
};
registerCard(MoonlightAffliction);

/**
 * Target spec for Singularity: "up to two units".
 * Count 0..2. Reusable and validates each target is on the board.
 * Engine rejects duplicate targets across the choice array.
 */
const upToTwoBoardUnits: TargetSpec = {
  description: "up to two units",
  countMin: 0,
  countMax: 2,
  isValid: (state, id) => isBoardUnit(state, id),
};

/**
 * Singularity — ogn-105-298 (Origins #105, Rare, Mind).
 * Printed text: "Deal 6 to each of up to two units."
 * Cost (official card image verified 2026-10-19): 6 Energy + 2 Mind Power.
 * Timing: default (no Action or Reaction keyword).
 *
 * Rules:
 *   - 310.1.a: default timing (own turn Neutral Open only).
 *   - 355.9: up to two units targeting (0, 1, or 2 units).
 *   - 418.6.b: spell is damage source, controller responsible.
 *   - 359.3.e.5: skip any target no longer on the board.
 *   - 323.4: lethal damage handled in Cleanup.
 */
export const Singularity: CardDefinition = {
  entityId: "Singularity::Spell",
  name: "Singularity",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 6, powerAmount: 2, powerDomain: "Mind" },
  targets: [upToTwoBoardUnits],
  requires: ["targeting", "multi-target", "damage", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-105-298; rules 310.1.a (default timing), 355.9 (multi-target up to two units), 418.6.b (damage attribution), 359.3.e.5 (mistarget at resolution), 323.4 (cleanup lethal)",
  resolve: (ctx) => {
    const { state, item } = ctx;
    for (const targetId of item.targetInstanceIds) {
      if (targetId && isBoardUnit(state, targetId)) {
        dealDamage(state, {
          sourceObjectId: "Singularity::Spell",
          sourceType: "spell",
          responsiblePlayerId: item.controllerId,
          targetUnitId: targetId,
          baseAmount: 6,
          damageProperties: {},
          originatingEffectId: "Singularity::Spell",
        });
        ctx.log(
          `Singularity: deal 6 to ${targetId} (damage now ${findUnit(state, targetId)?.damage ?? 0})`,
        );
      } else {
        ctx.log(`Singularity: target ${targetId} mistargeted — skipped (359.3.e.5)`);
      }
    }
  },
};
registerCard(Singularity);

/**
 * "a unit from your trash" for a TRIGGERED ability (Cemetery Attendant).
 *
 * 355.9.a.1: a "unit" in a Non-Board zone is a Unit CARD, so this deliberately
 * does NOT go through findUnit (which only sees Board units). 108.2: trash is
 * per-player, so the pool is the ability CONTROLLER's trash. 355.10.a: cards in
 * the Public trash are targetable. The card's owner is irrelevant to membership
 * (owner only routes the destination, 107.6.f / 056.2). // RULE-LEGACY-1.1
 *
 * Round 9 Stream B wired `sourceZones: ["trash"]` and `cardTypes` at both
 * enumeration and finalization for the single-target shape; no new primitive is
 * needed here.
 */
const unitFromYourTrashForTrigger: TriggerTargetSpec = {
  description: "a unit from your trash",
  countMin: 1,
  countMax: 1,
  sourceZones: ["trash"],
  cardTypes: ["Unit"],
  isValid: (state, instanceId, _chosen, controllerId) =>
    unitInControllerTrash(state, instanceId, controllerId) !== undefined,
};

/**
 * Cemetery Attendant — ogn-165-298 (Origins #165, Common, Chaos). Unit.
 * Printed text: "When you play me, return a unit from your trash to your hand."
 *
 * Data (snapshot + official card image, verified 2026-10-19): energy 3,
 * power 1, might 3, domain ["Chaos"], no keywords. Cost (131/135.2.e.6):
 * 3 Energy + 1 Chaos Power. A Unit is not a spell: playing it runs no effect
 * of its own, so resolve() is a no-op and the printed text is a Triggered
 * Ability.
 *
 * "When you play me" is a Play Effect (383.4.a / 383.4.a.2): the `played`
 * event is produced after the permanent is on the Board, and the ability
 * triggers for the player who played it. 403.2: the controller chooses a Unit
 * card from their own trash at finalization; 403.4: no legal choice removes the
 * Pending ability. 359.3.e.5: if the chosen card has left the trash by
 * resolution, the return instruction is ignored. 107.6.f / 056.2: the card // RULE-LEGACY-1.1
 * returns to its OWNER's hand, which may differ from the controller.
 *
 * Rule basis: ogn-165-298; rules 383.4.a / 383.4.a.2, 403.2 / 403.4,
 * 355.9.a.1, 355.10.a, 108.2, 359.3.e.5, 107.6.f / 056.2, 124. // RULE-LEGACY-1.1
 */
export const CemeteryAttendant: CardDefinition = {
  entityId: "Cemetery Attendant::Unit",
  name: "Cemetery Attendant",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "targeting", "return-to-hand", "power-payment"],
  supportNotes: [],
  ruleBasis:
    // RULE-LEGACY-1.1: v1.1 编号（core-20261009 已重编号），原号保留，字符串内容未改。
    "ogn-165-298; rules 383.4.a / 383.4.a.2 (played), 403.2 / 403.4 " +
    "(choice, insufficient choices), 355.9.a.1 / 355.10.a / 108.2 (Unit card " +
    "in the controller's trash), 359.3.e.5 (re-check at resolution), " +
    "107.6.f / 056.2 (owner routing), 124 (new object) — 'When you play me, " +
    "return a unit from your trash to your hand.'",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [unitFromYourTrashForTrigger],
      ruleBasis:
        "383.4.a / 383.4.a.2 / 403.2 — 'When you play me, return a unit from " +
        "your trash to your hand.'",
      resolve: (ctx) => {
        const { state, item } = ctx;
        const targetId = item.targetInstanceIds[0];
        // 359.3.e.2 / 359.3.e.5: the chosen card must STILL be a Unit card in
        // the ability controller's trash; otherwise ignore the instruction
        // (never let moveCardToZone's bare Error for a missing source escape as
        // an engine crash).
        const unit = targetId === undefined
          ? undefined
          : unitInControllerTrash(state, targetId, item.controllerId);
        if (targetId === undefined || unit === undefined) {
          ctx.log(
            `Cemetery Attendant: target mistargeted — return instruction ignored (359.3.e.5)`,
          );
          return;
        }
        const ownerId = unit.ownerId;
        // 107.6.f / 056.2: a hand is always the card OWNER's hand. // RULE-LEGACY-1.1
        moveCardToZone(state, unit, "hand");
        ctx.log(
          `Cemetery Attendant: returned ${targetId} from trash to owner ${ownerId}'s hand`,
        );
      },
    },
  ],
};
registerCard(CemeteryAttendant);

/**
 * Helper to locate a Spell card in the ability controller's trash.
 * 355.9.a.1 / 355.10.a / 108.2: trash cards are targetable by type in their zone.
 */
function spellInControllerTrash(
  state: GameState,
  instanceId: string,
  controllerId: PlayerId,
): CardInstance | undefined {
  return state.players[controllerId].trash.find(
    (c) => c.instanceId === instanceId && c.cardType === "Spell",
  );
}

/**
 * "a spell from your trash" for a TRIGGERED ability (Annie Stubborn).
 * Re-uses the Round 9 Stream B TriggerTargetSpec shape.
 */
const spellFromYourTrashForTrigger: TriggerTargetSpec = {
  description: "a spell from your trash",
  countMin: 1,
  countMax: 1,
  sourceZones: ["trash"],
  cardTypes: ["Spell"],
  isValid: (state, instanceId, _chosen, controllerId) =>
    spellInControllerTrash(state, instanceId, controllerId) !== undefined,
};

/**
 * Annie - Stubborn — ogs-010-024 / opp-010-024 (Proving Grounds #010, Rare, Chaos; Champion). Unit.
 * Printed text: "When you play me, return a spell from your trash to your hand."
 *
 * Data (snapshot + official card image, verified 2026-10-19): energy 4,
 * power 1, might 3, domain ["Chaos"], Champion supertype. Cost (131/135.2.e.6):
 * 4 Energy + 1 Chaos Power. A Unit is not a spell: playing it runs no effect
 * of its own, so resolve() is a no-op and the printed text is a Triggered
 * Ability. Champion identity is managed by the deck's championEntityId /
 * Champion Zone (108.3 / 420.1.a).
 *
 * "When you play me" is a Play Effect (383.4.a / 383.4.a.2): the `played`
 * event is produced after the permanent is on the Board, and the ability
 * triggers for the player who played it. 403.2: the controller chooses a Spell
 * card from their own trash at finalization; 403.4: no legal choice removes the
 * Pending ability. 359.3.e.5: if the chosen card has left the trash by
 * resolution, the return instruction is ignored. 107.6.f / 056.2: the card // RULE-LEGACY-1.1
 * returns to its OWNER's hand, which may differ from the controller.
 *
 * Rule basis: ogs-010-024; rules 108.3.d / 420.1.a (champion play), 383.4.a /
 * 383.4.a.2, 403.2 / 403.4, 355.9.a.1, 355.10.a, 108.2, 359.3.e.5,
 * 107.6.f / 056.2, 124. // RULE-LEGACY-1.1
 */
export const AnnieStubborn: CardDefinition = {
  entityId: "Annie Stubborn::Unit",
  name: "Annie Stubborn",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "targeting", "return-to-hand", "power-payment"],
  supportNotes: [],
  ruleBasis:
    // RULE-LEGACY-1.1: v1.1 编号（core-20261009 已重编号），原号保留，字符串内容未改。
    "ogs-010-024; rules 108.3.d / 420.1.a (champion play), 383.4.a / 383.4.a.2 (played), " +
    "403.2 / 403.4 (choice, insufficient choices), 355.9.a.1 / 355.10.a / 108.2 " +
    "(Spell card in the controller's trash), 359.3.e.5 (re-check at resolution), " +
    "107.6.f / 056.2 (owner routing), 124 (new object) — 'When you play me, " +
    "return a spell from your trash to your hand.'",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [spellFromYourTrashForTrigger],
      ruleBasis:
        "383.4.a / 383.4.a.2 / 403.2 — 'When you play me, return a spell from " +
        "your trash to your hand.'",
      resolve: (ctx) => {
        const { state, item } = ctx;
        const targetId = item.targetInstanceIds[0];
        // 359.3.e.2 / 359.3.e.5: the chosen card must STILL be a Spell card in
        // the ability controller's trash; otherwise ignore the instruction
        // (never let moveCardToZone's bare Error for a missing source escape as
        // an engine crash).
        const spell = targetId === undefined
          ? undefined
          : spellInControllerTrash(state, targetId, item.controllerId);
        if (targetId === undefined || spell === undefined) {
          ctx.log(
            `Annie Stubborn: target mistargeted — return instruction ignored (359.3.e.5)`,
          );
          return;
        }
        const ownerId = spell.ownerId;
        // 107.6.f / 056.2: a hand is always the card OWNER's hand. // RULE-LEGACY-1.1
        moveCardToZone(state, spell, "hand");
        ctx.log(
          `Annie Stubborn: returned ${targetId} from trash to owner ${ownerId}'s hand`,
        );
      },
    },
  ],
};
registerCard(AnnieStubborn);

/**
 * Ornn - Forge God — sfd-085-221 (SFD #085, Rare, Freljord). Champion Unit.
 * Printed text: "[Deflect 2] (Opponents must pay [rainbow][rainbow] to choose me with a spell or ability.) [Weaponmaster] (When you play me, you may [Equip] one of your Equipment to me for [rainbow] less, even if it's already attached.) I have +1 [Might] for each friendly gear."
 * Cost: 6 Energy + 0 Power (Mind).
 * Might: 4.
 *
 * Current engine status: the printed clauses are IMPLEMENTED (Round 41) —
 * [Deflect 2] via the printed-keyword chain (deflect.ts), [Weaponmaster] via
 * the Round 16 play-time pause, and "I have +1 Might for each friendly gear"
 * via `mightPerFriendlyGear` (effects.ts::effectiveMight through
 * gear.ts::friendlyGearCount; attached and unattached friendly Gear count,
 * opponent Gear never does).
 *
 * All three printed clauses are implemented. Deflect (809.1), Weaponmaster
 * (821.1), and the dynamic Might calculation (143.2/150.2) have dedicated // RULE-DELETED-IN-1.5: 待语义复核
 * behavior tests, so this definition has no remaining support gap.
 */
export const OrnnForgeGod: CardDefinition = {
  entityId: "Ornn Forge God::Unit",
  name: "Ornn Forge God",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  // Round 59 WP-B: [Weaponmaster] really performs an Equip attach (818.1.c.2
  // through chooseWeaponmasterEquip), so the active-Equip tag is declared here
  // in addition to the printed Might/Deflect fields below.
  requires: ["gear-attach", "equip-attach", "weaponmaster"],
  // [Weaponmaster] (Round 16 Stream C) is a real card field, not just a note:
  // it arms `pendingWeaponmaster` on entry (optional equip) and shaves 1
  // rainbow Power off the Equip cost (actions.ts::weaponmasterEquipCostFor).
  weaponmaster: true,
  mightPerFriendlyGear: 1,
  supportNotes: [],
  ruleBasis:
    "sfd-085-221; rules 108.3.d / 420.1.a (champion play) — '[Deflect 2] [Weaponmaster] I have +1 [Might] for each friendly gear.'",
  resolve: () => {},
  triggeredAbilities: [],
};
registerCard(OrnnForgeGod);

/**
 * Master Yi - Tempered — unl-113-219 (UNL #113, Rare, Ionia). Champion Unit.
 * Printed text: "[Hunt 2] (When I conquer or hold, gain 2 XP.) [Level 6] I have [Deflect] and [Ganking]. (While you have 6+ XP, opponents must pay [rainbow] to choose me with a spell or ability and I can move from battlefield to battlefield.)"
 * Cost: 4 Energy + 0 Power (Body).
 * Might: 4.
 *
 * Engine status: the Level 6 branch is wired to real definition fields here —
 * `levelDeflect` (824 + 809) and `levelGanking` (824 + 810 / 144.4.c) — so the
 * clause is active only while the controller has 6+ XP (824.1.c / 824.1.d,
 * inclusive and live). Both fields are re-asserted by
 * cards-level.ts::augmentMasterYiTempered(), which also attaches [Hunt 2];
 * declaring them here keeps the data correct even if that augmentation module
 * is not loaded. Batch K: the stale `supportNotes` were audited against real
 * action tests (round19/round43 level tests, round10 Yi tests) and cleared.
 */
export const MasterYiTempered: CardDefinition = {
  entityId: "Master Yi Tempered::Unit",
  name: "Master Yi Tempered",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  // 824 + 809: 6 XP → Deflect 1; 824 + 810 / 144.4.c: 6 XP → Ganking.
  levelDeflect: [{ atLeast: 6, amount: 1 }],
  levelGanking: 6,
  requires: [],
  supportNotes: [],
  ruleBasis:
    "unl-113-219; rules 108.3.d / 420.1.a (champion play) — '[Hunt 2] [Level 6] I have [Deflect] and [Ganking].'; " +
    "core-20261009:824.1.b.1/824.1.c/824.1.d (Level 6 gate, inclusive+live), 809.1 (Deflect), 810/144.4.c (Ganking), " +
    "471.1/473.2.a/383.4.c + 471.2/473.2.b/383.4.d ([Hunt 2] conquer/hold XP; triggeredAbilities attached by cards-level.ts)",
  resolve: () => {},
  triggeredAbilities: [],
};
registerCard(MasterYiTempered);

/**
 * Smoke Screen — ogn-093-298 (OGN #093, Common, Mind).
 * Printed text: "[Reaction] (Play any time, even before spells and abilities resolve.) Give a unit -4 [Might] this turn, to a minimum of 1 [Might]."
 * Cost: 2 Energy + 1 Mind Power (rules 163.1 / 163.2).
 * Official OGN-093/298 face, directly read by ENGINE-DATA-FIXTURE-TRIAGE-20261209:
 * https://cmsassets.rgpub.io/sanity/images/dsfx7636/game_data_live/06c34457afd09b828ee0b2862ed51eb31004d888-744x1039.png?accountingTag=RB
 * PNG SHA-256: 2b9b62989b6e075a3ad61970380635ebaa01cd52c4cc9752fec71e3285aae690.
 * The upper-left Power symbol is Mind; its color is not inferred from domain.
 * Timing: Reaction.
 *
 * Rules:
 *   - 159.2.b / 338.1.a.2 (Reaction timing: legal in Closed State).
 *   - 355.9 (unit targeting — any unit on the board, rule 108.3 excludes Champion Zone).
 *   - 143.2.c (modifyMight with duration "untilEndOfTurn").
 *   - Minimum 1 [Might] floor: reduction is clamped so target's Might does not fall below 1.
 *     reduction = Math.min(4, Math.max(0, current - 1)).
 *   - 359.3.e.5: if target leaves board before resolution, instruction is safely ignored.
 */
export const SmokeScreen: CardDefinition = {
  entityId: "Smoke Screen::Spell",
  name: "Smoke Screen",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 2, powerAmount: 1, powerDomain: "Mind" },
  targets: [anyUnitOnBoard],
  requires: ["targeting", "temporary-modifier", "turn-expiration", "reaction"],
  supportNotes: [],
  ruleBasis:
    "OGN-093/298 official face (2 Energy + 1 Mind Power); rules 163.1 / 163.2 (payment), 159.2.b / 338.1.a.2 (reaction timing), 355.9 (unit targeting), 143.2.c (temporary might modifier, minimum 1 floor), 359.3.e.5 (mistarget at resolution)",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    if (targetId !== undefined && isUnitOnBoard(state, targetId)) {
      const unit = findUnit(state, targetId);
      const current = unit ? effectiveMight(state, unit) : 0;
      const reduction = Math.min(4, Math.max(0, current - 1));
      if (reduction > 0) {
        modifyMight(state, targetId, -reduction, "untilEndOfTurn", "Smoke Screen::Spell", item.instanceId, 1);
      }
      ctx.log(
        `Smoke Screen: ${targetId} gets -${reduction} [M] this turn (effective=${unit ? effectiveMight(state, unit) : 0})`,
      );
    } else {
      ctx.log(`Smoke Screen: target mistargeted — buff instruction ignored (359.3.e.5)`);
    }
  },
};
registerCard(SmokeScreen);

/**
 * Stupefy — ogn-095-298 (OGN #095, Common, Mind).
 * Printed text: "[Reaction] (Play any time, even before spells and abilities resolve.) Give a unit -1 [Might] this turn, to a minimum of 1 [Might]. Draw 1."
 * Cost: 1 Energy + 0 Power (Universal).
 * Timing: Reaction.
 * Note: Stupefy is NOT Stun. It applies -1 Might (floor 1) and draws 1 card.
 *
 * Rules:
 *   - 159.2.b / 338.1.a.2 (Reaction timing).
 *   - 355.9 (unit targeting — any unit on the board, rule 108.3 excludes Champion Zone).
 *   - 143.2.c (temporary might modifier, minimum 1 floor).
 *   - 158.1 (sequential instructions: reduce Might, then Draw 1).
 *   - 359.3.e.5 (independent instructions: if unit leaves board, skip might reduction but STILL draw 1).
 *   - 315.4 / 431 (draw 1 via drawWithBurnOut).
 */
export const Stupefy: CardDefinition = {
  entityId: "Stupefy::Spell",
  name: "Stupefy",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 1, powerAmount: 0, powerDomain: "Universal" },
  targets: [anyUnitOnBoard],
  requires: [
    "targeting",
    "temporary-modifier",
    "turn-expiration",
    "reaction",
    "draw",
    "burnout",
    "sequential-instructions",
  ],
  supportNotes: [],
  ruleBasis:
    "ogn-095-298; rules 159.2.b / 338.1.a.2 (reaction timing), 355.9 (unit targeting), 143.2.c (temporary might modifier, minimum 1 floor), 158.1 / 359.3.e.5 (independent draw instruction), 315.4 / 431 (draw)",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    if (targetId !== undefined && isUnitOnBoard(state, targetId)) {
      const unit = findUnit(state, targetId);
      const current = unit ? effectiveMight(state, unit) : 0;
      const reduction = Math.min(1, Math.max(0, current - 1));
      if (reduction > 0) {
        modifyMight(state, targetId, -reduction, "untilEndOfTurn", "Stupefy::Spell", item.instanceId, 1);
      }
      ctx.log(
        `Stupefy: ${targetId} gets -${reduction} [M] this turn (effective=${unit ? effectiveMight(state, unit) : 0})`,
      );
    } else {
      ctx.log(`Stupefy: target mistargeted — might instruction ignored (359.3.e.5)`);
    }

    // 158.1 / 359.3.e.5: Draw 1 is an independent instruction and resolves regardless of target status
    drawWithBurnOut(state, item.controllerId, 1, ctx.rng);
  },
};
registerCard(Stupefy);

// ─── Round 11 Stream A — Ready batch 1 ──────────────────────

/**
 * Stellacorn Herder — sfd-048-221 (Spiritforged #048, Calm). Unit.
 * Printed text: "When I move, draw 1."
 *
 * Cost (authoritative card image verified 2026-10-19): 4 Energy + 0 Power.
 * Might 3 (card data). The Move trigger is wired to the unified `moved` event
 * (383.1), which is produced by every completed Move: Standard Moves in every
 * direction (144 / 144.4.b) and effect Moves (355.4). A Recall is NOT a Move
 * (458.1) and never produces the event.
 *
 * The Effect has no choice and no target, so the engine auto-finalizes the
 * ability onto the Chain (402 / 407.2). Draw 1 is Burn-Out-aware (315.4 / 431).
 */
export const StellacornHerder: CardDefinition = {
  entityId: "Stellacorn Herder::Unit",
  name: "Stellacorn Herder",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["move", "triggered-ability", "draw", "burnout"],
  supportNotes: [],
  ruleBasis:
    "sfd-048-221; rules 383.1 / 144 / 144.4.b / 355.4 (Move trigger: standard " +
    "and effect Moves), 458.1 (Recall is not a Move), 315.4 / 431 (draw with " +
    "Burn Out) — 'When I move, draw 1.'",
  // A Unit's printed text is a static characteristic plus a Triggered Ability;
  // playing it runs no effect of its own.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "moved",
      ruleBasis: "383.1 / 144 / 355.4 — 'When I move, draw 1.'",
      resolve: (ctx) => {
        drawWithBurnOut(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log(
          "Stellacorn Herder: moved — controller draws 1 (Burn Out applies, rule 431)",
        );
      },
    },
  ],
};
registerCard(StellacornHerder);

/**
 * Tibbers — ogs-018-024 (OGS #018, Fury/Chaos; Signature Unit — Annie). Unit.
 * Printed text: "When you play me, deal 3 to all units at battlefields."
 *
 * Cost (authoritative card image verified 2026-10-19): 8 Energy + 2 Power.
 * Multi-domain (135.2.e.6.c): each Power may be paid with Fury OR Chaos.
 * Might 7 (card data).
 *
 * Play Effect (383.4.a / 383.4.a.2). The affected set is every Unit physically
 * at a Battlefield (355.9.a.1) — both players', all Battlefields, snapshot
 * before any damage. Tibbers itself enters at its controller's Base, so it is
 * never in the affected set. Base Units are excluded. No target choice, so the
 * ability is auto-finalized (403.2). Lethal damage is cleared by the trailing
 * Cleanup (323.4).
 */
export const Tibbers: CardDefinition = {
  entityId: "Tibbers::Unit",
  name: "Tibbers",
  cardType: "Unit",
  cost: {
    energy: 8,
    powerAmount: 2,
    powerDomain: "Fury",
    powerDomains: ["Fury", "Chaos"],
  },
  targets: [],
  requires: ["triggered-ability", "damage", "deal-action", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogs-018-024; rules 383.4.a / 383.4.a.2 (play effect), 355.9.a.1 " +
    "(board units), 135.2.e.6.c (multi-domain Power), 418.6.b (damage " +
    "attribution), 323.4 (lethal kill in Cleanup) — 'When you play me, deal " +
    "3 to all units at battlefields.'",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "383.4.a / 383.4.a.2 — 'When you play me, deal 3 to all units at battlefields.'",
      resolve: (ctx) => {
        const { state, item } = ctx;
        // 355.9.a.1: Battlefield Units only. Snapshot the affected set before
        // dealing any damage so the set cannot re-shape during resolution.
        const affected: CardInstance[] = [];
        for (const bf of state.battlefields) affected.push(...bf.units);
        if (affected.length === 0) {
          ctx.log("Tibbers: no units at battlefields — play effect resolves with no affected units");
          return;
        }
        for (const unit of affected) {
          dealDamage(state, {
            sourceObjectId: item.instanceId,
            sourceType: "unit",
            // 417.6.b.4: the controller of the damage source is responsible.
            responsiblePlayerId: item.controllerId,
            targetUnitId: unit.instanceId,
            baseAmount: 3,
            damageProperties: {},
            originatingEffectId: item.entityId,
          });
          ctx.log(
            `Tibbers: deal 3 to ${unit.instanceId} at battlefield ${unit.battlefieldIndex} (damage now ${unit.damage})`,
          );
        }
      },
    },
  ],
};
registerCard(Tibbers);

/**
 * "a friendly unit" for Star-Crossed — a board Unit controlled by the spell's
 * controller. The Champion Zone is Non-Board (108.3 / 355.9.a.1).
 */
const friendlyUnitForStarCrossed: TargetSpec = {
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    return !!unit && isUnitOnBoard(state, instanceId) && unit.controllerId === controllerId;
  },
};

/**
 * "an enemy unit" for Star-Crossed — a board Unit controlled by a player other
 * than the spell's controller.
 */
const enemyUnitForStarCrossed: TargetSpec = {
  description: "an enemy unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    return !!unit && isUnitOnBoard(state, instanceId) && unit.controllerId !== controllerId;
  },
};

/**
 * Star-Crossed — unl-128-219 (Unleashed #128, Chaos). Spell.
 * Printed text: "[Reaction] (Play any time, even before spells and abilities
 * resolve.) Return a friendly unit and an enemy unit to their owners' hands."
 *
 * Cost (authoritative card image verified 2026-10-19): 3 Energy + 1 Chaos
 * Power. Timing: Reaction (159.2.b / 338.1.a.2).
 *
 * Two fixed single-target groups: group 0 a friendly board Unit, group 1 an
 * enemy board Unit. The generic target validation (355.9) rejects the same
 * object filling both groups. Each instruction is independent: at resolution
 * a target that no longer meets its targeting requirement (left the board or
 * changed allegiance) is unaffected (359.3.e.5) while the other still moves.
 * Both moves use the single moveCardToZone primitive for owner routing
 * (107.6.f / 056.2), the 124 reset and Gear detach (436.4.b). // RULE-DELETED-IN-1.5: 待语义复核 // RULE-LEGACY-1.1
 */
export const StarCrossed: CardDefinition = {
  entityId: "Star Crossed::Spell",
  name: "Star-Crossed",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 3, powerAmount: 1, powerDomain: "Chaos" },
  targets: [friendlyUnitForStarCrossed, enemyUnitForStarCrossed],
  requires: [
    "targeting",
    "multi-target",
    "return-to-hand",
    "reaction",
    "power-payment",
    "sequential-instructions",
  ],
  supportNotes: [],
  // 1.5: 435.4.b -> 436.4.b — number migrated; the literal below is frozen (feeds semanticStateHash).
  ruleBasis:
    // RULE-LEGACY-1.1: v1.1 编号（core-20261009 已重编号），原号保留，字符串内容未改。
    "unl-128-219; rules 159.2.b / 338.1.a.2 (Reaction), 355.9 (multi-group " +
    "targeting), 359.3.e / 359.3.e.5 (mistargeting at resolution), " +
    "107.6.f / 056.2 (owner routing), 124 (new object in a Non-Board zone), " +
    "435.4.b (returning Unit detaches Gear)", // RULE-DELETED-IN-1.5: 待语义复核
  resolve: (ctx) => {
    const { state, item } = ctx;
    const [friendlyId, enemyId] = item.targetInstanceIds;

    // Instruction 1 — "Return a friendly unit …"
    const friendly = friendlyId !== undefined ? findUnit(state, friendlyId) : undefined;
    if (
      friendlyId === undefined ||
      friendly === undefined ||
      !isUnitOnBoard(state, friendlyId) ||
      friendly.controllerId !== item.controllerId
    ) {
      ctx.log(
        "Star-Crossed: friendly target mistargeted — return instruction ignored (359.3.e.5)",
      );
    } else {
      const ownerId = friendly.ownerId;
      moveCardToZone(state, friendly, "hand");
      ctx.log(`Star-Crossed: returned friendly ${friendlyId} to owner ${ownerId}'s hand`);
    }

    // Instruction 2 — "… and an enemy unit to their owners' hands."
    const enemy = enemyId !== undefined ? findUnit(state, enemyId) : undefined;
    if (
      enemyId === undefined ||
      enemy === undefined ||
      !isUnitOnBoard(state, enemyId) ||
      enemy.controllerId === item.controllerId
    ) {
      ctx.log(
        "Star-Crossed: enemy target mistargeted — return instruction ignored (359.3.e.5)",
      );
      return;
    }
    const enemyOwnerId = enemy.ownerId;
    moveCardToZone(state, enemy, "hand");
    ctx.log(`Star-Crossed: returned enemy ${enemyId} to owner ${enemyOwnerId}'s hand`);
  },
};
registerCard(StarCrossed);

/**
 * "up to one other unit" for Piercing Light — zero or one board Unit (355.13),
 * excluding every already-chosen target (355.9: the two damage instructions
 * never name the same object twice).
 */
const upToOneOtherUnitOnBoard: TargetSpec = {
  description: "up to one other unit",
  countMin: 0,
  countMax: 1,
  isValid: (state, instanceId) => isUnitOnBoard(state, instanceId),
  isValidInGroupContext: (_state, instanceId, _chosen, allChosen) =>
    !allChosen.includes(instanceId),
};

/**
 * Piercing Light — sfd-023-221 (Spiritforged #023, Fury). Spell.
 * Printed text: "[Repeat] 2 Energy + 1 Fury Power (You may pay the additional
 * cost to repeat this spell's effect.) Deal 2 to a unit at a battlefield, then
 * deal 2 to up to one other unit."
 *
 * Cost (authoritative card image verified 2026-10-19): 2 Energy + 1 Fury Power.
 * Repeat: 2 Energy + 1 Fury Power (820.1.c). No [Action] / [Reaction] keyword // RULE-DELETED-IN-1.5: 待语义复核
 * is printed, so the timing is default (310.1.a).
 *
 * Target group 0 is exactly one Unit at a Battlefield. Group 1 is "up to one
 * other unit" (countMin 0 / countMax 1): any board Unit other than the first
 * target, either player's, at Base or a Battlefield. The two instructions are
 * independent (158.1): if one target is illegal at resolution it is ignored
 * (359.3.e.5) while the other still takes damage. With Repeat paid the timing
 * engine executes the whole effect a second time with its own target set
 * (820.1.d / 820.2.a).
 */
export const PiercingLight: CardDefinition = {
  entityId: "Piercing Light::Spell",
  name: "Piercing Light",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 2, powerAmount: 1, powerDomain: "Fury" },
  repeatCost: { energy: 2, powerAmount: 1, powerDomain: "Fury" },
  targets: [unitAtBattlefield, upToOneOtherUnitOnBoard],
  requires: [
    "targeting",
    "multi-target",
    "damage",
    "deal-action",
    "repeat",
    "power-payment",
    "sequential-instructions",
    "default-timing",
  ],
  supportNotes: [],
  ruleBasis:
    "sfd-023-221; rules 310.1.a (default timing), 820.1.b/820.1.c/820.1.d / " +
    "820.2.a (Repeat with per-execution choices), 355.9 / 355.13 (targeting; " +
    "'up to one other'), 158.1 / 359.3.e.5 (independent instructions), " +
    "418.6.b (damage attribution), 323.4 (lethal kill in Cleanup)",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const firstId = item.targetInstanceIds[0];
    const secondId = item.targetInstanceIds[1];

    const dealTwo = (targetId: string): void => {
      dealDamage(state, {
        sourceObjectId: item.instanceId,
        sourceType: "spell",
        responsiblePlayerId: item.controllerId,
        targetUnitId: targetId,
        baseAmount: 2,
        damageProperties: {},
        originatingEffectId: item.entityId,
      });
    };

    // Instruction 1 — "Deal 2 to a unit at a battlefield."
    if (firstId === undefined || !isUnitAtBattlefield(state, firstId)) {
      ctx.log(
        "Piercing Light: first target mistargeted — first damage ignored (359.3.e.5)",
      );
    } else {
      dealTwo(firstId);
      const unit = findUnit(state, firstId);
      ctx.log(
        `Piercing Light: deal 2 to ${firstId} at a battlefield (damage now ${unit?.damage ?? 0}${
          item.repeatPaid ? "; repeat execution" : ""
        })`,
      );
    }

    // Instruction 2 — "then deal 2 to up to one other unit."
    if (
      secondId === undefined ||
      secondId === firstId ||
      !isUnitOnBoard(state, secondId)
    ) {
      ctx.log(
        "Piercing Light: no legal second target — second damage instruction ignored (355.13 / 359.3.e.5)",
      );
    } else {
      dealTwo(secondId);
      const unit = findUnit(state, secondId);
      ctx.log(
        `Piercing Light: deal 2 to other unit ${secondId} (damage now ${unit?.damage ?? 0}${
          item.repeatPaid ? "; repeat execution" : ""
        })`,
      );
    }
  },
};
registerCard(PiercingLight);

/**
 * "another friendly unit" — Convergent Mutation's second group (355.9.b: the
 * reference unit must be a different object from the unit whose Might changes).
 */
const anotherFriendlyUnitForConvergentMutation: TargetSpec = {
  description: "another friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    if (!unit || unit.controllerId !== controllerId) return false;
    // 108.3 / 355.9.a.1: only Base / Battlefield objects are Board Units.
    return unit.zone === "base" || unit.zone === "battlefield";
  },
  isValidInGroupContext: (_state, instanceId, _chosen, allChosen) =>
    !allChosen.includes(instanceId),
};

/**
 * Convergent Mutation — ogn-108-298 (Origins #108, Rare, Mind). Spell.
 * Printed text: "[Reaction] Choose a friendly unit. This turn, increase its
 * Might to the Might of another friendly unit."
 *
 * Cost (authoritative card data, verified): 2 Energy + 1 Mind Power.
 * Timing: Reaction (159.2.b / 338.1.a.2).
 *
 * Two target groups, both friendly Board Units and distinct (355.9):
 *   Group 0: the Unit whose Might is increased.
 *   Group 1: the reference Unit whose Might is read.
 * At resolution the delta is `refMight - targetMight` (143.2.c: CURRENT
 * effective Might on both sides), applied as ONE until-end-of-turn modifier.
 * 479.4.c: an "increase" cannot be negative — a non-positive delta is treated
 * as 0 and writes no modifier (the target's Might is unchanged). A target that
 * is no longer a friendly Board Unit at resolution is unaffected (359.3.e.5);
 * if the reference is gone the effect has no value to read and is ignored.
 */
export const ConvergentMutation: CardDefinition = {
  entityId: "Convergent Mutation::Spell",
  name: "Convergent Mutation",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 2, powerAmount: 1, powerDomain: "Mind" },
  targets: [friendlyUnit, anotherFriendlyUnitForConvergentMutation],
  requires: [
    "targeting",
    "multi-target",
    "buff",
    "temporary-modifier",
    "turn-expiration",
    "reaction",
    "power-payment",
  ],
  supportNotes: [],
  ruleBasis:
    "ogn-108-298; rules 159.2.b / 338.1.a.2 (Reaction), 355.9 (two distinct " +
    "friendly targets), 143.2.c (current effective Might), 479.4.c (no " +
    "negative increase; non-positive delta treated as 0), 317.2.c ('this " +
    "turn'), 359.3.e / 359.3.e.5 (mistargeting at resolution)",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const [targetId, referenceId] = item.targetInstanceIds;

    const target = targetId !== undefined ? findUnit(state, targetId) : undefined;
    const reference = referenceId !== undefined ? findUnit(state, referenceId) : undefined;
    const legal =
      target !== undefined &&
      reference !== undefined &&
      targetId !== referenceId &&
      target.controllerId === item.controllerId &&
      reference.controllerId === item.controllerId &&
      (target.zone === "base" || target.zone === "battlefield") &&
      (reference.zone === "base" || reference.zone === "battlefield");

    if (!legal) {
      ctx.log(
        "Convergent Mutation: target mistargeted — Might instruction ignored (359.3.e.5)",
      );
      return;
    }

    const targetMight = effectiveMight(state, target!);
    const referenceMight = effectiveMight(state, reference!);
    const delta = referenceMight - targetMight;

    // 479.4.c: an "increase" cannot be negative. A computed delta of 0 or less
    // applies 0, so no modifier is written and the target's Might is unchanged.
    if (delta <= 0) {
      ctx.log(
        delta === 0
          ? `Convergent Mutation: ${targetId} already has Might ${targetMight} — no modifier written`
          : `Convergent Mutation: ${targetId} has Might ${targetMight} >= reference ${referenceMight} — increase clamped to 0, no modifier written (479.4.c)`,
      );
      return;
    }

    modifyMight(
      state,
      targetId!,
      delta,
      "untilEndOfTurn",
      "Convergent Mutation::Spell",
      item.instanceId,
    );
    ctx.log(
      `Convergent Mutation: ${targetId} ${targetMight} -> ${referenceMight} ` +
        `(${delta >= 0 ? "+" : ""}${delta} until end of turn, reference ${referenceId})`,
    );
  },
};
registerCard(ConvergentMutation);

/**
 * "another friendly unit" — Deathgrip's buff recipient (distinct from the
 * sacrificed friendly Unit).
 */
const anotherFriendlyUnitForDeathgrip: TargetSpec = {
  description: "another friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    if (!unit || unit.controllerId !== controllerId) return false;
    // 108.3 / 355.9.a.1: only Base / Battlefield objects are Board Units.
    return unit.zone === "base" || unit.zone === "battlefield";
  },
  isValidInGroupContext: (_state, instanceId, _chosen, allChosen) =>
    !allChosen.includes(instanceId),
};

/**
 * Deathgrip — sfd-163-221 (Spiritforged #163, Uncommon, Order). Spell.
 * Printed text: "[Reaction] Kill a friendly unit to give +Might equal to its
 * Might to another friendly unit this turn. Draw 1."
 *
 * Cost (authoritative card data, verified): 2 Energy + 0 Power (Order).
 * Timing: Reaction (159.2.b / 338.1.a.2).
 *
 * "Kill a friendly unit to …" is a cost within the instruction
 * (355.10.c.1), NOT a target. The paying unit is chosen AT RESOLUTION
 * (`chooseInstructionCost`): resolution pauses with a
 * `pendingInstructionCost` while a legal payer exists, and resumes once its
 * controller answers. Payment happens in the resolve via payInstructionCost
 * (740.4.a.1). 740.4.a.1 gates only the effect that the cost buys — the
 * "give +Might" instruction. The trailing "Draw 1" is an INDEPENDENT
 * instruction and still resolves when the cost is unpaid.
 *
 * One target group (355.9): "another friendly unit" — the Unit that receives
 * the equal until-end-of-turn modifier. It is distinct from the chosen payer
 * (`distinctFromTargets`).
 * Resolution order (158.1): pay the kill cost (capturing the payer's current
 * effective Might), then buff the target, then draw 1 with Burn Out (431).
 * If the target is illegal at resolution it is unaffected (359.3.e.5) but the
 * cost stays paid and the draw instruction still executes.
 */
export const Deathgrip: CardDefinition = {
  entityId: "Deathgrip::Spell",
  name: "Deathgrip",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Order" },
  targets: [anotherFriendlyUnitForDeathgrip],
  instructionCost: {
    kind: "killFriendlyUnit",
    description: "Kill a friendly unit",
    distinctFromTargets: true,
  },
  requires: [
    "targeting",
    "kill",
    "buff",
    "temporary-modifier",
    "turn-expiration",
    "draw",
    "reaction",
    "power-payment",
    "sequential-instructions",
  ],
  supportNotes: [],
  // 1.5: 435.4.b -> 436.4.b — number migrated; the literal below is frozen (feeds semanticStateHash).
  ruleBasis:
    "sfd-163-221; rules 159.2.b / 338.1.a.2 (Reaction), 355.10.c.1 / " +
    "740.4.a.1 ('kill a friendly unit to …' is a cost within the instruction, " +
    "not a target; it gates only the give-Might effect), 355.9 (another " +
    "friendly target), 158.1 (top-to-bottom independent instructions), " +
    "143.2.c (effective Might), 428 / 442 / 435.4.b (kill path), 317.2.c " +
    "('this turn'), 431 (Burn Out), 359.3.e.5 (mistargeting at resolution)",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const paid = payInstructionCost(state, item);
    if (paid.paid) {
      const buffId = item.targetInstanceIds[0];
      const buffTarget = buffId !== undefined ? findUnit(state, buffId) : undefined;
      if (
        buffTarget === undefined ||
        buffTarget.controllerId !== item.controllerId ||
        (buffTarget.zone !== "base" && buffTarget.zone !== "battlefield") ||
        buffId === paid.instanceId
      ) {
        ctx.log(
          "Deathgrip: buff target mistargeted — Might instruction ignored (359.3.e.5)",
        );
      } else if (paid.might === 0) {
        ctx.log(`Deathgrip: killed Unit had Might 0 — no modifier written`);
      } else {
        modifyMight(
          state,
          buffId!,
          paid.might,
          "untilEndOfTurn",
          "Deathgrip::Spell",
          item.instanceId,
        );
        ctx.log(
          `Deathgrip: ${buffId} gets +${paid.might} Might this turn (from ${paid.instanceId})`,
        );
      }
    } else {
      // 740.4.a.1: an unpaid cost withholds only the give-Might effect. The
      // separately printed "Draw 1" instruction is unaffected (158.1).
      ctx.log(
        `Deathgrip: cost unpaid (${paid.reason}) — no Might (740.4.a.1); Draw 1 still resolves`,
      );
    }

    // "Draw 1." — an independent instruction; it runs after a successful
    // payment, after an unpaid cost, and after a mistargeted buff
    // (158.1 / 359.3.e.5).
    drawWithBurnOut(state, item.controllerId, 1, ctx.rng);
    ctx.log("Deathgrip: drew 1 (431 Burn Out handling)");
  },
};
registerCard(Deathgrip);

/**
 * Carnivorous Snapvine — ogn-149-298 (Origins #149, Rare, Body). Unit.
 * Printed text: "When you play me, choose an enemy unit at a battlefield. We
 * deal damage equal to our Mights to each other."
 *
 * Data (authoritative card data, verified): 5 Energy + 2 Body Power, Might 6
 * (Body). The Might itself is supplied by CardLookup, not by the definition.
 *
 * Play-me trigger (383.4.a / 383.4.a.2) with one choice (403.2): an enemy
 * Board Unit at a Battlefield (355.9.a.1). "We … to each other" is the
 * existing mutual-fight primitive (effects.fight): each participant deals
 * damage equal to its own CURRENT effective Might (143.2.c) to the other
 * simultaneously. The target is re-checked at resolution (359.3.e.5); if it
 * left the Battlefield the fight is ignored. Lethal damage is killed by the
 * trailing Cleanup (323.4).
 */
export const CarnivorousSnapvine: CardDefinition = {
  entityId: "Carnivorous Snapvine::Unit",
  name: "Carnivorous Snapvine",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 2, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "fight", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-149-298; rules 383.4.a / 383.4.a.2 (play-me trigger), 403.2 " +
    "(choice), 355.9.a.1 (enemy Board Unit at a Battlefield), 143.2.c " +
    "(effective Might), 359.3.e.5 (mistargeting at resolution), 323.4 " +
    "(lethal damage killed in Cleanup)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [enemyUnitAtBattlefield],
      ruleBasis:
        "383.4.a / 383.4.a.2 / 403.2 — 'When you play me, choose an enemy " +
        "unit at a battlefield. We deal damage equal to our Mights to each other.'",
      resolve: (ctx) => {
        const { state, item } = ctx;
        const targetId = item.targetInstanceIds[0];
        if (targetId === undefined) {
          throw new Error(
            "Carnivorous Snapvine: play ability resolved with no target — finalization is broken",
          );
        }

        const enemy = findUnit(state, targetId);
        const legal =
          enemy !== undefined &&
          isUnitAtBattlefield(state, targetId) &&
          enemy.controllerId !== item.controllerId;
        if (!legal) {
          ctx.log(
            "Carnivorous Snapvine: target mistargeted — fight instruction ignored (359.3.e.5)",
          );
          return;
        }

        const self = findUnit(state, item.instanceId);
        if (!self) {
          ctx.log(
            "Carnivorous Snapvine: source left the board — fight instruction ignored (359.3.e.5)",
          );
          return;
        }

        const result = fight(state, item.instanceId, targetId, item.entityId);
        ctx.log(
          `Carnivorous Snapvine: mutual fight with ${targetId} — ` +
            `self Might ${result.mightA}, enemy Might ${result.mightB} ` +
            `(simultaneous, 143.2.c; lethal handled by Cleanup 323.4)`,
        );
      },
    },
  ],
};
registerCard(CarnivorousSnapvine);

/**
 * Navori Scout — opp-037-221 / sfd-037-221 (Calm). Unit.
 * Printed text: "[Deflect] (Opponents must pay [rainbow] to choose me with a
 * spell or ability.)"
 *
 * Data (authoritative card data, verified): 4 Energy, no Power, Might 4
 * (Calm). The printed Deflect clause is a keyword tax on opponents' targeting;
 * it is implemented by Stream B (deflect.ts, play/trigger additional cost), so
 * the definition carries no supportNotes gap. Deflect itself is a passive
 * keyword rather than a `requires` mechanic, so `requires` stays empty.
 */
export const NavoriScout: CardDefinition = {
  entityId: "Navori Scout::Unit",
  name: "Navori Scout",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: [],
  supportNotes: [],
  ruleBasis:
    "opp-037-221 / sfd-037-221; 131.2 (4 Energy), 148.2 (Unit), " +
    "809.1 (Deflect additional targeting cost, Stream B)",
  resolve: () => {},
};
registerCard(NavoriScout);

/**
 * Pouty Poro — ogn-013-298 / opp-013-298 (Fury). Unit.
 * Printed text: "[Deflect] (Opponents must pay [rainbow] to choose me with a
 * spell or ability.)"
 *
 * Data (authoritative card data, verified): 2 Energy, no Power, Might 2
 * (Fury). As with Navori Scout, Deflect is implemented by Stream B's mechanism,
 * so the definition is fully supported (`supportNotes` empty).
 */
export const PoutyPoro: CardDefinition = {
  entityId: "Pouty Poro::Unit",
  name: "Pouty Poro",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: [],
  supportNotes: [],
  ruleBasis:
    "ogn-013-298 / opp-013-298; 131.2 (2 Energy), 148.2 (Unit), " +
    "809.1 (Deflect additional targeting cost, Stream B)",
  resolve: () => {},
};
registerCard(PoutyPoro);

// ─── Round 13 Stream A: Repulse / Riposte (counter chain) ─────

/**
 * Riposte — sfd-206-221 (Spiritforged #206, Epic, Body/Order). Spell —
 * Reaction.
 *
 * Printed text: "[Reaction] (Play any time, even before spells and abilities
 * resolve.) Choose a friendly unit and a spell. Counter that spell and give
 * that unit +[M] equal to that spell's Energy cost this turn."
 *
 * attributes.energy=2, attributes.power=2, domains ["Body","Order"]):
 * 2 Energy + 2 Power, payable as either Body or Order Power
 * (135.2.e.6.c, declared via `powerDomains`).
 *
 * Targeting (355.9 / 355.9.a.1):
 *  - one friendly Board Unit (Base or Battlefield; the Champion Zone is
 *    Non-Board and is excluded by the shared `friendlyUnit` spec);
 *  - one ChainItem that is a spell (426.3, 1.5; old 425.3). The spell's controller is
 *    unrestricted: the printed text says "a spell", not "an enemy spell".
 *
 * Resolution:
 *  1. counterChainItem() (426.1) — the shared counter primitive.
 *  2. Only when the counter succeeded, add +Might equal to the countered
 *     spell's ENERGY cost (never its Power component) until end of turn.
 *     Rule 206.1: read the printed/copied cost via
 *     printedOrCopiedCostOf(); the `paidCost.energy` fallback is audit data
 *     for an unregistered source item and is not a rules-text cost override.
 *     A failed counter (already countered / gone) adds nothing.
 *
 * Rule basis: 159.2.b, 338.1.a.2 (Reaction), 355.9/355.9.a.1 (targets),
 * 426.1/426.1.a/426.3 (Counter, chain target; 1.5 numbering), 143.2.c/317.2.c ("this turn"),
 * 206.1 (cost reference), 135.2.e.6.c (multi-domain Power), 163/357.1.
 */
export const Riposte: CardDefinition = {
  entityId: "Riposte::Spell",
  name: "Riposte",
  cardType: "Spell",
  timing: ["reaction"],
  cost: {
    energy: 2,
    powerAmount: 2,
    powerDomain: "Body",
    powerDomains: ["Body", "Order"],
  },
  targets: [friendlyUnit],
  requiresChainTarget: true,
  chainTargetCountMin: 1,
  chainTargetCountMax: 1,
  validateChainTarget: (_state, targetItem) => {
    // Printed text: "Counter that spell" — a spell, not an ability, and an
    // already-countered spell is no longer a legal counter target (426.1.a).
    return targetItem.itemType === "spell" && targetItem.status !== "countered";
  },
  requires: [
    "reaction",
    "counter",
    "chain-target",
    "targeting",
    "buff",
    "temporary-modifier",
    "power-payment",
  ],
  supportNotes: [],
  // FROZEN-TEXT: 425.3 在 1.5 是 Reveal，链目标为 426.3；本串经 ChainItem.effectText

  ruleBasis:
    "sfd-206-221; rules 159.2.b, 338.1.a.2, 355.9, 355.9.a.1, 426.1, " +
    "426.1.a, 425.3, 143.2.c, 317.2.c, 206.1, 135.2.e.6.c, 163, 357.1", // RULE-DELETED-IN-1.5: 待语义复核
  resolve: (ctx) => {
    const { state, item } = ctx;
    const unitId = item.targetInstanceIds[0];
    const targetChainItemId = item.targetChainItemIds[0];
    if (!targetChainItemId) {
      ctx.log(`Riposte: no chain target — counter skipped`);
      return;
    }
    const targetItem = state.chain.find((c) => c.chainItemId === targetChainItemId);
    if (!targetItem) {
      ctx.log(`Riposte: chain target ${targetChainItemId} not found — no-op`);
      return;
    }

    // 426.1: counter first. If this fails, the Might clause does nothing.
    const ok = counterChainItem(
      state,
      targetChainItemId,
      item.chainItemId,
      item.entityId,
      item.controllerId,
    );
    if (!ok) {
      ctx.log(
        `Riposte: chain target ${targetChainItemId} already countered or not found — no counter, no Might (rule 426.1)`,
      );
      return;
    }
    ctx.log(`Riposte: countered chain item ${targetChainItemId} (rule 426.1)`);

    // Rule 206.1: the referenced cost is the spell's printed/copied cost.
    // paidCost is an audit fallback only when no definition/copy supplies it.
    const cost = printedOrCopiedCostOf(targetItem);
    const energyCost = cost?.energy ?? targetItem.paidCost?.energy ?? 0;

    // 359.3.e: a unit no longer on the Board is not affected; the counter
    // already happened and the Might instruction is ignored (no crash).
    if (!unitId || !isBoardUnit(state, unitId)) {
      ctx.log(
        `Riposte: friendly unit ${unitId ?? "(none)"} is no longer on the Board — Might instruction ignored (359.3.e)`,
      );
      return;
    }

    modifyMight(
      state,
      unitId,
      energyCost,
      "untilEndOfTurn",
      item.entityId,
      item.instanceId,
    );
    ctx.log(
      `Riposte: give ${unitId} +${energyCost} Might this turn (Energy cost of ${targetItem.entityId}; Power excluded)`,
    );
  },
};
registerCard(Riposte);

/**
 * Repulse — unl-106-219 (Unleashed #106, Uncommon, Body). Spell — Reaction.
 *
 * Printed text: "[Reaction] (Play any time, even before spells and abilities
 * resolve.) Choose a friendly unit at a battlefield. Counter an enemy spell
 * or ability that chooses it and no other friendly unit."
 *
 * attributes.energy=1, attributes.power=1, domains ["Body"]): 1 Energy +
 * 1 Body Power.
 *
 * Targeting (355.9 / 355.9.a.1): one friendly Board Unit AT A BATTLEFIELD —
 * the printed location requirement uses `friendlyUnitAtBattlefield`, so a Base
 * unit is not a legal regular target. The chain target (426.3, 1.5; old 425.3)
 * must be an
 * enemy spell or ability (spell, triggered ability or activated ability —
 * the card says "spell or ability", not "triggered ability") that chooses the
 * SAME unit. Chain targets identify chain occurrences, not board cards, so the
 * cross-reference to the caster's regular target is checked through the
 * `regularTargetInstanceIds` argument added by Round 13 Stream C3.
 *
 * Rule basis: 159.2.b, 338.1.a.2 (Reaction), 355.9/355.9.a.1 (targets),
 * 426.1/426.1.a/426.3 (Counter, chain target; 1.5 numbering), 163/357.1 (cost payment).
 */
export const Repulse: CardDefinition = {
  entityId: "Repulse::Spell",
  name: "Repulse",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 1, powerAmount: 1, powerDomain: "Body" },
  targets: [friendlyUnitAtBattlefield],
  requiresChainTarget: true,
  chainTargetCountMin: 1,
  chainTargetCountMax: 1,
  validateChainTarget: (state, targetItem, controllerId, regularTargetInstanceIds) => {
    // "an enemy spell or ability": the chain item must belong to the
    // opponent and be a spell or an ability. The card does not narrow
    // "ability" to triggered abilities, so activated abilities are included.
    if (targetItem.controllerId === controllerId) return false;
    if (
      targetItem.itemType !== "spell" &&
      targetItem.itemType !== "triggeredAbility" &&
      targetItem.itemType !== "activatedAbility"
    ) {
      return false;
    }

    // "that chooses it": the caster's regular target must be one of the
    // chain item's targets. The card's target spec already proves the unit is
    // friendly and at a battlefield; re-check both here so the predicate is
    // safe when called directly.
    const chosenId = regularTargetInstanceIds[0];
    if (chosenId === undefined) return false;
    const chosenUnit = findUnit(state, chosenId);
    if (!chosenUnit || chosenUnit.controllerId !== controllerId) return false;
    // "Choose a friendly unit at a battlefield": the unit must still be a
    // battlefield unit. Re-checked at resolution too (359.3.e), where a unit
    // moved back to Base no longer satisfies the targeting requirement.
    if (chosenUnit.zone !== "battlefield" || chosenUnit.battlefieldIndex === undefined) return false;
    if (!targetItem.targetInstanceIds.includes(chosenId)) return false;

    // "and no other friendly unit": other targets are fine only when they are
    // not friendly units (enemy units, gear/other card types, etc.).
    for (const id of targetItem.targetInstanceIds) {
      if (id === chosenId) continue;
      const unit = findUnit(state, id);
      if (unit && unit.controllerId === controllerId) return false;
    }
    return true;
  },
  requires: ["reaction", "counter", "chain-target", "targeting", "power-payment"],
  supportNotes: [],
  // FROZEN-TEXT: 425.3 在 1.5 是 Reveal，链目标为 426.3；本串经 ChainItem.effectText

  ruleBasis:
    "unl-106-219; rules 159.2.b, 338.1.a.2, 355.9, 355.9.a.1, 426.1, " +
    "426.1.a, 425.3, 163, 357.1", // RULE-DELETED-IN-1.5: 待语义复核
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetChainItemId = item.targetChainItemIds[0];
    if (!targetChainItemId) {
      ctx.log(`Repulse: no chain target — counter skipped`);
      return;
    }
    // Rule 359.3.e: re-check the target requirements at resolution with the
    // CURRENT state. If the chosen friendly unit is no longer at a battlefield
    // (or any other requirement stopped holding), the counter instruction is
    // ignored — no counter, no other effect.
    const targetItem = state.chain.find((c) => c.chainItemId === targetChainItemId);
    if (
      !targetItem ||
      !Repulse.validateChainTarget!(
        state,
        targetItem,
        item.controllerId,
        item.targetInstanceIds,
      )
    ) {
      ctx.log(
        `Repulse: chain target ${targetChainItemId} no longer meets targeting requirements at resolution — counter skipped (359.3.e)`,
      );
      return;
    }
    const ok = counterChainItem(
      state,
      targetChainItemId,
      item.chainItemId,
      item.entityId,
      item.controllerId,
    );
    if (ok) {
      ctx.log(`Repulse: countered chain item ${targetChainItemId} (rule 426.1)`);
    } else {
      ctx.log(`Repulse: chain target ${targetChainItemId} already countered or not found — no-op`);
    }
  },
};
registerCard(Repulse);

// ─── Round 13 Stream A5: Decree of Insight ───────────────────

/**
 * "an enemy Body unit" — an enemy Board Unit whose printed domains include
 * Body. The Champion Zone is Non-Board (108.3 / 355.9.a.1) and is excluded by
 * the shared board check.
 */
const enemyBodyUnit: TargetSpec = {
  description: "an enemy Body unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    if (!unit || !isUnitOnBoard(state, instanceId)) return false;
    if (unit.controllerId === controllerId) return false;
    return (unit.domains ?? []).includes("Body");
  },
};

/**
 * Decree of Insight — ven-061-166 (Vendetta #061, Rare, Mind). Spell — Reaction.
 *
 * Printed text: "[Reaction] (Play any time, even before spells and abilities
 * resolve.) Ignore [Deflect] while paying this spell's cost. Give an enemy
 * Body unit -5 [Might] this turn."
 *
 * energy=1, power=null, domains ["Mind"]): 1 Energy + 0 Power.
 *
 * Deflect ignore (809.1.c): the printed clause is a cost-payment exception for
 * THIS spell, so the entityId is registered in deflect.ts's module-level
 * registry at load time. `deflectTaxForTargets(..., "Decree of Insight::Spell")`
 * therefore returns 0 while every other caster still pays the normal tax.
 *
 * Rules:
 *   - 159.2.b / 338.1.a.2 (Reaction timing: legal in Closed State).
 *   - 355.9 / 355.9.a.1 (enemy Board Unit; Champion Zone excluded).
 *   - 143.2.c (modifyMight with duration "untilEndOfTurn").
 *   - 359.3.e.5: if the target leaves the Board before resolution, the Might
 *     instruction is safely ignored.
 */
export const DecreeOfInsight: CardDefinition = {
  entityId: "Decree of Insight::Spell",
  name: "Decree of Insight",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 1, powerAmount: 0, powerDomain: "Mind" },
  targets: [enemyBodyUnit],
  requires: ["targeting", "buff", "turn-expiration", "reaction"],
  supportNotes: [],
  ruleBasis:
    "ven-061-166; rules 159.2.b / 338.1.a.2 (reaction timing), 809.1.c " +
    "(ignore Deflect while paying this spell's cost), 355.9 / 355.9.a.1 " +
    "(enemy Body Board Unit), 143.2.c (temporary Might modifier), " +
    "359.3.e.5 (mistarget at resolution)",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    if (targetId !== undefined && isBoardUnit(state, targetId)) {
      modifyMight(
        state,
        targetId,
        -5,
        "untilEndOfTurn",
        "Decree of Insight::Spell",
        item.instanceId,
      );
      const unit = findUnit(state, targetId);
      ctx.log(
        `Decree of Insight: ${targetId} gets -5 [M] this turn (effective=${unit ? effectiveMight(state, unit) : 0})`,
      );
    } else {
      ctx.log(`Decree of Insight: target mistargeted — buff instruction ignored (359.3.e.5)`);
    }
  },
};
registerCard(DecreeOfInsight);

// Module-load registration: Decree ignores Deflect for its own play cost.
registerDeflectIgnoringCard("Decree of Insight::Spell");

/**
 * Repeatable "a unit" target for a text that instructs the same choice twice
 * and explicitly allows different objects ("Do this twice: Deal 3 to a unit.
 * (You can choose different units.)"). The printed parenthetical PERMITS the
 * same unit; it does not require distinctness. Board-only (Base or
 * Battlefield); the Champion Zone is Non-Board (108.3 / 355.9.a.1).
 *
 * `allowDuplicateAcrossGroups` is the only relaxation: within a group the
 * set stays duplicate-free (355.9); the second group may repeat the first
 * group's choice.
 */
const repeatableBoardUnitTarget: TargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  allowDuplicateAcrossGroups: true,
  isValid: (state, instanceId) => isUnitOnBoard(state, instanceId),
};

/**
 * Falling Star — ogn-029-298 (Origins #029, Rare, Fury). Spell — no timing
 * keyword (default: own Main Phase in a Neutral Open State, 310.1.a).
 *
 * Printed text: "Do this twice: Deal 3 to a unit. (You can choose different
 * units.)"
 *
 * Data (authoritative card image, cross-checked against
 * ["Fury"]): 2 Energy + 2 Fury Power.
 *
 * "Do this twice" is TWO independent instructions, each with its own
 * "a unit" choice (355.8). The parenthetical "(You can choose different
 * units.)" means the same unit may be chosen twice — modelled by
 * `TargetSpec.allowDuplicateAcrossGroups`; without it the second group would
 * be forced to a different unit.
 *
 * Resolution performs the instruction twice, re-checking each chosen target
 * immediately before its damage (359.3.e): a target that has left the Board
 * is unaffected by its instruction, while the other instruction still runs.
 * Two instructions on the SAME unit therefore deal 6 total, each as its own
 * DealAction (418.6.b attribution; lethal handled by Cleanup, 323.4).
 *
 * Rule basis: ogn-029-298; rules 310.1.a (default timing), 355.8/355.9
 * (independent repeated choices, cross-group duplicate allowed), 158.1
 * (instructions top to bottom), 359.3.e (re-check at resolution), 418.6.b
 * (damage attribution), 323.4 (lethal kill in Cleanup).
 */
export const FallingStar: CardDefinition = {
  entityId: "Falling Star::Spell",
  name: "Falling Star",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 2, powerAmount: 2, powerDomain: "Fury" },
  targets: [repeatableBoardUnitTarget, repeatableBoardUnitTarget],
  requires: [
    "targeting",
    "damage",
    "multi-target",
    "deal-action",
    "sequential-instructions",
    "power-payment",
    "default-timing",
  ],
  supportNotes: [],
  ruleBasis:
    "ogn-029-298; rules 310.1.a (default timing), 355.8/355.9 (two independent " +
    "unit choices; same unit allowed), 158.1 (ordered instructions), 359.3.e " +
    "(re-check each target at resolution), 418.6.b (damage attribution), " +
    "323.4 (lethal kill in Cleanup) — 'Do this twice: Deal 3 to a unit. " +
    "(You can choose different units.)'",
  resolve: (ctx) => {
    const { state, item } = ctx;
    // "Do this twice": exactly two instructions, each owning its choice.
    for (let i = 0; i < 2; i++) {
      const targetId = item.targetInstanceIds[i];
      // 359.3.e: an illegal/mistargeted instruction is ignored; the OTHER
      // instruction is still performed. Checking per instruction also means a
      // first target leaving the Board can never redirect the second damage.
      if (targetId === undefined || !isBoardUnit(state, targetId)) {
        ctx.log(
          `Falling Star: instruction ${i + 1} target ${targetId ?? "(none)"} mistargeted — damage ignored (359.3.e)`,
        );
        continue;
      }
      dealDamage(state, {
        sourceObjectId: "Falling Star::Spell",
        sourceType: "spell",
        responsiblePlayerId: item.controllerId as PlayerId,
        targetUnitId: targetId,
        baseAmount: 3,
        damageProperties: {},
        originatingEffectId: "Falling Star::Spell",
      });
      const unit = findUnit(state, targetId);
      ctx.log(
        `Falling Star: instruction ${i + 1} — deal 3 to ${targetId} (source=spell, responsible=${item.controllerId}) — damage now ${unit?.damage ?? 0}`,
      );
    }
  },
};
registerCard(FallingStar);

/**
 * Eager Drakehound — sfd-006-221 (Spiritforged #006, Common, Fury). Unit.
 *
 * Printed text: "I enter ready."
 *
 * Data (authoritative card image, cross-checked against
 * domains ["Fury"]): 3 Energy + 1 Fury Power; 3 Might; Fury.
 *
 * The only printed text is the entry-state replacement modelled by
 * CardDefinition.entersReady — the play path places it READY instead of the
 * rule 143.4 default exhausted entry. No triggered ability is involved (this
 * is not "When you play me, ready me"), so `resolve` is the standard Unit
 * no-op and there is no recorded gap.
 *
 * Rule basis: sfd-006-221; rules 143.4 (default exhausted entry replaced by
 * the printed "I enter ready"), 131/356.1 + 163 (cost payment), 108.3.d
 * (same entry state when played from the Champion Zone).
 */
export const EagerDrakehound: CardDefinition = {
  entityId: "Eager Drakehound::Unit",
  name: "Eager Drakehound",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Fury" },
  entersReady: true,
  targets: [],
  requires: ["ready", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "sfd-006-221; rules 143.4 (printed 'I enter ready' replaces the default " +
    "exhausted entry), 131/356.1 + 163 (Energy + Power payment), 108.3.d " +
    "(Champion Zone play uses the same entry state)",
  resolve: () => {},
};
registerCard(EagerDrakehound);

/**
 * Vanguard Attendant — ogs-016-024 (Proving Grounds #016, Common, Order). Unit.
 *
 * Printed text: "I enter ready."
 *
 * Data (authoritative card image, cross-checked against
 * domains ["Order"]): 6 Energy + 1 Order Power; 5 Might; Order.
 *
 * Same single entry-state replacement as Eager Drakehound: `entersReady`
 * makes the Unit enter READY (143.4 default overridden by the printed text).
 *
 * Rule basis: ogs-016-024; rules 143.4, 131/356.1 + 163, 108.3.d.
 */
export const VanguardAttendant: CardDefinition = {
  entityId: "Vanguard Attendant::Unit",
  name: "Vanguard Attendant",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Order" },
  entersReady: true,
  targets: [],
  requires: ["ready", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogs-016-024; rules 143.4 (printed 'I enter ready' replaces the default " +
    "exhausted entry), 131/356.1 + 163 (Energy + Power payment), 108.3.d " +
    "(Champion Zone play uses the same entry state)",
  resolve: () => {},
};
registerCard(VanguardAttendant);

/**
 * Convenience: does the definition allow playing in the given timing?
 *
 * Rule 308.1.a: Showdown Open State — only Action or Reaction keyword.
 * Rule 338.1.a.2: Closed State — only Reaction keyword.
 * Rule 310.1.a: Neutral Open own turn — all spells (default, action, reaction).
 */
export function allowsTiming(
  def: CardDefinition,
  timing: "neutralOpen" | "showdownOpen" | "closedExecute",
): boolean {
  const t = def.timing ?? [];
  if (timing === "closedExecute") return t.includes("reaction");
  if (timing === "showdownOpen") return t.includes("action") || t.includes("reaction");
  // Neutral Open State on the turn player's Main Phase: all timing types
  // are legal (default, action, reaction — rule 155/310.1.a).
  return t.length > 0;
}

/**
 * Icathian Rain — ogn-248-298 (Origins #248, Epic, Fury/Mind). Signature Spell
 * of Kai'Sa. Spell — no timing keyword (default: own Main Phase in a Neutral
 * Open State, 310.1.a).
 *
 * Printed text (authoritative card image): "Do this 6 times: Deal 2 to a unit.
 * (You can choose different units.)"
 *
 * energy 7, power 3, domains ["Fury", "Mind"]): 7 Energy + 3 Power. The three
 * red/blue Power pips are the multi-domain [C] shorthand (135.2.e.6.c): each
 * point may be paid with Fury OR Mind Power, declared through
 * `cost.powerDomains: ["Fury", "Mind"]`. Collapsing this to a single Fury
 * `powerDomain` would silently drop the Mind half of the printed cost.
 *
 * "Do this 6 times" is SIX independent instructions, each with its own
 * "a unit" choice (355.8). The parenthetical "(You can choose different
 * units.)" PERMITS repeating a previously chosen unit; it does not require
 * distinctness. Modelled with six 1-of-1 target groups, each carrying
 * `allowDuplicateAcrossGroups: true` (the Round 14 shared mechanism — reused,
 * not reimplemented). Within one group the choice stays a single object.
 *
 * Targets are Board Units only (Base or Battlefield); the Champion Zone is
 * Non-Board (108.3 / 108.3.b / 355.9.a.1) and never a candidate.
 *
 * Resolution performs the instruction six times, re-checking the chosen
 * target immediately before each Deal action (359.3.e). A target that has
 * left the Board before its instruction is skipped, while every other
 * instruction is still performed. Lethal damage does NOT remove a unit
 * mid-resolution: the trailing Cleanup (323.4) handles death after the whole
 * item resolves, so later instructions may still hit a lethally-damaged unit.
 *
 * Rule basis: ogn-248-298; rules 310.1.a (default timing), 355.8/355.9
 * (six independent repeated choices; cross-group duplicate allowed),
 * 135.2.e.6.c (Fury/Mind Power), 158.1 (instructions top to bottom),
 * 359.3.e (re-check each target at resolution), 418.6.b (damage attribution),
 * 323.4 (lethal kill in Cleanup).
 */
const icathianRainUnitChoice: TargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  allowDuplicateAcrossGroups: true,
  isValid: (state, instanceId) => isUnitOnBoard(state, instanceId),
};

const ICATHIAN_RAIN_INSTRUCTION_COUNT = 6;

export const IcathianRain: CardDefinition = {
  entityId: "Icathian Rain::Spell",
  name: "Icathian Rain",
  cardType: "Spell",
  timing: ["default"],
  cost: {
    energy: 7,
    powerAmount: 3,
    powerDomain: "Fury",
    powerDomains: ["Fury", "Mind"],
  },
  targets: Array.from(
    { length: ICATHIAN_RAIN_INSTRUCTION_COUNT },
    () => icathianRainUnitChoice,
  ),
  requires: [
    "targeting",
    "damage",
    "multi-target",
    "deal-action",
    "sequential-instructions",
    "power-payment",
    "default-timing",
  ],
  supportNotes: [],
  ruleBasis:
    "ogn-248-298; rules 310.1.a (default timing), 355.8/355.9 (six " +
    "independent unit choices; same unit allowed), 135.2.e.6.c (3 Power " +
    "payable with Fury or Mind), 158.1 (ordered instructions), 359.3.e " +
    "(re-check each target at resolution), 418.6.b (damage attribution), " +
    "323.4 (lethal kill in Cleanup) — 'Do this 6 times: Deal 2 to a unit. " +
    "(You can choose different units.)'",
  resolve: (ctx) => {
    const { state, item } = ctx;
    // "Do this 6 times": exactly six instructions, each owning its choice.
    for (let i = 0; i < ICATHIAN_RAIN_INSTRUCTION_COUNT; i++) {
      const targetId = item.targetInstanceIds[i];
      // 359.3.e: an illegal/mistargeted instruction is ignored; the OTHER
      // five are still performed. Re-checking per instruction also means a
      // target leaving the Board can never redirect a later instruction.
      if (targetId === undefined || !isUnitOnBoard(state, targetId)) {
        ctx.log(
          `Icathian Rain: instruction ${i + 1} target ${targetId ?? "(none)"} mistargeted — damage ignored (359.3.e)`,
        );
        continue;
      }
      dealDamage(state, {
        sourceObjectId: "Icathian Rain::Spell",
        sourceType: "spell",
        responsiblePlayerId: item.controllerId as PlayerId,
        targetUnitId: targetId,
        baseAmount: 2,
        damageProperties: {},
        originatingEffectId: "Icathian Rain::Spell",
      });
      const unit = findUnit(state, targetId);
      ctx.log(
        `Icathian Rain: instruction ${i + 1} — deal 2 to ${targetId} (source=spell, responsible=${item.controllerId}) — damage now ${unit?.damage ?? 0}`,
      );
    }
  },
};
registerCard(IcathianRain);

// ─── Round 16 Stream A: Shadows of the Past (all-trash targeting) ───

/**
 * Locate a Unit CARD in EITHER player's trash.
 *
 * 355.9.a.1: a "unit" in a Non-Board zone is a Unit CARD, so this deliberately
 * does NOT go through `findUnit` (which only sees Board units). 108.2: each
 * player owns a separate Trash, and the printed plural "trashes" makes both
 * buckets part of the candidate pool. Membership is by identity in a trash
 * array; the card's owner is irrelevant to membership (owner only routes the
 * destination, 107.6.f / 056.2). // RULE-LEGACY-1.1
 */
function unitInAnyTrash(
  state: GameState,
  instanceId: string,
): CardInstance | undefined {
  for (const player of state.players) {
    const card = player.trash.find((c) => c.instanceId === instanceId);
    if (card) return card;
  }
  return undefined;
}

/**
 * "up to 2 units from trashes" — 0..2 Unit cards drawn from BOTH players'
 * trashes (355.13: "up to N" allows zero targets, so the spell is playable
 * with no legal target at all). `isValid` is the authority on legality and
 * re-checks the zone (355.9.a.1) and the printed card type; `allTrashes` only
 * widens enumeration.
 */
const upToTwoUnitsFromAllTrashes: TargetSpec = {
  description: "up to 2 units from trashes",
  countMin: 0,
  countMax: 2,
  sourceZones: ["allTrashes"],
  isValid: (state, instanceId) => {
    const card = unitInAnyTrash(state, instanceId);
    return card !== undefined && card.zone === "trash" && card.cardType === "Unit";
  },
};

/**
 * Shadows of the Past — ven-103-166 (Vendetta #103, Uncommon, Chaos). Spell.
 * Printed text: "Return up to 2 units from trashes to their owners' hands."
 *
 * energy 3, power 1, domain ["Chaos"], no timing keyword): 3 Energy + 1 Chaos
 * Power. A keyword-less Spell is playable only in its controller's own Main
 * Phase in a Neutral Open State (310.1.a) — hence timing: ["default"].
 *
 * Targeting (355.8 / 355.9 / 355.13): ONE group, 0..2 members, drawn from both
 * players' Public Trashes (355.10.a) and restricted to Unit cards
 * (355.9.a.1). No same-name restriction; each member is a distinct object
 * (355.9). "up to 2" is countMin 0, so playing the spell with zero legal
 * targets is legal and resolves with no instruction performed.
 *
 * Resolution (359.3.e): each chosen card is re-checked IMMEDIATELY before its
 * own return. A card that has left the trash in the meantime is skipped
 * (359.3.e.5), while every other chosen card is still returned. The card goes
 * to its OWNER's hand (107.6.f / 056.2) via the single moveCardToZone // RULE-LEGACY-1.1
 * primitive — owner routing, not the spell's controller — and becomes a new
 * object (124). The spell itself is still on the Chain while resolving, so it
 * reaches its owner's trash only afterwards (359.3.d) and can never target
 * itself.
 *
 * Rule basis: ven-103-166; rules 310.1.a, 355.8, 355.9, 355.9.a.1, 355.10.a,
 * 355.13, 108.2, 359.3.e/359.3.e.5, 359.3.d, 107.6.f / 056.2, 124. // RULE-LEGACY-1.1
 */
export const ShadowsOfThePast: CardDefinition = {
  entityId: "Shadows of the Past::Spell",
  name: "Shadows of the Past",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 3, powerAmount: 1, powerDomain: "Chaos" },
  targets: [upToTwoUnitsFromAllTrashes],
  requires: ["targeting", "return-to-hand", "multi-target", "power-payment"],
  supportNotes: [],
  ruleBasis:
    // RULE-LEGACY-1.1: v1.1 编号（core-20261009 已重编号），原号保留，字符串内容未改。
    "ven-103-166; rules 310.1.a, 355.8, 355.9, 355.9.a.1, 355.10.a, 355.13, " +
    "108.2, 359.3.e, 359.3.e.5, 359.3.d, 107.6.f / 056.2, 124 — " +
    "'Return up to 2 units from trashes to their owners' hands.'",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const seen = new Set<string>();
    for (const targetId of item.targetInstanceIds) {
      // 355.9: validation rejects duplicates; skip defensively so a repeated
      // id can never return the same object twice.
      if (seen.has(targetId)) {
        ctx.log(`Shadows of the Past: duplicate target ${targetId} — ignored (355.9)`);
        continue;
      }
      seen.add(targetId);
      // 359.3.e.2 / 359.3.e.5: still a Unit card in one of the two trashes?
      const card = unitInAnyTrash(state, targetId);
      if (card === undefined || card.zone !== "trash" || card.cardType !== "Unit") {
        ctx.log(
          `Shadows of the Past: target ${targetId} mistargeted — return ignored (359.3.e.5)`,
        );
        continue;
      }
      const ownerId = card.ownerId;
      moveCardToZone(state, card, "hand", { toPlayer: "owner" });
      ctx.log(
        `Shadows of the Past: returned ${targetId} from trash to owner ${ownerId}'s hand`,
      );
    }
  },
};
registerCard(ShadowsOfThePast);
// ─── Round 16 Stream C: Weaponmaster ─────────────────────────

/**
 * Veteran Poro — (Body). Unit.
 * Printed text: "[Weaponmaster] (When you play me, you may [Equip] one of your
 * Equipment to me for [A] less, even if it's already attached.)"
 *
 * Data: 2 Energy, 0 Power, Might 2.
 *
 * The keyword is implemented by the `pendingWeaponmaster` pause in actions.ts
 * plus the `chooseWeaponmasterEquip` action; the definition only declares the
 * keyword. No other clause — FULLY supported.
 */
export const VeteranPoro: CardDefinition = {
  entityId: "Veteran Poro::Unit",
  name: "Veteran Poro",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  weaponmaster: true,
  requires: ["gear-attach", "equip-attach", "weaponmaster"],
  supportNotes: [],
  ruleBasis:
    "evidence:weaponmaster (optional Equip for [A] less, even if already attached); " +
    "818.1.c.2 (Equip); 434/435 (Attach/Detach)",
  resolve: () => {},
};
registerCard(VeteranPoro);

// ─── Round 17 Stream A: simple [Weaponmaster] units ───────────

/**
 * The three units below have exactly one printed ability — [Weaponmaster] —
 * and no other printing. They reuse the Round 16 `pendingWeaponmaster` pause
 * and `chooseWeaponmasterEquip` action unchanged; the definitions only declare
 * the keyword, their printed cost and identity.
 *
 * Data (authoritative card images):
 *  - Combat Chef    — Body,  5 Energy, Might 5
 *  - Master Bingwen — Chaos, 6 Energy, Might 6
 *  - Sentinel Adept — Fury,  3 Energy, Might 3
 *
 * No remainder clause => FULLY supported (`supportNotes: []`).
 */
export const CombatChef: CardDefinition = {
  entityId: "Combat Chef::Unit",
  name: "Combat Chef",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  weaponmaster: true,
  requires: ["gear-attach", "equip-attach", "weaponmaster"],
  supportNotes: [],
  ruleBasis:
    "evidence:weaponmaster (optional Equip for [A] less, even if already attached); " +
    "818.1.c.2 (Equip); 434/435 (Attach/Detach)",
  resolve: () => {},
};
registerCard(CombatChef);

export const MasterBingwen: CardDefinition = {
  entityId: "Master Bingwen::Unit",
  name: "Master Bingwen",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  weaponmaster: true,
  requires: ["gear-attach", "equip-attach", "weaponmaster"],
  supportNotes: [],
  ruleBasis:
    "evidence:weaponmaster (optional Equip for [A] less, even if already attached); " +
    "818.1.c.2 (Equip); 434/435 (Attach/Detach)",
  resolve: () => {},
};
registerCard(MasterBingwen);

export const SentinelAdept: CardDefinition = {
  entityId: "Sentinel Adept::Unit",
  name: "Sentinel Adept",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  weaponmaster: true,
  requires: ["gear-attach", "equip-attach", "weaponmaster"],
  supportNotes: [],
  ruleBasis:
    "evidence:weaponmaster (optional Equip for [A] less, even if already attached); " +
    "818.1.c.2 (Equip); 434/435 (Attach/Detach)",
  resolve: () => {},
};
registerCard(SentinelAdept);


registerR85Batch17GlobalDefinitions();


registerR85Batch18GlobalDefinitions();


registerR85Batch19GlobalDefinitions();


registerR85Batch20GlobalDefinitions();

// PLAYED-FROM-ZONE — Rek'Sai - Breacher (sfd-029-221): printed [Accelerate] + the non-hand grant.
registerPlayedFromZoneGrantCards();


registerR85Batch21GlobalDefinitions();


// the God-Willow is already owned by cards-b1b-first-batch; Blossoming
// Dreamroot is RAD-only and deliberately excluded.
registerR85Batch22GlobalDefinitions();


registerR85Batch23GlobalDefinitions();
registerP1aEntryReadyDefinitions();
registerP1bBatch1Definitions();
registerP1b2aDefinitions();
registerR85Batch24GlobalDefinitions();
registerFBLedgerCards();
// TURN-HISTORY — Prepared Neophyte / Wily Newtfish / Raging Soul (cards-turn-ledger.ts).
registerTurnLedgerCards();
registerR86ShadowWatcherGlobalDefinitions();
registerR85Batch25GlobalDefinitions();


registerR85Batch26GlobalDefinitions();

// Astral Heron (ven-044-166) — "next card costs less" via the shared discount mechanism.
registerAstralHeronDefinitions();


registerR85Batch27All();

// Score-condition slice: Trapping Grounds (battlefield).
registerR85ScoreConditionCards();


registerR85Batch28All();


registerR85Batch29All();


registerR85Batch30All();

// Time Warp (ogn-122-298) — Additional Turn queue (734–738) + banish on resolution.
registerTimeWarpAll();

// The List (unl-138-219) - name-a-tag play-time choice (759-763) + tag-filtered -2 Might activation.
registerTheListAll();


registerR85Batch31All();


registerR85Batch32All();

// AKALI-1 — Akali, Deadly Weapon (Empower 2E+1 Fury, moved-to/from trigger, +1 Might while Empowered).
registerAkaliDeadlyWeaponAll();

// Prod P3 — Deflect cluster (3 registered; 9 BLOCKED_MECHANISM, see cards-prod-p3.ts).
registerProdP3All();

// Completion Pass lane R1 — batch card registration (cards-completion-r1.ts).
registerCompletionR1All();

// Completion Pass lane R2 — batch card registration (cards-completion-r2.ts).
registerCompletionR2All();

// Completion Pass lane R3 — batch card registration (cards-completion-r3.ts).
registerCompletionR3All();

// Completion Pass lane R4 — batch card registration (cards-completion-r4.ts).
registerCompletionR4All();

// Completion Pass lane R5 — batch card registration (cards-completion-r5.ts).
registerCompletionR5All();

// Completion Pass lane R6 — declarative batch registration (cards-completion-r6.ts).
registerCompletionR6All();
registerSettBrawler();
registerRuinRunner();
registerTryndamereBarbarian();
registerWhirlwind();
registerR85M3SelectionCards();
registerM4DelayedControlCards();
registerSanctionCard();
// Imperial Decree (ogn-221-298): turn-scoped "takes damage this turn, kill it" watch.
registerImperialDecreeCard();
// Lotus L5: Lotus Trap (PARTIAL: [Hidden] mode unsupported) joins the default registry.
registerLotusTrapCard();
// Glowstone G2: Glowstone (ven-133-166) joins the default registry.
registerGlowstoneCard();
// Batch A: Darius Hand of Noxus (Legend) + Shepherd's Heirloom (Gear) join the default registry.
registerR85BatchA();
registerR85BatchB1();
// CARDS-B1: Pack of Wonders (ogn-181-298) joins the default registry (composable gear/unit/hidden target).
registerPackOfWonders();
registerVexFacedownCards();
registerR85BatchB2();

// Forced-play consumer: Bone Skewer (cards-look-hand.ts) joins the default registry.
registerBoneSkewer();
registerCard({ ...AsheFocused, entityId: "Ashe Focused::Unit" });
registerTideturner();

// Nth-time Move Condition: Yasuo Windrider (383.2.a) joins the default registry.
registerYasuoWindrider();

// Repeat grant: Temporal Portal (820) joins the default registry.
registerTemporalPortal();

// Reveal / banish / free play: Blind Fury (cards-blind-fury.ts) joins the
// default registry. Registering it LAST keeps every earlier batch's relative
// order untouched; only the census count moves (477 -> 478).
registerBlindFury();
registerVoidRush();

// PROD P2 keyword batch (Empower cluster + simple keyword Units/Gear) joins the default registry.
registerProdP2All();
// PROD P4 Empower batch (Hextech Disc). Registered after every earlier batch.
registerProdP4All();

// Turn-history: Crumbling Sands joins the default registry.
registerCard(CrumblingSands);
registerCard(CrescentGuardian);

// P1 production pilot: Annie Dark Child Starter + Annie Dark Child (cards-prod-p1.ts).
// Registered LAST so every earlier batch's relative order is untouched.
registerProdP1Definitions();
// BATTLEFIELD-FAMILY-1: Targon's Peak (delayed ready-runes) + Abandoned Hall (spellPlayed routed to the player who played). Registered LAST.
registerBattlefieldFamily1Definitions();
// PROD P5 combat-keyword batch (Shen Eye of Twilight, Lee Sin Ascetic; W4x: loser Eye of Twilight retired) joins the default registry.
registerProdP5All();

// PROD X1 first batch (Arcane Shift, Spectral Matron) joins the default registry.
registerProdX1All();

// DIANA-R2 P2: Hard Bargain (counter unless its controller pays 2, Repeat 2) joins the default registry.
registerHardBargain();
registerDianaR3Cards();

// FIZZ-R2: Fizz Trickster (canonical `Fizz Trickster::Unit`) joins the default registry.
registerFizzTricksterAll();

// PROD CM — static cost modification family (Empower / activated-ability live Energy reduction).
registerProdCmAll();
// PROD W1 — first 50-card batch subset (5 registered; see cards-prod-w1.ts PROD_W1_BLOCKED).
registerProdW1All();
// Deck-blockers B1: Forgefire Cape + Shurelya's Requiem (Gear) join the default
// registry. Appended LAST so no earlier registration moves; census pins untouched.
registerDeckBlockersB1();

// Auto B3 (READY 11 batch, 7 registered; 4 BLOCKED — see cards-auto-b3.ts header). Appended LAST.
registerCardsAutoB3();
// Auto B4 (Yuumi Magical Cat, Marching Orders) joins the default registry. Appended LAST.
registerAutoB4();
import { registerAutoB4 } from "./cards-auto-b4.js";

// G1 first 50-card batch (cards-g1.ts) joins the default registry. Appended LAST.
import { registerCardsG1 } from "./cards-g1.js";
registerCardsG1();
// G2 batch (cards-g2.ts): Jayce Hammer in Hand, Repair Specialist, Ancient Warmonger. Appended LAST.
import { registerG2All } from "./cards-g2.js";
registerG2All();


import { registerProdB4 } from "./cards-prod-b4.js";
registerProdB4();
// G3 batch (cards-prod-b3.ts): Gearhead, Poppy Keeper of the Hammer. Appended LAST.
import { registerProdB3All } from "./cards-prod-b3.js";
registerProdB3All();
import { registerProdMtAll } from "./cards-prod-mt.js";
registerProdMtAll();
import { registerProdMvAll } from "./cards-prod-mv.js";
registerProdMvAll();
// P3 play-from-non-hand family (cards-prod-nh.ts): The Harrowing, Soulgorger, Flame Chompers,
// Portal Rescue, Thrill of the Hunt, Temporal Breach. Appended LAST.
import { registerProdNhAll } from "./cards-prod-nh.js";
registerProdNhAll();

// PROD W2 batch 2 (cards-prod-w2.ts): Herald of the Emperor, Lulu, Siren's Song (W4x: loser Master of Shadows retired; winner = Zed Master of Shadows).
// Appended LAST.
import { registerProdW2All } from "./cards-prod-w2.js";
import { registerAdmission4All } from "./cards-admission4.js";
registerProdW2All();
registerAdmission4All();
import { registerSpiritWheel } from "./cards-spirit-wheel.js"; registerSpiritWheel();
import { registerD3Cards } from "./cards-d3.js"; registerD3Cards();
// W3 batch (cards-prod-w3.ts): Eclipse Herald, Leona Radiant Dawn. Appended LAST.
import { registerProdW3All } from "./cards-prod-w3.js";
registerProdW3All();

// F-D W1 batch (cards-prod-fd.ts): Sea Monkey, Masa Crashing Thunder, Pyke Dockside Butcher, Poppy Paragon, Oasis Raider, Pakaa Protector. Appended LAST.
import { registerProdFdAll } from "./cards-prod-fd.js";
registerProdFdAll();

// G-A Empowered predicate batch (cards-prod-ga.ts): Shock Blast, Tools of Empire. Appended LAST.
import { registerProdGaAll } from "./cards-prod-ga.js";
registerProdGaAll();
import { registerEmpowerLegends } from "./cards-empower-legends.js";
registerEmpowerLegends();


// Ornn's Forge (sfd-213-221) — Battlefield registration + controller-scoped Gear discount
// (cost-modification.ts::ornnsForgeGearDiscountFor). Appended LAST.
import { registerUnblockOrnnsForge } from "./cards-unblock-ornns-forge.js";
registerUnblockOrnnsForge();

// BB2 PRIMITIVE-BATCH-1 (cards-bb2-prim1.ts): Monch, Corrupted Dragon, Leona - Zealot,
// Breakneck Mech — EntersReady / conditional-cost predicates. Appended LAST.
import { registerBb2Prim1All } from "./cards-bb2-prim1.js";
registerBb2Prim1All();

// CARDS-C2: Last Rites (sfd-150-221) - Equip with a Recycle-from-trash component (818.1.c.3). Appended LAST.
import { registerLastRites } from "./cards-last-rites.js";
import { isFaceUpUnit, isUnitInstance } from "./unit-type.js";
registerLastRites();
// LOOK-AT-EXPRESSION (class B): Ivern Nurturer + Ornn Blacksmith, wired to the
// general look-at declaration. MUST run before registerP0a("default") so the real
// definitions win over the printed NOT_IMPLEMENTED stubs.
import { registerLookAtCardDefinitions } from "./cards-look-at.js";
registerLookAtCardDefinitions();
import { registerForgeOfTheFuture } from "./cards-forge-of-the-future.js";
registerForgeOfTheFuture();
import { AltarOfMemories } from "./cards-altar-of-memories.js";
registerCard(AltarOfMemories);
import { RoyalEntourage } from "./cards-royal-entourage.js";
registerCard(RoyalEntourage);
import { registerP0a } from "./cards-p0a.js";
import { Dominus } from "./cards-dominus.js";
registerCard(Dominus);
import { registerBclassBindings } from "./cards-bclass-bind.js";
import { registerGangplankNaval } from "./cards-gangplank.js";
import { registerT10All } from "./cards-t10.js";
registerBclassBindings();
registerGangplankNaval();
registerT10All();
import { registerRelationParameterCards } from "./cards-relparams.js";
registerRelationParameterCards();
import { registerEventLocationCards } from "./cards-event-location.js";
registerEventLocationCards();
import { registerStatusPaymentCards } from "./cards-status-payment.js";
registerStatusPaymentCards();
for (const [name, energy, powerDomain, printing, discount] of [
  ["Void Drone", 3, "Fury", "sfd-010-221", { source: "self", cardType: "Unit", from: "outsideOwnHand", energy: 2, minimumEnergy: 0 }],
  ["Herald of Scales", 4, "Body", "ogn-140-298", { source: "friendlyBoard", cardType: "Unit", tag: "Dragon", energy: 2, minimumEnergy: 1 }],
  ["Stargazer", 5, "Chaos", "ven-098-166", { source: "friendlyBoard", cardType: "Spell", from: "ownTrash", keyword: "Flow", energy: 2, minimumEnergy: 1 }],
  ["Eager Apprentice", 3, "Mind", "ogn-084-298", { source: "friendlyBattlefield", cardType: "Spell", energy: 1, minimumEnergy: 1 }],
] as const) {
  registerCard(declarativeCard({ entityId: `${name}::Unit`, name, cardType: "Unit", cost: { energy, powerAmount: 0, powerDomain },
    targets: [], requires: ["cost-modification"], playEnergyDiscount: discount, ruleBasis: `core-20261009: ${printing} / 356.4.c / 356.6`,
  }, []));
}
import { registerSpiritsRefuge } from "./cards-spirits-refuge.js";
registerSpiritsRefuge();
import { registerB19bCards } from "./cards-b19b.js";
registerB19bCards();
import { registerHideCards } from "./cards-hide.js"; registerHideCards();
import { registerB19cCards } from "./cards-b19c.js"; registerB19cCards();import { findReadyableObject } from "./cards-jayce-brilliant-inventor.js";
const mixedReady: TargetSpec = { description: "up to 4 units, gear, and/or runes", countMin: 0, countMax: 4, cardTypes: ["Unit", "Gear", "Rune"],
  isValid: (state, id) => ["Unit", "Gear", "Rune"].includes(findReadyableObject(state, id)?.cardType ?? ""),
};

registerCard(declarativeCard({
  entityId: "Acceleration Gate::Spell", name: "Acceleration Gate", cardType: "Spell",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Mind", powerDomains: ["Mind", "Body"] },
  targets: [mixedReady], requires: ["targeting", "ready", "power-payment"],
  ruleBasis: "core-20261009: ven-150-166 — Ready up to 4 units, gear, and/or runes. 355.7 / 355.9 / 355.13 / 416.1.",
}, [{ op: "ready", target: mixedReady }]));
import { keywordGrantText } from "./keyword-grant-expression.js";
const squareUpGrant = { keyword: "Assault", level: 4, scope: { kind: "chosen", duration: "untilEndOfTurn" } } as const;

registerCard(declarativeCard({
  entityId: "Square Up::Spell", name: "Square Up", cardType: "Spell",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Fury" },
  repeatCost: { energy: 0, powerAmount: 0, powerDomain: "Fury", discardCost: { count: 1, optional: false } },
  targets: [anyUnit], requires: ["targeting", "repeat", "assault", "temporary-modifier"],
  ruleBasis: "core-20261009: unl-017-219 — Repeat: Discard 1. Give a unit Assault 4 this turn. 820 / 423.1 / 807.2 / 317.2.c.",
}, [{ op: "grantKeyword", target: anyUnit, keyword: keywordGrantText(squareUpGrant), duration: squareUpGrant.scope.duration }]));
const buffedUnit = { description: "the friendly unit you buffed", countMin: 1, countMax: 1, boundTo: "eventSubject", isValid: friendlyUnit.isValid } satisfies TriggerTargetSpec;

registerCard(declarativeCard({
  entityId: "Mistfall::Gear", name: "Mistfall", cardType: "Gear",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Body" }, targets: [], requires: ["triggered-ability", "ready", "power-payment"],
  ruleBasis: "core-20261009: ogn-152-298 — When you buff a friendly unit, you may pay Body and exhaust this to ready it. 383.3.a / 427.1.b / 416.1.",
  triggeredAbilities: [{ when: "buffed", captureEventSource: true, optional: true, targets: [buffedUnit],
    cost: { energy: 0, powerAmount: 1, powerDomain: "Body", exhaustSelf: true },
    ruleBasis: "core-20261009: 383.3.a / 403.1 / 383.2.c — optional cost; it is bound to the buff event's friendly subject.",
    effects: [{ op: "ready", target: buffedUnit }],
  }],
}, []));
import { registerB20Cards } from "./cards-b20.js";
registerB20Cards();
import { registerB21Cards } from "./cards-b21.js"; registerB21Cards();
import { registerCataclysmCards } from "./cards-cataclysm.js"; registerCataclysmCards();
import { registerUdyrWildman } from "./cards-udyr-wildman.js"; registerUdyrWildman();
import { registerJayceManOfProgress } from "./cards-jayce-man-of-progress.js"; registerJayceManOfProgress();
import { registerFallenFeline } from "./cards-fallen-feline.js"; registerFallenFeline();
import { registerEzrealProdigy } from "./cards-ezreal-prodigy.js"; registerEzrealProdigy();
import { registerGrimResolve } from "./cards-grim-resolve.js"; registerGrimResolve();
import { registerWildClaw } from "./cards-wild-claw.js"; registerWildClaw();
import { registerEffectiveChampions } from "./cards-effective-champions.js"; registerEffectiveChampions();
import { Iascylla } from "./cards-iascylla.js";
registerCard(Iascylla);
import { registerValleyOfIdols } from "./cards-valley-of-idols.js";
registerValleyOfIdols();
import { registerDuskRoseLab } from "./cards-dusk-rose-lab.js";
registerDuskRoseLab();
import { registerVeiledTemple } from "./cards-veiled-temple.js";
registerVeiledTemple();
import { registerAltarOfBlood } from "./cards-altar-of-blood.js";
registerAltarOfBlood();
import { registerRisenAltarAndThreshold } from "./cards-bf-risen-threshold.js";
registerRisenAltarAndThreshold();
import { registerDreamingTree, registerTreasureTrove } from "./cards-trove-dreamtree.js";
registerTreasureTrove();
registerDreamingTree();
import { registerAzirAscendant } from "./cards-azir-ascendant.js";
registerAzirAscendant();
import { SpriteCall } from "./cards-r78-tokens.js";
registerCard(SpriteCall);
import { registerGardensOfBecoming } from "./cards-bf-gardens-becoming.js";
registerGardensOfBecoming();
import { registerMysticVortex } from "./cards-bf-mystic-vortex.js";
registerMysticVortex();
import { registerInstructedContinuations } from "./cards-instructed-continuation.js";
registerInstructedContinuations();
import { registerRocketTrashTrigger } from "./cards-trash-triggers.js";
registerRocketTrashTrigger();
import { registerNextPlayCards } from "./cards-next-play.js";
registerNextPlayCards();
import { registerResolutionDecisionSpells } from "./cards-resolution-decision.js";
registerResolutionDecisionSpells();
import { registerResonatingStrike } from "./cards-facedown-choices.js";
registerResonatingStrike();

import { registerTargetPriceCards } from "./cards-target-price.js";
registerTargetPriceCards();
import { registerPaymentPriceUnits } from "./cards-payment-price.js";
registerPaymentPriceUnits();
import { registerPhysicalPayerCards } from "./cards-physical-payer.js";
registerPhysicalPayerCards();
import { registerZileanTimeMage } from "./cards-token-play-proposal.js";
registerZileanTimeMage();
import { registerAttachmentUnits } from "./cards-attachment.js";
registerAttachmentUnits();
import { registerTurnEventListenerSpells } from "./cards-turn-event-listener.js";
registerTurnEventListenerSpells();
import { registerSivirAmbitious } from "./cards-sivir-ambitious.js";
registerSivirAmbitious();
registerCard({
  entityId: "Mageseeker Warden::Unit", name: "Mageseeker Warden", cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Calm" }, targets: [], requires: ["continuous-effect"],
  ruleBasis: "core-20261009: ogn-070-298 / 355.2, 369.3, 416.1 — While I'm at a battlefield, opponents can only play units to their base and spells and abilities can't ready enemy units and gear.",
  opponentsPlayUnitsOnlyToBaseAtBattlefield: true,
  preventsReadyAtBattlefield: (source, recipient, cause) => cause !== undefined && source.controllerId !== recipient.controllerId,
  resolve: () => {},
});
import { registerRebuttal } from "./cards-rebuttal.js";
registerRebuttal();
import { registerSymbolOfTheSolari } from "./cards-combat-tie.js";
registerSymbolOfTheSolari();
import { registerIvernFriendToAll } from "./cards-chosen-tag.js";
registerIvernFriendToAll();
import { moveTaxUnits } from "./cards-move-tax.js";
for (const definition of moveTaxUnits) registerCard(definition);
import { curtainCall } from "./cards-curtain-call.js";
registerCard(curtainCall);
import { registerHallowedTomb } from "./cards-hallowed-tomb.js";
registerHallowedTomb();
import { kaisaEvolutionary } from "./cards-mind-trash-play.js";
registerCard(kaisaEvolutionary);
import { swainVisionary } from "./cards-swain-visionary.js";
registerCard(swainVisionary);
import { registerMindExtras } from "./cards-mind-extras.js";
registerMindExtras();
import { registerFurySplit } from "./cards-fury-split.js";
registerFurySplit();
import { registerUnlicensedArmory } from "./cards-unlicensed-armory.js";
registerUnlicensedArmory();
registerCard({
  entityId: "Noxus Saboteur::Unit", name: "Noxus Saboteur", cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Fury" }, targets: [], requires: ["hidden"],
  prohibitsOpponentHiddenRevealHere: true, supportNotes: [],
  ruleBasis: "core-20261009: ogn-018-298 / 422.4, 811.1.b. Opponents cannot reveal their hidden cards here.",
  resolve: () => {},
});
import { registerMindResidual } from "./cards-mind-residual.js";
registerMindResidual();
import { registerOrderProduction } from "./cards-order-production.js";
registerOrderProduction();
// P2-4 Calm: additive declaration registrations, before registration-only fallbacks.
import { registerCalmProduction } from "./cards-calm-production.js";
registerCalmProduction();
import { registerChaosProduction } from "./cards-chaos-production.js";
registerChaosProduction();
registerP0a("default");
import "./cards-sett-printings.js";
import "./cards-legend-probe-printings.js";
import { copyBearerRulesText } from "./copy.js";
