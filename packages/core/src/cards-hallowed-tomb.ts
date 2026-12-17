import { registerCardIfNeeded } from "./carddefs.js";
import { canonicalCardName } from "./cost-modification.js";
import type { PlayerState } from "./types.js";

const ruleBasis = "core-20261009, ogn-281-298: 473.2.b (hold), 103.3.a.3 (same named Chosen Champion), 108.3.c.1 (empty Champion Zone), 403.2 (choice)";

function championInTrash(player: PlayerState, instanceId: string | undefined) {
  return player.trash.find(card => card.zone === "trash" && card.ownerId === player.id && card.cardType === "Unit" &&
    card.instanceId === instanceId && canonicalCardName(card.entityId) === canonicalCardName(player.championEntityId));
}

export function registerHallowedTomb(): void {
  registerCardIfNeeded("battlefield", {
    entityId: "Hallowed Tomb::Battlefield", name: "Hallowed Tomb", cardType: "Battlefield",
    cost: { energy: 0, powerAmount: 0, powerDomain: "Colorless" }, targets: [], supportNotes: [],
    requires: ["triggered-ability", "targeting"], ruleBasis, resolve: () => {},
    triggeredAbilities: [{
      when: "held", optional: true, ruleBasis,
      targets: [{ description: "your Chosen Champion in your trash", sourceZones: ["trash"], cardTypes: ["Unit"],
        countMin: 1, countMax: 1, isValid: (state, instanceId, _chosen, controller) =>
          !!championInTrash(state.players[controller], instanceId),
      }],
      resolve: ({ state, item }) => {
        const player = state.players[item.controllerId];
        const card = championInTrash(player, item.targetInstanceIds[0]);
        if (!card || player.championZone) return;
        player.trash.splice(player.trash.indexOf(card), 1);
        delete card.trashEntrySeq;
        card.zone = "championZone";
        card.controllerId = card.ownerId;
        player.championZone = card;
      },
    }],
  });
}
