/**
 * Neeko, Blending In — rad-167-167 (Radiance #167, Epic, Colorless). Unit.
 *
 * RADERRATA-20261009-04:
 *   "If Neeko is in your deck, choose up to 3 different legends in addition to your
 *    starting legend. (Different means none match names.)"
 *   "When you play me, choose one of those legends and add it to your Legend
 *    Zone while I'm on the board."
 *
 * MODEL
 *  - Deck side: `DeckDefinition.neekoLegendEntityIds` lists the registered legends.
 *    `createGame` validates it (`validateNeekoLegendChoices`) and builds the
 *    private templates into `PlayerState.neekoLegendPool`. The registration is
 *    part of the hashed state, so a replay reproduces the same choices.
 *  - Play side: Neeko's "when you play me" trigger arms `pendingNeekoLegend`
 *    (`armNeekoLegendChoice`). While it is pending only `chooseNeekoLegend` (or
 *    concede) is legal, and it may name only a pool member. The chosen legend is
 *    Created through legend.ts::createLegend with `grantedBy` set to Neeko.
 *  - Leave side: cleanup.ts::removeNeekoGrantedLegends moves the legend to
 *    Banishment (107.4.d.2) once its granting Neeko is no longer on the Board.
 *
 * RULE BASIS: rad-167-167; 174.2.b (Legends Created in play, ready); 107.4.d.1 /
 * 107.4.d.2 (non-Champion legends; leave to Banishment only); 440.2.b.4 (Created
 * in the Legend Zone); 383.4.a (played trigger); 174.5 (targetable legends).
 */
import type {
  CardInstance,
  CardLookup,
  ChainItem,
  DeckDefinition,
  GameState,
  PlayerId,
  ValidationResult,
} from "./types.js";
import { canonicalCardName } from "./cost-modification.js";
import { findUnit } from "./effects.js";
import { createLegend, createdLegendZoneOf, removeLegend } from "./legend.js";
import { foldWinnerEntityId } from "./riftbound-id-identity.js";

/** Neeko's entity id in the card snapshot. */
export const NEEKO_ENTITY_ID = "Neeko::Unit";

export function isNeekoEntity(entityId: string): boolean {
  return entityId === NEEKO_ENTITY_ID || entityId === "Neeko Blending In::Unit";
}

export const MAX_NEEKO_LEGENDS = 3;

function legendName(entityId: string): string {
  return canonicalCardName(foldWinnerEntityId(entityId)).replace(/ Starter$/i, "");
}

/**
 * Deck-level validation, run by createGame. A deck that contains Neeko must list
 * zero to three legends; a deck without Neeko must not list
 * any (an unused list would be silently ignored, which the engine refuses).
 */
export function validateNeekoLegendChoices(deck: DeckDefinition, lookup: CardLookup): void {
  const hasNeeko = deck.mainDeckEntityIds.some(isNeekoEntity) || deck.sideboardEntityIds?.some(isNeekoEntity);
  const picks = deck.neekoLegendEntityIds;
  if (!hasNeeko) {
    if (picks !== undefined) {
      throw new Error(`createGame: neekoLegendEntityIds is set but the registered deck has no ${NEEKO_ENTITY_ID} in its main deck or sideboard`);
    }
    return;
  }
  if (picks === undefined) {
    throw new Error(`createGame: the main deck or sideboard contains ${NEEKO_ENTITY_ID} but neekoLegendEntityIds is missing (rad-167-167)`);
  }
  if (picks.length > MAX_NEEKO_LEGENDS) {
    throw new Error(
      `createGame: neekoLegendEntityIds must list at most ${MAX_NEEKO_LEGENDS} legends, got ${picks.length} (RADERRATA-20261009-04)`,
    );
  }
  const seen = new Set([legendName(deck.legendEntityId)]);
  for (const entityId of picks) {
    const name = legendName(entityId);
    if (seen.has(name)) {
      throw new Error(
        `createGame: neekoLegendEntityIds entry "${entityId}" repeats a legend (rad-167-167: different from each other and from the starting legend)`,
      );
    }
    seen.add(name);
    if (lookup.lookup(entityId)?.type !== "Legend") {
      throw new Error(`createGame: neekoLegendEntityIds entry "${entityId}" is not a Legend (rad-167-167)`);
    }
  }
}

/** True when `neekoInstanceId` is a Neeko on the Board controlled by `playerId`. */
function isNeekoOnBoardFor(state: GameState, playerId: PlayerId, neekoInstanceId: string, sourceKey: string): boolean {
  const card = findUnit(state, neekoInstanceId);
  return card !== undefined && isNeekoEntity(card.entityId) && card.controllerId === playerId && card.boardObjectKey === sourceKey;
}

function availableLegends(state: GameState, playerId: PlayerId): CardInstance[] {
  const occupied = new Set(createdLegendZoneOf(state, playerId).map(card => legendName(card.entityId)));
  return (state.players[playerId].neekoLegendPool ?? []).filter(card => !occupied.has(legendName(card.entityId)));
}

/**
 * "When you play me, choose one of those legends …" — called by Neeko's played
 * trigger. Arms the choice when Neeko is still on the Board. If Neeko has already
 * left the Board, the ability has nothing to add to (the legend would leave at
 * the next Cleanup), so nothing is armed.
 *
 * A controller who registered no Neeko ignores the instruction (RADFAQ-20261026-01).
 * With no available name the trigger completes without a choice.
 */
