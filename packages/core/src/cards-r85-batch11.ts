/**
 *
 * This module is PURE: it registers nothing. The definitions are appended to
 * the RAD domain list in `cards-rad.ts`, so they enter the engine only through
 * `registerRadCardDefinitions()` (RAD opt-in) and never move the GLOBAL
 * `allCardDefinitions()` census or any census/coverage DATA file.
 *
 * sidecar), never from the batch brief. Two brief entries disagree with the
 * card face; the OFFICIAL text is implemented and the difference is recorded:
 *  - rad-030 Sanctum Conservator prints "ready me", not "heal me" (the brief's
 *    "治愈自身" is wrong — no damage is healed).
 *  - rad-083 Stalwart Goatherd's "when you play me, you may kill a gear with
 *    Energy cost [4] or less" is implemented. The triggered-ability target
 *    pool now admits Board Gear (including Deploy Gear) when the spec prints
 *    a Gear card-type restriction.
 *
 *  1. Staunch Survivor      rad-088-167  Unit 2/1 Body  [Assault 2] [Shield 2]
 *  2. An Offer You Can't Refuse rad-101-167 Spell 2 Chaos [Action]
 *  3. Avalanche             rad-079-167  Spell 5/2 Body  "Deal 3 to all units in bases."
 *  4. Sanctum Conservator   rad-030-167  Unit 5 Calm  "When you play a card with
 *     Energy cost [7] or more, ready me."
 *  5. Riptide Mage          rad-058-167  Unit 4/1 Mind  [Accelerate]
 *  6. Realm of Death        rad-144-167  Spell 2/1 Fury|Order
 *  7. Ntofo Strikes         rad-148-167  Spell 2/1 Calm|Body [Action]
 *  8. Burn Away             rad-124-167  Spell 3/1 Body
 *  9. Stalwart Goatherd     rad-083-167  Unit 4 Body  [Shield 2] (clause BLOCKED)
 * 10. Resource Extractor    rad-052-167  Gear 1 Mind  [Deploy]
 */
import type { CardDefinition, ResolveContext, TargetSpec, TriggerTargetSpec } from "./carddefs.js";
import type { CardInstance, GameState } from "./types.js";
import {
  dealDamage,
  dealDamageEach,
  effectiveMight,
  fight,
  findUnit,
  grantShield,
  modifyMight,
  moveCardToZone,
  readyUnit,
} from "./effects.js";
import { burnCards } from "./burn.js";
import { findBoardCard, killGear } from "./gear.js";
import { shieldValue } from "./shield.js";
import { playToken } from "./actions.js";
import { CARD_PLAYED_TRIGGER_WHEN, END_OF_TURN_TRIGGER_WHEN } from "./triggers.js";
import { isFaceUpGear, isUnitInstance } from "./unit-type.js";

// ─── Shared board lookups ───────────────────────────────────

/**
 * A Unit physically on the Board (Base or Battlefield; 355.9.a.1).
 *
 * 355.9.a.3 / 422.3 / 811.1.c.1: a face-down card is a "facedown card", never
 * a "Unit" — not even for its own controller. A target that was a Unit when
 * chosen and is flipped face-down before resolution therefore stops being a
 * legal Unit target (359.3.e.5) instead of resolving as one.
 */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit) || unit.hidden) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

/**
 * A Gear physically on the Board: either an owner's Base array or a
 * Battlefield's Deploy Gear container (830.1.b.3).
 */
function boardGear(state: GameState, instanceId: string): CardInstance | undefined {
  const card = findBoardCard(state, instanceId);
  return isFaceUpGear(card) ? card : undefined;
}

// ─── 1. Staunch Survivor (rad-088-167) ──────────────────────

export const STAUNCH_SURVIVOR_ENTITY_ID = "Staunch Survivor::Unit";

/**
 * rad-088-167 — Unit, 2 Energy + 1 Body Power, Might 2, Body.
 * Printed text: "[Assault 2], [Shield 2] (+2 :rb_might: while I'm an attacker
 * or defender.)"
 *
 * Both keywords are PASSIVE and read from existing primitives:
 *  - [Assault 2]: the printed value arrives through the CardLookup `keywords`
 *    list and is summed by effects.ts::assaultValue while the Unit is an
 *    attacker (807.1.b/807.1.c/807.2).
 *  - [Shield 2]: the printed value is registered in shield.ts::SHIELD_VALUES
 *    by the RAD opt-in (814.1.b.2) and added by effectiveMight only while the
 *    Unit is a defender (814.1.c/814.1.d).
 *
 * Nothing about either keyword is stored on this definition; the reminder
 * "(while I'm an attacker or defender)" is exactly the union of the two
 * keyword rules, not a separate ability.
 */
