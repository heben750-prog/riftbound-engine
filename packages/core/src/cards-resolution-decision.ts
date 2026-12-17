import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { registerCardIfNeeded, type CardDefinition, type ResolveContext, type TargetSpec } from "./carddefs.js";
import { lookDeck } from "./cards-look-deck.js";
import { dealDamage, drawCards, targetRestrictionViolation } from "./effects.js";
import { armGearCopyChoice, attachCardToUnit, detachCard, findBoardCard } from "./gear.js";
import { closeDeckReveal } from "./look-hand.js";
import { printedRegistrations } from "./p0a-registration.generated.js";
import { isEquipmentGear } from "./quick-draw.js";
import { channelRunes } from "./resources.js";
import { revealFromDeck } from "./reveal-from-deck.js";
import { sequentialChoiceOrder, withResolutionOption } from "./sequential-choice.js";
import { materializeTargetSelector } from "./spec-v2.js";
import { spellInstructions } from "./spell-instructions.js";
import { parsePlayerTarget } from "./target-selection.js";
import { nextInTurnOrder } from "./timing-queries.js";
import { isFaceUpUnit } from "./unit-type.js";

export function registerResolutionDecisionGear(): void {
  const scope = bind("Scrutinizing Scope::Gear", { requires: ["gear", "activated-ability", "reveal", "recycle", "draw"],
    gear: { equippable: false, mightBonus: 0, equipCost: { energy: 0, powerAmount: 0, powerDomain: "Mind" } }, resolve: () => {},
  });
  if (activatedAbilitiesOf(scope.entityId).length) return;
  registerActivatedAbilities(scope.entityId, [{ costEnergy: 1, costExhaust: true, choosePlayer: "opponent", effectText: scope.rulesText,
    resolve: ({ state, chainItemId, playerId, targetInstanceIds, rng, log }) => {
      const item = state.chain.find(entry => entry.chainItemId === chainItemId)!;
      const opponent = parsePlayerTarget(targetInstanceIds![0]!, state.players.length)!.playerId;
      withResolutionOption(state, item, opponent, ["Unit", "Gear", "Spell"], guess => {
        const top = state.players[playerId].mainDeck.at(-1);
        if (!top) return;
        const reveal = revealFromDeck(state, { revealId: `${chainItemId}:scope`, sourceEntityId: scope.entityId,
          ownerId: playerId, revealingPlayerId: playerId, zone: "mainDeck", cardInstanceIds: [top.instanceId] });
        try {
          if (!reveal.cardInstanceIds.length) return;
          log(`${scope.name}: player ${opponent} guessed ${guess}, revealed ${top.entityId}`);
          if (top.cardType === guess) lookDeck(state, playerId, 1, { recycle: [top.instanceId] });
          else drawCards(state, playerId, 1, rng);
        } finally { closeDeckReveal(state, reveal.revealId); }
      });
    },
  }]);
}

function bind(entityId: string, binding: Pick<CardDefinition, "requires" | "resolve"> & Partial<CardDefinition>) {
  const row = printedRegistrations.find(entry => entry.entityId === entityId)!;
  registerCardIfNeeded(row.profile === "rad" ? "rad" : "global", {
    entityId, name: row.name, cardType: row.type, targets: [],
    cost: { energy: row.energy ?? 0, powerAmount: row.power ?? 0, powerDomain: row.domains[0]! },
    ruleBasis: `core-20261009: ${row.printingIdForText} — ${row.rulesText}`, ...binding,
  });
  return row;
}

const unit = materializeTargetSelector({ kind: "chosenUnit" });
const enemyUnit = materializeTargetSelector({ kind: "chosenUnit", controller: "opponent" });
const equipment: TargetSpec = { description: "an Equipment with the same controller", countMin: 1, countMax: 1, cardTypes: ["Gear"],
  isValid: (state, id) => {
    const card = findBoardCard(state, id);
    return !!card && !card.hidden && isEquipmentGear(card);
  },
  isValidInGroupContext: (state, id, _group, chosen) => findBoardCard(state, id)?.controllerId === findBoardCard(state, chosen[0]!)?.controllerId,
};

function angleShot({ state, item }: ResolveContext): void {
  const bearer = findBoardCard(state, item.targetInstanceIds[0]!);
  const gear = findBoardCard(state, item.targetInstanceIds[1]!);
  if (!bearer || !isFaceUpUnit(bearer) || !gear || gear.hidden || !isEquipmentGear(gear) || gear.controllerId !== bearer.controllerId ||
      item.targetInstanceIds.some(id => targetRestrictionViolation(state, item.targetRestrictions, id))) return;
  withResolutionOption(state, item, item.controllerId, ["Attach", "Detach"], option => {
    if (option === "Attach" && gear.attachedToInstanceId !== bearer.instanceId) {
      attachCardToUnit(state, gear, bearer, item.controllerId);
      if (gear.attachedToInstanceId === bearer.instanceId) armGearCopyChoice(state, gear.controllerId, gear, bearer);
    } else if (option === "Detach" && gear.attachedToInstanceId === bearer.instanceId) {
      detachCard(state, gear, item.entityId);
    }
  });
}

export function registerResolutionDecisionSpells(): void {
  bind("Angle Shot::Spell", { timing: ["reaction"], targets: [unit, equipment], resolvesIndependentInstructionsOnMistarget: true,
    requires: ["reaction", "targeting", "gear", "draw"],
    ...spellInstructions(angleShot, ({ state, item, rng }) => drawCards(state, item.controllerId, 1, rng)),
  });
  bind("Party Favors::Spell", { requires: ["draw", "channel-rune"], resolve: ({ state, item, rng }) => {
    const opponent = sequentialChoiceOrder(state, item.controllerId)[0]!;
    withResolutionOption(state, item, opponent, ["Cards", "Runes"], option => {
      for (const player of [state.turnPlayerId, nextInTurnOrder(state.turnPlayerId)]) {
        if (option === "Cards") drawCards(state, player, 1, rng);
        else channelRunes(state, player, 1, { arriveExhausted: true });
      }
    });
  } });
  bind("Shakedown::Spell", { timing: ["reaction"], requires: ["reaction", "targeting", "damage", "draw"],
    targets: [enemyUnit],
    resolve: ({ state, item, rng }) => {
      const target = findBoardCard(state, item.targetInstanceIds[0]!);
      if (!target || !isFaceUpUnit(target) || target.controllerId === item.controllerId ||
          targetRestrictionViolation(state, item.targetRestrictions, target.instanceId)) return;
      withResolutionOption(state, item, target.controllerId, ["Draw 2", "Decline"], option => {
        if (option === "Draw 2") drawCards(state, item.controllerId, 2, rng);
        else dealDamage(state, { sourceObjectId: item.instanceId, sourceType: "spell", responsiblePlayerId: item.controllerId,
          originatingEffectId: item.entityId, targetUnitId: target.instanceId, baseAmount: 6, damageProperties: {} });
      });
    },
  });
}
