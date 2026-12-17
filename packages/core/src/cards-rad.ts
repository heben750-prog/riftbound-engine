/** Radiance definitions and companion registrations installed by the production core entry. */
import { appliedByActivated, appliedByItem } from "./seam-events-s1.js";
import { transpositionist, transpositionistAbility } from "./cards-transpositionist.js";
import { registerB20RadCards } from "./cards-b20.js";
import { registerRadInstructedContinuations } from "./cards-instructed-continuation.js";
import { registerRadTrashTriggers } from "./cards-trash-triggers.js";
import { registerBanishedPermissionCards } from "./cards-banished-permission.js";
import { registerDemonShade } from "./cards-facedown-choices.js";
import { commandAttack } from "./cards-command-attack.js";
import { registerHeimerdingerAcademyInstructor } from "./cards-token-play-proposal.js";
import { registerRadNextPlayCards } from "./cards-next-play.js";
import { registerResolutionDecisionGear } from "./cards-resolution-decision.js";
import type { CardDefinition, ResolveContext, TargetSpec, TriggerTargetSpec } from "./carddefs.js";
import { battlefieldWasUncontrolled, registerRadCard, registryView } from "./carddefs.js";
import { implicitTarget } from "./card-effects-spec.js";
import { resolveBoardSourceUnit } from "./board-target.js";
import { registerB1bSecondBatchRad } from "./cards-b1b-second-batch.js";
import { registerDurandMemorialRad } from "./cards-b4-defend-battlefields.js";
import { registerFrozenFortressRad } from "./cards-frozen-fortress.js";
import { registerRippersBayRad } from "./cards-ekko-rippers-bay.js";
import { registerEkkoRevolutionary, registerMordekaiserTwiceSlain } from "./cards-fury-split.js";
import { registerBandleScoutsAcademyRad } from "./cards-bandle-scouts-academy.js";
import { registerIreliaFerventRad } from "./cards-irelia-fervent.js";
import { registerP1b2aRad } from "./cards-p1b-2a.js";
import {
  addPowerEffect,
  dealDamage,
  drawCards,
  effectiveMight,
  findUnit,
  grantShield,
  modifyMight,
  moveCardToZone,
  readyUnit,
} from "./effects.js";
import { channelRunes } from "./resources.js";
import { requestRuneChoice } from "./rune-choice.js";
import { isAccelerateCard, registerAccelerateCost } from "./accelerate.js";
import { didShowOff, showOffChoice } from "./show-off.js";
import { stunUnit } from "./stun.js";
import { buffUnit } from "./buffs.js";
import { hereLocation } from "./cards-token.js";
import { playCreatedUnitToken } from "./actions.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { findBoardCard, killGear } from "./gear.js";
import { registerPermanentMightAura } from "./permanent-modifier.js";
import {
  isShieldGear,
  isShieldUnit,
  registerGearShieldValue,
  registerShieldValue,
  shieldValue,
} from "./shield.js";
import { UNIT_PLAYED_TRIGGER_WHEN, CARD_PLAYED_TRIGGER_WHEN, findBoardInstance } from "./triggers.js";
import { moveUnitByEffect } from "./effects.js";
import { currentLocationOf, occupiedEnemyBattlefield } from "./move-destinations.js";
import { prohibitCardPlaysThisTurn } from "./play-lock.js";
import { beginMoveFriendlyUnitThereChoice, friendlyUnitsMoveCandidates } from "./sequential-choice.js";
import { DiscardPauseSignal } from "./discard-signal.js";
import { hasDeploy } from "./deploy.js";
import type { CardInstance, ChainItem, GameState } from "./types.js";
import { ShortFusedZiggs, registerZiggsBonusDamageGrant } from "./cards-rad-ziggs.js";
import { GRAVES_BLASTING_THROUGH } from "./cards-sett-batch2.js";
import { Neeko } from "./cards-neeko.js";
import {
  ElnukHerd,
  ForDemacia,
  HuntingDog,
  MournfulSpirit,
  StrigianOracle,
  SuaveNegotiator,
} from "./cards-r85-batch10-a.js";
import {
  R85_BATCH11_ACCELERATE_COSTS,
  R85_BATCH11_RAD_DEFINITIONS,
  R85_BATCH11_SHIELD_VALUES,
} from "./cards-r85-batch11.js";
import {
  GUTTER_GUARDIAN_ENTITY_ID,
  GutterGuardian,
  HIGH_NOTE_ENTITY_ID,
  HighNote,
  IMPROVISED_PROJECTILE_ENTITY_ID,
  ImprovisedProjectile,
  NAZUMAN_NTOFO_ENTITY_ID,
  NazumanNtofo,
  PROTECTORS_SHIELD_ENTITY_ID,
  ProtectorsShield,
  RAVING_WITNESS_ENTITY_ID,
  RavingWitness,
  ROUSING_DISPLAY_ENTITY_ID,
  RousingDisplay,
  R85_BATCH12_RAD_DEFINITIONS,
  SIREN_OF_THE_SHALLOWS_ENTITY_ID,
  SirenOfTheShallows,
  STOIC_FERRYMAN_ENTITY_ID,
  StoicFerryman,
  TRIFARIAN_CAPTAIN_ENTITY_ID,
  TrifarianCaptain,
} from "./cards-r85-batch12.js";
import {
  ARMORED_TUSKER_ENTITY_ID,
  ARMORED_TUSKER_SHIELD,
  ArmoredTusker,
  CONCERT_POSTER_ENTITY_ID,
  CONSULT_THE_HEAVENS_ENTITY_ID,
  CONSULT_THE_HEAVENS_PREDICT_COUNT,
  CONSULT_THE_HEAVENS_SHIELD,
  ConsultTheHeavens,
  ConcertPoster,
  HUSH_ENTITY_ID,
  HUSH_MIN_POWER,
  Hush,
  MYSTERIOUS_CHRONOMANCER_ENTITY_ID,
  MYSTERIOUS_CHRONOMANCER_PREDICT_COUNT,
  MysteriousChronomancer,
  PILLAGED_ARMORY_ENTITY_ID,
  PillagedArmory,
  PRIMORDIAL_ROAR_ENTITY_ID,
  PRIMORDIAL_ROAR_SHOW_OFF_CHOICE_ID,
  PrimordialRoar,
  R85_BATCH13_RAD_DEFINITIONS,
  RAUCOUS_ANTHEM_ENTITY_ID,
  RAUCOUS_ANTHEM_MIGHT_BONUS,
  RALLY_FOR_WAR_ENTITY_ID,
  RALLY_FOR_WAR_TOKEN_COUNT,
  RallyForWar,
  RaucousAnthem,
  SATCHEL_CHARGE_ENTITY_ID,
  SatchelCharge,
} from "./cards-r85-batch13.js";
import {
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
import {
  AMATEUR_DEMOLITIONIST_ENTITY_ID,
  AmateurDemolitionist,
  BATTLEFIELD_ARMORER_ENTITY_ID,
  BattlefieldArmorer,
  DEMACIAN_STANDARD_ENTITY_ID,
  DemacianStandard,
  INVIGORATING_BLOOM_ACTIVATION,
  INVIGORATING_BLOOM_ENTITY_ID,
  InvigoratingBloom,
  JARVAN_IV_ENTITY_ID,
  JarvanIV,
  LINGERING_ANIMUS_ENTITY_ID,
  LingeringAnimus,
  MOMENTARY_COMPANION_ENTITY_ID,
  MomentaryCompanion,
  OVERLOADED_TRAVELER_ENTITY_ID,
  OverloadedTraveler,
  R85_BATCH15_RAD_DEFINITIONS,
  RECKLESS_INNOVATOR_ENTITY_ID,
  RECKLESS_INNOVATOR_MODES,
  RecklessInnovator,
  STEADFAST_OUTRIDER_ENTITY_ID,
  SteadfastOutrider,
} from "./cards-r85-batch15.js";
import { ANGLER_WYRM_ACTIVATION, ANGLER_WYRM_ENTITY_ID, SERAPHINE_ENTITY_ID, R85_BATCH16_RAD_DEFINITIONS } from "./cards-r85-batch16.js";
import {
  Brawl,
  COALESCED_ENERGY_CHANNEL_COUNT,
  COALESCED_ENERGY_ENTITY_ID,
  CoalescedEnergy,
  HUNTING_BLIND_ENTITY_ID,
  HUNTING_BLIND_SHIELD,
  HuntingBlind,
  K_SANTE_COURAGEOUS_ENTITY_ID,
  K_SANTE_COURAGEOUS_SHIELD,
  KSanteCourageous,
  R85_BATCH17_RAD_DEFINITIONS,
  registerR85Batch17RadRegistrations,
} from "./cards-r85-batch17.js";
import { PROD_MT_RAD_DEFINITIONS } from "./cards-prod-mt.js";
import { BlossomingDreamroot } from "./cards-dreamroot.js";
import { RekSaiVoidBurrower } from "./cards-reksai-void-burrower.js";
import { RekSaiSwarmQueen } from "./cards-reksai-swarm-queen.js";
import {
  INCORRIGIBLE_CONSTRUCT_ENTITY_ID,
  INCORRIGIBLE_CONSTRUCT_SHOW_OFF_CHOICE_ID,
  IncorrigibleConstruct,
  R85_BATCH_C_RAD_DEFINITIONS,
  THE_EMPYREAN_ENTITY_ID,
  THE_EMPYREAN_SHOW_OFF_CHOICE_ID,
  TheEmpyrean,
} from "./cards-r85-batch-c.js";
import { isUnitInstance } from "./unit-type.js";
export {
  INCORRIGIBLE_CONSTRUCT_ENTITY_ID,
  INCORRIGIBLE_CONSTRUCT_SHOW_OFF_CHOICE_ID,
  IncorrigibleConstruct,
  THE_EMPYREAN_ENTITY_ID,
  THE_EMPYREAN_SHOW_OFF_CHOICE_ID,
  TheEmpyrean,
};

// The six definitions are owned by the pure batch module; re-export their ids
// and definitions from the RAD entry point alongside the other RAD cards.
export {
  ELNUK_HERD_ENTITY_ID,
  ElnukHerd,
  FOR_DEMACIA_ENTITY_ID,
  ForDemacia,
  HUNTING_DOG_ENTITY_ID,
  HuntingDog,
  MOURNFUL_SPIRIT_ENTITY_ID,
  MournfulSpirit,
  R85_BATCH10_RAD_DEFINITIONS,
  STRIGIAN_ORACLE_ENTITY_ID,
  StrigianOracle,
  SUAVE_NEGOTIATOR_ENTITY_ID,
  SuaveNegotiator,
} from "./cards-r85-batch10-a.js";


// the ids/definitions from the RAD entry point alongside the other RAD cards.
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
  GUTTER_GUARDIAN_ENTITY_ID,
  GUTTER_GUARDIAN_SHOW_OFF_CHOICE_ID,
  GutterGuardian,
  HIGH_NOTE_ENTITY_ID,
  HighNote,
  IMPROVISED_PROJECTILE_ENTITY_ID,
  ImprovisedProjectile,
  NAZUMAN_NTOFO_ENTITY_ID,
  NazumanNtofo,
  PROTECTORS_SHIELD_ENTITY_ID,
  ProtectorsShield,
  RAVING_WITNESS_ENTITY_ID,
  RavingWitness,
  ROUSING_DISPLAY_ENTITY_ID,
  ROUSING_DISPLAY_SHOW_OFF_CHOICE_ID,
  RousingDisplay,
  R85_BATCH12_RAD_DEFINITIONS,
  SIREN_OF_THE_SHALLOWS_ENTITY_ID,
  SirenOfTheShallows,
  STOIC_FERRYMAN_ENTITY_ID,
  StoicFerryman,
  TRIFARIAN_CAPTAIN_ENTITY_ID,
  TRIFARIAN_CAPTAIN_MAX_ENERGY,
  TRIFARIAN_CAPTAIN_MAX_POWER,
  TRIFARIAN_CAPTAIN_SPEC,
  TrifarianCaptain,
} from "./cards-r85-batch12.js";


