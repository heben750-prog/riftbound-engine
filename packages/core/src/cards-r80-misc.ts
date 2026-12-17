/**
 * R80 SLOT=`misc` — real cards that need NO new engine capability: every
 * mechanism they print is already COMPLETE in `mechanics.ts`, so this module is
 * definitions + registration only (no engine file is touched).
 *
 * (sourceVersion 20260909). Each constant below quotes the printing id.
 *
 * Consumers registered here (12 candidates, 1 refused):
 *
 *   Baron Nashor Ultimate  unl-238-219  "…Other friendly units have +2 [M]."
 *       Same rules text as the registered `Baron Nashor::Unit`; the static aura
 *       is registered through the SAME `registerPermanentMightAura` seam with
 *       the SAME `otherFriendlyUnits` scope. Both printings declare the same
 *       battlefield entry replacement and targeting immunity.
 *
 *   Ahri, Alluring         pr-066-298  "When I hold, you score 1 point."
 *       (Launch Exclusive promo — identical text to the registered
 *       `Ahri Alluring::Unit`; 473.2.b Hold trigger + 471.1 scoring.) // RULE-DELETED-IN-1.5: 待语义复核
 *
 *   Soulspinner            ven-123-166  "[Ambush]"
 *       Pure printed-keyword Unit. [Ambush] is `ambush.ts` (822.1.b/822.1.d);
 *       the keyword itself arrives through `CardInfo.keywords` /
 *       `ambushScope` from @riftbound/card-data (data-side extraction), which
 *       is the production path for every printed keyword.
 *
 *   Inferna                unl-002-219  "[Ambush] [Assault 2]"
 *       Both keywords are data-driven (`printedAssaultValue` reads
 *       `CardInstance.keywords`, 807.1.b).
 *
 *   Twilight Reveler       ven-020-166  "When I attack, ready another friendly unit."
 *       `attacked` TriggerEvent (383.4.e) + `effects.ts::readyUnit` (416.1).
 *       "another" is the data-layer `excludeSource` restriction (355.9.b).
 *
 *   Vicious Snapjaws       unl-129-219  "When another friendly unit dies, gain 1 XP."
 *       `died` TriggerEvent with a death SNAPSHOT (383.2.c.2 exception) +
 *       `addXpEffect` (824). The Condition checks the event, not the (removed)
 *       board object.
 *
 *   LeBlanc Fragmented     unl-172-219  "[Assault] [Deathknell][>] Draw 1. If it's
 *                                       your Beginning Phase, draw 2 instead."
 *       `died` trigger + `drawCards` (431 Burn Out). The "Beginning Phase"
 *       branch reads `state.phase` at resolution.
 *
 *   Evershade Stalker      unl-123-219  "When you play me, discard 1, then draw 1."
 *   Traveling Merchant     ogn-185-298  "When I move, discard 1, then draw 1."
 *       `played` / `moved` TriggerEvent + the 422 discard PAUSE protocol
 *       (`beginDiscard` + `DiscardPauseSignal`, resumed through
 *       `chooseDiscardCard`) + `drawCards`. 422.4: an empty hand never pauses. // RULE-DELETED-IN-1.5: 待语义复核
 *
 *   Decree of Unity        ven-131-166  "Kill an enemy Chaos unit or gear."
 *       `destroyUnitEffect` / `gear.ts::killGear`; the Domain + control
 *       restrictions are re-checked at resolution (359.3.e.5).
 *
 *   Isolate                ogn-091-298  "Move an enemy unit from a battlefield to
 *                                       its base. Then, if there's an enemy unit
 *                                       alone at that battlefield, draw 1."
 *       `moveUnitByEffect` (355.4, effect Move — NOT a Recall 458.1) + draw.
 *
 *   Dredge Up              unl-119-219  "Draw 1. [Flow] 2 Energy"
 *       Draw + the 829.1.b alternate entry from the owner's Trash; the Flow
 *       cost is registered through `flow.ts::registerFlowCost` (the public
 *       registration seam — flow.ts owns the table).
 *
 *   Detonate               sfd-005-221  "Kill a gear. Its controller draws 2."
 *       `gear.ts::killGear` + draw for the GEAR's controller (not the caster).
 *
 *   Brittle Steel          ven-003-166  "Kill a gear. [Flow] 4 Energy + Fury Rune"
 *       `killGear` + the 829.1.b alternate entry, whose cost is registered
 *       through `flow.ts::registerFlowCost`.
 *
 *   REFUSED (not registered, never approximated)
 *   - Disarming Rake (sfd-032-221) "When you play me, you may kill a gear."
 *     A TRIGGERED ability's target pool is board UNITS only
 *     (`actions.ts::triggerTargetCandidates` -> boardUnitCandidates), so a Gear
 *     target has zero candidates and the Pending ability can never be
 *     finalized. Registering it would create a permanently stuck trigger.
 *   - Vicious Snapjaws (unl-129-219) "When another friendly unit dies, gain 1 XP."
 *     The trigger engine has NO "another unit died" detection: `triggers.ts::
 *     queueDiedTriggers` consults only the DYING card's own definition for a
 *     `died` ability, so a death-trigger living on a SURVIVING permanent is
 *     never even detected. Registering the definition would produce a card
 *     whose printed ability is silently inert — refused.
 *   - Soul Shepherd (unl-077-219) "Your token units have +1 [M]." and
 *     Rumble Scrapper (sfd-089-221) "Your Mechs have +1 [M] (including me)."
 *     `PermanentMightAura` has no target-side filter for "token" or a unit tag:
 *     `scope` is a closed location vocabulary and `targetMustBe` only accepts
 *     "buffed"/"empowered". Registering either would silently buff every
 *     friendly Unit — a fabricated definition, so both stay unimplemented.
 *   - Every printed-[Accelerate] card used to be blocked by a frozen table.
 *     Round 84 E7 made `accelerate.ts::ACCELERATE_COSTS` a registry: new
 *     cards are added through `registerAccelerateCost(entityId, cost)` (the
 *     table stays read-only for everyone else). Same for printed [Shield]:
 *     `shield.ts::registerShieldValue` / `registerGearShieldValue`. Note that
 *     `shieldValue()` still does not read `CardInstance.keywords`, so only
 *     printed/registered Shield sources count.
 *
 * Registration is NEVER performed at import time: the integration owner calls
 * `registerR80Misc()`, so importing this module cannot change the registry for
 * untouched tests.
 */
