/**
 *
 * PURE module: importing it registers nothing. `cards-real.ts` calls
 * `registerR85Batch30All()` next to the batch 17–29 calls.
 *
 * (`text.richText.body` + `cardImage.accessibilityText`) and
 *   Skyfall of Areion   sfd-030-221  Gear 3 Fury, Might Bonus +2, Equip 1 + Fury
 *   Frigid Touch        sfd-066-221  Spell 2 Mind, [Reaction] [Repeat] 2
 *   Counter Strike      sfd-194-221  Spell 2 + 1 Body/Calm, [Reaction]
 *   Teemo Scout GG EZ   opp-197b-298 Unit 2 Chaos / 1, [Hidden]
 *   Friendship          unl-046-219  Spell 1 Calm, [Reaction]
 *   Void Assault        unl-202-219  Spell 2 + 1 Body/Chaos
 *   Production Surge    sfd-076-221  Spell 4 + 1 Mind
 *   Danger Zone         sfd-182-221  Spell 1 + 1 Fury/Mind, [Reaction] [Repeat] 1 + rainbow
 *   Siphon Power        ogn-266-298  Spell 2 + 1 Mind/Order, [Reaction]
 *   Rampage             ven-083-166  Spell 3 Body
 *
 * Two small additive engine seams are used (documented at their call sites):
 *  - `prevent-damage.ts` now consumes a `duration: "once"` record even when it
 *    is `unlimited` and expires an unconsumed one-shot at end of turn
 *    (Counter Strike: "the next time ... prevent it this turn").
 *  - `unit-identity.ts::isMechIdentity` + the `"you-control-mech"` member of
 *    `ConditionalCostReduction`, read by `cost-modification.ts::costReductionFor`
 *    (Production Surge's "costs [2] less if you control a Mech").
 *
 */
import { isBattlefieldIndex } from "./battlefield-slot.js";
import type {
  CardDefinition,
  ResolveContext,
  TargetSpec,
} from "./carddefs.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { baseUnitsControlledBy } from "./base-control.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import {
  dealDamage,
  drawCards,
  effectiveMight,
  findUnit,
  fight,
  modifyMight,
} from "./effects.js";
import { moveChosenUnits } from "./move-destinations.js";
import { addDamagePrevention } from "./prevent-damage.js";
import { cardTagsOf } from "./cost-modification.js";
import { isMechIdentity } from "./unit-identity.js";
import { playCreatedUnitToken } from "./actions.js";
import { isUnitInstance } from "./unit-type.js";

/** 187.4 — 3-Might Mech unit token body. */
const MECH_TOKEN_ENTITY_ID = "Mech::Unit";

// ─── Shared helpers ─────────────────────────────────────────

/** A non-hidden Unit on the Board (Base or Battlefield) — 355.9.a.1. */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/** "a unit" — either player's Board Unit. */
const anyBoardUnit: TargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

/** "a friendly unit" — controller matches the spell's controller. */
const friendlyBoardUnit: TargetSpec = {
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

/** "an enemy unit" — a Board Unit controlled by another player. */
const enemyBoardUnit: TargetSpec = {
  description: "an enemy unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId !== controllerId;
  },
  // 355.9: the same object may not fill two target groups.
  isValidInGroupContext: (_state, instanceId, _chosen, allChosen) =>
    !allChosen.includes(instanceId),
};

/** "-N Might this turn, to a minimum of 1" (Siphon Power). */
function reduceMightToMinimumOne(
  state: GameState,
  unit: CardInstance,
  amount: number,
  sourceEntityId: string,
  sourceInstanceId: string,
): number {
  const reduction = Math.min(amount, Math.max(0, effectiveMight(state, unit) - 1));
  if (reduction > 0) {
    modifyMight(state, unit.instanceId, -reduction, "untilEndOfTurn", sourceEntityId, sourceInstanceId);
  }
  return reduction;
}

// ─── 1. Skyfall of Areion (sfd-030-221) ────────────────────

export const SKYFALL_OF_AREION_ENTITY_ID = "Skyfall of Areion::Gear";
export const SKYFALL_OF_AREION_MIGHT_BONUS = 2;

