/**
 * Restricted resources ("spend this Energy/Power only to …") — M1 plan B.
 *
 * Core Rules 2026-07-16:
 *  - 166: the Rune Pool holds Energy and Power; 167: the pool empties at the
 *    end of each turn / phase — so does every restricted bucket (clearRestrictedPool).
 *  - 163.1 / 163.2: Energy pays numeric costs, Power pays Domain costs; 163.2.b
 *    Universal (rainbow) Power pays any Domain.
 *  - 430.1 / 430.2: an Add ability puts resources into the pool immediately.
 *
 * Design: a restricted unit of resource lives in `PlayerState.restrictedPool`
 * under a flat key `"<energy|power>:<use>[:<domain>]"`. The ordinary
 * `energyPool` / `powerPool` and `payEnergy` / `payPower` are NOT touched: a
 * payment point first PREPAYS the part of its cost the bucket may legally fund
 * (this module), then hands the REMAINDER to the original primitives.
 *
 * Scope (owner defaults, conservative):
 *  - only DIRECT play / activation payments are given a PaymentContext;
 *    additional costs, Deflect, Repeat, Accelerate, Weaponmaster, Hidden `[A]`,
 *    Flow and play-from-trash never consume restricted resources;
 *  - "showdown" restricted Energy is spendable only while
 *    `state.turnState === "showdown"` (carried as `ctx.showdown`);
 *  - the field is written only while non-empty and `delete`d when emptied, so
 *    a game that never Adds restricted resources serialises byte-identically.
 *
 * Determinism: eligible buckets are consumed in ascending key (lexicographic)
 * order; no RNG, no clocks.
 */
import { recordPowerSpent } from "./turn-ledger.js";
import type { GameState, PlayerId, PlayerState, PlayPaymentReceipt } from "./types.js";

/** What a restricted resource may be spent on. */
export type ResourceUse =
  /** Diana: only during showdowns (any direct play/activation then). */
  | "showdown"
  /** Kai'Sa / Lux: only to play Spells. */
  | "spell"
  /** Iron Revenant: only to play Units or Gear. */
  | "unit-gear"
  /** Ornn: only to play Gear or use Gear abilities. */
  | "gear"
  /**
   * LEGEND-17 — Renekton Butcher of the Sands: "Spend this Energy only to play units or
   * activated abilities of units." Usable for a direct play of a Unit (cardType "Unit",
   * action "play") and for an activation whose source is a Unit (action "activate").
   */
  | "unit-ability";

export const RESOURCE_USES: readonly ResourceUse[] = ["showdown", "spell", "unit-gear", "gear", "unit-ability"];

/** Flat bucket map; absent = empty. Keys: `energy:<use>` or `power:<use>:<domain>`. */
export type RestrictedPool = Record<string, number>;

/** What the payment being made is for. */
export interface PaymentContext {
  /** Direct play of a card, or activation of an ability (its source's card type). */
  action: "play" | "activate";
  /** Card type of the card being played / the ability's source. */
  cardType: string;
  /** `state.turnState === "showdown"` at payment time. */
  showdown: boolean;
  /** Restricted Power may not fund this payment (restricted Energy is unaffected). Unused by the engine today. */
  noRestrictedPower?: boolean;
}

/** Cost components a payment point wants to prepay (the base cost only). */
export interface PrepayRequest {
  exactDomain?: boolean;
  energy: number;
  powerAmount: number;
  /** Domains allowed to pay the Power part (a single "Universal" pays any pooled bucket domain). */
  powerDomains: readonly string[];
}

export interface PrepayResult {
  /** Energy still to be paid through `payEnergy`. */
  energy: number;
  /** Power still to be paid through `payPower`. */
  powerAmount: number;
  /** Buckets (key → amount) that WOULD be / WERE consumed. Ascending key order. */
  used: Array<[string, number]>;
}

/** Build the payment context for the engine's current state. */
export function paymentContextFor(
  state: Pick<GameState, "turnState">,
  action: PaymentContext["action"],
  cardType: string,
  opts?: { noRestrictedPower?: boolean },
): PaymentContext {
  const ctx: PaymentContext = { action, cardType, showdown: state.turnState === "showdown" };
  if (opts?.noRestrictedPower === true) ctx.noRestrictedPower = true;
  return ctx;
}

/** Whether a restricted resource tagged `use` may fund a payment in `ctx`. */
export function useAllowedIn(use: ResourceUse, ctx: PaymentContext): boolean {
  switch (use) {
    case "showdown":
      return ctx.showdown;
    case "spell":
      return ctx.action === "play" && ctx.cardType === "Spell";
    case "unit-gear":
      return ctx.action === "play" && (ctx.cardType === "Unit" || ctx.cardType === "Gear");
    case "gear":
      return ctx.cardType === "Gear";
    case "unit-ability":
      // LEGEND-17: a Unit's direct play or a Unit's activated ability (Gear/Spell/Legend sources excluded).
      return ctx.cardType === "Unit";
    default:
      return false;
  }
}

