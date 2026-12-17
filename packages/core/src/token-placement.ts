import { canPlayUnitToBattlefield, playToken } from "./actions.js";
import { getCardDefinition, type ResolveContext } from "./carddefs.js";
import { TOKEN_CREATION_SPECS, TOKEN_SPECS, type TokenLocation } from "./tokens.js";
import { electedOptionalCost, keywordElection, nextPlayEffects, optionalCostQuotes } from "./next-card-discount.js";
import { grantedAccelerateCost } from "./played-from-zone-grant.js";
import { payEnergy, payPower } from "./resources.js";
import { unitsRestrictedToBase } from "./turn-ledger.js";
import { tokenChoiceItem, TokenPlayPause } from "./damage-order.js";
import type { Action, GameState, PlayerId } from "./types.js";

type Placement = NonNullable<GameState["pendingTokenPlacement"]>;
type Answer = Extract<Action, { type: "chooseTokenDestination" }>;

function destinations(state: GameState, placement: Placement): TokenLocation[] {
  if (placement.requiredField !== undefined) return [placement.requiredField];
  const spec = TOKEN_CREATION_SPECS[placement.specId]!;
  const candidate = { cardType: spec.cardType, entityId: spec.tokenEntityId };
  return ["base", ...state.battlefields.filter(field =>
    canPlayUnitToBattlefield(state, placement.playerId, candidate, field.index)).map(field => field.index)];
}

function accelerateCost(state: GameState, player: PlayerId, tokenEntityId: string) {
  if (!nextPlayEffects(state, player, "Unit").some(effect => effect.accelerate)) return undefined;
  const token = TOKEN_SPECS[tokenEntityId];
  if (!token) return undefined;
  return grantedAccelerateCost({ domains: [...token.domains] });
}

function placementChoices(state: GameState, placement: Placement): Answer[] {
  const player = placement.playerId;
  const tokenOrdinal = (state.nextTokenSerial ?? 0) + 1;
  const extra = accelerateCost(state, player, TOKEN_CREATION_SPECS[placement.specId]!.tokenEntityId);
  return choicesForToken(state, player, tokenOrdinal, placement.chainItemId, destinations(state, placement), extra);
}

function choicesForToken(state: GameState, player: PlayerId, tokenOrdinal: number, chainItemId: string, locations: TokenLocation[], extra: ReturnType<typeof accelerateCost>): Answer[] {
  const paid = extra ? optionalCostQuotes(state, player, extra).filter(({ cost }) => {
    const payer = structuredClone(state.players[player]);
    return payEnergy(payer, cost.energy) && payPower(payer, cost.powerDomains ?? cost.powerDomain, cost.powerAmount);
  }).map(quote => ({ payAccelerate: true as const, ...keywordElection(quote) })) : [];
  return locations.flatMap(destination => [{}, ...paid].map(election => ({
    type: "chooseTokenDestination", player, chainItemId, tokenOrdinal, destination, ...election,
  })));
}

function payTokenElection(state: GameState, tokenEntityId: string, choice: Answer): void {
  if (choice.payAccelerate) {
    const cost = electedOptionalCost(state, choice.player, accelerateCost(state, choice.player, tokenEntityId), choice.keywordEnergyCredits);
    const payer = state.players[choice.player];
    if (!cost || !payEnergy(payer, cost.energy) || !payPower(payer, cost.powerDomains ?? cost.powerDomain, cost.powerAmount)) throw new Error("Token Accelerate payment failed");
  }
}

