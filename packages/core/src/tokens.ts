/**
 * Token creation — shared mechanism (Core Rules 2026-07-16).
 *
 * Rules under implementation:
 *  - 440.1/440.2   Creating produces a Game Object directly in the zone named
 *                  by the effect (no "play" steps, no Chain).
 *  - 182           A token's controller is the controller of the effect that
 *                  created it.
 *  - 183           A token's owner is the player who controlled that effect.
 *  - 184.1         The creating effect may make the token enter ready or
 *                  exhausted when that is contrary to the default.
 *  - 185.2.b       Token Units have a Might. // RULE-DELETED-IN-1.5: 待语义复核
 *  - 439.4/440.4.a A created permanent is owned and controlled by its creator. // RULE-DELETED-IN-1.5: 待语义复核
 *
 * This module is deliberately card-independent: `createUnitToken` reads a
 * declarative `TOKEN_SPECS` entry and writes a complete `CardInstance`. No card
 * definition is registered and no card handler is involved.
 *
 * Tokens are Game Objects, not cards (185.1). `CardInstance` is the engine's
 * representation of both, so the token identity is carried by `entityId`
 * (matching the token entities in the pinned card snapshot) and recognised by
 * `isTokenEntity`. Adding a separate `isToken` flag to `CardInstance` would
 * duplicate that identity and is intentionally avoided.
 *
 * Determinism: instance IDs are derived by scanning the state's existing
 * `token-<n>` IDs and taking the next serial. No RNG and no Math.random are
 * involved, so the same state + same calls always yield the same ID sequence.
 *
 * Round 29 Stream B — real lifecycle closure:
 *  - 182 allows a creating effect to name a controller OTHER than the player
 *    who controlled the effect. `ownerId` is therefore explicit (183: owner =
 *    effect controller) and defaults to `controllerId`. The two are never
 *    conflated again: placement/Temporary cleanup read CONTROLLER, physical
 *    Base storage and any future owner-routed move read OWNER.
 *  - 450 / 323.7: a Unit token created directly at a Battlefield where an
 *    opposing Unit already is applies Contested (same state transition as an
 *    effect move). The trailing Cleanup opens the Showdown.
 *  - 186.1: `ceaseTokensOutsideBoard` is the state-based sweep for a token
 *    that reached Trash/hand/etc. through a shared path that does not know
 *    about tokens (damage death, return-to-hand). cleanup.ts runs it after
 *    every action, so no token can persist in a Non-Board zone.
 *
 * Token lifecycle (Round 22 Stream C2):
 *  - A token is not a card, so there is no registered `CardDefinition` to read
 *    [Temporary] from. `isTemporaryToken` reads the keyword from the created
 *    INSTANCE (816.3: whether a permanent has Temporary is a characteristic of
 *    the permanent); `turn.ts` uses it in the controller's Beginning Step,
 *    before scoring (816.1.b).
 *  - `ceaseTokenOnBoard` removes a token from the Board. Rule 186.1: a token
 *    put into a Non-Board zone ceases to exist — so it is DETACHED, never moved
 *    to Trash (no death record, no Trash entry).
 *
 * Round 23 Stream B — spec table expansion:
 *  - Six Unit varieties added (Bird, Mech, Tentacle, Shadow Clone, Recruit 272,
 *    Recruit 273). Might/keywords come from the printed creating cards and are
 *    codified by rules 187.4 / 187.7 / 187.10 / 187.11; `Colorless` matches
 *    185.3.b ("Tokens do not have domains") and the snapshot token entities,
 *    which all carry domain ["Colorless"].
 *  - Tags are printed evidence (187.1–187.11). Round 31 Stream D stores them
 *    on the created instance from the authoritative `TOKEN_TAGS` table; the
 *    body tables stay characteristic tables and tags are never inferred from
 *    a name.
 *
 * Round 24 Stream B — closing the remaining token table:
 *  - The pinned snapshot/card text contains exactly ONE still-missing Unit
 *    variety: Reflection (187.6, 0 Might). It is now a Unit spec. The copy
 *    effect and [Temporary] grant printed on the creating cards are effect
 *    state (184.3), not printed characteristics of the 0-Might body, so the
 *    spec deliberately stores only the base body and says so in ruleBasis.
 *  - The other three missing varieties are NOT Units: Gold (187.5, Gear),
 *    Brush (187.8) and Baron Pit (187.9) (Battlefield). They are kept in
 *    `NON_UNIT_TOKEN_SPECS` so the Unit contract of `TOKEN_SPECS` stays exact;
 *    Gold additionally has a creation primitive (`createGearToken`) used by
 *    real cards. There is no fourth Unit variety in the pinned snapshot — the
 *    remaining creating cards all reuse Recruit/Sprite/Sand Soldier/Bird/
 *    Mech/Tentacle/Shadow Clone/Reflection. No invented variety is added.
 *
 * Round 25 Stream B — creation variants and a production entry point:
 *  - The eleven printed varieties (187.1–187.11) are all present above, so a
 *    "missing variety" can only be a CREATION VARIANT: the creating text adds
 *    a keyword, a tag, or a non-default entry state to a canonical body.
 *    `TOKEN_CREATION_SPECS` records five such variants, each anchored to the
 *    printed creating cards:
 *      Recruit, base body             (ogn-211 / ogn-222 / ogn-239)
 *      Sprite, ready + [Temporary]      (ogn-094 / unl-069 / ogn-106 / …)
 *      Reflection, ready + [Temporary]  (unl-200 / unl-199 / unl-235 / unl-081)
 *      Sand Soldier with [Weaponmaster] (sfd-197 / opp-197 / sfd-247, Azir)
 *      Gold gear, exhausted entry       (sfd-130 / sfd-155 / sfd-174 / …)
 *    A variant NEVER invents an entity: `tokenEntityId` must name a body that
 *    already exists in `TOKEN_SPECS` or `NON_UNIT_TOKEN_SPECS`, so the created
 *    instance keeps the canonical identity, and only the keyword list and the
 *    default entry state differ.
 *  - `createToken` is the uniform Unit/Gear entry point (spec id + controller
 *    + location + optional entry-state override) and `createTokens` adds an
 *    atomic N-of-one-spec batch. Both share `placeToken`, so placement,
 *    ownership, IDs, entry state and Temporary lifecycle cannot diverge from
 *    `createUnitToken` / `createGearToken`.
 *
 * Round 31 Stream D — token tags closed:
 *  - 187.1–187.11 name a tag for six Unit varieties (Recruit / Fae / Shurima /
 *    Mech / Bird / Bilgewater) and none for Reflection, Shadow Clone, Gold,
 *    Brush or Baron Pit. `TOKEN_TAGS` records that fact per token ENTITY and
 *    `insertToken` copies it onto the instance; a tagless body deliberately
 *    omits the field so its serialized/hashed shape does not change.
 *  - `TOKEN_CREATION_SPECS[].tags` is validated against `TOKEN_TAGS` in
 *    `planCreation`; a variant can never declare a tag the body does not have.
 *  - Tags are semantic (Daisy!, Starhound and the Brush token read tags), so
 *    a tagged token adds `tags` to `stateHash`/`semanticStateHash`. Temporary,
 *    owner, controller, zone and the deterministic instance-id serial are
 *    untouched by this change.
 *  - REMAINING GAPS still keep token-create PARTIAL: appended DOMAINS via
 *    applied Layer effects (185.3.b.1) and the Reflection COPY clause (481.1 /
 *    BLOCKED-C1/C2 in the Round 30 contract). None of these is faked by
 *    extending `TOKEN_SPECS`.
 *
 * Round 34 Stream B — Shadow Clone's real Attack Trigger (184.3 / 383.4.e):
 *  - `combat.ts::triggerShowdown` assigns the Attacker designation and records
 *    one `attacked` event per attacking Unit; the post-action trigger pass
 *    drains it (383.2.c) and queues the token body's ability from the instance
 *    descriptor. `finalizeTrigger` puts it on the Chain and `timing.ts`
 *    dispatches to `resolveTokenGrantedAbility` — the same FEPR path as a
 *    registered triggered ability. No Move event is reused or faked.
 *
 * Round 32 Stream C — token control change (rules 182/183/188):
 *  - `changeTokenControl` is the ONE primitive that moves CONTROL of a token
 *    on the Board. It keeps OWNERSHIP fixed (183), never touches the token's
 *    identity, keywords, damage or entry state, and physically relocates a
 *    Battlefield token into its OWNER's Base array (rule 056 — Base arrays are
 *    owner-keyed storage; CONTROL is the `controllerId` field). A Base token
 *    keeps its array position and only changes controller.
 *  - A Control change is not a Move (458.1): it does not exhaust, ready,
 *    damage or trigger the token. Recall to Base is likewise not a Move.
 *  - [Temporary] cleanup already keys on CONTROLLER (816.1.c) and scans every
 *    Base array, so a controlled token taken from its creator ceases at the
 *    NEW controller's Beginning Phase without a turn.ts change.
 *  - Real consumer: Possession (ogn-203-298, cards-token.ts) — "Choose an
 *    enemy unit at a battlefield. Take control of it and recall it." The card
 *    targets tokens and passes them through this primitive. It stays PARTIAL:
 *    controlling a non-token CARD Unit is not modelled, so the resolver fails
 *    loud for that target instead of silently doing nothing (see cards-token).
 *
 * Round 35 Stream B — non-Copy closure:
 *  - The attack TRIGGER of granted abilities (184.3) is IMPLEMENTED (Round 34
 *    B): Shadow Clone's "When I attack ..." is semantic instance data
 *    (`TOKEN_GRANTED_ABILITIES` / `CardInstance.grantedAbilities`), has a real
 *    `attacked` TriggerEvent producer (383.4.e / 464.2.c.3) and resolves
 *    through the ordinary FEPR chain. One Combat = one check per Unit, so
 *    re-staging never duplicates the Pending entry (383.4.e.2.a).
 *  - Recycle/Flow interaction (185.2.e / 829): a token that reaches a
 *    Non-Board zone ceases (186.1) and is therefore never a legal Recycle
 *    source nor a Flow play; and if a chosen banish target leaves the Trash
 *    before the attack trigger resolves, the instruction mistargets and is
 *    ignored (359.3.e.7 — no Assault branch).
 *  - owner!=controller: Base arrays are OWNER-keyed (056), so a controlled
 *    token's Standard/effect Move and combat Recall store it in the OWNER's
 *    array while `controllerId` keeps control (182/183/188).
 *
 * STILL PARTIAL — the ONLY blocker for the Reflection creating cards:
 *  - The COPY clause (479.1.b / 479.1.b.1). The variant creates the
 *    canonical 0-Might body and grants [Temporary]; it does NOT copy the
 *    chosen Unit's copyable traits. That is the Copy/Layer stream's job and is
 *    deliberately not faked here.
 *
 * Other PARTIAL scope (unchanged):
 *  - Appended domains (185.3.b.1) are now IMPLEMENTED as the token-only Layer
 *    primitive `appendTokenDomains` / `removeTokenDomainAppend`: they replace
 *    the `["Colorless"]` placeholder with the appended list, record
 *    `appendedDomains` (SEMANTIC), restore the placeholder on removal and
 *    audit every change. The ordinary domain readers (e.g. Decree of
 *    Insight's "enemy Body unit" predicate) consume the result with no token
 *    branch. It stays PARTIAL at the CARD level for one recorded reason: the
 *    pinned card pool has NO card that applies a domain to units/gear (rule
 *    185.3.b.1's own example text is not in the snapshot), so there is no
 *    registered production consumer yet; the primitive is exercised by tests
 *    and is the seam such a card must use — it is not invoked by a fabricated
 *    card.
 *  - Control change remains PARTIAL beyond the token case: a printed "lose
 *    control at end of turn" (Hostile Takeover), XP-additional-cost target
 *    widening (Conscription), and controlling a non-token card are not
 *    modelled. owner!=controller at creation/lifecycle is unchanged
 *    (182/183/816.1.c) and now also reachable through a real effect.
 *  - The Bird token's Deflect is represented as a keyword only (the keyword
 *    engine reads it; no Bird consumer is registered in this stream).
 *
 * Gold gear token (187.5) — Round 30 Stream B:
 *  The printed activated ability ("Kill this, [E]: [Reaction] — [Add] [A].")
 *  is now IMPLEMENTED as a registry entry in cards-token.ts:
 *  registerGoldTokenAbilities() declares costKillSource + costExhaust +
 *  resolvesImmediately on the GOLD token entity id, and actions.ts enumerates,
 *  validates and pays it through the ordinary activated-ability action. The
 *  creation side here is unchanged: Gold bodies in `NON_UNIT_TOKEN_SPECS` and
 *  the `Gold::exhausted` variant are still the only source of the token.
 *
 * The general Board-exit hook that Round 25 listed as missing is now closed
 * for tokens by `ceaseTokensOutsideBoard` + cleanup.ts (186.1): a token put
 * into Trash/hand/etc. by a generic card path is erased after the action.
 */
