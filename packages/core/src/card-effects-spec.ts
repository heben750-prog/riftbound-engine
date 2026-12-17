/**
 * Card Factory — declarative effect schema + shared interpreter.
 *
 * A printed effect may be declared as data (`effects`) instead of a hand-written
 * `resolve`. That data can sit on three owners:
 *  - a card (`CardDefinition.effects`, built by `declarativeCard`),
 *  - a Triggered Ability (`TriggeredAbilityDefinition.effects`),
 *  - an Activated Ability (`ActivatedAbilitySpec.effects`).
 * All three run through the SAME interpreter below. The interpreter owns NO rules
 * of its own: every op calls an existing engine primitive (effects.ts / stun.ts /
 * buffs.ts / tokens.ts), the same primitive a hand-written resolve would call. An
 * op that cannot be expressed here fails loudly (UnsupportedRule / UnsupportedCard),
 * never approximated.
 *
 * Declaration is validated ONCE, at registration (`validateEffectSpecs`):
 *  - unknown op / unknown condition / unknown key → refused (UnsupportedRule);
 *  - ops that need a player decision (reveal, look-deck) and sequencing /
 *    choose-one shapes → refused at declaration, never at resolution. `discard` is
 *    supported ONLY as "who discards 1..2" (423.1.a), first op of a card /
 *    Triggered list; it reuses `pendingDiscard` + DiscardPauseSignal (no new state);
 *  - several chosen target groups → refused (355.9);
 *  - a chosen target on a Triggered ability may be a count range (0 ≤ countMin ≤
 *    countMax, countMax ≥ 1: "up to N" / "N"); the chosen ids arrive on the Chain
 *    item from `ability.targets` (finalizeTrigger), are applied in list order, and
 *    each is re-checked at resolution against the ids declared before it (359.3.e.5).
 *    An Activated ability takes the same range; its single
 *    ActivatedTargetGroup must declare the identical countMin/countMax (default 1). IMPLICIT targets (self / allFriendlyUnits /
 *    allEnemyUnits) need no choice.
 *
 * A declared `effects` list and a hand-written `resolve` on the same owner are
 * mutually exclusive: registration throws. The `resolve` produced by this module
 * is recognised via `declarativeResolves` (resolve → the frozen effects it was
 * generated from) and is the only resolve an owner with `effects` may carry — and
 * only while the owner's `effects` are element-for-element the ones it is bound to.
 *
 * Targets are the engine's own `TargetSpec` objects (carddefs.ts). A chosen target
 * carries the very object that also sits in `CardDefinition.targets`, so legality
 * (355.9) is decided once by `TargetSpec.isValid`; the interpreter re-checks it at
 * resolution (359.3.e.5) and skips a mistarget. An implicit target is not chosen,
 * so it is resolved from state by the interpreter and never appears in `targets`.
 */
import { payEffectMoveTaxes } from "./move-tax.js";
import { effectMoveProhibited } from "./battlefield-control.js";
import { resolveBoardObject } from "./board-target.js";
import { isBattlefieldIndex } from "./battlefield-slot.js";
import { isFaceUpGear, isUnitInstance } from "./unit-type.js";
import { markExhausted } from "./became-exhausted.js";
import {
  chainItemRulesEntityId,
  getCardDefinition,
  type CardDefinition,
  type CardMode,
  type ImplicitTargetKind,
  type ResolveContext,
  type TargetSpec,
  type TriggerTargetSpec,
  type TriggeredAbilityDefinition,
} from "./carddefs.js";
import type { ActivatedAbilityContext, ActivatedAbilitySpec } from "./activated.js";
import type { BurnedCardEvent, CardInstance, ChainItem, GameState, ModifierDuration, PlayerId } from "./types.js";
import {
  addEnergyEffect,
  addPowerEffect,
  addXpEffect,
  dealDamage,
  dealDamageEach,
  drawCards,
  findUnit,
  grantDeflect,
  grantKeyword,
  grantShield,
  healEffect,
  killBoardCard,
  modifyDeflect,
  modifyMight,
  moveCardToZone,
  moveParticipant,
  relocateMoveSubject,
  readyGear,
  readyRuneById,
  readyUnit,
  swapUnitLocations,
  targetRestrictionViolation,
  UnsupportedCard,
  UnsupportedRule,
} from "./effects.js";
import { buffUnit } from "./buffs.js";
import { stunUnit } from "./stun.js";
import { createToken, createTokens, TOKEN_CREATION_SPECS, type TokenLocation } from "./tokens.js";
import { playTokens } from "./actions.js";
import { grantEnemyChoiceImmunity, isImmuneToChooser, isMistargeted } from "./targeting-immunity.js";
import { isEquipmentGear } from "./quick-draw.js";
import { attachedGearOf, attachCardToUnit, armGearCopyChoice, findBoardCard, killGear, takeGearUntilSourceLeaves } from "./gear.js";
import { activateUnitScoreEffectsHere, createReflexiveTrigger } from "./triggers.js";
import { burnCards } from "./burn.js";
import { gainPoints } from "./points.js";
import { effectiveTagsOf } from "./named-tag.js";
import { beginDiscard, discardHandEffect, DiscardPauseSignal } from "./discard.js";
import { installEffectDeclarationHooks } from "./effect-hooks.js";
import { isEmpowered } from "./empower.js";

const SCHEMA_RULE = "card-effects";

/** Declaration-time cap on `createToken.count` (guards typos like 100; raise deliberately). */
export const MAX_TOKEN_COUNT = 8;

// ─── Conditions ──────────────────────────────────────────────

/**
 * Gate on an op. `always` is the default (absent `when` behaves the same).
 * `subject: "target"` reads the op's single CHOSEN target. An op with no chosen
 * target (draw, createToken, or any op on an implicit group) cannot use it —
 * refused at declaration.
 */
export type ConditionSpec =
  | { readonly kind: "always" }
  /** The spell's controller (`who: "self"`) or the opponent controls a Board Unit. */
  | { readonly kind: "controlsUnit"; readonly who: "self" | "opponent" }
  /** The chosen target Unit is physically at a Battlefield (not Base). */
  | { readonly kind: "atBattlefield"; readonly subject: "target" }
  /** The chosen target Unit carries a printed tag (187.x; read via effectiveTagsOf). */
  | { readonly kind: "hasTag"; readonly subject: "target"; readonly tag: string }
  /** "If this is [Empowered]": the source object holds the Empowered status (443.2, Board only). */
  | { readonly kind: "empowered"; readonly subject: "self" }
  /** "If this is not [Empowered]": the negation of `empowered` (442.1.a.1). */
  | { readonly kind: "notEmpowered"; readonly subject: "self" };

const CONDITION_KEYS: Readonly<Record<ConditionSpec["kind"], readonly string[]>> = {
  always: ["kind"],
  controlsUnit: ["kind", "who"],
  atBattlefield: ["kind", "subject"],
  hasTag: ["kind", "subject", "tag"],
  empowered: ["kind", "subject"],
  notEmpowered: ["kind", "subject"],
};

// ─── Effects ─────────────────────────────────────────────────

interface EffectOpBase {
  /** Optional gate; absent = always. Evaluated before the op runs. */
  readonly when?: ConditionSpec;
}

/**
 * Declarative effect op. Each variant names one existing primitive:
 *  - dealDamage   → effects.ts::dealDamage (418.6, the source is the spell/ability)
 *  - dealDamageEach → effects.ts::dealDamageEach (715.1, ONE Deal per member of an implicit
 *                   group: allFriendlyUnits / allEnemyUnits). Requires an implicit group;
 *                   a chosen target is refused (that is plain `dealDamage`)
 *  - draw         → effects.ts::drawCards for `who` self (default) | opponent (431)
 *  - ready        → effects.ts::readyUnit (416.1)
 *  - exhaust      → became-exhausted.ts::markExhausted (416.2): the Board Units in one instruction;
 *                   already exhausted is a no-op (markExhausted, 383.1.b)
 *  - buff         → buffs.ts::buffUnit ([Buff], 427.1.b)
 *  - stun         → stun.ts::stunUnit (424.1): a Board Unit only (Gear refused); already Stunned is a no-op (423.1.a.1)
 *  - banish       → effects.ts::moveCardToZone(…, "banishment") (428.1), Board targets, or a card in
 *                   the controller's Trash when the target is declared `sourceZones: ["trash"]` (355.10.a)
 *  - returnToHand → effects.ts::moveCardToZone(…, "hand") (107.6.f / 056.2), Unit or Gear on the Board,
 *                   or a card in the controller's Trash with `sourceZones: ["trash"]` (Spell allowed from Trash)
 *  - modifyMight  → effects.ts::modifyMight, signed amount, "untilEndOfTurn" (143.2.c / 317.2.c)
 *  - createToken  → tokens.ts::createToken(s) (440.1/440.2): `owner` self|opponent (default self),
 *                   `location` "base" | battlefield 0/1, `count` 1..MAX_TOKEN_COUNT (default 1)
 *  - kill         → effects.ts::killBoardCard (466, cause "effect-kill"): a CHOSEN Board Unit only;
 *                   the single death exit, so Deathknell / death triggers / replacements run there
 *  - move         → effects.ts::moveUnitByEffect (355.4 effect Move). A trigger can move its own
 *                   source to the Location captured from the event. The primitive owns Contested and recordMove.
 *  - heal         → effects.ts::healEffect (143.3.b.1): a CHOSEN Board Unit; removes all marked damage
 *  - addEnergy    → effects.ts::addEnergyEffect (166): `who` self | opponent (required), `amount` ≥ 1
 *  - addPower     → effects.ts::addPowerEffect (166): `who` (required), `domain` one of the six printed
 *                   Domains, `amount` ≥ 1
 *  - addXp        → effects.ts::addXpEffect (730): `who` (required), `amount` ≥ 1
 *  - grantKeyword → effects.ts::grantKeyword (815.2): a CHOSEN Board Unit; non-empty `keyword`;
 *                   `duration` untilEndOfTurn | untilEndOfCombat | whileOnBoard
 *  - grantShield  → effects.ts::grantShield (801.3 / 814.2): a CHOSEN Board Unit; `amount` ≥ 1; `duration` as above
 *  - grantDeflect → effects.ts::grantDeflect (809.2): a CHOSEN Board Unit; `amount` ≥ 1; `duration` as above
 *  - modifyDeflect → effects.ts::modifyDeflect (809.2): a CHOSEN Board Unit; signed non-zero `amount`; `duration` as above
 *  - swapLocations → effects.ts::swapUnitLocations (446.3, Tideturner shape): the SOURCE Unit and ONE chosen
 *                   Board Unit exchange Locations. Triggered abilities only, and the chosen target must be
 *                   declared `differentLocationFromSource: true`. A partner that left the Board before
 *                   resolution is a partial swap using the finalization snapshot (359.3.e.5 / 446.3)
 *
 * Discard, reveal, look-deck and choose-one are NOT ops here: they need a player
 * decision (choice-pause), so `validateEffectSpecs` refuses them at declaration.
 */
