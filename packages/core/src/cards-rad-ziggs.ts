/**
 * Short-Fused Ziggs — rad-023-167 (RAD, Epic, Fury). Unit, 5 Energy + 1 Fury
 *   "When you play me, play a Bomb gear token to a battlefield. (It has
 *    [Deploy]. When it dies, deal 2 to an enemy there and kill your other
 *    Bombs there.)"
 *   "Abilities of friendly gear deal 1 Bonus Damage."
 * rad-023a-167 is the Showcase printing of the same card (same entity; the
 * reminder text is omitted on the printed face).
 *
 * IMPLEMENTED
 *  - "When you play me, play a Bomb gear token to a battlefield": the
 *    Battlefield is a LOCATION choice (355.10.b / 355.10.d), declared on the
 *    played trigger as `requiresBattlefieldChoice`. It is made at
 *    FINALIZATION (403.2) and travels on `finalizeTrigger.battlefieldIndex` →
 *    `ChainItem.battlefieldChoice`; the Effect reads that field and creates
 *    the `Bomb::base` Gear token there (440.2) for Ziggs' controller (182).
 *    The token enters exhausted (184.1, `defaultReady: false`). It is never
 *    the Unit's own play destination (355.2.a) and never a target.
 *  - "Abilities of friendly gear deal 1 Bonus Damage": a Bonus Damage grant
 *    (bonus-damage.ts) registered by `registerZiggsBonusDamageGrant()`. It is
 *    applied by `dealDamage` for each Deal action whose source is a Gear
 *    object controlled by Ziggs' controller (417.6.b.2.a / 417.6.b.4).
 *
 * RULE NOTES
 *  - 712–715: Bonus Damage is an intrinsic property of the Deal action. Each
 *    Ziggs on the Board contributes 1, and the total is summed (714). A
 *    non-positive value is never applied (714.2). The grant is evaluated per
 *    target (715.2) and before Prevent (437.1.a.1).
 *  - Source test: the Deal action's source object must be a Gear (in a
 *    player's base, on a battlefield, or in trash — a Bomb's [Deathknell]
 *    resolves after the Bomb has died). Once 186.1 has removed the ceased token
 *    from Trash, the ability's `originatingEffectId` (`Bomb::Gear`) is the
 *    remaining Gear identity. The `sourceType` is NOT read: a Gear's ability
 *    (`"ability"`) and a Gear-sourced Deal are both covered by the object, not
 *    the type tag.
 *  - Friendly: 417.6.b.4 makes the source's controller the responsible player,
 *    so `responsiblePlayerId` is the Gear's controller. It must equal Ziggs'
 *    controller. Ziggs counts while it is a Unit on the Board, including Base.
 */
import { LEGACY_DEFINITION_ALIASES } from "./legacy-entity-ids.js";
import { isBattlefieldIndex } from "./battlefield-slot.js";
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { registerBonusDamageGrant, type BonusDamageAction } from "./bonus-damage.js";
import { NON_UNIT_TOKEN_SPECS } from "./tokens.js";
import { playToken } from "./actions.js";
import type { GameState, PlayerId } from "./types.js";

/** Rules entity id (`cleanName::type`), as for the other RAD units. */
export const ZIGGS_SHORT_FUSED_ENTITY_ID = "Ziggs::Unit";
/** Printing used for verification/coverage evidence. */
export const ZIGGS_SHORT_FUSED_PRINTING_ID = "rad-023-167";
/** Bonus Damage each friendly gear ability grants per Ziggs (bonus-damage.ts). */
export const ZIGGS_BONUS_DAMAGE = 1;
/** Registry id of the Ziggs Bonus Damage grant. */
export const ZIGGS_BONUS_DAMAGE_GRANT_ID = "ziggs-short-fused:friendly-gear-bonus-damage";

const ZIGGS_RULE_BASIS =
  "rad-023-167: 'When you play me, play a Bomb gear " +
  "token to a battlefield.' / 'Abilities of friendly gear deal 1 Bonus Damage.'; " +
  "383.4.a (played trigger), 355.10.d (battlefield choice at play), 440.2 (created " +
  "directly to the named battlefield), 712–715 (Bonus Damage: summed, positive-only, " +
  "per target, before Prevent), 417.6.b.2.a / 417.6.b.4 (Gear ability source and " +
  "responsible player).";

/** Creation spec for "play a Bomb gear token" (tokens.ts TOKEN_CREATION_SPECS). */
export const ZIGGS_BOMB_TOKEN_SPEC_ID = "Bomb::base";

/**
 * Ziggs' Bomb: "play a Bomb gear token to a battlefield".
 *
 * The Battlefield was chosen by the controller while PLAYING the trigger
 * (355.10.b / 355.10.d, 403.2) and rides on `ChainItem.battlefieldChoice`.
 * The Bomb is created there for Ziggs' controller (182) and enters exhausted
 * (184.1 — the token prints no ready entry state). Its play completes as a Gear (185.2.d).
 */