import type {
  CardInstance,
  ChainItem,
  GameState,
  PlayerId,
  TokenGrantedAbility,
} from "./types.js";
import { applyContestedOnArrival, UnsupportedRule, grantAssault, moveCardToZone, removeFromBattlefield } from "./effects.js";
import { runCopyBoardExitHook } from "./copy-exit-hook.js";
import { emitRuleEvent } from "./rule-events.js";
import { ceaseTokenAt } from "./token-identity.js";
import { clearBoardTypeState } from "./unit-type.js";
import { isBattlefieldIndex } from "./battlefield-slot.js";
import { baseUnitsControlledBy } from "./base-control.js";
import { entryReadyReplacement } from "./entry-ready.js";
import { finalizeNextPlay } from "./next-play-entitlement.js";
import { recordBattlefieldPlay } from "./turn-ledger.js";
import { TOKEN_SPECS, NON_UNIT_TOKEN_SPECS, TOKEN_TAGS, type UnitTokenSpec } from "./token-specs.js";
import {
  TOKEN_ZERO_PRINTED_COST,
  assertValidCostSnapshot,
  getCardDefinition,
  type CostSpec,
} from "./carddefs.js";

/** A battlefield index is the only numeric token location. */
export type TokenLocation = "base" | number;

export { TOKEN_SPECS, NON_UNIT_TOKEN_SPECS, TOKEN_TAGS, type UnitTokenSpec, type NonUnitTokenSpec } from "./token-specs.js";

/**
 * Tags a token entity is printed with (187.1–187.11).
 *
 * `TOKEN_TAGS` is exhaustive for the pinned pool, so a missing row is a table
 * bug. Creation fails loudly rather than emitting an untagged token whose tag
 * is unknowable.
 */
function tagsForTokenEntity(entityId: string): readonly string[] {
  const tags = TOKEN_TAGS[entityId];
  if (tags === undefined) {
    throw new Error(
      `tokens: token entity "${entityId}" has no TOKEN_TAGS entry (187.1–187.11); refusing to guess its printed tags`,
    );
  }
  return tags;
}

/** Same members, order-insensitive — used to keep variant tags and body tags in sync. */
function sameTagSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((tag) => set.has(tag));
}

// ─── Round 33 Stream C — granted abilities (184.3 / 187.11) ───

/**
 * Abilities printed ON a token body (rule 187.x), keyed by token entity.
 *
 * This table is deliberately separate from `TOKEN_SPECS`:
 *  - `TOKEN_SPECS` stays the characteristic body (Might / domains / keywords),
 *    exactly the eleven printed varieties;
 *  - an ability is not a characteristic table entry: it needs a runtime key and
 *    printed text for audit, and it is copied onto the created INSTANCE.
 *
 * Shadow Clone (187.11) is the only token body in the pinned pool whose text is
 * an ability. The creating cards repeat it as a reminder ("It has …"), so the
 * body is the single source of truth (no per-creating-card duplicate).
 *
 * The attack trigger is the real combat producer: `triggerShowdown` records an
 * `attacked` event for each attacking Unit (383.4.e / 464.2.c.3) and the
 * ordinary trigger pass detects this descriptor from the source instance. The
 * descriptor remains semantic state + an explicit runtime so the trigger path
 * and the effect executor stay separately testable; `resolveTokenGrantedAbility`
 * still refuses a data-only ability.
 */
export const TOKEN_GRANTED_ABILITIES: Readonly<
  Record<string, readonly TokenGrantedAbility[]>
> = Object.freeze({
  "Shadow Clone::Unit": Object.freeze([
    Object.freeze({
      abilityId: "shadow-clone-attack",
      kind: "triggered",
      timing: "attacked",
      text: TOKEN_SPECS["Shadow Clone::Unit"]!.abilityText,
      optional: true,
      triggerTarget: {
        description: "a unit card in your trash",
        countMin: 1,
        countMax: 1,
        sourceZones: ["trash"] as ("board" | "trash")[],
        cardTypes: ["Unit"] as ("Unit" | "Gear" | "Spell")[],
      },
      sourceEntityId: "Shadow Clone::Unit",
      duration: "whileOnBoard",
      runtime: "shadow-clone-attack",
    }),
  ] satisfies TokenGrantedAbility[]),
});

const NO_GRANTED_ABILITIES: readonly TokenGrantedAbility[] = [];

/** Abilities printed on a token ENTITY (empty for a body with none). */
export function tokenGrantedAbilities(
  entityId: string,
): readonly TokenGrantedAbility[] {
  return TOKEN_GRANTED_ABILITIES[entityId] ?? NO_GRANTED_ABILITIES;
}

/**
 * Effective token abilities (184.3, 479.1.b.1). A copy replaces the body's
 * creation abilities. The factory writes those descriptors in body order.
 * Grants appended after creation stay on the instance that received them.
 */
export function grantedAbilitiesOfToken(
  card: CardInstance,
): readonly TokenGrantedAbility[] {
  const grants = card.grantedAbilities ?? NO_GRANTED_ABILITIES;
  if (card.copiedRulesEntityId === undefined) return grants;
  const copied = tokenGrantedAbilities(card.copiedRulesEntityId);
  if (!grants.length) return copied;
  const creation = tokenGrantedAbilities(card.entityId);
  const later = grants.filter((grant, index) => {
    const initial = creation[index];
    return initial?.abilityId !== grant.abilityId || initial.sourceEntityId !== grant.sourceEntityId;
  });
  return [...copied, ...later];
}

/** True when the instance carries the named granted ability. */
export function hasTokenGrantedAbility(
  card: CardInstance,
  abilityId: string,
): boolean {
  return grantedAbilitiesOfToken(card).some(
    (ability) => ability.abilityId === abilityId,
  );
}

export interface ResolveShadowCloneAttackOptions {
  /**
   * Instance id of the Unit card in the controller's Trash to banish. Omitted
   * = the controller declined the "you may"; the ability performs nothing.
   */
  banishInstanceId?: string;
  /**
   * FEPR resolution only (359.3.e.7): a chosen target that changed zones before
   * the ability began resolving is MISTARGETED — the whole banish instruction
   * (and its "If you do" branch) is ignored, not an error. A direct API caller
   * keeps the historical fail-loud contract, so this defaults to false.
   */
  mistargetIsNoOp?: boolean;
}

export interface ResolveShadowCloneAttackResult {
  /** Instance id banished as part of the effect, or null when declined. */
  banishedInstanceId: string | null;
  /** Assault Value granted this turn (0 when declined). */
  assault: number;
}

/**
 * Execute Shadow Clone's printed attack ability (187.11) after its trigger has
 * been processed:
 *
 *   "When I attack, you may banish a unit from your trash. If you do, give me
 *    [Assault 4] this turn."
 *
 * WHAT THIS FUNCTION OWNS
 *  - the optional choice: no `banishInstanceId` = declined, no mutation;
 *  - legality of the banish target: a UNIT card physically in the CONTROLLER's
 *    Trash (108.2.d public Trash; 183 owner/controller are not conflated);
 *  - the real resolution: Trash → Banishment (not a Move, no death), then
 *    Assault 4 until end of turn through the single `grantAssault` entry point;
 *  - failure atomicity: every precondition (token on Board exactly once, has
 *    the granted ability, target physically in that player's Trash, Unit card)
 *    is validated BEFORE the first mutation, so a rejected call is a no-op.
 *
 * WHAT IT DOES NOT OWN: detection / finalization. Those live in `triggers.ts`
 * and put a Chain item for `triggerGrantedAbilityId` on the stack; the FEPR
 * resolver calls this function. It is never silently mapped onto a Move event.
 */
