/**
 * B1b — second triggered-Battlefield batch (5 registered cards, one batch — no
 * per-card engine branches).
 *
 * Scope: five Battlefields whose printed text is a Score trigger plus an Effect
 * that reuses an existing primitive. No GameState field is added; the trigger
 * source is the R2 synthetic `bf:<index>` id (a Battlefield has no
 * CardInstance), and each Effect reuses score / draw / burn / power-payment:
 *
 *   - Cosmic Vista      — "When you hold here, if your Rune Deck is empty, you
 *       score 1 point."                                                (rad-160-167)
 *       → hold trigger + 383.2.a.1 condition, effects.gainPoints.
 *   - Protective Sands  — "When you conquer here, if you control 4 or fewer
 *       runes, you may pay [1] to draw 1."                           (ven-162-166)
 *       → conquer trigger + condition, an optional [1] Energy base cost
 *         (`cost` → chooseTriggerCost) and effects.drawCards.
 *   - Power Nexus       — "When you hold here, you may pay [4 rainbow] to score
 *       1 point."                                                     (sfd-214-221)
 *       → hold trigger, an optional [4 rainbow] (= 4 Universal Power) base
 *         cost and effects.gainPoints.
 *   - Minefield         — "When you conquer here, put the top 2 cards of your
 *       Main Deck into your trash."                                   (sfd-212-221)
 *       → conquer trigger, burn.ts::burnCards(2) (Burn = mill, never damage).
 *   - Shadow Temple     — "When you hold here, [Burn 3]."             (ven-165-166)
 *       → hold trigger, burn.ts::burnCards(3).
 *
 * Each definition is a metadata/effect CARRIER registered in
 * `battlefieldRegistry` (carddefs.ts), so `getCardDefinition` resolves it while
 * `allCardDefinitions()` — the global playable-card census — is unchanged.
 * EXCEPTION — Cosmic Vista is a RAD printing (rad-160-167, absent from
 * cards-20260909), so it is NOT in `battlefieldRegistry`: it is placed in the RAD
 * domain by `registerB1bSecondBatchRad()`, which the RAD opt-in
 * (`cards-rad.ts::registerRadCardDefinitions()`) calls explicitly.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { getCardDefinition, registerBattlefieldCard } from "./carddefs.js";
import { drawCards } from "./effects.js";
import { gainPoints } from "./scoring.js";
import { burnCards } from "./burn.js";
import type { PlayerId } from "./types.js";

export const COSMIC_VISTA_ENTITY_ID = "Cosmic Vista::Battlefield";
export const PROTECTIVE_SANDS_ENTITY_ID = "Protective Sands::Battlefield";
export const POWER_NEXUS_ENTITY_ID = "Power Nexus::Battlefield";
export const MINEFIELD_ENTITY_ID = "Minefield::Battlefield";
export const SHADOW_TEMPLE_ENTITY_ID = "Shadow Temple::Battlefield";

/** Battlefields are never played: they print no cost. 0 is the inert placeholder. */
const BATTLEFIELD_COST = { energy: 0, powerAmount: 0, powerDomain: "Colorless" };

/**
 * 383.2.a.1 — the controller of a Battlefield-sourced Score ability. For the
 * `held` / `conquered` events a Battlefield source can ever match, the scorer
 * (`event.playerId`) is by construction the source's controller (473.2 /
 * 383.4.c.2.b / 383.4.d.2.b), so a condition reads "you" from the event.
 */
function scoreEventPlayerId(event: { kind: string; playerId: PlayerId } | undefined): PlayerId | undefined {
  if (event === undefined) return undefined;
  if (event.kind !== "held" && event.kind !== "conquered") return undefined;
  return event.playerId;
}

/**
 * Cosmic Vista — rad-160-167 (Radiance #160, Uncommon, Colorless).
 * Text: "When you hold here, if your Rune Deck is empty, you score 1 point."
 *
 * The "if your Rune Deck is empty" clause is part of the Trigger Condition
 * (383.2.a.1), evaluated at detection. The Effect is effect-driven scoring
 * (471.1 / 471.1.a.1: not a Conquer, so no Final Point restriction, no 470
 * ledger entry, no ScoredEvent) through `gainPoints`.
 */