export type EffectSpec =
  | (EffectOpBase & { readonly op: "dealDamage"; readonly target: TargetSpec; readonly amount: number })
  /**
   * 715.1 "Deal N to each …": one Deal per member of an IMPLICIT group. The group is
   * read from state at resolution (355.7 — nothing is chosen), and the whole list
   * settles through the one `dealDamageEach` primitive, so every member is dealt to
   * exactly once and the Deal actions share a `dealGroupId`. Damage is only MARKED
   * (323.4): lethal members die together at the next Cleanup, never mid-loop, which
   * is what makes the instruction simultaneous. Requires an implicit target of kind
   * "allFriendlyUnits" / "allEnemyUnits"; "self" and chosen targets are refused.
   */
  | (EffectOpBase & { readonly op: "dealDamageEach"; readonly target: TargetSpec; readonly amount: number })
  /**
   * draw → effects.ts::drawCards (431) for `who`: "self" (default, the effect's controller)
   * or "opponent". Same single primitive either way, so Burn Out, trash recycling, the
   * opponent-gets-the-point award and an empty deck behave identically for both players.
   */
  | (EffectOpBase & { readonly op: "draw"; readonly count: number; readonly who?: "self" | "opponent" })
  | (EffectOpBase & { readonly op: "burn"; readonly count: number; readonly subject: "Unit" | "Spell" | "Gear"; readonly reflexiveAbilityIndex: number })
  | (EffectOpBase & { readonly op: "banishTopUntilNextEnding" })
  | (EffectOpBase & { readonly op: "activateUnitScoreEffectsHere"; readonly kind: "conquered" | "held" })
  | (EffectOpBase & { readonly op: "discardHand" | "killSource" })
  | (EffectOpBase & { readonly op: "gainPoints"; readonly who: "self" | "opponent"; readonly amount: number })
  | (EffectOpBase & { readonly op: "ready"; readonly target: TargetSpec })
  | (EffectOpBase & { readonly op: "exhaust"; readonly target: TargetSpec })
  | (EffectOpBase & { readonly op: "buff"; readonly target: TargetSpec })
  | (EffectOpBase & { readonly op: "stun"; readonly target: TargetSpec })
  | (EffectOpBase & { readonly op: "banish"; readonly target: TargetSpec })
  /**
   * 466 "kill": the chosen Board Unit dies through `killBoardCard`. Only a Unit is killable
   * here; a Gear / Battlefield / player is refused (Gear dies via killGear, 148.1.a.4).
   * An implicit group is refused — kill names one chosen Unit.
   */
  | (EffectOpBase & { readonly op: "kill"; readonly target: TargetSpec })
  /**
   * 355.4: move a Board Unit to a fixed or bound Location. An eventLocation trigger can use
   * implicit self. A bound destination already occupied by the recipient skips the Move.
   */
  | (EffectOpBase & { readonly op: "move"; readonly target: TargetSpec; readonly destination: "base" | number | "exhaustedUnitLocation" | "eventLocation" })
  | (EffectOpBase & { readonly op: "returnToHand"; readonly target: TargetSpec })
  | (EffectOpBase & { readonly op: "heal"; readonly target: TargetSpec })
  | (EffectOpBase & { readonly op: "addEnergy"; readonly who: "self" | "opponent"; readonly amount: number })
  | (EffectOpBase & { readonly op: "addPower"; readonly who: "self" | "opponent"; readonly domain: string; readonly amount: number })
  | (EffectOpBase & { readonly op: "addXp"; readonly who: "self" | "opponent"; readonly amount: number })
  | (EffectOpBase & { readonly op: "grantKeyword"; readonly target: TargetSpec; readonly keyword: string; readonly duration: ModifierDuration })
  | (EffectOpBase & { readonly op: "grantShield"; readonly target: TargetSpec; readonly amount: number; readonly duration: ModifierDuration })
  | (EffectOpBase & { readonly op: "grantEnemyChoiceImmunity"; readonly target: TargetSpec; readonly duration: ModifierDuration })
  | (EffectOpBase & { readonly op: "grantDeflect"; readonly target: TargetSpec; readonly amount: number; readonly duration: ModifierDuration })
  | (EffectOpBase & { readonly op: "modifyDeflect"; readonly target: TargetSpec; readonly amount: number; readonly duration: ModifierDuration })
  | (EffectOpBase & { readonly op: "takeGearUntilSourceLeaves"; readonly target: TargetSpec; readonly attachEquipment?: true })
  | (EffectOpBase & { readonly op: "swapLocations"; readonly mayTakeEquipment?: true; readonly target: TargetSpec })
  | (EffectOpBase & { readonly op: "modifyMight"; readonly target: TargetSpec; readonly amount: number | "burnedCardMight"; readonly duration: "untilEndOfTurn" })
  | (EffectOpBase & {
      readonly op: "createToken";
      readonly viaPlay?: true;
      readonly specId: string;
      /** "base" (the token owner's Base) or a battlefield index (440.2). */
      readonly location: TokenLocation;
      /** Who receives the token (182/183); absent = "self" (the effect's controller). */
      readonly owner?: "self" | "opponent";
      /** How many tokens, 1..MAX_TOKEN_COUNT; absent = 1. Created one by one in order. */
      readonly count?: number;
    })
  /**
   * discard → discard.ts::beginDiscard (423.1.a): the named player discards `count`
   * (1..MAX_DECLARATIVE_DISCARD) cards of THEIR OWN choice, one pick per answer. Pauses in the existing `GameState.pendingDiscard` slot
   * and resumes through `chooseDiscardCard` — no new state. Must be the FIRST op of a
   * card / Triggered list (the resumed pass re-runs the list; `item.discardAnswered`
   * makes op 0 a no-op, so no earlier op could be repeated).
   */
  | (EffectOpBase & { readonly op: "discard"; readonly who: "self" | "opponent"; readonly count: DeclarativeDiscardCount });

/**
 * core-20261009: 422.4 / 423.1.a — the printed discard counts the declarative path
 * can express. The bound is the largest printed "discard N" in the pinned card set
 * (Jinx, Demolitionist ven-168-166 "discard 2"; Scrapyard Champion ogn-020-298 and
 * Undercover Agent ogn-178-298 "discard 2"). The engine primitive (`beginDiscard`
 * with `remaining`) already loops per chosen card; the bound is a Factory guard only.
 */
export const MAX_DECLARATIVE_DISCARD = 2;
export type DeclarativeDiscardCount = 1 | 2;

export type EffectOp = EffectSpec["op"];

const OP_KEYS: Readonly<Record<EffectOp, readonly string[]>> = {
  dealDamage: ["op", "when", "target", "amount"],
  dealDamageEach: ["op", "when", "target", "amount"],
  draw: ["op", "when", "count", "who"],
  burn: ["op", "when", "count", "subject", "reflexiveAbilityIndex"],
  banishTopUntilNextEnding: ["op", "when"],
  activateUnitScoreEffectsHere: ["op", "when", "kind"],
  discardHand: ["op", "when"],
  killSource: ["op", "when"],
  gainPoints: ["op", "when", "who", "amount"],
  ready: ["op", "when", "target"],
  exhaust: ["op", "when", "target"],
  buff: ["op", "when", "target"],
  stun: ["op", "when", "target"],
  banish: ["op", "when", "target"],
  kill: ["op", "when", "target"],
  move: ["op", "when", "target", "destination"],
  returnToHand: ["op", "when", "target"],
  heal: ["op", "when", "target"],
  addEnergy: ["op", "when", "who", "amount"],
  addPower: ["op", "when", "who", "domain", "amount"],
  addXp: ["op", "when", "who", "amount"],
  grantKeyword: ["op", "when", "target", "keyword", "duration"],
  grantShield: ["op", "when", "target", "amount", "duration"],
  grantEnemyChoiceImmunity: ["op", "when", "target", "duration"],
  grantDeflect: ["op", "when", "target", "amount", "duration"],
  modifyDeflect: ["op", "when", "target", "amount", "duration"],
  takeGearUntilSourceLeaves: ["op", "target", "when", "attachEquipment"],
  swapLocations: ["op", "when", "target", "mayTakeEquipment"],
  modifyMight: ["op", "when", "target", "amount", "duration"],
  createToken: ["op", "when", "specId", "location", "owner", "count", "viaPlay"],
  discard: ["op", "when", "who", "count"],
};

const TARGETED_OPS: ReadonlySet<string> = new Set([
  "dealDamage", "dealDamageEach", "ready", "exhaust", "buff", "stun", "banish", "kill", "move", "returnToHand", "modifyMight",
  "heal", "grantKeyword", "grantShield", "grantDeflect", "modifyDeflect", "swapLocations", "takeGearUntilSourceLeaves", "grantEnemyChoiceImmunity",
]);

/** Ops whose chosen target is a Board Unit only; an implicit group is refused for them (pending design). */
const CHOSEN_UNIT_ONLY_OPS: ReadonlySet<string> = new Set([
  "heal", "grantKeyword", "grantShield", "grantDeflect", "modifyDeflect", "swapLocations", "grantEnemyChoiceImmunity",
]);

/** The six printed Domains (power pool keys). Colorless is not a printed Power Domain here. */
const POWER_DOMAINS: ReadonlySet<string> = new Set(["Body", "Calm", "Chaos", "Fury", "Mind", "Order"]);

/** Durations a granted keyword / Shield / Deflect may carry (the primitives' own set). */
const GRANT_DURATIONS: ReadonlySet<string> = new Set<string>(["untilEndOfTurn", "untilEndOfCombat", "whileOnBoard"]);

/**
 * Ops and shapes refused at declaration, each with the reason it is not yet
 * expressible. Keys are whole ops (`op: "<name>"`).
 */
const DEFERRED_OPS: ReadonlyMap<string, string> = new Map([
  ["reveal", "425 reveal needs the reveal/choice pause protocol; pending design"],
  ["look-deck", "looking at the top N and choosing needs the choice-pause; pending design"],
  ["choose", "403.2 choose-one as an op: pending design — declare card-level modes with declarativeModalCard"],
  ["chooseOne", "403.2 choose-one as an op: pending design — declare card-level modes with declarativeModalCard"],
  ["then", "sequenced 'then' instructions; pending design"],
  ["repeat", "'do this N times' repetition; pending design"],
  ["replace", "replacement effects ('instead'); pending design"],
]);

