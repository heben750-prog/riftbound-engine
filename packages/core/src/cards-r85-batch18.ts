/**
 *
 * PURE module: it registers nothing on import. `cards-real.ts` calls
 * `registerR85Batch18GlobalDefinitions()` next to the other batch registrations,
 * so all ten definitions enter the ordinary registry and none is RAD-only.
 *
 * (pinned gallery, printings ogn-091-298, ogn-103-298, ogn-251-298,
 * sfd-106-221, sfd-032-221, ogn-130-298, ogn-238-298, ogn-090-298,
 * ogn-190-298, ven-063-166), never from the brief.
 *
 *  1. Pit Crew              ogn-091 Unit 3 Mind / 3.  When you play a gear, ready me.
 *  2. Ravenbloom Student    ogn-103 Unit 2 Mind / 2.  When you play a spell, +1 [M] this turn.
 *  3. Jinx Loose Cannon     ogn-251 Legend (Fury/Chaos). Beginning Phase: draw 1 if hand <= 1.
 *  4. Show of Strength      sfd-106 Spell [Reaction] 2 + 1 Body. Draw 1 per own [Mighty] unit.
 *  5. Disarming Rake        sfd-032 Unit 3 + 1 Calm / 2. Played: you may kill a gear.
 *  6. Crackshot Corsair     ogn-130 Unit 3 Body / 3. Attack: deal 1 to an enemy unit here.
 *  7. Leona Determined      ogn-238 Unit 4 + 1 Order / 4 [Shield]. Attack: stun an enemy unit here.
 *  8. Orb of Regret         ogn-090 Gear 1 Mind. [T]: give a unit -1 [M] this turn, minimum 1.
 *  9. Kog'Maw Caustic       ogn-190 Unit 3 + 1 Chaos / 1. [Deathknell]: deal 4 to all units here.
 * 10. Nasus Guardian        ven-063 Unit 5 + 1 Mind / 6. Once each turn, when an enemy
 *     unit here dies, channel 1 rune exhausted.
 *
 * Capability re-check for the brief's "#5–#7 were BLOCKED" note:
 *  - "a gear" is a Board Gear and the single kill exit is gear.ts::killGear
 *    (already used by Pickpocket, batch 17) — supported.
 *  - "when I attack … here" is the `attacked` event plus
 *    `scopeToSourceBattlefield` on the trigger target group (355.10.a) — the
 *    same wiring K'Sante / Demacian Standard use; the source's Battlefield is
 *    the trigger's own. Supported.
 *  - stun is stun.ts::stunUnit (423/424). Supported.
 * None of #5–#7 is left BLOCKED.
 */
import type {
  ActivatedAbilitySpec,
} from "./activated.js";
import type {
  CardDefinition,
  ResolveContext,
  TriggerTargetSpec,
} from "./carddefs.js";
import {
  hasCardDefinition,
  registerCard,
} from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { implicitTarget } from "./card-effects-spec.js";
import { deathknellAbility } from "./cards-deathknell.js";
import {
  dealDamage,
  drawCards,
  effectiveMight,
  findUnit,
  modifyMight,
} from "./effects.js";
import { findBoardCard, killGear } from "./gear.js";
import { isMighty } from "./mighty.js";
import { channelRunes } from "./resources.js";
import { isShieldUnit, registerShieldValue } from "./shield.js";
import { stunUnit } from "./stun.js";
import {
  CARD_PLAYED_TRIGGER_WHEN,
  SPELL_PLAYED_TRIGGER_WHEN,
  UNIT_DIED_TRIGGER_WHEN,
  findBoardInstance,
} from "./triggers.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isFaceUpGear, isUnitInstance } from "./unit-type.js";

// ─── Shared helpers ─────────────────────────────────────────

/** A face-up Unit on the Board (Base or Battlefield) — 355.9.a.1. */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/** "an enemy unit here" — a Unit not controlled by the ability's controller. */
export const enemyUnitHere: TriggerTargetSpec = {
  description: "an enemy unit here",
  countMin: 1,
  countMax: 1,
  sourceZones: ["battlefield"],
  // 355.10.a: "here" is the SOURCE Battlefield; the trigger enumerator and
  // finalizer keep only candidates at that Battlefield.
  scopeToSourceBattlefield: true,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId !== controllerId;
  },
};

