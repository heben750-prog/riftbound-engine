/**
 * Generic effect primitives for card abilities.
 *
 * These are the building blocks that card effect handlers compose to implement
 * specific card abilities. Each primitive is a pure function that mutates
 * the (already-cloned) GameState in-place.
 *
 * Phase 1 implements these primitives but does NOT wire them to specific cards
 * yet. Cards with special effects return UnsupportedCard until their handler
 * is implemented.
 *
 * Core Rules 2026-07-16 references:
 * - 143.2: Might and damage // RULE-DELETED-IN-1.5: 待语义复核
 * - 143.3: Healing
 * - 163: Energy and Power costs
 * - 416: Recycle (bottom of deck)
 * - 465: Combat damage
 * - 349: Process of play
 */
import { payEffectMoveTaxes } from "./move-tax.js";
import { putInTrash } from "./trash-source.js";
import { LEGACY_DEFINITION_ALIASES } from "./legacy-entity-ids.js";
import { clearEmpowerStacks } from "./empower-stacks.js";
import type { InstructionOutcome, InstructionReport, GameState, PlayerId, CardInstance, Zone, TemporaryModifier, ModifierDuration, ChainItem, ChainResolutionRecord, PaidCost, MoveRecord, DeathRecord, BanishRecord, BattlefieldState, TargetRestriction, DamageOrderChoice, TargetLocationSnapshot } from "./types.js";
import { combineKeywordValues, keywordStacks, parseKeyword, tokenValue, type KeywordCharacteristic, type KeywordScope } from "./keyword-characteristic.js";
import { clearExternallyCounteredItem } from "./chain-exit.js";
import { deflectAuraValue, levelDeflectValue } from "./deflect.js";
import { grantDisarm } from "./disarm.js";
import { syndraSpellRepeatCost } from "./primitives-g1-b.js";
import { assaultCountTotal } from "./primitives-g2.js"; // G2: counted static Assault (807.2)
import { attachedEffectText, copyableKeywords, rulesTextSources } from "./copyable-keywords.js";
import type { Rng } from "./rng.js";
import type { TriggerEvent } from "./triggers.js";
import { diedEventOf, grantedDeathknells, noteDeathBatchStart, isAloneAtLocation } from "./death-batch.js";
import { hasBuff } from "./buffs.js";
import { dependentKeywordStateOf } from "./keyword-state.js";
// 708 — Mighty is "effective Might ≥ 5". `mighty.ts` imports `effectiveMight`
// from here, so the constant is read inside the function body only: no
// top-level evaluation order depends on this edge.
import { MIGHTY_THRESHOLD } from "./mighty.js";
import { drawIntoHand, drawWithBurnOut } from "./burnout.js";
import { effectMoveProhibited, unitCannotMoveThisTurn, unitCannotMoveToBase } from "./battlefield-control.js";
import { baseUnitsControlledBy } from "./base-control.js";
import {
  getCardDefinition,
  isReadyBlocked,
  forgetNthTimeMoveCount,
  tracksNthTimeMoves,
  completedMovesThisTurn,
  type InstructionCostSpec,
} from "./carddefs.js";
import { emitChainItemCountered, emitChainItemFailed, emitRuleEvent, emitUnitMoved } from "./rule-events.js";
import { markExhausted } from "./became-exhausted.js";
import { markReady } from "./became-ready-stunned.js";
import {
  attachedGearMightBonus,
  attachedGearOf,
  bearerOf,
  boardGears,
  boardUnitsOrGears,
  detachCard,
  findBoardCard,
  friendlyGearCount,
  recordGearDeath,
  removeGearFromStorage,
  killGear,
  recallUnitToBase,
  GUARDIAN_ANGEL_ENTITY_ID,
} from "./gear.js";
import { hasDeploy, isDeployGear } from "./deploy.js";
import { isDefender, shieldValue, SHIELD_VALUES, shieldValueFromAttachedGear, shieldAuraTotal, blackFlameAltarShieldBonus } from "./shield.js";
import { isPrintedTankUnit, isPrintedBacklineUnit, forbiddingWasteMightPenalty, kinkouTempleMightBonus } from "./tank.js";
import { permanentMightBonus } from "./permanent-modifier.js";
import { derivedStaticKeywords, registeredStaticSpecs, hasRegisteredStaticSpecs } from "./static-derive.js";
// 107.4.d.1 / 174.2.b — the created-legend container. `legend-zone.ts` imports
// types only, so this edge cannot form a cycle back through `legend.js`.
import { legendZoneCardsOf } from "./legend-zone.js";
import { recordUnitDiedThisTurn, recordXpGainedThisTurn, turnLedgerCount } from "./turn-ledger.js";
import { appliedNegativeMight, type AppliedMightReduction } from "./negative-modifier.js";
import { hasEffectiveType, clearBoardTypeState, isUnitInstance, unitBaseMight } from "./unit-type.js";
// Copy P1 — the opt-in layer pipeline. `layers.ts` reads back the Might
// primitives this module exports (assaultValue / isAttacker); both are hoisted
// function declarations and neither module runs the other at initialisation,
// which is the same cycle shape this module already has with shield.ts.
import { effectiveMightWithLayers } from "./layers.js";
import { activePreventions, applyDamagePrevention, consumeDamagePreventions, type PreventDamageRecord } from "./prevent-damage.js";
import { protectionSource, protectedFromCounter } from "./protection.js";
import { damageModifiersForTarget, dropDamageModifiersForCard } from "./damage-modifiers.js";
import { queueDamageKillTriggers } from "./damage-kill-watch.js";
import { queueDeathWatchTriggers } from "./death-watch.js";
import { damageOrderScopeActive, requestDamageOrder } from "./damage-order.js";
import { bonusDamageFor } from "./bonus-damage.js";
import { forEachTaggedKeyword } from "./tagged-keyword-grant.js";
// Copy P0 — Board-exit cleanup of copy records (479.1.b / 124.1). This is a
// TYPES-ONLY seam: importing `copy.ts` here would close the runtime cycle
// effects.ts → copy.ts → tokens.ts → effects.ts, so `copy.ts` registers its
// cleanup through `copy-exit-hook.ts` at load time instead.
import { runCopyBoardExitHook } from "./copy-exit-hook.js";
import { occurrenceActor, recordDrawGroup } from "./occurrences.js";
import { currentInstructionSource } from "./effect-choices.js";
import { placeRecycledCards } from "./recycle.js";
import { recycleRuneToDeck } from "./resources.js";
import { hasWhenConsumer, pushObservedTransition, pushTriggerEvent, snapshotZoneTransition } from "./trigger-event-buffer.js";
import {
  dispatchReplacementEffects,
  dispatchTrashDestinationReplacement,
  dispatchUnitEffect,
  REPLACEMENT_DECLINE_EFFECT_ID,
  registerReplacementEffect,
  type KillEvent,
} from "./replacement-dispatch.js";
import { ceaseTokenAt, isTokenEntityId } from "./token-identity.js";

// ─── Error Types ─────────────────────────────────────────────

/**
 * Thrown when a card's effect is not yet supported.
 * The caller MUST catch this and report the card as unsupported —
 * the game instance should NOT count as a valid simulation.
 */
export class UnsupportedRule extends Error {
  constructor(rule: string, message: string) {
    super(`UnsupportedRule [${rule}]: ${message}`);
    this.name = "UnsupportedRule";
  }
}

export class UnsupportedCard extends Error {
  constructor(cardName: string, message: string) {
    super(`UnsupportedCard [${cardName}]: ${message}`);
    this.name = "UnsupportedCard";
  }
}

// ─── Draw ────────────────────────────────────────────────────

/**
 * Draw `count` cards with full Burn Out handling (rule 431).
 *
 * This is the SINGLE entry point for any "Draw N" effect. It delegates to
 * drawWithBurnOut which implements the rule-correct sequence: draw as many
 * as possible, recycle trash (randomized) when the deck empties, award the
 * opponent 1 point per Burn Out, and win immediately if a post-first Burn
 * Out point reaches the Victory Score (rule 431.3.c.1).
 *
 * "Draw 4" is NOT a single splice(0, 4): it is four sequential draw
 * attempts, each of which may independently trigger a Burn Out and — from
 * the second Burn Out onward — potentially end the game immediately.
 *
 * If the game is already over (state.isGameOver), this is a no-op.
 */
export function drawCards(
  state: GameState,
  playerId: PlayerId,
  count: number,
  rng?: Rng,
): void {
  if (state.isGameOver) return;
  drawWithBurnOut(state, playerId, count, rng);
}

/**
 * Draw `count` cards from the top of the player's main deck.
 * Does NOT trigger Burn Out (use drawWithBurnOut in turn.ts for that).
 * Rule 315.4: Draw Phase draws 1 card.
 *
 * Returns the drawn cards (empty if deck is empty).
 */
export function drawCardsEffect(
  state: GameState,
  playerId: PlayerId,
  count: number,
): CardInstance[] {
  const player = state.players[playerId];
  const drawn: CardInstance[] = [];
  const handSizeBefore = player.hand.length;
  for (let i = 0; i < count; i++) {
    const card = player.mainDeck.pop();
    if (!card) break;
    drawIntoHand(state, playerId, card, "effect");
    drawn.push(card);
  }
  recordDrawGroup(state, playerId, handSizeBefore);
  return drawn;
}

// ─── Move Unit ───────────────────────────────────────────────

/** Relocate a board unit or carry out its transfer to a non-board destination. */
export function moveUnitEffect(
  state: GameState,
  instanceId: string,
  destination: Zone,
  bfIndex?: number,
): void {
  assertNotGearMove(state, instanceId, "moveUnitEffect");
  const unit = findUnit(state, instanceId);
  if (!unit || !isUnitInstance(unit) || unit.hidden || (unit.zone !== "base" && unit.zone !== "battlefield")) {
    throw new Error(`Board unit ${instanceId} not found`);
  }
  switch (destination) {
    case "base":
      if (unit.zone !== "base") moveUnitByEffect(state, instanceId, "base", "effectMove");
      return;
    case "battlefield":
      if (bfIndex === undefined || !state.battlefields[bfIndex]) throw new Error(`Invalid battlefield ${bfIndex}`);
      if (unit.battlefieldIndex !== bfIndex) moveUnitByEffect(state, instanceId, bfIndex, "effectMove");
      return;
    case "trash":
      killBoardCard(state, unit, "effect-kill", unit.ownerId);
      return;
    case "hand":
    case "banishment":
      moveCardToZone(state, unit, destination);
      return;
    default:
      throw new UnsupportedRule("moveUnitEffect", `Unsupported unit destination ${destination}`);
  }
}

// ─── Move Card to Zone (central return-to-hand primitive) ────

/** Physical container of a source card, located by object identity. */
interface LocatedSource {
  container: CardInstance[];
  zone: "base" | "battlefield" | "hand" | "trash" | "banishment";
}

/**
 * 107.3.a: the two physical containers a Battlefield can hold cards in.
 *  - `units`         Round 21 representation (a hidden card sits here with
 *                    `hidden === true`; every non-hidden permanent too).
 *  - `facedownCards` the Facedown Zone container (E4 step 1b), materialised
 *                    only while occupied.
 *
 * E4 STEP 2.5: EVERY zone-exit / removal path must look in both. Before this
 * step only `moveCardToZone` did (step 1b), so a card living in the container
 * reported "not found in any supported source container" from kill / bounce /
 * recall / token-cease. This helper is the single place that answers "where is
 * this battlefield card physically stored", so a future write path can move a
 * card into `facedownCards` without any removal primitive silently missing it.
 */
function battlefieldContainerOf(
  battlefield: BattlefieldState,
  card: CardInstance,
): CardInstance[] | undefined {
  if (battlefield.units.includes(card)) return battlefield.units;
  if (battlefield.facedownCards?.includes(card)) return battlefield.facedownCards;
  // 830.1.b.3: Deploy Gear rest at the Battlefield in their own container and
  // are Board cards — a banish / return-to-hand must physically remove them
  // from that container, never leave an orphan behind.
  if (battlefield.deployGears?.includes(card)) return battlefield.deployGears;
  return undefined;
}

/**
 * Remove `card` from whichever Battlefield container physically holds it, by
 * object identity (never by `instanceId` — a duplicated identity would remove
 * the wrong object). Drops the optional `facedownCards` array when it empties
 * so an unoccupied Battlefield keeps byte-identical serialisation (the same
 * housekeeping `moveCardToZone` performs).
 *
 * @returns the container the card was removed from, or undefined when the card
 *          is not stored at that Battlefield. Callers that must fail loudly
 *          check the return value.
 */
export function removeFromBattlefield(
  battlefield: BattlefieldState,
  card: CardInstance,
): CardInstance[] | undefined {
  const container = battlefieldContainerOf(battlefield, card);
  if (container === undefined) return undefined;
  const index = container.indexOf(card);
  if (index < 0) return undefined;
  container.splice(index, 1);
  if (container === battlefield.facedownCards && container.length === 0) {
    delete battlefield.facedownCards;
  }
  if (container === battlefield.deployGears && container.length === 0) {
    delete battlefield.deployGears;
  }
  return container;
}

/**
 * Locate the physical container holding `card`, by object identity (===),
 * across the source zones this primitive supports. Identity — not the card's
 * `zone` field — is the source of truth, so an owner/controller split or a
 * stale derived Gear zone can never mis-route the removal.
 */
function locateSourceContainer(state: GameState, card: CardInstance, fromBanishment: boolean): LocatedSource | undefined {
  for (const player of state.players) {
    if (player.base.includes(card)) return { container: player.base, zone: "base" };
    if (player.hand.includes(card)) return { container: player.hand, zone: "hand" };
    // 108.2: trash is a per-player Non-Board zone; scanned by identity across
    // both players so a card mis-bucketed by an older write path is still found
    // (destination routing below always uses ownerId, never this bucket).
    if (player.trash.includes(card)) return { container: player.trash, zone: "trash" };
    if (fromBanishment && player.banishment.includes(card)) return { container: player.banishment, zone: "banishment" };
  }
  for (const bf of state.battlefields) {
    // 107.3.a: both the Battlefield's Unit list and its Facedown Zone
    // sub-zone are "battlefield" sources for this primitive (E4 step 2.5).
    const container = battlefieldContainerOf(bf, card);
    if (container !== undefined) return { container, zone: "battlefield" };
  }
  return undefined;
}

/**
 * Deck → Trash (Main Deck card placed into its OWNER's Trash).
 *
 * RULE BASIS
 *  - 108.2 / 107.6.f  Trash is a per-player Non-Board zone; a card always lands
 *                     in its OWNER's Trash (owner routing, never the controller).
 *  - 124.1 / 124.2    Non-Board → Non-Board: the card becomes a new object; the
 *                     reset is idempotent for a clean deck card.
 *  - 436.4.b          Not applicable (no Board origin) — no detach runs.
 *
 * Only the Main Deck is a supported source; every other source (hand, board,
 * rune deck, a card already in trash) stays fail-loud (UnsupportedRule / Error)
 * and mutates nothing. Validate-then-mutate; emits exactly ONE zoneTransition
 * event (fromZone "mainDeck" → toZone "trash"). A card type of any kind is
 * accepted (a Spell/Unit/Gear may be trashed from a deck).
 */
function moveDeckCardToTrash(
  state: GameState,
  card: CardInstance,
  opts?: { toPlayer?: "owner" | "controller"; battlefieldIndex?: number; banishSource?: string },
): void {
  if (opts?.toPlayer !== undefined) {
    throw new Error(
      `moveCardToZone: toPlayer is not applicable to a trash move (108.2) — instance ${card.instanceId}`,
    );
  }
  const ownerId: number = card.ownerId;
  if (ownerId !== 0 && ownerId !== 1) {
    throw new Error(`moveCardToZone: card ${card.instanceId} has invalid ownerId ${ownerId}`);
  }
  let deck: CardInstance[] | undefined;
  for (const player of state.players) {
    if (player.mainDeck.includes(card)) {
      deck = player.mainDeck;
      break;
    }
  }
  if (deck === undefined) {
    throw new UnsupportedRule(
      "moveCardToZone",
      `destination "trash" is only supported from the Main Deck; card ${card.instanceId} is not in a Main Deck`,
    );
  }
  if (card.zone !== "mainDeck") {
    throw new Error(
      `moveCardToZone: source mismatch — card ${card.instanceId} is physically in "mainDeck" but its zone field is "${card.zone}"`,
    );
  }
  if (card.attachedToInstanceId !== undefined) {
    throw new Error(
      `moveCardToZone: deck card ${card.instanceId} must not be Attached (attachedToInstanceId=${card.attachedToInstanceId})`,
    );
  }
  const index = deck.indexOf(card);
  if (index < 0) {
    throw new Error(`moveCardToZone: card ${card.instanceId} vanished from its source container`);
  }

  // ── Mutate ──────────────────────────────────────────────────
  const transitionController = card.controllerId;
  deck.splice(index, 1);
  card.zone = "trash";
  card.battlefieldIndex = undefined;
  clearMarkedDamage(card);
  card.modifiers = [];
  card.buffs = 0;
  delete card.grantedKeywords;
  delete card.grantedActivations;
  card.exhausted = false;
  card.stunned = false;
  clearEmpowerStacks(card);
  card.hidden = false;
  delete card.hiddenOnTurn;
  delete card.banishOnDeathTurn;
  // 124.1 / M6: a named tag (The List) is a Board-object attribute; it never survives leaving the Board.
  delete card.namedTag;
  card.attachedToInstanceId = undefined;
  card.controllerId = card.ownerId;
  putInTrash(state, card);

  const transition: TriggerEvent = {
    kind: "zoneTransition",
    sourceInstanceId: card.instanceId,
    entityId: card.entityId,
    cardType: card.cardType as "Unit" | "Spell" | "Gear",
    playerId: transitionController,
    ownerId: card.ownerId,
    fromZone: "mainDeck",
    toZone: "trash",
    zone: "none",
  };
  if (opts?.banishSource !== undefined) transition.source = opts.banishSource;
  (state.pendingTriggerEvents ??= []).push(transition);
}

/**
 * Deck → Banishment (a Main Deck card placed into its OWNER's Banishment).
 *
 * RULE BASIS
 *  - 428.1          A card may be Banished from any zone; the Main Deck is one.
 *  - 108.6.a/b      Banishment is per-player and owner-routed: the card lands in
 *                   its OWNER's Banishment, never the controller's.
 *  - 124.1 / 124.2  Non-Board → Non-Board: the card becomes a new object; every
 *                   cleared Status and Temporary Modification is reset here.
 *  - 436.4.b        Not applicable (no Board origin) — no detach runs.
 *
 * Only the Main Deck is a supported source; every other source keeps failing
 * loud in `moveCardToZone`'s validate step. Validate-then-mutate; emits exactly
 * ONE `zoneTransition` event with a pre-move snapshot (383.3.a).
 */
function moveDeckCardToBanishment(
  state: GameState,
  card: CardInstance,
  opts?: { toPlayer?: "owner" | "controller"; battlefieldIndex?: number; banishSource?: string },
): void {
  if (opts?.toPlayer !== undefined) {
    throw new Error(
      `moveCardToZone: toPlayer is not applicable to a banishment move (108.6.a) — instance ${card.instanceId}`,
    );
  }
  const ownerId: number = card.ownerId;
  if (!Number.isInteger(ownerId) || state.players[ownerId]?.id !== ownerId) {
    throw new Error(`moveCardToZone: card ${card.instanceId} has invalid ownerId ${ownerId}`);
  }
  let deck: CardInstance[] | undefined;
  for (const player of state.players) {
    if (player.mainDeck.includes(card)) {
      deck = player.mainDeck;
      break;
    }
  }
  if (deck === undefined) {
    throw new UnsupportedRule(
      "moveCardToZone",
      `destination "banishment" from the Main Deck requires the card to be in a Main Deck; ${card.instanceId} is not`,
    );
  }
  if (card.zone !== "mainDeck") {
    throw new Error(
      `moveCardToZone: source mismatch — card ${card.instanceId} is physically in "mainDeck" but its zone field is "${card.zone}"`,
    );
  }
  if (card.attachedToInstanceId !== undefined) {
    throw new Error(
      `moveCardToZone: deck card ${card.instanceId} must not be Attached (attachedToInstanceId=${card.attachedToInstanceId})`,
    );
  }
  const index = deck.indexOf(card);
  if (index < 0) {
    throw new Error(`moveCardToZone: card ${card.instanceId} vanished from its source container`);
  }

  // ── Mutate ──────────────────────────────────────────────────
  const transitionController = card.controllerId;
  deck.splice(index, 1);
  card.zone = "banishment";
  card.battlefieldIndex = undefined;
  clearMarkedDamage(card);
  card.modifiers = [];
  card.buffs = 0;
  delete card.grantedKeywords;
  delete card.grantedActivations;
  card.exhausted = false;
  card.stunned = false;
  clearEmpowerStacks(card);
  card.hidden = false;
  delete card.hiddenOnTurn;
  delete card.banishOnDeathTurn;
  // 124.1 / M6: a named tag (The List) is a Board-object attribute; it never survives leaving the Board.
  delete card.namedTag;
  delete card.temporary;
  card.attachedToInstanceId = undefined;
  card.controllerId = card.ownerId;
  // JHIN-2 — 124.1: a new object in Banishment carries no prior "banished with" ledger reference.
  delete card.banishedByInstanceId;
  state.players[ownerId as PlayerId].banishment.push(card);

  // 383.2.c / 428.1: the banish snapshot, taken before the 124.1 reset above.
  if (!state.banishEvents) state.banishEvents = [];
  const record: BanishRecord = {
    instanceId: card.instanceId,
    entityId: card.entityId,
    ownerId: card.ownerId,
    controllerId: transitionController,
    fromZone: "mainDeck" as BanishRecord["fromZone"],
  };
  if (opts?.banishSource !== undefined) record.source = opts.banishSource;
  state.banishEvents.push(record);

  const transition: TriggerEvent = {
    kind: "zoneTransition",
    sourceInstanceId: card.instanceId,
    entityId: card.entityId,
    cardType: card.cardType as "Unit" | "Spell" | "Gear",
    playerId: transitionController,
    ownerId: card.ownerId,
    fromZone: "mainDeck",
    toZone: "banishment",
    zone: "none",
  };
  if (opts?.banishSource !== undefined) transition.source = opts.banishSource;
  (state.pendingTriggerEvents ??= []).push(transition);
}

/**
 * Trash the top `count` cards of `playerId`'s Main Deck (top = array tail),
 * top-first, clamped to the deck size (an empty deck trashes nothing and does
 * not throw — no burn-out, that is a draw rule). Returns the moved cards.
 */
export function trashTopOfDeck(state: GameState, playerId: PlayerId, count: number): CardInstance[] {
  if (!Number.isInteger(count) || count < 0) {
    throw new Error(`trashTopOfDeck: count must be a non-negative integer (got ${String(count)})`);
  }
  const deck = state.players[playerId]?.mainDeck;
  if (deck === undefined) throw new Error(`trashTopOfDeck: player ${String(playerId)} does not exist`);
  const moved: CardInstance[] = [];
  const n = Math.min(count, deck.length);
  for (let i = 0; i < n; i++) {
    const card = deck[deck.length - 1]!;
    moveCardToZone(state, card, "trash");
    moved.push(card);
  }
  return moved;
}

/**
 * The single central entry point for moving a card into a destination Zone.
 * Supported destinations: "hand" (return-to-hand, 056.2) and "banishment"
 * (Banish, 428.1/428.2).
 *
 * RULE BASIS
 *  - 107.6.f / 056.2  A card owned by a player can never be put into another
 *                     player's Hand (a Non-Board zone). If it would be, it is
 *                     put into its OWNER'S hand instead → owner routing.
 *  - 428.1 / 428.2    Banishing places a card from any other zone DIRECTLY into
 *                     Banishment; it is not a Kill (428.2.a) and not a Discard
 *                     (428.2.b). The action itself is a Limited Action (428.4).
 *  - 108.6.a / .b     Each player has their own Banishment and a banished card
 *                     is placed there. The move therefore routes by OWNER, the
 *                     same non-board routing that sends a card to its owner's
 *                     Trash/Hand — never to the effect's controller.
 *  - 124 / 124.1      A Game Object that changes zones to or from a Non-Board
 *                     zone becomes a new object: all Temporary Modifications
 *                     cease (Damage cleared, Modifiers removed) and Statuses
 *                     are cleared (124.2 lists Attached, Controlled, Exhausted,
 *                     Stunned, Empowered, Facedown).
 *  - 436.4.b          When a Top-Most Card changes from a board zone to a
 *                     Non-Board zone, cards Attached to it Detach to the
 *                     bearer's last board location (delegated to detachCard).
 *
 * CONTRACT
 *  - validate-then-mutate: every precondition is checked BEFORE any mutation,
 *    so a rejected move throws and leaves NO half-removed state (§10).
 *  - owner routing: for destination "hand" the card always lands in
 *    `state.players[card.ownerId].hand`. `toPlayer: "controller"` is accepted
 *    for signature compatibility and resolves to the same owner hand, because
 *    107.6.f redirects any other player's hand into the owner's. Destination
 *    "banishment" is ALWAYS the owner's Banishment (108.6.a/b); `toPlayer` is
 *    rejected for it rather than silently ignored.
 *  - supported source zones: "base", "battlefield", "hand", "trash" (a card
 *    already in the destination is rejected). For "hand", card types are
 *    Unit/Gear from any source; Spell ONLY from trash — required by Annie -
 *    Stubborn ("return a spell from your trash"); Morbid Return ("Return a
 *    unit from your trash to your hand", 355.10.a) is only the Unit instance of
 *    trash→hand. Both target a card in the Public trash (108.2.d). For
 *    "banishment" any card type may move: 428.1 allows a card from any zone,
 *    and 428.5's examples cover permanents, hand cards and trash cards.
 *  - trash source: Non-Board → Non-Board, so 124 still applies (reset below runs
 *    unchanged and is idempotent for a clean card; kill paths do not fully clear
 *    modifiers/statuses on entering trash). 436.4.b does NOT apply — it needs a
 *    Board origin — so no detach runs and an Attached trash Gear is rejected.
 *  - unsupported destinations (base/deck/chain/…) stay fail-loud
 *    (UnsupportedRule) and mutate nothing.
 *
 * @throws UnsupportedRule for an unsupported destination or a card type the
 *         destination does not accept ("hand" keeps the Unit/Gear +
 *         Spell-from-trash restriction; "banishment" accepts any card, 428.1).
 * @throws Error when the card is not physically located, its source container
 *         disagrees with its `zone` field, or its Attached state is illegal.
 */
