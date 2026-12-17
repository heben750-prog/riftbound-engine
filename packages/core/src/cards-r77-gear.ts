/**
 * R77 SLOT=`gear` — eight printed Gear cards (non-Unit, non-Spell permanents).
 *
 * Every card here is a REAL rules entity from
 * needs is already listed in `mechanics.ts::IMPLEMENTED_MECHANICS`:
 *
 *  - `gear`          — the Gear card type itself: played to Base, enters Ready
 *                      (148.1.a.1 / 149.1); Gear is not a Unit (148.2).
 *  - `exhaust`       — the printed `[E]` (Exhaust) component of an activated
 *                      ability's cost (143.3 / 416.2), paid by
 *                      `actions.ts::applyActivateAbility`.
 *  - `add-resource`  — `[Add]` puts resources into the Rune Pool (166.1 / 168;
 *                      430.1-430.3 in the 2026-07-16 rules, renumbered
 *                      431.1-431.3 in the 2026-10-09 rules). 429.2/431.2: a // RULE-DELETED-IN-1.5: 待语义复核
 *                      TRIGGERED or ACTIVATED Add ability "resolves as soon as
 *                      it is finalized" — it never becomes a Chain item, and
 *                      Priority/Focus never pass (429.2.a / 431.2.a). That is // RULE-DELETED-IN-1.5: 待语义复核
 *                      modelled by `ActivatedAbilitySpec.resolvesImmediately`.
 *  - `token-create`  — the atomic batch token primitive (440.1/440.2 place the
 *                      tokens directly in the named zone; 187.1 fixes the
 *                      1-Might Recruit body; 184.1 the entry state).
 *
 * Scope note 1 — the printed `[Reaction]` on the Add cycle. The six Seals and
 * Energy Conduit print `[E]: [Reaction] — [Add] …`, and Vanguard Armory's own
 * reminder says the same thing about abilities that Add. In this engine that
 * tag is NOT spell/unit Reaction timing (`reaction`, 813.1.c.2 — still PARTIAL,
 * and no card here relies on it): it is the Add-ability reaction permission of
 * 431.3/430.3, which is implemented and tested by `add-reaction.ts`
 * (`round71-add-reaction-429-3.test.ts`) and owned by the `add-resource`
 * mechanism tag. The spec field is `reactionTag: true`, exactly as the
 * registered Gold gear token prints it.
 *
 * Scope note 2 — no `mightBonus` is invented. A Gear printed WITHOUT an
 * `[Equip]` ability can never be attached by the active Equip path, so
 * `gear.equippable` is false and `equipCost` keeps the repository's
 * non-equippable placeholder (99 Energy, as in cards-activate.ts). The pinned
 * snapshot carries no Might Bonus for these entities; the single exception is
 * Seal of Focus, whose shield value is camera-verified at 1 by
 *
 * Registration is deliberately NOT performed at import time: the integration
 * owner calls `registerR77Gear()` from the registry wiring point, so importing
 * this module cannot change the registry for untouched tests.
 */
import type { CardDefinition, GearDefinitionData } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { addEnergyEffect, addPowerEffect } from "./effects.js";
import { playTokens } from "./actions.js";

/**
 * Placeholder Equip data for a Gear printed WITHOUT an `[Equip]` ability
 * (same convention as Forgotten Signpost in cards-activate.ts): the Gear type
 * still needs a definition to be playable, but it is never Equipment, so it is
 * excluded from the Equip action and from the [Weaponmaster] candidate list.
 */
function nonEquipmentGear(domain: string, mightBonus = 0): GearDefinitionData {
  return {
    mightBonus,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: domain },
    equippable: false,
  };
}

/** What one printed `[Add]` clause adds (430.1/431.1: into the Rune Pool). */
type AddedResource =
  | { readonly kind: "power"; readonly domain: string }
  | { readonly kind: "energy"; readonly amount: number };

