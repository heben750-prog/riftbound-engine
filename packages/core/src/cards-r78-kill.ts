/**
 * Round 78 · KILL line — five real kill / damage entities.
 *
 * (entityId + printed text + printed cost + printing id) and covers its FULL
 * printed text with mechanisms already registered in
 * `mechanics.ts::IMPLEMENTED_MECHANICS`:
 *
 *   - targeting        actions.ts target enumeration + play-time validation
 *                      (355.8-355.13)
 *   - kill             effects.ts::killBoardCard (single unconditional death
 *                      exit; 428 owner's Trash; 369/370 replacement window;
 *                      death snapshot for [Deathknell]) reached through
 *                      `destroyUnitEffect`
 *   - damage           effects.ts::dealDamage + the trailing Cleanup's lethal
 *                      check (323.4)
 *   - exhaust          the Exhaust status (416.2) written through the existing
 *                      `CardInstance.exhausted` flag
 *   - action-timing / showdown-timing / default-timing / power-payment
 *   - triggered-ability + stun (424.1) for Solari Chief
 *
 * No [Reaction], no banish, no deck manipulation, and no card already
 * registered by R77 (Blood Money / Disintegrate / Salvage / Detonate or the 24
 * batch cards) is redefined here.
 *
 * Registration entry: `registerR78Kill()`. The module deliberately does NOT
 * register on import — the integrator decides where the call belongs, and the
 * behaviour tests call it explicitly.
 */
import type {
  CardDefinition,
  ResolveContext,
  TargetSpec,
  TriggerTargetSpec,
} from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { dealDamage, destroyUnitEffect, findUnit } from "./effects.js";
import { markExhausted } from "./became-exhausted.js";
import { boardUnitsOrGears } from "./gear.js";
import { isStunned, stunUnit } from "./stun.js";
import { hereLocation } from "./cards-token.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared board lookups ───────────────────────────────────

/** The card instance with this id while it is physically on the Board. */
function boardCard(state: GameState, instanceId: string): CardInstance | undefined {
  for (const player of state.players) {
    const inBase = player.base.find((card) => card.instanceId === instanceId);
    if (inBase !== undefined) return inBase;
  }
  for (const battlefield of state.battlefields) {
    const atBf = battlefield.units.find((unit) => unit.instanceId === instanceId);
    if (atBf !== undefined) return atBf;
  }
  return undefined;
}

/** A Unit at a Battlefield (either player's; 355.9.a.1). */
function unitAtBattlefield(state: GameState, instanceId: string): CardInstance | undefined {
  const card = boardCard(state, instanceId);
  if (card === undefined || !isUnitInstance(card)) return undefined;
  if (card.zone !== "battlefield" || card.battlefieldIndex === undefined) return undefined;
  return card;
}

/** "a unit at a battlefield" — either player's (355.9). */
const anyUnitAtBattlefield: TargetSpec = {
  description: "a unit at a battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => unitAtBattlefield(state, instanceId) !== undefined,
};

/** "an enemy unit" — a Board Unit controlled by the other player (355.9). */
const enemyUnitOnBoard: TriggerTargetSpec = {
  description: "an enemy unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardCard(state, instanceId);
    if (unit === undefined || !isUnitInstance(unit)) return false;
    if (unit.zone !== "base" && unit.zone !== "battlefield") return false;
    return unit.controllerId !== controllerId;
  },
};

// ─── 1. Consuming Curse ─────────────────────────────────────

/**
 * Consuming Curse — ven-010-166 (Vendetta #010, Common, Fury). Spell.
 * Printed: "[Action] Deal 2 to a unit at a battlefield. This deals 1 Bonus
 * Damage for each card with this name in your trash."
 * Data: 2 Energy, no Power, domains ["Fury"].
 *
 * 418.6.b: the spell is the damage source and its controller is responsible.
 * The "Bonus Damage" clause is a self-scaling count ("for each card with this
 * name in YOUR trash" — 108.2 per-player Trash, 355.5.a: a count is not a
 * choice). The resolving spell is still on the Chain, so only copies that
 * already reached the Trash contribute; the total is applied as ONE damage
 * instance (each instance is increased by 1 per copy, which is arithmetically
 * the same as a single instance of 2 + N).
 *
 * 359.3.e.5: a target that left the Battlefield before resolution is skipped.
 */
export const CONSUMING_CURSE_ENTITY_ID = "Consuming Curse::Spell";

