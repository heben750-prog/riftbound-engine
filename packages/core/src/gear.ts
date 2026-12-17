/**
 * Gear attach infrastructure — MVP slice (Guardian Angel).
 *
 * Core Rules 2026-07-16:
 * - 434 (Attach): attaching links cards; the gear becomes Attached and the unit
 *   becomes the Top-Most Card. 435.4: the attached card's location becomes the
 *   Top-Most card's location (not a Move). 435.5: attaching does not modify
 *   either card's state (an exhausted gear stays exhausted).
 * - 435 (Detach): unlinking. 435.4: the detached card keeps the Top-Most // RULE-DELETED-IN-1.5: 待语义复核
 *   card's location. 435.1.a.1: detaching an unattached card does nothing.
 * - 457.1: an unattached non-Unit Gear present at a battlefield is recalled to // RULE-DELETED-IN-1.5: 待语义复核
 *   its controller's Base during the next Cleanup (handled by cleanup.ts).
 * - 454 (Recall): relocate to Base — not a Move; does not affect state.
 * - 818.1.c.2 (Equip keyword): "[Cost]: Attach this gear to a unit you control."
 * - 137 + 150.2: Equipment have a Might bonus; 435.1.d: the Top-Most card's
 *   Might is modulated by the Might Bonus of all cards Attached to it.
 * - 148.1.a.4: Gear can be Killed (moved to Trash).
 *
 * Location model (MVP): a Gear physically resides in its owner's `base` array
 * while on the board. An ATTACHED gear's location is DERIVED from its bearer
 * (435.4) — it is never mirrored into the bearer's location arrays, so
 * `bf.units` remains a pure-units array for the combat/timing/scoring chains.
 * On detach/death the gear inherits the bearer's last location by writing its
 * own zone/battlefieldIndex (435.4); 457.1 then recalls it during Cleanup. // RULE-DELETED-IN-1.5: 待语义复核
 *
 * Dependency note: this module imports only ./types.js, ./carddefs.js and the
 * types-only-seam ./copy-exit-hook.js (copy-exit-hook.ts is a function-pointer
 * registry; it never imports back into the engine).
 * effects/actions/cleanup/combat import from IT — never the other way around
 * (keeps the import graph acyclic).
 */
import { putInTrash } from "./trash-source.js";
import type { GameState, CardInstance, PlayerId, BattlefieldState } from "./types.js";
import { getCardDefinition, isTokenTriggerEntity } from "./carddefs.js";
import { ceaseTokenAt, isTokenEntityId } from "./token-identity.js";
import { runCopyDetachHook } from "./copy-exit-hook.js";
import { dispatchTrashDestinationReplacement } from "./replacement.js";
import type { DispatchOutcome } from "./replacement.js";
import type { TriggerEvent } from "./triggers.js";
import { pushObservedTransition, pushTriggerEvent, snapshotZoneTransition } from "./trigger-event-buffer.js";
import { isEquipmentGear } from "./quick-draw.js";
import { grantedDeathknells, noteDeathBatchStart } from "./death-batch.js";
import { recordGearDiedThisTurn } from "./turn-ledger.js";
import { applyContestedOnArrival, killBoardCard, clearMarkedDamage, grantKeyword, otherFriendlyAtBattlefieldCount, revokeGrantedKeyword, UnsupportedRule } from "./effects.js";
import { hasDeploy } from "./deploy.js";
import { clearBoardTypeState, hasEffectiveType, isFaceUpUnit, isUnitInstance } from "./unit-type.js";
import { baseCardsControlledBy, baseUnitsControlledBy } from "./base-control.js";
import { emitUnitMoved } from "./rule-events.js";

/** Rules entity id of the first MVP gear (Guardian Angel, Spiritforged #051). */
export const GUARDIAN_ANGEL_ENTITY_ID = "Guardian Angel::Gear";

/** prod-b3 (G3) — Gearhead::Unit, the only bearer whose Equipment bonus is doubled. */
export const GEARHEAD_ENTITY_ID = "Gearhead::Unit";

// ─── Lookups ─────────────────────────────────────────────────

/**
 * Find a board card of ANY type by instanceId (base arrays, battlefield unit
 * arrays, and the Battlefield's Deploy Gear container). Counterpart to
 * effects.findUnit, which filters to units only (rule 148.2: Gear are not
 * Units). 108.3: the Champion Zone is Non-Board and is deliberately not
 * searched.
 *
 * B7 / 830.1.b.3: a Deploy Gear rests at its Battlefield in
 * `bf.deployGears`, not in an owner's Base array, and is still a Board card.
 * Omitting that container made "kill/banish a gear" blind to Deploy Gear.
 */
