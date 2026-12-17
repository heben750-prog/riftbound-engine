/**
 * R85 — Bomb gear token: printed [Deathknell] (187.12).
 *
 * Printed text (official-gallery-20261031, Amateur Demolitionist / Ziggs,
 * Short-Fused / Explosimian): "[Deploy] … [Deathknell][>] Deal 2 to an enemy
 * unit here and kill all other Bombs you control here."
 *
 * Rules basis:
 *  - 429.1.a.1.b / 429.5.a: a Kill records the death location BEFORE the Gear
 *    leaves the Board; the snapshot is taken in gear.ts::killGear.
 *  - 383.1.b / 383.2.c / 383.3.a: one death = one trigger opportunity; the
 *    controller is the controller at death, read from the snapshot.
 *  - 383.3.d.1 / 303.2.a: simultaneous triggers are ordered from the Turn
 *    Player (triggers.ts::collectTriggeredAbilities).
 *  - 355.9.b / 191.5.a / 383.3: the enemy-unit target is chosen when the
 *    trigger finalizes; "here" is the location where the Bomb died.
 *  - 403.4: no legal enemy unit here → the ability is removed from the Chain.
 *  - 359.3.e.5 / 359.3.e.7: an illegal damage target is ignored; the kill
 *    instruction has no target and still executes.
 *
 * This is a TOKEN ability: it is registered under the token entity ID, not as
 * a CardDefinition, so no card is registered (seedVerifiedHandlers never sees
 * it). The Bomb's own body stays in tokens.ts (`Bomb::Gear` / `Bomb::base`).
 */
import type { DeathLocation, ResolveContext, TokenTriggeredAbility, TriggerTargetSpec } from "./carddefs.js";
import { isTokenTriggerEntity, registerTokenTriggeredAbilities } from "./carddefs.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { dealDamage } from "./effects.js";
import { killGear } from "./gear.js";
import { isFaceUpUnit } from "./unit-type.js";
import { deathknellAbility } from "./cards-deathknell.js";

/** The Bomb gear token entity (tokens.ts TOKEN_SPECS / NON_UNIT_TOKEN_SPECS). */
export const BOMB_TOKEN_ENTITY_ID = "Bomb::Gear";

/** Damage dealt by the Bomb's [Deathknell] (187.12). */
export const BOMB_DEATHKNELL_DAMAGE = 2;

const BOMB_RULE_BASIS =
  "official-gallery-20261031 ('[Deathknell][>] Deal 2 to an enemy unit here " +
  "and kill all other Bombs you control here.'); 187.12; 429.1.a.1.b / 429.5.a " +
  "(death location read before the Kill); 383.1.b / 383.3.a (controller at " +
  "death); 383.3.d.1 / 303.2.a (Turn Order); 355.9.b / 191.5.a (target chosen " +
  "at finalization); 403.4 (no legal target → removed); 359.3.e.5 / 359.3.e.7 " +
  "(illegal damage target ignored, kill instruction still executes).";

/**
 * "an enemy unit here" — the Bomb's death Battlefield (187.12 "here"). A Bomb
 * that died from the Base has no Battlefield, so nothing is "here".
 */
function battlefieldIndexHere(loc: DeathLocation): number | undefined {
  return loc.zone === "battlefield" ? loc.battlefieldIndex : undefined;
}

/** Legal target at finalization AND at resolution (355.9 / 359.3.e.2). */
function isEnemyUnitHere(
  state: GameState,
  loc: DeathLocation,
  instanceId: string,
  controllerId: PlayerId,
): boolean {
  const idx = battlefieldIndexHere(loc);
  if (idx === undefined) return false;
  const bf = state.battlefields[idx];
  if (!bf) return false;
  const unit = bf.units.find((candidate) => candidate.instanceId === instanceId);
  // 355.9.a.3: a facedown card is not a Unit.
  return unit !== undefined && isFaceUpUnit(unit) && unit.controllerId !== controllerId;
}