/** "a gear" — any player's Board Gear (355.10.a; 148.2 Gear are not Units). */
const anyBoardGear: TriggerTargetSpec = {
  description: "a gear",
  countMin: 1,
  countMax: 1,
  sourceZones: ["board"],
  cardTypes: ["Gear"],
  isValid: (state, instanceId) => {
    const gear = findBoardCard(state, instanceId);
    return isFaceUpGear(gear);
  },
};

/** Count the controller's [Mighty] Board Units (5+ effective Might). */
function countMightyUnits(state: GameState, controllerId: PlayerId): number {
  let count = 0;
  for (const unit of state.players[controllerId].base) {
    if (isUnitInstance(unit) && isMighty(state, unit)) count++;
  }
  for (const battlefield of state.battlefields) {
    for (const unit of battlefield.units) {
      if (
        unit.controllerId === controllerId &&
        isUnitInstance(unit) &&
        isMighty(state, unit)
      ) {
        count++;
      }
    }
  }
  return count;
}

/** Activated resolution fallback: read the target off the Chain item. */
function activatedTargetFromChain(state: GameState, instanceId: string): string | undefined {
  const item = [...state.chain]
    .reverse()
    .find(
      (candidate) =>
        candidate.instanceId === instanceId &&
        candidate.itemType === "activatedAbility",
    );
  return item?.targetInstanceIds[0];
}

// ─── 1. Pit Crew (ogn-091-298) ──────────────────────────────

export const PIT_CREW_ENTITY_ID = "Pit Crew::Unit";

/**
 * Unit, 3 Energy (Mind), Might 3. Printed:
 *   "When you play a gear, ready me."
 *
 * 383.4.a / P1: a completed Gear play emits `cardPlayed` with `cardType:
 * "Gear"`; "you" is the controller Condition. 416.1/416.3: readiness is the
 * binary Exhausted state, restored by effects.ts::readyUnit (already-ready is
 * a no-op, so a second trigger cannot "double ready" anything).
 */
export const PitCrew: CardDefinition = {
  entityId: PIT_CREW_ENTITY_ID,
  name: "Pit Crew",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "ready"],
  supportNotes: [],
  ruleBasis:
    "ogn-091-298; 'When you play a gear, ready me.' — 383.4.a/P1 (cardPlayed " +
    "Gear, controller condition), 416.1/416.3 (Ready/Exhausted), " +
    "effects.ts::readyUnit.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: CARD_PLAYED_TRIGGER_WHEN,
      includesTokenPlays: true,
      condition: (_state, source, event) =>
        event?.kind === "cardPlayed" &&
        event.cardType === "Gear" &&
        event.playerId === source.controllerId,
      ruleBasis:
        "ogn-091-298 — 'When you play a gear, ready me.' (383.4.a/P1, 416.1)",
      effects: [{ op: "ready", target: implicitTarget("self", "me") }],
    },
  ],
};

// ─── 2. Ravenbloom Student (ogn-103-298) ────────────────────

export const RAVENBLOOM_STUDENT_ENTITY_ID = "Ravenbloom Student::Unit";

/**
 * Unit, 2 Energy (Mind), Might 2. Printed:
 *   "When you play a spell, give me +1 [M] this turn."
 *
 * 383.4.a/P1: `spellPlayed` carries the caster as `playerId`; "me" is the
 * source. 143.2.c/317.2.c: +1 Might until end of turn (one modifier per
 * completed spell play).
 */
export const RavenbloomStudent: CardDefinition = {
  entityId: RAVENBLOOM_STUDENT_ENTITY_ID,
  name: "Ravenbloom Student",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "temporary-modifier", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "ogn-103-298; 'When you play a spell, give me +1 [M] this turn.' — " +
    "383.4.a/P1 (spellPlayed, controller condition), 143.2.c/317.2.c (+1 " +
    "Might this turn).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: SPELL_PLAYED_TRIGGER_WHEN,
      condition: (_state, source, event) =>
        event?.kind === "spellPlayed" && event.playerId === source.controllerId,
      ruleBasis:
        "ogn-103-298 — 'When you play a spell, give me +1 [M] this turn.' " +
        "(383.4.a/P1, 143.2.c/317.2.c)",
      resolve: (ctx: ResolveContext) => {
        // 383.2.c.2 — "me" is the source. If it has left the Board before this ability resolves (e.g. a
        // response returned it to hand), it is a new object (124.1) and there is nothing to pump.
        if (findBoardInstance(ctx.state, ctx.item.instanceId) === undefined) {
          ctx.log("Ravenbloom Student: source left the Board — no +1 [M] (383.2.c.2)");
          return;
        }
        modifyMight(
          ctx.state,
          ctx.item.instanceId,
          1,
          "untilEndOfTurn",
          RAVENBLOOM_STUDENT_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(`Ravenbloom Student: controller played a spell — +1 [M] this turn (143.2.c)`);
      },
    },
  ],
};

