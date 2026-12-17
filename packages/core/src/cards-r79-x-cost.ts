/**
 * R79 — **X-cost** activated abilities: the two printed "Pay any amount …"
 * Gear from Set SFD. Both were REFUSED by R78 (`cards-r78-activated-add.ts`,
 * lines 30-40) because `ActivatedAbilitySpec` had no variable-amount cost and
 * the `activateAbility` action had no X parameter — inventing a fixed X would
 * have been a fabricated definition. R79 adds that cost component
 * (`ActivatedAbilitySpec.xCost`, `activateAbility.x`) and registers them here.
 *
 *
 *   Ancient Henge   sfd-117-221  Gear, SFD 117, Epic, Body
 *                   2 Energy + 1 Body Power
 *                   ":rb_exhaust:: [Reaction] — Pay any amount of Energy to
 *                    [Add] that much :rb_rune_rainbow:. (Abilities that add
 *                    resources can't be reacted to.)"
 *
 *   Hextech Anomaly sfd-083-221  Gear, SFD 83, Rare, Mind
 *                   3 Energy + 1 Mind Power
 *                   ":rb_exhaust:: [Reaction] — Pay any amount of
 *                    :rb_rune_rainbow: to [Add] that much Energy. (Abilities
 *                    that add resources can't be reacted to.)"
 *
 * THE TWO X SEMANTICS ARE MIRRORS, NOT THE SAME ABILITY. The *mechanism*
 * ("pay any amount of A, Add that much B", 204.3 / 204.3.a) is one shared
 * engine shape, but the resources are OPPOSITE:
 *
 *   Ancient Henge    pays X **Energy** (163.1)  → Adds X **[A] / Universal Power**
 *   Hextech Anomaly  pays X **[A] / Universal Power** (163.2.b) → Adds X **Energy**
 *
 * So each spec states its own `xCost.kind` ("energy" vs "power") and its own
 * `resolve` produces its own resource. Neither is derived from the other, and
 * no shared "converter" helper is used: the paid resource and the produced
 * resource are independent facts of each card. Collapsing them into one
 * symmetric implementation would make both cards pay the wrong resource.
 *
 * `[A]` = `:rb_rune_rainbow:` = one Power of ANY Domain, held in the engine's
 * `Universal` pool bucket (same convention as Honeyfruit and the Gold token):
 * `payPower` produces it from any Rune, and pooled Universal Power pays any
 * Domain's cost (163.2.b).
 *
 * RULES SHAPE OF THE X — paid at ACTIVATION here. The printed clause is a Cost
 * within Instructions (204.3, whose own worked example is Ancient Henge): the
 * payment happens as the ability RESOLVES. Both cards are Add abilities, and
 * 429.2 / 431.2 makes an Add ability resolve as soon as it is finalized, with // RULE-DELETED-IN-1.5: 待语义复核
 * Priority and Focus never passing (429.2.a) — no player can act between // RULE-DELETED-IN-1.5: 待语义复核
 * "choose X" and "pay X", and no opponent can respond. `activateAbility` is
 * therefore the only observable point of choice and the local model is
 * observationally identical to the printed resolution-time payment. It is a
 * modelling boundary, not an approximation of the amount: the amount paid is
 * the amount the player submitted (`ctx.x`, 204.3.a), never re-derived.
 *
 * BOTH PATHS CARRY X (B5 / E8 + E9). R79 could not choose X inside the
 * Add-reaction payment window (431.3) because `AddReactionRequest` had no X
 * field, and recorded that as `x-not-selectable-in-add-reaction-window`. B5
 * added the field (`AddReactionRequest.x`) and the Chain carrier
 * (`ChainItem.x`), so the note is retired: an X chosen in the payment window is
 * now paid there and handed to `resolve` as `ctx.x`, and an X on a Chained
 * ability travels from activation to resolution. An omitted X in the window
 * still means the printed minimum (0 for "any amount"), so pre-B5 requests are
 * unchanged. The two cards' behaviour is untouched by that wiring change.
 *
 * MECHANICS (all already COMPLETE in `mechanics.ts::IMPLEMENTED_MECHANICS`):
 *  - `gear`         — 148.1.a.1: the card is played to its controller's Base.
 *  - `exhaust`      — the printed `[E]` base cost (143.3 / 416.2).
 *  - `add-resource` — 430.1/429.2 (431.1/431.2): resolves as soon as it is // RULE-DELETED-IN-1.5: 待语义复核
 *                     finalized, no Chain item, Priority/Focus never pass.
 *                     The printed `[Reaction]` is the ADD-reaction permission
 *                     of 431.3/430.3 (`reactionTag`), NOT spell/Unit Reaction
 *                     timing (813.1.c.2, still PARTIAL) — hence no `reaction`
 *                     in `requires`. Neither card prints "This enters
 *                     exhausted", so unlike the R78 pair there is no 143.4 gap.
 *
 * Registration is never performed at import time: the integration owner calls
 * `registerR79XCost()` (index.ts wires it alongside the R78 batch).
 */
