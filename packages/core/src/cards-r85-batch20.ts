/**
 * GLOBALLY.
 *
 * PURE module: importing it registers nothing. `cards-real.ts` calls
 * `registerR85Batch20GlobalDefinitions()` next to the batch 17/18/19 calls, so
 * all ten definitions enter the ordinary registry and none is RAD-only.
 *
 * (pinned gallery, printings sfd-009-221, sfd-002-221, unl-024-219,
 * ogn-086-298, ogn-240-298, unl-077-219, ogn-217-298, unl-065-219,
 * ven-009-166, ogn-056-298), never from the brief.
 *
 *  1. Serrated Dirk        sfd-009 Gear 1 Fury, Might Bonus 0, Equip [Fury].
 *  2. Armed Assailant      sfd-002 Unit 6 + 1 Fury / 6.
 *     "[Accelerate] [Weaponmaster]"
 *  3. Rengar, Unseen       unl-024 Unit 4 + 1 Fury / 4.
 *     "[Accelerate] [Assault 2] [Deflect] [Ganking]"
 *  4. Jeweled Colossus     ogn-086 Unit 5 Mind / 5. "[Vision] [Shield]"
 *  5. Sett, Kingpin        ogn-240 Unit 4 + 1 Order / 5.
 *     "[Tank] I get +1 [M] for each buffed friendly unit at my battlefield."
 *  6. Soul Shepherd        unl-077 Unit 5 Mind / 3. "Your token units have +1 [M]."
 *  7. Trifarian Gloryseeker ogn-217 Unit 2 Order / 2.
 *     "[Legion] — When you play me, buff me."
 *  8. Icevale Archer       unl-065 Unit 2 Mind / 2.
 *     "When I attack, you may pay [1] to give a unit here -1 [M] this turn."
 *  9. Baccai Reaper        ven-009 Unit 3 + 1 Fury / 4.
 *     "When I attack, you may pay [C] to give me [Assault 2] this turn."
 * 10. Adaptatron           ogn-056 Unit 4 Calm / 3.
 *     "When I conquer, you may kill a gear. If you do, buff me."
 *
 * Capability re-check (no new primitive is introduced):
 *  - #1 is the existing `gear` block (Might Bonus 0 is the printed value) plus
 *    the `equip-attach` / `gear-attach` seam.
 *  - #2/#3 are the existing optional `[Accelerate]` additional cost
 *    (`accelerate.ts::registerAccelerateCost`, paid by `payAccelerate`);
 *    #2's `[Weaponmaster]` is the existing `weaponmaster` pause. #3's printed
 *    [Assault 2] / [Deflect] / [Ganking] are passive keywords carried by the
 *    CardInstance keyword list (read by `assaultValue` / `deflectValueWithAuras`
 *    / `hasGanking`).
 *  - #4 is `cards-vision.ts::visionAbility` (817.1.b) plus the printed
 *    [Shield] registry value (814.1.b.3, omitted X = 1).
 *  - #5 is [Tank] (already listed in `tank.ts`) plus the existing
 *    `mightPerBuffedFriendlyUnitAtBattlefield` field introduced by batch 14.
 *  - #6 is the existing `permanent-modifier` aura table with the Round 84 E2
 *    `{ kind: "friendlyTokenUnits", range }` scope (the very clause that scope
 *    was added for).
 *  - #7 is `legion.ts::legionConditionMet` used as the `played` Trigger
 *    Condition (383.2.a.1) plus `buffUnit` (427.1.b).
 *  - #8/#9 are the existing optional ability base cost `cost` + the
 *    `chooseTriggerCost` payment pause (403.1.b.1 / 405.1), exactly the shape
 *    the Battlefield cycle (Protective Sands / Power Nexus) already uses.
 *    #8's "a unit here" is a target group scoped by `scopeToSourceBattlefield`
 *    (355.10.a); #9 grants Assault through `effects.ts::grantAssault`
 *    ("this turn" = untilEndOfTurn, 807.2/317.2.c).
 *  - #10 is the optional `conquered` trigger with a Gear target group
 *    (403.1/403.2), `gear.ts::killGear` (148.1.a.4) and `buffUnit`.
 */
