/**
 * Gear entry-state semantics — rule 149.1 default + the printed per-card
 * "This enters exhausted." replacement.
 *
 * RULES
 *  - 149.1: "Gear enter play Ready." That is every Gear's DEFAULT entry state.
 *  - 143.4: "Units enter the Board exhausted." — the Unit counterpart. A Gear
 *    that prints "This enters exhausted." replaces its own entry state with
 *    the Unit default; 143.4.a is the same class of clause ("can be altered by
 *    … or similar game effects"). The clause is an ENTRY STATE, not a
 *    post-entry "ready me" trigger (416.1): it decides the state at the instant
 *    the Gear becomes a Board object, exactly like `CardDefinition.entersReady`
 *    does for Units (see `actions.ts::applyPlayUnit`, 143.4 replacement).
 *  - 148.1.a.1: a played Gear enters its controller's Base.
 *  - 435.5: attaching does not modify either card's state — an exhausted Gear
 *    that is then attached stays exhausted, so a [Quick-Draw] attach after an
 *    exhausted entry keeps the entry state.
 *
 * WHY THIS MODULE EXISTS
 *  `actions.ts::applyPlayGear` hardcodes `card.exhausted = false` (149.1) for
 *  EVERY Gear and has no per-definition entry-state field (unlike
 *  `CardDefinition.entersReady` for Units). The two real consumers that print
 *  the clause — Platewyrm Egg (ven-075-166) and Honeyfruit (unl-049-219),
 *  registered by `cards-r78-activated-add.ts` — therefore carry the recorded
 *  gap `supportNotes: "enters-exhausted-not-implemented"`.
 *
 *  This module is the reusable, card-agnostic entry point for that semantic.
 *  It imports only ./types.js and ./carddefs.js (the same dependency floor as
 *  `gear.ts`), so `actions.ts` can call it without a new cycle. The single
 *  integration point is one line in `applyPlayGear` (see
 *  round, so every existing Gear path keeps its exact current behaviour.
 *
 * DECLARATION SHAPE
 *  `entersExhausted?: boolean` on the CardDefinition — the deliberate mirror of
 *  `CardDefinition.entersReady` for Units. Only the literal `true` means
 *  "exhausted"; absent/false means the 149.1 Ready default. A definition
 *  declares it as `GearEntryCardDefinition` (structurally a CardDefinition plus
 *  the optional flag), so the flag reaches the registry without editing
 *  `carddefs.ts`.
 *
 * HASH CHAIN
 *  `compiled-execution.ts::definitionData()` hashes EVERY definition key except
 *  those in NON_SEMANTIC_DEFINITION_KEYS (only `supportNotes`). A new
 *  top-level `entersExhausted` key is therefore inside the chain automatically:
 *  two configs that differ only in that flag cannot share a bindingId, and
 *  `binding.definitionHash` verification keeps working. NO
 *  NON_SEMANTIC_DEFINITION_KEYS entry may be added for it — the flag changes
 *  what actually happens on the board.
 *
 * TOKENS
 *  A Gear TOKEN (Gold, 187.5) is a Game Object without a CardDefinition, and its
 *  entry state is decided in `tokens.ts` (184.1 default, `ready` override,
 *  187.5 printed clause). This module REFUSES an unregistered entity id
 *  instead of defaulting it, so a token can never be routed through the Gear
 *  CARD entry path by mistake.
 */
import type { CardInstance, GameState } from "./types.js";
import { getCardDefinition, type CardDefinition } from "./carddefs.js";
import { clearMarkedDamage } from "./effects.js";
import { assertPlayAllowed } from "./play-lock.js";

/** The printed "This enters exhausted." declaration (149.1 replacement). */
export interface GearEntryDeclaration {
  /**
   * `true` iff the card prints "This enters exhausted." — the Gear analog of
   * `CardDefinition.entersReady` (143.4). Absent/false = 149.1 Ready.
   */
  readonly entersExhausted?: boolean;
}

/** A Gear definition that may carry the entry-state declaration. */
export type GearEntryCardDefinition = CardDefinition & GearEntryDeclaration;

/** The two entry states a Gear can have at the instant it becomes a board object. */
export type GearEntryState = "ready" | "exhausted";

/** 149.1: the default entry state for every Gear that does not print otherwise. */
export const DEFAULT_GEAR_ENTRY_STATE: GearEntryState = "ready";

// ─── Declaration read ────────────────────────────────────────

/**
 * True iff the definition prints "This enters exhausted.". The read is
 * structural (the flag is not in `GearDefinitionData`), so it works for any
 * definition object that carries it — registered or not.
 */
export function gearDeclaresExhaustedEntry(def: CardDefinition): boolean {
  return (def as GearEntryCardDefinition).entersExhausted === true;
}

