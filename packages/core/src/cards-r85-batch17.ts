/**
 *
 * PURE module: it registers nothing on import. The six legacy cards enter the
 * global registry through `registerR85Batch17GlobalDefinitions()` (called by
 * `cards-real.ts`); the four RAD cards are appended to the RAD opt-in list in
 * `cards-rad.ts`.
 *
 * Official text is read from the pinned data files, never from the brief:
 *
 * Two brief divergences are recorded rather than followed:
 *  - K'Sante was given the RAD collector number rad-045-167, but that entity
 *    is the already-registered "K'Sante::Unit" (Calm, 4 Energy + 1 Power,
 *    attack/defend double-Shield). The printed "[Accelerate] [Shield 2] When I
 *    hold, channel 1 rune" card is rad-086-167, "K'Sante, Courageous::Unit"
 *    (Body, 5 Energy). That is the definition implemented here.
 *  - "Garen Rugged" is the rules entity "Garen Rugged::Unit" (OGS-007/024),
 *    not a card named "Garen" with a subtitle in the entity key.
 */

import { predictInstruction, spellInstructions } from "./spell-instructions.js";
import type {
  CardDefinition,
  ResolveContext,
  TargetSpec,
  TriggerTargetSpec,
} from "./carddefs.js";
import { getCardDefinition, hasCardDefinition, registerCard } from "./carddefs.js";
import {
  effectiveMight,
  findUnit,
  grantAssault,
  modifyMight,
  moveUnitByEffect,
} from "./effects.js";
import { playGearToken } from "./actions.js";
import { channelRunes, recycleAllRunes } from "./resources.js";
import { findBoardCard, killGear } from "./gear.js";
import { isShieldUnit, registerShieldValue } from "./shield.js";
import { isAccelerateCard, registerAccelerateCost } from "./accelerate.js";
import { END_OF_TURN_TRIGGER_WHEN } from "./triggers.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { isFaceUpGear, isUnitInstance } from "./unit-type.js";

// 鈹€鈹€鈹€ Shared helpers 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

/** A face-up Unit on the Board (Base or Battlefield) 鈥?355.9.a.1. */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/** "a unit" 鈥?either player's Board Unit. */
const anyBoardUnit: TargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

