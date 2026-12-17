/**
 * FIZZ-R2 — Fizz Trickster (SFD-140-221, canonical entity id `Fizz Trickster::Unit`).
 *
 * Printed text (cards-20260909 snapshot, display name "Fizz - Trickster"):
 *   "When you play me, you may play a spell from your trash with Energy cost no more than [3],
 *    ignoring its Energy cost. Recycle that spell after you play it. (You must still pay its Power cost.)"
 *
 * Implemented here (rule basis in brackets):
 *   - optional `played` trigger (383.4.a.2 / 383.3.a / 403.1: "you may" = a choice, declinable);
 *   - target: a Spell in the controller's own trash (355.9.a.1 / 355.10.a), Energy cost <= 3 measured on
 *     the PRINTED base cost (206.1: an effect that needs a cost uses the base cost unless otherwise
 *     specified; 356.1.c: "refer to the Base Cost" = Printed base cost);
 *   - "ignoring its Energy cost": that base Energy cost is set to zero, the remaining Power cost still
 *     applies (356.1.b.2); payment is atomic (358.5) and the Power is paid from the controller's pools;
 *   - the spell is put on the Chain as a Finalized Chain Item (359.3.a) through the same ledger writes
 *     as a hand spell play (383.4.a / markCardPlayed / cardPlayed + spellPlayed facts), then resolves
 *     through the ordinary Chain path (340.1). The spell's own definition supplies its resolution.
 *
 *   - "Then recycle it." (VENERRATA-20260723-03) creates a delayed replacement on that
 *     finalized spell. Its controller orders competing replacements at chain exit (391.3.a, 372).
 *
 *   - Priced children require a legal instructed play. The legacy direct play accepts only
 *     targetless spells without a discard cost.
 *
 */
import type { CardDefinition, CostSpec, ResolveContext, TriggerTargetSpec } from "./carddefs.js";
import { getCardDefinition, hasCardDefinition, refuseXSpellOffPlayCard, registerCard } from "./carddefs.js";
import type { CardInstance, ChainItem, GameState, PlayerId, PlayerState } from "./types.js";
import { canAffordTrashPlayCost } from "./actions.js";
import { executionBindingFor } from "./compiled-execution.js";
import { recordEnemyChoice } from "./enemy-choice-tally.js";
import { emitChainItemCreated } from "./rule-events.js";
import { markCardPlayed } from "./legion.js";
import { payPower } from "./resources.js";
import { restorePayment, snapshotPayment } from "./rollback.js";
import { cardPlayLockRejection } from "./play-lock.js";
import { electGrantedPlay, offerZonePlay } from "./reveal-play.js";
import { hasInstructedPlay } from "./play-instruction.js";

export const FIZZ_TRICKSTER_ENTITY_ID = "Fizz Trickster::Unit";

/** "Energy cost no more than [3]" — compared against the printed base Energy (206.1 / 356.1.c). */
const FIZZ_MAX_PRINTED_ENERGY = 3;

/**
 * A Spell in the controller's own trash within the printed Energy cap and supported play forms.
 */
function fizzPlayableSpell(state: GameState, instanceId: string, controllerId: PlayerId): CardInstance | undefined {
  const card = state.players[controllerId]?.trash.find((c) => c.instanceId === instanceId && c.cardType === "Spell");
  if (card === undefined) return undefined;
  const def = getCardDefinition(card.entityId);
  if (def === undefined || def.cardType !== "Spell") return undefined;
  if (def.cost.energy > FIZZ_MAX_PRINTED_ENERGY) return undefined; // 206.1 printed base cost
  if (def.cost.discardCost !== undefined) return undefined;
  if (def.cost.additionalCost || def.targets.length > 0) return hasInstructedPlay(state, controllerId, card, { from: "trash", destination: "ordinary", ignore: "energy" }) ? card : undefined;
  return card;
}

const trashSpellEnergyCapped: TriggerTargetSpec = {
  description: "a spell with Energy cost no more than 3 from your trash",
  countMin: 1,
  countMax: 1,
  sourceZones: ["trash"],
  cardTypes: ["Spell"],
  isValid: (state, instanceId, _chosen, controllerId) => fizzPlayableSpell(state, instanceId, controllerId) !== undefined,
};

/** The spell's cost as this play pays it: Energy waived (356.1.b.2), printed Power kept (357.1). */
function fizzPlayCost(def: NonNullable<ReturnType<typeof getCardDefinition>>): CostSpec {
  return { ...def.cost, energy: 0 };
}

/** Pay the (Energy-waived) cost atomically: a Power failure restores everything (358.5). */
function payFizzCost(player: PlayerState, cost: CostSpec): boolean {
  const snapshot = snapshotPayment(player);
  if (cost.powerAmount > 0) {
    const domains = cost.powerDomains ?? cost.powerDomain;
    if (!payPower(player, domains, cost.powerAmount)) {
      restorePayment(player, snapshot);
      return false;
    }
  }
  return true;
}

