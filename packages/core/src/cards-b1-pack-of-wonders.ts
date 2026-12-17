/**
 * CARDS-B1 — Pack of Wonders (ogn-181-298, Gear, Chaos, 2 Energy).
 * Printed text (cards-20261031.json, rich text verbatim):
 *   ":rb_exhaust:: Return another friendly gear, unit, or [Hidden] card to its owner's hand."
 * (plain text: "[Exhaust]: Return another friendly gear, unit, or [Hidden] card to its owner's hand.")
 *
 * Mechanism: one activated ability (203 / 377) with ONE target group that is composable:
 * `kind: ["gear", "unit", "hidden"]` (activated.ts::ActivatedTargetGroup) — one choice drawn from the
 * union of the three pools, scope "friendly", location "board", `excludeSource` for "another".
 * Enumeration, validation and apply all read `actions.ts::activatedTargetCandidates`, so the three
 * sets cannot disagree.
 *
 * Rule basis:
 *  - 143.3 / 416.2: the printed [Exhaust] cost exhausts THIS Gear, paid on activation, before the effect (203.1).
 *  - 355.9 / 403.2 / 403.3: one friendly target; "another" excludes the source; no legal target = not activatable.
 *  - 355.9.a.3 / 811.5.a: a facedown card is not a Unit, so the "unit" pool never contains it; the
 *    "hidden" pool does, and only the chooser's own facedown cards are offered (129.4 / 107.3.c).
 *  - 107.6.f / 056.2: the card returns to its OWNER's hand, whichever player controls it.
 *  - 422.4: a facedown card reveals when it changes zones; the move clears `hidden` (effects.ts::moveCardToZone).
 *
 * Hidden-information boundary: the resolve log records only the instanceId of the card moved, never its
 * front face (entityId / cardType), so a facedown card's identity is not written into the shared log.
 * The Hand is the owner's private zone, so the identity is visible to the owner only after the move.
 *
 * Registered by `registerPackOfWonders()` (idempotent), wired from cards-real.ts.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { ActivatedAbilitySpec } from "./activated.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { moveCardToZone } from "./effects.js";
import type { CardInstance, GameState } from "./types.js";

export const PACK_OF_WONDERS_ENTITY_ID = "Pack of Wonders::Gear";

export const PackOfWonders: CardDefinition = {
  entityId: PACK_OF_WONDERS_ENTITY_ID,
  name: "Pack of Wonders",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  // No [Equip] on Pack of Wonders: `equippable: false` keeps it out of the Equip enumeration (Zhonya precedent).
  gear: { mightBonus: 0, equipCost: { energy: 0, powerAmount: 0, powerDomain: "Chaos" }, equippable: false },
  targets: [],
  requires: ["gear", "exhaust", "activated-ability", "return-to-hand", "hidden"],
  ruleBasis:
    "core-20261009: ogn-181-298 '[Exhaust]: Return another friendly gear, unit, or [Hidden] card to its owner's hand.' — " +
    "203 / 203.1 (cost before effect), 143.3 / 416.2 (Exhaust cost), 355.9 / 403.2 / 403.3 (friendly target, another = not the source), " +
    "355.9.a.3 / 811.5.a (a facedown card is not a Unit), 129.4 / 107.3.c (chooser's own facedown card only), " +
    "107.6.f / 056.2 (owner's hand), 422.4 (reveal on zone change).",
  resolve: () => {
    // Gear never resolves as a Chain item without its activated ability (the ability carries the resolve).
    throw new Error("Pack of Wonders::Gear has no chain-resolve path (its activated ability carries the effect)");
  },
};

/**
 * The board card with this instanceId, in any Board container (Base, Battlefield units, the Facedown
 * Zone, Deploy Gear). Hand, trash and deck cards are not Board cards and are never returned here.
 */
function findPackBoardCard(state: GameState, instanceId: string): CardInstance | undefined {
  for (const player of state.players) {
    const inBase = player.base.find((c) => c.instanceId === instanceId);
    if (inBase) return inBase;
  }
  for (const bf of state.battlefields) {
    const card =
      bf.units.find((c) => c.instanceId === instanceId) ??
      bf.facedownCards?.find((c) => c.instanceId === instanceId) ??
      bf.deployGears?.find((c) => c.instanceId === instanceId);
    if (card) return card;
  }
  return undefined;
}

/**
 * Return each still-legal chosen card to its owner's hand (403.2: a target that left the Board is skipped).
 * The log names the instanceId only, never a facedown card's front face (see the module header).
 */
function returnChosenToHand(ctx: { state: GameState; targetInstanceIds?: string[]; log: (m: string) => void }): void {
  const ids = ctx.targetInstanceIds ?? [];
  let returned = 0;
  for (const id of ids) {
    const card = findPackBoardCard(ctx.state, id);
    if (card === undefined) {
      ctx.log(`Pack of Wonders: target ${id} left the board — skipped (403.2)`);
      continue;
    }
    moveCardToZone(ctx.state, card, "hand");
    returned += 1;
  }
  ctx.log(`Pack of Wonders: returned ${returned} of ${ids.length} chosen card(s) to owner's hand (107.6.f)`);
}

/** `[Exhaust]: Return another friendly gear, unit, or [Hidden] card to its owner's hand.` */
function packReturnAbility(): ActivatedAbilitySpec {
  return {
    costExhaust: true,
    targets: [{
      kind: ["gear", "unit", "hidden"],
      scope: "friendly",
      location: "board",
      excludeSource: true,
    }],
    effectText: ":rb_exhaust:: Return another friendly gear, unit, or [Hidden] card to its owner's hand.",
    resolve: (ctx) => returnChosenToHand(ctx),
  };
}

let registered = false;

/** Register Pack of Wonders with its printed activated ability. Idempotent. */
export function registerPackOfWonders(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(PackOfWonders.entityId)) registerCard(PackOfWonders);
  if (activatedAbilitiesOf(PACK_OF_WONDERS_ENTITY_ID).length === 0) {
    registerActivatedAbilities(PACK_OF_WONDERS_ENTITY_ID, [packReturnAbility()]);
  }
}
