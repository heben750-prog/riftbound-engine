export { mulberry32, canonicalHash, stableStringify, stateHash, replayStateHash, semanticStateHash, legacySemanticStateHashV1, replayArtifactHash, isRewindableRng } from "./rng.js";
export { preventDamageAmount } from "./prevent-damage.js";
export type { PreventDamageRecord } from "./prevent-damage.js";
export { addDamagePrevention, consumeDamagePreventions, expireDamagePreventions, removePreventionsForMissingUnits } from "./prevent-damage.js";
export type { DamagePrevention, ConsumedPreventionApplication } from "./prevent-damage.js";
export type { Rng, RewindableRng, RngState } from "./rng.js";
export { VERSIONS } from "./version.js";

export type { ObjectRef } from "./carddefs.js";
export type {
  PlayerId,
  Zone,
  Phase,
  CardInstance,
  BurnedCardEvent,
  BattlefieldState,
  ChainItem,
  ChainItemStatus,
  PendingInstructionCost,
  PendingHandChoice,
  PendingRevealPlay,
  ChooseRevealPlayAction,
  PendingDiscard,
  ChooseHandCardAction,
  ChooseDiscardCardAction,
  ChooseEffectCountAction,
  ChooseBuffUnitAction,
  PendingEffectCount,
  DeclineDiscardCostAction,
  ChainResolutionRecord,
  RuleEvent,
  RuleEventBase,
  TerminalReveal,
  PaidCost,
  PlayerState,
  VersionInfo,
  GameState,
  Action,
  GameEvent,
  GameResult,
  GameConfig,
  DeckDefinition,
  SideboardPoolSize,
  ActionResult,
  ValidationResult,
  PlayerObservation,
  LegendObservation,
  CardInfo,
  CardLookup,
  TemporaryModifier,
  ModifierDuration,
  DealAction,
  TriggerSourceZone,
  TriggerQueueEntry,
  ScoredEvent,
  DeathRecord,
  ExtraTriggerSourceSnapshot,
  BoardUnitLocationSnapshot,
  HandRevealRecord,
  InstructionOutcome,
  InstructionReport,
} from "./types.js";

export { createGame, getGameResult } from "./game.js";
export { isNeekoEntity, MAX_NEEKO_LEGENDS, NEEKO_ENTITY_ID } from "./neeko.js";
export { isAloneAtLocation, snapshotBoardUnits } from "./death-batch.js";
export { forcePlayUnitFromHand, forcedPlayRejection } from "./actions.js";
export { getLegalActions, getLegalActionsWithDiagnostics, type LegalActionDiagnostic, validateAction, applyAction, equipCostFor } from "./actions.js";
export {
  type AppliedMoveCost,
  appliedMoveCostFor,
  canPayAppliedMoveCost,
  moveTaxForCard,
  payAppliedMoveCost,
} from "./move-tax.js";
export {
  isClosedState,
  isShowdownState,
  isNeutralState,
  nextInTurnOrder,
  openShowdown,
  passFocus,
  closeShowdown,
  passPriority,
  resolveNewestFinalized,
  stateHashWithTraces,
} from "./timing.js";
export {
  registerCard,
  registerRadCard,
  registerBattlefieldCard,
  registerRuneCard,
  registryView,
  registryScopeOf,
  allEntityDefinitions,
  SYNTHETIC_ID_ENV,
  allowsSyntheticEntityIds,
  syntheticIdsAdmittedFor,
  getCardDefinition,
  hasCardDefinition,
  allCardDefinitions,
  printedOrCopiedCostOf,
  costOfObject,
  excessDamageAssignedAtLeast,
  battlefieldWasUncontrolled,
} from "./carddefs.js";
export type {
  RegistryScope,
  CardDefinition,
  AdditionalCostSpec,
  DeflectAuraSpec,
  LevelMightSpec,
  CostSpec,
  TargetSpec,
  InstructionCostSpec,
  ResolveContext,
  SpellTiming,
  GearDefinitionData,
  TriggeredAbilityDefinition,
  TriggerTargetSpec,
} from "./carddefs.js";
export {
  emitChainItemCreated,
  emitChainItemTargeted,
  emitChainItemCountered,
  emitChainItemResolved,
  emitChainItemFailed,
} from "./rule-events.js";
// Importing cards-real registers the real-card definitions as a side effect.
export {
  BellowsBreath,
  Discipline,
  PunchFirst,
  PrimalStrength,
  ProgressDay,
  EnGarde,
  Charm,
  Challenge,
  WindWall,
  Defy,
  Riposte,
  Repulse,
  DecreeOfInsight,
  GuardianAngel,
  SteraksGage,
  Svellsongur,
  BFSword,
  BootsOfSwiftness,
  ClothArmor,
  DoransBlade,
  DoransShield,
  LongSword,
  HextechGauntlets,
  ShenScourgeOfShadows,
  InviolusVox,
  Rebuke,
  Gust,
  MorbidReturn,
  Retreat,
  FactoryRecall,
  ZauniteBouncer,
  allowsTiming,
} from "./cards-real.js";
import "./cards-real.js";
import { registerRadCardDefinitions } from "./cards-rad.js";
export {
  radCardDefinitions,
  registerRadCardDefinitions,
  BANNER_OF_CONQUEST_ENTITY_ID,
  ExemplarOfDemacia,
  EXEMPLAR_OF_DEMACIA_ENTITY_ID,
} from "./cards-rad.js";
export { AllayEagerAdmirer, registerAllay } from "./cards-deflect.js";
export { PetriciteMonument, registerPetriciteMonument } from "./cards-temporary.js";
import "./cards-temporary.js";
export { VoraciousGromp, HeraldOfSpring, KhaZixEvolvingHunter, KHAZIX_EVOLVING_HUNTER_ENTITY_ID, KHAZIX_EVOLVING_HUNTER_SUPPORT_NOTE, registerHuntCards } from "./cards-hunt.js";
import "./cards-hunt.js";
export { TargonianVisionary, registerLevelCards } from "./cards-level.js";
import "./cards-level.js";
export { BlazingScorcher, registerAccelerateCards } from "./cards-accelerate.js";
import "./cards-accelerate.js";
export { FIORA_MIGHTY_KEYWORDS, FIORA_VICTORIOUS_ENTITY_ID, FioraVictorious, registerMightyCards } from "./cards-mighty.js";
import "./cards-mighty.js";
export { CLAIRVOYANCE_DRAW_COUNT, CLAIRVOYANCE_ENTITY_ID, CLAIRVOYANCE_PREDICT_COUNT, CLAIRVOYANCE_SUPPORT_NOTE, Clairvoyance } from "./cards-predict.js";
import "./cards-predict.js";
export { FLOW_CHAIN_MARKER, applyFlowDelayedBanish, applyFlowPlay, assertNotFlowResolutionBypass, flowCostOf, flowPlayCost, flowPlayPermission, getFlowPlayActions, hasFlowCost, isFlowChainItem, registerFlowCost, resolveFlowPlay, validateFlowPlay } from "./flow.js";
export type { FlowPlayAction, FlowPlayPermission, FlowResolveResult } from "./flow.js";
export { ONSLAUGHT_ENTITY_ID, ONSLAUGHT_FLOW_COST, Onslaught, registerFlowCards } from "./cards-flow.js";
import "./cards-flow.js";
export { DEFAULT_COPY_CHARACTERISTICS, applyCopyCharacteristics, applyCopySpec, copiedCharacteristicsOf, copiedTraitsOf, copyTraitsOf, expireCopyEffect, expireCopyEffectsAtEndOfTurn, getCopyEffect, getCopyEffects, isCopied, pruneCopyEffects, removeCopyEffectsForTarget } from "./copy.js";
export type { CopyDuration, CopyEffectRecord, CopySpec, CopySource, CopyTraits, CopyableCharacteristic } from "./copy.js";
export { HAND_ACCESS_RULES, canLookAtHand, closeAllDeckReveals, closeAllHandReveals, closeDeckReveal, isDeckRevealActive, revealedDecksView, closeHandChoiceReveal, closeHandReveal, handAccessRule, handChoiceCandidates, handChoiceSpecFor, handChoiceRevealId, isHandRevealActive, lookAtHand, lookHandAuditEntry, moveChosenCardTo, openHandChoiceReveal, openHandReveal, revealedHandsView } from "./look-hand.js";
export { UNIQUE_CARDS } from "./cards-unique.js";
export type { HandAccessKind, HandAccessRule, HandChoiceDestination, HandChoiceSpec, HandLookAuditEntry, HandRevealGrant, LookHandDenialReason, LookHandMode, LookHandResult, LookHandSource, OpenHandRevealOptions, VisibleHandCard } from "./look-hand.js";
export { ASHE_FOCUSED_ENTITY_ID, AsheFocused, INSIGHTFUL_INVESTIGATOR_ENTITY_ID, InsightfulInvestigator, registerAsheFocused, registerInsightfulInvestigator } from "./cards-look-hand.js";
export { MINDSPLITTER_ENTITY_ID, Mindsplitter, registerMindsplitter, SABOTAGE_COST, SABOTAGE_ENTITY_ID, Sabotage, recycleChosenHandCard, registerLookHandCards } from "./cards-look-hand.js";
// R57 WP-B — the last two printed hand-Reveal consumers (appended only).
export { BONE_SKEWER_COST, BONE_SKEWER_ENTITY_ID, BONE_SKEWER_HAND_CHOICE, BoneSkewer, SCUTTLE_CRAB_ENTITY_ID, ScuttleCrab, openScuttleCrabReveal, registerBoneSkewer, registerScuttleCrab, scuttleCrabRevealId, scuttleCrabFacedownGrantId } from "./cards-look-hand.js";
import "./cards-look-hand.js";
export { beginDiscard, beginDiscardCost, applyDiscardChoice, completeDiscardCost, declineDiscardCost, isPendingDiscardCost, validateDiscardChoice, DiscardPauseSignal, isDiscardPauseSignal } from "./discard.js";
export type { DiscardCostSpec } from "./discard.js";
export { ZED_FROM_THE_SHADOWS_DISCARD_COST, SHADOW_CLONE_TOKEN_ENTITY_ID, BrazenBuccaneer, ZedFromTheShadows, resolveZedDiscardCostBranch } from "./cards-discard-cost.js";
import "./cards-discard-cost.js";
// R47 — non-discard additional cost ("exhaust a friendly unit"). The
// candidate enumerator is aliased because activated.ts already exports an
// `exhaustUnitCandidates` with a different signature (exclude-the-source).
export {
  canPayExhaustUnit,
  exhaustUnitCandidates as additionalCostExhaustUnitCandidates,
  payExhaustUnit,
  resolveMeditationBranch,
} from "./additional-cost.js";
export type { ExhaustUnitCandidates } from "./additional-cost.js";
export { MEDITATION_COST, MEDITATION_ENTITY_ID, Meditation, registerAdditionalCostCards } from "./cards-additional-cost.js";
import "./cards-additional-cost.js";
// Round 50 WP-B — [Quick-Draw] (819) real consumers: Spinning Axe (fourth
// Quick-Draw Gear) and Jax Unmatched (static in-hand grant). Appended only.
export { JAX_UNMATCHED_ENTITY_ID, JaxUnmatched, SPINNING_AXE_ENTITY_ID, SpinningAxe, registerQuickDrawCards } from "./cards-quickdraw.js";
import "./cards-quickdraw.js";
export { canPayAdditionalEnergy, payAdditionalEnergy } from "./additional-cost.js";
export { GUST_MONK_COST, GUST_MONK_ENTITY_ID, GustMonk, FROSTCOAT_CUB_ENTITY_ID, FrostcoatCub } from "./cards-additional-cost.js";
// WP-A / 355.1 — the play-time choice window (Core Rules core-20261009).
export {
  closePlayTimeWindow,
  commitPlayTimeWindow,
  enumeratePlayTimeChoices,
  openPlayTimeWindow,
  playTimeChoiceIsPayable,
  playTimeWindowOpen,
} from "./play-time-window.js";
export type {
  PlayTimeChoiceOffer,
  PlayTimeDecision,
  PlayTimeWindowState,
} from "./play-time-window.js";
// B7-B / 832 — Show Off (Radiance; FAQ 2026-10-26). The spec/record/candidate
// primitives plus the single bridge into the play-time window above.
export {
  SHOW_OFF_KEYWORD,
  assertShowOffBindingSupported,
  assertShowOffSpecSupported,
  cloneShowOffRecord,
  commitShowOffAnswer,
  didShowOff,
  hasShowOff,
  selectShowOffSet,
  showOffCandidates,
  showOffChoice,
  showOffHasCandidates,
  showOffRecordsOf,
  showOffSurvivesZoneChange,
  shownMight,
  snapshotShownObject,
} from "./show-off.js";
export type {
  ShowOffCandidate,
  ShowOffCandidateOptions,
  ShowOffFailureReason,
} from "./show-off.js";
// WP-E / 355.7 — target kinds (object/player/zone) and Picks ≠ Chooses.
export {
  SELECTABLE_ZONES,
  checkSelectedId,
  deflectableTargetIds,
  enumerateNonObjectCandidates,
  isDeflectableSelection,
  isTargeting,
  normalizePick,
  parsePlayerTarget,
  parseZoneTarget,
  playerTargetId,
  selectionModeOf,
  targetKindOf,
  zoneTargetId,
} from "./target-selection.js";
export type {
  Pick,
  PlayerTarget,
  SelectableZone,
  SelectionCheck,
  SelectionMode,
  TargetKind,
  ZoneTarget,
} from "./target-selection.js";

