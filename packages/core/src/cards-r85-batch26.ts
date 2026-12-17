/**
 *
 * PURE module: importing it registers nothing. `cards-real.ts` calls
 * `registerR85Batch26GlobalDefinitions()` next to the batch 17–25 calls.
 *
 * Official text and costs are read from the official gallery
 * ogs-006-024, sfd-100-221, ogn-117-298, ogn-016-298, ogn-027-298,
 * ogn-246-298, ogn-159-298, sfd-132-221), never from the brief.
 *
 * Engine helpers reused (no GameState field added):
 *  - `triggers.ts` `attacked` / `played` / `cardPlayed` / `spellPlayed` /
 *    `unitDied` events.
 *  - `effects.ts::modifyMight` (143.2.c / 317.2.c), `readyUnit` (416.1),
 *    `dealDamage` (418.6), `destroyUnitEffect` (428.2),
 *    `moveUnitByEffect` (355.4), `moveCardToZone` (107.6.f / 056.2).
 *  - `tokens.ts::createTokens("Recruit::base")` (187.1, 184.1).
 *  - `legion.ts::legionConditionMet` for Dangerous Duo's [Legion].
 *
 * `CardDefinition.uncounterable` is the one new (very small) definition flag;
 * `effects.ts::counterChainItem` refuses an uncounterable target (rule 426.1).
 *
 * Status: 10 FULL — every printed clause is implemented. Where the engine's
 * event payload does not carry printed tags, the Recruit exclusion is matched
 * against the three canonical Recruit token entity ids (`tokens.ts` TOKEN_SPECS).
 */
import type {
  CardDefinition,
  ResolveContext,
  TargetSpec,
  TriggerTargetSpec,
} from "./carddefs.js";
import type { GameState, CardInstance } from "./types.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import {
  dealDamage,
  destroyUnitEffect,
  drawCards,
  findUnit,
  modifyMight,
  moveCardToZone,
  moveUnitByEffect,
  readyUnit,
} from "./effects.js";
import { legionConditionMet } from "./legion.js";
import { declarativeCard } from "./card-effects-spec.js";
import { playTokens } from "./actions.js";
import {
  CARD_PLAYED_TRIGGER_WHEN,
  SPELL_PLAYED_TRIGGER_WHEN,
  UNIT_DIED_TRIGGER_WHEN,
} from "./triggers.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared helpers ─────────────────────────────────────────

/** A face-up Unit on the Board (Base or Battlefield) — 355.9.a.1. */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/** "an enemy unit here" — 355.10.a scopes "here" to the source Battlefield. */
const enemyUnitHere: TriggerTargetSpec = {
  description: "an enemy unit here",
  countMin: 1,
  countMax: 1,
  sourceZones: ["battlefield"],
  scopeToSourceBattlefield: true,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId !== controllerId;
  },
};

/** "a unit" — either controller, on the Board (355.9.a). */
const anyBoardUnit: TriggerTargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  cardTypes: ["Unit"],
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

/**
 * "another friendly unit and an enemy unit" (Beast Below) — 355.9.b excludes
 * the source; the two choices must be distinct and exactly one of each. The
 * triggered-ability target engine validates a single group in chosen order, so
 * the composition rule is expressed with the `chosen` prefix: the second target
 * must be the opposite side of the first.
 */
const anotherFriendlyAndEnemyUnit: TriggerTargetSpec = {
  description: "another friendly unit and an enemy unit",
  countMin: 2,
  countMax: 2,
  cardTypes: ["Unit"],
  excludeSource: true,
  isValid: (state, instanceId, chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    if (unit === undefined || chosen.includes(instanceId)) return false;
    if (chosen.length === 0) return true;
    const first = boardUnit(state, chosen[0]!);
    if (first === undefined) return false;
    return first.controllerId === controllerId
      ? unit.controllerId !== controllerId
      : unit.controllerId === controllerId;
  },
};

