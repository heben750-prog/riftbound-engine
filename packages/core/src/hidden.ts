/**
 * Shared primitives for the Hidden keyword (rules 421 / 811).
 *
 * Rule evidence (Core Rules 2026-07-16):
 *  - 811.1.b: while the card is in your hand (or Champion Zone) on your turn
 *    during an Open State, you may pay [A] to hide it facedown at a
 *    Battlefield you control that does not already have a facedown card
 *    hidden there.
 *  - 811.1.c.1: Hide is NOT a subset of Play.
 *  - 811.1.c.2: hiding does not open a Chain.
 *  - 107.3.b: a Facedown Zone holds at most one card.
 *  - 107.3.c: a card may occupy it only while its controller controls the
 *    associated Battlefield.
 *  - 422.4: a facedown card is revealed to all players on zone exit or at
 *    game end. Only zone exit clears `hidden`.
 *
 * This module owns the card-level Hide checks so enumeration, validation and
 * apply cannot disagree. The public Action wrapper lives in actions.ts
 * (`hideCard` action) because Hide is a Discretionary Action, not a Play.
 *
 * Scope boundary: this engine slice represents hidden permanents in
 * `BattlefieldState.units` (the Round 21 base contract). `hideCard` therefore
 * accepts Hidden **Units** only. Hidden Spells/Gear require a real Facedown
 * Zone representation and are intentionally rejected (explicit, never
 * silently treated as Units). `hideSupport` turns that boundary into a
 * machine-readable per-card verdict instead of an error string.
 *
 * Round 79 — the `hidden` flag is a CARD-level attribute (`CardInstance.hidden`),
 * not a zone: `isCardFacePrivateTo` / `observedEntityId` answer "does this
 * viewer know this card's front face?" for a card in ANY zone, so a facedown
 * card that stays in hand or Base is invisible to the opponent today without
 * any zone-model change. What is still missing for non-Unit Hidden cards is
 * only the REGION (a Facedown Zone holding a non-Unit) plus the play-from-
 */
import { putInTrash } from "./trash-source.js";
import { clearEmpowerStacks } from "./empower-stacks.js";
import type { BattlefieldState, CardInstance, GameState, PlayerId, PlayerState, TerminalReveal, ValidationResult } from "./types.js";
import { stampBoardEntry } from "./board-entry.js";
import { getCardDefinition } from "./carddefs.js";
import { identicalLegendFamily } from "./legend-printing-ids.js";
import { legendZoneCardsOf } from "./legend-zone.js";
import { UnsupportedRule, clearMarkedDamage } from "./effects.js";
import { dispatchTrashDestinationReplacement } from "./replacement.js";
import { getAvailableEnergy, payEnergy, payPower } from "./resources.js";
import { bandleTreeFacedownBonus } from "./primitives-g1-d.js"; // G1-D

const PREFIX = "Hidden";

/** True iff the card is currently face-down on a Battlefield (rule 811). */
export function isHidden(card: CardInstance): boolean {
  return card.hidden;
}

/** True iff the card prints the Hidden keyword (811.1.a / 811.5). */
export function hasHiddenKeyword(card: CardInstance): boolean {
  return (card.keywords ?? []).some((keyword) => /^hidden$/i.test(keyword.trim()));
}

/**
 * Why a card cannot be hidden in this engine slice (rules 422.1 / 811.1.a-b).
 *
 * - `not-in-hand`: 811.1.b starts from the card being in your hand.
 * - `no-hidden-keyword`: the card does not print Hidden (811.1.a).
 * - `needs-facedown-zone`: the card DOES print Hidden but is not a Unit, so it
 *   would need a real Facedown Zone holding a non-Unit card (107.3.a). This
 *   slice stores facedown cards in `BattlefieldState.units`, which can only
 *   represent Units; the card is rejected, never coerced into a Unit.
 */
export type HideRejection = "not-in-hand" | "no-hidden-keyword" | "needs-facedown-zone";

export interface HideSupport {
  supported: boolean;
  /** Present only when `supported` is false. */
  reason?: HideRejection;
}

/**
 * Card-level verdict for the Hide Discretionary Action.
 *
 * This is the single place where "can this card be hidden at all?" is decided,
 * so enumeration, validation and apply cannot disagree, and so the gap for
 * Hidden Spells/Gear is a typed reason (`needs-facedown-zone`) rather than a
 * prose error a caller would have to match on.
 */
