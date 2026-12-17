/**
 * "For each X" count expressions (read-only).
 *
 * A "for each" clause is NOT a new game state and NOT a characteristic of the
 * source. It is an arithmetic expression inside an instruction: the instruction
 * is executed at resolution (rule 359.3.d) and the count is read from the
 * current Game State at that moment (rule 359.3.e.2 / 359.3.e.12: information
 * is checked as the effect resolves; unavailable objects simply do not count).
 * There is no finalization-time snapshot to persist.
 *
 * Rule 355.5.a also confirms the count itself is not a Choice: effects that
 * operate on objects "based on criteria" (the rule's own example: "Kill all
 * gear") make no target choice. Card definitions therefore compose these
 * functions inside their resolve handler; the engine stores no counter field.
 *
 * Count scope comes only from the printed text:
 *  - "each battlefield you control" → BattlefieldState.controllerId (469/470
 *    control), optional "other" excludes the source Battlefield.
 *  - "each enemy unit there" → Units physically at the chosen Battlefield.
 *  - "each card with this name in your trash" → the CONTROLLER's Trash
 *    (108.2.a: each player has their own Trash).
 *
 * All helpers are PURE with respect to the Game State: they must be usable in
 * legal-action enumeration without side effects.
 */
import { isUnitInstance } from "./unit-type.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { UnsupportedRule } from "./effects.js";
import { baseUnitsControlledBy } from "./base-control.js";

/** Count the entries of `items` that satisfy `predicate`. */
export function countWhere<T>(
  items: readonly T[],
  predicate: (item: T) => boolean,
): number {
  let total = 0;
  for (const item of items) {
    if (predicate(item)) total++;
  }
  return total;
}

/**
 * Battlefields controlled by `playerId` (rules 469/470 control).
 *
 * `exceptIndex` implements the printed word "other" (e.g. Seat of Power's
 * "each other battlefield"). In the only supported Mode of Play (1v1 Duel,
 * rule 487.2) the player has no Allies, so "you or allies control" is exactly
 * the controller's own Battlefields; the team/allies mode is not implemented
 * and is never silently approximated beyond that documented limit.
 */
export function countBattlefieldsControlledBy(
  state: GameState,
  playerId: PlayerId,
  options: { exceptIndex?: number } = {},
): number {
  return countWhere(
    state.battlefields,
    (bf) => bf.controllerId === playerId && bf.index !== options.exceptIndex,
  );
}

/**
 * Units at one Battlefield satisfying `predicate`. BattlefieldState.units is
 * the authoritative on-board container for Units at a Battlefield; Gear are
 * not Units and never live there (rules 148.2 / 435.4).
 */
export function countUnitsAtBattlefield(
  state: GameState,
  battlefieldIndex: number,
  predicate: (unit: CardInstance) => boolean = () => true,
): number {
  const bf = state.battlefields[battlefieldIndex];
  return bf === undefined ? 0 : countWhere(bf.units, predicate);
}

export function countExhaustedFriendlyUnits(state: GameState, controller: PlayerId, exceptId?: string): number {
  return countUnitsOnBoard(state, unit => unit.instanceId !== exceptId && unit.controllerId === controller &&
    unit.exhausted && !unit.hidden && isUnitInstance(unit));
}

/** Units on the whole Board (both players' Bases + every Battlefield). */
export function countUnitsOnBoard(
  state: GameState,
  predicate: (unit: CardInstance) => boolean = () => true,
): number {
  let total = 0;
  // The whole Board is every Base-resident Unit regardless of controller, so
  // the physical arrays are the right scan here (the caller's predicate does
  // the control filtering — see the "friendly units" callers).
  for (const player of state.players) {
    total += countWhere(
      player.base.filter((card) => isUnitInstance(card)),
      predicate,
    );
  }
  for (const bf of state.battlefields) {
    total += countWhere(bf.units, predicate);
  }
  return total;
}

/**
 * Cards in one player's Trash satisfying `predicate` (108.2.a: the Trash
 * belongs to a player). "Cards with this name" compares the printed identity
 * carried by CardInstance.entityId — the rules-entity key, so alternate
 * printings of the same name count together (rule 101/identity model).
 */
export function countCardsInTrash(
  state: GameState,
  playerId: PlayerId,
  predicate: (card: CardInstance) => boolean = () => true,
): number {
  return countWhere(state.players[playerId].trash, predicate);
}

// ─── 359.3.f.2 — when a for-each count is read ──────────────

/**
 * 359.3.f.2: "unless the effect says otherwise", information a for-each clause
 * refers to is read as the effect RESOLVES (359.3.e.2 / 359.3.e.12). An effect
 * that says otherwise ("for each unit that was there when you played this")
 * reads it at TARGETING (i.e. play time, 355.1.a) instead.
 *
 * This is a DECLARATION, not a mechanism: the engine cannot retroactively
 * reconstruct a targeting-time count from the state, so a `targeting` clause
 * must capture its number when the play is committed. `resolveForEach` is the
 * single entry point that enforces WHICH source is used, so a card cannot
 * silently read the wrong one.
 *
 * NO_CONSUMER: no printed card in the current pool needs the override (every
 * implemented for-each reads at resolution — verified: cards-r77-units.ts,
 * cards-r78-tokens.ts, cards-r82-units.ts compose the count helpers directly
 * inside their resolve handler). The interface + contract test exist so the
 * first such card cannot invent its own timing.
 */
export interface ForEachSpec {
  /** Human-readable clause, copied from the printed text. */
  readonly description: string;
  /**
   * When the referenced information is read (359.3.f.2).
   *  - "resolution" (DEFAULT): read the live count as the effect resolves.
   *  - "targeting": read the count captured when the effect's targets were
   *    chosen; requires `targetingCount` to have been populated.
   */
  readonly referenceReadAt?: "resolution" | "targeting";
  /** Resolve-time count. Required when `referenceReadAt` is "resolution". */
  readonly countAtResolution?: () => number;
  /**
   * Play-time count, captured when the targets were committed. Required when
   * `referenceReadAt` is "targeting" — absent means the declaration is
   * incomplete and `resolveForEach` fails loudly instead of reading a stale 0.
   */
  readonly targetingCount?: number;
}

/**
 * Read a for-each count at the time 359.3.f.2 says to read it.
 *
 * Default (absent `referenceReadAt`) is "resolution", so a card that only
 * supplies `countAtResolution` behaves exactly like the pre-WP-D2 handlers.
 * A declaration that cannot be honoured throws `UnsupportedRule` — never a
 * silent 0, which would look like "zero units" and change the effect.
 */
export function resolveForEach(spec: ForEachSpec): number {
  const readAt = spec.referenceReadAt ?? "resolution";
  if (readAt === "targeting") {
    if (spec.targetingCount === undefined) {
      throw new UnsupportedRule(
        "359.3.f.2",
        `for-each "${spec.description}" reads at TARGETING but no targeting-time count was captured`,
      );
    }
    return spec.targetingCount;
  }
  if (spec.countAtResolution === undefined) {
    throw new UnsupportedRule(
      "359.3.f.2",
      `for-each "${spec.description}" reads at RESOLUTION but has no resolution count`,
    );
  }
  return spec.countAtResolution();
}
