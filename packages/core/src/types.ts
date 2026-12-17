/**
 * Core type definitions for the Riftbound deterministic rules engine.
 *
 * All types here are pure data — no methods, no side effects.
 * The engine functions (createGame, getLegalActions, applyAction, etc.)
 * operate on these types immutably (return new state, never mutate input).
 */

// ─── Player IDs ──────────────────────────────────────────────
import type { CompiledCardEffect } from "./compiled-ir.js";
import type { ExecutionConfiguration } from "./compiled-execution.js";
import type { FlowPlayAction } from "./flow.js";
import type { CreateTokenOptions, CreateUnitTokenOptions } from "./tokens.js";
import type { DamagePrevention } from "./prevent-damage.js";
// Round 44 · Stream A — the generic trigger-event buffer carries the SAME
// union the detection pass matches (triggers.ts owns the union; this is a
// type-only edge, so the runtime module graph stays acyclic).
import type { TriggerEvent } from "./triggers.js";
// Delayed End-of-Turn Token record (delayed-token.ts); a type-only edge, so
// the runtime module graph stays acyclic.
import type { DelayedTokenAtEndOfTurn } from "./delayed-token.js";
import type { DelayedEffectRecord } from "./delayed-effect.js";
import type { TurnEventListener } from "./turn-event-listener.js";
import type { FacedownViewGrant } from "./facedown-view.js";
export type PlayerId = 0 | 1;

export type PlayPaymentReceipt = Array<
  | { kind: "payer"; payment: import("./carddefs.js").AdditionalCostSpec["kind"]; instanceId: string; entityId: string;
      printedEnergy: number; printedPower: number; battlefieldIndex?: number }
  | { kind: "energy" | "power"; source: "pool" | "rune" | "restricted"; amount: number;
      instanceId?: string; domain?: string; bucket?: string }
>;

// ─── Zones ───────────────────────────────────────────────────
export type Zone =
  | "mainDeck"
  | "runeDeck"
  | "runeBoard"      // channeled runes on the board
  | "hand"
  | "trash"
  | "banishment"
  | "legendZone"
  | "championZone"
  | "base"
  | "battlefield"
  | "chain"
  // F1: cards held outside the main deck for a match (Bo3). Set-up only; never
  // shuffled, never drawn, and not a source zone for any play action.
  | "sideboard";

// ─── Turn Phases ─────────────────────────────────────────────
export type Phase =
  | "setup"          // before game starts (mulligan, etc.)
  | "awaken"         // 315.1
  | "beginning"      // 315.2 (beginning step + scoring step)
  | "channel"        // 315.3
  | "draw"           // 315.4
  | "main"           // 316
  | "ending"         // 317
  | "cleanup"        // 318
  | "showdown"       // 341-348
  | "combat"         // 459-466
  | "gameOver";

// ─── Temporary Modifiers ─────────────────────────────────────
/**
 * Duration of a temporary Game Object modification.
 *
 *  - "untilEndOfTurn": "this turn" effects, expired simultaneously in the
 *    Ending Phase Expiration Step (rule 317.2.c).
 *  - "untilEndOfCombat": "this combat" effects (a Battlefield "when you defend
 *    here" grant). Expired when the Combat that granted them finishes
 *    (combat.ts::finishCombatResolution, rule 468.7 Combat ends), never by the
 *    Ending Phase.
 *  - "whileOnBoard": the default duration of a granted keyword when the effect
 *    specifies none — "as long as that Game Object remains on the Board or in
 *    its current Non-Board Zone" (rules 801.3.a.2 / 801.3.a.3; the Assault
 *    grant in Blood Rush is this shape). It is never expired by the Ending
 *    Phase; rule 124.1/124.2 clears it when the object enters a Non-Board zone.
 */
export type ModifierDuration = "untilEndOfTurn" | "untilEndOfCombat" | "whileOnBoard";

export type TemporaryModifier = ({
  /**
   * Stat being modified.
   *  - "might": an arithmetic Might modifier (rule 143.2.c — "buffs").
   *  - "baseMight": a Layer 2 Base Might ASSIGNMENT record (rule 479.2.a,
   *    "its base Might becomes N"). `amount` is the ABSOLUTE assigned value, not
   *    a delta. The latest record wins (482.3); Layer 4 arithmetic still applies
   *    on top. Written only by effects.ts::assignBaseMight and read only by
   *    layers.ts; it is never summed into `unit.buffs` (P2.1 / ADJ-7).
   *  - "assault": a granted Assault keyword value (rule 807.2). It does NOT
   *    add Might on its own; effectiveMight() adds the summed Assault Value
   *    only while the Unit is an attacker (807.1.c/807.1.d).
   *  - "deflect": a granted Deflect value (rule 809.2). Summed additively
   *    with printed Deflect and static Deflect auras by
   *    deflect.ts::deflectValueWithAuras().
   *  - "shield": a granted Shield Value (rule 814.2). Summed with printed
   *    Shield by shield.ts::shieldValue(), then applied only to a defender.
   *  - "assaultEqualToShield": one granted instance of "I have [Assault] equal to my
   *    [Shield]" (Pride of Nazumah). LIVE: `amount` counts instances (807.2), and the
   *    Assault contributed is `amount × shieldValue(unit)` read at each assaultValue()
   *    call — never a snapshot. Written only by effects.ts::grantAssaultEqualToShield.
   */
  stat: "might" | "baseMight" | "assault" | "deflect" | "shield" | "disarm" | "assaultEqualToShield" | "enemyChoiceImmunity";
} | { stat: "battlefieldSpellProhibition"; spellName: string }) & {
  /** Signed amount to add (positive = buff/grant, negative = debuff). */
  amount: number;
  /** When this modifier expires. */
  duration: ModifierDuration;
  /** Which rules entity / instance created this modifier (for replay traces). */
  sourceEntityId: string;
  sourceInstanceId: string;
  grantId?: string;
}

// ─── Token granted abilities (rule 184.3 / 187.11) ───────────

/**
 * Round 33 Stream C — an ability printed on (or granted to) a TOKEN body.
 *
 * Rule 184.3 lets the creating effect grant temporary abilities to the token;
 * rule 187.11 prints Shadow Clone's attack ability directly on the token body.
 * A token is not a card, so it has no `CardDefinition` and cannot carry a
 * function-valued `TriggeredAbilityDefinition`. The instance therefore stores
 * a SERIALIZABLE descriptor: it survives the `structuredClone` performed by
 * every action, participates in `semanticStateHash`, and names the runtime
 * executor by a stable id instead of embedding a closure in GameState.
 *
 * `runtime: "none"` is a data-only record: the printed text is known, but no
 * legal-action/resolution path exists, so an executor call fails loud rather
 * than silently doing nothing.
 */
export interface TokenGrantedAbility {
  /** Stable engine id (`"shadow-clone-attack"`), never the printed text. */
  abilityId: string;
  /** 377.1 activated, 383.2 triggered, or a passive/static ability. */
  kind: "activated" | "triggered" | "static";
  /**
   * Named condition/timing for a triggered ability. `"attacked"` is wired to
   * the real combat producer (383.4.e: the source gains the Attacker
   * designation); `"activated"` is audit data for a body with no activation
   * surface in this slice.
   */
  timing?: "attacked" | "activated" | "died";
  /**
   * 403.1: the printed "you may". An optional triggered ability must be
   * finalized by its controller; the engine never assumes the choice.
   */
  optional?: boolean;
  /**
   * 355.9 choice data for a triggered ability printed on a token. A token has
   * no CardDefinition, so the target pool is carried as data here and turned
   * into the same `TargetSpec` shape the trigger machinery already uses.
   */
  triggerTarget?: {
    description: string;
    countMin: number;
    countMax: number;
    sourceZones: ("board" | "trash")[];
    cardTypes?: ("Unit" | "Gear" | "Spell")[];
  };
  /** Printed rules text, verbatim (audit / replay only; never executed). */
  text: string;
  /** Entity id the text is printed on (the token body, e.g. 187.11). */
  sourceEntityId: string;
  /** 184.3 default when no duration is printed: as long as it is on the Board. */
  duration: "whileOnBoard";
  /** Runtime executor key; `"none"` means data-only / explicit failure. */
  runtime: "shadow-clone-attack" | "none" | { abilityIndex: number };
}

// ─── Triggered Ability state (rules 382-388 / 398-406) ───────

/**
 * The zone a triggered ability's source must remain in for its condition to be
 * evaluable (rules 384.2 / 385.2). Board zones only in this slice; "none" is
 * used by conditions that belong to a turn step rather than to a card's
 * presence.
 */
export type TriggerSourceZone = "base" | "battlefield" | "championZone" | "none";

export interface BurnedCardEvent {
  readonly instructionId: string;
  readonly instanceId: string;
  readonly cardType: string;
  readonly might: number | null;
}

export interface AttachmentEvent {
  readonly kind: "attached";
  readonly playerId: PlayerId;
  readonly bearerInstanceId: string;
  readonly attachKind: "Equipment" | "Gear";
  readonly attachedCard: Readonly<CardInstance>;
  readonly zone: "base" | "battlefield";
  readonly battlefieldIndex?: number;
}

/**
 * A triggered ability that has been detected and appended to the queue, but has
 * not yet completed the steps of Playing (rule 400/402.1: "Add a Pending Item
 * to the chain representing the Ability that is either being Activated or
 * Triggered").
 *
 * An entry leaves this queue in exactly two ways:
 *  - it is FINALIZED onto the Chain (rule 407.2), by the engine when the
 *    ability needs no choice, or by its controller's `finalizeTrigger` action;
 *  - it is REMOVED from the Chain, which is not a counter (403.4.a) — because
 *    the controller declined a "you may" (383.3.a.2 / 403.1) or there were not
 *    enough legal options to make the required choices (403.4).
 *
 * SEMANTIC: a Pending entry changes future game behavior, so it participates in
 * semanticStateHash.
 */
export interface TriggerQueueEntry {
  simultaneousGroup?: number;
  effectTextSourceId?: string;
  excessAssigned?: number;
  attachment?: AttachmentEvent;
  sourceObjectKey?: string;
  burnedCard?: BurnedCardEvent;
  reflexiveReferents?: readonly string[];
  awaitingKillPayment?: { item: ChainItem; payerIds: string[] };
  /** CardEntity.entityId of the ability's source. */
  entityId: string;
  /** The source CardInstance. */
  instanceId: string;
  /** Index into the definition's printed triggeredAbilities list. */
  abilityIndex: number;
  /** Rule 383.3.a: the controller of the ability's source. */
  controllerId: PlayerId;
  /**
   * Which processed event shape fulfilled the condition (audit / replay).
   *
   * "died" (Round 20 Stream C): a [Deathknell] trigger. Its source is in the
   * Trash by the time the trigger is evaluated, so the entry's `controllerId`
   * is the DEATH SNAPSHOT (the source's controller when it died), never a
   * lookup of the now-removed board object.
   */
  eventKind:
    | "attached"
    | "reflexive"
    | "cardsDrawn" | "cardsRecycled" | "mightReduced" | "soloCombat"
    | "played"
    | "cardHidden"
    | "buffSpent"
    | "chosen"
    | "moved"
    | "attacked"
    | "beginningPhase"
    | "mainPhase"
    | "held"
    | "conquered"
    | "defend"
    | "died"
    // Discarded Trigger — "When I am discarded" (423.1), source-SELF, queued from a snapshot.
    | "discarded"
    // Round 44 · Stream A — generic event kinds pushed through
    // `GameState.pendingTriggerEvents` (see triggers.ts::pushTriggerEvent).
    | "discarding"
    | "becomesMighty"
    | "endOfTurn"
    // LEGEND-19 — paid activated-ability activation / Rune recycled (see TriggerEvent).
    | "activationPaid"
    | "runeRecycled"
    // R48 — a Unit finished being played ("another <type>" consumers).
    | "unitPlayed"
    // P1 — generic play events (any card / Spell only); see TriggerEvent.
    | "cardPlayed"
    | "spellPlayed"
    // B4 — E10: a board permanent DIED and some OTHER board source is
    // evaluating "when another unit dies" (see TriggerEvent "unitDied").
    | "unitDied"
    // Gear Died — a non-token Gear was killed (gear.ts::killGear); source-other.
    | "gearDied"
    // DIANA-R2 P1 — a Showdown began at a Battlefield (see TriggerEvent "showdownBegan").
    | "showdownBegan"
    // R84 — a card was BANISHED through effects.ts::moveCardToZone (see
    // TriggerEvent "banished"); the source-self banish-triggered shape.
    | "banished"
    // R85 — a card completed a zone transition through moveCardToZone (see
    // TriggerEvent "zoneTransition"); the source-other shape.
    | "zoneTransition"
    // R86 — a Board permanent became exhausted (see TriggerEvent "becameExhausted").
    | "becameExhausted"
    | "exhaustOccurrence"
    // R87 — a Board permanent became ready / became stunned (see TriggerEvents
    // "becameReady" / "becameStunned"); both source-self.
    | "becameReady"
    | "becameStunned"
    // S1 — "empowered" (442 / 443.1.a) and "buffed" (427.1.b) event kinds
    // (see TriggerEvent "empowered" / "buffed"); the trigger queue records the kind.
    | "empowered"
    | "buffed"
    // — a DELAYED effect ("at end of turn, ...") created earlier
    // reached its window (317.1). See delayed-effect.ts.
    | "delayedEffect";
  /**
   * M4 — set ONLY on a `delayedEffect` entry: the record snapshotted when the
   * Delayed Ability was created (359.3.f.3.a). Such an entry has no
   * CardDefinition ability (abilityIndex is -1) and its source may be gone (393).
   */
  delayedEffect?: DelayedEffectRecord;
  /**
   * B4 — E10: set ONLY on `unitDied` entries. The instance that DIED (the
   * event's subject), so a consumer can tell the subject apart from the
   * ability's own source without re-walking the event list.
   */
  eventSourceInstanceId?: string;
  eventOrdinal?: number;
  paymentReceipt?: PlayPaymentReceipt;
  /**
   * B4 — E10: `true` iff the ability's source IS the instance that died.
   * A source that died cannot evaluate from the Board (383.2.c.2), so this
   * is always `false` on a real `unitDied` entry; the key exists so the
   * "another" half of the condition is auditable in the queue rather than
   * implicit.
   */
  eventSourceIsSelf?: boolean;
  /**
   * The event's captured Battlefield: Move destination (Irresistible Faefolk),
   * Score location, or an ability's opt-in `captureEventBattlefield` referent
   * (Exemplar of Demacia). Unrelated entries acquire no new field.
   */
  eventBattlefieldIndex?: number;
  eventBattlefieldEntityId?: string;
  /**
   * Akali, Deadly Weapon (core-20261009: ven-021-166) — for a `moved` entry whose
   * ORIGIN was a Battlefield, the Battlefield the unit moved FROM ("a unit at a
   * battlefield I moved to or from", 383.4). Present only in that case, so every
   * other entry serializes byte-identically.
   */
  eventFromBattlefieldIndex?: number;
  /** 359.3.f.3: opt-in Move-origin referent, including Base (Lillia, Fae Fawn). */
  eventMoveOrigin?: "base" | number;
  /**
   * play-time window (832.1.c.1). Present ONLY when the play showed at least one
   * object, so every pre-existing queue entry serializes byte-identically.
   *
   * A "When you play me, if you showed off" Play Effect reads this snapshot; it
   * is carried onto the triggered ChainItem's own `showOff` field.
   */
  showOff?: ShowOffRecord[];
  /**
   * Present when this entry is an ability printed on a TOKEN body (184.3 /
   * 187.11) instead of a registered `CardDefinition`. The ability descriptor
   * is read from the source instance's `grantedAbilities`; `abilityIndex` is
   * its index in that instance list.
   */
  tokenGrantedAbilityId?: string;
  /**
   * B7 — the TRIGGERED KEYWORD this entry came from (830 Deploy's
   * "when an opponent holds here, kill this" / 831 Disarm's "when I attack,
   * give an enemy unit here -X [M] this turn").
   *
   * A keyword has no `triggeredAbilities` entry in any CardDefinition, so it
   * needs its own identity — exactly like `tokenGrantedAbilityId` for a token
   * body (184.3). Absent on every definition-backed entry, so pre-B7 queue
   * entries serialize byte-identically.
   */
  triggerKeyword?: "deploy" | "disarm" | "vision" | { kind: "hunt"; value: number };
  visionGrantSourceInstanceId?: string;
  /**
   * M2 — "trigger an additional time". 1-based ordinal of an EXTRA copy of an
   * already-collected entry (Karthus / Detonation Amplifier / Blue Sentinel /
   * Red Brambleback). Written ONLY on the copies, never on the original, so
   * every pre-existing entry serializes byte-identically. The copy is an
   * independent entry (own targets, own finalization) built from the same
   * event snapshot (condition evaluated once).
   */
  extraOrdinal?: number;
  /**
   * Set ONLY on a `died` entry whose source is a TOKEN with printed triggered
   * abilities (187.12 Bomb). Where the token died (snapshot): its "here" target
   * pool is read from this, never from the Trash object. Absent on every other
   * entry, so existing queue entries serialize unchanged.
   */
  deathLocation?: { zone: "base" | "battlefield"; battlefieldIndex?: number };
  /**
   * (811.1.b / 811.1.c.3, `playFromHidden`). Written only when the event
   * carries `fromFacedown: true`, so every ordinary play entry serializes
   * exactly as before. Read by Elnuk Herd's "if I was played from face down".
   */
  playedFromFacedown?: true;
  /**
   * Written only for abilities declaring `snapshotBearer`; copied to the ChainItem
   * so a later detach/removal of the Equipment cannot cancel the triggered ability.
   */
  bearerInstanceId?: string;
  /**
   * R85 — the Battlefield this Pending ability's controller chose as a LOCATION
   * choice while playing it (355.10.b / 355.10.d). Written by `finalizeTrigger`
   * from the action's `battlefieldIndex`, then copied to the finalized
   * ChainItem's `battlefieldChoice` for resolution.
   *
   * A Location choice is NOT a target (355.10.d): it never appears in
   * `targetInstanceIds` and never introduces a new TargetKind. Absent on every
   * entry whose ability does not declare `requiresBattlefieldChoice`, so
   * existing queue entries serialize byte-identically.
   */
  chosenBattlefieldIndex?: number;
  /**
   * 355.4 — the Move destination bound by the eventLocation expression or by
   * the controller at finalization. Copied to the ChainItem's moveDestination.
   */
  chosenMoveDestination?: "base" | number;
  /**
   * R85 — 403.2: the mode this Pending ability's controller chose from a
   * choose-one set the ability declares (e.g. "draw" / "buff"). Written by
   * `finalizeTrigger` from the action's `chosenMode`, then copied to the
   * finalized ChainItem's `chosenMode`. Absent on every entry whose ability
   * declares no `modes`, so existing queue entries serialize unchanged.
   */
  chosenMode?: string;
  /** Always true while queued; false is not representable and indicates a bug. */
  pending: boolean;
}

/**
 * One Score (469/470/471) awaiting its 473.2 trigger check.
 *
 * `kind` names the scoring method: Conquer (471.1) or Hold (471.2). Score
 * abilities trigger "at the Battlefield that Scored" (473.2), so the
 * battlefield is part of the event — never inferred later.
 */
export interface ScoredEvent {
  delayedResponses?: DelayedEffectRecord[];
  trashEntryLimit?: number;
  /** The player that performed the Score (383.4.d.2.b "the player Holding"). */
  playerId: PlayerId;
  /** The Battlefield that Scored (473.2.a / 473.2.b). */
  battlefieldIndex: number;
  kind: "conquer" | "hold";
  /**
   * 467.2.c.4 excess damage assigned by this player in the combat that
   * produced this Conquer: the remainder that could not be assigned once no
   * further legal targets remained (combat.ts::assignDamage). Includes zero
   * for combat. Absent for a non-combat Conquer or a Hold.
   */
  excessAssigned?: number;
  /**
   * R85 · Yone (rad-181-167) — "a battlefield that was uncontrolled".
   *
   * Captured by `applyConquer` BEFORE control changes hands: true iff the
   * Battlefield had no controller (`controllerId === null`) at that moment.
   * Present only when true. The `battlefieldWasUncontrolled` trigger condition
   * reads this snapshot of the pre-Conquer state.
   */
  wasUncontrolled?: true;
}

// ─── Card Instance ───────────────────────────────────────────
/**
 * A specific card instance in the game. Identified by a unique instanceId.
 * Links to the card definition via entityId (in the card-data package).
 *
 * Card info fields (cardType, domains, energy, might, power) are denormalized
 * from the CardEntity at creation time, so the engine is self-contained and
 * doesn't need a card-data dependency at runtime.
 */
export interface AbilityReference {
  entityId: string;
  abilityIndex: number;
  granted?: true;
}

export interface CardInstance {
  /** Semantic text selection copied from the versioned CardLookup; absent in historical games. */
  textProfile?: string;
  copiedEffectTextEntityId?: string;
  supertype?: string;
  copiedRulesEntityId?: string;
  copiedTags?: true;
  grantedActivations?: (AbilityReference & { duration: ModifierDuration })[];
  /** WP-C skeleton: cost snapshot (type only; never written yet). */
  costSnapshot?: unknown;
  instanceId: string;
  entityId: string;     // definition reference, including the printed body of a token
  ownerId: PlayerId;
  controllerId: PlayerId;
  zone: Zone;
  /** Index into GameState.battlefields if zone is "battlefield". */
  battlefieldIndex?: number;
  /** For gear: instanceId of the unit this is attached to. */
  attachedToInstanceId?: string;
  attachedOnTurn?: number;
  /**
   * Gear control-change AUDIT field (182 / 183 / 188). THE ONLY writer is
   * `gear.ts::gainControlOfGear`, which records the controller the Gear had
   * before its control was first taken. Absent for every Gear whose control
   * never changed. NON-SEMANTIC (excluded from semanticStateHash):
   * `controllerId` already carries the state.
   */
  originalControllerId?: PlayerId;
  /**
   * For a Created legend (Neeko, Blending In): instanceId of the Neeko that
   * granted it. cleanup.ts removes the legend once that Neeko is off the Board.
   * Absent on every other card, so existing serialization is unchanged.
   */
  grantedBy?: string;
  grantedByObjectKey?: string;
  exhausted: boolean;
  damage: number;
  /**
   * Elder Dragon ledger (142.3.a / 142.4.c): marked damage keyed by the player
   * responsible for each Deal that marked it. Written ONLY in games whose setup
   * declared a lethal-damage override (`GameState.damageLedgerActive`); absent
   * otherwise, so every other game serializes exactly as before. Removed (not
   * zeroed) by `clearMarkedDamage`.
   */
  damageBy?: Partial<Record<PlayerId, number>>;
  lastDamagedTurn?: number;
  /**
   * Temporary stat and keyword modifiers (rules 143.2.c, 807.2, 809.2,
   * 814.2). The authoritative list of active buffs/grants. `buffs` below is a
   * cached Might-only sum for display; effectiveMight() and keyword readers
   * recompute from this array. Never mutate base `might` directly.
   */
  modifiers: TemporaryModifier[];
  /**
   * @deprecated Cached sum of modifiers[].amount (for logging / quick display).
   * Recalculated whenever modifiers change. effectiveMight() ignores this
   * and recomputes from the modifiers array. Not part of semanticStateHash.
   * Rule logic MUST NOT read this field — use effectiveMight() instead.
   */
  buffs: number;
  /** For Hidden keyword: card is hidden face-down on a battlefield. */
  hidden: boolean;
  /**
   * (Momentary Companion rad-095-167: "if it's not your turn, give me
   * [Temporary]"). Absent on every other card, so existing serialized states
   * are unchanged. `turn.ts::isTemporaryDefinition` reads it alongside the
   * printed definition flag; the kill happens in the Beginning Step (816.1.b).
   */
  temporary?: boolean;
  /**
   * Turn (`state.turnCount`) on which this card was put facedown (811.1.b /
   * 811.6). Set by hideCard, cleared when it leaves the Facedown Zone.
   */
  hiddenOnTurn?: number;
  /**
   * Turn (`state.turnCount`) for which a "if it would die this turn, banish it
   * instead" Replacement Effect (369/370) applies to this Unit — Smite
   * (unl-007-219) is the first writer.
   *
   * SEMANTIC: it changes what happens to a future Kill of this Unit, so it is
   * part of `semanticStateHash` while set. Written at the resolving spell's
   * `state.turnCount`; read by `smite.ts` as `=== state.turnCount` (a mark from
   * an earlier turn never applies). Cleared with `delete` — never set to
   * `undefined` — on leaving the Board (`moveCardToZone`) and when "this turn"
   * effects expire (317.2.c, `expireOn`), so a game that never plays Smite
   * serialises no such key (hash-neutral).
   *
   * Deliberately a SCALAR: two Smites on one Unit in one turn fold into the
   * same value (see `smite.ts` header). A list would be needed only if the
   * number of copies mattered.
   */
  banishOnDeathTurn?: number;
  /** R85 — Board-entry stamp (board-entry.ts); absent until Sanction tracking begins. */
  boardEntrySeq?: number;
  trashEntrySeq?: number;
  grantedFlowTurn?: number;
  empowered: boolean;
  /** Stacking objects track 0..N. Binary objects and old snapshots use `empowered`. */
  empowerStacks?: number;
  /**
   * Stunned status (rule 424.1.a — binary: Stunned or not).
   *
   * SEMANTIC: a Stunned Unit contributes no Might to the Combat Damage Step
   * (423.1.b) while still being a normal damage recipient judged against its // RULE-DELETED-IN-1.5: 待语义复核
   * full Might (424.1.c), so this field changes future rule behaviour and IS
   * part of semanticStateHash. It is set by stun.ts::stunUnit (idempotent per
   * 423.1.a.1) and cleared at the end-of-turn cleanup (423.1.a.2, turn.ts) and
   * on leaving the Board (124.1, effects.ts::moveCardToZone).
   */
  stunned: boolean;
  /**
   * VEX — "They can't move it this turn." (Vex Apathetic, unl-150-219).
   *
   * Set on the target unit by the triggered ability resolve; read by both the
   * move enumeration and move validation paths in actions.ts (same predicate, so
   * the two paths can never diverge). Cleared at end-of-turn cleanup alongside
   * the Stunned status (317.2.c). OPTIONAL: absent unless set, so games that
   * never involve this restriction hash identically to before this field existed.
   * SEMANTIC: it changes what Standard Move actions are legal in the future.
   */
  cannotMoveThisTurn?: true;
  /**
   * ORIANNA-1B — card types GRANTED to a non-Unit object while on the Board
   * (rule 143.5.b: a Gear that becomes a Unit detaches). Read ONLY through
   * `unit-type.ts::isUnitInstance`. Written ONLY by `gear.ts::grantUnitType` /
   * `revokeUnitType`. Absent unless a grant is active; a revoke DELETES the key
   * (never `undefined`), so a game that never grants serialises identically.
   * SEMANTIC while present (it changes which Unit rules apply).
   */
  gainedTypes?: ("Unit")[];
  unitTypeSources?: string[];
  boardObjectKey?: string;
  turnEventListeners?: TurnEventListener[];