export function hideSupport(card: CardInstance): HideSupport {
  if (card.zone !== "hand" && card.zone !== "championZone") return { supported: false, reason: "not-in-hand" };
  if (!hasHiddenKeyword(card)) return { supported: false, reason: "no-hidden-keyword" };
  // 811.1.a: Hidden is printed on Spells, Units and Gear. Only the Unit shape
  // has a facedown representation here (module header).
  // Hidden Spell slice: ONLY the allow-listed Spells have a Facedown Zone
  // container path (`facedownCards`); every other Spell/Gear stays rejected.
  if (isFacedownSpell(card)) return { supported: true };
  // R-A-HIDDEN (811.1.a): Hidden is printed on Gear too. Allow-listed Gear only (see below).
  if (isFacedownGear(card)) return { supported: true };
  if (card.cardType !== "Unit") return { supported: false, reason: "needs-facedown-zone" };
  return { supported: true };
}

/**
 * Legacy opt-in for Hidden Gear. Registered Equipment can declare its Hidden capability directly.
 *
 * Playing a facedown Gear (R-A-HIDDEN-PLAY): 811.1.d.1.a plays it to the
 * Battlefield it was hidden at; `play-from-hidden.ts` parks it there (zone
 * "battlefield", owner's Base array) until the Cleanup recall of 459.1.
 *
 * Kept as an id allow-list (not a CardDefinition key) so the execution-config
 * hash of every card is unchanged, exactly like HIDDEN_SPELL_MODE_ENTITY_IDS.
 */
export const HIDDEN_GEAR_MODE_ENTITY_IDS: ReadonlySet<string> = new Set([
  "Zhonyas Hourglass::Gear",
]);

/** True iff this facedown card is a Gear kept in the real Facedown Zone container. */
export function isFacedownGear(card: CardInstance): boolean {
  if (card.cardType !== "Gear") return false;
  if (HIDDEN_GEAR_MODE_ENTITY_IDS.has(card.entityId)) return true;
  const definition = getCardDefinition(card.entityId);
  return definition?.gear?.equippable === true && definition.requires.includes("hidden");
}

/** True iff this facedown card is a non-Unit (Spell or Gear) held in the Facedown Zone container. */
export function isFacedownNonUnit(card: CardInstance): boolean {
  return isFacedownSpell(card) || isFacedownGear(card);
}

/**
 * Hidden Spells whose facedown mode is implemented (Bone Skewer, then Batch L:
 * Consult the Past / Fight or Flight / Back Off / Wages of Pain / Block, then
 * Lane B / M2: Bushwhack / Lotus Trap / Stand United). Kept as an id allow-list
 * rather than a CardDefinition key so the execution-config hash of every card
 * is unchanged.
 *
 * Batch L: the four targeted entries choose their target(s) when they are PLAYED
 * from facedown (355.8 / 355.9, never at Hide), see
 * play-from-hidden.ts::validatePlayFromHidden `targetCheck`.
 *
 * M2: Bushwhack is target-less; Lotus Trap ("choose a unit") and Stand United
 * ("a friendly unit") take their target at the play from facedown, both finite
 * single-target specs the shared target gate already handles.
 */
export const HIDDEN_SPELL_MODE_ENTITY_IDS: ReadonlySet<string> = new Set([
  "Bone Skewer::Spell",
  "Consult the Past::Spell",
  "Fight or Flight::Spell",
  "Back Off::Spell",
  "Wages of Pain::Spell",
  "Block::Spell",
  "Bushwhack::Spell",
  "Lotus Trap::Spell",
  "Stand United::Spell",
  "Switcheroo::Spell",
  // HIDDEN-R4 (811.1.d.2 gate in force): Hidden Blade (ogn-213-298) and Facebreaker (ogn-220-298).
  // Both are one-battlefield spells; their targets are bound to the hide battlefield by the gate.
  "Hidden Blade::Spell",
  "Facebreaker::Spell",
  // AZIR-R3: Guards! (sfd-154-221) — the printed [Hidden] mode; the token + optional [Order] ready happen on play.
  "Guards::Spell",
  "Sudden Storm::Spell",
  "The Waters Wage::Spell",
  "The Waters' Wage::Spell",
]);

/** True iff this facedown card is a Spell kept in the real Facedown Zone container. */
export function isFacedownSpell(card: CardInstance): boolean {
  return card.cardType === "Spell" && (HIDDEN_SPELL_MODE_ENTITY_IDS.has(card.entityId) || getCardDefinition(card.entityId)?.facedownPlay !== undefined);
}

