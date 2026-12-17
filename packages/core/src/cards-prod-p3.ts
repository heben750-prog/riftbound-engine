/**
 * Prod P3 — Deflect cluster production batch (12 targets).
 *
 * Registered GLOBALLY (1 of 12):
 *   Nasus Ascended     ven-046-166   Unit 8E 1 Calm / 8. [Deflect 2] (printed, snapshot),
 *                                    [Empower] 8 (827, empowerCostAbility), and
 *                                    "[Empowered][>] When I conquer, you score 1 point." —
 *                                    the conquer clause is gated on the live Empowered
 *                                    status (CardInstance.empowered, 443.1).
 *
 * BLOCKED_BOUNDARY (1 remaining; Watchful Curator retired in P2-4) — RAD printings. Their definitions already live in the
 * RAD opt-in list; RAD cards enter only through `registerRadCardDefinitions()`
 * (cards-rad.ts:2183) and the boundary tests forbid global registration
 * (rad-first-batch.test.ts:227-234, batch16.test.ts). Not re-registered here.
 *
 * BLOCKED_MECHANISM (9 of 12) — no definition is written. Each record names the
 * missing seam and the file:line that proves it is absent. See
 * `PROD_P3_BLOCKED_MECHANISMS` below.
 *
 * Idempotent global registration: `registerProdP3All()` is called from cards-real.ts.
 */
