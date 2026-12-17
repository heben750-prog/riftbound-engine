/**
 * R82 — `SLOT=units` (8 REAL Unit rules entities).
 *
 * Selection evidence (pinned 2026-09-09 snapshot, read through
 *  - every entityId / printed cost / Might / domain / rule text below was READ
 *    from the pool, never invented;
 *  - each entity was NOT registered before this batch (it is absent from
 *    `packages/core/src/*.ts` as a `CardDefinition`);
 *  - every `requires` tag is present in `mechanics.ts::IMPLEMENTED_MECHANICS`;
 *  - none prints [Ambush] / [Reaction] / [Hidden] / [Banish], and none needs a
 *    Chain-transmitted `X`.
 *
 * Batch family: **"When you play me / move / die / conquer / hold, apply ONE
 * effect to ONE chosen object"** — the trigger frame is `triggers.ts`, and the
 * effect is one of the existing primitives (`stun.ts::stunUnit`,
 * `buffs.ts::buffUnit`, `effects.ts::modifyMight`,
 * `effects.ts::moveCardToZone`, `burnout.ts::drawWithBurnOut`,
 * `resources.ts::channelRunes`, `tokens.ts::createGearToken`). No engine file
 * is touched; no parallel event system is introduced.
 *
 * Rule references (Core Rules 2026-10-09):
 *  - 383.1 / 383.2.c        "When" + game event = Triggered Ability; the
 *                           Condition is checked after the event is processed.
 *  - 383.4.a / 383.4.a.2    "When you play me" — the `played` Play Effect.
 *  - 383.1 (moved event)    "When I move to a battlefield" — `movedToBattlefield`.
 *  - 383.1 / 428            "[Deathknell]" — the `died` event of the single
 *                           death exit (effects.ts::killBoardCard).
 *  - 471.1 / 473.2.a        "When I conquer" — the Conquer Score event.
 *  - 403.2 / 403.4          a trigger's choices are TARGETS chosen during
 *                           finalization; not enough legal options removes the
 *                           ability from the Chain instead of guessing.
 *  - 355.9.b                "another" excludes the source object.
 *  - 424.1                  Stun (binary status; no combat damage this turn).
 *  - 143.2.c / 317.2.c      a Might modifier / its "this turn" expiry.
 *  - 404.1 / 107.6.f        "return … to its owner's hand" zone move routing.
 *  - 431.1 / 431.2.a        channel N runes; "exhausted" = they ENTER exhausted.
 *  - 440.1 / 440.2 / 187.5  creating a Gold Gear token, at the named zone,
 *                           exhausted entry.
 *  - 431                      Burn Out on draw.
 *
 * Registration entry: `registerR82Units()`. This module deliberately does NOT
 * register on import — the integrator decides where the call belongs (R78–R81
 * precedent) and the behaviour tests call it explicitly.
 */
import type {
  CardDefinition,
  ResolveContext,
  TriggerTargetSpec,
} from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { CardInstance, GameState } from "./types.js";
import { findUnit, modifyMight, moveCardToZone, effectiveMight } from "./effects.js";
import { findBoardCard } from "./gear.js";
import { buffUnit } from "./buffs.js";
import { stunUnit } from "./stun.js";
import { drawWithBurnOut } from "./burnout.js";
import { channelRunes } from "./resources.js";
import { playGearToken, playToken } from "./actions.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared target predicates ───────────────────────────────

