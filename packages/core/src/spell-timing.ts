import { getCardDefinition, type CardDefinition } from "./carddefs.js";
import type { GameState, PlayerId } from "./types.js";

export function hasSpellReactionTiming(state: GameState, player: PlayerId, definition: CardDefinition): boolean {
  if (definition.timing?.includes("reaction")) return true;
  if (definition.cardType !== "Spell" || !state.activeShowdown) return false;
  return state.battlefields[state.activeShowdown.battlefieldIndex]!.units.some(source =>
    source.controllerId === player && getCardDefinition(source.copiedRulesEntityId ?? source.entityId)?.grantsControllerSpellsReactionInShowdown);
}