export function hideSources(player: PlayerState): CardInstance[] {
  return player.championZone ? [...player.hand, player.championZone] : player.hand;
}

/**
 * The card can be hidden by this slice: a Hidden Unit in hand. A Hidden
 * Spell/Gear returns false with reason `needs-facedown-zone` (see hideSupport).
 */
export function isHideableCard(card: CardInstance): boolean {
  return hideSupport(card).supported;
}

/**
 * Can the player pay the one Universal Power ([A]) cost (811.1.b)?
 *
 * Universal Power may come from any Power already in the Rune Pool or from
 * recycling any rune on the Rune Board (163.2.b / 164.2.b). Pure: no state is // RULE-DELETED-IN-1.5: 待语义复核
 * touched. `payPower` remains the all-or-nothing payment primitive.
 */
export function canAffordHiddenCost(player: PlayerState): boolean {
  const poolPower = Object.values(player.powerPool).reduce((total, amount) => total + amount, 0);
  return poolPower + player.runeBoard.length >= 1;
}

/**
 * Legends whose printed text lets their controller pay [1] (Energy) to Hide instead of the [A] (163.1 /
 * 811.1.b). Allow-listed by entity id, like the Hidden Spell/Gear sets, so no other card's hash moves.
 *
 * - Teemo Swift Scout::Legend (ogn-263-298 family): "You may pay [1] to hide a card with [Hidden] instead
 *   of [A]." The permission is read from the Legend Zone each time (never cached).
 */
export const HIDE_ENERGY_ALTERNATIVE_LEGEND_IDS: ReadonlySet<string> = new Set(identicalLegendFamily("Teemo Swift Scout::Legend"));

/** True iff a Legend in the player's Legend Zone grants the [1]-instead-of-[A] Hide payment. */
export function hideEnergyAlternativeFor(state: GameState, playerId: PlayerId): boolean {
  const player = state.players[playerId];
  return player !== undefined && legendZoneCardsOf(player).some(legend => HIDE_ENERGY_ALTERNATIVE_LEGEND_IDS.has(legend.entityId));
}

/** Can the player pay the [1] Energy Hide cost right now (163.1: Rune Pool first, then ready Runes)? */
export function canAffordHiddenEnergyCost(player: PlayerState): boolean {
  return player.energyPool + getAvailableEnergy(player) >= 1;
}

/**
 * P1b-1 — Guerilla Warfare (ogn-264-298): "You can hide cards ignoring costs
 * this turn." True when `playerId` may hide without paying the [A] Hidden cost
 * (163.2.b). Only the [A] is waived: every other Hide condition (811.1.b, 422.1,
 * 107.3.b) is still checked, and any cost added by another effect still applies.
 */
export function hideCostIgnoredFor(state: GameState, playerId: PlayerId): boolean {
  return state.hideIgnoreCostsThisTurn?.[playerId] === true;
}

/**
 * The single Hide legality check (rules 422.1 / 811.1.b / 107.3.b-c).
 *
 * It is used by `getLegalActions` and `validateAction`, and `hideCard` repeats
 * every card/battlefield check before it pays, so an offered action can never
 * be rejected later and a rejected action leaves no residue.
 */