/** "an enemy Calm unit" (Decree of Rage) — 355.9 + printed Domain. */
const enemyCalmUnit: TargetSpec = {
  description: "an enemy Calm unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return (
      unit !== undefined &&
      unit.controllerId !== controllerId &&
      unit.domains.includes("Calm")
    );
  },
};

/** Canonical 1-Might Recruit token bodies (tokens.ts TOKEN_SPECS). */
const RECRUIT_TOKEN_ENTITY_IDS: ReadonlySet<string> = new Set([
  "Recruit 271 Buff::Unit",
  "Recruit 272 Buff::Unit",
  "Recruit 273 Buff::Unit",
]);

/** "non-Recruit" — 187.1: the Recruit tag lives on the token body. */
function isRecruitUnit(entityId: string): boolean {
  return RECRUIT_TOKEN_ENTITY_IDS.has(entityId);
}

// ─── 1. Sinister Poro (unl-137-219) ────────────────────────

export const SINISTER_PORO_ENTITY_ID = "Sinister Poro::Unit";

/**
 * 阴险魄罗 — Unit, 2 Energy + 1 Chaos Power, Might 1.
 *   "When I attack, you may pay [1] to move an enemy unit here to its base."
 *
 * 383.4.e.2 (`attacked`), 403.1.b.1/405.1 ("you may pay [1]" is the optional
 * ability base cost answered by `chooseTriggerCost`; declining removes the
 * item), 355.10.a ("here"), 355.4/`moveUnitByEffect` (effect Move).
 */
export const SinisterPoro: CardDefinition = {
  entityId: SINISTER_PORO_ENTITY_ID,
  name: "Sinister Poro",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 1, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "targeting", "move", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "unl-137-219; 'When I attack, you may pay [1] to move an enemy unit here " +
    "to its base.' — 383.4.e.2 (attacked), 403.1.b.1/405.1 (optional [1] " +
    "ability cost), 355.10.a ('here'), 355.4/moveUnitByEffect (effect Move).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "attacked",
      cost: { energy: 1, powerAmount: 0, powerDomain: "Universal" },
      targets: [enemyUnitHere],
      ruleBasis:
        "unl-137-219 — 'When I attack, you may pay [1] to move an enemy unit " +
        "here to its base.' (383.4.e.2, 403.1.b.1, 355.10.a, 355.4)",
      resolve: (ctx: ResolveContext) => {
        const source = findUnit(ctx.state, ctx.item.instanceId);
        const targetId = ctx.item.targetInstanceIds[0];
        const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
        if (
          source === undefined ||
          source.zone !== "battlefield" ||
          source.battlefieldIndex === undefined ||
          target === undefined ||
          target.controllerId === ctx.item.controllerId ||
          target.zone !== "battlefield" ||
          target.battlefieldIndex !== source.battlefieldIndex
        ) {
          ctx.log("Sinister Poro: target no longer here — move ignored (355.10.a, 359.3.e.5)");
          return;
        }
        moveUnitByEffect(ctx.state, target.instanceId, "base", "effectMove");
        ctx.log(
          `Sinister Poro: paid [1] — moved ${target.instanceId} to its base ` +
            `(effect Move, 355.4)`,
        );
      },
    },
  ],
};

// ─── 2. Decree of Rage (ven-015-166) ───────────────────────

export const DECREE_OF_RAGE_ENTITY_ID = "Decree of Rage::Spell";
/** Printed damage. */
export const DECREE_OF_RAGE_DAMAGE = 4;

/**
 * 愤怒敕令 — Spell, [Action], 1 Energy + 1 Fury Power.
 *   "This can't be countered.
 *    Deal 4 to an enemy Calm unit."
 *
 * 159.2.a ([Action]), 426.1 ("can't be countered": the definition flag is
 * checked by `counterChainItem`, which returns false and writes no counter
 * record), 355.9/359.3.e.2 (enemy + printed Domain target), 418.6 (damage).
 */
