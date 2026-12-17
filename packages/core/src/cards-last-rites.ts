/**
 * Last Rites (sfd-150-221) - Gear, Chaos, 3 Energy, Epic.
 *
 * Printed text (cards-20260909 snapshot, rich + accessibility text agree):
 *   "[Equip] 1 [Chaos] Rune, Recycle 2 cards from your trash
 *    (Pay the cost: Attach this to a unit you control.)"
 *   accessibility: "[Equip] [C], Recycle 2 cards from your trash (Pay the cost: ...)"
 *
 * Rules (core-20261009):
 *  - 818.1.c.2: Equip is functionally short for "[Cost]: Attach this gear to a unit you control."
 *  - 818.1.c.3: Equip costs may include both resource costs and non-resource costs. Here the
 *    resource part is 1 Chaos Power (`equipCost`); the non-resource part is "Recycle 2 cards from
 *    your trash" (`equipRecycleFromTrash: 2`). "Recycle 2" is a Recycle cost, NOT an alternative
 *    to the Power: both are paid, all-or-nothing.
 *  - 417.3: a Recycle cost must be completable to be paid, so Last Rites is not offered with fewer
 *    than 2 eligible cards in the controller's own Trash (Runes are never eligible, 417.1.b).
 *  - 417.1.a / 417.1.c: the recycled cards go to the bottom of their OWNER's Main Deck.
 *  - 137 / 435.1 / 436: official gallery SFD-150/221 prints Might Bonus +2.
 *
 * Shared primitive: the Equip Recycle component is `GearDefinitionData.equipRecycleFromTrash`
 * (carddefs.ts); its validate / enumerate / apply live in actions.ts (equipGear), reusing the
 * activated-ability Recycle selection checks (`recycleCostIdsError`). The [Weaponmaster] Equip
 * choice fails closed for this Gear (it has no Recycle selection).
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { offerZonePlay } from "./reveal-play.js";

export const LAST_RITES_ENTITY_ID = "Last Rites::Gear";

/** Printed Equip: 1 Chaos Power (the rune icon in the Equip cost). */
export const LAST_RITES_EQUIP_RECYCLE_COUNT = 2;

export const LastRites: CardDefinition = {
  entityId: LAST_RITES_ENTITY_ID,
  name: "Last Rites",
  cardType: "Gear",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Chaos" },
  gear: {
    // Official gallery SFD-150/221 mightBonus.value.id; CR 137.
    mightBonus: 2,
    // 818.1.c.2 / 818.1.c.3: resource part of the Equip cost = 1 Chaos Power.
    equipCost: { energy: 0, powerAmount: 1, powerDomain: "Chaos" },
    // 818.1.c.3 / 417.3: non-resource part = "Recycle 2 cards from your trash".
    equipRecycleFromTrash: LAST_RITES_EQUIP_RECYCLE_COUNT,
  },
  targets: [],
  requires: ["gear", "equip-attach", "power-payment", "recycle"],
  triggeredAbilities: (["conquered", "held"] as const).map(when => ({
    when, appendedToBearer: true, pairedScoreTrigger: true,
    ruleBasis: "SFD-150/221, 383.4, 356: the bearer may play a unit from its controller's trash at its ordinary price.",
    resolve: ({ state, item }) => {
      if (item.revealPlayAnswer) return;
      const units = state.players[item.controllerId].trash.filter(card => card.cardType === "Unit");
      offerZonePlay(state, item, { from: "trash", destination: "ordinary" }, units, { optional: true });
    },
  })),
  supportNotes: [],
  ruleBasis:
    "core-20261009: sfd-150-221; 818.1.c.2 ([Equip] is a Cost: Attach this gear to a unit you control), " +
    "818.1.c.3 (Equip costs may include non-resource costs: Recycle 2 cards from your trash), " +
    "417.1.a / 417.1.c (recycled cards go to the bottom of their owner's Main Deck), " +
    "417.1.b (Runes are not Main Deck cards and cannot be selected), 417.3 (a Recycle cost must be completable), " +
    "435.1 (Attach / Top-Most Card).",
  // Gear never resolves as a Chain item (Equip runs as an off-chain action, actions.ts::equipGear).
  resolve: () => {},
};

/** Idempotent global registration. */
export function registerLastRites(): void {
  if (hasCardDefinition(LAST_RITES_ENTITY_ID)) return;
  registerCard(LastRites);
}