export function resolveShadowCloneAttack(
  state: GameState,
  tokenInstanceId: string,
  options: ResolveShadowCloneAttackOptions = {},
): ResolveShadowCloneAttackResult {
  const token = findBoardToken(state, tokenInstanceId);
  if (token === undefined) {
    throw new Error(
      `resolveShadowCloneAttack: token ${tokenInstanceId} is not on the Board (186)`,
    );
  }
  const attack = grantedAbilitiesOfToken(token).find(ability => ability.abilityId === "shadow-clone-attack" && ability.runtime === "shadow-clone-attack");
  if (!attack) {
    throw new Error(
      `resolveShadowCloneAttack: ${tokenInstanceId} does not carry its granted attack ability (184.3 / 187.11)`,
    );
  }

  return applyShadowCloneAttack(state, tokenInstanceId, token.controllerId, token, attack, options);
}

function applyShadowCloneAttack(
  state: GameState, tokenInstanceId: string, controllerId: PlayerId, token: CardInstance | undefined,
  attack: TokenGrantedAbility, options: ResolveShadowCloneAttackOptions, targetTrashEntrySeq?: number,
): ResolveShadowCloneAttackResult {

  // 403.1 / "you may": declining is a legal resolution and mutates nothing. It
  // is checked AFTER identity validation so a wrong token/target still fails
  // loud instead of being mistaken for a decline.
  if (options.banishInstanceId === undefined) {
    state.resolutionTraces.push(
      `token-granted-ability:shadow-clone-attack/${tokenInstanceId} declined (187.11; 403.1)`,
    );
    return { banishedInstanceId: null, assault: 0 };
  }

  const controller = state.players[controllerId];
  if (controller === undefined || controller.id !== controllerId) {
    throw new Error(
      `resolveShadowCloneAttack: state has no controller p${String(controllerId)} (182)`,
    );
  }

  // The printed "your trash" is the CONTROLLER's Trash, never the owner's. An
  // owner!=controller token (Possession, 188) must read the new controller.
  const banished = controller.trash.find(
    (card) => card.instanceId === options.banishInstanceId &&
      (targetTrashEntrySeq === undefined || card.trashEntrySeq === targetTrashEntrySeq),
  );
  if (banished === undefined) {
    if (options.mistargetIsNoOp === true) {
      // 359.3.e.7: at resolution, a target that left the declared zone makes
      // the instruction impossible, so it is ignored. "If you do" therefore
      // does not happen either (no Assault grant).
      state.resolutionTraces.push(
        `token-granted-ability:shadow-clone-attack/${tokenInstanceId} mistargeted — original trash object ${options.banishInstanceId} is gone; banish instruction ignored (359.3.e.4/7)`,
      );
      return { banishedInstanceId: null, assault: 0 };
    }
    throw new Error(
      `resolveShadowCloneAttack: ${String(options.banishInstanceId)} is not in player ${controllerId}'s Trash (187.11)`,
    );
  }
  if (banished.zone !== "trash") {
    throw new Error(
      `resolveShadowCloneAttack: card ${banished.instanceId} is physically in Trash but its zone is "${banished.zone}" (source mismatch)`,
    );
  }
  if (banished.cardType !== "Unit") {
    throw new Error(
      `resolveShadowCloneAttack: card ${banished.instanceId} is ${banished.cardType}, not a Unit (187.11)`,
    );
  }
  if (isTokenEntity(banished.entityId)) {
    // 186.1: a token cannot persist in Trash. Reaching this state means an
    // earlier cleanup was skipped; refuse instead of banishing corrupt state.
    throw new Error(
      `resolveShadowCloneAttack: ${banished.instanceId} is a token in Trash (186.1); refusing to banish corrupt state`,
    );
  }
  const banishedOwner = state.players[banished.ownerId];
  if (banishedOwner === undefined || banishedOwner.id !== banished.ownerId) {
    throw new Error(
      `resolveShadowCloneAttack: card ${banished.instanceId} has no valid owner p${String(banished.ownerId)} (183)`,
    );
  }

  // R84 — the banish goes through the ONE zone-move primitive, exactly like
  // every other path into Banishment (428.1/428.2). It performs the same
  // owner routing (108.6.a/b — `banishedOwner` above is the same player), the
  // same 124.1/124.2 reset and, new in R84, records the `BanishRecord` that
  // makes a "When this is banished" trigger observable. No local push into
  // `banishment` remains: a second writer here would silently skip the record.
  moveCardToZone(state, banished, "banishment", {
    banishSource: "shadow-clone-attack",
  });
  if (token) grantAssault(state, tokenInstanceId, 4, "untilEndOfTurn", attack.sourceEntityId, tokenInstanceId);

  state.resolutionTraces.push(
    `token-granted-ability:shadow-clone-attack/${tokenInstanceId} banished ${banished.entityId}/${banished.instanceId} from p${controllerId} trash` +
      (token ? " and granted Assault 4 this turn (187.11/807.2)" : "; source left the Board (124)"),
  );
  return { banishedInstanceId: banished.instanceId, assault: token ? 4 : 0 };
}

export interface ResolveTokenGrantedAbilityOptions {
  /** Optional effect choices (Shadow Clone's banish target). */
  banishInstanceId?: string;
  /** 359.3.e.7 resolution-only mistarget handling (see resolveShadowCloneAttack). */
  mistargetIsNoOp?: boolean;
}

/**
 * Single dispatcher for a token's granted ability. Keeps "which runtime" out of
 * card handlers: an unknown or data-only ability fails loud (never a silent
 * no-op) so a future grant cannot look implemented while doing nothing.
 */
export function resolveTokenGrantedAbility(
  state: GameState,
  tokenInstanceId: string,
  abilityId: string,
  options: ResolveTokenGrantedAbilityOptions = {},
  finalized?: Pick<ChainItem, "controllerId" | "triggerSourceObjectKey" | "targetTrashEntrySeq">,
): ResolveShadowCloneAttackResult {
  const live = findBoardToken(state, tokenInstanceId);
  const sourceKey = finalized?.triggerSourceObjectKey;
  const token = sourceKey === undefined || live?.boardObjectKey === sourceKey ? live : undefined;
  if (!token && !finalized) {
    throw new Error(
      `resolveTokenGrantedAbility: token ${tokenInstanceId} is not on the Board (186)`,
    );
  }
  const ability = (token && grantedAbilitiesOfToken(token).find(entry => entry.abilityId === abilityId)) ??
    (finalized && Object.values(TOKEN_GRANTED_ABILITIES).flat().find(entry => entry.abilityId === abilityId));
  if (ability === undefined) {
    throw new UnsupportedRule(
      "184.3",
      `resolveTokenGrantedAbility: ${tokenInstanceId} does not carry granted ability "${abilityId}"`,
    );
  }
  if (ability.runtime === "shadow-clone-attack") {
    if (!finalized) return resolveShadowCloneAttack(state, tokenInstanceId, options);
    return applyShadowCloneAttack(state, tokenInstanceId, finalized.controllerId, token, ability, options, finalized.targetTrashEntrySeq);
  }
  throw new UnsupportedRule(
    "184.3",
    `resolveTokenGrantedAbility: granted ability "${abilityId}" on ${tokenInstanceId} has no runtime executor (runtime "${ability.runtime}"); the printed text is recorded but its trigger/resolution is not implemented`,
  );
}

/** Locate a token on the Board exactly once (Base or a Battlefield), by object identity. */
function findBoardToken(
  state: GameState,
  instanceId: string,
): CardInstance | undefined {
  let found: CardInstance | undefined;
  for (const player of state.players) {
    const card = player.base.find((candidate) => candidate.instanceId === instanceId);
    if (card === undefined) continue;
    if (found !== undefined) {
      throw new Error(
        `findBoardToken: token ${instanceId} appears more than once on the Board`,
      );
    }
    found = card;
  }
  for (const battlefield of state.battlefields) {
    const card = battlefield.units.find(
      (candidate) => candidate.instanceId === instanceId,
    );
    if (card === undefined) continue;
    if (found !== undefined) {
      throw new Error(
        `findBoardToken: token ${instanceId} appears more than once on the Board`,
      );
    }
    found = card;
  }
  return found;
}

// ─── Round 25 Stream B — creation variants ───────────────────

/**
 * One printed CREATION VARIANT: a canonical token body plus the
 * characteristics the creating text appends to it.
 *
 * Why a separate table instead of more `TOKEN_SPECS` entries: rules
 * 187.1–187.11 define exactly eleven token varieties, and all eleven are
 * already in `TOKEN_SPECS` / `NON_UNIT_TOKEN_SPECS`. Cards such as Azir
 * ("Your Sand Soldiers have [Weaponmaster]") or Sprite Call ("a ready 3 [M]
 * Sprite unit token with [Temporary]") do not create a new variety — they
 * create one of those bodies with an appended keyword or a non-default entry
 * state (184.1 / 184.3). Keeping those in their own table means the Unit body
 * contract and the entity identity stay intact.
 *
 * Invariants enforced by `createToken`:
 *  - `tokenEntityId` MUST be an existing body of the matching `cardType`;
 *    a variant can never invent an entity or a stat line.
 *  - The created `CardInstance.entityId` is that canonical body, never
 *    `specId` — `isTokenEntity`, `ceaseTokenOnBoard` and `isTemporaryToken`
 *    therefore keep working unchanged.
 *  - `appendedKeywords` are merged into the instance keyword list; abilities
 *    that cannot be represented on `CardInstance` stay documented in
 *    `ruleBasis` instead of being silently dropped.
 */
export interface TokenCreationSpec {
  /** Stable key of this table. NEVER an entity id. */
  readonly specId: string;
  /** Canonical body; must exist in `TOKEN_SPECS` or `NON_UNIT_TOKEN_SPECS`. */
  readonly tokenEntityId: string;
  /** Must equal the canonical body's card type. */
  readonly cardType: "Unit" | "Gear";
  /** Keywords the creating text appends to the printed body (184.3). */
  readonly appendedKeywords: readonly string[];
  /**
   * Entry state when the creating effect does not override it (184.1 /
   * 143.4). "Play a ready …" / "play … exhausted" are printed directions, so
   * they belong to the variant, not to the generic default.
   */
  readonly defaultReady: boolean;
  /**
   * Printed tag(s) from rules 187.1–187.11. MUST equal the canonical body's
   * `TOKEN_TAGS` entry; `planCreation` rejects a divergent variant. The value
   * is not written here — the body table is the single source of truth.
   */
  readonly tags: readonly string[];
  /**
   * 206/WP-C2 — printed cost of the created token, if the creating effect
   * prints one. Absent means the owner-decided default of **0** (a token has
   * no printed cost); `createToken` writes the resolved value onto the
   * instance's `costSnapshot`, so `costOfObject()` never has to guess.
   */
  readonly printedCost?: CostSpec;
  /** Printed creating card(s) + rules that fix every value above. */
  readonly ruleBasis: string;
}

