/**
 * CardDefinition + EffectHandler registry (Phase 2).
 *
 * Design goals (per phase 2 requirements):
 *  - Printed printings and rules entities are separated: the registry is keyed
 *    by CardEntity.entityId (`clean_name::type` from the card-data package).
 *    Multiple physical printings map to one rules entity.
 *  - No per-card if/else scattered in the engine: each supported card has a
 *    CardDefinition registered here; the timing engine (timing.ts) is generic
 *    and consults the registry.
 *  - Every registered definition carries its rule basis and the mechanic
 *    dependencies it requires. Cards without a definition are NOT playable —
 *    attempting to play them yields an explicit UnsupportedCard error, never
 *    a silent simplification.
 *
 * Cost model (rules 131/356):
 *  - energy: numeric Energy component (rule 131.2).
 *  - powerAmount/powerDomain: Power component (rule 131.3). The structured
 *    card attribute `power` stores the amount; the domain is the card's own
 *    domain (rule 135.2.e.6 [C]: cost Power of the card's own Domain, printed
 *    as the domain symbol). Cards printed with universal [A] or explicit
 *    foreign-domain symbols must declare powerDomain explicitly — verified
 *    against the official print for each registered card. A card with several
 *    Domains declares `powerDomains` (135.2.e.6.c: any of its Domains).
 */

import type { GameState, PlayerId, ChainItem, CardInstance, InstructionSource, PlayTimeChoice, TurnLedgerFact } from "./types.js";
import { isFaceUpUnit } from "./unit-type.js";
import { withEffectChoices } from "./effect-choices.js";
import type { Rng } from "./rng.js";
import type { TriggerEvent, TriggerEventKind } from "./triggers.js";
import type { HandChoiceSpec } from "./look-hand.js";
import type { handSelector } from "./hand-selector.js";
import type { DeckPlacement } from "./deck-manipulation.js";
import type { EffectSpec } from "./card-effects-spec.js";
import type { SequenceSpec } from "./spec-v2.js";
import { effectDeclarationHooks } from "./effect-hooks.js";
import { assertShowOffSpecSupported } from "./show-off.js";
import { UnsupportedCard } from "./effects.js";
import { CANONICAL_ENTITY_IDS } from "./canonical-entity-ids.js";
import { EFFECTIVE_SPLIT_IDS } from "./effective-split-ids.generated.js";
import { LEGACY_DEFINITION_ALIASES, LEGACY_ENTITY_IDS, LEGACY_ENTITY_ID_MAPPINGS } from "./legacy-entity-ids.js";
import { subtitleKeyForSpelling } from "./subtitle-identity.js";
import { identicalLegendPrintingBase, REVIEWED_LEGEND_PRINTINGS } from "./legend-printing-ids.js";
import { foldedAliasForLoserEntityId } from "./folded-name-aliases.js";

// ─── Timing Permission ───────────────────────────────────────

/**
 * Rule 159.2 / 308.1.a / 310.1.a: timing permissions for spells.
 *
 *  - "default":  no [Action] or [Reaction] keyword printed (rule 310.1.a:
 *                playable on the controller's own turn in a Neutral Open
 *                State with Priority). NOT legal in a Showdown Open State
 *                (308.1.a requires Action/Reaction keyword) or a Closed
 *                State (338.1.a.2 requires Reaction).
 *  - "action":   printed [Action] keyword (rule 159.2.a). Legal in Neutral
 *                Open (own turn) AND Showdown Open States (308.1.a).
 *  - "reaction": printed [Reaction] keyword (rule 159.2.b). Legal in all
 *                states: Neutral Open, Showdown Open, and Closed (338.1.a.2).
 */
export type SpellTiming = "default" | "action" | "reaction";

// ─── Cost Definition ─────────────────────────────────────────

export interface CostSpec {
  /** Numeric Energy cost (rule 131.2.a). 0 = free of Energy. */
  energy: number;
  /**
   * Power cost amount (rule 131.3). 0 = no Power component.
   * powerDomain: which Domain's Power must be paid ("Universal" = [A]).
   */
  powerAmount: number;
  powerDomain: string;
  surchargePower?: number;
  /**
   * Multi-domain cards (rule 135.2.e.6.c): the printed [C] shorthand on a card
   * with several Domains means "any Power of this card's Domains". Each point
   * of the Power cost may be paid with Power of ANY listed Domain. When
   * present, `powerDomain` is the primary Domain (first entry) for display and
   * backward compatibility; the payment gate uses this set.
   *
   * Absent on single-domain cards (the normal case) — their behaviour is
   * unchanged. No card may list "Universal" here: that is already expressed by
   * `powerDomain: "Universal"`.
   */
  powerDomains?: string[];
  /**
   * Additional cost paid by discarding (Zed ven-023-166, Brazen Buccaneer,
   * Ruthless Strike). `optional` honours "you may"; `energyReduction` is the
   * printed "reduce my cost by [N]" tied to paying it (Brazen Buccaneer).
   */
  discardCost?: { count: number; optional: boolean; energyReduction?: number };
  /**
   * R46 — discard-as-additional-cost.
   * R47 — general additional cost (exhaust a friendly unit, Meditation
   * ogn-048-298; pay Energy, Gust Monk ven-101-166). Exactly one of the two is
   * expected per card.
   */
  additionalCost?: AdditionalCostSpec;
  /**
   * 204.1.c / 404.1.b.1 / 416.1.b — "exhaust me" as a component of an optional
   * Triggered Ability's BASE cost ("you may exhaust me and pay [A] to …"). Only
   * valid on `triggeredAbilities[].cost` (the `chooseTriggerCost` path). The
   * source Permanent — the Board permanent or, for a `sourceZone: "legendZone"`
   * ability, the Legend in its Legend Zone — must be Ready to pay it; paying
   * exhausts it (416.2) together with the Energy / Power components, and the
   * whole cost is paid or none of it is. Absent ⇒ no exhaust component.
   */
  exhaustSelf?: true;
}

/**
 * R47/R48 — a non-discard additional cost paid when playing a card.
 *
 * `exhaust-unit`: "As an additional cost to play this, you may exhaust a
 * friendly unit." The payer picks one READY Unit they control (422.3: a cost // RULE-DELETED-IN-1.5: 待语义复核
 * must be completable to be offered); paying it Exhausts that Unit (416.2).
 * Printed by Meditation (ogn-048-298).
 *
 * `pay-energy`: "You may pay [N] as an additional cost to play me." The
 * amount is deducted from the Rune Pool that ALREADY holds Energy (131.2.a /
 * 166.1) — it never readies/exhausts Runes itself, because the base-cost path
 * owns channeling. Printed by Gust Monk (ven-101-166, N = 1).
 *
 * The vocabulary is a closed union on purpose: a new cost form must be added
 * here AND get a runtime implementation in `additional-cost.ts`, so a card
 * cannot declare a cost the engine silently ignores.
 */
export type AdditionalCostSpec =
  | { kind: "exhaust-unit"; optional: boolean }
  | { kind: "exhaust-legend"; optional: boolean }
  | { kind: "pay-energy"; amount: number; optional: boolean; powerDomain?: string; alsoEnergy?: number }
  /**
   * R49 — "You may spend N XP as an additional cost to play me. If you do, I
   * cost [M] less." (Poppy unl-178-219). Paid from `PlayerState.xp` only;
   * `energyReduction` lowers the base Energy cost when the XP was spent.
   */
  | { kind: "pay-xp"; amount: number; optional: boolean; energyReduction?: number }
  /**
   * R56 — "As an additional cost to play me, kill a friendly unit."
   * (Cruel Patron ogn-208-298). Paid by KILLING one Unit the player controls
   * (428.2 (1.5: 429.2) — a Kill goes through the death pipeline, not a
   * bare zone move).
   *
   * `energyReduction` is the printed "If you do, I cost [N] less" clause
   * (Dune Devourer rad-125-167): applied to the base Energy only when the
   * cost was actually paid, clamped at zero (131.2.a).
   */
  | { kind: "kill-unit"; optional: boolean; energyReduction?: number; filter?: "mighty" | { tags: readonly string[] }; ambushToPayerBattlefield?: boolean; payerDiscount?: "base-cost" | "power-per-payer" }
  /**
   * R85 batch14 — "You may kill a friendly unit or gear as an additional cost
   * to play me." (Shimmering Swimmer rad-014-167). Paid by KILLING one Unit or
   * one Gear the player controls; both go through their own single Kill
   * primitive (effects.ts::killBoardCard / gear.ts::killGear).
   */
  | { kind: "kill-unit-or-gear"; optional: boolean; energyReduction?: number }
  /** 356.1 — kill one friendly Board Gear through gear.ts::killGear. */
  | { kind: "kill-gear"; optional: boolean }
  /** 356.1 — return one friendly Board Unit to its owner's hand; detach its Gear (435.1 / 436.4.b). */
  | { kind: "return-unit"; optional: boolean }
  /**
   * R85 batch31 — "As an additional cost to play me, return a friendly gear to
   * its owner's hand." (Legion Quartermaster sfd-044-221). Paid by returning
   * one Board Gear the player controls through the single return-to-hand
   * primitive (`effects.ts::moveCardToZone`), which also Detaches an Attached
   * Gear (435.1 / 436.4.b).
   */
  | { kind: "return-gear"; optional: boolean; energyReduction?: number }
  /**
   * Call to Glory — ogn-207-298 (Spell, [Reaction]): "As you play this, you may
   * spend a buff as an additional cost. If you do, ignore this spell's cost."
   * Paid by spending (removing) the [Buff] of one friendly Board Unit (823.1.b,
   * the same `buffs.ts::spendBuff` primitive as Sett Brawler's own spend).
   *
   * `ignoresBaseCost`: when the cost is paid, the spell's printed base cost
   * (Energy AND Power) is waived — "ignoring its cost" (356.1). A waiver, not an
   * Energy reduction: it is applied to the whole base cost and only to a Spell.
   */
  | { kind: "spend-buff"; optional: boolean; ignoresBaseCost?: boolean; payerDiscount?: "power-per-payer" };

// ─── Gear Definition Data (MVP slice — Guardian Angel) ───────

/**
 * Gear attach data (rules 818.1.c.2 / 137 / 150.2 / 435.1.d). Present iff the
 * definition implements a Gear with attach support. Gear definitions never
 * resolve as Chain items in this subset (Equip v0 runs off-chain via the
 * `equipGear` action — explicit, documented limit).
 */
export interface GearDefinitionData {
  /** Might Bonus granted to the Top-Most (bearer) card (rule 435.1.d). */
  mightBonus: number;
  attachmentTurnMight?: number;
  grantsLocalFriendlyGanking?: boolean;
  bearerMightAtBattlefield?: { otherFriendlyUnits: number; amount: number };
  grantsTag?: string;
  /**
   * Passive keywords the bearer gains while this Gear is Attached (e.g. "[Ganking]",
   * "[Tank]" printed on the Equipment text). Granted on attach, revoked on detach /
   * Gear leaving the Board (gear.ts::attachCardToUnit / detachCard).
   */
  grantsKeywords?: readonly string[];
  /** Equip ability cost (rule 818.1.c.2: "[Cost]: Attach this gear to a unit you control."). */
  equipCost: CostSpec;
  alternativeEquipCost?: "exhaust-unit";
  equipAdditionalCost?: { kind: "kill-unit"; optional: false };
  /**
   * Batch A (Shepherd's Heirloom unl-158-219) — "[Equip] — Spend N XP": the Equip cost is paid in
   * XP (730.2 To Spend XP, reduce the XP marked on the Player) INSTEAD of / in addition to the
   * Energy/Power of `equipCost` (use a zero `equipCost` for an XP-only Equip). Positive integer.
   * Absent = no XP component (hash-neutral for every other Gear). Read by actions.ts only.
   */
  equipXp?: number;
  /**
   * Last Rites (sfd-150-221) — "[Equip] 1 Chaos, Recycle 2 cards from your trash": a NON-resource
   * component of the Equip cost (818.1.c.3). The player must select exactly N cards from their own
   * Trash (never Runes, 417.1.b; never a card from another zone) and Recycle them to their Main
   * Deck (417.1.a / 417.1.c) as part of paying the Equip cost. A Recycle cost must be completable
   * to be paid (417.3), so an Equip with fewer than N eligible Trash cards is not offered.
   * Positive integer; absent = no Recycle component (hash-neutral for every other Gear).
   * Read by actions.ts (equipGear validate/enumerate/apply) only. NOT offered through the
   * [Weaponmaster] choice (fail closed, actions.ts::validateChooseWeaponmasterEquipAction).
   */
  equipRecycleFromTrash?: number;
  /**
   * Printed Equip-cost reduction clause (rule 818.1.c.2). Optional. The sole
   * literal — "chosen-unit-might" — encodes the clause "This ability's Energy
   * cost is reduced by the Might of the unit you choose."
   *
   * Semantics (single computation: actions.ts::equipCostFor):
   *  - lowers the ENERGY component of `equipCost` by the chosen unit's CURRENT
   *    effective Might (143.2.c + 435.1.d — modifiers/buffs included), floored
   *    at 0;
   *  - the Power component is untouched, and the printed `equipCost` object is
   *    never mutated;
   *  - when no unit is available (early enumeration) the base cost is returned
   *    unchanged (conservative).
   *
   * This is a RUNTIME semantic (it changes what is actually paid), so it stays
   * inside the definition hash chain — it is deliberately NOT added to
   * NON_SEMANTIC_DEFINITION_KEYS. Only Hextech Gauntlets sets it today; every
   * pre-existing Gear is unaffected.
   */
  equipCostEnergyReduction?: "chosen-unit-might";
  /**
   * Round 17 Stream B — whether this Gear can ever be [Equip]ped (rule
   * 818.1.c.2). Defaults to true; only a Gear definition that exists purely
   * to make a NON-equipment Gear playable (e.g. Petricite Monument, whose
   * printed text has no Equip ability and whose `equipCost` is a 99-Energy
   * placeholder) sets it to false.
   *
   * `false` means "this Gear is never Equipment": it is excluded from the
   * [Weaponmaster] candidate list and never offered an Equip action. It does
   * not remove the definition — the Gear play path still requires it.
   */
  equippable?: boolean;
  /**
   * Shady Spectacles (ven-137-166): "As this is attached to a unit, choose
   * another friendly unit. The equipped unit becomes a copy of that unit for
   * as long as this is attached to it." Attach arms `pendingGearCopy`; the
   * choice is applied by `chooseGearCopy` (actions.ts). Absent = no attach
   * effect (hash-neutral for every other Gear).
   */
  attachCopy?: boolean;
  onAttach?: (state: GameState, gear: CardInstance, bearer: CardInstance) => void;
}

// ─── Target Specification ────────────────────────────────────

/**
 * Targeting rules (rule 355.9): a target is valid if it is in a valid zone,
 * meets all targeting restrictions, and is not the spell itself.
 * "countMax = 0 with allowZero" models "up to N"/"any number" (355.13).
 *
 * For multi-group targeting (e.g. Challenge: "Choose a friendly unit and
 * an enemy unit"), define multiple TargetSpec entries in
 * CardDefinition.targets. Each group is independent — validated and
 * enumerated separately. Cross-group constraints (e.g. "must be at the
 * same location" or "different units") are checked by the `isValid`
 * predicate receiving `allChosen` — the flat list of all previously
 * chosen target IDs across ALL groups.
 */
/** Unchosen target kinds (card-effects-spec.ts::implicitTarget). */
export type ImplicitTargetKind = "self" | "allFriendlyUnits" | "allEnemyUnits" | "allUnitsAtBattlefield";

export interface TargetSpec {
  /**
   * 355.7: what is selected; absent = "object". "player"/"zone" candidates
   * live in their own id space (`player:<n>`, `zone:<n>:<zone>` — see
   * target-selection.ts), never in the card `instanceId` space.
   */
  targetKind?: "object" | "player" | "zone";
  /**
   * 355.7: Picks ≠ Chooses; absent = "chooses". A Pick is not a Target: it
   * skips 355.9 legality, Deflect (809.1.c) and targeting triggers (383.4.b).
   */
  selectionMode?: "chooses" | "picks";
  /** Human-readable restriction, copied from the card text. */
  description: string;
  /** Minimum targets required to put the spell on the chain (355.8/355.13). */
  countMin: number;
  /** Maximum targets. */
  countMax: number;
  countMinAtPlay?: (state: GameState, controller: PlayerId) => number;
  countMaxAtPlay?: (state: GameState, controller: PlayerId, chosen: readonly string[]) => number;
  /**
   * Where candidate objects are enumerated from (355.9.a / 355.10.a). Default
   * `["board"]` — every board unit of both players, i.e. the pre-existing
   * behaviour. `"trash"` adds the SPELL CONTROLLER's own trash ("your trash",
   * 108.2). `"allTrashes"` adds BOTH players' trashes in player order (the
   * printed plural "trashes" — e.g. Shadows of the Past). This only widens the
   * candidate pool used by legal-action enumeration; `isValid` stays the single
   * authority on legality (it must itself check the zone, e.g. 355.9.a.1: a
   * "unit" in the trash is a Unit card, not a board unit) and is what
   * play-time validation runs.
   */
  sourceZones?: ("board" | "trash" | "allTrashes")[];
  /**
   * B6 — optional printed card-type restriction on OBJECT candidates, the
   * same vocabulary the trigger machinery already uses (see
   * TriggerTargetSpec.cardTypes).
   *
   * Omitted = the pre-existing pool: Units only. That default is byte-frozen
   * (every Flow / hand card predating B6), so a spec that names no type cannot
   * silently start seeing Gear. Naming types WIDENS the candidate pool used by
   * legal-action enumeration only — `isValid` stays the single authority on
   * legality (355.9) and must itself check the zone and controller.
   *
   * Deliberately limited to card types that exist as CardInstances on the
   * Board. A Battlefield is NOT an instance (BattlefieldState carries
   * `cardEntityId` + `index`, never an `instanceId`), so "Battlefield" is not
   * a member here: naming one is an explicit failure, not a silent no-op.
   */
  cardTypes?: readonly ("Unit" | "Gear" | "Spell" | "Rune")[];
  /**
   * Card Factory — an UNCHOSEN target (355.7 n/a: nothing is selected). When set,
   * the group names a fixed set resolved from state by the declarative
   * interpreter: `self` = the source Unit, `allFriendlyUnits` / `allEnemyUnits` =
   * every Board Unit the controller / the opponent controls. Such a group never
   * enters `CardDefinition.targets` and is never offered for selection. Built by
   * `implicitTarget` (card-effects-spec.ts).
   */
  implicit?: ImplicitTargetKind;
  /**
   * Required iff `implicit === "allUnitsAtBattlefield"`: the Battlefield index (duel:
   * 0 or 1) whose Units — of BOTH controllers — form the group. Forbidden on every
   * other target.
   */
  battlefieldIndex?: number;
  /**
   * Validity predicate: receives the game state, the candidate instance id,
   * the chosen set WITHIN this group, and the spell's controller.
   */
  isValid: (
    state: GameState,
    instanceId: string,
    chosen: string[],
    controllerId: PlayerId,
  ) => boolean;
  /**
   * B5b — the predicate in force when this card's OPTIONAL additional cost is
   * NOT paid. Conscription: "Choose an enemy unit at a battlefield with 3
   * [might] or less. If you paid the additional cost, choose any enemy unit
   * at a battlefield instead." Absent = `isValid` governs both states.
   *
   * Read only by actions.ts (play validation and enumeration) via
   * `unpaidTargetRuleInForce`; a PAID play always uses `isValid`. The
   * undecided state uses `isValid` only while the paid option is payable,
   * because the target is chosen before the cost decision (pendingPlay).
   */
  isValidWhenOptionalCostUnpaid?: (
    state: GameState,
    instanceId: string,
    chosen: string[],
    controllerId: PlayerId,
  ) => boolean;
  /**
   * Optional cross-group validity: receives the candidate, the chosen set
   * within this group, AND all chosen targets from ALL groups so far
   * (flat list in group order). Used for constraints like "the friendly
   * and enemy targets must be at the same location" or "must be different
   * units". If absent, no cross-group restriction.
   */
  isValidInGroupContext?: (
    state: GameState,
    instanceId: string,
    chosen: string[],
    allChosen: string[],
    controllerId: PlayerId,
  ) => boolean;
  /**
   * Rule 355.9 uniqueness relaxation for multi-group targeting.
   *
   * By default a target may appear in at most one group (`allChosen` check in
   * enumerateValidTargetSets / validateTargetChoice). Some printed texts
   * instruct the SAME choice repeatedly and explicitly permit the same object
   * ("Do this twice: Deal 3 to a unit. (You can choose different units.)").
   * Only when THIS group's spec declares `true` may a candidate already chosen
   * in a PREVIOUS group be chosen again. Duplicates WITHIN one group remain
   * illegal (a Fixed/Repeating group is still a set). Absent/false keeps every
   * pre-existing spec's cross-group uniqueness unchanged.
   */
  allowDuplicateAcrossGroups?: boolean;
}

// ─── Triggered Ability Definition (rules 382-388) ────────────

/**
 * WP-F — a Dependent Keyword declaration on a Triggered Ability (rule 727).
 *
 * Rule basis:
 *  - 727.1     a Dependent Keyword is a Condition plus an ability immediately
 *              after the keyword ("[Legion][>] <ability>").
 *  - 727.1.b   the Dependent Ability is Inactive until the Condition is met.
 *  - 727.1.c.1 a Triggered Ability of a Dependent Keyword must be Active for
 *              its trigger to be evaluated.
 *  - 727.1.c.1.b once the ability is on the chain as a Pending Item, a later
 *              transition to Inactive does NOT affect it.
 *
 * The engine does not infer a Condition from rules text: the card supplies
 * `isActive`, which MUST be deterministic and read only engine state (the
 * same discipline as `TriggeredAbilityDefinition.condition`). No registered
 * card declares one in this slice — see `keyword-state.ts` /
 * `ZERO_CARD_DEPENDENCY`.
 */
export interface DependentKeywordDeclaration {
  /** Printed keyword shorthand, e.g. "Legion" / "Level" (727.1). */
  keyword: string;
  /**
   * The keyword's Condition (727.1.a / 727.1.b.2). True = Ability Active.
   * Read at the point of evaluation only; never cached on the instance.
   */
  isActive: (state: GameState, controllerId: PlayerId, instanceId: string) => boolean;
}