import type { CardDefinition, GearDefinitionData } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import type { ActivatedAbilitySpec } from "./activated.js";
import { addEnergyEffect, addPowerEffect } from "./effects.js";

/**
 * Placeholder Equip data for a Gear printed WITHOUT an `[Equip]` ability (same
 * convention as cards-r78-activated-add.ts / Forgotten Signpost): the Gear type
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

/** `[A]` / `:rb_rune_rainbow:` — one Power of any Domain: the engine's wildcard bucket. */
export const R79_UNIVERSAL_POWER_DOMAIN = "Universal";

// ─── Ancient Henge (sfd-117-221) ────────────────────────────

export const ANCIENT_HENGE_ENTITY_ID = "Ancient Henge::Gear";

/** X is Energy for Ancient Henge (163.1); there is no printed cap ("any amount"). */
export const ANCIENT_HENGE_X_KIND = "energy" as const;
export const ANCIENT_HENGE_X_MIN = 0;

export const AncientHenge: CardDefinition = {
  entityId: ANCIENT_HENGE_ENTITY_ID,
  name: "Ancient Henge",
  cardType: "Gear",
  // Printed: 2 Energy, 1 Power, Domain Body (card-pool-entities, sfd-117-221).
  cost: { energy: 2, powerAmount: 1, powerDomain: "Body" },
  gear: nonEquipmentGear("Body"),
  targets: [],
  requires: ["gear", "exhaust", "add-resource"],
  supportNotes: [],
  ruleBasis:
    "sfd-117-221; printed \":rb_exhaust:: [Reaction] — Pay any amount of Energy to [Add] that " +
    "much :rb_rune_rainbow:. (Abilities that add resources can't be reacted to.)\" Play cost 2 " +
    "Energy + 1 Body Power (131/356.1). Rules: 148.1.a.1 (Gear played to Base), 149.1 (no " +
    "\"enters exhausted\" clause is printed), 377.1/377.3 (Activated Ability), 143.3/416.2 ([E] " +
    "cost), 204.3/204.3.a (the Variable Cost's amount IS the amount paid: pay X Energy → Add X " +
    "Power, 204.3's own worked example), 163.1 (Energy), 163.2.b ([A] = Universal Power from " +
    "any Rune), 430.1/429.2 + 429.2.a (Add into the Rune Pool; resolves as soon as finalized, no " +
    "Chain item, Priority/Focus never pass; renumbered 431.1/431.2), 431.3/430.3 (printed " +
    "[Reaction] = Add-reaction payment window).",
  // Gear never resolves as a Chain item in this engine: the printed text is the
  // registered Activated Ability below.
  resolve: () => {},
};

// ─── Hextech Anomaly (sfd-083-221) ──────────────────────────

export const HEXTECH_ANOMALY_ENTITY_ID = "Hextech Anomaly::Gear";

/** X is [A] (Universal) Power for Hextech Anomaly (163.2.b). No printed cap. */
export const HEXTECH_ANOMALY_X_KIND = "power" as const;
export const HEXTECH_ANOMALY_X_DOMAIN = R79_UNIVERSAL_POWER_DOMAIN;
export const HEXTECH_ANOMALY_X_MIN = 0;

export const HextechAnomaly: CardDefinition = {
  entityId: HEXTECH_ANOMALY_ENTITY_ID,
  name: "Hextech Anomaly",
  cardType: "Gear",
  // Printed: 3 Energy, 1 Power, Domain Mind (card-pool-entities, sfd-083-221).
  cost: { energy: 3, powerAmount: 1, powerDomain: "Mind" },
  gear: nonEquipmentGear("Mind"),
  targets: [],
  requires: ["gear", "exhaust", "add-resource"],
  supportNotes: [],
  ruleBasis:
    "sfd-083-221; printed \":rb_exhaust:: [Reaction] — Pay any amount of :rb_rune_rainbow: to " +
    "[Add] that much Energy. (Abilities that add resources can't be reacted to.)\" Play cost 3 " +
    "Energy + 1 Mind Power (131/356.1). Rules: 148.1.a.1 (Gear played to Base), 149.1 (no " +
    "\"enters exhausted\" clause is printed), 377.1/377.3 (Activated Ability), 143.3/416.2 ([E] " +
    "cost), 204.3/204.3.a (the Variable Cost's amount IS the amount paid: pay X Power → Add X " +
    "Energy), 163.1 (Energy added), 163.2/163.2.b ([A] Power is payable with any Rune and pool " +
    "Universal Power), 430.1/429.2 + 429.2.a (Add into the Rune Pool; resolves as soon as " +
    "finalized, no Chain item, Priority/Focus never pass; renumbered 431.1/431.2), 431.3/430.3 " +
    "(printed [Reaction] = Add-reaction payment window).",
  resolve: () => {},
};