export {
  ARMORED_TUSKER_ENTITY_ID,
  ARMORED_TUSKER_SHIELD,
  ArmoredTusker,
  CONCERT_POSTER_ENTITY_ID,
  CONSULT_THE_HEAVENS_ENTITY_ID,
  CONSULT_THE_HEAVENS_PREDICT_COUNT,
  CONSULT_THE_HEAVENS_SHIELD,
  ConsultTheHeavens,
  ConcertPoster,
  HUSH_ENTITY_ID,
  HUSH_MIN_POWER,
  Hush,
  MYSTERIOUS_CHRONOMANCER_ENTITY_ID,
  MYSTERIOUS_CHRONOMANCER_PREDICT_COUNT,
  MysteriousChronomancer,
  PILLAGED_ARMORY_ENTITY_ID,
  PillagedArmory,
  PRIMORDIAL_ROAR_ENTITY_ID,
  PRIMORDIAL_ROAR_SHOW_OFF_CHOICE_ID,
  PrimordialRoar,
  R85_BATCH13_RAD_DEFINITIONS,
  RAUCOUS_ANTHEM_ENTITY_ID,
  RAUCOUS_ANTHEM_MIGHT_BONUS,
  RALLY_FOR_WAR_ENTITY_ID,
  RALLY_FOR_WAR_TOKEN_COUNT,
  RallyForWar,
  RaucousAnthem,
  SATCHEL_CHARGE_ENTITY_ID,
  SatchelCharge,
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
import { registerP0a } from "./cards-p0a.js";
import { resolveOpponentRevealPlay } from "./cards-blind-fury.js";
import { moveTaxGear } from "./cards-move-tax.js";
import { registerBclassBindings, registerBclassSource } from "./cards-bclass-bind.js";
import { ClangingSentry } from "./cards-r85-batch25.js";

/**
 * Banner of Conquest — rad-002-167 (RAD, Common, Fury). Gear, 1 Energy + 1
 * Fury Power (effective-core-20261009 attributes), tags Device. Printed text:
 *   "[Deploy] (Play this only to a battlefield. When an opponent holds here,
 *    kill this.)"
 *   "Friendly units here have [Assault]. (+1 Might while they're attackers.)"
 *
 * this definition follows the card face, not a census row. Rules:
 *  - 830.1.a/830.1.b: Deploy is present on Gear; the keyword is carried by the
 *    card's denormalized `keywords` (from CardLookup), not by this definition.
 *  - 830.1.b (“play … only to a battlefield”): `requires: ["deploy"]` is the
 *    consumer that blocks Base play (deploy.ts::deployGearBaseBlocked).
 *  - 830.1.b (“kill this” on opponent Hold): triggers.ts / timing.ts Deploy
 *    keyword path, unchanged.
 *  - 807.1.b / 807.2: the static "friendly units here have [Assault]" is the
 *    `assaultAura` read by effects.ts::assaultValue; the +1 Might while an
 *    attacker is the existing 807.1.c Assault path in effectiveMight.
 */
export const BANNER_OF_CONQUEST_ENTITY_ID = "Banner of Conquest::Gear";

export const BannerOfConquest: CardDefinition = {
  entityId: BANNER_OF_CONQUEST_ENTITY_ID,
  name: "Banner of Conquest",
  cardType: "Gear",
  ruleBasis:
    "rad-002-167 (effective-core-20261009); 131.3.a / 163.2 / 204.1.a / 357.1 (1 Energy + 1 Fury Power); " +
    "830.1.a/830.1.b (Deploy: play only to a battlefield; kill when opponent holds here); " +
    "807.1.b/807.2 (static Assault granted to friendly units here); " +
    "807.1.c (+1 Might while attacking, via Assault Value)",
  cost: { energy: 1, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requires: ["deploy", "assault", "gear"],
  // No supportNotes: the card face is fully implemented; the only open item is
  // census provenance (RAD not in card-pool-entities.json), recorded in ruleBasis.
  supportNotes: [],
  // Non-equippable Gear (no [Equip] printed): same placeholder as cards-r77-gear.ts.
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Fury" },
    equippable: false,
  },
  assaultAura: { amount: 1, scope: "friendlyUnitsAtSourceBattlefield" },
  // Gear never resolves as a Chain item; the Deploy kill and the Assault aura
  // are both handled by the engine paths named above.
  resolve: () => {
    throw new Error("Banner of Conquest::Gear has no chain-resolve path (Gear is not a Chain item)");
  },
};

// ─── Trinket Peddler (rad-054-167) ───────────────────────────

/**
 * Trinket Peddler — rad-054-167 (RAD, Common, Mind). Unit, 3 Energy, no Power,
 *   "[Disarm] (When I attack, give an enemy unit here -1 [M] this turn.)"
 *
 * 831.1.c.3: the printed X is omitted, so it is presumed 1. Nothing about the
 * keyword lives in this definition — the Disarm Value is read from the
 * CardInstance's denormalized `keywords` list (triggers.ts::queueKeywordTriggers
 * -> disarm.ts::disarmValue), and the trigger itself is queued, finalized and
 * resolved by the existing keyword-trigger pipeline. Declaring a
 * `triggeredAbilities` entry here would create a SECOND trigger for the same
 * attack, which 831.1.d.1 forbids.
 *
 * `requires: ["disarm"]` is the declaration that this card's printable
 * behaviour depends on the Disarm primitive.
 */
export const TRINKET_PEDDLER_ENTITY_ID = "Trinket Peddler::Unit";

export const TrinketPeddler: CardDefinition = {
  entityId: TRINKET_PEDDLER_ENTITY_ID,
  name: "Trinket Peddler",
  cardType: "Unit",
  ruleBasis:
    "rad-054-167 (card face; not in census — RAD unverified against pinned snapshot); " +
    "831.1.b (Disarm is an Attack Trigger); 831.1.c.3 (omitted X = 1); " +
    "831.1.d/831.1.d.1 (one trigger per attack, summed value); " +
    "143.2.c / 317.2.c (-1 [M] until end of turn via modifyMight)",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["disarm"],
  // The printed text is a single keyword clause with no additional ability:
  // the Disarm trigger is the keyword pipeline's, so nothing is left open.
  supportNotes: [],
  // 148.2: a Unit is not a spell — playing it runs no effect of its own.
  resolve: () => {},
};

// ─── Battle Preparations (rad-032-167) ──────────────────────

/**
 * Battle Preparations — rad-032-167 (RAD, Calm). Spell, 2 Energy, no Power.
 *   "[Reaction]"
 *   "[Show Off] a gear."
 *   "Give a unit +2 [M] this turn. If you showed off, ready up to 2 runes."
 *
 * Rule basis:
 *  - 159.2.b / 310.1.a: [Reaction] -> `timing: ["reaction"]` (legal in every
 *    state, including the Closed State while a Chain item is pending).
 *  - 832.1.b/832.1.c.2: "[Show Off] a gear" is a play-time choice (355.1),
 *    declared once through `playTimeChoices` with `targetKind: "gear"`,
 *    `count: 1`. The pause/answer/commit machinery is entirely the existing
 *    play-time window (`show-off.ts` + `play-time-window.ts`); no state field
 *    is added here.
 *  - 832.1.c.1: "If you showed off" reads the LOCKED `ChainItem.showOff`
 *    records written at finalization (`didShowOff`), never the live board.
 *  - 143.2.c / 317.2.c: the +2 [M] is the single `modifyMight` entry point with
 *    the `untilEndOfTurn` duration.
 *  - 416.1.b: "ready up to 2 runes" is the controller's 0..2 choice of exhausted
 *    runes, the same `rune-choice.ts` pause Hwei uses (`requestRuneChoice`,
 *    answered by `chooseRuneReady`). The engine never picks for the player.
 *  - Ordering: the rune question is asked BEFORE the +2 [M] instruction. A
 *    resumed resolution re-runs this card from the top (timing.ts), and
 *    `runeChoiceAnswered` only guards the question; putting the Might after the
 *    pause means a resumed run applies +2 [M] exactly once.
 *  - 359.3.e.5: the two instructions are independent. A gone Unit target drops
 *    only the Might instruction; "if you showed off, ready up to 2 runes" still runs.
 */
export const BATTLE_PREPARATIONS_ENTITY_ID = "Battle Preparations::Spell";

/** Stable id of the card's single Show Off clause (832.2: one instance). */
export const BATTLE_PREPARATIONS_SHOW_OFF_CHOICE_ID = "battle-preparations-show-off";

/** A Unit physically on the Board (Base or Battlefield) — 355.9.a.1. */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (!unit || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

/** "a unit" — either player's Board Unit (355.9). */
const anyBoardUnit: TargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

export const BattlePreparations: CardDefinition = {
  entityId: BATTLE_PREPARATIONS_ENTITY_ID,
  name: "Battle Preparations",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Calm" },
  targets: [anyBoardUnit],
  requires: [
    "targeting",
    "reaction",
    "show-off",
    "temporary-modifier",
    "turn-expiration",
    "ready",
  ],
  supportNotes: [],
  ruleBasis:
    "rad-032-167 (card face; not in census — RAD unverified against pinned snapshot); " +
    "159.2.b (Reaction timing); 355.1/832.1.c.2 ('[Show Off] a gear' is a play-time choice); " +
    "832.1.c.1 ('if you showed off' reads the locked records); " +
    "143.2.c/317.2.c (a unit +2 [M] this turn); 416.1.b (ready up to 2 runes: owner's 0..2 choice); " +
    "355.9/359.3.e.5 (targeting and mistarget)",
  /**
   * 355.1 / 832.1.c.2 — the Show Off clause. Declaring it is ALL the card does
   * for Show Off: the window opens before the card leaves hand, the answer is
   * validated by `showOff.ts`, and the LOCKED record lands on the ChainItem.
   */
  playTimeChoices: [
    showOffChoice(BATTLE_PREPARATIONS_SHOW_OFF_CHOICE_ID, { targetKind: "gear", count: 1 }),
  ],
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const showedOff = didShowOff(item);

    // 416.1.b — "If you showed off, ready up to 2 runes." The controller answers a
    // 0..2 subset of exhausted runes (rune-choice.ts). Asked first (see ruleBasis):
    // the pause leaves this item on the Chain, and the answered resumption skips it.
    if (showedOff && item.runeChoiceAnswered !== true) {
      if (requestRuneChoice(state, item, item.controllerId, 2)) {
        ctx.log(`Battle Preparations: showed off — controller ${item.controllerId} chooses up to 2 runes to ready (416.1.b)`);
        return;
      }
      ctx.log("Battle Preparations: showed off — no exhausted rune to ready (416.1.b)");
    }

    // 355.9 / 359.3.e.5 — "Give a unit +2 [M] this turn." A gone target is ignored.
    const targetId = item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : boardUnit(state, targetId);
    if (targetId === undefined || unit === undefined) {
      ctx.log("Battle Preparations: target mistargeted — Might instruction ignored (359.3.e.5)");
      return;
    }
    modifyMight(state, targetId, 2, "untilEndOfTurn", item.entityId, item.instanceId);
    ctx.log(`Battle Preparations: ${targetId} gets +2 [M] this turn (143.2.c / 317.2.c)`);

    if (!showedOff) {
      ctx.log("Battle Preparations: no object was shown off — rune instruction skipped (832.1.c.1)");
    }
  },
};

// ─── Sneaky Zeebles (rad-076-167) ────────────────────────────

/**
 * Sneaky Zeebles — rad-076-167 (RAD, Common, Body). Unit, 2 Energy, Might 1,
 * no Power. Printed text (card face):
 *   "When I conquer, [Add] :rb_rune_rainbow:."
 *
 * Rule basis:
 *  - 473.2.a / 383.4.c.2: "When I conquer" is the Conquer Score event of the
 *    Battlefield that Scored; `triggers.ts` produces it, and the ability's
 *    controller is the scoring player (the trigger exists only for them).
 *  - 430.2 / 430.2.a: the ability Adds resources, so it "finalize[s]
 *    immediately ... and resolve[s] as soon as [it is] finalized" — Priority
 *    and Focus never pass and no Chain Item is created, so the opponent gets
 *    no window to respond. Declared with `addsResources: true`; the finalizer
 *    in `triggers.ts` runs the Effect inline (choice-free, so 430.2 can be
 *    honoured without inventing a player's decision).
 *  - Add (`:rb_rune_rainbow:` = one Power of any Domain): `addPowerEffect` into
 *    the "Universal" wildcard bucket, the same primitive R79 uses for [A].
 */
export const SNEAKY_ZEEBLES_ENTITY_ID = "Sneaky Zeebles::Unit";

export const SneakyZeebles: CardDefinition = {
  entityId: SNEAKY_ZEEBLES_ENTITY_ID,
  name: "Sneaky Zeebles",
  cardType: "Unit",
  ruleBasis:
    "rad-076-167 (card face; not in census — RAD unverified against pinned snapshot); " +
    "473.2.a / 383.4.c.2 (When I conquer: the Conquer Score event of the scoring Battlefield); " +
    "430.2 / 430.2.a (an Add ability finalizes and resolves immediately — no Chain item, Priority and Focus do not pass); " +
    "166 / 163.2.b ([A] = one Power of any Domain, 'Universal' bucket)",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability"],
  supportNotes: [],
  triggeredAbilities: [
    {
      when: "conquered",
      // 430.2: the Effect Adds resources, so it resolves as soon as the
      // ability is finalized. Choice-free by construction (no optional /
      // targets / cost), which is what 430.2 requires.
      addsResources: true,
      ruleBasis:
        "473.2.a / 383.4.c.2 / 430.2 — 'When I conquer, [Add] :rb_rune_rainbow:' (Add 1 Universal Power)",
      resolve: (ctx) => {
        addPowerEffect(ctx.state, ctx.item.controllerId, "Universal", 1);
        ctx.log(
          `Sneaky Zeebles: conquer — controller ${ctx.item.controllerId} adds 1 rainbow rune (Universal Power; 430.2)`,
        );
      },
    },
  ],
  // 148.2: a Unit is not a spell — playing it runs no effect of its own.
  resolve: () => {},
};

// ─── Ki Burst (rad-028-167) ──────────────────────────────────

/**
 * Ki Burst — rad-028-167 (RAD, Common, Calm). Spell, 1 Energy, no Power.
 * Printed text (card face):
 *   "[Action]"
 *   "As an additional cost to play this, exhaust a friendly unit."
 *   "[Stun] a unit."
 *
 * Rule basis:
 *  - 310.1.a / action timing: `timing: ["action"]`.
 *  - 131.2 / 356.1 / 422.3: the non-optional exhaust cost is paid before the
 *    card is finalized; with no ready friendly Unit the play is rejected
 *    (`openPlayAdditionalCost` throws), so no partial state is written.
 *  - 416.2: Exhaust via `effects.exhaustEffect` (additional-cost.ts).
 *  - 424.1 / 423.1.a.1: "Stun a unit" is `stun.ts::stunUnit`; a repeat Stun is a no-op.
 *  - 355.9 / 359.3.e.5: target is any Board Unit; a target gone by resolution is a logged no-op.
 */
export const KI_BURST_ENTITY_ID = "Ki Burst::Spell";

export const KiBurst: CardDefinition = {
  entityId: KI_BURST_ENTITY_ID,
  name: "Ki Burst",
  cardType: "Spell",
  timing: ["action"],
  cost: {
    energy: 1,
    powerAmount: 0,
    powerDomain: "Calm",
    additionalCost: { kind: "exhaust-unit", optional: false },
  },
  targets: [anyBoardUnit],
  requires: ["additional-cost", "targeting", "stun"],
  supportNotes: [],
  ruleBasis:
    "rad-028-167 (card face; not in census — RAD unverified against pinned snapshot); " +
    "310.1.a (Action timing); 131.2/356.1 (additional cost paid before finalization); " +
    "422.3 (unpayable cost is not offered); 416.2 (Exhaust); " +
    "424.1/423.1.a.1 (Stun a unit; repeat Stun is a no-op); 355.9/359.3.e.5 (targeting)",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
    if (targetId === undefined || unit === undefined) {
      // 359.3.e.5: a target that is gone no longer receives the instruction.
      ctx.log("Ki Burst: target mistargeted — Stun instruction ignored (359.3.e.5)");
      return;
    }
    const newlyStunned = stunUnit(ctx.state, targetId, appliedByItem(ctx.item));
    ctx.log(`Ki Burst: ${newlyStunned ? "stunned" : "re-stunned (no-op)"} ${targetId} (424.1/423.1.a.1)`);
  },
};

// ─── Yone (rad-181-167) ─────────────────────────────────────