  // ─── Denormalized card info (populated via CardLookup at creation) ──
  /** Card type: "Unit", "Spell", "Gear", "Rune", "Legend", "Battlefield". */
  cardType: string;
  /** Domains the card belongs to (e.g., ["Calm", "Mind"]). */
  domains: string[];
  /**
   * Domains appended by an APPLIED LAYER EFFECT (185.3.b.1).
   *
   * 185.3.b: tokens do not have domains, so a freshly created token's
   * `domains` is the engine's domainless placeholder `["Colorless"]`. A layer
   * effect may append domains to a token ("all units and gear are that
   * domain"), which REPLACES the placeholder and is recorded here so the
   * append list is auditable and reversible while the effect applies.
   *
   * Absent means "no layer-appended domain" and is the conservative value: a
   * plain token keeps its pre-Round-38 serialized/hashed shape. SEMANTIC: a
   * real card may target a Body unit, so an appended domain changes future
   * legal targets/actions and participates in `stateHash` /
   * `semanticStateHash`.
   *
   * This field is written only by `tokens.ts::appendTokenDomains` and
   * `removeTokenDomainAppend`; nothing else may mutate `domains` on a token.
   */
  appendedDomains?: string[];
  /** Energy cost to play (null for runes, battlefields, tokens). */
  energy: number | null;
  /** Unit might stat [M] (null for non-units). */
  might: number | null;
  /** Unit power stat [P] (null for non-units). NOT the Power resource. */
  power: number | null;

  // ─── Keyword info (rule 806/813/822; denormalized from card text) ──
  /** Keyword list (e.g. ["Ambush"]). Absent/empty = no keywords (conservative). */
  keywords?: string[];
  /**
   * Printed TAGS (rule 187.1–187.11 for tokens; 479.1.b.1 lists Tags as a
   * copyable trait). Absent = no tags (conservative).
   *
   * Tokens are the only Game Objects whose tags are currently written by the
   * engine: the creating spell/ability fixes them (187.1 Recruit, 187.2 Fae,
   * 187.3 Shurima, 187.4 Mech, 187.7 Bird, 187.10 Bilgewater). They are
   * SEMANTIC — real cards read tags among units (Daisy!'s Bird/Cat/Dog/Poro
   * cost reduction, Starhound's trash return, the Brush token's +1 Might
   * aura) — so they participate in `semanticStateHash`.
   *
   * Rule 185.3.b: tags are not domains; a token's `domains` stay ["Colorless"]
   * unless an applied Layer effect appends a domain (185.3.b.1).
   */
  tags?: string[];
  electedTag?: string;
  /**
   * M6 / 759–763 — the tag NAMED "as you play" this Gear (The List: "As you
   * play this, name a tag"). The answer is made at play time (355.1) and is
   * copied onto the instance when it enters the Board; the Gear's own ability
   * then filters its targets by it.
   *
   * SEMANTIC: it fixes which units a future activation may target, so it is
   * part of `semanticStateHash` while present. Deleted — never set to
   * `undefined` — when the card leaves the Board (`moveCardToZone`), so a
   * re-played copy names again. Control changes (a stolen Gear) never touch
   * it. Absent on every card that never names a tag, so unrelated states
   * serialise byte-identically.
   */
  namedTag?: string;
  /**
   * Round 33 Stream C — abilities this TOKEN carries (184.3 / 187.11).
   *
   * Only token instances write this field today. Absent means "no granted
   * ability" and is the conservative value: every non-Shadow-Clone token keeps
   * its pre-Round-33 serialized shape, so existing hashes do not move.
   * SEMANTIC: the ability changes future legal actions/resolution, so it is
   * part of `stateHash` / `semanticStateHash` and survives replay cloning.
   */
  grantedAbilities?: TokenGrantedAbility[];
  /**
   * Scope of the Ambush permission (rule 822):
   *  - "units"      → may be played to a battlefield where you control units (822.1.b)
   *  - "enemyUnits"  → card text expands Ambush to battlefields with enemy units
   *                    (822.1.d, e.g. Rengar, Trophy Hunter)
   */
  ambushScope?: "units" | "enemyUnits";
  /**
   * R46 — a just-played permanent whose printed discard additional cost was
   * actually paid (Zed, From the Shadows ven-023-166). Read by that card's
   * "if you paid the additional cost" Play Effect condition (383.2.a.1).
   * Absent for every play that did not pay a discard cost, so pre-R46
   * serialized shapes are unchanged. SEMANTIC: it changes whether a real
   * triggered ability fires.
   */
  paidDiscardCost?: boolean;
  /**
   * JHIN-2 (owner-authorized, V4 §4.2) — the instance id of the Jhin - Virtuoso (unl-181-219) that banished this
   * Spell with its "you may banish it" ability. This is the persistent "banished with me" ledger: the Jhin count is
   * the number of Spells in a Banishment whose `banishedByInstanceId` equals that Jhin's instanceId. Written only by
   * that ability; cleared on every entry into a Non-Board zone (124.1 new object) and on every exit from Banishment,
   * so a stale value never survives. Absent on every other card (serialized shapes unchanged).
   */
  banishedByInstanceId?: string;
  banishmentVisit?: string;
  banishmentPermission?: { controllerId: PlayerId; sourceInstanceId: string };
}

// ─── Battlefield ─────────────────────────────────────────────
export interface BattlefieldState {
  cardEntityId: string;
  index: number;
  createdBy?: PlayerId;
  controllerId: PlayerId | null;
  /** Units at this battlefield (both players'). */
  units: CardInstance[];
  /**
   * Facedown Zone contents (107.3.a, capacity 1 per 107.3.b). OPTIONAL and
   * materialised only while occupied (deleted when emptied) so a game with no
   * Hide keeps byte-identical battlefield serialisation. Absent on legacy
   * states whose facedown cards still sit in `units` with `hidden === true`
   * (see hidden.ts::facedownCardsAt).
   */
  facedownCards?: CardInstance[];
  /**
   * B7 — Deploy Gear (830) present AT this Battlefield. OPTIONAL and
   * materialised only while occupied (deleted when emptied), exactly like
   * `facedownCards`, so a game with no Deploy keeps byte-identical battlefield
   * serialisation.
   *
   * Why a separate container at all: 830.1.b.3 exempts Deploy Gear from the
   * Cleanup recall, so unlike every other unattached Gear it must STAY at a
   * Battlefield. This engine's Gear location model puts Gear in its
   * controller's `base` array with `zone = "battlefield"` only TRANSIENTLY (a
   * detached Equipment awaiting recall — gear.ts), which the zone-field
   * invariant rejects as a resting state. A dedicated, occupied-only array
   * keeps that invariant meaningful: a card here has `zone = "battlefield"`
   * and `battlefieldIndex = index`, and nothing else lives here.
   *
   * Units are NEVER stored here — `bf.units` stays a pure-units array for the
   * combat/timing/scoring chains (the same discipline `facedownCards` keeps).
   */
  deployGears?: CardInstance[];
  /** Rule 190.3 — retained from the first qualifying arrival through control settlement. */
  contested: boolean;
  contestedBy?: PlayerId;
  stagedShowdown?: "combat" | "noncombat";
  defenderObjectKeys?: Record<string, string>;
  /** Who is the attacker in combat (the one who moved in). */
  attackerId: PlayerId | null;
  defenderId: PlayerId | null;
  /**
   * IVERN-REPLACE-1 — the Replace history of this slot (439.5, 439.7): the
   * entity ids of the objects that `cardEntityId` replaced, oldest first. A
   * slot's current card is the last Replace token; swapping back selects any
   * eligible layer (439.7.b.1). Token layers are inert records and are never
   * selectable. OPTIONAL and materialised only while non-empty (deleted when
   * emptied), so an unused slot keeps byte-identical serialisation and
   * semanticStateHash. SEMANTIC: it decides which card can return.
   */
  replacedFrom?: string[];
}

// ─── Costs on ChainItems (rule 206) ──────────────────────────

/**
 * Structured cost snapshot carried by a ChainItem. Structurally identical to
 * carddefs.CostSpec (duplicated here to keep types.ts dependency-free).
 */
export interface PaidCost {
  energy: number;
  powerAmount: number;
  powerDomain: string;
  /** Multi-domain Power cost (rule 135.2.e.6.c), mirroring CostSpec. */
  powerDomains?: string[];
}

/** R47 — an effect waiting for the player to choose how many of an up-to-N set to apply. */
export interface PendingEffectCount {
  /** Who answers. */
  playerId: PlayerId;
  /** The effect that will resume with the chosen count. */
  effectId: string;
  /** Inclusive upper bound (the N in "up to N"). */
  max: number;
  buffSelection?: { count: number; unitIds: string[] };
  readySource?: InstructionSource;
  reflexive?: { chainItemId: string; abilityIndex: number; referents: readonly string[] };
  /** Printed source, for audit only. */
  sourceEntityId: string;
  /**
   * Optional subject of the pending effect (Guards!: the Sand Soldier token that the [Order] pay would ready).
   * Present only for effects that need it; absent for the up-to-N effects, so their serialized shape is unchanged.
   */
  targetInstanceId?: string;
}

/**
 * Round 45/46 — a triggered ability waiting for its optional cost answer.
 * Written by `triggers.ts::finalizeTrigger` when the ability declares `cost`;
 * answered by `chooseTriggerCost` (pay) or removed by declining.
 */
export interface PendingTriggerCost {
  appliedMoveCosts?: import("./move-tax.js").AppliedMoveCost[];
  /** The Chain Item whose resolution is paused. */
  chainItemId: string;
  /** The ability's controller — the only player who may answer. */
  playerId: PlayerId;
  /** Printed identity + instance of the source (audit / stale detection). */
  entityId: string;
  instanceId: string;
  abilityIndex: number;
  /** Cost to pay; structurally identical to carddefs.CostSpec. */
  cost: {
    energy: number;
    powerAmount: number;
    powerDomain: string;
    powerDomains?: string[];
    /** 204.1.c / 416.2: "exhaust me" is a component of this base cost (CostSpec.exhaustSelf). */
    exhaustSelf?: true;
  };
}

/**
 * 355.10.c.1 / 740.4.a.1: an instruction cost awaiting its payer. Written by
 * `resolveNewestFinalized` when a resolving item carries an `instructionCost`,
 * has no payer chosen yet and has at least one legal candidate.
 */
export interface PendingInstructionCost {
  /** The Chain Item that paused (still on the Chain, not resolved). */
  chainItemId: string;
  /** The item's controller — the only player who may answer. */
  playerId: PlayerId;
  /** Human-readable cost text (e.g. "Kill a friendly unit"). */
  description: string;
  /** Legal payers at the moment the pause began, in engine traversal order. */
  candidates: string[];
}

/**
 * Round 16 Stream C — [Weaponmaster] play-time choice. Written after a
 * Weaponmaster Unit enters the board while its controller controls at least
 * one Equipment. The play pauses until that player either equips one
 * Equipment (at one [A] discount) or declines.
 */
export interface PendingWeaponmaster {
  /** The player who played the Unit and controls the choice. */
  playerId: PlayerId;
  /** The Unit that just entered the board. */
  unitInstanceId: string;
}

/** Shady Spectacles: the attach-time copy choice awaiting its controller. */
export interface PendingGearCopy {
  /** The player who equipped the Gear and controls the choice. */
  playerId: PlayerId;
  /** The Gear that was just attached (the copy's duration owner). */
  gearInstanceId: string;
  /** The Unit the Gear was attached to (the copy's recipient). */
  bearerInstanceId: string;
}

/** Neeko, Blending In: the pending "choose one of those Legends" answer. */
export interface PendingNeekoLegend {
  /** The Neeko's controller, who chooses. */
  playerId: PlayerId;
  /** The Neeko whose "when you play me" is being answered. */
  neekoInstanceId: string;
  sourceKey: string;
  chainItemId: string;
}

/**
 * Round 29 Stream A — the player's answer to an instructed Predict (rule 436).
 *
 * A Predict is "look, then choose": the looked cards are known to the player
 * before the choice is made (436.1.a). The engine resolves a Predict inside the // RULE-DELETED-IN-1.5: 待语义复核
 * resolving card's `resolve`, so the choice cannot be an ordinary mid-Chain
 * action; it is submitted while the card sits on the Chain and is PERSISTED
 * here, so a replay reproduces it without re-submitting anything.
 *
 * ONE slot, because a player can only be looking at one revealed set at a time.
 *
 * SEMANTIC: the choice determines where the looked cards end up, so it is part
 * of semanticStateHash. OPTIONAL and deleted (not emptied) once consumed, so a
 * game with no pending Predict serializes byte-identically to before.
 */
export interface PredictChoiceState {
  chainItemId?: string;
  interceptedLook?: true;
  /** The player who looked and therefore owns the choice. */
  playerId: PlayerId;
  /** Top-first instance ids the player was shown (436.1.a). */ // RULE-DELETED-IN-1.5: 待语义复核
  looked: string[];
  /** The instructing card/ability entity, for audit + stale-choice detection. */
  sourceEntityId: string;
  /** The chosen outcome. Empty `recycle` + no `topOrder` = legal "keep all". */
  choice: { recycle: string[]; topOrder?: string[] };
  /** `GameState.turnCount` when submitted — purged when the turn ends. */
  turnCount: number;
  /**
   * pending choice is not answered, Priority cannot pass (436.1.a). Absent = // RULE-DELETED-IN-1.5: 待语义复核
   * unanswered; never serialized as an empty value.
   */
  answered?: boolean;
  /**
   * Main Deck placement (Keeper's Verdict, 107.6.f) rather than a Predict look. // RULE-LEGACY-1.1
   * The answer is encoded in `choice` exactly like a one-card look
   * (`topOrder: [id]` = top, `recycle: [id]` = bottom) and is answered by the
   * ordinary `choosePredict` action carrying `placement`. ABSENT for every
   * Predict, so a game without a placement serializes exactly as before
   * (SEMANTIC once present: the destination is part of semanticStateHash).
   */
  kind?: "placement";
  /**
   * PRIM-REVEAL-FROM-DECK (core-20261009: 414.1 / the printed "Put N into your hand") — a MANDATORY take.
   * When present on a look, the answer must leave at least `takeMin` of the looked cards un-Recycled:
   * those are the cards taken into hand, and the player chooses which (by Recycling the others or by
   * ordering the kept cards). Absent = the optional Predict look (recycle any subset, including all).
   * Written only by a card whose definition declares `predictTakeMin`, so every other game serializes
   * and hashes exactly as before. SEMANTIC once present (it constrains the legal answers).
   */
  takeMin?: number;
}

/**
 * Round 32 Stream D — a resolving effect that instructs "reveal that player's
 * hand, then choose a card from it" (425.3.a / 425.4) must pause for a choice
 * the engine cannot derive. While paused, the hand is Revealed (425.1) through
 * `GameState.handReveals`, and the controller answers with `chooseHandCard`.
 *
 * ONE slot — a resolution looks at one hand at a time.
 *
 * SEMANTIC: the chosen card determines the resulting zones, so it is part of
 * semanticStateHash. OPTIONAL and deleted (never emptied) when the pause ends,
 * so a game without such an effect serializes byte-identically to before.
 */
export interface PendingHandChoice {
  /** The Chain Item whose resolution is paused. */
  chainItemId: string;
  /** The player who must choose (the effect's controller). */
  playerId: PlayerId;
  /** Owner of the Revealed hand (424.1.a.2: cards stay in that hand). */
  ownerId: PlayerId;
  /** Omitted for a private choice from the controller's own hand. */
  revealId?: string;
  /** Instructing card/ability entity, for audit + stale-choice detection. */
  sourceEntityId: string;
}

/**
 * Round 43 Stream A — rule 422: a resolving effect instructs a player to
 * "Discard N". The player discarding chooses the cards from their OWN hand
 * (423.1.a — Private Information may be used), one at a time, so a resolution
 * that reaches such an instruction pauses here.
 *
 * 422.4: when the effect instructs more discards than the hand holds, the // RULE-DELETED-IN-1.5: 待语义复核
 * player discards as many as possible and the rest of the DISCARD instruction
 * is ignored. `remaining` is therefore already clamped to the hand size at
 * `beginDiscard` time, and a hand with zero cards never opens a pause at all.
 *
 * ONE slot — a resolution discards for one player at a time. OPTIONAL and
 * deleted (never emptied) when the pause ends, so a game without a discard
 * instruction serializes byte-identically to before.
 *
 * SEMANTIC: the chosen cards determine the resulting zones, so it is part of
 * semanticStateHash.
 */
export interface PendingDiscard {
  nextDiscards?: { players: PlayerId[]; count: number };
  /** The Chain Item whose resolution is paused. */
  chainItemId: string;
  /** The player who must discard (owner of the hand, 423.1). */
  playerId: PlayerId;
  /** How many cards still have to be discarded (N > 1 asks one at a time). */
  remaining: number;
  /** instanceIds already discarded for this instruction (audit/resume). */
  picked: string[];
  /** Missing means the legacy effect-driven discard pause. */
  kind?: "effect" | "cost" | "opponentMove";
  /**
   * R85 — kind "opponentMove" (Angler Wyrm): `playerId` is the CHOSEN OPPONENT
   * who must move one of their own units to `battlefieldIndex`. Answered only
   * by `chooseOpponentMove`; never by chooseDiscardCard. Reuses this pending
   * slot (no new GameState field).
   */
  opponentMove?: { activatorId: PlayerId; battlefieldIndex: number; sourceInstanceId: string };
  /** Whether a discard cost may be declined. */
  optional?: boolean;
  /** Cost flow resumes at play finalization or repeat payment. */
  resume?: { kind: "play" | "repeat"; chainItemId?: string };
  /**
   * R46 — cards that may NOT be chosen for this discard cost. A play-time
   * "discard 1 as an additional cost to play me" excludes the card being
   * played: it is still sitting in the hand while the pause is open, but it is
   * not available to pay its own cost. Absent for effect discards and for any
   * cost that does not need an exclusion.
   */
  excludeInstanceIds?: string[];
}

/**
 * Round 29 Stream A — one RESOLVED Predict, kept as deterministic history.
 *
 * SEMANTIC (part of semanticStateHash): it records what actually happened to
 * the deck, which is the evidence a replay/audit compares against. Bounded by
 * `PREDICT_RECORD_LIMIT` (oldest dropped first) so the field cannot grow
 * without limit. OPTIONAL: absent until the first Predict resolves.
 */
export interface PredictRecord {
  playerId: PlayerId;
  sourceEntityId: string;
  /** Cards looked at, top first. */
  looked: string[];
  /** Cards put on the bottom, in placement order. */
  recycled: string[];
  /** Cards returned to the top, top first. */
  topOrder: string[];
  turnCount: number;
}

export interface ResolvedLook {
  playerId: PlayerId;
  instruction: number;
  mode?: string;
  execution?: number;
  looked: string[];
  recycled: string[];
  topOrder: string[];
  toHand?: string[];
  trashed?: string[];
}

// ─── Chain Item ──────────────────────────────────────────────

/**
 * Rule 426.1.a: A countered ChainItem "does nothing" and is cleared from
 * the chain → trash. This enum tracks the lifecycle for replay/event audit.
 *
 *  - pending:    not yet finalized (rule 329.2/329.3)
 *  - finalized: choices locked, awaiting resolution (rule 359.3.a)
 *  - countered: negated by a counter effect (rule 426.1) — will be cleared
 *  - resolving: currently executing resolve effects
 *  - resolved:  effects executed, card to trash, item leaving chain
 *  - failed:    resolution could not complete (unused in current subset;
 *               reserved for future impossible-instruction scenarios)
 */
export type ChainItemStatus =
  | "pending"
  | "finalized"
  | "countered"
  | "resolving"
  | "resolved"
  | "failed";

/** WP-D (359.3.e): per-instruction outcome. */
export type InstructionOutcome = "executed" | "ignored" | "negated";


export interface InstructionReport {
  index: number;
  outcome: InstructionOutcome;
  /**
   * WP-D2 (359.3.e.2.a / 359.3.e.14): per-target outcome. PRESENT ONLY when
   * the instruction declared targets and the ledger recorded at least one
   * verdict — an un-targeted instruction keeps the two-field shape, so every
   * pre-WP-D2 report serializes and compares exactly as before.
   */
  treatedTargets?: { instanceId: string; outcome: InstructionOutcome }[];
  reason?: string;
}

/**
 * WP-D2 — 359.3.e.2.a: a targeting restriction imposed by an effect OTHER than
 * the resolving spell's own `TargetSpec` (e.g. "a card played from facedown",
 * or a zone restriction).
 *
 * The restriction is DATA, not a predicate: a ChainItem is part of the game
 * state, so anything frozen onto it must survive `JSON`/structured cloning into
 * a replay. A closure would be dropped by the clone and silently disable the
 * restriction — the one failure mode 359.3.e.2.a exists to prevent.
 *
 * `allowedZones` is read against the target's CURRENT zone each time the
 * restriction is re-checked (play time: `actions.ts::validatePlaySpellAction`;
 * resolution: `effects.ts::restrictionViolated`). A target that moved out of
 * an allowed zone between play and resolution is therefore a legal-to-choose
 * but mistargeted-at-resolution target — exactly 359.3.e.5.
 */
export interface TargetRestriction {
  /** Stable audit id of the effect that imposed it (replay/telemetry). */
  readonly sourceId: string;
  /** Human-readable text, copied from the imposing effect. */
  readonly description: string;
  /** Zones a legal target must currently occupy. Non-empty. */
  readonly allowedZones: readonly Zone[];
  /** Optional: only these players' objects may be chosen. Absent = any. */
  readonly chooserIds?: readonly PlayerId[];
}

/**
 * 204.1.b — one selectable Base Cost of an activated ability that prints
 * several cost options before the ":". The chosen option REPLACES the spec's
 * own energy / power / xp / exhaust components (other cost components stay
 * shared). `id` is stable and unique within the ability.
 */
export interface ActivatedCostOption {
  id: string;
  costEnergy?: number;
  costPower?: { amount: number; domain: string };
  costXp?: number;
  costExhaust?: boolean;
}

/** A Unit's Location captured when its Chain Item was finalized. */
export interface TargetLocationSnapshot {
  instanceId: string;
  objectKey?: string;
  origin: { zone: "base" } | { zone: "battlefield"; battlefieldIndex: number };
}

export type ChainExitDestination = "trash" | "banishment" | "hand" | "recycle";

export interface ChainExitReplacement {
  destination: ChainExitDestination;
  sourceEntityId: string;
  sourceKey: string;
}