// WP-M / rules 750–755 — making new choices for a chain item (remake).
export {
  REMAKE_CHOICE_KINDS,
  abandonRemake,
  assertRemakeDeclaration,
  beginRemake,
  checkRemakeAnswer,
  clearRemakeTargetEnumerator,
  enumerateRemakeChoices,
  makeNewChoicesInstruction,
  registerRemakeTargetEnumerator,
  registerChainItemTargetLegality,
  chainItemTargetsLegalForController,
  TARGETING_EFFECT_NOTE_PREFIX,
  remakeAllChoices,
  remakeIsLegal,
} from "./remake.js";
export type {
  RemakeApplyResult,
  RemakeEligibility,
  RemakeStartResult,
  RemakeTargetEnumerator,
  ChainItemTargetLegality,
} from "./remake.js";
export type { GainControlOfChainItemResult } from "./effects.js";
export { LUNAR_BOON_COST, LUNAR_BOON_ENTITY_ID, LunarBoon, registerDiscardCards } from "./cards-discard.js";
import "./cards-discard.js";
export { ambushBattlefieldPermission, ambushGrantsReaction, getAmbushReactionActions, getAmbushReactionCandidates, getAmbushReactionWindow, isAmbushUnit, revalidateAmbushTarget, settleAmbushReactionTiming, settleReactionWindowTiming, validateAmbushReactionTiming } from "./ambush.js";
export { getReactionUnitActions, isReactionUnit, settleReactionUnitBasePlay, validateReactionUnitTiming } from "./reaction-unit.js";
export type { ReactionUnitLocationPredicate } from "./reaction-unit.js";
export { getQuickDrawGearActions, isQuickDrawGear, quickDrawControlledUnits, validateQuickDrawAttachTarget, validateQuickDrawGearTiming } from "./quick-draw.js";
export { clearQuickDrawHandGrantors, isEquipmentGear, isQuickDrawHandGrantor, quickDrawGrantSource, quickDrawHandGrantSource, quickDrawKeywordCount, refreshQuickDrawGrants, refreshQuickDrawHandGrants, registerQuickDrawGrantor, registerQuickDrawHandGrantor } from "./quick-draw.js";
export {
  DesertsCall,
  FerrousForerunner,
  GOLD_TOKEN,
  GOLD_TOKEN_ABILITY_INDEX,
  GOLD_TOKEN_ADDED_POWER,
  GOLD_TOKEN_ADDED_POWER_DOMAIN,
  HonestBroker,
  MECH_TOKEN,
  SAND_SOLDIER_TOKEN,
  TreasureHunter,
  registerGoldTokenAbilities,
  registerTokenCards,
} from "./cards-token.js";
import "./cards-token.js";
export { VANGUARD_CAPTAIN_ENTITY_ID, UNDYING_LEGION_ENTITY_ID, VanguardCaptain, UndyingLegion, registerLegionCards } from "./cards-legion.js";
import "./cards-legion.js";
export { WatchfulSentry, deathknellAbility, registerDeathknellCards } from "./cards-deathknell.js";
import "./cards-deathknell.js";
// Sprite Fountain (unl-078-219) — [Temporary] gear; played → ready Sprite token;
// [Deathknell] repeats the play effect. Global registry side effect.
export { SpriteFountain, SPRITE_FOUNTAIN_ENTITY_ID, registerSpriteFountain } from "./cards-sprite-fountain.js";
import "./cards-sprite-fountain.js";

export {
  LUX_LADY_OF_LUMINOSITY_ENTITY_ID,
  LUX_LADY_OF_LUMINOSITY_STARTER_ENTITY_ID,
  LuxLadyOfLuminosity,
  LuxLadyOfLuminosityStarter,
  CHEMTECH_CASK_ENTITY_ID,
  ChemtechCask,
  FRESH_BEANS_ENTITY_ID,
  FreshBeans,
  RAVENBLOOM_PREFECT_ENTITY_ID,
  RavenbloomPrefect,
  registerR85Batch10Cards,
} from "./cards-r85-batch10.js";
import "./cards-r85-batch10.js";

export {
  MOURNFUL_SPIRIT_ENTITY_ID,
  MournfulSpirit,
  HUNTING_DOG_ENTITY_ID,
  HuntingDog,
  STRIGIAN_ORACLE_ENTITY_ID,
  StrigianOracle,
  ELNUK_HERD_ENTITY_ID,
  ElnukHerd,
  SUAVE_NEGOTIATOR_ENTITY_ID,
  SuaveNegotiator,
  FOR_DEMACIA_ENTITY_ID,
  ForDemacia,
  R85_BATCH10_RAD_DEFINITIONS,
} from "./cards-r85-batch10-a.js";

export {
  AN_OFFER_YOU_CANT_REFUSE_ENTITY_ID,
  AnOfferYouCantRefuse,
  AVALANCHE_ENTITY_ID,
  Avalanche,
  BURN_AWAY_ENTITY_ID,
  BurnAway,
  NTOFO_STRIKES_ENTITY_ID,
  NtofoStrikes,
  REALM_OF_DEATH_ENTITY_ID,
  RESOURCE_EXTRACTOR_ENTITY_ID,
  RIPTIDE_MAGE_ENTITY_ID,
  R85_BATCH11_RAD_DEFINITIONS,
  RealmOfDeath,
  ResourceExtractor,
  RiptideMage,
  SANCTUM_CONSERVATOR_ENTITY_ID,
  STAUNCH_SURVIVOR_ENTITY_ID,
  STALWART_GOATHERD_ENTITY_ID,
  SanctumConservator,
  StaunchSurvivor,
  StalwartGoatherd,
} from "./cards-r85-batch11.js";

export {
  NAZUMAN_NTOFO_ENTITY_ID,
  NazumanNtofo,
  SIREN_OF_THE_SHALLOWS_ENTITY_ID,
  SirenOfTheShallows,
  PROTECTORS_SHIELD_ENTITY_ID,
  ProtectorsShield,
  GUTTER_GUARDIAN_ENTITY_ID,
  GUTTER_GUARDIAN_SHOW_OFF_CHOICE_ID,
  GutterGuardian,
  ROUSING_DISPLAY_ENTITY_ID,
  ROUSING_DISPLAY_SHOW_OFF_CHOICE_ID,
  RousingDisplay,
  HIGH_NOTE_ENTITY_ID,
  HighNote,
  RAVING_WITNESS_ENTITY_ID,
  RavingWitness,
  STOIC_FERRYMAN_ENTITY_ID,
  StoicFerryman,
  IMPROVISED_PROJECTILE_ENTITY_ID,
  ImprovisedProjectile,
  TRIFARIAN_CAPTAIN_ENTITY_ID,
  TRIFARIAN_CAPTAIN_MAX_ENERGY,
  TRIFARIAN_CAPTAIN_MAX_POWER,
  TRIFARIAN_CAPTAIN_SPEC,
  TrifarianCaptain,
  R85_BATCH12_RAD_DEFINITIONS,
} from "./cards-r85-batch12.js";

export {
  MYSTERIOUS_CHRONOMANCER_ENTITY_ID,
  MYSTERIOUS_CHRONOMANCER_PREDICT_COUNT,
  MysteriousChronomancer,
  HUSH_ENTITY_ID,
  HUSH_MIN_POWER,
  Hush,
  CONSULT_THE_HEAVENS_ENTITY_ID,
  CONSULT_THE_HEAVENS_PREDICT_COUNT,
  CONSULT_THE_HEAVENS_SHIELD,
  ConsultTheHeavens,
  RAUCOUS_ANTHEM_ENTITY_ID,
  RAUCOUS_ANTHEM_MIGHT_BONUS,
  RaucousAnthem,
  RALLY_FOR_WAR_ENTITY_ID,
  RALLY_FOR_WAR_TOKEN_COUNT,
  RallyForWar,
  PILLAGED_ARMORY_ENTITY_ID,
  PillagedArmory,
  CONCERT_POSTER_ENTITY_ID,
  ConcertPoster,
  PRIMORDIAL_ROAR_ENTITY_ID,
  PRIMORDIAL_ROAR_SHOW_OFF_CHOICE_ID,
  PrimordialRoar,
  ARMORED_TUSKER_ENTITY_ID,
  ARMORED_TUSKER_SHIELD,
  ArmoredTusker,
  SATCHEL_CHARGE_ENTITY_ID,
  SatchelCharge,
  R85_BATCH13_RAD_DEFINITIONS,
} from "./cards-r85-batch13.js";

export {
  DEMACIAN_ILLUMINATORS_ENTITY_ID,
  DISPOSAL_EXPERT_ENTITY_ID,
  DUNE_DEVOURER_COST_REDUCTION,
  DUNE_DEVOURER_ENTITY_ID,
  DemacianIlluminators,
  DisposalExpert,
  DuneDevourer,
  EVELYNN_ENTITY_ID,
  EVELYNN_MIGHT_BONUS,
  EXPLOSIMIAN_BOMB_COUNT,
  EXPLOSIMIAN_ENTITY_ID,
  Evelynn,
  Explosimian,
  IRIDESCENT_AVIAN_ACTIVATION,
  IRIDESCENT_AVIAN_ALTERNATE_MIGHT,
  IRIDESCENT_AVIAN_ENTITY_ID,
  IridescentAvian,
  R85_BATCH14_RAD_DEFINITIONS,
  RUINED_MONASTERY_ENTITY_ID,
  RuinedMonastery,
  SETT_ENTITY_ID,
  SETT_MIGHT_PER_BUFFED_UNIT,
  SHIMMERING_SWIMMER_DAMAGE,
  SHIMMERING_SWIMMER_ENTITY_ID,
  Sett,
  ShimmeringSwimmer,
  THE_GOOD_STUFF_DRAW_COUNT,
  THE_GOOD_STUFF_ENTITY_ID,
  TheGoodStuff,
} from "./cards-r85-batch14.js";

export {
  AMATEUR_DEMOLITIONIST_BOMB_COUNT,
  AMATEUR_DEMOLITIONIST_ENTITY_ID,
  AmateurDemolitionist,
  BATTLEFIELD_ARMORER_ENTITY_ID,
  BattlefieldArmorer,
  DEMACIAN_STANDARD_ENTITY_ID,
  DEMACIAN_STANDARD_MIGHT_BONUS,
  DemacianStandard,
  INVIGORATING_BLOOM_ACTIVATION,
  INVIGORATING_BLOOM_ENTITY_ID,
  INVIGORATING_BLOOM_MIGHT_BONUS,
  InvigoratingBloom,
  JARVAN_IV_ENTITY_ID,
  JarvanIV,
  LINGERING_ANIMUS_ENTITY_ID,
  LingeringAnimus,
  MOMENTARY_COMPANION_ENTITY_ID,
  MomentaryCompanion,
  OVERLOADED_TRAVELER_ENTITY_ID,
  OVERLOADED_TRAVELER_MIGHT_BONUS,
  OverloadedTraveler,
  R85_BATCH15_RAD_DEFINITIONS,
  RECKLESS_INNOVATOR_ENTITY_ID,
  RECKLESS_INNOVATOR_MODES,
  RecklessInnovator,
  STEADFAST_OUTRIDER_ENTITY_ID,
  STEADFAST_OUTRIDER_MIGHT_BONUS,
  STEADFAST_OUTRIDER_OTHER_REQUIRED,
  SteadfastOutrider,
} from "./cards-r85-batch15.js";

export {
  ANGLER_WYRM_ACTIVATION,
  ANGLER_WYRM_ENTITY_ID,
  AnglerWyrm,
  BLACK_ROSE_SANCTUM_COST,
  BLACK_ROSE_SANCTUM_ENTITY_ID,
  BlackRoseSanctum,
  HEXPLOSIVE_MINFIELD_ENTITY_ID,
  HexplosiveMinefield,
  HUNTERS_CIRCLE_COST,
  HUNTERS_CIRCLE_ENERGY_REDUCTION,
  HUNTERS_CIRCLE_ENTITY_ID,
  HuntersCircle,
  MECHANICAL_BANDIT_ENTITY_ID,
  MechanicalBandit,
  mechanicalBanditRevealId,
  R85_BATCH16_RAD_DEFINITIONS,
  RAKELSTAKE_COST,
  RAKELSTAKE_ENTITY_ID,
  RIVEN_ENTITY_ID,
  RIVEN_MODES,
  Rakelstake,
  Riven,
  SERAPHINE_ENTITY_ID,
  SERAPHINE_RECRUIT_COUNT,
  Seraphine,
  TheWatersWage,
  WATERS_WAGE_ENTITY_ID,
  WATERS_WAGE_FACEDOWN_GOLD_COUNT,
  WATERS_WAGE_GOLD_COUNT,
  WATCHFUL_CURATOR_ENTITY_ID,
  WatchfulCurator,
} from "./cards-r85-batch16.js";
export { BOMB_TOKEN_ENTITY_ID, BOMB_DEATHKNELL_DAMAGE, registerBombTokenAbilities } from "./cards-bomb-token.js";
import "./cards-bomb-token.js";
export {
  registerActivatedAbilities,
  activatedAbilitiesOf,
  grantActivatedAbility,
  activatedAbilityAt,
  exhaustUnitCandidates,
  activationUseConditionError,
} from "./activated.js";
export type { ActivatedAbilitySpec, ActivatedAbilityContext, ActivatedTargetGroup } from "./activated.js";
export { activatedCostSpecHere } from "./primitives-prod-cm.js";
export { ownTrashSelector, trashSelector } from "./trash-target-selector.js";
export type { TrashSelector, TrashSelectorConfig } from "./trash-target-selector.js";

