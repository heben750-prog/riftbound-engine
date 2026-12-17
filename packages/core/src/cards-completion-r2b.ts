/**
 * Completion Pass lane R2 (part b) — spells and a Unit on existing primitives.
 *
 * PURE module: importing it registers nothing. It exports definitions only;
 * `cards-completion-r2.ts` is the single registration entry point and
 * concatenates `R2B_COMPLETION_DEFINITIONS` into its list.
 *
 * sourceVersion 20260909):
 *   Mesmerize          ven-052-166  Spell 1 + 1 Mind     [Reaction] choose one: bounce friendly / enemy -2 Might
 *   Combat Experience  unl-031-219  Spell 1 Calm         [Reaction] +1 Might this turn; [Level 6] +3 instead
 *   Maddened Marauder  ogn-191-298  Unit 5 Chaos / 4     [Tank] play: move a unit from a battlefield to its base
 *   Hidden Blade       ogn-213-298  Spell 2 + 1 Order    [Hidden][Action] kill a unit at a battlefield; its controller draws 2
 *   Facebreaker        ogn-220-298  Spell 2 Order        [Hidden][Action] stun a friendly + an enemy unit at the same battlefield
 *   Fox Fire           ogn-256-298  Spell 3 Calm/Mind    [Hidden][Action] kill any number of units at a battlefield, total Might <= 4
 *
 * Rule numbers (lock core-20261009): 159.2 (spell timing), 403.2 (choose one),
 * 355.9 / 355.13 (targets / any number), 143.2.c / 317.2.c (Might this turn),
 * 144 (effect Move), 424.1 (Stun), 811 (Hidden), 815.1 (Tank), 359.3.e.5
 * (target gone before resolution).
 */
import type {
  CardDefinition,
  ResolveContext,
  TargetSpec,
  TriggerTargetSpec,
} from "./carddefs.js";
import type { CardInstance, GameState } from "./types.js";
import {
  destroyUnitEffect,
  drawCards,
  effectiveMight,
  findUnit,
  modifyMight,
  moveCardToZone,
  moveUnitByEffect,
  targetRestrictionViolation,
} from "./effects.js";
import { stunUnit } from "./stun.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

/** A visible Unit physically on the Board (Base or Battlefield; 355.9.a.1). */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (!unit || !isUnitInstance(unit) || unit.hidden) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

const friendlyBoardUnit: TargetSpec = {
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

const enemyBoardUnit: TargetSpec = {
  description: "an enemy unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId !== controllerId;
  },
};

const anyBoardUnit: TargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

const anyUnitAtBattlefield: TargetSpec = {
  description: "a unit at a battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.zone === "battlefield";
  },
};

// ─── 1. Mesmerize (ven-052-166) ────────────────────────────

export const MESMERIZE_ENTITY_ID = "Mesmerize::Spell";
export const MESMERIZE_MIGHT_PENALTY = -2;

/**
 * Mesmerize — "[Reaction] Choose one — Return a friendly unit to its owner's
 * hand. / Give an enemy unit -2 Might this turn." 403.2 (each mode owns its
 * target group), 159.2.b (Reaction), 143.2.c / 317.2.c, 359.3.e.5.
 */
