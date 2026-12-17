import { tokenValue } from "./keyword-characteristic.js";
import { rulesTextSources } from "./copyable-keywords.js";
import { hasEffectiveType, isUnitInstance } from "./unit-type.js";
import type { CardInstance, GameState, PlayerId, PlayerState } from "./types.js";
import { findBoardCard } from "./gear.js";
import { availableUniversalPower, payPower } from "./resources.js";
import { getCardDefinition, type DeflectAuraSpec } from "./carddefs.js";
import { UnsupportedRule, keywordCharacteristic } from "./effects.js";
import { legendZoneCardsOf } from "./legend-zone.js";

/**
 * 809.1: Deflect is a Passive Ability keyword formatted as [Deflect] or [Deflect X].
 * When X is omitted, it defaults to 1. Multiple instances of Deflect sum their X.
 * Case-insensitive parsing.
 */
export function deflectValueOf(card: CardInstance): number {
  return tokenValue(card.keywords, "deflect");
}

/**
 * Sum of active temporary Deflect modifiers on a card (rule 809.2).
 *
 * These are granted effects (effects.ts::grantDeflect / modifyDeflect), not
 * printed keywords, so they use the same TemporaryModifier expiry machinery as
 * Might/Assault: "untilEndOfTurn" is cleared at 317.2.c, "whileOnBoard" is
 * cleared when the card enters a Non-Board zone (124.1/124.2). Pure read.
 */
export function deflectModifierValue(card: CardInstance): number {
  let total = 0;
  for (const mod of card.modifiers ?? []) {
    if (mod.stat === "deflect") total += mod.amount;
  }
  return total;
}

/**
 * Round 19 Stream B — "[Level N][>] I have [Deflect X]" contribution (824).
 *
 * While the card's CONTROLLER has at least `atLeast` XP the clause is active
 * (824.1.c) and contributes `amount` Deflect; below it the clause is inactive
 * (824.1.d). Entries are summed in printed order (809.2: multiple Deflect
 * instances sum) and read live on every call — no cached activation state, so
 * an XP gain or loss is reflected by the very next read. A non-Unit card has
 * no Level Deflect field in practice; the helper is card-type agnostic and
 * simply returns 0 when the definition has none.
 */
export function levelDeflectValue(state: GameState, card: CardInstance): number {
  const levels = rulesTextSources(state, card).flatMap(id => getCardDefinition(id)?.levelDeflect ?? []);
  if (!levels.length) return 0;
  const xp = state.players[card.controllerId]?.xp ?? 0;
  let total = 0;
  for (const level of levels) {
    if (xp >= level.atLeast) total += level.amount;
  }
  return total;
}

/**
 * Calculate the effective Deflect value of a board card including static Deflect auras.
 * - Printed Deflect on the card (via `deflectValueOf`).
 * - Temporary Deflect modifiers on the card (`stat: "deflect"`, any duration).
 * - "[Level N][>] I have [Deflect X]" while the controller has N+ XP
 *   (`levelDeflectValue`, rule 824) — summed like any other Deflect source.
 * - Static Deflect granted by sources with `deflectAura` on the board.
 * - friendlyUnits: aura applies to all friendly units of the source's controller (excluding source itself,
 *   unless source itself also printed Deflect; avoids double counting).
 * - otherFriendlyUnitsAtSourceBattlefield: aura applies only when source is at a battlefield, to other
 *   friendly units at the same battlefield. Source leaves battlefield -> immediately expires.
 * - friendlyGear: aura applies to every Gear the source's controller controls (Base, Battlefield,
 *   Deploy Gear), including the source when it is a Gear. Units are not affected.
 * - Multiple aura sources sum additively (rule 809.2); so do printed, temporary
 *   and static sources. The effective value is floored at 0.
 */
export function deflectValueWithAuras(state: GameState, card: CardInstance): number {
  return keywordCharacteristic(state, card, "deflect").value;
}

