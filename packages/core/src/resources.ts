/**
 * Resource system: runes, Energy, and Power.
 *
 * Core Rules 2026-07-16:
 * - 161-168: Runes and Rune Pools
 * - 163.1: Energy is used to pay numeric Energy costs
 * - 163.2: Power is used to pay Domain-associated Power costs
 * - 164.2.a: [E] ability — exhaust a ready rune to Add [1] Energy // RULE-DELETED-IN-1.5: 待语义复核
 * - 164.2.b: Recycle this — recycle a rune to Add [C] Power of its Domain // RULE-DELETED-IN-1.5: 待语义复核
 * - 166: Rune Pool is a conceptual collection of available Energy and Power
 * - 167: Rune Pool empties at the start of each Main Phase and end of each turn
 * - 315.3: Channel Phase — channel 2 runes (3 for second player's first turn)
 * - 415: Ready — Awaken Phase readies all exhausted game objects
 * - 416: Recycle — put cards on the bottom of the corresponding deck
 *
 * Terminology note: "Power" (the resource, domain-specific) is different from
 * "power" (the unit combat stat [P]). The former lives in powerPool; the
 * latter is CardInstance.power.
 */
import { recordPowerSpent } from "./turn-ledger.js";
import type { GameState, PlayerId, PlayerState, CardInstance, PlayPaymentReceipt } from "./types.js";
import { isReadyBlocked, type CostSpec } from "./carddefs.js";
import { replaceChannel, type ChannelEvent } from "./replacement-dispatch.js";
import { clearRestrictedPool } from "./restricted-resources.js";

export function payPlaySurcharge(player: PlayerState, quote: CostSpec, receipt?: PlayPaymentReceipt): void {
  if (quote.surchargePower && !payPower(player, "Universal", quote.surchargePower, receipt)) {
    throw new Error("Insufficient Power for quoted play surcharge");
  }
}

// ─── Channel Runes ───────────────────────────────────────────

/**
 * Channel `count` runes from the top of the Rune Deck to the Rune Board.
 *
 * Rule 315.3 (Channel Phase), 487.7 (second player extra channel).
 * Rule 431.2.a: runes are channeled Ready by default. An effect that says
 * "Channel N rune(s) exhausted" makes them enter the board Exhausted instead
 * (`arriveExhausted: true`) — 431.2's own worked example. The stipulation
 * changes how the runes ENTER; channeling is still one action.
 *
 * Top of rune deck = last element of the array (we pop from the end).
 */
export function channelRunes(
  state: GameState,
  playerId: PlayerId,
  count: number,
  opts?: { arriveExhausted?: boolean; reason?: ChannelEvent["reason"] },
): CardInstance[] {
  const player = state.players[playerId];
  const arrivals = replaceChannel(state, {
    playerId, reason: opts?.reason ?? "effect",
    arrivalsExhausted: Array<boolean>(count).fill(opts?.arriveExhausted === true),
  });
  const channeled: CardInstance[] = [];
  for (const exhausted of arrivals) {
    const rune = player.runeDeck.pop();
    if (!rune) break; // rune deck empty (431.3: channel as many as possible)
    rune.zone = "runeBoard";
    rune.exhausted = exhausted;
    player.runeBoard.push(rune);
    channeled.push(rune);
  }
  return channeled;
}

// ─── Exhaust for Energy ──────────────────────────────────────

/**
 * Exhaust a ready rune to add 1 Energy to the Rune Pool.
 * Rule 164.2.a: [E]: [Reaction] — Add [1]. // RULE-DELETED-IN-1.5: 待语义复核
 *
 * Returns true if the rune was exhausted (was ready and on the board).
 * Returns false if the rune was already exhausted or not on the board.
 */
export function exhaustRuneForEnergy(
  player: PlayerState,
  instanceId: string,
): boolean {
  const rune = player.runeBoard.find((r) => r.instanceId === instanceId);
  if (!rune || rune.exhausted) return false;

  rune.exhausted = true;
  player.energyPool += 1;
  return true;
}

// ─── Recycle for Power ───────────────────────────────────────

/**
 * Recycle a rune (on the board, ready or exhausted) to add 1 Power of
 * its Domain to the Rune Pool. The rune goes to the bottom of the Rune Deck.
 * Rule 164.2.b: Recycle this: [Reaction] — Add [C]. // RULE-DELETED-IN-1.5: 待语义复核
 * Rule 417.1: Recycle puts the card on the bottom of the corresponding deck.
 *
 * Returns true if the rune was recycled. Returns false if not on the board.
 */
