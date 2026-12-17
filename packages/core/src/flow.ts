/**
 * Round 25 Stream G — Flow (Core Rules 2026-07-16, rule 829).
 *
 *  829.1.a  Flow is present on Spells.
 *  829.1.b  "You may play this from your trash for its flow cost. Then banish
 *           it."
 *  829.1.b.1 Banishing is a DELAYED REPLACEMENT EFFECT: if the spell would
 *           leave the Chain after becoming a finalized Chain Item, and leaving
 *           was not instructed by its own execution, banish it instead.
 *  829.1.b.2 Playing for the Flow cost changes ONLY the source zone; timing
 *           permissions are unchanged.
 *  829.1.c.1 The Flow cost is an alternate cost that replaces the base cost
 *           paid during finalization.
 *
 * Scope boundary (deliberate, no silent simplification):
 *  - This module is the ALTERNATE ENTRY PATH only. It never re-implements the
 *    Process of Play: it borrows the same card definitions, the same
 *    `resolveNewestFinalized` resolution step and the same resources
 *    primitives. The normal hand path in `actions.ts` is untouched.
 *  - the production action path adds a separate `flowPlay` entry from Trash;
 *    ordinary hand plays continue through the existing `playCard` path.
 *  - Flow registers a delayed banish on the finalized spell. The shared chain-exit
 *    path orders competing replacements and places the card before triggers settle.
 *
 * Determinism: no RNG is consumed by the play path. `resolveFlowPlay` forwards
 * the caller's RNG to the normal resolver, so an identical call sequence with
 * an identical seed produces an identical state hash.
 */
import { isImmuneToChooser } from "./targeting-immunity.js";
import { hasEffectiveType } from "./unit-type.js";
import { recordEnemyChoice } from "./enemy-choice-tally.js";
import type {
  ActionResult,
  CardInstance,
  ChainItem,
  GameEvent,
  GameState,
  PlayerId,
  ValidationResult,
} from "./types.js";
import type { CostSpec, TargetSpec } from "./carddefs.js";
import type { Rng } from "./rng.js";
import { getCardDefinition, refuseXSpellOffPlayCard } from "./carddefs.js";
import { hasSpellReactionTiming } from "./spell-timing.js";
import { isClosedState, resolveNewestFinalized } from "./timing.js";
import { executionBindingFor, lockExecutionConfiguration } from "./compiled-execution.js";
import { emitChainItemCreated } from "./rule-events.js";
import { isFacedownCard, isHiddenFromOpponent } from "./hidden.js";
import { UnsupportedRule, moveCardToZone } from "./effects.js";
import { cardPlayLockRejection } from "./play-lock.js";
import { stateHash } from "./rng.js";
import { nextPlayEffects } from "./next-card-discount.js";
import { hasGrantedFlow } from "./ordinary-play-source.js";
import { applyAction, finishAtActionLimit, validateAction, grantedFlowActions, alternateSpellQuote, alternateRepeatElections, paySpellQuote, spellPriceVariants } from "./actions.js";
import { markCardPlayed } from "./legion.js";
import { emitChosenEvents, targetGroupsAreAllPicks } from "./triggers.js";
// Shared Move-destination enumeration (355.4 / 355.4.a) — the SAME helper the
// hand path uses (move-destinations.ts, a leaf module). Importing actions.ts here
// would create an actions <-> flow load-time cycle that changes module evaluation
// order under vitest mocks (AKALI-1 regression, hidden-spell-bone-skewer).
import { captureMoveLocations } from "./effects.js";
import { moveDestinationTuples, validMoveTuple, spellMoveDestinations } from "./move-destinations.js";

/** Error prefix shared by every rejection in this module. */
const PREFIX = "flowPlay";

/**
 * Marker stored in `ChainItem.effectText` (a descriptive, resolution-inert
 * field) so `resolveFlowPlay` can tell a Flow play apart from a normal hand
 * play of the same card. The chain item carries the delayed replacement. The marker remains
 * the identity/audit marker for the alternate entry path and is covered by
 * tests. Nothing in resolution reads `effectText`.
 */
export const FLOW_CHAIN_MARKER = "\n[flow-play]";

/** Is this chain item the result of a Flow play (alternate trash entry)? */
export function isFlowChainItem(item: ChainItem): boolean {
  return item.itemType === "spell" && item.effectText.endsWith(FLOW_CHAIN_MARKER);
}

// ─── Flow cost registry ─────────────────────────────────────
//
// Flow costs are printed per card and are NOT the base cost (829.1.c.1).
// Adding a `flowCost` field to `CardDefinition` would touch every definition
// hash; a small explicit registry keeps the change local to this module and
// lets `cards-flow.ts` own the card data.
//
// Representable today: resource Flow costs (Energy + Power, 829.1.c.2). A
// non-resource cost, and 829.1.c.3's "multiple Flow instances with different
// costs", have no faithful representation here and MUST NOT be registered —
// the card stays explicitly unsupported instead of paying a partial cost.

const flowCosts = new Map<string, CostSpec>();

/** Read-only snapshot for the execution-table fingerprint (execution-table-sources.ts). */
export function flowCostTableEntries(): readonly (readonly [string, CostSpec])[] {
  return [...flowCosts.entries()];
}

/**
 * Register the printed Flow alternate cost for one card entity.
 * Fail-loud on duplicates or malformed costs — never silently overwrite.
 */