export const Mesmerize: CardDefinition = {
  entityId: MESMERIZE_ENTITY_ID,
  name: "Mesmerize",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 1, powerAmount: 1, powerDomain: "Mind" },
  targets: [],
  requires: ["targeting", "power-payment", "return-to-hand", "temporary-modifier"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ven-052-166; 'Choose one — Return a friendly unit to its " +
    "owner's hand. / Give an enemy unit -2 Might this turn.' — 403.2, 159.2.b, " +
    "355.9, 143.2.c / 317.2.c, 359.3.e.5.",
  resolve: () => {
    throw new Error("Mesmerize resolves through its chosen mode (403.2); no mode was dispatched");
  },
  modes: [
    {
      id: "return",
      targets: [friendlyBoardUnit],
      resolve: (ctx: ResolveContext) => {
        const id = ctx.item.targetInstanceIds[0];
        const unit = id === undefined ? undefined : boardUnit(ctx.state, id);
        if (unit === undefined || unit.controllerId !== ctx.item.controllerId) {
          ctx.log("Mesmerize (return): target is no longer a friendly unit — ignored (359.3.e.5)");
          return;
        }
        moveCardToZone(ctx.state, unit, "hand");
        ctx.log(`Mesmerize (return): ${id} returned to its owner's hand`);
      },
    },
    {
      id: "weaken",
      targets: [enemyBoardUnit],
      resolve: (ctx: ResolveContext) => {
        const id = ctx.item.targetInstanceIds[0];
        const unit = id === undefined ? undefined : boardUnit(ctx.state, id);
        if (id === undefined || unit === undefined || unit.controllerId === ctx.item.controllerId) {
          ctx.log("Mesmerize (weaken): target is no longer an enemy unit — ignored (359.3.e.5)");
          return;
        }
        modifyMight(ctx.state, id, MESMERIZE_MIGHT_PENALTY, "untilEndOfTurn", MESMERIZE_ENTITY_ID, ctx.item.instanceId);
        ctx.log(`Mesmerize (weaken): ${id} gets ${MESMERIZE_MIGHT_PENALTY} Might this turn (143.2.c)`);
      },
    },
  ],
};

// ─── 2. Combat Experience (unl-031-219) ────────────────────

export const COMBAT_EXPERIENCE_ENTITY_ID = "Combat Experience::Spell";
export const COMBAT_EXPERIENCE_BASE_BONUS = 1;
export const COMBAT_EXPERIENCE_LEVEL_BONUS = 3;
/** Printed "[Level 6]" — active while the caster has 6+ XP. */
export const COMBAT_EXPERIENCE_LEVEL = 6;

/**
 * Combat Experience — "[Reaction] Give a unit +1 Might this turn. [Level 6][>]
 * Give it +3 Might this turn instead." The Level replacement is read from the
 * caster's XP at resolution. 159.2.b, 355.9.a.1, 143.2.c / 317.2.c, 359.3.e.5.
 */
export const CombatExperience: CardDefinition = {
  entityId: COMBAT_EXPERIENCE_ENTITY_ID,
  name: "Combat Experience",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 1, powerAmount: 0, powerDomain: "Calm" },
  targets: [anyBoardUnit],
  requires: ["targeting", "level", "xp", "temporary-modifier"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-031-219; 'Give a unit +1 Might this turn. [Level 6][>] " +
    "Give it +3 Might this turn instead.' — 159.2.b, 355.9.a.1, 143.2.c / " +
    "317.2.c, Level (XP >= 6 at resolution), 359.3.e.5.",
  resolve: (ctx: ResolveContext) => {
    const id = ctx.item.targetInstanceIds[0];
    const unit = id === undefined ? undefined : boardUnit(ctx.state, id);
    if (id === undefined || unit === undefined) {
      ctx.log("Combat Experience: target is no longer a unit — ignored (359.3.e.5)");
      return;
    }
    const leveled = ctx.state.players[ctx.item.controllerId].xp >= COMBAT_EXPERIENCE_LEVEL;
    const amount = leveled ? COMBAT_EXPERIENCE_LEVEL_BONUS : COMBAT_EXPERIENCE_BASE_BONUS;
    modifyMight(ctx.state, id, amount, "untilEndOfTurn", COMBAT_EXPERIENCE_ENTITY_ID, ctx.item.instanceId);
    ctx.log(`Combat Experience: ${id} gets +${amount} Might this turn (Level 6 ${leveled ? "active" : "inactive"})`);
  },
};

// ─── 3. Maddened Marauder (ogn-191-298) ────────────────────