export const StaunchSurvivor: CardDefinition = {
  entityId: STAUNCH_SURVIVOR_ENTITY_ID,
  name: "Staunch Survivor",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  // [Shield] is a passive keyword (no requires tag); [Assault] has a consumer
  // tag (807.1.b) and is declared.
  requires: ["assault"],
  supportNotes: [],
  ruleBasis:
    "rad-088-167; '[Assault 2], [Shield 2] (+2 :rb_might: while I'm an " +
    "attacker or defender.)' — 807.1.b/807.1.c/807.2 (printed Assault Value " +
    "via CardLookup keywords; +2 Might while attacking), " +
    "814.1/814.1.b.2/814.1.c/814.1.d (Shield Value 2 registered; +2 Might " +
    "while defending), 131.2 (2 Energy + 1 Body Power), 148.2 (Unit).",
  // 148.2: a Unit is not a spell — playing it runs no effect of its own.
  resolve: () => {},
};

// ─── 2. An Offer You Can't Refuse (rad-101-167) ─────────────

// Identity aligned to canonical-1110 (no apostrophe). The old apostrophe id is kept as a
// read-side definition alias only: see LEGACY_DEFINITION_ALIASES (legacy-entity-ids.ts),
// consumed by lookup() in carddefs.ts. It is not a registration key.
export const AN_OFFER_YOU_CANT_REFUSE_ENTITY_ID = "An Offer You Can t Refuse::Spell";

/** "a gear" — any Gear on the Board (either player's; 355.9.a). */
const anyBoardGear: TargetSpec = {
  description: "a gear",
  countMin: 1,
  countMax: 1,
  cardTypes: ["Gear"],
  isValid: (state, instanceId) => boardGear(state, instanceId) !== undefined,
};

/**
 * rad-101-167 — Spell, 2 Energy, no Power, Chaos.
 * Printed text: "[Action] Kill a gear. Its controller plays a Gold gear token
 * exhausted."
 *
 *  - 159.2.a: [Action] timing.
 *  - 355.9: "a gear" is one mandatory Gear target (either player's).
 *  - 148.1.a.4 / 429.1: the kill uses gear.ts::killGear (detach, 124 reset,
 *    owner's Trash).
 *  - 383.3.a / 182: "its controller" is the Gear's controller read BEFORE the
 *    kill (the 124.1 reset rewrites controllerId to ownerId).
 *  - 440.2/187.5: a Gold gear token is created exhausted in that player's Base
 *    (no destination is printed, so it goes to the Base).
 *
 * 830.1.b.3: "a gear" includes Deploy Gear resting in a Battlefield's
 * `deployGears` container. The spell pool and `findBoardCard` both scan that
 * container, so such a Gear is a legal target and is killed normally.
 */
export const AnOfferYouCantRefuse: CardDefinition = {
  entityId: AN_OFFER_YOU_CANT_REFUSE_ENTITY_ID,
  name: "An Offer You Can't Refuse",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [anyBoardGear],
  requires: ["targeting", "kill", "gear-attach", "token-create", "action-timing"],
  supportNotes: [],
  ruleBasis:
    "rad-101-167; '[Action] Kill a gear. Its controller plays a Gold gear " +
    "token exhausted.' — 159.2.a (Action), 355.9/830.1.b.3 (Gear target, " +
    "including Deploy Gear), 148.1.a.4/429.1 (kill → owner's Trash), " +
    "182/383.3.a (the Gear's controller at that moment), 440.2/187.5 (Gold " +
    "gear token, exhausted entry).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const gear = targetId === undefined ? undefined : boardGear(state, targetId);
    if (gear === undefined) {
      ctx.log("An Offer You Can't Refuse: target gear mistargeted — no kill/token (359.3.e.5)");
      return;
    }
    // 182/383.3.a: capture the controller BEFORE the kill's 124.1 reset.
    const tokenControllerId = gear.controllerId;
    killGear(state, gear, "an-offer-you-cant-refuse");
    ctx.log(`An Offer You Can't Refuse: killed gear ${targetId} (148.1.a.4)`);
    const token = playToken(state, {
      specId: "Gold::exhausted",
      controllerId: tokenControllerId,
      location: "base",
    });
    ctx.log(
      `An Offer You Can't Refuse: controller ${tokenControllerId} played ${token.entityId} ` +
        `${token.instanceId} exhausted in Base (187.5 / 440.2)`,
    );
  },
};

// ─── 3. Avalanche (rad-079-167) ─────────────────────────────

export const AVALANCHE_ENTITY_ID = "Avalanche::Spell";

/**
 * rad-079-167 — Spell, 5 Energy + 2 Body Power, Body.
 * Printed text: "Deal 3 to all units in bases."
 *
 * "all units in bases" is programmatic selection (355.10.d): both players'
 * Bases, no choice and no target. The affected set is snapshotted before any
 * damage is marked. Battlefield Units are not in a Base and are unaffected.
 * 418.6.b: the spell is the damage source and its controller is responsible;
 * 143.2.b/323.4: lethal damage is handled by the trailing Cleanup.
 */