/** Keys that signal an unsupported shape on an otherwise known op. */
const DEFERRED_KEYS: ReadonlyMap<string, string> = new Map([
  ["then", "sequenced 'then' instructions; pending design"],
  ["modes", "choose-one modes: pending design — declare card-level modes with declarativeModalCard, not on an op"],
  ["choose", "choice before the effect; pending design"],
  ["repeat", "repetition; pending design"],
]);

/**
 * The backlog of effect shapes the declarative layer does NOT express yet. Each
 * entry is refused at declaration; none is approximated.
 */
export const EFFECT_DESIGN_BACKLOG: readonly string[] = Object.freeze([
  "choice pause for reveal / look-deck (425) — needs a pause protocol (discard of exactly 1 is supported: first op, card/triggered only)",
  "discard of more than 2 cards, discard on an Activated ability, discard not as the first op",
  "choose-one modes (403.2) beyond simple Spell modes: modes with a pause (discard), multi-target modes, dynamic modes, modes on Triggered / Activated abilities",
  "more than one chosen target group in one effect list (355.9)",
  "sequenced 'then' and repeat instructions (158.1 ordering)",
  "damage to a group of units ('deal N to each …') to a CHOSEN group — the implicit-group form is `dealDamageEach`",
  "replacement effects ('instead')",
  "modifyMight durations other than untilEndOfTurn",
  "Trash targets beyond banish / returnToHand from the controller's own Trash (other ops, allTrashes, mixed Board+Trash pools)",
]);

// ─── Implicit (unchosen) targets ─────────────────────────────

/**
 * An UNCHOSEN target: the instruction names a fixed set of objects, so nothing is
 * selected (355.7). `self` is the ability's / spell's own source Unit; the two
 * group kinds are every Board Unit the controller / the opponent controls.
 *
 * The interpreter resolves an implicit target from state and does not consult
 * `isValid` for it; `isValid` is a Board-Unit membership predicate so the object
 * still satisfies the `TargetSpec` shape.
 */
export function implicitTarget(kind: ImplicitTargetKind, description: string, battlefieldIndex?: number): TargetSpec {
  return {
    description,
    countMin: 0,
    countMax: 0,
    implicit: kind,
    // Only meaningful for "allUnitsAtBattlefield"; validated at declaration (validateTargetShape).
    ...(battlefieldIndex === undefined ? {} : { battlefieldIndex }),
    isValid: (state, instanceId, _chosen, controllerId) => {
      const unit = findUnit(state, instanceId);
      if (unit === undefined) return false;
      if (kind === "allFriendlyUnits") return unit.controllerId === controllerId;
      if (kind === "allEnemyUnits") return unit.controllerId === opponentOf(controllerId);
      if (kind === "allUnitsAtBattlefield") {
        return unit.zone === "battlefield" && unit.battlefieldIndex === battlefieldIndex;
      }
      return true;
    },
  };
}

const IMPLICIT_KINDS: ReadonlySet<string> = new Set(["self", "allFriendlyUnits", "allEnemyUnits", "allUnitsAtBattlefield"]);

// ─── Declaration validation ──────────────────────────────────

/** Where a declaration lives. Outside `card` a chosen target's count range is checked per site. */
export type EffectSite = "card" | "triggered" | "activated";

function own(record: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function positiveInteger(where: string, value: unknown, field: string): void {
  if (!Number.isInteger(value) || (value as number) < 1) {
    throw new Error(`${where}: "${field}" must be a positive integer, got ${String(value)}`);
  }
}

/** Resource gains name the player explicitly (`who` is never defaulted). */
function validateGainWho(where: string, spec: { who?: unknown }): void {
  if (spec.who !== "self" && spec.who !== "opponent") {
    throw new Error(`${where}: "who" must be "self" or "opponent", got ${String(spec.who)}`);
  }
}

/** A grant's duration is explicit and must be one the primitives accept. */
function validateGrantDuration(where: string, op: string, duration: unknown): void {
  if (typeof duration !== "string" || !GRANT_DURATIONS.has(duration)) {
    throw new UnsupportedRule(SCHEMA_RULE, `${where}: ${op} duration ${String(duration)} is not supported (untilEndOfTurn | untilEndOfCombat | whileOnBoard)`);
  }
}

function validateTargetShape(where: string, raw: unknown): TargetSpec {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`${where}.target: expected a TargetSpec or an implicit target`);
  }
  const target = raw as TargetSpec;
  if (target.implicit !== undefined) {
    if (typeof target.implicit !== "string" || !IMPLICIT_KINDS.has(target.implicit)) {
      throw new UnsupportedRule(SCHEMA_RULE, `${where}.target: unknown implicit target "${String(target.implicit)}"`);
    }
    if (target.implicit === "allUnitsAtBattlefield") {
      // Duel: Battlefield index 0 or 1 only (440.2 vocabulary). No default, no "any"/"all" forms.
      if (target.battlefieldIndex !== 0 && target.battlefieldIndex !== 1) {
        throw new UnsupportedRule(SCHEMA_RULE, `${where}.target: allUnitsAtBattlefield needs battlefieldIndex 0 or 1, got ${String(target.battlefieldIndex)}`);
      }
    } else if (target.battlefieldIndex !== undefined) {
      throw new UnsupportedRule(SCHEMA_RULE, `${where}.target: battlefieldIndex is only valid with allUnitsAtBattlefield, not "${target.implicit}"`);
    }
    return target;
  }
  if (typeof target.isValid !== "function" || typeof target.countMin !== "number" || typeof target.countMax !== "number") {
    throw new Error(`${where}.target: a chosen target needs isValid, countMin and countMax`);
  }
  return target;
}

type TargetKindOfOp = "chosen" | "implicit" | "none";

function validateCondition(where: string, raw: unknown, targetKind: TargetKindOfOp): void {
  if (raw === undefined) return;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`${where}.when: expected a condition object`);
  }
  const cond = raw as Record<string, unknown>;
  const kind = cond.kind;
  if (typeof kind !== "string" || !own(CONDITION_KEYS, kind)) {
    throw new UnsupportedRule(SCHEMA_RULE, `${where}.when: unknown condition "${String(kind)}"`);
  }
  const allowed = CONDITION_KEYS[kind as ConditionSpec["kind"]];
  for (const key of Object.keys(cond)) {
    if (!allowed.includes(key)) {
      throw new UnsupportedRule(SCHEMA_RULE, `${where}.when: unknown key "${key}" for condition "${kind}"`);
    }
  }
  if (kind === "controlsUnit" && cond.who !== "self" && cond.who !== "opponent") {
    throw new Error(`${where}.when: controlsUnit.who must be "self" or "opponent"`);
  }
  if (kind === "atBattlefield" || kind === "hasTag") {
    if (cond.subject !== "target") throw new Error(`${where}.when: subject must be "target"`);
    if (targetKind !== "chosen") {
      const why = targetKind === "implicit" ? "a group (implicit) target" : "no chosen target";
      throw new UnsupportedRule(SCHEMA_RULE, `${where}.when: "${kind}" reads a single chosen target, but this op has ${why}`);
    }
  }
  if (kind === "empowered" || kind === "notEmpowered") {
    // Empowered is read from the source object, never from a chosen target.
    if (cond.subject !== "self") throw new Error(`${where}.when: subject must be "self"`);
  }
  if (kind === "hasTag" && (typeof cond.tag !== "string" || cond.tag.length === 0)) {
    throw new Error(`${where}.when: hasTag.tag must be a non-empty string`);
  }
}

/**
 * Validate a declared effect list for one owner. Returns the CHOSEN target groups
 * (0 or 1). Throws `UnsupportedRule` for shapes the layer does not express and a
 * plain `Error` for malformed values. Nothing is evaluated here.
 */
