import type { TriggeredAbilityDefinition } from "./carddefs.js";
import { isBoardUnit } from "./cards-real.js";
import { applyCopyCharacteristics } from "./copy.js";
import { findUnit } from "./effects.js";

export function copyReferencedUnits(ruleBasis: string, giveTemporary = false): TriggeredAbilityDefinition {
  return {
    when: "reflexive",
    ruleBasis,
    resolve: ({ state, item }) => {
      const [sourceId, ...recipientIds] = item.reflexiveReferents ?? [];
      if (!sourceId) throw new Error(`Missing copy referents for ${item.chainItemId}`);
      for (const recipientId of recipientIds) {
        const recipient = findUnit(state, recipientId);
        if (!recipient || !isBoardUnit(state, recipientId)) continue;
        if (isBoardUnit(state, sourceId)) {
          applyCopyCharacteristics(state, recipient, { instanceId: sourceId }, "permanent");
        }
        if (giveTemporary) {
          const keywords = (recipient.keywords ??= []);
          if (!keywords.includes("Temporary")) keywords.push("Temporary");
        }
      }
    },
  };
}
