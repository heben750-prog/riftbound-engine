/**
 * LEGEND-14 — Hexplosives Expert (Legend, canonical `Hexplosives Expert::Legend`; printing rad-141-167).
 *
 *   ":rb_energy_1::rb_rune_rainbow:, :rb_exhaust:: Play a Bomb gear token to a battlefield.
 *    (It has [Deploy]. When it dies, deal 2 to an enemy there and kill your other Bombs there.)"
 *
 * Status: FULL (pending the LEGEND-14 acceptance run; see the test file). The Bomb body and its [Deathknell]
 * are the existing token modules (tokens.ts `Bomb::Gear`, cards-bomb-token.ts); this file only adds the
 * activation that creates the token.
 *
 * Rule basis:
 *  - 204.1.b / 356 / 163.1: ":rb_energy_1:" is 1 Energy, paid through the existing activated-cost path.
 *  - 163.2.b / 163.2: ":rb_rune_rainbow:" is one Power of any Domain — the engine's "Universal" wildcard
 *    bucket (the same representation Honeyfruit's [A] and every rainbow base cost use).
 *  - 143.3: "[Exhaust]" is the source's own exhaust cost (the Legend is exhausted on activation).
 *  - 174.8 / 174.2.b: a Legend is an activated-ability source only from its Legend Zone.
 *  - 377.1 / 377.3: the ability is an Activated Ability with an effect after the ":" and goes on the Chain.
 *  - 355.10.b / 355.10.d: "to a battlefield" names a Battlefield Location chosen at activation (never a card
 *    target). The choice travels on the Chain item (`ChainItem.battlefieldChoice`) — the same field the
 *    play-time Battlefield choice uses (Short-Fused Ziggs, cards-rad-ziggs.ts).
 *  - 185.2/440.2: the Bomb is played directly to the chosen Battlefield.
 *  - 184.1: the token enters exhausted (the entry state is not printed; Gear default, Bomb::base).
 *  - 182 / 183: the Bomb is controlled by the activating player, who is the Legend's controller.
 *  - 187.12 / 383 (Bomb [Deathknell]): modelled by cards-bomb-token.ts on the Bomb token itself.
 *  - 355.8 / 355.10.d: no legal Battlefield (no Battlefield exists to choose) → no activation is offered.
 */
import { isBattlefieldIndex } from "./battlefield-slot.js";
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities, type ActivatedAbilitySpec } from "./activated.js";
import { playToken } from "./actions.js";

export const HEXPLOSIVES_EXPERT_ENTITY_ID = "Hexplosives Expert::Legend";

/** ":rb_energy_1:" — one Energy (163.1). */
export const HEXPLOSIVES_EXPERT_ENERGY = 1;

/** ":rb_rune_rainbow:" — one Power of any Domain (163.2.b, the "Universal" wildcard bucket). */
export const HEXPLOSIVES_EXPERT_POWER_DOMAIN = "Universal";
export const HEXPLOSIVES_EXPERT_POWER = 1;

/**
 * The Bomb gear token creation spec (tokens.ts TOKEN_CREATION_SPECS, `Bomb::base`). Shared with Ziggs'
 * "play a Bomb gear token to a battlefield" — the same token, created the same way (440.2, 184.1).
 */
export const HEXPLOSIVES_BOMB_SPEC_ID = "Bomb::base";

/**
 * ":rb_energy_1::rb_rune_rainbow:, :rb_exhaust:: Play a Bomb gear token to a battlefield."
 * (204.1.b, 163.1, 163.2.b, 143.3, 355.10.d, 440.2.)
 */
export const hexplosivesExpertPlayBombAbility: ActivatedAbilitySpec = {
  costEnergy: HEXPLOSIVES_EXPERT_ENERGY,
  costPower: { amount: HEXPLOSIVES_EXPERT_POWER, domain: HEXPLOSIVES_EXPERT_POWER_DOMAIN },
  costExhaust: true,
  requiresBattlefieldChoice: true,
  effectText:
    ":rb_energy_1::rb_rune_rainbow:, :rb_exhaust:: Play a Bomb gear token to a battlefield. " +
    "(It has [Deploy]. When it dies, deal 2 to an enemy there and kill your other Bombs there.)",
  resolve: (ctx) => {
    const chosen = ctx.battlefieldChoice;
    // 355.10.d: the Battlefield was chosen at activation and rides on the Chain item. Missing or out of range
    // means a broken hand-off; the engine may not invent a Battlefield, so this fails loud.
    if (!isBattlefieldIndex(ctx.state, chosen)) {
      throw new Error(`Hexplosives Expert: no Battlefield choice on the Chain item (${String(chosen)}) — rule 355.10.d`);
    }
    if (ctx.state.battlefields[chosen] === undefined) {
      throw new Error(`Hexplosives Expert: Battlefield ${chosen} does not exist — rule 355.10.d`);
    }
    const bomb = playToken(ctx.state, {
      specId: HEXPLOSIVES_BOMB_SPEC_ID,
      controllerId: ctx.playerId,
      location: chosen,
    });
    if (!bomb) return;
    ctx.log(`Hexplosives Expert: created Bomb ${bomb.instanceId} at battlefield ${chosen} (355.10.d, 440.2)`);
  },
};

export const HexplosivesExpert: CardDefinition = {
  entityId: HEXPLOSIVES_EXPERT_ENTITY_ID,
  name: "Hexplosives Expert",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["exhaust", "token-create", "battlefield-choice"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: rad-141-167; ':rb_energy_1::rb_rune_rainbow:, :rb_exhaust:: Play a Bomb gear token to a " +
    "battlefield.' — 204.1.b / 356 / 163.1 (Energy cost), 163.2.b (rainbow Power = any Domain), 143.3 ([Exhaust] " +
    "cost), 174.8 / 174.2.b (Legend Zone source), 377.1 / 377.3 (activated ability on the Chain), 355.10.b / " +
    "355.10.d (Battlefield Location choice, never a target), 440.2 / 184.1 (Bomb created at the battlefield, " +
    "entering exhausted), 182 (controller of the created token).",
  resolve: () => {},
};

let registered = false;

/** Register Hexplosives Expert (default registry) with its printed activated ability. Idempotent. */
export function registerLegendBatch14(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(HexplosivesExpert.entityId)) registerCard(HexplosivesExpert);
  if (activatedAbilitiesOf(HEXPLOSIVES_EXPERT_ENTITY_ID).length === 0) {
    registerActivatedAbilities(HEXPLOSIVES_EXPERT_ENTITY_ID, [hexplosivesExpertPlayBombAbility]);
  }
}

registerLegendBatch14();