/**
 * 天空坠落 — Gear (Equipment), 3 Energy (Fury), Might Bonus +2.
 *   "[Equip] [1][Fury] ([1][Fury]: Attach this to a unit you control.)"
 *
 * 818.1.c.2 (Equip), 137/150.2/435.1.d (Might Bonus while attached), 434/435
 * (Attach/Detach). The printed text is ONLY the Equip keyword; no extra
 * triggered ability is defined.
 */
export const SkyfallOfAreion: CardDefinition = {
  entityId: SKYFALL_OF_AREION_ENTITY_ID,
  name: "Skyfall of Areion",
  bearerSharesHoldAndConquer: true,
  cardType: "Gear",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Fury" },
  gear: {
    mightBonus: SKYFALL_OF_AREION_MIGHT_BONUS,
    equipCost: { energy: 1, powerAmount: 1, powerDomain: "Fury" },
    equippable: true,
  },
  targets: [],
  requires: ["gear", "equip-attach", "gear-attach"],
  supportNotes: [],
  ruleBasis:
    "sfd-030-221; '[Equip] [1][Fury]' — 818.1.c.2 (Equip), " +
    "137/150.2/435.1.d (Might Bonus +2 while attached), 434/435 (Attach/Detach).",
  resolve: () => {},
};

// ─── 2. Frigid Touch (sfd-066-221) ─────────────────────────

export const FRIGID_TOUCH_ENTITY_ID = "Frigid Touch::Spell";
export const FRIGID_TOUCH_REDUCTION = 2;

/**
 * 寒冰触碰 — Spell, 2 Energy (Mind), [Reaction], [Repeat] 2 Energy.
 *   "Give a unit -2 [Might] this turn."
 *
 * 159.2.b (Reaction), 355.9 (a unit, either player's), 820.1.c/d (Repeat
 * executes the effect one additional time with its own target set), 143.2.c
 * and 317.2.c (-2 this turn). The printed text has NO minimum-1 clause, so the
 * modifier is applied as-is (effective Might itself clamps at 0).
 */
export const FrigidTouch: CardDefinition = {
  entityId: FRIGID_TOUCH_ENTITY_ID,
  name: "Frigid Touch",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Mind" },
  repeatCost: { energy: 2, powerAmount: 0, powerDomain: "Mind" },
  targets: [anyBoardUnit],
  requires: ["targeting", "negative-modifier", "temporary-modifier", "turn-expiration", "repeat", "reaction"],
  supportNotes: [],
  ruleBasis:
    "sfd-066-221; '[Reaction] [Repeat] 2 Energy. Give a unit -2 [Might] this " +
    "turn.' — 159.2.b, 355.9, 820.1.c/820.1.d, 143.2.c/317.2.c.",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
    if (target === undefined) {
      ctx.log("Frigid Touch: target mistargeted — Might change ignored (359.3.e.5)");
      return;
    }
    modifyMight(
      ctx.state,
      target.instanceId,
      -FRIGID_TOUCH_REDUCTION,
      "untilEndOfTurn",
      FRIGID_TOUCH_ENTITY_ID,
      ctx.item.instanceId,
    );
    ctx.log(
      `Frigid Touch: ${target.instanceId} gets -${FRIGID_TOUCH_REDUCTION} [M] this turn` +
        `${ctx.item.repeatPaid ? " (repeat execution)" : ""} (143.2.c)`,
    );
  },
};

// ─── 3. Counter Strike (sfd-194-221) ───────────────────────

export const COUNTER_STRIKE_ENTITY_ID = "Counter Strike::Spell";

/**
 * 反击 — Spell, 2 Energy + 1 Power of Body or Calm, [Reaction].
 *   "Choose a unit. The next time that unit would be dealt damage this turn,
 *    prevent it. Draw 1."
 *
 * 159.2.b (Reaction), 355.9 (a unit), 438.1 (Prevent), 438.1.b.1.b ("prevent
 * it" = the whole next damage event, modelled as an `unlimited` one-shot),
 * 317.2.c (this turn), 431 (draw). The two instructions are independent
 * (158.1): the draw happens even if the target left before resolution.
 */