/**
 * 206/WP-C2 — resolve the printed cost of a creation variant.
 *
 * Owner口径: a token has no printed cost, so an absent `printedCost` means
 * **0**, never `undefined` (callers must not have to guess). A declared value
 * is validated before any state is touched.
 *
 * @throws Error when a declared `printedCost` is malformed.
 */
export function resolveTokenPrintedCost(spec: TokenCreationSpec): CostSpec {
  if (spec.printedCost === undefined) return TOKEN_ZERO_PRINTED_COST;
  return assertValidCostSnapshot(
    spec.printedCost,
    `createToken: spec "${spec.specId}".printedCost`,
  );
}

/**
 * The creating-text variants this stream supports. All reuse a canonical
 * body; none adds a new variety or a new stat line.
 */
export const TOKEN_CREATION_SPECS: Readonly<Record<string, TokenCreationSpec>> =
  Object.freeze({
    "Tentacle::base": {
      specId: "Tentacle::base", tokenEntityId: "Tentacle::Unit", cardType: "Unit",
      appendedKeywords: [], defaultReady: false, tags: ["Bilgewater"],
      ruleBasis: "core-20261009: ven-109-166 / 184.1 / 187.10 — play a 1 Might Tentacle from Bilgewater.",
    },
    // "play a 1 [M] Recruit unit token" (ogn-211-298, ogn-222-298,
    // ogn-239-298). The snapshot prints three Recruit entities (271/272/273)
    // that differ only by printing; the Origins creating cards use the OGN
    // #271 identity. No keyword or entry-state change, so this variant exists
    // to give the batch API a canonical Recruit spec instead of letting a
    // caller hand-pick an arbitrary entity id.
    "Recruit::base": {
      specId: "Recruit::base",
      tokenEntityId: "Recruit 271 Buff::Unit",
      cardType: "Unit",
      appendedKeywords: [],
      defaultReady: false,
      tags: ["Recruit"],
      ruleBasis:
        "ogn-211-298 / ogn-222-298 / ogn-239-298 ('play a 1 [M] Recruit unit " +
        "token'); rules 187.1 (1 [M] Recruit, Recruit tag); ogn-271-298 " +
        "snapshot token entity (Unit/Token, might 1, domain [\"Colorless\"]); " +
        "184.1 (exhausted default), 185.3.b (no domain).",
    },
    // "Play a ready 3 [M] Sprite unit token with [Temporary]." — Sprite Call
    // (ogn-094-298), Sprite Burst (unl-069-219), Sprite Mother (ogn-106-298),
    // Sprite Queen (unl-084-219), Trevor Snoozebottom (unl-048-219).
    "Sprite::ready-temporary": {
      specId: "Sprite::ready-temporary",
      tokenEntityId: "Sprite 274 Buff::Unit",
      cardType: "Unit",
      appendedKeywords: [],
      defaultReady: true,
      tags: ["Fae"],
      ruleBasis:
        "ogn-094-298 / unl-069-219 / ogn-106-298 / unl-084-219 / " +
        "unl-048-219 ('a ready 3 [M] Sprite unit token with [Temporary]'); " +
        "rules 187.2 (3 [M] Sprite, Fae tag, Temporary), 184.1 (ready as " +
        "printed instead of the exhausted default), 816 (Temporary " +
        "lifecycle), 185.3.b (no domain).",
    },
    // "Play two Reflection unit tokens here. They become copies of me." —
    // Keeper of Masks (unl-081-219). No "ready" and no "[Temporary]" is printed
    // on the tokens, so they take the Unit default entry (exhausted, 184.1). The
    // COPY clause is applied by the Keeper to each returned instance (184.3,
    // 479.1.b); [Temporary] arrives as a copied keyword (816).
    "Reflection::base": {
      specId: "Reflection::base",
      tokenEntityId: "Reflection::Unit",
      cardType: "Unit",
      appendedKeywords: [],
      defaultReady: false,
      tags: [],
      ruleBasis:
        "unl-081-219 ('When you play me, play two Reflection unit tokens here. " +
        "They become copies of me.'); rules 187.6 (0 [M] Reflection, domainless), " +
        "184.1 (exhausted default entry), 184.3 (copy applied by the creating " +
        "effect), 479.1.b (copy), 816 (Temporary arrives as a copied keyword).",
    },
    // "Play a ready Reflection unit token … Give it [Temporary]." — Mirror
    // Image (unl-200-219) and LeBlanc - Deceiver (unl-199-219 / unl-235-219).
    // The COPY clause is applied by the
    // creating effect to the returned instance (184.3); it is not a printed
    // characteristic of the 0-Might body.
    "Reflection::ready-temporary": {
      specId: "Reflection::ready-temporary",
      tokenEntityId: "Reflection::Unit",
      cardType: "Unit",
      appendedKeywords: ["Temporary"],
      defaultReady: true,
      tags: [],
      ruleBasis:
        "unl-200-219 / unl-199-219 / unl-235-219 / unl-081-219 ('Play a ready " +
        "Reflection unit token … Give it [Temporary]'); rules 187.6 (0 [M] " +
        "Reflection, domainless), 184.1 (ready entry as printed), 184.3 " +
        "(copy + Temporary are applied by the creating effect), 816 " +
        "(Temporary lifecycle). Copy itself is NOT modelled and remains the " +
        "caller's documented gap.",
    },
    // Azir - Emperor of the Sands (sfd-197-221 / opp-197-221 / sfd-247-221):
    // "Your Sand Soldiers have [Weaponmaster]." The keyword is an appended
    // characteristic of every Sand Soldier token that player controls.
    "Sand Soldier::weaponmaster": {
      specId: "Sand Soldier::weaponmaster",
      tokenEntityId: "Sand Soldier::Unit",
      cardType: "Unit",
      appendedKeywords: ["Weaponmaster"],
      defaultReady: false,
      tags: ["Shurima"],
      ruleBasis:
        "sfd-197-221 / opp-197-221 / sfd-247-221 ('Your Sand Soldiers have " +
        "[Weaponmaster]'); rules 187.3 (2 [M] Sand Soldier, Shurima tag), " +
        "184.3 (the static grant appends the keyword to the created token), " +
        "808 (Weaponmaster), 185.3.b (no domain).",
    },
    // The overwhelmingly common Gold creating text: "play a Gold gear token
    // exhausted." (sfd-130-221, sfd-155-221, sfd-174-221 and 25 more). The
    // printed activated ability ("Kill this, [E]: [Reaction] — [Add] [A]")
    // belongs to the Gold BODY and is registered in cards-token.ts, so every
    // creating variant shares it; this entry only fixes the creation facts.
    "Gold::exhausted": {
      specId: "Gold::exhausted",
      tokenEntityId: "Gold::Gear",
      cardType: "Gear",
      appendedKeywords: [],
      defaultReady: false,
      tags: [],
      ruleBasis:
        "sfd-130-221 / sfd-155-221 / sfd-174-221 et al. ('play a Gold gear " +
        "token exhausted'); rules 187.5 (domainless Gold gear token with " +
        "'[Reaction][>] Kill this, [E]: [Add] [A]'), 184.1 (exhausted entry " +
        "as printed), 440.2 (created directly into the named zone). The " +
        "printed activated ability is registered once for the token entity " +
        "in cards-token.ts (Round 30 Stream B), not per creating card.",
    },
    // "play a Bomb gear token to a battlefield" (Amateur Demolitionist, Ziggs,
    // Explosimian). Entry state is not printed, so the Gear default (exhausted,
    // 184.1) applies. Death trigger is intentionally not modelled yet.
    "Bomb::base": {
      specId: "Bomb::base",
      tokenEntityId: "Bomb::Gear",
      cardType: "Gear",
      appendedKeywords: [],
      defaultReady: false,
      tags: [],
      ruleBasis:
        "official-gallery-20261031 ('play a Bomb gear token to a " +
        "battlefield'); 184.1 (exhausted default, entry state not printed), " +
        "440.2 (created directly into the named zone), 185.3.b (no domain).",
    },
  });

/** Options for `createUnitToken`. */
export interface CreateUnitTokenOptions {
  /** Token entity ID; must be a key of `TOKEN_SPECS`. */
  tokenEntityId: string;
  /**
   * Controller of the created token (182). When the creating effect names a
   * different controller (182's explicit exception) this is that player.
   */
  controllerId: PlayerId;
  /**
   * Owner of the created token (183: the player who controlled the creating
   * effect). Defaults to `controllerId`; supply it only when 182 makes the
   * controller different.
   */
  ownerId?: PlayerId;
  /** "base" or a battlefield index (440.2: created directly to that zone). */
  location: TokenLocation;
  /**
   * Whether the token enters ready (184.1). Default false: a Unit token enters
   * exhausted unless the creating effect says otherwise.
   */
  ready?: boolean;
}

/** True when `entityId` names a Unit, Gear or Battlefield token variety known here. */
export function isTokenEntity(entityId: string): boolean {
  return (
    Object.hasOwn(TOKEN_SPECS, entityId) ||
    Object.hasOwn(NON_UNIT_TOKEN_SPECS, entityId)
  );
}

/**
 * True when this instance is a token whose printed keywords include
 * [Temporary] (816.1.a / 187.2).
 *
 * The keyword is read from the INSTANCE, not from `getCardDefinition`: a token
 * is not a card and has no registered definition, so the definition-based
 * `temporary: true` path in turn.ts can never see it. 816.3 makes this the
 * correct source of truth — having Temporary is a characteristic of the
 * permanent itself.
 */
export function isTemporaryToken(card: CardInstance): boolean {
  return isTokenEntity(card.entityId) && (card.keywords?.includes("Temporary") ?? false);
}