export function validateEffectSpecs(owner: string, specs: unknown, site: EffectSite): TargetSpec[] {
  // An empty list on a card is a vanilla body (e.g. Soulspinner: no printed effect).
  // A Triggered / Activated ability with no ops would be a silent no-op: refused.
  if (!Array.isArray(specs) || (specs.length === 0 && site !== "card")) {
    throw new Error(`${owner}: effects must be a non-empty array`);
  }
  const groups: TargetSpec[] = [];
  for (const [index, raw] of (specs as unknown[]).entries()) {
    const where = `${owner}.effects[${index}]`;
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error(`${where}: expected an op object`);
    }
    const spec = raw as Record<string, unknown>;
    const op = spec.op;
    if (typeof op !== "string") throw new Error(`${where}: missing string "op"`);
    const deferred = DEFERRED_OPS.get(op);
    if (deferred !== undefined) throw new UnsupportedRule(SCHEMA_RULE, `${where}: ${deferred}`);
    if (!own(OP_KEYS, op)) throw new UnsupportedRule(SCHEMA_RULE, `${where}: unknown op "${op}"`);
    const allowedKeys = OP_KEYS[op as EffectOp];
    for (const key of Object.keys(spec)) {
      if (allowedKeys.includes(key)) continue;
      const pending = DEFERRED_KEYS.get(key);
      throw new UnsupportedRule(
        SCHEMA_RULE,
        pending !== undefined
          ? `${where}: key "${key}" — ${pending}`
          : `${where}: unknown key "${key}" for op "${op}"`,
      );
    }

    let targetKind: TargetKindOfOp = "none";
    if (TARGETED_OPS.has(op)) {
      const target = validateTargetShape(where, spec.target);
      if (target.implicit !== undefined) {
        targetKind = "implicit";
        if (CHOSEN_UNIT_ONLY_OPS.has(op)) {
          throw new UnsupportedRule(SCHEMA_RULE, `${where}: ${op} takes one chosen Board Unit; an implicit group is pending design`);
        }
        if (op === "dealDamage") {
          throw new UnsupportedRule(SCHEMA_RULE, `${where}: dealDamage takes one chosen target; use dealDamageEach for a group (715.1)`);
        }
        if (op === "kill") {
          throw new UnsupportedRule(SCHEMA_RULE, `${where}: kill takes one chosen Unit; an implicit kill group is pending design`);
        }
        if (op === "move" && !(site === "triggered" && target.implicit === "self" && spec.destination === "eventLocation")) {
          throw new UnsupportedRule(SCHEMA_RULE, `${where}: move takes one chosen Unit; an implicit move group is pending design`);
        }
        // 715.1 "to each …": `self` is a one-member group, which is plain dealDamage with an
        // implicit target. Refused so the group op has exactly one meaning.
        if (op === "dealDamageEach" && target.implicit === "self") {
          throw new UnsupportedRule(SCHEMA_RULE, `${where}: dealDamageEach needs a group (allFriendlyUnits / allEnemyUnits / allUnitsAtBattlefield); "self" is a single unit — use dealDamage`);
        }
        // The Battlefield group is introduced for the group-damage op only; other ops keep
        // their existing selector set until they are individually designed.
        if (op !== "dealDamageEach" && target.implicit === "allUnitsAtBattlefield") {
          throw new UnsupportedRule(SCHEMA_RULE, `${where}: allUnitsAtBattlefield is only supported by dealDamageEach, not "${op}"`);
        }
      } else {
        targetKind = "chosen";
        // 715.1: the group form reads its members from state; a chosen target is plain
        // dealDamage, so accepting it here would be a second way to say the same thing.
        if (op === "dealDamageEach") {
          throw new UnsupportedRule(SCHEMA_RULE, `${where}: dealDamageEach needs an implicit group target (allFriendlyUnits / allEnemyUnits), not a chosen target; use dealDamage for a chosen target`);
        }
        // 403.2 / 355.9: a Triggered / Activated ability's chosen targets arrive on
        // the Chain item (`ability.targets` → finalizeTrigger / activateAbility).
        // Triggered: any count range "up to N" / "N" (countMax ≥ 1, 0 ≤ countMin ≤ countMax),
        // enforced by the trigger path (355.13 / 403.4). Activated: still exactly one
        // target — ActivatedTargetGroup carries no count, so a count range is refused.
        if (site !== "card" && !isValidChoiceRange(target)) {
          throw new UnsupportedRule(
            "355.13",
            `${where}: a chosen target range must satisfy 0 <= countMin <= countMax and countMax >= 1, got ${String(target.countMin)}..${String(target.countMax)}`,
          );
        }
        if (op === "swapLocations" && (target as TriggerTargetSpec).differentLocationFromSource !== true) {
          throw new UnsupportedRule("446.3", `${where}: swapLocations needs a target declared differentLocationFromSource: true`);
        }
        if (target.sourceZones !== undefined && target.sourceZones.some((zone) => zone !== "board")) {
          // 355.10.a / 108.2: banish and returnToHand may name a card in YOUR Trash. The pool is
          // exactly ["trash"] (no mixed Board+Trash pool, no "allTrashes"); every other op stays Board-only.
          const pureTrash = target.sourceZones.length === 1 && target.sourceZones[0] === "trash";
          if (!(pureTrash && (op === "banish" || op === "returnToHand"))) {
            throw new UnsupportedRule(
              SCHEMA_RULE,
              `${where}: declarative ops act on Board targets only (banish / returnToHand also accept sourceZones ["trash"]); a candidate pool of ${JSON.stringify(target.sourceZones)} is refused for "${op}"`,
            );
          }
        }
        if (!groups.includes(target)) groups.push(target);
      }
    }

    validateCondition(where, spec.when, targetKind);

    switch (op) {
      case "addEnergy":
        validateGainWho(where, spec);
        positiveInteger(where, spec.amount, "amount");
        break;
      case "addXp":
        validateGainWho(where, spec);
        positiveInteger(where, spec.amount, "amount");
        break;
      case "addPower":
        validateGainWho(where, spec);
        positiveInteger(where, spec.amount, "amount");
        if (typeof spec.domain !== "string" || !POWER_DOMAINS.has(spec.domain)) {
          throw new UnsupportedRule("166", `${where}: addPower domain ${String(spec.domain)} is not one of ${[...POWER_DOMAINS].join("/")}`);
        }
        break;
      case "grantKeyword":
        if (typeof spec.keyword !== "string" || spec.keyword.trim().length === 0) {
          throw new Error(`${where}: grantKeyword "keyword" must be a non-empty string`);
        }
        validateGrantDuration(where, op, spec.duration);
        break;
      case "grantShield":
      case "grantDeflect":
        positiveInteger(where, spec.amount, "amount");
        validateGrantDuration(where, op, spec.duration);
        break;
      case "grantEnemyChoiceImmunity":
        validateGrantDuration(where, op, spec.duration);
        break;
      case "modifyDeflect":
        if (!Number.isInteger(spec.amount) || spec.amount === 0) {
          throw new Error(`${where}: modifyDeflect "amount" must be a non-zero integer, got ${String(spec.amount)}`);
        }
        validateGrantDuration(where, op, spec.duration);
        break;
      case "takeGearUntilSourceLeaves":
        if (site === "card" || (spec.attachEquipment !== undefined && spec.attachEquipment !== true) || (spec.target as TargetSpec).implicit) {
          throw new UnsupportedRule("188", `${where}: source-bound control requires a Board source and chosen gear`);
        }
        break;
      case "swapLocations":
        if (site === "card") throw new UnsupportedRule("446.3", `${where}: swapLocations needs a Board Unit source`);
        if (spec.mayTakeEquipment !== undefined && (spec.mayTakeEquipment !== true || index !== specs.length - 1 || (spec.target as TargetSpec).countMax !== 1)) {
          throw new UnsupportedRule("355.10", `${where}: optional equipment transfer must end the instructions and name one partner`);
        }
        break;
      case "dealDamage":
      case "dealDamageEach":
        positiveInteger(where, spec.amount, "amount");
        break;
      case "draw":
        positiveInteger(where, spec.count, "count");
        // Absent `who` keeps the pre-existing controller-only meaning.
        if (spec.who !== undefined && spec.who !== "self" && spec.who !== "opponent") {
          throw new Error(`${where}: draw "who" must be "self" or "opponent"`);
        }
        break;
      case "banishTopUntilNextEnding":
        break;
      case "burn":
        positiveInteger(where, spec.count, "count");
        if (site === "activated" || (spec.subject !== "Unit" && spec.subject !== "Spell" && spec.subject !== "Gear") ||
            typeof spec.reflexiveAbilityIndex !== "number" || !Number.isSafeInteger(spec.reflexiveAbilityIndex) || spec.reflexiveAbilityIndex < 0) {
          throw new Error(`${where}: linked burn requires a card or trigger, a main-deck subject type and a reflexive ability index`);
        }
        break;
      case "activateUnitScoreEffectsHere":
        if (site !== "triggered" || (spec.kind !== "held" && spec.kind !== "conquered")) throw new Error(`${where}: expected a triggered Hold or Conquer activation`);
        break;
      case "gainPoints":
        positiveInteger(where, spec.amount, "amount");
        if (spec.who !== "self" && spec.who !== "opponent") throw new Error(`${where}: expected self or opponent`);
        break;
      case "modifyMight":
        if (!(site === "triggered" && spec.amount === "burnedCardMight") && (!Number.isInteger(spec.amount) || spec.amount === 0)) {
          throw new Error(`${where}: modifyMight "amount" must be a non-zero integer, got ${String(spec.amount)}`);
        }
        if (spec.duration !== "untilEndOfTurn") {
          throw new UnsupportedRule(SCHEMA_RULE, `${where}: modifyMight duration ${String(spec.duration)} is not supported (only "untilEndOfTurn")`);
        }
        break;
      case "discard":
        if (spec.who !== "self" && spec.who !== "opponent") {
          throw new Error(`${where}: discard "who" must be "self" or "opponent"`);
        }
        // core-20261009: 423.1.a — the controller chooses each card one pick at a time (1..MAX).
        const discardCount: unknown = spec.count;
        if (typeof discardCount !== "number" || !Number.isInteger(discardCount) || discardCount < 1 || discardCount > MAX_DECLARATIVE_DISCARD) {
          throw new UnsupportedRule("422.4", `${where}: declarative discard supports 1..${MAX_DECLARATIVE_DISCARD} cards, got ${String(discardCount)}; pending design`);
        }
        if (site === "activated") {
          throw new UnsupportedRule("423.1", `${where}: the Activated-ability resolve has no discard pause/resume path; use a hand-written resolve`);
        }
        // The resumed pass re-runs the whole list from the top (timing.ts resume);
        // only op 0 is made idempotent by `discardAnswered`, so discard must be op 0.
        if (index !== 0) {
          throw new UnsupportedRule("158.1", `${where}: discard must be the first op (the resumed pass would repeat earlier ops)`);
        }
        break;
      case "move":
        if (site === "triggered" && spec.destination === "eventLocation") break;
        // 355.4: a Move's Destination is Base or an existing Battlefield (duel: index 0 or 1).
        if (spec.destination !== "base" && spec.destination !== 0 && spec.destination !== 1 && !(site === "activated" && spec.destination === "exhaustedUnitLocation")) {
          throw new UnsupportedRule("355.4", `${where}: move destination ${String(spec.destination)} is not "base" or battlefield 0/1`);
        }
        break;
      case "createToken":
        if (spec.viaPlay !== undefined && spec.viaPlay !== true) throw new Error(`${where}: viaPlay must be true`);
        if (typeof spec.specId !== "string" || spec.specId.length === 0) {
          throw new Error(`${where}: createToken "specId" must be a non-empty string`);
        }
        // D: the token registry is tokens.ts::TOKEN_CREATION_SPECS (specId → body + variant).
        // Refuse an id outside the table at declaration time, before any state is touched.
        if (!Object.hasOwn(TOKEN_CREATION_SPECS, spec.specId)) {
          throw new UnsupportedRule("439", `${where}: createToken specId "${spec.specId}" is not in TOKEN_CREATION_SPECS`);
        }
        // 440.2: a token enters Base or an existing Battlefield (duel: index 0 or 1).
        if (spec.location !== "base" && spec.location !== 0 && spec.location !== 1) {
          throw new UnsupportedRule("440.2", `${where}: createToken location ${String(spec.location)} is not "base" or battlefield 0/1`);
        }
        if (spec.owner !== undefined && spec.owner !== "self" && spec.owner !== "opponent") {
          throw new Error(`${where}: createToken "owner" must be "self" or "opponent"`);
        }
        if (spec.count !== undefined && (!Number.isInteger(spec.count) || (spec.count as number) < 1 || (spec.count as number) > MAX_TOKEN_COUNT)) {
          throw new UnsupportedRule("440.1", `${where}: createToken count ${String(spec.count)} must be an integer 1..${MAX_TOKEN_COUNT}`);
        }
        break;
      default:
        break;
    }
  }
  if (groups.length > 1) {
    throw new UnsupportedRule(
      "355.9",
      `${owner}: one effect list supports one chosen target group, got ${groups.length} (multi-group is pending design)`,
    );
  }
  return groups;
}

// ─── Interpreter ─────────────────────────────────────────────