export const Avalanche: CardDefinition = {
  entityId: AVALANCHE_ENTITY_ID,
  name: "Avalanche",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 5, powerAmount: 2, powerDomain: "Body" },
  targets: [],
  requires: ["damage", "deal-action", "power-payment", "default-timing"],
  supportNotes: [],
  ruleBasis:
    "rad-079-167; 'Deal 3 to all units in bases.' — 355.10.d (programmatic " +
    "selection, no choice), 148.2 (Gear are not Units), 143.2.b " +
    "(damage marked), 418.6.b (spell source / controller responsible), " +
    "323.4 (lethal deaths in Cleanup), 131.2 (5 Energy + 2 Body Power).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    // Snapshot the affected set BEFORE dealing damage (355.1.a/359.3).
    const units: CardInstance[] = [];
    for (const player of state.players) {
      for (const card of player.base) {
        if (isUnitInstance(card) && !card.hidden) units.push(card);
      }
    }
    // 715.1: one Deal action per Base Unit; lethal Units die together after all are marked.
    dealDamageEach(state, units.map((unit) => unit.instanceId), {
      sourceObjectId: item.entityId,
      sourceType: "spell",
      responsiblePlayerId: item.controllerId,
      baseAmount: 3,
      damageProperties: {},
      originatingEffectId: item.entityId,
    });
    for (const unit of units) {
      ctx.log(`Avalanche: dealt 3 to ${unit.instanceId} in Base (damage now ${unit.damage})`);
    }
    if (units.length === 0) {
      ctx.log("Avalanche: no units in any Base — nothing to affect");
    }
  },
};

// ─── 4. Sanctum Conservator (rad-030-167) ───────────────────

export const SANCTUM_CONSERVATOR_ENTITY_ID = "Sanctum Conservator::Unit";

/** "a card with Energy cost [7] or more" — printed Energy threshold (206.1). */
const SANCTUM_ENERGY_THRESHOLD = 7;

/**
 * rad-030-167 — Unit, 5 Energy, no Power, Might 5, Calm.
 * Printed text: "When you play a card with Energy cost [7] or more, ready me."
 *
 * The batch brief says "治愈自身" (heal itself), but the pinned card face says
 * "ready me"; the OFFICIAL text is implemented. There is no damage healing.
 *
 *  - 383.4.a / P1: "when you play a card" is the `cardPlayed` event (any type).
 *  - 383.2.a.1 / 206.1: "Energy cost [7] or more" is part of the Trigger
 *    Condition, read from the event's PRINTED Energy cost (never the amount
 *    actually paid); "you" = `event.playerId === source.controllerId`.
 *  - 416.1/416.1.b: "ready me" is effects.ts::readyUnit (already Ready is a
 *    no-op). A source that has left the Board cannot be readied (383.2.c.2).
 */
export const SanctumConservator: CardDefinition = {
  entityId: SANCTUM_CONSERVATOR_ENTITY_ID,
  name: "Sanctum Conservator",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "ready"],
  supportNotes: [],
  ruleBasis:
    "rad-030-167; 'When you play a card with Energy cost [7] or more, ready " +
    "me.' — 383.4.a/P1 (cardPlayed, any card type), 383.2.a.1/206.1 (printed " +
    "Energy threshold ≥ 7), 383.2.c.2 (source must still be on the Board), " +
    "416.1/416.1.b (ready; already Ready is a no-op). NOTE: the batch brief's " +
    "'治愈自身' contradicts the pinned card face — implemented as 'ready me'.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: CARD_PLAYED_TRIGGER_WHEN,
      condition: (_state, source, event) =>
        event?.kind === "cardPlayed" &&
        event.playerId === source.controllerId &&
        (event.energyCost ?? 0) >= SANCTUM_ENERGY_THRESHOLD,
      ruleBasis:
        "rad-030-167 — 'When you play a card with Energy cost [7] or more, " +
        "ready me.' (383.4.a, 383.2.a.1, 206.1, 416.1)",
      resolve: (ctx: ResolveContext) => {
        const source = findUnit(ctx.state, ctx.item.instanceId);
        if (source === undefined || (source.zone !== "base" && source.zone !== "battlefield")) {
          ctx.log("Sanctum Conservator: source left the Board — cannot ready (383.2.c.2)");
          return;
        }
        const readied = readyUnit(ctx.state, source.instanceId);
        ctx.log(
          `Sanctum Conservator: controller ${ctx.item.controllerId} played a [7]+ card — ` +
            `${readied ? "readied" : "already Ready (no-op)"} ${source.instanceId} (416.1)`,
        );
      },
    },
  ],
};

// ─── 5. Riptide Mage (rad-058-167) ──────────────────────────

export const RIPTIDE_MAGE_ENTITY_ID = "Riptide Mage::Unit";

/** "an enemy unit" — one Board Unit controlled by another player (355.9). */
const enemyBoardUnit = {
  description: "an enemy unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId !== controllerId;
  },
} satisfies TriggerTargetSpec;

