/**
 * B3b — simple-trigger Unit batch ("When you play me" ETB, one batch).
 *
 * Requested scope (5 cards). TWO are implementable on EXISTING primitives — a
 * choice-free `played` trigger whose Condition is a pure read and whose Effect
 * reuses draw / buff. The other THREE need a trigger CHOICE surface the engine
 * does not have, so they are BLOCKED (see the report — never faked):
 *
 *   - Bewitching Spirit  — "When you play me, choose a player. They discard 1."
 *                          → a PLAYER target inside a triggered ability.
 *                            `TriggerTargetSpec` has no `targetKind: "player"`
 *                            (only board-object candidates); not expressible.
 *   - Buhru Captain      — "When you play me, you may draw 1 or buff me."
 *                          → a MODAL choice ("draw 1 OR buff me"). The trigger
 *                            engine has `optional` (yes/no) but no mode choice.
 *   - Kinkou Monk        — "When you play me, buff up to two other friendly
 *                          units." → implemented in cards-trigger-up-to-n.ts
 *                          (variable-count 0..2 trigger targeting landed there).
 *
 * Implemented here (global registry, like every other cards-*.ts batch):
 *
 *   - Patched Porobot (ven-058-166) — "When you play me, if you control 3 or
 *     more other gear, draw 1." Condition = gear.ts::friendlyGearCount >= 3;
 *     Effect = effects.ts::drawCards (Burn Out, 431). The printed "(I enter
 *     exhausted.)" is the DEFAULT entry state (143.4) — not a special flag.
 *   - Poro Herder (ogn-061-298) — "When you play me, if you control a Poro,
 *     buff me and draw 1." Condition = "control a Poro" (cardTagsOf), Effect =
 *     buffs.ts::buffUnit (self) + drawCards (1).
 *
 * No GameState field is added. Every effect is a READ / primitive reuse:
 *   - ETB trigger   → triggers.ts `played` event (383.4.a / 383.4.a.2), choice-
 *     free so auto-finalized onto the Chain and resolved by the FEPR machinery.
 *   - gear count    → gear.ts::friendlyGearCount (attached + unattached).
 *   - Poro subtype  → CardInstance.tags + PRINTED_UNIT_TAGS, via
 *     cost-modification.ts::cardTagsOf.
 *   - buff          → buffs.ts::buffUnit (823.1.b [Buff] resource, no stacking).
 *   - draw          → effects.ts::drawCards → burnout.ts::drawWithBurnOut (431).
 */
import type { CardDefinition } from "./carddefs.js";
import { getCardDefinition, registerCard } from "./carddefs.js";
import { buffUnit } from "./buffs.js";
import { drawCards, findUnit } from "./effects.js";
import { friendlyGearCount } from "./gear.js";
import { cardTagsOf } from "./cost-modification.js";
import type { GameState, PlayerId } from "./types.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

export const PATCHED_POROBOT_ENTITY_ID = "Patched Porobot::Unit";
export const PORO_HERDER_ENTITY_ID = "Poro Herder::Unit";

