/**
 * Round 18 Stream C — printed [Accelerate] additional cost.
 *
 * [Accelerate] (Core Rules 2026-07-16, keyword frame):
 *   "You may pay [1][Fury rune] as an additional cost to have me enter ready."
 *
 * The keyword is an OPTIONAL additional cost paid during the steps of playing
 * the Unit (355.1.a / 356.1). Paying it does NOT change the card's printed
 * cost; it adds `energy` Energy plus ONE Power of the designated Domain
 * (`powerDomain`). Not paying it leaves the ordinary play unchanged (the Unit
 * enters exhausted, 143.4).
 *
 * This module is deliberately a pure data table plus a predicate: the play
 * path (actions.ts) is the SINGLE place that turns the table entry into a
 * payable CostSpec, so enumeration, validation and apply all read the same
 * values.
 *
 * Round 84 E7 — the table is now a REGISTRY, not a frozen literal:
 *  - `registerAccelerateCost(entityId, cost)` is the public seam for a newly
 *    implemented printed-[Accelerate] card; `cards-accelerate.ts` /
 *    `cards-*.ts` own the card data and call it.
 *  - The printed literal seeded below is unchanged (same entity ids, same
 *    values), so every existing read point keeps its exact semantics.
 *  - The table is read-only AFTER initialization: `ACCELERATE_COSTS` is a
 *    read-only view over the private store, so any external `set`, `delete`,
 *    `Object.defineProperty` or `Object.freeze` on it throws instead of
 *    silently mutating (or silently blocking) the registry. Only the
 *    registration function writes, and it never overwrites an entry.
 */

export interface AccelerateCost {
  /** Additional Energy component (printed reminder: [1]). */
  readonly energy: number;
  /** Domain of the ONE additional Rune/Power component. */
  readonly powerDomain: string;
}

/** Error prefix shared by every rejection in this module. */
const PREFIX = "accelerate";

/**
 * Read-only view over a privately-owned registry object.
 *
 * The view forwards reads (index access, `Object.keys`, `in`,
 * `hasOwnProperty`) to `table`, which stays writable for the registration
 * functions declared in this module. Every write-shaped trap throws, so the
 * exported table can be neither edited nor frozen ("initialized then
 * read-only") while remaining live for later registrations.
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

/**
 * entityId → additional cost. Only cards whose printed text is [Accelerate]
 * (with the standard reminder) appear here. Cards with other printed text are
 * intentionally NOT listed, even if their text mentions the word.
 *
 * Seeded with the printed literal (unchanged); grown only through
 * `registerAccelerateCost`.
 */
const accelerateCosts: Record<string, AccelerateCost> = {
  "Blazing Scorcher::Unit": Object.freeze({ energy: 1, powerDomain: "Fury" }),
};

/** Read-only snapshot for the execution-table fingerprint (execution-table-sources.ts). */
export function accelerateCostTableEntries(): readonly (readonly [string, AccelerateCost])[] {
  return Object.entries(accelerateCosts);
}

function validateAccelerateCost(entityId: string, cost: AccelerateCost): AccelerateCost {
  if (typeof entityId !== "string" || entityId.length === 0) {
    throw new Error(`${PREFIX}: invalid entityId for Accelerate cost: ${String(entityId)}`);
  }
  const energy = cost?.energy;
  // 355.1.a / 356.1: the additional cost is 1 Energy + 1 Rune today; a
  // non-integer or negative Energy component has no printed representation.
  if (typeof energy !== "number" || !Number.isInteger(energy) || energy < 0) {
    throw new Error(`${PREFIX}: invalid Accelerate cost.energy for ${entityId}: ${String(energy)}`);
  }
  const powerDomain = cost?.powerDomain;
  if (typeof powerDomain !== "string" || powerDomain.length === 0) {
    throw new Error(`${PREFIX}: invalid Accelerate cost.powerDomain for ${entityId}: ${String(powerDomain)}`);
  }
  return Object.freeze({ energy, powerDomain });
}

/**
 * Register the printed [Accelerate] additional cost for one card entity.
 * Fail-loud on duplicates or malformed costs — never silently overwrite.
 */
export function registerAccelerateCost(entityId: string, cost: AccelerateCost): void {
  if (Object.prototype.hasOwnProperty.call(accelerateCosts, entityId)) {
    throw new Error(`${PREFIX}: Accelerate cost already registered for ${entityId}`);
  }
  // Write through the private store, never through the read-only view.
  accelerateCosts[entityId] = validateAccelerateCost(entityId, cost);
}

/**
 * entityId → additional cost, as a read-only view over the live registry.
 * Existing read points (`ACCELERATE_COSTS[entityId]`) keep working unchanged
 * and now also see cards added by `registerAccelerateCost`.
 */
export const ACCELERATE_COSTS: Readonly<Record<string, AccelerateCost>> =
  readOnlyRegistryView(accelerateCosts, "ACCELERATE_COSTS");

/** True iff this entity has a printed [Accelerate] additional cost. */
export function isAccelerateCard(entityId: string): boolean {
  return Object.prototype.hasOwnProperty.call(ACCELERATE_COSTS, entityId);
}

/** Printed [Accelerate] additional cost of an entity, or undefined if none. */
export function accelerateCostOf(entityId: string): AccelerateCost | undefined {
  if (!isAccelerateCard(entityId)) return undefined;
  return ACCELERATE_COSTS[entityId];
}
