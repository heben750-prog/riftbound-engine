/**
 * Round 51 · WP-B — the `[Vision]` keyword (rule 817).
 *
 * Rule evidence:
 *  - 817.1.b: `[Vision]` is exactly "When this is played, predict." The trigger
 *    point is the permanent ENTERING THE BOARD (a `played` TriggerEvent), not
 *    paying the cost and not the card leaving the hand.
 *  - 817.2: multiple Vision instances trigger SEPARATELY — one Predict each.
 *    The engine gives each a distinct TriggeredAbility entry, so each lands on
 *    the Chain as its own item and resolves on its own.
 *  - 817.2.a: every Vision instance makes its OWN Recycle decision. The decision
 *    is taken per resolution, against the Main Deck top AT THAT MOMENT; a choice
 *    consumed by one instance can never be applied to another.
 *  - 817.2.b: declining to Recycle leaves the card on top of the Main Deck.
 *    `predict.ts::predict` removes the look and pushes the same object back, so
 *    with an empty recycle list the deck order is byte-identical.
 *
 * At resolution the trigger opens the shared Predict window. The owner answers
 * through choosePredict. Declining keeps the looked card on top (CR 437.1,
 * 817.2.a–b). Each subsequent trigger looks at the then-current top card.
 *
 * ── Consumer ledger (all 14 data hits, cards-20260909) ───────
 * `VISION_CONSUMERS` below is the exhaustive classification required for this
 * work package: every `text.plain` hit that prints `[Vision]` is either an
 * engine definition (2 cards) or explicitly scoped out with a reason. Reprints
 * (Overnumbered / Signature / Alternate Art) are variants of a real face and are
 * listed as such — they are not separate entities and are never counted twice.
 */
import type {
  CardDefinition,
  ResolveContext,
  TriggeredAbilityDefinition,
} from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { GameState, PlayerId, PredictChoiceState } from "./types.js";
import {
  predictLookedIds,
  submitPredictChoiceToState,
  type PredictChoice,
  type PredictResult,
} from "./predict.js";
import { registerBclassSource } from "./cards-bclass-bind.js";
import { VISION_PREDICT_COUNT, VISION_SOURCE_ENTITY_ID, resolveVisionPredictInState } from "./vision-predict.js";

/** 817.1.b: `[Vision]` Predicts exactly one card (437.1, one card at a time). */
export { VISION_PREDICT_COUNT, VISION_SOURCE_ENTITY_ID };

export function resolveVisionPredict(ctx: ResolveContext, cardName: string): PredictResult {
  return resolveVisionPredictInState(ctx, cardName);
}

/**
 * Compatibility helper for clients that pre-submit a Vision look. Ordinary play
 * opens the look at resolution. Bind a pre-submission to the current instance
 * so another trigger cannot consume it, even on the same card (CR 817.2.a).
 *
 * Writes the SAME single `GameState.predictChoice` slot every Predict uses
 * (validated against the current top BEFORE anything is stored), so the choice
 * is replayable, survives serialization and participates in the semantic hash.
 * `choosePredict` must answer it before priority can pass (436.1.a). // RULE-DELETED-IN-1.5: 待语义复核
 *
 * @throws Error when the choice does not name the current top card, or when the
 *         slot already belongs to the other player.
 */
export function submitVisionPredictChoice(
  state: GameState,
  playerId: PlayerId,
  choice: PredictChoice = {},
  sourceEntityId: string = VISION_SOURCE_ENTITY_ID,
): PredictChoiceState {
  const looked = predictLookedIds(state, playerId, VISION_PREDICT_COUNT);
  const item = state.chain.at(-1);
  const pending = submitPredictChoiceToState(state, playerId, looked, choice,
    sourceEntityId === VISION_SOURCE_ENTITY_ID && item ? item.entityId : sourceEntityId);
  if (item?.controllerId === playerId && item.entityId === pending.sourceEntityId) pending.chainItemId = item.chainItemId;
  return pending;
}

/**
 * The `played` TriggeredAbility of a Vision card (383.4.a / 383.4.a.2).
 *
 * Choice-free by construction: the Recycle decision is the Predict's own choice
 * (437.1), not a "you may" on the ability (403.1). That is what lets the engine
 * finalize it automatically — one Pending entry per Vision instance, therefore
 * one separate trigger per 817.2.
 */