/** Log prefix = the printed card name (matches the hand-written resolves' log lines). */
function logLabel(entityId: string): string {
  return getCardDefinition(entityId)?.name ?? entityId;
}

function opponentOf(playerId: PlayerId): PlayerId {
  return (playerId === 0 ? 1 : 0) as PlayerId;
}

/** Every Unit physically on the Board (Base or Battlefield), either player's. */
function boardUnits(state: GameState): CardInstance[] {
  const units: CardInstance[] = [];
  for (const player of state.players) {
    for (const card of player.base) if (isUnitInstance(card)) units.push(card);
  }
  for (const battlefield of state.battlefields) units.push(...battlefield.units);
  return units;
}

function evaluateCondition(
  state: GameState,
  condition: ConditionSpec | undefined,
  controllerId: PlayerId,
  chosenId: string | undefined,
  sourceId: string,
): boolean {
  if (condition === undefined) return true;
  switch (condition.kind) {
    case "always":
      return true;
    case "controlsUnit": {
      const who = condition.who === "self" ? controllerId : opponentOf(controllerId);
      return boardUnits(state).some((unit) => unit.controllerId === who);
    }
    case "atBattlefield": {
      if (chosenId === undefined) return false;
      const unit = findUnit(state, chosenId);
      return unit !== undefined && unit.zone === "battlefield";
    }
    case "hasTag": {
      if (chosenId === undefined) return false;
      const unit = findUnit(state, chosenId);
      return unit !== undefined && effectiveTagsOf(unit, state).includes(condition.tag);
    }
    // 443.2 / 442.1.a.1: the live Board status of the source (false off the Board).
    case "empowered":
      return isEmpowered(state, sourceId);
    case "notEmpowered":
      return !isEmpowered(state, sourceId);
    default:
      throw new UnsupportedCard(SCHEMA_RULE, `unknown condition ${JSON.stringify(condition)}`);
  }
}

/** A chosen group's count range: 0 ≤ countMin ≤ countMax, countMax ≥ 1 (355.13 "up to N" = countMin 0). */
export function isValidChoiceRange(target: TargetSpec): boolean {
  return Number.isInteger(target.countMin) && Number.isInteger(target.countMax)
    && target.countMin >= 0 && target.countMax >= 1 && target.countMin <= target.countMax;
}

/** The TargetSpec an op reads its target from, if it has one. */
function targetOf(spec: EffectSpec): TargetSpec | undefined {
  return TARGETED_OPS.has(spec.op) ? (spec as { target: TargetSpec }).target : undefined;
}

function implicitIds(
  state: GameState,
  target: TargetSpec,
  item: ChainItem,
): string[] {
  const kind = target.implicit!;
  if (kind === "self") {
    const self = item.itemType === "triggeredAbility" || item.itemType === "activatedAbility"
      ? resolveBoardObject(state, item.instanceId, item.triggerSourceObjectKey ?? item.activatedSourceObjectKey)
      : findUnit(state, item.instanceId);
    return self && isUnitInstance(self) ? [self.instanceId] : [];
  }
  if (kind === "allUnitsAtBattlefield") {
    // Re-checked at resolution: a hand-built / mutated spec or a state without that
    // Battlefield is an explicit failure, never an empty group (no silent success).
    const index = target.battlefieldIndex;
    if (index !== 0 && index !== 1) {
      throw new UnsupportedRule(SCHEMA_RULE, `allUnitsAtBattlefield: invalid battlefieldIndex ${String(index)}`);
    }
    const battlefield = state.battlefields[index];
    if (battlefield === undefined) {
      throw new UnsupportedRule(SCHEMA_RULE, `allUnitsAtBattlefield: Battlefield ${index} does not exist in this game`);
    }
    // Both controllers' Units there; read live (a Unit that left is simply not a member).
    return battlefield.units.map((unit) => unit.instanceId);
  }
  const owner = kind === "allFriendlyUnits" ? item.controllerId : opponentOf(item.controllerId);
  return boardUnits(state).filter((unit) => unit.controllerId === owner).map((unit) => unit.instanceId);
}

/**
 * The card a banish / returnToHand moves. Board spec (default): a Board card, as before.
 * `sourceZones: ["trash"]` spec (355.10.a / 108.2): ONLY a card in the controller's own Trash;
 * a Board / Hand / Deck card is refused explicitly, never moved. A chosen target that left
 * the pool was already skipped by resolveChosenOp (359.3.e.5) via `isValid`.
 */
function cardForZoneMove(ctx: ResolveContext, spec: EffectSpec, targetId: string, verb: "banish" | "return"): CardInstance {
  const { state, item } = ctx;
  const sourceZones = targetOf(spec)?.sourceZones;
  if (sourceZones !== undefined && sourceZones.length === 1 && sourceZones[0] === "trash") {
    const card = state.players[item.controllerId].trash.find((c) => c.instanceId === targetId);
    if (card === undefined) {
      throw new UnsupportedCard(item.entityId, `${verb} target ${targetId} is not in the controller's Trash (sourceZones ["trash"])`);
    }
    return card;
  }
  const card = findBoardCard(state, targetId);
  if (card === undefined) {
    throw new UnsupportedCard(item.entityId, `${verb} target ${targetId} is not on the Board (declarative ${verb} is Board-only)`);
  }
  return card;
}

/** Apply one targeted op to one already-legal object. */
function requireBoardUnit(ctx: ResolveContext, targetId: string, op: string): CardInstance {
  const card = findBoardCard(ctx.state, targetId);
  if (card === undefined || !isUnitInstance(card)) {
    throw new UnsupportedCard(ctx.item.entityId, `${op} target ${targetId} is not a Board Unit (declarative ${op} is Unit-only)`);
  }
  return card;
}

function exhaustTargets(ctx: ResolveContext, ids: readonly string[], label: string): void {
  const targets = ids.map(id => requireBoardUnit(ctx, id, "exhaust"));
  const changed = new Set(markExhausted(ctx.state, targets, ctx.item.controllerId));
  for (const card of targets) {
    ctx.log(`${label}: ${changed.has(card) ? "exhausted" : "already exhausted (no-op)"} ${card.instanceId} (416.2)`);
  }
}

function applyTargetedOp(ctx: ResolveContext, spec: EffectSpec, targetId: string, label: string): void {
  const { state, item } = ctx;
  const rulesEntityId = chainItemRulesEntityId(item);
  const sourceInstanceId = item.instanceId;
  switch (spec.op) {
    case "dealDamage":
      dealDamage(state, {
        sourceObjectId: item.instanceId,
        sourceType: item.itemType === "activatedAbility" || item.itemType === "triggeredAbility" ? "ability" : "spell",
        responsiblePlayerId: item.controllerId,
        targetUnitId: targetId,
        baseAmount: spec.amount,
        damageProperties: {},
        originatingEffectId: item.entityId,
      });
      ctx.log(`${label}: ${spec.amount} to ${targetId} (418.6)`);
      return;
    case "ready": {
      let changed: boolean;
      if (spec.target.cardTypes?.includes("Rune") && state.players.some(player => player.runeBoard.some(rune => rune.instanceId === targetId))) {
        changed = readyRuneById(state, targetId);
      } else if (spec.target.cardTypes?.includes("Gear") && isFaceUpGear(findBoardCard(state, targetId))) {
        changed = readyGear(state, targetId);
      } else {
        changed = readyUnit(state, targetId);
      }
      ctx.log(`${label}: ${changed ? "readied" : "no-op"} ${targetId} (416.1)`);
      return;
    }
    case "buff": {
      const gained = buffUnit(state, targetId, { playerId: item.controllerId, instanceId: item.instanceId });
      ctx.log(`${label}: ${gained ? "buffed" : "already buffed"} ${targetId} (427.1.b)`);
      return;
    }
    case "stun": {
      // 424.1: only a Board Unit is stunned through this op; a Gear is refused as UnsupportedCard
      // (stunUnit would throw a bare Error). A target that left the Board was skipped (359.3.e.5).
      const card = findBoardCard(state, targetId);
      if (card === undefined || !isUnitInstance(card)) {
        throw new UnsupportedCard(item.entityId, `stun target ${targetId} is not a Board Unit (declarative stun is Unit-only)`);
      }
      // 423.1.a.1: already Stunned → stunUnit returns false, no event, no retrigger.
      const newly = stunUnit(state, targetId, { playerId: item.controllerId, instanceId: item.instanceId });
      ctx.log(`${label}: ${newly ? "stunned" : "re-stunned (no-op)"} ${targetId} (424.1)`);
      return;
    }
    case "banish": {
      const card = cardForZoneMove(ctx, spec, targetId, "banish");
      moveCardToZone(state, card, "banishment");
      ctx.log(`${label}: ${targetId} (428.1)`);
      return;
    }
    case "kill": {
      // 466: only a Unit dies through this op. A chosen target that is no longer on the
      // Board was already skipped by resolveChosenOp (359.3.e.5); a non-Unit is refused here.
      const card = findBoardCard(state, targetId);
      if (card === undefined || !isUnitInstance(card)) {
        throw new UnsupportedCard(item.entityId, `kill target ${targetId} is not a Board Unit (declarative kill is Unit-only)`);
      }
      const outcome = killBoardCard(state, card, "effect-kill", card.ownerId);
      ctx.log(`${label}: ${targetId} ${outcome} (466)`);
      return;
    }
    case "takeGearUntilSourceLeaves": {
      const source = findBoardCard(state, item.instanceId);
      const gear = findBoardCard(state, targetId);
      if (!source || !isFaceUpGear(gear) || gear.controllerId === item.controllerId) return;
      takeGearUntilSourceLeaves(state, source, gear, item.controllerId, item.chainItemId);
      if (spec.attachEquipment && isEquipmentGear(gear) && isUnitInstance(source) && !isUnitInstance(gear)) {
        attachCardToUnit(state, gear, source, item.controllerId);
        armGearCopyChoice(state, gear.controllerId, gear, source);
      }
      return;
    }
    case "returnToHand": {
      const card = cardForZoneMove(ctx, spec, targetId, "return");
      moveCardToZone(state, card, "hand");
      ctx.log(`${label}: ${targetId} to owner's hand (056.2)`);
      return;
    }
    case "heal": {
      // 143.3.b.1: removes all marked damage. A Gear / non-Board target is refused, never healed.
      const card = findBoardCard(state, targetId);
      if (card === undefined || !isUnitInstance(card)) {
        throw new UnsupportedCard(item.entityId, `heal target ${targetId} is not a Board Unit (declarative heal is Unit-only)`);
      }
      healEffect(state, targetId);
      ctx.log(`${label}: healed ${targetId} (143.3.b.1)`);
      return;
    }
    case "grantKeyword": {
      requireBoardUnit(ctx, targetId, "grantKeyword");
      grantKeyword(state, targetId, spec.keyword, spec.duration, rulesEntityId, sourceInstanceId);
      ctx.log(`${label}: ${targetId} gains [${spec.keyword.trim()}] ${spec.duration} (815.2)`);
      return;
    }
    case "grantShield":
      requireBoardUnit(ctx, targetId, "grantShield");
      grantShield(state, targetId, spec.amount, spec.duration, rulesEntityId, sourceInstanceId);
      ctx.log(`${label}: ${targetId} gains Shield ${spec.amount} ${spec.duration} (814.2)`);
      return;
    case "grantEnemyChoiceImmunity":
      grantEnemyChoiceImmunity(requireBoardUnit(ctx, targetId, spec.op), spec.duration, rulesEntityId, sourceInstanceId);
      ctx.log(`${label}: ${targetId} gains enemy choice immunity ${spec.duration} (355.9)`);
      return;
    case "grantDeflect":
      requireBoardUnit(ctx, targetId, "grantDeflect");
      grantDeflect(state, targetId, spec.amount, spec.duration, rulesEntityId, sourceInstanceId);
      ctx.log(`${label}: ${targetId} gains Deflect ${spec.amount} ${spec.duration} (809.2)`);
      return;
    case "modifyDeflect":
      requireBoardUnit(ctx, targetId, "modifyDeflect");
      modifyDeflect(state, targetId, spec.amount, spec.duration, rulesEntityId, sourceInstanceId);
      ctx.log(`${label}: ${targetId} Deflect ${spec.amount > 0 ? "+" : ""}${spec.amount} ${spec.duration} (809.2)`);
      return;
    case "modifyMight": {
      const amount = spec.amount === "burnedCardMight" ? item.burnedCard?.might : spec.amount;
      if (amount == null) return;
      modifyMight(state, targetId, amount, spec.duration, rulesEntityId, sourceInstanceId);
      ctx.log(`${label}: ${targetId} might ${amount > 0 ? "+" : ""}${amount} until end of turn (143.2.c)`);
      return;
    }
    default:
      throw new UnsupportedCard(item.entityId, `op has no targeted handler`);
  }
}