/** Move the trashed spell onto the Chain as a Finalized Chain Item (359.3.a), mirroring a hand spell play. */
function putSpellOnChain(state: GameState, source: ChainItem, card: CardInstance, cost: CostSpec): void {
  const controllerId = source.controllerId;
  refuseXSpellOffPlayCard(getCardDefinition(card.entityId), "a Fizz Trickster spell play");
  const player = state.players[card.ownerId];
  const index = player.trash.indexOf(card);
  player.trash.splice(index, 1);
  card.zone = "chain";
  card.battlefieldIndex = undefined;
  card.controllerId = controllerId;

  const def = getCardDefinition(card.entityId)!;
  state.finalizationCounter++;
  state.chainItemIdCounter++;
  const spellItem: ChainItem = {
    executionBindingId: executionBindingFor(state, card.entityId).bindingId,
    chainItemId: `chain-${state.chainItemIdCounter}`,
    instanceId: card.instanceId,
    entityId: card.entityId,
    controllerId,
    itemType: "spell",
    effectText: def.ruleBasis,
    pending: false,
    resolved: false,
    status: "finalized",
    targetInstanceIds: [],
    targetChainItemIds: [],
    repeatPaid: false,
    // 356.1.b.2: the paid cost is the Power only; the Energy was ignored.
    paidCost: { energy: 0, powerAmount: cost.powerAmount, powerDomain: cost.powerDomain },
    chainExitReplacements: [{ destination: "recycle", sourceEntityId: source.entityId, sourceKey: source.instanceId }],
    playOriginZone: "trash",
    finalizedOrder: state.finalizationCounter,
    card,
  };
  state.chain.push(spellItem);
  recordEnemyChoice(state, spellItem);
  emitChainItemCreated(state, spellItem, { energy: 0, powerAmount: cost.powerAmount, powerDomain: cost.powerDomain });
  state.chainPassSequence = [];
  if (state.activeShowdown !== null) state.showdownPassSequence = [];
  state.priorityHolderId = controllerId;

  markCardPlayed(state, controllerId, card.instanceId, card.entityId);
}

export const FizzTrickster: CardDefinition = {
  entityId: FIZZ_TRICKSTER_ENTITY_ID,
  name: "Fizz - Trickster",
  cardType: "Unit",
  // Printed "[3] [1]" Chaos (snapshot cards-20260909, SFD-140-221).
  cost: { energy: 3, powerAmount: 1, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "targeting", "play-from-zone", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Fizz Trickster (SFD-140-221); 'When you play me, you may play a spell from your trash with Energy cost " +
    "no more than [3], ignoring its Energy cost. Then recycle it. (You must still pay its Power cost.)' — " +
    "383.4.a.2 (played), 403.1 (optional), 355.9.a.1 / 355.10.a (spell in your trash), 206.1 + 356.1.c (printed base Energy), " +
    "356.1.b.2 (Energy only ignored), 357.1 / 358.5 (Power paid, atomic), 359.3.a (spell lingers on the Chain). " +
    "391.3.a (delayed replacement), 372 (controller orders replacements), 417.1.a (recycle to owner's Main Deck).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      optional: true,
      targets: [trashSpellEnergyCapped],
      ruleBasis:
        "core-20261009: Fizz Trickster — 'you may play a spell from your trash with Energy cost no more than [3], ignoring its " +
        "Energy cost' (383.4.a.2, 403.1, 206.1, 356.1.b.2, 357.1)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        if (item.revealPlayAnswer?.play) return;
        const targetId = item.targetInstanceIds[0];
        const card = targetId === undefined ? undefined : fizzPlayableSpell(state, targetId, item.controllerId);
        if (targetId === undefined || card === undefined) {
          ctx.log("Fizz Trickster: target mistargeted — instruction ignored (359.3.e.5)");
          return;
        }
        const def = getCardDefinition(card.entityId)!;
        const instruction = { from: "trash", destination: "ordinary", ignore: "energy",
          exitReplacement: { destination: "recycle", sourceEntityId: item.entityId, sourceKey: item.instanceId } } as const;
        if (electGrantedPlay(state, item, card, instruction)) return;
        if (def.targets.length) {
          offerZonePlay(state, item, instruction, [card]);
          return;
        }
        const cost = fizzPlayCost(def);
        const player = state.players[item.controllerId];
        if (cardPlayLockRejection(state, item.controllerId, card) !== undefined || !canAffordTrashPlayCost(player, cost)) {
          ctx.log(`Fizz Trickster: ${targetId} cannot be played (lock or Power unaffordable) — instruction ignored (356)`);
          return;
        }
        if (!payFizzCost(player, cost)) {
          ctx.log(`Fizz Trickster: Power payment for ${targetId} failed — nothing played (358.5)`);
          return;
        }
        putSpellOnChain(state, item, card, cost);
        ctx.log(`Fizz Trickster: played ${targetId} from trash, Energy ignored, Power paid (356.1.b.2)`);
      },
    },
  ],
};

// ─── Registration ───────────────────────────────────────

const FIZZ_DEFINITIONS: readonly CardDefinition[] = [FizzTrickster];

/** Idempotent global registration for Fizz Trickster (canonical entity id). */
export function registerFizzTricksterAll(): void {
  for (const def of FIZZ_DEFINITIONS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
}
