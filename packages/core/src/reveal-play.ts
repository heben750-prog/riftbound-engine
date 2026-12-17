/**
 * Void Rush (sfd-188-221) — dedicated "reveal, banish one, then play it" window.
 *
 * Rules text (official errata SFERRATA-20260113-15, supersedes the 20260909 snapshot):
 *   "Reveal the top 2 of your Main Deck. You may banish one, then play it,
 *    reducing its cost by [2]. Draw any you didn't banish."
 *
 *  - 425.1 / 425.3.a: the reveal is a SNAPSHOT of the top (up to) 2 cards, opened
 *    through `look-hand.ts::openDeckReveal` (id `void-rush:<chainItemId>:<ownerId>`)
 *    and closed LAST in a `finally` (424.1.a.3). A Main Deck holding fewer than 2
 *    cards reveals what it has; an EMPTY deck reveals nothing and nothing pauses.
 *    Revealing never causes Burn Out (432.1.c / 417.4).
 *  - Pause: first pass writes ONLY the reveal and `GameState.pendingRevealPlay`,
 *    then throws `DiscardPauseSignal` (the same unwinding the other windows use).
 *    The answer is `chooseRevealPlay { instanceId | null }`; `null` = banish none.
 *    The answer is stored on the Chain item (`revealPlayAnswer`, presence = answered)
 *    and resolution resumes ONCE.
 *  - Banish the chosen card, attempt its reduced-price play, then draw the other revealed
 *    cards top-first. A failed play leaves the chosen card in Banishment.
 *  - Legal-action order: candidates in top-first order, then "banish none", then concede.
 *  - Fail closed: wrong player / chainItemId / no pending / card not in the reveal /
 *    already banished / unsupported form / a dangling pending are all rejected and the
 *    state is untouched; a dangling pending (item not on the Chain, reveal not open)
 *    offers concede only.
 */
import type { Action, CardInstance, ChainItem, ChooseRevealPlayAction, GameState, PlayerId, PlayResourcePrice } from "./types.js";
import { getCardDefinition, type ResolveContext } from "./carddefs.js";
import { moveCardToZone } from "./effects.js";
import { isTokenEntityId } from "./token-identity.js";
import { playFromZoneRejection, playUnitFromZone, type PlayFromZoneDestination } from "./play-from-zone.js";
import { closePlayTimeWindow, openPlayTimeWindow } from "./play-time-window.js";
import type { Rng } from "./rng.js";
import { resolveNewestFinalized } from "./timing.js";
import { attachCardToUnit, findBoardCard } from "./gear.js";
import { freePlayBlocker } from "./cards-blind-fury.js";
import { choicesForInstructedPlay, hasGrantedPlayChoice, hasInstructedPlay, resolveInstructedPlay, type PlayInstruction } from "./play-instruction.js";
import { declaredNameTagChoice, forcedPlayRejection, forcePlayUnitFromHand } from "./actions.js";
import { DiscardPauseSignal } from "./discard.js";
import { stableStringify } from "./rng.js";

/** Void Rush: "reducing its cost by [2]" (Energy). */
export const REVEAL_PLAY_ENERGY_REDUCTION = 2;

/** Deterministic reveal id (replay-stable; 108.7.d). */
export function revealPlayRevealId(chainItemId: string, ownerId: PlayerId): string {
  return `void-rush:${chainItemId}:${ownerId}`;
}

function revealRecord(state: GameState, revealId: string | undefined) {
  return (state.deckReveals ?? []).find((record) => record.revealId === revealId);
}

/** The Chain item a pause belongs to, only while it is still unanswered and on the Chain. */
function pausedItem(state: GameState): ChainItem | undefined {
  const pending = state.pendingRevealPlay;
  if (pending === undefined) return undefined;
  const item = state.chain.find((entry) => entry.chainItemId === pending.chainItemId);
  if (item === undefined || (item.revealPlayAnswer !== undefined && !pending.zonePool?.asSeen)) return undefined;
  if (pending.zonePool) return item;
  if (pending.banished) {
    return state.players[pending.banished.owner].banishment.some(card => card.instanceId === pending.banished!.instanceId) ? item : undefined;
  }
  if (revealRecord(state, pending.revealId) === undefined) return undefined;
  return item;
}

