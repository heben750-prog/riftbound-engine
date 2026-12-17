/**
 * G2 — new primitives for the prod-b2 batch (files kept separate from the shared
 *
 * PRIMITIVE 1 — counted static Assault ("I have [Assault] equal to the number of …").
 *
 *   Ancient Warmonger (Chaos Unit):            "I have [Assault] equal to the number of
 *       enemy units here."
 *   Repair Specialist (Body Unit):             "I have [Assault] equal to the number of
 *       gear you control."
 *
 * Why a new seam: `AssaultAuraSpec` (carddefs.ts) carries a FIXED `amount` per source,
 * and `assaultValue` (effects.ts) reads only printed Assault, `modifiers` and aura /
 * Equipment totals. Neither can express an amount computed from the board at read time.
 * This primitive adds exactly that term, and is read LIVE on every `assaultValue` call so
 * it follows the board (807.2: Assault values are summed; 807.1.b: Assault counts only
 * while the Unit is an attacker — that gate stays in the existing combat code and is not
 * repeated here).
 *
 * Counting rules (documented per kind, fail-closed where the text is ambiguous):
 *  - "enemyUnitsHere": Units of ANOTHER controller at the source Unit's own Battlefield.
 *    A Unit at a Base has no "here" Battlefield, so it counts 0 (Base is not a Battlefield).
 *  - "friendlyGearYouControl": every Gear on the Board whose CONTROLLER is the Unit's
 *    controller, including attached Gear and Gear in either Battlefield container.
 *  - A face-down (hidden) Unit has no active text (811), so it never counts a value.
 *
 * Storage: the spec is plain data on the CardDefinition (`assaultCount`); nothing is written
 * to GameState, so the count is never stored and cannot go stale.
 */
import { isUnitInstance } from "./unit-type.js";
import type { GameState, CardInstance } from "./types.js";
import { getCardDefinition } from "./carddefs.js";
import { friendlyGearCount } from "./gear.js";
import { rulesTextSources } from "./copyable-keywords.js";

/** Which board population the Unit counts (see module header). */
export type AssaultCountKind = "enemyUnitsHere" | "friendlyGearYouControl";

/** `CardDefinition.assaultCount` — "I have [Assault] equal to the number of …". */
export interface AssaultCountSpec {
  readonly count: AssaultCountKind;
}

/**
 * Live Assault granted by a counted static Assault clause on `unit` (807.2). Zero for
 * any card whose definition does not carry `assaultCount`, so every pre-existing Unit is
 * unaffected (byte-identical Assault values).
 */
export function assaultCountTotal(state: GameState, unit: CardInstance): number {
  if (!isUnitInstance(unit) || unit.hidden) return 0;
  let total = 0;
  for (const id of rulesTextSources(state, unit)) {
    const spec = getCardDefinition(id)?.assaultCount;
    if (!spec) continue;
    if (spec.count === "enemyUnitsHere") {
      const field = unit.zone === "battlefield" && unit.battlefieldIndex !== undefined ? state.battlefields[unit.battlefieldIndex] : undefined;
      total += field?.units.filter(enemy => !enemy.hidden && enemy.controllerId !== unit.controllerId).length ?? 0;
    } else total += friendlyGearCount(state, unit.controllerId);
  }
  return total;
}
