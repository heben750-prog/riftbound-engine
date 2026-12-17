/**
 * Game creation and setup.
 *
 * Implements Core Rules 2026-07-16:
 * - 114: Place decks
 * - 115: Determine turn order (first player)
 * - 116: Draw 4 cards
 * - 117: Mulligan (handled in actions.ts)
 * - 118: Begin first player's turn
 * - 485.5: Select 1 of 3 battlefields per player (Duel mode) // RULE-DELETED-IN-1.5: 待语义复核
 * - 487.7: Second player gets extra channel on first turn
 */
import type {
  GameConfig,
  GameState,
  PlayerState,
  PlayerId,
  CardInstance,
  BattlefieldState,
  DeckDefinition,
  Zone,
  GameResult,
  CardInfo,
  CardLookup,
  AdmissionMode,
  TurnLedgerFact,
} from "./types.js";
import type { Rng } from "./rng.js";
import { VERSIONS } from "./version.js";
import { UnsupportedRule, UnsupportedCard } from "./effects.js";
import { getCardDefinition, allowsSyntheticEntityIds, syntheticIdsAdmittedFor } from "./carddefs.js";
import { empowerStackLimit } from "./empower-stacks.js";
import { foldedAliasForLoserEntityId } from "./folded-name-aliases.js";
import { createExecutionConfiguration, restoreExecutionConfiguration, lockExecutionConfiguration } from "./compiled-execution.js";
import { validateNeekoLegendChoices } from "./neeko.js";
import { tokenDefinitionFor } from "./token-specs.js";
import { activatedAbilitiesOf } from "./activated.js";
import { turnLedgerFactsOfDefinition } from "./turn-ledger.js";
import { SIRENS_SONG_ENTITY_ID } from "./cards-prod-w2.js";
import { drawIntoHand } from "./burnout.js";

/**
 * Create the initial game state from a config and RNG.
 *
 * RNG call order (deterministic):
 *  1. shuffle player-0 main deck
 *  2. shuffle player-1 main deck
 *  3. shuffle player-0 rune deck
 *  4. shuffle player-1 rune deck
 *  5. pick player-0 battlefield (1 of 3)
 *  6. pick player-1 battlefield (1 of 3)
 *  7. determine first player (0 or 1)
 *  8–9. draw 4 cards each (no RNG)
 */