// ─── 3. Jinx Loose Cannon (ogn-251-298) ─────────────────────

export const JINX_LOOSE_CANNON_ENTITY_ID = "Jinx Loose Cannon::Legend";

/**
 * Legend (Fury/Chaos). Printed:
 *   "At start of your Beginning Phase, draw 1 if you have one or fewer cards
 *    in your hand."
 *
 * 174.2.b/384.2: a Legend ability is evaluated from its controller's Legend
 * Zone (`sourceZone: "legendZone"`). 315.2.a: the Beginning Phase event names
 * the player whose phase started; "your" is the controller Condition. 431 /
 * 432: draw through the Burn Out-aware `drawCards` entry point.
 *
 * A Legend has no CardDefinition.cardType member; "Other" is the honest
 * carrier used by Lux / Exemplar of Demacia. The instance's `cardType:
 * "Legend"` comes from CardLookup at setup.
 */
export const JinxLooseCannon: CardDefinition = {
  entityId: JINX_LOOSE_CANNON_ENTITY_ID,
  name: "Jinx Loose Cannon",
  cardType: "Other",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["triggered-ability", "draw", "burnout"],
  supportNotes: [],
  ruleBasis:
    "ogn-251-298; 'At start of your Beginning Phase, draw 1 if you have one " +
    "or fewer cards in your hand.' — 174.2.b/384.2 (Legend Zone source), " +
    "315.2.a (Beginning Phase), 383.2.a.1 ('your'), 431/432 (draw; Burn Out).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "beginningPhase",
      sourceZone: "legendZone",
      // 383.2.a: the Condition is only the Beginning Phase event of "your" (controller).
      // 383.2.a.1: "if you have one or fewer cards in your hand" is NOT immediately after
      // the Condition, so it is part of the Effect, not the Trigger Condition — the
      // Loose Cannon example in 383.2.a.1 says exactly this. It is therefore checked at
      // resolution, not when the trigger is queued.
      condition: (state, source, event) =>
        event?.kind === "beginningPhase" &&
        event.playerId === source.controllerId,
      ruleBasis:
        "ogn-251-298 — 'At start of your Beginning Phase, draw 1 if you have " +
        "one or fewer cards in your hand.' (315.2.a, 383.2.a.1, 431)",
      resolve: (ctx: ResolveContext) => {
        // 383.2.a.1: the conditional statement is part of the Effect — evaluated at resolution.
        const hand = ctx.state.players[ctx.item.controllerId].hand.length;
        if (hand > 1) {
          ctx.log(
            `Jinx Loose Cannon: Beginning Phase resolves with ${hand} card(s) in hand — ` +
              `condition (one or fewer) not met at resolution, no draw (383.2.a.1)`,
          );
          return;
        }
        drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log(
          `Jinx Loose Cannon: Beginning Phase resolves with ${hand} card(s) in hand — ` +
            `draws 1 (383.2.a.1/315.2.a/431)`,
        );
      },
    },
  ],
};

// ─── 4. Show of Strength (sfd-106-221) ──────────────────────

export const SHOW_OF_STRENGTH_ENTITY_ID = "Show of Strength::Spell";

/**
 * Spell, [Reaction], 2 Energy + 1 Body Power. Printed:
 *   "Draw 1 for each of your [Mighty] units."
 *
 * 159.2.b (Reaction), 383.2.a.1 ("your" = caster), 143.2.c/Mighty (5+
 * effective Might, mighty.ts::isMighty), 431/432 (draw; Burn Out).
 */