import type {
  CardDefinition,
  TargetSpec,
  TriggerTargetSpec,
} from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { beginDiscard, DiscardPauseSignal } from "./discard.js";
import { drawCards, findBoardGear, findUnit, moveUnitByEffect, readyUnit, destroyUnitEffect } from "./effects.js";
import { hasFlowCost, registerFlowCost } from "./flow.js";
import { killGear } from "./gear.js";
import { gainPoints } from "./scoring.js";
import { registerPermanentMightAura } from "./permanent-modifier.js";
import type { PermanentMightAura } from "./permanent-modifier.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { declarativeCard } from "./card-effects-spec.js";

// ─── Shared target specs ────────────────────────────────────

/** A Unit on the Board (Base or Battlefield), controlled by `controllerId`. */
function friendlyBoardUnit(
  state: GameState,
  instanceId: string,
  controllerId: PlayerId,
): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (!unit) return undefined;
  if (unit.controllerId !== controllerId) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

/** "another friendly unit" — 355.9.b + 416.1 (a Board Unit only). */
const anotherFriendlyUnit: TriggerTargetSpec = {
  description: "another friendly unit",
  countMin: 1,
  countMax: 1,
  excludeSource: true,
  isValid: (state, instanceId, _chosen, controllerId) =>
    friendlyBoardUnit(state, instanceId, controllerId) !== undefined,
};

/**
 * "an enemy Chaos unit or gear" (Decree of Unity).
 *
 * 355.9.a: both alternatives are Board objects; the controller restriction
 * ("enemy") and the printed Domain restriction are targeting requirements, so
 * they are enforced here AND re-checked at resolution (359.3.e.2/.5).
 */
const enemyChaosUnitOrGear: TargetSpec = {
  description: "an enemy Chaos unit or gear",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    if (unit && unit.controllerId !== controllerId) {
      return unit.domains.includes("Chaos");
    }
    const gear = findBoardGear(state, instanceId);
    if (gear && gear.controllerId !== controllerId) {
      return gear.domains.includes("Chaos");
    }
    return false;
  },
};

