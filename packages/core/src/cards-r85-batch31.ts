/**
 *
 * PURE module: importing it registers nothing. `cards-real.ts` calls
 * `registerR85Batch31All()` next to the batch 17�?0 calls.
 *
 * (`text.richText.body` + `cardImage.accessibilityText`) and
 *   Grove of the God Willow   ogn-280-298  Battlefield, "When you hold here, draw 1."
 *   Grim Apothecary           unl-021-219  Unit 3 Fury / 3, [Ambush]; on play may bounce a friendly unit at a battlefield
 *   Consult the Past          ogn-083-298  Spell 4 Mind, [Hidden] [Reaction] Draw 2
 *   Fight or Flight           ogn-168-298  Spell 2 Chaos, [Hidden] [Action] Move a unit from a battlefield to its base
 *   Kinkou Lifeblade          ven-093-166  Unit 4 Chaos / 4, [Empower] 2 �?+1 Might + [Ganking]
 *   Brutal Hunter             ven-070-166  Unit 3 Body + 1 Body / 4, [Empower] 3 �?+2 Might + [Ganking]
 *   Back Off                  unl-042-219  Spell 3 Calm, [Hidden] [Action] Stun a unit; draw 1 if played from hand
 *   Wages of Pain             sfd-070-221  Spell 3 Mind, [Hidden] [Action] Deal 3 to a unit at a battlefield; Gold token exhausted
 *   Sacrifice                 unl-173-219  Spell 1 Order, [Reaction]; additional cost kill a friendly [Mighty] unit; draw 2 + channel 1 exhausted
 *   Legion Quartermaster      sfd-044-221  Unit 3 Calm / 4; additional cost return a friendly gear to its owner's hand
 *
 * Engine seams (all additive, documented at the call sites):
 *  - `additional-cost.ts` reuses `kill-unit` with a `filter: "mighty"` for
 *    Sacrifice ([Mighty] is the live 5+ Might condition) and adds the
 *    `"return-gear"` additional-cost kind for Legion Quartermaster.
 *  - `empoweredClauseAbility` is the ONE helper for the printed
 *    "[Empowered][>] I have +N [M] and [Ganking]" clause shared by Kinkou
 *    Lifeblade and Brutal Hunter.
 *
 * Status: 10 FULL �?except the four [Hidden] SPELLs, which are PARTIAL because
 * this engine slice cannot Hide / play-from-facedown a non-Unit card
 * (`hidden.ts::hideSupport` �?`needs-facedown-zone`). Their ordinary play and
 * resolution paths are complete.
 */
import type {
  CardDefinition,
  ResolveContext,
  TargetSpec,
} from "./carddefs.js";
import type { ActivatedAbilitySpec } from "./activated.js";
import type { CardInstance, GameState } from "./types.js";
import { hasCardDefinition, registerBattlefieldCard, registerCard } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import {
  channelRunes,
} from "./resources.js";
import {
  dealDamage,
  drawCards,
  findUnit,
  modifyMight,
  moveCardToZone,
  moveUnitByEffect,
  registerContinuousKeywordGrant,
} from "./effects.js";
import { playGearToken } from "./actions.js";
import { stunUnit } from "./stun.js";
import { empowerCostAbility } from "./cards-empower-cost.js";
import { empowerSource } from "./empower.js";
import { findBoardCard } from "./gear.js";
import { appliedByActivated, appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared helpers ─────────────────────────────────────────

/** A non-hidden Unit on the Board (Base or Battlefield) �?355.9.a.1. */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/** "a unit" �?either player's Board Unit. */
const anyBoardUnit: TargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

/** "a unit at a battlefield" �?either player's, pinned to the battlefield zone. */
const unitAtBattlefield: TargetSpec = {
  description: "a unit at a battlefield",
  countMin: 1,
  countMax: 1,
  sourceZones: ["board"],
  isValid: (state, instanceId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.zone === "battlefield";
  },
};

/** "a friendly unit at a battlefield" �?the Grim Apothecary trigger pool. */
const friendlyUnitAtBattlefield: TargetSpec = {
  description: "a friendly unit at a battlefield",
  countMin: 1,
  countMax: 1,
  sourceZones: ["board"],
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return (
      unit !== undefined &&
      unit.zone === "battlefield" &&
      unit.controllerId === controllerId
    );
  },
};

