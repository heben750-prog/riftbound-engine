/**
 * Round 54 WP-B — `permanent-modifier`: continuously-applied, static Might
 * modifiers.
 *
 * Boundary with `temporary-modifier` (Round 15/16, effects.ts::modifyMight):
 *  - A modifier whose printed text ends "this turn" (or otherwise has a
 *    duration) is TEMPORARY. It is stored on the object as a
 *    `TemporaryModifier` (CardInstance.modifiers) and expires through
 *    effects.ts::expireModifiers / turn.ts (rules 143.2.c, 317.2.c).
 *  - A modifier with NO "this turn" wording is PERMANENT. It is never stored
 *    in GameState; it is DERIVED from the current board every time
 *    effectiveMight() runs, exactly like attached-Gear Might (435.1.d),
 *    Assault (807.1.c) or Shield (814.1.c). When its source leaves the
 *    Board, the derived bonus disappears with no cleanup step.
 *
 * `permanentMightBonus` is pure and read-only: it reads CardInstance fields
 * and the constant aura table below; it never mutates state and never calls
 * effectiveMight() (which would recurse).
 *
 * Scope: the aura shapes real cards print today plus the Round 84 E2
 * parameterised group shapes (trait / token, here / anywhere). This is
 * deliberately NOT a general continuous-effect framework.
 */
import { countExhaustedFriendlyUnits } from "./counts.js";
import { LEGACY_DEFINITION_ALIASES } from "./legacy-entity-ids.js";
import { hasKeyword } from "./effects.js";
import { empowerStackCount } from "./empower-stacks.js";
import { cardTagsOf } from "./card-tags.js";
import { isUnitInstance } from "./unit-type.js";
import type { CardInstance, GameState, PlayerId, PlayerState } from "./types.js";
import { legendZoneCardsOf } from "./legend-zone.js";
import { rulesTextSources } from "./copyable-keywords.js";
import { boardCardName } from "./copy.js";
import { derivedStaticMightBonus, registeredStaticSpecs, hasRegisteredStaticSpecs } from "./static-derive.js";

/**
 * Closed vocabulary for the static auras the engine can consume.
 *
 * Location-SCOPED shapes (a "here"/"my battlefield" word in the printed text):
 *  - "otherFriendlyUnitsHere": "Other friendly units have +N [M] here."
 *    (Garen Commander, Darius Executioner). Applies to friendly Units other
 *    than the source at the SAME location (Base or the same Battlefield).
 *  - "selfWhileAnotherFriendlyUnitHere": "While you have another unit here,
 *    I have +N [M]." (Trusty Ramhound). Applies only to the source itself and
 *    only while the controller has a different friendly Unit at that location.
 *  - "otherFriendlyUnitsAt": "Other friendly units at my battlefield have
 *    +N [M]." (Lee Sin, Centered). Like the "here" shape, but the affected set
 *    exists ONLY while the source itself is at a Battlefield: the Base is not
 *    "my battlefield", so a source in the Base affects nobody.
 *
 * Global (Board-wide) shapes — no "here" word at all:
 *  - "otherFriendlyUnits": "Other friendly units have +N [M]." (Baron Nashor).
 *    Every friendly Unit on the Board except the source, regardless of
 *    location (Base and every Battlefield alike).
 *  - "allFriendlyUnits": "Your units have +N [M]." (Rage Amplifier printing
 *    the aura; Aurok General's "…(including me)"). Every friendly Unit on the
 *    Board — the source included when the source is itself a Unit.
 *
 * Round 84 E2 — parameterised group scopes (discriminated union members):
 *
 * The string members above are fixed vocabularies. A printed clause that
 * restricts the affected group by a TRAIT or by TOKENNESS cannot be expressed
 * by "which Units" alone, so the scope union also admits objects. Both object
 * shapes share `range`:
 *
 *  - "here"     — only the source's own location (same Base or same
 *                 Battlefield; `sameLocation`), like "otherFriendlyUnitsHere".
 *  - "anywhere" — the whole Board (Base and every Battlefield), like
 *                 "allFriendlyUnits".
 *
 *  - { kind: "friendlyUnitsWithTag", tag, range }: "Your {tag} units have
 *    +N [M]." (Rumble Scrapper: "Your Mechs have +1 [M] (including me).").
 *    Friendly Units whose `CardInstance.tags` include `tag`; "including me"
 *    is automatic — the source is included when it itself carries the tag,
 *    exactly like "allFriendlyUnits".
 *  - { kind: "friendlyTokenUnits", range }: "Your token units have +N [M]."
 *    (Soul Shepherd). Friendly Units that are token Game Objects (185.1).
 *
 * Enemies are never in scope: both object shapes require the same controller
 * as the source, matching every friendly string scope.
 */
export type PermanentMightRange = "here" | "anywhere";

