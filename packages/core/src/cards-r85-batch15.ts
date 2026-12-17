/**
 *
 * The definitions are appended to the RAD domain list in `cards-rad.ts`, so
 * they enter the engine only through `registerRadCardDefinitions()` (RAD
 * opt-in). `allCardDefinitions()` and every census/coverage data file are
 * untouched.
 *
 * sidecar), never from the task summary. One entry diverged:
 *
 *  - Jarvan IV rad-091-167 is printed as a 4 Energy / 1 Body Power, Might 4
 *    Unit whose text is "Your gear with [Deploy] have [Action]. When I
 *    conquer, if there is a friendly gear with [Deploy] here, channel 1 rune
 *    exhausted." The brief described a different printing (7 Energy / 7
 *    Might / Assault / Tank / attack-move). The official rad-091 text is
 *    implemented and the divergence is reported.
 *
 *  1. Amateur Demolitionist  rad-001 Unit 2/1 Chaos; played -> one Bomb token
 *     to a chosen battlefield.
 *  2. Momentary Companion    rad-095 Unit 4/4 Chaos [Hidden]; played on an
 *     opponent's turn -> give it [Temporary].
 *  3. Invigorating Bloom     rad-035 Gear 3 Calm; played -> +3M this turn;
 *     [Exhaust] a friendly [Mighty] unit + this -> Draw 1.
 *  4. Demacian Standard      rad-156 Gear 2+1 Body/Order [Deploy]; friendly
 *     unit attacks here -> one attacker +2M; Hold here -> may return to hand.
 *  5. Jarvan IV              rad-091 Unit 4+1 Body / 4; your Deploy gear have
 *     [Action]; conquer here with a friendly Deploy gear -> channel
 *     1 rune exhausted.
 *  6. Battlefield Armorer    rad-130 Unit 3/3 Order; friendly gear dies at a
 *     battlefield -> may pay 1 to return it (BLOCKED: no gear-death event).
 *  7. Steadfast Outrider     rad-128 Unit 4/3 Order [Tank]; +2M while 2+ other
 *     friendly units and/or gear are at its battlefield.
 *  8. Overloaded Traveler    rad-072 Unit 2/2 Body; +1M while a friendly
 *     [Deploy] gear is at its battlefield.
 *  9. Reckless Innovator     rad-105 Unit 3/3 Chaos [Accelerate]; when it
 *     becomes exhausted, choose: a Gold token exhausted, or pay Chaos to draw 1.
 * 10. Lingering Animus       rad-005 Unit 2/2 Fury; enters ready if a friendly
 *     unit or gear died this turn (TURN-HISTORY: ledger-backed, see the card).
 */
import { isBattlefieldIndex } from "./battlefield-slot.js";
import type {
  CardDefinition,
  ResolveContext,
  TargetSpec,
  TriggerTargetSpec,
} from "./carddefs.js";
import type { ActivatedAbilitySpec } from "./activated.js";
import {
  drawCards,
  friendlyDeployGearAtBattlefield,
  findUnit,
  modifyMight,
  moveCardToZone,
} from "./effects.js";
import { playGearToken, playTokens } from "./actions.js";
import { captureBoardTarget, resolveBoardTarget } from "./board-target.js";
import { channelRunes, payPower } from "./resources.js";
import { findBoardCard } from "./gear.js";
import {
  BECAME_EXHAUSTED_TRIGGER_WHEN,
  FRIENDLY_UNIT_ATTACKED_HERE_TRIGGER_WHEN,
  GEAR_DIED_TRIGGER_WHEN,
} from "./triggers.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared helpers ─────────────────────────────────────────

