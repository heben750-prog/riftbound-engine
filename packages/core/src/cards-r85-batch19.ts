/**
 * GLOBALLY.
 *
 * PURE module: importing it registers nothing. `cards-real.ts` calls
 * `registerR85Batch19GlobalDefinitions()` next to the batch 17/18 calls, so all
 * ten definitions enter the ordinary registry and none is RAD-only.
 *
 * (pinned gallery, printings ven-011-166, sfd-115-221, sfd-108-221,
 * ogn-065-298, ogn-241-298, unl-075-219, unl-047-219, unl-016-219,
 * ven-138-166, ogn-155-298), never from the brief.
 *
 *  1. Pendulum Blade    ven-011 Gear 3 Fury, Might Bonus +1.
 *     "[Equip] [Fury]. When I move to a battlefield, give me +2 [M] this turn."
 *  2. Trinity Force     sfd-115 Gear 4 Body, Might Bonus +2.
 *     "[Equip] [Body]. When I hold, score 1 point."
 *  3. Warmog's Armor    sfd-108 Gear 1 Body, Might Bonus +1.
 *     "[Equip] [Body]. When I conquer, buff me."
 *  4. Wizened Elder     ogn-065 Unit 4 Calm / 4.
 *     "While I'm buffed, I have an additional +1 [M]."
 *  5. Shen Kinkou       ogn-241 Unit 3 + 1 Order / 3.
 *     "[Reaction] [Shield 2] [Tank]"
 *  6. Gustwalker        unl-075 Unit 3 + 1 Mind / 3.
 *     "[Hunt 2] [Level 3][>] I have +1 [M] and [Ganking]."
 *  7. Mosstomper        unl-047 Unit 3 + 1 Calm / 3.
 *     "[Hunt 2] [Level 3][>] I have +1 [M] and [Deflect]."
 *  8. Scorchclaw        unl-016 Unit 3 + 1 Fury / 3.
 *     "[Hunt 2] [Level 3][>] I have +1 [M] and enter ready."
 *  9. Shen, Leader of the Kinkou Order  ven-138 Unit 6 + 2 Order / 7.
 *     "[Shield] When I hold, if there is exactly one other unit you control
 *      here, you score 1 point."
 * 10. Qiyana, Victorious ogn-155 Unit 4 + 1 Body / 4.
 *     "[Deflect] When I conquer, draw 1 or channel 1 rune exhausted."
 *
 * Capability re-check (no new primitive is introduced):
 *  - Equipment Effect Text is appended to the bearer (136.2.b/136.2.c), so the
 *    printed "I/me" in #1–#3 is the bearer. `triggers.ts::effectiveLocation`
 *    already derives an attached Gear's location from its bearer (435.4); its
 *    `held` branch simply did not consult it and its `movedToBattlefield`
 *    branch compared against the Gear's own instance id. Both branches now use
 *    the same derived-location/derived-mover rule the `conquered` branch
 *    already used — a consistency fix, not a new event, keyword or state field.
 *  - #4 is the existing `permanent-modifier` aura table with scope
 *    `{ kind: "self" }` and `targetMustBe: "buffed"`.
 *  - #5 [Reaction]/[Shield 2]/[Tank] are the existing reaction-unit, shield and
 *    tank registries (keywords come from CardLookup, Shield 2 is registered
 *    here).
 *  - #6–#8 are the existing `huntScoreAbility`, `levelMight`, `levelGanking`,
 *    `levelDeflect` and `levelEntersReady` fields.
 *  - #9 is the `held` Score event + `gainPoints` (471.2/473.2.b/471.1).
 *  - #10 is the existing modal-trigger shape (`modes`/`chosenMode`) plus
 *    `drawCards` and `channelRunes(..., { arriveExhausted: true })`.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { buffUnit } from "./buffs.js";
import { huntScoreAbility } from "./cards-hunt.js";
import { countUnitsAtBattlefield } from "./counts.js";
import { drawCards, findUnit, modifyMight } from "./effects.js";
import { findBoardCard } from "./gear.js";
import { registerPermanentMightAura } from "./permanent-modifier.js";
import { channelRunes } from "./resources.js";
import { gainPoints } from "./scoring.js";
import { isShieldUnit, registerShieldValue } from "./shield.js";
import type { CardInstance, GameState } from "./types.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared helpers ─────────────────────────────────────────

/** A face-up Unit on the Board (Base or Battlefield) — 355.9.a.1. */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/**
 * The bearer of an attached Equipment (136.2.b/136.2.c: the Effect Text is
 * appended to the Top-Most card; "me" in that text is the bearer).
 */
