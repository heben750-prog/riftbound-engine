/**
 * Show Off (Core Rules 2026-10-09, rule 832) — Radiance keyword chapter.
 *
 * RULE BASIS
 *  - 832.1     Show Off is a Passive Ability keyword.
 *  - 832.1.b   formatted "[Show Off] [Object]."
 *  - 832.1.b.1 "[Object]" is one object or several, of a given type, or with
 *              further specifications. The object may be a Game Object on the
 *              Board or a card in hand. Examples in the rule: "a unit", "a card
 *              with Energy cost [7] or more", "five units with different names".
 *  - 832.1.c   short for "As you play [me/this], you may reveal [Object] from
 *              your hand and/or pick [Object] from among friendly game objects
 *              on the board."
 *  - 832.1.c.2 the yes/no decision is the controller's, made while FINALIZING
 *              the chain item (355 "Make Relevant Choices").
 *  - 832.1.c.3 a set may mix hand cards and board objects, as long as the
 *              composed set satisfies the Show Off condition.
 *  - 832.1.c.4 objects leaving their zones after being shown do NOT prevent
 *              the source from finalizing.
 *  - 832.1.d.1 the information a linked ability references is checked WHEN THE
 *              OBJECT IS SHOWN. Later changes are NOT considered (Primordial
 *              Roar: a shown 4 [M] unit that is later hit by -2 [M] still deals
 *              4).
 *  - 832.2     multiple instances are treated separately (832.2.a: a linked
 *              instruction binds to one keyword instance when it names one).
 *  - 832.3     Show Off, and whether a card has it, is a characteristic.
 *
 * LATEST FAQ (Radiance, 2026-10-26) — takes precedence over older core rules
 *  - Gutter Guardian: a card that was hidden (facedown) CANNOT be shown. Only a
 *    card whose front face is public to its controller at the moment of the
 *    show counts; a facedown board card is not a "card in hand" and not a
 *    "game object" its controller may name for Show Off.
 *  - Primordial Roar: the shown information is LOCKED — the Might (and every
 *    other characteristic) recorded at show time is what a linked instruction
 *    reads, no matter what happens to the object afterwards. That is the same
 *    conclusion as 832.1.d.1, stated as a hard snapshot.
 *
 * WHAT THIS MODULE OWNS
 *   `ShowOffSpec` (what may be shown), the snapshot (`ShowOffRecord`, the
 *   locked information), candidate enumeration from hand + the Board,
 *   validation of a submitted pick, and the commit that writes the records onto
 *   the ChainItem. It owns NO timing of its own: show-off is a play-time choice
 *   (832.1.c.2 -> 355.1), so the pause/reopen/commit machinery is the existing
 *   `play-time-window.ts` window and the existing `pendingPlay` resume seam.
 *
 * WHAT THIS MODULE DOES NOT OWN
 *   Card-level registration. No card in the snapshot prints Show Off (see
 *   productively yet. `showOffChoicesFor` is the single bridge a future card
 *   declaration uses to turn a spec into `PlayTimeChoice`s.
 *
 * DEPENDENCY NOTE: imports ./types.js and ./effects.js (for effectiveMight)
 * only, so actions.ts / carddefs.ts may consume it without a cycle.
 */
import { hasEffectiveType } from "./unit-type.js";
import type {
  CardInstance,
  CardTypeFilter,
  GameState,
  PlayerId,
  ShowOffRecord,
  ShowOffSpec,
} from "./types.js";
import { UnsupportedRule, effectiveMight } from "./effects.js";
import { facedownCardsAt } from "./hidden.js";
import { baseCardsControlledBy } from "./base-control.js";
import { cardTagsOf } from "./card-tags.js";

/** The keyword spelling read from a CardInstance's denormalized keyword list. */
export const SHOW_OFF_KEYWORD = "show-off";

