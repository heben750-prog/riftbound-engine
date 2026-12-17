/**
 * R85 — Whirlwind (ogn-187-298): "Starting with the next player, each player
 * may return a unit to its owner's hand." 4 Energy + 1 Chaos Power, a plain
 * Spell (no [Action]/[Reaction]; default timing). First consumer of the
 * per-player sequential choice (sequential-choice.ts). 1v1 only.
 *
 * Pause protocol identical to Lunar Boon / Angler Wyrm: the resolve opens
 * `pendingSequentialChoice` and throws DiscardPauseSignal; the answers resume
 * through `resolveNewestFinalized`, and `sequentialChoiceAnswered` makes the
 * resumed pass a no-op. Nobody can choose => the instruction is skipped.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { DiscardPauseSignal } from "./discard.js";
import { beginSequentialChoice } from "./sequential-choice.js";

export const WHIRLWIND_ENTITY_ID = "Whirlwind::Spell";

export const Whirlwind: CardDefinition = {
  entityId: WHIRLWIND_ENTITY_ID,
  name: "Whirlwind",
  cardType: "Spell",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Chaos" },
  targets: [],
  requires: ["return-to-hand"],
  supportNotes: [], // 1v1 only: 3-4 players throws UnsupportedRule (sequential-choice.ts)
  ruleBasis:
    "ogn-187-298; 'Starting with the next player, each player may return a unit to its " +
    "owner's hand.' - Turn Order (next player first), 107.6.f (owner's hand). The unit " +
    "is chosen at resolution (not a target); a unit already returned is off the Board, " +
    "so it cannot be picked again.",
  resolve: (ctx: ResolveContext) => {
    const item = ctx.item;
    if (item.sequentialChoiceAnswered === true) {
      ctx.log("Whirlwind: sequential choices answered");
      return;
    }
    if (beginSequentialChoice(ctx.state, item.chainItemId, item.controllerId)) {
      ctx.log("Whirlwind: the next player may return a unit, then the controller");
      throw new DiscardPauseSignal();
    }
    ctx.log("Whirlwind: no unit on the Board; instruction skipped");
  },
};

export function registerWhirlwind(): void {
  if (!hasCardDefinition(WHIRLWIND_ENTITY_ID)) registerCard(Whirlwind);
}
