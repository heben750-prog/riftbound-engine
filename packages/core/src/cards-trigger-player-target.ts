/**
 * Trigger player target (355.7) — Bewitching Spirit (unl-121-219) is the first
 * card on the player-target trigger shape (one "choose a player" group).
 *
 *   - Bewitching Spirit — "When you play me, choose a player. They discard 1."
 *     Condition = `played` (383.4.a / 383.4.a.2). Choice = one Player, made
 *     while PLAYING the ability (403.2). The chosen player is named by a
 *     `player:<n>` id (target-selection.ts), never a CardInstance.
 *     The chosen player discards 1 through the Discard pause (423.1.a): they,
 *     not the controller, choose the card from their own hand. An empty hand
 *     negates the discard (423.4) and does not crash.
 *
 * The chosen player travels `finalizeTrigger.targetInstanceIds` →
 * `ChainItem.targetInstanceIds` (`player:<n>`). No GameState field is added.
 */
import type { CardDefinition, ResolveContext, TriggerTargetSpec } from "./carddefs.js";
import { getCardDefinition, registerCard } from "./carddefs.js";
import { beginDiscard, DiscardPauseSignal } from "./discard.js";
import { parsePlayerTarget } from "./target-selection.js";

export const BEWITCHING_SPIRIT_ENTITY_ID = "Bewitching Spirit::Unit";

/** "choose a player": exactly one player, any player (both are legal). */
const CHOOSE_A_PLAYER: TriggerTargetSpec = {
  targetKind: "player",
  description: "choose a player",
  countMin: 1,
  countMax: 1,
  isValid: (state, target) => parsePlayerTarget(target, state.players.length) !== undefined,
};

/**
 * Bewitching Spirit — unl-121-219 (Unleashed #121, Common, Unit, Chaos).
 * Printed: 3 Energy, Might 2, no Power.
 * "When you play me, choose a player. They discard 1."
 */
export const BewitchingSpirit: CardDefinition = {
  entityId: BEWITCHING_SPIRIT_ENTITY_ID,
  name: "Bewitching Spirit",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "" },
  targets: [],
  requires: ["triggered-ability", "discard"],
  supportNotes: [],
  ruleBasis:
    "unl-121-219; 'When you play me, choose a player. They discard 1.' — rules " +
    "383.4.a/383.4.a.2 (played), 403.2 (player chosen while playing), 355.7 " +
    "(player is a target kind, not a Game Object), 423.1/423.1.a (the discarding " +
    "player chooses from their own hand), 423.4 (empty hand negates the discard).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [CHOOSE_A_PLAYER],
      ruleBasis:
        "unl-121-219 — 'When you play me, choose a player. They discard 1.' " +
        "(383.4.a/383.4.a.2, 355.7, 403.2, 423.1.a, 423.4)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        // 403.2: finalizeTrigger rejects a missing or illegal player, so an
        // unparseable id here is an engine bug — fail loud, never guess.
        const chosen = parsePlayerTarget(item.targetInstanceIds[0] ?? "", state.players.length);
        if (chosen === undefined) {
          throw new Error(`Bewitching Spirit: no chosen player on the chain item (rule 355.7)`);
        }
        if (item.discardAnswered !== true) {
          // 423.1.a: the CHOSEN player discards, so the pause names them.
          if (beginDiscard(state, item.chainItemId, chosen.playerId, 1)) {
            ctx.log(`Bewitching Spirit: player ${chosen.playerId} must discard 1 (423.1.a)`);
            throw new DiscardPauseSignal();
          }
          ctx.log(`Bewitching Spirit: player ${chosen.playerId} has no card in hand — discard negated (423.4)`);
        }
      },
    },
  ],
};

/**
 * Register Bewitching Spirit (idempotent; module side effect, like every other
 * cards-*.ts batch). A playable Unit → GLOBAL registry.
 */
export function registerTriggerPlayerTargetUnits(): void {
  if (getCardDefinition(BEWITCHING_SPIRIT_ENTITY_ID) === undefined) {
    registerCard(BewitchingSpirit);
  }
}

registerTriggerPlayerTargetUnits();