/** "a gear" — any Gear on the Board, either player's (355.9.a). */
const anyBoardGear: TargetSpec = {
  description: "a gear",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => findBoardGear(state, instanceId) !== undefined,
};

/** "an enemy unit at a battlefield" (Isolate). */
const enemyUnitAtBattlefield: TargetSpec = {
  description: "an enemy unit at a battlefield",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    if (!unit || unit.controllerId === controllerId) return false;
    return unit.zone === "battlefield" && unit.battlefieldIndex !== undefined;
  },
};

// ─── 1. Baron Nashor Ultimate ──────────────────────────────

/** Baron Nashor Ultimate — unl-238-219 (Unleashed #238, overnumbered). Unit. */
export const BARON_NASHOR_ULTIMATE_ENTITY_ID = "Baron Nashor Ultimate::Unit";
/** Printed "Other friendly units have +2 [M]." */
export const BARON_NASHOR_ULTIMATE_AURA_AMOUNT = 2;

export const BARON_NASHOR_ULTIMATE_AURAS: readonly PermanentMightAura[] = Object.freeze([
  { amount: BARON_NASHOR_ULTIMATE_AURA_AMOUNT, scope: "otherFriendlyUnits" as const },
]);

/**
 * Data (cards-20260909): 10 Energy, 3 Chaos Power, 12 Might, tag "The Void".
 * Printed text: identical to `Baron Nashor::Unit` (unl-147-219): Baron Pit
 * token placement, "I can't be chosen by enemy spells and abilities", and the
 * Board-wide +2 aura.
 */
export const BaronNashorUltimate: CardDefinition = {
  entityId: BARON_NASHOR_ULTIMATE_ENTITY_ID,
  name: "Baron Nashor Ultimate",
  cardType: "Unit",
  cost: { energy: 10, powerAmount: 3, powerDomain: "Chaos" },
  targets: [],
  requires: ["permanent-modifier", "continuous-effect", "targeting-immunity"],
  enterNewBattlefieldIfAbsent: "Baron Pit::Battlefield",
  cannotBeChosenByEnemies: true,
  ruleBasis:
    "unl-238-219; 'Other friendly units have +2 [M].' — 143.2.c (Might " +
    "modifier), 812.1/812.2 (static ability continuously active while the " +
    "permanent is on the Board); no 'here' word, so the affected set is every " +
    "other friendly Unit on the Board and 'other' excludes the source.",
  resolve: () => {},
};

// ─── 1b. Ahri, Alluring (Launch Exclusive printing) ───────

/**
 * Ahri Alluring Launch Exclusive — pr-066-298 (Origins promo). Unit.
 *
 * Printed text is identical to the registered `Ahri Alluring::Unit`
 * (ogn-066-298): "When I hold, you score 1 point." The pool keeps the promo
 * name as its own rules entity, so it needs its own definition — the behaviour
 * is the SAME 473.2.b Hold trigger + 471.1 scoring primitive. // RULE-DELETED-IN-1.5: 待语义复核
 */
export const AHRI_LAUNCH_EXCLUSIVE_ENTITY_ID = "Ahri Alluring Launch Exclusive::Unit";

export const AhriLaunchExclusive: CardDefinition = {
  entityId: AHRI_LAUNCH_EXCLUSIVE_ENTITY_ID,
  name: "Ahri Alluring Launch Exclusive",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "score-modification"],
  supportNotes: [],
  ruleBasis:
    "pr-066-298; 'When I hold, you score 1 point.' — 471.2/473.2.b " +
    "(Hold Score ability at the Battlefield that Scored), 383.4.d.2.a (source " +
    "present), 383.4.d.2.b (triggers for the source's controller), 471.1/" +
    "471.1.a.1 (effect-driven point, no Final Point restriction).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      ruleBasis: "471.2 / 473.2.b — 'When I hold, you score 1 point.'",
      resolve: (ctx) => {
        gainPoints(ctx.state, ctx.item.controllerId, 1);
        ctx.log(
          `Ahri, Alluring (Launch Exclusive): hold — controller scores 1 point (471.1)`, // RULE-DELETED-IN-1.5: 待语义复核
        );
      },
    },
  ],
};

// ─── 2/3. Soulspinner / Inferna ────────────────────────────