function attachedBearer(state: GameState, gear: CardInstance): CardInstance | undefined {
  if (gear.attachedToInstanceId === undefined) return undefined;
  return boardUnit(state, gear.attachedToInstanceId);
}

/**
 * 383.2.c: a triggered ability already on the Chain resolves even if its
 * Equipment has since left or detached. The bearer is the TRIGGER-time
 * snapshot carried on the item (136.2.c "me"); it may only be dropped if the
 * bearer itself is no longer a Board Unit.
 */
function snapshotBearer(ctx: ResolveContext): CardInstance | undefined {
  const id = ctx.item.triggerBearerInstanceId;
  return id === undefined ? undefined : boardUnit(ctx.state, id);
}

// ─── 1. Pendulum Blade (ven-011-166) ────────────────────────

export const PENDULUM_BLADE_ENTITY_ID = "Pendulum Blade::Gear";
export const PENDULUM_BLADE_MIGHT_BONUS = 1;
export const PENDULUM_BLADE_MOVE_BONUS = 2;

/**
 * Gear (Equipment), 3 Energy (Fury), Might Bonus +1. Printed:
 *   "[Equip] [Fury]"
 *   "When I move to a battlefield, give me +2 [M] this turn."
 *
 * 435.4/719.3.a: an attached Gear moves with its bearer and its location is
 * derived from the bearer. The `movedToBattlefield` trigger therefore matches
 * the bearer's completed Move (383.1), and "me"/"give me" is the bearer
 * (136.2.c/136.2.d). 143.2.c/317.2.c: the +2 is a temporary Might modifier
 * that expires in the Ending Phase.
 */
export const PendulumBlade: CardDefinition = {
  entityId: PENDULUM_BLADE_ENTITY_ID,
  name: "Pendulum Blade",
  cardType: "Gear",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Fury" },
  gear: {
    mightBonus: PENDULUM_BLADE_MIGHT_BONUS,
    equipCost: { energy: 0, powerAmount: 1, powerDomain: "Fury" },
  },
  targets: [],
  requires: [
    "gear",
    "gear-attach",
    "equip-attach",
    "triggered-ability",
    "move",
    "temporary-modifier",
    "turn-expiration",
  ],
  supportNotes: [],
  ruleBasis:
    "ven-011-166; '[Equip] [Fury] When I move to a battlefield, give me +2 [M] " +
    "this turn.' — 137/150.2 (Might Bonus +1), 435.4/719.3.a (attached Gear " +
    "moves with bearer), 383.1 (When I move), 144.4.a (Base -> Battlefield), " +
    "136.2.c (Effect Text appended to bearer), 143.2.c/317.2.c (+2 this turn).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "movedToBattlefield",
      snapshotBearer: true,
      condition: (_state, source) => source.attachedToInstanceId !== undefined,
      ruleBasis:
        "ven-011-166 — 'When I move to a battlefield, give me +2 [M] this " +
        "turn.' (383.1, 144.4.a, 435.4, 143.2.c/317.2.c)",
      resolve: (ctx: ResolveContext) => {
        // 383.2.c: already triggered — resolve from the trigger-time snapshot.
        const bearer = snapshotBearer(ctx);
        if (bearer === undefined) {
          ctx.log("Pendulum Blade: bearer is no longer a Board Unit — nothing to give +2 [M] (136.2.b)");
          return;
        }
        modifyMight(
          ctx.state,
          bearer.instanceId,
          PENDULUM_BLADE_MOVE_BONUS,
          "untilEndOfTurn",
          PENDULUM_BLADE_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(
          `Pendulum Blade: moved to a battlefield — bearer ${bearer.instanceId} gets ` +
            `+${PENDULUM_BLADE_MOVE_BONUS} [M] this turn (143.2.c/317.2.c)`,
        );
      },
    },
  ],
};