/**
 * RELSHAPE-1 — the generic relation/destination filter for a trigger Condition.
 *
 * A printed Condition names (a) the game EVENT that fulfils it and (b) the
 * RELATION of that event's subject to the ability's source controller
 * (383.1 / 383.3.a / 383.4), plus optionally where the event happened. Those
 * six relation-variant shapes previously each had their own `when` enumerant;
 * they are now expressed as `event` + this filter, and their old names remain
 * accepted as thin aliases (see `relationTriggerFilter`).
 *
 * When `filter` is present it is authoritative: `conditionFulfilled` matches
 * the event against it and does not consult `when`. A definition that predates
 * the filter keeps working unchanged through the alias table.
 */
export interface TriggerRelationFilter {
  /** The event kind(s) that can fulfil the Condition (383.1). */
  event: TriggerEventKind | readonly TriggerEventKind[];
  /**
   * The event subject's relation to the source's controller (383.3.a):
   *  - "self"     — the subject IS the source instance.
   *  - "friendly" — the subject is controlled by the source's controller
   *                 (the source itself included).
   *  - "opponent" — the subject is controlled by the other player.
   *  - "other"    — the subject is anything BUT the source instance.
   */
  relation?: "self" | "friendly" | "opponent" | "other";
  /**
   * 383.3.a — the performer ("you", the printed actor) must be the source's
   * controller; an event whose performer was not recorded fails closed.
   */
  performedBy?: "sourceController";
  choosingItemType?: ChainItem["itemType"];
  fromZone?: "board";
  /** Printed card type the event subject must carry, when the event reports it. */
  subjectType?: "Unit" | "Gear";
  /**
   * Destination / zone predicate:
   *  - "any"            — the event must name a Battlefield destination.
   *  - "sameAsSource"   — the event and the source must be at the same Battlefield.
   *  - "otherThanSource"— the event must name a Battlefield the source does not
   *                       occupy ("other than mine"); no referent fails closed.
   */
  battlefield?: "any" | "sameAsSource" | "otherThanSource";
  /** The event's numeric amount must be at least this value. */
  minAmount?: number;
}

/**
 * RELSHAPE-1 — the alias table. Each legacy relation-variant `when` resolves to
 * the same filter a new definition would write by hand, so behaviour is
 * identical whichever spelling a card uses. Returns `undefined` for every
 * other `when` value (those keep their own switch case).
 */
export function relationTriggerFilter(when: string): TriggerRelationFilter | undefined {
  switch (when) {
    case "opponentScored":
      // 470.1 / 473.2.a-b / 383.4.c.2.b — any Score by a player other than the
      // source's controller; no battlefield-presence requirement.
      return { event: ["held", "conquered"], relation: "opponent" };
    case "opponentMovedToOtherBattlefield":
      // 383.1 / 383.3.a / 144 — an opponent's Move to a Battlefield other than
      // the source's own ("(Bases are not battlefield.)").
      return { event: "moved", relation: "opponent", battlefield: "otherThanSource" };
    case "opponentUnitPlayed":
      // 383.4.a / 383.3.a — "When an opponent plays a unit".
      return { event: "unitPlayed", relation: "opponent" };
    case "youReadyFriendlyUnit":
      // 415.3 / 383.3.a — "When you ready a friendly unit": the performer is
      // "you" and the subject is a Unit you control.
      return {
        event: "becameReady",
        relation: "friendly",
        performedBy: "sourceController",
        subjectType: "Unit",
      };
    case "youReduceEnemyMightHere":
      // 317.2.c / 383.3.a — "When you reduce an enemy unit's Might here": a
      // reduction of at least 1 performed by you, at the source's Battlefield.
      return {
        event: "mightReduced",
        relation: "opponent",
        performedBy: "sourceController",
        battlefield: "sameAsSource",
        minAmount: 1,
      };
    case "empoweredAnother":
      // 827.2.a / 383.3.a — "When you empower something else": performed by the
      // source's controller, subject is not the source itself.
      return { event: "empowered", relation: "other", performedBy: "sourceController" };
    default:
      return undefined;
  }
}

/**
 * A printed Triggered Ability (rule 383.2): a Condition plus an Effect.
 *
 * The Condition is the clause with "When", "At", or the "Nth time" (383.2.a);
 * everything else is the Effect (383.2.b), which is the `resolve` callback.
 * Rule 135.2.b.6: the trigger condition is NOT an instruction.
 *
 * A definition may carry several abilities; their printed order is the order
 * the controller uses to place simultaneous triggers on the chain (383.3.d).
 */
export interface TriggeredAbilityDefinition {
  beginning?: "showdown" | "combat";
  snapshotSourceObject?: true;  resolvesIndependentInstructionsOnMistarget?: true;
  /**
   * DRAW-ORDINAL — 414.1 ("When you draw your Nth card each turn"): with `when: "cardsDrawn"`, the ability
   * fires only for the draw group that carries this player's Nth card of the turn (crossing: before < N <= after).
   * Integer ≥ 1; any other `when` is refused at registration. The counter is turn-ledger.ts `cardsDrawnThisTurn`.
   */
  drawnNthThisTurn?: number;
  mightThreshold?: number;
  subject?: "self" | "otherFriendlyUnit";
  includesTokenPlays?: true;
  additionalSelfEvent?: "moved";
  /**
   * M2 — marks a printed [Deathknell] keyword ability (808.1). Only abilities
   * carrying it are multiplied by "friendly [deathknell] effects trigger an
   * additional time"; an ordinary `when: "died"` is NOT a Deathknell.
   */
  keyword?: "deathknell" | "hunt";
  /**
   * 383.2.a — "The Nth time I move in a turn" (Nth-time Condition). The Condition
   * is fulfilled only by the Move whose per-instance ordinal this turn equals N
   * (the count lives in `GameState.movesThisTurn`, keyed by instanceId, and is
   * snapshotted onto the `moved` event as `moveOrdinal`). Only meaningful with
   * `when: "moved"`; a Battlefield-sourced Nth-time ability is not supported
   * (fails loud). Cleared by the Ending Phase (317.2).
   */
  nthTimeThisTurn?: number;
  oneOrMorePerBatch?: boolean;
  /**
   * ability triggers; resolution reads `item.triggerBearerInstanceId`.
   */
  snapshotBearer?: boolean;
  appendedToBearer?: true;
  unlessSourceConqueredThisTurn?: true;
  pairedScoreTrigger?: true;
  /**
   * JHIN-2 — 383.2.c: for a `spellPlayed` ability, carry the played Spell's instance to resolution as
   * `item.triggerEventSourceInstanceId` ("it" = that Spell, 383.2.c). Opt-in per ability, so no other
   * spellPlayed consumer's queue entry or Chain item changes (semantic-hash neutral for existing content).
   */
  captureEventSource?: boolean;
  capturePaymentReceipt?: boolean;
  /**
   * 359.3.f.3 — the location named by "When I move from a location ... there".
   * Capture the Move's origin at fulfilment, including Base; resolution reads
   * `item.triggerEventMoveOrigin` even if the source subsequently leaves the Board.
   */
  captureMoveOrigin?: boolean;
  /** 359.3.f.3: retain the event's battlefield for an instruction's "that battlefield". */
  captureEventBattlefield?: boolean | "identity";
  /**
   * The event shape this ability's Condition names (383.1: recognisable by
   * "when" + a game action/event, or "at" + a point in time).
   *
   * Only these shapes exist in the current slice. An unimplemented shape is
   * NOT representable — a definition that needs one must not be registered,
   * and the trigger engine throws rather than skipping it.
   *
   * Score shapes (473.2 / 383.4.c.2 / 383.4.d.2):
   *  - "held"      — "When I hold…" (471.2 / 473.2.b / 383.4.d). WIRED: the
   *    Hold side of the Scoring Step produces the event.
   *  - "conquered" — "When I conquer…" (471.1 / 473.2.a / 383.4.c). WIRED:
   *    applyConquer (scoring.ts) produces a Conquer Score event on every
   *    Conquer that passes the 470 check — including the 471.1.b replacement // RULE-DELETED-IN-1.5: 待语义复核
   *    draw, where the Score ACTION still occurred (383.4.c.2.c).
   *
   * Defend shape (383.4.f.2 / 466.2.c.3). "When I defend" checks a Unit's
   * first Defender designation in this Combat, including arrivals during it.
   * "When you defend" checks the player's designation at Combat opening.
   *
   * Death shape (Round 20 Stream C):
   *  - "died"      — [Deathknell] "When I die…". WIRED: the single death exit
   *    (effects.ts::killBoardCard) records a death snapshot and triggers.ts
   *    evaluates the ability against it. The source is in Trash by then, so
   *    this is the one shape whose source is NOT required to remain on the
   *    Board; its controller comes from the snapshot (383.3.a).
   *
   * Become shapes (R87 · source-self, Board permanent; see triggers.ts
   * TriggerEvent "becameReady" / "becameStunned"):
   *  - "becameReady"   — "When I become ready" (415.3).
   *  - "becameStunned" — "When I become stunned" (424.1).
   *
   * Score-OTHER shape (Sumpworks Map, unl-085-219):
   *  - "opponentScored" — "When an opponent scores" (470.1 / 383.4.c.2.b).
   *    Fulfilled by ANY Score (Conquer 473.2.a or Hold 473.2.b) whose scorer is
   *    not the source's controller. Unlike "held"/"conquered" it carries NO
   *    battlefield-presence requirement: the printed text names only the
   *    scoring player, so a Gear at Base (or anywhere) observes it. It reuses
   *    the existing `held`/`conquered` trigger events — no event of its own is
   *    produced, so no other ability's event stream changes.
   */
  when: "mainPhase" | "played" | "moved" | "movedToBattlefield" | "opponentMovedToOtherBattlefield" | "attacked" | "beginningPhase" | "held" | "conquered" | "opponentScored" | "died" | "defend" | "becameReady" | "becameStunned" | "empowered" | "empoweredAnother" | "buffed" | "stunInflicted" | "opponentUnitPlayed" | "cardHidden" | "chosen"
    | "endOfTurn" | "cardsDrawn" | "cardsRecycled" | "youReadyFriendlyUnit" | "youReduceEnemyMightHere" | "soloCombat" | "reflexive" | "becameExhausted" | "exhaustOccurrence" | "buffSpent" | "zoneTransition" | "unitPlayed" | "attached" | "becomesMighty";
  /**
   * RELSHAPE-1 — the generic event + relation filter (383.1 / 383.3.a /
   * 383.4). When present it is authoritative and `when` is not consulted; the
   * six legacy relation-variant `when` values resolve to the identical filter
   * through `relationTriggerFilter`, so both spellings behave byte-identically.
   */
  filter?: TriggerRelationFilter;
  /**
   * Source-zone declaration (rules 384.2 / 174.2.b). Absent = the ability is
   * active from a Board permanent (base / battlefield) — the existing behaviour,
   * unchanged. `"legendZone"` = a Legend's ability, evaluated from its
   * controller's Legend Zone, where the Legend is an active permanent. Only a
   * Legend card may declare it; triggers.ts fails loud (UnsupportedRule) on any
   * other card type. Rule 385 allows an explicit trash source for play or conquest.
   */
  sourceZone?: "legendZone" | "trash";
  /**
   * Rule 383.2.a.1: an additional conditional statement immediately after the
   * Condition is part of the TRIGGER CONDITION, not the Effect. The Condition
   * is fulfilled only when this is also true. Optional — absent means "always
   * true once the event shape matches". MUST be deterministic and read only
   * engine state (no RNG, no I/O).
   *
   * The processed event is supplied as an optional third argument
   * (triggers.ts::conditionFulfilled passes it). Definitions that need no
   * event-carried fact simply omit the parameter — the widening is additive and
   * changes no existing behaviour.
   *
   * B1b-second — a Battlefield-sourced Score ability (473.2) is evaluated with
   * `source` being the synthetic Battlefield source (no CardInstance). Such a
   * condition must read the controller from `event.playerId` (for `held` /
   * `conquered` the scorer is the source's controller) and must NOT read
   * CardInstance-only fields off `source`.
   */
  condition?: (state: GameState, source: CardInstance, event?: TriggerEvent) => boolean;
  /**
   * Rule 383.3.a / 403.1: "you may" / "they may" as the FIRST part of the
   * Effect means the controller decides whether to perform the ability during
   * FINALIZATION — before it reaches the chain as a Finalized item.
   *
   * The engine NEVER assumes this choice: an optional ability is left PENDING
   * for its controller's `finalizeTrigger` action.
   */
  optional?: boolean;
  /**
   * WP-F — rule 727: this ability is the Dependent Ability of a Dependent
   * Keyword. Absent on every registered card in this slice, so the activation
   * classifier (keyword-state.ts) reports "active" and nothing changes.
   */
  dependentKeyword?: DependentKeywordDeclaration;
  /**
   * Rule 403.2: choices this ability requires — targets and other decisions.
   * Only the first group's countMin is consulted by the engine (403.4: not
   * enough legal options → removed from the Chain, NOT countered). A non-empty
   * list also keeps the ability PENDING, since the engine may not choose a
   * player's targets.
   */
  targets?: TriggerTargetSpec[];
  /**
   *
   * The source is already in Trash when a died-trigger is finalized
   * (383.2.c), so a target pool that depends on WHERE it died cannot be built
   * from the source. This callback receives the death snapshot
   * (`TriggerQueueEntry.deathLocation`) and returns the target groups; it is
   * the same shape the Bomb token uses (187.12), widened from token bodies to
   * card definitions. Declaring it makes the queue carry `deathLocation` for
   * this ability only, so every pre-existing card entry serializes unchanged.
   */
  targetsAtDeath?: (location: DeathLocation) => TriggerTargetSpec[];
  /**
   * R85 — 355.10.b / 355.10.d: playing this Triggered Ability requires choosing
   * ONE Battlefield as the SCOPE of its Effect ("at a battlefield", "to a
   * battlefield", "a battlefield you control", …).
   *
   * This is a LOCATION choice, not a target (355.10.d): it travels under
   * `finalizeTrigger.battlefieldIndex`, never in `targetInstanceIds`, and it
   * introduces no new TargetKind. The choice is made at FINALIZATION (403.2),
   * not at resolution, and is copied onto `ChainItem.battlefieldChoice` for the
   * Effect to read — the same field spells already use for the same choice.
   *
   * A declared choice keeps the ability PENDING for its controller (the engine
   * may not invent it) and makes `finalizeTrigger` reject a missing or
   * out-of-range index. Absent ⇒ behaviour is byte-identical to before.
   */
  requiresBattlefieldChoice?: boolean;
  battlefieldChoiceAllowed?: (state: GameState, index: number) => boolean;
  /**
   * 355.4 — the Move this ability performs needs a Move Destination chosen while
   * playing it (`finalizeTrigger.moveDestination`). The chosen Location must be
   * one `legalMoveDestinationsFor` offers for the ability's target (the target
   * group is the moved Unit). Keeps the ability PENDING (the engine may not
   * invent the destination). Absent ⇒ byte-identical to before.
   */
  requiresMoveDestination?: boolean;
  /**
   * R85 — 403.2: a choose-one set. The controller picks exactly one of these
   * declared mode strings while playing the ability; `finalizeTrigger` rejects
   * a missing, undeclared, or declined-with-mode choice. The chosen mode is
   * copied to `ChainItem.chosenMode` for the Effect to read. Absent ⇒ no mode.
   */
  modes?: readonly string[];
  /**
   * can actually take right now (e.g. a mode that requires paying a resource
   * is not a legal choice when that resource cannot be paid). The declared
   * `modes` remain the vocabulary; every returned value must be one of them.
   * Public information only, deterministic, no RNG.
   *
   * Enumeration, validation and finalization all read this ONE callback, so an
   * unavailable mode is neither offered nor accepted. Absent ⇒ every declared
   * mode is available (pre-existing behaviour, byte-identical).
   */
  availableModes?: (
    state: GameState,
    controllerId: PlayerId,
    instanceId: string,
  ) => readonly string[];
  /**
   * R85 — Per-Mode Once per Turn ("choose one that hasn't been chosen this
   * turn", Riven). Requires `modes`. Each declared mode keeps its OWN per-turn
   * mark in the `triggerPerformances` ledger (`~modeOnce@t..`); a mode already
   * chosen this turn is removed from the available set (so it is not offered,
   * not validated, not finalized), and choosing one never affects another.
   * Distinct from `onceEachTurn` (one counter for the whole ability), which is
   * unchanged. Absent ⇒ byte-identical to pre-existing behaviour.
   */
  modeOncePerTurn?: boolean;
  /**
   * Rule 403.1.b.1: a cost within instructions becomes the ability's base cost
   * and must be paid to finalize it (405.1). Costs-within-instructions are NOT
   * implemented in this slice — declaring one makes `finalizeTrigger` throw.
   */
  cost?: CostSpec;
  /**
   * offered, and only accepted by `chooseTriggerCost` with pay=true, while this
   * predicate holds. Use it when the Effect would be a no-op once the ability
   * is on the Chain (e.g. the chosen unit already sits at the destination, or
   * has left the Board): paying would then spend the cost for nothing. Declining
   * remains always legal. Absent ⇒ no extra gate, behaviour byte-identical.
   */
  costViable?: (state: GameState, item: ChainItem) => boolean;
  /**
   * Rule 403.1.b.1 / 405.1: a cost WITHIN a triggered ability's instruction.
   * Unlike `cost` (answered by `chooseTriggerCost`
   * AFTER the item is on the Chain), this cost is paid at FINALIZATION, before
   * the ability is placed on the Chain. Payment is part of the same
   * `finalizeTrigger` act. Optional abilities may decline. A choice-free
   * mandatory exhaust either pays automatically or leaves the queue unpaid.
   *
   * R85 — `discardHand: 1` adds a second, hand-discard component ("discard 1 and
   * exhaust me", LeBlanc Deceiver): the controller names the card via
   * `finalizeTrigger.discardInstanceId`; an empty hand makes the cost unpayable.
   * A standalone `discard` uses the same selection. Both forms require an
   * ability with no targets, modes or Battlefield choice.
   */
  costWithinInstruction?: { kind: "exhaustSelf" | "killSelf"; discardHand?: 1 }
    | { kind: "banishSelf" | "killFriendlyGear"; discardHand?: never }
    | { kind: "discard"; discardHand: 1 }
    | { kind: "spendControlledStatus"; status: "buff" | "empowered"; discardHand?: never }
    | { kind: "energy" | "xp" | "killOtherFriendlyUnitsOrGear"; amount: number; discardHand?: never };
  onFinalize?: (state: GameState, item: ChainItem) => void;
  /**
   * Mech 3551 — a cost WITHIN the ability's instruction ("… banish a card from
   * any trash to give a unit [Assault 2]"). Unlike `cost` (403.1.b.1, paid to
   * finalize) this is chosen AT RESOLUTION and gates only the instruction it
   * buys (355.10.c.1 / 740.4.a.1), exactly like the card-level
   * `CardDefinition.instructionCost`. It is never a target.
   *
   * Both the pause (`timing.ts::resolveNewestFinalized`) and the payment
   * (`effects.ts::payInstructionCost`) resolve the spec through
   * `instructionCostSpecForItem`, which reads THIS field for a triggered
   * ability item and the card-level field otherwise.
   */
  instructionCost?: InstructionCostSpec;
  /**
   * Rule 383.3.e.1: "once each turn". An ability that has already been
   * performed this many times does not trigger when its condition is fulfilled
   * again. (The general "N times each turn" form uses the same ledger.)
   */
  onceEachTurn?: boolean;
  /**
   * "First Death per Turn" — the per-PLAYER per-TURN form of a Battlefield
   * death trigger: "For each player, the first time each turn a non-token unit
   * they control dies here, …" (Black Rose Sanctum rad-159).
   *
   * Distinct from `onceEachTurn` in three ways, all deliberate:
   *  1. `onceEachTurn` is per SOURCE and would let the FIRST dying player
   *     consume every later player's window. This flag is keyed by
   *     (turn, dying player, Battlefield index, ability), so each player gets
   *     exactly one window per turn per Battlefield.
   *  2. The acting player is the DYING UNIT'S controller (383.3.a snapshot
   *     `event.playerId`), not the Battlefield's controller — the printed text
   *     says "they play a token", so the action belongs to each player. The
   *     queue entry's `controllerId` is therefore the dying player's, exactly
   *     as the `defend` branch already assigns the defender.
   *  3. Token deaths never open the window (185.1: a token is not a card).
   *
   * Storage: the mark is written into the EXISTING per-turn
   * `GameState.triggerPerformances` ledger under a `~firstDeath@t<turn>~p<pid>
   * ~bf<index>` key, so no GameState field is added and 317.2's End-Phase
   * expiry resets it with every other "this turn" effect.
   *
   * The trigger is produced by `collectBattlefieldFirstDeathTriggers`, which
   * walks the Battlefield regardless of who controls it; the generic Battlefield
   * walk skips any ability that declares this flag (no double queue).
   */
  firstDeathEachTurnPerPlayer?: boolean;
  /**
   * core-20261009 · 383.3.a / 056.2 — "When a unit here is returned to a player's
   * hand, THAT PLAYER may …" (Rippers Bay, rad-battlefield). Battlefield-sourced
   * `zoneTransition` ability whose ACTING player is the player whose hand the
   * returned Unit entered (the Unit's owner, 108.6), not the Battlefield's
   * Controller. `collectBattlefieldUnitReturnedTriggers` walks the Battlefield
   * regardless of who controls it and writes that player as the queue entry's
   * `controllerId`; the generic Battlefield walk skips any ability that declares
   * this flag (no double queue).
   */
  actsForReturnedUnitOwner?: boolean;
  /**
   * "First Play per Turn" — the per-PLAYER per-TURN form of a Battlefield play
   * trigger: "The first time a player plays a non-token unit here each turn,
   * …" (Star Spring, unl-215-219; 383.3.a / 383.3.e.1 / 185.1).
   *
   * Same ledger and keying discipline as `firstDeathEachTurnPerPlayer`, with the
   * window keyed by (turn, PLAYING player, Battlefield index, ability): each
   * player owns one window per turn per Battlefield. The acting player is the
   * player who played the Unit (383.3.a snapshot `event.playerId`). A token
   * play never opens the window (185.1). Collected by
   * `collectBattlefieldFirstMatchingTriggers`; the generic Battlefield walk skips
   * any ability that declares this flag (no double queue).
   */
  firstPlayEachTurnPerPlayer?: boolean;
  firstMatchingEventEachTurnPerPlayer?: true;
  battlefieldUnitPlayed?: true;
  /**
   * core-20261009 · ogn-290-298 (The Arena's Greatest) — "At the start of each
   * player's first Beginning Phase, that player gains 1 point." The window is
   * per GAME per player, not per turn: it is spent by writing
   * `PlayerState.firstBeginningPhaseSpent` when the ability is queued for that
   * player's first Beginning Phase (315.2.a / 383.2.a). The acting player is the
   * Turn Player, because the Battlefield is uncontrolled (190.6.b) and the
   * printed "that player" names the Turn Player whose Beginning Phase it is.
   * Collected by `collectBattlefieldFirstBeginningPhaseTriggers`, which walks
   * every Battlefield regardless of control; the generic Battlefield walk skips
   * any ability that declares this flag (no double queue).
   */
  firstBeginningPhaseEachPlayer?: boolean;
  /**
   * core-20261009 · unl-212-219 (Frozen Fortress) — "At the start of each player's Beginning Phase,
   * deal 1 to each unit here." Every Beginning Phase (315.2.a) fulfils the Condition, whichever player
   * controls the Battlefield: the generic Battlefield walk only accepts `beginningPhase` for the
   * Battlefield's own controller (383.2.a / 383.3.a, "your" Beginning Phase), so this flag routes the
   * ability to `collectBattlefieldEveryBeginningPhaseTriggers`, which walks every Battlefield once per
   * event. The generic walk skips any ability that declares this flag (no double queue).
   */
  everyBeginningPhase?: boolean;
  /**
   * core-20261009 · battlefield spellPlayed routing (Abandoned Hall, unl-205-219) — "When a player plays a
   * spell, they may …". The Battlefield's Condition is fulfilled by ANY player's spell (383.4.a / P1
   * `spellPlayed`), and the acting player is the player who played it (`event.playerId`, 190.6.b / 383.3.a),
   * not the Battlefield's controller. Requires `when: "spellPlayed"` on a Battlefield-sourced ability.
   * Collected by `collectBattlefieldSpellPlayedRoutedTriggers`, which walks every Battlefield once per
   * event; the generic Battlefield walk skips any ability that declares this flag (no double queue).
   * Absent ⇒ byte-identical to the pre-existing Battlefield walk.
   */
  routeToSpellPlayer?: boolean;
  /**
   * Rule 158.1/383.2.b: execute the Effect's instructions top to bottom at
   * resolution. MUST be deterministic. Called from the normal chain resolution
   * flow with the ability's own ChainItem — targets are read from
   * `ctx.item.targetInstanceIds` exactly like a spell handler does.
   *
   * 430.2: when `addsResources` is true this callback is invoked from the
   * FINALIZATION path instead (no ChainItem, no response window) — the same
   * contract, just executed earlier and without an item on the Chain.
   */
  resolve?: (ctx: ResolveContext) => void;
  /**
   * Card Factory — declarative Effect (card-effects-spec.ts), the alternative to
   * `resolve`: exactly one of the two is declared. The same interpreter as a
   * declarative card runs it. Only IMPLICIT targets (self / allFriendlyUnits /
   * allEnemyUnits) are accepted here; a chosen target needs the 403.2 bridge and
   * is refused at registration. Registration generates `resolve` from it.
   */
  effects?: readonly EffectSpec[];
  /**
   * 430.2 — the Effect performs the Add action ("Add [one or more resources]",
   * 430.5). A Triggered Ability that Adds resources "finalize[s] immediately
   * when they are played ... and resolve[s] as soon as they are finalized";
   * Priority and Focus never pass (430.2.a), so the opponent gets no window to
   * respond.
   *
   * DECLARED, never inferred: the engine cannot parse printed text, so the
   * card states the rule shape and the finalizer honours it. A Triggered
   * Ability that adds resources but leaves this absent silently returns to
   * the 383.3 Chain route — which is exactly the window 430.2 forbids.
   *
   * Only `resolve` may Add when this is set; the ability must be choice-free
   * (no `optional`, no `targets`, no `cost`) or 430.2's "resolves as soon as
   * it is finalized" cannot be honoured without inventing a player's choice —
   * registration refuses that combination.
   */
  addsResources?: boolean;
  /**
   * R53: "reveal their hand, choose a card from it" inside this ability's
   * Effect (425.3.a / 425.4). Same pause/answer protocol as `CardDefinition.
   * handChoice`; the chosen card arrives as `ctx.item.handChoiceCardInstanceId`.
   */
  handChoice?: HandChoiceSpec;
  thenChooseFromHand?: {
    selector: ReturnType<typeof handSelector>;
    effect: ChosenCardsEffect | Record<DeckPlacement, ChosenCardsEffect>;
  };
  /** Rule basis: which printed text and rules sections this implements. */
  ruleBasis: string;
}

