import { burnCards } from "./burn.js";
import type { TriggeredAbilityDefinition, TriggerTargetSpec } from "./carddefs.js";
import { resolveChosenHandMove } from "./look-hand.js";
import type { PlayInstruction } from "./play-instruction.js";
import { chooseAnOpponent, parsePlayerTarget } from "./target-selection.js";

const unitInReferencedTrash: TriggerTargetSpec = {
  description: "a unit in the chosen player's trash",
  sourceZones: ["allTrashes"],
  cardTypes: ["Unit"],
  countMin: 1,
  countMax: 1,
  isValid(state, instanceId, _chosen, _controller, referents) {
    const owner = parsePlayerTarget(referents?.[0] ?? "", state.players.length);
    return owner !== undefined && state.players[owner.playerId].trash.some(card => card.instanceId === instanceId);
  },
};

export function burnThenMayPlayUnit(
  when: TriggeredAbilityDefinition["when"], count: number, play: Omit<PlayInstruction, "from">,
): Omit<TriggeredAbilityDefinition, "ruleBasis">[] {
  return [{
    when,
    targets: [chooseAnOpponent],
    resolve(ctx) {
      const { state, item } = ctx;
      const target = item.targetInstanceIds[0] ?? "";
      const opponent = parsePlayerTarget(target, state.players.length);
      if (!opponent) return;
      const burned = burnCards(state, opponent.playerId, count, ctx.rng);
      ctx.log(`Player ${opponent.playerId} burned ${burned} card(s) (441.1)`);
      if (state.isGameOver || !state.players[opponent.playerId].trash.some(card => card.cardType === "Unit")) return;
      state.pendingEffectCount = {
        playerId: item.controllerId, effectId: "create-reflexive-trigger", max: 1, sourceEntityId: item.entityId,
        reflexive: { chainItemId: item.chainItemId, abilityIndex: item.triggerAbilityIndex! + 1, referents: [target] },
      };
    },
  }, {
    when: "reflexive",
    targets: [unitInReferencedTrash],
    handChoice: {
      description: unitInReferencedTrash.description,
      owner: "referencedPlayer",
      play: { ...play, from: "trash", chosenTarget: true },
      isEligible: card => card.cardType === "Unit",
      ruleBasis: "355.2, 355.9, 356.1.b, 388",
    },
    resolve: resolveChosenHandMove,
  }];
}
