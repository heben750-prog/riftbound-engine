/**
 * Lotus L3 — Prevent / Double order for one NON-COMBAT Deal (dealDamage path only).
 *
 * Rule: when one damage event is hit by BOTH a Prevent and a Double, the order is
 * not fixed — the controller of the damaged Unit picks it (the same chooser the
 * 372 replacement order uses). `prevent→double` and `double→prevent` give different
 * results, so neither may be picked silently.
 *
 * Why pause by REPLAY, not by returning from dealDamage
 * ─────────────────────────────────────────────────────
 * `dealDamage` is a synchronous call in the middle of a card's `resolve`; it cannot
 * suspend its caller, and returning 0 / a partial result would lose the damage and
 * every instruction after it. So the pause is taken at the chain-item level, the
 * same level the discard / split / sequential pauses use:
 *   1. `timing.ts::resolveNewestFinalized` runs inside `withDamageOrderScope`, which
 *      (only when a Double is on the ledger) snapshots the state and the RNG;
 *   2. an unanswered order throws `DamageOrderPauseSignal` out of `dealDamage`;
 *   3. the scope ROLLS BACK the whole resolution to its start (state + RNG), opens
 *      `pendingDamageOrder`, and unwinds with `DiscardPauseSignal` so the chain item
 *      stays on the Chain with no post-resolve step run (nothing is lost);
 *   4. `chooseDamageOrder` logs the answer on the item (`damageOrderAnswers`) and
 *      resumes through `resolveNewestFinalized`: the SAME resolution re-runs from the
 *      same state with the same RNG, meets the same Deal at the same index, applies
 *      the logged order, and continues with every following effect.
 * Determinism (same state + same RNG + same answers) is what makes the replay exact.
 *
 * Fail-closed: with no scope (the Deal is not inside a chain-item resolution, the RNG
 * cannot be rewound, or the Double was recorded mid-resolution) there is no safe
 * pause, so dealDamage keeps throwing UnsupportedRule exactly as in L2.
 *
 * Combat damage / assignment (L4) is out of scope.
 */
import type {
  ChainItem,
  ChooseDamageOrderAction,
  DamageOrderChoice,
  GameState,
  PendingDamageOrder,
  PlayerId,
} from "./types.js";
import { isRewindableRng, type Rng, type RngState } from "./rng.js";
import { dropDamageModifiersForCard } from "./damage-modifiers.js";
import { isUnitInstance } from "./unit-type.js";
import { DiscardPauseSignal } from "./discard-signal.js";
import type { Rng as ResolveRng } from "./rng.js";

// timing.ts imports this module (withDamageOrderScope), and this module is reached from effects.ts, so a
// static import of timing.ts here would close an import cycle (carddefs -> effects -> damage-order -> timing
// -> combat -> cards-empower -> carddefs). timing.ts registers its resolver at module load instead.
type NewestFinalizedResolver = (state: GameState, rng?: ResolveRng) => void;
let resolveNewestFinalized: NewestFinalizedResolver = () => {
  throw new Error("damage-order: resolver not registered (timing.ts was not loaded)");
};
/** Called once by timing.ts at module load. */
export function registerNewestFinalizedResolver(fn: NewestFinalizedResolver): void {
  resolveNewestFinalized = fn;
}

export const DAMAGE_ORDER_OPTIONS: readonly DamageOrderChoice[] = ["preventFirst", "doubleFirst"];

/** What dealDamage knows about the paused Deal (the scope adds item id and index). */
export interface DamageOrderEvent {
  sourceObjectId: string;
  sourceType: "unit" | "spell" | "ability";
  targetUnitId: string;
  chooserId: PlayerId;
  amount: number;
  doubleCount: number;
  remainingPrevention: number;
}

/** Thrown by dealDamage when the order is unanswered; caught only by `withDamageOrderScope`. */
export class DamageOrderPauseSignal extends Error {
  constructor(readonly event: DamageOrderEvent, readonly eventIndex: number) {
    super("damage order: resolution paused for a Prevent/Double order choice");
    this.name = "DamageOrderPauseSignal";
  }
}

interface Scope {
  item: ChainItem;
  state: GameState;
  cursor: number;
  damageReplay: boolean;
}

// Transient (never serialized): exists only for the duration of one resolveNewestFinalized call.
let activeScope: Scope | undefined;