/**
 * 832.1.b.1 — the closed set of object kinds a "[Show Off] [Object]" clause may
 * name IN THIS SLICE. A declaration naming anything else is `UnsupportedRule`,
 * never a widened "probably fine" read (832.1.b.1's examples are open-ended;
 * the engine's surface is not).
 */
const SUPPORTED_TARGET_KINDS: ReadonlySet<CardTypeFilter> = new Set<CardTypeFilter>([
  "unit",
  "spell",
  "gear",
  "card",
  "any",
]);

/** 832.1.b.1 / 832.3 — is the keyword present on this card? (characteristic) */
export function hasShowOff(card: CardInstance): boolean {
  for (const keyword of card.keywords ?? []) {
    if (/^show[\s-]?off$/i.test(keyword.trim())) return true;
  }
  return false;
}

/**
 * Validate a `ShowOffSpec` and return it narrowed, or throw `UnsupportedRule`.
 *
 * WHY THROW: 832.1.b.1 lets printed text name arbitrary subsets ("five units
 * with different names"). Anything this engine cannot enumerate exactly would
 * be a silently wrong candidate list — the one thing the project forbids.
 * Callers assert at declaration time so a bad spec fails at registration, not
 * mid-game.
 */
export function assertShowOffSpecSupported(
  spec: ShowOffSpec,
  where: string,
): void {
  if (!SUPPORTED_TARGET_KINDS.has(spec.targetKind)) {
    throw new UnsupportedRule(
      "832.1.b.1",
      `Show Off (832.1.b.1): target kind "${String(spec.targetKind)}" is not implemented (${where})`,
    );
  }
  const sources = spec.sources ?? ["hand", "board"];
  if (sources.length === 0) {
    throw new UnsupportedRule(
      "832.1.b.1",
      `Show Off (832.1.b.1): a spec must name at least one source zone (${where})`,
    );
  }
  for (const source of sources) {
    if (source !== "hand" && source !== "board") {
      throw new UnsupportedRule(
        "832.1.c",
        `Show Off (832.1.c): unknown source "${String(source)}" — only "hand" and "board" exist (${where})`,
      );
    }
  }
  if (!Number.isInteger(spec.count) || spec.count < 1) {
    throw new UnsupportedRule(
      "832.1.b.1",
      `Show Off (832.1.b.1): count must be a positive integer (got ${String(spec.count)}) (${where})`,
    );
  }
  if (spec.minEnergy !== undefined && (!Number.isInteger(spec.minEnergy) || spec.minEnergy < 0)) {
    throw new UnsupportedRule(
      "832.1.b.1",
      `Show Off (832.1.b.1): minEnergy must be a non-negative integer (got ${String(spec.minEnergy)}) (${where})`,
    );
  }
  if (spec.requiresKeyword !== undefined && spec.requiresKeyword.trim() === "") {
    throw new UnsupportedRule(
      "832.1.b.1",
      `Show Off (832.1.b.1): requiresKeyword must be a non-empty keyword spelling (${where})`,
    );
  }
  if (spec.requiresTag !== undefined && spec.requiresTag.trim() === "") {
    throw new UnsupportedRule(
      "832.1.b.1",
      `Show Off (832.1.b.1): requiresTag must be a non-empty type tag (${where})`,
    );
  }
  if (spec.recordPowerCost !== undefined && typeof spec.recordPowerCost !== "boolean") {
    throw new UnsupportedRule(
      "832.1.d.1",
      `Show Off (832.1.d.1): recordPowerCost must be a boolean (${where})`,
    );
  }
  if (spec.distinctNames === true && spec.count < 2) {
    // "five units with different names" implies >= 2; a 1-of distinct set is
    // just a normal set and the flag would be a no-op claim. Refuse the
    // ambiguity rather than quietly ignoring it.
    throw new UnsupportedRule(
      "832.1.b.1",
      `Show Off (832.1.b.1): distinctNames needs count >= 2 (got ${spec.count}) (${where})`,
    );
  }
  // 832.2.a — checked here so a declaration can never carry a binding this
  // engine would silently ignore (see `assertShowOffBindingSupported`).
  assertShowOffBindingSupported(spec.linkedKeywordId, where);
}

