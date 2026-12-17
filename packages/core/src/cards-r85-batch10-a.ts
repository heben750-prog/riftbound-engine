/**
 *
 * This module is PURE: it registers nothing. The six definitions are appended
 * to the RAD domain list in `cards-rad.ts`, so they enter the engine only
 * through `registerRadCardDefinitions()` (RAD opt-in) and never move the
 * global `allCardDefinitions()` census.
 *
 * sidecar), never from a summary. Where the pinned text is richer than the
 * batch brief (e.g. the "you may" / "here" wording), the card face wins.
 *
 *  1. Mournful Spirit  rad-126-167  Unit 4/1 Order
 *     "[Deathknell][>] You may kill a unit or gear here."
 *  2. Hunting Dog      rad-119-167  Unit 3/3 Order
 *     "[Deathknell][>] Play a 1 [M] Bird unit token with [Deflect] to your base."
 *  3. Strigian Oracle  rad-053-167  Unit 2/2 Mind
 *     "When I become exhausted, [Predict]."
 *  4. Elnuk Herd       rad-081-167  Unit 6/5 Fury
 *     "[Hidden] When you play me, give a friendly unit +3 [M] this turn,
 *      then recycle me if I was played from face down."
 *  5. Suave Negotiator rad-099-167  Unit 3/3 Chaos
 *     "When you play me, choose an opponent. You and that player each draw 1."
 *  6. For Demacia!     rad-117-167  Spell 3 Order
 *     "[Reaction] Choose a battlefield. Give friendly units there [Shield 2]
 *      this turn."
 */
import { isBattlefieldIndex } from "./battlefield-slot.js";
import type {
  CardDefinition,
  DeathLocation,
  ResolveContext,
  TriggerTargetSpec,
} from "./carddefs.js";
import { deathknellAbility } from "./cards-deathknell.js";
import { drawCards, findUnit, grantShield, killBoardCard, modifyMight } from "./effects.js";
import { findBoardCard, killGear } from "./gear.js";
import { resolveBoardSourceUnit } from "./board-target.js";
import { placeCardOnDeck } from "./deck-manipulation.js";
import { playCreatedUnitToken } from "./actions.js";
import { chooseAnOpponent, parsePlayerTarget } from "./target-selection.js";
import { resolveTriggeredPredict } from "./triggered-predict.js";
import { BECAME_EXHAUSTED_TRIGGER_WHEN } from "./triggers.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared helpers ─────────────────────────────────────────

/**
 * 435.4: an attached Gear's location is its bearer's location; an unattached
 * Gear is in its controller's Base. A Unit is in Base or at a Battlefield.
 *
 * Mournful Spirit's "here" is resolved from the DEATH SNAPSHOT, so this helper
 * must be a pure read of the current board at the moment the target is chosen.
 */
function locationOfBoardCard(
  state: Parameters<typeof findBoardCard>[0],
  card: NonNullable<ReturnType<typeof findBoardCard>>,
): DeathLocation {
  if (card.cardType === "Gear" && card.attachedToInstanceId !== undefined) {
    const bearer = findUnit(state, card.attachedToInstanceId);
    const bearerBf = bearer?.battlefieldIndex;
    if (bearer?.zone === "battlefield" && bearerBf !== undefined) {
      return { zone: "battlefield", battlefieldIndex: bearerBf };
    }
    return { zone: "base" };
  }
  const bfIndex = card.battlefieldIndex;
  if (card.zone === "battlefield" && bfIndex !== undefined) {
    return { zone: "battlefield", battlefieldIndex: bfIndex };
  }
  return { zone: "base" };
}

function sameLocation(a: DeathLocation, b: DeathLocation): boolean {
  if (a.zone !== b.zone) return false;
  if (a.zone === "base") return true;
  return a.battlefieldIndex === b.battlefieldIndex;
}

// ─── 1. Mournful Spirit (rad-126-167) ───────────────────────

export const MOURNFUL_SPIRIT_ENTITY_ID = "Mournful Spirit::Unit";

/**
 * "You may kill a unit or gear here."
 *
 * The source is already in Trash when a Deathknell is finalized (383.2.c), so
 * the "here" pool is built from the DEATH SNAPSHOT via `targetsAtDeath`
 * (355.10.a / 435.4), not from the dead source. "you may" is `optional`
 * (403.1) and the single choice is a legal target group (403.2):
 *  - Unit or Gear (355.7 / 355.9.a);
 *  - present at the Base / Battlefield where Mournful Spirit died;
 *  - an attached Gear is located with its bearer (435.4).
 * Resolution uses the one kill exit for each type: `killBoardCard` (428.1) for
 * a Unit, `killGear` (148.1.a.4) for a Gear.
 */
