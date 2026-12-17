/**
 * Shield (Core Rules 2026-07-16, rule 814).
 *
 * - 814.1      Shield is a Passive Ability keyword, present on Units.
 * - 814.1.b    Formatted as "[Shield]" or "[Shield X]".
 * - 814.1.b.2  X is the Shield Value.
 * - 814.1.b.3  An omitted X is 1.
 * - 814.1.c    Functionally: "While I am a defender, I have +X [M]."
 * - 814.1.d    "Defender" is the Defender designation gained during Combat;
 *              in this engine that is BattlefieldState.defenderId (combat.ts::
 *              triggerShowdown), and it lasts exactly as long as the
 *              designation (814.1.d.1 → cleared with contested status at 468.7).
 * - 814.2      Multiple Shield sources on the same Unit sum their Shield Value.
 * - 814.3      Shield (and whether a Unit has Shield) is a characteristic.
 *
 * Shield is a conditional characteristic, not a Might modifier. Printed and
 * granted values are computed live and apply only while the Unit is a defender.
 *
 * Scope: SHIELD_VALUES covers the printed Shield cards registered in this
 * slice. Granted Shield uses a TemporaryModifier so existing 124.1 and
 * 317.2.c cleanup applies without registering the granting card.
 *
 * Round 42 WP-B — Shield from attached Gear (Cloth Armor).
 * A Gear's Effect Text is appended to its Top-Most card's Rules Text
 * (136.2.c / 435.1.c), so "[Shield 2]" printed in Cloth Armor's effect text
 * applies to the bearer: the Unit has Shield while the Gear stays Attached
 * (435.1.d / 137.3.a is the Might-Bonus analogue; detaching stops it).
 * 814.1.a still says Shield is present on Units, so the read is unit-only.
 * GEAR_SHIELD_VALUES is the printed-data registry; the value is summed with
 * every other Shield source by 814.2. Pure derived read — nothing is stored on
 * the bearer, which keeps attach/detach instantaneous with no bookkeeping.
 */
import { isUnitInstance } from "./unit-type.js";
import { rulesTextSources } from "./copyable-keywords.js";
import type { CardInstance, GameState } from "./types.js";
import { keywordCharacteristic } from "./effects.js";
import { attachedGearOf } from "./gear.js";
import { getCardDefinition } from "./carddefs.js";
import { hasTemporary } from "./temporary.js";

/** Black Flame Altar (B1a Battlefield) — its static Shield aura is read here. */
const BLACK_FLAME_ALTAR_SOURCE_ID = "Black Flame Altar::Battlefield";

/**
 * Round 84 E7 — both Shield tables are REGISTRIES now, not frozen literals.
 *
 * The printed literals seeded below are unchanged (same entity ids, same
 * values) and every read point keeps its exact semantics
 * (`SHIELD_VALUES[entityId]`, `shieldValue()`, `shieldValueFromAttachedGear()`).
 * New printed [Shield] cards are added through `registerShieldValue` /
 * `registerGearShieldValue`; duplicates and malformed values fail loud.
 *
 * "Initialized, then read-only": the exported bindings are read-only views
 * over private stores, so an external `set`/`delete`/`defineProperty`/
 * `Object.freeze` throws rather than silently editing (or silently blocking)
 * the registry. Only the registration functions write.
 */

/** Error prefix shared by every rejection in this module. */
const PREFIX = "shield";

/**
 * Read-only view over a privately-owned registry object (same shape as
 * `accelerate.ts`): reads forward to `table`, every write-shaped trap throws.
 */
function readOnlyRegistryView<T extends object>(table: T, label: string): Readonly<T> {
  const reject = (operation: string): never => {
    throw new TypeError(`${PREFIX}: ${label} is read-only after initialization (${operation} rejected)`);
  };
  return new Proxy(table, {
    set: () => reject("set"),
    deleteProperty: () => reject("deleteProperty"),
    defineProperty: () => reject("defineProperty"),
    setPrototypeOf: () => reject("setPrototypeOf"),
    preventExtensions: () => reject("preventExtensions"),
  }) as Readonly<T>;
}