/** 832.1.b.1 — the printed card type of an object vs the spec's target kind. */
function matchesTargetKind(card: CardInstance, kind: CardTypeFilter): boolean {
  if (kind === "any" || kind === "card") return true;
  if (kind === "unit") return card.cardType === "Unit";
  if (kind === "spell") return card.cardType === "Spell";
  if (kind === "gear") return hasEffectiveType(card, "Gear");
  return false;
}

/**
 * 832.1.b.1 — does ONE object satisfy the spec's QUALITY? (name/type/energy/
 * keyword). Set-level conditions (count, distinctNames) are applied by the
 * caller across the chosen set.
 *
 * `energy` is the PRINTED Energy cost (206.1 "for any purpose" reads the
 * printed/copied cost). No cost-alteration effect exists in this slice, so
 * `card.energy` IS the printed cost; the note is kept so a future alteration
 * effect does not silently change Show Off.
 */
function matchesQuality(card: CardInstance, spec: ShowOffSpec): boolean {
  if (!matchesTargetKind(card, spec.targetKind)) return false;
  if (spec.minEnergy !== undefined) {
    if (card.energy === null || card.energy < spec.minEnergy) return false;
  }
  if (spec.requiresKeyword !== undefined) {
    const wanted = spec.requiresKeyword.trim().toLowerCase();
    const has = (card.keywords ?? []).some((k) => k.trim().toLowerCase() === wanted);
    if (!has) return false;
  }
  if (spec.requiresTag !== undefined) {
    if (!cardTagsOf(card).includes(spec.requiresTag.trim())) return false;
  }
  return true;
}

/** A Show Off candidate before selection: the object plus where it lives. */
export interface ShowOffCandidate {
  instanceId: string;
  entityId: string;
  /** 832.1.c: the two legal source zones. */
  source: "hand" | "board";
}

/**
 * Per-play candidate filter. `excludeInstanceIds` is the card being played.
 *
 * 354 moves the card from hand to the Chain BEFORE the 355 "Make Relevant
 * Choices" step, so the played card is never "a card in hand" and never a
 * "friendly game object on the board" for its own clause. This engine pauses on
 * the show-off question before that move (see actions.ts::applyPlaySpell), so
 * the card is still physically in hand at pause time; passing its instanceId
 * here removes the one object the rules could never offer. It is the card-level
 * play path that knows the id, which is why this is a call-site filter rather
 * than a field on the static `ShowOffSpec`.
 */
export interface ShowOffCandidateOptions {
  readonly excludeInstanceIds?: readonly string[];
}

/**
 * 832.1.c / 832.1.c.3 — every object that MAY be shown as part of `spec`.
 *
 * Ordering is deterministic and stable: the controller's hand in array order,
 * then the Board in the engine's canonical traversal order (Base, then
 * Battlefield 0, then Battlefield 1, each in array order). The same seed and
 * the same board therefore always produce the same candidate list.
 *
 * FAQ 2026-10-26 (Gutter Guardian): a FACEDOWN card is never a candidate —
 * not from the Board (it has no public front face to show) and not from hand
 * (a hidden card in hand is not `hidden`; `hidden` only ever describes a
 * facedown board card, see hidden.ts). A facedown card is excluded BEFORE the
 * quality check, because its characteristics are not showable information.
 *
 * FRIENDLY only (832.1.c: "friendly game objects"): the controller's own
 * objects, never an opponent's — including an opponent's facedown card.
 */