export function findBoardCard(state: GameState, instanceId: string): CardInstance | undefined {
  for (const player of state.players) {
    for (const c of player.base) if (c.instanceId === instanceId) return c;
  }
  for (const bf of state.battlefields) {
    for (const c of bf.units) if (c.instanceId === instanceId) return c;
    const deployGear = bf.deployGears?.find((c) => c.instanceId === instanceId);
    if (deployGear) return deployGear;
  }
  return undefined;
}

/** All Gear currently attached to the given unit (deterministic scan order). */
export function attachedGearOf(state: GameState, unit: CardInstance): CardInstance[] {
  return boardGears(state).filter(gear => gear.attachedToInstanceId === unit.instanceId);
}

export function sharesHoldAndConquer(state: GameState, unit: CardInstance): boolean {
  return isFaceUpUnit(unit) && attachedGearOf(state, unit).some(gear => getCardDefinition(gear.entityId)?.bearerSharesHoldAndConquer);
}

/**
 * Number of Gear the player currently controls on the board — attached AND
 * unattached. An attached gear's location is derived from its bearer (435.4).
 * A control change leaves the card in its owner's storage.
 */
export function friendlyGearCount(state: GameState, playerId: PlayerId, exceptInstanceId?: string): number {
  return boardGears(state, playerId).filter(card => card.instanceId !== exceptInstanceId).length;
}

export function boardUnitsOrGears(state: GameState, controllerId?: PlayerId): CardInstance[] {
  const bases = controllerId === undefined ? state.players.flatMap(player => player.base) : baseCardsControlledBy(state, controllerId);
  const fields = state.battlefields.flatMap(field => [...field.units, ...(field.deployGears ?? [])]);
  const seen = new Set<string>();
  return [...bases, ...fields].filter(card => {
    if (card.hidden || (controllerId !== undefined && card.controllerId !== controllerId)) return false;
    if (card.cardType !== "Gear" && !isUnitInstance(card)) return false;
    if (seen.has(card.instanceId)) return false;
    seen.add(card.instanceId);
    return true;
  });
}

export function boardGears(state: GameState, controllerId?: PlayerId): CardInstance[] {
  return boardUnitsOrGears(state, controllerId).filter(card => hasEffectiveType(card, "Gear"));
}

/** The bearer (Top-Most card) of an attached gear, if still on the board. */
export function bearerOf(state: GameState, gear: CardInstance): CardInstance | undefined {
  if (gear.attachedToInstanceId === undefined) return undefined;
  return findBoardCard(state, gear.attachedToInstanceId);
}

/**
 * Might Bonus sum contributed by all gear attached to the unit
 * (rules 137 / 150.2 / 435.1.d). Pure derived read — never stored.
 */
export function attachedGearMightBonus(state: GameState, unit: CardInstance): number {
  let total = 0;
  // prod-b3 (G3) Gearhead ("Each Equipment attached to me gives double its base Might bonus."):
  // the bearer's own printed clause adds each attached Gear's base bonus a second time.
  const doublesEquipment = unit.entityId === GEARHEAD_ENTITY_ID;
  for (const gear of attachedGearOf(state, unit)) {
    const def = getCardDefinition(gear.entityId);
    const base = def?.gear?.mightBonus ?? 0;
    total += doublesEquipment ? base * 2 : base;
    for (const level of def?.levelMight ?? []) {
      if ((state.players[unit.controllerId].xp ?? 0) >= level.atLeast) total += level.amount;
    }
    const passive = def?.gear?.bearerMightAtBattlefield;
    if (passive && unit.zone === "battlefield" && otherFriendlyAtBattlefieldCount(unit, state, false) === passive.otherFriendlyUnits) {
      total += passive.amount;
    }
    if (gear.attachedOnTurn === state.turnCount) total += def?.gear?.attachmentTurnMight ?? 0;
  }
  return total;
}

// ─── Attach / Detach ─────────────────────────────────────────

/**
 * Attach a gear to a unit (rule 434). Re-attaching to a NEW unit first detaches
 * from the current bearer (435.1.f); attaching to the current bearer is a no-op
 * (435.1.g). Never alters ready/damage state (435.5). Location is derived
 * (435.4) — nothing to move here.
 */
