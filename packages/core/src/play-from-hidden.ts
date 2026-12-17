/**
 * Playing a card from a Facedown Zone (Core Rules 2026-10-09, rules 811.1.b /
 * 811.1.c.3 / 811.1.d.1 / 811.6 / 107.3.c).
 *
 * Rule evidence:
 *  - 811.1.b: a Hidden card hidden at a battlefield you control "beginning on
 *    your next turn" may be played from facedown, ignoring its base cost.
 *  - 811.1.c.3: playing a card from facedown does open a chain.
 *  - 811.6: "A card that is Hidden gains Reaction the turn after it is hidden
 *    while facedown or played from facedown, and may be played any time a card
 *    with Reaction may be played as a result." 811.6.a: the property belongs
 *    to the facedown card and is not publicly known.
 *  - 811.1.d.1: "A hidden permanent must be played to that battlefield."
 *  - 107.3.c: a card may occupy the Facedown Zone only while its controller
 *    also controls the associated Battlefield.
 *
 * SCOPE — E4 step 2 is Unit-only (design §3.4 step 2), extended by the Hidden
 * Spell slice (Chain), the Hidden Gear Hide slice, and the Hidden Gear PLAY
 * slice (R-A-HIDDEN-PLAY). An allow-listed facedown Gear (hidden.ts
 * HIDDEN_GEAR_MODE_ENTITY_IDS) is played to its Hide Battlefield (811.1.d.1.a)
 * and recalled to Base at the next Cleanup (459.1). A facedown card with no
 * supported shape keeps `needs-facedown-zone`.
 *
 * Deliberate limits recorded here rather than implied:
 *  - 811.1.b "ignoring its base cost" is modelled as a ZERO base cost. Printed
 *    ADDITIONAL costs (422.3 / 356.2) are NOT waived: a card that prints one
 *    is rejected explicitly instead of being played for free.
 *  - 811.1.c.3's chain is not represented as a permanent ChainItem, because
 *    this engine slice never puts permanents on the Chain (a Unit play is
 *    placed directly; see actions.ts::applyPlayUnit). What is enforced here is
 *    the part that changes legality: the play is Reaction-timed (811.6) and it
 *    is pinned to the card's execution binding (`bindingId`) so a replay can
 *    never resolve the play against a changed implementation.
 */
import { permitsPlayDestination } from "./turn-ledger.js";
import type { Action, CardInstance, GameState, PlayerId, PlayPaymentReceipt, ValidationResult } from "./types.js";
import { stampBoardEntry } from "./board-entry.js";
import { UnsupportedRule, applyContestedOnArrival, clearMarkedDamage } from "./effects.js";
import { isBattlefieldIndex, unitPlayEntryField } from "./battlefield-slot.js";
import { assertPlayAllowed, cardPlayLockRejection } from "./play-lock.js";
import { executionBindingFor } from "./compiled-execution.js";
import { getCardDefinition, spellModeError, withSpellMode, type CardDefinition } from "./carddefs.js";
import { isValidBattlefieldChoice, spellMoveDestinations } from "./move-destinations.js";
import { applyUnitEntryState, entryReadyPaymentDomain, validImmobileEntry } from "./entry-ready.js";
import { facedownCardsAt, hiddenRevealProhibited, isFacedownNonUnit } from "./hidden.js";
import { getAmbushReactionWindow } from "./ambush.js";
import { DRAGON_ROOST_ENTITY_ID, dragonRoostCost } from "./cards-dragon-roost.js";
import { isDragonIdentity } from "./unit-identity.js";
import { payEnergy, payPower } from "./resources.js";
import { applyRestrictedPrepay, paymentContextFor } from "./restricted-resources.js";
import { accelerateCostForPlay } from "./played-from-zone-grant.js";
import { withPlaySurcharge } from "./cost-modification.js";
import { additionalResourceQuotes, applyNextCardDiscount, electedOptionalCost, nextPlayEffects } from "./next-card-discount.js";

export function hiddenAccelerateCost(state: GameState, player: PlayerId, card: CardInstance) {
  return card.cardType === "Unit" && nextPlayEffects(state, player, "Unit").some(effect => effect.accelerate)
    ? accelerateCostForPlay(state, card, "facedown", player) : undefined;
}

