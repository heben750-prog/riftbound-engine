import { buffUnit } from "./buffs.js";
import { registerCardIfNeeded, type TriggeredAbilityDefinition } from "./carddefs.js";
import { drawCards, findUnit } from "./effects.js";
import { channelRunes, readyRunes } from "./resources.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isFaceUpUnit } from "./unit-type.js";

const ownEquipment: Pick<TriggeredAbilityDefinition, "when" | "condition"> = {
  when: "attached",
  condition: (_state, source, event) => event?.kind === "attached" && event.attachKind === "Equipment" && event.playerId === source.controllerId,
};

export function registerAttachmentUnits(): void {
  registerCardIfNeeded("global", {
    entityId: "Aphelios Exalted::Unit", name: "Aphelios, Exalted", cardType: "Unit", ruleBasis: "sfd-049-221",
    cost: { energy: 4, powerAmount: 1, powerDomain: "Calm" }, targets: [], resolve: () => {},
    requires: ["gear-attach", "triggered-ability", "ready", "channel-rune", "buff", "targeting"],
    triggeredAbilities: [{ ...ownEquipment, ruleBasis: "sfd-049-221 / 403.2", modes: ["ready", "channel", "buff"], modeOncePerTurn: true,
      targets: [{ description: "a friendly unit", onlyForMode: "buff", countMin: 1, countMax: 1,
        isValid: (state, id, _chosen, player) => {
          const unit = findUnit(state, id);
          return !!unit && isFaceUpUnit(unit) && unit.controllerId === player;
        } }],
      resolve: ({ state, item }) => {
        switch (item.chosenMode) {
          case "ready": readyRunes(state.players[item.controllerId], 2); break;
          case "channel": channelRunes(state, item.controllerId, 1, { arriveExhausted: true }); break;
          case "buff": {
            const unit = findUnit(state, item.targetInstanceIds[0]!);
            if (unit && isFaceUpUnit(unit) && unit.controllerId === item.controllerId) buffUnit(state, unit.instanceId, appliedByItem(item));
            break;
          }
        }
      },
    }],
  });
  registerCardIfNeeded("global", {
    entityId: "Jax Unrelenting::Unit", name: "Jax, Unrelenting", cardType: "Unit", ruleBasis: "sfd-119-221",
    cost: { energy: 4, powerAmount: 1, powerDomain: "Body" }, targets: [], resolve: () => {}, weaponmaster: true,
    requires: ["gear-attach", "weaponmaster", "triggered-ability", "draw"],
    triggeredAbilities: [{ ...ownEquipment, ruleBasis: "sfd-119-221 / 403.1", optional: true,
      costWithinInstruction: { kind: "energy", amount: 1 },
      resolve: ({ state, item, rng }) => { drawCards(state, item.controllerId, 1, rng); },
    }],
  });
}
