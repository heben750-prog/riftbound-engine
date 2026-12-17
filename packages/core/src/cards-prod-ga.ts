/**
 * PROD G-A — Empowered state-predicate wiring (family F-A).
 *
 * Registered GLOBALLY (default registry) through `registerProdGaAll()`, called
 * once from `cards-real.ts`. The Empowered condition is a declarative condition
 * (`card-effects-spec.ts` ConditionSpec `empowered` / `notEmpowered`, subject
 * "self") and the cost predicate is a `costReductionIf` kind
 * (`you-control-empowered`). Both read the LIVE Board status (443.2).
 *
 * Cards in this module (rule basis: Core Rules 2026-10-09, `core-20261009:`):
 *   Shock Blast           ven-059-166  Spell 3 Energy + 1 Mind. "This costs [2] less if
 *                         you control something that's [Empowered]. Deal 4 to a unit at
 *                         a battlefield."
 *   Tools of Empire       ven-077-166  Gear 4 Energy. [Empower] [2]. "[Exhaust]: Give a
 *                         unit +2 [M] this turn. If this is [Empowered], give that unit
 *                         +4 [M] this turn instead."
 *
 * BLOCKED (not registered; each reason names the missing component):
 *   Akali Rogue Assassin  ven-189-166 / ven-139-166 (Legend, two printings: canonical
 *   Rogue Assassin        "Akali Rogue Assassin::Legend" / "Rogue Assassin::Legend")
 *                         "[Action][>] [T]: If it's your turn, move a friendly unit in a
 *                         showdown to base and if I'm [Empowered], ready it." — the
 *                         Empowered clause is now expressible, but "If it's your turn"
 *                         has no ConditionSpec kind (card-effects-spec.ts) and the
 *                         showdown-unit target group is not verified for the Legend's
 *                         activated group. Not registered.
 */
import type { CardDefinition, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard, registerCardIfNeeded } from "./carddefs.js";
import type { ActivatedTargetGroup } from "./activated.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { declarativeCard } from "./card-effects-spec.js";
import { empowerCostAbility } from "./cards-empower-cost.js";
import { registerEmpoweredChosenMightLossIncrease } from "./effects.js";
import { cappedTrashPlay } from "./cards-prod-x1.js";
import { registerPermanentMightAura } from "./permanent-modifier.js";
import { findBoardCard } from "./gear.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shock Blast (ven-059-166) ───────────────────────────────

export const SHOCK_BLAST_ENTITY_ID = "Shock Blast::Spell";

/** "Deal 4 to a unit at a battlefield." */
export const SHOCK_BLAST_DAMAGE = 4;

/** "This costs [2] less if you control something that's [Empowered]." */
export const SHOCK_BLAST_EMPOWERED_REDUCTION = 2;

/** 355.9.a.1: "a unit at a battlefield" — a Unit on a Battlefield, either player's. */
const unitAtBattlefield: TargetSpec = {
  description: "a unit at a battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => {
    const card = findBoardCard(state, instanceId);
    return card !== undefined && isUnitInstance(card) && card.zone === "battlefield";
  },
};

export const ShockBlast = declarativeCard(
  {
    entityId: SHOCK_BLAST_ENTITY_ID,
    name: "Shock Blast",
    cardType: "Spell",
    timing: ["action"],
    cost: { energy: 3, powerAmount: 1, powerDomain: "Mind" },
    costReductionIf: { kind: "you-control-empowered", energy: SHOCK_BLAST_EMPOWERED_REDUCTION },
    targets: [unitAtBattlefield],
    requires: ["targeting", "damage", "deal-action", "power-payment", "cost-modification"],
    supportNotes: [],
    ruleBasis:
      "ven-059-166; '[Action] This costs [2] less if you control something that's [Empowered]. " +
      "Deal 4 to a unit at a battlefield.' — 159.2.a (Action), 356.4.c.1 / 131.2.a (Energy-only " +
      "reduction, clamped at zero), 443.2 (live Empowered status of an object you control), " +
      "355.9.a.1 (unit at a battlefield), 418.6 (damage).",
  },
  [{ op: "dealDamage", target: unitAtBattlefield, amount: SHOCK_BLAST_DAMAGE }],
);

// ─── Tools of Empire (ven-077-166) ───────────────────────────

export const TOOLS_OF_EMPIRE_ENTITY_ID = "Tools of Empire::Gear";

/** `[Empower] [2]` — a pure Energy component (827.1.c.2). */
export const TOOLS_OF_EMPIRE_EMPOWER_ENERGY = 2;
/** "Give a unit +2 [M] this turn." */
export const TOOLS_OF_EMPIRE_MIGHT = 2;
/** "If this is [Empowered], give that unit +4 [M] this turn instead." */
export const TOOLS_OF_EMPIRE_EMPOWERED_MIGHT = 4;

/** "a unit" — any Unit on the Board (355.9.a.1). */
const anyBoardUnit: TargetSpec = {
  description: "a unit on the Board",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => {
    const card = findBoardCard(state, instanceId);
    return card !== undefined && isUnitInstance(card);
  },
};

/** The activation-time group mirrors the effect target's count range (card-effects-spec.ts 355.13). */
const anyBoardUnitGroup: ActivatedTargetGroup = { kind: "unit", scope: "any", location: "board" };