type OptionalElection = Pick<Extract<Action, { type: "playFromHidden" }>, "payOptionalCost" | "optionalEnergyCredits" | "enterReadyImmobile">;
type FacedownPayment = OptionalElection & Pick<Extract<Action, { type: "playFromHidden" }>, "payDragonRoost" | "payAccelerate" | "keywordEnergyCredits" | "payEntryReady">;

export function hiddenOptionalCost(card: CardInstance) {
  const cost = getCardDefinition(card.entityId)?.cost.additionalCost;
  return card.cardType === "Unit" && cost?.kind === "pay-energy" && cost.optional ? cost : undefined;
}

function payFacedownPermanent(state: GameState, player: PlayerId, card: CardInstance, election: FacedownPayment, probe: boolean, receipt?: PlayPaymentReceipt) {
  const { payDragonRoost, payAccelerate, keywordEnergyCredits, payEntryReady } = election;
  if (keywordEnergyCredits !== undefined && !payAccelerate) return false;
  const { energy, power } = facedownPermanentCost(state, player, card, payDragonRoost);
  if (!election.payOptionalCost && election.optionalEnergyCredits !== undefined) return false;
  if (!energy && !power && !payAccelerate && !payEntryReady && !election.payOptionalCost) return true;
  const payer = probe ? structuredClone(state.players[player]) : state.players[player];
  if (election.payOptionalCost) {
    const spec = hiddenOptionalCost(card);
    const cost = spec && additionalResourceQuotes(state, player, spec).find(quote => quote.energyCredits === election.optionalEnergyCredits)?.cost;
    if (!cost || !payEnergy(payer, cost.energy, receipt) || !payPower(payer, cost.powerDomain, cost.powerAmount, receipt)) return false;
  }
  if (energy) {
    const due = applyRestrictedPrepay(payer, paymentContextFor(state, "play", card.cardType), { energy, powerAmount: 0, powerDomains: [] }, receipt);
    if (!payEnergy(payer, due.energy, receipt)) return false;
  }
  if (payAccelerate) {
    const cost = electedOptionalCost(state, player, hiddenAccelerateCost(state, player, card), keywordEnergyCredits);
    if (!cost || !payEnergy(payer, cost.energy, receipt) || !payPower(payer, cost.powerDomains ?? cost.powerDomain, cost.powerAmount, receipt)) return false;
  }
  if (payEntryReady) {
    const domain = entryReadyPaymentDomain(state, player, getCardDefinition(card.entityId));
    if (!domain || !payPower(payer, domain, 1, receipt)) return false;
  }
  return !power || payPower(payer, "Universal", power, receipt);
}

function facedownPermanentCost(state: GameState, player: PlayerId, card: CardInstance, roost?: true) {
  const cost = withPlaySurcharge(state, player, card, { energy: 0, powerAmount: 0, powerDomain: "Universal" });
  const quote = applyNextCardDiscount(state, player, cost, getCardDefinition(card.entityId)?.cardType);
  return { energy: quote.energy, power: (quote.surchargePower ?? 0) + (roost ? dragonRoostCost(state, player).powerAmount : 0) };
}

const PREFIX = "PlayFromHidden";

/**
 * Why a facedown card cannot be played from the Facedown Zone in this slice.
 *
 * - `not-facedown`:       the card is not currently a facedown card (355.9.a.3).
 * - `needs-facedown-zone`: it is a facedown Spell/Gear — a real card type that
 *   this step does not open (design §3.4 step 3/4, needs E12).
 * - `too-soon`:           811.1.b / 811.6 — "the turn after it is hidden".
 * - `lost-control`:       107.3.c — the hider no longer controls the Battlefield.
 * - `binding`:            the play is not pinned to the card's execution binding.
 */
export type PlayFromHiddenRejection =
  | "reveal-prohibited"
  | "destination"
  | "not-facedown"
  | "needs-facedown-zone"
  | "too-soon"
  | "lost-control"
  | "binding";

export interface PlayFromHiddenSupport {
  supported: boolean;
  /** Present only when `supported` is false. */
  reason?: PlayFromHiddenRejection;
  /** The Battlefield holding the facedown card; present when found. */
  battlefieldIndex?: number;
  /** The facedown card; present when found. */
  card?: CardInstance;
}

/**
 * Locate a facedown card and say whether this slice may play it.
 *
 * Single source of truth shared by enumeration, `validateAction` and apply, so
 * an offered action can never be rejected later and a rejected one leaves no
 * residue.
 */