/**
 * Yone — rad-181-167 (RAD, Showcase, Body). Unit, 5 Energy, 1 Power, Might 5.
 *   "[Weaponmaster]"
 *   "When I conquer a battlefield that was uncontrolled, deal damage equal to
 *    my Might to an enemy unit in a base."
 *
 * Rule basis:
 *  - 821.1 / Round 16 Stream C: [Weaponmaster] is already a real card FIELD
 *    (`weaponmaster: true` arms `pendingWeaponmaster` on entry and shaves one
 *    Universal off the Equip cost in actions.ts). Nothing new is modelled for
 *    the keyword here — declaring the flag is all a card does.
 *  - 473.2.a / 383.4.c.2: "When I conquer" is the Conquer Score event of the
 *    Battlefield that Scored (triggers.ts), owned by the scoring player.
 *  - 383.2.a.1: "a battlefield that was uncontrolled" is an additional
 *    statement INSIDE the Trigger Condition, not an Effect instruction —
 *    modelled by `condition: battlefieldWasUncontrolled()`, which reads the
 *    pre-Conquer snapshot captured in scoring.ts::applyConquer. Re-deriving it
 *    from the current `controllerId` is impossible: every Conquer leaves the
 *    field naming the Conqueror.
 *  - 355.9 / 355.10.a: "an enemy unit in a base" is a TARGET (403.2), and its
 *    pool is the enemy player's Base (sourceZones ["base"], no battlefield
 *    units). The ability therefore stays PENDING for its controller.
 *  - 143.2.c: "damage equal to my Might" is read at RESOLUTION through
 *    effectiveMight (current effective value, all layers), never the printed
 *    base Might.
 *  - 418.6.b / 143.2.b / 323.4: the source ability is the damage source and
 *    its controller is responsible; lethal damage becomes a Kill in the
 *    trailing Cleanup, never inside this handler.
 *  - 359.3.e.5: a target gone (or no longer in a Base) at resolution is a
 *    logged no-op, never a substitute choice.
 */
export const YONE_ENTITY_ID = "Yone::Unit";

/** "an enemy unit in a base" — the trigger CONTROLLER's opponent, Base only. */
const enemyUnitInBase: TriggerTargetSpec = {
  description: "an enemy unit in a base",
  countMin: 1,
  countMax: 1,
  // 355.10.a: the pool is narrowed to Base units; `isValid` owns every other
  // restriction (enemy controller, real Unit, facedown excluded).
  sourceZones: ["base"],
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    // 355.9.a.1: a Unit card elsewhere (deck/hand/trash) is not a board Unit.
    if (unit === undefined || !isUnitInstance(unit)) return false;
    if (unit.zone !== "base") return false;
    if (unit.hidden === true) return false; // 355.9.a.3: not a Unit candidate
    return unit.controllerId !== controllerId;
  },
};

export const Yone: CardDefinition = {
  entityId: YONE_ENTITY_ID,
  name: "Yone",
  cardType: "Unit",
  ruleBasis:
    "rad-181-167 (card face; not in census — RAD unverified against pinned snapshot); " +
    "821.1 ([Weaponmaster]); 473.2.a / 383.4.c.2 (When I conquer = Conquer Score event); " +
    "383.2.a.1 (the 'was uncontrolled' clause is part of the Trigger Condition); " +
    "355.9 / 355.10.a (an enemy unit in a base is a targeted, location-restricted choice); " +
    "143.2.c (damage equal to effective Might at resolution); " +
    "418.6.b / 323.4 (ability-source damage; lethal handled by Cleanup)",
  // 5 Energy + 1 Body Power (the card's own Domain).
  cost: { energy: 5, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  requires: ["weaponmaster", "gear-attach", "equip-attach", "triggered-ability", "targeting", "damage"],
  supportNotes: [],
  // 821.1 — [Weaponmaster] is the existing Round 16 play-time pause.
  weaponmaster: true,
  // 148.2: a Unit is not a spell — playing it runs no effect of its own.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      // 383.2.a.1 — "that was uncontrolled": read the pre-Conquer snapshot
      // carried on the event. Never re-derived from the live controllerId.
      condition: battlefieldWasUncontrolled(),
      snapshotSourceObject: true,
      targets: [enemyUnitInBase],
      ruleBasis:
        "473.2.a / 383.4.c.2 / 383.2.a.1 — 'When I conquer a battlefield that was " +
        "uncontrolled, deal damage equal to my Might to an enemy unit in a base.'",
      resolve: (ctx) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const target = targetId === undefined ? undefined : findUnit(ctx.state, targetId);
        // 359.3.e.5: the instruction no longer has a target — never a
        // substitute choice, never an error.
        if (
          targetId === undefined ||
          target === undefined ||
          !isUnitInstance(target) ||
          target.zone !== "base" ||
          target.controllerId === ctx.item.controllerId
        ) {
          ctx.log("Yone: target mistargeted — damage ignored (359.3.e.5)");
          return;
        }
        // 143.2.c: "my Might" is read NOW, as the effective value.
        const source = resolveBoardSourceUnit(ctx.state, ctx.item.instanceId, ctx.item.triggerSourceObjectKey);
        if (!source) {
          ctx.log("Yone: source Might is unavailable — damage ignored (359.3.e.12)");
          return;
        }
        const amount = effectiveMight(ctx.state, source);
        if (amount <= 0) {
          ctx.log("Yone: effective Might is 0 — no damage dealt (143.2.c)");
          return;
        }
        dealDamage(ctx.state, {
          sourceObjectId: `${ctx.item.instanceId}#ability0`,
          sourceType: "ability",
          responsiblePlayerId: ctx.item.controllerId,
          targetUnitId: targetId,
          baseAmount: amount,
          damageProperties: {},
          originatingEffectId: ctx.item.entityId,
        });
        ctx.log(
          `Yone: conquer of an uncontrolled battlefield — dealt ${amount} to ${targetId} ` +
            `(damage now ${findUnit(ctx.state, targetId)?.damage ?? 0}; 143.2.c / 418.6.b)`,
        );
      },
    },
  ],
};

/** "If there are 4 or more units there" — the printed threshold (rad-107-167). */
const BEDEVILING_UNITS_THRESHOLD = 4;

/** Face-up Units at a battlefield, both players (a facedown Hidden card is not a Unit yet). */
function faceUpUnitsAt(state: GameState, battlefieldIndex: number): number {
  const battlefield = state.battlefields[battlefieldIndex];
  if (battlefield === undefined) return 0;
  return battlefield.units.filter((unit) => !unit.hidden).length;
}

/**
 * Bedeviling Stranger — rad-107-167 (RAD, Rare, Chaos). Unit, 2 Energy, Might 2,
 *   "[Hidden] (Hide now for [A] to react with later for [0].)"
 *   "When you play me, choose a battlefield. If there are 4 or more units
 *    there, you may return an enemy unit there to its owner's hand."
 *
 * IMPLEMENTED
 *  - [Hidden]: a keyword supplied by CardInfo (`keywords: ["Hidden"]`); Hide and
 *    playFromHidden are the shared engine paths (hidden.ts, play-from-hidden.ts).
 *  - "When you play me, choose a battlefield": a Location choice (355.10.b /
 *    355.10.d) declared as `requiresBattlefieldChoice`, made at FINALIZATION
 *    (403.2) and read from `ChainItem.battlefieldChoice`.
 *  - "If there are 4 or more units there, you may return an enemy unit there to
 *    its owner's hand": an optional (403.1) single-target ability. The target
 *    group is scoped to the chosen battlefield through `isValidAtBattlefield`
 *    (355.10.b / 355.10.d); a battlefield with fewer than 4 face-up Units offers
 *    no target, so only the decline remains. The threshold is re-checked at
 *    resolution, and a target that has left the battlefield is a no-op.
 *  - The played trigger also fires for a Unit played from facedown
 *    (playFromHidden, 383.4.a): see `collectActionTriggerEvents` in actions.ts.
 *
 * supportNotes: none. Every printed clause above is implemented.
 */
export const BedevilingStranger: CardDefinition = {
  entityId: "Bedeviling Stranger::Unit",
  name: "Bedeviling Stranger",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "hidden", "battlefield-choice"],
  supportNotes: [],
  ruleBasis:
    "rad-107-167: '[Hidden]' / 'When you play me, " +
    "choose a battlefield. If there are 4 or more units there, you may return an " +
    "enemy unit there to its owner's hand.'; 383.4.a (played trigger), 355.9 (target), " +
    "355.10.b / 355.10.d (battlefield choice), 403.1 / 403.2 (may, choice at " +
    "finalization), 811.1 (Hidden), 148.2 (a Unit is not a spell; no effect of its own).",
  // 148.2: a Unit is not a spell — playing it runs no effect of its own.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      optional: true,
      requiresBattlefieldChoice: true,
      targets: [
        {
          description: "an enemy unit at the chosen battlefield",
          countMin: 1,
          countMax: 1,
          sourceZones: ["board"],
          cardTypes: ["Unit"],
          // Enemy, face-up Unit on the board. The battlefield is checked by
          // `isValidAtBattlefield`, which only sees the chosen index there.
          isValid: (state, instanceId, _chosen, controllerId) => {
            for (const battlefield of state.battlefields) {
              const unit = battlefield.units.find((candidate) => candidate.instanceId === instanceId);
              if (unit !== undefined) return !unit.hidden && unit.controllerId !== controllerId;
            }
            return false;
          },
          isValidAtBattlefield: (state, instanceId, battlefieldIndex, controllerId) => {
            if (faceUpUnitsAt(state, battlefieldIndex) < BEDEVILING_UNITS_THRESHOLD) return false;
            const unit = state.battlefields[battlefieldIndex]?.units.find(
              (candidate) => candidate.instanceId === instanceId,
            );
            return unit !== undefined && !unit.hidden && unit.controllerId !== controllerId;
          },
        },
      ],
      resolve: (ctx) => {
        // 403.2: the chosen battlefield rides on the ChainItem; the target was
        // legal at finalization. Either may be absent when the controller
        // declined, but a declined ability never reaches resolution.
        const chosen = ctx.item.battlefieldChoice;
        const targetId = ctx.item.targetInstanceIds[0];
        if (chosen === undefined || targetId === undefined) return;
        // Intervening "If" re-checked at resolution: fewer than 4 face-up Units
        // there means no return happens.
        if (faceUpUnitsAt(ctx.state, chosen) < BEDEVILING_UNITS_THRESHOLD) {
          ctx.log(`Bedeviling Stranger: fewer than ${BEDEVILING_UNITS_THRESHOLD} units at battlefield ${chosen} — no return`);
          return;
        }
        const target = ctx.state.battlefields[chosen]?.units.find(
          (candidate) => candidate.instanceId === targetId,
        );
        // The target left, turned facedown, or changed control: fizzle, no return.
        if (target === undefined || target.hidden || target.controllerId === ctx.item.controllerId) return;
        // "return ... to its owner's hand": moveCardToZone routes by ownerId.
        moveCardToZone(ctx.state, target, "hand");
        ctx.log(`Bedeviling Stranger: returned ${target.instanceId} to its owner's hand (battlefield ${chosen})`);
      },
      ruleBasis:
        "rad-107-167 — 'When you play me, choose a battlefield. If there are 4 or more " +
        "units there, you may return an enemy unit there to its owner's hand.' " +
        "(383.4.a, 355.9, 355.10.d, 403.1, 403.2)",
    },
  ],
};

// ─── First batch (RAD 首批 4 张) ──────────────────────────────

// ─── Supernova (rad-059-167) ──────────────────────────────────

/**
 * Supernova — rad-059-167 (RAD, Uncommon, Order). Spell, 9 Energy + 1 Order
 *   "Deal 10 to a unit. Draw 2."
 *
 * Rule basis:
 *  - 131.2 / 131.3: 9 Energy + 1 Mind Power (the card's own Domain).
 *  - 355.9 / 359.3.e.5: "a unit" targets any Board Unit (either player); a
 *    target gone at resolution is a logged no-op, never a substitute choice.
 *  - 418.6.b: the spell is the damage source; its controller is responsible.
 *  - 143.2.b / 323.4: lethal damage is handled by the trailing Cleanup, not here.
 *  - 158.1 / 431: "Draw 2" is a separate independent instruction — it executes
 *    even when the damage instruction mistargets (the Void Seeker precedent).
 */
export const SUPERNOVA_ENTITY_ID = "Supernova::Spell";

export const Supernova: CardDefinition = {
  entityId: SUPERNOVA_ENTITY_ID,
  name: "Supernova",
  cardType: "Spell",
  cost: { energy: 9, powerAmount: 1, powerDomain: "Mind" },
  targets: [anyBoardUnit],
  requires: ["targeting", "damage", "draw", "burnout", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "rad-059-167 (card face; not in census — RAD unverified against pinned snapshot); " +
    "131.2/131.3 (9 Energy + 1 Mind Power); 355.9/359.3.e.5 (a unit target); " +
    "418.6.b (spell is the damage source); 143.2.b/323.4 (lethal in Cleanup); " +
    "158.1/431 (Draw 2 as an independent instruction)",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    if (targetId !== undefined && boardUnit(state, targetId) !== undefined) {
      dealDamage(state, {
        sourceObjectId: SUPERNOVA_ENTITY_ID,
        sourceType: "spell",
        responsiblePlayerId: item.controllerId,
        targetUnitId: targetId,
        baseAmount: 10,
        damageProperties: {},
        originatingEffectId: SUPERNOVA_ENTITY_ID,
      });
      ctx.log(
        `Supernova: dealt 10 to ${targetId} (damage now ${findUnit(state, targetId)?.damage ?? 0}; 418.6.b)`,
      );
    } else {
      ctx.log("Supernova: target mistargeted — damage instruction ignored (359.3.e.5)");
    }
    // 158.1: "Draw 2" is a separate instruction — it resolves regardless of the target.
    drawCards(state, item.controllerId, 2, ctx.rng);
    ctx.log("Supernova: controller draws 2 (431)");
  },
};

// ─── Storm Raptor (rad-036-167) ───────────────────────────────

/**
 * Storm Raptor — rad-036-167 (RAD, Uncommon, Calm). Unit, 6 Energy, 6 Might, no
 *   "[Deflect] (Opponents must pay [rainbow] to choose me with a spell or
 *    ability.)"
 *   "When a stunned enemy unit here dies, draw 1."
 *
 * IMPLEMENTED: the printed [Deflect] keyword. It is carried by the
 * CardInstance's denormalized `keywords` (from CardLookup, `extractPrintedKeywords`
 * of the plain text), NOT by this definition — the engine reads it through
 * deflect.ts::deflectValueOf and taxes opponent choices through
 * deflectTaxForTargets (809.1.c). Like Banner of Conquest's keywords, nothing
 * about the keyword lives in this definition.
 *
 * NOT IMPLEMENTED: "When a stunned enemy unit here dies, draw 1." The `unitDied`
 * trigger event carries the dead permanent's controller / location / cause, but
 * NOT its Stunned state (stun is cleared by the 124.1 reset on leaving the
 * Board, and DeathRecord does not snapshot it). No primitive exposes "was this
 * dead unit Stunned", so the clause is recorded as a gap and skipped.
 */
