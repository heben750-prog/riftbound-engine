/**
 * WP-M · Rules 750–755 — Making New Choices for a Chain Item ("remake").
 *
 * Rule evidence (Core Rules, rule lock core-20261009):
 *  - 750: "Some Game Effects will instruct a player to make new choices for a
 *    finalized item on the chain." → the scope is a FINALIZED ChainItem, not a
 *    card instance and not a pending item.
 *  - 751 / 752: these are the choices normally made during finalization. 752.1
 *    names the remakable kinds: "locations to be played to, modes, destinations,
 *    and targets".
 *  - 753: **ALL** of them, every time — "a player must choose to remake all
 *    choices made for a chain item, even if they choose to make the same choice
 *    that was previously made." A partial re-choice is not a legal choice.
 *  - 753.1: a new choice may not be illegal or lead to an illegal state, "even
 *    if there are no other options".
 *  - 753.2: if the player has NO legal choices, "the instruction to make new
 *    choices is negated." Negated, not ignored — 359.3.e.14.b keeps linked
 *    successor instructions alive, which is exactly the difference between the
 *    two outcomes.
 *  - 753.3: "Restrictions and requirements applied to a chain item will also
 *    apply to new choices made for that chain item" → the item's frozen
 *    `targetRestrictions` (WP-D2) are re-checked against every new target.
 *
 * WHAT THIS MODULE OWNS
 *   The 753 selection model itself: which choices a remake must cover, which
 *   full choice-sets are legal right now, and applying one full answer.
 *
 * WHAT THIS MODULE DOES NOT OWN
 *   - Target enumeration. `actions.ts` owns the single authority on which
 *     object sets a card's `TargetSpec` accepts (355.9), so it REGISTERS that
 *     enumerator here (`registerRemakeTargetEnumerator`). No second
 *     enumeration algorithm exists, so the offered sets and the accepted sets
 *     cannot diverge.
 *   - The `instruction` arm of the effect channel: `makeNewChoicesInstruction`
 *     returns an `Instruction` whose result flows through
 *     `effects.ts::resolveInstructions` into an `InstructionReport`. That is
 *     the only reason `negated` is produced here rather than a plain error.
 */
import type {
  ChainItem,
  GameState,
  PlayerId,
  PendingRemake,
  RemakeChoiceKind,
  RemakeChoiceSet,
} from "./types.js";
import { UnsupportedRule, captureMoveLocations, gainControlOfChainItem, negated, targetRestrictionViolation } from "./effects.js";
import { isDeepStrictEqual } from "node:util";
import { getCardDefinition, type ResolveContext } from "./carddefs.js";
import type { Instruction, InstructionResult } from "./effects.js";
import { findChainItem } from "./effects.js";
import { emitChosenEvents, targetGroupsAreAllPicks } from "./triggers.js";
import { recordRemadeEnemyChoice } from "./enemy-choice-tally.js";

/** 752.1 — the remakable choice kinds, in rules order. */
export const REMAKE_CHOICE_KINDS: readonly RemakeChoiceKind[] = [
  "locations",
  "modes",
  "destinations",
  "targets",
];

/**
 * 753 — validate a declaration before it can ever be offered.
 *
 * A declaration is data on the card; asking for a kind the engine cannot
 * than produce a remake that quietly re-chooses nothing.
 */
export function assertRemakeDeclaration(
  sourceEntityId: string,
  kinds: readonly RemakeChoiceKind[],
): void {
  if (kinds.length === 0) {
    throw new UnsupportedRule(
      "753",
      `${sourceEntityId} declares a remake with no choice kinds — 753 requires remaking ALL choices made for the item`,
    );
  }
  const seen = new Set<RemakeChoiceKind>();
  for (const kind of kinds) {
    if (!REMAKE_CHOICE_KINDS.includes(kind)) {
      throw new UnsupportedRule("752.1", `${sourceEntityId} declares unknown remake choice kind "${kind}"`);
    }
    if (seen.has(kind)) {
      throw new UnsupportedRule("753", `${sourceEntityId} declares remake choice kind "${kind}" twice`);
    }
    seen.add(kind);
  }
}

