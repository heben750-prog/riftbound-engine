/**
 * M1 — restricted-resource cards ("spend this Energy/Power only to …").
 *
 * Duel-only register (Diana showdown-Energy NOT exempt; reachable in combat Showdown):
 *
 *  - Diana Scorn of the Moon::Legend (unl-197-219) —
 *      "[Reaction][>] [E]: [Add] [1]. Spend this Energy only during showdowns."
 *  - Iron Revenant::Legend (rad) —
 *      "[Reaction][>] Banish a unit or gear from your trash, [exhaust]: [Add] [A]."
 *      and "Spend this Power only to play units or gear." The physical banish cost
 *      is paid by both direct activation and the Add-reaction window (430.3).
 *  - KaiSa Daughter of the Void::Legend (ogn-247-298) —
 *      "[E]: [Reaction] — [Add] [A]. Use only to play spells."
 *  - Lux Crownguard::Unit (ogs-014-024) —
 *      "[E]: [Reaction] — [Add] [2]. Spend this Energy only to play spells."
 *  - Ornn Fire Below the Mountain::Legend (sfd-189-221) —
 *      "[E]: [Reaction] — [Add] [A]. Use only to play gear or use gear abilities."
 *
 * Rules: 430.1 / 430.2 (an Add ability puts the resource into the Rune Pool at
 * once and cannot be reacted to), 430.3 (Add-reaction), 813.1.c.2 (printed
 * [Reaction] activation timing), 163.2.b ([A] / rainbow rune = Universal
 * Power), 166 / 167 (Rune Pool; empties with the turn — restricted buckets too).
 *
 * The restriction itself lives in restricted-resources.ts / the payment points
 * in actions.ts. Resources already Added stay in the pool when the source
 * leaves play (they are pool contents, not a continuous effect of the source).
 *
 * Registered ONLY by `registerR85RestrictedAdd()` (idempotent), wired from
 * index.ts like cards-r85-legend-unit-activated.ts.
 *
 * FWBG-6 (Diana, Ornn) — assumptions, not conclusions (RULE_UNKNOWN; proof tests in
 * tests/fwbg6-reaction-proof.test.ts):
 *  - R-1: an immediate Add is treated as NOT joining the Chain (430.2, no Chain item).
 *  - R-2: `[Reaction][>]` (Diana) and `[E]: [Reaction] —` (Ornn) are treated as carrying the same
 *    two permissions (reactionTag + reactionTimed) as the `[Reaction], [Legion] —` form.
 *  - Diana's "during showdowns" is modelled as turnState === "showdown", which covers Combat
 *    (343.1): Combat is resolved inside an open Showdown (timing.ts). Mid-combat pauses that set
 *    turnState "neutral" (pending damage order / Backline order) are NOT covered — open risk.
 *  - Ornn's restriction is `gear` (Gear play + Gear abilities; Equip is a Gear ability).
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import type { ActivatedAbilitySpec } from "./activated.js";
import { addRestrictedEnergy, addRestrictedPower } from "./restricted-resources.js";
import type { ResourceUse } from "./restricted-resources.js";

export const DIANA_SCORN_OF_THE_MOON_ENTITY_ID = "Diana Scorn of the Moon::Legend";
export const IRON_REVENANT_ENTITY_ID = "Iron Revenant::Legend";
export const KAISA_DAUGHTER_OF_THE_VOID_ENTITY_ID = "KaiSa Daughter of the Void::Legend";
export const LUX_CROWNGUARD_ENTITY_ID = "Lux Crownguard::Unit";
export const ORNN_FIRE_BELOW_THE_MOUNTAIN_ENTITY_ID = "Ornn Fire Below the Mountain::Legend";

const ADD_RULES =
  "430.1 / 430.2 (Add resolves immediately, no Chain item), 431.3 (Add-reaction), " +
  "813.1.c.2 (printed [Reaction] timing), 143.3 / 416.2 ([E] cost), 166 / 167 (Rune Pool; restricted buckets empty with it)";

/** Legend carrier: no printed play cost; `cardType` "Other" (see cards-rad.ts). */
function legend(
  entityId: string,
  name: string,
  ruleBasis: string,
  supportNotes: string[] = [],
): CardDefinition {
  return {
    entityId,
    name,
    cardType: "Other",
    cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
    targets: [],
    requires: ["exhaust", "add-resource"],
    supportNotes,
    ruleBasis,
    resolve: () => {},
  };
}