/**
 * Champion Zone → owner's hand, for a Unit (Teemo Swift Scout). Validate-then-mutate.
 *  - 108.3 / 108.2: the Champion Zone is a per-player Non-Board zone; the card goes to its OWNER's hand (107.6.f).
 *  - 124.1 / 124.2: entering a Non-Board zone makes this a new object — the same resets as moveCardToZone.
 *  - 705.1: Champions do not retain Buffs in the Champion Zone, and the new object starts with none.
 *  - Emits exactly one zoneTransition (fromZone "championZone") for the trigger pass.
 */
function moveChampionZoneUnitToHand(state: GameState, card: CardInstance): void {
  const owner = state.players[card.ownerId];
  if (!owner || owner.championZone !== card) {
    throw new Error(`moveCardToZone: card ${card.instanceId} is not in its owner's Champion Zone`);
  }
  if (card.cardType !== "Unit") {
    throw new UnsupportedRule("moveCardToZone", `only a Unit may leave the Champion Zone for hand (${card.cardType})`);
  }
  const transitionController = card.controllerId;
  owner.championZone = null;
  forgetNthTimeMoveCount(state, card.instanceId);
  card.zone = "hand";
  card.battlefieldIndex = undefined;
  clearMarkedDamage(card);
  card.modifiers = [];
  card.buffs = 0;
  delete card.grantedKeywords;
  delete card.grantedActivations;
  card.exhausted = false;
  card.stunned = false;
  clearEmpowerStacks(card);
  card.hidden = false;
  delete card.hiddenOnTurn;
  delete card.temporary;
  delete card.banishOnDeathTurn;
  delete card.namedTag;
  card.attachedToInstanceId = undefined;
  card.controllerId = card.ownerId;
  owner.hand.push(card);
  const transition: TriggerEvent = {
    kind: "zoneTransition",
    sourceInstanceId: card.instanceId,
    entityId: card.entityId,
    cardType: "Unit",
    playerId: transitionController,
    ownerId: card.ownerId,
    fromZone: "championZone",
    toZone: "hand",
    zone: "none",
  };
  (state.pendingTriggerEvents ??= []).push(transition);
}

export function moveCardToZone(
  state: GameState,
  card: CardInstance,
  toZone: Zone,
  opts?: {
    toPlayer?: "owner" | "controller";
    battlefieldIndex?: number;
    /**
     * `toZone` is "banishment" (e.g. "shadow-clone-attack", "flow-delayed", or
     * the effect id an instruction passed in). It NEVER influences the move or
     * the trigger match; it exists so an audit can tell which caller banished
     * the card now that every path shares this one primitive.
     */
    banishSource?: string;
  },
): void {
  // Champion Zone → hand (Teemo Swift Scout: "Put a Teemo unit you own into your hand from your Champion Zone").
  // The Champion Zone is a single slot, not a container array, so it has its own narrow branch (124.1 new object).
  if (card.zone === "championZone" && toZone === "hand") {
    moveChampionZoneUnitToHand(state, card);
    return;
  }
  // Deck→Trash branch (R85 deck-trash-transition): the only "trash" destination
  // this primitive accepts. Handled separately so the hand/banishment paths
  // below are byte-for-byte unchanged.
  if (toZone === "trash") {
    moveDeckCardToTrash(state, card, opts);
    return;
  }
  // Deck→Banishment branch (R85 reveal-banish-top — Blind Fury). 428.1: any card
  // may be Banished from any zone, the Main Deck included. Routed to the SAME
  // helpers as the deck→trash branch so the 124.1 reset, owner routing
  // (108.6.a/b) and the zone-transition event stay in one place.
  if (toZone === "banishment" && card.zone === "mainDeck"
      && state.players.some((p) => p.mainDeck.includes(card))) {
    moveDeckCardToBanishment(state, card, opts);
    return;
  }
  // ── Validate (no mutation performed yet) ────────────────────
  if (toZone !== "hand" && toZone !== "banishment") {
    throw new UnsupportedRule(
      "moveCardToZone",
      `destination zone "${toZone}" is not supported (only "hand" and "banishment")`,
    );
  }
  const toBanishment = toZone === "banishment";
  // 108.6.a/b: a Banishment is per-player and owner-routed, so the hand-only
  // `toPlayer` option has no meaning here — reject it instead of ignoring it.
  if (toBanishment && opts?.toPlayer !== undefined) {
    throw new Error(
      `moveCardToZone: toPlayer is not applicable to a banishment move (108.6.a) — instance ${card.instanceId}`,
    );
  }
  // Locate first: the allowed card types depend on the source zone.
  const source = locateSourceContainer(state, card, toZone === "hand");
  const fromTrash = source?.zone === "trash";
  // 428.1: any card may be banished from any zone it is in. The "hand" path
  // keeps its historical type restriction (Unit/Gear, Spell only from trash).
  // B1 — "from the facedown container" branch (Pack of Wonders, "[Hidden] card" target): a facedown
  // Spell on a Battlefield (its Facedown Zone container, 107.3.a) may return to its OWNER's hand. It is
  // a facedown card, not a Unit (355.9.a.3); the generic path below reveals it (422.4 clears `hidden`).
  // Units and Gear already reach hand from the Battlefield; only the Spell needed this admission.
  const facedownSpellToHand = toZone === "hand" && source?.zone === "battlefield" &&
    card.cardType === "Spell" && card.hidden === true;
  const typeAllowed = toBanishment || source?.zone === "banishment" || facedownSpellToHand ||
    card.cardType === "Unit" || card.cardType === "Gear" || (fromTrash && card.cardType === "Spell");
  if (!typeAllowed) {
    throw new UnsupportedRule(
      "moveCardToZone",
      `card type "${card.cardType}" cannot be moved to hand (Unit/Gear; Spell only from trash)`,
    );
  }

  const ownerId: number = card.ownerId;
  if (ownerId !== 0 && ownerId !== 1) {
    throw new Error(`moveCardToZone: card ${card.instanceId} has invalid ownerId ${ownerId}`);
  }

  if (!source) {
    throw new Error(
      `moveCardToZone: card ${card.instanceId} not found in any supported source container (base, battlefield, hand, trash)`,
    );
  }
  if (source.zone === toZone) {
    throw new Error(`moveCardToZone: card ${card.instanceId} is already in "${toZone}"`);
  }
  // Source consistency: the card's zone field must agree with the container it
  // physically lives in. Gear on the board reside in their owner's base array
  // while their zone is derived from their bearer (435.4) and may be briefly // RULE-DELETED-IN-1.5: 待语义复核
  // stale (detached-at-battlefield before the Cleanup recall) — that case is
  // expected for Gear and is rewritten below, so it is exempted here.
  const gearInBase = card.cardType === "Gear" && source.zone === "base";
  if (!gearInBase && card.zone !== source.zone) {
    throw new Error(
      `moveCardToZone: source mismatch — card ${card.instanceId} is physically in "${source.zone}" but its zone field is "${card.zone}"`,
    );
  }
  // Attached-state legality.
  if (isUnitInstance(card) && card.attachedToInstanceId !== undefined) {
    throw new Error(
      `moveCardToZone: Unit ${card.instanceId} must not be Attached (attachedToInstanceId=${card.attachedToInstanceId})`,
    );
  }
  if (fromTrash && card.attachedToInstanceId !== undefined) {
    // A trash card has no bearer (Non-Board); detaching it would touch a Board object.
    throw new Error(
      `moveCardToZone: trash card ${card.instanceId} must not be Attached (attachedToInstanceId=${card.attachedToInstanceId})`,
    );
  }
  if (card.cardType === "Gear" && card.attachedToInstanceId !== undefined && !fromTrash) {
    if (!findBoardCard(state, card.attachedToInstanceId)) {
      throw new Error(
        `moveCardToZone: Gear ${card.instanceId} claims to be Attached to missing bearer ${card.attachedToInstanceId}`,
      );
    }
  }
  // Locate the exact index before mutating (identity search above guarantees it
  // exists; this keeps every throw ahead of the first mutation).
  const sourceIndex = source.container.indexOf(card);
  if (sourceIndex < 0) {
    throw new Error(`moveCardToZone: card ${card.instanceId} vanished from its source container`);
  }

  // Destination player. 107.6.f / 056.2: a hand always resolves to the owner.
  // 108.6.a/b: each player's Banishment receives only that player's own cards,
  // so a banish is owner-routed unconditionally. `toPlayer` therefore never
  // changes the destination player in either mode.
  const destinationId: PlayerId = card.ownerId;
  const moveReason = toBanishment ? "banish" : "return-to-hand";
  if (toZone === "hand" && isUnitInstance(card) && dispatchUnitEffect(state, card, { outcome: "return-to-hand" }) !== "none") return;

  // ── Mutate (every precondition has passed) ──────────────────
  // R85 — zone-transition snapshot: taken before ANY mutation (the 436.4.b
  // detach and the 124.1 reset both rewrite the live fields), so the event
  // describes the card as it stood when it left its origin zone.
  const transition = snapshotZoneTransition(card, toZone, bearerOf(state, card) ?? card, opts?.banishSource);
  // R84 — 383.2.c / 428.1: record the banish SNAPSHOT here, before anything is
  // reset or relocated. The trigger pass runs AFTER this move completes, and
  // by then the object is a new one (124.1) whose controllerId has been
  // rewritten, so a "When this is banished" ability must read this record.
  // Written exactly once per card entering Banishment: the `source.zone ===
  // toZone` guard above already rejected a card that is in Banishment already.
  // The buffer is OPTIONAL and drained by the next trigger pass, so a game
  // that banishes nothing keeps no field (hash-neutral).
  if (toBanishment) {
    // 428.1: `fromZone` is the origin the card was in when it was banished.
    // The CARD's zone field is authoritative here rather than the container:
    // an attached Gear physically lives in its owner's `base` array while its
    // location is a Battlefield (435.4), which is exactly the `gearInBase`
    // exemption the consistency check above allows.
    const fromZone = card.zone;
    if (fromZone !== "base" && fromZone !== "battlefield" &&
        fromZone !== "hand" && fromZone !== "trash") {
      throw new Error(
        `moveCardToZone: banish from unsupported source zone "${fromZone}" — instance ${card.instanceId}`,
      );
    }
    const record: BanishRecord = {
      instanceId: card.instanceId,
      entityId: card.entityId,
      ...(card.copiedRulesEntityId !== undefined && { copiedRulesEntityId: card.copiedRulesEntityId }),
      // 108.6.a/b: the destination is the OWNER's Banishment.
      ownerId: card.ownerId,
      // 383.3.a: the source's controller at the moment of the banish.
      controllerId: card.controllerId,
      fromZone,
    };
    const caller = opts?.banishSource;
    if (caller !== undefined) record.source = caller;
    if (!state.banishEvents) state.banishEvents = [];
    state.banishEvents.push(record);
  }

  // 436.4.b (1.5; was 435.4.b): a Unit leaving the board detaches its Attached
  // Gear to its last board location. detachCard reads the bearer's CURRENT
  // location, so this MUST run before the bearer leaves its container.
  // DUAL BASIS — both rules govern this block:
  //   719.5  — every Attached card Detaches, remaining in its current zone;
  //   436.4.b — the detached card's location is the bearer's last board one.
  // Board origin only; a trash source skips the whole detach block.
  if (!fromTrash) {
    if (card.attachedToInstanceId === undefined) {
      for (const gear of attachedGearOf(state, card)) {
        detachCard(state, gear, `bearer-${moveReason}`);
      }
    } else if (card.attachedToInstanceId !== undefined) {
      // A Gear moving itself off the board detaches from its bearer first (435.1). // RULE-DELETED-IN-1.5: 待语义复核
      detachCard(state, card, moveReason);
    }
  }

  // Remove from the physical source container (paired with the insertion below).
  source.container.splice(sourceIndex, 1);
  // 383.2.a — leaving the Board for Hand/Banishment ends this object's Nth-time count.
  forgetNthTimeMoveCount(state, card.instanceId);
  // The optional Facedown Zone container is dropped when it empties, so no
  // battlefield serialises an empty `facedownCards` (semantic-hash neutrality).
  for (const bf of state.battlefields) {
    if (bf.facedownCards !== undefined && bf.facedownCards.length === 0) delete bf.facedownCards;
  }

  // 124.1 / 124.2: entering a Non-Board zone makes this a new object — clear
  // Damage, Temporary Modifications and all cleared Statuses.
  card.zone = toZone;
  resetNonBoardObject(state, card);

  // Destination insertion. Both arrays always exist, so this can never fail
  // after the source removal — no card can be lost (§12).
  const owner = state.players[destinationId];
  const index = owner[toZone].push(card) - 1;
  ceaseTokenAt(state, owner, toZone, index);

  // 479.1.b / 124.1: copied traits are BOARD traits — a Game Object leaving the
  // Board for a Non-Board zone becomes a new object and carries none of them
  // over. The hook (registered by `copy.ts`) restores the target's own traits
  // and drops its record; it is a no-op when no copy module was loaded, and it
  // re-checks the instance itself, so a game with no copy effect is
  // byte-identical (hash-neutral).
  if (source.zone === "base" || source.zone === "battlefield") {
    runCopyBoardExitHook(state, card.instanceId);
  }

  // R85 — the zone-transition event, exactly once per completed move. Pushed
  // to the shared FIFO trigger buffer (`pendingTriggerEvents`, drained by the
  // next trigger pass, never serialised once drained), so no new GameState
  // field exists. Pre-move snapshot values only (383.3.a).
  pushTriggerEvent(state, transition);
}

function resetNonBoardObject(state: GameState, card: CardInstance): void {
  dropDamageModifiersForCard(state, card.instanceId);
  delete card.boardEntrySeq;
  delete card.cannotMoveThisTurn;
  delete card.banishmentVisit;
  delete card.banishmentPermission;
  clearBoardTypeState(card);
  card.battlefieldIndex = undefined;
  clearMarkedDamage(card);
  card.modifiers = [];
  card.buffs = 0;
  // 124.1/124.2: granted passive keywords are attributes of the Board object;
  // the Non-Board object starts with none (printed keywords are untouched).
  delete card.grantedKeywords;
  delete card.grantedActivations;
  card.exhausted = false;
  card.stunned = false;
  clearEmpowerStacks(card);
  card.hidden = false;
  delete card.hiddenOnTurn;

  // Non-Board object starts without it (816.1.b / 124.1).
  delete card.temporary;
  // 369/370 + 124.1: a "would die this turn, banish instead" mark (Smite) is a
  // Board-object attribute; the Non-Board object starts with none. `delete`,
  // not `= undefined`, so no key is serialised (hash-neutral).
  delete card.banishOnDeathTurn;
  // 124.1 / M6: a named tag (The List) is a Board-object attribute; it never survives leaving the Board.
  delete card.namedTag;
  card.attachedToInstanceId = undefined;
  card.controllerId = card.ownerId;
  // JHIN-2 — 124.1: a new object in a Non-Board zone carries no "banished with" ledger reference.
  delete card.banishedByInstanceId;
}

// ─── Buff/Debuff Might ───────────────────────────────────────

/**
 * Parse the printed Assault Value from a Unit's denormalized keyword list
 * (rule 807.1.b): "[Assault X]" contributes X, an omitted X is 1 (807.1.b.3).
 * Multiple printed instances are summed (807.2). Case-insensitive so both the
 * card-data spelling ("Assault 2") and folded lowercase form ("assault") work.
 *
 * This is a PURE read — it never mutates the Unit.
 */
export function printedAssaultValue(unit: CardInstance): number {
  return tokenValue(unit.keywords, "assault");
}

/**
 * The Unit's current Assault Value (rules 807.1.b.2 / 807.2 / 807.3).
 *
 * Sums every Assault source on the Unit: printed keywords plus all granted
 * Assault modifiers (single stacking rule — 807.2 "the Assault Value of all
 * granted Assault keywords is summed"). This value is a CHARACTERISTIC of the
 * Unit and is reported whether or not the Unit is currently an attacker
 * (807.3), so effects that reference "my Assault" can read it. Only
 * effectiveMight() decides whether the value is currently added to Might.
 */
export function assaultValue(state: GameState, unit: CardInstance): number {
  return keywordCharacteristic(state, unit, "assault").value;
}

/**
 * Pride of Nazumah — grant "I have [Assault] equal to my [Shield]" to a Unit for a duration.
 *
 * Pushes one TemporaryModifier per grant (`stat: "assaultEqualToShield"`, amount 1). It is NOT
 * deduplicated: 807.2 sums the Assault Value of every granted instance, so two grants give twice
 * the Unit's current Shield. The Assault value is read live by assaultValue() (never stored), so a
 * Shield change is followed at once. A Unit with no Shield contributes 0.
 */
export function grantAssaultEqualToShield(
  state: GameState,
  instanceId: string,
  duration: ModifierDuration,
  sourceEntityId: string,
  sourceInstanceId: string,
): void {
  const unit = findUnit(state, instanceId);
  if (!unit) throw new Error(`grantAssaultEqualToShield: Unit ${instanceId} not found`);
  if (!isUnitInstance(unit)) throw new Error(`grantAssaultEqualToShield: target ${instanceId} is not a Unit`);
  if (!unit.modifiers) unit.modifiers = [];
  unit.modifiers.push({
    stat: "assaultEqualToShield",
    amount: 1,
    duration,
    sourceEntityId,
    sourceInstanceId,
  });
}

/**
 * Static Assault from board sources (807.1.b / 807.2): every `assaultAura`
 * source at the Unit's Battlefield with the same controller contributes its
 * amount (unless the aura prints "OTHER" — `excludeSource` — in which case the
 * source never buffs itself). Sources are the Battlefield's Units and its
 * Deploy Gear container (830.1.b.3 — Gear at a Battlefield are not in `units`).
 * Face-down sources have no active text (811), so they are skipped.
 *
 * Pure read; no state is stored, so the value follows the source's presence.
 */
function assaultAuraTotal(state: GameState, unit: CardInstance): number {
  if (!isUnitInstance(unit)) return 0;
  if (unit.zone !== "battlefield" || unit.battlefieldIndex === undefined) return 0;
  const bf = state.battlefields[unit.battlefieldIndex];
  if (!bf) return 0;
  let total = 0;
  for (const source of [...bf.units, ...(bf.deployGears ?? [])]) {
    if (source.hidden || source.controllerId !== unit.controllerId) continue;
    for (const id of rulesTextSources(state, source)) {
      const aura = getCardDefinition(id)?.assaultAura;
      if (aura && !(aura.excludeSource && source.instanceId === unit.instanceId)) total += aura.amount;
    }
  }
  return total;
}

/**
 * P1b-2a — Lucian Purifier (sfd-183-221): "Your Equipment each give [Assault]."
 * Every Equipment attached to `unit` (818.3, 435.4) whose CONTROLLER has a Legend in the Legend
 * Zone declaring `equipmentGrantsAssault` adds that amount (807.2: granted Assault sums). The
 * bearer's controller is irrelevant. An unattached Equipment has no bearer and gives nothing;
 * detaching removes the grant on the next read (derived, never stored). Face-down Legends carry
 * no active text (811).
 */
function equipmentAssaultTotal(state: GameState, unit: CardInstance): number {
  if (!isUnitInstance(unit)) return 0;
  let total = 0;
  for (const gear of attachedGearOf(state, unit)) {
    const gearDef = getCardDefinition(gear.entityId);
    if (gearDef?.gear === undefined || gearDef.gear.equippable === false) continue;
    for (const legend of legendZoneCardsOf(state.players[gear.controllerId])) {
      if (legend.hidden || legend.controllerId !== gear.controllerId) continue;
      total += getCardDefinition(legend.entityId)?.equipmentGrantsAssault ?? 0;
    }
  }
  return total;
}

/**
 * Rule 807.1.d: "Being an attacker means the Unit has gained the Attacker
 * designation during Combat." In this engine the designation is
 * BattlefieldState.attackerId, set when a Combat is staged and cleared when it
 * ends (combat.ts / scoring.ts). A Unit is an attacker iff it is at that
 * Battlefield and its controller holds the designation.
 */
export function isCombatParticipant(state: GameState, unit: CardInstance): boolean {
  const showdown = state.activeShowdown;
  return !!showdown?.combat && showdown.battlefieldIndex === unit.battlefieldIndex && (isAttacker(state, unit) || isDefender(state, unit));
}

export function isAttacker(state: GameState, unit: CardInstance): boolean {
  if (unit.zone !== "battlefield" || unit.battlefieldIndex === undefined) return false;
  const bf = state.battlefields[unit.battlefieldIndex];
  if (!bf || !bf.contested || bf.attackerId === null) return false;
  return bf.attackerId === unit.controllerId;
}

/**
 * Grant Assault X to a Unit for a duration (rules 801.3 / 807.2).
 *
 * Pushes a TemporaryModifier with `stat: "assault"`; it participates in the
 * same expiration/reset machinery as Might modifiers (317.2.c for "this turn",
 * 124.1/124.2 for leaving the Board) and is summed by assaultValue(). This is
 * the single granting entry point — card handlers must not write keyword or
 * modifier fields directly.
 */
export function grantAssault(
  state: GameState,
  instanceId: string,
  amount: number,
  duration: ModifierDuration,
  sourceEntityId: string,
  sourceInstanceId: string,
): void {
  if (!Number.isInteger(amount) || amount < 1) {
    throw new Error(`grantAssault: Assault Value must be a positive integer (got ${amount})`);
  }
  const unit = findUnit(state, instanceId);
  if (!unit) throw new Error(`Unit ${instanceId} not found`);
  if (!unit.modifiers) unit.modifiers = [];
  unit.modifiers.push({
    stat: "assault",
    amount,
    duration,
    sourceEntityId,
    sourceInstanceId,
  });
}

/**
 * Grant Deflect X to a Unit for a duration (rules 809.1 / 809.2 and 801.3).
 *
 * Pushes a TemporaryModifier with `stat: "deflect"`. It participates in the
 * same expiration/reset machinery as Might modifiers (317.2.c for "this turn",
 * 124.1/124.2 for leaving the Board) and is summed by
 * deflect.ts::deflectValueWithAuras() together with printed Deflect and static
 * Deflect auras. This is the single granting entry point — card handlers must
 * not write modifier fields directly.
 *
 * @param amount positive Deflect value.
 * @param duration "untilEndOfTurn" (317.2.c) or "whileOnBoard" (124.1/124.2).
 */
export function grantDeflect(
  state: GameState,
  instanceId: string,
  amount: number,
  duration: ModifierDuration,
  sourceEntityId: string,
  sourceInstanceId: string,
): void {
  if (!Number.isInteger(amount) || amount < 1) {
    throw new Error(`grantDeflect: Deflect value must be a positive integer (got ${amount})`);
  }
  addDeflectModifier(state, instanceId, amount, duration, sourceEntityId, sourceInstanceId);
}

/**
 * Grant Shield X to a Unit for a duration (rules 801.3 / 814.2).
 *
 * Each source is recorded as a TemporaryModifier and summed by
 * shield.ts::shieldValue(). Reapplying the same source/value/duration is
 * idempotent; separate sources add together. Existing zone and turn cleanup
 * handles the modifier lifetime (124.1/124.2 and 317.2.c).
 */
export function grantShield(
  state: GameState,
  instanceId: string,
  amount: number,
  duration: ModifierDuration,
  sourceEntityId: string,
  sourceInstanceId: string,
  grantId?: string,
): void {
  if (!Number.isInteger(amount) || amount < 1) {
    throw new Error(`grantShield: Shield Value must be a positive integer (got ${amount})`);
  }
  if (duration !== "untilEndOfTurn" && duration !== "untilEndOfCombat" && duration !== "whileOnBoard") {
    throw new Error(`grantShield: invalid duration (${String(duration)})`);
  }
  if (!sourceEntityId || !sourceInstanceId) {
    throw new Error("grantShield: source entity and instance IDs are required");
  }
  const unit = findUnit(state, instanceId);
  if (!unit) throw new Error(`Unit ${instanceId} not found`);
  if (!isUnitInstance(unit)) {
    throw new Error(`grantShield: target ${instanceId} is not a Unit`);
  }
  if (!unit.modifiers) unit.modifiers = [];
  const duplicate = unit.modifiers.some((modifier) =>
    modifier.stat === "shield" && modifier.amount === amount &&
    modifier.duration === duration && modifier.sourceEntityId === sourceEntityId &&
    modifier.sourceInstanceId === sourceInstanceId && modifier.grantId === grantId,
  );
  if (duplicate) return;
  unit.modifiers.push({
    stat: "shield",
    ...(grantId !== undefined && { grantId }),
    amount,
    duration,
    sourceEntityId,
    sourceInstanceId,
  });
}

