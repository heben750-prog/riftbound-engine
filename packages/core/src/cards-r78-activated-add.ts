/**
 * R78 SLOT=`activated-add` — Gear whose printed ability is an ACTIVATED
 * resource injection: `[E]: [Reaction] — [Add] …` (the Add-reaction window of
 * 431.3/430.3) or `[E]: Add … Energy`.
 *
 * 20260909): 107 Gear entities, of which exactly 12 print an `[Add]` clause —
 * the six Seals (Discord / Focus / Insight / Rage / Strength / Unity), Energy
 * Conduit, Gold Buff, Ancient Henge, Hextech Anomaly, Honeyfruit and
 * Platewyrm Egg.
 *
 *   - The six Seals and Energy Conduit are already registered by
 *     `cards-r77-gear.ts` (round-77, accepted) and are deliberately NOT touched
 *     here. Vanguard Armory (also R77) is not one of the twelve: it makes
 *     tokens, it never Adds.
 *   - Gold Buff (sfd-t03) is a Gear TOKEN (187.5 sibling), not a playable card:
 *     it has no CardDefinition play path and cannot be exercised by
 *     `playCard`, so it is out of scope for this slot.
 *
 * Of the four remaining PLAYABLE `[Add]` Gear, two are registered by this module
 * and two are refused, with the reason recorded in the report rather than faked:
 *
 *   REGISTERED
 *     - Platewyrm Egg  (ven-075-166) — "[E]: [Reaction] — [Add] 1 Energy. If
 *       this is [Empowered], [Add] 2 Energy instead." plus its printed
 *       `[Empower] — 1 Energy, [E]` ability, which is what turns the second
 *       branch on.
 *     - Honeyfruit    (unl-049-219) — "[E]: [Reaction] — [Add] [A]."
 *
 *   REFUSED (not registered, never approximated)
 *     - Ancient Henge  (sfd-117-221) — "[E]: [Reaction] — Pay any amount of
 *       Energy to [Add] that much [A]."
 *     - Hextech Anomaly (sfd-083-221) — "[E]: [Reaction] — Pay any amount of
 *       [A] to [Add] that much Energy."
 *     Both are X-cost converters: the amount is CHOSEN by the activating player
 *     at activation (356). `ActivatedAbilitySpec` only carries fixed
 *     `costEnergy` / `costPower` amounts and the `activateAbility` action has
 *     no X parameter, so any registered body would have to invent a fixed X —
 *     a cost the card does not print. That is a fabricated definition, not a
 *     partial one, so these two stay unimplemented (see the R78 report).
 *
 * ENTRY STATE — both registered cards print "This enters exhausted." (143.4,
 * replacing the 149.1 "Gear enter play Ready" default). That clause is declared
 * per definition as `entersExhausted: true` (the `GearEntryCardDefinition`
 * shape in `gear-entry.ts`) and is applied on the real play path by
 * `actions.ts::applyPlayGear` → `applyGearEntryState`, so both cards really
 * enter play Exhausted (143.3 then blocks their `[E]` abilities until they are
 * readied). Platewyrm Egg has no remaining printed gap (`supportNotes: []`).
 * Honeyfruit additionally prints a second, `[Level 6][>]`-gated ability
 * ("[E]: [Reaction] — [Add] 1 Energy and [A]. Use this ability only while you
 * have 6+ XP."); `ActivatedAbilitySpec` has no XP gate, and registering it
 * ungated would let a 0-XP player use a 6-XP ability, so ability #1 is NOT
 * registered and the gap is recorded as `level-6-ability-not-implemented`.
 *
 * MECHANICS (all already COMPLETE in `mechanics.ts::IMPLEMENTED_MECHANICS`):
 *  - `gear`         — 148.1.a.1: the card is played to its controller's Base.
 *  - `exhaust`      — the printed `[E]` base cost (143.3 / 416.2): the source
 *                     must be Ready and becomes Exhausted as the cost is paid.
 *  - `add-resource` — 430.1/429.2 (431.1/431.2 on 2026-10-09): an activated Add // RULE-DELETED-IN-1.5: 待语义复核
 *                     ability resolves as soon as it is finalized — no Chain
 *                     item, Priority/Focus never pass (`resolvesImmediately`).
 *                     The printed `[Reaction]` is the ADD-reaction permission of
 *                     431.3/430.3 (implemented by `add-reaction.ts`,
 *                     `round71-add-reaction-429-3.test.ts`), NOT spell/unit
 *                     Reaction timing (813.1.c.2, still PARTIAL) — hence
 *                     `reactionTag: true` and NO `reaction` in `requires`.
 *  - `empower`      — 827.1.b/827.1.c.1/827.2 for the Egg's `[Empower]` ability.
 *
 * Registration is never performed at import time: the integration owner calls
 * `registerR78ActivatedAdd()`, so importing this module cannot change the
 * registry for untouched tests.
 */
