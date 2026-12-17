/**
 * Legend creation and removal (Core Rules 2026-10-09, base 174.2.b).
 *
 * Rules implemented here:
 *  - 174.2.b: "Legends are established at the start of a game, and remain in
 *    place for the duration of regular play. Legends may be Created during the
 *    course of play. They will be Created ready unless the effect specifies
 *    otherwise."
 *  - 107.4.d.1: "Some effects may add a legend card or token to the Legend
 *    Zone. These legends are not Champion Legends."
 *  - 107.4.d.2: "Non-Champion legends may be removed from the Legend Zone.
 *    They cannot exist in any zone other than the Legend Zone or Banishment."
 *  - 107.4.d: the CHAMPION legend cannot be removed, moved or displaced — so
 *    it never goes through this module's removal path, and it keeps its single
 *    `PlayerState.legendZone` slot untouched by 174.2.b.
 *  - 440.2.b.4: "Legends will be Created in the Legend Zone."
 *  - 124.1: a Game Object entering a Non-Board zone loses all Statuses, which
 *    is why a removed legend arrives in Banishment ready.
 *
 * MODEL (deliberately minimal, no Champion-slot rewrite):
 *  - `PlayerState.legendZone` stays a single `CardInstance` (the Champion
 *    Legend). Changing it to an array would ripple through every zone reader
 *    (effects.ts, triggers.ts, observation.ts, deflect.ts, copy.ts) and is out
 *    of scope for this interface.
 *  - Created non-Champion legends live in the OPTIONAL
 *    `PlayerState.createdLegends` array, materialised only once a legend has
 *    been created. A game with no created legend serialises and hashes exactly
 *    as before (the field is absent, so it is absent from the canonical JSON).
 *
 * SCOPE: this module is the shared mechanism only. It does not implement any
 * card effect and registers no card — no printing in the pinned snapshot
 * creates a legend yet (Neeko is a later card). Consumers call `createLegend`
 * with a fully built `CardInstance`; the rules about what to create stay in
 * the effect, not here.
 */
import type { CardInstance, GameState, PlayerId, PlayerState } from "./types.js";
import { UnsupportedRule } from "./effects.js";
import { createdLegendsOfPlayer, legendZoneCardsOf } from "./legend-zone.js";

/** Rule 107.4.d.2 — the only zone a removed non-Champion legend may enter. */
export type CreatedLegendExitZone = "banishment";

/** All legends a player currently has in the Legend Zone (Champion first). */
function legendZoneOf(player: PlayerState): readonly CardInstance[] {
  // Delegated so champion + created legends are enumerated in ONE place; this
  // keeps `findLegend`/`createdLegendZoneOf` and the aura/target readers from
  // ever diverging on what "the Legend Zone" contains (174.2.b / 107.4.d.1).
  return legendZoneCardsOf(player);
}

/** The created (non-Champion) legends of one player; never undefined. */
export function createdLegendsOf(player: PlayerState): readonly CardInstance[] {
  return createdLegendsOfPlayer(player);
}

/**
 * 174.2.b / 107.4.d.1 — enumerate every legend in a player's Legend Zone:
 * the Champion Legend plus any legends Created during play. This is the
 * read-only query effects and targeting should use instead of reading
 * `legendZone` directly, so a created legend is targetable (174.5) without
 * each consumer knowing about the second container.
 */
export function createdLegendZoneOf(
  state: GameState,
  playerId: PlayerId,
): readonly CardInstance[] {
  const player = state.players[playerId];
  if (!player) {
    throw new Error(`createdLegendZoneOf: no player ${playerId}`);
  }
  return legendZoneOf(player);
}

/**
 * Find one legend by instanceId in any player's Legend Zone (Champion or
 * created). Returns undefined when the id is not a legend.
 */
export function findLegend(
  state: GameState,
  instanceId: string,
): CardInstance | undefined {
  for (const player of state.players) {
    const found = legendZoneOf(player).find((c) => c.instanceId === instanceId);
    if (found) return found;
  }
  return undefined;
}

/**
 * 174.5 — every legend a player may currently target: Champion + created, in
 * the stable order Champion-first, creation order after. A single entry point
 * so target/aura callers never copy the array themselves.
 */
export function legendsOf(
  state: GameState,
  playerId: PlayerId,
): readonly CardInstance[] {
  return createdLegendZoneOf(state, playerId);
}

/** True iff `instanceId` is that player's Champion Legend (107.4.d). */
export function isChampionLegend(
  state: GameState,
  playerId: PlayerId,
  instanceId: string,
): boolean {
  return state.players[playerId].legendZone.instanceId === instanceId;
}

/**
 * Scan every container for an instance id. Used to reject a duplicate
 * `instanceId` BEFORE mutating, so a created legend can never appear in two
 * zones (the invariant `zone-uniqueness` would otherwise be the only guard).
 */
function instanceExistsSomewhere(state: GameState, instanceId: string): boolean {
  for (const player of state.players) {
    const containers: CardInstance[][] = [
      player.hand,
      player.mainDeck,
      player.runeDeck,
      player.trash,
      player.banishment,
      player.base,
      player.runeBoard,
      [player.legendZone],
      ...(player.createdLegends ? [player.createdLegends] : []),
      ...(player.championZone ? [[player.championZone]] : []),
    ];
    for (const container of containers) {
      if (container.some((c) => c.instanceId === instanceId)) return true;
    }
  }
  for (const bf of state.battlefields) {
    if (bf.units.some((c) => c.instanceId === instanceId)) return true;
    if (bf.facedownCards?.some((c) => c.instanceId === instanceId)) return true;
  }
  return state.chain.some((c) => c.instanceId === instanceId);
}

