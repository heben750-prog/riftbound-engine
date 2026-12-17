/**
 * B1a — static Battlefield batch (4 cards, one batch — no per-card branches).
 *
 * Scope: ONLY the four PURE-STATIC Battlefields. No hold/conquer/defend
 * triggered Battlefields are touched (473.2 guard unchanged); no GameState
 * field is added.
 *
 * A Battlefield is never a board CardInstance (BattlefieldState carries only
 * `cardEntityId` + `index`). Its static effect is a location-scoped aura read
 * live by the existing primitives, keyed on `BattlefieldState.cardEntityId`:
 *
 *   - Kinkou Temple      — "Units here with [Tank] have +1 [M]."
 *       → tank.ts::kinkouTempleMightBonus, summed in effects.ts::effectiveMight.
 *   - Windswept Hillock  — "Units here have [Ganking]."
 *       → effects.ts::GANKING_BATTLEFIELD_ENTITY_IDS, read by hasGanking.
 *   - Trifarian War Camp — "Units here have +1 [M]. (This includes attackers.)"
 *       → permanent-modifier.ts `unitsAtSourceBattlefield` scope, registered
 *         here; both players' Units at the Battlefield.
 *   - Black Flame Altar  — "Units here with [Temporary] have [Shield]."
 *       → shield.ts::blackFlameAltarShieldBonus, summed in shieldValue; the
 *         [Temporary] read is the shared temporary.ts::hasTemporary.
 *
 * Each definition is a metadata/effect CARRIER registered in
 * `battlefieldRegistry` (carddefs.ts), so `getCardDefinition` resolves it while
 * `allCardDefinitions()` — the global playable-card census (947/288 baseline) —
 * is unchanged.
 */
import type { CardDefinition } from "./carddefs.js";
import { getCardDefinition, registerBattlefieldCard } from "./carddefs.js";
import { registerPermanentMightAura } from "./permanent-modifier.js";

export const KINKOU_TEMPLE_ENTITY_ID = "Kinkou Temple::Battlefield";
export const WINDSWEPT_HILLOCK_ENTITY_ID = "Windswept Hillock::Battlefield";
export const TRIFARIAN_WAR_CAMP_ENTITY_ID = "Trifarian War Camp::Battlefield";
export const BLACK_FLAME_ALTAR_ENTITY_ID = "Black Flame Altar::Battlefield";

/** Battlefields are never played: they print no cost. 0 is the inert placeholder. */
const BATTLEFIELD_COST = { energy: 0, powerAmount: 0, powerDomain: "Colorless" };

/**
 * Kinkou Temple — ven-159-166 (Vendetta #159, Uncommon, Colorless).
 * Text: "Units here with [Tank] have +1 [M]."
 * The static effect is ALREADY wired by tank.ts::kinkouTempleMightBonus
 * (keyed on `cardEntityId`, read live inside effectiveMight); this definition
 * is the Battlefield-type carrier.
 */