export const DecreeOfRage: CardDefinition = declarativeCard({
  entityId: DECREE_OF_RAGE_ENTITY_ID,
  name: "Decree of Rage",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 1, powerAmount: 1, powerDomain: "Fury" },
  uncounterable: true,
  targets: [enemyCalmUnit],
  requires: ["targeting", "damage", "deal-action", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ven-015-166; '[Action] This can't be countered. Deal 4 to an enemy Calm " +
    "unit.' — 159.2.a (Action), 426.1 (uncounterable), 355.9 (" +
    "enemy Calm unit), 359.3.e.2/.5 (re-check), 418.6 (damage).",
}, [{ op: "dealDamage", target: enemyCalmUnit, amount: DECREE_OF_RAGE_DAMAGE }]);

// ─── 3. Lux Illuminated (ogs-006-024) ──────────────────────

export const LUX_ILLUMINATED_ENTITY_ID = "Lux Illuminated::Unit";
/** Printed "a spell that costs [5] or more". */
export const LUX_ILLUMINATED_SPELL_COST_FLOOR = 5;
/** Printed "+3 [M] this turn". */
export const LUX_ILLUMINATED_MIGHT_BONUS = 3;

/**
 * 光辉女郎 拉克丝 — Unit, 6 Energy + 1 Mind Power, Might 5.
 *   "When you play a spell that costs [5] or more, give me +3 [M] this turn."
 *
 * 383.4.a/P1 (`spellPlayed`), 206/206.1 (printed Energy cost), 383.2.a.1
 * ("you"), 143.2.c/317.2.c (+3 until the Ending Phase).
 */
export const LuxIlluminated: CardDefinition = {
  entityId: LUX_ILLUMINATED_ENTITY_ID,
  name: "Lux Illuminated",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "temporary-modifier", "turn-expiration", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogs-006-024; 'When you play a spell that costs [5] or more, give me +3 " +
    "[M] this turn.' — 383.4.a/P1 (spellPlayed), 206.1 (printed cost), " +
    "383.2.a.1, 143.2.c/317.2.c.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: SPELL_PLAYED_TRIGGER_WHEN,
      condition: (_state, source, event) =>
        event?.kind === "spellPlayed" &&
        event.playerId === source.controllerId &&
        event.energyCost >= LUX_ILLUMINATED_SPELL_COST_FLOOR,
      ruleBasis:
        "ogs-006-024 — 'When you play a spell that costs [5] or more, give me " +
        "+3 [M] this turn.' (383.4.a, 206.1, 143.2.c)",
      resolve: (ctx: ResolveContext) => {
        const self = boardUnit(ctx.state, ctx.item.instanceId);
        if (self === undefined) {
          ctx.log("Lux Illuminated: source left the Board — no Might change (383.2.c.2)");
          return;
        }
        modifyMight(
          ctx.state,
          self.instanceId,
          LUX_ILLUMINATED_MIGHT_BONUS,
          "untilEndOfTurn",
          LUX_ILLUMINATED_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(
          `Lux Illuminated: controller played a [${LUX_ILLUMINATED_SPELL_COST_FLOOR}]+ spell — ` +
            `+${LUX_ILLUMINATED_MIGHT_BONUS} [M] this turn (143.2.c)`,
        );
      },
    },
  ],
};

// ─── 4. Yordle Explorer (sfd-100-221) ──────────────────────

export const YORDLE_EXPLORER_ENTITY_ID = "Yordle Explorer::Unit";
/** Printed "Power cost [rainbow][rainbow] or more". */
export const YORDLE_EXPLORER_POWER_FLOOR = 2;

/**
 * 约德尔探险家 — Unit, 4 Energy (Body), Might 4.
 *   "When you play a card with Power cost [rainbow][rainbow] or more, draw 1."
 *
 * 383.4.a/P1 (`cardPlayed` for any card type), 206.1 (printed Power amount;
 * rainbow = any Domain), 383.2.a.1, 431 (draw, Burn Out-aware).
 */
