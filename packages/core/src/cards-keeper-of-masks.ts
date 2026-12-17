import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { createReflexiveTrigger } from "./triggers.js";
import { copyReferencedUnits } from "./reflexive-copy.js";
import { playTokens } from "./actions.js";
import { hereLocation } from "./cards-token.js";

const KEEPER_OF_MASKS_ENTITY_ID = "Keeper of Masks::Unit";

/** Token creation variant defined in tokens.ts (exhausted Reflection body). */
const KEEPER_REFLECTION_SPEC = "Reflection::base";

/** The two Reflection tokens "play two Reflection unit tokens here" creates. */
const KEEPER_TOKEN_COUNT = 2;

export const KeeperOfMasks: CardDefinition = {
  entityId: KEEPER_OF_MASKS_ENTITY_ID,
  name: "Keeper of Masks",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Mind" },
  // [Temporary] (816.1.b): removed in the Beginning Step, before scoring.
  temporary: true,
  targets: [],
  requires: ["triggered-ability", "token-create", "copy", "hidden", "temporary-keyword"],
  supportNotes: [],
  ruleBasis:
    "unl-081-219; '[Hidden]' / '[Temporary]' / 'When you play me, play two Reflection " +
    "unit tokens here. Then do this: They become copies of me.'; 383.4.a / 383.4.a.2 (played), " +
    "811.1 (Hidden), 816.1.b (Temporary), 440.1 / 440.2 (created into the named " +
    "location), 182 / 183 (created by the Keeper's controller), 184.1 (exhausted " +
    "entry), 187.6 (0-Might domainless Reflection body), 479.1.b / 479.1.b.1 (copy), " +
    "479.1.c (copy takes copyable, not layer-modified, traits).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      resolve: (ctx) => {
        const keeperId = ctx.item.instanceId;
        // "here": the Battlefield or Base the Keeper is on (Legion precedent).
        const location = hereLocation(ctx.state, keeperId, "Keeper of Masks");
        // 440.1 / 440.2: the batch is created before any copy, and every token
        // is validated before the first is inserted (atomic).
        const tokens = location === undefined ? [] : playTokens(ctx.state, {
          specId: KEEPER_REFLECTION_SPEC,
          controllerId: ctx.item.controllerId,
          location,
          count: KEEPER_TOKEN_COUNT,
        });
        createReflexiveTrigger(ctx, 1, [keeperId, ...tokens.map(token => token.instanceId)]);
      },
      ruleBasis:
        "unl-081-219 — 'When you play me, play two Reflection unit tokens here. " +
        "Then do this: They become copies of me.' (383.4.a / 383.4.a.2, 388, 440.1 / 440.2, 479.1.b, 187.6)",
    },
    copyReferencedUnits("Then do this: They become copies of me. (388, 479.1.b)"),
  ],
};

export function registerKeeperOfMasks(): void {
  if (!hasCardDefinition(KeeperOfMasks.entityId)) registerCard(KeeperOfMasks);
}

// Registering on import mirrors the other card modules (cards-mirror-image.ts).
registerKeeperOfMasks();
