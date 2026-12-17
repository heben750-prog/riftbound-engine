/**
 * [Quick-Draw] Gear timing (Round 41, WP-A).
 *
 * AUTHORITATIVE SOURCE — Core Rules 2026-07-16, rule 819 (Quick-Draw), quoted
 * verbatim:
 *   819.       Quick-Draw
 *   819.1.     Quick-Draw is a Triggered Ability keyword. It is also a
 *              Permissive keyword.
 *   819.1.a.   Quick-Draw is present on Gear with Equip abilities.
 *   819.1.b.   Cards with Quick-Draw have Reaction inherently.
 *   819.1.c.   Quick-Draw allows cards to be played and Attached using
 *              Reaction timing.
 *   819.1.d.   Quick-Draw is functionally short for "[Reaction]" and "When you
 *              play this, attach it to a Unit you control."
 *   819.2.     Multiple instances of Quick-Draw do not trigger separately and
 *              have no effect beyond the first.
 * (Also 150.3: Equipment can have the Equip or Quick-Draw keywords.)
 *
 * Its permissions are therefore derived from:
 *  - 819.1.b / 813.1.b / 813.1.c.1 / 813.2: [Reaction] grants Action
 *    permissions, may be played during Closed States on any player's turn, and
 *    is inclusive of Showdowns and every other timing.
 *  - 819.1.c / 819.1.d: the play is Reaction-timed AND carries the attach.
 *  - 818.2 / 818.3: once attached, the Unit is the Gear's bearer (Equipped).
 *  - 148.1.a.1: Gear are otherwise played to Base only; the printed
 *    Quick-Draw clause attaches AFTER the play, so Base remains the entry zone.
 *  - 149.1: Gear enter play Ready (they are not exhausted by the play).
 *  - 337.2 / 337.4 / 340.2.a: Gear are not Chain items; once the play is
 *    finished, Priority/Focus settle through `settleReactionWindowTiming`.
 *  - 355.8 "Make Relevant Choices": the unit the Gear will be attached to is
 *    chosen WHEN THE CARD IS PLAYED, so it travels on the `playCard` action as
 *    `targetInstanceIds: [unitInstanceId]`. No pending-selection state exists.
 *  - 359.3.e: an instruction whose choice cannot be made is ignored. Hence,
 *    when the player controls no Unit, the play is still legal as a Base play
 *    and the attach clause is ignored (documented reading; the Gear stays at
 *    Base).
 *
 * SCOPE: pure judgement + enumeration. Cost payment, placement, attach and
 * settlement stay in `actions.ts` / `gear.ts` (attachCardToUnit is reused — no
 * attach logic is duplicated here). The Reaction window truth source is
 * `ambush.ts::getAmbushReactionWindow` (single source, shared with Round 40's
 * printed-[Reaction] Units).
 *
 * Round 50 WP-B additions (still rule 819):
 *  - `quickDrawKeywordCount` — 819.2 duplicate instances are counted, and the
 *    permission still collapses to one (`.some` in `isQuickDrawGear`).
 *  - SFERRATA-20260113-09 grants the characteristic to owned Equipment everywhere.
 *    Timing, source-zone permission and attachment targets are checked on play.
 */

import { ordinaryPlayCards } from "./ordinary-play-source.js";
import { isUnitInstance } from "./unit-type.js";
import type {
  Action,
  CardInstance,
  GameState,
  PlayerId,
  ValidationResult,
} from "./types.js";
import { getAmbushReactionWindow } from "./ambush.js";
import { getCardDefinition } from "./carddefs.js";
import { hasKeyword } from "./effects.js";
import { registerTaggedKeywordGrant, taggedKeywordsFor } from "./tagged-keyword-grant.js";
import { baseUnitsControlledBy } from "./base-control.js";
import { rulesTextSources } from "./copyable-keywords.js";

declare module "./types.js" {
  interface CardInstance {
    /** Derived snapshot for callers without a GameState. Rules consumers read the live characteristic. */
    quickDrawGranted?: boolean;
  }
}

/** Printed [Quick-Draw] instances on the card (819.2: count > 1 is redundant). */
export function quickDrawKeywordCount(card: CardInstance): number {
  return (card.keywords ?? []).filter((keyword) => /^quick-draw$/i.test(keyword.trim())).length;
}

/**
 * Effective Quick-Draw with state, or the most recently materialized value without it.
 */