/**
 * Remove a token from the Board because it ceases to exist (186.1).
 *
 * A token exists only on the Board (or the Chain). It is therefore spliced out
 * of its physical container — the controller's `base` array or a Battlefield's
 * `units` array — and is NEVER written to Trash, hand, banishment or any other
 * zone. No death record is produced: this is a "ceases to exist" departure,
 * not a kill that moves a card to Trash (186.1 / 816.1.b).
 *
 * The function is BY OBJECT IDENTITY and idempotent: a token that already left
 * the Board is simply not found, so a repeated cleanup pass cannot remove (or
 * trace) it twice.
 *
 * @returns true when the token was on the Board and was detached.
 * @throws Error when a non-token instance is passed — token cleanup must never
 *         silently delete a card.
 */
export function ceaseTokenOnBoard(
  state: GameState,
  token: CardInstance,
): boolean {
  if (!isTokenEntity(token.entityId)) {
    throw new Error(
      `ceaseTokenOnBoard: ${token.instanceId} is not a token entity (${token.entityId}); a token cleanup must never remove a card`,
    );
  }

  let removed = false;
  for (const player of state.players) {
    const index = player.base.indexOf(token);
    if (index >= 0) {
      player.base.splice(index, 1);
      removed = true;
    }
  }
  for (const battlefield of state.battlefields) {
    // E4 step 2.5: a token may sit in `units` or in the Battlefield's Facedown
    // Zone container (107.3.a); ceasing on the Board must find both.
    if (removeFromBattlefield(battlefield, token) !== undefined) removed = true;
  }
  // 124.1 / 124.2: a copy effect on the token ends when the token leaves the
  // Board — the same Board-exit seam effects.ts::moveCardToZone uses, so the
  // ceased token's copy record is dropped and not left behind.
  if (removed) {
    if (!token.hidden) emitRuleEvent(state, () => ({ type: "TokenLeft", instanceId: token.instanceId, entityId: token.entityId }));
    runCopyBoardExitHook(state, token.instanceId);
    clearBoardTypeState(token);
  }
  return removed;
}

/** Options for `changeTokenControl`. */
export interface ChangeTokenControlOptions {
  recall?: boolean;
  /**
   * Human-readable source of the change, appended to the audit trace
   * (e.g. "Possession"). Never read by any rule; purely for replay/audit.
   */
  reason?: string;
}

/**
 * Move CONTROL of a token on the Board to another player (182/183/188).
 *
 * What changes:
 *  - `controllerId` becomes `newControllerId`.
 *  - A token at a Battlefield is recalled into its OWNER's Base array and its
 *    `zone` becomes "base" (`battlefieldIndex` cleared). Recall is not a Move
 *    (458.1), so exhaustion, damage and statuses are untouched.
 *  - A token already in Base keeps its physical array position; only control
 *    changes.
 *
 * What NEVER changes:
 *  - `ownerId` (183: ownership is independent of control, and a token's owner
 *    is the player who controlled the effect that created it). Every
 *    owner-routed exit — Trash moves, physical storage (056) — keeps using the
 *    owner.
 *  - The token's printed characteristics (`entityId`, Might, keywords, tags)
 *    and its instance identity. Control is not a copy effect (450.1.b).
 *
 * Storage model (056): Base arrays are keyed by OWNER, so a token owned by P1
 * but controlled by P0 is physically stored in P1's Base array while its
 * `controllerId` is P0. `findBoardCard`, the [Temporary] sweep and
 * `ceaseTokenOnBoard` all scan every Base array by identity, so control — not
 * array position — decides rule ownership of the object. A corrupt state where
 * the token sits in a non-owner Base array fails loud instead of silently
 * normalising (that would hide a 056 violation).
 *
 * Failure is atomic: the token type, the new controller and the token's exact
 * Board location are all validated, and the target container/index are located,
 * BEFORE the first mutation. A rejected call leaves the state byte-identical.
 *
 * Idempotence: asking for the controller the token already has returns false
 * and mutates nothing (the effect happened, but no control change occurred).
 *
 * @returns true when control actually changed.
 * @throws Error when the object is not a token, the player is illegal, or the
 *         token is not on the Board / not in owner-keyed storage.
 */
export function changeTokenControl(
  state: GameState,
  token: CardInstance,
  newControllerId: PlayerId,
  options: ChangeTokenControlOptions = {},
): boolean {
  // A token-only primitive: controlling a card Unit is a separate, unimplemented
  // card-control path. Never let a token helper silently relocate a card.
  if (!isTokenEntity(token.entityId)) {
    throw new Error(
      `changeTokenControl: ${token.instanceId} is not a token entity (${token.entityId}); control change of a card is not modelled by this token primitive (188)`,
    );
  }

  // 182: only a player of this duel can control a Game Object. Runtime
  // validation is intentional because the value comes from an unvalidated
  // action/card payload.
  if (newControllerId !== 0 && newControllerId !== 1) {
    throw new Error(
      `changeTokenControl: newControllerId ${String(newControllerId)} is not a legal player (182)`,
    );
  }
  const newController = state.players[newControllerId];
  if (newController === undefined || newController.id !== newControllerId) {
    throw new Error(
      `changeTokenControl: state has no player ${String(newControllerId)} (182)`,
    );
  }

  const previousControllerId = token.controllerId;

  // Locate by OBJECT IDENTITY before mutating. A token that already left the
  // Board (or a hand-built foreign copy with the same instanceId) must never be
  // control-changed: the caller's object is not the Board object. This check
  // precedes the idempotence check so an off-Board token is reported loudly
  // even when the requested controller happens to equal its stale field.
  let baseOwnerIndex = -1;
  for (let p = 0; p < state.players.length; p++) {
    if (state.players[p]!.base.includes(token)) {
      baseOwnerIndex = p;
      break;
    }
  }
  let battlefieldIndex = -1;
  let battlefieldUnitIndex = -1;
  for (let b = 0; b < state.battlefields.length; b++) {
    const index = state.battlefields[b]!.units.indexOf(token);
    if (index >= 0) {
      battlefieldIndex = b;
      battlefieldUnitIndex = index;
      break;
    }
  }

  if ((baseOwnerIndex >= 0) === (battlefieldIndex >= 0)) {
    throw new Error(
      `changeTokenControl: token ${token.instanceId} is not on the Board exactly once (base=${baseOwnerIndex >= 0}, battlefield=${battlefieldIndex >= 0}); control can only change for a Board permanent (188)`,
    );
  }

  // Idempotence: a token the requested player already controls is on the
  // Board, but no control change is needed. Nothing is mutated.
  if (previousControllerId === newControllerId) return false;

  // 056: Base storage is keyed by owner. Fail loud on a corrupt fixture rather
  // than "fixing" it by moving another player's card storage.
  if (baseOwnerIndex >= 0 && baseOwnerIndex !== token.ownerId) {
    throw new Error(
      `changeTokenControl: token ${token.instanceId} (owner p${token.ownerId}) is physically in p${baseOwnerIndex}'s Base array (056); refusing to change control from owner-keyed storage`,
    );
  }

  if (options.recall === false) {
    token.controllerId = newControllerId;
    if (battlefieldIndex >= 0) applyContestedOnArrival(state, battlefieldIndex, newControllerId);
    state.resolutionTraces.push(`token-control-change:${token.entityId}/${token.instanceId} p${previousControllerId}->p${newControllerId} stays in place`);
    return true;
  }

  // ── Mutate (every precondition has passed) ──────────────────
  if (battlefieldIndex >= 0) {
    state.battlefields[battlefieldIndex]!.units.splice(battlefieldUnitIndex, 1);
    // 056 / 458.1: recall is not a Move; store in the OWNER's Base array and
    // let `controllerId` carry control.
    state.players[token.ownerId].base.push(token);
    token.zone = "base";
    token.battlefieldIndex = undefined;
  } else {
    // Base → Base: keep the array position (deterministic order) and rewrite
    // only the zone fields that a prior Battlefield placement may have left.
    token.zone = "base";
    token.battlefieldIndex = undefined;
  }
  token.controllerId = newControllerId;

  const suffix = options.reason === undefined ? "" : ` ${options.reason}`;
  state.resolutionTraces.push(
    `token-control-change:${token.entityId}/${token.instanceId} p${previousControllerId}->p${newControllerId} owner p${token.ownerId} at ${battlefieldIndex >= 0 ? `battlefield ${battlefieldIndex}` : "base"}${suffix} (188/182/183; recall is not a move 458.1)`,
  );
  return true;
}

// ─── Round 38 Stream A — appended domains (185.3.b.1) ───────

/**
 * The six domains of the pinned card pool (185.1). 185.3.b.1 lets an applied
 * Layer effect append one of these to a token; `Colorless` and `Universal`
 * are engine placeholders, never appendable domains.
 */
export const TOKEN_APPENDABLE_DOMAINS: readonly string[] = Object.freeze([
  "Fury",
  "Calm",
  "Mind",
  "Body",
  "Chaos",
  "Order",
]);

/** Options shared by the append/remove domain primitives. */
export interface TokenDomainAppendOptions {
  /**
   * Human-readable source of the applied effect, appended to the audit trace
   * (e.g. a card name). Never read by any rule; purely for replay/audit.
   */
  reason?: string;
}

/**
 * Validate a token argument and locate it on the Board by OBJECT IDENTITY.
 *
 * Both 185.3.b.1 primitives must operate on the real Board permanent, not on a
 * stale/hand-built copy with the same `instanceId`. A token exists only on the
 * Board (186), so a token that left it can never receive an applied effect.
 */
function locateTokenOnBoard(
  state: GameState,
  token: CardInstance,
  caller: string,
): "base" | `battlefield:${number}` {
  if (!isTokenEntity(token.entityId)) {
    throw new Error(
      `${caller}: ${token.instanceId} is not a token entity (${token.entityId}); appended domains (185.3.b.1) are a token-only Layer effect`,
    );
  }

  let inBase = false;
  for (const player of state.players) {
    if (player.base.includes(token)) {
      inBase = true;
      break;
    }
  }
  let battlefieldIndex = -1;
  for (let b = 0; b < state.battlefields.length; b++) {
    if (state.battlefields[b]!.units.includes(token)) {
      battlefieldIndex = b;
      break;
    }
  }
  if (inBase === (battlefieldIndex >= 0)) {
    throw new Error(
      `${caller}: token ${token.instanceId} is not on the Board exactly once (base=${inBase}, battlefield=${battlefieldIndex >= 0}); a token exists only on the Board (186)`,
    );
  }
  return inBase ? "base" : `battlefield:${battlefieldIndex}`;
}

/**
 * Normalize and validate a comma-free list of domains to append (185.3.b.1).
 * Unknown names fail loud instead of writing a domain no rule can read.
 */
