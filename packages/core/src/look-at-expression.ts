/**
 * LOOK-AT-EXPRESSION (class B: Factory / declaration only) — one parameterised
 * declaration for the family of "look at cards, then do something with them"
 * effects, instead of a card-id branch per printing.
 *
 * The runtime primitives already exist and are REUSED unchanged:
 *   - `lookDeckIds` / `lookDeck` / `validateLookDeckChoice` and the pause seam
 *     `openTriggeredLookDeckWindow` / `resolveLookDeckFor` in `cards-look-deck.ts`;
 *   - the injected RNG's `shuffle` for simultaneous Recycle order (417.5);
 *   - `revealFromDeck` for the face-up reveal.
 *
 * A declaration supplies the look, its choice, and any reflexive instruction
 * created by the completed reveal (425.1.a.1, 388-389).
 *
 * The declaration is refused (UnsupportedRule) for shapes the primitives do not
 * express, rather than approximated:
 *   - a source zone other than the Main Deck (hand looks are a different
 *     primitive, `look-hand.ts`; a Rune Deck look is not a Main Deck look);
 *   - a `chooseOne` with a take count other than 1;
 *   - a non-positive / non-integer count.
 *
 * Rule basis: 158.1 (ordered instructions), 436.1.a analog (look at N), 417.1 /
 * 417.1.a / 416.1.c (Recycle to the bottom), 124.1 (new Non-Board object),
 * 425 (reveal), 355.1 (choice on the Chain item).
 */
import { UnsupportedRule } from "./effects.js";
import { closeDeckReveal } from "./look-hand.js";
import { revealFromDeck } from "./reveal-from-deck.js";
import { createReflexiveTrigger } from "./triggers.js";
import {
  lookDeckIds,
  openTriggeredLookDeckWindow,
  resolveLookDeckFor,
  type LookDeckRestDestination,
  type LookDeckResult,
  type LookDeckSpec,
} from "./cards-look-deck.js";
import { DiscardPauseSignal } from "./discard-signal.js";
import type { ResolveContext, TriggeredAbilityDefinition } from "./carddefs.js";
import type { CardInstance } from "./types.js";

const RULE = "look-at-expression";

/**
 * Where the looked cards come from. Only the Main Deck is expressible through
 * the reused look primitive; anything else is refused at declaration.
 */
export type LookAtSourceZone = "mainDeck";

/**
 * What happens to the looked cards next.
 *  - `leaveOnTop`       — nothing is taken; the cards return to the top in their
 *                         looked order (no player decision).
 *  - `putBackAnyOrder`  — nothing is taken; the OWNER chooses the order of the
 *                         returned cards (top or bottom).
 *  - `chooseOne`        — the owner may reveal ONE looked card matching the
 *                         filter and put it into hand; the rest follow `restTo`.
 *  - `revealToOpponent` — the looked cards are revealed face-up (425) and then
 *                         returned (no take).
 */
export type LookAtNext =
  | { readonly kind: "leaveOnTop" }
  | { readonly kind: "putBackAnyOrder"; readonly to: "top" | "bottom" }
  | {
      readonly kind: "chooseOne";
      readonly filter?: (card: CardInstance) => boolean;
      readonly thenIfRevealed?: { readonly anyTag: readonly string[]; readonly reflexiveAbilityIndex: number };
    }
  | { readonly kind: "revealToOpponent"; readonly rest: "top" | "bottom" };

/** The general expression: source zone + count + filter + what happens next. */
export interface LookAtCardsExpression {
  readonly sourceZone: LookAtSourceZone;
  readonly count: number;
  /** Printed restriction on a card this look can act on (no restriction = any). */
  readonly filter?: (card: CardInstance) => boolean;
  readonly next: LookAtNext;
  /** Printed text + rule sections this expression implements. */
  readonly ruleBasis: string;
}

/** A normalised, executable declaration. */
export interface LookAtCardsProgram {
  readonly expression: LookAtCardsExpression;
  readonly spec: LookDeckSpec;
  /** True when the owner has a real decision (the window must pause the Chain). */
  readonly opensChoice: boolean;
}

function restDestination(to: "top" | "bottom"): LookDeckRestDestination {
  // `recycle` places at the BOTTOM (417.1.a); `top` returns to the top.
  return to === "bottom" ? "recycle" : "top";
}

/**
 * Normalise an expression into the reused `LookDeckSpec`. Throws
 * `UnsupportedRule` for any shape the runtime primitives do not express.
 */