/** A Board Unit (Base or Battlefield), never a facedown card (811.1.c.1). */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (!unit) return undefined;
  if (!isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/** 355.9: "a unit" — either controller's Board Unit. */
const anyBoardUnit: TriggerTargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

/** 355.9.a: "a friendly unit" — the trigger controller's Board Unit. */
const friendlyBoardUnit = {
  description: "another friendly unit",
  countMin: 1,
  countMax: 1,
  // 355.9.b: "another" excludes the source (the engine never offers it).
  excludeSource: true,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
} satisfies TriggerTargetSpec;

/** 108.2: "a gear in your trash" — the trigger controller's own Trash. */
const ownTrashGear: TriggerTargetSpec = {
  description: "a gear in your trash",
  countMin: 1,
  countMax: 1,
  sourceZones: ["trash"],
  cardTypes: ["Gear"],
  isValid: (state, instanceId, _chosen, controllerId) => {
    const card = state.players[controllerId].trash.find(
      (c) => c.instanceId === instanceId,
    );
    return card !== undefined && card.cardType === "Gear";
  },
};

/** Read a finalized trigger target and log the 359.3.e.5 no-op otherwise. */
function finalizedTarget(ctx: ResolveContext, label: string): CardInstance | undefined {
  const targetId = ctx.item.targetInstanceIds[0];
  if (targetId === undefined) {
    ctx.log(`${label}: trigger resolved with no target — instructions ignored (403.4)`);
    return undefined;
  }
  return findBoardCard(ctx.state, targetId);
}

// ─── 1. Solari Shieldbearer ────────────────────────────────

/** Solari Shieldbearer — ogn-051-298 (Origins #051, Common, Calm). Unit. */
export const SOLARI_SHIELDBEARER_ENTITY_ID = "Solari Shieldbearer::Unit";

/**
 * Printed: 3 Energy, no Power, 2 Might (Calm).
 * "When you play me, stun a unit. (It doesn't deal combat damage this turn.)"
 *
 * 383.4.a/383.4.a.2: a "when you play me" Play Effect. The chosen Unit is a
 * target (403.2), so the ability stays Pending until its controller finalizes
 * it; the effect is the single Stun primitive (424.1, idempotent at 423.1.a.1).
 */
export const SolariShieldbearer: CardDefinition = {
  entityId: SOLARI_SHIELDBEARER_ENTITY_ID,
  name: "Solari Shieldbearer",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "stun", "targeting"],
  supportNotes: [],
  ruleBasis:
    "ogn-051-298; 'When you play me, stun a unit. (It doesn't deal combat " +
    "damage this turn.)' — rules 383.4.a/383.4.a.2 (Play Effect), 403.2 " +
    "(target), 424.1/424.1.a (Stun status).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [anyBoardUnit],
      ruleBasis:
        "383.4.a / 383.4.a.2 / 403.2 / 424.1 — 'When you play me, stun a unit.'",
      resolve: (ctx) => {
        const target = finalizedTarget(ctx, "Solari Shieldbearer");
        if (!target) return;
        if (!isUnitInstance(target)) {
          ctx.log("Solari Shieldbearer: target is not a Unit — ignored (055)");
          return;
        }
        const changed = stunUnit(ctx.state, target.instanceId, appliedByItem(ctx.item));
        ctx.log(
          changed
            ? `Solari Shieldbearer: stunned ${target.instanceId} (424.1)`
            : `Solari Shieldbearer: ${target.instanceId} was already Stunned — no-op (423.1.a.1)`,
        );
      },
    },
  ],
};

// ─── 2. Pit Rookie ─────────────────────────────────────────

/** Pit Rookie — ogn-136-298 (Origins #136, Common, Body). Unit. */
export const PIT_ROOKIE_ENTITY_ID = "Pit Rookie::Unit";

/**
 * Printed: 2 Energy, no Power, 2 Might (Body).
 * "When you play me, buff another friendly unit. (If it doesn't have a buff,
 *  it gets a +1 [M] buff.)"
 *
 * The single [Buff] primitive is `buffs.ts::buffUnit` (143.2.c: a +1 Might
 * buff, non-stacking — a Unit that already has a buff gains nothing).
 */
export const PitRookie: CardDefinition = {
  entityId: PIT_ROOKIE_ENTITY_ID,
  name: "Pit Rookie",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "buff", "targeting"],
  supportNotes: [],
  ruleBasis:
    "ogn-136-298; 'When you play me, buff another friendly unit.' — rules " +
    "383.4.a/383.4.a.2 (Play Effect), 403.2 (target), 355.9.b ('another' " +
    "excludes the source), 143.2.c ([Buff] = +1 [M] while on the Board, no " +
    "stacking when a buff is already present).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [friendlyBoardUnit],
      ruleBasis:
        "383.4.a / 383.4.a.2 / 355.9.b / 143.2.c — 'When you play me, buff " +
        "another friendly unit.'",
      resolve: (ctx) => {
        const target = finalizedTarget(ctx, "Pit Rookie");
        if (!target) return;
        const gained = buffUnit(ctx.state, target.instanceId, appliedByItem(ctx.item));
        ctx.log(
          gained
            ? `Pit Rookie: buffed ${target.instanceId} (143.2.c)`
            : `Pit Rookie: ${target.instanceId} already had a buff — no stacking (143.2.c)`,
        );
      },
    },
  ],
};

// ─── 3. Eminent Benefactor ─────────────────────────────────

/** Eminent Benefactor — sfd-152-221 (Spiritforged #152, Uncommon, Order). Unit. */
export const EMINENT_BENEFACTOR_ENTITY_ID = "Eminent Benefactor::Unit";

