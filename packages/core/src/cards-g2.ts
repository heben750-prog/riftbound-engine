/**
 * G2 — prod-b2 batch, card file (first slice: 3 registered).
 *
 * REGISTERED (3):
 *   - Jayce Hammer in Hand::Unit (Champion, Body 4E 1P, Might 5)
 *       "When I become ready, choose one to give me this turn — [Assault 2] / [Deflect 2] /
 *       [Ganking]." Shape: Buhru Captain modal trigger (`when: "becameReady"`, `modes`, cards-
 *       trigger-modal.ts) + grantAssault / grantDeflect / grantKeyword, duration "untilEndOfTurn".
 *   - Repair Specialist::Unit (Body 3E, Might 3)
 *       "I have [Assault] equal to the number of gear you control." Shape: `assaultCount`
 *       ("friendlyGearYouControl", primitives-g2.ts). Static only — no resolve effect.
 *   - Ancient Warmonger::Unit (Chaos 5E, Might 4)
 *       "[Accelerate] (…) I have [Assault] equal to the number of enemy units here."
 *       Shape: `registerAccelerateCost` ({1 Energy + Chaos}) + `assaultCount` ("enemyUnitsHere").
 *
 * `resolve`, as every static batch in this codebase does; their effect is the derived
 * `assaultCount` read by `effects.ts::assaultValue`, not a resolution.
 *
 * Idempotent registration: `registerG2All()`, called once from cards-real.ts.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { getCardDefinition, registerCard } from "./carddefs.js";
import { findBoardInstance } from "./triggers.js";
import { grantAssault, grantDeflect, grantKeyword } from "./effects.js";
import { ACCELERATE_COSTS, registerAccelerateCost } from "./accelerate.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Jayce Hammer in Hand (Champion Unit) ─────────────────────

export const JAYCE_HAMMER_IN_HAND_ENTITY_ID = "Jayce Hammer in Hand::Unit";

/** The three declared modes; the order is the enumeration order (finalize output). */
export const JAYCE_HAMMER_IN_HAND_MODES = ["assault", "deflect", "ganking"] as const;

/** Printed Assault / Deflect value of the two granting modes (807.2 / 809). */
export const JAYCE_HAMMER_IN_HAND_GRANT = 2;

/**
 * Jayce Hammer in Hand — Unit, 4 Energy + 1 Body Power, Might 5 (Champion).
 *   "When I become ready, choose one to give me this turn — [Assault 2] (+2 [M] while I'm an
 *    attacker.) / [Deflect 2] (Opponents must pay :rb_rune_rainbow::rb_rune_rainbow: to choose me
 *    with a spell or ability.) / [Ganking] (I can move from battlefield to battlefield.)"
 *
 * The choice is made while the ability is played (403.2) and travels as `item.chosenMode`. Each
 * mode is an untilEndOfTurn grant on this Unit (317.2.c). A Unit that left the Board before
 * resolution is no longer a legal recipient and nothing is granted (403.2 / 359.3.e.5).
 */
export const JayceHammerInHand: CardDefinition = {
  entityId: JAYCE_HAMMER_IN_HAND_ENTITY_ID,
  name: "Jayce Hammer in Hand",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "assault", "deflect", "ganking"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Jayce Hammer in Hand (canonical Jayce Hammer in Hand::Unit); 'When I become ready, " +
    "choose one to give me this turn — [Assault 2] / [Deflect 2] / [Ganking].' — 415.3 (become ready), " +
    "403.2 (mode chosen while playing the ability), 807.2 (granted Assault), 809 (Deflect), " +
    "317.2.c (this-turn expiry), 359.3.e.5 (no longer on the Board: nothing happens).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "becameReady",
      modes: JAYCE_HAMMER_IN_HAND_MODES,
      ruleBasis:
        "core-20261009: Jayce Hammer in Hand — 'When I become ready, choose one to give me this turn' " +
        "(415.3, 403.2, 807.2, 809, 317.2.c)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const self = findBoardInstance(state, item.instanceId);
        if (
          self === undefined ||
          !isUnitInstance(self) ||
          self.hidden ||
          (self.zone !== "base" && self.zone !== "battlefield") ||
          self.controllerId !== item.controllerId
        ) {
          ctx.log(`Jayce Hammer in Hand: ${item.instanceId} is no longer a friendly Board unit — nothing granted (359.3.e.5)`);
          return;
        }
        const id = item.instanceId;
        const src = JAYCE_HAMMER_IN_HAND_ENTITY_ID;
        if (item.chosenMode === "assault") {
          grantAssault(state, id, JAYCE_HAMMER_IN_HAND_GRANT, "untilEndOfTurn", src, id);
          ctx.log(`Jayce Hammer in Hand: gains [Assault ${JAYCE_HAMMER_IN_HAND_GRANT}] this turn (807.2)`);
          return;
        }
        if (item.chosenMode === "deflect") {
          grantDeflect(state, id, JAYCE_HAMMER_IN_HAND_GRANT, "untilEndOfTurn", src, id);
          ctx.log(`Jayce Hammer in Hand: gains [Deflect ${JAYCE_HAMMER_IN_HAND_GRANT}] this turn (809)`);
          return;
        }
        if (item.chosenMode === "ganking") {
          grantKeyword(state, id, "Ganking", "untilEndOfTurn", src, id);
          ctx.log("Jayce Hammer in Hand: gains [Ganking] this turn");
          return;
        }
        // 403.2: finalizeTrigger rejects a missing or undeclared mode — reaching here is an engine bug.
        throw new Error("Jayce Hammer in Hand: no declared mode on the chain item (rule 403.2)");
      },
    },
  ],
};