export function validateHideCard(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
  battlefieldIndex: number,
  payWithEnergy = false,
): ValidationResult {
  if (state.isGameOver) return { valid: false, error: "Game is already over" };

  // 811.1.b: "on your turn during an Open State". A Chain makes the state
  // Closed (331.1); in a Showdown only the Focus holder may act (313.1/313.4).
  if (playerId !== state.turnPlayerId) {
    return { valid: false, error: "Hidden may only be used on your own turn (rule 811.1.b)" };
  }
  if (state.chain.length > 0) {
    return { valid: false, error: "Hide is not a Play and cannot be performed in a Closed State (rules 811.1.c.1, 331.1)" };
  }
  if (state.activeShowdown !== null && state.focusHolderId !== playerId) {
    return { valid: false, error: "Only the Focus holder may take Discretionary Actions during a Showdown (rules 313.1, 313.4)" };
  }

  const player = state.players[playerId];
  if (!player) return { valid: false, error: `Player ${playerId} does not exist` };

  // 811.1.b: the card must be in YOUR hand.
  const card = hideSources(player).find((candidate) => candidate.instanceId === instanceId);
  if (!card) return { valid: false, error: `Card ${instanceId} is not in your hand (rule 811.1.b)` };
  if (card.ownerId !== playerId) {
    return { valid: false, error: `Card ${instanceId} is not owned by player ${playerId}` };
  }
  if (!isHideableCard(card)) {
    const support = hideSupport(card);
    // 811.1.a + 107.3.a: a Hidden Spell/Gear is a real card type with Hidden —
    // it is NOT "not Hidden", it is "no Facedown Zone to hold it" here.
    const detail =
      support.reason === "needs-facedown-zone"
        ? `is a Hidden ${card.cardType}, not a Hidden Unit: non-Unit Hidden cards need a real Facedown Zone (rules 811.1.a, 107.3.a)`
        : "is not a Hidden Unit in hand (rules 811.1.a-b)";
    return { valid: false, error: `Card ${instanceId} ${detail}` };
  }

  // 811.1.b / 422.1: a Battlefield you control.
  if (
    !Number.isInteger(battlefieldIndex) ||
    battlefieldIndex < 0 ||
    battlefieldIndex >= state.battlefields.length
  ) {
    return { valid: false, error: `Invalid battlefield index ${String(battlefieldIndex)}` };
  }
  const battlefield = state.battlefields[battlefieldIndex]!;
  if (battlefield.controllerId !== playerId) {
    return { valid: false, error: "Hidden must be placed at a battlefield you control (rules 422.1, 811.1.b)" };
  }

  // 107.3.b: maximum occupancy of one facedown card per Facedown Zone.
  if (facedownCardsAt(battlefield).length >= facedownCapacity(battlefield)) {
    return { valid: false, error: "That battlefield already has a facedown card hidden there (rule 107.3.b / 811.1.b)" };
  }

  if (hideCostIgnoredFor(state, playerId)) return { valid: true };

  // Teemo Swift Scout (Legend Zone): "You may pay [1] to hide a card with [Hidden] instead of [A]."
  // The [1] alternative is an explicit choice (payWithEnergy); it is never substituted for [A] silently.
  if (payWithEnergy) {
    if (!hideEnergyAlternativeFor(state, playerId)) {
      return { valid: false, error: "Only a Legend that grants the [1]-instead-of-[A] Hide payment may pay [1] to hide (Teemo Swift Scout)" };
    }
    if (!canAffordHiddenEnergyCost(player)) {
      return { valid: false, error: "Cannot pay the [1] Energy Hidden cost (Teemo Swift Scout; rule 163.1)" };
    }
    return { valid: true };
  }

  // 163.2.b: one Universal Power. The all-or-nothing payment happens in
  // hideCard, after every rule check. P1b-1: Guerilla Warfare waives it for this turn.
  if (!canAffordHiddenCost(player)) {
    return { valid: false, error: "Cannot pay the 1 rainbow rune ([A]) Hidden cost (rule 811.1.b)" };
  }

  return { valid: true };
}

/**
 * Pay one Universal Power and put a Hidden Unit face-down at a Battlefield.
 *
 * The strict options are what the public `hideCard` Action passes. They are
 * off by default for the Round 21 primitive callers, whose fixtures predate
 * the action-level "battlefield you control / empty Facedown Zone" contract.
 * Payment happens only after every validation, and `payPower` is
 * all-or-nothing, so a failed call leaves the state byte-identical.
 */
