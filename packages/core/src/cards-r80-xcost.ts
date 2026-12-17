/**
 * R80 — **X-cost census** for the whole card pool, plus the family entry point
 * `registerR80XCost()`.
 *
 * REVISION (XCOST-1, 2026-11-20): the Bullet Time block below is superseded. `playCard.x` and
 * `ChainItem.x` now carry a Spell's X from play to resolution (204.3.a); Bullet Time is registered in
 * `cards-xcost-chain.ts`. Chronobreak's additional play cost is registered by `cards-instructed-continuation.ts`.
 *
 * R79 added the mechanism (`ActivatedAbilitySpec.xCost` + `activateAbility.x`)
 * and spent it on the only two Gear in the pool that pay a variable amount at
 * activation (Ancient Henge, Hextech Anomaly). R80's job was to register the
 * NEXT real cards on that same capability. The survey below is the finding:
 * **there are none left in this pool snapshot.** The pool contains exactly
 * three "Pay any amount …" cards; two are R79's, and the third (Bullet Time) is
 * a Spell whose X is paid when the card is PLAYED and must survive onto the
 * Chain to be read at resolution — a field this engine does not have.
 *
 * sourceVersion 20260909, 947 entities; cross-checked against the raw printings
 * `rulesText` + `normalizedRulesText` for `/pay any amount/i` yields EXACTLY
 * three entities, listed in `R80_X_COST_CENSUS`. There is no card in the pool
 * that writes the variable as a literal "X": the phrase is always
 * "Pay any amount of <resource>", so a text search for `X` finds nothing and
 * the phrase IS the variable.
 *
 * Every other card that mentions paying a quantity was inspected and rejected
 * for a specific, reproducible reason (`R80_NOT_X_REASONS`):
 *  - **cost reduction** ("I cost :rb_energy_2: less for each …", "Reduce my
 *    cost by … for each …"): the amount is computed by the engine from the
 *    board, not chosen by the payer, so it is not a Variable Cost (204.3 is a
 *    Cost within Instructions whose amount the payer picks). Covers Atakhan,
 *    Commander Ledros, Kraken Hunter, Jaull Fish, Ezreal Prodigy, Poppy, the
 *    `[Empower]` "costs 1 less for each rune" pair.
 *  - **fixed optional additional cost** ("You may pay :rb_energy_1: as an
 *    additional cost"): a yes/no payment of a printed amount — 355 / 356.4.f,
 *    not a variable one (Akshan, Blast Corps Cadet, Clockwork Keeper, Frostcoat
 *    Cub, Gust Monk, Masa Crashing Thunder, Nami Headstrong, Pyke, Sea Monkey,
 *    Zed, Rampage, Wallop, Call to Glory, …).
 *  - **[Repeat]**: a fixed cost paid N times, each payment repeating a whole
 *    effect; the amount of each payment is fixed and the mechanic has its own
 *    rules (Repeat), so it is not a Variable Cost either.
 *  - **non-resource quantities**: "spend any number of buffs" (Albus Ferros,
 *    Kraken Hunter), "kill any number of friendly units" (Commander Ledros),
 *    "discard any number", "damage split among any number of units" (Volibear).
 *    `xCost` is Energy or Power only — buffs/units/cards are not resources, and
 *    the engine models those as their own costs.
 *  - **"Any amount of your damage is enough to kill enemy units"** (Elder
 *    Dragon, UNL): a damage-assignment/excess rule, not a cost at all.
 *
 * THE ONE REMAINING CARD — Bullet Time (ogn, Body/Chaos, Spell):
 *
 *   "[Action] (Play on your turn or in showdowns.) Pay any amount of
 *    :rb_rune_rainbow: to deal that much damage to all enemy units at a
 *    battlefield."
 *
 * Blocked, and deliberately NOT registered. Reasons, in engine terms:
 *  1. It is a Spell, so it resolves as a Chain item (427 / 428). `xCost` is only
 *     legal on `resolvesImmediately` abilities — `registerActivatedAbilities`
 *     REJECTS the combination loudly (`activated.ts`) because `timing.ts`
 *     rebuilds the resolve context from the `ChainItem`, which has no `x`
 *     field: a Chained X ability would silently resolve with X = 0. Registering
 *     Bullet Time would therefore require `ChainItem.x` + `playCard.x` +
 *     `resolveSpell` changes — engine surgery outside this round's file scope.
 *  2. Its X is not an activated-ability cost at all: the payment happens as the
 *     spell is played (356.1), and `playCard` has no `x` parameter.
 *  3. Inventing a fixed X, or re-deriving the amount from the controller's
 *     remaining Power at resolution, is exactly the fabrication R79 refused:
 *     204.3.a says the amount IS the amount paid, and it is never re-derived.
 *
 * So the honest result of R80 is: **zero new cards**. This module still ships,
 * because it is the machine-readable record of that finding plus the single
 * entry point for the X-cost family; `round80-xcost.test.ts` re-runs the pool
 * scan and fails if a future data refresh introduces an unregistered
 * variable-payment card (so the finding cannot rot silently).
 *
 * Registration is never performed at import time (module has no side effects):
 * the integration owner calls `registerR80XCost()`.
 */
