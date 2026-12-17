/**
 * this-turn ledger (本回合账本) — F-B unit deaths + TURN-HISTORY facts.
 *
 * One read point (`turnLedgerOf` / the `turnLedgerCount*` helpers) and one reset point
 * (`clearTurnLedgers`, called from the Ending Phase in turn.ts, 317.2.c) for the "this turn"
 * facts that cards print: "if a unit died this turn", "if you've gained XP this turn",
 * "if you've discarded a card this turn", "if you spent 4 or more Energy to play a spell this
 * turn", and so on.
 *
 * Two gates, both hash-neutral for games that do not read a fact:
 *   - `GameState.turnLedgerActive` (F-B): set when a deck card reads the unit-death ledger.
 *     Unit deaths are then recorded in `unitsDiedControlled`.
 *   - `GameState.turnLedgerReads` (TURN-HISTORY): the facts read by the cards in either deck.
 *     A producer writes its fact only when that fact is listed. Derived from each card's
 *     declared condition fields by `turnLedgerFactsOfDefinition` (game.ts::createGame).
 *
 * Facts already recorded elsewhere are NOT duplicated here: spells/units played this turn are
 * `PlayerState.cardsPlayedThisTurn` (legion.ts), Move counts are `GameState.movesThisTurn`
 * (effects.ts recordMove), Beginning-Phase deaths are `unitDiedInBeginningPhaseThisTurn`
 * (Shadow Watcher).
 */
import { getCardDefinition, type CardDefinition } from "./carddefs.js";
import { hasEffectiveType, isFaceUpUnit } from "./unit-type.js";
import type { CardInstance, GameState, PlayerId, PlayerState, TurnLedger, TurnLedgerFact } from "./types.js";
import { battlefieldCostReductionFor, markBattlefieldCostReduction } from "./cost-modification.js";

export function playedSpellThisTurn(state: GameState, player: PlayerId, exceptInstanceId?: string): boolean {
  const played = new Set(state.players[player].cardsPlayedThisTurn
    .filter(entry => entry.turnNumber === state.turnCount && entry.instanceId !== exceptInstanceId)
    .map(entry => entry.instanceId));
  if (played.size === 0) return false;
  if (state.chain.some(item => item.itemType === "spell" && played.has(item.instanceId))) return true;
  const isPlayedSpell = (card: CardInstance) => card.cardType === "Spell" && played.has(card.instanceId);
  return state.players.some(owner => [owner.trash, owner.banishment, owner.hand, owner.mainDeck, owner.base]
    .some(zone => zone.some(isPlayedSpell)))
    || state.battlefields.some(field => field.units.some(isPlayedSpell) || field.facedownCards?.some(isPlayedSpell));
}

const EMPTY_LEDGER: Readonly<TurnLedger> = Object.freeze({ unitsDiedControlled: 0 });

/** The current-turn ledger of `playerId`; a missing record reads as all-zero. */
export function turnLedgerOf(state: GameState, playerId: PlayerId): Readonly<TurnLedger> {
  return state.players[playerId]?.turnLedger ?? EMPTY_LEDGER;
}

/** Is `fact` written in this game (some deck card reads it)? */
export function turnLedgerFactRead(state: GameState, fact: TurnLedgerFact): boolean {
  return state.turnLedgerReads?.includes(fact) === true;
}

/**
 * The facts a card definition reads (its declared condition fields). `unit-died-this-turn`
 * (Towering Pairofant) is deliberately NOT listed: it keeps its F-B gate (`turnLedgerActive`), so
 * its game's `turnLedgerReads` stays absent and its serialised state does not change.
 */