// ─── Activated abilities ────────────────────────────────────

/**
 * Ancient Henge ability #0 — `[E]: [Reaction] — Pay any amount of Energy to
 * [Add] that much [A].`
 *
 * The paid resource is ENERGY and the produced resource is UNIVERSAL POWER.
 * `addPowerEffect(..., "Universal", x)` is the same primitive Honeyfruit uses
 * for a printed [A] (430.5 / 163.2.b).
 */
function ancientHengeXAbility(): ActivatedAbilitySpec {
  return {
    costExhaust: true,
    resolvesImmediately: true,
    reactionTag: true,
    xCost: { kind: ANCIENT_HENGE_X_KIND, min: ANCIENT_HENGE_X_MIN },
    effectText:
      "[E]: [Reaction] — Pay any amount of Energy to [Add] that much [A]. " +
      "(Abilities that add resources can't be reacted to.)",
    resolve: (ctx) => {
      // 204.3.a: the amount is exactly what the activator paid. `ctx.x` is
      // absent only on the Add-reaction window (no X field there) — that path
      // pays 0, so 0 is the faithful reading, and the log says so.
      const x = ctx.x ?? 0;
      // 430.1: Add 0 is not an observable Add — never invent a `{Universal: 0}`
      // bucket in the Rune Pool for a zero-value activation.
      if (x > 0) addPowerEffect(ctx.state, ctx.playerId, R79_UNIVERSAL_POWER_DOMAIN, x);
      ctx.log(
        `Ancient Henge: paid ${x} Energy, Added ${x} [${R79_UNIVERSAL_POWER_DOMAIN}] Power to ` +
          `player ${ctx.playerId} (204.3.a; ${ctx.x === undefined ? "X unset → 0, Add-reaction window" : `X=${x}`}; ` +
          "429.2, source exhausted as a cost, 143.3)", // RULE-DELETED-IN-1.5: 待语义复核
      );
    },
  };
}

/**
 * Hextech Anomaly ability #0 — `[E]: [Reaction] — Pay any amount of [A] to
 * [Add] that much Energy.`
 *
 * The paid resource is UNIVERSAL POWER and the produced resource is ENERGY —
 * the mirror image of Ancient Henge. `payPower(player, "Universal", x)` may
 * recycle ANY Rune (163.2.b), and the Add is `addEnergyEffect`.
 */
function hextechAnomalyXAbility(): ActivatedAbilitySpec {
  return {
    costExhaust: true,
    resolvesImmediately: true,
    reactionTag: true,
    xCost: {
      kind: HEXTECH_ANOMALY_X_KIND,
      min: HEXTECH_ANOMALY_X_MIN,
      domain: HEXTECH_ANOMALY_X_DOMAIN,
    },
    effectText:
      "[E]: [Reaction] — Pay any amount of [A] to [Add] that much Energy. " +
      "(Abilities that add resources can't be reacted to.)",
    resolve: (ctx) => {
      const x = ctx.x ?? 0;
      if (x > 0) addEnergyEffect(ctx.state, ctx.playerId, x);
      ctx.log(
        `Hextech Anomaly: paid ${x} [${HEXTECH_ANOMALY_X_DOMAIN}] Power, Added ${x} Energy to ` +
          `player ${ctx.playerId} (204.3.a; ${ctx.x === undefined ? "X unset → 0, Add-reaction window" : `X=${x}`}; ` +
          "429.2, source exhausted as a cost, 143.3)", // RULE-DELETED-IN-1.5: 待语义复核
      );
    },
  };
}

let cardsRegistered = false;
let abilitiesRegistered = false;

/**
 * Register the two X-cost Gear cards and their activated abilities.
 * Idempotent: the integration owner calls it once from the registry wiring
 * point (index.ts), and repeated calls are no-ops.
 */
export function registerR79XCost(): void {
  if (!cardsRegistered) {
    cardsRegistered = true;
    for (const def of [AncientHenge, HextechAnomaly]) {
      if (!hasCardDefinition(def.entityId)) registerCard(def);
    }
  }
  if (abilitiesRegistered) return;
  abilitiesRegistered = true;

  // Printed order matters: abilityIndex is the index into this array.
  if (activatedAbilitiesOf(ANCIENT_HENGE_ENTITY_ID).length === 0) {
    registerActivatedAbilities(ANCIENT_HENGE_ENTITY_ID, [
      ancientHengeXAbility(), // #0  [E]: [Reaction] — Pay any amount of Energy
    ]);
  }
  if (activatedAbilitiesOf(HEXTECH_ANOMALY_ENTITY_ID).length === 0) {
    registerActivatedAbilities(HEXTECH_ANOMALY_ENTITY_ID, [
      hextechAnomalyXAbility(), // #0  [E]: [Reaction] — Pay any amount of [A]
    ]);
  }
}