export const CounterStrike: CardDefinition = {
  entityId: COUNTER_STRIKE_ENTITY_ID,
  name: "Counter Strike",
  cardType: "Spell",
  timing: ["reaction"],
  cost: {
    energy: 2,
    powerAmount: 1,
    powerDomain: "Body",
    powerDomains: ["Body", "Calm"],
  },
  targets: [anyBoardUnit],
  requires: ["targeting", "prevent-damage", "draw", "reaction", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "sfd-194-221; '[Reaction] Choose a unit. The next time that unit would be " +
    "dealt damage this turn, prevent it. Draw 1.' — 159.2.b, 355.9, 438.1/" +
    "438.1.b.1.b, 317.2.c, 431.",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
    if (target !== undefined) {
      addDamagePrevention(ctx.state, {
        id: `counter-strike:${ctx.item.chainItemId}`,
        amount: 0,
        unlimited: true,
        duration: "once",
        targetUnitIds: [target.instanceId],
        source: "Counter Strike",
        createdTurn: ctx.state.turnCount,
        expiresAfterTurn: ctx.state.turnCount,
      });
      ctx.log(
        `Counter Strike: the next damage to ${target.instanceId} this turn is prevented ` +
          "(438.1.b.1.b)",
      );
    } else {
      ctx.log("Counter Strike: target mistargeted — prevention not created (359.3.e.5)");
    }
    drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
    ctx.log(`Counter Strike: controller ${ctx.item.controllerId} draws 1 (431)`);
  },
};

// ─── 4. Teemo Scout GG EZ (opp-197b-298) ───────────────────

export const TEEMO_SCOUT_GG_EZ_ENTITY_ID = "Teemo Scout GG EZ::Unit";
export const TEEMO_SCOUT_GG_EZ_MIGHT_BONUS = 3;

/**
 * 提莫 侦察兵 GG EZ — Unit (Champion), 2 Energy (Chaos), Might 1, [Hidden].
 *   "When you play me, give me +3 [Might] this turn."
 *
 * 811.1.a (Hidden passive keyword, read from CardInfo), 383.4.a.1 (source-self
 * play trigger), 143.2.c/317.2.c (+3 this turn).
 */
export const TeemoScoutGGEZ: CardDefinition = {
  entityId: TEEMO_SCOUT_GG_EZ_ENTITY_ID,
  name: "Teemo Scout GG EZ",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["hidden", "triggered-ability", "temporary-modifier", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "opp-197b-298; '[Hidden] When you play me, give me +3 [Might] this turn.' — " +
    "811.1.a (Hidden), 383.4.a.1 (play trigger), 143.2.c/317.2.c.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "opp-197b-298 — 'When you play me, give me +3 [Might] this turn.' " +
        "(383.4.a.1, 143.2.c/317.2.c)",
      resolve: (ctx: ResolveContext) => {
        const self = findUnit(ctx.state, ctx.item.instanceId);
        if (self === undefined || (self.zone !== "base" && self.zone !== "battlefield")) {
          ctx.log("Teemo Scout GG EZ: left the Board — Might change ignored (359.3.e.5)");
          return;
        }
        modifyMight(
          ctx.state,
          self.instanceId,
          TEEMO_SCOUT_GG_EZ_MIGHT_BONUS,
          "untilEndOfTurn",
          TEEMO_SCOUT_GG_EZ_ENTITY_ID,
          ctx.item.instanceId,
        );
        ctx.log(
          `Teemo Scout GG EZ: +${TEEMO_SCOUT_GG_EZ_MIGHT_BONUS} [M] this turn (143.2.c)`,
        );
      },
    },
  ],
};

// ─── 5. Friendship (unl-046-219) ───────────────────────────

export const FRIENDSHIP_ENTITY_ID = "Friendship::Spell";
export const FRIENDSHIP_TAGS = Object.freeze(["Bird", "Cat", "Dog", "Poro"] as const);

/**
 * 友谊 — Spell, 1 Energy (Calm), [Reaction].
 *   "Choose a unit. Give it +1 [Might] this turn for each of the following
 *    tags among your units — Bird, Cat, Dog, and Poro."
 *
 * 159.2.b (Reaction), 355.9 (a unit), 143.2.c/317.2.c (+N this turn). "For each
 * of the following tags among your units" counts the DISTINCT matched tags
 * present on friendly Board Units (187.1–187.11 / printed-tag table), so the
 * maximum is four regardless of the number of units.
 */
