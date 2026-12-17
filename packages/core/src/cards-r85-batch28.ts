/**
 *
 * PURE module: importing it registers nothing. `cards-real.ts` calls
 * `registerR85Batch28All()` next to the batch 17–27 calls.
 *
 *   Mister Root            unl-127-219  Unit 2/1 Chaos, [Accelerate]
 *   Ruthless Strike        ven-008-166  Spell 3 Fury, [Action]
 *   Vi Hotheaded           unl-030-219  Unit 4/3 Fury, [Deflect]
 *   Get Excited!           ogn-008-298  Spell 2 + 1 Fury, [Action]
 *   Irresistible Faefolk   unl-112-219  Unit 2/1 Body
 *   Sneaky Deckhand        ogn-176-298  Unit 3/2 Chaos
 *   Overzealous Fan        sfd-128-221  Unit 2/2 Chaos
 *   Sky Splitter           ogn-014-298  Spell 8 + 1 Fury, [Action]
 *   Crescent Strike        unl-072-219  Spell 3 + 1 Mind, [Action]
 *   Abandon                unl-131-219  Spell 2 Chaos, [Reaction], [Predict]
 *
 * Small additive engine seams used here (all documented at their call sites):
 *  - `costReductionByHighestFriendlyMight` on CardDefinition, read by
 *    cost-modification.ts::costReductionFor (Sky Splitter).
 *  - `playableToOpenBattlefield` on CardDefinition, read by
 *    actions.ts::canPlayUnitToBattlefield (Sneaky Deckhand).
 *  - `costWithinInstruction: { kind: "killSelf" }` (Overzealous Fan).
 *  - `counterChainItem(..., "hand")` for "return it to its owner's hand
 *    instead of putting it in their trash" (Abandon).
 *  - A spell's paid optional discard cost is recorded on its CardInstance
 *    (`paidDiscardCost`) by applyPlaySpell (Ruthless Strike).
 *
 * Status: 10 FULL.
 */
import { isBattlefieldIndex } from "./battlefield-slot.js";
import { predictInstruction, spellInstructions } from "./spell-instructions.js";
import type {
  CardDefinition,
  ResolveContext,
  TargetSpec,
  TriggerTargetSpec,
} from "./carddefs.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { resolveBoardSourceUnit } from "./board-target.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { registerAccelerateCost } from "./accelerate.js";
import { isAccelerateCard } from "./accelerate.js";
import { beginDiscard, DiscardPauseSignal } from "./discard.js";
import {
  addXpEffect,
  counterChainItem,
  dealDamage,
  effectiveMight,
  findUnit,
  modifyMight,
  moveUnitByEffect,
} from "./effects.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared helpers ─────────────────────────────────────────

/** A non-hidden Unit on the Board (Base or Battlefield) — 355.9.a.1. */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/** "a unit at a battlefield" — either controller (355.9.a.1). */
const unitAtBattlefield: TargetSpec = {
  description: "a unit at a battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.zone === "battlefield";
  },
};

/** "an enemy unit at a battlefield" — 355.9.a.1 / 740.1.b. */
const enemyUnitAtBattlefield: TargetSpec = {
  description: "an enemy unit at a battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return (
      unit !== undefined &&
      unit.zone === "battlefield" &&
      unit.controllerId !== controllerId
    );
  },
};

/** "an enemy unit" on the Board — 355.9 / 740.1.b. */
const enemyBoardUnit: TriggerTargetSpec = {
  targetKind: "object",
  description: "an enemy unit",
  countMin: 1,
  countMax: 1,
  sourceZones: ["board"],
  cardTypes: ["Unit"],
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId !== controllerId;
  },
};

/** "an attacking unit" at the source's Battlefield (383.4.e / 464.2.c.3). */
const attackingUnitHere: TriggerTargetSpec = {
  targetKind: "object",
  description: "an attacking unit here",
  countMin: 1,
  countMax: 1,
  cardTypes: ["Unit"],
  scopeToSourceBattlefield: true,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return (
      unit !== undefined &&
      unit.zone === "battlefield" &&
      unit.controllerId !== controllerId
    );
  },
};

// ─── 1. Mister Root (unl-127-219) ──────────────────────────

export const MISTER_ROOT_ENTITY_ID = "Mister Root::Unit";