export function registerFlowCost(entityId: string, cost: CostSpec): void {
  if (flowCosts.has(entityId)) {
    throw new Error(`${PREFIX}: Flow cost already registered for ${entityId}`);
  }
  for (const field of ["energy", "powerAmount"] as const) {
    const value = cost[field];
    if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
      throw new Error(`${PREFIX}: invalid Flow cost.${field} for ${entityId}: ${String(value)}`);
    }
  }
  flowCosts.set(entityId, { ...cost });
}

/** Does this entity print a Flow cost? */
export function hasFlowCost(entityId: string): boolean {
  return flowCosts.has(entityId);
}

/** Printed Flow cost of an entity, or undefined when it has no Flow. */
export function flowCostOf(entityId: string): CostSpec | undefined {
  const cost = flowCosts.get(entityId);
  return cost === undefined ? undefined : { ...cost };
}

// ─── Permission / cost ──────────────────────────────────────

export interface FlowPlayPermission {
  allowed: boolean;
  error?: string;
}

/**
 * Rule 829.1: may `playerId` play `card` from their Trash for its Flow cost? // RULE-DELETED-IN-1.5: 待语义复核
 *
 * Checks, in rule order:
 *  1. 829.1.a — the card is a Spell.
 *  2. 829.1.b — the card is physically in THIS player's Trash (108.2).
 *  3. the printed Flow cost is registered.
 *  4. 829.1.b.2 — the timing permission is exactly the normal spell gate
 *     (338.1.a.2 Closed State, 347.1 Showdown, 155 Neutral Open Main Phase).
 *
 * Affordability and targets are deliberately NOT checked here: this is the
 * "source/permission" contract reused by both `validateFlowPlay` and the
 * enumeration layer that will be added with the actions.ts integration.
 */
export function flowPlayPermission(
  state: GameState,
  playerId: PlayerId,
  card: CardInstance,
): FlowPlayPermission {
  if (getCardDefinition(card.entityId)?.registrationOnly) {
    return { allowed: false, error: `UnsupportedCard [${card.entityId}]: NOT_IMPLEMENTED` };
  }
  if (state.isGameOver) {
    return { allowed: false, error: `${PREFIX}: the game is over` };
  }
  if (card.cardType !== "Spell") {
    return {
      allowed: false,
      error: `${PREFIX}: Flow is present on Spells only (rule 829.1.a), got "${card.cardType}"`,
    };
  }

  const player = state.players[playerId];
  if (player === undefined) {
    return { allowed: false, error: `${PREFIX}: player ${String(playerId)} does not exist` };
  }
  // 829.1.b "from YOUR trash": identity + physical container + zone agreement.
  if (!player.trash.includes(card)) {
    return {
      allowed: false,
      error: `${PREFIX}: card ${card.instanceId} is not physically in player ${playerId}'s trash (rule 829.1.b)`,
    };
  }
  if (card.zone !== "trash") {
    return {
      allowed: false,
      error: `${PREFIX}: card ${card.instanceId} is in trash but its zone field is "${card.zone}" (state corruption)`,
    };
  }
  if (card.ownerId !== playerId) {
    return {
      allowed: false,
      error: `${PREFIX}: card ${card.instanceId} is owned by player ${card.ownerId}, not player ${playerId} (rule 108.2)`,
    };
  }

  if (!hasFlowCost(card.entityId) && !hasGrantedFlow(state, card)) {
    return {
      allowed: false,
      error: `${PREFIX}: card ${card.entityId} has no registered Flow cost`,
    };
  }

  const def = getCardDefinition(card.entityId);
  if (!def) {
    return {
      allowed: false,
      error: `${PREFIX}: UnsupportedCard [${card.entityId}] — no CardDefinition registered`,
    };
  }

  // 829.1.b.2: no timing change. Mirrors actions.ts::validatePlaySpellAction.
  const reaction = hasSpellReactionTiming(state, playerId, def);
  if (isClosedState(state)) {
    if (!reaction) {
      return {
        allowed: false,
        error: `${PREFIX}: only Reaction spells can be played during a Closed State (rules 338.1.a.2, 159.2.b.2)`,
      };
    }
    if (playerId !== state.priorityHolderId) {
      return { allowed: false, error: `${PREFIX}: only the Priority holder may react (rule 312.1)` };
    }
  } else if (state.activeShowdown !== null) {
    if (!def.timing?.includes("action") && !reaction) {
      return {
        allowed: false,
        error: `${PREFIX}: only Action/Reaction spells can be played during a Showdown (rules 347.1, 313.1.a)`,
      };
    }
    if (playerId !== state.focusHolderId) {
      return { allowed: false, error: `${PREFIX}: only the Focus holder may act during a Showdown (rules 313.4, 347)` };
    }
  } else {
    if (state.phase !== "main") {
      return { allowed: false, error: `${PREFIX}: cannot play Flow spells in "${state.phase}" phase (rule 155)` };
    }
    if (playerId !== state.turnPlayerId) {
      return { allowed: false, error: `${PREFIX}: Flow spells in a Neutral Open State are played on your own turn (rule 155)` };
    }
  }

  return { allowed: true };
}

/**
 * The alternate cost paid for a Flow play (829.1.c.1).
 *
 * Preview the base component of the shared spell quote for the declared choices.
 */