/**
 * rad-058-167 — Unit, 4 Energy + 1 Mind Power, Might 3, Mind.
 * Printed text: "[Accelerate] … When you play me, give an enemy unit -3
 * :rb_might: this turn."
 *
 *  - 805.1.b/805.2/805.6: [Accelerate] is the shared optional additional cost
 *    (1 Energy + 1 Mind Rune), registered for this entity in the RAD opt-in
 *    path (`registerAccelerateCost`). Paying it makes the Unit enter ready.
 *  - 383.4.a: "When you play me" is the `played` trigger.
 *  - 355.9 / 403.2: one enemy Board Unit target.
 *  - 143.2.c/317.2.c: -3 Might is an `untilEndOfTurn` modifyMight, expired in
 *    the Ending Phase.
 *  - 359.3.e.5: a target gone (or no longer enemy) at resolution is a no-op.
 */
export const RiptideMage: CardDefinition = {
  entityId: RIPTIDE_MAGE_ENTITY_ID,
  name: "Riptide Mage",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Mind" },
  targets: [],
  requires: [
    "accelerate",
    "power-payment",
    "triggered-ability",
    "targeting",
    "temporary-modifier",
    "turn-expiration",
  ],
  supportNotes: [],
  ruleBasis:
    "rad-058-167; '[Accelerate] (You may pay [1][Mind] as an additional cost " +
    "to have me enter ready.) When you play me, give an enemy unit -3 Might " +
    "this turn.' — 805.1.b/805.2/805.6 (Accelerate optional additional cost), " +
    "383.4.a (played trigger), 355.9/403.2 (enemy Unit target), " +
    "143.2.c/317.2.c (-3 Might this turn), 359.3.e.5 (mistarget at resolution).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [enemyBoardUnit],
      ruleBasis:
        "rad-058-167 — 'When you play me, give an enemy unit -3 Might this " +
        "turn.' (383.4.a, 355.9, 143.2.c, 317.2.c)",
      // core-20261009: 355.9 / 359.3.e.5 / 143.2.c / 317.2.c — reuse the
      // declared enemy group at resolution; the printed reduction has no floor.
      effects: [{ op: "modifyMight", target: enemyBoardUnit, amount: -3, duration: "untilEndOfTurn" }],
    },
  ],
};

// ─── 6. Realm of Death (rad-144-167) ────────────────────────

export const REALM_OF_DEATH_ENTITY_ID = "Realm of Death::Spell";

/** "a friendly unit" — a Board Unit controlled by the spell's controller. */
const friendlyBoardUnit: TargetSpec = {
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

/** "an enemy unit" for a Spell target group. */
const enemyBoardUnitForSpell: TargetSpec = {
  description: "an enemy unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId !== controllerId;
  },
};

/**
 * rad-144-167 — Spell, 2 Energy + 1 Power, Domains Fury/Order.
 * Printed text: "Give an enemy unit -2 :rb_might: this turn and a friendly
 * unit +2 :rb_might: this turn. They deal damage equal to their Mights to
 * each other."
 *
 *  - 135.2.e.6.c: the single Power is payable with Fury OR Order Power
 *    (`powerDomains: ["Fury", "Order"]`).
 *  - 355.9: two target groups — enemy first, friendly second (printed order),
 *    distinct objects (355.9 set uniqueness).
 *  - 143.2.c/317.2.c: both Might changes are `untilEndOfTurn` modifiers applied
 *    BEFORE the damage instruction.
 *  - "They deal damage equal to their Mights to each other" is the existing
 *    effects.ts::fight primitive: each Unit is the source of its own damage
 *    (418.6.b), effective Might is read at that moment, damage is simultaneous
 *    and lethal deaths are handled by the trailing Cleanup (323.4).
 *  - 359.3.e.5: a mistargeted participant is skipped; the fight only happens
 *    when both are still present and on the correct sides.
 */