/** A non-hidden Board Unit (Base or Battlefield) — 355.9.a.1 / 811.1.c.1. */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/** "a friendly unit" spell/effect target (403.2). */
const friendlyBoardUnit: TargetSpec = {
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

/** "a friendly unit" in trigger shape (403.2). */
const friendlyUnitTriggerTarget: TriggerTargetSpec = {
  targetKind: "object",
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  sourceZones: ["board"],
  cardTypes: ["Unit"],
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

/** "one of them" — choose a friendly attacker; retain its identity on the Chain item. */
const friendlyBattlefieldUnitTriggerTarget: TriggerTargetSpec = {
  targetKind: "object",
  description: "a friendly unit that attacked at that battlefield",
  countMin: 1,
  countMax: 1,
  // "battlefield" is not one of the cardTypes lookup pools, so the Unit
  // requirement is enforced by isValid (same shape as K'Sante).
  sourceZones: ["battlefield"],
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    if (unit === undefined || unit.controllerId !== controllerId) return false;

    // designation, not every friendly Unit that happens to be there. The
    // engine's single source for that designation is the Battlefield's
    // `attackerId` (combat.ts::recordAttackerDesignations;
    // permanent-modifier.ts reads the same field). A Unit at a battlefield
    // with no attacking player, or controlled by the defender, is not a legal
    // choice.
    if (unit.battlefieldIndex === undefined) return false;
    const battlefield = state.battlefields[unit.battlefieldIndex];
    return battlefield !== undefined && battlefield.attackerId === controllerId;
  },
};

// ─── 1. Amateur Demolitionist (rad-001-167) ─────────────────

export const AMATEUR_DEMOLITIONIST_ENTITY_ID = "Amateur Demolitionist::Unit";
export const AMATEUR_DEMOLITIONIST_BOMB_COUNT = 1;

/**
 * Unit, 2 Energy, Might 1 (Chaos). Printed:
 *   "When you play me, play a Bomb gear token to a battlefield. (It has
 *    [Deploy]. When it dies, deal 2 to an enemy there and kill your other
 *    Bombs there.)"
 *
 * 383.4.a/383.4.a.2: the `played` trigger. 355.10.d: "to a battlefield" is a
 * LOCATION choice (`requiresBattlefieldChoice`), never a card target. 440.2 /
 * 184.1: the Bomb token is created directly at that Battlefield, exhausted;
 * 187.12 supplies its body and [Deathknell].
 */
export const AmateurDemolitionist: CardDefinition = {
  entityId: AMATEUR_DEMOLITIONIST_ENTITY_ID,
  name: "Amateur Demolitionist",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "battlefield-choice", "token-create"],
  supportNotes: [],
  ruleBasis:
    "rad-001-167; 'When you play me, play a Bomb gear token to a battlefield.' " +
    "— 383.4.a/383.4.a.2 (played), 355.10.d (Battlefield Location choice), " +
    "440.2/184.1 (Bomb Gear token at that Battlefield, exhausted), 187.12 " +
    "(Bomb token body and Deathknell).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      requiresBattlefieldChoice: true,
      ruleBasis:
        "rad-001-167 — 'When you play me, play a Bomb gear token to a " +
        "battlefield.' (383.4.a, 355.10.d, 440.2, 184.1, 187.12)",
      resolve: (ctx: ResolveContext) => {
        const chosen = ctx.item.battlefieldChoice;
        if (!isBattlefieldIndex(ctx.state, chosen)) {
          ctx.log(
            `Amateur Demolitionist: no valid battlefield choice (${String(chosen)}) — no token (355.10.d)`,
          );
          return;
        }
        if (ctx.state.battlefields[chosen] === undefined) {
          ctx.log("Amateur Demolitionist: chosen battlefield does not exist — no token");
          return;
        }
        const tokens = playTokens(ctx.state, {
          specId: "Bomb::base",
          controllerId: ctx.item.controllerId,
          location: chosen,
          count: AMATEUR_DEMOLITIONIST_BOMB_COUNT,
        });
        ctx.log(
          `Amateur Demolitionist: played ${tokens.length} Bomb token(s) at battlefield ${chosen} (440.2)`,
        );
      },
    },
  ],
};

