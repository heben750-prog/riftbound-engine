/**
 * Round 49 WP-B — real Banish consumer and the "if ≤ 3 Might, banish it;
 * otherwise return it to its owner's hand" branch.
 *
 *   Wind and Ghosts — ven-106-166 (Vendetta #106, Uncommon, Chaos).
 *   Printed text (cards-20260909.json, verbatim):
 *     "[Action] (Play on your turn or in showdowns.) Choose a unit at a
 *      battlefield. If it has 3 [Might] or less, banish it. Otherwise, return
 *      it to its owner's hand."
 *   Data: 3 Energy + 1 Chaos Power; type Spell; domain ["Chaos"].
 *
 * RULE BASIS
 *  - 159.2.a          [Action]: playable on the controller's turn and in
 *                     showdowns (the printed timing keyword).
 *  - 355.9            "a unit at a battlefield" — any player's Board Unit at a
 *                     Battlefield. The Champion Zone is a Non-Board zone
 *                     (108.3), so a card sitting there is never a legal target.
 *  - 143.2.c          The 3-Might threshold is read against the CURRENT value
 *                     (printed Might + modifiers + Gear bonuses), not a stored
 *                     base value.
 *  - 359.3.e.2/.4/.5  The restriction is re-checked at resolution: a target
 *                     that left the Battlefield is mistargeted and the whole
 *                     instruction is ignored; a target that is no longer ≤ 3
 *                     Might takes the "Otherwise" branch, which is exactly the
 *                     printed exclusive-arms wording.
 *  - 428.1 / 428.2    Banish = place the card directly into Banishment from its
 *                     origin; it is neither a Kill nor a Discard. The zone move
 *                     (owner routing 108.6.a/b, new-object reset 124.1/124.2,
 *                     Attached-Gear detach 436.4.b) is the single primitive
 *                     `effects.ts::moveCardToZone`.
 *  - 056.2 / 107.6.f  The "Otherwise" arm returns the card to its OWNER's hand.
 *
 * WHAT THIS CARD OWNS
 *  - the target restriction (unit at a Battlefield);
 *  - the 3-Might exclusive branch at resolution;
 *  - routing each arm through the shared zone-move primitive — it never writes
 *    `zone` fields or pushes to a hand/banishment array itself.
 *
 * WHAT IT DOES NOT OWN: the Banish action's trigger/replacement surface
 * ("when you banish"/"if it would go to trash, banish instead"). Those are
 * separate mechanism extensions and are NOT claimed by this definition.
 */
import type { CardDefinition, TargetSpec } from "./carddefs.js";
import { registerCard, hasCardDefinition } from "./carddefs.js";
import { effectiveMight, findUnit, moveCardToZone } from "./effects.js";
import type { GameState } from "./types.js";

export const WIND_AND_GHOSTS_ENTITY_ID = "Wind and Ghosts::Spell";

/** 355.9: a Unit that is currently at a Battlefield (either controller). */
function isUnitAtBattlefield(state: GameState, instanceId: string): boolean {
  const unit = findUnit(state, instanceId);
  return !!unit && unit.zone === "battlefield" && unit.battlefieldIndex !== undefined;
}

const unitAtBattlefield: TargetSpec = {
  description: "a unit at a battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => isUnitAtBattlefield(state, instanceId),
};

export const WindAndGhosts: CardDefinition = {
  entityId: WIND_AND_GHOSTS_ENTITY_ID,
  name: "Wind and Ghosts",
  cardType: "Spell",
  timing: ["action"],
  // ven-106-166: 3 Energy + 1 Chaos Power.
  cost: { energy: 3, powerAmount: 1, powerDomain: "Chaos" },
  targets: [unitAtBattlefield],
  requires: ["targeting", "return-to-hand", "power-payment", "banish"],
  supportNotes: [],
  // 1.5: 435.4.b -> 436.4.b — number migrated; the literal below is frozen (feeds semanticStateHash).
  ruleBasis:
    "ven-106-166; '[Action] Choose a unit at a battlefield. If it has 3 Might or " +
    "less, banish it. Otherwise, return it to its owner's hand.' — 159.2.a " +
    "(Action timing), 355.9 (board-unit target), 143.2.c (current Might), " +
    "359.3.e.2/.4/.5 (re-check and mistarget), 428.1/428.2 (Banish is a direct " +
    "zone placement, not a Kill/Discard), 108.6.a/b (owner's Banishment), " +
    "107.6.f/056.2 (owner's hand), 124.1/124.2 (new-object reset), 435.4.b " +
    "(Attached Gear detaches to the last board location).",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    if (targetId === undefined || !isUnitAtBattlefield(state, targetId)) {
      ctx.log(
        "Wind and Ghosts: target mistargeted — banish/return instruction ignored (359.3.e.5)",
      );
      return;
    }
    const unit = findUnit(state, targetId)!;
    const might = effectiveMight(state, unit);
    const ownerId = unit.ownerId;
    // Printed exclusive arms: "If it has 3 [M] or less, banish it. Otherwise,
    // return it to its owner's hand." Both arms are the same 124/436.4.b-safe
    // zone move, only the destination differs.
    if (might <= 3) {
      moveCardToZone(state, unit, "banishment");
      ctx.log(
        `Wind and Ghosts: banished ${targetId} (Might ${might} <= 3) into owner ` +
        `${ownerId}'s Banishment (428.1/428.2)`,
      );
      return;
    }
    moveCardToZone(state, unit, "hand");
    ctx.log(
      `Wind and Ghosts: returned ${targetId} (Might ${might} > 3) to owner ` +
      `${ownerId}'s hand (056.2)`,
    );
  },
};

/** Register Wind and Ghosts (idempotent — safe under repeated module loads). */
export function registerBanishCards(): void {
  if (!hasCardDefinition(WIND_AND_GHOSTS_ENTITY_ID)) {
    registerCard(WindAndGhosts);
  }
}

registerBanishCards();