export interface ChainItem {
  excessAssigned?: number;
  attachment?: AttachmentEvent;
  triggerSourceObjectKey?: string;
  linkedBurnCount?: number;
  burnedCard?: BurnedCardEvent;
  createdReflexiveTriggers?: TriggerQueueEntry[];
  reflexiveReferents?: readonly string[];
  paidKillPayerIds?: string[];
  /** WP-C skeleton: cost snapshot (type only; never written yet). */
  costSnapshot?: unknown;
  /**
   * WP-D2 — 359.3.e.2.a: target restrictions imposed by an EXTERNAL effect,
   * frozen onto the item when it enters the Chain.
   *
   * "The restriction must travel with the Chain Item": play-time validation
   * reads the same snapshot resolution re-checks, so a restriction that later
   * disappears from the game (its imposing permanent left) cannot retroactively
   * make the item's resolution legal — and a restriction imposed after the play
   * cannot retroactively invalidate it.
   *
   * ABSENT for every item without such a restriction, so pre-WP-D2 replays hash
   * exactly as before. SEMANTIC when present: it changes whether the item's
   * instructions execute or are ignored.
   */
  targetRestrictions?: TargetRestriction[];
  /** New chain items pin their per-game implementation. */
  executionBindingId?: string;
  /**
   * Stable unique ID for THIS ChainItem occurrence (rule 425.3 targets // RULE-DELETED-IN-1.5: 待语义复核
   * "a card or ability on the chain" — not the card instance). A single
   * card instance may enter the chain multiple times (e.g. via Repeat or
   * re-trigger); each occurrence gets its own chainItemId.
   */
  chainItemId: string;
  instanceId: string;      // source card instance
  entityId: string;        // source card entity
  controllerId: PlayerId;
  /**
   * Mystic Reversal (750-755): the controller this spell had BEFORE its control
   * was first taken (`effects.ts::gainControlOfChainItem` is the sole writer).
   * Absent for every item whose control never changed. SEMANTIC on ChainItem
   * (N03 hash stop-gap): `timing.ts:658-668` still reads it, so it participates
   * in semanticStateHash (see rng.ts `isChainItem`). On CardInstance/Gear the
   * same-named field stays NON-SEMANTIC audit. TODO(P5): re-review after P5.
   */
  originalControllerId?: PlayerId;
  itemType: "spell" | "activatedAbility" | "triggeredAbility";
  /** Parsed effect instructions (for the resolver to execute). */
  effectText: string;
  /** Rule 329.2/329.3: Pending until the "Check Legality" step completes. */
  pending: boolean;
  resolved: boolean;
  /** Lifecycle status for counter/replay audit (rule 425). */
  status: ChainItemStatus;
  /** Target instance IDs chosen during finalization (step 2, rule 355). */
  targetInstanceIds: string[];
  /**
   * Target ChainItem IDs chosen during finalization for counter/cancel
   * spells (e.g. Wind Wall: "Counter a spell" targets a ChainItem, NOT
   * a card instance). Distinct from targetInstanceIds — Card target ≠
   * Chain target (rule 425.3). // RULE-DELETED-IN-1.5: 待语义复核
   */
  targetChainItemIds: string[];
  /** Rule 820.1.b: the optional Repeat additional cost was paid at play time. */
  repeatPaid: boolean;
  /**
   * Batch L — 811.1.c.3: this Spell was played from the Facedown Zone, NOT from
   * hand ("if you played this from your hand" is false). ABSENT for every hand
   * play, so every existing Chain Item serialises (and hashes) unchanged.
   */
  fromFacedown?: true;
  playOriginZone?: "trash" | "banishment" | "mainDeck" | "chain";
  grantedRepeatEnergyPaid?: number;
  paidRepeatElections?: (RepeatElection & { cost: import("./carddefs.js").CostSpec })[];
  additionalRepeatCostsPaid?: import("./carddefs.js").CostSpec[];
  spellBonusDamage?: number;
  tokenPlayAnswers?: Extract<Action, { type: "chooseTokenDestination" }>[];
  tokenChoiceRandomPrefix?: (number | number[])[];
  additionalEnergyPaid?: number;
  additionalPowerPaid?: number;
  /**
   * R47 — true when this item's printed `additionalCost` was paid at
   * finalization (e.g. Meditation exhausted a friendly unit). The card's
   * resolver reads it to pick the "if you do / otherwise" branch.
   */
  paidAdditionalCost?: boolean;
  /**
   * Swap Locations (Tideturner, ogn-199-298) — each chosen board Unit's
   * Location at FINALIZATION, frozen onto the item. A swap that resolves after
   * its partner has left the Board still moves the other Unit to this recorded
   * Location (446.3 / 359.3.e.5). Written only for a trigger target spec that
   * declares `differentLocationFromSource`, so every other item is unchanged.
   */
  targetLocationSnapshots?: TargetLocationSnapshot[];
  targetBoardObjectKey?: string;
  targetBoardObjectKeys?: Record<string, string>;
  /** 359.3.e.4: the elected target's trash visit, captured at finalization. */
  targetTrashEntrySeq?: number;
  /**
   * Rule 820.2 / 820.2.a: choices for each ADDITIONAL (Repeat) execution are
   * made at play time and need not equal the initial execution's. Entry `k`
   * holds the card-target set of additional execution `k + 1` (execution 0
   * always uses `targetInstanceIds`). Absent = every execution re-uses
   * `targetInstanceIds` (legacy behaviour; zero change for existing cards).
   * When present it requires `repeatPaid` and exactly one entry per additional
   * execution (resolveNewestFinalized throws otherwise — no silent fallback).
   * An empty entry means "no legal target was chosen": that execution's
   * target-dependent instructions are ignored (359.3.e.5).
   */
  repeatMoveDestinations?: (number | "base" | null)[];
  repeatBattlefieldChoices?: number[];
  repeatTargets?: string[][];
  /**
   * JAYCE-1 / 820.2.a — the mode of each additional Repeat execution (one entry per paid Repeat, same
   * length rule as `repeatTargets`). ABSENT when every execution uses the initial mode, so every
   * pre-existing replay serializes byte-identically. The timing layer swaps it in per execution.
   */
  repeatModes?: string[];  /**
   * 832.1.d / 832.1.d.1 — the objects SHOWN OFF while this item was finalized,
   * as LOCKED snapshots taken at show time (rule 355.1, FAQ Radiance
   * 2026-10-26). A linked instruction reads these, never the live objects:
   * a later buff, move or kill cannot change what was shown.
   *
   * ABSENT for every item that never showed anything off (including every
   * pre-832 replay), so those serialize and hash exactly as before. An empty
   * array is never written — "showed nothing off" is the absence of the field.
   * SEMANTIC when present: it decides what linked instructions do.
   */
  showOff?: ShowOffRecord[];
  /**
   * The BASE cost actually paid when this item was finalized (rules 356/357).
   * This is an audit/replay record of what was deducted from the Rune Pool.
   *
   * Rule 206.1: effects that need to determine an object's cost "for any
   * purpose" (e.g. Defy's targeting restriction) use its PRINTED/BASE cost,
   * ignoring alterations — they MUST NOT read this field. Read
   * printedOrCopiedCostOf(item) instead. With no cost-alteration effects
   * implemented, paidCost currently always equals the printed cost; discount
   * effects (future) will make them diverge. Repeat/additional payments are
   * tracked separately via repeatPaid (rule 820), never merged in here.
   * NON-SEMANTIC: audit-only (excluded from semanticStateHash); the payment
   * itself is already reflected in the payer's Rune Pool.
   */
  paidCost?: PaidCost;
  targetDiscounts?: { energyIds: string[]; powerIds: string[]; battlefields: number[] };
  equipExhaustPayerId?: string;
  /**
   * Copied characteristics cost (rule 206: "printed or copied cost"). Only a
   * copy effect may populate this; no copy effect exists in the engine today
   * (applyCopiedCharacteristics() throws UnsupportedRule). When present,
   * printedOrCopiedCostOf() returns this instead of the printed cost.
   */
  copiedCost?: PaidCost;
  /**
   * Destination chosen for effect-movement spells (e.g. Charm).
   * Copied from the playCard action at play time.
   */
  moveDestinations?: ("base" | number)[];
  moveDestination?: "base" | number;
  resolveDestination?: ChainExitDestination;
  chainExitReplacements?: ChainExitReplacement[];
  awaitingChainExitChoice?: true;
  /**
   * Cost within the instruction (355.10.c.1 / 740.4.a.1): the unit chosen AT
   * RESOLUTION to pay the card's `instructionCost`. NOT a target, and NOT a
   * play-time choice — the item pauses in `GameState.pendingInstructionCost`
   * until its controller picks one (`chooseInstructionCost`). Absent while the
   * choice is pending, and absent for cards without an instruction cost.
   */
  instructionCostPayer?: string;
  instructionCostDeclined?: true;
  instructionKillReceipt?: { instanceId: string; might: number };
  awaitingInstructionKillReplacement?: true;
  /**
   * Round 32 Stream D — the card chosen from a hand Revealed by this item's
   * resolution (425.4). Written by `chooseHandCard` before the paused
   * resolution resumes; its presence is what tells `resolveNewestFinalized`
   * that the pause is answered. Absent while the choice is pending and on
   * every item whose definition has no `handChoice`.
   */
  handChoiceCardInstanceId?: string;
  instructedPlay?: Extract<Action, { type: "playCard" }>;
  facedownOriginField?: number;
  /**
   * Round 32 Stream D — true once a paused hand choice has been ANSWERED, even
   * when the answer was "no eligible card remained". Without this marker the
   * resumed resolution would re-open the Reveal and pause again. Absent while
   * the choice is pending.
   */
  handChoiceAnswered?: boolean;
  /**
   * Round 43 Stream A — true once this item's "Discard N" instruction has been
   * fully answered (423.1.a / 422.4). The cards actually discarded are kept in
   * `discardPicked` for audit. Without this marker the resumed resolution would
   * restart the instruction and pause again.
   */
  discardAnswered?: boolean;
  wholeHandDiscard?: { hands: { playerId: PlayerId; remaining: string[]; count: number }[]; total: number; awaiting: string };
  /**
   * DIANA-R2 — the execution index to resume at after a paused resolution
   * (820.2). A counter-unless-pays pause resumes at the NEXT Repeat execution (its
   * answer completes the ask); a rune-choice pause resumes the SAME execution
   * (its instructions re-run and skip the answered step). Written only while a
   * pause leaves the item on the Chain; deleted when the item finishes resolving.
   */
  resumeExecution?: number;
  resumeInstruction?: number;
  resolutionOption?: string;
  /** 158.1 / Overt Operation: physical Units still awaiting their independent buff election. */
  remainingBuffSpendIds?: string[];
  interceptedView?: { key: string; owner: PlayerId; remaining: string[]; candidates: string[] };
  selectedModes?: { id: string; targets: string[] }[];
  resumeMode?: number;
  priorLooks?: ResolvedLook[];
  /**
   * DIANA-R2 P3 — "Ready up to N runes" choice has been answered (Hwei, unl-080-219).
   * Without it the resumed resolution would ask again. Absent while pending.
   */
  runeChoiceAnswered?: boolean;
  /**
   * DIANA-R2 P3 — Hwei's "draw 1" (the first instruction) has happened. A resumed
   * resolution re-runs the card from the top (timing.ts), so this stops a second draw
   * while the following discard is still owed. Absent until the draw is done.
   */
  drawAnswered?: boolean;
  /**
   * R85 — true once this item's "the chosen opponent moves a unit" instruction
   * has been answered (Angler Wyrm, 204.3). The resumed resolution would
   * otherwise open the pause again.
   */
  opponentMoveAnswered?: boolean;
  appliedMoveCostPaid?: boolean;
  /**
   * R85 — true once this item's per-player sequential choice has been fully
   * answered (Whirlwind). The resumed resolution would otherwise reopen it.
   */
  sequentialChoiceAnswered?: boolean;
  /**
   * B-1 (The Empyrean, rad-060-167; 437.1 / 355.1) — the state of this item's triggered Predict window.
   * "open": the Predict look is pending on `GameState.predictChoice` and the resolution is paused.
   * "answered": the owner answered `choosePredict`; the resumed resolution consumes the answer.
   * ABSENT for every other item, so their serialized Chain Items (and hashes) are unchanged.
   */
  triggeredPredictWindow?: "open" | "answered";
  suspendedPredictAnswer?: PredictChoiceState;
  /**
   * R85 LeBlanc Deceiver — the unit the controller chose at resolution
   * ("a copy of another unit there"), recorded when the `copyUnitThere` pause is
   * answered so the resumed resolution applies exactly that choice.
   */
  sequentialChoiceInstanceId?: string;
  /**
   * `chooseEnemyUnit` pause so the resumed resolution never reveals / recycles / draws again. `battlefieldIndex`
   * snapshots "here" (Fury only).
   */
  revealedRuneChoice?: { domain: string; branch: "fury" | "order"; battlefieldIndex?: number };
  /**
   * been applied; the resumed resolution is then a no-op.
   */
  splitAnswered?: boolean;
  /**
   * Lotus L3 — the damaged Unit's controller's answers to Prevent/Double order
   * pauses, in the order the resolution meets such events (replay decision log).
   * Written only when an order pause is answered.
   */
  damageOrderAnswers?: DamageOrderChoice[];

  splitAllocation?: Record<string, number>;
  /**
   * Void Rush — the controller's answer to the paused reveal-play. Its mere
   * PRESENCE means "answered" (resolution resumes instead of re-opening the
   * pause); `instanceId: null` = no card is banished (draw both).
   */
  revealPlayAnswer?: Pick<ChooseRevealPlayAction, "instanceId" | "placeHere" | "play">;
  instructedPlays?: import("./play-instruction.js").InstructedPlayStep[];
  awaitingInstructedChild?: true;
  privateLookSelections?: { player: PlayerId; looked: string[]; chosen?: string }[];
  remainingLookIds?: string[];
  /**
   * answered and applied (The Candlelit Sanctum).
   */
  lookRecycleAnswered?: boolean;
  /**
   * B2 (Void Hatchling) — `<consumerId>:<key>` of every reveal-replacement look
   * window already answered for this item. Absent until the first one is answered.
   */
  revealLookDone?: string[];
  priorDeckReveals?: DeckRevealRecord[];
  revealAnswers?: { revealId: string; consumerId: string; sourceKey: string; looked: string; recycle: boolean }[];
  revealRandomPrefix?: (number | number[])[];
  opponentRevealPlay?: { revealed: { owner: PlayerId; revealId?: string; instanceId?: string }[]; chosen?: string };
  /**
   * Round 43 Stream A — the card instanceIds discarded for this item, in the
   * order the player chose them (423.1.a). Audit only; absent until the
   * instruction is answered.
   */
  discardPicked?: string[];
  /**
   * Battlefield chosen for "…at a battlefield" effects (rule 355.10.d).
   * A Location choice, NOT a Card target: it is kept apart from
   * targetInstanceIds. Copied from the playCard action at play time.
   */
  battlefieldChoice?: number;
  /**
   * R85 — 403.2: the mode chosen for a choose-one triggered ability when it was
   * played. Copied from the Pending entry's `chosenMode`; absent otherwise.
   */
  chosenMode?: string;
  /**
   * Monotonic finalization order (rule 337.1.b: items are finalized in the
   * order they were appended; rule 340.1: the NEWEST finalized item resolves
   * first). null while Pending.
   */
  finalizedOrder: number | null;
  /**
   * True when this ChainItem is a TRIGGERED ability rather than a played card.
   *
   * Rules 340.2.a / 346.1: when the last item on the chain resolves and the
   * turn returns to an Open State during a Showdown, Focus passes to the next
   * player — EXCEPT when the chain was opened by a triggered ability (or an
   * ability that Adds resources). This flag is the marker for that exception.
   *
   * A triggered ability is never "played", so rule 426.1.b ("a countered card
   * is not considered played for triggers") never applies to it.
   */
  initiatedByTrigger?: boolean;
  /**
   * A2-FIX2 — set on a triggered item that joined a Chain opened by a PLAYED card
   * (a Gear played from the Facedown Zone resolves at once, 337.2, leaving only the
   * trigger on the Chain). Such a Chain is not "opened by a triggered ability", so
   * the 346.1 exception is not applied and Focus passes on close (347.1.b).
   */
  chainOpenedByPlayedCard?: boolean;
  /**
   * Which printed triggered ability of the source this item represents (index
   * into the definition's triggeredAbilities). Absent for played cards.
   */
  triggerAbilityIndex?: number;
  /** M2 — copied from `TriggerQueueEntry.extraOrdinal`; present only on an extra-trigger copy. */
  triggerExtraOrdinal?: number;
  /**
   * Token granted ability (184.3 / 187.11) carried by this Chain item. A token
   * is not a card and has no `CardDefinition`, so the item names the ability
   * on the source instance instead of indexing a definition; resolution
   * dispatches to `tokens.ts::resolveTokenGrantedAbility`.
   */
  triggerGrantedAbilityId?: string;
  /**
   * B7 — the TRIGGERED KEYWORD this item represents (830 Deploy's "when an
   * opponent holds here, kill this" / 831 Disarm's "when I attack, give an
   * enemy unit here -X [M] this turn"). Mutually exclusive with
   * `triggerAbilityIndex` and `triggerGrantedAbilityId`: a keyword has no
   * CardDefinition entry and no token body. Resolution dispatches to
   * deploy.ts / disarm.ts instead of a definition.
   */
  triggerKeyword?: TriggerQueueEntry["triggerKeyword"];
  visionGrantSourceInstanceId?: string;
  /**
   * exclusive with `triggerAbilityIndex` / `triggerKeyword` /
   * `triggerGrantedAbilityId`; resolution dispatches to delayed-effect.ts.
   * Survives the creating spell leaving the Board (393).
   */
  delayedEffect?: DelayedEffectRecord;
  /**
   * Set ONLY on a token-body `died` trigger item (187.12): where the source
   * died. Read at resolution for "here" (359.3.f.2 — the Bomb has already left
   * the Board). Absent on every other item.
   */
  triggerDeathLocation?: { zone: "base" | "battlefield"; battlefieldIndex?: number };
  /**
   * 811.1.c.3). Written only when the `played` event carried the tag, so
   * every pre-existing item serializes byte-identically. Read by Elnuk Herd's
   * "then recycle me if I was played from face down".
   */
  triggerPlayedFromFacedown?: true;

  triggerBearerInstanceId?: string;
  /**
   * Captured event Battlefield: Move destination, Score location, or an
   * opt-in trigger-condition referent (see TriggerQueueEntry.eventBattlefieldIndex).
   */
  triggerEventBattlefieldIndex?: number;
  triggerEventBattlefieldEntityId?: string;
  triggerEventSourceInstanceId?: string;
  triggerEventOrdinal?: number;
  paymentReceipt?: PlayPaymentReceipt;
  /** Akali, Deadly Weapon (ven-021-166) — the Battlefield a `moved` event left, if any (383.4). */
  triggerEventFromBattlefieldIndex?: number;
  /** 359.3.f.3: captured Move origin; independent of the source's current zone. */
  triggerEventMoveOrigin?: "base" | number;
  /**
   * Which registered Activated Ability of the source this item represents
   * (index into the specs registered in activated.ts). Present only on
   * `itemType === "activatedAbility"` items — kept SEPARATE from
   * `triggerAbilityIndex` because an activated ability is never a
   * TriggeredAbilityDefinition (rule 377.1 vs 383.2.b), and the two resolve
   * through different tables.
   */
  activatedAbilityIndex?: number;
  activatedAbilityRef?: AbilityReference;
  activatedSourceObjectKey?: string;
  activatedKeyword?: "equip";
  /** 204.1.b: the Base Cost option chosen at finalization (activated abilities with `costOptions`). */
  costOptionId?: string;
  /**
   * B5 / E8 — the value the activating player chose for an X cost
   * (`ActivatedAbilitySpec.xCost`, 356 / 204.3.a), carried from the activation
   * onto the Chain so resolution reads the amount actually paid instead of
   * guessing it from the Rune Pool.
   *
   * XCOST-1 / XCOST-REBUILD — the same field carries a Spell's "Pay any amount" X
   * (`CardDefinition.xCost`), but it is written ONLY at SETTLEMENT (204.3.a: a Cost within the
   * Instructions is paid at resolution): `resolveNewestFinalized` writes it for the execution
   * being resolved, after `chooseSpellX` has answered and paid. Never written at play, never
   * written for X = 0, and deleted again when the resolution leaves that execution. Absent
   * before settlement, so a played Bullet Time item is hash-identical to a non-X item.
   *
   * Written ONLY by `applyActivateAbility` and ONLY for an ability that
   * declares `xCost`; an item whose ability has no X cost never gets the field
   * (legacy serialisation is byte-identical). `x: 0` is a real choice and is
   * therefore distinct from an absent field. Resolution (timing.ts) rejects an
   * item that carries `x` while its ability has no `xCost` — a payload field is
   * never a silent no-op.
   */
  x?: number;
  /**
   * XCOST-REBUILD — 820.2 / 204.3.a: the X values the controller has chosen and paid so far for
   * this Spell's executions, in execution order (`[0]` = the initial execution). Written only by
   * `chooseSpellX`; a Repeat execution reads its own entry (`spellXChoices[i]`), so each execution
   * pays its own X. Absent for every Spell without an X cost and before the first settlement choice.
   */
  spellXChoices?: number[];
  /**
   * The spell CardInstance while it lingers on the Chain (rule 359.3.a).
   * Moves to its owner's Trash when the item resolves (rule 359.3.d).
   * Absent for items that never had a card — including every triggered
   * ability (rule 402.1: "this Chain Item will not have a card representing
   * it"), whose source card stays in its zone.
   */
  card?: CardInstance;
  /**
   * If this ChainItem was countered, the chainItemId of the counter source.
   * Set by counterChainItem() for replay/event audit (rule 425).
   */
  counteredBy?: string;
}

// ─── Player State ────────────────────────────────────────────
/**
 * F-B — per-player "this turn" ledger (see turn-ledger.ts for the read/write points and
 * the field-admission rule). Every count is an integer ≥ 0; the record is OPTIONAL.
 */
export interface TurnLedger {
  nonTokenUnitPlayEnergyIncrease?: number;
  battlefieldPlays?: Array<{ instanceId: string; battlefieldIndex: number; cardTypes: ("Unit" | "Gear")[] }>;
  enemyUnitChosen?: number;
  holdPoints?: number;
  conqueredFields?: number[];
  conqueringUnits?: string[];
  gearActivations?: string[];
  powerSpent?: number;
  /** Units this player controlled (at death, 383.3.a) that died this turn. Always written when the ledger is active. */
  unitsDiedControlled?: number;
  /** TURN-HISTORY: Gear this player controlled (at death, 383.3.a) that died this turn. Written only when a deck reads `gearDied`. */
  gearDiedControlled?: number;
  /** TURN-HISTORY: XP this player gained this turn (addXpEffect amounts). Written only when a deck reads `xpGained`. */
  xpGained?: number;
  /** TURN-HISTORY: cards this player discarded from hand this turn. Written only when a deck reads `cardsDiscarded`. */
  cardsDiscarded?: number;
  /**
   * The most Energy this player spent to play a single Spell this turn, including paid additional costs.
   * Written only when a deck reads `maxEnergySpentOnSpell`.
   */
  maxEnergySpentOnSpell?: number;
  /**
   * DRAW-ORDINAL — 414.1: cards this player has drawn this turn (every Draw action, including Burn Out
   * replacement draws; a Skipped Draw Phase draws nothing). Written only when a deck reads it
   * (`cardsDrawnThisTurn`), reset with the rest of the ledger at the Ending Phase (317.2.c).
   */
  cardsDrawnThisTurn?: number;
}

/**
 * TURN-HISTORY — the this-turn facts a card condition may read (turn-ledger.ts). Closed vocabulary:
 * a card naming any other fact is refused at registration. A fact is written only in a game whose
 * deck reads it (`GameState.turnLedgerReads`), so every other game serialises and hashes unchanged.
 */
export type TurnLedgerFact =
  | "battlefieldPlays" | "enemyUnitChosen" | "holdPoints" | "conqueredFields" | "gearActivations" | "powerSpent"
  | "cardsDrawnThisTurn"
  | "conqueringUnits"
  | "unitsDiedControlled"
  | "gearDiedControlled"
  | "xpGained"
  | "cardsDiscarded"
  | "maxEnergySpentOnSpell";

/**
 * One Astral Heron-style "your next card costs less" credit (see
 * PlayerState.nextCardDiscounts). `energy` reduces the Energy component and
 * `rainbow` reduces the Power component (356.4.c.1 / 356.4.c.2 / 356.6).
 */
export interface NextCardDiscount {
  /** The source object that generated the credit (Heron's instanceId). */
  sourceInstanceId: string;
  /** GameState.turnCount in which the credit was generated; it expires with that turn. */
  turnNumber: number;
  energy: number;
  rainbow: number;
  cardType?: "Unit" | "Gear" | "Spell";
}

export interface HandGearEnergyCredit {
  grantId: string;
  turnNumber: number;
  maxPrintedEnergy: number;
}

export type NextPlayEffect =
  | { scope: "Unit"; accelerate?: true; anyBattlefield?: true; entersReady?: true; onPlay?: "buff" | "readyAndBuff" }
  | { scope: "Spell"; repeatAtBaseCost?: true; bonusDamage?: number };

export interface NextPlayEntitlement {
  source: { entityId: string; instanceId: string };
  duration: Extract<ModifierDuration, "untilEndOfTurn">;
  turnNumber: number;
  effect: NextPlayEffect;
}

export interface GrantedRepeatElection {
  battlefieldChoice?: number;
  moveDestination?: number | "base";
  targets: string[];
  mode?: string;
  keywordEnergyCredits?: number;
}

export interface RepeatElection extends GrantedRepeatElection {
  printedCostIndex?: number;
}

export interface PlayerState {
  id: PlayerId;
  /** Entity ID of the champion legend. */
  legendEntityId: string;
  /** Entity ID of the chosen champion. */
  championEntityId: string;

  points: number;
  xp: number;

  /** Cards in hand (hidden from opponent). */
  hand: CardInstance[];
  /** Main deck (order matters, face-down). */
  mainDeck: CardInstance[];
  /** Rune deck (order matters, face-down). */
  runeDeck: CardInstance[];
  /** Trash (public). */
  trash: CardInstance[];
  /** Banishment (public). */
  banishment: CardInstance[];
  /** Base: units and gear at the player's base. */
  base: CardInstance[];
  /** Channeled runes on the board. */
  runeBoard: CardInstance[];
  /** Legend zone: the legend card (always here). */
  legendZone: CardInstance;
  /**
   * and/or gear twice this turn" (Ezreal, Prodigal Explorer). Written only for a
   * controller whose Legend tracks choices; ABSENT otherwise, so the semantic hash
   * of games without that Legend is unchanged. Read live; `turn` is GameState.turnCount.
   */
  enemyChoiceTally?: { turn: number; count: number };
  /**
   * 107.4.d.1 / 174.2.b — legends CREATED during play ("Some effects may add a
   * legend card or token to the Legend Zone. These legends are not Champion
   * Legends."). The Champion Legend keeps its single slot in `legendZone`;
   * this array holds only non-Champion legends made mid-game, so the existing
   * single-slot semantics are untouched.
   *
   * OPTIONAL and materialised only once a legend has been created (see
   * legend.ts::createLegend), so every game with no created legend keeps its
   * pre-existing serialized/hashed bytes.
   *
   * SEMANTIC: created legends are legal targets (174.5) and can be read by
   * effects, so they participate in `stateHash` / `semanticStateHash`.
   */
  createdLegends?: CardInstance[];
  /**
   * Neeko's private, persistent registration. Each template has a stable choice
   * ID and supplies printed characteristics for creation. Only created copies
   * occupy the Legend Zone. An explicit empty list is a completed registration.
   */
  neekoLegendPool?: readonly CardInstance[];
  /**
   * F1 — the sideboard: one instance per `DeckDefinition.sideboardEntityIds`
   * entry, owner/controller = this player, zone "sideboard". Materialised once at
   * setup; no rule path scans it (play validation reads hand + Champion Zone
   * only), so it is never drawn and cannot be played. OPTIONAL and materialised
   * only for a deck that declares a sideboard, so every existing game keeps its
   * exact serialized/hashed bytes. SEMANTIC when present: the held cards are part
   * of the match's card pool, so they participate in the hash.
   */
  sideboard?: CardInstance[];
  /** Champion zone: the champion unit (starts here). */
  championZone: CardInstance | null;