export function flowPlayCost(
  state: GameState,
  playerId: PlayerId,
  card: CardInstance,
  choices: Pick<FlowPlayAction, "grantedFlow" | "targetInstanceIds" | "targetDiscountEnergyIds" | "payRepeat" | "repeatTargetInstanceIds" | "grantedRepeats" | "keywordEnergyCredits"> = {},
): CostSpec | undefined {
  const granted = hasGrantedFlow(state, card) ? getCardDefinition(card.entityId)?.cost : undefined;
  const printed = choices.grantedFlow ? granted : flowCostOf(card.entityId) ?? granted;
  if (!printed) return undefined;
  const quote = alternateSpellQuote(state, { ...choices, player: playerId, instanceId: card.instanceId }, getCardDefinition(card.entityId)!, card, printed);
  const surchargePower = quote.receipt.paidPowerComponents?.surcharge;
  return { ...quote.base, ...(surchargePower && { surchargePower }) };
}

// ─── Validate ───────────────────────────────────────────────

/**
 * A Flow play action: the alternate entry from the owner's Trash (829.1.b).
 */
export interface FlowPlayAction {
  grantedFlow?: true;
  payRepeat?: true;
  targetDiscountEnergyIds?: string[];
  spellPrice?: ValidationResult["spellPrice"];
  grantedRepeats?: import("./types.js").GrantedRepeatElection[];
  repeatTargetInstanceIds?: string[][];
  repeatMoveDestination?: "base" | number;
  repeatBattlefieldChoice?: number;
  keywordEnergyCredits?: number;
  type: "flowPlay";
  player: PlayerId;
  instanceId: string;
  targetInstanceIds?: string[];
  /**
   * 355.4 / 355.4.a — the Move Destination chosen at play time for a card with
   * `requiresMoveDestination` (the first target group's unit is the one moved).
   * Must be absent for every other card.
   */
  moveDestination?: "base" | number;
  moveDestinations?: ("base" | number)[];
}

/**
 * B6 / E12 — which card types a spec's OBJECT candidates may have.
 *
 * Omitted `cardTypes` = `["Unit"]`, i.e. exactly the pre-B6 pool. This is the
 * whole backward-compatibility contract: no existing Flow card declares
 * `cardTypes`, so its candidate list (and therefore every enumerated action)
 * is unchanged byte for byte.
 *
 * A type the engine cannot enumerate as a Board object fails LOUD rather than
 * yielding an empty pool that looks like "no legal targets" (the very假绿 this
 * batch exists to remove). "Battlefield" is such a type: a Battlefield has no
 * `instanceId` (see BattlefieldState), so it is not addressable in the target
 * id space. A card needing one must not be registered until the id space
 */
const FLOW_CANDIDATE_TYPES = new Set(["Unit", "Gear", "Spell", "Rune"]);

function flowCandidateTypes(spec: TargetSpec): readonly string[] {
  const declared = spec.cardTypes ?? ["Unit"];
  for (const type of declared) {
    if (!FLOW_CANDIDATE_TYPES.has(type)) {
      throw new UnsupportedRule(
        "355.9",
        `${PREFIX}: target "${spec.description}" names card type "${type}", which the Flow path cannot ` +
          `enumerate (supported: ${[...FLOW_CANDIDATE_TYPES].join(", ")}). A Battlefield is not a ` +
          `CardInstance and has no target id`,
      );
    }
  }
  return declared;
}

/**
 * B6 / E12 — the Flow target path selects game OBJECTS only (355.7). Player
 * and Zone selections live in a separate id space that this path's
 * enumeration/validation does not model, so they are refused explicitly
 * instead of being handed a card pool that could accidentally look valid.
 */
function assertObjectTargetKind(spec: TargetSpec): void {
  const kind = (spec.targetKind ?? "object") as string;
  if (kind !== "object") {
    throw new UnsupportedRule(
      "355.7",
      `${PREFIX}: target "${spec.description}" uses targetKind "${kind}"; the Flow path supports object ` +
        `selections only`,
    );
  }
}

/**
 * Candidate objects for the supported fixed-count Flow target shape.
 *
 * B6 / E12: the pool is driven by the spec's `cardTypes` (default `["Unit"]`)
 * instead of a hardcoded Unit check, so a spec that names Gear (or Spell) can
 * receive those objects. Board membership is decided by the CONTAINER the card
 * is stored in (`player.base` / `battlefield.units`), with the card's own
 * `zone` required to be a Board zone — an attached Gear physically lives in
 * its controller's base array while reporting the bearer's zone, so container
 * and zone must both be consulted. For a Unit this is exactly the pre-B6
 * predicate (a Unit in `base` has zone "base", one in `units` has zone
 * "battlefield"), so unit-only pools are unchanged.
 *
 * Hidden facedown cards are still removed by the enumerator below before
 * card-specific validation.
 */