// Held back in R80 (the [Ambush] keyword was not yet implemented); the definitions
// now live in cards-completion-r1.ts (Completion Pass lane R1). Old unregistered
// *_DISABLED_NOT_REGISTERED copies removed to avoid a double definition. The
// entity-id constants stay exported: round80-misc.test.ts imports them.

/** Soulspinner — ven-123-166 (Vendetta #123, Common). Unit. */
export const SOULSPINNER_ENTITY_ID = "Soulspinner::Unit";

/** Inferna — unl-002-219 (Unleashed #002, Common). Unit. */
export const INFERNA_ENTITY_ID = "Inferna::Unit";

// ─── 4. Twilight Reveler ───────────────────────────────────

/** Twilight Reveler — ven-020-166 (Vendetta #020, Common). Unit. */
export const TWILIGHT_REVELER_ENTITY_ID = "Twilight Reveler::Unit";

export const TwilightReveler: CardDefinition = {
  entityId: TWILIGHT_REVELER_ENTITY_ID,
  name: "Twilight Reveler",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["triggered-ability", "targeting", "ready"],
  supportNotes: [],
  ruleBasis:
    "ven-020-166; 'When I attack, ready another friendly unit.' — 383.4.e " +
    "(attack designation event), 403.2 (the chosen unit is a target), 355.9.b " +
    "('another' excludes the source), 416.1 (ready one Unit; already-Ready is " +
    "a no-op).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "attacked",
      targets: [anotherFriendlyUnit],
      ruleBasis: "383.4.e — 'When I attack, ready another friendly unit.' (416.1)",
      resolve: (ctx) => {
        const targetId = ctx.item.targetInstanceIds[0];
        if (targetId === undefined) {
          throw new Error(
            "Twilight Reveler: attack trigger resolved with no target — finalization is broken",
          );
        }
        const unit = findUnit(ctx.state, targetId);
        if (!unit || unit.controllerId !== ctx.item.controllerId) {
          ctx.log("Twilight Reveler: target mistargeted — ready ignored (359.3.e.5)");
          return;
        }
        const changed = readyUnit(ctx.state, targetId);
        ctx.log(
          changed
            ? `Twilight Reveler: readied ${targetId} (416.1)`
            : `Twilight Reveler: ${targetId} was already Ready — no-op (415.1.c)`, // RULE-DELETED-IN-1.5: 待语义复核
        );
      },
    },
  ],
};

// ─── 5. Detonate ───────────────────────────────────────────

/** Detonate — sfd-005-221 (Spiritforged #005, Common). Spell. */
export const DETONATE_ENTITY_ID = "Detonate::Spell";

export const Detonate: CardDefinition = {
  entityId: DETONATE_ENTITY_ID,
  name: "Detonate",
  cardType: "Spell",
  cost: { energy: 1, powerAmount: 1, powerDomain: "Fury" },
  targets: [anyBoardGear],
  requires: ["targeting", "kill", "draw", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "sfd-005-221; 'Kill a gear. Its controller draws 2.' — 355.9/355.9.a " +
    "(a Gear is a Board object), 428 (killed Gear -> its owner's Trash), " +
    "148.1.a.4 (Gear leave play through killGear), 431 (draw with Burn Out). " +
    "The draw belongs to the GEAR's controller, which can differ from the caster.",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const gear = targetId === undefined ? undefined : findBoardGear(state, targetId);
    if (!gear) {
      ctx.log("Detonate: target mistargeted — kill instruction ignored (359.3.e.5)");
      return;
    }
    const gearControllerId = gear.controllerId;
    killGear(state, gear, "Detonate");
    drawCards(state, gearControllerId, 2, ctx.rng);
    ctx.log(
      `Detonate: killed ${targetId}; its controller ${gearControllerId} draws 2 (431)`,
    );
  },
};

// ─── 6. Brittle Steel ──────────────────────────────────────

/** Brittle Steel — ven-003-166 (Vendetta #003, Common). Spell. */
export const BRITTLE_STEEL_ENTITY_ID = "Brittle Steel::Spell";
/** Printed "[Flow] 4 Energy, 1 Fury Rune" alternate cost (829.1.b). */
export const BRITTLE_STEEL_FLOW_COST = Object.freeze({
  energy: 4,
  powerAmount: 1,
  powerDomain: "Fury",
});