/** 814.1.b.2 / 814.1.b.3: Shield Value is a positive integer, omitted X = 1. */
function validateShieldValue(entityId: string, value: number, label: string): number {
  if (typeof entityId !== "string" || entityId.length === 0) {
    throw new Error(`${PREFIX}: invalid entityId for ${label}: ${String(entityId)}`);
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error(`${PREFIX}: invalid ${label} value for ${entityId}: ${String(value)}`);
  }
  return value;
}

/**
 * entityId registry for printed [Shield]. The value is the printed Shield
 * Value (814.1.b.2); 1 for Stalwart Poro's omitted X (814.1.b.3).
 */
const shieldValues: Record<string, number> = {
  "Stalwart Poro::Unit": 1,
};

/** Read-only snapshot for the execution-table fingerprint (execution-table-sources.ts). */
export function shieldValueTableEntries(): readonly (readonly [string, number])[] {
  return Object.entries(shieldValues);
}

/**
 * Register the printed [Shield] / [Shield X] value for one Unit entity
 * (814.1.b.2 / 814.1.b.3). Fail-loud on duplicates — never overwrite.
 */
export function registerShieldValue(entityId: string, value: number): void {
  if (Object.prototype.hasOwnProperty.call(shieldValues, entityId)) {
    throw new Error(`${PREFIX}: Shield value already registered for ${entityId}`);
  }
  shieldValues[entityId] = validateShieldValue(entityId, value, "Shield");
}

/** entityId → printed Shield Value, read-only view over the live registry. */
export const SHIELD_VALUES: Readonly<Record<string, number>> =
  readOnlyRegistryView(shieldValues, "SHIELD_VALUES");

/** True iff this rules entity prints [Shield]. */
export function isShieldUnit(entityId: string): boolean {
  return Object.prototype.hasOwnProperty.call(SHIELD_VALUES, entityId);
}

/**
 * entityId registry for [Shield X] printed in a Gear's EFFECT TEXT and
 * therefore appended to its bearer (136.2.c / 435.1.c). Value = Shield Value
 * (814.1.b.2). Cloth Armor prints "Shield 2" (sfd-064-221 / opp-064-221).
 */
const gearShieldValues: Record<string, number> = {
  "Cloth Armor::Gear": 2,
};

/** Read-only snapshot for the execution-table fingerprint (execution-table-sources.ts). */
export function gearShieldValueTableEntries(): readonly (readonly [string, number])[] {
  return Object.entries(gearShieldValues);
}

/**
 * Register the printed [Shield X] value carried by a Gear's Effect Text
 * (136.2.c / 435.1.c, 814.1.b.2). Fail-loud on duplicates — never overwrite.
 */
export function registerGearShieldValue(entityId: string, value: number): void {
  if (Object.prototype.hasOwnProperty.call(gearShieldValues, entityId)) {
    throw new Error(`${PREFIX}: Gear Shield value already registered for ${entityId}`);
  }
  gearShieldValues[entityId] = validateShieldValue(entityId, value, "Gear Shield");
}

/** entityId → Effect-Text Shield Value, read-only view over the live registry. */
export const GEAR_SHIELD_VALUES: Readonly<Record<string, number>> =
  readOnlyRegistryView(gearShieldValues, "GEAR_SHIELD_VALUES");

/** True iff this rules entity prints [Shield] in its Gear Effect Text. */
export function isShieldGear(entityId: string): boolean {
  return Object.prototype.hasOwnProperty.call(GEAR_SHIELD_VALUES, entityId);
}

/** Printed Shield Value of a Unit entity, or undefined when it has none. */
export function shieldValueOf(entityId: string): number | undefined {
  if (!isShieldUnit(entityId)) return undefined;
  return SHIELD_VALUES[entityId];
}

/**
 * Shield Value granted to `unit` by the Gear currently Attached to it
 * (136.2.c / 435.1.c, 814.2). Sums every Attached Gear's printed Effect-Text
 * Shield Value; detached/inactive Gear contributes nothing (137.3.a analogue).
 * A Unit is required (814.1.a) — Gear themselves never gain Shield this way.
 * Pure read: no mutation, no caching, so attach/detach takes effect at once.
 */
