/**
 * PROD W1 — first 50-card production batch, the subset that existing primitives can express.
 *
 * Registered GLOBALLY (default registry) through `registerProdW1All()`, called once from
 * `cards-real.ts`. Every definition is built only from existing helpers; no new op, no new
 *
 * REGISTERED (6):
 *   Not So Fast::Spell          Spell 2E 1 Calm. [Reaction] Counter an enemy spell or ability that
 *                               chooses a friendly unit or gear. Defy-shaped counter (targetless
 *                               regular target, chain-target predicate on the chain item).
 *   Mischievous Marai::Unit     Unit 2E Fury, 2 Might. [Hidden] + "When you play me to a battlefield,
 *                               deal 2 to an enemy unit here." Teemo Scout's Hidden shape + Stoic
 *                               Ferryman's battlefield-play gate + enemyUnitHere target.
 *   Volibear Relentless Storm::Legend
 *                               Legend (Body/Fury). "When you play a [Mighty] unit, you may exhaust
 *                               me to channel 1 rune exhausted." LeBlanc-style Legend-zone trigger
 *                               with cost-within-instruction exhaustSelf.
 *   Renata Glasc Mastermind::Unit
 *                               Champion Unit 5E Mind, 4 Might. Two activated abilities, both usable
 *                               only while Renata is at a Battlefield (extraUseCondition):
 *                               [1 Energy + Mind]: Draw 1. [4 Energy + 4 Mind], [Exhaust]: Score 1 point.
 *   Eclipse Herald::Unit        Unit 7E 1 Calm, 7 Might. "When you stun an enemy unit, ready me and give
 *                               me +1 Might this turn." Source-other `stunInflicted` (S1 seam).
 *   Raging Firebrand::Unit      Unit 6E 1 Fury, 4 Might. Grants a five-Energy credit for the next spell this turn.
 *
 * NOT in this module — see `PROD_W1_BLOCKED` below for the file:line evidence.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { ActivatedAbilitySpec } from "./activated.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { dealDamage, drawCards, findUnit, modifyMight, readyUnit, counterChainItem } from "./effects.js";
import { prohibitCardPlaysThisTurn } from "./play-lock.js";
import { attachedGearOf, findBoardCard } from "./gear.js";
import { channelRunes } from "./resources.js";
import { gainPoints } from "./scoring.js";
import { isMighty } from "./mighty.js";
import { enemyUnitHere } from "./cards-r85-batch18.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { UNIT_PLAYED_TRIGGER_WHEN } from "./triggers.js";
import { isUnitInstance } from "./unit-type.js";
import { grantNextCardDiscount } from "./next-card-discount.js";

// ─── Shared helpers ─────────────────────────────────────────

/** Printed-value cards are registered once; re-running the pass is a no-op. */
function registerOnce(def: CardDefinition): void {
  if (!hasCardDefinition(def.entityId)) registerCard(def);
}

/**
 * A Board card that a chain item may name: a Board Unit (Base or Battlefield, 355.9.a.1), a Battlefield
 * Gear (deploy), or a Gear attached to a Board Unit (148.2).
 */
function boardCardOf(state: GameState, instanceId: string): CardInstance | undefined {
  const direct = findUnit(state, instanceId) ?? findBoardCard(state, instanceId);
  if (direct) return direct;
  for (const p of state.players) {
    for (const unit of p.base) {
      const gear = attachedGearOf(state, unit).find((g) => g.instanceId === instanceId);
      if (gear) return gear;
    }
  }
  for (const bf of state.battlefields) {
    for (const unit of bf.units) {
      const gear = attachedGearOf(state, unit).find((g) => g.instanceId === instanceId);
      if (gear) return gear;
    }
  }
  return undefined;
}

// ─── 1. Not So Fast (Spell) ─────────────────────────────────

export const NOT_SO_FAST_ENTITY_ID = "Not So Fast::Spell";

/**
 * Not So Fast — [Reaction] Counter an enemy spell or ability that chooses a friendly unit or gear.
 *
 * Rule basis: 159.2.b / 338.1.a.2 (Reaction timing), 426.1 / 426.3 (counter a chain item; the chain
 * target is an item already on the Chain), 355.9 (the chain item's chosen targets), 163 / 357.1 (cost).
 * "chooses": the enemy item's chosen target list contains a Board object controlled by the caster;
 * the item must be an enemy spell or ability (spell, triggered or activated — as Repulse, 159.2.b).
 */
