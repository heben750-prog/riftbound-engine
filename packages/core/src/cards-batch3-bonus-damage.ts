/**
 * BATCH-3 — two Bonus Damage sources (712–715).
 *
 *   Annie - Fiery   opp-001-024 / ogs-001-024 (Champion Unit, 5 Energy + 1 Fury
 *                   Power, 4 Might). Printed text:
 *     "Your spells and abilities deal 1 Bonus Damage. (Each instance of damage
 *      the spell deals is increased by 1.)"
 *   Void Gate       ogn-296-298 (Battlefield). Printed text:
 *     "Spells and abilities affecting units here each deal 1 Bonus Damage.
 *      (Each instance of damage the spell deals is increased by 1.)"
 *
 * IMPLEMENTED
 *  - Both are Bonus Damage grants (bonus-damage.ts). `dealDamage` asks every
 *    registered grant once per Deal action (714); each grant returns the +1 it
 *    adds to THAT Deal action. A Repeat or a multi-target Deal is therefore one
 *    +1 per instance / per target (715.1 / 715.2), exactly as the printed
 *    parenthetical says.
 *  - Scope: only a Deal whose `sourceType` is "spell" or "ability". A combat
 *    Deal (`sourceType` "unit", Challenge) gets nothing from either card.
 *  - Annie: the responsible player (417.6.b.4) must control an Annie Fiery Unit
 *    on the Board: in their Base (107.1 / 107.1.c) or on a battlefield. A Unit only has its
 *    static ability while it is on the Board. The Champion Zone is Non-Board
 *    (107 / 107.2), so an Annie there grants nothing.
 *  - Void Gate: the Deal's target Unit must be on this Battlefield. The bonus
 *    does not depend on who controls the source, so it applies to both
 *    players' spells and abilities that affect a unit here. It never applies to
 *    another Battlefield, and never to a Unit's own combat damage.
 *
 * RULE NOTES
 *  - 712–715: Bonus Damage is an intrinsic property of the Deal action, summed
 *    (714), positive-only (714.2), per target (715.2), and included before
 *    Prevent (437.1.a.1).
 *  - 417.6.b.4: the responsible player of a spell or ability is its controller.
 *  - 107.1 / 107.1.c / 107.2: Base is a Board Location; the Champion Zone is Non-Board.
 *  - 652.2.c: Void Gate's effect ceases when it is no longer on the Board.
 *
 * DETERMINISM: both grants are pure functions of (state, action) and draw no
 * RNG. Registration is idempotent.
 */
import type { CardDefinition } from "./carddefs.js";
import { getCardDefinition, registerBattlefieldCard, registerCard } from "./carddefs.js";
import { registerBonusDamageGrant, type BonusDamageAction } from "./bonus-damage.js";
import type { GameState, PlayerId } from "./types.js";

/** Rules entity id (`cleanName::type`) for Annie - Fiery. */
export const ANNIE_FIERY_ENTITY_ID = "Annie Fiery::Unit";
/** Rules entity id for Void Gate. */
export const VOID_GATE_ENTITY_ID = "Void Gate::Battlefield";
/** Bonus Damage each source adds per Deal action (712 / 714). */
export const ANNIE_FIERY_BONUS_DAMAGE = 1;
export const VOID_GATE_BONUS_DAMAGE = 1;
/** Registry ids of the two grants. */
export const ANNIE_FIERY_BONUS_DAMAGE_GRANT_ID = "annie-fiery:your-spells-and-abilities-bonus-damage";
export const VOID_GATE_BONUS_DAMAGE_GRANT_ID = "void-gate:units-here-spell-ability-bonus-damage";

const ANNIE_RULE_BASIS =
  "opp-001-024 / ogs-001-024: 'Your spells and abilities deal 1 Bonus " +
  "Damage.' — 712–715 (summed, per instance/target, before Prevent), 417.6.b.4 " +
  "(responsible player = controller of the spell or ability), 107.1 / 107.1.c (Base is on the " +
  "Board), 107.2 (Champion Zone is Non-Board).";

const VOID_GATE_RULE_BASIS =
  "ogn-296-298: 'Spells and abilities affecting units here each deal " +
  "1 Bonus Damage.' — 712–715 (summed, per instance/target, before Prevent), " +
  "417.6.b.2.a (an Ability is a damage source), 652.2.c (ceases when the Battlefield " +
  "is removed).";