// ─── 2. Trinity Force (sfd-115-221) ─────────────────────────

export const TRINITY_FORCE_ENTITY_ID = "Trinity Force::Gear";
export const TRINITY_FORCE_MIGHT_BONUS = 2;
export const TRINITY_FORCE_HOLD_POINTS = 1;

/**
 * Gear (Equipment), 4 Energy (Body), Might Bonus +2. Printed:
 *   "[Equip] [Body]"
 *   "When I hold, score 1 point."
 *
 * 473.2.b/383.4.d: "When I hold" is the Hold Score event; the ability is
 * present at the Battlefield because the attached Gear's location is its
 * bearer's (435.4). 471.1/471.1.a.1: the controller scores one point.
 */
export const TrinityForce: CardDefinition = {
  entityId: TRINITY_FORCE_ENTITY_ID,
  name: "Trinity Force",
  cardType: "Gear",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Body" },
  gear: {
    mightBonus: TRINITY_FORCE_MIGHT_BONUS,
    equipCost: { energy: 0, powerAmount: 1, powerDomain: "Body" },
  },
  targets: [],
  requires: ["gear", "gear-attach", "equip-attach", "triggered-ability", "score-modification"],
  supportNotes: [],
  ruleBasis:
    "sfd-115-221; '[Equip] [Body] When I hold, score 1 point.' — " +
    "137/150.2 (Might Bonus +2), 435.4 (attached Gear location = bearer), " +
    "473.2.b/383.4.d (Hold Score ability), 471.1/471.1.a.1 (score 1 point).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      appendedToBearer: true,
      ruleBasis:
        "sfd-115-221 — 'When I hold, score 1 point.' (473.2.b, 383.4.d, 471.1)",
      resolve: (ctx: ResolveContext) => {
        gainPoints(ctx.state, ctx.item.controllerId, TRINITY_FORCE_HOLD_POINTS);
        ctx.log(
          `Trinity Force: hold — controller ${ctx.item.controllerId} scores ` +
            `${TRINITY_FORCE_HOLD_POINTS} point (471.1)`,
        );
      },
    },
  ],
};

// ─── 3. Warmog's Armor (sfd-108-221) ────────────────────────

export const WARMOGS_ARMOR_ENTITY_ID = "Warmogs Armor::Gear";
export const WARMOGS_ARMOR_MIGHT_BONUS = 1;

/**
 * Gear (Equipment), 1 Energy (Body), Might Bonus +1. Printed:
 *   "[Equip] [Body]"
 *   "When I conquer, buff me."
 *
 * 473.2.a/383.4.c: "When I conquer" is the Conquer Score event, matched only
 * while this Gear is present at the Battlefield that Scored (attached Gear
 * location = bearer, 435.4) and its controller performed the Conquer. "me" in
 * the appended Effect Text is the Top-Most card / bearer (136.2.c). 427.1.b:
 * the buff is one +1 Might buff, no stacking.
 */