/** "a unit" in trigger shape. */
const anyBoardUnitTrigger: TriggerTargetSpec = {
  targetKind: "object",
  description: "a unit",
  countMin: 1,
  countMax: 1,
  sourceZones: ["board"],
  cardTypes: ["Unit"],
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

// 鈹€鈹€鈹€ 1. Garen Rugged (ogs-007-024) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

export const GAREN_RUGGED_ENTITY_ID = "Garen Rugged::Unit";
export const GAREN_RUGGED_SHIELD = 2;
export const GAREN_RUGGED_ASSAULT = 2;

/**
 * Unit, 6 Energy + 1 Body Power, Might 5, [Assault 2], [Shield 2].
 *
 * Both keywords are passive and carried by the CardInstance's denormalized
 * keyword list (CardLookup). [Assault 2] is summed by effects.assaultValue;
 * [Shield 2] is the printed registry value (814.1.b.2), registered with the
 * global batch registration.
 */
export const GarenRugged: CardDefinition = {
  entityId: GAREN_RUGGED_ENTITY_ID,
  name: "Garen Rugged",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  requires: ["assault", "shield"],
  supportNotes: [],
  ruleBasis:
    "ogs-007-024; '[Assault 2], [Shield 2]' 鈥?807.1.b/807.2 (printed Assault " +
    "Value), 814.1.b.2/814.1.c ([Shield 2] while a defender); both keywords are " +
    "carried by CardLookup, the Shield value by shield.ts.",
  resolve: () => {},
};

// 鈹€鈹€鈹€ 2. Jagged Cutlass (ven-073-166) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

export const JAGGED_CUTLASS_ENTITY_ID = "Jagged Cutlass::Gear";
export const JAGGED_CUTLASS_MIGHT_BONUS = 2;

/**
 * Gear, 3 Energy, Might Bonus 2, Equip :rb_rune_body: = 0 Energy + 1 Body Power
 * (BATCH-7A fix: was mis-pinned as 1 Energy + 0 Power). Printed text is only the
 * Equip keyword: "Equip [Body] ([Body]: Attach this to a unit you control.)".
 */
export const JaggedCutlass: CardDefinition = {
  entityId: JAGGED_CUTLASS_ENTITY_ID,
  name: "Jagged Cutlass",
  preventsEnemyEffectMovesOfBearer: true,
  cardType: "Gear",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Body" },
  gear: {
    mightBonus: JAGGED_CUTLASS_MIGHT_BONUS,
    equipCost: { energy: 0, powerAmount: 1, powerDomain: "Body" },
    equippable: true,
  },
  targets: [],
  requires: ["gear", "equip-attach", "gear-attach"],
  supportNotes: [],
  ruleBasis:
    "ven-073-166; 'Equip [Body]' 鈥?818.1.c.2 (Equip), 137/150.2/435.1.d " +
    "(Might Bonus while attached), 434/435 (Attach/Detach).",
  resolve: () => {},
};

// 鈹€鈹€鈹€ 3. Brawl (rad-004-167) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

export const BRAWL_ENTITY_ID = "Brawl::Spell";

/**
 * Spell, [Action], 3 Energy + 1 Chaos Power. Printed:
 *   "[Action] Give a unit [Assault] this turn equal to its Might."
 *
 * 807.2/807.3: the Assault Value is a characteristic read at resolution; the
 * granted amount is the target's effective Might at that moment. "This turn"
 * is the untilEndOfTurn modifier duration (317.2.c).
 */
export const Brawl: CardDefinition = {
  entityId: BRAWL_ENTITY_ID,
  name: "Brawl",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 3, powerAmount: 1, powerDomain: "Fury" },
  targets: [anyBoardUnit],
  requires: ["targeting", "action-timing", "assault", "temporary-modifier", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "rad-004-167; '[Action] Give a unit [Assault] this turn equal to its Might.' " +
    "鈥?310.1.a (Action), 355.9/359.3.e.5 (target), 807.2/807.3 (Assault Value " +
    "is a characteristic summed into Might only while attacking), 143.2.c/" +
    "317.2.c (this turn).",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
    if (target === undefined) {
      ctx.log("Brawl: target mistargeted 鈥?Assault instruction ignored (359.3.e.5)");
      return;
    }
    const amount = effectiveMight(ctx.state, target);
    if (amount < 1) {
      ctx.log("Brawl: target's Might is 0 鈥?no Assault Value to grant (807.2)");
      return;
    }
    grantAssault(
      ctx.state,
      target.instanceId,
      amount,
      "untilEndOfTurn",
      BRAWL_ENTITY_ID,
      ctx.item.instanceId,
    );
    ctx.log(
      `Brawl: gave ${target.instanceId} [Assault ${amount}] this turn equal to its Might (807.2)`,
    );
  },
};

// 鈹€鈹€鈹€ 4. K'Sante Courageous (rad-086-167) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

export const K_SANTE_COURAGEOUS_ENTITY_ID = "K'Sante, Courageous::Unit";
export const K_SANTE_COURAGEOUS_SHIELD = 2;
export const K_SANTE_COURAGEOUS_ACCELERATE_COST = {
  energy: 1,
  powerDomain: "Body",
} as const;

/**
 * Unit, 5 Energy, Might 4 (Body), [Accelerate], [Shield 2]. Printed:
 *   "When I hold, channel 1 rune."
 *
 * [Accelerate] is the shared optional additional cost (805.1.b); its printed
 * cost is 1 Energy + 1 Body rune. The Hold trigger is the battlefield Hold
 * Score event of the source's own Battlefield (473.2.b / 383.4.d.2); the
 * rune is channeled ready (431.2 default).
 */