/** True when `pendingRevealPlay` exists but its item / reveal is gone (only concede is legal). */
export function isDanglingRevealPlay(state: GameState): boolean {
  return state.pendingRevealPlay !== undefined && pausedItem(state) === undefined;
}

/**
 * Cards the controller may banish-and-play: revealed (snapshot order = top-first),
 * still in the owner's Main Deck. A banish-then-play instruction makes this a BANISH choice:
 * play legality is checked only after that independent instruction has happened.
 * Other consumers retain their supported-play-form filter (Option Y).
 */
export function revealPlayCandidates(state: GameState): CardInstance[] {
  const pending = state.pendingRevealPlay;
  if (pending === undefined) return [];
  const record = revealRecord(state, pending.revealId);
  if (record === undefined) return [];
  const deck = state.players[record.ownerId].mainDeck;
  const out: CardInstance[] = [];
  for (const id of record.cardInstanceIds) {
    const card = deck.find((c) => c.instanceId === id);
    if (card === undefined) continue; // left the deck: not offered
    if (!pending.banishThenPlay && freePlayBlocker(state, card, pending.playerId) !== undefined) continue;
    if (pending.unitsOnly === true && card.cardType !== "Unit") continue;
    out.push(card);
  }
  return out;
}

/** Open the pause. The caller opened the reveal first and throws `DiscardPauseSignal` afterwards. */
export function beginRevealPlay(
  state: GameState,
  chainItemId: string,
  playerId: PlayerId,
  revealId: string,
  sourceEntityId: string,
  options?: {
    readonly unitsOnly?: true;
    readonly banishThenPlay?: true;
    readonly placeHereBattlefieldIndex?: number;
  },
): void {
  if (state.pendingRevealPlay !== undefined) {
    throw new Error(`reveal-play: a pause is already pending on ${state.pendingRevealPlay.chainItemId}`);
  }
  if (options?.placeHereBattlefieldIndex !== undefined && options.banishThenPlay !== true) {
    throw new Error("reveal-play: placeHereBattlefieldIndex is only meaningful for a banishThenPlay pause");
  }
  state.pendingRevealPlay = {
    chainItemId, playerId, revealId, sourceEntityId,
    // Written only when requested, so every other pause serializes exactly as before.
    ...(options?.unitsOnly === true ? { unitsOnly: true as const } : {}),
    ...(options?.banishThenPlay === true ? { banishThenPlay: true as const } : {}),
    ...(options?.placeHereBattlefieldIndex !== undefined ? { placeHereBattlefieldIndex: options.placeHereBattlefieldIndex } : {}),
  };
}

/** Every legal answer for the pending pause (candidates top-first, then `null`). Empty when dangling. */
export function enumerateRevealPlayAnswers(state: GameState): Array<string | null> {
  return [...new Set(enumerateRevealPlayChoices(state).map(choice => choice.instanceId))];
}

/**
 * Every legal answer as a full action payload. For a pause with a `placeHereBattlefieldIndex`, each
 * Unit candidate is offered twice: to Base (no flag) and to the Battlefield (`placeHere`). Other
 * pauses produce exactly the `enumerateRevealPlayAnswers` list, with no flag.
 */
type RevealChoice = NonNullable<ChainItem["revealPlayAnswer"]>;
type Play = NonNullable<RevealChoice["play"]>;

function beforePayment({ additionalCostPaid, additionalCostDeclined, additionalCostTargetId, additionalCostTargetIds, energyCredits, ...play }: Play): Play {
  return play;
}

function startChild(state: GameState, parent: ChainItem, owner: PlayerId, instruction: PlayInstruction, play: Play): void {
  const source = { ...parent, controllerId: play.player };
  if (instruction.from !== "chain") {
    const card = state.players[owner][instruction.from].find(entry => entry.instanceId === play.instanceId);
    const def = card && getCardDefinition(card.entityId);
    if (def?.cost.additionalCost) {
      state.pendingPlay = { action: play, playerId: play.player, kind: def.cost.additionalCost.kind,
        instructed: { parentId: parent.chainItemId, owner, instruction } };
      const choices = def.playTimeChoices?.filter(choice => choice.kind === "additional-cost");
      if (choices?.length) openPlayTimeWindow(state, { instanceId: play.instanceId, playerId: play.player, choices });
      return;
    }
  }
  resolveInstructedPlay(state, source, owner, instruction, play);
}

