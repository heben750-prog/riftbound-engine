import { findBoardCard } from "./gear.js";
import type { CardInstance, GameState } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

export { swapUnitLocations } from "./effects.js";

type UnitLocation = Readonly<Pick<CardInstance, "zone" | "hidden" | "controllerId"> & { cardType: "Unit" }>;

export function findUnit(state: GameState, instanceId: string): UnitLocation | undefined {
  const card = findBoardCard(state, instanceId);
  if (!card || !isUnitInstance(card)) return undefined;
  return { cardType: "Unit", zone: card.zone, hidden: card.hidden, controllerId: card.controllerId };
}
