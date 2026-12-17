/**
 * B1b — first triggered-Battlefield batch (4 registered cards, one batch — no
 * per-card engine branches; a 5th, Seat, is BLOCKED and NOT registered).
 *
 * Scope: the four Battlefields whose printed text is a SCORE trigger, plus one
 * BLOCKED card. No GameState field is added; the trigger source is the R2
 * synthetic `bf:<index>` id (a Battlefield has no CardInstance), and each
 * Effect reuses an existing primitive (draw / buff / token-create / discard).
 *
 *   - Grove of the God-Willow — "When you hold here, draw 1."            (ogn-280-298)
 *       → hold trigger, effects.drawCards.
 *   - Navori Fighting Pit      — "When you hold here, buff a unit here." (ogn-283-298)
 *       → hold trigger, a "… here" target scoped to the Scored Battlefield,
 *         buffs.ts::buffUnit.
 *   - Altar to Unity           — "When you hold here, play a 1 Might Recruit
 *       unit token in your base."                                        (ogn-275-298)
 *       → hold trigger, tokens.ts::createToken ("Recruit::base" → Base).
 *   - Zaun Warrens             — "When you conquer here, discard 1, then
 *       draw 1."                                                         (ogn-298-298)
 *       → conquer trigger, discard.ts pause + effects.drawCards (Lunar Boon
 *         shape).
 *   - Seat of Power            — "When you conquer here, draw 1 for each other
 *       battlefield you or allies control."                              (sfd-217-221)
 *       → conquer trigger, counts via counts.ts::countBattlefieldsControlledBy
 *         with `exceptIndex` = the Scored Battlefield (the printed "other"),
 *         then effects.drawCards. In the only supported Mode of Play (1v1
 *         Duel, 487.2) the player has no Allies, so "you or allies" is exactly
 *         the controller's own Battlefields — the same documented limit Right
 *         of Conquest (cards-real.ts) carries as FULLY supported.
 *
 * Each definition is a metadata/effect CARRIER registered in
 * `battlefieldRegistry` (carddefs.ts), so `getCardDefinition` resolves it while
 * `allCardDefinitions()` — the global playable-card census — is unchanged.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { getCardDefinition, registerBattlefieldCard } from "./carddefs.js";
import { drawCards, discardEffectOutcome, resolveInstructions, UnsupportedRule, type Instruction } from "./effects.js";
import { buffUnit } from "./buffs.js";
import { playToken } from "./actions.js";
import { beginDiscard, DiscardPauseSignal } from "./discard.js";
import { findBoardInstance, sourceBattlefieldIndexOf } from "./triggers.js";
import { countBattlefieldsControlledBy } from "./counts.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

export const GROVE_OF_THE_GOD_WILLOW_ENTITY_ID = "Grove of the God-Willow::Battlefield";
export const NAVORI_FIGHTING_PIT_ENTITY_ID = "Navori Fighting Pit::Battlefield";
export const ALTAR_TO_UNITY_ENTITY_ID = "Altar to Unity::Battlefield";
export const ZAUN_WARRENS_ENTITY_ID = "Zaun Warrens::Battlefield";
/** Seat of Power — a registered Battlefield; the "allies" half is a 1v1 limit. */
export const SEAT_OF_POWER_ENTITY_ID = "Seat of Power::Battlefield";

/** Battlefields are never played: they print no cost. 0 is the inert placeholder. */
const BATTLEFIELD_COST = { energy: 0, powerAmount: 0, powerDomain: "Colorless" };

/** A non-hidden Unit at a Battlefield (the "… here" candidate predicate). */
function isUnitAtBattlefield(state: Parameters<typeof findBoardInstance>[0], instanceId: string): boolean {
  const card = findBoardInstance(state, instanceId);
  return card !== undefined && isUnitInstance(card) && !card.hidden && card.zone === "battlefield";
}

/**
 * Grove of the God-Willow — ogn-280-298 (Origins #280, Common, Colorless).
 * Text: "When you hold here, draw 1."
 */
