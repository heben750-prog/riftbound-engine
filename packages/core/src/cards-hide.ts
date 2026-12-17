import { declarativeCard, implicitTarget } from "./card-effects-spec.js";
import { registerCardIfNeeded } from "./carddefs.js";
import { materializeTargetSelector } from "./spec-v2.js";
import { CARD_HIDDEN_TRIGGER_WHEN, CARD_PLAYED_TRIGGER_WHEN } from "./triggers.js";

// The effective snapshot's only other hide observer is Bandle Scouts' Academy,
// already registered by cards-rad.ts in its opt-in battlefield path.
export function registerHideCards(): void {
  const enemy = materializeTargetSelector({ kind: "chosenUnit", controller: "opponent" });
  const hide = "core-20261009 unl-023-219 / 811.1.b / 416.1 — When you hide a card, ready me.";
  const play = "core-20261009 unl-023-219 / 811.1.c.3 / 418 — When you play a card from face down, deal 2 to an enemy unit.";
  registerCardIfNeeded("global", declarativeCard({
    entityId: "Katarina Reckless::Unit", name: "Katarina, Reckless", cardType: "Unit",
    cost: { energy: 5, powerAmount: 1, powerDomain: "Fury" }, targets: [],
    requires: ["triggered-ability", "ready", "targeting", "damage"], ruleBasis: `${hide} ${play}`,
    triggeredAbilities: [{
      when: CARD_HIDDEN_TRIGGER_WHEN, ruleBasis: hide,
      effects: [{ op: "ready", target: implicitTarget("self", "me") }],
    }, {
      when: CARD_PLAYED_TRIGGER_WHEN, ruleBasis: play,
      condition: (_state, source, event) => event?.kind === "cardPlayed" && event.fromFacedown === true && event.playerId === source.controllerId,
      targets: [enemy], effects: [{ op: "dealDamage", target: enemy, amount: 2 }],
    }],
  }, []));
}
