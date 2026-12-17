import type { CardDefinition, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { createReflexiveTrigger } from "./triggers.js";
import { copyReferencedUnits } from "./reflexive-copy.js";
import { playToken } from "./actions.js";
// Board-only "unit" is the shared cards-real helper (355.9.a.1; the Champion
// Zone is Non-Board, 108.3.b). Reused, not re-derived per card.
import { isBoardUnit } from "./cards-real.js";

const MIRROR_IMAGE_ENTITY_ID = "Mirror Image::Spell";

/** "Choose a unit." — any Board Unit, either player's (355.9.a.1). */
const anyUnit: TargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => isBoardUnit(state, instanceId),
};

export const MirrorImage: CardDefinition = {
  entityId: MIRROR_IMAGE_ENTITY_ID,
  name: "Mirror Image",
  cardType: "Spell",
  // No [Action]/[Reaction] keyword → default timing (310.1.a).
  timing: ["default"],
  cost: {
    energy: 3,
    powerAmount: 2,
    // Primary Domain for display; the payment gate uses the full set.
    powerDomain: "Mind",
    powerDomains: ["Mind", "Order"],
  },
  targets: [anyUnit],
  requires: ["copy", "token-create", "targeting", "temporary-keyword"],
  supportNotes: [],
  ruleBasis: "unl-200-219; 388 (Then do this), 184.1 (ready entry), 479.1.b (copy), 816 (Temporary), 359.3.e.5",
  resolve: (ctx) => {
    const originalId = ctx.item.targetInstanceIds[0];
    if (!originalId || !isBoardUnit(ctx.state, originalId)) return;
    const token = playToken(ctx.state, {
      specId: "Reflection::base",
      controllerId: ctx.item.controllerId,
      location: "base",
      ready: true,
    });
    createReflexiveTrigger(ctx, 0, [originalId, token.instanceId]);
  },
  triggeredAbilities: [copyReferencedUnits("Then do this: It becomes a copy of that unit. Give it [Temporary]. (388, 479.1.b, 816)", true)],
};

if (!hasCardDefinition(MIRROR_IMAGE_ENTITY_ID)) registerCard(MirrorImage);