/**
 * 树精先生 — Unit, 2 Energy (Chaos), Might 1.
 *   "[Accelerate] … When I move to a battlefield, gain 2 XP."
 *
 * 383.1 (Move event), 805.1/805.2 (Accelerate is the optional additional
 * cost paid at play), 824.1 (gain XP).
 */
export const MisterRoot: CardDefinition = {
  entityId: MISTER_ROOT_ENTITY_ID,
  name: "Mister Root",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["accelerate", "power-payment", "triggered-ability", "xp"],
  supportNotes: [],
  ruleBasis:
    "unl-127-219; '[Accelerate] … When I move to a battlefield, gain 2 XP.' — " +
    "383.1 (moved), 805.1/805.2 (Accelerate optional additional cost), 824.1 " +
    "(gain XP).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "movedToBattlefield",
      ruleBasis:
        "unl-127-219 — 'When I move to a battlefield, gain 2 XP.' (383.1, 824.1)",
      resolve: (ctx: ResolveContext) => {
        addXpEffect(ctx.state, ctx.item.controllerId, 2);
        ctx.log(
          `Mister Root: moved to a battlefield — controller ${ctx.item.controllerId} gains 2 XP (824.1)`,
        );
      },
    },
  ],
};

// ─── 2. Ruthless Strike (ven-008-166) ──────────────────────

export const RUTHLESS_STRIKE_ENTITY_ID = "Ruthless Strike::Spell";

/** Printed "Deal 3" / "deal 5 instead if the additional discard was paid". */
export const RUTHLESS_STRIKE_BASE_DAMAGE = 3;
export const RUTHLESS_STRIKE_PAID_DAMAGE = 5;

/**
 * 无情打击 — Spell, 3 Energy (Fury), [Action].
 *   "As an additional cost to play this, you may discard 1.
 *    Deal 3 to a unit at a battlefield. If you paid the additional cost, deal
 *    5 to it instead."
 *
 * 131.2/356.1: the optional discard is part of the total cost, answered at the
 * existing play-time pause (`cost.discardCost`). The spell card records the
 * paid fact (`paidDiscardCost`, 383.2.a.1) so this Effect reads exactly what
 * was paid. 418.6: the spell is the source and its controller is responsible.
 */
export const RuthlessStrike: CardDefinition = {
  entityId: RUTHLESS_STRIKE_ENTITY_ID,
  name: "Ruthless Strike",
  cardType: "Spell",
  timing: ["action"],
  cost: {
    energy: 3,
    powerAmount: 0,
    powerDomain: "Fury",
    discardCost: { count: 1, optional: true },
  },
  targets: [unitAtBattlefield],
  requires: ["discard-cost", "targeting", "damage", "deal-action", "action-timing"],
  supportNotes: [],
  ruleBasis:
    "ven-008-166; '[Action] As an additional cost to play this, you may discard " +
    "1. Deal 3 to a unit at a battlefield. If you paid the additional cost, " +
    "deal 5 to it instead.' — 131.2/356.1 (additional cost before finalization), " +
    "423.2.a/422.3 (optional discard), 383.2.a.1 ('if you paid'), 355.9 " +
    "(unit at a battlefield), 418.6 (damage source).",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
    if (target === undefined || target.zone !== "battlefield") {
      ctx.log(
        "Ruthless Strike: target unit mistargeted — damage ignored (359.3.e.5)",
      );
      return;
    }
    const paid = ctx.item.card?.paidDiscardCost === true;
    const amount = paid ? RUTHLESS_STRIKE_PAID_DAMAGE : RUTHLESS_STRIKE_BASE_DAMAGE;
    dealDamage(ctx.state, {
      sourceObjectId: ctx.item.instanceId,
      sourceType: "spell",
      responsiblePlayerId: ctx.item.controllerId,
      targetUnitId: target.instanceId,
      baseAmount: amount,
      damageProperties: {},
      originatingEffectId: RUTHLESS_STRIKE_ENTITY_ID,
    });
    ctx.log(
      `Ruthless Strike: ${paid ? "paid the additional discard" : "did not pay the additional discard"} — dealt ${amount} to ${target.instanceId} (418.6)`,
    );
  },
};

// ─── 3. Vi Hotheaded (unl-030-219) ─────────────────────────

export const VI_HOTHEADED_ENTITY_ID = "Vi Hotheaded::Unit";