export function showOffCandidates(
  state: GameState,
  controllerId: PlayerId,
  spec: ShowOffSpec,
  options: ShowOffCandidateOptions = {},
): ShowOffCandidate[] {
  assertShowOffSpecSupported(spec, `${SHOW_OFF_KEYWORD} candidate enumeration`);
  const sources = spec.sources ?? ["hand", "board"];
  const excluded = new Set(options.excludeInstanceIds ?? []);
  const result: ShowOffCandidate[] = [];

  if (sources.includes("hand")) {
    for (const card of state.players[controllerId].hand) {
      if (excluded.has(card.instanceId)) continue; // 354: already a Chain item
      if (!matchesQuality(card, spec)) continue;
      result.push({ instanceId: card.instanceId, entityId: card.entityId, source: "hand" });
    }
  }
  if (sources.includes("board")) {
    for (const card of boardControllerCards(state, controllerId)) {
      if (excluded.has(card.instanceId)) continue;
      if (card.hidden) continue; // FAQ 2026-10-26: facedown cannot be shown
      if (!matchesQuality(card, spec)) continue;
      result.push({ instanceId: card.instanceId, entityId: card.entityId, source: "board" });
    }
  }
  return result;
}

/**
 * The controller's board objects in canonical order: Base, then each
 * Battlefield. Base is read by CONTROL (base-control.ts), not by the owner-keyed
 * array: a Gear or Unit taken by control change sits in its owner's array.
 * Attached Gear is excluded from the Battlefield walk (it is physically in its
 * owner's Base array — gear.ts/base model) so it is neither double-counted nor
 * shown twice.
 */
function boardControllerCards(state: GameState, controllerId: PlayerId): CardInstance[] {
  const out: CardInstance[] = [...baseCardsControlledBy(state, controllerId)];
  for (const bf of state.battlefields) {
    for (const unit of bf.units) {
      if (unit.controllerId !== controllerId) continue;
      out.push(unit);
    }
    for (const gear of bf.deployGears ?? []) {
      if (gear.controllerId !== controllerId) continue;
      out.push(gear);
    }
  }
  return out;
}

/**
 * 832.1.c.3 — assemble ONE chosen set for a spec, or report why not.
 *
 * `chosenInstanceIds` is the player's answer (one entry per object; the set may
 * mix hand and Board, 832.1.c.3). Validation is all-or-nothing — no partial
 * acceptance, no substitution:
 *  - unknown instance                      -> `not-a-candidate`
 *  - the card being played (354)           -> `not-a-candidate` (excluded)
 *  - facedown card (FAQ 2026-10-26)        -> `facedown`  (explicitly refusable)
 *  - wrong quality / wrong controller      -> `not-a-candidate`
 *  - duplicate pick                        -> `duplicate`
 *  - wrong size                            -> `wrong-count`
 *  - duplicate names under `distinctNames` -> `duplicate-name`
 *
 * On success the LOCKED records are built (832.1.d.1): the snapshot is taken
 * NOW, together with what a linked instruction checks. A later buff, move or
 * kill cannot change it — that is the whole point of the record.
 */