export const GroveOfTheGodWillow: CardDefinition = {
  entityId: GROVE_OF_THE_GOD_WILLOW_ENTITY_ID,
  name: "Grove of the God-Willow",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "draw"],
  supportNotes: [],
  ruleBasis:
    "ogn-280-298 (cards-20260909 / official-gallery-20261031); " +
    "'When you hold here, draw 1.' — 473.2.b (Hold Score ability at the " +
    "Battlefield that Scored), 383.3.a (controller of the source), 431 (draw " +
    "with Burn Out)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      ruleBasis:
        "ogn-280-298 — 'When you hold here, draw 1.' (rules 473.2.b, 383.3.a, 431)",
      targets: [],
      resolve: (ctx: ResolveContext) => {
        drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log(`Grove of the God-Willow: player ${ctx.item.controllerId} draws 1 (473.2.b)`);
      },
    },
  ],
};

/**
 * Navori Fighting Pit — ogn-283-298 (Origins #283, Common, Colorless).
 * Text: "When you hold here, buff a unit here."
 *
 * The target is a "… here" choice: the pool is scoped to the Battlefield that
 * Scored (`scopeToSourceBattlefield`, keyed on the R2 synthetic `bf:<index>`),
 * and "a unit" is unrestricted (either player's Unit there). The Effect is the
 * one +1 Might buff from buffs.ts (no stacking when already buffed).
 */
export const NavoriFightingPit: CardDefinition = {
  entityId: NAVORI_FIGHTING_PIT_ENTITY_ID,
  name: "Navori Fighting Pit",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "targeting", "buff"],
  supportNotes: [],
  ruleBasis:
    "ogn-283-298 (cards-20260909 / official-gallery-20261031); " +
    "'When you hold here, buff a unit here.' — 473.2.b (Hold Score ability), " +
    "383.3.a (controller), 403.2 (target choice at finalization), 355.9 " +
    "('a unit here' is scoped to the Battlefield that Scored)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      ruleBasis:
        "ogn-283-298 — 'When you hold here, buff a unit here.' (rules 473.2.b, 403.2, 355.9)",
      targets: [
        {
          description: "a unit here",
          countMin: 1,
          countMax: 1,
          // "here" = a Battlefield; the SOURCE battlefield is pinned by the flag.
          sourceZones: ["battlefield"],
          scopeToSourceBattlefield: true,
          isValid: (state, instanceId) => isUnitAtBattlefield(state, instanceId),
        },
      ],
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        if (targetId === undefined) return;
        buffUnit(ctx.state, targetId, appliedByItem(ctx.item));
        ctx.log(`Navori Fighting Pit: buffed ${targetId} (473.2.b)`);
      },
    },
  ],
};

/**
 * Altar to Unity — ogn-275-298 (Origins #275, Common, Colorless).
 * Text: "When you hold here, play a 1 Might Recruit unit token in your base."
 *
 * The token is the canonical "Recruit::base" creation variant (tokens.ts,
 * 187.1: 1 Might, Recruit tag), created directly into the controller's Base
 * (440.2; no Chain). Owner and controller are the Battlefield's controller.
 */
export const AltarToUnity: CardDefinition = {
  entityId: ALTAR_TO_UNITY_ENTITY_ID,
  name: "Altar to Unity",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "ogn-275-298 (cards-20260909 / official-gallery-20261031); " +
    "'When you hold here, play a 1 Might Recruit unit token in your base.' — " +
    "473.2.b (Hold Score ability), 440.1/440.2 (created directly into Base), " +
    "182/183 (owner/controller = effect controller), 187.1 (1 Might Recruit)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      ruleBasis:
        "ogn-275-298 — 'When you hold here, play a 1 Might Recruit unit token in " +
        "your base.' (rules 473.2.b, 440.1/440.2, 182/183, 187.1)",
      targets: [],
      resolve: (ctx: ResolveContext) => {
        const token = playToken(ctx.state, {
          specId: "Recruit::base",
          controllerId: ctx.item.controllerId,
          location: "base",
        });
        ctx.log(`Altar to Unity: played ${token.entityId} ${token.instanceId} at Base (473.2.b)`);
      },
    },
  ],
};

