/**
 * Gutter Palace — unl-088-219 (Unleashed #88, Epic Gear, Mind, cost 4 Energy).
 *
 * Printed text (cards-20261031.json, unl-088-219, verbatim):
 *   "At the start of your Beginning Phase, if you have exactly 4 cards in hand and
 *    exactly 4 units at battlefields, you win the game.
 *    Discard 1, [Exhaust]: Play a 1 Might Bird unit token with [Deflect]. (Opponents must
 *    pay [Rainbow] to choose it with a spell or ability.)"
 *
 * (1) Win trigger — `when: "beginningPhase"` (315.2.a / 383.2.a, "your" Beginning Phase:
 *     the event's Turn Player must be this Gear's controller). The intervening "if" is
 *     read live from the controller's hand and the Units at battlefields.
 *
 * Scope of "exactly 4 units at battlefields" — DECIDED FROM THE SENTENCE, not from a
 * ruling: the clause sits inside "if you have ..." and shares the "you have" of "exactly 4
 * cards in hand", so it counts the Units the controller has at battlefields. The same
 * construction is used by The Grand Plaza ("if you have 7+ units here", ogn-293-298).
 * This is an interpretation to confirm with the project owner; the opponent's Units are
 * NOT counted. Tokens are Units and are counted (185.1).
 *
 * (2) Win channel — `declareGameWonByEffect` (victory.ts): the existing game-over fields,
 *     the same ones Burn Out (431.3.c.1) and the Cleanup victory task (323.1) set. No new
 *     win state is introduced.
 *
 * (3) Activated ability — "Discard 1, [Exhaust]: Play a 1 Might Bird unit token with
 *     [Deflect]." The discard is a cost (203.1 / 423.1.a, `costDiscardFromHand`, any type),
 *     [Exhaust] is the Gear's own exhaust cost (143.3, `costExhaust`). The token is created
 *     through the existing token seam (`createUnitToken`, 187.7 Bird characteristics,
 *     440.2) at the controller's Base, entering exhausted by the default of 184.1 because
 *     the printed text does not say it enters ready. Opponents pay [Rainbow] to choose it
 *     with a spell or ability; that restriction belongs to the choosing side and is not
 *     modelled here (no printed token-targeting rule in this engine path).
 */
import type { CardDefinition, ResolveContext, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities, type ActivatedAbilitySpec } from "./activated.js";
import { playCreatedUnitToken } from "./actions.js";
import { declareGameWonByEffect } from "./victory.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

export const GUTTER_PALACE_ENTITY_ID = "Gutter Palace::Gear";

/** The win count (printed): exactly this many cards in hand AND exactly this many Units at battlefields. */
export const GUTTER_PALACE_HAND_COUNT = 4;
export const GUTTER_PALACE_UNIT_COUNT = 4;

/** Units the controller has at battlefields (185.1: tokens are Units). */
function unitsControlledAtBattlefields(state: GameState, playerId: PlayerId): number {
  return state.battlefields
    .flatMap((bf) => bf.units)
    .filter((u: CardInstance) => isUnitInstance(u) && !u.hidden && u.controllerId === playerId).length;
}

/** "if you have exactly 4 cards in hand and exactly 4 units at battlefields" (383.2.a.1). */
export function gutterPalaceWinConditionMet(state: GameState, playerId: PlayerId): boolean {
  const player = state.players[playerId];
  if (player === undefined) return false;
  return (
    player.hand.length === GUTTER_PALACE_HAND_COUNT &&
    unitsControlledAtBattlefields(state, playerId) === GUTTER_PALACE_UNIT_COUNT
  );
}

const winTrigger: TriggeredAbilityDefinition = {
  when: "beginningPhase",
  // 315.2.a / 383.2.a: "your" Beginning Phase — the event names the Turn Player.
  condition: (state, source, event) =>
    event?.kind === "beginningPhase" &&
    event.playerId === source.controllerId &&
    gutterPalaceWinConditionMet(state, source.controllerId),
  ruleBasis:
    "core-20261009: unl-088-219; 'At the start of your Beginning Phase, if you have exactly 4 cards in hand " +
    "and exactly 4 units at battlefields, you win the game.' — 315.2.a, 383.2.a / 383.2.a.1 (intervening if), " +
    "193 (Winning), 185.1 (tokens are Units)",
  targets: [],
  resolve: (ctx: ResolveContext) => {
    const controllerId = ctx.item.controllerId;
    // 383.2.a.1 / 359.3.f.3: hand and battlefield counts belong to the
    // fulfilled trigger condition, not to the instruction to win the game.
    declareGameWonByEffect(
      ctx.state,
      controllerId,
      "Gutter Palace: start of Beginning Phase with exactly 4 cards in hand and 4 units at battlefields (unl-088-219)",
    );
    ctx.log(`Gutter Palace: player ${controllerId} wins the game (193)`);
  },
};

export const GutterPalace: CardDefinition = {
  entityId: GUTTER_PALACE_ENTITY_ID,
  name: "Gutter Palace",
  cardType: "Gear",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Mind" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Mind" },
    equippable: false,
  },
  targets: [],
  requires: ["triggered-ability", "token-create", "discard-cost", "win-game"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-088-219; 'At the start of your Beginning Phase, if you have exactly 4 cards in hand and " +
    "exactly 4 units at battlefields, you win the game. Discard 1, [Exhaust]: Play a 1 Might Bird unit token " +
    "with [Deflect].' — 315.2.a / 383.2.a (win trigger), 193 (Winning), 203.1 / 423.1.a (discard cost), " +
    "143.3 (exhaust cost), 187.7 (Bird token), 440.2 / 184.1 (token created at Base, enters exhausted)",
  resolve: () => {},
  triggeredAbilities: [winTrigger],
};

/**
 * Discard 1, [Exhaust]: Play a 1 Might Bird unit token with [Deflect]. The token is created
 * at the activator's Base (createUnitToken, 440.2). The discard is paid before resolution
 * (`costDiscardFromHand`), so the resolver only creates the token.
 */
function gutterPalaceAbilities(): ActivatedAbilitySpec[] {
  return [
    {
      costDiscardFromHand: { count: 1, types: ["Unit", "Gear", "Spell"] },
      costExhaust: true,
      effectText: "Discard 1, exhaust: Play a 1 Might Bird unit token with Deflect.",
      resolve: (ctx) => {
        const token = playCreatedUnitToken(ctx.state, {
          tokenEntityId: "Bird::Unit",
          controllerId: ctx.playerId,
          location: "base",
        });
        ctx.log(`Gutter Palace: played ${token.entityId} ${token.instanceId} to base (187.7)`);
      },
    },
  ];
}

export function registerGutterPalace(): void {
  if (!hasCardDefinition(GutterPalace.entityId)) registerCard(GutterPalace);
  if (activatedAbilitiesOf(GUTTER_PALACE_ENTITY_ID).length === 0) {
    registerActivatedAbilities(GUTTER_PALACE_ENTITY_ID, gutterPalaceAbilities());
  }
}

registerGutterPalace();