export function attachCardToUnit(state: GameState, gear: CardInstance, unit: CardInstance, actor: PlayerId = gear.controllerId): void {
  if (!hasEffectiveType(gear, "Gear")) {
    throw new Error(`attachCardToUnit: ${gear.entityId} is not a Gear`);
  }
  // 143.5.a: a Unit cannot be Attached — a Gear that has become a Unit (ORIANNA-1B grant)
  // is not attached at all; "nothing happens".
  if (isUnitInstance(gear)) return;
  if (!isUnitInstance(unit)) {
    throw new Error(`attachCardToUnit: bearer ${unit.entityId} is not a Unit (434)`);
  }
  if (gear.instanceId === unit.instanceId) {
    throw new Error("attachCardToUnit: cannot attach a card to itself");
  }
  if (gear.attachedToInstanceId === unit.instanceId) return; // 435.1.g
  if (gear.attachedToInstanceId !== undefined) detachCard(state, gear, "reattach"); // 435.1.f
  // Grant before linking: a grant that throws (e.g. a facedown bearer) leaves the
  // gear unattached instead of attached-without-its-keyword.
  for (const keyword of grantsKeywordsOf(gear)) {
    grantKeyword(state, unit.instanceId, keyword, "whileOnBoard", gear.entityId, gear.instanceId);
  }
  gear.attachedToInstanceId = unit.instanceId;
  getCardDefinition(gear.entityId)?.gear?.onAttach?.(state, gear, unit);
  if (getCardDefinition(gear.entityId)?.gear?.attachmentTurnMight) gear.attachedOnTurn = state.turnCount;
  state.resolutionTraces.push(`gear-attach:${gear.entityId}@${unit.instanceId}`);
  pushTriggerEvent(state, {
    kind: "attached", playerId: actor, bearerInstanceId: unit.instanceId,
    attachKind: isEquipmentGear(gear) ? "Equipment" : "Gear", attachedCard: structuredClone(gear),
    zone: unit.zone === "battlefield" ? "battlefield" : "base",
    ...(unit.battlefieldIndex !== undefined && { battlefieldIndex: unit.battlefieldIndex }),
  });
}

/**
 * Passive keywords a Gear grants its bearer while attached (printed "[Ganking]"
 * / "[Tank]" on the Equipment text). Read from the definition, never hard-coded
 * per card. Granted through the shared `grantedKeywords` ledger (815 / 810), so
 * every existing Ganking / Tank reader sees them with no second read path.
 */
function grantsKeywordsOf(gear: CardInstance): readonly string[] {
  return getCardDefinition(gear.entityId)?.gear?.grantsKeywords ?? NO_GEAR_KEYWORDS;
}

const NO_GEAR_KEYWORDS: readonly string[] = [];

/**
 * Detach a gear (rule 435). The gear inherits the bearer's current location
 * (435.4) by writing its own zone fields; 457.1 recall is handled at Cleanup. // RULE-DELETED-IN-1.5: 待语义复核
 * Detaching an unattached gear does nothing (435.1.a.1).
 */
export function detachCard(state: GameState, gear: CardInstance, reason: string = "effect"): void {
  if (gear.attachedToInstanceId === undefined) return; // 435.1.a.1
  const bearer = findBoardCard(state, gear.attachedToInstanceId);
  gear.attachedToInstanceId = undefined;
  delete gear.attachedOnTurn;
  if (bearer) {
    // Revoke only the keywords THIS gear granted (source = gear); another gear
    // granting the same keyword keeps its own ledger entry.
    for (const keyword of grantsKeywordsOf(gear)) {
      revokeGrantedKeyword(bearer, keyword, gear.entityId, gear.instanceId);
    }
    // 435.4: the detached card's location is the Top-Most card's location. // RULE-DELETED-IN-1.5: 待语义复核
    gear.zone = bearer.zone;
    gear.battlefieldIndex = bearer.battlefieldIndex;
  }
  // 479.1.b `whileAttached`: a copy owned by this Gear ends the moment the Gear
  // leaves the bearer. copy.ts registers the prune through copy-exit-hook.ts,
  // so gear.ts never imports copy.ts (no runtime cycle).
  runCopyDetachHook(state, gear.instanceId);
  state.resolutionTraces.push(`gear-detach:${gear.entityId} (${reason})`);
}

// ─── Kill / Recall ───────────────────────────────────────────

/**
 * Remove a gear from its board storage: its owner's base array, the
 * Battlefield's Deploy Gear container (830.1.b.3), or the Battlefield Unit array.
 *
 * 830.1.b.3 / 440.2: a Gear token created directly into a Battlefield (`Bomb::
 * base`, see tokens.ts::insertToken) is physically stored in `bf.units`, exactly
 * like a Unit token. A Gear removal path that only looked at Base and
 * `deployGears` therefore left a dead Bomb behind in `bf.units` (zone already
 * `trash`) — a board orphan that could still be read as "here". The Unit array
 * is always present, so it is simply spliced, never deleted. The optional
 * `deployGears` container is dropped when it empties so an unoccupied
 * Battlefield serialises as before.
 */
