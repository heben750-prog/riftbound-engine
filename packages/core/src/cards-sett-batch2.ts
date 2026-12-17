/**
 * SETT-2 — Graves - Blasting Through (rad-085-167) and Sett - The Boss (ogn-269-298).
 *
 * Graves - Blasting Through (Unit, Bilgewater, Body, 5 Energy + 1 Body Power, Might 4):
 *   "When I attack or defend, deal damage equal to my Might to all enemy units here.
 *    I don't deal combat damage."
 *   - core-20261009: 383.4.e / 383.4.f: attack / defend designation events fire the ability.
 *   - "here" is the source's Location at RESOLUTION (`hereLocation`, 359.3.f).
 *   - 418 / 715: all enemies here receive grouped ability damage, with Might read
 *     once at resolution. Lethal damage becomes a Kill in Cleanup (323.4).
 *   - "I don't deal combat damage" is the existing G1-B exemption (467.2.a/b,
 *     `primitives-g1-b.ts::dealsNoCombatDamage`): Graves' Might is removed from the
 *     Combat Damage sum. It is a REPLACEMENT of combat damage, never an addition — the
 *     only damage Graves causes is the ability's damage above.
 *
 * Sett - The Boss (Legend, Body/Order; printed wording before OGNERRATA-20251027-24):
 *   "When a buffed unit you control would die, you may pay :rb_rune_rainbow: and exhaust
 *    me to spend its buff and recall it exhausted instead. (Send it to base. This isn't a
 *    move.)
 *    When you conquer, ready me."
 *   - Would-die replacement (369 / 370): a general replacement effect registered in
 *     `replacement.ts`. It is OPTIONAL ("you may"): the dispatcher never applies it
 *     silently — the controller is asked through the 372 choice, with a decline candidate
 *     (`REPLACEMENT_DECLINE_EFFECT_ID`). Declining lets the death proceed (370 / 422.3:
 *     an optional cost that cannot be paid is not offered at all).
 *   - Applicability (370.1, read-only): the dying object is a Unit you control that has a
 *     buff (`hasBuff`, 823.1.b); Sett is in your Legend Zone and READY (exhaust is the
 *     cost, 416.2); you can pay one [rainbow] Power (any Domain, 163.2.b).
 *   - Consequence (370.1.a.1 — the death does not happen): pay the rainbow Power, exhaust
 *     Sett, spend the buff (`buffs.ts::spendBuff`, 823.1.b), exhaust the unit, and recall it
 *     to its owner's Base (454; not a Move, 456). The amended text heals before exhaust.
 *   - "When you conquer, ready me": a Legend-zone Score ability (`sourceZone: "legendZone"`,
 *     473.2 / 383.4.c / 174.2.b).
 *
 * Only the entity ids and the printed texts above are asserted; no other Sett-specific
 * replacement stacking is guessed (see the 372 queue in replacement.ts).
 */