// ─── 2. Momentary Companion (rad-095-167) ───────────────────

export const MOMENTARY_COMPANION_ENTITY_ID = "Momentary Companion::Unit";

/**
 * Unit, 4 Energy, Might 4 (Chaos), [Hidden]. Printed:
 *   "[Hidden] (Hide now for [A] to react with later for [0].)"
 *   "When you play me, if it's not your turn, give me [Temporary]. (Kill me at
 *    the start of my controller's Beginning Phase, before scoring.)"
 *
 * [Hidden] is a printed keyword carried by the CardLookup list (hidden.ts).
 * 383.4.a/383.2.a.1: "if it's not your turn" is part of the condition. The
 * grant sets `CardInstance.temporary`, which turn.ts removes in the Beginning
 * Step (816.1.b, before scoring) exactly like the printed keyword.
 */
export const MomentaryCompanion: CardDefinition = {
  entityId: MOMENTARY_COMPANION_ENTITY_ID,
  name: "Momentary Companion",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["hidden", "triggered-ability", "temporary-keyword"],
  supportNotes: [],
  ruleBasis:
    "rad-095-167; '[Hidden] When you play me, if it's not your turn, give me " +
    "[Temporary].' — 421/811 (Hidden keyword), 383.4.a/383.2.a.1 (played + " +
    "turn condition), 816.1.b/816.1.c ([Temporary] kill at the controller's " +
    "Beginning Phase before scoring).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      condition: (state, source, event) =>
        event?.kind === "played" && event.playerId !== state.turnPlayerId,
      ruleBasis:
        "rad-095-167 — 'When you play me, if it's not your turn, give me " +
        "[Temporary].' (383.4.a, 383.2.a.1, 816.1.b)",
      resolve: (ctx: ResolveContext) => {
        const self = boardUnit(ctx.state, ctx.item.instanceId);
        if (self === undefined || self.controllerId !== ctx.item.controllerId) {
          ctx.log(
            "Momentary Companion: source is no longer a friendly Board Unit — no [Temporary] (383.2.c.2)",
          );
          return;
        }
        self.temporary = true;
        ctx.log(
          `Momentary Companion: played on an opponent's turn — gained [Temporary] (816.1.b)`,
        );
      },
    },
  ],
};

// ─── 3. Invigorating Bloom (rad-035-167) ────────────────────

export const INVIGORATING_BLOOM_ENTITY_ID = "Invigorating Bloom::Gear";
export const INVIGORATING_BLOOM_MIGHT_BONUS = 3;

/**
 * Gear, 3 Energy, non-equippable (Calm). Printed:
 *   "When you play this, give a friendly unit +3 [M] this turn."
 *   "Exhaust a friendly [Mighty] unit, [T]: Draw 1."
 *
 * 383.4.a: the played trigger grants a `untilEndOfTurn` Might modifier
 * (143.2.c/317.2.c). 377.1/377.3: the second line is an Activated Ability; its
 * base cost is [Exhaust] the source plus [Exhaust] a chosen friendly [Mighty]
 * Unit (`costExhaustUnit` + `costExhaustUnitMighty`), then Draw 1 (431).
 */