export function selectShowOffSet(
  state: GameState,
  controllerId: PlayerId,
  spec: ShowOffSpec,
  chosenInstanceIds: readonly string[],
  options: ShowOffCandidateOptions = {},
): { ok: true; records: ShowOffRecord[] } | { ok: false; reason: ShowOffFailureReason; error: string } {
  assertShowOffSpecSupported(spec, `${SHOW_OFF_KEYWORD} selection`);

  if (chosenInstanceIds.length !== spec.count) {
    return {
      ok: false,
      reason: "wrong-count",
      error: `Show Off (832.1.b.1): expected ${spec.count} object(s), got ${chosenInstanceIds.length}`,
    };
  }
  const excluded = new Set(options.excludeInstanceIds ?? []);
  const candidates = showOffCandidates(state, controllerId, spec, options);
  const byId = new Map(candidates.map((c) => [c.instanceId, c]));
  const seen = new Set<string>();
  const picked: ShowOffCandidate[] = [];
  for (const instanceId of chosenInstanceIds) {
    if (seen.has(instanceId)) {
      return {
        ok: false,
        reason: "duplicate",
        error: `Show Off (832.1.b.1): ${instanceId} was picked twice — the shown set is a set`,
      };
    }
    seen.add(instanceId);
    if (excluded.has(instanceId)) {
      // 354: the card being played has already become a Chain item when the
      // 355 choice is made, so it is not a legal Show Off object for itself.
      return {
        ok: false,
        reason: "not-a-candidate",
        error:
          `Show Off (354/355.1): ${instanceId} is the card being played — it is already a ` +
          `Chain item, not a card in hand or a board object, and cannot be shown`,
      };
    }
    const candidate = byId.get(instanceId);
    if (candidate === undefined) {
      // Distinguish the FAQ case so the caller can log the RIGHT rule.
      const facedown = findFacedownOnBoard(state, controllerId, instanceId);
      if (facedown) {
        return {
          ok: false,
          reason: "facedown",
          error:
            `Show Off (FAQ Radiance 2026-10-26): ${instanceId} is facedown and cannot be shown — ` +
            `a facedown card has no public front face to reveal`,
        };
      }
      return {
        ok: false,
        reason: "not-a-candidate",
        error:
          `Show Off (832.1.b.1 / 832.1.c): ${instanceId} does not satisfy this spec ` +
          `(${spec.targetKind}${spec.minEnergy === undefined ? "" : `, Energy >= ${spec.minEnergy}`}` +
          `${spec.requiresKeyword === undefined ? "" : `, keyword ${spec.requiresKeyword}`}` +
          `${spec.requiresTag === undefined ? "" : `, tag ${spec.requiresTag}`})`,
      };
    }
    picked.push(candidate);
  }

  if (spec.distinctNames === true) {
    const names = new Set(picked.map((p) => p.entityId));
    if (names.size !== picked.length) {
      return {
        ok: false,
        reason: "duplicate-name",
        error: `Show Off (832.1.b.1): the set needs ${picked.length} objects with different names`,
      };
    }
  }

  return { ok: true, records: picked.map((p) => snapshotShownObject(state, controllerId, p, spec)) };
}

/** The typed failure kinds, so a caller never parses an error string to branch. */
export type ShowOffFailureReason =
  | "facedown"
  | "not-a-candidate"
  | "duplicate"
  | "wrong-count"
  | "duplicate-name";

/** Find a facedown card of this controller on the Board by instanceId. */
function findFacedownOnBoard(
  state: GameState,
  controllerId: PlayerId,
  instanceId: string,
): CardInstance | undefined {
  for (const bf of state.battlefields) {
    // NOTE: `facedownCardsAt` merges the real Facedown Zone container with the
    // legacy "hidden card sitting in `units`" representation, so this finds the
    // card whichever representation the state uses.
    const found = facedownCardsAt(bf).find(
      (u) => u.instanceId === instanceId && u.controllerId === controllerId,
    );
    if (found !== undefined) return found;
  }
  // Defensive fallback: a hidden card may be reachable through a representation
  // that `facedownCardsAt` does not enumerate (e.g. a fixture/partially migrated
  // state). The FAQ's refusal must not degrade into a generic "not a candidate"
  // error when the card is visibly facedown in the instance table.
  const anywhere = findAnywhere(state, instanceId);
  if (anywhere?.hidden === true && anywhere.controllerId === controllerId) {
    return anywhere;
  }
  return undefined;
}

/** Locate a card instance anywhere the engine can see it (deterministic order). */
function findAnywhere(state: GameState, instanceId: string): CardInstance | undefined {
  for (const player of state.players) {
    const inHand = player.hand.find((c) => c.instanceId === instanceId);
    if (inHand !== undefined) return inHand;
    const inBase = player.base.find((c) => c.instanceId === instanceId);
    if (inBase !== undefined) return inBase;
  }
  for (const bf of state.battlefields) {
    const inUnits = bf.units.find((c) => c.instanceId === instanceId);
    if (inUnits !== undefined) return inUnits;
    const inGears = (bf.deployGears ?? []).find((c) => c.instanceId === instanceId);
    if (inGears !== undefined) return inGears;
  }
  return undefined;
}