export const MournfulSpirit: CardDefinition = {
  entityId: MOURNFUL_SPIRIT_ENTITY_ID,
  name: "Mournful Spirit",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["deathknell", "triggered-ability", "kill"],
  supportNotes: [],
  ruleBasis:
    "rad-126-167; '[Deathknell][>] You may kill a unit or gear here.' — " +
    "808.1.c/808.1.d (Deathknell), 383.2.c/383.2.c.1 (source in Trash when the " +
    "Condition is evaluated), 403.1 ('you may'), 403.2/355.7/355.9.a (one Unit " +
    "or Gear at the death Location), 355.10.a/435.4 ('here' = the death " +
    "snapshot; an attached Gear is at its bearer's Location), 428.1 " +
    "(kill → owner's Trash), 148.1.a.4 (Gear kill exit).",
  resolve: () => {},
  triggeredAbilities: [
    {
      ...deathknellAbility(() => {}, "rad-126-167 — see the optional ability below."),
      optional: true,
      targetsAtDeath: (location: DeathLocation): TriggerTargetSpec[] => [
        {
          targetKind: "object",
          description: "kill a unit or gear here",
          countMin: 1,
          countMax: 1,
          cardTypes: ["Unit", "Gear"],
          isValid: (state, instanceId) => {
            const card = findBoardCard(state, instanceId);
            if (card === undefined) return false;
            if (card.hidden === true) return false;
            if (card.cardType !== "Unit" && card.cardType !== "Gear") return false;
            return sameLocation(locationOfBoardCard(state, card), location);
          },
        },
      ],
      ruleBasis:
        "rad-126-167 — '[Deathknell][>] You may kill a unit or gear here.' " +
        "(808.1.c, 383.2.c, 403.1, 403.2, 355.9.a, 435.4, 428.1, 148.1.a.4)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const targetId = item.targetInstanceIds[0];
        const card = targetId === undefined ? undefined : findBoardCard(state, targetId);
        if (card === undefined) {
          ctx.log("Mournful Spirit: chosen unit/gear left the board — no kill (359.3.e.5)");
          return;
        }
        if (card.cardType === "Gear") {
          killGear(state, card, "effect-kill");
          ctx.log(`Mournful Spirit: kills Gear ${card.instanceId} (148.1.a.4)`);
          return;
        }
        killBoardCard(state, card, "effect-kill", card.ownerId);
        ctx.log(`Mournful Spirit: kills unit ${card.instanceId} (428.1)`);
      },
    },
  ],
};

// ─── 2. Hunting Dog (rad-119-167) ───────────────────────────

export const HUNTING_DOG_ENTITY_ID = "Hunting Dog::Unit";

/**
 * "[Deathknell][>] Play a 1 [M] Bird unit token with [Deflect] to your base."
 *
 * 187.7 defines the token body (Might 1, Bird tag, Deflect); `createUnitToken`
 * places it in the controller's Base (440.2) with the default exhausted entry
 * (184.1). The token's Deflect is read by the keyword engine (809.1).
 */
export const HuntingDog: CardDefinition = {
  entityId: HUNTING_DOG_ENTITY_ID,
  name: "Hunting Dog",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["deathknell", "triggered-ability", "token-create", "deflect"],
  supportNotes: [],
  ruleBasis:
    "rad-119-167; '[Deathknell][>] Play a 1 [M] Bird unit token with [Deflect] " +
    "to your base.' — 808.1.c/808.1.d (Deathknell), 187.7 (1 Might Bird, Bird " +
    "tag, Deflect), 440.1/440.2 (create directly to the Base), 184.1 (Unit " +
    "tokens enter exhausted unless the effect says otherwise), 809 (Deflect).",
  resolve: () => {},
  triggeredAbilities: [
    deathknellAbility((ctx) => {
      const token = playCreatedUnitToken(ctx.state, {
        tokenEntityId: "Bird::Unit",
        controllerId: ctx.item.controllerId,
        location: "base",
      });
      ctx.log(
        `Hunting Dog: Deathknell — creates ${token.entityId} ${token.instanceId} ` +
          `in p${ctx.item.controllerId} Base (187.7 / 440.2)`,
      );
    }, "rad-119-167 — '[Deathknell][>] Play a 1 [M] Bird unit token with [Deflect] to your base.' (187.7, 440.2, 184.1)"),
  ],
};

// ─── 3. Strigian Oracle (rad-053-167) ─────────────

export const STRIGIAN_ORACLE_ENTITY_ID = "Strigian Oracle::Unit";