// R71 — 431.3 (旧 430.3) Add Reaction 支付窗口。
export {
  addReactionError,
  executeAddReaction,
  executeAddReactions,
  isAddReactionSpec,
} from "./add-reaction.js";
export type { AddReactionRequest } from "./types.js";

// R72 — 369–370 general replacement dispatcher.
export {
  dispatchProposedEventReplacement,
  dispatchReplacementEffects,
  dispatchTrashDestinationReplacement,
  isReplacementPendingFor,
  proposalAlreadyIntercepted,
  recordProposalInterception,
  registerReplacementEffect,
  resolveReplacementChoice,
  replacementEffects,
  resetReplacementEffectsForTests,
  trashDestinationEventFor,
} from "./replacement.js";
export type {
  KillEvent,
  PendingEvent,
  PendingEventCause,
  ProposedEvent,
  ReplacementEffect,
  TrashDestinationEvent,
} from "./replacement.js";
export {
  FORGOTTEN_SIGNPOST_ENTITY_ID,
  ForgottenSignpost,
  registerActivateCards,
  registerForgottenSignpostAbilities,
} from "./cards-activate.js";
import "./cards-activate.js";
export {
  EnthrallingProtector,
  registerBuffCards,
  registerEnthrallingProtectorAbilities,
  ENTHRALLING_PROTECTOR_ACTIVATE_XP,
  ENTHRALLING_PROTECTOR_HUNT,
} from "./cards-buff.js";
import "./cards-buff.js";
export {
  ACCELERATE_COSTS,
  isAccelerateCard,
  registerAccelerateCost,
  accelerateCostOf,
  type AccelerateCost,
} from "./accelerate.js";
export { SHADOW_ENTITY_ID, Shadow, registerShadowAbilities, registerActivatedExtraCards } from "./cards-activated-extra.js";
import "./cards-activated-extra.js";
export { JINX_REBEL_ENTITY_ID, JinxRebel, FIORA_WORTHY_ENTITY_ID, FioraWorthy, registerTriggeredCards } from "./cards-triggered.js";
import "./cards-triggered.js";
export { SONA_HARMONIOUS_ENTITY_ID, SonaHarmonious, registerEndTurnCards } from "./cards-endturn.js";
import "./cards-endturn.js";
export { GENTLE_GEMDRAGON_ENTITY_ID, GentleGemdragon, registerUpToNCards } from "./cards-up-to-n.js";
import "./cards-up-to-n.js";
export { beginUpToBuffSpend, beginUpToRunes, buffedFriendlyUnits, resumeEffectCount } from "./triggers.js";
export {
  MADULI_THE_GATEKEEPER_ENTITY_ID,
  MaduliTheGatekeeper,
  registerReadyCards,
} from "./cards-ready.js";
import "./cards-ready.js";
export { HornsOfTheDragon, registerTankCards } from "./cards-tank.js";
import "./cards-tank.js";
export {
  TANK_UNIT_ENTITY_IDS,
  IGNORE_TANK_ENTITY_IDS,
  isTankUnit,
  isTankDamageTarget,
  isIgnoreTankUnit,
  ignoresTankWhileAssigning,
  compareTankPriority,
  sortByTankPriority,
} from "./tank.js";
export {
  Block,
  BLOCK_ENTITY_ID,
  DuneSurfer,
  DUNE_SURFER_ENTITY_ID,
  VaultBreaker,
  VAULT_BREAKER_ENTITY_ID,
  registerCombatKeywordCards,
} from "./cards-combat-keywords.js";
import "./cards-combat-keywords.js";
export {
  canMoveBattlefieldToBattlefield,
  gankingBattlefieldDestinations,
} from "./ganking.js";
export { ChakramDancer, StalwartPoro, registerShieldCards } from "./cards-shield.js";
import "./cards-shield.js";
export {
  SHIELD_VALUES,
  shieldValue,
  shieldValueOf,
  isShieldUnit,
  registerShieldValue,
  isDefender,
  GEAR_SHIELD_VALUES,
  isShieldGear,
  registerGearShieldValue,
  shieldValueFromAttachedGear,
} from "./shield.js";
export { recycleCardsToDeckBottom, recycleCardsToOwnersDecks, recycleOne } from "./recycle.js";
export { EMPOWER_MIGHT_BONUS, isEmpowered, empowerUnit, disempowerUnit, disempowerSource } from "./empower.js";
export { empowerStackCount } from "./empower-stacks.js";
export {
  MournfulWitness,
  MOURNFUL_WITNESS_ENTITY_ID,
  empowerCombatEndParticipants,
  registerEmpowerCards,
} from "./cards-empower.js";
import "./cards-empower.js";
export { isMighty, mightyValue, MIGHTY_THRESHOLD } from "./mighty.js";
export { IMPLEMENTED_MECHANICS, UNSUPPORTED_MECHANICS, MECHANIC_SUPPORT_NOTES } from "./mechanics.js";
export { KiBarrier } from "./cards-prevent.js";
import "./cards-prevent.js";

// ─── Gear attach infrastructure (MVP slice — Guardian Angel) ──────────────
export {
  GUARDIAN_ANGEL_ENTITY_ID,
  findBoardCard,
  attachedGearOf,
  bearerOf,
  attachedGearMightBonus,
  friendlyGearCount,
  attachCardToUnit,
  detachCard,
  killGear,
  recallUnitToBase,
  recallGearToBase,
} from "./gear.js";
export { grantUnitType, revokeUnitType } from "./gear.js";
export { hasEffectiveType, isUnitInstance, unitBaseMight } from "./unit-type.js";
export type { GrantedCardType, UnitTypeView } from "./unit-type.js";

// ─── B7 — Radiance keyword primitives (830 Deploy / 831 Disarm) ───────────
export {
  DEPLOY_KEYWORD,
  DEPLOY_TRIGGER_KEYWORD,
  hasDeploy,
  isDeployGear,
  deployGearBaseBlocked,
  deployGearPlayableToBattlefield,
  isRecallExemptDeployGear,
  opponentHoldsHere,
  killDeployGear,
} from "./deploy.js";
export {
  DISARM_KEYWORD,
  DISARM_TRIGGER_KEYWORD,
  printedDisarmValue,
  disarmValue,
  hasDisarm,
  grantDisarm,
  disarmTargetsAt,
  resolveDisarmTrigger,
} from "./disarm.js";

// ─── Phase 2A.2: execution registry + AST interpreter ─────────────────────
export {
  registerExecutionEntry,
  executionEntriesFor,
  verifiedEntry,
  hasVerifiedExecution,
  hasFormalExecution,
  allExecutionEntries,
  resetExecutionRegistry,
  seedVerifiedHandlers,
} from "./execution-registry.js";
export type {
  ExecutionEntry,
  ExecutionMode,
  ExecutionValidationStatus,
  HandlerIdentityBinding,
} from "./execution-registry.js";