/**
 * Printed: 6 Energy, no Power, 5 Might (Order).
 * "When I hold, play two Gold gear tokens exhausted."
 *
 * 471.2 / 473.2.b / 383.4.d: "When I hold" is the Hold Score event produced by
 * `scoring.ts::applyHold` for the Battlefield the source is present at. The
 * effect creates TWO Gold Gear tokens (187.5) through the one Gear-token
 * primitive `tokens.ts::createGearToken`: 440.2 places each in the controller's
 * Base, 440.4 makes the creating player the owner, and the printed // RULE-DELETED-IN-1.5: 待语义复核
 * "exhausted" is the entry state.
 */
export const EminentBenefactor: CardDefinition = {
  entityId: EMINENT_BENEFACTOR_ENTITY_ID,
  name: "Eminent Benefactor",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "sfd-152-221; 'When I hold, play two Gold gear tokens exhausted.' — rules " +
    "471.2/473.2.b/383.4.d (Hold Score event), 440.1/440.2 (creating tokens in " +
    "the named zone), 440.4 (owner = creating player), 187.5 (Gold Gear token, " +
    "exhausted entry), 184.1/148.1.a.1 (Gear enter the Base).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      ruleBasis:
        "471.2 / 473.2.b / 440.1 / 440.2 / 187.5 — 'When I hold, play two Gold " +
        "gear tokens exhausted.'",
      resolve: (ctx) => {
        for (let i = 0; i < 2; i++) {
          const token = playToken(ctx.state, {
            specId: "Gold::exhausted",
            controllerId: ctx.item.controllerId,
            location: "base",
          });
          ctx.log(
            `Eminent Benefactor: hold — created Gold gear token ${token.instanceId} ` +
              `in controller ${token.controllerId}'s Base (440.2, exhausted 187.5)`,
          );
        }
      },
    },
  ],
};

// ─── 4. Ribbon Dancer ──────────────────────────────────────

/** Ribbon Dancer — sfd-038-221 (Spiritforged #038, Uncommon, Calm). Unit. */
export const RIBBON_DANCER_ENTITY_ID = "Ribbon Dancer::Unit";

/**
 * Printed: 3 Energy, no Power, 3 Might (Calm).
 * "When I move to a battlefield, give another friendly unit +1 [M] this turn."
 *
 * The trigger is the completed-Move event (383.1, emitted for a Standard Move
 * and for an effect Move); `movedToBattlefield` narrows it to a move whose
 * destination is a Battlefield. 143.2.c: the +1 is a Might modifier; 317.2.c:
 * "this turn" expires in the Ending Phase.
 */
export const RibbonDancer: CardDefinition = {
  entityId: RIBBON_DANCER_ENTITY_ID,
  name: "Ribbon Dancer",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["move", "triggered-ability", "temporary-modifier", "targeting", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "sfd-038-221; 'When I move to a battlefield, give another friendly unit +1 " +
    "[M] this turn.' — rules 383.1 (When I move), 144.4.a (Base -> " +
    "Battlefield Standard Move), 355.9.b ('another'), 403.2 (target), 143.2.c " +
    "(Might modifier), 317.2.c ('this turn' expires in the Ending Phase).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "movedToBattlefield",
      targets: [friendlyBoardUnit],
      ruleBasis:
        "383.1 / 144.4.a / 355.9.b / 143.2.c / 317.2.c — 'When I move to a " +
        "battlefield, give another friendly unit +1 [M] this turn.'",
      // core-20261009: 355.9.b / 143.2.c / 317.2.c — the same other-friendly
      // group governs finalization and the shared effect interpreter.
      effects: [{ op: "modifyMight", target: friendlyBoardUnit, amount: 1, duration: "untilEndOfTurn" }],
    },
  ],
};

// ─── 5. Kinkou Initiate ────────────────────────────────────

/** Kinkou Initiate — unl-097-219 (Unleashed #097, Common, Body). Unit. */
export const KINKOU_INITIATE_ENTITY_ID = "Kinkou Initiate::Unit";

/**
 * Printed: 3 Energy, no Power, 3 Might (Body).
 * "When you play me, draw 1 if your other units have total Might 5 or more."
 *
 * 383.2.a.1: the "if …" follows the Effect, so it is part of the EFFECT and is
 * evaluated at RESOLUTION (the Loose Cannon model): the ability always
 * triggers; the draw happens only when the sum of the controller's OTHER
 * Board Units' current Might (effectiveMight, 143.2.c) is 5 or more. 355.9.b:
 * "other" excludes the source itself.
 */