/** True when a replayable resolution scope is open (dealDamage may pause). */
export function damageOrderScopeActive(): boolean {
  return activeScope?.damageReplay === true;
}

export function tokenChoiceItem(state: GameState): ChainItem | undefined {
  return activeScope?.state === state ? activeScope.item : undefined;
}

export class TokenPlayPause extends Error {
  constructor(readonly placement: NonNullable<GameState["pendingTokenPlacement"]>) { super("Awaiting token play election"); }
}

/**
 * The order for the next Prevent+Double Deal of the running resolution: the logged
 * answer on replay, otherwise a pause. Callers must have checked `damageOrderScopeActive()`.
 */
export function requestDamageOrder(event: DamageOrderEvent): DamageOrderChoice {
  const scope = activeScope!;
  const index = scope.cursor++;
  const logged = scope.item.damageOrderAnswers?.[index];
  if (logged !== undefined) return logged;
  throw new DamageOrderPauseSignal(event, index);
}

/**
 * Run one chain-item resolution so a Prevent/Double order pause can roll it back and
 * replay it. Zero cost (and zero behaviour change) unless a Double is on the ledger.
 */
export function withDamageOrderScope(
  state: GameState,
  rng: Rng | undefined,
  item: ChainItem | undefined,
  body: (scopedRng?: Rng) => void,
): void {
  const damageReplay = !!state.damageModifiers?.length && (!rng || isRewindableRng(rng));
  const tokenElection = item?.entityId === "Guards::Spell" ||
    (item?.entityId === "Whirling Twirligig::Gear" && (item.activatedAbilityIndex === 1 || item.activatedAbilityIndex === 2)) || state.players.some(player => player.nextCardDiscounts?.some(credit =>
    "effect" in credit && credit.turnNumber === state.turnCount && credit.effect.scope === "Unit" && credit.effect.accelerate));
  if (!item || item.status === "countered" || activeScope || (!damageReplay && !tokenElection)) {
    body(rng);
    return;
  }
  const snapshot = structuredClone(state);
  const rngState: RngState | undefined = rng !== undefined && isRewindableRng(rng) ? rng.getState() : undefined;
  const chainItemId = item.chainItemId;
  activeScope = { item, state, cursor: 0, damageReplay };
  const samples = item.tokenChoiceRandomPrefix ?? [];
  delete item.tokenChoiceRandomPrefix;
  const scopedRng = rng && !isRewindableRng(rng) ? replayTokenChoicePrefix(rng, samples) : rng;
  try {
    body(scopedRng);
  } catch (error) {
    if (!(error instanceof DamageOrderPauseSignal) && !(error instanceof TokenPlayPause)) throw error;
    // Roll the resolution back to its start: no damage, prevention use, draw or other
    // effect of this attempt survives; the replay will redo all of them.
    // Non-configurable keys (the locked, deep-frozen `executionConfig`, per-game immutable) are never
    // touched by a resolution, so the live value stays; the snapshot's unfrozen copy must not replace it.
    const live = state as unknown as Record<string, unknown>;
    const restored = snapshot as unknown as Record<string, unknown>;
    const locked = (key: string): boolean => Object.getOwnPropertyDescriptor(live, key)?.configurable === false;
    for (const key of Object.keys(live)) if (!locked(key)) delete live[key];
    for (const key of Object.keys(restored)) if (!locked(key)) live[key] = restored[key];
    if (rngState !== undefined && rng !== undefined && isRewindableRng(rng)) rng.setState(rngState);
    if (error instanceof TokenPlayPause) {
      state.pendingTokenPlacement = error.placement;
      if (samples.length) state.chain.find(entry => entry.chainItemId === chainItemId)!.tokenChoiceRandomPrefix = samples;
      throw new DiscardPauseSignal();
    }
    state.pendingDamageOrder = {
      chainItemId,
      chooserId: error.event.chooserId,
      options: [...DAMAGE_ORDER_OPTIONS],
      eventIndex: error.eventIndex,
      sourceObjectId: error.event.sourceObjectId,
      sourceType: error.event.sourceType,
      targetUnitId: error.event.targetUnitId,
      amount: error.event.amount,
      doubleCount: error.event.doubleCount,
      remainingPrevention: error.event.remainingPrevention,
    };
    state.resolutionTraces.push(
      `damage-order-pending:${error.event.targetUnitId} amount=${error.event.amount} doubles=${error.event.doubleCount} chooser=${error.event.chooserId}`,
    );
    throw new DiscardPauseSignal();
  } finally {
    activeScope = undefined;
  }
}

