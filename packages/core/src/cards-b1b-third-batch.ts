/**
 * B1b — third triggered-Battlefield batch.
 *
 * Scope: the four Battlefields whose printed text is a Score trigger plus an
 * Effect that reuses an existing primitive. The
 * trigger source is the R2 synthetic `bf:<index>` id (a Battlefield has no
 * CardInstance).
 *
 *   - Treasure Hoard — "When you conquer here, you may pay [1] to play a Gold
 *       gear token exhausted."                                      (sfd-220-221)
 *       → conquer trigger + optional [1] Energy base cost (`cost`) +
 *         tokens.ts::createGearToken("Gold::Gear") (exhausted entry 187.5).
 *   - Sunken Temple  — "When you conquer here with one or more [Mighty] units,
 *       you may pay [1] to draw 1."                                (sfd-218-221)
 *       → conquer trigger + a "… with one or more [Mighty] units" Trigger
 *         Condition (mighty.ts::isMighty over the conquering player's units at
 *         the Battlefield that Scored) + optional [1] Energy cost + draw.
 *
 *   - Vaults of Helia records its unit price increase when the Hold resolves.
 *   - Hall of Legends is registered in cards-r85-conquer-choices.ts.
 *
 * Each registered definition is a metadata/effect CARRIER registered in
 * `battlefieldRegistry` (carddefs.ts), so `getCardDefinition` resolves it while
 * `allCardDefinitions()` — the global playable-card census — is unchanged.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { getCardDefinition, registerBattlefieldCard, registerCardIfNeeded } from "./carddefs.js";
import { drawCards } from "./effects.js";
import { playGearToken } from "./actions.js";
import { isMighty } from "./mighty.js";
import { isUnitInstance } from "./unit-type.js";
import { addTurnUnitPlaySurcharge } from "./cost-modification.js";

export const TREASURE_HOARD_ENTITY_ID = "Treasure Hoard::Battlefield";
export const SUNKEN_TEMPLE_ENTITY_ID = "Sunken Temple::Battlefield";
export const HALL_OF_LEGENDS_ENTITY_ID = "Hall of Legends::Battlefield";
export const VAULTS_OF_HELIA_ENTITY_ID = "Vaults of Helia::Battlefield";

/** Battlefields are never played: they print no cost. 0 is the inert placeholder. */
const BATTLEFIELD_COST = { energy: 0, powerAmount: 0, powerDomain: "Colorless" };

/**
 * Treasure Hoard — sfd-220-221 (Spiritforged #220, Uncommon, Colorless).
 * Text: "When you conquer here, you may pay [1] to play a Gold gear token
 * exhausted."
 *
 * The "you may pay [1]" is an optional ability base cost (403.1.b.1 / 405.1):
 * `cost: { energy: 1 }` is answered by `chooseTriggerCost` (pay [1] Energy) and
 * the Effect — play one Gold gear token exhausted (187.5) — runs only when it
 * is paid. The token is created through `createGearToken` with the canonical
 * "Gold::Gear" body and its default exhausted entry (`ready` omitted ⇒ 187.5),
 * placed directly into the controller's Base (440.2). Declining (pay:false)
 * removes the item without creating a token.
 */
export const TreasureHoard: CardDefinition = {
  entityId: TREASURE_HOARD_ENTITY_ID,
  name: "Treasure Hoard",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "sfd-220-221 (cards-20260909 / official-gallery-20261031); 'When you " +
    "conquer here, you may pay [1] to play a Gold gear token exhausted.' — " +
    "473.2.a (Conquer Score ability), 403.1.b.1/405.1 ([1] Energy optional " +
    "ability cost), 440.1/440.2 (Gold gear token created directly into Base), " +
    "187.5 (Gold gear token, exhausted entry), 182/183 (owner/controller)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      ruleBasis:
        "sfd-220-221 — 'When you conquer here, you may pay [1] to play a Gold " +
        "gear token exhausted.' (rules 473.2.a, 403.1.b.1/405.1, 440.1/440.2, 187.5)",
      cost: { energy: 1, powerAmount: 0, powerDomain: "Colorless" },
      resolve: (ctx: ResolveContext) => {
        const token = playGearToken(ctx.state, {
          tokenEntityId: "Gold::Gear",
          controllerId: ctx.item.controllerId,
          location: "base",
        });
        ctx.log(
          `Treasure Hoard: conquer — paid [1]; controller ${ctx.item.controllerId} ` +
            `played Gold gear token ${token.instanceId} at Base exhausted (473.2.a / 187.5)`,
        );
      },
    },
  ],
};