/** "if you control a Poro" — any friendly, non-hidden board Unit with the Poro Tag. */
function controlsPoro(state: GameState, controllerId: PlayerId): boolean {
  for (const player of state.players) {
    for (const card of player.base) {
      if (
        card.controllerId === controllerId &&
        isUnitInstance(card) &&
        !card.hidden &&
        cardTagsOf(card).includes("Poro")
      ) {
        return true;
      }
    }
  }
  for (const bf of state.battlefields) {
    for (const unit of bf.units) {
      if (
        unit.controllerId === controllerId &&
        isUnitInstance(unit) &&
        !unit.hidden &&
        cardTagsOf(unit).includes("Poro")
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Patched Porobot — ven-058-166 (Vendetta #058, Common, Mind). Unit.
 * Printed: "(I enter exhausted.) When you play me, if you control 3 or more
 * other gear, draw 1." Data: 2 Energy, Might 2, no Power.
 *
 * The "(I enter exhausted.)" reminder is the DEFAULT entry state (143.4) and
 * needs no flag. The Unit Gear excludes itself from the friendly Gear count. The draw
 * is choice-free, so the trigger auto-finalizes (402 / 340.1).
 */
export const PatchedPorobot: CardDefinition = {
  entityId: PATCHED_POROBOT_ENTITY_ID,
  name: "Patched Porobot",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "gear", "draw", "burnout"],
  supportNotes: [],
  ruleBasis:
    "ven-058-166; 'When you play me, if you control 3 or more other gear, " +
    "draw 1.' — rules 383.4.a/383.4.a.2 (played trigger), 383.2.a.1 " +
    "(conditional), 148.1.a.1/149.1 (Gear on board via gear.ts::friendlyGearCount), " +
    "315.4/431 (draw with Burn Out); 143.4 ('I enter exhausted' = default entry).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "383.4.a / 383.2.a.1 / 431 — 'When you play me, if you control 3 or more other gear, draw 1.'",
      condition: (state, source) => friendlyGearCount(state, source.controllerId, source.instanceId) >= 3,
      resolve: (ctx) => {
        const { state, item, rng } = ctx;
        drawCards(state, item.controllerId, 1, rng);
        ctx.log("Patched Porobot: controls 3+ gear — draws 1 (with Burn Out, 431)");
      },
    },
  ],
};

/**
 * Poro Herder — ogn-061-298 (Origins #061, Uncommon, Calm). Unit.
 * Printed: "When you play me, if you control a Poro, buff me and draw 1.
 * (If I don't have a buff, I get a +1 Might buff.)" Data: 3 Energy, 1 Calm
 * Power, Might 3.
 *
 * "buff me" is the [Buff] resource (823.1.b): +1 Might while on board, never
 * stacking. "if you control a Poro" reads the Poro Tag through
 * cost-modification.ts::cardTagsOf (printed tags + token tags). Choice-free →
 * auto-finalized. The self-buff guards 383.2.c.2: if the source left the Board
 * before resolution there is nothing to buff (the draw still happens — the two
 * instructions are independent, 158.1).
 */
export const PoroHerder: CardDefinition = {
  entityId: PORO_HERDER_ENTITY_ID,
  name: "Poro Herder",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "buff", "draw", "burnout"],
  supportNotes: [],
  ruleBasis:
    "ogn-061-298; 'When you play me, if you control a Poro, buff me and draw " +
    "1.' — rules 383.4.a/383.4.a.2 (played trigger), 383.2.a.1 (conditional: " +
    "control a Poro via the Poro Tag), 143.2.c/823.1.b (buff me = +1 Might " +
    "buff, no stacking), 315.4/431 (draw with Burn Out); 131.2/131.3/163.2 " +
    "(3 Energy + 1 Calm Power).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "383.4.a / 383.2.a.1 / 143.2.c / 431 — 'When you play me, if you control a Poro, buff me and draw 1.'",
      condition: (state, source) => controlsPoro(state, source.controllerId),
      resolve: (ctx) => {
        const { state, item, rng } = ctx;
        // 383.2.c.2: only buff if the source is still a Board Unit.
        const self = findUnit(state, item.instanceId);
        if (self !== undefined && isUnitInstance(self) &&
            (self.zone === "base" || self.zone === "battlefield")) {
          const buffed = buffUnit(state, self.instanceId, appliedByItem(item));
          ctx.log(
            buffed
              ? "Poro Herder: controls a Poro — buffed itself (+1 Might)"
              : "Poro Herder: controls a Poro — already had a buff (no stacking)",
          );
        } else {
          ctx.log("Poro Herder: source is no longer a Board Unit — nothing to buff");
        }
        drawCards(state, item.controllerId, 1, rng);
        ctx.log("Poro Herder: controls a Poro — draws 1 (with Burn Out, 431)");
      },
    },
  ],
};

/**
 * Register the B3b simple-trigger Units (idempotent; module side effect, like
 * every other cards-*.ts batch). These are playable Units, so they enter the
 * GLOBAL registry (`registerCard`) and `allCardDefinitions()` grows by 2.
 */
export function registerB3bTriggerUnits(): void {
  if (getCardDefinition(PATCHED_POROBOT_ENTITY_ID) === undefined) {
    registerCard(PatchedPorobot);
  }
  if (getCardDefinition(PORO_HERDER_ENTITY_ID) === undefined) {
    registerCard(PoroHerder);
  }
}

registerB3bTriggerUnits();
