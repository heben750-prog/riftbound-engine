/**
 * Round 77 · SLOT spells — eight real Spell definitions.
 *
 * Every card below is a rules entity verified against
 * printing id). Each definition only declares mechanics that already exist in
 * `mechanics.ts::IMPLEMENTED_MECHANICS`:
 *
 *   - targeting : actions.ts target enumeration + play-time validation
 *                 (rules 355.8-355.13)
 *   - stun      : stun.ts::stunUnit (424.1 / 424.1.a)
 *   - buff / temporary-modifier / turn-expiration :
 *                 effects.ts::modifyMight + effectiveMight (143.2.c, 317.2.c)
 *   - empowered : CardInstance.empowered status (443.1.a/443.2)
 *   - kill      : effects.ts::killBoardCard (unit) / gear.ts::killGear (Gear)
 *   - gear-attach : the attach/detach primitive used by "kill a gear" (434/435)
 *   - draw      : effects.ts::drawCards (431 Burn Out)
 *   - token-create : tokens.ts::createGearToken (440.1/440.2, Gold 187.5)
 *   - default-timing / showdown-timing / power-payment
 *
 * No [Reaction], banish- or deck-manipulation-dependent card is used.
 *
 * Registration entry: `registerR77Spells()`. The module deliberately does NOT
 * register on import — the integrator decides where the call belongs (see the
 */
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import {
  dealDamage,
  destroyUnitEffect,
  drawCards,
  effectiveMight,
  findUnit,
  modifyMight,
} from "./effects.js";
import { findBoardCard, killGear } from "./gear.js";
import { stunUnit } from "./stun.js";
import { addDeathWatch } from "./death-watch.js";
import { isFaceUpGear, isUnitInstance } from "./unit-type.js";
import { declarativeCard } from "./card-effects-spec.js";import { TOKEN_CREATION_SPECS } from "./tokens.js";
import { playGearToken } from "./actions.js";

/**
 * The Gold Gear token body (187.5). Read from the token creation table instead
 * of hard-coding the entity id: "Gold::exhausted" is the printed exhausted-entry
 * variant, and this card also creates it exhausted.
 */
const GOLD_TOKEN_ENTITY_ID = TOKEN_CREATION_SPECS["Gold::exhausted"]!.tokenEntityId;

// ─── Shared board lookups ───────────────────────────────────

/** A Unit physically on the Board (Base or Battlefield; 355.9.a.1). */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (!unit || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

/** A Gear physically on the Board (gear.ts stores Gear in the owner's base). */
function boardGear(state: GameState, instanceId: string): CardInstance | undefined {
  const card = findBoardCard(state, instanceId);
  return isFaceUpGear(card) ? card : undefined;
}

/** Every Unit the given player currently controls on the Board. */
function controlledUnits(state: GameState, controllerId: PlayerId): CardInstance[] {
  const units: CardInstance[] = [];
  for (const player of state.players) {
    for (const card of player.base) {
      if (isUnitInstance(card) && card.controllerId === controllerId) units.push(card);
    }
  }
  for (const battlefield of state.battlefields) {
    for (const unit of battlefield.units) {
      if (unit.controllerId === controllerId) units.push(unit);
    }
  }
  return units;
}

// ─── Shared target specs ────────────────────────────────────

/** "a unit" — any Unit on the Board, either player's (355.9). */
const anyBoardUnit: TargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

/** "a gear" — any Gear on the Board (either player's). */
const anyBoardGear: TargetSpec = {
  description: "a gear",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => boardGear(state, instanceId) !== undefined,
};

/** "up to one gear" — 0 or 1 Gear (355.13: "up to" allows zero). */
const upToOneBoardGear: TargetSpec = {
  description: "up to one gear",
  countMin: 0,
  countMax: 1,
  isValid: (state, instanceId) => boardGear(state, instanceId) !== undefined,
};

/** "a unit at a battlefield" — a Board Unit at any Battlefield (355.9). */
const unitAtBattlefield: TargetSpec = {
  description: "a unit at a battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.zone === "battlefield" && unit.battlefieldIndex !== undefined;
  },
};