/**
 * 蔚 — Unit, 4 Energy (Fury), Might 3, [Deflect].
 *   "[2][Fury]: Double my Might this turn."
 *
 * 377.1/377.3 (activated ability), 163.1/163.2 (Energy + Fury Power), 479.4
 * (double Might), 317.2.c ("this turn"). Deflect is read from the printed
 * keyword list by deflect.ts (809.1).
 */
export const ViHotheaded: CardDefinition = {
  entityId: VI_HOTHEADED_ENTITY_ID,
  name: "Vi - Hotheaded",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["deflect", "activated-ability", "power-payment", "temporary-modifier"],
  supportNotes: [],
  ruleBasis:
    "unl-030-219; '[Deflect] [2][Fury]: Double my Might this turn.' — 809.1 " +
    "(Deflect), 377.1/377.3 (activated ability), 163.1/163.2 (cost), 479.4 " +
    "(double Might), 317.2.c ('this turn').",
  resolve: () => {},
};

// ─── 4. Get Excited! (ogn-008-298) ─────────────────────────

export const GET_EXCITED_ENTITY_ID = "Get Excited::Spell";

/**
 * 兴奋起来！ — Spell, 2 Energy + 1 Fury Power, [Action].
 *   "Discard 1. Deal its Energy cost as damage to a unit at a battlefield.
 *    (Ignore its Power cost.)"
 *
 * 423.1.a (discard pause), 423.4 (empty hand negates), 206.1 (printed Energy
 * cost of the discarded card), 355.9 (unit at a battlefield), 418.6 (damage
 * source). The discarded card is read from the Trash by the instance ids the
 * pause recorded (`discardPicked`).
 */
export const GetExcited: CardDefinition = {
  entityId: GET_EXCITED_ENTITY_ID,
  name: "Get Excited!",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 2, powerAmount: 1, powerDomain: "Fury" },
  targets: [unitAtBattlefield],
  requires: ["discard", "targeting", "damage", "deal-action", "action-timing"],
  supportNotes: [],
  ruleBasis:
    "ogn-008-298; '[Action] Discard 1. Deal its Energy cost as damage to a unit " +
    "at a battlefield. (Ignore its Power cost.)' — 423.1.a (discard pause), " +
    "423.4 (empty hand negates), 206.1 (printed Energy cost), 355.9 (unit " +
    "target), 418.6 (damage source).",
  resolve: (ctx: ResolveContext) => {
    const item = ctx.item;
    if (item.discardAnswered !== true) {
      if (beginDiscard(ctx.state, item.chainItemId, item.controllerId, 1)) {
        ctx.log(
          `Get Excited!: player ${item.controllerId} must discard 1 before the damage (423.1.a)`,
        );
        throw new DiscardPauseSignal();
      }
      ctx.log("Get Excited!: empty hand — the discard instruction is negated (423.4)");
      return;
    }
    const discardedId = item.discardPicked?.[0];
    const discarded =
      discardedId === undefined
        ? undefined
        : ctx.state.players[item.controllerId].trash.find(
            (card) => card.instanceId === discardedId,
          );
    if (discarded === undefined) {
      ctx.log(
        "Get Excited!: no discarded card could be identified — no damage (055)",
      );
      return;
    }
    const targetId = item.targetInstanceIds[0];
    const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
    if (target === undefined || target.zone !== "battlefield") {
      ctx.log(
        "Get Excited!: target unit mistargeted — damage ignored (359.3.e.5)",
      );
      return;
    }
    const amount = discarded.energy ?? 0;
    if (amount <= 0) {
      ctx.log(
        `Get Excited!: discarded card ${discarded.instanceId} has no printed Energy cost — no damage (206.1)`,
      );
      return;
    }
    dealDamage(ctx.state, {
      sourceObjectId: item.instanceId,
      sourceType: "spell",
      responsiblePlayerId: item.controllerId,
      targetUnitId: target.instanceId,
      baseAmount: amount,
      damageProperties: {},
      originatingEffectId: GET_EXCITED_ENTITY_ID,
    });
    ctx.log(
      `Get Excited!: discarded ${discarded.instanceId} (Energy ${amount}) — dealt ${amount} to ${target.instanceId} (206.1 / 418.6)`,
    );
  },
};

