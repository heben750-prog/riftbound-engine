/**
 * Round 78 · Global Buff family — real cards that buff a GROUP of units.
 *
 * Family boundary: the printed text must add Might to more than one Unit at
 * once ("your other units", "other friendly units have +N [M]", "buff all
 * other friendly units there"). Single-target buffs ("give a unit +N [M]") and
 * this-turn single-target spells belong to other batches.
 *
 * Every card below is a rules entity verified against
 * printing id). Each definition only declares mechanics that already exist in
 * `mechanics.ts::IMPLEMENTED_MECHANICS`:
 *
 *   - triggered-ability  triggers.ts collectTriggeredAbilities / finalizeTrigger
 *                        + timing.resolveNewestFinalized (398-406, 340.1); the
 *                        `played` shape is 383.4.a
 *   - temporary-modifier effects.ts modifyMight + expireModifiers (143.2.c)
 *   - turn-expiration    turn.ts Ending Phase `expireModifiers("untilEndOfTurn")`
 *                        (317.2.c) — the "this turn" cleanup
 *   - permanent-modifier permanent-modifier.ts permanentMightBonus, a pure
 *                        derivation re-read from the Board on every
 *                        effectiveMight() call (812.1/812.2); nothing is stored,
 *                        so the bonus disappears with its source
 *   - continuous-effect  live characteristics re-read from the current Board
 *   - legion             legion.ts legionConditionMet (135.2.e.7.a)
 *   - ready              effects.ts readyUnit (416.1/416.1.b)
 *   - buff               buffs.ts buffUnit — the [Buff] resource (+1 [M] while
 *                        on board, no stacking; 143.2.c)
 *
 * No [Reaction], banish- or deck-manipulation-dependent card is used.
 *
 * Registration entry: `registerR78GlobalBuffs()`. The module deliberately does
 * NOT register on import — the integrator decides where the call belongs, and
 * the behaviour tests call it explicitly.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { addEnergyEffect, modifyMight, readyUnit } from "./effects.js";
import { resolveBoardSourceUnit } from "./board-target.js";
import { registerRevealedHook, type RevealedHook } from "./reveal-from-deck.js";
import { buffUnit } from "./buffs.js";
import { legionConditionMet } from "./legion.js";
import { registerPermanentMightAura } from "./permanent-modifier.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared board lookups ───────────────────────────────────

/**
 * Every Unit physically on the Board (Base or Battlefield; 355.9.a.1). A
 * facedown card is not a Unit (811.1.c.1) and is skipped, matching the shared
 * traversal order used by permanent-modifier.ts (base → battlefields).
 */
function boardUnits(state: GameState): CardInstance[] {
  const units: CardInstance[] = [];
  for (const player of state.players) {
    for (const card of player.base) {
      if (isUnitInstance(card) && !card.hidden) units.push(card);
    }
  }
  for (const battlefield of state.battlefields) {
    for (const unit of battlefield.units) {
      if (isUnitInstance(unit) && !unit.hidden) units.push(unit);
    }
  }
  return units;
}

/** Every Unit the given player controls on the Board. */
function controlledUnits(state: GameState, controllerId: PlayerId): CardInstance[] {
  return boardUnits(state).filter((unit) => unit.controllerId === controllerId);
}

// ─── 1. Undertitan ──────────────────────────────────────────

/**
 * Undertitan — sfd-175-221 (Spiritforged #175, Rare, Order). Unit.
 * Printed: "When you play me, give your other units +2 [M] this turn.
 *            As I'm revealed from your deck, [Add] [2]."
 * Data: 6 Energy + 1 Order Power, 5 Might.
 *
 * "Your other units" is NOT location-scoped: every other Unit the controller
 * has on the Board (Base and every Battlefield) receives the bonus, including
 * tokens. The bonus is a `untilEndOfTurn` Might modifier (143.2.c) and is
 * removed by the Ending Phase cleanup (317.2.c) — it never survives the turn.
 *
 * The second printed clause is a deck-reveal trigger; the trigger engine has
 * no "revealed from deck" event shape, so it is recorded in `supportNotes`
 * instead of being faked.
 */