export function removeGearFromStorage(state: GameState, gear: CardInstance): void {
  for (const player of state.players) {
    const idx = player.base.findIndex((c) => c.instanceId === gear.instanceId);
    if (idx >= 0) player.base.splice(idx, 1);
  }
  for (const bf of state.battlefields) {
    const unitIdx = bf.units.findIndex((c) => c.instanceId === gear.instanceId);
    if (unitIdx >= 0) bf.units.splice(unitIdx, 1);
    if (bf.deployGears === undefined) continue;
    const idx = bf.deployGears.findIndex((c) => c.instanceId === gear.instanceId);
    if (idx >= 0) {
      bf.deployGears.splice(idx, 1);
      if (bf.deployGears.length === 0) delete bf.deployGears;
    }
  }
}

/**
 * Kill a gear (rule 148.1.a.4): detach (the key word "kill" moves it to the
 * owner's Trash). On the Board a Gear lives in its OWNER's Base array (056, see
 * gainControlOfGear), in
 * the Battlefield's Deploy Gear container (830.1.b.3), or — for a Gear token
 * created directly at a Battlefield, e.g. the Bomb — in `bf.units` (440.2);
 * `removeGearFromStorage` covers all three. Mirrors the trash-move conventions
 * used by unit kills.
 *
 * R84 — 367 / 369 / 370 / 429.1: the move to Trash is the replaceable event.
 * The dispatch runs BEFORE the detach/storage splice so the Gear is still a
 * physical object at its origin zone (370.3). A non-`none` outcome means the
 * effect (or an open 372 choice) owns the event: this function writes nothing.
 *
 * `skipReplacement` exists for callers that ALREADY resolved the event:
 * `effects.ts` pays a death-replacement by killing the Guardian Angel, and the
 * 370.1.a.1 substitution has been applied by then — dispatching again would
 * either re-open a window or let a trash-destination effect replace the cost
 * the player already agreed to. The `"death-replacement"` reason is the
 * existing marker of that path, so it implies the flag (effects.ts is outside
 * this slice's write permission and stays untouched).
 */
export function killGear(
  state: GameState,
  gear: CardInstance,
  reason: string = "killed",
  options: { skipReplacement?: boolean } = {},
): DispatchOutcome {
  const skipReplacement = options.skipReplacement === true || reason === "death-replacement";
  // 148.1.a.4: kill moves a Gear from the Board to Trash; a Gear already in
  // Trash has nothing to kill. Idempotent: no second `died` event (187.12 —
  // Deathknell would double-fire), no duplicate Trash entry, no state reset.
  if (gear.zone === "trash") return "none";
  if (isUnitInstance(gear)) {
    const outcome = killBoardCard(state, gear, "effect-kill", gear.ownerId, { skipReplacement });
    if (outcome === "killed") return "none";
    return state.pendingReplacementChoice ? "pending" : "applied";
  }
  if (!skipReplacement) {
    // The origin is the zone the Gear physically occupies (Base, a Deploy Gear
    // slot, or a Gear token in the Battlefield Unit array — 435.4 only DERIVES
    // an attached Gear's location, it never mirrors it into another container).
    const outcome = dispatchTrashDestinationReplacement(
      state,
      gear,
      gear.zone,
      "gear-death",
      gear.ownerId,
    );
    if (outcome !== "none") return outcome;
  }

  const batchSources = noteDeathBatchStart(state);
  const transition = snapshotZoneTransition(gear, "trash", bearerOf(state, gear) ?? gear, reason);
  // TURN-HISTORY — 383.3.a: this Gear dies for its controller (token and non-token alike; a replaced
  // Gear already returned above). Snapshot before the detach below resets the Board fields.
  if (isTokenTriggerEntity(gear.entityId) || gear.grantedAbilities?.some(grant => grant.timing === "died") ||
      getCardDefinition(gear.entityId)?.triggeredAbilities?.some(ability => ability.when === "died" && !ability.appendedToBearer)) {
    const bearer =
      gear.attachedToInstanceId !== undefined
        ? findBoardCard(state, gear.attachedToInstanceId)
        : undefined;
    const location = bearer ?? gear;
    const zoneAtDeath = location.zone === "battlefield" ? "battlefield" : "base";
    const event: TriggerEvent = {
      kind: "died",
      sourceInstanceId: gear.instanceId,
      entityId: gear.entityId,
      playerId: gear.controllerId,
      ownerId: gear.ownerId,
      zone: "none",
      zoneAtDeath,
    };
    if (zoneAtDeath === "battlefield" && location.battlefieldIndex !== undefined) {
      event.battlefieldIndex = location.battlefieldIndex;
    }
    if (batchSources !== undefined) event.extraSources = batchSources;
    const grants = grantedDeathknells(state, gear, event);
    if (grants.length) event.appendedAbilities = grants;
    if (!state.pendingTriggerEvents) state.pendingTriggerEvents = [];
    state.pendingTriggerEvents.push(event);
  }
  recordGearDeath(state, gear, reason);
  if (gear.attachedToInstanceId !== undefined) detachCard(state, gear, reason);
  for (const equipment of attachedGearOf(state, gear)) detachCard(state, equipment, reason);
  removeGearFromStorage(state, gear);
  gear.zone = "trash";
  delete gear.temporary;
  delete gear.grantedKeywords;
  delete gear.grantedActivations;
  if (gear.modifiers?.length) gear.modifiers = [];
  gear.battlefieldIndex = undefined;
  clearMarkedDamage(gear);
  gear.exhausted = false;
  // 124.1 / M6: a named tag (The List) is a Board-object attribute; it does not survive leaving the Board.
  delete gear.namedTag;
  // ORIANNA-1B: a granted Unit type ends when the object leaves the Board (124.1: new object in Trash).
  clearBoardTypeState(gear);
  // 183 / 188: a card in Trash is controlled by its OWNER. A control change
  // taken while the Gear was on the Board ends here; the Trash is owner-routed.
  gear.controllerId = gear.ownerId;
  putInTrash(state, gear);
  pushObservedTransition(state, transition);
  const owner = state.players[gear.ownerId];
  ceaseTokenAt(state, owner, "trash", owner.trash.length - 1);
  return "none";
}

