/**
 * P1b-1 — three clauses that were BLOCKED in the clause matrix (MISSING_PRIMITIVE):
 *
 *  - Guerilla Warfare#2 (ogn-264-298, Epic Signature Spell, Mind + Chaos):
 *    "You can hide cards ignoring costs this turn." — the controller's Hide
 *    actions this turn skip their [A] Hidden cost (163.2.b). Read by
 *    hidden.ts::hideCostIgnoredFor; state.hideIgnoreCostsThisTurn, cleared at end of turn.
 *    Only the [A] is waived: every other Hide condition still applies (811.1.b).
 *  - Heisho, Shell of the World#1 (ven-158-166, Uncommon Battlefield):
 *    "Players ignore [Deflect] while paying for spells and abilities choosing
 *    something here." — deflect.ts::deflectIgnoredFor, per target location.
 *  - Stand United#2 (ogn-053-298, Common Action Spell, Calm):
 *    "Buffs give an additional +1 [M] to friendly units this turn." —
 *    effects.ts::buffExtraMightThisTurn (Layer 4 arithmetic), turn-scoped record
 *    PlayerState.buffsGiveExtraMightThisTurn, read live.
 *
 * Guerilla#1 ("Return up to two cards with [Hidden] from your trash to your
 * hand") and Stand United#1 ("Buff a friendly unit") are implemented in the same
 * definitions, because a printed card cannot be registered with a partial text.
 *
 * Heisho). Rule evidence: 163.2.b, 811.1.b, 355.9 / 355.13, 143.2.c, 479.4,
 * 317.2.c, 809.1.c, 170.8 / 652.2.c.
 *
 * Registration entry: `registerP1bBatch1Definitions()`, called from cards-real.ts.
 */
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import { getCardDefinition, hasCardDefinition, registerBattlefieldCard, registerCard } from "./carddefs.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { moveCardToZone } from "./effects.js";
import { findBoardCard } from "./gear.js";
import { buffUnit } from "./buffs.js";
import { hasHiddenKeyword } from "./hidden.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

export const GUERILLA_WARFARE_ENTITY_ID = "Guerilla Warfare::Spell";
export const STAND_UNITED_ENTITY_ID = "Stand United::Spell";
export const HEISHO_ENTITY_ID = "Heisho Shell of the World::Battlefield";

/**
 * Exact PARTIAL notes (free text, NOT vocabulary tokens). Registration tests exempt exactly these
 * strings for exactly these two entities — no other free text passes the vocabulary check.
 */
export const GUERILLA_WARFARE_SUPPORT_NOTE =
  "PARTIAL: Hide-ignoring-cost waiver is granted, but Hidden Gear has no Facedown Zone path (107.3.a): the waiver reaches Hidden Units and the numbered Hidden Spell allow-list only; every other Hidden card is still refused (P1b-1, M2)";
/**
 * RETIRED (M2, Completion Pass Lane B): Stand United's printed [Hidden] mode is
 * implemented, so this string is no longer recorded in `supportNotes`. Kept
 * exported only because tests import it by name.
 */
export const STAND_UNITED_SUPPORT_NOTE =
  "RETIRED (M2): printed [Hidden] mode is implemented via the Hidden Spell allow-list; kept only as a historical record";

// ─── Shared target specs ────────────────────────────────────

/** A Board Unit controlled by the spell's controller (Base or Battlefield). */
function friendlyBoardUnitOf(state: GameState, instanceId: string, controllerId: PlayerId): CardInstance | undefined {
  const card = findBoardCard(state, instanceId);
  if (!card || !isUnitInstance(card) || card.controllerId !== controllerId) return undefined;
  return card;
}

/** A card with [Hidden] in the spell controller's own trash (108.2). */
function ownTrashHiddenCard(state: GameState, instanceId: string, controllerId: PlayerId): CardInstance | undefined {
  return state.players[controllerId].trash.find(
    (c) => c.instanceId === instanceId && hasHiddenKeyword(c),
  );
}

/** Printed "up to two cards with [Hidden] from your trash" (355.13: countMin 0). */
const upToTwoHiddenFromOwnTrash: TargetSpec = {
  description: "up to two cards with [Hidden] in your trash",
  countMin: 0,
  countMax: 2,
  sourceZones: ["trash"],
  isValid: (state, instanceId, _chosen, controllerId) =>
    ownTrashHiddenCard(state, instanceId, controllerId) !== undefined,
};

/** "a friendly unit" (355.9.a): Board Unit controlled by the spell's controller. */
const friendlyBoardUnit: TargetSpec = {
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) =>
    friendlyBoardUnitOf(state, instanceId, controllerId) !== undefined,
};

// ─── Guerilla Warfare ───────────────────────────────────────

/**
 * Guerilla Warfare — ogn-264-298. Printed cost 2 Energy + 1 Power (Mind, Chaos).
 * Clause #1: return up to two [Hidden] cards from your trash to your hand (355.13).
 * Clause #2: a turn-scoped waiver of the [A] Hidden cost (163.2.b).
 * The waiver is written only after the resolution, so a fizzled spell leaves no record.
 */
