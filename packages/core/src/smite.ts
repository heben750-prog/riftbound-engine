/**
 * Smite — unl-007-219 (Unleashed #007, Common, Fury). Spell.
 *
 * Printed: "[Action] (Play on your turn or in showdowns.) Deal 3 to a unit at
 * a battlefield. If it would die this turn, banish it instead."
 * Data: 2 Energy, 1 Fury Power, domains ["Fury"].
 *
 * Two printed instructions, executed top to bottom (158.1):
 *   1. Deal 3 to a unit at a battlefield (355.9 targeting; 418.6.a/b damage
 *      source and responsibility; 143.2.b damage is marked on the Unit; 323.4
 *      the trailing Cleanup turns lethal damage into a Kill).
 *   2. "If it would die THIS TURN, banish it instead" — a **Replacement
 *      Effect** (369–370) that applies to a future Kill event on that Unit,
 *      not just to the 3 damage dealt right now. It therefore has to be
 *      recorded as state that outlives the spell: {@link CardInstance
 *      .banishOnDeathTurn}.
 *
 * Why the marker is written BEFORE the damage
 * -------------------------------------------
 * 3 damage can itself be lethal. If the marker were written after
 * `dealDamage`, any Cleanup ordering that killed the Unit in between would see
 * an unmarked Unit and send it to Trash — the exact opposite of the printed
 * text. Writing the marker first makes "would die this turn" true for every
 * death that happens after this instruction, including the one this very
 * instruction causes.
 *
 * Marker lifetime
 * ---------------
 * - written: `state.turnCount` at resolution (the "this turn" reference).
 * - cleared: whenever the card leaves the Board (`effects.ts::moveCardToZone`
 *   reset) or the turn's "this turn" effects expire (`effects.ts::expireOn`,
 *   317.2.c). `delete` is used in both places: a field set to `undefined`
 *   would still serialize as a key and change the semantic hash of states
 *   that never played Smite.
 * - the replacement itself clears it too, so a banished card that somehow
 *   returns to the Board in the same turn does not carry a stale mark.
 *
 * Single marker, deliberately
 * ---------------------------
 * Two Smites on the same Unit in the same turn both write the same
 * `turnCount`, so the second write is a no-op: the field is a SCALAR, not a
 * list. That is sound for this card — the replacement is "would die this turn
 * → banish", and the set of applicable effects is the same whether one or two
 * copies were cast ("banish it instead" twice is still one banishment).
 * Consequence: the two copies produce ONE candidate, so no 372 choice is
 * opened between them. A card whose per-copy count mattered would need a list
 * of (turnCount, sourceInstanceId) pairs instead; nothing in this slice does.
 *
 * Coexistence with other death replacements (372)
 * -----------------------------------------------
 * Smite does not claim priority. If the target also has Guardian Angel /
 * Soraka applicable, the dispatcher sees two candidates and PAUSES for the
 * controller's order (`pendingReplacementChoice`) rather than silently picking
 * one — see test ⑨.
 *
 * Registration entry: `registerSmite()`. The module deliberately does NOT
 * register on import, matching the other card batches; `index.ts` calls it.
 */
import { isUnitInstance } from "./unit-type.js";
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { CardInstance, GameState } from "./types.js";
import { dealDamage } from "./effects.js";
import { moveCardToZone } from "./effects.js";
import { registerReplacementEffect, type KillEvent } from "./replacement.js";

export const SMITE_ENTITY_ID = "Smite::Spell";
export const SMITE_BANISH_REPLACEMENT_ID = "smite:banish-instead-of-death";

/** Damage the spell deals (printed "Deal 3"). */
const SMITE_DAMAGE = 3;

// ─── Board lookups ──────────────────────────────────────────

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

/** "a unit at a battlefield" — either player's (355.9). Never a Base Unit. */
function unitAtBattlefield(state: GameState, instanceId: string): CardInstance | undefined {
  const card = boardCard(state, instanceId);
  if (card === undefined || !isUnitInstance(card)) return undefined;
  if (card.zone !== "battlefield" || card.battlefieldIndex === undefined) return undefined;
  return card;
}

const anyUnitAtBattlefield: TargetSpec = {
  description: "a unit at a battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => unitAtBattlefield(state, instanceId) !== undefined,
};

// ─── Card definition ────────────────────────────────────────