export const CosmicVista: CardDefinition = {
  entityId: COSMIC_VISTA_ENTITY_ID,
  name: "Cosmic Vista",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "score-modification"],
  supportNotes: [],
  ruleBasis:
    "rad-160-167 (" +
    "RAD printing, not in the pinned census snapshot); 'When you hold here, if " +
    "your Rune Deck is empty, you score 1 point.' — 473.2.b (Hold Score ability " +
    "at the Battlefield that Scored), 383.2.a.1 (the 'if' clause is part of the " +
    "Trigger Condition), 383.3.a (controller of the source), 471.1/471.1.a.1 " +
    "(effect-driven point, no Final Point restriction)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      ruleBasis:
        "rad-160-167 — 'When you hold here, if your Rune Deck is empty, you " +
        "score 1 point.' (rules 473.2.b, 383.2.a.1, 383.3.a, 471.1/471.1.a.1)",
      condition: (state, _source, event) => {
        const playerId = scoreEventPlayerId(event);
        if (playerId === undefined) return false;
        return state.players[playerId].runeDeck.length === 0;
      },
      resolve: (ctx: ResolveContext) => {
        gainPoints(ctx.state, ctx.item.controllerId, 1);
        ctx.log(
          `Cosmic Vista: hold — controller ${ctx.item.controllerId} scores 1 point (473.2.b / 471.1)`,
        );
      },
    },
  ],
};

/**
 * Protective Sands — ven-162-166 (Vendetta #162, Uncommon, Colorless).
 * Text: "When you conquer here, if you control 4 or fewer runes, you may pay
 * [1] to draw 1."
 *
 * The "if you control 4 or fewer runes" clause is the Trigger Condition
 * (383.2.a.1). The "you may pay [1]" is an optional ability base cost
 * (403.1.b.1 / 405.1): `cost: { energy: 1 }` is answered by `chooseTriggerCost`
 * (pay [1] Energy) and the Effect — draw 1 (431) — runs only when it is paid.
 * Declining (pay:false) removes the item without drawing.
 */
export const ProtectiveSands: CardDefinition = {
  entityId: PROTECTIVE_SANDS_ENTITY_ID,
  name: "Protective Sands",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "draw"],
  supportNotes: [],
  ruleBasis:
    "ven-162-166 (cards-20260909 / official-gallery-20261031); 'When you " +
    "conquer here, if you control 4 or fewer runes, you may pay [1] to draw 1.' " +
    "— 473.2.a (Conquer Score ability), 383.2.a.1 ('if you control 4 or fewer " +
    "runes' is the Trigger Condition), 403.1.b.1/405.1 ([1] Energy optional " +
    "ability cost), 431 (draw with Burn Out)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      ruleBasis:
        "ven-162-166 — 'When you conquer here, if you control 4 or fewer runes, " +
        "you may pay [1] to draw 1.' (rules 473.2.a, 383.2.a.1, 403.1.b.1/405.1, 431)",
      condition: (state, _source, event) => {
        const playerId = scoreEventPlayerId(event);
        if (playerId === undefined) return false;
        return state.players[playerId].runeBoard.length <= 4;
      },
      cost: { energy: 1, powerAmount: 0, powerDomain: "Colorless" },
      resolve: (ctx: ResolveContext) => {
        drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log(
          `Protective Sands: conquer — paid [1]; controller ${ctx.item.controllerId} draws 1 (473.2.a / 431)`,
        );
      },
    },
  ],
};

/**
 * Power Nexus — sfd-214-221 (Spiritforged #214, Uncommon, Colorless).
 * Text: "When you hold here, you may pay [4 rainbow] to score 1 point."
 *
 * The "you may pay [4 rainbow]" is an optional ability base cost
 * (403.1.b.1 / 405.1): `cost: { powerAmount: 4, powerDomain: "Universal" }`
 * ([:rb_rune_rainbow:] = one Power of any Domain, the "Universal" wildcard
 * bucket). The Effect — score 1 (471.1/471.1.a.1) — runs only when paid.
 */
export const PowerNexus: CardDefinition = {
  entityId: POWER_NEXUS_ENTITY_ID,
  name: "Power Nexus",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "score-modification", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "sfd-214-221 (cards-20260909 / official-gallery-20261031); 'When you hold " +
    "here, you may pay [4 rainbow] to score 1 point.' — 473.2.b (Hold Score " +
    "ability), 403.1.b.1/405.1 ([4 rainbow] = 4 Universal Power optional ability " +
    "cost), 163.2.b (Universal Power pays any Domain), 471.1/471.1.a.1 " +
    "(effect-driven point)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      ruleBasis:
        "sfd-214-221 — 'When you hold here, you may pay [4 rainbow] to score 1 " +
        "point.' (rules 473.2.b, 403.1.b.1/405.1, 163.2.b, 471.1/471.1.a.1)",
      cost: { energy: 0, powerAmount: 4, powerDomain: "Universal" },
      resolve: (ctx: ResolveContext) => {
        gainPoints(ctx.state, ctx.item.controllerId, 1);
        ctx.log(
          `Power Nexus: hold — paid [4 rainbow]; controller ${ctx.item.controllerId} scores 1 point (473.2.b / 471.1)`,
        );
      },
    },
  ],
};