export const BrittleSteel: CardDefinition = {
  entityId: BRITTLE_STEEL_ENTITY_ID,
  name: "Brittle Steel",
  cardType: "Spell",
  cost: { energy: 2, powerAmount: 1, powerDomain: "Fury" },
  targets: [{ ...anyBoardGear, cardTypes: ["Gear"] }],
  requires: ["targeting", "kill", "flow", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ven-003-166; 'Kill a gear. [Flow] 4 Energy + Fury Rune' — 355.9/355.9.a " +
    "(a Gear is a Board object), 148.1.a.4/428 (Gear leave play through " +
    "killGear -> its owner's Trash), 829.1/829.1.b (play from the owner's Trash " +
    "for its Flow cost, then banish), registered through flow.ts::registerFlowCost.",
  resolve: (ctx) => {
    const targetId = ctx.item.targetInstanceIds[0];
    const gear = targetId === undefined ? undefined : findBoardGear(ctx.state, targetId);
    if (!gear) {
      ctx.log("Brittle Steel: target mistargeted — kill instruction ignored (359.3.e.5)");
      return;
    }
    const ownerId = gear.ownerId;
    killGear(ctx.state, gear, "Brittle Steel");
    ctx.log(`Brittle Steel: killed Gear ${targetId} (owner ${ownerId}'s trash)`);
  },
};

// ─── 7 & 8. Discard-then-draw Units ────────────────────────

/** LeBlanc Fragmented — unl-172-219 (Unleashed #172, Rare). Unit. */
export const LEBLANC_FRAGMENTED_ENTITY_ID = "LeBlanc Fragmented::Unit";

export const LeBlancFragmented: CardDefinition = {
  entityId: LEBLANC_FRAGMENTED_ENTITY_ID,
  name: "LeBlanc Fragmented",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "deathknell", "draw", "assault", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "unl-172-219; '[Assault] [Deathknell][>] Draw 1. If it's your Beginning " +
    "Phase, draw 2 instead.' — 807.1.b (printed Assault), 383.2.c/428 " +
    "(Deathknell triggers off the death snapshot), 431 (draw with Burn Out), " +
    "315.2 (Beginning Phase).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "died",
      // M2 (O5) — printed [Deathknell] keyword: the shape the extra-trigger multiplier reads.
      keyword: "deathknell",
      ruleBasis:
        "428 / 383.2.c — Deathknell: draw 1, or draw 2 during your Beginning Phase.",
      resolve: (ctx) => {
        const beginningPhase =
          ctx.state.phase === "beginning" &&
          ctx.state.turnPlayerId === ctx.item.controllerId;
        const count = beginningPhase ? 2 : 1;
        drawCards(ctx.state, ctx.item.controllerId, count, ctx.rng);
        ctx.log(
          `LeBlanc Fragmented: died${beginningPhase ? " in your Beginning Phase" : ""} — draws ${count} (431)`,
        );
      },
    },
  ],
};

// ─── 7 & 8. Discard-then-draw Units ────────────────────────

/**
 * "discard 1, then draw 1" — one resolve body shared by Evershade Stalker
 * (`played`) and Traveling Merchant (`moved`), because the printed instruction
 * is identical and the 422 pause/resume protocol must not be duplicated.
 */
export function discardOneThenDrawOne(
  ctx: Parameters<NonNullable<NonNullable<CardDefinition["triggeredAbilities"]>[number]["resolve"]>>[0],
  cardName: string,
): void {
  const item = ctx.item;
  if (item.discardAnswered !== true) {
    // 423.1.a: the discarding player chooses; the engine pauses instead of
    // picking for them. 422.4: an empty hand never pauses and the draw happens. // RULE-DELETED-IN-1.5: 待语义复核
    if (beginDiscard(ctx.state, item.chainItemId, item.controllerId, 1)) {
      ctx.log(`${cardName}: player ${item.controllerId} must discard 1 first (423.1.a)`);
      throw new DiscardPauseSignal();
    }
    ctx.log(`${cardName}: no card in hand — discard instruction ignored (422.4)`); // RULE-DELETED-IN-1.5: 待语义复核
  }
  drawCards(ctx.state, item.controllerId, 1, ctx.rng);
  ctx.log(`${cardName}: player ${item.controllerId} draws 1 after discarding (422.4 / 431)`); // RULE-DELETED-IN-1.5: 待语义复核
}