export {
  collectTriggeredAbilities,
  finalizeTrigger,
  autoFinalizeTriggers,
  runTriggerPass,
  checkAndFinalizeTriggers,
  triggerQueueOf,
  createReflexiveTrigger,
  recordTriggerPerformance,
  modeChosenThisTurn,
  recordModeChosen,
  clearTriggerPerformances,
  pendingTriggers,
  findBoardInstance,
  chainOpenedByTrigger,
  drainScoreTriggerEvents,
  triggerAbilitySpecForEntry,
  triggerBoardLocationsOf,
  assertTriggerTargetSpecsSupported,
  findInvalidTriggerTarget,
  UnsupportedTriggerCondition,
} from "./triggers.js";
export type { TriggerEvent, TriggerEventKind, PlayOriginZone } from "./triggers.js";
export { settleTriggeredAbilities } from "./timing.js";
export { executeCompiledEffect, executeClauses, leadingConditionScope, UnsupportedCompiledInstruction } from "./ast-interpreter.js";
export type { IRClause, IRCondition, ScopedInstruction } from "./ast-interpreter.js";
export {
  ZERO_CARD_DEPENDENCY,
  dependentKeywordStateOf,
  dependentKeywordDeclarationOf,
  registeredDependentKeywords,
} from "./keyword-state.js";
export type { KeywordActivation, DependentKeywordEntryRef } from "./keyword-state.js";
export {
  IR_SCHEMA_VERSION,
  bindTargetRef,
  createSlots,
  isValidSlotName,
} from "./compiled-ir.js";
export type {
  CompiledCardEffect,
  IRInstruction,
  IROp,
  IRPlayer,
  IRDuration,
  TargetRef,
  ScoreConditionIR,
} from "./compiled-ir.js";
export { evalScoreCondition, compileScoreCondition } from "./score-conditions.js";
export { TRAPPING_GROUNDS_ENTITY_ID, TrappingGrounds, GRAND_PLAZA_ENTITY_ID, TheGrandPlaza } from "./cards-r85-score-conditions.js";
export {
  createExecutionConfiguration,
  lockExecutionConfiguration,
  NON_SEMANTIC_DEFINITION_KEYS,
  restoreExecutionConfiguration,
  executionBindingFor,
  executionTablesUnverified,
  computeTableHashes,
  definitionHashOf,
  DECLARED_IMPLEMENTATION_VERSIONS,
} from "./compiled-execution.js";
export type {
  ExecutionConfiguration, ExecutionConfigurationV1, ExecutionConfigurationV2, ExecutionBinding, ExecutionTableHashes,
} from "./compiled-execution.js";
export { EXECUTION_TABLE_SOURCES, EXECUTION_TABLE_EXEMPTIONS } from "./execution-table-sources.js";
export type { ExecutionTableSource } from "./execution-table-sources.js";
// Hash contract 2026-11-17 layer 2: declared identity of the entities a game used (never a semantic-hash input).
export { collectUsedEntityIds, executionScopeId, executionScopeEntries } from "./execution-scope.js";
export type { ExecutionScopeEntry } from "./execution-scope.js";
// Diagnostic/report-only derived identity; never an execution selector.
export { diagnosticConfigId } from "./diagnostic-config-id.js";
export type { DiagnosticConfigInput } from "./diagnostic-config-id.js";
export { validateInstruction, validateCompiledEffect, asValidCompiledEffect } from "./instruction-validator.js";
export type { ValidationResult as CompiledValidationResult } from "./instruction-validator.js";
export { getObservation } from "./observation.js";
export { terminalFacedownReveals } from "./hidden.js";
export {
  processTurnStart,
  processEndTurn,
  resumeTurnStartIfSettled,
} from "./turn.js";
export { applyConquer, applyHold, drainScoredEvents, gainPoints, FORGOTTEN_MONUMENT_ENTITY_ID, scoringLockedHere } from "./scoring.js";
export {
  channelRunes,
  exhaustRuneForEnergy,
  recycleRuneForPower,
  getAvailableEnergy,
  getAvailablePower,
  payEnergy,
  payPower,
  clearRunePool,
  readyAllRunes,
} from "./resources.js";
export {
  deflectValueOf,
  deflectModifierValue,
  deflectValueWithAuras,
  deflectTaxForTargets,
  registerDeflectIgnoringCard,
  ignoresDeflect,
  canPayDeflect,
  payDeflect,
} from "./deflect.js";
export {
  triggerShowdown,
  resolveCombat,
  assignDamage,
  recordAttackerDesignations,
  backlineOrderChoiceNeeded,
  type CombatDamageAssignmentChoices,
} from "./combat.js";
export { stunUnit, isStunned } from "./stun.js";
// 174.2.b / 107.4.d.1 — created (non-Champion) legends in the Legend Zone.
export {
  createLegend,
  removeLegend,
  createdLegendsOf,
  createdLegendZoneOf,
  findLegend,
  isChampionLegend,
  legendsOf,
  type CreatedLegendExitZone,
} from "./legend.js";
// 107.4.d.1 — the single Legend-Zone container reader every surface shares.
export {
  legendZoneCardsOf,
  createdLegendsOfPlayer,
  findLegendZoneCard,
} from "./legend-zone.js";
export {
  TOKEN_SPECS,
  NON_UNIT_TOKEN_SPECS,
  TOKEN_CREATION_SPECS,
  createUnitToken,
  createGearToken,
  createToken,
  createTokens,
  isTokenEntity,
  isTemporaryToken,
  appendTokenDomains,
  removeTokenDomainAppend,
  TOKEN_APPENDABLE_DOMAINS,
  ceaseTokenOnBoard,
  ceaseTokensOutsideBoard,
  resolveTokenPrintedCost,
  resolveShadowCloneAttack,
} from "./tokens.js";
export type {
  UnitTokenSpec,
  NonUnitTokenSpec,
  TokenCreationSpec,
  TokenLocation,
  CreateUnitTokenOptions,
  CreateGearTokenOptions,
  CreateTokenOptions,
  CreateTokensOptions,
  TokenDomainAppendOptions,
} from "./tokens.js";
// B5a — control change of a non-token card Unit (182/183/188/458.1).
export { changeCardControl } from "./card-control.js";
export {
  delayedEffectCount,
  delayedEffectText,
  enqueueDelayedEffects,
  resolveDelayedEffect,
  scheduleDelayedEffect,
} from "./delayed-effect.js";
export type { DelayedEffectKind, DelayedEffectRecord, ScheduleDelayedEffectInput } from "./delayed-effect.js";
// Lotus L5 — Lotus Trap card (PARTIAL: [Hidden] mode unsupported).
export { LOTUS_TRAP_ENTITY_ID, LOTUS_TRAP_SUPPORT_NOTE, LotusTrap, registerLotusTrapCard } from "./cards-lotus-trap.js";
// Glowstone G2 — Glowstone card (Empower / Disempower-transfer / end-of-turn kill).
export { GLOWSTONE_ENTITY_ID, Glowstone, registerGlowstoneCard } from "./cards-glowstone.js";
export { DARIUS_HAND_OF_NOXUS_ENTITY_ID, SHEPHERDS_HEIRLOOM_ENTITY_ID, DariusHandOfNoxus, ShepherdsHeirloom, registerR85BatchA } from "./cards-r85-batch-a.js";
export { VOID_HATCHLING_ENTITY_ID, VOID_HATCHLING_REVEAL_CONSUMER_ID, VoidHatchling, registerR85BatchB2 } from "./cards-r85-batch-b2.js";
export { declarativeCard, declarativeModalCard, implicitTarget, resolveEffectSpec, resolveEffectSpecs, validateEffectSpecs, EFFECT_DESIGN_BACKLOG } from "./card-effects-spec.js";
export { declarativeSequenceCard } from "./sequence-execution.js";
export type { EffectSpec, EffectOp, EffectSite, ConditionSpec, DeclarativeMode } from "./card-effects-spec.js";
export type { ImplicitTargetKind } from "./carddefs.js";
export { SOULSPINNER_ENTITY_ID, INFERNA_ENTITY_ID, DRAMATIC_VISIONARY_ENTITY_ID, Soulspinner, Inferna, DramaticVisionary, R1_COMPLETION_DEFINITIONS, registerCompletionR1All } from "./cards-completion-r1.js";
export { ZHONYAS_HOURGLASS_ENTITY_ID, ZHONYAS_HOURGLASS_REPLACEMENT_ID, ZhonyasHourglass, registerR85BatchB1 } from "./cards-r85-batch-b1.js";
export { ASPIRANTS_CLIMB_ENTITY_ID, AspirantsClimb, registerR85BatchD } from "./cards-r85-batch-d.js";
export { MISS_FORTUNE_BUCCANEER_ENTITY_ID, MissFortuneBuccaneer, registerR85BatchE } from "./cards-r85-batch-e.js";
export { EZREAL_PRODIGAL_EXPLORER_ENTITY_ID, EzrealProdigalExplorer, registerR85BatchF } from "./cards-r85-batch-f.js";
export { TWISTED_FATE_GAMBLER_ENTITY_ID, TwistedFateGambler, registerR85BatchG } from "./cards-r85-batch-g.js";
export { THE_BALL_ENTITY_ID, TheBall, registerR85BatchH } from "./cards-r85-batch-h.js";
export { ENEMY_CHOICE_THRESHOLD, enemyChoicesThisTurn, recordEnemyChoice, recordRemadeEnemyChoice } from "./enemy-choice-tally.js";
export { VICTORY_SCORE,VICTORY_SCORE_MODIFIER_MAX, victoryScoreFor } from "./victory.js";
// Lotus L1 — damage modifier ledger (the Lotus Trap card writes it; see L5).
export {
  addDamageModifier,
  clearDamageModifiersForTurn,
  dropDamageModifiersForCard,
  damageModifiersForTarget,
} from "./damage-modifiers.js";
export type { DamageModifier, DamageOrderChoice, PendingDamageOrder, ChooseDamageOrderAction, ChooseCombatDamageOrderAction } from "./types.js";
// Lotus L3 — non-combat Prevent/Double order (pause by rollback + replay).
export {
  DAMAGE_ORDER_OPTIONS,
  DamageOrderPauseSignal,
  applyDamageOrderAnswer,
  dropDanglingDamageOrder,
  enumerateDamageOrderAnswers,
  validateDamageOrderAnswer,
} from "./damage-order.js";
export {
  HOSTILE_TAKEOVER_ENTITY_ID,
  HostileTakeover,
  registerM4DelayedControlCards,
} from "./cards-m4-delayed-control.js";
export { baseCardsControlledBy, baseUnitsControlledBy } from "./base-control.js";
export type { ChangeCardControlOptions } from "./card-control.js";
// B5b — Conscription (unl-140-219): optional 5 XP widens the target choice.
export { CONSCRIPTION_ENTITY_ID, CONSCRIPTION_XP_COST, CONSCRIPTION_MIGHT_LIMIT, Conscription } from "./cards-conscription.js";
import "./cards-conscription.js";
export {
  scheduleDelayedTokenAtEndOfTurn,
  resolveDelayedTokensAtEndOfTurn,
  delayedTokenEffectCount,
  pendingDelayedTokenBattlefield,
  validateDelayedTokenBattlefieldChoice,
  applyDelayedTokenBattlefieldChoice,
} from "./delayed-token.js";
export type {
  DelayedTokenAtEndOfTurn,
  ScheduleDelayedTokenOptions,
} from "./delayed-token.js";
export { buffUnit, hasBuff, spendBuff } from "./buffs.js";
export {
  S1_BUFFED_WHEN,
  S1_EMPOWERED_ANOTHER_WHEN,
  S1_EMPOWERED_WHEN,
  S1_STUN_INFLICTED_WHEN,
} from "./seam-events-s1.js";
export { empowerSource } from "./empower.js";
export { isHidden, hideCard, revealHidden, isHiddenTargetable, canBeChosenByOpponent, isFacedownCard, removeHiddenCardsNotSharingControl, hasHiddenKeyword, isHideableCard, canAffordHiddenCost, validateHideCard, isHiddenFromOpponent , hideSupport, isCardFacePrivateTo, observedEntityId, facedownCardsAt, facedownCapacity, changeFacedownCapacity, FACEDOWN_ENTITY_ID } from "./hidden.js";
export { playFromHiddenSupport, isPlayableFromHidden, validatePlayFromHidden, applyPlayFromHidden, type PlayFromHiddenRejection, type PlayFromHiddenSupport } from "./play-from-hidden.js";
export { playFromTrashSupport, isPlayableFromTrash, validatePlayFromTrash, applyPlayFromTrash, type PlayFromTrashRejection, type PlayFromTrashSupport } from "./play-from-trash.js";
export { assertPlayAllowed, cardPlayLockRejection, cardPlayLockedFor } from "./play-lock.js";
export { playFromZoneSupport, playFromZoneRejection, playUnitFromZone, findInPlayFromZoneSource, playFromZoneCostFor, type PlayFromZoneOptions, type PlayFromZoneDestination, type PlayFromZoneSource, type PlayFromZoneRejection, type PlayFromZoneSupport } from "./play-from-zone.js";
export { banishedRevealPlayError } from "./play-instruction.js";
export { OWN_DECK_REVEAL_PLAY_NOTE } from "./cards-reksai-void-burrower.js";
export {
  openFacedownViewGrant,
  closeFacedownViewGrant,
  clearFacedownViewGrants,
  hasFacedownViewGrant,
  canLookAtFacedownCard,
  observableEntityId,
  FacedownViewError,
  type FacedownViewGrant,
  type OpenFacedownViewOptions,
} from "./facedown-view.js";
export {
  predict,
  predictLookedIds,
  validatePredictChoice,
  submitPredictChoiceToState,
  consumePredictChoiceFromState,
  purgeStalePredictChoice,
  appendPredictRecord,
  PREDICT_RECORD_LIMIT,
  type PredictChoice,
  type PredictResult,
  type ValidatedPredict,
} from "./predict.js";
export { validateInvariants, assertInvariants } from "./invariants.js";
export type { InvariantViolation } from "./invariants.js";
export {
  UnsupportedRule,
  UnsupportedCard,
  drawCardsEffect,
  drawCards,
  moveUnitEffect,
  moveCardToZone,
  trashTopOfDeck,  removeFromBattlefield,
  modifyMightEffect,
  modifyMight,
  assignBaseMight,
  effectiveMight,
  markDamage,
  clearMarkedDamage,
  isLethal,
  damageLedgerActive,
  lethalOverrideControllers,
  elderOverrideAppliesTo,
  printedAssaultValue,
  assaultValue,
  isAttacker,
  grantAssault,
  grantAssaultEqualToShield,
  grantDeflect,
  modifyDeflect,
  expireModifiers,
  resolveInstructions,
  ignored,
  negated,
  mistargeted,
  replaced,
  skipped,
  impossible,
  discardEffectOutcome,
  moveUnitByEffect,
  swapUnitLocations,
  fight,
  dealDamage,
  dealDamageEffect,
  grantShield,
  grantKeyword,
  revokeGrantedKeyword,
  hasGrantedKeyword,
  keywordCharacteristic,
  hasKeyword,
  hasGanking,
  GANKING_BATTLEFIELD_ENTITY_IDS,
  healEffect,
  killUnitEffect,
  destroyUnitEffect,
  killBoardCard,
  payInstructionCost,
  instructionCostCandidates,
  canPayInstructionCostWith,  addEnergyEffect,
  addPowerEffect,
  recycleEffect,
  searchMainDeck,
  shuffleMainDeck,
  exhaustEffect,
  readyUnit,
  readyEffect,
  addXpEffect,
  counterChainItem,
  gainControlOfChainItem,
  chainItemControlTransferError,
  findChainItem,
  markChainItemFailed,
  applyCopiedCharacteristics,
} from "./effects.js";
export { markExhausted, BECAME_EXHAUSTED_WHEN } from "./became-exhausted.js";
export {
  markReady,
  markStunned,
  BECAME_READY_WHEN,
  BECAME_STUNNED_WHEN,
} from "./became-ready-stunned.js";
export type { Instruction, MovementContext, DealAction as DealActionEffect, DeathCause, DeathOutcome, InstructionCostPayment, InstructionTargetLedger } from "./effects.js";
export {
  treatTarget,
  markTargetIgnored,
  survivingTargets,
  targetRestrictionViolation,
  imposeTargetRestriction,
  clearTargetRestriction,
} from "./effects.js";
export {
  permanentMightBonus,
  permanentMightAurasFor,
  registerPermanentMightAura,
} from "./permanent-modifier.js";
export type { PermanentMightAura, PermanentMightScope } from "./permanent-modifier.js";
export { negativeMightPenalty, registerNegativeMightModifier } from "./negative-modifier.js";
export type { NegativeMightModifier } from "./negative-modifier.js";
export { NEGATIVE_MODIFIER_CONSUMERS } from "./cards-negative-modifier.js";
export {
  GAREN_COMMANDER_ENTITY_ID,
  GarenCommander,
  TRUSTY_RAMHOUND_ENTITY_ID,
  TrustyRamhound,
  registerPermanentModifierCards,
} from "./cards-permanent-modifier.js";
import "./cards-permanent-modifier.js";
import "./cards-family-static-might.js";
export {
  countWhere,
  countBattlefieldsControlledBy,
  countUnitsAtBattlefield,
  countUnitsOnBoard,
  countCardsInTrash,
  resolveForEach,
} from "./counts.js";
export type { ForEachSpec } from "./counts.js";
export { WIND_AND_GHOSTS_ENTITY_ID, WindAndGhosts, registerBanishCards } from "./cards-banish.js";
import "./cards-banish.js";
// Round 51 WP-B — [Vision] (817.1.b) real consumers (appended only).
export {
  DIVINING_SHELLS_ENTITY_ID,
  DiviningShells,
  MYSTIC_PORO_ENTITY_ID,
  MysticPoro,
  VISION_CONSUMERS,
  VISION_PREDICT_COUNT,
  VISION_SOURCE_ENTITY_ID,
  registerVisionCards,
  resolveVisionPredict,
  submitVisionPredictChoice,
  visionAbility,
} from "./cards-vision.js";
export type { VisionConsumerRecord } from "./cards-vision.js";
import "./cards-vision.js";
// Round 52 WP-B — `look-deck` (look at the top N, take 0..N, place the rest;
// appended only). Distinct from Predict: no predictRecords, take/reorder.
export {
  DOUBLE_TROUBLE_ENTITY_ID,
  DOUBLE_TROUBLE_LOOK_COUNT,
  DOUBLE_TROUBLE_SPEC,
  DoubleTrouble,
  FATE_WEAVER_ENTITY_ID,
  FATE_WEAVER_LOOK_COUNT,
  FATE_WEAVER_SPEC,
  FateWeaver,
  LOOK_DECK_CONSUMERS,
  LOOK_DECK_SOURCE_ENTITY_ID,
  STACKED_DECK_ENTITY_ID,
  STACKED_DECK_SPEC,
  StackedDeck,
  fateWeaverAbility,
  lookDeck,
  lookDeckIds,
  registerLookDeckCards,
  openTriggeredLookDeckWindow,
  resolveLookDeckFor,
  submitLookDeckChoice,
  validateLookDeckChoice,
} from "./cards-look-deck.js";
export type {
  LookDeckChoice,
  LookDeckConsumerRecord,
  LookDeckConsumerStatus,
  LookDeckPlan,
  LookDeckRestDestination,
  LookDeckResult,
  LookDeckSpec,
} from "./cards-look-deck.js";
import "./cards-look-deck.js";