/** "Your {tag} units have +N [M]." — optionally restricted to one location. */
export interface FriendlyUnitsWithTagScope {
  readonly kind: "friendlyUnitsWithTag";
  /** Printed trait, matched exactly against `CardInstance.tags` (e.g. "Mech"). */
  readonly tag: string;
  readonly range: PermanentMightRange;
}

/** "Your token units have +N [M]." — optionally restricted to one location. */
export interface FriendlyTokenUnitsScope {
  readonly kind: "friendlyTokenUnits";
  readonly range: PermanentMightRange;
}

/**
 * "Units here have +N [M]." / "Units here with [Tank] have +N [M]."
 * (ogn-294-298; Kinkou Temple ven-159-166). A Battlefield-sourced shape: the
 * affected set is defined by the source's location, not by the source's
 * controller, so it can reach BOTH players' Units (170.8 / 190.6.d).
 *
 * The source must be the Battlefield object itself (a Legend or a board card
 * never has a battlefield "here"). `controller: "friendly"` restricts the set
 * to the Battlefield's Controller's Units — and 190.6.b/190.6.d make that set
 * EMPTY while the Battlefield is Uncontrolled, rather than "everyone".
 */
export interface UnitsAtSourceBattlefieldScope {
  readonly kind: "unitsAtSourceBattlefield";
  readonly supertype?: string;
  /** "any" = both players; "friendly" = the Battlefield's Controller's Units. */
  readonly controller: "any" | "friendly";
  /** Optional printed trait filter ("Units here with [Tank] have +N [M]"). */
  readonly tag?: string;
  /**
   * IVERN-BRUSH — optional ANY-OF trait list ("Bird, Cat, Dog, Poro, and Ivern
   * units here have +1 [M]"): a Unit is in scope when it carries at least one
   * listed tag. Read through the same `hasSourceTag` predicate as `tag`; the tag
   * system itself is unchanged. Absent ⇒ no extra filter (byte-identical).
   */
  readonly tags?: readonly string[];
}

export type CombatPostureCondition =
  | "attackingAlone"
  | "defendingAlone"
  | "attackingWithAnother";

/**
 * Round 85 — `selfWhileCombat`: "While I'm attacking / defending alone, I have
 * +N [M]." (Wielder of Water ogn-055-298) and "I have +N [M] while I'm
 * attacking with another unit." (Crimson Pigeons unl-154-219).
 *
 * The scope only ever contains the SOURCE itself; the condition decides
 * whether the source is currently in the printed combat posture. Like every
 * other scope here it is derived from GameState on every read — nothing is
 * stored when a Combat starts or ends (652.2.c, 812.1/812.2).
 *
 *   "attackingAlone"       — source is the Attacker (807.1.d) AND no other
 *                            friendly Unit is at the same Battlefield.
 *   "defendingAlone"       — source is the Defender (814.1.a) AND no other
 *                            friendly Unit is at the same Battlefield.
 *   "attackingWithAnother" — source is the Attacker AND at least one other
 *                            friendly Unit is at the same Battlefield.
 *
 * "Alone"/"another" is evaluated over the units at the source's Battlefield
 * only: a Unit in the Base or at a different Battlefield is not "here"
 * (sameLocation). Face-down Units print no active text and are excluded from
 * the count exactly like `selfWhileAnotherFriendlyUnitHere`.
 */
export interface SelfWhileCombatScope {
  readonly kind: "selfWhileCombat";
  readonly condition: CombatPostureCondition;
}

/**
 * B2 — `friendlyUnitsWhileCombat`: "While a friendly unit defends alone, it
 * gets +N [M]." (Master Yi Wuju Bladesman Legend, ogs-019-024).
 *
 * Unlike `selfWhileCombat` (the affected set is the source alone), every
 * FRIENDLY Unit is a candidate target and the combat posture is judged for
 * each target separately — the very same predicate (`combatPostureHolds`)
 * `selfWhileCombat` uses, applied to the target instead of the source. The
 * source may be a Legend (174.6) or a Board permanent; a Battlefield source
 * and a source with no controller (190.6.b) reach nobody. Enemy Units are never
 * in scope. Derived live from GameState, nothing is stored (652.2.c).
 */
export interface FriendlyUnitsWhileCombatScope {
  readonly kind: "friendlyUnitsWhileCombat";
  readonly condition: CombatPostureCondition;
}

/**
 * Round 85 — `self`: "I have +N [M]." (Master Yi, Meditative ogs-004-024
 * prints it behind a rune-count gate).
 *
 * The affected set is the SOURCE alone — exactly like `selfWhileCombat`, but
 * with no combat-posture condition, so the source keeps the bonus wherever it
 * is (Base or Battlefield; the printed text carries no "here" word). Any
 * condition printed alongside ("While you have 8+ runes, …") is expressed by
 * the aura-level gates (`minControllerRunes` / `minControllerXp`), not by the
 * scope.
 */
export interface SelfScope {
  readonly kind: "self";
}