export function isQuickDrawGear(card: CardInstance, state?: GameState): boolean {
  if (state) return card.cardType === "Gear" && hasKeyword(state, card, "Quick-Draw");
  return card.cardType === "Gear"
    && (quickDrawKeywordCount(card) > 0 || card.quickDrawGranted === true);
}

/**
 * Equipment = Gear with an Equip ability (150.1 / 818.5).
 */
export function isEquipmentGear(card: CardInstance): boolean {
  if (card.cardType !== "Gear") return false;
  const def = getCardDefinition(card.entityId);
  return def?.gear !== undefined && def.gear.equippable !== false;
}

const quickDrawHandGrantors = new Set<string>();

/** Read-only snapshot for the execution-table fingerprint (execution-table-sources.ts). */
export function quickDrawHandGrantorTableEntries(): readonly string[] {
  return [...quickDrawHandGrantors];
}

export function registerQuickDrawGrantor(entityId: string): void {
  if (!entityId) throw new Error("registerQuickDrawGrantor: entityId is required");
  quickDrawHandGrantors.add(entityId);
  registerTaggedKeywordGrant({
    sourceEntityId: "rule:equipment-quick-draw",
    scope: "everywhere",
    keywords: ["Quick-Draw"],
    appliesTo: (state, card) => isEquipmentGear(card) && !!quickDrawGrantSource(state, card.ownerId, card.zone),
  });
}

/** Test isolation / registry reset. */
export function clearQuickDrawHandGrantors(): void {
  quickDrawHandGrantors.clear();
}

export function isQuickDrawHandGrantor(entityId: string): boolean {
  return quickDrawHandGrantors.has(getCardDefinition(entityId)?.entityId ?? entityId);
}

/**
 * The grantor currently on the Board for this player, if any (Base or any
 * Battlefield; a hidden/facedown card is not a Unit and cannot grant, 811.1.c).
 * Deterministic scan order: Base, then battlefields in index order.
 */
export function quickDrawGrantSource(
  state: GameState,
  playerId: PlayerId,
  recipientZone: CardInstance["zone"] = "hand",
): CardInstance | undefined {
  for (const card of baseUnitsControlledBy(state, playerId)) {
    if (isGrantor(state, card, playerId, recipientZone)) return card;
  }
  for (const battlefield of state.battlefields) {
    for (const unit of battlefield.units) {
      if (isGrantor(state, unit, playerId, recipientZone)) return unit;
    }
  }
  return undefined;
}

function isGrantor(state: GameState, card: CardInstance, playerId: PlayerId, recipientZone: CardInstance["zone"]): boolean {
  if (card.cardType !== "Unit" || card.controllerId !== playerId || card.hidden) return false;
  return rulesTextSources(state, card).some(printing => {
    const definition = getCardDefinition(printing);
    return quickDrawHandGrantors.has(definition?.entityId ?? printing)
      && (recipientZone === "hand" || !definition?.quickDrawHandOnlyPrintings?.includes(printing));
  });
}

/**
 * Explicitly materialize snapshots for state-free callers and return the number of changed instances.
 */
export function refreshQuickDrawGrants(state: GameState): number {
  let changed = 0;
  const zones = state.players.flatMap(player => [player.hand, player.mainDeck, player.trash, player.banishment, player.base]);
  for (const field of state.battlefields) zones.push(field.units, field.deployGears ?? [], field.facedownCards ?? []);
  zones.push(state.chain.flatMap(item => item.card ? [item.card] : []));
  for (const zone of zones) {
    for (const card of zone) {
      const next = card.cardType === "Gear" && taggedKeywordsFor(state, card, keyword => /^quick-draw$/i.test(keyword)).length > 0;
      if (!!card.quickDrawGranted === next) continue;
      if (next) card.quickDrawGranted = true;
      else delete card.quickDrawGranted;
      changed++;
    }
  }
  return changed;
}

export { quickDrawGrantSource as quickDrawHandGrantSource, registerQuickDrawGrantor as registerQuickDrawHandGrantor,
  refreshQuickDrawGrants as refreshQuickDrawHandGrants };

/**
 * Units the player controls on the Board (Base + battlefields). A facedown
 * hidden card is not a Unit (811.1.c.1 / 422.3), so it can never be the attach
 * target. The Champion Zone is a Non-Board zone (108.3) and is excluded.
 */
export function quickDrawControlledUnits(state: GameState, playerId: PlayerId): CardInstance[] {
  const player = state.players[playerId];
  if (!player) return [];
  const out: CardInstance[] = [];
  for (const card of player.base) {
    if (isUnitInstance(card) && !card.hidden) out.push(card);
  }
  for (const battlefield of state.battlefields) {
    for (const unit of battlefield.units) {
      if (unit.controllerId === playerId && isUnitInstance(unit) && !unit.hidden) out.push(unit);
    }
  }
  return out;
}

