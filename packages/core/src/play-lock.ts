/**
 * Turn-scoped play prohibitions (Brynhir Thundersong, ogn-026-298 and Cataclysm, rad-084-167).
 *
 * Every route that puts a card into play AS A PLAY consults `cardPlayLockRejection` for the playing
 * player, so the lock cannot be bypassed by switching entry route:
 *  - player actions (`playCard` / `playFromHidden` / `playFromTrash` / `flowPlay`):
 *    actions.ts::validateAction + getLegalActionsWithDiagnostics;
 *  - low-level public entries that place a card as a play, each judged at its own entry (BRYNHIR-FIX2):
 *    play-from-hidden.ts::validatePlayFromHidden / applyPlayFromHidden, play-from-trash.ts::validatePlayFromTrash /
 *    applyPlayFromTrash, flow.ts::validateFlowPlay / applyFlowPlay (cardPlayLockRejection = validate channel;
 *    assertPlayAllowed = throwing apply channel, using the same rejection);
 *  - effect-made plays: play-from-zone.ts::playFromZoneRejection (=> playUnitFromZone and every
 *    caller's pre-check), actions.ts::forcedPlayRejection (=> forcePlayUnitFromHand),
 *    cards-blind-fury.ts::freePlayBlocker (=> freePlayBanished: Blind Fury / Void Rush / reveal-play).
 *
 * Rule basis: 350.1 (playing a card is a player's act, so the locked player is the one who PLAYS),
 * 383.4.a.1 (the lock is written when Brynhir's Play Effect resolves), 317.2.c (deleted at the
 * Expiration Step of the turn, turn.ts). Moving, Hiding, Equipping, activated abilities and tokens
 * created without being played are NOT plays and are not affected.
 *
 * No dependency on actions.ts, so low-level play primitives can import it without a cycle.
 */
import { UnsupportedRule } from "./effects.js";
import { facedownCardsAt } from "./hidden.js";
import { canonicalSpellName } from "./spell-name.js";
import type { CardDefinition } from "./carddefs.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";

type PlayCandidate = Pick<CardInstance, "instanceId"> & Partial<Pick<CardInstance, "cardType" | "entityId">>;

export function prohibitCardPlaysThisTurn(state: GameState, playerId: PlayerId, cardType?: CardDefinition["cardType"]): void {
  const locks = state.cantPlayCardsThisTurn ??= {};
  const current = locks[playerId];
  if (current === true) return;
  if (cardType === undefined) locks[playerId] = true;
  else if (!current?.includes(cardType)) locks[playerId] = [...(current ?? []), cardType].sort();
}

function playedCard(state: GameState, playerId: PlayerId, card: PlayCandidate): PlayCandidate {
  if (card.entityId && card.cardType) return card;
  const matches = (candidate: CardInstance) => candidate.instanceId === card.instanceId;
  const player = state.players[playerId];
  if (!player) return card;
  return player.hand.find(matches) ?? player.trash.find(matches) ?? player.banishment.find(matches) ??
    (player.championZone && matches(player.championZone) ? player.championZone : undefined) ??
    state.battlefields.flatMap(facedownCardsAt).find(candidate => candidate.controllerId === playerId && matches(candidate)) ?? card;
}

export function hasBattlefieldSpellProhibition(state: GameState, playerId: PlayerId, spellName?: string): boolean {
  return state.battlefields.some(field => field.units.some(unit => !unit.hidden && unit.controllerId !== playerId &&
    unit.modifiers?.some(modifier => modifier.stat === "battlefieldSpellProhibition" &&
      modifier.sourceEntityId === (unit.copiedRulesEntityId ?? unit.entityId) &&
      (spellName === undefined || modifier.spellName === spellName))));
}

export function cardPlayLockRejection(state: GameState, playerId: PlayerId, card?: PlayCandidate): string | undefined {
  const lock = state.cantPlayCardsThisTurn?.[playerId];
  if (lock === true) return `Player ${playerId} can't play cards this turn (opponent of a "can't play cards this turn" effect)`;
  if (!card) return undefined;
  const candidate = playedCard(state, playerId, card);
  if (candidate.cardType && lock?.includes(candidate.cardType)) return `Player ${playerId} can't play ${candidate.cardType.toLowerCase()}s this turn`;
  if (candidate.cardType === "Spell" && candidate.entityId) {
    const name = canonicalSpellName(candidate.entityId);
    if (hasBattlefieldSpellProhibition(state, playerId, name)) {
      return `Player ${playerId} can't play spells named ${name} while the source is at a battlefield`;
    }
  }
  return undefined;
}

export function cardPlayLockedFor(state: GameState, playerId: PlayerId, card?: PlayCandidate): boolean {
  return cardPlayLockRejection(state, playerId, card) !== undefined;
}

/**
 * Throwing form of the same judgement, for low-level `apply*` / placement primitives that have no
 * ValidationResult channel (350.1, 383.4.a.1, 317.2.c).
 */
export function assertPlayAllowed(state: GameState, playerId: PlayerId, card?: PlayCandidate): void {
  const lockError = cardPlayLockRejection(state, playerId, card);
  if (lockError !== undefined) {
    throw new UnsupportedRule("PlayLock", `${card === undefined ? "play" : `card ${card.instanceId}`} refused: ${lockError}`);
  }
}