export const InvigoratingBloom: CardDefinition = {
  entityId: INVIGORATING_BLOOM_ENTITY_ID,
  name: "Invigorating Bloom",
  cardType: "Gear",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Calm" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Calm" },
    equippable: false,
  },
  targets: [],
  requires: [
    "gear",
    "triggered-ability",
    "targeting",
    "temporary-modifier",
    "turn-expiration",
    "activated-ability",
    "exhaust",
    "mighty",
    "draw",
  ],
  supportNotes: [],
  ruleBasis:
    "rad-035-167; 'When you play this, give a friendly unit +3 [M] this turn. " +
    "Exhaust a friendly [Mighty] unit, [T]: Draw 1.' — 383.4.a (played), 403.2 " +
    "(target at finalization), 143.2.c/317.2.c (+3 Might this turn), " +
    "377.1/377.3 (activated ability), 143.3/416.2 (Exhaust costs), 5+ Might = " +
    "[Mighty] (mighty.ts), 431 (Draw 1).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [friendlyUnitTriggerTarget],
      ruleBasis:
        "rad-035-167 — 'When you play this, give a friendly unit +3 [M] this " +
        "turn.' (383.4.a, 403.2, 143.2.c/317.2.c)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
        if (target === undefined || target.controllerId !== ctx.item.controllerId) {
          ctx.log("Invigorating Bloom: target mistargeted — +3 [M] ignored (359.3.e.5)");
          return;
        }
        modifyMight(
          ctx.state,
          target.instanceId,
          INVIGORATING_BLOOM_MIGHT_BONUS,
          "untilEndOfTurn",
          INVIGORATING_BLOOM_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(
          `Invigorating Bloom: gave ${target.instanceId} +${INVIGORATING_BLOOM_MIGHT_BONUS} [M] this turn (143.2.c)`,
        );
      },
    },
  ],
};

/** The printed activated ability, registered by the RAD opt-in. */
export const INVIGORATING_BLOOM_ACTIVATION: ActivatedAbilitySpec = {
  costExhaust: true,
  costExhaustUnit: { scope: "friendly" },
  costExhaustUnitMighty: true,
  effectText: "Exhaust a friendly [Mighty] unit, [T]: Draw 1.",
  resolve: (ctx) => {

    // a Burn Out can perform the mandatory randomized Trash recycle (432.2.b).
    drawCards(ctx.state, ctx.playerId, 1, ctx.rng);
    ctx.log(
      `Invigorating Bloom: exhausted a friendly [Mighty] unit and itself — drew 1 (431)`,
    );
  },
};

// ─── 4. Demacian Standard (rad-156-167) ─────────────────────

export const DEMACIAN_STANDARD_ENTITY_ID = "Demacian Standard::Gear";
export const DEMACIAN_STANDARD_MIGHT_BONUS = 2;

/**
 * Gear, 2 Energy + 1 Body/Order Power, non-equippable, [Deploy]. Printed:
 *   "[Deploy] (Play this only to a battlefield. When an opponent holds here,
 *    kill this.)"
 *   "When one or more friendly units attack here, give one of them +2 [M] this
 *    turn."
 *   "When you hold here, you may return this to its owner's hand."
 *
 * 830.1.a/830.1.b (Deploy) is the keyword pipeline's. 383.4.e: the attack
 * trigger uses the source-other "friendly unit attacked here" shape over the
 * existing `attacked` event; "one or more" yields one trigger (383.1.b). 355.9
 * / 403.2: the +2 target is one of those friendly Units. 473.2.b/383.4.d.2:
 * the Hold trigger is the Gear present at the Battlefield that Scored; 403.1
 * makes it optional and moveCardToZone performs the owner-routed return.
 */