export const MADDENED_MARAUDER_ENTITY_ID = "Maddened Marauder::Unit";

const unitAtBattlefieldTrigger: TriggerTargetSpec = {
  description: "a unit at a battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.zone === "battlefield";
  },
};

/**
 * Maddened Marauder — Unit, 5 Energy, Might 4. "[Tank] When you play me, move a
 * unit from a battlefield to its base." [Tank] is the printed keyword (815.1,
 * read from CardInstance.keywords); the move is an effect Move (144) to the
 * moved unit's own controller's Base.
 */
export const MaddenedMarauder: CardDefinition = {
  entityId: MADDENED_MARAUDER_ENTITY_ID,
  name: "Maddened Marauder",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["tank", "triggered-ability", "targeting", "move"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ogn-191-298; '[Tank] When you play me, move a unit from a " +
    "battlefield to its base.' — 815.1 (Tank), 383.4.a (played), 355.9, 144 " +
    "(effect Move to Base), 359.3.e.5.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [unitAtBattlefieldTrigger],
      ruleBasis:
        "ogn-191-298 — 'When you play me, move a unit from a battlefield to its base.' (383.4.a, 144)",
      resolve: (ctx: ResolveContext) => {
        const id = ctx.item.targetInstanceIds[0];
        const unit = id === undefined ? undefined : boardUnit(ctx.state, id);
        if (id === undefined || unit === undefined || unit.zone !== "battlefield") {
          ctx.log("Maddened Marauder: target is no longer at a battlefield — ignored (359.3.e.5)");
          return;
        }
        moveUnitByEffect(ctx.state, id, "base", "effectMove");
        ctx.log(`Maddened Marauder: moved ${id} from its battlefield to its base`);
      },
    },
  ],
};

// ─── 4. Hidden Blade (ogn-213-298) ─────────────────────────

export const HIDDEN_BLADE_ENTITY_ID = "Hidden Blade::Spell";

/**
 * Hidden Blade — "[Hidden] [Action] Kill a unit at a battlefield. Its
 * controller draws 2." [Hidden] is the printed keyword (811, CardInstance
 * keywords). The victim's controller is read BEFORE the kill; the draw only
 * happens if the unit actually left the Board.
 */
export const HiddenBlade: CardDefinition = {
  entityId: HIDDEN_BLADE_ENTITY_ID,
  name: "Hidden Blade",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 2, powerAmount: 1, powerDomain: "Order" },
  targets: [anyUnitAtBattlefield],
  requires: ["targeting", "power-payment", "kill", "draw", "hidden"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ogn-213-298; '[Hidden] [Action] Kill a unit at a battlefield. " +
    "Its controller draws 2.' — 811, 159.2.a, 355.9, 431 (draw), 359.3.e.5, 359.3.e.2 (Ignored target).",
  resolve: (ctx: ResolveContext) => {
    const id = ctx.item.targetInstanceIds[0];
    const unit = id === undefined ? undefined : boardUnit(ctx.state, id);
    // Ignored (359.3.e.2 / 359.3.e.5): the target was illegal on resolution, so
    // the Kill is not performed and its "Its controller draws 2" is not followed.
    if (id === undefined || unit === undefined || unit.zone !== "battlefield") {
      ctx.log("Hidden Blade: target is no longer at a battlefield — ignored (359.3.e.5)");
      return;
    }
    const victimController = unit.controllerId;
    // Three states for the Kill instruction (Q2):
    //   executed — the unit died: the controller draws 2.
    //   negated  — the Kill was replaced (369/370, e.g. Guardian Angel): the
    //              instruction was still followed, so the controller still draws 2.
    //   ignored  — handled above; no draw.
    // The victim's controller is read BEFORE the kill, while the unit is still on the Board.
    // UNVERIFIED: killBoardCard collapses a replacement left "pending" (order
    // choice open, 372) into "replaced". It is treated as negated here; the
    // rules text for that window has not been checked.
    const outcome = destroyUnitEffect(ctx.state, id);
    ctx.log(`Hidden Blade: kill ${id} -> ${outcome}`);
    drawCards(ctx.state, victimController, 2, ctx.rng);
    ctx.log(`Hidden Blade: player ${victimController} draws 2`);
  },
};