/**
 * A trigger's choice requirement (rule 403.2). Deliberately NOT the spell
 * TargetSpec: a trigger is not played, so legality is evaluated when the
 * ability is placed on the chain rather than during a play action.
 */
export interface TriggerTargetSpec {
  /** 355.7: Picks ≠ Chooses; absent = "chooses". Not yet read by the trigger path. */
  selectionMode?: "chooses" | "picks";
  /** Human-readable restriction, copied from the card text. */
  description: string;
  /** Minimum choices required to finalize the ability (403.4). */
  countMin: number;
  /** Maximum choices allowed. */
  countMax: number;
  /**
   * "another …" (355.9.b — a targeting restriction): the source permanent
   * cannot choose itself. This is a DATA-LAYER restriction, not a new
   * mechanism — the engine already knows the source instance
   * (`TriggerQueueEntry.instanceId`), it simply has no way to express the
   * exclusion inside `isValid` (whose signature carries no source). When true,
   * finalization rejects the source and legal-action enumeration never offers
   * it. Spells need no such flag: the spell is on the chain, not a board
   * object, so it is never a candidate.
   */
  excludeSource?: boolean;
  /**
   * "another …" relative to the EVENT subject (355.9.b, applied to the event's
   * Unit rather than the source). Star Spring: "move ANOTHER unit they control
   * here" excludes the Unit whose play fired the ability. The subject id is the
   * queue entry's `eventSourceInstanceId`; finalization rejects it and legal-
   * action enumeration never offers it. Absent = no exclusion (byte-identical).
   */
  excludeEventSource?: boolean;
  /**
   * Akali, Deadly Weapon (ven-021-166) — "a unit at a battlefield I moved to or
   * from" (383.4 / 355.9.a). The candidate must be a Unit at a Battlefield that is
   * the DESTINATION of the triggering Move (`eventBattlefieldIndex`) or its ORIGIN
   * (`eventFromBattlefieldIndex`). The set is read from the event snapshot, so a
   * Base origin or Base destination contributes no Battlefield. Enforced at both
   * legal-action enumeration and finalization (single authority: findInvalidTriggerTarget).
   * Absent = no event-Battlefield restriction (byte-identical for every other spec).
   */
  eventBattlefields?: "movedToOrFrom";
  /**
   * Where this group's candidates are enumerated from (355.9.a / 355.10.a).
   * Default `["board"]` — the pre-existing board pool, unchanged. `"trash"`
   * adds the TRIGGER CONTROLLER's own trash ("your trash", 108.2); with both
   * zones the board candidates come first, then the controller's trash, with
   * duplicate instance ids removed. `isValid` remains the single authority on
   * legality and must itself check the zone (355.9.a.1: a "unit" card in the
   * trash is a Unit card, not a board unit).
   *
   * Only a single-target shape (one group, countMin = countMax = 1) is wired
   * for trash today; multi-group / variable-count trash targeting fails loud
   * (UnsupportedRule) rather than silently enumerating the board.
   *
   * `"allTrashes"` is a SPELL-side pool (both players' trashes). The trigger
   * path does not enumerate it and rejects it fail-loud; the member exists on
   * this shared vocabulary only so a spell TargetSpec stays assignable here.
   *
   * B4 · E11 — LOCATION granularity. `"board"` (the default) means "any board
   * Unit", base and battlefield alike, and is UNCHANGED. `"base"` and
   * `"battlefield"` narrow that same pool to one board location, and `"all"`
   * is an explicit spelling of the full board. These exist because a printed
   * restriction like "a unit at a battlefield" previously had to be re-derived
   * inside `isValid` from a candidate list that had already lost the
   * distinction; the pool now carries it. A spec that omits `sourceZones` is
   * still exactly the pre-existing board pool.
   */
  sourceZones?: readonly ("board" | "trash" | "allTrashes" | "base" | "battlefield" | "all" | "runeBoard" | "legendZone")[];
  /**
   * Optional printed card-type restriction for this group ("a Unit card",
   * "a Spell card", …). Applies to candidates drawn from EITHER source zone
   * and is enforced at enumeration and at finalization. Omitted = no type
   * restriction (the default for every pre-existing triggered spec).
   */
  cardTypes?: readonly ("Unit" | "Spell" | "Gear" | "Rune" | "Legend")[];
  /**
   * 355.7 — what the candidates are. Absent / `"object"` = Game Objects (the
   * pre-existing board / trash pools, unchanged). `"player"` = a Player chosen
   * as "choose a player": candidates are the `player:<n>` ids from
   * target-selection.ts (never a CardInstance), enumerated over every player
   * and validated by `isValid`. Only a single-target shape (one group,
   * countMin = countMax = 1) is wired for players; `sourceZones`, `cardTypes`,
   * `excludeSource` and Deflect do not apply to a Player candidate. `"zone"`
   * (355.7) is not wired on the trigger path and fails loud at finalization.
   */
  targetKind?: "object" | "zone" | "player";
  isValidForMode?: (state: GameState, instanceId: string, mode: string, controllerId: PlayerId) => boolean;
  onlyForMode?: string;
  /** Validity predicate for a candidate instance id (or `player:<n>` id). */
  isValid: (
    state: GameState,
    instanceId: string,
    chosen: string[],
    controllerId: PlayerId,
    reflexiveReferents?: readonly string[],
  ) => boolean;
  /**
   * Battlefield chosen for the SAME ability ("… there", after "choose a
   * battlefield"). The predicate runs in addition to `isValid` and receives
   * the choice, which `isValid` cannot see (it has no battlefield parameter).
   *
   * Declared ⇒ the combined enumeration pairs each candidate with the
   * battlefield(s) it is legal at (never the full cartesian product), and
   * `finalizeTrigger` re-checks the pair so a target at the wrong battlefield
   * is rejected rather than silently accepted (355.9 / 403.2).
   */
  isValidAtBattlefield?: (
    state: GameState,
    instanceId: string,
    battlefieldIndex: number,
    controllerId: PlayerId,
  ) => boolean;
  /**
   * B1b — a Battlefield-sourced Score trigger whose printed target is "… here"
   * (e.g. Navori Fighting Pit's "buff a unit here"). The target pool is scoped
   * to the SOURCE battlefield, i.e. the one that Scored. `isValid` cannot see
   * the source (its signature carries no source parameter), so this flag tells
   * the trigger enumerator (actions.ts) and the finalize validator (triggers.ts)
   * to keep only candidates sitting at `entry.instanceId`'s battlefield — the
   * synthetic `bf:<index>` id the R2 battlefield trigger already uses.
   *
   * Data-only: no GameState field is added, and a spec that omits the flag is
   * byte-identical to before (the key is simply absent).
   */
  scopeToSourceBattlefield?: boolean;
  /**
   * Demolitionist, ven-080-166). `isValid` has no source parameter, so the
   * engine-side limit is expressed as data: the trigger enumerator
   * (actions.ts) and the finalize validator (triggers.ts) compare the
   * candidate's printed Energy cost with the source Unit's current effective
   * Might. A spec that omits the flag is byte-identical to before.
   */
  maxEnergyCostAtMostSourceMight?: boolean;
  /**
   * Swap Locations (Tideturner, ogn-199-298) — "a friendly unit" whose Location
   * must differ from the source's. `isValid` has no source parameter, so the
   * trigger enumerator (actions.ts) and the finalize validator (triggers.ts)
   * reject a candidate that shares the source's Location (355.4.a, applied at
   * selection). A spec that omits the flag is byte-identical to before.
   */
  differentLocationFromSource?: boolean;
  /**
   * Imposing Challenger (unl-105-219) — "an enemy unit here with less Might than me". `isValid` has no
   * source parameter, so the trigger enumerator (actions.ts) and the finalize validator (triggers.ts)
   * keep only a candidate whose CURRENT effective Might (143.2.c) is strictly less than the source
   * Unit's. Read at finalization; the resolve re-checks it (359.3.e.5). A spec that omits the flag is
   * byte-identical to before.
   */
  mightLessThanSource?: boolean;
  /**
   * Elder Dragon — "choose up to one <unit> at each location" (355.13 / 355.10).
   * The group holds at most one target per Location (each player's Base, and each
   * Battlefield, is its own Location); a second target at the same Location is
   * rejected at finalization and never enumerated. Meaningful with countMin 0;
   * `countMax` must cover every Location. A spec that omits the flag is
   * byte-identical to before.
   */
  onePerLocation?: boolean;
  /**
   * EVENT-SUBJECT BIND — the group's target is the SUBJECT of the triggering
   * event ("When you ready a friendly unit, give IT +1 [M]"; "When a friendly
   * unit attacks or defends alone, give IT +1 [M]"). The group is NOT a player
   * choice: the engine names `entry.eventSourceInstanceId`, the subject the
   * event already carries to the queue entry (`captureEventSource`), and
   * writes it into the ChainItem's `targetInstanceIds` so the effect reads it
   * exactly like any chosen target. If the subject is missing or no longer a
   * legal Board object, the ability has no legal choice and is removed (403.4)
   * — never a silent no-op and never a different unit. Only a single-group,
   * countMin = countMax = 1 shape is supported; any other shape fails loud at
   * finalization. Absent = the pre-existing player-chosen targeting path.
   */
  boundTo?: "eventSubject";
}

// ─── Cost within an instruction (rules 355.10.c.1 / 740.4.a.1) ─

/**
 * A "[do X] to [do Y]" cost: X is a cost WITHIN the instruction, not a target
 * (355.10.c.1). It is chosen AT RESOLUTION (`chooseInstructionCost`) and paid
 * when the effect resolves (740.4.a.1); the effect happens only if it is paid.
 * The choice of WHICH object pays never enters `targets` and is never declared
 * with the play action.
 *
 * Two kinds exist today:
 *  - `killFriendlyUnit` — "Kill a friendly unit to …" (Deathgrip).
 *  - `banishFromAnyTrash` — "… banish a card from any trash to …" (Gust Monk).
 *    The payer is a CARD in either player's Trash (108.2), not a board Unit;
 *    paying moves it to its owner's Banishment (428.1). The candidate pool is
 *    read from engine state at resolution, so an empty Trash is an ordinary
 *    "no legal payer" outcome — never an error.
 */
export interface InstructionCostSpec {
  kind: "killFriendlyUnit" | "banishFromAnyTrash" | "recycleFriendlyUnit";
  excludeSource?: boolean;
  optional?: boolean;
  /** Human-readable text of the cost, for logs. */
  description: string;
  /**
   * If true, the paying unit must not be one of the spell's chosen targets
   * ("… to give +Might to ANOTHER friendly unit"). Only meaningful for
   * `killFriendlyUnit` (a board Unit payer).
   */
  distinctFromTargets?: boolean;
}

// ─── Resolution Context ──────────────────────────────────────

export type ChosenCardsEffect = (state: GameState, controller: PlayerId, chosenIds: readonly string[]) => void;

export interface ResolveContext {
  state: GameState;
  item: ChainItem;
  /** Cards drawn/damaged this resolution (for tests and event logging). */
  rng: Rng | undefined;
  /** Log an event line for the replay trace. */
  log: (message: string) => void;
  /**
   * Named slots bound by compiled instructions (`bindAs`) during this
   * resolution (compiled-ir.ts `TargetRef` kind "slot"). Optional: absent for
   * every handler path, so existing resolutions are unaffected.
   */
  slots?: Record<string, string[]>;
}

// ─── Card Definition ─────────────────────────────────────────

export interface DeflectAuraSpec {
  amount: number;
  /**
   * - "friendlyUnits": every friendly Unit (controller's Units).
   * - "otherFriendlyUnitsAtSourceBattlefield": other friendly Units at the source's Battlefield.
   * - "friendlyGear": every Gear the source's controller controls (Base, Battlefield, Deploy Gear).
   *   The source itself counts when it is a Gear ("Your gear have [Deflect]").
   */
  scope: "friendlyUnits" | "otherFriendlyUnitsAtSourceBattlefield" | "friendlyGear";
}

export interface AssaultAuraSpec {
  /** Assault Value granted per source (807.2 — summed across sources). */
  amount: number;
  /** "friendly Units here": the source's own Battlefield, same controller. */
  scope: "friendlyUnitsAtSourceBattlefield";
  /**
   * ogn-015-298). When true the aura's own source is not a recipient; absent
   * = the pre-existing behaviour ("friendly units here", source included,
   * e.g. Banner of Conquest).
   */
  excludeSource?: boolean;
}

/** Static Shield Aura (814.2): "Friendly units here have [Shield X]." */
export interface ShieldAuraSpec {
  /** Shield Value granted per source (814.2 — summed across sources). */
  amount: number;
  /** "friendly Units here": the source's own Battlefield, same controller. */
  scope: "friendlyUnitsAtSourceBattlefield";
  /**
   * PRIM1 — "OTHER friendly units here have [Shield]." (Taric Protector,
   * ogn-074-298). When true the aura's own source is not a recipient (355.9.b,
   * the same contract as `AssaultAuraSpec.excludeSource`). Absent = the
   * pre-existing behaviour ("friendly units here", source included).
   */
  excludeSource?: boolean;
}

/**
 * One "[Level N][>] <effect>" static-Might clause (rule 824).
 *
 * Round 18 Stream A implements ONLY the static Might branch: while the card's
 * controller has at least `atLeast` XP, the card has `amount` additional Might
 * (824.1.b.1: "While you have [N] or more XP, this card gains '[Text]'").
 * Multiple entries on one card model multiple printed Level clauses and are
 * summed in printed order. The gate is re-evaluated on every effectiveMight()
 * call, so gaining/losing XP takes effect immediately (824.1.c / 824.1.d) —
 * there is no cached activation state.
 *
 * Deliberately NOT modelled by this field: the Level keyword's Deflect,
 * Ganking, enters-ready and cost branches. Those remain unimplemented and a
 * card needing them must not claim full Level support.
 */
export interface LevelMightSpec {
  /** Minimum XP the controller must have (824.1.c, inclusive). */
  atLeast: number;
  /** Signed Might delta applied while the threshold is met. */
  amount: number;
}

/**
 * Round 19 Stream B — "[Level N][>] I have [Deflect X]" (rule 824 + 809).
 *
 * While the card's CONTROLLER has at least `atLeast` XP the card has `amount`
 * additional Deflect (824.1.b.1 / 824.1.c), summed with printed, temporary and
 * aura Deflect exactly like any other Deflect source (809.2). The gate is read
 * live on every `deflectValueWithAuras` call, so XP gain/loss applies at once
 * (824.1.d) with no cached activation state.
 */
export interface LevelDeflectSpec {
  /** Minimum XP the controller must have (824.1.c, inclusive). */
  atLeast: number;
  /** Deflect amount granted while the threshold is met (809.1). */
  amount: number;
}

/**
 * Round 19 Stream B — "[Level N][>] I have [Ganking]" (rule 824 + 810).
 *
 * `levelGanking` is the XP threshold at which the Unit gains Ganking. Read live
 * through `actions.ts::hasGanking`, the single helper used by both the move
 * enumeration and the move validation, so the two can never diverge.
 */
export type LevelGankingThreshold = number;

/**
 * Round 19 Stream B — "[Level N][>] I enter ready." (rule 824 + 143.4).
 *
 * `levelEntersReady` is the XP threshold at which the entry state becomes
 * READY instead of the default exhausted entry. Evaluated once, at the moment
 * the Unit becomes a board object (the entry state is not a trigger).
 */
export type LevelEntersReadyThreshold = number;

/**
 * Round 53 WP-B — a condition-gated "I enter ready." entry-state replacement
 * (rule 143.4), distinct from the unconditional `entersReady` flag and from the
 * XP-gated `levelEntersReady`.
 *
 * The vocabulary is a closed union on purpose: every member must have a runtime
 * implementation in `actions.ts::applyPlayUnit` (via
 * `battlefield-control.ts::entersReadyConditionMet`), so a card cannot declare a
 * condition the engine silently ignores.
 *
 *  - "opponent-controls-battlefield" — "If an opponent controls a battlefield,
 *    I enter ready." (Vayne - Hunter, ogn-035-298). Read live from
 *    `BattlefieldState.controllerId` at the moment the Unit becomes a board
 *    object, never cached.
 *  - "you-control-no-other-units" — "I enter ready if you control no other
 *    units." (Disposal Expert, rad-093-167). The played card is not yet on the
 *    Board when the entry state is decided, so every controlled Board Unit is
 *    an "other" unit.
 *  - "hand-at-most-2" — "If you have two or fewer cards in your hand, I enter
 *    ready." (Dunebreaker, sfd-027-221). Read from the controller's hand at the
 *    moment the Unit becomes a board object; the played card has already left
 *    the hand, so it does not count itself.
 */
