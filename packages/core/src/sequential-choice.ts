/**
 * R85 — Per-player sequential choice (1v1 minimal slice), first consumer:
 * Whirlwind — "Starting with the next player, each player may return a unit to
 * its owner's hand."
 *
 * Order: Turn Order starting with the player AFTER the spell's controller; in a
 * duel that is the opponent first, the controller second. Only 1v1 is built —
 * a game with more than two players needs a different `players` model and is
 * refused with UnsupportedRule rather than guessed.
 *
 * Candidates: any Unit on the Board (either player's — the printed text says
 * "a unit", not "your unit"). A Unit already returned by an earlier chooser is
 * no longer on the Board, so the "can the second player pick the same unit"
 * question never arises: it is simply not a candidate. No rule is invented.
 *
 * Pause: `pendingSequentialChoice` exists only while paused. Answering is
 * `chooseSequentialUnit` (instanceId, or null = decline). With no candidate for
 * the current chooser the chooser is skipped; with none for anyone the whole
 * instruction is skipped and nothing pauses. No RNG is consumed.
 */
import { isEquipmentGear } from "./quick-draw.js";
import { hasEffectiveType, isFaceUpUnit, isUnitInstance } from "./unit-type.js";
import { killBoardCard, moveCardToZone, UnsupportedRule } from "./effects.js";
import { attachedGearOf, attachCardToUnit, findBoardCard, armGearCopyChoice, killGear } from "./gear.js";
import { resolveNewestFinalized } from "./timing.js";
import { leBlancCopyCandidates } from "./cards-r85-leblanc-reflection.js";
import { legendZoneCardsOf } from "./legend-zone.js";
import type { Rng } from "./rng.js";
import type { CardInstance, ChainItem, ChooseResolutionOptionAction, ChooseSequentialUnitAction, FrozenSelection, GameState, PendingRetention, PlayerId } from "./types.js";

export function withResolutionOption<Option extends string>(state: GameState, item: ChainItem, playerId: PlayerId,
  options: readonly Option[], resolve: (option: Option) => void): void {
  if (item.resolutionOption === undefined) {
    if (state.pendingSequentialChoice) throw new Error("A sequential choice is already pending");
    state.pendingSequentialChoice = { kind: "resolutionOption", chainItemId: item.chainItemId, playerId, remaining: [],
      choiceId: state.totalActions, options: [...options] };
    return;
  }
  const answer = options.find(option => option === item.resolutionOption);
  if (answer === undefined) throw new Error(`Invalid resolution option on ${item.chainItemId}`);
  resolve(answer);
  delete item.resolutionOption;
}

/** Every Unit on the Board (base + battlefields), either controller. */
export function sequentialChoiceCandidates(state: GameState): CardInstance[] {
  const units: CardInstance[] = [];
  for (const player of state.players) {
    for (const card of player.base) if (isUnitInstance(card)) units.push(card);
  }
  for (const bf of state.battlefields) for (const unit of bf.units) units.push(unit);
  return units;
}

/** Turn Order starting with the player after `controller` (duel only). */
export function sequentialChoiceOrder(state: GameState, controller: PlayerId): PlayerId[] {
  if (state.players.length !== 2) {
    throw new UnsupportedRule(
      "sequentialChoice",
      "per-player sequential choice is implemented for 1v1 only (3-4 players unsupported)",
    );
  }
  return [(1 - controller) as PlayerId, controller];
}


//
// SERIAL in Turn Order starting with the TURN PLAYER (not the spell's
// controller): each player chooses and the kill is applied before the next
// player is asked. It is never a sealed simultaneous choice, never a fixed
// [0,1] order and never a weakest/average pick on the player's behalf.
// A player with no candidate has that sub-instruction Negated (D5): no pause, no
// Kill event; the others proceed; with nobody able, nothing pauses and the spell
// resolves with no effect. The choice is mandatory: `null` is rejected.