export function chooseUnitTokenLocation({ state, item }: ResolveContext, tokenEntityId: string): TokenLocation | undefined {
  const player = item.controllerId;
  if (item.fromFacedown || item.triggerPlayedFromFacedown) {
    const field = state.battlefields[item.facedownOriginField ?? item.triggerEventBattlefieldIndex ?? -1];
    if (!field || getCardDefinition(field.cardEntityId)?.unitsCannotBePlayedHere || unitsRestrictedToBase(state, player)) return undefined;
    return field.index;
  }
  const token = { cardType: "Unit" as const, entityId: tokenEntityId };
  const locations: TokenLocation[] = ["base", ...state.battlefields.filter(field => canPlayUnitToBattlefield(state, player, token, field.index)).map(field => field.index)];
  if (locations.length === 1) return "base";
  const tokenOrdinal = (state.nextTokenSerial ?? 0) + 1;
  const elected = item.tokenPlayAnswers?.find(answer => answer.player === player && answer.tokenOrdinal === tokenOrdinal);
  if (elected) return elected.destination;
  const resolutionChoices = choicesForToken(state, player, tokenOrdinal, item.chainItemId, locations, accelerateCost(state, player, tokenEntityId));
  throw new TokenPlayPause({ chainItemId: item.chainItemId, playerId: player, specId: tokenEntityId, remaining: 1, resolutionChoices });
}

export function fixedTokenEntersAccelerated(state: GameState, player: PlayerId, tokenEntityId: string, location: TokenLocation): boolean {
  const item = tokenChoiceItem(state);
  if (!item) return false;
  const cost = accelerateCost(state, player, tokenEntityId);
  if (!cost) return false;
  const ordinal = (state.nextTokenSerial ?? 0) + 1;
  const answer = item.tokenPlayAnswers?.find(choice => choice.tokenOrdinal === ordinal && choice.player === player);
  if (answer) {
    payTokenElection(state, tokenEntityId, answer);
    return answer.payAccelerate === true;
  }
  const choices = choicesForToken(state, player, ordinal, item.chainItemId, [location], cost);
  if (choices.length > 1) throw new TokenPlayPause({ chainItemId: item.chainItemId, playerId: player, specId: tokenEntityId, remaining: 1, resolutionChoices: choices });
  return false;
}

function place(state: GameState, placement: Placement, choice: Answer): void {
  payTokenElection(state, TOKEN_CREATION_SPECS[placement.specId]!.tokenEntityId, choice);
  playToken(state, { specId: placement.specId, controllerId: placement.playerId, location: choice.destination, ...(choice.payAccelerate && { ready: true }) }, true);
  placement.remaining--;
}

function continuePlacement(state: GameState, placement: Placement): void {
  while (placement.remaining > 0) {
    const legal = placementChoices(state, placement);
    if (legal.length > 1) {
      state.pendingTokenPlacement = placement;
      return;
    }
    place(state, placement, legal[0]!);
  }
  delete state.pendingTokenPlacement;
}

export function playUnitTokenBatch({ state, item }: ResolveContext, specId: string, count: number, playerId = item.controllerId): void {
  if (TOKEN_CREATION_SPECS[specId]?.cardType !== "Unit" || !Number.isSafeInteger(count) || count < 0) {
    throw new Error(`Invalid unit token batch ${specId} × ${count}`);
  }
  const placement: Placement = { playerId, specId, remaining: count, chainItemId: item.chainItemId };
  if (item.fromFacedown || item.triggerPlayedFromFacedown) {
    const field = state.battlefields[item.facedownOriginField ?? item.triggerEventBattlefieldIndex ?? -1];
    if (!field || getCardDefinition(field.cardEntityId)?.unitsCannotBePlayedHere || unitsRestrictedToBase(state, playerId)) return;
    placement.requiredField = field.index;
  }
  continuePlacement(state, placement);
}

export function tokenPlacementAnswers(state: GameState, player: PlayerId): Answer[] {
  const placement = state.pendingTokenPlacement;
  if (!placement || player !== placement.playerId) return [];
  return placement.resolutionChoices ?? placementChoices(state, placement);
}

export function answerTokenPlacement(state: GameState, action: Answer): void {
  const placement = state.pendingTokenPlacement!;
  if (placement.resolutionChoices) {
    const item = state.chain.find(entry => entry.chainItemId === placement.chainItemId)!;
    (item.tokenPlayAnswers ??= []).push({ ...action });
    delete state.pendingTokenPlacement;
    return;
  }
  place(state, placement, action);
  continuePlacement(state, placement);
}