/**
 * [Ganking]".
 *
 *  - 828.1.b: the clause is a dependent ability, active while the source holds
 *    the Empowered status. [Ganking] is therefore a CONTINUOUS keyword grant
 *    re-read live from `card.empowered` on every `hasGanking` call.
 *  - The Might half is the same one-time `whileOnBoard` modifier the engine
 *    already uses for Mournful Witness (`empower.ts::empowerUnit`, 143.2.c):
 *    it is pushed only when THIS card's Empower cost actually Empowers the
 *    source, never stacks (442.1.b / 442.1.c), and ceases when the object
 *    leaves the Board (124.1 / 124.2).
 *
 * One shared object for both cards: the continuous-grant registry dedupes by
 * `condition` reference, so re-registration is idempotent.
 */
const isEmpoweredUnit = (_state: GameState, unit: CardInstance): boolean =>
  unit.empowered === true;

function empoweredClauseAbility(
  entityId: string,
  empowerEnergy: number,
  mightBonus: number,
): ActivatedAbilitySpec {
  registerContinuousKeywordGrant({
    entityId,
    keywords: ["Ganking"],
    condition: isEmpoweredUnit,
  });
  const base = empowerCostAbility({ energy: empowerEnergy });
  return {
    ...base,
    effectText: `Empower this. Play only if not Empowered. [Empowered][>] +${mightBonus} Might and Ganking.`,
    resolve: (ctx) => {
      const live = findBoardCard(ctx.state, ctx.instanceId);
      if (live === undefined) {
        ctx.log(`Empower: source ${ctx.instanceId} left the board �?no effect (443.2)`);
        return;
      }
      // 442.1.b / 442.1.c: already-Empowered sources never re-apply the clause.
      if (!empowerSource(ctx.state, ctx.instanceId, appliedByActivated(ctx))) {
        ctx.log(
          `Empower: ${ctx.instanceId} was already Empowered �?nothing happens (442.1.c)`,
        );
        return;
      }
      modifyMight(
        ctx.state,
        ctx.instanceId,
        mightBonus,
        "whileOnBoard",
        entityId,
        ctx.instanceId,
      );
      ctx.log(
        `Empower: ${ctx.instanceId} becomes Empowered �?+${mightBonus} [M] while on the board ` +
          "and [Ganking] while Empowered (827.2 / 828.1.b)",
      );
    },
  };
}

// ─── 1. Grove of the God Willow (ogn-280-298) ───────────────

export const GROVE_OF_THE_GOD_WILLOW_CANONICAL_ENTITY_ID =
  "Grove of the God Willow::Battlefield";

/** Battlefields are never played: they print no cost. 0 is inert. */
const BATTLEFIELD_COST = { energy: 0, powerAmount: 0, powerDomain: "Colorless" };

/**
 * Grove of the God Willow �?ogn-280-298 (Origins #280, Uncommon, Colorless).
 *   "When you hold here, draw 1."
 *
 * 473.2.b (Hold Score ability at the Battlefield that scored), 383.3.a
 * (controller of the source), 431 (draw with Burn Out).
 *
 * NOTE ON IDENTITY: the pre-existing batch B1b registration uses the
 * hyphenated printing name (`Grove of the God-Willow::Battlefield`). The
 * canonical analysis id (and this batch brief) is the space-separated form, so
 * this definition registers the SAME printing under the canonical id. It is a
 * Battlefield-registry entry, never a playable-card census addition.
 */
