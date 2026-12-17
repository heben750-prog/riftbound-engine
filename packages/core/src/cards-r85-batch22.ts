/**
 *
 * PURE module: importing it registers nothing. `cards-real.ts` calls
 * `registerR85Batch22GlobalDefinitions()` next to the batch 17–21 calls.
 *
 * (unl-111-219, sfd-047-221, ogn-182-298, sfd-171-221, ogn-209-298,
 * ogn-044-298, ogn-124-298, sfd-012-221, sfd-027-221, ogn-167-298), never
 * from the brief.
 *
 * Brief divergences (verified against source + canonical data before writing):
 *  - Grove of the God-Willow (ogn-280-298) is ALREADY implemented and
 *    registered by `cards-b1b-first-batch.ts` (`GroveOfTheGodWillow`, global
 *    module side effect). It is not written a second time.
 *  - Blossoming Dreamroot (rad-024-167) is RAD-ONLY
 *    (`canonical-manifest.json::radOnlyEntityIds`); the batch rule forbids RAD,
 *    so it is not written. See `R85_BATCH22_SKIPPED`.
 *
 * Tiny helpers introduced (one per card family):
 *  - `cannotMoveToBase` (#1): actions.ts move enumeration + validation.
 *  - `readyWhenBuffed` (#3): buffs.ts::buffUnit calls the existing readyUnit.
 *  - Gear source-self `died` event (#4): gear.ts::killGear emits it for a
 *    non-token Gear that declares a "died" ability (the existing `gearDied`
 *    event is source-OTHER and cannot serve "When THIS is killed").
 *  - `tokensEnterReady` (#5): tokens.ts::insertToken reads the controller's
 *    board once at placement.
 *  - `per-card-played-this-turn` (#9): actions.ts::conditionalCostReductionFor
 *    reads the existing `cardsPlayedThisTurn` ledger.
 *  - `filter: "exhausted"` (#8): the existing activated target group.
 *  - `hand-at-most-2` (#10): a new member of the existing closed
 *    `EntersReadyCondition` vocabulary, read by
 *    battlefield-control.ts::entersReadyConditionMet.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import {
  activatedAbilitiesOf,
  registerActivatedAbilities,
} from "./activated.js";
import { buffUnit } from "./buffs.js";
import { DiscardPauseSignal } from "./discard.js";
import { beginKillOwnChoice } from "./sequential-choice.js";
import {
  destroyUnitEffect,
  drawCards,
  effectiveMight,
  findUnit,
  modifyMight,
} from "./effects.js";
import { CARD_PLAYED_TRIGGER_WHEN, DISCARDED_TRIGGER_WHEN, type TriggerEvent } from "./triggers.js";
import type { GameState, PlayerId } from "./types.js";
import { appliedByActivated } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared helpers ─────────────────────────────────────────

/** The effect target of the activated ability currently resolving. */
function activatedChainTarget(state: GameState, instanceId: string): string | undefined {
  const item = [...state.chain].reverse().find(
    (candidate) => candidate.instanceId === instanceId && candidate.itemType === "activatedAbility",
  );
  return item?.targetInstanceIds?.[0];
}