/**
 * Recall a unit to its controller's Base (rule 454). Not a Move (456): does
 * not exhaust and does not trigger move-based abilities; damage/statuses are
 * unchanged (458.1). Attached gear follows automatically — its location is // RULE-DELETED-IN-1.5: 待语义复核
 * derived from the bearer (435.4).
 */
export function recallUnitToBase(state: GameState, unit: CardInstance): void {
  if (unit.cardType === "Gear" && !isUnitInstance(unit)) {
    throw new Error("recallUnitToBase: use recallGearToBase for Gear (rule 457)");
  }
  // R-c: already in Base — no-op to preserve array order (454/456).
  if (unit.zone === "base") return;
  const origin = unit.battlefieldIndex;
  // Remove from current location.
  if (unit.zone === "battlefield" && unit.battlefieldIndex !== undefined) {
    const bf = state.battlefields[unit.battlefieldIndex];
    // E4 step 2.5: `units` or the Battlefield's Facedown Zone container
    // (107.3.a) — a recall must never leave the card behind as an orphan.
    //
    // NOTE: this is inlined rather than calling effects.ts::removeFromBattlefield
    // because gear.ts is imported BY effects.ts; adding the reverse edge would
    // create an import cycle that breaks effects.ts's module-level
    // registerReplacementEffect side effects (round72 test ①). Keep the two
    // implementations in sync — both remove by object identity.
    if (bf) {
      const zone = bf.facedownCards;
      const zoneIndex = zone ? zone.indexOf(unit) : -1;
      if (zone && zoneIndex >= 0) {
        zone.splice(zoneIndex, 1);
        if (zone.length === 0) delete bf.facedownCards;
      } else {
        const idx = bf.units.indexOf(unit);
        if (idx >= 0) bf.units.splice(idx, 1);
      }
    }
  }
  unit.zone = "base";
  unit.battlefieldIndex = undefined;

  // controller's. Using controllerId broke 056-ownership for a stolen
  // permanent recalled by a replacement effect (invariant 056 fired).
  state.players[unit.ownerId].base.push(unit);
  if (origin !== undefined) emitUnitMoved(state, unit, origin);
  // 454/456/458.1: a Recall is not a Move — exhausted/damage state is unchanged. // RULE-DELETED-IN-1.5: 待语义复核
}

/**
 * Recall an unattached Gear to its OWNER's Base storage (rule 459.1 — the
 * Gear is recalled to its controller's Base; Base arrays are owner-keyed (056),
 * so a Gear whose control was taken is stored in its owner's array while
 * `controllerId` carries control — see `gainControlOfGear`).
 * Called by Cleanup (cleanup.ts) for Gear whose bearer was killed or
 * detached, leaving the Gear unattached at a battlefield. Not a Move (456).
 *
 * When the Gear is already in the owner's Base array (normal case after
 * detach), only the zone fields are updated in-place to preserve array order
 * (R-c). The edge case where it is not in any base array is handled by
 * removeGearFromStorage.
 */
export function recallGearToBase(state: GameState, gear: CardInstance): void {
  const owner = state.players[gear.ownerId];
  if (owner.base.includes(gear)) {
    // Normal case: gear is physically in base already — just fix zone fields.
    gear.zone = "base";
    gear.battlefieldIndex = undefined;
  } else {
    removeGearFromStorage(state, gear);
    gear.zone = "base";
    gear.battlefieldIndex = undefined;
    owner.base.push(gear);
  }
  state.resolutionTraces.push(`gear-recall:${gear.entityId} (457.1)`); // RULE-DELETED-IN-1.5: 待语义复核
}