import type {
  CardDefinition,
  ResolveContext,
  TriggerTargetSpec,
} from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { accelerateCostOf, registerAccelerateCost } from "./accelerate.js";
import { buffUnit } from "./buffs.js";
import { visionAbility } from "./cards-vision.js";
import { findUnit, grantAssault, modifyMight } from "./effects.js";
import { findBoardCard, killGear } from "./gear.js";
import { legionConditionMet } from "./legion.js";
import { registerPermanentMightAura } from "./permanent-modifier.js";
import { isShieldUnit, registerShieldValue } from "./shield.js";
import type { CardInstance, GameState } from "./types.js";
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

/** "a unit here" — any face-up Unit at the SOURCE's Battlefield (355.10.a). */
const anyUnitHere: TriggerTargetSpec = {
  description: "a unit here",
  countMin: 1,
  countMax: 1,
  sourceZones: ["battlefield"],
  // 355.10.a: "here" is the source Battlefield; the trigger enumerator and the
  // finalizer both keep only candidates at that Battlefield.
  scopeToSourceBattlefield: true,
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

/** "a gear" — any player's Board Gear (355.9; 148.2 Gear are not Units). */
const anyBoardGear: TriggerTargetSpec = {
  description: "a gear",
  countMin: 1,
  countMax: 1,
  sourceZones: ["board"],
  cardTypes: ["Gear"],
  isValid: (state, instanceId) => {
    const card = findBoardCard(state, instanceId);
    return isFaceUpGear(card);
  },
};

// ─── 1. Serrated Dirk (sfd-009-221) ─────────────────────────

export const SERRATED_DIRK_ENTITY_ID = "Serrated Dirk::Gear";
export const SERRATED_DIRK_MIGHT_BONUS = 0;

/**
 * Gear (Equipment), 1 Energy (Fury), Might Bonus 0. Printed:
 *   "[Equip] [Fury] ([Fury]: Attach this to a unit you control.)"
 *
 * 137/150.2 + 435.1.d: the printed Might Bonus is 0 — declared as the printed
 * value rather than omitted, so the attach path still reads a real number.
 * The Equip cost is the printed one Fury rune (818.1.c.2), no Energy.
 */
export const SerratedDirk: CardDefinition = {
  entityId: SERRATED_DIRK_ENTITY_ID,
  name: "Serrated Dirk",
  cardType: "Gear",
  cost: { energy: 1, powerAmount: 0, powerDomain: "Fury" },
  gear: {
    mightBonus: SERRATED_DIRK_MIGHT_BONUS,
    grantsKeywords: ["Assault 2"],
    equipCost: { energy: 0, powerAmount: 1, powerDomain: "Fury" },
  },
  targets: [],
  requires: ["gear", "gear-attach", "equip-attach"],
  supportNotes: [],
  ruleBasis:
    "sfd-009-221; '[Equip] [Fury]' — 818.1.c.2 (Equip ability), " +
    "137/150.2/435.1.d (Might Bonus 0), 434/435 (Attach/Detach).",
  resolve: () => {},
};

// ─── 2. Armed Assailant (sfd-002-221) ───────────────────────

export const ARMED_ASSAILANT_ENTITY_ID = "Armed Assailant::Unit";
export const ARMED_ASSAILANT_ACCELERATE = Object.freeze({
  energy: 1,
  powerDomain: "Fury",
});

/**
 * Unit, 6 Energy + 1 Fury Power, Might 6. Printed:
 *   "[Accelerate] (You may pay [1][Fury] as an additional cost to have me
 *    enter ready.)"
 *   "[Weaponmaster] (When you play me, you may [Equip] one of your Equipment
 *    to me for [A] less, even if it's already attached.)"
 *
 * [Accelerate] is the shared optional additional cost (355.1.a / 356.1):
 * the printed value is registered in `accelerate.ts` and paid through
 * `payAccelerate`. [Weaponmaster] is the `pendingWeaponmaster` pause armed by
 * the `weaponmaster` flag. No other printed clause.
 */
export const ArmedAssailant: CardDefinition = {
  entityId: ARMED_ASSAILANT_ENTITY_ID,
  name: "Armed Assailant",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  weaponmaster: true,
  requires: ["accelerate", "weaponmaster", "gear-attach", "equip-attach", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "sfd-002-221; '[Accelerate] [Weaponmaster]' — 143.4 (default exhausted " +
    "entry), 355.1.a/356.1 (Accelerate = optional [1] + one Fury rune), " +
    "818.1.c.2/434/435 (Weaponmaster equip for [A] less).",
  resolve: () => {},
};

// ─── 3. Rengar, Unseen (unl-024-219) ────────────────────────

export const RENGAR_UNSEEN_ENTITY_ID = "Rengar Unseen::Unit";
export const RENGAR_UNSEEN_ACCELERATE = Object.freeze({
  energy: 1,
  powerDomain: "Fury",
});

/**
 * Unit, 4 Energy + 1 Fury Power, Might 4. Printed:
 *   "[Accelerate]"
 *   "[Assault 2] (+2 [M] while I'm an attacker.)"
 *   "[Deflect] (Opponents must pay [A] to choose me with a spell or ability.)"
 *   "[Ganking] (I can move from battlefield to battlefield.)"
 *
 * Three passive keywords carried by the CardInstance keyword list and read by
 * the existing keyword primitives (807.1/807.2 Assault, 809 Deflect,
 * 810/144.4.c Ganking). [Accelerate] is the shared optional additional cost.
 */
export const RengarUnseen: CardDefinition = {
  entityId: RENGAR_UNSEEN_ENTITY_ID,
  name: "Rengar Unseen",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requires: ["accelerate", "assault", "deflect", "ganking", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "unl-024-219; '[Accelerate] [Assault 2] [Deflect] [Ganking]' — 355.1.a/" +
    "356.1 (Accelerate), 807.1.b/807.2 (Assault Value read from the keyword " +
    "list), 809 (Deflect), 810/144.4.c (Ganking).",
  resolve: () => {},
};

// ─── 4. Jeweled Colossus (ogn-086-298) ──────────────────────

export const JEWELED_COLOSSUS_ENTITY_ID = "Jeweled Colossus::Unit";
export const JEWELED_COLOSSUS_SHIELD = 1;

/**
 * Unit, 5 Energy, Might 5 (Mind). Printed:
 *   "[Vision] (When you play me, look at the top card of your Main Deck. You
 *    may recycle it.)"
 *   "[Shield] (+1 [M] while I'm a defender.)"
 *
 * [Vision] is exactly 817.1.b "When this is played, predict", so the card
 * reuses `visionAbility` (437.1 look / 436.1.a choose / 817.2.a per-instance
 * Recycle decision). [Shield] with no printed X is Shield 1 (814.1.b.3),
 * registered in the printed-value table and read only while defending
 * (814.1.c/814.1.d).
 */
export const JeweledColossus: CardDefinition = {
  entityId: JEWELED_COLOSSUS_ENTITY_ID,
  name: "Jeweled Colossus",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["vision", "shield", "triggered-ability"],
  supportNotes: [],
  ruleBasis:
    "ogn-086-298; '[Vision] [Shield]' — 817.1.b/437.1/436.1.a/817.2.a " +
    "(Vision = Predict 1), 814.1.b.3 (omitted Shield X = 1), 814.1.c/" +
    "814.1.d (only while a defender), 814.2 (Shield values sum).",
  resolve: () => {},
  triggeredAbilities: [visionAbility("Jeweled Colossus")],
};

// ─── 5. Sett, Kingpin (ogn-240-298) ─────────────────────────

export const SETT_KINGPIN_ENTITY_ID = "Sett Kingpin::Unit";
export const SETT_KINGPIN_BUFFED_BONUS = 1;

/**
 * Unit, 4 Energy + 1 Order Power, Might 5. Printed:
 *   "[Tank] (I must be assigned combat damage first.)"
 *   "I get +1 [M] for each buffed friendly unit at my battlefield."
 *
 * [Tank] is the printed combat-assignment keyword (`tank.ts` already lists
 * `Sett Kingpin::Unit`). The static Might clause is the existing
 * `mightPerBuffedFriendlyUnitAtBattlefield` field (batch 14, Sett): computed
 * live in `effectiveMight()` from the source's own Battlefield only, so the
 * Base and other Battlefields never count and nothing is stored.
 */
export const SettKingpin: CardDefinition = {
  entityId: SETT_KINGPIN_ENTITY_ID,
  name: "Sett Kingpin",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  mightPerBuffedFriendlyUnitAtBattlefield: SETT_KINGPIN_BUFFED_BONUS,
  requires: ["tank", "permanent-modifier", "continuous-effect", "buff"],
  supportNotes: [],
  ruleBasis:
    "ogn-240-298; '[Tank] I get +1 [M] for each buffed friendly unit at my " +
    "battlefield.' — 815.1 (Tank assignment priority), 143.2.c (Might " +
    "modifier), 812.1/812.2 (static ability continuously active), " +
    "702.2/823.1.b (a buffed Unit carries a [Buff]), 355.10.a ('my " +
    "battlefield' = the source's own Battlefield).",
  resolve: () => {},
};

// ─── 6. Soul Shepherd (unl-077-219) ─────────────────────────

export const SOUL_SHEPHERD_ENTITY_ID = "Soul Shepherd::Unit";
export const SOUL_SHEPHERD_TOKEN_BONUS = 1;

/**
 * Unit, 5 Energy, Might 3 (Mind). Printed:
 *   "Your token units have +1 [M]."
 *
 * A continuous static Might bonus over the controller's TOKEN Units anywhere on
 * the Board. Expressed with the existing `permanent-modifier` aura table and the
 * Round 84 E2 `{ kind: "friendlyTokenUnits", range: "anywhere" }` scope — the
 * affected set is derived live on every `effectiveMight()` read (812.1/812.2),
 * so nothing is written into GameState and leaving the Board removes it at once.
 */
export const SoulShepherd: CardDefinition = {
  entityId: SOUL_SHEPHERD_ENTITY_ID,
  name: "Soul Shepherd",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["permanent-modifier", "continuous-effect", "token-create"],
  supportNotes: [],
  ruleBasis:
    "unl-077-219; 'Your token units have +1 [M].' — 143.2.c (Might " +
    "modifier), 812.1/812.2 (static ability continuously active), " +
    "185.1/187.1 (a token is a Game Object, not a card).",
  resolve: () => {},
};

/** The printed clause, expressed through the existing permanent-aura seam. */
export const SOUL_SHEPHERD_AURAS = Object.freeze([
  {
    amount: SOUL_SHEPHERD_TOKEN_BONUS,
    scope: { kind: "friendlyTokenUnits" as const, range: "anywhere" as const },
  },
]);

// ─── 7. Trifarian Gloryseeker (ogn-217-298) ─────────────────

export const TRIFARIAN_GLORYSEEKER_ENTITY_ID = "Trifarian Gloryseeker::Unit";

/**
 * Unit, 2 Energy, Might 2 (Order). Printed:
 *   "[Legion] — When you play me, buff me. (If I don't have a buff, I get a
 *    +1 [M] buff. Get the effect if you've played another card this turn.)"
 *
 * [Legion] is a condition on the printed ability, not a separate keyword: the
 * "if you've played another card this turn" clause is part of the Trigger
 * Condition (383.2.a.1), read through `legion.ts::legionConditionMet` so a
 * second card played this turn enables it. The effect is one +1 [M] buff
 * (427.1.b, no stacking — 427.1.b.1).
 */
export const TrifarianGloryseeker: CardDefinition = {
  entityId: TRIFARIAN_GLORYSEEKER_ENTITY_ID,
  name: "Trifarian Gloryseeker",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["legion", "triggered-ability", "buff"],
  supportNotes: [],
  ruleBasis:
    "ogn-217-298; '[Legion] — When you play me, buff me.' — 383.4.a.2 (Play " +
    "Effect moment), 383.2.a.1 ('if you've played another card this turn' is " +
    "part of the Trigger Condition), 427.1.b/823.1.b (one +1 [M] buff, " +
    "427.1.b.1 no stacking).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      condition: (state, source) =>
        legionConditionMet(state, source.controllerId, source.instanceId),
      ruleBasis:
        "ogn-217-298 — '[Legion] When you play me, buff me.' (383.4.a.2, " +
        "383.2.a.1, 427.1.b)",
      resolve: (ctx: ResolveContext) => {
        const self = boardUnit(ctx.state, ctx.item.instanceId);
        if (self === undefined) {
          ctx.log("Trifarian Gloryseeker: source is no longer a Board Unit — nothing to buff (383.2.c.2)");
          return;
        }
        const buffed = buffUnit(ctx.state, self.instanceId, appliedByItem(ctx.item));
        ctx.log(
          buffed
            ? `Trifarian Gloryseeker: [Legion] — buffed itself (+1 [M], 427.1.b)`
            : "Trifarian Gloryseeker: already has a buff — no stacking (427.1.b.1)",
        );
      },
    },
  ],
};

// ─── 8. Icevale Archer (unl-065-219) ────────────────────────

export const ICEVALE_ARCHER_ENTITY_ID = "Icevale Archer::Unit";
export const ICEVALE_ARCHER_MIGHT_PENALTY = -1;

/**
 * Unit, 2 Energy, Might 2 (Mind). Printed:
 *   "When I attack, you may pay [1] to give a unit here -1 [M] this turn."
 *
 * 383.4.b / "When I attack": the `attacked` event. 403.1.b.1/405.1: "you may
 * pay [1]" is an optional ability BASE cost answered by `chooseTriggerCost`
 * (the same shape Protective Sands / Power Nexus use) — declining removes the
 * item without the effect. 403.2/355.10.a: the unit is a target and "here" is
 * the source's Battlefield. 143.2.c/317.2.c: -1 [M] until the Ending Phase.
 */
export const IcevaleArcher: CardDefinition = {
  entityId: ICEVALE_ARCHER_ENTITY_ID,
  name: "Icevale Archer",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: [
    "triggered-ability",
    "targeting",
    "temporary-modifier",
    "turn-expiration",
    "power-payment",
  ],
  supportNotes: [],
  ruleBasis:
    "unl-065-219; 'When I attack, you may pay [1] to give a unit here -1 [M] " +
    "this turn.' — 383.4.b (attack trigger), 403.1.b.1/405.1 (optional [1] " +
    "ability cost), 403.2/355.10.a ('a unit here'), 143.2.c/317.2.c (-1 [M] " +
    "this turn).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "attacked",
      captureEventBattlefield: true,
      cost: { energy: 1, powerAmount: 0, powerDomain: "Universal" },
      // 359.3.f.3: the captured attack location supplies the event-location filter.
      targets: [{ ...anyUnitHere, scopeToSourceBattlefield: false, eventBattlefields: "movedToOrFrom" }],
      ruleBasis:
        "unl-065-219 — 'When I attack, you may pay [1] to give a unit here -1 " +
        "[M] this turn.' (383.4.b, 403.1.b.1/405.1, 403.2, 355.10.a, 143.2.c)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
        if (target === undefined) {
          ctx.log("Icevale Archer: target mistargeted — no Might change (359.3.e.5)");
          return;
        }
        // 359.3.f.3 / 359.3.e.5: retain the attack field even if the source leaves.
        const stillHere =
          target.zone === "battlefield" &&
          target.battlefieldIndex === ctx.item.triggerEventBattlefieldIndex;
        if (!stillHere) {
          ctx.log("Icevale Archer: target no longer here — no Might change (355.10.a, 359.3.e.5)");
          return;
        }
        modifyMight(
          ctx.state,
          target.instanceId,
          ICEVALE_ARCHER_MIGHT_PENALTY,
          "untilEndOfTurn",
          ICEVALE_ARCHER_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(
          `Icevale Archer: paid [1] — ${target.instanceId} gets ` +
            `${ICEVALE_ARCHER_MIGHT_PENALTY} [M] this turn (143.2.c)`,
        );
      },
    },
  ],
};

