import { declarativeCard } from "./card-effects-spec.js";
import { COMBAT_WON_TRIGGER_WHEN } from "./triggers.js";

const combatBasis = "core-20261009: rad-024-167 / 468.3, 383.2 — When you win a combat here, draw 1.";

export const BlossomingDreamroot = declarativeCard({
  entityId: "Blossoming Dreamroot::Gear",
  name: "Blossoming Dreamroot",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["deploy", "triggered-ability", "draw"],
  ruleBasis: "core-20261009: rad-024-167 / 830.1.b (Deploy), 468.3 (win a combat here), 383.2 (draw at resolution).",
  triggeredAbilities: [{
    when: COMBAT_WON_TRIGGER_WHEN,
    effects: [{ op: "draw", who: "self", count: 1 }],
    ruleBasis: combatBasis,
  }],
}, []);
