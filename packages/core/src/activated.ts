/**
 * Round 20 Stream B — Activated Ability registry (rules 376-381, 145, 203).
 *
 * An Activated Ability is printed as `<Cost>: <effect>` (377.1) and is a
 * repeatable Game Effect that goes on the Chain and resolves like a played
 * card (377.3 / 145.2.a). The `activateAbility` action type already exists on
 * the Action union (types.ts); this module supplies the per-card DATA the
 * action resolver needs, without touching types.ts / carddefs.ts.
 *
 * Scope of this stream (explicit):
 *   IMPLEMENTED — the base-cost components an activated ability can print:
 *                 an XP cost (`costXp`), an Energy cost (`costEnergy`), an
 *                 [Exhaust] cost (`costExhaust` on the source, or
 *                 `costExhaustUnit` on a chosen friendly Unit) and "Recycle N
 *                 from your trash" (`costRecycleFromTrash`), plus a
 *                 choice-free resolve.
 *                 Cost is paid on activation, before the effect (203 / 203.1:
 *                 the Cost must be paid to get the linked Effect). Recycle is
 *                 a COST, not a target: its selected instance ids travel on
 *                 `activateAbility.costRecycleInstanceIds` and never on the
 *                 Chain item's effect targets.
 *   NOT IMPLEMENTED — Power base costs, [Reaction] timing on an activated
 *                 ability, and targets inside the ability. A card printing
 *                 any of those must record the gap in `supportNotes`.
 *
 * Round 30 Stream B — token printed abilities:
 *   A token is not a card and has no CardDefinition / execution binding, so a
 *   token's printed Activated Ability cannot travel the 377.3 Chain path
 *   (actions.ts::applyActivateAbility builds the ChainItem with
 *   executionBindingFor(source.entityId), which requires a registered
 *   definition). The Gold gear token (187.5) is an "Add" ability, and 429.2 // 187.x: 待语义复核
 *   says such an ability "resolves as soon as it is finalized" — Priority and
 *   Focus never pass (429.2.a), which is exactly the printed reminder // RULE-DELETED-IN-1.5: 待语义复核
 *   "(Abilities that add resources can't be reacted to.)". It is therefore
 *   modelled with `resolvesImmediately`, paid and resolved inside the one
 *   `activateAbility` action and never placed on the Chain.
 *
 * The registry is keyed by entity ID (a CardDefinition.entityId for a card, or
 * a token entity ID such as "Gold::Gear") so the action resolver looks
 * abilities up from the printed identity only — never from mutable state.
 */

import { LEGACY_DEFINITION_ALIASES } from "./legacy-entity-ids.js";
import { isFaceUpUnit, isUnitInstance } from "./unit-type.js";
import { attachedEffectText } from "./copyable-keywords.js";
import { boardUnitsOrGears } from "./gear.js";
import { legendZoneCardsOf } from "./legend-zone.js";
import { withEffectChoices } from "./effect-choices.js";
import { trashSelector, type TrashSelectorConfig } from "./trash-target-selector.js";
import type { AbilityReference, ActivatedCostOption, CardInstance, GameState, ModifierDuration } from "./types.js";
import { turnLedgerCount } from "./turn-ledger.js";
import { getCardDefinition, registryScopeOf } from "./carddefs.js";
import { foldedAliasForLoserEntityId } from "./folded-name-aliases.js";
import { identicalLegendPrintingBase } from "./legend-printing-ids.js";
import type { EffectSpec } from "./card-effects-spec.js";
import { effectDeclarationHooks } from "./effect-hooks.js";

/** Context handed to an Activated Ability's `resolve`. */
export interface ActivatedAbilityContext {
  state: import("./types.js").GameState;
  /** The board object whose ability was activated (its instanceId). */
  instanceId: string;
  /** R85 — the resolving Chain Item (pause bookkeeping), when the Chain route supplies it. */
  chainItemId?: string;
  sourceObjectKey?: string;
  /** The player who activated it (its controller). */
  playerId: import("./types.js").PlayerId;
  /** Effect targets selected when the ability was activated. */
  targetInstanceIds?: string[];
  /**
   * R79 — the value the activating player chose for X, when the spec declares
   * `xCost`. This is the SINGLE source of X at resolution: the resolver never
   * recomputes it from the state (356 / 204.3.a: the variable amount IS the
   * amount paid as this cost — 1.5 204.3.a carries, verbatim, the text that the
   * old lock numbered one letter later: "When Costs within Instructions appear in spells, activated
   * abilities, or in later parts of triggered abilities, the cost must be paid
   * to get the effect during resolution"). Every producer supplies it — the activation path
   * through `ChainItem.x` / the immediate path directly, and the 431.3 payment
   * window through `AddReactionRequest.x` (B5 / E9). `undefined` only for a spec
   * without `xCost`.
   */
  x?: number;
  /**
   * effects need it for the mandatory randomized Burn Out recycle (432.2.b).
   * Optional because the Add-Reaction payment window (431.3) carries no RNG;
   * an ability whose draw can reach that path must keep its support note.
   */
  rng?: import("./rng.js").Rng;
  /**
   * LEGEND-5 — the Move Destination chosen at activation (355.4), when the spec declares
   * `requiresMoveDestination`. Read from the Chain item only (`ChainItem.moveDestination`);
   * resolution never re-derives it. `undefined` for a spec without a Move Destination.
   */
  moveDestination?: "base" | number;
  /**
   * 355.10.d — the Battlefield chosen at activation, when the spec declares `requiresBattlefieldChoice`
   * ("to a battlefield"). Read from the Chain item only (`ChainItem.battlefieldChoice`); resolution never
   * re-derives it. `undefined` for a spec without a Battlefield choice.
   */
  battlefieldChoice?: number;
  log: (message: string) => void;
}

/** One kind of target an Activated Ability group can choose (355.9.a.3 / 148.2 / 811.5). */
export type ActivatedTargetKind = "unit" | "gear" | "hidden" | "rune";

/** The kinds a group names, as a list (a single kind is the length-1 case). */
export function activatedTargetKinds(group: BoardTargetGroup): readonly ActivatedTargetKind[] {
  return typeof group.kind === "string" ? [group.kind] : group.kind;
}

/** One target group of an Activated Ability (355.9 / 403.2). */
export type ActivatedTargetGroup = BoardTargetGroup | (TrashSelectorConfig & { kind: "trashCard" });