export function instructedPaymentChoices(state: GameState): { answer: Action; play: Play }[] {
  const pending = state.pendingPlay;
  if (!pending?.instructed) return [];
  const { owner, instruction, parentId } = pending.instructed;
  const parent = state.chain.find(item => item.chainItemId === parentId);
  if (!parent) return [];
  const player = pending.playerId;
  const selected = stableStringify(pending.action);
  const prices = new Map<Play, PlayResourcePrice>();
  const plays = choicesForInstructedPlay(state, { ...parent, controllerId: player }, owner, instruction, pending.action.instanceId, prices);
  const answers: { answer: Action; play: Play }[] = [];
  for (const play of plays) {
    if (stableStringify(beforePayment(play)) !== selected) continue;
    const credits = play.energyCredits === undefined ? {} : { energyCredits: play.energyCredits };
    const answer: Action = play.additionalCostDeclined ? { type: "declineAdditionalCost", player }
      : play.additionalCostTargetId ? { type: "chooseAdditionalCostTarget", player, instanceId: play.additionalCostTargetId }
      : { type: "payAdditionalCost", player, ...(play.additionalCostTargetIds && { instanceIds: play.additionalCostTargetIds }), ...credits };
    const price = prices.get(play);
    answers.push({ answer: price ? { ...answer, price } : answer, play });
    for (const choice of state.playTimeWindow?.choices ?? []) {
      answers.push({ play, answer: play.additionalCostDeclined ? { type: "declinePlayTimeOption", player, choiceId: choice.id }
        : { type: "choosePlayTimeOption", player, choiceId: choice.id, ...(play.additionalCostTargetId && { instanceId: play.additionalCostTargetId }), ...credits } });
    }
  }
  return answers;
}

export function finishInstructedPayment(state: GameState, play: Play): void {
  const { parentId, owner, instruction } = state.pendingPlay!.instructed!;
  const item = state.chain.find(entry => entry.chainItemId === parentId)!;
  delete state.pendingPlay;
  if (state.playTimeWindow) closePlayTimeWindow(state);
  resolveInstructedPlay(state, { ...item, controllerId: play.player }, owner, instruction, play);
}
const freeBanishedPlay = { from: "banishment", ignore: "all", destination: "ordinary" } as const;

export function electGrantedPlay(state: GameState, item: ChainItem, card: CardInstance, instruction: PlayInstruction, player = item.controllerId): boolean {
  const forcedTag = instruction.destination === "forcedBattlefield" && declaredNameTagChoice(getCardDefinition(card.entityId))?.gainOneOf;
  if (instruction.destination !== "forcedBattlefield" && getCardDefinition(card.entityId)?.cost.additionalCost) {
    if (item.revealPlayAnswer?.play?.instanceId === card.instanceId) return true;
    delete item.revealPlayAnswer;
    offerZonePlay(state, { ...item, controllerId: player }, instruction, [card], { pendingPayment: true });
    return true;
  }
  const grantedChoice = forcedTag || hasGrantedPlayChoice(state, player, card);
  const ordinaryUnit = instruction.from === "banishment" && instruction.destination === "ordinary" && card.cardType === "Unit";
  if (!grantedChoice && !ordinaryUnit) return false;
  const source = { ...item, controllerId: player };
  const choices = choicesForInstructedPlay(state, source, card.ownerId, instruction, card.instanceId);
  if (!grantedChoice && !choices.some(play => play.battlefieldIndex !== undefined)) return false;
  if (choices.length > 1) {
    delete item.revealPlayAnswer;
    offerZonePlay(state, source, instruction, [card]);
  }
  if (choices[0]) resolveInstructedPlay(state, source, card.ownerId, instruction, choices[0]);
  return true;
}

