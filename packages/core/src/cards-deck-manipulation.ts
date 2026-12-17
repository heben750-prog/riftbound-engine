/**
 * Round 55 · WP-B — real `deck-manipulation` consumer.
 *
 * Keeper's Verdict — unl-204-219 (Unleashed #204, Epic, Body/Order). Spell.
 * Printed: "[Action] Choose an enemy unit at a battlefield. Its owner places it
 * on the top or bottom of their Main Deck."
 *
 * This is the real card that needs the top/bottom half of deck manipulation:
 * `look-deck` cannot express a card moving from a Battlefield into a Main Deck,
 * and no existing primitive routes a card to a deck at all. The card calls the
 * `deck-manipulation.ts` primitives, so the zone write and the 124.1 reset live
 * in ONE place.
 *
 * ── The owner's choice (no new GameState field) ─────────────
 * The engine has exactly one replayable private-card choice slot
 * (`GameState.predictChoice`). The owner answers through a real
 * `choosePredict` action carrying `placement: "top" | "bottom"`; the card's
 * `onPlay` hook opens the question while the spell is on the Chain, so the
 * answer exists before resolution. This is the same state-seam pattern as
 * Clairvoyance's Predict choice, but the answer IS a legal Action (not an
 * out-of-band write): it participates in `semanticStateHash` and is consumed
 * at resolution, so it can never leak into another effect.
 *
 * With no submitted answer the instruction has no legal default — the OWNER
 * chooses top or bottom, never the engine — so resolution fails loud instead of
 * silently picking a placement.
 */
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import {
  openDeckPlacementChoice,
  placeCardOnDeck,
  type DeckPlacement,
} from "./deck-manipulation.js";
import { consumePredictChoiceFromState, isPendingDeckPlacement } from "./predict.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";

export const KEEPER_VERDICT_ENTITY_ID = "Keepers Verdict::Spell";

function unitAtBattlefield(state: GameState, instanceId: string): CardInstance | undefined {
  for (const battlefield of state.battlefields) {
    const unit = battlefield.units.find((c) => c.instanceId === instanceId);
    if (unit !== undefined) return unit;
  }
  return undefined;
}

/** "Choose an enemy unit at a battlefield" (355.9.a). */
const enemyUnitAtBattlefield: TargetSpec = {
  description: "an enemy unit at a battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = unitAtBattlefield(state, instanceId);
    return unit !== undefined && unit.zone === "battlefield" && unit.controllerId !== controllerId;
  },
};

/**
 * Resolve Keeper's Verdict.
 *
 * 359.3.e: re-check the target at resolution. When the owner has submitted a
 * placement through `submitDeckPlacementChoice`, consume it and place the Unit;
 * with no answer the instruction has no legal default (the owner — not the
 * engine — chooses top or bottom), so this fails loud rather than guessing.
 */
export function resolveKeepersVerdict(ctx: ResolveContext): void {
  const { state, item } = ctx;
  const targetId = item.targetInstanceIds[0];
  const unit = targetId === undefined ? undefined : unitAtBattlefield(state, targetId);
  if (unit === undefined || unit.zone !== "battlefield") {
    // 359.3.e.5: the instruction is ignored, but a stale owner answer about
    // this target must not survive into a later effect.
    const pending = state.predictChoice;
    if (pending !== undefined && targetId !== undefined && pending.looked.includes(targetId)) {
      consumePredictChoiceFromState(state, pending.playerId, [targetId]);
    }
    ctx.log("Keeper's Verdict: target mistargeted — top/bottom instruction ignored (359.3.e.5)");
    return;
  }

  const ownerId = unit.ownerId;
  // R55 WP-B: the question must have been ANSWERED. Merely opening it (which
  // the card does when the target is chosen) is not an answer — an unanswered
  // entry would otherwise be consumed as the look's default "keep on top",
  // which is exactly the engine choosing for the owner.
  const open = state.predictChoice;
  if (open !== undefined && open.playerId === ownerId && !isPendingDeckPlacement(open)) {
    throw new Error(
      "Keeper's Verdict: the pending choice for this target is not a deck placement " +
        "(107.6.f) — the owner's top/bottom answer must be a choosePredict action carrying placement",
    );
  }
  if (open !== undefined && open.answered !== true && open.looked.includes(unit.instanceId)) {
    throw new Error(
      "Keeper's Verdict: the owner's top/bottom placement was not submitted before resolution " +
        "(359.3.e / 107.6.f) — answer the pending choosePredict with placement: \"top\" | \"bottom\"; " +
        "the engine does not choose for the owner",
    );
  }
  const pending = consumePredictChoiceFromState(state, ownerId, [unit.instanceId]);
  if (pending === undefined) {
    throw new Error(
      "Keeper's Verdict: the owner's top/bottom placement was not submitted before resolution " +
        "(359.3.e / 107.6.f) — call submitDeckPlacementChoice(...) with the chosen placement; " +
        "the engine does not choose for the owner",
    );
  }

  const toBottom = pending.choice.recycle?.includes(unit.instanceId) ?? false;
  const placement: DeckPlacement = toBottom ? "bottom" : "top";
  placeCardOnDeck(state, ownerId, unit, placement);
  ctx.log(
    `Keeper's Verdict: owner ${String(ownerId)} placed ${unit.instanceId} on the ` +
      `${placement.toUpperCase()} of their Main Deck`,
  );
}