import { hasCardDefinition } from "./carddefs.js";
import { activatedAbilitiesOf } from "./activated.js";
import {
  ANCIENT_HENGE_ENTITY_ID,
  HEXTECH_ANOMALY_ENTITY_ID,
  R79_UNIVERSAL_POWER_DOMAIN,
  registerR79XCost,
} from "./cards-r79-x-cost.js";

/** What happened to a variable-payment card in this round. */
export type R80XCostVerdict =
  /** Express-able with R79's `xCost` and already registered (R79's module). */
  | "registered-r79"
  /** Express-able with `xCost`; not registered yet because it needs no R80 work. */
  | "register"
  /** A real variable payment that this engine cannot carry (needs Chain/play X). */
  | "blocked-chain-x"
  /** XCOST-1: a Spell X carried from play to resolution on the Chain Item (204.3.a); registered in cards-xcost-chain.ts. */
  | "registered-xcost1"
  /** Matches "any amount" in print but is not a variable cost. */
  | "not-a-variable-payment";

export interface R80XCostCensusEntry {
  readonly entityId: string;
  readonly cardType: string;
  /** The printed clause, verbatim (source: card-pool-entities.json). */
  readonly printed: string;
  /** Resource the payer chooses the amount of, as printed. */
  readonly pays: "Energy" | "[A] (Universal) Power" | "none (not a cost)";
  /** What the amount buys. */
  readonly produces: string;
  readonly verdict: R80XCostVerdict;
  readonly reason: string;
}

/**
 * The complete census of pool cards that pay a variable amount. Everything in
 * entities, no more, no fewer (asserted by the test suite against that file).
 */
export const R80_X_COST_CENSUS: readonly R80XCostCensusEntry[] = [
  {
    entityId: ANCIENT_HENGE_ENTITY_ID,
    cardType: "Gear",
    printed:
      ":rb_exhaust:: [Reaction] — Pay any amount of Energy to [Add] that much " +
      ":rb_rune_rainbow:. (Abilities that add resources can't be reacted to.)",
    pays: "Energy",
    produces: "X [A] / Universal Power",
    verdict: "registered-r79",
    reason:
      "204.3 / 204.3.a: the amount paid is the amount added (163.2.b). An Add ability resolves " +
      "as soon as it is finalized (429.2, no Chain item), so the X chosen at activation is the " +
      "whole of the choice. Registered by cards-r79-x-cost.ts with " +
      '{ kind: "energy", min: 0 }.',
  },
  {
    entityId: HEXTECH_ANOMALY_ENTITY_ID,
    cardType: "Gear",
    printed:
      ":rb_exhaust:: [Reaction] — Pay any amount of :rb_rune_rainbow: to [Add] that much Energy. " +
      "(Abilities that add resources can't be reacted to.)",
    pays: "[A] (Universal) Power",
    produces: "X Energy",
    verdict: "registered-r79",
    reason:
      "Mirror of Ancient Henge over the opposite resource: X Universal Power paid (any Rune may " +
      "pay it, 163.2.b), X Energy Added (163.1). Registered by cards-r79-x-cost.ts with " +
      '{ kind: "power", min: 0, domain: "Universal" }.',
  },
  {
    entityId: "Bullet Time::Spell",
    cardType: "Spell",
    printed:
      "[Action] (Play on your turn or in showdowns.) Pay any amount of :rb_rune_rainbow: to deal " +
      "that much damage to all enemy units at a battlefield.",
    pays: "[A] (Universal) Power",
    produces: "X damage to all enemy units at a battlefield",
    verdict: "registered-xcost1",
    reason:
      "XCOST-1 (supersedes the R80 block): the X is chosen and paid at PLAY (356.1) through playCard.x, " +
      "paid once as Universal Power, written to ChainItem.x only when X > 0, and read at RESOLUTION " +
      "(204.3.a). Registered by cards-xcost-chain.ts (CardDefinition.xCost). Tests: xcost1-bullet-time.test.ts.",
  },
] as const;