export function turnLedgerFactsOfDefinition(def: CardDefinition): TurnLedgerFact[] {
  const facts: TurnLedgerFact[] = [];
  if (def.ledgerCostReduction) facts.push(def.ledgerCostReduction.fact);
  if (def.alternateHandPrice) facts.push("maxEnergySpentOnSpell");
  if (def.playOnlyToConqueredField) facts.push("conqueredFields");
  if (def.triggeredAbilities?.some(ability => ability.unlessSourceConqueredThisTurn)) facts.push("conqueringUnits");
  if (def.firstFriendlyGearAbilityDiscount) facts.push("gearActivations");
  if (def.mightIfTurnLedger !== undefined) facts.push(def.mightIfTurnLedger.fact);
  if (def.keywordsIfTurnLedger !== undefined) facts.push(def.keywordsIfTurnLedger.fact);
  if (def.entersReadyIf === "friendly-unit-or-gear-died-this-turn") {
    facts.push("unitsDiedControlled", "gearDiedControlled");
  }
  if (def.triggeredAbilities?.some(ability => ability.drawnNthThisTurn !== undefined) === true) facts.push("cardsDrawnThisTurn");
  return facts;
}

/**
 * 383.3.a / 428: a Unit that was controlled by `controllerId` died this turn. Called from
 * the single unconditional death exit (effects.ts::killBoardCard), once per Unit death.
 * Written only in games whose decks read the ledger (`GameState.turnLedgerActive`), so all
 * other games write nothing and keep their semantic hash.
 */
export function recordUnitDiedThisTurn(state: GameState, controllerId: PlayerId): void {
  if (state.turnLedgerActive !== true) return;
  const player = state.players[controllerId];
  const count = (player.turnLedger?.unitsDiedControlled ?? 0) + 1;
  player.turnLedger = { ...player.turnLedger, unitsDiedControlled: count };
}

/** TURN-HISTORY — 383.3.a: a Gear controlled by `controllerId` died this turn (non-replaced, board-to-trash). */
export function recordGearDiedThisTurn(state: GameState, controllerId: PlayerId): void {
  if (!turnLedgerFactRead(state, "gearDiedControlled")) return;
  const player = state.players[controllerId];
  const count = (player.turnLedger?.gearDiedControlled ?? 0) + 1;
  player.turnLedger = { ...player.turnLedger, gearDiedControlled: count };
}

/** TURN-HISTORY — the controller gained `amount` XP this turn (addXpEffect is the single gain site). */
export function recordXpGainedThisTurn(state: GameState, playerId: PlayerId, amount: number): void {
  if (amount <= 0 || !turnLedgerFactRead(state, "xpGained")) return;
  const player = state.players[playerId];
  const total = (player.turnLedger?.xpGained ?? 0) + amount;
  player.turnLedger = { ...player.turnLedger, xpGained: total };
}

/** TURN-HISTORY — `playerId` discarded one card from hand this turn (single discard-to-trash producer). */
export function recordCardDiscardedThisTurn(state: GameState, playerId: PlayerId): void {
  if (!turnLedgerFactRead(state, "cardsDiscarded")) return;
  const player = state.players[playerId];
  const count = (player.turnLedger?.cardsDiscarded ?? 0) + 1;
  player.turnLedger = { ...player.turnLedger, cardsDiscarded: count };
}

/**
 * TURN-HISTORY — `playerId` paid `energy` Energy as the base cost of a Spell this turn. Keeps the
 * maximum over the turn's Spells ("if you spent N or more to play a spell this turn" is one
 * Spell paying N or more). Called only after the payment has succeeded.
 */
export function recordSpellEnergySpentThisTurn(state: GameState, playerId: PlayerId, energy: number): void {
  if (energy <= 0 || !turnLedgerFactRead(state, "maxEnergySpentOnSpell")) return;
  const player = state.players[playerId];
  const best = Math.max(player.turnLedger?.maxEnergySpentOnSpell ?? 0, energy);
  player.turnLedger = { ...player.turnLedger, maxEnergySpentOnSpell: best };
}

/**
 * The this-turn count of `fact` for `playerId` (0 when unwritten). Read live; never cached.
 * `unitsDiedControlled` is the controlled-unit count; `maxEnergySpentOnSpell` is a maximum.
 */
export function turnLedgerCount(state: GameState, playerId: PlayerId, fact: TurnLedgerFact): number {
  const value = turnLedgerOf(state, playerId)[fact];
  return Array.isArray(value) ? value.length : value ?? 0;
}