// Round 52 WP-D — Daisy!'s dynamic friendly-tag Energy reduction (appended only).
export { Daisy, registerCostModificationCards } from "./cards-cost-modification.js";
import "./cards-cost-modification.js";
export { DAISY_ENTITY_ID, costReductionFor, costReductionForComponent } from "./cost-modification.js";

export { battlefieldsControlledBy, controlsAnyBattlefield, opponentControlsAnyBattlefield, controlsBattlefieldWithExactly } from "./battlefield-control.js";
export { vayneEntersReady, keeperOfLawDiscountApplies } from "./cards-battlefield-control.js";
export { entersReadyConditionMet } from "./battlefield-control.js";
export {
  applyBattlefieldReplace,
  applyBattlefieldSwapBack,
  isBattlefieldTokenEntityId,
  liveReplacedHistory,
  validateBattlefieldReplace,
  validateBattlefieldSwapBack,
} from "./battlefield-replace.js";
export type { ReplaceBattlefieldAction, SwapBackBattlefieldAction } from "./types.js";
export { VayneHunter, KeeperOfLaw, VAYNE_HUNTER_ENTITY_ID, KEEPER_OF_LAW_ENTITY_ID, registerBattlefieldControlCards } from "./cards-battlefield-control.js";

// Round 54 WP-C — Legion's per-turn play ledger.
export { legionConditionMet, markCardPlayed, resetPlayedThisTurn } from "./legion.js";

// Round 55 WP-B — `deck-manipulation` (top/bottom Main Deck order; appended only).
export {
  DECK_MANIPULATION_SOURCE_ENTITY_ID,
  findCardInAnyZone,
  placeCardOnDeck,
  placeOneOnMainDeck,
  reorderTopOfDeck,
  openDeckPlacementChoice,
  submitDeckPlacementChoice,
  topOfDeckIds,
} from "./deck-manipulation.js";
export type { DeckPlacement } from "./deck-manipulation.js";
export { handSelector } from "./hand-selector.js";
export {
  KEEPER_VERDICT_ENTITY_ID,
  KeepersVerdict,
  registerDeckManipulationCards,
  resolveKeepersVerdict,
} from "./cards-deck-manipulation.js";
import "./cards-deck-manipulation.js";

// Round 56 — real consumer of the `kill-unit` additional cost (appended only).
export { CRUEL_PATRON_ENTITY_ID, CruelPatron, registerCruelPatron } from "./cards-cruel-patron.js";
import "./cards-cruel-patron.js";

// Round 58 WP-B — [Burn N] primitive + real consumer (appended only).
export { burnCards } from "./burn.js";
export {
  KENNEN_BURN_COUNT,
  KENNEN_CONQUER_FLOW_SUPPORT_NOTE,
  KENNEN_STORM_OF_SHURIKEN_ENTITY_ID,
  KENNEN_STORM_OF_SHURIKEN_PRINTING_ID,
  KennenStormOfShuriken,
  registerBurnCards,
} from "./cards-burn.js";
import "./cards-burn.js";
import "./cards-backline.js";
import "./cards-albus-ferros.js";
import "./cards-mirror-image.js";
import "./cards-keeper-of-masks.js";
import "./cards-shady-spectacles.js";
export { APPLIED_RESEARCHERS_ENTITY_ID, AppliedResearchers, empowerCostAbility } from "./cards-empower-cost.js";
import "./cards-empower-cost.js";
export { ALBUS_FERROS_ENTITY_ID, AlbusFerros } from "./cards-albus-ferros.js";


import { registerR77Units } from "./cards-r77-units.js";
import { registerR77Spells } from "./cards-r77-spells.js";
import { registerR77Gear } from "./cards-r77-gear.js";
export { registerR77Units, R77_UNIT_ENTITY_IDS } from "./cards-r77-units.js";


registerR77Units();
registerR77Spells();
registerR77Gear();


import { registerR78Tokens } from "./cards-r78-tokens.js";
import { registerR78GlobalBuffs } from "./cards-r78-global-buffs.js";
import { registerR78Kill } from "./cards-r78-kill.js";
import { registerR78ActivatedAdd } from "./cards-r78-activated-add.js";
registerR78Tokens();
registerR78GlobalBuffs();
registerR78Kill();
registerR78ActivatedAdd();

// R79 — four engine unlocks (each its own module; no import-time side effects).
import { registerR79Scope } from "./cards-r79-scope.js";
import { registerR79XCost } from "./cards-r79-x-cost.js";
export { registerR79Scope } from "./cards-r79-scope.js";
export { registerR79XCost } from "./cards-r79-x-cost.js";
import { applyGearEntryState, gearEntryStateFor } from "./gear-entry.js";
export { applyGearEntryState, gearEntryStateFor } from "./gear-entry.js";
registerR79Scope();
registerR79XCost();
export type { HideSupport, HideRejection } from "./hidden.js";


import { registerR80Scope } from "./cards-r80-scope.js";
import { registerR80XCost } from "./cards-r80-xcost.js";
import { registerR80Misc } from "./cards-r80-misc.js";
export { registerR80Scope } from "./cards-r80-scope.js";
export { registerR80XCost } from "./cards-r80-xcost.js";
export { registerR80Misc } from "./cards-r80-misc.js";
registerR80Scope();
registerR80XCost();
registerR80Misc();


import { registerR81Units } from "./cards-r81-units.js";
import { registerR81Spells } from "./cards-r81-spells.js";
export { registerR81Units } from "./cards-r81-units.js";
export { registerR81Spells } from "./cards-r81-spells.js";
registerR81Units();
registerR81Spells();


import { registerR82Units } from "./cards-r82-units.js";
import { registerR82Spells } from "./cards-r82-spells.js";
import { registerR82Activated } from "./cards-r82-activated.js";
export { registerR82Units } from "./cards-r82-units.js";
export { registerR82Spells } from "./cards-r82-spells.js";
export { registerR82Activated } from "./cards-r82-activated.js";
registerR82Units();
registerR82Spells();
registerR82Activated();

// R86 combat target slice — Last Stand (target-selection) + Nidalee Cat Form (combatWon trigger).
import { registerCombatTargetSliceCards } from "./cards-combat-target-slice.js";
export { registerCombatTargetSliceCards } from "./cards-combat-target-slice.js";
registerCombatTargetSliceCards();

// R85 legend-unit-activated — Lee Sin Blind Monk (Legend) + Dragonsoul Sage (Unit) activated abilities.
import { registerR85LegendUnitActivated } from "./cards-r85-legend-unit-activated.js";
export { registerR85LegendUnitActivated } from "./cards-r85-legend-unit-activated.js";
registerR85LegendUnitActivated();

// Legend registration channel — simple Legends (Viktor, Miss Fortune).
import { registerLegendSimple } from "./cards-legend-simple.js";
export { registerLegendSimple } from "./cards-legend-simple.js";
registerLegendSimple();

// Azir batch — Azir, Emperor of the Sands (sfd-197-221): Sand Soldier Legend ability,
// Equipment-played gate, "Your Sand Soldiers have [Weaponmaster]" tag-scoped grant.
import { registerAzirEmperorOfTheSands } from "./cards-azir-emperor.js";
export { registerAzirEmperorOfTheSands, equipmentPlayedThisTurn, azirWeaponmasterAppliesTo } from "./cards-azir-emperor.js";
registerAzirEmperorOfTheSands();
import { registerAzirBatchCards } from "./cards-azir-batch.js";
export { registerAzirBatchCards, AzirSovereign, AZIR_SOVEREIGN_ENTITY_ID } from "./cards-azir-batch.js";
registerAzirBatchCards();

// Sett batch 1 — Call to Glory (ogn-207-298): spend-a-buff additional cost that waives the base cost.
// The module registers itself at load (like cards-look-deck.ts); this import makes the load explicit.
export { CallToGlory, CALL_TO_GLORY_ENTITY_ID, registerCallToGlory } from "./cards-call-to-glory.js";
import "./cards-call-to-glory.js";

// SETT-2 — Graves - Blasting Through (rad-085-167) + Sett - The Boss (ogn-269-298): the optional would-die replacement.
export { GRAVES_BLASTING_THROUGH, SettTheBoss, SETT_THE_BOSS_ENTITY_ID, GRAVES_BLASTING_THROUGH_ENTITY_ID, registerSettBatch2 } from "./cards-sett-batch2.js";

// LEGEND-3 — Irelia - Blade Dancer (sfd-195-221): Conquer half only (Choose half is a declared gap).
export { IreliaBladeDancer, IRELIA_BLADE_DANCER_ENTITY_ID, registerLegendBatch3 } from "./cards-legend-batch3.js";
export { YasuoUnforgiven, YASUO_UNFORGIVEN_ENTITY_ID, yasuoUnforgivenMoveAbility, registerLegendBatch5 } from "./cards-legend-batch5.js";
// Blast Cone (unl-133-219) — Gear: "When you play this, you may move an enemy unit." + "When you move an enemy unit, you may exhaust this to [Stun] it."
export { BlastCone, BLAST_CONE_ENTITY_ID, registerBlastCone } from "./cards-blast-cone.js";
export { HexplosivesExpert, HEXPLOSIVES_EXPERT_ENTITY_ID, hexplosivesExpertPlayBombAbility, registerLegendBatch14 } from "./cards-legend-batch14.js";
export { KennenHeartOfTheTempest, KENNEN_HEART_OF_THE_TEMPEST_ENTITY_ID, KENNEN_HEART_OF_THE_TEMPEST_ASSAULT, playedFromOutsideHandByController, registerLegendBatch16 } from "./cards-legend-batch16.js";
export { JhinVirtuoso, JHIN_VIRTUOSO_ENTITY_ID, JHIN_VIRTUOSO_BANISH_ENERGY, JHIN_VIRTUOSO_BANISH_TARGET, JHIN_VIRTUOSO_CHANNEL, jhinBanishedWith, registerLegendJhinVirtuoso } from "./cards-legend-jhin-virtuoso.js";
export { RenektonButcherOfTheSands, RENEKTON_BUTCHER_OF_THE_SANDS_ENTITY_ID, RENEKTON_BUTCHER_ADD_AMOUNT, RENEKTON_BUTCHER_POWER_COST, registerLegendBatch17 } from "./cards-legend-batch17.js";
export { StarryEyedSongstress, SONGSTRESS_LEGEND_ENTITY_ID, registerLegendBatch23 } from "./cards-legend-batch23.js";
export { goldAddEnergyBonusFor } from "./cards-token.js";
export { JaxGrandmasterAtArms, JAX_GRANDMASTER_AT_ARMS_ENTITY_ID, RenataGlascChemBaroness, RENATA_GLASC_CHEM_BARONESS_ENTITY_ID, RENATA_GOLD_ADD_BONUS_ENERGY, registerLegendBatch24 } from "./cards-legend-batch24.js";
export { MasterYiWujuMaster, MASTER_YI_WUJU_MASTER_ENTITY_ID, MASTER_YI_MIGHT_MIN_XP, MASTER_YI_ENTER_READY_MIN_XP, registerLegendBatch25 } from "./cards-legend-batch25.js";
// RUMBLE-1 — Rumble - Scrapper (sfd-089-221): tag-scoped "Your Mechs have +1 [M]" + "When I hold" Mech token.
export { RumbleScrapper, RUMBLE_SCRAPPER_ENTITY_ID, RUMBLE_SCRAPPER_MECH_TAG, RUMBLE_SCRAPPER_MIGHT_BONUS, RUMBLE_SCRAPPER_MECH_TOKEN, registerRumbleScrapper } from "./cards-rumble-scrapper.js";
export { SONGSTRESS_UNIT_COUNT, SONGSTRESS_ENERGY_REDUCTION } from "./additional-cost.js";
export { TeemoSwiftScout, TEEMO_SWIFT_SCOUT_ENTITY_ID, TEEMO_UNIT_NAME_PREFIX, teemoSwiftScoutReturnAbility, registerLegendTeemo } from "./cards-legend-teemo.js";
export { NasusCuratorOfTheSands, NASUS_CURATOR_OF_THE_SANDS_ENTITY_ID, NASUS_ENERGY_THRESHOLD, NASUS_READY_RUNES_MAX, SivirBattleMistress, SIVIR_BATTLE_MISTRESS_ENTITY_ID, SIVIR_GOLD_TOKEN_COUNT, registerLegendBatch19 } from "./cards-legend-batch19.js";
export { PrideOfNazumah, PRIDE_OF_NAZUMAH_ENTITY_ID, BoyWhoShatteredTime, BOY_WHO_SHATTERED_TIME_ENTITY_ID, PRIDE_ENERGY_COST, BOY_NEXT_UNIT_ENERGY_REDUCTION, BOY_NEXT_UNIT_RAINBOW_REDUCTION, BOY_EMPOWER_ENERGY_COST, registerLegendBatch21 } from "./cards-legend-batch21.js";
export { ACTIVATION_PAID_TRIGGER_WHEN, RUNE_RECYCLED_TRIGGER_WHEN, hasWhenConsumer, snapshotRuneBoardsForRecycle, pushRuneRecycledEvents, pushActivationPaidEvent } from "./triggers.js";
export { AhriNineTailedFox, AHRI_NINE_TAILED_FOX_ENTITY_ID, AHRI_NINE_TAILED_FOX_MIGHT_REDUCTION, registerLegendAhri } from "./cards-legend-ahri.js";
export {
  DravenGloriousExecutioner,
  DRAVEN_GLORIOUS_EXECUTIONER_ENTITY_ID,
  KhaZixVoidreaver,
  KHAZIX_VOIDREAVER_ENTITY_ID,
  KHAZIX_VOIDREAVER_BUFF_ABILITY,
  KHAZIX_VOIDREAVER_MOVE_ABILITY,
  registerLegendBatch7,
} from "./cards-legend-batch7.js";
export { ViPiltoverEnforcer, VI_PILTOVER_ENFORCER_ENTITY_ID, PykeBloodharborRipper, PYKE_BLOODHARBOR_RIPPER_ENTITY_ID, pykeBloodharborRipperActivated, registerLegendBatch9 } from "./cards-legend-batch9.js";
export { FioraGrandDuelist, FIORA_GRAND_DUELIST_ENTITY_ID, registerLegendBatch13 } from "./cards-legend-batch13.js";
export { AgonysEmbrace, AGONY_EMBRACE_ENTITY_ID, registerLegendBatch12 } from "./cards-legend-batch12.js";
import "./cards-sett-batch2.js";