export type EntersReadyCondition =
  | "played-to-battlefield"
  | "opponent-controls-battlefield"
  | "you-control-no-other-units"
  | "hand-at-most-2"
  /** R85 batch23 — "I enter ready if you have two or more other units in your base." (Xin Zhao, Vigilant, sfd-176-221). */
  | "two-other-units-in-base"
  /** R85 batch23 — "I enter ready if you control another Dragon." (Direwing, sfd-094-221). */
  | "control-another-dragon"
  /**
   * R85 batch24 — "I enter ready if you have a card with my name in your
   * trash." (Shadow Assassin, ven-013-166). The condition needs the played
   * card's NAME, so `entersReadyConditionMet` receives the source `entityId`
   * as an extra argument; the trash pool is the controller's own.
   */
  | "card-with-my-name-in-trash"
  /**
   * R86 — "If a friendly unit died during your Beginning Phase this turn, I
   * enter ready." (Shadow Watcher, unl-037-219). Read from the controller's
   * per-turn Beginning Phase death record (`PlayerState.unitDiedInBeginningPhaseThisTurn`).
   */
  | "friendly-unit-died-in-beginning-phase"
  /**
   * F-B — "If a unit died this turn, I enter ready." (Towering Pairofant, unl-008-219).
   * Any Unit, either side; read from the this-turn ledger (turn-ledger.ts).
   */
  | "unit-died-this-turn"
  /**
   * TURN-HISTORY — "If a friendly unit or gear died this turn, I enter ready." (Lingering Animus,
   * rad-005-167). The controller's own Unit and Gear death counts (turn-ledger.ts).
   */
  | "friendly-unit-or-gear-died-this-turn"
  /**
   * PRIM1 — "If an opponent controls a stunned unit, I cost [2] less and enter
   * ready." (Monch, unl-035-219). Read live from every face-up Unit an opponent
   * controls (Base or Battlefield): `CardInstance.stunned` (424.1).
   */
  | "opponent-controls-stunned-unit"
  /**
   * PRIM1 — "If your score is not within 3 points of the Victory Score, I enter
   * ready." (Corrupted Dragon, ven-091-166). Live `PlayerState.points` read
   * through `victory.ts::isScoreNearVictory` (within 3), negated.
   */
  | "controller-score-not-within-3"
  /**
   * PRIM1 — "If an opponent's score is within 3 points of the Victory Score, I
   * enter ready." (Leona - Zealot, ogn-079-298). Same read as
   * `victory.ts::opponentScoreNearVictory` (within 3).
   */
  | "opponent-score-within-3"
  /**
   * PRIM1 — "I enter ready if you control another Mech." (Breakneck Mech,
   * sfd-071-221). "Another" is automatic: the played card is not yet on the
   * Board. Mech identity per 187.4 (`unit-identity.ts::isMechIdentity`).
   */
  | "control-another-mech";

/**
 * Round 19 Stream B — "[Level N][>] I cost [X] less." (rule 824 + 356.1).
 *
 * Only the HIGHEST met threshold applies: the printed form of a multi-clause
 * cost card is a chain ending in "…less INSTEAD" (e.g. Master Yi Unstoppable:
 * [Level 3] 2 Energy + 1 Power less / [Level 6] 4 Energy + 2 Power less
 * instead), so a lower met clause is superseded, never added. When several
 * entries share the highest met threshold they are still resolved by printed
 * order (first wins) — the data model has no other way to express a tie.
 *
 * Reductions clamp at zero on each component: a cost can never go negative
 * (131.2.a). Only Units consult this field (spell/gear play costs are not
 * modelled by `unitPlayCostFor`).
 */
export interface LevelCostSpec {
  /** Minimum XP the controller must have (824.1.c, inclusive). */
  atLeast: number;
  /** Energy reduction while this entry is the highest met threshold. */
  energy?: number;
  /** Power reduction while this entry is the highest met threshold. */
  powerAmount?: number;
  /**
   * Domain whose Power the reduction applies to. When present and the printed
   * cost's Domain differs, the Power component is NOT reduced (the Energy
   * component still is). Absent = reduce the printed Domain's Power.
   */
  powerDomain?: string;
}

/**
 * Round 53 WP-B — condition-gated cost reduction on the EXISTING cost model.
 *
 * This is the conditional sibling of `LevelCostSpec`: it does not introduce a
 * new cost system, it only supplies a reduction the play-cost helper applies
 * once the named condition holds. The reduction clamps at zero per component
 * (131.2.a), and the Power component is only reduced when its Domain matches
 * the printed Power cost (same rule as the Level clause).
 *
 * `kind` is a closed union: every member must have a runtime implementation in
 * `actions.ts::conditionalCostReductionFor`, so a card cannot declare a
 * condition the engine silently ignores.
 *
 *  - "you-control-battlefield-with-exactly-units" — "I cost … less if you
 *    control a battlefield with exactly two units there." (Keeper of Law,
 *    ven-119-166). Evaluated live through
 *    `battlefield-control.ts::controlsBattlefieldWithExactly`.
 */
export type ConditionalCostReduction =
  | {
      kind: "you-control-battlefield-with-exactly-units";
      /** N in "exactly two units there" (rule 471-style count of YOUR units there). */
      units: number;
      /** Energy reduction while the condition holds. */
      energy?: number;
      /** Power reduction while the condition holds. */
      powerAmount?: number;
      /** Domain whose Power is reduced; absent = the printed Power Domain. */
      powerDomain?: string;
    }
  | {
      /**
       * to a minimum of [1]." (Battering Ram, sfd-012-221). The count is the
       * existing `PlayerState.cardsPlayedThisTurn` ledger filtered to the
       * current turn; the cost never drops below `minimumEnergy` (131.2.a).
       */
      kind: "per-card-played-this-turn";
      energyPerCard: number;
      minimumEnergy: number;
    }
  | {
      /**
       * Sunderer, ogn-195-298). Counts the controller's own Trash; the Energy
       * component clamps at zero (131.2.a). The Power component is untouched.
       */
      kind: "per-card-in-trash";
      energyPerCard: number;
    }
  | {
      /**
       * Surge, sfd-076-221). The condition is read live (187.4: printed Mech
       * or any token/tag carrying "Mech") by
       * `cost-modification.ts::costReductionFor`, which the spell enumeration,
       * validation and payment paths share. Energy-only (356.4.c.1), clamped
       * at zero (131.2.a).
       */
      kind: "you-control-mech";
      /** Energy reduction while a friendly Mech is on the Board. */
      energy: number;
    }
  | {
      /**
       * Vendetta "[Empowered]" read — "This costs [2] less if you control
       * something that's [Empowered]." (Shock Blast, ven-059-166). Read live by
       * `cost-modification.ts::costReductionFor`: any Board object you control
       * holds the Empowered status (443.2). Energy-only (356.4.c.1), clamped at
       * zero (131.2.a).
       */
      kind: "you-control-empowered";
      /** Energy reduction while a friendly Empowered object is on the Board. */
      energy: number;
    }
  | {
      /**
       * trash." (Shadowblade Lurker, ven-096-166). Counts cards in the
       * controller's own Trash whose canonical printed name equals this
       * definition's `name` (the same-name helper lives in
       * `cost-modification.ts`); the Energy component clamps at zero
       * (131.2.a). The Power component is untouched.
       */
      kind: "per-card-with-name-in-trash";
      energyPerCard: number;
    }
  | {
      /**
       * ogn-012-298). Legion is "you've played another card this turn"
       * (135.2.e.7.a); the count comes from the existing
       * `legion.ts::legionConditionMet`. Components clamp at zero (131.2.a);
       * the Power component is reduced only when its Domain matches.
       */
      kind: "legion";
      energy?: number;
      powerAmount?: number;
      powerDomain?: string;
    }
  | {
      /**
       * Victory Score, this costs [2] less." (Find Your Center, ogn-047-298).
       * Read live from every opponent's `PlayerState.points` through
       * `victory.ts::opponentScoreNearVictory`; Energy-only (356.4.c.1),
       * clamped at zero (131.2.a).
       */
      kind: "opponent-score-near-victory";
      energy: number;
      within: number;
    }
  | {
      /**
       * PRIM1 — "If an opponent controls a stunned unit, I cost [2] less and
       * enter ready." (Monch, unl-035-219). Read live from the opponents' face-up
       * Units (`CardInstance.stunned`, 424.1) through
       * `battlefield-control.ts::opponentControlsStunnedUnit`; Energy-only
       * (356.4.c.1), clamped at zero (131.2.a).
       */
      kind: "opponent-controls-stunned-unit";
      energy: number;
    }
  | {
      /**
       * G1-E — Level-gated Energy reduction on a SPELL ("[Level 6][>] This costs
       * [2] less. [Level 11][>] This costs [4] less instead."; Concentrate
       * unl-035-219). Each tier applies while the controller has at least
       * `atLeast` XP (824.1.c, inclusive); only the HIGHEST met tier applies
       * ("instead", 824.1). Read live by cost-modification.ts::costReductionFor;
       * Energy-only (356.4.c.1), clamped at zero (131.2.a).
       */
      kind: "xp-level-tiers";
      tiers: readonly { atLeast: number; energy: number }[];
    };

/**
 * R85 — one declared mode of a choose-one spell (see `CardDefinition.modes`).
 * `id` is the string carried on `playCard.chosenMode` / `ChainItem.chosenMode`.
 */
export interface CardMode extends Pick<CardDefinition, "requiresChainTarget" | "chainTargetCountMin" | "chainTargetCountMax" | "validateChainTarget"> {
  id: string;
  requiresMoveDestination?: true;
  /** Target groups for this mode only (355.8 / 355.9). */
  targets: TargetSpec[];
  /** Execute this mode's rules text at resolution (158.1 / 383.2.b). */
  resolve: (ctx: ResolveContext) => void;
  /**
   * Card Factory — this mode's declared effect list (card-effects-spec.ts,
   * built by `declarativeModalCard`). Then `targets` is exactly its chosen group
   * and `resolve` the shared interpreter over it. Absent ⇒ hand-written mode;
   * hash-neutral (an absent key is not part of definitionData).
   */
  effects?: readonly EffectSpec[];
}

/**
 * XCOST-1 — declarative shape of a Spell's "Pay any amount of <Power>" cost
 * (`CardDefinition.xCost`). Power only: the printed resource is Power, and
 * `domain` is the Domain whose Power pays it ("Universal" = any Rune, 163.2.b).
 */
export interface SpellXCostSpec {
  kind: "power";
  min: 0;
  domain: "Universal";
}

/**
 * XCOST-REBUILD — the X is chosen and paid at SETTLEMENT (204.3.a), so this guard no longer
 * reflects a price problem. It stays fail-closed: no off-playCard route has a rules ruling yet
 * for an X Spell (e.g. whether "ignoring its cost" waives the X cost), so such a route refuses loudly.
 */
export function refuseXSpellOffPlayCard(def: CardDefinition | undefined, path: string): void {
  if (def !== undefined && def.xCost !== undefined) {
    throw new Error(
      `${def.name}: ${path} is not ruled on for an X Spell's settlement X (204.3.a) — refused, fail-closed`,
    );
  }
}

export interface PrintedRegistration {
  entityId: string;
  name: string;
  profile: "default" | "rad";
  type: "Unit" | "Spell" | "Gear" | "Battlefield";
  domains: string[];
  energy: number | null;
  power: number | null;
  unitMight: number | null;
  equipmentMightBonus: number | null;
  rulesText: string;
  equipmentEffect: string | null;
  printingIdForText: string;
  printingIds: string[];
}

