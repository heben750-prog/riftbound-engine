import type { CardDefinition, GearDefinitionData } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { moveTokenHere } from "./bearer-effects.js";
import { dealDamage } from "./effects.js";
import { detachCard, findBoardCard } from "./gear.js";
import { isFaceUpUnit } from "./unit-type.js";
import { channelRunes } from "./resources.js";
import { discardOneThenDrawOne } from "./cards-r80-misc.js";

interface EquipOnlyGear extends Pick<GearDefinitionData, "mightBonus" | "attachmentTurnMight" | "grantsKeywords" | "grantsTag"> {
  readonly entityId: string;
  readonly name: string;
  readonly printing: string;
  readonly domain: string;
  readonly playEnergy: number;
  readonly equipEnergy: number;
  readonly triggeredAbilities?: CardDefinition["triggeredAbilities"];
  readonly printedText: string;
}

const R83_GEAR: readonly EquipOnlyGear[] = [
  {
    entityId: "Brutalizer::Gear",
    name: "Brutalizer",
    printing: "sfd-042-221",
    mightBonus: 1,
    attachmentTurnMight: 2,
    domain: "Calm",
    playEnergy: 2,
    equipEnergy: 0,
    printedText: "[Equip] :rb_rune_calm: (:rb_rune_calm:: Attach this to a unit you control.)",
  },
  {
    entityId: "Dorans Ring::Gear",
    triggeredAbilities: [{
      when: "conquered", appendedToBearer: true,
      ruleBasis: "SFD-124/221, 383.4.c: when the bearer conquers, discard one before drawing one.",
      resolve: ctx => discardOneThenDrawOne(ctx, "Doran's Ring"),
    }],
    name: "Doran's Ring",
    printing: "opp-124-221 / sfd-124-221",
    mightBonus: 1,
    domain: "Chaos",
    playEnergy: 1,
    equipEnergy: 0,
    printedText: "[Equip] :rb_rune_chaos: (:rb_rune_chaos:: Attach this to a unit you control.)",
  },
  {
    entityId: "Blighted Battleaxe::Gear",
    triggeredAbilities: [{
      when: "endOfTurn", appendedToBearer: true, unlessSourceConqueredThisTurn: true,
      ruleBasis: "UNL-019/219, 136.2.c, 383.2, 436.1.d: unattach the axe, then deal 4 to the bearer.",
      resolve: ({ state, item }) => {
        const axe = findBoardCard(state, item.instanceId);
        const bearer = findBoardCard(state, item.triggerBearerInstanceId!);
        if (axe) detachCard(state, axe, item.entityId);
        if (bearer && isFaceUpUnit(bearer)) dealDamage(state, { sourceObjectId: bearer.instanceId, sourceType: "ability",
          responsiblePlayerId: item.controllerId, targetUnitId: bearer.instanceId, baseAmount: 4, damageProperties: {}, originatingEffectId: item.entityId });
      },
    }],
    name: "Blighted Battleaxe",
    printing: "unl-019-219",
    mightBonus: 4,
    domain: "Fury",
    playEnergy: 4,
    equipEnergy: 1,
    printedText: "[Equip] :rb_energy_1::rb_rune_fury: (:rb_energy_1::rb_rune_fury:: Attach this to a unit you control.)",
  },
  {
    entityId: "Boneshiver::Gear",
    name: "Boneshiver",
    triggeredAbilities: [{
      when: "conquered", appendedToBearer: true,
      ruleBasis: "sfd-118-221; 136.2.c, 383.4.c: when the bearer conquers, channel one rune exhausted.",
      resolve: ({ state, item }) => { channelRunes(state, item.controllerId, 1, { arriveExhausted: true }); },
    }],
    printing: "opp-118a-221 / sfd-118-221",
    mightBonus: 2,
    domain: "Body",
    playEnergy: 3,
    equipEnergy: 1,
    printedText: "[Equip] :rb_energy_1::rb_rune_body: (:rb_energy_1::rb_rune_body:: Attach this to a unit you control.)",
  },
  {
    entityId: "Experimental Hexplate::Gear",
    grantsTag: "Mech",
    name: "Experimental Hexplate",
    printing: "sfd-073-221",
    mightBonus: 1,
    domain: "Mind",
    playEnergy: 1,
    equipEnergy: 0,
    printedText: "[Equip] :rb_rune_mind: (:rb_rune_mind:: Attach this to a unit you control.)",
  },
  {
    entityId: "Eye of the Herald::Gear",
    name: "Eye of the Herald",
    printing: "opp-153-221 / sfd-153-221",
    mightBonus: 0,
    triggeredAbilities: [moveTokenHere("Recruit::base")],
    domain: "Order",
    playEnergy: 1,
    equipEnergy: 0,
    printedText: "[Equip] :rb_rune_order: (:rb_rune_order:: Attach this to a unit you control.)",
  },
  {
    entityId: "Hexdrinker::Gear",
    name: "Hexdrinker",
    printing: "sfd-102-221",
    mightBonus: 1,
    grantsKeywords: ["Deflect"],
    domain: "Body",
    playEnergy: 2,
    equipEnergy: 0,
    printedText: "[Equip] :rb_rune_body: (:rb_rune_body:: Attach this to a unit you control.)",
  },
  {
    entityId: "Hunters Machete::Gear",
    name: "Hunter's Machete",
    printing: "unl-096-219",
    mightBonus: 2,
    grantsKeywords: ["Hunt"],
    domain: "Body",
    playEnergy: 3,
    equipEnergy: 0,
    printedText: "[Equip] :rb_rune_body: (:rb_rune_body:: Attach this to a unit you control.)",
  },
];

function defineEquipOnlyGear(card: EquipOnlyGear): CardDefinition {
  const equipCost: GearDefinitionData["equipCost"] = {
    energy: card.equipEnergy,
    powerAmount: 1,
    powerDomain: card.domain,
  };
  const equipCostText = card.equipEnergy === 0
    ? `1 ${card.domain} Power`
    : `${card.equipEnergy} Energy + 1 ${card.domain} Power`;

  return {
    entityId: card.entityId,
    name: card.name,
    cardType: "Gear",
    cost: { energy: card.playEnergy, powerAmount: 0, powerDomain: card.domain },
    gear: {
      mightBonus: card.mightBonus, equipCost, equippable: true,
      ...(card.attachmentTurnMight !== undefined && { attachmentTurnMight: card.attachmentTurnMight }),
      ...(card.grantsKeywords && { grantsKeywords: card.grantsKeywords }),
      ...(card.grantsTag && { grantsTag: card.grantsTag }),
    },
    ...(card.triggeredAbilities && { triggeredAbilities: card.triggeredAbilities }),
    targets: [],
    requires: ["gear-attach", "equip-attach", "power-payment"],
    supportNotes: [],
    ruleBasis:
      `${card.printing}; printed "${card.printedText}". ` +
      `Play cost ${card.playEnergy} Energy (131.2/356.1). ` +
      `[Equip] costs ${equipCostText} and attaches this Gear to a Unit you control ` +
      `(818.1.c.2, 163.1/163.2, 203.1, 434/435). Gear enters its controller's ` +
      `Base Ready (148.1.a.1/149.1). Printed Might Bonus +${card.mightBonus} while attached (137.3.a).`,
    resolve: () => {},
  };
}

const R83_DEFINITIONS = R83_GEAR.map(defineEquipOnlyGear);

/** Register the R83 Activated / zero-gap Equip cards. */
export function registerR83Activated(): void {
  for (const definition of R83_DEFINITIONS) {
    if (!hasCardDefinition(definition.entityId)) registerCard(definition);
  }
}
