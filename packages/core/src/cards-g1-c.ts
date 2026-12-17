/**
 * G1 batch — group C (Legend / Token / Gear / Unit leftovers).
 *
 *
 * Registered GLOBALLY through `registerG1C()` (idempotent; hasCardDefinition guard).
 *
 * REGISTERED:
 *   Master Yi - Wuju Bladesman (base printing)  opp-019-024  Legend Calm/Body
 *       "While a friendly unit defends alone, it gets +2 [M]."
 *       Same printed text as the Starter printing, which is already registered by
 *       cards-r85-combat-scope.ts (entityId `Master Yi Wuju Bladesman Starter::Legend`).
 *       The base entityId is a separate canonical printing, so it gets its own
 *       CardDefinition and its own PermanentMightAura registration, reusing the
 *       frozen aura table MASTER_YI_WUJU_BLADESMAN_AURAS (no new primitive).
 *
 * TOKEN BODIES (no CardDefinition by design — see tokens.ts:1128):
 *   Recruit 271/272/273 Buff::Unit   already in tokens.ts TOKEN_SPECS (1 Might,
 *       Colorless, no keywords). Their canonical rulesText is empty, so there is no
 *       static grant to cover. Covered by tests only; nothing is added here.
 *
 * BLOCKED (not registered; reasons name the missing component):
 *   Draven Glorious Executioner  "When you win a combat, draw 1."
 *       triggers.ts:1135 — enqueueCombatWonTriggers queues only a live Unit
 *       (`live.cardType !== "Unit"` is skipped), so a Legend in the Legend Zone can
 *       never carry a combatWon trigger.
 *   Master Yi Wuju Master        "[Level 6][>] Your units have +1 [M]." /
 *                                "[Level 11][>] Your units enter ready."
 *       cards-r83ccscopea.ts:82-88 records gap "needs-xp-gate": permanent-modifier.ts
 *       has no XP-gated friendly-units aura, and carddefs.ts `entersReady` is static
 *       (no Level-gated entry state).
 *   Royal Entourage              "When you play me, ready or exhaust a legend."
 *       cards-b1b-third-batch.ts:23 — needs a `readyLegend` primitive (effects.ts
 *       readyUnit is Board-Unit only) and a player choice between ready and exhaust.
 *   Sumpworks Map                "When an opponent scores, draw 1."
 *       carddefs.ts:448 — TriggeredAbilityDefinition.when has no opponent-scored event.
 *   Sun Disc                     ":rb_exhaust:: [Legion] The next unit you play this
 *       turn enters ready."
 *       No per-"next unit" entry-ready state: entry-ready.ts reads only
 *       `unitsEnterReadyThisTurn` (friendly-all / played-only flags), not a one-shot count.
 *   Scryers Bloom                ":rb_energy_1:, :rb_exhaust:, Kill this: [Predict 2],
 *                                then draw 1. Gain 1 XP."
 *       Predict needs a pending look created before resolution and answered by the
 *       player (predict.ts:415-433; cards-predict.ts:112-118 refuses a resolution
 *       with no pending choice). An activated ability has no hook that creates that
 *       look at activation, and a keep-order default here would skip a player decision.
 *   Yasuo Unforgiven             ":rb_energy_2:, :rb_exhaust:: Move a friendly unit to
 *                                or from its base."
 *       effects.ts:159-165 moveUnitEffect needs an explicit destination/bfIndex; a
 *       unit on a Battlefield needs a Base destination and a unit in Base needs a
 *       Battlefield choice, and activated.ts target groups expose only kind "unit"
 *       (activated.ts:83) with no destination chooser.
 */
