/**
 * W3 · 全卡表生产第 3 批（任务书 50 张）— 已注册部分的定义与注册入口。
 *
 * REGISTERED (5)
 *   Eclipse Herald::Unit        7E 1 Calm. "When you stun an enemy unit, ready me and give me +1 [M]
 *                               this turn." — S1 `stunInflicted` + readyUnit + modifyMight(untilEndOfTurn).
 *   Leona Radiant Dawn::Legend  Legend-zone source. "When you stun one or more enemy units, buff a friendly
 *                               unit." — `stunInflicted` (legendZone) + 403.2 target + buffUnit.
 *                               Engine seam touched: became-ready-stunned.ts hasConsumer now also scans the
 *                               Legend Zone (174.2.b), so a Legend-only consumer queues the event.
 *   Pyke Returned::Unit         3E Chaos. "Once each turn, when an enemy unit dies while I'm at a battlefield,
 *                               play a Gold gear token exhausted." — unitDied (source-OTHER) + onceEachTurn +
 *                               createGearToken("Gold::Gear", base, exhausted).
 *   Rengar Trophy Hunter::Unit  5E 1 Body. "[Ambush] I can be played to a battlefield where there are enemy
 *                               units." — `ambush` only; the 822.1.d expanded scope is data-side
 *                               (card-data keywords.ts:271-280 → CardInstance.ambushScope).
 *   Lost to the Sands::Spell    3E 1 Fury. "Choose one — Deal 4 to a unit at a battlefield. / Kill a gear." —
 *                               CardMode list (403.2): "damage" (dealDamage 4, sourceType spell) and "kill"
 *                               (killGear).
 *
 * BLOCKED (45) — evidence per card in the W3 report; the seams that are missing are listed there.
 *
 * Idempotent global registration: `registerProdW3All()` is called from cards-real.ts (appended LAST).
 */
import type { CardDefinition, CardMode, ResolveContext, TargetSpec, TriggeredAbilityDefinition, TriggerTargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { dealDamage, findUnit, modifyMight, readyUnit } from "./effects.js";
import { findBoardCard, killGear } from "./gear.js";
import { buffUnit } from "./buffs.js";
import { appliedByItem, S1_STUN_INFLICTED_WHEN } from "./seam-events-s1.js";
import { playGearToken } from "./actions.js";
import { UNIT_DIED_TRIGGER_WHEN } from "./triggers.js";
import type { GameState } from "./types.js";
import { isFaceUpGear, isUnitInstance } from "./unit-type.js";

// ─── Shared helpers ──────────────────────────────────────────

/** A Unit on the Board (Base or Battlefield), 383.2.c.2 re-check. */
function boardUnitOf(state: GameState, instanceId: string) {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit) || unit.hidden) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