export const ShowOfStrength: CardDefinition = {
  entityId: SHOW_OF_STRENGTH_ENTITY_ID,
  name: "Show of Strength",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 2, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  requires: ["reaction", "draw", "burnout", "mighty"],
  supportNotes: [],
  ruleBasis:
    "sfd-106-221; '[Reaction] Draw 1 for each of your [Mighty] units.' — " +
    "159.2.b, 383.2.a.1 ('your'), 143.2.c/Mighty (5+ effective Might), " +
    "431/432 (draw; Burn Out).",
  resolve: (ctx: ResolveContext) => {
    const count = countMightyUnits(ctx.state, ctx.item.controllerId);
    if (count < 1) {
      ctx.log("Show of Strength: no [Mighty] units — draw instruction does nothing (055)");
      return;
    }
    drawCards(ctx.state, ctx.item.controllerId, count, ctx.rng);
    ctx.log(`Show of Strength: ${count} [Mighty] unit(s) — draws ${count} (431)`);
  },
};

// ─── 5. Disarming Rake (sfd-032-221) ────────────────────────

export const DISARMING_RAKE_ENTITY_ID = "Disarming Rake::Unit";

/**
 * Unit, 3 Energy + 1 Calm Power, Might 2. Printed:
 *   "When you play me, you may kill a gear."
 *
 * 383.4.a (played), 403.1 ("you may" is optional), 355.9/355.10.a (a Gear on
 * the Board is a target), 436/323 (kill is a Kill via gear.ts::killGear).
 */
export const DisarmingRake: CardDefinition = {
  entityId: DISARMING_RAKE_ENTITY_ID,
  name: "Disarming Rake",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "targeting", "kill"],
  supportNotes: [],
  ruleBasis:
    "sfd-032-221; 'When you play me, you may kill a gear.' — 383.4.a " +
    "(played), 403.1 (optional), 355.9/355.10.a (Gear target), 436/323 " +
    "(Kill through gear.ts::killGear).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      optional: true,
      targets: [anyBoardGear],
      ruleBasis:
        "sfd-032-221 — 'When you play me, you may kill a gear.' (383.4.a, " +
        "403.1, 355.9)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const gear = targetId === undefined ? undefined : findBoardCard(ctx.state, targetId);
        if (!isFaceUpGear(gear)) {
          ctx.log("Disarming Rake: gear target mistargeted — no kill (359.3.e.5)");
          return;
        }
        killGear(ctx.state, gear, "Disarming Rake");
        ctx.log(`Disarming Rake: killed gear ${gear.instanceId} (436/323)`);
      },
    },
  ],
};

// ─── 6. Crackshot Corsair (ogn-130-298) ─────────────────────

export const CRACKSHOT_CORSAIR_ENTITY_ID = "Crackshot Corsair::Unit";
export const CRACKSHOT_CORSAIR_DAMAGE = 1;

/**
 * Unit, 3 Energy (Body), Might 3. Printed:
 *   "When I attack, deal 1 to an enemy unit here."
 *
 * 383.4.e.2: "When I attack" is the `attacked` event for this source.
 * 355.10.a: "here" is the source's Battlefield (`scopeToSourceBattlefield`).
 * 143.2.b/418.6: damage is marked by `effects.ts::dealDamage`; lethal damage
 * is converted to a Kill by the Trailing Cleanup.
 */
export const CrackshotCorsair: CardDefinition = {
  entityId: CRACKSHOT_CORSAIR_ENTITY_ID,
  name: "Crackshot Corsair",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "targeting", "damage", "deal-action"],
  supportNotes: [],
  ruleBasis:
    "ogn-130-298; 'When I attack, deal 1 to an enemy unit here.' — 383.4.e.2 " +
    "(attacked), 355.10.a (" +
    "here = source Battlefield), 143.2.b/418.6 (damage), 323.4 (Cleanup).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "attacked",
      targets: [enemyUnitHere],
      ruleBasis:
        "ogn-130-298 — 'When I attack, deal 1 to an enemy unit here.' " +
        "(383.4.e.2, 355.10.a, 143.2.b)",
      resolve: (ctx: ResolveContext) => {
        const source = findUnit(ctx.state, ctx.item.instanceId);
        if (
          source === undefined ||
          source.zone !== "battlefield" ||
          source.battlefieldIndex === undefined
        ) {
          ctx.log("Crackshot Corsair: source is not at a Battlefield — damage ignored (359.3.e.5)");
          return;
        }
        const targetId = ctx.item.targetInstanceIds[0];
        const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
        if (
          target === undefined ||
          target.controllerId === ctx.item.controllerId ||
          target.zone !== "battlefield" ||
          target.battlefieldIndex !== source.battlefieldIndex
        ) {
          ctx.log("Crackshot Corsair: enemy target mistargeted — damage ignored (359.3.e.5)");
          return;
        }
        dealDamage(ctx.state, {
          sourceObjectId: `${ctx.item.instanceId}#ability${ctx.item.triggerAbilityIndex ?? 0}`,
          sourceType: "ability",
          responsiblePlayerId: ctx.item.controllerId,
          targetUnitId: target.instanceId,
          baseAmount: CRACKSHOT_CORSAIR_DAMAGE,
          damageProperties: {},
          originatingEffectId: ctx.item.entityId,
        });
        ctx.log(`Crackshot Corsair: deal ${CRACKSHOT_CORSAIR_DAMAGE} to ${target.instanceId} here (143.2.b)`);
      },
    },
  ],
};

