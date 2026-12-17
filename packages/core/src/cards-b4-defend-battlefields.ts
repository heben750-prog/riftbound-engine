/**
 * B4 — "When you defend here" Battlefield batch (Battlefield-sourced defend
 * trigger, one batch — no per-card engine branches).
 *
 * The defend trigger is the `defend` TriggerEvent (triggers.ts::pushDefendEvent),
 * produced when a Combat is staged with a new defender designation. Its only
 * source is the Battlefield itself (R2 synthetic `bf:<index>`); the printed "you"
 * is the DEFENDING player. No GameState field is added.
 *
 * Registered (global battlefield registry, `allCardDefinitions()` unchanged):
 *
 *   - Fortified Position (ogn-279-298) — "When you defend here, choose a unit.
 *     It gains [Shield 2] this combat."
 *       → defend trigger, any Board Unit target, effects grantShield(2,
 *         "untilEndOfCombat"). The grant ends when that Combat finishes (468.7).
 *   - Reaver's Row (ogn-285-298) — "When you defend here, you may move a
 *       friendly unit here to base."
 *       → defend trigger, optional (383.3.a / 403.2), a friendly Unit at this
 *         Battlefield, recalled with effects.ts-level gear.ts::recallUnitToBase.
 *
 * Registered in the RAD domain only (opt-in via `registerRadCardDefinitions`):
 *
 *   - Durand Memorial (rad-161-167) — "When you defend here, choose a unit you
 *       control here. Give it [Tank] this combat."
 *       → defend trigger, a friendly Unit at this Battlefield, grantKeyword
 *         ("Tank", "untilEndOfCombat").
 *
 * Registered (global battlefield registry):
 *
 *   - Ravenbloom Conservatory (sfd-215-221) — "When you defend here, reveal the
 *       top card of your Main Deck. If it's a spell, put it in your hand.
 *       Otherwise, recycle it."
 *       → defend trigger, no target, one deck-Reveal (425.1) of the top card.
 *         Spell → hand (a deck→hand move of a Spell: the moveCardToZone guard
 *         only admits Spell from trash, so the move mirrors look-deck's toHand
 *         path). Non-Spell → recycleEffect (417.1.a, bottom of the Main Deck).
 *         An empty Main Deck reveals nothing (417.4).
 *
 * Rule basis: 383.3.a (controller of the source), 383.4.e / 464.2.c.3 (defender
 * designation staged by the Showdown), 814.1.d (Defender designation), 402/403
 * (target choice at finalization), 355.9 (targeting a Unit), 468.7 (Combat ends
 * → "this combat" grants expire), 815.1 (Tank), 814.2 (Shield value), 458.1
 * (recall is not a Move, so no "When I move" trigger fires).
 */
import { clearEmpowerStacks } from "./empower-stacks.js";
import type { CardDefinition, ResolveContext, TriggerTargetSpec } from "./carddefs.js";
import { getCardDefinition, registerBattlefieldCard } from "./carddefs.js";
import { clearMarkedDamage, grantKeyword, grantShield } from "./effects.js";
import { recallUnitToBase } from "./gear.js";
import { closeDeckReveal } from "./look-hand.js";
import { revealFromDeck } from "./reveal-from-deck.js";
import { findBoardInstance } from "./triggers.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

export const FORTIFIED_POSITION_ENTITY_ID = "Fortified Position::Battlefield";
export const REAVERS_ROW_ENTITY_ID = "Reavers Row::Battlefield";
export const DURAND_MEMORIAL_ENTITY_ID = "Durand Memorial::Battlefield";

/** Battlefields are never played: they print no cost. 0 is the inert placeholder. */
const BATTLEFIELD_COST = { energy: 0, powerAmount: 0, powerDomain: "Colorless" };

/** A non-hidden Board Unit (Base or Battlefield), never a facedown card (811.1.c.1). */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findBoardInstance(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit) || unit.hidden) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

/** A non-hidden Unit at a Battlefield — the "… here" candidate predicate. */
function unitAtBattlefield(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = boardUnit(state, instanceId);
  return unit !== undefined && unit.zone === "battlefield" ? unit : undefined;
}