export const ToolsOfEmpire: CardDefinition = {
  entityId: TOOLS_OF_EMPIRE_ENTITY_ID,
  name: "Tools of Empire",
  cardType: "Gear",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Body" },
  // ven-077-166 prints no [Equip]: a non-Equipment Gear. This `gear` block exists only so the
  // public play path (validatePlayGearAction requires `def.gear`) accepts it; the placeholder
  // 99-Energy Equip cost is never used because `equippable: false` keeps it out of Equipment.
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Body" },
    equippable: false,
  },
  targets: [],
  requires: ["empower", "empowered", "activated-ability", "exhaust", "conditional", "temporary-modifier", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "ven-077-166; '[Empower] [2] (Empower this. Use only if not Empowered.) [Exhaust]: Give a unit " +
    "+2 [M] this turn. If this is [Empowered], give that unit +4 [M] this turn instead.' — " +
    "827.1.c.1 (Empower), 827.2/443.1 (status), 442.1.a.1/442.1.c (no re-Empower), 416.2 (exhaust cost), " +
    "355.9.a.1 (a unit), 143.2.c / 317.2.c (+Might until end of turn), 443.2 (the condition reads " +
    "this Gear's live Empowered status).",
  resolve: () => {},
};

// ─── Registration ────────────────────────────────────────────

const ambessa = declarativeCard({
  entityId: "Ambessa The Wolf::Unit", name: "Ambessa, The Wolf", cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Body" }, targets: [],
  requires: ["empower", "empowered"], protections: [{ operation: "damage", whileEmpowered: true, outsideCombat: true }],
  ruleBasis: "core-20261009: ven-084-166 / ven-084a-166, Empower 3 + Body (827). While Empowered, +3 Might and prevent damage outside combat (828).",
}, []);

const matriarch = declarativeCard({
  entityId: "Tail Cloaked Matriarch::Unit", name: "Tail-Cloaked Matriarch", cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Chaos" }, targets: [],
  requires: ["empower", "empowered", "triggered-ability", "targeting", "play-from-zone"],
  triggeredAbilities: [cappedTrashPlay("empowered", "core-20261009: ven-104-166 / 827.2, 403.1, 355.9, 356.1", "base")],
  ruleBasis: "core-20261009: ven-104-166, Empower 2 + Chaos (827). On Empower, optional capped play from own trash to base.",
}, []);

const mel = declarativeCard({
  entityId: "Mel Newly Awakened::Unit", name: "Mel, Newly Awakened", cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Mind" }, targets: [],
  requires: ["empower", "empowered", "triggered-ability", "draw", "replacement-effect", "temporary-modifier"],
  protections: [{ operation: "counter", whileEmpowered: true }],
  triggeredAbilities: [{ when: "played", effects: [{ op: "draw", count: 1 }], ruleBasis: "383.4.a / 431" }],
  ruleBasis: "ven-069-166 / ven-069a-166. CR 054.1, 365.1, 369–373, 426, 827–828.",
}, []);

export function registerProdGaAll(): void {
  registerCardIfNeeded("global", {
    entityId: "Alpha Wildclaw::Unit", name: "Alpha Wildclaw", cardType: "Unit", targets: [],
    cost: { energy: 6, powerAmount: 2, powerDomain: "Calm" }, protections: [{ operation: "enemyChoice", weakerFriendliesHere: true }],
    requires: ["tank", "targeting"], ruleBasis: "unl-057-219 / 355.9, 359.3, 815", resolve: () => {},
  });
  registerCardIfNeeded("global", {
    entityId: "Esteemed Hierophant::Unit", name: "Esteemed Hierophant", cardType: "Unit", targets: [],
    cost: { energy: 5, powerAmount: 0, powerDomain: "Calm" }, protections: [{ operation: "enemyEffectDamage", minRunes: 7 }],
    requires: ["prevent-damage"], ruleBasis: "ven-025-166 / 359.3, 417.6", resolve: () => {},
  });
  if (!hasCardDefinition(mel.entityId)) registerCard(mel);
  if (!activatedAbilitiesOf(mel.entityId).length) registerActivatedAbilities(mel.entityId, [empowerCostAbility({ energy: 3 })]);
  registerEmpoweredChosenMightLossIncrease(mel.entityId, 1);
  for (const [card, energy, domain] of [[ambessa, 3, "Body"], [matriarch, 2, "Chaos"]] as const) {
    if (!hasCardDefinition(card.entityId)) registerCard(card);
    if (!activatedAbilitiesOf(card.entityId).length) {
      registerActivatedAbilities(card.entityId, [empowerCostAbility({ energy, power: { amount: 1, domain } })]);
    }
  }
  registerPermanentMightAura(ambessa.entityId, [{ scope: { kind: "self" }, amount: 0, amountWhenEmpowered: 3 }]);
  if (!hasCardDefinition(ShockBlast.entityId)) registerCard(ShockBlast);
  if (!hasCardDefinition(ToolsOfEmpire.entityId)) registerCard(ToolsOfEmpire);

  // Re-running must not re-register abilities.
  if (activatedAbilitiesOf(TOOLS_OF_EMPIRE_ENTITY_ID).length === 0) {
    registerActivatedAbilities(TOOLS_OF_EMPIRE_ENTITY_ID, [
      {
        ...empowerCostAbility({ energy: TOOLS_OF_EMPIRE_EMPOWER_ENERGY }),
        effectText: "Empower this. Play only if not Empowered.",
      },
      {
        costExhaust: true,
        targets: [anyBoardUnitGroup],
        effectText:
          ":rb_exhaust:: Give a unit +2 :rb_might: this turn. If this is [Empowered], give that unit +4 :rb_might: this turn instead.",
        effects: [
          {
            op: "modifyMight",
            target: anyBoardUnit,
            amount: TOOLS_OF_EMPIRE_MIGHT,
            duration: "untilEndOfTurn",
            when: { kind: "notEmpowered", subject: "self" },
          },
          {
            op: "modifyMight",
            target: anyBoardUnit,
            amount: TOOLS_OF_EMPIRE_EMPOWERED_MIGHT,
            duration: "untilEndOfTurn",
            when: { kind: "empowered", subject: "self" },
          },
        ],
      },
    ]);
  }
}