function parseKey(key: string): { kind: "energy" | "power"; use: ResourceUse; domain?: string } | undefined {
  const parts = key.split(":");
  const kind = parts[0];
  const use = parts[1] as ResourceUse | undefined;
  if ((kind !== "energy" && kind !== "power") || use === undefined || !RESOURCE_USES.includes(use)) return undefined;
  if (kind === "power") return { kind, use, domain: parts.slice(2).join(":") };
  return { kind, use };
}

function addBucket(state: GameState, playerId: PlayerId, key: string, amount: number): void {
  if (!Number.isInteger(amount) || amount < 0) {
    throw new Error(`restricted resource: amount must be a non-negative integer, got ${String(amount)}`);
  }
  if (amount === 0) return; // never write an empty bucket (old-hash byte stability)
  const player = state.players[playerId];
  const pool = player.restrictedPool ?? (player.restrictedPool = {});
  pool[key] = (pool[key] ?? 0) + amount;
}

/** 430.1: Add `amount` Energy that may only be spent per `use`. */
export function addRestrictedEnergy(state: GameState, playerId: PlayerId, use: ResourceUse, amount: number): void {
  addBucket(state, playerId, `energy:${use}`, amount);
}

/** 430.1: Add `amount` Power of `domain` ("Universal" = rainbow) that may only be spent per `use`. */
export function addRestrictedPower(
  state: GameState,
  playerId: PlayerId,
  use: ResourceUse,
  domain: string,
  amount: number,
): void {
  addBucket(state, playerId, `power:${use}:${domain}`, amount);
}

/**
 * Pure: how much of `req` the player's restricted buckets could fund in `ctx`,
 * and what is left for the ordinary primitives. Never mutates the player.
 */
export function peekRestrictedPrepay(
  player: Pick<PlayerState, "restrictedPool">,
  ctx: PaymentContext,
  req: PrepayRequest,
): PrepayResult {
  let energy = req.energy;
  let powerAmount = req.powerAmount;
  const used: Array<[string, number]> = [];
  const pool = player.restrictedPool;
  if (pool === undefined || (energy <= 0 && powerAmount <= 0)) return { energy, powerAmount, used };
  const anyDomain = req.powerDomains.length === 1 && req.powerDomains[0] === "Universal";
  for (const key of Object.keys(pool).sort()) {
    const have = pool[key] ?? 0;
    if (have <= 0) continue;
    const parsed = parseKey(key);
    if (parsed === undefined || !useAllowedIn(parsed.use, ctx)) continue;
    if (parsed.kind === "energy") {
      const take = Math.min(have, energy);
      if (take > 0) {
        energy -= take;
        used.push([key, take]);
      }
    } else {
      if (ctx.noRestrictedPower === true) continue;
      // 163.2.b: Universal Power pays any Domain; a Domain bucket pays its own.
      const fits = anyDomain || (!req.exactDomain && parsed.domain === "Universal") || req.powerDomains.includes(parsed.domain ?? "");
      if (!fits) continue;
      const take = Math.min(have, powerAmount);
      if (take > 0) {
        powerAmount -= take;
        used.push([key, take]);
      }
    }
  }
  return { energy, powerAmount, used };
}

/** Mutating twin of `peekRestrictedPrepay`: deducts the buckets in place and returns the remainder. */
export function applyRestrictedPrepay(
  player: PlayerState,
  ctx: PaymentContext,
  req: PrepayRequest,
  receipt?: PlayPaymentReceipt,
): PrepayResult {
  const result = peekRestrictedPrepay(player, ctx, req);
  recordPowerSpent(player, req.powerAmount - result.powerAmount);
  const pool = player.restrictedPool;
  if (pool !== undefined) {
    for (const [key, take] of result.used) {
      if (receipt) {
        const { kind, domain } = parseKey(key)!;
        receipt.push({ kind, source: "restricted", bucket: key, amount: take, ...(domain && { domain }) });
      }
      const left = (pool[key] ?? 0) - take;
      if (left > 0) pool[key] = left;
      else delete pool[key];
    }
    if (Object.keys(pool).length === 0) delete player.restrictedPool;
  }
  return result;
}

/** 167: the Rune Pool empties — so does every restricted bucket. Deletes the field. */
export function clearRestrictedPool(player: PlayerState): void {
  delete player.restrictedPool;
}

/** Total restricted units (any kind) — diagnostics / tests. */
export function restrictedTotal(player: Pick<PlayerState, "restrictedPool">): number {
  let total = 0;
  for (const v of Object.values(player.restrictedPool ?? {})) total += v;
  return total;
}