import { registerR83Units } from "./cards-r83-units.js";
import { registerR83Spells } from "./cards-r83-spells.js";
import { registerR83Activated } from "./cards-r83-activated.js";
export { registerR83Units } from "./cards-r83-units.js";
export { registerR83Spells } from "./cards-r83-spells.js";
export { registerR83Activated } from "./cards-r83-activated.js";
registerR83Units();
registerR83Spells();
registerR83Activated();

// Deadly Flourish (unl-073-219) — Spell: 3 to an enemy unit + "when it dies this turn" Gold token (death-watch.ts).
import { registerDeadlyFlourish } from "./cards-deadly-flourish.js";
export { DEADLY_FLOURISH_ENTITY_ID, DeadlyFlourish, registerDeadlyFlourish } from "./cards-deadly-flourish.js";
registerDeadlyFlourish();

// BATCH-3 — Annie - Fiery (Unit) and Void Gate (Battlefield): Bonus Damage grants.
import { registerBatch3BonusDamage } from "./cards-batch3-bonus-damage.js";
export {
  ANNIE_FIERY_ENTITY_ID,
  VOID_GATE_ENTITY_ID,
  AnnieFiery,
  VoidGate,
  registerBatch3BonusDamage,
} from "./cards-batch3-bonus-damage.js";
registerBatch3BonusDamage();


import { registerR83ccscopea } from "./cards-r83ccscopea.js";
import { registerR83ccscopeb } from "./cards-r83ccscopeb.js";
export { registerR83ccscopea } from "./cards-r83ccscopea.js";
export { registerR83ccscopeb } from "./cards-r83ccscopeb.js";
registerR83ccscopea();
registerR83ccscopeb();

// R84 — Smite (unl-007-219): Action spell + "banish instead of dying this
// turn" Replacement Effect. Registered explicitly (no import-time effects).
import { registerSmite, SMITE_BANISH_REPLACEMENT_ID, SMITE_ENTITY_ID, Smite } from "./smite.js";
export { registerSmite, SMITE_BANISH_REPLACEMENT_ID, SMITE_ENTITY_ID, Smite } from "./smite.js";
registerSmite();

// (ogn-055-298) + Crimson Pigeons (unl-154-219). Registered explicitly (no
// import-time effects).
import { registerR85CombatScope } from "./cards-r85-combat-scope.js";
// Kennen, Keeper of Balance (ven-135-166) — both clauses (merged, INTEGRATE-BB4):
//  - ATTACK-DECLARATION: "When you play me or I attack, you may pay [2] to [Stun] a unit."
//  - COND-STATIC: derived "+2 [M] while a stunned enemy unit is here".
import { registerKennenKeeperOfBalance } from "./cards-kennen-keeper.js";
export {
  registerKennenKeeperOfBalance,
  KENNEN_KEEPER_OF_BALANCE_ENTITY_ID,
  KENNEN_KEEPER_STUNNED_ENEMY_AMOUNT,
  KENNEN_KEEPER_OF_BALANCE_AURAS,
  KennenKeeperOfBalance,
} from "./cards-kennen-keeper.js";
export { stunnedEnemyUnitHere } from "./permanent-modifier.js";
export {
  registerR85CombatScope,
  R85_COMBAT_SCOPE_ENTITY_IDS,
  WIELDER_OF_WATER_ENTITY_ID,
  WIELDER_OF_WATER_AURA_AMOUNT,
  WIELDER_OF_WATER_AURAS,
  WielderOfWater,
  CRIMSON_PIGEONS_ENTITY_ID,
  CRIMSON_PIGEONS_AURA_AMOUNT,
  CRIMSON_PIGEONS_AURAS,
  CrimsonPigeons,
  MASTER_YI_MEDITATIVE_ENTITY_ID,
  MASTER_YI_MEDITATIVE_AURA_AMOUNT,
  MASTER_YI_MEDITATIVE_MIN_CONTROLLER_RUNES,
  MASTER_YI_MEDITATIVE_AURAS,
  MasterYiMeditative,
} from "./cards-r85-combat-scope.js";
registerR85CombatScope();
registerKennenKeeperOfBalance();
// WP-J / rule 358.5 — payment rollback (derivative-effect rollback BLOCKED: no stable effect-event id)
export { beginPaymentRollback, restorePayment, snapshotPayment } from "./rollback.js";
export type { PaymentRollbackHandle, PaymentSnapshot } from "./rollback.js";
// R85 — Unyielding Spirit (ogn-145-298): [Reaction] "Prevent all spell and
// ability damage this turn." Prevention source-type filtering (438.1.b).
import { registerR85PreventCards } from "./cards-r85-prevent.js";
export {
  registerR85PreventCards,
  UNYIELDING_SPIRIT_ENTITY_ID,
  UnyieldingSpirit,
} from "./cards-r85-prevent.js";
export type { DamageSourceType } from "./prevent-damage.js";
registerR85PreventCards();
// R85 — Apprentice Smith (sfd-041-221): the first PRODUCTION consumer of the
// deck-Reveal slice (`openDeckReveal` / `revealedDecksView`).
import { registerMoveRevealCards } from "./cards-move-reveal.js";
export {
  APPRENTICE_SMITH_ENTITY_ID,
  ApprenticeSmith,
  apprenticeSmithRevealId,
  registerMoveRevealCards,
  resolveApprenticeSmithMove,
} from "./cards-move-reveal.js";
registerMoveRevealCards();

// R85 — Covert Informant (ven-057-166): the second production consumer of the
// 827 Empower [Cost] ACTIVATED keyword, plus its `[Empowered][>] When I move,
// draw 1.` clause (828.1.b) gated on the live Empowered status.
import { registerEmpowerVendettaCards } from "./cards-empower-vendetta.js";
export {
  COVERT_INFORMANT_EMPOWER_ENERGY,
  COVERT_INFORMANT_ENTITY_ID,
  COVERT_INFORMANT_MOVE_DRAW,
  CovertInformant,
  registerEmpowerVendettaCards,
} from "./cards-empower-vendetta.js";
registerEmpowerVendettaCards();

// JAYCE-R2 — Jayce, Defender of Tomorrow (Legend, ven-149-166): Empower Cost +
// "[1], [Exhaust]: Ready a gear." + "[Empowered][>] [1], [Exhaust]: Ready 2 gear."
// (gear target group, countMin/countMax; Empowered gate via extraUseCondition).
import { registerJayceDefenderOfTomorrow } from "./cards-jayce-defender-of-tomorrow.js";
export {
  JAYCE_DEFENDER_OF_TOMORROW_ENTITY_ID,
  JayceDefenderOfTomorrow,
  registerJayceDefenderOfTomorrow,
} from "./cards-jayce-defender-of-tomorrow.js";
registerJayceDefenderOfTomorrow();

// AKALI-2 — Akali, Rogue Assassin (Legend, ven-139-166): Empower Cost + "[Action][>] [Exhaust]:
// move a friendly unit in a showdown to base; if Empowered, ready it." (Action timing: actionTimed;
// showdown-unit target: filter "in-showdown"; "If it's your turn" is resolution-time, 135.2.b.5).
import { registerAkaliRogueAssassin } from "./cards-akali-rogue-assassin.js";
export {
  AKALI_ROGUE_ASSASSIN_ENTITY_ID,
  AkaliRogueAssassin,
  registerAkaliRogueAssassin,
} from "./cards-akali-rogue-assassin.js";
registerAkaliRogueAssassin();

// AKALI-2 — Blitzcrank - Impassive (Unit, ogn-067-298 / opp-067-298): "When you play me to a
// battlefield, you may move an enemy unit to here." + "When I hold, return me to my owner's hand."
// ([Tank] is a printed keyword, tank.ts).
import { registerBlitzcrankImpassive } from "./cards-blitzcrank-impassive.js";
export {
  BLITZCRANK_IMPASSIVE_ENTITY_ID,
  BlitzcrankImpassive,
  registerBlitzcrankImpassive,
} from "./cards-blitzcrank-impassive.js";
registerBlitzcrankImpassive();

// AKALI-3 — Tomb-Raider Barbara (Unit, ven-037-166): "When you play me, if you control 7 or more runes,
// choose an enemy gear. If it's [Empowered], disempower it. Otherwise, kill it." (gear target: cardTypes
// ["Gear"]; Empowered read live at resolution; kill via the single killGear path).
import { registerTombRaiderBarbara } from "./cards-tomb-raider-barbara.js";
export {
  TOMB_RAIDER_BARBARA_ENTITY_ID,
  TombRaiderBarbara,
  registerTombRaiderBarbara,
} from "./cards-tomb-raider-barbara.js";
registerTombRaiderBarbara();