// ─── Granted passive keywords (Ganking / Tank) ──────────────
/**
 * A passive keyword granted to a Board Unit for a bounded duration.
 *
 * Ganking (810) and Tank (815) are Passive Ability keywords, not arithmetic
 * stats, so they cannot ride on `TemporaryModifier` (whose `stat` union is
 * Might/Assault/Deflect/Shield). They still follow the SAME lifetime rules as
 * those modifiers:
 *  - "untilEndOfTurn": expires with every other "this turn" effect in the
 *    Ending Phase Expiration Step (317.2.c);
 *  - "untilEndOfCombat": expires when the granting Combat finishes (468.7);
 *  - "whileOnBoard": lasts while the object stays on the Board and ceases when
 *    it changes zone (124.1/124.2).
 *
 * The ledger is an ordered list so the same keyword can be granted by several
 * independent sources; a keyword's presence is "at least one live entry".
 */
export interface GrantedKeyword {
  /** Normalized keyword name, e.g. "Ganking" or "Tank". */
  keyword: string;
  duration: ModifierDuration;
  sourceEntityId: string;
  sourceInstanceId: string;
  grantId?: string;
}

// The optional field lives next to the ledger that owns it. `types.ts` is
// untouched: the property is absent unless a keyword is actually granted, so
// every existing state snapshot / golden hash stays byte-identical when no
// grant has ever happened.
declare module "./types.js" {
  interface CardInstance {
    /** Live granted passive keywords (see GrantedKeyword). */
    grantedKeywords?: GrantedKeyword[];
  }
}

/**
 * A continuous (static) keyword grant, registered by a card module.
 *
 * Used when a printed static ability says "While <condition>, I have
 * [Keyword]" — the ability has no duration of its own, so it must be
 * re-evaluated on every read instead of being pushed/removed. The registered
 * `condition` runs against the LIVE state (e.g. `mighty.ts::isMighty`), so
 * crossing/re-crossing the condition changes the answer with no bookkeeping.
 */
export interface ContinuousKeywordGrant {
  /** entityId the printed static ability belongs to. */
  entityId: string;
  /** Keywords the ability grants while `condition` holds. */
  keywords: readonly string[];
  condition: (state: GameState, unit: CardInstance) => boolean;
}

const continuousKeywordGrants: ContinuousKeywordGrant[] = [];

/** Registration-order snapshot for the execution-table fingerprint (order = dispatch order). */
export function continuousKeywordGrantTableEntries(): readonly ContinuousKeywordGrant[] {
  return [...continuousKeywordGrants];
}

/** Register a static "while <condition>, I have [Keyword]" grant (idempotent). */
export function registerContinuousKeywordGrant(grant: ContinuousKeywordGrant): void {
  if (!grant.entityId) throw new Error("registerContinuousKeywordGrant: entityId is required");
  if (grant.keywords.length === 0) {
    throw new Error("registerContinuousKeywordGrant: at least one keyword is required");
  }
  const duplicate = continuousKeywordGrants.some((existing) =>
    existing.entityId === grant.entityId &&
    existing.condition === grant.condition &&
    existing.keywords.length === grant.keywords.length &&
    existing.keywords.every((k, i) => normalizeKeyword(k) === normalizeKeyword(grant.keywords[i]!)),
  );
  if (duplicate) return;
  continuousKeywordGrants.push({
    entityId: grant.entityId,
    keywords: [...grant.keywords],
    condition: grant.condition,
  });
}

/** Remove every registered continuous grant (test isolation / re-registration). */
export function clearContinuousKeywordGrants(): void {
  continuousKeywordGrants.length = 0;
}

/** Does the legacy continuous-grant table already hold a grant for this entity? (static-derive conflict guard) */
export function hasContinuousKeywordGrantFor(entityId: string): boolean {
  return continuousKeywordGrants.some((grant) => grant.entityId === entityId);
}

function normalizeKeyword(keyword: string): string {
  return keyword.trim().toLowerCase();
}

function grantedKeywordsOf(unit: CardInstance): readonly GrantedKeyword[] {
  return unit.grantedKeywords ?? [];
}

/** Is `keyword` present in the instance's granted-keyword ledger? (pure read) */
export function hasGrantedKeyword(unit: CardInstance, keyword: string): boolean {
  if (unit.hidden || (unit.zone !== "base" && unit.zone !== "battlefield" && unit.zone !== "legendZone")) return false;
  const { keywordId } = parseKeyword(keyword);
  const named = tokenValue(grantedKeywordsOf(unit).map(entry => entry.keyword), keywordId);
  const flag = Number(keywordId === "temporary" && unit.temporary === true);
  return combineKeywordValues(keywordId, named, flag) + localModifierValue(unit, keywordId) > 0;
}

function printedKeywordValue(card: CardInstance, keywordId: string, keywords: readonly string[] | undefined = card.keywords,
  rules = card.copiedRulesEntityId ?? card.entityId): number {
  if (keywordId === "shield" && isUnitInstance(card) && SHIELD_VALUES[rules] !== undefined) {
    return SHIELD_VALUES[rules]!;
  }
  const printed = tokenValue(keywords, keywordId);
  if (printed) return printed;
  switch (keywordId) {
    case "temporary": return Number(getCardDefinition(rules)?.temporary === true);
    case "tank": return Number(isPrintedTankUnit(rules));
    case "backline": return Number(isPrintedBacklineUnit(rules));
    default: return 0;
  }
}

function localModifierValue(card: CardInstance, keywordId: string): number {
  if (!keywordStacks(keywordId)) return 0;
  let total = 0;
  for (const modifier of card.modifiers ?? []) {
    if (modifier.stat === keywordId) total += modifier.amount;
  }
  return total;
}

function boardKeywordBonus(state: GameState, card: CardInstance, keywordId: string): number {
  switch (keywordId) {
    case "temporary": return Number(card.temporary === true);
    case "deflect": return levelDeflectValue(state, card) + deflectAuraValue(state, card);
    case "shield": return shieldValueFromAttachedGear(state, card) + shieldAuraTotal(state, card) +
      blackFlameAltarShieldBonus(state, card);
    case "ganking": {
      if (!isUnitInstance(card)) return 0;
      const localGear = boardGears(state).some(gear => {
        if (!getCardDefinition(gear.entityId)?.gear?.grantsLocalFriendlyGanking) return false;
        const bearer = bearerOf(state, gear);
        return bearer?.controllerId === card.controllerId && bearer.zone === card.zone && bearer.battlefieldIndex === card.battlefieldIndex;
      });
      return Number(localGear || battlefieldGrantsGanking(state, card) || rulesTextSources(state, card).some(id => {
        const threshold = getCardDefinition(id)?.levelGanking;
        return threshold !== undefined && (state.players[card.controllerId]?.xp ?? 0) >= threshold;
      }));
    }
    case "assault": {
      let total = assaultAuraTotal(state, card) + equipmentAssaultTotal(state, card) + assaultCountTotal(state, card);
      for (const modifier of card.modifiers ?? []) {
        if (modifier.stat === "assaultEqualToShield") total += modifier.amount * shieldValue(state, card);
      }
      return total;
    }
    default: return 0;
  }
}

export function keywordCharacteristic(
  state: GameState, card: CardInstance, keyword: string, scope: KeywordScope = "EFFECTIVE",
): KeywordCharacteristic {
  const { keywordId } = parseKeyword(keyword);
  if (scope === "PRINTED_ONLY") return { keywordId, value: printedKeywordValue(card, keywordId, copyableKeywords(card, state)) };
  if (card.hidden) return { keywordId, value: 0 };
  return { keywordId, value: effectiveKeywordValue(state, card, keywordId, namedKeywordGrants(state, card, keywordId)) };
}

function effectiveKeywordValue(state: GameState, card: CardInstance, keywordId: string, namedGrants: readonly string[]): number {
  const printed = printedKeywordValue(card, keywordId);
  const onBoard = card.zone === "base" || card.zone === "battlefield";
  let granted = 0;
  for (const { traits } of attachedEffectText(state, card)) {
    const value = printedKeywordValue(card, keywordId, traits.keywords, traits.rulesEntityId ?? "");
    granted = combineKeywordValues(keywordId, granted, value);
  }
  if (keywordId === "repeat" && card.cardType === "Spell" && (card.zone === "hand" || card.zone === "chain")) {
    granted = Number(syndraSpellRepeatCost(state, card.controllerId) !== undefined);
  }
  const named = tokenValue(namedGrants, keywordId);
  granted = combineKeywordValues(keywordId, granted, named);
  if (onBoard) granted = combineKeywordValues(keywordId, granted, boardKeywordBonus(state, card, keywordId));
  if (onBoard || card.zone === "legendZone") {
    granted += localModifierValue(card, keywordId);
  }
  const value = combineKeywordValues(keywordId, printed, granted);
  return Math.max(0, value);
}

export function hasKeyword(state: GameState, card: CardInstance, keyword: string, scope: KeywordScope = "EFFECTIVE"): boolean {
  const value = keywordCharacteristic(state, card, keyword, scope).value;
  return value > 0 && (!/\s+\d+$/.test(keyword.trim()) || parseKeyword(keyword).value === value);
}

/**
 * Instances currently evaluating a continuous-grant condition. A condition such
 * as [Mighty] reads effective Might, which itself reads Shield (814.1.c), which
 * reads the grant — a cycle. While a grant is being evaluated for an instance,
 * nested reads of THAT grant count as inactive, i.e. the grant never
 * contributes to its own condition (least fixpoint: Fiora at 4 Might as a
 * defender is not Mighty because Shield is not yet granted). Transient, never
 * stored in GameState.
 */
const evaluatingGrants = new Set<string>();

function continuousGrantActive(
  state: GameState,
  unit: CardInstance,
  grant: ContinuousKeywordGrant,
): boolean {
  const key = `${unit.instanceId}|${grant.entityId}|${grant.keywords.join(",")}`;
  if (evaluatingGrants.has(key)) return false;
  evaluatingGrants.add(key);
  try {
    return grant.condition(state, unit);
  } finally {
    evaluatingGrants.delete(key);
  }
}

/**
 * Keyword strings granted to `unit` RIGHT NOW by non-printed sources: the
 * granted-keyword ledger plus every active continuous grant. Value keywords
 * ("Shield 2", "Deflect") are summed from this by shield.ts / deflect.ts so
 * Might, combat and cost-tax paths read the same continuous grants (809.2/814.2).
 * Pure read.
 */
function namedKeywordGrants(state: GameState, unit: CardInstance, keywordId?: string, sources?: Set<string>): string[] {
  if (unit.hidden) return [];
  const matches = (keyword: string) => keywordId === undefined || parseKeyword(keyword).keywordId === keywordId;
  const out: string[] = [];
  function add(keyword: string, sourceInstanceId: string | undefined) {
    if (!matches(keyword)) return;
    out.push(keyword);
    if (sources) {
      if (sourceInstanceId === undefined) throw new Error(`Missing grant source instance for ${keyword}`);
      sources.add(sourceInstanceId);
    }
  }
  if (isDeployGear(unit)) {
    for (const source of boardUnitsOrGears(state, unit.controllerId)) {
      for (const id of rulesTextSources(state, source)) {
        for (const keyword of getCardDefinition(id)?.friendlyDeployGearKeywords ?? []) add(keyword, source.instanceId);
      }
    }
  }
  const onBoard = unit.zone === "base" || unit.zone === "battlefield";
  if (onBoard) {
    for (const entry of grantedKeywordsOf(unit)) add(entry.keyword, entry.sourceInstanceId);
    for (const rulesId of rulesTextSources(state, unit)) {
      const ledger = getCardDefinition(rulesId)?.keywordsIfTurnLedger;
      if (ledger && turnLedgerCount(state, unit.controllerId, ledger.fact) >= ledger.atLeast) {
        for (const keyword of ledger.keywords) add(keyword, unit.instanceId);
      }
      for (const grant of continuousKeywordGrants) {
        if ((grant.entityId === rulesId || grant.entityId === LEGACY_DEFINITION_ALIASES[rulesId]) && grant.keywords.some(matches) && continuousGrantActive(state, unit, grant)) {
          for (const keyword of grant.keywords) add(keyword, unit.instanceId);
        }
      }
    }
  }
  const ifMissing: { keyword: string; source?: string }[] = [];
  forEachTaggedKeyword(state, unit, matches, (keyword, source, missing) => {
    if (missing) ifMissing.push({ keyword, source });
    else add(keyword, source);
  });
  if (!onBoard) return out;
  if (hasRegisteredStaticSpecs()) derivedStaticKeywords(state, unit, registeredStaticSpecs, add);
  for (const { keyword, source } of ifMissing) {
    if (effectiveKeywordValue(state, unit, parseKeyword(keyword).keywordId, out) === 0) add(keyword, source);
  }
  return out;
}

export function grantedVisionSources(state: GameState, unit: CardInstance): string[] {
  const sources = new Set<string>();
  namedKeywordGrants(state, unit, "vision", sources);
  return [...sources].sort();
}

export function effectiveKeywordTokens(state: GameState, unit: CardInstance): string[] {
  const names = new Set([...(unit.keywords ?? []), ...grantedKeywordInstances(state, unit), "Tank", "Backline", "Temporary", "Shield"]
    .map(token => parseKeyword(token).keywordId));
  return [...names].flatMap(name => {
    const { value } = keywordCharacteristic(state, unit, name);
    return value > 0 ? [value === 1 ? name : `${name} ${value}`] : [];
  });
}

export function grantedKeywordInstances(state: GameState, unit: CardInstance): string[] {
  const out = namedKeywordGrants(state, unit);
  if (unit.hidden || (unit.zone !== "base" && unit.zone !== "battlefield")) return out;
  for (const name of ["Assault", "Deflect", "Disarm", "Ganking", "Shield", "Temporary"]) {
    const keywordId = name.toLowerCase();
    const value = boardKeywordBonus(state, unit, keywordId) + localModifierValue(unit, keywordId);
    if (value > 0) out.push(value === 1 ? name : `${name} ${value}`);
  }
  return out;
}

/**
 * Grant a passive keyword (`Ganking`, `Tank`, …) to a Board Unit.
 *
 * The single granting entry point for passive keywords — card handlers must
 * not write `grantedKeywords` directly. Re-applying the same keyword from the
 * same source with the same duration is idempotent (815.2: several instances
 * of Tank are redundant; the same wording holds for every passive keyword).
 *
 * Only Board Units can receive a passive keyword: `findUnit` locates objects in
 * base / battlefield / Champion Zone, and 815.1.a / 810.a restrict both
 * keywords to Units. A hidden facedown card is not a Unit (811.1.c.1), so it is
 * rejected as a target as well.
 */
export function grantKeyword(
  state: GameState,
  instanceId: string,
  keyword: string,
  duration: ModifierDuration,
  sourceEntityId: string,
  sourceInstanceId: string,
  grantId?: string,
): void {
  if (typeof keyword !== "string" || normalizeKeyword(keyword).length === 0) {
    throw new Error("grantKeyword: a non-empty keyword name is required");
  }
  if (duration !== "untilEndOfTurn" && duration !== "untilEndOfCombat" && duration !== "whileOnBoard") {
    throw new Error(`grantKeyword: invalid duration (${String(duration)})`);
  }
  if (!sourceEntityId || !sourceInstanceId) {
    throw new Error("grantKeyword: source entity and instance IDs are required");
  }
  const unit = findUnit(state, instanceId);
  if (!unit) throw new Error(`grantKeyword: Unit ${instanceId} not found on the board`);
  if (!isUnitInstance(unit)) {
    throw new Error(`grantKeyword: target ${instanceId} is not a Unit`);
  }
  if (unit.zone !== "base" && unit.zone !== "battlefield") {
    throw new Error(`grantKeyword: target ${instanceId} is not on the Board (zone ${unit.zone})`);
  }
  if (unit.hidden) {
    throw new Error(`grantKeyword: target ${instanceId} is a facedown hidden card, not a Unit (811.1.c.1)`);
  }
  const normalized = keyword.trim();
  const characteristic = parseKeyword(normalized);
  switch (characteristic.keywordId) {
    case "assault": return grantAssault(state, instanceId, characteristic.value, duration, sourceEntityId, sourceInstanceId);
    case "deflect": return grantDeflect(state, instanceId, characteristic.value, duration, sourceEntityId, sourceInstanceId);
    case "disarm": return grantDisarm(state, instanceId, characteristic.value, duration, sourceEntityId, sourceInstanceId);
    case "shield": return grantShield(state, instanceId, characteristic.value, duration, sourceEntityId, sourceInstanceId, grantId);
  }
  const ledger = unit.grantedKeywords ?? [];
  const duplicate = ledger.some((entry) =>
    normalizeKeyword(entry.keyword) === normalizeKeyword(normalized) &&
    entry.duration === duration &&
    entry.sourceEntityId === sourceEntityId &&
    entry.sourceInstanceId === sourceInstanceId && entry.grantId === grantId,
  );
  if (duplicate) return;
  ledger.push({ keyword: normalized, duration, sourceEntityId, sourceInstanceId, ...(grantId !== undefined && { grantId }) });
  unit.grantedKeywords = ledger;
}

/**
 * Revoke a granted keyword. With no source given, every entry for that keyword
 * is removed; otherwise only the entries created by that source.
 * Returns true iff at least one entry was removed. Leaves printed keywords
 * untouched (the ledger never holds them).
 */
export function revokeGrantedKeyword(
  unit: CardInstance,
  keyword: string,
  sourceEntityId?: string,
  sourceInstanceId?: string,
): boolean {
  const { keywordId } = parseKeyword(keyword);
  const fromSource = (entry: { sourceEntityId: string; sourceInstanceId: string }) =>
    (sourceEntityId === undefined || entry.sourceEntityId === sourceEntityId) &&
    (sourceInstanceId === undefined || entry.sourceInstanceId === sourceInstanceId);
  const current = unit.grantedKeywords ?? [];
  const kept = current.filter(entry => parseKeyword(entry.keyword).keywordId !== keywordId || !fromSource(entry));
  let removed = kept.length !== current.length;
  if (removed) {
    if (kept.length) unit.grantedKeywords = kept;
    else delete unit.grantedKeywords;
  }
  if (keywordStacks(keywordId) && unit.modifiers) {
    const modifiers = unit.modifiers.filter(entry =>
      (entry.stat !== keywordId && !(keywordId === "assault" && entry.stat === "assaultEqualToShield")) || !fromSource(entry));
    if (modifiers.length !== unit.modifiers.length) {
      unit.modifiers = modifiers;
      removed = true;
    }
  }
  if (keywordId === "temporary" && unit.temporary && sourceEntityId === undefined && sourceInstanceId === undefined) {
    delete unit.temporary;
    removed = true;
  }
  return removed;
}

/**
 * Battlefields that statically grant [Ganking] to Units there (rule 810
 * continuous aura). The Battlefield itself is not a CardDefinition in this
 * slice, so the aura is keyed by the Battlefield state's `cardEntityId`.
 *
 *   Windswept Hillock — ogn-297-298: "Units here have [Ganking]."
 */
export const GANKING_BATTLEFIELD_ENTITY_IDS: Readonly<Record<string, true>> = Object.freeze({
  "Windswept Hillock::Battlefield": true,
});

function battlefieldGrantsGanking(state: GameState, unit: CardInstance): boolean {
  if (unit.zone !== "battlefield" || unit.battlefieldIndex === undefined) return false;
  const bf = state.battlefields[unit.battlefieldIndex];
  if (!bf) return false;
  return Object.prototype.hasOwnProperty.call(
    GANKING_BATTLEFIELD_ENTITY_IDS,
    bf.cardEntityId,
  );
}

/**
 * Rule 810 / 144.4.c — does this Unit have Ganking RIGHT NOW?
 *
 * The SINGLE shared predicate for granted + printed + Level-granted Ganking:
 *  - printed [Ganking] on the CardInstance (`keywords`);
 *  - a granted [Ganking] in `grantedKeywords` (temporary or while-on-board);
 *  - a registered continuous grant (e.g. Fiora Victorious "While I'm [Mighty],
 *    I have [Ganking]" — cards-mighty.ts);
 *  - a Battlefield static aura ("Units here have [Ganking]", Windswept
 *    Hillock — GANKING_BATTLEFIELD_ENTITY_IDS);
 *  - "[Level N][>] I have [Ganking]" (824), read live from the controller's XP.
 *
 * The move-leg consumers live in ganking.ts (enumeration + validation);
 * actions.ts contains no second copy of this predicate.
 */
export function hasGanking(
  state: GameState,
  unitOrInstanceId: CardInstance | string,
): boolean {
  const unit = typeof unitOrInstanceId === "string"
    ? findUnit(state, unitOrInstanceId)
    : unitOrInstanceId;
  if (!unit) return false;
  if (!isUnitInstance(unit)) return false;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return false;
  if (unit.hidden) return false; // 811.1.c.1: a facedown card is not a Unit
  return hasKeyword(state, unit, "Ganking");
}

/**
 * Add a signed Deflect modifier to a Unit (rule 809.2 — multiple instances sum).
 *
 * Negative amounts model a Deflect reduction ("give -1 Deflect"). The effective
 * value in deflectValueWithAuras() is floored at 0, so a reduction can cancel
 * printed/aura/modifier sources without producing a negative tax. Expiry and
 * board-exit cleanup are the shared TemporaryModifier machinery.
 */
export function modifyDeflect(
  state: GameState,
  instanceId: string,
  amount: number,
  duration: ModifierDuration,
  sourceEntityId: string,
  sourceInstanceId: string,
): void {
  if (!Number.isInteger(amount) || amount === 0) {
    throw new Error(`modifyDeflect: Deflect delta must be a non-zero integer (got ${amount})`);
  }
  addDeflectModifier(state, instanceId, amount, duration, sourceEntityId, sourceInstanceId);
}

function addDeflectModifier(
  state: GameState,
  instanceId: string,
  amount: number,
  duration: ModifierDuration,
  sourceEntityId: string,
  sourceInstanceId: string,
): void {
  // Deflect is a Unit characteristic in this slice (148.2: Gear are not Units).
  const unit = findUnit(state, instanceId);
  if (!unit) throw new Error(`Unit ${instanceId} not found`);
  if (!unit.modifiers) unit.modifiers = [];
  unit.modifiers.push({
    stat: "deflect",
    amount,
    duration,
    sourceEntityId,
    sourceInstanceId,
  });
}

/**
 * P1b-1 — Stand United (ogn-053-298): "Buffs give an additional +1 [M] to
 * friendly units this turn." While the controller's `buffsGiveExtraMightThisTurn`
 * record is set, a Unit that currently has a [Buff] (143.2.c, buffs.ts::hasBuff)
 * gets +1 Might. Read live on every call: a buff gained mid-turn counts, and a
 * Unit that changes control stops counting for the old controller. Summed in
 * Layer 4 (479.4) with every other Might modifier.
 */
export function buffExtraMightThisTurn(state: GameState, unit: CardInstance): number {
  const extra = state.players[unit.controllerId]?.buffsGiveExtraMightThisTurn;
  if (!extra) return 0;
  // Same predicate as buffs.ts::hasBuff (not imported: buffs.ts imports this module).
  const hasBuff = (unit.modifiers ?? []).some(
    (m) => m.stat === "might" && m.sourceEntityId === "buff" && m.amount > 0,
  );
  return hasBuff ? Number(extra) : 0;
}

/**
 * Effective Might of a unit (rules 143.2.c + 435.1.d + 807.1.c + 814.1.c + 824):
 * base Might + the sum of all active temporary Might modifiers + the Might
 * Bonus of all cards Attached to it + the Assault Value while the unit is an
 * attacker + every active "[Level N][>] I have +X [M]" clause (824.1.b.1) +
 * the Shield Value while the unit is a defender (814.1.c/814.1.d), floored
 * at 0. Granted Shield shares the same defender-only calculation through
 * shield.ts::shieldValue(), alongside printed Shield (814.2).
 *
 * Level gates are evaluated against the controller's CURRENT XP on every call
 * (824.1.c: active while the controller has N+ XP; 824.1.d: inactive as soon
 * as they have less). Nothing is cached, so gaining/losing XP is reflected by
 * the very next effectiveMight() read.
 *
 * This is the SINGLE authoritative computation. No other module may read
 * `unit.buffs` directly for rule purposes — that field is only a cached
 * display value. The base Might on the card instance is never mutated by
 * buffs; modifiers are pushed/removed from `unit.modifiers`, and the gear
 * bonus and Level bonus are pure derived reads (never stored on the instance).
 */