export function hideCard(
  state: GameState,
  instanceId: string,
  battlefieldIndex: number,
  options: { requireBattlefieldControl?: boolean; requireEmptyFacedownZone?: boolean; payWithEnergy?: boolean } = {},
): void {
  if (!Number.isInteger(battlefieldIndex) || !state.battlefields[battlefieldIndex]) {
    throw new UnsupportedRule(PREFIX, `invalid battlefield index ${battlefieldIndex}`);
  }

  let card: CardInstance | undefined;
  let handOwner: PlayerId | undefined;
  for (const player of state.players) {
    const found = hideSources(player).find((candidate) => candidate.instanceId === instanceId);
    if (found) {
      card = found;
      handOwner = player.id;
      break;
    }
  }
  if (!card || handOwner === undefined || (card.zone !== "hand" && card.zone !== "championZone")) {
    throw new UnsupportedRule(PREFIX, `card ${instanceId} must be in hand`);
  }
  // 811.1.a-b: Hidden Units only in this engine slice (module header). A
  // Hidden Spell/Gear is rejected with its own reason, never coerced.
  const support = hideSupport(card);
  if (!support.supported) {
    const detail =
      support.reason === "needs-facedown-zone"
        ? `is a Hidden ${card.cardType} and needs a real Facedown Zone (rule 107.3.a); only Hidden Units are supported`
        : "is not a Hidden Unit in hand (rules 811.1.a-b)";
    throw new UnsupportedRule(PREFIX, `card ${instanceId} ${detail}`);
  }
  if (card.hidden) throw new UnsupportedRule(PREFIX, `card ${instanceId} is already hidden`);

  const player = state.players[card.ownerId];
  if (!player || player.id !== handOwner) {
    throw new Error(`Hidden: card ${instanceId} is in a hand other than its owner's`);
  }
  const battlefield = state.battlefields[battlefieldIndex]!;
  if (options.requireBattlefieldControl === true && battlefield.controllerId !== player.id) {
    throw new UnsupportedRule(PREFIX, `player ${player.id} does not control battlefield ${battlefieldIndex} (rule 811.1.b)`);
  }
  if (options.requireEmptyFacedownZone === true && facedownCardsAt(battlefield).length >= facedownCapacity(battlefield)) {
    throw new UnsupportedRule(PREFIX, `battlefield ${battlefieldIndex} already holds a facedown card (rule 107.3.b)`);
  }

  const handIndex = player.hand.indexOf(card);
  if (handIndex < 0 && player.championZone !== card) throw new Error(`Hidden: card ${instanceId} vanished from its source`);

  // 163.2.b: [A] is one Universal Power. payPower is all-or-nothing; nothing
  // above this line mutated the state. P1b-1: a waived cost is not paid at all.
  if (!hideCostIgnoredFor(state, player.id)) {
    if (options.payWithEnergy === true) {
      // Teemo Swift Scout: [1] Energy instead of [A] (163.1). Gated by validateHideCard; all-or-nothing.
      if (!hideEnergyAlternativeFor(state, player.id) || !payEnergy(player, 1)) {
        throw new UnsupportedRule(PREFIX, `player ${player.id} cannot pay the [1] Energy Hidden cost`);
      }
    } else if (!payPower(player, "Universal", 1)) {
      throw new UnsupportedRule(PREFIX, `player ${player.id} cannot pay the 1 rainbow rune Hidden cost`);
    }
  }

  if (player.championZone === card) player.championZone = null;
  else player.hand.splice(handIndex, 1);
  card.zone = "battlefield";
  card.battlefieldIndex = battlefieldIndex;
  stampBoardEntry(state, card);
  card.hidden = true;
  card.hiddenOnTurn = state.turnCount;
  card.exhausted = false;
  card.controllerId = card.ownerId;
  // BEHAVIOUR-NEUTRAL (E4 step 1b): a Hidden Unit keeps its Round 21
  // representation in `units` with `hidden === true`. The Facedown Zone
  // container (`facedownCards`) exists and is read by `facedownCardsAt`, but the
  // physical migration is deferred to E4 step 3 (non-Unit Hide), because the
  // zone-exit primitives (`moveCardToZone`, bounce, destroy) still locate
  // battlefield cards through `units` only. Do not push here before those

  if (card.cardType !== "Unit") {
    // 107.3.a / 106.4.b: a facedown Spell or Gear is not a Unit (355.9.a.3) — it
    // lives ONLY in the real Facedown Zone container, never in `units`. Support
    // (hideSupport) has already limited this branch to allow-listed Spells/Gear.
    // The container is materialised on first occupant and deleted when it empties.
    (battlefield.facedownCards ??= []).push(card);
    return;
  }
  battlefield.units.push(card);
}

/**
 * Remove a card from whichever container holds it at this Battlefield (the
 * Facedown Zone, or legacy `units`) and drop the optional container when it
 * empties so unoccupied battlefields serialise exactly as before.
 */
function detachFromFacedownZone(battlefield: BattlefieldState, card: CardInstance): boolean {
  const zone = battlefield.facedownCards;
  const zoneIndex = zone ? zone.indexOf(card) : -1;
  if (zone && zoneIndex >= 0) {
    zone.splice(zoneIndex, 1);
    if (zone.length === 0) delete battlefield.facedownCards;
    return true;
  }
  const unitIndex = battlefield.units.indexOf(card);
  if (unitIndex >= 0) {
    battlefield.units.splice(unitIndex, 1);
    return true;
  }
  return false;
}