/** The permanents `playerId` may be made to kill: OWN Units or OWN Gear (controller-based). */
export function killOwnCandidates(state: GameState, playerId: PlayerId, scope: "unit" | "gear", battlefieldIndex?: number): CardInstance[] {
  if (battlefieldIndex !== undefined) {
    const field = state.battlefields[battlefieldIndex];
    if (!field) return [];
    if (scope === "unit") return field.units.filter(card => card.controllerId === playerId && isFaceUpUnit(card));
    return [...field.units, ...field.deployGears ?? []].filter(card => card.controllerId === playerId && hasEffectiveType(card, "Gear") && !card.hidden);
  }
  const out: CardInstance[] = [];
  const want = scope === "unit" ? "Unit" : "Gear";
  const consider = (card: CardInstance): void => {
    if (!card.hidden && hasEffectiveType(card, want) && card.controllerId === playerId && card.zone !== "trash") out.push(card);
  };
  for (const p of state.players) for (const card of p.base) consider(card);
  for (const bf of state.battlefields) {
    for (const card of bf.units) consider(card);
    for (const card of bf.deployGears ?? []) consider(card);
  }
  return [...new Set(out)];
}

/** Turn Order starting with the Turn Player (duel only). */
export function killOwnOrder(state: GameState): PlayerId[] {
  if (state.players.length !== 2) {
    throw new UnsupportedRule(
      "sequentialChoice",
      "per-player sequential kill is implemented for 1v1 only (3-4 players unsupported)",
    );
  }
  const first = state.turnPlayerId;
  return [first, (1 - first) as PlayerId];
}

/**
 * Open the serial kill pause for the first player (Turn Order from the Turn
 * Player) that has a candidate. Returns false when NOBODY has a candidate
 * (the whole effect has no effect); players without a candidate are skipped (D5).
 */
export function beginKillOwnChoice(state: GameState, chainItemId: string, scope: "unit" | "gear",
  order = killOwnOrder(state), battlefieldIndex?: number): boolean {
  if (state.pendingSequentialChoice !== undefined) {
    throw new Error(`sequentialChoice: a choice is already pending on ${state.pendingSequentialChoice.chainItemId}`);
  }
  for (let i = 0; i < order.length; i++) {
    if (killOwnCandidates(state, order[i]!, scope, battlefieldIndex).length > 0) {
      state.pendingSequentialChoice = {
        kind: "killOwn",
        scope,
        ...(battlefieldIndex !== undefined && { battlefieldIndex }),
        chainItemId,
        playerId: order[i]!,
        remaining: order.slice(i + 1),
      };
      return true;
    }
  }
  return false;
}

// ─── R85 Batch I — Twisted Fate Gambler: "an enemy unit here" / "an enemy unit" ───────
//
// A resolution-time CHOICE of the ability's controller (355.5.b: the branch, hence the choice, is only known
// after the rune is revealed). Opened only with >= 2 candidates (0 / 1 stay on the no-pause path in the card).
// Candidates are recomputed live and never stored; the pause is mandatory (no null).

/** Face-up enemy Units (relative to `controllerId`): at one Battlefield (Fury "here") or on the whole Board (Order). */
export function enemyUnitCandidates(
  state: GameState,
  controllerId: PlayerId,
  branch: "fury" | "order",
  battlefieldIndex?: number,
): CardInstance[] {
  const isEnemyUnit = (c: CardInstance): boolean => isUnitInstance(c) && !c.hidden && c.controllerId !== controllerId;
  if (branch === "fury") {
    if (battlefieldIndex === undefined) throw new Error("sequentialChoice: chooseEnemyUnit(fury) without a battlefieldIndex");
    const bf = state.battlefields[battlefieldIndex];
    return bf === undefined ? [] : bf.units.filter(isEnemyUnit);
  }
  const out: CardInstance[] = [];
  for (const player of state.players) for (const card of player.base) if (isEnemyUnit(card)) out.push(card);
  for (const bf of state.battlefields) for (const unit of bf.units) if (isEnemyUnit(unit)) out.push(unit);
  return out;
}

function chooseEnemyUnitCandidates(
  state: GameState,
  pending: { playerId: PlayerId; branch?: "fury" | "order"; battlefieldIndex?: number },
): CardInstance[] {
  if (pending.branch === undefined) throw new Error("sequentialChoice: chooseEnemyUnit without a branch");
  return enemyUnitCandidates(state, pending.playerId, pending.branch, pending.battlefieldIndex);
}