function flowTargetCandidates(
  state: GameState,
  playerId: PlayerId,
  spec: TargetSpec,
): CardInstance[] {
  const zones = spec.sourceZones ?? ["board"];
  const types = flowCandidateTypes(spec);
  const candidates: CardInstance[] = [];
  const seen = new Set<string>();
  const add = (card: CardInstance): void => {
    if (seen.has(card.instanceId)) return;
    seen.add(card.instanceId);
    candidates.push(card);
  };
  // 108.3 / 355.9.a.1: only Base / Battlefield are Board zones; the Champion
  // Zone is Non-Board and never appears as a candidate here.
  const isBoardZone = (card: CardInstance): boolean =>
    card.zone === "base" || card.zone === "battlefield";

  if (zones.includes("board")) {
    for (const player of state.players) {
      if (types.includes("Rune")) for (const rune of player.runeBoard) add(rune);
      for (const card of player.base) {
        if (types.some(type => hasEffectiveType(card, type)) && isBoardZone(card)) add(card);
      }
    }
    for (const battlefield of state.battlefields) {
      for (const card of battlefield.units) {
        if (types.some(type => hasEffectiveType(card, type)) && isBoardZone(card)) add(card);
      }
    }
  }
  if (zones.includes("trash")) {
    for (const card of state.players[playerId].trash) {
      // Pre-B6 trash pools were unfiltered (sourceZones documented `isValid`
      // as the authority there), so the type restriction is applied ONLY when
      // a spec declares it explicitly — otherwise a legacy trash-targeting
      // Flow card would lose candidates it used to see.
      if (spec.cardTypes !== undefined && !types.includes(card.cardType)) continue;
      add(card);
    }
  }
  if (zones.includes("allTrashes")) {
    for (const player of state.players) {
      for (const card of player.trash) {
        if (spec.cardTypes !== undefined && !types.includes(card.cardType)) continue;
        add(card);
      }
    }
  }
  return candidates;
}

/**
 * Enumerate target sets accepted by Flow's supported target shape.
 *
 * Shape contract (unchanged for every single-group card): the flat list is in
 * GROUP ORDER — group 1's targets, then group 2's, … — which is exactly the
 * order `ChainItem.targetInstanceIds` and the card's `resolve` already read.
 * A single-group card therefore produces the identical flat list it always
 * did, so no existing action shape moves.
 *
 * Per-group counts must be fixed (countMin === countMax); a variable count is
 * still rejected rather than silently enumerated as a subset (355.8).
 */
function enumerateFlowTargetSets(
  state: GameState,
  def: NonNullable<ReturnType<typeof getCardDefinition>>,
  playerId: PlayerId,
): string[][] {
  if (def.targets.length === 0) return [[]];
  const last = def.targets.length - 1;
  for (let gi = 0; gi < def.targets.length; gi++) {
    const spec = def.targets[gi]!;
    assertObjectTargetKind(spec);
    flowCandidateTypes(spec); // unsupported cardTypes fails loud, not empty
    // 355.8: only the FINAL group may vary in count. A variable group followed
    // by another group leaves the flat, group-ordered target list ambiguous.
    if (spec.countMin !== spec.countMax && gi !== last) return [];
  }

  const results: string[][] = [];
  const enumerateGroup = (groupIndex: number, allChosen: string[]): void => {
    if (groupIndex >= def.targets.length) {
      results.push([...allChosen]);
      return;
    }
    const spec = def.targets[groupIndex]!;
    if (spec.countMax === 0) {
      enumerateGroup(groupIndex + 1, allChosen);
      return;
    }
    const candidates = flowTargetCandidates(state, playerId, spec);
    const choose = (start: number, chosen: string[]): void => {
      // 355.8: any size within [countMin, countMax] completes the group. A
      // fixed-count group (countMin === countMax) completes only at countMax,
      // exactly as before, so existing action lists are unchanged.
      if (chosen.length >= spec.countMin) {
        enumerateGroup(groupIndex + 1, [...allChosen, ...chosen]);
      }
      if (chosen.length === spec.countMax) return;
      for (let i = start; i < candidates.length; i++) {
        const candidate = candidates[i]!;
        const id = candidate.instanceId;
        if (isHiddenFromOpponent(state, id, playerId)) continue;
        if (isFacedownCard(state, id)) continue;
        // 355.9: a set never repeats a member. Across groups a repeat is only
        // legal when THIS group's spec explicitly opts in (the same rule the
        // hand path applies in actions.ts::validateTargetChoice).
        if (allChosen.includes(id) && spec.allowDuplicateAcrossGroups !== true) continue;
        if (isImmuneToChooser(state, id, playerId)) continue;
        if (!spec.isValid(state, id, chosen, playerId)) continue;
        if (
          spec.isValidInGroupContext &&
          !spec.isValidInGroupContext(state, id, chosen, [...allChosen, ...chosen], playerId)
        ) {
          continue;
        }
        choose(i + 1, [...chosen, id]);
      }
    };
    choose(0, []);
  };
  enumerateGroup(0, []);
  return results;
}

/**
 * Enumerate playable Flow actions from this player's own Trash. This remains
 * separate from the ordinary hand enumerator; each emitted action is checked
 * by the same permission, affordability and target validator used at dispatch.
 */