/**
 * Turn a face-down card face-up. Legacy (units-resident) cards stay in place;
 * a Facedown Zone card is revealed and enters its Battlefield as a Unit
 * (355.9.a.3: it stops being a "facedown card").
 */
export function hiddenRevealProhibited(field: BattlefieldState, controller: PlayerId): boolean {
  return [...field.units, ...(field.deployGears ?? [])].some(source => !source.hidden &&
    source.controllerId !== controller && getCardDefinition(source.entityId)?.prohibitsOpponentHiddenRevealHere === true);
}

export function revealHidden(state: GameState, instanceId: string): void {
  for (const battlefield of state.battlefields) {
    const card = facedownCardsAt(battlefield).find((candidate) => candidate.instanceId === instanceId);
    if (!card || card.zone !== "battlefield") continue;
    if (hiddenRevealProhibited(battlefield, card.controllerId)) throw new UnsupportedRule(PREFIX, "An opponent prohibits revealing here");
    const inZone = battlefield.facedownCards?.includes(card) === true;
    if (inZone && card.cardType !== "Unit") {
      // A revealed Spell/Gear cannot become a board Unit (355.9.a.3); it only leaves via a play or a zone move.
      throw new UnsupportedRule(PREFIX, `facedown ${card.cardType} ${instanceId} cannot be revealed in place (422.4: it reveals when it changes zones)`);
    }
    if (inZone) {
      detachFromFacedownZone(battlefield, card);
      battlefield.units.push(card);
    }
    card.hidden = false;
    delete card.hiddenOnTurn;
    return;
  }
  throw new UnsupportedRule(PREFIX, `card ${instanceId} is not a hidden Unit on a Battlefield`);
}

/**
 * 107.3.b: a Facedown Zone has one slot plus its active local grants.
 */
export function facedownCapacity(battlefield: BattlefieldState): number {
  // G1-D — Bandle Tree: "You may hide an additional card here." (107.3.b.1, static)
  const slots = (battlefield.deployGears ?? []).reduce((count, gear) => count +
    (gear.controllerId === battlefield.controllerId && !gear.hidden ? getCardDefinition(gear.entityId)?.additionalFacedownSlotsHere ?? 0 : 0), 0);
  return 1 + bandleTreeFacedownBonus(battlefield) + slots;
}

export function excessFacedownField(state: GameState): BattlefieldState | undefined {
  return state.battlefields.find(field => field.controllerId !== null && facedownCardsAt(field)
    .filter(card => card.controllerId === field.controllerId).length > facedownCapacity(field));
}

export function trashExcessFacedown(state: GameState, instanceId: string): void {
  const field = excessFacedownField(state);
  const card = field && facedownCardsAt(field).find(candidate => candidate.instanceId === instanceId && candidate.controllerId === field.controllerId);
  if (!field || !card) throw new Error("No matching excess facedown card");
  trashFacedownCards(state, field, [card]);
}

/** 107.3.b.1 / 107.3.b.2: not supported — always throws UnsupportedRule. */
export function changeFacedownCapacity(_state: GameState, battlefieldIndex: number, delta: number): never {
  throw new UnsupportedRule(
    PREFIX,
    `cannot change Facedown Zone capacity of battlefield ${battlefieldIndex} by ${delta} (rules 107.3.b.1 / 107.3.b.2)`,
  );
}

/**
 * 107.3.c-d / 466.5.c / 422.4: remove every facedown card whose controller // RULE-DELETED-IN-1.5: 待语义复核
 * does not match the Battlefield's controller (including an Uncontrolled
 * Battlefield, `controllerId === null`).
 *
 * The Facedown Zone is not a location (107.3.a); a card may occupy it only
 * while its controller controls the associated Battlefield (107.3.c). When
 * that stops being true, the card leaves at the next Cleanup (107.3.d → 318)
 * or when a Combat ends (466.5.c). Both callers share this primitive so the // RULE-DELETED-IN-1.5: 待语义复核
 * two removal windows cannot disagree.
 *
 * This is a zone change, NOT a Kill: rule 422.4 reveals the card as it leaves,
 * `hidden` is cleared and every board status reset (124.1), and NO death
 * record is produced. A facedown card is not a Unit (355.9.a.3), so no
 * Deathknell or "when a Unit dies" trigger may see it.
 *
 * Returns true if at least one card was removed.
 */