function assertAppendableDomains(domains: readonly string[], caller: string): string[] {
  if (!Array.isArray(domains) || domains.length === 0) {
    throw new Error(`${caller}: at least one domain must be supplied (185.3.b.1)`);
  }
  const result: string[] = [];
  for (const domain of domains) {
    if (typeof domain !== "string" || domain.length === 0) {
      throw new Error(`${caller}: domain names must be non-empty strings (185.3.b.1)`);
    }
    if (!TOKEN_APPENDABLE_DOMAINS.includes(domain)) {
      throw new Error(
        `${caller}: "${domain}" is not a domain of the pinned pool (185.1/185.3.b.1); appendable domains are ${TOKEN_APPENDABLE_DOMAINS.join(", ")}`,
      );
    }
    if (!result.includes(domain)) result.push(domain);
  }
  return result;
}

/**
 * Append domains to a token through an APPLIED LAYER EFFECT (185.3.b.1).
 *
 * 185.3.b: a token has no printed domain; creation writes the placeholder
 * `["Colorless"]`. This primitive is the ONE write path that turns that
 * placeholder into real domains:
 *  - the appended list is kept in `appendedDomains` (SEMANTIC, auditable);
 *  - `domains` becomes exactly the appended list, so the ordinary domain
 *    readers (e.g. Decree of Insight's "enemy Body unit" target predicate)
 *    see the token without any special token branch;
 *  - `Colorless` is restored when the last applied domain is removed.
 *
 * Scope: tokens only, Board only, and characteristics other than domain are
 * untouched (this is not a copy effect, 450.1.b). Failure is atomic: token
 * identity, Board location and domain names are validated BEFORE mutation.
 *
 * Idempotence: domains already appended are skipped; if nothing new would be
 * added, the function returns false and mutates nothing.
 *
 * @returns true when at least one domain was appended.
 */
export function appendTokenDomains(
  state: GameState,
  token: CardInstance,
  domains: readonly string[],
  options: TokenDomainAppendOptions = {},
): boolean {
  const caller = "appendTokenDomains";
  const location = locateTokenOnBoard(state, token, caller);
  const requested = assertAppendableDomains(domains, caller);

  const current = token.appendedDomains ?? [];
  const added = requested.filter((domain) => !current.includes(domain));
  if (added.length === 0) return false;

  const next = [...current, ...added];
  token.appendedDomains = next;
  // 185.3.b.1: the applied domain replaces the domainless placeholder. Keeping
  // "Colorless" would leave a token that both has and has not a domain.
  token.domains = [...next];

  const suffix = options.reason === undefined ? "" : ` ${options.reason}`;
  state.resolutionTraces.push(
    `token-domain-append:${token.entityId}/${token.instanceId} +[${added.join(", ")}] domains=[${next.join(", ")}] at ${location}${suffix} (185.3.b.1)`,
  );
  return true;
}

/**
 * Remove domains previously appended by `appendTokenDomains` (the applied
 * Layer effect ended). 185.3.b.1 is a Layer append, not a permanent rewrite,
 * so the token must be able to fall back to its domainless body.
 *
 * Removing a domain that was never appended is a caller bug (it would silently
 * hide a mismatched layer) and fails loud. If no applied domains remain,
 * `appendedDomains` is deleted and `domains` returns to `["Colorless"]`, which
 * restores the exact pre-append serialized/hashed shape.
 *
 * @returns true when at least one domain was removed.
 */
export function removeTokenDomainAppend(
  state: GameState,
  token: CardInstance,
  domains: readonly string[],
  options: TokenDomainAppendOptions = {},
): boolean {
  const caller = "removeTokenDomainAppend";
  const location = locateTokenOnBoard(state, token, caller);
  const requested = assertAppendableDomains(domains, caller);

  const current = token.appendedDomains ?? [];
  const missing = requested.filter((domain) => !current.includes(domain));
  if (missing.length === 0 && current.length === 0) return false;
  if (missing.length > 0) {
    throw new Error(
      `${caller}: [${missing.join(", ")}] was not appended to token ${token.instanceId} (current appended: [${current.join(", ")}]) (185.3.b.1)`,
    );
  }

  const next = current.filter((domain) => !requested.includes(domain));
  if (next.length === 0) {
    delete token.appendedDomains;
    token.domains = ["Colorless"];
  } else {
    token.appendedDomains = next;
    token.domains = [...next];
  }

  const suffix = options.reason === undefined ? "" : ` ${options.reason}`;
  state.resolutionTraces.push(
    `token-domain-remove:${token.entityId}/${token.instanceId} -[${requested.join(", ")}] domains=[${token.domains.join(", ")}] at ${location}${suffix} (185.3.b.1)`,
  );
  return true;
}

/**
 * Create one Unit token (440.1) and place it in the requested location.
 *
 * Base tokens go into the controller's `base` array; battlefield tokens go
 * into that battlefield's `units` array (the authoritative on-board container
 * for Units — rules 148.2 / 435.4). The returned instance is the same object
 * stored in the state.
 *
 * Failure is explicit and atomic: every argument is validated and the instance
 * ID is computed BEFORE the state is touched, so a rejected call leaves the
 * state byte-identical (no half-created token, no partial zone entry).
 *
 * @throws UnsupportedRule when the token variety is not defined.
 * @throws Error when the controller or location is not legal for this state.
 */
export function createUnitToken(
  state: GameState,
  options: CreateUnitTokenOptions,
  // Only the play completion wrapper supplies true (185.2.a/d, 369.3).
  viaPlay = false,
): CardInstance {
  const { tokenEntityId } = options;

  // 1. The token variety must be defined. An unknown token is a rules gap,
  //    never a silently invented 0/0 body.
  const spec = TOKEN_SPECS[tokenEntityId];
  if (spec === undefined) {
    throw new UnsupportedRule(
      "439",
      `createUnitToken: token entity "${tokenEntityId}" is not defined in TOKEN_SPECS`,
    );
  }

  return placeToken(state, options, {
    entityId: spec.entityId,
    cardType: spec.cardType,
    domains: spec.domains,
    keywords: spec.keywords,
    tags: tagsForTokenEntity(spec.entityId),
    abilities: tokenGrantedAbilities(spec.entityId),
    might: spec.might,
    // 206/WP-C2: the legacy per-variety entry points create a token with no
    // printed cost, i.e. the owner-decided 0.
    printedCost: TOKEN_ZERO_PRINTED_COST,
    operation: "createUnitToken",
  }, viaPlay);
}

/** Options for `createGearToken`. Four fields mirror `CreateUnitTokenOptions`. */
export interface CreateGearTokenOptions {
  /** Token entity ID; must be a key of `NON_UNIT_TOKEN_SPECS` with type Gear. */
  tokenEntityId: string;
  /** Controller of the created token (182; may differ from the owner). */
  controllerId: PlayerId;
  /** Owner (183); defaults to `controllerId`. */
  ownerId?: PlayerId;
  /** "base" or a battlefield index (440.2: created directly to that zone). */
  location: TokenLocation;
  /**
   * Whether the token enters ready. Default false: cards that play a Gold
   * token print "exhausted" (187.5), so the safe default matches the common
   * creating text.
   */
  ready?: boolean;
}

/**
 * Create one Gear token (440.1). Today the only Gear token variety is Gold
 * (187.5).
 *
 * The token is a Game Object, not a card: no CardDefinition is registered and
 * the printed Gold ability is not implemented by this primitive (documented in
 * `NON_UNIT_TOKEN_SPECS`). Ownership/controller, zone placement, identity and
 * failure atomicity are identical to `createUnitToken` — the two share
 * `placeToken`.
 *
 * @throws UnsupportedRule when the variety is not a known Gear token.
 */
export function createGearToken(
  state: GameState,
  options: CreateGearTokenOptions,
  viaPlay = false,
): CardInstance {
  const spec = NON_UNIT_TOKEN_SPECS[options.tokenEntityId];
  if (spec === undefined || spec.cardType !== "Gear") {
    throw new UnsupportedRule(
      "439",
      `createGearToken: token entity "${options.tokenEntityId}" is not a defined Gear token`,
    );
  }

  return placeToken(state, options, {
    entityId: spec.entityId,
    cardType: spec.cardType,
    domains: spec.domains,
    keywords: spec.keywords,
    tags: tagsForTokenEntity(spec.entityId),
    abilities: tokenGrantedAbilities(spec.entityId),
    might: null,
    // 206/WP-C2: same owner-decided 0 for the legacy Gear entry point.
    printedCost: TOKEN_ZERO_PRINTED_COST,
    operation: "createGearToken",
  }, viaPlay);
}

/**
 * Options for `createToken` — the uniform Unit/Gear production entry point.
 *
 * `ready` is an explicit override of the variant's printed entry state. When
 * omitted, `TOKEN_CREATION_SPECS[specId].defaultReady` applies (184.1); when
 * present, it wins. This is the ONLY place entry state is decided, so a new
 * consumer cannot accidentally re-introduce the "createUnitToken default is
 * exhausted" assumption for a card that prints "ready".
 */
export interface CreateTokenOptions {
  /** Key of `TOKEN_CREATION_SPECS`. NEVER an entity id. */
  specId: string;
  /** Controller of the created token (182; may differ from the owner). */
  controllerId: PlayerId;
  /** Owner (183); defaults to `controllerId`. */
  ownerId?: PlayerId;
  /** "base" or a battlefield index (440.2). */
  location: TokenLocation;
  /** Overrides the variant's `defaultReady` when supplied. */
  ready?: boolean;
}

/** Options for `createTokens` — an atomic batch of one creation variant. */
export interface CreateTokensOptions extends CreateTokenOptions {
  /** How many tokens to create. Must be a positive integer. */
  count: number;
}

/** Resolved creation plan: canonical body + merged keywords + entry state. */
interface CreationPlan {
  /** Validated owner (183: effect controller); defaults to controller. */
  ownerId: PlayerId;
  /** Validated controller (182), possibly different from the owner. */
  controllerId: PlayerId;
  target: ResolvedLocation;
  ready: boolean;
  fields: PlaceTokenFields;
}

/**
 * Validate a creation variant against the canonical body tables and resolve
 * every placement fact WITHOUT touching the state.
 *
 * Every failure mode is raised here, which is what makes `createToken` and
 * `createTokens` atomic.
 */