// ─── Target enumeration registry (owned by actions.ts) ──────────────────────

/**
 * The single authority on which object sets a card's `TargetSpec` accepts
 * (355.9). `actions.ts` registers its own enumerator so remake never grows a
 * parallel targeting model.
 */
export type RemakeTargetEnumerator = (
  state: GameState,
  item: ChainItem,
  chooserId: PlayerId,
  resolvingChainItemId?: string,
) => (RemakeChoiceSet | string[])[];

let targetEnumerator: RemakeTargetEnumerator | undefined;

export function registerRemakeTargetEnumerator(fn: RemakeTargetEnumerator): void {
  targetEnumerator = fn;
}

/** Test/harness escape hatch: drop the registration (never used by a game). */
export function clearRemakeTargetEnumerator(): void {
  targetEnumerator = undefined;
}

// ─── Control-change legality registry (owned by actions.ts) ─────────────────

/**
 * 359.3.e: are the item's CURRENT `targetInstanceIds` still legal targets for
 * its CURRENT controller? `actions.ts` registers the answer from the same
 * `validateTargetChoice` the play path uses (no second legality model). Used
 * by `timing.ts` ONLY for an item whose control was taken (Mystic Reversal):
 * a target the new controller could not have chosen, left un-remade, mistargets.
 */
export type ChainItemTargetLegality = (state: GameState, item: ChainItem) => boolean;

let targetLegality: ChainItemTargetLegality | undefined;

export function registerChainItemTargetLegality(fn: ChainItemTargetLegality): void {
  targetLegality = fn;
}

export function chainItemTargetsLegalForController(state: GameState, item: ChainItem): boolean {
  if (targetLegality === undefined) {
    throw new UnsupportedRule(
      "359.3.e",
      "no chain-item target-legality check is registered - actions.ts must register it before control of a spell can change",
    );
  }
  return targetLegality(state, item);
}

export const TARGETING_EFFECT_NOTE_PREFIX = "targeting-effect:";

// ─── Eligibility (750 / 753.1 / 753.2 / 753.3) ─────────────────────────────

export interface RemakeEligibility {
  /** 750: this item can be remade at all by this player right now. */
  legal: boolean;
  /**
   * 753.2: the item is a legal subject for a remake effect, but NOT ONE full
   * choice-set is available — the instruction to make new choices is negated.
   * Distinct from `legal: false` (no remake is possible at all, e.g. a pending
   * item): negation is the rule's own outcome, an illegal subject is a refusal.
   */
  negated: boolean;
  /** Present only on a refusal; never on `negated` (which is a rule outcome). */
  reason?: string;
  /** Every FULL choice-set the current state allows. Empty iff `negated`. */
  choices: RemakeChoiceSet[];
}

function refusal(reason: string): RemakeEligibility {
  return { legal: false, negated: false, reason, choices: [] };
}

/**
 * 753.1 / 753.3 — filter one enumerated target set through the restrictions
 * that already bind this item. A set with ANY illegal member is illegal as a
 * whole: 753 requires remaking all choices, so a set cannot be "partly legal".
 */
function targetSetViolation(
  state: GameState,
  item: ChainItem,
  targetIds: readonly string[],
): string | undefined {
  // 753.3: restrictions on the chain item travel to the new choices.
  for (const targetId of targetIds) {
    const violation = targetRestrictionViolation(state, item.targetRestrictions, targetId);
    if (violation !== undefined) return violation.reason;
  }
  return undefined;
}

/**
 * 750 / 751 — every FULL choice-set this player could choose for `item`.
 *
 * Pure: enumerates from live state, mutates nothing. Order is the enumerator's
 * deterministic order, so two identical states offer identical sequences.
 */