function resolvePlayBomb(ctx: ResolveContext): void {
  const chosen = ctx.item.battlefieldChoice;
  if (!isBattlefieldIndex(ctx.state, chosen)) {
    // 355.10.d: without a legal Location choice there is no battlefield to
    // create the Bomb on. The engine may not invent one; the Ability cannot
    // have been legalized without a choice, so this is a fail-loud case.
    throw new Error(
      `Short-Fused Ziggs: no battlefield choice on the trigger (${String(chosen)}) — rule 355.10.d`,
    );
  }
  if (ctx.state.battlefields[chosen] === undefined) {
    throw new Error(
      `Short-Fused Ziggs: battlefield ${chosen} does not exist — rule 355.10.d`,
    );
  }
  const bomb = playToken(ctx.state, {
    specId: ZIGGS_BOMB_TOKEN_SPEC_ID,
    controllerId: ctx.item.controllerId,
    location: chosen,
  });
  if (!bomb) return;
  ctx.log(
    `Ziggs: created Bomb ${bomb.instanceId} at battlefield ${chosen} (355.10.d, 440.2)`,
  );
}

export const ShortFusedZiggs: CardDefinition = {
  entityId: ZIGGS_SHORT_FUSED_ENTITY_ID,
  name: "Ziggs",
  cardType: "Unit",
  ruleBasis: ZIGGS_RULE_BASIS,
  cost: { energy: 5, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requires: ["triggered-ability", "token-create", "bonus-damage", "battlefield-choice"],
  supportNotes: [],
  // 148.2: a Unit is not a spell — playing it runs no effect of its own.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      // 355.10.b / 355.10.d: "to a battlefield" names the Bomb's Location, a
      // choice the controller makes while playing the ability (403.2).
      requiresBattlefieldChoice: true,
      resolve: resolvePlayBomb,
      ruleBasis:
        "rad-023-167 — 'When you play me, play a Bomb gear token to a battlefield.' " +
        "(383.4.a, 355.10.b, 355.10.d, 440.2)",
    },
  ],
};

/** 107.1 / 107.1.c / 652.2.c: this static ability is live at every Board location. */
function ziggsOnBoard(state: GameState, controllerId: PlayerId): number {
  const units = [...state.players.flatMap(player => player.base), ...state.battlefields.flatMap(field => field.units)];
  return units.filter(unit => !unit.hidden && unit.cardType === "Unit" && unit.controllerId === controllerId &&
    (unit.entityId === ZIGGS_SHORT_FUSED_ENTITY_ID || LEGACY_DEFINITION_ALIASES[unit.entityId] === ZIGGS_SHORT_FUSED_ENTITY_ID)).length;
}

/**
 * Does the Deal action's source object name a Gear? The object may be in a
 * player's base, on a battlefield, or in trash (a dead Bomb's [Deathknell]).
 * `sourceType` is deliberately not consulted.
 *
 * 186.1: a token that reaches a Non-Board zone ceases to exist, so by the time
 * a Bomb's [Deathknell] deals damage the Bomb may no longer be in Trash either.
 * In that case the ability's `originatingEffectId` still names the Gear token
 * body (`Bomb::Gear`), which is the source the ability belongs to — without this
 * fallback the +1 would depend on the dead Bomb lingering as a board orphan.
 */
function sourceIsGear(state: GameState, action: BonusDamageAction): boolean {
  const sourceObjectId = action.sourceObjectId;
  for (const player of state.players) {
    if (player.base.some((c) => c.instanceId === sourceObjectId && c.cardType === "Gear")) return true;
    if (player.trash.some((c) => c.instanceId === sourceObjectId && c.cardType === "Gear")) return true;
  }
  for (const battlefield of state.battlefields) {
    if (battlefield.units.some((c) => c.instanceId === sourceObjectId && c.cardType === "Gear")) return true;
  }
  return NON_UNIT_TOKEN_SPECS[action.originatingEffectId]?.cardType === "Gear";
}

/**
 * Bonus Damage grant for "Abilities of friendly gear deal 1 Bonus Damage".
 * One grant returns the sum over every friendly Ziggs on the Board (714).
 */
const ZIGGS_BONUS_DAMAGE_GRANT = {
  id: ZIGGS_BONUS_DAMAGE_GRANT_ID,
  ruleBasis: ZIGGS_RULE_BASIS,
  amountFor(state: GameState, action: BonusDamageAction): number {
    // 417.6.b.4: the responsible player is the controller of the source.
    // Friendly = that controller also controls the Ziggs.
    if (!sourceIsGear(state, action)) return 0;
    return ziggsOnBoard(state, action.responsiblePlayerId) * ZIGGS_BONUS_DAMAGE;
  },
};

/**
 * Register the Ziggs Bonus Damage grant. Called by the RAD opt-in path
 * (cards-rad.ts::registerRadCardDefinitions); the registry is idempotent.
 */
export function registerZiggsBonusDamageGrant(): void {
  registerBonusDamageGrant(ZIGGS_BONUS_DAMAGE_GRANT);
}
