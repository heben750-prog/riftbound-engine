/**
 * TURN-HISTORY consumers — cards whose printed condition reads a this-turn fact (turn-ledger.ts).
 * PURE definitions; registration is `registerTurnLedgerCards()`, called once from cards-real.ts.
 *
 * REGISTERED (default registry):
 *   Prepared Neophyte::Unit  unl-004-219  Fury 3E 1M
 *       "If you've spent [4 Energy] or more to play a spell this turn, I have +4 [M]."
 *       → mightIfTurnLedger { maxEnergySpentOnSpell ≥ 4, +4 }
 *   Wily Newtfish::Unit      unl-108-219  Body 4E 4M
 *       "If you've gained XP this turn, I have +1 [M] and [Ganking]."
 *       → mightIfTurnLedger { xpGained ≥ 1, +1 } + keywordsIfTurnLedger { xpGained ≥ 1, [Ganking] }
 *   Raging Soul::Unit        ogn-019-298  Fury 4E 4M
 *       "If you've discarded a card this turn, I have [Assault] and [Ganking]."
 *       → keywordsIfTurnLedger { cardsDiscarded ≥ 1, [Assault], [Ganking] }
 *
 * in a game whose deck reads them (turn-ledger.ts), so no other game's hash moves.
 */
import type { CardDefinition } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { registerAccelerateCost, isAccelerateCard } from "./accelerate.js";
import { registerShieldValue, isShieldUnit } from "./shield.js";
import { implicitTarget } from "./card-effects-spec.js";
import { drawCards } from "./effects.js";
import { printedRegistrations } from "./p0a-registration.generated.js";
import { visionAbility } from "./cards-vision.js";
import { hasCardDefinition, registerCard, registerCardIfNeeded } from "./carddefs.js";

export const PREPARED_NEOPHYTE_ENTITY_ID = "Prepared Neophyte::Unit";
export const WILY_NEWTFISH_ENTITY_ID = "Wily Newtfish::Unit";
export const RAGING_SOUL_ENTITY_ID = "Raging Soul::Unit";