export function playFromHiddenSupport(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): PlayFromHiddenSupport {
  for (let bf = 0; bf < state.battlefields.length; bf++) {
    const battlefield = state.battlefields[bf]!;
    const card = facedownCardsAt(battlefield).find((candidate) => candidate.instanceId === instanceId);
    if (!card || card.hidden !== true) continue;
    if (hiddenRevealProhibited(battlefield, card.controllerId)) return { supported: false, reason: "reveal-prohibited", battlefieldIndex: bf, card };

    // 811.5.a / 355.9.a.3: a facedown card is a "facedown card", not a Unit —
    // so the card TYPE decides which play path may open it. Spells (Chain) and
    // allow-listed Gear (container) are the only non-Unit shapes that reach here.
    if (card.cardType !== "Unit" && !isFacedownNonUnit(card)) {
      return { supported: false, reason: "needs-facedown-zone", battlefieldIndex: bf, card };
    }
    // 811.1.b / 811.6: "the turn after it is hidden". Same-turn is refused;
    // an unknown hide turn is refused too (never assumed to be old enough).
    if (card.hiddenOnTurn === undefined || card.hiddenOnTurn >= state.turnCount) {
      return { supported: false, reason: "too-soon", battlefieldIndex: bf, card };
    }
    // 107.3.c: the card's controller must still control the Battlefield.
    if (
      card.controllerId !== playerId ||
      card.ownerId !== playerId ||
      battlefield.controllerId !== playerId
    ) {
      return { supported: false, reason: "lost-control", battlefieldIndex: bf, card };
    }
    if (!permitsPlayDestination(state, playerId, card, bf)) return { supported: false, reason: "destination", battlefieldIndex: bf, card };
    return { supported: true, battlefieldIndex: bf, card };
  }
  return { supported: false, reason: "not-facedown" };
}

/** True iff this card may be played from the Facedown Zone by `playerId`. */
export function isPlayableFromHidden(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): boolean {
  return playFromHiddenSupport(state, playerId, instanceId).supported;
}

/**
 * 811.6: a Hidden card gains Reaction the turn after it was hidden, so the play
 * is legal in EVERY window a Reaction-timed card may be played in:
 *  - its controller's own Main Phase during a Neutral Open State;
 *  - a Closed State, by the Priority holder (338.1 / 338.1.a.2);
 *  - a Showdown Open State, by the Focus holder with Priority (313.4 / 347.1).
 *
 * `getAmbushReactionWindow` is the single window truth source; the neutral-open
 * branch it reports as "ordinary-play-path" is handled here explicitly.
 */
function timingError(state: GameState, playerId: PlayerId): string | undefined {
  const window = getAmbushReactionWindow(state, playerId);
  if (window.timing === "closed" || window.timing === "showdown") {
    if (!window.allowed || state.priorityHolderId !== playerId) {
      return window.timing === "closed"
        ? "Only the Priority holder may play from facedown in a Closed State (rules 811.6, 338.1)"
        : "Only the Focus holder with Priority may play from facedown during a Showdown (rules 811.6, 313.4)";
    }
    return undefined;
  }
  if (window.timing === "neutralOpen") {
    if (state.phase !== "main") {
      return `Cannot play from facedown in "${state.phase}" phase (rule 811.6)`;
    }
    if (state.turnPlayerId !== playerId) {
      return "Playing from facedown outside a Reaction window is only legal on your own turn (rule 811.1.b)";
    }
    if (state.priorityHolderId !== playerId) {
      return "Only the Priority holder may play from facedown in a Neutral Open State (rule 310.1.a)";
    }
    return undefined;
  }
  return `Playing from facedown is not legal right now (${window.reason}, rule 811.6)`;
}

/**
 * The single legality gate for `Action.playFromHidden`.
 *
 * `bindingId` is required and must equal the card's current execution binding.
 * A missing or mismatched binding is REJECTED — never repaired by falling back
 * to the current configuration (the design's "no fallback" contract).
 */