export const WarmogsArmor: CardDefinition = {
  entityId: WARMOGS_ARMOR_ENTITY_ID,
  name: "Warmog's Armor",
  cardType: "Gear",
  cost: { energy: 1, powerAmount: 0, powerDomain: "Body" },
  gear: {
    mightBonus: WARMOGS_ARMOR_MIGHT_BONUS,
    equipCost: { energy: 0, powerAmount: 1, powerDomain: "Body" },
  },
  targets: [],
  requires: ["gear", "gear-attach", "equip-attach", "triggered-ability", "buff"],
  supportNotes: [],
  ruleBasis:
    "sfd-108-221; '[Equip] [Body] When I conquer, buff me.' — " +
    "137/150.2 (Might Bonus +1), 435.4 (attached Gear location = bearer), " +
    "473.2.a/383.4.c (Conquer Score ability), 136.2.c ('me' = bearer), " +
    "427.1.b/823.1.b (one +1 [M] buff, no stacking).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      appendedToBearer: true,
      ruleBasis:
        "sfd-108-221 — 'When I conquer, buff me.' (473.2.a, 383.4.c, 427.1.b)",
      resolve: (ctx: ResolveContext) => {
        // 383.2.c: already triggered — resolve from the trigger-time snapshot.
        const bearer = snapshotBearer(ctx);
        if (bearer === undefined) {
          ctx.log("Warmog's Armor: bearer is no longer a Board Unit — nothing to buff (136.2.b)");
          return;
        }
        const buffed = buffUnit(ctx.state, bearer.instanceId, appliedByItem(ctx.item));
        ctx.log(
          buffed
            ? `Warmog's Armor: conquer — buffed bearer ${bearer.instanceId} (+1 [M], 427.1.b)`
            : `Warmog's Armor: bearer ${bearer.instanceId} already has a buff — no stacking (427.1.b.1)`,
        );
      },
    },
  ],
};

// ─── 4. Wizened Elder (ogn-065-298) ─────────────────────────

export const WIZENED_ELDER_ENTITY_ID = "Wizened Elder::Unit";
export const WIZENED_ELDER_BUFFED_BONUS = 1;

/**
 * Unit, 4 Energy (Calm), Might 4. Printed:
 *   "While I'm buffed, I have an additional +1 [M]."
 *
 * A continuous static Might bonus: registered in the existing permanent-aura
 * table with scope `self` and the existing `targetMustBe: "buffed"` filter.
 * Read live on every `effectiveMight()` call (143.2.c; 812.1/812.2), so losing
 * the buff removes the +1 with no cleanup step.
 */
export const WizenedElder: CardDefinition = {
  entityId: WIZENED_ELDER_ENTITY_ID,
  name: "Wizened Elder",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["permanent-modifier", "continuous-effect", "buff"],
  supportNotes: [],
  ruleBasis:
    "ogn-065-298; 'While I'm buffed, I have an additional +1 [M].' — " +
    "143.2.c (Might modifier), 812.1/812.2 (static ability continuously " +
    "active), 702.2/823.1.b (a buffed Unit is one carrying a [Buff]).",
  resolve: () => {},
};

/** The printed clause, expressed through the existing permanent-aura seam. */
export const WIZENED_ELDER_AURAS = Object.freeze([
  {
    amount: WIZENED_ELDER_BUFFED_BONUS,
    scope: { kind: "self" as const },
    targetMustBe: "buffed" as const,
  },
]);

// ─── 5. Shen Kinkou (ogn-241-298) ───────────────────────────

export const SHEN_KINKOU_ENTITY_ID = "Shen Kinkou::Unit";
export const SHEN_KINKOU_SHIELD = 2;

/**
 * Unit, 3 Energy + 1 Order Power, Might 3. Printed:
 *   "[Reaction] [Shield 2] [Tank]"
 *
 * [Reaction] on a Unit is the existing reaction-unit play window (813.1.b/
 * 813.1.c.1, read from the CardInstance keyword list); [Shield 2] is registered
 * in shield.ts (814.1.b.2); [Tank] is the existing combat assignment priority
 * (815.1, `Shen Kinkou::Unit` is already in TANK_UNIT_ENTITY_IDS).
 */
export const ShenKinkou: CardDefinition = {
  entityId: SHEN_KINKOU_ENTITY_ID,
  name: "Shen Kinkou",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: ["reaction", "shield", "tank"],
  supportNotes: [],
  ruleBasis:
    "ogn-241-298; '[Reaction] [Shield 2] [Tank]' — 813.1.b/813.1.c.1 " +
    "(printed-Reaction Unit timing), 814.1.b.2 (Shield 2), 815.1/815.1.b " +
    "(Tank damage-assignment priority).",
  resolve: () => {},
};

