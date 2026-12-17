/**
 * Action validation and application.
 *
 * Implements (Core Rules 2026-07-16):
 * - Setup phase: mulligan (rule 117) + concede
 * - Any phase before game over: concede
 * - Neutral Open Main Phase (316): play Units (349/143.4), play Spells
 *   (155/159.2), Standard Move (144), end turn (316.9)
 * - Showdown Open State (341-348): Focus holder plays Action/Reaction
 *   spells (347.1) or passes Focus (347.2)
 * - Closed State / Chain (326-340): Priority holder plays Reaction spells
 *   (338.1.a.2, 159.2.b.2) or passes Priority (338.1.b); FEPR resolution
 *   (336-340) is driven by timing.ts
 *
 * Key guarantees:
 * - Illegal actions produce NO state change (original state returned).
 * - All state changes go through applyAction (the "Action Resolver").
 * - Resolution order is rule-derived (LIFO, 340.1) — never AI-chosen.
 */
import { hasEffectiveType, isFaceUpUnit, isUnitInstance, unitBaseMight } from "./unit-type.js";
import { finalizePaidTrigger, nextTriggerChoices } from "./triggers.js";
import { ACTION_ANSWER } from "./pending-registry.js";
import { canPayKillGear, canPayReturnUnit, killGearCandidates, payKillGear, returnUnitCandidates } from "./additional-cost.js";
import type {
  GameState,
  PlayPaymentReceipt,
  Action,
  ChoosePredictAction,
  ChooseHandCardAction,
  ChooseDiscardCardAction,
  ChooseTriggerCostAction,
  ChooseCounterPaymentAction,
  ChooseRuneReadyAction,
  ChooseSpellXAction,
  PendingTriggerCost,
  PlayerId,
  PlayerState,
  CardInstance,
  ActionResult,
  ValidationResult,
  GameEvent,
  ChainItem,
  ChainExitReplacement,
  RemakeChoiceSet,
  RemakeChoicesAction,
  RepeatElection,
  PlayTimeChoice,
  PlayTimeChoiceId,
  ShowOffRecord,
} from "./types.js";
import type { Rng } from "./rng.js";
import { answerTokenPlacement, fixedTokenEntersAccelerated, tokenPlacementAnswers } from "./token-placement.js";
import { proposeUnitTokenPlay, withTokenPlayChoices } from "./token-play-proposal.js";
import type { UnitTokenPlay } from "./types.js";
import { applyGearEntryState } from "./gear-entry.js";
import { markExhausted } from "./became-exhausted.js";
import { pendingDelayedTokenBattlefield, validateDelayedTokenBattlefieldChoice, applyDelayedTokenBattlefieldChoice } from "./delayed-token.js";
import { hasBuff, spendBuff } from "./buffs.js";
import { captureBoardTarget } from "./board-target.js";
import { processTurnStart, processEndTurn, resumeTurnStartIfSettled, endingPhaseOwesAnswer, endingPhaseOwesNonTriggerAnswer } from "./turn.js";
import { endDuel } from "./victory.js";
import { findBoardRune, recycleRuneToDeck, availableUniversalPower, commitRunePayment, getAvailablePower, payEnergy, payPlaySurcharge, payPower } from "./resources.js";
import { canPayCounterEnergy, clearCounterUnlessPays } from "./counter-unless-pays.js";
import { applyRuneChoice, legalRuneChoices, validateRuneChoice } from "./rune-choice.js";
import {
  applyRestrictedPrepay,
  paymentContextFor,
  peekRestrictedPrepay,
  type PaymentContext,
} from "./restricted-resources.js";
import { stateHash, mulberry32 } from "./rng.js";
import {
  applyBattlefieldReplace,
  applyBattlefieldSwapBack,
  validateBattlefieldReplace,
  validateBattlefieldSwapBack,
} from "./battlefield-replace.js";
import { executionBindingFor, lockExecutionConfiguration } from "./compiled-execution.js";
import { runCleanupTasks, stagedShowdownChoices } from "./cleanup.js";
import { isBattlefieldIndex, unitPlayEntryField } from "./battlefield-slot.js";
import { isImmuneToChooser } from "./targeting-immunity.js";
import {
  applyCombatDamageOrderAnswer,
  finishShowdownClose,
  isClosedState,
  passPriority as timingPassPriority,
  openShowdown,
  passFocus as timingPassFocus,
  resolveNewestFinalized,
} from "./timing.js";
import {
  syntheticIdsAdmittedFor,
  getCardDefinition,
  referencesBoardSelf,
  spellModeChoices,
  spellModeError,
  unsupportedCardMessage,
  withSpellMode,
  type CardDefinition,
  type CostSpec,
  type TargetSpec,
} from "./carddefs.js";
import type { TriggerTargetSpec } from "./carddefs.js";
import { refuseXSpellOffPlayCard } from "./carddefs.js";
import { additionalTargetCandidates, finishZoneDiscardPayment, payAdditionalTarget, payElectedPayers, type PlayFromZoneSource } from "./play-from-zone.js";
import { resumeInstructedParent } from "./timing.js";
import { repeatChoicesOf } from "./repeat.js";
import { stableStringify } from "./rng.js";
import { hasGrantedFlow, ordinaryPlayCards, ordinaryPlayPile, findPlayableCard, clearBanishmentVisit } from "./ordinary-play-source.js";
import { additionalCostVariants, choicesForInstructedPlay, instructedPlayFormError } from "./play-instruction.js";
import { excessFacedownField, trashExcessFacedown } from "./hidden.js";
import type { TargetRestriction, TriggerQueueEntry } from "./types.js";
import { battlefieldCostReductionFor, cardsNamedInTrash, costAfterTurnLedgerReduction, costReductionFor, markOrnnsForgeGearDiscount, ornnsForgeGearDiscountFor, reactionPlaySurcharge, withPlaySurcharge } from "./cost-modification.js";
import { activatedCostSpecHere, activatedEnergyDue } from "./primitives-prod-cm.js";
import { syndraSpellRepeatCost } from "./primitives-g1-b.js";
import { maraiSpireRepeatReduction } from "./primitives-g1-d.js"; // G1-D
import { controlsBattlefieldWithExactly, opponentControlsStunnedUnit, unitCannotMoveThisTurn, unitCannotMoveToBase } from "./battlefield-control.js";
// 355.4 Move Destinations — leaf module (shared with flow.ts; see move-destinations.ts header).
import { currentLocationOf, isValidBattlefieldChoice, legalMoveDestinationsFor, moveDestinationTuples, spellMoveDestinations, validMoveTuple, occupiedEnemyBattlefield } from "./move-destinations.js";
import { appliedMoveCostFor, canPayAppliedMoveCost, payAppliedMoveCost } from "./move-tax.js";
import { applyUnitEntryState, entryReadyPaymentDomain, immobileEntryElections, validImmobileEntry } from "./entry-ready.js";
import { isDragonIdentity, isMechIdentity } from "./unit-identity.js";
import { DRAGON_ROOST_ENTITY_ID, dragonRoostCost } from "./cards-dragon-roost.js";
import { UnsupportedRule, captureMoveLocations, applyContestedOnArrival, assertNotGearMove, findBoardGear, clearMarkedDamage, effectiveMight, isAttacker, isCombatParticipant, exhaustEffect, hasKeyword, instructionCostCandidates, instructionCostSpecForItem, moveCardToZone, recordMove, moveOrigin, removeFromBattlefield, targetRestrictionViolation } from "./effects.js";
import { canMoveBattlefieldToBattlefield, gankingBattlefieldDestinations } from "./ganking.js";
import { attachCardToUnit, armGearCopyChoice, gearCopyCandidates, boardGears, boardUnitsOrGears, findBoardCard, killGear } from "./gear.js";
import { finishTriggerKillPayment, resumeTriggerDiscardCost, selectedKillPayers, statusPayers, statusPaymentRejection, triggerKillCount, triggerKillCandidates } from "./triggers.js";
import { moveParticipant, payInstructionCost } from "./effects.js";
import { legendZoneCardsOf } from "./legend-zone.js";
import { triggerTargetCandidates } from "./trigger-target-candidates.js";
import {
  applyChooseNeekoLegend,
  hasLivePendingNeekoLegend,
  neekoLegendCandidates,
  validateChooseNeekoLegendAction,
} from "./neeko.js";
import { applyAttachedGearCopy } from "./copy.js";
import { findBoardInstance, recordNewDefenders } from "./triggers.js";
import { deployGearBaseBlocked, deployGearPlayableToBattlefield, isDeployGear } from "./deploy.js";
import { baseCardsControlledBy, baseUnitsControlledBy } from "./base-control.js";
import { applyPlayEnergyDiscounts, energySaved, playEnergyDiscounts, spellDiscountsFrom } from "./spell-discounts.js";
import { rulesTextBindings, rulesTextSources } from "./copyable-keywords.js";
import { hasSpellReactionTiming } from "./spell-timing.js";
import { consumeGearDiscounts, electedGearQuote, gearDiscountQuotes } from "./gear-discounts.js";
import { payKillUnitOrGear } from "./additional-cost.js";
import { recycleCardsToDeckBottom } from "./recycle.js";
import { trashSelector } from "./trash-target-selector.js";
import { purgeStalePredictChoice, buildChoosePredictActions, validateChoosePredictChoice, validateChoosePredictPlacement, isPendingDeckPlacement } from "./predict.js";
import { emitChainItemCreated, emitChainItemTargeted, emitRuleEvent } from "./rule-events.js";
import { createGearToken, createToken, createTokens, createUnitToken, TOKEN_CREATION_SPECS, type CreateGearTokenOptions, type CreateTokenOptions, type CreateTokensOptions, type CreateUnitTokenOptions } from "./tokens.js";
import { runTriggerPass, finalizeTrigger, triggerMoveDestinationRejection, triggerQueueOf, drainScoreTriggerEvents, assertTriggerTargetSpecsSupported, findInvalidTriggerTarget, isUpToTriggerShape, isOnePerLocationTriggerShape, triggerTargetLocationKey,triggerAbilitySpecForEntry, triggerBattlefieldChoiceRejection, triggerChoiceRejection, modalTriggerTargetChoices, triggerAvailableModes, costWithinInstructionRejection, costDiscardChoiceRejection, triggerBoardLocationsOf, isAtSourceBattlefield, validEffectCount, resumeEffectCount, remainingBuffUnitIds, buffUnitChoiceError, chooseBuffUnit, pushTriggerEvent, type PlayOriginZone, triggerTargetWithinSourceMight, triggerTargetLessMightThanSource, triggerTargetAtDifferentLocation, triggerTargetWithinEventBattlefields, playedFromFacedownTargetWithinBattlefield, emitChosenEvents, findTriggerSourceInstance, pushCardHiddenEvent, type TriggerEvent, snapshotRuneBoardsForRecycle, pushRuneRecycledEvents, pushActivationPaidEvent } from "./triggers.js";
import { deflectTaxForTargets, canPayDeflect, payDeflect } from "./deflect.js";
import { checkSelectedId, deflectableTargetIds, enumerateNonObjectCandidates, parsePlayerTarget, playerTargetId, targetKindOf } from "./target-selection.js";
import { recordEnemyChoice } from "./enemy-choice-tally.js";
import { disempowerSource } from "./empower.js";
import { canGainEmpowerStack } from "./empower-stacks.js";
import { accelerateCostForPlay, grantedAccelerateCostFor, type PlayedFromZone } from "./played-from-zone-grant.js";
import { isMighty } from "./mighty.js";
import { activatedAbilityAt, activatedAbilitiesOf, activatedAbilityReference, activationUseConditionError, battlefieldAbilitySourceOf, battlefieldAbilitySourceId, recordActivatedUse, exhaustUnitCandidates, invokeActivatedResolve, isBattlefieldGrant, referencedAbility, activatedTargetKinds, type ActivatedAbilitySpec, type ActivatedTargetKind, type BoardTargetGroup } from "./activated.js";
import { isAddReactionSpec, addReactionError, activatedBanishCostError, payActivatedBanishCost, executeAddReactions, activatedXAmountError, permanentAddReactions } from "./add-reaction.js";
import { dispatchReplacementEffects, replacementKillPayers, resolveReplacementChoice } from "./replacement.js";
import { resumeCombatAfterReplacement, resumeCombatResultIfSettled } from "./combat.js";
import type { AbilityReference, AddReactionRequest, ActivatedCostOption, TriggerSourceZone } from "./types.js";
import { stampBoardEntry } from "./board-entry.js";
import { facedownCardsAt, hideCard, hideCostIgnoredFor, hideEnergyAlternativeFor, hideSources, isFacedownCard, isHideableCard, isHiddenFromOpponent, isHiddenTargetable, validateHideCard } from "./hidden.js";
import { applyPlayFromHidden, hiddenAccelerateCost, hiddenOptionalCost, isPlayableFromHidden, playFromHiddenSupport, validatePlayFromHidden } from "./play-from-hidden.js";
import { applyPlayFromTrash, playFromTrashSupport, playFromTrashTimingError, validatePlayFromTrash } from "./play-from-trash.js";
import { ACTIVATED_DRAW_RNG_SUPPORT_NOTE, burnOutRequiresRandomRecycle, drawIntoHand } from "./burnout.js";
import {
  getAmbushReactionActions,
  getAmbushReactionWindow,
  isAmbushUnit,
  settleAmbushReactionTiming,
  settleReactionWindowTiming,
  validateAmbushReactionTiming,
} from "./ambush.js";
import {
  getReactionUnitActions,
  isReactionUnit,
  settleReactionUnitBasePlay,
  validateReactionUnitTiming,
} from "./reaction-unit.js";
import {
  getQuickDrawGearActions,
  isEquipmentGear,
  isQuickDrawGear,
  quickDrawControlledUnits,
  validateQuickDrawAttachTarget,
  validateQuickDrawGearTiming,
} from "./quick-draw.js";
import {
  FLOW_CHAIN_MARKER, applyFlowPlay,
  getFlowPlayActions,
  hasFlowCost,
  validateFlowPlay,
} from "./flow.js";
import { handChoiceCandidates, handChoiceSpecFor } from "./look-hand.js";
import { applyDamageOrderAnswer, DAMAGE_ORDER_OPTIONS, enumerateDamageOrderAnswers, validateDamageOrderAnswer } from "./damage-order.js";
import { applyDiscardChoice, beginDiscardCost, completeDiscardCost, declineDiscardCost, finishDiscardCostPick, isDiscardPauseSignal, isPendingDiscardCost, payDiscardCostFromHand, publishNamedDiscardCost, validateDiscardChoice, writeUnreplacedDiscardCost } from "./discard.js";
import { ownTurnNumberOf } from "./additional-turns.js";
import { applySequentialChoiceAnswer, pendingSequentialCandidates, validateSequentialChoiceAnswer } from "./sequential-choice.js";
import { applySplitAnswer, enumerateSplitAllocations, validateSplitAnswer } from "./split-damage.js";
import { applyRevealPlayAnswer, enumerateRevealPlayChoices, finishInstructedPayment, instructedPaymentChoices, validateRevealPlayAnswer } from "./reveal-play.js";
import { applyLookRecycleAnswer, enumerateLookRecycleAnswers, validateLookRecycleAnswer } from "./look-recycle.js";
import { applyOpponentMoveAnswer, enumerateOpponentMoveChoices, validateOpponentMoveAnswer } from "./opponent-move.js";
import { canPayAdditionalXp, canPayExhaustUnit, canPayKillUnit, canPayKillUnitOrGear, canPayReturnGear, canPaySpendBuff, killUnitCandidates, killUnitOrGearCandidates, returnGearCandidates, spendBuffCandidates, exhaustUnitCandidates as additionalCostExhaustUnitCandidates, payAdditionalEnergy, payAdditionalXp, payKillUnit, payExhaustUnit, songstressPayableUnits, songstressUnitSets, paySongstress, validateSongstressUnitSet, SONGSTRESS_ENERGY_REDUCTION, SONGSTRESS_UNIT_COUNT } from "./additional-cost.js";
import { legionConditionMet, markCardPlayed } from "./legion.js";
import { firstGearActivationDiscount, permitsPlayDestination, recordGearActivation, recordSpellEnergySpentThisTurn, turnLedgerCount } from "./turn-ledger.js";
import { additionalResourceQuotes, applyNextCardDiscount, consumeHandGearEnergyCredit, handGearEnergyCredits, keywordElection, optionalCostQuotes, electedOptionalCost, nextPlayEffects } from "./next-card-discount.js";
import { restorePayment, snapshotPayment } from "./rollback.js";
import { PendingPlayCancelled, runFinalizationTransaction } from "./transaction.js";
import { hasPayerDiscount, legalPayerSet, priceFromPayers, readyLegendPayers, usesElectedPayment } from "./additional-cost.js";
import {
  closePlayTimeWindow,
  commitPlayTimeWindow,
  enumeratePlayTimeChoices,
  openPlayTimeWindow,
  type PlayTimeDecision,
} from "./play-time-window.js";
import {
  assertShowOffSpecSupported,
  cloneShowOffRecord,
  commitShowOffAnswer,
  showOffCandidates,
  showOffHasCandidates,
  instructedShowOffElections,
  SHOW_OFF_KEYWORD,
} from "./show-off.js";
import { cardHasNamedTag, enumerateNameableTags, namedTagError, NAMEABLE_TAGS } from "./named-tag.js";
import { cardTagsOf } from "./card-tags.js";
import {
  abandonRemake,
  checkRemakeAnswer,
  enumerateRemakeChoices,
  registerChainItemTargetLegality,
  registerRemakeTargetEnumerator,
  remakeAllChoices,
} from "./remake.js";
import { assertPlayAllowed, cardPlayLockRejection, hasBattlefieldSpellProhibition } from "./play-lock.js";
import { nameableSpells, prohibitNamedSpellAtBattlefield } from "./spell-name.js";
type EngineAction = Action;

// ─── Public API ──────────────────────────────────────────────

/**
 * R63 — every ordering of the pending Backline candidates that is legal to
 * submit. 826.4.b allows any order, so the player must see all of them; the
 * list is capped at 4 candidates (24 permutations) and beyond that only the
 * reversed order is offered, so enumeration can never explode.
 */
function backlineOrderPermutations(candidates: string[]): string[][] {
  if (candidates.length <= 1) return [candidates];
  if (candidates.length > 4) return [[...candidates].reverse()];
  const out: string[][] = [];
  const walk = (prefix: string[], rest: string[]): void => {
    if (rest.length === 0) {
      out.push(prefix);
      return;
    }
    for (let i = 0; i < rest.length; i++) {
      walk([...prefix, rest[i]!], [...rest.slice(0, i), ...rest.slice(i + 1)]);
    }
  };
  walk([], candidates);
  return out;
}

/**
 * Return all legal actions for the given player in the current state.
 *
 * Discretionary Actions exist only where the player holds the relevant
 * permission (Priority 312 / Focus 313). Either player can concede until game over.
 */
export function getLegalActions(state: GameState, playerId: PlayerId): Action[] {
  return getLegalActionsWithDiagnostics(state, playerId).actions;
}

/**
 * Round 11 C2: a rejected candidate that enumeration refused to offer. Returned
 * alongside the actions only — never written to GameState, never part of replay
 * or the semantic hash.
 */
export interface LegalActionDiagnostic {
  code: "invalid-equip-cost" | "alternate-hand-price-unavailable";
  player: PlayerId;
  instanceId: string;
  reason: string;
}

/**
 * Same enumeration as {@link getLegalActions} (identical `actions`), plus a
 * side-channel listing Equip candidates rejected by the equipCostFor L-1 guard
 * (illegal projected Might / derived Energy). Ordinary "cannot afford" yields no
 * diagnostic. Pure: the state is not mutated.
 */
export function getLegalActionsWithDiagnostics(
  state: GameState,
  playerId: PlayerId,
): { actions: Action[]; diagnostics: LegalActionDiagnostic[] } {
  if (state.isGameOver) return { actions: [], diagnostics: [] };
  if (state.pendingReplacementChoice?.kind === "token-play") return replacementChoiceMenu(state, playerId);
  const pending = state.pendingPlay;
  if (pending?.kind === "hand-unit-price") {
    const card = playerId === pending.playerId && findPlayableCard(state, playerId, pending.action.instanceId);
    const actions: Action[] = card ? handUnitPriceOffers(state, card, pending.action) : [];
    const diagnostic = card && alternateHandPriceDiagnostic(state, playerId, card);
    if (playerId === pending.playerId) actions.push({ type: "cancelPendingPlay", player: playerId });
    return { actions: [...actions, { type: "concede", player: playerId }], diagnostics: diagnostic ? [diagnostic] : [] };
  }
  const window = state.playTimeWindow;
  if (window?.equipPayment) {
    const equip = window.equipPayment;
    const spec = equipSacrificeSpec(state, equip);
    const answers: EquipAnswer[] = [
      { type: "payAdditionalCost", player: playerId },
      ...(spec ? equipSacrifices(state, equip.player, spec, equip.targetUnitInstanceId) : readyEquipPayers(state, playerId))
        .map(instanceId => ({ type: "chooseAdditionalCostTarget" as const, player: playerId, instanceId })),
    ];
    const actions: Action[] = answers.filter(answer => checkEquipAnswer(state, answer).valid);
    if (spec && playerId === equip.player) actions.push({ type: "cancelPendingPlay", player: playerId });
    return { actions: [...actions, { type: "concede", player: playerId }], diagnostics: [] };
  }
  if (window?.chooseModes) {
    const card = findPlayableCard(state, playerId, window.instanceId);
    const offers = window.playerId === playerId && card ? modeBundleOffers(state, playerId, card) : [];
    if (window.grantedFlow) for (const offer of offers) offer.grantedFlow = true;
    return { actions: [...offers, { type: "concede", player: playerId }], diagnostics: [] };
  }
  const enumerated = enumerateLegalActionsWithDiagnostics(state, playerId);
  if (state.players[playerId].trash.length && state.phase === "main") {
    for (const source of controlledActivatedAbilitySources(state, playerId)) {
      for (const [abilityIndex, spec] of activatedAbilitiesOf(source, state).entries()) {
        if (!spec.costBanishFromTrash || !isAddReactionSpec(spec)) continue;
        for (const card of state.players[playerId].trash) {
          const request = { instanceId: source.instanceId, abilityIndex, costBanishInstanceIds: [card.instanceId] };
          if (addReactionError(state, playerId, request) !== null) continue;
          const funded = structuredClone(state);
          executeAddReactions(funded, playerId, [request]);
          if (funded.isGameOver) continue;
          for (const action of enumerateLegalActionsWithDiagnostics(funded, playerId).actions) {
            if (action.type === "playCard" || action.type === "activateAbility" || action.type === "equipGear") {
              enumerated.actions.push({ ...action, addReactions: [request] });
            }
          }
        }
      }
    }
  }
  if (!state.cantPlayCardsThisTurn?.[playerId] && !hasBattlefieldSpellProhibition(state, playerId)) return enumerated;
  return {
    actions: enumerated.actions.filter(action => playActionLockRejection(state, action) === undefined),
    diagnostics: enumerated.diagnostics,
  };
}

function playActionLockRejection(state: GameState, action: Action): string | undefined {
  switch (action.type) {
    case "playCard":
    case "playFromHidden":
    case "playFromTrash":
    case "flowPlay":
      return cardPlayLockRejection(state, action.player, { instanceId: action.instanceId });
    default:
      return undefined;
  }
}

function triggersAvailableForEnumeration(state: GameState) {
  // checkAction's F03 gate (line 1985) accepts only pendingPlayAnswerTypes(kind), which never includes finalizeTrigger.
  if (state.pendingPlay !== undefined || state.pendingDiscard !== undefined || state.pendingHandChoice !== undefined ||
      state.pendingInstructionCost !== undefined || state.pendingWeaponmaster !== undefined ||
      state.pendingGearCopy !== undefined || hasLivePendingNeekoLegend(state)) return [];
  return triggerQueueOf(state);
}

function enumerateLegalActionsWithDiagnostics(
  state: GameState,
  playerId: PlayerId,
): { actions: Action[]; diagnostics: LegalActionDiagnostic[] } {
  const diagnostics: LegalActionDiagnostic[] = [];
  const actions: Action[] = [];
  if (state.pendingTokenPlacement) {
    return { actions: [...tokenPlacementAnswers(state, playerId), { type: "concede", player: playerId }], diagnostics };
  }

  // Lotus L4 — 467.2.c.5: a Combat is paused on the controller's Prevent/Double order for each
  // Unit that has both. Only that controller may answer (or concede).
  const pendingCombatOrder = state.activeShowdown?.pendingCombatDamageOrder;
  if (pendingCombatOrder !== undefined) {
    for (const unit of pendingCombatOrder) {
      if (unit.chooserId !== playerId) continue;
      for (const order of DAMAGE_ORDER_OPTIONS) {
        actions.push({ type: "chooseCombatDamageOrder", player: playerId, instanceId: unit.instanceId, order });
      }
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }

  // R63 — 826.3 / 826.4.b: a Combat close-out is paused on the assigning
  // player's Backline order. That single choice is the outstanding task, so
  // enumeration offers nothing else (the Showdown is still in progress).
  const pendingBacklineOrder = state.activeShowdown?.pendingBacklineOrder;
  if (pendingBacklineOrder !== undefined) {
    const pendingBf = state.battlefields[state.activeShowdown!.battlefieldIndex];
    const side =
      pendingBf?.attackerId === playerId
        ? ("attacker" as const)
        : pendingBf?.defenderId === playerId
          ? ("defender" as const)
          : null;
    if (side !== null) {
      const candidates = pendingBacklineOrder[side];
      if (candidates !== undefined) {
        for (const order of backlineOrderPermutations(candidates)) {
          actions.push({ type: "chooseBacklineOrder", player: playerId, [side]: order });
        }
      }
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }

  // R47 — 388.2: a paused "up to N" effect is the only outstanding task.
  // R74/T3 — 372: while a replacement order is open, the ONLY legal answer is
  // chooseReplacementEffect for the recorded chooser (each candidate as its own
  // action, identified by effectId + sourceKey). Other players may only concede.
  if (state.pendingReplacementChoice) return replacementChoiceMenu(state, playerId);

  // 355.10.d — a delayed "to a SINGLE battlefield" effect suspended the Ending
  // Phase: the battlefield choice is the only outstanding task (or concede).
  const excess = excessFacedownField(state);
  if (excess) {
    if (excess.controllerId === playerId) {
      for (const card of facedownCardsAt(excess).filter(card => card.controllerId === playerId)) {
        actions.push({ type: "chooseExcessFacedown", player: playerId, instanceId: card.instanceId });
      }
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }
  const pendingDelayedBattlefield = pendingDelayedTokenBattlefield(state);
  if (pendingDelayedBattlefield !== undefined) {
    if (pendingDelayedBattlefield.controllerId === playerId) {
      for (const { index: battlefieldIndex } of state.battlefields) {
        actions.push({ type: "chooseDelayedTokenBattlefield", player: playerId, battlefieldIndex });
      }
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }

  const pendingEffectCount = state.pendingEffectCount;
  if (pendingEffectCount !== undefined) {
    if (pendingEffectCount.playerId === playerId) {
      if (pendingEffectCount.buffSelection) {
        for (const instanceId of remainingBuffUnitIds(state, pendingEffectCount)) {
          actions.push({ type: "chooseBuffUnit", player: playerId, instanceId });
        }
      } else {
        for (let count = 0; count <= pendingEffectCount.max; count++) {
          actions.push({ type: "chooseEffectCount", player: playerId, count });
        }
      }
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }

  // WP-M / 750–753: while a remake awaits its answer, only that answer (or a
  // concession) is legal — the item's choices are not settled until it arrives.
  if (state.pendingRemake !== undefined) {
    actions.push(...getRemakeChoicesActions(state, playerId));
    return { actions, diagnostics };
  }

  // R47 — a play suspended on its "exhaust a friendly unit" additional cost:
  // the answer is the outstanding task (422.3). // RULE-DELETED-IN-1.5: 待语义复核
  const pendingAdditional = state.pendingPlay;
  const pricedCard = pendingAdditional && pendingPricedUnit(state, pendingAdditional);
  if (pendingAdditional?.instructed) {
    if (pendingAdditional.playerId === playerId) {
      actions.push(...instructedPaymentChoices(state).map(choice => choice.answer));
      if (pricedCard) actions.push({ type: "cancelPendingPlay", player: playerId });
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }
  if (pendingAdditional && pricedCard) {
    if (playerId === pendingAdditional.playerId) {
      for (const election of additionalCostVariants(state, playerId, getCardDefinition(pricedCard.entityId)!)) {
        const checked = validatePlayUnitAction(state, { ...pendingAdditional.action, ...election }, pricedCard);
        if (!checked.valid) continue;
        const price = unitResourcePrice(checked.unitBase!, checked.unitAccelerate);
        if (election.additionalCostDeclined) actions.push({ type: "declineAdditionalCost", player: playerId, price });
        else if (election.additionalCostTargetIds) actions.push({ type: "payAdditionalCost", player: playerId, instanceIds: election.additionalCostTargetIds, price });
        else actions.push({ type: "chooseAdditionalCostTarget", player: playerId, instanceId: election.additionalCostTargetId!, price });
      }
      actions.push({ type: "cancelPendingPlay", player: playerId });
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }
  if (pendingAdditional?.kind === "exhaust-unit" || pendingAdditional?.kind === "pay-energy" || pendingAdditional?.kind === "pay-xp" || pendingAdditional?.kind === "kill-unit" || pendingAdditional?.kind === "kill-unit-or-gear" || pendingAdditional?.kind === "kill-gear" || pendingAdditional?.kind === "return-unit" || pendingAdditional?.kind === "return-gear" || pendingAdditional?.kind === "spend-buff" || pendingAdditional?.kind === "show-off" || pendingAdditional?.kind === "name-tag" || pendingAdditional?.kind === "songstress-exhaust") {
    // M6: a name-tag pause has no legacy additional-cost answer - only the window-native one.
    if (pendingAdditional.playerId === playerId && pendingAdditional.kind !== "name-tag") {
      if (pendingAdditional.targetPricedPayment || receiptElection(pendingAdditional)) actions.push({ type: "cancelPendingPlay", player: playerId });
      if (["exhaust-unit", "kill-unit", "kill-unit-or-gear", "kill-gear", "return-unit", "return-gear", "spend-buff"].includes(pendingAdditional.kind)) {
        for (const instanceId of physicalPayersFor(state, pendingAdditional, playerId)) {
          const answer = { type: "chooseAdditionalCostTarget" as const, player: playerId, instanceId };
          if (validateChooseAdditionalCostTargetAction(state, answer).valid) actions.push(answer);
        }
      } else if (pendingAdditional.kind === "pay-xp") {
        if (canPayAdditionalXp(state, playerId, pendingAdditionalXpAmount(state, pendingAdditional.action))) {
          actions.push({ type: "payAdditionalCost", player: playerId });
        }
      } else if (pendingAdditional.kind === "songstress-exhaust") {
        // LEGEND-23 — one multi-select answer per C(n,3) set of Ready friendly units (422.3 offers
        // only completable sets). The Legend's own exhaust rides in the same payment.
        for (const instanceIds of songstressUnitSets(songstressPayableUnits(state, playerId))) {
          actions.push({ type: "payAdditionalCost", player: playerId, instanceIds });
        }
      } else if (pendingAdditional.kind === "pay-energy") {
        for (const payment of additionalPoolQuotes(state, pendingAdditional.action)) {
          if (checkPoolElection(state, pendingAdditional.action, payment).valid) {
            actions.push({ type: "payAdditionalCost", player: playerId, ...energyElection(payment) });
          }
        }
      }

      // printed "As an additional cost to play this, …" is part of the total
      // cost (131.2/356.1) and must be paid or the play does not happen
      // (422.3); no decline exists for it. Offer the decline iff it validates,
      // so enumeration and validation cannot diverge.
      if (
        validateDeclineAdditionalCostAction(state, { type: "declineAdditionalCost", player: playerId }).valid
      ) {
        actions.push({ type: "declineAdditionalCost", player: playerId });
      }
    }
    // WP-A / 355.1 — the window-native forms of the same answers, offered in
    // parallel with the legacy ones so a 355.1-speaking policy can use them.
    if (state.playTimeWindow !== undefined && state.playTimeWindow.playerId === playerId
        && !state.playTimeWindow.committed) {
      // 422.3: a choice that cannot be completed right now is not offered.
      const payable = (c: PlayTimeChoice): boolean => {
        if (c.kind === "show-off") {
          return showOffHasCandidates(state, playerId, c.spec, {
            excludeInstanceIds: [pendingAdditional.action.instanceId],
          });
        }
        if (c.kind !== "additional-cost") return true;
        if (c.costKind === "energy") return actions.some(action => action.type === "payAdditionalCost");
        if (c.costKind === "xp") return canPayAdditionalXp(state, playerId, c.amount ?? 0);
        return true; // target-based: the candidate list below is the gate
      };
      for (const offer of enumeratePlayTimeChoices(state, playerId, payable)) {
        const choice = state.playTimeWindow.choices.find((c) => c.id === offer.choiceId);
        if (choice === undefined) continue;
        // 832.1.c / FAQ 2026-10-26 — one action per SHOWABLE object. A facedown
        // card is never in this list (showOffCandidates excludes it), so the
        // engine cannot offer an illegal show.
        if (choice.kind === "show-off") {
          if (!offer.payable) continue;
          // 354/355.1 — the paused card is still physically in hand in this
          // engine; it is already a Chain item by rule, so it never offers
          // itself as a Show Off object.
          for (const candidate of showOffCandidates(state, playerId, choice.spec, {
            excludeInstanceIds: [pendingAdditional.action.instanceId],
          })) {
            actions.push({ type: "choosePlayTimeOption", player: playerId, choiceId: offer.choiceId, instanceId: candidate.instanceId });
          }
          continue;
        }
        // 759-763.1 - one action per OFFERED tag (capped, deterministic, observation-safe:
        // see named-tag.ts). Validation accepts the whole 763.1 table; this list is only
        // the enumeration surface.
        if (choice.kind === "name-tag") {
          for (const tag of choice.gainOneOf ?? enumerateNameableTags(state, playerId)) {
            actions.push({ type: "choosePlayTimeOption", player: playerId, choiceId: offer.choiceId, namedTag: tag });
          }
          continue;
        }
        if (choice.kind === "additional-cost"
            && (choice.costKind === "exhaust-unit" || choice.costKind === "kill-unit")) {
          const candidates = choice.costKind === "kill-unit"
            ? killUnitCandidates(state, playerId)
            : additionalCostExhaustUnitCandidates(state, playerId);
          for (const instanceId of candidates) {
            actions.push({ type: "choosePlayTimeOption", player: playerId, choiceId: offer.choiceId, instanceId });
          }
          continue;
        }
        if (!offer.payable) continue;
        if (choice.kind === "additional-cost" && choice.costKind === "energy") {
          for (const answer of actions.filter(action => action.type === "payAdditionalCost")) {
            actions.push({ type: "choosePlayTimeOption", player: playerId, choiceId: offer.choiceId, ...energyElection(answer) });
          }
          continue;
        }
        actions.push({ type: "choosePlayTimeOption", player: playerId, choiceId: offer.choiceId });
      }
      for (const choice of state.playTimeWindow.choices) {
        if (choice.optional) {
          actions.push({ type: "declinePlayTimeOption", player: playerId, choiceId: choice.id });
        }
      }
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }

  // M3 audit P1-2: pending choice windows are enumerated BEFORE the trigger queue and
  // trigger-cost/play checks, mirroring validateAction (which rejects everything but the
  // matching answer while one is pending) — enumeration and validation cannot diverge.
  // R85 — per-player sequential choice (Whirlwind): only the current chooser
  // may answer — a unit, or null to decline ("may"); nothing else is legal.
  const pendingSeq = state.pendingSequentialChoice;
  if (pendingSeq !== undefined) {
    if (pendingSeq.playerId === playerId && pendingSeq.kind === "resolutionOption") {
      for (const option of pendingSeq.options) actions.push({ type: "chooseResolutionOption", player: playerId,
        chainItemId: pendingSeq.chainItemId, choiceId: pendingSeq.choiceId, option });
    } else if (pendingSeq.playerId === playerId && pendingSeq.kind === "nameSpell") {
      for (const spellName of nameableSpells) actions.push({ type: "chooseSpellName", player: playerId, chainItemId: pendingSeq.chainItemId, spellName });
    } else if (pendingSeq.playerId === playerId) {
      for (const unit of pendingSequentialCandidates(state)) {
        actions.push({ type: "chooseSequentialUnit", player: playerId, chainItemId: pendingSeq.chainItemId, instanceId: unit.instanceId });
      }
      // M3 D4: killOwn is mandatory — no null (decline) action is offered.
      // R85 LeBlanc: copyUnitThere is mandatory too (the token is already played).
      if (pendingSeq.kind === "returnUnit" || pendingSeq.kind === "transferEquipment") {
        actions.push({ type: "chooseSequentialUnit", player: playerId, chainItemId: pendingSeq.chainItemId, instanceId: null });
      }
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }

  // Lotus L3 — Prevent/Double order: only the damaged Unit's controller may answer.
  if (state.pendingDamageOrder !== undefined) {
    actions.push(...enumerateDamageOrderAnswers(state, playerId));
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }


  const pendingSplit = state.pendingSplit;
  if (pendingSplit !== undefined) {
    if (pendingSplit.playerId === playerId) {
      for (const allocation of enumerateSplitAllocations(pendingSplit.total, pendingSplit.targets)) {
        actions.push({ type: "chooseSplit", player: playerId, chainItemId: pendingSplit.chainItemId, allocation });
      }
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }

  // Void Rush (SFERRATA-20260113-15) — reveal-play: only the controller answers. Candidates
  // top-first, then "banish none"; a dangling pause (item/reveal gone) offers concede only.
  const pendingRevealPlay = state.pendingRevealPlay;
  if (pendingRevealPlay !== undefined) {
    if (pendingRevealPlay.playerId === playerId) {
      for (const choice of enumerateRevealPlayChoices(state)) {
        actions.push({
          type: "chooseRevealPlay",
          player: playerId,
          chainItemId: pendingRevealPlay.chainItemId,
          ...choice,
        });
      }
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }


  const pendingLook = state.pendingLookRecycle;
  if (pendingLook !== undefined) {
    if (pendingLook.playerId === playerId) {
      for (const answer of enumerateLookRecycleAnswers(pendingLook.looked)) {
        for (const sourceKey of pendingLook.revealWindow?.keys ?? [undefined]) actions.push({
          type: "chooseLookRecycle",
          ...(sourceKey !== undefined && { sourceKey }),
          player: playerId,
          chainItemId: pendingLook.chainItemId,
          recycle: answer.recycle,
          ...(answer.order === undefined ? {} : { order: answer.order }),
        });
      }
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }

  const pendingTriggerCost = state.pendingTriggerCost;
  if (pendingTriggerCost !== undefined) {
    if (pendingTriggerCost.playerId === playerId) {
      actions.push({ type: "chooseTriggerCost", player: playerId, chainItemId: pendingTriggerCost.chainItemId, pay: false });
      const pay: ChooseTriggerCostAction = { type: "chooseTriggerCost", player: playerId, chainItemId: pendingTriggerCost.chainItemId, pay: true };
      if (validateChooseTriggerCostAction(state, pay).valid) {
        actions.push(pay);
      }
      if (pendingTriggerCost.cost.energy || pendingTriggerCost.cost.powerAmount) {
        actions.push(...fundedActionOffers(state, pay, validateChooseTriggerCostAction));
      }
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }

  // DIANA-R2 P2 — "counter unless its controller pays": only the target spell's
  // controller answers, by paying the counter's energy or declining (426.1).
  const pendingCounter = state.pendingCounterPayment;
  if (pendingCounter !== undefined) {
    if (pendingCounter.playerId === playerId) {
      actions.push({ type: "chooseCounterPayment", player: playerId, chainItemId: pendingCounter.counterChainItemId, pay: false });
      if (canPayCounterEnergy(state, playerId, pendingCounter.energy)) {
        actions.push({ type: "chooseCounterPayment", player: playerId, chainItemId: pendingCounter.counterChainItemId, pay: true });
      }
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }

  // DIANA-R2 P3 — "ready up to N runes" (Hwei): only the item's controller answers, with
  // one of the legal 0..N subsets of exhausted runes (416.1.b). Everything else is blocked.
  const pendingRune = state.pendingRuneChoice;
  if (pendingRune !== undefined) {
    if (pendingRune.playerId === playerId) {
      for (const runeInstanceIds of legalRuneChoices(pendingRune)) {
        actions.push({ type: "chooseRuneReady", player: playerId, chainItemId: pendingRune.chainItemId, runeInstanceIds });
      }
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }
  // XCOST-REBUILD — 204.3.a: a settlement X choice is outstanding. Only its controller answers, with each
  // X the controller can pay now (0 is always a legal answer for the printed min-0 cards).
  const pendingSpellX = state.pendingSpellX;
  if (pendingSpellX !== undefined) {
    if (pendingSpellX.playerId === playerId) {
      const item = state.chain.find((c) => c.chainItemId === pendingSpellX.chainItemId);
      const max = item !== undefined ? spellXSettlementMax(state, playerId, 0) : -1;
      for (let x = 0; x <= max; x++) {
        actions.push({ type: "chooseSpellX", player: playerId, chainItemId: pendingSpellX.chainItemId, x });
      }
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }
  // P1-A1 (round 3) — 436.1.a / 437.1 / 437.2: an unanswered Predict choice
  // blocks every action except choosePredict (and concede) in validateAction.
  // The exit must precede the trigger-queue enumeration below, or a pending
  // trigger would be offered as finalizeTrigger and then refused by the
  // validator. Non-owners get concede only (buildChoosePredictActions → []).
  if (state.predictChoice !== undefined && state.predictChoice.answered !== true) {
    return { actions: [...buildChoosePredictActions(state, playerId), { type: "concede", player: playerId }], diagnostics };
  }

  const handPause = state.pendingHandChoice;
  if (handPause && handPause.revealId === undefined) {
    const item = state.chain.find(entry => entry.chainItemId === handPause.chainItemId);
    const choice = item && privateHandChoiceFor(item, handPause);
    if (choice && item && playerId === handPause.playerId) {
      const { selector, effect } = choice;
      const ids = selector.candidates(state, playerId);
      for (let count = selector.countMin; count <= Math.min(ids.length, selector.countMax); count++) {
        for (const instanceIds of combinationsOf(ids, count)) {
          const answer = { type: "chooseHandCard", player: playerId, chainItemId: item.chainItemId, instanceIds } as const;
          if (typeof effect === "function") actions.push(answer);
          else actions.push({ ...answer, placement: "top" }, { ...answer, placement: "bottom" });
        }
      }
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }

  // Rules 398-402: a Pending triggered ability must complete the steps of
  // Playing before FEPR can proceed (337.1). Only its controller may do so, and
  // it is offered before any of the ordinary action sets because it is not
  // discretionary — it is an outstanding task (333/334).
  const triggerQueue = triggersAvailableForEnumeration(state);
  const eligibleTriggers = new Set(nextTriggerChoices(state));
  const payersByTrigger = new Map<number, CardInstance[]>();
  for (let i = 0; i < triggerQueue.length; i++) {
    const entry = triggerQueue[i]!;
    if (!eligibleTriggers.has(entry) || entry.controllerId !== playerId) continue;
    const ability = triggerAbilitySpecForEntry(state, entry);
    const targetSpecs = ability?.targets ?? [];
    if (ability?.costWithinInstruction?.kind === "spendControlledStatus") {
      payersByTrigger.set(i, statusPayers(state, playerId, ability.costWithinInstruction));
    }
    const killCount = triggerKillCount(ability?.costWithinInstruction);
    if (killCount) {
      if (ability?.optional) actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i, perform: false });
      const ids = triggerKillCandidates(state, entry).map(card => card.instanceId);
      for (const targetInstanceIds of orderedPayerTuples(ids, killCount)) {
        actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i, targetInstanceIds });
      }
      continue;
    }
    // 403.1.b.1 — the same predicate validateFinalizeTriggerAction runs: an
    // unpayable cost within the instruction offers no playing action, so only
    // the "you may" decline remains. Enumeration and validation cannot diverge.
    if (costWithinInstructionRejection(state, entry) !== undefined) {
      if (ability?.optional === true) {
        actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i, perform: false });
      }
      continue;
    }
    // Round 9: the enumeration below pools BOARD candidates by default and
    // may add the trigger controller's own trash (108.2). Unsupported source
    // zones, and trash shapes this slice cannot enumerate (multi-group /
    // variable count) FAIL LOUD for EVERY shape — before the zero-target
    // branch AND before the single-target vs multi-group/variable-count
    // branch. Otherwise those shapes would either withhold the action forever
    // (permanent Pending hang) or look like an ordinary 403.4 abandon.
    // Default `undefined` / `["board"]` returns immediately: no state writes,
    // no RNG, byte-identical behaviour.
    assertTriggerTargetSpecsSupported({ targets: targetSpecs }, entry.entityId, entry.abilityIndex);

    // LOCATION choice, orthogonal to targets. Enumerated as one finalize per
    // battlefield index (never folded into targetInstanceIds), and it alone
    // keeps the ability Pending for its controller.
    // R85 — 403.2: a choose-one ability is enumerated as one finalize per
    // declared mode and legal target. Only optional abilities offer a decline.
    if (ability?.modes !== undefined) {
      if (targetSpecs.length > 0) {
        const choices = modalTriggerTargetChoices(state, entry, ability);
        for (const choice of choices) {
          actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i, ...choice });
        }
        if (!choices.length && !ability.optional) {
          actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i });
        }
      } else {
        for (const chosenMode of triggerAvailableModes(state, entry, ability)) {
          actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i, chosenMode });
        }
      }
      if (ability.optional === true) {
        actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i, perform: false });
      }
      continue;
    }
    if (ability?.requiresBattlefieldChoice === true && !isUpToTriggerShape(targetSpecs)) {
      // R85 step 2 — 355.10.d / 403.2: a battlefield choice WITH a target is
      // enumerated only for the single-target shape (one group, exactly one
      // choice). Every other combined shape still fails loud: the cartesian
      // product is not implemented for triggered abilities, and withholding it
      // silently would leave Pending entries no enumerated action can validate.
      const singleTarget =
        targetSpecs.length === 1 &&
        targetSpecs[0]!.countMin === 1 &&
        targetSpecs[0]!.countMax === 1;
      if (targetSpecs.length > 0 && !singleTarget) {
        throw new UnsupportedRule(
          "403.2",
          `triggered ability ${entry.entityId} #${entry.abilityIndex} requires BOTH targets and a battlefield choice — ` +
            `combined enumeration is only implemented for a single exact target (355.10.d)`,
        );
      }
      if (targetSpecs.length === 0) {
        for (let bf = 0; bf < state.battlefields.length; bf++) {
          if (triggerBattlefieldChoiceRejection(state, ability, bf)) continue;
          actions.push({
            type: "finalizeTrigger",
            player: playerId,
            triggerIndex: i,
            battlefieldIndex: bf,
          });
        }
        if (ability?.optional === true) {
          actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i, perform: false });
        }
        continue;
      }
      // The candidate pool is built ONCE; each candidate is then paired with
      // the battlefield(s) it is legal at. A spec that declares
      // `isValidAtBattlefield` ("… there") scopes its targets to the chosen
      // battlefield, so the pair — not the full cartesian product — is what is
      // offered (355.10.b / 355.10.d).
      const spec = targetSpecs[0]!;
      const legalTargets: string[] = [];
      let hadLegalCandidate = false;
      const specBoardLocations = triggerBoardLocationsOf(spec, entry.entityId, entry.abilityIndex);
      for (const candidate of triggerTargetCandidates(
        state,
        entry.controllerId,
        spec.sourceZones,
        specBoardLocations,
        spec.cardTypes,
      )) {
        if (isHiddenFromOpponent(state, candidate.instanceId, entry.controllerId)) continue;
        if (spec.cardTypes && !spec.cardTypes.some(type => hasEffectiveType(candidate, type))) continue;
        if (spec.excludeSource && candidate.instanceId === entry.instanceId) continue;
        // 355.9.b "another" relative to the event subject (Star Spring).
        if (spec.excludeEventSource === true && candidate.instanceId === entry.eventSourceInstanceId) continue;
        if (isImmuneToChooser(state, candidate.instanceId, entry.controllerId)) continue;
        if (!spec.isValid(state, candidate.instanceId, [], playerId, entry.reflexiveReferents)) continue;
        if (!triggerTargetWithinEventBattlefields(state, entry, spec, candidate.instanceId)) continue;
        // 811.1.d.3 — a play effect of a hidden permanent played from facedown: only options at its battlefield.
        // 811.1.d.3 — exempt when the spec explicitly restricts targeting to another location (Tideturner
        // example): a unit at the battlefield it was played to is then impossible, so any location is legal.
        if (spec.differentLocationFromSource !== true && !playedFromFacedownTargetWithinBattlefield(state, entry, candidate.instanceId)) continue;
        hadLegalCandidate = true;
        const deflectTax = deflectTaxForTargets(state, entry.controllerId, [candidate.instanceId]);
        if (deflectTax > 0 && !canPayDeflect(state.players[entry.controllerId], deflectTax)) continue;
        legalTargets.push(candidate.instanceId);
      }
      // 355.10.b / 355.10.d: with a battlefield-scoped spec a candidate is only
      // offered AT the battlefield(s) it is legal at. Without one the historical
      // cross product (every target × every battlefield) is unchanged.
      const pairsFor = (target: string): number[] => {
        const all = state.battlefields.map((_, bf) => bf).filter(bf => !triggerBattlefieldChoiceRejection(state, ability, bf));
        if (spec.isValidAtBattlefield === undefined) return all;
        return all.filter((bf) => spec.isValidAtBattlefield!(state, target, bf, entry.controllerId));
      };
      const pairCount = legalTargets.reduce((n, target) => n + pairsFor(target).length, 0);
      for (let bf = 0; bf < state.battlefields.length; bf++) {
        for (const target of legalTargets) {
          if (!pairsFor(target).includes(bf)) continue;
          actions.push({
            type: "finalizeTrigger",
            player: playerId,
            triggerIndex: i,
            targetInstanceIds: [target],
            battlefieldIndex: bf,
          });
        }
      }
      // 403.4: the same gate as the target path. A non-optional ability with no
      // offerable target is removed by a targetless finalize; that finalize
      // still carries a battlefield so it validates. An optional ability gets
      // only its decline below, never a targetless finalize.
      //
      // R85 step 2 — when the ability has NO offerable (target, battlefield)
      // pair at all, the Location choice is still a real choice the player
      // must make ("choose a battlefield") and the item still has to leave the
      // Chain. One targetless finalize per battlefield is that path: 403.4
      // removes the item instead of hanging the Pending, exactly like a
      // decline from the player's point of view. In that shape the explicit
      // 403.1 decline is not additionally offered — the targetless finalize IS
      // the "do not return" branch.
      //
      // FA4 — 403.4 / 403.4.a: this includes the case with NO legal candidate at
      // all. Zero options for a non-optional Triggered Ability on the Chain means
      // it is removed NOW; withholding the finalize would leave a Pending Item no
      // player can answer (403.4.b only forbids refusing when options exist).
      if (pairCount === 0) {
        for (let bf = 0; bf < state.battlefields.length; bf++) {
          actions.push({
            type: "finalizeTrigger",
            player: playerId,
            triggerIndex: i,
            battlefieldIndex: bf,
          });
        }
        // 403.1: a legal enemy exists but no (target, battlefield) pair is
        // offerable, so the player's real option is "do not return". The bare
        // decline is that option. It carries no battlefield (355.10.d: the
        // validator rejects a decline with a battlefield choice). Without a
        // legal candidate the per-battlefield finalizes above are the only
        // options, which is the step-1 shape.
        if (ability?.optional === true && hadLegalCandidate) {
          actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i, perform: false });
        }
        continue;
      }
      if (ability?.optional === true) {
        actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i, perform: false });
      }
      continue;
    }
    if (targetSpecs.length === 0) {
      // R85 — 403.1.b.1 / 423.1.a: a hand-discard cost is a real PLAYER choice —
      // one finalize per hand card, never an engine-picked card.
      if (ability?.costWithinInstruction?.discardHand !== undefined) {
        for (const card of state.players[playerId].hand) {
          actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i, discardInstanceId: card.instanceId });
        }
        if (ability.optional === true) {
          actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i, perform: false });
        }
        continue;
      }
      // 402 / 407.2: needs no choice — the plain finalize action (the engine
      // may also auto-finalize it; the action stays available regardless).
      actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i });
      if (ability?.optional === true) {
        actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i, perform: false });
      }
      continue;
    }
    // 383.3.a.2 / 403.1: "you may" is a real choice even when targets are
    // available. Keep the normal target-bearing actions and add an explicit
    // targetless decline action.
    if (ability?.optional === true) {
      actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i, perform: false });
    }
    // EVENT-SUBJECT BIND — a group bound to the triggering event's subject is
    // not a player choice. Offer exactly one finalize (plus the 403.1 decline
    // when optional); `finalizeTrigger` injects `eventSourceInstanceId`, or
    // removes the ability (403.4) when the subject is missing/invalid. No
    // candidate pool is enumerated, so the effect can never land on a
    // different unit.
    if (targetSpecs.length === 1 && targetSpecs[0]!.boundTo === "eventSubject") {
      actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i });
      if (ability?.optional === true) {
        actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i, perform: false });
      }
      continue;
    }
    // 355.7 — "choose a player": a single-target Player choice enumerates one
    // finalize per player (`player:<n>`), never the Game Object pools below.
    // Players carry no Deflect (809.1.c) and are never Board candidates.
    if (targetSpecs.length === 1 && targetSpecs[0]!.targetKind === "player") {
      let offeredAny = false;
      for (let p = 0; p < state.players.length; p++) {
        const playerTarget = playerTargetId(p as PlayerId);
        if (findInvalidTriggerTarget(state, entry, { targets: targetSpecs }, [playerTarget], undefined) !== undefined) continue;
        offeredAny = true;
        actions.push({
          type: "finalizeTrigger",
          player: playerId,
          triggerIndex: i,
          targetInstanceIds: [playerTarget],
        });
      }
      // 403.4: no legal player — the targetless finalize removes the ability.
      if (!offeredAny && ability?.optional !== true) {
        actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i });
      }
      continue;
    }
    // 403.2: a SINGLE-target ability (exactly one group, exactly one choice) is
    // enumerated as one action per LEGAL candidate, so the enumeration never
    // offers a target-less finalize that would resolve to a 403.4 abandon path.
    // Candidates are ALL board units (both players; the Non-Board Champion Zone is
    // excluded, 108.3) in the engine's stable traversal order (base → battlefields); the spec itself
    // applies the text's restriction ("a friendly unit", "a unit at a
    // battlefield", …). Enumerating only the controller's own units would
    // silently withhold legal choices for "a unit"/"another unit" text.
    if (
      targetSpecs.length === 1 &&
      targetSpecs[0]!.countMin === 1 &&
      targetSpecs[0]!.countMax === 1
    ) {
      const spec = targetSpecs[0]!;
      // 355.9.a / 355.10.a: the spec's source zones decide the candidate pool.
      // Default ["board"] keeps the exact pre-existing traversal (the helper
      // returns boardUnitCandidates byte-for-byte). ["trash"] adds the TRIGGER
      // CONTROLLER's own trash ("your trash", 108.2) in array order; with both
      // zones the board comes first, then the trash, de-duplicated by
      // instanceId.
      let offeredAny = false;
      const specBoardLocations = triggerBoardLocationsOf(
        spec,
        entry.entityId,
        entry.abilityIndex,
      );
      for (const candidate of triggerTargetCandidates(
        state,
        entry.controllerId,
        spec.sourceZones,
        specBoardLocations,
        spec.cardTypes,
      )) {
        // 355.9.a.3 / 106.4: never offer an opponent's hidden card as a
        // trigger target — it is a private facedown card, not a Unit.
        if (isHiddenFromOpponent(state, candidate.instanceId, entry.controllerId)) continue;
        // Printed card-type restriction ("a Unit card in your trash", …).
        if (
          spec.cardTypes &&
          !spec.cardTypes.some(type => hasEffectiveType(candidate, type))
        ) {
          continue;
        }
        // 355.9.b targeting restriction — "another" excludes the source itself.
        if (spec.excludeSource && candidate.instanceId === entry.instanceId) continue;
        // 355.9.b "another" relative to the event subject (Star Spring).
        if (spec.excludeEventSource === true && candidate.instanceId === entry.eventSourceInstanceId) continue;
        if (isImmuneToChooser(state, candidate.instanceId, entry.controllerId)) continue;
        if (!spec.isValid(state, candidate.instanceId, [], playerId, entry.reflexiveReferents)) continue;
        if (!triggerTargetWithinEventBattlefields(state, entry, spec, candidate.instanceId)) continue;
        // 811.1.d.3 — a play effect of a hidden permanent played from facedown: only options at its battlefield.
        // 811.1.d.3 — exempt for an explicit different-location spec (see the enumeration site above).
        if (spec.differentLocationFromSource !== true && !playedFromFacedownTargetWithinBattlefield(state, entry, candidate.instanceId)) continue;
        // B1b — 473.2: a "… here" target on a Battlefield-sourced Score trigger
        // is scoped to the Battlefield that Scored (the synthetic bf:<index> id);
        // a candidate at any OTHER battlefield is never offered.
        if (
          spec.scopeToSourceBattlefield === true &&
          !isAtSourceBattlefield(state, candidate.instanceId, entry.instanceId, entry.bearerInstanceId)
        ) {
          continue;
        }

        // (Noxian Demolitionist): the source's current Might caps the pool.
        if (
          spec.maxEnergyCostAtMostSourceMight === true &&
          !triggerTargetWithinSourceMight(state, entry.instanceId, candidate.instanceId)
        ) {
          continue;
        }
        // Imposing Challenger — "with less Might than me": the same predicate as the finalize validator.
        if (
          spec.mightLessThanSource === true &&
          !triggerTargetLessMightThanSource(state, entry.instanceId, candidate.instanceId)
        ) {
          continue;
        }
        // Swap Locations (Tideturner) — 355.4.a: never offer a candidate that
        // shares the source's Location (selection-phase refusal).
        if (
          spec.differentLocationFromSource === true &&
          !triggerTargetAtDifferentLocation(state, entry.instanceId, candidate.instanceId)
        ) {
          continue;
        }
        // 809.1.c: an opponent's Deflect target costs the trigger's controller
        // Universal Power; a candidate they cannot afford is not offered
        // (validate would reject it).
        const deflectTax = deflectTaxForTargets(state, entry.controllerId, [candidate.instanceId]);
        if (deflectTax > 0 && !canPayDeflect(state.players[entry.controllerId], deflectTax)) continue;
        offeredAny = true;
        const finalize = { type: "finalizeTrigger" as const, player: playerId, triggerIndex: i, targetInstanceIds: [candidate.instanceId] };
        if (ability?.costWithinInstruction?.discardHand) {
          for (const payer of state.players[playerId].hand) actions.push({ ...finalize, discardInstanceId: payer.instanceId });
        } else actions.push(finalize);
      }
      // 403.4 / 403.4.a: no legal option remains — either no candidate exists at
      // all (e.g. Pit Rookie with no other friendly unit: 355.9.a.1 + 355.9.b) or
      // every candidate was unaffordable under Deflect — so the ability is
      // removed from the Chain now. The target-less finalize is that removal; it
      // is not a counter and not a decline. With options present (offeredAny)
      // the controller must choose one (403.4.b), so it is never offered then.
      // An optional ability keeps its 403.1 decline (pushed above) instead.
      if (!offeredAny && ability?.optional !== true) {
        actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i });
      }
      continue;
    }
    // 355.13 / 403.2 — "up to N": a zero-target finalize is always legal
    // (countMin 0, 403.4 only removes below countMin); each nonempty
    // choice is a distinct combination of legal candidates in board traversal
    // order. Every combination is accepted by the SAME pure check that
    // validateFinalizeTriggerAction and finalizeTrigger run, so enumeration can
    // never offer an action validation would reject.
    if (isUpToTriggerShape(targetSpecs)) {
      const spec = targetSpecs[0]!;
      const specBoardLocations = triggerBoardLocationsOf(spec, entry.entityId, entry.abilityIndex);
      const pool: string[] = [];
      for (const candidate of triggerTargetCandidates(
        state,
        entry.controllerId,
        spec.sourceZones,
        specBoardLocations,
        spec.cardTypes,
      )) {
        if (isHiddenFromOpponent(state, candidate.instanceId, entry.controllerId)) continue;
        if (findInvalidTriggerTarget(state, entry, { targets: targetSpecs }, [candidate.instanceId], undefined) !== undefined) continue;
        pool.push(candidate.instanceId);
      }
      const combinations = Array.from({ length: Math.min(pool.length, spec.countMax) + 1 },
        (_, count) => combinationsOf(pool, count)).flat();
      const fields = ability?.requiresBattlefieldChoice
        ? state.battlefields.map(field => field.index).filter(index => !triggerBattlefieldChoiceRejection(state, ability, index))
        : [undefined];
      for (const combination of combinations) {
        const deflectTax = deflectTaxForTargets(state, entry.controllerId, combination);
        if (deflectTax > 0 && !canPayDeflect(state.players[entry.controllerId], deflectTax)) continue;
        for (const battlefieldIndex of fields) {
          if (findInvalidTriggerTarget(state, entry, { targets: targetSpecs }, combination, battlefieldIndex) !== undefined) continue;
          actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i,
            ...(combination.length > 0 && { targetInstanceIds: combination }), ...(battlefieldIndex !== undefined && { battlefieldIndex }) });
        }
      }
      continue;
    }
    // Elder Dragon — "choose up to one … at each location" (355.13 / 403.2): every
    // combination takes at most one legal candidate per Location, the empty choice
    // included. Candidates are grouped by Location in board traversal order and the
    // product is generated "none first", so the order is stable. Each combination
    // is re-checked by the same pure check validate/finalize run.
    if (isOnePerLocationTriggerShape(targetSpecs)) {
      const spec = targetSpecs[0]!;
      const specBoardLocations = triggerBoardLocationsOf(spec, entry.entityId, entry.abilityIndex);
      const byLocation = new Map<string, string[]>();
      for (const candidate of triggerTargetCandidates(
        state,
        entry.controllerId,
        spec.sourceZones,
        specBoardLocations,
        spec.cardTypes,
      )) {
        if (isHiddenFromOpponent(state, candidate.instanceId, entry.controllerId)) continue;
        if (findInvalidTriggerTarget(state, entry, { targets: targetSpecs }, [candidate.instanceId], undefined) !== undefined) continue;
        const key = triggerTargetLocationKey(state, candidate.instanceId);
        if (key === undefined) continue;
        const bucket = byLocation.get(key);
        if (bucket === undefined) byLocation.set(key, [candidate.instanceId]);
        else bucket.push(candidate.instanceId);
      }
      let combinations: string[][] = [[]];
      for (const bucket of byLocation.values()) {
        const next: string[][] = [];
        for (const base of combinations) {
          next.push(base);
          for (const id of bucket) next.push([...base, id]);
        }
        combinations = next;
      }
      for (const combination of combinations) {
        if (combination.length > 0) {
          if (findInvalidTriggerTarget(state, entry, { targets: targetSpecs }, combination, undefined) !== undefined) continue;
          const deflectTax = deflectTaxForTargets(state, entry.controllerId, combination);
          if (deflectTax > 0 && !canPayDeflect(state.players[entry.controllerId], deflectTax)) continue;
          actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i, targetInstanceIds: combination });
        } else {
          actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i });
        }
      }
      continue;
    }
    // 355.9 / 403.2 / 403.4 — exact two-target shape: exactly one group with
    // countMin === countMax === 2 ("another friendly unit and an enemy unit",
    // Beast Below sfd-132-221). Every legal unordered pair is offered, in the
    // first order the SAME pure check accepts (exactTwoLegalPairs). With no legal
    // pair a non-optional item is removed by the targetless finalize (403.4); an
    // optional one keeps the 403.1 decline that the generic path above already
    // offered (B2-4: no second decline is pushed here).
    //
    // B2-2 (fail-closed): a discard cost on this shape needs a hand-card choice
    // this slice does not enumerate (costDiscardChoiceRejection would reject any
    // pair). It is therefore NOT enumerated here — the TODO below withholds it,
    // and only the generic optional decline remains. Never offer a must-reject finalize.
    if (
      targetSpecs.length === 1 &&
      targetSpecs[0]!.countMin === 2 &&
      targetSpecs[0]!.countMax === 2 &&
      targetSpecs[0]!.targetKind !== "player" &&
      ability?.costWithinInstruction?.discardHand === undefined
    ) {
      const pairs = exactTwoLegalPairs(state, entry, targetSpecs[0]!, false);
      for (const pair of pairs) {
        actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i, targetInstanceIds: pair });
      }
      if (pairs.length === 0 && ability?.optional !== true) {
        // 403.4: no legal pair — the targetless finalize removes the item.
        actions.push({ type: "finalizeTrigger", player: playerId, triggerIndex: i });
      }
      continue;
    }
    // TODO: multi-group / variable-count trigger targeting is NOT enumerated
    // (for supported board specs). Withholding the action is preferable to
    // offering a finalize that could only abandon the ability (403.4) — a real
    // choice surface for these shapes is a follow-up. Unsupported sourceZones
    // never reach this branch: the guard above throws first.
  }

  // 355.4 — a Move Destination ability offers one finalize per LEGAL Location for its
  // chosen Unit (legalMoveDestinationsFor, the same helper validate/apply use). A
  // perform with no target would move nothing, so it is not offered; the decline is
  // already offered by the generic path above. Other actions pass through unchanged.
  const withMoveDestinations: Action[] = [];
  for (const candidate of actions) {
    if (candidate.type !== "finalizeTrigger" || candidate.perform === false) {
      withMoveDestinations.push(candidate);
      continue;
    }
    const entry = triggerQueueOf(state)[candidate.triggerIndex];
    const ability = entry?.pending === true ? triggerAbilitySpecForEntry(state, entry) : undefined;
    if (entry === undefined || ability?.requiresMoveDestination !== true) {
      withMoveDestinations.push(candidate);
      continue;
    }
    const target = candidate.targetInstanceIds?.[0];
    if (target === undefined) continue;
    for (const destination of legalMoveDestinationsFor(state, target)) {
      if (triggerMoveDestinationRejection(state, ability, [target], destination) !== undefined) continue;
      withMoveDestinations.push({ ...candidate, moveDestination: destination });
    }
  }
  const withPayments = payersByTrigger.size === 0 ? withMoveDestinations : withMoveDestinations.flatMap<Action>(candidate => {
    if (candidate.type !== "finalizeTrigger" || candidate.perform === false) return [candidate];
    const payers = payersByTrigger.get(candidate.triggerIndex);
    return payers ? payers.map(payer => ({ ...candidate, statusPayerId: payer.instanceId })) : [candidate];
  });
  actions.splice(0, actions.length, ...withPayments);

  // Round 43 Stream A — 423.1.a: a paused Discard instruction is an OUTSTANDING
  // task. While it is unanswered NO other action is legal. Only the player who
  // must discard may answer, one action per card in their OWN hand (the hand is
  // Private Information, so no Reveal is involved), plus concede.
  const pendingDiscard = state.pendingDiscard;
  if (pendingDiscard?.kind === "opponentMove" && pendingDiscard.opponentMove !== undefined) {
    // R85 — 204.3: the CHOSEN OPPONENT answers which of their Units moves. Only
    // legal units are offered; no "skip" is ever fabricated (requirement 3).
    if (pendingDiscard.playerId === playerId) {
      for (const choice of enumerateOpponentMoveChoices(
        state,
        playerId,
        pendingDiscard.opponentMove.battlefieldIndex,
      )) {
        actions.push({
          type: "chooseOpponentMove",
          player: playerId,
          chainItemId: pendingDiscard.chainItemId,
          instanceId: choice.unitInstanceId,
        });
      }
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }
  if (pendingDiscard !== undefined) {
    if (pendingDiscard.playerId === playerId) {
      for (const card of state.players[playerId].hand) {
        if (pendingDiscard.excludeInstanceIds?.includes(card.instanceId) === true) continue;
        const answer: Extract<Action, { type: "chooseDiscardCard" }> = {
          type: "chooseDiscardCard",
          player: playerId,
          chainItemId: pendingDiscard.chainItemId,
          instanceId: card.instanceId,
        };
        if (pendingDiscard.kind !== "cost" || checkDiscardPayment(state, answer).valid) actions.push(answer);
      }
      // R46 — "you may discard 1": a suspended play whose optional additional
      // cost is pending also offers the explicit decline (pay full price).
      // Offer it only when the full printed cost is payable: the play may have
      // been legal precisely because the discount was available.
      if (
        pendingDiscard.kind === "cost" &&
        pendingDiscard.optional === true &&
        state.pendingPlay !== undefined &&
        validateDeclineDiscardCostAction(state, { type: "declineDiscardCost", player: playerId }).valid
      ) {
        actions.push({ type: "declineDiscardCost", player: playerId });
      }
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }

  // Round 32 Stream D — 425.4: a paused hand choice is an OUTSTANDING task.
  // While it is unanswered NO other action is legal. Only the effect's
  // controller may answer, one action per eligible revealed card (plus the
  // impossible-instruction form when no eligible card remains).
  const pendingHandChoice = state.pendingHandChoice;
  if (pendingHandChoice !== undefined) {
    if (pendingHandChoice.playerId === playerId) {
      const item = state.chain.find((c) => c.chainItemId === pendingHandChoice.chainItemId);
      const spec = item === undefined ? undefined : handChoiceSpecFor(item);
      if (item !== undefined && spec !== undefined) {
        const candidates = handChoiceCandidates(state, pendingHandChoice, spec);
        for (const card of candidates) {
          if (spec.play) {
            for (const play of choicesForInstructedPlay(state, item, pendingHandChoice.ownerId, spec.play, card.instanceId)) {
              actions.push({ type: "chooseHandCard", player: playerId, chainItemId: item.chainItemId, instanceId: card.instanceId, play });
            }
            continue;
          }
          actions.push({
            type: "chooseHandCard",
            player: playerId,
            chainItemId: pendingHandChoice.chainItemId,
            instanceId: card.instanceId,
          });
        }
        if (candidates.length === 0 || spec.optional === true) {
          actions.push({
            type: "chooseHandCard",
            player: playerId,
            chainItemId: pendingHandChoice.chainItemId,
          });
        }
      }
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }

  // 355.10.c.1 / 740.4.a.1: a paused instruction cost is an OUTSTANDING task.
  // While it is unanswered NO other action is legal — not passPriority, not
  // another play. Only its controller may answer, one action per legal payer
  // (plus "no legal payer" when none remains legal).
  const pendingCost = state.pendingInstructionCost;
  if (pendingCost !== undefined) {
    if (pendingCost.playerId === playerId) {
      const item = state.chain.find((c) => c.chainItemId === pendingCost.chainItemId);
      // Mech 3551 — the spec belongs to the ITEM (a triggered ability carries
      // its own; every other item reads the card-level field), so enumeration
      // and resolution can never disagree about which cost is pending.
      const spec = item !== undefined ? instructionCostSpecForItem(item) : undefined;
      const live =
        item !== undefined && spec !== undefined
          ? instructionCostCandidates(state, spec, playerId, item.targetInstanceIds, item.instanceId)
          : [];
      for (const candidate of live) {
        actions.push({
          type: "chooseInstructionCost",
          player: playerId,
          chainItemId: pendingCost.chainItemId,
          instanceId: candidate,
        });
      }
      if (live.length === 0 || spec?.optional) {
        // Every candidate left: the cost is simply not paid (740.4.a.1).
        actions.push({
          type: "chooseInstructionCost",
          player: playerId,
          chainItemId: pendingCost.chainItemId,
        });
      }
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }

  // Round 16 Stream C — [Weaponmaster]: the just-played Unit's controller must
  // answer the optional equip choice before ANY other action. Declining is
  // always offered; each affordable controlled Equipment is offered with the
  // one-Universal discount already applied.
  const pendingWeaponmaster = state.pendingWeaponmaster;
  if (pendingWeaponmaster !== undefined) {
    if (pendingWeaponmaster.playerId === playerId) {
      actions.push({ type: "chooseWeaponmasterEquip", player: playerId, gearInstanceId: null });
      const unit = findUnit(state, pendingWeaponmaster.unitInstanceId);
      if (unit) {
        for (const gear of controlledEquipment(state, playerId)) {
          const def = getCardDefinition(gear.entityId);
          if (!def || !def.gear) continue;
          // Last Rites (818.1.c.3): the [Weaponmaster] choice does not carry a Recycle selection in this
          // subset, so a Gear with a Recycle component is never offered here (fail closed, not priced without it).
          if ((def.gear.equipRecycleFromTrash ?? 0) > 0) continue;
          let cost: CostSpec;
          try {
            cost = weaponmasterEquipCostFor(state, def, unit);
          } catch (e) {
            if (isInvalidEquipCostError(e)) {
              diagnostics.push({
                code: "invalid-equip-cost",
                player: playerId,
                instanceId: gear.instanceId,
                reason: `${(e as Error).message} (Weaponmaster unit ${unit.instanceId})`,
              });
              continue;
            }
            throw e;
          }
          if (!canAffordCost(state.players[playerId], cost)) continue;
          if ((def.gear.equipXp ?? 0) > 0 && !canPayAdditionalXp(state, playerId, def.gear.equipXp!)) continue; // Batch A: XP Equip cost
          const equip = { type: "chooseWeaponmasterEquip" as const, player: playerId, gearInstanceId: gear.instanceId };
          if (def.gear.equipAdditionalCost) {
            for (const costKillUnitInstanceId of equipSacrifices(state, playerId, def.gear.equipAdditionalCost, unit.instanceId)) {
              actions.push({ ...equip, costKillUnitInstanceId });
            }
          } else actions.push(equip);
        }
      }
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }

  // Shady Spectacles (ven-137-166): the attached Gear's controller must choose
  // the friendly unit the bearer copies before ANY other action.
  const pendingGearCopy = state.pendingGearCopy;
  if (pendingGearCopy !== undefined) {
    if (pendingGearCopy.playerId === playerId) {
      for (const unit of gearCopyCandidates(state, playerId, pendingGearCopy.bearerInstanceId)) {
        actions.push({ type: "chooseGearCopy", player: playerId, targetUnitInstanceId: unit.instanceId });
      }
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }

  // Neeko, Blending In (rad-167-167): the played Neeko's controller must choose its legend first.
  if (hasLivePendingNeekoLegend(state)) {
    const pending = state.pendingNeekoLegend!;
    if (pending.playerId === playerId) {
      for (const legend of neekoLegendCandidates(state, playerId)) {
        actions.push({
          type: "chooseNeekoLegend",
          player: playerId,
          neekoInstanceId: pending.neekoInstanceId,
          legendInstanceId: legend.instanceId,
        });
      }
    }
    actions.push({ type: "concede", player: playerId });
    return { actions, diagnostics };
  }

  actions.push({ type: "concede", player: playerId });

  if (state.pendingPlay !== undefined) return { actions, diagnostics };
  if (triggerQueue.some(entry => entry.pending)) return { actions, diagnostics };


  // IN ADDITION to the ordinary actions (Predict itself is a Limited Action,
  // 437.2, so nothing discretionary is added by the Predict; only the look
  // it already granted is answered here). `buildChoosePredictActions` returns
  // [] when nothing is pending for this player, so every other game is
  // byte-identical.
  actions.push(...buildChoosePredictActions(state, playerId));
  // P1-A1 — 436.1.a / 437.1 / 437.2: while a Predict choice is unanswered,
  // validateAction rejects every action except choosePredict (and concede), for
  // BOTH players. Enumeration must stop here too, or it offers actions the
  // validator refuses. Mirrors the pendingEffectCount early return above.
  if (state.predictChoice !== undefined && state.predictChoice.answered !== true) {
    return { actions, diagnostics };
  }

  if (state.phase === "setup") {
    if (playerId === state.priorityHolderId && !state.players[playerId].mulliganDone) {
      actions.push(...getMulliganActions(state.players[playerId]));
    }
    return { actions, diagnostics };
  }

  // ── Closed State (a Chain exists, rule 331.1): Step 2 Execute (338) ──
  if (isClosedState(state)) {
    if (playerId === state.priorityHolderId) {
      // 338.1.a: play a legally-timed card — only Reaction in a Closed
      // State (338.1.a.2, 159.2.b.2).
      actions.push(...getSpellPlayActions(state, playerId, "closed"));
      actions.push(...getFlowPlayActions(state, playerId));
      // 822.1.b / 813.2: an Ambush Unit played to a battlefield where this
      // player controls Units is Reaction-timed, so the Priority holder may
      // play it here. Affordability is the SAME predicate as the ordinary
      // path (unitPlayCostFor + canAffordCost); the Neutral branch never adds
      // this list, so no (card, battlefield) is offered twice.
      const ambushPlays = getAmbushReactionActions(state, playerId, (card, field) => canOfferReactionUnit(state, playerId, card, field));
      // 813.1.c.1 / 813.3.a: a Unit printing [Reaction].
      const reactionPlays = getReactionUnitActions(state, playerId,
        (card, bfIndex) => canPlayUnitToBattlefield(state, playerId, card, bfIndex),
        (card) => canOfferReactionUnit(state, playerId, card));
      // Round 41 WP-A — [Quick-Draw] Gear (printed definition; 813.1.c.1 /
      // 813.2 / 818.2). One action per controlled Unit; without one, a Base
      // play with the attach clause ignored (359.3.e). The affordability gate
      // is the SAME registered-definition/`canAffordCost` predicate as the
      // ordinary Gear path, so enumeration never disagrees with validation.
      const quickDrawPlays = affordableQuickDrawPlays(state, playerId);
      const reactionGearPlays = getPlayGearActions(state, playerId, "closed");
      const seenPlayKeys = new Set<string>();
      for (const play of [...ambushPlays, ...reactionPlays, ...quickDrawPlays, ...reactionGearPlays]) {
        const key = JSON.stringify(play);
        if (seenPlayKeys.has(key)) continue;
        seenPlayKeys.add(key);
        actions.push(...unitPlayElections(state, [play, ...reactionAccelerateElections(state, play)]));
      }
      // 338.1.b: pass Priority.
      actions.push({ type: "passPriority", player: playerId });
      // 813.1.c.2: an Activated Ability printed `[Reaction][>]` "can be
      // activated during Closed States on any player's turn". The ONE timing
      // decision inside getActivateAbilityActions filters every other ability
      // out, so the Priority holder is offered reaction-timed activations here
      // and nothing else.
      actions.push(...getActivateAbilityActions(state, playerId));
      actions.push(...getPlayFromHiddenActions(state, playerId));
    }
    return { actions, diagnostics };
  }

  // ── Showdown Open State (347): Focus holder acts ──
  if (state.activeShowdown !== null) {
    if (playerId === state.focusHolderId) {
      // 347.1: play a legally-timed card (Action or Reaction, 313.1.a).
      actions.push(...getSpellPlayActions(state, playerId, "showdownOpen"));
      const timedGearPlays = getPlayGearActions(state, playerId, "showdown");
      actions.push(...getFlowPlayActions(state, playerId));
      // 813.2 / 343.1: Reaction is legal in a Showdown too, so the Focus
      // holder gets the same Ambush Reaction entry (822.1.b).
      const ambushPlays = getAmbushReactionActions(state, playerId, (card, field) => canOfferReactionUnit(state, playerId, card, field));
      // 813.2 / 813.1.c.1: printed-[Reaction] Units.
      const reactionPlays = getReactionUnitActions(state, playerId,
        (card, bfIndex) => canPlayUnitToBattlefield(state, playerId, card, bfIndex),
        (card) => canOfferReactionUnit(state, playerId, card));
      // Round 41 WP-A — [Quick-Draw] Gear (printed definition; 813.1.c.1 /
      // 813.2 / 818.2). One action per controlled Unit; without one, a Base
      // play with the attach clause ignored (359.3.e). The affordability gate
      // is the SAME registered-definition/`canAffordCost` predicate as the
      // ordinary Gear path, so enumeration never disagrees with validation.
      const quickDrawPlays = affordableQuickDrawPlays(state, playerId);
      const seenPlayKeys = new Set<string>();
      for (const play of [...ambushPlays, ...reactionPlays, ...quickDrawPlays, ...timedGearPlays]) {
        const key = JSON.stringify(play);
        if (seenPlayKeys.has(key)) continue;
        seenPlayKeys.add(key);
        actions.push(...unitPlayElections(state, [play, ...reactionAccelerateElections(state, play)]));
      }
      // 421 / 811.1.b: Hide is a Discretionary Action available in an Open
      // State on the turn player's turn; during a Showdown only Focus acts.
      actions.push(...getHideCardActions(state, playerId));
      // 811.6: a facedown card gains Reaction the turn after it was hidden, so
      // the Focus holder may play it in a Showdown too.
      actions.push(...getPlayFromHiddenActions(state, playerId));
      // 347.1 / 813.1.b: "Play a Card or Activated Ability that is legally
      // timed." The Focus holder gets the same reaction-timed activations the
      // Closed State offers; the timing decision inside the enumerator keeps
      // every non-Reaction ability out, so this call can only ever add a
      // reaction-timed activation for the Focus holder (313.4).
      actions.push(...getActivateAbilityActions(state, playerId));
      // 347.2: pass Focus.
      actions.push({ type: "passInShowdown", player: playerId });
    }
    return { actions, diagnostics };
  }

  const staged = stagedShowdownChoices(state);
  if (staged.length) {
    if (playerId === state.turnPlayerId) {
      for (const battlefieldIndex of staged) actions.push({ type: "beginShowdown", player: playerId, battlefieldIndex });
    }
    return { actions, diagnostics };
  }

  // ── Neutral Open Main Phase (316) ──
  if (state.phase === "main") {
    if (playerId === state.turnPlayerId) {
      // 316.9: End turn
      actions.push({ type: "endTurn", player: playerId });
      // 316.5: Play units from hand (rule 349, 143.4)
      actions.push(...unitPlayElections(state, getPlayUnitActions(state, playerId, diagnostics)));
      // 155: Play spells (Neutral Open, own turn)
      actions.push(...getSpellPlayActions(state, playerId, "neutralOpen"));
      actions.push(...getFlowPlayActions(state, playerId));
      // 144: Standard Move (base ↔ battlefield)
      actions.push(...getMoveUnitActions(state, playerId));
      // Gear (149/818 MVP slice): play gear, then legal equip actions.
      actions.push(...getPlayGearActions(state, playerId));
      actions.push(...getEquipGearActions(state, playerId, diagnostics));
      // 145.2 / 377 / 381: the controller's Activated Abilities of Units on the
      // board, in the same Neutral Open Main Phase (never a Closed State, never
      // a Showdown — the block itself is already both).
      actions.push(...getActivateAbilityActions(state, playerId));
      // 421 / 811.1.b: Hide a Hidden card from hand at a battlefield you control.
      actions.push(...getHideCardActions(state, playerId));
      // 811.1.b: play a card from the Facedown Zone starting the next turn.
      actions.push(...getPlayFromHiddenActions(state, playerId));
      // 135.2.e.7.a / 727.1.b: play a Unit from Trash via [Legion][>] trash-play.
      actions.push(...getPlayFromTrashActions(state, playerId));
    }
  }

  return { actions, diagnostics };
}

/**
 * Validate an action against the current state.
 * Returns { valid: true } or { valid: false, error: "..." }.
 */
export function validateAction(state: GameState, action: Action): ValidationResult {
  const result = checkAction(state, action);
  return result.valid ? { valid: true, ...(result.spellPrice && { spellPrice: result.spellPrice }) } : result;
}

type CheckedAction = ValidationResult & { showOffRecords?: ShowOffRecord[]; quote?: SpellQuote; unitBase?: CostSpec; unitAccelerate?: CostSpec; poolPayment?: PoolPayment; instructedPayment?: PlayCardLikeAction; physicalPlay?: PlayCardLikeAction };

function receiptElection(pending: NonNullable<GameState["pendingPlay"]>): boolean {
  return pending.paymentReceipt?.length === 0 && (pending.kind === "kill-unit" || pending.kind === "return-gear");
}

function pendingPricedUnit(state: GameState, pending: NonNullable<GameState["pendingPlay"]>) {
  if (pending.kind !== "kill-unit" && pending.kind !== "spend-buff" && pending.kind !== "exhaust-legend") return undefined;
  const child = pending.instructed;
  const card = child && child.instruction.from !== "chain"
    ? state.players[child.owner][child.instruction.from].find(entry => entry.instanceId === pending.action.instanceId)
    : findPlayableCard(state, pending.playerId, pending.action.instanceId);
  return card?.cardType === "Unit" && usesElectedPayment(getCardDefinition(card.entityId)?.cost.additionalCost) ? card : undefined;
}

export function unitResourcePrice(base: CostSpec, accelerate?: CostSpec) {
  const total = accelerate ? addCosts(base, accelerate) : base;
  return { energy: total.energy, powerAmount: total.powerAmount, powerDomain: total.powerDomain,
    ...(base.surchargePower && { surchargePower: base.surchargePower }) };
}

function checkAction(state: GameState, action: Action): CheckedAction {
  if (state.isGameOver) {
    return { valid: false, error: "Game is already over" };
  }
  if (action.type === "concede") {
    return { valid: true };
  }

  const pending = state.pendingPlay;
  const pricedCard = pending && pendingPricedUnit(state, pending);
  if (state.pendingReplacementChoice?.kind === "token-play") {
    return action.type === "chooseReplacementEffect" ? validateChooseReplacementEffect(state, action)
      : { valid: false, error: "Choose a recorded replacement for the proposed token play" };
  }
  const equip = state.playTimeWindow?.equipPayment;
  if (action.type === "cancelPendingPlay") {
    const canCancelPlay = pending?.playerId === action.player && (pending.kind === "hand-unit-price" || pricedCard || pending.targetPricedPayment || receiptElection(pending));
    const canCancelEquip = equip?.player === action.player && equipSacrificeSpec(state, equip);
    return canCancelPlay || canCancelEquip ? { valid: true } : { valid: false, error: "No cancellable payment election for this player" };
  }
  if (pending?.instructed) {
    const choice = instructedPaymentChoices(state).find(choice => stableStringify(choice.answer) === stableStringify(action));
    return choice ? { valid: true, instructedPayment: choice.play } : { valid: false, error: "A legal instructed-play payment is required" };
  }

  if (pending?.kind === "hand-unit-price") {
    if (action.type !== "playCard" || !action.handUnitPrice) return { valid: false, error: "Choose the pending hand play's price" };
    const { handUnitPrice, price, ...declaration } = action;
    if (stableStringify(declaration) !== stableStringify(pending.action)) return { valid: false, error: "Price election must match the declared hand play" };
  }

  if (pending && pricedCard) {
    if (action.player !== pending.playerId) return { valid: false, error: "Only the player making the payment may answer" };
    const spec = getCardDefinition(pricedCard.entityId)!.cost.additionalCost!;
    let election: Partial<PlayCardLikeAction>;
    if (action.type === "declineAdditionalCost" && spec.optional) election = { additionalCostDeclined: true };
    else if (action.type === "chooseAdditionalCostTarget" && (spec.kind === "exhaust-legend" || (hasPayerDiscount(spec) && spec.payerDiscount === "base-cost"))) {
      election = { additionalCostPaid: true, additionalCostTargetId: action.instanceId };
    } else if (action.type === "payAdditionalCost" && action.energyCredits === undefined && hasPayerDiscount(spec) && spec.payerDiscount === "power-per-payer") {
      election = { additionalCostPaid: true, additionalCostTargetIds: action.instanceIds };
    } else return { valid: false, error: "Answer the pending physical payment election" };
    const physicalPlay = { ...pending.action, ...election };
    const checked = validatePlayUnitAction(state, physicalPlay, pricedCard);
    if (checked.valid && action.price !== undefined && stableStringify(action.price) !== stableStringify(unitResourcePrice(checked.unitBase!, checked.unitAccelerate))) {
      return { valid: false, error: "The price does not match this payment election" };
    }
    return { ...checked, physicalPlay };
  }

  if (state.pendingReplacementChoice?.discardCost) {
    return action.type === "chooseReplacementEffect" ? validateChooseReplacementEffect(state, action)
      : { valid: false, error: "Only the discard cost's replacement choice is legal during payment (372)" };
  }

  if (state.pendingHandChoice && state.pendingHandChoice.revealId === undefined) {
    return action.type === "chooseHandCard" ? validateChooseHandCardAction(state, action) :
      { valid: false, error: "Only chooseHandCard or concede is legal during a private hand choice" };
  }

  if (state.playTimeWindow?.equipPayment) return checkEquipAnswer(state, action);

  if (state.pendingTokenPlacement || action.type === "chooseTokenDestination") {
    return action.type === "chooseTokenDestination" && tokenPlacementAnswers(state, action.player).some(answer =>
      answer.chainItemId === action.chainItemId && answer.tokenOrdinal === action.tokenOrdinal && answer.destination === action.destination &&
      answer.payAccelerate === action.payAccelerate && answer.keywordEnergyCredits === action.keywordEnergyCredits)
      ? { valid: true } : { valid: false, error: "Choose a legal destination for the current token (355.2)" };
  }

  const excess = excessFacedownField(state);
  if (!state.pendingReplacementChoice && (excess || action.type === "chooseExcessFacedown")) {
    return action.type === "chooseExcessFacedown" && excess?.controllerId === action.player &&
      facedownCardsAt(excess).some(card => card.controllerId === action.player && card.instanceId === action.instanceId)
      ? { valid: true } : { valid: false, error: "The controller chooses the excess facedown card (107.3.b.2)" };
  }

  // Brynhir Thundersong (383.4.a.1, 317.2.c) — "opponents can't play cards this turn": a locked
  // player may not perform any play-a-card action. Checked before the pending-state gates so the
  // rejection is explicit regardless of what else is open.
  const lockError = playActionLockRejection(state, action);
  if (lockError !== undefined) return { valid: false, error: lockError };

  const engineAction = action as EngineAction;
  const modeWindow = state.playTimeWindow;
  if (modeWindow?.chooseModes && (action.type !== "playCard" || action.player !== modeWindow.playerId ||
    action.instanceId !== modeWindow.instanceId || action.grantedFlow !== modeWindow.grantedFlow || !action.playTimeChoices)) {
    return { valid: false, error: "The owner must finish choosing this spell's modes (355.3)" };
  }
  // 355.10.d — a delayed "to a SINGLE battlefield" effect suspended the Ending
  // Phase; nothing but its answer (or a concession) may happen meanwhile.
  const pendingDelayedBattlefield = pendingDelayedTokenBattlefield(state);
  if (pendingDelayedBattlefield !== undefined || action.type === "chooseDelayedTokenBattlefield") {
    if (action.type !== "chooseDelayedTokenBattlefield") {
      return {
        valid: false,
        error: `A delayed end-of-turn token effect is awaiting its battlefield choice — only chooseDelayedTokenBattlefield (or concede) is legal (355.10.d)`,
      };
    }
    const error = validateDelayedTokenBattlefieldChoice(state, action.player, action.battlefieldIndex);
    return error === undefined ? { valid: true } : { valid: false, error };
  }
  // R47 — 388.2: a paused "up to N" effect blocks everything but its answer.
  if (action.type === "chooseBuffUnit") {
    const error = buffUnitChoiceError(state, action.player, action.instanceId);
    return error === undefined ? { valid: true } : { valid: false, error };
  }
  if (action.type === "chooseEffectCount") {
    const error = validEffectCount(state, action.player, action.count);
    return error === undefined ? { valid: true } : { valid: false, error };
  }
  if (state.pendingEffectCount !== undefined) {
    const answer = state.pendingEffectCount.buffSelection ? "chooseBuffUnit" : "chooseEffectCount";
    return { valid: false, error: `An effect count choice is pending — only ${answer} (or concede) is legal` };
  }
  const pendingTriggerCost = state.pendingTriggerCost;
  if (pendingTriggerCost !== undefined && engineAction.type !== "chooseTriggerCost") {
    return { valid: false, error: `A triggered ability cost is pending on ${pendingTriggerCost.chainItemId}` };
  }
  if (engineAction.type === "chooseTriggerCost") {
    return validateChooseTriggerCostAction(state, engineAction);
  }
  const pendingCounter = state.pendingCounterPayment;
  if (pendingCounter !== undefined && engineAction.type !== "chooseCounterPayment") {
    return { valid: false, error: `A counter-unless-pays choice is pending on ${pendingCounter.counterChainItemId} (426.1)` };
  }
  if (engineAction.type === "chooseCounterPayment") {
    return validateChooseCounterPaymentAction(state, engineAction);
  }
  const pendingRune = state.pendingRuneChoice;
  if (pendingRune !== undefined && engineAction.type !== "chooseRuneReady") {
    return { valid: false, error: `A rune choice is pending on ${pendingRune.chainItemId} — only chooseRuneReady is legal (416.1.b)` };
  }
  if (engineAction.type === "chooseRuneReady") {
    return validateChooseRuneReadyAction(state, engineAction);
  }
  // XCOST-REBUILD — 204.3.a: while a settlement X choice is pending, only chooseSpellX (or concede) is legal.
  const pendingSpellX = state.pendingSpellX;
  if (pendingSpellX !== undefined && engineAction.type !== "chooseSpellX") {
    return { valid: false, error: `An X choice is pending on ${pendingSpellX.chainItemId} — only chooseSpellX is legal (204.3.a)` };
  }
  if (engineAction.type === "chooseSpellX") {
    return validateChooseSpellXAction(state, engineAction);
  }

  // IVERN-REPLACE-1 — Replace / Swap Back (439.3, 439.7) at a Battlefield slot.
  // Placed after the pending-choice gates above, so an open choice still wins.
  if (engineAction.type === "replaceBattlefield" || engineAction.type === "swapBackBattlefield") {
    const error = engineAction.type === "replaceBattlefield"
      ? validateBattlefieldReplace(state, engineAction)
      : validateBattlefieldSwapBack(state, engineAction);
    return error === undefined ? { valid: true } : { valid: false, error };
  }

  // R73 — 372: two or more Replacement Effects apply to one event. The event is
  // paused (neither happened nor replaced) until the controller of the affected
  // object orders them; nothing else may be attempted meanwhile.
  if (state.pendingReplacementChoice !== undefined || action.type === "chooseReplacementEffect") {
    if (action.type !== "chooseReplacementEffect") {
      return {
        valid: false,
        error: `Replacement effects compete for ${state.pendingReplacementChoice?.cardInstanceId} — only chooseReplacementEffect is legal while the order is open (372)`,
      };
    }
    return validateChooseReplacementEffect(state, action);
  }

  // 355.10.c.1 / 740.4.a.1: while a cost within the instruction awaits its
  // payer, that answer is the only outstanding task. Every other action
  // (playCard / moveUnit / equipGear / finalizeTrigger / passPriority / …) is
  // rejected here as well as in getLegalActions, so a directly submitted
  // action cannot bypass the pause and resume resolution without a payer.
  if (state.pendingInstructionCost !== undefined && action.type !== "chooseInstructionCost") {
    return {
      valid: false,
      error: `A cost within the instruction awaits its payer on chain item ${state.pendingInstructionCost.chainItemId} — only chooseInstructionCost (or concede) is legal (rule 355.10.c.1 / 740.4.a.1)`,
    };
  }

  if (state.pendingGearCopy !== undefined && action.type !== "chooseGearCopy") {
    return {
      valid: false,
      error: `An attached-Gear copy choice is pending for player ${state.pendingGearCopy.playerId} — only chooseGearCopy (or concede) is legal`,
    };
  }

  if (hasLivePendingNeekoLegend(state) && action.type !== "chooseNeekoLegend") {
    return {
      valid: false,
      error: `A Neeko legend choice is pending for player ${state.pendingNeekoLegend!.playerId} — only chooseNeekoLegend (or concede) is legal (rad-167-167)`,
    };
  }

  if (state.pendingWeaponmaster !== undefined && action.type !== "chooseWeaponmasterEquip") {
    return {
      valid: false,
      error: `A [Weaponmaster] equip choice is pending for player ${state.pendingWeaponmaster.playerId} — only chooseWeaponmasterEquip (or concede) is legal`,
    };
  }

  // Round 32 Stream D — 425.4: while a resolution is paused on a card chosen
  // from a Revealed hand, that answer is the outstanding task and nothing else
  // may be done (not even passing Priority).
  // Round 33 A follow-up: while a Predict choice is unanswered, no other
  // action may be taken — not even a Reaction in Closed State. Otherwise a
  // second Clairvoyance could overwrite the single pending slot.
  if (state.predictChoice !== undefined && state.predictChoice.answered !== true &&
      action.type !== "choosePredict") {
    // 437.1 / 437.2: Predict is a Limited Action the instruction requires to be
    // completed, so an unanswered choice also blocks endTurn (it must not be
    // silently dropped by purgeStalePredictChoice at end of turn).
    return {
      valid: false,
      error: action.type === "endTurn"
        ? "Predict choice must be answered before the turn can end or priority can pass (437.1 / 437.2)"
        // Pre-existing wording kept verbatim for every other action (asserted by round32 tests).
        : "Predict choice must be answered before priority can pass (436.1.a)", // RULE-DELETED-IN-1.5: 待语义复核
    };
  }

  if (state.pendingSequentialChoice?.kind === "nameSpell" || action.type === "chooseSpellName") {
    const pending = state.pendingSequentialChoice;
    return action.type === "chooseSpellName" && pending?.kind === "nameSpell" && pending.playerId === action.player &&
      pending.chainItemId === action.chainItemId && nameableSpells.has(action.spellName)
      ? { valid: true } : { valid: false, error: "The chooser must name a legal spell for the resolving ability (762)" };
  }
  if (state.pendingSequentialChoice !== undefined && action.type !== "chooseSequentialUnit" && action.type !== "chooseResolutionOption") {
    return {
      valid: false,
      error: `A sequential choice is pending on chain item ${state.pendingSequentialChoice.chainItemId} — only ${state.pendingSequentialChoice.kind === "resolutionOption" ? "chooseResolutionOption" : "chooseSequentialUnit"} (or concede) is legal`,
    };
  }

  if (state.pendingDamageOrder !== undefined && action.type !== "chooseDamageOrder") {
    return {
      valid: false,
      error: `A damage order is pending on chain item ${state.pendingDamageOrder.chainItemId} — only chooseDamageOrder (or concede) is legal`,
    };
  }

  if (state.activeShowdown?.pendingCombatDamageOrder !== undefined && action.type !== "chooseCombatDamageOrder") {
    return {
      valid: false,
      error: "A combat damage order is pending — only chooseCombatDamageOrder (or concede) is legal (rule 467.2.c.5)",
    };
  }

  if (state.pendingSplit !== undefined && action.type !== "chooseSplit") {
    return {
      valid: false,
      error: `A split allocation is pending on chain item ${state.pendingSplit.chainItemId} — only chooseSplit (or concede) is legal`,
    };
  }

  if (state.pendingRevealPlay !== undefined && action.type !== "chooseRevealPlay") {
    return {
      valid: false,
      error: `A reveal-play choice is pending on chain item ${state.pendingRevealPlay.chainItemId} — only chooseRevealPlay (or concede) is legal`,
    };
  }

  if (state.pendingLookRecycle !== undefined && action.type !== "chooseLookRecycle") {
    return {
      valid: false,
      error: `A look window is pending on chain item ${state.pendingLookRecycle.chainItemId} — only chooseLookRecycle (or concede) is legal`,
    };
  }

  if (state.pendingHandChoice !== undefined && action.type !== "chooseHandCard") {
    return {
      valid: false,
      error: `A hand choice is pending on chain item ${state.pendingHandChoice.chainItemId} — only chooseHandCard (or concede) is legal (425.4)`,
    };
  }

  // WP-M / 750–753: while a remake awaits its answer, that answer is the
  // outstanding task. Every other action (including passing Priority) is
  // rejected here as well as in getLegalActions, so a directly submitted
  // action cannot bypass the pause and leave the item with stale choices.
  if (state.pendingRemake !== undefined && action.type !== "remakeChoices") {
    return {
      valid: false,
      error: `New choices are pending for chain item ${state.pendingRemake.chainItemId} — only remakeChoices (or concede) is legal (750 / 753)`,
    };
  }

  // Round 43 Stream A — 423.1.a: while a card must be chosen for Discard, that
  // answer is the outstanding task (concede returned above and stays legal).
  if (
    state.pendingDiscard !== undefined &&
    !(state.pendingDiscard.kind === "opponentMove" && action.type === "chooseOpponentMove") &&
    action.type !== "chooseDiscardCard" &&
    action.type !== "declineDiscardCost"
  ) {
    return {
      valid: false,
      error: `A discard is pending on chain item ${state.pendingDiscard.chainItemId} — only chooseDiscardCard (or concede) is legal (423.1.a)`,
    };
  }

  if (state.phase === "setup") {
    return validateSetupAction(state, action);
  }

  // F03 — a play suspended on ANY of its pending costs (422.3 / 355.1 / 759-763):
  // the answer that belongs to that pending cost is the outstanding task; every
  // other public action (endTurn, another play, passing Priority, a move) and
  // every other answer is refused. One table serves every kind (see
  // pendingPlayAnswerTypes), so no kind can be left out of the gate.
  if (state.pendingPlay !== undefined && !pendingPlayAnswerTypes(state.pendingPlay.kind).has(action.type)) {
    return { valid: false, error: pendingPlayRejection(state, state.pendingPlay.kind) };
  }

  // F01 — 422.3 / 131.2: the cost RESULT fields are written by the engine when a
  // pending cost is answered (resume paths), never supplied by a public action.
  // A public play that carries one is refused before any cost is read.
  if (action.type === "playCard" || action.type === "playFromHidden" || action.type === "playFromTrash") {
    const forged = engineCostResultFieldRejection(action);
    if (forged !== null) return { valid: false, error: forged };
  }

  const staged = stagedShowdownChoices(state);
  if (staged.length || action.type === "beginShowdown") {
    return action.type === "beginShowdown" && action.player === state.turnPlayerId && staged.includes(action.battlefieldIndex)
      ? { valid: true }
      : { valid: false, error: "Only the turn player may begin an eligible staged showdown (323.11-12)" };
  }

  if (ACTION_ANSWER[action.type] === "not-answer" && !state.pendingPlay && !state.playTimeWindow &&
      state.triggerQueue?.some(entry => entry.pending)) {
    return { valid: false, error: "Pending triggered abilities must finalize before discretionary play (337.1–4)" };
  }
  switch (action.type) {
    case "endTurn":
      return validateEndTurnAction(state, action);
    case "flowPlay":
      return validateFlowPlay(state, action);
    case "playCard":
      return validatePlayCardAction(state, action);
    case "hideCard":
      return validateHideCard(state, action.player, action.instanceId, action.battlefieldIndex, action.payWithEnergy === true);
    case "playFromHidden":
      return validatePlayFromHiddenAction(state, action);
    case "playFromTrash":
      return validatePlayFromTrash(
        state, action.player, action.instanceId, action.bindingId, action.battlefieldIndex, action.payAccelerate === true, action.keywordEnergyCredits,
      );
    case "moveUnit":
      return validateMoveUnitAction(state, action);
    case "equipGear":
      return validateEquipGearAction(state, action);
    case "chooseWeaponmasterEquip":
      return validateChooseWeaponmasterEquipAction(state, action);
    case "chooseGearCopy":
      return validateChooseGearCopyAction(state, action);
    case "chooseNeekoLegend":
      return validateChooseNeekoLegendAction(state, action);
    case "choosePredict":
      return validateChoosePredictAction(state, action);
    case "chooseHandCard":
      return validateChooseHandCardAction(state, action);
    case "chooseDiscardCard":
      return checkDiscardPayment(state, action);
    case "chooseOpponentMove":
      return validateOpponentMoveAnswer(state, action);
    case "chooseSequentialUnit":
    case "chooseResolutionOption":
      return validateSequentialChoiceAnswer(state, action);
    case "chooseSplit":
      return validateSplitAnswer(state, action);
    case "chooseDamageOrder":
      return validateDamageOrderAnswer(state, action);
    case "chooseCombatDamageOrder":
      return validateCombatDamageOrderAnswer(state, action);
    case "chooseRevealPlay":
      return validateRevealPlayAnswer(state, action);
    case "chooseLookRecycle":
      return validateLookRecycleAnswer(state, action);
    case "declineDiscardCost":
      return validateDeclineDiscardCostAction(state, action);
    case "chooseAdditionalCostTarget":
      return validateChooseAdditionalCostTargetAction(state, action);
    case "declineAdditionalCost":
      return validateDeclineAdditionalCostAction(state, action);
    case "payAdditionalCost":
      return validatePayAdditionalCostAction(state, action);
    case "choosePlayTimeOption":
      return validateChoosePlayTimeOptionAction(state, action);
    case "declinePlayTimeOption":
      return validateDeclinePlayTimeOptionAction(state, action);
    case "passPriority":
      return validatePassPriorityAction(state, action);
    case "passInShowdown":
      return validatePassInShowdownAction(state, action);
    case "chooseBacklineOrder":
      return validateChooseBacklineOrderAction(state, action);
    case "chooseInstructionCost":
      return validateChooseInstructionCostAction(state, action);
    case "remakeChoices":
      return validateRemakeChoicesAction(state, action);
    case "finalizeTrigger":
      return validateFinalizeTriggerAction(state, action);
    case "activateAbility":
      return validateActivateAbilityAction(state, action);
    default:
      return {
        valid: false,
        error: `Action "${action.type}" not valid in phase "${state.phase}"`,
      };
  }
}

/**
 * Base 358.5 — stamp stable effect-event ids onto the rule events THIS action
 * appended, at the single allocation point of an action's completion.
 *
 * Called once, at the tail of `applyAction`, after the action's Tasks, Cleanup,
 * trigger pass and Ambush/turn-start settlements have all emitted. Only events
 * after `firstEventIndex` (the length of `state.ruleEvents` on entry) belong to
 * this action; ids are assigned in append order from the state high-water mark
 * `effectEventSeq`, so they are monotonic across actions and never reused.
 *
 * Nested `applyAction` calls (deck-manipulation primitives resolve through
 * `applyAction`) already stamped their own events; `effectEventId !== undefined`
 * skips them so an event is stamped exactly once, by its emitting action.
 *
 * Content, order and count of the events are untouched — only two NON_SEMANTIC
 * audit fields are added, so semanticStateHash and the event stream's meaning
 * are unchanged. `effectEventSeq` is only written when an event was actually
 * id'd, keeping key-absence for event-less games (golden replays).
 */
function allocateEffectEventIds(state: GameState, firstEventIndex: number): void {
  const events = state.ruleEvents;
  if (firstEventIndex < 0 || firstEventIndex >= events.length) return;
  let seq = state.effectEventSeq ?? 0;
  const actionSeq = state.totalActions;
  for (let i = firstEventIndex; i < events.length; i++) {
    const event = events[i]!;
    if (event.effectEventId !== undefined) continue;
    event.effectEventId = ++seq;
    event.actionSeq = actionSeq;
  }
  state.effectEventSeq = seq;
}

type ActionReceipt = Omit<GameEvent, "stateHash"> & { stateHash?: string };

function finishAction(state: GameState, firstRuleEventIndex: number, receipts: ActionReceipt[]): ActionResult {
  allocateEffectEventIds(state, firstRuleEventIndex);
  const finalHash = state.eventVocabularyVersion === 2 && receipts.length > 0 ? stateHash(state) : undefined;
  const events = receipts.map(receipt => ({ ...receipt, stateHash: finalHash ?? receipt.stateHash! }));
  return { state, events };
}

export function finishAtActionLimit(state: GameState): ActionResult {
  const firstRuleEventIndex = state.ruleEvents.length;
  endDuel(state, null, "max actions reached (deadlock prevention)");
  return finishAction(state, firstRuleEventIndex, []);
}

/**
 * Apply an action to the game state.
 *
 * If the action is invalid, returns the ORIGINAL state unchanged (same reference)
 * with an error message. If valid, returns a NEW state (deep clone with changes)
 * and any events generated.
 */
export function applyAction(state: GameState, action: Action, rng: Rng): ActionResult {
  if (state.isGameOver || state.pendingReplacementChoice?.kind === "token-play") {
    const checked = checkAction(state, action);
    if (!checked.valid) return { state, events: [], error: checked.error };
    if (state.totalActions >= state.maxActions) return applyActionWithPayments(state, action, rng);
  }
  if (action.type === "flowPlay" && action.grantedFlow) return applyAction(state, { ...action, type: "playCard" }, rng);
  return withTokenPlayChoices(state, action, rng, applyActionWithPayments);
}

function applyActionWithPayments(state: GameState, action: Action, rng: Rng): ActionResult {
  const pending = state.pendingPlay;
  const equip = state.playTimeWindow?.equipPayment;
  const weaponmaster = action.type === "chooseWeaponmasterEquip" && action.costKillUnitInstanceId !== undefined;
  if ((pending?.kind === "return-unit" && action.type === "chooseAdditionalCostTarget") ||
      (pending && (pending.kind === "hand-unit-price" || pending.targetPricedPayment || receiptElection(pending) || pendingPricedUnit(state, pending))) ||
      (equip && equipSacrificeSpec(state, equip)) || weaponmaster) {
    const result = runFinalizationTransaction(rng, () => applyActionBody(state, action, rng), failure => {
      if (!(failure instanceof PendingPlayCancelled)) throw failure;
      if (weaponmaster) return { state, cancellationReason: failure.message };
      const beforePlay = structuredClone(state);
      if (equip) closePlayTimeWindow(beforePlay);
      else if (pending) closeWindowForPlay(beforePlay, pending.action.instanceId);
      delete beforePlay.pendingPlay;
      if (!state.pendingPlay?.instructed) beforePlay.totalActions--;
      return { state: lockExecutionConfiguration(beforePlay, state.executionConfig), cancellationReason: failure.message };
    });
    if (result.cancelled && state.pendingPlay?.instructed) {
      try { resumeInstructedParent(result.state, rng); } catch (error) { if (!isDiscardPauseSignal(error)) throw error; }
    }
    return result;
  }
  return applyActionBody(state, action, rng);
}

function applyActionBody(state: GameState, action: Action, rng: Rng): ActionResult {
  const validation = checkAction(state, action);
  if (!validation.valid) {
    // 422.3: a required additional cost with no legal payer keeps the
    // historical fail-loud throw (validate reports the same message).
    if (validation.error !== undefined && validation.error === requiredAdditionalCostRejection(state, action)) {
      throw new Error(validation.error);
    }
    // Round 11 C3: an illegal trigger TARGET stays fail-loud at apply (355.9 /
    // 403.2 — finalizeTrigger's historical throw). validateAction reports the
    // same reason as a plain rejection; applyAction keeps its throwing contract.
    if (action.type === "finalizeTrigger" && validation.error === finalizeTargetRejection(state, action)) {
      throw new Error(validation.error);
    }
    return { state, events: [], error: validation.error };
  }

  // Base 358.5: everything appended to state.ruleEvents from here on belongs
  // to THIS action (nested applyAction calls stamp their own events first and
  // are skipped by the id check).
  const firstRuleEventIndex = state.ruleEvents.length;

  // LEGEND-19 — Rune Board snapshot for the `runeRecycled` diff (null unless a consumer exists).
  const runeBoardsBeforeAction = snapshotRuneBoardsForRecycle(state);

  // Flow owns its alternate cost payment and ChainItem finalization. Reuse
  // that entry helper, then run the same Cleanup / trigger / turn-resumption
  // tail as every other completed action below.
  const flowPlayResult = action.type === "flowPlay"
    ? applyFlowPlay(state, action, rng)
    : undefined;
  if (flowPlayResult?.error) return flowPlayResult;

  // Deep clone — never mutate the input state. applyFlowPlay has already
  // cloned, locked configuration and incremented totalActions for this action.
  let newState: GameState;
  let events: ActionReceipt[];
  if (flowPlayResult) {
    newState = flowPlayResult.state;
    events = [...flowPlayResult.events];
    if (newState.totalActions > newState.maxActions) return flowPlayResult;
  } else {
    newState = structuredClone(state);
    lockExecutionConfiguration(newState, state.executionConfig);
    newState.totalActions++;

    // Deadlock prevention
    if (newState.totalActions > newState.maxActions && action.type !== "concede") {
      return finishAtActionLimit(newState);
    }
    events = [];
  }

  const capturedEvents = newState.recordEvents === false ? undefined : events;
  const combat = newState.activeShowdown;
  const defendingField = combat?.combat ? newState.battlefields[combat.battlefieldIndex] : undefined;
  if (defendingField && defendingField.defenderId !== null && !defendingField.defenderObjectKeys) {
    recordNewDefenders(newState, defendingField, defendingField.defenderId);
  }

  /** Round 26 Stream A: set when a Unit play used the [Ambush] Reaction entry. */
  let ambushReactionPlay = false;
  let paymentReceipt = newState.pendingPlay?.paymentReceipt;
  /**
   * A2-FIX — set when a Gear was played from the Facedown Zone. 811.1.c.3 makes
   * that play open a Chain; 337.2 lets a Gear resolve at once after Finalize, so
   * it never lingers in `state.chain`, but 347.1.a-b still hand Focus on.
   */
  let hiddenGearPlayEvents: TriggerEvent[] | undefined;
  /** A2-FIX2 — the hidden Gear play found an empty Chain, i.e. it is the card that opens this Chain. */
  let gearOpenedChain = false;
  /**
   * R46 — a play suspended on its discard additional cost resumes inside the
   * answering action. The post-action trigger pass must read the RESUMED play
   * (not the chooseDiscardCard/decline action) so Zed's "when you play me"
   * Play Effect is produced exactly once (383.4.a.2).
   */
  let resumedPlayAction: Action | undefined;
  const resumeDiscardPlay = (checked: CheckedAction) => {
    if (newState.pendingDiscard || !newState.pendingPlay) return;
    const resumed = checked.quote?.action ?? { ...newState.pendingPlay.action, discardCostPaid: true, discardCostDeclined: false };
    const origin = newState.pendingPlay.spellOrigin;
    delete newState.pendingPlay;
    if (origin) {
      const card = instructedSpellCard(newState, origin, resumed.instanceId)!;
      applyPlaySpell(newState, resumed, card, checked.quote, origin, paymentReceipt);
      return;
    }
    resumedPlayAction = resumed;
    if (applyPlayCard(newState, resumed, rng, checked, paymentReceipt)) ambushReactionPlay = true;
  };

  const engineAction = action as EngineAction;
  if (action.type === "cancelPendingPlay") throw new PendingPlayCancelled("Player cancelled the pending play before payment");
  if (validation.physicalPlay) {
    delete newState.pendingPlay;
    resumedPlayAction = validation.physicalPlay;
    ambushReactionPlay = applyPlayCard(newState, validation.physicalPlay, rng, validation, paymentReceipt);
    capturedEvents?.push(makeEvent(newState, action, `Player ${action.player} completed play of ${validation.physicalPlay.instanceId}`));
  } else if (validation.instructedPayment) {
    finishInstructedPayment(newState, validation.instructedPayment);
    capturedEvents?.push(makeEvent(newState, action, `Player ${action.player} completed the instructed play`));
  } else if (newState.playTimeWindow?.equipPayment && (action.type === "payAdditionalCost" || action.type === "chooseAdditionalCostTarget")) {
    const equip = newState.playTimeWindow.equipPayment;
    closePlayTimeWindow(newState);
    applyEquipGear(newState, equip, action);
    resumedPlayAction = equip;
    capturedEvents?.push(makeEvent(newState, action, `Player ${action.player} paid to equip ${equip.instanceId}`));
  } else if (engineAction.type === "chooseDelayedTokenBattlefield") {
    // 355.10.d: write the chosen battlefield onto the parked record, then
    // resume the suspended Ending Phase. The tokens are created by the
    // resolver (not here), so they can never be created twice.
    const record = applyDelayedTokenBattlefieldChoice(
      newState,
      engineAction.player,
      engineAction.battlefieldIndex,
    );
    capturedEvents?.push(
      makeEvent(
        newState,
        action,
        `Player ${action.player} chose battlefield ${engineAction.battlefieldIndex} for ${record.specId} x${record.count} at end of turn (355.10.d)`,
      ),
    );
    applyEndTurn(newState, { player: newState.turnPlayerId }, rng, true);
  } else if (engineAction.type === "chooseEffectCount") {
    const buffSpend = newState.pendingEffectCount?.effectId === "spend-buffs-channel";
    const reflexive = newState.pendingEffectCount?.reflexive;
    const applied = resumeEffectCount(newState, engineAction.count, rng);
    const detail = reflexive ? `${applied ? "accepted" : "declined"} the reflexive ability`
      : buffSpend ? `chose to spend ${engineAction.count} buffs` : `chose ${engineAction.count} of up to N; readied ${applied}`;
    capturedEvents?.push(makeEvent(newState, action, `Player ${action.player} ${detail}`));
    // Batch K — 317.1: the choice was owed by an end-of-turn trigger (Sona
    // Harmonious). The Ending Phase stayed suspended; resume its Chain drain
    // (without re-running the endOfTurn trigger pass) and hand the turn over.
    if (newState.phase === "ending" && !newState.isGameOver && !endingPhaseOwesAnswer(newState)) {
      applyEndTurn(newState, { player: newState.turnPlayerId }, rng, false, true);
    }
  } else if (engineAction.type === "chooseBuffUnit") {
    chooseBuffUnit(newState, engineAction.instanceId);
    capturedEvents?.push(makeEvent(newState, action, `Player ${action.player} chose the buff on ${engineAction.instanceId}`));
  } else if (engineAction.type === "chooseTriggerCost") {
    applyChooseTriggerCost(newState, engineAction, rng);
    capturedEvents?.push(makeEvent(newState, action, `Player ${action.player} ${engineAction.pay ? "paid" : "declined"} a triggered ability cost`));
  } else if (engineAction.type === "chooseRuneReady") {
    applyChooseRuneReady(newState, engineAction, rng);
    capturedEvents?.push(makeEvent(newState, action, `Player ${action.player} readied up to ${String(engineAction.runeInstanceIds.length)} chosen rune(s) (416.2)`));
  } else if (engineAction.type === "chooseSpellX") {
    applyChooseSpellX(newState, engineAction, rng);
    capturedEvents?.push(makeEvent(newState, action, `Player ${action.player} chose X = ${String(engineAction.x)} and paid it at settlement (204.3.a)`));
  } else if (engineAction.type === "chooseCounterPayment") {
    applyChooseCounterPayment(newState, engineAction, rng);
    capturedEvents?.push(makeEvent(newState, action, `Player ${action.player} ${engineAction.pay ? "paid" : "declined"} the counter's unless cost (426.1)`));
  } else if (engineAction.type === "replaceBattlefield") {
    // IVERN-REPLACE-1 (439.3): the slot's card is Replaced by a Battlefield token; nothing is created elsewhere.
    const { replacedEntityId, tokenEntityId } = applyBattlefieldReplace(newState, engineAction);
    capturedEvents?.push(makeEvent(
      newState,
      action,
      `Player ${action.player} replaced Battlefield ${String(engineAction.battlefieldIndex)} ${replacedEntityId} with ${tokenEntityId} (439.3)`,
    ));
  } else if (engineAction.type === "swapBackBattlefield") {
    // IVERN-REPLACE-1 (439.7): the Replace token stops existing; the chosen replaced card returns to the slot.
    const { restoredEntityId, stoppedEntityIds } = applyBattlefieldSwapBack(newState, engineAction);
    capturedEvents?.push(makeEvent(
      newState,
      action,
      `Player ${action.player} swapped Battlefield ${String(engineAction.battlefieldIndex)} back to ${restoredEntityId}; stopped ${stoppedEntityIds.join(", ")} (439.7.b)`,
    ));
  } else switch (action.type) {
    case "flowPlay":
      // Already finalized by applyFlowPlay above; the common post-action work
      // below still runs exactly once.
      break;

    case "mulligan":
      applyMulligan(newState, action, rng);
      capturedEvents?.push(
        makeEvent(newState, action, `Player ${action.player} mulliganed ${action.cardInstanceIds.length} card(s)`),
      );
      break;

    case "concede":
      applyConcede(newState, action.player);
      capturedEvents?.push(makeEvent(newState, action, `Player ${action.player} conceded`));
      break;

    case "endTurn":
      applyEndTurn(newState, action, rng);
      capturedEvents?.push(
        makeEvent(newState, action, `Player ${action.player} ended their turn`),
      );
      break;

    case "playCard":
      // Round 26 Stream A: a Unit played as a Reaction under [Ambush]
      // (822.1.b) settles Priority/Focus AFTER the trigger pass below — the
      // Unit's own "When you play me" effect (383.4.a.2) adds a Chain item
      // that decides 337.4's Priority holder AND whether the Showdown Chain
      // is genuinely empty (340.2.a). Settling inside applyPlayUnit would
      // read a Chain that has not finished re-forming.
      if (newState.pendingPlay?.kind === "hand-unit-price") delete newState.pendingPlay;
      ambushReactionPlay = applyPlayCard(newState, applyPlayTimeAnswers(newState, action), rng, validation);
      if (newState.pendingPlay && (newState.pendingPlay.kind === "hand-unit-price" || newState.pendingPlay.kind === "return-unit" || newState.pendingPlay.targetPricedPayment || receiptElection(newState.pendingPlay) || pendingPricedUnit(newState, newState.pendingPlay))) {
        if (newState.eventVocabularyVersion === 2) return finishAction(newState, firstRuleEventIndex, []);
        return { state: newState, events: [] };
      }
      capturedEvents?.push(
        makeEvent(newState, action, `Player ${action.player} played card ${action.instanceId}`),
      );
      break;

    case "hideCard":
      // 421 / 811.1.b: pay [A], move the card to the Facedown Zone. No Chain
      // item is created (811.1.c.2) and no "played" event is emitted.
      applyHideCard(newState, action);
      capturedEvents?.push(
        makeEvent(
          newState,
          action,
          `Player ${action.player} hid card ${action.instanceId} at battlefield ${action.battlefieldIndex}`,
        ),
      );
      break;

    case "chooseExcessFacedown":
      trashExcessFacedown(newState, action.instanceId);
      break;

    case "playFromHidden":
      // 811.1.b / 811.1.d.1: base cost 0, the Unit enters at the battlefield it
      // was hidden at. 422.4: leaving the Facedown Zone reveals it.
      if (playFromHiddenSupport(newState, action.player, action.instanceId).card?.cardType === "Spell") {
        // Hidden Spell slice: the Spell goes onto the Chain (811.1.c.3).
        applyPlayFacedownSpell(newState, action);
      } else {
        const hiddenCard = playFromHiddenSupport(newState, action.player, action.instanceId).card;
        const receipt: PlayPaymentReceipt = [];
        paymentReceipt = receipt;
        applyPlayFromHidden(newState, action.player, action.instanceId, action.bindingId, action.battlefieldChoice, action.payDragonRoost, action.payAccelerate, action.keywordEnergyCredits, receipt, action.payEntryReady, action);
        if (hiddenCard?.cardType === "Gear") {
          // Same ledger as applyPlayFacedownSpell / the ordinary Gear path
          // (legion.ts: cardsPlayedThisTurn feeds Legion + cost reductions).
          markCardPlayed(newState, action.player, action.instanceId, hiddenCard, hiddenCard.battlefieldIndex);
          hiddenGearPlayEvents = collectActionTriggerEvents(newState, action);
          gearOpenedChain = newState.chain.length === 0;
        } else if (hiddenCard?.cardType === "Unit") {

          // facedown Unit writes the same ledger as the Gear / Spell / hand paths
          // (383.4.a; legion.ts: Legion, "first card each turn", next-card credits).
          // Written here (after the Unit is on the board), before the trigger pass
          // below, so "my first card" reads see this card (383.3.e.1). The Hide
          // action (hideCard) is not a play (811.1.c.2) and never reaches this branch.
          markCardPlayed(newState, action.player, action.instanceId, hiddenCard, hiddenCard.battlefieldIndex);
          pushUnitPlayedEvent(newState, action.player, hiddenCard, action.payOptionalCost, receipt);
        }
      }
      capturedEvents?.push(
        makeEvent(
          newState,
          action,
          `Player ${action.player} played card ${action.instanceId} from facedown`,
        ),
      );
      break;

    case "playFromTrash": {
      // 135.2.e.7.a / 727.1.b: [Legion][>] alternate play from Trash.
      // The Unit enters the chosen Battlefield directly (no Chain). Resources
      // are paid inside applyPlayFromTrash; the play ledger and `unitPlayed`
      // trigger event are updated here (matching applyPlayUnit's ordering).
      const trashCard = playFromTrashSupport(newState, action.player, action.instanceId, action.battlefieldIndex).card;
      const receipt: PlayPaymentReceipt = [];
      applyPlayFromTrash(
        newState, action.player, action.instanceId, action.bindingId, action.battlefieldIndex, action.payAccelerate === true, action.keywordEnergyCredits, receipt,
      );
      if (trashCard !== undefined) {
        // 383.4.a / Legion ledger: mirrors markCardPlayed + unitPlayed in
        // applyPlayUnit. `played` / `cardPlayed` events come from
        // collectActionTriggerEvents at the trigger pass below (same as
        // playFromHidden — no pushCardPlayedEvents call here).
        markCardPlayed(newState, action.player, action.instanceId, trashCard, trashCard.battlefieldIndex);
        // R85 play-from-trash: emit unitPlayed so "when another unit is played"
        // triggers fire (same fact as applyPlayUnit, rule 383.4.a).
        pushUnitPlayedEvent(newState, action.player, trashCard, undefined, receipt);
      }
      capturedEvents?.push(
        makeEvent(
          newState,
          action,
          `Player ${action.player} played card ${action.instanceId} from trash`,
        ),
      );
      break;
    }

    case "moveUnit":
      applyMoveUnit(newState, action, rng);
      capturedEvents?.push(
        makeEvent(newState, action, `Player ${action.player} moved unit ${action.instanceId}`),
      );
      break;

    case "equipGear":
      applyEquipGear(newState, action);
      capturedEvents?.push(
        makeEvent(
          newState,
          action,
          `Player ${action.player} activated Equip on ${action.instanceId} targeting ${action.targetUnitInstanceId}`,
        ),
      );
      break;

    case "chooseNeekoLegend":
      applyChooseNeekoLegend(newState, action);
      capturedEvents?.push(
        makeEvent(
          newState,
          action,
          `Player ${action.player} chose ${action.legendInstanceId} as a Neeko legend (rad-167-167)`,
        ),
      );
      break;

    case "chooseGearCopy":
      applyChooseGearCopy(newState, action);
      capturedEvents?.push(
        makeEvent(
          newState,
          action,
          `Player ${action.player} chose ${action.targetUnitInstanceId} for the attached Gear's copy (ven-137-166)`,
        ),
      );
      break;

    case "chooseWeaponmasterEquip":
      applyChooseWeaponmasterEquip(newState, action);
      capturedEvents?.push(
        makeEvent(
          newState,
          action,
          action.gearInstanceId === null
            ? `Player ${action.player} declined the [Weaponmaster] equip`
            : `Player ${action.player} equipped ${action.gearInstanceId} via [Weaponmaster]`,
        ),
      );
      break;

    case "choosePredict":
      // 437.1: record the answer; the Predict itself resolves later, inside // RULE-DELETED-IN-1.5: 待语义复核
      // the instructing card's resolve, through `predict.ts::predict`.
      applyChoosePredict(newState, action);
      // B-1 (The Empyrean, 437.1 / 355.1): a triggered Predict paused its own item's resolution. Once the owner
      // has answered, resume THAT item (it is the newest finalized Chain Item, so resolveNewestFinalized targets it).
      if (newState.chain[newState.chain.length - 1]?.triggeredPredictWindow === "open") {
        const resumed = newState.chain[newState.chain.length - 1]!;
        resumed.triggeredPredictWindow = "answered";
        try {
          resolveNewestFinalized(newState, rng);
        } catch (error) {
          if (!isDiscardPauseSignal(error)) throw error;
        }
      }
      if (!state.predictChoice?.interceptedLook) capturedEvents?.push(
        makeEvent(
          newState,
          action,
          state.chain.at(-1)?.privateLookSelections ? `Player ${action.player} completed a private look` :
          `Player ${action.player} chose Predict: recycle [${action.recycle.join(", ")}]` +
            (action.topOrder === undefined ? "" : `, top order [${action.topOrder.join(", ")}]`),
        ),
      );
      break;

    case "chooseHandCard":
      // 425.4: record the chosen revealed card and resume the paused
      // resolution. The card's own resolve performs the movement; the Reveal
      // is closed there (424.1.a.3).
      try {
        applyChooseHandCard(newState, action, rng);
      } catch (error) {
        // Round 43: the resumed resolution may itself reach a "Discard N"
        // instruction, which pauses by unwinding the resolver's tail.
        if (!isDiscardPauseSignal(error)) throw error;
      }
      capturedEvents?.push(
        makeEvent(
          newState,
          action,
          action.instanceId === undefined
            ? `Player ${action.player} found no eligible card in the revealed hand (425.4)`
            : `Player ${action.player} chose a card from the revealed hand (425.4)`,
        ),
      );
      break;

    case "chooseOpponentMove":
      // R85 — Angler Wyrm: the chosen opponent moves one of their units to the
      // activator's battlefield (204.3), then the pause closes.
      const moveTarget = newState.pendingDiscard?.opponentMove?.battlefieldIndex;
      applyOpponentMoveAnswer(newState, action);
      capturedEvents?.push(
        makeEvent(
          newState,
          action,
          `Player ${action.player} moved ${action.instanceId} to battlefield ${String(moveTarget)} (204.3)`,
        ),
      );
      break;

    case "chooseDamageOrder":
      // Lotus L3: log the order and re-run the SAME paused resolution (damage-order.ts).
      // The replay may meet a further Prevent+Double Deal and pause again.
      try {
        applyDamageOrderAnswer(newState, action, rng);
      } catch (error) {
        if (!isDiscardPauseSignal(error)) throw error;
      }
      capturedEvents?.push(
        makeEvent(newState, action, `Player ${action.player} chose damage order ${action.order} (Prevent/Double)`),
      );
      break;

    case "chooseSplit":
      applySplitAnswer(newState, action);
      capturedEvents?.push(
        makeEvent(
          newState,
          action,
          `Player ${action.player} allocated the split damage: ${Object.entries(action.allocation).map(([id, n]) => `${id}=${n}`).join(", ")} (355.14.e)`,
        ),
      );
      break;

    case "chooseRevealPlay":
      // Void Rush: record the answer and resume the paused resolution once. The
      // resumed pass banishes / draws / pays-and-plays and closes the Reveal.
      try {
        applyRevealPlayAnswer(newState, action, rng);
      } catch (error) {
        if (!isDiscardPauseSignal(error)) throw error;
      }
      if (!state.pendingRevealPlay?.zonePool?.asSeen) capturedEvents?.push(
        makeEvent(
          newState,
          action,
          state.pendingRevealPlay?.zonePool
            ? action.instanceId === null ? `Player ${action.player} declined the instructed play`
              : `Player ${action.player} chose ${action.instanceId} from ${state.pendingRevealPlay.zonePool.instruction.from}`
            : action.instanceId === null
            ? `Player ${action.player} banished none of the revealed cards`
            : `Player ${action.player} banished ${action.instanceId} to play it (Void Rush)`,
        ),
      );
      break;

    case "chooseLookRecycle":
      applyLookRecycleAnswer(newState, action, rng);
      capturedEvents?.push(
        makeEvent(
          newState,
          action,
          `Player ${action.player} recycled ${action.recycle.length} looked card(s) (417)`,
        ),
      );
      break;

    case "chooseTokenDestination":
      answerTokenPlacement(newState, action);
      capturedEvents?.push(makeEvent(newState, action, `Player ${action.player} played a token to ${action.destination}`));
      if (!newState.pendingTokenPlacement) {
        try {
          resolveNewestFinalized(newState, rng);
        } catch (error) {
          if (!isDiscardPauseSignal(error)) throw error;
        }
      }
      break;

    case "chooseSpellName": {
      const item = newState.chain.find(entry => entry.chainItemId === action.chainItemId)!;
      prohibitNamedSpellAtBattlefield(newState, item, action.spellName);
      delete newState.pendingSequentialChoice;
      capturedEvents?.push(makeEvent(newState, action, `Player ${action.player} named ${action.spellName} (762)`));
      resolveNewestFinalized(newState, rng);
      break;
    }
    case "chooseResolutionOption":
    case "chooseSequentialUnit": {
      const seqKind = newState.pendingSequentialChoice?.kind;
      try { applySequentialChoiceAnswer(newState, action, rng); } catch (error) { if (!isDiscardPauseSignal(error)) throw error; }
      if (action.type === "chooseResolutionOption") {
        if (state.pendingSequentialChoice?.kind === "resolutionOption" && state.pendingSequentialChoice.asSeen) break;
        capturedEvents?.push(makeEvent(newState, action, `Player ${action.player} chose ${action.option}`));
        break;
      }
      if (seqKind === "retainEach" || seqKind === "orderedUnits") break;
      capturedEvents?.push(
        makeEvent(
          newState,
          action,
          seqKind === "transferEquipment"
            ? `Player ${action.player} ${action.instanceId === null ? "declined equipment transfer" : `transferred ${action.instanceId}`}`
            : action.instanceId === null
            ? `Player ${action.player} declined to return a unit`
            : seqKind === "killOwn"
              ? `Player ${action.player} killed ${action.instanceId} (428.2)`
              : seqKind === "chooseEnemyUnit"
                ? `Player ${action.player} chose ${action.instanceId} as the enemy unit for the revealed-rune branch (355.5.b)`
                : seqKind === "copyUnitThere"
                ? `Player ${action.player} chose ${action.instanceId} as the unit the Reflection copies (479.1.b)`
                : seqKind === "returnOwnUnitHere"
                ? `Player ${action.player} chose ${action.instanceId} to return to its owner's hand (Emperor's Dais, 355.10.a)`
                : seqKind === "readyLegend"
                ? `Player ${action.player} chose legend ${action.instanceId} to ready (Hall of Legends, 355.10.g)`
                : seqKind === "moveFriendlyUnitThere"
                ? `Player ${action.player} chose friendly unit ${action.instanceId} to move (Exemplar of Demacia, 355.10.a)`
                : seqKind === "recycleOwnRune"
                ? `Player ${action.player} recycled ${action.instanceId} to the bottom of the Rune Deck (417.1)`
                : `Player ${action.player} returned ${action.instanceId} to its owner's hand`,
        ),
      );
      break;
    }

    case "chooseDiscardCard":
      // 423.1/423.1.a: move one chosen card from the player's hand to its
      // owner's trash; resume the paused resolution once the instruction is
      // complete. The resumed resolution may reach a further discard pause.
      if (isPendingDiscardCost(newState)) {
        // R46 — a play suspended on its discard additional cost. Pay the
        // discard first; only once the whole cost is complete (count N asks
        // one card at a time) does the parked play resume, exactly once.
        completeDiscardCost(newState, action);
        resumeDiscardPlay(validation);
      } else {
        try {
          applyDiscardChoice(newState, action, rng);
        } catch (error) {
          if (!isDiscardPauseSignal(error)) throw error;
        }
      }
      capturedEvents?.push(
        makeEvent(
          newState,
          action,
          `Player ${action.player} discarded a card from their hand (423.1)`,
        ),
      );
      break;

    case "declineDiscardCost":
      // R46 — the printed cost is optional ("you may discard 1"). Declining
      // resumes the SAME play paying its full printed cost: no reduction, and
      // no "if you paid" effect. `declineDiscardCost` clears both slots; the
      // parked action is read first.
      {
        const suspended = newState.pendingPlay;
        if (suspended === undefined) {
          throw new Error("declineDiscardCost: no suspended play (validation/apply divergence)");
        }
        declineDiscardCost(newState);
        const resumed: PlayCardLikeAction = validation.quote?.action ?? {
          ...suspended.action,
          discardCostPaid: false,
          discardCostDeclined: true,
        };
        if (suspended.spellOrigin) {
          const card = instructedSpellCard(newState, suspended.spellOrigin, resumed.instanceId)!;
          applyPlaySpell(newState, resumed, card, validation.quote, suspended.spellOrigin, paymentReceipt);
        } else {
          resumedPlayAction = resumed;
          if (applyPlayCard(newState, resumed, rng, validation, paymentReceipt)) ambushReactionPlay = true;
        }
        capturedEvents?.push(
          makeEvent(
            newState,
            action,
            `Player ${action.player} declined the discard additional cost`,
          ),
        );
      }
      break;

    case "chooseAdditionalCostTarget":
      // R47 — "you may exhaust a friendly unit" (Meditation ogn-048-298).
      // Pay the cost (exhaust the chosen unit), then resume the SAME play with
      // `additionalCostPaid: true` so the card's branch reads the paid fact.
      {
        const suspended = newState.pendingPlay;
        if (
          suspended?.kind !== "exhaust-unit" &&
          suspended?.kind !== "kill-unit" &&
          suspended?.kind !== "kill-unit-or-gear" &&
          suspended?.kind !== "kill-gear" &&
          suspended?.kind !== "return-unit" &&
          suspended?.kind !== "return-gear" &&
          suspended?.kind !== "spend-buff"
        ) {
          throw new Error("chooseAdditionalCostTarget: no suspended play (validation/apply divergence)");
        }
        const resumed: PlayCardLikeAction = validation.quote?.action ?? {
          ...suspended.action,
          additionalCostPaid: true,
          additionalCostTargetId: action.instanceId,
          additionalCostDeclined: false,
        };
        const spec = pendingAdditionalCostSpec(newState, suspended.action);
        const paidOk = spec && payAdditionalTarget(newState, action.player, spec, action.instanceId, paymentReceipt);
        if (!paidOk) {
          throw new Error(
            `chooseAdditionalCostTarget: ${action.instanceId} is not a legal target (validation/apply divergence)`,
          );
        }
        delete newState.pendingPlay;
        resumedPlayAction = resumed;
        const final = suspended.targetPricedPayment
          ? checkBoundSpell(newState, resumed, findPlayableCard(newState, resumed.player, resumed.instanceId)!) : validation;
        if (!final.valid) throw new PendingPlayCancelled(`Chosen targets or their price changed during payment (358.5): ${final.error}`);
        if (applyPlayCard(newState, resumed, rng, final, paymentReceipt)) ambushReactionPlay = true;
        capturedEvents?.push(
          makeEvent(
            newState,
            action,
            `Player ${action.player} exhausted a unit to pay the additional cost (422.3)`, // RULE-DELETED-IN-1.5: 待语义复核
          ),
        );
      }
      break;

    case "declineAdditionalCost":
      // R47 — the printed cost is "you may"; declining resumes the same play
      // paying only its printed cost, and the card takes the "otherwise" path.
      {
        const suspended = newState.pendingPlay;
        if (
          suspended?.kind !== "exhaust-unit" &&
          suspended?.kind !== "pay-energy" &&
          suspended?.kind !== "pay-xp" &&
          suspended?.kind !== "kill-unit" &&
          suspended?.kind !== "kill-unit-or-gear" &&
          suspended?.kind !== "kill-gear" &&
          suspended?.kind !== "return-unit" &&
          suspended?.kind !== "return-gear" &&
          suspended?.kind !== "spend-buff" &&
          suspended?.kind !== "songstress-exhaust"
        ) {
          throw new Error("declineAdditionalCost: no suspended play (validation/apply divergence)");
        }
        delete newState.pendingPlay;
        const resumed: PlayCardLikeAction = validation.quote?.action ?? {
          ...suspended.action,
          additionalCostPaid: false,
          additionalCostDeclined: true,
        };
        resumedPlayAction = resumed;
        if (applyPlayCard(newState, resumed, rng, validation, paymentReceipt)) ambushReactionPlay = true;
        capturedEvents?.push(
          makeEvent(
            newState,
            action,
            `Player ${action.player} declined the exhaust additional cost`,
          ),
        );
      }
      break;

    case "payAdditionalCost":
      // R48 — "you may pay [1] as an additional cost" (Gust Monk). The pool is
      // deducted atomically, then the SAME play resumes with the paid fact set.
      {
        const suspended = newState.pendingPlay;
        if (suspended === undefined) {
          throw new Error("payAdditionalCost: no suspended play (validation/apply divergence)");
        }
        if (suspended.kind === "songstress-exhaust") {
          // LEGEND-23 — the Legend and the three named units exhaust in ONE payment (416.2);
          // the spell's Energy reduction then applies to the same resumed play.
          if (!paySongstress(newState, action.player, action.instanceIds ?? [])) {
            throw new Error("payAdditionalCost: Songstress units cannot be exhausted (validation/apply divergence)");
          }
          delete newState.pendingPlay;
          const resumedSongstress: Action & { type: "playCard" } = {
            ...suspended.action,
            additionalCostPaid: true,
            additionalCostDeclined: false,
          };
          resumedPlayAction = resumedSongstress;
          if (applyPlayCard(newState, resumedSongstress, rng, undefined, paymentReceipt)) ambushReactionPlay = true;
          capturedEvents?.push(
            makeEvent(
              newState,
              action,
              `Player ${action.player} exhausted Starry Eyed Songstress and three friendly units to reduce the spell's cost by ${SONGSTRESS_ENERGY_REDUCTION} (LEGEND-23, 416.2 / 356.4.b)`,
            ),
          );
          break;
        }

        if (suspended.kind === "pay-xp") {
          // R49 — XP is spent exactly once (pendingPlay is cleared before the
          // replay); the replay then lowers the base Energy cost.
          const xpAmount = pendingAdditionalXpAmount(newState, suspended.action);
          if (!payAdditionalXp(newState, action.player, xpAmount)) {
            throw new Error("payAdditionalCost: XP cannot cover the cost (validation/apply divergence)");
          }
          delete newState.pendingPlay;
          const resumedXp: Action & { type: "playCard" } = {
            ...suspended.action,
            additionalCostPaid: true,
            additionalCostDeclined: false,
          };
          resumedPlayAction = resumedXp;
          if (applyPlayCard(newState, resumedXp, rng, undefined, paymentReceipt)) ambushReactionPlay = true;
          capturedEvents?.push(
            makeEvent(newState, action, `Player ${action.player} spent ${xpAmount} XP as an additional cost (422.3)`), // RULE-DELETED-IN-1.5: 待语义复核
          );
          break;
        }
        const payment = validation.poolPayment;
        if (!payment || !debitPoolQuote(newState, action.player, payment, paymentReceipt)) {
          throw new Error("payAdditionalCost: Rune Pool cannot cover the cost (validation/apply divergence)");
        }
        delete newState.pendingPlay;
        const resumed = validation.quote?.action ?? resumePoolPlay(suspended.action, payment);
        resumedPlayAction = resumed;
        if (applyPlayCard(newState, resumed, rng, validation, paymentReceipt)) ambushReactionPlay = true;
        capturedEvents?.push(
          makeEvent(
            newState,
            action,
            `Player ${action.player} paid the additional cost (356.2.b)`,
          ),
        );
      }
      break;

    case "choosePlayTimeOption":
    case "declinePlayTimeOption": {
      // WP-A / 355.1 — answer the suspended play's play-time choice. The
      // window is committed and closed BEFORE the payment runs, so the answer
      // is one-shot even if a later step throws; the payment itself uses the
      // same primitives as the legacy actions via `resumeFromPlayTimeAnswer`.
      const openWindow = newState.playTimeWindow;
      if (openWindow === undefined) {
        throw new Error(`${action.type}: no open play-time window (validation/apply divergence)`);
      }
      const declined = action.type === "declinePlayTimeOption";
      const committed = commitPlayTimeWindow(newState, [{ choiceId: action.choiceId, declined }]);
      if (!committed.ok) throw new Error(`${action.type}: ${committed.error}`);
      closePlayTimeWindow(newState);

      // 832.1.c.2 / FAQ 2026-10-26 — a Show Off answer does NOT resume through
      // the additional-cost primitives: it writes the LOCKED snapshot onto the
      // resumed play, which the play path copies onto the ChainItem (832.1.d.1).
      const answeredChoice = openWindow.choices.find((c) => c.id === action.choiceId);
      if (answeredChoice?.kind === "show-off") {
        const suspendedPlay = newState.pendingPlay;
        if (suspendedPlay === undefined) {
          throw new Error(`${action.type}: no suspended show-off play (validation/apply divergence)`);
        }
        let resumed: PlayCardLikeAction;
        let description: string;
        if (declined) {
          resumed = { ...suspendedPlay.action, showOffDeclined: true };
          description = "declined to show off (832.1.c)";
        } else {
          const pickedId = action.type === "choosePlayTimeOption" ? action.instanceId : undefined;
          if (pickedId === undefined) {
            throw new Error(`choosePlayTimeOption: show-off ${action.choiceId} needs an instanceId (832.1.c)`);
          }
          const result = commitShowOffAnswer(newState, action.player, answeredChoice.spec, [pickedId], {
            excludeInstanceIds: [suspendedPlay.action.instanceId],
          });
          if (!result.ok) throw new Error(`${action.type}: ${result.error}`);
          resumed = { ...suspendedPlay.action, showOffRecords: result.records };
          description = `showed off ${pickedId} (832.1.c)`;
        }
        // 354.2 — undo step 1 (the Pending item leaves the Chain, the card returns
        // to its origin) so the resumed play runs steps 3–6 from the original state.
        restoreFromPendingChain(newState, suspendedPlay);
        delete newState.pendingPlay;
        resumedPlayAction = resumed;
        if (applyPlayCard(newState, resumed, rng, undefined, paymentReceipt)) ambushReactionPlay = true;
        capturedEvents?.push(makeEvent(newState, action, `Player ${action.player} ${description}`));
        break;
      }

      // 759-763 - a name-tag answer writes the NAMED TAG on the resumed play; the play
      // path copies it onto the Gear when it enters the Board. Never routed through the
      // additional-cost primitives.
      if (answeredChoice?.kind === "name-tag") {
        const suspendedPlay = newState.pendingPlay;
        if (suspendedPlay === undefined || action.type !== "choosePlayTimeOption" || action.namedTag === undefined) {
          throw new Error(`${action.type}: no suspended name-tag play or no tag (validation/apply divergence)`);
        }
        delete newState.pendingPlay;
        const resumed: PlayCardLikeAction = { ...suspendedPlay.action, namedTag: action.namedTag };
        resumedPlayAction = resumed;
        if (applyPlayCard(newState, resumed, rng, undefined, paymentReceipt)) ambushReactionPlay = true;
        capturedEvents?.push(makeEvent(newState, action, `Player ${action.player} named the tag "${action.namedTag}" (763)`));
        break;
      }

      const targetId = action.type === "choosePlayTimeOption" ? action.instanceId : undefined;
      const answer: Action = declined
        ? { type: "declineAdditionalCost", player: action.player }
        : targetId !== undefined
          ? { type: "chooseAdditionalCostTarget", player: action.player, instanceId: targetId }
          : { type: "payAdditionalCost", player: action.player };
      const { resumed, description } = resumeFromPlayTimeAnswer(newState, answer, validation);
      resumedPlayAction = resumed;
      if (applyPlayCard(newState, resumed, rng, validation, paymentReceipt)) ambushReactionPlay = true;
      capturedEvents?.push(makeEvent(newState, action, `Player ${action.player} ${description}`));
      break;
    }

    case "passPriority":
      // 338.1.b / 339-340: pass Priority; resolves when all have passed.
      try {
        timingPassPriority(newState, rng);
      } catch (error) {
        // Round 43: a resolving "Discard N" pauses inside resolve, so the
        // resolver's post-resolve tail (trash the spell, pop the Chain) must
        // not run while the choice is unanswered. Only that signal is caught.
        if (!isDiscardPauseSignal(error)) throw error;
      }
      capturedEvents?.push(
        makeEvent(newState, action, `Player ${action.player} passed Priority`),
      );
      break;

    case "beginShowdown":
      openShowdown(newState, action.battlefieldIndex);
      capturedEvents?.push(makeEvent(newState, action, `Showdown began at battlefield ${action.battlefieldIndex}`));
      break;

    case "passInShowdown":
      // 347.2: pass Focus; closes the Showdown when all have passed.
      timingPassFocus(newState, rng);
      capturedEvents?.push(
        makeEvent(newState, action, `Player ${action.player} passed Focus`),
      );
      break;

    case "finalizeTrigger":
      // Rules 402-406: complete the steps of Playing the Pending ability.
      finalizeTrigger(newState, action.triggerIndex, {
        statusPayerId: action.statusPayerId,
        perform: action.perform,
        targetInstanceIds: action.targetInstanceIds,
        // R85 — 355.10.d: the Location choice travels to finalization; absent
        // is passed through as undefined so nothing is written.
        battlefieldIndex: action.battlefieldIndex,
        // R85 — 403.2: the choose-one mode; absent is passed through as undefined.
        chosenMode: action.chosenMode,
        // R85 — 403.1.b.1: the hand card paying a discard cost (absent => undefined).
        discardInstanceId: action.discardInstanceId,
        // 355.4 — the Move Destination; absent is passed through as undefined.
        moveDestination: action.moveDestination,
      });
      capturedEvents?.push(
        makeEvent(
          newState,
          action,
          `Player ${action.player} finalized triggered ability #${action.triggerIndex}`,
        ),
      );
      break;

    case "chooseReplacementEffect": {
      // 372: apply the chosen effect. resolveReplacementChoice clears the pause
      // and runs exactly one effect; no other candidate is applied afterwards.
      const pending = newState.pendingReplacementChoice!;
      const resume = pending.discardCost;
      const unreplacedDiscard = resolveReplacementChoice(newState, action.effectId, action.sourceKey, undefined, action.costKillUnitInstanceId);
      if (unreplacedDiscard) writeUnreplacedDiscardCost(newState, unreplacedDiscard, pending.chooser);
      if (resume && !newState.pendingReplacementChoice?.discardCost) {
        if (resume.kind === "choice") {
          finishDiscardCostPick(newState, pending.cardInstanceId);
          resumeDiscardPlay(validation);
        } else if (resume.kind === "zonePlay") {
          const placed = finishZoneDiscardPayment(newState, resume);
          if (placed && resume.parentId && newState.chain.at(-1)?.chainItemId === resume.parentId) {
            try { resolveNewestFinalized(newState, rng); } catch (error) { if (!isDiscardPauseSignal(error)) throw error; }
          }
        } else {
          publishNamedDiscardCost(newState, pending.chooser);
          if (resume.kind === "trigger") resumeTriggerDiscardCost(newState, resume.queueIndex, pending.cardInstanceId, resume.targets);
          else {
            finishActivationPayment(newState, resume.action, rng, activationTerms(newState, resume.action, resume.reference), resume.costEnergy);
            resumedPlayAction = resume.action;
          }
        }
      }
      finishTriggerKillPayment(newState);
      if (!newState.pendingReplacementChoice) {
        const item = newState.chain.find(candidate => candidate.awaitingInstructionKillReplacement || candidate.awaitingChainExitChoice || candidate.wholeHandDiscard);
        if (item) {
          delete item.awaitingInstructionKillReplacement;
          delete item.awaitingChainExitChoice;
          try {
            resolveNewestFinalized(newState, rng);
          } catch (error) {
            if (!isDiscardPauseSignal(error)) throw error;
          }
        }
      }
      // R75/T5: if that was the last open choice and a combat was waiting on it,
      // run the deferred 466.1.a.1-468.7 tail exactly once (the field is cleared
      // before the call so a throw cannot leave a half-resumed combat).
      resumeCombatAfterReplacement(newState, rng);
      capturedEvents?.push(
        makeEvent(newState, action, `Player ${action.player} chose replacement effect ${action.effectId}`),
      );
      break;
    }

    case "chooseInstructionCost":
      // 355.10.c.1 / 740.4.a.1: record the payer and resume the paused
      // resolution. Resolution runs exactly once, from here.
      try {
        applyChooseInstructionCost(newState, action, rng);
      } catch (error) {
        // Round 43: the resumed resolution may reach a "Discard N" pause.
        if (!isDiscardPauseSignal(error)) throw error;
      }
      capturedEvents?.push(
        makeEvent(
          newState,
          action,
          `Player ${action.player} chose ${action.instanceId ?? "(no payer)"} to pay the instruction cost`,
        ),
      );
      break;

    case "remakeChoices": {
      // WP-M / 750–753: replace the item's whole target set (even when the new
      // values equal the old ones) and clear the pause.
      const resume = newState.pendingRemake?.resumeChainItemId;
      applyRemakeChoices(newState, action);
      if (resume !== undefined) resolveNewestFinalized(newState, rng);
      capturedEvents?.push(
        makeEvent(
          newState,
          action,
          `Player ${action.player} made new choices for chain item ${action.chainItemId}: [${action.targetInstanceIds.join(", ")}] (750–753)`,
        ),
      );
      break;
    }

    case "chooseCombatDamageOrder": {
      // Lotus L4 — 467.2.c.5: record the controller's order for this Unit and re-run the
      // Showdown close-out (more orders, then the Backline choice or the Combat itself).
      applyCombatDamageOrderAnswer(newState, action.instanceId, action.order, rng);
      capturedEvents?.push(
        makeEvent(newState, action, `Player ${action.player} chose combat damage order ${action.order} for ${action.instanceId}`),
      );
      break;
    }

    case "chooseBacklineOrder": {
      // R63 — 826.3 / 826.4.b: the Showdown was paused before Combat so the
      // assigning player could order the Backline bucket. Apply the chosen
      // order(s) and finish the close-out exactly as closeShowdown would have.
      const pending = newState.activeShowdown?.pendingBacklineOrder;
      if (pending === undefined) {
        throw new Error("chooseBacklineOrder reached apply with no pending order (826.4.b)");
      }
      const pausedBfIndex = newState.activeShowdown!.battlefieldIndex;
      const damageOrders = newState.activeShowdown?.combatDamageOrders;
      const choices = {
        ...(pending.attacker !== undefined
          ? { attackerBacklineOrder: action.attacker ?? pending.attacker }
          : {}),
        ...(pending.defender !== undefined
          ? { defenderBacklineOrder: action.defender ?? pending.defender }
          : {}),
        ...(damageOrders !== undefined ? { combatDamageOrders: damageOrders } : {}),
      };
      newState.activeShowdown = { battlefieldIndex: pausedBfIndex, combat: true };
      finishShowdownClose(newState, pausedBfIndex, rng, choices);
      capturedEvents?.push(
        makeEvent(newState, action, `Player ${action.player} chose the Backline damage order`),
      );
      break;
    }
    case "activateAbility":
      // Rules 203.1 / 377.3: pay the base cost, then resolve the effect.
      applyActivateAbility(newState, action, rng);
      capturedEvents?.push(
        makeEvent(
          newState,
          action,
          `Player ${action.player} activated ability #${action.abilityIndex} of ${action.instanceId}`,
        ),
      );
      break;

    default:
      // Should not reach here — validateAction rejects unhandled types
      return {
        state,
        events: [],
        error: `Action type "${action.type}" not yet implemented`,
      };
  }

  if (newState.isGameOver) return finishAction(newState, firstRuleEventIndex, events);
  if (newState.pendingReplacementChoice?.discardCost) {
    pushRuneRecycledEvents(runeBoardsBeforeAction, newState);
    return finishAction(newState, firstRuleEventIndex, events);
  }
  if (newState.pendingTokenPlacement || newState.playTimeWindow?.equipPayment || newState.pendingSequentialChoice?.kind === "retainEach" || newState.pendingSequentialChoice?.kind === "orderedUnits" ||
      newState.pendingSequentialChoice?.kind === "nameSpell" || newState.pendingSequentialChoice?.kind === "resolutionOption") {
    return finishAction(newState, firstRuleEventIndex, events);
  }

  // Cleanup after the action (rule 453: every completed action is followed
  // by a Cleanup; rules 318-322). runCleanupTasks implements the official
  // task order, including 323.4 lethal kills and 323.7-8 staging.
  runCleanupTasks(newState, rng);
  if (newState.isGameOver) return finishAction(newState, firstRuleEventIndex, events);

  // Trigger pass (rules 382-383, 319.3): with the action's Tasks handled
  // (rule 334 HOT — "Handle Outstanding Tasks" first), check the game state
  // for triggered abilities the processed event fulfilled (383.2.c), then
  // finalize and resolve them through the normal FEPR flow.
  //
  // 473.2: the same pass consumes any Score buffered during the Cleanup —
  // scoring can happen on a Cleanup path (323.5 / 348.2.a sole-occupancy
  // Conquer), not just on an explicit action, and its Score abilities must be
  // checked after the event was processed, exactly like an action's.
  // LEGEND-19 — every Rune that left a Rune Board for its Rune Deck during this action was Recycled (417.1.b).
  pushRuneRecycledEvents(runeBoardsBeforeAction, newState);
  if (validation.instructedPayment || action.type === "chooseGearCopy" || action.type === "chooseWeaponmasterEquip") {
    try { resumeInstructedParent(newState, rng); } catch (error) { if (!isDiscardPauseSignal(error)) throw error; }
  }
  const windowPlay = resumedPlayAction ?? action;
  if (ambushReactionPlay && windowPlay.type === "playCard" && state.activeShowdown && !isClosedState(state)) {
    gearOpenedChain = findBoardGear(newState, windowPlay.instanceId) !== undefined;
  }
  runTriggerPass(newState, [
    ...(hiddenGearPlayEvents ?? collectActionTriggerEvents(newState, resumedPlayAction ?? action, paymentReceipt, validation.showOffRecords)),
    ...drainScoreTriggerEvents(newState),
  ]);
  if (resumeCombatResultIfSettled(newState, rng)) {
    runCleanupTasks(newState, rng);
    if (newState.isGameOver) return finishAction(newState, firstRuleEventIndex, events);
    runTriggerPass(newState, drainScoreTriggerEvents(newState));
  }

  // Round 26 Stream A — [Ambush] Reaction settlement (822.1.b, 337.2/337.4,
  // 340.2.a/347.1.b). Runs ONCE, only for a Unit play that used the Reaction // RULE-DELETED-IN-1.5: 待语义复核
  // entry, and only after the trigger pass: the "When you play me" item that
  // pass just added decides 337.4's Priority holder and whether the Showdown
  // Chain is really empty. The ordinary Neutral play never reaches here, so
  // that path stays byte-identical. The helper emits no events and starts no
  // triggers, so it cannot duplicate a Play Effect (383.4.a.2).
  if (ambushReactionPlay) {
    // Round 40: the Ambush settlement skips Base plays (822.1.b); a printed
    // [Reaction] Unit may enter Base (813.3.a) and settles identically.
    const settledAction = (resumedPlayAction ?? action) as Action & { type: "playCard" };
    if (!settleAmbushReactionTiming(newState, settledAction)) settleReactionUnitBasePlay(newState, settledAction);
  }

  // A2-FIX — hidden Gear play (811.1.c.3, 337.2, 347.1.a-b): the Gear already
  // resolved on entry, so only Priority/Focus remain to settle. Like the Ambush
  // settlement above, it runs after the trigger pass; a no-op outside a
  // Showdown / Closed State (the ordinary Main Phase play).
  if (gearOpenedChain) {
    for (const item of newState.chain) item.chainOpenedByPlayedCard = true;
  }
  if (hiddenGearPlayEvents) settleReactionWindowTiming(newState);

  // F02 — 317: an Ending Phase paused on an owed answer resumes here once that
  // answer has settled the Chain. The phase itself is the record of the pause.
  // The three actions that drive the Ending Phase directly (endTurn and the
  // two delayed-choice answers above) are excluded: they already resumed it.
  if (
    newState.phase === "ending" &&
    !newState.isGameOver &&
    action.type !== "endTurn" &&
    action.type !== "chooseEffectCount" &&
    action.type !== "chooseDelayedTokenBattlefield" &&
    !endingPhaseOwesAnswer(newState)
  ) {
    applyEndTurn(newState, { player: newState.turnPlayerId }, rng, false, true);
  }

  // Hold-side convergence contract (spec R1): a turn start suspended in its
  // Beginning Phase by a Score trigger resumes once this action settled the
  // Chain (340.2 Open State) and left nothing Pending (402). Actions that do
  // not settle it (still Closed, or an ability awaiting its controller) leave
  // the suspension in place, so the turn simply waits for the next action.
  if (resumeTurnStartIfSettled(newState, rng) && newState.turnStartResume === undefined) {
    // Resuming entered a new phase, so a Cleanup follows (319.2). The pass's
    // own Score events were already consumed above.
    runCleanupTasks(newState, rng);
  }

  // Base 358.5: name the effects this action emitted (stable ids, audit only).
  return finishAction(newState, firstRuleEventIndex, events);
}

/**
 * Mech 3551 — did THIS play pay its optional additional cost? Read structurally
 * because `collectActionTriggerEvents` takes the base `Action` union; only a
 * `playCard` action can carry the flag, and only `true` counts (383.2.a.1: an
 * absent or declined cost is "did not pay").
 */
function additionalCostPaidOf(action: Action): boolean {
  if (action.type === "playFromHidden") return action.payOptionalCost === true;
  return (action as { additionalCostPaid?: boolean }).additionalCostPaid === true;
}

/**
 * The processed events an action produced, for trigger detection
 * (rule 383.2.c: conditions are evaluated after the event was processed).
 *
 * Only a card whose play has COMPLETED produces a "played" event, and the
 * event is emitted only when the permanent is on the Board afterwards — the
 * Play Effects of a permanent are added as Pending Items after it "is
 * finalized and enters the board" (383.4.a.2).
 *
 * `.state` is the pre-action state, `.newState` the post-action state.
 */
function collectActionTriggerEvents(
  newState: GameState,
  action: Action,
  paymentReceipt?: PlayPaymentReceipt,
  shown = action.type === "playCard" ? action.showOffRecords : undefined,
): TriggerEvent[] {
  // "When I move ..." (383.1) events are produced where the Move happens
  // (recordMove) and drained by the trigger pass (drainScoreTriggerEvents).
  // R85 step 2 — 811.1.c.3: playing a card from facedown IS a play (unlike
  // Hide, 811.1.c.2), so it produces the same `played` event as `playCard`:
  // "When you play me" triggers fire for a card played out of the Facedown
  // Zone. The permanent is face-up on the Board by the time this runs.
  if (action.type !== "playCard" && action.type !== "playFromHidden" && action.type !== "playFromTrash") return [];

  // 830.1.b.3: a Deploy Gear that was just played rests at the Battlefield in
  // its own container (`bf.deployGears`), not in an owner's Base array. Without
  // this branch the completed play produces no `played` event, so a printed
  // "When you play this" Play Effect (Pillaged Armory / Concert Poster) could
  // never trigger. Only the TRIGGER EVENT lookup widens: the card's zone and
  // every other path keep seeing the card exactly as before.
  const card = findBoardInstance(newState, action.instanceId);
  if (!card) return [];

  // 384.2: never evaluate the Play Effect of a card that did not stay on the
  // Board (e.g. a spell, which goes to the Chain and then the Trash).
  if (card.cardType === "Spell") return [];

  const zone: TriggerSourceZone =
    card.zone === "battlefield" ? "battlefield"
    : card.zone === "base" ? "base"
    : card.zone === "championZone" ? "championZone"
    : "none";
  if (zone === "none") return [];

  const events: TriggerEvent[] = [{
    kind: "played",
    sourceInstanceId: card.instanceId,
    zone,
    battlefieldIndex: card.battlefieldIndex,
    playerId: action.player,
    // Mech 3551 — the "if you paid the additional cost" fact travels on the
    // event (383.2.a.1) so a Play Effect can gate on it without a new
    // CardInstance field. Written ONLY when true: a play with no such cost (or
    // one that declined it) serializes exactly as before.
    ...(additionalCostPaidOf(action) ? { additionalCostPaid: true, ...(paymentReceipt && { paymentReceipt }) } : {}),

    // fact on the event so "if I was played from face down" can gate its
    // linked instruction. Written only for `playFromHidden`.
    ...(action.type === "playFromHidden" ? { fromFacedown: true as const } : {}),
    ...(shown?.length ? { showOff: shown.map(cloneShowOffRecord) } : {}),
  }];

  // `playCard` emits it in `pushCardPlayedEvents`; `playFromHidden` bypasses
  // that function, so it is emitted here with the same facts and the
  // `fromFacedown` marker Evelynn (rad-090-167) reads.
  if (action.type === "playFromHidden") {
    const def = getCardDefinition(card.entityId);
    events.push({
      kind: "cardPlayed",
      sourceInstanceId: card.instanceId,
      entityId: card.entityId,
      playerId: action.player,
      cardType: card.cardType as "Unit" | "Spell" | "Gear",
      energyCost: def?.cost.energy ?? card.energy ?? 0,
      powerCost: def?.cost.powerAmount ?? 0,
      fromFacedown: true,
      // LEGEND-16 — the play came from the Facedown Zone (811.1.b), so it is not a hand play.
      originZone: "facedown",
      ...playedBattlefieldFact(card),
    });
  }
  // R85 play-from-trash — 135.2.e.7.a: a trash play is a play, so `cardPlayed`
  // fires. `pushCardPlayedEvents` is called by the applyAction branch directly
  // (like `playFromHidden`), so we only emit `played` above; `cardPlayed` is
  // emitted inline here to keep the same event ordering.
  if (action.type === "playFromTrash") {
    const def = getCardDefinition(card.entityId);
    events.push({
      kind: "cardPlayed",
      sourceInstanceId: card.instanceId,
      entityId: card.entityId,
      playerId: action.player,
      cardType: card.cardType as "Unit" | "Spell" | "Gear",
      energyCost: def?.cost.energy ?? card.energy ?? 0,
      powerCost: def?.cost.powerAmount ?? 0,
      // LEGEND-16 — a trash play: the origin is the owner's Trash (135.2.e.7.a).
      originZone: "trash",
      ...playedBattlefieldFact(card),
    });
  }
  return events;
}

function applyConcede(state: GameState, player: PlayerId): void {
  endDuel(state, (1 - player) as PlayerId, "concession");
}

// ─── Setup Phase ─────────────────────────────────────────────

/**
 * Generate all legal mulligan actions for a player.
 *
 * Rule 117.1: "A player may choose up to two cards in their hand."
 * So we generate all combinations of 0, 1, or 2 cards from the hand.
 *
 * With a 4-card hand: C(4,0) + C(4,1) + C(4,2) = 1 + 4 + 6 = 11 actions.
 */
function getMulliganActions(player: PlayerState): Action[] {
  const handIds = player.hand.map((c) => c.instanceId);
  const actions: Action[] = [];

  // 0 cards (pass mulligan)
  actions.push({ type: "mulligan", player: player.id, cardInstanceIds: [] });

  // 1 card
  for (const id of handIds) {
    actions.push({ type: "mulligan", player: player.id, cardInstanceIds: [id] });
  }

  // 2 cards
  for (let i = 0; i < handIds.length; i++) {
    for (let j = i + 1; j < handIds.length; j++) {
      actions.push({
        type: "mulligan", player: player.id,
        cardInstanceIds: [handIds[i]!, handIds[j]!],
      });
    }
  }

  return actions;
}

function validateSetupAction(state: GameState, action: Action): ValidationResult {
  if (action.type !== "mulligan") {
    return { valid: false, error: `Action "${action.type}" not valid in setup phase` };
  }

  // Must be the priority holder's turn to mulligan
  if (action.player !== state.priorityHolderId) {
    return { valid: false, error: "Not your turn to mulligan" };
  }

  // Must not have already mulliganed
  if (state.players[action.player].mulliganDone) {
    return { valid: false, error: "Already mulliganed" };
  }

  // Up to 2 cards
  if (action.cardInstanceIds.length > 2) {
    return { valid: false, error: "Cannot mulligan more than 2 cards" };
  }

  // All card IDs must be in hand
  const hand = state.players[action.player].hand;
  for (const id of action.cardInstanceIds) {
    if (!hand.some((c) => c.instanceId === id)) {
      return { valid: false, error: `Card ${id} not in hand` };
    }
  }

  // No duplicates
  const unique = new Set(action.cardInstanceIds);
  if (unique.size !== action.cardInstanceIds.length) {
    return { valid: false, error: "Duplicate card IDs in mulligan" };
  }

  return { valid: true };
}

/**
 * Apply a mulligan action to the (already-cloned) state.
 *
 * Rule 117:
 *  117.1: Set aside up to 2 cards from hand.
 *  117.2: Draw that many cards from the top of the main deck.
 *  117.3: Recycle the set-aside cards (put them on the bottom of the main deck, rule 417.1).
 *
 * After mulligan, pass priority to the other player, or transition to
 * the first player's first turn (rule 118).
 */
function applyMulligan(
  state: GameState,
  action: { type: "mulligan"; player: PlayerId; cardInstanceIds: string[] },
  rng: Rng,
): void {
  const player = state.players[action.player];

  // 117.1: Set aside the chosen cards
  const setAside: CardInstance[] = [];
  for (const id of action.cardInstanceIds) {
    const idx = player.hand.findIndex((c) => c.instanceId === id);
    if (idx >= 0) {
      const removed = player.hand.splice(idx, 1);
      setAside.push(...removed);
    }
  }

  // 117.2: Draw that many cards from the top of the main deck
  for (let i = 0; i < setAside.length; i++) {
    const card = player.mainDeck.pop();
    if (card) {
      drawIntoHand(state, action.player, card, "mulligan");
    }
  }

  const bottom = setAside.length > 1 ? rng.shuffle(setAside) : setAside;
  for (const card of bottom) card.zone = "mainDeck";
  player.mainDeck.unshift(...bottom);

  // Mark mulligan done
  player.mulliganDone = true;

  // Pass priority or transition to first turn
  const otherPlayer = (1 - action.player) as PlayerId;
  if (!state.players[otherPlayer].mulliganDone) {
    state.priorityHolderId = otherPlayer;
  } else {
    // 118: Both players done — begin first player's first turn.
    // processTurnStart runs the automatic phases (Awaken → Beginning →
    // Channel → Draw → Main), leaving the game in "main" phase with the
    // turn player holding priority.
    state.turnCount = 1;
    state.turnPlayerId = state.firstPlayerId;
    state.priorityHolderId = state.firstPlayerId;
    processTurnStart(state, rng);
  }
}

// ─── End Turn Action ─────────────────────────────────────────

/**
 * Validate an endTurn action.
 * Rule 316.9: The turn player declares end of turn during their Main Phase.
 * Rule 144.1.c / 347: an ongoing Showdown must close first; rule 331.1:
 * the turn cannot end in a Closed State (the Chain must resolve first).
 */
function validateEndTurnAction(state: GameState, action: { player: PlayerId }): ValidationResult {
  if (state.phase !== "main") {
    return { valid: false, error: `Cannot end turn in "${state.phase}" phase (must be main)` };
  }
  if (isClosedState(state)) {
    return { valid: false, error: "Cannot end turn during a Closed State (the Chain must resolve, rule 331.1)" };
  }
  if (state.activeShowdown !== null) {
    return { valid: false, error: "Cannot end turn while a Showdown is in progress (rule 347)" };
  }
  if (action.player !== state.turnPlayerId) {
    return { valid: false, error: "Only the turn player can end their turn" };
  }
  // P1-A3 — 317 / 403.4: an endTurn whose Ending Phase cannot settle is refused
  // here, not at apply (where it used to throw after validation had passed).
  const unsettled = endingPhaseUnsettledReason(state);
  if (unsettled !== undefined) return { valid: false, error: unsettled };
  return { valid: true };
}

/**
 * P1-A3 — the SAME settlement decision `applyEndTurn` makes, evaluated on a
 * clone so validation never mutates the real state. The Ending Phase is run
 * with `processEndTurn` (the production code) and the suspension is judged by
 * `endingPhaseOwesAnswer`, `endingPhaseOwesNonTriggerAnswer` and
 * `assertPendingEndingTriggersAnswerable` — the predicates applyEndTurn uses.
 *
 * Returns the refusal reason when the Ending Phase would suspend with no
 * answer any player can give; undefined when it completes, ends the game, or
 * suspends on an answer that is available.
 *
 * The probe RNG is a fixed seed: the settlement decision depends on the queue
 * and the Chain, not on the stream position. A probe that throws is reported
 * as the refusal, exactly as the apply path would throw.
 */
function endingPhaseUnsettledReason(state: GameState): string | undefined {
  const probe = structuredClone(state);
  // structuredClone drops the deep-freeze on executionConfig; re-lock it exactly
  // as applyAction does, otherwise executionBindingFor re-validates every binding
  // (~46ms with an end-of-turn trigger bound). Same configuration, no semantic change.
  if (state.executionConfig) lockExecutionConfiguration(probe, state.executionConfig);
  let completed: boolean;
  try {
    completed = processEndTurn(probe, mulberry32(0));
  } catch (error) {
    return (error as Error).message;
  }
  if (completed || probe.isGameOver) return undefined;
  if (!endingPhaseOwesAnswer(probe)) {
    return "Ending Phase suspended with no owed answer (317 / 402) — engine inconsistency";
  }
  if (!endingPhaseOwesNonTriggerAnswer(probe)) {
    try {
      assertPendingEndingTriggersAnswerable(probe);
    } catch (error) {
      return (error as Error).message;
    }
  }
  return undefined;
}

/**
 * Apply an endTurn action to the (already-cloned) state.
 *
 * Rule 316.9 → 317 (Ending Phase) → 315 (next player's Start of Turn).
 *
 * 1. processEndTurn: Ending Phase (heal units, expire "this turn" effects,
 *    clear pool, switch player)
 * 2. processTurnStart: next player's Awaken → Beginning → Channel → Draw → Main
 *
 * If the game ends during scoring (next player reaches 8 points), the state
 * is left in "gameOver" phase.
 */
function applyEndTurn(
  state: GameState,
  action: { player: PlayerId },
  rng: Rng,
  resumeAfterDelayedTokenChoice = false,
  resumeEndStepDrain = false,
): void {
  // 317: Ending Phase for the current turn player (includes the Ending
  // Special Cleanup, 317.2.a — victory check 323.1 and losing control of
  // unoccupied Battlefields 323.5, before the turn is handed over)
  const completed = processEndTurn(state, rng, { resumeAfterDelayedTokenChoice, resumeEndStepDrain });

  // F02 — 317.3: the turn is handed over only when the Ending Phase COMPLETED.
  // A pause (ordering of end-of-turn triggers, a discard / cost / instruction
  // answer, a delayed battlefield choice, game over) leaves the turn where it
  // is: no Start of Turn draw, rune or turn-count change happens meanwhile.
  if (!completed) {
    // F02 — a suspension must name the answer it waits for. Game over is not a
    // suspension; anything else with nothing owed is an engine inconsistency
    // and is reported, never parked as a turn no player can finish.
    if (!state.isGameOver) {
      if (!endingPhaseOwesAnswer(state)) {
        throw new Error("Ending Phase suspended with no owed answer (317 / 402) — engine inconsistency");
      }
      // FA4 — a Pending trigger the Ending Phase is waiting on must be answerable
      // by its controller. When another pause is owed, that pause is the answer
      // and the trigger's finalize is not offered yet (340.2), so the check
      // applies to trigger-only suspensions.
      if (!endingPhaseOwesNonTriggerAnswer(state)) assertPendingEndingTriggersAnswerable(state);
    }
    return;
  }

  // If the game ended during ending phase, stop
  if (state.isGameOver) return;

  // Batch K — 388.2: an end-of-turn "up to N" choice is owed; the Ending Phase
  // stays suspended and the turn does NOT advance until it is answered.
  if (state.pendingEffectCount !== undefined) return;

  // 355.10.d — the Ending Phase suspended on a delayed token battlefield
  // choice. The turn does NOT advance: the choice is answered by its own
  // action, which resumes the phase and hands the
  // turn over then. Every other suspension keeps the pre-existing behaviour.
  if (pendingDelayedTokenBattlefield(state) !== undefined) return;

  // Round 29 Stream A: a "look at the top N" answer (436.1.a) cannot outlive // RULE-DELETED-IN-1.5: 待语义复核
  // the effect that asked for it. `processEndTurn` already advanced the turn
  // counter, so any Predict choice still holding the previous turn's number is
  // stale and is dropped here — it must never be consumed by a later Predict.
  purgeStalePredictChoice(state);

  // 315: Start of next player's turn (automatic phases)
  processTurnStart(state, rng);
}

// ─── Play Card Action (349, 143.4, 155) ──────────────────────

/**
 * Generate playCard actions for UNITS in hand that the player can afford.
 * Rule 316.5: Main Phase discretionary actions include playing cards.
 * Rule 349: Process of Play. Rule 143.4: Units enter exhausted.
 *
 * Play destinations (rules 355.2.a / 355.2.b / 813.3.a / 822):
 * - Base: always allowed.
 * - Battlefield: ONLY if (a) the player controls that battlefield
 *   (355.2.a), (b) the unit has Ambush and the player controls units
 *   there (822.1.b), or (c) the unit's card text expands Ambush to
 *   battlefields with enemy units (822.1.d).
 *
 * Units can only be played in a Neutral Open Main Phase (331.1.a / 343.1.a
 * forbid Closed States and Showdown States; the caller guarantees this).
 */
/**
 * `turnCount` counts turns globally from 1 on the first player's first turn, so
 * a player's own turn number is that player's share of the sequence. Read by
 * both the play enumeration and `validatePlayUnitAction` (never cached).
 * Once an Additional Turn has been queued (734–738), `ownTurnsStarted` carries
 * the exact per-player count, because extra turns break the alternation.
 */
function ownTurnNumber(state: GameState, playerId: PlayerId): number {
  return ownTurnNumberOf(state, playerId);
}

/**
 * FA4 — 403.4 / 317: a Pending triggered ability that holds up the Ending Phase
 * must have at least one legal `finalizeTrigger` for its controller. A Pending
 * item with no legal option is removed by the target-less 403.4 finalize, so a
 * missing finalize means the engine lost its answer; that is reported with the
 * entity and ability, never left as a turn no player can finish.
 */
function assertPendingEndingTriggersAnswerable(state: GameState): void {
  const queue = triggerQueueOf(state);
  for (let i = 0; i < queue.length; i++) {
    const entry = queue[i]!;
    if (!nextTriggerChoices(state).includes(entry)) continue;
    const answerable = getLegalActions(state, entry.controllerId).some(
      (a) => a.type === "finalizeTrigger" && a.triggerIndex === i,
    );
    if (!answerable) {
      throw new Error(
        `Ending Phase suspended on Pending ${entry.entityId} #${entry.abilityIndex} ` +
          `(controller P${entry.controllerId}): no legal finalizeTrigger for it (403.4 / 317) — engine inconsistency`,
      );
    }
  }
}

function getPlayUnitActions(state: GameState, playerId: PlayerId, diagnostics: LegalActionDiagnostic[]): Action[] {
  const player = state.players[playerId];
  const actions: Action[] = [];

  // 108.3.d / 420.1.a: the Chosen Champion may be played from the Champion
  // Zone as normal (null = already played / left the zone).
  const candidates = ordinaryPlayCards(state, playerId);

  for (const card of candidates) {
    if (card.cardType !== "Unit") continue;
    // PLAYED-FROM-ZONE: the zone this candidate is played from (hand, or the Chosen Champion Zone).
    const playedFrom = ordinaryPlayOrigin(card);
    // P1 fail-closed: same gate as validatePlayUnitAction — an unregistered
    // Unit is never enumerated in production (test-only escape keeps fixtures).
    const definition = getCardDefinition(card.entityId);
    if (definition?.registrationOnly || (!definition && !syntheticIdsAdmittedFor(state.admission))) continue;
    const handPrice = card.zone === "hand" ? definition?.alternateHandPrice : undefined;
    const diagnostic = handPrice && alternateHandPriceDiagnostic(state, playerId, card, handPrice);
    if (diagnostic) diagnostics.push(diagnostic);

    // third turn." The card is not offered at all on those turns (355.8).
    const gated = getCardDefinition(card.entityId)?.playableFromOwnTurn;
    if (gated !== undefined && ownTurnNumber(state, playerId) < gated) continue;
    // F07 — 422.3: the SAME required-cost gate validatePlayUnitAction applies
    // (no sacrifice target, no Gear to return → the play is not offered at all).
    if (requiredAdditionalCostBlock(state, { player: playerId }, getCardDefinition(card.entityId)) !== null) continue;
    // R46 — a printed discard additional cost can reduce the Energy component.
    // Enumeration uses the SAME branch validation/apply use: when enough OTHER
    // cards are in hand the pause will open and the resumed play pays the
    // reduced price; an optional cost that cannot be offered pays full price.
    const dc = getCardDefinition(card.entityId)?.cost.discardCost;
    const otherCards = player.hand.filter((c) => c.instanceId !== card.instanceId).length;
    if (dc !== undefined && !dc.optional && otherCards < dc.count) continue;
    const discountedBase = reduceCostEnergy(
      unitPlayCostFor(state, playerId, card).cost,
      (dc !== undefined && otherCards >= dc.count ? (dc.energyReduction ?? 0) : 0)
        + additionalXpEnergyReduction(state, playerId, getCardDefinition(card.entityId), {}),
    );
    // 163.1/163.2: the SAME gate validation and apply use. For a registered
    // Unit the cost is the definition's printed cost (131/356.1) — including
    // its Power component, which `card.energy` cannot express.
    const unitCtx = playPaymentCtx(state, "Unit");
    const affordable = (base: CostSpec, field?: number, keyword?: { cost: CostSpec; energyCredits?: number }, roost = false) => {
      if (handPrice) return true;
      if (usesElectedPayment(definition?.cost.additionalCost)) {
        return validatePlayUnitAction(state, { type: "playCard", player: playerId, instanceId: card.instanceId, battlefieldIndex: field,
          ...(keyword && { payAccelerate: true, ...keywordElection(keyword) }), ...(roost && { payDragonRoost: true }) }, card).valid;
      }
      return roost ? canAffordDragonRoostFee(player, base, unitCtx, dragonRoostCost(state, playerId), keyword?.cost)
        : canAffordCost(player, base, unitCtx, keyword?.cost);
    };
    const baseAffordable = affordable(discountedBase);
    // Default: play to base (355.2.a)
    const permitsBase = permitsPlayDestination(state, playerId, card);
    if (baseAffordable && permitsBase) {
      actions.push({ type: "playCard", player: playerId, instanceId: card.instanceId });
    }
    // Battlefield targets only where permitted (355.2.a / 822). A Battlefield
    // that reduces the first play here (Hunters' Circle) is priced PER
    // DESTINATION, so affordability is re-checked with that cost.
    for (let bf = 0; bf < state.battlefields.length; bf++) {
      if (canPlayUnitToBattlefield(state, playerId, card, bf)) {
        const bfCost = reduceCostEnergy(
          unitPlayCostFor(state, playerId, card, bf).cost,
          (dc !== undefined && otherCards >= dc.count ? (dc.energyReduction ?? 0) : 0)
            + additionalXpEnergyReduction(state, playerId, getCardDefinition(card.entityId), {}),
        );
        if (!affordable(bfCost, bf)) continue;
        actions.push({
          type: "playCard", player: playerId,
          instanceId: card.instanceId, battlefieldIndex: bf,
        });
      }
    }

    // ven-157-166 Dragon Roost — a Dragon's paid play to the Roost, offered only
    // while the Roost is in play and the fee is affordable. Enumerated BEFORE the
    // [Accelerate] block below, which `continue`s for cards without Accelerate.
    // Each variant is priced with the Roost-discounted base; Accelerate, when it
    // applies, is an extra variant on top, exactly as for ordinary plays.
    // Every Roost in play is its own destination (two Roosts → two variant sets).
    const roostIndices = isDragonIdentity(card.entityId, card.tags ?? [])
      ? state.battlefields.flatMap((b, i) => (b.cardEntityId === DRAGON_ROOST_ENTITY_ID ? [i] : []))
      : [];
    const extra = accelerateAdditionalCostFor(state, playerId, card, playedFrom);
    const variants = extra ? optionalCostQuotes(state, playerId, extra) : [];
    const offer = (bf: number | undefined, base: CostSpec, roost: boolean) => {
      const play = { type: "playCard" as const, player: playerId, instanceId: card.instanceId,
        ...(bf !== undefined && { battlefieldIndex: bf }), ...(roost && { payDragonRoost: true as const }) };
      if (roost && affordable(base, bf, undefined, true)) actions.push(play);
      for (const quote of variants) {
        if (!affordable(base, bf, quote, roost)) continue;
        actions.push({ ...play, payAccelerate: true, ...keywordElection(quote) });
      }
    };
    if (!extra && !roostIndices.length) continue;
    for (const roost of [true, false]) {
      if (!roost && permitsBase) offer(undefined, discountedBase, false);
      for (const bf of roost ? roostIndices : state.battlefields.map(field => field.index)) {
        if (!canPlayUnitToBattlefield(state, playerId, card, bf, roost)) continue;
        const base = reduceCostEnergy(unitPlayCostFor(state, playerId, card, bf).cost,
          (dc && otherCards >= dc.count ? dc.energyReduction ?? 0 : 0) + additionalXpEnergyReduction(state, playerId, definition, {}));
        offer(bf, base, roost);
      }
    }
  }
  return actions;
}

/**
 * Generate `playFromHidden` actions (rules 811.1.b / 811.6).
 *
 * The card's destination is not a choice (811.1.d.1), so there is exactly one
 * action per legal facedown card. `validatePlayFromHidden` is the single
 * legality gate, so every offered action is directly playable with its own
 * `bindingId` (no caller re-derivation) and every rejected one leaves the state
 * untouched. Enumeration is never offered outside the windows 811.6 permits.
 */
function getPlayFromHiddenActions(state: GameState, playerId: PlayerId): Action[] {
  if (state.isGameOver) return [];

  const actions: Action[] = [];
  for (const battlefield of state.battlefields) {
    for (const card of facedownCardsAt(battlefield)) {
      if (!isPlayableFromHidden(state, playerId, card.instanceId)) continue;
      let bindingId: string;
      try {
        bindingId = executionBindingFor(state, card.entityId).bindingId;
      } catch {
        // No binding in this configuration: no action to offer (validation
        // would reject it too — the two paths never disagree).
        continue;
      }
      if (card.cardType === "Spell") {
        const printed = getCardDefinition(card.entityId);
        if (!printed) continue;
        for (const chosenMode of spellModeChoices(printed)) {
          const def = withSpellMode(printed, chosenMode);
          const targetSets = def.targets.length ? enumerateValidTargetSets(state, def, playerId) : [[]];
          const elections = alternateRepeatElections(state, playerId, def, targetSets);
          for (const targets of targetSets) {
            for (const { battlefieldChoice, moveDestination } of enumerateChoiceVariants(state, def, targets, playerId)) {
              const candidate: Extract<Action, { type: "playFromHidden" }> = {
                type: "playFromHidden", player: playerId, instanceId: card.instanceId, bindingId,
                ...(chosenMode !== undefined && { chosenMode }),
                ...(battlefieldChoice !== undefined && { battlefieldChoice }),
                ...(moveDestination !== undefined && { moveDestination }),
                ...(targets.length > 0 && { targetInstanceIds: targets }),
              };
              for (const election of [{}, ...elections]) {
                for (const { play, quote } of spellPriceVariants({ ...candidate, ...election },
                  play => alternateSpellQuote(state, play, def, card, waivedSpellBaseCost(def)))) {
                  if (!quote.error && validatePlayFromHiddenAction(state, play).valid) actions.push(play);
                }
              }
            }
          }
        }
        continue;
      }
      const locations: Partial<Extract<Action, { type: "playFromHidden" }>>[] = [{}];
      if (card.cardType === "Unit" && nextPlayEffects(state, playerId, "Unit").some(effect => effect.anyBattlefield)) {
        locations.push(...state.battlefields.filter(field => field.index !== battlefield.index).map(field => ({ battlefieldChoice: field.index })));
      }
      if (card.cardType === "Unit") locations.push(...locations.filter(location =>
        state.battlefields[location.battlefieldChoice ?? battlefield.index]?.cardEntityId === DRAGON_ROOST_ENTITY_ID)
        .map(location => ({ ...location, payDragonRoost: true as const })));
      const extra = hiddenAccelerateCost(state, playerId, card);
      const elections = [{}, ...(extra ? optionalCostQuotes(state, playerId, extra).map(quote => ({ payAccelerate: true as const, ...keywordElection(quote) })) : [])];
      if (entryReadyPaymentDomain(state, playerId, getCardDefinition(card.entityId))) {
        elections.push(...elections.map(election => ({ ...election, payEntryReady: true as const })));
      }
      const optional = hiddenOptionalCost(card);
      if (optional) elections.push(...elections.flatMap(election => additionalResourceQuotes(state, playerId, optional).map(quote => ({
        ...election, payOptionalCost: true as const, ...(quote.energyCredits !== undefined && { optionalEnergyCredits: quote.energyCredits }),
      }))));
      const show = card.cardType === "Unit" && declaredShowOffChoice(getCardDefinition(card.entityId));
      if (show) elections.push(...elections.flatMap(election => showOffCandidates(state, playerId, show.spec, {
        excludeInstanceIds: [card.instanceId],
      }).map(candidate => ({ ...election, showOffInstanceId: candidate.instanceId }))));
      for (const location of locations) for (const election of immobileEntryElections(getCardDefinition(card.entityId), elections)) {
        const play = { type: "playFromHidden" as const, player: playerId, instanceId: card.instanceId, bindingId, ...location, ...election };
        if (validatePlayFromHiddenAction(state, play).valid) actions.push(play);
      }
    }
  }
  return actions;
}

/**
 * Generate `playFromTrash` actions for Unit cards with a `trashPlayCost`
 * that meet the Legion condition (rule 135.2.e.7.a / 727.1.b).
 *
 * One action per (card, battlefield) pair — the player chooses where to play
 * the unit (same as a hand play). `validatePlayFromTrash` is the single
 * legality gate. Enumeration is only offered in the Neutral Open Main Phase,
 * own-turn only (never in a Closed State or Showdown), so the RNG order of
 * existing games is unchanged.
 */
function getPlayFromTrashActions(state: GameState, playerId: PlayerId): Action[] {
  // Timing is the shared validate gate (own turn, Main, no Showdown, empty chain).
  if (state.isGameOver || playFromTrashTimingError(state, playerId) !== undefined) return [];

  const actions: Action[] = [];
  const player = state.players[playerId];
  for (const card of player.trash) {
    if (card.cardType !== "Unit") continue;
    const def = getCardDefinition(card.entityId);
    if (!def || def.trashPlayCost === undefined) continue;
    let bindingId: string;
    try {
      bindingId = executionBindingFor(state, card.entityId).bindingId;
    } catch {
      // No binding in this configuration: skip (validation would reject it).
      continue;
    }
    for (const bfIndex of [...state.battlefields.keys(), "base"] as const) {
      if (validatePlayFromTrash(state, playerId, card.instanceId, bindingId, bfIndex).valid) {
        actions.push({
          type: "playFromTrash",
          player: playerId,
          instanceId: card.instanceId,
          bindingId,
          battlefieldIndex: bfIndex,
        });
      }
      // PLAYED-FROM-ZONE: the same play with the granted [Accelerate] paid, offered only when the grant
      // applies and the full total (trash-play cost + 1 Energy + 1 Power) is affordable.
      const extra = grantedAccelerateCostFor(state, card, "trash", playerId);
      for (const quote of extra ? optionalCostQuotes(state, playerId, extra) : []) {
        if (validatePlayFromTrash(state, playerId, card.instanceId, bindingId, bfIndex, true, quote.energyCredits).valid) {
          actions.push({ type: "playFromTrash", player: playerId, instanceId: card.instanceId, bindingId,
            battlefieldIndex: bfIndex, payAccelerate: true, ...keywordElection(quote) });
        }
      }
    }
  }
  return actions;
}

/**
 * Hidden Spell slice (Bone Skewer) — 811.1.b / 811.1.c.3 / 422.4.
 *
 * Play a facedown Spell: base cost 0 (no resource touched, so insufficient
 * Energy is still legal), the card leaves the Facedown Zone container and is
 * REVEALED (hidden cleared) as it moves to the Chain. A Spell is not a Play
 * Effect source: `cardPlayed` / `spellPlayed` fire, `played` does not.
 * Validation re-runs here; failures are explicit UnsupportedRule.
 */
/**
 * Batch L — the single legality gate for `Action.playFromHidden` (enumeration,
 * validateAction and apply all call it). Wraps play-from-hidden.ts and supplies
 * the target gate it cannot own without an import cycle.
 *
 * Target legality is the SAME live predicate a hand play uses (validateTargetChoice,
 * 355.8 / 355.9, hidden opposing cards excluded 355.9.a.3) plus imposed restrictions
 * (359.3.e.2.a). 809.1.c: a Deflect tax is an additional cost, and the base-cost
 * waiver of 811.1.b covers only the base cost. Bindings with facedown Deflect
 * payment use the shared Universal Power path. Other bindings refuse taxed targets.
 */
function targetOutsideHiddenField(state: GameState, def: CardDefinition, targets: readonly string[], field: number) {
  return targets.find((id, index) => !def.facedownPlay?.offFieldTargetIndices?.includes(index) &&
    !state.battlefields[field]?.units.some(unit => unit.instanceId === id));
}

function validatePlayFromHiddenAction(
  state: GameState,
  action: Extract<Action, { type: "playFromHidden" }>,
  targetsOnly = false,
): CheckedAction {
  const check = validatePlayFromHidden(
    state,
    action.player,
    action.instanceId,
    action.bindingId,
    action.battlefieldChoice,
    action.targetInstanceIds,
    (def, targets, hideBattlefieldIndex) => {
      const check = validateTargetChoice(state, def, [...targets], action.player, false);
      if (!check.valid) return check.error;
      const outsideHide = targetOutsideHiddenField(state, def, targets, hideBattlefieldIndex);
      if (outsideHide !== undefined) {
        const at = state.battlefields.findIndex((bf) => bf.units.some((u) => u.instanceId === outsideHide));
        const where = at < 0 ? "is not at any battlefield" : `is at battlefield ${at}`;
        return `${def.name}: target ${outsideHide} ${where}, not battlefield ${hideBattlefieldIndex}, the battlefield the Spell was hidden at (811.1.d.2)`;
      }
      const restriction = firstRestrictionViolation(state, state.imposedTargetRestrictions, targets);
      if (restriction) return restriction;
      const tax = deflectTaxForTargets(state, action.player, deflectableTargetIds(def.targets, [...targets]), def.entityId);
      if (tax > 0 && !def.facedownDeflectPayment) {
        return `UnsupportedRule: ${def.name} targets a unit with Deflect; the Deflect tax (809.1.c) cannot be paid when played from facedown`;
      }
      return undefined;
    },
    action.payDragonRoost,
    action.payAccelerate,
    action.keywordEnergyCredits,
    action,
  );
  if (!check.valid || targetsOnly) return check;
  const card = playFromHiddenSupport(state, action.player, action.instanceId).card!;
  if ((action.payRepeat || action.repeatTargetInstanceIds || action.repeatBattlefieldChoice !== undefined) && (card.cardType !== "Spell" || !action.payRepeat ||
    !nextPlayEffects(state, action.player, "Spell").some(effect => effect.repeatAtBaseCost))) return { valid: false, error: "No facedown Repeat entitlement" };
  if (action.showOffInstanceId !== undefined) {
    const show = card.cardType === "Unit" && declaredShowOffChoice(getCardDefinition(card.entityId));
    if (!show || action.grantedRepeats) return { valid: false, error: "Invalid facedown Show Off election" };
    const answer = commitShowOffAnswer(state, action.player, show.spec, [action.showOffInstanceId], { excludeInstanceIds: [card.instanceId] });
    return answer.ok ? { ...check, showOffRecords: answer.records } : { valid: false, error: answer.error };
  }
  if (card.cardType !== "Spell") return action.grantedRepeats ? { valid: false, error: "Only a spell may Repeat" } : check;
  if (action.payAccelerate || (!action.payRepeat && action.keywordEnergyCredits !== undefined)) return { valid: false, error: "Invalid keyword election" };
  if (action.repeatTargetInstanceIds && action.repeatTargetInstanceIds.length !== 1) return { valid: false, error: "Expected one primary Repeat target set" };
  const repeatElections = (action.repeatTargetInstanceIds ?? (action.payRepeat ? [action.targetInstanceIds ?? []] : []))
    .map(targets => ({ targets, mode: action.chosenMode, battlefieldChoice: action.repeatBattlefieldChoice }));
  for (const election of [...repeatElections, ...(action.grantedRepeats ?? [])]) {
    const repeatCheck = validatePlayFromHiddenAction(state, { ...action, chosenMode: election.mode ?? action.chosenMode,
      targetInstanceIds: election.targets, battlefieldChoice: election.battlefieldChoice, repeatTargetInstanceIds: undefined,
      keywordEnergyCredits: undefined, payRepeat: undefined, grantedRepeats: undefined }, true);
    if (!repeatCheck.valid) return repeatCheck;
  }
  const def = withSpellMode(getCardDefinition(card.entityId)!, action.chosenMode);
  const { error, spellPrice } = alternateSpellQuote(state, action, def, card, waivedSpellBaseCost(def));
  return error ? { valid: false, error, spellPrice } : { ...check, spellPrice };
}

export function alternateRepeatElections(state: GameState, player: PlayerId, def: CardDefinition, targetSets: string[][]) {
  if (def.repeatCosts || !nextPlayEffects(state, player, "Spell").some(effect => effect.repeatAtBaseCost)) return [];
  const cost = effectiveRepeatCost(state, player, def, def.cost)!;
  const primary = def.repeatCost?.discardCost ? [] : optionalCostQuotes(state, player, cost).flatMap(quote =>
    targetSets.flatMap(set => spellLocationChoices(state, def, set, player).map(({ moveDestination, battlefieldChoice }) => ({
      payRepeat: true as const, ...keywordElection(quote), repeatTargetInstanceIds: [set],
      ...(moveDestination !== undefined && { repeatMoveDestination: moveDestination }),
      ...(battlefieldChoice !== undefined && { repeatBattlefieldChoice: battlefieldChoice }),
    }))));
  const variants: (Pick<PlayCardLikeAction, "keywordEnergyCredits" | "repeatMoveDestination" | "repeatBattlefieldChoice" | "repeatTargetInstanceIds" | "grantedRepeats"> & { payRepeat?: true })[] = [];
  for (const grantedRepeats of extraRepeatVariants(state, player, def, additionalBaseCostRepeatCount(state, player, def), new Map([[undefined, targetSets]]))) {
    if (grantedRepeats.length) variants.push({ grantedRepeats });
    for (const election of primary) variants.push(grantedRepeats.length ? { ...election, grantedRepeats } : election);
  }
  return variants;
}

export function alternateSpellQuote(state: GameState, action: Pick<PlayCardLikeAction, "instanceId" | "player" | "targetInstanceIds" | "payRepeat" | "repeatTargetInstanceIds" | "repeatBattlefieldChoice" | "keywordEnergyCredits" | "grantedRepeats" | "targetDiscountEnergyIds">, def: CardDefinition, card: CardInstance, cost: CostSpec) {
  const play = { ...action, type: "playCard" } as const;
  return spellQuote(state, play, def, spellQuoteParts(state, play, def, card, cost));
}

function applyPlayFacedownSpell(
  state: GameState,
  action: Extract<Action, { type: "playFromHidden" }>,
): void {
  assertPlayAllowed(state, action.player, { instanceId: action.instanceId });
  const check = validatePlayFromHiddenAction(state, action);
  if (!check.valid) {
    throw new UnsupportedRule("PlayFromHidden", `card ${action.instanceId} cannot be played from facedown: ${check.error}`);
  }
  const support = playFromHiddenSupport(state, action.player, action.instanceId);
  const card = support.card!;
  const battlefield = state.battlefields[support.battlefieldIndex!]!;
  const def = withSpellMode(getCardDefinition(card.entityId)!, action.chosenMode);
  refuseXSpellOffPlayCard(def, "a facedown spell play (playFromHidden)");
  const quote = alternateSpellQuote(state, action, def, card, waivedSpellBaseCost(def));
  paySpellQuote(state, action.player, def, quote);
  if (removeFromBattlefield(battlefield, card) === undefined) {
    throw new UnsupportedRule("PlayFromHidden", `card ${action.instanceId} vanished from the Facedown Zone`);
  }
  // 422.4: leaving the Facedown Zone reveals the card to all players.
  card.hidden = false;
  delete card.hiddenOnTurn;
  card.zone = "chain";
  card.battlefieldIndex = undefined;
  card.controllerId = action.player;

  state.finalizationCounter++;
  state.chainItemIdCounter++;
  const item: ChainItem = {
    executionBindingId: executionBindingFor(state, card.entityId).bindingId,
    chainItemId: `chain-${state.chainItemIdCounter}`,
    instanceId: card.instanceId,
    entityId: card.entityId,
    controllerId: action.player,
    itemType: "spell",
    effectText: def.ruleBasis,
    pending: false,
    resolved: false,
    status: "finalized",
    targetInstanceIds: [...(action.targetInstanceIds ?? [])],
    targetChainItemIds: [],
    repeatPaid: action.payRepeat === true,
    ...(action.repeatTargetInstanceIds && { repeatTargets: action.repeatTargetInstanceIds.map(set => [...set]) }),
    // Batch L — 811.1.c.3: played from the Facedown Zone, not from hand.
    fromFacedown: true,
    facedownOriginField: support.battlefieldIndex,
    ...quote.receipt,
    ...(action.chosenMode !== undefined && { chosenMode: action.chosenMode }),
    ...(action.moveDestination !== undefined && { moveDestination: action.moveDestination }),
    ...(def.requiresMoveDestination === "group" && { targetLocationSnapshots: captureMoveLocations(state, action.targetInstanceIds ?? []) }),
    battlefieldChoice: action.battlefieldChoice,
    finalizedOrder: state.finalizationCounter,
    card,
  };
  state.chain.push(item);
  recordEnemyChoice(state, item); // Batch L: a facedown Spell's target choice is made when it is put on the Chain (355.5)
  emitChosenEvents(state, item); // Irelia - Fervent: "When you choose me" (355.7), on the same Chain entry
  def.onPlay?.(state, action.player, card.instanceId, [...item.targetInstanceIds]);
  emitChainItemCreated(state, item, def.cost);
  state.chainPassSequence = [];
  if (state.activeShowdown !== null) state.showdownPassSequence = [];
  state.priorityHolderId = action.player;

  markCardPlayed(state, action.player, card.instanceId, card.entityId);
  state.players[action.player].actionsThisTurn++;
}

/**
 * Generate `hideCard` actions for Hidden Units in the player's hand
 * (rules 421 / 811.1.b).
 *
 * Hide is not a Play (811.1.c.1), so it is enumerated separately from
 * `getPlayUnitActions`; it never appears in a Closed State and never creates a
 * Chain item (811.1.c.2). `validateHideCard` is the single legality gate, so
 * every offered action is directly playable and every rejected one leaves the
 * state untouched.
 */
function getHideCardActions(state: GameState, playerId: PlayerId): Action[] {
  if (state.isGameOver) return [];
  if (playerId !== state.turnPlayerId) return [];
  if (state.chain.length > 0) return [];
  if (state.activeShowdown !== null && state.focusHolderId !== playerId) return [];

  const player = state.players[playerId];
  const actions: Action[] = [];
  for (const card of hideSources(player)) {
    if (!isHideableCard(card)) continue;
    for (let bf = 0; bf < state.battlefields.length; bf++) {
      if (validateHideCard(state, playerId, card.instanceId, bf).valid) {
        actions.push({ type: "hideCard", player: playerId, instanceId: card.instanceId, battlefieldIndex: bf });
      }
      // Teemo Swift Scout: the [1] Energy alternative is a separate, explicit offer (never replaces [A]).
      if (
        hideEnergyAlternativeFor(state, playerId) && !hideCostIgnoredFor(state, playerId) &&
        validateHideCard(state, playerId, card.instanceId, bf, true).valid
      ) {
        actions.push({ type: "hideCard", player: playerId, instanceId: card.instanceId, battlefieldIndex: bf, payWithEnergy: true });
      }
    }
  }
  return actions;
}

/**
 * Apply a validated `hideCard` action (already-cloned state).
 *
 * The strict options enforce the action-level contract (battlefield control
 * and empty Facedown Zone) even though the Round 21 primitive defaults them
 * off for its legacy fixture callers. `hideCard` validates everything and
 * pays all-or-nothing BEFORE moving the card, so a payment failure cannot
 * leave a half-hidden card or a moved resource.
 */
function applyHideCard(
  state: GameState,
  action: { type: "hideCard"; player: PlayerId; instanceId: string; battlefieldIndex: number; payWithEnergy?: boolean },
): void {
  hideCard(state, action.instanceId, action.battlefieldIndex, {
    requireBattlefieldControl: true,
    requireEmptyFacedownZone: true,
    payWithEnergy: action.payWithEnergy === true,
  });
  state.players[action.player].actionsThisTurn++;
  // Bandle Scouts' Academy (811.1.b): "When you hide a card here" — the hidden card now sits at the Battlefield.
  const bfIndex = action.battlefieldIndex;
  const bf = state.battlefields[bfIndex]!;
  const hiddenCard = [...bf.units, ...(bf.facedownCards ?? [])].find((c) => c.instanceId === action.instanceId);
  if (hiddenCard !== undefined) pushCardHiddenEvent(state, hiddenCard, bfIndex);
}

/**
 * Generate playCard actions for SPELLS in hand, per the current timing:
 *  - "neutralOpen": any spell on the turn player's own Main Phase (155).
 *  - "showdownOpen": Action or Reaction spells, Focus holder only (347.1,
 *    313.1.a).
 *  - "closed": Reaction spells only, Priority holder only (338.1.a.2,
 *    159.2.b.2).
 *
 * Every registered definition enumerates: each valid target set (355.8,
 * 355.9, 355.13) × each payRepeat choice (820.1.b), affordability-filtered
 * (356/357). Unregistered spells are NOT enumerated — playing one is
 * rejected explicitly (UnsupportedCard), never silently simplified.
 */
export function grantedFlowActions(state: GameState, player: PlayerId, card: CardInstance): PlayCardLikeAction[] {
  const timing = isClosedState(state) ? "closed" : state.activeShowdown ? "showdownOpen" : "neutralOpen";
  return getSpellPlayActions(state, player, timing, undefined, card).filter((play): play is PlayCardLikeAction => play.type === "playCard");
}

function getSpellPlayActions(
  state: GameState,
  playerId: PlayerId,
  timing: "neutralOpen" | "showdownOpen" | "closed",
  instructed?: { card: CardInstance; cost: CostSpec },
  grantedCard?: CardInstance,
): Action[] {
  const player = state.players[playerId];
  const actions: Action[] = [];

  // R85 — 403.2: one variant per (card, declared mode), modes in declaration
  // order. A card without modes contributes exactly one variant (mode undefined).
  const spellVariants = (instructed ? [instructed.card] : grantedCard ? [grantedCard] : [...ordinaryPlayCards(state, playerId)]).flatMap((card) => {
    if (card.cardType !== "Spell") return [];
    const baseDef = getCardDefinition(card.entityId);
    if (!baseDef || baseDef.registrationOnly) return [];
    if (baseDef.chooseModes) {
      if (modeBundleOffers(state, playerId, card).length) actions.push({ type: "playCard", player: playerId, instanceId: card.instanceId });
      return [];
    }
    return spellModeChoices(baseDef).map((chosenMode) => ({ card, baseDef, chosenMode }));
  });
  for (const { card, baseDef, chosenMode } of spellVariants) {
    const def = withSpellMode(baseDef, chosenMode);

    // F07 — 422.3: the SAME required-cost gate validatePlaySpellAction applies.
    if (requiredAdditionalCostBlock(state, { player: playerId }, def) !== null) continue;

    if (timing === "closed" && !hasSpellReactionTiming(state, playerId, def)) continue; // 338.1.a.2
    if (timing === "showdownOpen" && !def.timing?.includes("action") && !hasSpellReactionTiming(state, playerId, def)) continue; // 313.1.a

    const play: PlayCardLikeAction = { type: "playCard", player: playerId, instanceId: card.instanceId, chosenMode };
    const parts = spellQuoteParts(state, play, def, card, instructed?.cost);
    const repeatedParts = parts.repeat && def.repeatCost?.discardCost
      ? spellQuoteParts(state, { ...play, payRepeat: true }, def, card, instructed?.cost) : parts;
    if (parts.discard?.undecided && !parts.discard.offerable && !parts.discard.spec.optional) continue;

    // B5b — the target rule in force for this card (optional cost paid / unpaid / undecided).
    const unpaidRule = unpaidTargetRuleInForce(state, playerId, def);
    const repeatSetsByMode = new Map<string | undefined, string[][]>();
    const extraChoices = extraRepeatVariants(state, playerId, baseDef, additionalBaseCostRepeatCount(state, playerId, def), repeatSetsByMode, unpaidRule, chosenMode);
    for (const targets of enumerateValidTargetSets(state, def, playerId, unpaidRule)) {
      // 426.3: a chain-targeting spell multiplies every variant by each legal
      // (1.5: "This action is formatted as 'Counter [a card or ability on the chain].'"
      //  — old 425.3 was Reveal, core-20261009 425.3)
      // chain-target combination; none legal = no play (so none is offered).
      const chainSets = def.requiresChainTarget
        ? enumerateChainTargetSets(state, def, playerId, targets)
        : undefined;
      if (chainSets !== undefined && chainSets.length === 0) continue;
      const emit = (action: Action & { type: "playCard" }): void => {
        // R85 — 403.2: the mode rides on every action this variant enumerates.
        const moded = chosenMode === undefined ? action : { ...action, chosenMode };
        const quotes = moded.payRepeat && repeatedParts.repeat ? optionalCostQuotes(state, playerId, repeatedParts.repeat) : [{}];
        for (const quote of quotes) {
          const elected = { ...moded, ...keywordElection(quote) };
          if (def.payAnyPowerAtPlay && elected.additionalPowerPaid === undefined) {
            const pool = state.players[playerId];
            const restricted = peekRestrictedPrepay(pool, playPaymentCtx(state, "Spell"), {
              energy: 0, powerAmount: Number.MAX_SAFE_INTEGER, powerDomains: ["Universal"],
            });
            const max = availableUniversalPower(pool) + restricted.used.reduce((sum, [, spent]) => sum + spent, 0);
            for (let amount = 0; amount <= max; amount++) emit({ ...moded, additionalPowerPaid: amount });
            return;
          }
          for (const extra of extraChoices) {
            const offered = !extra.length ? elected : baseDef.repeatCosts
              ? { ...elected, repeatElections: extra } : { ...elected, grantedRepeats: extra };
            for (const { play, quote } of spellPriceVariants(offered, play => spellQuote(state, play, def, moded.payRepeat ? repeatedParts : parts))) {
              if (quote.error !== null) continue;
              if (!chainSets) actions.push(play);
              else for (const ids of chainSets) actions.push({ ...play, targetChainItemIds: [...ids] });
            }
          }
        }
      };
      // Base-cost play (356.1). Every Relevant Choice (355) is enumerated:
      // card targets × Move destination (355.4/355.4.a) × battlefield choice
      // (355.10.d). Each variant is an independent action.
      for (const choice of enumerateChoiceVariants(state, def, targets, playerId)) {
        // XCOST-REBUILD — an X Spell's X is NOT a play-time choice (204.3.a): one play action,
        // and the X is chosen at settlement (chooseSpellX), once per execution.
        const baseAction: Action & { type: "playCard" } = {
          type: "playCard", player: playerId,
          instanceId: card.instanceId, targetInstanceIds: targets,
          ...choice,
        };
        // 355.10.c.1: a cost within the instruction is NOT declared at play —
        // the paying unit is chosen at resolution (chooseInstructionCost),
        // so the play action carries no payer field at all.
        emit(baseAction);
      }
      // Optional Repeat additional cost (820.1.b) — a separate action.
      if (parts.repeat && !def.instructionCost) {
        // 820.2.a: the additional execution makes its own choice — initial
        // sets × repeat sets (naive product; the initial pair is ordered, so
        // (A, B) and (B, A) are distinct plays). Computed lazily, once.
        // JAYCE-1 / 820.2.a + 403.2 — the additional execution makes its own choices: its targets AND, for a
        // choose-one spell, its mode ("may make different choices"). Each declared mode is enumerated; the
        // mode rides as `repeatChosenModes` only when it differs from the initial mode (absent = re-use).
        for (const repeatMode of spellModeChoices(baseDef)) {
          const repeatDef = withSpellMode(baseDef, repeatMode);
          const modeField = repeatMode === undefined || repeatMode === chosenMode
            ? {}
            : { repeatChosenModes: [repeatMode] };
          let repeatSets = repeatSetsByMode.get(repeatMode);
          if (repeatSets === undefined) {
            repeatSets = dedupeTargetSets(repeatDef, enumerateValidTargetSets(state, repeatDef, playerId, unpaidRule));
            repeatSetsByMode.set(repeatMode, repeatSets);
          }
          for (const repeatSet of repeatSets) {
            for (const initial of enumerateChoiceVariants(state, def, targets, playerId)) {
              for (const { moveDestination, battlefieldChoice } of spellLocationChoices(state, repeatDef, repeatSet, playerId)) emit({
                type: "playCard", player: playerId, instanceId: card.instanceId, targetInstanceIds: targets,
                payRepeat: true, ...initial, ...modeField,
                ...(repeatDef.targets.length > 0 && { repeatTargetInstanceIds: [[...repeatSet]] }),
                ...(moveDestination !== undefined && { repeatMoveDestination: moveDestination }),
                ...(battlefieldChoice !== undefined && { repeatBattlefieldChoice: battlefieldChoice }),
              });
            }
          }
        }
      }
    }
  }
  return actions;
}

/**
 * Legal chain-target combinations for a requiresChainTarget spell (rule 426.3):
 * 1.5: "This action is formatted as 'Counter [a card or ability on the chain].'"
 * every size in chainTargetCountMin..Max (defaults 1, as validation reads them)
 * drawn from the chain's live items — not countered (426.1.a), not already
 * resolved/failed — each accepted by def.validateChainTarget for the regular
 * targets chosen. The same gate validatePlaySpellAction applies.
 */
function enumerateChainTargetSets(
  state: GameState,
  def: CardDefinition,
  playerId: PlayerId,
  regularTargets: readonly string[],
  excludedItems?: readonly string[],
): string[][] {
  const cmin = def.chainTargetCountMin ?? 1;
  const cmax = def.chainTargetCountMax ?? 1;
  const candidates = state.chain
    .filter(item => !excludedItems?.includes(item.chainItemId))
    .filter((item) => !item.awaitingInstructedChild && item.status !== "countered" && item.status !== "resolved" && item.status !== "failed")
    .filter((item) => !def.validateChainTarget || def.validateChainTarget(state, item, playerId, regularTargets))
    .map((item) => item.chainItemId);
  const result: string[][] = [];
  const pick = (start: number, acc: string[]): void => {
    if (acc.length >= cmin && acc.length <= cmax) result.push([...acc]);
    if (acc.length >= cmax) return;
    for (let i = start; i < candidates.length; i++) pick(i + 1, [...acc, candidates[i]!]);
  };
  pick(0, []);
  return result;
}

/**
 * The Relevant Choices a spell's play action can carry, beyond its card
 * targets (rule 355). Each combination is a distinct legal action:
 *  - `moveDestination` (355.4): a Move Destination chosen for the target unit
 *    (e.g. Charm / Ride The Wind).
 *  - `battlefieldChoice` (355.10.d): a Battlefield chosen as the scope of an
 *    effect ("…at a battlefield", e.g. Firestorm).
 *
 * 355.4.a: a Move Destination is NEVER the target unit's current Location, so
 * that candidate is filtered out here — the illegal action must not be offered
 * to a player or the AI at all (the validator enforces the same rule).
 *
 * Every variant is a COMPLETE action: an enumerated action must validate and
 * apply as-is (the independent C1 stream reads `battlefieldIndex` off the
 * action, the engine's own callers read `battlefieldChoice`). A battlefield
 * choice therefore populates BOTH names with the same index — `battlefieldChoice`
 * is what the ChainItem stores (the single source of truth), `battlefieldIndex`
 * is the alias spell actions expose for callers. The validator accepts either.
 */
function enumerateChoiceVariants(
  state: GameState,
  def: CardDefinition,
  targets: string[],
  controllerId: PlayerId,
): Array<{ moveDestination?: "base" | number; moveDestinations?: ("base" | number)[]; battlefieldChoice?: number; battlefieldIndex?: number }> {
  if (def.moveTargetCount !== undefined) {
    return moveDestinationTuples(state, targets, def.moveTargetCount).map(moveDestinations => ({ moveDestinations }));
  }
  return spellLocationChoices(state, def, targets, controllerId);
}

function spellLocationChoices(state: GameState, def: CardDefinition, targets: string[], controllerId: PlayerId) {
  const battlefieldChoices: Array<number | undefined> = def.requiresBattlefieldChoice
    ? state.battlefields.flatMap((_, index) =>
        isValidBattlefieldChoice(state, def, index, controllerId, targets) ? [index] : [],
      )
    : [undefined];

  let moveDestinations: Array<"base" | number | undefined>;
  if (def.requiresMoveDestination) {
    moveDestinations = spellMoveDestinations(state, def, targets, controllerId);
    // No legal destination means the card has no legal play (355.8: valid
    // choices must exist for every relevant choice).
    if (moveDestinations.length === 0) return [];
  } else {
    moveDestinations = [undefined];
  }

  const variants: Array<{ moveDestination?: "base" | number; battlefieldChoice?: number; battlefieldIndex?: number }> = [];
  for (const moveDestination of moveDestinations) {
    for (const battlefieldChoice of battlefieldChoices) {
      const variant: { moveDestination?: "base" | number; battlefieldChoice?: number; battlefieldIndex?: number } = {};
      if (moveDestination !== undefined) variant.moveDestination = moveDestination;
      if (battlefieldChoice !== undefined) {
        variant.battlefieldChoice = battlefieldChoice;
        variant.battlefieldIndex = battlefieldChoice;
      }
      variants.push(variant);
    }
  }
  return variants;
}

/**
 * LEGEND-5 — 355.4 Move Destinations for an activated ability whose printed text is
 * "Move a friendly unit to or from its base" (`requiresMoveDestination: "to-or-from-base"`).
 * Reuses `legalMoveDestinationsFor` (355.4.a: never the current Location; 144.4.b: a
 * Unit that can't move to base offers no base), then keeps only Locations that involve
 * the Base: from a Battlefield only "base" survives (a Battlefield-to-Battlefield Move is
 * not printed); from the Base every Battlefield survives. Enumeration and validation share it.
 */
export function activatedMoveDestinationsFor(
  state: GameState,
  targetInstanceId: string | undefined,
): Array<"base" | number> {
  const unit = targetInstanceId !== undefined ? findUnit(state, targetInstanceId) : undefined;
  const current = unit ? currentLocationOf(unit) : undefined;
  if (current === undefined) return [];
  return legalMoveDestinationsFor(state, targetInstanceId).filter(
    (destination) => current === "base" || destination === "base",
  );
}

/** True iff `destination` names an existing Location in this game. */
function isValidMoveDestination(state: GameState, destination: unknown): boolean {
  if (destination === "base") return true;
  return (
    typeof destination === "number" &&
    Number.isInteger(destination) &&
    destination >= 0 &&
    destination < state.battlefields.length
  );
}

// ─── Target enumeration (rules 355.8-355.13) ─────────────────

/**
 * Enumerate all valid target sets for a definition's target groups.
 * Supports multi-group targeting (e.g. Challenge: friendly + enemy).
 * "Up to N" is modeled as countMin 0 (355.13 — zero targets allowed).
 * Group restrictions (355.9.b / 355.11) hold: all targets of the group
 * must satisfy the spec's isValid jointly (the spec receives the chosen
 * set so far). Cross-group constraints use isValidInGroupContext.
 *
 * The result is a flat array of target IDs in group order.
 */
function enumerateValidTargetSets(
  state: GameState,
  def: CardDefinition,
  controllerId: PlayerId,
  unpaidRule = false,
): string[][] {
  if (def.targets.length === 0) return [[]];

  // Candidate objects: all board units (355.9.a.1), both players'.
  // 355.9.a.3 / 422.3: a facedown hidden card is not a "Unit" — it is not a
  // candidate for anyone, including its own controller.
  const boardCandidates: string[] = [];
  for (const p of state.players) {
    for (const u of p.base) {
      if (!u.hidden) boardCandidates.push(u.instanceId);
    }
    // 108.3 / 355.9.a.1: the Champion Zone is Non-Board — never a candidate.
  }
  for (const bf of state.battlefields) {
    for (const u of bf.units) {
      if (!u.hidden) boardCandidates.push(u.instanceId);
    }
    // 830.1.b.3: Deploy Gear are Board cards resting in the Battlefield's own
    // container. A spell that targets "a gear" (An Offer / Burn Away) must see
    // them; specs without a Gear cardType restriction reject them in isValid.
    for (const g of bf.deployGears ?? []) {
      if (!g.hidden) boardCandidates.push(g.instanceId);
    }
  }
  // 355.10.a: a spec may instead/also draw from the controller's own trash
  // ("your trash", 108.2) or from BOTH players' trashes (the printed plural
  // "trashes"). Default sourceZones = ["board"] → unchanged pool.
  const trashCandidates = state.players[controllerId].trash.map((c) => c.instanceId);
  const allTrashCandidates: string[] = [];
  for (const player of state.players) {
    for (const card of player.trash) allTrashCandidates.push(card.instanceId);
  }
  const candidatesFor = (spec: TargetSpec): string[] => {
    // 355.7: player/zone selections enumerate from their own id space.
    if (targetKindOf(spec) !== "object") return enumerateNonObjectCandidates(state, spec, controllerId);
    const zones = spec.sourceZones ?? ["board"];
    const pool: string[] = [];
    const seen = new Set<string>();
    const add = (ids: readonly string[]): void => {
      for (const id of ids) {
        if (seen.has(id)) continue;
        seen.add(id);
        pool.push(id);
      }
    };
    if (zones.includes("board")) add(boardCandidates);
    if (zones.includes("board") && spec.cardTypes?.includes("Rune")) {
      for (const player of state.players) add(player.runeBoard.map(rune => rune.instanceId));
    }
    if (zones.includes("trash")) add(trashCandidates);
    // A card normally lives in exactly one trash, but de-duplicate anyway so
    // the pool holds identity-unique ids (355.9: a set never repeats a member).
    if (zones.includes("allTrashes")) add(allTrashCandidates);
    return pool;
  };

  // Multi-group: recursively enumerate each group, accumulating all chosen.
  const results: string[][] = [];

  function enumerateGroup(groupIndex: number, allChosen: string[]): void {
    if (groupIndex >= def.targets.length) {
      results.push([...allChosen]);
      return;
    }
    const spec = def.targets[groupIndex]!;

    // Helper: check if a candidate is valid for this group given what's
    // already chosen in this group AND across all groups.
    const isValidFor = (candidate: string, chosenInGroup: string[]): boolean => {
      // 355.9: a set never repeats a member. Across groups, a repeat is only
      // legal when THIS group's spec explicitly opts in (Falling Star's
      // repeated "Deal 3 to a unit" may choose the same unit twice).
      if (chosenInGroup.includes(candidate)) return false;
      if (allChosen.includes(candidate) && spec.allowDuplicateAcrossGroups !== true) return false;
      // 355.7: player/zone selections are not cards — skip the card-privacy
      // filters and run the shared non-object check (legacy specs: undefined).
      if (targetKindOf(spec) !== "object") {
        const sel = checkSelectedId(state, spec, candidate, chosenInGroup, [...allChosen, ...chosenInGroup], controllerId);
        return sel?.valid === true;
      }
      // 355.9.a.3 / 106.4 / 129.4: a hidden card controlled by another player
      // is a private facedown card, never a "Unit" candidate for their
      // opponent. Filtered BEFORE the card-specific predicate so no TargetSpec
      // can accidentally expose it.
      if (isHiddenFromOpponent(state, candidate, controllerId)) return false;
      // 355.9.a.3 / 422.3: a facedown card is not a "Unit" for ANY chooser,
      // its own controller included.
      if (isFacedownCard(state, candidate)) return false;
      if (isImmuneToChooser(state, candidate, controllerId)) return false;
      if (!targetPredicateFor(spec, unpaidRule)(state, candidate, chosenInGroup, controllerId)) return false;
      if (spec.isValidInGroupContext) {
        // allSoFar = all targets chosen so far, EXCLUDING the current candidate.
        // The cross-group constraint checks that the candidate has not already
        // been chosen in a different group. Including the candidate here would
        // make the uniqueness check always fail.
        const allSoFar = [...allChosen, ...chosenInGroup];
        if (!spec.isValidInGroupContext(state, candidate, chosenInGroup, allSoFar, controllerId)) return false;
      }
      return true;
    };

    // If countMin === 0, we can choose zero targets for this group (355.13)
    const minimum = spec.countMinAtPlay?.(state, controllerId) ?? spec.countMin;
    if (minimum === 0) {
      // Only valid as the complete group choice if we're at the last group
      // (or subsequent groups can also be empty). Just recurse with no
      // additional targets for this group.
      enumerateGroup(groupIndex + 1, allChosen);
    }

    // Recursive enumeration within this group
    const groupCandidates = candidatesFor(spec);
    function recurseInGroup(chosenInGroup: string[], start = 0): void {
      if (chosenInGroup.length >= (spec.countMaxAtPlay?.(state, controllerId, chosenInGroup) ?? spec.countMax)) return;
      for (let index = start; index < groupCandidates.length; index++) {
        const candidate = groupCandidates[index]!;
        if (!isValidFor(candidate, chosenInGroup)) continue;
        const next = [...chosenInGroup, candidate];
        if (next.length >= minimum) {
          // This group is satisfied — recurse to the next group.
          enumerateGroup(groupIndex + 1, [...allChosen, ...next]);
        }
        recurseInGroup(next, def.requiresMoveDestination === "group" ? index + 1 : 0);
      }
    }
    recurseInGroup([]);
  }

  enumerateGroup(0, []);

  // Deduplicate: the enumeration produces each single-group set once per
  // permutation, but member order carries no meaning (355.1.a) — collapse
  // those; multi-group sets stay positional.
  return dedupeTargetSets(def, results);
}

/**
 * Collapse target sets that are the same unordered set (a single-group set's
 * member order carries no meaning, 355.9). Multi-group sets are positional
 * (group order), so they keep an order-sensitive key.
 */
function dedupeTargetSets(def: CardDefinition, sets: string[][]): string[][] {
  const seen = new Set<string>();
  const unique: string[][] = [];
  for (const set of sets) {
    const key = def.targets.length === 1 ? [...set].sort().join(",") : set.join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(set);
  }
  return unique;
}

// ─── Cost helpers (rules 356/357) ────────────────────────────

/**
 * WP-M / rule 752.1 — the target-set enumerator a remake is offered from.
 *
 * This delegates to the SAME 355.9 enumeration the play path uses
 * (`enumerateValidTargetSets`), so a set the remake offers and a set the play
 * path would accept cannot diverge. It is registered with `remake.ts` at module
 * load (bottom of this file) and is the only enumeration authority for a
 * remake — `remake.ts` never grows a second targeting model.
 */
function remakeTargetChoices(
  state: GameState,
  item: ChainItem,
  chooserId: PlayerId,
  resolvingChainItemId?: string,
): RemakeChoiceSet[] {
  const printed = getCardDefinition(item.entityId);
  if (printed === undefined) {
    throw new UnsupportedRule(
      "752.1",
      `chain item ${item.chainItemId} (${item.entityId}) has no card definition — its choices cannot be remade`,
    );
  }
  if (!printed.modes && !printed.targets.length && !printed.requiresChainTarget && !printed.requiresBattlefieldChoice &&
      !printed.requiresMoveDestination && !printed.moveTargetCount) return [];

  const choices: RemakeChoiceSet[] = [];
  const excluded = resolvingChainItemId ? [item.chainItemId, resolvingChainItemId] : [item.chainItemId];
  const payment = { additionalCostPaid: item.paidAdditionalCost, additionalCostDeclined: !item.paidAdditionalCost };
  for (const chosenMode of spellModeChoices(printed)) {
    const def = withSpellMode(printed, chosenMode);
    const unpaid = unpaidTargetRuleInForce(state, chooserId, def, payment);
    for (const targets of enumerateValidTargetSets(state, def, chooserId, unpaid)) {
      if (!validateTargetChoice(state, def, targets, chooserId, unpaid).valid) continue;
      if (item.fromFacedown && targetOutsideHiddenField(state, def, targets, item.facedownOriginField!) !== undefined) continue;
      const chainSets = def.requiresChainTarget ? enumerateChainTargetSets(state, def, chooserId, targets, excluded) : [undefined];
      for (const { battlefieldIndex, ...location } of enumerateChoiceVariants(state, def, targets, chooserId)) {
        if (item.fromFacedown && (def.facedownPlay?.targetsChosenField || def.facedownPlay?.unitPlayAtChosenField) &&
            battlefieldIndex !== item.facedownOriginField) continue;
        for (const chainTargets of chainSets) choices.push({ targetInstanceIds: targets, ...location,
          ...(chosenMode !== undefined && { chosenMode }), ...(chainTargets && { targetChainItemIds: chainTargets }) });
      }
    }
  }
  if (printed.chooseModes) {
    const selections = choices.map(choice => ({ id: choice.chosenMode!, targets: choice.targetInstanceIds }));
    return distinctModePairs(selections, printed).map(selectedModes => ({ selectedModes,
      targetInstanceIds: selectedModes.flatMap(mode => mode.targets) }));
  }
  if (!item.repeatPaid) return choices;
  const repeats = repeatChoicesOf(item).count;
  let bundles = choices;
  for (let execution = 0; execution < repeats; execution++) {
    bundles = bundles.flatMap(bundle => choices.flatMap(({ targetInstanceIds, chosenMode, moveDestination, battlefieldChoice, ...shared }) => {
      if (printed.distinctRepeatModes && (bundle.chosenMode === chosenMode || bundle.repeatModes?.includes(chosenMode!))) return [];
      if (Object.entries(shared).some(([key, value]) => {
        const existing = bundle[key as keyof typeof shared];
        return existing !== undefined && stableStringify(existing) !== stableStringify(value);
      })) return [];
      return [{ ...bundle, ...shared, ...(moveDestination !== undefined && { repeatMoveDestinations: [...(bundle.repeatMoveDestinations ?? []), moveDestination] }), repeatTargets: [...(bundle.repeatTargets ?? []), targetInstanceIds],
        ...(battlefieldChoice !== undefined && { repeatBattlefieldChoices: [...(bundle.repeatBattlefieldChoices ?? []), battlefieldChoice] }),
        ...(chosenMode !== undefined && { repeatModes: [...(bundle.repeatModes ?? []), chosenMode] }) }];
    }));
  }
  return bundles;
}

/**
 * WP-M / 750–753 — offer the remake answers while `pendingRemake` is open.
 *
 * Only the requester may answer, and each offered action carries ONE complete
 * choice-set (753): a partial answer is never enumerated. `concede` stays legal,
 * matching every other paused-choice slot.
 */
function getRemakeChoicesActions(state: GameState, playerId: PlayerId): Action[] {
  const pending = state.pendingRemake;
  if (pending === undefined) return [];
  const actions: Action[] = [{ type: "concede", player: playerId }];
  if (pending.requesterId !== playerId) return actions;
  const item = state.chain.find((c) => c.chainItemId === pending.chainItemId);
  if (item === undefined) return actions;
  // "You may make new choices": an optional remake can be declined (753 only
  // binds a player who chooses to remake - then ALL choices are remade).
  if (pending.optional === true) {
    actions.push({
      type: "remakeChoices",
      player: playerId,
      chainItemId: pending.chainItemId,
      targetInstanceIds: [],
      decline: true,
    });
  }
  for (const choice of enumerateRemakeChoices(state, item)) {
    actions.push({
      type: "remakeChoices",
      player: playerId,
      chainItemId: pending.chainItemId,
      ...structuredClone(choice),
    });
  }
  return actions;
}

function validateRemakeChoicesAction(
  state: GameState,
  action: RemakeChoicesAction,
): ValidationResult {
  const pending = state.pendingRemake;
  if (pending === undefined) {
    return { valid: false, error: "750: no remake is in progress — there are no new choices to make" };
  }
  if (pending.chainItemId !== action.chainItemId) {
    return {
      valid: false,
      error: `750: chain item ${action.chainItemId} is not the item awaiting new choices (${pending.chainItemId})`,
    };
  }
  if (pending.requesterId !== action.player) {
    return {
      valid: false,
      error: `751: only player ${pending.requesterId} makes the new choices for ${pending.chainItemId}`,
    };
  }
  const item = state.chain.find((c) => c.chainItemId === pending.chainItemId);
  if (item === undefined) {
    return { valid: false, error: `750: chain item ${pending.chainItemId} is no longer on the chain` };
  }
  const { type, player, decline, ...answer } = action;
  if (decline === true) {
    // "You may make new choices": only an optional remake can be declined, and
    // a decline carries no choices (a half-declined answer is not an answer).
    if (pending.optional !== true) {
      return { valid: false, error: "753: this remake is mandatory - a decline is not legal" };
    }
    if (!Array.isArray(answer.targetInstanceIds) || answer.targetInstanceIds.length !== 0 || Object.keys(answer).length !== 2) {
      return { valid: false, error: "753: a declined remake must not carry new choices" };
    }
    return { valid: true };
  }
  // 753 / 753.1: a partial or illegal answer is refused through the same
  // decision function apply uses, so the offered set and the accepted set are
  // one authority. Pure check — the state is not written here.
  const verdict = checkRemakeAnswer(state, answer);
  if (!verdict.ok) return { valid: false, error: verdict.error };
  return { valid: true };
}

/**
 * WP-M / 750–753 — apply the answer. `remakeAllChoices` REPLACES the item's
 * target set wholesale (753) and clears the pause, so a second answer for the
 * same pause is rejected by the validator as "no remake is in progress".
 */
function applyRemakeChoices(
  state: GameState,
  { type, player, decline, ...answer }: RemakeChoicesAction,
): void {
  if (decline === true) {
    // Declined "you may": the item keeps its previous choices untouched; the
    // resolution-time legality check (359.3.e) then judges them for the new controller.
    abandonRemake(state);
    return;
  }
  const result = remakeAllChoices(state, answer);
  if (!result.ok) {
    // validateAction ran the identical check, so this is a caller bug, not a
    // rule outcome — fail loud rather than pretend the choices were remade.
    throw new Error(`remakeChoices reached apply with an invalid answer: ${result.error}`);
  }
}

/** Maximum Energy the player can produce right now (pool + ready runes). */
function maxSpendableEnergy(player: PlayerState): number {
  let total = player.energyPool;
  for (const rune of player.runeBoard) {
    if (!rune.exhausted) total++;
  }
  return total;
}

/**
 * Round 19 Stream B — the "[Level N][>] I cost … less." reduction for a Unit
 * (rule 824 + 356.1), or undefined when the controller's XP meets no clause.
 *
 * Only the HIGHEST met threshold applies: the printed multi-clause form is a
 * chain ending in "…less INSTEAD" (Master Yi Unstoppable), so a lower met
 * clause is superseded rather than stacked. Ties resolve to the first printed
 * entry. Each component clamps at zero (131.2.a: no negative cost).
 *
 * The reduction is derived from the controller's CURRENT XP on every call, so
 * enumeration, validation and apply — which all route through
 * `unitPlayCostFor` — observe the same total by construction.
 */
function levelCostReductionFor(
  state: GameState,
  playerId: PlayerId,
  def: CardDefinition,
  printed: CostSpec,
): CostSpec | undefined {
  const levels = def.levelCost;
  if (!levels || levels.length === 0) return undefined;
  const player = state.players[playerId];
  if (!player) return undefined;
  let best: { atLeast: number; spec: NonNullable<typeof levels>[number] } | undefined;
  for (const entry of levels) {
    if (player.xp < entry.atLeast) continue;
    if (best === undefined || entry.atLeast > best.atLeast) best = { atLeast: entry.atLeast, spec: entry };
  }
  if (best === undefined) return undefined;
  const spec = best.spec;
  // 131.2.a/131.3: a cost component can never go below zero. The Power
  // component is only reduced when the clause's Domain matches the printed
  // one (a "2 Calm less" clause cannot discount a non-Calm Power cost).
  const energy = Math.min(spec.energy ?? 0, printed.energy);
  const powerApplies = spec.powerAmount !== undefined
    && (spec.powerDomain === undefined || (printed.powerDomains ?? [printed.powerDomain]).includes(spec.powerDomain));
  const powerAmount = powerApplies ? Math.min(spec.powerAmount!, printed.powerAmount) : 0;
  if (energy === 0 && powerAmount === 0) return undefined;
  return { energy, powerAmount, powerDomain: printed.powerDomain };
}

/**
 * The play cost of a Unit after any Level-gated reduction (824 + 356.1).
 *
 * A registered definition is the ONLY authority for its own card: the
 * denormalized `card.energy` is projection data and must never gate or drive
 * payment. This is what makes a registered Unit's Power component payable at
 * all — CardInstance has no Power-cost field.
 *
 * Unregistered Units (test scaffolding fillers/champions) have no registered
 * Power component, so they keep the legacy projected-Energy behaviour.
 * Tightening them would rewrite every fixture that plays a filler without
 * setting up Power, and would invent a cost the card data never declared.
 *
 * `state` is required so the Level cost branch can read the controller's live
 * XP; enumeration, validation and apply must ALL call this one function.
 */
function unitPlayCostFor(
  state: GameState,
  player: PlayerId,
  card: CardInstance,
  battlefieldIndex?: number,
  { ids, accelerate, handUnitPrice }: { ids?: readonly string[]; accelerate?: CostSpec; handUnitPrice?: PlayCardLikeAction["handUnitPrice"] } = {},
) {
  const base = unitBeforeWholeDiscount(state, player, card, battlefieldIndex, handUnitPrice);
  const spec = ids && getCardDefinition(card.entityId)?.cost.additionalCost;
  const quote = ids && hasPayerDiscount(spec) ? priceFromPayers(state, spec, ids, base, accelerate) : { cost: base, accelerate };
  return { cost: applyNextCardDiscount(state, player, quote.cost, "Unit"), accelerate: quote.accelerate };
}

function unitBeforeWholeDiscount(state: GameState, player: PlayerId, card: CardInstance, battlefieldIndex?: number, handUnitPrice?: PlayCardLikeAction["handUnitPrice"]): CostSpec {
  const base = applyPlayEnergyDiscounts(state, player, card, unitPlayCostAfterCardEffectsFor(state, player, card, battlefieldIndex, handUnitPrice));
  // Battlefield Cost Reduction (Hunters' Circle, rad-163-167): "For each
  // player, the first unit or gear they play here on their turn costs [1]
  // less." Energy-only (356.4.c.1) and clamped at zero (131.2.a).
  const battlefieldReduction = battlefieldCostReductionFor(
    state, player, "Unit", battlefieldIndex,
  );
  return reduceCostEnergy(base, battlefieldReduction);
}

/**
 * Cost of the [Legion] play-from-Trash alternate cost (135.2.e.7.a): the
 * printed `trashPlayCost` replaces the base cost, then the SAME Battlefield
 * Cost Reduction as a hand play (Hunters' Circle, Energy-only, clamped at 0)
 * applies. Shared by validation, enumeration and apply (play-from-trash.ts).
 */
export function trashPlayCostFor(
  state: GameState,
  card: CardInstance,
  trashCost: CostSpec,
  battlefieldIndex?: number,
): CostSpec {
  const reduction = battlefieldCostReductionFor(state, card.controllerId, "Unit", battlefieldIndex);
  const increased = withPlaySurcharge(state, card.controllerId, card, trashCost, battlefieldIndex);
  const priced = reduceCostEnergy(applyPlayEnergyDiscounts(state, card.controllerId, card, increased), reduction);
  return applyNextCardDiscount(state, card.controllerId, priced, "Unit");
}

/** Affordability gate shared with play-from-trash.ts (same as hand plays). */
export function canAffordTrashPlayCost(player: PlayerState, cost: CostSpec, extra?: CostSpec): boolean {
  return canAffordCost(player, cost, undefined, extra);
}

/**
 * Void Rush (SFERRATA-20260113-15) — the price of playing a banished revealed card
 * "reducing its cost by [2]": the card's ordinary hand-play price (Unit: Level /
 * card-effect reductions; Spell: `costReductionFor`) minus `energyReduction`
 * Energy, clamped at zero (131.2.a). Power is never reduced. This is the ONE
 * pricing function for the reveal-play, so validation, enumeration and
 * settlement cannot disagree. No Battlefield / Accelerate / additional cost
 * exists on this path (such cards are not admitted, see `freePlayBlocker`).
 */
type RevealPlayCost = CostSpec & { spellQuote?: SpellQuote };

export function revealPlayCostFor(
  state: GameState,
  card: CardInstance,
  playerId: PlayerId,
  energyReduction: number | "ignore",
): RevealPlayCost {
  const def = getCardDefinition(card.entityId);
  if (def === undefined) {
    throw new Error(`revealPlayCostFor: no CardDefinition for ${card.entityId}`);
  }
  if (card.cardType === "Unit") {
    if (energyReduction === "ignore") {
      const quote = withPlaySurcharge(state, playerId, card, waivedSpellBaseCost(def));
      return applyNextCardDiscount(state, playerId, quote, "Unit");
    }
    return reduceCostEnergy(unitPlayCostFor(state, playerId, card).cost, energyReduction);
  }
  const play = { type: "playCard", instanceId: card.instanceId, player: playerId } as const;
  const parts = spellQuoteParts(state, play, def, card, energyReduction === "ignore" ? waivedSpellBaseCost(def) : undefined);
  if (typeof energyReduction === "number") parts.reduction += energyReduction;
  const quote = spellQuote(state, play, def, parts);
  return { ...quote.base, powerAmount: quote.base.powerAmount + (quote.receipt.paidPowerComponents?.surcharge ?? 0), spellQuote: quote };
}

/**
 * REKSAI-SWARM-QUEEN — pure affordability read for a paid reveal-play (the check `payRevealPlayCost`
 * makes first, touching nothing). Used to offer only affordable picks.
 */
export function revealPlayAffordable(state: GameState, playerId: PlayerId, card: CardInstance, cost: RevealPlayCost): boolean {
  if (cost.spellQuote) return cost.spellQuote.error === null;
  return canAffordCost(state.players[playerId], cost, playPaymentCtx(state, card.cardType));
}

/**
 * Pay `cost` for a reveal-play (same restricted-bucket / Energy / Power order as
 * a direct play, atomic via the 358.5 snapshot). Returns false — touching
 * NOTHING — when the player cannot afford it.
 */
export function payRevealPlayCost(
  state: GameState,
  playerId: PlayerId,
  card: CardInstance,
  cost: RevealPlayCost,
  receipt?: PlayPaymentReceipt,
): boolean {
  const player = state.players[playerId];
  if (cost.spellQuote) {
    if (cost.spellQuote.error !== null) return false;
    paySpellQuote(state, playerId, getCardDefinition(card.entityId)!, cost.spellQuote);
    return true;
  }
  const ctx = playPaymentCtx(state, card.cardType);
  if (!canAffordCost(player, cost, ctx)) return false;
  const snapshot = snapshotPayment(player);
  try {
    const pay = prepayRestricted(player, cost, ctx, receipt);
    if (pay.energy > 0 && !payEnergy(player, pay.energy, receipt)) {
      throw new Error(`payRevealPlayCost: payEnergy failed for ${card.entityId} — validation/apply divergence`);
    }
    if (pay.powerAmount > 0 && !payPower(player, cost.powerDomains ?? cost.powerDomain, pay.powerAmount, receipt)) {
      throw new Error(`payRevealPlayCost: payPower failed for ${card.entityId} — validation/apply divergence`);
    }
    payPlaySurcharge(player, cost, receipt);
  } catch (error) {
    restorePayment(player, snapshot);
    throw error;
  }
  return true;
}

/** The Unit's cost after its OWN card effects (Level clause, Daisy!): the pre-Battlefield component of `unitPlayCostFor`. */
export function unitPlayCostAfterCardEffectsFor(state: GameState, player: PlayerId, card: CardInstance, destination?: number, handUnitPrice?: PlayCardLikeAction["handUnitPrice"]): CostSpec {
  const def = getCardDefinition(card.entityId);
  if (def) {
    const base = handUnitPrice === "alternate" ? def.alternateHandPrice!.cost : def.cost;
    const increased = withPlaySurcharge(state, player, card, base, destination);
    if (def.ledgerCostReduction) return costAfterTurnLedgerReduction(state, player, def, increased);
    const level = levelCostReductionFor(state, player, def, increased);
    const cost = level ? { ...increased, energy: increased.energy - level.energy, powerAmount: increased.powerAmount - level.powerAmount } : increased;
    const pricedDef = increased === def.cost ? def : { ...def, cost: increased };
    const reduction = costReductionFor(state, player, pricedDef);
    return conditionalCostReductionFor(state, player, def, reduceCostEnergy(cost, reduction), card.instanceId);
  }
  const energy: unknown = card.energy;
  if (typeof energy !== "number" || !Number.isFinite(energy) || !Number.isInteger(energy) || energy < 0) {
    throw new Error(
      `unitPlayCostFor: invalid projected energy for ${card.entityId}: ${String(energy)} (unregistered Unit cost must be a non-negative finite integer)`,
    );
  }
  return withPlaySurcharge(state, player, card, { energy, powerAmount: 0, powerDomain: "Universal" }, destination);
}

/**
 * Round 53 WP-B — apply `CardDefinition.costReductionIf` to an already-computed
 * Unit play cost. The condition is read live from `BattlefieldState.controllerId`
 * through the shared battlefield-control predicate, so enumeration, validation
 * and payment all see the same total (they all route through
 * `unitPlayCostFor`).
 *
 * 131.2.a: each component clamps at zero. The Power component is reduced only
 * when the clause's Domain matches the printed one (same rule as the Level
 * clause) — a "2 Order less" clause cannot discount non-Order Power.
 */
function conditionalCostReductionFor(
  state: GameState,
  playerId: PlayerId,
  def: CardDefinition,
  cost: CostSpec,
  currentInstanceId?: string,
): CostSpec {
  const spec = def.costReductionIf;
  if (spec === undefined) return cost;
  if (spec.kind === "legion") {
    if (!legionConditionMet(state, playerId, currentInstanceId)) return cost;
    const energy = Math.max(0, cost.energy - (spec.energy ?? 0));
    const powerApplies = (spec.powerAmount ?? 0) > 0
      && (spec.powerDomain === undefined
        || (cost.powerDomains ?? [cost.powerDomain]).includes(spec.powerDomain));
    const powerAmount = powerApplies
      ? Math.max(0, cost.powerAmount - spec.powerAmount!)
      : cost.powerAmount;
    if (energy === cost.energy && powerAmount === cost.powerAmount) return cost;
    return { ...cost, energy, powerAmount };
  }
  if (spec.kind === "per-card-played-this-turn") {
    const played = state.players[playerId].cardsPlayedThisTurn.filter(
      (entry) => entry.turnNumber === state.turnCount,
    ).length;
    const floor = spec.minimumEnergy;
    const energy = Math.max(floor, cost.energy - played * spec.energyPerCard);
    if (energy === cost.energy) return cost;
    return { ...cost, energy };
  }
  if (spec.kind === "per-card-in-trash") {

    // controller's own Trash, clamped at zero (131.2.a).
    const trashed = state.players[playerId].trash.length;
    const energy = Math.max(0, cost.energy - trashed * spec.energyPerCard);
    if (energy === cost.energy) return cost;
    return { ...cost, energy };
  }
  if (spec.kind === "per-card-with-name-in-trash") {

    // controller's own Trash reduces the cost by 2 Energy (clamped at zero,
    // 131.2.a). Reprints (Alternate Art / Overnumbered) count as the same name.
    const copies = cardsNamedInTrash(state, playerId, def.name);
    const energy = Math.max(0, cost.energy - copies * spec.energyPerCard);
    if (energy === cost.energy) return cost;
    return { ...cost, energy };
  }
  if (spec.kind === "you-control-mech") {

    // condition through cost-modification.ts::costReductionFor; this branch
    // keeps the Unit path consistent if a Unit ever prints the clause.
    const mech = [
      // 182/188: "a Mech you control" — control view of the Base, so a taken
      // Mech stored in its owner's array still counts (base-control.ts).
      ...baseUnitsControlledBy(state, playerId),
      ...state.battlefields.flatMap((battlefield) => battlefield.units),
    ].some(
      (unit) =>
        unit.controllerId === playerId &&
        isUnitInstance(unit) &&
        !unit.hidden &&
        isMechIdentity(unit.entityId, cardTagsOf(unit, state)),
    );
    if (!mech) return cost;
    const energy = Math.max(0, cost.energy - spec.energy);
    if (energy === cost.energy) return cost;
    return { ...cost, energy };
  }
  if (spec.kind === "opponent-controls-stunned-unit") {
    // PRIM1 — Monch (unl-035-219): "If an opponent controls a stunned unit, I cost [2] less."
    // Unit path; the same live predicate as Monch's enter-ready clause. Energy-only (356.4.c.1).
    if (!opponentControlsStunnedUnit(state, playerId)) return cost;
    const energy = Math.max(0, cost.energy - spec.energy);
    if (energy === cost.energy) return cost;
    return { ...cost, energy };
  }
  if (spec.kind !== "you-control-battlefield-with-exactly-units") return cost;
  if (!controlsBattlefieldWithExactly(state, playerId, spec.units)) return cost;
  const energy = Math.max(0, cost.energy - (spec.energy ?? 0));
  const powerApplies = (spec.powerAmount ?? 0) > 0
    && (spec.powerDomain === undefined
      || (cost.powerDomains ?? [cost.powerDomain]).includes(spec.powerDomain));
  const powerAmount = powerApplies
    ? Math.max(0, cost.powerAmount - spec.powerAmount!)
    : cost.powerAmount;
  if (energy === cost.energy && powerAmount === cost.powerAmount) return cost;
  return { ...cost, energy, powerAmount };
}

function ordinaryPlayOrigin(card: CardInstance): "hand" | "championZone" | "banishment" | "trash" {
  return card.zone === "championZone" ? card.zone : ordinaryPlayPile(card);
}

/**
 * Round 18 Stream C — the optional [Accelerate] additional cost for a card played from `playedFrom`,
 * or undefined. Printed cost first (805.1.b: 1 Energy + 1 Power of the designated Domain, 163.2),
 * otherwise the PLAYED-FROM-ZONE grant for a non-hand play (played-from-zone-grant.ts, 805.1.b.1/.2).
 */
function accelerateAdditionalCostFor(
  state: GameState,
  playerId: PlayerId,
  card: CardInstance,
  playedFrom: PlayedFromZone,
): CostSpec | undefined {
  return accelerateCostForPlay(state, card, playedFrom, playerId);
}

/**
 * The play cost of a Gear after any Battlefield Cost Reduction
 * (Hunters' Circle, rad-163-167). Gear never prints a Level clause and Daisy!
 * never discounts Gear, so the printed `def.cost` is the base.
 *
 * `battlefieldIndex` is the Deploy destination (830.1.b.1); a Base play passes
 * `undefined` and is never discounted — the printed text says "play here".
 * Validation, enumeration and apply MUST share this function.
 */
function gearPlayCostFor(
  state: GameState,
  card: CardInstance,
  def: CardDefinition,
  battlefieldIndex?: number,
): CostSpec {
  // Ornn's Forge (core-20261009:206) is controller-scoped and applies to Base and
  // Deploy plays alike; it stacks additively with the destination discount.
  const reduction =
    battlefieldCostReductionFor(state, card.controllerId, "Gear", battlefieldIndex) +
    ornnsForgeGearDiscountFor(state, card.controllerId, card);
  const priced = reduction > 0 ? reduceCostEnergy(def.cost, reduction) : def.cost;
  return applyNextCardDiscount(state, card.controllerId, withPlaySurcharge(state, card.controllerId, card, priced, battlefieldIndex), "Gear");
}

function handGearQuotes(state: GameState, card: CardInstance, def: CardDefinition, battlefieldIndex?: number) {
  const cost = gearPlayCostFor(state, card, def, battlefieldIndex);
  const credits = card.zone === "hand" ? handGearEnergyCredits(state, card.controllerId, def) : [];
  return gearDiscountQuotes(state, card.controllerId, [{ cost }, ...credits.map(credit => ({
    handGearCreditId: credit.grantId, cost: { ...cost, energy: 0 },
  }))]);
}

function affordableGearPlays(state: GameState, card: CardInstance, def: CardDefinition, action: PlayCardLikeAction): PlayCardLikeAction[] {
  return handGearQuotes(state, card, def, action.battlefieldIndex)
    .filter(quote => canAffordCost(state.players[action.player], quote.cost, playPaymentCtx(state, "Gear")))
    .map(({ cost, ...election }) => ({ ...action, ...election }));
}

function affordableQuickDrawPlays(state: GameState, player: PlayerId): Action[] {
  return getQuickDrawGearActions(state, player).flatMap(action => {
    if (action.type !== "playCard") return [];
    const card = findPlayableCard(state, player, action.instanceId);
    const def = card && playableGearDefinition(card.entityId);
    return card && def ? affordableGearPlays(state, card, def, action) : [];
  });
}

/** Printed play cost (after any Level reduction) plus the optional [Accelerate] cost (356.1 total cost). */
function unitPlayCostWithAccelerateFor(
  state: GameState,
  card: CardInstance,
  battlefieldIndex?: number,
): CostSpec | undefined {
  const extra = accelerateAdditionalCostFor(state, card.controllerId, card, "hand");
  return extra === undefined ? undefined : addCosts(unitPlayCostFor(state, card.controllerId, card, battlefieldIndex).cost, extra);
}

/**
 * M1: Equip is a Gear activation (818.1.c.2: "[Cost]: Attach this gear to a
 * unit you control"), i.e. a Gear ability — so Ornn's "use gear abilities"
 * restricted Power may pay the Equip Power component, and restricted Energy
 * (e.g. Diana in a showdown) may pay the Energy component.
 */
function equipPaymentCtx(state: GameState): PaymentContext {
  return paymentContextFor(state, "activate", "Gear");
}

/** M1: the payment context of a direct play of a `cardType` card. */
function playPaymentCtx(state: GameState, cardType: string): PaymentContext {
  return paymentContextFor(state, "play", cardType);
}

/**
 * M1 (pure): `cost` after the player's restricted buckets prepaid the part
 * they may legally fund in `ctx`. No context / no buckets => the SAME object.
 */
export function reduceCostByRestricted(player: PlayerState, cost: CostSpec, ctx: PaymentContext | undefined): CostSpec {
  if (ctx === undefined || player.restrictedPool === undefined) return cost;
  const r = peekRestrictedPrepay(player, ctx, {
    energy: cost.energy,
    powerAmount: cost.powerAmount,
    powerDomains: cost.powerDomains ?? [cost.powerDomain],
  });
  if (r.used.length === 0) return cost;
  return { ...cost, energy: r.energy, powerAmount: r.powerAmount };
}

/**
 * M1 (mutating): spend the restricted buckets against `cost` in `ctx` and
 * return the remainder the ordinary `payEnergy` / `payPower` must pay.
 */
export function prepayRestricted(player: PlayerState, cost: CostSpec, ctx: PaymentContext, receipt?: PlayPaymentReceipt): CostSpec {
  if (player.restrictedPool === undefined) return cost;
  const r = applyRestrictedPrepay(player, ctx, {
    energy: cost.energy,
    powerAmount: cost.powerAmount,
    powerDomains: cost.powerDomains ?? [cost.powerDomain],
  }, receipt);
  if (r.used.length === 0) return cost;
  return { ...cost, energy: r.energy, powerAmount: r.powerAmount };
}

/**
 * Affordability check (356/357): Energy (163.1) and Power (163.2) can both
 * be fully produced. Exhausted runes may still be recycled for Power
 * (164.2.b), so Power availability ignores exhaustion. // RULE-DELETED-IN-1.5: 待语义复核
 */
function canAffordCost(player: PlayerState, baseCost: CostSpec, ctx?: PaymentContext, extra?: CostSpec): boolean {
  if (baseCost.surchargePower) return canAffordWithPowerFees(player, baseCost, ctx, 0, extra);
  // M1: restricted buckets prepay ONLY the base cost of a direct play /
  // activation; `extra` (Accelerate etc.) is never funded by them.
  let cost = reduceCostByRestricted(player, baseCost, ctx);
  if (extra !== undefined) cost = addCosts(cost, extra);
  if (cost.energy > maxSpendableEnergy(player)) return false;
  if (cost.powerAmount > 0) {
    let available: number;
    const domains = cost.powerDomains ?? [cost.powerDomain];
    if (domains.includes("Universal")) {
      available = player.runeBoard.length;
      for (const v of Object.values(player.powerPool)) available += v;
    } else {
      // 135.2.e.6.c: on a multi-domain card each point of Power may come from
      // ANY of the card's Domains. Count every rune that can produce one of
      // the allowed Domains, plus already-pooled Power of those Domains.
      const allowed = new Set(domains);
      // 163.2.b: Universal runes / pooled Universal Power pay any Domain.
      available = player.runeBoard.filter(
        (r) => r.domains.some((d) => allowed.has(d) || d === "Universal"),
      ).length;
      for (const [domain, amount] of Object.entries(player.powerPool)) {
        if (allowed.has(domain) || domain === "Universal") available += amount;
      }
    }
    if (cost.powerAmount > available) return false;
  }
  return true;
}

// ─── R46 discard additional cost ─────────────────────────────

type PlayCardLikeAction = Extract<Action, { type: "playCard" }>;
type BoundPaymentPlay = PlayCardLikeAction & { repeatDiscardPayerIds?: string[] };

type ModeInstruction = Extract<PlayTimeChoice, { kind: "instruction" }>;

function modeInstruction(id: string, targets?: string[]): ModeInstruction {
  return { kind: "instruction", id, instructionId: id, optional: false, ...(targets && { targets }) };
}

function modeInstructions(action: PlayCardLikeAction): ModeInstruction[] {
  return (action.playTimeChoices ?? []).filter((choice): choice is ModeInstruction => choice.kind === "instruction");
}

function distinctModePairs<Mode extends { id: string }>(choices: Mode[], printedOrder?: CardDefinition): Mode[][] {
  const order = printedOrder?.modeResolutionOrder === "printed" ? printedOrder.modes!.map(mode => mode.id) : undefined;
  return choices.flatMap(first => choices.filter(second => first.id !== second.id &&
    (!order || order.indexOf(first.id) < order.indexOf(second.id))).map(second => [first, second]));
}

function modeBundleOffers(state: GameState, player: PlayerId, card: CardInstance, instructedCost?: CostSpec): PlayCardLikeAction[] {
  const def = getCardDefinition(card.entityId)!;
  const choices = (def.modes ?? []).flatMap(mode => enumerateValidTargetSets(state, { ...def, targets: mode.targets }, player)
    .map(targets => modeInstruction(mode.id, targets)));
  const offers: PlayCardLikeAction[] = [];
  for (const pair of distinctModePairs(choices)) {
    const action: PlayCardLikeAction = { type: "playCard", player, instanceId: card.instanceId,
      playTimeChoices: pair, targetInstanceIds: pair.flatMap(mode => mode.targets!) };
    const projected = playDefinition(def, action);
    const parts = spellQuoteParts(state, action, projected, card, instructedCost);
    for (const { play } of spellPriceVariants(action, play => spellQuote(state, play, projected, parts))) {
      if (validatePlaySpellAction(state, play, card, instructedCost).valid) offers.push(play);
    }
  }
  return offers;
}

function modeBundleError(state: GameState, def: CardDefinition, action: PlayCardLikeAction): string | null {
  const choices = modeInstructions(action);
  if (action.chosenMode !== undefined || action.playTimeDeclined !== undefined || action.payRepeat ||
      choices.length !== def.chooseModes || choices.length !== action.playTimeChoices?.length ||
      new Set(choices.map(choice => choice.id)).size !== choices.length) {
    return `${def.name} requires ${def.chooseModes} distinct modes (355.3)`;
  }
  for (const choice of choices) {
    const mode = def.modes?.find(entry => entry.id === choice.id);
    if (!mode || choice.instructionId !== mode.id || choice.optional !== false) return `Invalid mode ${choice.id} (355.3)`;
    const check = validateTargetChoice(state, { ...def, targets: mode.targets }, [...(choice.targets ?? [])], action.player);
    if (!check.valid) return check.error!;
  }
  const targets = choices.flatMap(choice => choice.targets ?? []);
  const declared = action.targetInstanceIds ?? [];
  return targets.length === declared.length && targets.every((id, index) => id === declared[index])
    ? null : "Mode targets disagree with the declared targets (355.8)";
}

function playDefinition(def: CardDefinition, action: PlayCardLikeAction): CardDefinition {
  if (!def.chooseModes) return withSpellMode(def, action.chosenMode);
  const targets = modeInstructions(action).flatMap(choice => {
    const mode = def.modes!.find(entry => entry.id === choice.id)!;
    let remaining = choice.targets?.length ?? 0;
    return mode.targets.map((spec, index) => {
      const count = index === mode.targets.length - 1 ? remaining : spec.countMin;
      remaining -= count;
      return { ...spec, countMin: count, countMax: count };
    });
  });
  return { ...def, targets };
}

// ─── WP-A: play-time choice window helpers (355.1) ──────────

/**
 * 355.1 — the window answers this play is allowed to carry. A play that does
 * NOT close the open window is rejected by `validatePlayCardAction`; the
 * engine never answers a play-time choice on the player's behalf.
 */
function playTimeWindowBlocksPlay(
  state: GameState,
  action: { playTimeChoices?: unknown[]; playTimeDeclined?: unknown[] },
): string | null {
  const window = state.playTimeWindow;
  if (window === undefined) return null;
  // Committing with the play itself is the one legal way past an open window.
  if (action.playTimeChoices !== undefined || action.playTimeDeclined !== undefined) return null;
  return (
    `A play-time choice window is open for ${window.instanceId} owned by player ${window.playerId} (355.1) — ` +
    `answer it with choosePlayTimeOption / declinePlayTimeOption before playing another card`
  );
}

/**
 * WP-A — pay the suspended additional cost named by a window-native answer and
 * produce the RESUMED play, without leaking window state into the resume.
 *
 * Mirrors the legacy `payAdditionalCost` / `chooseAdditionalCostTarget` /
 * `declineAdditionalCost` bodies exactly: the cost primitives are the same
 * ones, and the resumed play carries the same `additionalCostPaid` /
 * `additionalCostDeclined` facts the cards already read.
 */
function resumeFromPlayTimeAnswer(
  state: GameState,
  answer: Action,
  checked: CheckedAction,
): { resumed: PlayCardLikeAction; description: string } {
  const suspended = state.pendingPlay;
  if (suspended === undefined) {
    throw new Error(`${answer.type}: no suspended play (validation/apply divergence)`);
  }
  if (answer.type === "declineAdditionalCost") {
    delete state.pendingPlay;
    return {
      resumed: { ...suspended.action, additionalCostPaid: false, additionalCostDeclined: true },
      description: "declined the play-time additional cost",
    };
  }
  if (answer.type === "chooseAdditionalCostTarget") {
    const spec = pendingAdditionalCostSpec(state, suspended.action);
    const paidOk = spec && payAdditionalTarget(state, answer.player, spec, answer.instanceId, suspended.paymentReceipt);
    if (!paidOk) {
      throw new Error(
        `choosePlayTimeOption: ${answer.instanceId} is not a legal target (validation/apply divergence)`,
      );
    }
    delete state.pendingPlay;
    return {
      resumed: {
        ...suspended.action,
        additionalCostPaid: true,
        additionalCostTargetId: answer.instanceId,
        additionalCostDeclined: false,
      },
      description: "paid the play-time additional cost by targeting a unit",
    };
  }
  if (suspended.kind === "pay-xp") {
    const xpAmount = pendingAdditionalXpAmount(state, suspended.action);
    if (!payAdditionalXp(state, answer.player, xpAmount)) {
      throw new Error("choosePlayTimeOption: XP cannot cover the cost (validation/apply divergence)");
    }
    delete state.pendingPlay;
    return {
      resumed: { ...suspended.action, additionalCostPaid: true, additionalCostDeclined: false },
      description: `spent ${xpAmount} XP as an additional cost`,
    };
  }
  const payment = checked.poolPayment;
  if (!payment || !debitPoolQuote(state, answer.player, payment, suspended.paymentReceipt)) {
    throw new Error("choosePlayTimeOption: Rune Pool cannot cover the cost (validation/apply divergence)");
  }
  delete state.pendingPlay;
  return {
    resumed: checked.quote?.action ?? resumePoolPlay(suspended.action, payment),
    description: `paid ${payment.amount} additional resources`,
  };
}
function consumePlayTimeAnswer(
  state: GameState,
  action: Extract<Action, { type: "choosePlayTimeOption" }> | Extract<Action, { type: "declinePlayTimeOption" }>,
): Action | null {
  const window = state.playTimeWindow;
  if (window === undefined) return null;
  const declined = action.type === "declinePlayTimeOption";
  const committed = commitPlayTimeWindow(state, [{ choiceId: action.choiceId, declined }]);
  if (!committed.ok) return null;
  closePlayTimeWindow(state);
  if (declined) return { type: "declineAdditionalCost", player: action.player };
  const choice = window.choices.find((c) => c.id === action.choiceId);
  if (choice === undefined) return null;
  if (choice.kind === "additional-cost"
      && (choice.costKind === "exhaust-unit" || choice.costKind === "kill-unit")) {
    const instanceId = action.instanceId;
    if (instanceId === undefined) return null;
    return { type: "chooseAdditionalCostTarget", player: action.player, instanceId };
  }
  return { type: "payAdditionalCost", player: action.player };
}

/**
 * WP-A / 355.1 — commit the play-time choices carried ON the play itself.
 *
 * A play that arrives carrying `playTimeChoices` / `playTimeDeclined` closes
 * the window and is rewritten into the legacy resume fields the payment path
 * already reads (`additionalCostPaid` / `additionalCostDeclined`). Target-based
 * costs (`exhaust-unit` / `kill-unit`) cannot be answered this way — they need
 * the instance id, so they go through `choosePlayTimeOption` instead; a play
 * that names one is rejected rather than silently paying nothing.
 */
function applyPlayTimeAnswers(
  state: GameState,
  action: PlayCardLikeAction,
): PlayCardLikeAction {
  if (action.playTimeChoices === undefined && action.playTimeDeclined === undefined) return action;
  const window = state.playTimeWindow;
  if (window === undefined) {
    throw new Error("playCard carries play-time choices but no window is open (355.1)");
  }
  const decisions: PlayTimeDecision[] = [
    ...(action.playTimeChoices ?? []).map((c) => ({ choiceId: c.id, declined: false })),
    ...(action.playTimeDeclined ?? []).map((id) => ({ choiceId: id, declined: true })),
  ];
  const committed = commitPlayTimeWindow(state, decisions);
  if (!committed.ok) {
    throw new Error(`playCard play-time choice rejected: ${committed.error}`);
  }
  let paid = false;
  for (const answer of action.playTimeChoices ?? []) {
    const choice = window.choices.find((c) => c.id === answer.id);
    if (choice === undefined) continue;
    if (choice.kind === "additional-cost"
        && (choice.costKind === "exhaust-unit" || choice.costKind === "kill-unit")) {
      throw new Error(
        `playCard cannot commit target-based play-time choice ${choice.id} — use choosePlayTimeOption with an instanceId (355.1)`,
      );
    }
    paid = paid || choice.kind === "additional-cost";
  }
  const declined = (action.playTimeDeclined ?? []).length > 0;
  closePlayTimeWindow(state);
  if (!paid && !declined) return action;
  return {
    ...action,
    ...(paid ? { additionalCostPaid: true, additionalCostDeclined: false } : {}),
    ...(declined ? { additionalCostPaid: false, additionalCostDeclined: true } : {}),
  };
}

/** WP-A — drop a window that belongs to a play which is finishing. */function closeWindowForPlay(state: GameState, instanceId: string): void {
  if (state.playTimeWindow?.instanceId === instanceId) closePlayTimeWindow(state);
}

/** WP-A — build the window offered for a card that declares play-time choices. */
function openWindowForDeclaredChoices(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
  def: CardDefinition | undefined,
): boolean {
  const declared = def?.playTimeChoices?.filter(choice => choice.kind === "additional-cost");
  if (declared === undefined || declared.length === 0) return false;
  openPlayTimeWindow(state, { playerId, instanceId, choices: declared });
  return true;
}

/** The card's declared show-off clause, if any (832.1.c.2; at most one). */
function declaredShowOffChoice(
  def: CardDefinition | undefined,
): Extract<PlayTimeChoice, { kind: "show-off" }> | undefined {
  const declared = def?.playTimeChoices;
  if (declared === undefined) return undefined;
  const found = declared.filter(
    (c): c is Extract<PlayTimeChoice, { kind: "show-off" }> => c.kind === "show-off",
  );
  if (found.length > 1) {
    // 832.2 keeps instances separate, but one window answer is one shot
    // (WP-A decision 4). Supporting two clauses would need a per-clause answer
    // loop — refuse instead of silently answering only the first.
    throw new Error(
      `Show Off (832.2): a card may declare at most one show-off clause in this slice (got ${found.length})`,
    );
  }
  return found[0];
}

/**
 * 832.1.c.2 / 355.1 — pause the play on its Show Off question.
 *
 * The decision belongs to finalization (832.1.c.2) and is routed through
 * 355.1, so this reuses the EXISTING play-time window and `pendingPlay`
 * seam — no second timing. Rules applied here:
 *  - 422.3 by analogy: a clause with no legal candidate is not asked at all
 *    (`showOffHasCandidates`); the play simply continues with no shown object.
 *  - FAQ Radiance 2026-10-26: facedown cards never reach this point — they are
 *    excluded by `showOffCandidates`, so a candidate list can never contain one.
 *  - The answer rides the RESUMED action (`showOffRecords` /
 *    `showOffDeclined`), so a finished play never reopens the window.
 */
function openPlayShowOff(
  state: GameState,
  action: PlayCardLikeAction,
  card: CardInstance,
  def: CardDefinition | undefined,
): "paused" | "continue" {
  if (action.showOffRecords !== undefined || action.showOffDeclined === true) return "continue";
  const choice = declaredShowOffChoice(def);
  if (choice === undefined) return "continue";
  assertShowOffSpecSupported(choice.spec, `play of ${card.entityId} (832.1.b.1)`);
  if (!showOffHasCandidates(state, action.player, choice.spec, {
    excludeInstanceIds: [card.instanceId],
  })) return "continue";
  // 354.1 / 354.2 — the card has ALREADY moved to the Chain as a Pending Chain
  // Item (state Closed) when the 355 Show Off question is asked (832.1.c.2 points
  // the decision at 355; 355 is step 2, after step 1). The Show Off pause is
  // therefore taken with the Pending item on the Chain, not before the move.
  const origin = moveToPendingChain(state, action, card, def);
  openPlayTimeWindow(state, { playerId: action.player, instanceId: card.instanceId, choices: [choice] });
  state.pendingPlay = { action: { ...action }, playerId: action.player, kind: "show-off", showOffOrigin: origin };
  return "paused";
}

/**
 * 354.1 / 354.2 — step 1 of Playing a card: the card leaves its zone and is
 * appended to the Chain as a PENDING item. Costs are not paid here (step 4),
 * and no Chain Item id counter is consumed: the id is reserved as the next value
 * so the resumed play, which finalizes the same item, gets the same id.
 */
function moveToPendingChain(
  state: GameState,
  action: PlayCardLikeAction,
  card: CardInstance,
  def: CardDefinition | undefined,
): NonNullable<NonNullable<GameState["pendingPlay"]>["showOffOrigin"]> {
  const player = state.players[action.player];
  const origin: NonNullable<GameState["pendingPlay"]>["showOffOrigin"] = { zone: card.zone };
  if (card.zone === "championZone") player.championZone = null;
  else {
    const pile = state.players[card.ownerId][ordinaryPlayPile(card)];
    const index = pile.indexOf(card);
    if (index < 0) throw new Error(`Pending play cannot find ${card.instanceId} in ${card.zone}`);
    pile.splice(index, 1);
    if (card.zone === "banishment") {
      origin.banishment = { index, banishmentPermission: card.banishmentPermission,
        ...(card.banishmentVisit !== undefined && { banishmentVisit: card.banishmentVisit }),
        ...(card.banishedByInstanceId !== undefined && { banishedByInstanceId: card.banishedByInstanceId }) };
      clearBanishmentVisit(card);
    } else if (card.zone === "trash") origin.trashIndex = index;
    else origin.handIndex = index;
  }
  card.zone = "chain";
  state.chain.push({
    executionBindingId: executionBindingFor(state, card.entityId).bindingId,
    chainItemId: `chain-${state.chainItemIdCounter + 1}`,
    instanceId: card.instanceId,
    entityId: card.entityId,
    controllerId: action.player,
    itemType: "spell",
    effectText: def?.ruleBasis ?? card.entityId,
    pending: true,
    resolved: false,
    status: "pending",
    targetInstanceIds: [],
    targetChainItemIds: [],
    repeatPaid: false,
    finalizedOrder: null, // 337.1.b / ChainItem.finalizedOrder: null while Pending
    card,
  });
  return origin;
}

/**
 * Undo of `moveToPendingChain` when the suspended play resumes: the Pending
 * item leaves the Chain and the card returns to its recorded origin. Nothing
 * else changed in between (the show-off answer moves no card), so the resumed
 * play starts from exactly the state the pause began in.
 */
function restoreFromPendingChain(state: GameState, suspended: NonNullable<GameState["pendingPlay"]>): void {
  const origin = suspended.showOffOrigin;
  if (origin === undefined) return;
  const idx = state.chain.findIndex((i) => i.instanceId === suspended.action.instanceId && i.status === "pending");
  if (idx < 0) {
    throw new Error(`restoreFromPendingChain: no Pending Chain Item for ${suspended.action.instanceId} (354.2)`);
  }
  const [item] = state.chain.splice(idx, 1);
  const card = item!.card!;
  card.zone = origin.zone;
  const player = state.players[suspended.playerId];
  if (origin.handIndex !== undefined) player.hand.splice(origin.handIndex, 0, card);
  else if (origin.trashIndex !== undefined) player.trash.splice(origin.trashIndex, 0, card);
  else if (origin.banishment) {
    const { index, ...visit } = origin.banishment;
    Object.assign(card, visit);
    state.players[card.ownerId].banishment.splice(index, 0, card);
  } else player.championZone = card;
}

/** The card's declared name-a-tag clause, if any (759-763; at most one). */
export function declaredNameTagChoice(
  def: CardDefinition | undefined,
): Extract<PlayTimeChoice, { kind: "name-tag" }> | undefined {
  const found = (def?.playTimeChoices ?? []).filter(
    (c): c is Extract<PlayTimeChoice, { kind: "name-tag" }> => c.kind === "name-tag",
  );
  if (found.length > 1) {
    throw new Error(`Naming a tag (763): a card may declare at most one name-tag clause in this slice (got ${found.length})`);
  }
  return found[0];
}

function recordPlayTimeTag(card: CardInstance, def: CardDefinition | undefined, tag: string | undefined): void {
  if (tag === undefined) return;
  if (declaredNameTagChoice(def)?.gainOneOf) card.electedTag = tag;
  else card.namedTag = tag;
}

/**
 * 759-763 / 355.1 - pause the play on its "As you play this, name a tag" question.
 *
 * Same seam as Show Off: the EXISTING play-time window + `pendingPlay`, no second
 * timing. The pause happens BEFORE any resource moves or the card leaves hand, so a
 * play the player cannot finish costs nothing. The answer rides the RESUMED action
 * (`namedTag`), so a finished play never reopens the window. Naming has no "may": the
 * choice is mandatory, so there is never a decline path.
 */
function openPlayNameTag(
  state: GameState,
  action: PlayCardLikeAction,
  card: { instanceId: string },
  def: CardDefinition | undefined,
): "paused" | "continue" {
  if (action.namedTag !== undefined) return "continue";
  const choice = declaredNameTagChoice(def);
  if (choice === undefined) return "continue";
  openPlayTimeWindow(state, { playerId: action.player, instanceId: card.instanceId, choices: [choice] });
  state.pendingPlay = { action: { ...action }, playerId: action.player, kind: "name-tag" };
  return "paused";
}

/** How a printed discard additional cost affects THIS play attempt. */
interface PlayDiscardPlan {
  kind: "play" | "repeat";
  spec: NonNullable<CostSpec["discardCost"]>;
  /** The player has not yet answered the pay/decline question. */
  undecided: boolean;
  /** The pause can be offered: enough OTHER cards in hand to pay in full. */
  offerable: boolean;
  /** Energy reduction to apply to the price actually paid (0 = none). */
  reduction: number;
}

/**
 * Resolve the discard-cost branch for one play attempt.
 *
 * The card being played is excluded from the hand count: it is still in hand
 * while the pause is open, but it cannot pay its own additional cost.
 * `energyReduction` is applied when the cost is actually paid AND when the
 * play is pausable (the resumed path pays it); a declined/unavailable optional
 * cost pays the full printed price.
 */
function playDiscardPlan(
  state: GameState,
  playerId: PlayerId,
  playedInstanceId: string,
  def: CardDefinition | undefined,
  action: BoundPaymentPlay,
): PlayDiscardPlan | undefined {
  const base = def?.cost.discardCost;
  const repeat = action.payRepeat && !action.repeatDiscardPayerIds ? def?.repeatCost?.discardCost : undefined;
  const undecided = !action.discardCostPaid && !action.discardCostDeclined;
  const otherCards = state.players[playerId].hand.filter(
    (card) => card.instanceId !== playedInstanceId,
  ).length;
  const offerable = !!base && undecided && otherCards >= base.count + (repeat?.count ?? 0);
  const reduction = base && (action.discardCostPaid || offerable) ? base.energyReduction ?? 0 : 0;
  if (repeat && !(base && undecided && (offerable || !base.optional))) {
    return { kind: "repeat", spec: { ...repeat, optional: false }, undecided: true, offerable: otherCards >= repeat.count, reduction };
  }
  return base && { kind: "play", spec: base, undecided, offerable, reduction };
}

/** 131.2.a: a cost component never goes below zero. */
function reduceCostEnergy(cost: CostSpec, by: number): CostSpec {
  if (by <= 0 || cost.energy === 0) return cost;
  return { ...cost, energy: Math.max(0, cost.energy - by) };
}

/**
 * Open the discard pause for a play, or report that it may proceed.
 *
 * @returns "paused" when `state.pendingPlay` was written; "continue" when the
 *          play must be paid normally (no cost printed, already paid/declined,
 *          or an optional cost that is simply not offerable).
 * @throws Error when a REQUIRED discard cost cannot be paid in full (422.3). // RULE-DELETED-IN-1.5: 待语义复核
 */
function openPlayDiscardCost(
  state: GameState,
  action: PlayCardLikeAction,
  playedInstanceId: string,
  def: CardDefinition | undefined,
): "paused" | "continue" {
  const plan = playDiscardPlan(state, action.player, playedInstanceId, def, action);
  if (plan === undefined || !plan.undecided) return "continue";
  const opened = beginDiscardCost(
    state,
    { count: plan.spec.count, optional: plan.spec.optional },
    { kind: plan.kind, playerId: action.player, excludeInstanceId: playedInstanceId },
  );
  if (opened) {
    state.pendingPlay = {
      action: plan.kind === "play" ? { ...action, discardCostPaid: true } : { ...action },
      playerId: action.player,
    };
    return "paused";
  }
  if (!plan.spec.optional) {
    throw new Error(
      `play: required discard additional cost cannot be paid (need ${plan.spec.count} card(s) other than the played card) — 422.3`, // RULE-DELETED-IN-1.5: 待语义复核
    );
  }
  // Optional cost that cannot be paid in full is simply not offered (422.3). // RULE-DELETED-IN-1.5: 待语义复核
  return "continue";
}

/**
 * R47 — open the pause for a printed non-discard `additionalCost`.
 *
 * Only "exhaust-unit" exists in the pool (Meditation ogn-048-298: "you may
 * exhaust a friendly unit. If you do, draw 2. Otherwise, draw 1."). 422.3 // RULE-DELETED-IN-1.5: 待语义复核
 * applies by analogy: an additional cost must be completable, so an OPTIONAL
 * cost with no legal unit is simply not offered.
 *
 * @returns "paused" when `state.pendingPlay` was written (kind "exhaust-unit");
 *          "continue" when the play proceeds without it.
 */

type PoolPayment = { amount: number; domain?: string; alsoEnergy: number; energyCredits?: number };

function energyElection(payment: { energyCredits?: number }) {
  return payment.energyCredits === undefined ? {} : { energyCredits: payment.energyCredits };
}

function resumePoolPlay(action: PlayCardLikeAction, payment: PoolPayment): PlayCardLikeAction {
  return { ...action, additionalCostPaid: true, additionalCostDeclined: false,
    ...energyElection(payment), additionalEnergyPaid: payment.domain ? payment.alsoEnergy : payment.amount };
}

function additionalPoolQuotes(state: GameState, action: PlayCardLikeAction): PoolPayment[] {
  const card = findPlayableCard(state, action.player, action.instanceId);
  const def = card && getCardDefinition(card.entityId);
  const spec = def?.cost.additionalCost;
  if (!card || !def || spec?.kind !== "pay-energy" || spec.amount < 1) return [];
  const domain = spec.powerDomain;
  return additionalResourceQuotes(state, action.player, spec).map(quote => {
    let { energy, powerAmount } = quote.cost;
    if (card.cardType === "Unit") {
      const base = unitBeforeWholeDiscount(state, action.player, card, action.battlefieldIndex, action.handUnitPrice);
      const netBase = applyNextCardDiscount(state, action.player, base, "Unit");
      const netTotal = applyNextCardDiscount(state, action.player, addCosts(base, quote.cost), "Unit");
      energy = netTotal.energy - netBase.energy;
      powerAmount = netTotal.powerAmount + (netTotal.surchargePower ?? 0) - netBase.powerAmount - (netBase.surchargePower ?? 0);
    }
    return { ...energyElection(quote), amount: domain ? powerAmount : energy, domain, alsoEnergy: domain ? energy : 0 };
  });
}

function debitPoolQuote(state: GameState, player: PlayerId, quote: PoolPayment, receipt?: PlayPaymentReceipt): boolean {
  if (quote.amount === 0) return quote.alsoEnergy === 0 || payAdditionalEnergy(state, player, quote.alsoEnergy, undefined, 0, receipt);
  return payAdditionalEnergy(state, player, quote.amount, quote.domain, quote.alsoEnergy, receipt);
}

function checkPoolElection(state: GameState, action: PlayCardLikeAction, poolPayment?: PoolPayment): CheckedAction {
  if (!poolPayment) return { valid: false, error: "Invalid optional cost discount election (356.2.b)" };
  const player = state.players[action.player];
  const scratch = { ...state, players: [...state.players] as GameState["players"] };
  scratch.players[action.player] = { ...player, powerPool: { ...player.powerPool } };
  if (!debitPoolQuote(scratch, action.player, poolPayment)) {
    return { valid: false, error: "Rune Pool cannot cover the additional cost (357.1)" };
  }
  const card = findPlayableCard(state, action.player, action.instanceId)!;
  const elected = resumePoolPlay(action, poolPayment);
  const checked: CheckedAction = card.cardType === "Spell" ? checkBoundSpell(scratch, elected, card)
    : card.cardType === "Unit" ? validatePlayUnitAction(scratch, elected, card) : validatePlayGearAction(scratch, elected, card);
  if (!checked.valid) return checked;
  return { ...checked, poolPayment };
}


function pendingAdditionalCostSpec(
  state: GameState,
  action: PlayCardLikeAction,
): CardDefinition["cost"]["additionalCost"] {
  const card = findPlayableCard(state, action.player, action.instanceId);
  const def = card === undefined ? undefined : getCardDefinition(card.entityId);
  return def?.cost.additionalCost;
}

/**
 * Sacrifice (unl-173-219) prints "kill a friendly [Mighty] unit"; the same
 * `kill-unit` runtime is reused, with this filter selecting the candidate set.
 */
function pendingAdditionalKillFilter(
  state: GameState,
  action: PlayCardLikeAction,
) {
  const spec = pendingAdditionalCostSpec(state, action);
  return spec?.kind === "kill-unit" ? spec.filter : undefined;
}

/** R49 — the XP amount of the suspended "spend N XP as an additional cost". */
function pendingAdditionalXpAmount(state: GameState, action: PlayCardLikeAction): number {
  const card = findPlayableCard(state, action.player, action.instanceId);
  const def = card === undefined ? undefined : getCardDefinition(card.entityId);
  const spec = def?.cost.additionalCost;
  return spec !== undefined && spec.kind === "pay-xp" ? spec.amount : 0;
}

/**
 * R49/R85 — base Energy reduction earned by paying a printed additional cost
 * ("If you do, I cost [N] less."): XP (Poppy) and kill-a-friendly-unit/-gear
 * (Dune Devourer rad-125-167). Only the base Energy component is reduced, and
 * every component clamps at zero (131.2.a).
 */
/**
 * LEGEND-23 — "As an additional cost to play a spell, you may exhaust me and three
 * friendly units to reduce the cost of that spell by [2]." Offered only when the
 * Songstress is a Ready Legend you control, three friendly units can be exhausted
 * (422.3), and the spell with its Energy reduced by [2] (clamped at 0, 356.6) is
 * still affordable — the reduction can never make the spell free by itself.
 * Single source for enumeration, validation, apply and the pause. A spell with its
 * own printed additional cost is not offered this option (the two cannot share the
 * one answer slot; see the LEGEND-23 report).
 */
function songstressOfferable(state: GameState, playerId: PlayerId, def: CardDefinition, cost: CostSpec = def.cost): boolean {
  if (def.cardType !== "Spell" || def.cost.additionalCost !== undefined || def.payAnyPowerAtPlay) return false;
  if (songstressPayableUnits(state, playerId).length < SONGSTRESS_UNIT_COUNT) return false;
  const reduced = reduceCostEnergy(cost, SONGSTRESS_ENERGY_REDUCTION);
  return canAffordCost(state.players[playerId], reduced, playPaymentCtx(state, "Spell"));
}

/**
 * LEGEND-23 — the Energy reduction the Songstress option contributes to a spell:
 * paid → [2]; declined → 0; undecided → [2] iff it is offerable (optimistic, like
 * the XP discount, so the pause is reachable and enumeration agrees with it).
 */
function songstressEnergyReduction(
  state: GameState,
  playerId: PlayerId,
  def: CardDefinition | undefined,
  action: { additionalCostPaid?: boolean; additionalCostDeclined?: boolean },
): number {
  if (def === undefined || def.cardType !== "Spell" || def.cost.additionalCost !== undefined) return 0;
  if (action.additionalCostPaid === true) return SONGSTRESS_ENERGY_REDUCTION;
  if (action.additionalCostDeclined === true) return 0;
  return songstressOfferable(state, playerId, def) ? SONGSTRESS_ENERGY_REDUCTION : 0;
}

/** LEGEND-23 — pause a spell on the Songstress option when it is offered (422.3 "you may"). */
function openSongstressAdditionalCost(
  state: GameState,
  action: PlayCardLikeAction,
  def: CardDefinition | undefined,
): "paused" | "continue" {
  if (def === undefined || def.cardType !== "Spell" || def.cost.additionalCost !== undefined) return "continue";
  if (action.additionalCostPaid === true || action.additionalCostDeclined === true) return "continue";
  if (!songstressOfferable(state, action.player, def)) return "continue";
  state.pendingPlay = { action: { ...action }, playerId: action.player, kind: "songstress-exhaust" };
  return "paused";
}

function additionalXpEnergyReduction(
  state: GameState,
  playerId: PlayerId,
  def: CardDefinition | undefined,
  action: { additionalCostPaid?: boolean; additionalCostDeclined?: boolean },
): number {
  // LEGEND-23 — the Songstress option is a Legend's, not the spell's printed cost.
  const songstress = songstressEnergyReduction(state, playerId, def, action);
  if (songstress > 0) return songstress;
  const spec = def?.cost.additionalCost;
  if (spec === undefined) return 0;
  const reduction = "energyReduction" in spec ? spec.energyReduction ?? 0 : 0;
  if (reduction === 0) return 0;
  if (action.additionalCostPaid === true) return reduction;
  if (action.additionalCostDeclined === true) return 0;
  // Undecided: validate/enumerate optimistically when the cost is actually
  // payable, otherwise a player who can only afford the discounted price would
  // never be offered the play at all (the pause would be unreachable).
  if (spec.kind === "pay-xp") {
    return canPayAdditionalXp(state, playerId, spec.amount) ? reduction : 0;
  }
  if (spec.kind === "kill-unit") {
    return canPayKillUnit(state, playerId, spec.filter) ? reduction : 0;
  }
  if (spec.kind === "kill-unit-or-gear") {
    return canPayKillUnitOrGear(state, playerId) ? reduction : 0;
  }
  if (spec.kind === "return-gear") return canPayReturnGear(state, playerId) ? reduction : 0;
  return 0;
}
/**
 * Call to Glory (ogn-207-298) — "If you do, ignore this spell's cost" (356.1 "ignoring
 * its cost"). True when the play's `spend-buff` additional cost is PAID, so the whole
 * printed base cost (Energy and Power) is waived. While the answer is still undecided
 * it is judged optimistically, like the XP discount: a buffed player with no Energy is
 * offered the play and must answer the pause; the answer itself is validated below.
 * A declined answer never waives. Single source for validation, enumeration and apply.
 */
function spellCostWaivedByAdditionalCost(
  state: GameState,
  playerId: PlayerId,
  def: CardDefinition | undefined,
  action: { additionalCostPaid?: boolean; additionalCostDeclined?: boolean },
): boolean {
  const spec = def?.cost.additionalCost;
  if (spec === undefined || spec.kind !== "spend-buff" || spec.ignoresBaseCost !== true) return false;
  if (action.additionalCostPaid === true) return true;
  if (action.additionalCostDeclined === true) return false;
  return canPaySpendBuff(state, playerId);
}

/** The waived base cost: zero Energy and zero Power, same Power domain shape as the printed cost. */
function waivedSpellBaseCost(def: CardDefinition): CostSpec {
  return { energy: 0, powerAmount: 0, powerDomain: def.cost.powerDomain };
}

/**
 * 422.3 — a REQUIRED exhaust-unit / kill-unit additional cost with no legal
 * payer makes the play unplayable. Single source for the message: validate
 * returns it, apply throws it. null = payable, optional, or already decided.
 */
function requiredAdditionalCostBlock(
  state: GameState,
  action: { player: PlayerId; additionalCostPaid?: boolean; additionalCostDeclined?: boolean },
  def: CardDefinition | undefined,
): string | null {
  const spec = def?.cost.additionalCost;
  if (spec === undefined || spec.optional) return null;
  if (action.additionalCostPaid === true || action.additionalCostDeclined === true) return null;
  if (spec.kind === "exhaust-unit" && !canPayExhaustUnit(state, action.player)) {
    return "play: required \"exhaust a friendly unit\" additional cost cannot be paid — no ready friendly unit (422.3)"; // RULE-DELETED-IN-1.5: 待语义复核
  }
  if (spec.kind === "exhaust-legend" && !readyLegendPayers(state, action.player).length) {
    return "The required additional cost needs your ready legend (416.2)";
  }
  if (spec.kind === "kill-unit-or-gear" && !canPayKillUnitOrGear(state, action.player)) {
    return "play: required \"kill a friendly unit or gear\" additional cost cannot be paid — no friendly unit or gear on the Board (422.3)";
  }
  if (spec.kind === "kill-unit" && !canPayKillUnit(state, action.player, spec.filter)) {
    return spec.filter === "mighty"
      ? "play: required \"kill a friendly Mighty unit\" additional cost cannot be paid — no friendly Mighty unit on the Board (422.3)"
      : "play: required \"kill a friendly unit\" additional cost cannot be paid — no friendly unit on the Board (422.3)"; // RULE-DELETED-IN-1.5: 待语义复核
  }
  if (spec.kind === "return-gear" && !canPayReturnGear(state, action.player)) {
    return "play: required \"return a friendly gear to its owner's hand\" additional cost cannot be paid — no friendly gear on the Board (422.3)";
  }
  if (spec.kind === "kill-gear" && !canPayKillGear(state, action.player)) {
    return 'play: required "kill a friendly gear" additional cost cannot be paid — no friendly gear on the Board (356.1)';
  }
  if (spec.kind === "return-unit" && !canPayReturnUnit(state, action.player)) {
    return 'play: required "return a friendly unit to its owner\'s hand" additional cost cannot be paid — no friendly unit on the Board (356.1)';
  }
  if (spec.kind === "spend-buff" && !canPaySpendBuff(state, action.player)) {
    return "play: required \"spend a buff\" additional cost cannot be paid — no buffed friendly unit (422.3)";
  }
  return null;
}

/**
 * F03 — the public answers a suspended play accepts, per pending cost kind
 * (`undefined` = the R46 discard pause). Each set lists exactly the answers that
 * the apply path resumes for that kind; nothing else may proceed meanwhile.
 */
function pendingPlayAnswerTypes(kind: NonNullable<GameState["pendingPlay"]>["kind"]): ReadonlySet<Action["type"]> {
  switch (kind) {
    case "hand-unit-price":
      return new Set<Action["type"]>(["playCard", "cancelPendingPlay"]);
    case undefined:
    case "discard":
      return new Set<Action["type"]>(["chooseDiscardCard", "declineDiscardCost"]);
    case "exhaust-unit":
    case "exhaust-legend":
    case "kill-unit":
    case "kill-unit-or-gear":
    case "kill-gear":
    case "return-unit":
    case "return-gear":
    case "spend-buff":
      return new Set<Action["type"]>(["declineAdditionalCost", "chooseAdditionalCostTarget", "choosePlayTimeOption", "declinePlayTimeOption"]);
    case "pay-energy":
    case "pay-xp":
    case "songstress-exhaust":
      return new Set<Action["type"]>(["declineAdditionalCost", "payAdditionalCost", "choosePlayTimeOption", "declinePlayTimeOption"]);
    case "show-off":
    case "name-tag":
      return new Set<Action["type"]>(["choosePlayTimeOption", "declinePlayTimeOption"]);
  }
}

/** F03 — why a suspended play refuses a non-answer action. */
function pendingPlayRejection(state: GameState, kind: NonNullable<GameState["pendingPlay"]>["kind"]): string {
  if (kind === "name-tag") {
    return `A play-time choice window is open for ${state.playTimeWindow?.instanceId ?? "a card"} (355.1) - ` +
      `name a tag with choosePlayTimeOption before doing anything else (759-763)`;
  }
  if (state.playTimeWindow !== undefined) {
    // WP-A — 355.1 is the more specific reason when a window is open.
    return `A play-time choice window is open for ${state.playTimeWindow.instanceId} (355.1) — ` +
      `answer it with choosePlayTimeOption / declinePlayTimeOption before playing another card`;
  }
  if (kind === undefined || kind === "discard") {
    return "A play is suspended on its discard additional cost — only chooseDiscardCard or declineDiscardCost (or concede) is legal (422.3)"; // RULE-DELETED-IN-1.5: 待语义复核
  }
  return `An additional cost (${kind}) is pending for the suspended play — only its answer (or concede) is legal (422.3)`; // RULE-DELETED-IN-1.5: 待语义复核
}

/** Cost RESULT fields: written only by the engine's resume paths, never by a public action. */
const ENGINE_COST_RESULT_FIELDS = [
  "paymentReceipt",
  "discardCostPaid",
  "discardCostDeclined",
  "discardPayerIds",
  "repeatDiscardPayerIds",
  "additionalEnergyPaid",
  "additionalCostPaid",
  "additionalCostDeclined",
  "additionalCostTargetId",
  "additionalCostTargetIds",
  "showOffRecords",
  "showOffDeclined",
] as const;

/**
 * F01 — the rejection for a public play that supplies an engine-owned cost
 * result field, or null. The engine records these facts itself when a pending
 * cost is answered (422.3 / 131.2); a caller-supplied value would forge a
 * free "paid" or "declined" branch.
 */
function engineCostResultFieldRejection(action: Action): string | null {
  const fields = action as unknown as Record<string, unknown>;
  const field = ENGINE_COST_RESULT_FIELDS.find((name) => fields[name] !== undefined);
  if (field === undefined) return null;
  return `${field} is an engine-owned cost result and cannot be supplied by a public action — ` +
    `the engine records it when the pending cost is answered (422.3 / 131.2)`;
}

/**
 * 422.3 — the required-cost rejection for a playCard action, or null. Used by
 * applyAction to keep its historical throw for this refusal (validate reports
 * the same message as a plain rejection).
 */
function requiredAdditionalCostRejection(state: GameState, action: Action): string | null {
  if (action.type !== "playCard") return null;
  const card = findPlayableCard(state, action.player, action.instanceId);
  if (card === undefined) return null;
  return requiredAdditionalCostBlock(state, action, getCardDefinition(card.entityId));
}

function openPlayAdditionalCost(
  state: GameState,
  action: PlayCardLikeAction,
  def: CardDefinition | undefined,
): "paused" | "continue" {
  const spec = def?.cost.additionalCost;
  if (spec === undefined) return "continue";
  if (action.additionalCostPaid === true || action.additionalCostDeclined === true) return "continue";
  if (spec.kind === "exhaust-unit" || spec.kind === "exhaust-legend") {
    if (!additionalTargetCandidates(state, action.player, spec).length) {
      if (spec.optional) return "continue"; // 422.3: not offerable
      throw new Error(requiredAdditionalCostBlock(state, action, def)!);
    }
    state.pendingPlay = { action: { ...action }, playerId: action.player, kind: spec.kind };
    return "paused";
  }
  // R49 — "you may spend N XP as an additional cost" (Poppy). 422.3: offered // RULE-DELETED-IN-1.5: 待语义复核
  // only when the WHOLE play stays payable — the XP AND the (reduced) base cost.
  if (spec.kind === "pay-xp") {
    const reduced = { ...def!.cost, energy: Math.max(0, def!.cost.energy - (spec.energyReduction ?? 0)) };
    // M1: the BASE cost is judged with the restricted-bucket context (same as the
    // eventual payment); the XP is a separate, non-resource cost.
    if (!canPayAdditionalXp(state, action.player, spec.amount)
        || !canAffordCost(state.players[action.player], reduced, playPaymentCtx(state, def!.cardType))) {
      if (spec.optional) return "continue";
      throw new Error(
        `play: required XP additional cost cannot be paid (need ${spec.amount} XP, have ${state.players[action.player].xp}) — 422.3`, // RULE-DELETED-IN-1.5: 待语义复核
      );
    }
    state.pendingPlay = { action: { ...action }, playerId: action.player, kind: "pay-xp" };
    return "paused";
  }
  // R56 — "As an additional cost to play me, kill a friendly unit."
  // (Cruel Patron ogn-208-298.) 422.3: offered only when a friendly Unit on the // RULE-DELETED-IN-1.5: 待语义复核
  // Board can actually be killed.
  if (spec.kind === "kill-unit") {
    if (!canPayKillUnit(state, action.player, spec.filter)) {
      if (spec.optional) return "continue";
      throw new Error(requiredAdditionalCostBlock(state, action, def)!);
    }
    state.pendingPlay = { action: { ...action }, playerId: action.player, kind: "kill-unit" };
    return "paused";
  }
  if (spec.kind === "kill-unit-or-gear") {
    if (!canPayKillUnitOrGear(state, action.player)) {
      if (spec.optional) return "continue";
      throw new Error(requiredAdditionalCostBlock(state, action, def)!);
    }
    state.pendingPlay = { action: { ...action }, playerId: action.player, kind: "kill-unit-or-gear" };
    return "paused";
  }
  if (spec.kind === "kill-gear" || spec.kind === "return-unit") {
    const payable = spec.kind === "kill-gear"
      ? canPayKillGear(state, action.player)
      : canPayReturnUnit(state, action.player);
    if (!payable) {
      if (spec.optional) return "continue";
      throw new Error(requiredAdditionalCostBlock(state, action, def)!);
    }
    state.pendingPlay = { action: { ...action }, playerId: action.player, kind: spec.kind };
    return "paused";
  }

  // Quartermaster sfd-044-221). Same pause/replay seam; the payment itself is
  // the single return-to-hand primitive.
  if (spec.kind === "return-gear") {
    if (!canPayReturnGear(state, action.player)) {
      if (spec.optional) return "continue";
      throw new Error(requiredAdditionalCostBlock(state, action, def)!);
    }
    state.pendingPlay = { action: { ...action }, playerId: action.player, kind: "return-gear" };
    return "paused";
  }
  // Call to Glory (ogn-207-298) — "you may spend a buff as an additional cost". 422.3: offered only
  // when a friendly Unit carries a buff to spend; an optional cost with none is simply not offered.
  if (spec.kind === "spend-buff") {
    if (!canPaySpendBuff(state, action.player)) {
      if (spec.optional) return "continue";
      throw new Error(requiredAdditionalCostBlock(state, action, def)!);
    }
    state.pendingPlay = { action: { ...action }, playerId: action.player, kind: "spend-buff" };
    return "paused";
  }
  // R48 — "you may pay [N] as an additional cost" (Gust Monk). Paid from the
  // existing Rune Pool only; Runes are never exhausted by this path (167).
  // 422.3: the option is only offered when the WHOLE play stays payable — // RULE-DELETED-IN-1.5: 待语义复核
  // base cost + the additional Energy.
  // M1: the BASE cost is judged with the restricted-bucket context (the same
  // prepay the final payment runs); the additional Energy is paid from the
  // ordinary Rune Pool only and added AFTER the restricted reduction (`extra`),
  // so restricted buckets never fund — nor are double-counted against — it.
  if (!additionalPoolQuotes(state, action).some(payment => checkPoolElection(state, action, payment).valid)) {
    if (spec.optional) return "continue";
    throw new Error("Rune Pool cannot cover the additional cost (357.1)");
  }
  state.pendingPlay = { action: { ...action }, playerId: action.player, kind: "pay-energy" };
  return "paused";
}

function addCosts(a: CostSpec, b: CostSpec): CostSpec {
  // Rule 820.1.c: the Repeat cost is an additional cost paid in the same // RULE-DELETED-IN-1.5: 待语义复核
  // payment step — components sum. A specific-domain Power cost plus a
  // Universal Power cost cannot merge losslessly; the engine's registered
  // cards use matching domains (asserted by tests).
  const domain = a.powerDomain === b.powerDomain ? a.powerDomain
    : a.powerAmount === 0 ? b.powerDomain
    : b.powerAmount === 0 ? a.powerDomain
    : "Universal";
  // 135.2.e.6.c: keep an allowed-domain set only when it is still exact for
  // the summed Power component. A zero-Power side contributes nothing.
  let powerDomains: string[] | undefined;
  if (a.powerAmount === 0) powerDomains = b.powerDomains;
  else if (b.powerAmount === 0) powerDomains = a.powerDomains;
  else if (
    a.powerDomains && b.powerDomains
    && a.powerDomains.length === b.powerDomains.length
    && a.powerDomains.every((d, i) => d === b.powerDomains![i])
  ) {
    powerDomains = a.powerDomains;
  } else if (!a.powerDomains && !b.powerDomains) {
    powerDomains = undefined;
  } else {
    // Mixed/partial sets cannot be merged losslessly — fall back to Universal
    // (same conservative behaviour as the single-domain mismatch above).
    powerDomains = undefined;
  }
  const merged: CostSpec = {
    energy: a.energy + b.energy,
    powerAmount: a.powerAmount + b.powerAmount,
    powerDomain: domain,
  };
  if (powerDomains) merged.powerDomains = powerDomains;
  if (a.surchargePower || b.surchargePower) merged.surchargePower = (a.surchargePower ?? 0) + (b.surchargePower ?? 0);
  return merged;
}

// ─── Spell total-cost payment plan (356/357.1, 820.1.c.1) ───

/** One Power component of a spell's Total Cost with the Domain(s) that may pay it (163.2). */
interface PowerInstruction {
  exactDomain?: boolean;
  /** Cost component named in errors: "cost" (base), "Repeat cost" (820.1.c), "X" (204.3.a, XCOST-1), or "Deflect" (809.1.c). */ // RULE-DELETED-IN-1.5: 待语义复核
  label: "cost" | "Repeat cost" | "X" | "Deflect" | "play surcharge";
  /** Domains allowed to pay this component (135.2.e.6.c allows a multi-domain set). */
  domains: readonly string[];
  /** Printed domain — for diagnostics only; never used to widen the payment. */
  domainLabel: string;
  amount: number;
}

interface SpellPaymentPlan {
  /** 357.1: "pay the combined Energy cost (if any)". */
  energy: number;
  /** Base Power first, then Repeat Power, then Deflect (approved order); each keeps its OWN Domain. */
  powers: PowerInstruction[];
}

/**
 * Build the spell payment plan for one play.
 *
 * Rules 357.1 ("In total, pay the combined Energy cost (if any) and Power cost
 * (if any)") + 820.1.c.1 (the Repeat cost is an Additional Cost paid during the
 * steps of playing the spell) + 809.1.c / 809.1.d (Deflect additional cost):
 *   1. E(base) + E(Repeat) — ONE Energy instruction;
 *   2. P(base) — the base cost's own Domain(s);
 *   3. P(Repeat) — the Repeat cost's own Domain(s).
 *   4. P(Deflect) — Universal Power (amount = deflectTax).
 *
 * 163.2/163.2.a: Power has a Domain. The two Power components are deliberately
 * NOT merged into a single instruction: `addCosts` falls back to "Universal"
 * when the Domains differ, which would let any rune pay a same-Domain cost.
 */
/**
 * XCOST-1 — the Universal Power a "Pay any amount of [rainbow]" Spell pays for X
 * (204.3.a). Shared by validation, apply and enumeration so they price X identically.
 */
function spellXPaymentCost(x: number): CostSpec {
  return { energy: 0, powerAmount: x, powerDomain: "Universal", powerDomains: ["Universal"] };
}

/**
 * XCOST-REBUILD — the X a "Pay any amount of [rainbow]" Spell may pay at SETTLEMENT (204.3.a):
 * the largest value the controller can afford right now, Universal Power from any Domain (163.2.b)
 * and Runes on the Board included, exactly as `payPower` prices it. Enumeration and validation
 * both read this, so they cannot disagree. Monotone in x, so the first unaffordable x ends the scan.
 * Returns -1 when even x = 0 is not affordable (cannot happen for the printed min-0 cards).
 */
function spellXSettlementMax(state: GameState, playerId: PlayerId, min: number): number {
  const player = state.players[playerId];
  const reachable = availableUniversalPower(player);
  let max = -1;
  for (let x = min; x <= reachable; x++) {
    if (!canAffordCost(player, spellXPaymentCost(x))) break;
    max = x;
  }
  return max;
}

function spellQuoteParts(state: GameState, action: PlayCardLikeAction, def: CardDefinition, card: CardInstance, instructedCost?: CostSpec) {
  const player = action.player;
  const discard = playDiscardPlan(state, player, action.instanceId, def, action);
  const waived = spellCostWaivedByAdditionalCost(state, player, def, action);
  const printed = waived ? waivedSpellBaseCost(def) : instructedCost ?? def.cost;
  let surchargeEnergy = 0;
  let surchargePower = reactionPlaySurcharge(state, player, card, action.battlefieldIndex, def);
  for (const source of boardUnitsOrGears(state, player === 0 ? 1 : 0)) {
    for (const id of rulesTextSources(state, source)) {
      const increase = getCardDefinition(id)?.opposingSpellSurcharge;
      if (!increase || (increase.whileInCombat && !isCombatParticipant(state, source))) continue;
      surchargeEnergy += increase.energy;
      surchargePower += (increase.power ?? 0) + (source.empowered ? increase.universalPowerWhileEmpowered ?? 0 : 0);
    }
  }
  const increased = surchargeEnergy ? { ...printed, energy: printed.energy + surchargeEnergy } : printed;
  const printedReduction = waived || (instructedCost && def.ledgerCostReduction) ? 0 : costReductionFor(state, player,
    increased === def.cost ? def : { ...def, cost: increased });
  const reduction = (discard?.reduction ?? 0) + printedReduction + (waived ? 0 : additionalXpEnergyReduction(state, player, def, action));
  const repeat = effectiveRepeatCost(state, player, def, reduceCostEnergy(printed, reduction));
  const units = controlledBoardUnits(state, player);
  const bearers = units.flatMap(unit => rulesTextBindings(state, unit)
    .filter(binding => getCardDefinition(binding.entityId)?.friendlySpellTargetDiscount === "chooseSelf")
    .map(binding => ({ targetId: unit.instanceId, sourceId: binding.effectTextSourceId ?? unit.instanceId })));
  const fields = state.battlefields.filter(field => getCardDefinition(field.cardEntityId)?.friendlySpellTargetDiscount === "chooseUnitHere");
  const discounts = units.flatMap(unit => spellDiscountsFrom(unit, state));
  discounts.push(...playEnergyDiscounts(state, player, card, { hasFlow: hasFlowCost(card.entityId) || hasGrantedFlow(state, card) }));
  return { base: increased, reduction, repeat, surchargePower, discard, discounts, bearers, fields };
}

type SpellQuote = ReturnType<typeof spellQuote>;

export function* spellPriceVariants<Play extends { instanceId: string; targetDiscountEnergyIds?: string[] }>(play: Play, quoteFor: (play: Play) => SpellQuote) {
  const quote = quoteFor(play);
  function* prices(action: Play, first: SpellQuote) {
    for (const variant of [first, ...first.alternatives]) {
      yield { play: variant.spellPrice ? { ...action, spellPrice: variant.spellPrice } : action, quote: { ...variant, alternatives: [] } };
    }
  }
  yield* prices(play, quote);
  const subsets: string[][] = [[]];
  for (const bearer of quote.receipt.targetDiscounts?.powerIds ?? []) {
    for (const subset of subsets.slice()) {
      const targetDiscountEnergyIds = [...subset, bearer];
      subsets.push(targetDiscountEnergyIds);
      const elected = { ...play, targetDiscountEnergyIds };
      yield* prices(elected, quoteFor(elected));
    }
  }
}

function checkDiscardPayment(state: GameState, answer: Extract<Action, { type: "chooseDiscardCard" }>): CheckedAction {
  const valid = validateDiscardChoice(state, answer);
  const pending = state.pendingDiscard;
  const play = state.pendingPlay?.action;
  if (!valid.valid || pending?.kind !== "cost" || !play) return valid;
  const origin = state.pendingPlay?.spellOrigin;
  const card = origin ? instructedSpellCard(state, origin, play.instanceId) : findPlayableCard(state, answer.player, play.instanceId);
  if (!card) return { valid: false, error: "Suspended card missing" };
  if (card.cardType === "Unit" && play.addReactions?.length) {
    return validatePlayCardAction(state, { ...play, discardCostPaid: true, discardCostDeclined: false });
  }
  if (card.cardType !== "Spell") return valid;
  const payers = [...pending.picked, answer.instanceId];
  const elected: BoundPaymentPlay = pending.resume?.kind === "repeat"
    ? { ...play, repeatDiscardPayerIds: payers, discardCostDeclined: !play.discardCostPaid }
    : { ...play, discardCostPaid: true, discardCostDeclined: false, discardPayerIds: payers };
  return origin ? validatePlaySpellAction(state, elected, card, origin.cost) : checkBoundSpell(state, elected, card);
}

function checkBoundSpell(state: GameState, play: PlayCardLikeAction, card: CardInstance): CheckedAction {
  const funded = validateWithAddReactionProbe(state, play, (probe, action) => {
    const checked = validatePlaySpellAction(probe, action, card);
    return checked.quote ? { ...checked, quote: { ...checked.quote, action: play } } : checked;
  });
  return funded ?? validatePlaySpellAction(state, play, card);
}

function spellQuote(state: GameState, action: BoundPaymentPlay, def: CardDefinition, parts: ReturnType<typeof spellQuoteParts>) {
  const reduction = parts.reduction + (def.chosenTargetEnergyReduction?.(state, action.player, action.targetInstanceIds ?? []) ?? 0);
  const first = orderedSpellQuote(state, action, def, parts, reduction, false);
  const alternatives: (typeof first)[] = [];
  if (reduction > 0 && parts.discounts.some(discount => discount.minimumEnergy > 0)) {
    const other = orderedSpellQuote(state, action, def, parts, reduction, true);
    if (other.totalPrice.energy !== first.totalPrice.energy) {
      first.spellPrice = first.totalPrice;
      other.spellPrice = other.totalPrice;
      alternatives.push(other);
    }
  }
  if (alternatives.length && action.spellPrice) {
    const selected = [first, ...alternatives].find(option => option.totalPrice.energy === action.spellPrice!.energy &&
      option.totalPrice.powerAmount === action.spellPrice!.powerAmount);
    if (selected) return { ...selected, alternatives: [] };
    return { ...first, alternatives: [], error: "Invalid discount-order price (356.4.e)" };
  }
  return { ...first, alternatives };
}

function orderedSpellQuote(state: GameState, action: BoundPaymentPlay, def: CardDefinition, parts: ReturnType<typeof spellQuoteParts>, reduction: number, floorsFirst: boolean) {
  // Start with the base set by the payer election, then apply chosen-target adjustments before checking affordability.
  let base = floorsFirst ? parts.base : reduceCostEnergy(parts.base, reduction);
  let repeat = action.payRepeat ? electedOptionalCost(state, action.player, parts.repeat, action.keywordEnergyCredits) : undefined;
  const extraElections: readonly RepeatElection[] = action.repeatElections ?? action.grantedRepeats ?? [];
  const extraCosts: CostSpec[] = [];
  const validDestination = (projected: CardDefinition, targets: readonly string[], destination: "base" | number | undefined) =>
    projected.requiresMoveDestination ? spellMoveDestinations(state, projected, targets, action.player).some(field => field === (destination ?? action.moveDestination))
      : destination === undefined;
  let extraError: string | undefined;
  const repeatMode = action.repeatChosenModes?.[0] ?? action.chosenMode;
  const validField = (projected: CardDefinition, targets: readonly string[], field: number | undefined) => projected.requiresBattlefieldChoice
    ? isBattlefieldIndex(state, field) && isValidBattlefieldChoice(state, projected, field, action.player, targets)
    : field === undefined;
  if (repeat && !spellModeError(def, repeatMode)) {
    const projected = withSpellMode(def, repeatMode);
    const targets = action.repeatTargetInstanceIds?.[0] ?? action.targetInstanceIds ?? [];
    if (!validDestination(projected, targets, action.repeatMoveDestination)) extraError = "Invalid primary Repeat Move destination";
    if (!validField(projected, targets, action.repeatBattlefieldChoice)) extraError = "Invalid primary Repeat battlefield choice";
  } else if (repeat || action.repeatMoveDestination !== undefined || action.repeatBattlefieldChoice !== undefined) {
    extraError = "Invalid primary Repeat choices";
  }
  if (action.repeatElections && (!def.repeatCosts || action.grantedRepeats || !extraElections.length)) extraError = "Invalid printed Repeat elections";
  if (action.grantedRepeats && (def.repeatCosts || !extraElections.length)) extraError = "Invalid granted Repeat elections";
  const grantCount = extraElections.filter(election => election.printedCostIndex === undefined).length;
  if (grantCount > 0 && grantCount > additionalBaseCostRepeatCount(state, action.player, def)) extraError = "Invalid number of granted Repeat elections";
  const selectedPrices = new Set<number>();
  if (def.distinctRepeatModes) {
    const modes = [action.chosenMode, ...(repeat ? action.repeatChosenModes ?? [action.chosenMode] : []),
      ...extraElections.map(election => election.mode ?? action.chosenMode)];
    if (new Set(modes).size !== modes.length) extraError = "Repeat mode already chosen";
  }
  const targets = [...deflectableTargetIds(def.targets, action.targetInstanceIds ?? [])];
  for (const election of extraElections) {
    const mode = election.mode ?? action.chosenMode;
    if (spellModeError(def, mode) || !Array.isArray(election.targets)) { extraError = "Invalid Repeat choices"; break; }
    const projected = withSpellMode(def, mode);
    const index = election.printedCostIndex;
    if (index !== undefined) {
      if (!action.repeatElections || !Number.isSafeInteger(index) || !def.repeatCosts?.[index] || selectedPrices.has(index)) {
        extraError = "Invalid printed Repeat cost index"; break;
      }
      selectedPrices.add(index);
    }
    const cost = electedOptionalCost(state, action.player, extraRepeatPrice(state, action.player, def, index), election.keywordEnergyCredits);
    const valid = validateTargetChoice(state, projected, election.targets, action.player, unpaidTargetRuleInForce(state, action.player, projected, action));
    if (!cost || !valid.valid || !validDestination(projected, election.targets, election.moveDestination) || !validField(projected, election.targets, election.battlefieldChoice) || firstRestrictionViolation(state, state.imposedTargetRestrictions, election.targets)) { extraError = "Invalid Repeat election"; break; }
    extraCosts.push(cost);
    targets.push(...deflectableTargetIds(projected.targets, election.targets));
  }
  if (repeat) {
    const repeatMode = action.repeatChosenModes?.[0];
    const repeatDef = repeatMode && !spellModeError(def, repeatMode) ? withSpellMode(def, repeatMode) : def;
    for (const set of action.repeatTargetInstanceIds ?? (action.repeatChosenModes ? [] : [action.targetInstanceIds ?? []])) {
      targets.push(...deflectableTargetIds(repeatDef.targets, set));
    }
  }
  let tax = deflectTaxForTargets(state, action.player, targets, def.entityId);
  let surchargePower = parts.surchargePower;
  const applyDiscount = (source: { energy: number; power: number; minimumEnergy: number }) => {
    let energy = energySaved(base.energy + (repeat?.energy ?? 0) + extraCosts.reduce((sum, cost) => sum + cost.energy, 0), source);
    let power = source.power;
    const discount = (component: CostSpec): CostSpec => {
      const reduced = { ...reduceCostEnergy(component, energy), powerAmount: Math.max(0, component.powerAmount - power) };
      energy -= component.energy - reduced.energy;
      power -= component.powerAmount - reduced.powerAmount;
      return reduced;
    };
    base = discount(base);
    if (repeat) repeat = discount(repeat);
    for (const [index, cost] of extraCosts.entries()) extraCosts[index] = discount(cost);
    const deflectDiscount = Math.min(tax, power);
    tax -= deflectDiscount;
    surchargePower = Math.max(0, surchargePower - (power - deflectDiscount));
  };
  if (floorsFirst) {
    for (const source of parts.discounts) if (source.minimumEnergy > 0) applyDiscount(source);
    base = reduceCostEnergy(base, reduction);
  }
  for (const source of parts.discounts) if (!floorsFirst || source.minimumEnergy === 0) applyDiscount(source);
  const matched = parts.bearers.filter(bearer => targets.includes(bearer.targetId)).map(bearer => bearer.sourceId);
  const battlefields = parts.fields.filter(field => field.units.some(unit => unit.controllerId === action.player &&
    !unit.hidden && isUnitInstance(unit) && targets.includes(unit.instanceId))).map(field => field.index);
  const energyIds = action.targetDiscountEnergyIds ?? [];
  if (new Set(energyIds).size !== energyIds.length || energyIds.some(id => !matched.includes(id))) {
    extraError ??= "Invalid chosen-target Energy discount election";
  }
  const powerIds = matched.filter(id => !energyIds.includes(id));
  if (matched.length || battlefields.length) {
    applyDiscount({ energy: matched.length - powerIds.length, power: powerIds.length + battlefields.length, minimumEnergy: 0 });
  }
  const gross = extraCosts.reduce(addCosts, { energy: base.energy + (repeat?.energy ?? 0), powerAmount: base.powerAmount + (repeat?.powerAmount ?? 0) + tax + surchargePower, powerDomain: "Universal" });
  const net = applyNextCardDiscount(state, action.player, gross, "Spell");
  if (gross !== net) applyDiscount({ energy: gross.energy - net.energy, power: gross.powerAmount - net.powerAmount, minimumEnergy: 0 });
  const player = state.players[action.player];
  const ctx = playPaymentCtx(state, "Spell");
  const additionalPower = def.payAnyPowerAtPlay ? action.additionalPowerPaid ?? 0 : 0;
  const grossPlan = spellPaymentPlan(base, repeat, tax, surchargePower + additionalPower, extraCosts);
  const powerError = action.additionalPowerPaid !== undefined && (!def.payAnyPowerAtPlay || !Number.isSafeInteger(action.additionalPowerPaid) || action.additionalPowerPaid < 0);
  const error = extraError ?? (powerError ? "Invalid additional Power election" : parts.discard?.undecided && !parts.discard.offerable && !parts.discard.spec.optional
    ? `Cannot pay the required discard cost (423.2.a)`
    : action.payRepeat && !repeat ? `Card ${def.name} has no Repeat cost to pay (rule 820)`
    : selectSpellPaymentPlan(player, ctx, def.name, grossPlan));
  const receipt = {
    paidCost: { ...base },
    ...(!action.repeatElections && def.requiresBattlefieldChoice && (repeat || extraCosts.length) && {
      repeatBattlefieldChoices: [...(repeat ? [action.repeatBattlefieldChoice!] : []), ...extraElections.map(election => election.battlefieldChoice!)],
    }),
    ...((action.repeatMoveDestination !== undefined || extraElections.some(election => election.moveDestination !== undefined)) && {
      repeatMoveDestinations: [...(repeat ? [action.repeatMoveDestination ?? null] : []), ...extraElections.map(election => election.moveDestination ?? null)],
    }),
    ...((matched.length || battlefields.length) && { targetDiscounts: { energyIds: [...energyIds], powerIds, battlefields } }),
    ...((repeat || tax > 0 || surchargePower > 0) && { paidPowerComponents: {
      ...(surchargePower > 0 && { surcharge: surchargePower }),
      ...(repeat && { repeat: { amount: repeat.powerAmount, domains: repeat.powerDomains ?? [repeat.powerDomain] } }), deflect: tax,
    } }),
    ...(repeat && { grantedRepeatEnergyPaid: repeat.energy }),
    ...(extraCosts.length > 0 && {
      repeatPaid: true,
      grantedRepeatEnergyPaid: (repeat?.energy ?? 0) + extraCosts.reduce((sum, cost) => sum + cost.energy, 0),
    }),
    ...(action.repeatElections && extraCosts.length > 0 && {
      paidRepeatElections: extraCosts.map((cost, index) => {
        const { targets, mode, moveDestination, battlefieldChoice, printedCostIndex, keywordEnergyCredits } = extraElections[index]!;
        return { targets: [...targets], mode: mode ?? action.chosenMode, ...(moveDestination !== undefined && { moveDestination }), ...(battlefieldChoice !== undefined && { battlefieldChoice }), cost: { ...cost,
          ...(cost.powerDomains && { powerDomains: [...cost.powerDomains] }) },
          ...(printedCostIndex !== undefined && { printedCostIndex }), ...(keywordEnergyCredits !== undefined && { keywordEnergyCredits }) };
      }),
    }),
    ...(action.grantedRepeats && extraCosts.length > 0 && {
      repeatTargets: [...(repeat ? action.repeatTargetInstanceIds ?? [action.targetInstanceIds ?? []] : []), ...extraElections.map(election => election.targets)].map(set => [...set]),
      ...(action.chosenMode && { repeatModes: [...(repeat ? action.repeatChosenModes ?? [action.chosenMode] : []), ...extraElections.map(election => election.mode ?? action.chosenMode!)] }),
      additionalRepeatCostsPaid: extraCosts,
    }),
    ...(action.additionalCostTargetId && { costPayerIds: [action.additionalCostTargetId] }),
    ...(action.discardPayerIds && { discardPayerIds: [...action.discardPayerIds] }),
    ...(action.repeatDiscardPayerIds && { repeatDiscardPayerIds: [...action.repeatDiscardPayerIds] }),
  };
  const creationEventCost = parts.discounts.length || receipt.targetDiscounts ? base : def.cost;
  const totalPrice = { energy: net.energy, powerAmount: net.powerAmount + additionalPower };
  const spellPrice = def.repeatCosts || parts.bearers.length || parts.fields.length ? totalPrice : undefined;
  return { action, base, repeat, ctx, grossPlan, receipt, creationEventCost, error, spellPrice, totalPrice };
}

function prepaySpellPlan(player: PlayerState, ctx: PaymentContext, plan: SpellPaymentPlan): SpellPaymentPlan {
  if (!player.restrictedPool) return plan;
  const { energy } = applyRestrictedPrepay(player, ctx, { energy: plan.energy, powerAmount: 0, powerDomains: [] });
  const powers = plan.powers.flatMap(part => {
    const { powerAmount } = applyRestrictedPrepay(player, ctx, { energy: 0, powerAmount: part.amount, powerDomains: part.domains, exactDomain: part.exactDomain });
    return powerAmount ? [{ ...part, amount: powerAmount }] : [];
  });
  return { energy, powers };
}

export function paySpellQuote(state: GameState, playerId: PlayerId, def: CardDefinition, quote: SpellQuote, additionalEnergyPaid = 0): void {
  if (quote.error !== null) throw new Error(`applyPlaySpell: ${quote.error}`);
  const player = state.players[playerId];
  const snapshot = snapshotPayment(player);
  try {
    const plan = prepaySpellPlan(player, quote.ctx, quote.grossPlan);
    if (plan.energy > 0 && !payEnergy(player, plan.energy)) {
      throw new Error(`applyPlaySpell: payEnergy failed for ${def.name} (need ${plan.energy} Energy)`);
    }
    for (const part of plan.powers) {
      if (!payPower(player, part.domains, part.amount, undefined, part.exactDomain)) {
        throw new Error(`applyPlaySpell: payPower failed for ${def.name} ${part.label} (need ${part.amount} ${part.domainLabel} Power)`);
      }
    }
  } catch (error) {
    restorePayment(player, snapshot);
    throw error;
  }
  const energySpent = quote.base.energy + (quote.receipt.grantedRepeatEnergyPaid ?? 0) + additionalEnergyPaid;
  recordSpellEnergySpentThisTurn(state, playerId, energySpent);
}

function spellPaymentPlan(base: CostSpec, repeat?: CostSpec, deflectTax = 0, surchargePower = 0, extraRepeats: CostSpec[] = []): SpellPaymentPlan {
  const parts: Array<[PowerInstruction["label"], CostSpec | undefined]> = [
    ["cost", base],
    ["Repeat cost", repeat],
    ...extraRepeats.map((cost): ["Repeat cost", CostSpec] => ["Repeat cost", cost]),
    ["play surcharge", { energy: 0, powerAmount: surchargePower, powerDomain: "Universal" }],
  ];
  const powers: PowerInstruction[] = [];
  for (const [label, c] of parts) {
    if (!c || c.powerAmount <= 0) continue; // 163.2.b: a zero Power component has no Domain
    powers.push({
      label,
      domains: c.powerDomains ?? [c.powerDomain],
      domainLabel: c.powerDomain,
      amount: c.powerAmount,
    });
  }
  if (deflectTax > 0) {
    powers.push({
      label: "Deflect",
      domains: ["Universal"],
      domainLabel: "Universal",
      amount: deflectTax,
    });
  }
  return { energy: base.energy + (repeat?.energy ?? 0) + extraRepeats.reduce((sum, cost) => sum + cost.energy, 0), powers };
}

/**
 * First Power instruction the player cannot actually pay, or null.
 *
 * Runs the real `payPower` primitive against a throw-away copy of the Rune
 * Board / Rune Deck / Rune Pool, so validation and execution share ONE payment
 * routine (same Domain rule, same right-to-left recycling order, same
 * all-or-nothing behaviour). Energy needs no simulation here: `payEnergy` only
 * exhausts runes (164.2.a) and an exhausted rune can still be Recycled for // RULE-DELETED-IN-1.5: 待语义复核
 * Power (164.2.b), so paying Energy never removes Power capacity. // RULE-DELETED-IN-1.5: 待语义复核
 */
function firstUnaffordablePower(
  player: PlayerState,
  powers: readonly PowerInstruction[],
): PowerInstruction | null {
  if (powers.length === 0) return null;
  const scratch: PlayerState = {
    ...player,
    runeBoard: player.runeBoard.map((r) => ({ ...r })),
    runeDeck: player.runeDeck.map((r) => ({ ...r })),
    powerPool: { ...player.powerPool },
  };
  for (const p of powers) {
    if (!payPower(scratch, p.domains, p.amount, undefined, p.exactDomain)) return p;
  }
  return null;
}

/**
 * Affordability gate shared by enumeration, validation and apply.
 */
function selectSpellPaymentPlan(player: PlayerState, ctx: PaymentContext, name: string, plan: SpellPaymentPlan): string | null {
  const check = (candidate: SpellPaymentPlan) => spellCostError(player, name, player.restrictedPool
    ? prepaySpellPlan({ ...player, restrictedPool: { ...player.restrictedPool } }, ctx, candidate)
    : candidate);
  const error = check(plan);
  if (error === null || plan.powers.length < 2 || plan.powers.every(part =>
    part.domains.length === 1 && part.domains[0] === plan.powers[0]!.domains[0])) return error;

  const remaining = new Map<string, number>();
  const reserved: PowerInstruction[] = [];
  const flexible: PowerInstruction[] = [];
  for (const part of plan.powers) {
    const domain = part.domains[0];
    if (!domain || part.domains.length !== 1 || domain === "Universal") {
      flexible.push(part);
      continue;
    }
    if (!remaining.has(domain)) {
      const requested = plan.powers.reduce((total, cost) => total +
        (cost.domains.length === 1 && cost.domains[0] === domain ? cost.amount : 0), 0);
      const restricted = peekRestrictedPrepay(player, ctx, { energy: 0, powerDomains: [domain], powerAmount: requested, exactDomain: true });
      remaining.set(domain, requested - restricted.powerAmount + (player.powerPool[domain] ?? 0) + getAvailablePower(player, domain));
    }
    const available = remaining.get(domain)!;
    const amount = Math.min(part.amount, available);
    remaining.set(domain, available - amount);
    if (amount) reserved.push({ ...part, amount, exactDomain: true });
    if (part.amount > amount) flexible.push({ ...part, amount: part.amount - amount });
  }
  if (!reserved.length || !flexible.length) return error;
  const powers = [...reserved, ...flexible];
  if (check({ ...plan, powers }) !== null) return error;
  plan.powers = powers;
  return null;
}

function spellCostError(
  player: PlayerState,
  name: string,
  plan: SpellPaymentPlan,
): string | null {
  const power = plan.powers.reduce((sum, part) => sum + part.amount, 0);
  const first = plan.powers[0];
  const sameDomains = first && plan.powers.every(part => part.domains.length === first.domains.length && part.domains.every(domain => first.domains.includes(domain)));
  const label = sameDomains ? first.domainLabel : "Universal";
  if (!canAffordCost(player, { energy: plan.energy, powerAmount: power, powerDomain: label, ...(sameDomains && { powerDomains: [...first.domains] }) })) {
    const deflectPart = plan.powers.find((p) => p.label === "Deflect");
    if (deflectPart) {
      return `Cannot afford ${name} (Deflect requires ${deflectPart.amount} Universal Power)`;
    }
    return `Cannot afford ${name} (need ${plan.energy} Energy${power > 0 ? ` + ${power} ${label} Power` : ""})`;
  }
  const bad = firstUnaffordablePower(player, plan.powers);
  if (bad) {
    if (bad.label === "Deflect") {
      return `Cannot afford ${name} (Deflect requires ${bad.amount} Universal Power)`;
    }
    return `Cannot afford ${name} (${bad.label} needs ${bad.amount} ${bad.domainLabel} Power; Power Domains are not interchangeable, rule 163.2)`;
  }
  return null;
}

// ─── Play Card: Units (349/355.2/359.2) ──────────────────────

type UnitPlayCandidate = Pick<CardInstance, "cardType" | "entityId" | "tags" | "keywords" | "ambushScope">;

function hasBattlefieldPlayPermission(
  state: GameState,
  playerId: PlayerId,
  card: UnitPlayCandidate,
  self: "playableToOpenBattlefield" | "playableToLoneEnemy",
  friendly: "grantsOpenBattlefieldPlayToFriendlyUnits" | "grantsLoneEnemyPlayToFriendlyUnits",
): boolean {
  if (getCardDefinition(card.entityId)?.[self]) return true;
  if (!isUnitInstance(card)) return false;
  const grants = (u: CardInstance): boolean =>
    isUnitInstance(u) &&
    u.hidden !== true &&
    u.controllerId === playerId &&
    getCardDefinition(u.entityId)?.[friendly] === true;
  return (
    state.players.some((p) => p.base.some(grants)) ||
    state.battlefields.some((b) => b.units.some(grants))
  );
}

/**
 * Rule 355.2.a: the inherent restriction of playing Units — "By default,
 * Valid locations include the controller's Base or a Battlefield the
 * controller controls" (813.3.a confirms this for Units with Reaction).
 * Rule 355.2.b: effects may grant permission to other locations — Ambush
 * (822.1.b) is such a permission; see the ambushScope doc in types.
 */
export function canPlayUnitToBattlefield(
  state: GameState,
  playerId: PlayerId,
  card: UnitPlayCandidate,
  bfIndex: number,
  paid = false,
  receipt?: PlayPaymentReceipt,
): boolean {
  const bf = state.battlefields[bfIndex];
  if (!permitsPlayDestination(state, playerId, card, bfIndex)) return false;
  if (!bf) return false;

  // A Battlefield-scoped static prohibition: the location is removed from every
  // Unit play's choices for BOTH players, before the control/Ambush permissions
  // below can grant it.
  if (getCardDefinition(bf.cardEntityId)?.unitsCannotBePlayedHere === true) return false;
  if (nextPlayEffects(state, playerId, "Unit").some(effect => effect.anyBattlefield)) return true;
  // ven-157-166 Dragon Roost — 355.2.b: the Roost's additional cost grants a Dragon
  // the Roost as a play location, whoever controls it (the fee is the permission).
  // Only the paid play reaches this branch; the default path below is unchanged.
  if (paid && bf.cardEntityId === DRAGON_ROOST_ENTITY_ID
    && isDragonIdentity(card.entityId, card.tags ?? [])) return true;
  if (bf.controllerId === playerId) return true; // 355.2.a
  if (getCardDefinition(card.entityId)?.playableToAttackedBattlefield &&
      state.activeShowdown?.battlefieldIndex === bfIndex && state.activeShowdown.combat && bf.attackerId === playerId) return true;


  // "You may play me to an open battlefield." An open Battlefield has no Units
  // and no controller.
  if (bf.controllerId === null && !bf.units.some(isFaceUpUnit) &&
      hasBattlefieldPlayPermission(state, playerId, card, "playableToOpenBattlefield", "grantsOpenBattlefieldPlayToFriendlyUnits")) {
    return true;
  }
  if (bf.units.filter(unit => isFaceUpUnit(unit) && unit.controllerId !== playerId).length === 1 &&
      hasBattlefieldPlayPermission(state, playerId, card, "playableToLoneEnemy", "grantsLoneEnemyPlayToFriendlyUnits")) {
    return true;
  }
  // G1-D — 355.2.b: "You may play me to an occupied enemy battlefield." Enemy =
  // controlled by the opponent (170.11.b); occupied = a face-up Unit is present
  // (170.11.a; a facedown card is not a Unit).
  if (
    getCardDefinition(card.entityId)?.playableToOccupiedEnemyBattlefield === true &&
    occupiedEnemyBattlefield(state, bf.index, playerId)
  ) {
    return true;
  }

  const keywords = card.keywords ?? [];
  if (!keywords.includes("Ambush")) return false;
  const payment = getCardDefinition(card.entityId)?.cost.additionalCost;
  if (payment?.kind === "kill-unit" && payment.ambushToPayerBattlefield &&
      receipt?.some(entry => entry.kind === "payer" && entry.payment === "kill-unit" && entry.battlefieldIndex === bfIndex)) return true;

  // 822.1.b: a battlefield where you control Units
  if (bf.units.some(unit => isFaceUpUnit(unit) && unit.controllerId === playerId)) return true;

  // 822.1.d: card text expanded Ambush (e.g. "enemy units" scope)
  if (card.ambushScope === "enemyUnits" && bf.units.some(unit => isFaceUpUnit(unit) && unit.controllerId !== playerId)) {
    return true;
  }

  return false;
}

/**
 * 431.3 (旧 430.3) — 带 Add Reaction 的动作如何校验。
 *
 * 校验必须是**只读**的，但"能不能付得起"取决于这些 Add 先执行之后的状态。
 * 做法：在一次性克隆上真的执行它们（走生产代码，不复制逻辑），再用去掉
 * `addReactions` 的同一动作对克隆后的状态重跑原校验器。真实状态一个字节都不动；
 * 任何失败都原样冒泡成 validation error。
 */
function validateWithAddReactionProbe<T extends { player: PlayerId; addReactions?: AddReactionRequest[] }, Result extends ValidationResult>(
  state: GameState,
  action: T,
  validate: (state: GameState, action: T) => Result,
): Result | { valid: false; error: string } | null {
  const adds = action.addReactions;
  if (adds === undefined || adds.length === 0) return null;
  const probe = structuredClone(state);
  try {
    executeAddReactions(probe, action.player, adds);
  } catch (error) {
    return { valid: false, error: (error as Error).message };
  }
  const { addReactions: _ignored, ...rest } = action;
  return validate(probe, rest as T);
}

function fundedActionOffers<T extends { player: PlayerId; addReactions?: AddReactionRequest[] }>(
  state: GameState, action: T, validate: (state: GameState, action: T) => ValidationResult,
): T[] {
  const requests = permanentAddReactions(state, action.player);
  const singles = requests.map(request => ({ ...action, addReactions: [request] })).filter(offer => validate(state, offer).valid);
  if (singles.length) return singles;
  const combined: AddReactionRequest[] = [];
  for (const request of requests) {
    if (combined.some(add => add.instanceId === request.instanceId)) continue;
    combined.push(request);
    if (combined.length < 2) continue;
    const funded = { ...action, addReactions: [...combined] };
    if (validate(state, funded).valid) return [funded];
  }
  return [];
}

function canOfferReactionUnit(state: GameState, playerId: PlayerId, card: CardInstance, field?: number): boolean {
  if (field !== undefined && !canPlayUnitToBattlefield(state, playerId, card, field)) return false;
  const def = getCardDefinition(card.entityId);
  if (requiredAdditionalCostBlock(state, { player: playerId }, def) !== null) return false;
  if (card.zone === "hand" && def?.alternateHandPrice) return true;
  return !def?.registrationOnly &&
    canAffordCost(state.players[playerId], unitPlayCostFor(state, playerId, card, field).cost, playPaymentCtx(state, "Unit"));
}

function reactionAccelerateElections(state: GameState, play: Action): Action[] {
  if (play.type !== "playCard" || !nextPlayEffects(state, play.player, "Unit").some(effect => effect.accelerate)) return [];
  const card = findPlayableCard(state, play.player, play.instanceId);
  if (card?.cardType !== "Unit") return [];
  const cost = accelerateCostForPlay(state, card, ordinaryPlayOrigin(card), play.player)!;
  return optionalCostQuotes(state, play.player, cost).map(quote => ({ ...play, payAccelerate: true as const, ...keywordElection(quote) }))
    .filter(elected => validatePlayCardAction(state, elected).valid);
}

function alternateHandPriceDiagnostic(state: GameState, player: PlayerId, card: CardInstance,
  spec = getCardDefinition(card.entityId)?.alternateHandPrice): LegalActionDiagnostic | undefined {
  if (!spec) return;
  const spent = turnLedgerCount(state, player, "maxEnergySpentOnSpell");
  if (spent >= spec.minEnergySpentOnSpell) return;
  return { code: "alternate-hand-price-unavailable", player, instanceId: card.instanceId,
    reason: `Alternate hand price requires ${spec.minEnergySpentOnSpell} Energy spent on a single spell this turn (highest paid: ${spent})` };
}

function handUnitPriceOffers(state: GameState, card: CardInstance, declaration: PlayCardLikeAction): PlayCardLikeAction[] {
  return (["printed", "alternate"] as const).flatMap(handUnitPrice => {
    const play = { ...declaration, handUnitPrice };
    const checked = validatePlayUnitAction(state, play, card);
    if (!checked.valid) return [];
    return [{ ...play, ...(checked.unitBase && { price: unitResourcePrice(checked.unitBase, checked.unitAccelerate) }) }];
  });
}

function unitPlayElections(state: GameState, plays: Action[]): Action[] {
  return plays.flatMap<Action>(play => {
    if (play.type !== "playCard") return [play];
    const card = findPlayableCard(state, play.player, play.instanceId);
    if (!card) return [play];
    const def = getCardDefinition(card.entityId);
    const elections = [play];
    if (def?.entryReadyPayment) {
      const paid = { ...play, payEntryReady: true as const };
      if (validatePlayUnitAction(state, paid, card).valid) elections.push(paid);
    }
    return immobileEntryElections(def, card.zone === "hand" && def?.alternateHandPrice ? elections.flatMap(elected => handUnitPriceOffers(state, card, elected)) : elections);
  });
}

function validatePlayCardAction(
  state: GameState,
  action: PlayCardLikeAction,
): CheckedAction {
  const addProbe = validateWithAddReactionProbe(state, action, (funded, play) => {
    const result = validatePlayCardAction(funded, play);
    return result.quote ? { ...result, quote: { ...result.quote, action } } : result;
  });
  if (addProbe !== null) return addProbe;

  // WP-A — 355.1: a play-time choice window that is still open is an
  // OUTSTANDING task. No new card may be played until it is answered; the one
  // exception is the resuming play of the SAME card, which carries its answer
  // (the window is closed by the apply path when that play is executed).
  const windowBlock = playTimeWindowBlocksPlay(state, action);
  if (windowBlock !== null && action.playTimeChoices === undefined && action.playTimeDeclined === undefined
      && action.additionalCostPaid === undefined && action.additionalCostDeclined === undefined) {
    return { valid: false, error: windowBlock };
  }

  const card = findPlayableCard(state, action.player, action.instanceId);
  if (!card) {
    return { valid: false, error: `Card ${action.instanceId} not in hand` };
  }

  if (action.grantedFlow ? !hasGrantedFlow(state, card) : card.zone === "trash" && ![...ordinaryPlayCards(state, action.player)].includes(card)) {
    return { valid: false, error: "No permission for this play from Trash" };
  }
  const definition = getCardDefinition(card.entityId);
  const registration = definition?.registrationOnly;
  if (!validImmobileEntry(definition, action.enterReadyImmobile)) return { valid: false, error: "Unavailable immobile entry election" };
  if ((action.handUnitPrice !== undefined || action.price !== undefined) &&
      (card.cardType !== "Unit" || card.zone !== "hand" || !definition?.alternateHandPrice ||
        (action.handUnitPrice !== "printed" && action.handUnitPrice !== "alternate"))) {
    return { valid: false, error: "Price election requires a unit in hand that offers the elected price" };
  }
  if (action.payEntryReady && card.cardType !== "Unit") return { valid: false, error: "Entry-ready payment requires a unit" };
  if (registration) return { valid: false, error: `UnsupportedCard [${card.entityId}]: ${registration.status}` };

  // XCOST-REBUILD — 204.3.a: a Spell's "Pay any amount" X is a Cost within the Instructions, chosen
  // and paid at settlement (chooseSpellX). A play never carries an X, for any card: refused, never ignored.
  if (action.handGearCreditId !== undefined && (card.cardType !== "Gear" || card.zone !== "hand")) {
    return { valid: false, error: "A hand Gear credit requires a Gear in hand" };
  }
  if (action.gearDiscountSourceIds !== undefined && card.cardType !== "Gear") {
    return { valid: false, error: "Only a Gear play can elect a Gear discount" };
  }
  if (action.x !== undefined) {
    return { valid: false, error: `${card.entityId}: x is not a play-time payment; a Spell's X is chosen at settlement (chooseSpellX, rule 204.3.a)` };
  }

  // B5b — the paid fact is produced only by ANSWERING the pending optional cost
  // (payAdditionalCost / chooseAdditionalCostTarget, which deduct it, 131.2 /
  // 422.3). A top-level play that already claims "paid" would take the paid
  // branch with nothing spent. Resumed plays are applied directly and never
  // reach this validator.
  if (action.keywordEnergyCredits !== undefined && !action.payRepeat && !action.payAccelerate) return { valid: false, error: "No keyword cost was elected" };
  if (action.energyCredits !== undefined) return { valid: false, error: "Elect the optional discount when answering the additional cost" };
  if (action.additionalCostPaid === true && state.pendingPlay === undefined) {
    return {
      valid: false,
      error: "additionalCostPaid is set only by paying the pending optional additional cost (131.2 / 422.3); the play must pause for payAdditionalCost",
    };
  }

  // M6 / 759-763: the named tag is produced only by ANSWERING the open name-tag window
  // (choosePlayTimeOption). Resumed plays never reach this validator, so a tag on a
  // top-level play is a player-supplied bypass of the window - refused, not honoured.
  if ((action as { namedTag?: unknown }).namedTag !== undefined) {
    return {
      valid: false,
      error: "namedTag is set only by answering the play-time name-a-tag window (355.1 / 763); the play must pause for choosePlayTimeOption",
    };
  }

  // 355.10.c.1: the payer of a cost within the instruction is chosen AT
  // RESOLUTION. A play action that still carries the retired play-time field
  // is rejected explicitly — never silently ignored.
  if ("instructionCostChoices" in action) {
    return {
      valid: false,
      error: "The payer of a cost within the instruction is chosen at resolution (chooseInstructionCost), not at play (rule 355.10.c.1 / 740.4.a.1)",
    };
  }

  // Round 18 Stream C — [Accelerate]: the extra cost exists only on cards that
  // print the keyword. A `payAccelerate:true` on any other card (Unit, Spell or
  // Gear) is rejected here — it must never buy a free ready entry.
  if (
    action.payAccelerate === true &&
    !(card.cardType === "Unit"
      && accelerateAdditionalCostFor(state, action.player, card, ordinaryPlayOrigin(card)) !== undefined)
  ) {
    return {
      valid: false,
      error: `Card ${card.entityId} does not have [Accelerate]; payAccelerate is not a legal choice`,
    };
  }

  if ((action.grantedRepeats || action.repeatElections || action.repeatBattlefieldChoice !== undefined) && card.cardType !== "Spell") return { valid: false, error: "Only a spell may Repeat" };
  if (action.chosenMode !== undefined && card.cardType !== "Spell") {
    // R85 — 403.2: only a choose-one spell takes a mode; a Unit or Gear never does.
    return { valid: false, error: `${card.entityId} has no modes; chosenMode is not a legal choice (403.2)` };
  }
  if (card.cardType === "Unit") {
    // core-20261009: 355.5.b / 355.9 — a Unit play with no targets
    // cannot elect targets for a later played/attack/defend ability.
    if ((action.targetInstanceIds?.length ?? 0) > 0 && !getCardDefinition(card.entityId)?.targets.length) {
      return { valid: false, error: `${card.entityId} has no play targets (355.9)` };
    }
    return validatePlayUnitAction(state, action, card);
  }
  // ven-157-166 — the Dragon Roost payment exists only for a Dragon Unit. Any other
  // card carrying it is rejected here, never silently played as an ordinary play.
  if (action.payDragonRoost === true) {
    return { valid: false, error: `payDragonRoost is only a legal choice for a Dragon Unit (ven-157-166); ${card.entityId} is not one` };
  }
  if (card.cardType === "Spell") {
    if (getCardDefinition(card.entityId)?.chooseModes && !state.playTimeWindow?.chooseModes) {
      if (Object.keys(action).some(key => !["type", "player", "instanceId", "grantedFlow"].includes(key)) || state.playTimeWindow) {
        return { valid: false, error: "Start the mode selection before committing choices (355.3)" };
      }
      return modeBundleOffers(state, action.player, card).length ? { valid: true } : { valid: false, error: "No legal mode selection (355.3)" };
    }
    return validatePlaySpellAction(state, action, card);
  }
  if (card.cardType === "Gear") {
    return validatePlayGearAction(state, action, card);
  }
  return { valid: false, error: `Card type "${card.cardType}" not yet supported (only Unit, Spell and Gear)` };
}

/**
 * R46 — validate declining an optional discard additional cost. Declining is
 * only legal while that option is actually open, and only when the SAME play
 * still passes validation paying its full printed cost (no reduction, no
 * "if you paid" effect).
 */
function validateDeclineDiscardCostAction(
  state: GameState,
  action: { type: "declineDiscardCost"; player: PlayerId },
): ValidationResult {
  const pending = state.pendingDiscard;
  if (pending?.kind !== "cost") {
    return { valid: false, error: "No discard additional cost is pending (422.3)" }; // RULE-DELETED-IN-1.5: 待语义复核
  }
  if (pending.optional !== true) {
    return { valid: false, error: "A required discard additional cost cannot be declined (423.2.a / 422.3)" }; // RULE-DELETED-IN-1.5: 待语义复核
  }
  const suspended = state.pendingPlay;
  if (suspended === undefined) {
    return { valid: false, error: "No play is suspended on a discard additional cost (R46)" };
  }
  if (pending.playerId !== action.player || suspended.playerId !== action.player) {
    return { valid: false, error: `Only player ${suspended.playerId} may decline this discard additional cost` };
  }
  const declined: PlayCardLikeAction = {
    ...suspended.action,
    discardCostPaid: false,
    discardCostDeclined: true,
  };
  const origin = suspended.spellOrigin;
  const card = origin ? instructedSpellCard(state, origin, declined.instanceId) : findPlayableCard(state, action.player, declined.instanceId);
  const check = card?.cardType === "Spell"
    ? origin ? validatePlaySpellAction(state, declined, card, origin.cost) : checkBoundSpell(state, declined, card)
    : validatePlayCardAction(state, declined);
  if (!check.valid) {
    return {
      valid: false,
      error: `Cannot decline the optional discard additional cost: the full printed cost is not payable (${check.error})`,
    };
  }
  return check;
}

function physicalPayersFor(state: GameState, suspended: NonNullable<GameState["pendingPlay"]>, player: PlayerId): string[] {
  return suspended.kind === "kill-unit"
    ? killUnitCandidates(state, player, pendingAdditionalKillFilter(state, suspended.action))
    : suspended.kind === "kill-unit-or-gear"
      ? killUnitOrGearCandidates(state, player)
      : suspended.kind === "kill-gear"
        ? killGearCandidates(state, player)
        : suspended.kind === "return-unit"
          ? returnUnitCandidates(state, player)
          : suspended.kind === "return-gear"
            ? returnGearCandidates(state, player)
            : suspended.kind === "spend-buff"
              ? spendBuffCandidates(state, player)
              : additionalCostExhaustUnitCandidates(state, player);
}

function validateChooseAdditionalCostTargetAction(
  state: GameState,
  action: { type: "chooseAdditionalCostTarget"; player: PlayerId; instanceId: string },
): CheckedAction {
  const suspended = state.pendingPlay;
  if (
    suspended?.kind !== "exhaust-unit" &&
    suspended?.kind !== "kill-unit" &&
    suspended?.kind !== "kill-unit-or-gear" &&
    suspended?.kind !== "kill-gear" &&
    suspended?.kind !== "return-unit" &&
    suspended?.kind !== "return-gear" &&
    suspended?.kind !== "spend-buff"
  ) {
    return { valid: false, error: "No \"exhaust a friendly unit\" additional cost is pending (422.3)" }; // RULE-DELETED-IN-1.5: 待语义复核
  }
  if (suspended.playerId !== action.player) {
    return { valid: false, error: `Only player ${suspended.playerId} may answer this additional cost` };
  }
  const candidates = physicalPayersFor(state, suspended, action.player);
  if (!candidates.includes(action.instanceId)) {
    return {
      valid: false,
      error: `Instance ${action.instanceId} is not a legal additional-cost target (a ready friendly unit, 422.3)`, // RULE-DELETED-IN-1.5: 待语义复核
    };
  }
  const card = findPlayableCard(state, action.player, suspended.action.instanceId);
  if (!card) return { valid: false, error: `Card ${suspended.action.instanceId} not in hand` };
  if (card.cardType === "Spell") {
    return checkBoundSpell(state, { ...suspended.action,
      additionalCostPaid: true, additionalCostDeclined: false, additionalCostTargetId: action.instanceId }, card);
  }
  return { valid: true };
}

function validateDeclineAdditionalCostAction(
  state: GameState,
  action: { type: "declineAdditionalCost"; player: PlayerId },
): ValidationResult {
  const suspended = state.pendingPlay;
  if (suspended?.kind !== "exhaust-unit" && suspended?.kind !== "pay-energy" && suspended?.kind !== "pay-xp" && suspended?.kind !== "kill-unit" && suspended?.kind !== "kill-unit-or-gear" && suspended?.kind !== "kill-gear" && suspended?.kind !== "return-unit" && suspended?.kind !== "return-gear" && suspended?.kind !== "spend-buff" && suspended?.kind !== "songstress-exhaust") {
    return { valid: false, error: "No additional cost is pending (422.3)" }; // RULE-DELETED-IN-1.5: 待语义复核
  }
  if (suspended.playerId !== action.player) {
    return { valid: false, error: `Only player ${suspended.playerId} may decline this additional cost` };
  }
  // LEGEND-23 — "you may exhaust me and three friendly units" is optional. Declining
  // resumes the spell at its full printed cost, which must still be payable (422.3).
  if (suspended.kind === "songstress-exhaust") {
    const card = findPlayableCard(state, action.player, suspended.action.instanceId);
    const def = card === undefined ? undefined : getCardDefinition(card.entityId);
    if (def !== undefined && !canAffordCost(state.players[action.player], def.cost, playPaymentCtx(state, "Spell"))) {
      return {
        valid: false,
        error: "Cannot decline the Songstress additional cost: the full printed cost is not payable (422.3)",
      };
    }
    return { valid: true };
  }


  // play this, …") cost is part of the total cost and has no decline. Only a
  // "you may …" cost (403.1) opens the yes/no. Read the spec structurally from
  // the suspended play's card so the pause kind alone never decides: Sacrifice
  // (kill-unit) and Legion Quartermaster (return-gear) are both mandatory.
  // Absent/unreadable spec = refuse (no silent fallback).
  const spec = pendingAdditionalCostSpec(state, suspended.action);
  if (spec === undefined) {
    return {
      valid: false,
      error: "Cannot decline the additional cost: the suspended play declares no additional cost (422.3)",
    };
  }
  if (spec.optional !== true) {
    return {
      valid: false,
      error: `The ${spec.kind} additional cost is required and cannot be declined (131.2/356.1, 422.3)`,
    };
  }

  // payable when the optional cost is declined (same reasoning as XP).
  // Call to Glory: declining "spend a buff" must leave the full printed cost payable too.
  const card = findPlayableCard(state, action.player, suspended.action.instanceId);
  if (!card) return { valid: false, error: "Suspended card missing" };
  if (card.cardType === "Spell") {
    const result = checkBoundSpell(state, { ...suspended.action, additionalCostPaid: false, additionalCostDeclined: true }, card);
    return result.valid ? result : { valid: false, error: `Cannot decline the additional cost: the full printed cost is not payable (${result.error})` };
  }
  if (card.cardType === "Unit" && (suspended.kind === "pay-energy" || suspended.action.addReactions?.length ||
      (spec.kind === "return-gear" && spec.energyReduction))) {
    return validatePlayUnitAction(state, { ...suspended.action, additionalCostPaid: false, additionalCostDeclined: true }, card);
  }
  if (suspended.kind === "kill-unit" || suspended.kind === "kill-unit-or-gear" || suspended.kind === "kill-gear" || suspended.kind === "return-unit" || suspended.kind === "return-gear") {
    const card = findPlayableCard(state, action.player, suspended.action.instanceId);
    const def = card === undefined ? undefined : getCardDefinition(card.entityId);
    if (def !== undefined && !canAffordCost(state.players[action.player], def.cost)) {
      return {
        valid: false,
        error: "Cannot decline the additional cost: the full printed cost is not payable (422.3)",
      };
    }
  }
  // The printed cost is "you may", but declining must still leave a payable
  // play (422.3): with the XP discount in play the printed cost may be out of // RULE-DELETED-IN-1.5: 待语义复核
  // reach, and then the only legal answer is to pay.
  if (suspended.kind === "pay-xp") {
    const card = findPlayableCard(state, action.player, suspended.action.instanceId);
    const def = card === undefined ? undefined : getCardDefinition(card.entityId);
    const player = state.players[action.player];
    if (def !== undefined && !canAffordCost(player, def.cost)) {
      return {
        valid: false,
        error: "Cannot decline the XP additional cost: the full printed cost is not payable (422.3)", // RULE-DELETED-IN-1.5: 待语义复核
      };
    }
    // B5b — declining makes the UNPAID target rule the one in force. A target
    // legal only under the paid widening (Conscription: > 3 Might) cannot
    // survive a decline (355.9 / 359.3.e.5).
    if (def !== undefined && unpaidTargetRuleInForce(state, action.player, def, { additionalCostDeclined: true })) {
      const targetCheck = validateTargetChoice(state, def, suspended.action.targetInstanceIds ?? [], action.player, true);
      if (!targetCheck.valid) {
        return {
          valid: false,
          error: `Cannot decline the XP additional cost: ${targetCheck.error} (the unpaid target rule applies, 355.9)`,
        };
      }
    }
  }
  return { valid: true };
}

/** R48 — pay the suspended "pay [N] as an additional cost" (Gust Monk). */
function validatePayAdditionalCostAction(
  state: GameState,
  action: Extract<Action, { type: "payAdditionalCost" }>,
): ValidationResult {
  const suspended = state.pendingPlay;
  if (action.energyCredits !== undefined && suspended?.kind !== "pay-energy") {
    return { valid: false, error: "No optional resource election is pending" };
  }
  // LEGEND-23 — the Songstress multi-select: one answer names the whole three-unit set.
  if (suspended?.kind === "songstress-exhaust") {
    if (suspended.playerId !== action.player) {
      return { valid: false, error: `Only player ${suspended.playerId} may pay this additional cost` };
    }
    const named = validateSongstressUnitSet(state, action.player, action.instanceIds);
    if (!named.valid) return named;
    return { valid: true };
  }
  if (action.instanceIds !== undefined) {
    return { valid: false, error: "instanceIds is only meaningful for the Songstress additional cost (LEGEND-23)" };
  }
  if (suspended?.kind === "pay-xp") {

    if (suspended.playerId !== action.player) {
      return { valid: false, error: `Only player ${suspended.playerId} may pay this additional cost` };
    }
    const xpAmount = pendingAdditionalXpAmount(state, suspended.action);
    if (!canPayAdditionalXp(state, action.player, xpAmount)) {
      return { valid: false, error: `Not enough XP for the additional ${xpAmount} XP (422.3)` }; // RULE-DELETED-IN-1.5: 待语义复核
    }
    return { valid: true };
  }
  if (suspended?.kind !== "pay-energy") {
    return { valid: false, error: "No Energy additional cost is pending (422.3)" }; // RULE-DELETED-IN-1.5: 待语义复核
  }
  if (suspended.playerId !== action.player) {
    return { valid: false, error: `Only player ${suspended.playerId} may pay this additional cost` };
  }
  return checkPoolElection(state, suspended.action, additionalPoolQuotes(state, suspended.action).find(payment => payment.energyCredits === action.energyCredits));
}
/**
 * WP-A / 355.1 — commit ONE open play-time choice.
 *
 * The answer must belong to the open window, be still uncommitted, and — for a
 * target-based cost — name a legal candidate. Every rejection is explicit; the
 * engine never fills in a default. The actual payment runs through the same
 * primitives as the legacy actions, invoked by the apply path.
 */
function validateChoosePlayTimeOptionAction(
  state: GameState,
  action: Extract<Action, { type: "choosePlayTimeOption" }>,
): ValidationResult {
  const window = state.playTimeWindow;
  if (window === undefined) {
    return { valid: false, error: "No play-time choice window is open (355.1)" };
  }
  if (window.playerId !== action.player) {
    return { valid: false, error: `Only player ${window.playerId} may answer this play-time window (355.1)` };
  }
  if (window.committed) {
    return { valid: false, error: "The play-time choice window is already committed — it does not reopen (355.1)" };
  }
  const choice = window.choices.find((c) => c.id === action.choiceId);
  if (choice === undefined) {
    return { valid: false, error: `Play-time choice ${action.choiceId} is not part of this window (355.1)` };
  }
  // The paused play must still be the one this window belongs to.
  const suspended = state.pendingPlay;
  if (suspended === undefined || suspended.playerId !== action.player
      || suspended.action.instanceId !== window.instanceId) {
    return { valid: false, error: "The window's play is not suspended (355.1) — validation/apply divergence" };
  }
  if (action.energyCredits !== undefined && !(choice.kind === "additional-cost" && choice.costKind === "energy")) {
    return { valid: false, error: "No optional resource election is pending" };
  }
  if (choice.kind === "name-tag") {
    // 763 / 763.1: the tag must exist. The WHOLE table is legal (not just the capped
    // enumeration); anything else is refused as-is - never normalised or corrected.
    const tagError = namedTagError(action.namedTag, choice.gainOneOf);
    if (tagError !== null) return { valid: false, error: tagError };
    if (action.instanceId !== undefined) {
      return { valid: false, error: `Naming a tag takes no instanceId (759-763)` };
    }
    return { valid: true };
  }
  if (choice.kind === "additional-cost" && choice.costKind === "energy") {
    if (action.instanceId !== undefined || action.namedTag !== undefined) return { valid: false, error: "Unexpected additional cost target" };
    return validatePayAdditionalCostAction(state, { type: "payAdditionalCost", player: action.player, ...energyElection(action) });
  }
  if (action.namedTag !== undefined) {
    return { valid: false, error: `Play-time choice ${choice.id} does not name a tag (763)` };
  }
  if (choice.kind === "show-off") {
    // 832.1.c / FAQ Radiance 2026-10-26: the pick must be a SHOWABLE object.
    // `commitShowOffAnswer` is the same validator the apply path runs, so
    // validation and apply cannot disagree; a facedown card is refused with
    // its own rule reference instead of a generic "not a candidate".
    if (action.instanceId === undefined) {
      return { valid: false, error: `Show Off ${choice.id} needs an instanceId (832.1.c)` };
    }
    const answer = commitShowOffAnswer(state, action.player, choice.spec, [action.instanceId], {
      excludeInstanceIds: [suspended.action.instanceId],
    });
    if (!answer.ok) return { valid: false, error: answer.error };
    return { valid: true };
  }
  if (choice.kind === "additional-cost" && (choice.costKind === "exhaust-unit" || choice.costKind === "kill-unit")) {
    if (action.instanceId === undefined) {
      return { valid: false, error: `Play-time choice ${choice.id} needs a target instanceId (355.1)` };
    }
    const candidates = choice.costKind === "kill-unit"
      ? killUnitCandidates(state, action.player)
      : additionalCostExhaustUnitCandidates(state, action.player);
    if (!candidates.includes(action.instanceId)) {
      return { valid: false, error: `Instance ${action.instanceId} is not a legal target for ${choice.id} (422.3)` }; // RULE-DELETED-IN-1.5: 待语义复核
    }
  }
  if (choice.kind === "additional-cost" && choice.costKind === "xp") {
    const amount = choice.amount ?? 0;
    const payable = canPayAdditionalXp(state, action.player, amount);
    if (!payable) {
      return { valid: false, error: `Player ${action.player} cannot pay the additional ${amount} ${choice.costKind} (422.3)` }; // RULE-DELETED-IN-1.5: 待语义复核
    }
  }
  return { valid: true };
}

/**
 * WP-A / 355.1.a — decline an OPTIONAL play-time choice. Declining a required
 * choice is rejected: the play must pay it or not happen at all.
 */
function validateDeclinePlayTimeOptionAction(
  state: GameState,
  action: { type: "declinePlayTimeOption"; player: PlayerId; choiceId: string },
): ValidationResult {
  const window = state.playTimeWindow;
  if (window === undefined) {
    return { valid: false, error: "No play-time choice window is open (355.1)" };
  }
  if (window.playerId !== action.player) {
    return { valid: false, error: `Only player ${window.playerId} may answer this play-time window (355.1)` };
  }
  if (window.committed) {
    return { valid: false, error: "The play-time choice window is already committed — the decline is final (355.1)" };
  }
  const choice = window.choices.find((c) => c.id === action.choiceId);
  if (choice === undefined) {
    return { valid: false, error: `Play-time choice ${action.choiceId} is not part of this window (355.1)` };
  }
  if (!choice.optional) {
    return { valid: false, error: `Play-time choice ${choice.id} is not optional and cannot be declined (355.1.a)` };
  }
  return { valid: true };
}

/**
 * ven-157-166 Dragon Roost — can the [rainbow][rainbow] fee be paid AFTER the base
 * cost (and [Accelerate])? The fee is a separate Universal Power payment and is
 * never merged into the base cost: `addCosts` would widen a specific Domain to
 * Universal. The check runs on a simulated copy that pays the parts in the SAME
 * order `applyPlayUnit` pays them (all Energy first, then all Power; base with
 * restricted prepay, plus Accelerate), so the two checks cannot double-spend one
 * rune pool and cannot disagree about which runes are still ready.
 */
function canAffordDragonRoostFee(
  player: PlayerState,
  baseCost: CostSpec,
  ctx: PaymentContext,
  fee: CostSpec,
  accelerateCost?: CostSpec,
): boolean {
  return canAffordWithPowerFees(player, baseCost, ctx, fee.powerAmount, accelerateCost);
}

export function canAffordWithPowerFees(
  player: PlayerState, baseCost: CostSpec, ctx: PaymentContext | undefined,
  universalFee: number, extra?: CostSpec, entryReadyDomain?: string,
): boolean {
  const sim = structuredClone(player);
  const unitPay = ctx ? prepayRestricted(sim, baseCost, ctx) : baseCost;
  if (unitPay.energy > 0 && !payEnergy(sim, unitPay.energy)) return false;
  if (extra && extra.energy > 0 && !payEnergy(sim, extra.energy)) return false;
  if (unitPay.powerAmount > 0
    && !payPower(sim, baseCost.powerDomains ?? baseCost.powerDomain, unitPay.powerAmount)) return false;
  if (extra && extra.powerAmount > 0 && !payPower(sim, extra.powerDomains ?? extra.powerDomain, extra.powerAmount)) return false;
  if (entryReadyDomain && !payPower(sim, entryReadyDomain, 1)) return false;
  return payPower(sim, "Universal", universalFee + (baseCost.surchargePower ?? 0));
}

function validatePlayUnitAction(
  state: GameState,
  action: PlayCardLikeAction,
  card: CardInstance,
): CheckedAction {
  if (!permitsPlayDestination(state, action.player, card, action.battlefieldIndex)) {
    return { valid: false, error: "Illegal unit play destination" };
  }
  const funded = validateWithAddReactionProbe(state, action, (probe, play) => validatePlayUnitAction(probe, play, card));
  if (funded) return funded;
  // P1 fail-closed: an unregistered Unit is never silently played as vanilla.
  // The test-only escape (RIFTBOUND_ALLOW_SYNTHETIC_IDS=1) keeps the legacy
  // projected-Energy path for synthetic fixtures; production stays strict.
  if (getCardDefinition(card.entityId) === undefined && !syntheticIdsAdmittedFor(state.admission)) {
    return { valid: false, error: unsupportedCardMessage(card.entityId, "Unit") };
  }
  // Round 26 Stream A — [Ambush] Reaction entry (822.1.b / 813.2).
  // In a Closed State (338.1.a.2) or a Showdown (347.1) an AMBUSH Unit played
  // to a battlefield where this player controls Units is Reaction-timed, so
  // the ordinary Neutral-only gates below (phase / turn player / Closed State /
  // Showdown) must not apply. The timing contract is delegated to the shared
  // helper; cost and location legality still run through the unchanged code
  // below. A card WITHOUT [Ambush] keeps the original gates and their original
  // messages — this entry adds a permission, it never relaxes a refusal. The
  // Neutral Open path is byte-identical: `getAmbushReactionWindow` reports
  // `neutralOpen` there and the original gates run as before.
  const window = getAmbushReactionWindow(state, action.player);
  const ambushReaction = (window.timing === "closed" || window.timing === "showdown")
    && isAmbushUnit(card);
  if (ambushReaction) {
    const timing = validateAmbushReactionTiming(state, action);
    if (!timing.valid) {
      // A card printing BOTH [Ambush] and [Reaction] keeps the ordinary
      // Reaction permissions (813.1.c.1 / 813.3.a) when the Ambush grant
      // does not apply; a card with only [Ambush] keeps its original error.
      if (!isReactionUnit(card)) return timing;
      const alt = validateReactionUnitTiming(state, action,
        (c, bfIndex) => canPlayUnitToBattlefield(state, action.player, c, bfIndex));
      if (!alt.valid) return timing;
    }
  } else if ((window.timing === "closed" || window.timing === "showdown") && isReactionUnit(card)) {
    // Round 40: a Unit printing [Reaction] (813.1.c.1 / 813.2 / 813.3.a).
    const timing = validateReactionUnitTiming(state, action,
      (c, bfIndex) => canPlayUnitToBattlefield(state, action.player, c, bfIndex));
    if (!timing.valid) return timing;
  } else {
    // Units can only be played in a Neutral Open Main Phase by the turn
    // player (316.5, 331.1.a, 343.1.a).
    if (state.phase !== "main") {
      return { valid: false, error: `Cannot play a unit in "${state.phase}" phase (must be main)` };
    }
    if (isClosedState(state)) {
      return { valid: false, error: "Cannot play cards during a Closed State (rule 331.1.a)" };
    }
    if (state.activeShowdown !== null) {
      return { valid: false, error: "Cannot play units during a Showdown (rule 343.1.a)" };
    }
    if (action.player !== state.turnPlayerId) {
      return { valid: false, error: "Only the turn player can play cards" };
    }
  }

  // 356/357: Energy (163.1) and Power (163.2) are checked against the
  // definition's printed cost (131/356.1) — the SINGLE source of truth shared
  // with apply/enumerate. card.energy is projection data, never authority.
  // Round 18 Stream C — [Accelerate]: when requested, the SAME total includes
  // the optional additional cost (1 Energy + 1 designated-Domain Power).
  const player = state.players[action.player];
  const def = getCardDefinition(card.entityId);
  if (card.zone === "hand" && def?.alternateHandPrice) {
    if (!action.handUnitPrice) return handUnitPriceOffers(state, card, action).length
      ? { valid: true } : { valid: false, error: "No legal hand price for this unit play" };
    if (action.handUnitPrice === "alternate") {
      const diagnostic = alternateHandPriceDiagnostic(state, action.player, card, def.alternateHandPrice);
      if (diagnostic) return { valid: false, error: diagnostic.reason };
    }
  }

  // turn." Same derivation as the enumeration gate above.
  if (def?.playableFromOwnTurn !== undefined &&
      ownTurnNumber(state, action.player) < def.playableFromOwnTurn) {
    return {
      valid: false,
      error: `${def.name} can't be played before your turn ${def.playableFromOwnTurn} (ogn-119-298)`,
    };
  }
  const payAccelerate = action.payAccelerate === true;
  const electedAccelerate = payAccelerate
    ? electedOptionalCost(state, action.player, accelerateAdditionalCostFor(state, action.player, card, ordinaryPlayOrigin(card)), action.keywordEnergyCredits)
    : undefined;
  if (payAccelerate && electedAccelerate === undefined) {
    // Defensive: validatePlayCardAction already rejected non-Accelerate cards.
    return {
      valid: false,
      error: `Card ${card.entityId} does not have [Accelerate]; payAccelerate is not a legal choice`,
    };
  }
  // R46 — Brazen Buccaneer: "if you do, reduce my cost by [2]". The reduction
  // is part of the SAME cost computation as validation/enumeration/apply.
  const discardPlan = playDiscardPlan(state, action.player, card.instanceId, def, action);
  if (discardPlan?.undecided && !discardPlan.offerable && !discardPlan.spec.optional) {
    return {
      valid: false,
      error: `Cannot play ${def?.name ?? card.entityId}: its required discard additional cost cannot be paid (need ${discardPlan.spec.count} card(s) other than the played card, rule 422.3)`, // RULE-DELETED-IN-1.5: 待语义复核
    };
  }
  const requiredBlock = requiredAdditionalCostBlock(state, action, def);
  if (requiredBlock !== null) return { valid: false, error: requiredBlock };
  const spec = def?.cost.additionalCost;
  const ids = action.additionalCostTargetIds ?? (action.additionalCostTargetId ? [action.additionalCostTargetId] : undefined);
  if (def && usesElectedPayment(spec) && !action.additionalCostDeclined) {
    if (!action.additionalCostPaid) {
      for (const election of additionalCostVariants(state, action.player, def, true)) {
        if (validatePlayUnitAction(state, { ...action, ...election }, card).valid) return { valid: true };
      }
      return { valid: false, error: "No affordable physical payment election" };
    }
    if (!ids || !legalPayerSet(state, action.player, spec, ids)) return { valid: false, error: "Invalid physical payment election" };
  }
  const { cost: base, accelerate: accelerateCost } = unitPlayCostFor(state, action.player, card, action.battlefieldIndex,
    { ids, accelerate: electedAccelerate, handUnitPrice: action.handUnitPrice });
  const adjustedBaseCost = reduceCostEnergy(base, (discardPlan?.reduction ?? 0) + additionalXpEnergyReduction(state, action.player, def, action));
  if (action.price !== undefined && stableStringify(action.price) !== stableStringify(unitResourcePrice(adjustedBaseCost, accelerateCost))) {
    return { valid: false, error: "The price does not match the elected hand price" };
  }
  if (action.payEntryReady) {
    const domain = entryReadyPaymentDomain(state, action.player, def);
    const fee = action.payDragonRoost ? dragonRoostCost(state, action.player).powerAmount : 0;
    if (!domain || !canAffordWithPowerFees(player, adjustedBaseCost, playPaymentCtx(state, "Unit"), fee, accelerateCost, domain)) {
      return { valid: false, error: "Entry-ready payment is unavailable or unaffordable" };
    }
  }
  const cost = accelerateCost === undefined ? adjustedBaseCost : addCosts(adjustedBaseCost, accelerateCost);
  if (!canAffordCost(player, adjustedBaseCost, playPaymentCtx(state, "Unit"), accelerateCost)) {
    // Preserve the historical Energy-specific diagnostic when Energy alone is
    // the blocker (existing callers rely on it); otherwise report the full
    // printed cost — Power is the dimension the old path could not express.
    if (cost.energy > maxSpendableEnergy(player)) {
      return { valid: false, error: `Not enough energy (need ${cost.energy}, have ${maxSpendableEnergy(player)})` };
    }
    const label = def?.name ?? card.entityId;
    return {
      valid: false,
      error: `Not enough resources to play ${label} (need ${cost.energy} Energy${cost.powerAmount > 0 ? ` + ${cost.powerAmount} ${cost.powerDomain} Power` : ""}${cost.surchargePower ? ` + ${cost.surchargePower} Universal Power` : ""}${payAccelerate ? " including [Accelerate]" : ""})`,
    };
  }

  // ven-157-166 Dragon Roost — the paid variant is a Dragon played to the Roost
  // and nowhere else. Its fee is checked AFTER the base cost (and Accelerate) on
  // the same rune pool, never merged into them (see canAffordDragonRoostFee).
  if (action.payDragonRoost === true) {
    if (!isDragonIdentity(card.entityId, card.tags ?? [])) {
      return { valid: false, error: `${def?.name ?? card.entityId} is not a Dragon; payDragonRoost is not a legal choice (ven-157-166)` };
    }
    if (!state.battlefields.some((b) => b.cardEntityId === DRAGON_ROOST_ENTITY_ID)) {
      return { valid: false, error: "Dragon Roost is not in play; payDragonRoost is not a legal choice (ven-157-166)" };
    }
    const roostTarget = action.battlefieldIndex;
    if (roostTarget === undefined || roostTarget < 0 || roostTarget >= state.battlefields.length
      || state.battlefields[roostTarget]!.cardEntityId !== DRAGON_ROOST_ENTITY_ID) {
      return { valid: false, error: "A Dragon paid with Dragon Roost must be played to a Dragon Roost (ven-157-166)" };
    }
    if (!canAffordDragonRoostFee(player, adjustedBaseCost, playPaymentCtx(state, "Unit"), dragonRoostCost(state, action.player), accelerateCost)) {
      return {
        valid: false,
        error: `Not enough resources to play ${def?.name ?? card.entityId} with Dragon Roost (need the base cost${payAccelerate ? ", [Accelerate]," : ""} plus 2 Power of any Domain, ven-157-166)`,
      };
    }
  }

  if (action.battlefieldIndex !== undefined) {
    if (action.battlefieldIndex < 0 || action.battlefieldIndex >= state.battlefields.length) {
      return { valid: false, error: `Invalid battlefield index ${action.battlefieldIndex}` };
    }
    if (!canPlayUnitToBattlefield(state, action.player, card, action.battlefieldIndex, action.payDragonRoost === true)) {

      return {
        valid: false,
        error:
          "Cannot play a unit to that battlefield (rule 355.2.a: base or a battlefield you control; rule 822: Ambush permissions)",
      };
    }
  }

  return { valid: true, unitBase: adjustedBaseCost, unitAccelerate: accelerateCost };
}

/**
 * Apply a playCard action for a UNIT (already-cloned state).
 * Rule 143.4: Units enter the board exhausted, UNLESS the printed card says
 * "I enter ready." — the CardDefinition.entersReady entry-state replacement.
 * Rule 163.1: Pay energy cost by exhausting runes.
 *
 * Rule 337.2: a finalized Unit resolves immediately (leaves the Chain and
 * becomes a Game Object within the Play task) — no reaction window exists
 * for unit plays in this subset.
 *
 * Round 26 Stream A: returns true when this play used the [Ambush] Reaction
 * entry (Closed State / Showdown, 822.1.b). The CALLER settles Priority/Focus
 * afterwards — after the trigger pass, because the Unit's own "When you play
 * me" effect puts a Chain item back on the Chain and that item decides both
 * 337.4 (Priority) and whether the Showdown Chain is really empty.
 */
function applyPlayUnit(
  state: GameState,
  action: PlayCardLikeAction,
  card: CardInstance,
  forced = false,
  confirmedBase?: CostSpec,
  confirmedAccelerate?: CostSpec,
  receipt: PlayPaymentReceipt = [],
): boolean {
  const player = state.players[action.player];
  // Round 26 Stream A — [Ambush] Reaction entry (822.1.b / 813.2). The timing
  // is captured BEFORE placement: whether this play used the Reaction entry
  // is decided by the window it was played in, not by the state afterwards
  // (Priority/Focus may have moved by then). This window-based decision also
  // covers a Unit that prints [Reaction] (813.2).
  // R85 forced play: an effect-made play never uses the Reaction entry.
  const playWindowTiming = getAmbushReactionWindow(state, action.player).timing;
  const reactionPlay = !forced
    && (playWindowTiming === "closed" || playWindowTiming === "showdown");

  // 356/357: the cost is the DEFINITION's printed cost (131/356.1) — same
  // truth source as validation and enumeration (unitPlayCostFor).
  // Round 18 Stream C — [Accelerate]: the optional additional cost is paid in
  // the same payment step (355.1.a) and only for a printed Accelerate card.
  const def = getCardDefinition(card.entityId);
  if (!forced && card.zone === "hand" && def?.alternateHandPrice && !action.handUnitPrice) {
    state.pendingPlay = { kind: "hand-unit-price", playerId: action.player, action: { ...action } };
    return false;
  }
  // R46 — "discard 1 as an additional cost to play me": the play suspends
  // BEFORE any resource moves or the card leaves the hand. The paused action
  // is parked in `state.pendingPlay`; `chooseDiscardCard` resumes it.
  if (!forced && openPlayDiscardCost(state, action, card.instanceId, def) === "paused") return false;
  // R48 — a printed non-discard additional cost on a UNIT ("you may pay [1] as
  // an additional cost to play me", Gust Monk) suspends here too, before any
  // resource moves.
  if (!forced && openPlayAdditionalCost(state, action, def) === "paused") {
    // WP-A — 355.1: the pause IS the play-time choice window. Declaring

    // that declare nothing keep the legacy pause exactly as before.
    openWindowForDeclaredChoices(state, action.player, card.instanceId, def);
    return false;
  }
  // 832.1.c.2 / 355.1 — "[Show Off] [Object]" on a Unit (e.g. Gutter
  // Guardian) suspends the play BEFORE resources move, on the same window.
  if (!forced && openPlayShowOff(state, action as PlayCardLikeAction, card, def) === "paused") return false;
  if (!forced && openPlayNameTag(state, action, card, def) === "paused") return false;
  if (action.addReactions?.length) executeAddReactions(state, action.player, action.addReactions);
  const ignoreCosts = forced;
  const payAccelerate = action.payAccelerate === true;
  const accelerateCost = payAccelerate && !ignoreCosts
    ? confirmedAccelerate ?? electedOptionalCost(state, action.player, accelerateAdditionalCostFor(state, action.player, card, ordinaryPlayOrigin(card)), action.keywordEnergyCredits)
    : undefined;
  if (payAccelerate && !ignoreCosts && accelerateCost === undefined) {
    throw new Error(
      `applyPlayUnit: [Accelerate] is not printed on ${card.entityId}; payAccelerate is not a legal choice (validation/apply divergence)`,
    );
  }
  const baseDiscardPlan = ignoreCosts ? undefined : playDiscardPlan(state, action.player, card.instanceId, def, action);
  const baseCost: CostSpec = ignoreCosts
    ? { energy: 0, powerAmount: 0, powerDomain: "Colorless" } as CostSpec
    : confirmedBase ?? reduceCostEnergy(unitPlayCostFor(state, action.player, card, action.battlefieldIndex, { handUnitPrice: action.handUnitPrice }).cost,
      (baseDiscardPlan?.reduction ?? 0) + additionalXpEnergyReduction(state, action.player, def, action));
  const cost = accelerateCost === undefined ? baseCost : addCosts(baseCost, accelerateCost);
  const label = def?.name ?? card.entityId;

  // A divergent call is rejected BEFORE any resource moves, so a failed
  // payment can never leave a half state (card in hand, Energy gone, etc.).
  const unitPayCtx = playPaymentCtx(state, "Unit");
  if (!canAffordCost(player, baseCost, unitPayCtx, accelerateCost)) {
    throw new Error(
      `applyPlayUnit: insufficient resources for ${label} (need ${cost.energy} Energy${cost.powerAmount > 0 ? ` + ${cost.powerAmount} ${cost.powerDomain} Power` : ""}${payAccelerate ? " including [Accelerate]" : ""}) — validation/apply divergence or corrupted resource state`,
    );
  }
  // ven-157-166 Dragon Roost — the [rainbow][rainbow] fee is checked here too, on a
  // simulated copy, so a failed fee leaves no half state (nothing has moved yet).
  const payRoost = !ignoreCosts && action.payDragonRoost === true;
  if (payRoost && !canAffordDragonRoostFee(player, baseCost, unitPayCtx, dragonRoostCost(state, action.player), accelerateCost)) {
    throw new Error(
      `applyPlayUnit: insufficient resources for ${label} with Dragon Roost (need 2 Power of any Domain on top of the cost) — validation/apply divergence or corrupted resource state`,
    );
  }

  // Pay ALL Energy components of the total cost first, then ALL Power
  // components. 357.1 only says the total is paid in combined form (it does not
  // order the components); the order below is an ENGINE INVARIANT:
  // payEnergy never reduces Power ability (164.2.a — an exhausted rune keeps its
  // Recycle), while payPower removes a rune and so DOES reduce Energy ability
  // (164.2.b). Energy-first is therefore the only order consistent with the
  // combined canAffordCost judgement. Paying base Power before the [Accelerate]
  // Energy would recycle a still-ready rune that the Accelerate Energy needs —
  // the exact total canAffordCost approved would then fail mid-payment.
  // payEnergy/payPower are all-or-nothing (resources.ts) and both return values
  // are checked: a false return is a protocol violation, so fail LOUD with a
  // bare Error (never UnsupportedRule/UnsupportedCard).
  // M1: restricted buckets prepay the BASE cost only (never [Accelerate]).
  const unitPay = prepayRestricted(player, baseCost, unitPayCtx, receipt);
  if (unitPay.energy > 0 && !payEnergy(player, unitPay.energy, receipt)) {
    throw new Error(
      `applyPlayUnit: payEnergy failed for ${label} (need ${baseCost.energy} Energy) — validation/apply divergence or corrupted resource state`,
    );
  }
  if (accelerateCost !== undefined && accelerateCost.energy > 0 && !payEnergy(player, accelerateCost.energy, receipt)) {
    throw new Error(
      `applyPlayUnit: payEnergy failed for ${label} [Accelerate] (need ${accelerateCost.energy} Energy) — validation/apply divergence or corrupted resource state`,
    );
  }
  if (unitPay.powerAmount > 0 && !payPower(player, baseCost.powerDomains ?? baseCost.powerDomain, unitPay.powerAmount, receipt)) {
    throw new Error(
      `applyPlayUnit: payPower failed for ${label} (need ${baseCost.powerAmount} ${baseCost.powerDomain} Power) — validation/apply divergence or corrupted resource state`,
    );
  }
  if (
    accelerateCost !== undefined &&
    accelerateCost.powerAmount > 0 &&
    !payPower(player, accelerateCost.powerDomains ?? accelerateCost.powerDomain, accelerateCost.powerAmount, receipt)
  ) {
    throw new Error(
      `applyPlayUnit: payPower failed for ${label} [Accelerate] (need ${accelerateCost.powerAmount} ${accelerateCost.powerDomain} Power) — validation/apply divergence or corrupted resource state`,
    );
  }
  const entryReadyDomain = action.payEntryReady && entryReadyPaymentDomain(state, action.player, def);
  if (action.payEntryReady && (!entryReadyDomain || (!ignoreCosts && !payPower(player, entryReadyDomain, 1, receipt)))) {
    throw new Error(`Entry-ready payment failed for ${label}`);
  }
  // ven-157-166 Dragon Roost — the fee is its own Universal Power payment, paid
  // after the base cost and Accelerate. It never widens the base Domain above.
  if (payRoost && !payPower(player, "Universal", dragonRoostCost(state, action.player).powerAmount, receipt)) {
    throw new Error(
      `applyPlayUnit: payPower failed for ${label} Dragon Roost fee — validation/apply divergence or corrupted resource state`,
    );
  }
  payPlaySurcharge(player, baseCost, receipt);

  const physical = def?.cost.additionalCost;
  if (action.additionalCostPaid && usesElectedPayment(physical)) {
    const ids = action.additionalCostTargetIds ?? [action.additionalCostTargetId!];
    payElectedPayers(state, action.player, physical, ids, receipt);
  }
  const recheckDestination = usesElectedPayment(physical) || physical?.kind === "kill-unit" || physical?.kind === "return-gear" || physical?.kind === "return-unit";
  if (!forced && recheckDestination && action.additionalCostPaid && action.battlefieldIndex !== undefined &&
      !canPlayUnitToBattlefield(state, action.player, card, action.battlefieldIndex, payRoost, receipt)) {
    throw new PendingPlayCancelled("The elected payment removed permission to play to this battlefield (358.5)");
  }

  if (card.zone === "championZone") {
    // 108.3.d: payment succeeded → the Champion Zone is now empty (108.3.b/c).
    player.championZone = null;
  } else {
    const pile = state.players[card.ownerId][ordinaryPlayPile(card)];
    const index = pile.indexOf(card);
    if (index < 0) throw new Error(`Missing played Unit ${card.instanceId} in ${card.zone}`);
    pile.splice(index, 1);
    if (card.zone === "banishment") {
      clearBanishmentVisit(card);
      card.controllerId = action.player;
    }
  }

  // Place the card. Rule 143.4 default: enters exhausted. "I enter ready."
  // is an entry-STATE replacement (not a post-entry ready trigger), so the
  // printed flag decides the state at the moment it becomes a board object.
  // Round 18 Stream C — [Accelerate]: paying the optional additional cost also
  // replaces the entry state with READY. It is the same one-time entry state
  // (not a ready effect), so an already-ready card is not "readied twice".
  // Round 19 Stream B — "[Level N][>] I enter ready.": the same entry-state
  // replacement, gated live on the controller's XP (824.1.c/824.1.d). Below
  // the threshold the ordinary exhausted entry (143.4) applies.
  // Round 53 WP-B — condition-gated "I enter ready." (Vayne - Hunter), read live
  // at the moment the Unit becomes a board object (143.4).
  // P1a / 369.3 — the replacement entry states (Magma Wurm aura, Bushwhack,
  // Confront, Firebrand Raider, The Exile) are read in entry-ready.ts. The card
  // being played is not on the Board yet, so it never readies itself.
  // Batch C / 832.1.c.1 + 369.3 — "I enter ready if you showed off" (Incorrigible
  // Construct): read from the action's Show Off records, never the board.
  // P4-A1 — one formula (entry-ready.ts::unitEntryState) ORs all of the above.
  applyUnitEntryState(state, card, def, {
    controllerAtEntry: card.controllerId,
    viaPlay: true,
    playingPlayer: action.player,
    destination: action.battlefieldIndex !== undefined ? "battlefield" : "base",
    destinationControllerAtEntry: action.battlefieldIndex !== undefined
      ? state.battlefields[action.battlefieldIndex]!.controllerId
      : undefined,
    paidAccelerate: payAccelerate,
    paidEntryReady: !!entryReadyDomain,
    showOffRecords: (action as { showOffRecords?: readonly ShowOffRecord[] }).showOffRecords,
  }, action.enterReadyImmobile);
  clearMarkedDamage(card);
  card.modifiers = [];
  card.buffs = 0;
  // R46 — "if you paid the additional cost" is read by this card's Play Effect
  // condition (Zed ven-023-166). Write the marker only for a paid discard cost;
  // delete it on every other entry so a replayed card cannot keep a stale fact.
  if (action.discardCostPaid === true) card.paidDiscardCost = true;
  else delete card.paidDiscardCost;

  recordPlayTimeTag(card, def, action.namedTag);
  const battlefield = unitPlayEntryField(state, def, action.player, action.battlefieldIndex);
  if (battlefield) {
    card.zone = "battlefield";
    card.battlefieldIndex = battlefield.index;
    stampBoardEntry(state, card);
    battlefield.units.push(card);
    applyContestedOnArrival(state, battlefield.index, action.player);
  } else {
    card.zone = "base";
    card.battlefieldIndex = undefined;
    delete card.boardEntrySeq;
    player.base.push(card);
  }

  player.actionsThisTurn++;

  if (!forced) emitRuleEvent(state, () => ({ type: "CardPlayed", playerId: action.player, cardType: "Unit",
    cardInstanceId: card.instanceId, entityId: card.entityId, toZone: card.battlefieldIndex ?? "base" }), 2);
  finishUnitPlay(state, card, action.player, def?.weaponmaster, action.additionalCostPaid, receipt);
  return reactionPlay;
}

export function finishUnitPlay(state: GameState, card: CardInstance, playerId: PlayerId, weaponmaster?: boolean, additionalCostPaid?: boolean, receipt: PlayPaymentReceipt = []): void {
  // Round 16 Stream C — [Weaponmaster]: after this Unit enters the board, if
  // its controller controls at least one Equipment, pause for the optional
  // equip. Nothing is attached automatically; declining is always legal.
  // Effective keyword set (printed OR granted, effects.ts::hasKeyword): a [Weaponmaster] granted
  // by a static (e.g. Azir - Emperor of the Sands) opens the same equip pause as the printed one.
  if (
    controlledEquipment(state, playerId).length > 0 &&
    (weaponmaster === true || hasKeyword(state, card, "Weaponmaster") ||
      legendZoneCardsOf(state.players[playerId]).some(source =>
        getCardDefinition(source.entityId)?.legendGrantsWeaponmasterOnPlayTo === (card.copiedRulesEntityId ?? card.entityId)))
  ) {
    state.pendingWeaponmaster = {
      playerId,
      unitInstanceId: card.instanceId,
    };
  }
  // R48 — 383.4.a: the Unit is placed and paid for; emit the single
  // `unitPlayed` event ("when you play me / another <type>"). Buffered and
  // drained by the same trigger pass as the "played" event, after it. Every
  // successful placement (including the Reaction entry) passes through here
  // exactly once; the paused-cost early return above never reaches it.
  pushUnitPlayedEvent(state, playerId, card, additionalCostPaid, receipt);
}

function pushUnitPlayedEvent(state: GameState, playerId: PlayerId, card: CardInstance, additionalCostPaid: boolean | undefined, receipt: PlayPaymentReceipt): void {
  pushTriggerEvent(state, {
    kind: "unitPlayed",
    paymentReceipt: receipt,
    playerId,
    instanceId: card.instanceId,
    entityId: card.entityId,
    unitTypes: [...cardTagsOf(card, state)],
    zone: card.zone === "battlefield" ? "battlefield" : "base",
    // Star Spring — the Battlefield the Unit was played to (battlefield plays
    // only; absent for a Base play so the Base event shape is unchanged).
    ...(card.zone === "battlefield" && card.battlefieldIndex !== undefined
      ? { battlefieldIndex: card.battlefieldIndex }
      : {}),
    // Mech 3551 — same paid fact as the "played" event (383.2.a.1); absent
    // unless the optional additional cost was actually paid.
    ...(additionalCostPaid === true ? { additionalCostPaid: true } : {}),
  });
}

/**
 * R85 forced play — "They play that unit to that battlefield, ignoring any and
 * all costs." The OWNER (`ownerId`) plays a Unit from their own hand to
 * `battlefieldIndex`. Reuses the ordinary Unit placement (entry state, "when you
 * play me" event) with every cost waived. Legality is NOT skipped: the card
 * must be a Unit in that player's hand and the battlefield must exist; the
 * effect itself designates the location, so 355.2.a control is not required.
 * Returns an error string (state untouched) or undefined after a successful play.
 */
export function forcePlayUnitFromHand(
  state: GameState,
  ownerId: PlayerId,
  instanceId: string,
  battlefieldIndex: number,
  payAccelerate = false,
  payEntryReady?: true,
  namedTag?: string,
  enterReadyImmobile?: true,
): string | undefined {
  const reason = forcedPlayRejection(state, ownerId, instanceId, battlefieldIndex);
  if (reason !== undefined) return reason;
  if (payAccelerate && !nextPlayEffects(state, ownerId, "Unit").some(effect => effect.accelerate)) return "forced play: no granted Accelerate";
  const card = state.players[ownerId]!.hand.find((c) => c.instanceId === instanceId)!;
  const def = getCardDefinition(card.entityId);
  const choice = declaredNameTagChoice(def);
  if (choice) {
    const error = namedTagError(namedTag, choice.gainOneOf);
    if (error) return error;
  } else if (namedTag !== undefined) return "forced play: no tag election";
  if (!validImmobileEntry(def, enterReadyImmobile)) return "forced play: no immobile entry election";
  if (payEntryReady && !entryReadyPaymentDomain(state, ownerId, def)) return "forced play: no entry-ready election";
  const playAction = {
    type: "playCard" as const, player: ownerId, instanceId, battlefieldIndex, ...(payAccelerate && { payAccelerate }), ...(payEntryReady && { payEntryReady }),
    ...(namedTag !== undefined && { namedTag }),
    ...(enterReadyImmobile && { enterReadyImmobile }),
  };
  // Costs are waived ONLY through this explicit parameter — never via the
  // player-supplied action (an ordinary playCard always pays).
  applyPlayUnit(state, playAction, card, true);
  // 383.4.a / 811: a completed play — same bookkeeping as applyPlayCard: Legion
  // (card-played-this-turn record), the `played` event ("when you play me")
  // and the generic cardPlayed events.
  markCardPlayed(state, ownerId, instanceId, card, battlefieldIndex);
  for (const event of collectActionTriggerEvents(state, playAction)) pushTriggerEvent(state, event);
  pushCardPlayedEvents(state, ownerId, card, "hand");
  return undefined;
}

/**
 * AZIR-R7 — a Unit token that a card PLAYS (185.2.a / 440.2.c: "Play a 2 Might Sand
 * Soldier unit token", Azir - Emperor of the Sands; Guards!), as opposed to a token that
 * is merely CREATED (for example, a Replace instruction under 439.1).
 *
 * The token is made by the ordinary creation primitive (no cost; 440.2 directly into the
 * named zone; 184.1 entry state, with play entry replacements evaluated before insertion).
 * The play-side consequences of a Unit entering play are
 * then emitted exactly once, with the same fact and shape `applyPlayUnit` uses:
 *  - the `unitPlayed` trigger event (383.4.a: "when you play me / another unit");
 *  - the [Weaponmaster] equip pause (821.1.c): the EFFECTIVE keyword set (printed or
 *    granted, `hasKeyword`), armed only while the controller controls an Equipment.
 *
 * Rule 185 keeps these plays out of the card-play ledger. Only type-specific
 * play abilities match the completed play of a token (185.2.a/d).
 */
export function playCreatedUnitToken(state: GameState, options: CreateUnitTokenOptions & { location: "base" }): CardInstance;
export function playCreatedUnitToken(state: GameState, options: CreateUnitTokenOptions): CardInstance | undefined;
export function playCreatedUnitToken(
  state: GameState,
  options: CreateUnitTokenOptions,
): CardInstance | undefined {
  return proposeUnitTokenPlay(state, options).map(play => commitUnitTokenPlay(state, play))[0];
}

export function playToken(state: GameState, options: CreateTokenOptions & { location: "base" }, electionAnswered?: boolean): CardInstance;
export function playToken(state: GameState, options: CreateTokenOptions, electionAnswered?: boolean): CardInstance | undefined;
export function playToken(state: GameState, options: CreateTokenOptions, electionAnswered = false): CardInstance | undefined {
  const spec = TOKEN_CREATION_SPECS[options.specId];
  if (spec?.cardType !== "Unit") return finishTokenPlay(state, createToken(state, options, true));
  return proposeUnitTokenPlay(state, options).map(play => commitUnitTokenPlay(state, play, electionAnswered))[0];
}

function commitUnitTokenPlay(state: GameState, play: UnitTokenPlay, electionAnswered = false): CardInstance {
  const entityId = "specId" in play ? TOKEN_CREATION_SPECS[play.specId]!.tokenEntityId : play.tokenEntityId;
  const paid = !electionAnswered && fixedTokenEntersAccelerated(state, play.controllerId, entityId, play.location);
  const options = paid ? { ...play, ready: true } : play;
  return finishTokenPlay(state, "specId" in options ? createToken(state, options, true) : createUnitToken(state, options, true));
}

export function playGearToken(state: GameState, options: CreateGearTokenOptions): CardInstance {
  return finishTokenPlay(state, createGearToken(state, options, true));
}

export function playTokens(state: GameState, options: CreateTokensOptions): CardInstance[] {
  const spec = TOKEN_CREATION_SPECS[options.specId];
  if (spec?.cardType === "Unit" && Number.isSafeInteger(options.count) && options.count > 0) {
    const { count, ...token } = options;
    const plays = Array.from({ length: count }, (_, index) => proposeUnitTokenPlay(state, token, index)).flat();
    if (plays.length !== count || plays.some(play => play !== token)) return plays.map(play => commitUnitTokenPlay(state, play));
  }
  const paid = spec?.cardType === "Unit" && fixedTokenEntersAccelerated(state, options.controllerId, spec.tokenEntityId, options.location);
  return createTokens(state, options, true, paid).map(token => finishTokenPlay(state, token));
}

function finishTokenPlay(state: GameState, token: CardInstance): CardInstance {
  if (token.cardType === "Unit") finishUnitPlay(state, token, token.controllerId);
  pushCardPlayedEvents(state, token.controllerId, token);
  return token;
}

/** Shared legality gate for a forced play (undefined = legal). */
export function forcedPlayRejection(
  state: GameState,
  ownerId: PlayerId,
  instanceId: string,
  battlefieldIndex: number,
): string | undefined {
  // Brynhir Thundersong (350.1, 383.4.a.1, 317.2.c): a forced play is still a play by `ownerId`.
  const lockError = cardPlayLockRejection(state, ownerId, { instanceId });
  if (lockError !== undefined) return `forced play: ${lockError}`;
  const card = state.players[ownerId]?.hand.find((c) => c.instanceId === instanceId);
  if (card === undefined) return `forced play: ${instanceId} is not in player ${ownerId}'s hand`;
  if (!permitsPlayDestination(state, ownerId, card, battlefieldIndex)) return "forced play: illegal play destination";
  if (card.cardType !== "Unit") return `forced play: ${instanceId} is not a Unit`;
  if (getCardDefinition(card.entityId)?.registrationOnly) return `UnsupportedCard [${card.entityId}]: NOT_IMPLEMENTED`;
  if (!Number.isInteger(battlefieldIndex) || battlefieldIndex < 0 || battlefieldIndex >= state.battlefields.length) {
    return `forced play: invalid battlefield index ${battlefieldIndex}`;
  }
  return undefined;
}

// ─── Play Card: Gear (148/149/818 — MVP slice) ───────────────

export function playableGearDefinition(entityId: string): CardDefinition | undefined {
  const def = getCardDefinition(entityId);
  if (def?.cardType !== "Gear" || def.registrationOnly) return undefined;
  if (def.gear || def.triggeredAbilities?.length || activatedAbilitiesOf(entityId).length) return def;
  return undefined;
}

/**
 * Validate a playCard action for a GEAR (MVP slice — Guardian Angel).
 *
 * Rules: 148.1.a.1 (Gear are played to Base only), 149.1 (Gear enter play
 * Ready), 316.5/331.1.a/343.1.a (only the turn player, Neutral Open Main
 * Phase — the same gates as Units). The card must carry a registered Gear
 * definition (UnsupportedCard otherwise — explicit, never silent).
 *
 * Round 41 WP-A — [Quick-Draw] (rule 819; 819.1.b "have Reaction inherently",
 * 819.1.c "played and Attached using Reaction timing", 819.1.d "functionally
 * short for '[Reaction]' and 'When you play this, attach it to a Unit you
 * control.'"), so in a Closed State or Showdown that window's holder may play
 * it. The attach unit chosen
 * with the play (`targetInstanceIds`, 355.8) must be exactly one Unit the
 * player controls (818.2). Without a target the play is a Base play (148.1.a.1)
 * and the attach clause is ignored (359.3.e). Other Gear needs its own timing
 * permission and cannot attach on play.
 */
function legalDeployDestination(state: GameState, card: CardInstance, index: number): boolean {
  return Number.isInteger(index) && deployGearPlayableToBattlefield(state, card, index);
}

function validatePlayGearAction(
  state: GameState,
  action: PlayCardLikeAction,
  card: CardInstance,
): ValidationResult {
  const def = playableGearDefinition(card.entityId);
  if (!def) {
    return {
      valid: false,
      error: unsupportedCardMessage(card.entityId, "Gear"),
    };
  }

  const quickDraw = isQuickDrawGear(card, state);
  const window = getAmbushReactionWindow(state, action.player);
  const { timing } = window;
  const reactionWindow = timing === "closed" || timing === "showdown";

  if (reactionWindow && quickDraw) {
    // [Quick-Draw] = [Reaction] (printed definition; 813.1.c.1, 813.2). The
    // shared window helper decides Priority/Focus holder; cost and Base-only
    // destination checks still run below through the unchanged code.
    const timing = validateQuickDrawGearTiming(state, action, card);
    if (!timing.valid) return timing;
  } else if (reactionWindow && hasGearPlayTiming(state, card, timing)) {
    if (!window.allowed) return { valid: false, error: window.timing === "closed"
      ? "Only the Priority holder can play Reaction gear during a Closed State (rule 338.1)"
      : "Only the Focus holder can play Action or Reaction gear (rule 347.1)" };
  } else {
    if (state.phase !== "main") {
      return { valid: false, error: `Cannot play a gear in "${state.phase}" phase (must be main)` };
    }
    if (isClosedState(state)) {
      return { valid: false, error: "Cannot play cards during a Closed State (rule 331.1.a)" };
    }
    if (state.activeShowdown !== null) {
      return { valid: false, error: "Cannot play gear during a Showdown (rule 343.1.a)" };
    }
    if (action.player !== state.turnPlayerId) {
      return { valid: false, error: "Only the turn player can play cards" };
    }
  }

  // 148.1.a.1: Gear are played to Base — EXCEPT 830.1.b.1, where Deploy grants
  // the permission to be played to ANY Battlefield. Every non-Deploy Gear
  // keeps the original rejection byte-for-byte.
  if (action.battlefieldIndex !== undefined) {
    if (!legalDeployDestination(state, card, action.battlefieldIndex)) {
      return isDeployGear(card)
        ? { valid: false, error: `Battlefield ${String(action.battlefieldIndex)} does not exist` }
        : { valid: false, error: "Gear are played to Base only (rule 148.1.a.1)" };
    }
  } else if (deployGearBaseBlocked(card)) {
    // 830.1.b: "Play or create this only to a battlefield" — no Base play.
    return { valid: false, error: `${card.entityId} is played to a battlefield only (rule 830.1.b)` };
  }
  // 355.8 / 818.2: the attach choice is made at play time and belongs to the
  // [Quick-Draw] clause alone. A non-Quick-Draw Gear (Tools included, even
  // `equippable:false`) carrying a target is rejected outright — never ignored,
  // never attached for free (attaching otherwise costs an Equip action, 818.1).
  if (!quickDraw && action.targetInstanceIds !== undefined && action.targetInstanceIds.length > 0) {
    return {
      valid: false,
      error: `${def.name}: only Quick-Draw Gear may attach on play (rule 818.2); use Equip to attach other Gear`,
    };
  }
  if (quickDraw) {
    const targetCheck = validateQuickDrawAttachTarget(state, action.player, action.targetInstanceIds);
    if (!targetCheck.valid) return targetCheck;
  }
  // 356/357: Energy (163.1) and Power (163.2) are both checked against the
  // definition's printed cost (131/356.1) — the SINGLE source of truth shared
  // with apply/enumerate. card.energy is projection data, never authority.
  const player = state.players[action.player];
  const cost = electedGearQuote(handGearQuotes(state, card, def, action.battlefieldIndex), action)?.cost;
  if (!cost) return { valid: false, error: "No matching hand Gear credit for this play" };
  if (!canAffordCost(player, cost, playPaymentCtx(state, "Gear"))) {
    return {
      valid: false,
      error: `Not enough resources to play ${def.name} (need ${cost.energy} Energy${cost.powerAmount > 0 ? ` + ${cost.powerAmount} ${cost.powerDomain} Power` : ""}${cost.surchargePower ? ` + ${cost.surchargePower} Universal Power` : ""})`,
    };
  }
  return { valid: true };
}

/**
 * Apply a playCard action for a GEAR (already-cloned state).
 * Rule 149.1: Gear enter play Ready (unlike Units, 143.4).
 *
 * Returns true when this play used a non-Neutral timing
 * window (Closed State / Showdown), so the caller settles Priority/Focus after
 * the trigger pass (337.2 / 337.4 / 340.2.a). With a target the Gear is
 * attached after entering Base through `gear.ts::attachCardToUnit` (818.2) —
 * the existing primitive, never a duplicated attach implementation.
 */
function applyPlayGear(
  state: GameState,
  action: PlayCardLikeAction,
  card: CardInstance,
  instructed?: { owner: PlayerId; from: PlayFromZoneSource; cost: CostSpec },
): boolean {
  const player = state.players[action.player];
  const from = instructed?.from ?? ordinaryPlayPile(card);
  const container = state.players[instructed?.owner ?? card.ownerId][from];
  const cardIdx = container.indexOf(card);
  if (cardIdx < 0) return false;

  // Capture the timing BEFORE placement: whether this play used the Reaction
  // entry is decided by the window it was played in (same contract as Unit
  // plays), not by the state after the Gear entered Base.
  const windowTiming = getAmbushReactionWindow(state, action.player).timing;
  const playedWithQuickDraw = isQuickDrawGear(card, state);
  const settleWindow = (windowTiming === "closed" || windowTiming === "showdown") &&
    (playedWithQuickDraw || hasGearPlayTiming(state, card, windowTiming));

  // The cost is the DEFINITION's printed cost (131/356.1) — same truth source
  // as validation and enumeration. A card reaching this point without a
  // registered gear definition is a protocol violation, not a legal state.
  const def = playableGearDefinition(card.entityId);
  if (!def) {
    throw new Error(
      `applyPlayGear: no registered gear definition for ${card.entityId} (validated actions must carry a registered gear definition)`,
    );
  }

  // 832.1.c.2 / 355.1 — "[Show Off] [Object]" on Gear suspends before payment.
  if (openPlayShowOff(state, action as PlayCardLikeAction, card, def) === "paused") return false;
  // 759-763 / 355.1 - "As you play this, name a tag" (The List) suspends before payment.
  if (openPlayNameTag(state, action as PlayCardLikeAction, card, def) === "paused") return false;
  if (action.addReactions?.length) executeAddReactions(state, action.player, action.addReactions);

  // 356/357: pay BEFORE the card leaves hand. payEnergy/payPower are
  // all-or-nothing (resources.ts); a false return means no resource moved,
  // so throwing here leaves hand AND runes untouched.
  const gearPayCtx = playPaymentCtx(state, "Gear");
  // Ornn's Forge (core-20261009:206): decide whether this play takes the window ONCE,
  // in the same state and through the same predicate gearPlayCostFor prices with
  // (validate/enumerate/apply). The window is consumed below, only after payment.
  const takesOrnnsForgeWindow = ornnsForgeGearDiscountFor(state, card.controllerId, card) > 0;
  const fullGearCost = instructed?.cost ?? electedGearQuote(handGearQuotes(state, card, def, action.battlefieldIndex), action)?.cost;
  if (!fullGearCost) throw new Error("Missing elected hand Gear quote during payment");
  // M1: restricted buckets prepay first; the remainder goes to the primitives.
  const cost = prepayRestricted(player, fullGearCost, gearPayCtx);
  if (cost.energy > 0 && !payEnergy(player, cost.energy)) {
    throw new Error(
      `applyPlayGear: payEnergy failed for ${def.name} (need ${cost.energy} Energy) — validation/apply divergence or corrupted resource state`,
    );
  }
  if (cost.powerAmount > 0 && !payPower(player, cost.powerDomains ?? cost.powerDomain, cost.powerAmount)) {
    throw new Error(
      `applyPlayGear: payPower failed for ${def.name} (need ${cost.powerAmount} ${cost.powerDomain} Power) — validation/apply divergence or corrupted resource state`,
    );
  }

  payPlaySurcharge(player, fullGearCost);
  const [played] = container.splice(cardIdx, 1);
  if (!played) return false;
  if (action.gearDiscountSourceIds) consumeGearDiscounts(state, action.gearDiscountSourceIds);
  if (!instructed && action.handGearCreditId !== undefined) consumeHandGearEnergyCredit(state, action.player, action.handGearCreditId);
  if (instructed || card.zone === "banishment") {
    card.controllerId = action.player;
    clearBanishmentVisit(card);
  }
  // Ornn's Forge (core-20261009:206): every payment succeeded — consume this
  // controller's once-per-turn Gear window, using the value the price was built from.
  if (takesOrnnsForgeWindow) {
    markOrnnsForgeGearDiscount(state, card.controllerId);
  }
  // R79/WP-B: 143.4 — a Gear that prints "This enters exhausted" enters tapped;
  // otherwise 149.1 Ready. Single source of truth lives in gear-entry.ts.
  applyGearEntryState(state, card, def);
  clearMarkedDamage(card);
  card.modifiers = [];
  card.buffs = 0;
  card.zone = "base";
  card.battlefieldIndex = undefined;
  // 759-763: the named tag is recorded on the permanent as it enters (a re-play names
  // again - the previous answer was deleted when it left the Board).
  recordPlayTimeTag(card, def, action.namedTag);
  const storage = state.players[card.ownerId].base;
  storage.push(card);

  // 818.2: the printed [Quick-Draw] clause attaches the Gear to the chosen
  // Unit AFTER it was played. The choice was made at play time (355.8) and is
  // validated to be exactly one controlled Unit. Reuse the ONE attach
  // primitive (434/435) — attaching never changes ready/damage state.
  // Only a Quick-Draw Gear attaches on play; validation rejects any other
  // Gear carrying a target, so this guard is defence in depth, not a fallback.
  const targetId = playedWithQuickDraw ? action.targetInstanceIds?.[0] : undefined;
  if (targetId === undefined && action.battlefieldIndex !== undefined) {
    // B7 — 830.1.b.1: a Deploy Gear was played to a Battlefield. Validation
    // already proved both the keyword and the index; reaching here without
    // either is a validation/apply divergence, never a silent Base fallback.
    const bf = state.battlefields[action.battlefieldIndex];
    if (!bf || (!instructed && !legalDeployDestination(state, card, action.battlefieldIndex))) {
      throw new Error(
        `applyPlayGear: battlefield ${String(action.battlefieldIndex)} is not a legal Deploy destination for ${card.entityId} (830.1.b.1; validation/apply divergence)`,
      );
    }
    // 830.1.b.3: the card leaves Base for the Battlefield container that the
    // Cleanup recall exemption and the invariant both expect.
    const baseIdx = storage.indexOf(card);
    if (baseIdx < 0) {
      throw new Error(`applyPlayGear: Deploy Gear ${card.instanceId} not found in controller's base (location model violated)`);
    }
    card.zone = "battlefield";
    card.battlefieldIndex = bf.index;
    stampBoardEntry(state, card);
    if (isDeployGear(card)) {
      storage.splice(baseIdx, 1);
      (bf.deployGears ??= []).push(card);
    }
  }

  if (!instructed) emitRuleEvent(state, () => ({ type: "CardPlayed", playerId: action.player, cardType: "Gear",
    cardInstanceId: card.instanceId, entityId: card.entityId, toZone: card.battlefieldIndex ?? "base" }), 2);
  if (targetId !== undefined) {
    const unit = quickDrawControlledUnits(state, action.player)
      .find((candidate) => candidate.instanceId === targetId);
    if (!unit) {
      throw new Error(
        `applyPlayGear: [Quick-Draw] target ${targetId} is not a Unit controlled by player ${action.player} (validation/apply divergence)`,
      );
    }
    attachCardToUnit(state, card, unit, action.player);
  }
  player.actionsThisTurn++;
  return settleWindow;
}

function hasGearPlayTiming(state: GameState, card: CardInstance, timing: "closed" | "showdown"): boolean {
  return hasKeyword(state, card, "Reaction") || (timing === "showdown" && hasKeyword(state, card, "Action"));
}

/** Playable Gear in hand (registered gear definition + affordable, rule 163.1). */
function getPlayGearActions(state: GameState, playerId: PlayerId, timing: "neutralOpen" | "closed" | "showdown" = "neutralOpen"): Action[] {
  const player = state.players[playerId];
  const actions: Action[] = [];
  for (const card of ordinaryPlayCards(state, playerId)) {
    if (card.cardType !== "Gear") continue;
    if (timing !== "neutralOpen" && !hasGearPlayTiming(state, card, timing)) continue;
    const def = playableGearDefinition(card.entityId);
    if (!def) continue;
    // F07 — 422.3: same shared required-cost gate as Unit / Spell enumeration
    // (no Gear in the pool prints one today; fail closed if one ever does).
    if (requiredAdditionalCostBlock(state, { player: playerId }, def) !== null) continue;
    // 163.1/163.2: the same canAffordCost gate validation uses; enumerated
    // actions must never disagree with validation. The Deploy destination is
    // priced separately (Hunters' Circle discounts a play "here").
    const baseAction = { type: "playCard", player: playerId, instanceId: card.instanceId } as const;
    const basePlays = affordableGearPlays(state, card, def, baseAction);
    // Retained for every Gear: for Quick-Draw Gear this is the 359.3.e
    // degraded Base play (no attach); the engine's legal-action surface keeps it.
    // 830.1.b: a battlefield-only Deploy Gear has no Base play to offer.
    if (!deployGearBaseBlocked(card)) {
      actions.push(...basePlays);
    }
    if (isDeployGear(card)) {
      // B7 — 830.1.b.1: Deploy grants "may be played to ANY Battlefield", so
      // one action per Battlefield, alongside the ordinary Base play.
      for (const bf of state.battlefields) {
        if (!legalDeployDestination(state, card, bf.index)) continue;
        actions.push(...affordableGearPlays(state, card, def, { ...baseAction, battlefieldIndex: bf.index }));
      }
    }
    if (basePlays.length && isQuickDrawGear(card, state)) {
      // 813.1.c.1 / 359.3: Neutral Open play also offers the attach choice —
      // one action per controlled Unit, same shape as the Reaction window.
      for (const unit of quickDrawControlledUnits(state, playerId)) {
        actions.push(...basePlays.map(play => ({ ...play, targetInstanceIds: [unit.instanceId] })));
      }
    }
  }
  return actions;
}

// ─── Equip Action (818.1.c.2 — off-chain v0) ─────────────────

/**
 * The SINGLE computation entry for a Gear's Equip cost (rule 818.1.c.2).
 *
 * Base is the definition's printed `gear.equipCost` (131/356.1). When the
 * definition carries the printed reduction clause
 * `gear.equipCostEnergyReduction === "chosen-unit-might"` AND a `unit` is
 * available, the ENERGY component is lowered by that unit's CURRENT effective
 * Might (143.2.c + 435.1.d — modifiers/buffs included), floored at 0:
 *
 *     energy = Math.max(0, base.energy - effectiveMight(state, unit))
 *
 * Only Energy is reduced — the Power component, the domain, and the printed
 * `equipCost` object are never touched (a NEW object is returned). With no
 * `unit` (e.g. an early enumeration pass) the base cost is returned unchanged
 * (conservative). Every Gear without the reduction clause gets its base cost
 * back verbatim.
 *
 * This is the ONLY place the reduction is applied: validate / apply /
 * enumeration all call it (no scattered special cases, no card-name switch).
 */
export function equipCostFor(
  state: GameState,
  def: CardDefinition,
  unit: CardInstance | undefined,
  weaponmaster = false,
): CostSpec {
  const gear = def.gear;
  if (!gear) {
    // Callers guard with a gear-definition check; reaching here is a protocol
    // violation, never a legal state.
    throw new Error(
      `equipCostFor: ${def.entityId} has no registered gear definition (Equip cost is undefined)`,
    );
  }
  const discount = unit && !weaponmaster ? firstGearActivationDiscount(state, unit.controllerId) : 0;
  const base = discount ? reduceCostEnergy(gear.equipCost, discount) : gear.equipCost;
  if (gear.equipCostEnergyReduction === "chosen-unit-might" && unit !== undefined) {
    // 818.1.c.2: reduce ONLY Energy, by the chosen unit's current Might,
    // floored at 0. Power and the printed cost are untouched.
    // L-1 guard: an illegal projected Might (NaN / Infinity / non-number /
    // null / negative / fractional) must never become a free or mis-priced
    // Equip — fail LOUD (bare Error), never coerce to 0. effectiveMight itself
    // is shared with combat/damage and is deliberately left untouched.
    const printed: unknown = unit.cardType === "Gear" && isUnitInstance(unit) ? unitBaseMight(unit) : unit.might;
    if (!isNonNegativeInteger(printed)) {
      throw new Error(`equipCostFor: invalid chosen-unit Might for ${unit.entityId}: ${String(printed)}`);
    }
    const reduction = effectiveMight(state, unit);
    if (!isNonNegativeInteger(reduction)) {
      throw new Error(`equipCostFor: invalid effective Might for ${unit.entityId}: ${String(reduction)}`);
    }
    const energy = Math.max(0, base.energy - reduction);
    if (!isNonNegativeInteger(energy)) {
      throw new Error(`equipCostFor: invalid derived Equip Energy for ${def.entityId}: ${String(energy)}`);
    }
    return { ...base, energy };
  }
  return base;
}

/**
 * True only for the bare `Error`s thrown by equipCostFor's L-1 guards (illegal
 * chosen-unit / effective Might or derived Energy). Deliberately narrow: the
 * "no registered gear definition" protocol violation and every other error
 * (TypeError from corrupted state, …) are NOT recognised and keep propagating.
 */
function isInvalidEquipCostError(e: unknown): boolean {
  return e instanceof Error
    && e.constructor === Error
    && /^equipCostFor: invalid (chosen-unit Might|effective Might|derived Equip Energy) /.test(e.message);
}

function isNonNegativeInteger(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0; // Number.isInteger excludes NaN/±Infinity
}

/** Find a gear the player controls on their board (control read via the logical Base view, not storage). */
function findControlledGear(state: GameState, playerId: PlayerId, instanceId: string): CardInstance | undefined {
  return baseCardsControlledBy(state, playerId).find((c) => c.instanceId === instanceId && c.cardType === "Gear");
}

/**
 * Round 16 Stream C: every Equipment the player controls, in board order.
 * A Gear is Equipment iff it carries a registered gear definition (Round 17
 * Stream B: and that definition has not marked itself `equippable: false` —
 * a Gear whose definition exists only to satisfy the play path, with no
 * printed Equip ability, is never Equipment). Attached Equipment stays
 * physically in the controller's base array, so attached and unattached
 * Equipment are both included ([Weaponmaster] allows re-attaching).
 */
function controlledEquipment(state: GameState, playerId: PlayerId): CardInstance[] {
  return baseCardsControlledBy(state, playerId).filter((c) => {
    if (c.cardType !== "Gear") return false;
    // Round 17 Stream B: control is authoritative. The Base view yields Gear
    // by control (a Gear taken by gainControlOfGear sits in its owner's
    // array); this filter still refuses a hand-built state whose `controllerId`
    // disagrees with the view instead of trusting the array (818.1.c.2: "a unit YOU control").
    if (c.controllerId !== playerId) return false;
    const gearDef = getCardDefinition(c.entityId)?.gear;
    return gearDef !== undefined && gearDef.equippable !== false;
  });
}

/**
 * [Weaponmaster] Equip cost: the single Equip-cost computation (equipCostFor,
 * including printed Might reductions), reduced by one explicit rainbow Power (821.1.c.2–3).
 */
function weaponmasterEquipCostFor(
  state: GameState,
  def: CardDefinition,
  unit: CardInstance,
): CostSpec {
  const base = equipCostFor(state, def, unit, true);
  if (base.powerDomain === "Universal" && !base.powerDomains?.length && base.powerAmount > 0) {
    return { ...base, powerAmount: base.powerAmount - 1 };
  }
  return base;
}

/**
 * Units the player controls on the board (base + battlefields; champion excluded in this subset). */
function controlledBoardUnits(state: GameState, playerId: PlayerId): CardInstance[] {
  const out: CardInstance[] = [];
  // 182/188: "units YOU control in your base" is control-scoped. A Unit taken
  // with Possession / Conscription sits in its OWNER's array but is controlled
  // here; the helper also yields `state.players[playerId].base` verbatim when
  // no control change ever happened.
  for (const c of baseUnitsControlledBy(state, playerId)) {
    if (!c.hidden) out.push(c);
  }
  for (const bf of state.battlefields) {
    for (const u of bf.units) {
      // 811.1.c.1 / 422.3: a facedown hidden card is not a Unit.
      if (u.controllerId === playerId && isUnitInstance(u) && !u.hidden) out.push(u);
    }
  }
  return out;
}

type EquipPlay = Extract<Action, { type: "equipGear" }>;
type EquipAnswer = Extract<Action, { type: "payAdditionalCost" | "chooseAdditionalCostTarget" }>;

type EquipSacrifice = NonNullable<NonNullable<CardDefinition["gear"]>["equipAdditionalCost"]>;

function equipSacrificeSpec(state: GameState, equip: EquipPlay) {
  const gear = findControlledGear(state, equip.player, equip.instanceId);
  return gear && getCardDefinition(gear.entityId)?.gear?.equipAdditionalCost;
}

function equipSacrifices(state: GameState, player: PlayerId, spec: EquipSacrifice, bearerId: string) {
  const candidates = additionalTargetCandidates(state, player, spec);
  if (candidates.length < 2 || !candidates.includes(bearerId)) return candidates;
  const probe = structuredClone(state);
  payElectedPayers(probe, player, spec, [bearerId]);
  return findUnit(probe, bearerId)?.controllerId === player ? candidates : candidates.filter(id => id !== bearerId);
}

function settleEquipSacrifice(state: GameState, player: PlayerId, spec: EquipSacrifice, payerId: string, gearId: string, bearerId: string) {
  payElectedPayers(state, player, spec, [payerId]);
  if (!findControlledGear(state, player, gearId) || findUnit(state, bearerId)?.controllerId !== player) {
    throw new PendingPlayCancelled("The Equip payment removed the Equipment or its chosen bearer (358.1)");
  }
}

function readyEquipPayers(state: GameState, player: PlayerId): string[] {
  return controlledBoardUnits(state, player).filter(unit => !unit.exhausted).map(unit => unit.instanceId);
}

function checkEquipAnswer(state: GameState, answer: Action): ValidationResult {
  const equip = state.playTimeWindow?.equipPayment;
  if (!equip || equip.player !== answer.player || (answer.type !== "payAdditionalCost" && answer.type !== "chooseAdditionalCostTarget") ||
    (answer.type === "payAdditionalCost" && (answer.instanceIds !== undefined || answer.energyCredits !== undefined))) {
    return { valid: false, error: "Choose a payment for the pending Equip (818.1.b)" };
  }
  if (answer.price !== undefined && equipSacrificeSpec(state, equip)) {
    return { valid: false, error: "Equip uses its printed resource cost" };
  }
  return validateEquipGearAction(state, equip, answer);
}

function validateEquipGearAction(
  state: GameState,
  action: EquipPlay,
  answer?: EquipAnswer,
): ValidationResult {
  const addProbe = validateWithAddReactionProbe(state, action, (funded, equip) => validateEquipGearAction(funded, equip, answer));
  if (addProbe !== null) return addProbe;

  if (state.phase !== "main") {
    return { valid: false, error: `Cannot equip in "${state.phase}" phase (must be main)` };
  }
  if (isClosedState(state)) {
    return { valid: false, error: "Cannot equip during a Closed State (rule 331.1.a)" };
  }
  if (state.activeShowdown !== null) {
    return { valid: false, error: "Cannot equip during a Showdown (rule 343.1.a)" };
  }
  if (action.player !== state.turnPlayerId) {
    return { valid: false, error: "Only the turn player can equip" };
  }

  const gear = findControlledGear(state, action.player, action.instanceId);
  if (isUnitInstance(gear)) return { valid: false, error: "A Unit cannot attach (143.5.a)" };
  if (!gear) {
    return { valid: false, error: `Gear ${action.instanceId} not found on your board` };
  }
  const def = getCardDefinition(gear.entityId);
  if (!def || !def.gear) {
    return {
      valid: false,
      error: unsupportedCardMessage(gear.entityId, "Gear"),
    };
  }
  // 818.1.c.2 / Round 17 Stream B: a Gear with no printed Equip ability is not Equipment.
  if (def.gear.equippable === false) {
    return { valid: false, error: `Gear ${gear.entityId} is not an Equipment (no Equip ability)` };
  }

  // findUnit is Board-only: a Champion still in the Champion Zone (108.3) is
  // reported with its own explicit reason rather than as "not found".
  if (state.players.some((p) => p.championZone?.instanceId === action.targetUnitInstanceId)) {
    return { valid: false, error: "Equip target must be a unit on the board (Champion Zone is a Non-Board zone, rule 108.3)" };
  }
  const unit = findUnit(state, action.targetUnitInstanceId);
  if (!unit) {
    return { valid: false, error: `Unit ${action.targetUnitInstanceId} not found` };
  }
  if (unit.hidden) {
    return { valid: false, error: "A facedown hidden card cannot be equipped (rules 811.1.c.1, 422.3)" };
  }
  if (unit.controllerId !== action.player) {
    return { valid: false, error: "Equip target must be a unit you control (rule 818.1.c.2)" };
  }
  // 435.1.g: attaching to the current Top-Most Card has no effect. Re-equipping
  // to a DIFFERENT Unit is legal (435.1.f, handled in applyEquipGear); this
  // narrow rejection only avoids charging a cost for a no-op attach.
  if (gear.attachedToInstanceId === unit.instanceId) {
    return {
      valid: false,
      error: "Gear is already attached to this unit (435.1.g: attaching to the current Top-Most has no effect)",
    };
  }

  const player = state.players[action.player];
  const equipCost = equipCostFor(state, def, unit);
  const sacrifice = def.gear.equipAdditionalCost;
  if (sacrifice) {
    const candidates = equipSacrifices(state, action.player, sacrifice, unit.instanceId);
    if (!candidates.length || (answer && (answer.type !== "chooseAdditionalCostTarget" || !candidates.includes(answer.instanceId)))) {
      return { valid: false, error: "Choose a friendly unit to kill for Equip (357.3)" };
    }
  }
  const payers = def.gear.alternativeEquipCost ? readyEquipPayers(state, action.player) : [];
  if (!sacrifice && answer?.type === "chooseAdditionalCostTarget") {
    if (!payers.includes(answer.instanceId)) return { valid: false, error: "The chosen Equip payer must be a ready friendly Unit (818.1.b)" };
  } else if ((answer || !payers.length) && !canAffordCost(player, equipCost, equipPaymentCtx(state))) {
    const c = equipCost;
    return {
      valid: false,
      error: `Not enough resources for the Equip cost (need ${c.energy} energy / ${c.powerAmount} ${c.powerDomain} power)`,
    };
  }
  // Batch A — "[Equip] — Spend N XP" (Shepherd's Heirloom): 730.2 XP is part of the Equip cost.
  const equipXp = def.gear.equipXp ?? 0;
  if (equipXp > 0 && !canPayAdditionalXp(state, action.player, equipXp)) {
    return {
      valid: false,
      error: `Not enough XP for the Equip cost (need ${equipXp} XP, have ${player.xp}) — 730.2`,
    };
  }
  // Last Rites (818.1.c.3): the Recycle component of the Equip cost. Explicit selection, validated
  // with the same per-card rules as the activated-ability Recycle cost.
  const recycleError = equipRecycleCostError(state, action.player, def, action.costRecycleInstanceIds);
  if (recycleError !== null) return { valid: false, error: recycleError };
  return { valid: true };
}

/** Pay the Equip cost and finalize its targeted activated ability (818.1, 407.2). */
function applyEquipGear(
  state: GameState,
  action: EquipPlay,
  answer?: EquipAnswer,
): void {
  const gear = findControlledGear(state, action.player, action.instanceId);
  const unit = findUnit(state, action.targetUnitInstanceId);
  if (!gear || !unit) return; // shouldn't happen (validated already)
  const def = getCardDefinition(gear.entityId);
  if (!def || !def.gear) return; // shouldn't happen (validated already)
  if ((def.gear.alternativeEquipCost || def.gear.equipAdditionalCost) && !answer) {
    openPlayTimeWindow(state, { playerId: action.player, instanceId: gear.instanceId, choices: [] });
    state.playTimeWindow!.equipPayment = structuredClone(action);
    return;
  }
  const player = state.players[action.player];

  // 356/357: pay the Equip cost (energy first, then power — all-or-nothing).
  // 431.3: an Equip cost is a resource payment too.
  if (action.addReactions && action.addReactions.length > 0) {
    executeAddReactions(state, action.player, action.addReactions);
  }
  // The single hook applies any printed reduction (818.1.c.2) using the chosen
  // unit's CURRENT effective Might, computed here — at payment time, before
  // attach ever changes the bearer's Might.
  const exhaustPayer = def.gear.alternativeEquipCost && answer?.type === "chooseAdditionalCostTarget" ? answer.instanceId : undefined;
  const fullEquipCost = exhaustPayer === undefined ? equipCostFor(state, def, unit) : { energy: 0, powerAmount: 0, powerDomain: "" };
  // Pre-check, then check both (all-or-nothing) return values: a divergence
  // fails LOUD with a bare Error before attach/actionsThisTurn can run.
  if (!canAffordCost(player, fullEquipCost, equipPaymentCtx(state))) {
    throw new Error(
      `applyEquipGear: insufficient resources for ${def.name} (need ${fullEquipCost.energy} Energy${fullEquipCost.powerAmount > 0 ? ` + ${fullEquipCost.powerAmount} ${fullEquipCost.powerDomain} Power` : ""}) — validation/apply divergence or corrupted resource state`,
    );
  }
  // Batch A — XP component of the Equip cost (730.2): pre-checked here so nothing is paid on a shortfall.
  const equipXp = def.gear.equipXp ?? 0;
  if (equipXp > 0 && !canPayAdditionalXp(state, action.player, equipXp)) {
    throw new Error(
      `applyEquipGear: insufficient XP for ${def.name} (need ${equipXp} XP, have ${player.xp}) — validation/apply divergence or corrupted resource state`,
    );
  }
  // M1: Equip is a Gear ability (activation); restricted Energy AND Power that
  // allow Gear activations may fund it (see equipPaymentCtx).
  // Last Rites (818.1.c.3): the Recycle component is pre-checked here too, so nothing is paid on a bad selection.
  const equipRecycleError = equipRecycleCostError(state, action.player, def, action.costRecycleInstanceIds);
  if (equipRecycleError !== null) {
    throw new Error(`applyEquipGear: ${equipRecycleError} — validation/apply divergence`);
  }
  const cost = prepayRestricted(player, fullEquipCost, equipPaymentCtx(state));
  if (exhaustPayer !== undefined && !payExhaustUnit(state, action.player, exhaustPayer)) {
    throw new Error(`Equip could not exhaust the confirmed payer ${exhaustPayer}`);
  }
  if (cost.energy > 0 && !payEnergy(player, cost.energy)) {
    throw new Error(
      `applyEquipGear: payEnergy failed for ${def.name} (need ${cost.energy} Energy) — validation/apply divergence or corrupted resource state`,
    );
  }
  if (cost.powerAmount > 0 && !payPower(player, cost.powerDomains ?? cost.powerDomain, cost.powerAmount)) {
    throw new Error(
      `applyEquipGear: payPower failed for ${def.name} (need ${cost.powerAmount} ${cost.powerDomain} Power) — validation/apply divergence or corrupted resource state`,
    );
  }

  if (equipXp > 0 && !payAdditionalXp(state, action.player, equipXp)) {
    throw new Error(`applyEquipGear: payAdditionalXp failed for ${def.name} (need ${equipXp} XP) — validation/apply divergence`);
  }
  // Last Rites (818.1.c.3 / 417.1.a / 417.1.c): the Recycle component. The selection was validated
  // above; recycleCardsToDeckBottom is all-or-nothing and puts each card at the bottom of its owner's Main Deck.
  const equipRecycleIds = action.costRecycleInstanceIds ?? [];
  if (def.gear.equipAdditionalCost && answer?.type === "chooseAdditionalCostTarget") {
    settleEquipSacrifice(state, action.player, def.gear.equipAdditionalCost, answer.instanceId, gear.instanceId, unit.instanceId);
  }
  if (equipRecycleIds.length > 0) {
    recycleCardsToDeckBottom(state, action.player, equipRecycleIds);
  }

  const item: ChainItem = {
    executionBindingId: executionBindingFor(state, gear.entityId).bindingId,
    chainItemId: `chain-${++state.chainItemIdCounter}`,
    instanceId: gear.instanceId,
    entityId: gear.entityId,
    controllerId: action.player,
    itemType: "activatedAbility",
    activatedKeyword: "equip",
    ...(exhaustPayer !== undefined && { equipExhaustPayerId: exhaustPayer }),
    effectText: "Attach this gear to a unit you control.",
    targetInstanceIds: [unit.instanceId],
    targetChainItemIds: [],
    repeatPaid: false,
    pending: false,
    resolved: false,
    status: "finalized",
    paidCost: { energy: fullEquipCost.energy, powerAmount: fullEquipCost.powerAmount, powerDomain: fullEquipCost.powerDomain },
    finalizedOrder: ++state.finalizationCounter,
  };
  state.chain.push(item);
  recordGearActivation(state, action.player, gear);
  recordEnemyChoice(state, item);
  emitChosenEvents(state, item);
  state.chainPassSequence = [];
  state.showdownPassSequence = [];
  state.priorityHolderId = action.player;
  player.actionsThisTurn++;
}

/** Legal equip actions: each controlled Gear × each legal controlled board unit. */
function getEquipGearActions(
  state: GameState,
  playerId: PlayerId,
  diagnostics: LegalActionDiagnostic[],
): Action[] {
  const player = state.players[playerId];
  // 435.1.f: an attached Gear stays eligible — equipping it to a DIFFERENT
  // Unit detaches it from the old bearer. The current bearer is filtered per
  // pair below (435.1.g: that Attach would have no effect).
  const gears = baseCardsControlledBy(state, playerId).filter((c) => c.cardType === "Gear" && !isUnitInstance(c));
  if (gears.length === 0) return [];
  const units = controlledBoardUnits(state, playerId);
  if (units.length === 0) return [];
  const actions: Action[] = [];
  for (const gear of gears) {
    const def = getCardDefinition(gear.entityId);
    if (!def || !def.gear) continue; // unsupported gear is never offered
    // 818.1.c.2 / Round 17 Stream B: a Gear with no printed Equip ability is not Equipment (same predicate as validateEquipGearAction).
    if (def.gear.equippable === false) continue;
    // Last Rites (818.1.c.3): the Recycle selections are unit-independent; an impossible Recycle
    // cost (Trash too small) means this Gear is not offered at all (417.3).
    const recycleSelections = equipRecycleSelections(state, playerId, def);
    if (recycleSelections.length === 0) continue;
    // 818.1.c.2: the Equip cost is computed PER (gear, unit) pair through the
    // single hook — a Might-reduced cost can make a pair affordable that the
    // base cost would not, and a high-Might unit can make a pair affordable
    // while a low-Might one cannot. The afford check therefore lives INSIDE the
    // unit loop; no min/max approximation of the cost is ever used.
    for (const unit of units) {
      // 435.1.g: attaching to the current Top-Most Card is a no-effect action;
      // never offer it (validation rejects it for the same reason).
      if (gear.attachedToInstanceId === unit.instanceId) continue;
      // Round 10 A2: isolate ONE illegal projected-Might candidate. Only the
      // recognised equipCostFor L-1 guard errors are skipped (the candidate is
      // simply not offered — never priced at 0); anything else rethrows.
      let cost: CostSpec;
      try {
        cost = equipCostFor(state, def, unit);
      } catch (e) {
        if (isInvalidEquipCostError(e)) {
          diagnostics.push({
            code: "invalid-equip-cost",
            player: playerId,
            instanceId: gear.instanceId,
            reason: `${(e as Error).message} (candidate unit ${unit.instanceId})`,
          });
          continue;
        }
        throw e;
      }
      if (!canAffordCost(player, cost, equipPaymentCtx(state)) && !(def.gear.alternativeEquipCost && readyEquipPayers(state, playerId).length)) continue;
      // Batch A — "[Equip] — Spend N XP": not offered while the XP cost cannot be paid (203.3).
      if ((def.gear.equipXp ?? 0) > 0 && !canPayAdditionalXp(state, playerId, def.gear.equipXp!)) continue;
      // Last Rites (818.1.c.3 / 417.3): one action per legal Trash selection; no selection = not offered.
      for (const recycleIds of recycleSelections) {
        actions.push({
          type: "equipGear",
          player: playerId,
          instanceId: gear.instanceId,
          targetUnitInstanceId: unit.instanceId,
          ...((def.gear.equipRecycleFromTrash ?? 0) > 0 ? { costRecycleInstanceIds: recycleIds } : {}),
        });
      }
    }
  }
  return actions;
}

// ─── Weaponmaster choice (Round 16 Stream C) ──────────────────

/**
 * Answer a pending [Weaponmaster] choice: attach one controlled Equipment to
 * the just-played Unit at a one-Universal discount, or decline with `null`.
 * A gear already attached elsewhere is detached by `attachCardToUnit` (435.1.f).
 */
function validateChooseWeaponmasterEquipAction(
  state: GameState,
  action: Extract<Action, { type: "chooseWeaponmasterEquip" }>,
): ValidationResult {
  const pending = state.pendingWeaponmaster;
  if (!pending) {
    return { valid: false, error: "No [Weaponmaster] equip choice is pending" };
  }
  if (pending.playerId !== action.player) {
    return {
      valid: false,
      error: `Only player ${pending.playerId} may answer the pending [Weaponmaster] choice`,
    };
  }
  if (action.gearInstanceId === null) return action.costKillUnitInstanceId === undefined ? { valid: true }
    : { valid: false, error: "A declined Equip has no payer" };

  const gear = findControlledGear(state, action.player, action.gearInstanceId);
  if (!gear) {
    return { valid: false, error: `Gear ${action.gearInstanceId} not found on your board` };
  }
  const gearDef = getCardDefinition(gear.entityId);
  if (!gearDef || !gearDef.gear) {
    return { valid: false, error: `Gear ${action.gearInstanceId} is not an Equipment` };
  }
  // Round 17 Stream B: never Equipment, and control must actually be the
  // answering player's — the base array alone does not establish control.
  if (gearDef.gear.equippable === false) {
    return { valid: false, error: `Gear ${action.gearInstanceId} is not an Equipment (no Equip ability)` };
  }
  // Last Rites (818.1.c.3): a Recycle component of the Equip cost cannot be paid through this choice
  // (no Recycle selection on chooseWeaponmasterEquip). Explicit refusal — never a free or partly-paid Equip.
  if ((gearDef.gear.equipRecycleFromTrash ?? 0) > 0) {
    return {
      valid: false,
      error: `Gear ${action.gearInstanceId} has a Recycle component in its Equip cost, which the [Weaponmaster] choice cannot pay in this subset (818.1.c.3)`,
    };
  }
  if (gear.controllerId !== action.player) {
    return { valid: false, error: `Gear ${action.gearInstanceId} is not controlled by the choosing player` };
  }
  const unit = findUnit(state, pending.unitInstanceId);
  if (!unit) {
    return { valid: false, error: `Weaponmaster unit ${pending.unitInstanceId} is no longer on the board` };
  }
  if (unit.controllerId !== action.player) {
    return { valid: false, error: "Weaponmaster unit is no longer controlled by the choosing player" };
  }

  let cost: CostSpec;
  const sacrifice = gearDef.gear.equipAdditionalCost;
  if (sacrifice ? !equipSacrifices(state, action.player, sacrifice, unit.instanceId).includes(action.costKillUnitInstanceId!)
    : action.costKillUnitInstanceId !== undefined) {
    return { valid: false, error: "Invalid Weaponmaster Equip payer" };
  }
  try {
    cost = weaponmasterEquipCostFor(state, gearDef, unit);
  } catch (e) {
    if (isInvalidEquipCostError(e)) {
      return { valid: false, error: (e as Error).message };
    }
    throw e;
  }
  if ((gearDef.gear.equipXp ?? 0) > 0 && !canPayAdditionalXp(state, action.player, gearDef.gear.equipXp!)) {
    return { valid: false, error: `Not enough XP for the Weaponmaster Equip cost (need ${gearDef.gear.equipXp} XP) — 730.2` };
  }
  if (!canAffordCost(state.players[action.player], cost)) {
    return {
      valid: false,
      error: `Not enough resources for the Weaponmaster Equip cost (need ${cost.energy} energy / ${cost.powerAmount} ${cost.powerDomain} power)`,
    };
  }
  return { valid: true };
}

/** Apply a pending [Weaponmaster] answer (already-cloned state). */
function applyChooseWeaponmasterEquip(
  state: GameState,
  action: Extract<Action, { type: "chooseWeaponmasterEquip" }>,
): void {
  const pending = state.pendingWeaponmaster;
  if (!pending || pending.playerId !== action.player) return; // shouldn't happen (validated)

  if (action.gearInstanceId === null) {
    delete state.pendingWeaponmaster;
    return;
  }

  const gear = findControlledGear(state, action.player, action.gearInstanceId);
  const unit = findUnit(state, pending.unitInstanceId);
  if (!gear || !unit) return; // shouldn't happen (validated)
  const def = getCardDefinition(gear.entityId);
  if (!def || !def.gear) return; // shouldn't happen (validated)
  const player = state.players[action.player];

  const cost = weaponmasterEquipCostFor(state, def, unit);
  const wmXp = def.gear.equipXp ?? 0;
  if (wmXp > 0 && !canPayAdditionalXp(state, action.player, wmXp)) {
    throw new Error(`applyChooseWeaponmasterEquip: insufficient XP for ${def.name} (need ${wmXp} XP) — validation/apply divergence`);
  }
  if (!canAffordCost(player, cost)) {
    throw new Error(
      `applyChooseWeaponmasterEquip: insufficient resources for ${def.name} (need ${cost.energy} Energy${cost.powerAmount > 0 ? ` + ${cost.powerAmount} ${cost.powerDomain} Power` : ""}) — validation/apply divergence or corrupted resource state`,
    );
  }
  if (cost.energy > 0 && !payEnergy(player, cost.energy)) {
    throw new Error(
      `applyChooseWeaponmasterEquip: payEnergy failed for ${def.name} (need ${cost.energy} Energy) — validation/apply divergence or corrupted resource state`,
    );
  }
  if (cost.powerAmount > 0 && !payPower(player, cost.powerDomains ?? cost.powerDomain, cost.powerAmount)) {
    throw new Error(
      `applyChooseWeaponmasterEquip: payPower failed for ${def.name} (need ${cost.powerAmount} ${cost.powerDomain} Power) — validation/apply divergence or corrupted resource state`,
    );
  }

  if (wmXp > 0 && !payAdditionalXp(state, action.player, wmXp)) {
    throw new Error(`applyChooseWeaponmasterEquip: payAdditionalXp failed for ${def.name} — validation/apply divergence`);
  }
  // 435.1.f: an Equipment attached to another Unit is detached first.
  if (def.gear.equipAdditionalCost) {
    settleEquipSacrifice(state, action.player, def.gear.equipAdditionalCost, action.costKillUnitInstanceId!, gear.instanceId, unit.instanceId);
  }
  attachCardToUnit(state, gear, unit, action.player);
  delete state.pendingWeaponmaster;
  armGearCopyChoice(state, action.player, gear, unit);
}

// ─── Shady Spectacles copy choice (ven-137-166) ─────────────

function validateChooseGearCopyAction(
  state: GameState,
  action: { type: "chooseGearCopy"; player: PlayerId; targetUnitInstanceId: string },
): ValidationResult {
  const pending = state.pendingGearCopy;
  if (!pending) {
    return { valid: false, error: "No attached-Gear copy choice is pending" };
  }
  if (pending.playerId !== action.player) {
    return { valid: false, error: `Only player ${pending.playerId} may answer the pending copy choice` };
  }
  const legal = gearCopyCandidates(state, action.player, pending.bearerInstanceId);
  if (!legal.some((unit) => unit.instanceId === action.targetUnitInstanceId)) {
    return {
      valid: false,
      error: `Unit ${action.targetUnitInstanceId} is not another friendly unit on the Board`,
    };
  }
  return { valid: true };
}

/**
 * Apply the copy. `applyAttachedGearCopy` owns the rule (479.1.b, duration
 * `whileAttached` owned by the Gear). If the Gear or bearer is no longer in
 * place, the answer is dropped and nothing is copied.
 */
function applyChooseGearCopy(
  state: GameState,
  action: { type: "chooseGearCopy"; player: PlayerId; targetUnitInstanceId: string },
): void {
  const pending = state.pendingGearCopy;
  if (!pending || pending.playerId !== action.player) return; // shouldn't happen (validated)
  delete state.pendingGearCopy;

  const gear = findBoardCard(state, pending.gearInstanceId);
  const bearer = findBoardCard(state, pending.bearerInstanceId);
  const chosen = findBoardCard(state, action.targetUnitInstanceId);
  if (!gear || !bearer || !chosen || gear.attachedToInstanceId !== bearer.instanceId) return;

  applyAttachedGearCopy(state, bearer, gear, chosen);
  state.resolutionTraces.push(`gear-copy:${gear.entityId}->${bearer.instanceId} copies ${chosen.instanceId}`);
}


// ─── Predict choice (436.1.a, Round 30 Stream A) ───────────── // RULE-DELETED-IN-1.5: 待语义复核

/**
 * 436.1.a: the answer belongs to the player who was shown the cards, must name // RULE-DELETED-IN-1.5: 待语义复核
 * a SUBSET of exactly those cards with no duplicates, and `topOrder` (when
 * given) must be exactly the unrecycled rest in some order. Validation reuses
 * `validateChoiceAgainstLooked`'s rules via `validatePredictChoiceState` — the
 * deck is NOT touched, because the look is still pending resolution.
 */
function validateChoosePredictAction(
  state: GameState,
  action: {
    type: "choosePredict";
    player: PlayerId;
    recycle: string[];
    topOrder?: string[];
    placement?: "top" | "bottom";
  },
): ValidationResult {
  const pending = state.predictChoice;
  if (pending === undefined) {
    return { valid: false, error: "No Predict choice is pending" };
  }
  if (pending.playerId !== action.player) {
    return {
      valid: false,
      error: `Only player ${pending.playerId} may answer the pending Predict choice`,
    };
  }
  if (pending.turnCount !== state.turnCount) {
    return {
      valid: false,
      error: `The pending Predict choice was made on turn ${pending.turnCount} and is stale on turn ${state.turnCount} (436.1.a)`, // RULE-DELETED-IN-1.5: 待语义复核
    };
  }
  if (pending.answered === true) {
    return { valid: false, error: "The pending Predict choice has already been answered" };
  }
  // R55 WP-B — a deck placement is a one-card question whose answer is a
  // destination (107.6.f). `placement` is only legal here, and it must agree
  // with the `recycle`/`topOrder` encoding the resolver reads.
  if (isPendingDeckPlacement(pending)) {
    try {
      validateChoosePredictPlacement(pending.looked, action);
    } catch (e) {
      return { valid: false, error: (e as Error).message };
    }
    return { valid: true };
  }
  if (action.placement !== undefined) {
    return {
      valid: false,
      error: "placement is only legal for a pending deck placement, not a Predict look (107.6.f)",
    };
  }
  try {
    validateChoosePredictChoice(pending.looked, action);
  } catch (e) {
    return { valid: false, error: (e as Error).message };
  }
  // PRIM-REVEAL-FROM-DECK: a printed mandatory take keeps at least `takeMin` looked cards (the cards taken into
  // hand). Refused BEFORE anything is written; an empty look has nothing to take and is exempt.
  if (pending.takeMin !== undefined && pending.looked.length > 0) {
    const recycled = new Set(action.recycle);
    const kept = pending.looked.filter((id) => !recycled.has(id)).length;
    if (kept < pending.takeMin) {
      return {
        valid: false,
        error: `This look is a mandatory take: at least ${pending.takeMin} card(s) must be kept to put into your hand (printed instruction)`,
      };
    }
  }
  return { valid: true };
}

/** Apply a pending Predict answer (already-cloned state). */
function applyChoosePredict(
  state: GameState,
  action: ChoosePredictAction,
): void {
  const pending = state.predictChoice;
  if (pending === undefined || pending.playerId !== action.player) return; // shouldn't happen

  // 436.1.a: the stored choice is replaced ATOMICALLY — the whole entry is // RULE-DELETED-IN-1.5: 待语义复核
  // rewritten from the validated action, so no stale `topOrder`/`recycle`
  // residue from an earlier answer survives. `topOrder` is dropped when the
  // action did not name one, which means "keep the looked order".
  state.predictChoice = {
    ...pending,
    looked: [...pending.looked],
    choice: {
      recycle: [...action.recycle],
      ...(action.topOrder === undefined ? {} : { topOrder: [...action.topOrder] }),
    },
    answered: true,
  };
}

// ─── Hand choice from a Revealed hand (425.4, Round 32 Stream D) ─

/**
 * Validate the answer to a paused "reveal their hand, choose a card" effect.
 *
 * The answer must come from the effect's controller, name the paused item, and
 * (when a card is named) be a card that is STILL in the revealed hand and
 * matches the printed filter. Omitting the card is legal only when no eligible
 * card remains — the engine never chooses a card for the player and never
 * substitutes a different one.
 */
function privateHandChoiceFor(item: ChainItem, pending: NonNullable<GameState["pendingHandChoice"]>) {
  if (pending.revealId !== undefined || item.itemType !== "triggeredAbility") return undefined;
  return getCardDefinition(item.entityId)?.triggeredAbilities?.[item.triggerAbilityIndex ?? -1]?.thenChooseFromHand;
}

function validateChooseHandCardAction(
  state: GameState,
  action: ChooseHandCardAction,
): ValidationResult {
  const pending = state.pendingHandChoice;
  if (pending === undefined) {
    return { valid: false, error: "No hand choice is pending (425.4)" };
  }
  if (pending.playerId !== action.player) {
    return { valid: false, error: `Only player ${pending.playerId} may answer the pending hand choice` };
  }
  if (pending.chainItemId !== action.chainItemId) {
    return { valid: false, error: `Chain item ${action.chainItemId} is not the item awaiting a hand choice (425.4)` };
  }
  const item = state.chain.find((c) => c.chainItemId === pending.chainItemId);
  if (item === undefined) {
    return { valid: false, error: `Chain item ${pending.chainItemId} is no longer on the Chain (340.1)` };
  }
  const privateChoice = privateHandChoiceFor(item, pending);
  if (privateChoice) {
    const { selector, effect } = privateChoice;
    if (action.instanceId !== undefined || action.play !== undefined || !selector.select(state, item.controllerId, action.instanceIds)) {
      return { valid: false, error: "Invalid selection from your hand" };
    }
    const legalEnd = typeof effect === "function" ? action.placement === undefined : action.placement === "top" || action.placement === "bottom";
    return legalEnd ? { valid: true } : { valid: false, error: "Invalid deck placement for this hand choice" };
  }
  if (action.instanceIds !== undefined || action.placement !== undefined) return { valid: false, error: "Unexpected private hand choice" };
  const spec = handChoiceSpecFor(item);
  if (spec === undefined) {
    return { valid: false, error: `${item.entityId} has no hand-choice instruction` };
  }
  const candidates = handChoiceCandidates(state, pending, spec);
  if (action.play !== undefined && (!spec.play || action.instanceId === undefined)) return { valid: false, error: "Unexpected instructed play" };
  if (action.instanceId === undefined) {
    if (candidates.length > 0 && spec.optional !== true) {
      return {
        valid: false,
        error: `${spec.description}: a legal card is revealed — a card must be chosen (425.3.a)`,
      };
    }
    return { valid: true };
  }
  if (!candidates.some((card) => card.instanceId === action.instanceId)) {
    return {
      valid: false,
      error: `${action.instanceId} is not a revealed card this effect may choose (${spec.description})`,
    };
  }
  if (spec.play && !choicesForInstructedPlay(state, item, pending.ownerId, spec.play, action.instanceId)
    .some(choice => action.play && stableStringify(choice) === stableStringify(action.play))) {
    return { valid: false, error: "Invalid choices for the instructed play" };
  }
  return { valid: true };
}

/**
 * Record the chosen card on the resolving item, clear the pause and resume
 * resolution exactly once (the item is still on the Chain).
 */
function applyChooseHandCard(
  state: GameState,
  action: ChooseHandCardAction,
  rng: Rng,
): void {
  const pending = state.pendingHandChoice;
  const item = state.chain.find((c) => c.chainItemId === pending?.chainItemId);
  if (pending === undefined || item === undefined) {
    // validateAction guarantees both; reaching here is an engine defect.
    throw new Error(`chooseHandCard: pending hand choice ${action.chainItemId} vanished`);
  }
  const privateChoice = privateHandChoiceFor(item, pending);
  if (privateChoice) {
    const effect = privateChoice.effect;
    const resolve = typeof effect === "function" ? effect : effect[action.placement!];
    const chosen = privateChoice.selector.select(state, item.controllerId, action.instanceIds);
    if (!chosen) throw new Error("The chosen cards are no longer eligible");
    resolve(state, item.controllerId, chosen);
  } else {
    if (action.instanceId !== undefined) item.handChoiceCardInstanceId = action.instanceId;
    if (action.play) item.instructedPlay = structuredClone(action.play);
    item.handChoiceAnswered = true;
  }
  delete state.pendingHandChoice;
  resolveNewestFinalized(state, rng);
}

// ─── Play Card: Spells (155/159.2/352-359) ───────────────────

/**
 * WP-D2 — 359.3.e.2.a: the first carried restriction any chosen target
 * violates, as a validation error string. `undefined` = all targets legal.
 *
 * A single helper is used by play-time validation, the Chain Item freeze and
 * the resolution re-check, so "the restriction that travels with the item" is
 * literally the same predicate at every step.
 */
function firstRestrictionViolation(
  state: GameState,
  restrictions: readonly TargetRestriction[] | undefined,
  targets: readonly string[],
): string | undefined {
  for (const targetId of targets) {
    const violation = targetRestrictionViolation(state, restrictions, targetId);
    if (violation) return violation.reason;
  }
  return undefined;
}

/**
 * B5b — the target predicate a spec applies in the given rule state. The
 * "optional cost unpaid" predicate is used only when the spec declares one
 * (Conscription); every other spec keeps `isValid` in both states.
 */
function targetPredicateFor(spec: TargetSpec, unpaidRule: boolean): TargetSpec["isValid"] {
  return unpaidRule && spec.isValidWhenOptionalCostUnpaid !== undefined
    ? spec.isValidWhenOptionalCostUnpaid
    : spec.isValid;
}

/**
 * B5b — does this play's target choice follow the "optional cost unpaid" rule?
 *  - decided paid → false (any target `isValid` allows);
 *  - decided declined → true;
 *  - undecided → false only while the paid option is PAYABLE. The gate is the
 *    same one `openPlayAdditionalCost` uses to pause for the cost (422.3), so
 *    an offered paid-branch target always has a payable cost behind it.
 * Only cards whose spec declares `isValidWhenOptionalCostUnpaid` can differ.
 */
function unpaidTargetRuleInForce(
  state: GameState,
  playerId: PlayerId,
  def: CardDefinition,
  action?: { additionalCostPaid?: boolean; additionalCostDeclined?: boolean },
): boolean {
  if (!def.targets.some((s) => s.isValidWhenOptionalCostUnpaid !== undefined)) return false;
  const spec = def.cost.additionalCost;
  if (spec === undefined || !spec.optional) return false;
  if (action?.additionalCostPaid === true) return false;
  if (action?.additionalCostDeclined === true) return true;
  if (spec.kind !== "pay-xp") return true;
  return !(canPayAdditionalXp(state, playerId, spec.amount) && canAffordCost(state.players[playerId], def.cost));
}

/**
 * Validate ONE target choice (flat, group order) against the definition's
 * target specs (355.8/355.9). Shared by the initial choice and by each
 * Repeat execution's own choice (820.2.a) — never duplicated.
 */
function validateTargetChoice(
  state: GameState,
  def: CardDefinition,
  targets: string[],
  playerId: PlayerId,
  unpaidRule = false,
): ValidationResult {
  const chosen = targets;
  if (def.targets.length === 0) {
    if (chosen.length > 0) {
      return { valid: false, error: `${def.name} takes no targets` };
    }
  } else if (def.targets.length === 1) {
    // Single group — validate count and each target (backward compat).
    const spec = def.targets[0]!;
    const minimum = spec.countMinAtPlay?.(state, playerId) ?? spec.countMin;
    const maximum = spec.countMaxAtPlay?.(state, playerId, chosen) ?? spec.countMax;
    if (chosen.length < minimum || chosen.length > maximum) {
      return {
        valid: false,
        error: `${def.name} requires ${minimum === maximum ? minimum : `${minimum}..${maximum}`} target(s) — "${spec.description}" (got ${chosen.length}) (rule 355.8)`,
      };
    }
    const unique = new Set(chosen);
    if (unique.size !== chosen.length) {
      return { valid: false, error: "Duplicate targets are not allowed (rule 355.9)" };
    }
    const prefix: string[] = [];
    for (const target of chosen) {
      // 355.7: player/zone selections and Picks bypass the card checks below
      // (a Pick is not a Target — no 355.9 legality); legacy specs fall through.
      const sel = checkSelectedId(state, spec, target, prefix, prefix, playerId);
      if (sel !== undefined) {
        if (!sel.valid) return sel;
        prefix.push(target);
        continue;
      }
      // 355.9.a.3 / 106.4: an opponent's hidden card is not a legal target for
      // a "unit" spec — and no spec in this slice targets a facedown card.
      if (isHiddenFromOpponent(state, target, playerId)) {
        return { valid: false, error: `Hidden card ${target} cannot be chosen by an opponent (rules 355.9.a.3, 106.4)` };
      }
      // 355.9.a.3 / 422.3: a facedown card is never a "Unit" target, not even
      // for the player who controls it.
      if (isFacedownCard(state, target)) {
        return { valid: false, error: `Facedown card ${target} is not a Unit target (rules 355.9.a.3, 422.3)` };
      }
      if (isImmuneToChooser(state, target, playerId)) {
        return { valid: false, error: `${target} can't be chosen by enemy spells and abilities (targeting immunity)` };
      }
      if (!targetPredicateFor(spec, unpaidRule)(state, target, prefix, playerId)) {
        return { valid: false, error: `Invalid target ${target} for "${spec.description}" (rule 355.9)` };
      }
      prefix.push(target);
    }
  } else {
    // Multi-group: targets are in group order. For fixed-count groups
    // (countMin === countMax), each group takes exactly countMin targets.
    // Variable-count multi-group is not yet needed (all multi-group cards
    // have fixed counts per group).
    let offset = 0;
    const allChosen: string[] = [];
    for (let gi = 0; gi < def.targets.length; gi++) {
      const spec = def.targets[gi]!;
      const minimum = spec.countMinAtPlay?.(state, playerId) ?? spec.countMin;
      const maximum = spec.countMaxAtPlay?.(state, playerId, chosen.slice(offset)) ?? spec.countMax;
      let groupCount: number;
      if (gi === def.targets.length - 1) {
        // Last group: consume all remaining targets.
        groupCount = chosen.length - offset;
      } else if (minimum === maximum) {
        groupCount = minimum;
      } else {
        return { valid: false, error: `Variable-count multi-group not supported (group ${gi + 1} of ${def.name})` };
      }
      if (groupCount < minimum || groupCount > maximum) {
        return {
          valid: false,
          error: `${def.name} group ${gi + 1} ("${spec.description}") requires ${minimum === maximum ? minimum : `${minimum}..${maximum}`} target(s) — got ${groupCount} (rule 355.8)`,
        };
      }
      const groupTargets = chosen.slice(offset, offset + groupCount);
      // Validate each target in this group: check duplicates, validity,
      // and cross-group constraints in a single pass. Targets are added
      // to allChosen only AFTER validation passes, so isValidInGroupContext
      // receives the list of previously chosen targets EXCLUDING the current
      // one (otherwise the cross-group uniqueness check would always fail).
      const prefix: string[] = [];
      for (const target of groupTargets) {
        if (prefix.includes(target)) {
          return { valid: false, error: `Duplicate target ${target} (rule 355.9)` };
        }
        // Cross-group uniqueness holds unless this group's spec explicitly
        // allows repeating an object chosen in an earlier group (355.9
        // relaxation; absent/false = previous behaviour).
        if (allChosen.includes(target) && spec.allowDuplicateAcrossGroups !== true) {
          return { valid: false, error: `Duplicate target ${target} (rule 355.9)` };
        }
        const sel = checkSelectedId(state, spec, target, prefix, allChosen, playerId);
        if (sel !== undefined) {
          if (!sel.valid) return sel;
          prefix.push(target);
          allChosen.push(target);
          continue;
        }
        if (isHiddenFromOpponent(state, target, playerId)) {
          return { valid: false, error: `Hidden card ${target} cannot be chosen by an opponent (rules 355.9.a.3, 106.4)` };
        }
        if (isFacedownCard(state, target)) {
          return { valid: false, error: `Facedown card ${target} is not a Unit target (rules 355.9.a.3, 422.3)` };
        }
        if (isImmuneToChooser(state, target, playerId)) {
          return { valid: false, error: `${target} can't be chosen by enemy spells and abilities (targeting immunity)` };
        }
        if (!targetPredicateFor(spec, unpaidRule)(state, target, prefix, playerId)) {
          return { valid: false, error: `Invalid target ${target} for "${spec.description}" (rule 355.9)` };
        }
        if (spec.isValidInGroupContext) {
          if (!spec.isValidInGroupContext(state, target, prefix, allChosen, playerId)) {
            return { valid: false, error: `Invalid target ${target} for "${spec.description}" (cross-group constraint, rule 355.9)` };
          }
        }
        prefix.push(target);
        allChosen.push(target);
      }
      offset += groupCount;
    }
    // Any remaining targets are invalid
    if (offset < chosen.length) {
      return { valid: false, error: `${def.name}: too many targets (rule 355.9)` };
    }
  }
  return { valid: true };
}

/**
 * Validate a playCard action for a SPELL — the full Process of Play gates:
 *  1. Timing permission (358.4, 155, 159.2, 313.1.a, 338.1.a.2).
 *  2. Registered definition exists (UnsupportedCard otherwise — explicit,
 *     never a silent simplification).
 *  3. Costs payable (356/357), including the optional Repeat cost (820).
 *  4. All targets valid, counts within [countMin, countMax], no duplicates
 *     (355.8/355.9).
 */
function validatePlaySpellAction(
  state: GameState,
  action: PlayCardLikeAction,
  card: CardInstance,
  instructedCost?: CostSpec,
): CheckedAction {
  const baseDef = getCardDefinition(card.entityId);
  if (!baseDef) {
    return {
      valid: false,
      error: unsupportedCardMessage(card.entityId, "Spell"),
    };
  }
  // R85 — 403.2: a mode must be chosen exactly when the spell declares modes,
  // and it must be one of them. Checked before any cost or target is looked at.
  const modeError = baseDef.chooseModes ? modeBundleError(state, baseDef, action) : spellModeError(baseDef, action.chosenMode);
  if (modeError !== null) return { valid: false, error: modeError };
  // R85 — the chosen mode's targets and resolution are the ones validated here.
  const def = playDefinition(baseDef, action);

  // XCOST-REBUILD — a Spell's X is never part of the play cost (204.3.a: settled, not played);
  // `playCard.x` is refused earlier for every card (validatePlayCardAction).

  // ── Timing permission (358.4) ──
  if (!instructedCost && isClosedState(state)) {
    // 338.1.a.2 / 159.2.b.2: only Reaction-timed spells in a Closed State;
    // the Priority holder is the only player who may act (312.1).
    if (!hasSpellReactionTiming(state, action.player, def)) {
      return { valid: false, error: "Only Reaction spells can be played during a Closed State (rules 338.1.a.2, 159.2.b.2)" };
    }
    if (action.player !== state.priorityHolderId) {
      return { valid: false, error: "Only the Priority holder may react (rule 312.1)" };
    }
  } else if (!instructedCost && state.activeShowdown !== null) {
    // 347.1 / 313.1.a: Focus holder may play Action or Reaction spells.
    if (!def.timing?.includes("action") && !hasSpellReactionTiming(state, action.player, def)) {
      return { valid: false, error: "Only Action/Reaction spells can be played during a Showdown (rules 347.1, 313.1.a)" };
    }
    if (action.player !== state.focusHolderId) {
      return { valid: false, error: "Only the Focus holder may act during a Showdown (rules 313.4, 347)" };
    }
  } else if (!instructedCost) {
    // 155: Neutral Open State — the spell's controller's own Main Phase.
    if (state.phase !== "main") {
      return { valid: false, error: `Cannot play spells in "${state.phase}" phase` };
    }
    if (action.player !== state.turnPlayerId) {
      return { valid: false, error: "Spells in a Neutral Open State are played on your own turn (rule 155)" };
    }
  }

  // ── Costs (356/357, 820) ──
  const payRepeat = action.payRepeat === true;
  const parts = spellQuoteParts(state, action, def, card, instructedCost);
  const discardPlan = parts.discard;
  if (discardPlan?.undecided && !discardPlan.offerable && !discardPlan.spec.optional) {
    return {
      valid: false,
      error: `${def.name}: its required discard additional cost cannot be paid (need ${discardPlan.spec.count} card(s) other than the played card, rule 422.3)`, // RULE-DELETED-IN-1.5: 待语义复核
    };
  }
  const requiredBlock = requiredAdditionalCostBlock(state, action, def);
  if (requiredBlock !== null) return { valid: false, error: requiredBlock };
  // ── Targets (355.8/355.9) — multi-group support ──
  const unpaidRule = unpaidTargetRuleInForce(state, action.player, def, action);
  const targetCheck = baseDef.chooseModes ? { valid: true } : validateTargetChoice(state, def, action.targetInstanceIds ?? [], action.player, unpaidRule);
  const rejectedTargets = (error?: string): CheckedAction => {
    if (!parts.bearers.length && !parts.fields.length) return { valid: false, error };
    return { valid: false, error, spellPrice: spellQuote(state, action, def, parts).spellPrice };
  };
  if (!targetCheck.valid) return rejectedTargets(targetCheck.error);

  // ── 359.3.e.2.a: restrictions imposed by OTHER effects ──
  // Checked against the same live snapshot the Chain Item will freeze, so
  // play-time legality and resolution re-check can never disagree.
  const restrictionError = firstRestrictionViolation(
    state,
    state.imposedTargetRestrictions,
    action.targetInstanceIds ?? [],
  );
  if (restrictionError) return rejectedTargets(restrictionError);

  // ── Battlefield choice (355.10.d) — a Location choice, not a card target ──
  // The choice travels under `battlefieldChoice` (canonical, stored on the
  // ChainItem) or its alias `battlefieldIndex` (the name callers read off an
  // enumerated spell action). Both name the SAME index; both must agree.
  if (
    action.battlefieldChoice !== undefined &&
    action.battlefieldIndex !== undefined &&
    action.battlefieldChoice !== action.battlefieldIndex
  ) {
    return {
      valid: false,
      error: `${def.name}: battlefieldChoice ${action.battlefieldChoice} and battlefieldIndex ${action.battlefieldIndex} disagree (rule 355.10.d)`,
    };
  }
  const chosenBattlefield = action.battlefieldChoice ?? action.battlefieldIndex;
  if (def.moveTargetCount !== undefined) {
    const legacy = action.moveDestination !== undefined && isBattlefieldIndex(state, chosenBattlefield)
      ? [action.moveDestination, chosenBattlefield] : undefined;
    if ((action.moveDestinations && (chosenBattlefield !== undefined || action.moveDestination !== undefined)) ||
        !validMoveTuple(state, action.targetInstanceIds ?? [], def.moveTargetCount, action.moveDestinations ?? legacy)) {
      return { valid: false, error: "Each mover requires its own legal destination (355.4)" };
    }
  } else if (action.moveDestinations !== undefined) {
    return { valid: false, error: "This play takes no independent move destinations (355.4)" };
  } else if (def.requiresBattlefieldChoice) {
    if (chosenBattlefield === undefined) {
      return {
        valid: false,
        error: `${def.name} requires choosing a battlefield (rule 355.10.d)`,
      };
    }
    if (
      typeof chosenBattlefield !== "number" ||
      !Number.isInteger(chosenBattlefield) ||
      chosenBattlefield < 0 ||
      chosenBattlefield >= state.battlefields.length
    ) {
      return {
        valid: false,
        error: `${def.name}: battlefield choice ${String(chosenBattlefield)} is out of range (0..${state.battlefields.length - 1}, rule 355.10.d)`,
      };
    }
    if (!isValidBattlefieldChoice(state, def, chosenBattlefield, action.player, action.targetInstanceIds ?? [])) {
      return {
        valid: false,
        error: `${def.name}: battlefield choice ${chosenBattlefield} does not satisfy its Battlefield restriction (rule 355.10.d)`,
      };
    }
  } else if (chosenBattlefield !== undefined) {
    return {
      valid: false,
      error: `${def.name} does not take a battlefield choice (rule 355.10.d)`,
    };
  }

  // ── Move destination (355.4/355.4.a) — a Relevant Choice made at play time ──
  if (def.requiresMoveDestination === "group") {
    const destinations = spellMoveDestinations(state, def, action.targetInstanceIds ?? [], action.player);
    if (action.moveDestination === undefined || !destinations.includes(action.moveDestination)) {
      return { valid: false, error: `${def.name} requires one legal Move destination for the entire group (355.4)` };
    }
  } else if (def.requiresMoveDestination) {
    const destination = action.moveDestination;
    if (destination === undefined) {
      return {
        valid: false,
        error: `${def.name} requires choosing a Move destination — "base" or a battlefield index (rule 355.4)`,
      };
    }
    if (!isValidMoveDestination(state, destination)) {
      return {
        valid: false,
        error: `${def.name}: Move destination ${String(destination)} is not a valid Location (rule 355.4)`,
      };
    }
    const movedId = (action.targetInstanceIds ?? [])[0];
    if (def.moveDestinationAllowed && !def.moveDestinationAllowed(state, destination, action.player)) {
      return { valid: false, error: `${def.name}: prohibited Move destination (rule 355.4)` };
    }
    const moved = movedId !== undefined ? moveParticipant(state, movedId) : undefined;
    const current = moved ? currentLocationOf(moved) : undefined;
    if (current === undefined) {
      return {
        valid: false,
        error: `${def.name}: target ${movedId ?? "(none)"} has no board Location to move from (rule 355.4.a)`,
      };
    }
    if (destination === current) {
      return {
        valid: false,
        error: `${def.name}: the Move destination is the target's current Location (rule 355.4.a)`,
      };
    }
  }

  // ── Repeat choices (820.2.a) — each additional execution owns its targets ──
  const repeatChoices = action.repeatTargetInstanceIds;
  // JAYCE-1 / 820.2.a + 403.2 — the additional execution's own mode (absent = the initial mode).
  const repeatModeChoices = action.repeatChosenModes;
  if (repeatModeChoices !== undefined && !payRepeat) {
    return { valid: false, error: `${def.name}: repeatChosenModes given but the Repeat cost is not paid (rule 820.2.a)` };
  }
  if (repeatModeChoices !== undefined) {
    if (repeatModeChoices.length !== 1) {
      return { valid: false, error: `${def.name}: Repeat is paid once, so exactly 1 repeat mode is allowed (got ${repeatModeChoices.length}; rule 820.3)` };
    }
    const repeatModeError = spellModeError(baseDef, repeatModeChoices[0]);
    if (repeatModeError !== null) {
      return { valid: false, error: `Repeat execution (820.2.a): ${repeatModeError}` };
    }
    if (repeatChoices === undefined && withSpellMode(baseDef, repeatModeChoices[0]).targets.length > 0) {
      return { valid: false, error: `${def.name}: a Repeat that changes mode to one with targets must also choose its targets (repeatTargetInstanceIds, rule 820.2.a)` };
    }
  }
  // The additional execution is judged against ITS mode's targets (equal to `def` when no mode changes).
  const repeatDef = repeatModeChoices !== undefined ? withSpellMode(baseDef, repeatModeChoices[0]) : def;
  if (repeatChoices !== undefined && !payRepeat) {
    return { valid: false, error: `${def.name}: repeatTargetInstanceIds given but the Repeat cost is not paid (rule 820.2.a)` };
  }
  if (payRepeat && repeatDef.targets.length > 0 && enumerateValidTargetSets(state, repeatDef, action.player).length === 0) {
    // Ruling: an additional execution with no legal target may not be paid for.
    // defensive: unreachable while initial validation passes; kept for future per-execution legality changes.
    return { valid: false, error: `${def.name}: no legal target for the additional Repeat execution — Repeat cannot be paid (rule 820.2.a)` };
  }
  if (repeatChoices !== undefined && repeatDef.targets.length === 0) {
    // A target-less card has a single legal shape: per-execution targets would
    // give one move two hashes (trace `targets=[]`), so reject explicitly.
    return { valid: false, error: `${def.name}: a card without targets must not carry repeatTargetInstanceIds (per-execution targets, rule 820.2.a)` };
  }
  if (repeatChoices !== undefined) {
    if (repeatChoices.length !== 1) {
      return { valid: false, error: `${def.name}: the primary Repeat election requires exactly 1 repeat target set (got ${repeatChoices.length}; rule 820.3)` };
    }
    const repeatCheck = validateTargetChoice(state, repeatDef, repeatChoices[0]!, action.player, unpaidRule);
    if (!repeatCheck.valid) {
      return rejectedTargets(`Repeat execution (820.2.a): ${repeatCheck.error}`);
    }
  }

  // ── Chain Item targets (rule 426.3: "Counter [a card or ability on the
  // chain]") — for counter/cancel spells. The target is a ChainItem
  // occurrence, NOT a board card. ──
  if (def.requiresChainTarget) {
    const chainChosen = action.targetChainItemIds ?? [];
    const cmin = def.chainTargetCountMin ?? 1;
    const cmax = def.chainTargetCountMax ?? 1;
    if (chainChosen.length < cmin || chainChosen.length > cmax) {
      return {
        valid: false,
        error: `${def.name} requires ${cmin === cmax ? cmin : `${cmin}..${cmax}`} chain target(s) — got ${chainChosen.length} (rule 426.3)`,
      };
    }
    for (const cti of chainChosen) {
      const targetItem = state.chain.find((c) => c.chainItemId === cti);
      if (!targetItem) {
        return { valid: false, error: `${def.name}: chain target ${cti} is not on the chain (rule 426.3)` };
      }
      if (targetItem.status === "countered") {
        return { valid: false, error: `${def.name}: chain target ${cti} is already countered (rule 426.1.a)` };
      }
      if (targetItem.awaitingInstructedChild) return { valid: false, error: "The targeted instruction is already resolving" };
      // Optional card-specific chain target validation (e.g. Defy's cost restriction).
      if (def.validateChainTarget && !def.validateChainTarget(state, targetItem, action.player, action.targetInstanceIds ?? [])) {
        return { valid: false, error: `${def.name}: chain target ${cti} does not meet targeting requirements (rule 426.3)` };
      }
    }
  } else if ((action.targetChainItemIds ?? []).length > 0) {
    return { valid: false, error: `${def.name} does not take chain targets` };
  }

  // ── Cost within the instruction (355.10.c.1 / 740.4.a.1) — not a target ──
  // The paying unit is chosen AT RESOLUTION (chooseInstructionCost), never at
  // play time: the play action takes no payer field. Repeat cannot combine
  // with an instruction cost (each execution would need its own payment).
  if (def.instructionCost && (payRepeat || action.grantedRepeats?.length || action.repeatElections?.length)) {
    return { valid: false, error: `${def.name}: Repeat with a cost within the instruction is unsupported (rule 820 / 740.4.a.1)` };
  }

  const quote = spellQuote(state, action, def, parts);
  return quote.error === null ? { valid: true, quote, spellPrice: quote.spellPrice } : { valid: false, error: quote.error, spellPrice: quote.spellPrice };
}

/**
 * 820 — the Repeat cost in force for `def` right now: the printed `repeatCost`
 * wins; otherwise a live Temporal Portal grant yields the spell's (reduced)
 * cost. Undefined = no Repeat available.
 */
function effectiveRepeatCost(state: GameState, playerId: PlayerId, def: CardDefinition, adjustedBaseCost: CostSpec): CostSpec | undefined {
  const printed = effectiveRepeatCostUnreduced(state, playerId, def, adjustedBaseCost);
  if (printed === undefined) return undefined;
  // G1-D — Marai Spire: "While you control this battlefield, friendly [Repeat]
  // costs cost [1] less." Applied to every Repeat cost this player pays.
  return reduceCostEnergy(printed, maraiSpireRepeatReduction(state, playerId));
}

function effectiveRepeatCostUnreduced(state: GameState, playerId: PlayerId, def: CardDefinition, adjustedBaseCost: CostSpec): CostSpec | undefined {
  if (def.repeatCosts) return undefined;
  if (def.repeatCost !== undefined) return def.repeatCost;
  // G1-B: Syndra Transcendent — "While I'm in a showdown, your spells have [Repeat] ..." (820.1).
  if (def.cardType === "Spell") {
    const syndraRepeat = syndraSpellRepeatCost(state, playerId);
    if (syndraRepeat !== undefined) return syndraRepeat;
  }
  const grant = state.players[playerId].pendingRepeatGrant;
  if (grant !== undefined && grant.turnNumber === state.turnCount && def.cardType === "Spell") return adjustedBaseCost;
  if (def.cardType === "Spell" && nextPlayEffects(state, playerId, "Spell").some(effect => effect.repeatAtBaseCost)) return printedResourceCost(def);
  return undefined;
}

function printedResourceCost(def: CardDefinition): CostSpec {
  const { energy, powerAmount, powerDomain, powerDomains } = def.cost;
  return { energy, powerAmount, powerDomain, ...(powerDomains && { powerDomains }) };
}

function extraRepeatPrice(state: GameState, player: PlayerId, def: CardDefinition, index?: number) {
  const cost = index === undefined ? printedResourceCost(def) : def.repeatCosts![index]!;
  return reduceCostEnergy(cost, maraiSpireRepeatReduction(state, player));
}

function additionalBaseCostRepeatCount(state: GameState, player: PlayerId, def: CardDefinition): number {
  const count = nextPlayEffects(state, player, "Spell").filter(effect => effect.repeatAtBaseCost).length;
  if (!count) return 0;
  const native = def.repeatCost || def.repeatCosts || syndraSpellRepeatCost(state, player) || state.players[player].pendingRepeatGrant?.turnNumber === state.turnCount;
  return native ? count : count - 1;
}

function extraRepeatVariants(state: GameState, player: PlayerId, def: CardDefinition, grants: number, targetSets: Map<string | undefined, string[][]>, unpaidRule = false, initialMode?: string): RepeatElection[][] {
  const variants: RepeatElection[][] = [[]];
  if (!grants && !def.repeatCosts) return variants;
  const choices = spellModeChoices(def).flatMap(mode => {
    if (def.distinctRepeatModes && mode === initialMode) return [];
    const projected = withSpellMode(def, mode);
    const sets = targetSets.get(mode) ?? dedupeTargetSets(projected, enumerateValidTargetSets(state, projected, player, unpaidRule));
    targetSets.set(mode, sets);
    return sets.flatMap(targets => {
      return spellLocationChoices(state, projected, targets, player).map(({ moveDestination, battlefieldChoice }) => ({ targets, ...(mode && { mode }),
        ...(moveDestination !== undefined && { moveDestination }), ...(battlefieldChoice !== undefined && { battlefieldChoice }) }));
    });
  });
  const prices = [...(def.repeatCosts?.keys() ?? []), ...(grants ? [undefined] : [])];
  const options = prices.map(printedCostIndex => {
    const quotes = optionalCostQuotes(state, player, extraRepeatPrice(state, player, def, printedCostIndex));
    const elections = choices.flatMap(choice => quotes.map(quote => ({ ...choice,
      ...(printedCostIndex !== undefined && { printedCostIndex }), ...keywordElection(quote) })));
    return { printedCostIndex, elections };
  });
  for (const prefix of variants) {
    for (const { printedCostIndex, elections } of options) {
      const used = prefix.filter(choice => choice.printedCostIndex === printedCostIndex).length;
      if (used >= (printedCostIndex === undefined ? grants : 1)) continue;
      for (const election of elections) {
        if (!def.distinctRepeatModes || prefix.every(previous => previous.mode !== election.mode)) variants.push([...prefix, election]);
      }
    }
  }
  return variants;
}

/**
 * Apply a playCard action for a SPELL — the Process of Play (352-359):
 *  354: move the card from hand to the Chain (the state Closes, 354.1).
 *  355: choices were provided with the action (targets, Repeat — 355.1.a).
 *  356/357: determine and pay the total cost (Energy + Power + Repeat).
 *  358: legality was checked by validatePlaySpellAction (358.5: invalid
 *       plays never mutate state, so nothing needs unwinding here).
 *  359.3.a: the spell is a Finalized Chain Item and lingers on the Chain.
 *  337.4: the controller of the newest item gains Priority (Execute step).
 */
type InstructedSpellOrigin = NonNullable<NonNullable<GameState["pendingPlay"]>["spellOrigin"]>;

function instructedSpellCard(state: GameState, origin: InstructedSpellOrigin, instanceId: string) {
  return origin.from === "chain" ? state.chain.find(item => item.chainItemId === origin.occurrenceId && item.instanceId === instanceId)?.card
    : state.players[origin.owner][origin.from].find(card => card.instanceId === instanceId);
}

function applyPlaySpell(
  state: GameState,
  action: PlayCardLikeAction,
  found: CardInstance,
  confirmed?: SpellQuote,
  instructed?: InstructedSpellOrigin,
  paymentReceipt?: PlayPaymentReceipt,
): void {
  const player = state.players[action.player];
  const from = instructed?.from ?? ordinaryPlayPile(found);
  const occurrence = from === "chain" ? state.chain.find(item => item.chainItemId === instructed?.occurrenceId) : undefined;
  const container = from === "chain" ? [occurrence?.card] : state.players[instructed?.owner ?? found.ownerId][from];
  const cardIdx = container.indexOf(found);
  if (cardIdx < 0) return; // shouldn't happen (validated already)
  // R85 — 403.2: the chosen mode's targets and resolution (validated already).
  const def = playDefinition(getCardDefinition(found.entityId)!, action);
  // XCOST-REBUILD — the play pays no X (204.3.a); the X is paid at settlement by applyChooseSpellX.

  // R46 — a spell's "you may discard 1 as an additional cost" (Ruthless
  // Strike) suspends BEFORE payment / before the card moves to the Chain.
  if (openPlayDiscardCost(state, action, found.instanceId, def) === "paused") {
    if (instructed) {
      state.pendingPlay!.spellOrigin = instructed;
      if (paymentReceipt) state.pendingPlay!.paymentReceipt = paymentReceipt;
    }
    return;
  }
  // R47 — a printed non-discard additional cost (Meditation: "you may exhaust a
  // friendly unit") pauses here, before any resource is deducted.
  if (openPlayAdditionalCost(state, action, def) === "paused") {
    // WP-A — 355.1: the pause IS the play-time choice window (see applyPlayUnit).
    if (confirmed?.receipt.targetDiscounts && state.pendingPlay &&
        ["kill-unit", "kill-unit-or-gear", "return-unit", "return-gear", "kill-gear", "exhaust-unit", "spend-buff"].includes(state.pendingPlay.kind ?? "")) {
      state.pendingPlay.targetPricedPayment = true;
    }
    openWindowForDeclaredChoices(state, action.player, found.instanceId, def);
    return;
  }
  // LEGEND-23 — the Songstress "you may exhaust me and three friendly units" option (a Legend's,
  // offered only to a spell with no printed additional cost; see songstressOfferable).
  if (openSongstressAdditionalCost(state, action as PlayCardLikeAction, def) === "paused") return;

  // but the show-off answer is the LAST question, so the card's own state is
  // still untouched when it pauses).
  if (openPlayShowOff(state, action as PlayCardLikeAction, found, def) === "paused") return;
  // 431.3 (旧 430.3): the Pay Costs step may be funded by Add Reactions.
  if (action.addReactions && action.addReactions.length > 0) {
    executeAddReactions(state, action.player, action.addReactions);
  }

  const quote = confirmed?.action === action ? confirmed : spellQuote(state, action, def, spellQuoteParts(state, action, def, found, instructed?.cost));
  paySpellQuote(state, action.player, def, quote, action.additionalEnergyPaid);
  if (def.cost.additionalCost?.kind === "return-unit" && action.additionalCostPaid && def.targets.length === 1) {
    const target = def.targets[0]!;
    const choices = [action.targetInstanceIds ?? [], ...(action.repeatTargetInstanceIds ?? [])];
    if (choices.some(ids => ids.length > 0) && choices.every(ids => ids.every((id, index) =>
      !target.isValid(state, id, ids.slice(0, index), action.player)))) {
      throw new PendingPlayCancelled(`${def.name}: no chosen target remains legal after payment (358.5)`);
    }
  }
  const payRepeat = quote.repeat !== undefined;
  const [card] = container.splice(cardIdx, 1);
  if (!card) return;
  if (occurrence) delete occurrence.card;
  if (instructed || card.zone === "banishment") {
    card.controllerId = action.player;
    clearBanishmentVisit(card);
  }
  // 820 — Temporal Portal: the grant covers only the NEXT Spell; playing it
  // consumes the grant whether or not Repeat was paid.
  if (def.cardType === "Spell" && player.pendingRepeatGrant !== undefined) {
    state.resolutionTraces.push(`repeat-grant:consumed by ${def.entityId} (paidRepeat=${payRepeat || !!quote.receipt.repeatPaid}, 820)`);
    delete player.pendingRepeatGrant;
  }


  // spell card so its Effect ("If you paid the additional cost, deal 5 instead")
  // can read exactly the same fact the play path paid. Cleared when not paid so
  // a returned-to-hand card cannot leak a stale marker (mirrors applyPlayUnit).
  if (action.discardCostPaid === true) card.paidDiscardCost = true;
  else delete card.paidDiscardCost;

  // 354/359.3.a: the card moves to the Chain as a Finalized Chain Item.
  card.zone = "chain";
  state.finalizationCounter++;
  state.chainItemIdCounter++;
  const selectedModes = def.chooseModes ? modeInstructions(action).map(choice => ({ id: choice.id, targets: [...(choice.targets ?? [])] })) : undefined;
  if (selectedModes && def.modeResolutionOrder === "printed") {
    const order = def.modes!.map(mode => mode.id);
    selectedModes.sort((left, right) => order.indexOf(left.id) - order.indexOf(right.id));
  }
  const item: ChainItem = {
    executionBindingId: executionBindingFor(state, card.entityId).bindingId,
    chainItemId: `chain-${state.chainItemIdCounter}`,
    instanceId: card.instanceId,
    entityId: card.entityId,
    controllerId: action.player,
    itemType: "spell",
    effectText: def.ruleBasis,
    pending: false, // finalized synchronously (choices provided with the action)
    resolved: false,
    status: "finalized",
    targetInstanceIds: selectedModes?.flatMap(mode => mode.targets) ?? [...(action.targetInstanceIds ?? [])],
    targetChainItemIds: [...(action.targetChainItemIds ?? [])],
    repeatPaid: payRepeat,
    ...(from !== "hand" && { playOriginZone: from }),
    // 359.3.e.2.a: freeze the restrictions in force RIGHT NOW. A later change
    // to state.imposedTargetRestrictions must not retroactively alter this
    // item, and the imposing effect leaving must not retroactively legalise it.
    ...(state.imposedTargetRestrictions !== undefined && state.imposedTargetRestrictions.length > 0
      ? { targetRestrictions: state.imposedTargetRestrictions.map((r) => ({ ...r, allowedZones: [...r.allowedZones] })) }
      : {}),
    // R47 — "if you do" branch condition for a printed additional cost.
    // ABSENT unless paid: adding `false` to every item would change the state
    // hash of every spell replay (nothing else about them changed).
    ...(action.additionalCostPaid === true ? { paidAdditionalCost: true } : {}),
    // 820.2.a: one target set per additional execution; validated against the
    // definition. Absent = legacy re-use of the initial targets.
    repeatTargets: payRepeat && action.repeatTargetInstanceIds !== undefined
      ? action.repeatTargetInstanceIds.map((set) => [...set])
      : undefined,
    // JAYCE-1 / 820.2.a — the Repeat execution's own mode. ABSENT unless the Repeat changes mode.
    ...(payRepeat && action.repeatChosenModes !== undefined ? { repeatModes: [...action.repeatChosenModes] } : {}),
    // 832.1.d / 832.1.d.1 — the LOCKED snapshots of what was shown off while
    // this item was finalized (FAQ Radiance 2026-10-26: later changes are not
    // considered). ABSENT when nothing was shown, so every pre-832 replay
    // serializes byte-identically.
    ...(action.showOffRecords !== undefined && action.showOffRecords.length > 0
      ? { showOff: action.showOffRecords.map(cloneShowOffRecord) }
      : {}),
    // Rule 206 audit: the BASE cost actually deducted at finalization.
    // Repeat/additional payments stay in repeatPaid (rule 820), never here.
    // R46: a paid discard additional cost's printed reduction is reflected here
    // because it changes what was actually deducted.
    ...quote.receipt,
    ...(action.grantedFlow && { effectText: `${def.ruleBasis}${FLOW_CHAIN_MARKER}`,
      chainExitReplacements: [{ destination: "banishment" as const, sourceEntityId: card.entityId, sourceKey: card.instanceId }] }),
    ...(paymentReceipt?.length && { paymentReceipt }),
    ...(action.additionalEnergyPaid && { additionalEnergyPaid: action.additionalEnergyPaid }),
    ...(action.additionalPowerPaid && { additionalPowerPaid: action.additionalPowerPaid }),
    moveDestination: action.moveDestination,
    ...((def.moveTargetCount || def.requiresMoveDestination === "group") && { targetLocationSnapshots: captureMoveLocations(state, action.targetInstanceIds ?? []) }),
    ...(action.moveDestinations && { moveDestinations: [...action.moveDestinations] }),
    // 355.10.d: canonical ChainItem field. The alias `battlefieldIndex` (the
    // shape enumerated spell actions expose) is normalized into it here.
    battlefieldChoice: action.battlefieldChoice ?? action.battlefieldIndex,
    // R85 — 403.2: the chosen mode of a choose-one spell. ABSENT for every
    // other spell, so their Chain Items (and hashes) are unchanged.
    ...(action.chosenMode === undefined ? {} : { chosenMode: action.chosenMode }),
    ...(selectedModes && { selectedModes }),
    finalizedOrder: state.finalizationCounter,
    card,
  };
  // 355.10.c.1 / 740.4.a.1: the payer is chosen at resolution. The key is
  // absent for every card without an instruction cost (hash/replay unchanged).
  state.chain.push(item);
  recordEnemyChoice(state, item);
  emitChosenEvents(state, item); // Irelia - Fervent: "When you choose me" (355.7)
  for (const election of item.paidRepeatElections ?? []) {
    emitChosenEvents(state, { controllerId: item.controllerId, itemType: item.itemType, targetInstanceIds: election.targets });
  }

  // R84 — ask any printed pre-resolution choice now that the card is finalized
  // on the Chain (e.g. Keeper's Verdict: the owner chooses top/bottom before
  // the spell resolves). The hook runs after payment and after the item exists;
  // a thrown error is a genuine unsupported-state failure, not a retry point.
  def.onPlay?.(state, action.player, card.instanceId, action.targetInstanceIds ?? []);

  // Typed rule events: item creation, then one targeting event per chain
  // target bound during finalization (rule 426.3).
  emitChainItemCreated(state, item, quote.creationEventCost);
  for (const cti of item.targetChainItemIds) {
    const targetItem = state.chain.find((c) => c.chainItemId === cti);
    if (targetItem) emitChainItemTargeted(state, targetItem, item);
  }

  // 339.1: the pass sequence resets whenever an item is added to the Chain.
  state.chainPassSequence = [];
  // 347.2.a: a spell played during the Showdown breaks the all-passed
  // Focus sequence.
  if (state.activeShowdown !== null) {
    state.showdownPassSequence = [];
  }

  // 337.4: the controller of the next (newest) item on the Chain gains
  // Priority — the caster acts first in the Closed State (Execute step).
  state.priorityHolderId = action.player;
  if (instructed) {
    markCardPlayed(state, action.player, card.instanceId, card.entityId);
    if (instructed.exitReplacement) (item.chainExitReplacements ??= []).push(instructed.exitReplacement);
  }
}

function instructedGearPlayable(state: GameState, card: CardInstance, action: PlayCardLikeAction, cost: CostSpec): boolean {
  const def = getCardDefinition(card.entityId);
  return def?.cardType === "Gear" && !instructedPlayFormError(def) &&
    (action.battlefieldIndex === undefined ? !deployGearBaseBlocked(card) : legalDeployDestination(state, card, action.battlefieldIndex)) &&
    !cardPlayLockRejection(state, action.player, card) && revealPlayAffordable(state, action.player, card, cost);
}

export function instructedGearChoices(state: GameState, card: CardInstance, action: PlayCardLikeAction, cost: CostSpec): PlayCardLikeAction[] {
  const placements = gearDiscountQuotes(state, action.player, [{ cost }]).flatMap(({ cost: price, ...election }) => {
    if (!instructedGearPlayable(state, card, action, price)) return [];
    const play = { ...action, ...election };
    if (action.battlefieldIndex !== undefined || !isQuickDrawGear(card, state)) return [play];
    return [play, ...quickDrawControlledUnits(state, action.player).map(unit => ({ ...play, targetInstanceIds: [unit.instanceId] }))];
  });
  const clause = declaredNameTagChoice(getCardDefinition(card.entityId));
  return clause ? placements.flatMap(play => (clause.gainOneOf ?? NAMEABLE_TAGS).map(namedTag => ({ ...play, namedTag }))) : placements;
}

export function playInstructedGear(state: GameState, card: CardInstance, from: PlayFromZoneSource, cost: CostSpec, action: PlayCardLikeAction): void {
  const clause = declaredNameTagChoice(getCardDefinition(card.entityId));
  if (clause ? namedTagError(action.namedTag, clause.gainOneOf) : action.namedTag !== undefined) return;
  const price = electedGearQuote(gearDiscountQuotes(state, action.player, [{ cost }]), action)?.cost;
  if (!price || !state.players[card.ownerId][from].includes(card) || !instructedGearPlayable(state, card, action, price)) return;
  const additional = getCardDefinition(card.entityId)?.cost.additionalCost;
  if (additional && !payInstructedElection(state, action.player, additional, action)) return;
  applyPlayGear(state, action, card, { owner: card.ownerId, from, cost: price });
  markCardPlayed(state, action.player, card.instanceId, card, action.battlefieldIndex);
  for (const event of collectActionTriggerEvents(state, action)) pushTriggerEvent(state, event);
  pushCardPlayedEvents(state, action.player, card, from, price);
}

export function instructedSpellChoices(state: GameState, player: PlayerId, card: CardInstance, cost: CostSpec): PlayCardLikeAction[] {
  const def = getCardDefinition(card.entityId);
  if (!def || def.cardType !== "Spell" || instructedPlayFormError(def) ||
      cardPlayLockRejection(state, player, card)) return [];
  const ordinary = def.chooseModes ? modeBundleOffers(state, player, card, cost) : getSpellPlayActions(state, player, "neutralOpen", { card, cost }).filter((action): action is PlayCardLikeAction =>
    action.type === "playCard" && validatePlaySpellAction(state, action, card, cost).valid);
  const clause = declaredShowOffChoice(def);
  const plays = clause ? ordinary.flatMap(play => instructedShowOffElections(state, player, card, clause.spec).map(answer => ({ ...play, ...answer }))) : ordinary;
  // 355.1 / 356.1.b.3: an instructed play still elects granted additional costs.
  // Quote the instructed base price, then reuse Songstress's physical payer sets.
  if (songstressOfferable(state, player, def, cost)) {
    const elections = [{ additionalCostDeclined: true }, ...songstressUnitSets(songstressPayableUnits(state, player))
      .map(ids => ({ additionalCostPaid: true, additionalCostTargetIds: ids }))];
    return plays.flatMap(play => elections.flatMap(election => {
      const elected = { ...play, ...election };
      const checked = validatePlaySpellAction(state, elected, card, cost);
      return checked.valid ? [{ ...elected, ...(play.spellPrice && { spellPrice: checked.spellPrice }) }] : [];
    }));
  }
  if (!def.cost.additionalCost) return plays;
  const spec = def.cost.additionalCost;
  return additionalCostVariants(state, player, def).flatMap(election => {
    const probe = election.additionalCostDeclined ? state : structuredClone(state);
    if (!election.additionalCostDeclined && !payInstructedElection(probe, player, spec, election)) return [];
    return plays.flatMap(play => {
      const elected = { ...play, ...election };
      const checked = validatePlaySpellAction(probe, elected, card, cost);
      return checked.valid ? [{ ...elected, ...(play.spellPrice && { spellPrice: checked.spellPrice }) }] : [];
    });
  });
}

function payInstructedElection(state: GameState, player: PlayerId, spec: NonNullable<CostSpec["additionalCost"]>, election: Partial<PlayCardLikeAction>, receipt?: PlayPaymentReceipt): boolean {
  if (!election.additionalCostPaid) return !!election.additionalCostDeclined && spec.optional;
  if (spec.kind === "pay-xp") return payAdditionalXp(state, player, spec.amount);
  if (spec.kind === "pay-energy") {
    const quote = additionalResourceQuotes(state, player, spec).find(candidate => candidate.energyCredits === election.energyCredits);
    if (!quote) return false;
    return debitPoolQuote(state, player, { amount: spec.powerDomain ? quote.cost.powerAmount : quote.cost.energy,
      domain: spec.powerDomain, alsoEnergy: spec.powerDomain ? quote.cost.energy : 0 });
  }
  return !!election.additionalCostTargetId && payAdditionalTarget(state, player, spec, election.additionalCostTargetId, receipt);
}

export function playInstructedSpell(state: GameState, card: CardInstance, from: PlayFromZoneSource | "chain", cost: CostSpec, action: PlayCardLikeAction, occurrence?: ChainItem, exitReplacement?: ChainExitReplacement): boolean {
  if ((from === "chain" ? occurrence?.card !== card : !state.players[card.ownerId][from].includes(card)) || card.zone !== from ||
      !instructedSpellChoices(state, action.player, card, cost).some(choice => stableStringify(choice) === stableStringify(action))) return false;
  const checked = validatePlaySpellAction(state, action, card, cost);
  if (!checked.quote) return false;
  const additional = getCardDefinition(card.entityId)?.cost.additionalCost;
  const receipt: PlayPaymentReceipt | undefined = additional?.kind === "kill-unit" ? [] : undefined;
  if (additional && !payInstructedElection(state, action.player, additional, action, receipt)) return false;
  // 415.4 / 357.2: collect the elected legend-and-unit payment exactly once.
  if (!additional && action.additionalCostPaid && !paySongstress(state, action.player, action.additionalCostTargetIds ?? [])) return false;
  applyPlaySpell(state, action, card, additional && checked.spellPrice ? undefined : checked.quote,
    { owner: card.ownerId, from, cost, ...(occurrence && { occurrenceId: occurrence.chainItemId }), ...(exitReplacement && { exitReplacement }) }, receipt);
  return true;
}

/**
 * Apply a playCard action. Returns true when the play used the [Ambush]
 * Reaction entry (Unit plays) or the [Quick-Draw] Reaction entry (Gear plays);
 * the caller settles Priority/Focus after the trigger pass (see
 * `applyPlayUnit` / `applyPlayGear`).
 */
function applyPlayCard(
  state: GameState,
  action: PlayCardLikeAction,
  _rng: Rng,
  checked?: CheckedAction,
  receipt: PlayPaymentReceipt = [],
): boolean {
  const card = findPlayableCard(state, action.player, action.instanceId);
  if (!card) return false;
  const entityId = card.entityId;
  const modeDef = getCardDefinition(entityId);
  if (modeDef?.chooseModes && action.playTimeChoices === undefined) {
    openPlayTimeWindow(state, { playerId: action.player, instanceId: card.instanceId,
      choices: modeDef.modes!.map(mode => modeInstruction(mode.id)) });
    state.playTimeWindow!.chooseModes = modeDef.chooseModes;
    if (action.grantedFlow) state.playTimeWindow!.grantedFlow = true;
    return false;
  }
  const originZone = ordinaryPlayOrigin(card);
  // WP-A — once a RESUMED play (answers already on the action) finishes, the
  // window it belonged to is done, whether or not this card declared one.
  if (action.additionalCostPaid !== undefined || action.additionalCostDeclined !== undefined
      || action.playTimeChoices !== undefined || action.playTimeDeclined !== undefined) {
    closeWindowForPlay(state, action.instanceId);
  }
  let reaction = false;
  if (card.cardType === "Unit") {
    reaction = applyPlayUnit(state, action, card, false, checked?.unitBase, checked?.unitAccelerate, receipt);
    if (state.pendingPlay) state.pendingPlay.paymentReceipt = receipt;
  } else if (card.cardType === "Spell") {
    applyPlaySpell(state, action, card, checked?.quote, undefined, receipt);
    if (state.pendingPlay?.kind === "kill-unit") state.pendingPlay.paymentReceipt = receipt;
  } else if (card.cardType === "Gear") {
    reaction = applyPlayGear(state, action, card);
  } else {
    return false;
  }
  // EMPYREAN-R6 — a play suspended after 354.1 (Show Off pause, `pendingPlay` set) has already left hand, but it has
  // NOT completed: the ledger, the "next card" credit consumption and the played events belong to the completed play
  // (same order as a normal play: price → pay → ledger). Writing them at the pause would consume the credit before
  // the resumed play prices the card (Astral Heron, ven-044-166).
  if (card.zone !== originZone && state.pendingPlay === undefined) {
    markCardPlayed(state, action.player, action.instanceId, card, action.battlefieldIndex);
    // P1 — the generic play events fire exactly here: the card has left hand and the play is not suspended,
    // so a paused play and a resumed play can never emit twice.
    pushCardPlayedEvents(state, action.player, card, originZone);
  }
  return reaction;

}

function pushCardPlayedEvents(
  state: GameState,
  playerId: PlayerId,
  card: CardInstance,
  originZone?: PlayOriginZone,
  paidCost?: CostSpec,
): void {
  if (card.cardType !== "Unit" && card.cardType !== "Gear") return;
  const def = getCardDefinition(card.entityId);
  pushTriggerEvent(state, {
    kind: "cardPlayed",
    cardType: card.cardType,
    sourceInstanceId: card.instanceId,
    entityId: card.entityId,
    playerId,
    energyCost: paidCost?.energy ?? def?.cost.energy ?? card.energy ?? 0,
    powerCost: paidCost?.powerAmount ?? def?.cost.powerAmount ?? 0,
    ...(originZone !== undefined ? { originZone } : {}),
    ...playedBattlefieldFact(card),
  });
}

/**
 * LEGEND-16 — the `battlefieldIndex` fact of a played card: the Battlefield it occupies after the play, present
 * only when it is on one (383.4.a). Spread into a `cardPlayed` event; an off-Board play serializes unchanged.
 */
function playedBattlefieldFact(card: CardInstance): { battlefieldIndex?: number } {
  if (card.zone !== "battlefield") return {};
  return card.battlefieldIndex !== undefined ? { battlefieldIndex: card.battlefieldIndex } : {};
}

// ─── Move Unit Action (144) ──────────────────────────────────

/**
 * Generate moveUnit actions for ready units controlled by the player.
 * Rule 144.1: Standard Move during Main Phase (Neutral Open — 144.1.b/144.1.c
 * forbid Closed States and Showdowns; the caller guarantees this).
 * Rule 144.2: Exhausting the unit is the cost.
 * Rule 144.4.a: Base → Battlefield. In a duel there are never "2 other
 * players", so the 144.4.a.1 restriction (rule 447.2.a: multiplayer only) // RULE-DELETED-IN-1.5: 待语义复核
 * never applies — moving to a battlefield with enemy units is LEGAL and
 * makes the battlefield Contested (450), staging a Combat (323.8, 452).
 * Rule 144.4.b: Battlefield → Base.
 * Rule 144.4.c / 810: Battlefield → Battlefield ONLY with [Ganking]. Both the
 * enumeration and validation delegate to ganking.ts, which reads the single
 * live keyword predicate effects.ts::hasGanking (printed / granted /
 * continuous Mighty grant / Level). Round 30 Stream C removed the former
 * private predicate, which saw only printed and Level sources — a [Ganking]
 * granted this turn (Vault Breaker) or produced by Fiora's continuous ability
 * while Mighty was invisible to move legality.
 */
function getMoveUnitActions(state: GameState, playerId: PlayerId): Action[] {
  const actions: Action[] = [];
  const payable = state.battlefields.map((_, index) => {
    const cost = appliedMoveCostFor(state, playerId, index);
    return cost === undefined || canPayAppliedMoveCost(state, playerId, cost);
  });
  const offerBattlefieldMove = (instanceId: string, destination: number) => {
    const move: Extract<Action, { type: "moveUnit" }> = { type: "moveUnit", player: playerId, instanceId, destination };
    if (payable[destination]) actions.push(move);
    else actions.push(...fundedActionOffers(state, move, validateMoveUnitAction));
  };

  // Units at base → can move to any battlefield (144.4.a; 144.4.a.1 is
  // multiplayer-only and a duel has no "2 other players")
  // 182/188: the movable set is what the player CONTROLS in a base, not what
  // the array happens to hold (a recalled Possession Unit lives in its owner's
  // array). Gear are filtered by type (148.2) — the helper is Units-only.
  for (const unit of baseUnitsControlledBy(state, playerId)) {
    // Rule 148.2: Gear are not Units — the base array also stores gear
    // (gear.ts location model); never offer gear as movable units.
    if (!isUnitInstance(unit)) continue;
    if (unit.hidden) continue; // 811.1.c.1: a facedown card is not a Unit
    if (unit.exhausted) continue; // must be ready (144.2)
    // VEX — instance-level "can't move this turn" (Vex Apathetic). Same
    // predicate as validation below, so enumeration and validation agree.
    if (unitCannotMoveThisTurn(unit)) continue;
    for (let bf = 0; bf < state.battlefields.length; bf++) {
      offerBattlefieldMove(unit.instanceId, bf);
    }
  }

  // Units on battlefields → can move to base (144.4.b) or to other battlefields if Ganking (144.4.c / 810)
  for (let bfIdx = 0; bfIdx < state.battlefields.length; bfIdx++) {
    const bf = state.battlefields[bfIdx]!;
    for (const unit of bf.units) {
      if (unit.controllerId !== playerId) continue;
      if (!isUnitInstance(unit)) continue;
      if (unit.hidden) continue; // 811.1.c.1: facedown cards are not Units
      if (unit.exhausted) continue; // must be ready (144.2)
      // VEX — instance-level "can't move this turn" (Vex Apathetic). Reads the
      // same flag as validation; a unit under this restriction yields no
      // move actions at all (neither to base nor to another battlefield).
      if (unitCannotMoveThisTurn(unit)) continue;
      if (!unitCannotMoveToBase(state, unit)) {
        actions.push({
          type: "moveUnit", player: playerId,
          instanceId: unit.instanceId, destination: "base",
        });
      }
      for (const otherBf of gankingBattlefieldDestinations(state, unit)) {
        offerBattlefieldMove(unit.instanceId, otherBf);
      }
    }
  }

  return actions;
}

/**
 * Validate a moveUnit action.
 * Rule 144.1: Main Phase only (Neutral Open: 144.1.b Closed, 144.1.c
 * Showdown). Rule 144.2: Unit must be ready.
 * Rule 144.4.a: Base → Battlefield (144.4.a.1 is multiplayer-only).
 * Rule 144.4.b: Battlefield → Base.
 * Rule 144.4.c: Ganking (battlefield → battlefield) is a keyword ability,
 * not part of the Standard Move — not supported.
 */
function validateMoveUnitAction(
  state: GameState,
  action: Extract<Action, { type: "moveUnit" }>,
): ValidationResult {
  if (action.addReactions?.length) {
    if (action.declineAppliedMoveCost || !appliedMoveCostFor(state, action.player, action.destination)) {
      return { valid: false, error: "Add Reactions require an applied move cost to pay (430.3)" };
    }
    return validateWithAddReactionProbe(state, action, validateMoveUnitAction)!;
  }
  if (state.phase !== "main") {
    return { valid: false, error: `Cannot move unit in "${state.phase}" phase (must be main)` };
  }
  if (isClosedState(state)) {
    return { valid: false, error: "Cannot move units during a Closed State (rule 144.1.b)" };
  }
  if (state.activeShowdown !== null) {
    return { valid: false, error: "Cannot move units during a Showdown or Combat (rule 144.1.c)" };
  }
  if (action.player !== state.turnPlayerId) {
    return { valid: false, error: "Only the turn player can move units" };
  }

  const gear = findBoardGear(state, action.instanceId);
  if (gear !== undefined && !isUnitInstance(gear)) {
    return { valid: false, error: "A Gear is not a Unit and cannot make a Standard Move (144.4; Gear Move is unsupported)" };
  }
  const unit = findUnit(state, action.instanceId);
  if (!unit) {
    return { valid: false, error: `Unit ${action.instanceId} not found` };
  }
  if (unit.hidden) {
    return { valid: false, error: "A facedown hidden card is not a Unit and cannot move (rules 811.1.c.1, 422.3)" };
  }
  if (unit.controllerId !== action.player) {
    return { valid: false, error: "You do not control this unit" };
  }
  if (unit.exhausted) {
    return { valid: false, error: "Unit is exhausted (cannot move, rule 144.2)" };
  }
  // VEX — instance-level "can't move this turn" (Vex Apathetic, unl-150-219).
  // Same predicate as enumeration above, so an action that passes enumeration
  // will also pass here (and vice versa). Restriction expires end-of-turn (317.2.c).
  if (unitCannotMoveThisTurn(unit)) {
    return { valid: false, error: "This unit can't move this turn (Vex Apathetic restriction)" };
  }
  if (unit.zone !== "base" && unit.zone !== "battlefield") {
    return { valid: false, error: `Unit is in zone "${unit.zone}" (must be base or battlefield)` };
  }

  if (action.destination === "base") {
    // 144.4.b: Battlefield → Base
    if (unit.zone !== "battlefield") {
      return { valid: false, error: "Can only move to base from a battlefield (rule 144.4.b)" };
    }

    // board-wide / Battlefield-scoped prohibitions (Minotaur Reckoner, Vilemaws
    // Lair). One shared predicate, so enumeration and validation agree.
    if (unitCannotMoveToBase(state, unit)) {
      return { valid: false, error: "This unit can't move to base (144.4.b)" };
    }
  } else {
    // 144.4.a: Base → Battlefield — legal even when enemy units are present
    // in a duel (144.4.a.1 restricts only battlefields with units from
    // "2 other players", rule 447.2.a). // RULE-DELETED-IN-1.5: 待语义复核
    // 144.4.c / 810: Battlefield → Battlefield is allowed only with Ganking keyword.
    const bf = state.battlefields[action.destination];
    if (!bf) {
      return { valid: false, error: `Invalid battlefield index ${action.destination}` };
    }

    if (unit.zone === "battlefield") {
      if (unit.battlefieldIndex === action.destination) {
        return { valid: false, error: "Unit is already at this battlefield" };
      }
      if (!canMoveBattlefieldToBattlefield(state, unit, action.destination)) {
        return { valid: false, error: "Can only move to a battlefield from base (rule 144.4.a; battlefield-to-battlefield is Ganking, rule 144.4.c)" };
      }
    } else if (unit.zone !== "base") {
      return { valid: false, error: "Can only move to a battlefield from base (rule 144.4.a; battlefield-to-battlefield is Ganking, rule 144.4.c)" };
    }
  }

  // CR 204.4.c / 358.5 — Applied Cost imposed on the move by a permanent at the
  // destination (Gravity Field). "Can't pay or chooses not to pay ⇒ cannot
  // perform the Game Action." Checked here, before any mutation, so the refused
  // move leaves the pool and board exactly as before. Shared seam: the same
  // predicate is charged in applyMoveUnit.
  const appliedCost = appliedMoveCostFor(state, action.player, action.destination);
  if (appliedCost !== undefined) {
    if (action.declineAppliedMoveCost === true) {
      return { valid: false, error: "Declined the Applied Cost for this Move (204.4.c / 358.5)" };
    }
    if (!canPayAppliedMoveCost(state, action.player, appliedCost)) {
      return { valid: false, error: "Cannot pay the Applied Cost to move to this battlefield (204.4.c)" };
    }
  }

  return { valid: true };
}

/**
 * Apply a moveUnit action to the (already-cloned) state.
 * Rule 144.2: Exhaust the unit (cost of moving).
 * Rule 450: moving to a Battlefield not controlled by the mover makes it
 * Contested. Rule 452: Units may cause Combat when they Move. Rule 453:
 * when the Move action is complete, a Cleanup runs (done by applyAction) —
 * Cleanup stages the Showdown/Combat for the turn player to begin (323.7-323.12).
 */
function applyMoveUnit(
  state: GameState,
  action: Extract<Action, { type: "moveUnit" }>,
  _rng: Rng,
): void {
  const player = state.players[action.player];
  assertNotGearMove(state, action.instanceId, "applyMoveUnit");
  const unit = findUnit(state, action.instanceId);
  if (!unit) return; // shouldn't happen (validated)

  // CR 204.4.c / 358.5 — debit the Applied Cost BEFORE the Unit is placed or
  // exhausted. Validation already proved payability; if the debit still cannot
  // complete, throw so `applyActionTransactional` drops the clone — "paid but
  // the move then failed" leaves resources and board exactly as before, never a
  // half-paid move or a silently consumed cost.
  const appliedCost = appliedMoveCostFor(state, action.player, action.destination);
  if (action.addReactions?.length) executeAddReactions(state, action.player, action.addReactions);
  if (appliedCost !== undefined && !payAppliedMoveCost(player, appliedCost)) {
    throw new Error("Applied Move Cost unpaid at finalization (204.4.c / 358.5)");
  }


  const origin = moveOrigin(unit);
  // Remove from current location
  removeFromCurrentLocation(state, unit);

  if (action.destination === "base") {
    unit.zone = "base";
    unit.battlefieldIndex = undefined;
    // 056: Base storage is owner-keyed; a controlled-but-not-owned token
    // returns to its OWNER's array, never the controller's.
    state.players[unit.ownerId].base.push(unit);
  } else {
    const bf = state.battlefields[action.destination]!;
    unit.zone = "battlefield";
    unit.battlefieldIndex = action.destination;
    bf.units.push(unit);
    applyContestedOnArrival(state, action.destination, action.player);
  }

  // Exhaust the unit (rule 144.2: cost of moving). R86 — written after the
  // unit is placed so the becameExhausted snapshot names its final location.
  markExhausted(state, unit, action.player);

  // 383.1 / 144: the Standard Move completed (either direction, including
  // Battlefield→Battlefield Ganking). Recalls never reach this function (458.1).
  recordMove(state, unit, origin, false);

  player.actionsThisTurn++;
}

// ─── Activated Abilities (rules 145.2 / 376-381) ─────────────

/**
 * Rule 377.1: an Activated Ability is a cost before the ":" and an effect
 * after it. The ability DATA lives in activated.ts, keyed by the printed
 * entityId (never by mutable state), so enumeration, validation and apply all
 * read the same table.
 *
 * Timing (145.2 / 381): the Activated Ability of a Unit may be executed only
 * on the controlling player's turn, during the Main Phase, in an Open State,
 * and not during a Showdown. The caller (getLegalActions) already sits inside
 * exactly that block; the validation repeats every gate because a directly
 * submitted action must not bypass them.
 *
 * Scope limit: activation resolves immediately (no Closed-State response
 * window, 377.3.b.2) — the same documented off-chain slice as Equip v0.
 * Round 30 Stream B adds two spec-driven exceptions on top of that slice:
 *  - `costKillSource` (429.2): "Kill this" is paid through killGear before the
 *    effect, including the 186.1 exit for a Gear token.
 *  - `resolvesImmediately` (429.2): an Add ability is paid and resolved in the // RULE-DELETED-IN-1.5: 待语义复核
 *    same action, with no Chain item (a token has no execution binding, and
 *    429.2.a forbids a Priority pass for Add abilities anyway). // RULE-DELETED-IN-1.5: 待语义复核
 */
type ActivateAbilityAction = Extract<Action, { type: "activateAbility" }>;

/**
 * 432.2.b gate for an activated ability whose linked effect draws on the
 * activation's RNG-less resolution path.
 *
 * `ActivatedAbilityContext` has no `rng`, so `burnout.ts::drawWithBurnOut`
 * cannot randomize the Trash back into the Main Deck when the draw Burns Out.
 * Cards that record that gap in `supportNotes`
 * (`ACTIVATED_DRAW_RNG_SUPPORT_NOTE`, e.g. Poro Snax "Kill this: Draw 1") are
 * therefore not OFFERED and not ACCEPTED while the draw would need the
 * shuffle — the action can no longer be legal and then throw at resolution.
 *
 * Enumeration and validation call this one function, so the offered set and
 * the accepted set cannot diverge. Only the "needs the shuffle" state is
 * refused: a normal draw (Main Deck has the card) stays fully supported, and
 * the 431.3 empty-deck/empty-Trash Burn Out needs no RNG at all. // RULE-DELETED-IN-1.5: 待语义复核
 *
 * "Kill this" is paid before the effect (203.1 / 429.2), so the source itself
 * is already in Trash when the draw happens; that card is counted here.
 */
function activatedDrawRngError(
  state: GameState,
  playerId: PlayerId,
  source: CardInstance,
  spec: ActivatedAbilitySpec,
): string | null {
  const definition = getCardDefinition(source.entityId);
  if (definition?.supportNotes?.includes(ACTIVATED_DRAW_RNG_SUPPORT_NOTE) !== true) return null;
  const trashAfterCosts =
    state.players[playerId].trash.length + (spec.costKillSource === true ? 1 : 0);
  // The recorded gap only covers a draw; every card carrying the note draws 1.
  if (!burnOutRequiresRandomRecycle(state, playerId, 1, trashAfterCosts)) return null;
  return (
    `"${source.entityId}" cannot draw while the Main Deck is empty and the Trash is not: ` +
    `432.2.b needs a randomized Trash recycle that an activated ability cannot perform`
  );
}

/** 823.1.b / 204.1.b: the ONE check for the self "Spend my buff" cost. */
function activatedSpendBuffCostError(spec: ActivatedAbilitySpec, source: CardInstance): string | null {
  if (spec.costSpendBuff === undefined || spec.costSpendBuff <= 0) return null;
  if (!hasBuff(source)) {
    return `"${source.entityId}" has no buff to spend (cost: Spend my buff, 823.1.b)`;
  }
  return null;
}

function getActivateAbilityActions(state: GameState, playerId: PlayerId): Action[] {
  const actions: Action[] = [];
  const player = state.players[playerId];
  // P1b-2a: Battlefield abilities any player may use (Black Market) join the controlled sources, so
  // a non-controller is offered them too; the per-spec `anyPlayerMayActivate` gate decides below.
  const battlefieldSources: CardInstance[] = [];
  for (let index = 0; index < state.battlefields.length; index++) {
    const bfSource = battlefieldAbilitySourceOf(state, battlefieldAbilitySourceId(index));
    if (bfSource !== undefined) battlefieldSources.push(bfSource);
  }
  for (const source of [...controlledActivatedAbilitySources(state, playerId), ...battlefieldSources]) {
    const abilities = activatedAbilitiesOf(source, state);
    for (let abilityIndex = 0; abilityIndex < abilities.length; abilityIndex++) {
      // 145.2 / 381 / 813.1.c.2: the ONE timing decision validation also uses.
      // In a Neutral Open Main Phase this only lets the turn player through; in
      // a Closed State it lets the Priority holder activate reaction-timed
      // abilities and nothing else. A Showdown raises UnsupportedRule from the
      // same function — it is never reached here, because no Showdown branch
      // calls this enumerator.
      if (activatedTimingError(state, playerId, source, abilities[abilityIndex]) !== null) continue;
      // P1b-2a: a Battlefield pseudo-source is offered only for an `anyPlayerMayActivate` spec.
      if (isBattlefieldAbilitySource(source) && abilities[abilityIndex]!.anyPlayerMayActivate !== true) continue;
     // 204.1.b: one offered action per selectable Base Cost option.
     for (const choice of activatedCostOptionChoices(activatedCostSpecHere(state, source, abilities[abilityIndex]!))) {
      const spec = choice.spec;
      // 203.3: a Cost the player cannot pay means they cannot activate.
      if ((spec.costXp ?? 0) > player.xp) continue;
      // 377.2.b: use condition (live XP threshold) — same function as validate/apply/431.3.
      if (activationUseConditionError(state, playerId, source, spec) !== null) continue;
      const activationCtx = activationPaymentCtx(state, source, spec);
      if (activatedEnergyCostError(state, playerId, source, spec, activationCtx) !== null) continue;
      if (activatedPowerCostError(state, playerId, spec, activationCtx) !== null) continue;
      // 143.3: an [Exhaust] cost requires a ready source.
      if (spec.costExhaust === true && source.exhausted) continue;
      // 443.1.a / 442.1.a.1: "Disempower this" is payable only while Empowered.
      if (spec.costDisempowerSource === true && !source.empowered) continue;
      // 823.1.b: a "Spend my buff" cost needs a buff on the source itself.
      if (activatedSpendBuffCostError(spec, source) !== null) continue;
      if (spec.requiresSourceNotEmpowered === true && !canGainEmpowerStack(source)) continue;
      // 432.2.b: an RNG-less draw that would Burn Out is unsupported in this
      // state, so the activation is not offered (activatedDrawRngError).
      if (activatedDrawRngError(state, playerId, source, spec) !== null) continue;

      const exhaustChoices = spec.costExhaustUnit === undefined
        ? [undefined]
        : exhaustUnitCandidates(state, playerId, source.instanceId, spec.costExhaustUnit.scope)
            .filter((unit) => spec.costExhaustUnitMighty !== true || isMighty(state, unit))
            .map((unit) => unit.instanceId);
      if (exhaustChoices.length === 0) continue;

      // 423.1.a: every legal selection of hand cards for a "Discard N" cost. The
      // selection is a COST, never an effect target.
      const discardSpec = spec.costDiscardFromHand;
      let discardSelections: string[][] | undefined;
      if (discardSpec !== undefined) {
        const discardIds = player.hand
          .filter((card) => (discardSpec.types as readonly string[]).includes(card.cardType))
          .map((card) => card.instanceId);
        if (discardIds.length < discardSpec.count) continue;
        discardSelections = combinationsOf(discardIds, discardSpec.count);
      }
      // 056.2 / 203.1: every friendly Board Unit may pay a "Kill a friendly unit" cost.
      const killChoices: (string | undefined)[] = spec.costKillFriendlyUnit === undefined
        ? [undefined]
        : activatedKillCandidates(state, playerId, spec);
      if (killChoices.length === 0) continue;

      const recycleCount = spec.costRecycleFromTrash ?? 0;
      let recycleSelections: string[][] | undefined;
      if (recycleCount > 0) {
        // 416: every legal selection of N Main Deck cards physically in this
        // player's Trash. The selection is a COST, never an effect target.
        const trashIds = player.trash
          .filter((card) => card.ownerId === playerId && card.zone === "trash" && card.cardType !== "Rune" &&
            // B4 — same type restriction activatedRecycleCostError applies ("Recycle a unit from your trash").
            (spec.costRecycleCardType !== "Unit" || card.cardType === "Unit"))
          .map((card) => card.instanceId);
        if (trashIds.length < recycleCount) continue;
        recycleSelections = combinationsOf(trashIds, recycleCount);
      }
      // 203.1 / 428.1: every legal selection of Unit / Gear cards in this
      // player's own Trash for the banish cost. Spells and Runes never qualify.
      const banishSpec = spec.costBanishFromTrash;
      let banishSelections: string[][] | undefined;
      if (banishSpec !== undefined) {
        const banishIds = player.trash
          .filter((card) => card.ownerId === playerId && card.zone === "trash" &&
            (banishSpec.types as readonly string[]).includes(card.cardType))
          .map((card) => card.instanceId);
        if (banishIds.length < banishSpec.count) continue;
        banishSelections = combinationsOf(banishIds, banishSpec.count);
      }
      const targetSelections = activatedTargetSelections(state, source, playerId, spec);
      if (targetSelections.length === 0) continue;
      // R79: an X cost is chosen by the activating player (356). Every legal
      // value comes from the same decision function the validator and apply use,
      // so the offered set and the accepted set cannot diverge.
      const xChoices = activatedXSelections(state, playerId, source, spec);
      if (xChoices.length === 0) continue;
      // 355.10.d: "to a battlefield" — a Location choice over the Battlefields that exist (never a target).
      const battlefieldChoices: Array<number | undefined> = spec.requiresBattlefieldChoice === true
        ? state.battlefields.map((_bf, index) => index).filter(index => !activatedBattlefieldChoiceError(state, spec, source, index))
        : [undefined];
      if (battlefieldChoices.length === 0) continue;
      for (const exhaustUnitInstanceId of exhaustChoices) {
        for (const costKillUnitInstanceId of killChoices) {
        for (const costRecycleInstanceIds of recycleSelections ?? [undefined]) {
          for (const costBanishInstanceIds of banishSelections ?? [undefined]) {
          for (const costDiscardInstanceIds of discardSelections ?? [undefined]) {
          for (const targetInstanceIds of targetSelections) {
            if (usesPayerLocation(spec) && payerMoveDestination(state, exhaustUnitInstanceId, targetInstanceIds[0]) === undefined) continue;
            // LEGEND-5 — 355.4: a Move Destination is a relevant choice of its own. An ability whose
            // Move has no legal Location is not offered (355.8); the same function validation reads.
            const moveChoices: Array<"base" | number | undefined> = spec.requiresMoveDestination === undefined
              ? [undefined]
              : activatedMoveDestinationsFor(state, targetInstanceIds[0]);
            if (moveChoices.length === 0) continue;
            const tax = targetInstanceIds.length ? deflectTaxForTargets(state, playerId, targetInstanceIds) : 0;
            const affordableX = tax === 0 ? xChoices : xChoices.filter(x => canPayActivationWithDeflect(player, spec, activationCtx, x, tax));
            for (const x of affordableX) for (const moveDestination of moveChoices) for (const battlefieldChoice of battlefieldChoices) actions.push({
              type: "activateAbility",
              player: playerId,
              instanceId: source.instanceId,
              abilityIndex,
              ...(exhaustUnitInstanceId === undefined ? {} : { exhaustUnitInstanceId }),
              ...(costKillUnitInstanceId === undefined ? {} : { costKillUnitInstanceId }),
              ...(costRecycleInstanceIds === undefined ? {} : { costRecycleInstanceIds }),
              ...(costBanishInstanceIds === undefined ? {} : { costBanishInstanceIds }),
              ...(costDiscardInstanceIds === undefined ? {} : { costDiscardInstanceIds }),
              ...(targetInstanceIds.length === 0 ? {} : { targetInstanceIds }),
              ...(x === undefined ? {} : { x }),
              ...(moveDestination === undefined ? {} : { moveDestination }),
              ...(battlefieldChoice === undefined ? {} : { battlefieldChoice }),
              ...(choice.id === undefined ? {} : { costOptionId: choice.id }),
            } as ActivateAbilityAction);
          }
          }
          }
        }
        }
      }
     }
    }
  }
  return actions;
}

/**
 * 204.1.b — the ONE decision for which Base Cost an activation pays. Returns the
 * spec with the chosen option's energy/power/xp/exhaust components substituted
 * (shared components — Recycle, [Exhaust] a Unit, Kill, X — are kept). Used by
 * enumeration, validation and apply so they cannot diverge. A spec without
 * `costOptions` is the legacy single-cost path: it passes through unchanged and
 * a stray `costOptionId` is rejected instead of ignored.
 */
function resolveActivatedCostOption(
  spec: ActivatedAbilitySpec,
  costOptionId: unknown,
): { spec: ActivatedAbilitySpec; id?: string } | { error: string } {
  const options = spec.costOptions;
  if (options === undefined) {
    if (costOptionId === undefined) return { spec };
    return { error: `This activated ability has no cost options, but costOptionId=${String(costOptionId)} was supplied (204.1.b)` };
  }
  let option: ActivatedCostOption | undefined;
  if (costOptionId === undefined) {
    if (options.length !== 1) {
      return { error: `This ability has ${options.length} Base Cost options; costOptionId is required (204.1.b: ${options.map((o) => o.id).join(", ")})` };
    }
    option = options[0];
  } else {
    if (typeof costOptionId !== "string") {
      return { error: `costOptionId must be a single option id string, got ${JSON.stringify(costOptionId)} (204.1.b: exactly one Base Cost)` };
    }
    option = options.find((o) => o.id === costOptionId);
    if (!option) return { error: `Unknown cost option "${costOptionId}" (204.1.b: ${options.map((o) => o.id).join(", ")})` };
  }
  const { costEnergy: _e, costPower: _p, costXp: _x, costExhaust: _h, costOptions: _o, ...rest } = spec;
  const { id, ...paid } = option!;
  return { spec: { ...rest, ...paid } as ActivatedAbilitySpec, id };
}

function activatedCostOptionChoices(spec: ActivatedAbilitySpec): { spec: ActivatedAbilitySpec; id?: string }[] {
  if (spec.costOptions === undefined) return [{ spec }];
  return spec.costOptions.map((o) => {
    const r = resolveActivatedCostOption(spec, o.id) as { spec: ActivatedAbilitySpec; id: string };
    return { spec: r.spec, id: r.id };
  });
}

/**
 * Board cards a player controls that may carry an Activated Ability: Units in
 * Base / at a Battlefield plus Gear in Base (the gear.ts physical location
 * model), skipping facedown cards (422.3 / 811.1.c.1). A Gear is not a Unit
 * (148.2) but it can still print an ability (Garbage Grabber, ogn-099-298).
 */
function controlledActivatedAbilitySources(state: GameState, playerId: PlayerId): CardInstance[] {
  const out: CardInstance[] = [];
  // 182/188: an Activated Ability of "a permanent you control" is control-
  // scoped. Units come from the control view of both Bases; Gear is read the
  // same way (a Gear taken by gainControlOfGear sits in its owner's array).
  for (const card of baseUnitsControlledBy(state, playerId)) {
    if (!card.hidden) out.push(card);
  }
  for (const card of baseCardsControlledBy(state, playerId)) {
    if (card.cardType === "Gear" && !isUnitInstance(card) && !card.hidden) out.push(card);
  }
  for (const bf of state.battlefields) {
    for (const unit of bf.units) {
      if (unit.controllerId === playerId && isUnitInstance(unit) && !unit.hidden) out.push(unit);
    }
  }
  out.push(...state.players[playerId].runeBoard.filter(rune => !rune.hidden && rune.controllerId === playerId));
  // 174.8 / 376: a Legend's Activated Abilities are functional from the Legend Zone.
  for (const legend of legendZoneCardsOf(state.players[playerId])) {
    if (legend.controllerId === playerId && legend.cardType === "Legend" && !legend.hidden) out.push(legend);
  }
  return out;
}

/** P1b-2a: the transient Battlefield pseudo-source (never a Board CardInstance). */
function isBattlefieldAbilitySource(source: CardInstance): boolean {
  return source.cardType === "Battlefield" && source.instanceId === battlefieldAbilitySourceId(source.battlefieldIndex ?? -1);
}

/** 380 / 174.8: an activated ability's source is a Board object or a Legend in the Legend Zone. */
function activatedAbilitySourceOf(state: GameState, instanceId: string): CardInstance | undefined {
  const board = findBoardCard(state, instanceId);
  if (board) return board;
  for (const player of state.players) {
    const legend = legendZoneCardsOf(player).find((c) => c.instanceId === instanceId);
    if (legend) return legend;
  }
  // P1b-2a: a Battlefield's printed Activated Ability (Black Market) names the Battlefield pseudo-source.
  return findBoardRune(state, instanceId) ?? battlefieldAbilitySourceOf(state, instanceId);
}

function* orderedPayerTuples(ids: readonly string[], count: number, chosen: string[] = []): Generator<string[]> {
  if (count > ids.length) return;
  if (chosen.length === count) {
    yield [...chosen];
    return;
  }
  for (const id of ids) {
    if (chosen.includes(id)) continue;
    chosen.push(id);
    yield* orderedPayerTuples(ids, count, chosen);
    chosen.pop();
  }
}

/** Deterministic, order-preserving enumeration of `count`-element combinations. */
function combinationsOf<T>(items: readonly T[], count: number): T[][] {
  if (count === 0) return [[]];
  if (count > items.length) return [];
  const out: T[][] = [];
  const pick: T[] = [];
  const walk = (start: number): void => {
    if (pick.length === count) {
      out.push([...pick]);
      return;
    }
    const remaining = count - pick.length;
    for (let i = start; i <= items.length - remaining; i++) {
      pick.push(items[i]!);
      walk(i + 1);
      pick.pop();
    }
  };
  walk(0);
  return out;
}

/**
 * M1: payment context of a direct activation. An ability with an X cost
 * (Pay any amount) never uses restricted resources — X is paid after the base
 * cost and its probe is independent of the base prepay.
 */
function activationPaymentCtx(
  state: GameState,
  source: { cardType: string },
  spec: { xCost?: unknown },
): PaymentContext | undefined {
  if (spec.xCost !== undefined) return undefined;
  return paymentContextFor(state, "activate", source.cardType);
}

/** Energy affordability of an activated ability's base cost (356 / 163.1). */
function activatedEnergyCostError(
  state: GameState,
  playerId: PlayerId,
  source: CardInstance,
  spec: NonNullable<ReturnType<typeof activatedAbilityAt>>,
  ctx?: PaymentContext,
): string | null {
  // prod-cm: the live reduction (primitives-prod-cm.ts) — the same read payment uses.
  const printed = activatedEnergyDue(state, source, spec);
  if (printed === 0) return null;
  // M1: restricted Energy prepays the base Energy cost (direct activation only).
  const need = reduceCostByRestricted(
    state.players[playerId],
    { energy: printed, powerAmount: 0, powerDomain: "Universal" },
    ctx,
  ).energy;
  if (need === 0) return null;
  const available = maxSpendableEnergy(state.players[playerId]);
  if (available >= need) return null;
  return `Not enough Energy: ability costs ${need} Energy, player ${playerId} can produce ${available} (rule 356 / 163.1)`;
}

/** Power affordability of an activated ability's base cost (356 / 163.2). */
function activatedBasePowerDue(player: PlayerState, spec: ActivatedAbilitySpec, ctx?: PaymentContext): number {
  const cost = spec.costPower;
  if (!cost) return 0;
  return reduceCostByRestricted(player, { energy: 0, powerAmount: cost.amount, powerDomain: cost.domain }, ctx).powerAmount;
}

function canPayActivationWithDeflect(player: PlayerState, spec: ActivatedAbilitySpec, ctx: PaymentContext | undefined, x: number | undefined, tax: number): boolean {
  const xPower = spec.xCost?.kind === "power" ? x ?? 0 : 0;
  return canPayDeflect(player, activatedBasePowerDue(player, spec, ctx) + xPower + tax);
}

function activatedPowerCostError(
  state: GameState,
  playerId: PlayerId,
  spec: NonNullable<ReturnType<typeof activatedAbilityAt>>,
  ctx?: PaymentContext,
): string | null {
  const printedCost = spec.costPower;
  if (!printedCost || printedCost.amount === 0) return null;
  // M1: restricted Power prepays the base Power cost (direct activation only).
  const reducedAmount = activatedBasePowerDue(state.players[playerId], spec, ctx);
  if (reducedAmount === 0) return null;
  const cost = { ...printedCost, amount: reducedAmount };
  // R71: this gate used to count ONLY printed Rune domains, so pooled Power —
  // including Universal Power added by an Add ability (431.3 / 430.3) — could
  // never fund an activated ability even though `payPower` would spend it.
  // That is a validation/apply divergence (the payment primitive is the only
  // authority), so the gate now asks the same primitive on a throwaway clone.
  const scratch = structuredClone(state.players[playerId]);
  if (payPower(scratch, cost.domain, cost.amount)) return null;
  const available =
    getAvailablePower(state.players[playerId], cost.domain) +
    Object.entries(state.players[playerId].powerPool)
      .filter(([domain]) => domain === cost.domain || domain === "Universal")
      .reduce((sum, [, amount]) => sum + amount, 0);
  return `Not enough ${cost.domain} Power: ability costs ${cost.amount}, player ${playerId} can produce ${available} (rule 356 / 163.2)`;
}

/**

/**
 * Every X value to OFFER for one ability. `[undefined]` for a spec without an
 * X cost (the action carries no `x`). Otherwise the declared `[min, max]` band
 * intersected with what the player can actually pay — the upper bound is only
 * a loop bound (an over-count for a domain-specific Power X); legality comes
 * exclusively from `activatedXAmountError`.
 */
function activatedXSelections(
  state: GameState,
  playerId: PlayerId,
  source: CardInstance,
  spec: NonNullable<ReturnType<typeof activatedAbilityAt>>,
): (number | undefined)[] {
  const xCost = spec.xCost;
  if (xCost === undefined) return [undefined];
  const player = state.players[playerId];
  // 163.1: Energy = pool + ready Runes. 163.2 / 163.2.b: Power = pool + any
  // Rune on the Rune Board (a Rune may be recycled even while exhausted).
  const payable = xCost.kind === "energy"
    ? maxSpendableEnergy(player)
    : player.runeBoard.length +
      Object.values(player.powerPool).reduce((sum, amount) => sum + amount, 0);
  const bound = xCost.max === undefined ? payable : Math.min(payable, xCost.max);
  const out: (number | undefined)[] = [];
  for (let x = xCost.min; x <= bound; x++) {
    if (activatedXAmountError(state, playerId, spec, x, source) === null) out.push(x);
  }
  if (out.length === 0) {
    // Nothing is payable: the ability is not offered (203.3). X = min is not
    // forced as a fallback — a value the player cannot pay is never a legal action.
    return [];
  }
  return out;
}

/**
 * 435.4 / 148.2 — where a Board Gear is, for an activated "gear" target group. An
 * ATTACHED Gear takes its Top-Most card's location (its bearer's zone), not the
 * physical array it is stored in; an unattached Gear uses its own zone field.
 */
function gearBoardLocation(state: GameState, gear: CardInstance): "base" | "battlefield" {
  if (gear.attachedToInstanceId !== undefined) {
    const bearer = findBoardCard(state, gear.attachedToInstanceId);
    if (bearer !== undefined) return bearer.zone === "battlefield" ? "battlefield" : "base";
  }
  return gear.zone === "battlefield" ? "battlefield" : "base";
}

/**
 * "a gear" target group (kind "gear"). Each Board Gear is enumerated EXACTLY ONCE:
 * the scan collects every Gear from the Base arrays and Battlefield containers and
 * dedupes by instanceId, so an attached Gear (stored in its owner's Base array, located at
 * its bearer per 435.4) is never offered twice. Hidden Gear are not candidates.
 * Controller is the scope filter (not owner). Unit-only predicates (cannotBeChosenByEnemies,
 * named-tag, attacking-here) do not apply to Gear and are not consulted here.
 */
function activatedGearCandidates(
  state: GameState,
  source: CardInstance,
  playerId: PlayerId,
  target: BoardTargetGroup,
): CardInstance[] {
  const wanted = target.location;
  if (wanted === undefined) {
    throw new Error(`activatedGearCandidates: gear group has no location ${JSON.stringify(target)}`);
  }
  return boardGears(state).filter((card) => {
    const where = gearBoardLocation(state, card);
    if (wanted === "base" && where !== "base") return false;
    if (wanted === "battlefield" && where !== "battlefield") return false;
    if (target.filter === "exhausted" && !card.exhausted) return false;
    // LEGEND-24 — 435.1 / 436.1.a: attachment state is read live from the Gear itself.
    if (target.attachment === "detached" && card.attachedToInstanceId !== undefined) return false;
    if (target.attachment === "attached" && card.attachedToInstanceId === undefined) return false;
    // LEGEND-24 — 150.1 / 818.5: "Equipment" = Gear with Equip (quick-draw.ts::isEquipmentGear).
    if (target.equipment === true && !isEquipmentGear(card)) return false;
    if (target.scope !== "any") {
      const enemy = card.controllerId !== playerId;
      if (target.scope === "enemy" ? !enemy : enemy) return false;
    }
    return !(target.excludeSource === true && card.instanceId === source.instanceId);
  });
}

/**
 * "a [Hidden] card" target group (kind "hidden"; 811.1 / 107.3 / 355.9.a.3): a facedown card on a
 * Battlefield, of ANY card type (a facedown Unit, Spell or Gear). Only the chooser's own facedown
 * cards are candidates: `isHiddenTargetable` (129.4 / 107.3.c) keeps an opponent's facedown card out
 * of the pool, so its front face is never offered. Scope and `excludeSource` apply as for any kind.
 * Face-up cards are never candidates here (they are in the unit / gear pools).
 */
function activatedHiddenCandidates(
  state: GameState,
  source: CardInstance,
  playerId: PlayerId,
  target: BoardTargetGroup,
): CardInstance[] {
  const out: CardInstance[] = [];
  for (const bf of state.battlefields) {
    for (const card of facedownCardsAt(bf)) {
      if (!card.hidden || card.zone !== "battlefield") continue;
      if (target.scope !== "any") {
        const enemy = card.controllerId !== playerId;
        if (target.scope === "enemy" ? !enemy : enemy) continue;
      }
      if (!isHiddenTargetable(card, playerId)) continue;
      if (target.excludeSource === true && card.instanceId === source.instanceId) continue;
      if (isImmuneToChooser(state, card.instanceId, playerId)) continue;
      out.push(card);
    }
  }
  return out;
}

function activatedTargetCandidates(
  state: GameState,
  source: CardInstance,
  playerId: PlayerId,
  target: NonNullable<ActivatedAbilitySpec["targets"]>[number],
): CardInstance[] {
  if (target.kind === "trashCard") return trashSelector(target).candidates(state, playerId);
  // Registration rejects unsupported shapes; this is the double guard — an
  // unknown shape throws, it never degrades to an empty (or full) pool.
  const shape = target as { kind?: unknown; scope?: unknown; location?: unknown };
  const kinds: readonly unknown[] = Array.isArray(shape.kind) ? shape.kind : [shape.kind];
  const kindsOk = kinds.length > 0 &&
    kinds.every((k) => k === "unit" || k === "gear" || k === "hidden" || k === "rune") &&
    new Set(kinds).size === kinds.length;
  if (!kindsOk ||
    (shape.scope !== "enemy" && shape.scope !== "friendly" && shape.scope !== "any") ||
    (shape.location !== undefined && shape.location !== "battlefield" && shape.location !== "board" && shape.location !== "base")) {
    throw new Error(`activatedTargetCandidates: unsupported target group ${JSON.stringify(target)}`);
  }
  // Composable kind list (ActivatedTargetGroup.kind): ONE choice drawn from the union of the kinds'
  // pools. Each kind is evaluated by the same single-kind code path, candidates kept once, in the
  // declared kind order — so enumeration, validation and apply share it through this one function.
  if (kinds.length > 1) {
    const out: CardInstance[] = [];
    const seen = new Set<string>();
    for (const kind of activatedTargetKinds(target)) {
      for (const candidate of activatedTargetCandidates(state, source, playerId, { ...target, kind: kind as ActivatedTargetKind })) {
        if (seen.has(candidate.instanceId)) continue;
        seen.add(candidate.instanceId);
        out.push(candidate);
      }
    }
    return out;
  }
  if (kinds[0] === "hidden") return activatedHiddenCandidates(state, source, playerId, target);
  if (kinds[0] === "gear") return activatedGearCandidates(state, source, playerId, target);
  if (kinds[0] === "rune") {
    return state.players.flatMap(player => player.runeBoard).filter(rune =>
      (target.scope === "any" || (target.scope === "friendly") === (rune.controllerId === playerId)) &&
      (!target.excludeSource || rune.instanceId !== source.instanceId) &&
      (target.filter !== "exhausted" || rune.exhausted));
  }
  if (shape.location === "base") {
    throw new Error(`activatedTargetCandidates: location "base" is gear-only ${JSON.stringify(target)}`);
  }
  const location = target.location ?? "battlefield";

  let pool: CardInstance[];
  if (target.filter === "in-showdown") {
    // "a friendly unit in a showdown": Units at the Battlefield of the current Showdown
    // (the Syndra "I'm in a showdown" reading, primitives-g1-b.ts). No Showdown → no candidate.
    const showdown = state.activeShowdown;
    if (showdown === null || showdown === undefined) return [];
    pool = [...(state.battlefields[showdown.battlefieldIndex]?.units ?? [])];
  } else if (target.filter === "attacking-here") {
    // Attack events are recorded per battlefield: "attacking here" is the
    // source's own battlefield (a Base source has none).
    const battlefieldIndex = source.zone === "battlefield" ? source.battlefieldIndex : undefined;
    if (battlefieldIndex === undefined) return [];
    const bf = state.battlefields[battlefieldIndex];
    if (!bf) return [];
    const attackingIds = new Set(
      (state.attackEvents ?? [])
        .filter((event) => event.battlefieldIndex === battlefieldIndex)
        .map((event) => event.unitInstanceId),
    );
    pool = bf.units.filter((unit) =>
      (state.activeShowdown?.battlefieldIndex === battlefieldIndex && isAttacker(state, unit)) || attackingIds.has(unit.instanceId) ||
      (unit as CardInstance & { attacking?: boolean }).attacking === true);
  } else {
    // 355.9.a.1: "at a battlefield" = any battlefield; "board" adds Base.
    pool = state.battlefields.flatMap((bf) => bf.units);
    if (location === "board") pool = [...state.players.flatMap((p) => p.base), ...pool];
    // Teemo Swift Scout: "from your Champion Zone or the board" — each player's Champion Zone Unit joins the pool.
    if (target.includeChampionZone === true) {
      pool = [...pool, ...state.players.flatMap((p) => (p.championZone ? [p.championZone] : []))];
    }
  }
  return pool.filter((unit) =>
    isUnitInstance(unit) && !unit.hidden &&
    (!target.differentLocationFromSource || currentLocationOf(unit) !== currentLocationOf(source)) &&
    (target.filter !== "exhausted" || unit.exhausted) &&
    // M6 / 759-763: "a unit with the named tag" - the tag lives on the SOURCE (fail closed
    // when the source never named one). Effective tags: named-tag.ts::effectiveTagsOf.
    (target.tagFilter !== "named-tag" || cardHasNamedTag(unit, source.namedTag, state)) &&
    // "a unit you own" (108.6): the OWNER, not the controller, must be the activating player.
    (target.owner !== "self" || unit.ownerId === playerId) &&
    // "a Teemo unit": the printed name prefix of the candidate's canonical entity id.
    (target.namePrefix === undefined || unit.entityId.startsWith(target.namePrefix)) &&
    (target.scope === "any" ||
      (target.scope === "enemy" ? unit.controllerId !== playerId : unit.controllerId === playerId)) &&
    !(target.excludeSource === true && unit.instanceId === source.instanceId) &&
    // R85 — 355.9: the authoritative "can't be chosen by enemy spells and
    // abilities" check. This is the SAME predicate the playCard and trigger
    // paths use, so an activated ability can never reach an immune enemy unit
    // even though the scope filter above is controller-relative only. Own
    // (friendly-scope) units stay selectable: the predicate is chooser-relative.
    !isImmuneToChooser(state, unit.instanceId, playerId),
  );
}

function activatedTargetSelections(
  state: GameState,
  source: CardInstance,
  playerId: PlayerId,
  spec: NonNullable<ReturnType<typeof activatedAbilityAt>>,
): string[][] {
  // 355.7 "Choose a player": one selection per player, never a Board pool.
  if (spec.choosePlayer) {
    return state.players.filter(player => spec.choosePlayer !== "opponent" || player.id !== playerId)
      .map(player => [playerTargetId(player.id)]);
  }
  const groups = spec.targets ?? [];
  if (groups.length === 0) return [[]];
  let selections: string[][] = [[]];
  for (const group of groups) {
    const candidates = activatedTargetCandidates(state, source, playerId, group);
    const min = group.countMin ?? 1;
    const max = group.countMax ?? 1;
    // 403.3: a group with a required target (countMin >= 1) and no candidate
    // makes the ability not legal to activate. "Up to N" (countMin 0) may choose none.
    if (candidates.length === 0 && min > 0) return [];
    if (min === 1 && max === 1) {
      // Pre-existing exactly-one shape: one candidate per selection, unchanged order.
      selections = selections.flatMap((chosen) => candidates
        .filter((candidate) => !chosen.includes(candidate.instanceId))
        .map((candidate) => [...chosen, candidate.instanceId]));
      continue;
    }
    // 355.13: every distinct set of min..max candidates, emitted once in canonical
    // (candidate-list) order; validation accepts any order of the same ids.
    const combos: string[][] = [];
    const pick = (start: number, acc: string[]): void => {
      if (acc.length >= min) combos.push([...acc]);
      if (acc.length === max) return;
      for (let i = start; i < candidates.length; i++) pick(i + 1, [...acc, candidates[i]!.instanceId]);
    };
    pick(0, []);
    selections = selections.flatMap((chosen) => combos
      .filter((combo) => !combo.some((id) => chosen.includes(id)))
      .map((combo) => [...chosen, ...combo]));
  }
  return selections;
}

function activatedTargetsError(
  state: GameState,
  source: CardInstance,
  playerId: PlayerId,
  spec: NonNullable<ReturnType<typeof activatedAbilityAt>>,
  ids: unknown,
): string | null {
  const targets = ids === undefined ? [] : ids;
  if (spec.choosePlayer) {
    // 355.7: exactly one legal player, named as `player:<n>`.
    if (!Array.isArray(targets) || targets.length !== 1 || typeof targets[0] !== "string") {
      return "This ability requires exactly one chosen player (355.7 Choose a player)";
    }
    if (parsePlayerTarget(targets[0], state.players.length) === undefined) {
      return `Target ${String(targets[0])} is not a player (355.7 Choose a player)`;
    }
    if (spec.choosePlayer === "opponent" && !activatedTargetSelections(state, source, playerId, spec).some(([id]) => id === targets[0])) {
      return "Choose an opponent for this ability (355.7)";
    }
    return null;
  }
  const groups = spec.targets ?? [];
  // 403.3: no legal option for a required group (countMin >= 1) => not legal to activate.
  for (const group of groups) {
    if ((group.countMin ?? 1) > 0 && activatedTargetCandidates(state, source, playerId, group).length === 0) {
      return `No legal target exists for "${source.entityId}"'s ability, so it is not legal to activate (rule 403.3)`;
    }
  }
  // 355.13 / 403.2: the flat list is in group order; each group takes countMin..countMax
  // ids. A variable range is single-group only (registration), so the split is unambiguous.
  if (!Array.isArray(targets)) {
    return `This ability requires its effect targets as a list (rule 403.2)`;
  }
  const ranges = groups.map((group) => ({ min: group.countMin ?? 1, max: group.countMax ?? 1 }));
  const totalMin = ranges.reduce((sum, r) => sum + r.min, 0);
  const totalMax = ranges.reduce((sum, r) => sum + r.max, 0);
  if (targets.length < totalMin || targets.length > totalMax) {
    return totalMin === totalMax
      ? `This ability requires exactly ${totalMin} effect target(s) (rule 403.2)`
      : `This ability requires ${totalMin} to ${totalMax} effect target(s), got ${targets.length} (rule 355.13 / 403.2)`;
  }
  if (targets.some((id) => typeof id !== "string")) return "Activated ability targets must be instance ids";
  if (new Set(targets).size !== targets.length) return "Activated ability targets must be distinct";
  let offset = 0;
  for (let i = 0; i < groups.length; i++) {
    // Only a single group can be variable, so it takes whatever the other (fixed) groups leave.
    const take = ranges[i]!.min === ranges[i]!.max ? ranges[i]!.max : targets.length - (totalMin - ranges[i]!.min);
    const pool = activatedTargetCandidates(state, source, playerId, groups[i]!);
    for (const id of targets.slice(offset, offset + take) as string[]) {
      if (!pool.some((c) => c.instanceId === id)) {
        return `Target ${id} is not a legal target for this ability (rule 403.2)`;
      }
    }
    offset += take;
  }
  return null;
}

function usesPayerLocation(spec: ActivatedAbilitySpec): boolean {
  return spec.effects?.some(effect => effect.op === "move" && effect.destination === "exhaustedUnitLocation") === true;
}

function payerMoveDestination(state: GameState, payerId?: string, targetId?: string): "base" | number | undefined {
  const payer = payerId && findBoardCard(state, payerId);
  if (!payer || payerId === targetId) return undefined;
  const location = currentLocationOf(payer);
  return legalMoveDestinationsFor(state, targetId).find(destination => destination === location);
}

/**
 * LEGEND-5 — 355.4 / 355.4.a: the Move Destination of an activated ability with a Move.
 * Null = valid. A spec without a Move Destination rejects one; a spec with one requires
 * exactly one target unit and a destination in `activatedMoveDestinationsFor` (the same set
 * enumeration offers). Read by enumeration's sibling validation and by apply's pre-validation.
 */
function activatedMoveDestinationError(
  state: GameState,
  spec: NonNullable<ReturnType<typeof activatedAbilityAt>>,
  targets: unknown,
  destination: unknown,
): string | null {
  if (spec.requiresMoveDestination === undefined) {
    return destination === undefined ? null : "This ability has no Move Destination choice (355.4)";
  }
  if (destination === undefined) {
    return `This ability requires a Move Destination (355.4): "base" or a battlefield index`;
  }
  if (!Array.isArray(targets) || targets.length !== 1 || typeof targets[0] !== "string") {
    return "This ability's Move requires exactly one target unit (355.4)";
  }
  const legal: unknown[] = activatedMoveDestinationsFor(state, targets[0]);
  if (!legal.includes(destination)) {
    return `Move Destination ${String(destination)} is not a legal Location for this Move (355.4 / 355.4.a; to or from its base)`;
  }
  return null;
}

/**
 * 355.10.d — the Battlefield choice of an activated ability printed "to a battlefield"
 * (`requiresBattlefieldChoice`). Null = valid. A spec without the flag rejects a choice; a spec
 * with it requires an integer index of an existing Battlefield. Read by enumeration's sibling
 * validation and by apply's pre-validation, so the offered and accepted sets cannot diverge.
 */
function activatedBattlefieldChoiceError(
  state: GameState,
  spec: NonNullable<ReturnType<typeof activatedAbilityAt>>,
  source: CardInstance,
  choice: unknown,
): string | null {
  if (spec.requiresBattlefieldChoice !== true) {
    return choice === undefined ? null : "This ability has no Battlefield choice (355.10.d)";
  }
  if (choice === undefined) {
    return `This ability requires a Battlefield choice (355.10.d): a Battlefield index`;
  }
  if (typeof choice !== "number" || !Number.isInteger(choice) || choice < 0 || choice >= state.battlefields.length ||
      spec.battlefieldChoiceAllowed?.(state, source, choice) === false) {
    return `Battlefield ${String(choice)} is not a legal choice for this ability (355.10.d)`;
  }
  return null;
}

/** Validate the chosen Unit that pays an activated [Exhaust] cost. */
function activatedExhaustUnitCostError(
  state: GameState,
  playerId: PlayerId,
  sourceInstanceId: string,
  spec: NonNullable<ReturnType<typeof activatedAbilityAt>>,
  chosenInstanceId: unknown,
): string | null {
  if (spec.costExhaustUnit === undefined) {
    return chosenInstanceId === undefined
      ? null
      : "This ability does not exhaust another Unit as a cost";
  }
  if (typeof chosenInstanceId !== "string" || chosenInstanceId.length === 0) {
    return "This ability requires choosing a ready Unit you control to exhaust as a cost";
  }
  if (!exhaustUnitCandidates(state, playerId, sourceInstanceId, spec.costExhaustUnit.scope)
    .some(
      (unit) =>
        unit.instanceId === chosenInstanceId &&
        (spec.costExhaustUnitMighty !== true || isMighty(state, unit)),
    )) {
    return `Unit ${chosenInstanceId} is not a ready${spec.costExhaustUnitMighty === true ? " [Mighty]" : ""} Unit you control that can pay this Exhaust cost (rule 415)`;
  }
  return null;
}

/**
 * Validate the "Recycle N from your trash" COST selection. Mirrors the
 * all-or-nothing preconditions of recycle.ts::recycleCardsToDeckBottom so a
 * bad selection is rejected by validate/enumeration instead of throwing from
 * apply: count, duplicates, physical Trash membership, owner (416.1.c) and // RULE-DELETED-IN-1.5: 待语义复核
 * Rune exclusion (417.1.b).
 */
function activatedRecycleCostError(
  state: GameState,
  playerId: PlayerId,
  spec: NonNullable<ReturnType<typeof activatedAbilityAt>>,
  costRecycleInstanceIds: readonly string[] | undefined,
): string | null {
  const count = spec.costRecycleFromTrash ?? 0;
  const ids = costRecycleInstanceIds;
  if (count === 0) {
    return ids !== undefined && ids.length > 0
      ? `This ability does not recycle cards as a cost, but ${ids.length} card(s) were supplied`
      : null;
  }
  if (!Array.isArray(ids) || ids.length !== count) {
    return `This ability requires selecting exactly ${count} card(s) from your trash as its Recycle cost (rule 416)`;
  }
  return recycleCostIdsError(state, playerId, ids, spec.costRecycleCardType === "Unit");
}

/**
 * Shared per-card checks for a "Recycle N from your trash" COST selection (417.1 / 417.3 / 416.1.c):
 * no empty or duplicate ids, physical membership of THIS player's Trash, zone, owner, the Rune
 * exclusion (417.1.b), and optionally "a Unit" (Assembly Rig). The COUNT is checked by the caller,
 * because the caller owns the wording of its own count error. Used by the activated-ability
 * Recycle cost and by the Equip Recycle component (Last Rites, 818.1.c.3).
 */
function recycleCostIdsError(
  state: GameState,
  playerId: PlayerId,
  ids: readonly string[],
  requireUnit: boolean,
): string | null {
  const seen = new Set<string>();
  for (const instanceId of ids) {
    if (typeof instanceId !== "string" || instanceId.length === 0) {
      return "Invalid Recycle cost selection: instance ids must be non-empty strings";
    }
    if (seen.has(instanceId)) {
      return `Invalid Recycle cost selection: duplicate card "${instanceId}"`;
    }
    seen.add(instanceId);
    const card = state.players[playerId].trash.find((c) => c.instanceId === instanceId);
    if (!card) {
      return `Invalid Recycle cost selection: card "${instanceId}" is not in player ${playerId}'s trash`;
    }
    if (card.zone !== "trash") {
      return `Invalid Recycle cost selection: card "${instanceId}" has zone "${card.zone}", expected "trash"`;
    }
    if (card.ownerId !== playerId) {
      return `Invalid Recycle cost selection: card "${instanceId}" is owned by player ${card.ownerId}, not ${playerId} (rule 416.1.c)`; // RULE-DELETED-IN-1.5: 待语义复核
    }
    if (card.cardType === "Rune") {
      return `Invalid Recycle cost selection: Rune "${instanceId}" must be recycled to the Rune Deck, not the Main Deck (rule 417.1.b)`;
    }
    // B4 — "Recycle a unit from your trash" (Assembly Rig): the selected card must be a Unit.
    if (requireUnit && card.cardType !== "Unit") {
      return `Invalid Recycle cost selection: card "${instanceId}" is a ${card.cardType}, but this cost requires a Unit (printed "Recycle a unit from your trash")`;
    }
  }
  return null;
}

/**
 * Last Rites (818.1.c.3): the Equip cost's "Recycle N from your trash" component. `null` = the
 * selection is valid (or the Equip has no Recycle component and none was supplied).
 */
function equipRecycleCostError(
  state: GameState,
  playerId: PlayerId,
  def: CardDefinition,
  costRecycleInstanceIds: readonly string[] | undefined,
): string | null {
  const count = def.gear?.equipRecycleFromTrash ?? 0;
  const ids = costRecycleInstanceIds;
  if (count === 0) {
    return ids !== undefined && ids.length > 0
      ? `${def.name} has no Recycle component in its Equip cost, but ${ids.length} card(s) were supplied`
      : null;
  }
  if (!Array.isArray(ids) || ids.length !== count) {
    return `${def.name}'s Equip cost requires selecting exactly ${count} card(s) from your trash to Recycle (rule 818.1.c.3 / 417.3)`;
  }
  return recycleCostIdsError(state, playerId, ids, false);
}

/**
 * Every legal Equip Recycle selection for one Gear (417.3): the eligible cards of the player's own
 * Trash (never a Rune, 417.1.b), every N-combination. Empty when the Trash cannot pay the cost.
 * The selection does not depend on the chosen unit, so it is computed once per Gear.
 */
function equipRecycleSelections(state: GameState, playerId: PlayerId, def: CardDefinition): string[][] {
  const count = def.gear?.equipRecycleFromTrash ?? 0;
  if (count === 0) return [[]];
  const trashIds = state.players[playerId].trash
    .filter((card) => card.ownerId === playerId && card.zone === "trash" && card.cardType !== "Rune")
    .map((card) => card.instanceId);
  if (trashIds.length < count) return [];
  return combinationsOf(trashIds, count);
}



/**
 * 423.1.a / 203.1 — "Discard N" base cost. Mirrors activatedBanishCostError:
 * exact count, no duplicates, physical membership of THIS player's HAND, owner,
 * and the card-type list. A card outside the listed types is refused here, so
 * "discard a spell" can never be paid with a Unit.
 */
function activatedDiscardCostError(
  state: GameState,
  playerId: PlayerId,
  spec: NonNullable<ReturnType<typeof activatedAbilityAt>>,
  costDiscardInstanceIds: readonly string[] | undefined,
): string | null {
  const discard = spec.costDiscardFromHand;
  const ids = costDiscardInstanceIds;
  if (discard === undefined) {
    return ids !== undefined && ids.length > 0
      ? `This ability does not discard cards from your hand as a cost, but ${ids.length} card(s) were supplied`
      : null;
  }
  if (!Array.isArray(ids) || ids.length !== discard.count) {
    return `This ability requires discarding exactly ${discard.count} ${discard.types.join(" or ")} from your hand as its discard cost (rule 423.1.a)`;
  }
  const seen = new Set<string>();
  for (const instanceId of ids) {
    if (typeof instanceId !== "string" || instanceId.length === 0) {
      return "Invalid discard cost selection: instance ids must be non-empty strings";
    }
    if (seen.has(instanceId)) {
      return `Invalid discard cost selection: duplicate card "${instanceId}"`;
    }
    seen.add(instanceId);
    const card = state.players[playerId].hand.find((c) => c.instanceId === instanceId);
    if (!card) {
      return `Invalid discard cost selection: card "${instanceId}" is not in player ${playerId}'s hand`;
    }
    if (card.zone !== "hand") {
      return `Invalid discard cost selection: card "${instanceId}" has zone "${card.zone}", expected "hand"`;
    }
    if (card.ownerId !== playerId) {
      return `Invalid discard cost selection: card "${instanceId}" is owned by player ${card.ownerId}, not ${playerId}`;
    }
    if (!(discard.types as readonly string[]).includes(card.cardType)) {
      return `Invalid discard cost selection: "${instanceId}" is a ${card.cardType}; only ${discard.types.join(" or ")} may be discarded for this cost (rule 423.1.a)`;
    }
  }
  return null;
}

/**
 * 056.2 / 203.1 — "Kill a friendly unit" base cost. The chosen Unit must be one
 * of the legal payers (killUnitCandidates: friendly Board Units only). The same
 * function enumeration uses, so offered and accepted selections cannot diverge.
 */
function activatedKillCandidates(state: GameState, player: PlayerId, spec: NonNullable<ReturnType<typeof activatedAbilityAt>>): string[] {
  if (spec.costKillFriendlyUnit?.scope === "friendlyGear") return killGearCandidates(state, player);
  return spec.costKillFriendlyUnit?.scope === "friendlyUnitOrGear" ? killUnitOrGearCandidates(state, player) : killUnitCandidates(state, player);
}

function activatedKillFriendlyUnitCostError(
  state: GameState,
  playerId: PlayerId,
  spec: NonNullable<ReturnType<typeof activatedAbilityAt>>,
  costKillUnitInstanceId: unknown,
): string | null {
  if (spec.costKillFriendlyUnit === undefined) {
    return costKillUnitInstanceId === undefined
      ? null
      : "This ability does not kill a friendly unit as a cost";
  }
  const kind = { friendly: "Unit", friendlyGear: "Gear", friendlyUnitOrGear: "Unit or Gear" }[spec.costKillFriendlyUnit.scope];
  if (typeof costKillUnitInstanceId !== "string" || costKillUnitInstanceId.length === 0) {
    return `This ability requires choosing a friendly ${kind} on the Board to kill as its cost`;
  }
  if (!activatedKillCandidates(state, playerId, spec).includes(costKillUnitInstanceId)) {
    return `${kind} ${costKillUnitInstanceId} is not a friendly ${kind} on the Board that can pay this Kill cost (056.2)`;
  }
  return null;
}

/**
 * The answer of the ONE activated-ability timing decision.
 *  - `{ kind: "reject" }`      — a normal refusal (validation reports the error,
 *                                enumeration simply does not offer the action).
 *  - `{ kind: "unsupported" }` — a timing this slice deliberately does not
 *                                model. Validation raises UnsupportedRule from
 *                                it; enumeration never offers the action, so a
 *                                Showdown can never make getLegalActions throw.
 */
type ActivatedTiming =
  | { kind: "reject"; error: string }
  | { kind: "unsupported"; rule: string; message: string };

/**
 * 145.2 / 381 / 813.1.c.2 — THE timing decision for an activated ability.
 * Enumeration (getActivateAbilityActions) and validation
 * (validateActivateAbilityAction) both call this, so the offered set and the
 * accepted set cannot diverge.
 *
 * Two cases, deliberately kept apart so the legacy answers stay byte-identical:
 *
 *  NOT Reaction-timed (the default, 145.2 / 381):
 *     - not the Main Phase → refused;
 *     - Closed State (331.1) → refused;
 *     - Showdown (343.1) → refused;
 *     - not the turn player → refused.
 *
 *  Reaction-timed (`spec.reactionTimed`, printed `[Reaction][>]`, 813.1.c.2):
 *     - A Chain exists (331.1) → ALLOWED only for the player executing the
 *       Closed State, i.e. the Priority holder (338.1.a / 339). This branch is
 *       checked FIRST, so a Showdown whose Chain is non-empty keeps the
 *       ordinary 337.4 Priority rule. 813.1.c.2 lifts the own-turn restriction,
 *       it does not hand the window to a player who does not hold Priority.
 *     - Showdown with an empty Chain (347.1, 347.1.a) → ALLOWED for the Focus
 *       holder only, and refused for everyone else (313.4 / 347). 813.1.b
 *       grants a Reaction source every permission of Action (which is legally
 *       playable in a Showdown) and 813.2 makes the grant inclusive, so the
 *       Action timing carries over to the activated ability.
 *     - 813.2: the permission is INCLUSIVE — the ability also keeps its default
 *       timing, so in a Neutral Open Main Phase it still needs the turn player.
 *
 *  A non-Reaction-timed ability in a Showdown stays refused (343.1.b: "Card
 *  abilities, by default, cannot be played during a Showdown State"); that is
 *  the legacy default branch below, unchanged.
 *
 * `source` / `spec` are optional so the function can answer before the source is
 * fully validated: a missing source or ability index is NOT Reaction-timed
 * (no printed permission was found) and therefore falls back to the default
 * answers, exactly as before this rule existed.
 */
function activatedTimingError(
  state: GameState,
  playerId: PlayerId,
  source: CardInstance | undefined,
  spec: ActivatedAbilitySpec | undefined,
): ActivatedTiming | null {
  const label = source === undefined ? "this source" : `"${source.entityId}"`;

  if (spec?.actionTimed === true) {
    // 806.1.c.2 / 806.2: "can be activated during showdowns on any player's turn". The
    // permission is inclusive, so the default own-turn timing below still applies outside
    // a Showdown.
    if (isClosedState(state)) {
      return {
        kind: "reject",
        error: `${label} is Action-timed (806.1.c.2), but Action grants no Closed-State timing (309.1.a)`,
      };
    }
    // 313.4 / 347.1: with an empty Chain the Showdown is Open and only the Focus holder acts.
    if (state.activeShowdown !== null) {
      if (playerId !== state.focusHolderId) {
        return {
          kind: "reject",
          error:
            `Only the Focus holder may act during a Showdown (rules 313.4 / 347); ` +
            `${label} is Action-timed (806.1.c.2), but player ${playerId} does not hold Focus`,
        };
      }
      return null;
    }
    if (state.phase !== "main") {
      return { kind: "reject", error: `Cannot activate an ability in "${state.phase}" phase (must be main, rule 145.2)` };
    }
    if (playerId !== state.turnPlayerId) {
      return { kind: "reject", error: "Activated Abilities may be activated only on the controlling player's turn (rule 381)" };
    }
    return null;
  }

  if (spec?.reactionTimed === true) {
    // 331.1 / 338.1.a / 339: a Chain exists → the Priority holder executes.
    // Checked BEFORE the Showdown branch: a Showdown whose Chain is non-empty
    // is a Closed State, and that window belongs to the Priority holder
    // (337.4), not to Focus.
    if (isClosedState(state)) {
      if (playerId !== state.priorityHolderId) {
        return {
          kind: "reject",
          error:
            `Only the Priority holder may act in a Closed State (rules 338.1.a / 339); ` +
            `${label} is Reaction-timed (813.1.c.2), but player ${playerId} does not hold Priority`,
        };
      }
      return null;
    }
    // 347.1 / 347.1.a: with an empty Chain a Showdown is an Open State whose
    // only actor is the Focus holder (313.4). 813.1.b grants a Reaction source
    // every permission of Action and 813.2 makes the grant inclusive, so a
    // Reaction-timed activated ability is "legally timed" here for the Focus
    // holder — and for nobody else.
    if (state.activeShowdown !== null) {
      if (playerId !== state.focusHolderId) {
        return {
          kind: "reject",
          error:
            `Only the Focus holder may act during a Showdown (rules 313.4 / 347); ` +
            `${label} is Reaction-timed (813.1.b / 813.2), but player ${playerId} does not hold Focus`,
        };
      }
      return null;
    }
    if (state.phase !== "main") {
      return { kind: "reject", error: `Cannot activate an ability in "${state.phase}" phase (must be main, rule 145.2)` };
    }
    // 813.2: inclusive permission — the default own-turn timing still applies.
    if (playerId !== state.turnPlayerId) {
      return { kind: "reject", error: "Activated Abilities may be activated only on the controlling player's turn (rule 381)" };
    }
    return null;
  }

  // ── Legacy default timing — unchanged, in the original order ──
  // 343.1.b: without the Reaction grant, a card ability cannot be played during
  // a Showdown State at all. Checked ahead of the phase wording so the refusal
  // names the rule that actually forbids it; every other answer below is the
  // byte-identical legacy one.
  if (state.activeShowdown !== null) {
    return { kind: "reject", error: "Cannot activate abilities during a Showdown (rule 343.1.b)" };
  }
  if (state.phase !== "main") {
    return { kind: "reject", error: `Cannot activate an ability in "${state.phase}" phase (must be main, rule 145.2)` };
  }
  if (isClosedState(state)) {
    return { kind: "reject", error: "Cannot activate abilities during a Closed State (rules 145.2 / 381)" };
  }
  if (playerId !== state.turnPlayerId) {
    return { kind: "reject", error: "Activated Abilities may be activated only on the controlling player's turn (rule 381)" };
  }
  return null;
}

function validateActivateAbilityAction(
  state: GameState,
  action: ActivateAbilityAction,
  selectedSpec?: ActivatedAbilitySpec,
): ValidationResult {
  // 380 / 377.1: the source and its printed ability are read first because the
  // timing answer depends on whether the ability prints Reaction (813.1.c.2).
  // A missing source / ability index is not Reaction-timed, so the default
  // timing answers below are the same ones this validator always gave.
  const source = activatedAbilitySourceOf(state, action.instanceId);
  const timingSpec = source === undefined
    ? undefined
    : selectedSpec ?? activatedAbilityAt(source, action.abilityIndex, state);
  const addProbe = validateWithAddReactionProbe(state, action, (funded, paidAction) =>
    validateActivateAbilityAction(funded, paidAction, timingSpec));
  if (addProbe !== null) return addProbe;
  const timing = activatedTimingError(state, action.player, source, timingSpec);
  if (timing !== null) {
    if (timing.kind === "unsupported") throw new UnsupportedRule(timing.rule, timing.message);
    return { valid: false, error: timing.error };
  }

  // 380: primarily activated while on the Board — a Unit or a Gear in Base or
  // at a Battlefield, never hand / trash / the Champion Zone (108.3).
  if (!source) {
    return { valid: false, error: `Source ${action.instanceId} not found on the board (rule 380)` };
  }
  // P1b-2a: a Battlefield's ability (Black Market) is usable by any player when the spec says so.
  const bfSource = isBattlefieldAbilitySource(source);
  if (bfSource && timingSpec?.anyPlayerMayActivate !== true) {
    return { valid: false, error: `The Battlefield ability of ${source.entityId} may not be activated (not printed "each player may use", rule 380)` };
  }
  if (!bfSource && source.controllerId !== action.player) {
    return { valid: false, error: "You do not control this source" };
  }
  if (!bfSource && timingSpec?.anyPlayerMayActivate === true) {
    return { valid: false, error: `anyPlayerMayActivate is modelled for Battlefield sources only; ${source.entityId} is a ${source.cardType} (P1b-2a)` };
  }
  if (source.hidden) {
    return { valid: false, error: "A facedown card cannot activate an ability (rules 422.3 / 811.1.c.1)" };
  }
  // 174.8: a Legend is an activated-ability source only from the Legend Zone.
  const isLegendSource = source.cardType === "Legend" && source.zone === "legendZone";
  const isRuneSource = source.zone === "runeBoard" && source.cardType === "Rune";
  if (source.cardType !== "Unit" && source.cardType !== "Gear" && !isLegendSource && !isRuneSource && !bfSource) {
    return { valid: false, error: `Unsupported activated-ability source type "${source.cardType}" (rule 380)` };
  }
  if (!isLegendSource && !isRuneSource && source.zone !== "base" && source.zone !== "battlefield") {
    return { valid: false, error: `Source is in zone "${source.zone}" (must be base or battlefield, rule 380)` };
  }

  const baseSpec = timingSpec;
  if (!baseSpec) {
    return { valid: false, error: `No activated ability #${action.abilityIndex} on ${source.entityId} (rule 377.1)` };
  }
  // 204.1.b: the chosen Base Cost option is part of the finalized activation;
  // everything below validates and pays against the chosen option only.
  const costChoice = resolveActivatedCostOption(activatedCostSpecHere(state, source, baseSpec), action.costOptionId);
  if ("error" in costChoice) return { valid: false, error: costChoice.error };
  const spec = costChoice.spec;
  if (spec.requiresSourceNotEmpowered === true && !canGainEmpowerStack(source)) {
    return {
      valid: false,
      error: `"${source.entityId}" is already Empowered to its limit (827.1.c.1 / 827.1.c.5)`,
    };
  }
  // No ActivatedAbilitySpec in this engine declares targets (see activated.ts:
  // "targets inside the ability" are NOT implemented). A payload that names
  // targets must fail loud instead of being silently ignored — an unsupported
  // target model can never become a no-op. This is also what makes the Gold
  // token's target-less ability reject an invented target.
  if ((spec.targets ?? []).length === 0 && !spec.choosePlayer && action.targetInstanceIds !== undefined && action.targetInstanceIds.length > 0) {
    return {
      valid: false,
      error: `Activated ability #${action.abilityIndex} of ${source.entityId} has no targets, but ${action.targetInstanceIds.length} target(s) were supplied (rule 377.1)`,
    };
  }
  // 377.2.b: a use condition must be true to activate; it is NOT a cost (203.3).
  const useConditionError = activationUseConditionError(state, action.player, source, spec);
  if (useConditionError !== null) return { valid: false, error: useConditionError };
  if (usesPayerLocation(spec) && payerMoveDestination(state, action.exhaustUnitInstanceId, action.targetInstanceIds?.[0]) === undefined) {
    return { valid: false, error: "The mover needs a different legal location from the payer (355.4)" };
  }
  const targetsError = activatedTargetsError(state, source, action.player, spec, action.targetInstanceIds);
  if (targetsError !== null) return { valid: false, error: targetsError };
  // LEGEND-5 — 355.4: the chosen Move Destination (same check enumeration reads).
  const moveDestinationError = activatedMoveDestinationError(state, spec, action.targetInstanceIds, action.moveDestination);
  if (moveDestinationError !== null) return { valid: false, error: moveDestinationError };
  // 355.10.d: the chosen Battlefield (same check enumeration reads).
  const battlefieldChoiceError = activatedBattlefieldChoiceError(state, spec, source, action.battlefieldChoice);
  if (battlefieldChoiceError !== null) return { valid: false, error: battlefieldChoiceError };
  // 203.3 / 730.2: XP is spent by reducing the player's XP; you cannot spend
  // more than you have.
  const costXp = spec.costXp ?? 0;
  if (costXp > state.players[action.player].xp) {
    return {
      valid: false,
      error: `Not enough XP: "${source.entityId}" ability #${action.abilityIndex} costs ${costXp} XP, player ${action.player} has ${state.players[action.player].xp} (rules 203.3 / 730.2)`,
    };
  }
  const spendBuffError = activatedSpendBuffCostError(spec, source);
  if (spendBuffError !== null) return { valid: false, error: spendBuffError };
  const validateCtx = activationPaymentCtx(state, source, spec);
  const energyError = activatedEnergyCostError(state, action.player, source, spec, validateCtx);
  const powerError = activatedPowerCostError(state, action.player, spec, validateCtx);
  if (powerError !== null) return { valid: false, error: powerError };
  if (energyError !== null) {
    return { valid: false, error: `${energyError} — "${source.entityId}" ability #${action.abilityIndex}` };
  }
  // R79: X is a cost the player chooses (356 / 204.3.a). The same function the
  // offer enumeration and the payment path use decides it here.
  const xError = activatedXAmountError(state, action.player, spec, action.x, source);
  if (xError !== null) {
    return { valid: false, error: `${xError} — "${source.entityId}" ability #${action.abilityIndex}` };
  }
  const tax = deflectTaxForTargets(state, action.player, action.targetInstanceIds ?? []);
  if (tax > 0 && !canPayActivationWithDeflect(state.players[action.player], spec, validateCtx, action.x, tax)) {
    return { valid: false, error: `Deflect requires ${tax} additional Universal Power (809.1.c)` };
  }
  // 143.3: paying [Exhaust] requires a ready source.
  if (spec.costExhaust === true && source.exhausted) {
    return { valid: false, error: `Source ${action.instanceId} is exhausted (the ability's cost includes [Exhaust], rule 143.3)` };
  }
  // 443.1.a / 442.1.a.1: "Disempower this" needs the Empowered status to pay.
  if (spec.costDisempowerSource === true && !source.empowered) {
    return { valid: false, error: `Source ${action.instanceId} is not Empowered (the ability's cost is Disempower this, rule 443.1.a)` };
  }
  const exhaustUnitError = activatedExhaustUnitCostError(
    state,
    action.player,
    source.instanceId,
    spec,
    action.exhaustUnitInstanceId,
  );
  if (exhaustUnitError !== null) return { valid: false, error: exhaustUnitError };
  const recycleError = activatedRecycleCostError(state, action.player, spec, action.costRecycleInstanceIds);
  if (recycleError !== null) {
    return { valid: false, error: recycleError };
  }
  const banishError = activatedBanishCostError(state, action.player, spec, action.costBanishInstanceIds);
  if (banishError !== null) {
    return { valid: false, error: banishError };
  }
  const discardError = activatedDiscardCostError(state, action.player, spec, action.costDiscardInstanceIds);
  if (discardError !== null) {
    return { valid: false, error: discardError };
  }
  const killFriendlyError = activatedKillFriendlyUnitCostError(state, action.player, spec, action.costKillUnitInstanceId);
  if (killFriendlyError !== null) {
    return { valid: false, error: killFriendlyError };
  }

  // 432.2.b: the same gate enumeration applies — an activation whose linked
  // draw would need a randomized recycle is not legal in this state.
  const drawRngError = activatedDrawRngError(state, action.player, source, spec);
  if (drawRngError !== null) return { valid: false, error: drawRngError };

  return { valid: true };
}

/**
 * Pay the base cost, then place the ability on the Chain (203.1: the Cost must
 * be paid to get the linked Effect; 377.3: an activated ability goes on the
 * Chain and resolves like a played card, so it opens a real response window).
 *
 * Payment order is fixed and fully pre-validated: Energy, then Recycle (to the
 * owner's Main Deck bottom), then Banish (to the owner's Banishment), then
 * [Exhaust], then the legacy XP cost. Any
 * divergence from validation throws BEFORE the first mutation. Runs on the
 * already-cloned state, so applyAction discards the clone even if a later
 * primitive throws — the caller's state is never half-paid.
 */
function activationTerms(state: GameState, action: ActivateAbilityAction, selectedRef?: AbilityReference) {
  const source = activatedAbilitySourceOf(state, action.instanceId);
  if (!source) throw new Error(`applyActivateAbility: source ${action.instanceId} left the board (validation/apply divergence)`);
  const reference = selectedRef ?? activatedAbilityReference(source, action.abilityIndex, state);
  const baseSpec = reference ? referencedAbility(reference) : activatedAbilityAt(source.entityId, action.abilityIndex);
  if (!baseSpec) throw new Error(`applyActivateAbility: ability #${action.abilityIndex} of ${source.entityId} is not registered`);
  const costChoice = resolveActivatedCostOption(activatedCostSpecHere(state, source, baseSpec), action.costOptionId);
  if ("error" in costChoice) throw new Error(`applyActivateAbility: ${costChoice.error} (validation/apply divergence)`);
  return { source, reference, costChoice };
}

function applyActivateAbility(state: GameState, action: ActivateAbilityAction, rng: Rng): void {
  const player = state.players[action.player];
  const terms = activationTerms(state, action);
  const { source, costChoice } = terms;
  const spec = costChoice.spec;
  // 431.3 (旧 430.3): Add Reactions fund this activation's own cost.
  if (action.addReactions && action.addReactions.length > 0) {
    executeAddReactions(state, action.player, action.addReactions);
  }

  // ── Full pre-validation: no cost component may move before all pass ──
  const costXp = spec.costXp ?? 0;
  const costEnergy = activatedEnergyDue(state, source, spec);
  const costPower = spec.costPower;
  const costRecycle = spec.costRecycleFromTrash ?? 0;
  // R79: the X component. `xAmount` is the SAME number validation accepted and
  // the same number handed to `resolve` as `ctx.x` (never re-derived).
  const xCost = spec.xCost;
  const xAmount = xCost === undefined ? 0 : (action.x as number);
  const xPowerDomain = xCost?.kind === "power" ? xCost.domain ?? "Universal" : undefined;
  const useConditionError = activationUseConditionError(state, action.player, source, spec);
  if (useConditionError !== null) throw new Error(`applyActivateAbility: ${useConditionError} (validation/apply divergence)`);
  if (costXp > player.xp) {
    throw new Error(`applyActivateAbility: insufficient XP for ${source.entityId} (validation/apply divergence)`);
  }
  const spendBuffError = activatedSpendBuffCostError(spec, source);
  if (spendBuffError !== null) throw new Error(`applyActivateAbility: ${spendBuffError} (validation/apply divergence)`);
  const applyCtx = activationPaymentCtx(state, source, spec);
  const energyError = activatedEnergyCostError(state, action.player, source, spec, applyCtx);
  if (energyError !== null) throw new Error(`applyActivateAbility: ${energyError}`);
  const powerError = activatedPowerCostError(state, action.player, spec, applyCtx);
  if (powerError !== null) throw new Error(`applyActivateAbility: ${powerError}`);
  const xError = activatedXAmountError(state, action.player, spec, action.x, source);
  if (xError !== null) throw new Error(`applyActivateAbility: ${xError}`);
  const targetsError = activatedTargetsError(state, source, action.player, spec, action.targetInstanceIds);
  if (targetsError !== null) throw new Error(`applyActivateAbility: ${targetsError}`);
  const moveDestinationError = activatedMoveDestinationError(state, spec, action.targetInstanceIds, action.moveDestination);
  if (moveDestinationError !== null) throw new Error(`applyActivateAbility: ${moveDestinationError}`);
  const battlefieldChoiceError = activatedBattlefieldChoiceError(state, spec, source, action.battlefieldChoice);
  if (battlefieldChoiceError !== null) throw new Error(`applyActivateAbility: ${battlefieldChoiceError}`);
  const recycleError = activatedRecycleCostError(state, action.player, spec, action.costRecycleInstanceIds);
  if (recycleError !== null) throw new Error(`applyActivateAbility: ${recycleError}`);
  const banishError = activatedBanishCostError(state, action.player, spec, action.costBanishInstanceIds);
  if (banishError !== null) throw new Error(`applyActivateAbility: ${banishError}`);
  const discardError = activatedDiscardCostError(state, action.player, spec, action.costDiscardInstanceIds);
  if (discardError !== null) throw new Error(`applyActivateAbility: ${discardError}`);
  const killFriendlyError = activatedKillFriendlyUnitCostError(state, action.player, spec, action.costKillUnitInstanceId);
  if (killFriendlyError !== null) throw new Error(`applyActivateAbility: ${killFriendlyError}`);
  const exhaustUnitError = activatedExhaustUnitCostError(
    state,
    action.player,
    source.instanceId,
    spec,
    action.exhaustUnitInstanceId,
  );
  if (exhaustUnitError !== null) throw new Error(`applyActivateAbility: ${exhaustUnitError}`);
  if (spec.costExhaust === true && source.exhausted) {
    throw new Error(`applyActivateAbility: source ${action.instanceId} is exhausted (validation/apply divergence)`);
  }
  if (spec.costDisempowerSource === true && !source.empowered) {
    throw new Error(`applyActivateAbility: source ${action.instanceId} is not Empowered (validation/apply divergence)`);
  }

  // ── Atomic payment: Energy → X Energy → Power → X Power → Recycle →
  //    Exhaust costs → Kill this → XP ──
  // M1: restricted buckets prepay the base Energy/Power cost first; the
  // remainder runs through the original primitives below.
  const deflectTax = deflectTaxForTargets(state, action.player, action.targetInstanceIds ?? []);
  const activationPay = applyCtx === undefined
    ? undefined
    : prepayRestricted(
      player,
      { energy: costEnergy, powerAmount: costPower?.amount ?? 0, powerDomain: costPower?.domain ?? "Universal" },
      applyCtx,
    );
  const costEnergyDue = activationPay?.energy ?? costEnergy;
  const costPowerDue = activationPay?.powerAmount ?? (costPower?.amount ?? 0);
  if (costEnergyDue > 0 && !payEnergy(player, costEnergyDue)) {
    throw new Error(`applyActivateAbility: payEnergy failed for ${source.entityId} (need ${costEnergy} Energy)`);
  }
  // R79: paid with the same primitive, in the same order the clone probe in
  // activatedXAmountError used, so a passing validation cannot fail here.
  if (xCost?.kind === "energy" && xAmount > 0 && !payEnergy(player, xAmount)) {
    throw new Error(`applyActivateAbility: payEnergy failed for ${source.entityId} (need ${xAmount} Energy for X, 356)`);
  }
  if (costPower && costPowerDue > 0 && !payPower(player, costPower.domain, costPowerDue)) {
    throw new Error(`applyActivateAbility: payPower failed for ${source.entityId} (need ${costPower.amount} ${costPower.domain} Power)`);
  }
  if (xCost?.kind === "power" && xAmount > 0 && !payPower(player, xPowerDomain!, xAmount)) {
    throw new Error(`applyActivateAbility: payPower failed for ${source.entityId} (need ${xAmount} ${xPowerDomain} Power for X, 356)`);
  }
  if (deflectTax > 0 && !payDeflect(player, deflectTax)) {
    throw new Error(`applyActivateAbility: insufficient Power for Deflect (${deflectTax})`);
  }
  if (costRecycle > 0) {
    // Validated above; the primitive is all-or-nothing on its own as well.
    recycleCardsToDeckBottom(state, action.player, action.costRecycleInstanceIds!);
  }
  payActivatedBanishCost(state, source, action.player, action.costBanishInstanceIds);
  if (spec.costExhaustUnit !== undefined) {
    exhaustEffect(state, action.exhaustUnitInstanceId!, action.player);
  }
  if (spec.costDiscardFromHand) {
    const payer = action.costDiscardInstanceIds![0]!;
    if (!payDiscardCostFromHand(state, action.player, payer, { kind: "activation", action, costEnergy,
      ...(terms.reference && { reference: terms.reference }) })) return;
  }
  finishActivationPayment(state, action, rng, terms, costEnergy);
}

function finishActivationPayment(state: GameState, action: ActivateAbilityAction, rng: Rng,
  terms: ReturnType<typeof activationTerms>, costEnergy: number): void {
  const { source, reference, costChoice } = terms;
  const { spec } = costChoice;
  const boardSelf = (source.zone === "base" || source.zone === "battlefield") &&
    referencesBoardSelf(reference?.entityId ?? source.entityId, spec.effects);
  const selfObjectKey = boardSelf ? (source.boardObjectKey ??= `chain-${state.chainItemIdCounter + 1}`) : undefined;
  const player = state.players[action.player];
  const costXp = spec.costXp ?? 0;
  const costPower = spec.costPower;
  const xCost = spec.xCost;
  const xAmount = action.x ?? 0;
  // 056.2 / 203.1: "Kill a friendly unit" — the chosen Unit is killed through the
  // ordinary death pipeline (its owner's Trash) before the linked effect.
  // 443.1.a: "Disempower this" removes the Empowered status as a cost (203.1),
  // before the linked effect, so nothing can respond while it is still Empowered.
  if (spec.costDisempowerSource === true) {
    if (!disempowerSource(state, source.instanceId)) {
      throw new Error(`applyActivateAbility: disempowerSource failed for ${source.entityId} (validation/apply divergence)`);
    }
  }
  if (spec.costExhaust === true) markExhausted(state, source, action.player);
  if (spec.costKillFriendlyUnit) {
    const pay = { friendly: payKillUnit, friendlyGear: payKillGear, friendlyUnitOrGear: payKillUnitOrGear }[spec.costKillFriendlyUnit.scope];
    if (!pay(state, action.player, action.costKillUnitInstanceId!)) {
      throw new Error(`applyActivateAbility: kill payment failed for ${action.costKillUnitInstanceId} (validation/apply divergence)`);
    }
  }
  // 429.2 / 148.1.a.4: "Kill this" is paid last so the source is still a legal
  // [Exhaust] target when that component is paid. killGear moves the Gear to
  // its owner's Trash, where a token immediately ceases (186.1).
  if (spec.costRecycleSource && !recycleRuneToDeck(player, source.instanceId)) throw new Error("Rune recycle cost unpaid");
  if (spec.costKillSource === true) {
    killGear(state, source, "activated-ability-cost");
  }
  if (spec.costBanishSource) moveCardToZone(state, source, "banishment", { banishSource: source.entityId });
  // 730.2: To Spend XP, reduce the value of XP marked on the Player.
  player.xp -= costXp;
  // 823.1.b: "Spend my buff" — remove the source's own buff (pre-validated).
  if ((spec.costSpendBuff ?? 0) > 0 && !spendBuff(state, source.instanceId)) {
    throw new Error(`applyActivateAbility: spendBuff failed for ${source.entityId} (validation/apply divergence)`);
  }

  // LEGEND-19 — 383.4.a: the activation is now a paid, played ability ("when you play ... an activated ability with
  // Energy cost N or more"). Printed cost (206.1) for the threshold; the Energy actually spent for the fact.
  pushActivationPaidEvent(state, source, {
    playerId: action.player,
    abilityIndex: action.abilityIndex,
    energyCost: spec.costEnergy ?? 0,
    energyPaid: costEnergy + (xCost?.kind === "energy" ? xAmount : 0),
  });

  // P1b-2a: "once on their turn" is consumed as soon as the costs are paid — a Counter on the
  // Chain Item afterwards does not refund it.
  const mode = typeof spec.oncePerPlayerTurn === "object" ? spec.oncePerPlayerTurn.mode : undefined;
  if (spec.oncePerPlayerTurn || spec.onceEachTurn) recordActivatedUse(state, source, action.player, mode);

  // 429.2 / 429.2.a: an Add ability resolves as soon as it is finalized — // RULE-DELETED-IN-1.5: 待语义复核
  // Priority and Focus never pass, so the effect is executed here and no
  // Chain item is created (which also keeps a token entity, without an
  // execution binding, off the 377.3 Chain path).
  if (spec.resolvesImmediately === true) {
    invokeActivatedResolve(spec, {
      state,
      instanceId: source.instanceId,
      ...(selfObjectKey !== undefined && { sourceObjectKey: selfObjectKey }),
      playerId: action.player,
      targetInstanceIds: [...(action.targetInstanceIds ?? [])],
      // R79: the amount actually paid is the only source of X (204.3.a).
      ...(xCost === undefined ? {} : { x: xAmount }),

      // RNG (432.2.b), same as the ordinary 377.3 Chain path in timing.ts.
      rng,
      log: (message) => state.resolutionTraces.push(message),
    });
    // R84-1.5: this trace string's (429.2) is frozen — it is an event ID, not a
    // citation. In core-20261009 the Add-immediate rule is 430.2, and 429.2 is
    // Kill; renaming the string here would change every Replay trace line, so

    state.resolutionTraces.push(
      `activated-add-immediate:${source.entityId}#${action.abilityIndex} (429.2)`, // RULE-DELETED-IN-1.5: 待语义复核
    );
    if (costChoice.id !== undefined) {
      state.resolutionTraces.push(`activated-cost-option:${source.entityId}#${action.abilityIndex}=${costChoice.id} (204.1.b)`);
    }
    // 347.2.a: an Add ability opens no Chain item (431.2), but activating it is
    // still an action taken during the Showdown, so a stale pass sequence must
    // not count towards "all Players have passed once in sequence". Focus is
    // deliberately left untouched — this activation never leaves the Open
    // State, so 347.1.b has nothing to pass.
    if (state.activeShowdown !== null) state.showdownPassSequence = [];
    // An activation is its own action (380 / 378), like a Standard Move.
    player.actionsThisTurn++;
    return;
  }

  // 377.3 / 401.1: the ability becomes a Finalized Chain Item — like a
  // triggered ability, with NO card representing it (the source permanent
  // stays on the Board and never goes to Trash when this resolves).
  state.finalizationCounter++;
  state.chainItemIdCounter++;
  const snapshotSource = spec.snapshotSourceObject || reference?.granted || mode !== undefined || getCardDefinition(source.entityId)?.linksBanishedCards;
  const sourceObjectKey = selfObjectKey ?? (snapshotSource ? (source.boardObjectKey ??= `chain-${state.chainItemIdCounter}`) : undefined);
  const item: ChainItem = {
    ...(!isBattlefieldGrant(reference) && { executionBindingId: executionBindingFor(state, reference?.entityId ?? source.entityId).bindingId }),
    ...(reference && { activatedAbilityRef: reference }),
    ...(sourceObjectKey !== undefined && { activatedSourceObjectKey: sourceObjectKey }),
    chainItemId: `chain-${state.chainItemIdCounter}`,
    instanceId: source.instanceId,
    entityId: source.entityId,
    controllerId: action.player,
    itemType: "activatedAbility",
    effectText: spec.effectText ?? `Activated Ability #${action.abilityIndex} of ${source.entityId}`,
    pending: false,
    resolved: false,
    status: "finalized",
    ...(spec.targets?.some(group => group.kind !== "trashCard" && group.differentLocationFromSource) && {
      targetLocationSnapshots: captureMoveLocations(state, [source.instanceId, ...(action.targetInstanceIds ?? [])]),
    }),
    ...(usesPayerLocation(spec) && { moveDestination: payerMoveDestination(state, action.exhaustUnitInstanceId, action.targetInstanceIds?.[0]) }),
    // The Recycle selection was paid at activation and is NOT an effect
    // target: it must never leak into the Chain item's targets.
    targetInstanceIds: [...(action.targetInstanceIds ?? [])],
    targetChainItemIds: [],
    repeatPaid: false,
    // LEGEND-5 — 355.4: the chosen Move Destination, stored on the existing ChainItem field.
    ...(action.moveDestination === undefined ? {} : { moveDestination: action.moveDestination }),
    // 355.10.d: the chosen Battlefield, stored on the existing ChainItem.battlefieldChoice field.
    ...(action.battlefieldChoice === undefined ? {} : { battlefieldChoice: action.battlefieldChoice }),
    // Audit record only (rule 206.1 forbids reading paidCost for cost
    // questions); the XP/Recycle components have no Rune Pool representation.
    paidCost: { energy: costEnergy, powerAmount: costPower?.amount ?? 0, powerDomain: costPower?.domain ?? "" },
    finalizedOrder: state.finalizationCounter,
    activatedAbilityIndex: action.abilityIndex,
    ...(costChoice.id === undefined ? {} : { costOptionId: costChoice.id }),
    // B5 / E8: the amount chosen and PAID for X travels on the Chain item so
    // resolution reads the same number (204.3.a — never re-derived from the
    // Rune Pool). Abilities without an X cost write no field at all, and an
    // explicit X = 0 is kept (a real choice, distinct from "no X").
    ...(xCost === undefined ? {} : { x: xAmount }),
  };
  if (spec.captureSingleBoardTarget) captureBoardTarget(state, item);
  state.chain.push(item);
  recordEnemyChoice(state, item);
  emitChosenEvents(state, item); // Irelia - Fervent: "When you choose me" (355.7)

  // 339.1: adding an item restarts the Priority pass round.
  state.chainPassSequence = [];
  // 347.2.a: an ability added during a Showdown breaks the all-passed sequence.
  state.showdownPassSequence = [];
  // 337.4: the controller of the newest item acts first in the Closed State.
  state.priorityHolderId = action.player;

  // An activation is its own action (380 / 378), like a Standard Move.
  player.actionsThisTurn++;
}



/**
 * 372: only the recorded chooser may answer, and only with a recorded candidate.
 * The affected object must still be where the event left it — if it moved while
 * the choice was open, the choice is stale and must fail loud.
 */
function replacementChoiceMenu(state: GameState, playerId: PlayerId) {
  const pending = state.pendingReplacementChoice!;
  const actions: Action[] = [];
  if (pending.chooser === playerId) for (const candidate of pending.candidates) {
    const answer: Action = { type: "chooseReplacementEffect", player: playerId,
      effectId: candidate.effectId, sourceKey: candidate.sourceKey,
      ...(pending.kind === "token-play" && { proposalId: pending.cardInstanceId }) };
    const payers = replacementKillPayers(state, candidate.effectId);
    if (payers) {
      for (const payer of payers) actions.push({ ...answer, costKillUnitInstanceId: payer.instanceId });
    } else if (!pending.discardCost || validateChooseReplacementEffect(state, answer).valid) actions.push(answer);
  }
  actions.push({ type: "concede", player: playerId });
  return { actions, diagnostics: [] };
}

function validateChooseReplacementEffect(
  state: GameState,
  action: Extract<Action, { type: "chooseReplacementEffect" }>,
): CheckedAction {
  const pending = state.pendingReplacementChoice;
  if (!pending) {
    return { valid: false, error: "No replacement-effect order is awaiting a choice (372)" };
  }
  if (action.player !== pending.chooser) {
    return {
      valid: false,
      error: `Only player ${pending.chooser} (controller of ${pending.cardInstanceId}) may order the competing replacement effects (372)`,
    };
  }
  // R74/T6: the pause captured a snapshot; re-check it before applying. If the
  // affected object left the board or changed controller, the choice is stale.
  if (pending.kind === "token-play") {
    return pending.cardInstanceId === action.proposalId && pending.candidates.some(candidate =>
      candidate.effectId === action.effectId && candidate.sourceKey === action.sourceKey)
      ? { valid: true } : { valid: false, error: "Choose a recorded replacement for the proposed token play" };
  }
  const handDiscard = pending.kind === "trash-destination" && pending.originZone === "hand";
  const affected = pending.kind === "chain-exit"
    ? state.chain.find(item => item.chainItemId === pending.chainItemId && item.card?.zone === "chain" && item.instanceId === pending.cardInstanceId)
    : handDiscard
      ? state.players[pending.trashPlayerId].hand.find(card => card.instanceId === pending.cardInstanceId && card.zone === "hand")
      : findBoardCard(state, pending.cardInstanceId);
  if (!affected) {
    return {
      valid: false,
      error: `The affected object ${pending.cardInstanceId} left the ${handDiscard ? "hand" : pending.kind === "chain-exit" ? "chain" : "board"} while the replacement order was open (372)`,
    };
  }
  const expectedController = pending.affectedController ?? pending.chooser;
  if (affected.controllerId !== expectedController) {
    return {
      valid: false,
      error: `${pending.cardInstanceId} is no longer controlled by player ${expectedController} (372)`,
    };
  }
  if (handDiscard && action.sourceKey === undefined && pending.candidates.filter(candidate => candidate.effectId === action.effectId).length > 1) {
    return { valid: false, error: "Choose which source replaces this discard cost (372)" };
  }
  if (
    !pending.candidates.some(
      (c) => c.effectId === action.effectId && (action.sourceKey === undefined || c.sourceKey === action.sourceKey),
    )
  ) {
    return {
      valid: false,
      error: `${action.effectId} is not one of the competing effects (${pending.candidates
        .map((c) => c.effectId)
        .join(", ")})`,
    };
  }
  const payers = replacementKillPayers(state, action.effectId);
  if (payers ? !payers.some(payer => payer.instanceId === action.costKillUnitInstanceId) : action.costKillUnitInstanceId !== undefined) {
    return { valid: false, error: "Choose a friendly unit only for a replacement kill cost (357.2)" };
  }
  return pending.discardCost?.kind === "choice" ? checkDiscardPayment(state, pending.discardCost.answer) : { valid: true };
}

/**
 * The pause is authoritative: only the item's controller, only the pending
 * item, and only a currently legal payer. With no legal payer left, the
 * target-less form is the only accepted answer (the cost stays unpaid).
 */
function validateChooseInstructionCostAction(
  state: GameState,
  action: { player: PlayerId; chainItemId: string; instanceId?: string },
): ValidationResult {
  const pending = state.pendingInstructionCost;
  if (!pending) {
    return { valid: false, error: "No cost within the instruction is awaiting a payer (rule 355.10.c.1)" };
  }
  if (pending.chainItemId !== action.chainItemId) {
    return { valid: false, error: `Chain item ${action.chainItemId} is not the item awaiting a payer (rule 355.10.c.1)` };
  }
  if (pending.playerId !== action.player) {
    return { valid: false, error: "Only the controller of the resolving item chooses its payer (rule 355.10.c.1)" };
  }
  const item = state.chain.find((c) => c.chainItemId === pending.chainItemId);
  if (!item) {
    return { valid: false, error: `Chain item ${pending.chainItemId} is no longer on the Chain (rule 340.1)` };
  }
  const spec = instructionCostSpecForItem(item);
  if (!spec) {
    return { valid: false, error: `${item.entityId} has no cost within the instruction (rule 355.10.c.1)` };
  }
  const live = instructionCostCandidates(state, spec, pending.playerId, item.targetInstanceIds, item.instanceId);
  if (action.instanceId === undefined) {
    if (live.length > 0 && !spec.optional) {
      return { valid: false, error: `${spec.description}: a legal payer exists — a payer must be chosen (rule 740.4.a.1)` };
    }
    return { valid: true };
  }
  if (!live.includes(action.instanceId)) {
    return { valid: false, error: `${action.instanceId} cannot pay "${spec.description}" (rule 355.10.c.1)` };
  }
  return { valid: true };
}

/** 405.1 / 356 / 163: check the complete optional payment without state writes. */
function canPayTriggerCost(state: GameState, playerId: PlayerId, cost: CostSpec): boolean {
  const scratch = structuredClone(state.players[playerId]);
  if (cost.energy > 0 && !payEnergy(scratch, cost.energy)) return false;
  if (cost.powerAmount > 0 && !payPower(scratch, cost.powerDomains ?? cost.powerDomain, cost.powerAmount)) return false;
  return true;
}

/**
 * 204.1.c / 416.1.b — the "exhaust me" component of a pending base cost: the source Permanent (the
 * Board permanent, or the Legend in its Legend Zone for a `sourceZone: "legendZone"` ability) must be
 * Ready to be exhausted. A cost without the component is always satisfied here.
 */
function triggerCostSourceReady(state: GameState, pending: NonNullable<GameState["pendingTriggerCost"]>): boolean {
  if (pending.cost.exhaustSelf !== true) return true;
  const source = findTriggerSourceInstance(state, {
    entityId: pending.entityId,
    instanceId: pending.instanceId,
    abilityIndex: pending.abilityIndex,
    controllerId: pending.playerId,
  });
  return source !== undefined && source.exhausted !== true;
}

/**
 * pending base cost. Absent ⇒ viable. Shared by enumeration and validation so
 * the offered actions and the accepted actions cannot diverge.
 */
function triggerCostViable(
  state: GameState,
  pending: { chainItemId: string; entityId: string; abilityIndex: number },
): boolean {
  const viable = getCardDefinition(pending.entityId)?.triggeredAbilities?.[pending.abilityIndex]?.costViable;
  if (viable === undefined) return true;
  const item = state.chain.find((candidate) => candidate.chainItemId === pending.chainItemId);
  return item !== undefined && viable(state, item);
}

function validateChooseTriggerCostAction(
  state: GameState,
  action: ChooseTriggerCostAction,
): ValidationResult {
  const pending = state.pendingTriggerCost;
  if (!pending) return { valid: false, error: "No triggered ability cost is pending" };
  if (pending.chainItemId !== action.chainItemId) return { valid: false, error: "Action does not answer the pending triggered ability cost" };
  if (pending.playerId !== action.player) return { valid: false, error: "Only the triggered ability controller may answer its cost" };
  if (action.addReactions?.length) {
    if (!action.pay || !(pending.cost.energy || pending.cost.powerAmount)) {
      return { valid: false, error: "Add Reactions require a resource payment (430.3)" };
    }
    return validateWithAddReactionProbe(state, action, validateChooseTriggerCostAction)!;
  }
  const item = state.chain.find((candidate) => candidate.chainItemId === pending.chainItemId);
  if (item && pending.appliedMoveCosts) {
    return !action.pay || canPayAppliedMoveCost(state, action.player, ...pending.appliedMoveCosts)
      ? { valid: true } : { valid: false, error: "Insufficient resources for applied move cost (204.4.c)" };
  }
  if (!item || item.itemType !== "triggeredAbility") return { valid: false, error: "Pending triggered ability chain item is missing" };
  if (action.pay && !canPayTriggerCost(state, pending.playerId, pending.cost)) {
    return { valid: false, error: "Insufficient resources for triggered ability cost (203.1 / 356 / 163)" };
  }
  if (action.pay && !triggerCostSourceReady(state, pending)) {
    return { valid: false, error: "Triggered ability cost \"exhaust me\" is not payable: the source is already exhausted (416.1.b / 204.1.c)" };
  }
  if (action.pay && !triggerCostViable(state, pending)) {
    return { valid: false, error: "Triggered ability cost is not worth paying: its effect would do nothing (355.4.a)" };
  }
  return { valid: true };
}

/** DIANA-R2 P3 — "ready up to N runes": the controller's answer must be a legal 0..N subset. */
function validateChooseRuneReadyAction(state: GameState, action: ChooseRuneReadyAction): ValidationResult {
  const pending = state.pendingRuneChoice;
  if (!pending) return { valid: false, error: "No rune choice is pending" };
  if (pending.chainItemId !== action.chainItemId) {
    return { valid: false, error: "Action does not answer the pending rune choice" };
  }
  if (pending.playerId !== action.player) {
    return { valid: false, error: "Only the item's controller may choose the runes to ready (416.1.b)" };
  }
  const error = validateRuneChoice(pending, action.runeInstanceIds);
  return error === undefined ? { valid: true } : { valid: false, error };
}

/** DIANA-R2 P3 — ready exactly the chosen runes (416.2), then resume the paused resolution. */
function applyChooseRuneReady(state: GameState, action: ChooseRuneReadyAction, rng: Rng): void {
  const pending = state.pendingRuneChoice;
  const item = state.chain.find((candidate) => candidate.chainItemId === action.chainItemId);
  if (!pending || !item) throw new Error(`chooseRuneReady: pending chain item ${action.chainItemId} vanished`);
  applyRuneChoice(state, item, action.runeInstanceIds);
  resolveNewestFinalized(state, rng);
}

/**
 * XCOST-REBUILD — 204.3.a: the settlement X must be a non-negative integer the controller can pay now.
 * Enumeration (getLegalActions) and this check both use `spellXSettlementMax`, so they cannot disagree.
 */
function validateChooseSpellXAction(state: GameState, action: ChooseSpellXAction): ValidationResult {
  const pending = state.pendingSpellX;
  if (!pending) return { valid: false, error: "No X choice is pending" };
  if (pending.chainItemId !== action.chainItemId) {
    return { valid: false, error: "Action does not answer the pending X choice" };
  }
  if (pending.playerId !== action.player) {
    return { valid: false, error: "Only the Spell's controller may choose its X (204.3.a)" };
  }
  if (!Number.isInteger(action.x) || action.x < 0) {
    return { valid: false, error: `X must be a non-negative integer (got ${String(action.x)}, rule 204.3.a)` };
  }
  const max = spellXSettlementMax(state, action.player, 0);
  if (action.x > max) {
    return { valid: false, error: `X = ${String(action.x)} cannot be paid (largest affordable X is ${String(max)}, rule 204.3.a)` };
  }
  return { valid: true };
}

/**
 * XCOST-REBUILD — 204.3.a / 820.2: pay THIS execution's X (Universal Power, 163.2.b), record it on the
 * Chain Item, and resume the paused resolution. `x = 0` pays nothing and is recorded as 0.
 */
function applyChooseSpellX(state: GameState, action: ChooseSpellXAction, rng: Rng): void {
  const pending = state.pendingSpellX;
  const item = state.chain.find((candidate) => candidate.chainItemId === action.chainItemId);
  if (!pending || !item) throw new Error(`chooseSpellX: pending chain item ${action.chainItemId} vanished`);
  if (action.x > 0 && !payPower(state.players[action.player], "Universal", action.x)) {
    throw new Error(`chooseSpellX: payPower failed for chain item ${action.chainItemId} (validation/apply divergence)`);
  }
  item.spellXChoices = [...(item.spellXChoices ?? []), action.x];
  delete state.pendingSpellX;
  resolveNewestFinalized(state, rng);
}

function validateChooseCounterPaymentAction(
  state: GameState,
  action: ChooseCounterPaymentAction,
): ValidationResult {
  const pending = state.pendingCounterPayment;
  if (!pending) return { valid: false, error: "No counter-unless-pays choice is pending" };
  if (pending.counterChainItemId !== action.chainItemId) {
    return { valid: false, error: "Action does not answer the pending counter-unless-pays choice" };
  }
  if (pending.playerId !== action.player) {
    return { valid: false, error: "Only the countered spell's controller may answer its unless cost (426.1)" };
  }
  if (action.pay && !canPayCounterEnergy(state, pending.playerId, pending.energy)) {
    return { valid: false, error: `Insufficient energy to pay the counter's unless cost of ${pending.energy} (203.1 / 163)` };
  }
  return { valid: true };
}

/** DIANA-R2 P2 — pay the energy (validated) or decline, then resume the paused counter. */
function applyChooseCounterPayment(
  state: GameState,
  action: ChooseCounterPaymentAction,
  rng: Rng,
): void {
  const pending = state.pendingCounterPayment;
  if (!pending) throw new Error(`chooseCounterPayment: no pending choice for ${action.chainItemId}`);
  if (action.pay) {
    // Validated above; payEnergy mutates the real pool only after the affordability check.
    if (!payEnergy(state.players[pending.playerId], pending.energy)) {
      throw new Error(`chooseCounterPayment: payment failed for chain item ${action.chainItemId}`);
    }
  }
  clearCounterUnlessPays(state, action.pay);
  resolveNewestFinalized(state, rng);
}

function applyChooseTriggerCost(state: GameState, action: ChooseTriggerCostAction, rng: Rng): void {
  const pending = state.pendingTriggerCost;
  const item = state.chain.find((candidate) => candidate.chainItemId === action.chainItemId);
  if (!pending || !item) throw new Error(`chooseTriggerCost: pending chain item ${action.chainItemId} vanished`);
  if (action.addReactions?.length) executeAddReactions(state, pending.playerId, action.addReactions);
  if (pending.appliedMoveCosts) {
    if (action.pay && !payAppliedMoveCost(state.players[action.player], ...pending.appliedMoveCosts)) throw new Error("Applied move cost unpaid");
    item.appliedMoveCostPaid = action.pay;
    delete state.pendingTriggerCost;
    resolveNewestFinalized(state, rng);
    return;
  }
  if (!action.pay) {
    const index = state.chain.indexOf(item);
    if (index >= 0) state.chain.splice(index, 1);
    delete state.pendingTriggerCost;
    state.priorityHolderId = state.chain.at(-1)?.controllerId ?? state.focusHolderId ?? state.turnPlayerId;
    return;
  }

  // Pay on a scratch player first. A failed component cannot leave an earlier
  // Energy payment or rune exhaustion behind (203.1 / 356 / 163).
  const player = state.players[pending.playerId];
  const scratch = structuredClone(player);
  if (
    (pending.cost.energy > 0 && !payEnergy(scratch, pending.cost.energy)) ||
    (pending.cost.powerAmount > 0 && !payPower(scratch, pending.cost.powerDomains ?? pending.cost.powerDomain, pending.cost.powerAmount))
  ) {
    throw new Error(`chooseTriggerCost: payment failed for chain item ${action.chainItemId}`);
  }
  // 204.1.c / 416.2: the "exhaust me" component is paid as part of the same base cost. Checked before any
  // write, so a source that is already Exhausted cannot be half-paid.
  if (pending.cost.exhaustSelf === true && !triggerCostSourceReady(state, pending)) {
    throw new Error(`chooseTriggerCost: exhaust component not payable for chain item ${action.chainItemId}`);
  }
  commitRunePayment(player, scratch);
  if (pending.cost.exhaustSelf === true) {
    const source = findTriggerSourceInstance(state, {
      entityId: pending.entityId,
      instanceId: pending.instanceId,
      abilityIndex: pending.abilityIndex,
      controllerId: pending.playerId,
    });
    if (source === undefined) throw new Error(`chooseTriggerCost: exhaust source ${pending.instanceId} vanished`);
    markExhausted(state, source, action.player); // 416.2 — through the one exhaust exit, so becameExhausted is emitted once
  }
  delete state.pendingTriggerCost;
  finalizePaidTrigger(state, item, pending);
}

/**
 * Record the chosen payer on the resolving item, clear the pause, then resume
 * resolution. The item resolves exactly once (it is still on the Chain and
 * `resolveNewestFinalized` now sees a payer).
 */
function applyChooseInstructionCost(
  state: GameState,
  action: { player: PlayerId; chainItemId: string; instanceId?: string },
  rng: Rng,
): void {
  const item = state.chain.find((c) => c.chainItemId === action.chainItemId);
  if (!item) {
    // validateAction guarantees presence; reaching here is an engine defect.
    throw new Error(`chooseInstructionCost: chain item ${action.chainItemId} vanished`);
  }
  if (action.instanceId !== undefined) item.instructionCostPayer = action.instanceId;
  else if (instructionCostSpecForItem(item)?.optional) item.instructionCostDeclined = true;
  delete state.pendingInstructionCost;
  if (action.instanceId !== undefined && instructionCostSpecForItem(item)?.kind === "killFriendlyUnit") {
    payInstructionCost(state, item);
    if (state.pendingReplacementChoice) {
      item.awaitingInstructionKillReplacement = true;
      return;
    }
  }
  resolveNewestFinalized(state, rng);
}

// ─── Pass Priority / Pass Focus ──────────────────────────────

function validatePassPriorityAction(
  state: GameState,
  action: { player: PlayerId },
): ValidationResult {
  if (state.pendingInstructionCost !== undefined) {
    return { valid: false, error: "A cost within the instruction awaits its payer — Priority cannot pass (rule 355.10.c.1 / 740.4.a.1)" };
  }
  if (state.predictChoice && state.predictChoice.answered !== true) {
    return { valid: false, error: "Predict choice must be answered before priority can pass (436.1.a)" }; // RULE-DELETED-IN-1.5: 待语义复核
  }
  if (!isClosedState(state)) {
    return { valid: false, error: "passPriority is only valid during a Closed State (a Chain exists, rule 338.1.b)" };
  }
  if (action.player !== state.priorityHolderId) {
    return { valid: false, error: "Only the Priority holder can pass Priority (rule 312.1)" };
  }
  return { valid: true };
}

/**
 * Rules 398-402: only the ability's controller may complete the steps of
 * Playing it, and only while the entry is still Pending.
 */
function validateFinalizeTriggerAction(
  state: GameState,
  action: Extract<Action, { type: "finalizeTrigger" }>,
): ValidationResult {
  const entry = triggerQueueOf(state)[action.triggerIndex];
  if (!entry || !entry.pending) {
    return { valid: false, error: `No Pending triggered ability at index ${action.triggerIndex} (rule 400)` };
  }
  if (entry.controllerId !== action.player) {
    return { valid: false, error: "Only the controller of a triggered ability may finalize it (rule 383.3.a)" };
  }
  if (!nextTriggerChoices(state).includes(entry)) {
    return { valid: false, error: "An earlier trigger must finalize first (337.1 / 383.3.d.1)" };
  }
  const ability = triggerAbilitySpecForEntry(state, entry);
  const statusError = statusPaymentRejection(state, entry, ability, action);
  if (statusError) return { valid: false, error: statusError };
  if (action.perform === false) {
    if (ability?.optional !== true) {
      return { valid: false, error: "A non-optional triggered ability cannot be declined (rule 403.1)" };
    }
    if ((action.targetInstanceIds?.length ?? 0) > 0) {
      return { valid: false, error: "A declined triggered ability must not include targets (rules 403.1/403.2)" };
    }
    // R85 — 355.10.d: a declined "you may" is never played, so it makes no
    // Location choice either. Accepting one would silently discard it.
    if (action.battlefieldIndex !== undefined) {
      return { valid: false, error: "A declined triggered ability must not include a battlefield choice (rules 403.1/355.10.d)" };
    }
    // R85 — 403.2: a declined ability is never played, so it makes no mode choice.
    if (action.chosenMode !== undefined) {
      return { valid: false, error: "A declined triggered ability must not include a mode choice (rules 403.1/403.2)" };
    }
    // R85 — a declined ability never pays its cost, so it names no discard.
    if (action.discardInstanceId !== undefined) {
      return { valid: false, error: "A declined triggered ability must not include a discard choice (rules 403.1/403.1.b.1)" };
    }
    // 355.4 — a declined ability is never played, so it makes no Move Destination choice.
    if (action.moveDestination !== undefined) {
      return { valid: false, error: "A declined triggered ability must not include a move destination (rules 403.1/355.4)" };
    }
    return { valid: true };
  }
  const killCost = triggerAbilitySpecForEntry(state, entry)?.costWithinInstruction;
  const killCount = triggerKillCount(killCost);
  if (killCount && !selectedKillPayers(state, entry, killCount, action.targetInstanceIds ?? [])) {
    return { valid: false, error: "Invalid physical kill payment (357.2)" };
  }
  const reason = finalizeTargetRejection(state, action);
  if (reason !== undefined) return { valid: false, error: reason };
  // 355.4 — the Move Destination is a LOCATION choice made while playing the ability.
  // The same pure check runs in `finalizeTrigger` at apply time (validate == apply).
  const moveDestinationReason = triggerMoveDestinationRejection(
    state,
    triggerAbilitySpecForEntry(state, entry) ?? {},
    action.targetInstanceIds ?? [],
    action.moveDestination,
  );
  if (moveDestinationReason !== undefined) return { valid: false, error: moveDestinationReason };
  // 403.1.b.1 — a cost within the instruction is paid at finalization, so an
  // unpayable one rejects the finalization outright (the ability stays Pending).
  const cwiReason = costWithinInstructionRejection(state, entry);
  if (cwiReason !== undefined) return { valid: false, error: cwiReason };
  // R85 — 403.1.b.1 / 423.1.a: the discarded hand card is the player's choice.
  const discardReason = costDiscardChoiceRejection(state, entry, action.discardInstanceId);
  if (discardReason !== undefined) return { valid: false, error: discardReason };
  // R85 — 355.10.b / 355.10.d: the Battlefield is a LOCATION choice made while
  // playing the ability. The same pure check runs in `finalizeTrigger` at apply
  // time, so validate and apply cannot diverge.
  const battlefieldReason = finalizeBattlefieldRejection(state, entry, action);
  if (battlefieldReason !== undefined) return { valid: false, error: battlefieldReason };
  // R85 — 403.2: a choose-one mode must be one the ability declares (same pure
  // check finalizeTrigger runs at apply time).
  const modeReason = triggerChoiceRejection(state, entry, triggerAbilitySpecForEntry(state, entry), action);
  if (modeReason !== undefined) return { valid: false, error: modeReason };

  // Deflect additional cost for abilities (rule 809.1.c / 809.1.d)
  if (action.targetInstanceIds && action.targetInstanceIds.length > 0) {
    const deflectTax = deflectTaxForTargets(state, entry.controllerId, action.targetInstanceIds);
    if (deflectTax > 0) {
      const player = state.players[entry.controllerId];
      if (!canPayDeflect(player, deflectTax)) {
        return {
          valid: false,
          error: `Cannot afford triggered ability Deflect cost (requires ${deflectTax} Universal Power)`,
        };
      }
    }
  }

  return { valid: true };
}

/**
 * 355.9 / 403.2 — the legal UNORDERED pairs of an exact-two group (countMin ===
 * countMax === 2). The candidate pool is collected by source zone / Location /
 * card type ONLY — no single-target judgement, because a position-sensitive spec
 * ("friendly first, enemy second") can make a lone candidate illegal while the
 * pair is legal (B2-1). Each pair is offered in the first order the SAME pure
 * check (findInvalidTriggerTarget) accepts; Deflect affordability (809.1.c) is
 * part of legality here, exactly as in validateFinalizeTriggerAction.
 * `stopAtFirst` short-circuits the existence query used by B2-3.
 */
function exactTwoLegalPairs(
  state: GameState,
  entry: TriggerQueueEntry,
  spec: TriggerTargetSpec,
  stopAtFirst: boolean,
): string[][] {
  const specBoardLocations = triggerBoardLocationsOf(spec, entry.entityId, entry.abilityIndex);
  const pool: string[] = [];
  for (const candidate of triggerTargetCandidates(
    state,
    entry.controllerId,
    spec.sourceZones,
    specBoardLocations,
    spec.cardTypes,
  )) {
    if (isHiddenFromOpponent(state, candidate.instanceId, entry.controllerId)) continue;
    pool.push(candidate.instanceId);
  }
  const specs = { targets: [spec] };
  const pairs: string[][] = [];
  for (let a = 0; a < pool.length; a++) {
    for (let b = a + 1; b < pool.length; b++) {
      const forward = [pool[a]!, pool[b]!];
      const backward = [pool[b]!, pool[a]!];
      const first = findInvalidTriggerTarget(state, entry, specs, forward, undefined) === undefined
        ? forward
        : findInvalidTriggerTarget(state, entry, specs, backward, undefined) === undefined
          ? backward
          : undefined;
      if (first === undefined) continue;
      const deflectTax = deflectTaxForTargets(state, entry.controllerId, first);
      if (deflectTax > 0 && !canPayDeflect(state.players[entry.controllerId], deflectTax)) continue;
      pairs.push(first);
      if (stopAtFirst) return pairs;
    }
  }
  return pairs;
}

/**
 * B2-3 (403.4.b) — a targetless finalize of a NON-optional exact-two group would
 * abandon a required choice. It is rejected while ANY legal pair exists (existence
 * only, via the same exactTwoLegalPairs / findInvalidTriggerTarget semantics). With
 * no legal pair the 403.4 removal path stays (seed 909 depends on it). Scoped to the
 * exact-two shape that enumeration covers; other shapes keep their existing behaviour.
 */
function targetlessExactTwoRejection(state: GameState, action: { triggerIndex: number }): string | undefined {
  const entry = triggerQueueOf(state)[action.triggerIndex];
  if (!entry || !entry.pending) return undefined;
  const ability = triggerAbilitySpecForEntry(state, entry);
  if (!ability || ability.optional === true) return undefined;
  const targets = ability.targets ?? [];
  if (targets.length !== 1) return undefined;
  const spec = targets[0]!;
  if (spec.countMin !== 2 || spec.countMax !== 2 || spec.targetKind === "player") return undefined;
  // B2-2: the discard-cost shape is not enumerated, so its removal path is unchanged.
  if (ability.costWithinInstruction?.discardHand !== undefined) return undefined;
  if (exactTwoLegalPairs(state, entry, spec, true).length === 0) return undefined;
  return `triggered ability ${entry.entityId}: a legal pair of targets exists, so a targetless finalize would abandon a required exact-two choice (rules 403.4.b / 355.9)`;
}

/**
 * Round 11 C3: the same pure target check finalizeTrigger runs at apply time.
 * perform:false needs no targets; omitted targets keep the old behaviour (403.4
 * is handled at apply). Returns the rejection reason, or undefined.
 */
function finalizeTargetRejection(
  state: GameState,
  action: { triggerIndex: number; perform?: boolean; targetInstanceIds?: string[]; battlefieldIndex?: number },
): string | undefined {
  if (action.perform === false) return undefined;
  const pending = triggerQueueOf(state)[action.triggerIndex];
  if (pending && triggerKillCount(triggerAbilitySpecForEntry(state, pending)?.costWithinInstruction)) return undefined;
  // 403.4.b: an explicit empty array is the same targetless bypass as an omitted one.
  if (action.targetInstanceIds === undefined || action.targetInstanceIds.length === 0) {
    const targetless = targetlessExactTwoRejection(state, action);
    if (targetless !== undefined || action.targetInstanceIds === undefined) return targetless;
  }
  const entry = triggerQueueOf(state)[action.triggerIndex];
  if (!entry || !entry.pending) return undefined;
  // 355.9.a.3 / 106.4: a directly submitted hidden opponent target is rejected
  // here as well as in enumeration (never only a helper-level guarantee).
  const hiddenTarget = action.targetInstanceIds.find((target) =>
    isHiddenFromOpponent(state, target, entry.controllerId),
  );
  if (hiddenTarget !== undefined) {
    return `Hidden card ${hiddenTarget} cannot be chosen by an opponent (rules 355.9.a.3, 106.4)`;
  }
  const ability = triggerAbilitySpecForEntry(state, entry);
  if (!ability) return undefined;
  // R85 — 355.10.b / 355.10.d: the battlefield choice travels with the targets
  // so a target at a DIFFERENT battlefield is rejected by the same pure check
  // `finalizeTrigger` runs at apply time.
  return findInvalidTriggerTarget(state, entry, ability, action.targetInstanceIds, action.battlefieldIndex);
}

/**
 * R85 — the same pure battlefield-choice check `finalizeTrigger` runs at apply
 * time (355.10.b / 355.10.d). A Battlefield is a LOCATION choice, so it is
 * validated here beside — never inside — the target path. Returns the
 * rejection reason, or undefined.
 */
function finalizeBattlefieldRejection(
  state: GameState,
  entry: { entityId: string; instanceId: string; abilityIndex: number; tokenGrantedAbilityId?: string; triggerKeyword?: TriggerQueueEntry["triggerKeyword"]; deathLocation?: { zone: "base" | "battlefield"; battlefieldIndex?: number } },
  action: { battlefieldIndex?: number },
): string | undefined {
  const ability = triggerAbilitySpecForEntry(state, entry);
  if (!ability) return undefined;
  return triggerBattlefieldChoiceRejection(state, ability, action.battlefieldIndex);
}

function validatePassInShowdownAction(
  state: GameState,
  action: { player: PlayerId },
): ValidationResult {  if (state.activeShowdown === null) {
    return { valid: false, error: "passInShowdown is only valid while a Showdown is in progress (rule 347.2)" };
  }
  if (isClosedState(state)) {
    return { valid: false, error: "The Chain must resolve before Focus passing continues (rules 331.1, 339)" };
  }
  if (action.player !== state.focusHolderId) {
    return { valid: false, error: "Only the Focus holder can pass Focus (rule 347.2)" };
  }
  return { valid: true };
}
/**
 * Lotus L4 — 467.2.c.5: the controller of a Unit with both a Prevent and a Double orders that Unit's
 * damage before assignment. Only a listed Unit, only its controller, only once, only a legal order.
 */
function validateCombatDamageOrderAnswer(
  state: GameState,
  action: { player: PlayerId; instanceId: string; order: string },
): ValidationResult {
  const pending = state.activeShowdown?.pendingCombatDamageOrder;
  if (pending === undefined) {
    return { valid: false, error: "No combat damage order is pending (rule 467.2.c.5)" };
  }
  const entry = pending.find((unit) => unit.instanceId === action.instanceId);
  if (entry === undefined) {
    return { valid: false, error: `Unit ${action.instanceId} has no pending combat damage order` };
  }
  if (entry.chooserId !== action.player) {
    return { valid: false, error: `Only player ${entry.chooserId} (controller of the damaged Unit) may order Prevent and Double` };
  }
  if (!DAMAGE_ORDER_OPTIONS.includes(action.order as (typeof DAMAGE_ORDER_OPTIONS)[number])) {
    return { valid: false, error: `Illegal damage order ${action.order}; expected one of ${DAMAGE_ORDER_OPTIONS.join(", ")}` };
  }
  return { valid: true };
}
/**
 * R63 — 826.3 / 826.4.b: the assigning player picks the Backline order while
 * the Showdown is paused on it. The order must be a permutation of exactly the
 * pending candidates for that player's side; a partial or foreign list is a
 * caller bug, never silently repaired.
 */
function validateChooseBacklineOrderAction(
  state: GameState,
  action: { player: PlayerId; attacker?: string[]; defender?: string[] },
): ValidationResult {
  const pending = state.activeShowdown?.pendingBacklineOrder;
  if (pending === undefined) {
    return { valid: false, error: "No Backline damage order is pending (rule 826.4.b)" };
  }
  const bf = state.battlefields[state.activeShowdown!.battlefieldIndex];
  const side =
    bf?.attackerId === action.player
      ? ("attacker" as const)
      : bf?.defenderId === action.player
        ? ("defender" as const)
        : null;
  if (side === null) {
    return { valid: false, error: "Only the assigning player chooses the Backline damage order (rule 826.4.b)" };
  }
  const supplied = action[side];
  if (supplied === undefined) {
    return { valid: false, error: `player ${action.player} must supply the ${side} Backline order` };
  }
  const expected = pending[side];
  if (expected === undefined) {
    return { valid: false, error: `no ${side} Backline order is pending` };
  }
  const sortedSupplied = [...supplied].sort();
  const sortedExpected = [...expected].sort();
  if (
    sortedSupplied.length !== sortedExpected.length ||
    sortedSupplied.some((id, i) => id !== sortedExpected[i])
  ) {
    return { valid: false, error: `the ${side} Backline order must be a permutation of the pending candidates` };
  }
  return { valid: true };
}

// ─── Unit Lookup Helpers ─────────────────────────────────────

/**
 * Find a CardInstance by instanceId, searching base and battlefields.
 * (Units in hand/deck/champion zone/etc. are not Board objects and are not
 * returned here — 108.3 / 355.9.a.1.)
 */
function findUnit(state: GameState, instanceId: string): CardInstance | undefined {
  // Search both players' base. Rule 148.2: Gear are not Units — the base
  // array also stores gear (gear.ts location model); unit lookups skip them.
  for (const player of state.players) {
    const inBase = player.base.find((u) => u.instanceId === instanceId && isUnitInstance(u));
    if (inBase) return inBase;
  }
  // Search battlefields
  for (const bf of state.battlefields) {
    const inBf = bf.units.find((u) => u.instanceId === instanceId && isUnitInstance(u));
    if (inBf) return inBf;
  }
  return undefined;
}

/**
 * Remove a unit from its current location (base or battlefield).
 */
function removeFromCurrentLocation(state: GameState, unit: CardInstance): void {
  if (unit.zone === "base") {
    // 056: Base arrays are OWNER-keyed physical storage, while CONTROL is the
    // `controllerId` field. A controlled-but-not-owned token (Possession, 188)
    // lives in its owner's Base array, so searching only the controller's
    // array would leave a stale copy behind and duplicate the object on the
    // Board. Locate by identity across both owner-keyed arrays.
    for (const player of state.players) {
      const idx = player.base.findIndex((u) => u.instanceId === unit.instanceId);
      if (idx >= 0) {
        player.base.splice(idx, 1);
        break;
      }
    }
  } else if (unit.zone === "battlefield" && unit.battlefieldIndex !== undefined) {
    const bf = state.battlefields[unit.battlefieldIndex];
    // E4 step 2.5: `units` or the Battlefield's Facedown Zone container
    // (107.3.a). Identity-based removal, so no card is left as an orphan.
    if (bf) removeFromBattlefield(bf, unit);
  }
}

// ─── Helpers ─────────────────────────────────────────────────

/**
 * WP-M / 752.1 — hand `remake.ts` this module's 355.9 target enumerator.
 *
 * Registered at module load so `remake.ts` never imports `actions.ts` (which
 * imports it) and the two cannot drift into parallel targeting models.
 */
registerRemakeTargetEnumerator(remakeTargetChoices);

/**
 * 359.3.e (Mystic Reversal) - are the item's current targets still legal for its
 * CURRENT controller? Same `validateTargetChoice` the play path runs, plus the
 * item's frozen 359.3.e.2.a restrictions. A card with no target spec is trivially legal.
 */
registerChainItemTargetLegality((state, item) => {
  const baseDef = getCardDefinition(item.entityId);
  if (baseDef === undefined) return true;
  // R85 — the chosen mode's target groups are the ones that must still be legal.
  const def = withSpellMode(baseDef, item.chosenMode);
  if (def.targets.length === 0) return true;
  if (!validateTargetChoice(state, def, [...item.targetInstanceIds], item.controllerId).valid) return false;
  return item.targetInstanceIds.every(
    (id) => targetRestrictionViolation(state, item.targetRestrictions, id) === undefined,
  );
});

function makeEvent(state: GameState, action: Action, description: string): ActionReceipt {
  return {
    turnCount: state.turnCount,
    playerId: action.player,
    actionType: action.type,
    description,
    ...(state.eventVocabularyVersion !== 2 && { stateHash: stateHash(state) }),
    timestamp: state.totalActions,
  };
}