export function validatePlayFromHidden(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
  bindingId: string,
  battlefieldChoice?: number,
  targetInstanceIds?: readonly string[],
  /**
   * Batch L: the live target gate (355.8 / 355.9 / 359.3.e.2.a / 809.1.c) owned
   * by actions.ts; injected so this module keeps no import cycle. Returns an
   * error string, or undefined when the targets are legal. Without it, a Spell
   * with printed targets is refused explicitly (fail-closed).
   */
  targetCheck?: (def: CardDefinition, targets: readonly string[], hideBattlefieldIndex: number) => string | undefined,
  /**
   * ven-157-166 Dragon Roost: pay the [rainbow][rainbow] additional cost (2 Power of any Domain).
   * Valid only for a Dragon Unit hidden AT a Dragon Roost: 811.1.d.1 requires a hidden permanent to be
   * played to the battlefield it was hidden at, so the Roost fee cannot send a Dragon hidden elsewhere.
   */
  payDragonRoost?: true,
  payAccelerate?: true,
  keywordEnergyCredits?: number,
  choices: OptionalElection & Pick<Extract<Action, { type: "playFromHidden" }>, "chosenMode" | "moveDestination" | "payEntryReady"> = {},
): ValidationResult {
  if (state.isGameOver) return { valid: false, error: "Game is already over" };
  // Brynhir Thundersong (350.1, 383.4.a.1, 317.2.c): the shared play-lock judgement lives at this public entry.
  const lockError = cardPlayLockRejection(state, playerId, { instanceId });
  if (lockError !== undefined) return { valid: false, error: lockError };
  if (state.phase === "setup") {
    return { valid: false, error: "Cannot play from facedown during setup (rule 811.6)" };
  }
  if (state.pendingInstructionCost !== undefined || state.pendingWeaponmaster !== undefined || state.pendingGearCopy !== undefined) {
    return { valid: false, error: "An outstanding task must be answered before playing from facedown (332, 355.10.c.1)" };
  }
  const player = state.players[playerId];
  if (!player) return { valid: false, error: `Player ${playerId} does not exist` };

  const support = playFromHiddenSupport(state, playerId, instanceId);
  if (!support.supported) {
    if (support.reason === "not-facedown") {
      return { valid: false, error: `Card ${instanceId} is not a facedown card at a Battlefield (rule 355.9.a.3)` };
    }
    if (support.reason === "needs-facedown-zone") {
      return {
        valid: false,
        error: `Card ${instanceId} is a Hidden ${support.card?.cardType}: only Hidden Units may be played from facedown in this slice (rules 811.1.d.1, 107.3.a)`,
      };
    }
    if (support.reason === "destination") return { valid: false, error: "Illegal play destination" };
    if (support.reason === "reveal-prohibited") return { valid: false, error: "An opponent prohibits revealing here" };
    if (support.reason === "too-soon") {
      return {
        valid: false,
        error: `Card ${instanceId} was hidden this turn; it may be played from facedown beginning the next turn (rules 811.1.b, 811.6)`,
      };
    }
    return {
      valid: false,
      error: `Player ${playerId} no longer controls the Battlefield holding card ${instanceId} (rule 107.3.c)`,
    };
  }

  // R-A-HIDDEN-PLAY — facedown Gear (811.1.d.1.a): the Gear is played to the
  // Battlefield it was hidden at (not to Base). The allow-list (hidden.ts) already
  // limits this to registered Gear; a Gear with no registered gear definition is
  // refused explicitly rather than played without a cost/entry definition.
  if (support.card!.cardType === "Gear") {
    const gearDef = getCardDefinition(support.card!.entityId);
    if (gearDef === undefined || gearDef.gear === undefined) {
      return {
        valid: false,
        error: `UnsupportedCard [${support.card!.entityId}]: facedown Gear has no registered gear definition`,
      };
    }
  }

  // Binding contract: the play carries the per-card execution binding and it
  // must match. Never re-derive a missing one.
  if (typeof bindingId !== "string" || bindingId.length === 0) {
    return { valid: false, error: `Playing card ${instanceId} from facedown requires its execution bindingId (rule 811.1.c.3)` };
  }
  let expected: string;
  try {
    expected = executionBindingFor(state, support.card!.entityId).bindingId;
  } catch (error) {
    return { valid: false, error: `Card ${instanceId} has no execution binding in this configuration: ${(error as Error).message}` };
  }
  if (bindingId !== expected) {
    return {
      valid: false,
      error: `Execution binding mismatch for card ${instanceId}: the play is pinned to a different implementation (rule 811.1.c.3)`,
    };
  }

  // 811.1.b / 811.6: Reaction timing from the turn after the hide.
  const timing = timingError(state, playerId);
  if (timing !== undefined) return { valid: false, error: timing };

  const def = getCardDefinition(support.card!.entityId);
  const optional = hiddenOptionalCost(support.card!);
  if (!validImmobileEntry(def, choices.enterReadyImmobile)) return { valid: false, error: "Unavailable immobile entry election" };
  if ((choices.payOptionalCost !== undefined && (choices.payOptionalCost !== true || !optional)) ||
      (choices.optionalEnergyCredits !== undefined && !choices.payOptionalCost)) return { valid: false, error: "Invalid optional cost election" };
  if (choices.payEntryReady && support.card!.cardType !== "Unit") return { valid: false, error: "Entry-ready payment requires a unit" };
  if ((def?.cost.additionalCost !== undefined && !optional) || def?.cost.discardCost !== undefined) {
    return {
      valid: false,
      error: `Card ${instanceId} prints an additional cost that cannot be paid from facedown in this slice (rules 811.1.b, 356.2)`,
    };
  }

  // ven-157-166 Dragon Roost — the optional additional cost of a Dragon (355.1.a). It is paid on
  // top of the waived base cost, and it names the Roost as the destination. From facedown that
  // destination must equal the hide battlefield (811.1.d.1), so the fee is payable only at the Roost.
  if (payDragonRoost === true) {
    if (support.card!.cardType !== "Unit" || !isDragonIdentity(support.card!.entityId, support.card!.tags ?? [])) {
      return { valid: false, error: `${def?.name ?? support.card!.entityId} is not a Dragon Unit; payDragonRoost is not a legal choice (ven-157-166)` };
    }
    if (state.battlefields[battlefieldChoice ?? support.battlefieldIndex!]?.cardEntityId !== DRAGON_ROOST_ENTITY_ID) {
      return {
        valid: false,
        error: `Card ${instanceId} is hidden at battlefield ${support.battlefieldIndex!}, not the Dragon Roost: a hidden permanent is played only to its own battlefield (rule 811.1.d.1), so the Roost fee cannot be paid (ven-157-166)`,
      };
    }
  }
  if (support.card!.cardType !== "Spell") {
    const field = state.battlefields[battlefieldChoice ?? support.battlefieldIndex!];
    if (support.card!.cardType === "Unit" && field && getCardDefinition(field.cardEntityId)?.unitsCannotBePlayedHere) return { valid: false, error: "Units cannot be played to this battlefield" };
    const election = { ...choices, payDragonRoost, payAccelerate, keywordEnergyCredits };
    if (!payFacedownPermanent(state, playerId, support.card!, election, true)) {
      if (choices.payOptionalCost) return { valid: false, error: "Invalid or unaffordable optional additional cost" };
      if (choices.payEntryReady) return { valid: false, error: "Entry-ready payment is unavailable or unaffordable" };
      if (payAccelerate || keywordEnergyCredits !== undefined) return { valid: false, error: "Invalid or unaffordable facedown Accelerate election" };
      const { energy, power } = facedownPermanentCost(state, playerId, support.card!, payDragonRoost);
      const purpose = payDragonRoost ? "facedown play with Dragon Roost fee" : "facedown play";
      return { valid: false, error: `Not enough resources for the ${purpose} (need ${energy} Energy + ${power} Power of any Domain)` };
    }
  }

  if (support.card!.cardType === "Spell") {
    if (def === undefined) {
      return { valid: false, error: `UnsupportedCard [${support.card!.entityId}]: no CardDefinition registered` };
    }
    const modeError = spellModeError(def, choices.chosenMode);
    if (modeError) return { valid: false, error: modeError };
    const spell = withSpellMode(def, choices.chosenMode);
    if (
      spell.requiresChainTarget === true || spell.moveTargetCount !== undefined ||
      spell.chooseModes !== undefined ||
      def.repeatCost !== undefined || def.repeatCosts !== undefined ||
      def.instructionCost !== undefined ||
      (spell.targets.length > 0 && targetCheck === undefined)
    ) {
      return {
        valid: false,
        error: `UnsupportedRule: facedown Spell ${def.name} needs an unsupported play-time choice`,
      };
    }
    // Batch L — 355.8 / 355.9: the target(s) are chosen at the play from facedown
    // (never at Hide) and must be legal NOW. A target-less Spell takes none.
    const targets = targetInstanceIds ?? [];
    if (spell.targets.length === 0) {
      if (targets.length > 0) {
        return { valid: false, error: `${def.name} takes no targets (rule 355.8)` };
      }
    } else {
      // 811.1.d.2: the hide battlefield bounds every target (enforced in actions.ts targetCheck).
      const targetError = targetCheck!(spell, targets, support.battlefieldIndex!);
      if (targetError !== undefined) return { valid: false, error: targetError };
    }
    const destination = choices.moveDestination;
    if (spell.requiresMoveDestination) {
      if (destination === undefined || !spellMoveDestinations(state, spell, targets, playerId).includes(destination)) {
        return { valid: false, error: `${spell.name} requires a legal Move destination (355.4)` };
      }
    } else if (destination !== undefined) {
      return { valid: false, error: `${spell.name} takes no Move destination (355.4)` };
    }
    if (spell.requiresBattlefieldChoice === true) {
      if (
        !isBattlefieldIndex(state, battlefieldChoice) ||
        !isValidBattlefieldChoice(state, spell, battlefieldChoice, playerId, targets)
      ) {
        return {
          valid: false,
          error: `UnsupportedRule: ${def.name} has no legal battlefield choice (${String(battlefieldChoice)}; rule 355.10.d)`,
        };
      }
      if (def.facedownPlay?.unitPlayAtChosenField && battlefieldChoice !== support.battlefieldIndex) {
        return { valid: false, error: "A unit played by this facedown spell must be played to its battlefield (811.1.d.5)" };
      }
      if (def.facedownPlay?.targetsChosenField && battlefieldChoice !== support.battlefieldIndex) {
        return { valid: false, error: "The chosen battlefield must be the battlefield this spell was hidden at (811.1.d.2)" };
      }
    } else if (battlefieldChoice !== undefined) {
      return { valid: false, error: `${def.name} does not take a battlefield choice (rule 355.10.d)` };
    }
  } else if (choices.chosenMode !== undefined || choices.moveDestination !== undefined) {
    return { valid: false, error: "A facedown permanent takes no spell mode or Move destination" };
  } else if ((battlefieldChoice !== undefined && !(support.card!.cardType === "Unit" &&
    Number.isInteger(battlefieldChoice) && state.battlefields[battlefieldChoice] &&
    !getCardDefinition(state.battlefields[battlefieldChoice]!.cardEntityId)?.unitsCannotBePlayedHere &&
    nextPlayEffects(state, playerId, "Unit").some(effect => effect.anyBattlefield))) || (targetInstanceIds?.length ?? 0) > 0) {
    return { valid: false, error: "A Unit or Gear played from facedown takes no battlefield choice or target (rule 811.1.d.1)" };
  }

  return { valid: true };
}