  /** Battlefield indices scored this turn (for once-per-bf-per-turn). */
  scoredBattlefieldIndices: number[];
  /** Whether mulligan has been completed. */
  mulliganDone: boolean;
  /** Whether this player gets an extra channel (second player first turn). */
  hasExtraChannel: boolean;
  /** Counters for actions this turn (for game limits). */
  actionsThisTurn: number;
  /** Cards played by this player during the current turn. */
  cardsPlayedThisTurn: Array<{ instanceId: string; turnNumber: number }>;
  /**
   * Astral Heron (ven-044-166) — "your next card costs {2 Energy}{2 Rainbow} less":
   * one-shot discount credits granted to this player for their NEXT card play.
   * Each credit is generated when a source's trigger resolves, is valid only for
   * the turn it was granted in (the window of 420.5 / Q2), and is consumed as a
   * whole by the next matching completed play (`markCardPlayed`). Stacked credits sum.
   * OPTIONAL and deleted (never set to undefined) when empty, so games that never
   * use it keep their serialised bytes and semantic hash. See next-card-discount.ts.
   */
  nextCardDiscounts?: (NextCardDiscount | HandGearEnergyCredit | NextPlayEntitlement)[];
  /**
   * R86 — Shadow Watcher (unl-037-219): "If a friendly unit died during your
   * Beginning Phase this turn, I enter ready." Set by the kill path when a
   * Unit this player controls dies while they are the Turn Player in the
   * Beginning Phase; cleared at end of turn. OPTIONAL: absent unless set, so
   * games without the event keep their serialised state and hash.
   */
  unitDiedInBeginningPhaseThisTurn?: true;
  /**
   * core-20261009 · ogn-290-298 (The Arena's Greatest) — this player's FIRST
   * Beginning Phase has already queued the per-game "gains 1 point" window
   * (315.2.a). Written only at that queue step; never cleared. OPTIONAL: absent
   * unless the window was spent, so every other game keeps its serialised state
   * and semantic hash byte-for-byte.
   */
  firstBeginningPhaseSpent?: true;
  /**
   * F-B — this-turn ledger (本回合账本). Written only by turn-ledger.ts producers and
   * deleted at the Ending Phase (317.2.c). OPTIONAL: absent unless an event happened
   * this turn, so untouched games keep their serialised state and hash. Read through
   * `turnLedgerOf` (never directly) so a missing record reads as zero.
   */
  turnLedger?: TurnLedger;
  /**
   * P1a — "units enter ready this turn" records (Bushwhack / Confront). Two
   * independent keys, set by the spell's resolve and deleted at end of turn
   * (turn.ts). OPTIONAL: absent unless set, so unused games keep their hash.
   *  - `friendly`: Bushwhack — every Unit that enters the Board under this
   *    player's control this turn (play, token, create token, effect placement).
   *  - `playedOnlyByPlayer`: Confront — only Units this player PLAYS this turn
   *    (viaPlay), not created tokens and not moves.
   */
  unitsEnterReadyThisTurn?: { friendly?: true; playedOnlyByPlayer?: true };
  /**
   * P1b-1 — Stand United (ogn-053-298) "Buffs give an additional +1 [M] to
   * friendly units this turn." Set by the spell's resolve, read live by
   * effects.ts::buffExtraMightThisTurn (Might Arithmetic, 479.4) and deleted at
   * end of turn (turn.ts, 317.2.c). OPTIONAL: absent unless set, so unused games
   * keep their hash.
   */
  buffsGiveExtraMightThisTurn?: true | number;
  /**
   * 820 — Temporal Portal: "Give the next spell you play this turn [Repeat]
   * equal to its cost." OPTIONAL: absent unless granted (old games hash
   * unchanged). Consumed by the next Spell played (paid Repeat or not),
   * deleted at turn end (317.2). `turnNumber` = GameState.turnCount.
   */
  pendingRepeatGrant?: { sourceInstanceId: string; turnNumber: number };
  /**
   * Delayed End-of-Turn Token — "at end of turn, create tokens at a
   * battlefield" records scheduled for this player (delayed-token.ts).
   *
   * OPTIONAL and materialised only once something is scheduled, so every game
   * that never uses the primitive keeps its pre-existing serialized bytes.
   * Consumed and dropped by `turn.ts::processEndTurn` (317.1), so no record
   * survives its scheduling turn.
   *
   * SEMANTIC: the records decide which tokens exist after the Ending Step, so
   * they participate in `stateHash` / `semanticStateHash`.
   */
  delayedTokenEffects?: DelayedTokenAtEndOfTurn[];
  /**
   * Delayed abilities scheduled for an Ending Step or this player's next Main.
   * Omitted while empty so games that never create one serialize unchanged.
   */
  delayedEffects?: DelayedEffectRecord[];
  turnEventListeners?: TurnEventListener[];
  nextHoldReturns?: DelayedEffectRecord[];

  /**
   * R85 — persistent "you can look at their facedown cards this turn" grants
   * (Scuttle Crab, unl-053-219) HELD BY THIS PLAYER AS THE VIEWER. Ids +
   * player ids only, never card faces.
   *
   * Stored per-viewer on purpose: the permission is a knowledge edge from this
   * player to another player's facedowns, so it belongs to the player that
   * holds it and cannot be read as a global/public fact (425.1 — this is not a
   * Reveal; a third seat never sees it). `GameState` gains NO top-level field.
   *
   * SEMANTIC while present: it widens this viewer's observations, which is
   * what an AI player may act on. Turn-scoped (`turnCount`) and deleted — not
   * emptied — by `clearFacedownViewGrants` in the Ending Phase (317.2.c), so a
   * game that never grants the permission serialises exactly as before.
   * Read/written only through `facedown-view.ts`.
   */
  facedownViewGrants?: FacedownViewGrant[];

  // ─── Resource Pool (rule 166: Rune Pool) ──────────────────────
  /** Available Energy in the Rune Pool (rule 166.1). Resets each turn (167). */
  energyPool: number;
  /** Available Power by domain in the Rune Pool (rule 163.2). Key = domain name or "Universal". */
  powerPool: Record<string, number>;
  /**
   * M1 — restricted resources ("spend this Energy/Power only to …"; Diana,
   * Iron Revenant, Kai'Sa, Lux, Ornn). Flat buckets keyed
   * `energy:<use>` / `power:<use>:<domain>` (see restricted-resources.ts).
   * Written ONLY while non-empty and `delete`d when emptied or at 167 pool
   * clear, so a game that never Adds restricted resources serialises (and
   * hashes) byte-identically to before this field existed.
   */
  restrictedPool?: Record<string, number>;
}

// ─── Version Info ────────────────────────────────────────────
export interface VersionInfo {
  rulesVersion: string;
  engineVersion: string;
  cardDataVersion: string;
}

// ─── Play-Time Choices (rule 355.1, WP-A) ────────────────────

/**
 * Rule 355.1 — a choice made "as you play" a card, i.e. after the card is
 * chosen but BEFORE it becomes a Chain Item (or enters the Board).
 *
 * `355.1.a` extends this to the yes/no of paying an OPTIONAL ADDITIONAL COST.
 * A card opts into the window by declaring `playTimeChoices` on its
 * `CardDefinition`; the engine then suspends the play and asks.
 *
 * Discriminated on `kind` so a new choice form is a compile error at every
 * consumer, never a silently ignored field:
 *  - `additional-cost` — pay (or decline) a printed additional cost. The
 *    `costKind`/`amount` mirror `AdditionalCostSpec` so the payment runtime is
 *    the existing `additional-cost.ts` primitives, not a parallel one.
 *  - `instruction` — a non-cost "as you play me" instruction (its legality is
 *    decided when it resolves). Declared and enumerated by WP-A; committing one
 *    without a registered resolver is an explicit `UnsupportedRule`.
 */
export type PlayTimeChoice =
  | {
      kind: "additional-cost";
      /** Stable id within one window; used by both the play and the decline action. */
      id: PlayTimeChoiceId;
      /** Mirrors `AdditionalCostSpec.kind` — a new form needs a runtime first. */
      costKind: "energy" | "xp" | "exhaust-unit" | "kill-unit";
      /** Energy/XP amount; absent for target-based costs. */
      amount?: number;
      /** 355.1.a: "you may" — only optional choices can be declined. */
      optional: boolean;
    }
  | {
      kind: "instruction";
      id: PlayTimeChoiceId;
      /** The compiled instruction to run inside the window (WP-D interop). */
      instructionId: string;
      /** Targets bound at play time, if the instruction takes any (355.7). */
      targets?: readonly string[];
      optional: boolean;
    }
  | {
      /**
       * 832.1.c.2 — "[Show Off] [Object]": the controller decides, WHILE
       * FINALIZING, whether to reveal a hand card and/or pick a friendly board
       * object. 832.1.c.2 routes that decision through 355.1, so it is a
       * play-time choice and reuses the existing window — no second timing.
       */
      kind: "show-off";
      id: PlayTimeChoiceId;
      /** 832.1.b.1 — what may be shown and from where. */
      spec: ShowOffSpec;
      /** 832.1.c: "you may" — a Show Off is always declinable. */
      optional: boolean;
      /**
       * The ANSWER: the objects the player picks/reveals, by instanceId. Absent
       * on the DECLARATION (a card registers the clause, not a choice), present
       * only on the answer the play carries. `selectShowOffSet` validates the
       * whole set against `spec` in one shot — no partial acceptance.
       */
      pickedInstanceIds?: readonly string[];
    }
  | {
      /**
       * 759–763 — "As you play this, name a tag." A mandatory play-time choice
       * (a printed "name a tag" has no "may"). The ANSWER is a tag from the
       * 763.1 table (`NAMEABLE_TAGS`), carried by `choosePlayTimeOption.namedTag`
       * and written on the resumed play; the declaration never carries one.
       */
      kind: "name-tag";
      id: PlayTimeChoiceId;
      gainOneOf?: readonly string[];
      /** Always false for a printed "name a tag"; kept for the shared window shape. */
      optional: boolean;
    };

/** Rule 355.1 — opaque, stable identifier of a play-time choice within a window. */
export type PlayTimeChoiceId = string;

// ─── Show Off (rule 832, Radiance; FAQ 2026-10-26) ──────────

/**
 * 832.1.b.1 — the "[Object]" of a "[Show Off] [Object]" clause, reduced to the
 * card-type axis the engine can evaluate exactly. `card` and `any` are the
 * rule's generic "a card" / "a game object" wording.
 */
export type CardTypeFilter = "unit" | "spell" | "gear" | "card" | "any";

/**
 * 832.1.b.1 / 832.1.c — WHAT may be shown, and from WHERE.
 *
 * The spec is a declaration-time constant (it comes from printed text), never a
 * mutable game-state record. `count` > 1 covers 832.1.c.3's multi-object sets;
 * `distinctNames` covers "five units with different names".
 */
export interface ShowOffSpec {
  targetKind: CardTypeFilter;
  /** 832.1.c: "from your hand and/or ... on the board". Default both. */
  sources?: readonly ("hand" | "board")[];
  /** 832.1.b.1: how many objects the set must contain (>= 1). */
  count: number;
  /** 832.1.b.1 "a card with Energy cost [7] or more" — printed Energy floor. */
  minEnergy?: number;
  /** 832.1.b.1 "a card with [Hidden]" — a required printed/granted keyword. */
  requiresKeyword?: string;
  /**
   * 832.1.b.1 "a Mech" — a required printed type tag, matched exactly against
   * `CardInstance.tags` (e.g. "Mech"). Batch C (Incorrigible Construct).
   */
  requiresTag?: string;
  /**
   * 832.1.d.1 — the consumer needs the shown object's Power cost (The Empyrean:
   * "[Predict] equal to its Power cost"). Opt-in: only when true does
   * `snapshotShownObject` write `ShowOffRecord.powerCost`, so every record of a
   * consumer that does not declare it stays byte-identical (empty = no field).
   */
  recordPowerCost?: boolean;
  /** 832.1.b.1 "five units with different names". */
  distinctNames?: boolean;
  /**
   * 832.2.a — the keyword instance this clause belongs to. Unqualified linked
   * instructions bind to all of the source's own instances, so an absent id is
   * the supported form; an explicit cross-source id is `UnsupportedRule`.
   */
  linkedKeywordId?: string;
}

/**
 * 832.1.d.1 / FAQ Radiance 2026-10-26 — the information LOCKED at show time.
 *
 * This is a SNAPSHOT, not a live view: `might` is the Might the object had when
 * it was shown, and every later buff / move / death is irrelevant to it
 * (Primordial Roar: the shown 4 [M] unit still deals 4 after a -2 [M]).
 * Stored on the ChainItem so resolution reads the frozen record.
 *
 * SEMANTIC: written only while a Show Off was actually committed, and its
 * content decides what a linked instruction does — so it participates in
 * `semanticStateHash` through the ChainItem.
 */
export interface ShowOffRecord {
  instanceId: string;
  entityId: string;
  /** 832.1.c: the controller who showed it off (friendly objects only). */
  controllerId: PlayerId;
  /** 832.1.c: which of the two legal sources the object came from. */
  source: "hand" | "board";
  /** The zone at show time (a later move does not rewrite this). */
  zone: Zone;
  battlefieldIndex?: number;
  /** The printed identity — two copies of one card share it (832.1.b.1). */
  name: string;
  /** Might at show time; `null` for a non-Unit (never a live read). */
  might: number | null;
  tags: string[];
  keywords: string[];
  /** Printed Energy cost at show time (`null` for cards without one). */
  energy: number | null;
  /**
   * 832.1.d.1 — printed Power cost at show time (`CardInstance.power`, absent = 0).
   * OPTIONAL and written ONLY when the consumer's spec declares `recordPowerCost`;
   * the key is absent (never `undefined`) otherwise, so Gutter Guardian / Rousing
   * Display records serialize and hash exactly as before.
   */
  powerCost?: number;
}

/**
 * Rule 355.1 — the open window recorded on `GameState` while a play waits for
 * its play-time choices. See `play-time-window.ts` for the operations.
 *
 * OPTIONAL and deleted once the play completes, so a game that never suspends
 * on play-time choices serializes exactly as before (and its
 * `semanticStateHash` is unchanged). SEMANTIC while present: it decides which
 * play is mid-flight and which answers are owed.
 */
export interface PlayTimeWindow {
  grantedFlow?: true;
  equipPayment?: Extract<Action, { type: "equipGear" }>;
  chooseModes?: 2;
  playerId: PlayerId;
  instanceId: string;
  choices: readonly PlayTimeChoice[];
  committed: boolean;
}

// ─── Making New Choices (rules 750–755, WP-M) ────────────────

/**
 * Rule 752.1 — the choices a remake effect may replace: "locations to be
 * played to, modes, destinations, and targets". Listed in rules order.
 */
export type RemakeChoiceKind = "locations" | "modes" | "destinations" | "targets";

/**
 * Rule 753 — ONE complete remake answer.
 *
 * A set, not a delta: the player "must choose to remake ALL choices made for a
 * chain item", so an answer replaces the item's whole target set. A partial
 * answer is rejected (`remake.ts::remakeAllChoices` → `kind: "partial"`).
 */
export interface RemakeChoiceSet {
  chosenMode?: string;
  selectedModes?: ChainItem["selectedModes"];
  targetChainItemIds?: string[];
  repeatModes?: string[];
  repeatMoveDestinations?: ChainItem["repeatMoveDestinations"];
  repeatBattlefieldChoices?: ChainItem["repeatBattlefieldChoices"];
  repeatTargets?: string[][];
  moveDestination?: ChainItem["moveDestination"];
  moveDestinations?: ChainItem["moveDestinations"];
  battlefieldChoice?: number;
  /**
   * The item's full new `targetInstanceIds`. Member order carries no meaning
   * for a single target group (355.9), matching how play-time sets are handled.
   */
  targetInstanceIds: string[];
}

/**
 * Rule 750–753 — a remake in progress: a legal subject was found with at least
 * one legal choice-set, and the player has not answered yet.
 *
 * Present only during the pause, so a game that never remakes serializes
 * exactly as before. SEMANTIC while present: it is an outstanding task and the
 * answer decides the item's targets.
 *
 * Scope note: "chain item" here is `ChainItem.chainItemId` (the chain
 * OCCURRENCE, rule 425.3), never the source card's `instanceId` — one card
 * instance can be on the chain more than once and only one occurrence's
 * choices are remade.
 */
export interface PendingRemake {
  resumeChainItemId?: string;
  /** The chain occurrence whose choices are being remade (750). */
  chainItemId: string;
  /** The player who owes the answer (751 / 753). */
  requesterId: PlayerId;
  /** The effect that opened the pause, for audit/replay. */
  sourceEntityId: string;
  /**
   * The choice kinds this remake covers. 753: always EVERY kind the engine can
   * remake for the item — a partial KIND list is as illegal as a partial target
   * set.
   */
  choiceKinds: readonly RemakeChoiceKind[];
  /**
   * "You may make new choices" (Mystic Reversal): the requester may DECLINE with
   * `remakeChoices { decline: true }`. Present (true) only for an optional
   * remake; a mandatory remake (753) never carries it.
   */
  optional?: true;
}

// ─── Game State ──────────────────────────────────────────────
/**
 * The authoritative game state. All rules logic reads from and writes to
 * a filtered PlayerObservation and submit Actions.
 */
/**
 * Lotus L1 — one recorded damage modifier (turn-scoped ledger entry).
 *
 * L1 is BEHAVIOUR-NEUTRAL: the ledger is only recorded. No damage path
 * (dealDamage / combat / tank) reads it yet, so no damage value changes.
 * `kind` is the only supported modifier ("double"); later layers add their
 * application semantics. `createdTurn` ties the entry to the turn that created
 * it (317.2.c: expires at that turn's Ending Phase). `createdAt` is the
 * monotonic creation sequence (tie-break / audit order).
 */
/** Imperial Decree watch: a this-turn delayed trigger that kills a unit once it takes damage. */
export interface DamageKillWatch {
  /** Same Board object through Moves; leaving for a Non-Board Zone breaks identity. */
  nextDamageTo?: { instanceId: string; boardObjectKey: string };
  id: string;
  /** The spell that created it (audit; the card is in Trash — 393). */
  sourceEntityId: string;
  sourceInstanceId: string;
  /** 182 — controller of the Delayed Ability (the caster). */
  controller: PlayerId;
  /** Turn the watch was created in; it expires at that turn's Ending Phase (317.2.c). */
  createdTurn: number;
}

/**
 * Deadly Flourish watch (unl-073-219): a this-turn delayed trigger that plays a Gold gear token
 * when THIS Unit dies. Consumed by the first matching death (death-watch.ts).
 */
export interface DeathWatch {
  cleanupReflexiveIndex?: number;
  onDeathAbilityIndex?: number;
  id: string;
  /** instanceId of the Unit whose death is watched ("it"). */
  targetInstanceId: string;
  /** boardEntrySeq of that Unit at creation — a re-entered object is a different Board object (359.3.f.3.a). */
  targetBoardEntrySeq?: number;
  /** The spell that created it (audit; the card is in Trash — 393). */
  sourceEntityId: string;
  sourceInstanceId: string;
  /** 182 — controller of the Delayed Ability (the caster). */
  controller: PlayerId;
  /** Turn the watch was created in; it expires at that turn's Ending Phase (317.2.c). */
  createdTurn: number;
}

export interface DamageModifier {
  id: string;
  targetInstanceId: string;
  kind: "double";
  createdTurn: number;
  sourceEntityId: string;
  createdAt: number;
}

export type InstructionSource = Readonly<Pick<ChainItem, "controllerId" | "itemType"> & { instanceId?: string }>;

export interface ResolvingEffect {
  readonly spellBonusDamage?: number;
  readonly controllerId: PlayerId;
  readonly chosenInstanceIds: readonly string[];
}

export type UnitEffectChange = { outcome: "stun" | "return-to-hand" } | {
  outcome: "might-loss";
  modifier: TemporaryModifier;
  minimum?: number;
  applied?: readonly { effectId: string; sourceKey: string }[];
};

export type IncomingUnitEffect = ResolvingEffect & UnitEffectChange;

/**
 * INTERCEPT-1 — the shape of an event another effect/card **proposes**.
 *
 * 370.1.a defines an event as the singular moment produced by a Game Action; a
 * Replacement Effect (369.1) applies to "any event or instruction that
 * qualifies". Until now the dispatcher only knew terminal card events
 * (kill / trash-destination / unit-effect), which carry a card but not the
 * proposal that would produce it — so an interceptor could not tell *what was
 * being proposed*, *to which targets*, or *by whom*. These three fields are the
 * minimum extra surface an interceptor needs; nothing here is card-specific.
 *
 * 372: when several interceptors qualify, the controller of the affected object
 * orders them; 370.2: one interceptor applies at most once to a proposal.
 */
export interface ProposedEventDescriptor {
  /**
   * Stable identity of THIS proposal occurrence. Re-dispatching the same
   * proposal (e.g. after a paused choice) keeps the id, which is how 370.2's
   * "only once" is enforced across dispatches.
   */
  readonly proposalId: string;
  /** The proposed change, e.g. "kill", "damage", "move", "discard". */
  readonly verb: string;
  readonly combatTie?: {
    readonly battlefieldIndex: number;
    readonly defenderId: PlayerId;
    readonly survivors: readonly Readonly<Pick<CardInstance, "instanceId" | "controllerId" | "damage">>[];
  };
  /** The player proposing it (the effect's controller) — 372.1's "actor". */
  readonly actorId: PlayerId;
  /** The affected objects, in the order the proposal names them. */
  readonly targetInstanceIds: readonly string[];
  /** Proposal parameters that participate in matching (amount, destination…). */
  readonly parameters?: Readonly<Record<string, number | string>>;
}

export type DiscardCostContinuation =
  | { kind: "activation"; action: Extract<Action, { type: "activateAbility" }>; costEnergy: number; reference?: AbilityReference }
  | { kind: "trigger"; queueIndex: number; targets?: string[] }
  | import("./play-from-zone.js").ZoneDiscardPayment
  | { kind: "choice"; answer: ChooseDiscardCardAction };

export type UnitTokenPlay = CreateTokenOptions | CreateUnitTokenOptions;
export type TokenReplacementAnswer = { proposalId: string; effectId: string; sourceKey: string };

type ReplacementEntry = {
  killerController?: PlayerId;
  killingSpellController?: PlayerId;
  orderBeforePayment?: true;
  affectedController?: PlayerId;
  remainingOnDecline?: { effectId: string; sourceEntityId: string; sourceKey: string }[];
  discardCost?: DiscardCostContinuation;
  chainItemId?: string;
  cardInstanceId: string;
  chooser: PlayerId;
  candidates: { effectId: string; sourceEntityId: string; sourceKey: string }[];
  originZone?: Zone;
} & (
  | { kind: "kill" | "trash-destination" | "chain-exit"; cause: string; trashPlayerId: PlayerId }
  | { kind: "unit-effect"; incoming: IncomingUnitEffect; cause?: never; trashPlayerId?: never }
  | { kind: "proposed-event"; proposal: ProposedEventDescriptor; cause: string; trashPlayerId?: never }
  | { kind: "token-play"; token: UnitTokenPlay; cause?: never; trashPlayerId?: never;
      resume?: { before: GameState; action: Action; answers: TokenReplacementAnswer[];
        samples: (number | number[])[]; rngStart?: import("./rng.js").RngState } }
);