export function effectiveMight(state: GameState, unit: CardInstance, observe?: AppliedMightReduction): number {
  if (unit.cardType === "Gear" && !isUnitInstance(unit)) return 0;
  // ── Copy P1 — opt-in layer pipeline (479.1 / 479.3 / 479.4) ──
  // The gate is FIELD EXISTENCE, not emptiness: `copy.ts::writeRecords`
  // deletes `state.copyEffects` when the last record expires, so a game that
  // never copied anything has no key at all and takes the legacy body below
  // on every single read — same order, same result, same semanticStateHash.
  // A copy-active state (or one whose records were just cleared but not yet
  // pruned) goes through `layers.ts`, which reads the same Might primitives
  // in layer order. See layers.ts for why the two paths must agree.
  // P2.1 (ADJ-7): a live Layer 2 Base Might assignment (479.2.a) also needs the
  // layer pipeline. States with no `baseMight` record keep the legacy body, so
  // they stay byte-identical (same arithmetic, same semanticStateHash).
  if (
    state.copyEffects !== undefined ||
    (unit.modifiers !== undefined && unit.modifiers.some((m) => m.stat === "baseMight"))
  ) {
    return effectiveMightWithLayers(state, unit, observe);
  }
  // R59 WP-C: static/continuous Might clauses are derived from the current
  // Board and conditions on every read. Leaving the relevant location, losing
  // the source, or changing a condition therefore takes effect immediately;
  // duration-bound Might modifiers use `unit.modifiers`.
  const mods = unit.modifiers ?? [];
  let total = unitBaseMight(unit);
  for (const mod of mods) {
    if (mod.stat === "might") total += mod.amount;
  }
  // 435.1.d: the Top-Most card's Might is modulated by the Might Bonus of
  // all cards Attached to it (gear.ts; rules 137 / 150.2).
  total += attachedGearMightBonus(state, unit);
  // P1b-1 — Stand United: +1 on every buffed friendly Unit while the record is set.
  total += buffExtraMightThisTurn(state, unit);
  // "I have +N [M] for each friendly gear": N × the controller's Gear count
  // (attached + unattached; the attached Gear's own Might Bonus above is a
  // separate, non-overlapping contribution).
  const perGear = getCardDefinition(unit.entityId)?.mightPerFriendlyGear;
  if (perGear) total += perGear * friendlyGearCount(state, unit.controllerId);

  // Read live from the controller's current score; never cached.
  const perPoint = getCardDefinition(unit.entityId)?.mightPerPoint;
  if (perPoint) total += perPoint * state.players[unit.controllerId].points;

  // battlefield" (Sett rad-183-167). The set is the source's own Battlefield
  // only; a Unit in the Base or at another Battlefield never counts.
  const perBuffedHere = getCardDefinition(unit.entityId)?.mightPerBuffedFriendlyUnitAtBattlefield;
  if (perBuffedHere) total += perBuffedHere * buffedFriendlyUnitsAt(unit, state);

  // at my battlefield, I have +X [M]." (Steadfast Outrider rad-128-167).
  const otherHereSpec = getCardDefinition(unit.entityId)?.mightIfOtherFriendlyAtBattlefield;
  if (
    otherHereSpec &&
    otherFriendlyAtBattlefieldCount(unit, state, otherHereSpec.includeGear === true) >=
      otherHereSpec.atLeast
  ) {
    total += otherHereSpec.amount;
  }
  // TURN-HISTORY — "If you've <fact> this turn, I have +N [M]." (live, from the controller's ledger).
  const ledgerMight = getCardDefinition(unit.entityId)?.mightIfTurnLedger;
  if (ledgerMight && turnLedgerCount(state, unit.controllerId, ledgerMight.fact) >= ledgerMight.atLeast) {
    total += ledgerMight.amount;
  }

  // battlefield, I have +X [M]." (Overloaded Traveler rad-072-167).
  const deployHere = getCardDefinition(unit.entityId)?.mightWhileFriendlyDeployGearAtBattlefield;
  if (deployHere && friendlyDeployGearAtBattlefield(unit, state)) total += deployHere;
  // 807.1.c: Assault is functionally "While I am an attacker, I have +X [M]."
  if (isAttacker(state, unit)) total += assaultValue(state, unit);
  // 824.1.b.1: "[Level N][>] I have +X [M]" — while the CONTROLLER has N+ XP
  // (824.1.c), the card gains the clause's Might. Read live on every call.
  for (const level of getCardDefinition(unit.entityId)?.levelMight ?? []) {
    if (state.players[unit.controllerId].xp >= level.atLeast) total += level.amount;
  }
  // 814.1.c/814.1.d: printed and granted Shield is "While I am a defender,
  // I have +X [M]." The summed characteristic is read live and never cached.
  if (isDefender(state, unit)) total += shieldValue(state, unit);
  // Kinkou Temple: "Units here with [Tank] have +1 [M]." (static aura)
  total += kinkouTempleMightBonus(state, unit);
  // Forbidding Waste: "While a unit here is defending alone, it has -2 [M]."
  // Static location-scoped penalty; negative delta added here, clamped below.
  total += forbiddingWasteMightPenalty(state, unit);
  // Round 54 WP-B: static "permanent" Might modifiers — printed "have +N [M]"
  // with NO "this turn" duration. Derived from the Board, never stored;
  // "this turn" modifiers remain in `unit.modifiers` above (temporary).
  // Round 84 E2: the same derived read also evaluates the parameterised group
  // scopes (`friendlyUnitsWithTag` / `friendlyTokenUnits`, here and anywhere),
  // so a new scope shape participates in Might with no extra call site.
  total += permanentMightBonus(state, unit.instanceId);
  // Round 56 WP-C: continuously-applied negative modifiers are derived
  // separately from positive permanent bonuses; both contribute before clamp.
  total -= appliedNegativeMight(state, unit, total, observe);
  return Math.max(0, total);
}

function changeUnitMight(state: GameState, unit: CardInstance, canReduce: boolean, change: () => void): void {
  const actor = occurrenceActor(state);
  const zone = unit.zone;
  if (!canReduce || actor === undefined || (zone !== "base" && zone !== "battlefield") ||
      !hasWhenConsumer(state, "youReduceEnemyMightHere")) {
    change();
    return;
  }
  const before = effectiveMight(state, unit);
  change();
  const amount = before - effectiveMight(state, unit);
  if (amount >= 1) {
    pushTriggerEvent(state, { kind: "mightReduced", sourceInstanceId: unit.instanceId, playerId: unit.controllerId,
      actorPlayerId: actor, amount, ...moveOrigin(unit) });
  }
}

/**
 * Add a temporary Might modifier to a unit (rule 143.2.c).
 *
 * Does NOT mutate the unit's base Might. A TemporaryModifier is pushed onto
 * `unit.modifiers` and the cached `unit.buffs` sum is refreshed. The base
 * Might invariant (unit.might never changes) is enforced by this function
 * being the only entry point for Might changes.
 *
 * @param state    State of the resolving effect and its trigger buffer.
 * @param instanceId  the target unit.
 * @param amount   signed delta (positive = buff, negative = debuff).
 * @param duration when the modifier expires (rule 317.2.c for "this turn").
 * @param sourceEntityId / sourceInstanceId  provenance for replay traces.
 */
export function modifyMight(
  state: GameState,
  instanceId: string,
  amount: number,
  duration: ModifierDuration,
  sourceEntityId: string,
  sourceInstanceId: string,
  minimum?: number,
): void {
  const unit = findUnit(state, instanceId);
  if (!unit) throw new Error(`Unit ${instanceId} not found`);
  const mod: TemporaryModifier = {
    stat: "might",
    amount,
    duration,
    sourceEntityId,
    sourceInstanceId,
  };
  if (amount < 0 && dispatchUnitEffect(state, unit, { outcome: "might-loss", modifier: mod, minimum }) !== "none") return;
  applyMightModifier(state, unit, mod, minimum);
}

function applyMightModifier(state: GameState, unit: CardInstance, mod: TemporaryModifier, minimum?: number): void {
  if (minimum !== undefined && mod.amount < 0) {
    mod = { ...mod, amount: Math.max(mod.amount, Math.min(0, minimum - effectiveMight(state, unit))) };
    if (mod.amount === 0) return;
  }
  changeUnitMight(state, unit, mod.amount < 0, () => {
    (unit.modifiers ??= []).push(mod);
    unit.buffs = unit.modifiers.reduce((sum, modifier) => sum + (modifier.stat === "might" ? modifier.amount : 0), 0);
  });
}

export function registerEmpoweredChosenMightLossIncrease(sourceEntityId: string, additionalLoss: number): void {
  const id = `${sourceEntityId}:empowered-chosen-might-loss`;
  registerReplacementEffect({
    id, sourceEntityId,
    appliesTo: (_state, event) => event.kind === "unit-effect" && event.incoming.outcome === "might-loss" &&
      event.incoming.chosenInstanceIds.includes(event.card.instanceId),
    candidateKeys: (state, event) => {
      if (event.kind !== "unit-effect") return [];
      return boardUnitsOrGears(state, event.incoming.controllerId)
        .filter(source => source.empowered && (source.copiedRulesEntityId ?? source.entityId) === sourceEntityId)
        .map(source => source.instanceId);
    },
    replace: (state, event, sourceKey) => {
      if (event.kind !== "unit-effect" || event.incoming.outcome !== "might-loss" || sourceKey === undefined) return;
      const incoming = event.incoming;
      const modifier = { ...incoming.modifier, amount: incoming.modifier.amount - additionalLoss };
      const applied = [...(incoming.applied ?? []), { effectId: id, sourceKey }];
      if (dispatchReplacementEffects(state, { ...event, incoming: { ...incoming, modifier, applied } }) === "none") {
        applyMightModifier(state, event.card, modifier, incoming.minimum);
      }
    },
  });
}

/**
 * Layer 2 Base Might assignment (479.2.a): "its base Might becomes N [this turn]".
 *
 * Unlike `modifyMight` (Layer 4 delta), this records the ABSOLUTE value as a
 * `{stat:"baseMight", amount:N}` modifier. Reads go through layers.ts, which takes
 * the LAST such record (482.3: the latest-Timestamp effect applies last and wins).
 * Appending gives the new record the latest Timestamp; an older record from the
 * same source + duration is dropped first, because it could never win again
 * (re-assignment is idempotent, not additive). `unit.buffs` is NOT touched: the
 * cached display sum only tracks `stat:"might"` deltas.
 */
export function assignBaseMight(
  state: GameState,
  instanceId: string,
  amount: number,
  duration: ModifierDuration,
  sourceEntityId: string,
  sourceInstanceId: string,
): void {
  if (!Number.isInteger(amount)) {
    throw new Error(`assignBaseMight: amount must be an integer, got ${String(amount)}`);
  }
  const unit = findUnit(state, instanceId);
  if (!unit) throw new Error(`Unit ${instanceId} not found`);
  const kept = (unit.modifiers ?? []).filter(
    (m) => !(m.stat === "baseMight" && m.sourceEntityId === sourceEntityId && m.duration === duration),
  );
  kept.push({ stat: "baseMight", amount, duration, sourceEntityId, sourceInstanceId });
  changeUnitMight(state, unit, true, () => { unit.modifiers = kept; });
}

/**
 * Backwards-compatible wrapper: add an until-End-of-Turn Might modifier.
 * Rule 143.2.c / 317.2.c. New card definitions should call modifyMight()
 * directly with an explicit duration; this wrapper exists so the existing
 * Discipline definition keeps working without behavioural change.
 */
export function modifyMightEffect(
  state: GameState,
  instanceId: string,
  amount: number,
): void {
  modifyMight(state, instanceId, amount, "untilEndOfTurn", "legacy", instanceId);
}

/**
 * Expire all temporary modifiers whose duration matches the given kind.
 * Called from the Ending Phase (rule 317.2.c for "this turn" effects).
 * Returns the list of removed modifiers (for replay event logging).
 */
export function expireModifiers(
  state: GameState,
  duration: ModifierDuration,
): TemporaryModifier[] {
  const removed: TemporaryModifier[] = [];
  for (const player of state.players) {
    if (duration === "untilEndOfTurn") delete player.turnEventListeners;
    if (player.championZone) expireOn(player.championZone, duration, removed);
    for (const unit of player.base) expireOn(unit, duration, removed);
  }
  for (const bf of state.battlefields) {
    for (const unit of bf.units) expireOn(unit, duration, removed);
    for (const gear of bf.deployGears ?? []) expireOn(gear, duration, removed);
  }
  return removed;
}

function expireOn(
  unit: CardInstance,
  duration: ModifierDuration,
  removed: TemporaryModifier[],
): void {
  const current = unit.modifiers ?? [];
  const kept: TemporaryModifier[] = [];
  if (duration === "untilEndOfTurn") delete unit.turnEventListeners;
  for (const mod of current) {
    if (mod.duration === duration) {
      removed.push(mod);
    } else {
      kept.push(mod);
    }
  }
  if (kept.length !== current.length) {
    unit.modifiers = kept;
    unit.buffs = kept.reduce((s, m) => s + (m.stat === "might" ? m.amount : 0), 0);
  }
  // 317.2.c: "this turn" effects expire here. A Smite mark (369/370) written
  // this turn belongs to that window: once the turn ends it must never apply
  // again. `delete`, not `= undefined` (hash-neutral; see types.ts).
  if (unit.banishOnDeathTurn !== undefined && duration === "untilEndOfTurn") {
    delete unit.banishOnDeathTurn;
  }
  // 317.2.c: granted passive keywords with the same duration expire in the
  // same Expiration Step as the "this turn" modifiers above.
  const currentKeywords = unit.grantedKeywords ?? [];
  if (unit.grantedActivations) {
    unit.grantedActivations = unit.grantedActivations.filter(grant => grant.duration !== duration);
    if (!unit.grantedActivations.length) delete unit.grantedActivations;
  }
  if (currentKeywords.length > 0) {
    const keptKeywords = currentKeywords.filter((entry) => entry.duration !== duration);
    if (keptKeywords.length !== currentKeywords.length) {
      if (keptKeywords.length === 0) {
        delete unit.grantedKeywords;
      } else {
        unit.grantedKeywords = keptKeywords;
      }
    }
  }
}

// ─── Sequential Instruction Resolver ─────────────────────────

/**
 * A single instruction within a multi-step card effect (rule 158.1:
 * instructions are executed in order, top to bottom of the rules text).
 *
 * Each instruction receives the CURRENT GameState (already mutated by all
 * previous instructions in this sequence) and may mutate it in place. The
 * resolver does NOT pre-compute all outcomes from the initial state — each
 * step sees the state produced by the preceding step.
 */
export type Instruction = (
  state: GameState,
  rng?: Rng,
  /** 359.3.e.14: report of the immediately preceding instruction (linked gating). */
  prev?: InstructionReport,
  /**
   * WP-D2 (359.3.e.2.a / .14): per-target verdict ledger for THIS instruction.
   * Optional, so every pre-WP-D2 instruction keeps its exact signature.
   */
  targets?: InstructionTargetLedger,
) => InstructionResult | void;

/**
 * 359.3.e: explicit result of one instruction. `void` / "executed" = executed.
 * Use `ignored(reason)` / `negated(reason)` to report the other outcomes.
 */
export type InstructionResult =
  | InstructionOutcome
  | { outcome: InstructionOutcome; reason?: string };

/** 359.3.e.14.a: the instruction was ignored (e.g. mistarget); linked successors are ignored too. */
export function ignored(reason?: string): InstructionResult {
  return { outcome: "ignored", reason };
}

/** 359.3.e.14.b: the instruction was negated; linked successors still execute. */
export function negated(reason?: string): InstructionResult {
  return { outcome: "negated", reason };
}

// ─── 359.3.e.6 — the single place an outcome is chosen ─────────
//
// 359.3.e.6 splits every failed instruction into exactly two buckets:
//
//   "Instructions that can't be followed because of illegal targets, or
//    because they reference information that is unavailable, are considered
//    Ignored. Instructions that can't be followed for any other reason are
//    Negated."
//
// These four helpers are that split, named once. A card handler must not pick
// `ignored(...)` / `negated(...)` by feel: choose the REASON, and the outcome
// follows. Linked gating (359.3.e.14.a/.b) then reads the outcome.

/** 359.3.e.5/.6/.9: the target became illegal — the instruction is Ignored. */
export function mistargeted(reason?: string): InstructionResult {
  return ignored(reason ?? "359.3.e.5: target is no longer legal at resolution");
}

/** 359.3.e.6/.14.b: the event was replaced (e.g. a death replacement) — Negated. */
export function replaced(reason?: string): InstructionResult {
  return negated(reason ?? "359.3.e.14.b: the generated event was replaced");
}

/** 359.3.e.6/.14.b: the event was skipped — Negated. */
export function skipped(reason?: string): InstructionResult {
  return negated(reason ?? "359.3.e.14.b: the generated event was skipped");
}

/**
 * 423.4 — "Discard N" as an EFFECT instruction, reported with the outcome the
 * rule text itself names.
 *
 * 423.4 (core-20261009): "When Discarding is part of an effect, then a player
 * must Discard as many cards as possible from their hand. If instructed to
 * discard more cards than they have in their hand, further discard
 * instructions are NEGATED." Its own example is Undercover Agent's
 * "[Deathknell][>] Discard 2, then draw 2": with one card the player discards
 * it "and the rest of the discard instruction is negated"; with no cards "the
 * entire discard instruction is negated".
 *
 * This is the engine's first REAL `negated` source — it is reachable in normal
 * play (any registered "discard N" card played with fewer than N cards), it is
 * cited by the locked rules text, and it distinguishes the two `negated`
 * SUB-CASES the rule alone does not separate: an empty hand negates the WHOLE
 * instruction, a partial hand negates only its remainder.
 *
 * Deliberately NOT `ignored`: 423.4 says "negated", and 359.3.e.14.b is the
 * only thing that keeps a linked successor alive after a negated action.
 *
 * `discardedAlready` is the number of cards this instruction already moved on
 * an earlier (paused) pass. The available supply is therefore
 * `discardedAlready + current hand`, which is what decides whether the full
 * `count` was achievable — reading the post-discard hand alone would report a
 * successful "Discard 1" as negated.
 */
export function discardEffectOutcome(
  state: GameState,
  playerId: PlayerId,
  count: number,
  discardedAlready = 0,
): InstructionResult {
  const player = state.players[playerId];
  if (player === undefined) {
    throw new Error(`423.4: player ${String(playerId)} does not exist`);
  }
  if (!Number.isInteger(count) || count < 0) {
    throw new Error(`423.4: discard count must be a non-negative integer, got ${String(count)}`);
  }
  const available = discardedAlready + player.hand.length;
  if (available === 0) {
    return negated("423.4: no cards in hand — the entire discard instruction is negated");
  }
  if (available < count) {
    return negated(
      `423.4: discarded ${available} of ${count} — the rest of the discard instruction is negated`,
    );
  }
  return { outcome: "executed" };
}

/**
 * 359.3.e.6/.14.b: the game action can't be performed for a reason OTHER than
 * an illegal target — Negated. This is the bucket that keeps a linked successor
 * alive (359.3.e.14.b), so never use `ignored` for it.
 */
export function impossible(reason?: string): InstructionResult {
  return negated(reason ?? "359.3.e.6: the game action cannot be performed");
}

const REGISTERED_OUTCOMES: readonly string[] = ["executed", "ignored", "negated"];

/**
 * 359.3.e.14 — sequence-level options for `resolveInstructions`.
 *
 * `linked` lists the indices of instructions that are LINKED successors: each
 * one references a Game Object from, or a Game Action performed in, an earlier
 * instruction in the same card. Only these indices get the gating rule; an
 * index that is not listed keeps the old "always runs" behaviour, which is
 * what every non-linked multi-step card needs.
 */
export interface InstructionSequenceOptions {
  /** Indices (1-based within the sequence) whose instruction is a linked successor. */
  readonly linked?: readonly number[];
}

function normalizeInstructionResult(
  index: number,
  result: InstructionResult | void,
): { outcome: InstructionOutcome; reason?: string } {
  if (result === undefined) return { outcome: "executed" };
  const raw = typeof result === "string" ? { outcome: result, reason: undefined } : result;
  if (raw === null || typeof raw !== "object" || !REGISTERED_OUTCOMES.includes(raw.outcome)) {
    throw new UnsupportedRule(
      "359.3.e",
      `instruction ${index} returned unregistered outcome ${JSON.stringify(result)}`,
    );
  }
  return raw.reason === undefined
    ? { outcome: raw.outcome }
    : { outcome: raw.outcome, reason: raw.reason };
}

/**
 * WP-D2 — 359.3.e.2.a / 359.3.e.14: per-target verdict ledger for ONE
 * instruction execution.
 *
 * The ledger is the "minimal channel" the task asks for: an instruction marks a
 * target `treated` (default, executed) or `ignored`, and successors read
 * `remaining()` so a partially-ignored target set narrows the successor's work
 * instead of aborting it. Nothing here mutates `item.targetInstanceIds`, so an
 * instruction that never touches the ledger behaves exactly as before.
 */
export interface InstructionTargetLedger {
  /** The target set this instruction was handed, in item order. */
  readonly targets: readonly string[];
  /** Verdicts in first-marked order; the report copies this verbatim. */
  readonly entries: { instanceId: string; outcome: InstructionOutcome; reason?: string }[];
  /** Targets with no `ignored` verdict — the set a successor may still act on. */
  remaining(): string[];
  /** 359.3.e.2.b: this target WAS affected; the instruction handled it. */
  treatTarget(instanceId: string): void;
  /** 359.3.e.2.a/.5: this target is illegal/ineligible; it was NOT affected. */
  markTargetIgnored(instanceId: string, reason?: string): void;
}

function createTargetLedger(
  targets: readonly string[],
  preignored: readonly { instanceId: string; reason: string }[] = [],
): InstructionTargetLedger {
  const entries: { instanceId: string; outcome: InstructionOutcome; reason?: string }[] = [];
  const put = (instanceId: string, outcome: InstructionOutcome, reason?: string): void => {
    const existing = entries.findIndex((e) => e.instanceId === instanceId);
    const entry = reason === undefined
      ? { instanceId, outcome }
      : { instanceId, outcome, reason };
    if (existing >= 0) entries[existing] = entry;
    else entries.push(entry);
  };
  for (const p of preignored) put(p.instanceId, "ignored", p.reason);
  return {
    targets,
    entries,
    remaining: () => targets.filter((id) => !entries.some((e) => e.instanceId === id && e.outcome === "ignored")),
    treatTarget: (id) => put(id, "executed"),
    markTargetIgnored: (id, reason) => put(id, "ignored", reason),
  };
}

/** WP-D2 convenience: 359.3.e.2.b — record that this target was affected. */
export function treatTarget(ledger: InstructionTargetLedger, instanceId: string): void {
  ledger.treatTarget(instanceId);
}

/** WP-D2 convenience: 359.3.e.2.a — record that this target was NOT affected. */
export function markTargetIgnored(
  ledger: InstructionTargetLedger,
  instanceId: string,
  reason?: string,
): void {
  ledger.markTargetIgnored(instanceId, reason);
}

/**
 * WP-D2 — the target set a successor instruction may still act on (359.3.e.14:
 * per-target `ignored` carries forward). With no predecessor verdicts this is
 * `targets` unchanged, so a legacy instruction can call it unconditionally.
 */
export function survivingTargets(prev: InstructionReport | undefined, targets: readonly string[]): string[] {
  const ignored = new Set(
    (prev?.treatedTargets ?? []).filter((t) => t.outcome === "ignored").map((t) => t.instanceId),
  );
  return targets.filter((id) => !ignored.has(id));
}

/** The current zone of a live instance, or undefined when it no longer exists. */
function currentZoneOf(state: GameState, instanceId: string): Zone | undefined {
  for (const player of state.players) {
    const zones: Zone[] = ["hand", "mainDeck", "runeDeck", "trash", "banishment", "base", "runeBoard"];
    for (const zone of zones) {
      const list = zone === "hand" ? player.hand
        : zone === "mainDeck" ? player.mainDeck
        : zone === "runeDeck" ? player.runeDeck
        : zone === "trash" ? player.trash
        : zone === "banishment" ? player.banishment
        : zone === "base" ? player.base
        : player.runeBoard;
      if (list.some((c) => c.instanceId === instanceId)) return zone;
    }
    if (player.championZone?.instanceId === instanceId) return "championZone";
    if (player.legendZone.instanceId === instanceId) return "legendZone";
    // 107.4.d.1 / 174.2.b: a legend Created during play is in the Legend Zone
    // too, so it must not report "no longer exists" (359.3.e.5) to a target
    // restriction. The shared reader also fails loudly when the container holds
    // a card in the wrong zone or the same instance twice — a corrupt Legend
    // Zone is never silently read as "not a legend".
    if (player.createdLegends) {
      if (legendZoneCardsOf(player).some((c) => c.instanceId === instanceId)) {
        return "legendZone";
      }
    }
  }
  for (const bf of state.battlefields) {
    if (bf.units.some((u) => u.instanceId === instanceId)) return "battlefield";
    if (bf.facedownCards?.some((u) => u.instanceId === instanceId)) return "battlefield";
  }
  if (state.chain.some((c) => c.instanceId === instanceId)) return "chain";
  return undefined;
}

/**
 * WP-D2 — 359.3.e.2.a: which carried restriction (if any) the target currently
 * violates. `undefined` = legal. A target that no longer exists anywhere is
 * reported as `359.3.e.5` mistargeted, never silently accepted.
 */
export function targetRestrictionViolation(
  state: GameState,
  restrictions: readonly TargetRestriction[] | undefined,
  instanceId: string,
): { restriction: TargetRestriction; reason: string } | undefined {
  if (restrictions === undefined || restrictions.length === 0) return undefined;
  const zone = currentZoneOf(state, instanceId);
  const owner = findUnitAnywhere(state, instanceId);
  for (const restriction of restrictions) {
    if (zone === undefined) {
      return { restriction, reason: `359.3.e.5: target ${instanceId} no longer exists` };
    }
    if (!restriction.allowedZones.includes(zone)) {
      return {
        restriction,
        reason: `359.3.e.2.a [${restriction.sourceId}]: target ${instanceId} is in "${zone}", not one of [${restriction.allowedZones.join(", ")}]`,
      };
    }
    if (restriction.chooserIds !== undefined && owner !== undefined && !restriction.chooserIds.includes(owner.controllerId)) {
      return {
        restriction,
        reason: `359.3.e.2.a [${restriction.sourceId}]: target ${instanceId} is not controlled by an allowed player`,
      };
    }
  }
  return undefined;
}

/**
 * WP-D2 — 359.3.e.2.a: start imposing `restriction` on subsequently created
 * Chain Items. Applies ONLY to items created from now on; items already on the
 * Chain keep the snapshot they froze when they were finalized.
 *
 * Idempotent per `sourceId` (an imposing permanent cannot stack its own
 * restriction), never a duplicate-entry error — the same effect being
 * re-applied must be harmless, not a crash.
 */