export function recycleRuneForPower(
  player: PlayerState,
  instanceId: string,
): boolean {
  const idx = player.runeBoard.findIndex((r) => r.instanceId === instanceId);
  if (idx < 0) return false;

  const [rune] = player.runeBoard.splice(idx, 1);
  if (!rune) return false;

  // Determine the Power domain from the rune's domains
  const domain = rune.domains[0] ?? "Universal";
  rune.zone = "runeDeck";
  rune.exhausted = false;
  player.runeDeck.unshift(rune); // bottom of rune deck

  // Add 1 Power of that domain to the pool
  player.powerPool[domain] = (player.powerPool[domain] ?? 0) + 1;
  return true;
}

/**
 * Recycle ALL runes on the Rune Board to the bottom of the Rune Deck without
 * adding Power (417.1). This is the plain Recycle action, distinct from
 * `recycleRuneForPower` (164.2.b), which also Adds Power.
 *
 * Used by Coalesced Energy (rad-016-167): "recycle all your runes". Returns the
 * number of runes recycled. The runes keep their Domains and enter the Rune
 * Deck ready (417.1: a new Non-Board object).
 */
export function recycleAllRunes(player: PlayerState): number {
  const runes = player.runeBoard.splice(0);
  for (const rune of runes) {
    rune.zone = "runeDeck";
    rune.exhausted = false;
    player.runeDeck.unshift(rune); // bottom of rune deck
  }
  return runes.length;
}

export function findBoardRune(state: GameState, instanceId: string): CardInstance | undefined {
  for (const player of state.players) {
    const rune = player.runeBoard.find(card => card.instanceId === instanceId);
    if (rune) return rune;
  }
  return undefined;
}

/**
 * Recycle ONE chosen rune from the Rune Board to the bottom of the Rune Deck, adding NO Power (417.1 — the
 * plain Recycle, not 164.2.b). The rune keeps its Domains and enters the Rune Deck ready (417.1: a new
 * Non-Board object). Returns false when the rune is not on this player's Rune Board.
 */
export function recycleRuneToDeck(player: PlayerState, instanceId: string): boolean {
  const idx = player.runeBoard.findIndex((r) => r.instanceId === instanceId);
  if (idx < 0) return false;
  const [rune] = player.runeBoard.splice(idx, 1);
  if (!rune) return false;
  rune.zone = "runeDeck";
  rune.exhausted = false;
  player.runeDeck.unshift(rune); // bottom of rune deck
  return true;
}

// ─── Availability Checks ─────────────────────────────────────

/**
 * Count ready (non-exhausted) runes on the board.
 * This is the maximum Energy the player can produce right now.
 */
export function getAvailableEnergy(player: PlayerState): number {
  return player.runeBoard.filter((r) => !r.exhausted).length;
}

/**
 * Count runes on the board that can produce Power of the given domain.
 * Any rune (ready or exhausted) can be recycled for Power.
 * If domain is "Universal", all runes count.
 */
export function getAvailablePower(player: PlayerState, domain: string): number {
  if (domain === "Universal") {
    return player.runeBoard.length;
  }
  return player.runeBoard.filter((r) => r.domains.includes(domain)).length;
}

export function availableUniversalPower(player: PlayerState): number {
  return player.runeBoard.length + Object.values(player.powerPool).reduce((sum, amount) => sum + amount, 0);
}

// ─── Batch Payment ───────────────────────────────────────────

export function commitRunePayment(player: PlayerState, paid: PlayerState): void {
  player.runeBoard = paid.runeBoard;
  player.runeDeck = paid.runeDeck;
  player.energyPool = paid.energyPool;
  player.powerPool = paid.powerPool;
  if (paid.turnLedger) player.turnLedger = paid.turnLedger;
  if (paid.restrictedPool === undefined) delete player.restrictedPool;
  else player.restrictedPool = paid.restrictedPool;
}

/**
 * Exhaust ready runes (left to right) to produce `amount` Energy.
 * Returns true if the full amount was paid, false if not enough ready runes.
 * If false, NO runes are exhausted (all-or-nothing).
 */
export function payEnergy(player: PlayerState, amount: number, receipt?: PlayPaymentReceipt): boolean {
  if (player.energyPool >= amount) {
    if (amount > 0) receipt?.push({ kind: "energy", source: "pool", amount });
    player.energyPool -= amount;
    return true;
  }

  const needed = amount - player.energyPool;
  const readyRunes = player.runeBoard.filter((r) => !r.exhausted);
  if (readyRunes.length < needed) return false;
  if (player.energyPool > 0) receipt?.push({ kind: "energy", source: "pool", amount: player.energyPool });

  // Exhaust exactly `needed` runes (left to right)
  let exhausted = 0;
  for (const rune of player.runeBoard) {
    if (exhausted >= needed) break;
    if (!rune.exhausted) {
      rune.exhausted = true;
      receipt?.push({ kind: "energy", source: "rune", instanceId: rune.instanceId, amount: 1 });
      exhausted++;
    }
  }
  player.energyPool += exhausted;
  player.energyPool -= amount;
  return true;
}