import type { GearDefinitionData } from "./carddefs.js";
import type { GearEntryCardDefinition } from "./gear-entry.js";
import { hasCardDefinition } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import type { ActivatedAbilitySpec } from "./activated.js";
import { addEnergyEffect, addPowerEffect } from "./effects.js";
import { empowerSource, isEmpowered } from "./empower.js";
import { findBoardCard } from "./gear.js";
import { appliedByActivated } from "./seam-events-s1.js";
import { registerBclassSource } from "./cards-bclass-bind.js";

/**
 * Placeholder Equip data for a Gear printed WITHOUT an `[Equip]` ability
 * (same convention as cards-r77-gear.ts / Forgotten Signpost): the Gear type
 * still needs a definition to be playable, but it is never Equipment, so it is
 * excluded from the Equip action and the [Weaponmaster] candidate list.
 */
function nonEquipmentGear(domain: string): GearDefinitionData {
  return {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: domain },
    equippable: false,
  };
}

// ─── Platewyrm Egg (ven-075-166) ─────────────────────────────
//
// Data (`card-pool-entities.json`, "Platewyrm Egg::Gear"): Gear, VEN, Common,
// 3 Energy, no Power, domain ["Body"].
// Printed: "This enters exhausted.
//   [Empower] — [1], [E] (Pay the cost: Empower this. Use only if not
//   Empowered.)
//   [Reaction][>] [E]: [Add] [1]. If this is [Empowered], [Add] [2] instead."

export const PLATEWYRM_EGG_ENTITY_ID = "Platewyrm Egg::Gear";

/** `[Empower] — 1 Energy, [E]` (827.1.c). */ // RULE-DELETED-IN-1.5: 待语义复核
export const PLATEWYRM_EGG_EMPOWER_ENERGY = 1;

/** "[Add] 1 Energy", or 2 while Empowered ("…[Add] 2 Energy instead"). */
export const PLATEWYRM_EGG_ADD_ENERGY = 1;
export const PLATEWYRM_EGG_ADD_ENERGY_EMPOWERED = 2;

export const PlatewyrmEgg: GearEntryCardDefinition = {
  entityId: PLATEWYRM_EGG_ENTITY_ID,
  name: "Platewyrm Egg",
  cardType: "Gear",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Body" },
  gear: nonEquipmentGear("Body"),
  targets: [],
  requires: ["gear", "exhaust", "add-resource", "empower"],
  // 143.4: the printed "This enters exhausted." replaces the 149.1 Ready
  // default. Applied by actions.ts::applyPlayGear → applyGearEntryState.
  entersExhausted: true,
  supportNotes: [],
  ruleBasis:
    "ven-075-166; printed \"This enters exhausted. [Empower] — [1], [E] (Pay the cost: " +
    "Empower this. Use only if not Empowered.) [Reaction][>] [E]: [Add] [1]. If this is " +
    "[Empowered], [Add] [2] instead.\" Play cost 3 Energy (131/356.1). Rules: 148.1.a.1 " +
    "(Gear played to Base), 149.1 (Gear enter Ready — replaced for this card by its own " +
    "printed 143.4 clause, `entersExhausted: true`), 377.1/377.3 (Activated Ability), " +
    "143.3/416.2 ([E] cost), " +
    "203.1 (cost before effect), 827.1.b/827.1.c.1/827.2 (Empower cost keyword: pay, only if " +
    "not Empowered, source becomes Empowered), 443.1/443.2 (Empowered is a board-only binary " +
    "status), 828.1.b ([Empowered][>] dependent clause), 430.1/429.2 + 429.2.a (Add into the " +
    "Rune Pool; resolves as soon as finalized, no Chain item, Priority/Focus never pass; " +
    "renumbered 431.1/431.2 on 2026-10-09), 431.3/430.3 (printed [Reaction] = Add-reaction " +
    "payment window, add-reaction.ts).",
  // Gear never resolves as a Chain item in this engine: the printed text is the
  // registered Activated Abilities below.
  resolve: () => {},
};