export const UNDERTITAN_ENTITY_ID = "Undertitan::Unit";
/** Printed "+2 [M]". */
export const UNDERTITAN_MIGHT_BONUS = 2;
/** Printed "As I'm revealed from your deck, [Add] [2]" (370.1.b.1: the reveal + adding 2 Energy). */
export const UNDERTITAN_REVEALED_ENERGY = 2;
export const UNDERTITAN_REVEAL_HOOK_ID = "undertitan:revealed-from-deck-add-energy";

/**
 * "As I'm revealed from your deck, [Add] [2]." — the reveal throat calls this once per opened reveal
 * with the revealed instance ids. Each revealed Undertitan still in its owner's Main Deck adds 2 Energy
 * to its owner's pool (370.1.b.1, 107.6). Opt-in: a reveal with no Undertitan writes nothing.
 */
const undertitanRevealedHook: RevealedHook = {
  id: UNDERTITAN_REVEAL_HOOK_ID,
  sourceEntityId: UNDERTITAN_ENTITY_ID,
  onRevealed: (state, ownerId, revealedInstanceIds) => {
    const deck = state.players[ownerId].mainDeck;
    for (const instanceId of revealedInstanceIds) {
      const card = deck.find((c) => c.instanceId === instanceId);
      if (card === undefined || card.entityId !== UNDERTITAN_ENTITY_ID || card.ownerId !== ownerId) continue;
      addEnergyEffect(state, ownerId, UNDERTITAN_REVEALED_ENERGY);
    }
  },
};

export const Undertitan: CardDefinition = {
  entityId: UNDERTITAN_ENTITY_ID,
  name: "Undertitan",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "temporary-modifier", "turn-expiration", "reveal"],
  // REKSAI-BATCH — the "As I'm revealed from your deck, [Add] [2]" clause is implemented through the
  // revealed-from-deck hook (reveal-from-deck.ts::registerRevealedHook). The gap note is removed.
  supportNotes: [],
  ruleBasis:
    "sfd-175-221; 'When you play me, give your other units +2 [M] this turn.' — " +
    "rules 383.4.a (when you play me), 158.1 (instructions top to bottom), " +
    "143.2.c (temporary Might modifier), 317.2.c ('this turn' expires in the " +
    "Ending Phase), 055 (as much as possible). 'As I'm revealed from your deck, [Add] [2].' — " +
    "425.1 / 425.3.a (you reveal it from your Main Deck), 107.6 / 166 ([Add] 2 Energy to your pool).",
  // A Unit is not a spell: playing it runs no effect of its own; the printed
  // clause is a Triggered Ability (383.4.a).
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "383.4.a / 158.1 / 143.2.c / 317.2.c — 'give your other units +2 [M] this turn'",
      resolve: (ctx: ResolveContext) => {
        const others = controlledUnits(ctx.state, ctx.item.controllerId).filter(
          (unit) => unit.instanceId !== ctx.item.instanceId,
        );
        if (others.length === 0) {
          ctx.log("Undertitan: no other unit — Might instruction does nothing (055)");
          return;
        }
        for (const unit of others) {
          modifyMight(
            ctx.state,
            unit.instanceId,
            UNDERTITAN_MIGHT_BONUS,
            "untilEndOfTurn",
            ctx.item.entityId,
            ctx.item.instanceId,
          );
        }
        ctx.log(
          `Undertitan: gave ${others.length} other unit(s) +${UNDERTITAN_MIGHT_BONUS} ` +
            `Might this turn (143.2.c/317.2.c)`,
        );
      },
    },
  ],
};

// ─── 2. Darius Executioner ──────────────────────────────────