export const STORM_RAPTOR_ENTITY_ID = "Storm Raptor::Unit";

export const StormRaptor: CardDefinition = {
  entityId: STORM_RAPTOR_ENTITY_ID,
  name: "Storm Raptor",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["deflect"],
  supportNotes: ["stunned-enemy-dies-draw"],
  ruleBasis:
    "rad-036-167 (card face; not in census — RAD unverified against pinned snapshot); " +
    "809.1/809.1.c (printed Deflect — keyword carried by CardLookup); " +
    "gap: 'When a stunned enemy unit here dies, draw 1.' (unitDied event does not " +
    "carry the dead unit's Stunned state — no primitive)",
  // 148.2: a Unit is not a spell — playing it runs no effect of its own.
  resolve: () => {},
};

// ─── War Scout (rad-008-167) ──────────────────────────────────

/** "a unit" for a Triggered Ability (the played trigger's target pool). */
const anyBoardUnitTrigger: TriggerTargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, _controllerId) =>
    boardUnit(state, instanceId) !== undefined,
};

/**
 * War Scout — rad-008-167 (RAD, Common, Fury). Unit, 3 Energy, 2 Might, no
 *   "[Accelerate] (You may pay [1][Fury] as an additional cost to have me enter
 *    ready.)"
 *   "When you play me, give a unit +2 [M] this turn."
 *
 * Rule basis:
 *  - 805.1.b / 805.2 / 805.6: [Accelerate] is the shared optional additional
 *    cost (accelerate.ts); the cost for this entity is registered in the RAD
 *    opt-in path (registerAccelerateCost("War Scout::Unit", 1 Energy + 1 Fury)).
 *  - 383.4.a: "When you play me" is the `played` trigger.
 *  - 355.9 / 359.3.e.5: "a unit" targets any Board Unit; a gone target is a
 *    logged no-op.
 *  - 143.2.c / 317.2.c: the +2 [M] is a `untilEndOfTurn` modifyMight.
 */
export const WAR_SCOUT_ENTITY_ID = "War Scout::Unit";

export const WarScout: CardDefinition = {
  entityId: WAR_SCOUT_ENTITY_ID,
  name: "War Scout",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: [
    "accelerate",
    "power-payment",
    "triggered-ability",
    "targeting",
    "temporary-modifier",
    "turn-expiration",
  ],
  supportNotes: [],
  ruleBasis:
    "rad-008-167 (card face; not in census — RAD unverified against pinned snapshot); " +
    "805.1.b/805.2/805.6 (Accelerate optional additional cost); " +
    "383.4.a (played trigger); 355.9/359.3.e.5 (a unit target); " +
    "143.2.c/317.2.c (+2 [M] this turn)",
  // 148.2: a Unit is not a spell — playing it runs no effect of its own.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [anyBoardUnitTrigger],
      ruleBasis:
        "rad-008-167 — 'When you play me, give a unit +2 [M] this turn.' " +
        "(383.4.a, 355.9, 143.2.c/317.2.c)",
      resolve: (ctx) => {
        const targetId = ctx.item.targetInstanceIds[0];
        if (targetId === undefined || boardUnit(ctx.state, targetId) === undefined) {
          ctx.log("War Scout: target mistargeted — +2 Might instruction ignored (359.3.e.5)");
          return;
        }
        modifyMight(ctx.state, targetId, 2, "untilEndOfTurn", ctx.item.entityId, ctx.item.instanceId);
        ctx.log(`War Scout: ${targetId} gets +2 Might this turn (143.2.c/317.2.c)`);
      },
    },
  ],
};

// ─── Hunker Down (rad-034-167) ────────────────────────────────

/** "a friendly unit" — a Board Unit controlled by the spell's controller. */
const friendlyBoardUnit: TargetSpec = {
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

/**
 * Hunker Down — rad-034-167 (RAD, Uncommon, Calm). Spell, 1 Energy, no Power.
 *   "[Reaction] (Play any time, even before spells and abilities resolve.)"
 *   "Ready a friendly unit. It can't move this turn. Draw 1."
 *
 * Rule basis:
 *  - 159.2.b / 338.1.a.2: [Reaction] -> `timing: ["reaction"]`.
 *  - 355.9 / 359.3.e.5: "a friendly unit" targets a Board Unit the controller
 *    owns; a gone target is a logged no-op.
 *  - 416.1 / 416.1.b / 415.1.c: Ready via effects.ts::readyUnit (already-ready
 *    is a no-op, "can't be readied" is honoured).
 *  - 431: "Draw 1" via drawCards.
 *  - "It can't move this turn." is the instance-level restriction already used by
 *    Vex Apathetic: `CardInstance.cannotMoveThisTurn = true`, read by both move
 *    enumeration and validation (actions.ts::unitCannotMoveThisTurn), cleared at
 *    the Ending Phase (turn.ts::clearCannotMoveThisTurn; 317.2.c). No new state
 *    field is added. It is set whether or not the Ready was a no-op (independent
 *    instructions); a gone target sets nothing (359.3.e.5).
 */
export const HUNKER_DOWN_ENTITY_ID = "Hunker Down::Spell";

export const HunkerDown: CardDefinition = {
  entityId: HUNKER_DOWN_ENTITY_ID,
  name: "Hunker Down",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 1, powerAmount: 0, powerDomain: "Calm" },
  targets: [friendlyBoardUnit],
  requires: ["targeting", "reaction", "ready", "draw", "burnout", "cannot-move-this-turn"],
  supportNotes: [],
  ruleBasis:
    "rad-034-167 (card face; not in census — RAD unverified against pinned snapshot); " +
    "159.2.b/338.1.a.2 (Reaction timing); 355.9/359.3.e.5 (a friendly unit target); " +
    "416.1/416.1.b/415.1.c (Ready); 431 (Draw 1); " +
    "317.2.c (\"It can't move this turn.\" — cannotMoveThisTurn, expires at end of turn)",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : boardUnit(state, targetId);
    if (targetId !== undefined && unit !== undefined) {
      const readied = readyUnit(state, targetId);
      ctx.log(
        `Hunker Down: ${targetId} ${readied ? "readied" : "already ready (no-op)"} (416.1)`,
      );
      // "It can't move this turn." — the same instance flag Vex Apathetic sets (317.2.c).
      unit.cannotMoveThisTurn = true;
      ctx.log(`Hunker Down: ${targetId} cannotMoveThisTurn = true — expires end of turn (317.2.c)`);
    } else {
      ctx.log("Hunker Down: target mistargeted — Ready instruction ignored (359.3.e.5)");
    }
    // "It can't move this turn." is NOT implemented (supportNotes), then "Draw 1".
    drawCards(state, item.controllerId, 1, ctx.rng);
    ctx.log("Hunker Down: controller draws 1 (431)");
  },
};

/**
 * Targets of an Activated Ability while it resolves, read straight off the
 * ChainItem the ability is resolving from (the `activateAbility` action's
 * targetInstanceIds ride the Chain item; ctx.targetInstanceIds is the
 * immediate path, this is the fallback for the 377.3 Chain route).
 */
function activatedChainTargets(state: GameState, instanceId: string): string[] {
  const item = [...state.chain].reverse().find(
    (candidate) => candidate.instanceId === instanceId && candidate.itemType === "activatedAbility",
  );
  return [...(item?.targetInstanceIds ?? [])];
}

// ─── Second batch (RAD 第二批 4 张) ──────────────────────────

// ─── Wrath of the Freljord (rad-077-167) ─────────────────────

/**
 * Wrath of the Freljord — rad-077-167 (RAD, Common, Body). Unit, 9 Energy, no
 *   "I enter ready."
 *   "[Shield 3] (+3 :rb_might: while I'm a defender.)"
 *
 * Rule basis:
 *  - 143.4: "I enter ready." is the `entersReady` entry-state replacement
 *    (actions.ts::applyPlayUnit), the same flag Arena Kingpin / Daisy use.
 *  - 814.1 / 814.1.b.2 / 814.1.c / 814.1.d: "[Shield 3]" is a passive keyword;
 *    its printed value (X = 3) is registered in shield.ts::SHIELD_VALUES via
 *    registerShieldValue, and effects.ts::effectiveMight adds it only while
 *    the Unit is a defender. Nothing about the keyword lives in this definition
 *    (same as Banner of Conquest's keywords, carried by CardLookup).
 */
export const WRATH_OF_THE_FRELJORD_ENTITY_ID = "Wrath of the Freljord::Unit";

export const WrathOfTheFreljord: CardDefinition = {
  entityId: WRATH_OF_THE_FRELJORD_ENTITY_ID,
  name: "Wrath of the Freljord",
  cardType: "Unit",
  cost: { energy: 9, powerAmount: 0, powerDomain: "Body" },
  // 143.4: "I enter ready." — the entry-state replacement, not a trigger.
  entersReady: true,
  targets: [],
  // [Shield] is a passive keyword (not a `requires` tag, per cards-b3a-static-units);
  // "I enter ready" needs no tag either (entersReady is a definition field).
  requires: [],
  supportNotes: [],
  ruleBasis:
    "rad-077-167 (card face; not in census — RAD unverified against pinned snapshot); " +
    "143.4 ('I enter ready' entry-state replacement); " +
    "814.1/814.1.b.2/814.1.c/814.1.d ([Shield 3] = +3 [M] while a defender)",
  // 148.2: a Unit is not a spell — playing it runs no effect of its own.
  resolve: () => {},
};

// ─── Pitiless Stalker (rad-104-167) ──────────────────────────

/**
 * Pitiless Stalker — rad-104-167 (RAD, Uncommon). Unit, 5 Energy, 1 Power,
 *   ":rb_exhaust:: [Stun] an enemy unit. (It doesn't deal combat damage this turn.)"
 *
 * DATA NOTE — the card's `classification.domain` is EMPTY ([]) in BOTH
 * rad-20261031.json and official-gallery-20261031.json, yet it prints
 * `power: 1`. A Power cost needs a Domain; following the Neeko (rad-167-167)
 * precedent — a RAD card whose "Colorless" domain is the engine's "Universal"
 * (rainbow, 163.2.b) — the empty domain is modelled as `powerDomain:
 * "Universal"` (one Power of any Domain). Recorded as a data gap, not invented
 * rules text.
 *
 * Rule basis:
 *  - 377.1 / 377.3: ":rb_exhaust:: [Stun] an enemy unit" is an Activated
 *    Ability (cost before ":", effect after); registered via
 *    activated.ts::registerActivatedAbilities with `costExhaust: true`.
 *  - 416.2 / 143.3: the [Exhaust] cost exhausts the source on activation.
 *  - 424.1 / 423.1.a.1: [Stun] via stun.ts::stunUnit (repeat Stun is a no-op).
 *  - 355.9 / 403.2: "an enemy unit" is one enemy Board Unit target
 *    (scope "enemy", location "board").
 */
export const PITILESS_STALKER_ENTITY_ID = "Pitiless Stalker::Unit";

export const PitilessStalker: CardDefinition = {
  entityId: PITILESS_STALKER_ENTITY_ID,
  name: "Pitiless Stalker",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Chaos" },
  targets: [],
  requires: ["exhaust", "stun"],
  supportNotes: [],
  ruleBasis:
    "rad-104-167 (card face; not in census — RAD unverified against pinned snapshot); " +
    "377.1/377.3 (activated ability); 416.2/143.3 ([Exhaust] cost); " +
    "424.1/423.1.a.1 (Stun an enemy unit); 355.9/403.2 (enemy Board Unit target); " +
    "163.2.b (printed Chaos Power (verified official face))",
  // 148.2: a Unit is not a spell — playing it runs no effect of its own.
  resolve: () => {},
};

// ─── Party Crasher (rad-122-167) ─────────────────────────────

/**
 * Party Crasher — rad-122-167 (RAD, Common, Order). Unit, 9 Energy, 1 Order
 *   "I cost :rb_energy_1: less for each exhausted unit you control."
 *   "[Tank] (I must be assigned combat damage first.)"
 *
 * IMPLEMENTED:
 *  - 815.1 / 815.1.b / 815.1.c: [Tank] is a passive combat keyword carried by
 *    the CardInstance's denormalized `keywords` (CardLookup); tank.ts reads it
 *    through hasTank/damageAssignmentPriority. `requires: ["tank"]`.
 *
 */
export const PARTY_CRASHER_ENTITY_ID = "Party Crasher::Unit";

