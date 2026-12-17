/**
 * WP-J · Rule 358.5 — rolling back a failed play ("actions ... are undone").
 *
 * effect-event id. `RuleEvent` only carries `sequence` (an index into the
 * append-only `state.ruleEvents`) and `turnCount`; state effects (buffs,
 * markers, temporary keywords) are not linked to the event that produced
 * them. Without that link a "rollback scope" of derivative effects would have
 * PAYMENT rollback only. Derivative-effect rollback is
 * BLOCKED: no stable effect-event id.
 *
 * `beginPaymentRollback` is the single shared implementation previously
 * duplicated by actions.ts and flow.ts. A handle settles exactly once:
 * rolling back twice, committing after a rollback, or rolling back after a
 * commit is an explicit error, never a silent no-op.
 */
import type { CardInstance, PlayerState } from "./types.js";

export interface PaymentSnapshot {
  powerSpent?: number;
  energyPool: number;
  powerPool: Record<string, number>;
  /** M1: restricted buckets (undefined = field absent, restored by `delete`). */
  restrictedPool: Record<string, number> | undefined;
  runeBoard: CardInstance[];
  runeDeck: CardInstance[];
  /** Original zone + exhausted flag for every rune in either Rune zone. */
  runeFields: Array<{ rune: CardInstance; zone: CardInstance["zone"]; exhausted: boolean }>;
}

/**
 * Capture everything `payEnergy` / `payPower` can mutate: the pools, the two
 * Rune zone arrays (order included) and each rune card's own zone/exhausted
 * flags. Card references are kept, not copies, so restoring preserves identity.
 */
export function snapshotPayment(player: PlayerState): PaymentSnapshot {
  const runeFields: PaymentSnapshot["runeFields"] = [];
  for (const rune of [...player.runeBoard, ...player.runeDeck]) {
    runeFields.push({ rune, zone: rune.zone, exhausted: rune.exhausted });
  }
  return {
    energyPool: player.energyPool,
    powerSpent: player.turnLedger?.powerSpent,
    powerPool: { ...player.powerPool },
    restrictedPool: player.restrictedPool === undefined ? undefined : { ...player.restrictedPool },
    runeBoard: [...player.runeBoard],
    runeDeck: [...player.runeDeck],
    runeFields,
  };
}

/** Undo a partially applied payment (358.5's "actions ... are undone"). */
export function restorePayment(player: PlayerState, snapshot: PaymentSnapshot): void {
  player.energyPool = snapshot.energyPool;
  if (snapshot.powerSpent !== undefined) player.turnLedger = { ...player.turnLedger, powerSpent: snapshot.powerSpent };
  player.powerPool = snapshot.powerPool;
  if (snapshot.restrictedPool === undefined) delete player.restrictedPool;
  else player.restrictedPool = snapshot.restrictedPool;
  for (const field of snapshot.runeFields) {
    field.rune.zone = field.zone;
    field.rune.exhausted = field.exhausted;
  }
  player.runeBoard = snapshot.runeBoard;
  player.runeDeck = snapshot.runeDeck;
}

export interface PaymentRollbackHandle {
  /** 358.5: undo every payment action taken since `beginPaymentRollback`. */
  rollback(): void;
  /** Keep the payment; the handle can no longer roll back. */
  commit(): void;
  readonly settled: "open" | "rolled-back" | "committed";
}

/** Open a one-shot rollback scope over `player`'s payment state. */
export function beginPaymentRollback(player: PlayerState): PaymentRollbackHandle {
  const snapshot = snapshotPayment(player);
  let settled: PaymentRollbackHandle["settled"] = "open";
  const settle = (next: "rolled-back" | "committed"): void => {
    if (settled !== "open") {
      throw new Error(
        `rollback scope already ${settled}: cannot ${next === "rolled-back" ? "roll back" : "commit"} again (358.5)`,
      );
    }
    settled = next;
  };
  return {
    rollback(): void {
      settle("rolled-back");
      restorePayment(player, snapshot);
    },
    commit(): void {
      settle("committed");
    },
    get settled() {
      return settled;
    },
  };
}
