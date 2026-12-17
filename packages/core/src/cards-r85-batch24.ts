/**
 *
 * PURE module: importing it registers nothing. `cards-real.ts` calls
 * `registerR85Batch24GlobalDefinitions()` next to the batch 17–23 calls.
 *
 * (printings ogn-180-298, unl-014-219, sfd-062-221, ogn-118-298, ven-013-166,
 * ven-029-166, sfd-014-221, ogn-295-298, ogn-195-298, sfd-216-221), never from
 * the brief.
 *
 * Brief divergences (verified against canonical data before writing):
 *  - Ol' Poro's canonical entity id is `Ol Poro::Unit` (the pool normalizes
 *    apostrophes); the printed NAME keeps the apostrophe.
 *  - Monster Harpoon prints 1 Energy + 1 Fury Power (the brief's "1E+1 Fury").
 *
 * Engine helpers reused (no new GameState field):
 *  - `CardDefinition.entersReadyIf` gains the member
 *    `"card-with-my-name-in-trash"` (#5), read by
 *    `battlefield-control.ts::entersReadyConditionMet` (the played card's name
 *    is passed as the new optional 4th argument).
 *  - `CardDefinition.playableFromOwnTurn` (#6), read by
 *    `actions.ts::ownTurnNumber` at enumeration and validation.
 *  - `CardDefinition.allUnitsCannotMoveToBase` (#7) and
 *    `unitsCannotMoveFromHereToBase` (#8), read by the single shared predicate
 *    `battlefield-control.ts::unitCannotMoveToBase` (both Standard Move paths
 *    plus effect Move destinations).
 *  - `CardDefinition.unitsCannotBePlayedHere` (#10), read by
 *    `actions.ts::canPlayUnitToBattlefield`.
 *  - `CardDefinition.costReductionIf` gains `"per-card-in-trash"` (#9), read by
 *    `actions.ts::conditionalCostReductionFor`.
 *
 * Tiny per-card helpers: `controlsFacedownCard` (#2) and `isMechUnit` (#3).
 */
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import type { PlayerId } from "./types.js";
import { hasCardDefinition, registerBattlefieldCard, registerCard } from "./carddefs.js";
import { dealDamage, drawCards, readyUnit } from "./effects.js";
import { facedownCardsAt } from "./hidden.js";
import { findBoardCard } from "./gear.js";
import { isMechIdentity } from "./unit-identity.js";
import { cardTagsOf } from "./card-tags.js";
import { isFaceUpGear, isUnitInstance } from "./unit-type.js";

// ─── Shared helpers ─────────────────────────────────────────

/** Battlefields are never played: they print no cost. 0 is the inert placeholder. */
const BATTLEFIELD_COST = { energy: 0, powerAmount: 0, powerDomain: "Colorless" };

/** A non-hidden Unit at a Battlefield (either player's). */
function unitAtBattlefield(state: Parameters<typeof findBoardCard>[0], instanceId: string) {
  const card = findBoardCard(state, instanceId);
  return card !== undefined &&
    isUnitInstance(card) &&
    !card.hidden &&
    card.zone === "battlefield"
    ? card
    : undefined;
}

/** A non-hidden Gear on the Board (Base, Battlefield, or Deploy Gear). */
function boardGear(state: Parameters<typeof findBoardCard>[0], instanceId: string) {
  const card = findBoardCard(state, instanceId);
  return isFaceUpGear(card) ? card : undefined;
}

/** "a unit at a battlefield or a gear" — one mandatory object, either player's. */
const battlefieldUnitOrGear: TargetSpec = {
  description: "a unit at a battlefield or a gear",
  countMin: 1,
  countMax: 1,
  cardTypes: ["Unit", "Gear"],
  isValid: (state, instanceId) =>
    unitAtBattlefield(state, instanceId) !== undefined || boardGear(state, instanceId) !== undefined,
};