// ─── 6. Gustwalker (unl-075-219) ────────────────────────────

export const GUSTWALKER_ENTITY_ID = "Gustwalker::Unit";
export const GUSTWALKER_HUNT = 2;
export const GUSTWALKER_LEVEL = 3;

/**
 * Unit, 3 Energy + 1 Mind Power, Might 3. Printed:
 *   "[Hunt 2] [Level 3][>] I have +1 [M] and [Ganking]."
 *
 * [Hunt 2] is the shared `huntScoreAbility` pair (823.1); the Level clause uses
 * the existing `levelMight` (+1) and `levelGanking` (810) fields, both read
 * live against the controller's XP with an inclusive 3+ gate (824.1.b.1/c/d).
 */
export const Gustwalker: CardDefinition = {
  entityId: GUSTWALKER_ENTITY_ID,
  name: "Gustwalker",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Mind" },
  targets: [],
  levelMight: [{ atLeast: GUSTWALKER_LEVEL, amount: 1 }],
  levelGanking: GUSTWALKER_LEVEL,
  requires: ["xp", "triggered-ability", "hunt", "level", "ganking"],
  supportNotes: [],
  ruleBasis:
    "unl-075-219; '[Hunt 2] [Level 3][>] I have +1 [M] and [Ganking].' — " +
    "823.1 (Hunt 2), 824.1.b.1/824.1.c/824.1.d (inclusive 3+ XP gate), " +
    "143.2.c (Might modifier), 810 (Ganking).",
  resolve: () => {},
  triggeredAbilities: [
    huntScoreAbility("conquered", GUSTWALKER_HUNT, "Gustwalker"),
    huntScoreAbility("held", GUSTWALKER_HUNT, "Gustwalker"),
  ],
};

// ─── 7. Mosstomper (unl-047-219) ────────────────────────────

export const MOSSTOMPER_ENTITY_ID = "Mosstomper::Unit";
export const MOSSTOMPER_HUNT = 2;
export const MOSSTOMPER_LEVEL = 3;

/**
 * Unit, 3 Energy + 1 Calm Power, Might 3. Printed:
 *   "[Hunt 2] [Level 3][>] I have +1 [M] and [Deflect]."
 *
 * Same Hunt pair as Gustwalker; the Level clause uses the existing `levelMight`
 * and `levelDeflect` (809) fields, both live at 3+ XP.
 */
export const Mosstomper: CardDefinition = {
  entityId: MOSSTOMPER_ENTITY_ID,
  name: "Mosstomper",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  levelMight: [{ atLeast: MOSSTOMPER_LEVEL, amount: 1 }],
  levelDeflect: [{ atLeast: MOSSTOMPER_LEVEL, amount: 1 }],
  requires: ["xp", "triggered-ability", "hunt", "level", "deflect"],
  supportNotes: [],
  ruleBasis:
    "unl-047-219; '[Hunt 2] [Level 3][>] I have +1 [M] and [Deflect].' — " +
    "823.1 (Hunt 2), 824.1.b.1/824.1.c/824.1.d (inclusive 3+ XP gate), " +
    "143.2.c (Might modifier), 809 (Deflect).",
  resolve: () => {},
  triggeredAbilities: [
    huntScoreAbility("conquered", MOSSTOMPER_HUNT, "Mosstomper"),
    huntScoreAbility("held", MOSSTOMPER_HUNT, "Mosstomper"),
  ],
};

// ─── 8. Scorchclaw (unl-016-219) ────────────────────────────

export const SCORCHCLAW_ENTITY_ID = "Scorchclaw::Unit";
export const SCORCHCLAW_HUNT = 2;
export const SCORCHCLAW_LEVEL = 3;