export function getFlowPlayActions(state: GameState, playerId: PlayerId): FlowPlayAction[] {
  const player = state.players[playerId];
  if (!player || state.isGameOver) return [];

  const actions: FlowPlayAction[] = [];
  for (const card of player.trash) {
    if (!flowPlayPermission(state, playerId, card).allowed) continue;
    if (hasGrantedFlow(state, card)) {
      for (const { payRepeat, ...play } of grantedFlowActions(state, playerId, card)) {
        const action = { ...play, type: "flowPlay" as const, grantedFlow: true as const, ...(payRepeat && { payRepeat: true as const }) };
        if (validateFlowPlay(state, action).valid) actions.push(action);
      }
    }
    const cost = flowCostOf(card.entityId);
    if (!cost) continue;
    const def = getCardDefinition(card.entityId);
    if (!def) continue;

    const targetSets = enumerateFlowTargetSets(state, def, playerId);
    const elections = alternateRepeatElections(state, playerId, def, targetSets);
    const offer = (action: FlowPlayAction) => {
      for (const election of [{}, ...elections]) {
        for (const { play, quote } of spellPriceVariants({ ...action, ...election }, play => alternateSpellQuote(state, play, def, card, cost))) {
          if (!quote.error && checkFlowPlay(state, play, quote).valid) actions.push(play);
        }
      }
    };
    for (const targetInstanceIds of targetSets) {
      if (def.moveTargetCount !== undefined) {
        for (const moveDestinations of moveDestinationTuples(state, targetInstanceIds, def.moveTargetCount)) {
          const action: FlowPlayAction = { type: "flowPlay", player: playerId, instanceId: card.instanceId, targetInstanceIds, moveDestinations };
          offer(action);
        }
        continue;
      }
      const destinations: Array<"base" | number | undefined> =
        def.requiresMoveDestination
          ? spellMoveDestinations(state, def, targetInstanceIds, playerId)
          : [undefined];
      for (const moveDestination of destinations) {
        const action: FlowPlayAction = {
          type: "flowPlay",
          player: playerId,
          instanceId: card.instanceId,
          ...(targetInstanceIds.length > 0 ? { targetInstanceIds } : {}),
          ...(moveDestination !== undefined ? { moveDestination } : {}),
        };
        offer(action);
      }
    }
  }
  return actions;
}

/**
 * Rule 355.8/355.9 targeting for the Flow path.
 *
 * The flat `chosen` list is in GROUP ORDER (group 1, then group 2, …). Each
 * group is validated independently against its own `countMin/countMax`,
 * `isValid` and `isValidInGroupContext`; the same per-group rules the hand
 * path applies in `actions.ts::validateTargetChoice`, so no new targeting
 * semantics are invented here.
 *
 * 355.9: the chosen targets form a SET — the same object may not be chosen by
 * two groups unless that group's spec explicitly opts in via
 * `allowDuplicateAcrossGroups` (only printed cards that repeat a clause, such
 * as Falling Star, need that). No Flow card opts in today, so "one entity per
 * action" is the enforced default.
 *
 * Fixed per-group counts only: a variable count stays explicitly unsupported
 * rather than being validated as a subset of its own range.
 */
function validateFlowTargets(
  state: GameState,
  def: NonNullable<ReturnType<typeof getCardDefinition>>,
  chosen: readonly string[],
  playerId: PlayerId,
): ValidationResult {
  if (def.targets.length === 0) {
    return chosen.length === 0
      ? { valid: true }
      : { valid: false, error: `${def.name} takes no targets (rule 355.9)` };
  }
  const last = def.targets.length - 1;
  for (let gi = 0; gi < def.targets.length; gi++) {
    const groupSpec = def.targets[gi]!;
    // B6: a spec the Flow path cannot represent is a VALIDATION failure too —
    // the same card must not pass through the validate door what the
    // enumerator refuses to open.
    try {
      assertObjectTargetKind(groupSpec);
      flowCandidateTypes(groupSpec);
    } catch (error) {
      return { valid: false, error: (error as Error).message };
    }
    // 355.8: only the final group may vary (see enumerateFlowTargetSets).
    if (groupSpec.countMin !== groupSpec.countMax && gi !== last) {
      return {
        valid: false,
        error: `${PREFIX}: ${def.name} group ${gi + 1} has a variable target count — only the final target group may vary on the Flow path (rule 355.8)`,
      };
    }
  }

  // Fixed groups occupy exactly countMin slots; the final group takes whatever
  // remains and must fall inside its own [countMin, countMax] range (355.8).
  const fixedTotal = def.targets.slice(0, last).reduce((sum, spec) => sum + spec.countMin, 0);
  const lastSpec = def.targets[last]!;
  const lastCount = chosen.length - fixedTotal;
  if (lastCount < lastSpec.countMin || lastCount > lastSpec.countMax) {
    if (def.targets.length === 1) {
      return {
        valid: false,
        error:
          lastSpec.countMin === lastSpec.countMax
            ? `${def.name} requires ${lastSpec.countMin} target(s) — "${lastSpec.description}" (got ${chosen.length}) (rule 355.8)`
            : `${def.name} requires ${lastSpec.countMin} to ${lastSpec.countMax} target(s) — "${lastSpec.description}" (got ${chosen.length}) (rule 355.8)`,
      };
    }
    const totalMin = fixedTotal + lastSpec.countMin;
    const totalMax = fixedTotal + lastSpec.countMax;
    return {
      valid: false,
      error:
        totalMin === totalMax
          ? `${def.name} requires ${totalMin} target(s) across ${def.targets.length} groups (got ${chosen.length}) (rule 355.8)`
          : `${def.name} requires ${totalMin} to ${totalMax} target(s) across ${def.targets.length} groups (got ${chosen.length}) (rule 355.8)`,
    };
  }
  const groupCounts = def.targets.map((spec, gi) => (gi === last ? lastCount : spec.countMin));

  const allChosen: string[] = [];
  let offset = 0;
  for (let gi = 0; gi < def.targets.length; gi++) {
    const spec = def.targets[gi]!;
    const groupTargets = chosen.slice(offset, offset + groupCounts[gi]!);
    const prefix: string[] = [];
    for (const target of groupTargets) {
      if (prefix.includes(target)) {
        return { valid: false, error: "Duplicate targets are not allowed (rule 355.9)" };
      }
      // 355.9: cross-group repeats are illegal unless the group opts in.
      if (allChosen.includes(target) && spec.allowDuplicateAcrossGroups !== true) {
        return {
          valid: false,
          error: `Duplicate target ${target} across target groups is not allowed (rule 355.9)`,
        };
      }
      if (isHiddenFromOpponent(state, target, playerId)) {
        return { valid: false, error: `Hidden card ${target} cannot be chosen by an opponent (rules 355.9.a.3, 106.4)` };
      }
      if (isFacedownCard(state, target)) {
        return { valid: false, error: `Facedown card ${target} is not a Unit target (rules 355.9.a.3, 422.3)` };
      }
      if (isImmuneToChooser(state, target, playerId)) {
        return { valid: false, error: `${target} can't be chosen by enemy spells and abilities (targeting immunity)` };
      }
      if (!spec.isValid(state, target, prefix, playerId)) {
        return { valid: false, error: `Invalid target ${target} for "${spec.description}" (rule 355.9)` };
      }
      if (spec.isValidInGroupContext) {
        // `allChosen` = targets of the previous groups; `prefix` = this
        // group's earlier picks. The candidate itself is excluded from both,
        // matching actions.ts so the cross-group uniqueness check can pass.
        if (!spec.isValidInGroupContext(state, target, prefix, [...allChosen, ...prefix], playerId)) {
          return {
            valid: false,
            error: `Invalid target ${target} for "${spec.description}" (cross-group constraint, rule 355.9)`,
          };
        }
      }
      prefix.push(target);
    }
    allChosen.push(...prefix);
    offset += groupCounts[gi]!;
  }
  return { valid: true };
}