/** The chosen ids on the Chain item, validated against the group's count range and distinctness. */
function chosenIdsOf(ctx: ResolveContext, target: TargetSpec): string[] {
  const { item } = ctx;
  const ids: unknown = item.targetInstanceIds;
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string")) {
    throw new UnsupportedCard(item.entityId, `chosen targets must be an array of instance ids`);
  }
  const chosen = ids as string[];
  if (chosen.length < target.countMin || chosen.length > target.countMax) {
    throw new UnsupportedCard(item.entityId, `chosen target count ${chosen.length} is outside ${target.countMin}..${target.countMax}`);
  }
  const named = chosen.filter(id => !isMistargeted(id));
  if (new Set(named).size !== named.length) {
    throw new UnsupportedCard(item.entityId, `chosen targets must be distinct (355.9)`);
  }
  return chosen;
}

function canResolveChosenTarget({ state, item, log }: ResolveContext, id: string): boolean {
  if (isMistargeted(id)) return false;
  if (isImmuneToChooser(state, id, item.controllerId) || targetRestrictionViolation(state, item.targetRestrictions, id)) {
    log(`illegal-target-at-resolution:${item.entityId} instruction ignored for ${id} (359.3.e.5)`);
    return false;
  }
  return true;
}

function moveTargets(ctx: ResolveContext, spec: Extract<EffectSpec, { op: "move" }>, ids: string[], label: string): void {
  const { state, item } = ctx;
  const bound = spec.destination === "exhaustedUnitLocation" || spec.destination === "eventLocation";
  const destination = bound ? item.moveDestination : spec.destination;
  if (spec.destination === "eventLocation" && destination === undefined) return;
  if (destination !== "base" && !isBattlefieldIndex(state, destination)) throw new UnsupportedRule("355.4", `Invalid move destination ${destination}`);
  const moves = ids.flatMap(id => {
    const subject = findBoardCard(state, id);
    if (!subject || !isUnitInstance(subject)) throw new UnsupportedCard(item.entityId, `move target ${id} is not a Board Unit`);
    if (effectMoveProhibited(state, subject, item.controllerId)) return [];
    if ((subject.battlefieldIndex ?? "base") !== destination) return [{ subject, destination }];
    if (!bound) throw new UnsupportedCard(item.entityId, `move target ${id} is already at ${destination} (355.4.a)`);
    return [];
  });
  if (!payEffectMoveTaxes(state, item.controllerId, moves)) return;
  for (const { subject } of moves) {
    relocateMoveSubject(state, subject, destination, "effectMove", item.controllerId);
    ctx.log(`${label}: ${subject.instanceId} -> ${String(destination)} (355.4)`);
  }
}

/**
 * Execute one chosen-target op over the Chain item's target list, in list order
 * (355.9 / 359.3.e.5). Each id is re-checked at resolution with the SAME
 * predicate and the SAME chosen set it was declared with (the ids before it), so
 * the declaration and the resolution re-check cannot disagree. A target that is
 * no longer legal (or whose condition fails) is skipped with a log line; the
 * others still resolve. A malformed list (non-array / count outside the group's
 * range / duplicates) was refused at declaration, so it is an explicit failure here.
 */
function resolveChosenOp(ctx: ResolveContext, spec: EffectSpec, target: TargetSpec, label: string): void {
  const { state, item } = ctx;
  const controllerId = item.controllerId;
  const chosen = chosenIdsOf(ctx, target);
  const groupedIds: string[] = [];
  for (const [index, id] of chosen.entries()) {
    if (!canResolveChosenTarget(ctx, id)) continue;
    const declaredBefore = chosen.slice(0, index);
    if (!evaluateCondition(state, spec.when, controllerId, id, item.instanceId)) {
      ctx.log(`${label}: condition not met for ${id} — skipped`);
      continue;
    }
    if (!target.isValid(state, id, declaredBefore, controllerId)) {
      ctx.log(`${label}: target mistargeted — instruction ignored for ${id} (359.3.e.5)`);
      continue;
    }
    if (spec.op === "exhaust" || spec.op === "move") groupedIds.push(id);
    else applyTargetedOp(ctx, spec, id, label);
  }
  if (spec.op === "exhaust") exhaustTargets(ctx, groupedIds, label);
  if (spec.op === "move") moveTargets(ctx, spec, groupedIds, label);
}

/**
 * 446.3 swap (Tideturner shape): the SOURCE Unit exchanges Locations with each chosen Unit.
 * A partner still on the Board is re-checked with `isValid` like any chosen op (359.3.e.5).
 * A partner that LEFT the Board is a partial swap, not a skip: the source still moves to the
 * partner's Location frozen at finalization (446.3), and the partner does not move. A partner
 * with no finalization snapshot is an explicit failure, never a silent no-op.
 */
function resolveSwapOp(ctx: ResolveContext, spec: Extract<EffectSpec, { op: "swapLocations" }>, target: TargetSpec, label: string): void {
  const { state, item } = ctx;
  const controllerId = item.controllerId;
  const chosen = chosenIdsOf(ctx, target);
  if (chosen.length === 0) {
    ctx.log(`${label}: no unit chosen — nothing to swap`);
    return;
  }
  const snapshots = item.targetLocationSnapshots;
  const sourceSnapshot = snapshots?.find(snapshot => snapshot.instanceId === item.instanceId);
  const source = moveParticipant(state, item.instanceId, sourceSnapshot);
  if (!sourceSnapshot && !isUnitInstance(source)) return;
  for (const [index, id] of chosen.entries()) {
    if (!canResolveChosenTarget(ctx, id)) continue;
    if (!evaluateCondition(state, spec.when, controllerId, id, item.instanceId)) continue;
    const partnerSnapshot = snapshots?.find(snapshot => snapshot.instanceId === id);
    const partner = moveParticipant(state, id, partnerSnapshot);
    if (partner && !target.isValid(state, id, chosen.slice(0, index), controllerId)) continue;
    if (!partner && !partnerSnapshot) {
      throw new UnsupportedCard(item.entityId, `swap partner ${id} is not on the Board and has no finalization Location snapshot (446.3)`);
    }
    swapUnitLocations(state, controllerId, item.instanceId, id, partnerSnapshot?.origin, sourceSnapshot ? snapshots : undefined);
    if (source && partner && spec.mayTakeEquipment && attachedGearOf(state, partner).some(isEquipmentGear)) {
      state.pendingSequentialChoice = { kind: "transferEquipment", playerId: controllerId, chainItemId: item.chainItemId,
        remaining: [], equipmentBearers: { from: id, to: item.instanceId } };
    }
    ctx.log(partner ? `${label}: swapped locations with ${id} (446.3)` : `${label}: partial swap to the partner's snapshot Location (446.3)`);
  }
}

/**
 * Execute one declarative op against the live state.
 *
 * A chosen target is re-checked for legality at resolution (359.3.e.5) and skipped
 * with a log line when it is no longer legal. An implicit target is resolved from
 * state at resolution time. Every mutation goes through an existing primitive.
 */