/**
 * Kennen, Keeper of Balance (ven-135-166): "While there's a stunned enemy unit
 * here, I have +2 [M]."
 *
 * The affected set is the SOURCE alone; the printed condition is the live
 * predicate `stunnedEnemyUnitHere` (a Stunned enemy Unit at the source's
 * location — its Battlefield, or the Base when the source is in the Base).
 * Nothing is stored: stunning or un-stunning the enemy flips the bonus on the
 * very next Might read (424.1.a binary status, 652.2.c derived static).
 */
export interface SelfWhileStunnedEnemyHereScope {
  readonly kind: "selfWhileStunnedEnemyHere";
}

/** Object (parameterised) scope members; the string members stay as-is. */
export type PermanentMightGroupScope =
  | FriendlyUnitsWithTagScope
  | FriendlyTokenUnitsScope
  | UnitsAtSourceBattlefieldScope
  | SelfWhileCombatScope
  | FriendlyUnitsWhileCombatScope
  | SelfScope
  | SelfWhileStunnedEnemyHereScope;

/**
 * Pure predicate for "there's a stunned enemy unit here" (Kennen, Keeper of
 * Balance, ven-135-166). `unit` is the Unit whose location is "here".
 *
 *  - The enemy must be a face-up Board Unit controlled by the opponent of
 *    `unit`'s controller (811.1.c.1: a face-down card has no active text and is
 *    not a Unit for this purpose).
 *  - It must be at the same location as `unit` (`sameLocation`: the same
 *    Battlefield, or both in the Base).
 *  - It must be Stunned (424.1.a — binary status on `CardInstance.stunned`).
 *
 * Reads GameState only and never mutates it. Returns false for a non-Unit or a
 * unit with no controller.
 */
export function stunnedEnemyUnitHere(state: GameState, unit: CardInstance): boolean {
  if (!isUnitInstance(unit) || unit.hidden) return false;
  for (const other of boardUnits(state)) {
    if (other === unit) continue;
    if (!isUnitInstance(other) || other.hidden) continue;
    if (other.controllerId === unit.controllerId) continue;
    if (!sameLocation(other, unit)) continue;
    if (other.stunned === true) return true; // 424.1.a
  }
  return false;
}

export type PermanentMightScope =
  | "otherFriendlyUnitsHere"
  | "selfWhileAnotherFriendlyUnitHere"
  | "otherFriendlyUnitsAt"
  | "otherFriendlyUnits"
  | "allFriendlyUnits"
  | PermanentMightGroupScope;

export interface PermanentMightAura {
  /** Signed delta (the current consumers are +1 / +2). */
  readonly amount: number;
  readonly scope: PermanentMightScope;
  /**
   * Replacement delta used while the SOURCE has the [Empowered] status
   * (443.1.a, `CardInstance.empowered`). Prints as "If I'm [Empowered], they
   * have +N [M] instead." (Rage Amplifier) or as an [Empowered] gate whose
   * inactive branch grants nothing (Aurok General: `amount: 0`).
   */
  readonly amountWhenEmpowered?: number;
  /**
   * Target-side filter printed by the card:
   *  - "buffed"    — only Units that currently carry a [Buff] resource
   *                  (buffs.ts::hasBuff: `sourceEntityId === "buff"`).
   *  - "empowered" — only Units with the [Empowered] status (443.1.a).
   * Omitted = every Unit in scope receives the aura.
   */
  readonly targetMustBe?: "buffed" | "empowered";
  /**
   * Source-side XP gate: "[Level N][>] Your units have +N [M]." (unl-191-219 /
   * unl-231-219). 824.1.b.1 / 824.1.c: the clause is active while the SOURCE's
   * controller has N or more XP, read live from `state.players[id].xp` on every
   * evaluation. A source with no controller (an Uncontrolled Battlefield,
   * 190.6.b) can never satisfy the gate.
   */
  readonly minControllerXp?: number;
  /**
   * Source-side rune-count gate: "While you have N+ runes, I have +N [M]."
   * (Master Yi, Meditative ogs-004-024). The clause is active while the
   * SOURCE's controller has N or more runes ON THE RUNE BOARD —
   * `PlayerState.runeBoard` (types.ts: "Channeled runes on the board"). Runes
   * still in `runeDeck` do not count, and an opponent's runes never count.
   * Read live on every evaluation, so channeling or losing a rune flips the
   * aura on the very next read with no stored bookkeeping (652.2.c).
   * A source with no controller (Uncontrolled Battlefield, 190.6.b) can never
   * satisfy the gate.
   */
  readonly minControllerRunes?: number;
  /**
   * Per-match count (FAM-MIGHT predicate layer): "I have +N [M] for each …"
   * (Petal Pixie, Spiderling). The aura's `amount` is multiplied by the number
   * of matching objects read live from the Board when the bonus is derived
   * (652.2.c — nothing is stored). Only meaningful with `scope: {kind: "self"}`
   * on a Board source; without `perMatch` the aura contributes `amount` once.
   */
  readonly perMatch?: PerMatchCount;
}