export function enumerateRemakeChoices(
  state: GameState,
  item: ChainItem,
  resolvingChainItemId = state.pendingRemake?.resumeChainItemId,
): RemakeChoiceSet[] {
  if (targetEnumerator === undefined) {
    throw new UnsupportedRule(
      "752.1",
      "no remake target enumerator is registered — actions.ts must register its 355.9 enumerator before a remake can be offered",
    );
  }
  return targetEnumerator(state, item, item.controllerId, resolvingChainItemId)
    .map(choice => Array.isArray(choice) ? { targetInstanceIds: choice } : choice)
    .filter(choice => [choice.targetInstanceIds, ...(choice.repeatTargets ?? [])].every(targets =>
      targetSetViolation(state, item, targets) === undefined));
}

/**
 * 750 / 753.1 / 753.2 / 753.3 — can `requesterId` make new choices for
 * `chainItemId`, and if so, which ones?
 *
 * The subject tests come from 750–751: the item must still BE on the chain and
 * be FINALIZED. A resolution that has already started (or a pending item that
 * never finished finalization) has no "choices made during finalization" to
 * remake, so it is a refusal, not a negation.
 */
export function remakeIsLegal(
  state: GameState,
  chainItemId: string,
  requesterId: PlayerId,
  resolvingChainItemId?: string,
): RemakeEligibility {
  const item = findChainItem(state, chainItemId);
  if (item === undefined) {
    return refusal(`750: chain item ${chainItemId} is not on the chain`);
  }
  if (item.status !== "finalized") {
    // 750: new choices are made for a FINALIZED item. Any other status means
    // there is no finalization choice-set to replace.
    return refusal(`750: chain item ${chainItemId} is "${item.status}", not "finalized"`);
  }
  if (item.controllerId !== requesterId) {
    return refusal(
      `751: player ${requesterId} cannot remake the choices of chain item ${chainItemId} (controller is ${item.controllerId})`,
    );
  }
  // 753.2: the item is a legal subject; now ask whether ANY full re-choice
  // exists. The choice is negated — NOT ignored — when none does.
  const choices = enumerateRemakeChoices(state, item, resolvingChainItemId);
  if (choices.length === 0) {
    return {
      legal: true,
      negated: true,
      reason: "753.2: no legal choices can be made for this chain item — the instruction is negated",
      choices: [],
    };
  }
  return { legal: true, negated: false, choices };
}

// ─── Begin / apply ─────────────────────────────────────────────────────────

export type RemakeStartResult =
  | { status: "open"; pending: PendingRemake }
  | { status: "negated"; reason: string }
  | { status: "illegal"; error: string };

/**
 * 750 / 753.2 — open the remake pause on `GameState.pendingRemake`.
 *
 * Returns `negated` (with the rule reason) when there is a legal subject but
 * no legal choice — the caller turns that into an `InstructionReport` outcome
 * of `negated`. Nothing is written to the state in that case, so a negated
 * remake leaves the item's choices exactly as they were (753.2: the instruction
 * does nothing).
 *
 * Idempotence: re-beginning for the SAME item refreshes the pause instead of
 * stacking a second one; beginning for a DIFFERENT item while a remake is
 * unanswered is a caller bug and throws — the outstanding answer would
 * otherwise be silently dropped.
 */
