import type { ActivatedAbilitySpec } from "./activated.js";
import { resolveBoardTarget } from "./board-target.js";
import type { CardDefinition } from "./carddefs.js";
import { GANGPLANK_NAVAL_ENTITY_ID } from "./cards-gangplank.js";
import { effectiveMight, moveCardToZone } from "./effects.js";
import { empowerStackCount } from "./empower-stacks.js";
import { offerZonePlay } from "./reveal-play.js";
import { hasLessMight, isFaceUpUnit, unitBaseMight } from "./unit-type.js";

export const transpositionist: CardDefinition = {
  entityId: "Transpositionist::Unit", name: "Transpositionist", cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Chaos" }, targets: [],
  requires: ["activated-ability", "targeting", "return-to-hand", "play-from-zone"],
  ruleBasis: "rad-115-167 prints 'less Might than that unit had'. RADRULINGS-20261009-04 allows equal current Might after Gangplank, Naval replaces the return.",
  resolve: () => {},
};

export const transpositionistAbility: ActivatedAbilitySpec = {
  costPower: { amount: 1, domain: "Chaos" }, costExhaust: true,
  targets: [{ kind: "unit", scope: "friendly", location: "board" }], captureSingleBoardTarget: true,
  resolve: ({ state, chainItemId, playerId }) => {
    const item = state.chain.find(entry => entry.chainItemId === chainItemId)!;
    if (item.revealPlayAnswer) return;
    const target = resolveBoardTarget(state, item);
    if (!target || !isFaceUpUnit(target) || target.controllerId !== playerId) return;

    const lastMight = effectiveMight(state, target);
    moveCardToZone(state, target, "hand");
    const remaining = resolveBoardTarget(state, item);
    const threshold = remaining ? effectiveMight(state, remaining) : lastMight;
    const allowsEquality = remaining !== undefined && empowerStackCount(remaining) > 0 &&
      (remaining.copiedRulesEntityId ?? remaining.entityId) === GANGPLANK_NAVAL_ENTITY_ID;
    const candidates = state.players[playerId].hand.filter(card => {
      if (card.cardType !== "Unit") return false;
      const might = unitBaseMight(card);
      return hasLessMight(might, threshold) || (allowsEquality && might === threshold);
    });
    offerZonePlay(state, item, { from: "hand", destination: "ordinary", ignore: "all" }, candidates, { optional: true });
  },
};