/** Open the enemy-unit pause for `controller`. Caller guarantees >= 2 candidates (0 / 1 never pause). */
export function beginChooseEnemyUnit(
  state: GameState,
  chainItemId: string,
  controller: PlayerId,
  branch: "fury" | "order",
  battlefieldIndex?: number,
): void {
  if (state.pendingSequentialChoice !== undefined) {
    throw new Error(`sequentialChoice: a choice is already pending on ${state.pendingSequentialChoice.chainItemId}`);
  }
  state.pendingSequentialChoice = {
    kind: "chooseEnemyUnit",
    chainItemId,
    playerId: controller,
    remaining: [],
    branch,
    ...(battlefieldIndex === undefined ? {} : { battlefieldIndex }),
  };
}

// ─── Emperor's Dais (sfd-207-221) — "return a unit you control here to its owner's hand" ───────
//
// Chosen at RESOLUTION (after the [1] cost is paid), never at trigger time: the candidates are the
// controller's face-up Units at the scoped Battlefield at the moment of the choice (355.10.a / 359.3.e.5).
// Mandatory once the cost is paid: the printed instruction has no "may" after the "pay [1]" clause.

/** Face-up Units `controllerId` controls at `battlefieldIndex` (live, never stored). */
export function ownUnitsHereCandidates(state: GameState, controllerId: PlayerId, battlefieldIndex: number): CardInstance[] {
  const bf = state.battlefields[battlefieldIndex];
  if (bf === undefined) return [];
  return bf.units.filter(
    (u) => isUnitInstance(u) && u.hidden !== true && u.zone === "battlefield" && u.controllerId === controllerId,
  );
}

/** Open the return pause for `controller`. Caller guarantees >= 2 candidates (0 / 1 never pause). */
export function beginReturnOwnUnitHereChoice(
  state: GameState,
  chainItemId: string,
  controller: PlayerId,
  battlefieldIndex: number,
): void {
  if (state.pendingSequentialChoice !== undefined) {
    throw new Error(`sequentialChoice: a choice is already pending on ${state.pendingSequentialChoice.chainItemId}`);
  }
  state.pendingSequentialChoice = { kind: "returnOwnUnitHere", chainItemId, playerId: controller, remaining: [], battlefieldIndex };
}

/** The candidates the CURRENT chooser may be offered (either kind). */
export function activeRetentionGroup(pending: PendingRetention): FrozenSelection | undefined {
  return (pending.runeOrders ?? pending.groups).find(group => group.chosen.length < group.count);
}

function remainingSelectionIds(group: FrozenSelection): string[] {
  return group.candidates.filter(id => !group.chosen.includes(id));
}

export function pendingSequentialCandidates(state: GameState): CardInstance[] {
  const pending = state.pendingSequentialChoice;
  if (pending === undefined || pending.kind === "nameSpell" || pending.kind === "resolutionOption") return [];
  if (pending.kind === "retainEach" || pending.kind === "orderedUnits") {
    const player = state.players[pending.playerId];
    const cards = [...player.hand, ...state.players.flatMap(owner => owner.runeBoard)];
    return remainingSelectionIds(activeRetentionGroup(pending)!).map(id =>
      findBoardCard(state, id) ?? cards.find(card => card.instanceId === id)!);
  }
  if (pending.kind === "transferEquipment") {
    const from = findBoardCard(state, pending.equipmentBearers!.from);
    const to = findBoardCard(state, pending.equipmentBearers!.to);
    return from && to ? attachedGearOf(state, from).filter(isEquipmentGear) : [];
  }
  if (pending.kind === "chooseEnemyUnit") return chooseEnemyUnitCandidates(state, pending);
  if (pending.kind === "copyUnitThere") return copyUnitThereCandidates(state, pending);
  if (pending.kind === "returnOwnUnitHere") return returnOwnUnitHereCandidates(state, pending);
  if (pending.kind === "recycleOwnRune") return [...state.players[pending.playerId]!.runeBoard];
  if (pending.kind === "readyLegend") return [...legendZoneCardsOf(state.players[pending.playerId]!)];
  if (pending.kind === "moveFriendlyUnitThere") return moveFriendlyUnitThereCandidates(state, pending);
  return pending.kind === "killOwn"
    ? killOwnCandidates(state, pending.playerId, pending.scope ?? "unit", pending.battlefieldIndex)
    : sequentialChoiceCandidates(state);
}