export const RealmOfDeath: CardDefinition = {
  entityId: REALM_OF_DEATH_ENTITY_ID,
  name: "Realm of Death",
  cardType: "Spell",
  timing: ["default"],
  cost: {
    energy: 2,
    powerAmount: 1,
    powerDomain: "Fury",
    powerDomains: ["Fury", "Order"],
  },
  targets: [enemyBoardUnitForSpell, friendlyBoardUnit],
  requires: [
    "targeting",
    "multi-target",
    "fight",
    "damage",
    "deal-action",
    "temporary-modifier",
    "turn-expiration",
    "power-payment",
    "default-timing",
  ],
  supportNotes: [],
  ruleBasis:
    "rad-144-167; 'Give an enemy unit -2 Might this turn and a friendly unit " +
    "+2 Might this turn. They deal damage equal to their Mights to each " +
    "other.' — 135.2.e.6.c (Fury/Order dual Power), 355.9 (two target groups, " +
    "distinct), 143.2.c/317.2.c (-2/+2 until end of turn), " +
    "effects.ts::fight — 418.6.b (each Unit is its own damage source), " +
    "143.2.c (effective Might at resolution), 323.4 (lethal deaths in Cleanup), " +
    "359.3.e.5 (mistarget at resolution).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const enemyId = item.targetInstanceIds[0];
    const friendlyId = item.targetInstanceIds[1];
    const enemy = enemyId === undefined ? undefined : boardUnit(state, enemyId);
    const friendly = friendlyId === undefined ? undefined : boardUnit(state, friendlyId);

    if (enemyId !== undefined && enemy !== undefined && enemy.controllerId !== item.controllerId) {
      modifyMight(state, enemyId, -2, "untilEndOfTurn", item.entityId, item.instanceId);
      ctx.log(`Realm of Death: ${enemyId} gets -2 Might this turn (143.2.c)`);
    } else {
      ctx.log("Realm of Death: enemy target mistargeted — -2 Might ignored (359.3.e.5)");
    }

    if (
      friendlyId !== undefined &&
      friendly !== undefined &&
      friendly.controllerId === item.controllerId
    ) {
      modifyMight(state, friendlyId, 2, "untilEndOfTurn", item.entityId, item.instanceId);
      ctx.log(`Realm of Death: ${friendlyId} gets +2 Might this turn (143.2.c)`);
    } else {
      ctx.log("Realm of Death: friendly target mistargeted — +2 Might ignored (359.3.e.5)");
    }

    if (
      enemyId === undefined ||
      friendlyId === undefined ||
      enemy === undefined ||
      friendly === undefined ||
      enemy.controllerId === item.controllerId ||
      friendly.controllerId !== item.controllerId
    ) {
      ctx.log("Realm of Death: a duelist is missing — no damage dealt (359.3.e.5)");
      return;
    }
    const result = fight(state, friendlyId, enemyId, item.entityId);
    ctx.log(
      `Realm of Death: ${friendlyId} (${result.mightA}) and ${enemyId} ` +
        `(${result.mightB}) deal damage to each other (418.6.b); deaths in Cleanup (323.4)`,
    );
  },
};

// ─── 7. Ntofo Strikes (rad-148-167) ─────────────────────────

export const NTOFO_STRIKES_ENTITY_ID = "Ntofo Strikes::Spell";

/**
 * rad-148-167 — Spell, 2 Energy + 1 Power, Domains Calm/Body.
 * Printed text: "[Action] Give a friendly unit [Shield 2] this turn, then deal
 * damage equal to its [Shield] to an enemy unit."
 *
 *  - 159.2.a: [Action] timing.
 *  - 135.2.e.6.c: the single Power is payable with Calm OR Body Power.
 *  - 355.9: two target groups — friendly unit then enemy unit, distinct.
 *  - 814.1.b.2/814.2: the Shield 2 is one `untilEndOfTurn` Shield modifier
 *    (813/814; "this turn" expires at 317.2.c).
 *  - "damage equal to its [Shield]" is the SHIELD VALUE characteristic
 *    (shield.ts::shieldValue: printed + granted + Gear sources summed by 814.2),
 *    read AFTER granting the new Shield. The spell is the damage source
 *    (418.6.b); lethal deaths are handled by the trailing Cleanup (323.4).
 *  - 359.3.e.5: a mistargeted friendly unit gets no Shield instruction; the
 *    damage instruction is independent (158.1) and only runs for a present
 *    enemy target.
 */