function planCreation(
  state: GameState,
  options: {
    specId: string;
    controllerId: PlayerId;
    ownerId?: PlayerId;
    location: TokenLocation;
    ready?: boolean;
  },
): CreationPlan {
  const spec = TOKEN_CREATION_SPECS[options.specId];
  if (spec === undefined) {
    throw new UnsupportedRule(
      "439",
      `createToken: creation spec "${options.specId}" is not defined in TOKEN_CREATION_SPECS`,
    );
  }

  const base =
    spec.cardType === "Unit"
      ? TOKEN_SPECS[spec.tokenEntityId]
      : NON_UNIT_TOKEN_SPECS[spec.tokenEntityId];
  if (base === undefined) {
    // A table bug, not caller input: fail loud instead of inventing a body.
    throw new Error(
      `createToken: spec "${spec.specId}" names token entity "${spec.tokenEntityId}", which is not a defined ${spec.cardType} body`,
    );
  }
  if (base.cardType !== spec.cardType) {
    throw new Error(
      `createToken: spec "${spec.specId}" declares cardType ${spec.cardType} but body "${spec.tokenEntityId}" is ${base.cardType}`,
    );
  }

  const keywords = [...base.keywords];
  for (const keyword of spec.appendedKeywords) {
    if (!keywords.includes(keyword)) keywords.push(keyword);
  }

  // 187.1–187.11: the body fixes the tag. The variant's `tags` field is an
  // audit duplicate, never a second source of truth — a divergent entry is a
  // table bug and must fail before any state is touched.
  const tags = [...tagsForTokenEntity(base.entityId)];
  if (!sameTagSet(tags, spec.tags)) {
    throw new Error(
      `createToken: spec "${spec.specId}" declares tags [${spec.tags.join(", ")}] but body "${base.entityId}" prints [${tags.join(", ")}] (187.1–187.11)`,
    );
  }

  const ownerId = resolveOwner(state, options.ownerId, options.controllerId, "createToken");
  const target = assertPlacement(
    state,
    options.controllerId,
    options.location,
    keywords,
    "createToken",
  );

  // 206/WP-C2: a token has no printed cost of its own. The owner-decided
  // reading is 0 (never undefined) unless the creating text prints one; an
  // explicit spec cost is validated here so a table bug fails before state.
  const printedCost = resolveTokenPrintedCost(spec);

  return {
    ownerId,
    controllerId: options.controllerId,
    target,
    ready: options.ready ?? spec.defaultReady,
    fields: {
      entityId: base.entityId,
      cardType: spec.cardType,
      domains: base.domains,
      keywords,
      tags,
      abilities: tokenGrantedAbilities(base.entityId),
      might: spec.cardType === "Unit" ? (base as UnitTokenSpec).might : null,
      printedCost,
      operation: "createToken",
    },
  };
}

/**
 * Create one token from a printed creation variant (440.1/440.2).
 *
 * This is the reusable production seam for cards whose token text carries an
 * appended keyword, a tag or a non-default entry state. Ownership, placement,
 * unique identity and failure atomicity are the same code path as
 * `createUnitToken` / `createGearToken` (`placeToken`).
 *
 * @throws UnsupportedRule when `specId` is unknown.
 * @throws Error when the controller or location is not legal for this state.
 */
export function createToken(
  state: GameState,
  options: CreateTokenOptions,
  // Create-only and Replace entries keep the default false (439.1).
  viaPlay = false,
): CardInstance {
  const plan = planCreation(state, options);
  return placePlannedToken(state, nextTokenInstanceId(state), plan, viaPlay);
}

/**
 * Create `count` tokens of ONE creation variant, atomically.
 *
 * Real cards print "play two/three/four … tokens" (Machine Evangel, Trove
 * Golem, Vanguard Armory), so a single card effect must not be able to leave
 * a partial set behind: the count, the variant, the controller and the
 * location are all validated, and every instance id is computed, BEFORE the
 * first token is inserted. A rejected batch leaves the state byte-identical.
 *
 * IDs are consecutive deterministic serials from the same state scan used by
 * the single-token path, so a batch is replay-stable and duplicate creation
 * can never reuse an id.
 *
 * @returns the created instances in creation order.
 * @throws UnsupportedRule when `specId` is unknown.
 * @throws Error when `count` is not a positive integer, or the controller /
 *         location is not legal for this state.
 */
export function createTokens(
  state: GameState,
  options: CreateTokensOptions,
  viaPlay = false,
  firstReady = false,
): CardInstance[] {
  if (!Number.isInteger(options.count) || options.count < 1) {
    throw new Error(
      `createTokens: count ${String(options.count)} is not a positive integer (440.1)`,
    );
  }

  const plan = planCreation(state, options);
  const instanceIds = nextTokenInstanceIds(state, options.count);

  // Validation and identity allocation are complete: the insertions below
  // cannot fail, so the batch is all-or-nothing by construction.
  return instanceIds.map((instanceId, index) => placePlannedToken(state, instanceId, firstReady && index === 0 ? { ...plan, ready: true } : plan, viaPlay));
}

interface PlaceTokenFields {
  entityId: string;
  cardType: "Unit" | "Gear";
  domains: readonly string[];
  keywords: readonly string[];
  /** Printed tags (187.1–187.11); empty for a body with no printed tag. */
  tags: readonly string[];
  /** Abilities printed on the body / granted by the creating effect (184.3). */
  abilities: readonly TokenGrantedAbility[];
  might: number | null;
  /** 206/WP-C2: resolved printed cost written onto the instance snapshot. */
  printedCost: CostSpec;
  /** Prefix for explicit failure messages; never affects semantics. */
  operation: string;
}

/**
 * Shared creation core for `createUnitToken` / `createGearToken`.
 *
 * Validates the controller and location and computes the instance ID BEFORE
 * touching the state, so every rejected call is atomic (no half-created token
 * and no consumed serial).
 */
function placeToken(
  state: GameState,
  options: { controllerId: PlayerId; ownerId?: PlayerId; location: TokenLocation; ready?: boolean },
  fields: PlaceTokenFields,
  viaPlay = false,
): CardInstance {
  const ownerId = resolveOwner(state, options.ownerId, options.controllerId, fields.operation);
  const target = assertPlacement(state, options.controllerId, options.location, fields.keywords, fields.operation);
  const ready = options.ready === true;
  return insertToken(
    state,
    nextTokenInstanceId(state),
    ownerId,
    options.controllerId,
    target,
    fields,
    ready,
    viaPlay,
  );
}

/**
 * Insert a token whose variant has already been validated and whose instance
 * id has already been allocated. This is the single mutation point shared by
 * every creation entry point; it cannot fail once `assertPlacement` passed.
 */
function placePlannedToken(
  state: GameState,
  instanceId: string,
  plan: CreationPlan,
  viaPlay = false,
): CardInstance {
  return insertToken(
    state,
    instanceId,
    plan.ownerId,
    plan.controllerId,
    plan.target,
    plan.fields,
    plan.ready,
    viaPlay,
  );
}

/**
 * Insert a fully described token into the resolved container.
 *
 * 183: owner is the player who controlled the creating effect. 182: the
 * controller defaults to that player but the creating effect may name a
 * different controller. 184.1: `ready` decides the entry state; every other
 * field comes from the spec, never from the caller.
 */
/**
 * sfd-171-221). Read live from the controller's Board permanents: any Unit or
 * Gear whose definition declares `tokensEnterReady` makes every token that
 * controller creates enter READY (184.1). A pure derived read, never cached.
 * R85 B-4d: the two flags do not reach the same tokens. "Other friendly units
 * enter ready." (Magma Wurm) reads only Unit tokens, so `cardType` is the type
 * of the token being placed (`fields.cardType` from `insertToken`).
 */
function tokensEnterReadyFor(
  state: GameState,
  controllerId: PlayerId,
  cardType: "Unit" | "Gear",
): boolean {
  // Only the token controller's own permanents count, in any zone.

  // Unit tokens too — a token is "another" Unit the controller creates.
  // R85 B-4c: a FACEDOWN card (`hidden === true`, still held in
  // `battlefield.units`) is not a face-up Board permanent (107.3 / 811.6), so
  // neither Renata's nor the Wurm's static ability is in effect until it is
  // played from facedown (422.4).
  // R85 B-4d: Renata's flag readies every token. The Wurm's flag readies Unit
  // tokens only: its text says "units", and a Gear token is not a Unit (178.1),
  // so a Gear token keeps the exhausted default of its type (184.1 / 187.5).
  const readsEntryReady = (card: { entityId: string; controllerId: PlayerId; hidden?: boolean }): boolean => {
    if (card.hidden === true || card.controllerId !== controllerId) return false;
    const definition = getCardDefinition(card.entityId);
    if (definition?.tokensEnterReady === true) return true;
    return definition?.otherFriendlyUnitsEnterReady === true && cardType === "Unit";
  };
  // BATCH-1: control view of the Base (a recalled, controlled-not-owned Unit counts).
  if (baseUnitsControlledBy(state, controllerId).some(readsEntryReady)) return true;
  for (const battlefield of state.battlefields) {
    if (battlefield.units.some(readsEntryReady)) return true;
    if ((battlefield.deployGears ?? []).some(readsEntryReady)) return true;
  }
  return false;
}