// ─── R85 — LeBlanc Deceiver: "it becomes a copy of ANOTHER UNIT THERE" ───────────
//
// The unit is a resolution-time CHOICE of the ability's controller (not a
// target): with >= 2 candidates the engine opens this MANDATORY pause and never
// picks. The Reflection token is only played AFTER the answer, so "another"
// holds by construction. No candidate => no pause (the copy is ignored, 359.3.e.5).

function returnOwnUnitHereCandidates(state: GameState, pending: { playerId: PlayerId; battlefieldIndex?: number }): CardInstance[] {
  if (pending.battlefieldIndex === undefined) throw new Error("sequentialChoice: returnOwnUnitHere without a battlefieldIndex");
  return ownUnitsHereCandidates(state, pending.playerId, pending.battlefieldIndex);
}

function copyUnitThereCandidates(state: GameState, pending: { battlefieldIndex?: number }): CardInstance[] {
  if (pending.battlefieldIndex === undefined) throw new Error("sequentialChoice: copyUnitThere without a battlefieldIndex");
  return leBlancCopyCandidates(state, pending.battlefieldIndex);
}

/** Open the copy-source pause for `controller`. Caller guarantees >= 2 candidates. */
export function beginCopyUnitThereChoice(
  state: GameState,
  chainItemId: string,
  controller: PlayerId,
  battlefieldIndex: number,
): void {
  if (state.pendingSequentialChoice !== undefined) {
    throw new Error(`sequentialChoice: a choice is already pending on ${state.pendingSequentialChoice.chainItemId}`);
  }
  state.pendingSequentialChoice = { kind: "copyUnitThere", chainItemId, playerId: controller, remaining: [], battlefieldIndex };
}

// ─── Sigil of the Storm (ogn-287-298) — "when you conquer here, recycle one of your runes" ───────
//
// MANDATORY (no "may"), so 1 rune is a forced choice and 0 runes is no pause (the instruction is ignored, 422.4).
// Chosen at RESOLUTION (355.10.f: "you must recycle one of your runes" is not a target). Candidates are the
// chooser's own Rune Board, recomputed live and never stored.

/** Open the rune pause for `controller`. Caller guarantees >= 2 candidates (0 / 1 never pause). */
export function beginRecycleOwnRuneChoice(state: GameState, chainItemId: string, controller: PlayerId): void {
  if (state.pendingSequentialChoice !== undefined) {
    throw new Error(`sequentialChoice: a choice is already pending on ${state.pendingSequentialChoice.chainItemId}`);
  }
  state.pendingSequentialChoice = { kind: "recycleOwnRune", chainItemId, playerId: controller, remaining: [] };
}

// ─── Hall of Legends (sfd-210-221) — "ready your legend" with 2+ Legends (355.10.g) ───────
//
// Chosen at RESOLUTION, after the [1] cost is paid: with 2+ Legends in the controller's Legend
// Zone the controller must choose ONE to ready (355.10.g). MANDATORY (no null). Candidates are the
// live Legend Zone, recomputed on every read and never stored. 0 / 1 Legends never pause.

/** Open the ready-legend pause for `controller`. Caller guarantees >= 2 Legends (0 / 1 never pause). */
export function beginReadyLegendChoice(state: GameState, chainItemId: string, controller: PlayerId): void {
  if (state.pendingSequentialChoice !== undefined) {
    throw new Error(`sequentialChoice: a choice is already pending on ${state.pendingSequentialChoice.chainItemId}`);
  }
  state.pendingSequentialChoice = { kind: "readyLegend", chainItemId, playerId: controller, remaining: [] };
}

