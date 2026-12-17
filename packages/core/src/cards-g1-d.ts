/**
 * G1 batch D — Battlefields and "play to a battlefield" Units (task G1, group D).
 *
 * Registered (global registry) through `registerG1D()`, idempotent.
 *
 * Battlefields (static, location-scoped; the Battlefield is a carrier, its aura is
 * read live by the existing or new primitive):
 *   Forbidding Waste  unl-210-219  "While a unit here is defending alone, it has -2 [M]."
 *                     → tank.ts::forbiddingWasteMightPenalty (existing, round 57).
 *   Bandle Tree       ogn-278-298 "You may hide an additional card here."
 *                     → hidden.ts::facedownCapacity + primitives-g1-d.ts::bandleTreeFacedownBonus.
 *   Marai Spire       sfd-211-221 "While you control this battlefield, friendly [Repeat]
 *                                  costs cost [1] less."
 *                     → actions.ts::effectiveRepeatCost + primitives-g1-d.ts::maraiSpireRepeatReduction.
 *
 * Units ("play to a battlefield" permission, 355.2.b):
 *   Sai Scout         ogn-174-298 Unit 6 Chaos / 5 Might. [Vision] + "You may play me to an
 *                     open battlefield." → cards-vision.ts::visionAbility +
 *                     CardDefinition.playableToOpenBattlefield (existing, Sneaky Deckhand path).
 *   Dauntless Vanguard sfd-093-221 Unit 4 Body + 1 Body / 4 Might. "You may play me to an
 *                     occupied enemy battlefield." → CardDefinition.playableToOccupiedEnemyBattlefield
 *                     (new flag, read in actions.ts::canPlayUnitToBattlefield).
 *   Deadbloom Predator ogn-161-298 Unit 8 Body + 2 Body / 8 Might, [Deflect] (printed, via
 *                     CardLookup). "You may play me to an occupied enemy battlefield." → same flag.
 *
 * BLOCKED (not registered; each reason names the missing seam):
 *   Threshold of the Gray is implemented in cards-bf-risen-threshold.ts via the Combat beginning.
 *   (Forgotten Monument and Sigil of the Storm were listed here as BLOCKED; they are now registered
 *   in cards-battlefield-family-2.ts.)
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerBattlefieldCard, registerCard } from "./carddefs.js";
import { FORBIDDING_WASTE_ENTITY_ID } from "./tank.js";
import { visionAbility } from "./cards-vision.js";
import { BANDLE_TREE_ENTITY_ID, MARAI_SPIRE_ENTITY_ID } from "./primitives-g1-d.js";

export const SAI_SCOUT_ENTITY_ID = "Sai Scout::Unit";
export const DAUNTLESS_VANGUARD_ENTITY_ID = "Dauntless Vanguard::Unit";
export const DEADBLOOM_PREDATOR_ENTITY_ID = "Deadbloom Predator::Unit";

/** Battlefields are never played: they print no cost. 0 is the inert placeholder. */
const BATTLEFIELD_COST = { energy: 0, powerAmount: 0, powerDomain: "Colorless" };

// ─── Battlefields ───────────────────────────────────────────

export const ForbiddingWasteG1: CardDefinition = {
  entityId: FORBIDDING_WASTE_ENTITY_ID,
  name: "Forbidding Waste",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "unl-210-219; 'While a unit here is defending alone, it has -2 [M]. (It's alone if there are " +
    "no other friendly units here.)' — core-20261009: 814.1.d (defender designation), 143.2.c " +
    "(Might modifier), 812.1/812.2 (static ability while on the Board), 652.2.c (ceases when the " +
    "Battlefield is removed). Aura read live: tank.ts::forbiddingWasteMightPenalty.",
  resolve: () => {},
};

export const BandleTree: CardDefinition = {
  entityId: BANDLE_TREE_ENTITY_ID,
  name: "Bandle Tree",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "'You may hide an additional card here.' — core-20261009: 107.3.b (Facedown Zone maximum " +
    "occupancy of one), 107.3.b.1 (the maximum occupancy can increase), 811.1.b (Hide at a " +
    "Battlefield you control). Capacity read live: hidden.ts::facedownCapacity.",
  resolve: () => {},
};