import type { CardDefinition, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { registerPermanentMightAura } from "./permanent-modifier.js";
import { identicalLegendFamily } from "./legend-printing-ids.js";
import { MASTER_YI_WUJU_BLADESMAN_AURAS } from "./cards-r85-combat-scope.js";

// ─── Master Yi - Wuju Bladesman (base printing, opp-019-024) ─

export const MASTER_YI_WUJU_BLADESMAN_BASE_ENTITY_ID = "Master Yi Wuju Bladesman::Legend";

export const MasterYiWujuBladesmanBase: CardDefinition = {
  entityId: MASTER_YI_WUJU_BLADESMAN_BASE_ENTITY_ID,
  name: "Master Yi - Wuju Bladesman",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["permanent-modifier", "continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: opp-019-024; 'While a friendly unit defends alone, it gets +2 [M].' — " +
    "174.6 / 174.2.b (Legend Zone source), 143.2.c (Might modifier), 814.1.a (Defender " +
    "designation), 190.6.b (Uncontrolled Battlefield reaches nobody), 812.1/812.2 (static " +
    "ability continuously active). Aura table shared with the Starter printing " +
    "(cards-r85-combat-scope.ts MASTER_YI_WUJU_BLADESMAN_AURAS).",
  // A Legend's static ability is a passive aura; it runs nothing on play.
  resolve: () => {},
};

/**
 * Sumpworks Map — Gear (Mind, 2 Energy).
 *
 * Printed text: "[Reaction] (Play any time, even before spells and abilities
 * resolve.) [Temporary] (Kill this at the start of its controller's Beginning
 * Phase, before scoring.) When an opponent scores, draw 1."
 *
 * The trigger is the SHARED `opponentScored` shape (triggers.ts): any Score
 * (Conquer 473.2.a / Hold 473.2.b) whose scorer is not the Gear's controller,
 * observed from wherever the Gear is active — no battlefield-presence half.
 * [Temporary] rides the `temporary: true` flag (turn.ts removes it before
 * scoring, 816.1.b). [Reaction] is a timing permission, not a resolution.
 */
export const SUMPWORKS_MAP_ENTITY_ID = "Sumpworks Map::Gear";

export const SumpworksMap: CardDefinition = {
  entityId: SUMPWORKS_MAP_ENTITY_ID,
  name: "Sumpworks Map",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Mind" },
  temporary: true,
  gear: {
    mightBonus: 0,
    // No printed Equip: unreachable placeholder cost, never offered (see
    // Petricite Monument, cards-temporary.ts).
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Mind" },
    equippable: false,
  },
  targets: [],
  requires: ["temporary", "triggered-ability", "draw", "burnout"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-085-219; 'When an opponent scores, draw 1.' — 470.1 (a Score is " +
    "Conquer or Hold), 473.2.a/473.2.b (Score events), 383.4.c.2.b (an opponent = any scoring " +
    "player other than the source's controller), 816.1.b ([Temporary]), 431 (draw).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "opponentScored",
      ruleBasis:
        "core-20261009: 470.1 / 473.2 — the shared held/conquered Score events, scorer ≠ controller; " +
        "one Score = one event (473.2.c), so one Gear never fires twice for one Score.",
      effects: [{ op: "draw", count: 1 }],
    } as TriggeredAbilityDefinition,
  ],
};

export const VOLIBEAR_IMPOSING_ENTITY_ID = "Volibear Imposing::Unit";

/**
 * Volibear - Imposing — Unit (Body, 12 Energy + 2 Body Power, 10 Might).
 *
 * Printed text: "[Shield 3] (+3 [M] while I'm a defender.) [Tank] (I must be
 * assigned combat damage first.) When an opponent moves to a battlefield other
 * than mine, draw 1. (Bases are not battlefield.)"
 *
 * The trigger is the SHARED `opponentMovedToOtherBattlefield` shape
 * (triggers.ts::conditionFulfilled): a completed `moved` event (144 / 355.4)
 * whose mover is not this Unit's controller, whose destination is a
 * Battlefield, and which differs from this Unit's own Battlefield. A Base
 * destination never fulfils it (printed parenthetical; 144). [Shield 3] and
 * [Tank] ride the existing keyword tables (permanent-modifier / tank.ts).
 */
export const VolibearImposing: CardDefinition = {
  entityId: VOLIBEAR_IMPOSING_ENTITY_ID,
  name: "Volibear, Imposing",
  cardType: "Unit",
  cost: { energy: 12, powerAmount: 2, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "draw", "burnout"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ogn-158-298; 'When an opponent moves to a battlefield other than mine, draw 1.' — " +
    "383.1 / 383.2.a (Condition), 383.3.a (controller of the source), 383.3.a.1/383.3.d (one Move = " +
    "one Condition), 144 (a Move to a Battlefield; Base is not a Battlefield — printed parenthetical), " +
    "431 (draw).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "opponentMovedToOtherBattlefield",
      ruleBasis:
        "core-20261009: 383.1 — the shared `moved` event; mover ≠ source's controller, destination " +
        "battlefieldIndex ≠ source's own. One Move = one event, so the ability never fires twice for " +
        "one Move (383.3.a.1).",
      effects: [{ op: "draw", count: 1 }],
    } as TriggeredAbilityDefinition,
  ],
};

/** Entity ids this module registers, in registration order. */
export const G1_C_ENTITY_IDS: readonly string[] = Object.freeze([
  MASTER_YI_WUJU_BLADESMAN_BASE_ENTITY_ID,
  SUMPWORKS_MAP_ENTITY_ID,
  VOLIBEAR_IMPOSING_ENTITY_ID,
]);

/**
 * Register the G1 group-C definitions. Idempotent: an existing definition is left
 * untouched, and the aura registration is a Map.set of the same frozen table.
 */
export function registerG1C(): void {
  if (!hasCardDefinition(MasterYiWujuBladesmanBase.entityId)) {
    registerCard(MasterYiWujuBladesmanBase);
  }
  if (!hasCardDefinition(SumpworksMap.entityId)) {
    registerCard(SumpworksMap);
  }
  if (!hasCardDefinition(VolibearImposing.entityId)) {
    registerCard(VolibearImposing);
  }
  for (const source of identicalLegendFamily(MASTER_YI_WUJU_BLADESMAN_BASE_ENTITY_ID)) {
    registerPermanentMightAura(source, MASTER_YI_WUJU_BLADESMAN_AURAS);
  }
}
