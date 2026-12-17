/**
 * Spec v2 — skeleton for a single declarative card spec that carries more than one
 * effect list.
 *
 * card with several independent structures (a triggered ability, a static aura,
 * an activated ability, a sequenced "then" instruction, a base cost) cannot be
 * expressed as one list without inventing ordering rules. Spec v2 is the container
 * for those structures.
 *
 * P0-A SCOPE — this module is a CONTRACT SKELETON, not an execution path:
 *  - it declares the SHAPE of every structure (fields + what each one means in
 *    rules terms) and a `validate()` prototype per structure;
 *  - `effects` is validated by the EXISTING v1 validator (`validateEffectSpecs`,
 *    card-effects-spec.ts) — the v1 rules are reused, not re-derived;
 *  - nothing here registers a card, compiles an IR, or is read by the engine.
 *    Wiring a structure into execution is a separate, explicitly authorised step.
 *
 * Failure is explicit (project rule 2): an unknown section field, a missing
 * required field, a malformed value, a duplicate spec id or a shape this skeleton
 * does not yet model is REPORTED as a structured error. `validateSpecV2` never
 * throws to its caller; the v1 validator's throws are caught and converted.
 *
 * `renderSpecV2` is equally explicit about coverage: only `effects` and
 * `sequence` are rendered. Every other section renders a `not rendered` marker
 * with its declared count. A spec with content is never rendered as if that
 * content were shown.
 *
 * ruleBasis prefixes: everything newly declared here is `core-20261009:` (the
 * than given a number.
 */
import { hasEffectiveType, isUnitInstance } from "./unit-type.js";
import { cardTagsOf } from "./card-tags.js";
import {
  validateEffectSpecs,
  type EffectSite,
  type EffectSpec,
} from "./card-effects-spec.js";
import { UnsupportedCard, UnsupportedRule, effectiveMight } from "./effects.js";
import { trashSelector } from "./trash-target-selector.js";
import { isValidTriggerSubject, type CostSpec, type TargetSpec, type TriggeredAbilityDefinition } from "./carddefs.js";
import type { GameState, PlayerId, CardInstance } from "./types.js";

// ─── Errors ──────────────────────────────────────────────────

/**
 * One structured validation error. `path` is the dotted/indexed location inside
 * the spec ("sequence[0].steps[1].effects[0]"), so a caller can point at the exact
 * field without parsing prose.
 */
export interface SpecV2Error {
  readonly code: SpecV2ErrorCode;
  readonly path: string;
  readonly message: string;
}

export type SpecV2ErrorCode =
  /** The spec itself is not an object (or a section is not the expected container). */
  | "TOP_LEVEL_SHAPE"
  /** A required field is absent (or present with an unusable value). */
  | "MISSING_REQUIRED"
  /** A field this skeleton does not define. Refused, never ignored. */
  | "UNKNOWN_FIELD"
  /** A known field carries a value outside its declared domain. */
  | "INVALID_VALUE"
  /** A shape this skeleton does not model yet (v1 validator / depth cap / rule gap). */
  | "UNSUPPORTED_SHAPE"
  /** Two structures share one `id`. */
  | "DUPLICATE_ID";

function err(code: SpecV2ErrorCode, path: string, message: string): SpecV2Error {
  return { code, path, message };
}

export interface SpecV2ValidationResult {
  readonly ok: boolean;
  readonly errors: readonly SpecV2Error[];
}

// ─── Shared field types ──────────────────────────────────────

/**
 * The scope a static (continuous) ability reads (317.2: continuous effects apply
 * while their source is on the Board). Resolved from the live Board on every read.
 *  - `self`                   the source permanent only;
 *  - `friendlyUnits`          every Board Unit its controller controls (source included
 *                             when it is a Unit — "your units");
 *  - `enemyUnits`             every Board Unit an opponent controls;
 *  - `allUnitsAtBattlefield`  every Unit (either player) at the SOURCE's own Battlefield
 *                             ("units here"); empty while the source is in the Base.
 * `allFriendlyUnits` / `allEnemyUnits` are the P0-A names, kept as exact aliases.
 */
export type StaticScope =
  | "self"
  | "friendlyUnits"
  | "enemyUnits"
  | "allUnitsAtBattlefield"
  | "allFriendlyUnits"
  | "allEnemyUnits";

/**
 * Optional gate on a static ability, read live from the SOURCE's controller
 * (no stored activation state; 652.2.c). `amount` is the inclusive threshold.
 *  - minControllerXp     824.1.c   "[Level N]" — controller has N or more XP
 *  - minControllerRunes            controller has N or more runes on the Rune Board
 *  - minControllerPoints           controller has N or more points
 */
export interface StaticCondition {
  readonly kind: "minControllerXp" | "minControllerRunes" | "minControllerPoints";
  readonly amount: number;
}

/** A base cost component of an Activated ability (204.1 / 356 energy / 143.3 Exhaust). */
export type CostKindV2 = "energy" | "power" | "xp" | "exhaust" | "spendBuff";

// ─── Target Selector (P0-E) ──────────────────────────────────

/**
 * P0-E — JSON-serializable target selector for chosen targets (355.7).
 *
 * Problem: TargetSpec requires `isValid` function; JSON cannot express that.
 * Solution: define a restricted vocabulary of target selection patterns that
 * CAN be materialized into isValid + description + countMin/countMax.
 *
 * This is NOT a replacement for hand-written TargetSpec (complex predicates
 * remain manual). It solves the 46/47 unresolved-op bottleneck: cards that
 * "choose a unit", "choose an enemy unit", "choose a unit with 3 or less Might"
 * can now be expressed in JSON and materialized at validation time.
 *
 * ruleBasis: core-20261009:355.7 (target selection), 355.9 (legality).
 */
export interface TargetSelectorV2 {
  /** What is being chosen. Required. */
  readonly kind: TargetSelectorKind;
  /** Who controls the valid targets. Optional, defaults to "any". */
  readonly controller?: "self" | "opponent" | "any";
  /** Maximum effective Might (≤), read live via effectiveMight. Units only. Optional. */
  readonly maxMight?: number;
  /** Minimum effective Might (≥), read live via effectiveMight. Units only. Optional. */
  readonly minMight?: number;
  /**
   * Card type restriction. For `chosenUnit` / `chosenUnitAtBattlefield` it must be
   * "Unit" and for `chosenGear` "Gear" (redundant but allowed); it narrows
   * `chosenAnyBoardCard`. For a Trash selector it is "Unit", "Gear" or "Spell"
   * (Spell is refused for every board kind). Optional.
   */
  readonly cardType?: TargetSelectorCardType;
  /** Exclude the source card itself. Optional, defaults to false. */
  readonly excludeSource?: boolean;
  /** Tag restriction (Unit must have this tag). Optional. */
  readonly tag?: string;
  /** Minimum count (355.8). Optional, defaults to 1; 0 expresses "up to N" (355.13). */
  readonly countMin?: number;
  /** Maximum count. Optional, defaults to 1. */
  readonly countMax?: number;
}

/**
 * What is being chosen. The four board kinds keep their board semantics unchanged.
 * `chosenOwnTrashCard` requires controller "self". `chosenTrashCard` also permits
 * "any" (the default) for the printed plural "trashes".
 */
export type TargetSelectorKind =
  | "chosenUnit"
  | "chosenGear"
  | "chosenAnyBoardCard"
  | "chosenUnitAtBattlefield"
  | "chosenOwnTrashCard"
  | "chosenTrashCard";

export type TargetSelectorCardType = "Unit" | "Gear" | "Spell";

const BOARD_TARGET_SELECTOR_KINDS: readonly TargetSelectorKind[] = [
  "chosenUnit", "chosenGear", "chosenAnyBoardCard", "chosenUnitAtBattlefield",
];

const TARGET_SELECTOR_KEYS = [
  "kind", "controller", "maxMight", "minMight", "cardType", "excludeSource", "tag", "countMin", "countMax",
] as const;

