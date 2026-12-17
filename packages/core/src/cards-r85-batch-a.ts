/**
 *
 * Darius - Hand of Noxus (ogn-253-298 / opp-253-298 / ogn-302-298), Legend, Fury+Order:
 *   "[Exhaust]: [Reaction], [Legion] — [Add] [1]. (Abilities that add resources can't be reacted
 *    to. Get the effect if you've played a card this turn.)"
 *  - Activated Legend ability (174.8 / 376) from the Legend Zone; [Exhaust] is the whole cost (143.3).
 *  - Add (430.1 / 430.2): resolves as soon as finalized, NO Chain item, Priority/Focus never pass
 *    -> `resolvesImmediately`. "Abilities that add resources can't be reacted to" is therefore
 *    structural: nothing is ever on the Chain for an opponent to respond to.
 *  - printed [Reaction] = BOTH permissions, carried by two fields (activated.ts): `reactionTag`
 *    (430.3 Add-reaction payment window) and `reactionTimed` (813.1.c.2 Closed-State timing).
 *  - FWBG-6 assumptions (RULE_UNKNOWN, not conclusions — see tests/fwbg6-reaction-proof.test.ts):
 *    R-1 whether an immediate Add counts as "adding to the Chain" — the engine treats it as NOT
 *    (no Chain item). R-2 whether `[Reaction], [Legion] —` is equivalent to `[Reaction][>]` — the
 *    engine treats the printed [Reaction] as the same two permissions for both forms.
 *  - [Legion] (135.2.e.7.a): the EFFECT is gated, not the activation. The cost ([Exhaust]) is paid
 *    either way; the Add happens only if the controller has played a card this turn
 *    (legion.ts::legionConditionMet, read live at resolution). Without it the activation is a
 *    logged no-op that still exhausts the Legend — never an invented Add.
 *
 * Shepherd's Heirloom (unl-158-219), Gear, 2 Energy Order:
 *   "When you play this, gain 1 XP.  [Equip] — Spend 1 XP"
 *  - #1 383.4.a.2 Play Effect (`when: "played"`): gain 1 XP via effects.ts::addXpEffect (the
 *    controller of the trigger, i.e. the player who played it).
 *  - #2 [Equip] 818.1.c.2 with an XP cost: `gear.equipXp = 1` (carddefs.ts), paid by
 *    additional-cost.ts::payAdditionalXp (730.2 reduce the XP marked on the Player) inside the
 *    ONE Equip path (validate / enumerate / apply share the same gate). Equip has no Energy/Power
 *    component, so `equipCost` is the zero placeholder. 0 XP => Equip is neither offered nor
 *    accepted and nothing is paid. The Gear grants no Might (no printed bonus).
 *
 * Registered by `registerR85BatchA()` (idempotent), wired from cards-real.ts.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import type { ActivatedAbilitySpec } from "./activated.js";
import { addEnergyEffect, addXpEffect } from "./effects.js";
import { legionConditionMet } from "./legion.js";

// ─── Darius - Hand of Noxus (Legend) ─────────────────────────

export const DARIUS_HAND_OF_NOXUS_ENTITY_ID = "Darius Hand of Noxus::Legend";

/** Legend carrier (no printed play cost); `cardType: "Other"` as for the other Legend definitions. */
export const DariusHandOfNoxus: CardDefinition = {
  entityId: DARIUS_HAND_OF_NOXUS_ENTITY_ID,
  name: "Darius - Hand of Noxus",
  cardType: "Other",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["exhaust", "add-resource", "legion"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ogn-253-298; '[Exhaust]: [Reaction], [Legion] — [Add] [1]. (Abilities that add " +
    "resources can't be reacted to. Get the effect if you've played a card this turn.)' — 174.8 / 376 " +
    "(Legend Activated Ability), 143.3 / 416.2 ([E] cost), 430.1 / 429.2 (Add resolves as soon as " +
    "finalized, no Chain item), 431.3 / 430.3 (printed [Reaction] = Add-reaction payment window), " +
    "813.1.c.2 (Reaction timing), 135.2.e.7.a ([Legion]).",
  resolve: () => {},
};

function dariusAddAbility(): ActivatedAbilitySpec {
  return {
    costExhaust: true,
    resolvesImmediately: true, // 430.2: no Chain item => it cannot be reacted to
    reactionTag: true, // 430.3
    reactionTimed: true, // 813.1.c.2
    effectText:
      "[Exhaust]: [Reaction], [Legion] — [Add] [1]. (Abilities that add resources can't be reacted to. " +
      "Get the effect if you've played a card this turn.)",
    resolve: (ctx) => {
      // 135.2.e.7.a: read live at resolution; the cost was already paid.
      if (!legionConditionMet(ctx.state, ctx.playerId)) {
        ctx.log(
          `Darius Hand of Noxus: [Legion] not met (no card played this turn) — no Add for player ${ctx.playerId}`,
        );
        return;
      }
      addEnergyEffect(ctx.state, ctx.playerId, 1);
      ctx.log(
        `Darius Hand of Noxus: [Legion] met — Added 1 Energy to player ${ctx.playerId} (430.1/429.2, 135.2.e.7.a)`,
      );
    },
  };
}

// ─── Shepherd's Heirloom (Gear) ──────────────────────────────

export const SHEPHERDS_HEIRLOOM_ENTITY_ID = "Shepherds Heirloom::Gear";

export const SHEPHERDS_HEIRLOOM_PLAY_XP = 1;
export const SHEPHERDS_HEIRLOOM_EQUIP_XP = 1;

export const ShepherdsHeirloom: CardDefinition = {
  entityId: SHEPHERDS_HEIRLOOM_ENTITY_ID,
  name: "Shepherd's Heirloom",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Order" },
  gear: {
    mightBonus: 2, // Official gallery UNL-158/219 mightBonus.value.id; CR 137.
    // [Equip] — Spend 1 XP: no Energy/Power component (zero placeholder); the XP is `equipXp`.
    equipCost: { energy: 0, powerAmount: 0, powerDomain: "Order" },
    equipXp: SHEPHERDS_HEIRLOOM_EQUIP_XP,
  },
  targets: [],
  requires: ["gear", "equip-attach", "xp", "triggered-ability"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-158-219; 'When you play this, gain 1 XP. [Equip] — Spend 1 XP (Pay the cost: " +
    "Attach this to a unit you control.)' — 383.4.a.2 (Play Effect), 148.1.a.1 (Gear to Base), " +
    "818.1.c.2 ([Equip]), 730.2 (Spend XP: reduce the XP marked on the Player), 203.3 (an unpayable " +
    "cost cannot be activated).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "unl-158-219 — 'When you play this, gain 1 XP.' (383.4.a.2 Play Effect; XP gain = effects.ts::addXpEffect)",
      resolve: (ctx) => {
        addXpEffect(ctx.state, ctx.item.controllerId, SHEPHERDS_HEIRLOOM_PLAY_XP);
        ctx.log(
          `Shepherd's Heirloom: player ${ctx.item.controllerId} gains ${SHEPHERDS_HEIRLOOM_PLAY_XP} XP (383.4.a.2)`,
        );
      },
    },
  ],
};

let registered = false;

/** Idempotent; wired from cards-real.ts (no import-time registration). */
export function registerR85BatchA(): void {
  if (registered) return;
  registered = true;
  for (const def of [DariusHandOfNoxus, ShepherdsHeirloom]) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
  if (activatedAbilitiesOf(DARIUS_HAND_OF_NOXUS_ENTITY_ID).length === 0) {
    registerActivatedAbilities(DARIUS_HAND_OF_NOXUS_ENTITY_ID, [dariusAddAbility()]);
  }
}