export const KinkouInitiate: CardDefinition = {
  entityId: KINKOU_INITIATE_ENTITY_ID,
  name: "Kinkou Initiate",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "draw", "burnout", "for-each"],
  supportNotes: [],
  ruleBasis:
    "unl-097-219; 'When you play me, draw 1 if your other units have total " +
    "Might 5 or more.' — rules 383.4.a/383.4.a.2 (Play Effect), 383.2.a.1 (a " +
    "conditional statement after the Effect belongs to the Effect), 355.9.b " +
    "('other'), 143.2.c (current Might), 431 (Burn Out applies to the draw).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "383.4.a / 383.2.a.1 / 355.9.b / 431 — 'When you play me, draw 1 if " +
        "your other units have total Might 5 or more.'",
      resolve: (ctx) => {
        const sourceId = ctx.item.instanceId;
        const controllerId = ctx.item.controllerId;
        const others: CardInstance[] = [];
        for (const unit of ctx.state.players[controllerId].base) {
          if (isUnitInstance(unit) && !unit.hidden) others.push(unit);
        }
        for (const battlefield of ctx.state.battlefields) {
          for (const unit of battlefield.units) {
            if (!isUnitInstance(unit) || unit.hidden) continue;
            if (unit.controllerId === controllerId) others.push(unit);
          }
        }
        const total = others
          .filter((unit) => unit.instanceId !== sourceId)
          .reduce((sum, unit) => sum + effectiveMight(ctx.state, unit), 0);
        if (total < 5) {
          ctx.log(
            `Kinkou Initiate: other units total Might ${total} < 5 — no draw (383.2.a.1/055)`,
          );
          return;
        }
        drawWithBurnOut(ctx.state, controllerId, 1, ctx.rng);
        ctx.log(
          `Kinkou Initiate: other units total Might ${total} >= 5 — controller ${controllerId} draws 1 (431)`,
        );
      },
    },
  ],
};

// ─── 6. Aspiring Engineer ──────────────────────────────────

/** Aspiring Engineer — sfd-061-221 (Spiritforged #061, Common, Mind). Unit. */
export const ASPIRING_ENGINEER_ENTITY_ID = "Aspiring Engineer::Unit";

/**
 * Printed: 3 Energy, 1 Mind Power, 3 Might.
 * "When you play me, return a gear from your trash to your hand."
 *
 * The Gear is a target chosen from the CONTROLLER's Trash (108.2; trigger
 * targeting supports the single-group trash pool). The move is the one zone-move
 * primitive `effects.ts::moveCardToZone(state, card, "hand")` — owner routing
 * 107.6.f/056.2 and the 124.1/124.2 new-object reset are that primitive's job.
 */
export const AspiringEngineer: CardDefinition = {
  entityId: ASPIRING_ENGINEER_ENTITY_ID,
  name: "Aspiring Engineer",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "targeting", "return-to-hand", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "sfd-061-221; 'When you play me, return a gear from your trash to your " +
    "hand.' — rules 383.4.a/383.4.a.2 (Play Effect), 403.2 (target from the " +
    "trash), 108.2 (your trash), 107.6.f/056.2 (owner routing), 124.1/124.2 " +
    "(a card leaving the trash becomes a new object).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [ownTrashGear],
      ruleBasis:
        "383.4.a / 403.2 / 108.2 / 107.6.f — 'When you play me, return a gear " +
        "from your trash to your hand.'",
      resolve: (ctx) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const card =
          targetId === undefined
            ? undefined
            : ctx.state.players[ctx.item.controllerId].trash.find(
                (c) => c.instanceId === targetId,
              );
        if (!card) {
          ctx.log(
            "Aspiring Engineer: chosen gear is no longer in the trash — instructions ignored (359.3.e.5)",
          );
          return;
        }
        moveCardToZone(ctx.state, card, "hand");
        ctx.log(
          `Aspiring Engineer: returned ${card.instanceId} from trash to its owner's hand (107.6.f)`,
        );
      },
    },
  ],
};

// ─── 7. Soaring Scout ──────────────────────────────────────

/** Soaring Scout — ogn-216-298 (Origins #216, Common, Order). Unit. */
export const SOARING_SCOUT_ENTITY_ID = "Soaring Scout::Unit";

/**
 * Printed: 2 Energy, no Power, 1 Might (Order).
 * "[Deathknell] — Channel 1 rune exhausted. (When I die, get the effect.)"
 *
 * 383.1/428: the Condition is the source permanent moving from the Board to
 * Trash, produced by the one death exit (`effects.ts::killBoardCard`) and
 * drained as a `died` event; the controller comes from the death snapshot
 * (383.3.a). The effect is `resources.ts::channelRunes(..., {arriveExhausted:
 * true})` — 431.2.a: the runes ENTER exhausted instead of ready.
 */