/**
 * Closed vocabulary of "for each …" counts a self-scoped aura can multiply by.
 *
 *  - "friendlyKeywordUnitsAtSourceBattlefield": "each of your units with
 *    [K] at my battlefield" (Petal Pixie, keyword "Temporary"). Counts the
 *    source's controller's face-up Units at the SAME Battlefield that carry the
 *    keyword (printed or granted; the source itself counts when it qualifies).
 *    A source in the Base is not "at my battlefield" and counts nothing (117.x
 *    "battlefield" vs Base, 107.4).
 *  - "otherSameNameUnitsHere": "each other unit you control here with my name"
 *    (Spiderling). Counts the controller's OTHER face-up Units at the same
 *    location (same Battlefield, or both in the Base) whose card name equals the
 *    source's. Name = the part of the entityId before "::" (the printing-
 *    independent card name; alternate-art printings share it).
 *
 * Face-down Units (811.1.c.1) are never counted: they print no active text and
 * their name/keywords are not public.
 */
export type PerMatchCount =
  | { readonly kind: "otherExhaustedFriendlyUnits" }
  | { readonly kind: "controllerTokenUnits" }
  | { readonly kind: "sourceEmpowerStacks" }
  | { readonly kind: "controllerTrash" }
  | { readonly kind: "friendlyKeywordUnitsAtSourceBattlefield"; readonly keyword: string }
  | { readonly kind: "otherSameNameUnitsHere" };

// ─── Aura sources ───────────────────────────────────────────

/**
 * Where an aura source lives. A board source is a CardInstance; the other two
 * kinds are sources the Board enumerator never yields:
 *
 *  - "legendZone"  — the Legend Zone card (174.6). Legends are NOT Permanents
 *    (175) and are not at a Location (107.4), so a Legend source is never
 *    "here" and never counts as "another unit here".
 *  - "battlefield" — the Battlefield OBJECT itself (170.8). It has no
 *    CardInstance (BattlefieldState carries only `cardEntityId`); its "you" is
 *    the Battlefield's Controller (190.6.d).
 */
export type AuraSourceKind = "board" | "legendZone" | "battlefield";

/**
 * A derived, never-stored description of one object that can print a static
 * aura. Built fresh from GameState on every read, exactly like the auras
 * themselves: a source that leaves, changes controller or changes XP simply
 * stops being enumerated (652.2.c / 190.6.a / 824.1.c).
 */
export interface AuraSource {
  readonly kind: AuraSourceKind;
  readonly entityId: string;
  /** 190.6.d: a Battlefield with no Controller has null, and its friendly
   *  scopes match nobody (190.6.b). */
  readonly controllerId: PlayerId | null;
  readonly battlefieldIndex?: number;
  /** The instance for `kind: "board"` sources; absent for the other kinds. */
  readonly instance?: CardInstance;
  /** 443.1.a live status, read from the instance; false for non-instances. */
  readonly empowered: boolean;
  /** 811.1.c.1: a face-down source prints no active text. */
  readonly hidden: boolean;
  /** 172: whether the source is itself a Unit (drives "including me"). */
  readonly isUnit: boolean;
}

/**
 * entityId → static auras printed by that permanent. Populated once at module
 * load by cards-permanent-modifier.ts; empty for every other entity. The map
 * never changes during a game, so the derived result is deterministic.
 */
const AURAS = new Map<string, readonly PermanentMightAura[]>();

/** Read-only snapshot for the execution-table fingerprint (execution-table-sources.ts). */
export function permanentMightAuraTableEntries(): readonly (readonly [string, readonly PermanentMightAura[]])[] {
  return [...AURAS.entries()];
}

/** Register the static auras for one rules entity (idempotent). */
export function registerPermanentMightAura(
  entityId: string,
  auras: readonly PermanentMightAura[],
): void {
  AURAS.set(entityId, Object.freeze([...auras]));
}

/** The registered auras for an entity (empty array when none). */
export function permanentMightAurasFor(
  entityId: string,
): readonly PermanentMightAura[] {
  return AURAS.get(entityId) ?? AURAS.get(LEGACY_DEFINITION_ALIASES[entityId] ?? entityId) ?? [];
}

/**
 * Total static/permanent Might bonus for `unitInstanceId`, derived from the
 * current Board.
 *
 * Returns 0 when the instance is not a Unit on the Board. The result may be
 * negative if a future registered card prints a negative static modifier;
 * `effects.ts::effectiveMight` performs the single final `Math.max(0, …)`
 * clamp, so this function must NOT clamp independently.
 */