export const ConsumingCurse: CardDefinition = {
  entityId: CONSUMING_CURSE_ENTITY_ID,
  name: "Consuming Curse",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Fury" },
  targets: [anyUnitAtBattlefield],
  requires: ["targeting", "damage", "deal-action", "action-timing", "showdown-timing"],
  supportNotes: [],
  ruleBasis:
    "ven-010-166; '[Action] Deal 2 to a unit at a battlefield. This deals 1 " +
    "Bonus Damage for each card with this name in your trash.'; rules 159.2.a " +
    "(Action timing), 355.9 (targeting), 359.3.e.5 (mistarget at resolution), " +
    "418.6.a/418.6.b (damage source and responsible player), 108.2 " +
    "(per-player Trash), 143.2.b (damage marked on the Unit), 323.4 " +
    "(Cleanup turns lethal damage into a Kill)",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : unitAtBattlefield(ctx.state, targetId);
    if (targetId === undefined || unit === undefined) {
      ctx.log(
        "Consuming Curse: target mistargeted — damage instruction ignored (359.3.e.5)",
      );
      return;
    }
    // 108.2 / 355.5.a: count the resolving player's own Trash copies. The
    // spell itself is on the Chain, never in the Trash, so it cannot count.
    const copiesInTrash = ctx.state.players[ctx.item.controllerId].trash.filter(
      (card) => card.entityId === CONSUMING_CURSE_ENTITY_ID,
    ).length;
    const amount = 2 + copiesInTrash;
    dealDamage(ctx.state, {
      sourceObjectId: ctx.item.entityId,
      sourceType: "spell",
      responsiblePlayerId: ctx.item.controllerId,
      targetUnitId: targetId,
      baseAmount: amount,
      damageProperties: {},
      originatingEffectId: ctx.item.entityId,
    });
    const after = findUnit(ctx.state, targetId);
    ctx.log(
      `Consuming Curse: deal ${amount} to ${targetId} ` +
        `(2 + ${copiesInTrash} copy/copies in Trash; damage now ${after?.damage ?? 0})`,
    );
  },
};

// ─── 2. Unchecked Power ─────────────────────────────────────

/**
 * Unchecked Power — ogn-123-298 (Origins #123, Rare, Mind). Spell.
 * Printed: "Exhaust all friendly units, then deal 12 to ALL units at
 * battlefields."
 * Data: 7 Energy, 2 Mind Power, domains ["Mind"].
 *
 * Two printed instructions executed top to bottom (158.1):
 *   1. Exhaust every friendly Board Unit (416.2). This is NOT a cost and NOT
 *      optional; Units already Exhausted stay Exhausted (415.2.a: the status is
 *      binary, so the write is idempotent).
 *   2. Deal 12 to EVERY Unit at EVERY Battlefield — both players' Units, and
 *      nothing at a Base ("at battlefields" is a set of Locations, not a
 *      choice: no Battlefield choice is made, 355.10.d does not apply).
 *
 * The affected set is snapshotted before any damage so a Unit killed by the
 * first instance cannot be damaged twice (418.6.a/418.6.b). Lethal damage is
 * converted into a Kill by the trailing Cleanup (323.4), which is the ONLY
 * death exit — this card never calls killBoardCard directly, so the 369/370
 * replacement window and the death snapshot behave exactly as for any other
 * damage source.
 */
export const UNCHECKED_POWER_ENTITY_ID = "Unchecked Power::Spell";

export const UncheckedPower: CardDefinition = {
  entityId: UNCHECKED_POWER_ENTITY_ID,
  name: "Unchecked Power",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 7, powerAmount: 2, powerDomain: "Mind" },
  targets: [],
  requires: [
    "exhaust",
    "damage",
    "deal-action",
    "sequential-instructions",
    "power-payment",
    "default-timing",
  ],
  supportNotes: [],
  ruleBasis:
    "ogn-123-298; 'Exhaust all friendly units, then deal 12 to ALL units at " +
    "battlefields.'; rules 158.1 (instructions in printed order), 416.2 " +
    "(Exhaust status), 418.6.a/418.6.b (spell is the source, controller " +
    "responsible), 143.2.b (damage marked), 323.4 (Cleanup lethal -> Kill), " +
    "310.1.a (no [Action]/[Reaction] = default timing)",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;

    const friendlyUnits = boardUnitsOrGears(state, item.controllerId).filter(isUnitInstance);
    const exhaustedCount = markExhausted(state, friendlyUnits, item.controllerId).length;
    ctx.log(
      `Unchecked Power: exhausted ${exhaustedCount} friendly unit(s) (416.2)`,
    );

    // Instruction 2 — snapshot EVERY Unit at EVERY Battlefield, then deal 12.
    const affected = state.battlefields.flatMap((battlefield) =>
      battlefield.units.map((unit) => unit.instanceId),
    );
    if (affected.length === 0) {
      ctx.log("Unchecked Power: no units at battlefields — damage does nothing (055)");
      return;
    }
    for (const instanceId of affected) {
      // 359.3.e: a Unit that already left the Battlefield is out of the set.
      if (unitAtBattlefield(state, instanceId) === undefined) continue;
      dealDamage(state, {
        sourceObjectId: item.entityId,
        sourceType: "spell",
        responsiblePlayerId: item.controllerId,
        targetUnitId: instanceId,
        baseAmount: 12,
        damageProperties: {},
        originatingEffectId: item.entityId,
      });
      ctx.log(
        `Unchecked Power: deal 12 to ${instanceId} ` +
          `(damage now ${findUnit(state, instanceId)?.damage ?? 0})`,
      );
    }
  },
};