export type BoardTargetGroup = {
  /**
   * "unit" — a Board Unit (148.2; every pre-existing group). "gear" — a Board Gear (148.2:
   * Gear are not Units). A gear group MUST name `location` ("base" | "battlefield" | "board");
   * `location: "base"` is accepted only for gear. Gear-only rules: `tagFilter` and
   * `filter: "attacking-here"` are rejected (they are unit concepts).
   * "hidden" — a facedown card at a Battlefield (811.1 / 107.3): ANY card type (a facedown Unit,
   * Spell or Gear), never a face-up card. It is not a Unit (355.9.a.3), so it is never in the
   * "unit" pool. It requires `location` ("battlefield" | "board") and takes no `filter`.
   * COMPOSABLE: `kind` may be a list (e.g. `["gear", "unit", "hidden"]`). A composed group is ONE
   * choice of ONE target drawn from the union of its kinds' pools (each candidate once, in the
   * listed kind order); the scope, location and `excludeSource` fields apply to every kind alike.
   * A composed group may not carry any unit-only field (`tagFilter`, `owner`, `namePrefix`,
   * `includeChampionZone`, `filter: "attacking-here" | "in-showdown"`).
   */
  kind: ActivatedTargetKind | readonly ActivatedTargetKind[];
  scope: "enemy" | "friendly" | "any";
  /**
   * 355.13 / 403.2 — how many Units this group chooses ("N" / "up to N"). Both
   * default to 1 (exactly one — every pre-existing group). `countMin: 0` is
   * "up to N": zero targets is a legal activation. The flat `targetInstanceIds`
   * list is in group order; a variable range (`countMin !== countMax`) is only
   * accepted on a single-group ability (the split between groups would otherwise
   * be ambiguous), fixed counts > 1 may sit in any group. Targets are distinct.
   */
  countMin?: number;
  countMax?: number;
  /**
   * 355.9.a.1: "unit at a battlefield" vs "a unit" (any board location). Default "battlefield"
   * for units. Gear groups have no default and must name it; "base" = only Gear at a Base.
   * An attached Gear takes its Top-Most card's location (435.4).
   */
  location?: "battlefield" | "board" | "base";
  /** "another / different unit": the ability's own source is not a candidate. */
  excludeSource?: boolean;
  differentLocationFromSource?: true;
  /**
   * `"exhausted"` restricts the pool to Units that are currently exhausted
   * (Arena Bar, ogn-124-298: "Buff an exhausted friendly unit"). Absent = no
   * readiness filter.
   */
  filter?: "attacking-here" | "exhausted" | "in-showdown";
  /**
   * M6 / 759-763 (The List) - "a unit with the named tag": the candidate must carry
   * the tag NAMED on the SOURCE permanent (`CardInstance.namedTag`, written at play
   * time). Read from the live source at activation/validation, so it is a dynamic
   * filter - a source with no named tag has NO candidates (fail closed, never "any").
   * Resolution does not re-read it: once the ability is on the Chain it resolves even
   * if the source has left the Board (the source's namedTag is deleted on leaving).
   */
  tagFilter?: "named-tag";
  /**
   * "a Teemo unit you OWN" (Teemo Swift Scout, ogn-263-298): the candidate's OWNER must be the activating
   * player, not its controller (rules 108.6 / 182). Units only. Absent = no owner restriction.
   */
  owner?: "self";
  /**
   * "a Teemo unit" — the candidate's canonical entity id must start with this prefix (printed card name,
   * e.g. "Teemo " matches "Teemo Scout::Unit"). Units only; absent = no name restriction.
   */
  namePrefix?: string;
  /**
   * "from your Champion Zone or the board" (Teemo Swift Scout): the pool also includes each player's
   * Champion Zone Unit (the owner's own Chosen Champion slot). Requires `location: "board"` and a unit group.
   */
  includeChampionZone?: true;
  /**
   * LEGEND-24 (Jax, Grandmaster At Arms) — gear-only attachment state (435.1 / 436.1.a):
   * "detached" = a Gear not Attached to any card; "attached" = a Gear Attached to a Unit.
   * Read live from `CardInstance.attachedToInstanceId` at enumeration and validation (the same
   * shared candidate pool). Gear groups only; absent = no attachment filter.
   */
  attachment?: "detached" | "attached";
  /**
   * LEGEND-24 — gear-only "Equipment" restriction (150.1 / 818.5): the candidate must be Gear with
   * an Equip ability (`quick-draw.ts::isEquipmentGear`). Gear groups only; absent = any Gear.
   */
  equipment?: true;
};