import type { CardDefinition, ResolveContext, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { dealDamageEach, effectiveMight, findUnit, healEffect } from "./effects.js";
import { hereLocation } from "./cards-token.js";
import { markExhausted } from "./became-exhausted.js";
import { hasBuff, spendBuff } from "./buffs.js";
import { recallUnitToBase } from "./gear.js";
import { legendZoneCardsOf } from "./legend-zone.js";
import { payPower } from "./resources.js";
import { GRAVES_BLASTING_THROUGH_ENTITY_ID } from "./primitives-g1-b.js";
import { registerReplacementEffect, type KillEvent, type PendingEvent } from "./replacement.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Graves - Blasting Through ───────────────────────────────

/** Re-exported for the card registry; the id itself is owned by primitives-g1-b.ts. */
export { GRAVES_BLASTING_THROUGH_ENTITY_ID };

/**
 * "deal damage equal to my Might to all enemy units here" — shared by the attack and the
 * defend designation. Read at RESOLUTION (143.2.c), affected set snapshotted before damage
 * (418 / 715). No target is chosen, so no 355.9 target check is involved.
 */
function dealMightToEnemiesHere(ctx: ResolveContext, when: "attack" | "defend"): void {
  const { state, item } = ctx;
  const location = hereLocation(state, item.instanceId, "Graves - Blasting Through");
  if (typeof location !== "number") {
    ctx.log(`Graves (${when}): source is not at a battlefield — no units here (055)`);
    return;
  }
  const graves = findUnit(state, item.instanceId);
  const amount = graves === undefined ? 0 : effectiveMight(state, graves);
  const enemyIds = state.battlefields[location]!.units
    .filter((unit) => isUnitInstance(unit) && !unit.hidden && unit.controllerId !== item.controllerId)
    .map((unit) => unit.instanceId);
  if (enemyIds.length === 0) {
    ctx.log(`Graves (${when}): no enemy units at battlefield ${location} — damage does nothing (055)`);
    return;
  }
  if (amount <= 0) {
    ctx.log(`Graves (${when}): Might ${amount} — no damage dealt`);
    return;
  }
  // core-20261009: 418 / 715 — preserve the group of Deals to all enemies
  // here; the existing helper marks damage and leaves lethal kills to Cleanup.
  dealDamageEach(state, enemyIds, {
    sourceObjectId: `${item.instanceId}#ability${item.triggerAbilityIndex ?? 0}`,
    sourceType: "ability",
    responsiblePlayerId: item.controllerId,
    baseAmount: amount,
    damageProperties: {},
    originatingEffectId: item.entityId,
  });
  ctx.log(`Graves (${when}): dealt ${amount} (its Might) to ${enemyIds.join(", ")} at battlefield ${location}`);
}

const GRAVES_RULE_BASIS =
  "core-20261009: rad-085-167; 'When I attack or defend, deal damage equal to my Might to all enemy units here. " +
  "I don't deal combat damage.'; 383.4.e / 383.4.f (attack / defend designation), 359.3.f " +
  "(here = Location at resolution), 143.2.c (Might read at resolution), 418 / 715 (grouped " +
  "ability damage), 323.4 (lethal -> Kill), 467.2.a/b (no combat damage: excluded " +
  "from the Combat Damage sum, never added to it)";

export const GRAVES_BLASTING_THROUGH: CardDefinition = {
  entityId: GRAVES_BLASTING_THROUGH_ENTITY_ID,
  name: "Graves - Blasting Through",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "damage", "deal-action", "power-payment"],
  supportNotes: [],
  ruleBasis: GRAVES_RULE_BASIS,
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "attacked",
      ruleBasis: "core-20261009: rad-085-167 — 'When I attack ... deal damage equal to my Might to all enemy units here.' (383.4.e)",
      resolve: (ctx: ResolveContext) => dealMightToEnemiesHere(ctx, "attack"),
    },
    {
      when: "defend",
      ruleBasis: "core-20261009: rad-085-167 — 'When I defend ... deal damage equal to my Might to all enemy units here.' (383.4.f)",
      resolve: (ctx: ResolveContext) => dealMightToEnemiesHere(ctx, "defend"),
    },
  ],
};

// ─── Sett - The Boss ─────────────────────────────────────────

export const SETT_THE_BOSS_ENTITY_ID = "Sett The Boss::Legend";
export const SETT_THE_BOSS_REPLACEMENT_ID = "sett-the-boss:buffed-unit-would-die";

/** "pay :rb_rune_rainbow:" — one Power of any Domain (163.2.b: Universal pays any Domain). */
const RAINBOW_POWER_DOMAIN = "Universal";
const RAINBOW_POWER_AMOUNT = 1;

/**
 * The Sett The Boss in your Legend Zone that may replace this death: READY (exhaust is the
 * cost, 416.2) and controlled by the dying unit's controller. Pure read.
 */
function recallSources(state: GameState, event: KillEvent, sourceEntityId: string): CardInstance[] {
  const dying = event.card;
  if (!isUnitInstance(dying)) return [];
  if (event.snapshot.zone !== "base" && event.snapshot.zone !== "battlefield") return [];
  if (!hasBuff(dying)) return [];
  const playerId: PlayerId = event.snapshot.controllerId;
  const player = state.players[playerId];
  if (player === undefined) return [];
  const sources = legendZoneCardsOf(player).filter(
    (card) => card.entityId === sourceEntityId && card.controllerId === playerId && card.exhausted !== true,
  );
  if (sources.length === 0) return [];
  // "you may pay [rainbow]" — an unpayable optional cost is not offered (422.3 / 355.4.a).
  const scratch = structuredClone(player);
  if (!payPower(scratch, RAINBOW_POWER_DOMAIN, RAINBOW_POWER_AMOUNT)) return [];
  return sources;
}