// ─── 9. Baccai Reaper (ven-009-166) ─────────────────────────

export const BACCAI_REAPER_ENTITY_ID = "Baccai Reaper::Unit";
export const BACCAI_REAPER_ASSAULT = 2;

/**
 * Unit, 3 Energy + 1 Fury Power, Might 4. Printed:
 *   "When I attack, you may pay [C] to give me [Assault 2] this turn."
 *
 * 383.4.b: the `attacked` event. 403.1.b.1/405.1: "you may pay [C]" is an
 * optional ability BASE cost — one Fury rune (the printed `:rb_rune_fury:`),
 * answered by `chooseTriggerCost`; declining removes the item. 807.2/807.3:
 * [Assault 2] is granted as a temporary Assault modifier through
 * `effects.ts::grantAssault` with the "this turn" duration (317.2.c), so it is
 * summed into Might only while the Unit is an attacker.
 */
export const BaccaiReaper: CardDefinition = {
  entityId: BACCAI_REAPER_ENTITY_ID,
  name: "Baccai Reaper",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requires: [
    "triggered-ability",
    "assault",
    "temporary-modifier",
    "turn-expiration",
    "power-payment",
  ],
  supportNotes: [],
  ruleBasis:
    "ven-009-166; 'When I attack, you may pay [C] to give me [Assault 2] this " +
    "turn.' — 383.4.b (attack trigger), 403.1.b.1/405.1 (optional one-Fury-rune " +
    "ability cost), 807.2/807.3 (Assault Value is a characteristic summed into " +
    "Might only while attacking), 317.2.c ('this turn').",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "attacked",
      cost: { energy: 0, powerAmount: 1, powerDomain: "Fury" },
      ruleBasis:
        "ven-009-166 — 'When I attack, you may pay [C] to give me [Assault 2] " +
        "this turn.' (383.4.b, 403.1.b.1/405.1, 807.2, 317.2.c)",
      resolve: (ctx: ResolveContext) => {
        const self = boardUnit(ctx.state, ctx.item.instanceId);
        if (self === undefined) {
          ctx.log("Baccai Reaper: source is no longer a Board Unit — no Assault (383.2.c.2)");
          return;
        }
        grantAssault(
          ctx.state,
          self.instanceId,
          BACCAI_REAPER_ASSAULT,
          "untilEndOfTurn",
          BACCAI_REAPER_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(
          `Baccai Reaper: paid [C] — gets [Assault ${BACCAI_REAPER_ASSAULT}] this turn (807.2)`,
        );
      },
    },
  ],
};

