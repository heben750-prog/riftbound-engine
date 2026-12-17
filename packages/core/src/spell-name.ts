import { CANONICAL_ENGINE_ID_ALIASES_TABLE } from "./canonical-engine-id-aliases.js";
import { CANONICAL_ENTITY_IDS } from "./canonical-entity-ids.js";
import { canonicalCardName } from "./cost-modification.js";
import { findBoardCard } from "./gear.js";
import type { ChainItem, GameState } from "./types.js";

export function canonicalSpellName(entityId: string): string {
  return canonicalCardName(CANONICAL_ENGINE_ID_ALIASES_TABLE[entityId] ?? entityId);
}

const bannedNames = new Set(["Called Shot", "Fight or Flight", "Stacked Deck"]);
export const nameableSpells: ReadonlySet<string> = new Set([...CANONICAL_ENTITY_IDS]
  .filter(entityId => entityId.endsWith("::Spell"))
  .map(canonicalSpellName).filter(name => !bannedNames.has(name)));

export function prohibitNamedSpellAtBattlefield(state: GameState, item: ChainItem, spellName: string): void {
  const source = findBoardCard(state, item.instanceId);
  if (!source || !item.triggerSourceObjectKey || source.boardObjectKey !== item.triggerSourceObjectKey) return;
  source.modifiers.push({ stat: "battlefieldSpellProhibition", spellName, duration: "whileOnBoard", amount: 0,
    sourceEntityId: item.entityId, sourceInstanceId: source.instanceId });
}