export function imposeTargetRestriction(state: GameState, restriction: TargetRestriction): void {
  if (restriction.allowedZones.length === 0) {
    throw new UnsupportedRule(
      "359.3.e.2.a",
      `restriction ${restriction.sourceId} allows no zone — a restriction that forbids everything is not a restriction`,
    );
  }
  const existing = state.imposedTargetRestrictions ?? [];
  const next = existing.filter((r) => r.sourceId !== restriction.sourceId);
  next.push({ ...restriction, allowedZones: [...restriction.allowedZones] });
  state.imposedTargetRestrictions = next;
}

/** WP-D2: stop imposing the restriction with this source id (effect expired). */
export function clearTargetRestriction(state: GameState, sourceId: string): void {
  const existing = state.imposedTargetRestrictions;
  if (existing === undefined) return;
  const next = existing.filter((r) => r.sourceId !== sourceId);
  // Keep the key absent when nothing is imposed — an empty array would change
  // the serialized shape of games that never had a restriction.
  if (next.length === 0) delete state.imposedTargetRestrictions;
  else state.imposedTargetRestrictions = next;
}

/**
 * Execute a sequence of instructions in order (rule 158.1).
 * execution stops and subsequent instructions are NOT run. This matches the
 * rule principle that once the game is over no further effects apply.
 *
 * Callers that need conditional instructions (e.g. "then an additional +1
 * [M] if it is the only unit you control there") should encode the
 * condition INSIDE the instruction function, reading the current state.
 *
 * WP-D2: when `item` is passed and carries `targetRestrictions`, those are
 * re-checked against the LIVE state before each instruction runs (359.3.e.2.a
 * "other effects' restrictions apply at resolution too"). A target that is now
 * illegal is marked `ignored`; if EVERY target is illegal the instruction is
 * reported `ignored` rather than executed. Items without restrictions (all
 * pre-WP-D2 cards) take the identical path as before.
 *
 * 359.3.e.14: `options.linked` names the indices whose instruction is a LINKED
 * successor of the one before it. For those the resolver itself applies the
 * gating rule, so a card never has to re-implement it:
 *
 *  - predecessor `ignored`  → the successor is NOT executed and is reported
 *    `ignored` (359.3.e.14.a);
 *  - predecessor `negated`  → the successor runs normally (359.3.e.14.b);
 *  - predecessor `executed` → the successor runs normally.
 *
 * Sequences that pass no `linked` indices take the exact pre-existing path, so
 * every legacy caller is byte-for-byte unchanged.
 */
export function resolveInstructions(
  state: GameState,
  instructions: Instruction[],
  rng?: Rng,
  item?: ChainItem,
  options?: InstructionSequenceOptions,
): InstructionReport[] {
  const reports: InstructionReport[] = [];
  const linked = new Set(options?.linked ?? []);
  for (let index = 0; index < instructions.length; index++) {
    if (state.isGameOver) break;
    // 359.3.e.14.a: a linked successor of an IGNORED instruction is ignored
    // too — and, crucially, it never runs, so it produces no side effect.
    if (index > 0 && linked.has(index) && reports[index - 1]?.outcome === "ignored") {
      reports.push({ index, outcome: "ignored", reason: "359.3.e.14.a: linked predecessor was ignored" });
      continue;
    }
    const targets = item?.targetInstanceIds ?? [];
    const preignored: { instanceId: string; reason: string }[] = [];
    for (const targetId of targets) {
      const violation = targetRestrictionViolation(state, item?.targetRestrictions, targetId);
      if (violation) preignored.push({ instanceId: targetId, reason: violation.reason });
    }
    const ledger = createTargetLedger(targets, preignored);
    const result = instructions[index]!(state, rng, reports[index - 1], ledger);
    const normalized = normalizeInstructionResult(index, result);
    const report: InstructionReport = { index, ...normalized };
    // 359.3.e.2.a: an instruction that ran but whose targets were ALL illegal
    // did not actually happen — report it as ignored, never executed.
    if (
      targets.length > 0 &&
      ledger.remaining().length === 0 &&
      report.outcome === "executed"
    ) {
      report.outcome = "ignored";
      report.reason = preignored[0]?.reason ?? "359.3.e.2.a: no legal target remained";
    }
    if (ledger.entries.length > 0) report.treatedTargets = ledger.entries.map((e) => ({ ...e }));
    reports.push(report);
  }
  return reports;
}

// ─── Forced Movement (effect-driven, not Standard Move) ─────

/**
 * Movement context: distinguishes why a unit is being moved.
 *  - "standardMove": player's Standard Move action (rule 144) — exhausts
 *    the unit, requires the unit to be ready, only in Neutral Open Main.
 *  - "effectMove":   a spell or ability moves the unit (e.g. Charm).
 *    Does NOT exhaust the unit; does not require the unit to be ready;
 *    not a player action.
 *  - "combatMove":   movement from combat resolution (recall, rule 454).
 *
 * Effect movement is fundamentally different from Standard Move: the
 * Standard Move is a player ACTION with its own validation (144.1 Main
 * Phase only, 144.2 exhaust cost, 144.4.a base→bf / 144.4.b bf→base).
 * Effect movement is a SPELL EFFECT that runs at chain resolution time;
 * it does not consume the unit's action or exhaust it, and it may occur
 * in any phase where the spell legally resolves.
 */
export type MovementContext = "standardMove" | "effectMove" | "combatMove";

/**
 * Move a unit to a destination via an effect (not a Standard Move action).
 *
 * Rule 144 defines the Standard Move as a player ACTION. This function is
 * the SINGLE entry point for non-action movement — spell/ability driven.
 * It does NOT exhaust the unit, does NOT check phase restrictions, and
 * does NOT go through `validateMoveUnitAction`.
 *
 * Valid destinations:
 *  - "base":   move to the unit controller's base zone.
 *  - number:   move to battlefield[index].
 *
 * Post-move state is handled by the trailing Cleanup (rule 323.7-323.12):
 * if opposing units end up at the same battlefield, Contested status is
 * applied and a Showdown/Combat is staged. This function does NOT inline
 * that logic — it just moves the unit and lets the Cleanup handle it.
 *
 * If the destination battlefield has enemy units after the move, the
 * Contested status is applied here (rule 450) so the Cleanup can stage
 * the Showdown — identical to how `applyMoveUnit` does it for Standard
 * Move, ensuring downstream behavior is uniform.
 */
export function moveUnitByEffect(
  state: GameState,
  unitId: string,
  destination: "base" | number,
  context: MovementContext,
  actorPlayerId?: PlayerId,
  sourceController = currentInstructionSource(state)?.controllerId ?? actorPlayerId,
): void {
  assertNotGearMove(state, unitId, "moveUnitByEffect");
  const unit = findUnit(state, unitId);
  if (!unit) throw new Error(`moveUnitByEffect: unit ${unitId} not found`);
  // 359.3.e.6: a prohibited Move is negated, before paying any Move taxes.
  if (context === "effectMove" ? effectMoveProhibited(state, unit, sourceController) : unitCannotMoveThisTurn(unit)) return;
  if (context === "effectMove" && destination !== "base" && unit.battlefieldIndex !== destination &&
      !payEffectMoveTaxes(state, actorPlayerId ?? currentInstructionSource(state)?.controllerId ?? unit.controllerId, [{ subject: unit, destination }])) return;
  relocateMoveSubject(state, unit, destination, context, actorPlayerId);
}

export function relocateMoveSubject(
  state: GameState, subject: CardInstance, destination: "base" | number,
  context: MovementContext, actorPlayerId?: PlayerId,
): void {
  if (findBoardCard(state, subject.instanceId) !== subject) {
    throw new UnsupportedRule(subject.entityId, "A Move must start with the existing object on the Board (355.4)");
  }
  const gearOnly = subject.cardType === "Gear" && !isUnitInstance(subject);
  if (gearOnly && (context !== "effectMove" || !isMovableDeployGear(subject))) {
    throw new UnsupportedRule(subject.entityId, "Moving a non-Unit Gear requires an appropriate effect and unattached Deploy Gear (830.1.b.2, 718.5.c)");
  }
  const currentIsBase = subject.zone === "base";
  const destIsBase = destination === "base";
  if (!destIsBase && !state.battlefields[destination]) {
    throw new Error(`Invalid Move destination battlefield ${destination} (355.4)`);
  }
  if (currentIsBase ? destIsBase : subject.battlefieldIndex === destination) {
    throw new Error(`Move destination is the subject's current Location (355.4.a)`);
  }


  // Moves (144.4.b) — the Move simply cannot happen; the unit stays put.
  if (destIsBase && !gearOnly && unitCannotMoveToBase(state, subject)) return;

  const origin = moveOrigin(subject);
  if (gearOnly) removeGearFromStorage(state, subject);
  else removeFromCurrentLocation(state, subject);

  if (destination === "base") {
    subject.zone = "base";
    subject.battlefieldIndex = undefined;
    // 056: owner-keyed Base storage (control stays in `controllerId`).
    state.players[subject.ownerId].base.push(subject);
  } else {
    const bf = state.battlefields[destination]!;
    subject.zone = "battlefield";
    subject.battlefieldIndex = destination;
    if (gearOnly) (bf.deployGears ??= []).push(subject);
    else bf.units.push(subject);

    // Rule 450: if opposing units are now present, apply Contested.
    // The Showdown window opens in the trailing Cleanup (323.7-323.12).
    // The instigator is the player whose effect caused the move — which
    // is the spell's controller (not necessarily the unit's controller).
    // For effect moves the "attacker" is the spell's controller.
    if (!gearOnly) applyContestedOnArrival(state, destination, subject.controllerId);
  }
  // Effect moves do NOT exhaust the unit (unlike Standard Move rule 144.2).
  // Combat moves also do not exhaust here.
  // 383.1: a completed Move (Standard or effect) feeds "When I move"; a
  // combat move is not an ability-visible Move in this engine and stays silent.
  if (context !== "combatMove") recordMove(state, subject, origin, context === "effectMove", actorPlayerId);
  else emitUnitMoved(state, subject, origin.zone === "battlefield" ? origin.battlefieldIndex : null);
}

/**
 * Rule 450 Contested after a Unit arrives at `destination`. Shared by the
 * single effect move and the Swap primitive so the designation rules cannot
 * drift between them. `attackerId` is the player who applied the move:
 * the moving Unit's controller for a plain move, the effect's controller for
 * a Swap (the Swap's attacker is the effect controller, not either Unit's).
 */
export function applyContestedOnArrival(
  state: GameState,
  destination: "base" | number,
  attackerId: PlayerId,
): void {
  if (destination === "base") return;
  const bf = state.battlefields[destination];
  if (!bf) return;
  if (bf.contested || bf.controllerId === attackerId) return;
  bf.contested = true;
  bf.contestedBy = attackerId;
}

/**
 * Swap Locations (446.3 / 355.4 / 359.3.e.5) — "Move me to its location and it
 * to my original location" (Tideturner, ogn-199-298).
 *
 * Each Unit's Destination is the OTHER Unit's Location as it stood before the
 * swap. Each Move is decided against that pre-swap board, then the legal Moves
 * are applied one after the other (446.3: a Move is instantaneous, so the two
 * Moves are NOT simultaneous, but both Destinations were fixed beforehand).
 *
 * - A Move is legal only if its Unit is a board Unit that is not hidden, the
 *   Destination is not its current Location (355.4.a), and it may reach base
 *   if base is the Destination ("can't move to base" binds effect Moves,
 *   144.4.b). A Move that is not legal is skipped, never thrown (359.3.e.5).
 * - Two `moved` records are written, one per Move, each with its own
 *   pre-move Battlefield controller snapshot. There is no combined Swap record.
 * - Contested is evaluated ONCE, after both Units are placed, so the first
 *   Move cannot change the Contested/defend/attack state the second sees. The
 *   attacker is `effectControllerId`.
 * - Both Moves fire "When I move" in their own order (383.1.b / APNAP is the
 *   trigger pass's responsibility).
 */
export function swapUnitLocations(
  state: GameState,
  effectControllerId: PlayerId,
  firstUnitId: string,
  secondUnitId: string,
  secondSnapshotOrigin?: MoveRecord["from"],
  lockedEndpoints?: readonly TargetLocationSnapshot[],
): void {
  assertNotGearMove(state, firstUnitId, "swapUnitLocations");
  assertNotGearMove(state, secondUnitId, "swapUnitLocations");
  const firstSnapshot = lockedEndpoints?.find(snapshot => snapshot.instanceId === firstUnitId);
  const secondSnapshot = lockedEndpoints?.find(snapshot => snapshot.instanceId === secondUnitId);
  const first = moveParticipant(state, firstUnitId, firstSnapshot);
  const second = moveParticipant(state, secondUnitId, secondSnapshot);
  const firstSnapshotOrigin = firstSnapshot?.origin;
  if ((!first && !firstSnapshotOrigin) || firstUnitId === secondUnitId) return;
  // 446.3 / 359.3.e.5 — partner already left the Board: the surviving Unit's
  // Destination is the Location the partner held at finalization (the snapshot).
  // The partner does not move, but A partial swap evaluates Contested for the
  // surviving Move (190.3.a.1 / 450) — see the single evaluation below.
  if (!second && !secondSnapshot && !secondSnapshotOrigin) return;

  const swappable = (u: CardInstance): boolean =>
    isUnitInstance(u) && !u.hidden && (u.zone === "base" || u.zone === "battlefield");
  const sameLocation = (a: MoveRecord["from"], b: MoveRecord["from"]): boolean =>
    a.zone === "base" ? b.zone === "base" : b.zone === "battlefield" && b.battlefieldIndex === a.battlefieldIndex;

  // Pre-swap Locations are the Destinations; fixed before any Move runs.
  const firstOrigin = firstSnapshotOrigin ?? moveOrigin(first!);
  const secondOrigin = secondSnapshot?.origin ?? (second ? moveOrigin(second) : secondSnapshotOrigin!);
  const moveIsLegal = (unit: CardInstance, dest: MoveRecord["from"]): boolean => {
    if (!swappable(unit) || effectMoveProhibited(state, unit, effectControllerId)) return false;
    if (sameLocation(moveOrigin(unit), dest)) return false; // 355.4.a
    if (dest.zone === "base" && unitCannotMoveToBase(state, unit)) return false; // 144.4.b
    return true;
  };
  const firstMoves = first !== undefined && moveIsLegal(first, secondOrigin);
  const secondMoves = second !== undefined && moveIsLegal(second, firstOrigin);
  if (!firstMoves && !secondMoves) return;
  const moves = [];
  if (first && firstMoves) moves.push({ subject: first, destination: secondOrigin.zone === "base" ? "base" as const : secondOrigin.battlefieldIndex! });
  if (second && secondMoves) moves.push({ subject: second, destination: firstOrigin.zone === "base" ? "base" as const : firstOrigin.battlefieldIndex! });
  if (!payEffectMoveTaxes(state, effectControllerId, moves)) return;

  const destinations: number[] = [];
  const placeAt = (unit: CardInstance, origin: MoveRecord["from"], dest: MoveRecord["from"]): void => {
    removeFromCurrentLocation(state, unit);
    if (dest.zone === "base") {
      unit.zone = "base";
      unit.battlefieldIndex = undefined;
      state.players[unit.ownerId].base.push(unit);
    } else {
      const index = dest.battlefieldIndex!;
      unit.zone = "battlefield";
      unit.battlefieldIndex = index;
      state.battlefields[index]!.units.push(unit);
      destinations.push(index);
    }
    recordMove(state, unit, origin, true, effectControllerId);
  };

  if (first && firstMoves) placeAt(first, moveOrigin(first), secondOrigin);
  if (second && secondMoves) placeAt(second, moveOrigin(second), firstOrigin);

  // One Contested evaluation per arrival Battlefield, after the placements.
  // A partial swap evaluates Contested for the surviving Move (190.3.a.1 / 450):
  // only the surviving Unit's Destination is in `destinations`, so the partner's
  // absence neither suppresses nor duplicates the evaluation.
  for (const index of new Set(destinations)) {
    applyContestedOnArrival(state, index, effectControllerId);
  }
}

// ─── DealAction (damage attribution model) ───────────────────

/**
 * A structured damage-dealing action (rules 418.6.b).
 *
 * Rule 417.6.b.3: the damage source is the chosen unit (for Challenge:
 * the friendly unit is the source of damage to the enemy unit, and vice
 * versa). The spell itself is NOT the damage source.
 *
 * Rule 417.6.b.4: the responsible player is the controller of the
 * damage source (the unit's controller), NOT the controller of the
 * spell that caused the damage.
 *
 * This model is required for future Trigger systems:
 *  - "when you deal damage" → responsiblePlayerId matches trigger owner
 *  - "when enemy deals damage" → responsiblePlayerId ≠ trigger owner
 *  - "damage from a unit" → sourceType === "unit"
 *  - "damage from a spell" → sourceType === "spell"
 */
export interface DealAction {
  intrinsicBonus?: number;
  splitShare?: true;
  /** The game object that is the source of the damage (rule 417.6.b.3). */
  sourceObjectId: string;
  /** Type of the source: "unit" (Challenge), "spell" (Bellows Breath), "ability". */
  sourceType: "unit" | "spell" | "ability";
  /**
   * The player responsible for this damage (rule 417.6.b.4: controller of
   * the damage source). For Challenge, the friendly unit's controller is
   * responsible for the damage it deals to the enemy, and vice versa.
   */
  responsiblePlayerId: PlayerId;
  /** The unit receiving the damage. */
  targetUnitId: string;
  /** Base damage amount before modifiers (effective Might, spell amount, etc.). */
  baseAmount: number;
  /** Final damage dealt (after Bonus Damage and prevention). */
  finalAmount: number;
  /**
   * Bonus Damage applied to this Deal action (712–715). Written only when
   * positive, so a Deal with no Bonus Damage source keeps its historical shape.
   */
  bonusDamage?: number;
  /**
   * Shared by every Deal action of one multi-target Deal (715.1), so a replay can
   * tell which targets were dealt together. Written only for a group of two or
   * more targets; a single-target Deal keeps its historical shape.
   */
  dealGroupId?: string;
  /** Damage properties (not yet used; reserved for type/kind tags). */
  damageProperties: Record<string, unknown>;
  /** The effect/spell that originated this DealAction (for replay traces). */
  originatingEffectId: string;
  /** Local prevention effects evaluated immediately before this damage is applied. */
  preventions?: PreventDamageRecord[];
}

/**
 * Lotus L3 — total prevention that would apply to this Deal (persistent + inline), without
 * mutating anything. 0 means no Prevent applies, so no order is needed. An `unlimited`
 * record counts as the whole event.
 */
function livePreventionPool(
  state: GameState,
  action: Omit<DealAction, "finalAmount" | "bonusDamage">,
  inline: readonly PreventDamageRecord[],
  total: number,
): number {
  let pool = 0;
  for (const record of activePreventions(state.preventions ?? [], action.targetUnitId, state.turnCount, action.sourceType)) {
    pool += record.unlimited === true ? total : record.amount;
  }
  for (const record of inline) {
    if (record.duration === "once" && record.consumed) continue;
    if (record.targetUnitIds !== "any" && !record.targetUnitIds.includes(action.targetUnitId)) continue;
    if (record.sourceTypes !== undefined && !record.sourceTypes.includes(action.sourceType)) continue;
    pool += record.unlimited === true ? total : record.amount;
  }
  return pool;
}

/**
 * Deal damage via a structured DealAction (rule 418.6.b).
 *
 * This is the unified entry point for all damage. It:
 *  1. Creates a DealAction with proper source/responsibility attribution.
 *  2. Applies the damage to the target unit's `damage` field.
 *  3. Records the DealAction in the state for replay/event logging.
 *
 * The `fight()` primitive and card effect handlers (like Bellows Breath)
 * MUST call this function instead of directly mutating `unit.damage`.
 *
 * Returns the DealAction that was applied (for caller logging).
 */
export function dealDamage(
  state: GameState,
  action: Omit<DealAction, "finalAmount" | "bonusDamage">,
): DealAction {
  const unit = findUnit(state, action.targetUnitId);
  let preventions = action.preventions ?? [];
  const prohibited = unit && protectionSource(state, unit, "damage");
  const shield = unit && action.sourceType !== "unit" && action.responsiblePlayerId !== unit.controllerId &&
    protectionSource(state, unit, "enemyEffectDamage");
  if (shield) {
    preventions = [...preventions, { amount: 0, unlimited: true, duration: "continuous", source: shield.instanceId,
      targetUnitIds: [action.targetUnitId], sourceTypes: ["spell", "ability"] }];
  }
  // 715.4: no Bonus Damage when no damage is dealt. 713 / 715.1: the bonus is
  // part of this Deal action's total, so Prevent (437.1.a.1) sees it.
  const bonusDamage = action.baseAmount > 0 && !action.splitShare ? bonusDamageFor(state, action) + (action.intrinsicBonus ?? 0) : 0;
  // Lotus L2 — non-combat "double" modifiers recorded against this target (damage-modifiers.ts).
  const doubles = damageModifiersForTarget(state, action.targetUnitId);
  // Lotus L3: a Deal hit by BOTH a Prevent and a Double is ordered by the damaged Unit's
  // controller. The order is requested through damage-order.ts, which pauses the whole
  // chain-item resolution (rollback + replay) so no damage or later effect is lost.
  // Only Prevent+Double asks; Double alone / Prevent alone never pause (L2 behaviour).
  let damageOrder: DamageOrderChoice | undefined;
  if (!prohibited && doubles.length > 0 && action.baseAmount + bonusDamage > 0) {
    const total = action.baseAmount + bonusDamage;
    const pool = livePreventionPool(state, action, preventions, total);
    if (pool > 0) {
      // No resumable scope (not inside a chain-item resolution, mid-resolution Double, rewindless RNG)
      // or a target that is not on the Board: there is no safe pause, so refuse (fail-closed).
      if (unit === undefined || !damageOrderScopeActive()) {
        throw new UnsupportedRule("418.6", "Lotus L3: Prevent and Double on one damage event need an order choice, but this Deal is not inside a resumable resolution");
      }
      damageOrder = requestDamageOrder({
        sourceObjectId: action.sourceObjectId,
        sourceType: action.sourceType,
        targetUnitId: action.targetUnitId,
        chooserId: unit.controllerId,
        amount: total,
        doubleCount: doubles.length,
        remainingPrevention: pool,
      });
    }
  }
  let remaining = prohibited ? 0 : action.baseAmount + bonusDamage;
  // Lotus L3: "double first" doubles before Prevent absorbs; "prevent first" doubles what is left.
  if (damageOrder === "doubleFirst") remaining *= 2 ** doubles.length;
  let preventedAmount = 0;
  if (!unit && remaining > 0 && state.preventions?.length) {
    const persistent = applyDamagePrevention(state.preventions, remaining, action.targetUnitId, state.turnCount, action.sourceType);
    remaining = persistent.finalAmount;
    preventedAmount += persistent.preventedAmount;
  }
  if (unit && remaining > 0 && state.preventions?.length) {
    const persistent = consumeDamagePreventions(state, action.targetUnitId, remaining, state.turnCount, action.sourceType);
    remaining = persistent.finalAmount;
    preventedAmount += persistent.preventedAmount;
  }
  if (remaining > 0) {
    for (const prevention of preventions) {
      if (prevention.duration === "once" && prevention.consumed) continue;
      if (prevention.targetUnitIds === "any" || prevention.targetUnitIds.includes(action.targetUnitId)) {
        // R85: a record with `sourceTypes` only absorbs the listed source
        // types; an `unlimited` record absorbs the whole remaining event.
        if (prevention.sourceTypes !== undefined &&
            !prevention.sourceTypes.includes(action.sourceType)) continue;
        const applied = prevention.unlimited === true
          ? remaining
          : Math.min(remaining, prevention.amount);
        remaining -= applied;
        preventedAmount += applied;
        if (unit && prevention.duration === "once" && applied > 0) prevention.consumed = true;
        if (remaining <= 0) break;
      }
    }
  }
  // Lotus L2: each recorded Double doubles the final amount (2^n). Zero stays zero.
  // Lotus L3: under "double first" the doubling already happened above.
  const finalAmount = Math.max(0, remaining) * (remaining > 0 && damageOrder !== "doubleFirst" ? 2 ** doubles.length : 1);
  const dealAction: DealAction = {
    ...action,
    ...(shield && { preventions }),
    finalAmount,
    ...(bonusDamage > 0 ? { bonusDamage } : {}),
  };

  if (unit && finalAmount > 0) {
    if (action.sourceType === "spell") (state.spellDamageForCleanup ??= {})[unit.instanceId] = action.responsiblePlayerId;
    else if (state.spellDamageForCleanup) delete state.spellDamageForCleanup[unit.instanceId];
    markDamage(state, unit, finalAmount, action.responsiblePlayerId, action.sourceObjectId);
  }
  if (preventedAmount > 0) {
    if (!state.resolutionTraces) state.resolutionTraces = [];
    state.resolutionTraces.push(`Damage prevention: ${action.targetUnitId} prevented ${preventedAmount} (${action.baseAmount}${bonusDamage > 0 ? ` +${bonusDamage} bonus` : ""} -> ${finalAmount})`);
  }

  // Record in state for replay/event traces (not yet a full event log, but
  // the data is available for future Trigger systems to consult).
  if (!state.dealActions) state.dealActions = [];
  state.dealActions.push(dealAction);

  return dealAction;
}

/**
 * A Unit on the Board: a Base or Battlefield Unit. The Champion Zone is Non-Board
 * (108.3), so a champion is not a Board Unit even though `findUnit` returns it.
 */
function findBoardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || state.players.some((p) => p.championZone === unit)) return undefined;
  return unit;
}

/**
 * Deal the same damage to several Units, one Deal action per target (715.1).
 *
 * Every target is its own `dealDamage()` call, so Bonus Damage (`bonusDamageFor`,
 * per target) and Prevent (437.1.a.1) apply to each target on its own. Targets
 * settle in a fixed order (Base, then Battlefields by index, then instanceId), so a
 * prevention pool shared by several targets is consumed the same way on every
 * replay. The source and the responsible player are explicit (417.6.b.3 / .4).
 *
 * Validation runs before any damage is marked, so a rejected list changes nothing:
 *  - a card on the Board that is not a Unit (Gear, or a face-down card, 355.9.a.3),
 *    a duplicate target, or a malformed list throws UnsupportedRule.
 *  - a target that is not a Board Unit at call time is not dealt to (359.3.e.5). The
 *    Champion Zone is Non-Board (108.3), so a champion is skipped, never dealt to.
 * A target that has left the Board by its turn is skipped; the others still settle.
 *
 * This only marks damage. A Unit left lethal is killed by the Cleanup lethal check
 * (323.4), as for every other Deal, so its death is recorded at Cleanup.
 */
export function dealDamageEach(
  state: GameState,
  targetUnitIds: readonly string[],
  action: Omit<DealAction, "finalAmount" | "bonusDamage" | "targetUnitId" | "dealGroupId">,
): DealAction[] {
  if (!Array.isArray(targetUnitIds) || targetUnitIds.some((id) => typeof id !== "string" || id === "")) {
    throw new UnsupportedRule("715.1", "multi-target Deal needs a list of unit instanceIds");
  }
  if (new Set(targetUnitIds).size !== targetUnitIds.length) {
    throw new UnsupportedRule("715.1", "multi-target Deal rejects duplicate targets");
  }
  for (const id of targetUnitIds) {
    const card = findUnit(state, id) ?? findBoardCard(state, id);
    if (card !== undefined && (!isUnitInstance(card) || card.hidden)) {
      throw new UnsupportedRule("355.9.a.1", `Deal target ${id} is not a Unit on the Board`);
    }
  }

  // Board Units still present, in the fixed settlement order: Base first, then
  // Battlefields by index, then instanceId. dealDamage only marks damage, so no target
  // can leave the Board after this point and the list is final.
  const rank = (unit: CardInstance): number => (unit.zone === "base" ? -1 : (unit.battlefieldIndex ?? 0));
  const landed = targetUnitIds
    .map((id) => findBoardUnit(state, id))
    .filter((unit): unit is CardInstance => unit !== undefined)
    .sort((a, b) => rank(a) - rank(b) || (a.instanceId < b.instanceId ? -1 : a.instanceId > b.instanceId ? 1 : 0));

  // 715.1: dealGroupId marks a group of two or more Deal actions that actually land;
  // a single landed Deal keeps the historical single-target shape.
  const dealGroupId = landed.length > 1
    ? `${action.originatingEffectId}#${state.dealActions?.length ?? 0}`
    : undefined;
  // 323.4: marking only. A Unit that is now lethal is killed by the Cleanup lethal check.
  return landed.map((unit) => dealDamage(state, {
    ...action,
    targetUnitId: unit.instanceId,
    ...(dealGroupId !== undefined ? { dealGroupId } : {}),
  }));
}

// ─── Fight Primitive ──────────────────────────────────────────

/**
 * Two units fight: each deals damage equal to its (effective) Might to the
 * other. This is a SPELL EFFECT (e.g. Challenge), NOT a Combat Showdown
 * (rules 465/466 — which sum all units' Might on each side, assign
 * damage with lethal-first ordering, and have a full Resolution Step).
 *
 * The Fight primitive is intentionally simple and distinct from Combat:
 *  - Two specific participants (not all units at a battlefield).
 *  - Simultaneous damage: both deal their Might, then both are checked
 *    for death.
 *  - Uses effectiveMight() so temporary modifiers (Punch First, Primal
 *    Strength, En Garde) correctly affect the fight outcome.
 *  - Damage attribution: each unit IS the source of its own damage
 *    (rule 417.6.b.3). The spell is NOT the source. The responsible
 *    player is the controller of the dealing unit (417.6.b.4).
 *  - Death is NOT applied inline — the caller's trailing Cleanup (rule
 *    323.4: kill units with lethal damage) handles it. This ensures
 *    that "deals damage equal to its Might" uses the Might value at
 *    the time of the fight, not after one unit is removed.
 *
 * Fight ≠ Combat:
 *  - Fight does NOT enter the Combat Damage Step (465).
 *  - Fight does NOT use Combat total Might (sum of all units).
 *  - Fight does NOT assign attack/defend roles.
 *  - Fight does NOT produce a Combat; it only executes the Deal actions.
 *
 * If a target is no longer on the board at resolution time (359.3.e.5:
 * illegal target), that side's damage is not dealt — the fight is
 * one-sided or a no-op.
 */
export function fight(
  state: GameState,
  unitAId: string,
  unitBId: string,
  originatingEffectId: string = "fight",
): { mightA: number; mightB: number; dealActions: DealAction[] } {
  const unitA = findUnit(state, unitAId);
  const unitB = findUnit(state, unitBId);

  // 359.3.e.5: if a target is no longer on the board, that target is
  // unaffected. The fight still occurs for any target that IS present.
  const mightA = unitA ? effectiveMight(state, unitA) : 0;
  const mightB = unitB ? effectiveMight(state, unitB) : 0;

  const dealActions: DealAction[] = [];

  // Simultaneous damage assignment via structured DealActions.
  // Rule 417.6.b.3: each unit is the SOURCE of its own damage.
  // Rule 417.6.b.4: the controller of each unit is RESPONSIBLE.
  if (unitA && unitB) {
    // A deals mightA damage to B (source = A, responsible = A's controller)
    dealActions.push(dealDamage(state, {
      sourceObjectId: unitAId,
      sourceType: "unit",
      responsiblePlayerId: unitA.controllerId,
      targetUnitId: unitBId,
      baseAmount: mightA,
      damageProperties: { type: "fight" },
      originatingEffectId,
    }));
    // B deals mightB damage to A (source = B, responsible = B's controller)
    dealActions.push(dealDamage(state, {
      sourceObjectId: unitBId,
      sourceType: "unit",
      responsiblePlayerId: unitB.controllerId,
      targetUnitId: unitAId,
      baseAmount: mightB,
      damageProperties: { type: "fight" },
      originatingEffectId,
    }));
  }
  // If one unit is gone, no damage is dealt (one-sided fights need both
  // participants present — Challenge targets both units).

  // Death is handled by the trailing Cleanup (323.4: kill lethal-damaged
  // units). This function does NOT kill inline.
  return { mightA, mightB, dealActions };
}

// ─── Deal Damage ─────────────────────────────────────────────

// ─── Damage marking and lethality ────────────────────────────
// Every write to `CardInstance.damage` and every lethality check goes through
// these helpers, so per-source attribution can later be added at one seam
// instead of at each call site.

/**
 * Elder Dragon ledger switch (142.4.c). True only in a game whose setup declared
 * a lethal-damage override (`GameState.damageLedgerActive`, game.ts::createGame).
 */
export function damageLedgerActive(state: GameState): boolean {
  return state.damageLedgerActive === true;
}

/**
 * Players who control a face-up Board Unit (base or battlefield) whose definition
 * declares `lethalDamageOverride` (142.4.c). Read live on every call, never cached,
 * so a control change or a leaving Elder is seen immediately.
 */
export function lethalOverrideControllers(state: GameState): PlayerId[] {
  const found = new Set<PlayerId>();
  const visit = (unit: CardInstance): void => {
    if (!unit.hidden && getCardDefinition(unit.entityId)?.lethalDamageOverride === true) {
      found.add(unit.controllerId);
    }
  };
  for (const player of state.players) for (const unit of player.base) visit(unit);
  for (const bf of state.battlefields) for (const unit of bf.units) visit(unit);
  return [...found].sort((a, b) => a - b);
}

/**
 * Does an Elder-class static controlled by `sourcePlayer` lower the lethal
 * threshold of `unit`? 142.4.c: "your damage" reaches enemy units only, so the
 * unit's controller must differ from `sourcePlayer`.
 */
export function elderOverrideAppliesTo(state: GameState, unit: CardInstance, sourcePlayer: PlayerId): boolean {
  return damageLedgerActive(state) &&
    unit.controllerId !== sourcePlayer &&
    lethalOverrideControllers(state).includes(sourcePlayer);
}

/**
 * Mark `amount` damage on a card (418.6.b: damage is attributed to a source).
 * `sourceControllerId` is the player responsible for the Deal (142.3.a). With the
 * damage ledger active it is recorded in `damageBy`; an unknown responsible player
 * throws before anything is marked (no guessing).
 */
export function markDamage(
  state: GameState,
  card: CardInstance,
  amount: number,
  sourceControllerId?: PlayerId,
  sourceObjectId?: string,
): void {
  if (damageLedgerActive(state) && amount > 0) {
    if (sourceControllerId === undefined) {
      throw new UnsupportedRule("142.3.a", `damage marked on ${card.instanceId} has no responsible player; the Elder damage ledger cannot attribute it`);
    }
    const ledger = card.damageBy ?? (card.damageBy = {});
    ledger[sourceControllerId] = (ledger[sourceControllerId] ?? 0) + amount;
  }
  if (amount > 0) {
    card.lastDamagedTurn = state.turnCount;
    if (sourceControllerId !== undefined) (state.damageControllerForCleanup ??= {})[card.instanceId] = sourceControllerId;
  }
  card.damage += amount;
  if (amount > 0) emitRuleEvent(state, () => {
    const sourceEntityId = sourceObjectId && (state.chain?.find(item => item.instanceId === sourceObjectId)?.entityId ??
      getCardDefinition(sourceObjectId)?.entityId);
    return { type: "DamageDealt", targetKind: "unit", targetInstanceId: card.instanceId, amount,
      ...(sourceEntityId && { sourceEntityId }) };
  }, 2);
  // Imperial Decree (core-20261009: 391.2): damage that lands on a Board Unit queues any live
  // "takes damage this turn" kill. Queue-only; the trigger pass finalizes it.
  if (amount > 0) queueDamageKillTriggers(state, card);
}

/**
 * Remove all marked damage from a card (466.1.a.1 heal at Combat Cleanup, and
 * the reset on zone exit / death). The ledger is deleted, not zeroed, so a healed
 * card carries no attribution record.
 */
export function clearMarkedDamage(card: CardInstance): void {
  card.damage = 0;
  delete card.damageBy;
}

/**
 * Lethality predicate (142.4.a / 142.4.b + 143.2.c): NON-ZERO marked damage that is
 * >= effective Might (floored at 0). A 0-Might unit dies to any 1+ damage.
 * effectiveMight is evaluated unconditionally, as the replaced call sites did,
 * so the call pattern (and any read-time bookkeeping inside it) is unchanged.
 *
 * 142.4.c: an Elder-class static controlled by P alters the amount for enemy units
 * that have damage marked by P. The threshold becomes 1, so with several such
 * statics the floor is still 1.
 */
export function isLethal(state: GameState, card: CardInstance): boolean {
  const might = effectiveMight(state, card);
  if (card.damage > 0 && card.damage >= Math.max(0, might)) return true;
  if (!damageLedgerActive(state) || card.damageBy === undefined) return false;
  return lethalOverrideControllers(state).some(
    (player) => player !== card.controllerId && (card.damageBy?.[player] ?? 0) >= 1,
  );
}

/**
 * Deal `amount` damage to a unit (simple convenience wrapper).
 * Rule 143.2.b: Unit is killed when damage >= Might.
 * Does NOT kill the unit automatically — caller must check and call killUnit.
 * Returns the unit's total damage after assignment.
 *
 * For proper damage attribution (rule 418.6.b), callers SHOULD use
 * `dealDamage()` with a full DealAction instead. This wrapper is kept
 * for backward compatibility with Bellows Breath's direct call pattern
 * and uses the spell as the damage source (sourceType = "spell").
 *
 * `responsiblePlayerId` (142.3.a) is the player responsible for the Deal; it is required
 * whenever the Elder damage ledger is active (fail-closed, no guess).
 */
export function dealDamageEffect(
  state: GameState,
  instanceId: string,
  amount: number,
  responsiblePlayerId?: PlayerId,
): number {
  const unit = findUnit(state, instanceId);
  if (!unit) throw new Error(`Unit ${instanceId} not found`);
  if (amount > 0) {
    // 142.3.a: the player responsible for the Deal marks the damage. A caller that names that
    // player (e.g. a spell's controller) passes it here. Without it the turn player is only a
    // guess (a Showdown Action can be cast by the other player, 806.1.c.1), so the Elder ledger
    // refuses to guess and the caller must name the responsible player.
    const controller = responsiblePlayerId ?? currentInstructionSource(state)?.controllerId;
    if (controller === undefined && damageLedgerActive(state)) {
      throw new UnsupportedRule("142.3.a", `dealDamageEffect has no responsible player for ${instanceId}; pass the source controller`);
    }
    dealDamage(state, {
      sourceObjectId: "spell",
      sourceType: "spell",
      responsiblePlayerId: controller ?? state.turnPlayerId,
      targetUnitId: instanceId,
      baseAmount: amount,
      damageProperties: {},
      originatingEffectId: "dealDamageEffect",
    });
  }
  return unit.damage;
}

// ─── Heal ────────────────────────────────────────────────────

/**
 * Heal all damage from a unit.
 * Rule 143.3.b.1: "Heal" removes all damage.
 */
export function healEffect(
  _state: GameState,
  instanceId: string,
): void {
  const unit = findUnit(_state, instanceId);
  if (!unit) throw new Error(`Unit ${instanceId} not found`);
  clearMarkedDamage(unit);
}

// ─── Kill / Destroy ──────────────────────────────────────────

/**
 * Why a board card is being removed from play.
 * Used only for trace labelling in the future GA handler (B2). MUST NOT
 * drive any rule branch inside killBoardCard — the caller is responsible
 * for lethality judgement before calling.
 */
export type DeathCause = "lethal-damage" | "combat-damage" | "effect-kill";

/** Return value of killBoardCard: whether the unit was killed or replaced. */
export type DeathOutcome = "killed" | "replaced";

/**
 * Locate the physical container array that holds `card` on the board.
 * Searches by object identity (===) across all players' base arrays and all
 * bf.units arrays. Returns the array reference if found, undefined otherwise.
 */
function locateBoardContainer(
  state: GameState,
  card: CardInstance,
): CardInstance[] | undefined {
  for (const player of state.players) {
    if (player.base.includes(card)) return player.base;
  }
  for (const bf of state.battlefields) {
    // E4 step 2.5: a Battlefield card may live in `units` OR in its Facedown
    // Zone container (107.3.a). Missing the container made a lethal/destroy
    // kill throw "not on the board" and leave an orphan card behind.
    const container = battlefieldContainerOf(bf, card);
    if (container !== undefined) return container;
  }
  return undefined;
}

/**
 * Guardian Angel — 第一个**注册式**替代效果（R72 从专用分支迁移而来）。
 *
 * 打印文本（实际卡 `sfd` 系列）："If a friendly unit would die, kill this instead.
 * Heal that unit, exhaust it, and recall it." —— 规则 370.1.a.1 的原文例子正是
 * Zhonya's Hourglass（同一效果）。迁移前的实现是 `attemptDeathReplacement()` 里
 * 一段按 `GUARDIAN_ANGEL_ENTITY_ID` 找 Gear 的硬编码分支；现在它只是注册表里的
 * 一个条目，`killBoardCard` 不再认识任何具体卡。
 *
 * 适用性（370.1）：来源 Gear 必须**当前仍附在**即将死亡的永久物上。
 * 已通过 `attachedGearOf` 读取，不依赖死亡对象所在区域之后的字段。
 */
const GUARDIAN_ANGEL_REPLACEMENT_ID = "guardian-angel:death";

/**
 * SETT-2 — the synthetic "decline an optional replacement" candidate (372 / "may").
 * It is never auto-applied (`appliesTo` is always false); the dispatcher only
 * offers it inside an open choice. Choosing it lets the kill proceed, with
 * optional replacements excluded from the re-dispatch (other replacements that
 * still apply are still offered — no silent drop, no guessed stacking).
 */
registerReplacementEffect({
  id: REPLACEMENT_DECLINE_EFFECT_ID,
  sourceEntityId: "rule:369.1-may",
  appliesTo: () => false,
  replace: (state, event) => {
    if (event.kind !== "kill") return;
    if (state.deathBatch?.unmodifiedKills) {
      if (dispatchReplacementEffects(state, event, { declinedOptional: true }) === "none") {
        state.deathBatch.unmodifiedKills.push({ instanceId: event.card.instanceId, cause: event.cause, killerController: event.killerController, killingSpellController: event.killingSpellController });
      }
      return;
    }
    killBoardCard(state, event.card, event.cause as DeathCause, event.trashPlayerId, {
      declinedOptional: true,
      killerController: event.killerController, killingSpellController: event.killingSpellController,
    });
  },
});

registerReplacementEffect({
  id: GUARDIAN_ANGEL_REPLACEMENT_ID,
  sourceEntityId: GUARDIAN_ANGEL_ENTITY_ID,
  appliesTo: (state, event) => {
    if (event.kind !== "kill") return false;
    return attachedGearOf(state, event.card).some((g) => g.entityId === GUARDIAN_ANGEL_ENTITY_ID);
  },
  // 372: two Guardian Angels on one bearer are two separate effects; the
  // controller picks which one dies.
  candidateKeys: (state, event) =>
    event.kind === "kill"
      ? attachedGearOf(state, event.card)
          .filter((g) => g.entityId === GUARDIAN_ANGEL_ENTITY_ID)
          .map((g) => g.instanceId)
      : [],
  replace: (state, event, sourceKey) => {
    if (event.kind !== "kill") return;
    const dying = event.card;
    const gears = attachedGearOf(state, dying);
    const ga = gears.find(
      (g) => g.entityId === GUARDIAN_ANGEL_ENTITY_ID && (sourceKey === undefined || g.instanceId === sourceKey),
    );
    if (!ga) {
      // appliesTo said yes a moment ago; a missing Gear here means state moved
      // underneath us. Fail loud instead of silently killing the unit.
      throw new Error(
        `guardian-angel replacement: source Gear disappeared for ${dying.instanceId}`,
      );
    }
    // §B5: bearer must still be at the location we expect (identity assertion).
    if (findUnit(state, dying.instanceId) !== dying) {
      throw new Error(
        `guardian-angel replacement: bearer ${dying.instanceId} identity mismatch — stale reference`,
      );
    }

    // ① Announce replacement. The trace line is an engine-level event; no single
    // rule number mandates it (the earlier "458.1.a.4 / 442" citation resolves in
    // neither the 2026-07-16 nor the 2026-10-09 ruleset).
    state.resolutionTraces.push(
      `death-replaced:${ga.entityId}@${dying.instanceId} (${event.cause})`,
    );
    // killGear detaches first, pushing: gear-detach:<entityId> (death-replacement)
    const actor = ga.controllerId;
    killGear(state, ga, "death-replacement");

    // ② Heal (143.3.b.1).
    healEffect(state, dying.instanceId);
    state.resolutionTraces.push(`gear-replacement:${ga.entityId}:heal@${dying.instanceId}`);

    // ③ Exhaust (416.2).
    exhaustEffect(state, dying.instanceId, actor);
    state.resolutionTraces.push(`gear-replacement:${ga.entityId}:exhaust@${dying.instanceId}`);

    // ④ Recall to base (454/456; early-return if already in base).
    recallUnitToBase(state, dying);
    state.resolutionTraces.push(`gear-replacement:${ga.entityId}:recall@${dying.instanceId}`);
  },
});

/**
 * 把"某一刻即将被杀"这件事变成可替代事件（370.1.a）。
 * 快照在替代**之前**抓取：替代执行后卡牌可能已经离场/被移动，`card.zone` 不再可信。
 */
function killEventFor(
  state: GameState,
  card: CardInstance,
  cause: DeathCause,
  trashPlayerId: PlayerId,
  killerController = responsibleKiller(state, card, cause),
): KillEvent {
  const zone: "base" | "battlefield" = card.zone === "battlefield" ? "battlefield" : "base";
  const snapshot: KillEvent["snapshot"] = {
    ownerId: card.ownerId,
    controllerId: card.controllerId,
    zone,
    ...(zone === "battlefield" && card.battlefieldIndex !== undefined
      ? { battlefieldIndex: card.battlefieldIndex }
      : {}),
  };
  const killingSpellController = spellKillController(state, card, cause);
  return { kind: "kill", card, cause, trashPlayerId, snapshot, ...(killerController !== undefined && { killerController }), ...(killingSpellController !== undefined && { killingSpellController }) };
}

function responsibleKiller(state: GameState, card: CardInstance, cause: DeathCause): PlayerId | undefined {
  return cause === "effect-kill" ? currentInstructionSource(state)?.controllerId : state.damageControllerForCleanup?.[card.instanceId];
}

function spellKillController(state: GameState, card: CardInstance, cause: DeathCause): PlayerId | undefined {
  const instruction = currentInstructionSource(state);
  if (cause === "effect-kill" && instruction?.itemType === "spell") return instruction.controllerId;
  if (cause === "lethal-damage") return state.spellDamageForCleanup?.[card.instanceId];
  return undefined;
}

export function killSimultaneousUnits(state: GameState, units: CardInstance[], cause: DeathCause): void {
  killSimultaneousPermanents(state, units, cause);
}

export function killSimultaneousPermanents(state: GameState, payers: CardInstance[], cause: DeathCause): void {
  const batch = state.deathBatch!;
  batch.unmodifiedKills = [];
  for (const card of payers) {
    if (findBoardCard(state, card.instanceId) !== card) continue;
    const outcome = isUnitInstance(card)
      ? dispatchReplacementEffects(state, killEventFor(state, card, cause, card.ownerId))
      : dispatchTrashDestinationReplacement(state, card, card.zone, "gear-death", card.ownerId);
    if (outcome === "none") {
      batch.unmodifiedKills.push({ instanceId: card.instanceId, cause, killerController: responsibleKiller(state, card, cause), killingSpellController: spellKillController(state, card, cause) });
    }
  }
  finishSimultaneousKills(state, batch);
}

export function finishSimultaneousKills(state: GameState, batch: NonNullable<GameState["deathBatch"]>): void {
  if (state.pendingReplacementChoice) {
    state.pendingReplacementChoice.killBatch = batch;
    return;
  }
  const kills = batch.unmodifiedKills ?? [];
  delete batch.unmodifiedKills;
  const mightBeforeBatch = new Map<string, number>();
  for (const { instanceId } of kills) {
    const card = findBoardCard(state, instanceId);
    if (card && isUnitInstance(card)) mightBeforeBatch.set(instanceId, effectiveMight(state, card));
  }
  for (const { instanceId, cause, killerController, killingSpellController } of kills) {
    const card = findBoardCard(state, instanceId);
    if (!card) continue;
    if (isUnitInstance(card)) {
      killBoardCard(state, card, cause, card.ownerId, {
        skipReplacement: true, killerController, killingSpellController, mightBeforeBatch: mightBeforeBatch.get(instanceId),
      });
    } else killGear(state, card, "killed", { skipReplacement: true });
  }
}

/**
 * Unified death exit for any board unit (not Gear — use killGear; not Champion
 * — rule 108.3 champion death not supported).
 *
 * Rules: 323.4 / 428 (kill → owner's Trash; 429 in the 2026-10-09 rules) /
 * 436.4.b (detach on bearer death; 436.4.b in 2026-10-09) / 369.1 (the
 * death-replacement window — "442" was wrong, see R68 audit).
 *
 * CALLER RESPONSIBILITIES:
 * - Perform lethality judgement BEFORE calling; this function does not
 *   re-check damage vs. Might.
 * - `trashPlayerId` is advisory only: the Trash is ALWAYS the card's OWNER's
 *   (056.2 / 429.2 — a dead Unit goes to its owner's Trash even while another player
 *   controls it, e.g. Hostile Takeover). Callers should pass `card.ownerId`; a
 *   different value is ignored, never honoured (P0-A, control != owner).
 *
 * Internal ordering (all must happen in this sequence):
 *   1. Pre-condition checks
 *   2. Death-replacement window — if replaced, return early. Rule basis:
 *      369–370 (Replacement Effects: "would … instead") and, in the
 *      2026-10-09 rules, 383.2.c.3.a (a Replacement Effect that makes the
 *      object not leave the board suppresses the leave-the-board triggers).
 *      NOTE: this window is NOT "442" — 442 was Disempower in the 2026-07-16
 *      lock and is Empower in 2026-10-09. See R68 audit
 *   3. Detach all attached Gear (436.4.b) — MUST precede array removal and
 *      zone writes, because detachCard reads the bearer's current location
 *   4. Remove from physical container
 *   5. Reset fields / push to trash
 */
export interface KillBoardCardOptions {
  readonly killerController?: PlayerId;
  readonly killingSpellController?: PlayerId;
  readonly mightBeforeBatch?: number;
  /** SETT-2 (372 decline): the controller declined an optional ("may") replacement. */
  readonly declinedOptional?: boolean;
  readonly skipReplacement?: boolean;
}