// ─── 10. Adaptatron (ogn-056-298) ───────────────────────────

export const ADAPTATRON_ENTITY_ID = "Adaptatron::Unit";

/**
 * Unit, 4 Energy, Might 3 (Calm). Printed:
 *   "When I conquer, you may kill a gear. If you do, buff me."
 *
 * 473.2.a/383.4.c: the Conquer Score event. 403.1: "you may" makes the ability
 * optional, answered by `finalizeTrigger` (`perform: false` declines it);
 * 403.2/355.9: the killed Gear is a target. "If you do" links the buff to the
 * kill: the buff only happens when a Gear was actually killed (158.1 —
 * instructions in printed order; a mistargeted Gear (359.3.e.5) kills nothing
 * and so buffs nothing). 148.1.a.4: Gear leave through `killGear`.
 */
export const Adaptatron: CardDefinition = {
  entityId: ADAPTATRON_ENTITY_ID,
  name: "Adaptatron",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "targeting", "kill", "buff", "gear-attach"],
  supportNotes: [],
  ruleBasis:
    "ogn-056-298; 'When I conquer, you may kill a gear. If you do, buff me.' " +
    "— 473.2.a/383.4.c (Conquer Score ability), 403.1 ('you may'), 403.2/" +
    "355.9 (Gear target), 148.1.a.4/428.1 (Gear kill exit), 427.1.b " +
    "(one +1 [M] buff), 158.1 (printed instruction order).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      optional: true,
      targets: [anyBoardGear],
      ruleBasis:
        "ogn-056-298 — 'When I conquer, you may kill a gear. If you do, buff " +
        "me.' (473.2.a, 403.1, 403.2, 148.1.a.4, 427.1.b)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const gear = targetId === undefined ? undefined : findBoardCard(ctx.state, targetId);
        if (!isFaceUpGear(gear)) {
          ctx.log("Adaptatron: target gear mistargeted — no kill, no buff (359.3.e.5)");
          return;
        }
        killGear(ctx.state, gear, "adaptatron");
        ctx.log(`Adaptatron: killed gear ${gear.instanceId} (148.1.a.4)`);
        const self = boardUnit(ctx.state, ctx.item.instanceId);
        if (self === undefined) {
          ctx.log("Adaptatron: source is no longer a Board Unit — nothing to buff (383.2.c.2)");
          return;
        }
        const buffed = buffUnit(ctx.state, self.instanceId, appliedByItem(ctx.item));
        ctx.log(
          buffed
            ? "Adaptatron: killed a gear — buffed itself (+1 [M], 427.1.b)"
            : "Adaptatron: already has a buff — no stacking (427.1.b.1)",
        );
      },
    },
  ],
};