// ─── 3. Drag Under ──────────────────────────────────────────

/**
 * Drag Under — sfd-164-221 (Spiritforged #164, Uncommon, Order). Spell.
 * Printed: "[Action] I cost 2 less to play from anywhere other than your hand.
 * Kill a unit at a battlefield."
 * Data: 5 Energy, 1 Order Power, domains ["Order"].
 *
 * The kill goes through `destroyUnitEffect` -> `killBoardCard`, the single
 * unconditional death exit: the Unit's owner's Trash (428), the 369/370
 * replacement window first (a replacement leaves no death record), attached
 * Gear detached (436.4.b), and a death snapshot for [Deathknell].
 *
 * The shared source-aware discount charges 5 Energy from the owner's hand,
 * 3 from every other permitted source. It also applies to instructed plays;
 * the permission to play from that source remains independently required.
 */
export const DRAG_UNDER_ENTITY_ID = "Drag Under::Spell";

export const DragUnder: CardDefinition = {
  entityId: DRAG_UNDER_ENTITY_ID,
  name: "Drag Under",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 5, powerAmount: 1, powerDomain: "Order" },
  targets: [anyUnitAtBattlefield],
  requires: ["targeting", "kill", "action-timing", "showdown-timing", "power-payment"],
  playEnergyDiscount: { source: "self", cardType: "Spell", from: "outsideOwnHand", energy: 2, minimumEnergy: 0 },
  supportNotes: [],
  // 1.5: 435.4.b -> 436.4.b — number migrated; the literal below is frozen (feeds semanticStateHash).
  ruleBasis:
    "sfd-164-221; '[Action] I cost 2 less to play from anywhere other than " +
    "your hand. Kill a unit at a battlefield.'; rules 159.2.a (Action " +
    "timing), 355.9 (targeting), 359.3.e.5 (mistarget at resolution), 428 " +
    "(killed Unit -> owner's Trash), 369/370 (replacement window precedes the " +
    "kill), 435.4.b (attached Gear detaches), 383.2.c (death snapshot)", // RULE-DELETED-IN-1.5: 待语义复核
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : unitAtBattlefield(ctx.state, targetId);
    if (targetId === undefined || unit === undefined) {
      ctx.log("Drag Under: target mistargeted — kill instruction ignored (359.3.e.5)");
      return;
    }
    const ownerId = unit.ownerId;
    destroyUnitEffect(ctx.state, targetId);
    ctx.log(`Drag Under: killed ${targetId} (owner ${ownerId}'s trash, rule 428)`);
  },
};

// ─── 4. Solari Chief ────────────────────────────────────────

/**
 * Solari Chief — ogn-225-298 (Origins #225, Uncommon, Order). Unit.
 * Printed: "When you play me, choose an enemy unit. If it is stunned, kill it.
 * Otherwise, stun it."
 * Data: 5 Energy, 1 Order Power, Might 4, domains ["Order"].
 *
 * 383.4.a/383.4.a.2: a "when you play me" Play Effect. The choice of enemy
 * Unit is a target (403.2), so the ability stays Pending until its controller
 * finalizes it. Resolution is a binary branch on the CURRENT Stun status
 * (424.1/424.1.a): already Stunned -> Kill through the single death exit
 * (428); not Stunned -> Stun (415-style status write owned by stun.ts).
 */
export const SOLARI_CHIEF_ENTITY_ID = "Solari Chief::Unit";