export function killBoardCard(
  state: GameState,
  card: CardInstance,
  cause: DeathCause,
  _advisoryTrashPlayerId: PlayerId,
  options: KillBoardCardOptions = {},
): DeathOutcome {
  // 056.2 / 429.2: the single routing point — Trash is the OWNER's, whoever controls
  // the card at the moment of death.
  const trashPlayerId = card.ownerId;
  // Pre-condition 1: Gear must go through killGear (rule 148.1.a.4).
  if (card.cardType === "Gear" && !isUnitInstance(card)) {
    throw new Error(
      `killBoardCard: Gear must be killed via killGear (148.1.a.4) — instanceId ${card.instanceId}`,
    );
  }
  // Pre-condition 2: Champion death is not supported (rule 108.3 — Champion
  // Zone is a Non-Board zone; champion kill is out of scope).
  if (state.players.some((p) => p.championZone === card)) {
    throw new UnsupportedRule(
      "108.3",
      `champion death (Champion Zone is a Non-Board zone) is not supported — instanceId ${card.instanceId}`,
    );
  }
  // Pre-condition 3: card must be physically on the board.
  const container = locateBoardContainer(state, card);
  if (!container) {
    throw new Error(
      `killBoardCard: card ${card.instanceId} is not on the board (not found in any base or bf.units)`,
    );
  }

  // 369.1 / 370.1: replacement window. The generic dispatcher knows nothing
  // about any specific card; each registered effect declares its own
  // applicability (370.1) and performs the whole substitution (370.1.a.1).
  // True = the kill never happened — caller sees "replaced".
  // "applied" and "pending" both mean the kill does NOT proceed: a chosen
  // effect substitutes it, and while the order choice is open the permanent is
  // neither dead nor replaced (372). Only "none" continues to Trash.
  if (!options.skipReplacement) {
    const replacement = dispatchReplacementEffects(
      state,
      killEventFor(state, card, cause, trashPlayerId, options.killerController),
      { declinedOptional: options.declinedOptional === true },
    );
    if (replacement !== "none") return "replaced";
  }


  // Board BEFORE this permanent leaves it — the first death of a batch takes the
  // snapshot, so a source dying in the same Game Action / Cleanup still counts.
  const batchSources = noteDeathBatchStart(state);
  const transition = snapshotZoneTransition(card, "trash", card, cause);

  // Death snapshot (Round 20 Stream C). Captured from the PRE-death object:
  // by the time the trigger pass evaluates [Deathknell] the card is in Trash
  // and its fields are reset, so the controller / location must come from
  // here. Written only on the "killed" path — the replacement window above
  // returns early (370.1.a.1: replacing the death is the same as that Kill not
  // happening), and no other path
  // calls this function for a return-to-hand / banish.
  const killingSpellController = options.killingSpellController ?? spellKillController(state, card, cause);
  const killerController = options.killerController ?? responsibleKiller(state, card, cause);
  const death: DeathRecord = {
    ...(killerController !== undefined && { killerController }),
    ...(killingSpellController !== undefined && { killingSpellController }),
    ...(state.trashEntryCounter !== undefined && { trashEntryLimit: state.trashEntryCounter }),
    instanceId: card.instanceId,
    entityId: card.entityId,
    ...(card.copiedRulesEntityId !== undefined && { copiedRulesEntityId: card.copiedRulesEntityId }),
    ownerId: card.ownerId,
    controllerId: card.controllerId,
    zoneAtDeath: card.zone === "battlefield" ? "battlefield" : "base",
    // B4 (E10) — the cause travels with the snapshot so a "when another unit
    // dies" Condition can carry the death's origin without re-deriving it
    // from the (by then reset) card. `cause` was previously dropped here.
    cause,

    // below (the death record is the only place a "stunned unit died"
    // condition can read it).
    ...(card.stunned === true ? { wasStunned: true as const } : {}),
    ...(isUnitInstance(card) && isCombatParticipant(state, card) && { wasInCombat: true as const }),
    // G1-A — 443.1: snapshot the Empowered status before the reset (Empowered-gated Deathknell).
    ...(card.empowered === true ? { wasEmpowered: true as const } : {}),
    // buff-at-death-snapshot — 427.1.b: the [Buff] resource is a `whileOnBoard`
    // Might modifier (`buffs.ts::hasBuff`), dropped by the reset below. Captured
    // here so "a buffed friendly unit dies" reads the DEATH VALUE, not the later
    // Trash/reset state — the same event-carries-the-value contract as the
    // typed-burn `BurnedCardEvent.might` snapshot.
    ...(hasBuff(card) ? { wasBuffed: true as const } : {}),
    // R87 — 740.2.a / 708: snapshot the two declarative death conditions from
    // the PRE-death Board object. "alone" reads the batch's Board snapshot
    // (370.1.a.2), so a sibling dying in the same sweep still counts. Mighty
    // uses effective Might before the simultaneous exits or the individual kill.
    ...(isAloneAtLocation(state, card.instanceId, card.controllerId, {
      instanceId: card.instanceId,
      controllerId: card.controllerId,
      zone: card.zone === "battlefield" ? "battlefield" : "base",
      ...(card.zone === "battlefield" && card.battlefieldIndex !== undefined
        ? { battlefieldIndex: card.battlefieldIndex }
        : {}),
    })
      ? { diedAlone: true as const }
      : {}),
    ...((options.mightBeforeBatch ?? effectiveMight(state, card)) >= MIGHTY_THRESHOLD ? { wasMighty: true as const } : {}),
  };
  if (card.zone === "battlefield" && card.battlefieldIndex !== undefined) {
    death.battlefieldIndex = card.battlefieldIndex;
  }
  if (batchSources !== undefined) death.extraSources = batchSources;
  if (card.grantedAbilities?.length || attachedEffectText(state, card).length) {
    const grants = grantedDeathknells(state, card, diedEventOf(death));
    if (grants.length) death.appendedAbilities = grants;
  }

  const attachments = attachedGearOf(state, card);
  for (const gear of attachments) {
    const entityId = gear.copiedRulesEntityId ?? gear.entityId;
    const abilities = getCardDefinition(entityId)?.triggeredAbilities ?? [];
    for (const [abilityIndex, ability] of abilities.entries()) {
      if (!ability.appendedToBearer || ability.when !== "died" || card.hidden) continue;
      if (ability.condition && !ability.condition(state, card, diedEventOf(death))) continue;
      const binding = { entityId, instanceId: gear.instanceId, abilityIndex };
      if (ability.dependentKeyword && dependentKeywordStateOf(state, { ...binding, controllerId: card.controllerId }, ability.dependentKeyword) !== "active") continue;
      (death.appendedAbilities ??= []).push(binding);
    }
  }
  // 436.4.b (1.5; was 435.4.b): detach all Gear attached to this unit before
  // removing it from the board. DUAL BASIS — 719.5 (all Attached cards Detach)
  // plus 436.4.b (they land at the bearer's last board location).
  // detachCard reads the bearer's current location to inherit it,
  // so this MUST precede the array splice and zone field writes below.
  for (const gear of attachments) detachCard(state, gear, "bearer-death");

  if (hasEffectiveType(card, "Gear")) recordGearDeath(state, card, cause);
  runCopyBoardExitHook(state, card.instanceId);
  const idx = container.indexOf(card);
  // Deadly Flourish (death-watch.ts): the Board object's entry stamp, read before the reset below.
  const boardEntrySeqAtDeath = card.boardEntrySeq;
  if (idx >= 0) {
    container.splice(idx, 1);
    if (isUnitInstance(card) && !card.hidden && !isTokenEntityId(card.entityId)) {
      emitRuleEvent(state, () => ({ type: "UnitDestroyed", cardInstanceId: card.instanceId, ownerId: card.ownerId, reason: cause }), 2);
    }
  }
  // 383.2.a — the unit goes to Trash: its Nth-time count ends with this object.
  forgetNthTimeMoveCount(state, card.instanceId);
  // E4 step 2.5: an emptied Facedown Zone container is dropped so no
  // Battlefield serialises an empty `facedownCards` (semantic-hash neutrality,
  // the same housekeeping moveCardToZone performs).
  for (const bf of state.battlefields) {
    if (bf.facedownCards !== undefined && bf.facedownCards.length === 0) delete bf.facedownCards;
  }

  card.zone = "trash";
  resetNonBoardObject(state, card);

  // R86 — Shadow Watcher (unl-037-219): record a death of a Unit its controller
  // owns during that controller's own Beginning Phase (the Turn Player's). The
  // snapshot controller is read before the reset above only via `death`.
  if (state.phase === "beginning" && death.controllerId === state.turnPlayerId) {
    state.players[death.controllerId].unitDiedInBeginningPhaseThisTurn = true;
  }
  // F-B — this-turn ledger: every Unit death counts for its controller at death (383.3.a).
  recordUnitDiedThisTurn(state, death.controllerId);

  putInTrash(state, card);
  pushObservedTransition(state, transition);
  const owner = state.players[card.ownerId];
  ceaseTokenAt(state, owner, "trash", owner.trash.length - 1);
  if (!state.deathEvents) state.deathEvents = [];
  state.deathEvents.push(death);
  // Deadly Flourish (unl-073-219; 391.2): a live "when it dies this turn" watch on this exact Board object.
  queueDeathWatchTriggers(state, death, boardEntrySeqAtDeath);
  void cause;
  return "killed";
}

/**
 * Kill a unit: move it to its owner's trash.
 * Rule 143.2.b: When damage >= Might, unit is killed.
 * Rule 466: Dead units go to trash.
 */
export function killUnitEffect(
  state: GameState,
  instanceId: string,
): boolean {
  const unit = findUnit(state, instanceId);
  if (!unit) return false;

  // 142.4.b / 143.2.b: non-zero damage >= effective Might is lethal.
  if (isLethal(state, unit)) {
    return killBoardCard(state, unit, "effect-kill", unit.ownerId) === "killed";
  }
  return false;
}

/**
 * Destroy a unit (unconditional kill, e.g., from a spell effect).
 * Moves the unit directly to trash regardless of damage.
 *
 * Returns the kill's DeathOutcome so a caller can tell a Kill that was
 * replaced (Negated, 369/370 — the unit stays) from one that executed. Callers
 * that do not care simply ignore the return value.
 */
export function destroyUnitEffect(
  state: GameState,
  instanceId: string,
): DeathOutcome {
  const unit = findUnit(state, instanceId);
  if (!unit) throw new Error(`Unit ${instanceId} not found`);
  return killBoardCard(state, unit, "effect-kill", unit.ownerId);
}

// ─── Resource Changes ────────────────────────────────────────

/**
 * Add energy to a player's pool.
 * Rule 166: Rune Pool collects Energy and Power.
 */
export function addEnergyEffect(
  state: GameState,
  playerId: PlayerId,
  amount: number,
): void {
  state.players[playerId].energyPool += amount;
}

/**
 * Add power of a specific domain to a player's pool.
 */
export function addPowerEffect(
  state: GameState,
  playerId: PlayerId,
  domain: string,
  amount: number,
): void {
  const pool = state.players[playerId].powerPool;
  pool[domain] = (pool[domain] ?? 0) + amount;
}

// ─── Recycle (416) ───────────────────────────────────────────

/**
 * Recycle a card: put it on the bottom of the corresponding deck.
 * Rule 417.1: Recycle = put on the bottom of the deck.
 * Rule 416.3: Rune recycle → bottom of rune deck.
 *
 * Note: This is different from "trash" (which goes to the trash pile).
 */
export function recycleEffect(
  state: GameState,
  instanceIds: string | readonly string[],
): void {
  const ids = typeof instanceIds === "string" ? [instanceIds] : instanceIds;
  if (new Set(ids).size !== ids.length) throw new Error("Duplicate card in recycle instruction");
  const located = ids.map(id => {
    const card = findBoardCard(state, id) ?? findUnitAnywhere(state, id);
    if (!card) throw new Error(`Card ${id} not found`);
    const source = locateSourceContainer(state, card, false);
    if (!source && !(card.cardType === "Rune" && state.players[card.ownerId].runeBoard.includes(card))) {
      throw new Error(`Card ${id} has no recyclable source`);
    }
    return { card, ownerId: card.ownerId, source };
  });
  for (const { card, source } of located.slice().reverse()) {
    if (!source) {
      recycleRuneToDeck(state.players[card.ownerId], card.instanceId);
      continue;
    }
    if (card.zone === "base" || card.zone === "battlefield") {
      for (const gear of attachedGearOf(state, card)) detachCard(state, gear, "bearer-recycle");
      detachCard(state, card, "recycle");
      runCopyBoardExitHook(state, card.instanceId);
    }
    if (source.zone === "battlefield") {
      removeFromBattlefield(state.battlefields[card.battlefieldIndex!]!, card);
    } else {
      source.container.splice(source.container.indexOf(card), 1);
    }
    resetNonBoardObject(state, card);
    forgetNthTimeMoveCount(state, card.instanceId);
    if (card.cardType === "Rune") {
      card.zone = "runeDeck";
      state.players[card.ownerId].runeDeck.unshift(card);
    }
  }
  placeRecycledCards(state, located.filter(({ card }) => card.cardType !== "Rune"));
}

// ─── Search ──────────────────────────────────────────────────

/**
 * Search for a card in the main deck by entityId.
 * Returns the first match (or undefined).
 * Does NOT move the card — caller must move it.
 *
 * Rule 349.5: Search = look at deck, choose a card, reveal/shuffle.
 */
export function searchMainDeck(
  state: GameState,
  playerId: PlayerId,
  entityId: string,
): CardInstance | undefined {
  return state.players[playerId].mainDeck.find((c) => c.entityId === entityId);
}

// ─── Shuffle ─────────────────────────────────────────────────

/**
 * Shuffle a player's main deck using the provided RNG.
 * Rule 349.5.c: After searching, shuffle the deck.
 */
export function shuffleMainDeck(
  state: GameState,
  playerId: PlayerId,
  rng: Rng,
): void {
  const player = state.players[playerId];
  player.mainDeck = rng.shuffle(player.mainDeck);
}

// ─── Exhaust / Ready ─────────────────────────────────────────

/**
 * Exhaust a unit (mark as used this turn).
 * Rule 416.2: Exhaust = turn sideways (used).
 */
export function exhaustEffect(
  _state: GameState,
  instanceId: string,
  actor?: PlayerId,
): void {
  const unit = findUnit(_state, instanceId);
  if (!unit) throw new Error(`Unit ${instanceId} not found`);
  // R86 — the central ready→exhausted write (emits "becameExhausted" once).
  markExhausted(_state, unit, actor);
}

/**
 * Ready a Unit that is already on the board (the single "ready one unit"
 * effect entry point).
 *
 * RULE BASIS
 *  - 416.1     Readying marks a NON-SPELL Game Object on the board available.
 *  - 416.1.b   A Unit that is already Ready cannot be Readied again.
 *  - 415.1.c   If a Unit is instructed to be Readied while already Ready, // RULE-DELETED-IN-1.5: 待语义复核
 *              nothing additional happens → this primitive is a NO-OP for an
 *              already-ready Unit (do NOT throw).
 *  - 416.2     "Ready" is a state other effects can reference; the engine's
 *              existing representation is `CardInstance.exhausted` (false =
 *              ready), and this primitive reuses that field — no new state.
 *  - 416.3.b   Effects/spells on the board may instruct a Ready.
 *  - 416.1.b   "I can't be readied." is a STATIC restriction on the object
 *              (CardDefinition.cannotBeReadied): every attempt is ignored and
 *              the object keeps its current state. This is checked here — the
 *              single ready-one-Unit entry point — and in the Awakening scan
 *              (turn.ts::readyAllUnits); neither path throws (415.1.c). // RULE-DELETED-IN-1.5: 待语义复核
 *
 * SCOPE / CONTRACT
 *  - validate-then-mutate: every precondition is checked before the (single)
 *    field write, so a rejected call leaves NO half-state.
 *  - target must be an existing Unit physically on the board ("base" or
 *    "battlefield"; the Champion Zone is a Non-Board zone). A Gear, Rune,
 *    Legend or Battlefield is NOT a Unit (148.2) and is out of scope for this
 *    primitive → UnsupportedRule (other object classes would need their own
 *    entry point).
 *  - at a battlefield, `battlefieldIndex` is not touched (readying is not a
 *    move and cannot change location).
 *
 * @returns true only when an Exhausted Unit actually became Ready. false for
 *          every 416.1.b/415.1.c no-op (already Ready, or statically barred), // RULE-DELETED-IN-1.5: 待语义复核
 *          so callers can log/observe the outcome without inspecting state.
 * @throws Error when the instance does not exist, or exists but is not on the
 *         board (hand / deck / trash / banishment / champion / legend zone).
 * @throws UnsupportedRule when the instance exists but is not a Unit.
 */
export function readyUnit(
  state: GameState,
  instanceId: string,
  actorPlayerId = occurrenceActor(state),
  cause = currentInstructionSource(state),
): boolean {
  const unit = findUnit(state, instanceId);
  if (unit) {
    if (!isUnitInstance(unit)) {
      throw new UnsupportedRule(
        "416.1",
        `readyUnit supports Units only (instance ${instanceId} is a ${unit.cardType})`,
      );
    }
    if (unit.zone !== "base" && unit.zone !== "battlefield") {
      throw new Error(
        `readyUnit: Unit ${instanceId} is not on the board (zone "${unit.zone}")`,
      );
    }
    // 416.1.b: static "I can't be readied." — the attempt does nothing.
    if (isReadyBlocked(unit, state, cause)) return false;
    // 416.1.b / 415.1.c: already Ready → nothing additional happens. // RULE-DELETED-IN-1.5: 待语义复核
    if (!unit.exhausted) return false;
    unit.exhausted = false;
    // R87 — the ONE ready exit emits "becameReady" (415.3); gated on a source
    // declaring it, so states without such a card serialize identically.
    markReady(state, unit, actorPlayerId ?? cause?.controllerId);
    return true;
  }

  // Not found by the board lookup: distinguish "no such instance" from
  // "exists but is in a non-Board zone / is not a Unit" for a loud failure.
  const existing = findUnitAnywhere(state, instanceId);
  if (!existing) {
    throw new Error(`Unit ${instanceId} not found`);
  }
  if (!isUnitInstance(existing)) {
    throw new UnsupportedRule(
      "416.1",
      `readyUnit supports Units only (instance ${instanceId} is a ${existing.cardType})`,
    );
  }
  throw new Error(
    `readyUnit: Unit ${instanceId} is not on the board (zone "${existing.zone}")`,
  );
}

/**
 * Ready a unit (un-exhaust).
 * Rule 415.3: Ready = turn upright (available).
 *
 * Backwards-compatible alias — `readyUnit` is the single entry point and
 * carries the full validation/contract (416.1.b/c no-op included).
 */
export function readyEffect(
  state: GameState,
  instanceId: string,
): boolean {
  return readyUnit(state, instanceId);
}

export { readyGear as readyGearEffect };

/**
 * Ready a Gear that is already on the board (the "ready one Gear" effect entry
 * point; sibling of `readyUnit`, which is left unchanged).
 *
 * RULE BASIS
 *  - 416.1     Readying marks a NON-SPELL Game Object on the board available.
 *  - 416.1.b   A Gear that is already Ready cannot be Readied again → no-op.
 *  - 415.1.c   Readying an already-Ready object does nothing additional (no throw).
 *  - 416.1.b   "I can't be readied." is a STATIC restriction (CardDefinition.cannotBeReadied).
 *  - 435.4     An attached Gear is located via its bearer; it is still an
 *              on-board Gear in its controller's Base, so it is readied the
 *              same way as an unattached Gear (its `exhausted` field is its own).
 *
 * SCOPE
 *  - target must be a face-up Gear on the Board, including a Gear with the Unit type.
 *  - validate-then-mutate: a rejected call leaves no half-state.
 *
 * @returns true only when an Exhausted Gear actually became Ready.
 * @throws Error when the instance does not exist or is not on the board.
 * @throws UnsupportedRule when the instance exists on the board but is not a Gear.
 */
export function readyGear(
  state: GameState,
  instanceId: string,
  cause = currentInstructionSource(state),
): boolean {
  const onBoard = findBoardGear(state, instanceId);
  if (onBoard) {
    // 416.1.b: static "I can't be readied." — the attempt does nothing.
    if (isReadyBlocked(onBoard, state, cause)) return false;
    // 416.1.b / 415.1.c: already Ready → nothing additional happens.
    if (!onBoard.exhausted) return false;
    onBoard.exhausted = false;
    // R87 — the ONE ready exit emits "becameReady" (415.3), same as readyUnit.
    markReady(state, onBoard, cause?.controllerId);
    return true;
  }

  const existing = findBoardCard(state, instanceId) ?? findUnitAnywhere(state, instanceId);
  if (!existing) {
    throw new Error(`Gear ${instanceId} not found in any Base or battlefield`);
  }
  if (existing.cardType !== "Gear" || existing.hidden) {
    throw new UnsupportedRule(
      "416.1",
      `readyGear supports Gear only (instance ${instanceId} is a ${existing.hidden ? "facedown card" : existing.cardType})`,
    );
  }
  throw new Error(
    `readyGear: Gear ${instanceId} is not on the board (zone "${existing.zone}")`,
  );
}

/**
 * Ready a Rune on a Rune Board (the "ready a rune" entry point the per-count `readyRunes`
 * cannot serve: a trigger names ONE chosen Rune by instance).
 *
 * RULE BASIS
 *  - 107.1.c: Permanents and Runes controlled by a player reside in that player's Base, so
 *    a Rune is a non-spell Game Object on the Board (416.1).
 *  - 416.1.b / 415.1.c: an already-Ready Rune is not Readied again → no-op (false).
 *  - 416.1.b: "I can't be readied." is a STATIC restriction (`isReadyBlocked`) → no-op (false).
 *  - 416.3.b: players may Ready Game Objects on the board when an effect instructs them to.
 *
 * @returns true only when an Exhausted Rune actually became Ready.
 * @throws Error when no Rune on any Rune Board carries that instance id.
 * @throws UnsupportedRule when the instance is found but is not a Rune.
 */
export function readyRuneById(state: GameState, instanceId: string): boolean {
  for (const player of state.players) {
    const rune = player.runeBoard.find((c) => c.instanceId === instanceId);
    if (rune === undefined) continue;
    if (rune.cardType !== "Rune") {
      throw new UnsupportedRule(
        "416.1",
        `readyRuneById supports Runes only (instance ${instanceId} is a ${rune.cardType})`,
      );
    }
    if (isReadyBlocked(rune)) return false;
    if (!rune.exhausted) return false;
    rune.exhausted = false;
    markReady(state, rune);
    return true;
  }
  throw new Error(`readyRuneById: Rune ${instanceId} not found on any Rune Board`);
}

/**
 * Ready a Legend in a Legend Zone (107.4 — the Legend Zone is part of The Board; the Legend
 * is a Game Object, 107.4.c). Same contract as `readyRuneById`:
 *  - 415.3 / 416.1: an Exhausted Legend becomes Ready → true;
 *  - 416.1.b / 415.1.c: an already-Ready Legend is a no-op → false;
 *  - 416.1.b: a statically barred Legend is a no-op → false.
 *
 * @throws Error when no Legend Zone object carries that instance id.
 * @throws UnsupportedRule when the instance is found but is not a Legend.
 */
export function readyLegendById(state: GameState, instanceId: string): boolean {
  for (const player of state.players) {
    const legend = legendZoneCardsOf(player).find((c) => c.instanceId === instanceId);
    if (legend === undefined) continue;
    if (legend.cardType !== "Legend") {
      throw new UnsupportedRule(
        "416.1",
        `readyLegendById supports Legends only (instance ${instanceId} is a ${legend.cardType})`,
      );
    }
    if (isReadyBlocked(legend)) return false;
    if (!legend.exhausted) return false;
    legend.exhausted = false;
    markReady(state, legend);
    return true;
  }
  throw new Error(`readyLegendById: Legend ${instanceId} not found in any Legend Zone`);
}

// ─── XP System (Unleashed) ───────────────────────────────────

/**
 * Add XP to a player (Hunt keyword, rule from Unleashed patch).
 * Rule: [Hunt N] = gain N XP when conquering/controlling a battlefield.
 */
export function addXpEffect(
  state: GameState,
  playerId: PlayerId,
  amount: number,
): void {
  state.players[playerId].xp += amount;
  // TURN-HISTORY — the single XP-gain site (every "gain N XP" routes here).
  recordXpGainedThisTurn(state, playerId, amount);
}

/**
 * Buffer a completed Move for the next trigger pass ("When I move", 383.1).
 * The single producer shared by Standard Moves (144) and effect Moves (355.4);
 * Recall (458.1) never calls it. `from` must be read BEFORE the unit is relocated.
 */
