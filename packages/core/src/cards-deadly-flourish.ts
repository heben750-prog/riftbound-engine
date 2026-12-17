/**
 * Deadly Flourish — unl-073-219 (Unleashed #073, Uncommon, Mind). Spell.
 * Printed (official-gallery-20261031, accessibilityText):
 *   "Deal 3 to an enemy unit. When it dies this turn, play a Gold gear token exhausted.
 *    (It has "[Reaction][>] Kill this, [T]: [Add] [A]." )"
 * Data: 4 Energy, no Power, domains ["Mind"]. The parenthesised reminder describes the Gold
 * token's own ability (the token body, 187.5) and is not an ability of this Spell.
 *
 * Two printed instructions in order (158.1):
 *   1. Deal 3 to the targeted enemy unit (142/417). The death watch is created BEFORE the damage,
 *      so a Unit killed by that damage in Cleanup (323.4) is still observed.
 *   2. "When it dies this turn": a this-turn delayed trigger (death-watch.ts). It is not an
 *      immediate effect; when the watched Board object dies, its trigger plays one Gold token
 *      exhausted for the caster (187.5, 440.2).
 *
 * Target: an enemy unit on the Board (355.9). Re-checked at resolution (359.3.e.5): a target that
 * is no longer an enemy Board unit is mistargeted, the damage is ignored and no watch is made.
 */
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { dealDamage, findUnit } from "./effects.js";
import { addDeathWatch } from "./death-watch.js";
import { currentBoardEntry } from "./board-entry.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

export const DEADLY_FLOURISH_ENTITY_ID = "Deadly Flourish::Spell";

/** A Unit physically on the Board (Base or Battlefield; 355.9.a.1). */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (!unit || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

/** "an enemy unit" — a Board Unit controlled by another player (182: control, not ownership). */
const enemyBoardUnit: TargetSpec = {
  description: "an enemy unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId: PlayerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId !== controllerId;
  },
};

export const DeadlyFlourish: CardDefinition = {
  entityId: DEADLY_FLOURISH_ENTITY_ID,
  name: "Deadly Flourish",
  cardType: "Spell",
  timing: ["action"],
  // Printed cost: 4 Energy, no Power symbol (unl-073-219 energy_value 4, power_value none).
  cost: { energy: 4, powerAmount: 0, powerDomain: "Mind" },
  targets: [enemyBoardUnit],
  requires: ["targeting", "damage", "token-create", "showdown-timing"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-073-219; 'Deal 3 to an enemy unit. When it dies this turn, play a Gold gear " +
    "token exhausted.' — 159.2.a (Action timing, as Lacerate), 355.9 (targeting), 158.1 (instructions " +
    "in printed order), 142/417 (Deal 3 to a unit), 323.4 (lethal damage killed in Cleanup), 359.3.e.5 " +
    "(mistarget at resolution), 391.2 / 359.3.f.3.a (the 'this turn' delayed trigger on the Board object " +
    "it names), 317.2.c (watch expires at Ending Phase), 187.5 / 440.2 (Gold gear token, exhausted entry, " +
    "created at the caster's Base).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : boardUnit(state, targetId);
    if (targetId === undefined || unit === undefined || unit.controllerId === item.controllerId) {
      ctx.log("Deadly Flourish: target mistargeted — damage and death watch ignored (359.3.e.5)");
      return;
    }
    // "When it dies this turn": the watch names this Board object and is created before the damage.
    const watch = addDeathWatch(state, {
      targetInstanceId: targetId,
      targetBoardEntrySeq: currentBoardEntry(state, unit),
      sourceEntityId: item.entityId,
      sourceInstanceId: item.instanceId,
      controller: item.controllerId,
    });
    if (watch === undefined) {
      ctx.log("Deadly Flourish: Ending Step has begun — delayed trigger not generated (359.3.e.16)");
    }
    dealDamage(state, {
      sourceObjectId: `${item.instanceId}#spell`,
      sourceType: "spell",
      responsiblePlayerId: item.controllerId,
      targetUnitId: targetId,
      baseAmount: 3,
      damageProperties: {},
      originatingEffectId: item.entityId,
    });
    ctx.log(
      `Deadly Flourish: dealt 3 to ${targetId} (damage now ${findUnit(state, targetId)?.damage ?? 0}); ` +
        `death watch ${watch !== undefined ? "armed" : "not armed"} for this turn (391.2)`,
    );
  },
};

/** Idempotent registration. Never performed on import; the production call lives in index.ts. */
export function registerDeadlyFlourish(): void {
  if (!hasCardDefinition(DEADLY_FLOURISH_ENTITY_ID)) registerCard(DeadlyFlourish);
}
