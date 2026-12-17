/**
 *
 * Text: ":rb_exhaust:: [Reaction] — Draw 1. Use only if you've chosen enemy units and/or
 *        gear twice this turn with spells or unit abilities."
 *
 *  #1 ability — `[Exhaust]: [Reaction] — Draw 1.`
 *     - [Exhaust] is a cost (143.3): the Legend must be ready and becomes exhausted.
 *     - [Reaction] is timed by `reactionTimed` (813.1.c.2). It goes on the Chain, so it
 *       can be responded to (it is not an Add ability, 430.2).
 *     - "Use only if ... twice this turn" is a live USE CONDITION (`extraUseCondition`),
 *       read from the controller's enemy-choice tally (enemy-choice-tally.ts) at
 *       activation. The tally is turn-scoped (`GameState.turnCount`), so a count from an
 *       earlier turn does not carry over.
 *  #2 — the "Use only if" clause is the condition above, not a separate ability.
 *
 * The tally itself is written at the choice point (the Chain-write sites, and the remake
 * write-back), and only for a controller whose Legend sets `tracksEnemyChoices`. See
 * enemy-choice-tally.ts.
 */
import type { CardDefinition } from "./carddefs.js";
import { getCardDefinition, registerCard } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import type { ActivatedAbilitySpec } from "./activated.js";
import { drawCards } from "./effects.js";
import { ENEMY_CHOICE_THRESHOLD, enemyChoicesThisTurn } from "./enemy-choice-tally.js";

export const EZREAL_PRODIGAL_EXPLORER_ENTITY_ID = "Ezreal Prodigal Explorer::Legend";

export const EzrealProdigalExplorer: CardDefinition = {
  entityId: EZREAL_PRODIGAL_EXPLORER_ENTITY_ID,
  name: "Ezreal - Prodigal Explorer",
  cardType: "Other",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["draw", "activated-ability", "reaction"],
  tracksEnemyChoices: true,
  ruleBasis:
    "core-20261009: opp-199-221 / sfd-248-221 Ezreal Prodigal Explorer; ':rb_exhaust:: [Reaction] " +
    "— Draw 1. Use only if you've chosen enemy units and/or gear twice this turn with spells or " +
    "unit abilities.' — 174.8 (Legend Activated Ability; see 377), 377.1 (cost ':' effect), " +
    "377.2.b (condition on using), 135.2.e.2 / 415.1 / 415.4 ([E] / exhaust cost), 813.1.c.2 " +
    "(Reaction timing), 355.5 / 355.5.b (a choice is made when it is made; a triggered ability's " +
    "choice is made when it triggers), 820.2.a (each Repeat execution's choice), 750 / 753 (remake " +
    "is a new choice), 355.9.a.1 (unit and gear refer to Board objects), 414.1 / 414.4.b and 432 " +
    "(Draw; Burn Out when the Main Deck is empty).",
  resolve: () => {},
};

/**
 * Ezreal ability #0 — `[Exhaust]: [Reaction] — Draw 1. Use only if ...`
 * The draw uses `drawCards`, which carries the Burn Out path (432.2.b). The RNG comes from
 * the action; a resolution without one fails loudly rather than drawing without it.
 */
function ezrealDrawAbility(): ActivatedAbilitySpec {
  return {
    costExhaust: true,
    reactionTimed: true,
    effectText:
      "[exhaust]: [Reaction] — Draw 1. Use only if you've chosen enemy units and/or gear twice this turn with spells or unit abilities.",
    extraUseCondition: (state, playerId) => {
      const chosen = enemyChoicesThisTurn(state, playerId);
      return chosen >= ENEMY_CHOICE_THRESHOLD
        ? null
        : `Ezreal, Prodigal Explorer: needs ${ENEMY_CHOICE_THRESHOLD} enemy unit/gear choices this turn (has ${chosen}, card text)`;
    },
    resolve: (ctx) => {
      if (ctx.rng === undefined) {
        throw new Error("Ezreal, Prodigal Explorer: draw resolved without an RNG (432.2.b)");
      }
      drawCards(ctx.state, ctx.playerId, 1, ctx.rng);
      ctx.log(`Ezreal, Prodigal Explorer: player ${ctx.playerId} drew 1`);
    },
  };
}

let registered = false;

/** Idempotent; module side effect like the other cards-r85-batch-*.ts files. */
export function registerR85BatchF(): void {
  if (registered) return;
  registered = true;
  if (getCardDefinition(EZREAL_PRODIGAL_EXPLORER_ENTITY_ID) === undefined) {
    registerCard(EzrealProdigalExplorer);
  }
  if (activatedAbilitiesOf(EZREAL_PRODIGAL_EXPLORER_ENTITY_ID).length === 0) {
    registerActivatedAbilities(EZREAL_PRODIGAL_EXPLORER_ENTITY_ID, [ezrealDrawAbility()]);
  }
}

registerR85BatchF();