/**
 * The single source of truth for a Gear's entry state: declared "This enters
 * exhausted." → `"exhausted"`, otherwise 149.1 → `"ready"`.
 *
 * @throws when `def` is missing (a Gear token / unregistered entity id decides
 *         its own entry state in tokens.ts — never silently treated as a card)
 *         or when `def` is not a Gear (Units use 143.4 in `actions.ts`).
 */
export function gearEntryStateFor(def: CardDefinition | undefined): GearEntryState {
  if (def === undefined) {
    throw new Error(
      "gearEntryStateFor: no registered definition — a Gear token (187.5) decides its own entry state in tokens.ts (184.1), it must not use the Gear card entry path",
    );
  }
  if (def.cardType !== "Gear") {
    throw new Error(
      `gearEntryStateFor: ${def.entityId} is a ${def.cardType}, not a Gear — Unit entry state is rule 143.4 (actions.ts::applyPlayUnit)`,
    );
  }
  return gearDeclaresExhaustedEntry(def) ? "exhausted" : DEFAULT_GEAR_ENTRY_STATE;
}

// ─── Entry initialisation ────────────────────────────────────

/**
 * Apply ONLY the entry state to a Gear that is becoming a board object.
 *
 * This is the one line `actions.ts::applyPlayGear` should call in place of its
 * hardcoded `card.exhausted = false` (149.1). It is idempotent and touches
 * nothing but `card.exhausted`; a resolution trace is written ONLY when the
 * card actually declares the replacement, so every pre-existing Gear play keeps
 * a byte-identical `resolutionTraces` (which is part of `stateHash`) and no
 * golden/replay expectation moves.
 *
 * @returns the entry state that was applied (observable for tests/logs).
 * @throws when the definition is missing / not a Gear (see `gearEntryStateFor`)
 *         or when the card is not the Gear the definition describes.
 */
export function applyGearEntryState(
  state: GameState,
  card: CardInstance,
  def: CardDefinition | undefined,
): GearEntryState {
  const entry = gearEntryStateFor(def);
  if (card.cardType !== "Gear") {
    throw new Error(
      `applyGearEntryState: ${card.entityId} is a ${card.cardType}, not a Gear`,
    );
  }
  if (def !== undefined && card.entityId !== def.entityId && getCardDefinition(card.entityId) !== def) {
    throw new Error(
      `applyGearEntryState: definition ${def.entityId} does not match card ${card.entityId}`,
    );
  }
  card.exhausted = entry === "exhausted";
  if (gearDeclaresExhaustedEntry(def as CardDefinition)) {
    state.resolutionTraces.push(`gear-entry:${card.entityId}@${entry} (149.1 replaced by printed clause)`);
  }
  return entry;
}

/**
 * Place a Gear in its controller's Base and apply the declared entry state —
 * the reusable equivalent of the placement block in
 * `actions.ts::applyPlayGear` (148.1.a.1 + 149.1).
 *
 * Caller contract: the card has already been removed from its previous zone
 * (356 — `applyPlayGear` splices it out of hand after payment). This function
 * does not pay costs, does not attach, and does not touch ready/damage state
 * beyond the entry reset that 124.1 requires of a brand-new board object.
 *
 * Attaching afterwards is `gear.ts::attachCardToUnit` (434); 435.5 keeps the
 * entry state, so a declared-exhausted Gear stays exhausted when attached.
 *
 * @returns the applied entry state.
 */
export function enterGearOnBoard(
  state: GameState,
  card: CardInstance,
  def: CardDefinition | undefined,
): GearEntryState {
  // Entry is the one moment a Gear is created on the Board by its controller:
  // a played Gear comes from its owner's hand (148.1.a.1), so controller ===
  // owner here. Refused otherwise rather than stored under the wrong key.
  if (card.controllerId !== card.ownerId) {
    throw new Error(
      `enterGearOnBoard: ${card.instanceId} enters with controller p${card.controllerId} != owner p${card.ownerId}; control changes go through gear.ts::gainControlOfGear (056)`,
    );
  }
  // BRYNHIR-FIX3 — a played Gear entering the Board is a play by its controller (350.1, 383.4.a.1,
  // 317.2.c). Judged before the entry state is written, so a refusal leaves the Gear untouched.
  assertPlayAllowed(state, card.controllerId, card);
  const entry = applyGearEntryState(state, card, def);
  clearMarkedDamage(card);
  card.modifiers = [];
  card.buffs = 0;
  card.zone = "base";
  card.battlefieldIndex = undefined;
  // 056: Base storage is OWNER-keyed. With controller === owner (asserted above)
  // this is the same array the controller uses, so the placement is unchanged.
  const owner = state.players[card.ownerId];
  if (!owner.base.includes(card)) owner.base.push(card);
  return entry;
}