/** "a friendly unit" in trigger shape (403.2): chosen at finalization, re-checked at resolution. */
const friendlyUnitTarget: TriggerTargetSpec = {
  targetKind: "object",
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  sourceZones: ["board"],
  cardTypes: ["Unit"],
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnitOf(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

// ─── Eclipse Herald (Unit) ──────────────────────────────────

export const ECLIPSE_HERALD_ENTITY_ID = "Eclipse Herald::Unit";
/** Printed "+1 [M] this turn". */
export const ECLIPSE_HERALD_MIGHT_BONUS = 1;

/**
 * "When you stun an enemy unit, ready me and give me +1 [M] this turn."
 *
 * 424.1 / S1 `stunInflicted`: source-OTHER, the stunner snapshot must name this source's
 * controller and the stunned Unit must be an enemy (triggers.ts `case "stunInflicted"`).
 * A stun whose applier is unknown never matches (fail closed). 416.1 / 415.1.c (Ready),
 * 143.2.c / 317.2.c (+1 Might this turn). 383.2.c.2: the source must still be a Board Unit
 * at resolution, otherwise nothing happens.
 */
export const EclipseHerald: CardDefinition = {
  entityId: ECLIPSE_HERALD_ENTITY_ID,
  name: "Eclipse Herald",
  cardType: "Unit",
  cost: { energy: 7, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requires: ["stun", "triggered-ability", "ready", "temporary-modifier", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: 'When you stun an enemy unit, ready me and give me +1 [M] this turn.' — " +
    "424.1 (Stun; stunInflicted applier snapshot, S1 seam), 383.2.a.1 (you / enemy from the " +
    "snapshot), 416.1 / 415.1.c (Ready), 143.2.c / 317.2.c (+1 Might this turn), 383.2.c.2 " +
    "(source must remain a Board Unit).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: S1_STUN_INFLICTED_WHEN,
      ruleBasis:
        "core-20261009: 'When you stun an enemy unit, ready me and give me +1 [M] this turn.' — " +
        "424.1, S1 stunInflicted (383.3.a stunner snapshot), 416.1, 143.2.c, 383.2.c.2",
      resolve: (ctx: ResolveContext) => {
        const self = boardUnitOf(ctx.state, ctx.item.instanceId);
        if (self === undefined) {
          ctx.log("Eclipse Herald: source is no longer a Board Unit — no effect (383.2.c.2)");
          return;
        }
        readyUnit(ctx.state, self.instanceId);
        modifyMight(
          ctx.state,
          self.instanceId,
          ECLIPSE_HERALD_MIGHT_BONUS,
          "untilEndOfTurn",
          ECLIPSE_HERALD_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(`Eclipse Herald: stunned an enemy unit — readied and +${ECLIPSE_HERALD_MIGHT_BONUS} [M] this turn (424.1)`);
      },
    },
  ],
};

// ─── Leona Radiant Dawn (Legend) ────────────────────────────

export const LEONA_RADIANT_DAWN_ENTITY_ID = "Leona Radiant Dawn::Legend";

/**
 * "When you stun one or more enemy units, buff a friendly unit."
 *
 * Legend-zone source (174.2.b / 384.2; sourceZone "legendZone"). "one or more" is the trigger
 * pass's per-ability de-duplication (383.1.b): several stuns in one drain queue at most one
 * instance. The friendly unit is chosen at finalization (403.2) and re-checked at resolution
 * (359.3.e.5). The Buff is the one Buff primitive (427.1.b, no stacking).
 */
const leonaStunTriggeredAbility: TriggeredAbilityDefinition = {
  when: S1_STUN_INFLICTED_WHEN,
  sourceZone: "legendZone",
  targets: [friendlyUnitTarget],
  ruleBasis:
    "core-20261009: 'When you stun one or more enemy units, buff a friendly unit.' — 174.2.b / " +
    "384.2 (Legend Zone source), 424.1 + S1 stunInflicted, 383.1.b (one trigger per fulfilment " +
    "drain), 403.2 (target chosen at finalization), 427.1.b (Buff, no stacking).",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : boardUnitOf(ctx.state, targetId);
    if (unit === undefined || unit.controllerId !== ctx.item.controllerId) {
      ctx.log("Leona Radiant Dawn: target mistargeted — Buff ignored (359.3.e.5)");
      return;
    }
    const gained = buffUnit(ctx.state, unit.instanceId, appliedByItem(ctx.item));
    ctx.log(
      gained
        ? `Leona Radiant Dawn: buffed ${unit.instanceId} (+1 [M]; 427.1.b)`
        : `Leona Radiant Dawn: ${unit.instanceId} already buffed — no additional buff (427.1.b.1)`,
    );
  },
};

/** Legend carrier: no printed play cost; `cardType` "Other" (Legend-zone cards, cf. cards-prod-p1.ts). */
export const LeonaRadiantDawn: CardDefinition = {
  entityId: LEONA_RADIANT_DAWN_ENTITY_ID,
  name: "Leona Radiant Dawn",
  cardType: "Other",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["triggered-ability", "targeting", "buff"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: 'When you stun one or more enemy units, buff a friendly unit.' — 174.2.b / 384.2, " +
    "424.1 (stunInflicted), 403.2, 427.1.b.",
  resolve: () => {},
  triggeredAbilities: [leonaStunTriggeredAbility],
};

// ─── Pyke Returned (Unit) ───────────────────────────────────

export const PYKE_RETURNED_ENTITY_ID = "Pyke Returned::Unit";

/**
 * "Once each turn, when an enemy unit dies while I'm at a battlefield, play a Gold gear token
 * exhausted." (Printed [Hidden] and [Backline] are engine keywords read from the card, 811 / 826.)
 *
 * 383.2.c / 383.3.a: `unitDied` is a source-OTHER event; the dead Unit's controller at death
 * (`event.playerId`) must be an opponent of this source's controller. "While I'm at a
 * battlefield" is read from the source's live zone at the walk (383.2.c.2: the source must be on
 * the Board). `onceEachTurn` is the per-turn performance window (383.2.a). The token is created
 * directly to the controller's Base, exhausted (440.2, 187.5 — same shape as Treasure Hoard).
 */
export const PykeReturned: CardDefinition = {
  entityId: PYKE_RETURNED_ENTITY_ID,
  name: "Pyke Returned",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["hidden", "backline", "triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: 'Once each turn, when an enemy unit dies while I'm at a battlefield, play a Gold " +
    "gear token exhausted.' — 383.2.a (once each turn), 383.2.c / 383.2.c.2 (unitDied source-OTHER; " +
    "source must be on the Board), 383.3.a (controller at death), 440.1 / 440.2 (token to Base), " +
    "187.5 (Gold gear token exhausted entry), 811 (Hidden), 826 (Backline).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: UNIT_DIED_TRIGGER_WHEN,
      onceEachTurn: true,
      condition: (_state, source, event) =>
        event?.kind === "unitDied" &&
        event.playerId !== source.controllerId &&
        source.zone === "battlefield",
      ruleBasis:
        "core-20261009: 'when an enemy unit dies while I'm at a battlefield, play a Gold gear token " +
        "exhausted' — 383.2.c, 383.3.a, 383.2.a (once each turn), 440.2, 187.5",
      resolve: (ctx: ResolveContext) => {
        const token = playGearToken(ctx.state, {
          tokenEntityId: "Gold::Gear",
          controllerId: ctx.item.controllerId,
          location: "base",
        });
        ctx.log(
          `Pyke Returned: enemy unit died while at a battlefield — controller ${ctx.item.controllerId} ` +
            `played Gold gear token ${token.instanceId} at Base exhausted (440.2 / 187.5)`,
        );
      },
    },
  ],
};

// ─── Rengar Trophy Hunter (Unit) ────────────────────────────

export const RENGAR_TROPHY_HUNTER_ENTITY_ID = "Rengar Trophy Hunter::Unit";

/**
 * "[Ambush] I can be played to a battlefield where there are enemy units."
 *
 * The expanded Ambush (822.1.d) is data-side: `@riftbound/card-data` `extractAmbushScope` reads the
 * printed text and sets `CardInstance.ambushScope = "enemyUnits"` (keywords.ts:271-280), and
 * actions.ts:5164 grants the play location. The definition therefore only declares the `ambush`
 * dependency, exactly like Soulspinner (cards-completion-r1.ts). No effect text.
 */
export const RengarTrophyHunter: CardDefinition = {
  entityId: RENGAR_TROPHY_HUNTER_ENTITY_ID,
  name: "Rengar Trophy Hunter",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  requires: ["ambush"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: '[Ambush] I can be played to a battlefield where there are enemy units.' — " +
    "822.1.b (Ambush Reaction), 822.1.d (card text expands Ambush to enemy units; data-side " +
    "ambushScope, keywords.ts:271-280), 813.3.a (location restriction).",
  resolve: () => {},
};

// ─── Lost to the Sands (Spell) ──────────────────────────────

export const LOST_TO_THE_SANDS_ENTITY_ID = "Lost to the Sands::Spell";
/** Printed "Deal 4 to a unit at a battlefield." */
export const LOST_TO_THE_SANDS_DAMAGE = 4;

/** "a unit at a battlefield" (355.9): a face-up Unit on a Battlefield (not Base, not Hidden). */
const battlefieldUnitTarget: TargetSpec = {
  description: "a unit at a battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => {
    const unit = findUnit(state, instanceId);
    return unit !== undefined && isUnitInstance(unit) && unit.zone === "battlefield" && !unit.hidden;
  },
};

/** "a gear" (355.9): a Gear on the Board (Base or Battlefield, incl. Deploy Gear). */
const boardGearTarget: TargetSpec = {
  description: "a gear",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => isFaceUpGear(findBoardCard(state, instanceId)),
};

/**
 * Action Spell, 3 Energy + 1 Fury. Printed: "Choose one — Deal 4 to a unit at a battlefield. / Kill a gear."
 *
 * 403.2: the mode is chosen when the spell is played (`chosenMode`, CardMode list). Each mode carries
 * its own target group (355.8 / 355.9). Damage: 418.6 (Deal, source = the spell), 428 / Lethal in
 * Cleanup. Kill: 428.2 (killGear → Trash, 148.1.a.4). A target that has left its zone at resolution is
 * Ignored (359.3.e.5), never redirected.
 */
export const LostToTheSands: CardDefinition = {
  entityId: LOST_TO_THE_SANDS_ENTITY_ID,
  name: "Lost to the Sands",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 3, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requires: ["targeting", "power-payment", "damage", "kill"],
  supportNotes: [],
  ruleBasis:
    "RAD-013/167 official face: '[Action] Choose one — Deal 4 to a unit at a battlefield. / Kill a gear.' — 159.2.a / 347.1 (Action), 403.2 (mode chosen " +
    "at play), 355.8 / 355.9 (per-mode targets), 418.6 (Deal 4 from the spell), 428.2 (Kill), 148.1.a.4 " +
    "(Gear to Trash), 359.3.e.5 (target no longer legal → Ignored), 131.2 (3 Energy + 1 Fury).",
  resolve: () => {
    throw new Error("Lost to the Sands resolves through its chosen mode (403.2); no mode was dispatched");
  },
  modes: [
    {
      id: "damage",
      targets: [battlefieldUnitTarget],
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const unit = targetId === undefined ? undefined : findUnit(ctx.state, targetId);
        if (unit === undefined || unit.zone !== "battlefield" || unit.hidden) {
          ctx.log("Lost to the Sands (damage): target is no longer a unit at a battlefield — Ignored (359.3.e.5)");
          return;
        }
        dealDamage(ctx.state, {
          sourceObjectId: ctx.item.instanceId,
          sourceType: "spell",
          responsiblePlayerId: ctx.item.controllerId,
          targetUnitId: unit.instanceId,
          baseAmount: LOST_TO_THE_SANDS_DAMAGE,
          damageProperties: {},
          originatingEffectId: ctx.item.entityId,
        });
        ctx.log(`Lost to the Sands: dealt ${LOST_TO_THE_SANDS_DAMAGE} to ${unit.instanceId} (418.6)`);
      },
    },
    {
      id: "kill",
      targets: [boardGearTarget],
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const gear = targetId === undefined ? undefined : findBoardCard(ctx.state, targetId);
        if (!isFaceUpGear(gear)) {
          ctx.log("Lost to the Sands (kill): target is no longer a gear on the Board — Ignored (359.3.e.5)");
          return;
        }
        killGear(ctx.state, gear, "effect-kill");
        ctx.log(`Lost to the Sands: killed gear ${gear.instanceId} (428.2)`);
      },
    },
  ] satisfies CardMode[],
};

// ─── Registration ──────────────────────────────────────────

export const PROD_W3_DEFINITIONS: readonly CardDefinition[] = Object.freeze([
  EclipseHerald,
  LeonaRadiantDawn,
  PykeReturned,
  RengarTrophyHunter,
  LostToTheSands,
]);

/** Idempotent global registration. */
export function registerProdW3All(): void {
  for (const def of PROD_W3_DEFINITIONS) {
    if (hasCardDefinition(def.entityId)) continue;
    registerCard(def);
  }
}