/** Evershade Stalker — unl-123-219 (Unleashed #123, Common). Unit. */
export const EVERSHADE_STALKER_ENTITY_ID = "Evershade Stalker::Unit";

export const EvershadeStalker: CardDefinition = {
  entityId: EVERSHADE_STALKER_ENTITY_ID,
  name: "Evershade Stalker",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "discard", "draw"],
  supportNotes: [],
  // 1.5: 422.1.a -> 423.1.a — number migrated; the literal below is frozen (feeds semanticStateHash).
  ruleBasis:
    "unl-123-219; 'When you play me, discard 1, then draw 1.' — 383.4.a/383.4.a.2 " +
    "(Play Effect), 423.1/422.1.a (own hand, player chooses), 422.4 (empty hand " +
    "ignores the discard), 431 (draw with Burn Out).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis: "383.4.a.2 — 'When you play me, discard 1, then draw 1.' (423.1)",
      resolve: (ctx) => discardOneThenDrawOne(ctx, "Evershade Stalker"),
    },
  ],
};

/** Traveling Merchant — ogn-185-298 (Origins #185, Common). Unit. */
export const TRAVELING_MERCHANT_ENTITY_ID = "Traveling Merchant::Unit";

export const TravelingMerchant: CardDefinition = {
  entityId: TRAVELING_MERCHANT_ENTITY_ID,
  name: "Traveling Merchant",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "move", "discard", "draw"],
  supportNotes: [],
  ruleBasis:
    "ogn-185-298; 'When I move, discard 1, then draw 1.' — 383.4 " +
    "('when I move' = the `moved` event, 144/355.4; a Recall 458.1 is NOT a " +
    "Move), 423.1/422.4, 431.", // RULE-DELETED-IN-1.5: 待语义复核
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "moved",
      ruleBasis: "383.4 — 'When I move, discard 1, then draw 1.' (423.1)",
      resolve: (ctx) => discardOneThenDrawOne(ctx, "Traveling Merchant"),
    },
  ],
};

// ─── 9. Decree of Unity ────────────────────────────────────

/** Decree of Unity — ven-131-166 (Vendetta #131, Rare). Spell. */
export const DECREE_OF_UNITY_ENTITY_ID = "Decree of Unity::Spell";

export const DecreeOfUnity: CardDefinition = {
  entityId: DECREE_OF_UNITY_ENTITY_ID,
  name: "Decree of Unity",
  cardType: "Spell",
  cost: { energy: 2, powerAmount: 1, powerDomain: "Order" },
  targets: [enemyChaosUnitOrGear],
  requires: ["targeting", "kill", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ven-131-166; 'Kill an enemy Chaos unit or gear.' — 355.9/355.9.a " +
    "(targeting; both alternatives are Board objects), 359.3.e.2/.5 (re-check " +
    "the restriction at resolution), 428 (killed Unit -> owner's Trash), " +
    "gear.ts::killGear (a killed Gear detaches and goes to its owner's Trash).",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    if (targetId === undefined) {
      ctx.log("Decree of Unity: no target chosen — instruction ignored (355.9)");
      return;
    }
    const unit = findUnit(state, targetId);
    if (unit && unit.controllerId !== item.controllerId && unit.domains.includes("Chaos")) {
      const ownerId = unit.ownerId;
      destroyUnitEffect(state, targetId);
      ctx.log(`Decree of Unity: killed ${targetId} (owner ${ownerId}'s trash, 428)`);
      return;
    }
    const gear = findBoardGear(state, targetId);
    if (gear && gear.controllerId !== item.controllerId && gear.domains.includes("Chaos")) {
      const ownerId = gear.ownerId;
      killGear(state, gear, "Decree of Unity");
      ctx.log(`Decree of Unity: killed Gear ${targetId} (owner ${ownerId}'s trash)`);
      return;
    }
    ctx.log("Decree of Unity: target mistargeted — kill instruction ignored (359.3.e.5)");
  },
};

// ─── 10. Isolate ───────────────────────────────────────────

/** Isolate — ogn-091-298 (Origins #091, Common). Spell. */
export const ISOLATE_ENTITY_ID = "Isolate::Spell";

