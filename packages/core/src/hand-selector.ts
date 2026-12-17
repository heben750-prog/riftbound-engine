import { UnsupportedRule } from "./effects.js";
import { mainDeckCardPool, type CardPoolConfig } from "./main-deck-card-pool.js";
import type { GameState, PlayerId } from "./types.js";

export function handSelector(config: CardPoolConfig) {
  for (const key of Object.keys(config)) {
    if (!["countMin", "countMax", "cardTypes", "tags"].includes(key)) {
      throw new UnsupportedRule("108.7", `unknown hand selector key ${key}`);
    }
  }
  const { countMin, countMax, qualifies } = mainDeckCardPool("hand", config);
  const candidates = (state: GameState, controllerId: PlayerId) => state.players[controllerId].hand
    .filter(card => card.ownerId === controllerId && qualifies(card)).map(card => card.instanceId).sort();
  function select(state: GameState, controllerId: PlayerId, ids: readonly string[] | undefined) {
    if (!Array.isArray(ids) || ids.length < countMin || ids.length > countMax || new Set(ids).size !== ids.length) return undefined;
    const pool = new Set(candidates(state, controllerId));
    return [...ids].every(id => pool.has(id)) ? [...ids] : undefined;
  }
  return { countMin, countMax, candidates, select };
}