/**
 * Apply a validated `playFromHidden` action to an already-cloned state.
 *
 * 811.1.b: base cost 0 — no resource is touched. 811.1.d.1: the Unit enters at
 * the SAME Battlefield it was hidden at (its only legal location). 143.4: it
 * enters exhausted unless its definition says otherwise. 422.4: leaving the
 * Facedown Zone reveals it.
 */
export function applyPlayFromHidden(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
  bindingId: string,
  battlefieldChoice?: number,
  payDragonRoost?: true,
  payAccelerate?: true,
  keywordEnergyCredits?: number,
  receipt?: PlayPaymentReceipt,
  payEntryReady?: true,
  optional: OptionalElection = {},
): void {
  assertPlayAllowed(state, playerId, { instanceId });
  const check = validatePlayFromHidden(state, playerId, instanceId, bindingId, battlefieldChoice, undefined, undefined, payDragonRoost, payAccelerate, keywordEnergyCredits, { ...optional, payEntryReady });
  if (!check.valid) {
    throw new UnsupportedRule(PREFIX, `card ${instanceId} cannot be played from facedown: ${check.error}`);
  }
  const support = playFromHiddenSupport(state, playerId, instanceId);
  const card = support.card!;
  if (card.cardType === "Spell") {
    // A facedown Spell is played onto the Chain by actions.ts::applyPlayFacedownSpell.
    throw new UnsupportedRule(PREFIX, `facedown Spell ${instanceId} must be played through the Chain path`);
  }
  const bfIndex = support.battlefieldIndex!;
  const battlefield = state.battlefields[bfIndex]!;
  // ven-157-166 — the validated Roost fee is paid (Universal Power) before the card leaves the zone.
  if (!payFacedownPermanent(state, playerId, card, { ...optional, payDragonRoost, payAccelerate, keywordEnergyCredits, payEntryReady }, false, receipt)) {
    throw new UnsupportedRule(PREFIX, `payment failed for ${card.entityId} facedown play`);
  }

  // Leave the Facedown Zone. Step 1b keeps Hidden Units in `units` with
  // `hidden === true`; the container is the forward-compatible destination.
  // Detach from wherever it actually sits, then place it as a face-up Unit.
  const zone = battlefield.facedownCards;
  const zoneIndex = zone ? zone.indexOf(card) : -1;
  if (zone && zoneIndex >= 0) {
    zone.splice(zoneIndex, 1);
    if (zone.length === 0) delete battlefield.facedownCards;
  } else {
    const unitIndex = battlefield.units.indexOf(card);
    if (unitIndex < 0) {
      throw new UnsupportedRule(PREFIX, `card ${instanceId} vanished from the Facedown Zone`);
    }
    battlefield.units.splice(unitIndex, 1);
  }

  // 422.4 / 811.1.c.3: the card is now face-up and being played.
  card.hidden = false;
  delete card.hiddenOnTurn;

  if (card.cardType === "Gear") {
    applyPlayFacedownGear(state, playerId, card, bfIndex);
    return;
  }

  card.zone = "battlefield";
  card.battlefieldIndex = bfIndex;
  stampBoardEntry(state, card);
  card.controllerId = playerId;

  // 143.4: default exhausted; a printed "enters ready" is an entry state.
  // 143.4 (R85 B-4b): the live Magma Wurm aura, read as on the hand and trash
  // paths. The card has already left the Facedown Zone, so it is not its own source.
  // 369.3 (P1a): the replacement entry states, read in entry-ready.ts (a facedown play).
  const def = getCardDefinition(card.entityId);
  applyUnitEntryState(state, card, def, {
    controllerAtEntry: playerId, viaPlay: true, playingPlayer: playerId, destination: "battlefield",
    destinationControllerAtEntry: state.battlefields[battlefieldChoice ?? bfIndex]!.controllerId,
    paidAccelerate: payAccelerate, paidEntryReady: payEntryReady,
  }, optional.enterReadyImmobile);
  clearMarkedDamage(card);
  card.modifiers = [];
  card.buffs = 0;

  const field = unitPlayEntryField(state, def, playerId, battlefieldChoice ?? bfIndex)!;
  card.battlefieldIndex = field.index;
  field.units.push(card);
  applyContestedOnArrival(state, field.index, playerId);
  state.players[playerId].actionsThisTurn++;
}