export interface ActivatedAbilitySpec {
  requiresTurnFact?: import("./types.js").TurnLedgerFact;
  activatedKeyword?: string;
  /**
   * 204.1.b — several Base Cost options before the ":". The player picks one
   * (`activateAbility.costOptionId`) when finalizing; only that option's
   * energy/power/xp/exhaust components are paid, replacing the spec's own
   * `costEnergy` / `costPower` / `costXp` / `costExhaust`. A single cost is the
   * length-1 case and keeps using the plain fields (omit `costOptions`).
   * Not allowed together with `reactionTag` (the 431.3 window cannot choose).
   */
  costOptions?: readonly ActivatedCostOption[];
  /**
   * XP base cost paid on activation (204.1.b: the resource written before the
   * ":"). Paid through 730.2 "To Spend XP, reduce the value of XP marked on the
   * Player spending it." Absent/0 = no XP cost.
   */
  costXp?: number;
  /**
   * "Spend my buff:" base cost (823.1.b buff-as-resource; 204.1.b). Only the
   * value 1 is modelled, and only against the SOURCE unit itself (self buff).
   * Paid through `buffs.ts::spendBuff`; an activation whose source has no buff
   * is neither offered nor valid and moves no other cost. Shared across
   * `costOptions` (like Recycle / Kill). Not allowed with `reactionTag`.
   */
  costSpendBuff?: number;
  /**
   * Energy base cost paid on activation (356 / 163.1). Paid from the Rune Pool
   * first, then by exhausting ready Runes, all-or-nothing (resources.payEnergy).
   * Absent/0 = no Energy cost.
   */
  costEnergy?: number;
  /**
   * prod-cm — live Energy reduction applied to `costEnergy` on every
   * affordability read, validation and payment (primitives-prod-cm.ts::
   * activatedEnergyDue). Read from the live state each time (never cached);
   * the result is clamped at zero (131.2.a) and never touches Power (356.4.c.1).
   */
  costEnergyReduction?: (state: GameState, source: CardInstance) => number;
  /** Power (Rune) component of the base cost (356 / 163.2). Paid via resources.payPower. */
  costPower?: { amount: number; domain: string };
  /**
   * The printed [Exhaust] component of the base cost (143.3). The source
   * permanent must be ready and becomes exhausted when the ability is
   * activated. Absent/false = no Exhaust cost.
   */
  costExhaust?: boolean;
  /**
   * "Disempower this" as a COST (443.1.a, Glowstone ven-133-166). The source
   * must currently be Empowered (442.1.a.1: Disempower does nothing otherwise,
   * so the cost is not payable), and the status is removed when the ability is
   * activated — before the linked effect (203.1). Gear only in this slice.
   */
  costDisempowerSource?: boolean;
  /**
   * "Choose a player." — the ability's single effect target is a PLAYER (355.7),
   * named on `targetInstanceIds` as `player:<n>` (target-selection.ts). Players
   * are never Board candidates. `true` offers every player and `"opponent"`
   * offers only opponents. Mutually exclusive with `targets`.
   */
  choosePlayer?: boolean | "opponent";
  /**
   * [Exhaust] a Unit you control as a COST. friendlyIncludingSelf also permits the source.
   * Rule 203 / 203.1: the cost is paid on activation, before the effect.
   */
  costExhaustUnit?: { scope: "friendly" | "friendlyIncludingSelf" };
  /**
   * [Mighty] (5+ effective Might, mighty.ts::isMighty), as printed on
   * Invigorating Bloom: "Exhaust a friendly [Mighty] unit, [T]: Draw 1."
   * Absent/false = any ready friendly Unit, the pre-existing behaviour.
   */
  costExhaustUnitMighty?: boolean;
  /**
   * "Recycle N from your trash" as a base cost (416). The player selects N
   * Main Deck cards physically in their own Trash; each is put on the bottom
   * of its owner's Main Deck (417.1.a / 416.1.c) BEFORE the ability resolves. // RULE-DELETED-IN-1.5: 待语义复核
   * The selection travels on `costRecycleInstanceIds`, never as an effect
   * target. Absent/0 = no Recycle cost.
   */
  costRecycleFromTrash?: number;
  /**
   * B4 — card-type filter for the Recycle cost above: "Recycle a unit from your
   * trash" (Assembly Rig::Gear, canonical rulesText). Only "Unit" is representable.
   * Absent = any card type (the pre-existing behaviour, byte-identical). Checked by
   * actions.ts::activatedRecycleCostError (416.1.c selection; the card is a Unit).
   */
  costRecycleCardType?: "Unit";
  /**
   * "Banish a Unit or Gear from your trash" as a base cost (Iron Revenant, rad;
   * 203.1 / 428.1). The player selects `count` cards physically in their own
   * Trash whose type is listed in `types`; each is banished to its owner's
   * Banishment BEFORE the ability resolves. The selection travels on
   * `costBanishInstanceIds`, never as an effect target. Absent = no banish cost.
   */
  costBanishFromTrash?: { count: 1; types: ["Unit", "Gear"] };
  /**
   * "Discard N" as a base cost (423.1.a / 203.1): the player selects `count`
   * cards in their OWN HAND whose type is listed in `types`; each goes to its
   * owner's Trash BEFORE the ability resolves. Printed on Punching Poro
   * (ven-007-166, `[Empower] — Discard 1`) and Mel, Defiant Soul ("Discard a
   * spell"). The selection travels on `costDiscardInstanceIds`, never as an
   * effect target. Absent = no discard cost.
   */
  costDiscardFromHand?: { count: 1; types: readonly ("Unit" | "Gear" | "Spell")[] };
  /**
   * "Kill a friendly unit" as a base cost (056.2 / 429.2 / 203.1): the chosen
   * Unit must be a Unit you control on the Board. It is killed (to its owner's
   * Trash, through the ordinary death pipeline) as part of paying the cost,
   * BEFORE the linked effect. Printed on Escaped Grayback (ven-124-166, `[Empower]
   * — Kill a friendly unit`). The printed text names no exclusion, so the source
   * itself may be the chosen Unit. The selection travels on
   * `costKillUnitInstanceId`, never as an effect target. Absent = no kill cost.
   */
  costKillFriendlyUnit?: { scope: "friendly" | "friendlyUnitOrGear" | "friendlyGear" };
  /**
   * R79 — the X (player-chosen amount) component of the cost: the printed
   * "Pay any amount of <resource>" of Ancient Henge (sfd-117-221) and
   * Hextech Anomaly (sfd-083-221).
   *
   * Rules shape. The printed pattern is a Cost within Instructions
   * (204.3 / 204.3.a: "[do X] to [do Y]" — the variable amount IS the amount
   * paid as this cost; 204.3's own worked example is Ancient Henge, and in 1.5
   * that example sits one letter earlier in the 1.5 numbering — the number below is the
   * 1.5 one). The engine pays it at activation instead of at resolution because
   * both consumers are Add abilities: 430.2 (1.5; old 429.2 — 1.5 429.2 is
   * Kill; rule 430.2: "Triggered and activated abilities that Add resources
   * finalize immediately") resolves them as soon as they are
   * finalized, so Priority and Focus never pass in between (430.2.a) and no
   * player can act between "choose X" and "pay X". The activation action is
   * therefore the only observable point of choice, and the outcome is
   * identical to the printed resolution-time payment.
   *
   * `kind` is the resource PAID (the resource produced is the card's own
   * `resolve`, never implied by this field):
   *   - "energy" → X Energy through resources.payEnergy (163.1);
   *   - "power"  → X Power of `domain` (default "Universal" = printed [A])
   *                through resources.payPower (163.2 / 163.2.b).
   * `min`  = the lowest legal X.  0 for the printed "any amount" clause.
   * `max`  = the printed cap, when one exists. Absent = no printed cap: X is
   *          bounded by what the player can actually pay (356 / 203.3).
   * The X selection travels on `activateAbility.x`; validation, enumeration
   * and payment all use the ONE decision function
   * actions.ts::activatedXAmountError.
   *
   * CARRIED (B5 / E8 + E9): the amount reaches resolution through BOTH paths —
   * `ChainItem.x` for the ordinary 377.3 Chain route (written by
   * applyActivateAbility, read by timing.ts) and `AddReactionRequest.x` for the
   * 431.3 payment window. Each resolver reads `ctx.x` only; neither path
   * re-derives the amount from the Rune Pool. `xCost` was formerly gated to
   * `resolvesImmediately` abilities precisely because the Chain could not carry
   * X; that restriction was lifted together with `ChainItem.x`.
   */
  xCost?: {
    kind: "energy" | "power";
    min: number;
    max?: number;
    /** Power domain for kind "power"; default "Universal" ([A]). */
    domain?: string;
  };
  /**
   * "Kill this" as a base cost (429.2 / 429.6, e.g. the Gold gear token:
   * "Kill this, [E]: ..."). The source permanent is Killed as part of paying
   * the cost, BEFORE the linked effect resolves (203.1).
   */
  costKillSource?: boolean;
  costRecycleSource?: true;
  costBanishSource?: boolean;
  /**
   * 377.2.b + 824.1.b.1 / 824.1.c / 824.1.d — "Use this ability only while you
   * have N+ XP." A USE CONDITION, never a cost: it is read live from the
   * controller's XP at activation (inclusive, >=) and NEVER reduces
   * PlayerState.xp. Deliberately NOT costXp — reusing costXp would silently
   * spend the XP. Decided by activationUseConditionError on every path.
   */
  minControllerXp?: number;
  /** R85 — extra live use-condition (null = usable); read by activationUseConditionError. */
  extraUseCondition?: (
    state: import("./types.js").GameState,
    playerId: import("./types.js").PlayerId,
    source: import("./types.js").CardInstance,
  ) => string | null;
  /**
   * P1b-2a (Black Market, rad-158-167) — "Each player may use this ability once on their turn
   * (even if they don't control this [source])." Any player may activate it (the controller
   * check is waived and the activator pays and resolves as the controller of the Chain Item),
   * with the default own-turn timing of the ACTIVATOR. Only a Battlefield pseudo-source may be
   * activated by a non-controller (`battlefieldAbilitySourceId`); a Unit/Gear/Legend spec that
   * sets this is refused by validation.
   */
  anyPlayerMayActivate?: boolean;
  /**
   * P1b-2a — once per (source object, player, turn). The use is consumed when the activation's
   * costs are paid, so a later Counter does not refund it. Counter key:
   * `activatedUseKey` (`${sourceObjectId}|${playerId}|${turnCount}`).
   */
  oncePerPlayerTurn?: boolean | { mode: string };
  onceEachTurn?: true;
  captureSingleBoardTarget?: true;
  snapshotSourceObject?: true;
  /** Target groups selected for this ability's effect (403.2 / 403.4). */
  targets?: readonly ActivatedTargetGroup[];
  /**
   * LEGEND-5 — 355.4 "Move": the ability moves its single chosen Unit and the player must choose
   * the Move Destination (355.4: "choose a valid Location as the Move Destination for each Move").
   * `"to-or-from-base"` is the printed restriction of Yasuo - Unforgiven ("Move a friendly unit to or
   * from its base"): a Unit at a Battlefield may only go to its Base, and a Unit at its Base may only go to a
   * Battlefield. Enumeration and validation both read `actions.ts::activatedMoveDestinationsFor`, and the
   * chosen value travels on the Chain item (`ChainItem.moveDestination`). Requires exactly one target.
   */
  requiresMoveDestination?: "to-or-from-base";
  /**
   * 355.10.d / 355.10.b: the printed "… to a battlefield" (Hexplosives Expert, rad-141-167: "Play a Bomb gear
   * token to a battlefield."). The activating player chooses a Battlefield when activating; the choice is a
   * Location choice, never a card target, and travels on the Chain item (`ChainItem.battlefieldChoice`, the
   * existing field used by the play-time Battlefield choice). Every existing Battlefield is a candidate; the
   * ability declares no restriction on which one. Absent/false = no Battlefield choice (the default). A
   * `resolvesImmediately` ability creates no Chain item, so the combination is refused at registration.
   */
  requiresBattlefieldChoice?: boolean;
  battlefieldChoiceAllowed?: (state: GameState, source: CardInstance, index: number) => boolean;
  /**
   * 429.2: an activated ability that Adds resources "resolves as soon as it is // RULE-DELETED-IN-1.5: 待语义复核
   * finalized"; Priority/Focus do not pass (429.2.a) and it resolves before any // RULE-DELETED-IN-1.5: 待语义复核
   * other outstanding item. The ability is therefore paid AND resolved inside
   * the `activateAbility` action, with NO Chain item and no response window —
   * the printed reminder is "(Abilities that add resources can't be
   * reacted to.)". Absent/false = the ordinary 377.3 Chain path.
   */
  resolvesImmediately?: boolean;
  /**
   * 431.3: the ability is printed with the **[Reaction]** tag. Only an Add
   * ability that is BOTH immediately-resolving (431.2) and Reaction-tagged may
   * be activated while a cost is being paid; see add-reaction.ts. Absent/false
   * = not usable in the payment window (it still works as an ordinary
   * activation, if its timing allows one).
   *
   * NOT the same thing as `reactionTimed` below. This one is the ADD-reaction
   * payment window only (431.3); it grants no Closed-State timing.
   */
  reactionTag?: boolean;
  /**
   * 813.1.c.2 — the printed `[Reaction][>]` on an ACTIVATED ABILITY, which is
   * functionally short for: "This can be activated during Closed States on any
   * player's turn."
   *
   * This is the ONLY timing permission an activated ability can print. It is
   * deliberately a separate field from `reactionTag` (431.3, the Add-reaction
   * payment window): a card can print one without the other, and the two
   * permissions come from different rules. A honeyfruit printing
   * `[Reaction][>] [E]: [Add] [A]` carries BOTH.
   *
   * Read from printed identity only (never mutable state) by the ONE timing
   * decision `actions.ts::activatedTimingError`, which enumeration and
   * validation share. Absent/false = the ability keeps the default timing:
   * 145.2 / 381 — the controlling player's Main Phase, an Open State, not a
   * Showdown, never during a Closed State.
   *
   * Scope note: 813.1.c.2 grants Closed-State activation (Priority holder
   * only), and 813.1.b + 813.2 carry Action's one non-default permission —
   * playing in a Showdown — over to the ability, so the Focus holder may
   * activate it during an Open Showdown (347.1). A non-Reaction ability stays
   * refused there (343.1.b).
   */
  reactionTimed?: boolean;
  /**
   * 806.1.c.2 — the printed `[Action][>]` on an ACTIVATED ABILITY, functionally short for:
   * "This can be activated during showdowns on any player's turn." (806.1.b / 806.2).
   *
   * The timing permission only: in a Showdown Open State the Focus holder alone may
   * activate it (313.4 / 347.1), and it grants nothing in a Closed State (309.1.a — only
   * Reaction does). Outside a Showdown the default own-turn timing (145.2 / 381) still
   * applies (806.2: the permission is inclusive). Read by `actions.ts::activatedTimingError`.
   * Mutually exclusive with `reactionTimed` (one printed timing keyword per ability).
   * Any "If it's your turn" clause is an INSTRUCTION condition (135.2.b.5), checked at
   * resolution by the effect, never by this timing field.
   */
  actionTimed?: boolean;
  /**
   * Empower activation checks the source's remaining capacity (827.1.c.1,
   * 827.1.c.5). The default limit is one status (442.1.b).
   */
  requiresSourceNotEmpowered?: boolean;
  /**
   * The printed effect text after the ":" (rule 377.1). Recorded on the
   * ChainItem for audit/replay only — resolution always comes from `resolve`.
   */
  effectText?: string;
  /**
   * The effect after the ":". MUST be deterministic (no RNG). Exactly one of
   * `resolve` / `effects` is declared; registration generates `resolve` from
   * `effects` (card-effects-spec.ts) and refuses both.
   */
  resolve?: (ctx: ActivatedAbilityContext) => void;
  /**
   * Card Factory — declarative Effect for this ability (card-effects-spec.ts). Only
   * IMPLICIT targets are accepted; a chosen target and `targets` / `choosePlayer` /
   * `xCost` are refused at registration.
   */
  effects?: readonly EffectSpec[];
}

