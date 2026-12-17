import type { ResolveContext } from "./carddefs.js";
import { withDeathBatch } from "./death-batch.js";
import { killSimultaneousPermanents, recycleEffect } from "./effects.js";
import { boardUnitsOrGears, findBoardCard } from "./gear.js";
import { handSelector } from "./hand-selector.js";
import { activeRetentionGroup, killOwnOrder } from "./sequential-choice.js";
import type { FrozenSelection, GameState, PendingRetention, PlayerId } from "./types.js";
import { hasEffectiveType } from "./unit-type.js";

type BoardPool = { zone: "board"; cardType: "Unit" | "Gear" | "Rune"; scope: "controlled" | "any"; count: number };
type Pool = BoardPool | { zone: "hand"; count: number };

type RetentionSpec = { chooser: "eachPlayer" } & (
  | { disposition: "kill"; pools: readonly (BoardPool & { cardType: "Unit" | "Gear" })[] }
  | { disposition: "recycle"; pools: readonly Pool[] }
);

const ownHand = handSelector({});

function freezeGroup(state: GameState, playerId: PlayerId, pool: Pool): FrozenSelection {
  let candidates: string[];
  if (pool.zone === "hand") {
    candidates = ownHand.candidates(state, playerId);
  } else if (pool.cardType === "Rune") {
    candidates = state.players.flatMap(player => player.runeBoard)
      .filter(card => pool.scope === "any" || card.controllerId === playerId).map(card => card.instanceId);
  } else {
    candidates = boardUnitsOrGears(state, pool.scope === "controlled" ? playerId : undefined)
      .filter(card => hasEffectiveType(card, pool.cardType)).map(card => card.instanceId);
  }
  const count = Math.min(pool.count, candidates.length);
  return { playerId, candidates, count, chosen: count === candidates.length ? [...candidates] : [] };
}

export function retainEach(spec: RetentionSpec) {
  if (spec.pools.some(pool => !Number.isSafeInteger(pool.count) || pool.count < 0)) throw new Error("Invalid retention count");
  return ({ state, item, rng }: ResolveContext): void => {
    const order = killOwnOrder(state);
    const pending = state.pendingSequentialChoice ?? {
      kind: "retainEach", chainItemId: item.chainItemId, playerId: order[0]!, remaining: [],
      groups: order.flatMap(player => spec.pools.map(pool => freezeGroup(state, player, pool))),
    } satisfies PendingRetention;
    if (pending.kind !== "retainEach" || pending.chainItemId !== item.chainItemId) throw new Error("Conflicting sequential choice");
    function prompt(group: FrozenSelection) {
      pending.playerId = group.playerId;
      state.pendingSequentialChoice = pending;
    }
    const active = activeRetentionGroup(pending);
    if (active) return prompt(active);

    const retained = new Set(pending.groups.flatMap(group => group.chosen));
    const rest = new Set(pending.groups.flatMap(group => group.candidates).filter(id => !retained.has(id)));
    if (spec.disposition === "kill") {
      delete state.pendingSequentialChoice;
      const victims = [...rest].map(id => findBoardCard(state, id)!);
      if (victims.length) withDeathBatch(state, () => killSimultaneousPermanents(state, victims, "effect-kill"));
      return;
    }
    pending.runeOrders ??= order.map(playerId => {
      const candidates = state.players[playerId].runeBoard.map(rune => rune.instanceId).filter(id => rest.has(id));
      return { playerId, candidates, count: candidates.length, chosen: candidates.length <= 1 ? [...candidates] : [] };
    });
    const ordering = activeRetentionGroup(pending);
    if (ordering) return prompt(ordering);
    delete state.pendingSequentialChoice;
    const board = boardUnitsOrGears(state);
    const mainDeckOrder = state.players.flatMap(owner => {
      const cards = [...board, ...owner.hand]
        .filter(card => card.ownerId === owner.id && rest.has(card.instanceId)).map(card => card.instanceId);
      if (cards.length > 1 && !rng) throw new Error("Simultaneous Main Deck recycle requires the resolution RNG");
      return cards.length > 1 ? rng!.shuffle(cards) : cards;
    });
    const runeOrder = pending.runeOrders.flatMap(group => group.chosen);
    recycleEffect(state, [...mainDeckOrder, ...runeOrder]);
  };
}