export const PartyCrasher: CardDefinition = {
  entityId: PARTY_CRASHER_ENTITY_ID,
  name: "Party Crasher",
  cardType: "Unit",
  cost: { energy: 9, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  playEnergyDiscount: { source: "self", cardType: "Unit", energy: 1, minimumEnergy: 0, perExhaustedFriendlyUnit: true },
  requires: ["tank", "cost-modification"],
  supportNotes: [],
  ruleBasis:
    "rad-122-167 (card face; not in census — RAD unverified against pinned snapshot); " +
    "815.1/815.1.b/815.1.c ([Tank]); " +
    "I cost [1] less for each exhausted unit you control.",
  // 148.2: a Unit is not a spell — playing it runs no effect of its own.
  resolve: () => {},
};

// ─── Ephemeral Ward (rad-039-167) ────────────────────────────

/**
 * Ephemeral Ward — rad-039-167 (RAD, Rare, Calm). Gear, 4 Energy, 2 Calm
 *   "Your units have +2 :rb_might:."
 *   "When you play a unit, kill this."
 *
 * Rule basis:
 *  - 148.1.a.1 / 149.1: non-equippable Gear (no [Equip] printed) — the same
 *    `gear.equippable: false` placeholder Banner of Conquest uses.
 *  - 143.2 / 124.1: "Your units have +2 [M]" is a static/permanent Might aura,
 *    registered via permanent-modifier.ts::registerPermanentMightAura with the
 *    "allFriendlyUnits" scope (the source is a Gear, so it never includes
 *    itself). Read live from effectiveMight(); no stored modifier.
 *  - 383.4.a / 383.4.a.2: "When you play a unit" is the `unitPlayed` trigger
 *    (NOT `played` — that is "when you play me"; a Gear is never the played
 *    Unit). "You" = the source's controller (triggers.ts matches event.playerId
 *    to source.controllerId).
 *  - 148.1.a.4 / 429.1: "kill this" for a Gear is gear.ts::killGear (routes to
 *    the owner's Trash, 124 reset, detaches if attached).
 */
export const EPHEMERAL_WARD_ENTITY_ID = "Ephemeral Ward::Gear";

export const EphemeralWard: CardDefinition = {
  entityId: EPHEMERAL_WARD_ENTITY_ID,
  name: "Ephemeral Ward",
  cardType: "Gear",
  cost: { energy: 4, powerAmount: 2, powerDomain: "Calm" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Calm" },
    equippable: false,
  },
  targets: [],
  requires: ["gear", "permanent-modifier", "triggered-ability", "kill"],
  supportNotes: [],
  ruleBasis:
    "rad-039-167 (card face; not in census — RAD unverified against pinned snapshot); " +
    "143.2/124.1 ('Your units have +2 [M]' static aura, allFriendlyUnits); " +
    "383.4.a/383.4.a.2 ('When you play a unit' = unitPlayed); " +
    "148.1.a.4/429.1 ('kill this' Gear = killGear)",
  // Gear never resolves as a Chain item (148.1.a.1); the aura is a
  // permanent-modifier read and the self-kill is a triggered ability.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: UNIT_PLAYED_TRIGGER_WHEN,
      ruleBasis:
        "rad-039-167 — 'When you play a unit, kill this.' (383.4.a unitPlayed; " +
        "148.1.a.4 killGear)",
      resolve: (ctx) => {
        const gear = findBoardCard(ctx.state, ctx.item.instanceId);
        if (gear === undefined || gear.cardType !== "Gear") {
          ctx.log("Ephemeral Ward: source no longer on board — no self-kill (383.2.c.2)");
          return;
        }
        killGear(ctx.state, gear, "ephemeral-ward-self-kill");
        ctx.log(`Ephemeral Ward: a unit was played — killed ${gear.instanceId} (148.1.a.4)`);
      },
    },
  ],
};

// ─── Third batch (RAD 第三批 4 张) ──────────────────────────

/** Every face-up Board Unit (both players' bases and battlefields). */
function allBoardUnits(state: GameState): CardInstance[] {
  const out: CardInstance[] = [];
  for (const player of state.players) {
    for (const unit of player.base) {
      if (!unit.hidden && isUnitInstance(unit)) out.push(unit);
    }
  }
  for (const bf of state.battlefields) {
    for (const unit of bf.units) {
      if (!unit.hidden && isUnitInstance(unit)) out.push(unit);
    }
  }
  return out;
}

// ─── Titanic Shrine (rad-089-167) ───────────────────────────

/**
 * Titanic Shrine — rad-089-167 (RAD, Rare, Body). Gear, 3 Energy, no Power, no
 *   "When you play a unit with Might greater than each other unit on the board,
 *    exhaust me to draw 1."
 *
 * Rule basis:
 *  - 148.1.a.1 / 149.1: a Gear with no [Equip] printed is non-equippable — the
 *    same `gear.equippable: false` placeholder Banner of Conquest uses.
 *  - 383.4.a / 383.4.a.2: "When you play a unit" is the `unitPlayed` trigger
 *    (NOT `played` — a Gear is never the played Unit). "You" = the source's
 *    controller (triggers.ts matches event.playerId to source.controllerId).
 *  - 383.2.a.1: "with Might greater than each other unit on the board" is an
 *    additional statement INSIDE the Trigger Condition, read from the played
 *    Unit's effective Might (143.2.c) against every other face-up Board Unit.
 *  - The mandatory instruction exhausts the Gear at finalization (416.2).
 *    Its controller draws one card when the paid ability resolves (431).
 */
export const TITANIC_SHRINE_ENTITY_ID = "Titanic Shrine::Gear";

export const TitanicShrine: CardDefinition = {
  entityId: TITANIC_SHRINE_ENTITY_ID,
  name: "Titanic Shrine",
  cardType: "Gear",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Body" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Body" },
    equippable: false,
  },
  targets: [],
  requires: ["gear", "triggered-ability", "exhaust", "draw", "burnout"],
  supportNotes: [],
  ruleBasis:
    "rad-089-167 (not in census — RAD unverified against " +
    "pinned snapshot); 148.1.a.1/149.1 (non-equippable Gear); " +
    "383.4.a/383.4.a.2 ('when you play a unit' = unitPlayed); " +
    "383.2.a.1 ('with Might greater than each other unit on the board' is part of the " +
    "trigger condition); 143.2.c (effective Might read at evaluation); 431 (Draw 1); " +
    "416.2 (exhaust this Gear at finalization).",
  // Gear never resolves as a Chain item; the draw/exhaust is a triggered ability.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: UNIT_PLAYED_TRIGGER_WHEN,
      snapshotSourceObject: true, costWithinInstruction: { kind: "exhaustSelf" },
      condition: (state, _source, event) => {
        if (event?.kind !== "unitPlayed") return false;
        const played = findUnit(state, event.instanceId);
        if (played === undefined) return false;
        const playedMight = effectiveMight(state, played);
        for (const other of allBoardUnits(state)) {
          if (other.instanceId === played.instanceId) continue;
          if (effectiveMight(state, other) >= playedMight) return false;
        }
        return true;
      },
      ruleBasis:
        "rad-089-167 — 'When you play a unit with Might greater than each other unit on the board, " +
        "exhaust me to draw 1.' (383.4.a unitPlayed; 383.2.a.1 dominance condition; 143.2.c)",
      effects: [{ op: "draw", count: 1 }],
    },
  ],
};

// ─── Resplendent Rostrum (rad-046-167) ──────────────────────

/**
 * Resplendent Rostrum — rad-046-167 (RAD, Epic, Calm). Gear, 8 Energy, 1 Calm
 *   "[T]: Draw 1 and channel 1 rune exhausted."
 *   "When I become exhausted, give a friendly unit +3 [M] this turn."
 *
 * IMPLEMENTED — the activated ability:
 *  - 377.1/377.3: "[T]: Draw 1 and channel 1 rune exhausted." is an Activated
 *    Ability (cost before ":", effect after), registered via
 *    activated.ts::registerActivatedAbilities with `costExhaust: true` (143.3 —
 *    the source Gear is exhausted as the cost). The source is a Gear in its
 *    controller's Base (controlledActivatedAbilitySources admits Gear).
 *  - 431: "Draw 1" via drawCards. ActivatedAbilityContext carries no RNG, so the
 *    draw follows the Poro Snax precedent (cards-r82-activated.ts) and draws
 *    without a randomized Burn-Out recycle; recorded as a supportNote.
 *  - 431.1/431.2/431.2.a: "channel 1 rune exhausted" via
 *    resources.ts::channelRunes(player, 1, { arriveExhausted: true }).
 *
 * NOT IMPLEMENTED (BLOCKED): "When I become exhausted, give a friendly unit +3
 * [M] this turn." There is no "became exhausted" trigger event in the engine's
 * TriggerEvent vocabulary — Exhaust is a state write with no producer, so the
 * clause cannot be represented without inventing a new event shape. Recorded as
 * a supportNote, never faked.
 */
export const RESPLENDENT_ROSTRUM_ENTITY_ID = "Resplendent Rostrum::Gear";

export const ResplendentRostrum: CardDefinition = {
  entityId: RESPLENDENT_ROSTRUM_ENTITY_ID,
  name: "Resplendent Rostrum",
  cardType: "Gear",
  cost: { energy: 8, powerAmount: 1, powerDomain: "Calm" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Calm" },
    equippable: false,
  },
  targets: [],
  requires: ["gear", "exhaust", "draw", "burnout", "channel-rune"],
  supportNotes: ["activated-ability-rng-context", "became-exhausted-trigger"],
  ruleBasis:
    "rad-046-167 (not in census — RAD unverified against " +
    "pinned snapshot); 148.1.a.1/149.1 (non-equippable Gear); " +
    "377.1/377.3 (activated ability); 143.3/416.2 ([T] exhaust cost); " +
    "431 (Draw 1); 431.1/431.2/431.2.a (channel 1 rune exhausted); " +
    "gap: 'When I become exhausted, give a friendly unit +3 [M] this turn.' (no " +
    "became-exhausted trigger event — UnsupportedRule)",
  // Gear never resolves as a Chain item; the activated ability is registered below.
  resolve: () => {},
};

// ─── K'Sante (rad-045-167) ───────────────────────────────────

/** "a unit you control here" — a friendly Unit at the source's Battlefield. */
const friendlyUnitAtSourceBattlefield: TriggerTargetSpec = {
  description: "a unit you control here",
  countMin: 1,
  countMax: 1,
  // 355.10.a: "here" narrows the pool to Battlefield units. No `cardTypes`
  // restriction: findTriggerTargetCard (the cardTypes authority) only resolves
  // "board"/"trash"/"allTrashes", so a Battlefield-location spec must express
  // the Unit requirement in `isValid` instead (the same Yone precedent).
  sourceZones: ["battlefield"],
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    if (unit === undefined || !isUnitInstance(unit)) return false;
    if (unit.zone !== "battlefield") return false;
    if (unit.hidden === true) return false;
    return unit.controllerId === controllerId;
  },
};

/**
 * K'Sante — rad-045-167 (RAD, Epic, Calm). Unit, 4 Energy, 1 Calm Power, Might
 *   "[Shield] (+1 [M] while I'm a defender.)"
 *   "When I attack or defend, double the [Shield] of a unit you control here
 *    this turn."
 *
 * IMPLEMENTED:
 *  - 814.1.b.3: "[Shield]" (omitted X = 1) — registered via shield.ts::
 *    registerShieldValue(K'Sante::Unit, 1); nothing about the keyword lives in
 *    this definition (same as Banner of Conquest's keywords, via CardLookup).
 *  - 383.4.e.2: "When I attack" is the `attacked` trigger (the source gains the
 *    Attacker designation). The "here" battlefield is the source's own.
 *  - 355.9/403.2: "a unit you control here" is a friendly Unit target at the
 *    source's battlefield. Resolution re-checks the battlefield and controller
 *    (359.3.e.5: a target that left is a logged no-op).
 *  - 814.2: "double the [Shield]" is the sum-preserving composition shieldValue
 *    (read current total) + grantShield (grant that amount until end of turn).
 *    If the target has no Shield, nothing is granted.
 *
 * P2-4: the existing Unit `defend` event binds the second half, and
 * `scopeToSourceBattlefield` enforces "here" when choosing the target.
 */
export const K_SANTE_ENTITY_ID = "K'Sante, Dauntless::Unit";