export const MaraiSpire: CardDefinition = {
  entityId: MARAI_SPIRE_ENTITY_ID,
  name: "Marai Spire",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["continuous-effect", "repeat"],
  supportNotes: [],
  ruleBasis:
    "'While you control this battlefield, friendly [Repeat] costs cost [1] less.' — core-20261009: " +
    "820.1 (Repeat cost), 356.4.c.1 (Energy-only reduction, clamps at zero), 812.1 (static ability " +
    "while controlled). Read live: actions.ts::effectiveRepeatCost + primitives-g1-d.ts.",
  resolve: () => {},
};

// ─── Units ──────────────────────────────────────────────────

/**
 * Sai Scout — ogn-174-298. Unit, 6 Energy (Chaos), Might 5.
 * "[Vision]" (817.1.b, via visionAbility) and "You may play me to an open battlefield."
 * (355.2.b, playableToOpenBattlefield; open = no Units and no controller, 171).
 */
export const SaiScout: CardDefinition = {
  entityId: SAI_SCOUT_ENTITY_ID,
  name: "Sai Scout",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["vision", "triggered-ability", "play-location"],
  supportNotes: [],
  playableToOpenBattlefield: true,
  ruleBasis:
    "ogn-174-298; '[Vision] You may play me to an open battlefield.' — core-20261009: 817.1.b " +
    "(Vision = when played, predict), 437.1 / 436.1.a (Predict), 355.2.b (effect-granted play " +
    "location), 171 (open Battlefield).",
  resolve: () => {},
  triggeredAbilities: [visionAbility("Sai Scout")],
};

/**
 * Dauntless Vanguard — sfd-093-221. Unit, 4 Energy + 1 Body, Might 4.
 * "You may play me to an occupied enemy battlefield." (355.2.b; 170.11.a/.b.)
 */
export const DauntlessVanguard: CardDefinition = {
  entityId: DAUNTLESS_VANGUARD_ENTITY_ID,
  name: "Dauntless Vanguard",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  requires: ["play-location"],
  supportNotes: [],
  playableToOccupiedEnemyBattlefield: true,
  ruleBasis:
    "sfd-093-221; 'You may play me to an occupied enemy battlefield.' — core-20261009: 355.2.b " +
    "(effect-granted play location), 170.11.a (occupied), 170.11.b (controlled by the opponent).",
  resolve: () => {},
};

/**
 * Deadbloom Predator — ogn-161-298. Unit, 8 Energy + 2 Body, Might 8, [Deflect] (printed).
 * "You may play me to an occupied enemy battlefield." (355.2.b; 170.11.a/.b.)
 */
export const DeadbloomPredator: CardDefinition = {
  entityId: DEADBLOOM_PREDATOR_ENTITY_ID,
  name: "Deadbloom Predator",
  cardType: "Unit",
  cost: { energy: 8, powerAmount: 2, powerDomain: "Body" },
  targets: [],
  requires: ["deflect", "play-location"],
  supportNotes: [],
  playableToOccupiedEnemyBattlefield: true,
  ruleBasis:
    "ogn-161-298; '[Deflect] You may play me to an occupied enemy battlefield.' — core-20261009: " +
    "809.1 (Deflect), 355.2.b (effect-granted play location), 170.11.a/.b.",
  resolve: () => {},
};

const G1_D_DEFINITIONS: readonly CardDefinition[] = [
  ForbiddingWasteG1,
  BandleTree,
  MaraiSpire,
  SaiScout,
  DauntlessVanguard,
  DeadbloomPredator,
];

/**
 * Idempotent global registration. Battlefields go to the battlefield registry
 * (`allCardDefinitions()` is unchanged by them); Units go to the global registry.
 */
export function registerG1D(): void {
  for (const def of G1_D_DEFINITIONS) {
    if (hasCardDefinition(def.entityId)) continue;
    if (def.cardType === "Battlefield") registerBattlefieldCard(def);
    else registerCard(def);
  }
}