/** "a unit you control here" / "a friendly unit here" — controller is the defender. */
const friendlyUnitHere: TriggerTargetSpec = {
  description: "a friendly unit here",
  countMin: 1,
  countMax: 1,
  sourceZones: ["battlefield"],
  scopeToSourceBattlefield: true,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = unitAtBattlefield(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

/**
 * Fortified Position — ogn-279-298 (Origins #279, Common, Colorless).
 * Text: "When you defend here, choose a unit. It gains [Shield 2] this combat."
 */
export const FortifiedPosition: CardDefinition = {
  entityId: FORTIFIED_POSITION_ENTITY_ID,
  name: "Fortified Position",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "targeting", "shield", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "ogn-279-298; 'When you defend here, choose a unit. It gains [Shield 2] this " +
    "combat.' — 383.4.e/464.2.c.3 (defender designation), 383.3.a (defending " +
    "player is 'you'), 403.2 (target choice), 355.9 (a unit), 814.2 (granted " +
    "Shield 2), 468.7 (grant ends when the Combat ends).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "defend",
      ruleBasis:
        "ogn-279-298 — 'When you defend here, choose a unit. It gains [Shield 2] " +
        "this combat.' (rules 383.4.e, 403.2, 355.9, 814.2, 468.7)",
      targets: [
        {
          description: "a unit",
          countMin: 1,
          countMax: 1,
          isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
        },
      ],
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        if (targetId === undefined || boardUnit(ctx.state, targetId) === undefined) {
          ctx.log("Fortified Position: target mistargeted — instruction ignored (359.3.e.5)");
          return;
        }
        grantShield(ctx.state, targetId, 2, "untilEndOfCombat", FORTIFIED_POSITION_ENTITY_ID, ctx.item.instanceId);
        ctx.log(`Fortified Position: ${targetId} gains [Shield 2] this combat (468.7)`);
      },
    },
  ],
};

/**
 * Reaver's Row — ogn-285-298 (Origins #285, Common, Colorless).
 * Text: "When you defend here, you may move a friendly unit here to base."
 *
 * "You may" → `optional` (383.3.a): the controller decides at finalization; the
 * engine never assumes the choice. The move to base is a Recall (458.1), which
 * is not a Move, so no "When I move" trigger fires from it.
 */
export const ReaversRow: CardDefinition = {
  entityId: REAVERS_ROW_ENTITY_ID,
  name: "Reaver's Row",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "targeting", "move"],
  supportNotes: [],
  ruleBasis:
    "ogn-285-298; 'When you defend here, you may move a friendly unit here to " +
    "base.' — 383.4.e (defend), 383.3.a / 403.2 (optional, finalization), 355.9, " +
    "458.1 (recall to base is not a Move).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "defend",
      optional: true,
      ruleBasis:
        "ogn-285-298 — 'When you defend here, you may move a friendly unit here to " +
        "base.' (rules 383.3.a, 403.2, 355.9, 458.1)",
      targets: [friendlyUnitHere],
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const unit = targetId ? unitAtBattlefield(ctx.state, targetId) : undefined;
        if (unit === undefined) {
          ctx.log("Reaver's Row: target mistargeted — instruction ignored (359.3.e.5)");
          return;
        }
        recallUnitToBase(ctx.state, unit);
        ctx.log(`Reaver's Row: ${unit.instanceId} moved to base (458.1)`);
      },
    },
  ],
};

/**
 * Durand Memorial — rad-161-167 (RAD, opt-in; NOT in the global census).
 * Text: "When you defend here, choose a unit you control here. Give it [Tank]
 * this combat."
 */
export const DURAND_MEMORIAL_CARD: CardDefinition = {
  entityId: DURAND_MEMORIAL_ENTITY_ID,
  name: "Durand Memorial",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "targeting", "tank", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "rad-161-167; 'When you defend here, choose a unit you control here. Give it " +
    "[Tank] this combat.' — 383.4.e (defend), 403.2 (target choice), 355.9, " +
    "815.1 (granted Tank), 468.7 (grant ends when the Combat ends).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "defend",
      ruleBasis:
        "rad-161-167 — 'When you defend here, choose a unit you control here. Give " +
        "it [Tank] this combat.' (rules 383.3.a, 403.2, 355.9, 815.1, 468.7)",
      targets: [friendlyUnitHere],
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        if (targetId === undefined || unitAtBattlefield(ctx.state, targetId) === undefined) {
          ctx.log("Durand Memorial: target mistargeted — instruction ignored (359.3.e.5)");
          return;
        }
        grantKeyword(ctx.state, targetId, "Tank", "untilEndOfCombat", DURAND_MEMORIAL_ENTITY_ID, ctx.item.instanceId);
        ctx.log(`Durand Memorial: ${targetId} gains [Tank] this combat (468.7)`);
      },
    },
  ],
};

/**
 * Ravenbloom Conservatory — sfd-215-221 (Spiritforged #215, Battlefield).
 * Text: "When you defend here, reveal the top card of your Main Deck. If it's a
 * spell, put it in your hand. Otherwise, recycle it."
 */
export const RAVENBLOOM_CONSERVATORY_ENTITY_ID = "Ravenbloom Conservatory::Battlefield";

/** Deterministic reveal id (replay-stable; 108.7.d: never a fresh random id). */
export function ravenbloomRevealId(chainItemId: string): string {
  return `ravenbloom-conservatory:${chainItemId}`;
}

/**
 * Resolve the printed clause for the defending player (`playerId`, the
 * controller of the defend trigger — 383.3.a "you" = the defender).
 */