export const SolariChief: CardDefinition = {
  entityId: SOLARI_CHIEF_ENTITY_ID,
  name: "Solari Chief",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "stun", "kill", "targeting", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-225-298; 'When you play me, choose an enemy unit. If it is stunned, " +
    "kill it. Otherwise, stun it.'; rules 383.4.a/383.4.a.2 (Play Effect), " +
    "403.2 (the chosen enemy is a target), 424.1/424.1.a (Stun status), 428 " +
    "(killed Unit -> owner's Trash), 369/370 (replacement window)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [enemyUnitOnBoard],
      ruleBasis:
        "383.4.a / 383.4.a.2 / 403.2 — 'When you play me, choose an enemy unit. " +
        "If it is stunned, kill it. Otherwise, stun it.' (424.1, 428)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        if (targetId === undefined) {
          throw new Error(
            "Solari Chief: play ability resolved with no target — finalization is broken",
          );
        }
        const unit = boardCard(ctx.state, targetId);
        const legal =
          unit !== undefined &&
          isUnitInstance(unit) &&
          (unit.zone === "base" || unit.zone === "battlefield") &&
          unit.controllerId !== ctx.item.controllerId;
        if (!legal) {
          ctx.log("Solari Chief: target mistargeted — instruction ignored (359.3.e.5)");
          return;
        }
        if (isStunned(unit!)) {
          const ownerId = unit!.ownerId;
          destroyUnitEffect(ctx.state, targetId);
          ctx.log(
            `Solari Chief: ${targetId} was already stunned — killed it ` +
              `(owner ${ownerId}'s trash, rule 428)`,
          );
          return;
        }
        const changed = stunUnit(ctx.state, targetId, appliedByItem(ctx.item));
        ctx.log(
          changed
            ? `Solari Chief: ${targetId} was not stunned — stunned it (424.1)`
            : `Solari Chief: ${targetId} was already stunned — Stun is a no-op (423.1.a.1)`,
        );
      },
    },
  ],
};

// ─── 5. Anivia Primal ──────────────────────────────────────

/**
 * Anivia Primal — ogn-148-298 (Origins #148, Rare, Body). Unit.
 * Printed: "When I attack, deal 3 to all enemy units here."
 * Data: 7 Energy, 2 Body Power, Might 8, domains ["Body"].
 *
 * 383.4.b: "when I attack" is the attack designation event (the `attacked`
 * TriggerEvent produced when the trailing Cleanup stages the Combat,
 * 323.7-323.12 — triggers.ts drains `attackEvents`). "Here" is the source's
 * Location at RESOLUTION (`hereLocation`, 355.9/441.1), so no target and no
 * Battlefield choice is involved.
 *
 * The affected set is snapshotted before damage (418.6.a/418.6.b), the source
 * is the Ability (417.6.b.2.a: damage dealt by an ability in addition to the
 * Unit — this engine records the ability as its single source, an existing
 * modelling limitation recorded on Riptide Rex as R3), and the controller is
 * responsible (417.6.b.4). Lethal damage is converted to a Kill by the Trailing
 * Cleanup (323.4); this handler never calls killBoardCard itself.
 */
export const ANIVIA_PRIMAL_ENTITY_ID = "Anivia Primal::Unit";

export const AniviaPrimal: CardDefinition = {
  entityId: ANIVIA_PRIMAL_ENTITY_ID,
  name: "Anivia Primal",
  cardType: "Unit",
  cost: { energy: 7, powerAmount: 2, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "damage", "deal-action", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-148-298; 'When I attack, deal 3 to all enemy units here.'; rules " +
    "383.4.b (attack designation event), 323.7-323.12 (Combat staging), 418.6.a/" +
    "417.6.b.2.a/417.6.b.4 (source, attribution, responsible player), 143.2.b " +
    "(damage marked), 323.4 (Cleanup lethal -> Kill)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "attacked",
      ruleBasis:
        "383.4.b / 418.6 — 'When I attack, deal 3 to all enemy units here.'",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const location = hereLocation(state, item.instanceId, "Anivia Primal");
        if (typeof location !== "number") {
          ctx.log("Anivia Primal: source is not at a battlefield — no units here (055)");
          return;
        }
        const enemyIds = state.battlefields[location]!.units
          .filter((unit) => unit.controllerId !== item.controllerId)
          .map((unit) => unit.instanceId);
        if (enemyIds.length === 0) {
          ctx.log(
            `Anivia Primal: no enemy units at battlefield ${location} — damage does nothing (055)`,
          );
          return;
        }
        for (const targetId of enemyIds) {
          if (unitAtBattlefield(state, targetId) === undefined) continue;
          dealDamage(state, {
            sourceObjectId: `${item.instanceId}#ability${item.triggerAbilityIndex ?? 0}`,
            sourceType: "ability",
            responsiblePlayerId: item.controllerId,
            targetUnitId: targetId,
            baseAmount: 3,
            damageProperties: {},
            originatingEffectId: item.entityId,
          });
          ctx.log(
            `Anivia Primal: deal 3 to ${targetId} at battlefield ${location} ` +
              `(damage now ${findUnit(state, targetId)?.damage ?? 0})`,
          );
        }
      },
    },
  ],
};

// ─── Registration entry ─────────────────────────────────────

/** Idempotent: registers all five R78 kill definitions exactly once. */
export function registerR78Kill(): void {
  for (const definition of [
    ConsumingCurse,
    UncheckedPower,
    DragUnder,
    SolariChief,
    AniviaPrimal,
  ]) {
    if (!hasCardDefinition(definition.entityId)) registerCard(definition);
  }
}