export function visionAbility(cardName: string): TriggeredAbilityDefinition {
  return {
    when: "played",
    ruleBasis:
      "817.1.b — '[Vision]' is 'When this is played, predict.'; the Predict " +
      "runs through 437.1 / 436.1.a (one card, may Recycle) / 437.2 (Limited " +
      "Action) / 436.4 (as many as possible); 817.2 (each instance triggers " +
      "separately), 817.2.a (each Recycle decision is its own), 817.2.b (no " +
      "Recycle leaves the card on top).",
    resolve: (ctx) => {
      resolveVisionPredict(ctx, cardName);
    },
  };
}

// ─── Real consumers ──────────────────────────────────────────

export const MYSTIC_PORO_ENTITY_ID = "Mystic Poro::Unit";

/**
 * Mystic Poro — ogn-171-298. Unit (Chaos, Common).
 *
 * Printed text: "[Vision] (When you play me, look at the top card of your Main
 * Deck. You may recycle it.)" — the whole printed face is the keyword, so this
 * is the clean consumer that makes Vision a real engine path.
 *
 * Data (cards-20260909): 2 Energy, no Power, 2 Might, Chaos. Might is a card
 * characteristic supplied by CardInfo, never part of CardDefinition.
 */
export const MysticPoro: CardDefinition = {
  entityId: MYSTIC_PORO_ENTITY_ID,
  name: "Mystic Poro",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["vision", "triggered-ability"],
  supportNotes: [],
  ruleBasis:
    "ogn-171-298; [Vision] = 817.1.b 'When this is played, predict.'; rules " +
    "437.1 (look at one, may Recycle), 436.1.a (look, then choose), 437.2 " +
    "(Limited Action), 436.4 (as many as possible, no Burn Out), 817.2 " +
    "(separate triggers), 817.2.a (separate Recycle decisions), 817.2.b (no " +
    "Recycle leaves it on top); 383.4.a / 383.4.a.2 (Play Effect moment); " +
    "131.2 (2 Energy, no Power, Chaos). Printed: '[Vision]'.",
  // A Unit is not a spell: its printed text is a triggered ability, so playing
  // the card runs no effect of its own.
  resolve: () => {},
  triggeredAbilities: [visionAbility("Mystic Poro")],
};

export const DIVINING_SHELLS_ENTITY_ID = "Divining Shells::Gear";

/**
 * Divining Shells — unl-161-219. Gear (Order, Uncommon).
 *
 * Printed text: "[Vision] (When you play this, look at the top card of your
 * Main Deck. You may recycle it.) [Action] Kill this, [Exhaust]: Give a unit +2
 * Might this turn."
 *
 * The Vision half is the same real keyword path as Mystic Poro (817.1.b). The
 * activated half is NOT representable yet: its cost is "Kill this, exhaust", and
 * `ActivatedAbilitySpec` only carries Energy / Exhaust / XP / Recycle-from-Trash
 * costs — "kill the source" has no cost primitive. That gap is recorded as a
 * support note, so the entity is honestly PARTIAL and never counted as fully
 * supported. The Gear is still registered and playable (2 Energy, Order) with
 * the placeholder non-equipment Gear data the engine requires for the Gear play
 * path (same pattern as Garbage Grabber: no printed Equip ability, so
 * `equippable: false` and an unreachable placeholder equip cost).
 */
export const DiviningShells: CardDefinition = {
  entityId: DIVINING_SHELLS_ENTITY_ID,
  name: "Divining Shells",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Order" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Order" },
    equippable: false,
  },
  targets: [],
  requires: ["vision", "triggered-ability"],
  // The closed support-note vocabulary already names the exact limitation
  // (Garbage Grabber / Signpost): an activated ability whose cost the engine
  // cannot represent. Rule basis below spells the printed clause out. 未实现.
  supportNotes: ["activated-ability-cost-unrepresentable"],
  ruleBasis:
    "unl-161-219; [Vision] = 817.1.b 'When this is played, predict.'; rules " +
    "437.1 / 436.1.a / 437.2 / 436.4, 817.2 / 817.2.a / 817.2.b, 383.4.a / " +
    "383.4.a.2; 131.2 (2 Energy, Order). 未实现: '[Action] Kill this, " +
    "[Exhaust]: Give a unit +2 Might this turn.' — ActivatedAbilitySpec has no " +
    "'kill the source' cost, so the activated half is registered as a support " +
    "note and is not claimed.",
  resolve: () => {},
  triggeredAbilities: [visionAbility("Divining Shells")],
};

// ─── Consumer ledger: every 20260909 `[Vision]` hit ──────────