export function remainingAfterRevealedPlay(state: GameState, item: ChainItem, revealId: string): CardInstance[] | undefined {
  const play = item.revealPlayAnswer?.play;
  if (!play) return undefined;
  const record = revealRecord(state, revealId)!;
  const deck = state.players[record.ownerId].mainDeck;
  return record.cardInstanceIds.filter(id => id !== play.instanceId).flatMap(id => deck.filter(card => card.instanceId === id));
}

export function playForcedHandUnit(state: GameState, item: ChainItem, owner: PlayerId, instanceId: string, battlefieldIndex: number): string | undefined {
  if (item.revealPlayAnswer?.play?.instanceId === instanceId) return;
  const rejection = forcedPlayRejection(state, owner, instanceId, battlefieldIndex);
  if (rejection) return rejection;
  const card = state.players[owner].hand.find(candidate => candidate.instanceId === instanceId)!;
  if (!electGrantedPlay(state, item, card, { from: "hand", destination: "forcedBattlefield", requiredField: battlefieldIndex }, owner)) {
    return forcePlayUnitFromHand(state, owner, instanceId, battlefieldIndex);
  }
}

export function banishThenPlay(ctx: ResolveContext, unit: CardInstance, player: PlayerId, destination: PlayFromZoneDestination, label: string, ordinary = false): void {
  if (ctx.item.revealPlayAnswer?.play) return;
  if (isTokenEntityId(unit.entityId)) {
    moveCardToZone(ctx.state, unit, "banishment", { banishSource: label });
    return;
  }
  const options = { playerId: player, instanceId: unit.instanceId, from: "banishment" as const, destination, ignore: "all" as const };
  const instruction = { from: options.from, ignore: options.ignore, destination: ordinary ? "ordinary" as const : "base" as const,
    ...(destination.kind === "battlefield" && { requiredField: destination.battlefieldIndex }) };
  const check = playFromZoneRejection(ctx.state, unit, hasGrantedPlayChoice(ctx.state, player, unit) ? { ...options, payAccelerate: false } : options);
  if (!check.supported && check.reason === "additional-cost-choice") {
    const preview = structuredClone(ctx.state);
    const child = findBoardCard(preview, unit.instanceId)!;
    moveCardToZone(preview, child, "banishment", { banishSource: label });
    if (!hasInstructedPlay(preview, player, child, instruction)) return;
  } else if (!check.supported) {
    ctx.log(`${label}: ${unit.instanceId} cannot be played (${check.reason ?? "unknown"}) — nothing banished`);
    return;
  }
  moveCardToZone(ctx.state, unit, "banishment", { banishSource: label });
  if (!electGrantedPlay(ctx.state, ctx.item, unit, instruction, player)) playUnitFromZone(ctx.state, options);
  ctx.log(`${label}: banished ${unit.instanceId}, then ${player} played it (costs ignored, 356.1)`);
}

export function offerZonePlay(state: GameState, item: ChainItem, instruction: PlayInstruction, cards: readonly CardInstance[], options?: { optional: true; asSeen?: true } | { pendingPayment: true }): void {
  const candidates = cards.map(card => ({ instanceId: card.instanceId, owner: card.ownerId }));
  if (!candidates.some(card => choicesForInstructedPlay(state, item, card.owner, instruction, card.instanceId).length)) return;
  state.pendingRevealPlay = { chainItemId: item.chainItemId, playerId: item.controllerId, sourceEntityId: item.entityId,
    zonePool: { instruction, candidates, ...options } };
  throw new DiscardPauseSignal();
}

export function continueInstructedPlays(state: GameState, item: ChainItem): void {
  const steps = item.instructedPlays!;
  while (steps.length) {
    const step = steps[0]!;
    state.pendingRevealPlay = { chainItemId: item.chainItemId, playerId: step.chooser, sourceEntityId: item.entityId,
      zonePool: { instruction: step.instruction, candidates: step.candidates, optional: step.optional } };
    const choices = enumerateRevealPlayChoices(state).filter(choice => choice.play);
    const only = choices[0]?.play;
    if (only && (step.optional || choices.length > 1 || only.targetInstanceIds?.length || only.additionalCostPaid || only.discardInstanceId || only.discardPayerIds || only.chosenMode)) throw new DiscardPauseSignal();
    delete state.pendingRevealPlay;
    steps.shift();
    const play = choices[0]?.play;
    if (play) {
      const owner = step.candidates.find(card => card.instanceId === play.instanceId)!.owner;
      startChild(state, item, owner, step.instruction, play);
      if (childPlayOutstanding(state, item)) return;
    }
  }
  delete item.instructedPlays;
}