/** "a unit at a battlefield" — the Monster Harpoon damage target. */
const battlefieldUnit: TargetSpec = {
  description: "a unit at a battlefield",
  countMin: 1,
  countMax: 1,
  cardTypes: ["Unit"],
  isValid: (state, instanceId) => unitAtBattlefield(state, instanceId) !== undefined,
};

// ─── 1. Fading Memories (ogn-180-298) ──────────────────────

export const FADING_MEMORIES_ENTITY_ID = "Fading Memories::Spell";

/**
 * 褪色记忆 — Spell, 4 Energy + 1 Chaos Power.
 *   "Give a unit at a battlefield or a gear [Temporary]. (Kill it at the start
 *    of its controller's Beginning Phase, before scoring.)"
 *
 * 816.1.b: the grant writes `CardInstance.temporary`, which
 * turn.ts::removeTemporaryPermanents reads in the Beginning Step (before
 * scoring) alongside the printed keyword. 355.9: one target object, either
 * player's — a Battlefield Unit ("a unit at a battlefield") or any board Gear.
 */
export const FadingMemories: CardDefinition = {
  entityId: FADING_MEMORIES_ENTITY_ID,
  name: "Fading Memories",
  cardType: "Spell",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Chaos" },
  targets: [battlefieldUnitOrGear],
  requires: ["targeting", "temporary-grant", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-180-298; 'Give a unit at a battlefield or a gear [Temporary].' — " +
    "355.9 (one object, either player's), 814.1.a (a unit at a battlefield), " +
    "816.1.b (Temporary is killed at the controller's Beginning Phase before " +
    "scoring).",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const target = targetId === undefined
      ? undefined
      : unitAtBattlefield(ctx.state, targetId) ?? boardGear(ctx.state, targetId);
    if (target === undefined) {
      ctx.log("Fading Memories: target left the Board — no effect (359.3.e.5)");
      return;
    }
    target.temporary = true;
    ctx.log(`Fading Memories: ${target.instanceId} gains [Temporary] (816.1.b)`);
  },
};

// ─── 2. Monster Harpoon (unl-014-219) ──────────────────────

export const MONSTER_HARPOON_ENTITY_ID = "Monster Harpoon::Spell";

/**
 * 怪物鱼叉 — Spell, 1 Energy + 1 Fury Power, [Action].
 *   "[Action] Deal 2 to a unit at a battlefield. If you control a facedown
 *    card, deal 4 to it instead."
 *
 * 159.2.a ([Action] timing), 355.9 (mandatory battlefield-Unit target),
 * 418.6.b (spell source / controller responsible). "You control a facedown
 * card" is read at resolution from the card-level `hidden` flag (811.1.c.3),
 * zone-agnostic, either owner.
 */
export const MonsterHarpoon: CardDefinition = {
  entityId: MONSTER_HARPOON_ENTITY_ID,
  name: "Monster Harpoon",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 1, powerAmount: 1, powerDomain: "Fury" },
  targets: [battlefieldUnit],
  requires: ["targeting", "damage", "deal-action", "action-timing", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "unl-014-219; '[Action] Deal 2 to a unit at a battlefield. If you control " +
    "a facedown card, deal 4 to it instead.' — 159.2.a (Action), 355.9 " +
    "(battlefield Unit, either player's), 811.1.c.3 (facedown card), " +
    "418.6.b (spell damage attribution).",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : unitAtBattlefield(ctx.state, targetId);
    if (unit === undefined) {
      ctx.log("Monster Harpoon: target is no longer a battlefield Unit — no damage (359.3.e.5)");
      return;
    }
    const amount = controlsFacedownCard(ctx.state, ctx.item.controllerId) ? 4 : 2;
    dealDamage(ctx.state, {
      sourceObjectId: ctx.item.entityId,
      sourceType: "spell",
      responsiblePlayerId: ctx.item.controllerId,
      targetUnitId: unit.instanceId,
      baseAmount: amount,
      damageProperties: {},
      originatingEffectId: ctx.item.entityId,
    });
    ctx.log(
      `Monster Harpoon: dealt ${amount} to ${unit.instanceId} ` +
        `(facedown controlled: ${amount === 4}; 418.6.b)`,
    );
  },
};