export function recordMove(
  state: GameState,
  unit: CardInstance,
  from: MoveRecord["from"],
  effectMove: boolean,
  effectActorId?: PlayerId,
): void {
  const to: MoveRecord["to"] =
    unit.zone === "battlefield"
      ? { zone: "battlefield", battlefieldIndex: unit.battlefieldIndex }
      : { zone: "base" };
  emitUnitMoved(state, unit, from.battlefieldIndex ?? null);
  // 323.5 / 383.3.a — snapshot the origin Battlefield's controller HERE, while
  // it is still live. The Cleanup that follows every completed action can clear
  // it (a player who no longer occupies a Battlefield loses control), and the
  // Battlefield-sourced "When a unit moves from here" ability (Back Alley Bar,
  // ogn-277-298) is walked per Battlefield controller — which by trigger-pass
  // time would already be null. Recorded only for a controlled origin
  // Battlefield, so every other Move record stays byte-identical.
  const originBfIndex = from.zone === "battlefield" ? from.battlefieldIndex : undefined;
  const fromBattlefieldControllerId =
    originBfIndex === undefined
      ? undefined
      : (state.battlefields[originBfIndex]?.controllerId ?? undefined);
  // 383.2.a — "The Nth time I move in a turn": every completed Move of an
  // Nth-time-tracked unit is counted here, the single Move producer (Standard,
  // effect Move, each Move of a swap). The ordinal is snapshotted onto the
  // record so the Condition is judged at THIS Move (383.2.c). Untracked units
  // never touch the ledger.
  let moveOrdinal: number | undefined;
  const needsOrdinal = rulesTextSources(state, unit).some(tracksNthTimeMoves);
  if ((state.trackAllUnitMoves && isUnitInstance(unit)) || needsOrdinal || getCardDefinition(unit.copiedRulesEntityId ?? unit.entityId)?.protections?.some(spec => spec.minMovesThisTurn !== undefined)) {
    const movesThisTurn = (state.movesThisTurn ??= {});
    const completed = completedMovesThisTurn(state, unit) + 1;
    movesThisTurn[unit.instanceId] = completed;
    if (needsOrdinal) moveOrdinal = completed;
  }
  // 383.3.a — the PERFORMING player (施动者), never inferred from the moved unit.
  // BB98 narrowing: ONLY an effect Move (355.4) carries the actor, and only when its
  // caller threaded it (absent ⇒ fail closed). A Standard Move (144) writes NO actor:
  // "you move an enemy unit" can never hold for it (a Standard Move moves your own
  // unit), and writing it would change the buffered record (and thus the
  // semanticStateHash whenever movedEvents is non-empty at a hash point).
  const actorPlayerId = effectMove ? effectActorId : undefined;
  (state.movedEvents ??= []).push({
    unitInstanceId: unit.instanceId,
    ...(unit.cardType === "Gear" && !isUnitInstance(unit) && { cardType: "Gear" as const }),
    controllerId: unit.controllerId,
    from,
    to,
    effectMove,
    ...(fromBattlefieldControllerId !== undefined
      ? { fromBattlefieldControllerId }
      : {}),
    ...(actorPlayerId !== undefined ? { actorPlayerId } : {}),
    ...(moveOrdinal !== undefined ? { moveOrdinal } : {}),
  });
}

export function captureMoveLocations(state: GameState, ids: readonly string[]): TargetLocationSnapshot[] {
  return ids.map(instanceId => {
    const unit = findUnit(state, instanceId);
    if (!unit) throw new Error(`Missing move participant ${instanceId}`);
    return { instanceId, origin: moveOrigin(unit), objectKey: unit.boardObjectKey ??= `chain-${state.chainItemIdCounter}` };
  });
}

export function moveParticipant(state: GameState, id: string, snapshot?: TargetLocationSnapshot): CardInstance | undefined {
  const subject = findUnit(state, id) ?? findBoardGear(state, id);
  if (subject?.cardType === "Gear" && !isUnitInstance(subject) && !isMovableDeployGear(subject)) return undefined;
  return !snapshot?.objectKey || subject?.boardObjectKey === snapshot.objectKey ? subject : undefined;
}

function isMovableDeployGear(card: CardInstance): boolean {
  return isDeployGear(card) && !card.hidden && card.attachedToInstanceId === undefined &&
    (card.zone === "base" || card.zone === "battlefield");
}

/** The unit's current board Location in {@link MoveRecord} form. */
export function moveOrigin(unit: CardInstance): TargetLocationSnapshot["origin"] {
  return unit.zone === "battlefield"
    ? { zone: "battlefield", battlefieldIndex: unit.battlefieldIndex! }
    : { zone: "base" };
}

// ─── Cost within an instruction (355.10.c.1 / 740.4.a.1) ────

/** Result of {@link payInstructionCost}. `paid: false` means NOTHING happened. */
export type InstructionCostPayment =
  | { paid: true; instanceId: string; might: number }
  | { paid: false; reason: string };

/**
 * Mech 3551 — the cost within the instruction that governs `item`.
 *
 * A triggered ability owns its cost inside the ABILITY's definition
 * (`TriggeredAbilityDefinition.instructionCost`), not the card's: the same
 * card-level `instructionCost` belongs to the card's own spell/play
 * instruction. Keyword triggers (830/831) and token-granted bodies have no
 * registered ability entry, so they read the card-level field as before.
 *
 * Single source of truth for the pause (timing.ts) and the payment
 * (this file), so the two cannot disagree about WHICH spec applies.
 */
export function instructionCostSpecForItem(item: ChainItem): InstructionCostSpec | undefined {
  const def = getCardDefinition(item.entityId);
  if (!def) return undefined;
  const isRegisteredTriggerAbility =
    item.itemType === "triggeredAbility" &&
    item.triggerGrantedAbilityId === undefined &&
    item.triggerKeyword === undefined;
  if (isRegisteredTriggerAbility) {
    return def.triggeredAbilities?.[item.triggerAbilityIndex ?? -1]?.instructionCost;
  }
  return def.instructionCost;
}

/** The card's instance if it currently sits in EITHER player's Trash (108.2). */
function findCardInAnyTrash(state: GameState, instanceId: string): CardInstance | undefined {
  for (const player of state.players) {
    const found = player.trash.find((c) => c.instanceId === instanceId);
    if (found) return found;
  }
  return undefined;
}

/**
 * Is `instanceId` a unit that may pay `spec` for `controllerId` right now?
 * Shared by enumeration, play validation and resolution so they cannot diverge.
 */
export function canPayInstructionCostWith(
  state: GameState,
  spec: InstructionCostSpec,
  controllerId: PlayerId,
  instanceId: string,
  targetInstanceIds: readonly string[],
  sourceInstanceId?: string,
): boolean {
  // 108.2 / 428.1: "a card from any trash" — either player's Trash, any type.
  // The controlling player pays it; ownership of the banished card is
  // irrelevant (the move is owner-routed, 108.6.a).
  if (spec.kind === "banishFromAnyTrash") {
    return findCardInAnyTrash(state, instanceId) !== undefined;
  }
  // "friendly unit": a Board Unit (108.3 — not the Champion Zone) the payer controls.
  const unit = findUnit(state, instanceId);
  if (!unit || unit.hidden || unit.controllerId !== controllerId) return false;
  if (spec.excludeSource && (sourceInstanceId === undefined || sourceInstanceId === instanceId)) return false;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return false;
  if (spec.distinctFromTargets && targetInstanceIds.includes(instanceId)) return false;
  return true;
}

/** Every card that could pay `spec`, in the engine's stable traversal order. */
export function instructionCostCandidates(
  state: GameState,
  spec: InstructionCostSpec,
  controllerId: PlayerId,
  targetInstanceIds: readonly string[],
  sourceInstanceId?: string,
): string[] {
  // 108.2: "any trash" enumerates BOTH trashes in player order, de-duplicated
  // by instanceId. An empty Trash yields an EMPTY candidate list — the cost is
  // simply not payable, which is an ordinary outcome, never an error.
  if (spec.kind === "banishFromAnyTrash") {
    const out: string[] = [];
    for (const player of state.players) {
      for (const card of player.trash) {
        if (out.includes(card.instanceId)) continue;
        out.push(card.instanceId);
      }
    }
    return out;
  }
  const out: string[] = [];
  // BATCH-1: "friendly unit" is a control read — the Base side is the control view.
  const pool: CardInstance[] = [...baseUnitsControlledBy(state, controllerId), ...state.battlefields.flatMap((bf) => bf.units)];
  for (const c of pool) {
    if (!isUnitInstance(c) || out.includes(c.instanceId)) continue;
    if (canPayInstructionCostWith(state, spec, controllerId, c.instanceId, targetInstanceIds, sourceInstanceId)) {
      out.push(c.instanceId);
    }
  }
  return out;
}

/**
 * Pay the resolving item's cost within the instruction (740.4.a.1: "In order
 * to get the effect, the cost must be paid"). The payer is the item's
 * controller and the unit is the one CHOSEN AT RESOLUTION (the
 * `instructionCostPayer` written by `chooseInstructionCost`); the engine never
 * picks one. Everything is validated BEFORE anything happens, so a failed
 * payment leaves no residue. The kill goes through the real death exit
 * (Kill 429 in the 2026-10-09 rules, was 428; replacement 369–370; detach
 * 436.4.b, was 436.4.b). CR 357.2.a counts a replaced death as payment.
 * The Might is read first (143.2.c) so the caller can use it ("equal to its Might").
 *
 * The caller MUST skip the dependent effect when `paid` is false.
 */
export function payInstructionCost(state: GameState, item: ChainItem): InstructionCostPayment {
  if (item.instructionKillReceipt) return { paid: true, ...item.instructionKillReceipt };
  const spec = instructionCostSpecForItem(item);
  if (!spec) {
    throw new Error(`payInstructionCost: ${item.entityId} has no instructionCost`);
  }
  const fail = (reason: string): InstructionCostPayment => {
    state.resolutionTraces.push(`instruction-cost:${item.entityId} unpaid (${reason}) — effect not executed (740.4.a.1)`);
    return { paid: false, reason };
  };
  const id = item.instructionCostPayer;
  if (id === undefined) return fail("no legal cost declared");
  if (!canPayInstructionCostWith(state, spec, item.controllerId, id, item.targetInstanceIds, item.instanceId)) {
    return fail(`${id} is no longer a legal payer`);
  }
  // 355.10.c.1 / 740.4.a.1 — "banish a card from any trash": the card leaves
  // its owner's Trash for that owner's Banishment (428.1 / 108.6.a). There is
  // no Might and no death: the payment is the zone change itself.
  if (spec.kind === "banishFromAnyTrash") {
    const card = findCardInAnyTrash(state, id);
    if (!card) return fail(`${id} is no longer in any trash`);
    moveCardToZone(state, card, "banishment", { banishSource: `instruction-cost:${item.entityId}` });
    state.resolutionTraces.push(
      `instruction-cost:${item.entityId} paid banish ${id} from trash (355.10.c.1 / 740.4.a.1 / 428.1)`,
    );
    return { paid: true, instanceId: id, might: 0 };
  }
  const unit = findUnit(state, id)!;
  const might = effectiveMight(state, unit);
  if (spec.kind === "recycleFriendlyUnit") {
    recycleEffect(state, id);
    return { paid: true, instanceId: id, might };
  }
  killBoardCard(state, unit, "effect-kill", unit.ownerId);
  item.instructionKillReceipt = { instanceId: id, might };
  state.resolutionTraces.push(`instruction-cost:${item.entityId} paid kill ${id} might=${might} (355.10.c.1 / 740.4.a.1)`);
  return { paid: true, instanceId: id, might };
}

// ─── Helpers ────────────────────────────────────────────────

export function findBoardGear(state: GameState, instanceId: string): CardInstance | undefined {
  return boardGears(state).find(gear => gear.instanceId === instanceId);
}

export function assertNotGearMove(state: GameState, instanceId: string, primitive: string): void {
  const gear = findBoardGear(state, instanceId);
  if (gear !== undefined && !isUnitInstance(gear)) {
    throw new UnsupportedRule(
      gear.entityId,
      `${primitive}: ${instanceId} is a Gear, not a Unit (unit-only Move)`,
    );
  }
}

/**
 * Find a unit by instanceId (searches base, battlefields, champion zone).
 */
export function findUnit(state: GameState, instanceId: string): CardInstance | undefined {
  // Search both players' base. Rule 148.2: Gear are not Units — the base
  // array also stores gear (gear.ts location model), so unit lookups must
  // skip non-Unit cards (targeting / move / kill paths rely on this).
  for (const player of state.players) {
    const inBase = player.base.find((u) => u.instanceId === instanceId && isUnitInstance(u));
    if (inBase) return inBase;
    if (player.championZone?.instanceId === instanceId) return player.championZone;
  }
  // Search battlefields
  for (const bf of state.battlefields) {
    // E4 step 2.5: a Battlefield card may sit in `units` or in the Battlefield's
    // Facedown Zone container (107.3.a) — kill/destroy/recall lookups go
    // through here, so both containers must answer.
    const inBf =
      bf.units.find((u) => u.instanceId === instanceId) ??
      bf.facedownCards?.find((u) => u.instanceId === instanceId);
    if (inBf) return inBf;
  }
  return undefined;
}

/**
 * Find a card by instanceId anywhere (decks, hand, trash, base, battlefields).
 */
function findUnitAnywhere(state: GameState, instanceId: string): CardInstance | undefined {
  for (const player of state.players) {
    const zones: CardInstance[][] = [
      player.hand, player.mainDeck, player.runeDeck,
      player.trash, player.banishment, player.base, player.runeBoard,
    ];
    for (const zone of zones) {
      const found = zone.find((c) => c.instanceId === instanceId);
      if (found) return found;
    }
    if (player.championZone?.instanceId === instanceId) return player.championZone;
    if (player.legendZone.instanceId === instanceId) return player.legendZone;
    // 107.4.d.1 / 174.2.b: created legends are in the Legend Zone, so a
    // target-restriction ownership check ("chooserIds") must be able to find
    // them too.
    const createdLegend = player.createdLegends
      ? legendZoneCardsOf(player).find((c) => c.instanceId === instanceId)
      : undefined;
    if (createdLegend) return createdLegend;
  }
  for (const bf of state.battlefields) {
    const found =
      bf.units.find((u) => u.instanceId === instanceId) ??
      bf.facedownCards?.find((u) => u.instanceId === instanceId);
    if (found) return found;
  }
  return undefined;
}

/**
 * Remove a unit from its current location (base or battlefield).
 */
function removeFromCurrentLocation(state: GameState, unit: CardInstance): void {
  if (unit.zone === "base") {
    // 056: Base arrays are OWNER-keyed; CONTROL is `controllerId`. A
    // controlled-but-not-owned token lives in its owner's array, so locate by
    // identity across both arrays instead of trusting the controller.
    for (const player of state.players) {
      const idx = player.base.findIndex((u) => u.instanceId === unit.instanceId);
      if (idx >= 0) {
        player.base.splice(idx, 1);
        break;
      }
    }
  } else if (unit.zone === "battlefield" && unit.battlefieldIndex !== undefined) {
    const bf = state.battlefields[unit.battlefieldIndex];
    if (bf) {
      // E4 step 2.5: `units` or the Facedown Zone container (107.3.a).
      removeFromBattlefield(bf, unit);
    }
  } else if (unit.zone === "hand") {
    const player = state.players[unit.controllerId];
    const idx = player.hand.findIndex((c) => c.instanceId === unit.instanceId);
    if (idx >= 0) player.hand.splice(idx, 1);
  } else if (unit.zone === "trash") {
    const player = state.players[unit.ownerId];
    const idx = player.trash.findIndex((c) => c.instanceId === unit.instanceId);
    if (idx >= 0) player.trash.splice(idx, 1);
  }
}

// ─── Counter / Cancel (rule 425) ──────────────────────────────

/**
 * Counter a ChainItem: negate its execution and mark it for clearing.
 *
 * Rule 426.1: Countering is the act of negating the execution of a card
 * or ability by a player.
 * Rule 426.1.a: A Countered card does nothing and is cleared from the chain.
 * Rule 425.1.a.1: Cards cleared this way are placed in the trash.
 * Rule 426.1.b: A Countered card is NOT considered "played" for triggers.
 * Rule 426.1.c: Countering does NOT refund any costs paid (including additional).
 *
 * This function is called by counter spell resolve handlers (e.g. Wind Wall,
 * Defy). It marks the target ChainItem's status as "countered" and records
 * the counter source. The actual clearing (card → trash, item removed from
 * chain) happens here for an explicit destination instruction, or in
 * resolveNewestFinalized when an ordinary countered item reaches the top.
 *
 * @param state The game state
 * @param targetChainItemId The chainItemId to counter
 * @param counterChainItemId The chainItemId of the counter spell itself
 * @param counterSourceEntityId The entity id of the counter spell
 * @param counterPlayerId The player who cast the counter
 * @param destination R85 batch28 — where the countered card is placed. Omitted
 *        keeps the card's recorded destination (Trash by default, Banishment
 *        for a Flow play). "hand" implements "Return it to its owner's hand
 *        instead of putting it in their trash" (Abandon, unl-131-219).
 * @returns true if the target was countered, false if already countered/not found
 */
export function counterChainItem(
  state: GameState,
  targetChainItemId: string,
  counterChainItemId: string,
  counterSourceEntityId: string,
  counterPlayerId: PlayerId,
  destination?: "trash" | "banishment" | "hand",
): boolean {
  const targetItem = state.chain.find((c) => c.chainItemId === targetChainItemId);
  if (!targetItem) return false;
  if (targetItem.status === "countered") return false; // already countered
  // 426.1 — "This can't be countered." A static printed modifier on the card;
  // the counter never happens (no status change, no counter record).
  if (protectedFromCounter(state, targetItem)) return false;

  // Rule 426.1: negate the execution — mark as countered.
  targetItem.status = "countered";
  targetItem.counteredBy = counterChainItemId;

  // 426.1.a: a countered item "does nothing" — including its cost within the
  // instruction. If it was paused awaiting a payer, that pause dies with it,
  // or the unanswered choice would block every action forever.
  if (state.pendingInstructionCost?.chainItemId === targetChainItemId) {
    delete state.pendingInstructionCost;
  }

  // Record the counter in the audit log for replay/event verification.
  state.chainResolutionRecords.push({
    chainItemId: targetChainItemId,
    sourceEntityId: targetItem.entityId,
    controllerId: targetItem.controllerId,
    status: "countered",
    causedByChainItemId: counterChainItemId,
    causedBySourceEntityId: counterSourceEntityId,
    causedByPlayerId: counterPlayerId,
  });

  // Typed, machine-readable counter event (counter source attribution that
  // replays and future trigger analysis can consume without parsing text).
  emitChainItemCountered(state, {
    target: targetItem,
    counteringChainItemId: counterChainItemId,
    counterSourceEntityId,
    responsiblePlayerId: counterPlayerId,
  });

  if (destination !== undefined) {
    clearExternallyCounteredItem(state, targetItem, { destination, sourceEntityId: counterSourceEntityId, sourceKey: counterChainItemId });
  }

  return true;
}

/**
 * Mystic Reversal (ogn-080-298, rules 750-755) - may THIS chain item be taken?
 *
 * Returns the first reason it cannot, or `undefined`. ONE verdict shared by the
 * card's `validateChainTarget` (play-time, so an excluded item is never offered
 * and never produces a failed game), by `gainControlOfChainItem` (resolution)
 * and by the resolve handler.
 */
export function chainItemControlTransferError(state: GameState, item: ChainItem): string | undefined {
  void state;
  if (item.itemType !== "spell") {
    return `750: chain item ${item.chainItemId} is a ${item.itemType}, not a spell`;
  }
  // Only a FINALIZED, un-resolved, un-countered item is a subject (750 / 426.1.a).
  if (item.status !== "finalized" || item.pending || item.resolved || item.awaitingInstructedChild) {
    return `750: chain item ${item.chainItemId} is "${item.status}", not an unresolved finalized spell`;
  }
  const def = getCardDefinition(item.entityId);
  if (def === undefined) return `753: ${item.entityId} has no card definition - its choices cannot be remade`;
  return undefined;
}

export type GainControlOfChainItemResult =
  | { ok: true; chainItemId: string; previousControllerId: PlayerId }
  | { ok: false; reason: string };

/**
 * Mystic Reversal - "Gain control of a spell." (rules 750-755). THE ONLY writer
 * of `ChainItem.controllerId` after creation.
 *
 * Only `controllerId` changes: the Chain POSITION, `chainItemId`,
 * `executionBindingId`, `instanceId` and the card's `ownerId` are untouched
 * (the resolved card still goes to its OWNER's Trash, 359.3.d; "you / your /
 * enemy" read `controllerId` at resolution). `originalControllerId` is written
 * once (first transfer) as an audit field.
 *
 * Refuses (no state write) when the subject is not an unresolved, un-countered
 * finalized spell inside this slice's remake scope - see
 * `chainItemControlTransferError`.
 */
export function gainControlOfChainItem(
  state: GameState,
  chainItemId: string,
  newControllerId: PlayerId,
): GainControlOfChainItemResult {
  const item = state.chain.find((c) => c.chainItemId === chainItemId);
  if (item === undefined) return { ok: false, reason: `750: chain item ${chainItemId} is not on the chain` };
  const blocker = chainItemControlTransferError(state, item);
  if (blocker !== undefined) return { ok: false, reason: blocker };
  const previousControllerId = item.controllerId;
  if (previousControllerId !== newControllerId) {
    if (item.originalControllerId === undefined) item.originalControllerId = previousControllerId;
    item.controllerId = newControllerId;
    state.resolutionTraces.push(
      `control-of-spell:${item.entityId} ${chainItemId} ${String(previousControllerId)}->${String(newControllerId)} (750)`,
    );
  }
  return { ok: true, chainItemId, previousControllerId };
}

/**
 * Mark a ChainItem as failed (closed audit seam).
 *
 * No card in the current engine subset produces a resolution FAILURE —
 * unregistered definitions throw UnsupportedCard at play time, and illegal
 * targets are rechecked/dropped inside resolve handlers rather than failing
 * the whole item. This helper exists so the ChainItemStatus "failed" value
 * and the ChainItemFailed rule event have a single, tested entry point for
 * future impossible-instruction scenarios.
 *
 * @returns true if the item was marked failed, false if not found / already
 *          in a terminal state.
 */
export function markChainItemFailed(
  state: GameState,
  targetChainItemId: string,
  reason: string,
): boolean {
  const item = state.chain.find((c) => c.chainItemId === targetChainItemId);
  if (!item) return false;
  if (item.status === "countered" || item.status === "resolved" || item.status === "failed") {
    return false;
  }
  item.status = "failed";
  state.chainResolutionRecords.push({
    chainItemId: item.chainItemId,
    sourceEntityId: item.entityId,
    controllerId: item.controllerId,
    status: "failed",
  });
  emitChainItemFailed(state, item, reason);
  return true;
}

/**
 * Copy characteristics seam (rule 206).
 *
 * The token/copy engine is intentionally NOT implemented in Phase 2A
 * (analysis/census only). This function is the declared entry point a
 * future copy effect (e.g. Reflection tokens) MUST route through; until then
 * it throws UnsupportedRule so no silent fake-copy behavior can exist.
 *
 * When implemented, it will populate ChainItem.copiedCost (and the other
 * copied characteristics) so printedOrCopiedCostOf() and friends read the
 * copy's characteristics per rule 206.
 */
export function applyCopiedCharacteristics(
  _item: ChainItem,
  _copied: { cost?: PaidCost; sourceEntityId?: string },
): never {
  throw new UnsupportedRule(
    "copy",
    "copy effects are not implemented; rule 206 copied characteristics (ChainItem.copiedCost) can only be set by a future copy engine",
  );
}

/**
 * Find a ChainItem by its chainItemId.
 */
export function findChainItem(state: GameState, chainItemId: string): ChainItem | undefined {
  return state.chain.find((c) => c.chainItemId === chainItemId);
}

/**
 * rad-183-167). Counts non-hidden friendly Units at the SAME Battlefield that
 * currently carry a [Buff] resource. Face-down cards are not Units
 * (811.1.c.1), and a Unit in the Base is not "at my battlefield".
 *
 * The [Buff] test is a local copy of `buffs.ts::hasBuff` to avoid a runtime
 * cycle (`buffs.ts` imports this module); it reads the same modifier shape
 * buffUnit writes.
 */
export function buffedFriendlyUnitsAt(unit: CardInstance, state: GameState): number {
  if (unit.zone !== "battlefield" || unit.battlefieldIndex === undefined) return 0;
  const battlefield = state.battlefields[unit.battlefieldIndex];
  if (battlefield === undefined) return 0;
  let count = 0;
  for (const other of battlefield.units) {
    if (other.hidden) continue;
    if (!isUnitInstance(other)) continue;
    if (other.controllerId !== unit.controllerId) continue;
    if ((other.modifiers ?? []).some(
      (mod) => mod.stat === "might" && mod.sourceEntityId === "buff" && mod.amount > 0,
    )) {
      count += 1;
    }
  }
  return count;
}

/**
 * Battlefield (Steadfast Outrider). "Other" excludes the source by identity.
 * Attached Gear takes its bearer's location (435.4). A Unit Gear counts once.
 */
export function otherFriendlyAtBattlefieldCount(
  unit: CardInstance,
  state: GameState,
  includeGear: boolean,
): number {
  if (unit.zone !== "battlefield" || unit.battlefieldIndex === undefined) return 0;
  const battlefield = state.battlefields[unit.battlefieldIndex];
  if (battlefield === undefined) return 0;
  const others = new Set<string>();
  for (const other of battlefield.units) {
    if (other.instanceId === unit.instanceId) continue;
    if (other.hidden) continue;
    if (isUnitInstance(other) && other.controllerId === unit.controllerId) others.add(other.instanceId);
  }
  if (includeGear) {
    for (const gear of boardGears(state, unit.controllerId)) {
      if (gear.instanceId === unit.instanceId) continue;
      const location = bearerOf(state, gear) ?? gear;
      if (location.zone === "battlefield" && location.battlefieldIndex === unit.battlefieldIndex) {
        others.add(gear.instanceId);
      }
    }
  }
  return others.size;
}


export function friendlyDeployGearAtBattlefield(unit: CardInstance, state: GameState, controllerId = unit.controllerId): boolean {
  return friendlyGearAtBattlefield(unit, state, controllerId, hasDeploy);
}

export function friendlyGearAtBattlefield(unit: CardInstance, state: GameState, controllerId = unit.controllerId, filter?: (gear: CardInstance) => boolean): boolean {
  if (unit.zone !== "battlefield" || unit.battlefieldIndex === undefined) return false;
  return boardGears(state, controllerId).some(gear => {
    if (filter && !filter(gear)) return false;
    const location = bearerOf(state, gear) ?? gear;
    return location.zone === "battlefield" && location.battlefieldIndex === unit.battlefieldIndex;
  });
}