/**
 * Zaun Warrens — ogn-298-298 (Origins #298, Common, Colorless).
 * Text: "When you conquer here, discard 1, then draw 1."
 *
 * Same shape as Lunar Boon (cards-discard.ts): a mandatory "Discard 1" that
 * pauses for the controller's choice (423.1.a) and a linked "then draw 1"
 * (359.3.e.14.b — it still executes when the discard is negated by an empty
 * hand). The drawing goes through the single `drawCards` entry point (431).
 */
export const ZaunWarrens: CardDefinition = {
  entityId: ZAUN_WARRENS_ENTITY_ID,
  name: "Zaun Warrens",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "discard", "draw"],
  supportNotes: [],
  ruleBasis:
    "ogn-298-298 (cards-20260909 / official-gallery-20261031); " +
    "'When you conquer here, discard 1, then draw 1.' — 473.2.a (Conquer Score " +
    "ability), 423.1.a (player chooses from their own hand, no Reveal), 422.4 " +
    "(empty hand negates the discard), 359.3.e.14.b ('then draw 1' still " +
    "executes), 431 (draw with Burn Out)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      ruleBasis:
        "ogn-298-298 — 'When you conquer here, discard 1, then draw 1.' " +
        "(rules 473.2.a, 423.1.a, 422.4, 359.3.e.14.b, 431)",
      targets: [],
      resolve: (ctx: ResolveContext) => {
        const item = ctx.item;
        const instructions: Instruction[] = [
          // Instruction 0 — "Discard 1." (the choice is the controller's, 423.1.a).
          () => {
            if (item.discardAnswered === true) {
              return discardEffectOutcome(ctx.state, item.controllerId, 1, item.discardPicked?.length ?? 0);
            }
            if (beginDiscard(ctx.state, item.chainItemId, item.controllerId, 1)) {
              ctx.log(`Zaun Warrens: player ${item.controllerId} must discard 1 before drawing (423.1.a)`);
              throw new DiscardPauseSignal();
            }
            return discardEffectOutcome(ctx.state, item.controllerId, 1);
          },
          // Instruction 1 — "then draw 1" (431; linked, so a negated discard does not stop it).
          () => {
            drawCards(ctx.state, item.controllerId, 1, ctx.rng);
            ctx.log(`Zaun Warrens: player ${item.controllerId} draws 1 after discarding (473.2.a / 431)`);
          },
        ];
        resolveInstructions(ctx.state, instructions, ctx.rng, item, { linked: [1] });
      },
    },
  ],
};

/**
 * Seat of Power — sfd-217-221 (Spiritforged #217, Colorless Battlefield).
 * Text: "When you conquer here, draw 1 for each other battlefield you or allies
 * control."
 *
 * 1v1 scope (the only supported Mode of Play, rule 487.2 — `GameConfig.mode` is
 * always "duel"): the player has no Allies, so "you or allies control" is
 * exactly the controller's own Battlefields. That is the SAME documented limit
 * Right of Conquest (cards-real.ts, "Draw 1, then draw 1 for each battlefield
 * you or allies control") registers as fully supported — not a new
 * approximation, and not a claim that 2v2 works. 2v2 / Ally control is not
 * expressible in this engine (no team model, no third/fourth player), so a
 * team-mode reading would be wrong; here it cannot arise.
 *
 * Reuse only (no new state, no new event):
 *  - "When you conquer here" = the existing `conquered` Score trigger, sourced
 *    from the synthetic `bf:<index>` id; 473.2.a/383.4.c.2 already require the
 *    source Battlefield to be the one that Scored and its controller to be the
 *    player who Conquered (scoring.ts sets `bf.controllerId` before the event).
 *  - "for each other battlefield" = counts.ts::countBattlefieldsControlledBy
 *    read at RESOLUTION (359.3.f.2 default / 359.3.e.2), with `exceptIndex`
 *    set to the Scored Battlefield — the printed "other" (Seat itself excluded).
 *    It counts only `controllerId === playerId`, so an OPPONENT's other
 *    Battlefield never counts.
 *  - "draw N" = effects.ts::drawCards (431, Burn Out) — the single entry point,
 *    so an empty deck burns out under the existing rule, unchanged.
 * A count of 0 draws nothing (no zero-count draw call, no Burn Out).
 */