export const DemacianStandard: CardDefinition = {
  entityId: DEMACIAN_STANDARD_ENTITY_ID,
  name: "Demacian Standard",
  cardType: "Gear",
  cost: {
    energy: 2,
    powerAmount: 1,
    powerDomain: "Body",
    powerDomains: ["Body", "Order"],
  },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Body" },
    equippable: false,
  },
  targets: [],
  requires: [
    "gear",
    "deploy",
    "triggered-ability",
    "targeting",
    "temporary-modifier",
    "turn-expiration",
    "return-to-hand",
  ],
  supportNotes: [],
  ruleBasis:
    "rad-156-167; '[Deploy] When one or more friendly units attack here, give " +
    "one of them +2 [M] this turn. When you hold here, you may return this to " +
    "its owner's hand.' — 830.1.a/830.1.b (Deploy), 383.4.e (Attack Trigger), " +
    "383.1.b (one trigger per simultaneous fulfilment), 355.9/403.2 (target), " +
    "143.2.c/317.2.c (+2 Might this turn), 473.2.b/383.4.d.2 (Hold), 403.1 " +
    "('you may'), 107.6.f/056.2/435 (owner-routed return to hand), " +
    "135.2.e.6.c (either listed Domain pays the Power).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: FRIENDLY_UNIT_ATTACKED_HERE_TRIGGER_WHEN,
      targets: [friendlyBattlefieldUnitTriggerTarget],
      onFinalize: captureBoardTarget,
      ruleBasis:
        "rad-156-167 — 'When one or more friendly units attack here, give one " +
        "of them +2 [M] this turn.' (383.4.e, 383.1.b, 403.2, 143.2.c)",
      resolve: (ctx: ResolveContext) => {
        const target = resolveBoardTarget(ctx.state, ctx.item);
        if (
          target === undefined ||
          !isUnitInstance(target) || target.hidden ||
          target.controllerId !== ctx.item.controllerId
        ) {
          ctx.log(
            "Demacian Standard: target is no longer a friendly Board unit — +2 [M] ignored (359.3.e.5)",
          );
          return;
        }
        modifyMight(
          ctx.state,
          target.instanceId,
          DEMACIAN_STANDARD_MIGHT_BONUS,
          "untilEndOfTurn",
          DEMACIAN_STANDARD_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(
          `Demacian Standard: gave ${target.instanceId} +${DEMACIAN_STANDARD_MIGHT_BONUS} [M] this turn (143.2.c)`,
        );
      },
    },
    {
      when: "held",
      optional: true,
      ruleBasis:
        "rad-156-167 — 'When you hold here, you may return this to its owner's " +
        "hand.' (473.2.b/383.4.d.2, 403.1, 107.6.f/056.2/435)",
      resolve: (ctx: ResolveContext) => {
        const gear = findBoardCard(ctx.state, ctx.item.instanceId);
        if (gear === undefined || gear.cardType !== "Gear") {
          ctx.log(
            "Demacian Standard: source is no longer a Board Gear — return ignored (383.2.c.2)",
          );
          return;
        }
        const ownerId = gear.ownerId;
        moveCardToZone(ctx.state, gear, "hand");
        ctx.log(
          `Demacian Standard: Hold — returned to owner ${ownerId}'s hand (473.2.b)`,
        );
      },
    },
  ],
};

// ─── 5. Jarvan IV (rad-091-167) ─────────────────────────────

export const JARVAN_IV_ENTITY_ID = "Jarvan IV, Martial Paragon::Unit";

/**
 * Unit, 4 Energy + 1 Body Power, Might 4 (Body). Printed:
 *   "Your gear with [Deploy] have [Action]. (They can be played on your turn or
 *    in showdowns.)"
 *   "When I conquer, if there is a friendly gear with [Deploy] here, channel 1
 *    rune exhausted."
 *
 * IMPLEMENTED: the Conquer trigger. 473.2.a/383.4.c.2: the source is present at
 * the Battlefield that Scored and controlled by the conquering player; the
 * additional condition reads the friendly Deploy Gear resting there (830.1.b.3
 * puts it in `bf.deployGears`). 431.2: channel 1 rune exhausted.
 */