/**
 * 832.1.d.1 — freeze the information a linked instruction may reference.
 *
 * Everything a card could ask about is captured: zone, name (entity id — the
 * stable printed identity), Might at this instant (`effectiveMight`, so a
 * +2 [M] buff that is already on the object IS included; a buff applied AFTER
 * this call is not), tags, keywords and printed Energy. `might` is `null` for a
 * non-Unit, never `undefined`, so "no Might" is a recorded fact rather than a
 * missing field.
 *
 * 832.1.c.4: the record does not care that the object may leave its zone later;
 * the snapshot stays valid and the source still finalizes.
 */
export function snapshotShownObject(
  state: GameState,
  controllerId: PlayerId,
  candidate: ShowOffCandidate,
  spec?: ShowOffSpec,
): ShowOffRecord {
  const card = findAnywhere(state, candidate.instanceId);
  if (card === undefined) {
    throw new Error(
      `Show Off (832.1.d.1): shown object ${candidate.instanceId} is not in any zone — validation/apply divergence`,
    );
  }
  const isUnit = card.cardType === "Unit";
  return {
    instanceId: card.instanceId,
    entityId: card.entityId,
    controllerId,
    source: candidate.source,
    zone: card.zone,
    battlefieldIndex: card.battlefieldIndex,
    name: card.entityId,
    might: isUnit ? effectiveMight(state, card) : null,
    tags: [...cardTagsOf(card)],
    keywords: [...(card.keywords ?? [])],
    energy: card.energy,
    // 832.1.d.1 — opt-in: written ONLY when the consumer declared it needs the Power cost, so the
    // records of every other consumer (Gutter Guardian / Rousing Display) stay byte-identical.
    // Power cost = CardInstance.power (the printed Power cost, same read as Trifarian Captain); none = 0.
    ...(spec?.recordPowerCost === true ? { powerCost: card.power ?? 0 } : {}),
  };
}

/**
 * 832.1.c.4 — a shown object leaving its zone does NOT stop the source from
 * finalizing. This is the assertion a finalization step makes before it
 * gives up on an item: only the RECORD matters, never the live object.
 */
export function showOffSurvivesZoneChange(records: readonly ShowOffRecord[]): boolean {
  return records.every((r) => r.instanceId !== "");
}

/**
 * 832.1.d.1 / FAQ 2026-10-26 (Primordial Roar) — read the Might LOCKED at show
 * time. Deliberately a plain field read of the record: there is no code path
 * here that could consult the live object, which is what makes "later changes
 * are not considered" structural instead of a convention.
 */
export function shownMight(record: ShowOffRecord): number | null {
  return record.might;
}

/**
 * 832.2.a — which keyword instance a linked instruction refers to. A card may
 * print two Show Off clauses; an instruction binds to ONE of them. This slice
 * supports the simple case only: an unqualified "if you showed off" binds to
 * ALL instances of the source's own Show Off (832.2.a's fallback), which is
 * exactly "no linked keyword id". An explicit cross-source binding is not
 * implemented and fails loudly rather than matching the wrong instance.
 */
export function assertShowOffBindingSupported(linkedKeywordId: string | undefined, where: string): void {
  if (linkedKeywordId !== undefined) {
    throw new UnsupportedRule(
      "832.2.a",
      `Show Off (832.2.a): an explicit linked keyword binding ("${linkedKeywordId}") is not implemented — ` +
        `only the unqualified "if you showed off" form is supported (${where})`,
    );
  }
}

/**
 * 832.1.c.2 / 355.1 — the play-time choice a card declares for one Show Off
 * clause. This is the ONLY bridge between a card declaration and the existing
 * window: no new timing, no parallel pause type.
 */