export function lookAtCards(expression: LookAtCardsExpression): LookAtCardsProgram {
  if (expression.sourceZone !== "mainDeck") {
    throw new UnsupportedRule(
      RULE,
      `${expression.ruleBasis}: sourceZone "${String(expression.sourceZone)}" is not expressible — ` +
        `only "mainDeck" is a look primitive (hand looks use look-hand.ts)`,
    );
  }
  if (!Number.isInteger(expression.count) || expression.count < 1) {
    throw new UnsupportedRule(RULE, `${expression.ruleBasis}: count must be a positive integer, got ${String(expression.count)}`);
  }

  const next = expression.next;
  let spec: LookDeckSpec;
  let opensChoice: boolean;

  switch (next.kind) {
    case "leaveOnTop":
      spec = {
        count: expression.count,
        takeMax: 0,
        restTo: "top",
        ruleBasis: expression.ruleBasis,
      };
      opensChoice = false;
      break;
    case "putBackAnyOrder":
      // The order is supplied by the owner through the shared pending-look slot
      // (`topOrder`); the reuse of `resolveLookDeckFor` decodes it.
      spec = {
        count: expression.count,
        takeMax: 0,
        restTo: restDestination(next.to),
        ruleBasis: expression.ruleBasis,
      };
      opensChoice = true;
      break;
    case "chooseOne": {
      const eligible = next.filter ?? expression.filter;
      spec = {
        count: expression.count,
        takeMax: 1,
        revealTaken: true,
        randomRecycleOrder: true,
        ...(eligible === undefined ? {} : { eligible }),
        restTo: "recycle",
        ruleBasis: expression.ruleBasis,
      };
      opensChoice = true;
      break;
    }
    case "revealToOpponent":
      spec = {
        count: expression.count,
        takeMax: 0,
        restTo: restDestination(next.rest),
        ruleBasis: expression.ruleBasis,
      };
      opensChoice = false;
      break;
    default: {
      const never: never = next;
      throw new UnsupportedRule(RULE, `${expression.ruleBasis}: unknown next.kind ${JSON.stringify(never)}`);
    }
  }

  return { expression, spec, opensChoice };
}

/**
 * Resolve the expression on a Chain item: reveal (425) if asked, pause for the
 * owner's decision (436.1.a analog) when one exists, then hand off to the reused
 * `resolveLookDeckFor`.
 *
 * The pause/resume contract is identical to Trifarian Captain's
 * (REUSE_S1M): first entry opens the window and throws the pause signal; a
 * re-entry while "open" keeps the pause; a re-entry after `choosePredict`
 * carries "answered" and falls through to resolution.
 */
export function resolveLookAtCards(
  ctx: ResolveContext,
  program: LookAtCardsProgram,
  cardName: string = ctx.item.entityId,
): LookDeckResult {
  const next = program.expression.next;
  if (next.kind === "revealToOpponent") {
    const looked = lookDeckIds(ctx.state, ctx.item.controllerId, program.expression.count);
    if (looked.length > 0) {
      const record = revealFromDeck(ctx.state, {
        revealId: `${ctx.item.chainItemId}:look`,
        revealingPlayerId: ctx.item.controllerId,
        ownerId: ctx.item.controllerId,
        sourceEntityId: ctx.item.entityId,
        zone: "mainDeck",
        cardInstanceIds: looked,
      });
      try {
        return resolveLookDeckFor(ctx, program.spec, cardName, "put", record);
      } finally {
        closeDeckReveal(ctx.state, record.revealId);
      }
    }
  }

  if (program.opensChoice) {
    if (ctx.item.triggeredPredictWindow !== "answered") {
      if (ctx.item.triggeredPredictWindow === "open") throw new DiscardPauseSignal();
      if (openTriggeredLookDeckWindow(ctx.state, ctx.item, program.spec)) {
        ctx.item.triggeredPredictWindow = "open";
        ctx.log(`${cardName}: look at the top ${program.expression.count} — ${describe(next)}`);
        throw new DiscardPauseSignal();
      }
      // Empty deck: no window, resolve the empty-look default below.
    }
  }

  const result = resolveLookDeckFor(ctx, program.spec, cardName, next.kind === "chooseOne" ? "draw" : "put");
  if (next.kind === "chooseOne" && next.thenIfRevealed) {
    const { anyTag, reflexiveAbilityIndex } = next.thenIfRevealed;
    const match = result.revealedCards?.find(card => card.tags.some(tag => anyTag.includes(tag)));
    if (match) createReflexiveTrigger(ctx, reflexiveAbilityIndex, [match.instanceId]);
  }
  return result;
}

function describe(next: LookAtNext): string {
  switch (next.kind) {
    case "leaveOnTop":
      return "leave on top";
    case "putBackAnyOrder":
      return `put back in any order on the ${next.to}`;
    case "chooseOne":
      return "choose one to draw";
    case "revealToOpponent":
      return "reveal to the opponent";
  }
}

/**
 * Factory for a triggered ability that runs the expression (e.g. "when you play
 * me or when I hold"). `when` is a printed trigger name from
 * `TriggeredAbilityDefinition`.
 */
export function lookAtTriggeredAbility(
  expression: LookAtCardsExpression,
  when: "played" | "held",
  cardName: string,
): TriggeredAbilityDefinition {
  const program = lookAtCards(expression);
  return {
    when,
    ruleBasis: `core-20261009: ${expression.ruleBasis}`,
    resolve: (ctx: ResolveContext) => {
      resolveLookAtCards(ctx, program, cardName);
    },
  };
}

/** Exposed for tests / consumer ledgers: the normalised spec without executing. */
export function lookAtCardsSpec(expression: LookAtCardsExpression): LookDeckSpec {
  return lookAtCards(expression).spec;
}