export const DianaScornOfTheMoon: CardDefinition = legend(
  DIANA_SCORN_OF_THE_MOON_ENTITY_ID,
  "Diana - Scorn of the Moon",
  `unl-197-219; '[Reaction][>] [E]: [Add] [1]. Spend this Energy only during showdowns.' — ${ADD_RULES}; ` +
    "restricted Energy usable only while state.turnState === 'showdown' (343 / 347), direct play/activation only.",
);

/** 430.3: both Add paths pay the selected physical Unit or Gear from trash. */
export const IronRevenant: CardDefinition = legend(
  IRON_REVENANT_ENTITY_ID,
  "Iron Revenant",
  "rad; '[Reaction][>] Banish a unit or gear from your trash, [exhaust]: [Add] [A]. Spend this Power only to play units or gear.' — " +
    "core-20261009: 203.1 / 428.1 (banish is a cost, paid before the effect), 430.2 (Add resolves immediately), " +
    "813.1.c.2 (printed [Reaction] timing), 163.2.b ([A] = Universal Power), restricted to playing Units / Gear " +
    "(restricted-resources.ts 'unit-gear'); both direct activation and the Add-reaction window pay the physical banish cost (430.3).",
);

export const KaiSaDaughterOfTheVoid: CardDefinition = legend(
  KAISA_DAUGHTER_OF_THE_VOID_ENTITY_ID,
  "Kai'Sa - Daughter of the Void",
  `ogn-247-298; '[E]: [Reaction] — [Add] [A]. Use only to play spells.' — ${ADD_RULES}; ` +
    "[A] = one Universal Power (163.2.b); restricted to playing Spells (direct play only).",
);

export const LuxCrownguard: CardDefinition = {
  entityId: LUX_CROWNGUARD_ENTITY_ID,
  name: "Lux - Crownguard",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["exhaust", "add-resource"],
  supportNotes: [],
  ruleBasis:
    `ogs-014-024; '[E]: [Reaction] — [Add] [2]. Spend this Energy only to play spells.' — ${ADD_RULES}; ` +
    "148.2: a Unit is not a spell — playing it runs no effect of its own.",
  resolve: () => {},
};

export const OrnnFireBelowTheMountain: CardDefinition = legend(
  ORNN_FIRE_BELOW_THE_MOUNTAIN_ENTITY_ID,
  "Ornn - Fire Below the Mountain",
  `sfd-189-221; '[E]: [Reaction] — [Add] [A]. Use only to play gear or use gear abilities.' — ${ADD_RULES}; ` +
    "[A] = one Universal Power (163.2.b); restricted to playing Gear / activating Gear abilities " +
    "(Equip is a Gear ability, 818.1.c.2, so it also pays an Equip Power component).",
  [],
);

function restrictedAddAbility(
  label: string,
  effectText: string,
  add: (state: Parameters<NonNullable<ActivatedAbilitySpec["resolve"]>>[0]["state"], playerId: 0 | 1) => void,
): ActivatedAbilitySpec {
  return {
    costExhaust: true,
    resolvesImmediately: true,
    reactionTag: true,
    reactionTimed: true,
    effectText,
    resolve: (ctx) => {
      add(ctx.state, ctx.playerId as 0 | 1);
      ctx.log(`${label}: restricted Add for player ${ctx.playerId} (430.1/430.2, source exhausted as a cost, 143.3)`);
    },
  };
}