export const Isolate: CardDefinition = {
  entityId: ISOLATE_ENTITY_ID,
  name: "Isolate",
  cardType: "Spell",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [enemyUnitAtBattlefield],
  requires: ["targeting", "move", "draw", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-091-298; 'Move an enemy unit from a battlefield to its base. Then, if " +
    "there's an enemy unit alone at that battlefield, draw 1.' — 355.4 " +
    "(effect Move, not a Recall 458.1), 355.9/359.3.e.5 (targeting), 431 (draw).",
  resolve: (ctx) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : findUnit(state, targetId);
    if (
      targetId === undefined ||
      !unit ||
      unit.controllerId === item.controllerId ||
      unit.zone !== "battlefield" ||
      unit.battlefieldIndex === undefined
    ) {
      ctx.log("Isolate: target mistargeted — move instruction ignored (359.3.e.5)");
      return;
    }
    const bfIndex = unit.battlefieldIndex;
    moveUnitByEffect(state, targetId, "base", "effectMove");
    ctx.log(`Isolate: moved ${targetId} from battlefield ${bfIndex} to its base (355.4)`);
    const remainingEnemies = state.battlefields[bfIndex]!.units.filter(
      (boardUnit) => boardUnit.controllerId !== item.controllerId,
    );
    if (remainingEnemies.length === 1) {
      drawCards(state, item.controllerId, 1, ctx.rng);
      ctx.log(
        `Isolate: an enemy unit is alone at battlefield ${bfIndex} — controller draws 1 (431)`,
      );
    } else {
      ctx.log(
        `Isolate: ${remainingEnemies.length} enemy units remain at battlefield ${bfIndex} — no draw`,
      );
    }
  },
};

// ─── 11. Dredge Up ─────────────────────────────────────────

/** Dredge Up — unl-119-219 (Unleashed #119, Common). Spell. */
export const DREDGE_UP_ENTITY_ID = "Dredge Up::Spell";
/** Printed "[Flow] 2 Energy" alternate cost (829.1.b). */
export const DREDGE_UP_FLOW_COST = Object.freeze({
  energy: 2,
  powerAmount: 0,
  powerDomain: "Mind",
});

export const DredgeUp: CardDefinition = declarativeCard({
  entityId: DREDGE_UP_ENTITY_ID,
  name: "Dredge Up",
  cardType: "Spell",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["draw", "flow"],
  supportNotes: [],
  ruleBasis:
    "unl-119-219; 'Draw 1. [Flow] 2 Energy' — 431 (draw with Burn Out), " +
    "829.1/829.1.b (play from the owner's Trash for its Flow cost, then " +
    "banish), registered through flow.ts::registerFlowCost.",
}, [{ op: "draw", count: 1 }]);

// ─── Registration entry ────────────────────────────────────

const DEFINITIONS: readonly CardDefinition[] = [
  BaronNashorUltimate,
  AhriLaunchExclusive,
  TwilightReveler,
  Detonate,
  BrittleSteel,
  LeBlancFragmented,
  EvershadeStalker,
  TravelingMerchant,
  DecreeOfUnity,
  Isolate,
  DredgeUp,
];

/**
 * Idempotent: registers every R80 misc definition exactly once, plus the two
 * non-`CardDefinition` seams those definitions need (the static aura table and
 * the Flow cost table).
 */
export function registerR80Misc(): void {
  for (const definition of DEFINITIONS) {
    if (!hasCardDefinition(definition.entityId)) registerCard(definition);
  }
  // Registering an aura twice is a Map.set (idempotent); registering a Flow
  // cost twice THROWS, so the guard is required for a second call.
  registerPermanentMightAura(
    BARON_NASHOR_ULTIMATE_ENTITY_ID,
    BARON_NASHOR_ULTIMATE_AURAS,
  );
  if (!hasFlowCost(DREDGE_UP_ENTITY_ID)) {
    registerFlowCost(DREDGE_UP_ENTITY_ID, DREDGE_UP_FLOW_COST);
  }
  if (!hasFlowCost(BRITTLE_STEEL_ENTITY_ID)) {
    registerFlowCost(BRITTLE_STEEL_ENTITY_ID, BRITTLE_STEEL_FLOW_COST);
  }
}
