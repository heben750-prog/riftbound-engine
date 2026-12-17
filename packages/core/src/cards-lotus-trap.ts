/**
 * Lotus L5 — Lotus Trap (unl-013-219, Uncommon Spell, Fury).
 *
 *   "[Hidden] (Hide now for [A] to react with later for [0].)
 *    [Reaction] (Play any time, even before spells and abilities resolve.)
 *    Choose a unit. Double all damage that would be dealt to it this turn."
 *   Cost: 2 Energy (no Power attribute in the pinned snapshot).
 *
 * Effect = one `double` DamageModifier on the chosen Unit (damage-modifiers.ts, L1).
 * Everything else is already in L2–L4:
 *  - non-combat Deals read the ledger in `dealDamage` (2^n for n modifiers, L2);
 *  - Prevent + Double on one Deal is ordered by the damaged Unit's controller (L3);
 *  - combat damage doubles the RAW assigned amount once (467.2.c.5, L4);
 *  - the modifier expires in the Ending Phase (317.2.c) and is dropped when the target
 *    leaves the Board (damage-modifiers.ts lifetime rules).
 * Two Lotus Traps on one Unit record two modifiers → x4.
 *
 * M2 (Completion Pass, Lane B): the printed [Hidden] mode IS implemented — Lotus
 * Trap is in `HIDDEN_SPELL_MODE_ENTITY_IDS` (hidden.ts), so [A] hides it into the
 * real Facedown Zone (107.3.a) and, beginning the next turn, it is played from
 * facedown for [0] (811.1.b) onto the Chain; "choose a unit" is chosen at that
 * play (355.8 / 355.9), never at Hide. Played from hand it stays a [Reaction] at
 * its full printed cost.
 */
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { addDamageModifier } from "./damage-modifiers.js";
import { findBoardCard } from "./gear.js";
import { isUnitInstance } from "./unit-type.js";

export const LOTUS_TRAP_ENTITY_ID = "Lotus Trap::Spell";

/**
 * RETIRED (M2, Completion Pass Lane B): the printed [Hidden] mode is now
 * implemented, so nothing is recorded in `supportNotes` (which is `[]`). This
 * constant is still exported from `index.ts`, but its value deliberately does
 * NOT read as a support note — a support note is a live gap description, and
 * consumers that count or render `supportNotes` must never pick this up by
 * mistake. It is a historical marker only; it is not referenced by the
 * CardDefinition below, so it is not a definitionHash input.
 */
export const LOTUS_TRAP_SUPPORT_NOTE =
  "RETIRED (M2) — NOT A SUPPORT NOTE: the printed [Hidden] mode (hide for [A], react later for [0]) is implemented through the Hidden Spell allow-list; this card records no supportNotes";

/** "a unit" (355.9.a.1): any Unit on the Board that is not a facedown hidden card. */
const anyUnit: TargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => {
    const unit = findBoardCard(state, instanceId);
    return unit !== undefined && isUnitInstance(unit) && !unit.hidden;
  },
};

export const LotusTrap: CardDefinition = {
  entityId: LOTUS_TRAP_ENTITY_ID,
  name: "Lotus Trap",
  cardType: "Spell",
  // [Reaction] → Closed-State timing (159.2.b).
  timing: ["reaction"],
  // Pinned snapshot: 2 Energy, power null (Fury domain).
  cost: { energy: 2, powerAmount: 0, powerDomain: "Fury" },
  targets: [anyUnit],
  requires: ["reaction", "targeting", "damage", "turn-expiration", "hidden"],
  // M2: the printed [Hidden] mode is implemented (hidden.ts allow-list); every
  // clause of the card now has a real path.
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-013-219; 'Choose a unit. Double all damage that would be dealt to it this turn.' — " +
    "159.2.b (Reaction), 355.9.a.1 (Board unit), 317.2.c (this turn expires in the Ending Phase), " +
    "467.2.c.5 (combat damage doubled once, after assignment), 359.3.e.5 (target left the Board: Ignored); " +
    "[Hidden] 811.1.a-b / 107.3.a: facedown mode implemented (hidden.ts allow-list; target chosen at the play, 355.8/355.9).",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds?.[0];
    const unit = targetId === undefined ? undefined : findBoardCard(ctx.state, targetId);
    // 359.3.e.5: the object must still be a Board Unit; otherwise nothing is recorded.
    if (targetId === undefined || unit === undefined || !isUnitInstance(unit)) {
      ctx.log("Lotus Trap: target is no longer a unit on the Board — Ignored (359.3.e.5)");
      return;
    }
    const modifier = addDamageModifier(ctx.state, {
      targetInstanceId: targetId,
      kind: "double",
      sourceEntityId: ctx.item.entityId,
    });
    ctx.log(`Lotus Trap: all damage dealt to ${targetId} is doubled this turn (${modifier.id}, 317.2.c)`);
  },
};

let registered = false;

/** Register Lotus Trap. Idempotent; called from cards-real.ts. */
export function registerLotusTrapCard(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(LotusTrap.entityId)) registerCard(LotusTrap);
}