export const NtofoStrikes: CardDefinition = {
  entityId: NTOFO_STRIKES_ENTITY_ID,
  name: "Ntofo Strikes",
  cardType: "Spell",
  timing: ["action"],
  cost: {
    energy: 2,
    powerAmount: 1,
    powerDomain: "Calm",
    powerDomains: ["Calm", "Body"],
  },
  targets: [friendlyBoardUnit, enemyBoardUnitForSpell],
  requires: [
    "targeting",
    "multi-target",
    "shield",
    "temporary-modifier",
    "turn-expiration",
    "damage",
    "deal-action",
    "action-timing",
    "power-payment",
  ],
  supportNotes: [],
  ruleBasis:
    "rad-148-167; '[Action] Give a friendly unit [Shield 2] this turn, then " +
    "deal damage equal to its [Shield] to an enemy unit.' — 159.2.a (Action), " +
    "135.2.e.6.c (Calm/Body dual Power), 355.9 (two target groups), " +
    "814.1.b.2/814.2/317.2.c (Shield 2 this turn), " +
    "shield.ts::shieldValue (the Shield Value characteristic, summed sources), " +
    "418.6.b (spell is the damage source), 158.1 (ordered independent " +
    "instructions), 359.3.e.5 (mistarget), 323.4 (lethal deaths in Cleanup).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const friendlyId = item.targetInstanceIds[0];
    const enemyId = item.targetInstanceIds[1];
    const friendly = friendlyId === undefined ? undefined : boardUnit(state, friendlyId);
    const enemy = enemyId === undefined ? undefined : boardUnit(state, enemyId);

    // 359.3.e.5: the friendly target must still be a friendly Board Unit. A
    // target that changed controller (or was flipped face-down) before
    // resolution gets no Shield instruction — and its Shield Value may NOT be
    // read to size the damage either, or a no-longer-friendly object would
    // still deal damage through this spell.
    const friendlyStillLegal =
      friendlyId !== undefined &&
      friendly !== undefined &&
      friendly.controllerId === item.controllerId;
    if (!friendlyStillLegal) {
      ctx.log("Ntofo Strikes: friendly target mistargeted — Shield instruction ignored (359.3.e.5)");
    } else {
      grantShield(state, friendlyId, 2, "untilEndOfTurn", item.entityId, item.instanceId);
      ctx.log(`Ntofo Strikes: ${friendlyId} gets Shield 2 this turn (814.1.b.2)`);
    }

    if (
      enemyId === undefined ||
      enemy === undefined ||
      enemy.controllerId === item.controllerId
    ) {
      ctx.log("Ntofo Strikes: enemy target mistargeted — damage instruction ignored (359.3.e.5)");
      return;
    }
    if (!friendlyStillLegal || friendlyId === undefined) {
      ctx.log(
        "Ntofo Strikes: friendly target is no longer friendly — its Shield Value is not read; no damage (359.3.e.5 / 814.2)",
      );
      return;
    }
    // "its [Shield]" — read the Shield Value AFTER the grant, from the single
    // shield characteristic (printed + granted + attached Gear; 814.2). Re-read
    // the live object rather than the snapshot taken at instruction start.
    const currentFriendly = boardUnit(state, friendlyId);
    if (currentFriendly === undefined || currentFriendly.controllerId !== item.controllerId) {
      ctx.log(
        "Ntofo Strikes: friendly target left the Board before damage — no damage dealt (359.3.e.5)",
      );
      return;
    }
    const shieldAfterGrant = shieldValue(state, currentFriendly);
    if (shieldAfterGrant <= 0) {
      ctx.log("Ntofo Strikes: friendly unit has no Shield — no damage dealt (814.2)");
      return;
    }
    dealDamage(state, {
      sourceObjectId: item.entityId,
      sourceType: "spell",
      responsiblePlayerId: item.controllerId,
      targetUnitId: enemyId,
      baseAmount: shieldAfterGrant,
      damageProperties: {},
      originatingEffectId: item.entityId,
    });
    ctx.log(
      `Ntofo Strikes: dealt ${shieldAfterGrant} (Shield Value) to ${enemyId} ` +
        `(damage now ${findUnit(state, enemyId)?.damage ?? 0}; 418.6.b)`,
    );
  },
};

// ─── 8. Burn Away (rad-124-167) ─────────────────────────────

export const BURN_AWAY_ENTITY_ID = "Burn Away::Spell";

/** "a unit with 3 Might or less or a gear" — one object, one group. */
const unitWithAtMost3MightOrGear: TargetSpec = {
  description: "a unit with 3 might or less or a gear",
  countMin: 1,
  countMax: 1,
  cardTypes: ["Unit", "Gear"],
  isValid: (state, instanceId) => {
    const card = findBoardCard(state, instanceId);
    if (card === undefined || card.hidden === true) return false;
    if (isFaceUpGear(card)) return true;
    // 143.2.c: the threshold reads the CURRENT effective Might.
    return isUnitInstance(card) && effectiveMight(state, card) <= 3;
  },
};

/**
 * rad-124-167 — Spell, 3 Energy + 1 Body Power, Body.
 * Printed text: "Banish a unit with 3 :rb_might: or less or a gear. [Burn 2].
 * (Put the top 2 cards of your Main Deck into your trash.)"
 *
 *  - 355.9/143.2.c: one mandatory target — a Gear (any) OR a Unit whose
 *    CURRENT effective Might is ≤ 3. The restriction is re-checked at
 *    resolution (359.3.e.2/.4/.5).
 *  - 428.1/428.2: Banish is a direct zone placement into the owner's
 *    Banishment (never a Kill/Discard) through moveCardToZone, so the 124.1
 *    reset and 436.4.b Gear detach apply.
 *  - 432.1-431.3: [Burn 2] is the independent second instruction; burn.ts::
 *    burnCards mills the controller's top 2 Main Deck cards (Burn Out aware).
 *    158.1: it executes even if the target instruction mistargeted.
 *
 * 830.1.b.3: "a gear" includes Deploy Gear resting in a Battlefield's
 * `deployGears` container; the spell pool and `findBoardCard` scan it, and the
 * banish removes the card from that container.
 */