function insertToken(
  state: GameState,
  instanceId: string,
  ownerId: PlayerId,
  controllerId: PlayerId,
  target: ResolvedLocation,
  fields: PlaceTokenFields,
  ready: boolean,
  viaPlay: boolean,
): CardInstance {
  const token: CardInstance = {
    instanceId,
    entityId: fields.entityId,
    // 183: the token's owner is the player who controlled the creating effect.
    ownerId,
    // 182: controller as created (owner unless the effect says otherwise).
    controllerId,
    zone: target.zone,
    ...(target.zone === "battlefield"
      ? { battlefieldIndex: target.battlefieldIndex }
      : {}),
    // 184.1: the resolved entry state (spec default or explicit override).

    // controller while the source permanent is on their board.
    // 185.2.a/d / 369.3: a played Unit token uses the same entry replacements
    // as a played Unit card. Create-only entries keep viaPlay false (439.1).
    // Evaluate before insertion, while the destination's entry facts are live.
    exhausted: !(
      ready
      || tokensEnterReadyFor(state, controllerId, fields.cardType)
      || entryReadyReplacement(state, {
        unit: { instanceId, cardType: fields.cardType, entityId: fields.entityId },
        controllerAtEntry: controllerId,
        viaPlay,
        playingPlayer: controllerId,
        destination: target.zone === "battlefield" ? "battlefield" : "base",
        destinationControllerAtEntry: target.zone === "battlefield"
          ? state.battlefields[target.battlefieldIndex]!.controllerId
          : undefined,
      })
    ),
    damage: 0,
    modifiers: [],
    buffs: 0,
    hidden: false,
    empowered: false,
    stunned: false,
    cardType: fields.cardType,
    domains: [...fields.domains],
    energy: null,
    might: fields.might,
    power: null,
    keywords: [...fields.keywords],
    // 206/WP-C2: a token carries its printed cost on the instance so any
    // "cost" reader (Defy-style predicates) answers from the token itself.
    // The value is a fresh object: callers must not mutate the table.
    costSnapshot: { ...fields.printedCost, ...(fields.printedCost.powerDomains
      ? { powerDomains: [...fields.printedCost.powerDomains] }
      : {}) },
    // 187.1–187.11: printed tags are a characteristic of the created token.
    // A tagless body omits the key entirely so its serialized/hashed shape is
    // unchanged (empty is the conservative "no tags" value; types.ts).
    ...(fields.tags.length > 0 ? { tags: [...fields.tags] } : {}),
    // 184.3 / 187.11: abilities are semantic instance state. A body with no
    // ability omits the key entirely so its serialized/hashed shape is
    // unchanged; a descriptor is deep-copied so callers cannot mutate the
    // module-level table through the instance.
    ...(fields.abilities.length > 0
      ? { grantedAbilities: fields.abilities.map(ability => structuredClone(ability)) }
      : {}),
  };

  // 440.2 / 148.2: Created directly into the named zone. Base arrays are the
  // engine's physical storage for Board permanents and are keyed by OWNER
  // (rule 056 / validateInvariants), exactly like a stolen card; CONTROL is
  // the `controllerId` field. When 182 names the same player (the normal
  // case) the two coincide.
  if (target.zone === "base") {
    state.players[ownerId].base.push(token);
  } else {
    const battlefield = state.battlefields[target.battlefieldIndex]!;
    battlefield.units.push(token);

    // 450 / 323.7: a UNIT entering a Battlefield where an opposing Unit
    // already is applies Contested. A token is created directly into the
    // zone (440.2), not moved, so it has no Move trigger, but the presence
    // of opposing Units still starts the Showdown staged by the trailing
    // Cleanup. Same transition as effects.ts::moveUnitByEffect. A Gear token
    // is not a Unit and cannot contest a Battlefield by itself.
    if (fields.cardType === "Unit") {
      applyContestedOnArrival(state, battlefield.index, controllerId);
    }
  }

  emitRuleEvent(state, () => ({ type: viaPlay ? "TokenPlayed" : "TokenCreated", entityId: fields.entityId,
    instanceId, ownerId, location: target.zone === "base" ? "base" : target.battlefieldIndex }));
  if (viaPlay) {
    recordBattlefieldPlay(state, controllerId, token, token.battlefieldIndex);
    if (token.cardType === "Unit") finalizeNextPlay(state, controllerId, instanceId, "Unit", token);
  }
  return token;
}


// ─── Helpers ─────────────────────────────────────────────────

type ResolvedLocation =
  | { zone: "base" }
  | { zone: "battlefield"; battlefieldIndex: number };

/**
 * Resolve and validate the token's owner (183).
 *
 * `ownerId` is optional because 182 only rarely names a controller other than
 * the effect's controller. The default — owner = controller — is the ordinary
 * token rule; an explicit value is validated like any other caller input so a
 * malformed action cannot place a token in a nonexistent player's zone.
 */
function resolveOwner(
  state: GameState,
  ownerId: PlayerId | undefined,
  controllerId: PlayerId,
  operation: string,
): PlayerId {
  const resolved = ownerId ?? controllerId;
  if (resolved !== 0 && resolved !== 1) {
    throw new Error(
      `${operation}: ownerId ${String(resolved)} is not a legal player (183)`,
    );
  }
  const owner = state.players[resolved];
  if (owner === undefined || owner.id !== resolved) {
    throw new Error(`${operation}: state has no player ${String(resolved)} (183)`);
  }
  return resolved;
}

/**
 * 186.1 state-based cleanup: a token that reached ANY Non-Board zone ceases
 * to exist. Tokens normally leave the Board through `ceaseTokenOnBoard` (the
 * [Temporary] path), but a shared path that predates tokens — lethal damage /
 * combat (`killBoardCard` → owner's Trash) or return-to-hand
 * (`moveCardToZone` → owner's hand) — does not know the object is a token.
 * This sweep is the single after-the-fact guarantee that no token persists
 * outside the Board (the Chain is allowed by 186).
 *
 * Removed by object identity from the physical arrays, never moved again.
 * Returns the number of tokens that ceased to exist; 0 makes repeated
 * Cleanup passes idempotent (322). Death records, if a token was killed, are
 * left untouched: rule 428 did process a killed Unit; only its stay in Trash
 * is erased by 186.1.
 */
export function ceaseTokensOutsideBoard(state: GameState): number {
  let removed = 0;
  const nonBoardZones = ["hand", "mainDeck", "runeDeck", "trash", "banishment", "runeBoard"] as const;

  for (const player of state.players) {
    for (const zone of nonBoardZones) {
      const cards = player[zone];
      for (let i = cards.length - 1; i >= 0; i--) {
        if (ceaseTokenAt(state, player, zone, i)) removed++;
      }
    }
  }
  return removed;
}

/**
 * Validate the controller and location for a creation call WITHOUT mutating
 * the state. Every entry point (`createUnitToken`, `createGearToken`,
 * `createToken`, `createTokens`) runs this before allocating an instance id,
 * which is what makes failure atomic.
 */
function assertPlacement(
  state: GameState,
  controllerId: PlayerId,
  location: TokenLocation,
  keywords: readonly string[],
  operation: string,
): ResolvedLocation {
  // The controller must be one of the two players of this duel. Runtime
  // validation is intentional: callers may pass an unvalidated action value.
  if (controllerId !== 0 && controllerId !== 1) {
    throw new Error(
      `${operation}: controllerId ${String(controllerId)} is not a legal player (182)`,
    );
  }
  const controller = state.players[controllerId];
  if (controller === undefined || controller.id !== controllerId) {
    throw new Error(`${operation}: state has no player ${String(controllerId)} (182)`);
  }

  if (location === "base" && keywords.includes("deploy")) {
    throw new Error(`${operation}: Deploy requires a battlefield (830.1.b)`);
  }
  return resolveLocation(state, location, operation);
}

/**
 * Validate a token location against the actual state.
 *
 * A battlefield index is only legal when that battlefield exists. The duel
 * always has two, but the state is validated rather than assumed so a
 * malformed location (2, -1, 1.5, "0", null) fails loudly instead of writing a
 * token into an undefined array.
 */
function resolveLocation(
  state: GameState,
  location: TokenLocation,
  operation = "createUnitToken",
): ResolvedLocation {
  if (location === "base") return { zone: "base" };

  if (!isBattlefieldIndex(state, location)) {
    throw new Error(
      `${operation}: location ${String(location)} is neither "base" nor battlefield ${state.battlefields.map(field => field.index).join("/")} (440.2)`,
    );
  }
  const battlefield = state.battlefields[location];
  if (battlefield === undefined) {
    throw new Error(
      `${operation}: battlefield ${location} does not exist in this state (440.2)`,
    );
  }
  return { zone: "battlefield", battlefieldIndex: location };
}

const TOKEN_ID_PATTERN = /^token-(\d+)$/;

/**
 * Next deterministic token instance ID: one past the highest existing
 * `token-<n>` serial found anywhere in the state.
 *
 * The scan covers every container a Game Object can occupy (including the
 * Chain's lingering spell card) so a hand-built fixture cannot collide with a
 * generated ID. The occupancy loop is defensive: it keeps the result unique
 * even if the scanned maximum and the emitted format ever diverge.
 *
 * This is a stable counter derived from the state, not a random value. The
 * `state.nextTokenSerial` high-water mark keeps the serial moving forward even
 * after a token ceases (186.1), so a later token can never collide with a
 * death record or audit trace that still names the old instance. The scan of
 * live objects remains as a defensive floor for hand-built fixtures.
 */
function nextTokenInstanceId(state: GameState): string {
  return nextTokenInstanceIds(state, 1)[0]!;
}

/**
 * Allocate `count` deterministic, mutually unique token instance IDs.
 *
 * One state scan, then consecutive serials from one past the highest existing
 * `token-<n>`. Allocating the whole batch up front is what lets
 * `createTokens` insert several tokens atomically.
 */
function nextTokenInstanceIds(state: GameState, count: number): string[] {
  const used = new Set<string>();
  collectInstanceIds(state, used);

  // Start above BOTH the ids that currently exist and the last serial ever
  // allocated in this game. The latter is what prevents a ceased token's id
  // from being reused while its death record/trace still references it. The
  // high-water field is optional, so a state that never created a token has
  // no new serialized key.
  let highest = state.nextTokenSerial ?? 0;
  for (const id of used) {
    const match = TOKEN_ID_PATTERN.exec(id);
    if (match) highest = Math.max(highest, Number(match[1]));
  }

  const ids: string[] = [];
  let serial = highest + 1;
  while (ids.length < count) {
    const candidate = `token-${serial}`;
    serial++;
    if (!used.has(candidate)) {
      used.add(candidate);
      ids.push(candidate);
    }
  }
  state.nextTokenSerial = serial - 1;
  return ids;
}

/** Add every existing instanceId in the state to `into`. */
function collectInstanceIds(state: GameState, into: Set<string>): void {
  for (const player of state.players) {
    for (const card of player.hand) into.add(card.instanceId);
    for (const card of player.mainDeck) into.add(card.instanceId);
    for (const card of player.runeDeck) into.add(card.instanceId);
    for (const card of player.trash) into.add(card.instanceId);
    for (const card of player.banishment) into.add(card.instanceId);
    for (const card of player.base) into.add(card.instanceId);
    for (const card of player.runeBoard) into.add(card.instanceId);
    into.add(player.legendZone.instanceId);
    if (player.championZone) into.add(player.championZone.instanceId);
  }
  for (const battlefield of state.battlefields) {
    for (const unit of battlefield.units) into.add(unit.instanceId);
  }
  for (const item of state.chain) {
    if (item.card) into.add(item.card.instanceId);
  }
}