export function resolveRavenbloomDefend(ctx: ResolveContext, playerId: PlayerId): void {
  const { state } = ctx;
  const deck = state.players[playerId].mainDeck;
  const top = deck[deck.length - 1];
  if (top === undefined) {
    // 417.4 / 425.1: an empty Main Deck has nothing to reveal.
    ctx.log(`Ravenbloom Conservatory: player ${playerId}'s Main Deck is empty — nothing revealed`);
    return;
  }

  const revealId = ravenbloomRevealId(ctx.item.chainItemId);
  // 425.1 / 425.3.a: snapshot = this one card, top-first.
  const record = revealFromDeck(state, {
    revealId,
    revealingPlayerId: playerId,
    ownerId: playerId,
    sourceEntityId: ctx.item.entityId,
    zone: "mainDeck",
    cardInstanceIds: [top.instanceId],
  });
  try {
    if (!record.cardInstanceIds.length) return;
    if (top.cardType === "Spell") {
      // "put it in your hand": 107.6.f — the owner's hand. Deck → hand of a
      // Spell is not a restricted move (moveCardToZone admits Spell only from
      // trash), so the card is reset for a Non-Board hand object and moved here.
      deck.splice(deck.length - 1, 1);
      top.zone = "hand";
      top.battlefieldIndex = undefined;
      top.attachedToInstanceId = undefined;
      clearMarkedDamage(top);
      top.modifiers = [];
      top.buffs = 0;
      top.exhausted = false;
      top.stunned = false;
      clearEmpowerStacks(top);
      top.hidden = false;
      top.controllerId = top.ownerId;
      state.players[top.ownerId].hand.push(top);
      ctx.log(`Ravenbloom Conservatory: revealed spell ${top.instanceId} — put into hand`);
    } else {
      // 417.1.a / 417.1.c: recycle to the bottom of the owner's Main Deck. The
      // card is spliced out of the deck first: recycleEffect does not remove a
      // card that is still in a Main Deck (removeFromCurrentLocation has no
      // mainDeck case), so it would duplicate it.
      deck.splice(deck.length - 1, 1);
      top.zone = "mainDeck";
      top.battlefieldIndex = undefined;
      top.attachedToInstanceId = undefined;
      clearMarkedDamage(top);
      top.modifiers = [];
      top.buffs = 0;
      top.exhausted = false;
      top.stunned = false;
      clearEmpowerStacks(top);
      top.hidden = false;
      top.controllerId = top.ownerId;
      deck.unshift(top); // bottom = front of the array
      ctx.log(`Ravenbloom Conservatory: revealed non-spell (${top.cardType}) ${top.instanceId} — recycled`);
    }
  } finally {
    // 425.1.a.3 / 424.1.a.3: the Reveal ends with the resolving ability.
    closeDeckReveal(state, revealId);
  }
}

export const RavenbloomConservatory: CardDefinition = {
  entityId: RAVENBLOOM_CONSERVATORY_ENTITY_ID,
  name: "Ravenbloom Conservatory",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "reveal", "recycle"],
  supportNotes: [],
  ruleBasis:
    "sfd-215-221; 'When you defend here, reveal the top card of your Main Deck. " +
    "If it's a spell, put it in your hand. Otherwise, recycle it.' — 383.4.e " +
    "(defend), 383.3.a (defending player is 'you'), 425.1/425.3.a (Reveal + " +
    "snapshot), 425.1.a.3 (Reveal ends with the ability), 107.6.f (hand is the " +
    "owner's), 417.1.a/417.1.c (Recycle to the bottom), 417.4 (empty deck).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "defend",
      ruleBasis:
        "sfd-215-221 — 'When you defend here, reveal the top card of your Main " +
        "Deck. If it's a spell, put it in your hand. Otherwise, recycle it.' " +
        "(rules 383.3.a, 425.3.a, 417.1.a)",
      resolve: (ctx: ResolveContext) => resolveRavenbloomDefend(ctx, ctx.item.controllerId),
    },
  ],
};

/** Register the B4 defend Battlefields into the battlefield domain (idempotent). */
export function registerB4DefendBattlefields(): void {
  if (getCardDefinition(FORTIFIED_POSITION_ENTITY_ID) === undefined) {
    registerBattlefieldCard(FortifiedPosition);
  }
  if (getCardDefinition(REAVERS_ROW_ENTITY_ID) === undefined) {
    registerBattlefieldCard(ReaversRow);
  }
  if (getCardDefinition(RAVENBLOOM_CONSERVATORY_ENTITY_ID) === undefined) {
    registerBattlefieldCard(RavenbloomConservatory);
  }
}

/** RAD opt-in registration for Durand Memorial (idempotent). */
export function registerDurandMemorialRad(): void {
  if (getCardDefinition(DURAND_MEMORIAL_ENTITY_ID) === undefined) {
    registerBattlefieldCard(DURAND_MEMORIAL_CARD);
  }
}