export const BurnAway: CardDefinition = {
  entityId: BURN_AWAY_ENTITY_ID,
  name: "Burn Away",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 3, powerAmount: 1, powerDomain: "Order" },
  targets: [unitWithAtMost3MightOrGear],
  requires: ["targeting", "banish", "burn", "gear-attach", "power-payment", "default-timing"],
  supportNotes: [],
  ruleBasis:
    "rad-124-167; 'Banish a unit with 3 Might or less or a gear. [Burn 2].' — " +
    "355.9/143.2.c/830.1.b.3 (one Gear including Deploy Gear, or one " +
    "≤3-Might Unit, current Might), 359.3.e.2/.4/.5 (re-check/mistarget), " +
    "428.1/428.2 (Banish → owner's Banishment, not a Kill), 124.1/124.2 " +
    "(new-object reset), 436.4.b (Gear detach), 432.1-431.3 (Burn 2 mill), " +
    "158.1 (independent instructions).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const card = targetId === undefined ? undefined : findBoardCard(state, targetId);
    if (card === undefined || card.hidden === true) {
      ctx.log("Burn Away: target mistargeted — banish instruction ignored (359.3.e.5)");
    } else if (isFaceUpGear(card)) {
      moveCardToZone(state, card, "banishment", { banishSource: BURN_AWAY_ENTITY_ID });
      ctx.log(`Burn Away: banished Gear ${card.instanceId} (428.1)`);
    } else if (isUnitInstance(card)) {
      const might = effectiveMight(state, card);
      if (might <= 3) {
        moveCardToZone(state, card, "banishment", { banishSource: BURN_AWAY_ENTITY_ID });
        ctx.log(`Burn Away: banished ${card.instanceId} (Might ${might} ≤ 3; 428.1)`);
      } else {
        ctx.log(`Burn Away: ${card.instanceId} is now Might ${might} > 3 — no banish (359.3.e)`);
      }
    } else {
      ctx.log("Burn Away: target is neither a Unit nor a Gear — no banish (355.9)");
    }
    // 158.1: the Burn instruction is separate and always executes.
    const burned = burnCards(state, item.controllerId, 2, ctx.rng);
    ctx.log(`Burn Away: controller ${item.controllerId} burned ${burned} card(s) (432.1)`);
  },
};

// ─── 9. Stalwart Goatherd (rad-083-167) ─────────────────────

export const STALWART_GOATHERD_ENTITY_ID = "Stalwart Goatherd::Unit";

/** "a gear with Energy cost [4] or less" — one Board Gear (830.1.b.3). */
const gearWithEnergyAtMost4: TriggerTargetSpec = {
  description: "a gear with energy cost 4 or less",
  countMin: 1,
  countMax: 1,
  cardTypes: ["Gear"],
  isValid: (state, instanceId) => {
    const gear = boardGear(state, instanceId);
    // 206.1: the printed Energy cost, never a modified/paid amount. A Gear
    // without a printed Energy cost cannot satisfy "cost [4] or less".
    return gear !== undefined && (gear.energy ?? Infinity) <= 4;
  },
};

/**
 * rad-083-167 — Unit, 4 Energy, no Power, Might 2, Body.
 * Printed text: "[Shield 2] (+2 :rb_might: while I'm a defender.)
 * When you play me, you may kill a gear with Energy cost [4] or less."
 *
 *  - 814.1/814.1.b.2/814.1.c/814.1.d: printed [Shield 2] (registered by the
 *    RAD opt-in; effectiveMight adds it only while defending).
 *  - 383.4.a: "When you play me" is the `played` trigger.
 *  - 403.1: "you may" → `optional`, decided at finalization.
 *  - 355.9 / 830.1.b.3: one Board Gear target, including Deploy Gear; the
 *    printed Energy threshold (206.1) is part of the targeting restriction.
 *  - 148.1.a.4 / 429.1: the kill uses gear.ts::killGear (detach, 124 reset,
 *    owner's Trash), and the Deploy Gear container is cleared.
 *  - 359.3.e.5: a target gone or now above the threshold is a no-op.
 */
export const StalwartGoatherd: CardDefinition = {
  entityId: STALWART_GOATHERD_ENTITY_ID,
  name: "Stalwart Goatherd",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  // [Shield] is a passive keyword (no requires tag).
  requires: ["triggered-ability", "targeting", "kill", "gear-attach"],
  supportNotes: [],
  ruleBasis:
    "rad-083-167; '[Shield 2] … When you play me, you may kill a gear with " +
    "Energy cost [4] or less.' — 814.1/814.1.b.2/814.1.c/814.1.d (printed " +
    "Shield 2 registered), 131.2 (4 Energy), 148.2 (Unit), 383.4.a (played " +
    "trigger), 403.1 (you may), 355.9/830.1.b.3 (Gear target incl. Deploy " +
    "Gear), 206.1 (printed Energy ≤ 4), 148.1.a.4/429.1 (kill → owner's " +
    "Trash), 359.3.e.5 (mistarget).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      optional: true,
      targets: [gearWithEnergyAtMost4],
      ruleBasis:
        "rad-083-167 — 'When you play me, you may kill a gear with Energy cost " +
        "[4] or less.' (383.4.a, 403.1, 355.9, 830.1.b.3, 206.1, 148.1.a.4)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const gear = targetId === undefined ? undefined : boardGear(ctx.state, targetId);
        if (gear === undefined) {
          ctx.log("Stalwart Goatherd: target gear mistargeted — no kill (359.3.e.5)");
          return;
        }
        const printedEnergy = gear.energy ?? Infinity;
        if (printedEnergy > 4) {
          ctx.log(
            `Stalwart Goatherd: ${targetId} now has Energy cost ${printedEnergy} > 4 — no kill (206.1)`,
          );
          return;
        }
        killGear(ctx.state, gear, "stalwart-goatherd");
        ctx.log(`Stalwart Goatherd: killed gear ${targetId} (148.1.a.4)`);
      },
    },
  ],
};