export const GroveOfTheGodWillowCanonical: CardDefinition = {
  entityId: GROVE_OF_THE_GOD_WILLOW_CANONICAL_ENTITY_ID,
  name: "Grove of the God Willow",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "draw"],
  supportNotes: [],
  ruleBasis:
    "ogn-280-298; 'When you hold here, draw 1.' �?473.2.b (Hold Score " +
    "ability), 383.3.a (controller of the source), 431 (draw with Burn Out).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      ruleBasis: "ogn-280-298 �?'When you hold here, draw 1.' (473.2.b, 383.3.a, 431)",
      targets: [],
      resolve: (ctx: ResolveContext) => {
        drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log(
          `Grove of the God Willow: player ${ctx.item.controllerId} draws 1 (473.2.b)`,
        );
      },
    },
  ],
};

// ─── 2. Grim Apothecary (unl-021-219) ──────────────────────

export const GRIM_APOTHECARY_ENTITY_ID = "Grim Apothecary::Unit";

/**
 * Grim Apothecary �?Unit, 3 Energy (Fury), Might 3, [Ambush].
 *   "When you play me, you may return a friendly unit at a battlefield to its
 *    owner's hand."
 *
 * 822.1.b/d (Ambush is a printed keyword handled by `ambush.ts`), 383.4.a.1
 * (play trigger), 403.1 ("you may" is decided at finalization), 403.2 (one
 * target group, optional), 355.9.a.1 (a Board Unit; facedown cards are not
 * Units), 107.6.f / 056.2 (return routed to the OWNER's hand; attached Gear
 * detaches, 435.1).
 */
export const GrimApothecary: CardDefinition = {
  entityId: GRIM_APOTHECARY_ENTITY_ID,
  name: "Grim Apothecary",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["ambush", "triggered-ability", "return-to-hand"],
  supportNotes: [],
  ruleBasis:
    "unl-021-219; '[Ambush] When you play me, you may return a friendly unit " +
    "at a battlefield to its owner's hand.' �?822.1.b/822.1.d (Ambush), " +
    "383.4.a.1 (play trigger), 403.1 (optional), 403.2/355.9 (target), " +
    "107.6.f/056.2 (owner-routed hand move), 435.1 (detach).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      optional: true,
      targets: [friendlyUnitAtBattlefield],
      ruleBasis:
        "unl-021-219 �?'When you play me, you may return a friendly unit at a " +
        "battlefield to its owner's hand.' (383.4.a.1, 403.1, 403.2, 107.6.f)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const unit = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
        if (
          unit === undefined ||
          unit.zone !== "battlefield" ||
          unit.controllerId !== ctx.item.controllerId
        ) {
          ctx.log(
            "Grim Apothecary: target is no longer a friendly unit at a battlefield �?no return (359.3.e.5)",
          );
          return;
        }
        moveCardToZone(ctx.state, unit, "hand");
        ctx.log(
          `Grim Apothecary: returned ${unit.instanceId} to its owner's hand (383.4.a.1 / 107.6.f)`,
        );
      },
    },
  ],
};

// ─── 3. Consult the Past (ogn-083-298) ─────────────────────

export const CONSULT_THE_PAST_ENTITY_ID = "Consult the Past::Spell";

/**
 * Consult the Past �?Spell, 4 Energy (Mind), [Hidden], [Reaction].
 *   "Draw 2."
 *
 * 159.2.b (Reaction), 431 (draw with Burn Out), 811.1.a (Hidden is read from
 * the printed keyword list). PARTIAL: the Hidden SPELL mode (Hide /
 * play-from-facedown) still needs a real Facedown Zone for non-Unit cards
 * (`hidden.ts::hideSupport` �?`needs-facedown-zone`); the ordinary play path
 * is complete.
 */