export const KSanteCourageous: CardDefinition = {
  entityId: K_SANTE_COURAGEOUS_ENTITY_ID,
  name: "K'Sante, Courageous",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["accelerate", "shield", "triggered-ability", "channel-rune"],
  supportNotes: [],
  ruleBasis:
    "rad-086-167; '[Accelerate] [Shield 2] When I hold, channel 1 rune.' 鈥?" +
    "805.1.b/805.2/805.6 (Accelerate 1 Energy + 1 Body), 814.1.b.2/" +
    "814.1.c ([Shield 2] while a defender), 473.2.b/383.4.d.2 (Hold), " +
    "431.2 (channel ready by default).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      ruleBasis:
        "rad-086-167 鈥?'When I hold, channel 1 rune.' (473.2.b/383.4.d.2, 431.2)",
      resolve: (ctx: ResolveContext) => {
        // 383.4.d.2 / 359.3.f.3: Hold presence was checked at fulfilment.
        const channeled = channelRunes(ctx.state, ctx.item.controllerId, 1);
        ctx.log(
          `K'Sante Courageous: held 鈥?channeled ${channeled.length} rune(s) ready (431.2)`,
        );
      },
    },
  ],
};

// 鈹€鈹€鈹€ 5. Flash (ogs-011-024) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

export const FLASH_ENTITY_ID = "Flash::Spell";
export const FLASH_MAX_UNITS = 2;

/** "up to 2 friendly units" 鈥?Board Units controlled by the caster. */
const friendlyBoardUnitsUpToTwo: TargetSpec = {
  description: "up to 2 friendly units",
  countMin: 0,
  countMax: FLASH_MAX_UNITS,
  cardTypes: ["Unit"],
  isValid: (state, instanceId, chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return (
      unit !== undefined &&
      unit.controllerId === controllerId &&
      !chosen.includes(instanceId)
    );
  },
};

/**
 * Spell, [Reaction], 2 Energy. Printed:
 *   "[Reaction] Move up to 2 friendly units to base."
 *
 * 159.2.b (Reaction), 355.9 (0鈥? distinct friendly targets), 144 /
 * moveUnitByEffect (effect movement, not a Standard Move).
 */
export const Flash: CardDefinition = {
  entityId: FLASH_ENTITY_ID,
  name: "Flash",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [friendlyBoardUnitsUpToTwo],
  requires: ["reaction", "targeting", "multi-target", "move"],
  supportNotes: [],
  ruleBasis:
    "ogs-011-024; '[Reaction] Move up to 2 friendly units to base.' 鈥?159.2.b " +
    "(Reaction), 355.9 (targets), 144/moveUnitByEffect (effect movement), " +
    "359.3.e.5 (mistarget at resolution).",
  resolve: (ctx: ResolveContext) => {
    for (const targetId of ctx.item.targetInstanceIds) {
      const target = boardUnit(ctx.state, targetId);
      if (target === undefined || target.controllerId !== ctx.item.controllerId) {
        ctx.log(`Flash: ${targetId} mistargeted 鈥?move ignored (359.3.e.5)`);
        continue;
      }
      if (target.zone === "base") {
        ctx.log(`Flash: ${targetId} is already in Base 鈥?move ignored (355.4.a)`);
        continue;
      }
      moveUnitByEffect(ctx.state, targetId, "base", "effectMove");
      ctx.log(`Flash: moved ${targetId} to Base (144/effectMove)`);
    }
  },
};

// 鈹€鈹€鈹€ 6. Pickpocket (sfd-074-221) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

export const PICKPOCKET_ENTITY_ID = "Pickpocket::Unit";
export const PICKPOCKET_MAX_GEAR_ENERGY = 1;