export const StrigianOracle: CardDefinition = {
  entityId: STRIGIAN_ORACLE_ENTITY_ID,
  name: "Strigian Oracle",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "predict"],
  supportNotes: [],
  ruleBasis: "core-20261009: rad-053-167 — 'When I become exhausted, [Predict].' (415.1, 416.2, 383.1.b, 437.1)",
  resolve: () => {},
  triggeredAbilities: [{
    when: BECAME_EXHAUSTED_TRIGGER_WHEN,
    ruleBasis: "rad-053-167 — Predict 1 on this unit's ready-to-exhausted transition (416.2, 437.1)",
    resolve: ctx => resolveTriggeredPredict(ctx, "Strigian Oracle", 1),
  }],
};

// ─── 4. Elnuk Herd (rad-081-167) ────────────────────────────

export const ELNUK_HERD_ENTITY_ID = "Elnuk Herd::Unit";

/** Effective rad-081-167: "a friendly unit", including the source (355.9). */
const ELNUK_FRIENDLY_UNIT: TriggerTargetSpec = {
  targetKind: "object",
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    return (
      unit !== undefined &&
      unit.hidden !== true &&
      isUnitInstance(unit) &&
      unit.controllerId === controllerId &&
      unit.zone !== "trash"
    );
  },
};

/**
 * "[Hidden] When you play me, give a friendly unit +3 [M] this turn,
 *  then recycle me if I was played from face down."
 *
 * - `played` is the ordinary 383.4.a.2 Play Effect; "a friendly unit"
 *   is one Unit the controller controls, including the source (355.9).
 * - +3 [M] is an `untilEndOfTurn` Might modifier (143.2.c; expiry 317.2.c).
 * - "played from face down": the `playFromHidden` path (811.1.b/811.1.c.3)
 *   tags the `played` event (`fromFacedown`), the tag travels to the Chain
 *   Item, and only then is the source moved to its owner's Main Deck bottom
 *   (Recycle destination, 417.1). A hand play never carries the tag.
 *
 * [Hidden] itself is a printed keyword read from the CardLookup instance; this
 * definition only owns the play trigger.
 */
export const ElnukHerd: CardDefinition = {
  entityId: ELNUK_HERD_ENTITY_ID,
  name: "Elnuk Herd",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: [
    "hidden",
    "triggered-ability",
    "temporary-modifier",
    "turn-expiration",
    "deck-manipulation",
  ],
  supportNotes: [],
  ruleBasis:
    "core-20261009: rad-081-167; '[Hidden] When you play me, give a friendly unit +3 [M] " +
    "this turn, then recycle me if I was played from face down.' — 811 " +
    "([Hidden], CardLookup keyword), 383.4.a/383.4.a.2 (Play Effect), 355.9 " +
    "(friendly, including self), 143.2.c/317.2.c (+3 [M] this turn), " +
    "811.1.b/811.1.c.3 + play-from-hidden.ts (played from the Facedown Zone), " +
    "417.1 (Recycle destination: owner's Main Deck bottom via placeCardOnDeck).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [ELNUK_FRIENDLY_UNIT],
      snapshotSourceObject: true,
      resolvesIndependentInstructionsOnMistarget: true,
      ruleBasis:
        "core-20261009: rad-081-167 — 'When you play me, give a friendly unit +3 [M] " +
        "this turn, then recycle me if I was played from face down.' " +
        "(383.4.a.2, 355.9, 143.2.c, 317.2.c, 811.1.b, 417.1)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const targetId = item.targetInstanceIds[0];
        const target = targetId === undefined ? undefined : findUnit(state, targetId);
        if (target === undefined || target.controllerId !== item.controllerId) {
          ctx.log("Elnuk Herd: friendly target mistargeted — +3 [M] ignored (359.3.e.5)");
        } else {
          modifyMight(
            state,
            target.instanceId,
            3,
            "untilEndOfTurn",
            ELNUK_HERD_ENTITY_ID,
            item.instanceId,
          );
          ctx.log(`Elnuk Herd: ${target.instanceId} gets +3 [M] this turn (143.2.c)`);
        }

        if (item.triggerPlayedFromFacedown !== true) return;
        const source = resolveBoardSourceUnit(state, item.instanceId, item.triggerSourceObjectKey);
        if (source === undefined) {
          ctx.log("Elnuk Herd: played from face down, but the source already left — no recycle");
          return;
        }
        placeCardOnDeck(state, source.ownerId, source, "bottom");
        ctx.log(
          `Elnuk Herd: played from face down — recycled to p${source.ownerId} Main Deck bottom (417.1)`,
        );
      },
    },
  ],
};

// ─── 5. Suave Negotiator (rad-099-167) ──────────────────────