export interface CardDefinition {
  asSeenFromDeck?: { banishToPlay: NonNullable<import("./play-instruction.js").ZonePlayInstruction["alternateCost"]> };
  payAnyPowerAtPlay?: true;
  chosenTargetEnergyReduction?: (state: GameState, player: PlayerId, chosen: readonly string[]) => number;
  optionalCostDiscount?: "energy-or-rainbow";
  linksBanishedCards?: boolean;
  deckScopedBinding?: true;
  facedownPlay?: { unitPlayAtChosenField?: true; targetsChosenField?: true; offFieldTargetIndices?: readonly number[] };
  additionalFacedownSlotsHere?: number;
  registrationOnly?: {
    status: "NOT_IMPLEMENTED";
    implemented: false;
    publicActionVerified: false;
    hasHandler: false;
    printed: PrintedRegistration;
  };
  /**
   * M2 — "Your <kind> effects (for <kind>ing here) trigger an additional time."
   * Each declaration, while its source is a Unit/Gear on the Board, adds ONE
   * extra copy of every qualifying trigger of its controller (multiple sources
   * accumulate). `scope: "here"` requires the event to occur at the source's
   * own Battlefield (or, for a Deathknell, the Base it died in);
   * `"global"` has no location restriction. Triggers of any source (Unit, Gear,
   */
  extraTriggers?: { kind: "conquer" | "hold" | "deathknell"; scope: "here" | "global" }[];
  /**
   * BATCH-7A (Endless Riches): static "Skip your Draw Phase." While a Gear (or
   * other permanent) with this flag is on its controller's Board, that
   * controller's Draw Phase is replaced with nothing (444.1.b /
   * 444.2 / 444.4). Read live from the Board by turn.ts each turn start —
   * never a one-shot flag; the opponent is unaffected. Absent = no skip
   * (hash-neutral for every other card).
   */
  skipsControllerDrawPhase?: boolean;
  grantsControllerTrashPlay?: boolean;
  mustBeAssignedCombatDamageLast?: true;
  /**
   * Elder Dragon (142.4.c) — "Any amount of your damage is enough to kill enemy
   * units." While a Board Unit with this flag is controlled by P, a unit whose
   * controller is not P is lethal once it has marked damage that P was responsible
   * for (threshold 1 instead of its Might). A static, read live from the Board by
   * `effects.ts::isLethal`; the flag is also the setup trigger for the damage
   * ledger (`GameState.damageLedgerActive`). Absent = no override (hash-neutral).
   */
  lethalDamageOverride?: boolean;
  /** Legacy registered handlers use entity#rev0 until an explicit revision is supplied. */
  rulesRevisionId?: string;
  /** CardEntity.entityId this definition implements (rules entity key). */
  entityId: string;
  /** Display name (from the base printing). */
  name: string;
  /**
   * Card type. "Battlefield" is the B1a addition: a Battlefield is NOT a board
   * CardInstance (BattlefieldState carries only `cardEntityId` + `index`, never
   * an `instanceId`), so a Battlefield definition is a metadata/effect carrier
   * only — its static aura is read by the aura/keyword primitives keyed on
   * `BattlefieldState.cardEntityId`, and it is never played or resolved on the
   * Chain. It is registered in the separate `battlefieldRegistry`, not the
   * global `registry`, so `allCardDefinitions()` (the playable-card census) is
   * unchanged.
   */
  cardType: "Spell" | "Unit" | "Gear" | "Other" | "Battlefield" | "Legend";
  /**
   * Fail-closed marker (P1). A card with no printed abilities that is genuinely
   * vanilla declares `vanilla: true` explicitly. Absence is NOT vanilla: an
   * unregistered card is rejected with UnsupportedCard in production, never
   * silently played as a plain body.
   */
  vanilla?: true;
  /** Rule 159.2 timing keywords (spells only). */
  timing?: SpellTiming[];
  grantsControllerSpellsReactionInShowdown?: boolean;
  suppressesFriendlyTemporaryHere?: boolean;
  electedGearDiscountAtBattlefield?: { energy: number; power: number };
  facedownDeflectPayment?: true;
  /**
   * for the card's whole existence on the Chain. `effects.ts::counterChainItem`
   * refuses such a target and writes no counter record. Absent = counterable.
   */
  uncounterable?: boolean;
  /** Printed play cost (rules 131/356.1 base cost). */
  cost: CostSpec;
  /**
   * XCOST-1 — a Spell whose printed cost is "Pay any amount of <Power>" (204.3):
   * the amount X is chosen by the player when the spell is PLAYED (356.1), paid
   * once on top of the base cost, and carried on the Chain Item (`ChainItem.x`,
   * 204.3.a) so resolution reads the amount actually paid. Absent for every
   * other card, whose play action must then carry no `x`.
   */
  xCost?: SpellXCostSpec;
  /**
   * Printed "I enter ready." entry-state replacement (rule 143.4: a Unit
   * normally enters exhausted). When true, the play path places the Unit
   * READY instead of exhausting it. This is the entry state itself — not a
   * post-entry "ready me" trigger (416.1) — so it applies to a Unit played
   * from hand OR from the Champion Zone (108.3.d). Absent/false keeps the
   * default exhausted entry for every other Unit.
   */
  entersReady?: boolean;
  enterNewBattlefieldIfAbsent?: string;
  entryReadyPayment?: { condition: "played-spell-this-turn"; powerDomain: string };
  /**
   * Round 53 WP-B — condition-gated "I enter ready." (rule 143.4). Evaluated
   * ONCE when the Unit is placed, alongside `entersReady` / `levelEntersReady`
   * / paid [Accelerate]; any true source makes the entry state READY. Read
   * live from engine state, never cached. A closed vocabulary — see
   * `EntersReadyCondition`.
   */
  entersReadyIf?: EntersReadyCondition;
  /**
   * Batch C — "I enter ready if you showed off." (832.1.c.1 + 369.3 entry replacement; Incorrigible
   * Construct). Read ONCE at placement from the play action's LOCKED Show Off records
   * (`action.showOffRecords`, non-empty = showed off). Never a post-entry ready trigger.
   */
  entersReadyIfShowedOff?: boolean;
  /**
   * Round 45 WP-B — "I can't be readied." (rules 416.1.b / 415.1.c). // RULE-DELETED-IN-1.5: 待语义复核
   *
   * Static, continuous restriction on a PERMANENT on the board: every Ready
   * attempt (the readyUnit effect, the Awakening Phase ready-all) is ignored,
   * and the object keeps its current Exhausted/Ready state. It is NOT a
   * one-shot replacement effect and it does NOT force the object to become
   * Exhausted — an object that is already Ready simply stays Ready.
   *
   * Only READY actions are blocked. A zone change that produces a new object
   * (124.1: return to hand / trash / deck) still resets `exhausted` to false
   * as part of that new object's initial state; that reset is not a Ready
   * action (416.1 is an action on a Board object). Likewise a Unit's normal
   * exhausted entry (143.4) is untouched.
   *
   * This is a RUNTIME semantic (read on every Ready attempt), so it stays
   * inside the definition hash chain (compiled-execution.definitionData) —
   * NO NON_SEMANTIC_DEFINITION_KEYS entry. Two configs that differ only in
   * this flag must not share a bindingId.
   */
  cannotBeReadied?: boolean;
  preventsReadyAtBattlefield?: (source: CardInstance, recipient: CardInstance, cause?: InstructionSource) => boolean;
  opponentsPlayUnitsOnlyToBaseAtBattlefield?: boolean;
  /**
   * A static restriction on the Standard Move: the source may still move to a
   * Battlefield (144.4.a) and may be moved by an effect, but the move
   * enumeration never offers `destination: "base"` and validation rejects it
   * (144.4.b).
   */
  cannotMoveToBase?: boolean;
  /**
   * (Aspirant's Climb, Battlefield static, 812.1/812.2). The amount added to
   * the Victory Score (487.3) while this Battlefield is in play. Read live by
   * `victory.ts::victoryScoreFor`; only 0 or 1 is legal per definition.
   */
  victoryScoreModifier?: number;
  activatedDiscountHere?: {
    keyword: string;
    sourceType: CardDefinition["cardType"];
    friendlyOnly: boolean;
    energyOrPower: number;
  };
  preventsOpponentPointGainAtBattlefield?: boolean;
  drawInsteadOfScorePointThroughOwnTurn?: number;
  channelPhaseCapAtBattlefield?: number;
  channelExtraExhausted?: number;
  /**
   * sfd-014-221). A board-wide static prohibition while this permanent is on
   * the Board: the Standard Move never offers `destination: "base"` for ANY
   * Unit, and validation rejects it. Read live by
   * `battlefield-control.ts::unitCannotMoveToBase`.
   */
  allUnitsCannotMoveToBase?: boolean;
  /**
   * ogn-295-298). A Battlefield-scoped static prohibition: a Unit whose
   * current Location is this Battlefield can still move to another
   * Battlefield (with Ganking) but never to its Base (144.4.b).
   */
  unitsCannotMoveFromHereToBase?: boolean;
  /**
   * A Battlefield-scoped static prohibition read by
   * `actions.ts::canPlayUnitToBattlefield`; it removes this Battlefield from
   * every Unit play's location choices, for both players.
   */
  unitsCannotBePlayedHere?: boolean;
  /**
   * (Ol' Poro, ogn-119-298). The value is the FIRST own turn the card may be
   * played (4 for the printed text). "Your Nth turn" is derived from
   * `GameState.firstPlayerId` + `turnCount` and read by both the play
   * enumeration and validation through `actions.ts::ownTurnNumber`.
   */
  playableFromOwnTurn?: number;
  /**
   * sfd-047-221). Read by `buffs.ts::buffUnit` immediately after the [Buff]
   * resource is applied; a Unit that already had a buff is unchanged (427.1.b
   * no stacking) and therefore does not ready.
   */
  readyWhenBuffed?: boolean;
  /**
   * sfd-171-221). While a permanent with this flag is on the controller's
   * board, every token that controller creates enters READY instead of the
   * default exhausted entry (184.1).
   */
  tokensEnterReady?: boolean;
  /**
   * ogn-011-298). While a permanent with this flag is on the controller's
   * board, every OTHER friendly Unit played (and every Unit token that
   * controller creates) enters READY instead of the default exhausted entry
   * (143.4 / 184.1). The source itself is never affected ("other"): the entry
   * state of the source is decided before it becomes a board object, so it
   * cannot see its own aura.
   */
  otherFriendlyUnitsEnterReady?: boolean;
  /**
   * LEGEND-25 — "[Level N][>] Your units enter ready." (Master Yi - Wuju Master,
   * unl-191-219). The XP threshold N of a Legend's friendly entry-ready aura: while
   * the controller of the Legend has N or more XP (824.1.b.1 / 824.1.c), every
   * friendly Unit that ENTERS (play, token, trash, facedown, zone) enters READY
   * (143.4 / 369.3). Read at the moment of entry by battlefield-control.ts::
   * friendlyUnitsEnterReadyFor, never retroactively: a Unit that entered before the
   * XP was reached keeps its entry state. Unlike `otherFriendlyUnitsEnterReady`
   * this is XP-gated and is not a Board-wide flag.
   */
  friendlyUnitsEnterReadyMinXp?: number;
  /**
   * P1a — "Other units enter ready." (Firebrand Raider#3, rad). Like
   * `otherFriendlyUnitsEnterReady` but for EVERY player's Unit, token included.
   * "Other" is by instanceId: the source is never its own recipient. Read by
   * entry-ready.ts (369.3 entry replacement).
   */
  allUnitsEnterReady?: boolean;
  /**
   * P1a — "Units you play to battlefields you control enter ready." (The Exile,
   * rad). Read at entry by entry-ready.ts: only Units PLAYED (viaPlay) by the
   * Legend's controller to a battlefield that controller controls at entry.
   * Base, opposing and uncontrolled battlefields do not count.
   */
  unitsPlayedToControlledBattlefieldEnterReady?: boolean;
  /**
   * P1a — "Units don't ready during the Awaken Phase." (Firebrand Raider#4,
   * rad). While a face-up permanent with this flag is on the Board, the Awaken
   * Phase readies no Unit of any player (the source included). Rune, Legend and
   * Gear readies are unaffected, and effect readies are never blocked.
   */
  unitsDontReadyInAwaken?: boolean;
  /** Optional Repeat additional cost (rule 820), if the card has [Repeat]. */
  repeatCost?: CostSpec;
  repeatCosts?: readonly Pick<CostSpec, "energy" | "powerAmount" | "powerDomain" | "powerDomains">[];
  distinctRepeatModes?: boolean;
  /**
   * [Legion][>] alternate play cost from Trash (rule 135.2.e.7.a / 727.1.b).
   *
   * When present, the card may be played from the controller's Trash via
   * `playFromTrash` for THIS cost instead of its base `cost`, provided the
   * Legion condition is met (another card was played this turn by the same
   * player). Absent on every other card — the `playFromTrash` action is
   * never enumerated or accepted for a card that omits this field.
   *
   * Semantics:
   *  - Replaces the entire base cost (Energy + Power); existing cost
   *    reductions do NOT apply to the trash-play cost in this slice.
   *  - Unit goes directly to a Battlefield (no Chain entry, same as a hand
   *    play of a Unit).
   *  - Triggers `unitPlayed` and `markCardPlayed` identically to a hand play.
   *
   * First consumer: Undying Legion (unl-025-219) — 3 Energy + 1 Fury.
   */
  trashPlayCost?: CostSpec;
  /**
   * Gear attach data (MVP slice — Guardian Angel). Present iff this definition
   * implements a Gear with attach support (rules 818.1.c.2, 137/150.2, 434).
   */
  gear?: GearDefinitionData;
  preventsEnemyEffectMovesOfBearer?: true;
  bearerSharesHoldAndConquer?: true;
  empowerStackLimit?: number;
  opposingSpellSurcharge?: { energy: number; universalPowerWhileEmpowered?: number; power?: number; whileInCombat?: true };
  friendlySpellTargetDiscount?: "chooseSelf" | "chooseUnitHere";
  showdownReactionPlaySurcharge?: number;
  playEnergyDiscount?: {
    source: "self" | "friendlyBoard" | "friendlyBattlefield";
    cardType: "Unit" | "Spell";
    tag?: string;
    from?: "outsideOwnHand" | "ownTrash";
    keyword?: "Flow";
    perExhaustedFriendlyUnit?: true;
    whileInCombat?: true;
    power?: number;
    energy: number;
    minimumEnergy: number;
  };
  /**
   * Static Deflect Aura (Round 14 Stream B).
   * Grants Deflect to friendly units while on the board according to scope:
   * - "friendlyUnits": all friendly units (excluding source itself, unless printed).
   * - "otherFriendlyUnitsAtSourceBattlefield": other friendly units at the source's battlefield.
   */
  deflectAura?: DeflectAuraSpec;
  /**
   * Static Assault Aura (RAD Banner of Conquest, rev. 2026-11-02 card-face).
   * "Friendly units here have [Assault N]." Read live by
   * `effects.ts::assaultValue`: while the source sits at a Battlefield, every
   * friendly Unit at that Battlefield has `amount` extra Assault Value
   * (807.1.b / 807.2). Derived on read — never written to `modifiers`.
   */
  assaultAura?: AssaultAuraSpec;
  /**
   * P1b-2a (Lucian Purifier, sfd-183-221 Legend) — "Your Equipment each give [Assault]."
   * Read live by `effects.ts::assaultValue` while the declaring Legend sits in its controller's
   * Legend Zone: EACH attached Equipment controlled by that player gives its bearer
   * `equipmentGrantsAssault` Assault (summed per Equipment, 807.2). Only the Equipment's
   * CONTROLLER matters, never the bearer's controller. Derived on read; nothing is stored.
   */
  equipmentGrantsAssault?: number;
  /**
   * G2 — "I have [Assault] equal to the number of …" (Ancient Warmonger, Repair Specialist).
   * Read live by `effects.ts::assaultValue` through `primitives-g2.ts::assaultCountTotal`;
   * the amount is counted from the Board on every read (807.2), never stored.
   */
  assaultCount?: import("./primitives-g2.js").AssaultCountSpec;
  /**
   * Static Shield Aura (R85 batch 17, Hunting Blind rad-044-167).
   * "Friendly units here have [Shield 2]." Read live by
   * `shield.ts::shieldValue` while the source sits at a Battlefield: every
   * friendly Unit at that Battlefield sums `amount` extra Shield Value (814.2).
   * Derived on read — never written to `modifiers`.
   */
  shieldAura?: ShieldAuraSpec;
  /**
   * Printed "[Level N][>] I have +X [M]" static Might clauses (rule 824).
   *
   * Each entry is evaluated against the controller's CURRENT XP inside
   * effectiveMight() — the single Might computation — so XP changes are
   * reflected immediately and no activation state is stored. Entries stack.
   *
   * Scope limit (Round 18 Stream A): only the static Might branch of Level is
   * implemented. Level-gated Deflect / Ganking / enters-ready / cost clauses
   * are NOT represented here; a definition that prints them must leave the
   * corresponding gap in `supportNotes`.
   */
  levelMight?: LevelMightSpec[];
  /**
   * Round 41 WP-B — "I have +N [M] for each friendly gear" (Ornn, Forge God).
   * Added to effectiveMight() as N × gear.ts::friendlyGearCount (attached and
   * unattached Gear the controller has). Read live; never cached. This is a
   * RUNTIME semantic, so it stays inside the definition hash chain.
   */
  mightPerFriendlyGear?: number;
  /**
   * ogn-028-298). Added to effectiveMight() as N × the controller's current
   * score (`PlayerState.points`). Read live on every call; never cached, so a
   * score change is reflected immediately. This is a RUNTIME semantic, so it
   * stays inside the definition hash chain.
   */
  mightPerPoint?: number;
  /**
   * battlefield." (Sett rad-183-167). Added to effectiveMight() as N × the
   * number of friendly Units with a [Buff] resource at the source's own
   * Battlefield (the Base and other Battlefields never count). Read live;
   * never cached. This is a RUNTIME semantic, so it stays inside the
   * definition hash chain.
   */
  mightPerBuffedFriendlyUnitAtBattlefield?: number;
  /**
   * at my battlefield, I have +X [M]." (Steadfast Outrider rad-128-167).
   *
   * Derived on every `effectiveMight` read: counts other friendly Units and
   * Gear whose effective location is the source's own Battlefield (Deploy Gear
   * in `bf.deployGears` plus Gear attached to a Unit there). The Base and other
   * Battlefields never count. Never stored.
   */
  mightIfOtherFriendlyAtBattlefield?: {
    atLeast: number;
    amount: number;
    includeGear?: boolean;
  };
  /**
   * battlefield, I have +X [M]." (Overloaded Traveler rad-072-167).
   *
   * Read live from `BattlefieldState.deployGears` at the source's own
   * Battlefield. Never stored.
   */
  mightWhileFriendlyDeployGearAtBattlefield?: number;
  /**
   * Round 19 Stream B — "[Level N][>] I have [Deflect X]" clauses (rule 824 +
   * 809). Summed into `deflect.ts::deflectValueWithAuras` while the
   * controller's XP meets each entry's threshold. Read live; never cached.
   */
  levelDeflect?: LevelDeflectSpec[];
  /**
   * Round 19 Stream B — "[Level N][>] I have [Ganking]" (rule 824 + 810). The
   * Unit has Ganking while its controller has at least this XP. Read through
   * `actions.ts::hasGanking`, which both move enumeration and move validation
   * use (the two must never diverge).
   */
  levelGanking?: LevelGankingThreshold;
  /**
   * Round 19 Stream B — "[Level N][>] I enter ready." (rule 824 + 143.4). The
   * entry state is READY while the controller has at least this XP; below it
   * the ordinary exhausted entry (143.4) applies.
   */
  levelEntersReady?: LevelEntersReadyThreshold;
  /**
   * Round 19 Stream B — "[Level N][>] I cost … less." clauses (rule 824 +
   * 356.1). Only the highest met threshold applies (the printed "…less
   * instead" chain), applied inside `actions.ts::unitPlayCostFor` so
   * enumeration, validation and apply all see the same total.
   */
  levelCost?: LevelCostSpec[];
  /**
   * Round 53 WP-B — a condition-gated Energy/Power reduction applied to the
   * printed Unit play cost inside `actions.ts::unitPlayCostFor`, so the legal
   * action enumeration, validation and payment all observe the same total by
   * construction. A closed vocabulary — see `ConditionalCostReduction`.
   */
  costReductionIf?: ConditionalCostReduction;
  /**
   * TURN-HISTORY — "If you've <fact> this turn, I have +N [M]." Read live on every `effectiveMight`
   * read from the controller's this-turn ledger (turn-ledger.ts::turnLedgerCount); never stored.
   * Closed fact vocabulary (`TurnLedgerFact`); `atLeast` ≥ 1, `amount` ≥ 1, both integers.
   */
  mightIfTurnLedger?: { fact: TurnLedgerFact; atLeast: number; amount: number };
  /**
   * TURN-HISTORY — "If you've <fact> this turn, I have [Keyword] …" (e.g. [Ganking], [Assault]).
   * Read live through `hasKeyword` / the Assault total, exactly like a static grant; never stored.
   * Closed fact vocabulary; `atLeast` ≥ 1; `keywords` non-empty.
   */
  keywordsIfTurnLedger?: { fact: TurnLedgerFact; atLeast: number; keywords: readonly string[] };
  friendlyDeployGearKeywords?: readonly string[];
  /**
   * among units you control." (Sky Splitter, ogn-014-298.) Read live by
   * `cost-modification.ts::costReductionFor`, which all spell enumeration,
   * validation and payment paths share, so the total never diverges. The
   * reduction is Energy-only (356.4.c.1) and clamps at zero (131.2.a).
   */
  costReductionByHighestFriendlyMight?: boolean;
  ledgerCostReduction?: { fact: TurnLedgerFact; controller?: "opponent"; energy: number; power: number; once?: boolean };
  alternateHandPrice?: { minEnergySpentOnSpell: number; cost: Pick<CostSpec, "energy" | "powerAmount" | "powerDomain" | "powerDomains"> };
  playOnlyToConqueredField?: boolean;
  firstFriendlyGearAbilityDiscount?: number;
  /**
   * ogn-176-298.) 355.2.b: an effect-granted play location. An open
   * Battlefield is one with no Units and no controller.
   */
  playableToOpenBattlefield?: boolean;
  /**
   * G1-D — "You may play me to an occupied enemy battlefield." (Dauntless
   * Vanguard, sfd-093-221; Deadbloom Predator, ogn-161-298.) 355.2.b: an
   * effect-granted play location. "Enemy" = controlled by the opponent
   * (rule 170.11.b: not uncontrolled); "occupied" = a Unit is present (170.11.a).
   * Read live by actions.ts::canPlayUnitToBattlefield; nothing is stored in GameState.
   */
  playableToOccupiedEnemyBattlefield?: boolean;
  playableToAttackedBattlefield?: boolean;
  prohibitsOpponentHiddenRevealHere?: boolean;
  /**
   * (Miss Fortune Buccaneer #2.) 355.2.b: while a face-up Unit with this flag is
   * on the Board under a player's control, that player's Units may be played
   * to an open Battlefield (no Units, no controller; rule 171). Read live by
   * actions.ts::canPlayUnitToBattlefield; nothing is stored in GameState.
   */
  grantsOpenBattlefieldPlayToFriendlyUnits?: boolean;
  playableToLoneEnemy?: boolean;
  grantsLoneEnemyPlayToFriendlyUnits?: boolean;
  /**
   * tally (Ezreal, Prodigal Explorer). Read by enemy-choice-tally.ts::recordEnemyChoice,
   * which writes the tally only for controllers whose Legend sets this flag.
   */
  tracksEnemyChoices?: boolean;
  /**
   * Printed [Weaponmaster] keyword (Round 16 Stream C): "When you play me, you
   * may [Equip] one of your Equipment to me for [A] less, even if it's already
   * attached."
   *
   * The keyword pauses the play in `GameState.pendingWeaponmaster` so the
   * controller can choose an Equipment or decline; the equip cost discount is
   * applied by the `chooseWeaponmasterEquip` action. Absent/false means the
   * Unit has no such play-time choice.
   */
  weaponmaster?: boolean;
  quickDrawHandOnlyPrintings?: readonly string[];
  legendGrantsWeaponmasterOnPlayTo?: string;
  /**
   * Printed [Temporary] keyword (rule 816): "Kill this at the start of its
   * controller's Beginning Phase, before scoring."
   *
   * The flag is metadata for coverage/card inspection. The runtime kill is a
   * `beginningPhase` TriggeredAbility on the definition (cards-temporary.ts),
   * because the printed keyword is itself a triggered ability and reuses the
   * existing trigger pass rather than introducing a new phase or cleanup hook.
   */
  temporary?: boolean;
  /**
   * Spinning Axe (sfd-186-221) prints the CARD-LEVEL variant of [Temporary]:
   * "[Temporary] (If this is unattached, kill it at the start of its
   * controller's Beginning Phase, before scoring.)" — the reminder text adds an
   * unattached condition the keyword alone (816.1.b) does not carry. When true,
   * turn.ts::removeTemporaryPermanents skips this card while it is attached.
   * Absent on every other card, so their behaviour is unchanged.
   */
  temporaryUnattachedOnly?: boolean;
  /** Target choices made during finalization step 2 (rule 355), in order. */
  targets: TargetSpec[];
  /**
   * Cost within the instruction (355.10.c.1 / 740.4.a.1). Absent for every
   * card without a "[do X] to [do Y]" instruction. Not a target: it is never
   * part of `targets`/`targetInstanceIds`. Paid at resolution through
   * `payInstructionCost` (effects.ts).
   */
  instructionCost?: InstructionCostSpec;
  /**
   * Round 32 Stream D — "Choose an opponent. They reveal their hand and you
   * choose a [filter] card from it." While the item resolves, the engine opens
   * the Reveal (425.3.a), pauses in `GameState.pendingHandChoice` and accepts
   * only a `chooseHandCard` answer naming an eligible revealed card. The
   * `resolve` below still performs the movement (recycle/discard/…), reading
   * `ChainItem.handChoiceCardInstanceId`.
   *
   * Absent for every card without a hand-inspection instruction.
   */
  handChoice?: HandChoiceSpec;
  /**
   * If true, the caster must choose a destination for the target unit
   * (e.g. Charm: "Move an enemy unit"). The playCard action carries a
   * `moveDestination` field. The resolve function reads it from
   * ChainItem.moveDestination. "group" elects one location for every member
   * of the spell's target group, including an empty group.
   */
  requiresMoveDestination?: boolean | "group";
  moveTargetCount?: number;
  moveDestinationAllowed?: (state: GameState, destination: "base" | number, player: PlayerId) => boolean;
  battlefieldChoiceSpec?: {
    isValid: (state: GameState, battlefieldIndex: number, controllerId: PlayerId) => boolean;
    isValidWithTargets?: (state: GameState, battlefieldIndex: number, controllerId: PlayerId, targets: readonly string[]) => boolean;
  };
  /**
   * If true, the caster must choose one Battlefield as a Location choice
   * (rule 355.10.d: "…at a battlefield" targets a battlefield). The playCard
   * action carries a `battlefieldChoice` index (canonical; enumerated actions
   * also expose the same index as `battlefieldIndex`); the resolve function
   * reads it from ChainItem.battlefieldChoice. This is orthogonal to card
   * targets (`targets`) and to Move destinations (`moveDestination`).
   */
  requiresBattlefieldChoice?: boolean;
  /**
   * If true, the caster must choose one or more ChainItems as targets
   * (rule 425.3: "Counter [a card or ability on the chain]"). The playCard // RULE-DELETED-IN-1.5: 待语义复核
   * action carries a `targetChainItemIds` field. The resolve function reads
   * it from ChainItem.targetChainItemIds.
   *
   * Chain targets are DISTINCT from card targets (targetInstanceIds):
   * a ChainItem target identifies an occurrence on the chain, not a board
   * card. A single card instance may enter the chain multiple times; each
   * occurrence has its own chainItemId.
   */
  requiresChainTarget?: boolean;
  /** Number of chain targets required (rule 425.3). Default 0. */ // RULE-DELETED-IN-1.5: 待语义复核
  chainTargetCountMin?: number;
  /** Maximum chain targets allowed. Default 0. */
  chainTargetCountMax?: number;
  /**
   * Optional card-specific chain target validation (e.g. Defy: target spell
   * must cost ≤ 4 Energy and ≤ 1 Power). Receives the candidate ChainItem
   * and the spell's controller. If absent, any non-countered ChainItem is valid.
   */
  validateChainTarget?: (
    state: GameState,
    targetItem: ChainItem,
    controllerId: PlayerId,
    /** The playCard action's regular (non-chain) targets; omitted by legacy 3-arg callbacks. */
    regularTargetInstanceIds: readonly string[],
  ) => boolean;
  /**
   * Rule 158.1/383.2.b: execute the spell's rules text top to bottom at
   * resolution. MUST be deterministic. Called once per execution; with Repeat
   * paid, the timing engine calls it twice (rule 820.1.d).
   */
  resolve: (ctx: ResolveContext) => void;
  /**
   * Card Factory MVP — declarative effect list (card-effects-spec.ts). When
   * present, the card's `resolve` is the shared interpreter over these ops
   * (built by `declarativeCard`). Absent = hand-written `resolve` only, and
   * every existing card behaves exactly as before (hash-neutral: an absent key
   * is not part of definitionData).
   */
  effects?: readonly EffectSpec[];
  /**
   * SpecV2 sequenced instruction (158.1, "A, then B" / repeat): the card's `resolve` is
   * `resolveSequence` over this tree (built by `declarativeSequenceCard`, sequence-execution.ts).
   * Plain serializable data, so it is part of definitionData (definitionHash / bindingId):
   * two sequences with identical `resolve` source hash differently. Absent = key not in
   * definitionData, so every existing definition keeps its hash byte-identical. Mutually
   * exclusive with `effects` and `modes` (registration refuses the combination).
   */
  sequence?: SequenceSpec;
  resolvesIndependentInstructionsOnMistarget?: true;
  /**
   * R85 — 403.2 choose-one SPELL (e.g. Sanction: "Choose one — …"). Each mode
   * carries its own target groups and its own resolution. The player chooses
   * exactly one mode when playing the spell (`playCard.chosenMode`), it is
   * copied to `ChainItem.chosenMode`, and that mode's `targets`/`resolve` are
   * the ones validated and executed (`carddefs.ts::withSpellMode`). Absent ⇒
   * the spell has no mode and every mode-related check is a no-op.
   */
  modes?: readonly CardMode[];
  chooseModes?: 2;
  modeResolutionOrder?: "printed";
  /**
   * R84 — optional side effect that runs ONCE when the spell has been finalized
   * onto the Chain, immediately after the card left hand and the item exists.
   * It is for printed choices that must be asked BEFORE resolution (e.g.
   * Keeper's Verdict's owner chooses top/bottom while the spell is on the
   * Chain). It MUST be deterministic and must not resolve the spell.
   *
   * Kept as a function (like `resolve`) and therefore outside the definition
   * data hash. Absent = no play-time effect (hash unchanged).
   */
  onPlay?: (
    state: GameState,
    playerId: PlayerId,
    instanceId: string,
    targetInstanceIds: readonly string[],
  ) => void;
  /**
   * Printed Triggered Abilities on this card (rules 382-383). EMPTY/ABSENT
   * means the card has none — never "not yet implemented".
   *
   * A card whose triggered text is known but unimplemented must leave this
   * empty AND record the clause in `supportNotes`, so the entity never counts
   * as fully supported while no ability can silently fail to appear.
   */
  triggeredAbilities?: TriggeredAbilityDefinition[];
  grantsActivatedAbilities?: readonly import("./activated.js").ActivatedAbilitySpec[];
  inheritsFriendlyExhaustAbilities?: true;
  unitActivatedGrantsHere?: readonly (import("./types.js").AbilityReference & { granted: true })[];
  friendlyLegendActivatedGrantsWhileControlled?: CardDefinition["unitActivatedGrantsHere"];
  /**
   * LEGEND-24 (Renata Glasc - Chem-Baroness, static) — "While your score is within 3 points of the
   * Victory Score, your Gold [ADD] an additional [1]." Read live by cards-token.ts::goldAddEnergyBonusFor
   * from the Legends in the Gold token's controller's Legend Zone (174.2.b). Returns the Energy added
   * to each Gold Add of `controllerId` (0 when the condition does not hold). Derived, never stored.
   */
  goldAddEnergyBonus?: (state: GameState, controllerId: PlayerId) => number;
  /**
   * Mechanic dependencies this card requires (for auto-generated coverage).
   * Each entry is a short rule tag, e.g. "targeting", "damage", "repeat".
   */
  requires: string[];
  /**
   * Non-runtime metadata: printed clauses that are KNOWN but NOT implemented
   * (e.g. "quick-draw", "copy"). Never part of definitionHash / bindingId /
   * configId (compiled-execution.ts NON_SEMANTIC_DEFINITION_KEYS); never
   * overlaps `requires`. A non-empty list keeps the entity out of
   * "fully supported" in coverage reports.
   */
  supportNotes?: string[];
  /**
   * R85 — "I can't be chosen by enemy spells and abilities." (static,
   * unconditional). Absent ⇒ behaviour byte-identical to before. Enforced by
   * targeting-immunity.ts::isImmuneToChooser at every target-legality site.
   */
  cannotBeChosenByEnemies?: true;
  protections?: readonly import("./protection.js").ProtectionSpec[];
  noCombatDamageUnlessFriendlyGearHere?: true;
  suppressesWeakerEnemyCombatDamageHere?: true;
  contributesCombatDamage?: (state: GameState, source: CardInstance) => boolean;
  /**
   * WP-A / rule 355.1 — the "as you play me" choices this card asks for BEFORE
   * it becomes a Chain Item (or enters the Board). The card DECLARES them here;
   * it does not implement them. The engine opens
   * `GameState.playTimeWindow` for exactly these, suspends the play, and the
   * answers resume the same play.
   *
   * A card that declares nothing pays exactly as it did before WP-A existed —
   * no window is opened, so its serialization and `semanticStateHash` are
   * unchanged (the reason the 32-card rollout can be additive).
   *
   * The union is closed (see `PlayTimeChoice`); a declaration that names a
   * `costKind` with no payment runtime is a registration error, never a
   * silently dropped choice.
   */
  playTimeChoices?: readonly PlayTimeChoice[];
  /** Number of private top cards in the spell's resolution-time choice (359.3.c, 437.1.a). */
  predictCount?: number;
  /** Minimum number the resolving instruction requires the player to keep. */
  predictTakeMin?: number;
  /** Rule basis: which printed text and rules sections this implements. */
  ruleBasis: string;
}