/** True iff `playerId` controls a facedown card anywhere (811.1.c.3). */
function controlsFacedownCard(state: Parameters<typeof findBoardCard>[0], playerId: PlayerId): boolean {
  for (const player of state.players) {
    if (player.base.some((card) => card.hidden === true && card.controllerId === playerId)) return true;
  }
  for (const battlefield of state.battlefields) {
    if (facedownCardsAt(battlefield).some((card) => card.controllerId === playerId)) return true;
  }
  return false;
}

// ─── 3. Bubble Bot (sfd-062-221) ───────────────────────────

export const BUBBLE_BOT_ENTITY_ID = "Bubble Bot::Unit";

function friendlyMechOnBoard(state: Parameters<typeof findBoardCard>[0], instanceId: string, controllerId: PlayerId): boolean {
  const unit = findBoardCard(state, instanceId);
  return unit !== undefined && isUnitInstance(unit) && !unit.hidden && unit.controllerId === controllerId && isMechIdentity(unit.entityId, cardTagsOf(unit, state));
}

/**
 * 泡泡机器人 — Unit, 3 Energy (Mind), Might 3.
 *   "When you play me, ready another friendly Mech."
 *
 * 383.4.a.1 ("When you play me" — source-self play event, emitted after the
 * Unit is placed), 355.9.b ("another" excludes the source), 416.1 (Ready).
 * The target is a mandatory choice, so the ability stays Pending for its
 * controller; 403.4 removes it when no other friendly Mech exists.
 */
export const BubbleBot: CardDefinition = {
  entityId: BUBBLE_BOT_ENTITY_ID,
  name: "Bubble Bot",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "targeting", "ready"],
  supportNotes: [],
  ruleBasis:
    "sfd-062-221; 'When you play me, ready another friendly Mech.' — " +
    "383.4.a.1 (play trigger), 355.9.b ('another'), 187.4 (Mech tag), " +
    "416.1 (Ready).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "sfd-062-221 — 'When you play me, ready another friendly Mech.' " +
        "(383.4.a.1, 355.9.b, 187.4, 416.1)",
      targets: [
        {
          description: "another friendly Mech",
          countMin: 1,
          countMax: 1,
          cardTypes: ["Unit"],
          excludeSource: true,
          isValid: (state, instanceId, _chosen, controllerId) => friendlyMechOnBoard(state, instanceId, controllerId),
        },
      ],
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        if (targetId === undefined || !friendlyMechOnBoard(ctx.state, targetId, ctx.item.controllerId) || !readyUnit(ctx.state, targetId)) {
          ctx.log("Bubble Bot: target Mech was already ready or left the Board — no effect (416.1)");
          return;
        }
        ctx.log(`Bubble Bot: readied ${targetId} (416.1)`);
      },
    },
  ],
};

// ─── 4. Wraith of Echoes (ogn-118-298) ─────────────────────

export const WRAITH_OF_ECHOES_ENTITY_ID = "Wraith of Echoes::Unit";

/**
 * 回响幽魂 — Unit, 6 Energy + 1 Mind Power, Might 5.
 *   "The first time a friendly unit dies each turn, draw 1."
 *
 * 383.4 / 383.3.e.1: one relation filter observes both the self-death and
 * other-death events under the same once-per-turn performance counter.
 */
export const WraithOfEchoes: CardDefinition = {
  entityId: WRAITH_OF_ECHOES_ENTITY_ID,
  name: "Wraith of Echoes",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "draw", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-118-298; 'The first time a friendly unit dies each turn, draw 1.' — " +
    "383.4 (death trigger), 383.3.e.1 (once each turn), 383.3.a (controller " +
    "at death), 431 (draw with Burn Out).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "died",
      filter: { event: ["died", "unitDied"], relation: "friendly" },
      onceEachTurn: true,
      ruleBasis:
        "ogn-118-298 — 'The first time a friendly unit dies each turn, draw 1.' " +
        "(383.3.e.1, 383.3.a, 431)",
      resolve: (ctx: ResolveContext) => {
        drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log(`Wraith of Echoes: first friendly death this turn — draw 1 (431)`);
      },
    },
  ],
};