/**
 * Gain control of an unattached Gear (rules 182 / 183 / 188 / 459.1). THE ONLY
 * writer of a Gear's `controllerId` after creation.
 *
 * What changes:
 *  - `controllerId` becomes `newControllerId`.
 *  - The Gear ends in its Base (`zone` "base"). A Gear already in Base stays in
 *    place; a Gear at a Battlefield unit slot is recalled (not a Move, 456).
 *  - `originalControllerId` is written once (first transfer) as an audit field.
 *
 * What NEVER changes:
 *  - `ownerId` (183). Kill / leave-Board routes keep using the owner (killGear).
 *  - The Gear's printed characteristics and instance identity.
 *  - Exhaustion and damage (a control change is not a Move; 460.1).
 *
 * Storage model (056): Base arrays are keyed by OWNER, so a Gear owned by P0
 * but controlled by P1 is physically stored in P0's Base array. Control is read
 * through `baseCardsControlledBy`, never from the array position.
 *
 * Refused (UnsupportedRule, before any mutation) — no state write:
 *  - a token (token control goes through tokens.ts);
 *  - a non-Gear, a hidden Gear, or a Gear not on the Board;
 *  - a Deploy Gear (830.1.b.3: it rests at its Battlefield and is never recalled);
 *  - an illegal new controller (182).
 *
 * Idempotence: asking for the controller the Gear already has returns false and
 * mutates nothing (the same contract as `tokens.ts::changeTokenControl`).
 *
 * @returns true when control actually changed.
 */
export function gainControlOfGear(state: GameState, gear: CardInstance, newControllerId: PlayerId): boolean {
  // ── Validate (no mutation, no RNG) ──────────────────────────────
  if (!hasEffectiveType(gear, "Gear")) {
    throw new UnsupportedRule("188", `gainControlOfGear: ${gear.instanceId} is a ${gear.cardType}, not a Gear`);
  }
  if (isTokenEntityId(gear.entityId)) {
    throw new UnsupportedRule(
      "188",
      `gainControlOfGear: ${gear.instanceId} is a token; token control goes through tokens.ts::changeTokenControl`,
    );
  }
  if (gear.hidden) {
    throw new UnsupportedRule(
      "188",
      `gainControlOfGear: ${gear.instanceId} is a hidden (facedown) card; it is not a legal Gear target (355.9.a.3)`,
    );
  }
  if (newControllerId !== 0 && newControllerId !== 1) {
    throw new UnsupportedRule(
      "182",
      `gainControlOfGear: newControllerId ${String(newControllerId)} is not a legal player (182)`,
    );
  }
  const newController = state.players[newControllerId];
  if (newController === undefined || newController.id !== newControllerId) {
    throw new UnsupportedRule("182", `gainControlOfGear: state has no player ${String(newControllerId)} (182)`);
  }
  if (gear.attachedToInstanceId !== undefined) {
    if (findBoardCard(state, gear.instanceId) !== gear || !bearerOf(state, gear)) throw new UnsupportedRule("188", "Missing attached Gear or bearer");
    return changeGearController(state, gear, newControllerId);
  }
  // Locate by object identity: a Base array (owner-keyed) or a Battlefield unit slot.
  const owner = state.players[gear.ownerId];
  let battlefield: BattlefieldState | undefined;
  if (gear.zone === "base") {
    if (!state.players.some((p) => p.base.includes(gear))) {
      throw new UnsupportedRule("188", `gainControlOfGear: ${gear.instanceId} is not in any Base array`);
    }
  } else if (gear.zone === "battlefield") {
    if (state.battlefields.some((bf) => bf.deployGears?.includes(gear) === true)) {
      throw new UnsupportedRule(
        "830.1.b.3",
        `gainControlOfGear: ${gear.instanceId} is a Deploy Gear; it rests at its Battlefield and is never recalled`,
      );
    }
    battlefield = state.battlefields.find((bf) => bf.units.includes(gear));
    if (battlefield === undefined) {
      throw new UnsupportedRule("188", `gainControlOfGear: ${gear.instanceId} is not on a Battlefield`);
    }
  } else {
    throw new UnsupportedRule("188", `gainControlOfGear: ${gear.instanceId} is in ${gear.zone}; only a Gear on the Board can change control`);
  }
  // Idempotent: the Gear already has this controller — nothing to do.
  if (gear.controllerId === newControllerId) return false;

  // ── Mutate (every precondition has passed) ──────────────────────
  const previousControllerId = gear.controllerId;
  if (battlefield !== undefined) {
    battlefield.units.splice(battlefield.units.indexOf(gear), 1);
  }
  // 056: owner-keyed storage. A Gear already in its owner's Base stays put.
  if (!owner.base.includes(gear)) owner.base.push(gear);
  gear.zone = "base";
  gear.battlefieldIndex = undefined;
  changeGearController(state, gear, newControllerId);

  state.resolutionTraces.push(
    `gear-control-change:${gear.entityId}/${gear.instanceId} p${previousControllerId}->p${newControllerId} owner p${gear.ownerId} to base (182/183/188; recall is not a move)`,
  );
  return true;
}