export function registerBuffedUnitDeathRecall(sourceEntityId: string, effectId: string, outcome: "exhaustRecall" | "healExhaustRecall"): void {
  registerReplacementEffect({
    id: effectId,
    sourceEntityId,
    optional: true,
    appliesTo: (state, event: PendingEvent) =>
      event.kind === "kill" && recallSources(state, event, sourceEntityId).length > 0,
    candidateKeys: (state, event: PendingEvent) =>
      event.kind === "kill" ? recallSources(state, event, sourceEntityId).map((card) => card.instanceId) : [],
    replace: (state, event: PendingEvent, sourceKey?: string) => {
      if (event.kind !== "kill") return;
      const source = recallSources(state, event, sourceEntityId).find(
        (card) => sourceKey === undefined || card.instanceId === sourceKey,
      );
      if (source === undefined) {
        throw new Error(`${effectId}: no applicable source for ${event.card.instanceId}`);
      }
      const dying = event.card;
      const player = state.players[event.snapshot.controllerId]!;
      if (!payPower(player, RAINBOW_POWER_DOMAIN, RAINBOW_POWER_AMOUNT)) {
        throw new Error(`${effectId}: rainbow rune no longer payable for ${dying.instanceId}`);
      }
      markExhausted(state, source, player.id); // "exhaust me" (416.2)
      state.resolutionTraces.push(`sett-the-boss:pay-rainbow+exhaust@${source.instanceId} (optional replacement)`);
      spendBuff(state, dying.instanceId); // 823.1.b: spend the unit's buff
      // D8: verified OGN Signature/Overnumbered faces share the card-named erratum.
      // Historical overlay-3 instances retain their printed no-heal result.
      if (outcome === "healExhaustRecall" || source.textProfile === "d8-cf-20261212") healEffect(state, dying.instanceId);
      markExhausted(state, dying, player.id); // "recall it exhausted"
      recallUnitToBase(state, dying); // 454: to its owner's Base; not a Move (456)
      state.resolutionTraces.push(
        `death-replaced:${sourceEntityId}@${dying.instanceId} (${event.cause}; buff spent, recalled exhausted)`,
      );
    },
  });
}

const settConquerReady: TriggeredAbilityDefinition = {
  when: "conquered",
  sourceZone: "legendZone",
  ruleBasis: "ogn-269-298 — 'When you conquer, ready me.' (473.2.a / 383.4.c / 174.2.b Legend-zone source)",
  resolve: (ctx: ResolveContext) => {
    // 383.4.c.2.b: the source's controller is the player who conquered.
    const player = ctx.state.players[ctx.item.controllerId];
    const sett = player === undefined
      ? undefined
      : legendZoneCardsOf(player).find((card) => card.instanceId === ctx.item.instanceId);
    if (sett === undefined) {
      ctx.log("Sett The Boss: not in the Legend Zone — nothing to ready");
      return;
    }
    if (sett.exhausted !== true) {
      ctx.log("Sett The Boss: already ready — no change (416.1.b)");
      return;
    }
    sett.exhausted = false; // 416.2: ready me
    ctx.log("Sett The Boss: conquered — readied me (416.2)");
  },
};

export const SettTheBoss: CardDefinition = {
  entityId: SETT_THE_BOSS_ENTITY_ID,
  name: "Sett - The Boss",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["replacement-effect", "exhaust", "triggered-ability", "buff-resource", "heal"],
  supportNotes: [],
  ruleBasis:
    "OGNERRATA-20251027-24 (ogn-269-298): 'If a buffed unit you control would die, you may pay " +
    ":rb_rune_rainbow:, exhaust me, and spend its buff to heal it, exhaust it, and recall it instead. (Send it " +
    "to base. This isn't a move.) When you conquer, ready me.' — 369-370 (replacement; optional " +
    "'may' via 372 choice + decline), 370.1.a.1, 823.1.b (spend buff), 416.2 (exhaust/ready), " +
    "454/456 (recall, not a Move), 163.2.b (rainbow = any Domain Power), 473.2 (Conquer Score " +
    "from the Legend Zone).",
  resolve: () => {},
  triggeredAbilities: [settConquerReady],
};

// ─── Registration ────────────────────────────────────────────

// INTEGRATE-BB13: Graves is RAD-only (canonical-manifest radOnlyEntityIds). It is NOT
// registered here (global domain); it joins RAD_CARD_DEFINITIONS in cards-rad.ts and
// enters the engine only through registerRadCardDefinitions().
export function registerSettBatch2(): void {
  if (!hasCardDefinition(SettTheBoss.entityId)) registerCard(SettTheBoss);
  registerBuffedUnitDeathRecall(SettTheBoss.entityId, SETT_THE_BOSS_REPLACEMENT_ID, "healExhaustRecall");
}

registerSettBatch2();