// R85 — Endless Riches (ven-022-166): Gear whose Play Effect banishes hand +
// trash then burns 7, plus the FIRST production `trash-destination` consumer
// (367/369/370): while it is on the Board its controller's cards that would go
// to trash from anywhere but the Main Deck are banished instead. Registered
// explicitly (no import-time effects).
import { registerEndlessRiches } from "./cards-endless-riches.js";
export {
  registerEndlessRiches,
  registerEndlessRichesReplacement,
  endlessRichesOnBoard,
  ENDLESS_RICHES_ENTITY_ID,
  ENDLESS_RICHES_PRINTING_ID,
  ENDLESS_RICHES_BURN_COUNT,
  ENDLESS_RICHES_REPLACEMENT_ID,
  EndlessRiches,
} from "./cards-endless-riches.js";
registerEndlessRiches();
// B1a — static Battlefield batch (Kinkou Temple / Windswept Hillock /
// Trifarian War Camp; Black Flame Altar BLOCKED). Registered in the separate
// `battlefieldRegistry`, so `allCardDefinitions()` (947/288 baseline) is
// unchanged. See cards-b1a-static-battlefields.ts.
import {
  KINKOU_TEMPLE_ENTITY_ID,
  WINDSWEPT_HILLOCK_ENTITY_ID,
  TRIFARIAN_WAR_CAMP_ENTITY_ID,
  BLACK_FLAME_ALTAR_ENTITY_ID,
  KinkouTemple,
  WindsweptHillock,
  TrifarianWarCamp,
  registerB1aStaticBattlefields,
} from "./cards-b1a-static-battlefields.js";
export {
  KINKOU_TEMPLE_ENTITY_ID,
  WINDSWEPT_HILLOCK_ENTITY_ID,
  TRIFARIAN_WAR_CAMP_ENTITY_ID,
  BLACK_FLAME_ALTAR_ENTITY_ID,
  KinkouTemple,
  WindsweptHillock,
  TrifarianWarCamp,
  registerB1aStaticBattlefields,
} from "./cards-b1a-static-battlefields.js";
registerB1aStaticBattlefields();
// IVERN-2 — Ivern - Green Father (Legend, unl-195-219: conquer/hold → exhaust me → replace the scored battlefield
// with a Brush token) and the Brush Battlefield token (187.8: +1 [M] to Bird/Cat/Dog/Poro/Ivern units here; score →
// swap back). See cards-ivern-brush.ts. Brush lives in `battlefieldRegistry`; Ivern in the global registry.
export {
  IVERN_GREEN_FATHER_ENTITY_ID,
  BRUSH_ENTITY_ID,
  BRUSH_BUFFED_TAGS,
  BRUSH_MIGHT_BONUS,
  IvernGreenFather,
  BrushBattlefieldToken,
  registerIvernBrush,
} from "./cards-ivern-brush.js";
// Ornn's Forge (sfd-213-221) — Battlefield carrier + controller-scoped first-Gear
// discount (cost-modification.ts). Registered in `battlefieldRegistry`.
export {
  ORNNS_FORGE_ENTITY_ID,
  OrnnsForge,
  registerUnblockOrnnsForge,
} from "./cards-unblock-ornns-forge.js";
// Dragon Roost (ven-157-166) — PARTIAL static Battlefield. Registered in the
// separate `battlefieldRegistry`, so `allCardDefinitions()` is unchanged. The
// paid Dragon permission is read live by actions.ts::canPlayUnitToBattlefield.
// See cards-dragon-roost.ts.
export {
  DRAGON_ROOST_ENTITY_ID,
  DragonRoost,
  registerDragonRoost,
} from "./cards-dragon-roost.js";
// core-20261009 · ogn-290-298 — The Arena's Greatest (first Beginning Phase, per player, gains 1 point).
// Registered in the separate `battlefieldRegistry`; see cards-arenas-greatest.ts.
export {
  ARENAS_GREATEST_ENTITY_ID,
  ARENAS_GREATEST_POINTS,
  ArenasGreatest,
  registerArenasGreatest,
} from "./cards-arenas-greatest.js";
// B1b — first triggered-Battlefield batch (Grove / Navori / Altar / Zaun /
// Seat of Power). Registered in the separate `battlefieldRegistry`, so
// `allCardDefinitions()` is unchanged. See cards-b1b-first-batch.ts.
import {
  GROVE_OF_THE_GOD_WILLOW_ENTITY_ID,
  NAVORI_FIGHTING_PIT_ENTITY_ID,
  ALTAR_TO_UNITY_ENTITY_ID,
  ZAUN_WARRENS_ENTITY_ID,
  SEAT_OF_POWER_ENTITY_ID,
  GroveOfTheGodWillow,
  NavoriFightingPit,
  AltarToUnity,
  ZaunWarrens,
  SeatOfPower,
  registerB1bFirstBatch,
} from "./cards-b1b-first-batch.js";
export {
  GROVE_OF_THE_GOD_WILLOW_ENTITY_ID,
  NAVORI_FIGHTING_PIT_ENTITY_ID,
  ALTAR_TO_UNITY_ENTITY_ID,
  ZAUN_WARRENS_ENTITY_ID,
  SEAT_OF_POWER_ENTITY_ID,
  GroveOfTheGodWillow,
  NavoriFightingPit,
  AltarToUnity,
  ZaunWarrens,
  SeatOfPower,
  registerB1bFirstBatch,
} from "./cards-b1b-first-batch.js";
registerB1bFirstBatch();
// BATTLEFIELD-FAMILY-1 — Targon's Peak (delayed ready-runes at end of turn) + Abandoned Hall (spellPlayed
// routed to the player who played the spell). See cards-battlefield-family1.ts. Registered from cards-real.ts.
export {
  TARGONS_PEAK_ENTITY_ID,
  TargonsPeak,
  TARGONS_PEAK_RUNES,
  ABANDONED_HALL_ENTITY_ID,
  AbandonedHall,
  ABANDONED_HALL_MIGHT_BONUS,
  registerBattlefieldFamily1Definitions,
} from "./cards-battlefield-family1.js";
// B4 — "When you defend here" Battlefields (Fortified Position / Reaver's Row;
// Durand Memorial is RAD-only, registered by registerRadCardDefinitions).
// Battlefield-domain only: `allCardDefinitions()` is unchanged.
import {
  FORTIFIED_POSITION_ENTITY_ID,
  REAVERS_ROW_ENTITY_ID,
  DURAND_MEMORIAL_ENTITY_ID,
  FortifiedPosition,
  ReaversRow,
  DURAND_MEMORIAL_CARD,
  RAVENBLOOM_CONSERVATORY_ENTITY_ID,
  RavenbloomConservatory,
  registerB4DefendBattlefields,
} from "./cards-b4-defend-battlefields.js";
export {
  FORTIFIED_POSITION_ENTITY_ID,
  REAVERS_ROW_ENTITY_ID,
  DURAND_MEMORIAL_ENTITY_ID,
  FortifiedPosition,
  ReaversRow,
  DURAND_MEMORIAL_CARD,
  RAVENBLOOM_CONSERVATORY_ENTITY_ID,
  RavenbloomConservatory,
  registerB4DefendBattlefields,
} from "./cards-b4-defend-battlefields.js";
registerB4DefendBattlefields();
// unl-215-219 — Star Spring (first play per turn per player: move another unit
// here to base). Standard printing; battlefield scope. See cards-star-spring.ts.
import { registerStarSpring } from "./cards-star-spring.js";
export { STAR_SPRING_ENTITY_ID, StarSpring, registerStarSpring } from "./cards-star-spring.js";
registerStarSpring();// B1b — second triggered-Battlefield batch (Cosmic Vista / Protective Sands /
// Power Nexus / Minefield / Shadow Temple; none BLOCKED). Four are registered in
// the separate `battlefieldRegistry`; Cosmic Vista (RAD printing) is registered
// only by `registerRadCardDefinitions()` (RAD opt-in). So `allCardDefinitions()`
// is unchanged. See cards-b1b-second-batch.ts.
import {
  COSMIC_VISTA_ENTITY_ID,
  PROTECTIVE_SANDS_ENTITY_ID,
  POWER_NEXUS_ENTITY_ID,
  MINEFIELD_ENTITY_ID,
  SHADOW_TEMPLE_ENTITY_ID,
  CosmicVista,
  ProtectiveSands,
  PowerNexus,
  Minefield,
  ShadowTemple,
  registerB1bSecondBatch,
} from "./cards-b1b-second-batch.js";
export {
  COSMIC_VISTA_ENTITY_ID,
  PROTECTIVE_SANDS_ENTITY_ID,
  POWER_NEXUS_ENTITY_ID,
  MINEFIELD_ENTITY_ID,
  SHADOW_TEMPLE_ENTITY_ID,
  CosmicVista,
  ProtectiveSands,
  PowerNexus,
  Minefield,
  ShadowTemple,
  registerB1bSecondBatch,
} from "./cards-b1b-second-batch.js";
registerB1bSecondBatch();
// B1b — third triggered-Battlefield batch (Treasure Hoard, Sunken Temple, Vaults of Helia).
import {
  TREASURE_HOARD_ENTITY_ID,
  SUNKEN_TEMPLE_ENTITY_ID,
  HALL_OF_LEGENDS_ENTITY_ID,
  VAULTS_OF_HELIA_ENTITY_ID,
  TreasureHoard,
  SunkenTemple,
  registerB1bThirdBatch,
} from "./cards-b1b-third-batch.js";
export {
  TREASURE_HOARD_ENTITY_ID,
  SUNKEN_TEMPLE_ENTITY_ID,
  HALL_OF_LEGENDS_ENTITY_ID,
  VAULTS_OF_HELIA_ENTITY_ID,
  TreasureHoard,
  SunkenTemple,
  registerB1bThirdBatch,
} from "./cards-b1b-third-batch.js";
registerB1bThirdBatch();
// B3a — static-keyword Unit batch (Mega Mech / Sunlit Guardian / Zephyr Sage /
// Mutated Mouser / Towering Combatant). These are playable Units, so they enter
// the GLOBAL registry (`registerCard`) — unlike B1a/B1b Battlefields — and
// `allCardDefinitions()` grows by 5. The four printed [Shield] values are
// registered via shield.ts::registerShieldValue; the three [Tank] entities are
// already in tank.ts::TANK_UNIT_ENTITY_IDS (not re-added). See
// cards-b3a-static-units.ts.
import {
  MEGA_MECH_ENTITY_ID,
  SUNLIT_GUARDIAN_ENTITY_ID,
  ZEPHYR_SAGE_ENTITY_ID,
  MUTATED_MOUSER_ENTITY_ID,
  TOWERING_COMBATANT_ENTITY_ID,
  MegaMech,
  SunlitGuardian,
  ZephyrSage,
  MutatedMouser,
  ToweringCombatant,
  registerB3aStaticUnits,
} from "./cards-b3a-static-units.js";
export {
  MEGA_MECH_ENTITY_ID,
  SUNLIT_GUARDIAN_ENTITY_ID,
  ZEPHYR_SAGE_ENTITY_ID,
  MUTATED_MOUSER_ENTITY_ID,
  TOWERING_COMBATANT_ENTITY_ID,
  MegaMech,
  SunlitGuardian,
  ZephyrSage,
  MutatedMouser,
  ToweringCombatant,
  registerB3aStaticUnits,
} from "./cards-b3a-static-units.js";
registerB3aStaticUnits();
// B3b — simple-trigger Unit batch ("When you play me" ETB). Two cards
// implemented on existing primitives (choice-free `played` trigger + read
// condition + draw/buff): Patched Porobot (gear-count → draw) and Poro Herder
// (control-a-Poro → buff self + draw). Playable Units → GLOBAL registry, so
// `allCardDefinitions()` grows by 2. The other three requested cards
// (Bewitching Spirit / Buhru Captain) need a trigger CHOICE
// surface the engine lacks (player target / modal / variable-count targeting)
// and are BLOCKED — see cards-b3b-trigger-units.ts and the report.
import {
  PATCHED_POROBOT_ENTITY_ID,
  PORO_HERDER_ENTITY_ID,
  PatchedPorobot,
  PoroHerder,
  registerB3bTriggerUnits,
} from "./cards-b3b-trigger-units.js";
export {
  PATCHED_POROBOT_ENTITY_ID,
  PORO_HERDER_ENTITY_ID,
  PatchedPorobot,
  PoroHerder,
  registerB3bTriggerUnits,
} from "./cards-b3b-trigger-units.js";
registerB3bTriggerUnits();
// B3c — trigger Unit batch. Three cards implemented on existing primitives
// (Cithria of Cloudfield "play another unit → buff me" via `unitPlayed`+buff;
// Starhound "play me → return a Bird/Cat/Dog/Poro from trash" via `played`+
// trash target+return-to-hand; Yeti Brawler "conquer + ≥3 excess → two Gold
// gear tokens" via `conquered`+excess condition+token-create). Playable Units →
// GLOBAL registry, so `allCardDefinitions()` grows by 3. The other two
// (Mask Mother "when you discard me" trash-active trigger; Ravenbloom Prefect
// "opponent plays a gear → may banish self to banish it" gear-played event)
// are BLOCKED — see cards-b3c-trigger-units.ts and the report.
import {
  CITHRIA_OF_CLOUDFIELD_ENTITY_ID,
  STARHOUND_ENTITY_ID,
  YETI_BRAWLER_ENTITY_ID,
  CithriaOfCloudfield,
  Starhound,
  YetiBrawler,
  registerB3cTriggerUnits,
} from "./cards-b3c-trigger-units.js";
export {
  CITHRIA_OF_CLOUDFIELD_ENTITY_ID,
  STARHOUND_ENTITY_ID,
  YETI_BRAWLER_ENTITY_ID,
  CithriaOfCloudfield,
  Starhound,
  YetiBrawler,
  registerB3cTriggerUnits,
} from "./cards-b3c-trigger-units.js";
registerB3cTriggerUnits();
// B3d — Gap Scan recommendation batch (10 implementable Units/Gear incl. Kai Sa
// Survivor + 1 BLOCKED Crackshot Corsair). Playable cards → GLOBAL registry, so
// `allCardDefinitions()` grows by 10. The BLOCKED card is deliberately NOT
// registered (reported).
import {
  ARENA_KINGPIN_ENTITY_ID,
  HEART_OF_DARK_ICE_ENTITY_ID,
  KAI_SA_SURVIVOR_ENTITY_ID,
  LEGION_REARGUARD_ENTITY_ID,
  PAKAA_CUB_ENTITY_ID,
  SHARKLING_ENTITY_ID,
  SPECTRAL_CENTAUR_ENTITY_ID,
  TEEMO_SCOUT_ENTITY_ID,
  THE_SYREN_ENTITY_ID,
  VICIOUS_SNAPJAWS_ENTITY_ID,
  B3D_SCAN_BATCH_ENTITY_IDS,
  ArenaKingpin,
  HeartOfDarkIce,
  KaiSaSurvivor,
  LegionRearguard,
  PakaaCub,
  Sharkling,
  SpectralCentaur,
  TeemoScout,
  TheSyren,
  ViciousSnapjaws,
  registerB3dScanBatch,
} from "./cards-b3d-scan-batch.js";
export {
  ARENA_KINGPIN_ENTITY_ID,
  HEART_OF_DARK_ICE_ENTITY_ID,
  KAI_SA_SURVIVOR_ENTITY_ID,
  LEGION_REARGUARD_ENTITY_ID,
  PAKAA_CUB_ENTITY_ID,
  SHARKLING_ENTITY_ID,
  SPECTRAL_CENTAUR_ENTITY_ID,
  TEEMO_SCOUT_ENTITY_ID,
  THE_SYREN_ENTITY_ID,
  VICIOUS_SNAPJAWS_ENTITY_ID,
  B3D_SCAN_BATCH_ENTITY_IDS,
  ArenaKingpin,
  HeartOfDarkIce,
  KaiSaSurvivor,
  LegionRearguard,
  PakaaCub,
  Sharkling,
  SpectralCentaur,
  TeemoScout,
  TheSyren,
  ViciousSnapjaws,
  registerB3dScanBatch,
} from "./cards-b3d-scan-batch.js";
registerB3dScanBatch();
// Trigger "up to N" batch — Kinkou Monk ("When you play me, buff up to two
// other friendly units"): the first variable-count trigger target shape
// (one group, countMin 0, countMax 2). Playable Unit → GLOBAL registry.
export {
  KINKOU_MONK_ENTITY_ID,
  KinkouMonk,
  registerTriggerUpToNUnits,
} from "./cards-trigger-up-to-n.js";
import { registerTriggerUpToNUnits } from "./cards-trigger-up-to-n.js";
registerTriggerUpToNUnits();
export {
  BUHRU_CAPTAIN_ENTITY_ID,
  BUHRU_CAPTAIN_MODES,
  BuhruCaptain,
  registerTriggerModalUnits,
} from "./cards-trigger-modal.js";
import { registerTriggerModalUnits } from "./cards-trigger-modal.js";
registerTriggerModalUnits();
export {
  BEWITCHING_SPIRIT_ENTITY_ID,
  BewitchingSpirit,
  registerTriggerPlayerTargetUnits,
} from "./cards-trigger-player-target.js";
import { registerTriggerPlayerTargetUnits } from "./cards-trigger-player-target.js";
registerTriggerPlayerTargetUnits();
// Base 358.5 — transactional finalization (entry state is the snapshot)
export { applyActionTransactional } from "./transaction.js";
export type { TransactionalActionResult } from "./transaction.js";
export {
  opponentOf,
  opponentMoveCandidates,
  opponentMoveDestinationFor,
  offerOpponentMoveForSource,
  enumerateOpponentMoveChoices,
  canOfferOpponentMove,
  validateOpponentMoveChoice,
  applyOpponentMoveChoice,
  beginOpponentMove,
  validateOpponentMoveAnswer,
  applyOpponentMoveAnswer,
} from "./opponent-move.js";
export type { OpponentMoveChoice, OpponentMoveValidation } from "./opponent-move.js";
export {
  beginKillOwnChoice,
  killOwnCandidates,
  killOwnOrder,
  pendingSequentialCandidates,
} from "./sequential-choice.js";
export {
  applySplitAnswer,
  beginSplit,
  enumerateSplitAllocations,
  forcedSplitAllocation,
  isForcedSplit,
  validateSplitAllocation,
  validateSplitAnswer,
} from "./split-damage.js";
export {
  applyRevealPlayAnswer,
  beginRevealPlay,
  enumerateRevealPlayAnswers,
  revealPlayCandidates,
  revealPlayRevealId,
  validateRevealPlayAnswer,
} from "./reveal-play.js";
export {
  applyLookRecycleAnswer,
  beginLookRecycle,
  enumerateLookRecycleAnswers,
  validateLookRecycleAnswer,
} from "./look-recycle.js";
export {
  ACCEPTABLE_LOSSES_ENTITY_ID,
  ALPHA_STRIKE_ENTITY_ID,
  CANDLELIT_SANCTUM_ENTITY_ID,
  AcceptableLosses,
  AlphaStrike,
  CandlelitSanctum,
  registerR85M3SelectionCards,
} from "./cards-r85-m3-selection.js";
export {
  sequentialChoiceCandidates,
  sequentialChoiceOrder,
  beginSequentialChoice,
  validateSequentialChoiceAnswer,
  applySequentialChoiceAnswer,
} from "./sequential-choice.js";