export const ConsultThePast: CardDefinition = {
  entityId: CONSULT_THE_PAST_ENTITY_ID,
  name: "Consult the Past",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 4, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["hidden", "reaction", "draw"],
  supportNotes: [],
  ruleBasis:
    "ogn-083-298; '[Hidden] [Reaction] Draw 2.' �?159.2.b (Reaction), 431 " +
    "(draw with Burn Out), 811.1.a (Hidden). core-20261009: Hidden Spell facedown mode implemented (107.3.a-d, 811.1.b-c, 811.6, 422.4; hidden.ts allow-list).",
  resolve: (ctx: ResolveContext) => {
    drawCards(ctx.state, ctx.item.controllerId, 2, ctx.rng);
    ctx.log(`Consult the Past: player ${ctx.item.controllerId} draws 2 (431)`);
  },
};

// ─── 4. Fight or Flight (ogn-168-298) ──────────────────────

export const FIGHT_OR_FLIGHT_ENTITY_ID = "Fight or Flight::Spell";

/**
 * Fight or Flight �?Spell, 2 Energy (Chaos), [Hidden], [Action].
 *   "Move a unit from a battlefield to its base."
 *
 * 159.2.a (Action), 355.4/355.4.a (Move Destination is the unit's Base, never
 * its current Location), 355.9 (a unit, either player's), 144.4.b (the effect
 * Move obeys "can't move to base" statics). Batch L: Hidden SPELL mode implemented.
 */
export const FightOrFlight: CardDefinition = {
  entityId: FIGHT_OR_FLIGHT_ENTITY_ID,
  name: "Fight or Flight",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [unitAtBattlefield],
  requires: ["hidden", "targeting", "move", "forced-move"],
  supportNotes: [],
  ruleBasis:
    "ogn-168-298; '[Hidden] [Action] Move a unit from a battlefield to its " +
    "base.' �?159.2.a, 355.4/355.4.a, 355.9, 144.4.b, 811.1.a. core-20261009: Hidden Spell facedown mode implemented (107.3.a-d, 811.1.b-c, 811.6, 422.4; hidden.ts allow-list).",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
    if (unit === undefined || unit.zone !== "battlefield") {
      ctx.log(
        "Fight or Flight: target is no longer a unit at a battlefield �?Move ignored (359.3.e.5)",
      );
      return;
    }
    moveUnitByEffect(ctx.state, unit.instanceId, "base", "effectMove");
    ctx.log(
      `Fight or Flight: moved ${unit.instanceId} from battlefield ${String(unit.battlefieldIndex)} to its base (355.4)`,
    );
  },
};

// ─── 5. Kinkou Lifeblade (ven-093-166) ─────────────────────

export const KINKOU_LIFEBLADE_ENTITY_ID = "Kinkou Lifeblade::Unit";
export const KINKOU_LIFEBLADE_EMPOWER_ENERGY = 2;
export const KINKOU_LIFEBLADE_EMPOWERED_MIGHT = 1;

/**
 * Kinkou Lifeblade �?Unit, 4 Energy (Chaos), Might 4.
 *   "[Empower] [2] ([2]: Empower me. Use only if not Empowered.)"
 *   "[Empowered][>] I have +1 [Might] and [Ganking]."
 *
 * 827.1/827.1.b/827.1.c.1 (Empower activated keyword; source is not a target;
 * play only if not Empowered), 827.2/443.1 (status), 828.1.b (dependent
 * clause), 143.2.c (whileOnBoard Might), 810/144.4.c (Ganking).
 */
export const KinkouLifeblade: CardDefinition = {
  entityId: KINKOU_LIFEBLADE_ENTITY_ID,
  name: "Kinkou Lifeblade",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["empower", "empowered", "ganking"],
  supportNotes: [],
  ruleBasis:
    "ven-093-166; '[Empower] [2] ... [Empowered][>] I have +1 [Might] and " +
    "[Ganking].' �?827.1/827.1.b/827.1.c.1 (Empower), 827.2/443.1 (status), " +
    "828.1.b (dependent clause), 143.2.c (+1 while on board), 810/144.4.c " +
    "(Ganking).",
  resolve: () => {},
};