export const YordleExplorer: CardDefinition = {
  entityId: YORDLE_EXPLORER_ENTITY_ID,
  name: "Yordle Explorer",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "draw", "burnout"],
  supportNotes: [],
  ruleBasis:
    "sfd-100-221; 'When you play a card with Power cost [rainbow][rainbow] or " +
    "more, draw 1.' — 383.4.a/P1 (cardPlayed), 206.1 (printed Power), " +
    "383.2.a.1, 431 (draw).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: CARD_PLAYED_TRIGGER_WHEN,
      condition: (_state, source, event) =>
        event?.kind === "cardPlayed" &&
        event.playerId === source.controllerId &&
        event.powerCost >= YORDLE_EXPLORER_POWER_FLOOR,
      ruleBasis:
        "sfd-100-221 — 'When you play a card with Power cost [rainbow] or " +
        "more, draw 1.' (383.4.a, 206.1, 431)",
      resolve: (ctx: ResolveContext) => {
        // 431: draw through the shared draw primitive (Burn Out aware).
        drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log(
          `Yordle Explorer: controller played a [${YORDLE_EXPLORER_POWER_FLOOR}]+ Power card — draw 1 (431)`,
        );
      },
    },
  ],
};

// ─── 5. Viktor Innovator (ogn-117-298) ─────────────────────

export const VIKTOR_INNOVATOR_ENTITY_ID = "Viktor Innovator::Unit";

/**
 * 创新者 维克托 — Unit, 4 Energy + 1 Mind Power, Might 3.
 *   "When you play a card on an opponent's turn, play a 1 [M] Recruit unit
 *    token in your base."
 *
 * 383.4.a/P1 (`cardPlayed`), 383.2.a.1 ("you" and "on an opponent's turn" =
 * the event's player vs `state.turnPlayerId`), 440.2 (token to Base), 187.1 /
 * 184.1 (1-Might Recruit, enters exhausted).
 */
export const ViktorInnovator: CardDefinition = {
  entityId: VIKTOR_INNOVATOR_ENTITY_ID,
  name: "Viktor Innovator",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "token-create", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-117-298; 'When you play a card on an opponent's turn, play a 1 [M] " +
    "Recruit unit token in your base.' — 383.4.a/P1 (cardPlayed), 383.2.a.1 " +
    "(opponent's turn), 440.2 (Base), 187.1/184.1 (Recruit token).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: CARD_PLAYED_TRIGGER_WHEN,
      condition: (state, source, event) =>
        event?.kind === "cardPlayed" &&
        event.playerId === source.controllerId &&
        state.turnPlayerId !== source.controllerId,
      ruleBasis:
        "ogn-117-298 — 'When you play a card on an opponent's turn, play a 1 " +
        "[M] Recruit unit token in your base.' (383.4.a, 383.2.a.1, 440.2)",
      resolve: (ctx: ResolveContext) => {
        const tokens = playTokens(ctx.state, {
          specId: "Recruit::base",
          controllerId: ctx.item.controllerId,
          location: "base",
          count: 1,
        });
        ctx.log(
          `Viktor Innovator: opponent's turn play — created ` +
            `${tokens.map((token) => token.instanceId).join(", ")} at Base (187.1)`,
        );
      },
    },
  ],
};

// ─── 6. Dangerous Duo (ogn-016-298) ────────────────────────

export const DANGEROUS_DUO_ENTITY_ID = "Dangerous Duo::Unit";
/** Printed "+2 [M] this turn". */
export const DANGEROUS_DUO_MIGHT_BONUS = 2;

/**
 * 危险二人组 — Unit, 3 Energy (Fury), Might 3, [Legion].
 *   "[Legion] — When you play me, give a unit +2 [M] this turn."
 *
 * 135.2.e.7.a (Legion reads another card played this turn via
 * `legionConditionMet`), 383.4.a.1 (`played`), 403.2 (a unit target),
 * 143.2.c/317.2.c (+2 this turn).
 */
