/**
 * ORIANNA-1B — Unit type predicate and Layer 2 base Might (pure, no imports).
 *
 * A non-Unit Game Object may gain the Unit card type while it is on the Board
 * while retaining its printed type. Grants, revocation and board exits update
 * `CardInstance.gainedTypes`. Live type queries use `hasEffectiveType`.
 *
 * Rules:
 *  - 141 / 148.2: a Unit is a Unit by its card type; a Gear is not a Unit unless
 *    an effect makes it one (the ORIANNA-1B primitive, duration owned by the caller).
 *  - 143.5.a: a Unit cannot be Attached, so a Gear that has become a Unit is not
 *    attached to anything (attach is a no-op); it CAN be the bearer (it is a Unit).
 *  - 143.5.b: a non-Unit Attached object that becomes a Unit detaches as it becomes one.
 *  - 143.2.a / 479.2.a: a Unit without a printed Might (a Gear granted Unit) takes
 *    its Energy Cost as base Might. This is a trait, read at Layer 2, not stored.
 *
 * This module must stay import-free: effects.ts, layers.ts, mighty.ts, combat.ts,
 * cleanup.ts, damage-order.ts and gear.ts all import it, so any import here would
 * create a cycle through the engine.
 */

/** The only card type a non-Unit can be granted (ORIANNA-1B slice). */
export type GrantedCardType = "Unit";

/** Structural subset of CardInstance read by the predicates below. */
export interface UnitTypeView {
  entityId?: string;
  cardType: string;
  gainedTypes?: GrantedCardType[];
  electedTag?: string;
  grantedAbilities?: import("./types.js").TokenGrantedAbility[];
  unitTypeSources?: string[];
  boardObjectKey?: string;
  lastDamagedTurn?: number;
  turnEventListeners?: readonly unknown[];
  might?: number | null;
  energy?: number | null;
}

/**
 * Tests both printed membership and the active Board grant.
 */
export function hasEffectiveType(inst: UnitTypeView, type: string): boolean {
  return inst.cardType === type || (type === "Gear" && inst.entityId === "Patched Porobot::Unit") ||
    (type === "Unit" && inst.gainedTypes?.includes(type) === true);
}

export function isUnitInstance(inst: UnitTypeView | undefined): boolean {
  return inst !== undefined && hasEffectiveType(inst, "Unit");
}

export function isFaceUpGear<Card extends UnitTypeView & { hidden: boolean }>(card: Card | undefined): card is Card & { hidden: false } {
  return card !== undefined && !card.hidden && hasEffectiveType(card, "Gear");
}

export function isFaceUpUnit(card: UnitTypeView & { hidden?: boolean }): boolean {
  return !card.hidden && isUnitInstance(card);
}

/**
 * Layer 2 base Might (479.2.a) of a Unit instance before any Layer 4 arithmetic.
 *  - A printed Unit keeps its printed Might (`might`), exactly as before.
 *  - A non-Unit granted Unit with no printed Might uses its Energy Cost (ORIANNA-1B).
 *  - Anything else has no base Might (0).
 */
export function unitBaseMight(inst: UnitTypeView): number {
  if (inst.might !== null && inst.might !== undefined) return inst.might;
  if (inst.cardType !== "Unit" && isUnitInstance(inst)) return inst.energy ?? 0;
  return 0;
}

export function hasLessMight(candidate: number, reference: number): boolean {
  return candidate < reference;
}

export function clearBoardTypeState(card: UnitTypeView): void {
  if (card.grantedAbilities?.some(grant => grant.timing === "died")) {
    card.grantedAbilities = card.grantedAbilities.filter(grant => grant.timing !== "died");
    if (!card.grantedAbilities.length) delete card.grantedAbilities;
  }
  delete card.electedTag;
  delete card.gainedTypes;
  delete card.unitTypeSources;
  delete card.boardObjectKey;
  delete card.lastDamagedTurn;
  delete card.turnEventListeners;
}