export const JarvanIV: CardDefinition = {
  entityId: JARVAN_IV_ENTITY_ID,
  name: "Jarvan IV, Martial Paragon",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "channel-rune"],
  friendlyDeployGearKeywords: ["Action"],
  supportNotes: [],
  ruleBasis:
    "rad-091-167 (official card face: 4 Energy + 1 Body Power, Might 4); " +
    "'When I conquer, if there is a friendly gear with [Deploy] here, channel " +
    "1 rune exhausted.' — 473.2.a/383.4.c.2 (Conquer), 383.2.a.1 (additional " +
    "condition), 830.1.b.3 (Deploy Gear at the Battlefield), 431.2 (channel " +
    "exhausted). 'Your gear with [Deploy] have [Action].' — 806.1.c.1, 806.4.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      condition: (state, source) => friendlyDeployGearAtBattlefield(source, state, source.controllerId),
      ruleBasis:
        "rad-091-167 — 'When I conquer, if there is a friendly gear with " +
        "[Deploy] here, channel 1 rune exhausted.' (473.2.a, 383.2.a.1, 830.1.b.3)",
      resolve: (ctx: ResolveContext) => {
        // 383.2.a.1 / 359.3.f.3: presence and the Deploy gear were checked
        // when Conquer fulfilled the condition, before the response window.
        const channeled = channelRunes(ctx.state, ctx.item.controllerId, 1, {
          arriveExhausted: true,
        });
        ctx.log(
          `Jarvan IV: conquered with a friendly [Deploy] gear here — channeled ${channeled.length} rune(s) exhausted (431.2)`,
        );
      },
    },
  ],
};

// ─── 6. Battlefield Armorer (rad-130-167) ───────────────────

export const BATTLEFIELD_ARMORER_ENTITY_ID = "Battlefield Armorer::Unit";

/**
 * Unit, 3 Energy, Might 3 (Order). Printed:
 *   "When a friendly gear at a battlefield dies, you may pay [1] to return it
 *    to its owner's hand."
 *
 * Bind the Gear death snapshot and optional Energy payment.
 */
export const BattlefieldArmorer: CardDefinition = {
  entityId: BATTLEFIELD_ARMORER_ENTITY_ID,
  name: "Battlefield Armorer",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability"],
  supportNotes: [],
  ruleBasis:
    "rad-130-167; 'When a friendly gear at a battlefield dies, you may pay " +
    "[1] to return it to its owner's hand.' — 383.3.a death snapshot; " +
    "403.1.b.1 optional Energy payment; 124.1 / 108.3 owner-routed return; 186.1 token cessation.",
  triggeredAbilities: [{
    when: GEAR_DIED_TRIGGER_WHEN, captureEventSource: true, optional: true,
    costWithinInstruction: { kind: "energy", amount: 1 },
    ruleBasis: "core-20261009: rad-130-167 / 383.3.a, 403.1.b.1, 108.3",
    condition: (_state, source, event) => event?.kind === "gearDied" &&
      event.playerId === source.controllerId && event.deathLocation === "battlefield",
    resolve: ({ state, item }) => {
      const card = state.players.flatMap(player => player.trash).find(card => card.instanceId === item.triggerEventSourceInstanceId);
      if (card) moveCardToZone(state, card, "hand");
    },
  }],
  resolve: () => {},
};

// ─── 7. Steadfast Outrider (rad-128-167) ────────────────────

export const STEADFAST_OUTRIDER_ENTITY_ID = "Steadfast Outrider::Unit";
export const STEADFAST_OUTRIDER_MIGHT_BONUS = 2;
export const STEADFAST_OUTRIDER_OTHER_REQUIRED = 2;

/**
 * Unit, 4 Energy, Might 3 (Order), [Tank]. Printed:
 *   "[Tank] (I must be assigned combat damage first.)"
 *   "While there are 2 or more other friendly units and/or gear at my
 *    battlefield, I have +2 [M]."
 *
 * [Tank] is read from the printed keyword list (815.1). The conditional Might
 * is a derived static read in effectiveMight: other friendly Units plus Gear at
 * the source's own Battlefield (Deploy Gear in `bf.deployGears` and attached
 * Gear on a Unit there). Nothing is stored.
 */