// ─── Batch 20 list ──────────────────────────────────────────

/** Ten legacy-pool cards, registered globally by cards-real.ts. */
export const R85_BATCH20_GLOBAL_DEFINITIONS: readonly CardDefinition[] = [
  SerratedDirk,
  ArmedAssailant,
  RengarUnseen,
  JeweledColossus,
  SettKingpin,
  SoulShepherd,
  TrifarianGloryseeker,
  IcevaleArcher,
  BaccaiReaper,
  Adaptatron,
];

/** Idempotent global registration (definitions + printed values + auras). */
export function registerR85Batch20GlobalDefinitions(): void {
  for (const def of R85_BATCH20_GLOBAL_DEFINITIONS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
  if (!isShieldUnit(JEWELED_COLOSSUS_ENTITY_ID)) {
    registerShieldValue(JEWELED_COLOSSUS_ENTITY_ID, JEWELED_COLOSSUS_SHIELD);
  }
  registerPermanentMightAura(SOUL_SHEPHERD_ENTITY_ID, SOUL_SHEPHERD_AURAS);
  if (accelerateCostOf(ARMED_ASSAILANT_ENTITY_ID) === undefined) {
    registerAccelerateCost(ARMED_ASSAILANT_ENTITY_ID, ARMED_ASSAILANT_ACCELERATE);
  }
  if (accelerateCostOf(RENGAR_UNSEEN_ENTITY_ID) === undefined) {
    registerAccelerateCost(RENGAR_UNSEEN_ENTITY_ID, RENGAR_UNSEEN_ACCELERATE);
  }
}
