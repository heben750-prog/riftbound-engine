/**
 * Azir batch (AZIR-R2) — two cards on existing primitives, one new trigger shape each.
 *
 *  - Azir - Sovereign (sfd-177-221, Epic Unit, Order, 4 Energy / Might 4):
 *      "[Accelerate] (You may pay :rb_energy_1::rb_rune_order: as an additional cost to have
 *       me enter ready.)
 *       When I attack, you may move any number of your token units to this battlefield."
 *    - Accelerate: `registerAccelerateCost` (accelerate.ts), cost [1][Order].
 *    - Attack trigger (`when: "attacked"`, 383.4.e.2): ONE target group, countMin 0,
 *      countMax unbounded ("any number", 355.13). The player picks each token unit
 *      one at a time and finalizes (403.2); 0 picks is a legal "any number" choice.
 *      Candidates: a Unit you control that is a token body (`isTokenEntity`, tokens.ts,
 *      the engine's established token identity — CardInstance has no isToken flag),
 *      face-up, at a base or battlefield.
 *    - Effect: each chosen token still on the Board and still yours (383.2.c.2 /
 *      359.3.e.5) is moved through the existing effect Move
 *      (`moveUnitToDestination`, primitives-prod-mv.ts; 355.4) to the battlefield
 *      where the attack happened (`ChainItem.triggerEventBattlefieldIndex`).
 *
 *    Token already at the attacked battlefield (AZIR-R5): it stays a legal choice (selection
 *    is unchanged, 355.9), and the Move is refused at resolution (355.4.a current location):
 *    the token stays where it is and the log says so.
 *
 *  - Hall of Legends (sfd-210-221, Battlefield):
 *      "When you conquer here, you may pay :rb_energy_1: to ready your legend."
 *    - Conquer trigger (`when: "conquered"`, 473.2.a); the optional [1] is a base cost
 *      (403.1.b.1 / 405.1) answered by `chooseTriggerCost`; declining removes the item.
 *      The trigger belongs to this Battlefield, so a conquest elsewhere never fires it.
 *    - "Ready your legend" (416.3.a / 174.2.b): reads the controller's Legend Zone via
 *      `legendZoneCardsOf` (Champion legend + created legends). A ready legend stays ready
 *      (paying still happens; nothing changes). No legend in the zone: nothing to ready.
 *      Two or more legends (355.10.g): the controller chooses ONE to ready through the
 *      mandatory `readyLegend` pause (sequential-choice.ts), answered by `chooseSequentialUnit`.
 *
 *  - Guards! (sfd-154-221, Spell, Order, 3 Energy):
 *      "[Hidden] … Play a 2 :rb_might: Sand Soldier unit token. You may pay :rb_rune_order: to ready it."
 *    - [Hidden]: allow-listed in hidden.ts (HIDDEN_SPELL_MODE_ENTITY_IDS), so it can be hidden
 *      and later played from facedown; both the direct play and the facedown play run `resolve`.
 *    - Resolve: the token is played to a legal location (440.1/440.2, 184.1 → enters
 *      exhausted by default). The optional [Order] is a resolution-time choice answered through
 *      the R47 up-to-1 pause (`pendingEffectCount`, triggers.ts::beginGuardsPayReady):
 *      0 = decline (token stays exhausted), 1 = pay [Order] and ready the token (416.1).
 *      The pause is not opened when [Order] cannot be paid (422.3 / 355.4.a).
 *
 */
import { isBattlefieldIndex } from "./battlefield-slot.js";
import type { CardDefinition, TriggerTargetSpec, ResolveContext } from "./carddefs.js";
import { registerCard, hasCardDefinition } from "./carddefs.js";
import { ACCELERATE_COSTS, registerAccelerateCost } from "./accelerate.js";
import { moveUnitToDestination } from "./primitives-prod-mv.js";
import { beginGuardsPayReady, findBoardInstance } from "./triggers.js";
import { isTokenEntity } from "./tokens.js";
import { chooseUnitTokenLocation } from "./token-placement.js";
import { playCreatedUnitToken } from "./actions.js";
import type { GameState } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Azir - Sovereign (sfd-177-221) ────────────────────────────

export const AZIR_SOVEREIGN_ENTITY_ID = "Azir Sovereign::Unit";

/** Accelerate cost printed on the card: "[1][Order rune]" (accelerate.ts AccelerateCost). */
export const AZIR_SOVEREIGN_ACCELERATE = { energy: 1, powerDomain: "Order" } as const;

/**
 * "any number of your token units" (355.13 zero allowed; 355.9.a / 355.9.b). A token
 * unit is a face-up Unit you control at a base or battlefield whose body is a token
 * variety (tokens.ts::isTokenEntity). `countMax` is unbounded: the choice is limited
 * only by the candidates on the Board.
 */
const anyNumberOfYourTokenUnits: TriggerTargetSpec = {
  description: "any number of your token units",
  countMin: 0,
  countMax: Number.MAX_SAFE_INTEGER,
  isValid: (state, instanceId, _chosen, controllerId) => isYourBoardTokenUnit(state, instanceId, controllerId),
};

/** Shared check for choice and resolution (359.3.e.5: re-checked when the ability resolves). */
function isYourBoardTokenUnit(state: GameState, instanceId: string, controllerId: number): boolean {
  const unit = findBoardInstance(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit) || unit.hidden === true) return false;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return false;
  return unit.controllerId === controllerId && isTokenEntity(unit.entityId);
}