export function resolveEffectSpec(ctx: ResolveContext, spec: EffectSpec): void {
  const { state, item } = ctx;
  const controllerId = item.controllerId;
  const label = logLabel(item.entityId);
  const target = targetOf(spec);

  if (target !== undefined && target.implicit === undefined) {
    if (spec.op === "swapLocations") resolveSwapOp(ctx, spec, target, label);
    else resolveChosenOp(ctx, spec, target, label);
    return;
  }

  if (!evaluateCondition(state, spec.when, controllerId, undefined, item.instanceId)) {
    ctx.log(`${label}: condition not met — skipped`);
    return;
  }

  switch (spec.op) {
    case "burn": {
      item.linkedBurnCount = (item.linkedBurnCount ?? 0) + 1;
      const events: BurnedCardEvent[] = [];
      burnCards(state, controllerId, spec.count, ctx.rng, { id: `${item.chainItemId}/burn/${item.linkedBurnCount}`, events });
      if (state.isGameOver) return;
      for (const event of events) {
        if (event.cardType === spec.subject) createReflexiveTrigger(ctx, spec.reflexiveAbilityIndex, [], event);
      }
      return;
    }
    case "discard": {
      // Resumed pass: the player already chose and the card moved (423.1.a); continue
      // with the remaining ops.
      if (item.discardAnswered === true) return;
      const discarder = spec.who === "self" ? controllerId : opponentOf(controllerId);
      if (beginDiscard(state, item.chainItemId, discarder, spec.count)) {
        ctx.log(`${label}: player ${discarder} must discard ${spec.count} (423.1.a)`);
        throw new DiscardPauseSignal();
      }
      // 422.4: an empty hand ignores the instruction; resolution continues.
      ctx.log(`${label}: player ${discarder} has no cards in hand — discard ignored (422.4)`);
      return;
    }
    case "discardHand":
      discardHandEffect(state, item.chainItemId, controllerId);
      return;
    case "killSource": {
      const source = findBoardCard(state, item.instanceId);
      if (source?.cardType === "Gear") killGear(state, source);
      else if (source && isUnitInstance(source)) killBoardCard(state, source, "effect-kill", controllerId);
      return;
    }
    case "gainPoints":
      gainPoints(state, spec.who === "opponent" ? opponentOf(controllerId) : controllerId, spec.amount);
      return;
    case "banishTopUntilNextEnding": {
      const card = state.players[controllerId].mainDeck.at(-1);
      if (card) {
        moveCardToZone(state, card, "banishment", { banishSource: item.entityId });
        card.banishmentPermission = { controllerId, sourceInstanceId: item.instanceId };
      }
      return;
    }
    case "activateUnitScoreEffectsHere":
      if (item.triggerEventBattlefieldIndex === undefined) throw new Error(`${label}: missing trigger battlefield`);
      activateUnitScoreEffectsHere(state, item.triggerEventBattlefieldIndex, spec.kind);
      return;
    case "draw": {
      // 431: one primitive for both players — Burn Out, trash recycling, the point
      // awarded to the drawing player's opponent and the game-end check all live there.
      const drawer = spec.who === "opponent" ? opponentOf(controllerId) : controllerId;
      drawCards(state, drawer, spec.count, ctx.rng);
      ctx.log(`${label}: player ${drawer} draws ${spec.count} (431)`);
      return;
    }
    case "addEnergy": {
      const gainer = spec.who === "opponent" ? opponentOf(controllerId) : controllerId;
      addEnergyEffect(state, gainer, spec.amount);
      ctx.log(`${label}: player ${gainer} gains ${spec.amount} Energy (166)`);
      return;
    }
    case "addPower": {
      const gainer = spec.who === "opponent" ? opponentOf(controllerId) : controllerId;
      addPowerEffect(state, gainer, spec.domain, spec.amount);
      ctx.log(`${label}: player ${gainer} gains ${spec.amount} ${spec.domain} Power (166)`);
      return;
    }
    case "addXp": {
      const gainer = spec.who === "opponent" ? opponentOf(controllerId) : controllerId;
      addXpEffect(state, gainer, spec.amount);
      ctx.log(`${label}: player ${gainer} gains ${spec.amount} XP (730)`);
      return;
    }
    case "createToken": {
      // 182/183: the token's controller and owner are the chosen player.
      const recipient = spec.owner === "opponent" ? opponentOf(controllerId) : controllerId;
      const count = spec.count ?? 1;
      const options = { specId: spec.specId, controllerId: recipient, location: spec.location };
      // count 1 keeps the pre-existing single-token path byte-identical; count > 1 is one
      // atomic batch with consecutive deterministic ids (a rejected batch leaves no token).
      if (spec.viaPlay) playTokens(state, { ...options, count });
      else if (count === 1) createToken(state, options);
      else createTokens(state, { ...options, count });
      ctx.log(`${label}: ${count}x ${spec.specId} for player ${recipient} at ${String(spec.location)} (440.1/440.2)`);
      return;
    }
    default:
      break;
  }

  if (target === undefined) {
    throw new UnsupportedCard(item.entityId, `unknown op ${JSON.stringify((spec as { op: unknown }).op)}`);
  }

  // Implicit group (target.implicit !== undefined): resolved from state.
  const ids = implicitIds(state, target, item);
  if (ids.length === 0) {
    ctx.log(`${label}: no ${target.implicit}${target.battlefieldIndex === undefined ? "" : ` ${target.battlefieldIndex}`} unit — nothing to do`);
    return;
  }
  if (spec.op === "dealDamageEach") {
    // 715.1: ONE group call, not a per-target loop — that is what gives the deals a
    // shared dealGroupId and the fixed settlement order on every replay.
    const dealt = dealDamageEach(state, ids, {
      sourceObjectId: item.instanceId,
      sourceType: item.itemType === "activatedAbility" || item.itemType === "triggeredAbility" ? "ability" : "spell",
      responsiblePlayerId: item.controllerId,
      baseAmount: spec.amount,
      damageProperties: {},
      originatingEffectId: item.entityId,
    });
    ctx.log(`${label}: ${spec.amount} to each of ${dealt.length} unit(s) (715.1)`);
    return;
  }
  if (spec.op === "exhaust") exhaustTargets(ctx, ids, label);
  else if (spec.op === "move") moveTargets(ctx, spec, ids, label);
  else for (const id of ids) applyTargetedOp(ctx, spec, id, label);
}

/** Execute a declared effect list top to bottom (158.1 / 383.2.b). */
export function resolveEffectSpecs(ctx: ResolveContext, specs: readonly EffectSpec[]): void {
  for (const spec of specs) resolveEffectSpec(ctx, spec);
}

// ─── Generated resolves ──────────────────────────────────────

/**
 * Every `resolve` this module generates, keyed to the frozen effect list it
 * interprets. Registration uses membership here to tell a declared-effects owner's
 * own resolve from a hand-written one, and the bound list to tell that resolve
 * still belongs to the owner's `effects` (a generated resolve carried over to
 * DIFFERENT effects would run one list while definitionHash describes another).
 */
const declarativeResolves = new WeakMap<object, readonly EffectSpec[]>();

/** True when `resolve` was generated from a declared effect list. */
export function isDeclarativeResolve(resolve: unknown): boolean {
  return typeof resolve === "function" && declarativeResolves.has(resolve);
}

/** The frozen effect list a generated `resolve` interprets; undefined for any other function. */
function declarativeEffectsOf(resolve: unknown): readonly EffectSpec[] | undefined {
  return typeof resolve === "function" ? declarativeResolves.get(resolve) : undefined;
}

/** Same length and the very same spec objects, in order. */
function sameEffectElements(a: readonly EffectSpec[], b: readonly EffectSpec[]): boolean {
  return a.length === b.length && a.every((spec, i) => spec === b[i]);
}

function cardResolve(frozen: readonly EffectSpec[]): (ctx: ResolveContext) => void {
  const resolve = (ctx: ResolveContext) => resolveEffectSpecs(ctx, frozen);
  declarativeResolves.set(resolve, frozen);
  return resolve;
}

/** Resolve for a Triggered Ability built from `effects` (same ResolveContext as a hand-written one). */
function triggeredResolve(frozen: readonly EffectSpec[]): (ctx: ResolveContext) => void {
  return cardResolve(frozen);
}

/**
 * Resolve for an Activated Ability built from `effects`. The activated context
 * carries no ChainItem, so the item is rebuilt from the activation's own facts.
 */
function activatedResolve(entityId: string, frozen: readonly EffectSpec[]): (ctx: ActivatedAbilityContext) => void {
  const resolve = (ctx: ActivatedAbilityContext) => {
    const item = ctx.state.chain.find(entry => entry.chainItemId === ctx.chainItemId) ?? {
      chainItemId: ctx.chainItemId ?? "",
      ...((ctx.chainItemId !== undefined || ctx.sourceObjectKey !== undefined) && {
        itemType: "activatedAbility", activatedSourceObjectKey: ctx.sourceObjectKey,
      }),
      instanceId: ctx.instanceId,
      entityId,
      controllerId: ctx.playerId,
      // 403.2: targets chosen at activation travel on the activated context.
      targetInstanceIds: [...(ctx.targetInstanceIds ?? [])],
    } as unknown as ChainItem;
    resolveEffectSpecs({ state: ctx.state, item, rng: ctx.rng, log: ctx.log }, frozen);
  };
  declarativeResolves.set(resolve, frozen);
  return resolve;
}

// ─── Registration-time checks ────────────────────────────────

/**
 * Card-level check, run at registration. `effects` and a hand-written `resolve`
 * are mutually exclusive; the `targets` list must be exactly the chosen group
 * (same object) or empty when no op chooses.
 */
export function assertCardEffects(def: CardDefinition): void {
  if (def.modes !== undefined && def.modes.some((mode) => mode.effects !== undefined)) {
    assertModalCardEffects(def);
    return;
  }
  if (def.effects === undefined) return;
  if (def.resolve === undefined || !isDeclarativeResolve(def.resolve)) {
    throw new Error(
      `registerCard: ${def.entityId} declares effects with a hand-written resolve — effects and resolve are mutually exclusive; build the card with declarativeCard`,
    );
  }
  const groups = validateEffectSpecs(def.entityId, def.effects, "card");
  const declared = def.targets;
  const consistent =
    groups.length === 0
      ? declared.length === 0
      : declared.length === 1 && declared[0] === groups[0];
  if (!consistent) {
    throw new Error(
      `declarativeCard(${def.entityId}): def.targets must be exactly the effect target group (same TargetSpec object)`,
    );
  }
}

/**
 * 403.2 modal Spell. Each declared list uses the interpreter's own resolve.
 * A sibling mode may supply a handler. All ids are unique, at least two modes, no
 * card-level `effects` (the chosen mode IS the effect list, `withSpellMode`), and
 * each mode's `targets` exactly its single chosen group (a count range is allowed).
 * Modes needing a pause (discard) are refused (pending design).
 */
