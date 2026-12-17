/**
 * Power, Might 4; OGN #193, alternate art and OPP promo share one entity).
 *
 * Text: "You may play me to an open battlefield.
 *        Friendly units may be played to open battlefields."
 *
 *  #1 self-grant   — `playableToOpenBattlefield` (355.2.b, same as Sneaky Deckhand).
 *  #2 friendly grant — `grantsOpenBattlefieldPlayToFriendlyUnits` (355.2.b): read live by
 *     actions.ts::canPlayUnitToBattlefield, the single play-location legality function
 *     behind both the enumerator and validateAction. The open Battlefield definition is
 *     rule 171 (no Units, no controller). The grant only exists while Miss Fortune is a
 *     face-up Unit on the Board under the player's control; it affects Unit plays, including
 *     token Units (185.2.d). No GameState field is added (semantic hash unchanged
 *     for games without the card).
 *
 * The earlier matrix reference to 323.6 was wrong and is deleted.
 */
import type { CardDefinition } from "./carddefs.js";
import { getCardDefinition, registerCard } from "./carddefs.js";

export const MISS_FORTUNE_BUCCANEER_ENTITY_ID = "Miss Fortune Buccaneer::Unit";

export const MissFortuneBuccaneer: CardDefinition = {
  entityId: MISS_FORTUNE_BUCCANEER_ENTITY_ID,
  name: "Miss Fortune, Buccaneer",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Chaos" },
  targets: [],
  requires: ["play-location", "continuous-effect"],
  supportNotes: [],
  playableToOpenBattlefield: true,
  grantsOpenBattlefieldPlayToFriendlyUnits: true,
  ruleBasis:
    "core-20261009: ogn-193-298 Miss Fortune, Buccaneer; 'You may play me to an open " +
    "battlefield. Friendly units may be played to open battlefields.' — 355.2.b " +
    "(effect-granted play location), 171 (open battlefield: no Units, no controller)",
  resolve: () => {},
};

/** Idempotent; module side effect like every other cards-*.ts batch. */
export function registerR85BatchE(): void {
  if (getCardDefinition(MISS_FORTUNE_BUCCANEER_ENTITY_ID) === undefined) {
    registerCard(MissFortuneBuccaneer);
  }
}

registerR85BatchE();