/**
 * Validate a Flow play. Pure: no mutation.
 *
 * Bind the chosen targets (355.8/355.9) before judging the alternate cost (829.1.c).
 */
export function validateFlowPlay(state: GameState, action: FlowPlayAction): ValidationResult {
  if (action.grantedFlow) return validateAction(state, { ...action, type: "playCard" });
  const { quote, ...validation } = checkFlowPlay(state, action);
  return validation;
}

type FlowQuote = ReturnType<typeof alternateSpellQuote>;

function checkFlowPlay(state: GameState, action: FlowPlayAction, offered?: FlowQuote): ValidationResult & { quote?: FlowQuote } {
  const player = state.players[action.player];
  if (player === undefined) {
    return { valid: false, error: `${PREFIX}: player ${String(action.player)} does not exist` };
  }
  // Brynhir Thundersong (350.1, 383.4.a.1, 317.2.c): the shared play-lock judgement lives at this public entry.
  const lockError = cardPlayLockRejection(state, action.player, { instanceId: action.instanceId });
  if (lockError !== undefined) return { valid: false, error: lockError };
  const card = player.trash.find((c) => c.instanceId === action.instanceId);
  if (!card) {
    return {
      valid: false,
      error: `${PREFIX}: card ${action.instanceId} is not in player ${action.player}'s trash (rule 829.1.b)`,
    };
  }

  const permission = flowPlayPermission(state, action.player, card);
  if (!permission.allowed) {
    return { valid: false, error: permission.error };
  }

  const def = getCardDefinition(card.entityId)!;
  const cost = flowCostOf(card.entityId);
  if (!cost) {
    // flowPlayPermission already rejected this; defensive only.
    return { valid: false, error: `${PREFIX}: card ${card.entityId} has no registered Flow cost` };
  }

  const targets = action.targetInstanceIds ?? [];
  if (def.moveTargetCount !== undefined ? !validMoveTuple(state, targets, def.moveTargetCount, action.moveDestinations) : action.moveDestinations !== undefined) {
    return { valid: false, error: "Invalid independent Move destinations (355.4)" };
  }
  const targetValidation = validateFlowTargets(state, def, targets, action.player);
  const quote = offered ?? alternateSpellQuote(state, action, def, card, cost);
  const price = quote.spellPrice ? { spellPrice: quote.spellPrice } : {};
  if (!targetValidation.valid) return { ...targetValidation, ...price };

  // 355.4 / 355.4.a — a Move Destination is a play-time choice for cards that
  // move units. The hand and Flow paths share the same legal destinations.
  if (def.requiresMoveDestination) {
    const destination = action.moveDestination;
    if (destination === undefined) {
      return {
        valid: false,
        error: `${def.name} requires choosing a Move destination — "base" or a battlefield index (rule 355.4)`,
      };
    }
    if (!spellMoveDestinations(state, def, targets, action.player).includes(destination)) {
      return {
        valid: false,
        error: `${def.name}: Move destination ${String(destination)} is not a legal Move destination for the chosen unit (rules 355.4, 355.4.a)`,
      };
    }
  } else if (action.moveDestination !== undefined) {
    return { valid: false, error: `${def.name} takes no Move destination (rule 355.4)` };
  }

  if (action.payRepeat || action.grantedRepeats) {
    if (!nextPlayEffects(state, action.player, "Spell").some(effect => effect.repeatAtBaseCost) || action.payRepeat && def.repeatCost?.discardCost ||
      !action.payRepeat && (action.repeatTargetInstanceIds || action.keywordEnergyCredits !== undefined)) return { valid: false, error: "No matching Repeat election" };
    if (action.repeatTargetInstanceIds) {
      if (action.repeatTargetInstanceIds.length !== 1) return { valid: false, error: "Expected one Repeat target set" };
      const checked = validateFlowTargets(state, def, action.repeatTargetInstanceIds[0]!, action.player);
      if (!checked.valid) return { ...checked, ...price };
    }
  } else if (action.repeatTargetInstanceIds || action.keywordEnergyCredits !== undefined) {
    return { valid: false, error: "Repeat was not elected" };
  }
  return quote.error ? { valid: false, error: `Flow cost: ${quote.error}`, ...price } : { valid: true, quote, ...price };
}