export function createGame(config: GameConfig, rng: Rng): GameState {
  if (config.executionConfig && config.compiledEffects) throw new Error("Provide executionConfig or compiledEffects, not both");
  // 487.5 vs 489.5/489.4: setup differs by mode — Duel places 2 Battlefields in
  // the Battlefield Zone (one per player); FFA3/2v2 place 3 and add players.
  // Only Duel is modelled (GameState.players is a 2-tuple, GameConfig carries
  // deck1/deck2). Refuse anything else explicitly instead of silently running
  // two-player setup under a three-player label.
  if (config.mode !== "duel") {
    throw new UnsupportedRule("487.5", `mode "${String(config.mode)}" is not modelled; only "duel" is supported`);
  }
  // B3 — admission mode. Absent ⇒ relaxed when the synthetic-id env is set (test
  // model, unchanged), strict otherwise (production). `strict` ignores the env.
  const admission: AdmissionMode = config.admission ?? (allowsSyntheticEntityIds() ? "relaxed" : "strict");
  for (const deck of [config.deck1, config.deck2]) {
    for (const entityId of [...deckDefinitionEntityIds(deck), ...deck.battlefieldEntityIds]) {
      const contract = config.cardLookup.lookup(entityId)?.textContractStatus;
      if (contract) throw new UnsupportedCard(entityId, contract);
      const token = tokenDefinitionFor(entityId);
      if (token) throw new UnsupportedCard(token.entityId, token.deckLegality);
      const registration = getCardDefinition(entityId)?.registrationOnly;
      if (registration) throw new UnsupportedCard(entityId, registration.status);
    }
  }
  // B1 — 114 / 485.5 structural admission, strict only: every execution definition the
  // game needs must exist before anything is shuffled. Relaxed keeps its legacy checks.
  if (admission === "strict") {
    assertStrictDeckAdmission(config.deck1);
    assertStrictDeckAdmission(config.deck2);
  }
  // Validate registration before any shuffle (RADERRATA-20261009-04).
  validateNeekoLegendChoices(config.deck1, config.cardLookup);
  validateNeekoLegendChoices(config.deck2, config.cardLookup);
  // 142.4.c: the Elder damage ledger is switched on only when a card in either deck declares a lethal-damage override.
  const damageLedgerEnabled = deckDeclaresLethalOverride(config.deck1) || deckDeclaresLethalOverride(config.deck2);
  const trackAllUnitMoves = [config.deck1, config.deck2].some(deck => deck.mainDeckEntityIds.includes(SIRENS_SONG_ENTITY_ID));
  // F-B: the this-turn unit-death ledger is switched on only when a card in either deck reads it.
  // TURN-HISTORY: a card that reads any this-turn fact also switches the ledger on (unit deaths are its input).
  const turnLedgerReads = deckTurnLedgerReads([config.deck1, config.deck2]);
  const turnLedgerEnabled =
    deckReadsTurnLedger(config.deck1) || deckReadsTurnLedger(config.deck2) || turnLedgerReads.length > 0;
  const executionConfig = config.executionConfig
    ? restoreExecutionConfiguration(config.executionConfig)
    : createExecutionConfiguration(config.compiledEffects, new Set([config.deck1, config.deck2].flatMap(deckDefinitionEntityIds)));
  // 114: Create and shuffle decks
  const player0 = createPlayerState(0, config.deck1, rng, config.cardLookup, admission);
  const player1 = createPlayerState(1, config.deck2, rng, config.cardLookup, admission);
  if (turnLedgerReads.includes("powerSpent")) {
    for (const player of [player0, player1]) player.turnLedger = { powerSpent: 0 };
  }

  // 485.5: Select 1 of 3 battlefields per player // RULE-DELETED-IN-1.5: 待语义复核
  const bf0 = selectBattlefield(config.deck1, 0, rng, admission);
  const bf1 = selectBattlefield(config.deck2, 1, rng, admission);

  // 115: Determine first player (fair random method)
  const firstPlayerId = rng.nextInt(0, 1) as PlayerId;

  // 487.7: Second player channels an extra rune on their first Channel Phase
  const secondPlayerId = (1 - firstPlayerId) as PlayerId;
  if (secondPlayerId === 0) player0.hasExtraChannel = true;
  else player1.hasExtraChannel = true;

  const eventVocabularyVersion = config.eventVocabularyVersion ??
    (globalThis.process?.env?.RIFTBOUND_EVENT_VOCABULARY_VERSION === "1" ? 1 : 2);
  const state = lockExecutionConfiguration({
    executionConfig,
    players: [player0, player1],
    turnPlayerId: firstPlayerId,
    firstPlayerId,
    phase: "setup",
    turnCount: 0,
    battlefields: [bf0, bf1],
    chain: [],
    // 117: In turn order, first player mulligans first
    priorityHolderId: firstPlayerId,
    // Rule 343.2: no Showdown/Combat in progress → Neutral State.
    turnState: "neutral",
    // Rule 313.5: no player has Focus in a Neutral State.
    focusHolderId: null,
    // Rule 344: no Showdown is ongoing.
    activeShowdown: null,
    // Rule 339.1: no consecutive Priority passes recorded yet.
    chainPassSequence: [],
    // Rule 347.2.a: no consecutive Focus passes recorded yet.
    showdownPassSequence: [],
    // Monotonic finalization order counter (ChainItem.finalizedOrder).
    finalizationCounter: 0,
    // Monotonic chainItemId counter (stable unique ID per ChainItem occurrence).
    chainItemIdCounter: 0,
    // Audit log of ChainItem resolution outcomes (rule 425).
    chainResolutionRecords: [],
    // Typed machine-readable ChainItem lifecycle events (non-semantic audit).
    ruleEvents: [],
    ...(eventVocabularyVersion === 2 && { eventVocabularyVersion }),
    ...(config.recordEvents === false && { recordEvents: false }),
    // Triggered abilities awaiting the steps of Playing (rules 400/402.1):
    // deliberately NOT initialized. The field is created only when an ability
    // actually triggers, so a game that never triggers one serializes exactly
    // as it did before this system existed (golden replay hashes unchanged).
    // Deterministic resolution trace (rule 158.1) — part of the replay hash.
    resolutionTraces: [],
    isGameOver: false,
    winnerId: null,
    gameOverReason: null,
    totalActions: 0,
    maxActions: config.maxActions,
    versions: {
      rulesVersion: VERSIONS.RULES_VERSION,
      engineVersion: VERSIONS.ENGINE_VERSION,
      cardDataVersion: config.cardDataVersion ?? VERSIONS.CARD_DATA_VERSION,
    },
    seed: config.seed,
    ...(damageLedgerEnabled ? { damageLedgerActive: true as const } : {}),
    ...(trackAllUnitMoves && { trackAllUnitMoves: true as const }),
    ...(turnLedgerEnabled ? { turnLedgerActive: true as const } : {}),
    ...(turnLedgerReads.length > 0 ? { turnLedgerReads } : {}),
    // B3 — the admission mode is visible on the state (strict only; relaxed stays absent).
    ...(admission === "strict" ? { admission: "strict" as const } : {}),
  }, executionConfig);
  drawCardsForSetup(state, player0, 4);
  drawCardsForSetup(state, player1, 4);
  return state;
}