export const SeatOfPower: CardDefinition = {
  entityId: SEAT_OF_POWER_ENTITY_ID,
  name: "Seat of Power",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "for-each", "draw"],
  supportNotes: [],
  ruleBasis:
    "sfd-217-221 (cards-20260909); 'When you conquer here, draw 1 for each " +
    "other battlefield you or allies control.' — 473.2.a (Conquer Score " +
    "ability at the Battlefield that Scored), 383.4.c.2.a/.b (source present " +
    "and controlled by the Conquering player), 359.3.d/359.3.e.2/359.3.f.2 " +
    "(for-each read as the effect resolves), 355.5.a (a criteria-based count " +
    "is not a target choice), 469/470 (Battlefield control), 487.2 (1v1 Duel: " +
    "no Allies), 431 (draw with Burn Out)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      ruleBasis:
        "sfd-217-221 — 'When you conquer here, draw 1 for each other battlefield " +
        "you or allies control.' (rules 473.2.a, 383.4.c.2, 359.3.e.2, " +
        "359.3.f.2, 469/470, 487.2, 431)",
      targets: [],
      resolve: (ctx: ResolveContext) => {
        const item = ctx.item;
        // "here" = the Battlefield that Scored: the synthetic `bf:<index>` id of
        // the trigger source. A Seat-of-Power trigger can only be produced by
        // that source, so a missing index is a broken item, not a 0-count case.
        const here = sourceBattlefieldIndexOf(item.instanceId);
        if (here === undefined) {
          throw new UnsupportedRule(
            "473.2.a",
            `Seat of Power: trigger source "${item.instanceId}" is not a Battlefield source, ` +
              "so 'here' cannot be resolved",
          );
        }
        // 359.3.f.2 / 359.3.e.2 — read the count as the effect resolves.
        const count = countBattlefieldsControlledBy(ctx.state, item.controllerId, {
          exceptIndex: here,
        });
        if (count > 0) {
          drawCards(ctx.state, item.controllerId, count, ctx.rng);
        }
        ctx.log(
          `Seat of Power: player ${item.controllerId} draws ${count} for each other ` +
            `battlefield they control (other=bf:${here}, 473.2.a / 431)`,
        );
      },
    },
  ],
};

/**
 * Register the B1b triggered-Battlefield definitions (idempotent; module side
 * effect, like every other cards-*.ts batch). Registered in the separate
 * `battlefieldRegistry`, so `allCardDefinitions()` is unchanged.
 */
export function registerB1bFirstBatch(): void {
  if (getCardDefinition(GROVE_OF_THE_GOD_WILLOW_ENTITY_ID) === undefined) {
    registerBattlefieldCard(GroveOfTheGodWillow);
  }
  if (getCardDefinition(NAVORI_FIGHTING_PIT_ENTITY_ID) === undefined) {
    registerBattlefieldCard(NavoriFightingPit);
  }
  if (getCardDefinition(ALTAR_TO_UNITY_ENTITY_ID) === undefined) {
    registerBattlefieldCard(AltarToUnity);
  }
  if (getCardDefinition(ZAUN_WARRENS_ENTITY_ID) === undefined) {
    registerBattlefieldCard(ZaunWarrens);
  }
  if (getCardDefinition(SEAT_OF_POWER_ENTITY_ID) === undefined) {
    registerBattlefieldCard(SeatOfPower);
  }
}

registerB1bFirstBatch();
