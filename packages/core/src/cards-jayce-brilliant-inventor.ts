/**
 * JAYCE-R2 — Jayce, Brilliant Inventor (Unit, ven-068-166).
 *
 * Printed text (cards-20261031.json, ven-068-166, verbatim):
 *   "When you play me or the first time you play a non-token gear each turn, you may
 *    ready something besides me that's exhausted."
 *
 * Two triggered abilities share one effect (the "you may" ready, 383.3.a / 403.1):
 *   0  `when: "played"`     — "When you play me" (383.4.a, source-self).
 *   1  `when: "cardPlayed"` — "the first time you play a non-token gear each turn"
 *                             (383.4.a, Gear only, first Gear of the turn via the
 *                             Gear-only ledger `gearsPlayedThisTurn`).
 *
 * "Something besides me that's exhausted" — scope decided from the rules, not guessed:
 *  - 416.1: Readying acts on a NON-SPELL Game Object on the board. The engine's
 *    trigger target pool and ready primitives cover Units (readyUnit) and Gear
 *    (readyGear), on either Base or a Battlefield (including a deployed Gear slot).
 *  - Runes (107.1.c: Runes are in a Base, so they are on the Board) and the Legend Zone
 *    (107.4: part of The Board; the Legend is a Game Object, 107.4.c) are Game Objects on
 *    the Board, so they qualify too (416.1; 355.9.a.4 names the Legend Zone as a target
 *    zone). They are offered through the "runeBoard" / "legendZone" trigger pools and
 *    readied by `readyRuneById` / `readyLegendById` (effects.ts).
 *  - Battlefields are never exhausted (no rule exhausts one), so they never qualify.
 *
 * Source exclusion: "besides me" is a targeting restriction (355.9.b) → `excludeSource`.
 * Exhausted: the candidate must currently be exhausted (416.1 / 416.2). A target that is
 * no longer a legal candidate at resolution is skipped (403.2 / 359.3.e.5).
 */
import type { CardDefinition, ResolveContext, TriggerTargetSpec, TriggeredAbilityDefinition } from "./carddefs.js";
import { getCardDefinition, hasCardDefinition, registerCard } from "./carddefs.js";
import { findBoardCard } from "./gear.js";
import { legendZoneCardsOf } from "./legend-zone.js";
import { readyGear, readyLegendById, readyRuneById, readyUnit, UnsupportedRule } from "./effects.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { CARD_PLAYED_TRIGGER_WHEN } from "./triggers.js";

export const JAYCE_BRILLIANT_INVENTOR_ENTITY_ID = "Jayce Brilliant Inventor::Unit";

/** Printed cost: 6 Energy + 1 Mind Power (the card's `attributes.energy` / `power`). */
export const JAYCE_BRILLIANT_INVENTOR_ENERGY = 6;
export const JAYCE_BRILLIANT_INVENTOR_POWER = 1;
export const JAYCE_BRILLIANT_INVENTOR_DOMAIN = "Mind";

/**
 * The non-spell Board Game Object a "ready" can name by instance (416.1): a Unit or Gear
 * on the Board, a Rune on a Rune Board (107.1.c), or a Legend in a Legend Zone (107.4).
 * Undefined when the instance is none of these.
 */
export function findReadyableObject(state: GameState, instanceId: string): CardInstance | undefined {
  const board = findBoardCard(state, instanceId);
  if (board !== undefined) return board;
  for (const player of state.players) {
    const rune = player.runeBoard.find((c) => c.instanceId === instanceId);
    if (rune !== undefined) return rune;
    const legend = legendZoneCardsOf(player).find((c) => c.instanceId === instanceId);
    if (legend !== undefined) return legend;
  }
  return undefined;
}

/**
 * "something besides me that's exhausted" (416.1 non-spell Board Game Object; 416.2
 * Exhausted): a Unit, Gear, Rune or Legend, currently exhausted. The source exclusion
 * is handled by `excludeSource`, not here.
 */
function isExhaustedReadyCandidate(state: GameState, instanceId: string): boolean {
  const card = findReadyableObject(state, instanceId);
  return card !== undefined
    && (card.cardType === "Unit" || card.cardType === "Gear" || card.cardType === "Rune" || card.cardType === "Legend")
    && card.exhausted === true;
}

export const somethingExhausted: TriggerTargetSpec = {
  description: "something besides me that's exhausted (a unit, gear, rune or legend on the board)",
  countMin: 1,
  countMax: 1,
  cardTypes: ["Unit", "Gear", "Rune", "Legend"],
  sourceZones: ["board", "runeBoard", "legendZone"],
  excludeSource: true,
  isValid: (state, instanceId) => isExhaustedReadyCandidate(state, instanceId),
};

/**
 * The printed card type of an instance already in the play ledger, located in every zone
 * a played card can occupy (including the Chain). Undefined = not located.
 */
export function cardTypeOfLedgerInstance(state: GameState, instanceId: string): string | undefined {
  for (const player of state.players) {
    const pools: Array<readonly CardInstance[] | undefined> = [
      player.base, player.hand, player.mainDeck, player.runeDeck, player.runeBoard, player.trash, player.banishment,
    ];
    for (const pool of pools) {
      const found = pool?.find((card) => card.instanceId === instanceId);
      if (found !== undefined) return found.cardType;
    }
    if (player.legendZone?.instanceId === instanceId) return player.legendZone.cardType;
    if (player.championZone?.instanceId === instanceId) return player.championZone.cardType;
  }
  for (const bf of state.battlefields) {
    const pools: Array<readonly CardInstance[] | undefined> = [bf.units, bf.deployGears, bf.facedownCards];
    for (const pool of pools) {
      const found = pool?.find((card) => card.instanceId === instanceId);
      if (found !== undefined) return found.cardType;
    }
  }
  for (const item of state.chain) {
    if (item.instanceId === instanceId) return getCardDefinition(item.entityId)?.cardType;
  }
  return undefined;
}