// ─── Honeyfruit (unl-049-219) ───────────────────────────────
//
// Data (`card-pool-entities.json`, "Honeyfruit::Gear"): Gear, UNL, Rare,
// 2 Energy, no Power, domain ["Calm"].
// Printed: "This enters exhausted.
//   [Reaction][>] [E]: [Add] [A]. (Abilities that add resources can't be
//   reacted to.)
//   [Level 6][>] [>>][Reaction][>] [E]: [Add] [1][A]. (Use this ability only
//   while you have 6+ XP.)"

export const HONEYFRUIT_ENTITY_ID = "Honeyfruit::Gear";

/** "[A]" — one Power of any Domain: the engine's wildcard bucket. */
export const HONEYFRUIT_ADDED_POWER_DOMAIN = "Universal";
export const HONEYFRUIT_ADDED_POWER = 1;

export const Honeyfruit: GearEntryCardDefinition = {
  entityId: HONEYFRUIT_ENTITY_ID,
  name: "Honeyfruit",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Calm" },
  gear: nonEquipmentGear("Calm"),
  targets: [],
  requires: ["gear", "exhaust", "add-resource"],
  // 143.4: printed "This enters exhausted." — same declaration as the Egg.
  entersExhausted: true,
  supportNotes: ["level-6-ability-not-implemented"],
  ruleBasis:
    "unl-049-219; printed \"This enters exhausted. [Reaction][>] [E]: [Add] [A]. " +
    "(Abilities that add resources can't be reacted to.) [Level 6][>] [>>][Reaction][>] " +
    "[E]: [Add] [1][A]. (Use this ability only while you have 6+ XP.)\" Play cost 2 Energy " +
    "(131/356.1). Rules: 148.1.a.1 (Gear played to Base), 149.1 (Gear enter Ready — replaced " +
    "for this card by its own printed 143.4 clause, `entersExhausted: true`), 377.1/377.3 " +
    "(Activated Ability), 143.3/416.2 ([E] cost), 203.1 (cost before effect), 430.1/429.2 + 429.2.a " +
    "(Add into the Rune Pool; resolves as soon as finalized, no Chain item, Priority/Focus " +
    "never pass; renumbered 431.1/431.2), 431.3/430.3 (printed [Reaction] = Add-reaction " +
    "payment window, add-reaction.ts). Ability #1 is the [Level 6] upgrade: 824.1 / 828 " +
    "level gate is not representable on ActivatedAbilitySpec and is recorded as a gap, not " +
    "registered ungated.",
  resolve: () => {},
};

// ─── Activated abilities ────────────────────────────────────

/**
 * Platewyrm Egg ability #0 — `[Empower] — 1 Energy, [E]`.
 *
 * Semantically identical to `cards-empower-cost.ts::empowerCostAbility` (the
 * engine's single Empower [Cost] implementation), but inlined instead of
 * imported: that module registers its own card at IMPORT time, and this module
 * must stay side-effect free until `registerR78ActivatedAdd()` is called.
 * `requiresSourceNotEmpowered` is the 827.1.c.1 "use only if not Empowered"
 * gate (enumeration and validation both honour it); the effect is
 * `empowerSource`, which sets the 442 binary status WITHOUT granting Might
 * (443.2 — a Gear never gains the Unit-only [Empowered][>] Might clause).
 * NOT an Add ability: it finalizes onto the Chain (377.3).
 */
function platewyrmEmpowerAbility(): ActivatedAbilitySpec {
  return {
    activatedKeyword: "empower",
    costEnergy: PLATEWYRM_EGG_EMPOWER_ENERGY,
    costExhaust: true,
    requiresSourceNotEmpowered: true,
    effectText:
      "[Empower] — 1 Energy, [E]: Empower this. Play only if not Empowered.",
    resolve: (ctx) => {
      // 443.2: a source that left the Board is a different object and is never
      // Empowered; log the no-op instead of throwing from a resolution.
      if (!findBoardCard(ctx.state, ctx.instanceId)) {
        ctx.log(
          `Platewyrm Egg: source ${ctx.instanceId} left the board — no Empower (443.2)`,
        );
        return;
      }
      const gained = empowerSource(ctx.state, ctx.instanceId, appliedByActivated(ctx));
      ctx.log(
        gained
          ? `Platewyrm Egg: ${ctx.instanceId} becomes Empowered (827.2)`
          : `Platewyrm Egg: already Empowered — nothing happens (442.1.c)`,
      );
    },
  };
}