// ─── Apply ──────────────────────────────────────────────────

/**
 * Play a Spell from Trash for its Flow cost (829.1). // RULE-DELETED-IN-1.5: 待语义复核
 *
 * Mirrors the contract of `applyAction`:
 *  - invalid action → the ORIGINAL state reference, no events, error message;
 *  - valid action   → a NEW deep-cloned state with the card on the Chain as a
 *    Finalized Chain Item, the alternate cost paid, Priority with its
 *    controller, and one audit event.
 *
 * The card is NOT resolved here. The production action path lets the normal
 * Priority passes resolve it; `resolveFlowPlay` remains available to contract
 * callers that explicitly drive this Flow item.
 */
export function applyFlowPlay(state: GameState, action: FlowPlayAction, _rng: Rng): ActionResult {
  if (action.grantedFlow) return applyAction(state, { ...action, type: "playCard" }, _rng);
  const validation = checkFlowPlay(state, action);
  if (!validation.valid) {
    return { state, events: [], error: validation.error };
  }

  const newState: GameState = structuredClone(state);
  lockExecutionConfiguration(newState, state.executionConfig);
  newState.totalActions++;
  if (newState.totalActions > newState.maxActions) {
    return finishAtActionLimit(newState);
  }

  const player = newState.players[action.player];
  const trashIndex = player.trash.findIndex((c) => c.instanceId === action.instanceId);
  if (trashIndex < 0) {
    // Unreachable after validation; a vanishing card is a bookkeeping defect.
    throw new Error(`${PREFIX}: card ${action.instanceId} vanished from trash between validate and apply`);
  }
  const card = player.trash[trashIndex]!;
  const def = getCardDefinition(card.entityId)!;
  refuseXSpellOffPlayCard(def, "a flow play from the Trash");
  const quote = validation.quote!;

  // 20X/203.1: cost is paid before the card enters the Chain. Payment is
  // all-or-nothing, so a failure leaves Trash and the Chain untouched.
  paySpellQuote(newState, action.player, def, quote);

  // ── Move Trash → Chain (354/359.3.a) ──────────────────────
  player.trash.splice(trashIndex, 1);
  card.zone = "chain";
  card.battlefieldIndex = undefined;

  newState.finalizationCounter++;
  newState.chainItemIdCounter++;
  const item: ChainItem = {
    executionBindingId: executionBindingFor(newState, card.entityId).bindingId,
    chainItemId: `chain-${newState.chainItemIdCounter}`,
    instanceId: card.instanceId,
    entityId: card.entityId,
    controllerId: action.player,
    itemType: "spell",
    // Descriptive only — resolution never reads this field. The marker is how
    // the resolver recognises the alternate entry path.
    effectText: `${def.ruleBasis}${FLOW_CHAIN_MARKER}`,
    // 829.1.b.1: the delayed replacement destination. timing.ts applies it at
    // the ordinary 359.3.d Trash step, before triggered abilities settle.
    chainExitReplacements: [{ destination: "banishment", sourceEntityId: card.entityId, sourceKey: card.instanceId }],
    playOriginZone: "trash",
    pending: false,
    resolved: false,
    status: "finalized",
    targetInstanceIds: [...(action.targetInstanceIds ?? [])],
    targetChainItemIds: [],
    repeatPaid: action.payRepeat === true,
    ...(action.repeatTargetInstanceIds && { repeatTargets: action.repeatTargetInstanceIds.map(set => [...set]) }),
    // 829.1.c.1: the ALTERNATE cost actually paid — never the base cost.
    ...quote.receipt,
    // 355.4: the chosen Move Destination, read by the card's resolve (absent
    // for every card without a Move destination, so their items are unchanged).
    ...(action.moveDestinations && { moveDestinations: [...action.moveDestinations] }),
    ...((action.moveDestinations || def.requiresMoveDestination === "group") && { targetLocationSnapshots: captureMoveLocations(newState, action.targetInstanceIds ?? []) }),
    ...(action.moveDestination !== undefined ? { moveDestination: action.moveDestination } : {}),
    finalizedOrder: newState.finalizationCounter,
    card,
  };
  newState.chain.push(item);
  recordEnemyChoice(newState, item);
  // Irelia - Fervent / Blade Dancer: a Flow play's targets are chosen as it is put on the Chain (355.5 / 355.7);
  // a Pick (selectionMode "picks") is not a choice.
  if (!targetGroupsAreAllPicks(def.targets)) emitChosenEvents(newState, item);

  emitChainItemCreated(newState, item, action.payRepeat || action.grantedRepeats ? quote.creationEventCost : quote.base);

  markCardPlayed(newState, action.player, card.instanceId, card.entityId);
  // 339.1 / 347.2.a: a new item resets the pass sequences.
  newState.chainPassSequence = [];
  if (newState.activeShowdown !== null) {
    newState.showdownPassSequence = [];
  }
  // 337.4: the caster has Priority in the resulting Closed State.
  newState.priorityHolderId = action.player;

  if (newState.recordEvents === false) return { state: newState, events: [] };
  const cost = quote.base;
  const deflectTax = quote.receipt.paidPowerComponents?.deflect ?? 0;
  const event: GameEvent = {
    turnCount: newState.turnCount,
    playerId: action.player,
    actionType: "flowPlay",
    description: `Player ${action.player} played ${def.name} from trash for its Flow cost (${cost.energy}E${cost.powerAmount > 0 ? ` + ${cost.powerAmount} ${cost.powerDomain}P` : ""})${deflectTax > 0 ? ` and paid ${deflectTax} Universal Power for Deflect` : ""}; it will be banished (rule 829.1)`, // RULE-DELETED-IN-1.5: 待语义复核
    stateHash: stateHash(newState),
    timestamp: newState.totalActions,
  };
  return { state: newState, events: [event] };
}