export { TIDETURNER_ENTITY_ID, Tideturner, registerTideturner } from "./cards-swap-locations.js";
export { YASUO_WINDRIDER_ENTITY_ID, YasuoWindrider, registerYasuoWindrider } from "./cards-nth-time.js";
export { tracksNthTimeMoves } from "./carddefs.js";

// R85 conquer-choices: Hall of Legends + Emperor's Dais (Battlefield registry).
export { EMPERORS_DAIS_ENTITY_ID, HallOfLegends, EmperorsDais, registerR85ConquerChoices } from "./cards-r85-conquer-choices.js";
import { registerR85ConquerChoices } from "./cards-r85-conquer-choices.js";
registerR85ConquerChoices();

// Battlefield family 2: Forgotten Monument (scoring gate) + Sigil of the Storm (conquer → recycle a rune).
export { ForgottenMonument, SigilOfTheStorm, SIGIL_OF_THE_STORM_ENTITY_ID, registerBattlefieldFamily2 } from "./cards-battlefield-family-2.js";
import { registerBattlefieldFamily2 } from "./cards-battlefield-family-2.js";
registerBattlefieldFamily2();

// VEX — Vex Apathetic (unl-150-219): "When an opponent plays a unit while I'm at a
// battlefield, [Stun] it. They can't move it this turn." (see cards-vex-apathetic.ts)
export { VexApathetic, VEX_APATHETIC_ENTITY_ID, registerVexApathetic } from "./cards-vex-apathetic.js";
import { registerVexApathetic } from "./cards-vex-apathetic.js";
registerVexApathetic();

// M1 — restricted resources ("spend this Energy/Power only to …").
export {
  addRestrictedEnergy,
  addRestrictedPower,
  peekRestrictedPrepay,
  applyRestrictedPrepay,
  clearRestrictedPool,
  paymentContextFor,
  restrictedTotal,
  useAllowedIn,
  RESOURCE_USES,
} from "./restricted-resources.js";
export type { ResourceUse, RestrictedPool, PaymentContext, PrepayRequest, PrepayResult } from "./restricted-resources.js";
export {
  DIANA_SCORN_OF_THE_MOON_ENTITY_ID,
  IRON_REVENANT_ENTITY_ID,
  KAISA_DAUGHTER_OF_THE_VOID_ENTITY_ID,
  LUX_CROWNGUARD_ENTITY_ID,
  ORNN_FIRE_BELOW_THE_MOUNTAIN_ENTITY_ID,
  registerR85RestrictedAdd,
} from "./cards-r85-restricted-add.js";
import { registerR85RestrictedAdd } from "./cards-r85-restricted-add.js";
registerR85RestrictedAdd();

export {
  BLUE_SENTINEL_ENTITY_ID,
  DETONATION_AMPLIFIER_ENTITY_ID,
  KARTHUS_ETERNAL_ENTITY_ID,
  M2_EXTRA_TRIGGER_ENTITY_IDS,
  RED_BRAMBLEBACK_ENTITY_ID,
  registerR85M2ExtraTrigger,
} from "./cards-r85-m2-extra-trigger.js";
import { registerR85M2ExtraTrigger } from "./cards-r85-m2-extra-trigger.js";
registerR85M2ExtraTrigger();

export { MYSTIC_REVERSAL_ENTITY_ID, MysticReversal, registerR85MysticReversal } from "./cards-r85-mystic-reversal.js";
import { registerR85MysticReversal } from "./cards-r85-mystic-reversal.js";
registerR85MysticReversal();
export { LeBlancDeceiver, registerLeBlancDeceiver } from "./cards-r85-leblanc-reflection.js";
import { registerLeBlancDeceiver } from "./cards-r85-leblanc-reflection.js";
registerLeBlancDeceiver();

export { CANONICAL_ENTITY_IDS } from "./canonical-entity-ids.js";
export { LEGACY_ENTITY_IDS } from "./legacy-entity-ids.js";
export {
  FOLDED_LEGEND_ALIASES,
  foldedAliasForLoserEntityId,
  foldedNameKey,
  resolveFoldedLegendAlias,
} from "./folded-name-aliases.js";
export type { DeckNormalization, FoldedLegendAlias } from "./folded-name-aliases.js";
export { LEGEND_NAME_ALIASES, findLegendNameAlias, type LegendNameAlias } from "./legend-name-aliases.js";
export { NAMEABLE_TAGS, NAMED_TAG_ENUMERATION_CAP, isNameableTag, namedTagError, effectiveTagsOf, cardHasNamedTag, enumerateNameableTags } from "./named-tag.js";
export { THE_LIST_ENTITY_ID, TheList } from "./cards-the-list.js";
export { ELDER_DRAGON_ENTITY_ID, ElderDragon, registerR85ElderDragon } from "./cards-r85-elder-dragon.js";
export { turnLedgerOf, turnLedgerCount, unitDiedThisTurn, recordUnitDiedThisTurn, clearTurnLedgers } from "./turn-ledger.js";
export { enqueueAdditionalTurn } from "./additional-turns.js";
export type { TurnLedger } from "./types.js";
import { registerR85ElderDragon } from "./cards-r85-elder-dragon.js";
registerR85ElderDragon();
export { DAZZLING_AURORA_ENTITY_ID, DazzlingAurora, registerJayceDazzlingAurora } from "./cards-jayce-dazzling-aurora.js";
import { registerJayceDazzlingAurora } from "./cards-jayce-dazzling-aurora.js";
registerJayceDazzlingAurora();
export { ROCKET_BARRAGE_ENTITY_ID, RocketBarrage, registerJayceRocketBarrage } from "./cards-jayce-rocket-barrage.js";
import { registerJayceRocketBarrage } from "./cards-jayce-rocket-barrage.js";
registerJayceRocketBarrage();

// JAYCE-R2 — Jayce, Brilliant Inventor (Unit, ven-068-166): "when you play me" and
// "the first non-token gear each turn" → you may ready something besides me that's exhausted.
export { JAYCE_BRILLIANT_INVENTOR_ENTITY_ID, JayceBrilliantInventor, registerJayceBrilliantInventor } from "./cards-jayce-brilliant-inventor.js";
import { registerJayceBrilliantInventor } from "./cards-jayce-brilliant-inventor.js";
registerJayceBrilliantInventor();
// Gutter Palace (unl-088-219) — win trigger at the start of your Beginning Phase + Bird-token activation.
export { GUTTER_PALACE_ENTITY_ID, GutterPalace, gutterPalaceWinConditionMet, registerGutterPalace } from "./cards-gutter-palace.js";
import { registerGutterPalace } from "./cards-gutter-palace.js";
registerGutterPalace();
// XCOST-1 — Spells with "Pay any amount of …" (204.3): Bullet Time (ogn-268-298). X is paid at play
// and carried on the Chain Item (ChainItem.x) to resolution (204.3.a).
export { BULLET_TIME_ENTITY_ID, BulletTime, registerXCostChainCards } from "./cards-xcost-chain.js";
import { registerXCostChainCards } from "./cards-xcost-chain.js";
registerXCostChainCards();
export { declareGameWonByEffect } from "./victory.js";

export * from "./pending-registry.js";

// IDFIX-2: shared riftbound_id identity contract (deck adapter + validateDeck).
export {
  resolveRiftboundIdIdentity,
  describeClaimants,
  printedBase,
  strictNameTier,
  isMetalPrintingName,
  claimsRiftboundId,
  foldConfirmedVariant,
  engineAliasTargetOf,
  foldWinnerEntityId,
  collapseClaimantsToEngineTarget,
  applyEngineIdAlias,
} from "./riftbound-id-identity.js";
import "./cards-lady-of-clockwork.js";
export type { EngineAliasStep } from "./riftbound-id-identity.js";
export { CANONICAL_ENGINE_ID_ALIASES_TABLE } from "./canonical-engine-id-aliases.js";
export type {
  IdentityEntity,
  IdentityPrinting,
  IdentityOptions,
  IdentityResolution,
  StrictNameTier,
} from "./riftbound-id-identity.js";
export type { KeywordCharacteristic, KeywordScope } from "./keyword-characteristic.js";
export { addBattlefieldSlot } from "./battlefield-slot.js";

registerRadCardDefinitions();
import { registerE2MissingCards } from "./cards-e2-registration.js";
registerE2MissingCards();
