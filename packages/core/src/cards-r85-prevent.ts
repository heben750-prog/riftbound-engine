/**
 * Round 85 · Unyielding Spirit — [Reaction] "Prevent all spell and ability
 * damage this turn." (printing `ogn-145-298`, entity `Unyielding Spirit::Spell`).
 *
 *  - 438.1     Prevent = reducing the Damage a set of game objects would take.
 *  - 438.1.b   The Prevent statement defines the amount, the damage source it
 *              affects, and the timespan.
 *  - 438.1.b.1.b  X may be "All", which specifies an infinite amount of damage.
 *  - 438.3.c   If the Prevent Value is "All" it remains "All" (never depleted).
 *  - 159.2.b   [Reaction] timing.
 *
 * Implementation (no game-rule mutation beyond `state.preventions`):
 *  - one persistent ledger record, `targetUnitIds: "any"` (the card protects
 *    every Unit — it targets nothing), `duration: "untilEndOfTurn"`,
 *    `sourceTypes: ["spell", "ability"]`, `unlimited: true`.
 *  - `unlimited` models "All" explicitly; `amount` stays a finite audit value
 *    (0 is the frozen-Prevent-Value analogue: 438.4 means prevented-all damage
 *    is never dealt) and is never used as fake infinity.
 *  - `createdTurn` / `expiresAfterTurn` stamp the current turn, so the record
 *    expires in the Ending Phase cleanup exactly like "this turn".
 *
 * The module does not self-register: `registerR85PreventCards()` is the
 * explicit entry point (called by `src/index.ts`).
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { addDamagePrevention } from "./prevent-damage.js";

export const UNYIELDING_SPIRIT_ENTITY_ID = "Unyielding Spirit::Spell";

/**
 * Unyielding Spirit — 1 Energy + 1 Body Power, [Reaction].
 *
 * No target (`targets: []`, 355.1): the effect applies to all damage from
 * spells and abilities for the rest of the turn, so an empty Board does not
 * stop the card from being played.
 */
export const UnyieldingSpirit: CardDefinition = {
  entityId: UNYIELDING_SPIRIT_ENTITY_ID,
  name: "Unyielding Spirit",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 1, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  requires: ["reaction", "prevent-damage", "power-payment"],
  supportNotes: [],
  ruleBasis: "ogn-145-298; rules 159.2.b, 355.1, 438.1, 438.1.b, 438.1.b.1.b, 438.3.c, 438.4",
  resolve: (ctx) => {
    const { state, item } = ctx;
    addDamagePrevention(state, {
      id: `unyielding-spirit:${item.chainItemId}`,
      // 438.1.b.1.b: X = "All". `unlimited` carries that meaning; the finite
      // amount is the audit baseline the ledger prints, never an absorption cap.
      amount: 0,
      unlimited: true,
      sourceTypes: ["spell", "ability"],
      duration: "untilEndOfTurn",
      targetUnitIds: "any",
      source: "Unyielding Spirit",
      createdTurn: state.turnCount,
      expiresAfterTurn: state.turnCount,
    });
    ctx.log(
      "Unyielding Spirit: all spell and ability damage prevented this turn " +
        "(438.1.b.1.b, 438.3.c)",
    );
  },
};

const R85_PREVENT_CARDS: readonly CardDefinition[] = [UnyieldingSpirit];

/** Register the Round 85 prevention batch. Idempotent. */
export function registerR85PreventCards(): void {
  for (const def of R85_PREVENT_CARDS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
}
