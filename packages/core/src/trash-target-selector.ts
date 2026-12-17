import type { TargetSpec, TriggerTargetSpec } from "./carddefs.js";
import { mainDeckCardPool, type CardPoolConfig, type MainDeckCardType } from "./main-deck-card-pool.js";
import { UnsupportedRule } from "./effects.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";

export type TrashCardType = MainDeckCardType;

export interface OwnTrashSelectorConfig {
  /** Printed prompt, e.g. "a Bird, Cat, Dog, or Poro from your trash". */
  description: string;
  /** Printed card-type restriction ("a Unit card"). */
  cardTypes?: readonly TrashCardType[];
  /** Printed tag/subtype restriction; a card qualifies if it has ANY listed tag. */
  tags?: readonly string[];
  count?: { min: number; max: number };
}

export interface TrashSelectorConfig extends CardPoolConfig {
  scope: "friendly" | "any";
  description?: string;
}

export interface TrashSelector {
  /** Spell-side spec (declarative banish / returnToHand `target`). */
  spell: TargetSpec;
  /** Trigger-side spec (`triggeredAbilities[].targets`). */
  trigger: TriggerTargetSpec;
  candidates: (state: GameState, controllerId: PlayerId) => CardInstance[];
  remainingChosenIds: (state: GameState, controllerId: PlayerId, chosen: readonly string[]) => string[];
}

export type OwnTrashSelector = TrashSelector;

const RULE = "355.10.a/108.2";

export function trashSelector(config: TrashSelectorConfig): TrashSelector {
  const { scope } = config;
  if (scope !== "any" && scope !== "friendly") throw new UnsupportedRule(RULE, "trash scope must be friendly or any");
  const zone = scope === "any" ? "allTrashes" : "trash";
  const { description = scope === "any" ? "cards from trashes" : "cards from your trash" } = config;
  if (typeof description !== "string" || description.trim() === "") {
    throw new UnsupportedRule(RULE, "empty trash selector description");
  }
  const { types, countMin, countMax, qualifies } = mainDeckCardPool("trash", config);
  const players = (state: GameState, controllerId: PlayerId) => scope === "any" ? state.players : [state.players[controllerId]];
  const isValid = (state: GameState, instanceId: string, _chosen: string[], controllerId: PlayerId) =>
    players(state, controllerId).some(player => player.trash.some(card => card.instanceId === instanceId && qualifies(card)));
  const candidates = (state: GameState, controllerId: PlayerId): CardInstance[] =>
    players(state, controllerId).flatMap(player => player.trash.filter(qualifies));

  const spec = { description, countMin, countMax, isValid, ...(types && { cardTypes: types }) };
  return {
    spell: { ...spec, sourceZones: [zone] },
    trigger: { ...spec, sourceZones: [zone] },
    candidates,
    remainingChosenIds: (state, controllerId, chosen) => chosen.filter(id => isValid(state, id, [], controllerId)),
  };
}

export function ownTrashSelector({ count, ...config }: OwnTrashSelectorConfig): OwnTrashSelector {
  return trashSelector({ ...config, scope: "friendly", countMin: count?.min, countMax: count?.max });
}