export function beginRemake(
  state: GameState,
  init: { chainItemId: string; requesterId: PlayerId; sourceEntityId?: string; resolvingChainItemId?: string; optional?: boolean },
): RemakeStartResult {
  const eligibility = remakeIsLegal(state, init.chainItemId, init.requesterId, init.resolvingChainItemId);
  if (!eligibility.legal) {
    return { status: "illegal", error: eligibility.reason ?? "753: remake is not legal here" };
  }
  if (eligibility.negated) {
    return { status: "negated", reason: eligibility.reason ?? "753.2: no legal choices" };
  }
  const open = state.pendingRemake;
  if (open !== undefined && open.chainItemId !== init.chainItemId) {
    throw new Error(
      `beginRemake: chain item ${open.chainItemId} still owes new choices (753) — ` +
        `cannot begin a remake for ${init.chainItemId}`,
    );
  }
  const item = findChainItem(state, init.chainItemId)!;
  const definition = getCardDefinition(item.entityId);
  const pending: PendingRemake = {
    chainItemId: init.chainItemId,
    requesterId: init.requesterId,
    sourceEntityId: init.sourceEntityId ?? item.entityId,
    choiceKinds: REMAKE_CHOICE_KINDS.filter(kind => eligibility.choices.some(choice => {
      switch (kind) {
        case "locations": return choice.battlefieldChoice !== undefined;
        case "modes": return choice.chosenMode !== undefined || choice.selectedModes !== undefined;
        case "destinations": return choice.moveDestination !== undefined || choice.moveDestinations !== undefined;
        case "targets": return !!(choice.targetInstanceIds.length || choice.targetChainItemIds || definition?.targets.length ||
          definition?.modes?.some(mode => mode.targets.length));
      }
    })),
    // "You may make new choices": present only for an optional remake.
    ...(init.optional === true ? { optional: true as const } : {}),
  };
  state.pendingRemake = pending;
  return { status: "open", pending };
}

export type RemakeApplyResult =
  | ({ ok: true; chainItemId: string } & RemakeChoiceSet)
  | { ok: false; kind: "not-pending" | "partial" | "illegal"; error: string };

type RemakeAnswer = Omit<RemakeChoiceSet, "targetInstanceIds"> & { chainItemId: string; targetInstanceIds: readonly string[] };

/**
 * 753 / 753.1 — the ONE verdict on an answer, with no state writes.
 *
 * `validateAction` and `applyRemakeChoices` both run THIS function, so the
 * accepted set and the offered set are one authority: validation cannot accept
 * what apply would refuse, and apply is never the first place an answer is
 * judged. Pure — the caller decides whether to apply.
 */
export function checkRemakeAnswer(
  state: GameState,
  answer: RemakeAnswer,
): RemakeApplyResult {
  const pending = state.pendingRemake;
  if (pending === undefined) {
    return {
      ok: false,
      kind: "not-pending",
      error: "753: no remake is in progress — new choices must be begun before they are answered",
    };
  }
  if (pending.chainItemId !== answer.chainItemId) {
    return {
      ok: false,
      kind: "not-pending",
      error: `753: chain item ${answer.chainItemId} is not the item awaiting new choices (${pending.chainItemId})`,
    };
  }
  const item = findChainItem(state, answer.chainItemId);
  if (item === undefined) {
    return { ok: false, kind: "illegal", error: `750: chain item ${answer.chainItemId} left the chain` };
  }
  const choices = enumerateRemakeChoices(state, item);
  if (choices.length === 0) {
    // 753.2: a remake whose every choice became illegal mid-answer is negated;
    // applying an answer to it would invent a choice the rules forbid.
    return {
      ok: false,
      kind: "illegal",
      error: "753.2: no legal choices remain — the instruction is negated, not applied",
    };
  }
  const { chainItemId, targetInstanceIds, ...fields } = answer;
  if (!Array.isArray(targetInstanceIds)) return { ok: false, kind: "illegal", error: "753: missing target selection" };
  const def = getCardDefinition(item.entityId);
  const groups = def?.modes?.find(mode => mode.id === fields.chosenMode)?.targets ?? def?.targets;
  const unordered = groups?.length === 1 && !fields.selectedModes && !fields.moveDestinations;
  const submitted = unordered ? [...targetInstanceIds].sort() : targetInstanceIds;
  const exact = choices.find(({ targetInstanceIds: targets, ...candidate }) => isDeepStrictEqual(candidate, fields) &&
    isDeepStrictEqual(unordered ? [...targets].sort() : targets, submitted));
  if (exact !== undefined) {
    return { ok: true, chainItemId, ...structuredClone(exact) };
  }
  const superset = choices.find((c) => {
    const available = new Set(c.targetInstanceIds);
    return answer.targetInstanceIds.every((id) => available.has(id))
      && answer.targetInstanceIds.length < c.targetInstanceIds.length;
  });
  if (superset !== undefined) {
    return {
      ok: false,
      kind: "partial",
      error:
        `753: a remake must choose ALL choices made for the chain item — ` +
        `got ${answer.targetInstanceIds.length} of ${superset.targetInstanceIds.length}`,
    };
  }
  return {
    ok: false,
    kind: "illegal",
    error:
      `753.1: [${answer.targetInstanceIds.join(", ")}] is not a legal choice for ` +
      `${item.chainItemId} — a new choice may not be illegal even when nothing else is available`,
  };
}