export const Friendship: CardDefinition = {
  entityId: FRIENDSHIP_ENTITY_ID,
  name: "Friendship",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 1, powerAmount: 0, powerDomain: "Calm" },
  targets: [anyBoardUnit],
  requires: ["targeting", "buff", "temporary-modifier", "turn-expiration", "reaction"],
  supportNotes: [],
  ruleBasis:
    "unl-046-219; '[Reaction] Choose a unit. Give it +1 [Might] this turn for " +
    "each of the following tags among your units — Bird, Cat, Dog, and Poro.' — " +
    "159.2.b, 355.9, 143.2.c/317.2.c, 187.1–187.11 (tags).",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
    if (target === undefined) {
      ctx.log("Friendship: target mistargeted — Might change ignored (359.3.e.5)");
      return;
    }
    const present = new Set<string>();
    const scan = (unit: CardInstance): void => {
      if (unit.controllerId !== ctx.item.controllerId || !isUnitInstance(unit) || unit.hidden) return;
      for (const tag of cardTagsOf(unit)) {
        if ((FRIENDSHIP_TAGS as readonly string[]).includes(tag)) present.add(tag);
      }
    };
    for (const card of ctx.state.players[ctx.item.controllerId].base) scan(card);
    for (const battlefield of ctx.state.battlefields) for (const unit of battlefield.units) scan(unit);
    if (present.size === 0) {
      ctx.log("Friendship: no Bird/Cat/Dog/Poro among your units — +0 (143.2.c)");
      return;
    }
    modifyMight(
      ctx.state,
      target.instanceId,
      present.size,
      "untilEndOfTurn",
      FRIENDSHIP_ENTITY_ID,
      ctx.item.instanceId,
    );
    ctx.log(
      `Friendship: ${target.instanceId} gets +${present.size} [M] this turn for ` +
        `[${[...present].sort().join(", ")}] (143.2.c)`,
    );
  },
};

// ─── 6. Void Assault (unl-202-219) ─────────────────────────

export const VOID_ASSAULT_ENTITY_ID = "Void Assault::Spell";

/**
 * 虚空突袭 — Spell, 2 Energy + 1 Power of Body or Chaos.
 *   "Move a friendly unit, then move an enemy unit. (If they both move to a
 *    battlefield you don't control, you're the attacker.)"
 *
 * 355.4/355.4.a (a Move Destination per Move; never the current Location),
 * 355.9 (two target groups), 355.10.d (battlefield location choice), 158.1
 * (sequential instructions), 464.1/807.1.d (Attacker designation).
 */
export const VoidAssault: CardDefinition = {
  entityId: VOID_ASSAULT_ENTITY_ID,
  name: "Void Assault",
  cardType: "Spell",
  timing: ["default"],
  cost: {
    energy: 2,
    powerAmount: 1,
    powerDomain: "Body",
    powerDomains: ["Body", "Chaos"],
  },
  targets: [friendlyBoardUnit, enemyBoardUnit],
  moveTargetCount: 2,
  requires: [
    "targeting",
    "multi-target",
    "move",
    "forced-move",
    "power-payment",
    "default-timing",
  ],
  supportNotes: [],
  ruleBasis:
    "unl-202-219; 'Move a friendly unit, then move an enemy unit. (If they both " +
    "move to a battlefield you don't control, you're the attacker.)' — 355.4/" +
    "355.4.a, 355.9 (two target groups), 355.10.d, 158.1, 464.1/807.1.d.",
  resolve: moveChosenUnits([friendlyBoardUnit, enemyBoardUnit]),
};

// ─── 7. Production Surge (sfd-076-221) ─────────────────────

export const PRODUCTION_SURGE_ENTITY_ID = "Production Surge::Spell";
export const PRODUCTION_SURGE_REDUCTION = 2;
export const PRODUCTION_SURGE_MECH_MIGHT = 3;