// ─── Registry ────────────────────────────────────────────────

const registry = new Map<string, CardDefinition>();

/** Historical RAD census scope within the production registry. */
const radRegistry = new Map<string, CardDefinition>();

/**
 * B1a — Battlefield definition domain (census cardType "Battlefield"). A
 * Battlefield is never a board CardInstance (BattlefieldState carries only
 * `cardEntityId` + `index`), so its definition is a metadata/effect carrier
 * only: it is resolvable by `getCardDefinition` (so coverage/tests can see it)
 * but is deliberately NOT in `registry`, and therefore NOT in
 * `allCardDefinitions()` — the global playable-card census (947/288 baseline)
 * is unaffected. Filled only by `registerBattlefieldCard`.
 */
const battlefieldRegistry = new Map<string, CardDefinition>();

/**
 * Rune definition domain. Like Battlefield/RAD it is NOT in `registry`, so the
 * global 947/288 baseline is unaffected. Filled only by `registerRuneCard`.
 */
const runeRegistry = new Map<string, CardDefinition>();

/** Resolve an entityId in the global registry, then RAD, Battlefield, Rune. */
function lookupRegistered(entityId: string): CardDefinition | undefined {
  return (
    registry.get(entityId) ??
    radRegistry.get(entityId) ??
    battlefieldRegistry.get(entityId) ??
    runeRegistry.get(entityId)
  );
}

/**
 * Reviewed identical Legend printings run the base definition without a second registration.
 * X2 (D2 identity): a folded Legend loser ID runs its winner's definition. Losers are
 * never registered (see `isRegistrableEntityId`), so the only definition a loser ID can
 * reach is the winner's, via the explicit folded alias table. The instance keeps the
 * loser ID; only the definition lookup is redirected.
 */
function lookup(entityId: string): CardDefinition | undefined {
  if (typeof entityId !== "string") return undefined;
  const direct = lookupRegistered(entityId);
  if (direct !== undefined) return direct;
  const printingBase = identicalLegendPrintingBase(entityId);
  if (printingBase !== undefined) return lookupRegistered(printingBase);
  // BLOCKER-BATCH-3: exact legacy spelling → canonical definition (read side only; the instance keeps its id).
  const legacyTarget = LEGACY_DEFINITION_ALIASES[entityId] ?? subtitleKeyForSpelling(entityId);
  if (legacyTarget !== undefined) return lookupRegistered(legacyTarget);
  const alias = foldedAliasForLoserEntityId(entityId);
  return alias === undefined ? undefined : lookupRegistered(alias.winnerEntityId);
}

/**
 * Registry scopes for `registryView`:
 *  - global: playable-card census registry (`registerCard`; == allCardDefinitions()).
 *  - rad: Radiance and companion definitions (`registerRadCard`).
 *  - battlefield: Battlefield metadata carriers (`registerBattlefieldCard`).
 *  - rune: Rune definitions (`registerRuneCard`).
 * An entityId lives in exactly one scope. A handler can replace a registration-only
 * record for the same entity, scope and card type.
 */
export type RegistryScope = "global" | "battlefield" | "rune" | "rad";

function scopeMap(scope: RegistryScope): Map<string, CardDefinition> {
  switch (scope) {
    case "global": return registry;
    case "battlefield": return battlefieldRegistry;
    case "rune": return runeRegistry;
    case "rad": return radRegistry;
    default: throw new Error(`registryView: unknown scope ${String(scope)}`);
  }
}

/** Frozen snapshot of one scope, sorted by entityId (code-unit order, deterministic). */
export function registryView(scope: RegistryScope): readonly CardDefinition[] {
  const defs = [...scopeMap(scope).values()];
  defs.sort((a, b) => (a.entityId < b.entityId ? -1 : a.entityId > b.entityId ? 1 : 0));
  return Object.freeze(defs);
}

const REGISTRY_SCOPES: readonly RegistryScope[] = ["global", "battlefield", "rune", "rad"];

/**
 * Which scope owns this entityId's explicitly bound definition (undefined =
 * unregistered). Scopes are
 * disjoint (registerDefinition rejects cross-scope duplicates), so at most one
 * scope matches; a violation is a registry corruption and throws.
 */
export function registryScopeOf(entityId: string): RegistryScope | undefined {
  // Admission follows the same explicit identity bindings as execution.
  // The effective Graves Blasting Through owner runs Graves::Unit.
  const registeredId = lookup(entityId)?.entityId ?? entityId;
  const owners = REGISTRY_SCOPES.filter((s) => scopeMap(s).has(registeredId));
  if (owners.length > 1) {
    throw new Error(`registryScopeOf: ${entityId} registered in multiple scopes: ${owners.join(", ")}`);
  }
  return owners[0];
}

/**
 * Frozen, entityId-sorted union of all four scopes (global + battlefield + rune
 * + rad) — the single entity view for coverage/analysis. This is the
 * rules-entity layer (NOT the 1110 printing layer). Throws on a cross-scope
 * duplicate entityId (no legacy whitelist).
 */
export function allEntityDefinitions(): readonly CardDefinition[] {
  const seen = new Map<string, RegistryScope>();
  const defs: CardDefinition[] = [];
  for (const scope of REGISTRY_SCOPES) {
    for (const def of scopeMap(scope).values()) {
      const prior = seen.get(def.entityId);
      if (prior !== undefined) {
        throw new Error(`allEntityDefinitions: duplicate entityId ${def.entityId} in scopes ${prior} and ${scope}`);
      }
      seen.set(def.entityId, scope);
      defs.push(def);
    }
  }
  defs.sort((a, b) => (a.entityId < b.entityId ? -1 : a.entityId > b.entityId ? 1 : 0));
  return Object.freeze(defs);
}

/**
 * Test-only escape for the canonical gate. SYNTHETIC-ID fixtures in tests build
 * CardDefinitions with made-up entityIds; they are NOT canonical printings and
 * must never reach a production registry. Enabled only when the process env is
 * exactly "1" (vitest setup sets it). Production default is strict.
 *
 * Security note: this is an env read per call, not a build-time constant, so the
 * test build and the production build share one code path — the strict behaviour
 * is what runs when the variable is absent.
 */
export const SYNTHETIC_ID_ENV = "RIFTBOUND_ALLOW_SYNTHETIC_IDS";

export function allowsSyntheticEntityIds(): boolean {
  return globalThis.process?.env?.[SYNTHETIC_ID_ENV] === "1";
}

/**
 * B3 — may a game in this admission mode use the synthetic-id escape? `strict`
 * never does (the env is ignored entirely); `relaxed` (or absent) honours the env
 * exactly as before. Used by every runtime admission site (game setup and Unit
 * enumeration / validation), never by registration.
 */
export function syntheticIdsAdmittedFor(admission: "strict" | "relaxed" | undefined): boolean {
  return admission !== "strict" && allowsSyntheticEntityIds();
}

/**
 * Fail-closed error for a card with no registered CardDefinition (P1). One
 * message contract for every card type: the entityId and cardType are always
 * present, and the text never implies the card was silently simplified.
 */
export function unsupportedCardMessage(entityId: string, cardType: string): string {
  return `UnsupportedCard [${entityId}]: ${cardType} without a registered CardDefinition is not supported (explicit, not silently vanilla)`;
}

/**
 * must be in the canonical-1110 printing-layer set, or in the explicit
 * transitional LEGACY_ENTITY_IDS whitelist. No silent alias resolution.
 * Tests may opt out via RIFTBOUND_ALLOW_SYNTHETIC_IDS=1 (see above).
 */
/**
 * IVERN-2 — Battlefield TOKEN bodies (187.8) that carry printed Score abilities and therefore must resolve as a
 * Battlefield definition (`registerBattlefieldCard`). A token is not a printed card, so canonical-1110 (printings)
 * cannot list it. Explicit allow-list: an id is added here by name, never by pattern.
 * Audit (IVERN-3): the set holds EXACTLY one id; packages/core/tests/token-battlefield-allowlist.test.ts pins that.
 * canonical-1110 itself is untouched (CANONICAL_ENTITY_IDS is not extended; the allow-list is a separate, additive gate).
 */
const TOKEN_BATTLEFIELD_REGISTRABLE_IDS: ReadonlySet<string> = new Set<string>(["Brush::Battlefield"]);

/**
 * X2: may this entityId be registered at all? Canonical-1110 ids always; transitional
 * legacy ids except the 9 `folded-duplicate` Legend losers (retired: their rules entity
 * was folded into a winner, which is the only registrable id for that card).
 */
export function isRegistrableEntityId(entityId: string): boolean {
  if (CANONICAL_ENTITY_IDS.has(entityId)) return true;
  if (EFFECTIVE_SPLIT_IDS.has(entityId)) return true;
  if (REVIEWED_LEGEND_PRINTINGS.has(entityId)) return true;
  if (TOKEN_BATTLEFIELD_REGISTRABLE_IDS.has(entityId)) return true;
  return LEGACY_ENTITY_IDS.has(entityId) && LEGACY_ENTITY_ID_MAPPINGS[entityId]?.kind !== "folded-duplicate";
}

function assertCanonicalEntityId(entityId: string): void {
  if (isRegistrableEntityId(entityId)) return;
  if (allowsSyntheticEntityIds()) return;
  throw new UnsupportedCard(
    entityId,
    "entityId is not in canonical-1110 (registration rejected; add an explicit correction, no silent alias)",
  );
}

/**
 * Data-boundary guard (131.2.a / 131.3): a printed cost component must be a
 * finite non-negative integer. Call sites gate Power on `powerAmount > 0` and
 * compare `energy > available`, so NaN / undefined / negative values would
 * silently skip the payment and let the card be played for free. Fail loud
 * here instead of coercing or ignoring the field. 0 stays legal.
 */
function assertValidCostSpec(entityId: string, path: string, cost: CostSpec): void {
  if (cost === null || typeof cost !== "object") {
    throw new Error(`registerCard: invalid ${path} for ${entityId}: expected a CostSpec object, got ${String(cost)}`);
  }
  for (const field of ["energy", "powerAmount"] as const) {
    const v: unknown = cost[field];
    if (typeof v !== "number" || !Number.isFinite(v) || !Number.isInteger(v) || v < 0) {
      throw new Error(
        `registerCard: invalid ${path}.${field} for ${entityId}: expected a finite non-negative integer, got ${String(v)} (${typeof v})`,
      );
    }
  }
}

/**
 * 430.2 data boundary — see `registerDefinition`. A Triggered Ability that Adds
 * resources resolves as soon as it is finalized with no Priority/Focus pass, so
 * it must be CHOICE-FREE. `addsResources` must also be a real boolean: a truthy
 * non-boolean would otherwise silently take the immediate path.
 */
function assertAddTriggerShape(
  entityId: string,
  abilities: readonly TriggeredAbilityDefinition[] | undefined,
): void {
  for (let index = 0; index < (abilities?.length ?? 0); index++) {
    const ability = abilities![index]!;
    const flag = (ability as { addsResources?: unknown }).addsResources;
    if (flag === undefined) continue;
    if (typeof flag !== "boolean") {
      throw new Error(
        `registerCard: invalid triggeredAbilities[${index}].addsResources for ${entityId}: expected a boolean, got ${String(flag)}`,
      );
    }
    if (flag === false) continue;
    if (ability.optional === true) {
      throw new Error(
        `registerCard: ${entityId} triggeredAbilities[${index}] declares addsResources but is optional — ` +
          `430.2 resolves it as soon as it is finalized and may not pause for a "you may" (403.1)`,
      );
    }
    if ((ability.targets?.length ?? 0) > 0) {
      throw new Error(
        `registerCard: ${entityId} triggeredAbilities[${index}] declares addsResources but requires targets — ` +
          `430.2 resolves it as soon as it is finalized and may not pause for a choice (403.2)`,
      );
    }
    if (ability.cost !== undefined) {
      throw new Error(
        `registerCard: ${entityId} triggeredAbilities[${index}] declares addsResources but has a base cost — ` +
          `430.2 resolves it as soon as it is finalized and may not pause for payment (403.1.b.1)`,
      );
    }
  }
}

/**
 * Run a Triggered Ability's Effect. Registration guarantees exactly one of
 * `resolve` / `effects`, and generates `resolve` from `effects`.
 */
export function invokeTriggeredResolve(ability: TriggeredAbilityDefinition, ctx: ResolveContext): void {
  if (ability.resolve === undefined) {
    throw new Error(`triggered ability ${ability.ruleBasis} has neither resolve nor effects`);
  }
  const resolve = ability.resolve;
  withEffectChoices(ctx.state, ctx.item, () => resolve(ctx));
}

export function registerCard(def: CardDefinition): void {
  registerDefinition(def, registry);
}

export function isValidTriggerSubject(event: unknown, subject: unknown): boolean {
  return event === "becameExhausted" && (subject === "self" || subject === "otherFriendlyUnit");
}

/**
 * Register a RAD-scope definition. Same validation
 * as `registerCard`; the only difference is the target map.
 */
export function registerRadCard(def: CardDefinition): void {
  registerDefinition(def, radRegistry);
}

/**
 * Register a Battlefield definition (see `battlefieldRegistry`). Same
 * validation as `registerCard`; the only difference is the target map. A
 * Battlefield definition must set `cardType: "Battlefield"` and must not
 * declare a Score-shaped (`held`/`conquered`) triggered ability (those are
 * fail-loud-rejected by triggers.ts — a Battlefield has no CardInstance).
 */
export function registerBattlefieldCard(def: CardDefinition): void {
  registerDefinition(def, battlefieldRegistry);
}

export function registerRuneCard(def: CardDefinition): void {
  registerDefinition(def, runeRegistry);
}

export function registerCardIfNeeded(scope: RegistryScope, def: CardDefinition): void {
  registerDefinition(def, scopeMap(scope), true);
}