function childPlayOutstanding(state: GameState, parent: ChainItem): boolean {
  if (state.chain.at(-1) === parent && !state.pendingPlay && !state.pendingWeaponmaster && !state.pendingGearCopy) return false;
  parent.awaitingInstructedChild = true;
  return true;
}

export function offerBanishedPlay(state: GameState, item: ChainItem, card: CardInstance, revealId: string, minimumChoices: number): void {
  const plays = choicesForInstructedPlay(state, item, card.ownerId, freeBanishedPlay, card.instanceId);
  if (plays.length < minimumChoices) return;
  state.pendingRevealPlay = { playerId: item.controllerId, chainItemId: item.chainItemId, revealId, sourceEntityId: item.entityId,
    banished: { instanceId: card.instanceId, owner: card.ownerId } };
  throw new DiscardPauseSignal();
}

export function enumerateRevealPlayChoices(state: GameState): RevealChoice[] {
  const item = pausedItem(state);
  if (!item) return [];
  const pending = state.pendingRevealPlay!;
  if (pending.zonePool) {
    const { candidates, instruction, optional } = pending.zonePool;
    const source = { ...item, controllerId: pending.playerId, ...(pending.zonePool.asSeen && { fromFacedown: undefined }) };
    const choices: RevealChoice[] = candidates.flatMap(({ instanceId, owner }) => choicesForInstructedPlay(state, source, owner, instruction, instanceId)
      .map(play => ({ instanceId, play })));
    if (item.instructedPlays || pending.zonePool.pendingPayment) {
      const distinct = new Map<string, RevealChoice>();
      for (const { instanceId, play } of choices) {
        const choice = { instanceId, play: beforePayment(play!) };
        distinct.set(stableStringify(choice), choice);
      }
      choices.splice(0, choices.length, ...distinct.values());
    }
    if (optional) choices.push({ instanceId: null });
    return choices;
  }
  if (pending.banished) {
    const { owner, instanceId } = pending.banished;
    return choicesForInstructedPlay(state, item, owner, freeBanishedPlay, instanceId).map(play => ({ instanceId, play }));
  }
  const out: Array<{ instanceId: string | null; placeHere?: true }> = [];
  for (const card of revealPlayCandidates(state)) {
    out.push({ instanceId: card.instanceId });
    if (pending.placeHereBattlefieldIndex !== undefined && card.cardType === "Unit") {
      out.push({ instanceId: card.instanceId, placeHere: true });
    }
  }
  out.push({ instanceId: null });
  return out;
}