export function removeHiddenCardsNotSharingControl(
  state: GameState,
  battlefield: BattlefieldState,
): boolean {
  const doomed = facedownCardsAt(battlefield).filter(
    (card) => card.controllerId !== battlefield.controllerId,
  );
  if (doomed.length === 0) return false;
  return trashFacedownCards(state, battlefield, doomed);
}

function trashFacedownCards(state: GameState, battlefield: BattlefieldState, doomed: CardInstance[]): boolean {
  let removedAny = false;
  for (const card of doomed) {
    // R84 — 367 / 369 / 370 / 429.1: the move to Trash is the replaceable
    // event. Dispatched BEFORE the Facedown Zone / status reset so the card is
    // still the object the effect was asked about (370.3).
    //
    // cause is `"hidden-removal"`, deliberately NOT `"effect-kill"`: 355.9.a.3
    // makes a facedown card a non-Unit, so a Deathknell / "when a Unit dies"
    // trigger must never see this removal. Reporting a kill cause here would
    // make every death-trigger effect guess from a label that lies.
    //
    // A non-`none` outcome means the effect (or an open 372 choice) owns the
    // event, so this primitive leaves the card where it is. Note: if the
    // battlefield's controller still differs from the card's, the next Cleanup
    // re-examines it — that is the correct re-ask (370.1 evaluates live), not
    // a loop this function is allowed to short-circuit.
    const outcome = dispatchTrashDestinationReplacement(
      state,
      card,
      "battlefield",
      "hidden-removal",
      card.ownerId,
    );
    if (outcome !== "none") {
      removedAny = true;
      continue;
    }
    if (!detachFromFacedownZone(battlefield, card)) continue;
    // 422.4 / 124.1: revealed on the way out; every board status is cleared.
    card.zone = "trash";
    card.battlefieldIndex = undefined;
    card.hidden = false;
    delete card.hiddenOnTurn;
    clearMarkedDamage(card);
    card.modifiers = [];
    card.buffs = 0;
    card.exhausted = false;
    card.stunned = false;
    clearEmpowerStacks(card);
    card.attachedToInstanceId = undefined;
    card.controllerId = card.ownerId;
    putInTrash(state, card);
    removedAny = true;
  }
  return removedAny;
}

/** Hidden cards cannot be chosen by an opposing player. */
export function isHiddenTargetable(card: CardInstance, choosingPlayerId: PlayerId): boolean {
  return !card.hidden || card.controllerId === choosingPlayerId;
}

/**
 * Rules 355.9.a.3 / 422.3 / 811.1.c.1: a facedown card is a "facedown card",
 * never a "Unit" — for ANY chooser, including its own controller. The engine
 * keeps full information internally, but a "unit" TargetSpec may not select it
 * until it is revealed (or played from Hidden, which moves it to the Chain).
 *
 * `isHiddenFromOpponent` (below) remains the narrower privacy gate; this one is
 * the card-type gate every "unit" enumeration/validation path must apply.
 *
 * Round 79: `hidden` is a card-level flag, not a battlefield-only one, so the
 * lookup covers hand and Base too. A facedown card that never left hand/Base
 * is still a facedown card for target purposes (355.9.a.3) even though the
 * Unit storage slice cannot create that state yet.
 */
export function isFacedownCard(state: GameState, instanceId: string): boolean {
  return findCardAnywhere(state, instanceId)?.hidden === true;
}

/** The first live card with this instanceId in any card-holding zone. */
function findCardAnywhere(state: GameState, instanceId: string): CardInstance | undefined {
  for (const player of state.players) {
    const inHand = player.hand.find((candidate) => candidate.instanceId === instanceId);
    if (inHand) return inHand;
    const inBase = player.base.find((candidate) => candidate.instanceId === instanceId);
    if (inBase) return inBase;
  }
  for (const battlefield of state.battlefields) {
    const card =
      battlefield.units.find((candidate) => candidate.instanceId === instanceId) ??
      battlefield.facedownCards?.find((candidate) => candidate.instanceId === instanceId);
    if (card) return card;
  }
  return undefined;
}

export function canBeChosenByOpponent(card: CardInstance, opponentId: PlayerId): boolean {
  return isHiddenTargetable(card, opponentId);
}

