/**
 * The Legend Zone as a CONTAINER view (Core Rules 2026-10-09, base 174.2.b).
 *
 * Rules implemented here:
 *  - 107.4.d: the Champion Legend "cannot be removed, moved, or displaced from
 *    this zone" — it is the fixed first element of every enumeration.
 *  - 107.4.d.1: "Some effects may add a legend card or token to the Legend
 *    Zone. These legends are not Champion Legends."  They live in the optional
 *    `PlayerState.createdLegends` array.
 *  - 107.4.d.2: "Non-Champion legends may be removed from the Legend Zone.
 *    They cannot exist in any zone other than the Legend Zone or Banishment."
 *    A card found in the container whose `zone` field says otherwise is a
 *    corrupted state, not something to skip: the readers here fail loudly.
 *
 * WHY A SEPARATE MODULE: this is the ONE enumeration every read surface uses
 * (`legend.ts::findLegend`, `permanent-modifier.ts::legendSourcesOf`,
 * `effects.ts::currentZoneOf` / `findUnitAnywhere`). It deliberately imports
 * ONLY types, so `effects.ts` can import it without the cycle it would create
 * through `legend.ts` (which imports `UnsupportedRule` from `effects.ts`).
 *
 * ORDER: Champion Legend first, then created legends in creation order. That
 * order is stable and is what makes a no-created-legend game byte-identical to
 * the pre-174.2.b engine.
 */
import type { CardInstance, GameState, PlayerState } from "./types.js";

/**
 * Every card in one player's Legend Zone: the Champion Legend first, then any
 * created legends. Never undefined; empty never happens because the Champion
 * slot is non-optional.
 *
 * Throws (explicitly, never silently skips) when the container is corrupt:
 *  - a card whose `zone` is not "legendZone" (107.4.d.2),
 *  - a card that is not a Legend (174.2.b),
 *  - the same `instanceId` twice, i.e. one instance in both the Champion slot
 *    and `createdLegends` (zone-uniqueness).
 */
export function legendZoneCardsOf(player: PlayerState): readonly CardInstance[] {
  const out: CardInstance[] = [];
  const seen = new Set<string>();

  // Only the created entries are validated against 174.2.b / 107.4.d.2: the
  // Champion slot predates this model and its behaviours must stay byte-for-
  // byte identical, so it is taken as-is (its type/zone are the setup
  // pipeline's business, not this reader's).
  const add = (card: CardInstance, label: string, check: boolean): void => {
    if (check && card.zone !== "legendZone") {
      throw new Error(
        `legendZoneCardsOf: p${player.id}.${label} instance ${card.instanceId} has ` +
          `zone="${card.zone}"; non-Champion legends may exist only in the Legend Zone ` +
          `or Banishment (107.4.d.2)`,
      );
    }
    if (check && card.cardType !== "Legend") {
      throw new Error(
        `legendZoneCardsOf: p${player.id}.${label} instance ${card.instanceId} is a ` +
          `${card.cardType}, not a Legend (174.2.b / 107.4.d.1)`,
      );
    }
    if (seen.has(card.instanceId)) {
      throw new Error(
        `legendZoneCardsOf: p${player.id} contains instance ${card.instanceId} twice ` +
          `(Champion Legend and createdLegends); one Game Object cannot be in two ` +
          `places (zone-uniqueness, 107.4.d)`,
      );
    }
    seen.add(card.instanceId);
    out.push(card);
  };

  // The Champion slot is taken as-is (its type/zone are the setup pipeline's
  // business, not this reader's) and, exactly as before 174.2.b, a player
  // fixture with no Champion slot contributes nothing rather than throwing.
  if (player.legendZone) add(player.legendZone, "legendZone", false);
  const created = player.createdLegends ?? [];
  for (let i = 0; i < created.length; i++) {
    add(created[i]!, `createdLegends[${i}]`, true);
  }
  return out;
}

/** The created (non-Champion) legends of one player; never undefined. */
export function createdLegendsOfPlayer(player: PlayerState): readonly CardInstance[] {
  return player.createdLegends ?? [];
}

/**
 * Locate a legend (Champion or created) by instanceId in ANY player's Legend
 * Zone. Readers that must distinguish "not a legend" from "corrupt legend
 * container" use this instead of scanning `legendZone` themselves.
 */
export function findLegendZoneCard(
  state: GameState,
  instanceId: string,
): CardInstance | undefined {
  for (const player of state.players) {
    const found = legendZoneCardsOf(player).find((c) => c.instanceId === instanceId);
    if (found) return found;
  }
  return undefined;
}