import type { CardDefinition, ResolveContext, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { gainPoints } from "./scoring.js";
import { empowerCostAbility } from "./cards-empower-cost.js";

// ─── Nasus Ascended (ven-046-166) ──────────────────────────

export const NASUS_ASCENDED_PROD_P3_ENTITY_ID = "Nasus Ascended::Unit";

/**
 * "[Empowered][>] When I conquer, you score 1 point." — the conquer trigger only
 * exists while the source is Empowered (443.1 binary state; 383.2.a.1 condition).
 * Scoring is a Conquer-type score (383.4.c.2.b) credited to the source's controller.
 */
const nasusConquerClause: TriggeredAbilityDefinition = {
  when: "conquered",
  ruleBasis:
    "core-20261009: ven-046-166 — '[Empowered][>] When I conquer, you score 1 point.' — " +
    "443.1 (Empowered status read live), 383.2.a.1 (condition), 383.4.c.2.b (conquer), " +
    "473.1 / 473.1.a.1 (point gained).",
  condition: (_state, source, event) =>
    event?.kind === "conquered" && source.empowered === true,
  resolve: (ctx: ResolveContext) => {
    gainPoints(ctx.state, ctx.item.controllerId, 1);
    ctx.log(`Nasus Ascended: Empowered conquer — controller ${ctx.item.controllerId} scores 1 (473.1.a.1)`);
  },
};

/**
 * [Deflect 2] is printed (snapshot keyword, 809.1). [Empower] 8 is the Empower
 * [Cost] keyword (827.1): its ability is registered separately below through
 * `cards-empower-cost.ts::empowerCostAbility`, which sets the Empowered status only.
 */
export const NasusAscendedProdP3: CardDefinition = {
  entityId: NASUS_ASCENDED_PROD_P3_ENTITY_ID,
  name: "Nasus Ascended",
  cardType: "Unit",
  cost: { energy: 8, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requires: ["empower", "empowered", "triggered-ability", "score-modification"],
  supportNotes: [],
  ruleBasis:
    "ven-046-166; '[Deflect 2]' (809.1, printed), '[Empower] 8' (827.1.c.1, 443.1), " +
    "'[Empowered][>] When I conquer, you score 1 point.' (383.4.c.2.b, 473.1.a.1); " +
    "131.2 (8 Energy + 1 Calm Power), 148.2 (Unit).",
  resolve: () => {},
  triggeredAbilities: [nasusConquerClause],
};

// ─── BLOCKED records (10; Calm Curator retired by P2-4) ──────

/** Targets that are NOT registered, with the missing seam. Recorded, never faked. */
export const PROD_P3_BLOCKED_MECHANISMS: ReadonlyArray<{
  card: string;
  kind: "BLOCKED_BOUNDARY" | "BLOCKED_MECHANISM";
  missing: string;
  evidence: string;
}> = Object.freeze([
  {
    card: "Storm Raptor::Unit",
    kind: "BLOCKED_BOUNDARY",
    missing: "RAD printing (rad-036-167). Definition exists only in the RAD opt-in list with a 'stunned-enemy-dies-draw' gap; the gap note is stale because unitDied now carries wasStunned.",
    evidence: "src/cards-rad.ts:1037 (RAD stub, supportNotes stunned-enemy-dies-draw); src/triggers.ts:703 (unitDied.wasStunned); src/cards-r85-batch27.ts:503 (existing wasStunned consumer).",
  },
  {
    card: "Galio Indefatigable::Unit",
    kind: "BLOCKED_MECHANISM",
    missing: "Permanent 'I don't deal combat damage' — no read point suppresses a Unit's combat damage.",
    evidence: "src/combat.ts (no such flag read); src/tank.ts:80 lists Galio only as a [Tank] printer.",
  },
  {
    card: "Plaza Guardian::Unit",
    kind: "BLOCKED_MECHANISM",
    missing: "'I cost 1 less for each gear you control' — ConditionalCostReduction has no per-Gear kind.",
    evidence: "src/carddefs.ts:2262-2268 (closed kind list); src/cost-modification.ts:152 (costReductionFor has no gear-count read).",
  },
  {
    card: "Deadbloom Predator::Unit",
    kind: "BLOCKED_MECHANISM",
    missing: "Play to an OCCUPIED enemy battlefield — only open-battlefield play seams exist.",
    evidence: "src/carddefs.ts:1512-1524 (playableToOpenBattlefield / grantsOpenBattlefieldPlayToFriendlyUnits); src/cards-completion-r1.ts:23 (\"no play-permission seam\").",
  },
  {
    card: "Hunting Dog::Unit",
    kind: "BLOCKED_MECHANISM",
    missing: "[Deathknell] creates a 1 Might Bird token with [Deflect]; no TOKEN_CREATION_SPECS entry for Bird. (Hunting Dog is also a RAD printing.)",
    evidence: "src/tokens.ts:335 (Bird body only); src/tokens.ts:1673 (createToken throws for an undefined specId).",
  },
  {
    card: "Flurry of Feathers::Spell",
    kind: "BLOCKED_MECHANISM",
    missing: "Counter requires a Spell chain target; Birds requires none. Chain-target counts remain card-level, so neither shared count expresses both modes.",
    evidence: "src/carddefs.ts::CardMode / withSpellMode; tests/prod-calm-gaps.test.ts (Flurry modal chain-target reproduction).",
  },
  {
    card: "Irelia Fervent::Unit",
    kind: "BLOCKED_MECHANISM",
    missing: "'When you choose or ready me, +1 Might this turn' — no 'chosen' TriggerEvent; only the ready half is expressible.",
    evidence: "src/triggers.ts:252 (TriggerEvent union: no choose kind).",
  },
  {
    card: "Jayce Hammer in Hand::Unit",
    kind: "BLOCKED_MECHANISM",
    missing: "'When I become ready, choose one' — the [Assault 2] mode needs a granted Assault that assaultValue reads.",
    evidence: "src/effects.ts:848 (assaultValue reads modifiers and printed keywords only).",
  },
  {
    card: "Tianna Crownguard::Unit",
    kind: "BLOCKED_MECHANISM",
    missing: "'While I'm at a battlefield, opponents can't score points' — no scoring restriction.",
    evidence: "src/static-derive.ts:97-99 (StaticSpec kind 'restriction' refused as not implemented).",
  },
  {
    card: "Breakneck Mech::Unit",
    kind: "BLOCKED_MECHANISM",
    missing: "'Your Mechs have [Deflect] and [Ganking]' — tag-scoped keyword grant does not exist.",
    evidence: "src/spec-v2.ts:838 (static scopes: self/friendlyUnits/enemyUnits/allUnitsAtBattlefield, no tag filter); src/effects.ts:1096 (registerContinuousKeywordGrant applies only to its own entityId).",
  },
]);

// ─── Registration ──────────────────────────────────────────

export const PROD_P3_DEFINITIONS: readonly CardDefinition[] = Object.freeze([
  NasusAscendedProdP3,
]);

/** Idempotent global registration (definition + Nasus Empower [Cost] ability). */
export function registerProdP3All(): void {
  for (const def of PROD_P3_DEFINITIONS) {
    if (hasCardDefinition(def.entityId)) continue;
    registerCard(def);
  }
  if (activatedAbilitiesOf(NASUS_ASCENDED_PROD_P3_ENTITY_ID).length === 0) {
    registerActivatedAbilities(NASUS_ASCENDED_PROD_P3_ENTITY_ID, [empowerCostAbility({ energy: 8 })]);
  }
}