export interface GameState {
  spellDamageForCleanup?: Record<string, PlayerId>;
  damageControllerForCleanup?: Record<string, PlayerId>;
  deathRecallGrants?: { grantId: string; targetId: string; targetKey: string; playerId: PlayerId; powerDomain: string | null }[];
  tokenReplacementAnswers?: TokenReplacementAnswer[];
  gearControlEffects?: {
    sourceId: string; sourceKey: string; gearId: string; gearKey: string;
    previousController: PlayerId; controller: PlayerId;
  }[];
  readonly executionConfig: ExecutionConfiguration;
  players: [PlayerState, PlayerState];
  turnPlayerId: PlayerId;
  firstPlayerId: PlayerId;
  phase: Phase;
  turnCount: number;
  /**
   * P1b-1 — Guerilla Warfare (ogn-264-298) "You can hide cards ignoring costs
   * this turn." `[playerId]: true` means every Hide that player performs this
   * turn skips its [A] Hidden cost (163.2.b). Written by the spell's resolve,
   * deleted at end of turn (turn.ts, 317.2.c). OPTIONAL: absent unless set.
   */
  hideIgnoreCostsThisTurn?: Partial<Record<PlayerId, true>>;
  /**
   * Brynhir Thundersong (ogn-026-298) "When you play me, opponents can't play cards this turn."
   * `[playerId]: true` means that player may not perform any play-a-card action (playCard,
   * playFromHidden, playFromTrash, flowPlay) for the rest of this turn (383.4.a.1, 317.2.c).
   * A list restricts only the named card types (Cataclysm, rad-084-167).
   * Written at resolution, deleted at end of turn (turn.ts). OPTIONAL: absent unless set,
   * so games that never lock a player keep their hash.
   */
  cantPlayCardsThisTurn?: Partial<Record<PlayerId, true | readonly string[]>>;
  /**
   * P1b-2a — "use this ability once on your turn" ledger (Black Market, rad-158-167:
   * "Each player may use this ability once on their turn"). Key
   * `${sourceObjectId}|${playerId}|${turnCount}` → true. Each source object keeps its own
   * counter (never shared between two Black Markets). Written when the activation's costs are
   * paid (before any Counter can matter), deleted at end of turn (turn.ts, 317.2.c).
   * OPTIONAL: absent unless an ability with `oncePerPlayerTurn` was activated.
   */
  activatedUsesThisTurn?: Record<string, true>;
  /**
   * Lotus L1 — turn-scoped damage modifier ledger (damage-modifiers.ts).
   * OPTIONAL: deleted (never emptied) when it has no entries, so a game without
   * a recorded modifier serializes and hashes exactly as before. Behaviour-neutral
   * in L1 (nothing reads it yet).
   */
  damageModifiers?: DamageModifier[];
  /**
   * Lotus L1 — monotonic high-water mark for `DamageModifier.createdAt`. Written
   * only when a modifier is recorded; absent in games that never record one.
   */
  damageModifierSeq?: number;
  /**
   * Imperial Decree — "When any unit takes damage this turn, kill it." Turn-scoped
   * damage-taken watches (damage-kill-watch.ts). OPTIONAL: deleted (never emptied)
   * when no watch is live, so a game without one serializes and hashes as before.
   * Cleared in the Ending Phase Expiration Step (317.2.c).
   */
  damageKillWatches?: DamageKillWatch[];
  /**
   * Deadly Flourish — "When it dies this turn, play a Gold gear token exhausted." Turn-scoped
   * death watches (death-watch.ts). OPTIONAL: deleted (never emptied) when no watch is live, so a
   * game without one serializes and hashes as before. Cleared in the Ending Phase Expiration Step (317.2.c).
   */
  deathWatches?: DeathWatch[];
  /**
   * Lotus L3 — a non-combat Deal that met BOTH a Prevent and a Double is paused
   * until the damaged Unit's controller picks the order. OPTIONAL and SEMANTIC:
   * absent unless such a Deal paused (nothing else writes it), and deleted on
   * answer. While present only `chooseDamageOrder` (or concede) is legal. The
   * paused chain item's resolution was rolled back to its start; the answer is
   * logged on the item and the SAME resolution is re-run (damage-order.ts).
   */
  pendingDamageOrder?: PendingDamageOrder;
  battlefields: [BattlefieldState, BattlefieldState, ...BattlefieldState[]];
  chain: ChainItem[];
  /**
   * Token-create only: monotonically increasing high-water mark for generated
   * `token-<n>` instance IDs. Optional and absent until a token is created, so
   * games/replays without token creation serialize exactly as before.
   * A token that ceases to exist (186.1) must not have its instance ID reused
   * while a death record or audit trace still refers to it; the state scan in
   * tokens.ts only covers objects that currently exist, so this counter keeps
   * the serial moving forward (Round 29 Stream B).
   */
  nextTokenSerial?: number;
  /**
   * Elder Dragon damage ledger switch (142.4.c, 142.3.a). Set ONCE at game setup
   * (game.ts::createGame) when a card in either player's deck declares
   * `lethalDamageOverride`. Absent in every other game, so the damage ledger
   * (`CardInstance.damageBy`) and this flag add no bytes to those states.
   */
  damageLedgerActive?: true;
  /**
   * F-B — this-turn unit-death ledger switch (turn-ledger.ts). Set by game.ts::createGame
   * only when a card in either player's deck reads the ledger (`entersReadyIf:
   * "unit-died-this-turn"`). Absent in every other game, so unit deaths in those games
   * write no `PlayerState.turnLedger` and their semantic hash is unchanged (Golden replays).
   */
  turnLedgerActive?: true;
  /**
   * TURN-HISTORY — the sorted, de-duplicated facts (`TurnLedgerFact`) read by the cards in
   * either deck. Set by game.ts::createGame only when some deck card reads a fact; each
   * producer in turn-ledger.ts writes its fact only when it is listed here. OPTIONAL: absent
   * in every game without such a reader, so their serialised state and semantic hash are
   * unchanged.
   */
  turnLedgerReads?: TurnLedgerFact[];
  /** Who currently has priority (rule 312: up to one player at a time). */
  priorityHolderId: PlayerId;
  /**
   * Rule 343: the turn is in a Showdown State while a Showdown or Combat is
   * in progress; otherwise Neutral.
   */
  turnState: "neutral" | "showdown";
  /**
   * Rule 313: up to one player has Focus. Focus only exists in a Showdown
   * State (313.5: no player has Focus in a Neutral State).
   */
  focusHolderId: PlayerId | null;
  /** Rule 344: the ongoing Showdown (battlefield it was opened at). */
  activeShowdown:
    | {
        combat?: boolean;
        battlefieldIndex: number;
        /**
         * R63 — 826.3 / 826.4.b: while a Combat close-out waits for the assigning
         * player's Backline order (826.4.b "in any order"), the candidate lists
         * are carried HERE, on the Showdown that is still in progress. No new
         * top-level pending slot is introduced; the key is absent (and therefore
         * absent from the canonical hash) unless a real choice is pending.
         */
        pendingBacklineOrder?: { attacker?: string[]; defender?: string[] };
        /**
         * Lotus L4 — 467.2.c.5: Units with BOTH a Prevent and a Double are waiting for their
         * controller's order before assignment (the Showdown stays open, as for the Backline pause).
         * Absent unless a real Prevent+Double is pending. Computed from live state on every pass.
         */
        pendingCombatDamageOrder?: { instanceId: string; chooserId: PlayerId }[];
        /**
         * Lotus L4 — the Prevent/Double orders answered so far in this Combat close-out. Carried
         * through the Backline pause and consumed by the close-out (absent when no order is answered).
         */
        combatDamageOrders?: Record<string, DamageOrderChoice>;
      }
    | null;
  /**
   * Rule 339.1: consecutive Priority passes in the current Execute/Pass
   * cycle. Reset whenever a new item is added to the Chain.
   */
  chainPassSequence: PlayerId[];
  /**
   * Rule 347.2.a: consecutive Focus passes during the current Showdown.
   * Reset whenever a spell is played during the Showdown.
   */
  showdownPassSequence: PlayerId[];
  /** Monotonic counter for ChainItem.finalizedOrder. */
  finalizationCounter: number;
  /** Monotonic counter for ChainItem.chainItemId generation. */
  chainItemIdCounter: number;
  /**
   * R85 — Board-entry stamp counter (board-entry.ts). Absent until the first
   * Sanction delayed record exists, so games without one are hash-identical.
   */
  boardEntryCounter?: number;
  trashEntryCounter?: number;
  /**
   * Audit log of ChainItem resolution outcomes (rule 425). Each entry records
   * the chainItemId, its final status, and — if countered — which ChainItem
   * caused the counter. SEMANTIC: affects future trigger behavior and is
   * part of semanticStateHash.
   */
  chainResolutionRecords: ChainResolutionRecord[];
  /**
   * Ordered audit of completed rule effects. Capture settings and rule events
   * are excluded from semanticStateHash. Unversioned saved states use v1.
   */
  ruleEvents: RuleEvent[];
  eventVocabularyVersion?: 2;
  recordEvents?: false;
  /**
   * Base 358.5 — high-water mark for `RuleEvent.effectEventId`.
   *
   * Stable, action-scoped identifiers for the effects an action emitted, so a
   * cancelled action's effects can be named ("action A never happened") instead
   * of being inferred from array positions. IDs are allocated once per event at
   * the emitting action and never reused.
   *
   * NON-SEMANTIC: a pure audit label, excluded from semanticStateHash. The key
   * is ABSENT until an action actually emits a rule event, so games and golden
   * replays without rule events serialize exactly as before.
   */
  effectEventSeq?: number;
  /**
   * Deterministic execution trace of spell/ability resolutions (rule 158.1:
   * rules text executes top to bottom; order is rule-derived). Part of the
   * replay hash — identical games produce identical traces.
   */
  resolutionTraces: string[];
  /**
   * B3 — the admission mode this game was created under, recorded ONLY for
   * `strict` (written by createGame). Absent ⇒ `relaxed` (legacy). Written
   * conditionally so every relaxed game keeps its serialization and semantic
   * hash byte-identical.
   */
  admission?: "strict";
  isGameOver: boolean;
  winnerId: PlayerId | null;
  gameOverReason: string | null;
  /** Total action count for deadlock prevention. */
  totalActions: number;
  maxActions: number;
  versions: VersionInfo;
  seed: number;
  /**
   * Triggered abilities that have been detected and are awaiting the steps of
   * Playing (rules 400/402.1). Entries are appended by the trigger pass and
   * leave either onto the Chain (407.2) or removed from it (403.4/403.4.a).
   *
   * SEMANTIC: a pending entry changes future behavior, so it is part of
   * semanticStateHash.
   *
   * OPTIONAL, and the key is removed (not emptied) when nothing is pending.
   * A game in which no ability ever triggered therefore has NO such field, so
   * its serialized semantic state — and every golden replay hash — is
   * byte-identical to before triggers existed.
   */
  triggerQueue?: TriggerQueueEntry[];
  /**
   * Scores that have happened but whose Score abilities have not yet been
   * checked (471: "When a player Scores, two things occur" — 471.1 the point, // RULE-DELETED-IN-1.5: 待语义复核
   * then 473.2 "Trigger Score abilities at the Battlefield that Scored").
   * Written by scoring.ts only AFTER the 470 once-per-Battlefield check, and
   * drained by the trigger pass that follows the Score (383.2.c: conditions
   * are evaluated after the inciting event was processed).
   *
   * Both Score methods write it (Hold 471.2 and Conquer 471.1 / 473.2.a).
   *
   * OPTIONAL, and the key is removed (not emptied) once drained — same
   * discipline as `triggerQueue`, so a game with no Score event pending
   * serializes byte-identically to before this field existed.
   */
  scoredEvents?: ScoredEvent[];
  /**
   * Moves (144 Standard Move, 355.4 effect Move) that have completed but whose
   * "When I move" abilities have not yet been checked. Written on a successful
   * move only (never for a Recall, 458.1) and drained by the next trigger pass
   * (383.2.c). Optional; the key is removed once drained, so a game with no
   * pending move serializes exactly as before.
   */
  movedEvents?: MoveRecord[];
  /**
   * 383.2.a — per-instance count of completed Moves this turn, for units that
   * carry an Nth-time Move trigger or a move-count protection, or all units
   * when a deck reads unit move history. Keyed by
   * instanceId. A Battlefield→Battlefield or Base↔Battlefield Move keeps the
   * count, a control change keeps it, and a leave of the Board for a
   * non-Battlefield zone (Hand, Trash, Deck, Banishment, Base) drops it via
   * `forgetNthTimeMoveCount` — the object that is replayed is a new one, and the
   * instanceId is reused on replay, so the key must not survive the leave.
   * Cleared in the Ending Phase (317.2) by `clearTriggerPerformances`.
   * OPTIONAL: the key is absent when empty (never written as `{}`), so a game
   * with no subscribed unit moving serializes and hashes exactly as before.
   */
  movesThisTurn?: Record<string, number>;
  trackAllUnitMoves?: true;
  /**
   * Attacker designations assigned when a Combat starts (383.4.e / 464.2.c.3)
   * whose Attack Triggers have not yet been checked. Written by the single
   * combat-staging point (`combat.ts::triggerShowdown`) and drained by the next
   * trigger pass (383.2.c: conditions are evaluated after the event was
   * processed). Optional; the key is removed once drained, so a game without a
   * pending attack serializes exactly as before.
   */
  attackEvents?: AttackRecord[];
  /**
   * Round 20 Stream C — board permanents that DIED (moved to Trash) but whose
   * "When I die" ([Deathknell]) abilities have not yet been checked. Written
   * by the single death exit (`effects.ts::killBoardCard`) only on the
   * "killed" outcome — never for a death-replacement (442), a return to hand
   * or a banish — and drained by the next trigger pass (383.2.c).
   *
   * Each record is a SNAPSHOT taken at death: the CardInstance is reused after
   * death (its controller/zone fields may change later or it may leave the
   * Trash), so the trigger must not read the live object for its controller.
   *
   * OPTIONAL, and the key is removed once drained — same discipline as
   * `movedEvents`, so a game with no pending death serializes exactly as
   * before this field existed.
   */
  deathEvents?: DeathRecord[];
  /**
   * Action or Cleanup scope runs (`death-batch.ts::withDeathBatch`). It holds
   * the snapshot shared by that scope's deaths; the scope removes it on exit,
   * so no serialized state ever carries it.
   */
  deathBatch?: {
    unmodifiedKills?: { instanceId: string; cause: NonNullable<DeathRecord["cause"]>; killerController?: PlayerId; killingSpellController?: PlayerId }[];
    snapshotted?: true;
    extraSources?: ExtraTriggerSourceSnapshot[];
    /**
     * began, in a stable order (players in index order, then each base, then
     * Battlefields in index order). A death's `diedAlone` is read from THIS
     * list, so a sibling dying in the same batch (370.1.a.2) is still counted
     * as present. Never serialized: the scope removes the key on exit.
     */
    boardUnits?: BoardUnitLocationSnapshot[];
  };
  /**
   * R84 — banished permanents whose "When this is banished" abilities have not
   * yet been checked. Written by the single zone-move primitive
   * (`effects.ts::moveCardToZone`) exactly ONCE per card entering Banishment
   * (428.1/428.2), BEFORE the 124.1/124.2 new-object reset, so the record
   * carries the pre-move snapshot. Drained by the next trigger pass (383.2.c).
   *
   * Every path into Banishment goes through that primitive — the Shadow Clone
   * token ability (tokens.ts) and Flow's delayed banish (flow.ts) included —
   * so there is no second producer to keep in sync.
   *
   * 383.2.c.2: the source leaves its active board zone by being banished, so
   * a banished-triggered ability is evaluated from this snapshot, never from
   * the live object (which the reset below rewrites).
   *
   * OPTIONAL, and the key is removed once drained — same discipline as
   * `deathEvents`, so a game that produced no banish keeps NO field and its
   * serialized / hashed bytes are unchanged.
   */
  banishEvents?: BanishRecord[];
  /**
   * Copy P0 — the ACTIVE copy effects (479.1.b). One record per copied Game
   * Object, in application order; each record is a SELF-CONTAINED snapshot of
   * the copied traits plus the target's own pre-copy traits, so expiry can
   * restore the object without consulting a source that may already be gone.
   *
   * Written by `copy.ts::applyCopyCharacteristics` (via
   * `ensureRecords`/`writeRecords`) only; the record shape lives in `copy.ts`
   * (479.1.b.1) and is referenced here as an INLINE type-only import so this
   * file gains no runtime edge to it (copy.ts → types.ts stays one-way).
   * Lifecycle hooks: the Ending Phase expiry (317.2.c) in
   * `turn.ts`, and the Board-exit removal (124.1/124.2) in
   * `effects.ts::moveCardToZone` (dispatched through `copy-exit-hook.ts`).
   *
   * SEMANTIC while present: an active copy changes what every reader
   * (Might, keywords, cost, domains) sees, so it is part of
   * `semanticStateHash`.
   *
   * OPTIONAL, and the key is removed (not emptied) when no copy is active —
   * same discipline as `triggerQueue` / `movedEvents`, so a game that never
   * copied anything serializes and hashes byte-identically to before.
   */
  copyEffects?: import("./copy.js").CopyEffectRecord[];
  /**
   * WP-D2 — 359.3.e.2.a: target restrictions currently imposed by EXTERNAL
   * effects (e.g. "cards played from facedown may only target …").
   *
   * Every Chain Item created while an entry is present FREEZES a copy onto
   * `ChainItem.targetRestrictions`. The item therefore keeps the restriction it
   * was played under even after the imposing effect goes away, and picking it up
   * later never applies to items already on the Chain.
   *
   * OPTIONAL and removed when empty, so a game with no imposing effect
   * serializes/hashes exactly as before. SEMANTIC while present: it changes
   * which plays are legal and which instructions execute.
   */
  imposedTargetRestrictions?: TargetRestriction[];
  /**
   * Round 44 · Stream A — the GENERIC trigger-event buffer for producers that
   * have no dedicated record array. Push with `triggers.ts::pushTriggerEvent`;
   * `drainScoreTriggerEvents` empties it (FIFO) into the same `TriggerEvent[]`
   * the detection pass matches, one pass after the event was processed
   * (383.2.c).
   *
   * Used today by `discard.ts` ("when you discard one or more cards", 423.1.b
   * — one aggregate event per completed discard instruction) and by the
   * Might-crossing reconciliation ("when a unit you control becomes Mighty",
   * 5+ effective Might).
   *
   * OPTIONAL, and the key is removed (not emptied) once drained — same
   * discipline as `deathEvents`, so a game that produced no generic event
   * serializes exactly as before this field existed.
   */
  pendingTriggerEvents?: TriggerEvent[];
  /**
   * Round 44 · Stream A — last observed effective Might of every board Unit
   * (base or battlefield), used to detect an upward crossing of a declared
   * threshold (default 5) by the same Board object.
   *
   * Written/read ONLY by `triggers.ts::drainMightyCrossings`, and only while a
   * Board source actually declares a `becomesMighty` trigger: a game without
   * such a consumer keeps NO field (so every golden replay hash is unchanged).
   * Seeding a unit that is already Mighty is deliberately event-free — a Unit
   * does not "become" Mighty merely by entering play at 5+ Might.
   *
   * SEMANTIC: the previous value decides whether the next read emits an event,
   * so it is part of semanticStateHash.
   */
  mightySnapshots?: Record<string, MightySnapshot>;
  appliedMightReductions?: { targetId: string; targetKey: string; sourceId: string; sourceKey: string; actor: PlayerId; amount: number }[];
  /**
   * 355.10.c.1 / 740.4.a.1: a resolving Chain Item whose cost within the
   * instruction has NOT yet been paid and CAN be paid. Resolution pauses here
   * (the item stays on the Chain, nothing executes) until its controller
   * picks the paying unit with `chooseInstructionCost`. Present only during
   * that pause — the key is deleted before the item resolves, so a game that
   * never pauses serializes exactly as before.
   *
   * SEMANTIC: the pending choice blocks every other action and determines
   * what the resolution will do, so it is part of semanticStateHash.
   */
  pendingInstructionCost?: PendingInstructionCost;
  /**
   * Round 16 Stream C: a just-played [Weaponmaster] Unit is waiting for its
   * controller to optionally equip one Equipment at a one-Universal discount.
   * While present, only `chooseWeaponmasterEquip` (or concede) is legal.
   *
   * SEMANTIC: the choice determines the resulting board (and resources), so it
   * is part of semanticStateHash. Absent in games without Weaponmaster.
   */
  pendingWeaponmaster?: PendingWeaponmaster;
  /**
   * Shady Spectacles: the Gear was just attached and its controller must choose
   * the friendly unit the bearer copies. While present, only `chooseGearCopy`
   * (or concede) is legal. SEMANTIC: the choice fixes the copy record, so it
   * is part of semanticStateHash. Absent in games without such a Gear.
   */
  pendingGearCopy?: PendingGearCopy;
  /**
   * Neeko, Blending In: a Neeko's "when you play me" resolved and its controller
   * must choose one legend from `neekoLegendPool`. While present, only
   * `chooseNeekoLegend` (or concede) is legal (neeko.ts). SEMANTIC: the choice
   * decides which legend enters the Legend Zone. Absent in games without Neeko.
   */
  pendingNeekoLegend?: PendingNeekoLegend;
  /**
   * Round 32 Stream D — a resolving spell/ability is paused for its controller
   * to choose a card from a Revealed hand (425.3.a / 425.4). The hand itself is
   * revealed through `handReveals`; this key is removed when the choice is
   * answered, so games without such an effect serialize exactly as before.
   *
   * SEMANTIC: the pause blocks every other action and determines the zones the
   * chosen card ends up in, so it is part of semanticStateHash.
   */
  pendingHandChoice?: PendingHandChoice;
  /**
   * R85 — per-player sequential choice (Whirlwind: "Starting with the next
   * player, each player may return a unit"). 1v1 only. Exists ONLY while a
   * resolving Chain Item is paused on a player's answer; deleted when the last
   * chooser has answered, so games without it serialize exactly as before.
   * SEMANTIC: blocks every other action and decides which units return.
   */
  pendingSequentialChoice?: PendingSequentialChoice;
  pendingTokenPlacement?: { chainItemId: string; playerId: PlayerId; specId: string; remaining: number; requiredField?: number;
    resolutionChoices?: Extract<Action, { type: "chooseTokenDestination" }>[] };
  /**
   * paused for its CONTROLLER to allocate the damage. Exists only while paused;
   * deleted when answered. SEMANTIC: decides who takes how much damage.
   */
  pendingSplit?: PendingSplit;
  /**
   * Void Rush (sfd-188-221, errata SFERRATA-20260113-15) — a resolving "reveal the
   * top 2 of your Main Deck, you may banish one then play it" is paused for its
   * CONTROLLER's answer. Exists ONLY while paused (the answer deletes it).
   * SEMANTIC: decides which card is banished/played and which are drawn.
   */
  pendingRevealPlay?: PendingRevealPlay;
  /**
   * any order" instruction (The Candlelit Sanctum, NOT a Predict) is paused for
   * its controller. Exists only while paused. SEMANTIC: decides deck order.
   */
  pendingLookRecycle?: PendingLookRecycle;
  /**
   * Round 43 Stream A — a resolving effect is paused for a player to choose
   * which cards to discard from their own hand (423.1/423.1.a). Only
   * `chooseDiscardCard` (or concede) is legal while present; the key is deleted
   * when the instruction completes, so games without a discard instruction
   * serialize exactly as before.
   *
   * SEMANTIC: the pause blocks every other action and determines which cards
   * end up in the trash, so it is part of semanticStateHash.
   */
  pendingDiscard?: PendingDiscard;
  /**
   * R46 — a UNIT or SPELL play suspended on its printed discard additional
   * cost (Brazen Buccaneer, Zed From the Shadows). The play action is parked
   * here while `pendingDiscard` is unanswered; `chooseDiscardCard` pays the
   * discard, then re-runs this exact play with `discardCostPaid: true`, or
   * `declineDiscardCost` re-runs it with `discardCostDeclined: true`.
   *
   * OPTIONAL and deleted as soon as the play resumes (or is abandoned), so a
   * game without such a play serializes exactly as before. SEMANTIC: the
   * parked action decides which card is played and what is paid.
   */
  pendingPlay?: {
    paymentReceipt?: PlayPaymentReceipt;
    targetPricedPayment?: true;
    instructed?: { parentId: string; owner: PlayerId; instruction: import("./play-instruction.js").PlayInstruction };
    spellOrigin?: { owner: PlayerId; from: import("./play-from-zone.js").PlayFromZoneSource | "chain";
      cost: import("./carddefs.js").CostSpec; occurrenceId?: string; exitReplacement?: ChainExitReplacement };
    action: Extract<Action, { type: "playCard" }>;
    playerId: PlayerId;
    /**
     * R47 — which additional cost the play is suspended on. Absent means the
     * R46 discard-cost pause (backward compatible with existing serialization).
     */
    kind?: "hand-unit-price" | "discard" | "exhaust-unit" | "exhaust-legend" | "pay-energy" | "pay-xp" | "kill-unit" | "kill-unit-or-gear" | "kill-gear" | "return-unit" | "return-gear" | "spend-buff" | "show-off" | "name-tag" | "songstress-exhaust";
    /**
     * 354.1 — Show Off only: where the card was before it became a Pending
     * Chain Item (actions.ts::openPlayShowOff). Restored when the play resumes,
     * so the resumed play re-runs the unchanged payment/finalization path from
     * the card's origin. Absent for every other suspension.
     */
    showOffOrigin?: {
      zone: CardInstance["zone"];
      handIndex?: number;
      trashIndex?: number;
      banishment?: Pick<CardInstance, "banishmentPermission" | "banishmentVisit" | "banishedByInstanceId"> & { index: number };
    };
  };
  /**
   * WP-A / 355.1 — the play-time choice window. Present only between "the card
   * was chosen" and "the play finished answering its as-you-play choices".
   * Opened by the play path for a card that DECLARES `playTimeChoices`, closed
   * as soon as the answer is committed (or the suspended play is abandoned).
   *
   * OPTIONAL and deleted once the play completes, so games without a declaring
   * card serialize exactly as before. SEMANTIC: while present it is an
   * outstanding task and blocks every other play.
   */
  playTimeWindow?: PlayTimeWindow;
  /**
   * WP-M / 750–753 — a "make new choices for that chain item" effect is paused
   * for its answer. Absent unless a remake is actually in progress, so every
   * game that never remakes serializes exactly as before. SEMANTIC: the pause
   * is an outstanding task and its answer rewrites the item's targets.
   */
  pendingRemake?: PendingRemake;
  /**
   * Round 45/46 — a triggered ability's optional cost awaiting an answer.
   * OPTIONAL: absent in games that never finalize a costed trigger, so those
   * games serialize exactly as before.
   */
  pendingTriggerCost?: PendingTriggerCost;
  /**
   * DIANA-R2 P2 — "Counter a spell unless its controller pays N" (Hard Bargain,
   * sfd-136-221). The counter spell's resolution is paused here until the
   * TARGET spell's controller answers `chooseCounterPayment`. OPTIONAL: absent
   * in every game that never resolves such a counter, so those serialize as before.
   * SEMANTIC: the answer decides whether the target is countered → in the hash.
   */
  pendingCounterPayment?: PendingCounterPayment;
  /**
   * DIANA-R2 P3 — "Ready up to N runes" (Hwei, Gear branch): the resolution is paused
   * until the item's controller answers `chooseRuneReady` with 0..max exhausted runes.
   * SEMANTIC: the chosen runes are readied → in the hash. Absent otherwise.
   */
  pendingRuneChoice?: PendingRuneChoice;
  /**
   * XCOST-REBUILD — 204.3.a / 355.10.c.1: a Spell's "Pay any amount" X is chosen and paid at
   * SETTLEMENT, once per execution (820.2). The resolution is paused until the item's controller
   * answers `chooseSpellX`. SEMANTIC: the paid X decides the damage → in the hash. Absent otherwise.
   */
  pendingSpellX?: PendingSpellX;
  /**
   * R75 — 466.1.a.1-468.7: a combat paused by a 372 order choice remembers the
   * tail it still owes. Absent unless a combat is actually paused. SEMANTIC:
   * while present, the battlefield has damage applied and kills resolved but no
   * heal/recall/result/control update.
   */
  pendingCombatResume?: {
    battlefieldIndex: number;
    tieProposalId?: string;
    /** 467.2.c.4 excess captured at assignment time (cannot be re-derived). */
    attackerExcess: number;
    defenderExcess: number;
    /** 468.7/442.2 participants captured at combat start. */
    participantInstanceIds: string[];
  };
  /**
   * R73 — 372: two or more Replacement Effects apply to the same event, so the
   * event is paused until the controller of the affected object picks the order.
   * OPTIONAL: absent in every game that never hits a competing replacement, so
   * existing serializations stay byte-identical. SEMANTIC: while present, the
   * event has neither happened nor been replaced.
   *
   * R84 — `kind` widened to cover the second event type. 367/369 make a
   * Replacement Effect apply to the EVENT, and 429.1 makes "dies" a case of
   * "goes to Trash", so `kill` and `trash-destination` are the same event for
   * replacement purposes; they are kept as distinct tags only so a paused
   * choice can be rebuilt with the exact shape `replace()` was promised.
   */
  pendingReplacementChoice?: ReplacementEntry & {
    killBatch?: NonNullable<GameState["deathBatch"]>;
    /** Resume the enclosing replacement only after the payer's kill finishes. */
    afterKillPayment?: {
      choice: NonNullable<GameState["pendingReplacementChoice"]>;
      effectId: string;
      sourceKey?: string;
      objectKey?: string;
    }[];
    /**
     * R74/T4 — 373: further events that need their own order choice while this
     * one is open. They are activated in order, one at a time, after the current
     * choice resolves. Absent when no simultaneous competing event exists.
     */
    queue?: ReplacementEntry[];
  };
  /**
   * INTERCEPT-1 — 370.2: an interceptor can only be applied once to a proposed
   * event (or to any event that replaces it). This ledger records which
   * interceptor already substituted a given `proposalId`, so a re-dispatch of
   * the same proposal (paused choice, repeated resolution pass) never
   * double-substitutes. OPTIONAL: absent in every game that never intercepts a
   * proposal, so no-consumer serializations and hashes stay byte-identical.
   */
  proposalInterceptions?: {
    proposalId: string;
    effectId: string;
    sourceKey: string;
    recallInstanceIds?: readonly string[];
  }[];
  /**
   * R47 — an "up to N" effect paused for its controller to choose how many of
   * the set to apply (388.1.b / 388.2). Only the current choice (or concede)
   * is legal while present; deleted on answer, so other games serialize as
   * before. SEMANTIC: the pause blocks every other action.
   */
  pendingEffectCount?: PendingEffectCount;
  /**
   * Round 29 Stream A — the player's answer to an instructed Predict (436) that
   * is awaiting resolution. Written by `predict.ts::submitPredictChoiceToState`
   * (validated before writing: an invalid choice leaves the key absent), read
   * and DELETED by `cards-predict.ts::resolvePredictFor`.
   *
   * SEMANTIC and OPTIONAL: absent in every game that never submits a Predict
   * choice, so those games serialize exactly as before this field existed.
   */
  predictChoice?: PredictChoiceState;
  /**
   * Round 31 A — open public Reveals over hand cards (425.1). Ids only, never
   * card faces. SEMANTIC (a later "revealed this way" effect reads it).
   * Optional; the key is removed when no reveal is open, so games without a
   * reveal serialize exactly as before.
   */
  handReveals?: HandRevealRecord[];
  /**
   * Open public Reveals over deck zones (425.1). Ordered top-first id
   * snapshots, never card faces. Key removed when none is open.
   */
  deckReveals?: DeckRevealRecord[];
  /**
   * Round 29 Stream A — RESOLVED Predict history (what was looked at, what was
   * Recycled, what went back on top). SEMANTIC and OPTIONAL; absent until the
   * first Predict resolves. Bounded by `PREDICT_RECORD_LIMIT`.
   */
  predictRecords?: PredictRecord[];
  /**
   * Set while a turn start is SUSPENDED in its Beginning Phase because the
   * Scoring Step put a Hold Effect on the Chain (473.2.b): the remaining
   * automatic phases (Channel/Draw/Main, 315.3/315.4/316) run only once that
   * Chain is empty and nothing is left Pending. `resumeTurnStartIfSettled`
   * clears the key and continues.
   *
   * Absent in every normal turn, so it never appears in a serialized state
   * that did not suspend.
   */
  turnStartResume?: "afterBeginningStep" | "afterScoring";
  expirationPending?: true;
  /**
   * Additional Turns (734–738), owners of queued extra turns, next turn first.
   * Time Warp inserts at the front. Absent when none is queued.
   */
  additionalTurnQueue?: PlayerId[];
  /**
   * The regular turn player while an Additional Turn is queued or being taken
   * (737). Absent otherwise; see additional-turns.ts for the invariant.
   */
  regularTurnPlayerId?: PlayerId;
  /**
   * Per-player started-turn counts, materialised on the first Additional Turn
   * (Ol' Poro's "your first, second, or third turn"). Absent otherwise.
   */
  ownTurnsStarted?: [number, number];
  /**
   * How many times each triggered ability has been performed this turn, keyed
   * by `entityId@instanceId#abilityIndex` (rule 383.3.e.1: "once each turn" /
   * "N times each turn"). For an optional once-each-turn ability, an absent
   * key is an available election and zero is a declined election. Reserved
   * `~completedCardPlaySequence@t<turn>` and `~firstCardPlay@t<turn>~p<player>` keys store completed-play event identity
   * for the first-card window (420.4.a). Cleared in the Ending Phase (317.2).
   *
   * SEMANTIC: it prevents a repeat performance and so changes future behavior.
   * Absent until a play, trigger or other per-turn use writes an entry.
   */
  triggerPerformances?: Record<string, number>;
  /**
   * Structured damage-dealing actions (rule 418.6.b). Each entry records
   * the source, responsible player, target, and amount. Used for:
   *  - Replay/event traces (damage attribution)
   *  - Trigger detection ("when you deal damage", "damage from a unit")
   *
   * This is a SEMANTIC field: it affects future game behavior (triggers
   * will read it). It IS part of semanticStateHash.
   */
  dealActions?: DealAction[];
  /** Active damage prevention; omitted when empty to preserve legacy hashes. */
  preventions?: DamagePrevention[];
}