// ─── Exemplar of Demacia (rad-155-167) — "move a friendly unit to that battlefield" ───────
//
// Chosen at RESOLUTION, after the optional [A] cost is paid (355.10.a): the controller picks ONE friendly Unit.
// A friendly Unit is one the controller controls (base or Battlefield). A Unit already at the destination is not
// a candidate (355.4.a: a Move's destination is not the unit's current Location). MANDATORY (no null). Candidates
// are recomputed live and never stored. A unique candidate is no choice, so it never pauses.

/** Face-up Units `controllerId` controls that may move to `battlefieldIndex` (355.4.a). Live, never stored. */
export function friendlyUnitsMoveCandidates(state: GameState, controllerId: PlayerId, battlefieldIndex: number): CardInstance[] {
  const isFriendlyMover = (u: CardInstance): boolean =>
    isUnitInstance(u) && u.hidden !== true && u.controllerId === controllerId;
  const out: CardInstance[] = [];
  for (const card of state.players[controllerId]?.base ?? []) if (isFriendlyMover(card)) out.push(card);
  for (const bf of state.battlefields) {
    for (const unit of bf.units) {
      if (isFriendlyMover(unit) && unit.battlefieldIndex !== battlefieldIndex) out.push(unit);
    }
  }
  return out;
}

function moveFriendlyUnitThereCandidates(state: GameState, pending: { playerId: PlayerId; battlefieldIndex?: number }): CardInstance[] {
  if (pending.battlefieldIndex === undefined) throw new Error("sequentialChoice: moveFriendlyUnitThere without a battlefieldIndex");
  return friendlyUnitsMoveCandidates(state, pending.playerId, pending.battlefieldIndex);
}

/** Open the move pause for `controller`. Caller guarantees >= 2 candidates (0 / 1 never pause). */
export function beginMoveFriendlyUnitThereChoice(
  state: GameState,
  chainItemId: string,
  controller: PlayerId,
  battlefieldIndex: number,
): void {
  if (state.pendingSequentialChoice !== undefined) {
    throw new Error(`sequentialChoice: a choice is already pending on ${state.pendingSequentialChoice.chainItemId}`);
  }
  state.pendingSequentialChoice = { kind: "moveFriendlyUnitThere", chainItemId, playerId: controller, remaining: [], battlefieldIndex };
}

/**
 * Open the pause for the first chooser that has a candidate. Returns false
 * (nothing opened) when nobody can choose — the instruction is then skipped.
 */
export function beginSequentialChoice(
  state: GameState,
  chainItemId: string,
  controller: PlayerId,
): boolean {
  if (state.pendingSequentialChoice !== undefined) {
    throw new Error(`sequentialChoice: a choice is already pending on ${state.pendingSequentialChoice.chainItemId}`);
  }
  const order = sequentialChoiceOrder(state, controller);
  if (sequentialChoiceCandidates(state).length === 0) return false;
  const [first, ...remaining] = order;
  state.pendingSequentialChoice = { kind: "returnUnit", chainItemId, playerId: first!, remaining };
  return true;
}