interface AddCyclePrinting {
  /** Rules entity key (`cleanName::type`). */
  readonly entityId: string;
  readonly name: string;
  /** The card's own Domain; also the Domain of its 1 printed Power cost. */
  readonly domain: string;
  readonly printings: string;
  readonly energy: number;
  readonly power: number;
  readonly added: AddedResource;
  /**
   * Printed Might Bonus. Only supplied when the pinned correction overlay
   * carries a camera-verified value; otherwise 0 (inert: non-Equippable).
   */
  readonly mightBonus?: number;
}

/**
 * One Gear of the "[E]: [Reaction] — [Add] X" cycle. All six Seals share the
 * 0-Energy / 1-Power cost and the identical single-ability shape, so the
 * definition and the ability are built from one table entry per card — the
 * data differs, never the semantics.
 */
function addCycleGear(p: AddCyclePrinting): CardDefinition {
  const adds = p.added.kind === "power"
    ? `[Add] [${p.added.domain}]`
    : `[Add] ${p.added.amount} Energy`;
  const costText = p.energy === 0 ? `1 ${p.domain} Power` : `${p.energy} Energy + 1 ${p.domain} Power`;
  return {
    entityId: p.entityId,
    name: p.name,
    cardType: "Gear",
    cost: { energy: p.energy, powerAmount: p.power, powerDomain: p.domain },
    gear: nonEquipmentGear(p.domain, p.mightBonus ?? 0),
    targets: [],
    // `gear` = the Gear card type (148.1.a.1/149.1); `exhaust` = the [E] cost
    // (143.3/416.2); `add-resource` = 430.1-430.3 / 431.1-431.3, including the
    // printed [Reaction] Add window (431.3) — see scope note 1 above.
    requires: ["gear", "exhaust", "add-resource", ...(p.power > 0 ? ["power-payment"] : [])],
    supportNotes: [],
    ruleBasis:
      `${p.printings}; printed "[E]: [Reaction] — ${adds}." ` +
      `Play cost ${costText} (131/356.1). Rules: 148.1.a.1 (Gear played to Base), ` +
      "149.1 (Gear enter Ready), 377.1/377.3 (Activated Ability), 143.3/416.2 ([E] cost " +
      "requires a ready source and exhausts it), 203.1 (cost before effect), " +
      "430.1/429.2 + 429.2.a (Add into the Rune Pool; resolves as soon as finalized, no " +
      "Chain item, Priority/Focus never pass; renumbered 431.1/431.2 on 2026-10-09).",
    // Gear never resolves as a Chain item in this engine: the printed effect is
    // the registered Activated Ability below (Equip v0 style, off-chain).
    resolve: () => {},
  };
}

/** Seal of Discord — ogn-204-298 / sfd-234-221. "[E]: [Reaction] — [Add] [chaos]." */
export const SealOfDiscord: CardDefinition = addCycleGear({
  entityId: "Seal of Discord::Gear",
  name: "Seal of Discord",
  domain: "Chaos",
  printings: "ogn-204-298 / sfd-234-221",
  energy: 0,
  power: 1,
  added: { kind: "power", domain: "Chaos" },
});

/**
 * Seal of Focus — ogn-081-298 / sfd-226-221. "[E]: [Reaction] — [Add] [calm]."
 * Might Bonus 1 is camera-verified (overlay-20261013.json, attributes.mightBonus).
 */
export const SealOfFocus: CardDefinition = addCycleGear({
  entityId: "Seal of Focus::Gear",
  name: "Seal of Focus",
  domain: "Calm",
  printings: "ogn-081-298 / sfd-226-221",
  energy: 0,
  power: 1,
  added: { kind: "power", domain: "Calm" },
  mightBonus: 1,
});

/** Seal of Insight — ogn-120-298 / sfd-229-221. "[E]: [Reaction] — [Add] [mind]." */
export const SealOfInsight: CardDefinition = addCycleGear({
  entityId: "Seal of Insight::Gear",
  name: "Seal of Insight",
  domain: "Mind",
  printings: "ogn-120-298 / sfd-229-221",
  energy: 0,
  power: 1,
  added: { kind: "power", domain: "Mind" },
});