/**
 * A completed Move awaiting its trigger pass (see GameState.movedEvents).
 */
export interface MoveRecord {
  unitInstanceId: string;
  cardType?: "Gear";
  /** The unit's controller when it moved. */
  controllerId: PlayerId;
  from: { zone: "base" | "battlefield"; battlefieldIndex?: number };
  to: { zone: "base" | "battlefield"; battlefieldIndex?: number };
  /** True for an effect Move (355.4), false for a Standard Move (144). */
  effectMove: boolean;
  /**
   * The origin Battlefield's controller AT THE MOVE — snapshotted before the
   * Cleanup that follows the Move can clear it (323.5: a player who no longer
   * occupies a Battlefield loses control of it). A Battlefield-sourced
   * "When a unit moves from here" ability (Back Alley Bar, ogn-277-298) is
   * walked once per controller; by the time the trigger pass runs, the trailing
   * Cleanup has already nulled `BattlefieldState.controllerId`, so the live
   * field can no longer name the controller the ability belongs to (383.3.a).
   * Present only when the origin was a Battlefield AND it had a controller;
   * absent otherwise, which leaves every other Move record byte-identical.
   */
  fromBattlefieldControllerId?: PlayerId;
  /**
   * 383.3.a — the player who PERFORMED the Move (施动者), distinct from the moved
   * unit's controller (`controllerId`, the 被移动对象 side). A Standard Move is
   * performed by the unit's own controller; an effect Move is performed by the
   * controller of the effect that moved it. Absent when an effect Move's actor was
   * not threaded — the consumer then fails closed (never guesses the actor).
   */
  actorPlayerId?: PlayerId;
  /**
   * 383.2.a — "The Nth time I move in a turn": this Move's 1-based ordinal for
   * the moving instance this turn, snapshotted by `recordMove` (383.2.c: the
   * Condition is judged against the count AT the Move, not after a later Move
   * in the same batch). Present only for a unit whose definition carries an
   * Nth-time Move Condition (`tracksNthTimeMoves`).
   */
  moveOrdinal?: number;
}

/**
 * One Attacker designation awaiting its Attack Trigger check (383.4.e).
 *
 * A Unit gains the designation once per Combat, when the Battlefield becomes
 * Contested (464.2.c.3). The record is a snapshot: the trigger pass reads the
 * instance from the Board and keeps the controller from here (383.3.a).
 */
export interface AttackRecord {
  unitInstanceId: string;
  /** Controller when the Attacker designation was assigned. */
  controllerId: PlayerId;
  battlefieldIndex: number;
}

/**
 * Round 20 Stream C — snapshot of one board permanent that died.
 *
 * Taken inside `killBoardCard` BEFORE the card is reset and pushed to Trash,
 * because the trigger pass runs after the death was processed (383.2.c) and
 * the CardInstance may have been reused/relocated. [Deathknell] triggers read
 * the controller from here; the ability's source is intentionally NOT required
 * to still be on the Board (383.2.c.2's exclusion is a trigger-evaluation
 * guard, while a "when I die" condition is fulfilled BY leaving the Board).
 */
/** M2 — one extra-trigger source (Karthus / Amplifier / Sentinel / Brambleback) noted on the Board. */
export interface ExtraTriggerSourceSnapshot {
  instanceId: string;
  entityId: string;
  rulesEntityId?: string;
  /** Controller when noted (383.3.a). */
  controllerId: PlayerId;
  /** Where it was (an attached Gear's bearer location, 435.4). */
  zone: "base" | "battlefield";
  battlefieldIndex?: number;
}

/**
 *
 * Only what "alone" needs: whose it is (740.1.a friendly = same controller)
 * and where it is (same location). The dying permanent itself is included in
 * the list; the reader excludes it by `instanceId`, so the record never has
 * to distinguish "self" from "a sibling that already died".
 */
export interface BoardUnitLocationSnapshot {
  instanceId: string;
  controllerId: PlayerId;
  zone: "base" | "battlefield";
  battlefieldIndex?: number;
}

export interface DeathRecord {
  killerController?: PlayerId;
  killingSpellController?: PlayerId;
  trashEntryLimit?: number;
  copiedRulesEntityId?: string;
  appendedAbilities?: Pick<TriggerQueueEntry, "entityId" | "instanceId" | "abilityIndex" | "effectTextSourceId">[];
  /** The CardInstance that died (kept for identity / audit). */
  instanceId: string;
  /** CardEntity.entityId of the dying permanent. */
  entityId: string;
  /** Owner at death. */
  ownerId: PlayerId;
  /** Controller at death — the player the trigger fires for (383.3.a). */
  controllerId: PlayerId;
  /** The board Location it died at. */
  zoneAtDeath: "base" | "battlefield";
  /** Battlefield index when it died at a Battlefield. */
  battlefieldIndex?: number;
  /**
   * B4 — the engine cause the death exit was called with (`effects.ts::
   * DeathCause`). Deliberately duplicated here instead of imported: `types.ts`
   * is a pure data module and must not depend on `effects.ts` (which imports
   * this file).
   *
   *  - "lethal-damage" / "combat-damage": the permanent died from accumulated
   *    damage (`cleanup.ts` / `combat.ts`);
   *  - "effect-kill": an instruction or cost killed it (`additional-cost.ts`,
   *    `effects.ts::killUnitEffect`).
   *
   * A death REPLACED by the 369/370 window never reaches this record at all
   * (`killBoardCard` returns "replaced" before writing it), so "replacement"
   * is representable only as ABSENCE — never as a cause value. See
   * `triggers.ts::deathOriginOf`.
   */
  cause?: "lethal-damage" | "combat-damage" | "effect-kill";
  /**
   * Captured BEFORE the 124.1 reset clears `CardInstance.stunned`, so a
   * "stunned enemy unit" condition can be evaluated from the death snapshot.
   * Present only when true (hash-neutral for every other death).
   */
  wasStunned?: true;
  /**
   * G1-A — 443.1 / 828.1: the permanent was Empowered at the moment it died
   * ("[Empowered][>>][Deathknell]" reads the status before the 124.1 reset
   * clears `CardInstance.empowered`). Present only when true.
   */
  wasEmpowered?: true;
  wasInCombat?: true;
  /**
   * buff-at-death-snapshot — 427.1.b: the permanent carried a [Buff] resource
   * at the moment it died. The buff lives in `CardInstance.modifiers`
   * (`buffs.ts::hasBuff`: `whileOnBoard`, `sourceEntityId: "buff"`), which the
   * death reset below drops, so "a buffed friendly unit dies" must be read from
   * this snapshot. Same event-carries-the-value-at-event-time contract as the
   * typed-burn `BurnedCardEvent.might` snapshot. Present only when true.
   */
  wasBuffed?: true;
  /**
   * R87 — 740.2.a: the permanent was ALONE at the moment it left the Board —
   * "there are no other friendly units at the same location" (friendly =
   * shared controller, 740.1.a). Evaluated against the death batch's
   * Board snapshot (`deathBatch.ts::noteDeathBatchStart`), so a sibling that
   * died in the SAME batch (combat damage, one Cleanup sweep) still counts as
   * being there: 370.1.a.2 makes simultaneous deaths see each other. Present
   * only when true, so every other death serializes unchanged.
   */
  diedAlone?: true;
  /**
   * R87 — 708: the permanent was Mighty (effective Might ≥ 5) at the moment
   * it died. Read from the PRE-death Board object, because 711 would evaluate
   * a Trash unit by its printed Might instead. Present only when true.
   */
  wasMighty?: true;
  /**
   * source existed, so every other death serializes unchanged.
   */
  extraSources?: ExtraTriggerSourceSnapshot[];
}

/**
 * R84 — snapshot of one card that entered Banishment via the single zone-move
 * primitive (`effects.ts::moveCardToZone`).
 *
 * Taken BEFORE the 124.1/124.2 new-object reset and BEFORE the physical push
 * into `PlayerState.banishment`, so every field here is the PRE-move fact: the
 * banish action is the moment the trigger condition was satisfied (383.2.c),
 * and the live object afterwards is a different object (124.1), so a
 * "When this is banished" ability must read this record and never the card.
 *
 *  - 428.1 / 428.2  a banish is a direct placement into Banishment from the
 *                   zone the card was in; `fromZone` is that origin.
 *  - 108.6.a / .b   a Banishment is per-player, so the destination is always
 *                   the OWNER's Banishment — never the effect's controller.
 *  - 383.3.a        the ability triggers for the controller of its source AT
 *                   THE MOMENT of the banish → `controllerId`.
 *
 * `source` is the engine cause (which primitive/rule path asked for the move),
 * kept as a free-form tag for audit only. It never influences matching, so it
 * is not part of the trigger Condition.
 */
export interface BanishRecord {
  copiedRulesEntityId?: string;
  /** The CardInstance that was banished (identity / audit). */
  instanceId: string;
  /** CardEntity.entityId of the banished card. */
  entityId: string;
  /** Owner — the player whose Banishment received it (108.6.a/b). */
  ownerId: PlayerId;
  /** Controller at the moment of the banish (383.3.a). */
  controllerId: PlayerId;
  /**
   * The zone the card was banished FROM ("battlefield" here included).
   *
   * R85 reveal-banish-top: `"mainDeck"` was added for Blind Fury — 428.1
   * permits a Banish from any zone, and a card revealed on top of a Main Deck
   * is banished from that deck. Every pre-existing record keeps one of the four
   * original values, so no replay hash moves.
   */
  fromZone: "base" | "battlefield" | "hand" | "trash" | "mainDeck";
  /** Engine cause tag, audit only ("shadow-clone-attack", "flow-delayed", …). */
  source?: string;
}

/**
 * Round 44 · Stream A — one Unit's last observed effective Might, used only to
 * detect an upward crossing of a declared Might threshold. See
 * `GameState.mightySnapshots`.
 */
export interface MightySnapshot {
  boardObjectKey?: string;
  /** `effectiveMight` at the previous trigger pass. */
  might: number;
  /** Controller at that pass: a control change re-seeds without an event. */
  controllerId: PlayerId;
}

// ─── Actions ────────────────────────────────────────────────
/**
 * Round 30 Stream A — 436.1.a: answer the pending Predict the player is // RULE-DELETED-IN-1.5: 待语义复核
 * looking at (`GameState.predictChoice`). For Predict, `recycle` lists cards
 * bottommost first. `topOrder` lists the remainder topmost first. Omit it
 * to preserve their relative order.
 *
 * R55 WP-B / mech-deck-placement — the same action also carries an owner's
 * "top or bottom" placement (107.6.f): Keeper's Verdict makes the owner put a // RULE-LEGACY-1.1
 * card on the top or bottom of their Main Deck, which is the one-card case of
 * a look whose answer is a destination. `placement` is OPTIONAL and absent for
 * every ordinary Predict, so existing serialized actions and replays are
 * unchanged. When present it must agree with `recycle`/`topOrder` (top =
 * `topOrder`, bottom = `recycle`) — see `predict.ts::validateChoosePredictAction`.
 */
export type ChoosePredictAction = {
  type: "choosePredict";
  player: PlayerId;
  recycle: string[];
  topOrder?: string[];

  placement?: "top" | "bottom";
};

/** DIANA-R2 P3 — a paused "Ready up to `max` runes" choice (see GameState.pendingRuneChoice). */
export interface PendingRuneChoice {
  /** The Chain Item whose resolution is paused. */
  chainItemId: string;
  /** The item's controller, the only player who may answer. */
  playerId: PlayerId;
  /** Maximum number of runes to ready (printed "up to N"). */
  max: number;
  /** Exhausted runes that may be readied, in Rune Board order (the legal set). */
  candidates: string[];
}

/**
 * XCOST-REBUILD — a paused settlement choice of X for one execution of a "Pay any amount" Spell
 * (see GameState.pendingSpellX). `executionIndex` is the Repeat execution (0 = initial) that asks.
 */
export interface PendingSpellX {
  /** The Spell's Chain Item, paused at the start of `executionIndex`. */
  chainItemId: string;
  /** The item's controller, the only player who may answer. */
  playerId: PlayerId;
  /** 820.2: 0 for the initial execution, n for the nth additional execution. */
  executionIndex: number;
}

/**
 * XCOST-REBUILD — the answer to a settlement X choice: pay `x` Universal Power and resume the
 * paused execution. `x = 0` is a real answer (no damage, nothing paid).
 */
export type ChooseSpellXAction = {
  type: "chooseSpellX";
  player: PlayerId;
  /** The paused Chain Item. */
  chainItemId: string;
  x: number;
};

/**
 * DIANA-R2 P3 — the answer to "ready up to N runes": `runeInstanceIds` are the runes to
 * ready (0..max, distinct, each a candidate). Zero is a legal answer ("up to").
 */
export type ChooseRuneReadyAction = {
  type: "chooseRuneReady";
  player: PlayerId;
  /** The paused Chain Item. */
  chainItemId: string;
  runeInstanceIds: string[];
};

/**
 * DIANA-R2 P2 — the answer to "counter unless its controller pays N". The target
 * spell's controller (`playerId`) either pays `pay` energy (the counter does not
 * happen) or declines (the target is Countered, 426.1). `chainItemId` names the
 * counter spell's Chain Item that is paused.
 */
export type ChooseCounterPaymentAction = {
  type: "chooseCounterPayment";
  player: PlayerId;
  /** The counter spell's Chain Item awaiting the answer. */
  chainItemId: string;
  /** true = pay the counter's energy; false = decline (target is countered). */
  pay: boolean;
};

/** DIANA-R2 P2 — a paused "counter unless its controller pays N" (see GameState.pendingCounterPayment). */
export interface PendingCounterPayment {
  /** The spell (target Chain Item) that would be countered. */
  targetChainItemId: string;
  /** The player who answers: the target spell's controller. */
  playerId: PlayerId;
  /** The counter spell's Chain Item, which is paused on the Chain. */
  counterChainItemId: string;
  /** Energy the counter asks the target's controller to pay (printed "pays [N]"). */
  energy: number;
}

/**
 * Round 45 — the answer to a triggered ability's optional cost (383.x / 203.1).
 * `pay: false` declines: the cost is not paid and the ability is removed.
 */
export type ChooseTriggerCostAction = {
  type: "chooseTriggerCost";
  player: PlayerId;
  addReactions?: AddReactionRequest[];
  /** The Chain Item awaiting the answer. */
  chainItemId: string;
  /** true = pay the cost and resolve; false = decline. */
  pay: boolean;
};

/**
 * R47 — answer a paused `additionalCost` of kind "exhaust-unit": the player
 * picks which friendly unit to exhaust (Meditation ogn-048-298). The play is
 * parked in `GameState.pendingPlay` with `kind: "exhaust-unit"`.
 */
export type ChooseAdditionalCostTargetAction = {
  type: "chooseAdditionalCostTarget";
  price?: PlayResourcePrice;
  player: PlayerId;
  /** The friendly unit to exhaust; must be a legal candidate (422.3). */ // RULE-DELETED-IN-1.5: 待语义复核
  instanceId: string;
};

/**
 * R48 — pay an `additionalCost` that needs no target choice ("you may pay [1]
 * as an additional cost", Gust Monk ven-101-166). The energy comes out of the
 * Rune Pool only; Runes are never exhausted by this path.
 */
export type PayAdditionalCostAction = {
  type: "payAdditionalCost";
  price?: PlayResourcePrice;
  energyCredits?: number;
  player: PlayerId;
  /**
   * LEGEND-23 — the ONE multi-select payload: the three friendly units named by
   * "exhaust me and three friendly units" (Starry Eyed Songstress). Paired with
   * the suspended "songstress-exhaust" play; a set of exactly three, paid in
   * this single action (never split into three payments).
   */
  instanceIds?: string[];
};

/**
 * R47 — decline an OPTIONAL `additionalCost` ("you may exhaust a friendly
 * unit"). The parked play resumes paying only its printed cost, and the
 * card's "if you do / otherwise" branch takes the declined path.
 */
export type DeclineAdditionalCostAction = {
  type: "declineAdditionalCost";
  price?: PlayResourcePrice;
  player: PlayerId;
};

export type PlayResourcePrice = { energy: number; powerAmount: number; powerDomain: string; surchargePower?: number };

/**
 * WP-A / rule 355.1 — answer one open play-time choice by COMMITTING its
 * payment. This is the window-native form of the same answer the legacy
 * `payAdditionalCost` / `chooseAdditionalCostTarget` actions carry: the engine
 *
 * 355.1: the answer is given before the card becomes a Chain Item.
 */
export type ChoosePlayTimeOptionAction = {
  type: "choosePlayTimeOption";
  energyCredits?: number;
  player: PlayerId;
  /** The `PlayTimeChoice.id` being committed. */
  choiceId: PlayTimeChoiceId;
  /** Required only for a target-based cost (`exhaust-unit` / `kill-unit`). */
  instanceId?: string;
  /** Required for a `name-tag` choice (759–763): the tag being named (763.1 table). */
  namedTag?: string;
};

/**
 * WP-A / rule 355.1.a — decline an OPTIONAL play-time choice. Only a choice
 * whose `optional` is true can be declined; declining a required one is
 * rejected explicitly, never silently treated as paid.
 */
export type DeclinePlayTimeOptionAction = {
  type: "declinePlayTimeOption";
  player: PlayerId;
  /** The `PlayTimeChoice.id` being declined. */
  choiceId: PlayTimeChoiceId;
};

/**
 * Round 32 Stream D — answer a paused "reveal their hand, choose a card from
 * it" effect (425.3.a / 425.4). `instanceId` must be a card that is still in
 * the Revealed hand and matches the effect's printed filter; absent means "no
 * legal card remained", which is legal only when none is eligible.
 */
export type ChooseHandCardAction = {
  type: "chooseHandCard";
  instanceIds?: string[];
  placement?: "top" | "bottom";
  play?: Extract<Action, { type: "playCard" }>;
  player: PlayerId;
  /** The Chain Item whose resolution is paused. */
  chainItemId: string;
  /** The chosen card, or omitted when no eligible card remained. */
  instanceId?: string;
};

/**
 * Round 43 Stream A — answer a paused "Discard N" instruction (423.1.a) by
 * naming one card from the discarding player's own hand. Repeats until
 * `PendingDiscard.remaining` reaches zero.
 */
/** R85 — one pause of a per-player sequential choice (Whirlwind). */
interface SequentialChoice {
  /**
   * "returnUnit" — Whirlwind (optional, any Unit on the Board).
   *                candidates are the chooser's OWN Units (`scope: "unit"`) or
   *                OWN Gear (`scope: "gear"`); each answer kills at once and
   *                the next player in Turn Order (from the Turn Player) follows.
   * "recycleOwnRune" — Sigil of the Storm (ogn-287-298): the chooser recycles ONE rune from their OWN Rune Board
   *                (355.10.f, chosen as the effect resolves). MANDATORY (no null).
   * "readyLegend" — Hall of Legends (sfd-210-221): with 2+ Legends in the controller's Legend Zone, the
   *                controller chooses ONE of them to ready (355.10.g). MANDATORY (no null).
   * "moveFriendlyUnitThere" — Exemplar of Demacia (rad-155-167): the controller chooses ONE friendly Unit to move
   *                to the Battlefield the played Deploy Gear entered (355.10.a). MANDATORY (no null).
   */
  kind: "returnUnit" | "killOwn" | "copyUnitThere" | "chooseEnemyUnit" | "returnOwnUnitHere" | "recycleOwnRune" | "readyLegend" | "moveFriendlyUnitThere" | "transferEquipment" | "nameSpell";
  equipmentBearers?: { from: string; to: string };
  /**
   * chooseEnemyUnit only — R85 Batch I, Twisted Fate Gambler: the controller chooses ONE enemy unit at resolution
   * (Fury: an enemy unit at `battlefieldIndex`; Order: any enemy unit on the Board). MANDATORY (no null). Candidates
   * are recomputed live from the state; they are never stored.
   */
  branch?: "fury" | "order";
  /**
   * returnOwnUnitHere — Emperor's Dais (sfd-207-221): the Battlefield whose own Units are candidates (the
   * Battlefield the conquer trigger was scoped to). MANDATORY once the [1] cost is paid.
   * copyUnitThere / chooseEnemyUnit(fury) — the Battlefield the choice is scoped to. copyUnitThere only — R85 LeBlanc Deceiver: "it becomes a copy of ANOTHER
   * UNIT THERE". The Battlefield the Reflection token was (or will be) played
   * to; candidates are the face-up Units already there. MANDATORY (no null).
   */
  battlefieldIndex?: number;
  /** killOwn only: which of the chooser's own permanents are candidates. */
  scope?: "unit" | "gear";
  chainItemId: string;
  /** The player who must answer now (may answer null to decline). */
  playerId: PlayerId;
  /** Players who answer after `playerId`, in Turn Order. */
  remaining: PlayerId[];
}