function registerDefinition(declared: CardDefinition, target: Map<string, CardDefinition>, skipExisting = false): void {
  let def = declared;
  assertCanonicalEntityId(def.entityId);
  const previous = lookup(def.entityId);
  if (previous !== undefined) {
    const upgrade = previous.registrationOnly !== undefined && def.registrationOnly === undefined;
    if (skipExisting && !upgrade && target.get(def.entityId) === previous && previous.cardType === def.cardType) return;
    if (!upgrade || target.get(def.entityId) !== previous || previous.cardType !== def.cardType) {
      throw new Error(`CardDefinition already registered: ${def.entityId}`);
    }
  }
  // Card Factory — declarative effects: `effects` and a hand-written `resolve` are
  // mutually exclusive; a triggered ability's `effects` become its resolve here.
  // 158.1 — a sequence is its own declaration: it cannot also carry `effects` / `modes`.
  if (def.sequence !== undefined && (def.effects !== undefined || def.modes !== undefined)) {
    throw new Error(`registerCard: ${def.entityId} declares "sequence" together with "effects"/"modes"`);
  }
  const declaresEffects =
    def.effects !== undefined ||
    (def.modes ?? []).some((mode) => mode.effects !== undefined) ||
    (def.triggeredAbilities ?? []).some((ability) => ability.effects !== undefined);
  if (declaresEffects) {
    const hooks = effectDeclarationHooks();
    hooks.assertCardEffects(def);
    if (def.triggeredAbilities !== undefined) {
      const materialized = def.triggeredAbilities.map((ability, index) =>
        hooks.materializeTriggeredEffects(def.entityId, index, ability),
      );
      def = { ...def, triggeredAbilities: materialized };
    }
  }
  // Validate every CostSpec before touching the registry: no partial registration.
  assertValidCostSpec(def.entityId, "cost", def.cost);
  if (def.alternateHandPrice) {
    const { cost, minEnergySpentOnSpell } = def.alternateHandPrice;
    if (def.cardType !== "Unit" || !Number.isInteger(minEnergySpentOnSpell) || minEnergySpentOnSpell < 1) {
      throw new Error(`registerCard: alternateHandPrice for ${def.entityId} requires a Unit and a positive spell Energy threshold`);
    }
    assertValidCostSpec(def.entityId, "alternateHandPrice.cost", cost);
  }
  if (def.activatedDiscountHere !== undefined) {
    const { keyword, sourceType, friendlyOnly, energyOrPower } = def.activatedDiscountHere;
    if (def.cardType !== "Battlefield" || typeof keyword !== "string" || !keyword.trim() ||
        !["Unit", "Gear", "Legend", "Battlefield", "Spell", "Other"].includes(sourceType) ||
        typeof friendlyOnly !== "boolean" || !Number.isSafeInteger(energyOrPower) || energyOrPower <= 0) {
      throw new Error(`Invalid activatedDiscountHere on ${def.entityId}`);
    }
  }
  if (def.empowerStackLimit !== undefined && (!Number.isSafeInteger(def.empowerStackLimit) || def.empowerStackLimit < 1)) {
    throw new Error(`Invalid empowerStackLimit on ${def.entityId}`);
  }
  if (def.opposingSpellSurcharge) {
    for (const amount of [def.opposingSpellSurcharge.energy, def.opposingSpellSurcharge.universalPowerWhileEmpowered ?? 0, def.opposingSpellSurcharge.power ?? 0]) {
      if (!Number.isSafeInteger(amount) || amount < 0) throw new Error(`Invalid opposing spell surcharge on ${def.entityId}`);
    }
  }
  if (def.electedGearDiscountAtBattlefield) {
    const { energy, power } = def.electedGearDiscountAtBattlefield;
    if (![energy, power].every(value => Number.isSafeInteger(value) && value >= 0) || energy + power === 0) {
      throw new Error(`Invalid electedGearDiscountAtBattlefield on ${def.entityId}`);
    }
  }
  if (def.playEnergyDiscount !== undefined) {
    const { source, cardType, tag, from, keyword, energy, minimumEnergy } = def.playEnergyDiscount;
    if (!["self", "friendlyBoard", "friendlyBattlefield"].includes(source) || !["Unit", "Spell"].includes(cardType) ||
        (from !== undefined && !["outsideOwnHand", "ownTrash"].includes(from)) || (keyword !== undefined && keyword !== "Flow") ||
        (tag !== undefined && (typeof tag !== "string" || !tag.trim())) ||
        (def.playEnergyDiscount.power !== undefined && (cardType !== "Spell" || !Number.isSafeInteger(def.playEnergyDiscount.power) || def.playEnergyDiscount.power < 0)) ||
        !Number.isSafeInteger(energy) || energy < 1 || !Number.isSafeInteger(minimumEnergy) || minimumEnergy < 0) {
      throw new Error(`Invalid playEnergyDiscount on ${def.entityId}`);
    }
  }
  if (def.repeatCost !== undefined) assertValidCostSpec(def.entityId, "repeatCost", def.repeatCost);
  if (def.repeatCosts) {
    if (!def.repeatCosts.length || def.repeatCost) throw new Error(`Invalid printed Repeat costs on ${def.entityId}`);
    def.repeatCosts.forEach((cost, index) => assertValidCostSpec(def.entityId, `repeatCosts[${index}]`, cost));
  }
  if (def.gear !== undefined) assertValidCostSpec(def.entityId, "gear.equipCost", def.gear.equipCost);
  if (def.gear?.equipXp !== undefined && (!Number.isInteger(def.gear.equipXp) || def.gear.equipXp < 1)) {
    throw new Error(`registerCard: invalid gear.equipXp for ${def.entityId}: expected a positive integer, got ${String(def.gear.equipXp)}`);
  }
  if (def.gear?.equipRecycleFromTrash !== undefined
    && (!Number.isInteger(def.gear.equipRecycleFromTrash) || def.gear.equipRecycleFromTrash < 1)) {
    throw new Error(`registerCard: invalid gear.equipRecycleFromTrash for ${def.entityId}: expected a positive integer, got ${String(def.gear.equipRecycleFromTrash)}`);
  }
  // 430.2 (Add) data boundary: a Triggered Ability that declares `addsResources`
  // is resolved the instant it is finalized, with no Priority/Focus pass. It can
  // therefore NOT also require a player decision (403.1 "you may" / 403.2
  // targets / 403.1.b.1 cost) — the engine may not invent one and 430.2 does not
  // allow a pause. Fail at registration rather than at the first trigger.
  assertAddTriggerShape(def.entityId, def.triggeredAbilities);
  // 403.1.b.1 — a cost within an instruction is declared only where the engine
  // can pay it at finalization (exhaustSelf / killSelf). Anything else fails at
  // registration.
  for (const [index, ability] of (def.triggeredAbilities ?? []).entries()) {
    if (ability.subject !== undefined && !isValidTriggerSubject(ability.when, ability.subject)) {
      throw new Error(`registerCard: ${def.entityId} triggeredAbilities[${index}].subject requires becameExhausted and either self or otherFriendlyUnit`);
    }
    // 204.1.c / 404.1.b.1 — "exhaust me" inside an optional ability's BASE cost is
    // answered by chooseTriggerCost (CostSpec.exhaustSelf). Only `true` is a shape.
    if (ability.cost?.exhaustSelf !== undefined && ability.cost.exhaustSelf !== true) {
      throw new Error(`registerCard: ${def.entityId} triggeredAbilities[${index}] declares cost.exhaustSelf ${String(ability.cost.exhaustSelf)} — only true is a valid shape (416.1.b)`);
    }
    // A Legend's "When you choose …" is a Legend-zone source (355.7 / 174.2.b). Without
    // `sourceZone: "legendZone"` the Legend is never walked, which would be a silent drop.
    if (ability.when === "chosen" && def.cardType === "Legend" && ability.sourceZone !== "legendZone") {
      throw new Error(`registerCard: ${def.entityId} triggeredAbilities[${index}] is a Legend "chosen" ability without sourceZone "legendZone" — UnsupportedRule 174.2.b (it would never be walked)`);
    }
    // LEGEND-7 — the same contract for "When you win a combat" (468.3 / 174.2.b): a Legend's combatWon
    // is produced only by the Legend-Zone branch of enqueueCombatWonTriggers, which needs the source.
    if ((ability.when as string) === "combatWon" && def.cardType === "Legend" && ability.sourceZone !== "legendZone") {
      throw new Error(`registerCard: ${def.entityId} triggeredAbilities[${index}] is a Legend "combatWon" ability without sourceZone "legendZone" — UnsupportedRule 174.2.b (it would never be walked)`);
    }
    const cwi = ability.costWithinInstruction;
    if (ability.sourceZone === "trash" && !["cardPlayed", "conquered", "unitDied", "reflexive"].includes(ability.when)) {
      throw new Error(`Unsupported trash trigger condition ${ability.when} on ${def.entityId}`);
    }
    if (cwi === undefined) continue;
    const counted = cwi.kind === "energy" || cwi.kind === "xp" || cwi.kind === "killOtherFriendlyUnitsOrGear";
    const statusCost = cwi.kind === "spendControlledStatus" && (cwi.status === "buff" || cwi.status === "empowered");
    if (!statusCost && cwi.kind !== "banishSelf" && cwi.kind !== "killFriendlyGear" && cwi.kind !== "exhaustSelf" && cwi.kind !== "killSelf" && !(cwi.kind === "discard" && cwi.discardHand === 1) && !(counted && Number.isSafeInteger(cwi.amount) && cwi.amount > 0)) {
      throw new Error(
        `registerCard: ${def.entityId} triggeredAbilities[${index}] declares costWithinInstruction kind "${String((cwi as { kind: unknown }).kind)}" — UnsupportedRule 403.1.b.1`,
      );
    }
    if (cwi.kind === "killSelf" && ability.cost) {
      throw new Error(`registerCard: ${def.entityId} declares both killSelf and a separate trigger cost (403.1.b.1)`);
    }
    if ((cwi.kind === "killOtherFriendlyUnitsOrGear" || cwi.kind === "killFriendlyGear") && (ability.targets?.length || ability.modes || ability.cost || ability.requiresBattlefieldChoice || ability.requiresMoveDestination)) {
      throw new Error(`registerCard: ${def.entityId} requires independent choices alongside its physical payer tuple (403.1.b.1)`);
    }
    const mandatoryExhaust = cwi.kind === "exhaustSelf" && !cwi.discardHand && !ability.cost &&
      !ability.targets?.length && !ability.modes && !ability.requiresBattlefieldChoice && !ability.requiresMoveDestination && !ability.sourceZone;
    if (ability.optional !== true && !mandatoryExhaust) {
      throw new Error(
        `registerCard: ${def.entityId} triggeredAbilities[${index}] is not optional and requires an unsupported instruction cost or choice (403.1.b.1)`,
      );
    }
    if (cwi.discardHand !== undefined) {
      if (
        cwi.discardHand !== 1 ||
        (cwi.kind !== "exhaustSelf" && cwi.kind !== "discard") ||
        (ability.targets?.length && !(cwi.kind === "discard" && ability.targets.length === 1 &&
          ability.targets[0]!.countMin === 1 && ability.targets[0]!.countMax === 1 &&
          !ability.targets[0]!.boundTo && (ability.targets[0]!.targetKind ?? "object") === "object" && !ability.requiresMoveDestination)) ||
        ability.modes !== undefined ||
        ability.requiresBattlefieldChoice === true
      ) {
        throw new Error(
          `registerCard: ${def.entityId} triggeredAbilities[${index}] declares an unsupported costWithinInstruction.discardHand shape — UnsupportedRule 403.1.b.1`,
        );
      }
    }
  }
  // R46 — discard additional cost data boundary (Zed / Brazen Buccaneer).
  // A fractional/negative count or a truthy non-boolean `optional` would make
  // `beginDiscardCost` pause on an impossible instruction, so fail at
  // registration instead of coercing.
  if (def.cost.discardCost !== undefined) {
    const dc = def.cost.discardCost;
    if (dc === null || typeof dc !== "object") {
      throw new Error(`registerCard: invalid cost.discardCost for ${def.entityId}: expected an object`);
    }
    if (!Number.isInteger(dc.count) || dc.count < 0) {
      throw new Error(
        `registerCard: invalid cost.discardCost.count for ${def.entityId}: expected a non-negative integer, got ${String(dc.count)}`,
      );
    }
    if (typeof dc.optional !== "boolean") {
      throw new Error(
        `registerCard: invalid cost.discardCost.optional for ${def.entityId}: expected a boolean, got ${String(dc.optional)}`,
      );
    }
    if (dc.energyReduction !== undefined && (!Number.isInteger(dc.energyReduction) || dc.energyReduction < 0)) {
      throw new Error(
        `registerCard: invalid cost.discardCost.energyReduction for ${def.entityId}: expected a non-negative integer, got ${String(dc.energyReduction)}`,
      );
    }
  }
  // R47 — general additional cost data boundary.
  //
  //  - `discardCost` and `additionalCost` are MUTUALLY EXCLUSIVE: a card prints
  //    either "discard N" or "exhaust a unit" as its additional cost, and the
  //    play-time pause/replay path is driven by exactly one of them. Declaring
  //    both would make the engine pay one and silently ignore the other.
  //  - The union is closed: an unknown `kind` (or a missing/non-boolean
  //    `optional`) must fail registration, never degrade to "no cost".
  if (def.cost.additionalCost !== undefined) {
    if (def.cost.discardCost !== undefined) {
      throw new Error(
        `registerCard: ${def.entityId} declares both cost.discardCost and cost.additionalCost — a card pays at most one additional-cost form (R46/R47)`,
      );
    }
    const ac = def.cost.additionalCost;
    if (ac === null || typeof ac !== "object" || Array.isArray(ac)) {
      throw new Error(
        `registerCard: invalid cost.additionalCost for ${def.entityId}: expected an object`,
      );
    }
    const kind = (ac as { kind?: unknown }).kind;
    if (
      kind !== "exhaust-unit" &&
      kind !== "exhaust-legend" &&
      kind !== "pay-energy" &&
      kind !== "pay-xp" &&
      kind !== "kill-unit" &&
      kind !== "kill-unit-or-gear" &&
      kind !== "kill-gear" &&
      kind !== "return-unit" &&
      kind !== "return-gear" &&
      kind !== "spend-buff"
    ) {
      throw new Error(
        `registerCard: unsupported cost.additionalCost.kind for ${def.entityId}: ${String(kind)} (expected "exhaust-unit", "exhaust-legend", "pay-energy", "pay-xp", "kill-unit", "kill-unit-or-gear", "kill-gear", "return-unit", "return-gear" or "spend-buff")`,
      );
    }
    // Call to Glory — the "ignore this spell's cost" waiver is a Spell-only, boolean flag.
    if (kind === "spend-buff") {
      const waives = (ac as { ignoresBaseCost?: unknown }).ignoresBaseCost;
      if (waives !== undefined && typeof waives !== "boolean") {
        throw new Error(
          `registerCard: invalid cost.additionalCost.ignoresBaseCost for ${def.entityId}: expected a boolean, got ${String(waives)}`,
        );
      }
      if (waives === true && def.cardType !== "Spell") {
        throw new Error(
          `registerCard: cost.additionalCost.ignoresBaseCost for ${def.entityId} is only meaningful on a Spell (cardType ${def.cardType})`,
        );
      }
    }
    if (typeof ac.optional !== "boolean") {
      throw new Error(
        `registerCard: invalid cost.additionalCost.optional for ${def.entityId}: expected a boolean, got ${String(ac.optional)}`,
      );
    }
    // R48 — a pool payment must be a positive whole number of Energy. Zero
    // would make "pay [N]" a no-op, a fraction/negative can never be paid.
    if (kind === "pay-energy" || kind === "pay-xp") {
      const amount = (ac as { amount?: unknown }).amount;
      if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 1) {
        throw new Error(
          `registerCard: invalid cost.additionalCost.amount for ${def.entityId}: expected a positive integer, got ${String(amount)}`,
        );
      }
      // Combined Power + Energy form ("pay [1][Fury rune]", Blast Corps Cadet
      // ogn/unl): `alsoEnergy` is the extra Energy paid from the Rune Pool on
      // top of the Power. It only has meaning beside a Power domain; without one
      // the single `amount` already is the Energy form.
      if (kind === "pay-energy" && (ac as { alsoEnergy?: unknown }).alsoEnergy !== undefined) {
        const also = (ac as { alsoEnergy?: unknown }).alsoEnergy;
        if (typeof also !== "number" || !Number.isInteger(also) || also < 1) {
          throw new Error(
            `registerCard: invalid cost.additionalCost.alsoEnergy for ${def.entityId}: expected a positive integer, got ${String(also)}`,
          );
        }
        if ((ac as { powerDomain?: unknown }).powerDomain === undefined) {
          throw new Error(
            `registerCard: cost.additionalCost.alsoEnergy for ${def.entityId} requires a powerDomain (combined Power + Energy form)`,
          );
        }
      }
      const reduction = (ac as { energyReduction?: unknown }).energyReduction;
      if (kind === "pay-xp" && reduction !== undefined
          && (typeof reduction !== "number" || !Number.isInteger(reduction) || reduction < 0)) {
        throw new Error(
          `registerCard: invalid cost.additionalCost.energyReduction for ${def.entityId}: expected a non-negative integer, got ${String(reduction)}`,
        );
      }
    }
    if (kind === "kill-unit" || kind === "kill-unit-or-gear" || kind === "return-gear") {
      const reduction = (ac as { energyReduction?: unknown }).energyReduction;
      if (reduction !== undefined
          && (typeof reduction !== "number" || !Number.isInteger(reduction) || reduction < 0)) {
        throw new Error(
          `registerCard: invalid cost.additionalCost.energyReduction for ${def.entityId}: expected a non-negative integer, got ${String(reduction)}`,
        );
      }
    }
    if (kind === "kill-unit") {
      const filter = (ac as { filter?: unknown }).filter;
      const tags = filter && typeof filter === "object" && "tags" in filter ? filter.tags : undefined;
      if (filter !== undefined && filter !== "mighty" &&
          !(Array.isArray(tags) && tags.length > 0 && tags.every(tag => typeof tag === "string" && tag.trim()))) {
        throw new Error(
          `registerCard: invalid cost.additionalCost.filter for ${def.entityId}: expected "mighty" or a nonempty tag list, got ${String(filter)}`,
        );
      }
    }
  }
  // Round 45 WP-B — "I can't be readied" data boundary. A truthy non-boolean
  // (e.g. the string "false") would silently enable a static restriction and
  // change every Ready attempt, so reject anything but a real boolean.
  if (def.cannotBeReadied !== undefined && typeof def.cannotBeReadied !== "boolean") {
    throw new Error(
      `registerCard: invalid cannotBeReadied for ${def.entityId}: expected a boolean, got ${String(def.cannotBeReadied)} (${typeof def.cannotBeReadied})`,
    );
  }
  // WP-A / 355.1 — the play-time choice declarations. The union is closed and
  // every id must be unique within one window, so a bad declaration is a
  // registration error instead of a choice the engine silently cannot answer.
  if (def.playTimeChoices !== undefined) {
    if (!Array.isArray(def.playTimeChoices)) {
      throw new Error(
        `registerCard: invalid playTimeChoices for ${def.entityId}: expected an array (355.1)`,
      );
    }
    const seenIds = new Set<string>();
    for (const choice of def.playTimeChoices) {
      if (choice === null || typeof choice !== "object") {
        throw new Error(
          `registerCard: invalid playTimeChoices entry for ${def.entityId}: expected an object (355.1)`,
        );
      }
      if (typeof choice.id !== "string" || choice.id.length === 0) {
        throw new Error(
          `registerCard: invalid playTimeChoices[].id for ${def.entityId}: expected a non-empty string (355.1)`,
        );
      }
      if (seenIds.has(choice.id)) {
        throw new Error(
          `registerCard: duplicate playTimeChoices id "${choice.id}" for ${def.entityId} — ids must be unique within a window (355.1)`,
        );
      }
      seenIds.add(choice.id);
      if (typeof choice.optional !== "boolean") {
        throw new Error(
          `registerCard: invalid playTimeChoices[].optional for ${def.entityId}: expected a boolean (355.1.a)`,
        );
      }
      if (choice.kind === "additional-cost") {
        if (choice.costKind !== "energy" && choice.costKind !== "xp"
            && choice.costKind !== "exhaust-unit" && choice.costKind !== "kill-unit") {
          throw new Error(
            `registerCard: unsupported playTimeChoices[].costKind for ${def.entityId}: ${String(choice.costKind)} ` +
              `(expected "energy", "xp", "exhaust-unit" or "kill-unit")`,
          );
        }
        if ((choice.costKind === "energy" || choice.costKind === "xp")
            && (typeof choice.amount !== "number" || !Number.isInteger(choice.amount) || choice.amount < 1)) {
          throw new Error(
            `registerCard: invalid playTimeChoices[].amount for ${def.entityId}: expected a positive integer (355.1)`,
          );
        }
      } else if (choice.kind === "show-off") {
        // 832.1.b.1 — the spec is printed text, so a bad one is a REGISTRATION
        // error, never a mid-game surprise. `assertShowOffSpecSupported` is the
        // same validator the play path runs; calling it here means a card can
        // never enter the deck with a clause the engine cannot enumerate.
        if (choice.spec === null || typeof choice.spec !== "object") {
          throw new Error(
            `registerCard: invalid playTimeChoices[].spec for ${def.entityId}: expected a ShowOffSpec object (832.1.b.1)`,
          );
        }
        if (choice.pickedInstanceIds !== undefined) {
          // 832.1.c: the picked objects are the ANSWER, written on the play —
          // a declaration that already answers itself is not a declaration.
          throw new Error(
            `registerCard: playTimeChoices[].pickedInstanceIds must not be set on a declaration for ${def.entityId} (832.1.c)`,
          );
        }
        assertShowOffSpecSupported(choice.spec, `declaration ${choice.id} of ${def.entityId}`);
        if (choice.spec.count !== 1) {
          throw new Error(
            `registerCard: playTimeChoices show-off for ${def.entityId} declares ${choice.spec.count} objects, ` +
              `but the play-time answer surface is single-object (832.1.c.2)`,
          );
        }
      } else if (choice.kind === "name-tag") {
        // 759–763: a printed "name a tag" has no "may" — it cannot be declined (355.1.a).
        if (choice.optional !== false) {
          throw new Error(
            `registerCard: playTimeChoices name-tag for ${def.entityId} must be non-optional (759–763)`,
          );
        }
      } else if (choice.kind === "instruction") {
        throw new Error(
          `registerCard: playTimeChoices kind "instruction" for ${def.entityId} is declared but has no runtime yet (WP-A slice 1) — 355.1`,
        );
      } else {
        throw new Error(
          `registerCard: unsupported playTimeChoices[].kind for ${def.entityId}: ${String((choice as { kind?: unknown }).kind)} (expected "additional-cost" or "instruction")`,
        );
      }
    }
  }
  // Round 53 WP-B — entry-ready condition. The union is closed; an unknown
  // member would be silently treated as "never ready", so fail registration.
  if (
    def.entersReadyIf !== undefined &&
    def.entersReadyIf !== "played-to-battlefield" &&
    def.entersReadyIf !== "opponent-controls-battlefield" &&
    def.entersReadyIf !== "you-control-no-other-units" &&
    def.entersReadyIf !== "hand-at-most-2" &&
    def.entersReadyIf !== "two-other-units-in-base" &&
    def.entersReadyIf !== "control-another-dragon" &&
    def.entersReadyIf !== "card-with-my-name-in-trash" &&
    def.entersReadyIf !== "friendly-unit-died-in-beginning-phase" &&
    def.entersReadyIf !== "unit-died-this-turn" &&
    def.entersReadyIf !== "friendly-unit-or-gear-died-this-turn" &&
    def.entersReadyIf !== "opponent-controls-stunned-unit" &&
    def.entersReadyIf !== "controller-score-not-within-3" &&
    def.entersReadyIf !== "opponent-score-within-3" &&
    def.entersReadyIf !== "control-another-mech"
  ) {
    throw new Error(
      `registerCard: unsupported entersReadyIf for ${def.entityId}: ${String(def.entersReadyIf)} (expected "played-to-battlefield", "opponent-controls-battlefield", "you-control-no-other-units", "hand-at-most-2", "two-other-units-in-base", "control-another-dragon", "card-with-my-name-in-trash", "friendly-unit-died-in-beginning-phase", "unit-died-this-turn", "friendly-unit-or-gear-died-this-turn", "opponent-controls-stunned-unit", "controller-score-not-within-3", "opponent-score-within-3" or "control-another-mech")`,
    );
  }
  // TURN-HISTORY — ledger-conditional Might / keywords. A closed fact vocabulary and integer
  // thresholds: an unknown fact would never be written, so it would silently never apply.
  for (const ability of def.triggeredAbilities ?? []) {
    if (ability.mightThreshold !== undefined && (ability.when !== "becomesMighty" || !Number.isSafeInteger(ability.mightThreshold) || ability.mightThreshold < 1)) {
      throw new Error(`registerCard: invalid mightThreshold for ${def.entityId}: requires when "becomesMighty" and a positive integer`);
    }
    if (ability.drawnNthThisTurn === undefined) continue;
    if (ability.when !== "cardsDrawn" || !Number.isInteger(ability.drawnNthThisTurn) || ability.drawnNthThisTurn < 1) {
      throw new Error(`registerCard: invalid drawnNthThisTurn for ${def.entityId}: requires when "cardsDrawn" and an integer >= 1`);
    }
  }
  const TURN_LEDGER_FACTS: readonly TurnLedgerFact[] = [
    "unitsDiedControlled", "gearDiedControlled", "xpGained", "cardsDiscarded", "maxEnergySpentOnSpell", "powerSpent",
  ];
  if (def.mightIfTurnLedger !== undefined) {
    const spec = def.mightIfTurnLedger;
    if (!TURN_LEDGER_FACTS.includes(spec.fact)) {
      throw new Error(`registerCard: unsupported mightIfTurnLedger.fact for ${def.entityId}: ${String(spec.fact)}`);
    }
    if (!Number.isInteger(spec.atLeast) || spec.atLeast < 1 || !Number.isInteger(spec.amount) || spec.amount < 1) {
      throw new Error(`registerCard: invalid mightIfTurnLedger for ${def.entityId}: atLeast and amount must be integers >= 1`);
    }
  }
  if (def.keywordsIfTurnLedger !== undefined) {
    const spec = def.keywordsIfTurnLedger;
    if (!TURN_LEDGER_FACTS.includes(spec.fact)) {
      throw new Error(`registerCard: unsupported keywordsIfTurnLedger.fact for ${def.entityId}: ${String(spec.fact)}`);
    }
    if (!Number.isInteger(spec.atLeast) || spec.atLeast < 1 || spec.keywords.length === 0) {
      throw new Error(`registerCard: invalid keywordsIfTurnLedger for ${def.entityId}: atLeast >= 1 and keywords non-empty`);
    }
  }
  // Round 53 WP-B — conditional cost reduction. Same data-boundary argument as
  // levelCost: a fractional/negative amount could invent a discount, and an
  // unknown condition would never apply, so both fail loud.
  if (def.costReductionIf !== undefined) {
    const spec = def.costReductionIf;
    if (spec === null || typeof spec !== "object" || Array.isArray(spec)) {
      throw new Error(`registerCard: invalid costReductionIf for ${def.entityId}: expected an object`);
    }
    if (
      spec.kind !== "you-control-battlefield-with-exactly-units" &&
      spec.kind !== "per-card-played-this-turn" &&
      spec.kind !== "per-card-in-trash" &&
      spec.kind !== "per-card-with-name-in-trash" &&
      spec.kind !== "you-control-mech" &&
      spec.kind !== "you-control-empowered" &&
      spec.kind !== "legion" &&
      spec.kind !== "opponent-score-near-victory" &&
      spec.kind !== "opponent-controls-stunned-unit" &&
      spec.kind !== "xp-level-tiers"
    ) {
      throw new Error(
        `registerCard: unsupported costReductionIf.kind for ${def.entityId}: ${String((spec as { kind?: unknown }).kind)} (expected "you-control-battlefield-with-exactly-units", "per-card-played-this-turn", "per-card-in-trash", "per-card-with-name-in-trash", "you-control-mech", "you-control-empowered", "legion" or "opponent-score-near-victory" or "opponent-controls-stunned-unit")`,
      );
    }
    if (spec.kind === "you-control-battlefield-with-exactly-units") {
      if (!Number.isInteger(spec.units) || spec.units < 0) {
        throw new Error(
          `registerCard: invalid costReductionIf.units for ${def.entityId}: expected a non-negative integer, got ${String(spec.units)}`,
        );
      }
      for (const field of ["energy", "powerAmount"] as const) {
        const amount = spec[field];
        if (amount !== undefined && (!Number.isInteger(amount) || amount < 0)) {
          throw new Error(
            `registerCard: invalid costReductionIf.${field} for ${def.entityId}: expected a non-negative integer, got ${String(amount)}`,
          );
        }
      }
    } else if (spec.kind === "per-card-played-this-turn") {
      for (const field of ["energyPerCard", "minimumEnergy"] as const) {
        const amount = spec[field];
        if (!Number.isInteger(amount) || amount < 0) {
          throw new Error(
            `registerCard: invalid costReductionIf.${field} for ${def.entityId}: expected a non-negative integer, got ${String(amount)}`,
          );
        }
      }
    } else if (spec.kind === "per-card-in-trash" || spec.kind === "per-card-with-name-in-trash") {
      if (!Number.isInteger(spec.energyPerCard) || spec.energyPerCard < 0) {
        throw new Error(
          `registerCard: invalid costReductionIf.energyPerCard for ${def.entityId}: expected a non-negative integer, got ${String(spec.energyPerCard)}`,
        );
      }
    } else if (spec.kind === "you-control-mech" || spec.kind === "you-control-empowered") {
      if (!Number.isInteger(spec.energy) || spec.energy < 0) {
        throw new Error(
          `registerCard: invalid costReductionIf.energy for ${def.entityId}: expected a non-negative integer, got ${String(spec.energy)}`,
        );
      }
    } else if (spec.kind === "opponent-controls-stunned-unit") {
      // PRIM1 — Monch: Energy-only reduction, data-boundary integer.
      if (!Number.isInteger(spec.energy) || spec.energy < 0) {
        throw new Error(
          `registerCard: invalid costReductionIf.energy for ${def.entityId}: expected a non-negative integer, got ${String(spec.energy)}`,
        );
      }
    } else if (spec.kind === "opponent-score-near-victory") {

      // range are data-boundary values.
      if (!Number.isInteger(spec.energy) || spec.energy < 0) {
        throw new Error(
          `registerCard: invalid costReductionIf.energy for ${def.entityId}: expected a non-negative integer, got ${String(spec.energy)}`,
        );
      }
      if (!Number.isInteger(spec.within) || spec.within < 0) {
        throw new Error(
          `registerCard: invalid costReductionIf.within for ${def.entityId}: expected a non-negative integer, got ${String(spec.within)}`,
        );
      }
    } else if (spec.kind === "xp-level-tiers") {
      // G1-E — Concentrate: tier thresholds and discounts are data-boundary values.
      if (!Array.isArray(spec.tiers) || spec.tiers.length === 0) {
        throw new Error(`registerCard: invalid costReductionIf.tiers for ${def.entityId}: expected a non-empty array`);
      }
      for (const [index, tier] of spec.tiers.entries()) {
        if (!Number.isInteger(tier.atLeast) || tier.atLeast < 0 || !Number.isInteger(tier.energy) || tier.energy < 0) {
          throw new Error(
            `registerCard: invalid costReductionIf.tiers[${index}] for ${def.entityId}: expected non-negative integers`,
          );
        }
      }
    } else {
      for (const field of ["energy", "powerAmount"] as const) {
        const amount = spec[field];
        if (amount !== undefined && (!Number.isInteger(amount) || amount < 0)) {
          throw new Error(
            `registerCard: invalid costReductionIf.${field} for ${def.entityId}: expected a non-negative integer, got ${String(amount)}`,
          );
        }
      }
    }
  }
  // Level static-Might data boundary: a non-integer threshold would make the
  // XP gate compare unreliably (NaN >= N is always false) — fail loud instead.
  if (def.levelMight !== undefined) {
    if (!Array.isArray(def.levelMight)) {
      throw new Error(`registerCard: invalid levelMight for ${def.entityId}: expected an array`);
    }
    for (const [index, entry] of def.levelMight.entries()) {
      if (entry === null || typeof entry !== "object") {
        throw new Error(`registerCard: invalid levelMight[${index}] for ${def.entityId}: expected an object`);
      }
      if (!Number.isInteger(entry.atLeast) || entry.atLeast < 0) {
        throw new Error(
          `registerCard: invalid levelMight[${index}].atLeast for ${def.entityId}: expected a non-negative integer, got ${String(entry.atLeast)}`,
        );
      }
      if (!Number.isInteger(entry.amount)) {
        throw new Error(
          `registerCard: invalid levelMight[${index}].amount for ${def.entityId}: expected an integer, got ${String(entry.amount)}`,
        );
      }
    }
  }
  // Round 19 Stream B — the remaining Level branches. Same data-boundary
  // argument: a non-integer or negative threshold/amount would make the XP
  // gate compare unreliably or invent a cost reduction, so fail loud.
  assertLevelThreshold(def.entityId, "levelGanking", def.levelGanking);
  assertLevelThreshold(def.entityId, "levelEntersReady", def.levelEntersReady);
  // LEGEND-25 — "[Level N][>] Your units enter ready." (824.1.c): same data boundary.
  assertLevelThreshold(def.entityId, "friendlyUnitsEnterReadyMinXp", def.friendlyUnitsEnterReadyMinXp);
  if (def.levelDeflect !== undefined) {
    if (!Array.isArray(def.levelDeflect)) {
      throw new Error(`registerCard: invalid levelDeflect for ${def.entityId}: expected an array`);
    }
    for (const [index, entry] of def.levelDeflect.entries()) {
      if (entry === null || typeof entry !== "object") {
        throw new Error(`registerCard: invalid levelDeflect[${index}] for ${def.entityId}: expected an object`);
      }
      if (!Number.isInteger(entry.atLeast) || entry.atLeast < 0) {
        throw new Error(
          `registerCard: invalid levelDeflect[${index}].atLeast for ${def.entityId}: expected a non-negative integer, got ${String(entry.atLeast)}`,
        );
      }
      if (!Number.isInteger(entry.amount) || entry.amount < 0) {
        throw new Error(
          `registerCard: invalid levelDeflect[${index}].amount for ${def.entityId}: expected a non-negative integer, got ${String(entry.amount)}`,
        );
      }
    }
  }
  if (def.levelCost !== undefined) {
    if (!Array.isArray(def.levelCost)) {
      throw new Error(`registerCard: invalid levelCost for ${def.entityId}: expected an array`);
    }
    for (const [index, entry] of def.levelCost.entries()) {
      if (entry === null || typeof entry !== "object") {
        throw new Error(`registerCard: invalid levelCost[${index}] for ${def.entityId}: expected an object`);
      }
      if (!Number.isInteger(entry.atLeast) || entry.atLeast < 0) {
        throw new Error(
          `registerCard: invalid levelCost[${index}].atLeast for ${def.entityId}: expected a non-negative integer, got ${String(entry.atLeast)}`,
        );
      }
      if (entry.energy !== undefined && (!Number.isInteger(entry.energy) || entry.energy < 0)) {
        throw new Error(
          `registerCard: invalid levelCost[${index}].energy for ${def.entityId}: expected a non-negative integer, got ${String(entry.energy)}`,
        );
      }
      if (entry.powerAmount !== undefined && (!Number.isInteger(entry.powerAmount) || entry.powerAmount < 0)) {
        throw new Error(
          `registerCard: invalid levelCost[${index}].powerAmount for ${def.entityId}: expected a non-negative integer, got ${String(entry.powerAmount)}`,
        );
      }
    }
  }
  target.set(def.entityId, def);
}