export function deflectAuraValue(state: GameState, card: CardInstance): number {
  let total = 0;
  // Auras only grant Deflect to Unit or Gear cards. Other targets receive no aura.
  const isGearTarget = hasEffectiveType(card, "Gear");
  const isUnitTarget = isUnitInstance(card);
  if (!isUnitTarget && !isGearTarget) {
    return 0;
  }

  // 809.2: an aura only affects a target its SCOPE reaches. A Unit-only scope
  // ("friendlyUnits" / "otherFriendlyUnitsAtSourceBattlefield") never grants
  // Deflect to a Gear, so for a Gear target such a source is irrelevant and
  // must be skipped — not treated as an unimplemented rule. Only a scope that
  // DOES reach a Gear ("friendlyGear") from a non-Board source is a real gap.
  const auraReachesTarget = (aura: DeflectAuraSpec): boolean =>
    isUnitTarget || (isGearTarget && aura.scope === "friendlyGear");

  // 174.6 / 170.8: a Legend or Battlefield is a passive-ability source. This
  // scan only walks Board cards, so a Deflect aura printed on one of those
  // sources would otherwise be silently skipped — the exact "silent
  // simplification" the project forbids. Declare the gap instead (809.2).
  // Sources whose scope cannot reach this target are out of scope, not gaps.
  for (const player of state.players) {
    const legendDef = getCardDefinition(player.legendZone?.entityId ?? "");
    if (legendDef?.deflectAura && auraReachesTarget(legendDef.deflectAura)) {
      throw new UnsupportedRule(
        "809.2",
        `Deflect aura on Legend Zone source ${player.legendZone.entityId} is not implemented: ` +
          "deflectValueWithAuras only scans Board cards (174.6).",
      );
    }
  }
  for (const bf of state.battlefields) {
    const bfDef = getCardDefinition(bf?.cardEntityId ?? "");
    if (bfDef?.deflectAura && auraReachesTarget(bfDef.deflectAura)) {
      throw new UnsupportedRule(
        "809.2",
        `Deflect aura on Battlefield source ${bf.cardEntityId} is not implemented: ` +
          "deflectValueWithAuras only scans Board cards (170.8).",
      );
    }
  }

  const addFrom = (source: CardInstance, field?: number) => {
    if (source.hidden || source.controllerId !== card.controllerId) return;
    for (const id of rulesTextSources(state, source)) {
      const aura = getCardDefinition(id)?.deflectAura;
      if (!aura || !(aura.scope === "friendlyGear" ? isGearTarget : isUnitTarget)) continue;
      if (aura.scope !== "friendlyGear" && source.instanceId === card.instanceId) continue;
      if (aura.scope === "otherFriendlyUnitsAtSourceBattlefield" &&
        (field === undefined || card.zone !== "battlefield" || (card.battlefieldIndex ?? field) !== field)) continue;
      total += aura.amount;
    }
  };
  for (const player of state.players) {
    for (const source of player.base) addFrom(source);
  }

  for (let bfIndex = 0; bfIndex < state.battlefields.length; bfIndex++) {
    const bf = state.battlefields[bfIndex];
    if (!bf) continue;
    for (const source of [...bf.units, ...(bf.deployGears ?? [])]) {
      addFrom(source, bfIndex);
    }
  }

  return Math.max(0, total);
}

/**
 * Module-level registry for cards/entities whose spell play ignores Deflect while paying costs.
 * (e.g. Decree of Insight: "Ignore [Deflect] while paying this spell's cost.")
 * Scope: ONLY a spell's own play cost. Granted Deflect-ignore (from other
 * effects) is NOT implemented, and triggered/activated abilities never pass a
 * caster entity, so they are always taxed.
 * Not written to GameState / replay / hash.
 */
const deflectIgnoringCardRegistry = new Set<string>();

/** Read-only snapshot for the execution-table fingerprint (execution-table-sources.ts). */
export function deflectIgnoringCardTableEntries(): readonly string[] {
  return [...deflectIgnoringCardRegistry];
}

/** Register an entityId whose spell play ignores Deflect while paying its cost. */
export function registerDeflectIgnoringCard(entityId: string): void {
  deflectIgnoringCardRegistry.add(entityId);
}

/** True when the given caster entity ignores Deflect for its own play cost. */
export function ignoresDeflect(entityId: string | undefined): boolean {
  if (!entityId) return false;
  return deflectIgnoringCardRegistry.has(entityId);
}

/**
 * Locate a Deflect-taxable target by instanceId in ANY of the places a spell or
 * ability can choose it: the Board (base/battlefields, via `findBoardCard`) or
 * a player's Legend Zone (Champion OR created — 174.2.b / 107.4.d.1). Returns
 * the card together with its Deflect Value, so the caller never re-derives it.
 */
function deflectTargetOf(
  state: GameState,
  instanceId: string,
): { card: CardInstance; value: number } | undefined {
  const board = findBoardCard(state, instanceId);
  if (board) return { card: board, value: deflectValueWithAuras(state, board) };
  for (const player of state.players) {
    // Shared container reader: a corrupt Legend Zone throws here rather than
    // silently under-taxing (107.4.d.2).
    const legend = legendZoneCardsOf(player).find((c) => c.instanceId === instanceId);
    if (legend) return { card: legend, value: deflectValueWithAuras(state, legend) };
  }
  return undefined;
}