/**
 * Platewyrm Egg ability #1 — `[E]: [Reaction] — [Add] 1 Energy. If this is
 * [Empowered], [Add] 2 Energy instead.`
 *
 * 429.2: resolves immediately (no Chain item). The [Empowered] branch is read // RULE-DELETED-IN-1.5: 待语义复核
 * at RESOLUTION (828.1.b), so a source Empowered between activation and
 * resolution can never exist here — the ability has no response window at all —
 * but reading live state is still the only correct source of truth.
 */
function platewyrmAddAbility(): ActivatedAbilitySpec {
  return {
    costExhaust: true,
    resolvesImmediately: true,
    reactionTag: true,
    effectText:
      "[E]: [Reaction] — [Add] 1 Energy. If this is [Empowered], [Add] 2 Energy instead. " +
      "(Abilities that add resources can't be reacted to.)",
    resolve: (ctx) => {
      const empowered = isEmpowered(ctx.state, ctx.instanceId);
      const amount = empowered
        ? PLATEWYRM_EGG_ADD_ENERGY_EMPOWERED
        : PLATEWYRM_EGG_ADD_ENERGY;
      addEnergyEffect(ctx.state, ctx.playerId, amount);
      ctx.log(
        `Platewyrm Egg: Added ${amount} Energy to player ${ctx.playerId} ` +
          `(${empowered ? "[Empowered] branch, 828.1.b" : "printed base clause"}; ` +
          "430.1/429.2, source exhausted as a cost, 143.3)", // RULE-DELETED-IN-1.5: 待语义复核
      );
    },
  };
}

/**
 * Honeyfruit ability #0 — `[E]: [Reaction] — [Add] [A].`
 * 430.5 / 163.2.b: "[A]" is one Power of any Domain, held in the engine's
 * `Universal` pool bucket (same convention as the Gold gear token, 187.5).
 *
 * TWO different [Reaction] permissions are printed on this one clause and they
 * are carried by two different fields:
 *  - `reactionTag`   — 431.3, the Add-reaction PAYMENT window ("can be
 *                      activated while a cost is being paid");
 *  - `reactionTimed` — 813.1.c.2, the TIMING permission ("can be activated
 *                      during Closed States on any player's turn").
 * Neither implies the other; the card prints both.
 */
export function honeyfruitAddAbility(): ActivatedAbilitySpec {
  return {
    costExhaust: true,
    resolvesImmediately: true,
    reactionTag: true,
    reactionTimed: true,
    effectText:
      "[E]: [Reaction] — [Add] [A]. (Abilities that add resources can't be reacted to.)",
    resolve: (ctx) => {
      addPowerEffect(
        ctx.state,
        ctx.playerId,
        HONEYFRUIT_ADDED_POWER_DOMAIN,
        HONEYFRUIT_ADDED_POWER,
      );
      ctx.log(
        `Honeyfruit: Added ${HONEYFRUIT_ADDED_POWER} [${HONEYFRUIT_ADDED_POWER_DOMAIN}] ` +
          `Power to player ${ctx.playerId} (430.1/429.2; source exhausted as a cost, 143.3)`, // RULE-DELETED-IN-1.5: 待语义复核
      );
    },
  };
}

let cardsRegistered = false;
let abilitiesRegistered = false;

/**
 * Register the two R78 Activated-Add Gear cards and their activated abilities.
 * Idempotent: the integration owner calls it once from the registry wiring
 * point, and repeated calls are no-ops.
 */
export function registerR78ActivatedAdd(): void {
  if (!cardsRegistered) {
    cardsRegistered = true;
    for (const def of [PlatewyrmEgg, Honeyfruit]) {
      if (!hasCardDefinition(def.entityId)) registerBclassSource("global", def);
    }
  }
  if (abilitiesRegistered) return;
  abilitiesRegistered = true;

  // Printed order matters: abilityIndex is the index into this array, and both
  // cards print their clauses in the order registered here.
  if (activatedAbilitiesOf(PlatewyrmEgg.entityId).length === 0) {
    registerActivatedAbilities(PlatewyrmEgg.entityId, [
      platewyrmEmpowerAbility(), // #0  [Empower] — 1 Energy, [E]
      platewyrmAddAbility(), // #1  [E]: [Reaction] — [Add] 1 (or 2) Energy
    ]);
  }
}