// ─── 10. Resource Extractor (rad-052-167) ───────────────────

export const RESOURCE_EXTRACTOR_ENTITY_ID = "Resource Extractor::Gear";

/**
 * rad-052-167 — Gear, 1 Energy, no Power, Mind.
 * Printed text: "[Deploy] (Play this only to a battlefield. When an opponent
 * holds here, kill this.)
 * At the end of your turn, if you control this battlefield, play a Gold gear
 * token exhausted."
 *
 *  - 830.1.a/830.1.b: [Deploy] is carried by the CardLookup keywords; the
 *    `deploy` requirement makes a Base play illegal (deploy.ts::
 *    deployGearBaseBlocked) and the Battlefield containers hold the card
 *    (`bf.deployGears`). The opponent-hold kill is the existing Deploy keyword
 *    trigger, not a second ability here.
 *  - 317.1 / 383.4: "At the end of your turn" is the `endOfTurn` event; "your"
 *    is matched by the engine (`event.playerId === source.controllerId`).
 *  - 383.2.a.1: "if you control this battlefield" is part of the Trigger
 *    Condition, read from `BattlefieldState.controllerId` at fulfilment only
 *    (359.3.f.3); a later control or source-location change does not undo it.
 *  - 440.2/187.5: a Gold gear token is created exhausted in the controller's
 *    Base (no destination is printed).
 */
export const ResourceExtractor: CardDefinition = {
  entityId: RESOURCE_EXTRACTOR_ENTITY_ID,
  name: "Resource Extractor",
  cardType: "Gear",
  cost: { energy: 1, powerAmount: 0, powerDomain: "Mind" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Mind" },
    equippable: false,
  },
  targets: [],
  requires: ["gear", "deploy", "triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "rad-052-167; '[Deploy] … At the end of your turn, if you control this " +
    "battlefield, play a Gold gear token exhausted.' — 830.1.a/830.1.b " +
    "(Deploy: Battlefield-only play, opponent-hold self-kill, no Cleanup " +
    "recall), 148.1.a.1/149.1 (non-equippable Gear), 383.4/317.1 (endOfTurn; " +
    "'your' = the source's controller), 383.2.a.1 (control condition), " +
    "440.2/187.5 (Gold gear token enters exhausted in Base).",
  // Gear never resolves as a Chain item; the end-of-turn instruction is the
  // triggered ability below and Deploy is the keyword pipeline's.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: END_OF_TURN_TRIGGER_WHEN,
      // 383.2.a.1: "if you control this battlefield" is part of the Condition.
      condition: (state, source) => {
        if (source.zone !== "battlefield" || source.battlefieldIndex === undefined) return false;
        const battlefield = state.battlefields[source.battlefieldIndex];
        return battlefield !== undefined && battlefield.controllerId === source.controllerId;
      },
      ruleBasis:
        "rad-052-167 — 'At the end of your turn, if you control this " +
        "battlefield, play a Gold gear token exhausted.' (383.4, 317.1, " +
        "383.2.a.1, 440.2, 187.5)",
      resolve: (ctx: ResolveContext) => {
        // 383.2.a.1 / 359.3.f.3: the control condition was fulfilled already.
        const token = playToken(ctx.state, {
          specId: "Gold::exhausted",
          controllerId: ctx.item.controllerId,
          location: "base",
        });
        ctx.log(
          `Resource Extractor: end of turn — controller ${ctx.item.controllerId} played ` +
            `${token.entityId} ${token.instanceId} exhausted in Base (187.5 / 440.2)`,
        );
      },
    },
  ],
};

// ─── RAD list (consumed by cards-rad.ts) ────────────────────

export const R85_BATCH11_RAD_DEFINITIONS: readonly CardDefinition[] = [
  StaunchSurvivor,
  AnOfferYouCantRefuse,
  Avalanche,
  SanctumConservator,
  RiptideMage,
  RealmOfDeath,
  NtofoStrikes,
  BurnAway,
  StalwartGoatherd,
  ResourceExtractor,
];

/**
 * Objects used by `cards-rad.ts` when it registers the batch-11 printed values
 * that live OUTSIDE the definition body (Shield 2 on two Units, Accelerate on
 * Riptide Mage). Kept here so the card data stays with the card.
 */
export const R85_BATCH11_SHIELD_VALUES: readonly (readonly [string, number])[] = [
  [STAUNCH_SURVIVOR_ENTITY_ID, 2],
  [STALWART_GOATHERD_ENTITY_ID, 2],
];

export const R85_BATCH11_ACCELERATE_COSTS: readonly (readonly [
  string,
  { readonly energy: number; readonly powerDomain: string },
])[] = [
  [RIPTIDE_MAGE_ENTITY_ID, { energy: 1, powerDomain: "Mind" }],
];