/**
 * Recycle runes of the matching domain to produce `amount` Power.
 * Returns true if the full amount was paid, false if not enough matching runes.
 * If false, NO runes are recycled (all-or-nothing).
 *
 * Uses existing pool Power first, then recycles runes to produce more.
 *
 * For domain "Universal": any rune can be recycled, and Power can be spent
 * from any domain's pool (rule 163.2.b: Universal Power pays for any Domain).
 */
export function payPower(
  player: PlayerState,
  domainOrDomains: string | readonly string[],
  amount: number,
  receipt?: PlayPaymentReceipt,
  exactDomain = false,
): boolean {
  if (!deductPower(player, domainOrDomains, amount, receipt, exactDomain)) return false;
  recordPowerSpent(player, amount);
  return true;
}

function deductPower(
  player: PlayerState,
  domainOrDomains: string | readonly string[],
  amount: number,
  receipt?: PlayPaymentReceipt,
  exactDomain = false,
): boolean {
  // Rule 135.2.e.6.c: a multi-domain card's [C] cost is payable with any
  // Power of the card's Domains. A single string keeps the original contract.
  const domains = typeof domainOrDomains === "string" ? [domainOrDomains] : [...domainOrDomains];
  // A standalone Universal cost keeps its established any-domain behavior.
  // In a multi-domain cost, Universal is one allowed rune/pool domain; it
  // must not widen the other listed domains to every domain.
  const universal = domains.length === 1 && domains[0] === "Universal";
  const allowed = new Set(domains);
  const matches = (domain: string) => allowed.has(domain) || (!exactDomain && domain === "Universal");

  // Helper: total Power across all domains in the pool
  const totalPoolPower = (): number =>
    Object.values(player.powerPool).reduce((a, b) => a + b, 0);

  // Helper: total Power in the pool limited to the allowed Domains.
  const allowedPoolPower = (): number => {
    let total = 0;
    for (const [d, v] of Object.entries(player.powerPool)) {
      // Rule 163.2.b: Universal Power pays costs of any Domain.
      if (matches(d)) total += v;
    }
    return total;
  };

  const spendFromPool = (amt: number, record = true): void => {
    let remaining = amt;
    for (const d of Object.keys(player.powerPool)) {
      if (remaining <= 0) break;
      if (!universal && !matches(d)) continue;
      const val = player.powerPool[d]!;
      if (record && val > 0) receipt?.push({ kind: "power", source: "pool", domain: d, amount: Math.min(val, remaining) });
      if (val >= remaining) {
        player.powerPool[d] = val - remaining;
        if (player.powerPool[d] === 0) delete player.powerPool[d];
        remaining = 0;
      } else {
        remaining -= val;
        delete player.powerPool[d];
      }
    }
  };

  // Helper: recycle a single rune from the board, producing `produceDomain`
  // (default: the rune's first Domain).
  const recycleRune = (rune: CardInstance, idx: number, produceDomain?: string): void => {
    player.runeBoard.splice(idx, 1);
    const powerDomain = produceDomain ?? rune.domains[0] ?? "Universal";
    receipt?.push({ kind: "power", source: "rune", instanceId: rune.instanceId, domain: powerDomain, amount: 1 });
    rune.zone = "runeDeck";
    rune.exhausted = false;
    player.runeDeck.unshift(rune); // bottom of rune deck
    player.powerPool[powerDomain] = (player.powerPool[powerDomain] ?? 0) + 1;
  };

  if (universal) {
    // Universal: any rune can be recycled, any pool Power can be spent
    const inPool = totalPoolPower();
    if (inPool >= amount) {
      spendFromPool(amount);
      return true;
    }

    const needed = amount - inPool;
    if (player.runeBoard.length < needed) return false;
    spendFromPool(inPool);

    // Recycle `needed` runes (any runes, from right to left)
    let recycled = 0;
    for (let i = player.runeBoard.length - 1; i >= 0 && recycled < needed; i--) {
      recycleRune(player.runeBoard[i]!, i);
      recycled++;
    }

    // Spend `amount` from the pool (now replenished)
    spendFromPool(needed, false);
    return true;
  }

  // Specific domain (or a set of allowed Domains, 135.2.e.6.c)
  const inPool = allowedPoolPower();
  if (inPool >= amount) {
    spendFromPool(amount);
    return true;
  }

  const needed = amount - inPool;
  // Rule 163.2.b: a Universal rune can be recycled for any Domain's Power.
  const matchingRunes = player.runeBoard.filter(rune => rune.domains.some(matches));
  if (matchingRunes.length < needed) return false;
  spendFromPool(inPool);

  // Recycle exactly `needed` matching runes (right to left), producing a Power
  // of an allowed Domain.
  let recycled = 0;
  for (let i = player.runeBoard.length - 1; i >= 0 && recycled < needed; i--) {
    const rune = player.runeBoard[i]!;
    const produce = rune.domains.find((d) => allowed.has(d))
      ?? (!exactDomain && rune.domains.includes("Universal") ? "Universal" : undefined);
    if (produce !== undefined) {
      recycleRune(rune, i, produce);
      recycled++;
    }
  }

  // Now spend from the pool
  const available = allowedPoolPower();
  if (available < needed) return false; // safety check
  spendFromPool(needed, false);
  return true;
}