function materializeTrashSelector(selector: TargetSelectorV2): TargetSpec {
  const rule = "core-20261009:108.2";
  if (selector.kind === "chosenOwnTrashCard" && selector.controller !== "self") {
    throw new UnsupportedRule(rule, `chosenOwnTrashCard requires controller "self" (got ${JSON.stringify(selector.controller ?? null)})`);
  }
  if (selector.controller !== undefined && selector.controller !== "self" && selector.controller !== "any") {
    throw new UnsupportedRule(rule, "trash controller must be self or any");
  }
  if (selector.maxMight !== undefined || selector.minMight !== undefined || selector.excludeSource !== undefined) {
    throw new UnsupportedRule(rule, "board-only filters cannot be used on Trash cards");
  }
  const { cardType, tag } = selector;
  const own = selector.controller === "self";
  const singular = selector.countMax === undefined || selector.countMax === 1;
  const subject = [singular && "a", tag, cardType, singular ? "card" : "cards"].filter(Boolean).join(" ");
  return trashSelector({
    scope: own ? "friendly" : "any",
    description: `${subject} from ${own ? "your trash" : "trashes"}`,
    ...(cardType !== undefined ? { cardTypes: [cardType] } : {}),
    ...(tag !== undefined ? { tags: [tag] } : {}),
    countMin: selector.countMin,
    countMax: selector.countMax,
  }).spell;
}

/** Board lookup for selector legality: Base row (Units + Gear) and Battlefield unit lists. */
function findBoardCardForSelector(state: GameState, instanceId: string): CardInstance | undefined {
  for (const player of state.players) {
    const inBase = player.base.find((c: CardInstance) => c.instanceId === instanceId);
    if (inBase) return inBase;
  }
  for (const bf of state.battlefields ?? []) {
    const inBf = bf.units.find((c: CardInstance) => c.instanceId === instanceId);
    if (inBf) return inBf;
  }
  return undefined;
}

/**
 * Materialize a JSON target selector into a TargetSpec (P0-E).
 *
 * Generates the `isValid` function, description, and count constraints from the
 * declarative selector. Trash kinds delegate to the shared Trash selector.
 *
 * @param selector - validated TargetSelectorV2
 * @param sourceInstanceId - the card instance producing the effect (for excludeSource)
 * @returns TargetSpec suitable for CardDefinition.targets or effect ops
 */
export function materializeTargetSelector(
  selector: TargetSelectorV2,
  sourceInstanceId: string = "",
): TargetSpec {
  if (selector.kind === "chosenOwnTrashCard" || selector.kind === "chosenTrashCard") return materializeTrashSelector(selector);
  const { kind, controller = "any", maxMight, minMight, excludeSource = false, tag, countMin = 1, countMax = 1 } = selector;

  // Build description from filters
  const parts: string[] = [];
  if (controller === "self") parts.push("friendly");
  if (controller === "opponent") parts.push("enemy");

  switch (kind) {
    case "chosenUnit":
      parts.push("unit");
      break;
    case "chosenGear":
      parts.push("gear");
      break;
    case "chosenAnyBoardCard":
      parts.push("card");
      break;
    case "chosenUnitAtBattlefield":
      parts.push("unit at a battlefield");
      break;
    default:
      throw new UnsupportedRule("core-20261009:355.7", `TargetSelectorV2: kind "${kind}" is not implemented`);
  }

  if (selector.cardType !== undefined) parts.push(`(${selector.cardType})`);
  if (maxMight !== undefined) parts.push(`with ${maxMight} or less Might`);
  if (minMight !== undefined) parts.push(`with ${minMight} or more Might`);
  if (tag !== undefined) parts.push(`(${tag})`);
  if (excludeSource) parts.push("(not self)");

  const description = parts.join(" ");

  // Build isValid predicate
  // core-20261009:355.9 — target legality
  const isValid = (state: GameState, instanceId: string, chosen: string[], controllerId: PlayerId): boolean => {
    // excludeSource: cannot target the source card itself
    if (excludeSource && instanceId === sourceInstanceId) return false;

    // Find the card on the Board: both players' Base row (Units AND Gear, gear.ts
    // location model) plus every Battlefield's unit list. Legends are not
    // Permanents (175) and are never a chosen Board target.
    const card = findBoardCardForSelector(state, instanceId);
    if (!card) return false;

    // controller filter: core-20261009:355.9.a — controller restriction
    if (controller === "self" && card.controllerId !== controllerId) return false;
    if (controller === "opponent" && card.controllerId === controllerId) return false;

    // kind-specific filters
    switch (kind) {
      case "chosenUnit": {
        // Accept units in base or battlefield zones
        if (card.zone !== "base" && card.zone !== "battlefield") return false;
        break;
      }
      case "chosenGear": {
        // Accept gear in base or battlefield zones
        if (card.zone !== "base" && card.zone !== "battlefield") return false;
        break;
      }
      case "chosenAnyBoardCard": {
        // Accept any card in base or battlefield zones
        if (card.zone !== "base" && card.zone !== "battlefield") return false;
        break;
      }
      case "chosenUnitAtBattlefield": {
        // Must be a Unit at a battlefield (has battlefieldIndex)
        if (card.zone !== "battlefield") return false;
        if (card.battlefieldIndex === undefined) return false;
        break;
      }
      default:
        return false;
    }

    // cardType: kind fixes the type (Unit / Gear); `cardType` narrows chosenAnyBoardCard.
    // A face-down card is not a Unit (811.1.c.1).
    const requiredType =
      kind === "chosenGear" ? "Gear"
        : kind === "chosenAnyBoardCard" ? selector.cardType
          : "Unit";
    if (requiredType !== undefined && !hasEffectiveType(card, requiredType)) return false;
    if (isUnitInstance(card) && card.hidden === true) return false;

    // maxMight / minMight: the CURRENT effective Might (143.2.c, 435.1.d), read live
    // through the single authoritative computation. Only Units have Might.
    if (maxMight !== undefined || minMight !== undefined) {
      if (!isUnitInstance(card)) return false;
      const might = effectiveMight(state, card);
      if (maxMight !== undefined && might > maxMight) return false;
      if (minMight !== undefined && might < minMight) return false;
    }

    if (tag !== undefined && !cardTagsOf(card, state).includes(tag)) return false;

    return true;
  };

  return {
    description,
    countMin,
    countMax,
    isValid,
  };
}

// ─── Structure: TriggerSpecV2 ────────────────────────────────

/**
 * A Triggered ability inside a spec.
 *
 * Rules semantics (one line): the ability's Condition is recognisable by "when"
 * + a game action/event or "at" + a point in time (383.1); when `event` fires and
 * the source may trigger, `effects` runs as the Chain item's resolution.
 *
 * `event` is a NAME from the trigger engine's vocabulary (triggers.ts /
 * carddefs.ts `TriggeredAbilityDefinition.when`). The spec layer does not own that
 * vocabulary — it only requires a non-empty name; the engine refuses an unknown
 * event when the ability is registered.
 */
export interface TriggerSpecV2 {
  /** Stable spec-local id, referenced by `sequence` / `activation`. Optional. */
  readonly id?: string;
  /** 383.1 — the event shape this ability conditions on. Required. */
  readonly event: string;
  readonly subject?: TriggeredAbilityDefinition["subject"];
  /** What resolves. Required, non-empty. Validated as a `triggered` effect list. */
  readonly effects: readonly EffectSpec[];
  /** 403.2 — "you may": the controller may decline. Absent = mandatory. */
  readonly optional?: boolean;
  /** 383.2.a — "The Nth time I … in a turn". With `event`, N ≥ 1. */
  readonly nthTimeThisTurn?: number;
  /**
   * 808.1 — printed [Deathknell] keyword marker. The only accepted value is
   * "deathknell", and only with `event: "died"`. Never inferred from `event`:
   * an ordinary `died` trigger without it is NOT a Deathknell.
   */
  readonly keyword?: "deathknell";
}

const TRIGGER_KEYS = ["id", "event", "subject", "effects", "optional", "nthTimeThisTurn", "keyword"] as const;

// ─── Structure: StaticSpec ───────────────────────────────────

/**
 * A static (continuous, non-Chain) ability inside a spec.
 *
 * Rules semantics (one line): while the source permanent is on the Board, the
 * named modification applies continuously to `scope` (317.2); its own fields are
 * re-evaluated by the layers, never "applied once".
 */