export const NotSoFast: CardDefinition = {
  entityId: NOT_SO_FAST_ENTITY_ID,
  name: "Not So Fast",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 2, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requiresChainTarget: true,
  chainTargetCountMin: 1,
  chainTargetCountMax: 1,
  validateChainTarget: (state, targetItem, controllerId) => {
    if (targetItem.controllerId === controllerId) return false;
    if (
      targetItem.itemType !== "spell" &&
      targetItem.itemType !== "triggeredAbility" &&
      targetItem.itemType !== "activatedAbility"
    ) {
      return false;
    }
    return targetItem.targetInstanceIds.some((id) => {
      const card = boardCardOf(state, id);
      return (
        card !== undefined &&
        card.controllerId === controllerId &&
        (card.cardType === "Unit" || card.cardType === "Gear")
      );
    });
  },
  requires: ["reaction", "counter", "chain-target", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Not So Fast; '[Reaction] Counter an enemy spell or ability that chooses a friendly unit " +
    "or gear.' — 159.2.b / 338.1.a.2 (Reaction), 426.1 / 426.3 (counter a chain item), 355.9 (chosen " +
    "targets of the chain item), 163 / 357.1 (1 Energy + 1 Calm Power, paid at play).",
  resolve: (ctx: ResolveContext) => {
    const targetChainItemId = ctx.item.targetChainItemIds[0];
    if (!targetChainItemId) {
      ctx.log("Not So Fast: no chain target — counter skipped");
      return;
    }
    const ok = counterChainItem(ctx.state, targetChainItemId, ctx.item.chainItemId, ctx.item.entityId, ctx.item.controllerId);
    ctx.log(
      ok
        ? `Not So Fast: countered chain item ${targetChainItemId} (426.1)`
        : `Not So Fast: chain target ${targetChainItemId} already countered or not found — no-op`,
    );
  },
};

// ─── 2. Mischievous Marai (Unit) ────────────────────────────

export const MISCHIEVOUS_MARAI_ENTITY_ID = "Mischievous Marai::Unit";
/** Printed "deal 2 to an enemy unit here". */
export const MISCHIEVOUS_MARAI_DAMAGE = 2;

/**
 * Mischievous Marai — [Hidden] (Hide now for [rainbow] to react with later for [0].) When you play me to
 * a battlefield, deal 2 to an enemy unit here.
 *
 * Rule basis: 811.1.a–e (Hidden, Unit — the only Hidden shape hidden.ts accepts), 383.4.a.2 (play
 * effect gated to a battlefield play via `event.zone`), 403.2 / 355.10.a (target at the source's
 * Battlefield: `enemyUnitHere`, scopeToSourceBattlefield), 359.3.e.5 (illegal target at resolution
 * — the damage is ignored), dealDamage (ability damage).
 */
export const MariMarai: CardDefinition = {
  entityId: MISCHIEVOUS_MARAI_ENTITY_ID,
  name: "Mischievous Marai",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["hidden", "triggered-ability", "targeting", "damage"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Mischievous Marai; '[Hidden] (Hide now for [rainbow] to react with later for [0].) When you " +
    "play me to a battlefield, deal 2 to an enemy unit here.' — 811.1.a–e (Hidden Unit), 383.4.a.2 (play effect), " +
    "403.2 / 355.10.a (enemy unit at the source's Battlefield), 359.3.e.5 (illegal target: damage ignored).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "core-20261009: Mischievous Marai — 'When you play me to a battlefield, deal 2 to an enemy unit here.' " +
        "(383.4.a.2 / event.zone, 355.10.a / enemyUnitHere, 359.3.e.5)",
      condition: (_state, _source, event) => event?.kind === "played" && event.zone === "battlefield",
      targets: [enemyUnitHere],
      resolve: (ctx: ResolveContext) => resolveMariDamage(ctx),
    },
  ],
};