// ─── 5. Irresistible Faefolk (unl-112-219) ─────────────────

export const IRRESISTIBLE_FAEFOLK_ENTITY_ID = "Irresistible Faefolk::Unit";

/**
 * 无法抗拒的妖精 — Unit, 2 Energy (Body), Might 1.
 *   "When I move to a battlefield, you may move an enemy unit to that
 *    battlefield."
 *
 * 383.1 (Move), 403.1 ("you may"), 403.2 (one enemy unit target), 355.4
 * (effect Move; the destination is the Battlefield the source just moved to).
 */
export const IrresistibleFaefolk: CardDefinition = {
  entityId: IRRESISTIBLE_FAEFOLK_ENTITY_ID,
  name: "Irresistible Faefolk",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "targeting", "move", "forced-move"],
  supportNotes: [],
  ruleBasis:
    "unl-112-219; 'When I move to a battlefield, you may move an enemy unit to " +
    "that battlefield.' — 383.1 (moved), 403.1 ('you may'), 403.2 (enemy unit " +
    "target), 355.4 (effect Move).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "movedToBattlefield",
      optional: true,
      targets: [enemyBoardUnit],
      ruleBasis:
        "unl-112-219 — 'When I move to a battlefield, you may move an enemy unit " +
        "to that battlefield.' (383.1, 403.1, 403.2, 355.4)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
        const source = findUnit(ctx.state, ctx.item.instanceId);
        const destination = ctx.item.triggerEventBattlefieldIndex ??
          (source?.zone === "battlefield" ? source.battlefieldIndex : undefined);
        if (
          target === undefined ||
          (!isBattlefieldIndex(ctx.state, destination))
        ) {
          ctx.log(
            "Irresistible Faefolk: target left the Board or the triggering destination is unknown — Move ignored (359.3.e.5 / 055)",
          );
          return;
        }
        if (target.zone === "battlefield" && target.battlefieldIndex === destination) {
          ctx.log(
            `Irresistible Faefolk: ${target.instanceId} is already at battlefield ${destination} — no Move (355.4.a)`,
          );
          return;
        }
        moveUnitByEffect(ctx.state, target.instanceId, destination, "effectMove");
        ctx.log(
          `Irresistible Faefolk: moved ${target.instanceId} to battlefield ${destination} (355.4)`,
        );
      },
    },
  ],
};

// ─── 6. Sneaky Deckhand (ogn-176-298) ──────────────────────

export const SNEAKY_DECKHAND_ENTITY_ID = "Sneaky Deckhand::Unit";

/**
 * 鬼祟水手 — Unit, 3 Energy (Chaos), Might 2.
 *   "You may play me to an open battlefield."
 *
 * 355.2.b: an effect-granted play location, read by
 * actions.ts::canPlayUnitToBattlefield. An open Battlefield has no Units and no
 * controller (the engine's own definition of the printed term).
 */
export const SneakyDeckhand: CardDefinition = {
  entityId: SNEAKY_DECKHAND_ENTITY_ID,
  name: "Sneaky Deckhand",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["play-location"],
  supportNotes: [],
  playableToOpenBattlefield: true,
  ruleBasis:
    "ogn-176-298; 'You may play me to an open battlefield.' — 355.2.b " +
    "(effect-granted play location); an open Battlefield has no Units and no " +
    "controller.",
  resolve: () => {},
};

// ─── 7. Overzealous Fan (sfd-128-221) ──────────────────────

export const OVERZEALOUS_FAN_ENTITY_ID = "Overzealous Fan::Unit";

/**
 * 狂热粉丝 — Unit, 2 Energy (Chaos), Might 2.
 *   "When I defend, you may kill me to move an attacking unit to its base."
 *
 * 383.4.e (defend trigger), 403.1 ("you may"), 403.1.b.1 (cost within the
 * instruction), 428.1 (kill me), 403.2 (one attacking unit here), 355.4 (effect
 * Move to Base).
 */
