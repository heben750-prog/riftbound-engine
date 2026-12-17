import type { CardDefinition } from "./carddefs.js";
import { NON_UNIT_TOKEN_SPECS } from "./token-specs.js";
import type { BattlefieldState, GameState, PlayerId } from "./types.js";
import { emitRuleEvent } from "./rule-events.js";
import { unitsRestrictedToBase } from "./turn-ledger.js";

export function isBattlefieldIndex(state: GameState, index: unknown): index is number {
  return typeof index === "number" && Number.isInteger(index) && index >= 0 && index < state.battlefields.length;
}

export function addBattlefieldSlot(
  state: GameState,
  tokenEntityId: string,
  creator: PlayerId,
  controllerId: PlayerId | null = null,
): BattlefieldState | undefined {
  if (NON_UNIT_TOKEN_SPECS[tokenEntityId]?.cardType !== "Battlefield") {
    throw new Error(`Expected a battlefield token, received ${tokenEntityId}`);
  }
  if (state.battlefields.some(field => field.cardEntityId === tokenEntityId)) return undefined;
  const field: BattlefieldState = {
    cardEntityId: tokenEntityId,
    index: state.battlefields.length,
    createdBy: creator,
    controllerId,
    units: [],
    contested: false,
    attackerId: null,
    defenderId: null,
  };
  state.battlefields.push(field);
  emitRuleEvent(state, () => ({ type: "TokenCreated", instanceId: `bf:${field.index}`, entityId: tokenEntityId, ownerId: creator, location: field.index }));
  return field;
}

export function unitPlayEntryField(
  state: GameState,
  definition: CardDefinition | undefined,
  playerId: PlayerId,
  chosenIndex: number | undefined,
): BattlefieldState | undefined {
  const token = definition?.enterNewBattlefieldIfAbsent;
  const created = token === undefined ? undefined : addBattlefieldSlot(state, token, playerId);
  if (created && !unitsRestrictedToBase(state, playerId)) return created;
  return chosenIndex === undefined ? undefined : state.battlefields[chosenIndex];
}