/**
 * R-A-HIDDEN-PLAY — a facedown Gear is played to the Battlefield it was hidden at.
 *
 * Rule evidence (core-20261009):
 *  - 811.1.d.1 / 811.1.d.1.a: a hidden permanent must be played to that
 *    battlefield, "This includes hidden gear, and overrides the normal
 *    restriction that gear have in only being allowed to be played to base."
 *  - 811.1.b: the base cost is ignored (no Energy/Power is paid here; the
 *    Hide [A] was paid at Hide, 811.1.c.1).
 *  - 149.1 / 143.4: Gear enters Ready unless its printed text says it enters
 *    exhausted (gear-entry.ts).
 *  - 459.1: an un-attached non-Unit Gear "played at a battlefield" is Recalled to
 *    its controller's Base during the next Cleanup (cleanup.ts). The Gear is
 *    therefore parked in its owner's Base array with `zone = "battlefield"` —
 *    the same transient location a detached Equipment uses (types.ts,
 *    gear.ts) until Cleanup recalls it. It is NOT a Unit and never occupies the
 *    Battlefield (323.5), and it never enters `units` or `deployGears`.
 *  - 370.3: Zhonya's replacement is applicable only from Base, so the Gear has
 *    no replacement effect while it sits at the Battlefield.
 */
function applyPlayFacedownGear(
  state: GameState,
  playerId: PlayerId,
  card: CardInstance,
  bfIndex: number,
): void {
  // 149.1: Gear enters Ready. The only allow-listed Gear (Zhonya's Hourglass) prints
  // no "enters exhausted" clause, so the default entry state applies. gear-entry.ts
  // (applyGearEntryState) was not imported here: it creates a module-load cycle that
  // breaks round21/m2/b4b hidden suites.
  card.exhausted = false;
  clearMarkedDamage(card);
  card.modifiers = [];
  card.buffs = 0;
  card.zone = "battlefield";
  card.battlefieldIndex = bfIndex;
  stampBoardEntry(state, card);
  card.controllerId = playerId;
  state.players[card.ownerId]!.base.push(card);
  state.players[playerId]!.actionsThisTurn++;
}