/** A face-up Unit on the Board (Base or Battlefield) — 355.9.a.1. */
function boardUnit(state: GameState, instanceId: string) {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/** Every Unit a player controls on the Board, in stable board order. */
function boardUnitsOf(state: GameState, playerId: PlayerId) {
  const units = [];
  for (const card of state.players[playerId].base) {
    if (isUnitInstance(card) && !card.hidden) units.push(card);
  }
  for (const battlefield of state.battlefields) {
    for (const card of battlefield.units) {
      if (card.controllerId === playerId && isUnitInstance(card) && !card.hidden) {
        units.push(card);
      }
    }
  }
  return units;
}

// ─── 1. Determined Sentry (unl-111-219) ─────────────────────

export const DETERMINED_SENTRY_ENTITY_ID = "Determined Sentry::Unit";

/**
 * 坚定哨兵 — Unit, 1 Energy (Body), Might 1.
 *   "I can't move to base."
 *
 * 144.4.b: a Standard Move from a Battlefield to Base is never legal for this
 * source; both `getMoveUnitActions` and `validateMoveUnitAction` read the same
 * declared flag, so enumeration and validation cannot diverge.
 */
export const DeterminedSentry: CardDefinition = {
  entityId: DETERMINED_SENTRY_ENTITY_ID,
  name: "Determined Sentry",
  cardType: "Unit",
  cost: { energy: 1, powerAmount: 0, powerDomain: "Body" },
  cannotMoveToBase: true,
  targets: [],
  requires: ["continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "unl-111-219; 'I can't move to base.' — 144.4.b (Battlefield → Base), " +
    "812.1/812.2 (continuous static restriction), read by both move " +
    "enumeration and validation.",
  resolve: () => {},
};

// ─── 3. Simian Ancestor (sfd-047-221) ───────────────────────

export const SIMIAN_ANCESTOR_ENTITY_ID = "Simian Ancestor::Unit";

/**
 * 猿祖 — Unit, 5 Energy + 1 Calm Power, Might 5.
 *   "When you buff me, ready me."
 *
 * 427.1.b: the [Buff] resource is applied by buffs.ts::buffUnit (no stacking).
 * 383.3.a / 416.1: the existing buffed event records the friendly applier;
 * the declared Ready effect resolves as a triggered ability on the Chain.
 */
export const SimianAncestor: CardDefinition = {
  entityId: SIMIAN_ANCESTOR_ENTITY_ID,
  name: "Simian Ancestor",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "buff", "ready", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "sfd-047-221; 'When you buff me, ready me.' — 427.1.b ([Buff] resource, " +
    "no stacking), 416.1 (Ready), 383.4 (triggered ability)",
  resolve: () => {},
  // 383.3.a / 427.1.b: `buffed` checks the recorded applier, and the
  // condition binds the event to this permanent. Ready resolves on the Chain.
  triggeredAbilities: [{
    when: "buffed",
    condition: (_state, source, event) => event?.kind === "buffed" && event.sourceInstanceId === source.instanceId,
    ruleBasis: "core-20261009: sfd-047-221 / 383.3.a, 427.1.b, 416.1",
    effects: [{ op: "ready", target: { description: "me", countMin: 0, countMax: 0, implicit: "self", isValid: () => false } }],
  }],
};

// ─── 4. Scrapheap (ogn-182-298) ─────────────────────────────

export const SCRAPHEAP_ENTITY_ID = "Scrapheap::Gear";

/**
 * 废料堆 — Gear, 2 Energy (Chaos).
 *   "When this is played, discarded, or killed, draw 1."
 *
 * Three source-self events, one shared effect (431 draw):
 *  - `played` (383.4.a.2) — the ordinary play-event pass;
 *  - `discarded` (423.1) — queueDiscardedTriggers evaluates the Trash snapshot;
 *  - `died` (428.2) — gear.ts::killGear now emits the self `died` shape for a
 *    non-token Gear that declares one (the sibling `gearDied` is source-OTHER).
 */
export const Scrapheap: CardDefinition = {
  entityId: SCRAPHEAP_ENTITY_ID,
  name: "Scrapheap",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Chaos" },
    equippable: false,
  },
  targets: [],
  requires: ["gear", "triggered-ability", "draw"],
  supportNotes: [],
  ruleBasis:
    "ogn-182-298; 'When this is played, discarded, or killed, draw 1.' — " +
    "383.4.a.2 (played), 423.1 (discarded; queueDiscardedTriggers), 428.2 " +
    "(killed → died snapshot), 431 (draw with Burn Out).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis: "ogn-182-298 — 'When this is played … draw 1.' (383.4.a.2, 431)",
      resolve: (ctx: ResolveContext) => {
        drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log("Scrapheap: played — draw 1 (383.4.a.2 / 431)");
      },
    },
    {
      when: DISCARDED_TRIGGER_WHEN,
      ruleBasis: "ogn-182-298 — 'When this is … discarded … draw 1.' (423.1, 431)",
      resolve: (ctx: ResolveContext) => {
        drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log("Scrapheap: discarded — draw 1 (423.1 / 431)");
      },
    },
    {
      when: "died",
      ruleBasis: "ogn-182-298 — 'When this is … killed, draw 1.' (428.2, 431)",
      resolve: (ctx: ResolveContext) => {
        drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log("Scrapheap: killed — draw 1 (428.2 / 431)");
      },
    },
  ],
};