export const SteadfastOutrider: CardDefinition = {
  entityId: STEADFAST_OUTRIDER_ENTITY_ID,
  name: "Steadfast Outrider",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  mightIfOtherFriendlyAtBattlefield: {
    atLeast: STEADFAST_OUTRIDER_OTHER_REQUIRED,
    amount: STEADFAST_OUTRIDER_MIGHT_BONUS,
    includeGear: true,
  },
  requires: ["tank", "permanent-modifier"],
  supportNotes: [],
  ruleBasis:
    "rad-128-167; '[Tank] While there are 2 or more other friendly units and/or " +
    "gear at my battlefield, I have +2 [M].' — 815.1 (Tank), 143.2.c / 478.1 " +
    "(derived continuous Might), 355.9.a.1 ('my battlefield'), 830.1.b.3 " +
    "(Deploy Gear location).",
  resolve: () => {},
};

// ─── 8. Overloaded Traveler (rad-072-167) ───────────────────

export const OVERLOADED_TRAVELER_ENTITY_ID = "Overloaded Traveler::Unit";
export const OVERLOADED_TRAVELER_MIGHT_BONUS = 1;

/**
 * Unit, 2 Energy, Might 2 (Body). Printed:
 *   "While there's a friendly gear with [Deploy] at my battlefield, I have +1
 *    [M]."
 *
 * Derived from the Gear's location on every effectiveMight read.
 */
export const OverloadedTraveler: CardDefinition = {
  entityId: OVERLOADED_TRAVELER_ENTITY_ID,
  name: "Overloaded Traveler",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  mightWhileFriendlyDeployGearAtBattlefield: OVERLOADED_TRAVELER_MIGHT_BONUS,
  requires: ["permanent-modifier", "deploy"],
  supportNotes: [],
  ruleBasis:
    "rad-072-167; 'While there's a friendly gear with [Deploy] at my " +
    "battlefield, I have +1 [M].' — 143.2.c/478.1 (derived continuous Might), " +
    "355.9.a.1 ('my battlefield'), 830.1.b.3 (Deploy Gear at a Battlefield).",
  resolve: () => {},
};

// ─── 9. Reckless Innovator (rad-105-167) ────────────────────

export const RECKLESS_INNOVATOR_ENTITY_ID = "Reckless Innovator::Unit";
export const RECKLESS_INNOVATOR_MODES = ["gold", "draw"] as const;

/**
 * must actually be able to pay when choosing the mode. A mode whose cost
 * cannot be paid is not a legal choice, so only `gold` remains. The test is the
 * same availability `resources.payPower` uses: matching/Universal pool Power
 * plus matching/Universal Runes (163.2 / 163.2.b).
 */
function recklessInnovatorAvailableModes(
  state: GameState,
  controllerId: PlayerId,
): readonly string[] {
  const player = state.players[controllerId];
  const poolChaos = (player.powerPool.Chaos ?? 0) + (player.powerPool.Universal ?? 0);
  const runeChaos = player.runeBoard.filter(
    (rune) => rune.domains.includes("Chaos") || rune.domains.includes("Universal"),
  ).length;
  return poolChaos + runeChaos >= 1
    ? RECKLESS_INNOVATOR_MODES
    : (["gold"] as const);
}

/**
 * Unit, 3 Energy, Might 3 (Chaos), [Accelerate]. Printed:
 *   "[Accelerate] (You may pay [1][Chaos] as an additional cost to have me
 *    enter ready.)"
 *   "When I become exhausted, choose one — Play a Gold gear token exhausted.
 *    Pay [Chaos] to draw 1."
 *
 * [Accelerate] is the shared optional additional cost, registered by the RAD
 * opt-in with {1 Energy + 1 Chaos}. 416.2/383.1.b: the trigger fires on the
 * ready→exhausted transition through `became-exhausted.ts`; entering exhausted
 * is not a "become" (143.4). 403.2: the choose-one set is `modes`; the chosen
 * mode travels on the Chain item. Gold is created at Base, exhausted (187.5);
 * the draw mode pays one Chaos Power first (163.2) then draws (431).
 */