/** Run an Activated Ability's Effect (registration guarantees resolve or effects). */
export function invokeActivatedResolve(spec: ActivatedAbilitySpec, ctx: ActivatedAbilityContext): void {
  if (spec.resolve === undefined) {
    throw new Error(`activated ability ${spec.effectText ?? "(no text)"} has neither resolve nor effects`);
  }
  const resolve = spec.resolve;
  withEffectChoices(ctx.state, {
    controllerId: ctx.playerId,
    instanceId: ctx.instanceId,
    itemType: "activatedAbility",
    targetInstanceIds: ctx.targetInstanceIds ?? [],
  }, () => resolve(ctx));
}

const registry = new Map<string, ActivatedAbilitySpec[]>();

/** Read-only snapshot for the execution-table fingerprint (execution-table-sources.ts). */
export function activatedAbilityRegistryEntries(): readonly (readonly [string, readonly ActivatedAbilitySpec[]])[] {
  return [...registry.entries()];
}

/**
 * Register the Activated Abilities of one entity, in printed order (the
 * abilityIndex of the `activateAbility` action is the index into this array).
 * Registering the same entity twice is a programming error and fails loud.
 */
export function registerActivatedAbilities(
  entityId: string,
  declaredAbilities: ActivatedAbilitySpec[],
): void {
  if (registry.has(entityId)) {
    throw new Error(`Activated abilities already registered: ${entityId}`);
  }
  // Card Factory — declarative `effects` become the ability's resolve here.
  const abilities = declaredAbilities.some((ability) => ability.effects !== undefined)
    ? declaredAbilities.map((ability, index) => effectDeclarationHooks().materializeActivatedEffects(entityId, index, ability))
    : declaredAbilities;
  for (const [index, ability] of abilities.entries()) {
    // 204.1.b: cost options are declarative data; malformed shapes fail loud.
    if (ability.costOptions !== undefined) {
      const options = ability.costOptions as unknown;
      const where = `${entityId}[${index}].costOptions`;
      if (!Array.isArray(options) || options.length === 0) {
        throw new Error(`registerActivatedAbilities: invalid costOptions at ${where}: expected a non-empty array`);
      }
      if (ability.reactionTag === true) {
        throw new Error(`registerActivatedAbilities: ${where} cannot be combined with reactionTag (431.3 window cannot choose an option)`);
      }
      const seen = new Set<string>();
      for (const raw of options as unknown[]) {
        const o = raw as Record<string, unknown> | null;
        if (o === null || typeof o !== "object" || Array.isArray(o) ||
          typeof o.id !== "string" || o.id.length === 0) {
          throw new Error(`registerActivatedAbilities: invalid costOptions at ${where}: each option needs a non-empty string id`);
        }
        if (seen.has(o.id)) {
          throw new Error(`registerActivatedAbilities: duplicate cost option id "${o.id}" at ${where}`);
        }
        seen.add(o.id);
        const unknownKey = Object.keys(o).find((k) => !["id", "costEnergy", "costPower", "costXp", "costExhaust"].includes(k));
        if (unknownKey !== undefined) {
          throw new Error(`registerActivatedAbilities: unknown key "${unknownKey}" in cost option "${o.id}" at ${where}`);
        }
        for (const key of ["costEnergy", "costXp"] as const) {
          const v = o[key];
          if (v !== undefined && (!Number.isInteger(v) || (v as number) < 0)) {
            throw new Error(`registerActivatedAbilities: invalid ${key} in cost option "${o.id}" at ${where}: expected a non-negative integer`);
          }
        }
        const p = o.costPower as { amount?: unknown; domain?: unknown } | undefined;
        if (p !== undefined && (p === null || !Number.isInteger(p.amount) || (p.amount as number) < 0 ||
          typeof p.domain !== "string" || p.domain.trim().length === 0)) {
          throw new Error(`registerActivatedAbilities: invalid costPower in cost option "${o.id}" at ${where}`);
        }
        if (o.costExhaust !== undefined && typeof o.costExhaust !== "boolean") {
          throw new Error(`registerActivatedAbilities: invalid costExhaust in cost option "${o.id}" at ${where}`);
        }
      }
    }
    const cost = ability.costXp;
    if (cost !== undefined && (!Number.isInteger(cost) || cost < 0)) {
      throw new Error(
        `registerActivatedAbilities: invalid costXp at ${entityId}[${index}]: expected a non-negative integer, got ${String(cost)}`,
      );
    }
    const spendBuffCost = ability.costSpendBuff;
    if (spendBuffCost !== undefined && (spendBuffCost !== 1 || ability.reactionTag === true)) {
      throw new Error(
        `registerActivatedAbilities: invalid costSpendBuff at ${entityId}[${index}]: only 1 (self buff, non-Reaction) is supported, got ${String(spendBuffCost)}`,
      );
    }
    const energy = ability.costEnergy;
    if (energy !== undefined && (!Number.isInteger(energy) || energy < 0)) {
      throw new Error(
        `registerActivatedAbilities: invalid costEnergy at ${entityId}[${index}]: expected a non-negative integer, got ${String(energy)}`,
      );
    }
    const power = ability.costPower;
    if (
      power !== undefined &&
      (power === null || typeof power !== "object" ||
        !Number.isInteger(power.amount) || power.amount < 0 ||
        typeof power.domain !== "string" || power.domain.trim().length === 0 ||
        Object.keys(power).length !== 2)
    ) {
      throw new Error(
        `registerActivatedAbilities: invalid costPower at ${entityId}[${index}]: expected { amount: non-negative integer, domain: non-empty string }`,
      );
    }
    const recycle = ability.costRecycleFromTrash;
    if (recycle !== undefined && (!Number.isInteger(recycle) || recycle < 0)) {
      throw new Error(
        `registerActivatedAbilities: invalid costRecycleFromTrash at ${entityId}[${index}]: expected a non-negative integer, got ${String(recycle)}`,
      );
    }
    const recycleType = ability.costRecycleCardType as unknown;
    if (recycleType !== undefined && (recycle === undefined || recycle === 0 || recycleType !== "Unit")) {
      throw new Error(
        `registerActivatedAbilities: invalid costRecycleCardType at ${entityId}[${index}]: expected "Unit" alongside a non-zero costRecycleFromTrash`,
      );
    }
    const banish = ability.costBanishFromTrash as unknown;
    if (banish !== undefined) {
      const shape = banish as { count?: unknown; types?: unknown } | null;
      const typesOk = Array.isArray(shape?.types) && shape.types.length === 2 &&
        shape.types[0] === "Unit" && shape.types[1] === "Gear";
      if (shape === null || typeof shape !== "object" || shape.count !== 1 || !typesOk ||
        Object.keys(shape).length !== 2) {
        throw new Error(
          `registerActivatedAbilities: invalid costBanishFromTrash at ${entityId}[${index}]: expected { count: 1, types: ["Unit", "Gear"] }`,
        );
      }
    }
    // 423.1.a: a hand-discard cost is declarative data; a malformed shape must
    // fail at registration, never silently become a free ability.
    const discard = ability.costDiscardFromHand as unknown;
    if (discard !== undefined) {
      const shape = discard as { count?: unknown; types?: unknown } | null;
      const allowed = ["Unit", "Gear", "Spell"];
      const typesOk = Array.isArray(shape?.types) && shape.types.length >= 1 &&
        (shape.types as unknown[]).every((t) => typeof t === "string" && allowed.includes(t));
      if (shape === null || typeof shape !== "object" || shape.count !== 1 || !typesOk ||
        Object.keys(shape).length !== 2) {
        throw new Error(
          `registerActivatedAbilities: invalid costDiscardFromHand at ${entityId}[${index}]: expected { count: 1, types: ("Unit" | "Gear" | "Spell")[] }`,
        );
      }
    }
    if (ability.costKillFriendlyUnit !== undefined) {
      const kill = ability.costKillFriendlyUnit as unknown;
      if (
        kill === null ||
        typeof kill !== "object" ||
        Array.isArray(kill) ||
        !["friendly", "friendlyUnitOrGear", "friendlyGear"].includes((kill as { scope: string }).scope) ||
        Object.keys(kill).length !== 1
      ) {
        throw new Error(
          `registerActivatedAbilities: invalid costKillFriendlyUnit at ${entityId}[${index}]: expected friendly, friendlyGear or friendlyUnitOrGear scope`,
        );
      }
    }
    // R79: an X cost is declarative data. A malformed shape must fail at
    // registration, never be silently treated as "no X cost" (which would turn
    // a paid ability into a free one).
    if (ability.xCost !== undefined) {
      const shape = ability.xCost as unknown as {
        kind?: unknown; min?: unknown; max?: unknown; domain?: unknown;
      };
      const kindOk = shape !== null && typeof shape === "object" && !Array.isArray(shape) &&
        (shape.kind === "energy" || shape.kind === "power");
      const minOk = Number.isInteger(shape?.min) && (shape.min as number) >= 0;
      const maxOk = shape?.max === undefined ||
        (Number.isInteger(shape.max) && (shape.max as number) >= (shape.min as number));
      const domainOk = shape?.domain === undefined ||
        (typeof shape.domain === "string" && shape.domain.trim().length > 0);
      const keysOk = shape !== null && typeof shape === "object" &&
        Object.keys(shape).every((key) => ["kind", "min", "max", "domain"].includes(key));
      if (!kindOk || !minOk || !maxOk || !domainOk || !keysOk) {
        throw new Error(
          `registerActivatedAbilities: invalid xCost at ${entityId}[${index}]: expected { kind: "energy"|"power", min: non-negative integer, max?: integer >= min, domain?: non-empty string }`,
        );
      }
      if (shape.kind === "energy" && shape.domain !== undefined) {
        throw new Error(
          `registerActivatedAbilities: invalid xCost at ${entityId}[${index}]: "domain" only applies to kind "power" (Energy has no Domain)`,
        );
      }
      // B5 / E8: an X cost is no longer restricted to `resolvesImmediately`
      // abilities — `ChainItem.x` now carries the amount from activation to
      // resolution (204.3.a), so a Chained X ability reads the amount actually
      // paid instead of resolving with X = 0. The field is still written ONLY
      // by the activation path and only for a spec that declares `xCost`.
    }
    if (ability.minControllerXp !== undefined &&
      (!Number.isInteger(ability.minControllerXp) || ability.minControllerXp < 1)) {
      throw new Error(
        `registerActivatedAbilities: invalid minControllerXp at ${entityId}[${index}]: expected a positive integer, got ${String(ability.minControllerXp)}`,
      );
    }
    // "Choose a player" is the only effect target of its ability (355.7).
    if (ability.choosePlayer && (ability.targets ?? []).length > 0) {
      throw new Error(
        `registerActivatedAbilities: choosePlayer cannot be combined with unit targets at ${entityId}[${index}]`,
      );
    }
    if (ability.costDisempowerSource !== undefined && typeof ability.costDisempowerSource !== "boolean") {
      throw new Error(`registerActivatedAbilities: invalid costDisempowerSource at ${entityId}[${index}]: expected a boolean`);
    }
    // E6: a target group is declarative data; an unsupported shape must fail at
    // registration, never become a silently empty candidate pool.
    if (ability.targets !== undefined) {
      for (const [groupIndex, group] of (ability.targets as readonly unknown[]).entries()) {
        const g = group as Record<string, unknown> | null;
        const bad = (why: string): never => {
          throw new Error(
            `registerActivatedAbilities: unsupported target group at ${entityId}[${index}].targets[${groupIndex}]: ${why}`,
          );
        };
        if (g === null || typeof g !== "object" || Array.isArray(g)) bad("expected an object");
        const shape = g as Record<string, unknown>;
        if (shape.kind === "trashCard") {
          const unknownKey = Object.keys(shape).find(key => !["kind", "scope", "description", "countMin", "countMax", "cardTypes", "tags"].includes(key));
          if (unknownKey !== undefined) bad(`unknown trash selector key "${unknownKey}"`);
          const { spell } = trashSelector(group as TrashSelectorConfig);
          if (spell.countMin !== spell.countMax && ability.targets.length > 1) bad("a variable count range requires a single-group ability");
          continue;
        }
        const unknownKey = Object.keys(shape).find((key) => !TARGET_GROUP_KEYS.includes(key));
        if (unknownKey !== undefined) bad(`unknown key "${unknownKey}"`);
        // kind: one kind, or a non-empty list of distinct kinds (the composable union, see ActivatedTargetGroup).
        const kindList: unknown[] = Array.isArray(shape.kind) ? (shape.kind as unknown[]) : [shape.kind];
        const kindOk = kindList.length > 0 && kindList.every((k) => k === "unit" || k === "gear" || k === "hidden" || k === "rune") &&
          new Set(kindList).size === kindList.length;
        if (!kindOk) bad(`kind must be "unit", "gear", "hidden", "rune" or a non-empty list of distinct kinds, got ${JSON.stringify(shape.kind)}`);
        if (kindList.includes("rune") && shape.location !== "board") bad(`a rune group requires location "board"`);
        const isGearGroup = kindList.includes("gear");
        const hasHidden = kindList.includes("hidden");
        const unitOnly = kindList.length === 1 && kindList[0] === "unit";
        const onlyGear = kindList.length > 0 && kindList.every((k) => k === "gear");
        if (shape.differentLocationFromSource !== undefined && (!unitOnly || shape.differentLocationFromSource !== true)) {
          bad("differentLocationFromSource requires a Unit group and the value true");
        }
        if (shape.scope !== "enemy" && shape.scope !== "friendly" && shape.scope !== "any") {
          bad(`scope must be "enemy"|"friendly"|"any", got ${String(shape.scope)}`);
        }
        const locationOk = shape.location === "battlefield" || shape.location === "board" ||
          (onlyGear && shape.location === "base");
        if (shape.location !== undefined && !locationOk) {
          bad(`location must be "battlefield"|"board"${onlyGear ? '|"base"' : ""}, got ${String(shape.location)}`);
        }
        if ((isGearGroup || hasHidden) && shape.location === undefined) {
          bad(`a gear or hidden group must name its location ("base"|"battlefield"|"board"); there is no default`);
        }
        if (hasHidden && shape.filter !== undefined) bad(`a hidden group takes no filter (facedown cards have no readiness filter here)`);
        if (isGearGroup && shape.tagFilter !== undefined) bad(`tagFilter applies to units only, not gear`);
        if (isGearGroup && shape.filter === "attacking-here") {
          bad(`filter "attacking-here" applies to units only (attack events are unit events), not gear`);
        }
        if (!unitOnly && (shape.tagFilter !== undefined || shape.filter === "attacking-here" || shape.filter === "in-showdown")) {
          bad(`tagFilter and the unit filters apply to units only; a group naming gear or hidden cards cannot use them`);
        }
        if (shape.excludeSource !== undefined && typeof shape.excludeSource !== "boolean") {
          bad("excludeSource must be a boolean");
        }
        if (shape.filter !== undefined && shape.filter !== "attacking-here" && shape.filter !== "exhausted" && shape.filter !== "in-showdown") {
          bad(`filter must be "attacking-here", "exhausted" or "in-showdown", got ${String(shape.filter)}`);
        }
        // "in a showdown" (Rogue Assassin, 135.2.b.5 example): a Unit at the Battlefield of the
        // current Showdown (activeShowdown.battlefieldIndex, the same reading as Syndra's
        // "I'm in a showdown", primitives-g1-b.ts). A Unit only: Gear have no showdown membership here.
        if (shape.filter === "in-showdown" && isGearGroup) {
          bad(`filter "in-showdown" applies to units only, not gear`);
        }
        // LEGEND-24: gear-only attachment state and Equipment restriction (435.1 / 150.1 / 818.5).
        if (shape.attachment !== undefined) {
          if (!onlyGear) bad(`attachment applies to gear-only groups`);
          if (shape.attachment !== "detached" && shape.attachment !== "attached") {
            bad(`attachment must be "detached" or "attached", got ${String(shape.attachment)}`);
          }
        }
        if (shape.equipment !== undefined) {
          if (!onlyGear) bad(`equipment applies to gear-only groups`);
          if (shape.equipment !== true) bad(`equipment must be true, got ${String(shape.equipment)}`);
        }
        if (shape.tagFilter !== undefined && shape.tagFilter !== "named-tag") {
          bad(`tagFilter must be "named-tag", got ${String(shape.tagFilter)}`);
        }
        if (shape.owner !== undefined && shape.owner !== "self") bad(`owner must be "self", got ${String(shape.owner)}`);
        if (shape.namePrefix !== undefined && (typeof shape.namePrefix !== "string" || shape.namePrefix.length === 0)) {
          bad("namePrefix must be a non-empty string");
        }
        if (shape.includeChampionZone !== undefined && shape.includeChampionZone !== true) {
          bad(`includeChampionZone must be true when present, got ${String(shape.includeChampionZone)}`);
        }
        if (!unitOnly && (shape.owner !== undefined || shape.namePrefix !== undefined || shape.includeChampionZone !== undefined)) {
          bad("owner / namePrefix / includeChampionZone apply to units only, not gear");
        }
        if (shape.includeChampionZone === true && shape.location !== "board") {
          bad(`includeChampionZone requires location "board" (the Champion Zone is a Board-adjacent zone of the owner), got ${String(shape.location)}`);
        }
        if (shape.filter === "attacking-here" && shape.location === "board") {
          bad(`filter "attacking-here" requires location "battlefield" (attack events are per battlefield)`);
        }
        // 355.13: count range — integers, 0 <= countMin <= countMax, countMax >= 1.
        const gMin = shape.countMin === undefined ? 1 : shape.countMin;
        const gMax = shape.countMax === undefined ? 1 : shape.countMax;
        if (!Number.isInteger(gMin) || !Number.isInteger(gMax) ||
          (gMin as number) < 0 || (gMax as number) < 1 || (gMin as number) > (gMax as number)) {
          bad(`count range must satisfy integer 0 <= countMin <= countMax and countMax >= 1, got ${String(shape.countMin)}..${String(shape.countMax)}`);
        }
        if (gMin !== gMax && (ability.targets as readonly unknown[]).length > 1) {
          bad(`a variable count range (countMin !== countMax) is only supported on a single-group ability (the flat target list would be ambiguous)`);
        }
      }
    }
    if (ability.costExhaust !== undefined && typeof ability.costExhaust !== "boolean") {
      throw new Error(
        `registerActivatedAbilities: invalid costExhaust at ${entityId}[${index}]: expected a boolean, got ${String(ability.costExhaust)}`,
      );
    }
    if (ability.costExhaustUnit !== undefined) {
      const exhaustUnit = ability.costExhaustUnit as unknown;
      const scope = ability.costExhaustUnit?.scope;
      if (
        exhaustUnit === null ||
        typeof exhaustUnit !== "object" ||
        Array.isArray(exhaustUnit) ||
        (scope !== "friendly" && scope !== "friendlyIncludingSelf") ||
        (scope === "friendlyIncludingSelf" && ability.costExhaust === true) ||
        Object.keys(exhaustUnit).length !== 1
      ) {
        throw new Error(
          `registerActivatedAbilities: invalid costExhaustUnit at ${entityId}[${index}]: expected friendly or friendlyIncludingSelf (without a separate self exhaust)`,
        );
      }
    }
    if (ability.costKillSource !== undefined && typeof ability.costKillSource !== "boolean") {
      throw new Error(
        `registerActivatedAbilities: invalid costKillSource at ${entityId}[${index}]: expected a boolean, got ${String(ability.costKillSource)}`,
      );
    }
    if (ability.actionTimed !== undefined && typeof ability.actionTimed !== "boolean") {
      throw new Error(`registerActivatedAbilities: invalid actionTimed at ${entityId}[${index}]: expected a boolean`);
    }
    if (ability.actionTimed === true && ability.reactionTimed === true) {
      throw new Error(`registerActivatedAbilities: actionTimed and reactionTimed are mutually exclusive at ${entityId}[${index}]`);
    }
    if (
      ability.resolvesImmediately !== undefined &&
      typeof ability.resolvesImmediately !== "boolean"
    ) {
      throw new Error(
        `registerActivatedAbilities: invalid resolvesImmediately at ${entityId}[${index}]: expected a boolean, got ${String(ability.resolvesImmediately)}`,
      );
    }
    // 355.10.d: a Battlefield choice rides on the Chain item; a resolvesImmediately ability has none.
    if (ability.battlefieldChoiceAllowed !== undefined &&
        (!ability.requiresBattlefieldChoice || typeof ability.battlefieldChoiceAllowed !== "function")) {
      throw new Error(`registerActivatedAbilities: battlefieldChoiceAllowed requires a Battlefield choice at ${entityId}[${index}]`);
    }
    if (ability.requiresBattlefieldChoice !== undefined) {
      if (typeof ability.requiresBattlefieldChoice !== "boolean") {
        throw new Error(
          `registerActivatedAbilities: invalid requiresBattlefieldChoice at ${entityId}[${index}]: expected a boolean, got ${String(ability.requiresBattlefieldChoice)}`,
        );
      }
      if (ability.requiresBattlefieldChoice === true && ability.resolvesImmediately === true) {
        throw new Error(
          `registerActivatedAbilities: requiresBattlefieldChoice cannot be combined with resolvesImmediately at ${entityId}[${index}] — the Battlefield choice travels on the Chain item (355.10.d) and a resolvesImmediately ability creates none; the combination is not supported`,
        );
      }
    }
    // LEGEND-6 — 355.4: a Move Destination is chosen at activation and travels on the Chain item
    // (`ChainItem.moveDestination`). A `resolvesImmediately` ability never creates a Chain item, so the
    // destination has nowhere to travel: the combination is unwired and refused at registration, never
    // left as undefined behaviour.
    if (ability.requiresMoveDestination !== undefined) {
      if (ability.requiresMoveDestination !== "to-or-from-base") {
        throw new Error(
          `registerActivatedAbilities: invalid requiresMoveDestination at ${entityId}[${index}]: expected "to-or-from-base", got ${String(ability.requiresMoveDestination)}`,
        );
      }
      if (ability.resolvesImmediately === true) {
        throw new Error(
          `registerActivatedAbilities: requiresMoveDestination cannot be combined with resolvesImmediately at ${entityId}[${index}] — the Move Destination travels on the Chain item (355.4) and a resolvesImmediately ability creates none; the combination is not supported`,
        );
      }
    }
  }
  registry.set(entityId, [...abilities]);
}