function changeGearController(state: GameState, gear: CardInstance, controller: PlayerId, temporary = false): boolean {
  if (gear.controllerId === controller) return false;
  if (!temporary && state.gearControlEffects) {
    state.gearControlEffects = state.gearControlEffects.filter(effect => effect.gearId !== gear.instanceId);
    if (!state.gearControlEffects.length) delete state.gearControlEffects;
  }
  gear.originalControllerId ??= gear.controllerId;
  gear.controllerId = controller;
  return true;
}

export function takeGearUntilSourceLeaves(state: GameState, source: CardInstance, gear: CardInstance, player: PlayerId, objectKey: string): void {
  if (!hasEffectiveType(gear, "Gear") || gear.hidden || gear.controllerId === player || source === gear ||
      findBoardCard(state, source.instanceId) !== source || findBoardCard(state, gear.instanceId) !== gear) return;
  const previousController = gear.controllerId;
  if (gear.attachedToInstanceId) detachCard(state, gear, "effect-move");
  removeGearFromStorage(state, gear);
  state.players[gear.ownerId].base.push(gear);
  gear.zone = "base";
  gear.battlefieldIndex = undefined;
  changeGearController(state, gear, player, true);
  (state.gearControlEffects ??= []).push({
    sourceId: source.instanceId, sourceKey: source.boardObjectKey ??= objectKey,
    gearId: gear.instanceId, gearKey: gear.boardObjectKey ??= objectKey, previousController, controller: player,
  });
}

export function expireGearControl(state: GameState): boolean {
  const effects = state.gearControlEffects;
  if (!effects) return false;
  let changed = false;
  for (const effect of [...effects]) {
    const gear = findBoardCard(state, effect.gearId);
    const source = findBoardCard(state, effect.sourceId);
    if (gear?.boardObjectKey === effect.gearKey && source?.boardObjectKey === effect.sourceKey) continue;
    const index = effects.indexOf(effect);
    const later = effects.slice(index + 1).find(other => other.gearId === effect.gearId && other.gearKey === effect.gearKey);
    if (later) later.previousController = effect.previousController;
    else if (gear?.boardObjectKey === effect.gearKey && gear.controllerId === effect.controller) gear.controllerId = effect.previousController;
    effects.splice(index, 1);
    changed = true;
  }
  if (!effects.length) delete state.gearControlEffects;
  return changed;
}

// ─── ORIANNA-1B — granted Unit type (143.5.b) ────────────────

/**
 * Grant the Unit card type to a Gear on the Board (143.5.b).
 *
 * 143.5.b: a non-Unit Attached object that becomes a Unit detaches as it becomes
 * one. Detaching here reuses `detachCard` (435.4 location, grant revocation,
 * copy hook). The Equipment that was attached to it is NOT touched by this path
 * beyond that detach — the gear itself is the one that stops being attached.
 *
 * Storage: a Unit on the Board lives in a Battlefield's `units` array (combat,
 * Cleanup and control counts all read it). A Gear that becomes a Unit while on a
 * Battlefield therefore enters `bf.units` from Base storage or `bf.deployGears`.
 *
 * Refused (UnsupportedRule, before any mutation): a non-Gear, a hidden card
 * (355.9.a.3), or a card off the Board.
 *
 * @returns true when the grant changed state; false when already a Unit (idempotent).
 */
export function grantUnitType(state: GameState, gear: CardInstance): boolean {
  if (!hasEffectiveType(gear, "Gear")) {
    throw new UnsupportedRule("143.5.b", `grantUnitType: ${gear.instanceId} is a ${gear.cardType}; only a Gear is granted Unit here`);
  }
  if (gear.hidden) {
    throw new UnsupportedRule("355.9.a.3", `grantUnitType: ${gear.instanceId} is a hidden (facedown) card`);
  }
  if (gear.zone !== "base" && gear.zone !== "battlefield") {
    throw new UnsupportedRule("143.5.b", `grantUnitType: ${gear.instanceId} is in ${gear.zone}; only a Board card can become a Unit`);
  }
  if (isUnitInstance(gear)) return false; // idempotent

  // ── Mutate ───────────────────────────────────────────────
  gear.gainedTypes = ["Unit"];
  // 143.5.b: it detaches as it becomes a Unit.
  if (gear.attachedToInstanceId !== undefined) detachCard(state, gear, "143.5.b");
  // Battlefield Units share storage for combat, control and Cleanup.
  if (gear.zone === "battlefield" && gear.battlefieldIndex !== undefined) {
    const bf = state.battlefields[gear.battlefieldIndex];
    if (bf !== undefined && !bf.units.includes(gear)) {
      removeGearFromStorage(state, gear);
      bf.units.push(gear);
    }
    if (bf && bf.controllerId !== gear.controllerId) {
      applyContestedOnArrival(state, bf.index, gear.controllerId);
    }
  }
  state.resolutionTraces.push(`unit-type-grant:${gear.entityId}/${gear.instanceId} (143.5.b)`);
  return true;
}