/**
 * Unit, 3 Energy + 1 Fury Power, Might 3. Printed:
 *   "[Hunt 2] [Level 3][>] I have +1 [M] and enter ready."
 *
 * The Level clause uses the existing `levelMight` and `levelEntersReady`
 * (143.4) fields. The entry state is decided once when the Unit is placed
 * while the controller already has 3+ XP.
 */
export const Scorchclaw: CardDefinition = {
  entityId: SCORCHCLAW_ENTITY_ID,
  name: "Scorchclaw",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  levelMight: [{ atLeast: SCORCHCLAW_LEVEL, amount: 1 }],
  levelEntersReady: SCORCHCLAW_LEVEL,
  requires: ["xp", "triggered-ability", "hunt", "level"],
  supportNotes: [],
  ruleBasis:
    "unl-016-219; '[Hunt 2] [Level 3][>] I have +1 [M] and enter ready.' — " +
    "823.1 (Hunt 2), 824.1.b.1/824.1.c/824.1.d (inclusive 3+ XP gate), " +
    "143.2.c (Might modifier), 143.4 (entry state READY).",
  resolve: () => {},
  triggeredAbilities: [
    huntScoreAbility("conquered", SCORCHCLAW_HUNT, "Scorchclaw"),
    huntScoreAbility("held", SCORCHCLAW_HUNT, "Scorchclaw"),
  ],
};

// ─── 9. Shen, Leader of the Kinkou Order (ven-138-166) ──────

export const SHEN_LEADER_ENTITY_ID = "Shen Leader of the Kinkou Order::Unit";
export const SHEN_LEADER_SHIELD = 1;

/**
 * Unit, 6 Energy + 2 Order Power, Might 7, [Shield]. Printed:
 *   "[Shield] When I hold, if there is exactly one other unit you control here,
 *    you score 1 point."
 *
 * 473.2.b/383.4.d: the Hold Score event. The trailing "if ..." is part of the
 * effect's condition (383.2.a.1): at resolution the source counts the OTHER
 * friendly Board Units at the same Battlefield (355.9.b "other"; 355.10.a
 * "here"). Exactly one => the controller scores 1 point (471.1).
 */
function shenHasExactlyOneOther(state: GameState, source: CardInstance): boolean {
  if (source.zone !== "battlefield" || source.battlefieldIndex === undefined) return false;
  const others = countUnitsAtBattlefield(
    state,
    source.battlefieldIndex,
    (unit) =>
      unit.instanceId !== source.instanceId &&
      unit.controllerId === source.controllerId &&
      !unit.hidden,
  );
  return others === 1;
}

export const ShenLeaderOfTheKinkouOrder: CardDefinition = {
  entityId: SHEN_LEADER_ENTITY_ID,
  name: "Shen Leader of the Kinkou Order",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 2, powerDomain: "Order" },
  targets: [],
  requires: ["shield", "triggered-ability", "score-modification"],
  supportNotes: [],
  ruleBasis:
    "ven-138-166; '[Shield] When I hold, if there is exactly one other unit " +
    "you control here, you score 1 point.' — 814.1.b.3 (omitted Shield X = 1), " +
    "473.2.b/383.4.d (Hold Score ability), 383.2.a.1 (resolution condition), " +
    "355.9.b/355.10.a ('other', 'here'), 471.1 (score 1 point).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      // 383.2.a.1: "if ..." is part of the Trigger Condition — evaluated when
      // the Hold happens (rules-1009:7519); unmet => never enters the Chain.
      condition: (state, source) => shenHasExactlyOneOther(state, source),
      ruleBasis:
        "ven-138-166 — 'When I hold, if there is exactly one other unit you " +
        "control here, you score 1 point.' (473.2.b, 383.4.d, 471.1)",
      resolve: (ctx: ResolveContext) => {
        // Condition was verified at trigger time; no resolution re-check.
        gainPoints(ctx.state, ctx.item.controllerId, 1);
        ctx.log(
          `Shen, Leader of the Kinkou Order: hold with exactly one other unit here — ` +
            `controller scores 1 point (471.1)`,
        );
      },
    },
  ],
};