// ─── 6. Brutal Hunter (ven-070-166) ────────────────────────

export const BRUTAL_HUNTER_ENTITY_ID = "Brutal Hunter::Unit";
export const BRUTAL_HUNTER_EMPOWER_ENERGY = 3;
export const BRUTAL_HUNTER_EMPOWERED_MIGHT = 2;

/**
 * Brutal Hunter �?Unit, 3 Energy + 1 Body Power (Body), Might 4.
 *   "[Empower] [3] ([3]: Empower me. Use only if not Empowered.)"
 *   "[Empowered][>] I have +2 [Might] and [Ganking]."
 *
 * Same rule basis as Kinkou Lifeblade; reuses the one helper.
 */
export const BrutalHunter: CardDefinition = {
  entityId: BRUTAL_HUNTER_ENTITY_ID,
  name: "Brutal Hunter",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  requires: ["empower", "empowered", "ganking", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ven-070-166; '[Empower] [3] ... [Empowered][>] I have +2 [Might] and " +
    "[Ganking].' �?827.1/827.1.b/827.1.c.1, 827.2/443.1, 828.1.b, 143.2.c, " +
    "810/144.4.c, 163.2 (Body Power).",
  resolve: () => {},
};

// ─── 7. Back Off (unl-042-219) ─────────────────────────────

export const BACK_OFF_ENTITY_ID = "Back Off::Spell";

/**
 * Back Off �?Spell, 3 Energy (Calm), [Hidden], [Action].
 *   "[Stun] a unit. (It doesn't deal combat damage this turn.)"
 *   "If you played this from your hand, draw 1."
 *
 * 159.2.a (Action), 424.1/423.1.a.1 (Stun; re-Stun is a no-op), 431 (draw),
 * 811.1.a (Hidden). Batch L: the "from your hand" condition is false for a play from facedown (ChainItem.fromFacedown); it was once the only
 * play path this slice supports for a Spell (there is no Spell play-from-
 * facedown yet), so the draw is unconditional in practice. Batch L: Hidden SPELL mode implemented.
 */
export const BackOff: CardDefinition = {
  entityId: BACK_OFF_ENTITY_ID,
  name: "Back Off",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 3, powerAmount: 0, powerDomain: "Calm" },
  targets: [anyBoardUnit],
  requires: ["hidden", "targeting", "stun", "draw"],
  supportNotes: [],
  ruleBasis:
    "unl-042-219; '[Hidden] [Action] [Stun] a unit. If you played this from " +
    "your hand, draw 1.' �?159.2.a, 424.1/423.1.a.1, 431, 811.1.a. " +
    "core-20261009: Hidden Spell facedown mode implemented (107.3.a-d, 811.1.b-c, 811.6, 422.4; hidden.ts allow-list).",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
    if (unit !== undefined) {
      const newly = stunUnit(ctx.state, unit.instanceId, appliedByItem(ctx.item));
      ctx.log(
        `Back Off: ${newly ? "stunned" : "re-stunned (no-op)"} ${unit.instanceId} (424.1)`,
      );
    } else {
      ctx.log("Back Off: target mistargeted �?Stun ignored (359.3.e.5)");
    }
    // 811.1.c.3 / 811.1.b: "If you played this from your hand" is false for a play from the
    // Facedown Zone (ChainItem.fromFacedown), so no card is drawn then.
    if (ctx.item.fromFacedown === true) {
      ctx.log("Back Off: played from facedown, not from hand - no draw (811.1.c.3)");
    } else {
      drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
      ctx.log(`Back Off: played from hand - player ${ctx.item.controllerId} draws 1 (431)`);
    }
  },
};