/**
 * 174.2.b / 107.4.d.1 / 440.2.b.4 — Create a non-Champion Legend in a
 * player's Legend Zone.
 *
 * The caller builds the instance; this function validates and files it:
 *  - `cardType` must be "Legend" (174: only legends enter the Legend Zone),
 *  - `zone` must be "legendZone" (440.2.b.4; a legend may not be created in
 *    any other zone — 107.4.d.2),
 *  - `ownerId` and `controllerId` must both be `playerId` (174.1: legends are
 *    Owned by a player; the Legend Zone is that player's Non-Board zone, and
 *    rule 056 keeps Non-Board zones clear of other players' cards),
 *  - the instance id must not already exist in ANY zone (no duplicate Game
 *    Object).
 *
 * Ready (174.2.b): `exhausted` is normalised to `false` unless the caller
 * already set it to `true`, which is how an effect that "specifies otherwise"
 * expresses itself. The field is never silently flipped from exhausted to
 * ready.
 *
 * The `createdLegends` array is materialised only on the first creation, so a
 * state with no created legends keeps its previous serialized bytes.
 *
 * @returns true when the legend was created (this call always creates; the
 *          boolean exists so callers can record a rule event uniformly).
 */
export function createLegend(
  state: GameState,
  playerId: PlayerId,
  instance: CardInstance,
): boolean {
  const player = state.players[playerId];
  if (!player) {
    throw new Error(`createLegend: no player ${playerId}`);
  }
  if (instance.cardType !== "Legend") {
    throw new Error(
      `createLegend: instance ${instance.instanceId} is a ${instance.cardType}, ` +
        `not a Legend (rule 174.2.b / 107.4.d.1)`,
    );
  }
  if (instance.zone !== "legendZone") {
    throw new Error(
      `createLegend: instance ${instance.instanceId} has zone "${instance.zone}"; ` +
        `legends are Created in the Legend Zone (440.2.b.4, 107.4.d.2)`,
    );
  }
  if (instance.ownerId !== playerId || instance.controllerId !== playerId) {
    throw new Error(
      `createLegend: instance ${instance.instanceId} is owned by p${instance.ownerId} / ` +
        `controlled by p${instance.controllerId}; it cannot be created in p${playerId}'s ` +
        `Legend Zone (rule 174.1 / 056)`,
    );
  }
  if (instanceExistsSomewhere(state, instance.instanceId)) {
    throw new Error(
      `createLegend: instance ${instance.instanceId} already exists; a legend cannot be ` +
        `created twice (174.2.b)`,
    );
  }
  // 174.2.b: created ready unless the effect says otherwise. Only an explicit
  // `true` (the effect's own choice) is preserved.
  if (instance.exhausted !== true) instance.exhausted = false;

  if (!player.createdLegends) player.createdLegends = [];
  player.createdLegends.push(instance);

  state.resolutionTraces.push(`create-legend:${instance.instanceId} (174.2.b)`);
  return true;
}

/**
 * 107.4.d.2 — remove a Created (non-Champion) Legend from the Legend Zone and
 * place it in its owner's Banishment.
 *
 * The Champion Legend is NOT removable here: 107.4.d says it "cannot be
 * removed, moved, or displaced from this zone", so passing its instance id
 * fails loudly instead of quietly emptying the Champion slot.
 *
 * Removing the last created legend drops the `createdLegends` array entirely
 * (same materialisation rule as creation) so the state returns to its
 * pre-creation serialized shape.
 *
 * Rule 124.1: Banishment is a Non-Board zone, so the legend's Statuses are
 * cleared on arrival — it is not Stunned and not Exhausted.
 */
export function removeLegend(
  state: GameState,
  instanceId: string,
  destination: CreatedLegendExitZone,
): void {
  if (destination !== "banishment") {
    // 107.4.d.2: a non-Champion legend can exist only in the Legend Zone or
    // Banishment. Any other exit is a rule the engine must not invent.
    throw new UnsupportedRule(
      "107.4.d.2",
      `removeLegend: destination "${String(destination)}" is not supported ` +
        `(non-Champion legends may only leave the Legend Zone to Banishment)`,
    );
  }
  for (const player of state.players) {
    if (player.legendZone.instanceId === instanceId) {
      throw new Error(
        `removeLegend: ${instanceId} is the Champion Legend of p${player.id}; ` +
          `it cannot be removed from the Legend Zone (rule 107.4.d)`,
      );
    }
    const list = player.createdLegends;
    if (!list) continue;
    const index = list.findIndex((c) => c.instanceId === instanceId);
    if (index < 0) continue;

    const card = list[index]!;
    list.splice(index, 1);
    if (list.length === 0) delete player.createdLegends;

    // 108.6.a/b: each player's Banishment holds only their own cards, so the
    // destination is owner-routed.
    card.zone = "banishment";
    card.exhausted = false; // 124.1: statuses cease in a Non-Board zone
    player.banishment.push(card);

    state.resolutionTraces.push(`remove-legend:${instanceId}:banishment (107.4.d.2)`);
    return;
  }
  throw new Error(
    `removeLegend: no created legend ${instanceId} in any Legend Zone ` +
      `(the Champion Legend is the only other legend and cannot be removed, rule 107.4.d)`,
  );
}