export const DangerousDuo: CardDefinition = {
  entityId: DANGEROUS_DUO_ENTITY_ID,
  name: "Dangerous Duo",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["triggered-ability", "targeting", "temporary-modifier", "turn-expiration", "legion"],
  supportNotes: [],
  ruleBasis:
    "ogn-016-298; '[Legion] — When you play me, give a unit +2 [M] this " +
    "turn.' — 135.2.e.7.a (Legion), 383.4.a.1 (played), 403.2 (a unit), " +
    "143.2.c/317.2.c.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [anyBoardUnit],
      condition: (state, source) => legionConditionMet(state, source.controllerId, source.instanceId),
      ruleBasis:
        "ogn-016-298 — '[Legion] When you play me, give a unit +2 [M] this " +
        "turn.' (135.2.e.7.a, 383.4.a.1, 403.2, 143.2.c)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
        if (target === undefined) {
          ctx.log("Dangerous Duo: target mistargeted — no Might change (359.3.e.5)");
          return;
        }
        modifyMight(
          ctx.state,
          target.instanceId,
          DANGEROUS_DUO_MIGHT_BONUS,
          "untilEndOfTurn",
          DANGEROUS_DUO_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(
          `Dangerous Duo: [Legion] — ${target.instanceId} gets ` +
            `+${DANGEROUS_DUO_MIGHT_BONUS} [M] this turn (143.2.c)`,
        );
      },
    },
  ],
};

// ─── 7. Darius Trifarian (ogn-027-298) ─────────────────────

export const DARIUS_TRIFARIAN_ENTITY_ID = "Darius Trifarian::Unit";
/** Printed "+2 [M] this turn". */
export const DARIUS_TRIFARIAN_MIGHT_BONUS = 2;
/** Printed ordinal: the second card in a turn. */
export const DARIUS_TRIFARIAN_ORDINAL = 2;

/**
 * 崔法利 德莱厄斯 — Unit, 5 Energy + 1 Fury Power, Might 5.
 *   "When you play your second card in a turn, give me +2 [M] this turn and
 *    ready me."
 *
 * 383.4.a/P1 (`cardPlayed`), 383.3.e (per-turn ordinal): the play ledger
 * (`PlayerState.cardsPlayedThisTurn`) already contains the just-played card
 * when the event is emitted. A response may have finalized in between,
 * so read the subject at its ordinal. 143.2.c/317.2.c (+2),
 * 416.1 (Ready).
 */
export const DariusTrifarian: CardDefinition = {
  entityId: DARIUS_TRIFARIAN_ENTITY_ID,
  name: "Darius Trifarian",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requires: ["triggered-ability", "temporary-modifier", "turn-expiration", "ready", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-027-298; 'When you play your second card in a turn, give me +2 [M] " +
    "this turn and ready me.' — 383.4.a/P1 (cardPlayed), 383.3.e (per-turn " +
    "ordinal via cardsPlayedThisTurn), 143.2.c/317.2.c, 416.1.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: CARD_PLAYED_TRIGGER_WHEN,
      condition: (state, source, event) => {
        if (event?.kind !== "cardPlayed" || event.playerId !== source.controllerId) {
          return false;
        }
        const playedThisTurn = state.players[source.controllerId].cardsPlayedThisTurn.filter(
          (entry) => entry.turnNumber === state.turnCount,
        );
        return playedThisTurn[DARIUS_TRIFARIAN_ORDINAL - 1]?.instanceId === event.sourceInstanceId;
      },
      ruleBasis:
        "ogn-027-298 — 'When you play your second card in a turn, give me +2 " +
        "[M] this turn and ready me.' (383.4.a, 383.3.e, 143.2.c, 416.1)",
      resolve: (ctx: ResolveContext) => {
        const self = boardUnit(ctx.state, ctx.item.instanceId);
        if (self === undefined) {
          ctx.log("Darius Trifarian: source left the Board — no effect (383.2.c.2)");
          return;
        }
        modifyMight(
          ctx.state,
          self.instanceId,
          DARIUS_TRIFARIAN_MIGHT_BONUS,
          "untilEndOfTurn",
          DARIUS_TRIFARIAN_ENTITY_ID,
          ctx.item.instanceId,
        );
        readyUnit(ctx.state, self.instanceId);
        ctx.log(
          `Darius Trifarian: second card this turn — +${DARIUS_TRIFARIAN_MIGHT_BONUS} ` +
            `[M] this turn and readied (143.2.c / 416.1)`,
        );
      },
    },
  ],
};