/**
 * P1b-1 — Battlefields whose static text is "players ignore [Deflect] while
 * paying for spells and abilities choosing something here" (Heisho, ven-158-166).
 * Read live by `deflectIgnoredFor`; same shape as effects.ts::GANKING_BATTLEFIELD_ENTITY_IDS.
 */
export const DEFLECT_IGNORING_BATTLEFIELD_ENTITY_IDS: ReadonlySet<string> = new Set([
  "Heisho Shell of the World::Battlefield",
  "Heisho, Shell of the World::Battlefield",
]);

/**
 * True when the object sits on a Battlefield whose static text ignores Deflect (Unit or Deploy Gear).
 * 435.4: an ATTACHED Gear lives in its controller's Base container but its location is its
 * bearer's — so the bearer's Battlefield decides (`attachedToInstanceId`), never the Gear's own container.
 */
function atDeflectIgnoringBattlefield(state: GameState, instanceId: string): boolean {
  const own = findBoardCard(state, instanceId);
  const locatorId =
    own !== undefined && own.cardType === "Gear" && own.attachedToInstanceId !== undefined
      ? own.attachedToInstanceId
      : instanceId;
  return (state.battlefields ?? []).some((bf) =>
    bf !== undefined
    && DEFLECT_IGNORING_BATTLEFIELD_ENTITY_IDS.has(bf.cardEntityId)
    && (bf.units.some((c) => c.instanceId === locatorId)
      || (locatorId === instanceId && (bf.deployGears ?? []).some((c) => c.instanceId === instanceId))),
  );
}

/**
 * P1b-1 — the target ids whose Deflect a payment ignores (809.1.c / 809.1.d).
 *  - Heisho (both players, any caster): a target at a Heisho Battlefield. Only
 *    the chosen object's own location decides; other Battlefields are unaffected.
 *  - Decree of Insight (source-scoped): when `sourceEntityId` is registered,
 *    every target is ignored (its own cost only; `registerDeflectIgnoringCard`).
 * Pure read. Returns the ignored subset of `targetInstanceIds`; the payer is not
 * consulted, because Heisho is symmetric between the two players.
 */
export function deflectIgnoredFor(
  state: GameState,
  _casterPlayerId: PlayerId,
  targetInstanceIds: readonly string[],
  sourceEntityId?: string,
): ReadonlySet<string> {
  if (ignoresDeflect(sourceEntityId)) return new Set(targetInstanceIds);
  return new Set(targetInstanceIds.filter((tid) => atDeflectIgnoringBattlefield(state, tid)));
}

/**
 * Rule 809.1.c / 809.1.d:
 * Whenever an opponent chooses an object with Deflect as a target for a spell or ability,
 * the controller of that spell/ability must pay X Universal Power for each time that object
 * was chosen.
 *
 * Controller's own choices do not trigger Deflect.
 * Multiple choices of the same target (or repeat executions) trigger Deflect each time.
 * If casterEntityId is provided and ignores Deflect, tax is 0.
 *
 * TARGET LOCATIONS: Board cards first (unchanged), then Legend Zone cards. A
 * legend is a Permanent (174.6) and 809.1.c applies to any Game Object chosen,
 * so a Champion Legend or a created legend (174.2.b) with Deflect is taxed.
 * One target id contributes at most one tax, because the first location that
 * matches wins — a legend can never also be a board card.
 */
export function deflectTaxForTargets(
  state: GameState,
  controllerId: PlayerId,
  targetInstanceIds: readonly string[],
  casterEntityId?: string,
): number {
  const ignored = deflectIgnoredFor(state, controllerId, targetInstanceIds, casterEntityId);
  let tax = 0;
  for (const tid of targetInstanceIds) {
    if (ignored.has(tid)) continue;
    const target = deflectTargetOf(state, tid);
    if (!target) continue;
    if (target.card.controllerId !== controllerId) {
      if (target.value > 0) {
        tax += target.value;
      }
    }
  }
  return tax;
}

/**
 * Lightweight check if player can pay amount of Universal Power (pool + runeBoard).
 */
export function canPayDeflect(player: PlayerState, amount: number): boolean {
  return availableUniversalPower(player) >= amount;
}

/**
 * Pay Deflect tax using Universal Power (rule 809.1.c.1).
 */
export function payDeflect(player: PlayerState, amount: number): boolean {
  if (amount <= 0) return true;
  return payPower(player, "Universal", amount);
}