/** Shared threshold guard for the singular Level fields (824.1.c). */
function assertLevelThreshold(entityId: string, path: string, value: unknown): void {
  if (value === undefined) return;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error(
      `registerCard: invalid ${path} for ${entityId}: expected a non-negative integer, got ${String(value)}`,
    );
  }
}

export function getCardDefinition(entityId: string): CardDefinition | undefined {
  return lookup(entityId);
}

/**
 * R85 — 403.2: the mode strings a play may choose, in declaration order.
 * `[undefined]` for a card without modes, so callers enumerate one shape.
 */
export function spellModeChoices(def: CardDefinition): readonly (string | undefined)[] {
  return def.modes === undefined ? [undefined] : def.modes.map((mode) => mode.id);
}

/**
 * R85 — 403.2: the rejection reason for a play's `chosenMode` against the
 * definition's declared modes, or `null` when the choice is legal. A card with
 * no modes accepts no choice (an absent field is the only legal shape); a
 * moded card requires exactly one declared mode.
 */
export function spellModeError(def: CardDefinition, chosenMode: string | undefined): string | null {
  if (def.modes === undefined) {
    return chosenMode === undefined ? null : `${def.name} has no modes; chosenMode is not a legal choice (403.2)`;
  }
  if (chosenMode === undefined) return `${def.name} requires choosing one mode (403.2)`;
  if (!def.modes.some((mode) => mode.id === chosenMode)) {
    return `${def.name}: mode "${chosenMode}" is not one of the declared modes (403.2)`;
  }
  return null;
}

/**
 * R85 — the definition the chosen mode actually plays: that mode's `targets`
 * and `resolve` replace the card's. Returns `def` itself when the card has no
 * modes, so every non-moded card is byte-identical. Throws on an illegal choice
 * (fail loud — validation rejects it before this is ever reached).
 */
export function withSpellMode(def: CardDefinition, chosenMode: string | undefined): CardDefinition {
  if (def.modes === undefined) return def;
  const error = spellModeError(def, chosenMode);
  if (error !== null) throw new Error(error);
  const mode = def.modes.find((m) => m.id === chosenMode)!;
  return { ...def, targets: mode.targets, resolve: mode.resolve,
    ...(mode.requiresChainTarget !== undefined && { requiresChainTarget: mode.requiresChainTarget }),
    ...(mode.chainTargetCountMin !== undefined && { chainTargetCountMin: mode.chainTargetCountMin }),
    ...(mode.chainTargetCountMax !== undefined && { chainTargetCountMax: mode.chainTargetCountMax }),
    ...(mode.validateChainTarget && { validateChainTarget: mode.validateChainTarget }),
    ...(mode.requiresMoveDestination && { requiresMoveDestination: true }) };
}

export function hasCardDefinition(entityId: string): boolean {
  // X2: registry membership only. A folded loser id is never registered, so this stays false for it
  // (dispatch through getCardDefinition / activatedAbilitiesOf resolves the winner's definition).
  return lookupRegistered(entityId) !== undefined;
}

/**
 * Does this card need the Move ordinal snapshotted for an Nth-time trigger (383.2.a)?
 */
export function tracksNthTimeMoves(entityId: string): boolean {
  return (triggeredAbilitiesOf(entityId) ?? []).some(
    (ability) => ability.nthTimeThisTurn !== undefined,
  );
}

export function completedMovesThisTurn(state: GameState, unit: CardInstance): number {
  return state.movesThisTurn?.[unit.instanceId] ?? 0;
}

/**
 * Forget a unit's Nth-time Move count when the object leaves the Board for a
 * non-Battlefield zone (Hand, Trash, Deck, Banishment, Base). A unit that is
 * played again from there is a NEW object, so its count restarts at 0 (383.2.a;
 * the instanceId is reused on replay, so the key must be cleared here, not
 * left for turn end). Battlefield→Battlefield moves never call this. Removes the
 * field when it empties, so untracked games keep their serialization.
 * Lives here (not effects.ts) so gear.ts can call it without an import cycle.
 */
export function forgetNthTimeMoveCount(state: GameState, instanceId: string): void {
  const counts = state.movesThisTurn;
  if (counts === undefined || !(instanceId in counts)) return;
  delete counts[instanceId];
  if (Object.keys(counts).length === 0) delete state.movesThisTurn;
}

/**
 * Where a permanent died (the snapshot a [Deathknell]-style trigger carries).
 * Gear killed from a Battlefield records its Battlefield index (187.12: "here").
 */
export interface DeathLocation {
  zone: "base" | "battlefield";
  battlefieldIndex?: number;
}

/**
 * A triggered ability printed on a TOKEN body (187.x) rather than on a
 * `CardDefinition`. `targetsAtDeath` builds the target pool from the death
 * snapshot, because the source is already in Trash when the Chain Item is
 * finalized (383.2.c) and "here" must still name where it died.
 */
export interface TokenTriggeredAbility extends TriggeredAbilityDefinition {
  /** Token-specific legacy declaration; `TriggeredAbilityDefinition` owns the same field. */
  targetsAtDeath?: (location: DeathLocation) => TriggerTargetSpec[];
}

/**
 * Token-body triggered abilities keyed by token entity. A token entity has no
 * `CardDefinition` (it is not a card, so it never enters the verified-handler
 * seeding); this registry lets the death/target/resolve paths look its printed
 * abilities up exactly as they look up a card's.
 */
const tokenTriggeredRegistry = new Map<string, readonly TokenTriggeredAbility[]>();

/** Read-only snapshot for the execution-table fingerprint (execution-table-sources.ts). */
export function tokenTriggeredAbilityTableEntries(): readonly (readonly [string, readonly TokenTriggeredAbility[]])[] {
  return [...tokenTriggeredRegistry.entries()];
}

export function registerTokenTriggeredAbilities(
  entityId: string,
  abilities: readonly TokenTriggeredAbility[],
): void {
  if (tokenTriggeredRegistry.has(entityId)) {
    throw new Error(`Token triggered abilities already registered: ${entityId}`);
  }
  tokenTriggeredRegistry.set(entityId, Object.freeze([...abilities]));
}

/** Printed triggered abilities of a card OR a token entity (same lookup shape). */
export function triggeredAbilitiesOf(entityId: string): readonly TriggeredAbilityDefinition[] | undefined {
  return lookup(entityId)?.triggeredAbilities ?? tokenTriggeredRegistry.get(entityId);
}

export function chainItemRulesEntityId(item: ChainItem): string {
  return item.activatedAbilityRef?.entityId ?? item.entityId;
}

export function referencesBoardSelf(entityId: string, effects: readonly EffectSpec[] | undefined): boolean {
  const targetsSelf = (effect: EffectSpec) => "target" in effect && effect.target.implicit === "self";
  return effects?.some(effect => targetsSelf(effect) || (effect.op === "burn" &&
    triggeredAbilitiesOf(entityId)?.[effect.reflexiveAbilityIndex]?.effects?.some(targetsSelf))) ?? false;
}

/** True when the entity is a token whose printed triggered abilities are registered here. */
export function isTokenTriggerEntity(entityId: string): boolean {
  return lookup(entityId) === undefined && tokenTriggeredRegistry.has(entityId);
}

/**
 * Rule 206.1: effects that need to determine an object's cost "for any
 * purpose" use its BASE (printed) cost, ignoring alterations to that base
 * cost unless the effect says otherwise. The rule 206 Defy example states
 * explicitly that Defy checks the target's "printed or copied cost":
 *  - cost reductions do NOT change the answer;
 *  - Repeat / additional payments do NOT change the answer;
 *  - a COPY's copied characteristics DO supply the cost.
 *
 * Read this — NEVER ChainItem.paidCost (the actually-deducted cost) — when
 * evaluating card text that refers to "a spell that costs ...".
 *
 * @returns the copied cost if the item carries copied characteristics,
 *          otherwise the registered definition's printed cost; undefined
 *          only for an unregistered entity (callers reject such targets).
 */
export function printedOrCopiedCostOf(item: ChainItem): CostSpec | undefined {
  if (item.copiedCost) return item.copiedCost;
  return lookup(item.entityId)?.cost;
}

/**
 * 206 / 206.1: reference to an object whose printed/copied cost is queried.
 * Ids only (no object copies) so callers cannot pass a stale snapshot.
 */
export type ObjectRef =
  | { kind: "chainItem"; chainItemId: string }
  | { kind: "boardCard"; instanceId: string }
  | { kind: "token"; instanceId: string };

/**
 * 206/WP-C2 — owner口径: a token has no printed cost of its own, so every
 * "what does it cost" question about a token answers **0**, never `undefined`.
 * Callers must not have to guess; `undefined` stays reserved for "the object
 * does not exist / the entity is unregistered".
 */
export const TOKEN_ZERO_PRINTED_COST: CostSpec = Object.freeze({
  energy: 0,
  powerAmount: 0,
  // A token has no Domain (185.3.b); with powerAmount 0 the domain is inert.
  powerDomain: "Universal",
});

/**
 * Validate a cost snapshot written by a token creation spec (206/187) or by a
 * copy effect (479.1.b.1). A malformed snapshot is a state/table bug and must
 * fail loudly instead of leaking a nonsense cost into a Defy-style predicate.
 *
 * @throws Error when the value is not a well-formed CostSpec.
 */
export function assertValidCostSnapshot(value: unknown, where: string): CostSpec {
  if (value === null || typeof value !== "object") {
    throw new Error(`${where}: cost snapshot must be an object`);
  }
  const cost = value as Partial<CostSpec>;
  for (const field of ["energy", "powerAmount"] as const) {
    const n = cost[field];
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0) {
      throw new Error(
        `${where}: cost snapshot.${field} must be a non-negative integer, got ${String(n)}`,
      );
    }
  }
  if (typeof cost.powerDomain !== "string" || cost.powerDomain.length === 0) {
    throw new Error(
      `${where}: cost snapshot.powerDomain must be a non-empty string, got ${String(cost.powerDomain)}`,
    );
  }
  if (cost.powerDomains !== undefined) {
    if (
      !Array.isArray(cost.powerDomains) ||
      cost.powerDomains.length === 0 ||
      cost.powerDomains.some((d) => typeof d !== "string" || d.length === 0)
    ) {
      throw new Error(`${where}: cost snapshot.powerDomains must be a non-empty string array`);
    }
  }
  const energy = cost.energy;
  const powerAmount = cost.powerAmount;
  const powerDomain = cost.powerDomain;
  // (Narrowed above; restated so the compiler carries the validated types.)
  if (typeof energy !== "number" || typeof powerAmount !== "number") {
    throw new Error(`${where}: cost snapshot has no numeric Energy/Power component`);
  }
  const validated: CostSpec = {
    energy,
    powerAmount,
    powerDomain: powerDomain as string,
  };
  if (cost.powerDomains !== undefined) validated.powerDomains = [...cost.powerDomains];
  return validated;
}

/**
 * 206: unified "printed or copied cost" lookup over card / chain item / token.
 *  - chainItem: delegates to printedOrCopiedCostOf (paidCost never read);
 *  - boardCard: the instance's registered definition's printed cost
 *    (Unit / Gear / Spell alike); a `costSnapshot` (a copy effect's copied
 *    characteristics, 479.1.b.1) wins;
 *  - token: a `costSnapshot` written by `createToken` (printedCost ?? 0) or by
 *    a copy effect; otherwise the owner-decided 0 (TOKEN_ZERO_PRINTED_COST).
 * Returns undefined for unknown ids / unregistered entities (explicit, no guess).
 */
export function costOfObject(state: GameState, ref: ObjectRef): CostSpec | undefined {
  if (ref.kind === "chainItem") {
    const item = state.chain.find((c) => c.chainItemId === ref.chainItemId);
    return item ? printedOrCopiedCostOf(item) : undefined;
  }
  const inst = findOnBoardOrHand(state, ref.instanceId);
  if (!inst) return undefined;
  if (inst.costSnapshot !== undefined) {
    return assertValidCostSnapshot(
      inst.costSnapshot,
      `costOfObject(${ref.kind}:${ref.instanceId})`,
    );
  }
  if (ref.kind === "token") return TOKEN_ZERO_PRINTED_COST;
  return lookup(inst.entityId)?.cost;
}

function findOnBoardOrHand(state: GameState, instanceId: string): CardInstance | undefined {
  for (const player of state.players) {
    const found = [...player.base, ...player.hand, ...player.trash].find((c) => c.instanceId === instanceId);
    if (found) return found;
  }
  for (const bf of state.battlefields) {
    const found = bf.units.find((c) => c.instanceId === instanceId);
    if (found) return found;
  }
  return undefined;
}

/** All registered definitions (for auto-generated coverage). */
export function allCardDefinitions(): CardDefinition[] {
  // Alias of the `global` scope (insertion order kept for existing call sites).
  return [...registry.values()];
}

/** Production definitions in the RAD census scope, in registration order. */
export function allRadCardDefinitions(): CardDefinition[] {
  return [...radRegistry.values()];
}

/**
 * 416.1.b / 415.1.c — is this board object statically barred from being // RULE-DELETED-IN-1.5: 待语义复核
 * Readied? The single predicate shared by every Ready entry point
 * (effects.ts::readyUnit, turn.ts::readyAllUnits, resources.ts rune
 * readies), so a new Ready path cannot silently bypass `cannotBeReadied`.
 *
 * Unregistered entities have no restriction (default false); only a
 * definition that explicitly declares the flag opts in.
 */
export function isReadyBlocked(card: CardInstance, state?: GameState, cause?: InstructionSource): boolean {
  if (lookup(card.entityId)?.cannotBeReadied) return true;
  if (!state || !(isFaceUpUnit(card) || card.cardType === "Gear")) return false;
  return state.battlefields.some(field => field.units.some(source => isFaceUpUnit(source) &&
    lookup(source.copiedRulesEntityId ?? source.entityId)?.preventsReadyAtBattlefield?.(source, card, cause)));
}

// ─── Trigger Condition helpers (383.2.a.1) ───────────────────

/**
 * The printed clause "if you assigned N or more excess damage" (467.2.c.4).
 *
 * Returns a Trigger Condition predicate for a `conquered` ability that is
 * fulfilled only when the Conquer's event carries an assigned-excess value of
 * at least `atLeast`. The threshold is compared verbatim (exactly `atLeast`
 * triggers, `atLeast - 1` does not). The value itself comes from the event —
 * captured at damage-assignment time in combat.ts and carried through
 * ScoredEvent → TriggerEvent — and is NEVER recomputed from Might/health, so
 * an ability that reads it cannot be fulfilled by a non-combat Conquer (those
 * carry no `excessAssigned` key at all).
 *
 * Shape mirrors the analysis layer's `excess-damage-assigned{ atLeast }`
 * (rules-ast.ts) so the two paths stay semantically aligned.
 */
export function excessDamageAssignedAtLeast(
  atLeast: number,
): (state: GameState, source: CardInstance, event?: TriggerEvent) => boolean {
  return (_state, _source, event) =>
    event?.kind === "conquered" && event.excessAssigned !== undefined && event.excessAssigned >= atLeast;
}

/**
 * R85 · Yone (rad-181-167) — the printed clause "if/as it was uncontrolled"
 * ("a battlefield that was uncontrolled").
 *
 * Returns a Trigger Condition predicate for a `conquered` ability that is
 * fulfilled only when the Battlefield had NO controller at the moment of the
 * Conquer. The fact is a SNAPSHOT taken by `applyConquer` before 471.1.b
 * writes the new controller, carried ScoredEvent → TriggerEvent, and present
 * only when true. It is NEVER re-derived from the current `controllerId`: by
 * the time the Condition is evaluated the field already names the Conquering
 * player on every Conquer, so a re-derivation would be vacuously false.
 *
 * A non-`conquered` event can never satisfy it (fail closed, no misfire).
 */
export function battlefieldWasUncontrolled(): (
  state: GameState,
  source: CardInstance,
  event?: TriggerEvent,
) => boolean {
  return (_state, _source, event) =>
    event?.kind === "conquered" && event.wasUncontrolled === true;
}