/**
 * Annie - Fiery — a Champion Unit (Unit, 5 Energy + 1 Fury Power, Might 4). Its
 * whole printed text is the Bonus Damage grant below; no triggered ability.
 */
export const AnnieFiery: CardDefinition = {
  entityId: ANNIE_FIERY_ENTITY_ID,
  name: "Annie - Fiery",
  cardType: "Unit",
  ruleBasis: ANNIE_RULE_BASIS,
  cost: { energy: 5, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requires: ["bonus-damage"],
  supportNotes: [],
  // 148.2: a Unit is not a spell — playing it runs no effect of its own.
  resolve: () => {},
};

/**
 * Void Gate — a Battlefield. Its effect is the static grant below, keyed on
 * `BattlefieldState.cardEntityId`. Battlefields are never played, so the cost is
 * the inert 0 placeholder (same as the B1a Battlefields).
 */
export const VoidGate: CardDefinition = {
  entityId: VOID_GATE_ENTITY_ID,
  name: "Void Gate",
  cardType: "Battlefield",
  ruleBasis: VOID_GATE_RULE_BASIS,
  cost: { energy: 0, powerAmount: 0, powerDomain: "Colorless" },
  targets: [],
  requires: ["bonus-damage", "continuous-effect"],
  supportNotes: [],
  resolve: () => {},
};

/**
 * Annie Units that count for the grant: a Unit on the Board, i.e. in the
 * controller's Base (107.1 / 107.1.c) or on a battlefield. The Champion Zone is Non-Board
 * (107 / 107.2) and is deliberately not scanned.
 */
function annieOnBoard(state: GameState, controllerId: PlayerId): number {
  let count = 0;
  for (const player of state.players) {
    for (const unit of player.base) {
      if (unit.entityId === ANNIE_FIERY_ENTITY_ID && unit.cardType === "Unit" && unit.controllerId === controllerId) {
        count++;
      }
    }
  }
  for (const battlefield of state.battlefields) {
    for (const unit of battlefield.units) {
      if (unit.entityId === ANNIE_FIERY_ENTITY_ID && unit.cardType === "Unit" && unit.controllerId === controllerId) {
        count++;
      }
    }
  }
  return count;
}

/**
 * Annie's grant. A spell or an ability of mine deals 1 more per Deal action.
 * The Annie count is summed (714), so two Annies give 2.
 */
const ANNIE_FIERY_BONUS_DAMAGE_GRANT = {
  id: ANNIE_FIERY_BONUS_DAMAGE_GRANT_ID,
  ruleBasis: ANNIE_RULE_BASIS,
  amountFor(state: GameState, action: BonusDamageAction): number {
    // A combat Deal (sourceType "unit") is not a spell or ability (Challenge).
    if (action.sourceType === "unit") return 0;
    // 417.6.b.4: "your" spells and abilities = the responsible player's.
    return annieOnBoard(state, action.responsiblePlayerId) * ANNIE_FIERY_BONUS_DAMAGE;
  },
};

/**
 * Void Gate's grant. A spell or ability that affects a Unit here adds 1 per
 * Deal action, from either player. The target must be a Unit at this Battlefield.
 */
const VOID_GATE_BONUS_DAMAGE_GRANT = {
  id: VOID_GATE_BONUS_DAMAGE_GRANT_ID,
  ruleBasis: VOID_GATE_RULE_BASIS,
  amountFor(state: GameState, action: BonusDamageAction): number {
    if (action.sourceType === "unit") return 0;
    const here = state.battlefields.some(
      (battlefield) =>
        battlefield.cardEntityId === VOID_GATE_ENTITY_ID &&
        battlefield.units.some((unit) => unit.instanceId === action.targetUnitId),
    );
    return here ? VOID_GATE_BONUS_DAMAGE : 0;
  },
};

/**
 * Register Annie - Fiery and Void Gate. Idempotent: a repeat call (or a second
 * module load) leaves the registries unchanged. The grants are idempotent too
 * (same object), so a re-register is a no-op.
 */
export function registerBatch3BonusDamage(): void {
  if (getCardDefinition(ANNIE_FIERY_ENTITY_ID) === undefined) registerCard(AnnieFiery);
  if (getCardDefinition(VOID_GATE_ENTITY_ID) === undefined) registerBattlefieldCard(VoidGate);
  registerBonusDamageGrant(ANNIE_FIERY_BONUS_DAMAGE_GRANT);
  registerBonusDamageGrant(VOID_GATE_BONUS_DAMAGE_GRANT);
}

registerBatch3BonusDamage();