function enemyUnitHereSpec(loc: DeathLocation): TriggerTargetSpec {
  return {
    description: "an enemy unit here",
    countMin: 1,
    countMax: 1,
    sourceZones: ["battlefield"],
    isValid: (state, instanceId, _chosen, controllerId) =>
      isEnemyUnitHere(state, loc, instanceId, controllerId),
  };
}

/**
 * The Bomb's [Deathknell] effect. The controller is the controller at death
 * (`item.controllerId`, copied from the snapshot by finalizeTrigger); the
 * location is `item.triggerDeathLocation`, never the Trash object.
 */
function resolveBombDeathknell(ctx: ResolveContext): void {
  const loc = ctx.item.triggerDeathLocation;
  const idx = loc === undefined ? undefined : battlefieldIndexHere(loc);
  if (loc === undefined || idx === undefined) {
    ctx.log("Bomb: Deathknell — died away from a Battlefield, nothing is here");
    return;
  }
  const controllerId = ctx.item.controllerId;

  // "Deal 2 to an enemy unit here" — legality re-checked on resolution.
  const targetId = ctx.item.targetInstanceIds[0];
  if (targetId !== undefined && isEnemyUnitHere(ctx.state, loc, targetId, controllerId)) {
    dealDamage(ctx.state, {
      sourceObjectId: ctx.item.instanceId,
      sourceType: "ability",
      responsiblePlayerId: controllerId,
      targetUnitId: targetId,
      baseAmount: BOMB_DEATHKNELL_DAMAGE,
      damageProperties: {},
      originatingEffectId: BOMB_TOKEN_ENTITY_ID,
    });
    ctx.log(`Bomb: Deathknell — deal ${BOMB_DEATHKNELL_DAMAGE} to ${targetId}`);
  } else {
    // 359.3.e.5 / 359.3.e.7: the damage instruction is ignored.
    ctx.log("Bomb: Deathknell — damage target illegal (359.3.e.7), damage ignored");
  }

  // "and kill all other Bombs you control here" — no target, so it executes
  // even when the damage was ignored (359.3.e.7 / 359.3.e.14). The source is
  // already in Trash and is not on the Board, so it is never selected.
  //
  // 440.2: a Bomb created directly at a Battlefield is physically stored in
  // `bf.units` (a Gear token, but the token insertion path keys on the
  // location, not the card type). Older fixtures store it in the owner's Base
  // array with a derived `zone: "battlefield"`, so both physical containers are
  // scanned; a Deploy Gear slot is included for completeness. Each instance is
  // visited once even if a malformed state lists it twice.
  const battlefield = ctx.state.battlefields[idx];
  const candidates: CardInstance[] = [];
  if (battlefield !== undefined) {
    candidates.push(...battlefield.units, ...(battlefield.deployGears ?? []));
  }
  for (const player of ctx.state.players) {
    // Copy: killGear splices the Base array it is iterating over.
    candidates.push(...player.base);
  }
  const seen = new Set<string>();
  for (const gear of candidates) {
    if (seen.has(gear.instanceId)) continue;
    seen.add(gear.instanceId);
    if (gear.entityId !== BOMB_TOKEN_ENTITY_ID) continue;
    if (gear.instanceId === ctx.item.instanceId) continue;
    if (gear.zone !== "battlefield" || gear.battlefieldIndex !== idx) continue;
    if (gear.controllerId !== controllerId) continue;
    killGear(ctx.state, gear, "bomb-deathknell");
    ctx.log(`Bomb: Deathknell — killed other Bomb ${gear.instanceId} here`);
  }
}

const BOMB_DEATHKNELL: TokenTriggeredAbility = {
  ...deathknellAbility(resolveBombDeathknell, BOMB_RULE_BASIS),
  targetsAtDeath: (loc) => [enemyUnitHereSpec(loc)],
};

export function registerBombTokenAbilities(): void {
  if (isTokenTriggerEntity(BOMB_TOKEN_ENTITY_ID)) return;
  registerTokenTriggeredAbilities(BOMB_TOKEN_ENTITY_ID, [BOMB_DEATHKNELL]);
}

// Registering on import mirrors every other card/token module.
registerBombTokenAbilities();