// ─── 7. Leona Determined (ogn-238-298) ──────────────────────

export const LEONA_DETERMINED_ENTITY_ID = "Leona Determined::Unit";
export const LEONA_DETERMINED_SHIELD = 1;

/**
 * Unit, 4 Energy + 1 Order Power, Might 4, [Shield]. Printed:
 *   "[Shield] When I attack, stun an enemy unit here."
 *
 * 814.1.b.3: an omitted Shield X is 1, registered in shield.ts. 383.4.e.2:
 * the `attacked` event; 355.10.a: "here" is the source Battlefield. 423/424:
 * `stunUnit` (a repeat Stun is a no-op, 423.1.a.1).
 */
export const LeonaDetermined: CardDefinition = {
  entityId: LEONA_DETERMINED_ENTITY_ID,
  name: "Leona Determined",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: ["shield", "triggered-ability", "targeting", "stun"],
  supportNotes: [],
  ruleBasis:
    "ogn-238-298; '[Shield] When I attack, stun an enemy unit here.' — " +
    "814.1.b.3 (omitted Shield X = 1), 383.4.e.2 (attacked), 355.10.a " +
    "('here'), 423/424 (Stun; 423.1.a.1 repeat is a no-op).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "attacked",
      targets: [enemyUnitHere],
      ruleBasis:
        "ogn-238-298 — 'When I attack, stun an enemy unit here.' (383.4.e.2, " +
        "355.10.a, 423/424)",
      resolve: (ctx: ResolveContext) => {
        const source = findUnit(ctx.state, ctx.item.instanceId);
        if (
          source === undefined ||
          source.zone !== "battlefield" ||
          source.battlefieldIndex === undefined
        ) {
          ctx.log("Leona Determined: source is not at a Battlefield — stun ignored (359.3.e.5)");
          return;
        }
        const targetId = ctx.item.targetInstanceIds[0];
        const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
        if (
          target === undefined ||
          target.controllerId === ctx.item.controllerId ||
          target.zone !== "battlefield" ||
          target.battlefieldIndex !== source.battlefieldIndex
        ) {
          ctx.log("Leona Determined: enemy target mistargeted — stun ignored (359.3.e.5)");
          return;
        }
        const newlyStunned = stunUnit(ctx.state, target.instanceId, appliedByItem(ctx.item));
        ctx.log(
          newlyStunned
            ? `Leona Determined: Stunned ${target.instanceId} here (424.1)`
            : `Leona Determined: ${target.instanceId} was already Stunned — no-op (423.1.a.1)`,
        );
      },
    },
  ],
};

// ─── 8. Orb of Regret (ogn-090-298) ─────────────────────────

export const ORB_OF_REGRET_ENTITY_ID = "Orb of Regret::Gear";

/**
 * Gear, 1 Energy (Mind). Printed:
 *   "[T]: Give a unit -1 [M] this turn, to a minimum of 1 [M]."
 *
 * 377.1/377.3: an activated ability (143.3 [T] = exhaust the source). 355.9:
 * "a unit" is any Board Unit. 143.2.c + minimum-1 floor: the reduction is
 * `min(1, max(0, currentMight - 1))`, exactly the Smoke Screen / Stupefy
 * clamp, so a 1-Might unit is left at 1.
 */