export const OverzealousFan: CardDefinition = {
  entityId: OVERZEALOUS_FAN_ENTITY_ID,
  name: "Overzealous Fan",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "targeting", "move", "forced-move", "kill"],
  supportNotes: [],
  ruleBasis:
    "sfd-128-221; 'When I defend, you may kill me to move an attacking unit to " +
    "its base.' — 383.4.e (defend), 403.1 ('you may'), 403.1.b.1 (cost within " +
    "the instruction), 428.1 (Kill), 403.2 (attacking unit here), 355.4 " +
    "(effect Move to Base).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "defend",
      optional: true,
      costWithinInstruction: { kind: "killSelf" },
      targets: [attackingUnitHere],
      ruleBasis:
        "sfd-128-221 — 'When I defend, you may kill me to move an attacking " +
        "unit to its base.' (383.4.e, 403.1, 403.1.b.1, 428.1, 403.2, 355.4)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
        if (target === undefined || target.zone !== "battlefield") {
          ctx.log(
            "Overzealous Fan: attacking-unit target left the Board — Move ignored (359.3.e.5)",
          );
          return;
        }
        moveUnitByEffect(ctx.state, target.instanceId, "base", "effectMove");
        ctx.log(
          `Overzealous Fan: killed itself — moved ${target.instanceId} to its base (355.4)`,
        );
      },
    },
  ],
};

// ─── 8. Sky Splitter (ogn-014-298) ─────────────────────────

export const SKY_SPLITTER_ENTITY_ID = "Sky Splitter::Spell";
export const SKY_SPLITTER_DAMAGE = 5;

/**
 * 裂空者 — Spell, 8 Energy + 1 Fury Power, [Action].
 *   "This spell's Energy cost is reduced by the highest Might among units you
 *    control. Deal 5 to a unit at a battlefield."
 *
 * 356.4.c.1 (Energy only), 131.2.a (clamp at zero), 143.2 (current effective
 * Might), 355.9 (unit target), 418.6 (damage source). The reduction is read
 * live through cost-modification.ts::costReductionFor by enumeration,
 * validation and payment.
 */
export const SkySplitter: CardDefinition = {
  entityId: SKY_SPLITTER_ENTITY_ID,
  name: "Sky Splitter",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 8, powerAmount: 1, powerDomain: "Fury" },
  targets: [unitAtBattlefield],
  requires: ["cost-modification", "targeting", "damage", "deal-action", "action-timing"],
  supportNotes: [],
  costReductionByHighestFriendlyMight: true,
  ruleBasis:
    "ogn-014-298; '[Action] This spell's Energy cost is reduced by the highest " +
    "Might among units you control. Deal 5 to a unit at a battlefield.' — " +
    "356.4.c.1 (Energy-only reduction), 131.2.a (clamp at zero), 143.2 (current " +
    "Might), 355.9 (unit target), 418.6 (damage source).",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
    if (target === undefined || target.zone !== "battlefield") {
      ctx.log(
        "Sky Splitter: target unit mistargeted — damage ignored (359.3.e.5)",
      );
      return;
    }
    dealDamage(ctx.state, {
      sourceObjectId: ctx.item.instanceId,
      sourceType: "spell",
      responsiblePlayerId: ctx.item.controllerId,
      targetUnitId: target.instanceId,
      baseAmount: SKY_SPLITTER_DAMAGE,
      damageProperties: {},
      originatingEffectId: SKY_SPLITTER_ENTITY_ID,
    });
    ctx.log(
      `Sky Splitter: dealt ${SKY_SPLITTER_DAMAGE} to ${target.instanceId} (418.6)`,
    );
  },
};

// ─── 9. Crescent Strike (unl-072-219) ──────────────────────

export const CRESCENT_STRIKE_ENTITY_ID = "Crescent Strike::Spell";
export const CRESCENT_STRIKE_PRIMARY_DAMAGE = 4;
export const CRESCENT_STRIKE_SPLASH_DAMAGE = 1;

/**
 * 新月打击 — Spell, 3 Energy + 1 Mind Power, [Action].
 *   "Choose a battlefield and an enemy unit there. Deal 4 to that unit and 1
 *    to each other enemy unit there."
 *
 * 355.10.d (Battlefield Location choice), 355.9 (enemy unit target), 355.10.b
 * ("there" couples the target to the chosen Battlefield), 418.6 (damage
 * source). The target/Battlefield pair is validated by
 * actions.ts::isValidBattlefieldChoice before the play is legal.
 */