export function shieldValueFromAttachedGear(state: GameState, unit: CardInstance): number {
  if (!isUnitInstance(unit)) return 0; // 814.1.a
  let total = 0;
  for (const gear of attachedGearOf(state, unit)) {
    total += GEAR_SHIELD_VALUES[gear.entityId] ?? 0;
  }
  return total;
}

/**
 * Static Shield from board sources (814.2): every `shieldAura` source at the
 * Unit's Battlefield with the same controller contributes its amount. Sources
 * are that Battlefield's Units and its Deploy Gear container (830.1.b.3).
 * Face-down sources have no active text (811), so they are skipped. Pure read.
 */
export function shieldAuraTotal(state: GameState, unit: CardInstance): number {
  if (!isUnitInstance(unit)) return 0;
  if (unit.zone !== "battlefield" || unit.battlefieldIndex === undefined) return 0;
  const bf = state.battlefields[unit.battlefieldIndex];
  if (!bf) return 0;
  let total = 0;
  for (const source of [...bf.units, ...(bf.deployGears ?? [])]) {
    if (source.hidden || source.controllerId !== unit.controllerId) continue;
    for (const id of rulesTextSources(state, source)) {
      const aura = getCardDefinition(id)?.shieldAura;
      if (aura && !(aura.excludeSource && source.instanceId === unit.instanceId)) total += aura.amount;
    }
  }
  return total;
}

/**
 * Black Flame Altar — "Units here with [Temporary] have [Shield]." (Shield 1).
 *
 * Battlefield-sourced static Shield (814.2) for the Unit that is ON the Altar's
 * Battlefield right now. Pure derived read: no state, nothing stored, so the
 * aura ends the moment the Unit or the Battlefield leaves (D13/D14 rulings).
 *
 * - 814.1.a: Gear never gain Shield from it, so the source must be a Unit.
 * - D13: a face-down (hidden) card is not "a Unit here" — it is skipped.
 * - D14: [Temporary] is read as the current characteristic, granted or
 *   token-borne, via the unified `hasTemporary` read.
 * - Control does not matter: both players' Temporary Units here qualify.
 */
export function blackFlameAltarShieldBonus(state: GameState, unit: CardInstance): number {
  if (!isUnitInstance(unit)) return 0; // 814.1.a
  if (unit.zone !== "battlefield" || unit.battlefieldIndex === undefined) return 0;
  if (unit.hidden) return 0; // D13: facedown is not Units here
  const bf = state.battlefields[unit.battlefieldIndex];
  if (!bf || bf.cardEntityId !== BLACK_FLAME_ALTAR_SOURCE_ID) return 0;
  if (!bf.units.includes(unit)) return 0;
  return hasTemporary(state, unit) ? 1 : 0;
}

/**
 * The Unit's total Shield Value: printed Shield plus granted values (814.2).
 * An omitted printed X is stored as 1. Pure read — never mutates the Unit.
 */
export function shieldValue(state: GameState, unit: CardInstance): number {
  return isUnitInstance(unit) ? keywordCharacteristic(state, unit, "shield").value : 0;
}

/**
 * Is this Unit currently a defender (814.1.d)?
 *
 * A Unit is a defender iff it is at the contested Battlefield and its
 * controller holds that Battlefield's Defender designation. Mirrors
 * effects.ts::isAttacker: the designation is BattlefieldState.defenderId,
 * set when combat is staged and cleared when it ends (468.7).
 */
export function isDefender(state: GameState, unit: CardInstance): boolean {
  // 814.1.a: only Units can be defenders.
  if (!isUnitInstance(unit)) return false;
  if (unit.zone !== "battlefield" || unit.battlefieldIndex === undefined) return false;
  const bf = state.battlefields[unit.battlefieldIndex];
  if (!bf || !bf.contested || bf.defenderId === null) return false;
  return bf.defenderId === unit.controllerId;
}