export function permanentMightBonus(
  state: GameState,
  unitInstanceId: string,
): number {
  const target = findBoardUnit(state, unitInstanceId);
  if (!target || !isUnitInstance(target) || target.hidden) return 0;

  let total = 0;
  for (const source of boardAuraSources(state)) {
    if (source.hidden) continue; // 811: face-down cards have no active text
    if (!sourceMeetsXpGate(state, source)) continue; // 824.1.b.1 / 824.1.c
    for (const aura of permanentMightAurasFor(source.entityId)) {
      if (auraApplies(aura, source, target, state)) {
        const multiplier = aura.perMatch === undefined ? 1 : perMatchCount(state, source, aura.perMatch);
        total += auraAmount(aura, source) * multiplier;
      }
    }
  }
  // 317.2 / 479.4: StaticSpec `modifyMight` statics join the same derived sum, so
  // effectiveMight and the copy-layer path (layers.ts) both pick them up.
  if (hasRegisteredStaticSpecs()) {
    total += derivedStaticMightBonus(state, target, registeredStaticSpecs);
  }
  return total;
}

/**
 * Source-side gates, read live from the source's controller:
 *  - 824.1.b.1 / 824.1.c: a "[Level N][>]" clause is active while the
 *    controller has N or more XP.
 *  - "While you have N+ runes" (Master Yi, Meditative ogs-004-024) is active
 *    while the controller has N or more runes on the Rune Board
 *    (`PlayerState.runeBoard`; runes still in `runeDeck` do not count, and the
 *    opponent's runes never count).
 * No activation state is stored, so an XP gain/loss or a rune channel/removal
 * flips the aura on the very next read. A source with no controller
 * (Uncontrolled Battlefield, 190.6.b) never meets a gate. A source with no
 * gate at all (`gate === 0`) is always active.
 */
function sourceMeetsXpGate(state: GameState, source: AuraSource): boolean {
  const auras = permanentMightAurasFor(source.entityId);
  const xpGate = Math.min(...auras.map((aura) => aura.minControllerXp ?? 0));
  const runeGate = Math.min(...auras.map((aura) => aura.minControllerRunes ?? 0));
  if (xpGate === 0 && runeGate === 0) return true;
  if (source.controllerId === null) return false;
  const player = state.players[source.controllerId];
  if (xpGate > 0 && (player?.xp ?? 0) < xpGate) return false;
  if (runeGate > 0 && (player?.runeBoard.length ?? 0) < runeGate) return false;
  return true;
}

/**
 * Delta granted by one aura from `source` right now. `[Empowered]` is a live
 * status on the source (443.1.a), so "…they have +2 instead" flips on and off
 * with the status and needs no stored bookkeeping.
 */
function auraAmount(aura: PermanentMightAura, source: AuraSource): number {
  if (source.empowered && aura.amountWhenEmpowered !== undefined) {
    return aura.amountWhenEmpowered;
  }
  return aura.amount;
}

/**
 * FAM-MIGHT per-match count for one self-scoped aura: how many Board objects
 * the source's "for each …" clause currently counts. Pure read of GameState;
 * never mutates and never calls effectiveMight() (no recursion). A non-Board
 * source (Legend / Battlefield) counts nothing.
 */
function perMatchCount(
  state: GameState,
  source: AuraSource,
  spec: PerMatchCount,
): number {
  if (source.kind !== "board") return 0;
  const src = source.instance as CardInstance;
  if (source.hidden) return 0;
  let count = 0;
  switch (spec.kind) {
    case "sourceEmpowerStacks": return empowerStackCount(src);
    case "controllerTrash": return state.players[src.controllerId].trash.length;
    case "otherExhaustedFriendlyUnits": return countExhaustedFriendlyUnits(state, src.controllerId, src.instanceId);
    case "controllerTokenUnits":
      for (const unit of boardUnits(state)) {
        if (unit.controllerId === src.controllerId && !unit.hidden && isUnitInstance(unit) && isTokenUnit(unit)) count++;
      }
      return count;
    case "friendlyKeywordUnitsAtSourceBattlefield": {
      // "at my battlefield": the source itself must be at a Battlefield.
      if (src.zone !== "battlefield" || src.battlefieldIndex === undefined) return 0;
      for (const unit of boardUnits(state)) {
        if (!isUnitInstance(unit) || unit.hidden) continue;
        if (unit.controllerId !== src.controllerId) continue;
        if (unit.zone !== "battlefield" || unit.battlefieldIndex !== src.battlefieldIndex) continue;
        if (hasKeyword(state, unit, spec.keyword)) count += 1;
      }
      return count;
    }
    case "otherSameNameUnitsHere": {
      const name = boardCardName(src, state);
      for (const unit of boardUnits(state)) {
        if (unit === src) continue;
        if (!isUnitInstance(unit) || unit.hidden) continue;
        if (unit.controllerId !== src.controllerId) continue;
        if (!sameLocation(src, unit)) continue;
        if (boardCardName(unit, state) === name) count += 1;
      }
      return count;
    }
  }
}

function auraApplies(
  aura: PermanentMightAura,
  source: AuraSource,
  target: CardInstance,
  state: GameState,
): boolean {
  if (!isUnitInstance(target)) return false;
  if (!scopeIncludes(aura.scope, source, target, state)) return false;
  return targetQualifies(aura, target);
}