export interface StaticSpec {
  /** Stable spec-local id. Optional. */
  readonly id?: string;
  /** What the static ability does. Required. */
  readonly kind: StaticKind;
  /** Whom it applies to, resolved from state. Required. */
  readonly scope: StaticScope;
  /** grantKeyword: the keyword granted. Required for `kind: "grantKeyword"`, refused otherwise. */
  readonly keyword?: string;
  /** modifyMight: the signed Might delta. Required for `kind: "modifyMight"`, refused otherwise. */
  readonly amount?: number;
  /** Optional live gate on the source's controller. Absent = always active while on the Board. */
  readonly condition?: StaticCondition;
  /** Printed text this structure came from (audit trace). Optional. */
  readonly description?: string;
}

export type StaticKind = "modifyMight" | "grantKeyword" | "restriction";

const STATIC_KEYS = ["id", "kind", "scope", "keyword", "amount", "condition", "description"] as const;

// ─── Static derivation (E) ───
// Implementation lives in ./static-derive.ts (leaf module so effects.ts /
// permanent-modifier.ts can read it without pulling the spec validator graph).
export {
  staticSpecApplies,
  derivedStaticMightBonus,
  derivedStaticKeywords,
  registerStaticSpecs,
  clearStaticSpecs,
  registeredStaticSpecs,
  hasRegisteredStaticSpecs,
  type StaticSpecLookup,
} from "./static-derive.js";

// ─── Structure: ChoiceSpec ───────────────────────────────────

/**
 * A player decision that pauses resolution.
 *
 * Rules semantics (one line): a choice is a player action taken mid-resolution
 * (403.2 choose-one / target selection); the spec names WHO/WHAT is chosen and
 * how many, and the engine's pause protocol performs the choosing.
 */
export interface ChoiceSpec {
  /** Stable spec-local id. Optional. */
  readonly id?: string;
  /** What is being chosen. Required. */
  readonly kind: ChoiceKindV2;
  /** How many. Required for `chooseFromRevealed` / `chooseDiscard`; absent = 1 elsewhere. */
  readonly count?: number;
  /** chooseOne: the option labels, in printed order. Required (≥ 2) for `chooseOne`. */
  readonly options?: readonly string[];
}

export type ChoiceKindV2 = "chooseOne" | "chooseTarget" | "chooseDiscard" | "chooseFromRevealed";

const CHOICE_KEYS = ["id", "kind", "count", "options"] as const;

// ─── Structure: CostSpecV2 ───────────────────────────────────

/**
 * One component of a base cost.
 *
 * Rules semantics (one line): the resource written before the ":" on an Activated
 * ability is paid when the ability is activated, all-or-nothing (204.1), each
 * component through its own primitive (energy 356, Exhaust 143.3).
 */
export interface CostSpecV2 {
  /** Which resource. Required. */
  readonly kind: CostKindV2;
  /** How much. Required; a positive integer (Exhaust / spendBuff are exactly 1). */
  readonly amount: number;
  /** Power only: one of the six printed Domains. Required for `power`, refused otherwise. */
  readonly domain?: string;
}

const COST_KEYS = ["kind", "amount", "domain"] as const;

// ─── Structure: ReplacementSpec ──────────────────────────────

/**
 * A replacement effect ("… instead").
 *
 * Rules semantics (one line): when `event` would occur, `instead` performs
 * INSTEAD of the original event — the original never happens. The exact rule
 * structure is declared for shape only and NOT executable.
 */
export interface ReplacementSpec {
  /** Stable spec-local id. Optional. */
  readonly id?: string;
  /** The event being replaced. Required, non-empty. */
  readonly event: string;
  /** What happens instead. Required, non-empty. */
  readonly instead: readonly EffectSpec[];
}

const REPLACEMENT_KEYS = ["id", "event", "instead"] as const;

// ─── Structure: ActivationSpec ───────────────────────────────

/**
 * An Activated ability ("[cost]: [effect]").
 *
 * Rules semantics (one line): the controller pays `costs` as one all-or-nothing
 * base cost (204.1) and, on finalize, the Chain item resolves `effects`.
 */
export interface ActivationSpec {
  /** Stable spec-local id. Required — activations are what players act on. */
  readonly id: string;
  /** Base cost components, in printed order. Optional (a free activation). */
  readonly costs?: readonly CostSpecV2[];
  /** What resolves. Required, non-empty. Validated as an `activated` effect list. */
  readonly effects: readonly EffectSpec[];
  /** 317.2 — "Activate only once each turn". Absent = repeatable. */
  readonly oncePerTurn?: boolean;
  /**
   * 431.3 — this activation may be used in the Add-reaction payment window.
   * BOOLEAN, exactly like `ActivatedAbilityDefinition.reactionTag` (activated.ts) and
   * `add-reaction.ts`; absent = not offered there. (Previously typed `string` here —
   * unified to boolean so the spec layer and the engine carry one type.)
   */
  readonly reactionTag?: boolean;
}

const ACTIVATION_KEYS = ["id", "costs", "effects", "oncePerTurn", "reactionTag"] as const;

// ─── Structure: EquipSpec ────────────────────────────────────

/**
 * An Equip ability for Gear cards ("[cost]: Attach this gear to a unit you control.").
 *
 * Rules semantics (one line): the controller pays `costs` (818.1.c.2) and attaches
 * this Gear to the chosen Unit (435.1). This structure connects to the existing
 * equip execution path (actions.ts::equipGear).
 */
export interface EquipSpec {
  /** Stable spec-local id. Optional. */
  readonly id?: string;
  /** Base cost components for the Equip ability. Optional (free equip). */
  readonly costs?: readonly CostSpecV2[];
  /** Target selector for attach destination. Required. */
  readonly target: TargetSelectorV2;
}

const EQUIP_KEYS = ["id", "costs", "target"] as const;

// ─── Structure: SequenceSpec ─────────────────────────────────

/**
 * A sequenced instruction: several steps resolved in printed order.
 *
 * Rules semantics (one line): "A, then B" resolves A fully, then B, in that
 * order (158.1); `repeat` resolves the same steps N times. Sequenced instructions
 * are NOT part of the v1 declarative layer (EFFECT_DESIGN_BACKLOG), which is why
 * they live here as their own structure.
 */
export interface SequenceSpec {
  /** Stable spec-local id. Optional. */
  readonly id?: string;
  /** "then" = once, in order; "repeat" = the steps `times` times. Required. */
  readonly kind: SequenceKindV2;
  /** The steps, in order. Required, non-empty. */
  readonly steps: readonly SequenceStep[];
  /** "repeat" only: how many times, N ≥ 1. Required for `repeat`, refused for `then`. */
  readonly times?: number;
}

export type SequenceKindV2 = "then" | "repeat";

/** One step of a sequence: either a plain effect list or a nested sequence. */
export type SequenceStep =
  | { readonly kind: "effects"; readonly effects: readonly EffectSpec[] }
  | { readonly kind: "nested"; readonly sequence: SequenceSpec };

const SEQUENCE_KEYS = ["id", "kind", "steps", "times"] as const;
const SEQUENCE_STEP_KEYS = ["kind", "effects", "sequence"] as const;

/** Nesting depth cap for `nested` steps (guards a self-referential / typo'd tree). */
export const MAX_SEQUENCE_DEPTH = 8;

// ─── Top-level SpecV2 ────────────────────────────────────────

/**
 * One card's complete declarative spec.
 *
 * `effects` is the v1 card-level list (a vanilla body has it empty). Every other
 * section is optional and independent: each carries its own trigger / static /
 * choice / cost / replacement / activation / sequence content.
 */
export interface SpecV2 {
  /** Printed effects resolved on play (v1 `CardDefinition.effects`). Required. */
  readonly effects: readonly EffectSpec[];
  /** Triggered abilities (383.1). */
  readonly triggers?: readonly TriggerSpecV2[];
  /** Static / continuous abilities (317.2). */
  readonly static?: readonly StaticSpec[];
  /** Player decisions that pause resolution (403.2). */
  readonly choices?: readonly ChoiceSpec[];
  /** Base cost components for the card / its activations (204.1). */
  readonly costs?: readonly CostSpecV2[];
  /** Replacement effects ("… instead"). */
  readonly replacement?: readonly ReplacementSpec[];
  /** Activated abilities. */
  readonly activation?: readonly ActivationSpec[];
  /** Equip abilities for Gear cards (818.1.c.2). */
  readonly equip?: EquipSpec;
  /** Sequenced instructions ("then" / "repeat", 158.1). */
  readonly sequence?: readonly SequenceSpec[];
  /**
   * Keyword names the card prints (e.g. "reaction", "shield"). Declared, not
   * executed: a keyword is resolved by the engine's keyword layer, so it is never
   * an op and never "unresolved". Shape only here; the vocabulary check lives in
   * the spec-gen validator (scripts/spec-gen/validate-output.mjs).
   */
  readonly keywords?: readonly string[];
}