export function validateRevealPlayAnswer(
  state: GameState,
  action: ChooseRevealPlayAction,
): { valid: true } | { valid: false; error: string } {
  const pending = state.pendingRevealPlay;
  if (pending === undefined) return { valid: false, error: "No reveal-play choice is pending" };
  if (pending.chainItemId !== action.chainItemId) {
    return { valid: false, error: `The pending reveal-play belongs to chain item ${pending.chainItemId}` };
  }
  if (pending.playerId !== action.player) {
    return { valid: false, error: `Only player ${pending.playerId} (the effect's controller) may answer the reveal-play` };
  }
  const item = pausedItem(state);
  if (item === undefined) {
    return {
      valid: false,
      error: `Reveal-play on ${pending.chainItemId} is stale (the item left the Chain, was already answered, or its Reveal is closed)`,
    };
  }
  if (pending.zonePool || pending.banished || action.play) {
    if (pending.zonePool?.optional && action.instanceId === null) {
      return action.play === undefined && action.placeHere === undefined ? { valid: true } : { valid: false, error: "Declining cannot specify a play" };
    }
    return (pending.zonePool || pending.banished) && !action.placeHere && enumerateRevealPlayChoices(state).some(choice => choice.instanceId === action.instanceId &&
      action.play && stableStringify(choice.play) === stableStringify(action.play)) ? { valid: true } : { valid: false, error: "Invalid instructed play" };
  }
  if (action.placeHere !== undefined && action.placeHere !== true) {
    return { valid: false, error: "placeHere, when present, must be true" };
  }
  if (action.placeHere === true) {
    if (pending.placeHereBattlefieldIndex === undefined) {
      return { valid: false, error: "placeHere is not offered by this reveal-play (no 'play it here' window)" };
    }
    if (action.instanceId === null) return { valid: false, error: "placeHere needs a revealed unit to play" };
  }
  if (action.instanceId === null) return { valid: true };
  if (typeof action.instanceId !== "string") {
    return { valid: false, error: "instanceId must be a revealed card id or null" };
  }
  const record = revealRecord(state, pending.revealId)!;
  if (!record.cardInstanceIds.includes(action.instanceId)) {
    return { valid: false, error: `${action.instanceId} is not among the revealed cards (425.3.a)` };
  }
  const ownerDeck = state.players[record.ownerId].mainDeck;
  const card = ownerDeck.find((c) => c.instanceId === action.instanceId);
  if (card === undefined) {
    return { valid: false, error: `${action.instanceId} is no longer in the Main Deck (already banished or moved)` };
  }
  if (!pending.banishThenPlay) {
    const blocker = freePlayBlocker(state, card, pending.playerId);
    if (blocker !== undefined) {
      return { valid: false, error: `${action.instanceId} cannot be banished-and-played by this instruction: ${blocker}` };
    }
  }
  if (pending.unitsOnly === true && card.cardType !== "Unit") {
    return { valid: false, error: `${action.instanceId} cannot be picked by this instruction: only Unit cards are playable from the Main Deck (148.1.a)` };
  }
  if (action.placeHere === true && card.cardType !== "Unit") {
    return { valid: false, error: `${action.instanceId} is not a Unit: only a Unit may be played to the Battlefield (Swarm Queen)` };
  }
  return { valid: true };
}

/**
 * Record a valid answer on the Chain item, close the pause and resume
 * resolution exactly once. A further pause raised while resuming (`DiscardPauseSignal`)
 * is the caller's to catch, as for every other window.
 */
export function applyRevealPlayAnswer(state: GameState, action: ChooseRevealPlayAction, rng?: Rng): void {
  const check = validateRevealPlayAnswer(state, action);
  if (!check.valid) throw new Error(`chooseRevealPlay: ${check.error}`);
  const item = state.chain.find((entry) => entry.chainItemId === action.chainItemId);
  if (item === undefined) throw new Error(`chooseRevealPlay: chain item ${action.chainItemId} vanished`);
  const pool = state.pendingRevealPlay?.zonePool;
  const banished = state.pendingRevealPlay?.banished;
  delete state.pendingRevealPlay;
  const step = item.instructedPlays?.[0];
  if (step && pool) {
    if (!action.play || (step.remaining ?? 1) <= 1) item.instructedPlays!.shift();
    else {
      step.remaining = step.remaining! - 1;
      step.candidates = step.candidates.filter(card => card.instanceId !== action.instanceId);
    }
  } else if (!pool?.asSeen) {
    item.revealPlayAnswer = action.placeHere === true
      ? { instanceId: action.instanceId, placeHere: true }
      : { instanceId: action.instanceId, ...(action.play && { play: structuredClone(action.play) }) };
  }
  if (banished && action.play) resolveInstructedPlay(state, item, banished.owner, freeBanishedPlay, action.play);
  if (pool && action.play) {
    const card = pool.candidates.find(candidate => candidate.instanceId === action.instanceId)!;
    if (step || pool.pendingPayment) startChild(state, item, card.owner, pool.instruction, action.play);
    else resolveInstructedPlay(state, { ...item, controllerId: action.player }, card.owner, pool.instruction, action.play);
    if (step?.attachTo) {
      const gear = findBoardCard(state, card.instanceId);
      const unit = findBoardCard(state, step.attachTo);
      if (gear && unit && gear.controllerId === unit.controllerId) attachCardToUnit(state, gear, unit, action.player);
    }
  }
  if (!childPlayOutstanding(state, item)) resolveNewestFinalized(state, rng);
}
