import { putInTrash } from "./trash-source.js";
import type { ChainExitDestination, ChainExitReplacement, ChainItem, GameState } from "./types.js";
import { offerReplacementChoice } from "./replacement-dispatch.js";
import { recycleChainCardToDeckBottom } from "./recycle.js";

type ExitCause = "resolution" | "counter-clear" | "external-counter";

export function placeLeavingCard(state: GameState, item: ChainItem, cause: ExitCause): boolean {
  const card = item.card;
  if (!card || card.zone !== "chain") return true;
  const selfDestination = cause === "resolution" ? item.resolveDestination : undefined;
  const replacements = item.chainExitReplacements ?? [];
  if (selfDestination === undefined && replacements.length > 1) {
    offerReplacementChoice(state, {
      kind: "chain-exit", cause, chainItemId: item.chainItemId, cardInstanceId: card.instanceId,
      chooser: item.controllerId, trashPlayerId: card.ownerId,
      candidates: replacements.map(({ destination, sourceEntityId, sourceKey }) => ({
        effectId: `chain-exit:${destination}`, sourceEntityId, sourceKey,
      })),
    }, `chain-exit:${item.chainItemId}`);
    return false;
  }
  const destination: ChainExitDestination = selfDestination ?? replacements[0]?.destination ?? item.resolveDestination ?? "trash";
  if (destination === "recycle") recycleChainCardToDeckBottom(state, card);
  else {
    if (destination !== "trash" && destination !== "hand" && destination !== "banishment") {
      throw new Error(`Invalid chain exit destination: ${destination}`);
    }
    card.zone = destination;
    card.battlefieldIndex = undefined;
    if (destination === "trash") putInTrash(state, card);
    else state.players[card.ownerId][destination].push(card);
  }
  return true;
}

export function clearExternallyCounteredItem(state: GameState, item: ChainItem, replacement: ChainExitReplacement): void {
  if (!item.chainExitReplacements && item.resolveDestination) {
    item.chainExitReplacements = [{ destination: item.resolveDestination, sourceEntityId: item.entityId, sourceKey: item.instanceId }];
  }
  (item.chainExitReplacements ??= []).push(replacement);
  if (placeLeavingCard(state, item, "external-counter")) state.chain.splice(state.chain.indexOf(item), 1);
}

export function selectChainExitReplacement(state: GameState, chainItemId: string | undefined, effectId: string, sourceKey: string, external: boolean): void {
  const item = state.chain.find(candidate => candidate.chainItemId === chainItemId);
  const selected = item?.chainExitReplacements?.find(entry => entry.sourceKey === sourceKey && `chain-exit:${entry.destination}` === effectId);
  if (!item || !selected) throw new Error(`Missing chain-exit replacement ${effectId} for ${chainItemId}`);
  item.chainExitReplacements = [selected];
  if (external) {
    placeLeavingCard(state, item, "external-counter");
    state.chain.splice(state.chain.indexOf(item), 1);
  }
}