/**
 * 量产激增 — Spell, 4 Energy + 1 Mind Power.
 *   "This costs [2] less if you control a Mech. Play a 3 [Might] Mech unit
 *    token to your base. Draw 1."
 *
 * 356.4.c.1 (Energy-only reduction), 131.2.a (clamp at zero), 187.4 (3 Might
 * Mech token body + Mech tag), 440.2/184.1 (token created directly in Base,
 * exhausted), 431 (draw). The reduction is read live through
 * `cost-modification.ts::costReductionFor` (`"you-control-mech"`).
 */
export const ProductionSurge: CardDefinition = {
  entityId: PRODUCTION_SURGE_ENTITY_ID,
  name: "Production Surge",
  cardType: "Spell",
  timing: ["default"],
  cost: { energy: 4, powerAmount: 1, powerDomain: "Mind" },
  costReductionIf: { kind: "you-control-mech", energy: PRODUCTION_SURGE_REDUCTION },
  targets: [],
  requires: ["cost-modification", "token-create", "draw", "power-payment", "default-timing"],
  supportNotes: [],
  ruleBasis:
    "sfd-076-221; 'This costs [2] less if you control a Mech. Play a 3 [Might] " +
    "Mech unit token to your base. Draw 1.' — 356.4.c.1, 131.2.a, 187.4, " +
    "440.2/184.1, 431.",
  resolve: (ctx: ResolveContext) => {
    const token = playCreatedUnitToken(ctx.state, {
      tokenEntityId: MECH_TOKEN_ENTITY_ID,
      controllerId: ctx.item.controllerId,
      location: "base",
    });
    ctx.log(
      `Production Surge: created ${token.instanceId} (${MECH_TOKEN_ENTITY_ID}, ` +
        `3 Might, exhausted, 187.4/440.2)`,
    );
    drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
    ctx.log(`Production Surge: controller ${ctx.item.controllerId} draws 1 (431)`);
  },
};

// ─── 8. Danger Zone (sfd-182-221) ──────────────────────────

export const DANGER_ZONE_ENTITY_ID = "Danger Zone::Spell";
export const DANGER_ZONE_MIGHT_BONUS = 1;

/**
 * 危险区域 — Spell, 1 Energy + 1 Power of Fury or Mind, [Reaction],
 * [Repeat] 1 Energy + 1 rainbow.
 *   "Give your Mechs +1 [Might] this turn."
 *
 * 159.2.b (Reaction), 820.1.c/d (Repeat), 187.4 + `isMechIdentity` (printed
 * Mech or token/tag), 143.2.c/317.2.c (+1 this turn). "Your Mechs" is every
 * friendly Unit on the Board, Base or Battlefield.
 */
export const DangerZone: CardDefinition = {
  entityId: DANGER_ZONE_ENTITY_ID,
  name: "Danger Zone",
  cardType: "Spell",
  timing: ["reaction"],
  cost: {
    energy: 1,
    powerAmount: 1,
    powerDomain: "Fury",
    powerDomains: ["Fury", "Mind"],
  },
  repeatCost: { energy: 1, powerAmount: 1, powerDomain: "Universal" },
  targets: [],
  requires: [
    "reaction",
    "repeat",
    "buff",
    "temporary-modifier",
    "turn-expiration",
    "power-payment",
  ],
  supportNotes: [],
  ruleBasis:
    "sfd-182-221; '[Reaction] [Repeat] 1 Energy + rainbow. Give your Mechs +1 " +
    "[Might] this turn.' — 159.2.b, 820.1.c/820.1.d, 187.4, 143.2.c/317.2.c.",
  resolve: (ctx: ResolveContext) => {
    let affected = 0;
    const buff = (unit: CardInstance): void => {
      if (
        unit.controllerId !== ctx.item.controllerId ||
        !isUnitInstance(unit) ||
        unit.hidden ||
        !isMechIdentity(unit.entityId, cardTagsOf(unit, ctx.state))
      ) return;
      modifyMight(
        ctx.state,
        unit.instanceId,
        DANGER_ZONE_MIGHT_BONUS,
        "untilEndOfTurn",
        DANGER_ZONE_ENTITY_ID,
        ctx.item.instanceId,
      );
      affected += 1;
    };
    // BATCH-1: "your Mechs" in the Base is the control view (182 / 188).
    for (const card of baseUnitsControlledBy(ctx.state, ctx.item.controllerId)) buff(card);
    for (const battlefield of ctx.state.battlefields) for (const unit of battlefield.units) buff(unit);
    ctx.log(
      `Danger Zone: gave ${affected} friendly Mech(s) +${DANGER_ZONE_MIGHT_BONUS} [M] this turn` +
        `${ctx.item.repeatPaid ? " (repeat execution)" : ""} (187.4/143.2.c)`,
    );
  },
};