/**
 * "a unit at a battlefield with 2 [M] or less" (Blood Money).
 *
 * 355.9 / 359.3.e.2: the Might restriction is a targeting requirement, checked
 * at play time AND again at resolution. 143.2.c: the CURRENT effective Might
 * (base + modifiers + attached Gear) is what counts.
 */
const unitAtBattlefieldMightAtMost2: TargetSpec = {
  description: "a unit at a battlefield with 2 might or less",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => {
    const unit = boardUnit(state, instanceId);
    const atBattlefield =
      unit !== undefined && unit.zone === "battlefield" && unit.battlefieldIndex !== undefined;
    return atBattlefield && effectiveMight(state, unit!) <= 2;
  },
};

// ─── 1. Rune Prison ─────────────────────────────────────────

/**
 * Rune Prison — ogn-050-298 (Origins #050, Uncommon, Calm). Spell.
 * Printed: "[Action] Stun a unit. (It doesn't deal combat damage this turn.)"
 * Data: 2 Energy + 1 Calm Power, domains ["Calm"].
 *
 * 424.1: Stunning selects a Unit on the Board; 424.1.a makes the status
 * binary and 423.1.a.1 makes a repeat Stun a no-op — `stunUnit` owns both.
 */
export const RUNE_PRISON_ENTITY_ID = "Rune Prison::Spell";

export const RunePrison: CardDefinition = declarativeCard({
  entityId: RUNE_PRISON_ENTITY_ID,
  name: "Rune Prison",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 2, powerAmount: 1, powerDomain: "Calm" },
  targets: [anyBoardUnit],
  requires: ["targeting", "stun", "power-payment", "showdown-timing"],
  ruleBasis:
    "ogn-050-298; '[Action] Stun a unit.'; rules 159.2.a (Action timing), " +
    "355.9 (targeting), 359.3.e.5 (mistarget at resolution), 424.1/424.1.a/" +
    "423.1.a.1 (Stun status), 423.1.b (no combat damage while Stunned)",
}, [{ op: "stun", target: anyBoardUnit }]);

// ─── 2. Decisive Strike / 3. Grand Strategem ────────────────

/**
 * Shared resolver for the "Give friendly units +N [M] this turn" family.
 *
 * The affected set is chosen by the effect (no target, 355.1), so `targets`
 * stays empty. Each friendly Board Unit gets one `untilEndOfTurn` Might
 * modifier (143.2.c) that expires in the Ending Phase (317.2.c). Enemy Units
 * and Units that left the Board are never touched.
 */
function giveFriendlyUnitsMight(amount: number, cardName: string) {
  return (ctx: ResolveContext): void => {
    const friendly = controlledUnits(ctx.state, ctx.item.controllerId);
    if (friendly.length === 0) {
      ctx.log(`${cardName}: no friendly units on the Board — instruction does nothing (055)`);
      return;
    }
    for (const unit of friendly) {
      modifyMight(
        ctx.state,
        unit.instanceId,
        amount,
        "untilEndOfTurn",
        ctx.item.entityId,
        ctx.item.instanceId,
      );
    }
    ctx.log(
      `${cardName}: gave ${friendly.length} friendly unit(s) +${amount} Might this turn (143.2.c/317.2.c)`,
    );
  };
}

/**
 * Decisive Strike — ogs-024-024 (Origins Promo #024; also opp-024-024).
 * Printed: "[Action] Give friendly units +2 [M] this turn."
 * Data: 5 Energy + 1 Power, domains ["Body", "Order"] — a card with no printed
 * Power symbol pays with any of its Domains (135.2.e.6.c).
 */
export const DECISIVE_STRIKE_ENTITY_ID = "Decisive Strike::Spell";

export const DecisiveStrike: CardDefinition = {
  entityId: DECISIVE_STRIKE_ENTITY_ID,
  name: "Decisive Strike",
  cardType: "Spell",
  timing: ["action"],
  cost: {
    energy: 5,
    powerAmount: 1,
    powerDomain: "Body",
    powerDomains: ["Body", "Order"],
  },
  targets: [],
  requires: ["buff", "temporary-modifier", "turn-expiration", "power-payment", "showdown-timing"],
  ruleBasis:
    "ogs-024-024; '[Action] Give friendly units +2 [M] this turn.'; rules " +
    "159.2.a, 135.2.e.6.c (either listed Domain pays the Power), 143.2.c " +
    "(temporary Might modifier), 317.2.c ('this turn' expires), 055 (as much " +
    "as possible)",
  resolve: giveFriendlyUnitsMight(2, "Decisive Strike"),
};