/**
 * Minefield — sfd-212-221 (Spiritforged #212, Uncommon, Colorless).
 * Text: "When you conquer here, put the top 2 cards of your Main Deck into your
 * trash."
 *
 * "Put the top N cards of your Main Deck into your trash" is exactly [Burn N]
 * (432.1-431.3): `burn.ts::burnCards` is a MILL, never damage, and a short deck
 * delegates to the shared Burn Out sequence (burnout.ts::drawWithBurnOut).
 */
export const Minefield: CardDefinition = {
  entityId: MINEFIELD_ENTITY_ID,
  name: "Minefield",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "burn"],
  supportNotes: [],
  ruleBasis:
    "sfd-212-221 (cards-20260909 / official-gallery-20261031); 'When you " +
    "conquer here, put the top 2 cards of your Main Deck into your trash.' — " +
    "473.2.a (Conquer Score ability), 432.1-431.3 (Burn = mill N; Burn Out " +
    "sequence on a short deck)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      ruleBasis:
        "sfd-212-221 — 'When you conquer here, put the top 2 cards of your Main " +
        "Deck into your trash.' (rules 473.2.a, 432.1-431.3)",
      resolve: (ctx: ResolveContext) => {
        const burned = burnCards(ctx.state, ctx.item.controllerId, 2, ctx.rng);
        ctx.log(
          `Minefield: conquer — controller ${ctx.item.controllerId} burned ${burned} card(s) (473.2.a / 432.1-431.3)`,
        );
      },
    },
  ],
};

/**
 * Shadow Temple — ven-165-166 (Vendetta #165, Uncommon, Colorless).
 * Text: "When you hold here, [Burn 3]. (Put the top 3 cards of your Main Deck
 * into your trash.)"
 *
 * The printed effect is the [Burn 3] keyword (432.1-431.3), so the Effect is a
 * single `burnCards(state, controllerId, 3, rng)` — a mill, never damage.
 */
export const ShadowTemple: CardDefinition = {
  entityId: SHADOW_TEMPLE_ENTITY_ID,
  name: "Shadow Temple",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "burn"],
  supportNotes: [],
  ruleBasis:
    "ven-165-166 (cards-20260909 / official-gallery-20261031); 'When you hold " +
    "here, [Burn 3].' — 473.2.b (Hold Score ability), 432.1-431.3 (Burn = mill " +
    "3; Burn Out sequence on a short deck)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      ruleBasis:
        "ven-165-166 — 'When you hold here, [Burn 3].' (rules 473.2.b, 432.1-431.3)",
      resolve: (ctx: ResolveContext) => {
        const burned = burnCards(ctx.state, ctx.item.controllerId, 3, ctx.rng);
        ctx.log(
          `Shadow Temple: hold — controller ${ctx.item.controllerId} burned ${burned} card(s) ([Burn 3], 432.1-431.3)`,
        );
      },
    },
  ],
};

/**
 * Register the four global B1b-second Battlefields (idempotent; module side
 * effect, like every other cards-*.ts batch). Cosmic Vista is RAD-only and is
 * deliberately excluded — see `registerB1bSecondBatchRad`. No card is BLOCKED in
 * this batch — all five printed effects reuse an existing primitive.
 */
export function registerB1bSecondBatch(): void {
  if (getCardDefinition(PROTECTIVE_SANDS_ENTITY_ID) === undefined) {
    registerBattlefieldCard(ProtectiveSands);
  }
  if (getCardDefinition(POWER_NEXUS_ENTITY_ID) === undefined) {
    registerBattlefieldCard(PowerNexus);
  }
  if (getCardDefinition(MINEFIELD_ENTITY_ID) === undefined) {
    registerBattlefieldCard(Minefield);
  }
  if (getCardDefinition(SHADOW_TEMPLE_ENTITY_ID) === undefined) {
    registerBattlefieldCard(ShadowTemple);
  }
}

/**
 * RAD opt-in half of the batch: Cosmic Vista (rad-160-167). Idempotent. Called
 * only from `registerRadCardDefinitions()`, never at import time, so Cosmic
 * Vista is invisible to `getCardDefinition` unless RAD is opted in.
 */
export function registerB1bSecondBatchRad(): void {
  if (getCardDefinition(COSMIC_VISTA_ENTITY_ID) === undefined) {
    registerBattlefieldCard(CosmicVista);
  }
}

registerB1bSecondBatch();