export const KinkouTemple: CardDefinition = {
  entityId: KINKOU_TEMPLE_ENTITY_ID,
  name: "Kinkou Temple",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["tank", "continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "ven-159-166 (cards-20260909 / official-gallery-20261031); " +
    "'Units here with [Tank] have +1 [M].' — 815.1 (Tank), 143.2.c (Might " +
    "modifier), 812.1/812.2 (static ability continuously active while on the " +
    "Board), 652.2.c (ceases when the Battlefield is removed)",
  // A Battlefield is never a Chain item; its effect is the static aura above.
  resolve: () => {},
};

/**
 * Windswept Hillock — ogn-297-298 (Origins #297, Uncommon, Colorless).
 * Text: "Units here have [Ganking]. (They can move from battlefield to
 * battlefield.)"
 * The static effect is ALREADY wired by effects.ts::GANKING_BATTLEFIELD_ENTITY_IDS
 * (keyed on `cardEntityId`, read live inside hasGanking); this definition is
 * the Battlefield-type carrier.
 */
export const WindsweptHillock: CardDefinition = {
  entityId: WINDSWEPT_HILLOCK_ENTITY_ID,
  name: "Windswept Hillock",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["ganking", "continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "ogn-297-298 (cards-20260909 / official-gallery-20261031); " +
    "'Units here have [Ganking].' — 810 (Ganking), 144.4.c (Battlefield → " +
    "Battlefield Move), 652.2.c (ceases when the Battlefield is removed)",
  resolve: () => {},
};

/**
 * Trifarian War Camp — ogn-294-298 (Origins #294, Uncommon, Colorless).
 * Text: "Units here have +1 [M]. (This includes attackers.)"
 * The static effect is a Battlefield-sourced Might aura for BOTH players'
 * Units at the Battlefield (170.8 / 190.6.d), registered through the existing
 * `unitsAtSourceBattlefield` scope (permanent-modifier.ts).
 */
export const TrifarianWarCamp: CardDefinition = {
  entityId: TRIFARIAN_WAR_CAMP_ENTITY_ID,
  name: "Trifarian War Camp",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["permanent-modifier", "continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "ogn-294-298 (cards-20260909 / official-gallery-20261031); " +
    "'Units here have +1 [M]. (This includes attackers.)' — 143.2.c (Might " +
    "modifier), 170.8/190.6.d (both players' Units at the Battlefield), " +
    "812.1/812.2 (static ability), 652.2.c (ceases when removed)",
  resolve: () => {},
};

/**
 * Black Flame Altar — Battlefield, Colorless.
 * Text: "Units here with [Temporary] have [Shield]. (+1 [S] while they're
 * defenders.)" The static Shield is ALREADY wired by
 * shield.ts::blackFlameAltarShieldBonus (keyed on `cardEntityId`, read live
 * inside shieldValue); this definition is the Battlefield-type carrier.
 */
export const BlackFlameAltar: CardDefinition = {
  entityId: BLACK_FLAME_ALTAR_ENTITY_ID,
  name: "Black Flame Altar",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["shield", "temporary-keyword", "continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "Black Flame Altar (cards-20260909 / official-gallery-20261031); " +
    "'Units here with [Temporary] have [Shield].' — 814.1.b.3 (Shield 1), " +
    "814.1.c (+1 [M] while defending), 814.2 (summed Shield), 816.3 " +
    "(Temporary is a characteristic), 812.1/812.2 (static ability), 652.2.c " +
    "(ceases when the Battlefield is removed)",
  resolve: () => {},
};

// Trifarian War Camp: the one NEW wiring this batch adds — a static +1 Might
// aura for every Unit at the Battlefield (both players; controller "any").
registerPermanentMightAura(TRIFARIAN_WAR_CAMP_ENTITY_ID, [
  { amount: 1, scope: { kind: "unitsAtSourceBattlefield", controller: "any" } },
]);

/**
 * Register the B1a static-Battlefield definitions (idempotent; module side
 * effect, like every other cards-*.ts batch).
 */
export function registerB1aStaticBattlefields(): void {
  const packed = "Packed Amphitheater::Battlefield";
  if (!getCardDefinition(packed)) {
    registerBattlefieldCard({ entityId: packed, name: "Packed Amphitheater", cardType: "Battlefield", cost: BATTLEFIELD_COST,
      targets: [], requires: ["permanent-modifier", "continuous-effect"], supportNotes: [],
      ruleBasis: "rad-164-167: Champion units here have +1 Might. (143.2.c, 170.8)", resolve: () => {},
    });
    registerPermanentMightAura(packed, [{ amount: 1, scope: { kind: "unitsAtSourceBattlefield", controller: "any", supertype: "Champion" } }]);
  }
  if (getCardDefinition(KINKOU_TEMPLE_ENTITY_ID) === undefined) {
    registerBattlefieldCard(KinkouTemple);
  }
  if (getCardDefinition(WINDSWEPT_HILLOCK_ENTITY_ID) === undefined) {
    registerBattlefieldCard(WindsweptHillock);
  }
  if (getCardDefinition(TRIFARIAN_WAR_CAMP_ENTITY_ID) === undefined) {
    registerBattlefieldCard(TrifarianWarCamp);
  }
  if (getCardDefinition(BLACK_FLAME_ALTAR_ENTITY_ID) === undefined) {
    registerBattlefieldCard(BlackFlameAltar);
  }
}

registerB1aStaticBattlefields();