// ─── 5. Renata Glasc, Industrialist (sfd-171-221) ───────────

export const RENATA_GLASC_INDUSTRIALIST_ENTITY_ID = "Renata Glasc Industrialist::Unit";

/**
 * 雷娜塔·格拉斯, 实业家 — Unit (Champion), 4 Energy + 1 Order Power, Might 4.
 *   "Your tokens enter ready."
 *
 * 184.1: tokens default to exhausted entry. tokens.ts::insertToken reads the
 * controller's board once at placement and flips the entry state while any
 * permanent with `tokensEnterReady` is there. Pure derived read, no state.
 */
export const RenataGlascIndustrialist: CardDefinition = {
  entityId: RENATA_GLASC_INDUSTRIALIST_ENTITY_ID,
  name: "Renata Glasc Industrialist",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Order" },
  tokensEnterReady: true,
  targets: [],
  requires: ["continuous-effect", "token-create", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "sfd-171-221; 'Your tokens enter ready.' — 184.1 (default exhausted " +
    "entry), 812.1/812.2 (continuous static ability), tokens.ts entry-state " +
    "read at placement.",
  resolve: () => {},
};

// ─── 6. Cull the Weak (ogn-209-298) ─────────────────────────

export const CULL_THE_WEAK_ENTITY_ID = "Cull the Weak::Spell";

/**
 * 削弱 — Spell, 2 Energy + 1 Order Power.
 *   "Each player kills one of their units."
 *
 * Each player picks one of their OWN Units and it is killed (428.2) before the
 * next player is asked - no sealed simultaneous pick, no fixed order, no
 * weakest/average pick on a player's behalf. A player with no Unit has the
 * sub-instruction Negated (no prompt, no Kill event); with nobody able the spell
 * resolves with no effect. 1v1 only (3-4 players -> UnsupportedRule).
 */
export const CullTheWeak: CardDefinition = {
  entityId: CULL_THE_WEAK_ENTITY_ID,
  name: "Cull the Weak",
  cardType: "Spell",
  cost: { energy: 2, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: ["kill", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-209-298; 'Each player kills one of their units.' - 428.2 (a killed " +
    "permanent goes to its owner's Trash); Serial, Turn Player first (" +
    "player-chosen) / D5 (no candidate => that player's sub-instruction is Negated).",
  resolve: (ctx: ResolveContext) => {
    if (ctx.item.sequentialChoiceAnswered === true) {
      ctx.log("Cull the Weak: every player has killed one of their units (428.2)");
      return;
    }
    if (beginKillOwnChoice(ctx.state, ctx.item.chainItemId, "unit")) {
      ctx.log("Cull the Weak: players choose one of their own units in Turn Order (D4)");
      throw new DiscardPauseSignal();
    }
    ctx.log("Cull the Weak: no player controls a Unit - Negated, no effect (D5)");
  },
};

// ─── 7. Clockwork Keeper (ogn-044-298) ──────────────────────

export const CLOCKWORK_KEEPER_ENTITY_ID = "Clockwork Keeper::Unit";

/** "you paid the additional cost" — read from the play event (383.2.a.1). */
function clockworkKeeperAdditionalCostPaid(_state: GameState, _source: unknown, event?: TriggerEvent): boolean {
  return event !== undefined && "additionalCostPaid" in event && event.additionalCostPaid === true;
}

/**
 * 发条看守 — Unit, 2 Energy (Calm), Might 2.
 *   "As you play me, you may pay [C] as an additional cost. If you do, draw 1."
 *
 * [C] is one Calm RUNE (Power), paid from the Rune Pool by the same
 * `pay-energy` + powerDomain form Frostcoat Cub uses (131.2 / 356.1). The "If
 * you do, draw 1" branch reads the paid fact through the played trigger's
 * condition (383.2.a.1), so an unpaid play never draws.
 *
 * Rules note (flagged for review): the printed "As you play me" is modelled
 * as the play-time paid-fact trigger route, identical to the "When you play me"
 * paid branch of Frostcoat Cub / Gust Monk.
 */
export const ClockworkKeeper: CardDefinition = {
  entityId: CLOCKWORK_KEEPER_ENTITY_ID,
  name: "Clockwork Keeper",
  cardType: "Unit",
  cost: {
    energy: 2,
    powerAmount: 0,
    powerDomain: "Calm",
    additionalCost: { kind: "pay-energy", amount: 1, optional: true, powerDomain: "Calm" },
  },
  targets: [],
  requires: ["additional-cost", "draw", "triggered-ability"],
  supportNotes: [],
  triggeredAbilities: [
    {
      when: "played",
      condition: clockworkKeeperAdditionalCostPaid,
      ruleBasis: "core-20261009: ogn-044-298; 383.2.a.1 (paid-fact condition); 431 (draw)",
      resolve: (ctx: ResolveContext) => {
        drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log(`Clockwork Keeper: additional Calm cost paid — player ${ctx.item.controllerId} draws 1 (431)`);
      },
    },
  ],
  ruleBasis:
    "core-20261009: ogn-044-298; printed 'As you play me, you may pay [C] as an additional cost. If you do, draw 1.'; " +
    "131.2/356.1 (additional cost paid before finalization); 166.1/Power in the Rune Pool; " +
    "422.3 (unpayable optional cost is not offered); 383.2.a.1 (paid-fact condition); 431 (draw)",
  resolve: () => {},
};

// ─── 8. Arena Bar (ogn-124-298) ─────────────────────────────

export const ARENA_BAR_ENTITY_ID = "Arena Bar::Gear";

/**
 * 竞技场吧台 — Gear, 3 Energy (Body).
 *   "[E]: Buff an exhausted friendly unit."
 *
 * 377.1/203.1: [E] is an Activated Ability base cost. 355.9: the target is a
 * friendly Board Unit; the printed "exhausted" restriction is the existing
 * activated target group's new `"exhausted"` filter, so ready Units are never
 * offered. 427.1.b: buffUnit applies the one [Buff] resource.
 */
export const ArenaBar: CardDefinition = {
  entityId: ARENA_BAR_ENTITY_ID,
  name: "Arena Bar",
  cardType: "Gear",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Body" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Body" },
    equippable: false,
  },
  targets: [],
  requires: ["gear", "activated-ability", "exhaust", "buff", "targeting"],
  supportNotes: [],
  ruleBasis:
    "ogn-124-298; '[E]: Buff an exhausted friendly unit.' — 377.1/377.3 " +
    "(Activated Ability on the Chain), 203/203.1 (cost before effect), " +
    "143.3/416 (Exhaust cost), 355.9 (a Unit), 427.1.b (Buff, no stacking).",
  resolve: () => {},
};

// ─── 9. Battering Ram (sfd-012-221) ────────────────────────

export const BATTERING_RAM_ENTITY_ID = "Battering Ram::Unit";

/**
 * 破城槌 — Unit, 5 Energy (Fury), Might 5.
 *   "I cost [1] less for each card you've played this turn, to a minimum of [1]."
 *
 * 356.4.c.1: Energy-only reduction, applied inside
 * actions.ts::conditionalCostReductionFor so enumeration, validation and
 * payment all see the same total. The count is the existing
 * `PlayerState.cardsPlayedThisTurn` ledger for the current turn; the card
 * itself is marked played only after payment, so it never discounts itself.
 */
export const BatteringRam: CardDefinition = {
  entityId: BATTERING_RAM_ENTITY_ID,
  name: "Battering Ram",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Fury" },
  costReductionIf: {
    kind: "per-card-played-this-turn",
    energyPerCard: 1,
    minimumEnergy: 1,
  },
  targets: [],
  requires: ["cost-modification"],
  supportNotes: [],
  ruleBasis:
    "sfd-012-221; 'I cost [1] less for each card you've played this turn, to " +
    "a minimum of [1].' — 356.4.c.1 (Energy-only reduction), 131.2.a " +
    "(clamp), `cardsPlayedThisTurn` (current turn), actions.ts shared cost " +
    "resolver.",
  resolve: () => {},
};

// ─── 10. Dunebreaker (sfd-027-221) ─────────────────────────

export const DUNEBREAKER_ENTITY_ID = "Dunebreaker::Unit";

/**
 * 破沙者 — Unit, 7 Energy + 1 Fury Power, Might 7.
 *   "If you have two or fewer cards in your hand, I enter ready.
 *    When I hold, draw 2."
 *
 * 143.4: "I enter ready" is an entry-STATE replacement, read once when the
 * Unit becomes a board object. The existing `entersReadyIf` vocabulary gains
 * the `hand-at-most-2` member; the played card has already left the hand, so
 * it never counts itself.
 *
 * 471.2 / 383.4.d: "When I hold" is the existing `held` Score event. A Unit
 * source is fulfilled when it is PRESENT at the Battlefield that Scored and
 * controlled by the scoring player — exactly the `held` branch already used by
 * Unit sources (the source is this Unit, not the Battlefield).
 */
export const Dunebreaker: CardDefinition = {
  entityId: DUNEBREAKER_ENTITY_ID,
  name: "Dunebreaker",
  cardType: "Unit",
  cost: { energy: 7, powerAmount: 1, powerDomain: "Fury" },
  entersReadyIf: "hand-at-most-2",
  targets: [],
  requires: ["conditional", "triggered-ability", "draw", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "sfd-027-221; 'If you have two or fewer cards in your hand, I enter " +
    "ready. When I hold, draw 2.' — 143.4 (entry-state replacement), 471.2 " +
    "(Hold), 383.4.d (Hold trigger), 431 (draw).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      ruleBasis: "sfd-027-221 — 'When I hold, draw 2.' (471.2, 383.4.d, 431)",
      resolve: (ctx: ResolveContext) => {
        drawCards(ctx.state, ctx.item.controllerId, 2, ctx.rng);
        ctx.log("Dunebreaker: held — draw 2 (471.2 / 383.4.d / 431)");
      },
    },
  ],
};

// ─── 11. Ember Monk (ogn-167-298) ──────────────────────────

export const EMBER_MONK_ENTITY_ID = "Ember Monk::Unit";
/** Printed "+2 [M] this turn". */
export const EMBER_MONK_MIGHT_BONUS = 2;

/**
 * 余烬武僧 — Unit, 4 Energy (Chaos), Might 4.
 *   "When you play a card from [Hidden], give me +2 [M] this turn."
 *
 * 811.1.c.3: a play from the Facedown Zone is a real play, already carried on
 * the existing `cardPlayed` event as `fromFacedown: true`. 383.2.a.1: "you" =
 * the source's controller. 143.2.c / 317.2.c: +2 Might until end of turn,
 * through the existing `modifyMight` primitive. 383.2.c.2: the source must
 * still be a Board Unit at resolution.
 */
export const EmberMonk: CardDefinition = {
  entityId: EMBER_MONK_ENTITY_ID,
  name: "Ember Monk",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "temporary-modifier", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "ogn-167-298; 'When you play a card from [Hidden], give me +2 [M] this " +
    "turn.' — 811.1.c.3 (a play from facedown is a play; cardPlayed.fromFacedown), " +
    "383.2.a.1 ('you' = the source's controller), 143.2.c/317.2.c (+2 Might " +
    "this turn), 383.2.c.2 (source must remain on the Board).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: CARD_PLAYED_TRIGGER_WHEN,
      condition: (_state, source, event) =>
        event?.kind === "cardPlayed" &&
        event.fromFacedown === true &&
        event.playerId === source.controllerId,
      ruleBasis:
        "ogn-167-298 — 'When you play a card from [Hidden], give me +2 [M] " +
        "this turn.' (811.1.c.3, 383.2.a.1, 143.2.c)",
      resolve: (ctx: ResolveContext) => {
        const self = findUnit(ctx.state, ctx.item.instanceId);
        if (
          self === undefined ||
          !isUnitInstance(self) ||
          self.hidden ||
          (self.zone !== "base" && self.zone !== "battlefield")
        ) {
          ctx.log("Ember Monk: source is no longer a Board Unit — no effect (383.2.c.2)");
          return;
        }
        modifyMight(
          ctx.state,
          self.instanceId,
          EMBER_MONK_MIGHT_BONUS,
          "untilEndOfTurn",
          EMBER_MONK_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(
          `Ember Monk: a card was played from Hidden — +${EMBER_MONK_MIGHT_BONUS} [M] this turn (811.1.c.3 / 143.2.c)`,
        );
      },
    },
  ],
};

