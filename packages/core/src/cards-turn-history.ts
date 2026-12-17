/**
 * Turn-history cards. PURE definitions; registration happens in cards-real.ts.
 *
 * Crumbling Sands (Spell, 1 Energy / 1 Calm, [Reaction]):
 *   "Counter a spell if an opponent has played another spell this turn."
 *
 * The condition reads the existing `PlayerState.cardsPlayedThisTurn` ledger
 * (written by legion.ts::markCardPlayed). No new state, no new events.
 * "Played" is a historical fact: a spell that was itself countered still counts.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { counterChainItem } from "./effects.js";
import { playedSpellThisTurn } from "./turn-ledger.js";
import type { ChainItem, GameState, PlayerId } from "./types.js";

export const CRUMBLING_SANDS_ENTITY_ID = "Crumbling Sands::Spell";

/**
 * True when an opponent of `controllerId` has played a Spell this turn other
 * than the targeted one (426.1 counter; Legion-style turn ledger).
 */
export function opponentHasOtherSpellThisTurn(
  state: GameState,
  controllerId: PlayerId,
  targetItem: ChainItem,
): boolean {
  const opponent = (1 - controllerId) as PlayerId;
  return playedSpellThisTurn(state, opponent, targetItem.instanceId);
}

export const CrescentGuardian: CardDefinition = {
  entityId: "Crescent Guardian::Unit",
  name: "Crescent Guardian",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Chaos" },
  entryReadyPayment: { condition: "played-spell-this-turn", powerDomain: "Chaos" },
  targets: [],
  requires: ["conditional"],
  supportNotes: [],
  ruleBasis: "core-20261009: unl-122-219, 355.1.a / 356.1 (optional additional Chaos Power), 143.4 / 369.3 (ready on entry).",
  resolve: () => {},
};

export const CrumblingSands: CardDefinition = {
  entityId: CRUMBLING_SANDS_ENTITY_ID,
  name: "Crumbling Sands",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 1, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requiresChainTarget: true,
  chainTargetCountMin: 1,
  chainTargetCountMax: 1,
  validateChainTarget: (state, targetItem, controllerId) => {
    if (targetItem.itemType !== "spell") return false;
    if (targetItem.status === "countered") return false; // 426.1.a
    return opponentHasOtherSpellThisTurn(state, controllerId, targetItem);
  },
  requires: ["reaction", "counter", "chain-target"],
  supportNotes: [],
  ruleBasis:
    "Crumbling Sands; '[Reaction] Counter a spell if an opponent has played another spell this turn.' — " +
    "159.2.b/813.1.b (Reaction), 426.1/426.1.a (Counter), 426.3 (chain target), " +
    "cardsPlayedThisTurn ledger (a countered spell still counts as played).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetChainItemId = item.targetChainItemIds[0];
    if (targetChainItemId === undefined) {
      ctx.log("Crumbling Sands: no chain target — counter skipped (426.3)");
      return;
    }
    const target = state.chain.find((c) => c.chainItemId === targetChainItemId);
    if (target === undefined || !opponentHasOtherSpellThisTurn(state, item.controllerId, target)) {
      ctx.log("Crumbling Sands: no other opposing spell played this turn — not countered");
      return;
    }
    const ok = counterChainItem(
      state,
      targetChainItemId,
      item.chainItemId,
      item.entityId,
      item.controllerId,
    );
    ctx.log(
      ok
        ? `Crumbling Sands: countered chain item ${targetChainItemId} (426.1)`
        : `Crumbling Sands: chain target ${targetChainItemId} already countered or not found — no-op (426.1.a)`,
    );
  },
};
