import { completedMovesThisTurn, getCardDefinition } from "./carddefs.js";
import { effectiveMight, isCombatParticipant } from "./effects.js";
import { boardUnitsOrGears } from "./gear.js";
import type { CardInstance, ChainItem, GameState } from "./types.js";

export type ProtectionSpec = {
  whileEmpowered?: true;
  minXp?: number;
  minRunes?: number;
  minMovesThisTurn?: number;
  outsideCombat?: true;
} & ({ operation: "enemyChoice"; weakerFriendliesHere?: true } |
  { operation: "damage" | "enemyEffectDamage" | "counter"; weakerFriendliesHere?: never });

function active(state: GameState, source: CardInstance, spec: ProtectionSpec): boolean {
  const player = state.players[source.controllerId];
  if (spec.whileEmpowered && !source.empowered) return false;
  if (spec.minXp !== undefined && player.xp < spec.minXp) return false;
  if (spec.minRunes !== undefined && player.runeBoard.length < spec.minRunes) return false;
  if (spec.minMovesThisTurn !== undefined && completedMovesThisTurn(state, source) < spec.minMovesThisTurn) return false;
  if (spec.outsideCombat && isCombatParticipant(state, source)) return false;
  return true;
}

function protections(source: CardInstance): readonly ProtectionSpec[] {
  return getCardDefinition(source.copiedRulesEntityId ?? source.entityId)?.protections ?? [];
}

export function protectionSource(state: GameState, subject: CardInstance, operation: Exclude<ProtectionSpec["operation"], "counter">): CardInstance | undefined {
  if (subject.hidden || (subject.zone !== "base" && subject.zone !== "battlefield")) return undefined;
  if (protections(subject).some(spec => spec.operation === operation && !spec.weakerFriendliesHere && active(state, subject, spec))) return subject;
  if (operation !== "enemyChoice") return undefined;
  return boardUnitsOrGears(state, subject.controllerId).find(source => source.instanceId !== subject.instanceId &&
    source.zone === subject.zone && source.battlefieldIndex === subject.battlefieldIndex && protections(source).some(spec =>
      spec.operation === operation && spec.weakerFriendliesHere && active(state, source, spec) &&
      effectiveMight(state, subject) < effectiveMight(state, source)));
}

export function protectedFromCounter(state: GameState, item: ChainItem): boolean {
  if (getCardDefinition(item.entityId)?.uncounterable) return true;
  return boardUnitsOrGears(state, item.controllerId).some(source => protections(source).some(spec =>
    spec.operation === "counter" && active(state, source, spec)));
}