function assertModalCardEffects(def: CardDefinition): void {
  const modes = def.modes!;
  const where = def.entityId;
  if (def.effects !== undefined) {
    throw new Error(`registerCard: ${where} declares card-level effects AND declarative modes — mutually exclusive (the chosen mode is the effect)`);
  }
  if (modes.length < 2) {
    throw new Error(`registerCard: ${where}: a choose-one needs at least 2 modes, got ${modes.length} (403.2)`);
  }
  const seen = new Set<string>();
  for (const [index, mode] of modes.entries()) {
    const at = `${where}.modes[${index}]`;
    if (typeof mode.id !== "string" || mode.id.length === 0) throw new Error(`${at}: mode id must be a non-empty string`);
    if (seen.has(mode.id)) throw new Error(`${at}: duplicate mode id "${mode.id}" (403.2)`);
    seen.add(mode.id);
    const bound = declarativeEffectsOf(mode.resolve);
    if (mode.effects === undefined && bound === undefined && typeof mode.resolve === "function") continue;
    if (!bound || !mode.effects || !sameEffectElements(bound, mode.effects)) {
      throw new Error(`registerCard: ${at} ("${mode.id}") must pair its effects with their generated resolve`);
    }
    const effectsWhere = `${where}.modes["${mode.id}"]`;
    if (mode.effects.some((spec) => (spec as { op?: unknown }).op === "discard")) {
      throw new UnsupportedRule("403.2", `${effectsWhere}: a mode that needs a choice pause (discard) is not supported; pending design`);
    }
    const groups = validateEffectSpecs(effectsWhere, mode.effects, "card");
    const group = groups[0];
    // 355.13 / 355.9: a mode's single chosen group may be a count range ("N" / "up to N"); the
    // range is enforced by validateAction (355.8) and re-checked per id at resolution (chosenIdsOf).
    if (group !== undefined && !isValidChoiceRange(group)) {
      throw new UnsupportedRule("355.13", `${effectsWhere}: a chosen target range must satisfy 0 <= countMin <= countMax and countMax >= 1, got ${String(group.countMin)}..${String(group.countMax)}`);
    }
    const consistent = group === undefined ? mode.targets.length === 0 : mode.targets.length === 1 && mode.targets[0] === group;
    if (!consistent) {
      throw new Error(`declarativeModalCard(${where}): mode "${mode.id}" targets must be exactly its effect target group (same TargetSpec object)`);
    }
  }
}

/** Fields a declared Triggered Ability may not combine with `effects`. */
const TRIGGERED_INCOMPATIBLE: readonly (keyof TriggeredAbilityDefinition)[] = [
  "modes", "availableModes", "modeOncePerTurn", "requiresBattlefieldChoice", "handChoice", "targetsAtDeath",
];

/**
 * Triggered-ability check, run at registration. Returns the ability with its
 * `resolve` generated from `effects` (or the ability unchanged when it declares no
 * `effects`).
 *
 * Like the card level (`assertCardEffects`), `effects` may coexist with a `resolve`
 * only when that resolve is engine-generated AND bound to element-for-element the
 * same `effects`; the ability is then returned as is (idempotent — no second
 * wrapper). A hand-written resolve, or a generated one bound to different effects,
 * is refused.
 */
export function materializeTriggeredEffects(
  entityId: string,
  index: number,
  ability: TriggeredAbilityDefinition,
): TriggeredAbilityDefinition {
  if (ability.effects === undefined) {
    if (ability.resolve === undefined) {
      throw new Error(`registerCard: ${entityId}.triggeredAbilities[${index}] declares neither resolve nor effects`);
    }
    return ability;
  }
  const where = `${entityId}.triggeredAbilities[${index}]`;
  let alreadyGenerated = false;
  if (ability.resolve !== undefined) {
    const bound = declarativeEffectsOf(ability.resolve);
    if (bound === undefined) {
      throw new Error(
        `registerCard: ${where} declares effects with a hand-written resolve — effects and resolve are mutually exclusive`,
      );
    }
    if (!sameEffectElements(bound, ability.effects)) {
      throw new Error(
        `registerCard: ${where} carries a generated resolve bound to different effects than its own \`effects\` — the resolve must be regenerated, not reused`,
      );
    }
    alreadyGenerated = true;
  }
  for (const key of TRIGGERED_INCOMPATIBLE) {
    if (ability[key] !== undefined) {
      throw new UnsupportedRule("403.2", `${where}: "${String(key)}" cannot be combined with declarative effects (pending design)`);
    }
  }
  if (ability.addsResources === true) {
    throw new UnsupportedRule("430.2", `${where}: a declarative effect list cannot be an Add (430.2 immediate path is hand-written only)`);
  }
  const groups = validateEffectSpecs(where, ability.effects, "triggered");
  if (ability.requiresMoveDestination && ability.effects.some(effect => effect.op === "move" && effect.destination === "eventLocation")) {
    throw new UnsupportedRule("355.4", `${where}: a move destination cannot be both event-bound and player-chosen`);
  }
  if (ability.when !== "reflexive" && ability.effects.some(effect => effect.op === "modifyMight" && effect.amount === "burnedCardMight")) {
    throw new Error(`${where}: burnedCardMight requires a reflexive burn trigger`);
  }
  // The chosen group (if any) IS the ability's target list: same object, so the
  // trigger path (enumeration / finalizeTrigger validation) and the interpreter's
  // resolution re-check (359.3.e.5) read one legality predicate.
  const declared = ability.targets ?? [];
  const consistent = groups.length === 0 ? declared.length === 0 : declared.length === 1 && declared[0] === groups[0];
  if (!consistent) {
    throw new UnsupportedRule(
      "403.2",
      `${where}: ability.targets must be exactly the effect target group (same TargetSpec object) — or empty when no op chooses`,
    );
  }
  if (alreadyGenerated) return ability;
  return { ...ability, resolve: triggeredResolve(Object.freeze([...ability.effects])) };
}

/** Fields an Activated Ability may not combine with `effects`. */
const ACTIVATED_INCOMPATIBLE: readonly (keyof ActivatedAbilitySpec)[] = ["choosePlayer", "xCost"];

/**
 * Activated-ability check, run at registration. Returns the spec with its
 * `resolve` generated from `effects`.
 */
export function materializeActivatedEffects(
  entityId: string,
  index: number,
  ability: ActivatedAbilitySpec,
): ActivatedAbilitySpec {
  if (ability.effects === undefined) {
    if (ability.resolve === undefined) {
      throw new Error(`registerActivatedAbilities: ${entityId}[${index}] declares neither resolve nor effects`);
    }
    return ability;
  }
  const where = `${entityId}[${index}]`;
  if (ability.resolve !== undefined) {
    throw new Error(`registerActivatedAbilities: ${where} declares both effects and resolve — mutually exclusive`);
  }
  for (const key of ACTIVATED_INCOMPATIBLE) {
    if (ability[key] !== undefined) {
      throw new UnsupportedRule("377.3", `${where}: "${String(key)}" cannot be combined with declarative effects (pending design)`);
    }
  }
  const groups = validateEffectSpecs(where, ability.effects, "activated");
  if (ability.effects.some(effect => effect.op === "move" && effect.destination === "exhaustedUnitLocation") &&
      (!ability.costExhaustUnit || ability.resolvesImmediately || ability.requiresMoveDestination || ability.targets?.length !== 1)) {
    throw new UnsupportedRule("355.4", `${where}: a cost-derived destination needs a unit payer and a single effect target`);
  }
  if (ability.effects.some(effect => effect.op === "swapLocations") &&
      (ability.resolvesImmediately || ability.targets?.[0]?.kind !== "unit" || !ability.targets[0].differentLocationFromSource)) {
    throw new UnsupportedRule("355.4", `${where}: an activated swap needs a Unit at a different location and a Chain item`);
  }
  // An Activated Ability's `targets` are ActivatedTargetGroup (activation-time
  // legality, 355.9); the effect's TargetSpec re-checks at resolution (359.3.e.5).
  // Both must exist together, be a single group, and declare the SAME count range
  // (355.13; an absent group count is exactly one).
  const declared = ability.targets ?? [];
  if (groups.length === 0 ? declared.length !== 0 : declared.length !== 1) {
    throw new UnsupportedRule(
      "403.2",
      `${where}: ability.targets must declare exactly one group iff an effect op chooses a target (got ${declared.length} group(s) for ${groups.length} chosen effect group(s))`,
    );
  }
  if (groups.length === 1) {
    const spec = groups[0]!;
    const g = declared[0]!;
    const gMin = g.countMin ?? 1;
    const gMax = g.countMax ?? 1;
    if (gMin !== spec.countMin || gMax !== spec.countMax) {
      throw new UnsupportedRule(
        "355.13",
        `${where}: ability.targets count ${gMin}..${gMax} must equal the effect target's count ${spec.countMin}..${spec.countMax}`,
      );
    }
  }
  return { ...ability, resolve: activatedResolve(entityId, Object.freeze([...ability.effects])) };
}

// ─── Card builder ────────────────────────────────────────────

/**
 * Build a CardDefinition whose `resolve` is the shared interpreter over `effects`,
 * and whose `effects` field carries the declaration (part of definitionHash, so a
 * changed effect is a changed execution binding). The generated resolve is the
 * same closure as before, so already-converted cards keep their definitionHash.
 *
 * Refused at call time (module load, fail-fast): every declaration error listed in
 * `validateEffectSpecs`, and a `def.targets` list that is not exactly the chosen
 * group.
 */
export function declarativeCard(
  def: Omit<CardDefinition, "resolve" | "effects">,
  effects: readonly EffectSpec[],
): CardDefinition {
  const frozen = Object.freeze([...effects]);
  const resolve = cardResolve(frozen);
  const card: CardDefinition = { ...def, effects: frozen, resolve };
  assertCardEffects(card);
  return card;
}

/** One declared mode of a choose-one Spell: its id (`playCard.chosenMode`) and its effect list. */
export interface DeclarativeMode {
  readonly id: string;
  readonly effects: readonly EffectSpec[];
}

/**
 * Build a 403.2 choose-one Spell from declared modes. Reuses `CardDefinition.modes`
 * (no second mode state): each mode gets `targets` = its chosen group and `resolve`
 * = the shared interpreter over its effects; the player picks one via
 * `playCard.chosenMode`, `withSpellMode` swaps that mode in, so ONLY the chosen
 * mode's list runs. The card-level `resolve` is never dispatched (a play without a
 * mode is refused by `spellModeError`); calling it throws.
 */
export function declarativeModalCard(
  def: Omit<CardDefinition, "resolve" | "effects" | "modes" | "targets">,
  modes: readonly (DeclarativeMode | (CardMode & { effects?: never }))[],
): CardDefinition {
  const built = modes.map((mode): CardMode => {
    if (mode.effects === undefined) return mode;
    const frozen = Object.freeze([...mode.effects]);
    // validateEffectSpecs here only to derive the target group; assertCardEffects re-validates.
    const group = validateEffectSpecs(`${def.entityId}.modes["${mode.id}"]`, frozen, "card")[0];
    return { id: mode.id, targets: group === undefined ? [] : [group], resolve: cardResolve(frozen), effects: frozen };
  });
  const card: CardDefinition = {
    ...def,
    targets: [],
    modes: Object.freeze(built),
    resolve: () => {
      throw new UnsupportedCard(def.entityId, "a choose-one spell resolves through its chosen mode (403.2); no mode was dispatched");
    },
  };
  assertCardEffects(card);
  return card;
}

// ─── Registration hooks ──────────────────────────────────────

// Install the declaration checks used by carddefs.ts / activated.ts (see effect-hooks.ts).
installEffectDeclarationHooks({ assertCardEffects, materializeTriggeredEffects, materializeActivatedEffects });
