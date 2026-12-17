/**
 * Time Warp (ogn-122-298) — Spell, Mind, 10 Energy + 4 Mind Power.
 *
 * Printed text (cards-20260909 snapshot):
 *   "Take a turn after this one. Banish this."
 *
 * 734–738 (Additional Turns): resolution inserts an Additional Turn owned by the
 * so the controller takes it after the current turn. The Additional Turn is a
 * complete turn: Awaken, Beginning, Channel, Draw, Main, Ending (315–317).
 * The queue itself lives in additional-turns.ts.
 *
 * 428.1 / 359.3.d: "Banish this" is the resolution destination. Setting
 * `resolveDestination: "banishment"` on the resolving ChainItem sends the card to
 * its owner's Banishment at the ordinary 359.3.d step (timing.ts placeResolvedCard),
 * the same path Flow uses for 829.1.b.1.
 *
 * 426.1: a countered Time Warp never reaches `resolve`, so it inserts no turn,
 * is not banished, and goes to Trash.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { enqueueAdditionalTurn } from "./additional-turns.js";

export const TIME_WARP_ENTITY_ID = "Time Warp::Spell";

export const TimeWarp: CardDefinition = {
  entityId: TIME_WARP_ENTITY_ID,
  name: "Time Warp",
  cardType: "Spell",
  // Printed card has neither [Action] nor [Reaction] → default timing (310.1.a).
  timing: ["default"],
  cost: { energy: 10, powerAmount: 4, powerDomain: "Mind" },
  targets: [],
  requires: ["additional-turn", "banish"],
  // M6a P2 — KNOWN SHARED GAP, NOT FIXED here (no timing/triggers change in this batch):
  // timing.ts::placeResolvedCard pushes a resolved Chain card straight into Banishment WITHOUT
  // recording a `banishEvents` entry (effects.ts:437/700 are the paths that do), so any
  // "when this/a card is banished" trigger would not observe a Chain→Banishment move. Time Warp has
  // no banished-trigger ability of its own, so its behaviour is not wrong today, which is why this is a
  // comment and NOT a supportNote (a note would mark Time Warp partial in coverage/census, overstating it).
  // Flow (829.1.b.1) shares the same path and the same gap.
  supportNotes: [],
  ruleBasis:
    "core-20261009: ogn-122-298; 'Take a turn after this one. Banish this.' — " +
    "734–738 (Additional Turn queue, insertion after the current turn, multiples " +
    "in generation order), 315–317 (complete turn), 428.1 / 359.3.d (banish on " +
    "resolution), 426.1 (countered: no insertion).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    // 738: the turn belongs to the controller of the resolving item, not the card's owner.
    enqueueAdditionalTurn(state, item.controllerId);
    // 428.1 / 359.3.d: the resolving card is banished, not put in Trash.
    item.resolveDestination = "banishment";
    ctx.log(`Time Warp: player ${item.controllerId} takes a turn after this one (734–738); Time Warp is banished (428.1)`);
  },
};

/** Idempotent global registration. */
export function registerTimeWarpAll(): void {
  if (hasCardDefinition(TimeWarp.entityId)) return;
  registerCard(TimeWarp);
}