export function validateSequentialChoiceAnswer(
  state: GameState,
  action: ChooseSequentialUnitAction | ChooseResolutionOptionAction,
): { valid: true } | { valid: false; error: string } {
  const pending = state.pendingSequentialChoice;
  if (pending === undefined) return { valid: false, error: "No sequential choice is pending" };
  if (pending.kind === "nameSpell") return { valid: false, error: "Choose a spell name (762)" };
  if (pending.chainItemId !== action.chainItemId) {
    return { valid: false, error: `The pending choice belongs to chain item ${pending.chainItemId}` };
  }
  if (pending.playerId !== action.player) {
    return { valid: false, error: `Only player ${pending.playerId} may answer now` };
  }
  if (action.type === "chooseResolutionOption" || pending.kind === "resolutionOption") {
    return action.type === "chooseResolutionOption" && pending.kind === "resolutionOption" &&
      pending.choiceId === action.choiceId && pending.options.includes(action.option)
      ? { valid: true } : { valid: false, error: "Choose an offered option for the current instruction" };
  }
  if (pending.kind === "retainEach" || pending.kind === "orderedUnits") {
    return action.instanceId !== null && remainingSelectionIds(activeRetentionGroup(pending)!).includes(action.instanceId)
      ? { valid: true } : { valid: false, error: "Choose a remaining card in the frozen selection pool" };
  }
  if (pending.kind === "transferEquipment") {
    return action.instanceId === null || pendingSequentialCandidates(state).some(gear => gear.instanceId === action.instanceId)
      ? { valid: true } : { valid: false, error: "Choose Equipment attached to the original bearer" };
  }
  if (pending.kind === "chooseEnemyUnit") {
    // Mandatory: the rune is already revealed and recycled; the branch needs exactly one enemy unit.
    if (action.instanceId === null) {
      return { valid: false, error: "Twisted Fate must choose an enemy unit — null is not an answer (355.5.b)" };
    }
    if (!chooseEnemyUnitCandidates(state, pending).some((c) => c.instanceId === action.instanceId)) {
      return { valid: false, error: `${action.instanceId} is not a legal enemy unit for the ${String(pending.branch)} branch` };
    }
    return { valid: true };
  }
  if (pending.kind === "returnOwnUnitHere") {
    // Mandatory: the [1] is already paid; the return is the rest of the instruction.
    if (action.instanceId === null) {
      return { valid: false, error: "The unit you control here must be returned — null is not an answer (Emperor's Dais)" };
    }
    if (!returnOwnUnitHereCandidates(state, pending).some((c) => c.instanceId === action.instanceId)) {
      return { valid: false, error: `${action.instanceId} is not a unit you control at battlefield ${String(pending.battlefieldIndex)}` };
    }
    return { valid: true };
  }
  if (pending.kind === "recycleOwnRune") {
    // Mandatory: the rune must be recycled (355.10.f); null is not a decline.
    if (action.instanceId === null) {
      return { valid: false, error: "The rune must be recycled — null is not an answer (Sigil of the Storm, 355.10.f)" };
    }
    if (!pendingSequentialCandidates(state).some((c) => c.instanceId === action.instanceId)) {
      return { valid: false, error: `${action.instanceId} is not a rune you control on your Rune Board` };
    }
    return { valid: true };
  }
  if (pending.kind === "readyLegend") {
    // 355.10.g: mandatory — one of the Legends in the Legend Zone must be chosen; null is not an answer.
    if (action.instanceId === null) {
      return { valid: false, error: "Hall of Legends: one of your legends must be readied — null is not an answer (355.10.g)" };
    }
    if (!pendingSequentialCandidates(state).some((c) => c.instanceId === action.instanceId)) {
      return { valid: false, error: `${action.instanceId} is not a legend in your Legend Zone` };
    }
    return { valid: true };
  }
  if (pending.kind === "moveFriendlyUnitThere") {
    // 355.10.a: mandatory — the chosen friendly Unit must move; null is not an answer.
    if (action.instanceId === null) {
      return { valid: false, error: "Exemplar of Demacia: a friendly unit must move — null is not an answer (355.10.a)" };
    }
    if (!moveFriendlyUnitThereCandidates(state, pending).some((c) => c.instanceId === action.instanceId)) {
      return { valid: false, error: `${action.instanceId} is not a friendly unit that can move to battlefield ${String(pending.battlefieldIndex)} (355.4.a)` };
    }
    return { valid: true };
  }
  if (pending.kind === "copyUnitThere") {
    // Mandatory: the Reflection is already committed to copying ANOTHER unit there.
    if (action.instanceId === null) {
      return { valid: false, error: "The Reflection must copy another unit there — null is not an answer (479.1.b)" };
    }
    if (!copyUnitThereCandidates(state, pending).some((c) => c.instanceId === action.instanceId)) {
      return { valid: false, error: `${action.instanceId} is not another unit at battlefield ${String(pending.battlefieldIndex)}` };
    }
    return { valid: true };
  }
  if (pending.kind === "killOwn") {
    // M3 D4: mandatory — a null answer is rejected, never treated as a decline.
    if (action.instanceId === null) {
      return { valid: false, error: "Each player must kill one of their own permanents — null is not an answer (D4)" };
    }
    const own = killOwnCandidates(state, pending.playerId, pending.scope ?? "unit", pending.battlefieldIndex);
    if (!own.some((c) => c.instanceId === action.instanceId)) {
      return { valid: false, error: `${action.instanceId} is not one of player ${pending.playerId}'s own ${pending.scope ?? "unit"}s on the Board` };
    }
    return { valid: true };
  }
  if (action.instanceId === null) return { valid: true }; // "may": decline
  if (!sequentialChoiceCandidates(state).some((u) => u.instanceId === action.instanceId)) {
    return { valid: false, error: `${action.instanceId} is not a unit on the Board` };
  }
  return { valid: true };
}