export const KSante: CardDefinition = {
  entityId: K_SANTE_ENTITY_ID,
  name: "K'Sante, Dauntless",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requires: ["shield", "triggered-ability", "targeting", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "rad-045-167 (not in census — RAD unverified against " +
    "pinned snapshot); 814.1/814.1.b.3 ([Shield], omitted X = 1); " +
    "383.4.e.2 ('when I attack' = attacked trigger); " +
    "355.9/403.2/359.3.e.5 (friendly unit at the source's battlefield); " +
    "814.2 ('double the Shield' = shieldValue + grantShield until end of turn); " +
    "core-20261009: attack and defend bindings share the scoped Shield resolver",
  // 148.2: a Unit is not a spell — playing it runs no effect of its own.
  resolve: () => {},
  triggeredAbilities: (["attacked", "defend"] as const).map(when => ({
      when,
      targets: [{ ...friendlyUnitAtSourceBattlefield, scopeToSourceBattlefield: true }],
      ruleBasis:
        "rad-045-167 — 'When I attack or defend, double the [Shield] of a unit you control here this turn.' " +
        "(383.4.e.2, 355.9, 814.2)",
      resolve: (ctx) => {
        const source = findUnit(ctx.state, ctx.item.instanceId);
        const targetId = ctx.item.targetInstanceIds[0];
        if (source === undefined || targetId === undefined) return;
        const target = findUnit(ctx.state, targetId);
        // 359.3.e.5 / "you control here" re-checked at resolution.
        if (
          target === undefined ||
          !isUnitInstance(target) ||
          target.zone !== "battlefield" ||
          target.controllerId !== ctx.item.controllerId ||
          target.battlefieldIndex !== source.battlefieldIndex
        ) {
          ctx.log("K'Sante: target mistargeted — double Shield ignored (359.3.e.5)");
          return;
        }
        const current = shieldValue(ctx.state, target);
        if (current <= 0) {
          ctx.log("K'Sante: target has no Shield — nothing to double (814.2)");
          return;
        }
        grantShield(ctx.state, targetId, current, "untilEndOfTurn", ctx.item.entityId, ctx.item.instanceId);
        ctx.log(`K'Sante: doubled ${targetId}'s Shield (+${current} this turn; 814.2)`);
      },
    })),
};

// ─── Exemplar of Demacia (rad-155-167) ──────────────────────

/**
 * Exemplar of Demacia — rad-155-167 (RAD, Rare, Body/Order). Legend (NOT a
 *   "When you play a gear with [Deploy], you may exhaust me and pay [A] to move
 *    a friendly unit to that battlefield."
 *
 * IMPLEMENTED (a triggered Legend; the Legend is a Legend-zone source, 174.2.b):
 *  - 383.4.a / P1: `cardPlayed` fires for the played Gear; "you" = the controller (383.2.a.1).
 *  - 830.1.b / 830.3: "a gear with [Deploy]" reads the played Gear's own keyword (hasDeploy, on the Board instance).
 *  - 204.1.c / 404.1.b.1 / 405.1: "you may exhaust me and pay [A]" is ONE optional base cost
 *    (`exhaustSelf` + 1 Power of Universal Domain, 135.2.e.5.a), answered by chooseTriggerCost, paid together or not at all.
 *  - 359.3.f.3: "that battlefield" = the event's captured Battlefield, even after the Gear leaves the Board.
 *  - 355.10.a: the friendly Unit is chosen at RESOLUTION (sequential choice `moveFriendlyUnitThere`). A unique
 *    candidate is no choice; zero candidates means the ability does nothing. The choice is mandatory (no null).
 *  - 355.4.a: a Unit already at that Battlefield is not a candidate. The move is an effect Move (moveUnitByEffect):
 *    it does not exhaust the unit (144.2 applies only to Standard Moves).
 *
 * The ability opts into event-Battlefield capture, so unrelated cardPlayed triggers retain their serialization.
 */
export const EXEMPLAR_OF_DEMACIA_ENTITY_ID = "Exemplar of Demacia::Legend";

/** "When you play a gear with [Deploy]" — the played Gear is a Deploy Gear played by the Legend's controller. */
function exemplarDeployGearPlayed(state: GameState, source: { controllerId: number }, event: unknown): boolean {
  const e = event as { kind?: string; cardType?: string; playerId?: number; sourceInstanceId?: string; battlefieldIndex?: number } | undefined;
  if (!e || e.kind !== "cardPlayed" || e.cardType !== "Gear" || e.playerId !== source.controllerId) return false;
  if (e.battlefieldIndex === undefined || e.sourceInstanceId === undefined) return false;
  const gear = findBoardInstance(state, e.sourceInstanceId);
  return gear !== undefined && hasDeploy(gear);
}

export const ExemplarOfDemacia: CardDefinition = {
  entityId: EXEMPLAR_OF_DEMACIA_ENTITY_ID,
  name: "Exemplar of Demacia",
  cardType: "Legend",
  // A Legend is not played, so it has no printed play cost (0/0 placeholder).
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["triggered-ability", "exhaust"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: rad-155-167; 'When you play a gear with [Deploy], you may exhaust me " +
    "and pay [A] to move a friendly unit to that battlefield.' — 383.4.a / P1 (cardPlayed), 830.1.b / 830.3 (Deploy), " +
    "174.2.b / 384.2 (Legend Zone source), 383.2.a.1 ('you'), 403.1 / 404.1.b.1 / 405.1 (one optional base cost), " +
    "416.2 (exhaust me), 135.2.e.5.a ([A] is Power of any Domain), 355.10.a (friendly unit chosen at resolution), " +
    "355.4.a (not already at that battlefield), 359.3.e.5 (no legal unit: no effect).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: CARD_PLAYED_TRIGGER_WHEN,
      captureEventBattlefield: true,
      includesTokenPlays: true,
      sourceZone: "legendZone",
      optional: true,
      cost: { energy: 0, powerAmount: 1, powerDomain: "Universal", exhaustSelf: true },
      // 355.4.a: the cost is offered only while a friendly unit can actually move to that battlefield.
      costViable: (state: GameState, item: ChainItem) => {
        const battlefieldIndex = item.triggerEventBattlefieldIndex;
        return battlefieldIndex !== undefined && friendlyUnitsMoveCandidates(state, item.controllerId, battlefieldIndex).length > 0;
      },
      condition: (state, source, event) => exemplarDeployGearPlayed(state, source, event),
      ruleBasis:
        "core-20261009: rad-155-167 — 'When you play a gear with [Deploy], you may exhaust me and pay [A] to move a friendly " +
        "unit to that battlefield.' (383.4.a / P1, 830.1.b, 174.2.b, 403.1, 404.1.b.1, 405.1, 135.2.e.5.a, 355.10.a, 355.4.a)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const battlefieldIndex = item.triggerEventBattlefieldIndex;
        if (battlefieldIndex === undefined) {
          throw new Error("Exemplar of Demacia: played Gear's battlefield was not captured (359.3.f.3)");
        }
        if (item.sequentialChoiceAnswered === true) {
          // Resumed after the `moveFriendlyUnitThere` pause: move exactly the recorded unit, if it is still a candidate.
          const chosenId = item.sequentialChoiceInstanceId;
          const chosen = chosenId === undefined
            ? undefined
            : friendlyUnitsMoveCandidates(state, item.controllerId, battlefieldIndex).find((u) => u.instanceId === chosenId);
          if (chosen === undefined) {
            ctx.log("Exemplar of Demacia: chosen unit no longer valid — no move (359.3.e.5)");
            return;
          }
          moveUnitByEffect(state, chosen.instanceId, battlefieldIndex, "effectMove"); // 355.10.a / 355.4.a
          ctx.log(`Exemplar of Demacia: moved ${chosen.instanceId} to battlefield ${battlefieldIndex}`);
          return;
        }
        const candidates = friendlyUnitsMoveCandidates(state, item.controllerId, battlefieldIndex);
        if (candidates.length === 0) {
          ctx.log("Exemplar of Demacia: no friendly unit can move there — no effect (359.3.e.5)");
          return;
        }
        if (candidates.length === 1) {
          // Exactly one candidate: the choice is forced, no decision exists.
          moveUnitByEffect(state, candidates[0]!.instanceId, battlefieldIndex, "effectMove");
          ctx.log(`Exemplar of Demacia: moved ${candidates[0]!.instanceId} to battlefield ${battlefieldIndex}`);
          return;
        }
        // 355.10.a: the controller chooses at resolution (after the cost); the engine never picks.
        beginMoveFriendlyUnitThereChoice(state, item.chainItemId, item.controllerId, battlefieldIndex);
        ctx.log("Exemplar of Demacia: the controller chooses a friendly unit to move (355.10.a)");
        throw new DiscardPauseSignal();
      },
    },
  ],
};

// ─── Fourth batch (RAD 第四批 3 张) ──────────────────────────

/**
 * Ahri — rad-038-167 (RAD, Rare, Calm). Unit, 4 Energy, 1 Calm Power, Might 4.
 * Also printed as rad-sp1-005 (Showcase, identical mechanics, reminder text
 *   "[Disarm] (When I attack, give an enemy unit here -1 [M] this turn.)"
 *   "When you reduce the Might of an enemy unit here by 1 or more, give me
 *    +1 [M] this turn."
 *
 * IMPLEMENTED:
 *  - 831.1 / 831.1.b / 831.1.c.3 / 831.1.d: [Disarm] with an omitted X = 1. The
 *    keyword travels on the CardInstance's denormalized `keywords` (CardLookup);
 *    triggers.ts detects the Attack Trigger and queues it as a `triggerKeyword:
 *    "disarm"` entry, resolved by disarm.ts::resolveDisarmTrigger to "-1 [M]
 *    this turn" on an enemy unit here. `requires: ["disarm"]`.
 *
 */
export const AHRI_ENTITY_ID = "Ahri::Unit";

export const Ahri: CardDefinition = {
  entityId: AHRI_ENTITY_ID,
  name: "Ahri",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requires: ["disarm", "triggered-ability"],
  supportNotes: [],
  triggeredAbilities: [{
    when: "youReduceEnemyMightHere",
    ruleBasis: "rad-038-167 / 383.2 / 317.2.c",
    effects: [{ op: "modifyMight", amount: 1, duration: "untilEndOfTurn", target: implicitTarget("self", "this unit") }],
  }],
  ruleBasis:
    "rad-038-167 (not in census — RAD unverified against " +
    "pinned snapshot; also printed as rad-sp1-005 Showcase with elided reminder text); " +
    "831.1/831.1.b/831.1.c.3/831.1.d ([Disarm], omitted X = 1, Attack Trigger via the " +
    "keyword pipeline); 383.4.e.2 (Attack Trigger); " +
    "383.2 / 317.2.c (one temporary Might per qualifying reduction)",
  // 148.2: a Unit is not a spell — playing it runs no effect of its own. The
  // [Disarm] clause is a keyword, not a definition-level triggered ability.
  resolve: () => {},
};

/**
 * Bloodscent Swarm — rad-080-167 (RAD, Uncommon, Body). Unit, 8 Energy, 2 Body
 *   "I cost :rb_energy_2: less for each battlefield you've conquered this turn."
 *
 * P2-3: the existing `conqueredFields` turn ledger now supplies the printed
 * count to `ledgerCostReduction`. The scoring producer records each field once
 * per turn (470); the discount reads the controller's ledger and reduces only Energy.
 */
export const BLOODSCENT_SWARM_ENTITY_ID = "Bloodscent Swarm::Unit";

export const BloodscentSwarm: CardDefinition = {
  entityId: BLOODSCENT_SWARM_ENTITY_ID,
  name: "Bloodscent Swarm",
  cardType: "Unit",
  cost: { energy: 8, powerAmount: 2, powerDomain: "Body" },
  targets: [],
  requires: ["cost-modification", "conditional"],
  ledgerCostReduction: { fact: "conqueredFields", energy: 2, power: 0 },
  supportNotes: [],
  ruleBasis:
    "core-20261009: rad-080-167 / 356.4, 473.2.a, 317.2.c — I cost 2 Energy less for each battlefield " +
    "you've conquered this turn; existing turn-stamped conqueredFields ledger, Energy only, minimum zero.",
  // 148.2: a Unit is not a spell — playing it runs no effect of its own, and
  // its only printed text is the live cost-reduction declaration above.
  resolve: () => {},
};

/**
 * Life from Stone — rad-029-167 (RAD, Common, Calm). Spell, 1 Energy, 0 Power.
 *   "[Reaction] (Play any time, even before spells and abilities resolve.)"
 *   "As an additional cost to play this, exhaust a friendly unit."
 *   "Draw 1 and channel 1 rune exhausted."
 *
 * IMPLEMENTED (fully):
 *  - 159.2.b / 813.1.c: printed [Reaction] timing — `timing: ["reaction"]`,
 *    legal in every Open State and in a Closed State (338.1.a.2).
 *  - 131.2 / 356.1 / 416.2: "As an additional cost to play this, exhaust a
 *    friendly unit." is a MANDATORY `additionalCost: { kind: "exhaust-unit",
 *    optional: false }` — paid through actions.ts::openPlayAdditionalCost →
 *    additional-cost.ts::payExhaustUnit BEFORE finalization. 422.3: with no
 *    ready friendly Unit the play is refused outright (not offered).
 *  - 431: "Draw 1" via drawCards (Burn Out aware).
 *  - 431.1/431.2/431.2.a: "channel 1 rune exhausted" via
 *    resources.ts::channelRunes(player, 1, { arriveExhausted: true }).
 */
export const LIFE_FROM_STONE_ENTITY_ID = "Life from Stone::Spell";

export const LifeFromStone: CardDefinition = {
  entityId: LIFE_FROM_STONE_ENTITY_ID,
  name: "Life from Stone",
  cardType: "Spell",
  timing: ["reaction"],
  cost: {
    energy: 1,
    powerAmount: 0,
    powerDomain: "Calm",
    additionalCost: { kind: "exhaust-unit", optional: false },
  },
  targets: [],
  requires: ["reaction", "additional-cost", "draw", "burnout", "channel-rune"],
  supportNotes: [],
  ruleBasis:
    "rad-029-167 (not in census — RAD unverified against " +
    "pinned snapshot); 159.2.b/813.1.c ([Reaction]); " +
    "131.2/356.1/416.2 ('As an additional cost to play this, exhaust a friendly unit.' " +
    "= mandatory exhaust-unit additional cost paid before finalization); 422.3 " +
    "(unpayable required cost refuses the play); 431 (Draw 1); " +
    "431.1/431.2/431.2.a (channel 1 rune exhausted)",
  resolve: (ctx) => {
    drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
    const channeled = channelRunes(ctx.state, ctx.item.controllerId, 1, {
      arriveExhausted: true,
    });
    ctx.log(
      `Life from Stone: player ${ctx.item.controllerId} draws 1 and channels ` +
        `${channeled.length} rune(s) exhausted (431/431.2.a)`,
    );
  },
};

// ─── Fifth batch (RAD 第五批 4 张) ──────────────────────────

// ─── Bilgewater Tracker (rad-003-167) ───────────────────────

/** "up to 2 units" — any face-up Board Unit (355.9 / 355.13: zero allowed). */
const upToTwoAnyBoardUnits: TriggerTargetSpec = {
  description: "up to 2 units",
  countMin: 0,
  countMax: 2,
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

/**
 * Bilgewater Tracker — rad-003-167 (RAD, Common, Fury). Unit, 3 Energy, 3
 *   "When you play me, deal 1 to each of up to 2 units."
 *
 * Rule basis:
 *  - 383.4.a / 383.4.a.2: "When you play me" is the `played` trigger.
 *  - 355.9 / 355.13: "up to 2 units" is a variable-count target group
 *    (countMin 0 / countMax 2) over any Board Unit — the same "up to N"
 *    trigger shape as Kinkou Monk (cards-trigger-up-to-n.ts). "each of"
 *    means the damage instruction runs once per chosen target (158.1), and a
 *    target gone at resolution is skipped, never substituted (359.3.e.5).
 *  - 418.6.b / 323.4: the ability is the damage source; its controller is
 *    responsible; lethal damage becomes a Kill in the trailing Cleanup.
 */
export const BILGEWATER_TRACKER_ENTITY_ID = "Bilgewater Tracker::Unit";

export const BilgewaterTracker: CardDefinition = {
  entityId: BILGEWATER_TRACKER_ENTITY_ID,
  name: "Bilgewater Tracker",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["triggered-ability", "targeting", "damage"],
  supportNotes: [],
  ruleBasis:
    "rad-003-167 (card face; not in census — RAD unverified against pinned snapshot); " +
    "383.4.a/383.4.a.2 (played trigger); 355.9/355.13 (up to 2 units, zero allowed); " +
    "158.1 (each chosen unit, independent instructions); 359.3.e.5 (mistarget at " +
    "resolution); 418.6.b/323.4 (ability-source damage; lethal in Cleanup)",
  // 148.2: a Unit is not a spell — playing it runs no effect of its own.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [upToTwoAnyBoardUnits],
      ruleBasis:
        "rad-003-167 — 'When you play me, deal 1 to each of up to 2 units.' " +
        "(383.4.a/383.4.a.2, 355.9/355.13, 418.6.b)",
      resolve: (ctx) => {
        for (const targetId of ctx.item.targetInstanceIds) {
          if (targetId === undefined || boardUnit(ctx.state, targetId) === undefined) {
            ctx.log("Bilgewater Tracker: target mistargeted — 1 damage skipped (359.3.e.5)");
            continue;
          }
          dealDamage(ctx.state, {
            sourceObjectId: `${ctx.item.instanceId}#ability0`,
            sourceType: "ability",
            responsiblePlayerId: ctx.item.controllerId,
            targetUnitId: targetId,
            baseAmount: 1,
            damageProperties: {},
            originatingEffectId: BILGEWATER_TRACKER_ENTITY_ID,
          });
          ctx.log(
            `Bilgewater Tracker: dealt 1 to ${targetId} (damage now ` +
              `${findUnit(ctx.state, targetId)?.damage ?? 0}; 418.6.b)`,
          );
        }
      },
    },
  ],
};

// ─── Industrious Mechsmith (rad-049-167) ────────────────────