export const CrescentStrike: CardDefinition & {
  battlefieldChoiceSpec: {
    isValid: (
      state: GameState,
      battlefieldIndex: number,
      controllerId: PlayerId,
    ) => boolean;
    isValidWithTargets: (
      state: GameState,
      battlefieldIndex: number,
      controllerId: PlayerId,
      targets: readonly string[],
    ) => boolean;
  };
} = {
  entityId: CRESCENT_STRIKE_ENTITY_ID,
  name: "Crescent Strike",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 3, powerAmount: 1, powerDomain: "Mind" },
  targets: [enemyUnitAtBattlefield],
  requiresBattlefieldChoice: true,
  battlefieldChoiceSpec: {
    isValid: (state, battlefieldIndex, controllerId) =>
      state.battlefields[battlefieldIndex]?.units.some(
        (unit) =>
          isUnitInstance(unit) &&
          !unit.hidden &&
          unit.controllerId !== controllerId,
      ) === true,
    isValidWithTargets: (state, battlefieldIndex, controllerId, targets) => {
      const targetId = targets[0];
      if (targetId === undefined) return false;
      const target = boardUnit(state, targetId);
      return (
        target !== undefined &&
        target.zone === "battlefield" &&
        target.battlefieldIndex === battlefieldIndex &&
        target.controllerId !== controllerId
      );
    },
  },
  requires: [
    "targeting",
    "battlefield-choice",
    "damage",
    "deal-action",
    "action-timing",
  ],
  supportNotes: [],
  ruleBasis:
    "unl-072-219; '[Action] Choose a battlefield and an enemy unit there. Deal " +
    "4 to that unit and 1 to each other enemy unit there.' — 355.10.d " +
    "(Battlefield Location choice), 355.9/740.1.b (enemy unit target), " +
    "355.10.b ('there'), 418.6 (damage source).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const chosen = item.battlefieldChoice;
    if (!isBattlefieldIndex(ctx.state, chosen)) {
      ctx.log(
        `Crescent Strike: no valid battlefield choice (${String(chosen)}) — no damage (355.10.d)`,
      );
      return;
    }
    const targetId = item.targetInstanceIds[0];
    const target = targetId === undefined ? undefined : boardUnit(state, targetId);
    if (
      target === undefined ||
      target.zone !== "battlefield" ||
      target.battlefieldIndex !== chosen ||
      target.controllerId === item.controllerId
    ) {
      ctx.log(
        `Crescent Strike: target ${String(targetId)} is not an enemy unit at battlefield ${chosen} — no damage (355.10.b / 359.3.e.5)`,
      );
      return;
    }
    const battlefield = state.battlefields[chosen]!;
    const otherEnemies = battlefield.units
      .filter(
        (unit) =>
          unit.instanceId !== target.instanceId &&
          isUnitInstance(unit) &&
          !unit.hidden &&
          unit.controllerId !== item.controllerId,
      )
      .map((unit) => unit.instanceId);

    dealDamage(state, {
      sourceObjectId: item.instanceId,
      sourceType: "spell",
      responsiblePlayerId: item.controllerId,
      targetUnitId: target.instanceId,
      baseAmount: CRESCENT_STRIKE_PRIMARY_DAMAGE,
      damageProperties: {},
      originatingEffectId: CRESCENT_STRIKE_ENTITY_ID,
    });
    for (const enemyId of otherEnemies) {
      dealDamage(state, {
        sourceObjectId: item.instanceId,
        sourceType: "spell",
        responsiblePlayerId: item.controllerId,
        targetUnitId: enemyId,
        baseAmount: CRESCENT_STRIKE_SPLASH_DAMAGE,
        damageProperties: {},
        originatingEffectId: CRESCENT_STRIKE_ENTITY_ID,
      });
    }
    ctx.log(
      `Crescent Strike: dealt ${CRESCENT_STRIKE_PRIMARY_DAMAGE} to ${target.instanceId} and ${CRESCENT_STRIKE_SPLASH_DAMAGE} to ${otherEnemies.length} other enemy unit(s) at battlefield ${chosen} (418.6)`,
    );
  },
};

// ─── 10. Abandon (unl-131-219) ─────────────────────────────

export const ABANDON_ENTITY_ID = "Abandon::Spell";

/**
 * 抛弃 — Spell, 2 Energy (Chaos), [Reaction], [Predict].
 *   "Counter a spell. Return it to its owner's hand instead of putting it in
 *    their trash. [Predict]."
 *
 * 159.2.b (Reaction), 426.1/426.1.a (Counter), 426.3 (chain target), 359.3.d
 * (countered card's destination: owner's hand instead of Trash), 436.1.a
 * (Predict).
 */