/**
 * Grand Strategem — ogn-233-298 (Origins #233, Rare, Order). Spell.
 * Printed: "[Action] Give friendly units +5 [M] this turn."
 * Data: 6 Energy + 3 Order Power.
 */
export const GRAND_STRATEGEM_ENTITY_ID = "Grand Strategem::Spell";

export const GrandStrategem: CardDefinition = {
  entityId: GRAND_STRATEGEM_ENTITY_ID,
  name: "Grand Strategem",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 6, powerAmount: 3, powerDomain: "Order" },
  targets: [],
  requires: ["buff", "temporary-modifier", "turn-expiration", "power-payment", "showdown-timing"],
  ruleBasis:
    "ogn-233-298; '[Action] Give friendly units +5 [M] this turn.'; rules " +
    "159.2.a, 143.2.c (temporary Might modifier), 317.2.c ('this turn' expires)",
  resolve: giveFriendlyUnitsMight(5, "Grand Strategem"),
};

// ─── 4. Guttural Roar ───────────────────────────────────────

/**
 * Guttural Roar — ven-072-166 (Vendetta #072, Common, Body). Spell.
 * Printed: "[Action] Give a unit +2 [M] this turn. If it's [Empowered], give
 * it +4 [M] this turn instead."
 * Data: 2 Energy, no Power, domains ["Body"].
 *
 * "Empowered" is the binary Board status (443.1.a/443.2) already stored on
 * `CardInstance.empowered`; the clause is "instead", so exactly one modifier
 * of the chosen amount is applied.
 */
export const GUTTURAL_ROAR_ENTITY_ID = "Guttural Roar::Spell";

export const GutturalRoar: CardDefinition = {
  entityId: GUTTURAL_ROAR_ENTITY_ID,
  name: "Guttural Roar",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Body" },
  targets: [anyBoardUnit],
  requires: [
    "targeting",
    "buff",
    "temporary-modifier",
    "turn-expiration",
    "empowered",
    "showdown-timing",
  ],
  ruleBasis:
    "ven-072-166; '[Action] Give a unit +2 [M] this turn. If it's [Empowered], " +
    "give it +4 [M] this turn instead.'; rules 159.2.a, 355.9, 359.3.e.5, " +
    "143.2.c, 317.2.c, 443.1.a/443.2 (Empowered status)",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
    if (targetId === undefined || unit === undefined) {
      ctx.log("Guttural Roar: target mistargeted — Might instruction ignored (359.3.e.5)");
      return;
    }
    const amount = unit.empowered ? 4 : 2;
    modifyMight(
      ctx.state,
      targetId,
      amount,
      "untilEndOfTurn",
      ctx.item.entityId,
      ctx.item.instanceId,
    );
    ctx.log(
      `Guttural Roar: gave ${targetId} +${amount} Might this turn ` +
        `(${unit.empowered ? "Empowered" : "not Empowered"}, 443.1.a)`,
    );
  },
};

// ─── 5. Disintegrate ────────────────────────────────────────

export const DISINTEGRATE_ENTITY_ID = "Disintegrate::Spell";