/**
 * 753 / 753.1 — apply ONE full answer to the open remake.
 *
 * `targetInstanceIds` must be exactly one of the sets `enumerateRemakeChoices`
 * offers right now. Anything else is an explicit failure:
 *  - `partial` — a proper subset of a legal set (753: ALL choices are remade);
 *  - `illegal` — not a legal set at all (753.1: not even when nothing else is
 *    available);
 *  - `not-pending` — no remake is open, or this one was already completed
 *    (the pause is deleted on success, so a repeat is unambiguous).
 *
 * On success the item's `targetInstanceIds` are REPLACED wholesale (753 even
 * when the same choice is re-made) and the pause is deleted.
 */
export function remakeAllChoices(
  state: GameState,
  answer: RemakeAnswer,
): RemakeApplyResult {
  const verdict = checkRemakeAnswer(state, answer);
  if (!verdict.ok) {
    // 753.2: a remake whose every choice became illegal mid-answer is negated —
    // the pause ends without a new choice.
    if (verdict.kind === "illegal" && state.pendingRemake !== undefined
        && enumerateRemakeChoicesQuietly(state) === 0) {
      delete state.pendingRemake;
    }
    return verdict;
  }
  const item = findChainItem(state, verdict.chainItemId);
  if (item === undefined) {
    return { ok: false, kind: "illegal", error: `750: chain item ${verdict.chainItemId} left the chain` };
  }
  // 753: replace the whole set, even when the values are identical.
  const { ok, chainItemId, ...choice } = verdict;
  if (item.targetChainItemIds.length && !choice.targetChainItemIds) item.targetChainItemIds = [];
  if (item.moveDestination !== undefined && choice.moveDestination === undefined) delete item.moveDestination;
  if (!choice.repeatMoveDestinations) delete item.repeatMoveDestinations;
  if (!choice.repeatBattlefieldChoices) delete item.repeatBattlefieldChoices;
  if (item.paidRepeatElections) {
    const { repeatTargets, repeatModes, repeatBattlefieldChoices, ...initial } = choice;
    Object.assign(item, initial);
    item.paidRepeatElections = item.paidRepeatElections.map((paid, index) => ({ ...paid,
      targets: repeatTargets![index]!, mode: repeatModes?.[index],
      ...(repeatBattlefieldChoices && { battlefieldChoice: repeatBattlefieldChoices[index] }),
      ...(choice.repeatMoveDestinations && { moveDestination: choice.repeatMoveDestinations[index] ?? undefined }) }));
  } else Object.assign(item, choice);
  if (item.targetLocationSnapshots !== undefined) item.targetLocationSnapshots = captureMoveLocations(state, item.targetInstanceIds);
  const definition = getCardDefinition(item.entityId);
  for (const [index, targets] of [item.targetInstanceIds, ...(choice.repeatTargets ?? [])].entries()) {
    const mode = index === 0 ? item.chosenMode : item.paidRepeatElections?.[index - 1]?.mode ?? item.chosenMode;
    const groups = definition?.modes?.find(candidate => candidate.id === mode)?.targets ?? definition?.targets ?? [];
    if (!targetGroupsAreAllPicks(groups)) emitChosenEvents(state, { ...item, targetInstanceIds: targets });
  }
  recordRemadeEnemyChoice(state, item);
  delete state.pendingRemake;
  return { ok, chainItemId, ...structuredClone(choice) };
}