// ─── 10. Qiyana, Victorious (ogn-155-298) ──────────────────

export const QIYANA_VICTORIOUS_ENTITY_ID = "Qiyana Victorious::Unit";
export const QIYANA_VICTORIOUS_MODES = ["draw", "channel"] as const;

/**
 * Unit, 4 Energy + 1 Body Power, Might 4, [Deflect]. Printed:
 *   "[Deflect]"
 *   "When I conquer, draw 1 or channel 1 rune exhausted."
 *
 * 473.2.a/383.4.c: the Conquer Score event. "or" is a choose-one made while
 * playing the ability (403.2), exactly the existing modal-trigger shape
 * (`modes` -> `chosenMode`). Draw goes through `drawCards` (431, Burn Out
 * aware); channel through `channelRunes(..., { arriveExhausted: true })`
 * (431.2/431.2.a, 431.3 as many as possible).
 */
export const QiyanaVictorious: CardDefinition = {
  entityId: QIYANA_VICTORIOUS_ENTITY_ID,
  name: "Qiyana Victorious",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  requires: ["deflect", "triggered-ability", "draw", "channel-rune"],
  supportNotes: [],
  ruleBasis:
    "ogn-155-298; '[Deflect] When I conquer, draw 1 or channel 1 rune " +
    "exhausted.' — 809 (Deflect, printed keyword), 473.2.a/383.4.c (Conquer " +
    "Score ability), 403.2 (choose one mode), 431 (draw), " +
    "431.2/431.2.a/431.3 (channel exhausted, as many as possible).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      modes: QIYANA_VICTORIOUS_MODES,
      ruleBasis:
        "ogn-155-298 — 'When I conquer, draw 1 or channel 1 rune exhausted.' " +
        "(473.2.a, 383.4.c, 403.2, 431, 431.2.a)",
      resolve: (ctx: ResolveContext) => {
        if (ctx.item.chosenMode === "draw") {
          drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
          ctx.log("Qiyana, Victorious: conquer — draws 1 (431)");
          return;
        }
        if (ctx.item.chosenMode === "channel") {
          const channeled = channelRunes(
            ctx.state, ctx.item.controllerId,
            1,
            { arriveExhausted: true },
          );
          ctx.log(
            `Qiyana, Victorious: conquer — channeled ${channeled.length} rune(s) ` +
              `exhausted (431.2.a)`,
          );
          return;
        }
        // 403.2: finalizeTrigger rejects a missing/undeclared mode.
        throw new Error("Qiyana Victorious: no declared mode on the chain item (rule 403.2)");
      },
    },
  ],
};

// ─── Batch 19 list ──────────────────────────────────────────

/** Ten legacy-pool cards, registered globally by cards-real.ts. */
export const R85_BATCH19_GLOBAL_DEFINITIONS: readonly CardDefinition[] = [
  PendulumBlade,
  TrinityForce,
  WarmogsArmor,
  WizenedElder,
  ShenKinkou,
  Gustwalker,
  Mosstomper,
  Scorchclaw,
  ShenLeaderOfTheKinkouOrder,
  QiyanaVictorious,
];

/** Idempotent global registration (definitions + printed values + auras). */
export function registerR85Batch19GlobalDefinitions(): void {
  for (const def of R85_BATCH19_GLOBAL_DEFINITIONS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
  if (!isShieldUnit(SHEN_KINKOU_ENTITY_ID)) {
    registerShieldValue(SHEN_KINKOU_ENTITY_ID, SHEN_KINKOU_SHIELD);
  }
  if (!isShieldUnit(SHEN_LEADER_ENTITY_ID)) {
    registerShieldValue(SHEN_LEADER_ENTITY_ID, SHEN_LEADER_SHIELD);
  }
  registerPermanentMightAura(WIZENED_ELDER_ENTITY_ID, WIZENED_ELDER_AURAS);
}