/** Membership test: does `scope` put `target` inside `source`'s affected set? */
function scopeIncludes(
  scope: PermanentMightScope,
  source: AuraSource,
  target: CardInstance,
  state: GameState,
): boolean {

  // vocabularies below remain plain strings so every existing registration
  // keeps its exact shape.
  if (typeof scope !== "string") {
    return groupScopeIncludes(scope, source, target, state);
  }
  // 175 / 107.4: a Legend is not a Permanent and has no Location. Only the
  // Board-wide shapes below make sense for a non-instance source; every
  // location-scoped or "other/self" shape is about Board objects, so a Legend
  // or Battlefield source matches none of them.
  if (source.kind !== "board") {
    return scope === "allFriendlyUnits" && source.controllerId === target.controllerId;
  }
  const src = source.instance as CardInstance;
  switch (scope) {
    case "otherFriendlyUnitsHere":
      return (
        src !== target &&
        source.controllerId === target.controllerId &&
        sameLocation(src, target)
      );
    case "otherFriendlyUnits":
      // "Other friendly units have +N [M]." — Board-wide: no "here" word, so
      // Base and every Battlefield count, and only "other" excludes the source.
      return src !== target && source.controllerId === target.controllerId;
    case "allFriendlyUnits":
      // "Your units have +N [M]." / "…(including me)" — the source is included
      // when it is itself a Unit; a Gear/Legend source simply never matches the
      // `source !== target` question because it is not a Unit target.
      return source.controllerId === target.controllerId;
    case "otherFriendlyUnitsAt":
      // "Other friendly units at my battlefield have +N [M]." — the Base is not
      // a battlefield, so a source in the Base affects nobody; at a Battlefield
      // only that same Battlefield's other friendly Units are included.
      return (
        src !== target &&
        source.controllerId === target.controllerId &&
        src.zone === "battlefield" &&
        target.zone === "battlefield" &&
        src.battlefieldIndex !== undefined &&
        src.battlefieldIndex === target.battlefieldIndex
      );
    case "selfWhileAnotherFriendlyUnitHere": {
      if (src !== target || source.controllerId !== target.controllerId) {
        return false;
      }
      // 175: only BOARD Units can be "another friendly unit here" — a Legend
      // or a Battlefield never satisfies this, which is why boardUnits() is
      // the right enumerator here and not boardAuraSources().
      for (const other of boardUnits(state)) {
        if (other === target || other.hidden) continue;
        if (!isUnitInstance(other)) continue;
        if (other.controllerId !== target.controllerId) continue;
        if (sameLocation(other, target)) return true;
      }
      return false;
    }
  }
}

/**
 * Membership test for the Round 84 E2 parameterised group scopes.
 *
 * Both shapes are friendly-only and include the source when it itself meets
 * the group condition — the printed "…(including me)" wording (Rumble
 * Scrapper) is the natural semantics of "Your {group} units", exactly like
 * `allFriendlyUnits`.
 */
