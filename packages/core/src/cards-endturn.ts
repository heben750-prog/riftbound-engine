/**
 * Round 44 · WP-B — REAL consumer for the `endOfTurn` trigger event.
 *
 *   Sona Harmonious — ven-sp2-006 (Unit, Calm).
 *     "At the end of your turn, ready up to 4 friendly runes."
 *     Data: 4 Energy + 1 Calm Power, Might 4 (Might lives on the CardInstance).
 *
 * Event wiring: `turn.ts::processEndTurn` pushes `{ kind: "endOfTurn" }` in the
 * Ending Step (317.1) and runs a trigger pass; the engine matches "your" (event
 * player == controller of the source). The extra Condition here (383.2.a.1) is
 * "I am on a Battlefield" — a Sona at Base does not trigger.
 *
 * Batch K — "up to 4" is the controller's count choice, parked in
 * `GameState.pendingEffectCount` (triggers.ts::beginUpToRunes, R47) and answered
 * with `chooseEffectCount`. The Ending Phase stays suspended until the answer
 * (turn.ts::drainEndOfTurnChain / actions.ts::applyEndTurn), then resumes.
 * The older OGN print (ogn-073-298) read "ready 4 ... while I'm at a battlefield";
 * and the pinned ven-sp2-006 text both read "if I'm at a battlefield, ready up to 4".
 */
import type { CardDefinition, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { END_OF_TURN_TRIGGER_WHEN, beginUpToRunes } from "./triggers.js";

export const SONA_HARMONIOUS_ENTITY_ID = "Sona Harmonious::Unit";

const SONA_END_OF_TURN_ABILITY: TriggeredAbilityDefinition = {
  when: END_OF_TURN_TRIGGER_WHEN,
  // 383.2.a.1: "I am on a Battlefield" is part of the Trigger Condition.
  condition: (state, source) =>
    state.battlefields.some((bf) =>
      bf.units.some((u) => u.instanceId === source.instanceId && u.hidden !== true),
    ),
  ruleBasis:
    "ven-sp2-006; 'At the end of your turn, ready up to 4 friendly runes.'; " +
    "317.1 (Ending Step), 383.2.c, 416.1 (Ready)",
  resolve: (ctx) => {
    // 383.3.a: the controller recorded on the ChainItem owns "friendly runes".
    // 388.1.b / 388.2: "up to 4" is the controller's count choice (0..N). Only
    // exhausted runes can be readied (416.1), so the offered maximum is
    // min(4, exhausted runes); with none exhausted there is nothing to choose
    // and no pause (359.3.e). The answer (`chooseEffectCount`) readies that
    // many of the controller's OWN runes (opponent runes are never touched).
    const player = ctx.state.players[ctx.item.controllerId];
    const exhausted = player.runeBoard.filter((r) => r.exhausted).length;
    const max = Math.min(4, exhausted);
    if (max > 0) {
      beginUpToRunes(ctx.state, ctx.item.controllerId, max, SONA_HARMONIOUS_ENTITY_ID);
    }
    ctx.log(
      `Sona Harmonious: end of turn — controller ${ctx.item.controllerId} may ready up to ${max} rune(s)`,
    );
  },
};

export const SonaHarmonious: CardDefinition = {
  entityId: SONA_HARMONIOUS_ENTITY_ID,
  name: "Sona Harmonious",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requires: [],
  supportNotes: [],
  ruleBasis:
    "ven-sp2-006 / ogn-073-298 (errata OGNERRATA-20251027-21); " +
    "'At the end of your turn, if I'm at a battlefield, ready up to 4 friendly runes.'; " +
    "148.2 (Unit), 131.2 (4 Energy + 1 Calm Power), 317.1, 416.1, " +
    "core-20261009:388.1.b / 388.2 (up to N count choice)",
  // A Unit is not a spell: playing it runs no effect of its own.
  resolve: () => {},
  triggeredAbilities: [SONA_END_OF_TURN_ABILITY],
};

export function registerEndTurnCards(): void {
  if (!hasCardDefinition(SonaHarmonious.entityId)) registerCard(SonaHarmonious);
}

registerEndTurnCards();