/**
 * Apply one answer. Advances to the next chooser that still has a candidate;
 * when none remains, closes the pause, marks the item and resumes resolution.
 */
export function applySequentialChoiceAnswer(state: GameState, action: ChooseSequentialUnitAction | ChooseResolutionOptionAction, rng?: Rng): void {
  const check = validateSequentialChoiceAnswer(state, action);
  if (!check.valid) throw new Error(`chooseSequentialUnit: ${check.error}`);
  const pending = state.pendingSequentialChoice!;
  if (action.type === "chooseResolutionOption") {
    const item = state.chain.find(entry => entry.chainItemId === action.chainItemId)!;
    delete state.pendingSequentialChoice;
    if (pending.kind === "resolutionOption" && pending.asSeen) answerTopCardLook(state, item, action.option);
    else item.resolutionOption = action.option;
    resolveNewestFinalized(state, rng);
    return;
  }
  if (pending.kind === "retainEach" || pending.kind === "orderedUnits") {
    activeRetentionGroup(pending)!.chosen.push(action.instanceId!);
    const next = activeRetentionGroup(pending);
    if (next) pending.playerId = next.playerId;
    else resolveNewestFinalized(state, rng);
    return;
  }
  if (pending.kind === "transferEquipment") {
    delete state.pendingSequentialChoice;
    if (action.instanceId !== null) {
      const gear = findBoardCard(state, action.instanceId)!;
      const bearer = findBoardCard(state, pending.equipmentBearers!.to)!;
      attachCardToUnit(state, gear, bearer, action.player);
      armGearCopyChoice(state, gear.controllerId, gear, bearer);
    }
    resolveNewestFinalized(state);
    return;
  }
  if (pending.kind === "chooseEnemyUnit") {
    // Record the answer and resume: the handler reads `sequentialChoiceInstanceId` + `revealedRuneChoice`
    // and applies the branch only; it never reveals / recycles again.
    delete state.pendingSequentialChoice;
    const tfItem = state.chain.find((entry) => entry.chainItemId === action.chainItemId);
    if (tfItem === undefined) throw new Error(`chooseSequentialUnit: chain item ${action.chainItemId} vanished`);
    tfItem.sequentialChoiceInstanceId = action.instanceId!;
    tfItem.sequentialChoiceAnswered = true;
    resolveNewestFinalized(state);
    return;
  }
  if (pending.kind === "returnOwnUnitHere") {
    // Record the answer and resume: the card's resolve bounces exactly this unit and plays the token.
    delete state.pendingSequentialChoice;
    const daisItem = state.chain.find((entry) => entry.chainItemId === action.chainItemId);
    if (daisItem === undefined) throw new Error(`chooseSequentialUnit: chain item ${action.chainItemId} vanished`);
    daisItem.sequentialChoiceInstanceId = action.instanceId!;
    daisItem.sequentialChoiceAnswered = true;
    resolveNewestFinalized(state);
    return;
  }
  if (pending.kind === "recycleOwnRune") {
    // Record the answer and resume: the Sigil's resolve recycles exactly this rune (417.1, no Power added).
    delete state.pendingSequentialChoice;
    const sigilItem = state.chain.find((entry) => entry.chainItemId === action.chainItemId);
    if (sigilItem === undefined) throw new Error(`chooseSequentialUnit: chain item ${action.chainItemId} vanished`);
    sigilItem.sequentialChoiceInstanceId = action.instanceId!;
    sigilItem.sequentialChoiceAnswered = true;
    resolveNewestFinalized(state);
    return;
  }
  if (pending.kind === "readyLegend") {
    // Record the answer and resume: the card's resolve readies exactly this legend (415.3).
    delete state.pendingSequentialChoice;
    const hallItem = state.chain.find((entry) => entry.chainItemId === action.chainItemId);
    if (hallItem === undefined) throw new Error(`chooseSequentialUnit: chain item ${action.chainItemId} vanished`);
    hallItem.sequentialChoiceInstanceId = action.instanceId!;
    hallItem.sequentialChoiceAnswered = true;
    resolveNewestFinalized(state);
    return;
  }
  if (pending.kind === "moveFriendlyUnitThere") {
    // Record the answer and resume: the card's resolve moves exactly this friendly unit (355.10.a).
    delete state.pendingSequentialChoice;
    const exemplarItem = state.chain.find((entry) => entry.chainItemId === action.chainItemId);
    if (exemplarItem === undefined) throw new Error(`chooseSequentialUnit: chain item ${action.chainItemId} vanished`);
    exemplarItem.sequentialChoiceInstanceId = action.instanceId!;
    exemplarItem.sequentialChoiceAnswered = true;
    resolveNewestFinalized(state);
    return;
  }
  if (pending.kind === "copyUnitThere") {
    // Record the answer, close the pause and resume: the resolution plays the
    // token and copies exactly this unit (nothing else changed during the pause).
    delete state.pendingSequentialChoice;
    const copyItem = state.chain.find((entry) => entry.chainItemId === action.chainItemId);
    if (copyItem === undefined) throw new Error(`chooseSequentialUnit: chain item ${action.chainItemId} vanished`);
    copyItem.sequentialChoiceInstanceId = action.instanceId!;
    copyItem.sequentialChoiceAnswered = true;
    resolveNewestFinalized(state);
    return;
  }
  if (pending.kind === "killOwn") {
    const scope = pending.scope ?? "unit";
    const victim = killOwnCandidates(state, pending.playerId, scope, pending.battlefieldIndex).find((c) => c.instanceId === action.instanceId)!;
    // 428.2 / 148.1.a.4: the kill is applied NOW (before the next player chooses).
    if (scope === "unit") killBoardCard(state, victim, "effect-kill", victim.ownerId, { killerController: pending.playerId });
    else killGear(state, victim, "effect-kill");
    // Advance to the next player (Turn Order) that still has a candidate; a
    // player with none is Negated (D5) — skipped silently, no Kill event.
    const rest = [...pending.remaining];
    while (rest.length > 0) {
      const next = rest.shift()!;
      if (killOwnCandidates(state, next, scope, pending.battlefieldIndex).length > 0) {
        state.pendingSequentialChoice = { ...pending, playerId: next, remaining: rest };
        return;
      }
    }
    delete state.pendingSequentialChoice;
    const doneItem = state.chain.find((entry) => entry.chainItemId === action.chainItemId);
    if (doneItem === undefined) throw new Error(`chooseSequentialUnit: chain item ${action.chainItemId} vanished`);
    doneItem.sequentialChoiceAnswered = true;
    resolveNewestFinalized(state);
    return;
  }
  if (action.instanceId !== null) {
    const unit = sequentialChoiceCandidates(state).find((u) => u.instanceId === action.instanceId)!;
    moveCardToZone(state, unit, "hand"); // 107.6.f: owner's hand
  }
  const [next, ...rest] = pending.remaining;
  if (next !== undefined && sequentialChoiceCandidates(state).length > 0) {
    state.pendingSequentialChoice = { ...pending, playerId: next, remaining: rest };
    return;
  }
  delete state.pendingSequentialChoice;
  const item = state.chain.find((entry) => entry.chainItemId === action.chainItemId);
  if (item === undefined) throw new Error(`chooseSequentialUnit: chain item ${action.chainItemId} vanished`);
  item.sequentialChoiceAnswered = true;
  resolveNewestFinalized(state);
}
import { answerTopCardLook } from "./top-card-look.js";
