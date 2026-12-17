/**
 * Round 15–16 Stream B — printed [Temporary] support and Petricite Monument.
 *
 * [Temporary] (rule 816) is a printed keyword:
 *   "At the start of this permanent's controller's Beginning Phase, before
 *    scoring, kill this." (816.1.b)
 *
 * Round 16 moved the removal to its correct timing. turn.ts now runs
 * `removeTemporaryPermanents` in the Beginning Step (315.2.a), BEFORE the
 * Scoring Step (315.2.b) and BEFORE any trigger pass, as a state action. It
 * selects permanents by the definition flag `temporary: true` and kills them
 * directly — no Chain item, no resolution. A Beginning-Phase TriggeredAbility
 * is deliberately NOT registered for the keyword: keeping both would double
 * kill (and would put the removal after scoring, which 816.1.b forbids).
 */
import type { CardDefinition } from "./carddefs.js";
import { registerCard, hasCardDefinition } from "./carddefs.js";

/**
 * Petricite Monument — Gear (Body, 2 Energy + 0 Power).
 *
 * Printed text:
 *   "[Temporary] (Kill this at the start of its controller's Beginning Phase,
 *    before scoring.) Friendly units have [Deflect]. (Opponents must pay
 *    [rainbow] to choose them with a spell or ability.)"
 *
 * Implemented:
 *  - deflectAura { amount: 1, scope: "friendlyUnits" } — every friendly Unit
 *    (Base and every Battlefield) receives +1 Deflect while Petricite is on the
 *    Board; Petricite itself is a Gear, not a Unit, and never receives it.
 *  - [Temporary] via `temporary: true`. turn.ts removes it in the Beginning
 *    Step before scoring (816.1.b), so the aura is already gone when the
 *    Scoring Step runs.
 *
 * The engine's Gear play path (actions.ts) requires GearDefinitionData for a
 * Gear to be playable. Petricite has no printed Equip ability; the definition
 * supplies a deliberately unaffordable placeholder Equip cost (99 Energy) so
 * the engine never offers an Equip action the card does not have, and marks
 * `equippable: false` (Round 17 Stream B) so it is not mistaken for Equipment
 * by [Weaponmaster] — a 99-Energy placeholder cost must never turn an
 * un-equippable Gear into a candidate that merely looks unaffordable. This is
 * a data-model limitation, not a printed ability.
 */
export const PetriciteMonument: CardDefinition = {
  entityId: "Petricite Monument::Gear",
  name: "Petricite Monument",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Body" },
  temporary: true,
  gear: {
    mightBonus: 0,
    // No printed Equip. Placeholder only to satisfy the Gear play path; 99
    // Energy is unreachable in normal play, so no illegal Equip is offered.
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Body" },
    // Round 17 Stream B: never Equipment — excluded from [Weaponmaster].
    equippable: false,
  },
  deflectAura: { amount: 1, scope: "friendlyUnits" },
  targets: [],
  // Round 16: [Temporary] is no longer a TriggeredAbility on this definition
  // (turn.ts removes it before scoring), so it no longer requires the trigger
  // framework. `temporary-modifier` is retained as the pre-Round-16 vocabulary
  // tag for the printed keyword's effect on the permanent.
  requires: ["temporary-keyword"],
  ruleBasis:
    "Petricite Monument::Gear; 131.2 (2 Energy), 148.2 (Gear), 809.1/809.2 " +
    "(friendly units have [Deflect] — static aura), 816.1.b/816.1.c " +
    "([Temporary]: kill at the start of its controller's Beginning Phase, " +
    "before scoring — state action in turn.ts, not a Chain item).",
  resolve: () => {
    throw new Error(
      "Petricite Monument::Gear has no chain-resolve path (gear; equip is an off-chain action in this subset)",
    );
  },
};

export function registerPetriciteMonument(): void {
  if (!hasCardDefinition(PetriciteMonument.entityId)) {
    registerCard(PetriciteMonument);
  }
}

registerPetriciteMonument();
