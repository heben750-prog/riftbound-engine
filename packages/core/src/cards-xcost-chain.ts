/**
 * XCOST-1 — Spells whose printed cost is "Pay any amount of …" (204.3), with the
 * X carried from PLAY to RESOLUTION on the Chain Item (`ChainItem.x`, 204.3.a).
 *
 * Member: Bullet Time (ogn-268-298, Origins, Body/Chaos, Epic Spell). Raw printing
 *
 *   "[Action] (Play on your turn or in showdowns.) Pay any amount of :rb_rune_rainbow:
 *    to deal that much damage to all enemy units at a battlefield."
 *
 * Rule basis (core-20261009):
 *  - 204.3 / 204.3.a: the X is the amount PAID; the resolution reads that amount and never
 *    re-derives it from the remaining Rune Pool or Board.
 *  - 356.1 / 356.2: the X is chosen and paid when the spell is PLAYED, on top of the base cost
 *    (Energy 1). [rainbow] = Universal Power, payable from any Domain (163.2.b).
 *  - 355.10.d: "at a battlefield" is a Battlefield Location choice carried on the Chain Item,
 *    never a card target.
 *  - 418.6.b: the damage source is the Spell (sourceType "spell"); the responsible player is its
 *    controller. The affected set is snapshotted before any damage is marked (Cleanup, 323.4,
 *    handles lethal deaths).
 *  - 426.1.c: countering the spell removes its resolution entirely, so an X paid for a countered
 *    Bullet Time deals no damage and is not re-allocated.
 *
 * Copy paths: the pool holds no card that copies a Spell's effect, so no copy path is
 * modelled; that path is unverified by design.
 *
 * Registration: `registerXCostChainCards()` (idempotent, no import-time effects).
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { dealDamageEach } from "./effects.js";
import type { CardInstance, PlayerId } from "./types.js";

export const BULLET_TIME_ENTITY_ID = "Bullet Time::Spell";

/** A unit controlled by someone other than `controllerId` (182: control, not ownership). */
function isEnemy(unit: CardInstance, controllerId: PlayerId): boolean {
  return unit.controllerId !== controllerId;
}

export const BulletTime: CardDefinition = {
  entityId: BULLET_TIME_ENTITY_ID,
  name: "Bullet Time",
  cardType: "Spell",
  timing: ["action"],
  cost: {
    energy: 1,
    powerAmount: 0,
    powerDomain: "",
  },
  // 204.3.a — "Pay any amount of [rainbow]": Universal Power, any amount, paid once at play.
  xCost: { kind: "power", min: 0, domain: "Universal" },
  targets: [],
  requiresBattlefieldChoice: true,
  requires: ["battlefield-choice", "damage", "deal-action", "power-payment", "action-timing"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: '[Action] (Play on your turn or in showdowns.) Pay any amount of [rainbow] to deal that " +
    "much damage to all enemy units at a battlefield.' — 204.3 / 204.3.a (the X is the amount paid, read at " +
    "resolution from the Chain Item), 356.1 / 356.2 (X paid at play, on top of the base cost), 163.2.b " +
    "(Universal Power), 355.10.d (battlefield Location choice), 418.6.b (the Spell is the damage source), " +
    "323.4 (lethal deaths in Cleanup), 426.1.c (a countered spell deals nothing).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    // 204.3.a: the amount paid at play. ABSENT only for X = 0 (never written), so it reads as 0.
    const amount = item.x ?? 0;
    const chosen = item.battlefieldChoice;
    const battlefield = chosen !== undefined ? state.battlefields[chosen] : undefined;
    if (battlefield === undefined) {
      ctx.log(`Bullet Time: no valid battlefield choice (${String(chosen)}) — instruction ignored (355.10.d)`);
      return;
    }
    if (amount <= 0) {
      ctx.log("Bullet Time: X = 0 — that much damage is 0; no damage dealt (204.3.a)");
      return;
    }
    // 418.6.b: snapshot the affected set before any damage is marked.
    const enemyIds = battlefield.units
      .filter((candidate) => isEnemy(candidate, item.controllerId))
      .map((candidate) => candidate.instanceId);
    if (enemyIds.length === 0) {
      ctx.log(`Bullet Time: no enemy units at battlefield ${chosen} — nothing to damage`);
      return;
    }
    dealDamageEach(state, enemyIds, {
      sourceObjectId: item.instanceId,
      sourceType: "spell",
      responsiblePlayerId: item.controllerId,
      baseAmount: amount,
      damageProperties: {},
      originatingEffectId: item.entityId,
    });
    ctx.log(
      `Bullet Time: dealt ${amount} to each of ${enemyIds.length} enemy unit(s) at battlefield ${chosen} ` +
        "(X paid at play, 204.3.a; 418.6.b)",
    );
  },
};

export const CHRONOBREAK_ENTITY_ID = "Chronobreak::Spell";

export const XCOST_CHAIN_BLOCKED: readonly {
  readonly entityId: string;
  readonly printed: string;
  readonly reasons: readonly string[];
}[] = Object.freeze([]);

// ─── Registration ────────────────────────────────────────────

const XCOST_CHAIN_CARDS: readonly CardDefinition[] = [BulletTime];

/** Idempotent: a definition already present is skipped. No import-time side effects. */
export function registerXCostChainCards(): void {
  for (const def of XCOST_CHAIN_CARDS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
}