// ─── Batch 22 list ──────────────────────────────────────────

/** Ten approved legacy-pool cards, registered globally by cards-real.ts. */
export const R85_BATCH22_GLOBAL_DEFINITIONS: readonly CardDefinition[] = [
  DeterminedSentry,
  SimianAncestor,
  Scrapheap,
  RenataGlascIndustrialist,
  CullTheWeak,
  ClockworkKeeper,
  ArenaBar,
  BatteringRam,
  Dunebreaker,
  EmberMonk,
];

/**
 * Brief items deliberately NOT written in this batch, with the evidence that
 * disqualified them. Kept as data so the report and tests cite the same facts.
 */
export const R85_BATCH22_SKIPPED: readonly { entityId: string; reason: string }[] = [
  {
    entityId: "Grove of the God-Willow::Battlefield",
    reason:
      "ALREADY IMPLEMENTED — cards-b1b-first-batch.ts::GroveOfTheGodWillow, registered globally by registerB1bFirstBatch() (module side effect + index.ts). Not a duplicate write.",
  },
  {
    entityId: "Blossoming Dreamroot::Gear",
    reason:
      "RAD-ONLY — its sole printing is rad-024-167 and canonical-manifest.json lists it in radOnlyEntityIds; the batch rule forbids RAD.",
  },
];