const energyAdd = (use: ResourceUse, amount: number) => (
  state: Parameters<NonNullable<ActivatedAbilitySpec["resolve"]>>[0]["state"],
  playerId: 0 | 1,
): void => addRestrictedEnergy(state, playerId, use, amount);

const universalPowerAdd = (use: ResourceUse) => (
  state: Parameters<NonNullable<ActivatedAbilitySpec["resolve"]>>[0]["state"],
  playerId: 0 | 1,
): void => addRestrictedPower(state, playerId, use, "Universal", 1);

/**
 * Iron Revenant — "[Reaction][>] Banish a unit or gear from your trash, [exhaust]:
 * [Add] [A]." The banish is a COST (203.1 / 428.1): paid on activation, after
 * Recycle and before [Exhaust], including the Add-reaction window (430.3).
 */
function ironRevenantAbility(): ActivatedAbilitySpec {
  return {
    costExhaust: true,
    costBanishFromTrash: { count: 1, types: ["Unit", "Gear"] },
    resolvesImmediately: true,
    reactionTimed: true,
    effectText:
      "[Reaction][>] Banish a unit or gear from your trash, [exhaust]: [Add] [A]. Spend this Power only to play units or gear. (Abilities that add resources can't be reacted to.)",
    resolve: (ctx) => {
      universalPowerAdd("unit-gear")(ctx.state, ctx.playerId as 0 | 1);
      ctx.log(`Iron Revenant: restricted Power for player ${ctx.playerId} (430.2, banish + [exhaust] as costs, 428.1)`);
    },
  };
}

let registered = false;

/** Register the five restricted-resource cards and their Add abilities. Idempotent. */
export function registerR85RestrictedAdd(): void {
  if (registered) return;
  registered = true;
  for (const definition of [
    DianaScornOfTheMoon,
    IronRevenant,
    KaiSaDaughterOfTheVoid,
    LuxCrownguard,
    OrnnFireBelowTheMountain,
  ]) {
    if (!hasCardDefinition(definition.entityId)) registerCard(definition);
  }
  const abilities: Array<[string, ActivatedAbilitySpec]> = [
    [
      DIANA_SCORN_OF_THE_MOON_ENTITY_ID,
      restrictedAddAbility(
        "Diana Scorn of the Moon",
        "[Reaction][>] [E]: [Add] [1]. Spend this Energy only during showdowns. (Abilities that add resources can't be reacted to.)",
        energyAdd("showdown", 1),
      ),
    ],
    [
      IRON_REVENANT_ENTITY_ID,
      ironRevenantAbility(),
    ],
    [
      KAISA_DAUGHTER_OF_THE_VOID_ENTITY_ID,
      restrictedAddAbility(
        "Kai'Sa Daughter of the Void",
        "[E]: [Reaction] — [Add] [A]. Use only to play spells. (Abilities that add resources can't be reacted to.)",
        universalPowerAdd("spell"),
      ),
    ],
    [
      LUX_CROWNGUARD_ENTITY_ID,
      restrictedAddAbility(
        "Lux Crownguard",
        "[E]: [Reaction] — [Add] [2]. Spend this Energy only to play spells. (Abilities that add resources can't be reacted to.)",
        energyAdd("spell", 2),
      ),
    ],
    [
      ORNN_FIRE_BELOW_THE_MOUNTAIN_ENTITY_ID,
      restrictedAddAbility(
        "Ornn Fire Below the Mountain",
        "[E]: [Reaction] — [Add] [A]. Use only to play gear or use gear abilities. (Abilities that add resources can't be reacted to.)",
        universalPowerAdd("gear"),
      ),
    ],
  ];
  for (const [entityId, spec] of abilities) {
    if (activatedAbilitiesOf(entityId).length === 0) registerActivatedAbilities(entityId, [spec]);
  }
}