export const Smite: CardDefinition = {
  entityId: SMITE_ENTITY_ID,
  name: "Smite",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 2, powerAmount: 1, powerDomain: "Fury" },
  targets: [anyUnitAtBattlefield],
  requires: [
    "targeting",
    "damage",
    "deal-action",
    "action-timing",
    "showdown-timing",
    "banish",
    "replacement-effect",
  ],
  supportNotes: [],
  ruleBasis:
    "unl-007-219; '[Action] Deal 3 to a unit at a battlefield. If it would " +
    "die this turn, banish it instead.'; rules 159.2.a (Action timing), " +
    "355.9 (targeting a unit at a battlefield), 359.3.e.5 (mistarget at " +
    "resolution), 418.6.a/418.6.b (spell is the damage source, controller " +
    "responsible), 143.2.b (damage marked on the Unit), 323.4 (Cleanup " +
    "turns lethal damage into a Kill), 369/370 (Replacement Effects), " +
    "383.2.c.3.a (replaced event suppresses the leave-the-board triggers), " +
    "428.1/108.6.a (Banishment), 317.2.c ('this turn' expires in the " +
    "Ending Phase)",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : unitAtBattlefield(ctx.state, targetId);
    if (targetId === undefined || unit === undefined) {
      // 359.3.e.5: the target left the Battlefield before resolution — the
      // instruction does nothing (and no marker is written for it).
      ctx.log("Smite: target mistargeted — damage instruction ignored (359.3.e.5)");
      return;
    }

    // "If it would die this turn, banish it instead": record the turn FIRST so
    // the lethal-looking 3 damage below is already covered (see file header).
    // Re-writing the same value on a second Smite is intentional (scalar fold).
    unit.banishOnDeathTurn = ctx.state.turnCount;
    ctx.state.resolutionTraces.push(
      `smite:mark-banish-on-death:${unit.instanceId}:turn=${ctx.state.turnCount}`,
    );

    dealDamage(ctx.state, {
      sourceObjectId: ctx.item.entityId,
      sourceType: "spell",
      responsiblePlayerId: ctx.item.controllerId,
      targetUnitId: targetId,
      baseAmount: SMITE_DAMAGE,
      damageProperties: {},
      originatingEffectId: ctx.item.entityId,
    });
    const after = unitAtBattlefield(ctx.state, targetId);
    ctx.log(
      `Smite: deal ${SMITE_DAMAGE} to ${targetId} ` +
        `(damage now ${after?.damage ?? 0}; lethal deaths this turn are banished instead)`,
    );
  },
};

// ─── Replacement effect (369–370) ───────────────────────────

/**
 * 370.1: applies iff the Kill is happening to a Unit whose
 * `banishOnDeathTurn` is the CURRENT turn. Both halves matter:
 *   - the marker alone would keep applying after the turn ends;
 *   - the turn alone would apply to every Unit on the Board.
 * Read-only (the dispatcher calls it before deciding), and the comparison is
 * against `state.turnCount`, never a captured value.
 */
function smiteApplies(state: GameState, event: KillEvent): boolean {
  // The `typeof` guard is load-bearing: a partially-built state (tests and
  // tooling construct GameState literals) may leave `turnCount` undefined, and
  // `undefined === undefined` would otherwise make every unmarked Unit in such
  // a state look marked. An absent marker never applies (370.1).
  const mark = event.card.banishOnDeathTurn;
  return typeof mark === "number" && mark === state.turnCount;
}

/**
 * 370.1.a.1: the Kill does not happen — the Unit goes to its owner's
 * Banishment instead (428.1 / 108.6.a). This is NOT a death:
 *   - no `DeathRecord` is written, so [Deathknell] and "when a unit dies"
 *     abilities do not trigger (383.2.c.3.a);
 *   - `moveCardToZone` still detaches attached Gear (436.4.b) and performs the
 *     124.1 new-object reset, then appends a `BanishRecord` for
 *     "when this is banished" abilities.
 */
function registerSmiteReplacement(): void {
  registerReplacementEffect({
    id: SMITE_BANISH_REPLACEMENT_ID,
    sourceEntityId: SMITE_ENTITY_ID,
    appliesTo: (state, event) =>
      event.kind === "kill" && smiteApplies(state, event as KillEvent),
    replace: (state, event, _sourceKey) => {
      // The dispatcher only hands `replace()` the kind its `appliesTo()`
      // accepted; narrow explicitly for the union type.
      if (event.kind !== "kill") return;
      const dying = event.card;
      // Sanity: the marker must still be live at the moment of the Kill.
      // A mismatch means the state moved under us — fail loud rather than
      // silently sending the Unit to Trash (370.1.a.1 would be violated).
      if (!smiteApplies(state, event)) {
        throw new Error(
          `smite replacement: marker ${String(dying.banishOnDeathTurn)} is not the current turn ` +
            `${state.turnCount} for ${dying.instanceId}`,
        );
      }
      state.resolutionTraces.push(
        `death-replaced:${SMITE_ENTITY_ID}@${dying.instanceId}:banish-instead (${event.cause})`,
      );
      // 428.1: any card may be banished from any zone; here the origin is the
      // Board, so 436.4.b detach runs inside the move. The audit tag names
      // this caller for banish-record consumers.
      moveCardToZone(state, dying, "banishment", { banishSource: SMITE_ENTITY_ID });
      // The mark belongs to the Unit's Board incarnation for this turn. Once
      // banished it is a new Non-Board object (124.1) — drop the field with
      // `delete` so no stale key survives into the semantic hash.
      delete dying.banishOnDeathTurn;
      state.resolutionTraces.push(`smite:banish:${dying.instanceId}`);
    },
  });
}

// ─── Registration ───────────────────────────────────────────

/**
 * Register Smite's definition and its Replacement Effect. Idempotent: the card
 * registry skips a present definition and the replacement registry ignores a
 * second registration of the same id.
 */
export function registerSmite(): void {
  if (!hasCardDefinition(Smite.entityId)) registerCard(Smite);
  registerSmiteReplacement();
}