/** Idempotent global registration (definitions + activated abilities). */
export function registerR85Batch22GlobalDefinitions(): void {
  for (const def of R85_BATCH22_GLOBAL_DEFINITIONS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }

  // Arena Bar — "[E]: Buff an exhausted friendly unit."
  if (activatedAbilitiesOf(ARENA_BAR_ENTITY_ID).length === 0) {
    registerActivatedAbilities(ARENA_BAR_ENTITY_ID, [
      {
        costExhaust: true,
        targets: [
          { kind: "unit", scope: "friendly", location: "board", filter: "exhausted" },
        ],
        effectText: "[E]: Buff an exhausted friendly unit.",
        resolve: (ctx) => {
          const targetId =
            ctx.targetInstanceIds?.[0] ?? activatedChainTarget(ctx.state, ctx.instanceId);
          const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
          if (
            target === undefined ||
            target.controllerId !== ctx.playerId ||
            target.exhausted !== true
          ) {
            ctx.log("Arena Bar: target is not an exhausted friendly Unit — no effect (359.3.e.5)");
            return;
          }
          const gained = buffUnit(ctx.state, target.instanceId, appliedByActivated(ctx));
          ctx.log(
            gained
              ? `Arena Bar: buffed ${target.instanceId} (+1 [M]; 427.1.b)`
              : `Arena Bar: ${target.instanceId} already has a buff — no second buff (427.1.b.1)`,
          );
        },
      },
    ]);
  }
}