export const Disintegrate: CardDefinition = {
  entityId: DISINTEGRATE_ENTITY_ID,
  name: "Disintegrate",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 4, powerAmount: 0, powerDomain: "Fury" },
  targets: [unitAtBattlefield],
  requires: ["targeting", "damage", "triggered-ability", "draw", "burnout", "showdown-timing"],
  supportNotes: [],
  ruleBasis:
    "ogn-005-298; '[Action] Deal 3 to a unit at a battlefield. If this kills " +
    "it, do this: draw 1.' (OGNERRATA-20251027-08); 383.2.c, 389.1, 159.2.a, 355.9, 418.6.b " +
    "(spell is the damage source), 143.2.b (damage marked), 323.4 (lethal " +
    "kill in Cleanup), 429.5.c (attribution to the preceding spell), 359.3.e.5 (mistarget), 414.1 (draw)",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : boardUnit(state, targetId);
    const atBattlefield =
      unit !== undefined && unit.zone === "battlefield" && unit.battlefieldIndex !== undefined;
    if (targetId === undefined || unit === undefined || !atBattlefield) {
      ctx.log("Disintegrate: target mistargeted — damage instruction ignored (359.3.e.5)");
      return;
    }
    const damage = dealDamage(state, {
      sourceObjectId: DISINTEGRATE_ENTITY_ID,
      sourceType: "spell",
      responsiblePlayerId: item.controllerId,
      targetUnitId: targetId,
      baseAmount: 3,
      damageProperties: {},
      originatingEffectId: DISINTEGRATE_ENTITY_ID,
    });
    if (damage.finalAmount > 0) addDeathWatch(state, {
      targetInstanceId: targetId, targetBoardEntrySeq: unit.boardEntrySeq,
      sourceEntityId: item.entityId, sourceInstanceId: item.instanceId,
      controller: item.controllerId, cleanupReflexiveIndex: 0,
    });
  },
  triggeredAbilities: [{ when: "reflexive", ruleBasis: "OGNERRATA-20251027-08 / 389.1 / 414.1",
    resolve: ({ state, item, rng }) => { drawCards(state, item.controllerId, 1, rng); } }],
};

// ─── 6. Blood Money ─────────────────────────────────────────

/**
 * Blood Money — sfd-162-221 (Spiritforged #162, Common, Order). Spell.
 * Printed: "[Action] Kill a unit at a battlefield with 2 [M] or less. If it
 * was an enemy unit, play a Gold gear token exhausted. If it was a friendly
 * unit, play two Gold gear tokens exhausted."
 * Data: 2 Energy, no Power, domains ["Order"].
 *
 * The kill goes through `destroyUnitEffect` (the unconditional spell-effect
 * kill → 428 owner's Trash) and the Gold
 * tokens through `createGearToken` with `ready: false` (187.5 "exhausted",
 * 440.1/440.2 created directly to Base, 440.4.a controller = spell controller).
 */
export const BLOOD_MONEY_ENTITY_ID = "Blood Money::Spell";

export const BloodMoney: CardDefinition = {
  entityId: BLOOD_MONEY_ENTITY_ID,
  name: "Blood Money",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Order" },
  targets: [unitAtBattlefieldMightAtMost2],
  requires: ["targeting", "kill", "token-create", "showdown-timing"],
  ruleBasis:
    "sfd-162-221; '[Action] Kill a unit at a battlefield with 2 [M] or less. " +
    "If it was an enemy unit, play a Gold gear token exhausted. If it was a " +
    "friendly unit, play two Gold gear tokens exhausted.'; rules 159.2.a, " +
    "355.9/359.3.e.2 (Might restriction re-checked at resolution), 359.3.e.5, " +
    "428 (killed card goes to its owner's Trash), 440.1/440.2 (Gold Gear " +
    "token created directly to Base), 187.5 (Gold enters exhausted)",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : boardUnit(state, targetId);
    const atBattlefield =
      unit !== undefined && unit.zone === "battlefield" && unit.battlefieldIndex !== undefined;
    if (targetId === undefined || unit === undefined || !atBattlefield) {
      ctx.log("Blood Money: target mistargeted — kill instruction ignored (359.3.e.5)");
      return;
    }
    if (effectiveMight(state, unit) > 2) {
      ctx.log(
        `Blood Money: ${targetId} now has Might ${effectiveMight(state, unit)} — no longer a legal target, kill ignored (359.3.e.2)`,
      );
      return;
    }
    const wasEnemy = unit.controllerId !== item.controllerId;
    destroyUnitEffect(state, targetId);
    const tokenCount = wasEnemy ? 1 : 2;
    for (let i = 0; i < tokenCount; i++) {
      playGearToken(state, {
        tokenEntityId: GOLD_TOKEN_ENTITY_ID,
        controllerId: item.controllerId,
        location: "base",
        ready: false,
      });
    }
    ctx.log(
      `Blood Money: killed ${wasEnemy ? "enemy" : "friendly"} unit ${targetId} and created ` +
        `${tokenCount} exhausted Gold token(s) (428/440.1/187.5)`,
    );
  },
};