/** Seal of Rage — ogn-040-298 / sfd-222-221. "[E]: [Reaction] — [Add] [fury]." */
export const SealOfRage: CardDefinition = addCycleGear({
  entityId: "Seal of Rage::Gear",
  name: "Seal of Rage",
  domain: "Fury",
  printings: "ogn-040-298 / sfd-222-221",
  energy: 0,
  power: 1,
  added: { kind: "power", domain: "Fury" },
});

/** Seal of Strength — ogn-163-298 / sfd-231-221. "[E]: [Reaction] — [Add] [body]." */
export const SealOfStrength: CardDefinition = addCycleGear({
  entityId: "Seal of Strength::Gear",
  name: "Seal of Strength",
  domain: "Body",
  printings: "ogn-163-298 / sfd-231-221",
  energy: 0,
  power: 1,
  added: { kind: "power", domain: "Body" },
});

/** Seal of Unity — ogn-245-298 / sfd-238-221. "[E]: [Reaction] — [Add] [order]." */
export const SealOfUnity: CardDefinition = addCycleGear({
  entityId: "Seal of Unity::Gear",
  name: "Seal of Unity",
  domain: "Order",
  printings: "ogn-245-298 / sfd-238-221",
  energy: 0,
  power: 1,
  added: { kind: "power", domain: "Order" },
});

/**
 * Energy Conduit — ogn-098-298. 3 Energy, no Power, Mind.
 * Printed: "[E]: [Reaction] — [Add] [E]." Same ability shape as the Seal cycle,
 * but it adds ENERGY instead of Power.
 */
export const EnergyConduit: CardDefinition = {
  entityId: "Energy Conduit::Gear",
  name: "Energy Conduit",
  cardType: "Gear",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Mind" },
  gear: nonEquipmentGear("Mind", 0),
  targets: [],
  requires: ["gear", "exhaust", "add-resource"],
  supportNotes: [],
  ruleBasis:
    "ogn-098-298; printed \"[E]: [Reaction] — [Add] [E].\" Play cost 3 Energy (131/356.1). " +
    "Rules: 148.1.a.1 (Gear played to Base), 149.1 (Gear enter Ready), 377.1/377.3 " +
    "(Activated Ability), 143.3/416.2 ([E] cost), 203.1 (cost before effect), " +
    "430.1/429.2 + 429.2.a (Add into the Rune Pool; resolves as soon as finalized, no " +
    "Chain item, Priority/Focus never pass; renumbered 431.1/431.2 on 2026-10-09).",
  resolve: () => {},
};

/**
 * Vanguard Armory — sfd-168-221. 7 Energy, 1 Order Power, Order.
 * Printed: "[E]: Play three 1 [M] Recruit unit tokens. (You may play them to
 * different locations.)"
 *
 * Whole text implemented: one atomic 3-token batch (440.1/440.2), 1-Might
 * Recruit body (187.1), tokens owned+controlled by the activating player
 * (182/183). The printed parenthetical is a PERMISSION ("you may play them to
 * different locations"), so placing all three in Base is a legal choice;
 * choosing per-token locations is not modelled and is not needed to be legal.
 */