/**
 *
 * `status`:
 *  - "implemented" — a production engine definition exists and its Vision
 *    trigger is the real 817.1.b path;
 *  - "variant"     — a reprint (Overnumbered / Signature / Alternate Art) of a
 *    real face; same card, never a second entity, never counted twice;
 *  - "out-of-scope" — the card prints Vision but also a clause no existing
 *    primitive can express, so it is NOT registered (no silent half-card). The
 *    note names the missing clause.
 */
export interface VisionConsumerRecord {
  readonly riftboundId: string;
  readonly name: string;
  /** Registered engine definition, when one exists for this print. */
  readonly entityId?: string;
  readonly status: "implemented" | "variant" | "out-of-scope";
  /** Why this print is where it is — always non-empty. */
  readonly note: string;
}

export const VISION_CONSUMERS: readonly VisionConsumerRecord[] = Object.freeze([
  {
    riftboundId: "unl-161-219",
    name: "Divining Shells",
    entityId: DIVINING_SHELLS_ENTITY_ID,
    status: "implemented",
    note: "[Vision] implemented (817.1.b); activated 'Kill this, [Exhaust]' half recorded as a support note.",
  },
  {
    riftboundId: "unl-224-219",
    name: "Mystic Poro (Overnumbered)",
    status: "variant",
    note: "Overnumbered print of Mystic Poro (ogn-171-298); same card face.",
  },
  {
    riftboundId: "ven-065-166",
    name: "Swain, Visionary",
    status: "out-of-scope",
    note: "Vision is printable here, but 'When I conquer, if you've played a non-token unit, a non-token gear, and a spell this turn, score 1' needs a per-turn played-card-type ledger that does not exist.",
  },
  {
    riftboundId: "ven-173-166",
    name: "Swain, Visionary",
    status: "variant",
    note: "Second print of ven-065-166; same card face.",
  },
  {
    riftboundId: "ogn-235-298",
    name: "Karma - Channeler",
    entityId: "Karma Channeler::Unit",
    status: "implemented",
    note: "Played Predict 1 (817.1.b) and a friendly-unit buff on each Main Deck recycle group (cards-t10.ts).",
  },
  {
    riftboundId: "ogn-174-298",
    name: "Sai Scout",
    status: "out-of-scope",
    note: "'You may play me to an open battlefield' is a play-destination permission the engine does not implement.",
  },
  {
    riftboundId: "ogn-171-298",
    name: "Mystic Poro",
    entityId: MYSTIC_PORO_ENTITY_ID,
    status: "implemented",
    note: "Pure [Vision] face — the reference consumer for the 817.1.b trigger.",
  },
  {
    riftboundId: "ogn-100-298",
    name: "Gemcraft Seer",
    status: "out-of-scope",
    note: "'Other friendly units have [Vision]' is a static keyword grant (continuous effect) the engine does not implement.",
  },
  {
    riftboundId: "ogn-086-298",
    name: "Jeweled Colossus",
    status: "out-of-scope",
    note: "[Vision] + [Shield]; the printed Shield value lives in the read-only shield.ts table, which this stream cannot extend and whose own pinned test keeps this entity unregistered.",
  },
  {
    riftboundId: "sfd-065-221",
    name: "Forecaster",
    status: "out-of-scope",
    note: "Prints no self-Vision: 'Your Mechs have [Vision]' is a static keyword grant (continuous effect), not the 817.1.b trigger.",
  },
  {
    riftboundId: "unl-089-219",
    name: "Jhin - Meticulous Killer",
    entityId: "Jhin Meticulous Killer::Unit",
    status: "implemented",
    note: "Vision and the alternate hand price are bound in cards-turn-ledger.ts.",
  },
  {
    riftboundId: "unl-089a-219",
    name: "Jhin - Meticulous Killer (Alternate Art)",
    status: "variant",
    note: "Alternate-art print of unl-089-219; same card face.",
  },
  {
    riftboundId: "sfd-237-221",
    name: "Karma - Channeler (Overnumbered)",
    status: "variant",
    note: "Overnumbered print of Karma - Channeler (ogn-235-298); same card face.",
  },
  {
    riftboundId: "sfd-237*-221",
    name: "Karma - Channeler (Signature)",
    status: "variant",
    note: "Signature print of Karma - Channeler (ogn-235-298); same card face.",
  },
]);

export function registerVisionCards(): void {
  if (!hasCardDefinition(MysticPoro.entityId)) registerCard(MysticPoro);
  if (!hasCardDefinition(DiviningShells.entityId)) registerBclassSource("global", DiviningShells);
}

registerVisionCards();