/**
 * Darius Executioner — ogn-243-298 (Origins #243, Epic, Order; also sfd-*).
 * Printed: "[Legion] — When you play me, ready me.
 *            Other friendly units have +1 [M] here."
 * Data: 6 Energy + 1 Order Power, 6 Might.
 *
 * Two clauses, both on implemented paths:
 *  1. `[Legion]` + the plain "ready me" effect (416.1). Legion is the
 *     "another card played this turn" condition (135.2.e.7.a) read from the
 *     per-turn ledger (legion.ts::legionConditionMet).
 *  2. The static aura is a PERMANENT modifier — no "this turn" wording — so it
 *     is NOT stored on the affected Unit. permanent-modifier.ts derives it from
 *     the Board on every effectiveMight() call, scoped to "other friendly
 *     units HERE": same Base or same Battlefield as Darius, never Darius
 *     itself, never the opposing player's Units. "here" is the source's
 *     location at read time, so moving Darius or the other Unit changes the
 *     affected set with no cleanup step (812.1/812.2).
 */
export const DARIUS_EXECUTIONER_ENTITY_ID = "Darius Executioner::Unit";
/** Printed "+1 [M]". */
export const DARIUS_EXECUTIONER_AURA_AMOUNT = 1;

/**
 * The static aura table for Darius. `otherFriendlyUnitsHere` is the existing
 * closed-vocabulary scope: same location, same controller, "other" excludes the
 * source (permanent-modifier.ts).
 */
export const DARIUS_EXECUTIONER_AURAS = Object.freeze([
  { amount: DARIUS_EXECUTIONER_AURA_AMOUNT, scope: "otherFriendlyUnitsHere" as const },
]);

export const DariusExecutioner: CardDefinition = {
  entityId: DARIUS_EXECUTIONER_ENTITY_ID,
  name: "Darius Executioner",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: [
    "permanent-modifier",
    "continuous-effect",
    "triggered-ability",
    "legion",
    "ready",
  ],
  supportNotes: [],
  ruleBasis:
    "ogn-243-298; 'Other friendly units have +1 [M] here.' — rules 143.2.c " +
    "(Might modifier), 812.1/812.2 (static ability continuously active while " +
    "the permanent is on the Board), 'here' = the source's location; " +
    "'[Legion] — When you play me, ready me.' — 383.4.a (when you play me), " +
    "135.2.e.7.a (Legion reads whether another card was played this turn), " +
    "416.1 (Ready).",
  // A Unit is not a spell: the aura is derived by effectiveMight() and the
  // [Legion] ready is a Triggered Ability.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      snapshotSourceObject: true,
      ruleBasis: "383.4.a / 135.2.e.7.a / 416.1 — '[Legion] — When you play me, ready me.'",
      condition: (state, source) => legionConditionMet(state, source.controllerId, source.instanceId),
      resolve: (ctx: ResolveContext) => {
        const source = resolveBoardSourceUnit(ctx.state, ctx.item.instanceId, ctx.item.triggerSourceObjectKey);
        if (!source) {
          ctx.log("Darius Executioner: source left the Board — ready has no effect (124, 416.1)");
          return;
        }
        const readied = readyUnit(ctx.state, source.instanceId);
        ctx.log(
          readied
            ? "Darius Executioner: [Legion] met — readied (416.1)"
            : "Darius Executioner: [Legion] met — already ready, nothing to do (416.1.b)",
        );
      },
    },
  ],
};

// ─── 3. Peak Guardian ───────────────────────────────────────

/**
 * Peak Guardian — ogn-223-298 (Origins #223, Uncommon, Order). Unit.
 * Printed: "When you play me, buff me. Then, if I am at a battlefield, buff all
 *            other friendly units there."
 * Data: 6 Energy + 1 Order Power, 5 Might.
 *
 * The [Buff] resource is the group-buff primitive here (143.2.c): each affected
 * Unit gets one +1 Might buff — a `whileOnBoard` modifier that does NOT expire
 * at end of turn but is discarded with the object when it leaves the Board, and
 * never stacks ("if it doesn't already have one", buffs.ts::buffUnit).
 *
 * Two branches: entering the Base buffs only Peak Guardian itself (the "if I am
 * at a battlefield" condition is false, 383.2.a.1); entering a Battlefield
 * buffs Peak Guardian plus every OTHER friendly Unit at that same Battlefield —
 * Units elsewhere (Base, the other Battlefield) and enemy Units are untouched.
 */