// ─── Turn Management ──────────────────────────────────────────

/**
 * Clear the Rune Pool: reset Energy and Power to 0.
 * Rule 167: Rune Pool empties at the start of each Main Phase and end of turn.
 */
export function clearRunePool(player: PlayerState): void {
  player.energyPool = 0;
  player.powerPool = {};
  // M1 / 167: restricted buckets empty with the pool (field deleted, never `{}`).
  clearRestrictedPool(player);
}

/**
 * Ready all exhausted runes on the board.
 * Rule 416.3.a: During the Awakening Phase, players Ready all non-spell
 * game objects they Control.
 *
 * Round 45 WP-B — "I can't be readied." is a definition-level restriction
 * (CardDefinition.cannotBeReadied), not a Unit-only one: the Awakening scan
 * consults it for runes too. No printed Rune carries the clause today
 * (Maduli the Gatekeeper is a Unit), so this is behaviour-preserving — it
 * exists so a future restricted Rune cannot silently bypass the same rule.
 */
export function readyAllRunes(player: PlayerState): void {
  for (const rune of player.runeBoard) {
    if (isReadyBlocked(rune)) continue;
    rune.exhausted = false;
  }
}

/**
 * Ready up to `count` exhausted runes this player Controls (Round 44 · WP-B).
 *
 * Rule basis (Core Rules 2026-07-16, collapsed text verified):
 *  - 416.1: Readying is an action that marks a non-spell Game Object ON THE
 *    BOARD as available for action. A rune on the Rune Board is such an
 *    object; a rune still in the Rune Deck is not.
 *  - 416.1.b / 415.1.c: an object that is already Ready cannot be Readied // RULE-DELETED-IN-1.5: 待语义复核
 *    again — "nothing additional happens". So the scan is restricted to
 *    `exhausted === true` and the return value counts only runes that
 *    actually changed state. An exhausted-only filter is also what makes
 *    "up to N" degrade honestly: requesting more than are exhausted readies
 *    every exhausted rune and reports that smaller number.
 *  - 416.2: "Ready" is a state; this function changes THAT state and nothing
 *    else — no zone move, no Rune Pool entry (167 / 317.2.d own the pool).
 *  - 416.3.b: players may also Ready Game Objects when effects instruct them
 *    to (the effect path this primitive exists for, e.g. "ready up to 4
 *    friendly runes at the end of your turn").
 *
 * Determinism: runes are taken in Rune Board order (the array is the board's
 * ordered storage and readying never reorders it), so two runs over the same
 * state always ready the same instances.
 *
 * @param count how many to ready; must be a non-negative integer (a
 *        fractional/negative/NaN count is a programming error, never a
 *        silent no-op).
 * @returns the number of runes actually readied (0 when none are exhausted).
 */
export function readyRunes(player: PlayerState, count: number): number {
  if (!Number.isInteger(count) || count < 0) {
    throw new Error(
      `readyRunes: count must be a non-negative integer, got ${String(count)}`,
    );
  }
  let readied = 0;
  for (const rune of player.runeBoard) {
    if (readied >= count) break;
    // 416.1.b / 415.1.c: only an exhausted object can be Readied. // RULE-DELETED-IN-1.5: 待语义复核
    if (!rune.exhausted) continue;
    // Round 45 WP-B: a statically restricted rune ignores the Ready attempt
    // (no current Rune declares cannotBeReadied; see readyAllRunes).
    if (isReadyBlocked(rune)) continue;
    rune.exhausted = false;
    readied++;
  }
  return readied;
}

// ─── Deflect Keyword Additional Cost (Rule 809) ───────────────
export {
  deflectValueOf,
  deflectTaxForTargets,
  canPayDeflect,
  payDeflect,
} from "./deflect.js";