function groupScopeIncludes(
  scope: PermanentMightGroupScope,
  source: AuraSource,
  target: CardInstance,
  state: GameState,
): boolean {
  // 170.8 / 190.6.d: a Battlefield's "here" is defined by location, not by the
  // source's controller, so this shape is decided before the friendly gate.
  if (scope.kind === "unitsAtSourceBattlefield") {
    if (source.kind !== "battlefield") return false;
    if (!isUnitInstance(target) || target.hidden) return false;
    if (target.zone !== "battlefield") return false;
    if (target.battlefieldIndex !== source.battlefieldIndex) return false;
    if (scope.supertype !== undefined && target.supertype !== scope.supertype) return false;
    if (scope.controller === "friendly") {
      // 190.6.b / 190.6.d: no Controller ⇒ "you" refers to no one.
      if (source.controllerId === null) return false;
      if (target.controllerId !== source.controllerId) return false;
    }
    if (scope.tag !== undefined && !hasSourceTag(state, target, scope.tag)) {
      return false;
    }
    if (scope.tags !== undefined && !scope.tags.some((tag) => hasSourceTag(state, target, tag))) {
      return false;
    }
    return true;
  }
  // Round 85: "While I'm attacking or defending alone …" — the affected set is
  // the source alone, and the condition is the source's live combat posture.
  if (scope.kind === "selfWhileCombat") {
    if (source.kind !== "board") return false;
    const src = source.instance as CardInstance;
    if (src !== target) return false;
    if (source.controllerId !== target.controllerId) return false;
    if (!isUnitInstance(target) || target.hidden) return false;
    return combatPostureHolds(state, target, scope.condition);
  }
  // B2: "While a friendly unit defends alone, it gets +N [M]." — every friendly
  // Unit is judged on its own posture with the same predicate as
  // `selfWhileCombat`. A Legend (174.6) or Board source is allowed; a
  // Battlefield source and an Uncontrolled source (190.6.b) reach nobody.
  if (scope.kind === "friendlyUnitsWhileCombat") {
    if (source.kind === "battlefield" || source.controllerId === null) return false;
    if (source.controllerId !== target.controllerId) return false;
    if (!isUnitInstance(target) || target.hidden) return false;
    return combatPostureHolds(state, target, scope.condition);
  }
  // Round 85: "I have +N [M]." — the affected set is the source alone, with no
  // combat-posture condition, so it applies in the Base as well as at a
  // Battlefield (the printed text has no "here" word). Conditions printed
  // alongside ("While you have 8+ runes, …") are aura-level gates evaluated
  // before this function, not part of scope membership.
  if (scope.kind === "self") {
    if (source.kind !== "board") return false;
    const src = source.instance as CardInstance;
    if (src !== target) return false;
    if (source.controllerId !== target.controllerId) return false;
    return isUnitInstance(target) && !target.hidden;
  }
  // Kennen, Keeper of Balance: "While there's a stunned enemy unit here, I have
  // +2 [M]." — the affected set is the source alone; the condition is the live
  // `stunnedEnemyUnitHere` predicate evaluated at the source's location.
  if (scope.kind === "selfWhileStunnedEnemyHere") {
    if (source.kind !== "board") return false;
    const src = source.instance as CardInstance;
    if (src !== target) return false;
    if (source.controllerId !== target.controllerId) return false;
    if (!isUnitInstance(target) || target.hidden) return false;
    return stunnedEnemyUnitHere(state, target);
  }
  // Every remaining shape is friendly-only and needs a Board instance.
  if (source.kind !== "board") return false;
  const src = source.instance as CardInstance;
  if (source.controllerId !== target.controllerId) return false;
  if (scope.range === "here" && !sameLocation(src, target)) return false;
  switch (scope.kind) {
    case "friendlyUnitsWithTag":
      // "Your Mechs have +N [M]." Tags are printed characteristics read from
      // the instance (`CardInstance.tags`, 187.1–187.11). Exact match: the
      // pinned pool spells traits capitalised ("Mech", "Fae"), and every
      // existing tag reader (`cost-modification.ts`) compares the same way.
      return cardTagsOf(target, state).includes(scope.tag);
    case "friendlyTokenUnits":
      // "Your token units have +N [M]." A token is a Game Object, not a card
      // (185.1); `CardInstance` deliberately has no `isToken` flag (types.ts),
      // so identity is the documented engine convention: every token instance
      // ID is allocated as `token-<n>` by tokens.ts::allocateTokenInstanceIds.
      return isTokenUnit(target);
  }
}

/**
 * Shared combat-posture predicate (`selfWhileCombat` and
 * `friendlyUnitsWhileCombat`): is `unit` currently in the printed posture?
 *  - Only a contested Battlefield is a Combat location (807.1.d / 814.1.a); a
 *    Unit in the Base is neither Attacker nor Defender.
 *  - 807.1.d Attacker = the Unit's controller holds `bf.attackerId`;
 *    814.1.a Defender = the Unit's controller holds `bf.defenderId`.
 *  - "Alone" = no other friendly Unit at the same Battlefield.
 * The caller has already decided that `unit` is a visible Unit in scope.
 */
function combatPostureHolds(
  state: GameState,
  unit: CardInstance,
  condition: CombatPostureCondition,
): boolean {
  if (unit.zone !== "battlefield" || unit.battlefieldIndex === undefined) {
    return false;
  }
  const bf = state.battlefields[unit.battlefieldIndex];
  if (!bf || !bf.contested) return false;
  const attacking = bf.attackerId === unit.controllerId;
  const defending = bf.defenderId === unit.controllerId;
  switch (condition) {
    case "attackingAlone":
      return attacking && !hasOtherFriendlyUnitHere(state, unit);
    case "defendingAlone":
      return defending && !hasOtherFriendlyUnitHere(state, unit);
    case "attackingWithAnother":
      return attacking && hasOtherFriendlyUnitHere(state, unit);
  }
}

/**
 * Round 85 — is there another friendly Unit at `unit`'s Battlefield?
 *
 * Local read-only copy of the "another friendly unit here" enumeration used by
 * `selfWhileAnotherFriendlyUnitHere`. It deliberately does NOT import
 * `effects.ts`, which imports this module (a runtime cycle for a five-line
 * predicate). The designation semantics it mirrors are:
 *  - 807.1.d  Attacker = the Unit's controller holds `bf.attackerId`;
 *  - 814.1.a  Defender = the Unit's controller holds `bf.defenderId`.
 * Face-down Units (811.1.c.1) are excluded: they print no active text and are
 * not a "unit" for the alone/count check, matching the fixed string scope.
 */
function hasOtherFriendlyUnitHere(
  state: GameState,
  unit: CardInstance,
): boolean {
  if (unit.battlefieldIndex === undefined) return false;
  for (const other of boardUnits(state)) {
    if (other === unit) continue;
    if (other.hidden) continue;
    if (!isUnitInstance(other)) continue;
    if (other.controllerId !== unit.controllerId) continue;
    if (!sameLocation(other, unit)) continue;
    return true;
  }
  return false;
}