/**
 * Pre-resolution hook: when Keeper's Verdict is finalized on the Chain, the
 * unit's OWNER must get the top/bottom question (107.6.f). This is the missing
 * half of the original placement seam: without it the owner had no legal way
 * to answer before `resolveKeepersVerdict` (the engine must not choose).
 */
function openKeepersVerdictPlacement(
  state: GameState,
  _playerId: PlayerId,
  _instanceId: string,
  targetInstanceIds: readonly string[],
): void {
  const targetId = targetInstanceIds[0];
  const unit = targetId === undefined ? undefined : unitAtBattlefield(state, targetId);
  if (unit === undefined || unit.zone !== "battlefield") {
    // The play-time target validation guarantees this; a failure here is an
    // engine-state fault, not a reason to silently skip the owner's choice.
    throw new Error(
      "Keeper's Verdict: onPlay target is not a unit at a battlefield — refusing to open a placement for a stale target",
    );
  }
  openDeckPlacementChoice(state, unit.ownerId, unit.instanceId, KEEPER_VERDICT_ENTITY_ID);
}

/**
 * Data: 2 Energy + 2 Power of either Body or Order (135.2.e.6.c).
 * Timing: [Action] (159.2.a). Target: enemy unit at a battlefield (355.9.a).
 */
export const KeepersVerdict: CardDefinition = {
  entityId: KEEPER_VERDICT_ENTITY_ID,
  name: "Keeper's Verdict",
  cardType: "Spell",
  timing: ["action"],
  cost: {
    energy: 2,
    powerAmount: 2,
    powerDomain: "Body",
    powerDomains: ["Body", "Order"],
  },
  targets: [enemyUnitAtBattlefield],
  requires: ["deck-manipulation", "targeting", "power-payment"],
  supportNotes: [],
  // 1.5: 435.4.b -> 436.4.b — number migrated; the literal below is frozen (feeds semanticStateHash).
  ruleBasis:
    "unl-204-219; 159.2.a ([Action]), 355.9 / 355.9.a (enemy unit at a " +
    "battlefield), 359.3.e (re-check at resolution), 107.6.f / 056.2 (owner " +
    "routing), 124.1 / 124.2 (new Non-Board object), 435.4.b (detach), " +
    "417.1.a (bottom placement), 135.2.e.6.c (2 Energy + 2 Body/Order Power). " +
    "Printed: '[Action] Choose an enemy unit at a battlefield. Its owner places " +
    "it on the top or bottom of their Main Deck.' The owner's choice is " +
    "submitted through the shared pending-choice slot " +
    "(submitDeckPlacementChoice), not chosen by the engine.",
  onPlay: openKeepersVerdictPlacement,
  resolve: (ctx) => resolveKeepersVerdict(ctx),
};

export function registerDeckManipulationCards(): void {
  if (!hasCardDefinition(KeepersVerdict.entityId)) registerCard(KeepersVerdict);
}

registerDeckManipulationCards();
