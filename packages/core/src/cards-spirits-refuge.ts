import { declarativeCard } from "./card-effects-spec.js";
import { registerCardIfNeeded } from "./carddefs.js";
import { installStaticKeywordGrant } from "./keyword-grant-expression.js";
import { materializeTargetSelector } from "./spec-v2.js";

const friendlyUnit = materializeTargetSelector({ kind: "chosenUnit", controller: "self" });
const spiritsRefuge = declarativeCard({
  entityId: "Spirits Refuge::Gear", name: "Spirit's Refuge", cardType: "Gear",
  cost: { energy: 2, powerAmount: 1, powerDomain: "Calm" }, targets: [],
  requires: ["triggered-ability", "buff", "continuous-effect", "deflect"],
  ruleBasis: "core-20261009: ogn-063-298 — 383.2 / 823 (buff on play), 479.3 / 809 (Deflect if absent).",
  triggeredAbilities: [{
    when: "played", targets: [friendlyUnit], effects: [{ op: "buff", target: friendlyUnit }],
    ruleBasis: "core-20261009: 383.2 / 403.2 / 823 — when played, buff a friendly unit.",
  }],
}, []);

export function registerSpiritsRefuge(): void {
  registerCardIfNeeded("global", spiritsRefuge);
  installStaticKeywordGrant(spiritsRefuge.entityId, {
    keyword: "Deflect", level: 1,
    scope: { kind: "conditional", condition: "buffed", recipients: "allFriendly", onlyIfMissing: true },
  });
}