/**
 * Trial tag read for battlefield scopes ("Units here with [Tank] have +N [M]",
 * Kinkou Temple ven-159-166). Traits come from the instance and keyword
 * predicates use the same live characteristic as other rule consumers.
 */
function hasSourceTag(
  state: GameState,
  target: CardInstance,
  tag: string,
): boolean {
  return cardTagsOf(target, state).includes(tag) || hasKeyword(state, target, tag);
}

/** True when this Board Unit is a token Game Object (185.1). */
function isTokenUnit(unit: CardInstance): boolean {
  return unit.instanceId.startsWith("token-");
}

/** Target-side printed filter (`targetMustBe`). */
function targetQualifies(
  aura: PermanentMightAura,
  target: CardInstance,
): boolean {
  switch (aura.targetMustBe) {
    case undefined:
      return true;
    case "buffed":
      return hasBuffModifier(target);
    case "empowered":
      return target.empowered === true;
  }
}

/**
 * Local copy of buffs.ts::hasBuff. The real helper lives in buffs.ts, which
 * imports effects.ts, which imports this module — importing it back would
 * close a runtime cycle for a three-line predicate. The shape checked here is
 * the one buffs.ts::buffUnit writes: a Might modifier with
 * `sourceEntityId === "buff"` (143.2.c).
 */
function hasBuffModifier(unit: CardInstance): boolean {
  return (unit.modifiers ?? []).some(
    (mod) =>
      mod.stat === "might" && mod.sourceEntityId === "buff" && mod.amount > 0,
  );
}

/** "Here" = the same Base or the same Battlefield index. */
function sameLocation(a: CardInstance, b: CardInstance): boolean {
  if (a.zone === "base" && b.zone === "base") return true;
  return (
    a.zone === "battlefield" &&
    b.zone === "battlefield" &&
    a.battlefieldIndex !== undefined &&
    a.battlefieldIndex === b.battlefieldIndex
  );
}

function findBoardUnit(
  state: GameState,
  unitInstanceId: string,
): CardInstance | undefined {
  for (const unit of boardUnits(state)) {
    if (unit.instanceId === unitInstanceId) return unit;
  }
  return undefined;
}

function* boardUnits(state: GameState): Generator<CardInstance> {
  for (const player of state.players) {
    for (const card of player.base) yield card;
  }
  for (const battlefield of state.battlefields) {
    for (const unit of battlefield.units) yield unit;
  }
}

/**
 * Every object that can currently print a static aura: the Board sources
 * `boardUnits()` yields, plus the two source kinds that enumeration never
 * covered — the Legend Zone card (174.6) and the Battlefield object itself
 * (170.8 / 190.6).
 *
 * `boardUnits()` is deliberately NOT widened (175: a Legend is not a
 * Permanent and is not "here"), so every location-scoped and "another unit
 * here" scope keeps its exact previous behaviour.
 */
export function* boardAuraSources(state: GameState): Generator<AuraSource> {
  for (const player of state.players) {
    for (const card of player.base) yield* instanceSources(state, card);
    for (const legendCard of legendSourcesOf(player)) {
      yield {
        kind: "legendZone",
        entityId: legendCard.entityId,
        controllerId: player.id,
        empowered: legendCard.empowered === true,
        hidden: legendCard.hidden === true,
        isUnit: isUnitInstance(legendCard),
      };
    }
  }
  for (const battlefield of state.battlefields) {
    for (const unit of battlefield.units) yield* instanceSources(state, unit);
    yield {
      kind: "battlefield",
      entityId: battlefield.cardEntityId,
      // 190.6.b/190.6.d: may be null; friendly scopes then match nobody.
      controllerId: battlefield.controllerId,
      battlefieldIndex: battlefield.index,
      empowered: false,
      hidden: false,
      isUnit: false,
    };
  }
}

function* instanceSources(state: GameState, card: CardInstance): Generator<AuraSource> {
  for (const entityId of rulesTextSources(state, card)) yield {
    kind: "board",
    entityId,
    controllerId: card.controllerId,
    battlefieldIndex: card.battlefieldIndex,
    instance: card,
    empowered: card.empowered === true,
    hidden: card.hidden === true,
    isUnit: isUnitInstance(card),
  };
}

/**
 * The Legend Zone cards of one player (Champion first, then created).
 *
 * 107.4.d.1 / 174.2.b: legends Created during play are in the same zone and
 * print their static auras just like the Champion Legend, so both containers
 * must be enumerated. The enumeration itself lives in `legend-zone.ts`, the one
 * shared reader, so this module never grows a second copy of the array.
 */
export function legendSourcesOf(player: PlayerState): readonly CardInstance[] {
  return legendZoneCardsOf(player);
}