/**
 * Elder Dragon ledger setup (142.4.c): does any card this deck can put in play or in hand
 * declare `lethalDamageOverride`? Decided by the declaration, never by card name.
 */
function deckDeclaresLethalOverride(deck: DeckDefinition): boolean {
  const entityIds = [
    deck.legendEntityId,
    deck.championEntityId,
    ...deck.mainDeckEntityIds,
    ...deck.runeDeckEntityIds,
    ...(deck.neekoLegendEntityIds ?? []),
  ];
  return entityIds.some((eid) => getCardDefinition(eid)?.lethalDamageOverride === true);
}

/**
 * F-B: does any card in this deck read the this-turn unit-death ledger (turn-ledger.ts)?
 * The ledger is written only in such games, so every other game keeps its semantic hash.
 */
function deckDefinitionEntityIds(deck: DeckDefinition): string[] {
  return [
    deck.legendEntityId,
    deck.championEntityId,
    ...deck.mainDeckEntityIds,
    ...deck.runeDeckEntityIds,
    ...(deck.neekoLegendEntityIds ?? []),
  ];
}

function deckReadsTurnLedger(deck: DeckDefinition): boolean {
  return deckDefinitionEntityIds(deck).some((eid) => getCardDefinition(eid)?.entersReadyIf === "unit-died-this-turn");
}

/** TURN-HISTORY: the sorted, de-duplicated this-turn facts read by any card in either deck. */
function deckTurnLedgerReads(decks: readonly DeckDefinition[]): TurnLedgerFact[] {
  const facts = new Set<TurnLedgerFact>();
  for (const deck of decks) {
    for (const eid of [...deckDefinitionEntityIds(deck), ...deck.battlefieldEntityIds]) {
      const def = getCardDefinition(eid);
      if (def === undefined) continue;
      for (const fact of turnLedgerFactsOfDefinition(def)) facts.add(fact);
      for (const ability of activatedAbilitiesOf(eid)) if (ability.requiresTurnFact) facts.add(ability.requiresTurnFact);
    }
  }
  return [...facts].sort();
}

/**
 * B1 — strict (production) structural admission of ONE deck's execution definitions.
 * Structural only: no RNG, no game state. Fail-closed with UnsupportedCard.
 *  - the Legend must resolve to a Legend CardDefinition (not just a CardLookup type);
 *  - every main-deck entry must have a registered CardDefinition, checked one by one;
 *  - every Battlefield slot of the deck (not only the one the RNG later picks) must be a
 *    registered Battlefield CardDefinition.
 * Whether the deck as a whole is fully supported is decided by the product audit
 * (compiler `auditReadiness`), not here.
 */
function assertStrictDeckAdmission(deck: DeckDefinition): void {
  // The Legend's execution definition must exist (folded loser ids resolve through the alias table).
  // Its declared cardType is not used: some registered Legends declare "Other" (e.g. Annie Dark Child Starter).
  if (getCardDefinition(deck.legendEntityId) === undefined) {
    throw new UnsupportedCard(
      deck.legendEntityId,
      "Legend without a registered CardDefinition is not supported (strict admission)",
    );
  }
  for (const entityId of deck.mainDeckEntityIds) {
    if (getCardDefinition(entityId) === undefined) {
      throw new UnsupportedCard(
        entityId,
        "main-deck card without a registered CardDefinition is not supported (strict admission)",
      );
    }
  }
  if (!deck.mainDeckEntityIds.includes(deck.championEntityId)) {
    throw new UnsupportedCard(deck.championEntityId, "Chosen Champion must be separated from the main deck (103.3 / 112)");
  }
  for (const entityId of deck.battlefieldEntityIds) {
    if (getCardDefinition(entityId)?.cardType !== "Battlefield") {
      throw new UnsupportedCard(
        entityId,
        "Battlefield without a registered Battlefield CardDefinition is not supported (strict admission)",
      );
    }
  }
}