function resolveMariDamage(ctx: ResolveContext): void {
  const source = findBoardCard(ctx.state, ctx.item.instanceId);
  if (!source || source.zone !== "battlefield" || source.battlefieldIndex === undefined) {
    ctx.log("Mischievous Marai: left the Battlefield — damage ignored (359.3.e.5)");
    return;
  }
  const targetId = ctx.item.targetInstanceIds[0];
  const target = targetId === undefined ? undefined : findUnit(ctx.state, targetId);
  if (
    target === undefined ||
    target.zone !== "battlefield" ||
    target.battlefieldIndex !== source.battlefieldIndex ||
    target.controllerId === ctx.item.controllerId
  ) {
    ctx.log("Mischievous Marai: target is no longer an enemy unit here — damage ignored (359.3.e.5)");
    return;
  }
  dealDamage(ctx.state, {
    sourceObjectId: ctx.item.instanceId,
    sourceType: "ability",
    responsiblePlayerId: ctx.item.controllerId,
    targetUnitId: target.instanceId,
    baseAmount: MISCHIEVOUS_MARAI_DAMAGE,
    damageProperties: {},
    originatingEffectId: MISCHIEVOUS_MARAI_ENTITY_ID,
  });
  ctx.log(`Mischievous Marai: deals ${MISCHIEVOUS_MARAI_DAMAGE} to ${target.instanceId}`);
}

// ─── 3. Volibear Relentless Storm (Legend) ──────────────────

export const VOLIBEAR_RELENTLESS_STORM_ENTITY_ID = "Volibear Relentless Storm::Legend";

/**
 * Volibear Relentless Storm — Legend. "When you play a [Mighty] unit, you may exhaust me to channel 1 rune
 * exhausted." (A unit is Mighty while it has 5+ Might.)
 *
 * Rule basis: 174.2.b / 384.2 (Legend Zone source), 383.4.a (you play a unit — `unitPlayed`, source-other,
 * playerId = the caster), 403.1 / 403.1.b.1 (you may; cost within the instruction: exhaust me), 416.2
 * (exhaust cost), mighty.ts (Might ≥ 5 at the moment of the event), 431 (channel 1 rune exhausted).
 */
export const VolibearRelentlessStorm: CardDefinition = {
  entityId: VOLIBEAR_RELENTLESS_STORM_ENTITY_ID,
  name: "Volibear - Relentless Storm",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["triggered-ability", "exhaust", "mighty", "channel-rune"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Volibear - Relentless Storm; 'When you play a [Mighty] unit, you may exhaust me to channel 1 " +
    "rune exhausted.' — 174.2.b / 384.2 (Legend Zone), 383.4.a (unitPlayed, source-other), 403.1 / 403.1.b.1 " +
    "(you may; cost within the instruction), 416.2 (exhaust), mighty.ts (5+ Might), 431 (channel exhausted).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: UNIT_PLAYED_TRIGGER_WHEN,
      sourceZone: "legendZone",
      optional: true,
      costWithinInstruction: { kind: "exhaustSelf" },
      ruleBasis:
        "core-20261009: Volibear - Relentless Storm — 'When you play a [Mighty] unit' (383.4.a, mighty.ts), " +
        "'you may exhaust me to channel 1 rune exhausted' (403.1.b.1, 431).",
      condition: (state, source, event) =>
        event?.kind === "unitPlayed" &&
        event.playerId === source.controllerId &&
        isMighty(state, event.instanceId),
      resolve: (ctx: ResolveContext) => {
        const channeled = channelRunes(ctx.state, ctx.item.controllerId, 1, { arriveExhausted: true });
        ctx.log(`Volibear - Relentless Storm: channels ${channeled.length} rune exhausted (431)`);
      },
    },
  ],
};

// ─── 4. Renata Glasc Mastermind (Champion Unit) ─────────────

export const RENATA_GLASC_MASTERMIND_ENTITY_ID = "Renata Glasc Mastermind::Unit";

/** Both abilities are usable only while Renata is at a Battlefield (printed "Use my abilities only while I'm at a battlefield."). */
function renataAtBattlefield(_state: GameState, _playerId: PlayerId, source: CardInstance): string | null {
  return source.zone === "battlefield" ? null : "Renata Glasc Mastermind: abilities are usable only at a battlefield";
}

