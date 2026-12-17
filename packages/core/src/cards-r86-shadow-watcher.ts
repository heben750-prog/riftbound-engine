// packages/core/src/cards-r86-shadow-watcher.ts
// R86 — Shadow Watcher (unl-037-219). Unit, 4 Energy (Calm), 1 Power, Might 5.
//   "If a friendly unit died during your Beginning Phase this turn, I enter ready."
// The entry-state replacement reads `PlayerState.unitDiedInBeginningPhaseThisTurn`,
// which the kill path sets and end-of-turn cleanup clears (see effects.ts / turn.ts).
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";

export const SHADOW_WATCHER_ENTITY_ID = "Shadow Watcher::Unit";

/**
 * 143.4 (entry-state replacement), 383.2.c / 428 (the death is recorded when
 * it happens, not re-derived later), 315.2 (Beginning Phase).
 */
export const ShadowWatcher: CardDefinition = {
  entityId: SHADOW_WATCHER_ENTITY_ID,
  name: "Shadow Watcher",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Calm" },
  entersReadyIf: "friendly-unit-died-in-beginning-phase",
  targets: [],
  requires: ["conditional"],
  supportNotes: [],
  ruleBasis:
    "unl-037-219; 'If a friendly unit died during your Beginning Phase this " +
    "turn, I enter ready.' — 143.4 (entry-state replacement), " +
    "battlefield-control.ts::entersReadyConditionMet ('friendly-unit-died-in-beginning-phase').",
  resolve: () => {},
};

/** Idempotent global registration (definitions). */
export function registerR86ShadowWatcherGlobalDefinitions(): void {
  if (hasCardDefinition(ShadowWatcher.entityId)) return;
  registerCard(ShadowWatcher);
}