/**
 * P1 fail-closed Legend admission: a Legend with no registered definition is
 * refused at setup. Admitted when (1) the synthetic-id test escape is on,
 * (2) the lookup resolves it as a Legend, or (3) it is one of the 9 folded
 * loser ids whose winner is a registered Legend. Otherwise UnsupportedCard.
 */
function assertLegendAdmitted(entityId: string, lookup: CardLookup, admission: AdmissionMode): void {
  if (syntheticIdsAdmittedFor(admission)) return;
  if (lookup.lookup(entityId)?.type === "Legend") return;
  const alias = foldedAliasForLoserEntityId(entityId);
  if (alias !== undefined && lookup.lookup(alias.winnerEntityId)?.type === "Legend") return;
  throw new UnsupportedCard(
    entityId,
    "Legend without a registered CardDefinition is not supported (explicit, not silently vanilla)",
  );
}

/**
 * Build a player's initial state: create card instances, separate the
 * champion from the main deck, then shuffle both decks.
 *
 * Card instance IDs are assigned deterministically as `p{playerId}-{serial}`
 * where serial increments in creation order (legend → champion → main → runes).
 */
function createPlayerState(
  id: PlayerId,
  deck: DeckDefinition,
  rng: Rng,
  lookup: CardLookup,
  admission: AdmissionMode,
): PlayerState {
  let serial = 0;

  // `lookupEntityId` (default `entityId`) only selects which entry supplies CardInfo; the instance keeps `entityId`.
  const makeInstance = (entityId: string, zone: Zone, lookupEntityId: string = entityId): CardInstance => {
    const info: CardInfo | undefined = lookup.lookup(lookupEntityId);
    // 479.1.b.1: printed Tags are a trait of the card. Written ONLY for Units with a
    // non-empty printed list (key absent otherwise); read via cost-modification.ts::cardTagsOf.
    const printedTags = info?.type === "Unit" && info.tags !== undefined && info.tags.length > 0 ? [...info.tags] : undefined;
    return {
      instanceId: `p${id}-${serial++}`,
      entityId,
      ...(info?.textProfile && { textProfile: info.textProfile }),
      ownerId: id,
      controllerId: id,
      zone,
      exhausted: false,
      damage: 0,
      modifiers: [],
      buffs: 0,
      hidden: false,
      empowered: false,
      ...(empowerStackLimit(entityId) > 1 ? { empowerStacks: 0 } : {}),
      stunned: false,
      cardType: info?.type ?? "unknown",
      ...(info?.supertype && { supertype: info.supertype }),
      domains: info?.domains ?? [],
      energy: info?.energy ?? null,
      might: info?.might ?? null,
      power: info?.power ?? null,
      keywords: info?.keywords ?? [],
      ambushScope: info?.ambushScope,
      ...(printedTags !== undefined ? { tags: printedTags } : {}),
    };
  };

  // Legend → legendZone (always here)
  assertLegendAdmitted(deck.legendEntityId, lookup, admission);
  // CardInfo source must match the admission branch: a loser whose own lookup entry is a Legend is read directly;
  // only when it has none does a folded loser alias fall back to the winner's entry (same card). The instance and
  // deck.legendEntityId always keep the loser id, and no second definition is created.
  const directLegendInfo = lookup.lookup(deck.legendEntityId);
  const legendLookupId =
    directLegendInfo?.type === "Legend"
      ? deck.legendEntityId
      : foldedAliasForLoserEntityId(deck.legendEntityId)?.winnerEntityId ?? deck.legendEntityId;
  const legend = makeInstance(deck.legendEntityId, "legendZone", legendLookupId);

  // Champion → championZone (starts here, not in main deck)
  const champion = makeInstance(deck.championEntityId, "championZone");

  // Main deck: remove one champion entry (it's in championZone now)
  const mainEntries = [...deck.mainDeckEntityIds];
  const champIdx = mainEntries.indexOf(deck.championEntityId);
  if (champIdx >= 0) mainEntries.splice(champIdx, 1);

  let mainDeck = mainEntries.map((eid) => makeInstance(eid, "mainDeck"));
  mainDeck = rng.shuffle(mainDeck);

  // Rune deck
  let runeDeck = deck.runeDeckEntityIds.map((eid) => makeInstance(eid, "runeDeck"));
  runeDeck = rng.shuffle(runeDeck);

  // rad-167-167: persistent registered templates for every Neeko. Built after every
  // deck instance so existing instance ids are unchanged; absent without Neeko.
  const neekoLegendPool = deck.neekoLegendEntityIds?.map((eid) => makeInstance(eid, "legendZone"));

  // F1 — the sideboard. Materialised AFTER every other zone so existing instance
  // serials are unchanged, and it consumes NO RNG: it is never shuffled in and
  // never drawn. A declared-but-empty sideboard stays absent (no bytes added).
  const sideboardEntryIds = deck.sideboardEntityIds;
  const sideboard =
    sideboardEntryIds !== undefined && sideboardEntryIds.length > 0
      ? sideboardEntryIds.map((eid) => makeInstance(eid, "sideboard"))
      : undefined;

  return {
    id,
    legendEntityId: deck.legendEntityId,
    championEntityId: deck.championEntityId,
    points: 0,
    xp: 0,
    hand: [],
    mainDeck,
    runeDeck,
    trash: [],
    banishment: [],
    base: [],
    runeBoard: [],
    legendZone: legend,
    championZone: champion,
    scoredBattlefieldIndices: [],
    mulliganDone: false,
    hasExtraChannel: false,
    actionsThisTurn: 0,
    cardsPlayedThisTurn: [],
    energyPool: 0,
    powerPool: {},
    ...(neekoLegendPool !== undefined ? { neekoLegendPool } : {}),
    ...(sideboard !== undefined ? { sideboard } : {}),
  };
}