/** "a gear with Energy cost no more than 1" 鈥?any player's Board Gear. */
const cheapBoardGearTrigger: TriggerTargetSpec = {
  targetKind: "object",
  description: "a gear with Energy cost no more than 1",
  countMin: 1,
  countMax: 1,
  sourceZones: ["board"],
  cardTypes: ["Gear"],
  isValid: (state, instanceId) => {
    const gear = findBoardCard(state, instanceId);
    if (!isFaceUpGear(gear)) return false;
    const energy = getCardDefinition(gear.entityId)?.cost.energy ?? gear.energy ?? 0;
    return energy <= PICKPOCKET_MAX_GEAR_ENERGY;
  },
};

/**
 * Unit, 3 Energy, Might 3 (Mind). Printed:
 *   "When you play me, you may kill a gear with Energy cost no more than [1].
 *    If you do, play a Gold gear token exhausted."
 *
 * 383.4.a (played trigger), 403.1 ("you may" is optional), 355.9/355.10.a
 * (a Gear on the Board is a target), 436/323 (kill is a Kill), 187.5 (Gold
 * Gear token enters exhausted at Base).
 */
export const Pickpocket: CardDefinition = {
  entityId: PICKPOCKET_ENTITY_ID,
  name: "Pickpocket",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "targeting", "kill", "token-create"],
  supportNotes: [],
  ruleBasis:
    "sfd-074-221; 'When you play me, you may kill a gear with Energy cost no " +
    "more than [1]. If you do, play a Gold gear token exhausted.' 鈥?383.4.a " +
    "(played), 403.1 (optional), 355.9/355.10.a (Gear target), 436/323 (kill), " +
    "187.5 (Gold Gear token, exhausted, at Base).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      optional: true,
      targets: [cheapBoardGearTrigger],
      ruleBasis:
        "sfd-074-221 鈥?'When you play me, you may kill a gear with Energy cost " +
        "no more than [1]. If you do, play a Gold gear token exhausted.' " +
        "(383.4.a, 403.1, 355.9)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const gear = targetId === undefined ? undefined : findBoardCard(ctx.state, targetId);
        if (!isFaceUpGear(gear)) {
          ctx.log("Pickpocket: gear target mistargeted 鈥?no kill, no token (359.3.e.5)");
          return;
        }
        const energy = getCardDefinition(gear.entityId)?.cost.energy ?? gear.energy ?? 0;
        if (energy > PICKPOCKET_MAX_GEAR_ENERGY) {
          ctx.log(
            `Pickpocket: gear ${gear.instanceId} costs ${energy} Energy 鈥?no kill, no token (403.2)`,
          );
          return;
        }
        killGear(ctx.state, gear, "Pickpocket");
        const token = playGearToken(ctx.state, {
          tokenEntityId: "Gold::Gear",
          controllerId: ctx.item.controllerId,
          location: "base",
          ready: false,
        });
        ctx.log(
          `Pickpocket: killed ${gear.instanceId} and played an exhausted Gold gear token (${token.instanceId}; 187.5)`,
        );
      },
    },
  ],
};

// 鈹€鈹€鈹€ 7. Eclipse (unl-063-219) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

export const ECLIPSE_ENTITY_ID = "Eclipse::Spell";
export const ECLIPSE_MIGHT_PENALTY = -4;
export const ECLIPSE_PREDICT_COUNT = 1;

/**
 * Spell, [Reaction], 3 Energy (Mind). Printed:
 *   "[Reaction] Give a unit -4 [M] this turn. [Predict]."
 *
 * 159.2.b (Reaction), 143.2.c/317.2.c (-4 Might this turn), 436.1.a
 * (predictCount declares the Predict window; the engine owns the pause).
 */