export const ORB_OF_REGRET_ACTIVATION: ActivatedAbilitySpec = {
  costExhaust: true,
  targets: [{ kind: "unit", scope: "any", location: "board" }],
  effectText: "[T]: Give a unit -1 [M] this turn, to a minimum of 1 [M].",
  resolve: (ctx) => {
    const targetId =
      ctx.targetInstanceIds?.[0] ?? activatedTargetFromChain(ctx.state, ctx.instanceId);
    const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
    if (target === undefined) {
      ctx.log("Orb of Regret: target mistargeted — Might instruction ignored (359.3.e.5)");
      return;
    }
    const current = effectiveMight(ctx.state, target);
    const reduction = Math.min(1, Math.max(0, current - 1));
    if (reduction > 0) {
      modifyMight(
        ctx.state,
        target.instanceId,
        -reduction,
        "untilEndOfTurn",
        ORB_OF_REGRET_ENTITY_ID,
        ctx.instanceId,
        1,
      );
    }
    ctx.log(
      `Orb of Regret: ${target.instanceId} gets -${reduction} [M] this turn ` +
        `(effective=${effectiveMight(ctx.state, target)}; minimum 1)`,
    );
  },
};

export const OrbOfRegret: CardDefinition = {
  entityId: ORB_OF_REGRET_ENTITY_ID,
  name: "Orb of Regret",
  cardType: "Gear",
  cost: { energy: 1, powerAmount: 0, powerDomain: "Mind" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Mind" },
    equippable: false,
  },
  targets: [],
  requires: ["gear", "exhaust", "targeting", "temporary-modifier", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "ogn-090-298; '[T]: Give a unit -1 [M] this turn, to a minimum of 1 [M].' " +
    "— 148.1.a.1/149.1 (non-equippable Gear), 377.1/377.3 (activated " +
    "ability), 143.3 (Exhaust cost), 355.9 (unit target), 143.2.c/317.2.c " +
    "(this turn, minimum-1 clamp).",
  resolve: () => {},
};

// ─── 9. Kog'Maw Caustic (ogn-190-298) ───────────────────────

export const KOG_MAW_CAUSTIC_ENTITY_ID = "KogMaw Caustic::Unit";
export const KOG_MAW_CAUSTIC_DAMAGE = 4;

/**
 * Unit, 3 Energy + 1 Chaos Power, Might 1. Printed:
 *   "[Deathknell] — Deal 4 to all units at my battlefield."
 *
 * 383.2.c/383.3.a: the Deathknell trigger is evaluated from the death
 * snapshot; the Battlefield is `item.triggerDeathLocation` (the Bomb token's
 * same seam), never the Trash object. 418.6: the affected set is snapshotted
 * before damage; the Trailing Cleanup converts lethal damage to Kills.
 */
export const KogMawCaustic: CardDefinition = {
  entityId: KOG_MAW_CAUSTIC_ENTITY_ID,
  name: "Kog'Maw Caustic",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Chaos" },
  targets: [],
  requires: ["deathknell", "triggered-ability", "damage", "deal-action"],
  supportNotes: [],
  ruleBasis:
    "ogn-190-298; '[Deathknell] — Deal 4 to all units at my battlefield.' — " +
    "383.2.c/383.3.a (death snapshot), 355.10.a ('here' = death Battlefield), " +
    "418.6 (snapshot affected set), 143.2.b/323.4 (damage/Cleanup).",
  resolve: () => {},
  triggeredAbilities: [
    {
      ...deathknellAbility((ctx: ResolveContext) => {
      const loc = ctx.item.triggerDeathLocation;
      if (loc === undefined || loc.zone !== "battlefield" || loc.battlefieldIndex === undefined) {
        ctx.log("Kog'Maw Caustic: died away from a Battlefield — nothing is here");
        return;
      }
      const battlefield = ctx.state.battlefields[loc.battlefieldIndex];
      if (battlefield === undefined) {
        ctx.log("Kog'Maw Caustic: death Battlefield no longer exists — nothing is here");
        return;
      }
      // Snapshot before damage: a lethal damage mark never mutates `units`.
      const targetIds = battlefield.units
        .filter((unit) => isUnitInstance(unit) && !unit.hidden)
        .map((unit) => unit.instanceId);
      if (targetIds.length === 0) {
        ctx.log("Kog'Maw Caustic: no units at the Battlefield — damage does nothing (055)");
        return;
      }
      for (const targetId of targetIds) {
        if (boardUnit(ctx.state, targetId) === undefined) continue;
        dealDamage(ctx.state, {
          sourceObjectId: `${ctx.item.instanceId}#ability${ctx.item.triggerAbilityIndex ?? 0}`,
          sourceType: "ability",
          responsiblePlayerId: ctx.item.controllerId,
          targetUnitId: targetId,
          baseAmount: KOG_MAW_CAUSTIC_DAMAGE,
          damageProperties: {},
          originatingEffectId: ctx.item.entityId,
        });
        ctx.log(
          `Kog'Maw Caustic: Deathknell — dealt ${KOG_MAW_CAUSTIC_DAMAGE} to ${targetId} here`,
        );
      }
    }, "ogn-190-298 — '[Deathknell] Deal 4 to all units at my battlefield.' " +
      "(383.2.c death snapshot, 355.10.a, 418.6, 143.2.b)"),
      // Declaring a death-time target pool (empty: the effect targets nothing)
      // is what makes the queue carry `deathLocation` for this ability. "here"
      // then reads `item.triggerDeathLocation` instead of the Trash object.
      targetsAtDeath: () => [],
    },
  ],
};

// ─── 10. Nasus Guardian of Knowledge (ven-063-166) ──────────

export const NASUS_GUARDIAN_OF_KNOWLEDGE_ENTITY_ID = "Nasus Guardian of Knowledge::Unit";
export const NASUS_CHANNEL_COUNT = 1;

/**
 * Unit, 5 Energy + 1 Mind Power, Might 6. Printed:
 *   "Once each turn, when an enemy unit here dies, channel 1 rune exhausted."
 *
 * 383.4/383.3.e.1: `unitDied` is the source-OTHER death event (the source is
 * still on the Board) and `onceEachTurn` is the engine's per-ability
 * performance limiter. "here" compares the death snapshot's Battlefield with
 * the source's current one; "enemy" compares the controller at death. 431.2.a:
 * the rune arrives exhausted.
 */
export const NasusGuardianOfKnowledge: CardDefinition = {
  entityId: NASUS_GUARDIAN_OF_KNOWLEDGE_ENTITY_ID,
  name: "Nasus Guardian of Knowledge",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "channel-rune"],
  supportNotes: [],
  ruleBasis:
    "ven-063-166; 'Once each turn, when an enemy unit here dies, channel 1 " +
    "rune exhausted.' — 383.4/383.3.e.1 (unitDied + once each turn), " +
    "355.10.a ('here'), 431.2/431.2.a (channel exhausted).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: UNIT_DIED_TRIGGER_WHEN,
      onceEachTurn: true,
      condition: (_state, source, event) =>
        event?.kind === "unitDied" &&
        source.zone === "battlefield" &&
        source.battlefieldIndex !== undefined &&
        event.zoneAtDeath === "battlefield" &&
        event.battlefieldIndex === source.battlefieldIndex &&
        event.playerId !== source.controllerId,
      ruleBasis:
        "ven-063-166 — 'Once each turn, when an enemy unit here dies, channel " +
        "1 rune exhausted.' (383.3.e.1, 355.10.a, 431.2.a)",
      resolve: (ctx: ResolveContext) => {
        const channeled = channelRunes(
          ctx.state, ctx.item.controllerId,
          NASUS_CHANNEL_COUNT,
          { arriveExhausted: true },
        );
        ctx.log(
          `Nasus Guardian of Knowledge: enemy unit died here — channeled ` +
            `${channeled.length} rune(s) exhausted (431.2.a)`,
        );
      },
    },
  ],
};

// ─── Batch 18 list ──────────────────────────────────────────

/** Ten legacy-pool cards, registered globally by cards-real.ts. */
export const R85_BATCH18_GLOBAL_DEFINITIONS: readonly CardDefinition[] = [
  PitCrew,
  RavenbloomStudent,
  JinxLooseCannon,
  ShowOfStrength,
  DisarmingRake,
  CrackshotCorsair,
  LeonaDetermined,
  OrbOfRegret,
  KogMawCaustic,
  NasusGuardianOfKnowledge,
];

/** Idempotent global registration (definitions + printed values + activation). */
export function registerR85Batch18GlobalDefinitions(): void {
  for (const def of R85_BATCH18_GLOBAL_DEFINITIONS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
  if (!isShieldUnit(LEONA_DETERMINED_ENTITY_ID)) {
    registerShieldValue(LEONA_DETERMINED_ENTITY_ID, LEONA_DETERMINED_SHIELD);
  }
  // Orb of Regret owns its printed [T] ability (registered once).
  if (activatedAbilitiesOf(ORB_OF_REGRET_ENTITY_ID).length === 0) {
    registerActivatedAbilities(ORB_OF_REGRET_ENTITY_ID, [ORB_OF_REGRET_ACTIVATION]);
  }
}