/**
 * Targeted-choice filter for rules 355.9.a.3 / 106.4: a facedown card is a
 * "facedown card", not a Unit, and its front side is private (129.4). No
 * TargetSpec in this engine slice targets "a facedown card", so an opposing
 * chooser must never receive one as a candidate.
 *
 * Returns false for a hidden card controlled by another player. The
 * controller may still see/choose their own facedown card (the engine keeps
 * full information internally; only the opponent's choice surface is gated).
 *
 * Round 79: the lookup is zone-agnostic (hand / Base / Battlefield). `hidden`
 * is a card-level flag, so the privacy gate must not depend on which
 * container the card happens to sit in.
 */
export function isHiddenFromOpponent(
  state: GameState,
  instanceId: string,
  choosingPlayerId: PlayerId,
): boolean {
  const card = findCardAnywhere(state, instanceId);
  return card !== undefined && isCardFacePrivateTo(card, choosingPlayerId);
}

// ─── Round 79: card-level facedown visibility ────────────────

/**
 * Sentinel `entityId` for a facedown card whose front face the viewer may not
 * know. It cannot collide with a real card: every card entityId in the pool
 * ends in `::<CardType>` (`::Unit`, `::Spell`, `::Gear`, …), and `card` is not
 * a card type.
 *
 * A facedown card's PRESENCE and location are public (it sits at a Battlefield
 * in plain view); only its front side is Private Information (129.4 /
 * 811.6.a). So observers keep the slot and lose the identity.
 */
export const FACEDOWN_ENTITY_ID = "facedown::card";

/**
 * True iff this card's front face is Private Information to `viewerId`
 * (129.4, 811.6.a "the property … is not publicly known").
 *
 * Card-level and zone-agnostic: the same answer for a hidden card in hand, in
 * Base, or at a Battlefield. Defined as the negation of `isHiddenTargetable`
 * so "may be chosen" and "face is known" can never drift apart.
 */
export function isCardFacePrivateTo(card: CardInstance, viewerId: PlayerId): boolean {
  return !isHiddenTargetable(card, viewerId);
}

/**
 * The `entityId` a viewer may see for this card: the real id when the front
 * face is known (its controller, or any card that is not facedown), and
 * `FACEDOWN_ENTITY_ID` when it is not.
 *
 * This is the projection every visibility surface must use; the raw
 * `CardInstance.entityId` is engine-internal and leaks the card's identity.
 */
export function observedEntityId(card: CardInstance, viewerId: PlayerId): string {
  return isCardFacePrivateTo(card, viewerId) ? FACEDOWN_ENTITY_ID : card.entityId;
}

/**
 * 106.4.b / 107.3.b: every card currently occupying this Battlefield's
 * Facedown Zone. Single occupancy source for enumeration, validation and
 * apply; it filters on the card-level `hidden` flag, never on `cardType`, so a
 * non-Unit facedown card is counted the moment the region can hold one.
 */
export function facedownCardsAt(battlefield: BattlefieldState): CardInstance[] {
  // BEHAVIOUR-NEUTRAL (E4 step 1b): the container wins when present, and a
  // state whose facedown cards still sit in `units` with `hidden === true`
  // remains readable (Round 21 representation, used by every current Hide
  // path and by fixtures). When BOTH exist they are merged and de-duplicated,
  // so a partially migrated state is never double-counted against 107.3.b
  // capacity and never hidden from Cleanup.
  const zone = battlefield.facedownCards;
  const legacy = battlefield.units.filter((card) => card.hidden === true);
  if (zone === undefined) return legacy;
  if (legacy.length === 0) return zone;
  const merged = [...zone];
  for (const card of legacy) if (!merged.includes(card)) merged.push(card);
  return merged;
}

export function terminalFacedownReveals(state: GameState): TerminalReveal[] {
  if (!state.isGameOver) return [];
  const cards = new Map<string, TerminalReveal>();
  function collect(card: CardInstance, battlefieldIndex: number | null) {
    if (!card.hidden || (card.zone !== "base" && card.zone !== "battlefield")) return;
    const { instanceId, entityId, controllerId } = card;
    cards.set(instanceId, { instanceId, entityId, controllerId, battlefieldIndex });
  }
  for (const player of state.players) {
    for (const card of player.base) collect(card, null);
  }
  for (const field of state.battlefields) {
    for (const card of facedownCardsAt(field)) collect(card, field.index);
    for (const card of field.deployGears ?? []) collect(card, field.index);
  }
  return [...cards.values()];
}