export const Abandon: CardDefinition = {
  entityId: ABANDON_ENTITY_ID,
  name: "Abandon",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requiresChainTarget: true,
  chainTargetCountMin: 1,
  chainTargetCountMax: 1,
  validateChainTarget: (_state, targetItem) => {
    // "Counter a spell" — an ability is not a spell, and a countered item is no
    // longer a legal target (426.1.a).
    return targetItem.itemType === "spell" && targetItem.status !== "countered";
  },
  requires: ["reaction", "counter", "chain-target", "predict"],
  supportNotes: [],
  ruleBasis:
    "unl-131-219; '[Reaction] Counter a spell. Return it to its owner's hand " +
    "instead of putting it in their trash. [Predict].' — 159.2.b (Reaction), " +
    "426.1/426.1.a (Counter), 426.3 (chain target), 359.3.d (owner's hand " +
    "destination), 436.1.a (Predict).",
  ...spellInstructions(
    ctx => {
      const targetChainItemId = ctx.item.targetChainItemIds[0];
      if (targetChainItemId === undefined) {
        ctx.log("Abandon: no chain target — counter skipped (426.3)");
        return;
      }
      const ok = counterChainItem(
        ctx.state,
        targetChainItemId,
        ctx.item.chainItemId,
        ctx.item.entityId,
        ctx.item.controllerId,
        "hand",
      );
      ctx.log(
        ok
          ? `Abandon: countered chain item ${targetChainItemId} and returned it to its owner's hand (426.1 / 359.3.d)`
          : `Abandon: chain target ${targetChainItemId} already countered or not found — no-op (426.1.a)`,
      );
    },
    predictInstruction("Abandon", 1),
  ),
};

// ─── Batch 28 list / registration ──────────────────────────

export const R85_BATCH28_GLOBAL_DEFINITIONS: readonly CardDefinition[] = [
  MisterRoot,
  RuthlessStrike,
  ViHotheaded,
  GetExcited,
  IrresistibleFaefolk,
  SneakyDeckhand,
  OverzealousFan,
  SkySplitter,
  CrescentStrike,
  Abandon,
];

/** Idempotent global registration. */
export function registerR85Batch28GlobalDefinitions(): void {
  for (const def of R85_BATCH28_GLOBAL_DEFINITIONS) {
    if (hasCardDefinition(def.entityId)) continue;
    registerCard(def);
  }
}

/** Idempotent activated-ability registration (Vi Hotheaded). */
export function registerR85Batch28Activated(): void {
  if (activatedAbilitiesOf(VI_HOTHEADED_ENTITY_ID).length > 0) return;
  registerActivatedAbilities(VI_HOTHEADED_ENTITY_ID, [
    {
      costEnergy: 2,
      costPower: { amount: 1, domain: "Fury" },
      effectText: "[2][Fury]: Double my Might this turn.",
      snapshotSourceObject: true,
      resolve: (ctx) => {
        const unit = resolveBoardSourceUnit(ctx.state, ctx.instanceId, ctx.sourceObjectKey);
        if (unit === undefined) {
          ctx.log("Vi - Hotheaded: left the Board — double Might ignored (359.3.e.5)");
          return;
        }
        const amount = effectiveMight(ctx.state, unit);
        modifyMight(
          ctx.state,
          unit.instanceId,
          amount,
          "untilEndOfTurn",
          VI_HOTHEADED_ENTITY_ID,
          ctx.instanceId,
        );
        ctx.log(
          `Vi - Hotheaded: Might doubles by +${amount} this turn (479.4)`,
        );
      },
    },
  ]);
}

/** Idempotent [Accelerate] cost registration (Mister Root). */
export function registerR85Batch28Accelerate(): void {
  if (isAccelerateCard(MISTER_ROOT_ENTITY_ID)) return;
  registerAccelerateCost(MISTER_ROOT_ENTITY_ID, { energy: 1, powerDomain: "Chaos" });
}

/** Everything this batch registers, in one call. */
export function registerR85Batch28All(): void {
  registerR85Batch28GlobalDefinitions();
  registerR85Batch28Accelerate();
  registerR85Batch28Activated();
}