// ─── 8. Viktor Leader (ogn-246-298) ────────────────────────

export const VIKTOR_LEADER_ENTITY_ID = "Viktor Leader::Unit";

/**
 * 领袖 维克托 — Unit, 4 Energy + 1 Order Power, Might 4.
 *   "When another non-Recruit unit you control dies, play a 1 [M] Recruit unit
 *    token into your base."
 *
 * 383.2.c/383.4 (`unitDied`, source-other), 383.3.a (controller at death),
 * 355.9.b ("another" = not the source), 185.1/187.1 (non-Recruit: the three
 * canonical Recruit token bodies are excluded), 440.2 (Base), 187.1/184.1.
 */
export const ViktorLeader: CardDefinition = {
  entityId: VIKTOR_LEADER_ENTITY_ID,
  name: "Viktor Leader",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "token-create", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-246-298; 'When another non-Recruit unit you control dies, play a 1 " +
    "[M] Recruit unit token into your base.' — 383.2.c/383.4 (unitDied), " +
    "383.3.a, 355.9.b ('another'), 185.1/187.1 (Recruit exclusion), 440.2.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: UNIT_DIED_TRIGGER_WHEN,
      condition: (_state, source, event) =>
        event?.kind === "unitDied" &&
        event.playerId === source.controllerId &&
        event.sourceInstanceId !== source.instanceId &&
        !isRecruitUnit(event.entityId),
      ruleBasis:
        "ogn-246-298 — 'When another non-Recruit unit you control dies, play a " +
        "1 [M] Recruit unit token into your base.' (383.4, 383.3.a, 185.1)",
      resolve: (ctx: ResolveContext) => {
        const tokens = playTokens(ctx.state, {
          specId: "Recruit::base",
          controllerId: ctx.item.controllerId,
          location: "base",
          count: 1,
        });
        ctx.log(
          `Viktor Leader: another non-Recruit unit died — created ` +
            `${tokens.map((token) => token.instanceId).join(", ")} at Base (187.1)`,
        );
      },
    },
  ],
};

// ─── 9. Warwick Hunter (ogn-159-298) ───────────────────────

export const WARWICK_HUNTER_ENTITY_ID = "Warwick Hunter::Unit";

/**
 * 猎手 沃里克 — Unit, 6 Energy + 1 Body Power, Might 5.
 *   "I enter ready.
 *    When I attack, kill all damaged enemy units here."
 *
 * 143.4 (entry-state replacement `entersReady`), 383.4.e.2 (`attacked`),
 * 355.10.a ("here"), 142.4.b ("damaged" = marked damage > 0), 428.2 (Kill).
 */
export const WarwickHunter: CardDefinition = {
  entityId: WARWICK_HUNTER_ENTITY_ID,
  name: "Warwick Hunter",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Body" },
  entersReady: true,
  targets: [],
  requires: ["triggered-ability", "kill", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-159-298; 'I enter ready. When I attack, kill all damaged enemy units " +
    "here.' — 143.4 (entry state), 383.4.e.2 (attacked), 355.10.a ('here'), " +
    "142.4.b (marked damage), 428.2 (Kill).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "attacked",
      ruleBasis:
        "ogn-159-298 — 'When I attack, kill all damaged enemy units here.' " +
        "(383.4.e.2, 355.10.a, 142.4.b, 428.2)",
      resolve: (ctx: ResolveContext) => {
        const source = findUnit(ctx.state, ctx.item.instanceId);
        if (
          source === undefined ||
          source.zone !== "battlefield" ||
          source.battlefieldIndex === undefined
        ) {
          ctx.log("Warwick Hunter: source is not at a Battlefield — no kills (359.3.e.5)");
          return;
        }
        const here = ctx.state.battlefields[source.battlefieldIndex]!.units.filter(
          (unit) =>
            unit.controllerId !== ctx.item.controllerId &&
            !unit.hidden &&
            unit.damage > 0,
        );
        for (const unit of [...here]) {
          destroyUnitEffect(ctx.state, unit.instanceId);
        }
        ctx.log(
          `Warwick Hunter: killed ${here.length} damaged enemy unit(s) here (142.4.b / 428.2)`,
        );
      },
    },
  ],
};