export function recordBattlefieldPlay(state: GameState, actor: PlayerId, card: CardInstance, battlefieldIndex?: number): void {
  if (battlefieldIndex === undefined) return;
  if (battlefieldCostReductionFor(state, actor, card.cardType, battlefieldIndex)) {
    markBattlefieldCostReduction(state, actor, battlefieldIndex);
  }
  if (!turnLedgerFactRead(state, "battlefieldPlays")) return;
  const cardTypes = (["Unit", "Gear"] as const).filter(type => hasEffectiveType(card, type));
  if (!cardTypes.length) return;
  const ledger = state.players[actor].turnLedger ??= {};
  (ledger.battlefieldPlays ??= []).push({ instanceId: card.instanceId, battlefieldIndex, cardTypes });
}

export function unitsRestrictedToBase(state: GameState, actor: PlayerId): boolean {
  return state.battlefields.some(field => field.units.some(source => isFaceUpUnit(source) && source.controllerId !== actor &&
    getCardDefinition(source.copiedRulesEntityId ?? source.entityId)?.opponentsPlayUnitsOnlyToBaseAtBattlefield));
}

export function permitsPlayDestination(state: GameState, actor: PlayerId, card: Pick<CardInstance, "entityId" | "cardType">, destination?: number): boolean {
  if (destination !== undefined && card.cardType === "Unit" && unitsRestrictedToBase(state, actor)) return false;
  return !getCardDefinition(card.entityId)?.playOnlyToConqueredField ||
    (destination !== undefined && turnLedgerOf(state, actor).conqueredFields?.includes(destination) === true);
}

export function recordGearActivation(state: GameState, actor: PlayerId, source: CardInstance): number | undefined {
  if (!turnLedgerFactRead(state, "gearActivations") || !hasEffectiveType(source, "Gear")) return;
  const ledger = state.players[actor].turnLedger ??= {};
  return (ledger.gearActivations ??= []).push(source.instanceId);
}

export function firstGearActivationDiscount(state: GameState, actor: PlayerId): number {
  if (!turnLedgerFactRead(state, "gearActivations") || turnLedgerCount(state, actor, "gearActivations")) return 0;
  return state.battlefields.reduce((sum, field) => sum + (field.controllerId === actor ?
    getCardDefinition(field.cardEntityId)?.firstFriendlyGearAbilityDiscount ?? 0 : 0), 0);
}

export function recordPowerSpent(player: PlayerState, amount: number): void {
  const spent = player.turnLedger?.powerSpent;
  if (spent !== undefined && amount > 0) player.turnLedger = { ...player.turnLedger, powerSpent: spent + amount };
}

/** Whether any Unit died this turn, on either side of the Board. */
export function unitDiedThisTurn(state: GameState): boolean {
  return turnLedgerCount(state, 0, "unitsDiedControlled") + turnLedgerCount(state, 1, "unitsDiedControlled") > 0;
}

/**
 * DRAW-ORDINAL — 414.1 / 414.2: `playerId` drew `count` cards in one draw group. Counts only this player's
 * own draws (the opponent's draws write the opponent's ledger). Returns the count before and after the group,
 * or undefined when no deck reads the fact (no write, hash-neutral). Called from the single draw-group
 * producer (occurrences.ts::recordDrawGroup), so Draw Phase, effect draws and Burn Out replacement draws all count.
 */
export function recordCardsDrawnThisTurn(
  state: GameState, playerId: PlayerId, count: number,
): { before: number; after: number } | undefined {
  if (count <= 0 || !turnLedgerFactRead(state, "cardsDrawnThisTurn")) return undefined;
  const player = state.players[playerId];
  const before = player.turnLedger?.cardsDrawnThisTurn ?? 0;
  const after = before + count;
  player.turnLedger = { ...player.turnLedger, cardsDrawnThisTurn: after };
  return { before, after };
}

/** 317.2: the ledger is "this turn" only. Delete (not zero) so untouched games hash unchanged. */
export function clearTurnLedgers(state: GameState): void {
  delete state.deathRecallGrants;
  for (const player of state.players) {
    if (turnLedgerFactRead(state, "powerSpent")) player.turnLedger = { powerSpent: 0 };
    else delete player.turnLedger;
  }
}
