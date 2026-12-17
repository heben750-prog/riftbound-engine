import { findUnit } from "./effects.js";
import { boardGears } from "./gear.js";
import { legendZoneCardsOf } from "./legend-zone.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

/**
 * The instance ids of every Unit currently on the board (both players), in the
 * engine's stable traversal order: base (array order, player 0 then player 1),
 * then each Battlefield in index order, then each champion. Used to enumerate
 * the legal target choices of a Pending single-target triggered ability
 * (403.2) — the ability's own spec decides which of them are legal ("a
 * friendly unit", "a unit at a battlefield", "another unit", …). Gear in the
 * base array are skipped (148.2: Gear are not Units).
 */
function boardUnitCandidates(state: GameState): string[] {
  const out: string[] = [];
  // 182/188: every Base-resident Unit, whoever stores it — this is a
  // both-players pool, so the physical arrays are the right scan, but the
  // order must stay "player 0 then 1, array order" — the control view of each
  // player would reorder a taken Unit. Traverse the arrays and include every
  // Unit regardless of controller (the spec's isValid decides legality).
  for (const player of state.players) {
    for (const card of player.base) {
      // 355.9.a.3 / 422.3 / 811.1.c.1: a facedown card is a "facedown card",
      // never a "Unit" — not even for its own controller.
      if (isUnitInstance(card) && !card.hidden) out.push(card.instanceId);
    }
  }
  for (const bf of state.battlefields) {
    for (const card of bf.units) {
      if (isUnitInstance(card) && !card.hidden) out.push(card.instanceId);
    }
  }
  // 108.3 / 108.3.b + 355.9.a.1: a Champion still in the Champion Zone is a
  // Non-Board card, never a Board Unit candidate.
  return out;
}

interface TriggerTargetCandidate {
  gainedTypes?: CardInstance["gainedTypes"];
  instanceId: string;
  cardType: string;
}

/**
 * Candidate pool for a single-target triggered ability (355.9.a / 355.10.a).
 *
 * - `undefined` / `["board"]`: exactly `boardUnitCandidates(state)` — same
 *   content and order as before Round 9 (default semantics unchanged).
 * - `["trash"]`: the TRIGGER CONTROLLER's own trash ("your trash", 108.2), in
 *   the trash array's order.
 * - both: board candidates first, then trash, de-duplicated by instanceId
 *   (board wins on a duplicate).
 *
 * The spec's `cardTypes` restriction is applied by the caller; `isValid`
 * remains the authority on every other targeting rule.
 */
export function triggerTargetCandidates(
  state: GameState,
  controllerId: PlayerId,
  sourceZones:
    | readonly ("board" | "trash" | "allTrashes" | "base" | "battlefield" | "all" | "runeBoard" | "legendZone")[]
    | undefined,
  /**
   * B4 · E11 — the board LOCATIONS this spec allows. `undefined` = the
   * pre-existing "any board location" pool (unchanged). `["base"]` /
   * `["battlefield"]` narrow the same candidates to one location.
   */
  boardLocations?: ReadonlySet<"base" | "battlefield">,
  /**
   * Printed card-type restriction of the spec. Omitted keeps the historical
   * pool byte-for-byte (Board Units only). Naming "Gear" additionally admits
   * Board Gear — including Deploy Gear in `bf.deployGears` (830.1.b.3), which
   * the unit-only pool could never surface.
   */
  cardTypes?: readonly ("Unit" | "Spell" | "Gear" | "Rune" | "Legend")[],
): TriggerTargetCandidate[] {
  // Mech 3551 — "allTrashes" is now a legal TRIGGER pool too (a printed "any
  // trash", 108.2: BOTH players' trashes, in player order). The other
  // source-zone members are still spell-only on the trigger path and are
  // rejected before this helper runs.
  const zones = sourceZones ?? ["board"];
  const out: TriggerTargetCandidate[] = [];
  const seen = new Set<string>();
  if (
    zones.includes("board") ||
    zones.includes("all") ||
    zones.includes("base") ||
    zones.includes("battlefield")
  ) {
    // Units keep the historical traversal/order. Board Gear is appended only
    // when the spec explicitly prints a Gear restriction, so no pre-existing
    // unit-only trigger silently widens its pool.
    const includeGear = cardTypes?.includes("Gear") === true;
    const boardCards: CardInstance[] = [];
    for (const instanceId of boardUnitCandidates(state)) {
      const card = findUnit(state, instanceId);
      if (card !== undefined) boardCards.push(card);
    }
    if (includeGear) {
      boardCards.push(...boardGears(state));
    }
    for (const card of boardCards) {
      const instanceId = card.instanceId;
      if (seen.has(instanceId)) continue;
      if (boardLocations !== undefined) {
        // A candidate whose location cannot be determined is never offered:
        // the pool is a printed restriction, so "unknown" must not widen it.
        const location = card.zone === "battlefield" ? "battlefield" : "base";
        if (!boardLocations.has(location)) continue;
      }
      seen.add(instanceId);
      out.push(card);
    }
  }
  if (zones.includes("trash")) {
    for (const card of state.players[controllerId].trash) {
      if (seen.has(card.instanceId)) continue;
      seen.add(card.instanceId);
      out.push({ instanceId: card.instanceId, cardType: card.cardType });
    }
  }
  // 107.1.c / 416.1: Runes are Game Objects on the Board (in their controller's Base), so a
  // declared "runeBoard" pool is every player's channeled Rune, in player order.
  // 107.4 / 355.9.a.4: the Legend Zone is part of The Board; "legendZone" is every player's
  // Legend Zone object. Each is offered only when the spec declares it (pre-existing pools
  // byte-identical), and `isValid` / finalization still judge the printed restriction.
  if (zones.includes("runeBoard")) {
    for (const player of state.players) {
      for (const card of player.runeBoard) {
        if (seen.has(card.instanceId)) continue;
        seen.add(card.instanceId);
        out.push({ instanceId: card.instanceId, cardType: card.cardType });
      }
    }
  }
  if (zones.includes("legendZone")) {
    for (const player of state.players) {
      for (const card of legendZoneCardsOf(player)) {
        if (seen.has(card.instanceId)) continue;
        seen.add(card.instanceId);
        out.push({ instanceId: card.instanceId, cardType: card.cardType });
      }
    }
  }
  // Mech 3551 — "any trash": BOTH players' trashes in player order, after the
  // board (and after the controller's own trash when both are declared).
  // De-duplicated by instanceId like every other member.
  if (zones.includes("allTrashes")) {
    for (const player of state.players) {
      for (const card of player.trash) {
        if (seen.has(card.instanceId)) continue;
        seen.add(card.instanceId);
        out.push({ instanceId: card.instanceId, cardType: card.cardType });
      }
    }
  }
  return out;
}