// ─── 10. Beast Below (sfd-132-221) ─────────────────────────

export const BEAST_BELOW_ENTITY_ID = "Beast Below::Unit";

/**
 * 深渊巨兽 — Unit, 7 Energy + 2 Chaos Power, Might 8.
 *   "When you play me, return another friendly unit and an enemy unit to their
 *    owners' hands."
 *
 * 383.4.a.1 (`played`), 355.9.b ("another"), 403.2 (two mandatory targets),
 * 107.6.f/056.2 (owner-routed return to hand) through `moveCardToZone`.
 */
export const BeastBelow: CardDefinition = {
  entityId: BEAST_BELOW_ENTITY_ID,
  name: "Beast Below",
  cardType: "Unit",
  cost: { energy: 7, powerAmount: 2, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "targeting", "return-to-hand", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "sfd-132-221; 'When you play me, return another friendly unit and an " +
    "enemy unit to their owners' hands.' — 383.4.a.1 (played), 355.9.b " +
    "('another'), 403.2 (two targets), 107.6.f/056.2 (owner's hand).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [anotherFriendlyAndEnemyUnit],
      ruleBasis:
        "sfd-132-221 — 'When you play me, return another friendly unit and an " +
        "enemy unit to their owners' hands.' (383.4.a.1, 355.9.b, 403.2, 107.6.f)",
      resolve: (ctx: ResolveContext) => {
        const chosen = ctx.item.targetInstanceIds
          .map((instanceId) => boardUnit(ctx.state, instanceId))
          .filter((unit): unit is CardInstance => unit !== undefined);
        const friendly = chosen.find(
          (unit) =>
            unit.controllerId === ctx.item.controllerId &&
            unit.instanceId !== ctx.item.instanceId,
        );
        const enemy = chosen.find((unit) => unit.controllerId !== ctx.item.controllerId);
        if (friendly === undefined || enemy === undefined) {
          ctx.log(
            "Beast Below: the pair is no longer one friendly + one enemy unit — no return (359.3.e.5)",
          );
          return;
        }
        moveCardToZone(ctx.state, friendly, "hand");
        ctx.log(
          `Beast Below: returned ${friendly.instanceId} to owner ` +
            `${friendly.ownerId}'s hand (107.6.f)`,
        );
        moveCardToZone(ctx.state, enemy, "hand");
        ctx.log(
          `Beast Below: returned ${enemy.instanceId} to owner ` +
            `${enemy.ownerId}'s hand (107.6.f)`,
        );
      },
    },
  ],
};

// ─── Batch 26 list ──────────────────────────────────────────

/** Ten legacy-pool cards, registered globally by cards-real.ts. */
export const R85_BATCH26_GLOBAL_DEFINITIONS: readonly CardDefinition[] = [
  SinisterPoro,
  DecreeOfRage,
  LuxIlluminated,
  YordleExplorer,
  ViktorInnovator,
  DangerousDuo,
  DariusTrifarian,
  ViktorLeader,
  WarwickHunter,
  BeastBelow,
];

/** Idempotent global registration. */
export function registerR85Batch26GlobalDefinitions(): void {
  for (const def of R85_BATCH26_GLOBAL_DEFINITIONS) {
    if (hasCardDefinition(def.entityId)) continue;
    registerCard(def);
  }
}