export const SUAVE_NEGOTIATOR_ENTITY_ID = "Suave Negotiator::Unit";

/**
 * "When you play me, choose an opponent. You and that player each draw 1."
 *
 * The choice is a Player target (355.7), made while playing the ability
 * (403.2); the controller's own id is illegal. Both draws use the shared
 * Burn Out-aware draw entry point (315.4 / 431).
 */
export const SuaveNegotiator: CardDefinition = {
  entityId: SUAVE_NEGOTIATOR_ENTITY_ID,
  name: "Suave Negotiator",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "draw", "burnout"],
  supportNotes: [],
  ruleBasis:
    "rad-099-167; 'When you play me, choose an opponent. You and that player " +
    "each draw 1.' — 383.4.a.2 (Play Effect), 355.7 (player target), 403.2 " +
    "(choice made while playing), 315.4/431 (draw; Burn Out).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [chooseAnOpponent],
      ruleBasis:
        "rad-099-167 — 'When you play me, choose an opponent. You and that " +
        "player each draw 1.' (383.4.a.2, 355.7, 403.2, 315.4, 431)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const chosen = parsePlayerTarget(
          item.targetInstanceIds[0] ?? "",
          state.players.length,
        );
        if (chosen === undefined) {
          throw new Error("Suave Negotiator: no chosen opponent on the chain item (355.7)");
        }
        drawCards(state, item.controllerId, 1, ctx.rng);
        drawCards(state, chosen.playerId, 1, ctx.rng);
        ctx.log(
          `Suave Negotiator: p${item.controllerId} and p${chosen.playerId} each draw 1 (431)`,
        );
      },
    },
  ],
};

// ─── 6. For Demacia! (rad-117-167) ──────────────────────────

export const FOR_DEMACIA_ENTITY_ID = "For Demacia!::Spell";

/**
 * "[Reaction] Choose a battlefield. Give friendly units there [Shield 2] this
 *  turn."
 *
 * The Battlefield is a LOCATION choice (`requiresBattlefieldChoice`,
 * 355.10.d), not a card target; it rides on `ChainItem.battlefieldChoice`.
 * Every friendly Unit at that Battlefield gets one Shield 2 modifier for the
 * turn (814.1.b.2/814.1.b.3, summed per 814.2, expiring 317.2.c).
 */
export const ForDemacia: CardDefinition = {
  entityId: FOR_DEMACIA_ENTITY_ID,
  name: "For Demacia!",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 3, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requiresBattlefieldChoice: true,
  requires: [
    "reaction",
    "battlefield-choice",
    "shield",
    "temporary-modifier",
    "turn-expiration",
  ],
  supportNotes: [],
  ruleBasis:
    "rad-117-167; '[Reaction] Choose a battlefield. Give friendly units there " +
    "[Shield 2] this turn.' — 813.1.b (Reaction timing), 355.10.d (Battlefield " +
    "Location choice; ChainItem.battlefieldChoice), 814.1.b.2/814.1.b.3 " +
    "(Shield 2), 814.2 (multiple Shield sources sum), 317.2.c (this turn), " +
    "355.9.b (friendly = the spell controller's Units).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const chosen = item.battlefieldChoice;
    if (!isBattlefieldIndex(ctx.state, chosen)) {
      ctx.log(
        `For Demacia!: no valid battlefield choice (${String(chosen)}) — no Shield (355.10.d)`,
      );
      return;
    }
    const battlefield = state.battlefields[chosen];
    if (battlefield === undefined) {
      ctx.log("For Demacia!: chosen battlefield does not exist — no Shield (355.10.d)");
      return;
    }
    const friendly = battlefield.units.filter(
      (unit) =>
        unit.controllerId === item.controllerId &&
        isUnitInstance(unit) &&
        unit.hidden !== true,
    );
    for (const unit of friendly) {
      grantShield(
        state,
        unit.instanceId,
        2,
        "untilEndOfTurn",
        FOR_DEMACIA_ENTITY_ID,
        item.instanceId,
      );
      ctx.log(`For Demacia!: ${unit.instanceId} gets Shield 2 this turn (814.1.b.2)`);
    }
    if (friendly.length === 0) {
      ctx.log("For Demacia!: no friendly units at the chosen battlefield — nothing to grant");
    }
  },
};

// ─── A 组 list (consumed by cards-rad.ts) ───────────────────

export const R85_BATCH10_RAD_DEFINITIONS: readonly CardDefinition[] = [
  MournfulSpirit,
  HuntingDog,
  StrigianOracle,
  ElnukHerd,
  SuaveNegotiator,
  ForDemacia,
];