/**
 * Industrious Mechsmith — rad-049-167 (RAD, Common). Unit, 4 Energy, 1 Might,
 *   "When you play me, play a 3 :rb_might: Mech unit token here."
 *
 * DATA NOTE — the card's domain is Mind (blue, lower-right domain symbol per
 * rule 134.1/134.2.c) and it prints no Power, so `powerDomain: "Mind"` is inert
 * (powerAmount 0). Previously modelled as empty → "Universal"; the empty-domain
 * reading was wrong (the gallery domain field was empty, not the card face).
 *
 * Rule basis:
 *  - 383.4.a / 383.4.a.2: "When you play me" is the `played` trigger.
 *  - 440.1 / 440.2: the token is created directly in the named zone ("here" =
 *    the source's zone at resolution, via cards-token.ts::hereLocation) — no
 *    play steps, no Chain.
 *  - 182 / 183: the token's controller/owner is the effect's controller.
 *  - 184.1 / 143.4: no "ready" is printed, so the token enters exhausted.
 *  - 187.4: the Mech token body (3 Might, Mech tag) from tokens.ts::TOKEN_SPECS.
 */
export const INDUSTRIOUS_MECHSMITH_ENTITY_ID = "Industrious Mechsmith::Unit";

export const IndustriousMechsmith: CardDefinition = {
  entityId: INDUSTRIOUS_MECHSMITH_ENTITY_ID,
  name: "Industrious Mechsmith",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "rad-049-167 (card face; not in census — RAD unverified against pinned snapshot); " +
    "383.4.a/383.4.a.2 (played trigger); 440.1/440.2 (token created directly at " +
    "'here'); 182/183 (owner/controller = effect controller); 184.1/143.4 " +
    "(exhausted entry, no 'ready' printed); 187.4 (3 [M] Mech token body)",
  // 148.2: a Unit is not a spell — playing it runs no effect of its own.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "rad-049-167 — 'When you play me, play a 3 [M] Mech unit token here.' " +
        "(383.4.a/383.4.a.2, 440.1/440.2, 187.4)",
      resolve: (ctx) => {
        const location = hereLocation(ctx.state, ctx.item.instanceId, "Industrious Mechsmith");
        if (location === undefined) return;
        const token = playCreatedUnitToken(ctx.state, {
          tokenEntityId: "Mech::Unit",
          controllerId: ctx.item.controllerId,
          location,
        });
        if (!token) return;
        ctx.log(
          `Industrious Mechsmith: created ${token.entityId} ${token.instanceId} at ${location} ` +
            `(exhausted, 184.1; controller ${token.controllerId})`,
        );
      },
    },
  ],
};

// ─── Antagonistic Apparatus (rad-009-167) ───────────────────

/**
 * Antagonistic Apparatus — rad-009-167 (RAD, Uncommon). Unit, 6 Energy, 3
 *   "I enter ready."
 *   "When you play me, play a ready 3 :rb_might: Mech unit token here."
 *
 * DATA NOTE — the card's domain is Fury (red, lower-right domain symbol per
 * rule 134.1/134.2.a) and it prints `power: 1`, so the 1 Power must be Fury
 * (135.2.e.6: [C] is Power of the card's own Domain). Previously modelled as
 * empty → "Universal"; that reading was wrong (the gallery domain field was
 * empty, not the card face).
 *
 * Rule basis:
 *  - 143.4: "I enter ready." is the `entersReady` entry-state replacement.
 *  - 383.4.a / 383.4.a.2: "When you play me" is the `played` trigger.
 *  - 440.1 / 440.2: the token is created directly at "here" (the source's zone).
 *  - 184.1: the printed "ready" overrides the exhausted default.
 *  - 187.4: the Mech token body (3 Might, Mech tag) from tokens.ts::TOKEN_SPECS.
 */
export const ANTAGONISTIC_APPARATUS_ENTITY_ID = "Antagonistic Apparatus::Unit";

export const AntagonisticApparatus: CardDefinition = {
  entityId: ANTAGONISTIC_APPARATUS_ENTITY_ID,
  name: "Antagonistic Apparatus",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Fury" },
  // 143.4: "I enter ready." — the entry-state replacement, not a trigger.
  entersReady: true,
  targets: [],
  requires: ["triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "rad-009-167 (card face; not in census — RAD unverified against pinned snapshot); " +
    "143.4 ('I enter ready' entry-state replacement); 383.4.a/383.4.a.2 (played " +
    "trigger); 440.1/440.2 (token created directly at 'here'); 184.1 (ready entry, " +
    "printed override); 187.4 (3 [M] Mech token body); 135.2.e.6 (1 Power of the " +
    "card's own Domain = Fury, rule 134.2.a)",
  // 148.2: a Unit is not a spell — playing it runs no effect of its own.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "rad-009-167 — 'When you play me, play a ready 3 [M] Mech unit token here.' " +
        "(383.4.a/383.4.a.2, 440.1/440.2, 184.1, 187.4)",
      resolve: (ctx) => {
        const location = hereLocation(ctx.state, ctx.item.instanceId, "Antagonistic Apparatus");
        if (location === undefined) return;
        const token = playCreatedUnitToken(ctx.state, {
          tokenEntityId: "Mech::Unit",
          controllerId: ctx.item.controllerId,
          location,
          ready: true,
        });
        if (!token) return;
        ctx.log(
          `Antagonistic Apparatus: created ready ${token.entityId} ${token.instanceId} at ` +
            `${location} (184.1; controller ${token.controllerId})`,
        );
      },
    },
  ],
};

// ─── One-Two Punch (rad-121-167) ────────────────────────────

/** "an enemy unit" — a Board Unit controlled by the spell's opponent. */
const enemyBoardUnit: TargetSpec = {
  description: "an enemy unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId !== controllerId;
  },
  // 355.9: the same object can not fill two target groups.
  isValidInGroupContext: (_state, instanceId, _chosen, allChosen) =>
    !allChosen.includes(instanceId),
};

/**
 * One-Two Punch — rad-121-167 (RAD, Common). Spell, 3 Energy, no Power.
 *   "[Action] (Play on your turn or in showdowns.)"
 *   "[Buff] a friendly unit and [Stun] an enemy unit. (Give the friendly unit a
 *    +1 [M] buff if it doesn't have one. The enemy unit doesn't deal combat
 *    damage this turn.)"
 *
 * DATA NOTE — the card's domain is Order (yellow, lower-right domain symbol per
 * rule 134.1/134.2.f) and no Power is printed, so `powerDomain: "Order"` is
 * inert (powerAmount 0). Previously modelled as empty → "Universal"; that
 * reading was wrong (the gallery domain field was empty, not the card face).
 *
 * Rule basis:
 *  - 159.2.a / 308.1.a: printed [Action] → `timing: ["action"]` (own-turn and
 *    Showdown Open States).
 *  - 355.9: two target groups (a friendly Unit + an enemy Unit), distinct objects.
 *  - 823.1.b: "[Buff]" via buffs.ts::buffUnit — +1 [M] buff if it has none, no
 *    stacking.
 *  - 424.1 / 423.1.a.1: "[Stun]" via stun.ts::stunUnit — a re-Stun is a no-op.
 *  - 359.3.e.5: a target gone (or no longer the right controller) at resolution
 *    is skipped, never substituted; the two instructions are independent (158.1).
 */
export const ONE_TWO_PUNCH_ENTITY_ID = "One Two Punch::Spell";

export const OneTwoPunch: CardDefinition = {
  entityId: ONE_TWO_PUNCH_ENTITY_ID,
  name: "One-Two Punch",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 3, powerAmount: 0, powerDomain: "Order" },
  targets: [friendlyBoardUnit, enemyBoardUnit],
  requires: ["targeting", "multi-target", "buff", "stun", "showdown-timing"],
  supportNotes: [],
  ruleBasis:
    "rad-121-167 (card face; not in census — RAD unverified against pinned snapshot); " +
    "159.2.a/308.1.a (Action timing); 355.9 (two target groups, distinct objects); " +
    "823.1.b ([Buff] +1 [M] buff, no stacking); 424.1/423.1.a.1 ([Stun], re-Stun " +
    "is a no-op); 158.1/359.3.e.5 (independent instructions, mistarget at resolution)",
  resolve: (ctx) => {
    const { state, item } = ctx;

    // [Buff] a friendly unit (823.1.b).
    const friendlyId = item.targetInstanceIds[0];
    const friendly = friendlyId === undefined ? undefined : boardUnit(state, friendlyId);
    if (friendlyId === undefined || friendly === undefined || friendly.controllerId !== item.controllerId) {
      ctx.log("One-Two Punch: friendly target mistargeted — Buff instruction ignored (359.3.e.5)");
    } else {
      const buffed = buffUnit(state, friendlyId, appliedByItem(item));
      ctx.log(
        buffed
          ? `One-Two Punch: buffs ${friendlyId} (+1 Might; 823.1.b)`
          : `One-Two Punch: ${friendlyId} already has a buff (no stacking, 823.1.b)`,
      );
    }

    // [Stun] an enemy unit (424.1 / 423.1.a.1).
    const enemyId = item.targetInstanceIds[1];
    const enemy = enemyId === undefined ? undefined : boardUnit(state, enemyId);
    if (enemyId === undefined || enemy === undefined || enemy.controllerId === item.controllerId) {
      ctx.log("One-Two Punch: enemy target mistargeted — Stun instruction ignored (359.3.e.5)");
    } else {
      const newlyStunned = stunUnit(state, enemyId, appliedByItem(item));
      ctx.log(
        `One-Two Punch: ${newlyStunned ? "stunned" : "re-stunned (no-op)"} ${enemyId} (424.1/423.1.a.1)`,
      );
    }
  },
};

const cataclysm: CardDefinition = {
  entityId: "Cataclysm::Spell", name: "Cataclysm", cardType: "Spell", timing: ["default"],
  cost: { energy: 4, powerAmount: 1, powerDomain: "Body" }, targets: [friendlyBoardUnit],
  requiresMoveDestination: true, moveDestinationAllowed: occupiedEnemyBattlefield,
  requires: ["targeting", "move"],
  ruleBasis: "core-20261009 · rad-084-167: Opponents can't play spells this turn. Move a friendly unit to an occupied enemy battlefield.",
  resolve: ({ state, item }) => {
    for (const opponent of state.players) {
      if (opponent.id !== item.controllerId) prohibitCardPlaysThisTurn(state, opponent.id, "Spell");
    }
    const destination = item.moveDestination;
    const target = boardUnit(state, item.targetInstanceIds[0]!);
    if (target && !target.hidden && target.controllerId === item.controllerId && destination !== undefined &&
        currentLocationOf(target) !== destination && occupiedEnemyBattlefield(state, destination, item.controllerId)) {
      moveUnitByEffect(state, target.instanceId, destination, "effectMove", item.controllerId);
    }
  },
};

const rivenDeserter: CardDefinition = {
  deckScopedBinding: true,
  entityId: "Riven, Deserter::Unit", name: "Riven, Deserter", cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Chaos" }, targets: [],
  ruleBasis: "core-20261009: rad-114-167 / rad-114a-167, 415.1, 740.1.a, 383.2, 317.2.c",
  requires: ["triggered-ability", "exhaust", "ready"], resolve: () => {},
  triggeredAbilities: [{
    when: "becameExhausted", subject: "otherFriendlyUnit", ruleBasis: "383.2 / 740.1.a",
    effects: [{ op: "modifyMight", amount: 1, duration: "untilEndOfTurn", target: implicitTarget("self", "me") }],
  }],
};

import { portablePortal, registerPortalGrant } from "./cards-b19c.js";
const royalHeir: CardDefinition = {
  entityId: "Jarvan IV, Royal Heir::Unit", name: "Jarvan IV, Royal Heir", cardType: "Unit", targets: [],
  cost: { energy: 7, powerAmount: 1, powerDomain: "Order" }, requires: ["assault", "tank", "triggered-ability", "move"],
  ruleBasis: "core-20261009: rad-133-167 / 383.4.e.2, 355.4, 807, 815", resolve: () => {},
  triggeredAbilities: [{ when: "attacked", optional: true, ruleBasis: "rad-133-167 / 355.4, 383.4.e.2", snapshotSourceObject: true,
    targets: [{ description: "a unit you control", countMin: 1, countMax: 1,
      isValid: (state, id, _chosen, controller) => {
        const target = findBoardInstance(state, id);
        return target?.cardType === "Unit" && !target.hidden && target.controllerId === controller;
      } }],
    resolve: ({ state, item }) => {
      const source = findBoardInstance(state, item.instanceId);
      const target = findBoardInstance(state, item.targetInstanceIds[0]!);
      if (source?.zone !== "battlefield" || source.battlefieldIndex === undefined || source.boardObjectKey !== item.triggerSourceObjectKey ||
          !target || target.controllerId !== item.controllerId) return;
      moveUnitByEffect(state, target.instanceId, source.battlefieldIndex, "effectMove", item.controllerId);
    },
  }],
};

