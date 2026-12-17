/**
 * Completion Pass lane R4 — batch card registration using the R87 engine
 * capabilities (becameReady trigger, death snapshot `diedAlone` / `wasMighty`).
 *
 * PURE module: importing it registers nothing. `cards-real.ts` calls
 * `registerCompletionR4All()` once, next to the other global batch calls.
 *
 * whose every printed clause is served by an existing primitive. Nothing is
 * approximated. Cards that the R87 capabilities would unlock but whose text
 * needs a primitive the engine does not have are NOT registered (see the lane
 * report): Eclipse Herald ("When you STUN an enemy unit" — `becameStunned` is
 * source-self only, it is "When I become stunned"), Grim Resolve (XP on combat
 * win), Towering Pairofant ("if a unit died this turn" ledger), and the
 * Empower / Temporary / Tank / activated-discard shapes.
 *
 * ruleBasis prefix for every new entry: `core-20261009:`.
 *
 *   Fretful Feline    Unit 6E 5M Body   "When I become ready, give me +2 [M] this turn."
 *                     (415.3 became-ready event, 143.2.c / 317.2.c this-turn Might)
 *   Lonely Poro       Unit 2E 2M Calm   "[Deathknell] If I died alone, draw 1."
 *                     (740.2.a diedAlone snapshot, 808.1 Deathknell, 431 draw)
 *   Loyal Poro        Unit 3E 3M Order  "[Deathknell] If I didn't die alone, draw 1."
 *                     (740.2.a — the absence of diedAlone is "not alone")
 *   Unsung Hero       Unit 2E 2M Order  "[Deathknell] If I was [Mighty], draw 2."
 *                     (708 Mighty, snapshot wasMighty — 711 printed-Might trap avoided)
 */
import type { CardDefinition, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { implicitTarget } from "./card-effects-spec.js";

// ─── 1. Fretful Feline ─────────────────────────────────────

export const FRETFUL_FELINE_ENTITY_ID = "Fretful Feline::Unit";

export const FretfulFeline: CardDefinition = {
  entityId: FRETFUL_FELINE_ENTITY_ID,
  name: "Fretful Feline",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "temporary-modifier"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ven-071-166; 'When I become ready, give me +2 [M] this turn.' — " +
    "415.3 (exhausted→ready is a 'become'; the R87 ready exit emits becameReady, 383.1.b), " +
    "383.2.c.1 (source-self, on the Board), 143.2.c / 317.2.c (this-turn Might).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "becameReady",
      ruleBasis:
        "core-20261009: 415.3 / 383.2.c.1 — 'When I become ready' (source-self); " +
        "143.2.c / 317.2.c — '+2 [M] this turn' on the source itself.",
      effects: [
        {
          op: "modifyMight",
          target: implicitTarget("self", "Fretful Feline: itself"),
          amount: 2,
          duration: "untilEndOfTurn",
        },
      ],
    } as TriggeredAbilityDefinition,
  ],
};

// ─── 2. Lonely Poro / Loyal Poro (diedAlone) ───────────────

export const LONELY_PORO_ENTITY_ID = "Lonely Poro::Unit";
export const LOYAL_PORO_ENTITY_ID = "Loyal Poro::Unit";

export const LonelyPoro: CardDefinition = {
  entityId: LONELY_PORO_ENTITY_ID,
  name: "Lonely Poro",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["deathknell", "triggered-ability", "draw", "burnout"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: '[Deathknell] If I died alone, draw 1.' — 808.1 (Deathknell), " +
    "740.2.a (alone = no other friendly Unit at the same location, read from the death snapshot), " +
    "370.1.a.2 (batch snapshot), 383.3.a (controller at death), 431 (draw via Burn Out).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "died",
      keyword: "deathknell",
      ruleBasis:
        "core-20261009: 808.1 [Deathknell]; 740.2.a 'alone' read from the death snapshot (diedAlone); " +
        "431 draw.",
      condition: (_state, _source, event) =>
        event !== undefined && event.kind === "died" && event.diedAlone === true,
      effects: [{ op: "draw", count: 1 }],
    } as TriggeredAbilityDefinition,
  ],
};

export const LoyalPoro: CardDefinition = {
  entityId: LOYAL_PORO_ENTITY_ID,
  name: "Loyal Poro",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["deathknell", "triggered-ability", "draw", "burnout"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: '[Deathknell] If I didn't die alone, draw 1.' — 808.1 (Deathknell), " +
    "740.2.a (not alone = another friendly Unit shared the location at death, read from the death " +
    "snapshot), 370.1.a.2 (batch snapshot), 383.3.a, 431.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "died",
      keyword: "deathknell",
      ruleBasis:
        "core-20261009: 808.1 [Deathknell]; 740.2.a 'not alone' = diedAlone absent in the death " +
        "snapshot; 431 draw.",
      // `diedAlone` is written only when true (death snapshot, R87), so its absence means "not alone".
      condition: (_state, _source, event) =>
        event !== undefined && event.kind === "died" && event.diedAlone !== true,
      effects: [{ op: "draw", count: 1 }],
    } as TriggeredAbilityDefinition,
  ],
};

// ─── 3. Unsung Hero (wasMighty) ────────────────────────────

export const UNSUNG_HERO_ENTITY_ID = "Unsung Hero::Unit";

export const UnsungHero: CardDefinition = {
  entityId: UNSUNG_HERO_ENTITY_ID,
  name: "Unsung Hero",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["deathknell", "triggered-ability", "draw", "burnout"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: opp-167-221 / sfd-167-221; '[Deathknell] If I was [Mighty], draw 2.' — " +
    "808.1 (Deathknell), 708 (Mighty = Might 5 or greater), read at death from the snapshot " +
    "(wasMighty; 711: a Trash Unit is read by printed Might, so the snapshot is required), 431 draw.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "died",
      keyword: "deathknell",
      ruleBasis:
        "core-20261009: 808.1 [Deathknell]; 708 'was Mighty' = wasMighty in the death snapshot; " +
        "431 draw 2.",
      condition: (_state, _source, event) =>
        event !== undefined && event.kind === "died" && event.wasMighty === true,
      effects: [{ op: "draw", count: 2 }],
    } as TriggeredAbilityDefinition,
  ],
};

// ─── Registration ──────────────────────────────────────────

export const R4_COMPLETION_DEFINITIONS: readonly CardDefinition[] = Object.freeze([
  FretfulFeline,
  LonelyPoro,
  LoyalPoro,
  UnsungHero,
]);

/** Idempotent global registration of every lane R4 definition. */
export function registerCompletionR4All(): void {
  for (const def of R4_COMPLETION_DEFINITIONS) {
    if (hasCardDefinition(def.entityId)) continue;
    registerCard(def);
  }
}