const TARGET_GROUP_KEYS = ["kind", "scope", "location", "excludeSource", "differentLocationFromSource", "filter", "tagFilter", "countMin", "countMax", "owner", "namePrefix", "includeChampionZone", "attachment", "equipment"];

/** An activated group's effective count range (355.13): absent = exactly one. */
export function activatedGroupRange(group: ActivatedTargetGroup): { min: number; max: number } {
  return { min: group.countMin ?? 1, max: group.countMax ?? 1 };
}

/**
 * 377.2.b — the SINGLE use-condition decision shared by enumeration, validation,
 * apply and the 431.3 Add-Reaction window. null = usable. Reads live state
 * (824.1.d: inactive as soon as the controller has less than N XP); never mutates.
 * `source` is carried so further 377.2.b conditions can land here.
 */
export function activationUseConditionError(
  state: import("./types.js").GameState,
  playerId: import("./types.js").PlayerId,
  source: import("./types.js").CardInstance,
  spec: ActivatedAbilitySpec,
): string | null {
  if (spec.costRecycleSource && (source.zone !== "runeBoard" || !state.players[playerId].runeBoard.includes(source))) {
    return `Recycle this requires a controlled Rune on the Rune Board`;
  }
  if (spec.costKillSource && source.cardType !== "Gear" && !isUnitInstance(source)) {
    return `Only a unit or gear can pay "Kill this" (${source.entityId})`;
  }
  if (spec.requiresTurnFact && !turnLedgerCount(state, playerId, spec.requiresTurnFact)) return `Ability requires ${spec.requiresTurnFact} this turn`;
  const min = spec.minControllerXp;
  if (min !== undefined) {
    const xp = state.players[playerId].xp;
    if (xp < min) {
      return `"${source.entityId}" ability may be used only while its controller has ${min}+ XP; player ${playerId} has ${xp} (rules 377.2.b / 824.1.c)`;
    }
  }
  const mode = typeof spec.oncePerPlayerTurn === "object" ? spec.oncePerPlayerTurn.mode : undefined;
  if (spec.oncePerPlayerTurn && activatedUseRecorded(state, source, playerId, mode)) {
    if (mode !== undefined) return `Player ${playerId} already chose mode "${mode}" for this object this turn`;
    return `"${source.entityId}" ability may be used only once per player per turn; player ${playerId} already used it this turn (P1b-2a)`;
  }
  if (spec.onceEachTurn && state.players.some(player => activatedUseRecorded(state, source, player.id))) {
    return `"${source.entityId}" ability has already been used this turn`;
  }
  if (spec.extraUseCondition !== undefined) return spec.extraUseCondition(state, playerId, source);
  return null;
}