// ─── 8. Wages of Pain (sfd-070-221) ────────────────────────

export const WAGES_OF_PAIN_ENTITY_ID = "Wages of Pain::Spell";
export const WAGES_OF_PAIN_DAMAGE = 3;

/**
 * Wages of Pain �?Spell, 3 Energy (Mind), [Hidden], [Action].
 *   "Deal 3 to a unit at a battlefield. Play a Gold gear token exhausted."
 *
 * 159.2.a (Action), 355.9/355.9.a.1 ("a unit at a battlefield"; facedown cards
 * are not Units), 417.6.b (damage attribution), 187.5/440.2 (Gold gear token,
 * exhausted entry). Batch L: Hidden SPELL mode implemented.
 */
export const WagesOfPain: CardDefinition = {
  entityId: WAGES_OF_PAIN_ENTITY_ID,
  name: "Wages of Pain",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 3, powerAmount: 0, powerDomain: "Mind" },
  targets: [unitAtBattlefield],
  requires: ["hidden", "targeting", "damage", "token-create"],
  supportNotes: [],
  ruleBasis:
    "sfd-070-221; '[Hidden] [Action] Deal 3 to a unit at a battlefield. Play a " +
    "Gold gear token exhausted.' �?159.2.a, 355.9/355.9.a.1, 417.6.b, " +
    "187.5/440.2, 811.1.a. core-20261009: Hidden Spell facedown mode implemented (107.3.a-d, 811.1.b-c, 811.6, 422.4; hidden.ts allow-list).",
  resolve: (ctx: ResolveContext) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
    if (unit !== undefined && unit.zone === "battlefield") {
      const dealt = dealDamage(ctx.state, {
        sourceObjectId: ctx.item.instanceId,
        sourceType: "spell",
        responsiblePlayerId: ctx.item.controllerId,
        targetUnitId: unit.instanceId,
        baseAmount: WAGES_OF_PAIN_DAMAGE,
        damageProperties: {},
        originatingEffectId: ctx.item.chainItemId,
      });
      ctx.log(
        `Wages of Pain: dealt ${dealt.finalAmount} to ${unit.instanceId} at a battlefield (417.6.b)`,
      );
    } else {
      ctx.log(
        "Wages of Pain: target mistargeted �?damage ignored (359.3.e.5)",
      );
    }
    const token = playGearToken(ctx.state, {
      tokenEntityId: "Gold::Gear",
      controllerId: ctx.item.controllerId,
      location: "base",
    });
    ctx.log(
      `Wages of Pain: created ${token.instanceId} (Gold gear token, exhausted; 187.5/440.2)`,
    );
  },
};

// ─── 9. Sacrifice (unl-173-219) ────────────────────────────

export const SACRIFICE_ENTITY_ID = "Sacrifice::Spell";

/**
 * Sacrifice �?Spell, 1 Energy (Order), [Reaction].
 *   "As an additional cost to play this, kill a friendly [Mighty] unit."
 *   "Draw 2 and channel 1 rune exhausted."
 *
 * 159.2.b (Reaction), 131.2/356.1 (additional cost before finalization),
 * 422.3 (a required cost is offered only when completable), 143.2.c /
 * `mighty.ts::isMighty` (live 5+ Might filter), 428.2/429.2 (Kill through the
 * death pipeline), 431 (draw), 431.2 (channel exhausted).
 */
