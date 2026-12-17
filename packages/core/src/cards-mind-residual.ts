import { registerCardIfNeeded, type CardDefinition } from "./carddefs.js";
import { recycleCardsToDeckBottom } from "./recycle.js";
import { withResolutionOption } from "./sequential-choice.js";
import { activatedAbilityAt, registerActivatedAbilities } from "./activated.js";
import { addPowerEffect } from "./effects.js";

const ruleBasis = "core-20261009: ogn-109-298 / 355.3, 383.2.a, 417.4-5, 477 — recycle three from your trash at Beginning; live trash Might aura.";

const mundo: CardDefinition = {
  entityId: "Dr Mundo Expert::Unit", name: "Dr. Mundo, Expert", cardType: "Unit",
  cost: { energy: 8, powerAmount: 2, powerDomain: "Mind" }, targets: [],
  requires: ["triggered-ability", "recycle", "permanent-modifier", "continuous-effect"],
  supportNotes: [], ruleBasis, resolve: () => {},
  // The live controllerTrash aura is declared in cards-family-static-might.ts.
  triggeredAbilities: [{
    when: "beginningPhase", ruleBasis,
    condition: (_state, source, event) => event?.kind === "beginningPhase" && event.playerId === source.controllerId,
    resolve: ({ state, item, rng }) => {
      // 355.3 / 417.4: select physical cards at resolution, doing as much as possible.
      // A resolution option encodes one unordered group, never three chosen targets.
      const ids = state.players[item.controllerId].trash.map(card => card.instanceId);
      const count = Math.min(3, ids.length);
      if (!count) return;
      const groups: string[] = [];
      const choose = (start: number, selected: string[]): void => {
        if (selected.length === count) { groups.push(JSON.stringify(selected)); return; }
        for (let index = start; index <= ids.length - (count - selected.length); index++) {
          choose(index + 1, [...selected, ids[index]!]);
        }
      };
      choose(0, []);
      const recycle = (option: string): void => {
        const selected = JSON.parse(option) as string[];
        // 417.5: one randomized group; no intermediate partial recycle or priority.
        if (selected.length > 1 && !rng) throw new Error("Mundo's recycle group requires the resolution RNG");
        recycleCardsToDeckBottom(state, item.controllerId, selected.length > 1 ? rng!.shuffle(selected) : selected);
      };
      if (groups.length === 1) recycle(groups[0]!);
      else withResolutionOption(state, item, item.controllerId, groups, recycle);
    },
  }],
};

export function registerMindResidual(): void {
  registerCardIfNeeded("rad", {
    entityId: "Orianna Mechanical Marvel::Unit", name: "Orianna, Mechanical Marvel", cardType: "Unit",
    cost: { energy: 5, powerAmount: 0, powerDomain: "Mind" }, targets: [], requires: ["cost-modification"],
    electedGearDiscountAtBattlefield: { energy: 1, power: 1 }, ruleBasis: "core-20261009: rad-068-167 / 356-357", resolve: () => {},
  });
  registerCardIfNeeded("rad", {
    entityId: "Kai Sa::Unit", name: "Kai'Sa, Rebel", cardType: "Unit",
    cost: { energy: 5, powerAmount: 1, powerDomain: "Mind" }, targets: [], requires: ["disarm", "reaction"],
    grantsControllerSpellsReactionInShowdown: true, ruleBasis: "core-20261009: rad-063-167 / 338, 831", resolve: () => {},
  });
  registerCardIfNeeded("global", mundo);
  const fanatic = "Malzahar Fanatic::Unit";
  registerCardIfNeeded("global", {
    entityId: fanatic, name: "Malzahar, Fanatic", cardType: "Unit", targets: [],
    cost: { energy: 4, powerAmount: 0, powerDomain: "Mind" }, requires: ["activated-ability", "kill", "exhaust", "add-resource"],
    ruleBasis: "core-20261009: ogn-113-298 / 056.2, 203, 429", resolve: () => {},
  });
  if (!activatedAbilityAt(fanatic, 0)) registerActivatedAbilities(fanatic, [{
    actionTimed: true, resolvesImmediately: true, costExhaust: true, costKillFriendlyUnit: { scope: "friendlyUnitOrGear" },
    effectText: "Kill a friendly unit or gear, exhaust: Add two Universal.",
    resolve: ({ state, playerId }) => { addPowerEffect(state, playerId, "Universal", 2); },
  }]);
  registerCardIfNeeded("global", {
    entityId: "LeBlanc Everywhere At Once::Unit", name: "LeBlanc, Everywhere at Once", cardType: "Unit",
    cost: { energy: 4, powerAmount: 0, powerDomain: "Mind" }, targets: [], requires: ["backline", "temporary"],
    suppressesFriendlyTemporaryHere: true, ruleBasis: "core-20261009: unl-090-219 / 315.2, 816", resolve: () => {},
  });
  // F2-01 already admits this exact effective identity at the requested base.
  registerCardIfNeeded("rad", {
    entityId: "Ekko Ingenious::Unit", name: "Ekko, Ingenious", cardType: "Unit",
    cost: { energy: 3, powerAmount: 0, powerDomain: "Mind", additionalCost: { kind: "return-unit", optional: false } },
    targets: [], requires: ["additional-cost", "return-to-hand", "ganking"], supportNotes: [],
    ruleBasis: "core-20261009: rad-061-167 / 357.2, 056.2, 810 — return a friendly physical Unit to its owner's hand as an additional cost; Ganking.",
    resolve: () => {},
  });
}