export function showOffChoice(
  id: string,
  spec: ShowOffSpec,
): { kind: "show-off"; id: string; spec: ShowOffSpec; optional: boolean } {
  assertShowOffSpecSupported(spec, `${SHOW_OFF_KEYWORD} declaration ${id}`);
  if (spec.count !== 1) {
    // The spec/selection primitive handles multi-object sets ("five units with
    // different names", 832.1.b.1 / 832.1.c.3), but the play-time ANSWER
    // surface carries ONE instanceId (choosePlayTimeOption). Declaring a
    // multi-object clause would therefore open a question the engine cannot
    // answer — refuse at declaration instead of hanging mid-play.
    throw new UnsupportedRule(
      "832.1.c.2",
      `Show Off (832.1.c.2): the play-time answer surface is single-object; ` +
        `a ${spec.count}-object clause needs a set-answer action (${id})`,
    );
  }
  return { kind: "show-off", id, spec, optional: true };
}

/**
 * 832.1.c.2 / 355.1 — the objects this clause may offer right now.
 *
 * 422.3 by analogy (a choice that cannot be completed is not offered): with no
 * legal candidate the Show Off question is NOT asked — a card still finalizes
 * normally with no shown object (832.1.c is "you may", and nothing in 832
 * makes an impossible Show Off fail the item). The caller can distinguish
 * "nothing available" from "player declined" because only the latter writes
 * `showOffDeclined`.
 */
export function showOffHasCandidates(
  state: GameState,
  controllerId: PlayerId,
  spec: ShowOffSpec,
  options: ShowOffCandidateOptions = {},
): boolean {
  return showOffCandidates(state, controllerId, spec, options).length > 0;
}

/**
 * 832.1.c / FAQ 2026-10-26 — the single entry point the pause uses to turn the
 * player's answer into LOCKED records.
 *
 * `null` means "no legal candidate existed", which is NOT a failure of the
 * player's answer: there was nothing to ask (see `showOffHasCandidates`).
 */
export function commitShowOffAnswer(
  state: GameState,
  controllerId: PlayerId,
  spec: ShowOffSpec,
  pickedInstanceIds: readonly string[],
  options: ShowOffCandidateOptions = {},
): { ok: true; records: ShowOffRecord[] } | { ok: false; reason: ShowOffFailureReason; error: string } {
  return selectShowOffSet(state, controllerId, spec, pickedInstanceIds, options);
}

/**
 * 832.1.d.1 — deep-copy a record when it is written onto a ChainItem.
 *
 * The ChainItem must not share arrays with the live snapshot source: a later
 * mutation anywhere else would silently rewrite history, and the whole point of
 * the record is that it is frozen at show time.
 */
export function cloneShowOffRecord(record: ShowOffRecord): ShowOffRecord {
  return {
    ...record,
    tags: [...record.tags],
    keywords: [...record.keywords],
  };
}

export function instructedShowOffElections(state: GameState, player: PlayerId, card: CardInstance, spec: ShowOffSpec):
  { showOffDeclined?: true; showOffRecords?: ShowOffRecord[] }[] {
  const options = { excludeInstanceIds: [card.instanceId] };
  const elections: { showOffDeclined?: true; showOffRecords?: ShowOffRecord[] }[] = [{ showOffDeclined: true }];
  for (const candidate of showOffCandidates(state, player, spec, options)) {
    const answer = commitShowOffAnswer(state, player, spec, [candidate.instanceId], options);
    if (answer.ok) elections.push({ showOffRecords: answer.records });
  }
  return elections;
}

/** 832.1.d — read the records a finalized item locked in, or `[]` for none. */
export function showOffRecordsOf(item: { showOff?: readonly ShowOffRecord[] }): ShowOffRecord[] {
  return (item.showOff ?? []).map(cloneShowOffRecord);
}

/** 832.1.c.1 — "if you showed off": did this item show at least one object? */
export function didShowOff(item: { showOff?: readonly ShowOffRecord[] }): boolean {
  return (item.showOff?.length ?? 0) > 0;
}