/**
 * Revoke a granted Unit type (ORIANNA-1B). Deletes `gainedTypes` (never sets it
 * to `undefined`). Equipment attached to the object is NOT cleaned up (137.3 /
 * 143.5.b: the bearer keeps its attachments; only the type ends).
 *
 * A reverted Deploy Gear returns to `bf.deployGears` at the same Battlefield.
 * An ordinary unattached Gear on a Battlefield leaves `bf.units` for its
 * owner's Base storage with its zone still "battlefield". That is the same state a
 * freshly detached Gear has before Cleanup, so the 459.1 recall (cleanup.ts) returns
 * it to its controller's Base at the next Cleanup — not a Move.
 *
 * @returns true when a grant was removed; false when none was active.
 */
export function revokeUnitType(state: GameState, gear: CardInstance): boolean {
  if (gear.gainedTypes === undefined) return false;
  delete gear.gainedTypes;
  if (
    gear.cardType === "Gear" &&
    gear.zone === "battlefield" &&
    gear.attachedToInstanceId === undefined &&
    gear.battlefieldIndex !== undefined
  ) {
    const bf = state.battlefields[gear.battlefieldIndex];
    const idx = bf === undefined ? -1 : bf.units.indexOf(gear);
    if (bf !== undefined && idx >= 0) {
      bf.units.splice(idx, 1);
      if (hasDeploy(gear)) (bf.deployGears ??= []).push(gear);
      else state.players[gear.ownerId].base.push(gear);
    }
  }
  state.resolutionTraces.push(`unit-type-revoke:${gear.entityId}/${gear.instanceId}`);
  return true;
}

export function recordGearDeath(state: GameState, gear: CardInstance, reason: string): void {
  recordGearDiedThisTurn(state, gear.controllerId);
  // Location snapshot taken BEFORE detach: an attached Gear's location is its
  // bearer's (435.4), and detach rewrites the Gear's own zone fields.
  const bearer =
    gear.attachedToInstanceId !== undefined
      ? findBoardCard(state, gear.attachedToInstanceId)
      : undefined;
  const location = bearer ?? gear;
  const event: TriggerEvent = {
    kind: "gearDied",
    sourceInstanceId: gear.instanceId,
    entityId: gear.entityId,
    playerId: gear.controllerId,
    ownerId: gear.ownerId,
    deathLocation: location.zone === "battlefield" ? "battlefield" : "base",
    zone: "none",
    cause: reason,
  };
  if (location.zone === "battlefield" && location.battlefieldIndex !== undefined) {
    event.battlefieldIndex = location.battlefieldIndex;
  }
  if (!state.pendingTriggerEvents) state.pendingTriggerEvents = [];
  state.pendingTriggerEvents.push(event);
}

export function gearCopyCandidates(state: GameState, playerId: PlayerId, bearerInstanceId: string): CardInstance[] {
  const found: CardInstance[] = [];
  // 182/188: the copy names a Unit the player CONTROLS (see base-control.ts).
  for (const unit of baseUnitsControlledBy(state, playerId)) {
    if (unit.instanceId !== bearerInstanceId && !unit.hidden) {
      found.push(unit);
    }
  }
  for (const battlefield of state.battlefields) {
    for (const unit of battlefield.units) {
      if (unit.controllerId === playerId && unit.instanceId !== bearerInstanceId && isFaceUpUnit(unit)) found.push(unit);
    }
  }
  return found;
}

/**
 * "As this is attached to a unit, choose another friendly unit." Arms the
 * choice when the Gear's definition prints it and a legal choice exists. With
 * no other friendly unit there is nothing to choose, so nothing is pending and
 * nothing is copied.
 */
export function armGearCopyChoice(state: GameState, playerId: PlayerId, gear: CardInstance, bearer: CardInstance): void {
  const def = getCardDefinition(gear.entityId);
  if (!def?.gear?.attachCopy) return;
  if (gearCopyCandidates(state, playerId, bearer.instanceId).length === 0) return;
  state.pendingGearCopy = {
    playerId,
    gearInstanceId: gear.instanceId,
    bearerInstanceId: bearer.instanceId,
  };
}