export const PreparedNeophyte: CardDefinition = {
  entityId: PREPARED_NEOPHYTE_ENTITY_ID,
  name: "Prepared Neophyte",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Fury" },
  mightIfTurnLedger: { fact: "maxEnergySpentOnSpell", atLeast: 4, amount: 4 },
  targets: [],
  requires: ["conditional"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Prepared Neophyte (unl-004-219, Unit, Fury); 'If you've spent [4 Energy] or more to play a " +
    "spell this turn, I have +4 [M].' — 807.2 / 143.4 (live static Might, read at every Might read), " +
    "turn-ledger.ts::maxEnergySpentOnSpell (the largest base Energy deducted for one Spell this turn; cleared at the " +
    "Ending Phase, 317.2.c).",
  resolve: () => {},
};

export const WilyNewtfish: CardDefinition = {
  entityId: WILY_NEWTFISH_ENTITY_ID,
  name: "Wily Newtfish",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Body" },
  mightIfTurnLedger: { fact: "xpGained", atLeast: 1, amount: 1 },
  keywordsIfTurnLedger: { fact: "xpGained", atLeast: 1, keywords: ["Ganking"] },
  targets: [],
  requires: ["conditional", "ganking"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Wily Newtfish (unl-108-219, Unit, Body); 'If you've gained XP this turn, I have +1 [M] and " +
    "[Ganking].' — 810 (Ganking, read through hasGanking/hasKeyword), 807.2 (live static Might), " +
    "turn-ledger.ts::xpGained (every addXpEffect amount this turn; cleared at the Ending Phase, 317.2.c).",
  resolve: () => {},
};

export const RagingSoul: CardDefinition = {
  entityId: RAGING_SOUL_ENTITY_ID,
  name: "Raging Soul",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Fury" },
  keywordsIfTurnLedger: { fact: "cardsDiscarded", atLeast: 1, keywords: ["Assault", "Ganking"] },
  targets: [],
  requires: ["conditional", "assault", "ganking"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Raging Soul (ogn-019-298, Unit, Fury); 'If you've discarded a card this turn, I have [Assault] " +
    "and [Ganking].' — 807.2 / 828.1.b (ledger-conditional Assault, summed by assaultValue), 810 (Ganking), " +
    "turn-ledger.ts::cardsDiscarded (hand-to-trash discards by this player this turn; cleared at the Ending Phase, 317.2.c).",
  resolve: () => {},
};

const TURN_LEDGER_DEFINITIONS: readonly CardDefinition[] = Object.freeze([
  PreparedNeophyte,
  WilyNewtfish,
  RagingSoul,
]);

/** Idempotent global registration. */
export function registerTurnLedgerCards(): void {
  const wolf = "Hungry Wolf::Unit";
  const yordle = "Needlessly Large Yordle::Unit";
  const sivir = "Sivir Mercenary::Unit";
  const definitions: Record<string, Partial<CardDefinition>> = {
    "Spoils of War::Spell": {
      deckScopedBinding: true,
      requires: ["reaction", "cost-modification", "draw"], timing: ["reaction"],
      ledgerCostReduction: { fact: "unitsDiedControlled", controller: "opponent", once: true, energy: 2, power: 0 },
      resolve: ({ state, item, rng }) => drawCards(state, item.controllerId, 2, rng),
    },
    "Jhin Meticulous Killer::Unit": {
      requires: ["vision", "triggered-ability", "conditional", "cost-modification"],
      alternateHandPrice: { minEnergySpentOnSpell: 4, cost: { energy: 0, powerAmount: 1, powerDomain: "Mind" } },
      triggeredAbilities: [visionAbility("Jhin, Meticulous Killer")],
    },
    [wolf]: { requires: ["activated-ability", "ready", "conditional", "temporary-modifier"] },
    [yordle]: { requires: ["shield", "tank", "cost-modification"], ledgerCostReduction: { fact: "holdPoints", energy: 2, power: 1 } },
    "Perched Grimwyrm::Unit": { playOnlyToConqueredField: true },
    "Piltovan Forge::Battlefield": { requires: ["cost-modification"], firstFriendlyGearAbilityDiscount: 1 },
    [sivir]: { requires: ["accelerate", "conditional", "ganking"], mightIfTurnLedger: { fact: "powerSpent", atLeast: 2, amount: 2 },
      keywordsIfTurnLedger: { fact: "powerSpent", atLeast: 2, keywords: ["Ganking"] } },
  };
  for (const [entityId, definition] of Object.entries(definitions)) {
    const printed = printedRegistrations.find(row => row.entityId === entityId)!;
    registerCardIfNeeded(printed.type === "Battlefield" ? "battlefield" : "global", {
      entityId, name: printed.name, cardType: printed.type, targets: [], requires: ["conditional"], supportNotes: [],
      cost: { energy: printed.energy ?? 0, powerAmount: printed.power ?? 0, powerDomain: printed.domains[0]! },
      ruleBasis: `core-20261009: ${printed.printingIdForText} ${printed.rulesText}`, resolve: () => {}, ...definition,
    });
  }
  if (!isShieldUnit(yordle)) registerShieldValue(yordle, 5);
  if (!isAccelerateCard(sivir)) registerAccelerateCost(sivir, { energy: 1, powerDomain: "Chaos" });
  if (!activatedAbilitiesOf(wolf).length) {
    const self = implicitTarget("self", "me");
    registerActivatedAbilities(wolf, [{ effectText: "Ready me and give me +1 Might this turn.",
      costPower: { domain: "Order", amount: 1 }, onceEachTurn: true, requiresTurnFact: "enemyUnitChosen",
      effects: [{ op: "ready", target: self }, { op: "modifyMight", target: self, amount: 1, duration: "untilEndOfTurn" }],
    }]);
  }
  for (const def of TURN_LEDGER_DEFINITIONS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
}