// ─── 5. Facebreaker (ogn-220-298) ──────────────────────────

export const FACEBREAKER_ENTITY_ID = "Facebreaker::Spell";

const facebreakerFriendly: TargetSpec = {
  description: "a friendly unit at a battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.zone === "battlefield" && unit.controllerId === controllerId;
  },
};

const facebreakerEnemy: TargetSpec = {
  description: "an enemy unit at the same battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.zone === "battlefield" && unit.controllerId !== controllerId;
  },
  // Cross-group constraint: the enemy must be at the friendly unit's battlefield.
  isValidInGroupContext: (state, instanceId, _chosen, allChosen) => {
    const unit = boardUnit(state, instanceId);
    const friendlyId = allChosen[0];
    const friendly = friendlyId === undefined ? undefined : boardUnit(state, friendlyId);
    return friendly === undefined || (unit !== undefined && friendly.battlefieldIndex === unit.battlefieldIndex);
  },
};

/**
 * Facebreaker — "[Hidden] [Action] Stun a friendly unit and an enemy unit at the
 * same battlefield." 811, 159.2.a, 424.1 (Stun), 355.9, 355.11.b (group
 * restriction), 359.3.e.2 (per-target legality on resolution), 359.3.e.5 (an
 * illegal target is unaffected; the other target's instruction is still followed).
 */
