import { printedOrCopiedCostOf, registerCardIfNeeded } from "./carddefs.js";
import { chainItemControlTransferError, counterChainItem } from "./effects.js";
import { takeSpellAndOfferRemake } from "./remake.js";
import { availableUniversalPower, payPower } from "./resources.js";
import { withResolutionOption } from "./sequential-choice.js";
import type { ChainItem, GameState } from "./types.js";

function eligibleSpell(state: GameState, target: ChainItem): boolean {
  const cost = printedOrCopiedCostOf(target);
  return cost !== undefined && cost.energy <= 4 && chainItemControlTransferError(state, target) === undefined;
}

export function registerRebuttal(): void {
  registerCardIfNeeded("global", {
    entityId: "Rebuttal::Spell", name: "Rebuttal", cardType: "Spell", timing: ["reaction"],
    cost: { energy: 1, powerAmount: 1, powerDomain: "Chaos", powerDomains: ["Chaos", "Mind"] },
    targets: [], requiresChainTarget: true, validateChainTarget: eligibleSpell,
    requires: ["reaction", "chain-target", "counter", "power-payment"],
    ruleBasis: "ven-152-166 / 206, 426.1, 750–755. Choose a spell costing at most 4 Energy. Pay one Power to take it and optionally remake its choices, otherwise counter it.",
    resolve: ctx => {
      const { state, item } = ctx;
      const target = state.chain.find(entry => entry.chainItemId === item.targetChainItemIds[0]);
      if (!target || target === item || !eligibleSpell(state, target)) return;
      const player = state.players[item.controllerId];
      const counter = () => counterChainItem(state, target.chainItemId, item.chainItemId, item.entityId, item.controllerId);
      if (availableUniversalPower(player) < 1) {
        counter();
        return;
      }
      withResolutionOption(state, item, item.controllerId, ["pay", "decline"], option => {
        if (option === "decline") counter();
        else if (payPower(player, "Universal", 1)) takeSpellAndOfferRemake(ctx);
      });
    },
  });
}