export const AzirSovereign: CardDefinition = {
  entityId: AZIR_SOVEREIGN_ENTITY_ID,
  name: "Azir - Sovereign",
  cardType: "Unit",
  // Printed: 4 Energy, Might 4, Order domain (power null → 0).
  cost: { energy: 4, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "targeting", "move", "accelerate"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: sfd-177-221; '[Accelerate] (…[1][Order]…) When I attack, you may move any number " +
    "of your token units to this battlefield.' — 383.4.e.2 (attacked), 355.13 (any number, zero allowed), " +
    "355.9 / 355.9.a (token units on the Board), 403.2 (target choice), 355.4 / 355.4.a (effect Move, " +
    "not to the current Location), 359.3.e.5 (re-check at resolution), 187.3 (tokens), accelerate.ts (Accelerate).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "attacked",
      captureEventBattlefield: true,
      // 403.1: "you may" — declining is a legal finalize (perform: false). Without this flag a
      // zero-candidate Board leaves the trigger with no legal finalize at all (AZIR-R3 preflight finding).
      optional: true,
      ruleBasis:
        "core-20261009: sfd-177-221 — 'When I attack, you may move any number of your token units to this " +
        "battlefield.' (rules 383.4.e.2, 355.13, 355.9, 403.2, 355.4)",
      targets: [anyNumberOfYourTokenUnits],
      resolve: (ctx: ResolveContext) => {
        let destination = ctx.item.triggerEventBattlefieldIndex;
        if (destination === undefined) {
          const source = findBoardInstance(ctx.state, ctx.item.instanceId);
          if (source?.zone === "battlefield") destination = source.battlefieldIndex;
        }
        if (!isBattlefieldIndex(ctx.state, destination)) {
          throw new Error(
            "Azir - Sovereign: attacked battlefield unknown (no event index and Sovereign not at a battlefield; engine defect, 383.4.e.2)",
          );
        }
        for (const tokenId of ctx.item.targetInstanceIds ?? []) {
          // 359.3.e.5: a token that left the Board or changed control is Ignored.
          if (!isYourBoardTokenUnit(ctx.state, tokenId, ctx.item.controllerId)) {
            ctx.log(`Azir - Sovereign: token ${tokenId} is no longer your token unit on the Board — Ignored (359.3.e.5)`);
            continue;
          }
          const outcome = moveUnitToDestination(ctx.state, tokenId, destination);
          ctx.log(
            outcome.moved
              ? `Azir - Sovereign: moved token ${tokenId} to battlefield ${destination} (355.4)`
              : `Azir - Sovereign: token ${tokenId} not moved to battlefield ${destination} (${outcome.reason}, 355.4.a)`,
          );
        }
      },
    },
  ],
};

// ─── Guards! (sfd-154-221) ─────────────────────────────────────

export const GUARDS_ENTITY_ID = "Guards::Spell";
const SAND_SOLDIER_TOKEN_ID = "Sand Soldier::Unit";

export const Guards: CardDefinition = {
  entityId: GUARDS_ENTITY_ID,
  name: "Guards!",
  cardType: "Spell",
  // Printed: 3 Energy, Order domain, no Power attribute (power null → 0). No [Action]/[Reaction]: default timing.
  timing: ["default"],
  cost: { energy: 3, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["token-create", "hidden", "ready"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: sfd-154-221; '[Hidden] … Play a 2 Might Sand Soldier unit token. You may pay [Order] to ready it.' — " +
    "107.3.a-d / 811.1.b (Hidden Spell, allow-listed in hidden.ts), 440.1 / 440.2 (token placement), 811.1.d.5 (hidden battlefield), " +
    "184.1 (enters exhausted by default), 355.10 / 388.2 (resolution-time optional [Order] pay, 0..1), " +
    "416.1 (ready), 422.3 / 355.4.a (an unpayable optional cost is not offered), 187.3 (tokens).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    // 185.2.a / 440.2.c: "Play a 2 Might Sand Soldier unit token" — the play seam (AZIR-R7).
    const location = chooseUnitTokenLocation(ctx, SAND_SOLDIER_TOKEN_ID);
    if (location === undefined) return;
    const token = playCreatedUnitToken(state, {
      tokenEntityId: SAND_SOLDIER_TOKEN_ID,
      controllerId: item.controllerId,
      location,
    });
    if (!token) return;
    ctx.log(`Guards!: played a 2 Might Sand Soldier token ${token.instanceId} to ${location} (440.2)`);
    // "You may pay [Order] to ready it": a resolution-time choice; no pause when [Order] is unpayable.
    beginGuardsPayReady(state, item.controllerId, token.instanceId, GUARDS_ENTITY_ID);
  },
};

let registered = false;

/** Register the AZIR-R2 cards (idempotent; called once from index.ts at module load). */
export function registerAzirBatchCards(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(AZIR_SOVEREIGN_ENTITY_ID)) registerCard(AzirSovereign);
  if (!hasCardDefinition(GUARDS_ENTITY_ID)) registerCard(Guards);
  if (ACCELERATE_COSTS[AZIR_SOVEREIGN_ENTITY_ID] === undefined) {
    registerAccelerateCost(AZIR_SOVEREIGN_ENTITY_ID, { ...AZIR_SOVEREIGN_ACCELERATE });
  }
}