export const GuerillaWarfare: CardDefinition = {
  entityId: GUERILLA_WARFARE_ENTITY_ID,
  name: "Guerilla Warfare",
  cardType: "Spell",
  cost: { energy: 2, powerAmount: 1, powerDomain: "Mind", powerDomains: ["Mind", "Chaos"] },
  targets: [upToTwoHiddenFromOwnTrash],
  requires: ["targeting", "power-payment", "default-timing", "hidden", "return-to-hand"],
  supportNotes: [],
  ruleBasis:
    "ogn-264-298; 'Return up to two cards with [Hidden] from your trash to your hand. You can hide " +
    "cards ignoring costs this turn.' — 355.13 (up to two), 108.2 (your trash), 811.1.b (Hide), " +
    "163.2.b ([A] waived only), 317.2.c (turn-scoped record), 107.3.a (Facedown Zone).",
  resolve: (ctx: ResolveContext) => {
    const controllerId = ctx.item.controllerId;
    for (const tid of ctx.item.targetInstanceIds) {
      const card = ownTrashHiddenCard(ctx.state, tid, controllerId);
      if (!card) {
        ctx.log(`Guerilla Warfare: ${tid} is no longer a [Hidden] card in trash — skipped (355.9)`);
        continue;
      }
      moveCardToZone(ctx.state, card, "hand");
      ctx.log(`Guerilla Warfare: returned ${tid} from trash to hand`);
    }
    ctx.state.hideIgnoreCostsThisTurn = { ...ctx.state.hideIgnoreCostsThisTurn, [controllerId]: true };
    ctx.log(`Guerilla Warfare: player ${controllerId} may hide ignoring the [A] cost this turn (163.2.b)`);
  },
};

// ─── Stand United ───────────────────────────────────────────

/**
 * Stand United — ogn-053-298. Printed cost 3 Energy (no Power attribute).
 * Clause #1: buff a friendly unit (427.1.b, no stacking).
 * Clause #2: buffs give an additional +1 [M] to friendly units this turn; the
 * bonus is read live by effects.ts::buffExtraMightThisTurn.
 */
export const StandUnited: CardDefinition = {
  entityId: STAND_UNITED_ENTITY_ID,
  name: "Stand United",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 3, powerAmount: 0, powerDomain: "Calm" },
  targets: [friendlyBoardUnit],
  requires: ["targeting", "buff", "buff-resource", "continuous-effect", "showdown-timing", "hidden"],
  // M2: the printed [Hidden] mode is implemented (hidden.ts allow-list); the
  // "a friendly unit" target is chosen at the play from facedown (355.8/355.9).
  supportNotes: [],
  ruleBasis:
    "OGN-053/298 official face: [Action] (159.2.a / 347.1). 'Buff a friendly unit. Buffs give an additional +1 [M] to friendly units this turn.' — " +
    "427.1.b / 427.1.b.1 (buff, no stacking), 143.2.c (Might), 479.4 (Arithmetic layer), 317.2.c (this turn). " +
    "core-20261009: printed [Hidden] (hide for [A], react later) implemented for this Spell (107.3.a-d, 811.1.b-c, 811.6, 422.4; hidden.ts allow-list).",
  resolve: (ctx: ResolveContext) => {
    const controllerId = ctx.item.controllerId;
    const [targetId] = ctx.item.targetInstanceIds;
    if (targetId !== undefined && friendlyBoardUnitOf(ctx.state, targetId, controllerId) !== undefined) {
      const gained = buffUnit(ctx.state, targetId, appliedByItem(ctx.item));
      ctx.log(`Stand United: ${targetId} ${gained ? "gained a buff" : "already had a buff"} (427.1.b)`);
    }
    const player = ctx.state.players[controllerId];
    const previous = player.buffsGiveExtraMightThisTurn;
    player.buffsGiveExtraMightThisTurn = previous === undefined ? true : Number(previous) + 1;
    ctx.log(`Stand United: buffs give +1 extra [M] to player ${controllerId}'s units this turn (479.4)`);
  },
};

// ─── Heisho, Shell of the World ─────────────────────────────

/**
 * Heisho, Shell of the World — ven-158-166. A Battlefield is never a Chain item
 * or a Board CardInstance; its effect is the location-scoped Deflect exemption in
 * deflect.ts (DEFLECT_IGNORING_BATTLEFIELD_ENTITY_IDS), read live at every tax.
 */
export const Heisho: CardDefinition = {
  entityId: HEISHO_ENTITY_ID,
  name: "Heisho, Shell of the World",
  cardType: "Battlefield",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Colorless" },
  targets: [],
  requires: ["deflect", "continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "ven-158-166 (cards-20260909 / official-gallery-20261031); 'Players ignore [Deflect] while paying for " +
    "spells and abilities choosing something here.' — 809.1.c (Deflect tax), 170.8 (Battlefield as a " +
    "passive source), 652.2.c (ceases when the Battlefield is removed).",
  resolve: () => {},
};

const P1B_BATCH1: readonly CardDefinition[] = [GuerillaWarfare, StandUnited];

/** Register the three P1b-1 definitions exactly once. Idempotent. */
export function registerP1bBatch1Definitions(): void {
  for (const def of P1B_BATCH1) {
    if (hasCardDefinition(def.entityId)) continue;
    registerCard(def);
  }
  if (getCardDefinition(HEISHO_ENTITY_ID) === undefined) registerBattlefieldCard(Heisho);
}