const SPEC_V2_KEYS = [
  "effects", "triggers", "static", "choices", "costs", "replacement", "activation", "equip", "sequence", "keywords",
] as const;

/** Sections in canonical order — the renderer emits them in exactly this order. */
export const SPEC_V2_SECTIONS = SPEC_V2_KEYS;

/** Sections `renderSpecV2` renders faithfully. Everything else is a placeholder. */
export const SPEC_V2_RENDERED_SECTIONS: readonly (keyof SpecV2)[] = Object.freeze(["effects", "sequence"]);

/** Sections `renderSpecV2` explicitly does NOT render yet (declared count only). */
export const SPEC_V2_UNRENDERED_SECTIONS: readonly (keyof SpecV2)[] = Object.freeze([
  "triggers", "static", "choices", "costs", "replacement", "activation", "equip", "keywords",
]);

// ─── Field helpers ───────────────────────────────────────────

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function hasOwn(record: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

function isPositiveInteger(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v > 0;
}

function isNonNegativeInteger(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

/**
 * Refuse every own key not in `allowed`. An unknown field is never ignored: a
 * silently dropped field is a silently dropped rule (project rule 2).
 */
function checkKeys(record: Record<string, unknown>, allowed: readonly string[], path: string, errors: SpecV2Error[]): void {
  for (const key of Object.keys(record)) {
    if (allowed.includes(key)) continue;
    errors.push(err("UNKNOWN_FIELD", `${path}.${key}`, `unknown field "${key}" (allowed: ${allowed.join(", ")})`));
  }
}

/** Refuse an own key whose value is `undefined` (absent and undefined differ). */
function checkNoUndefined(record: Record<string, unknown>, keys: readonly string[], path: string, errors: SpecV2Error[]): void {
  for (const key of keys) {
    if (hasOwn(record, key) && record[key] === undefined) {
      errors.push(err("INVALID_VALUE", `${path}.${key}`, `"${key}" is present but undefined — omit the field instead`));
    }
  }
}

function requireNonEmptyString(record: Record<string, unknown>, key: string, path: string, errors: SpecV2Error[]): void {
  if (!hasOwn(record, key)) {
    errors.push(err("MISSING_REQUIRED", `${path}.${key}`, `required field "${key}" is missing`));
    return;
  }
  if (!isNonEmptyString(record[key])) {
    errors.push(err("INVALID_VALUE", `${path}.${key}`, `"${key}" must be a non-empty string`));
  }
}

function optionalId(record: Record<string, unknown>, path: string, errors: SpecV2Error[]): string | undefined {
  if (!hasOwn(record, "id")) return undefined;
  if (!isNonEmptyString(record.id)) {
    errors.push(err("INVALID_VALUE", `${path}.id`, `"id" must be a non-empty string when present`));
    return undefined;
  }
  return record.id;
}

/** A section's list container: present ⇒ must be an array. Returns the raw items. */
function sectionItems(
  raw: unknown,
  path: string,
  errors: SpecV2Error[],
): readonly unknown[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    errors.push(err("TOP_LEVEL_SHAPE", path, `"${path}" must be an array`));
    return undefined;
  }
  return raw as readonly unknown[];
}

// ─── Effect list validation (delegates to v1) ────────────────

/** Map a v1 throw onto a structured error. The v1 message keeps its index prefix. */
function fromThrown(caught: unknown, path: string): SpecV2Error {
  if (caught instanceof UnsupportedRule) {
    return err("UNSUPPORTED_SHAPE", path, caught.message);
  }
  if (caught instanceof UnsupportedCard) {
    return err("UNSUPPORTED_SHAPE", path, caught.message);
  }
  const message = caught instanceof Error ? caught.message : String(caught);
  return err("INVALID_VALUE", path, message);
}

/**
 * Validate one effect list with the EXISTING v1 validator. Nothing is re-derived
 * here: the list is validated once as a whole (cross-op constraints such as
 * "discard must be the first op" and "one chosen target group"), and each element
 * once on its own so an error can be reported at the exact index.
 *
 * `emptyAllowed` mirrors v1: a card-level list may be empty (vanilla body), a
 * triggered / activated list may not.
 */
function validateEffectList(
  raw: unknown,
  path: string,
  site: EffectSite,
  emptyAllowed: boolean,
  errors: SpecV2Error[],
): void {
  if (!Array.isArray(raw)) {
    errors.push(err("MISSING_REQUIRED", path, `"${path}" must be an array of effect ops`));
    return;
  }
  if (raw.length === 0) {
    if (!emptyAllowed) errors.push(err("MISSING_REQUIRED", path, `"${path}" must not be empty`));
    return;
  }

  let elementErrors = 0;
  for (const [index, item] of raw.entries()) {
    const at = `${path}[${index}]`;
    try {
      validateEffectSpecs(at, [item], site);
    } catch (caught) {
      errors.push(fromThrown(caught, at));
      elementErrors += 1;
    }
  }
  if (elementErrors > 0) return; // a broken element makes the list-level verdict noise

  try {
    validateEffectSpecs(path, raw, site);
  } catch (caught) {
    errors.push(fromThrown(caught, path));
  }
}

// ─── Per-structure validators ────────────────────────────────

/**
 * A structure's `validate()` prototype: it takes the raw value plus the path it
 * sits at, and APPENDS structured errors. It never throws and never mutates input.
 */
export type SpecNodeValidator<T> = (raw: unknown, path: string, errors: SpecV2Error[]) => T | undefined;

export const validateTriggerSpec: SpecNodeValidator<TriggerSpecV2> = (raw, path, errors) => {
  if (!isRecord(raw)) {
    errors.push(err("TOP_LEVEL_SHAPE", path, "a trigger must be an object"));
    return undefined;
  }
  checkKeys(raw, TRIGGER_KEYS, path, errors);
  checkNoUndefined(raw, TRIGGER_KEYS, path, errors);
  optionalId(raw, path, errors);
  requireNonEmptyString(raw, "event", path, errors);
  if (hasOwn(raw, "subject") && !isValidTriggerSubject(raw.event, raw.subject)) {
    errors.push(err("INVALID_VALUE", `${path}.subject`, `subject requires becameExhausted and either self or otherFriendlyUnit`));
  }
  if (!hasOwn(raw, "effects")) {
    errors.push(err("MISSING_REQUIRED", `${path}.effects`, `required field "effects" is missing`));
  } else {
    validateEffectList(raw.effects, `${path}.effects`, "triggered", false, errors);
  }
  if (hasOwn(raw, "optional") && typeof raw.optional !== "boolean") {
    errors.push(err("INVALID_VALUE", `${path}.optional`, `"optional" must be a boolean`));
  }
  if (hasOwn(raw, "nthTimeThisTurn") && !isPositiveInteger(raw.nthTimeThisTurn)) {
    // 383.2.a: "The Nth time" — N is a positive integer counting this turn's occurrences.
    errors.push(err("INVALID_VALUE", `${path}.nthTimeThisTurn`, `"nthTimeThisTurn" must be a positive integer`));
  }
  if (hasOwn(raw, "keyword")) {
    // 808.1: [Deathknell] is a "when I die" keyword; no other keyword is a trigger marker here.
    if (raw.keyword !== "deathknell") {
      errors.push(err("INVALID_VALUE", `${path}.keyword`, `"keyword" must be "deathknell" (the only supported trigger keyword)`));
    } else if (raw.event !== "died") {
      errors.push(err("INVALID_VALUE", `${path}.keyword`, `keyword "deathknell" requires event "died" (808.1)`));
    }
  }
  return raw as unknown as TriggerSpecV2;
};

const STATIC_KINDS: ReadonlySet<string> = new Set(["modifyMight", "grantKeyword", "restriction"]);
const STATIC_SCOPES: ReadonlySet<string> = new Set([
  "self", "friendlyUnits", "enemyUnits", "allUnitsAtBattlefield", "allFriendlyUnits", "allEnemyUnits",
]);
const STATIC_CONDITION_KINDS: ReadonlySet<string> = new Set(["minControllerXp", "minControllerRunes", "minControllerPoints"]);

function validateStaticCondition(raw: unknown, path: string, errors: SpecV2Error[]): void {
  if (!isRecord(raw)) {
    errors.push(err("TOP_LEVEL_SHAPE", path, "a static condition must be an object"));
    return;
  }
  checkKeys(raw, ["kind", "amount"], path, errors);
  checkNoUndefined(raw, ["kind", "amount"], path, errors);
  if (typeof raw.kind !== "string" || !STATIC_CONDITION_KINDS.has(raw.kind)) {
    errors.push(err("UNSUPPORTED_SHAPE", `${path}.kind`, `unknown condition kind ${JSON.stringify(raw.kind)} (allowed: minControllerXp, minControllerRunes, minControllerPoints)`));
  }
  if (!hasOwn(raw, "amount")) {
    errors.push(err("MISSING_REQUIRED", `${path}.amount`, `required field "amount" is missing`));
  } else if (!isPositiveInteger(raw.amount)) {
    errors.push(err("INVALID_VALUE", `${path}.amount`, `"amount" must be a positive integer threshold`));
  }
}

export const validateStaticSpec: SpecNodeValidator<StaticSpec> = (raw, path, errors) => {
  if (!isRecord(raw)) {
    errors.push(err("TOP_LEVEL_SHAPE", path, "a static ability must be an object"));
    return undefined;
  }
  checkKeys(raw, STATIC_KEYS, path, errors);
  checkNoUndefined(raw, STATIC_KEYS, path, errors);
  optionalId(raw, path, errors);
  requireNonEmptyString(raw, "kind", path, errors);
  if (typeof raw.kind === "string" && !STATIC_KINDS.has(raw.kind)) {
    errors.push(err("UNSUPPORTED_SHAPE", `${path}.kind`, `unknown static kind "${raw.kind}" (allowed: modifyMight, grantKeyword, restriction)`));
  }
  requireNonEmptyString(raw, "scope", path, errors);
  if (typeof raw.scope === "string" && !STATIC_SCOPES.has(raw.scope)) {
    errors.push(err("UNSUPPORTED_SHAPE", `${path}.scope`, `unknown scope "${raw.scope}" (allowed: self, friendlyUnits, enemyUnits, allUnitsAtBattlefield; aliases allFriendlyUnits, allEnemyUnits)`));
  }
  if (hasOwn(raw, "condition")) validateStaticCondition(raw.condition, `${path}.condition`, errors);
  // Fields are required/refused per kind: a keyword on a Might delta is not a shape.
  if (raw.kind === "modifyMight") {
    if (!hasOwn(raw, "amount")) errors.push(err("MISSING_REQUIRED", `${path}.amount`, `modifyMight requires "amount"`));
    else if (typeof raw.amount !== "number" || !Number.isInteger(raw.amount)) {
      errors.push(err("INVALID_VALUE", `${path}.amount`, `"amount" must be an integer Might delta`));
    }
    if (hasOwn(raw, "keyword")) errors.push(err("UNKNOWN_FIELD", `${path}.keyword`, `"keyword" is not valid for kind "modifyMight"`));
  } else if (raw.kind === "grantKeyword") {
    if (!hasOwn(raw, "keyword")) errors.push(err("MISSING_REQUIRED", `${path}.keyword`, `grantKeyword requires "keyword"`));
    else if (!isNonEmptyString(raw.keyword)) {
      errors.push(err("INVALID_VALUE", `${path}.keyword`, `"keyword" must be a non-empty string`));
    }
    if (hasOwn(raw, "amount")) errors.push(err("UNKNOWN_FIELD", `${path}.amount`, `"amount" is not valid for kind "grantKeyword"`));
  }
  if (hasOwn(raw, "description") && typeof raw.description !== "string") {
    errors.push(err("INVALID_VALUE", `${path}.description`, `"description" must be a string`));
  }
  return raw as unknown as StaticSpec;
};

const CHOICE_KINDS: ReadonlySet<string> = new Set(["chooseOne", "chooseTarget", "chooseDiscard", "chooseFromRevealed"]);

export const validateChoiceSpec: SpecNodeValidator<ChoiceSpec> = (raw, path, errors) => {
  if (!isRecord(raw)) {
    errors.push(err("TOP_LEVEL_SHAPE", path, "a choice must be an object"));
    return undefined;
  }
  checkKeys(raw, CHOICE_KEYS, path, errors);
  checkNoUndefined(raw, CHOICE_KEYS, path, errors);
  optionalId(raw, path, errors);
  requireNonEmptyString(raw, "kind", path, errors);
  if (typeof raw.kind === "string" && !CHOICE_KINDS.has(raw.kind)) {
    errors.push(err("UNSUPPORTED_SHAPE", `${path}.kind`, `unknown choice kind "${raw.kind}" (allowed: chooseOne, chooseTarget, chooseDiscard, chooseFromRevealed)`));
  }
  if (hasOwn(raw, "count") && !isPositiveInteger(raw.count)) {
    errors.push(err("INVALID_VALUE", `${path}.count`, `"count" must be a positive integer`));
  }
  if (raw.kind === "chooseOne") {
    // 403.2: a choose-one needs at least two options; fewer is not a choice.
    if (!hasOwn(raw, "options")) {
      errors.push(err("MISSING_REQUIRED", `${path}.options`, `chooseOne requires "options"`));
    } else if (!Array.isArray(raw.options) || raw.options.length < 2) {
      errors.push(err("INVALID_VALUE", `${path}.options`, `"options" must be an array of at least 2 labels`));
    } else if (!(raw.options as unknown[]).every(isNonEmptyString)) {
      errors.push(err("INVALID_VALUE", `${path}.options`, `every option label must be a non-empty string`));
    }
  } else if (hasOwn(raw, "options")) {
    errors.push(err("UNKNOWN_FIELD", `${path}.options`, `"options" is only valid for kind "chooseOne"`));
  }
  return raw as unknown as ChoiceSpec;
};

const COST_KINDS: ReadonlySet<string> = new Set(["energy", "power", "xp", "exhaust", "spendBuff"]);

/** The six printed Power Domains (same set card-effects-spec.ts uses for addPower). */
const POWER_DOMAINS: ReadonlySet<string> = new Set(["Body", "Calm", "Chaos", "Fury", "Mind", "Order"]);

export const validateCostSpec: SpecNodeValidator<CostSpecV2> = (raw, path, errors) => {
  if (!isRecord(raw)) {
    errors.push(err("TOP_LEVEL_SHAPE", path, "a cost component must be an object"));
    return undefined;
  }
  checkKeys(raw, COST_KEYS, path, errors);
  checkNoUndefined(raw, COST_KEYS, path, errors);
  requireNonEmptyString(raw, "kind", path, errors);
  if (typeof raw.kind === "string" && !COST_KINDS.has(raw.kind)) {
    errors.push(err("UNSUPPORTED_SHAPE", `${path}.kind`, `unknown cost kind "${raw.kind}" (allowed: energy, power, xp, exhaust, spendBuff)`));
    return undefined;
  }
  if (!hasOwn(raw, "amount")) {
    errors.push(err("MISSING_REQUIRED", `${path}.amount`, `required field "amount" is missing`));
  } else if (!isPositiveInteger(raw.amount)) {
    errors.push(err("INVALID_VALUE", `${path}.amount`, `"amount" must be a positive integer`));
  } else if ((raw.kind === "exhaust" || raw.kind === "spendBuff") && raw.amount !== 1) {
    // 143.3 / 823.1.b: exhausting / spending a buff is a yes-no component, not a quantity.
    errors.push(err("INVALID_VALUE", `${path}.amount`, `"${String(raw.kind)}" costs exactly 1, got ${String(raw.amount)}`));
  }
  if (raw.kind === "power") {
    if (!hasOwn(raw, "domain")) {
      errors.push(err("MISSING_REQUIRED", `${path}.domain`, `a "power" cost requires "domain"`));
    } else if (typeof raw.domain !== "string" || !POWER_DOMAINS.has(raw.domain)) {
      errors.push(err("UNSUPPORTED_SHAPE", `${path}.domain`, `unknown Power Domain "${String(raw.domain)}"`));
    }
  } else if (hasOwn(raw, "domain")) {
    errors.push(err("UNKNOWN_FIELD", `${path}.domain`, `"domain" is only valid for kind "power"`));
  }
  return raw as unknown as CostSpecV2;
};

export const validateReplacementSpec: SpecNodeValidator<ReplacementSpec> = (raw, path, errors) => {
  if (!isRecord(raw)) {
    errors.push(err("TOP_LEVEL_SHAPE", path, "a replacement effect must be an object"));
    return undefined;
  }
  checkKeys(raw, REPLACEMENT_KEYS, path, errors);
  checkNoUndefined(raw, REPLACEMENT_KEYS, path, errors);
  optionalId(raw, path, errors);
  requireNonEmptyString(raw, "event", path, errors);
  if (!hasOwn(raw, "instead")) {
    errors.push(err("MISSING_REQUIRED", `${path}.instead`, `required field "instead" is missing`));
  } else {
    validateEffectList(raw.instead, `${path}.instead`, "triggered", false, errors);
  }
  return raw as unknown as ReplacementSpec;
};

export const validateActivationSpec: SpecNodeValidator<ActivationSpec> = (raw, path, errors) => {
  if (!isRecord(raw)) {
    errors.push(err("TOP_LEVEL_SHAPE", path, "an activation must be an object"));
    return undefined;
  }
  checkKeys(raw, ACTIVATION_KEYS, path, errors);
  checkNoUndefined(raw, ACTIVATION_KEYS, path, errors);
  if (!hasOwn(raw, "id")) {
    errors.push(err("MISSING_REQUIRED", `${path}.id`, `an activation requires "id"`));
  } else {
    optionalId(raw, path, errors);
  }
  if (hasOwn(raw, "costs")) {
    // 204.1: the base cost is all-or-nothing and may offer several options; each
    // component is validated on its own here.
    const items = sectionItems(raw.costs, `${path}.costs`, errors);
    if (items !== undefined) {
      if (items.length === 0) {
        errors.push(err("INVALID_VALUE", `${path}.costs`, `omit "costs" for a free activation instead of an empty list`));
      }
      for (const [index, item] of items.entries()) validateCostSpec(item, `${path}.costs[${index}]`, errors);
    }
  }
  if (!hasOwn(raw, "effects")) {
    errors.push(err("MISSING_REQUIRED", `${path}.effects`, `required field "effects" is missing`));
  } else {
    validateEffectList(raw.effects, `${path}.effects`, "activated", false, errors);
  }
  if (hasOwn(raw, "oncePerTurn") && typeof raw.oncePerTurn !== "boolean") {
    errors.push(err("INVALID_VALUE", `${path}.oncePerTurn`, `"oncePerTurn" must be a boolean`));
  }
  if (hasOwn(raw, "reactionTag") && typeof raw.reactionTag !== "boolean") {
    errors.push(err("INVALID_VALUE", `${path}.reactionTag`, `"reactionTag" must be a boolean (same type as activated.ts)`));
  }
  return raw as unknown as ActivationSpec;
};

const SEQUENCE_KINDS: ReadonlySet<string> = new Set(["then", "repeat"]);

function validateSequenceStep(
  raw: unknown,
  path: string,
  depth: number,
  errors: SpecV2Error[],
): void {
  if (!isRecord(raw)) {
    errors.push(err("TOP_LEVEL_SHAPE", path, "a sequence step must be an object"));
    return;
  }
  checkKeys(raw, SEQUENCE_STEP_KEYS, path, errors);
  checkNoUndefined(raw, SEQUENCE_STEP_KEYS, path, errors);
  const kind = raw.kind;
  if (kind !== "effects" && kind !== "nested") {
    errors.push(err("UNSUPPORTED_SHAPE", `${path}.kind`, `a step kind must be "effects" or "nested", got ${JSON.stringify(kind)}`));
    return;
  }
  const foreign = kind === "effects" ? "sequence" : "effects";
  if (hasOwn(raw, foreign)) {
    errors.push(err("UNKNOWN_FIELD", `${path}.${foreign}`, `"${foreign}" is not valid for a "${kind}" step`));
  }
  if (kind === "effects") {
    if (!hasOwn(raw, "effects")) {
      errors.push(err("MISSING_REQUIRED", `${path}.effects`, `required field "effects" is missing`));
    } else {
      validateEffectList(raw.effects, `${path}.effects`, "card", false, errors);
    }
    return;
  }
  if (!hasOwn(raw, "sequence")) {
    errors.push(err("MISSING_REQUIRED", `${path}.sequence`, `required field "sequence" is missing`));
    return;
  }
  validateSequence(raw.sequence, `${path}.sequence`, depth + 1, errors);
}

function validateSequence(
  raw: unknown,
  path: string,
  depth: number,
  errors: SpecV2Error[],
): SequenceSpec | undefined {
  if (depth > MAX_SEQUENCE_DEPTH) {
    errors.push(err("UNSUPPORTED_SHAPE", path, `sequence nesting exceeds MAX_SEQUENCE_DEPTH (${MAX_SEQUENCE_DEPTH})`));
    return undefined;
  }
  if (!isRecord(raw)) {
    errors.push(err("TOP_LEVEL_SHAPE", path, "a sequence must be an object"));
    return undefined;
  }
  checkKeys(raw, SEQUENCE_KEYS, path, errors);
  checkNoUndefined(raw, SEQUENCE_KEYS, path, errors);
  optionalId(raw, path, errors);
  requireNonEmptyString(raw, "kind", path, errors);
  if (typeof raw.kind === "string" && !SEQUENCE_KINDS.has(raw.kind)) {
    errors.push(err("UNSUPPORTED_SHAPE", `${path}.kind`, `unknown sequence kind "${raw.kind}" (allowed: then, repeat)`));
  }
  if (!hasOwn(raw, "steps")) {
    errors.push(err("MISSING_REQUIRED", `${path}.steps`, `required field "steps" is missing`));
  } else {
    const items = sectionItems(raw.steps, `${path}.steps`, errors);
    if (items !== undefined) {
      if (items.length === 0) errors.push(err("INVALID_VALUE", `${path}.steps`, `"steps" must not be empty`));
      for (const [index, item] of items.entries()) {
        validateSequenceStep(item, `${path}.steps[${index}]`, depth, errors);
      }
    }
  }
  if (raw.kind === "repeat") {
    if (!hasOwn(raw, "times")) {
      errors.push(err("MISSING_REQUIRED", `${path}.times`, `a "repeat" sequence requires "times"`));
    } else if (!isPositiveInteger(raw.times)) {
      errors.push(err("INVALID_VALUE", `${path}.times`, `"times" must be a positive integer`));
    }
  } else if (hasOwn(raw, "times")) {
    errors.push(err("UNKNOWN_FIELD", `${path}.times`, `"times" is only valid for kind "repeat"`));
  }
  return raw as unknown as SequenceSpec;
}

export const validateSequenceSpec: SpecNodeValidator<SequenceSpec> = (raw, path, errors) =>
  validateSequence(raw, path, 0, errors);

/**
 * C — convert a validated EquipSpec's `costs` into the `CostSpec` that the
 * existing Equip execution path reads (`GearDefinitionData.equipCost`, consumed
 * by actions.ts::validateEquipGearAction / applyEquipGear).
 *
 * Only Energy and a single Power component map onto `CostSpec` (818.1.c.2).
 * Anything else (XP, Exhaust, spendBuff, or a second Power domain) is refused
 * Omitted `costs` = a free Equip (zero Energy, zero Power).
 *
 * @throws Error when the spec carries a cost component the Equip path cannot pay.
 */
export function equipSpecToCost(spec: EquipSpec): CostSpec {
  let energy = 0;
  let power: { amount: number; domain: string } | undefined;
  for (const item of spec.costs ?? []) {
    if (item.kind === "energy") {
      energy += item.amount;
    } else if (item.kind === "power") {
      if (power !== undefined) {
        throw new Error("equipSpecToCost: at most one Power component is supported by the Equip path (818.1.c.2)");
      }
      if (item.domain === undefined) {
        throw new Error("equipSpecToCost: power cost requires a domain");
      }
      power = { amount: item.amount, domain: item.domain };
    } else {
      throw new Error(`equipSpecToCost: cost kind "${item.kind}" is not payable by the Equip path`);
    }
  }
  return {
    energy,
    powerAmount: power?.amount ?? 0,
    powerDomain: power?.domain ?? "Universal",
  };
}

/**
 * Validate an EquipSpec structure (C+D).
 */
export const validateEquipSpec: SpecNodeValidator<EquipSpec> = (raw, path, errors) => {
  if (!isRecord(raw)) {
    errors.push(err("TOP_LEVEL_SHAPE", path, "an equip spec must be an object"));
    return undefined;
  }
  checkKeys(raw, EQUIP_KEYS, path, errors);
  checkNoUndefined(raw, EQUIP_KEYS, path, errors);
  optionalId(raw, path, errors);
  if (hasOwn(raw, "costs")) {
    const items = sectionItems(raw.costs, `${path}.costs`, errors);
    if (items !== undefined) {
      if (items.length === 0) {
        errors.push(err("INVALID_VALUE", `${path}.costs`, `omit "costs" for a free equip instead of an empty list`));
      }
      for (const [index, item] of items.entries()) validateCostSpec(item, `${path}.costs[${index}]`, errors);
    }
  }
  if (!hasOwn(raw, "target")) {
    errors.push(err("MISSING_REQUIRED", `${path}.target`, `required field "target" is missing`));
  } else {
    validateTargetSelector(raw.target, `${path}.target`, errors);
  }
  return raw as unknown as EquipSpec;
};

/** Keyword names: lowercase words joined by "-" (e.g. "quick-draw"). Shape only. */
const KEYWORD_NAME = /^[a-z][a-z-]*$/;

/**
 * A card's keyword list: an array of keyword names, one entry per keyword the card
 * prints. Keywords are engine-layer behaviour, so the list is declarative data only.
 */
export const validateKeywordList: SpecNodeValidator<readonly string[]> = (raw, path, errors) => {
  if (!Array.isArray(raw)) {
    errors.push(err("TOP_LEVEL_SHAPE", path, `"${path}" must be an array of keyword names`));
    return undefined;
  }
  let ok = true;
  for (const [index, name] of raw.entries()) {
    if (typeof name !== "string" || !KEYWORD_NAME.test(name)) {
      errors.push(err("INVALID_VALUE", `${path}[${index}]`, `keyword name must be a lowercase word, got ${JSON.stringify(name)}`));
      ok = false;
    }
  }
  return ok ? (raw as readonly string[]) : undefined;
};

/**
 * Validate a TargetSelectorV2 structure (P0-E).
 */
export const validateTargetSelector: SpecNodeValidator<TargetSelectorV2> = (raw, path, errors) => {
  if (!isRecord(raw)) {
    errors.push(err("TOP_LEVEL_SHAPE", path, `target selector must be an object`));
    return undefined;
  }

  checkKeys(raw, TARGET_SELECTOR_KEYS, path, errors);
  checkNoUndefined(raw, TARGET_SELECTOR_KEYS, path, errors);

  // kind: required
  requireNonEmptyString(raw, "kind", path, errors);
  if (hasOwn(raw, "kind") && isNonEmptyString(raw.kind)) {
    const validKinds: TargetSelectorKind[] = [...BOARD_TARGET_SELECTOR_KINDS, "chosenOwnTrashCard", "chosenTrashCard"];
    if (!validKinds.includes(raw.kind as TargetSelectorKind)) {
      errors.push(err("INVALID_VALUE", `${path}.kind`, `kind must be one of: ${validKinds.join(", ")}`));
    }
  }
  if (raw.kind === "chosenOwnTrashCard" || raw.kind === "chosenTrashCard") {
    try {
      materializeTrashSelector(raw as unknown as TargetSelectorV2);
    } catch (error) {
      if (!(error instanceof UnsupportedRule)) throw error;
      errors.push(err("INVALID_VALUE", path, error.message));
    }
    return raw as unknown as TargetSelectorV2;
  }

  // controller: optional, must be valid value
  if (hasOwn(raw, "controller")) {
    const validControllers = ["self", "opponent", "any"];
    if (!validControllers.includes(raw.controller as string)) {
      errors.push(err("INVALID_VALUE", `${path}.controller`, `controller must be one of: ${validControllers.join(", ")}`));
    }
  }

  // maxMight: optional, must be positive integer
  if (hasOwn(raw, "maxMight") && !isPositiveInteger(raw.maxMight)) {
    errors.push(err("INVALID_VALUE", `${path}.maxMight`, `maxMight must be a positive integer`));
  }

  // minMight: optional, must be positive integer, and not above maxMight
  if (hasOwn(raw, "minMight") && !isPositiveInteger(raw.minMight)) {
    errors.push(err("INVALID_VALUE", `${path}.minMight`, `minMight must be a positive integer`));
  }
  if (isPositiveInteger(raw.minMight) && isPositiveInteger(raw.maxMight) && raw.minMight > raw.maxMight) {
    errors.push(err("INVALID_VALUE", `${path}.minMight`, `minMight (${raw.minMight}) must be <= maxMight (${raw.maxMight})`));
  }

  // cardType: "Unit" | "Gear"; must agree with the kind, and Might filters need Units.
  if (hasOwn(raw, "cardType")) {
    if (raw.cardType !== "Unit" && raw.cardType !== "Gear") {
      errors.push(err("INVALID_VALUE", `${path}.cardType`, `cardType must be "Unit" or "Gear"`));
    } else if (
      (raw.cardType === "Gear" && (raw.kind === "chosenUnit" || raw.kind === "chosenUnitAtBattlefield")) ||
      (raw.cardType === "Unit" && raw.kind === "chosenGear")
    ) {
      errors.push(err("INVALID_VALUE", `${path}.cardType`, `cardType "${raw.cardType}" contradicts kind "${String(raw.kind)}"`));
    }
  }
  if ((raw.kind === "chosenGear" || raw.cardType === "Gear") && (hasOwn(raw, "maxMight") || hasOwn(raw, "minMight"))) {
    errors.push(err("INVALID_VALUE", `${path}.maxMight`, `Might filters are only valid for Units (148.2: Gear have no Might)`));
  }

  // excludeSource: optional, must be boolean
  if (hasOwn(raw, "excludeSource") && typeof raw.excludeSource !== "boolean") {
    errors.push(err("INVALID_VALUE", `${path}.excludeSource`, `excludeSource must be a boolean`));
  }

  // tag: optional, must be non-empty string
  if (hasOwn(raw, "tag") && !isNonEmptyString(raw.tag)) {
    errors.push(err("INVALID_VALUE", `${path}.tag`, `tag must be a non-empty string`));
  }

  // countMin: optional, must be a non-negative integer. 0 expresses "up to N" (355.13);
  // omitted still defaults to 1 at materialization.
  if (hasOwn(raw, "countMin") && !isNonNegativeInteger(raw.countMin)) {
    errors.push(err("INVALID_VALUE", `${path}.countMin`, `countMin must be a non-negative integer (0 = up to countMax)`));
  }

  // countMax: optional, must be positive integer
  if (hasOwn(raw, "countMax") && !isPositiveInteger(raw.countMax)) {
    errors.push(err("INVALID_VALUE", `${path}.countMax`, `countMax must be a positive integer`));
  }

  // countMax >= countMin when both present
  if (hasOwn(raw, "countMin") && hasOwn(raw, "countMax") &&
      isNonNegativeInteger(raw.countMin) && isPositiveInteger(raw.countMax)) {
    if ((raw.countMax as number) < (raw.countMin as number)) {
      errors.push(err("INVALID_VALUE", `${path}.countMax`, `countMax (${raw.countMax}) must be >= countMin (${raw.countMin})`));
    }
  }

  return raw as unknown as TargetSelectorV2;
};

/**
 * Every structure's validate() prototype, keyed by the section it validates.
 * Adding a section to `SpecV2` without adding an entry here is a type error
 * (`Record<keyof SpecV2, ...>`), so a structure cannot ship unvalidated.
 */
export const SPEC_V2_VALIDATORS: Readonly<
  Record<Exclude<keyof SpecV2, "effects">, SpecNodeValidator<unknown>>
> = Object.freeze({
  triggers: validateTriggerSpec,
  static: validateStaticSpec,
  choices: validateChoiceSpec,
  costs: validateCostSpec,
  replacement: validateReplacementSpec,
  activation: validateActivationSpec,
  equip: validateEquipSpec,
  sequence: validateSequenceSpec,
  keywords: validateKeywordList,
});

// ─── Top-level validation ────────────────────────────────────

/**
 * Validate a whole spec. Returns a structured result; NEVER throws. Errors are
 * collected across all sections, so one pass reports every problem.
 */
export function validateSpecV2(spec: unknown): SpecV2ValidationResult {
  const errors: SpecV2Error[] = [];
  if (!isRecord(spec)) {
    return { ok: false, errors: [err("TOP_LEVEL_SHAPE", "spec", "a SpecV2 must be an object")] };
  }

  checkKeys(spec, SPEC_V2_KEYS, "spec", errors);
  checkNoUndefined(spec, SPEC_V2_KEYS, "spec", errors);

  // effects — required, may be empty (a vanilla body).
  if (!hasOwn(spec, "effects")) {
    errors.push(err("MISSING_REQUIRED", "effects", `required field "effects" is missing`));
  } else {
    validateEffectList(spec.effects, "effects", "card", true, errors);
  }

  // Every optional section: absent ⇒ nothing to check.
  const ids = new Map<string, string>();
  const noteId = (item: unknown, path: string): void => {
    if (!isRecord(item) || typeof item.id !== "string") return;
    const previous = ids.get(item.id);
    if (previous !== undefined) {
      errors.push(err("DUPLICATE_ID", `${path}.id`, `id "${item.id}" is already declared at ${previous}`));
      return;
    }
    ids.set(item.id, `${path}.id`);
  };

  const triggerItems = sectionItems(spec.triggers, "triggers", errors);
  for (const [i, item] of (triggerItems ?? []).entries()) {
    noteId(item, `triggers[${i}]`);
    validateTriggerSpec(item, `triggers[${i}]`, errors);
  }

  const staticItems = sectionItems(spec.static, "static", errors);
  for (const [i, item] of (staticItems ?? []).entries()) {
    noteId(item, `static[${i}]`);
    validateStaticSpec(item, `static[${i}]`, errors);
  }

  const choiceItems = sectionItems(spec.choices, "choices", errors);
  for (const [i, item] of (choiceItems ?? []).entries()) {
    noteId(item, `choices[${i}]`);
    validateChoiceSpec(item, `choices[${i}]`, errors);
  }

  const costItems = sectionItems(spec.costs, "costs", errors);
  for (const [i, item] of (costItems ?? []).entries()) validateCostSpec(item, `costs[${i}]`, errors);

  const replacementItems = sectionItems(spec.replacement, "replacement", errors);
  for (const [i, item] of (replacementItems ?? []).entries()) {
    noteId(item, `replacement[${i}]`);
    validateReplacementSpec(item, `replacement[${i}]`, errors);
  }

  const activationItems = sectionItems(spec.activation, "activation", errors);
  for (const [i, item] of (activationItems ?? []).entries()) {
    noteId(item, `activation[${i}]`);
    validateActivationSpec(item, `activation[${i}]`, errors);
  }

  const sequenceItems = sectionItems(spec.sequence, "sequence", errors);
  for (const [i, item] of (sequenceItems ?? []).entries()) {
    noteId(item, `sequence[${i}]`);
    validateSequenceSpec(item, `sequence[${i}]`, errors);
  }

  // C: Equip spec validation
  if (hasOwn(spec, "equip")) {
    if (spec.equip === null || spec.equip === undefined) {
      errors.push(err("INVALID_VALUE", "spec.equip", `"equip" is present but null/undefined — omit the field instead`));
    } else {
      noteId(spec.equip, "equip");
      validateEquipSpec(spec.equip, "spec.equip", errors);
    }
  }

  if (hasOwn(spec, "keywords")) validateKeywordList(spec.keywords, "keywords", errors);

  return { ok: errors.length === 0, errors };
}

/** Type guard: returns the spec when it validates, otherwise null (never throws). */
export function asValidSpecV2(spec: unknown): SpecV2 | null {
  return validateSpecV2(spec).ok ? (spec as SpecV2) : null;
}

// ─── Renderer ────────────────────────────────────────────────

/**
 * Render one effect op deterministically: `op{key=value, …}` with `op` first and
 * the remaining keys in alphabetical order. Nested objects / arrays are shown as
 * `<object>` / `<array:N>` — a TargetSpec is engine data, not readable text.
 */
function renderEffect(spec: EffectSpec, path: string): string {
  const record = spec as unknown as Record<string, unknown>;
  const op = String(record.op);
  const keys = Object.keys(record).filter((k) => k !== "op" && record[k] !== undefined).sort();
  const fields = keys.map((k) => `${k}=${renderValue(record[k], path)}`);
  return ` ${op}${fields.length === 0 ? "" : `{${fields.join(", ")}}`}`;
}

function renderValue(value: unknown, path: string): string {
  if (value === null) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return `<array:${value.length}>`;
  if (typeof value === "object") {
    // A TargetSpec keeps its human description; everything else is opaque here.
    const description = (value as { description?: unknown }).description;
    if (typeof description === "string") return `<target: ${JSON.stringify(description)}>`;
    return "<object>";
  }
  return String(value);
}

function renderEffectList(specs: readonly EffectSpec[], indent: string, path: string): string[] {
  return specs.map((s, i) => `${indent}[${i}]${renderEffect(s, `${path}[${i}]`)}`);
}

function renderStep(step: SequenceStep, indent: string, path: string): string[] {
  const lines: string[] = [];
  if (step.kind === "effects") {
    lines.push(`${indent}step{kind="effects"} effects[${step.effects.length}]`);
    lines.push(...renderEffectList(step.effects, `${indent}  `, `${path}.effects`));
    return lines;
  }
  lines.push(`${indent}step{kind="nested"} `);
  lines.push(...renderSequenceBody(step.sequence, `${indent}  `, `${path}.sequence`));
  return lines;
}

function renderSequenceBody(seq: SequenceSpec, indent: string, path: string): string[] {
  const label = seq.id === undefined ? "" : ` id=${JSON.stringify(seq.id)}`;
  const times = seq.kind === "repeat" ? ` times=${String(seq.times)}` : "";
  const lines = [`${indent}sequence{kind=${JSON.stringify(seq.kind)}${label}${times}} steps[${seq.steps.length}]`];
  for (const [i, step] of seq.steps.entries()) {
    lines.push(...renderStep(step, `${indent}  `, `${path}.steps[${i}]`));
  }
  return lines;
}

/**
 * Render a spec back as text — the audit skeleton.
 *
 * Rendered faithfully: `effects`, `sequence` (including nested steps).
 * NOT rendered (a marker with the declared count is emitted instead): `triggers`,
 * `static`, `choices`, `costs`, `replacement`, `activation`. This function never
 * claims to show what it does not show.
 *
 * Output is deterministic: fixed section order (`SPEC_V2_SECTIONS`), declaration
 * order inside a section, alphabetical field order inside an op. No timestamps.
 */
export function renderSpecV2(spec: SpecV2): string {
  const lines: string[] = ["spec-v2 {"];

  const effects = spec.effects ?? [];
  lines.push(`  effects[${effects.length}]:`);
  lines.push(...renderEffectList(effects, "    ", "effects"));

  const sequences = spec.sequence ?? [];
  if (sequences.length > 0) {
    lines.push(`  sequence[${sequences.length}]:`);
    for (const [i, seq] of sequences.entries()) {
      lines.push(...renderSequenceBody(seq, "    ", `sequence[${i}]`));
    }
  }

  for (const section of SPEC_V2_UNRENDERED_SECTIONS) {
    const value = spec[section];
    if (value === undefined) continue;
    const count = Array.isArray(value) ? value.length : 0;
    lines.push(`  <not rendered: ${section}[${count}] — renderSpecV2 covers effects + sequence only>`);
  }

  lines.push("}");
  return lines.join("\n");
}