function isControlledUnit(state: GameState, playerId: PlayerId, instanceId: string): boolean {
  return quickDrawControlledUnits(state, playerId).some((unit) => unit.instanceId === instanceId);
}

/**
 * Validate the attach choice carried by a Quick-Draw play (355.8).
 * Absent/empty = the attach clause is not used (legal, 359.3.e). Otherwise it
 * must name EXACTLY ONE Unit the player controls (818.1.c.2 / 818.2).
 */
export function validateQuickDrawAttachTarget(
  state: GameState,
  playerId: PlayerId,
  targetInstanceIds: string[] | undefined,
): ValidationResult {
  const targets = targetInstanceIds ?? [];
  if (targets.length === 0) return { valid: true };
  if (targets.length !== 1) {
    return {
      valid: false,
      error: `[Quick-Draw] attaches to exactly 1 unit you control (got ${targets.length}; printed definition, rule 355.8)`,
    };
  }
  const target = targets[0]!;
  if (!isControlledUnit(state, playerId, target)) {
    return {
      valid: false,
      error: `[Quick-Draw] target ${target} is not a Unit you control (rules 818.1.c.2, 818.2)`,
    };
  }
  return { valid: true };
}

/**
 * Timing + target check for a Quick-Draw Gear played as a Reaction.
 * The window is the shared truth source (813.1.c.1 / 813.2). This is only
 * called when the window timing is Closed/Showdown; both holders are checked
 * inside the window helper (338.1 / 343.1 / 347.1).
 */
export function validateQuickDrawGearTiming(
  state: GameState,
  action: { player: PlayerId; targetInstanceIds?: string[] },
  card: CardInstance,
): ValidationResult {
  const window = getAmbushReactionWindow(state, action.player);
  if (!window.allowed) {
    return {
      valid: false,
      error: `Quick-Draw Gear Reaction is not available (${window.reason}; rules 338.1, 343.1, 347.1)`,
    };
  }
  if (!isQuickDrawGear(card, state)) {
    return {
      valid: false,
      error: `Card ${card.entityId} does not have [Quick-Draw]; it is not Reaction-timed in this window (813.1.c.1)`,
    };
  }
  return validateQuickDrawAttachTarget(state, action.player, action.targetInstanceIds);
}

/**
 * Reaction-window `playCard` Actions for Quick-Draw Gear.
 *
 * One action per (Gear, controlled Unit) carrying that Unit as
 * `targetInstanceIds`. With no controlled Unit the Gear is offered as an
 * ordinary Base play WITHOUT a target: the attach clause is ignored (359.3.e,
 * documented reading) and the Gear simply stays at Base (148.1.a.1).
 * Returns [] outside the Closed/Showdown Reaction window, so the Neutral Open
 * path keeps using `getPlayGearActions` unchanged.
 */
export function getQuickDrawGearActions(
  state: GameState,
  playerId: PlayerId,
  canPay?: (card: CardInstance) => boolean,
): Action[] {
  const window = getAmbushReactionWindow(state, playerId);
  if (!window.allowed || (window.timing !== "closed" && window.timing !== "showdown")) return [];
  const player = state.players[playerId];
  if (!player) return [];

  // Deterministic, duplicate-free candidate set (819.2: a card with several
  // Quick-Draw instances, printed or granted, is still ONE permission).
  const units = quickDrawControlledUnits(state, playerId);
  const quickDrawCards = [...ordinaryPlayCards(state, playerId)].filter(card => isQuickDrawGear(card, state));
  const out: Action[] = [];
  for (const card of quickDrawCards) {
    if (canPay !== undefined && !canPay(card)) continue;
    if (units.length === 0) {
      // 359.3.e: the attach choice cannot be made → the clause is ignored and
      // the Gear is played to Base (148.1.a.1). Explicitly targeted at no unit.
      out.push({ type: "playCard", player: playerId, instanceId: card.instanceId });
      continue;
    }
    const seenUnits = new Set<string>();
    for (const unit of units) {
      if (seenUnits.has(unit.instanceId)) continue;
      seenUnits.add(unit.instanceId);
      out.push({
        type: "playCard",
        player: playerId,
        instanceId: card.instanceId,
        targetInstanceIds: [unit.instanceId],
      });
    }
  }
  return out;
}
