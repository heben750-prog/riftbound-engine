import { declarativeCard } from "./card-effects-spec.js";
import { registerCardIfNeeded } from "./carddefs.js";

export const SPIRIT_WHEEL_ENTITY_ID = "Spirit Wheel::Gear";

const ruleBasis = "core-20261009: sfd-144-221 / 355.5, 355.7, 383.2–383.3 (choose a friendly unit), " +
  "403.1, 405.1–405.2 (optional cost), 416.2 (exhaust this), 431 (draw 1).";

export const SpiritWheel = declarativeCard({
  entityId: SPIRIT_WHEEL_ENTITY_ID, name: "Spirit Wheel", cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [], requires: ["chosen", "triggered-ability"], ruleBasis,
  triggeredAbilities: [{
    when: "chosen", filter: { event: "chosen", relation: "friendly", performedBy: "sourceController" },
    optional: true, cost: { energy: 1, powerAmount: 0, powerDomain: "Chaos", exhaustSelf: true },
    effects: [{ op: "draw", count: 1 }], ruleBasis,
  }],
}, []);

export function registerSpiritWheel(): void {
  registerCardIfNeeded("global", SpiritWheel);
}