export const PEAK_GUARDIAN_ENTITY_ID = "Peak Guardian::Unit";

export const PeakGuardian: CardDefinition = {
  entityId: PEAK_GUARDIAN_ENTITY_ID,
  name: "Peak Guardian",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "buff"],
  supportNotes: [],
  ruleBasis:
    "ogn-223-298; 'When you play me, buff me. Then, if I am at a battlefield, " +
    "buff all other friendly units there.' — rules 383.4.a (when you play me), " +
    "158.1 (top to bottom: the self buff happens first), 383.2.a.1 (the " +
    "'if I am at a battlefield' clause is part of the condition), 143.2.c " +
    "(+1 Might buff, no stacking).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      snapshotSourceObject: true,
      ruleBasis: "383.4.a / 383.2.a.1 / 143.2.c — 'buff me. Then, if I am at a battlefield, …'",
      resolve: (ctx: ResolveContext) => {
        const self = resolveBoardSourceUnit(ctx.state, ctx.item.instanceId, ctx.item.triggerSourceObjectKey);
        if (!self) {
          ctx.log("Peak Guardian: source is no longer a Unit on the Board — buff has no object");
          return;
        }
        const selfBuffed = buffUnit(ctx.state, self.instanceId, appliedByItem(ctx.item));
        ctx.log(
          selfBuffed
            ? "Peak Guardian: buffed itself (+1 Might while on board)"
            : "Peak Guardian: already had a buff — no second buff (143.2.c)",
        );
        if (self.zone !== "battlefield" || self.battlefieldIndex === undefined) {
          ctx.log(
            "Peak Guardian: entered the Base — 'if I am at a battlefield' is false, no group buff",
          );
          return;
        }
        const battlefield = ctx.state.battlefields[self.battlefieldIndex];
        const others = (battlefield?.units ?? []).filter(
          (unit) =>
            unit.instanceId !== self.instanceId &&
            isUnitInstance(unit) &&
            !unit.hidden &&
            unit.controllerId === ctx.item.controllerId,
        );
        for (const unit of others) buffUnit(ctx.state, unit.instanceId, appliedByItem(ctx.item));
        ctx.log(
          `Peak Guardian: buffed ${others.length} other friendly unit(s) at battlefield ` +
            `${self.battlefieldIndex} (143.2.c)`,
        );
      },
    },
  ],
};

// ─── Registration entry ─────────────────────────────────────

/** Every entity id this module registers, in registration order. */
export const R78_GLOBAL_BUFF_ENTITY_IDS: readonly string[] = Object.freeze([
  UNDERTITAN_ENTITY_ID,
  DARIUS_EXECUTIONER_ENTITY_ID,
  PEAK_GUARDIAN_ENTITY_ID,
]);

/**
 * Register the Round 78 Global Buff batch.
 *
 * Idempotent: an already-registered entity is left untouched, and the static
 * aura table is rewritten with the same frozen data (registerPermanentMightAura
 * is a `Map.set`). The integrator calls this once; the tests call it
 * explicitly so the module stays side-effect free on import.
 */
export function registerR78GlobalBuffs(): void {
  for (const definition of [Undertitan, DariusExecutioner, PeakGuardian]) {
    if (!hasCardDefinition(definition.entityId)) registerCard(definition);
  }
  registerPermanentMightAura(DARIUS_EXECUTIONER_ENTITY_ID, DARIUS_EXECUTIONER_AURAS);
  registerRevealedHook(undertitanRevealedHook);
}