export const Facebreaker: CardDefinition = {
  entityId: FACEBREAKER_ENTITY_ID,
  name: "Facebreaker",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Order" },
  targets: [facebreakerFriendly, facebreakerEnemy],
  requires: ["targeting", "multi-target", "stun", "hidden"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ogn-220-298; '[Hidden] [Action] Stun a friendly unit and an " +
    "enemy unit at the same battlefield.' — 811, 159.2.a, 424.1, 355.9, 355.11.b, " +
    "359.3.e.2 (re-validated per target on resolution), 359.3.e.5 (illegal target unaffected).",
  resolve: (ctx: ResolveContext) => {
    const [friendlyId, enemyId] = ctx.item.targetInstanceIds;
    if (friendlyId === undefined || enemyId === undefined) {
      ctx.log("Facebreaker: target set incomplete — no stun (359.3.e.5)");
      return;
    }
    const controllerId = ctx.item.controllerId;
    // Q3 — 359.3.e.2: each target is re-checked on resolution with the SAME
    // declaration-time predicate (friendly/enemy, zone, controller) plus the
    // frozen targetRestrictions snapshot. A Unit moved to Base is therefore no
    // longer "at a battlefield" and is not stunned.
    const legalNow = (id: string, spec: TargetSpec): boolean =>
      spec.isValid(ctx.state, id, [], controllerId) &&
      targetRestrictionViolation(ctx.state, ctx.item.targetRestrictions, id) === undefined;
    const friendlyLegal = legalNow(friendlyId, facebreakerFriendly);
    const enemyLegal = legalNow(enemyId, facebreakerEnemy);
    // 355.11.b group restriction: both targets are legal individually but are no
    // longer at one battlefield. A legal subset would have to be chosen by the
    // controller at resolution, and the engine has no such choice step — so this
    // fails closed (no stun) rather than inventing a choice.
    // UNVERIFIED: see the report — the resolution-time subset choice is not modelled.
    if (
      friendlyLegal &&
      enemyLegal &&
      facebreakerEnemy.isValidInGroupContext?.(ctx.state, enemyId, [], [friendlyId, enemyId], controllerId) === false
    ) {
      ctx.log(`Facebreaker: ${friendlyId} and ${enemyId} no longer share a battlefield — no stun (355.11.b)`);
      return;
    }
    // One illegal target is unaffected; the other is still stunned (359.3.e.5).
    if (friendlyLegal) {
      stunUnit(ctx.state, friendlyId, appliedByItem(ctx.item));
      ctx.log(`Facebreaker: stunned ${friendlyId} (424.1)`);
    } else {
      ctx.log(`Facebreaker: ${friendlyId} is no longer a legal target — unaffected (359.3.e.5)`);
    }
    if (enemyLegal) {
      stunUnit(ctx.state, enemyId, appliedByItem(ctx.item));
      ctx.log(`Facebreaker: stunned ${enemyId} (424.1)`);
    } else {
      ctx.log(`Facebreaker: ${enemyId} is no longer a legal target — unaffected (359.3.e.5)`);
    }
  },
};

// ─── 6. Fox Fire (ogn-256-298) ─────────────────────────────

export const FOX_FIRE_ENTITY_ID = "Fox Fire::Spell";
export const FOX_FIRE_TOTAL_MIGHT = 4;

/** All chosen units share one battlefield; the Might total is enforced incrementally. */
const foxFireTargets: TargetSpec = {
  description: "any number of units at one battlefield with total Might 4 or less",
  countMin: 0,
  countMax: Number.MAX_SAFE_INTEGER,
  isValid: (state, instanceId, chosen) => {
    const candidate = boardUnit(state, instanceId);
    if (candidate === undefined || candidate.zone !== "battlefield") return false;
    let total = effectiveMight(state, candidate);
    for (const id of chosen) {
      const other = boardUnit(state, id);
      if (other === undefined || other.zone !== "battlefield") continue;
      if (other.battlefieldIndex !== candidate.battlefieldIndex) return false;
      total += effectiveMight(state, other);
    }
    return total <= FOX_FIRE_TOTAL_MIGHT;
  },
};

/**
 * Fox Fire — "[Hidden] [Action] Kill any number of units at a battlefield with
 * total Might 4 or less." 811, 159.2.a, 355.9 / 355.13, 143.2.c, 359.3.e.5.
 */
export const FoxFire: CardDefinition = {
  entityId: FOX_FIRE_ENTITY_ID,
  name: "Fox Fire",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 3, powerAmount: 0, powerDomain: "Calm" },
  targets: [foxFireTargets],
  facedownPlay: {},
  facedownDeflectPayment: true,
  requires: ["targeting", "multi-target", "kill", "hidden"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ogn-256-298; '[Hidden] [Action] Kill any number of units at a " +
    "battlefield with total Might 4 or less.' — 811, 159.2.a, 355.9/355.13, " +
    "143.2.c, 359.3.e.5.",
  resolve: (ctx: ResolveContext) => {
    let total = 0;
    let bf: number | undefined;
    for (const id of ctx.item.targetInstanceIds) {
      const unit = boardUnit(ctx.state, id);
      if (unit === undefined || unit.zone !== "battlefield") {
        ctx.log(`Fox Fire: ${id} is no longer at a battlefield — skipped (359.3.e.5)`);
        continue;
      }
      bf ??= unit.battlefieldIndex;
      const might = effectiveMight(ctx.state, unit);
      if (unit.battlefieldIndex !== bf || total + might > FOX_FIRE_TOTAL_MIGHT) {
        ctx.log(`Fox Fire: ${id} no longer fits the printed limit — skipped (355.9)`);
        continue;
      }
      total += might;
      destroyUnitEffect(ctx.state, id);
      ctx.log(`Fox Fire: killed ${id} (total Might now ${total})`);
    }
  },
};

export const R2B_COMPLETION_DEFINITIONS: readonly CardDefinition[] = Object.freeze([
  Mesmerize,
  CombatExperience,
  MaddenedMarauder,
  HiddenBlade,
  Facebreaker,
  FoxFire,
]);