/** Cards the pool has, that this engine cannot express as an X cost. */
/** Empty since XCOST-1 registered the last Chain-carried X (Bullet Time, `registered-xcost1`). */
export const R80_BLOCKED_CHAIN_X: readonly string[] = R80_X_COST_CENSUS.filter(
  (entry) => entry.verdict === "blocked-chain-x",
).map((entry) => entry.entityId);

/** Cards whose X cost is live in the engine today. */
export const R80_REGISTERED_X_ENTITIES: readonly string[] = R80_X_COST_CENSUS.filter(
  (entry) => entry.verdict === "registered-r79",
).map((entry) => entry.entityId);

/**
 * Everything else in the pool that talks about paying a quantity, and why it is
 * not a Variable Cost. Kept as data so the report and the tests cite the same
 * facts (counts are from the 20260909 snapshot).
 */
export const R80_NOT_X_REASONS = [
  {
    shape: "cost-reduction",
    printed: "I cost :rb_energy_2: less for each … / Reduce my cost by … for each …",
    why: "The amount is computed from the board, not chosen by the payer (204.3 is the payer's choice).",
    examples: [
      "Atakhan::Unit",
      "Commander Ledros::Unit",
      "Kraken Hunter::Unit",
      "Jaull Fish::Unit",
      "Poppy Defender of the Meek::Unit",
      "Frostcoat Mother::Unit",
      "Grumpy Rockbear::Unit",
    ],
  },
  {
    shape: "fixed-optional-additional-cost",
    printed: "You may pay :rb_energy_1:[…] as an additional cost … If you do, …",
    why: "A yes/no payment of a printed amount (355 / 356.4.f), not a variable one.",
    examples: [
      "Akshan Mischievous::Unit",
      "Blast Corps Cadet::Unit",
      "Clockwork Keeper::Unit",
      "Gust Monk::Unit",
      "Masa Crashing Thunder::Unit",
      "Sea Monkey::Unit",
      "Zed From the Shadows::Unit",
    ],
  },
  {
    shape: "repeat",
    printed: "[Repeat] :rb_energy_2: (You may pay the additional cost to repeat this spell's effect.)",
    why: "Each payment is a fixed amount that repeats the whole effect; Repeat is its own mechanic.",
    examples: [
      "Bellows Breath::Spell",
      "Blood Rush::Spell",
      "Marching Orders::Spell",
      "Piercing Light::Spell",
    ],
  },
  {
    shape: "non-resource-quantity",
    printed: "spend any number of buffs / kill any number of friendly units / split among any number of units",
    why: "xCost is Energy or Power only; buffs, units and damage allocation are other costs/effects.",
    examples: [
      "Albus Ferros::Unit",
      "Kraken Hunter::Unit",
      "Commander Ledros::Unit",
      "Volibear Furious::Unit",
    ],
  },
  {
    shape: "not-a-cost",
    printed: "Any amount of your damage is enough to kill enemy units.",
    why: "A damage-assignment/excess rule, not a payment of any kind.",
    examples: ["Elder Dragon::Unit"],
  },
] as const;

let registered = false;

/**
 * Register the X-cost family.
 *
 * R80 adds no card definitions of its own: the two expressible cards are owned
 * by `cards-r79-x-cost.ts` (single owner of their definitions and abilities),
 * so this entry point delegates instead of duplicating them. It exists so the
 * integrator can wire one call for the whole family, and so a census entry that
 * ever claims `verdict: "register"` cannot be silently skipped — that throws.
 *
 * Idempotent: repeated calls are no-ops (and `registerR79XCost()` is itself
 * idempotent, so calling it alongside this one is safe).
 */
export function registerR80XCost(): void {
  if (registered) return;
  registered = true;

  registerR79XCost();

  for (const entry of R80_X_COST_CENSUS) {
    if (entry.verdict !== "register") continue;
    if (!hasCardDefinition(entry.entityId)) {
      throw new Error(
        `registerR80XCost: census entry ${entry.entityId} is marked "register" but no card ` +
          "definition was registered for it (a variable cost must never degrade to a free ability)",
      );
    }
    if (activatedAbilitiesOf(entry.entityId).length === 0) {
      throw new Error(
        `registerR80XCost: census entry ${entry.entityId} is marked "register" but has no ` +
          "activated ability carrying the xCost",
      );
    }
  }
}
