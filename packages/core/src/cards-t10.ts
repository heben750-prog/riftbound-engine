import { declarativeCard } from "./card-effects-spec.js";
import { registerCardIfNeeded } from "./carddefs.js";
import { materializeTargetSelector } from "./spec-v2.js";
import { resolveTriggeredPredict } from "./triggered-predict.js";
import { VISION_PREDICT_COUNT } from "./vision-predict.js";

const friendlyUnit = materializeTargetSelector({ kind: "chosenUnit", controller: "self" });

const frigidJewel = declarativeCard({
  entityId: "Frigid Jewel::Gear", name: "Frigid Jewel", cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Mind" }, targets: [],
  requires: ["triggered-ability", "draw", "temporary-modifier"],
  ruleBasis: "core-20261009: unl-074-219 — 414.1 (second card drawn), 403.2 (chosen friendly unit), 317.2.c (turn expiry).",
  triggeredAbilities: [{
    when: "cardsDrawn", drawnNthThisTurn: 2, targets: [friendlyUnit],
    ruleBasis: "core-20261009: 414.1 / 317.2.c — the controller's second draw gives +2 Might this turn.",
    effects: [{ op: "modifyMight", target: friendlyUnit, amount: 2, duration: "untilEndOfTurn" }],
  }],
}, []);

const karmaChanneler = declarativeCard({
  entityId: "Karma Channeler::Unit", name: "Karma, Channeler", cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Order" }, targets: [],
  requires: ["triggered-ability", "vision", "predict", "recycle", "buff"],
  ruleBasis: "core-20261009: ogn-235-298 — 817.1.b (Vision), 383.2 (once per recycle group), 403.2 (choose), 823 (Buff).",
  triggeredAbilities: [
    {
      when: "played", ruleBasis: "core-20261009: 817.1.b / 437.1 — Vision gives the controller a Predict choice on play.",
      resolve: ctx => resolveTriggeredPredict(ctx, "Karma, Channeler", VISION_PREDICT_COUNT),
    },
    {
      when: "cardsRecycled", targets: [friendlyUnit], effects: [{ op: "buff", target: friendlyUnit }],
      ruleBasis: "core-20261009: 383.2 / 823 — buff a friendly unit once per group recycled to your Main Deck.",
    },
  ],
}, []);

export function registerT10All(): void {
  registerCardIfNeeded("global", frigidJewel);
  registerCardIfNeeded("global", karmaChanneler);
}