/**
 * Sunken Temple — sfd-218-221 (Spiritforged #218, Uncommon, Colorless).
 * Text: "When you conquer here with one or more [Mighty] units, you may pay
 * [1] to draw 1."
 *
 * The "with one or more [Mighty] units" clause is part of the Trigger
 * Condition (383.2.a.1): it is fulfilled only when the conquering player
 * (383.4.c.2.b) has at least one Mighty Unit present at the Battlefield that
 * Scored. Mighty is the live 5+ effective Might predicate (mighty.ts::isMighty
 * / 708, 710), read over the Battlefield's Units — the conquering force remains
 * at the Battlefield after a combat Conquer, so the read is correct at
 * condition-evaluation time. The "you may pay [1]" is an optional ability base
 * cost (404.1.b.1 / 405.1); the Effect — draw 1 (414) — runs only when paid.
 */
export const SunkenTemple: CardDefinition = {
  entityId: SUNKEN_TEMPLE_ENTITY_ID,
  name: "Sunken Temple",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "mighty", "draw"],
  supportNotes: [],
  ruleBasis:
    "sfd-218-221 (cards-20260909 / official-gallery-20261031); 'When you " +
    "conquer here with one or more [Mighty] units, you may pay [1] to draw 1.' " +
    "— 473.2.a (Conquer Score ability), 383.2.a.1 ('with one or more [Mighty] " +
    "units' is the Trigger Condition), 383.4.c.2.b (the conquering player), " +
    "708/710 ([Mighty] = 5+ current Might on the board), " +
    "403.1/404.1.b.1/405.1 ([1] Energy optional ability cost), 414 (draw)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      ruleBasis:
        "sfd-218-221 — 'When you conquer here with one or more [Mighty] units, " +
        "you may pay [1] to draw 1.' (rules 473.2.a, 383.2.a.1, 383.4.c.2.b, " +
        "708/710, 403.1/404.1.b.1/405.1, 414)",
      condition: (state, _source, event) => {
        if (event?.kind !== "conquered") return false;
        const bf = state.battlefields[event.battlefieldIndex];
        if (!bf) return false;
        return bf.units.some(
          (u) =>
            u.controllerId === event.playerId &&
            isUnitInstance(u) &&
            !u.hidden &&
            isMighty(state, u),
        );
      },
      cost: { energy: 1, powerAmount: 0, powerDomain: "Colorless" },
      resolve: (ctx: ResolveContext) => {
        drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log(
          `Sunken Temple: conquer with a [Mighty] unit — paid [1]; controller ` +
            `${ctx.item.controllerId} draws 1 (473.2.a / 431)`,
        );
      },
    },
  ],
};

const vaultsRuleBasis = "unl-219-219 / 473.2.b, 356.3, 317.2.c — When you hold here, your non-token units cost [1] more to play this turn.";

export function registerB1bThirdBatch(): void {
  if (getCardDefinition(TREASURE_HOARD_ENTITY_ID) === undefined) {
    registerBattlefieldCard(TreasureHoard);
  }
  if (getCardDefinition(SUNKEN_TEMPLE_ENTITY_ID) === undefined) {
    registerBattlefieldCard(SunkenTemple);
  }
  registerCardIfNeeded("battlefield", {
    entityId: VAULTS_OF_HELIA_ENTITY_ID, name: "Vaults of Helia", cardType: "Battlefield",
    cost: BATTLEFIELD_COST, targets: [], requires: ["triggered-ability", "cost-modification"], supportNotes: [],
    ruleBasis: vaultsRuleBasis, resolve: () => {},
    triggeredAbilities: [{ when: "held", ruleBasis: vaultsRuleBasis,
      resolve: ({ state, item }) => addTurnUnitPlaySurcharge(state, item.controllerId, 1) }],
  });
}

registerB1bThirdBatch();