// ─── 5. Shadow Assassin (ven-013-166) ──────────────────────

export const SHADOW_ASSASSIN_ENTITY_ID = "Shadow Assassin::Unit";

/**
 * 暗影刺客 — Unit, 5 Energy (Fury), Might 5.
 *   "I enter ready if you have a card with my name in your trash."
 *
 * 143.4 (entry-state replacement), 385.1 / 108.2 (the controller's own Trash).
 * The name lookup is the registered definition name, compared against every
 * card already in the controller's Trash at placement.
 */
export const ShadowAssassin: CardDefinition = {
  entityId: SHADOW_ASSASSIN_ENTITY_ID,
  name: "Shadow Assassin",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Fury" },
  entersReadyIf: "card-with-my-name-in-trash",
  targets: [],
  requires: ["conditional"],
  supportNotes: [],
  ruleBasis:
    "ven-013-166; 'I enter ready if you have a card with my name in your " +
    "trash.' — 143.4 (entry-state replacement), battlefield-control.ts::" +
    "entersReadyConditionMet ('card-with-my-name-in-trash').",
  resolve: () => {},
};

// ─── 6. Ol' Poro (ven-029-166) ─────────────────────────────

export const OL_PORO_ENTITY_ID = "Ol Poro::Unit";

/**
 * 老魄罗 — Unit, 2 Energy (Calm), Might 4.
 *   "I can't be played on your first, second, or third turns."
 *
 * 355.8 (a card with no legal play is not offered) + 331.1.a. The own-turn
 * number is derived from `GameState.firstPlayerId` + `turnCount` by
 * `actions.ts::ownTurnNumber`; `playableFromOwnTurn: 4` makes turns 1–3
 * unplayable for the card's controller only (the opponent's turn count is
 * independent).
 */
export const OlPoro: CardDefinition = {
  entityId: OL_PORO_ENTITY_ID,
  name: "Ol' Poro",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Calm" },
  playableFromOwnTurn: 4,
  targets: [],
  requires: ["conditional"],
  supportNotes: [],
  ruleBasis:
    "ven-029-166; 'I can't be played on your first, second, or third turns.' " +
    "— 355.8 (legal play required), actions.ts::ownTurnNumber " +
    "(firstPlayerId + turnCount).",
  resolve: () => {},
};

// ─── 7. Minotaur Reckoner (sfd-014-221) ────────────────────

export const MINOTAUR_RECKONER_ENTITY_ID = "Minotaur Reckoner::Unit";

/**
 * 牛头人清算者 — Unit, 5 Energy (Fury), Might 5.
 *   "Units can't move to base."
 *
 * A board-wide static prohibition (144.4.b) while this permanent is on the
 * Board, read live by `battlefield-control.ts::unitCannotMoveToBase` from BOTH
 * the move enumeration and validation. It also binds effect Move destinations.
 */