export const Eclipse: CardDefinition = {
  entityId: ECLIPSE_ENTITY_ID,
  name: "Eclipse",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 3, powerAmount: 0, powerDomain: "Mind" },
  targets: [anyBoardUnit],
  requires: ["reaction", "targeting", "temporary-modifier", "turn-expiration", "predict"],
  supportNotes: [],
  ruleBasis:
    "unl-063-219; '[Reaction] Give a unit -4 [M] this turn. [Predict].' 鈥?" +
    "159.2.b (Reaction), 355.9 (target), 143.2.c/317.2.c (-4 Might this turn), " +
    "436.1.a (Predict 1; engine-owned pending choice).",
  ...spellInstructions(
    ctx => {
      const targetId = ctx.item.targetInstanceIds[0];
      const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
      if (target === undefined) {
        ctx.log("Eclipse: target mistargeted 鈥?Might instruction ignored (359.3.e.5)");
        return;
      }
      modifyMight(
        ctx.state,
        target.instanceId,
        ECLIPSE_MIGHT_PENALTY,
        "untilEndOfTurn",
        ECLIPSE_ENTITY_ID,
        ctx.item.instanceId,
      );
      ctx.log(`Eclipse: gave ${target.instanceId} -4 [M] this turn (143.2.c)`);
    },
    predictInstruction("Eclipse", ECLIPSE_PREDICT_COUNT),
  ),
};

// 鈹€鈹€鈹€ 8. Defiant Dance (sfd-196-221) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

export const DEFIANT_DANCE_ENTITY_ID = "Defiant Dance::Spell";
export const DEFIANT_DANCE_BUFF = 2;
export const DEFIANT_DANCE_DEBUFF = -2;

/** "another unit" 鈥?must differ from every target already chosen. */
const anotherBoardUnit: TargetSpec = {
  description: "another unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
  isValidInGroupContext: (state, instanceId, _chosen, allChosen) =>
    boardUnit(state, instanceId) !== undefined &&
    !allChosen.includes(instanceId),
};

/**
 * Spell, [Reaction], 1 Energy + 1 Power (Calm/Chaos). Printed:
 *   "[Reaction] Give a unit +2 [M] this turn and another unit -2 [M] this turn."
 *
 * 159.2.b (Reaction), 355.9.b ("another": distinct target), 143.2.c/317.2.c
 * (both modifiers expire this turn). The two instructions are independent:
 * a mistargeted half does not stop the other half (158.1).
 */