/** P1b-2a — instanceId prefix of a Battlefield's pseudo ability source (a Battlefield has no CardInstance). */
export const BATTLEFIELD_ABILITY_SOURCE_PREFIX = "battlefield-source:";

/** The pseudo instanceId an `activateAbility` action names to use the ability of the Battlefield at `index`. */
export function battlefieldAbilitySourceId(index: number): string {
  return `${BATTLEFIELD_ABILITY_SOURCE_PREFIX}${index}`;
}

/**
 * P1b-2a — resolve a Battlefield pseudo-source id to a transient CardInstance carrying the
 * Battlefield's printed entityId. Never stored in the GameState. Undefined when the id is not a
 * pseudo-source id or the Battlefield slot does not exist. The source is "controlled" by the
 * Battlefield's controller (or its slot-index owner when uncontrolled) only for display; the
 * validator never reads controllerId for it (`anyPlayerMayActivate`).
 */
export function battlefieldAbilitySourceOf(
  state: import("./types.js").GameState,
  instanceId: string,
): import("./types.js").CardInstance | undefined {
  if (!instanceId.startsWith(BATTLEFIELD_ABILITY_SOURCE_PREFIX)) return undefined;
  const index = Number(instanceId.slice(BATTLEFIELD_ABILITY_SOURCE_PREFIX.length));
  if (!Number.isInteger(index) || index < 0) return undefined;
  const bf = state.battlefields[index];
  if (!bf) return undefined;
  const controller = bf.controllerId ?? (index === 0 || index === 1 ? index : state.turnPlayerId);
  return {
    instanceId,
    entityId: bf.cardEntityId,
    ownerId: controller,
    controllerId: controller,
    zone: "battlefield",
    battlefieldIndex: index,
    exhausted: false,
    damage: 0,
    modifiers: [],
    buffs: 0,
    hidden: false,
    empowered: false,
    stunned: false,
    cardType: "Battlefield",
    domains: [],
    energy: 0,
    might: 0,
    power: 0,
  } as import("./types.js").CardInstance;
}