// ─── 7. Salvage ─────────────────────────────────────────────

/**
 * Salvage — ogn-224-298 (Origins #224, Common, Order). Spell.
 * Printed: "[Action] You may kill a gear. Draw 1."
 * Data: 2 Energy + 1 Order Power.
 *
 * "You may" is a choice, not a mandatory target: the Gear group is "up to
 * one" (355.13), so choosing zero performs only the draw. A chosen Gear is
 * killed through gear.ts::killGear (148.1.a.4: detach then owner's Trash).
 */
export const SALVAGE_ENTITY_ID = "Salvage::Spell";

export const Salvage: CardDefinition = {
  entityId: SALVAGE_ENTITY_ID,
  name: "Salvage",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 2, powerAmount: 1, powerDomain: "Order" },
  targets: [upToOneBoardGear],
  requires: ["targeting", "kill", "gear-attach", "draw", "power-payment", "showdown-timing"],
  ruleBasis:
    "ogn-224-298; '[Action] You may kill a gear. Draw 1.'; rules 159.2.a, " +
    "355.13 ('up to' allows zero targets), 148.1.a.4/428 (kill a Gear to its " +
    "owner's Trash), 435 (detach), 431 (draw with Burn Out)",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    if (targetId !== undefined) {
      const gear = boardGear(ctx.state, targetId);
      if (gear === undefined) {
        ctx.log("Salvage: chosen gear mistargeted — kill instruction ignored (359.3.e.5)");
      } else {
        const ownerId = gear.ownerId;
        killGear(ctx.state, gear, "salvage");
        ctx.log(`Salvage: killed gear ${targetId} (owner ${ownerId}'s trash, 148.1.a.4)`);
      }
    } else {
      ctx.log("Salvage: controller declined to kill a gear (355.13)");
    }
    drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
    ctx.log(`Salvage: player ${ctx.item.controllerId} draws 1 (431)`);
  },
};

// ─── 8. Detonate ────────────────────────────────────────────

/**
 * Detonate — sfd-005-221 (Spiritforged #005, Common, Fury). Spell.
 * Printed: "Kill a gear. Its controller draws 2." — no timing keyword, so it
 * uses the default timing (rule 310.1.a), exactly like Charm.
 * Data: 1 Energy + 1 Fury Power.
 *
 * The Gear is a mandatory target; its CONTROLLER (not necessarily its owner,
 * 182/183 vocabulary) draws 2 through the shared draw primitive (431).
 */
export const DETONATE_ENTITY_ID = "Detonate::Spell";

export const Detonate: CardDefinition = {
  entityId: DETONATE_ENTITY_ID,
  name: "Detonate",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 1, powerAmount: 1, powerDomain: "Fury" },
  targets: [anyBoardGear],
  requires: ["targeting", "kill", "gear-attach", "draw", "power-payment", "default-timing"],
  ruleBasis:
    "sfd-005-221; 'Kill a gear. Its controller draws 2.'; rules 310.1.a " +
    "(default timing), 355.9 (targeting), 359.3.e.5, 148.1.a.4/428 (kill a " +
    "Gear), 435 (detach), 431 (draw with Burn Out)",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const gear = targetId === undefined ? undefined : boardGear(ctx.state, targetId);
    if (targetId === undefined || gear === undefined) {
      ctx.log("Detonate: target gear mistargeted — instruction ignored (359.3.e.5)");
      return;
    }
    const controllerId = gear.controllerId;
    killGear(ctx.state, gear, "detonate");
    drawCards(ctx.state, controllerId, 2, ctx.rng);
    ctx.log(
      `Detonate: killed gear ${targetId}; its controller ${controllerId} draws 2 (148.1.a.4/431)`,
    );
  },
};

// ─── Registration ───────────────────────────────────────────

const R77_SPELL_CARDS: readonly CardDefinition[] = [
  RunePrison,
  DecisiveStrike,
  GrandStrategem,
  GutturalRoar,
  Disintegrate,
  BloodMoney,
  Salvage,
  Detonate,
];

/**
 * Register the Round 77 Spell batch. Idempotent: a definition already present
 * (e.g. because the integrator imported this module twice) is skipped.
 */
export function registerR77Spells(): void {
  for (const def of R77_SPELL_CARDS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
}