// ─── 9. Siphon Power (ogn-266-298) ─────────────────────────

export const SIPHON_POWER_ENTITY_ID = "Siphon Power::Spell";
export const SIPHON_POWER_DELTA = 1;

/**
 * 虹吸之力 — Spell, 2 Energy + 1 Power of Mind or Order, [Reaction].
 *   "Choose a battlefield. Give friendly units there +1 [Might] this turn and
 *    enemy units there -1 [Might] this turn, to a minimum of 1 [Might]."
 *
 * 159.2.b (Reaction), 355.10.d (Battlefield Location choice, never a card
 * target), 143.2.c/317.2.c (+1/-1 this turn), minimum-1 clamp on the enemy
 * side. The affected sets are read at resolution.
 */
export const SiphonPower: CardDefinition = {
  entityId: SIPHON_POWER_ENTITY_ID,
  name: "Siphon Power",
  cardType: "Spell",
  timing: ["reaction"],
  cost: {
    energy: 2,
    powerAmount: 1,
    powerDomain: "Mind",
    powerDomains: ["Mind", "Order"],
  },
  targets: [],
  requiresBattlefieldChoice: true,
  requires: [
    "reaction",
    "battlefield-choice",
    "buff",
    "negative-modifier",
    "temporary-modifier",
    "turn-expiration",
    "power-payment",
  ],
  supportNotes: [],
  ruleBasis:
    "ogn-266-298; '[Reaction] Choose a battlefield. Give friendly units there " +
    "+1 [Might] this turn and enemy units there -1 [Might] this turn, to a " +
    "minimum of 1 [Might].' — 159.2.b, 355.10.d, 143.2.c/317.2.c.",
  resolve: (ctx: ResolveContext) => {
    const chosen = ctx.item.battlefieldChoice;
    if (!isBattlefieldIndex(ctx.state, chosen)) {
      ctx.log(
        `Siphon Power: no valid battlefield choice (${String(chosen)}) — no Might change (355.10.d)`,
      );
      return;
    }
    const battlefield = ctx.state.battlefields[chosen];
    if (battlefield === undefined) {
      ctx.log("Siphon Power: chosen battlefield is gone — no Might change (355.10.d)");
      return;
    }
    let buffed = 0;
    let reduced = 0;
    for (const unit of battlefield.units) {
      if (!isUnitInstance(unit) || unit.hidden) continue;
      if (unit.controllerId === ctx.item.controllerId) {
        modifyMight(
          ctx.state,
          unit.instanceId,
          SIPHON_POWER_DELTA,
          "untilEndOfTurn",
          SIPHON_POWER_ENTITY_ID,
          ctx.item.instanceId,
        );
        buffed += 1;
      } else {
        const amount = reduceMightToMinimumOne(
          ctx.state,
          unit,
          SIPHON_POWER_DELTA,
          SIPHON_POWER_ENTITY_ID,
          ctx.item.instanceId,
        );
        if (amount > 0) reduced += 1;
      }
    }
    ctx.log(
      `Siphon Power: battlefield ${chosen} — +${SIPHON_POWER_DELTA} [M] to ${buffed} ` +
        `friendly unit(s), -${SIPHON_POWER_DELTA} [M] to ${reduced} enemy unit(s) ` +
        "(minimum 1; 143.2.c)",
    );
  },
};

// ─── 10. Rampage (ven-083-166) ─────────────────────────────

export const RAMPAGE_ENTITY_ID = "Rampage::Spell";
export const RAMPAGE_MIGHT_BONUS = 2;