export const SoaringScout: CardDefinition = {
  entityId: SOARING_SCOUT_ENTITY_ID,
  name: "Soaring Scout",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["deathknell", "triggered-ability", "channel-rune"],
  supportNotes: [],
  ruleBasis:
    "ogn-216-298; [Deathknell] — 'Channel 1 rune exhausted. (When I die, get " +
    "the effect.)' — rules 383.1/383.2.c (the Condition is evaluated after the " +
    "death was processed), 383.3.a (controller at death), 428 (death exit), " +
    "402/407.2 (choice-free trigger finalized onto the Chain), 431.1/431.2.a " +
    "(channel N runes; they enter exhausted).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "died",
      // M2 (O5) — printed [Deathknell] keyword: the shape the extra-trigger multiplier reads.
      keyword: "deathknell",
      ruleBasis:
        "382-383 [Deathknell] / 431.1 / 431.2.a — 'When I die, channel 1 rune " +
        "exhausted.'",
      resolve: (ctx) => {
        const channeled = channelRunes(ctx.state, ctx.item.controllerId, 1, {
          arriveExhausted: true,
        });
        ctx.log(
          `Soaring Scout: Deathknell — controller ${ctx.item.controllerId} channeled ` +
            `${channeled.length} rune(s) exhausted (431.2.a)`,
        );
      },
    },
  ],
};

// ─── 8. Plundering Poro ────────────────────────────────────

/** Plundering Poro — sfd-069-221 (Spiritforged #069, Common, Mind). Unit. */
export const PLUNDERING_PORO_ENTITY_ID = "Plundering Poro::Unit";

/**
 * Printed: 2 Energy, no Power, 2 Might (Mind).
 * "When I conquer, play a Gold gear token exhausted."
 *
 * 471.1 / 473.2.a / 383.4.c: "When I conquer" is the Conquer Score event
 * produced by `scoring.ts::applyConquer`. The effect creates one Gold Gear
 * token (187.5) through `tokens.ts::createGearToken`: 440.2 places it in the
 * controller's Base, 440.4 makes the creating player the owner, and the printed // RULE-DELETED-IN-1.5: 待语义复核
 * "exhausted" is the token's entry state.
 */
export const PlunderingPoro: CardDefinition = {
  entityId: PLUNDERING_PORO_ENTITY_ID,
  name: "Plundering Poro",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "sfd-069-221; 'When I conquer, play a Gold gear token exhausted.' — rules " +
    "471.1/473.2.a/383.4.c (Conquer Score event), 440.1/440.2 (creating a " +
    "token in the named zone), 440.4 (owner = creating player), 187.5 (Gold " +
    "Gear token, exhausted entry), 184.1/148.1.a.1 (Gear enter the Base).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      ruleBasis:
        "471.1 / 473.2.a / 440.1 / 440.2 / 187.5 — 'When I conquer, play a Gold " +
        "gear token exhausted.'",
      resolve: (ctx) => {
        const token = playGearToken(ctx.state, {
          tokenEntityId: "Gold::Gear",
          controllerId: ctx.item.controllerId,
          location: "base",
        });
        ctx.log(
          `Plundering Poro: conquer — created Gold gear token ${token.instanceId} ` +
            `in controller ${token.controllerId}'s Base (440.2, exhausted 187.5)`,
        );
      },
    },
  ],
};

// ─── Registration entry ────────────────────────────────────


export const R82_UNIT_ENTITY_IDS = Object.freeze([
  SOLARI_SHIELDBEARER_ENTITY_ID,
  PIT_ROOKIE_ENTITY_ID,
  EMINENT_BENEFACTOR_ENTITY_ID,
  RIBBON_DANCER_ENTITY_ID,
  KINKOU_INITIATE_ENTITY_ID,
  ASPIRING_ENGINEER_ENTITY_ID,
  SOARING_SCOUT_ENTITY_ID,
  PLUNDERING_PORO_ENTITY_ID,
]);

const R82_UNITS: readonly CardDefinition[] = Object.freeze([
  SolariShieldbearer,
  PitRookie,
  EminentBenefactor,
  RibbonDancer,
  KinkouInitiate,
  AspiringEngineer,
  SoaringScout,
  PlunderingPoro,
]);

/**
 * Idempotent registration. The integrator (index.ts owner) calls this once;
 * this module never registers on import.
 */
export function registerR82Units(): void {
  for (const definition of R82_UNITS) {
    if (!hasCardDefinition(definition.entityId)) registerCard(definition);
  }
}