export function armNeekoLegendChoice(
  state: GameState,
  neeko: Pick<ChainItem, "instanceId" | "controllerId" | "triggerSourceObjectKey" | "chainItemId">,
): void {
  const sourceKey = neeko.triggerSourceObjectKey;
  if (sourceKey === undefined || !isNeekoOnBoardFor(state, neeko.controllerId, neeko.instanceId, sourceKey)) {
    state.resolutionTraces.push(`neeko-choice-skipped:${neeko.instanceId} (not on board, rad-167-167)`);
    return;
  }
  if (availableLegends(state, neeko.controllerId).length === 0) return;
  if (state.pendingNeekoLegend !== undefined) {
    throw new Error(
      `armNeekoLegendChoice: a Neeko legend choice is already pending for p${state.pendingNeekoLegend.playerId}`,
    );
  }
  state.pendingNeekoLegend = {
    playerId: neeko.controllerId, neekoInstanceId: neeko.instanceId, sourceKey, chainItemId: neeko.chainItemId,
  };
  state.resolutionTraces.push(`neeko-choice:${neeko.instanceId} (rad-167-167)`);
}

/** Legal `chooseNeekoLegend` answers for `playerId` (pool members, while armed). */
export function neekoLegendCandidates(state: GameState, playerId: PlayerId): CardInstance[] {
  const pending = state.pendingNeekoLegend;
  if (pending === undefined || pending.playerId !== playerId) return [];
  if (!hasLivePendingNeekoLegend(state)) return [];
  return availableLegends(state, playerId);
}

export function validateChooseNeekoLegendAction(
  state: GameState,
  action: { player: PlayerId; neekoInstanceId: string; legendInstanceId: string },
): ValidationResult {
  const pending = state.pendingNeekoLegend;
  if (pending === undefined) {
    return { valid: false, error: "No Neeko legend choice is pending" };
  }
  if (pending.playerId !== action.player) {
    return { valid: false, error: `Only player ${pending.playerId} may answer the pending Neeko choice` };
  }
  if (pending.neekoInstanceId !== action.neekoInstanceId) {
    return { valid: false, error: `The pending Neeko choice belongs to ${pending.neekoInstanceId}, not ${action.neekoInstanceId}` };
  }
  if (!hasLivePendingNeekoLegend(state)) {
    return { valid: false, error: `Neeko ${action.neekoInstanceId} is not on the Board (rad-167-167)` };
  }
  const legal = neekoLegendCandidates(state, action.player);
  if (!legal.some((legend) => legend.instanceId === action.legendInstanceId)) {
    return {
      valid: false,
      error: `Legend ${action.legendInstanceId} is not an available Neeko legend for p${action.player} (rad-167-167)`,
    };
  }
  return { valid: true };
}

/**
 * Create a fresh legend for this resolved trigger (174.2.b).
 */
export function applyChooseNeekoLegend(
  state: GameState,
  action: { player: PlayerId; neekoInstanceId: string; legendInstanceId: string },
): void {
  const pending = state.pendingNeekoLegend!;
  const template = neekoLegendCandidates(state, action.player).find(card => card.instanceId === action.legendInstanceId)!;
  createLegend(state, action.player, {
    ...structuredClone(template), instanceId: `${template.instanceId}/${pending.chainItemId}`,
    grantedBy: action.neekoInstanceId, grantedByObjectKey: pending.sourceKey,
  });
  delete state.pendingNeekoLegend;
}

/**
 * cleanup.ts task: a legend granted by a Neeko leaves the Legend Zone for
 * Banishment once that Neeko is no longer on the Board (107.4.d.2). Returns true
 * when a legend was removed.
 */
export function removeNeekoGrantedLegends(state: GameState): boolean {
  let changed = false;
  for (const player of state.players) {
    for (const legend of [...(player.createdLegends ?? [])]) {
      if (legend.grantedBy === undefined) continue;
      const source = findUnit(state, legend.grantedBy);
      if (source && isNeekoEntity(source.entityId) && source.boardObjectKey === legend.grantedByObjectKey) continue;
      removeLegend(state, legend.instanceId, "banishment");
      changed = true;
    }
  }
  return changed;
}

/**
 * True when a Neeko legend choice is pending AND its Neeko is still on the Board.
 * The action gates (getLegalActions / validateAction) use this, not the raw
 * `pendingNeekoLegend`, so a stale choice (Neeko already gone, Cleanup not yet run)
 * cannot block every action. Pure: it never mutates state.
 */
export function hasLivePendingNeekoLegend(state: GameState): boolean {
  const pending = state.pendingNeekoLegend;
  return pending !== undefined && isNeekoOnBoardFor(state, pending.playerId, pending.neekoInstanceId, pending.sourceKey);
}

/**
 * cleanup.ts task: a pending legend choice whose Neeko is no longer on the Board
 * is cancelled (rad-167-167: the legend would only stay "while I'm on the board",
 * so there is nothing to add). No legend is created and no event is emitted; the
 * choice is simply dropped so the game is not stuck with an unanswerable prompt.
 * Only the pending entry's own Neeko is checked, so another Neeko leaving the
 * Board never cancels it. Returns true when a pending choice was cleared.
 */
export function cancelStalePendingNeekoLegend(state: GameState): boolean {
  const pending = state.pendingNeekoLegend;
  if (pending === undefined) return false;
  if (hasLivePendingNeekoLegend(state)) return false;
  delete state.pendingNeekoLegend;
  return true;
}