export interface FrozenSelection {
  playerId: PlayerId;
  candidates: string[];
  count: number;
  chosen: string[];
}

export type PendingRetention = Omit<SequentialChoice, "kind"> & {
  kind: "retainEach" | "orderedUnits";
  groups: FrozenSelection[];
  runeOrders?: FrozenSelection[];
};

export type PendingSequentialChoice = SequentialChoice | PendingRetention | (Omit<SequentialChoice, "kind"> & {
  kind: "resolutionOption";
  asSeen?: { instanceId: string; entityId: string };
  choiceId: number;
  options: string[];
});

export type ChooseResolutionOptionAction = {
  type: "chooseResolutionOption";
  player: PlayerId;
  chainItemId: string;
  choiceId: number;
  option: string;
};

/** R85 — answer the pending sequential choice: a unit instanceId, or null to decline. */
export type ChooseSequentialUnitAction = {
  type: "chooseSequentialUnit";
  player: PlayerId;
  chainItemId: string;
  instanceId: string | null;
};

/**
 * `total` is D (damage to split, Bonus Damage included, 715.3); `targets` are
 * the still-legal chosen targets in chain order. The controller answers with
 * one amount per RETAINED target (355.14.e/f/g/h).
 */
export interface PendingSplit {
  chainItemId: string;
  /** The effect's controller — the only player who may answer (355.14.h). */
  playerId: PlayerId;
  /** The damage source (the friendly unit). */
  sourceInstanceId: string;
  /** D: the damage to split. */
  total: number;
  /** Still-legal targets, chain order. */
  targets: string[];
}

/** Lotus L3 — the two orders in which one Deal applies its Prevent and Double. */
export type DamageOrderChoice = "preventFirst" | "doubleFirst";

/** Lotus L3 — a paused non-combat Deal waiting for its order (see GameState.pendingDamageOrder). */
export interface PendingDamageOrder {
  chainItemId: string;
  /** Controller of the damaged Unit (the player who orders the two effects). */
  chooserId: PlayerId;
  /** The single enumeration of legal answers (fixed order). */
  options: DamageOrderChoice[];
  /** Which Deal of the resolution this is (0-based, = index into the item's answer log). */
  eventIndex: number;
  sourceObjectId: string;
  sourceType: "unit" | "spell" | "ability";
  targetUnitId: string;
  /** Base + Bonus Damage of the paused Deal, before Prevent / Double. */
  amount: number;
  /** Number of Double modifiers applying to the target. */
  doubleCount: number;
  /** Live prevention still unspent when the Deal paused (a finite pool; unlimited records count as `amount`). */
  remainingPrevention: number;
}

/** Lotus L3 — answer the pending damage order. */
export type ChooseDamageOrderAction = {
  type: "chooseDamageOrder";
  player: PlayerId;
  chainItemId: string;
  order: DamageOrderChoice;
};

/** Lotus L4 — the damaged Unit's controller orders Prevent and Double for one combat Unit. */
export type ChooseCombatDamageOrderAction = {
  type: "chooseCombatDamageOrder";
  player: PlayerId;
  instanceId: string;
  order: DamageOrderChoice;
};


export type ChooseSplitAction = {
  type: "chooseSplit";
  player: PlayerId;
  chainItemId: string;
  /** Retained targets with their share; targets omitted here cease to be targets (355.14.h). */
  allocation: Record<string, number>;
};

/**
 * Void Rush — one pause of the reveal-play instruction. The Reveal itself lives
 * in `GameState.deckReveals` (id `revealId`) and stays open across the pause.
 */
export interface PendingRevealPlay {
  zonePool?: { instruction: import("./play-instruction.js").PlayInstruction; candidates: { instanceId: string; owner: PlayerId }[]; optional?: true; asSeen?: true; pendingPayment?: true };
  banished?: { instanceId: string; owner: PlayerId };
  chainItemId: string;
  /** The effect's controller (owner of the revealed Main Deck) — the only player who may answer. */
  playerId: PlayerId;
  revealId?: string;
  sourceEntityId: string;
  /**
   * REKSAI-4732 — set ONLY by Rek'sai, Void Burrower ("you may play one"): the pick is restricted to
   * Unit cards. The deck-origin free-play primitive wires Units only (play-from-zone.ts, 148.1.a), so a
   * revealed Spell is not offered and is recycled (417.1.c). Absent for Void Rush, which plays from Banishment.
   */
  unitsOnly?: true;
  /**
   * REKSAI-SWARM-QUEEN (SFERRATA-20260113-11): choose a card to banish before attempting
   * its paid play. Play legality must not filter this independent banish instruction.
   * Replaces the pre-errata mainDeckPlay interpretation of this same choice window.
   */
  banishThenPlay?: true;
  /**
   * REKSAI-SWARM-QUEEN — "If the played card is a unit, you may play it here": the Battlefield the Swarm
   * Queen sits at when the pause opens. Present ONLY then; a Unit pick may then be answered `placeHere`.
   */
  placeHereBattlefieldIndex?: number;
}

/** Void Rush — answer the pending reveal-play: banish (then play) one revealed card, or `null` = banish none. */
export type ChooseRevealPlayAction = {
  type: "chooseRevealPlay";
  play?: Extract<Action, { type: "playCard" }>;
  player: PlayerId;
  chainItemId: string;
  instanceId: string | null;
  /** REKSAI-SWARM-QUEEN — `true` = play the Unit pick to the Battlefield in `placeHereBattlefieldIndex`. Absent = Base. */
  placeHere?: true;
};


export interface PendingLookRecycle {
  replay?: { before: GameState; samples: (number | number[])[] };
  chainItemId: string;
  playerId: PlayerId;
  /** Top-first instance ids the player looked at. */
  looked: string[];
  /** Printed N (looked.length is clamped to the deck size, 432.1.c). */
  count: number;
  /**
   * B2 (Void Hatchling): set only when this window is a reveal-replacement
   * "look at the top card first" window (not an instructed look). `key` is the
   * Hatchling instance that opened it; answering records it on the chain item
   * (`ChainItem.revealLookDone`) so the resumed resolution does not re-apply it.
   */
  revealWindow?: { consumerId: string; key: string; revealId?: string; keys?: string[]; ownerId?: PlayerId; zone?: "mainDeck" | "runeDeck" };
}

/**
 * Recycled and the new top-first order of the rest. `order` is required (and
 * must be exactly the kept cards) when 2+ cards remain; with 0/1 kept it must be
 * absent or that single card. Recycling 2 cards uses the injected RNG (417.5).
 */
export type ChooseLookRecycleAction = {
  sourceKey?: string;
  type: "chooseLookRecycle";
  player: PlayerId;
  chainItemId: string;
  recycle: string[];
  order?: string[];
};

/** R85 — the chosen opponent names which of THEIR units moves (Angler Wyrm). */
export type ChooseOpponentMoveAction = {
  type: "chooseOpponentMove";
  player: PlayerId;
  chainItemId: string;
  instanceId: string;
};

export type ChooseDiscardCardAction = {
  type: "chooseDiscardCard";
  player: PlayerId;
  /** The Chain Item whose resolution is paused. */
  chainItemId: string;
  /** The card to move from the player's hand to their trash (423.1). */
  instanceId: string;
};

/**
 * R46 — decline an optional discard additional cost attached to a suspended
 * play (`GameState.pendingPlay`). The play then resumes paying its full
 * printed cost, without the printed reduction and without the "if you paid"
 * effect. Legal only while an optional discard COST is pending and a play is
 * suspended.
 */
export type DeclineDiscardCostAction = {
  type: "declineDiscardCost";
  player: PlayerId;
};

/**
 * R47 — answer a paused "up to N" effect (`GameState.pendingEffectCount`).
 */
export type ChooseEffectCountAction = {
  type: "chooseEffectCount";
  player: PlayerId;
  /** 0..max inclusive; values above max must be rejected. */
  count: number;
};

export type ChooseBuffUnitAction = {
  type: "chooseBuffUnit";
  player: PlayerId;
  instanceId: string;
};

/**
 * 355.10.d — answer a delayed "at end of turn, play that many tokens to a
 * SINGLE battlefield" effect (`PlayerState.delayedTokenEffects`, parked by
 * `delayed-token.ts::resolveDelayedTokensAtEndOfTurn`).
 *
 * The battlefield is chosen in the Ending Step (317.1), after the effect's
 * source has already left the Board, so the answer travels on its own action
 * instead of on the scheduling play. Only the record's controller may answer,
 * and answering creates nothing: the record then settles on the resumed
 * Ending Phase, exactly once.
 */
export type ChooseDelayedTokenBattlefieldAction = {
  type: "chooseDelayedTokenBattlefield";
  player: PlayerId;
  /** The battlefield the tokens are played to. */
  battlefieldIndex: number;
};

/**
 * IVERN-REPLACE-1 — "Replace [X] with [Y]" (439.3) at a Battlefield slot: the
 * slot's current card is Replaced (439.5) and the slot now holds the Battlefield
 * token `tokenEntityId` (439.3.b.1). Priority-holder gated (see battlefield-replace.ts).
 */
export type ReplaceBattlefieldAction = {
  type: "replaceBattlefield";
  player: PlayerId;
  battlefieldIndex: number;
  /** Entity id of a Battlefield token body, e.g. "Brush::Battlefield". */
  tokenEntityId: string;
};

/**
 * IVERN-REPLACE-1 — Swap Back (439.7) at a Battlefield slot: the Replace token
 * stops existing and `history[historyIndex]` returns to the slot. Any eligible
 * (non-token) layer may be chosen, not only the nearest (439.7.b.1).
 */
export type SwapBackBattlefieldAction = {
  type: "swapBackBattlefield";
  player: PlayerId;
  battlefieldIndex: number;
  /** Index into `BattlefieldState.replacedFrom` (0 = oldest layer). */
  historyIndex: number;
};

/**
 * WP-M / rules 750–753 — answer an open remake (`GameState.pendingRemake`).
 *
 * `targetInstanceIds` is the item's COMPLETE new target set: 753 requires
 * remaking all choices made for the chain item, so a proper subset is rejected
 * explicitly (`remakeAllChoices` → `kind: "partial"`), never silently widened.
 * Only `pendingRemake.requesterId` may answer.
 */
export type RemakeChoicesAction = RemakeChoiceSet & {
  type: "remakeChoices";
  player: PlayerId;
  /** The chain OCCURRENCE whose choices are being remade (750). */
  chainItemId: string;
  /** Decline an OPTIONAL remake ("you may"); `targetInstanceIds` must then be []. */
  decline?: boolean;
};

export type Action =
  | { type: "chooseExcessFacedown"; player: PlayerId; instanceId: string }
  | { type: "mulligan"; player: PlayerId; cardInstanceIds: string[] }
  | { type: "passPriority"; player: PlayerId }
  | {
      /**
       * 355.10.c.1 / 740.4.a.1: choose the unit that pays a resolving item's
       * cost within the instruction, at RESOLUTION time. Only valid while
       * GameState.pendingInstructionCost names this item and this player.
       * `instanceId` absent = "no legal payer remains" (the resolution
       * continues unpaid and only the independent instructions execute).
       */
      type: "chooseInstructionCost";
      player: PlayerId;
      /** The Chain Item whose pending choice this answers. */
      chainItemId: string;
      /** The unit paying the cost; absent only when no candidate is legal. */
      instanceId?: string;
    }
  | ChoosePredictAction
  | ChooseHandCardAction
  | ChooseTriggerCostAction
  | ChooseCounterPaymentAction
  | ChooseRuneReadyAction
  | ChooseSpellXAction
  | ChooseAdditionalCostTargetAction
  | { type: "cancelPendingPlay"; player: PlayerId }
  | PayAdditionalCostAction
  | DeclineAdditionalCostAction
  | ChoosePlayTimeOptionAction
  | DeclinePlayTimeOptionAction
  | ChooseDiscardCardAction
  | ChooseOpponentMoveAction
  | ChooseSequentialUnitAction
  | ChooseResolutionOptionAction
  | { type: "chooseSpellName"; player: PlayerId; chainItemId: string; spellName: string }
  | { type: "chooseTokenDestination"; player: PlayerId; chainItemId: string; tokenOrdinal: number; destination: "base" | number; payAccelerate?: true; keywordEnergyCredits?: number }
  | ChooseSplitAction
  | ChooseDamageOrderAction
  | ChooseCombatDamageOrderAction
  | ChooseRevealPlayAction
  | ChooseLookRecycleAction
  | ChooseEffectCountAction
  | ChooseBuffUnitAction
  | ChooseDelayedTokenBattlefieldAction
  | ReplaceBattlefieldAction
  | SwapBackBattlefieldAction
  | DeclineDiscardCostAction
  | RemakeChoicesAction
  | {
      /**
       * Round 16 Stream C — [Weaponmaster]: answer the play-time pause by
       * equipping one controlled Equipment to the just-played Unit at a
       * one-Universal discount, or decline.
       */
      type: "chooseWeaponmasterEquip";
      player: PlayerId;
      /** The Equipment to attach; `null` declines the optional equip. */
      gearInstanceId: string | null;
      costKillUnitInstanceId?: string;
    }
  | {
      /**
       * Shady Spectacles (ven-137-166): "As this is attached to a unit, choose
       * another friendly unit." Answers `pendingGearCopy`. The choice is
       * mandatory once pending, so there is no decline.
       */
      type: "chooseGearCopy";
      player: PlayerId;
      /** The chosen friendly Board Unit (never the bearer, 355.9.b). */
      targetUnitInstanceId: string;
    }
  | {
      /**
       * Neeko, Blending In: answer `pendingNeekoLegend` by choosing one legend
       * from the player's Neeko pool. Only a pool member is legal; the chosen
       * legend is Created in the Legend Zone (174.2.b).
       */
      type: "chooseNeekoLegend";
      player: PlayerId;
      /** The Neeko being answered (must still be on the Board). */
      neekoInstanceId: string;
      /** The registered template to create a legend from. */
      legendInstanceId: string;
    }
  | {
      type: "playCard";
      grantedFlow?: true;
      player: PlayerId;
      instanceId: string;
      handGearCreditId?: string;
      gearDiscountSourceIds?: string[];
      handUnitPrice?: "printed" | "alternate";
      price?: PlayResourcePrice;
      targetInstanceIds?: string[];
      /** 431.3: Add Reactions activated while this play's costs are being paid. */
      addReactions?: AddReactionRequest[];
      /**
       * Target ChainItem IDs for counter/cancel spells (rule 425.3 targets // RULE-DELETED-IN-1.5: 待语义复核
       * "a card or ability on the chain"). Distinct from targetInstanceIds
       * (Card targets) — a ChainItem target identifies an occurrence on the
       * chain, not a board card.
       */
      targetChainItemIds?: string[];
      /**
       * For a Unit play: the battlefield it is played to (355.2).
       * For a Spell: the alias of `battlefieldChoice` (355.10.d) — enumerated
       * spell actions carry both names with the same index, so an action read
       * off `getLegalActions` is directly playable under either name.
       */
      battlefieldIndex?: number;
      /** Rule 820: choose to pay the optional Repeat additional cost (step 2, 355.1.a). */
      payRepeat?: boolean;
      grantedRepeats?: GrantedRepeatElection[];
      repeatElections?: RepeatElection[];
      targetDiscountEnergyIds?: string[];
      spellPrice?: ValidationResult["spellPrice"];
      /**
       * XCOST-REBUILD — playCard never carries X. A Spell's "Pay any amount of …" cost is a Cost
       * within the Instructions (204.3.a): it is chosen and paid at settlement via `chooseSpellX`.
       * A playCard that carries `x` is refused for every card.
       */
      x?: number;
      /**
       * Round 18 Stream C — [Accelerate]: pay the printed additional cost
       * (1 Energy + 1 rune of the card's designated Domain) to have the Unit
       * enter READY instead of the default exhausted (143.4). Valid only for a
       * Unit whose entityId is in ACCELERATE_COSTS; `false`/absent = ordinary
       * play. Never valid on a non-Accelerate card.
       */
      payAccelerate?: boolean;
      keywordEnergyCredits?: number;
      payEntryReady?: true;
      enterReadyImmobile?: true;
      /**
       * ven-157-166 Dragon Roost — "Any player may pay [rainbow][rainbow] as an
       * additional cost to play a Dragon. If they do, they play it to this
       * battlefield." `true` only with `battlefieldIndex` = the Dragon Roost.
       * Absent = ordinary play (never written to events). Valid only for a Dragon
       * Unit; a Dragon Roost fee is paid from any Domain (Universal Power).
       */
      payDragonRoost?: true;
      /** Rule 820.2.a: targets for each additional Repeat execution (one set per paid Repeat; same shape as ChainItem.repeatTargets). Absent = re-use the initial targets. */
      repeatMoveDestination?: number | "base";
      repeatBattlefieldChoice?: number;
      repeatTargetInstanceIds?: string[][];
      /**
       * JAYCE-1 / 820.2.a + 403.2 — the mode of the additional Repeat execution when it differs from the
       * initial mode ("may make different choices"). One entry (820.3: Repeat is paid once). Absent = the
       * Repeat re-uses the initial mode. Requires `repeatTargetInstanceIds` (the new mode's targets).
       */
      repeatChosenModes?: string[];
      /**
       * R46 — true only on the RESUMED play after its discard additional cost
       * was actually paid. Never supplied by a player on the first attempt:
       * the play pauses instead (see `GameState.pendingPlay`). Turns on the
       * printed "reduce my cost by [N]" clause and the "if you paid" Play
       * Effect condition.
       */
      discardCostPaid?: boolean;
      discardInstanceId?: string;
      discardPayerIds?: string[];
      /**
       * R46 — true on a RESUMED play whose optional discard additional cost
       * was declined. Keeps the pause from re-opening while paying the full
       * printed cost.
       */
      discardCostDeclined?: boolean;
      /**
       * R47 — true on a RESUMED play whose printed `additionalCost` (e.g.
       * "exhaust a friendly unit", Meditation ogn-048-298) was paid with
       * `additionalCostTargetId`. Read by the card's own branch effect.
       */
      additionalCostPaid?: boolean;
      energyCredits?: number;
      additionalEnergyPaid?: number;
      additionalPowerPaid?: number;
      /** R47 — true when the optional additional cost was declined. */
      additionalCostDeclined?: boolean;
      /** R47 — the unit exhausted to pay the additional cost. */
      additionalCostTargetId?: string;
      /** The distinct Board objects elected for a physical additional cost (engine-owned). */
      additionalCostTargetIds?: string[];
      /**
       * R85 — 403.2: the mode a choose-one SPELL plays (`CardDefinition.modes`).
       * Required iff the spell declares modes; rejected on every other card.
       * Copied to `ChainItem.chosenMode`. Omitted never writes anything.
       */
      chosenMode?: string;
      /**
       * WP-A (355.1) — the play-time choices the player commits with this play,
       * in window order. Presence of this field (or `playTimeDeclined`) is what
       * closes an open `playTimeWindow`; the engine never fills it in on the
       * player's behalf.
       */
      playTimeChoices?: PlayTimeChoice[];
      /** WP-A (355.1.a) — play-time choices the player declines, by id. */
      playTimeDeclined?: PlayTimeChoiceId[];
      /**
       * 832.1.d / 832.1.d.1 — the LOCKED Show Off snapshots taken while
       * answering this play's show-off window. ENGINE-WRITTEN only: the player
       * names objects through the window (`choosePlayTimeOption`), never this
       * field. Its presence is also what tells the play path the show-off
       * question was already answered, so the window does not reopen.
       */
      showOffRecords?: ShowOffRecord[];
      /**
       * 832.1.c — the player said NO to the Show Off question. Engine-written
       * on the resumed play (from `declinePlayTimeOption`), exactly like
       * `showOffRecords`: absent means "not answered yet", which is what makes
       * the pause reopen. A declined Show Off shows nothing (no record).
       */
      showOffDeclined?: boolean;
      /**
       * 759–763 — the tag named for this play's `name-tag` window. ENGINE-WRITTEN
       * only on the resumed play (from `choosePlayTimeOption.namedTag`); a player
       * cannot submit it on a first attempt. Its presence is what tells the play
       * path the question was answered, so the window does not reopen.
       */
      namedTag?: string;
      /**
       * Destination for effect-driven movement spells (e.g. Charm).
       * The caster chooses where to move the target unit.
       * "base" or a battlefield index.
       */
      moveDestinations?: ("base" | number)[];
      moveDestination?: "base" | number;
      /**
       * Battlefield chosen for "…at a battlefield" effects (rule 355.10.d).
       * 0-based index into state.battlefields. This is a Location choice,
       * NOT a Card target — never mixed into targetInstanceIds.
       */
      battlefieldChoice?: number;
    }
  | FlowPlayAction
  | {
      /**
       * Rule 421 / 811.1.b: the Hide Discretionary Action. Pay [A] to place a
       * Hidden card from hand face-down at a Battlefield you control.
       *
       * Deliberately NOT `playCard`: Hide is not a subset of Play (811.1.c.1),
       * does not open a Chain (811.1.c.2), and does not use the Play steps,
       * costs or location permissions. It is a standalone Discretionary
       * Action with its own [A] cost and Facedown-Zone destination.
       */
      type: "hideCard";
      player: PlayerId;
      /** Hidden Unit in this player's hand. */
      instanceId: string;
      /** Battlefield the player controls, with no facedown card already there (811.1.b / 106.4.b). */ // RULE-LEGACY-1.1
      battlefieldIndex: number;
      /**
       * Teemo Swift Scout: "You may pay [1] to hide a card with [Hidden] instead of [A]." Only valid
       * when the controller's Legend grants that alternative (hidden.ts::hideEnergyAlternativeFor).
       * Absent/false = the printed [A] Universal Power (163.2.b) — the pre-existing default.
       */
      payWithEnergy?: boolean;
    }
  | {
      /**
       * 811.1.b / 811.1.c.3 / 811.6: play a card FROM the Facedown Zone,
       * beginning the turn after it was hidden, ignoring its base cost. The
       * destination is NOT a choice — a hidden permanent must be played to the
       * battlefield it was hidden at (811.1.d.1), so there is no
       * `battlefieldIndex` here; the engine reads it from the card.
       *
       * E4 step 2 is Unit-only; a facedown Spell/Gear is rejected explicitly
       * (`needs-facedown-zone`). The play must carry the card's execution
       * `bindingId`; a missing or mismatched one is rejected, never repaired.
       */
      type: "playFromHidden";
      enterReadyImmobile?: true;
      showOffInstanceId?: string;
      payOptionalCost?: true;
      optionalEnergyCredits?: number;
      repeatBattlefieldChoice?: number;
      chosenMode?: string;
      moveDestination?: "base" | number;
      payAccelerate?: true;
      payEntryReady?: true;
      payRepeat?: true;
      grantedRepeats?: GrantedRepeatElection[];
      keywordEnergyCredits?: number;
      targetDiscountEnergyIds?: string[];
      spellPrice?: ValidationResult["spellPrice"];
      repeatTargetInstanceIds?: string[][];
      player: PlayerId;
      /** The facedown card at a Battlefield this player controls. */
      instanceId: string;
      /** Execution binding this play is pinned to (design "bindingId, no fallback"). */
      bindingId: string;
      /**
       * Hidden Spell slice (Bone Skewer only): the battlefield location choice
       * (355.10.d) a facedown Spell with "Choose a battlefield" needs. Absent
       * for every Unit play (hash-neutral).
       */
      battlefieldChoice?: number;
      /**
       * Batch L: the card target(s) (355.8 / 355.9) a facedown Spell with printed
       * targets (Fight or Flight / Back Off / Wages of Pain / Block) chooses when it
       * is played from facedown. Absent for every Unit and every target-less Spell
       * (hash-neutral).
       */
      targetInstanceIds?: string[];
      /**
       * ven-157-166 Dragon Roost: the optional paid additional cost of a Dragon hidden AT the
       * Dragon Roost (811.1.d.1 — the only battlefield a hidden Dragon can reach the Roost from).
       * Absent for every other play (hash-neutral).
       */
      payDragonRoost?: true;
    }
  | {
      /**
       * [Legion][>] alternate play from Trash (rule 135.2.e.7.a / 727.1.b):
       * play a Unit card that prints `trashPlayCost` from the controller's own
       * Trash for that alternate cost, provided the Legion condition is met
       * (another card was played this turn).
       *
       * Timing: own-turn Main Phase, Neutral Open State only (chain empty).
       * The Unit enters a Battlefield directly (no Chain item, same as a hand
       * play). The play must carry the card's execution `bindingId`; a missing
       * or mismatched one is rejected, never repaired.
       *
       * First consumer: Undying Legion (unl-025-219) — 3 Energy + 1 Fury.
       */
      type: "playFromTrash";
      player: PlayerId;
      /** The Unit card in this player's trash. */
      instanceId: string;
      /** Execution binding this play is pinned to (design "bindingId, no fallback"). */
      bindingId: string;
      /** Explicit location where the Unit is played (355.2.a). */
      battlefieldIndex: number | "base";
      /**
       * PLAYED-FROM-ZONE (805.1.b): pay the Accelerate cost granted by a friendly Rek'Sai - Breacher for this
       * trash play (1 Energy + 1 Power of the unit's Domain). Only valid while the grant applies.
       */
      payAccelerate?: boolean;
      keywordEnergyCredits?: number;
    }
  | {
      type: "moveUnit";
      player: PlayerId;
      addReactions?: AddReactionRequest[];
      instanceId: string;
      destination: "base" | number;
      /**
       * CR 204.4.c — the mover chooses NOT to pay an Applied Cost imposed on the
       * move (e.g. Gravity Field). Supplying this field means "decline": the
       * move is refused and the 358.5 rollback applies (nothing spent, nothing
       * moved). Absent means "pay" (the seam rejects it if unpayable).
       */
      declineAppliedMoveCost?: true;
    }
  | {
      /**
       * Equip action (rule 818.1.c.2 — MVP slice, off-chain v0): attach an
       * unattached Gear the player controls to a unit the player controls.
       * Cost = the definition's `gear.equipCost`. Explicit documented limit:
       * this runs outside the Chain (no reaction window) in this subset.
       */
      type: "equipGear";
      player: PlayerId;
      /** The unattached Gear instance on the player's board. */
      instanceId: string;
      /** The unit the gear attaches to ("a unit you control"). */
      targetUnitInstanceId: string;
      /** 431.3: Add Reactions activated while the Equip cost is being paid. */
      addReactions?: AddReactionRequest[];
      /**
       * Cost payment only (818.1.c.3 / 417.3): the exact Trash cards selected to satisfy the Equip
       * cost's "Recycle N from your trash" component (Last Rites). Never an effect target. Absent
       * (or empty) for every Equip whose definition has no Recycle component.
       */
      costRecycleInstanceIds?: string[];
    }
  | {
      type: "activateAbility";
      player: PlayerId;
      instanceId: string;
      abilityIndex: number;
      targetInstanceIds?: string[];
      /** 431.3: Add Reactions activated while this play's costs are being paid. */
      addReactions?: AddReactionRequest[];
      /**
       * Cost payment only (rules 203.1 / 416): the exact cards selected to
       * satisfy an activated ability's "Recycle N from your trash" base cost.
       * They are NOT effect targets — the Chain item's `targetInstanceIds`
       * stays empty, and resolution never reads this field. Immutable audit
       * value on the action; the cards move at activation, before the Chain.
       */
      costRecycleInstanceIds?: string[];
      /**
       * Cost payment only (rules 203.1 / 428.1): the Unit or Gear cards selected
       * to satisfy an activated ability's "banish a Unit or Gear from your trash"
       * base cost. Like the Recycle selection, never an effect target.
       */
      costBanishInstanceIds?: string[];
      /**
       * Cost payment only (rules 203.1 / 423.1.a): the hand cards discarded to
       * satisfy an activated ability's "Discard N" base cost (e.g. Punching Poro
       * `[Empower] — Discard 1`). Never an effect target; resolution never reads it.
       */
      costDiscardInstanceIds?: string[];
      /**
       * Cost payment only (rules 203.1 / 056.2): the friendly Unit killed to
       * satisfy an activated ability's "Kill a friendly unit" base cost (e.g.
       * Escaped Grayback `[Empower] — Kill a friendly unit`). Never an effect target.
       */
      costKillUnitInstanceId?: string;
      /** Unit selected to pay this activated ability's [Exhaust] cost (cost, never an effect target). */
      exhaustUnitInstanceId?: string;
      /**
       * LEGEND-5 — 355.4: the Move Destination for an ability whose spec declares
       * `requiresMoveDestination` ("base" or a Battlefield index). Required iff that flag is set;
       * copied onto the Chain item (`ChainItem.moveDestination`, the existing field).
       */
      moveDestination?: "base" | number;
      /**
       * 355.10.d — the Battlefield (0-based index) for an ability whose spec declares
       * `requiresBattlefieldChoice` ("to a battlefield"). Required iff that flag is set; must be absent
       * otherwise. A Location choice, never a card target; copied onto `ChainItem.battlefieldChoice`.
       */
      battlefieldChoice?: number;
      /**
       * R79 — the player's chosen value for an X cost (ActivatedAbilitySpec.xCost,
       * 356 / 204.3.a). Required when the ability declares an X cost and must be
       * absent when it does not; it is a COST component, never an effect target.
       * The exact same number is paid by `applyActivateAbility` and handed to the
       * ability's `resolve` as `ctx.x`, so the resolver never re-derives it.
       */
      x?: number;
      /**
       * 204.1.b — the Base Cost option the player chose when the ability lists
       * several costs before the ":". Required iff the spec declares 2+
       * `costOptions`; the chosen option alone is paid.
       */
      costOptionId?: string;
    }
  | {
      /**
       * Complete the steps of Playing a Pending TRIGGERED ability (rules
       * 398-406): make its choices (403.2), pay its base cost (404) and
       * finalize it to the Chain (407.2). Only the ability's controller may
       * submit this, and only while the entry is Pending.
       */
      type: "finalizeTrigger";
      player: PlayerId;
      statusPayerId?: string;
      /** Index into state.triggerQueue. */
      triggerIndex: number;
      /** Rules 383.3.a.2 / 403.1: perform a "you may" ability, or decline it. */
      perform?: boolean;
      /** Rules 403.2: the targets/choices the ability requires. */
      targetInstanceIds?: string[];
      /**
       * 355.4 / 355.4.a — the Move Destination for the Move this ability performs.
       * Required iff the ability declares `requiresMoveDestination` (and then must
       * be legal for its target, `legalMoveDestinationsFor`); rejected otherwise and
       * never accepted on a declined ("perform: false") play. Omitted never writes
       * anything, so every existing action is byte-identical.
       */
      moveDestination?: "base" | number;
      /**
       * R85 — 355.10.b / 355.10.d: the Battlefield this ability chooses as the
       * scope of its effect. A LOCATION choice made at finalization, never a
       * target (it is kept out of `targetInstanceIds`). Required iff the
       * ability declares `requiresBattlefieldChoice`; rejected otherwise.
       * Omitted never writes anything, so existing replays are unchanged.
       */
      battlefieldIndex?: number;
      /**
       * R85 — 403.2: the mode this ability chooses from its declared `modes`
       * (choose-one). Required iff the ability declares `modes`; rejected
       * otherwise and never accepted on a declined ("perform: false") play.
       * Omitted never writes anything.
       */
      chosenMode?: string;
      /**
       * R85 — 403.1.b.1 / 423.1.a: the hand card the player discards to pay a
       * `costWithinInstruction.discardHand` cost ("you may discard 1 and ..."). The
       * choice is the PLAYER'S (never the engine's): required iff the ability
       * declares a hand-discard cost, rejected otherwise and on a declined play.
       * Omitted never writes anything.
       */
      discardInstanceId?: string;
    }
  | { type: "channelRunes"; player: PlayerId; count: number }
  | { type: "endTurn"; player: PlayerId }
  | { type: "drawCard"; player: PlayerId }
  | { type: "beginShowdown"; player: PlayerId; battlefieldIndex: number }
  | { type: "passInShowdown"; player: PlayerId }
  /**
   * R63 — 826.3 / 826.4.b: the assigning player's order for the Backline bucket.
   * Each list is a permutation of the pending candidates for that side; a side
   * that is not supplied keeps the deterministic (instanceId) fallback.
   */
  | {
      type: "chooseBacklineOrder";
      player: PlayerId;
      attacker?: string[];
      defender?: string[];
    }
  | { type: "assignDamage"; player: PlayerId; assignments: { instanceId: string; amount: number }[] }
  | { type: "concede"; player: PlayerId }
  | {
      /** R73 — 372: answer a pending Replacement Effect order choice. */
      type: "chooseReplacementEffect";
      proposalId?: string;
      player: PlayerId;
      /** Must be one of the effectIds recorded when the event paused. */
      effectId: string;
      /** Which source instance, when the same effect has several (two copies). */
      sourceKey?: string;
      /** A kill cost payer, never a target or replacement source key. */
      costKillUnitInstanceId?: string;
    };

