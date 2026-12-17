/**
 * Round 54 — real `[Legion]` consumers.
 *
 * Rule basis: `[Legion]` = "Get the effect if you've played another card this
 * turn." The condition reads the per-turn ledger in `legion.ts`
 * (`PlayerState.cardsPlayedThisTurn`, migrated in this round because R53 proved
 * the old state could not derive it — `unitPlayed` only lives in a temporary
 * trigger buffer and `ChainItem` cannot be read back after leaving the chain).
 *
 * Vanguard Captain (opp-218-298) — full closure:
 *   "[Legion] — When you play me, play two 1 [M] Recruit unit tokens here."
 *   The `when you play me` Play Effect is the trigger frame; the Legion branch
 *   creates two tokens through `tokens.ts::createToken` (no bespoke token code).
 *
 * Undying Legion (unl-025-219) — FULL:
 *   "[Legion][>] You may play me from your trash for [3][Fury]."
 *   The alternate play is `playFromTrash` action (play-from-trash.ts).
 *   `trashPlayCost` carries the printed cost: 3 Energy + 1 Fury Power.
 *   The Legion condition is evaluated inside `playFromTrashSupport` against
 *   `currentInstanceId` so the card itself is excluded from "another card".
 */
import { hasCardDefinition, registerCard, type CardDefinition } from "./carddefs.js";
import { playToken } from "./actions.js";
import { legionConditionMet } from "./legion.js";
import { RECRUIT_SPEC, hereLocation } from "./cards-token.js";

export const VANGUARD_CAPTAIN_ENTITY_ID = "Vanguard Captain::Unit";
export const UNDYING_LEGION_ENTITY_ID = "Undying Legion::Unit";

export const VanguardCaptain: CardDefinition = {
  entityId: VANGUARD_CAPTAIN_ENTITY_ID,
  name: "Vanguard Captain",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "token-create", "legion"],
  supportNotes: [],
  ruleBasis:
    "opp-218-298; '[Legion] — When you play me, play two 1 [M] Recruit unit " +
    "tokens here.'; 135.2.e.7.a (Legion reads whether another card was played " +
    "this turn), 440.1/440.2 (tokens enter the source's location), 187.1 " +
    "(1-Might Recruit).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      condition: (state, source) => legionConditionMet(state, source.controllerId, source.instanceId),
      resolve: (ctx) => {
        for (let i = 0; i < 2; i += 1) {
          const location = hereLocation(ctx.state, ctx.item.instanceId, "Vanguard Captain");
          if (location === undefined) return;
          const token = playToken(ctx.state, {
            specId: RECRUIT_SPEC,
            controllerId: ctx.item.controllerId,
            location,
          });
          if (!token) return;
          ctx.log(
            `Vanguard Captain: [Legion] created ${token.entityId} ${token.instanceId} ` +
              `(controller ${token.controllerId})`,
          );
        }
      },
      ruleBasis:
        "opp-218-298 — '[Legion] When you play me, play two 1 [M] Recruit unit " +
        "tokens here.'",
    },
  ],
};

export const UndyingLegion: CardDefinition = {
  entityId: UNDYING_LEGION_ENTITY_ID,
  name: "Undying Legion",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["legion", "play-source-zone-trash"],
  supportNotes: [],
  ruleBasis:
    "unl-025-219; '[Legion][>] You may play me from your trash for [3][Fury].' " +
    "Implemented via `playFromTrash` action (play-from-trash.ts). Legion condition " +
    "checked in `playFromTrashSupport` (rule 135.2.e.7.a / 727.1.b). Cost: " +
    "3 Energy + 1 Fury Power (trashPlayCost). Printed base cost 3 Energy / hand play.",
  // The printed alternate trash-play cost: 3 Energy + 1 Fury Power.
  // Replaces the base cost ONLY for the playFromTrash path (135.2.e.7.a).
  trashPlayCost: { energy: 3, powerAmount: 1, powerDomain: "Fury" },
  resolve: () => {},
};

export function registerLegionCards(): void {
  if (!hasCardDefinition(VanguardCaptain.entityId)) registerCard(VanguardCaptain);
  if (!hasCardDefinition(UndyingLegion.entityId)) registerCard(UndyingLegion);
}

// Registering on import mirrors every other card module (cards-token.ts, …).
registerLegionCards();