/** How many legal choice-sets remain for the open remake (0 → 753.2 negation). */
function enumerateRemakeChoicesQuietly(state: GameState): number {
  const pending = state.pendingRemake;
  if (pending === undefined) return 0;
  const item = findChainItem(state, pending.chainItemId);
  if (item === undefined) return 0;
  return enumerateRemakeChoices(state, item).length;
}

/** 753.2 — abandon the open pause without choosing (used when the item leaves). */
export function abandonRemake(state: GameState): void {
  delete state.pendingRemake;
}

export function takeSpellAndOfferRemake({ state, item, log }: ResolveContext): void {
  const target = item.targetChainItemIds[0];
  const source = getCardDefinition(item.entityId)!.name;
  if (target === undefined || target === item.chainItemId) {
    log(`${source}: ${target === undefined ? "no chain target" : "cannot gain control of itself"} - instruction ignored (750)`);
    return;
  }
  const taken = gainControlOfChainItem(state, target, item.controllerId);
  if (!taken.ok) {
    log(`${source}: ${taken.reason} - instruction ignored (359.3.e.5)`);
    return;
  }
  log(`${source}: gained control of ${target} (750)`);
  const start = beginRemake(state, { chainItemId: target, requesterId: item.controllerId, sourceEntityId: item.entityId,
    resolvingChainItemId: item.chainItemId, optional: true });
  if (start.status === "negated") log(`${source}: new choices negated - ${start.reason}`);
  else if (start.status === "illegal") log(`${source}: new choices not possible - ${start.error}`);
  else log(`${source}: ${item.controllerId} may make new choices for ${target} (753)`);
}

// ─── Effect channel (750 / 753.2 → InstructionReport) ──────────────────────

/**
 * 750 / 753.2 — the effect-side instruction: "that player makes new choices
 * for that chain item".
 *
 * The return value is an `InstructionResult`, which
 * `effects.ts::resolveInstructions` normalizes into an `InstructionReport`:
 *  - no legal choice → `negated(...)`, so 359.3.e.14.b keeps the linked
 *    successor instructions executing (the whole point of `negated` vs
 *    `ignored`);
 *  - otherwise the remake pause opens and the caller answers it with
 *    `remakeAllChoices`; the instruction itself reports `executed`.
 *
 * `item` may be given explicitly (the card closure knows its own item) or
 * resolved from `chainItemId` at instruction time.
 */
export function makeNewChoicesInstruction(
  target: { chainItemId: string; requesterId?: PlayerId; sourceEntityId?: string; optional?: boolean },
): Instruction {
  return (state): InstructionResult => {
    const item = findChainItem(state, target.chainItemId);
    if (item === undefined) {
      // 750: the instruction has no subject any more. That is a refusal of the
      // instruction's subject, not a 753.2 negation — report it as ignored so a
      // linked successor does not act on a chain item that is gone.
      return { outcome: "ignored", reason: `750: chain item ${target.chainItemId} is not on the chain` };
    }
    const start = beginRemake(state, {
      chainItemId: target.chainItemId,
      requesterId: target.requesterId ?? item.controllerId,
      ...(target.sourceEntityId === undefined ? {} : { sourceEntityId: target.sourceEntityId }),
      ...(target.optional === true ? { optional: true } : {}),
    });
    if (start.status === "negated") return negated(start.reason);
    if (start.status === "illegal") {
      return { outcome: "ignored", reason: start.error };
    }
    return { outcome: "executed" };
  };
}