// ─── Repair Specialist (Unit) ─────────────────────────────────

export const REPAIR_SPECIALIST_ENTITY_ID = "Repair Specialist::Unit";

/**
 * Repair Specialist — Unit, 3 Energy + 0 Power (Body), Might 3.
 *   "I have [Assault] equal to the number of gear you control. (+1 [M] while I'm an attacker
 *    for each instance of Assault.)"
 * The count is the live `assaultCount` read (primitives-g2.ts): Gear controlled by this Unit's
 * controller on the Board. Counted Assault sums with every other Assault source (807.2).
 */
export const RepairSpecialist: CardDefinition = {
  entityId: REPAIR_SPECIALIST_ENTITY_ID,
  name: "Repair Specialist",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  assaultCount: { count: "friendlyGearYouControl" },
  requires: ["assault"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Repair Specialist; 'I have [Assault] equal to the number of gear you control. " +
    "(+1 [M] while I'm an attacker for each instance of Assault.)' — 807.1.b / 807.2 (Assault value " +
    "is counted and summed), 143.2.c (Might on the Board), 108.6 (controller of the Gear).",
  resolve: () => {},
};

// ─── Ancient Warmonger (Unit) ─────────────────────────────────

export const ANCIENT_WARMONGER_ENTITY_ID = "Ancient Warmonger::Unit";

/** Printed [Accelerate] cost: "(You may pay :rb_energy_1::rb_rune_chaos: as an additional cost …)". */
const ANCIENT_WARMONGER_ACCELERATE = { energy: 1, powerDomain: "Chaos" } as const;

/**
 * Ancient Warmonger — Unit, 5 Energy + 0 Power (Chaos), Might 4.
 *   "[Accelerate] … I have [Assault] equal to the number of enemy units here. (+1 [M] while I'm
 *    an attacker for each instance of Assault.)"
 * "Here" = the Unit's own Battlefield (a Unit at a Base has none, so it counts 0).
 */
export const AncientWarmonger: CardDefinition = {
  entityId: ANCIENT_WARMONGER_ENTITY_ID,
  name: "Ancient Warmonger",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  assaultCount: { count: "enemyUnitsHere" },
  requires: ["accelerate", "assault"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Ancient Warmonger; '[Accelerate] (…) I have [Assault] equal to the number of enemy " +
    "units here. (+1 [M] while I'm an attacker for each instance of Assault.)' — accelerate.ts " +
    "(Accelerate additional cost, 1 Energy + Chaos), 807.1.b / 807.2 (counted Assault), " +
    "143.2.c (Might on the Board).",
  resolve: () => {},
};

// ─── Registration ─────────────────────────────────────────────

const G2_DEFINITIONS: readonly CardDefinition[] = Object.freeze([
  JayceHammerInHand,
  RepairSpecialist,
  AncientWarmonger,
]);

/** Idempotent global registration for the G2 batch (definitions + Accelerate cost). */
export function registerG2All(): void {
  for (const def of G2_DEFINITIONS) {
    if (getCardDefinition(def.entityId) === undefined) registerCard(def);
  }
  if (!Object.prototype.hasOwnProperty.call(ACCELERATE_COSTS, ANCIENT_WARMONGER_ENTITY_ID)) {
    registerAccelerateCost(ANCIENT_WARMONGER_ENTITY_ID, ANCIENT_WARMONGER_ACCELERATE);
  }
}