// ─── Game Events (for replay logging) ───────────────────────
export interface GameEvent {
  turnCount: number;
  playerId: PlayerId | null;
  actionType: string;
  description: string;
  stateHash: string;
  timestamp: number;
}

// ─── Game Result ─────────────────────────────────────────────
export interface GameResult {
  isOver: boolean;
  winnerId: PlayerId | null;
  reason: string | null;
}

// ─── DealAction (damage attribution, rule 418.6.b) ───────────
/**
 * Structured damage-dealing record. Rule 417.6.b.3: the damage source
 * is the chosen unit (for Challenge), NOT the spell. Rule 417.6.b.4:
 * the responsible player is the controller of the damage source.
 */
export interface DealAction {
  sourceObjectId: string;
  sourceType: "unit" | "spell" | "ability";
  responsiblePlayerId: PlayerId;
  targetUnitId: string;
  baseAmount: number;
  finalAmount: number;
  damageProperties: Record<string, unknown>;
  originatingEffectId: string;
}

// ─── Chain Resolution Record (rule 425 audit) ────────────────
/**
 * Audit entry for ChainItem lifecycle outcomes. Records whether an item
 * resolved normally or was countered, and by what source. Used for:
 *  - Replay/event traces (counter attribution)
 *  - Future Trigger system ("when a spell is countered", "when you counter")
 *
 * SEMANTIC: affects future trigger behavior; part of semanticStateHash.
 */
export interface ChainResolutionRecord {
  chainItemId: string;
  sourceEntityId: string;
  controllerId: PlayerId;
  status: "resolved" | "countered" | "failed";
  /** The chainItemId of the counter source, if countered. */
  causedByChainItemId?: string;
  /** The entity id of the counter source, if countered. */
  causedBySourceEntityId?: string;
  /** The player who cast the counter, if countered. */
  causedByPlayerId?: PlayerId;
}

// ─── Typed Rule Events ───────────────────────────────────────
/**
 * RuleEvent describes a fact at the point the engine applies it. Each
 * occurrence carries its own metadata, including occurrences within one action.
 */
export interface RuleEventBase {
  /** Monotonic index within state.ruleEvents (assigned on append). */
  sequence: number;
  /** Turn on which the event occurred. */
  turnCount: number;
  /**
   * Base 358.5 — stable effect-event id, allocated once when the emitting
   * action completes and never reused. Optional: absent on events produced by
   * paths that do not (yet) allocate ids (e.g. direct emitter calls in tests).
   * NON-SEMANTIC (excluded from semanticStateHash).
   */
  effectEventId?: number;
  /**
   * Base 358.5 — the action ordinal (`GameState.totalActions` of the action
   * that emitted this event), so the audit can group effects per action and
   * name the effects a cancelled action would have produced.
   * NON-SEMANTIC (excluded from semanticStateHash).
   */
  actionSeq?: number;
}

export interface TerminalReveal {
  instanceId: string;
  entityId: string;
  controllerId: PlayerId;
  battlefieldIndex: number | null;
}

export type RuleEvent =
  | (RuleEventBase & { type: "TerminalFacedownReveal"; cards: TerminalReveal[] })
  | (RuleEventBase & { type: "CardPlayed"; playerId: PlayerId; cardInstanceId: string; entityId: string; cardType: "Unit" | "Gear"; toZone: "base" | number; paidCost?: PaidCost })
  | (RuleEventBase & { type: "CardDrawn"; playerId: PlayerId; cardInstanceId: string; fromZone: "deck"; toZone: "hand"; reason: "setup" | "mulligan" | "drawPhase" | "effect" | "scoreReplacement" })
  | (RuleEventBase & { type: "UnitMoved"; playerId: PlayerId; cardInstanceId: string; fromBattlefield: number | null; toBattlefield: number | null; fromBase: boolean })
  | (RuleEventBase & { type: "CombatStarted"; battlefieldIndex: number; attackerPlayerId: PlayerId; defenderPlayerId: PlayerId; attackingUnits: string[] })
  | (RuleEventBase & { type: "DamageDealt"; sourceEntityId?: string; targetInstanceId: string; amount: number; targetKind: "unit" | "player" | "base"; excess?: number })
  | (RuleEventBase & { type: "UnitDestroyed"; cardInstanceId: string; ownerId: PlayerId; reason: NonNullable<DeathRecord["cause"]> })
  | (RuleEventBase & { type: "ScoreGained"; playerId: PlayerId; amount: number; total: number; reason: "effect" | "conquer" | "hold" | "burnOut" })
  | (RuleEventBase & { type: "TurnStarted" | "TurnEnded"; playerId: PlayerId })
  | (RuleEventBase & {
      type: "TokenCreated" | "TokenPlayed";
      entityId: string;
      instanceId: string;
      ownerId: PlayerId;
      location: "base" | number;
    })
  | (RuleEventBase & { type: "TokenLeft"; entityId: string; instanceId: string })
  | (RuleEventBase & { type: "TokenReplaced" | "BattlefieldTokenLeft"; entityId: string; battlefieldIndex: number })
  | (RuleEventBase & {
      type: "ChainItemCreated";
      /** The newly created ChainItem occurrence. */
      chainItemId: string;
      /** Card instance that became this item. */
      instanceId: string;
      sourceEntityId: string;
      controllerId: PlayerId;
      itemType: "spell" | "activatedAbility" | "triggeredAbility";
      finalizedOrder: number;
      targetInstanceIds: string[];
      targetChainItemIds: string[];
      /** Base cost actually paid at finalization (audit only — rule 206.1). */
      paidCost: PaidCost;
      repeatPaid: boolean;
    })
  | (RuleEventBase & {
      type: "ChainItemTargeted";
      /** The ChainItem that was chosen as a target. */
      targetChainItemId: string;
      /** The ChainItem that chose it as a target. */
      targetedByChainItemId: string;
      targetSourceEntityId: string;
      targetingSourceEntityId: string;
      responsiblePlayerId: PlayerId;
    })
  | (RuleEventBase & {
      type: "ChainItemCountered";
      targetChainItemId: string;
      counteringChainItemId: string;
      targetSourceEntityId: string;
      counterSourceEntityId: string;
      responsiblePlayerId: PlayerId;
    })
  | (RuleEventBase & {
      type: "ChainItemResolved";
      chainItemId: string;
      sourceEntityId: string;
      controllerId: PlayerId;
      /** Number of instruction executions (2 when Repeat was paid, rule 820). */
      executions: number;
    })
  | (RuleEventBase & {
      type: "ChainItemFailed";
      chainItemId: string;
      sourceEntityId: string;
      controllerId: PlayerId;
      /** Machine-readable failure reason code (no human prose). */
      reason: string;
    });

// ─── Card Info / Lookup ─────────────────────────────────────
/**
 * Minimal card info needed by the engine at runtime.
 * Populated from the card-data package via CardLookup at game creation.
 */
export interface CardInfo {
  textProfile?: string;
  textContractStatus?: "REAL_MISSING" | "TEXT_AMBIGUOUS";
  supertype?: string;
  entityId: string;
  type: string;        // "Unit", "Spell", "Gear", "Rune", "Legend", "Battlefield"
  domains: string[];   // e.g., ["Calm", "Mind"]
  energy: number | null;
  might: number | null;
  power: number | null;
  /**
   * Denormalized keyword list (rule 806/813/822). A parameterized keyword
   * keeps its printed value ("Assault 2", "Shield 5"); folding it to the base
   * name would change the rules value (807.1.b.3).
   */
  keywords?: string[];
  /** Ambush permission scope (rule 822.1.b / 822.1.d). */
  ambushScope?: "units" | "enemyUnits";
  /**
   * Printed Tags (e.g. ["Demacia", "Garen"]; 479.1.b.1 lists Tags as a copyable
   * trait). Absent/empty = none. game.ts::makeInstance copies them onto a
   * Unit's `CardInstance.tags` (only when non-empty, so untagged units keep
   * the exact pre-existing instance shape).
   */
  tags?: string[];
}

/**
 * Resolves entity IDs to CardInfo. Implemented by the card-data package
 * or a test mock. The engine calls this at creation time to denormalize
 * card info onto CardInstances.
 */
export interface CardLookup {
  lookup(entityId: string): CardInfo | undefined;
}

// ─── Game Config ─────────────────────────────────────────────
/**
 * B3 — a game's admission mode. `strict` is production admission: every entity
 * the game executes must have a registered definition and the synthetic-id env
 * escape is ignored. `relaxed` is the legacy test model: the escape is honoured.
 * Absent on a config ⇒ `relaxed` when RIFTBOUND_ALLOW_SYNTHETIC_IDS is set,
 * `strict` otherwise.
 */
export type AdmissionMode = "strict" | "relaxed";

export interface GameConfig {
  eventVocabularyVersion?: 1 | 2;
  recordEvents?: boolean;
  cardDataVersion?: string;
  /** B3 — admission mode for this game (see AdmissionMode). */
  admission?: AdmissionMode;
  /** Omitted means a fixed snapshot of the default handler configuration. */
  compiledEffects?: readonly CompiledCardEffect[];
  /** Serialized, version-checked configuration for a new-format replay. */
  executionConfig?: ExecutionConfiguration;
  deck1: DeckDefinition;
  deck2: DeckDefinition;
  seed: number;
  mode: "duel";
  maxActions: number;
  /** Resolves entity IDs to card info for denormalization onto CardInstances. */
  cardLookup: CardLookup;
}

/**
 * Legacy sideboard metadata from decks registered before R1.
 */
export type SideboardPoolSize = "three" | "unsettled";

export interface DeckDefinition {
  legendEntityId: string;
  championEntityId: string;
  mainDeckEntityIds: string[];   // includes champion
  runeDeckEntityIds: string[];
  battlefieldEntityIds: string[]; // 3 for duel
  /**
   * F1 — the sideboard: entity IDs for cards held outside the main deck.
   * `createGame` materialises one `CardInstance` per entry in the owner's
   * `sideboard` zone. They are never shuffled into the main deck, never drawn,
   * and never a legal source for a play. ABSENT means no sideboard and keeps the
   * game byte-identical to before F1.
   *
   * The Neeko registration limit applies to `neekoLegendEntityIds` alone.
   */
  sideboardEntityIds?: string[];
  /**
   * Optional legacy metadata. Neeko admission always uses RADERRATA-20261009-04.
   */
  sideboardPoolSize?: SideboardPoolSize;
  /**
   * Neeko, Blending In (rad-167-167): up to 3 legends chosen in addition to the
   * starting legend. Required exactly when the main deck or sideboard contains Neeko;
   * absent otherwise (neeko.ts). Read once by createGame into the player's
   * Neeko legend pool, so it is part of the replayed configuration.
   */
  neekoLegendEntityIds?: string[];
}

// ─── Validation Result ───────────────────────────────────────
export interface ValidationResult {
  valid: boolean;
  error?: string;
  spellPrice?: Pick<PaidCost, "energy" | "powerAmount">;
}

// ─── Action Result ───────────────────────────────────────────
export interface ActionResult {
  state: GameState;
  events: GameEvent[];
  error?: string;
  cancelled?: boolean;
  cancellationReason?: string;
}

// ─── Player Observation ──────────────────────────────────────
/**
 * 174.2.b / 107.4.d.1 — one entry of the Legend Zone as a player sees it.
 *
 * `isChampion` is the 107.4.d flag: the Champion Legend cannot be removed or
 * displaced, while a created legend can (107.4.d.2). The Legend Zone is a
 * public zone, so every field here is public information.
 */
export interface LegendObservation {
  instanceId: string;
  entityId: string;
  controllerId: PlayerId;
  exhausted: boolean;
  isChampion: boolean;
}

/**
 * A filtered view of the game state for a specific player.
 * Hides opponent's hand contents and deck order.
 */
export interface PlayerObservation {
  playerId: PlayerId;
  phase: Phase;
  turnPlayerId: PlayerId;
  priorityHolderId: PlayerId;
  /** Rule 343: whether a Showdown/Combat is in progress. */
  turnState: "neutral" | "showdown";
  /** Rule 313: the current Focus holder (null in a Neutral State). */
  focusHolderId: PlayerId | null;
  /** Rule 344: the battlefield index of the ongoing Showdown, if any. */
  activeShowdownIndex: number | null;
  turnCount: number;
  isGameOver: boolean;
  winnerId: PlayerId | null;
  terminalReveals?: Omit<TerminalReveal, "instanceId">[];

  // Own state (full information)
  myPoints: number;
  myXp: number;
  myHand: string[];
  myMainDeckCount: number;
  myRuneDeckCount: number;
  myTrash: string[];
  myBase: string[];
  myRuneBoard: string[];
  myLegend: string;
  /**
   * 174.2.b / 107.4.d.1 — EVERY legend in my Legend Zone, Champion first, then
   * created legends in creation order. Present ONLY when at least one created
   * legend exists; with none, the key is absent and an observation is
   * byte-identical to the pre-174.2.b shape (the single `myLegend` value above
   * stays authoritative for that case).
   */
  myLegends?: LegendObservation[];
  myChampion: string | null;

  // Opponent state (limited — no hand contents, no deck order)
  opponentPoints: number;
  opponentXp: number;
  opponentHandCount: number;
  opponentMainDeckCount: number;
  opponentRuneDeckCount: number;
  opponentTrash: string[];
  opponentBase: string[];
  opponentRuneBoard: string[];
  opponentLegend: string;
  /**
   * 174.2.b / 107.4.d.1 — the opponent's created legends, same shape and same
   * materialisation rule as `myLegends`: the key exists only when the opponent
   * has at least one created legend. The Legend Zone is public, so no field is
   * redacted here.
   */
  opponentLegends?: LegendObservation[];
  opponentChampion: string | null;

  // Public zones
  battlefields: Array<{
    cardEntityId: string;
    index: number;
    controllerId: PlayerId | null;
    contested: boolean;
    stagedShowdown?: "combat" | "noncombat";
    attackerId: PlayerId | null;
    defenderId: PlayerId | null;
    units: string[];
  }>;
  chain: Array<{
    entityId: string;
    controllerId: PlayerId;
    itemType: string;
  }>;
  /**
   * Triggered abilities awaiting the steps of Playing (rules 400/402.1/402).
   * Public, like the Chain itself; only the controller may finalize one
   * (getLegalActions offers `finalizeTrigger` to that player alone). `index`
   * is the `triggerIndex` a `finalizeTrigger` action names.
   *
   * Present only when something is Pending, so an observation of a game with
   * no outstanding trigger has the same shape as before.
   */
  pendingTriggers?: Array<{
    index: number;
    entityId: string;
    controllerId: PlayerId;
    abilityIndex: number;
    eventKind: string;
  }>;
  /**
   * Round 30 Stream A — 436.1.a: the top-first instance ids THIS player is // RULE-DELETED-IN-1.5: 待语义复核
   * looking at while their Predict choice is pending. Hidden information, so
   * the field is present ONLY on the observation of `predictChoice.playerId`;
   * it never appears on the opponent's observation.
   */
  predictLooked?: string[];
  asSeen?: { instanceId: string; entityId: string };
  priorLooks?: ResolvedLook[];

  lookRecycleLooked?: string[];
  retentionChoice?: { purpose: "keep" | "orderRunesBottomFirst"; count: number; chosen: string[] };
  /**
   * Round 31 A — 425.1: open hand Reveals are public to both players. Lists
   * only cards still in the hand, sorted (108.7.d). Key absent when none.
   */
  revealedHands?: { revealId: string; ownerId: PlayerId; cards: string[] }[];
  /**
   * 425.1: open deck Reveals, public to both players. `cards` is ORDERED
   * top-first (not sorted). Key absent when none.
   */
  revealedDecks?: { revealId: string; ownerId: PlayerId; zone: "mainDeck" | "runeDeck"; cards: string[] }[];
}

/** Persisted deck reveal record (see GameState.deckReveals). */
export interface DeckRevealRecord {
  revealId: string;
  ownerId: PlayerId;
  sourceEntityId: string;
  zone: "mainDeck" | "runeDeck";
  /** Top-first snapshot of revealed instance ids at open time (424.3.a.1). */
  cardInstanceIds: string[];
}

/** Round 31 A — persisted reveal grant (see GameState.handReveals). */
export interface HandRevealRecord {
  revealId: string;
  ownerId: PlayerId;
  sourceEffectId: string;
  /** Snapshot of revealed instance ids at open time (424.3.a.1). */
  cardInstanceIds: string[];
}

/**
 * 431.3（2026-10-09；活动锁 2026-07-16 同条为 430.3）— 一次付款期间要顺序启动的
 * Add Reaction。声明式：引擎按序付款并立即结算，期间不产生 Chain 项、不传优先权/
 * Focus（431.2.a），因此对手无从插入（"Abilities that add resources can't be
 * reacted to."），声明顺序与逐个交互在可观测行为上等价。
 */
export interface AddReactionRequest {
  costBanishInstanceIds?: string[];
  /** 拥有该 Add 能力的场上永久物实例。 */
  instanceId: string;
  /** 该永久物的印刷能力序号（`activatedAbilityAt` 的索引）。 */
  abilityIndex: number;
  /**
   * B5 / E9 — 该能力若带 X 费用（`ActivatedAbilitySpec.xCost`），玩家在付款窗口内
   * 选定的 X（356 / 204.3.a）。与 `activateAbility.x` 同义：同一个数既被窗口支付、
   * 又作为 `ctx.x` 交给 `resolve`，绝不从资源余额反推。
   *
   * 只有声明了 `xCost` 的能力接受该字段：无 `xCost` 却传 `x` 是显式错误（不是静默
   * no-op）。声明了 `xCost` 而省略时按印刷 "any amount" 取 0（`min === 0` 时合法），
   * 并在 trace 中记录；`min > 0` 时省略即拒绝。
   */
  x?: number;
}