export const VanguardArmory: CardDefinition = {
  entityId: "Vanguard Armory::Gear",
  name: "Vanguard Armory",
  cardType: "Gear",
  cost: { energy: 7, powerAmount: 1, powerDomain: "Order" },
  gear: nonEquipmentGear("Order", 0),
  targets: [],
  requires: ["gear", "exhaust", "token-create", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "sfd-168-221; printed \"[E]: Play three 1 [M] Recruit unit tokens. (You may play them to " +
    "different locations.)\" Play cost 7 Energy + 1 Order Power (131/356.1). Rules: " +
    "148.1.a.1 (Gear played to Base), 149.1 (Gear enter Ready), 377.1/377.3 (Activated " +
    "Ability), 143.3/416.2 ([E] cost), 203.1 (cost before effect), 440.1/440.2 (tokens " +
    "created directly into the named zone), 187.1 + 185.2.b (1-Might Recruit body), " +
    "182/183 (owner/controller of a created token), 184.1 (entry state).",
  resolve: () => {},
};

/** Every add-cycle Gear with the resource its `[Add]` clause produces. */
const ADD_CYCLE: readonly { def: CardDefinition; added: AddedResource }[] = [
  { def: SealOfDiscord, added: { kind: "power", domain: "Chaos" } },
  { def: SealOfFocus, added: { kind: "power", domain: "Calm" } },
  { def: SealOfInsight, added: { kind: "power", domain: "Mind" } },
  { def: SealOfRage, added: { kind: "power", domain: "Fury" } },
  { def: SealOfStrength, added: { kind: "power", domain: "Body" } },
  { def: SealOfUnity, added: { kind: "power", domain: "Order" } },
  { def: EnergyConduit, added: { kind: "energy", amount: 1 } },
];

/** Printed text of one add-cycle ability (audit/replay only — `resolve` is truth). */
function addEffectText(added: AddedResource): string {
  return added.kind === "power"
    ? `[E]: [Reaction] — [Add] [${added.domain.toLowerCase()}]. (Abilities that add resources can't be reacted to.)`
    : `[E]: [Reaction] — [Add] ${added.amount} Energy. (Abilities that add resources can't be reacted to.)`;
}

let gearRegistered = false;
let abilitiesRegistered = false;

/**
 * Register the eight R77 Gear cards. Idempotent: the integration owner may call
 * it once from the registry wiring point, and repeated calls are no-ops.
 */
export function registerR77Gear(): void {
  if (!gearRegistered) {
    gearRegistered = true;
    for (const def of [...ADD_CYCLE.map((entry) => entry.def), VanguardArmory]) {
      if (!hasCardDefinition(def.entityId)) registerCard(def);
    }
  }
  if (abilitiesRegistered) return;
  abilitiesRegistered = true;

  // 429.2 / 431.2: each `[Add]` ability resolves as soon as it is finalized — // RULE-DELETED-IN-1.5: 待语义复核
  // paid and resolved inside the one activation, never on the Chain. 431.3
  // (printed [Reaction]) is the Add-reaction window (add-reaction.ts).
  for (const { def, added } of ADD_CYCLE) {
    if (activatedAbilitiesOf(def.entityId).length > 0) continue;
    registerActivatedAbilities(def.entityId, [
      {
        costExhaust: true,
        resolvesImmediately: true,
        reactionTag: true,
        effectText: addEffectText(added),
        resolve: (ctx) => {
          if (added.kind === "power") {
            addPowerEffect(ctx.state, ctx.playerId, added.domain, 1);
            ctx.log(
              `${def.name}: Added 1 [${added.domain}] Power to player ${ctx.playerId} ` +
                `(430.1/429.2; source exhausted as a cost, 143.3)`, // RULE-DELETED-IN-1.5: 待语义复核
            );
            return;
          }
          addEnergyEffect(ctx.state, ctx.playerId, added.amount);
          ctx.log(
            `${def.name}: Added ${added.amount} Energy to player ${ctx.playerId} ` +
              `(430.1/429.2; source exhausted as a cost, 143.3)`, // RULE-DELETED-IN-1.5: 待语义复核
          );
        },
      },
    ]);
  }

  // Vanguard Armory: NOT an Add ability, so it finalizes onto the Chain (377.3)
  // and creates the tokens when it resolves.
  if (activatedAbilitiesOf(VanguardArmory.entityId).length === 0) {
    registerActivatedAbilities(VanguardArmory.entityId, [
      {
        costExhaust: true,
        effectText:
          "[E]: Play three 1 [M] Recruit unit tokens. (You may play them to different locations.)",
        resolve: (ctx) => {
          const tokens = playTokens(ctx.state, {
            specId: "Recruit::base",
            controllerId: ctx.playerId,
            location: "base",
            count: 3,
          });
          ctx.log(
            `Vanguard Armory: created ${tokens.length} Recruit tokens for player ${ctx.playerId} ` +
              `(${tokens.map((t) => t.instanceId).join(", ")}) (440.1/440.2, 187.1)`,
          );
        },
      },
    ]);
  }
}