export const MinotaurReckoner: CardDefinition = {
  entityId: MINOTAUR_RECKONER_ENTITY_ID,
  name: "Minotaur Reckoner",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Fury" },
  allUnitsCannotMoveToBase: true,
  targets: [],
  requires: ["continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "sfd-014-221; 'Units can't move to base.' — 144.4.b (Battlefield → " +
    "Base), 812.1/812.2 (static ability while on the Board), " +
    "battlefield-control.ts::unitCannotMoveToBase.",
  resolve: () => {},
};

// ─── 8. Vilemaws Lair (ogn-295-298) ────────────────────────

export const VILEMAWS_LAIR_ENTITY_ID = "Vilemaws Lair::Battlefield";

/**
 * 巨口巢穴 — Battlefield, Colorless.
 *   "Units can't move from here to base."
 *
 * Battlefield-scoped static prohibition (144.4.b): a Unit at THIS Battlefield
 * cannot choose Base as a destination; Battlefield → Battlefield with Ganking
 * is unaffected. Read by the same shared predicate as #7.
 */
export const VilemawsLair: CardDefinition = {
  entityId: VILEMAWS_LAIR_ENTITY_ID,
  name: "Vilemaw's Lair",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  unitsCannotMoveFromHereToBase: true,
  targets: [],
  requires: ["continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "ogn-295-298; 'Units can't move from here to base.' — 144.4.b, 812.1/" +
    "812.2 (static ability), 652.2.c (ceases when the Battlefield is removed), " +
    "battlefield-control.ts::unitCannotMoveToBase.",
  resolve: () => {},
};

// ─── 9. Rhasa the Sunderer (ogn-195-298) ───────────────────

export const RHASA_THE_SUNDERER_ENTITY_ID = "Rhasa the Sunderer::Unit";

/**
 * 撕裂者拉萨 — Unit, 10 Energy + 1 Chaos Power, Might 6.
 *   "I cost [1] less for each card in your trash."
 *
 * 356.4.c.1 (Energy-only reduction, clamped at zero by 131.2.a). The count is
 * the controller's own Trash, read live inside
 * `actions.ts::conditionalCostReductionFor` so enumeration, validation and
 * payment all see the same total.
 */
export const RhasaTheSunderer: CardDefinition = {
  entityId: RHASA_THE_SUNDERER_ENTITY_ID,
  name: "Rhasa the Sunderer",
  cardType: "Unit",
  cost: { energy: 10, powerAmount: 1, powerDomain: "Chaos" },
  costReductionIf: { kind: "per-card-in-trash", energyPerCard: 1 },
  targets: [],
  requires: ["cost-modification", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-195-298; 'I cost [1] less for each card in your trash.' — 356.4.c.1 " +
    "(Energy-only reduction), 131.2.a (clamp at zero), " +
    "actions.ts::conditionalCostReductionFor ('per-card-in-trash').",
  resolve: () => {},
};

// ─── 10. Rockfall Path (sfd-216-221) ───────────────────────

export const ROCKFALL_PATH_ENTITY_ID = "Rockfall Path::Battlefield";

/**
 * 落石小径 — Battlefield, Colorless.
 *   "Units can't be played here."
 *
 * A Battlefield-scoped static prohibition: `actions.ts::canPlayUnitToBattlefield`
 * removes this location from every Unit play for BOTH players (including
 * Ambush/Reaction permissions, 355.2.a / 822).
 */
export const RockfallPath: CardDefinition = {
  entityId: ROCKFALL_PATH_ENTITY_ID,
  name: "Rockfall Path",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  unitsCannotBePlayedHere: true,
  targets: [],
  requires: ["continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "sfd-216-221; 'Units can't be played here.' — 355.2.a (play locations), " +
    "812.1/812.2 (static ability), 652.2.c (ceases when removed), " +
    "actions.ts::canPlayUnitToBattlefield.",
  resolve: () => {},
};

// ─── Batch 24 list ─────────────────────────────────────────

/** Ten approved legacy-pool cards, registered globally by cards-real.ts. */
export const R85_BATCH24_GLOBAL_DEFINITIONS: readonly CardDefinition[] = [
  FadingMemories,
  MonsterHarpoon,
  BubbleBot,
  WraithOfEchoes,
  ShadowAssassin,
  OlPoro,
  MinotaurReckoner,
  VilemawsLair,
  RhasaTheSunderer,
  RockfallPath,
];

/**
 * Brief items deliberately NOT written in this batch, with the evidence that
 * disqualified them. Kept as data so the report and tests cite the same facts.
 */
export const R85_BATCH24_SKIPPED: readonly { entityId: string; reason: string }[] = [];

/** Idempotent global registration (definitions + Battlefield registry). */
export function registerR85Batch24GlobalDefinitions(): void {
  for (const def of R85_BATCH24_GLOBAL_DEFINITIONS) {
    if (hasCardDefinition(def.entityId)) continue;
    if (def.cardType === "Battlefield") registerBattlefieldCard(def);
    else registerCard(def);
  }
}