export const Sacrifice: CardDefinition = {
  entityId: SACRIFICE_ENTITY_ID,
  name: "Sacrifice",
  cardType: "Spell",
  timing: ["reaction"],
  cost: {
    energy: 1,
    powerAmount: 0,
    powerDomain: "Order",
    additionalCost: { kind: "kill-unit", optional: false, filter: "mighty" },
  },
  targets: [],
  requires: ["additional-cost", "reaction", "draw", "channel-rune"],
  supportNotes: [],
  ruleBasis:
    "unl-173-219; '[Reaction] As an additional cost to play this, kill a " +
    "friendly [Mighty] unit. Draw 2 and channel 1 rune exhausted.' �?159.2.b, " +
    "131.2/356.1, 422.3, 143.2.c (Mighty = 5+ effective Might), " +
    "428.2/429.2, 431, 431.2.",
  resolve: (ctx: ResolveContext) => {
    drawCards(ctx.state, ctx.item.controllerId, 2, ctx.rng);
    const channeled = channelRunes(ctx.state, ctx.item.controllerId, 1, {
      arriveExhausted: true,
    });
    ctx.log(
      `Sacrifice: player ${ctx.item.controllerId} draws 2 and channels ${channeled.length} rune(s) exhausted (431/431.2)`,
    );
  },
};

// ─── 10. Legion Quartermaster (sfd-044-221) ───────────────

export const LEGION_QUARTERMASTER_ENTITY_ID = "Legion Quartermaster::Unit";

/**
 * Legion Quartermaster �?Unit, 3 Energy (Calm), Might 4.
 *   "As an additional cost to play me, return a friendly gear to its owner's
 *    hand."
 *
 * 131.2/356.1 (additional cost before finalization), 422.3 (required cost
 * offered only when a friendly Board Gear exists), 107.6.f/056.2 (owner-routed
 * hand move), 435.1/436.4.b (an Attached Gear Detaches first).
 */
export const LegionQuartermaster: CardDefinition = {
  entityId: LEGION_QUARTERMASTER_ENTITY_ID,
  name: "Legion Quartermaster",
  cardType: "Unit",
  cost: {
    energy: 3,
    powerAmount: 0,
    powerDomain: "Calm",
    additionalCost: { kind: "return-gear", optional: false },
  },
  targets: [],
  requires: ["additional-cost", "return-to-hand"],
  supportNotes: [],
  ruleBasis:
    "sfd-044-221; 'As an additional cost to play me, return a friendly gear to " +
    "its owner's hand.' �?131.2/356.1, 422.3, 107.6.f/056.2, " +
    "435.1/436.4.b (Detach).",
  resolve: () => {},
};

// ─── Batch 31 list / registration ──────────────────────────

export const R85_BATCH31_GLOBAL_DEFINITIONS: readonly CardDefinition[] = [
  GroveOfTheGodWillowCanonical,
  GrimApothecary,
  ConsultThePast,
  FightOrFlight,
  KinkouLifeblade,
  BrutalHunter,
  BackOff,
  WagesOfPain,
  Sacrifice,
  LegionQuartermaster,
];

/** Idempotent global registration (definitions + Empower abilities). */
export function registerR85Batch31All(): void {
  for (const def of R85_BATCH31_GLOBAL_DEFINITIONS) {
    if (hasCardDefinition(def.entityId)) continue;
    if (def.cardType === "Battlefield") registerBattlefieldCard(def);
    else registerCard(def);
  }
  if (activatedAbilitiesOf(KINKOU_LIFEBLADE_ENTITY_ID).length === 0) {
    registerActivatedAbilities(KINKOU_LIFEBLADE_ENTITY_ID, [
      empoweredClauseAbility(
        KINKOU_LIFEBLADE_ENTITY_ID,
        KINKOU_LIFEBLADE_EMPOWER_ENERGY,
        KINKOU_LIFEBLADE_EMPOWERED_MIGHT,
      ),
    ]);
  }
  if (activatedAbilitiesOf(BRUTAL_HUNTER_ENTITY_ID).length === 0) {
    registerActivatedAbilities(BRUTAL_HUNTER_ENTITY_ID, [
      empoweredClauseAbility(
        BRUTAL_HUNTER_ENTITY_ID,
        BRUTAL_HUNTER_EMPOWER_ENERGY,
        BRUTAL_HUNTER_EMPOWERED_MIGHT,
      ),
    ]);
  }
}