function renataAbilities(): ActivatedAbilitySpec[] {
  return [
    {
      costEnergy: 1,
      costPower: { amount: 1, domain: "Mind" },
      effectText: ":rb_energy_1::rb_rune_mind:: Draw 1.",
      extraUseCondition: renataAtBattlefield,
      resolve: (ctx) => {
        drawCards(ctx.state, ctx.playerId, 1);
        ctx.log(`Renata Glasc Mastermind: player ${ctx.playerId} draws 1`);
      },
    },
    {
      costEnergy: 4,
      costPower: { amount: 4, domain: "Mind" },
      costExhaust: true,
      effectText: ":rb_energy_4::rb_rune_mind::rb_rune_mind::rb_rune_mind::rb_rune_mind:, :rb_exhaust:: Score 1 point.",
      extraUseCondition: renataAtBattlefield,
      resolve: (ctx) => {
        gainPoints(ctx.state, ctx.playerId, 1);
        ctx.log(`Renata Glasc Mastermind: player ${ctx.playerId} scores 1 point (471.1)`);
      },
    },
  ];
}

export const RenataGlascMastermind: CardDefinition = {
  entityId: RENATA_GLASC_MASTERMIND_ENTITY_ID,
  name: "Renata Glasc - Mastermind",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["activated-ability", "exhaust", "power-payment", "draw", "score-modification"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Renata Glasc - Mastermind; ':rb_energy_1::rb_rune_mind:: Draw 1. :rb_energy_4::rb_rune_mind:" +
    "::rb_rune_mind::rb_rune_mind::rb_rune_mind:, :rb_exhaust:: Score 1 point. Use my abilities only while I'm at a " +
    "battlefield.' — 416.1 (activated costs), 416.2 (exhaust), 143.3, 471.1 (Score effect), 355.9.a (extraUseCondition: " +
    "source at a Battlefield).",
  resolve: () => {},
};

// ─── 5. Eclipse Herald (Unit) ───────────────────────────────

export const ECLIPSE_HERALD_ENTITY_ID = "Eclipse Herald::Unit";

/**
 * Eclipse Herald — "When you stun an enemy unit, ready me and give me +1 Might this turn."
 *
 * Rule basis: 424.1 / 423.1.a.1 (Stun, one event per transition), S1 `stunInflicted` (the stunner
 * snapshot must name this source's controller; the stunned Unit is an enemy), 383.4 (source-other
 * trigger), 415 (ready: `readyUnit`), 143.2.c / 317.2.c (+1 Might this turn). The source must still
 * be a Board Unit (359.3.e.5 — if it left, nothing is readied or buffed).
 */
export const EclipseHerald: CardDefinition = {
  entityId: ECLIPSE_HERALD_ENTITY_ID,
  name: "Eclipse Herald",
  cardType: "Unit",
  cost: { energy: 7, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requires: ["stun", "triggered-ability", "ready", "temporary-modifier"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Eclipse Herald; 'When you stun an enemy unit, ready me and give me +1 Might this turn.' — " +
    "424.1 / 423.1.a.1 (Stun), S1 stunInflicted (stunner snapshot = source controller), 383.4 (source-other), " +
    "415 (ready), 143.2.c / 317.2.c (+1 Might this turn), 359.3.e.5 (source must still be on the Board).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "stunInflicted",
      ruleBasis:
        "core-20261009: Eclipse Herald — 'When you stun an enemy unit' (424.1, S1 stunInflicted), " +
        "'ready me and give me +1 Might this turn' (415, 143.2.c / 317.2.c).",
      resolve: (ctx: ResolveContext) => {
        const self = findBoardCard(ctx.state, ctx.item.instanceId);
        if (!self || !isUnitInstance(self) || (self.zone !== "base" && self.zone !== "battlefield")) {
          ctx.log("Eclipse Herald: no longer on the Board — nothing happens (359.3.e.5)");
          return;
        }
        readyUnit(ctx.state, self.instanceId);
        modifyMight(ctx.state, self.instanceId, 1, "untilEndOfTurn", ECLIPSE_HERALD_ENTITY_ID, self.instanceId);
        ctx.log(`Eclipse Herald: readied and +1 Might this turn (${self.instanceId})`);
      },
    },
  ],
};

const RagingFirebrand: CardDefinition = {
  entityId: "Raging Firebrand::Unit",
  name: "Raging Firebrand",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requires: ["triggered-ability", "power-payment"],
  ruleBasis: "core-20261009: ogn-031-298 — When you play me, the next spell you play this turn costs 5 Energy less.",
  resolve: () => {},
  triggeredAbilities: [{
    when: "played",
    ruleBasis: "core-20261009: 383.4.a.2 / 356.4.c.1 / 317.2",
    resolve: ({ state, item }) => grantNextCardDiscount(state, item.controllerId, {
      sourceInstanceId: item.instanceId, cardType: "Spell", energy: 5, rainbow: 0,
    }),
  }],
};

// ─── Blocked record (file:line evidence) ────────────────────
// HYGIENE-1 (2026-11-20): entries removed here because the card is registered in the default registry AND has a
// behaviour test: Punching Poro / Escaped Grayback (prim-empower-cost.test.ts), Jayce Defender of Tomorrow
// (jayce-r2-defender-of-tomorrow.test.ts), Last Rites (last-rites.test.ts), Draven Glorious Executioner
// (legend-batch7-draven-khazix.test.ts), Targon's Peak (battlefield-family1.test.ts). Rationale per entry is in
// the HYGIENE-1 commit message. Entries that remain are still unregistered by default (or RAD-only / pinned).

/**
 * Cards from the W1 50-card list that are NOT registered here. Each reason names the missing seam.
 */
export const PROD_W1_BLOCKED: Readonly<Record<string, string>> = Object.freeze({
  "Apprentice Mage::Unit": "'When I become [Empowered], [Predict 2]' — no becomes-Empowered trigger event (cards-prod-p4.ts header; empower.ts).",
  "Defender of Tomorrow::Legend": "FOLDED loser of Jayce (folded-name-aliases.ts, D2 identity): never registered in its own right; the only definition it reaches is Jayce's (prod-p4.test.ts pins this). Not a registration gap.",
  "Hextech Formula::Gear": "'[Exhaust]: Empower another gear' — no gear target group (activated.ts:83).",
  "Taric Protector::Unit": "printed [Shield] needs a SHIELD_VALUES entry pinned by round21-shield.test.ts; aura needs excludeSource (cards-prod-b3.ts header).",
  "Sprite Call::Spell": "[Hidden] mode on a Spell needs HIDDEN_SPELL_MODE entry; round79-hidden-card.test.ts:66 pins it as unsupported (cards-prod-b3.ts header).",
  "Square Up::Spell": "[Repeat] cost has a hand-discard component (cards-prod-p5.ts header, 'BLOCKED_MECHANISM').",
  "Skyward Strike::Spell": "Level-6 Stun is a second mandatory target group with no level-conditional target (cards-prod-mv.ts header).",
  "Acceleration Gate::Spell": "mixed Unit/Gear/Rune Ready target group not expressible (cards-completion-r1.ts:26; cards-prod-p1.ts).",
  "Blade of the Ruined King::Gear": "Equip has no kill-a-friendly-unit cost component (actions.ts:6409-6480; carddefs.ts:165).",
  "Blade of the Exile::Gear": "Equip has no alternative cost / exhaust-friendly-unit component (carddefs.ts GearDefinitionData; activated.ts costOptions).",
  "Malzahar Fanatic::Unit": "Implemented by the Mind shared batch in cards-mind-residual.ts.",
  "Sumpworks Map::Gear": "no 'when an opponent scores' event (carddefs.ts:448; cards-g1-c.ts:33).",
  "Gardens of Becoming::Battlefield": "granted activated ability on every Unit at a battlefield — activatedAbilitiesOf keyed by entityId only (activated.ts activatedAbilitiesOf; cards-g1-d.ts header).",
  "Master Yi Wuju Master::Legend": "[Level 6] XP-gated friendly aura and [Level 11] entersReady not expressible (cards-g1-c.ts header; cards-r83ccscopea.ts gap record).",
  "Packed Amphitheater::Battlefield": "'Champion units here' needs a Champion-supertype predicate; hasSourceTag reads only tags/keywords (permanent-modifier.ts:590-601; types.ts:525-538).",
  "Prize of Progress::Unit": "no gear-activation TriggerEvent (triggers.ts:252-945; actions.ts:8932).",
  "Rippers Bay::Battlefield": "NEEDS-NEW-OP: battlefield-source zoneTransition branch absent (triggers.ts:1967-2010; effects.ts:803-816 carries the data).",
  "Forecaster::Unit": "NEEDS-NEW-OP: granted Vision trigger on played (triggers.ts queueKeywordTriggers; cards-vision.ts).",
  "Gemcraft Seer::Unit": "NEEDS-NEW-OP: granted Vision to other friendly units (cards-vision.ts out-of-scope note; tagged-keyword-grant.ts).",
  "Treasure Trove::Gear": "no source-self 'leaves the board' trigger (carddefs.ts:448; triggers.ts:1028, 2282-2287).",
  "Gravity Field::Gear": "Standard Move tax implemented in the RAD opt-in (cards-move-tax.ts).",
  "Stargazer::Unit": "no Flow cost-reduction route (flow.ts:231-241; cost-modification.ts:158-240).",
  "Yone Blademaster::Unit": "'open battlefield' (170.11.c: unoccupied AND uncontrolled) — engine snapshots only controllerId===null (scoring.ts:60); occupancy not snapshotted, so the contested-win case would misfire.",
  "Super Mega Death Rocket::Spell": "Implemented by fix/d-cluster-trash-trigger (cards-trash-triggers.ts).",
  "The Dreaming Tree::Battlefield": "no 'chosen as a target' trigger event (triggers.ts:252-945; carddefs.ts:448).",
  "Blossoming Dreamroot::Gear": "combatWon producer is Unit-only and not battlefield-scoped (triggers.ts:1183-1206; combat.ts:416-421).",
  "Reavers Row::Battlefield": "ALREADY IMPLEMENTED under the legacy id \"Reaver's Row::Battlefield\" (cards-b4-defend-battlefields.ts:55; legacy-entity-ids.ts:68-70). Not re-registered.",
  "One Two Punch::Spell": "ALREADY IMPLEMENTED in RAD opt-in scope (cards-rad.ts:2069-2144; registerRadCard). Default promotion is a registry-scope decision.",
  "Clanging Sentry::Unit": "ALREADY DEFINED in RAD-only scope (cards-r85-batch25.ts:24-39, :661); coverage pin requires it stay opt-in.",
  "Recruit 271 Buff::Unit": "token body — forbidden to register (brief hard rule).",
  "Recruit 272 Buff::Unit": "token body — forbidden to register (brief hard rule).",
  "Recruit 273 Buff::Unit": "token body — forbidden to register (brief hard rule).",
  "Sprite 274 Buff::Unit": "token body — forbidden to register (brief hard rule).",
  "Gold Buff::Gear": "token body — forbidden to register (brief hard rule).",
});

// ─── Registration ───────────────────────────────────────────

/** Idempotent global registration for the PROD W1 batch. */
export function registerProdW1All(): void {
  registerOnce({
    entityId: "Lilting Lullaby::Spell", name: "Lilting Lullaby", cardType: "Spell", timing: ["reaction"], targets: [],
    cost: { energy: 2, powerAmount: 2, powerDomain: "Calm", powerDomains: ["Calm", "Mind"] },
    requiresChainTarget: true, chainTargetCountMin: 1, chainTargetCountMax: 1,
    validateChainTarget: (_state, target) => target.itemType === "spell",
    requires: ["reaction", "counter", "chain-target", "power-payment"], ruleBasis: "core-20261009: unl-190-219 / 317.2, 350, 426.1, 426.3",
    resolve: ({ state, item }) => {
      const target = state.chain.find(candidate => candidate.chainItemId === item.targetChainItemIds[0]);
      if (!target || target.itemType !== "spell" || target.status === "countered") return;
      counterChainItem(state, target.chainItemId, item.chainItemId, item.entityId, item.controllerId);
      prohibitCardPlaysThisTurn(state, target.controllerId, "Spell");
    },
  });
  registerOnce(NotSoFast);
  registerOnce(MariMarai);
  registerOnce(VolibearRelentlessStorm);
  registerOnce(RenataGlascMastermind);
  registerOnce(EclipseHerald);
  registerOnce(RagingFirebrand);
  if (activatedAbilitiesOf(RENATA_GLASC_MASTERMIND_ENTITY_ID).length === 0) {
    registerActivatedAbilities(RENATA_GLASC_MASTERMIND_ENTITY_ID, renataAbilities());
  }
}