export const DefiantDance: CardDefinition = {
  entityId: DEFIANT_DANCE_ENTITY_ID,
  name: "Defiant Dance",
  cardType: "Spell",
  timing: ["reaction"],
  cost: {
    energy: 1,
    powerAmount: 1,
    powerDomain: "Calm",
    powerDomains: ["Calm", "Chaos"],
  },
  targets: [anyBoardUnit, anotherBoardUnit],
  requires: ["reaction", "targeting", "multi-target", "temporary-modifier", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "sfd-196-221; '[Reaction] Give a unit +2 [M] this turn and another unit -2 " +
    "[M] this turn.' 鈥?159.2.b, 355.9.b (another = distinct), 143.2.c/" +
    "317.2.c, 135.2.e.6.c (either listed Domain pays the Power), 158.1 " +
    "(independent instructions).",
  resolve: (ctx: ResolveContext) => {
    const plusId = ctx.item.targetInstanceIds[0];
    const minusId = ctx.item.targetInstanceIds[1];
    const plus = plusId === undefined ? undefined : boardUnit(ctx.state, plusId);
    const minus = minusId === undefined ? undefined : boardUnit(ctx.state, minusId);
    if (plus === undefined) {
      ctx.log("Defiant Dance: +2 target mistargeted 鈥?instruction ignored (359.3.e.5)");
    } else {
      modifyMight(
        ctx.state,
        plus.instanceId,
        DEFIANT_DANCE_BUFF,
        "untilEndOfTurn",
        DEFIANT_DANCE_ENTITY_ID,
        ctx.item.instanceId,
      );
      ctx.log(`Defiant Dance: gave ${plus.instanceId} +2 [M] this turn (143.2.c)`);
    }
    if (minus === undefined) {
      ctx.log("Defiant Dance: -2 target mistargeted 鈥?instruction ignored (359.3.e.5)");
    } else {
      modifyMight(
        ctx.state,
        minus.instanceId,
        DEFIANT_DANCE_DEBUFF,
        "untilEndOfTurn",
        DEFIANT_DANCE_ENTITY_ID,
        ctx.item.instanceId,
      );
      ctx.log(`Defiant Dance: gave ${minus.instanceId} -2 [M] this turn (143.2.c)`);
    }
  },
};

// 鈹€鈹€鈹€ 9. Coalesced Energy (rad-016-167) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

export const COALESCED_ENERGY_ENTITY_ID = "Coalesced Energy::Unit";
export const COALESCED_ENERGY_CHANNEL_COUNT = 4;

/**
 * Unit, 4 Energy + 2 Mind Power, Might 4. Printed:
 *   "At the end of your turn, recycle all your runes, then channel 4 runes
 *    exhausted."
 *
 * 317.1/383.4 (endOfTurn trigger; "your" = source controller), 417.1 (Recycle
 * to the bottom of the Rune Deck), 431.2/431.2.a (channel 4 exhausted).
 * `resources.recycleAllRunes` is the minimal helper: it moves every Rune on
 * the Rune Board to the bottom of the Rune Deck without adding Power (this is
 * Recycle, not "Recycle this 鈫?Add [C]").
 */
export const CoalescedEnergy: CardDefinition = {
  entityId: COALESCED_ENERGY_ENTITY_ID,
  name: "Coalesced Energy",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 2, powerDomain: "Fury" },
  targets: [],
  requires: ["triggered-ability", "channel-rune", "recycle"],
  supportNotes: [],
  ruleBasis:
    "rad-016-167; 'At the end of your turn, recycle all your runes, then " +
    "channel 4 runes exhausted.' 鈥?317.1/383.4 (endOfTurn), 417.1 (Recycle to " +
    "the bottom of the Rune Deck), 431.2/431.2.a (channel exhausted).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: END_OF_TURN_TRIGGER_WHEN,
      ruleBasis:
        "rad-016-167 鈥?'At the end of your turn, recycle all your runes, then " +
        "channel 4 runes exhausted.' (317.1, 417.1, 431.2.a)",
      resolve: (ctx: ResolveContext) => {
        // 359.3.f.3: source presence was needed at fulfilment, not to affect its controller's runes.
        const recycled = recycleAllRunes(ctx.state.players[ctx.item.controllerId]);
        const channeled = channelRunes(
          ctx.state, ctx.item.controllerId,
          COALESCED_ENERGY_CHANNEL_COUNT,
          { arriveExhausted: true },
        );
        ctx.log(
          `Coalesced Energy: end of turn 鈥?recycled ${recycled} rune(s), then channeled ${channeled.length} exhausted (417.1/431.2.a)`,
        );
      },
    },
  ],
};

// 鈹€鈹€鈹€ 10. Hunting Blind (rad-044-167) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

export const HUNTING_BLIND_ENTITY_ID = "Hunting Blind::Gear";
export const HUNTING_BLIND_SHIELD = 2;