/**
 * The ledger key of one use: source OBJECT (a Battlefield pseudo-source carries its entity so a
 * different card at the same slot is a new object), the activating player and the turn.
 */
export function activatedUseKey(
  state: import("./types.js").GameState,
  source: import("./types.js").CardInstance,
  playerId: import("./types.js").PlayerId,
  mode?: string,
): string {
  if (mode !== undefined) return JSON.stringify([source.instanceId, source.boardObjectKey, playerId, state.turnCount, mode]);
  return `${source.instanceId}#${source.entityId}|${playerId}|${state.turnCount}`;
}

export function activatedUseRecorded(
  state: import("./types.js").GameState,
  source: import("./types.js").CardInstance,
  playerId: import("./types.js").PlayerId,
  mode?: string,
): boolean {
  return state.activatedUsesThisTurn?.[activatedUseKey(state, source, playerId, mode)] === true;
}

/** Consume the use (called once, when the activation's costs have been paid). */
export function recordActivatedUse(
  state: import("./types.js").GameState,
  source: import("./types.js").CardInstance,
  playerId: import("./types.js").PlayerId,
  mode?: string,
): void {
  if (mode !== undefined) source.boardObjectKey ??= `chain-${state.chainItemIdCounter + 1}`;
  state.activatedUsesThisTurn = {
    ...state.activatedUsesThisTurn,
    [activatedUseKey(state, source, playerId, mode)]: true,
  };
}