/**
 * Select 1 of the player's 3 battlefields at random.
 * The selected battlefield is placed in the Battlefield Zone (485.5). // RULE-DELETED-IN-1.5: 待语义复核
 */
function selectBattlefield(
  deck: DeckDefinition,
  index: 0 | 1,
  rng: Rng,
  admission: AdmissionMode,
): BattlefieldState {
  const selectedIdx = rng.nextInt(0, deck.battlefieldEntityIds.length - 1);
  const entityId = deck.battlefieldEntityIds[selectedIdx];
  if (entityId === undefined) {
    throw new Error(`Player ${index} has no battlefields to select`);
  }
  // P1 fail-closed: a Battlefield with no registered definition is refused at
  // setup, never carried into play as an inert board slot. Test escape as Units.
  if (!syntheticIdsAdmittedFor(admission) && getCardDefinition(entityId)?.cardType !== "Battlefield") {
    throw new UnsupportedCard(entityId, "Battlefield without a registered CardDefinition is not supported (explicit, not silently vanilla)");
  }
  return {
    cardEntityId: entityId,
    index,
    controllerId: null,
    units: [],
    contested: false,
    attackerId: null,
    defenderId: null,
  };
}

/**
 * Draw `count` cards from the top of the main deck into the hand.
 *
 * @internal This is a setup-only draw that does NOT handle Burn Out (rule
 * 431). It must NEVER be called for real game actions — use
 * `drawCards()` from effects.ts (which delegates to `drawWithBurnOut`)
 * for all rules-correct draws. This function exists only for initial
 * hand creation during `createGame` (rule 116: draw 4 cards) where
 * Burn Out cannot occur.
 *
 * Top of deck = last element of the array (we pop from the end).
 */
function drawCardsForSetup(state: GameState, player: PlayerState, count: number): void {
  for (let i = 0; i < count; i++) {
    const card = player.mainDeck.pop();
    if (!card) break; // deck empty — Burn Out handling deferred
    drawIntoHand(state, player.id, card, "setup");
  }
}

/**
 * Return the current game result (is it over, who won, why).
 */
export function getGameResult(state: GameState): GameResult {
  return {
    isOver: state.isGameOver,
    winnerId: state.winnerId,
    reason: state.gameOverReason,
  };
}
