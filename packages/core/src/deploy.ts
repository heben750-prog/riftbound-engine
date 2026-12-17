/**
 * Deploy (Core Rules 2026-10-09, rule 830).
 *
 * 830.1    Deploy is a Passive Ability AND a Triggered Ability keyword.
 * 830.1.a  Deploy is present on Gear.
 * 830.1.b  It is short for "This may be played or created to any battlefield",
 *          "Play or create this only to a battlefield", "If this is not a unit,
 *          it is not recalled in cleanups", and "When an opponent holds here,
 *          kill this."
 * 830.1.b.1  Deploy grants permission for Gear to be played to ANY Battlefield,
 *            including enemy-occupied and open battlefields.
 * 830.1.b.2  Gear with Deploy can still be Moved by appropriate effects.
 * 830.1.b.3  Non-Unit Gear with Deploy are NOT recalled from Battlefields in
 *            step 5 of a Cleanup (see cleanup.ts).
 * 830.2    Multiple instances of Deploy are redundant (this is a PRESENCE
 *          characteristic, never a counted value).
 * 830.3    Deploy, and whether a card has it, is a characteristic.
 *
 * Location model (IMPORTANT — no new zone was invented): a gear at a
 * Battlefield still lives physically in its controller's `base` array, exactly
 * like a detached Equipment (gear.ts). Its LOCATION is the pair
 * (`zone: "battlefield"`, `battlefieldIndex: n`). This is the same shape
 * `detachCard` writes via 435.4 and the same shape Cleanup Task 5 reads to
 * decide a recall, so Deploy needed no zone/destination change — only (a) the
 * play permission, (b) the recall exemption and (c) the opponent-hold kill.
 *
 * Dependency note: imports ./types.js and ./carddefs.js only, so it can be
 * consumed by actions.ts, cleanup.ts, triggers.ts and timing.ts without
 * creating a cycle.
 */
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { killGear } from "./gear.js";
import { getCardDefinition } from "./carddefs.js";

/** The keyword spelling read from a CardInstance's denormalized keyword list. */
export const DEPLOY_KEYWORD = "deploy";

/**
 * The Deploy keyword's pipeline identity (see disarm.ts for the same pattern).
 * A keyword trigger has no CardDefinition `triggeredAbilities` entry, so it
 * travels on its own queue / chain field (`triggeredKeyword`) / (`triggerKeyword`).
 */
export const DEPLOY_TRIGGER_KEYWORD = "deploy" as const;

/**
 * Does this card have Deploy (830.2: presence only — instances are redundant)?
 *
 * Pure read of the denormalized keyword list; case-insensitive so both the
 * card-data spelling ("Deploy") and the folded census form ("deploy") match.
 * 830.3: this is a CHARACTERISTIC and may be read by other effects.
 */
export function hasDeploy(card: CardInstance): boolean {
  for (const keyword of card.keywords ?? []) {
    if (/^deploy$/i.test(keyword.trim())) return true;
  }
  return false;
}

/**
 * 830.1.a/830.1.b: the keyword grants its play permission and its recall
 * exemption to GEAR. A Unit or Spell that somehow carries the tag gets no
 * Deploy behaviour (830.1.a limits the keyword to Gear); treating it as
 * "probably fine" would silently widen the rule.
 */
export function isDeployGear(card: CardInstance): boolean {
  return card.cardType === "Gear" && hasDeploy(card);
}

/**
 * 830.1.b.1: a Deploy Gear may be played to ANY Battlefield — friendly,
 * enemy-occupied or open. This is the permission check only; the ordinary
 * play-window / cost gates still apply unchanged in actions.ts.
 */
export function deployGearPlayableToBattlefield(
  state: GameState,
  card: CardInstance,
  battlefieldIndex: number,
): boolean {
  if (!isDeployGear(card)) return false;
  return battlefieldIndex >= 0 && battlefieldIndex < state.battlefields.length;
}

/**
 * 830.1.b: "Play or create this only to a battlefield." A Deploy Gear whose
 * registered definition declares the `deploy` mechanism (its printed
 * `[Deploy]` is the reminder "Play this only to a battlefield") has NO Base
 * play. Gated on the definition's declared `requires`, so the card-level
 * consumer decides the restriction and fixtures without it keep their Base
 * play. Enumeration and validation both read this, so they cannot diverge.
 */
export function deployGearBaseBlocked(card: CardInstance): boolean {
  if (!isDeployGear(card)) return false;
  return getCardDefinition(card.entityId)?.requires.includes(DEPLOY_KEYWORD) === true;
}

/**
 * 830.1.b.3: non-Unit Gear with Deploy is NOT recalled in Cleanup step 5.
 *
 * The rule's scope is "non-Unit Gear": an ATTACHED gear follows its bearer
 * anyway (435.4), so the exemption is only meaningful for an unattached gear
 * whose location is the Battlefield. Attached gear is excluded here so the
 * existing 457.1 recall of a detached Equipment is untouched.
 */
export function isRecallExemptDeployGear(card: CardInstance): boolean {
  return isDeployGear(card) && card.attachedToInstanceId === undefined;
}

/**
 * The trigger condition of "When an opponent holds here, kill this"
 * (830.1.b). Evaluated only against a `held` Score event:
 *
 *  - 383.4.d: the event names the Battlefield that Scored and the player that
 *    Held it;
 *  - "here" is the gear's own Battlefield location (830.1.b);
 *  - "an opponent" excludes the gear's own controller (830.2's wording is
 *    "opponent", so a self-Hold never kills it).
 *
 * `location` is the gear's EFFECTIVE location, already derived by the caller
 * (triggers.ts::effectiveLocation — 435.4 for attached gear), so this function
 * never re-derives it and cannot silently disagree with the trigger walk.
 */
export function opponentHoldsHere(
  card: CardInstance,
  location: { zone: string; battlefieldIndex?: number },
  event: { kind: string; battlefieldIndex: number; playerId: PlayerId },
): boolean {
  if (!isDeployGear(card)) return false;
  if (event.kind !== "held") return false;
  if (location.zone !== "battlefield") return false;
  if (location.battlefieldIndex !== event.battlefieldIndex) return false;
  return event.playerId !== card.controllerId;
}

/**
 * 830.1.b — "When an opponent holds here, KILL THIS."
 *
 * The card physically lives in `bf.deployGears` (see types.ts), which the
 * generic `gear.ts::killGear` does not scan (it only knows the base arrays).
 * Remove it from that container FIRST — by object identity, dropping the
 * container when it empties so an unoccupied Battlefield keeps byte-identical
 * serialisation — then hand the card to the ONE kill primitive (148.1.a.4),
 * which detaches if needed and moves it to its owner's Trash.
 */
export function killDeployGear(state: GameState, gear: CardInstance): void {
  for (const bf of state.battlefields) {
    const zone = bf.deployGears;
    if (zone === undefined) continue;
    const index = zone.indexOf(gear);
    if (index < 0) continue;
    zone.splice(index, 1);
    if (zone.length === 0) delete bf.deployGears;
  }
  killGear(state, gear, "deploy-opponent-hold");
}
