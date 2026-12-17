import { queueDelayedEffect } from "./trigger-event-buffer.js";
import type { CardInstance, GameState, NextPlayEffect, NextPlayEntitlement, PlayerId } from "./types.js";

export function grantNextPlayThisTurn(state: GameState, player: PlayerId, source: NextPlayEntitlement["source"], effect: NextPlayEffect): void {
  (state.players[player].nextCardDiscounts ??= []).push({
    source: { entityId: source.entityId, instanceId: source.instanceId },
    duration: "untilEndOfTurn", turnNumber: state.turnCount, effect: { ...effect },
  });
}

function matchingEntitlements(state: GameState, player: PlayerId, scope: string | undefined): NextPlayEntitlement[] {
  return state.players[player]?.nextCardDiscounts?.filter((credit): credit is NextPlayEntitlement =>
    "effect" in credit && credit.turnNumber === state.turnCount && credit.effect.scope === scope) ?? [];
}

export function nextPlayEffects<Scope extends NextPlayEffect["scope"]>(state: GameState, player: PlayerId, scope: Scope) {
  return matchingEntitlements(state, player, scope).map(credit => credit.effect)
    .filter((effect): effect is Extract<NextPlayEffect, { scope: Scope }> => effect.scope === scope);
}

export function finalizeNextPlay(state: GameState, player: PlayerId, instanceId: string, scope: string | undefined, unit?: CardInstance): void {
  const matches = matchingEntitlements(state, player, scope);
  if (!matches.length) return;
  const owner = state.players[player];
  const remaining = owner.nextCardDiscounts!.filter(credit => !("effect" in credit && matches.includes(credit)));
  if (remaining.length) owner.nextCardDiscounts = remaining;
  else delete owner.nextCardDiscounts;
  for (const { source, effect } of matches) {
    if (effect.scope === "Unit" && effect.onPlay && unit && !unit.hidden && (unit.zone === "base" || unit.zone === "battlefield")) {
      queueDelayedEffect(state, { kind: effect.onPlay, when: "onPlay", controller: player, sourceSpell: source,
        targetInstanceId: instanceId, targetBoardObjectKey: unit.boardObjectKey ??= `play-${state.chainItemIdCounter}-${instanceId}`,
        scheduledTurn: state.turnCount, createdSeq: state.chainItemIdCounter });
    } else if (effect.scope === "Spell" && effect.bonusDamage) {
      const item = state.chain.findLast(entry => entry.itemType === "spell" && entry.instanceId === instanceId && entry.controllerId === player);
      if (item) item.spellBonusDamage = (item.spellBonusDamage ?? 0) + effect.bonusDamage;
    }
  }
}