/**
 * Reviewed identical Legend printings read the base ability table, preserving printed indices.
 * X2: a folded Legend loser ID reads the winner's registered abilities (its own id is
 * never registered; see carddefs.ts `isRegistrableEntityId`). Loser ids are not rewritten
 * on the instance; only the ability table is keyed by the winner.
 */
function abilityTableKey(entityId: string): string {
  if (registry.has(entityId)) return entityId;
  const definitionAlias = LEGACY_DEFINITION_ALIASES[entityId];
  if (definitionAlias !== undefined && registry.has(definitionAlias)) return definitionAlias;
  const printingBase = identicalLegendPrintingBase(entityId);
  if (printingBase !== undefined) return printingBase;
  return foldedAliasForLoserEntityId(entityId)?.winnerEntityId ?? entityId;
}

function directActivationGrants(source: CardInstance, state?: GameState): readonly AbilityReference[] {
  if (state && source.zone === "legendZone" && source.cardType === "Legend" && !source.hidden) {
    const grants = state.battlefields.flatMap(field => field.controllerId === source.controllerId
      ? getCardDefinition(field.cardEntityId)?.friendlyLegendActivatedGrantsWhileControlled ?? [] : []);
    const unitGrants = boardUnitsOrGears(state, source.controllerId).filter(isFaceUpUnit).flatMap(donor =>
      getCardDefinition(donor.copiedRulesEntityId ?? donor.entityId)?.friendlyLegendActivatedGrantsWhileControlled ?? []);
    return [...(source.grantedActivations ?? []), ...grants, ...unitGrants];
  }
  const field = source.zone === "battlefield" && source.battlefieldIndex !== undefined && isFaceUpUnit(source)
    ? state?.battlefields[source.battlefieldIndex] : undefined;
  const here = field && getCardDefinition(field.cardEntityId)?.unitActivatedGrantsHere;
  const copied = state && isFaceUpUnit(source) ? attachedEffectText(state, source).flatMap(record => {
    const entityId = record.traits.rulesEntityId!;
    return activatedAbilitiesOf(entityId).map((_, abilityIndex) => ({ entityId, abilityIndex }));
  }) : [];
  const personal = copied.length ? [...(source.grantedActivations ?? []), ...copied] : source.grantedActivations;
  if (!here?.length) return personal ?? [];
  return personal?.length ? [...personal, ...here] : here;
}

function activationGrants(source: CardInstance, state?: GameState): readonly AbilityReference[] {
  const direct = directActivationGrants(source, state);
  const rules = source.copiedRulesEntityId ?? source.entityId;
  if (!state || source.hidden || (source.zone !== "base" && source.zone !== "battlefield" && source.zone !== "legendZone") ||
      !getCardDefinition(rules)?.inheritsFriendlyExhaustAbilities) return direct;

  const ownTable = abilityTableKey(rules);
  const grants = [...direct];
  const legends = legendZoneCardsOf(state.players[source.controllerId]).filter(legend =>
    !legend.hidden && legend.cardType === "Legend" && legend.controllerId === source.controllerId);
  for (const donor of [...boardUnitsOrGears(state, source.controllerId), ...legends]) {
    if (donor.instanceId === source.instanceId) continue;
    const entityId = abilityTableKey(donor.copiedRulesEntityId ?? donor.entityId);
    const printed: AbilityReference[] = (registry.get(entityId) ?? []).map((_, abilityIndex) => ({ entityId, abilityIndex }));
    for (const ref of [...printed, ...directActivationGrants(donor, state)]) {
      if (!ref.granted && ref.entityId === ownTable) continue;
      const spec = referencedAbility(ref)!;
      const exhaustsSource = spec.costOptions?.some(option => option.costExhaust) ?? spec.costExhaust;
      if (exhaustsSource && !grants.some(other => other.entityId === ref.entityId &&
          other.abilityIndex === ref.abilityIndex && other.granted === ref.granted)) grants.push(ref);
    }
  }
  return grants;
}

/** Printed abilities first, followed by direct grants and live inherited references. */
export function activatedAbilitiesOf(source: string | CardInstance, state?: GameState): readonly ActivatedAbilitySpec[] {
  const entityId = typeof source === "string" ? source : source.copiedRulesEntityId ?? source.entityId;
  const printed = registry.get(abilityTableKey(entityId)) ?? [];
  if (typeof source === "string") return printed;
  const grants = activationGrants(source, state);
  return grants.length ? [...printed, ...grants.map(ref => referencedAbility(ref)!)] : printed;
}

function grantedAbility(ref: AbilityReference): ActivatedAbilitySpec {
  const spec = getCardDefinition(ref.entityId)?.grantsActivatedAbilities?.[ref.abilityIndex];
  if (!spec) throw new Error(`Missing granted ability ${ref.entityId}[${ref.abilityIndex}]`);
  return spec;
}

export function grantActivatedAbility(recipient: CardInstance, entityId: string, abilityIndex: number, duration: ModifierDuration): void {
  const ref = { entityId, abilityIndex, granted: true as const };
  grantedAbility(ref);
  (recipient.grantedActivations ??= []).push({ ...ref, duration });
}

export function activatedAbilityReference(source: CardInstance, abilityIndex: number, state?: GameState): AbilityReference | undefined {
  const rules = source.copiedRulesEntityId ?? source.entityId;
  const grant = activationGrants(source, state)[abilityIndex - activatedAbilitiesOf(rules).length];
  if (grant) return { entityId: grant.entityId, abilityIndex: grant.abilityIndex, ...(grant.granted && { granted: true }) };
  return source.copiedRulesEntityId === undefined ? undefined : { entityId: rules, abilityIndex };
}

export function referencedAbility(ref: AbilityReference): ActivatedAbilitySpec | undefined {
  return ref.granted ? grantedAbility(ref) : activatedAbilityAt(ref.entityId, ref.abilityIndex);
}

export function isBattlefieldGrant(ref: AbilityReference | undefined): boolean {
  return ref?.granted === true && registryScopeOf(ref.entityId) === "battlefield";
}

/** One ability by printed index, or undefined when the entity has no such index. */
export function activatedAbilityAt(
  source: string | CardInstance,
  abilityIndex: number,
  state?: GameState,
): ActivatedAbilitySpec | undefined {
  if (!Number.isInteger(abilityIndex) || abilityIndex < 0) return undefined;
  return activatedAbilitiesOf(source, state)[abilityIndex];
}

/** Ready friendly Units in Base or at a Battlefield that may pay the chosen-unit cost. */
export function exhaustUnitCandidates(
  state: import("./types.js").GameState,
  playerId: import("./types.js").PlayerId,
  sourceInstanceId: string,
  scope: NonNullable<ActivatedAbilitySpec["costExhaustUnit"]>["scope"] = "friendly",
): import("./types.js").CardInstance[] {
  const candidates: import("./types.js").CardInstance[] = [];
  const add = (card: import("./types.js").CardInstance): void => {
    if (
      (scope === "friendlyIncludingSelf" || card.instanceId !== sourceInstanceId) &&
      card.controllerId === playerId &&
      isUnitInstance(card) &&
      (card.zone === "base" || card.zone === "battlefield") &&
      !card.exhausted
    ) {
      candidates.push(card);
    }
  };
  for (const player of state.players) {
    for (const card of player.base) add(card);
  }
  for (const battlefield of state.battlefields) {
    for (const card of battlefield.units) add(card);
  }
  return candidates;
}