/** "an enemy unit" 鈥?a Board Unit not controlled by the Gear's controller. */
const enemyBoardUnitTrigger: TriggerTargetSpec = {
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

/**
 * Gear, 4 Energy + 2 Calm Power, [Deploy]. Printed:
 *   "When you play this, you may move an enemy unit to this battlefield."
 *   "Friendly units here have [Shield 2]."
 *
 * The Move is an effect move of a chosen enemy Board Unit to the source
 * Gear's own Battlefield (144 / moveUnitByEffect); optional per 403.1. The
 * static Shield is the derived `shieldAura` read by shield.ts (807.2 analogue
 * for Shield; 814.2 sources sum).
 */
export const HuntingBlind: CardDefinition = {
  entityId: HUNTING_BLIND_ENTITY_ID,
  name: "Hunting Blind",
  cardType: "Gear",
  cost: { energy: 4, powerAmount: 2, powerDomain: "Calm" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Calm" },
    equippable: false,
  },
  targets: [],
  requires: ["gear", "deploy", "triggered-ability", "targeting", "move", "shield"],
  supportNotes: [],
  ruleBasis:
    "rad-044-167; '[Deploy] When you play this, you may move an enemy unit to " +
    "this battlefield. Friendly units here have [Shield 2].' 鈥?830.1.a/830.1.b " +
    "(Deploy), 383.4.a (played), 403.1 (optional), 144/moveUnitByEffect, " +
    "814.1.b.2/814.2 (static Shield 2 aura on friendly units at that Battlefield).",
  shieldAura: { amount: HUNTING_BLIND_SHIELD, scope: "friendlyUnitsAtSourceBattlefield" },
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      optional: true,
      targets: [enemyBoardUnitTrigger],
      ruleBasis:
        "rad-044-167 鈥?'When you play this, you may move an enemy unit to this " +
        "battlefield.' (383.4.a, 403.1, 144)",
      resolve: (ctx: ResolveContext) => {
        const source = findBoardCard(ctx.state, ctx.item.instanceId);
        if (
          source === undefined ||
          source.cardType !== "Gear" ||
          source.zone !== "battlefield" ||
          source.battlefieldIndex === undefined
        ) {
          ctx.log("Hunting Blind: source is not a Board Gear at a Battlefield 鈥?move ignored (383.2.c.2)");
          return;
        }
        const targetId = ctx.item.targetInstanceIds[0];
        const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
        if (target === undefined || target.controllerId === ctx.item.controllerId) {
          ctx.log("Hunting Blind: enemy target mistargeted 鈥?move ignored (359.3.e.5)");
          return;
        }
        if (target.zone === "battlefield" && target.battlefieldIndex === source.battlefieldIndex) {
          ctx.log("Hunting Blind: target is already at this Battlefield 鈥?move ignored (355.4.a)");
          return;
        }
        moveUnitByEffect(
          ctx.state,
          target.instanceId,
          source.battlefieldIndex,
          "effectMove",
        );
        ctx.log(
          `Hunting Blind: moved ${target.instanceId} to battlefield ${source.battlefieldIndex} (144)`,
        );
      },
    },
  ],
};

// 鈹€鈹€鈹€ Batch 17 lists 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

/** Six legacy-set cards, registered globally by cards-real.ts. */
export const R85_BATCH17_GLOBAL_DEFINITIONS: readonly CardDefinition[] = [
  GarenRugged,
  JaggedCutlass,
  Flash,
  Pickpocket,
  Eclipse,
  DefiantDance,
];

/** Four RAD cards, opted in through cards-rad.ts. */
export const R85_BATCH17_RAD_DEFINITIONS: readonly CardDefinition[] = [
  Brawl,
  KSanteCourageous,
  CoalescedEnergy,
  HuntingBlind,
];

/** Idempotent global registration for the six legacy-set cards. */
export function registerR85Batch17GlobalDefinitions(): void {
  for (const def of R85_BATCH17_GLOBAL_DEFINITIONS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
  if (!isShieldUnit(GAREN_RUGGED_ENTITY_ID)) {
    registerShieldValue(GAREN_RUGGED_ENTITY_ID, GAREN_RUGGED_SHIELD);
  }
}

/** Idempotent RAD-side registrations owned by this batch. */
export function registerR85Batch17RadRegistrations(): void {
  if (!isShieldUnit(K_SANTE_COURAGEOUS_ENTITY_ID)) {
    registerShieldValue(K_SANTE_COURAGEOUS_ENTITY_ID, K_SANTE_COURAGEOUS_SHIELD);
  }
  if (!isAccelerateCard(K_SANTE_COURAGEOUS_ENTITY_ID)) {
    registerAccelerateCost(
      K_SANTE_COURAGEOUS_ENTITY_ID,
      K_SANTE_COURAGEOUS_ACCELERATE_COST,
    );
  }
}
