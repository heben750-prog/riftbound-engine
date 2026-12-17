/**
 * Prodigal Explorer ("Use only if you've chosen enemy units and/or gear twice this
 * turn with spells or unit abilities.").
 *
 *  - one CHOICE INSTANCE per Chain Item: a spell, or a Unit's activated / triggered
 *    ability, whose chosen targets include at least one enemy Unit or Gear. Choosing
 *    two enemy units with one spell is ONE choice (355.5).
 *  - controller only: the tally belongs to the player who controls the tracking
 *    Legend; the opponent's choices never write to it.
 *  - Gear, Legend and Battlefield abilities do not count as the source; friendly
 *    targets do not count; Rune / Legend / Battlefield targets do not count.
 *  - the choice counts when it is made (355.5), so a spell that is later countered
 *    or fizzles keeps its count.
 *  - Repeat (820.2.a): each additional execution's choice is its own choice instance,
 *    so a paid Repeat whose executions each choose an enemy counts once per execution.
 *    A paid Repeat without `repeatTargets` re-uses the initial targets; that re-use is
 *    still a choice made at play time, so it counts as one more instance.
 *  - Remake (750 / 753): replacing a Chain Item's targets is a new choice; see
 *    `recordRemadeEnemyChoice`.
 *
 * Lazy by design: the counter is written only for a controller whose Legend
 * definition sets `tracksEnemyChoices`. `PlayerState.enemyChoiceTally` is ABSENT
 * otherwise, so games without Ezreal keep their state and semantic hash unchanged.
 */
import { deflectableTargetIds } from "./target-selection.js";
import { getCardDefinition, type TriggerTargetSpec } from "./carddefs.js";
import { findBoardCard } from "./gear.js";
import { turnLedgerFactRead } from "./turn-ledger.js";
import { repeatChoicesOf } from "./repeat.js";
import { hasEffectiveType, isUnitInstance } from "./unit-type.js";
import type { CardInstance, ChainItem, GameState, PlayerId } from "./types.js";

/** "twice this turn" = at least two choice instances (card text, 355.5). */
export const ENEMY_CHOICE_THRESHOLD = 2;

/** Choices the player has made this turn that counted toward the tally. */
export function enemyChoicesThisTurn(state: GameState, playerId: PlayerId): number {
  const tally = state.players[playerId]!.enemyChoiceTally;
  return tally !== undefined && tally.turn === state.turnCount ? tally.count : 0;
}

function tracksEnemyChoices(state: GameState, playerId: PlayerId): boolean {
  // Fixtures / games without a Legend have no legendZone; nothing to track (same guard as deflect.ts).
  const legend = state.players[playerId]!.legendZone;
  return legend !== undefined && getCardDefinition(legend.entityId)?.tracksEnemyChoices === true;
}

/**
 * Same lookup as deck-manipulation.ts#findCardInAnyZone, kept local on purpose: importing
 * deck-manipulation.js pulls actions.js into the triggers.js import cycle (triggers -> this
 * module -> deck-manipulation -> actions -> triggers), which changes module evaluation order.
 */
function findSourceCard(state: GameState, instanceId: string): CardInstance | undefined {
  for (const player of state.players) {
    const found =
      player.base.find((c) => c.instanceId === instanceId) ??
      player.hand.find((c) => c.instanceId === instanceId) ??
      player.trash.find((c) => c.instanceId === instanceId) ??
      player.mainDeck.find((c) => c.instanceId === instanceId);
    if (found !== undefined) return found;
  }
  for (const battlefield of state.battlefields) {
    const found = battlefield.units.find((c) => c.instanceId === instanceId);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Spells and Unit abilities/triggers are the counted sources; Gear/Legend/Battlefield are not. */
function isCountedChoiceSource(state: GameState, item: ChainItem): boolean {
  if (item.itemType === "spell") return true;
  const source = findSourceCard(state, item.instanceId);
  return isUnitInstance(source);
}

/** At least one chosen target is an enemy (not controlled by the item's controller) Unit or Gear on the Board. */
function choosesEnemyUnitOrGear(state: GameState, item: ChainItem, targets: readonly string[]): boolean {
  return targets.some((targetId) => {
    const card = findBoardCard(state, targetId);
    if (card === undefined || card.controllerId === item.controllerId) return false;
    return isUnitInstance(card) || hasEffectiveType(card, "Gear");
  });
}

/** One target set is one choice instance when it holds an enemy Unit or Gear (355.9). */
function recordChoiceSets(state: GameState, item: ChainItem, sets: ReadonlyArray<readonly string[]>, repeatModes?: string[], groups?: readonly TriggerTargetSpec[]): void {
  if (turnLedgerFactRead(state, "enemyUnitChosen")) {
    const spell = item.itemType === "spell" ? getCardDefinition(item.entityId) : undefined;
    const choseEnemy = sets.some((targets, index) => {
      const mode = index === 0 ? item.chosenMode : repeatModes?.[index - 1] ?? item.chosenMode;
      const specs = groups ?? spell?.modes?.find(candidate => candidate.id === mode)?.targets ?? spell?.targets;
      const chosen = specs ? deflectableTargetIds(specs, targets) : targets;
      return chosen.some(id => {
        const target = findBoardCard(state, id);
        return target && !target.hidden && target.controllerId !== item.controllerId && isUnitInstance(target);
      });
    });
    if (choseEnemy) (state.players[item.controllerId].turnLedger ??= {}).enemyUnitChosen = 1;
  }
  if (!tracksEnemyChoices(state, item.controllerId)) return;
  if (!isCountedChoiceSource(state, item)) return;
  const made = sets.filter((targets) => choosesEnemyUnitOrGear(state, item, targets)).length;
  if (made === 0) return;
  state.players[item.controllerId]!.enemyChoiceTally = {
    turn: state.turnCount,
    count: enemyChoicesThisTurn(state, item.controllerId) + made,
  };
}

/**
 * Record every choice instance a Chain Item carries when it is put on the Chain: the
 * initial execution's targets, plus each additional Repeat execution (820.2.a). A
 * no-op unless the controller's Legend tracks enemy choices, so nothing is written for
 * other games.
 */
export function recordEnemyChoice(state: GameState, item: ChainItem, groups?: readonly TriggerTargetSpec[]): void {
  const initial = [item.targetInstanceIds];
  const choices = repeatChoicesOf(item);
  const repeats = item.repeatPaid ? (choices.targets ?? [item.targetInstanceIds]) : [];
  recordChoiceSets(state, item, [...initial, ...repeats], choices.modes, groups);
}

/**
 * 750 / 753: a remake makes NEW choices for a Chain Item that is already on the Chain.
 * The replaced target set is one new choice instance; the original choice stays counted.
 * Call after `item.targetInstanceIds` has been replaced.
 */
export function recordRemadeEnemyChoice(state: GameState, item: ChainItem): void {
  recordEnemyChoice(state, item);
}