export function replayTokenChoicePrefix(rng: Rng, samples: (number | number[])[]): Rng {
  let cursor = 0;
  function sample<T extends number | number[]>(read: () => T): T {
    if (cursor === samples.length) samples.push(read());
    return samples[cursor++] as T;
  }
  return {
    next: () => sample(() => rng.next()),
    nextInt: (min, max) => sample(() => rng.nextInt(min, max)),
    pick: items => items[sample(() => items.indexOf(rng.pick(items)))]!,
    shuffle: items => sample(() => {
      const remaining = items.map((value, index) => ({ value, index }));
      return rng.shuffle(items).map(value => remaining.splice(remaining.findIndex(entry => Object.is(entry.value, value)), 1)[0]!.index);
    }).map(index => items[index]!),
  };
}

function targetOnBoard(state: GameState, id: string): boolean {
  for (const player of state.players) {
    if (player.base.some((u) => u.instanceId === id && isUnitInstance(u))) return true;
  }
  return state.battlefields.some((bf) => bf.units.some((u) => u.instanceId === id));
}

export function validateDamageOrderAnswer(
  state: GameState,
  action: ChooseDamageOrderAction,
): { valid: true } | { valid: false; error: string } {
  const pending = state.pendingDamageOrder;
  if (pending === undefined) return { valid: false, error: "No damage order is pending" };
  if (pending.chainItemId !== action.chainItemId) {
    return { valid: false, error: `The pending damage order belongs to chain item ${pending.chainItemId}` };
  }
  if (pending.chooserId !== action.player) {
    return { valid: false, error: `Only player ${pending.chooserId} (controller of the damaged Unit) may order Prevent and Double` };
  }
  if (!pending.options.includes(action.order)) {
    return { valid: false, error: `Illegal damage order ${String(action.order)}; expected one of ${pending.options.join(", ")}` };
  }
  if (!state.chain.some((c) => c.chainItemId === pending.chainItemId)) {
    return { valid: false, error: `chain item ${pending.chainItemId} is no longer on the Chain` };
  }
  return { valid: true };
}

/** Every legal answer for `playerId` (empty for anyone but the chooser). */
export function enumerateDamageOrderAnswers(state: GameState, playerId: PlayerId): ChooseDamageOrderAction[] {
  const pending = state.pendingDamageOrder;
  if (pending === undefined || pending.chooserId !== playerId) return [];
  return pending.options.map((order) => ({ type: "chooseDamageOrder", player: playerId, chainItemId: pending.chainItemId, order }));
}

/**
 * Apply a validated answer: log it on the paused item and re-run the SAME resolution.
 * A target that left the Board while the choice was open cancels the pending: nothing
 * is logged (an order never applies to a new object) and the replay runs without it.
 */
export function applyDamageOrderAnswer(state: GameState, action: ChooseDamageOrderAction, rng?: Rng): void {
  const check = validateDamageOrderAnswer(state, action);
  if (!check.valid) throw new Error(`chooseDamageOrder: ${check.error}`);
  const pending = state.pendingDamageOrder!;
  const item = state.chain.find((c) => c.chainItemId === pending.chainItemId)!;
  const stale = !targetOnBoard(state, pending.targetUnitId);
  delete state.pendingDamageOrder;
  if (stale) {
    // A target that left without its modifiers being dropped must not carry them into the replay.
    dropDamageModifiersForCard(state, pending.targetUnitId);
    state.resolutionTraces.push(`damage-order-cancelled:${pending.targetUnitId} left the Board`);
  } else {
    item.damageOrderAnswers = [...(item.damageOrderAnswers ?? []), action.order];
  }
  resolveNewestFinalized(state, rng);
}

/**
 * Drop a dangling pending (its chain item is gone). The pause blocks every other action,
 * so this is a defensive sweep run at turn end, not a normal path.
 */
export function dropDanglingDamageOrder(state: GameState): boolean {
  const pending = state.pendingDamageOrder;
  if (pending === undefined) return false;
  if (state.chain.some((c) => c.chainItemId === pending.chainItemId)) return false;
  delete state.pendingDamageOrder;
  return true;
}