// ─── Resolve + delayed banish ───────────────────────────────

export interface FlowResolveResult {
  chainItemId: string;
  /** True when rule 340.1 resolution completed. */
  resolved: boolean;
  /** True when resolution paused (e.g. a cost within the instruction). */
  paused: boolean;
  /** True when the card was moved from Trash to Banishment (829.1.b.1). */
  banished: boolean;
}

/**
 * Apply 829.1.b.1 after the normal resolver has removed this item from the
 * Chain. `timing.ts::resolveNewestFinalized` already places a banishment-
 * destination card in Banishment at the 359.3.d step, so this is an IDEMPOTENT
 * safety net: it returns true when the card is already banished and never
 * moves a card twice. Older serialized items can carry the single destination.
 */
export function applyFlowDelayedBanish(state: GameState, item: ChainItem): boolean {
  if (item.chainExitReplacements) return !state.chain.includes(item) && item.card?.zone === "banishment";
  if (item.resolveDestination !== "banishment" || state.chain.includes(item)) return false;
  const card = item.card;
  if (!card) {
    throw new Error(`${PREFIX}: resolved Flow chain item ${item.chainItemId} has no card reference`);
  }
  if (card.zone === "banishment") return true;
  if (card.zone !== "trash") return false;

  const owner = state.players[card.ownerId];
  const trashIndex = owner.trash.indexOf(card);
  if (trashIndex < 0) {
    throw new Error(
      `${PREFIX}: resolved Flow card ${card.instanceId} is marked "trash" but is not in player ${card.ownerId}'s trash (state corruption)`,
    );
  }
  // R84 — reuse the ONE zone-move primitive (428.1/428.2) instead of writing
  // the zone field and pushing into `banishment` locally: the banish is
  // owner-routed (108.6.a/b), gets the shared 124.1/124.2 reset, and records
  // the `BanishRecord` a "When this is banished" trigger needs. Timing and
  // source semantics are unchanged: this still runs only after the resolving
  // item left the Chain with the card sitting in its owner's Trash.
  moveCardToZone(state, card, "banishment", { banishSource: "flow-delayed" });
  return true;
}

/**
 * Resolve one Flow chain item and apply its delayed banish (829.1.b.1).
 *
 * MUST be called with the `chainItemId` returned on `state.chain` by
 * `applyFlowPlay`; it cannot be inferred from the card alone because the same
 * card may also be played normally from hand.
 *
 * Order:
 *  1. resolve through the REAL `timing.ts::resolveNewestFinalized` (no
 *     duplicated resolution engine);
 *  2. if the item is still on the Chain, resolution paused — nothing leaves,
 *     nothing is banished (call again after the pause is settled);
 *  3. if the card landed in its owner's Trash, apply the delayed replacement:
 *     Trash → Banishment.
 *
 * If resolution throws, the error propagates and NOTHING is banished (the
 * caller can retry the paused/failed item). This is the "interrupted
 * resolution" contract.
 */
export function resolveFlowPlay(
  state: GameState,
  chainItemId: string,
  rng?: Rng,
): FlowResolveResult {
  const item = state.chain.find((c) => c.chainItemId === chainItemId);
  if (!item) {
    throw new Error(`${PREFIX}: chain item ${chainItemId} is not on the chain`);
  }
  if (!isFlowChainItem(item)) {
    throw new Error(`${PREFIX}: chain item ${chainItemId} was not created by applyFlowPlay`);
  }
  const newest = state.chain[state.chain.length - 1];
  if (newest !== item) {
    throw new Error(`${PREFIX}: chain item ${chainItemId} is not the newest finalized item (rule 340.1)`);
  }

  resolveNewestFinalized(state, rng);

  if (state.chain.includes(item)) {
    // Resolution paused (355.10.c.1 cost within the instruction). The card is
    // still on the Chain; the delayed replacement has not triggered.
    return { chainItemId, resolved: false, paused: true, banished: false };
  }

  return {
    chainItemId,
    resolved: true,
    paused: false,
    banished: applyFlowDelayedBanish(state, item),
  };
}

/**
 * Guard used by callers that try to bypass the Flow-aware `applyAction` or
 * `resolveFlowPlay` paths and call timing resolution directly. Such a direct
 * call would leave the card in Trash because delayed replacement is applied
 * by the caller after the shared resolver returns.
 */
export function assertNotFlowResolutionBypass(state: GameState, chainItemId: string): void {
  const item = state.chain.find((c) => c.chainItemId === chainItemId);
  if (item && isFlowChainItem(item)) {
    throw new UnsupportedRule(
      "829.1.b.1",
      `Flow chain item ${chainItemId} must use applyAction's Flow-aware priority path or flow.ts::resolveFlowPlay so its delayed banish is applied`,
    );
  }
}
