/**
 * AKALI-3 — Tomb-Raider Barbara (Unit, ven-037-166; entity "Tomb Raider Barbara::Unit").
 *
 * Printed text (cards-20261031.json, ven-037-166, verbatim):
 *   "When you play me, if you control 7 or more runes, choose an enemy gear. If it's [Empowered],
 *    disempower it. Otherwise, kill it."
 * Cost 4 Energy, no Power, Might 4 (effective ven-037-166 attributes).
 *
 * Rule basis (core-20261009):
 *   383.4.a.2 / 383.2.a.1 — "When you play me": the `played` event for this source; the
 *     "if you control 7 or more runes" clause is an intervening condition of the TRIGGER (383.2.a.1),
 *     read from `condition` (live Rune Board count, `PlayerState.runeBoard`, the Master Yi precedent).
 *   403.2 / 403.4 — "choose an enemy gear": a Board Gear controlled by the opponent (`cardTypes: ["Gear"]`
 *     widens the pool beyond Units, 355.9). No legal Gear → removed from the Chain, nothing happens.
 *   359.3.e.5 / 403.2 — at resolution the chosen Gear must still be on the Board and still an enemy
 *     Gear; otherwise the instruction is Ignored (never redirected).
 *   443.1.a / 442.1.a.1 — "If it's [Empowered], disempower it": the Gear's Empowered status is removed
 *     (`disempowerSource`); the Gear is NOT killed. A Gear that is not Empowered is unaffected by
 *     Disempower, so the "Otherwise" arm is the non-Empowered branch.
 *   148.1.a.4 / 428.2 — "Otherwise, kill it": the Gear is moved to Trash through the single Gear kill
 *     path (`killGear`, the Lost to the Sands precedent). Its trash-destination / death events are
 *     raised by that path (370 / 383.2.c), not re-implemented here.
 *
 * The "If it's [Empowered]" test is read LIVE at resolution from the Gear itself (not from the target
 * spec), so a Gear Empowered between choice and resolution takes the Disempower branch.
 */
import type { CardDefinition, ResolveContext, TriggerTargetSpec, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { disempowerSource } from "./empower.js";
import { findBoardCard, killGear } from "./gear.js";
import type { GameState, PlayerId } from "./types.js";

export const TOMB_RAIDER_BARBARA_ENTITY_ID = "Tomb Raider Barbara::Unit";

/** "if you control 7 or more runes" — the printed threshold (Rune Board count, 431.1). */
export const TOMB_RAIDER_BARBARA_RUNE_THRESHOLD = 7;

/** 131.3.b / 204.1.a / 357.1: no printed Power section means no Power payment. */
const TOMB_RAIDER_BARBARA_COST = { energy: 4, powerAmount: 0, powerDomain: "Calm" } as const;

/**
 * "you control 7 or more runes": the controller's Rune Board (`PlayerState.runeBoard`, channeled runes
 * on the board, the same count Master Yi's rune gate reads — permanent-modifier.ts / static-derive.ts).
 * Runes are counted whether or not they are exhausted, exactly as that existing definition does.
 */
export function tombRaiderBarbaraHasEnoughRunes(state: GameState, controllerId: PlayerId): boolean {
  return state.players[controllerId].runeBoard.length >= TOMB_RAIDER_BARBARA_RUNE_THRESHOLD;
}

/**
 * "choose an enemy gear" (355.9): a Gear on the Board (Base, Battlefield, or Deploy Gear container,
 * 830.1.b.3) controlled by an opponent of the trigger's controller. Hidden cards are never candidates.
 */
export const ENEMY_GEAR_TARGET: TriggerTargetSpec = {
  description: "an enemy gear",
  countMin: 1,
  countMax: 1,
  cardTypes: ["Gear"],
  isValid: (state: GameState, instanceId: string, _chosen: string[], controllerId: PlayerId) => {
    const gear = findBoardCard(state, instanceId);
    return (
      gear !== undefined &&
      gear.cardType === "Gear" &&
      gear.hidden !== true &&
      gear.controllerId !== controllerId
    );
  },
};

const playedTriggerAbility: TriggeredAbilityDefinition = {
  when: "played",
  ruleBasis:
    "core-20261009: Tomb-Raider Barbara — 'When you play me, if you control 7 or more runes, choose an enemy " +
    "gear. If it's [Empowered], disempower it. Otherwise, kill it.' — 383.4.a.2 / 383.2.a.1 (intervening " +
    "condition), 403.2 / 403.4 (choose an enemy gear), 355.9 (Gear target pool), 443.1.a / 442.1.a.1 " +
    "(Disempower), 148.1.a.4 / 428.2 (Kill).",
  condition: (state: GameState, source) => tombRaiderBarbaraHasEnoughRunes(state, source.controllerId),
  targets: [ENEMY_GEAR_TARGET],
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    if (targetId === undefined) {
      ctx.log("Tomb-Raider Barbara: no gear chosen — nothing happens (403.4)");
      return;
    }
    const gear = findBoardCard(ctx.state, targetId);
    if (gear === undefined || gear.cardType !== "Gear" || gear.controllerId === ctx.item.controllerId) {
      ctx.log(`Tomb-Raider Barbara: ${targetId} is no longer an enemy gear on the Board — Ignored (359.3.e.5)`);
      return;
    }
    // "If it's [Empowered], disempower it." — read live from the Gear (443.1.a).
    if (gear.empowered === true) {
      disempowerSource(ctx.state, gear.instanceId);
      ctx.log(`Tomb-Raider Barbara: ${gear.instanceId} is Empowered — disempowered, not killed (443.1.a)`);
      return;
    }
    // "Otherwise, kill it." (428.2 / 148.1.a.4)
    killGear(ctx.state, gear, "effect-kill");
    ctx.log(`Tomb-Raider Barbara: ${gear.instanceId} is not Empowered — killed (428.2)`);
  },
};

export const TombRaiderBarbara: CardDefinition = {
  entityId: TOMB_RAIDER_BARBARA_ENTITY_ID,
  name: "Tomb-Raider Barbara",
  cardType: "Unit",
  cost: TOMB_RAIDER_BARBARA_COST,
  targets: [],
  requires: ["triggered-ability", "targeting", "empowered", "kill"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ven-037-166; 131.3.b / 204.1.a / 357.1 (4 Energy, no Power); " +
    "'When you play me, if you control 7 or more runes, choose an enemy gear. " +
    "If it's [Empowered], disempower it. Otherwise, kill it.' — 383.4.a.2 / 383.2.a.1, 403.2 / 403.4, 355.9, " +
    "359.3.e.5, 443.1.a / 442.1.a.1, 148.1.a.4 / 428.2.",
  resolve: () => {},
  triggeredAbilities: [playedTriggerAbility],
};

let registered = false;

/** Register Tomb-Raider Barbara (default registry). Idempotent. */
export function registerTombRaiderBarbara(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(TombRaiderBarbara.entityId)) registerCard(TombRaiderBarbara);
}
