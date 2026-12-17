/**
 * Disarm X (Core Rules 2026-10-09, rule 831).
 *
 * 831.1   Disarm is a Triggered Ability keyword, present on Units.
 * 831.1.b Disarm is an Attack Trigger.
 * 831.1.c Disarm is formatted "Disarm X"; 831.1.c.2 the X is the Disarm Value;
 *         831.1.c.3 an omitted X is presumed to be 1.
 * 831.1.d It is short for "When I attack, give an enemy unit here -X [M] this
 *         turn."
 * 831.1.d.1 Regardless of how many instances of the keyword the unit has, it
 *         triggers ONCE using the TOTAL Disarm Value.
 * 831.2   Printed Disarm and every granted Disarm are summed into that single
 *         value (the 807.2 Assault pattern).
 *
 * Design note (deliberate reuse, no second trigger system): this module owns
 * only the VALUE computation and the effect. The attack trigger itself is
 * detected, queued, finalized and resolved by the EXISTING trigger pipeline
 * (triggers.ts queue entry -> ChainItem -> timing.ts::resolveNewestFinalized),
 * exactly like a printed `when: "attacked"` ability. See
 * triggers.ts::collectTriggeredAbilities for the `triggeredKeyword` branch and
 * timing.ts for the resolution dispatch.
 *
 * Dependency note: imports ./types.js, ./carddefs.js and ./effects.js only.
 * Nothing in the trigger pipeline imports THIS module back except triggers.ts
 * (for detection) and timing.ts (for resolution), both one-directional.
 */
import type { CardInstance, GameState, ModifierDuration, PlayerId } from "./types.js";
import { tokenValue } from "./keyword-characteristic.js";
import { keywordCharacteristic, modifyMight } from "./effects.js";

/** The keyword spelling read from a CardInstance's denormalized keyword list. */
export const DISARM_KEYWORD = "disarm";

/**
 * The Disarm keyword's pipeline identity. A keyword trigger has no
 * CardDefinition `triggeredAbilities` entry, so it travels on its own queue /
 * chain field (`triggeredKeyword`), the same way a token body travels on
 * `tokenGrantedAbilityId` (184.3 / 187.11).
 */
export const DISARM_TRIGGER_KEYWORD = "disarm" as const;

/**
 * The printed Disarm Value (831.1.c / 831.1.c.2 / 831.1.c.3 / 831.1.d.1).
 *
 * Each printed instance contributes its own X (an omitted X is 1), and the
 * instances are SUMMED — 831.1.d.1 forbids one trigger per instance. Pure read:
 * never mutates the Unit. Case-insensitive so both the card-data spelling
 * ("Disarm 2") and the folded census form ("disarm") parse.
 */
export function printedDisarmValue(unit: CardInstance): number {
  return tokenValue(unit.keywords, "disarm");
}

/**
 * The Unit's current Disarm Value (831.1.d.1 / 831.2): printed keywords PLUS
 * every granted Disarm modifier, summed into ONE value.
 *
 * Like Assault (807.3), this is a CHARACTERISTIC of the Unit and is reported
 * whether or not it is currently attacking; only the trigger cares about
 * timing. Never negative — a value of 0 means "no Disarm".
 */
export function disarmValue(state: GameState, unit: CardInstance): number {
  return keywordCharacteristic(state, unit, "disarm").value;
}

/** True when the Unit has any Disarm at all (printed or granted) — 831.3. */
export function hasDisarm(state: GameState, unit: CardInstance): boolean {
  return disarmValue(state, unit) > 0;
}

/**
 * Grant Disarm X to a Unit (831.2 — "granted Disarm by an additional source").
 *
 * Pushes a TemporaryModifier with `stat: "disarm"`; it rides the SAME
 * expiration/reset machinery as every other temporary modifier (317.2.c for
 * "this turn", 124.1/124.2 on leaving the Board) and is summed by
 * disarmValue(). This is the single granting entry point — handlers must not
 * write keyword or modifier fields directly.
 */
export function grantDisarm(
  state: GameState,
  instanceId: string,
  amount: number,
  duration: ModifierDuration,
  sourceEntityId: string,
  sourceInstanceId: string,
): void {
  if (!Number.isInteger(amount) || amount < 1) {
    throw new Error(`grantDisarm: Disarm Value must be a positive integer (got ${amount})`);
  }
  for (const player of state.players) {
    const unit = player.base.find((c) => c.instanceId === instanceId)
      ?? state.battlefields.flatMap((bf) => bf.units).find((c) => c.instanceId === instanceId);
    if (!unit) continue;
    if (!unit.modifiers) unit.modifiers = [];
    unit.modifiers.push({
      stat: "disarm",
      amount,
      duration,
      sourceEntityId,
      sourceInstanceId,
    });
    return;
  }
  throw new Error(`grantDisarm: Unit ${instanceId} not found on the Board (108.3)`);
}

/**
 * The enemy Units a Disarm trigger at this Battlefield may choose from
 * (831.1.d: "an enemy unit HERE"). Hidden (facedown) cards are not Units
 * (355.9.a.3), so they are never candidates. Deterministic array order.
 *
 * An empty result is a legal state, not an error: 055 makes the instruction
 * impossible, and 403.4 removes the ability from the Chain instead of hanging.
 */
export function disarmTargetsAt(
  state: GameState,
  controllerId: PlayerId,
  battlefieldIndex: number,
): CardInstance[] {
  const bf = state.battlefields[battlefieldIndex];
  if (!bf) return [];
  return bf.units.filter(
    (unit) => unit.controllerId !== controllerId && !unit.hidden,
  );
}

/**
 * Resolve ONE Disarm trigger (831.1.d): "give an enemy unit here -X [M] this
 * turn."
 *
 * The negative Might rides the single `modifyMight` entry point (143.2.c) with
 * the `untilEndOfTurn` duration, so it expires with every other "this turn"
 * effect (317.2.c) and is part of semanticStateHash.
 *
 * A target that is gone or no longer qualifies (mistargeted, 359.3.e.5) is a
 * logged no-op — never a substitute choice, and never an error: the ability
 * resolved, its instruction simply cannot be followed (055).
 */
export function resolveDisarmTrigger(
  state: GameState,
  sourceInstanceId: string,
  sourceEntityId: string,
  controllerId: PlayerId,
  targetInstanceId: string | undefined,
  value: number,
  log: (message: string) => void,
): void {
  if (value <= 0) {
    log(`Disarm ${sourceEntityId}: Disarm Value is 0 — no modifier (831.1.d.1)`);
    return;
  }
  if (targetInstanceId === undefined) {
    log(`Disarm ${sourceEntityId}: no enemy unit here — instruction negated (831.1.d / 055)`);
    return;
  }
  const onBoard = state.battlefields
    .flatMap((bf, index) => bf.units.map((unit) => ({ unit, index })))
    .find((entry) => entry.unit.instanceId === targetInstanceId);
  if (!onBoard) {
    log(`Disarm ${sourceEntityId}: target ${targetInstanceId} left the Board — ignored (359.3.e.5 / 055)`);
    return;
  }
  if (onBoard.unit.controllerId === controllerId || onBoard.unit.hidden) {
    log(`Disarm ${sourceEntityId}: target ${targetInstanceId} is not an enemy unit here — ignored (355.9 / 055)`);
    return;
  }
  modifyMight(
    state,
    targetInstanceId,
    -value,
    "untilEndOfTurn",
    sourceEntityId,
    sourceInstanceId,
  );
  log(`Disarm ${sourceEntityId}: ${targetInstanceId} gets -${value} [M] this turn (831.1.d)`);
}
