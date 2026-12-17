import { declarativeCard } from "./card-effects-spec.js";
import { getCardDefinition } from "./carddefs.js";
import { offerZonePlay } from "./reveal-play.js";
import { ownTrashSelector } from "./trash-target-selector.js";

const trashSpells = ownTrashSelector({ description: "a spell in your trash", cardTypes: ["Spell"] });
const ruleBasis = "core-20261009 ogn-112-298 / 473.2, 206.1, 356, 417";

export const kaisaEvolutionary = declarativeCard({
  entityId: "KaiSa Evolutionary::Unit", name: "Kai'Sa, Evolutionary", cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Mind" }, targets: [],
  requires: ["ganking", "triggered-ability", "play-from-zone", "recycle"], ruleBasis,
  triggeredAbilities: [{ when: "conquered", ruleBasis, resolve: ({ state, item }) => {
    if (item.revealPlayAnswer) return;
    const points = state.players[item.controllerId].points;
    const eligible = trashSpells.candidates(state, item.controllerId).filter(card =>
      (getCardDefinition(card.entityId)?.cost.energy ?? card.energy ?? 0) < points);
    offerZonePlay(state, item, { from: "trash", destination: "ordinary", ignore: "energy",
      exitReplacement: { destination: "recycle", sourceEntityId: item.entityId, sourceKey: item.chainItemId },
    }, eligible, { optional: true });
  } }],
}, []);