/** Structural read of the paid Additional Cost fact (383.2.a.1). */
function rampageAdditionalCostPaid(item: ResolveContext["item"]): boolean {
  return (item as unknown as { paidAdditionalCost?: boolean }).paidAdditionalCost === true;
}

/**
 * 暴怒 — Spell, 3 Energy (Body).
 *   "As you play this, you may pay [Body] as an additional cost. Choose a
 *    friendly unit and an enemy unit. If you paid the additional cost, give
 *    the friendly unit +2 [Might] this turn. They deal damage equal to their
 *    Mights to each other."
 *
 * 356.1/356.2.b (optional additional Power cost, paid before finalization),
 * 383.2.a.1 (the "if you paid" condition), 355.9 (two target groups; distinct
 * objects), 143.2.c (temporary +2), 417.6.b.3/.4 and 143.2 (each Unit deals
 * its CURRENT Might to the other; `effects.ts::fight`). Death is handled by
 * the trailing Cleanup (323.4), not inline.
 */
export const Rampage: CardDefinition = {
  entityId: RAMPAGE_ENTITY_ID,
  name: "Rampage",
  cardType: "Spell",
  timing: ["default"],
  cost: {
    energy: 3,
    powerAmount: 0,
    powerDomain: "Body",
    additionalCost: { kind: "pay-energy", amount: 1, optional: true, powerDomain: "Body" },
  },
  targets: [friendlyBoardUnit, enemyBoardUnit],
  requires: ["additional-cost", "targeting", "multi-target", "buff", "temporary-modifier", "damage"],
  supportNotes: [],
  ruleBasis:
    "ven-083-166; 'As you play this, you may pay [Body] as an additional cost. " +
    "Choose a friendly unit and an enemy unit. If you paid the additional cost, " +
    "give the friendly unit +2 [Might] this turn. They deal damage equal to " +
    "their Mights to each other.' — 356.1/356.2.b, 383.2.a.1, 355.9, 143.2.c, " +
    "417.6.b.3/.4, 323.4.",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const [friendlyId, enemyId] = item.targetInstanceIds;
    const friendly = friendlyId === undefined ? undefined : boardUnit(state, friendlyId);
    const enemy = enemyId === undefined ? undefined : boardUnit(state, enemyId);
    if (friendly === undefined || enemy === undefined) {
      ctx.log("Rampage: a chosen unit is no longer on the Board — fight ignored (359.3.e.5)");
      return;
    }
    if (friendly.controllerId !== item.controllerId || enemy.controllerId === item.controllerId) {
      ctx.log("Rampage: target sides are no longer legal — fight ignored (359.3.e.2)");
      return;
    }
    if (rampageAdditionalCostPaid(item)) {
      modifyMight(
        state,
        friendly.instanceId,
        RAMPAGE_MIGHT_BONUS,
        "untilEndOfTurn",
        RAMPAGE_ENTITY_ID,
        item.instanceId,
      );
      ctx.log(
        `Rampage: paid [Body] — ${friendly.instanceId} gets +${RAMPAGE_MIGHT_BONUS} [M] this turn (143.2.c)`,
      );
    }
    const result = fight(state, friendly.instanceId, enemy.instanceId, RAMPAGE_ENTITY_ID);
    ctx.log(
      `Rampage: ${friendly.instanceId} (${result.mightA} [M]) and ${enemy.instanceId} ` +
        `(${result.mightB} [M]) deal damage equal to their Mights to each other (417.6.b)`,
    );
  },
};

// ─── Batch 30 list / registration ──────────────────────────

export const R85_BATCH30_GLOBAL_DEFINITIONS: readonly CardDefinition[] = [
  SkyfallOfAreion,
  FrigidTouch,
  CounterStrike,
  TeemoScoutGGEZ,
  Friendship,
  VoidAssault,
  ProductionSurge,
  DangerZone,
  SiphonPower,
  Rampage,
];

/** Idempotent global registration. */
export function registerR85Batch30All(): void {
  for (const def of R85_BATCH30_GLOBAL_DEFINITIONS) {
    if (hasCardDefinition(def.entityId)) continue;
    registerCard(def);
  }
}