export const RecklessInnovator: CardDefinition = {
  entityId: RECKLESS_INNOVATOR_ENTITY_ID,
  name: "Reckless Innovator",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: [
    "accelerate",
    "triggered-ability",
    "token-create",
    "draw",
    "power-payment",
  ],
  supportNotes: [],
  ruleBasis:
    "rad-105-167; '[Accelerate] When I become exhausted, choose one — Play a " +
    "Gold gear token exhausted; Pay [Chaos] to draw 1.' — 355.1.a/356.1 " +
    "(Accelerate additional cost), 416.2/383.1.b (ready→exhausted event), " +
    "403.2 (choose-one modes), 187.5 (Gold Gear token, exhausted), 163.2 " +
    "(pay 1 Chaos Power), 431 (Draw 1).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: BECAME_EXHAUSTED_TRIGGER_WHEN,
      modes: RECKLESS_INNOVATOR_MODES,
      availableModes: recklessInnovatorAvailableModes,
      ruleBasis:
        "rad-105-167 — 'When I become exhausted, choose one —' (416.2, 403.2); " +
        "the draw mode's [Chaos] cost must be payable when the mode is chosen " +
        "(203.3 / 403.2).",
      resolve: (ctx: ResolveContext) => {
        if (ctx.item.chosenMode === "gold") {
          const token = playGearToken(ctx.state, {
            tokenEntityId: "Gold::Gear",
            controllerId: ctx.item.controllerId,
            location: "base",
            ready: false,
          });
          ctx.log(
            `Reckless Innovator: played an exhausted Gold gear token at Base (${token.instanceId}; 187.5)`,
          );
          return;
        }
        if (ctx.item.chosenMode === "draw") {
          const paid = payPower(ctx.state.players[ctx.item.controllerId], "Chaos", 1);
          if (!paid) {
            ctx.log(
              "Reckless Innovator: no Chaos Power to pay — draw mode does nothing (163.2)",
            );
            return;
          }
          drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
          ctx.log("Reckless Innovator: paid [Chaos] and drew 1 (431)");
          return;
        }
        throw new Error(
          "Reckless Innovator: no declared mode on the chain item (rule 403.2)",
        );
      },
    },
  ],
};

// ─── 10. Lingering Animus (rad-005-167) ─────────────────────

export const LINGERING_ANIMUS_ENTITY_ID = "Lingering Animus::Unit";

/**
 * Unit, 2 Energy, Might 2 (Fury). Printed:
 *   "I enter ready if a friendly unit or gear died this turn."
 *
 * TURN-HISTORY (core-20261009): the condition is `entersReadyIf: "friendly-unit-or-gear-died-this-turn"`,
 * read at placement (143.4) from the controller's this-turn ledger (turn-ledger.ts: unitsDiedControlled +
 * gearDiedControlled). Gear deaths are now recorded at the single killGear exit (gear.ts), so the
 * previous "no turn-scoped death history" blocker no longer applies. The definition is RAD-scope only.
 */
export const LingeringAnimus: CardDefinition = {
  entityId: LINGERING_ANIMUS_ENTITY_ID,
  name: "Lingering Animus",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Fury" },
  entersReadyIf: "friendly-unit-or-gear-died-this-turn",
  targets: [],
  requires: ["conditional"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: rad-005-167 Lingering Animus (Unit, Fury); 'I enter ready if a friendly unit or gear died this turn.' — " +
    "143.4 (entry-state, read at placement), 383.3.a (controller of the dying Unit/Gear), 317.2.c (ledger cleared at the " +
    "Ending Phase); turn-ledger.ts::unitsDiedControlled + gearDiedControlled.",
  resolve: () => {},
};


// ─── Batch 15 list (consumed by cards-rad.ts) ──────────────

export const R85_BATCH15_RAD_DEFINITIONS: readonly CardDefinition[] = [
  AmateurDemolitionist,
  MomentaryCompanion,
  InvigoratingBloom,
  DemacianStandard,
  JarvanIV,
  BattlefieldArmorer,
  SteadfastOutrider,
  OverloadedTraveler,
  RecklessInnovator,
  LingeringAnimus,
];