/**
 * "the first time you play a non-token gear each turn" (383.2.a): true when no Gear this
 * player played earlier this turn is in the play ledger (`cardsPlayedThisTurn`, written
 * for every completed play, 383.4.a). The walk stops at the played instance itself, so only
 * plays that came before it count. Reads existing semantic state only: no new ledger field,
 * so no game that never plays this card changes its semantic hash.
 *
 * An earlier entry whose card cannot be located is an explicit failure (UnsupportedRule),
 * never a guess that could fire the ability for a second Gear.
 */
export function isFirstGearPlayedThisTurn(state: GameState, playerId: PlayerId, eventInstanceId: string): boolean {
  const ledger = state.players[playerId]!.cardsPlayedThisTurn.filter((entry) => entry.turnNumber === state.turnCount);
  for (const entry of ledger) {
    if (entry.instanceId === eventInstanceId) return true;
    const type = cardTypeOfLedgerInstance(state, entry.instanceId);
    if (type === undefined) {
      throw new UnsupportedRule(
        "383.2.a",
        `Jayce, Brilliant Inventor: earlier play ${entry.instanceId} this turn cannot be located, so "first gear each turn" cannot be decided`,
      );
    }
    if (type === "Gear") return false;
  }
  return true;
}

/**
 * Ready the chosen object at resolution. The target is re-checked (403.2): a target
 * that left the Board or is no longer exhausted is skipped; the ready primitives are
 * idempotent on a Ready object (416.1.b / 415.1.c).
 */
function readyChosenSomething(ctx: ResolveContext): void {
  const id = ctx.item.targetInstanceIds[0];
  const card = id !== undefined ? findReadyableObject(ctx.state, id) : undefined;
  if (id === undefined || card === undefined || !isExhaustedReadyCandidate(ctx.state, id)) {
    ctx.log("Jayce, Brilliant Inventor: chosen object is no longer an exhausted board object — no effect (403.2)");
    return;
  }
  const readied = readyByCardType(ctx.state, id, card.cardType);
  ctx.log(`Jayce, Brilliant Inventor: ${readied ? "readied" : "no change to"} ${id} (416.1)`);
}

/** Dispatch to the per-type ready entry point (416.1; 107.1.c Runes, 107.4 Legend Zone). */
export function readyByCardType(state: GameState, id: string, cardType: string): boolean {
  switch (cardType) {
    case "Unit": return readyUnit(state, id);
    case "Gear": return readyGear(state, id);
    case "Rune": return readyRuneById(state, id);
    case "Legend": return readyLegendById(state, id);
    default: throw new UnsupportedRule("416.1", `Jayce, Brilliant Inventor: no ready entry point for ${cardType} ${id}`);
  }
}

const RULE_BASIS_CORE =
  "core-20261009: ven-068-166; 'When you play me or the first time you play a non-token gear each turn, " +
  "you may ready something besides me that's exhausted.' — 383.3.a / 403.1 (you may), 355.9 / 355.9.b " +
  "(another object, not the source), 416.1 / 416.2 (ready a non-spell Board object; exhausted), 107.1 / 107.4 " +
  "(The Board; Runes and the Legend Zone are Board objects, readied per instance), 403.2 (target " +
  "legality re-checked at resolution), 187.1 (a token is not played, so the Gear ledger never records one).";

/** `when you play me` (383.4.a, source-self). */
const whenPlayedMe: TriggeredAbilityDefinition = {
  when: "played",
  optional: true,
  targets: [somethingExhausted],
  ruleBasis: RULE_BASIS_CORE,
  resolve: readyChosenSomething,
};

/** `the first time you play a non-token gear each turn` (383.4.a, Gear, first of the turn). */
const firstGearEachTurn: TriggeredAbilityDefinition = {
  when: CARD_PLAYED_TRIGGER_WHEN,
  optional: true,
  condition: (state, source, event) =>
    event?.kind === "cardPlayed" &&
    event.cardType === "Gear" &&
    event.playerId === source.controllerId &&
    isFirstGearPlayedThisTurn(state, event.playerId, event.sourceInstanceId),
  targets: [somethingExhausted],
  ruleBasis: RULE_BASIS_CORE,
  resolve: readyChosenSomething,
};

export const JayceBrilliantInventor: CardDefinition = {
  entityId: JAYCE_BRILLIANT_INVENTOR_ENTITY_ID,
  name: "Jayce, Brilliant Inventor",
  cardType: "Unit",
  cost: {
    energy: JAYCE_BRILLIANT_INVENTOR_ENERGY,
    powerAmount: JAYCE_BRILLIANT_INVENTOR_POWER,
    powerDomain: JAYCE_BRILLIANT_INVENTOR_DOMAIN,
  },
  targets: [],
  requires: ["triggered-ability", "ready", "ready-gear"],
  supportNotes: [],
  ruleBasis: RULE_BASIS_CORE,
  resolve: () => {},
  triggeredAbilities: [whenPlayedMe, firstGearEachTurn],
};

/** Register Jayce, Brilliant Inventor. Idempotent. */
export function registerJayceBrilliantInventor(): void {
  if (!hasCardDefinition(JayceBrilliantInventor.entityId)) registerCard(JayceBrilliantInventor);
}