const implementedRadDefinitions: readonly CardDefinition[] = [
  {
    entityId: "Skystrike Squadron::Unit", name: "Skystrike Squadron", cardType: "Unit", deckScopedBinding: true,
    cost: { energy: 5, powerDomain: "Body", powerAmount: 0,
      additionalCost: { kind: "return-gear", optional: true, energyReduction: 2 } },
    targets: [], requires: ["additional-cost", "cost-modification", "deflect"], supportNotes: [],
    ruleBasis: "core-20261009: rad-075-167 / 356.1, 357.2, 809.1", resolve: () => {},
  },
  {
    entityId: "Spirit of the Forge::Unit", name: "Spirit of the Forge", cardType: "Unit",
    cost: { energy: 6, powerDomain: "Mind", powerAmount: 1, additionalCost: { kind: "return-gear", optional: true } },
    targets: [], requires: ["additional-cost", "triggered-ability", "ready", "temporary-modifier", "power-payment"],
    ruleBasis: "core-20261009: rad-066-167 / 206.1, 357.2, 383.4.a", resolve: () => {},
    triggeredAbilities: [{ when: "unitPlayed", capturePaymentReceipt: true, ruleBasis: "rad-066-167 / 383.4.a",
      condition: (_state, source, event) => event?.kind === "unitPlayed" && event.instanceId === source.instanceId &&
        event.paymentReceipt?.some(entry => entry.kind === "payer" && entry.payment === "return-gear") === true,
      resolve: ({ state, item }) => {
        const gear = item.paymentReceipt?.find(entry => entry.kind === "payer" && entry.payment === "return-gear");
        if (gear?.kind !== "payer" || !boardUnit(state, item.instanceId)) return;
        readyUnit(state, item.instanceId);
        if (gear.printedEnergy > 0) modifyMight(state, item.instanceId, gear.printedEnergy, "untilEndOfTurn", item.entityId, item.instanceId);
      },
    }],
  },
  {
    entityId: "Hold Em::Spell", name: "Hold 'Em", cardType: "Spell", timing: ["action"],
    cost: { energy: 3, powerAmount: 0, powerDomain: "Body" },
    ledgerCostReduction: { fact: "battlefieldPlays", energy: 2, power: 0, once: true },
    requires: ["cost-modification", "action-timing", "targeting", "temporary-modifier"], supportNotes: [], targets: [anyBoardUnit],
    ruleBasis: "core-20261009: rad-070-167, 356.4, 383.4.a, 317.2.c",
    resolve: ({ state, item }) => {
      const target = item.targetInstanceIds[0];
      if (target && boardUnit(state, target)) modifyMight(state, target, 3, "untilEndOfTurn", item.entityId, item.instanceId);
    },
  },
  royalHeir,
  transpositionist,
  portablePortal,
  ...moveTaxGear,
  rivenDeserter,
  {
    deckScopedBinding: true,
    entityId: "Seraphine, Inspiring::Unit", name: "Seraphine, Inspiring", cardType: "Unit",
    cost: { energy: 4, powerAmount: 1, powerDomain: "Mind" }, targets: [],
    requires: ["disarm", "triggered-ability", "draw"], resolve: () => {},
    ruleBasis: "core-20261009 · rad-065-167 / rad-065a-167, 383.3.e.1, 415.1, 431, 831",
    triggeredAbilities: [{
      when: "exhaustOccurrence", onceEachTurn: true, optional: true, ruleBasis: "rad-065-167 / 383.2, 415.1",
      condition: (_state, source, event) => event?.kind === "exhaustOccurrence" && event.playerId === source.controllerId &&
        event.objects.filter(object => object.isUnit && object.controllerId === source.controllerId).length >= 3,
      effects: [{ op: "draw", count: 1 }],
    }],
  },
  {
    entityId: "Bushwhack Trap::Gear", name: "Bushwhack Trap", cardType: "Gear",
    cost: { energy: 1, powerAmount: 0, powerDomain: "Fury" },
    gear: { equippable: false, mightBonus: 0, equipCost: { energy: 0, powerAmount: 0, powerDomain: "Fury" } },
    targets: [], requires: ["gear", "deploy"], additionalFacedownSlotsHere: 1,
    ruleBasis: "core-20261009: rad-108-167 / 107.3.b.1 / 830.1.b", resolve: () => {},
  },
  {
    entityId: "Zero Point Inflection::Gear", name: "Zero Point Inflection", cardType: "Gear",
    cost: { energy: 9, powerAmount: 2, powerDomain: "Mind" }, targets: [], requires: ["triggered-ability"],
    resolve: () => {}, ruleBasis: "rad-069-167 / 383.2.c / 414.1 / 420.4.a",
    triggeredAbilities: [
      { when: CARD_PLAYED_TRIGGER_WHEN, condition: (_state, source, event) => event?.playerId === source.controllerId,
        ruleBasis: "When you play a card, draw 2.", effects: [{ op: "draw", count: 2 }] },
      { when: "cardsDrawn", condition: (_state, _source, event) => event?.kind === "cardsDrawn" && event.handSizeBefore >= 9,
        ruleBasis: "When you draw 1 or more cards with 9 or more other cards in your hand, discard your hand, kill this, and choose an opponent. They score 1 point.",
        effects: [{ op: "discardHand" }, { op: "killSource" }, { op: "gainPoints", who: "opponent", amount: 1 }] },
    ],
  },
  BannerOfConquest,
  TrinketPeddler,
  BattlePreparations,
  SneakyZeebles,
  KiBurst,
  ShortFusedZiggs,
  Yone,
  BedevilingStranger,
  Neeko,
  Supernova,
  StormRaptor,
  WarScout,
  HunkerDown,
  WrathOfTheFreljord,
  PitilessStalker,
  PartyCrasher,
  EphemeralWard,
  TitanicShrine,
  ResplendentRostrum,
  KSante,
  ExemplarOfDemacia,
  Ahri,
  BloodscentSwarm,
  LifeFromStone,
  BilgewaterTracker,
  IndustriousMechsmith,
  AntagonisticApparatus,
  OneTwoPunch,

  MournfulSpirit,
  HuntingDog,
  StrigianOracle,
  ElnukHerd,
  SuaveNegotiator,
  ForDemacia,

  ...R85_BATCH11_RAD_DEFINITIONS,

  NazumanNtofo,
  SirenOfTheShallows,
  ProtectorsShield,
  GutterGuardian,
  RousingDisplay,
  HighNote,
  RavingWitness,
  StoicFerryman,
  ImprovisedProjectile,
  TrifarianCaptain,

  ...R85_BATCH13_RAD_DEFINITIONS,

  ...R85_BATCH14_RAD_DEFINITIONS,

  ...R85_BATCH15_RAD_DEFINITIONS,

  ...R85_BATCH16_RAD_DEFINITIONS,

  ...R85_BATCH17_RAD_DEFINITIONS,

  ...R85_BATCH_C_RAD_DEFINITIONS,
  // Prod-mt — Scorched Earth (rad-006-167), the RAD printing of the multi-target family.
  ...PROD_MT_RAD_DEFINITIONS,
  // REKSAI-BATCH — Rek'sai, Void Burrower (sfd-187-221): conquer, optional exhaust, reveal top 2, play one, recycle the rest.
  RekSaiVoidBurrower,
  // W1-REKSAI / SFERRATA-20260113-11: optional reveal, banish one BEFORE its paid play, "play it here", recycle the rest.
  RekSaiSwarmQueen,
  // INTEGRATE-BB13 — Graves - Blasting Through (rad-085-167, canonical `Graves::Unit`, RAD-only). Moved here from the global batch.
  GRAVES_BLASTING_THROUGH,
  ClangingSentry,
  cataclysm,
  commandAttack,
  BlossomingDreamroot,
];

export function radCardDefinitions(): readonly CardDefinition[] {
  return registryView("rad");
}

let registered = false;

export function registerRadCardDefinitions(): void {
  if (registered) return;
  if (new Set(implementedRadDefinitions.map(def => def.entityId)).size !== implementedRadDefinitions.length) {
    throw new Error("Duplicate Radiance definition in production declarations");
  }
  registerB20RadCards();
  registerPortalGrant();
  for (const def of implementedRadDefinitions) {
    registerBclassSource(def.cardType === "Battlefield" ? "battlefield" : "rad", def);
  }
  registerBclassBindings("rad");
  if (!activatedAbilitiesOf(transpositionist.entityId).length) registerActivatedAbilities(transpositionist.entityId, [transpositionistAbility]);
  if (!activatedAbilitiesOf(rivenDeserter.entityId).length) {
    registerActivatedAbilities(rivenDeserter.entityId, [{
      effectText: "Exhaust a friendly unit: Ready a unit. Use this ability only once each turn.",
      costExhaustUnit: { scope: "friendlyIncludingSelf" }, onceEachTurn: true,
      targets: [{ kind: "unit", scope: "any", location: "board" }],
      effects: [{ op: "ready", target: anyBoardUnit }],
    }]);
  }
  // War Scout (rad-008-167): the [Accelerate] additional cost rides the opt-in.
  if (!isAccelerateCard(WAR_SCOUT_ENTITY_ID)) {
    registerAccelerateCost(WAR_SCOUT_ENTITY_ID, { energy: 1, powerDomain: "Fury" });
  }
  // Wrath of the Freljord (rad-077-167): printed [Shield 3] value (814.1.b.2).
  if (!isShieldUnit(WRATH_OF_THE_FRELJORD_ENTITY_ID)) {
    registerShieldValue(WRATH_OF_THE_FRELJORD_ENTITY_ID, 3);
  }

  //  - Stoic Ferryman (rad-031-167): "[Shield 3]" on the Unit.
  //  - Nazuman Ntofo (rad-071-167): "[Shield 2]" in Gear Effect Text, which is
  //    appended to its bearer (435.1.c).
  if (!isShieldUnit(STOIC_FERRYMAN_ENTITY_ID)) {
    registerShieldValue(STOIC_FERRYMAN_ENTITY_ID, 3);
  }
  if (!isShieldGear(NAZUMAN_NTOFO_ENTITY_ID)) {
    registerGearShieldValue(NAZUMAN_NTOFO_ENTITY_ID, 2);
  }

  // Unit (814.1.b.2). [Tank] needs no registration: it is read from the
  // instance's CardLookup keyword list by tank.ts::hasTank.
  if (!isShieldUnit(ARMORED_TUSKER_ENTITY_ID)) {
    registerShieldValue(ARMORED_TUSKER_ENTITY_ID, ARMORED_TUSKER_SHIELD);
  }
  // Pitiless Stalker (rad-104-167): ":rb_exhaust:: [Stun] an enemy unit."
  if (activatedAbilitiesOf(PITILESS_STALKER_ENTITY_ID).length === 0) {
    registerActivatedAbilities(PITILESS_STALKER_ENTITY_ID, [
      {
        costExhaust: true,
        targets: [{ kind: "unit", scope: "enemy", location: "board" }],
        effectText: "[T]: [Stun] an enemy unit.",
        resolve: (ctx) => {
          const targetId =
            ctx.targetInstanceIds?.[0] ?? activatedChainTargets(ctx.state, ctx.instanceId)[0];
          if (targetId === undefined) {
            throw new Error("Pitiless Stalker activated ability resolved without its target");
          }
          stunUnit(ctx.state, targetId, appliedByActivated(ctx));
          ctx.log(`Pitiless Stalker: Stunned ${targetId} (424.1)`);
        },
      },
    ]);
  }
  // Ephemeral Ward (rad-039-167): "Your units have +2 [M]." (143.2/124.1).
  registerPermanentMightAura(SERAPHINE_ENTITY_ID, [{ amount: 1, scope: { kind: "self" }, perMatch: { kind: "otherExhaustedFriendlyUnits" } }]);
  registerPermanentMightAura(EPHEMERAL_WARD_ENTITY_ID, [
    { amount: 2, scope: "allFriendlyUnits" },
  ]);
  // K'Sante (rad-045-167): printed "[Shield]" (omitted X = 1, 814.1.b.3).
  if (!isShieldUnit(K_SANTE_ENTITY_ID)) {
    registerShieldValue(K_SANTE_ENTITY_ID, 1);
  }

  // [Shield 2] on Staunch Survivor / Stalwart Goatherd (814.1.b.2) and
  // [Accelerate] (1 Energy + 1 Mind) on Riptide Mage (805.1.b).
  for (const [entityId, value] of R85_BATCH11_SHIELD_VALUES) {
    if (!isShieldUnit(entityId)) registerShieldValue(entityId, value);
  }
  for (const [entityId, cost] of R85_BATCH11_ACCELERATE_COSTS) {
    if (!isAccelerateCard(entityId)) registerAccelerateCost(entityId, cost);
  }
  // Ziggs' Bonus Damage grant (712–715) rides the same opt-in.
  registerZiggsBonusDamageGrant();
  // B1b-second: Cosmic Vista (rad-160-167) is RAD-only.
  registerB1bSecondBatchRad();
  // B4: Durand Memorial (rad-161-167) is RAD-only.
  registerDurandMemorialRad();
  // unl-212-219: Frozen Fortress is RAD-only here (rad profile; the default registry stays unchanged).
  registerFrozenFortressRad();
  // EKKO-1: Rippers Bay (unl-214-219) is RAD-only here (rad profile; default registry unchanged).
  registerRippersBayRad();
  // VEX-2: Bandle Scouts' Academy (rad-157-167) and Irelia - Fervent (sfd-057-221) are RAD-only here.
  registerBandleScoutsAcademyRad();
  registerIreliaFerventRad();
  // P1b-2a: Black Market (rad-158-167) is RAD-only; its activated ability rides the opt-in.
  registerP1b2aRad();

  if (activatedAbilitiesOf(IRIDESCENT_AVIAN_ENTITY_ID).length === 0) {
    registerActivatedAbilities(IRIDESCENT_AVIAN_ENTITY_ID, [
      IRIDESCENT_AVIAN_ACTIVATION,
    ]);
  }

  if (activatedAbilitiesOf(INVIGORATING_BLOOM_ENTITY_ID).length === 0) {
    registerActivatedAbilities(INVIGORATING_BLOOM_ENTITY_ID, [
      INVIGORATING_BLOOM_ACTIVATION,
    ]);
  }

  // opponent's move is parked in pendingDiscard kind "opponentMove").
  if (activatedAbilitiesOf(ANGLER_WYRM_ENTITY_ID).length === 0) {
    registerActivatedAbilities(ANGLER_WYRM_ENTITY_ID, [
      ANGLER_WYRM_ACTIVATION,
    ]);
  }

  // ([1] + 1 Chaos rune, per the official reminder text).
  if (!isAccelerateCard(RECKLESS_INNOVATOR_ENTITY_ID)) {
    registerAccelerateCost(RECKLESS_INNOVATOR_ENTITY_ID, {
      energy: 1,
      powerDomain: "Chaos",
    });
  }

  registerR85Batch17RadRegistrations();
  registerRadInstructedContinuations();
  registerEkkoRevolutionary();
  registerMordekaiserTwiceSlain();
  registerRadTrashTriggers();
  registerBanishedPermissionCards();
  registerDemonShade();
  registerHeimerdingerAcademyInstructor();
  registerRadNextPlayCards();
  registerResolutionDecisionGear();
  registerRadCard({ entityId: "Drakehound Packmaster::Unit", name: "Drakehound Packmaster", cardType: "Unit",
    cost: { energy: 9, powerAmount: 2, powerDomain: "Fury" }, targets: [], requires: ["triggered-ability", "reveal", "banish", "forced-play"],
    // S12: resolveOpponentRevealPlay resumes through offerBanishedPlay;
    // CR 355.1 / 356.1.b.3; census15-boundaries-public pins Show Off elections.
    supportNotes: [], ruleBasis: "core-20261009: rad-018-167 / 383.4.a, 425, 428, 420, 417",
    resolve: () => {}, triggeredAbilities: [{ when: "played", ruleBasis: "core-20261009: 383.4.a", resolve: ctx => resolveOpponentRevealPlay(ctx, false) }],
  });
  registerP0a("rad");
  registered = true;
}
