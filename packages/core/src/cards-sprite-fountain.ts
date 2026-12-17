/**
 * Sprite Fountain — unl-078-219 (Unleashed #78, Uncommon, Mind). Gear.
 *
 * Printed text (verbatim, rules text of the pinned printing):
 *   "[Temporary] (Kill this at the start of its controller's Beginning Phase,
 *    before scoring.)
 *    When you play this, play a ready 3 [M] Sprite unit token with [Temporary]
 *    to your base.
 *    [Deathknell][>] Repeat this gear's play effect. (When this dies, get the
 *    effect.)"
 *
 * Data (canonical-1110.json, entityId "Sprite Fountain::Gear"): 2 Energy,
 * 1 Mind Power, Mind domain, no Might (Gear).
 *
 * Implemented: the whole printed text.
 *  - [Temporary]: the definition flag `temporary: true`. turn.ts
 *    `removeTemporaryPermanents` kills it in the controller's Beginning Step,
 *    before scoring (816.1.b / 315.2.a). The same pre-existing path as
 *    Petricite Monument — no new Temporary machinery.
 *  - "When you play this, play a ready 3 Might Sprite unit token with
 *    [Temporary] to your base": the `played` Play Effect (383.4.a.2) calls the
 *    shared creation primitive `createToken` with the `Sprite::ready-temporary`
 *    variant (tokens.ts), placed in Base (440.1/440.2).
 *  - "[Deathknell][>] Repeat this gear's play effect": the shared
 *    `deathknellAbility` frame (cards-deathknell.ts). Its effect is the SAME
 *    function as the Play Effect, so the Repeat is "run the printed play effect
 *    again" and not an event copy. The death itself is the real path:
 *    gear.ts::killGear raises a `died` snapshot for any non-token Gear whose
 *    definition declares a `died` ability (383.2.c / 428.2), and triggers.ts
 *    resolves it through the ordinary Chain (340.1) for the controller at death
 *    (383.3.a).
 *
 * Rules notes:
 *  - 383.1.b: one death = one Deathknell trigger.
 *  - 816.1.b: the Gear's own Temporary kill is a kill, i.e. a death (148.1.a.4 /
 *    428.2), so its Deathknell also triggers when it expires in the Beginning
 *    Phase. The replacement token it creates is created after the Temporary
 *    sweep has already run, so it survives that sweep and expires in the next
 *    controller's Beginning Phase.
 *  - 440.1/440.2 + 182/183/440.4.a: the token is created directly in Base and
 *    its owner and controller are the effect's controller.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { deathknellAbility } from "./cards-deathknell.js";
import { SPRITE_READY_SPEC } from "./cards-token.js";
import { playToken } from "./actions.js";

export const SPRITE_FOUNTAIN_ENTITY_ID = "Sprite Fountain::Gear";

/**
 * The printed Play Effect: "play a ready 3 Might Sprite unit token with
 * [Temporary] to your base." Shared by the `played` Play Effect and by the
 * [Deathknell] Repeat, so a Repeat is the same instruction executed again.
 */
function playSpriteToBase(ctx: ResolveContext, label: string): void {
  const token = playToken(ctx.state, {
    specId: SPRITE_READY_SPEC,
    controllerId: ctx.item.controllerId,
    location: "base",
  });
  ctx.log(
    `${label}: created ${token.entityId} ${token.instanceId} ready with [Temporary] at Base ` +
      `(controller ${token.controllerId})`,
  );
}

export const SpriteFountain: CardDefinition = {
  entityId: SPRITE_FOUNTAIN_ENTITY_ID,
  name: "Sprite Fountain",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 1, powerDomain: "Mind" },
  // [Temporary] (816): killed at the controller's Beginning Phase, before scoring.
  temporary: true,
  gear: {
    mightBonus: 0,
    // No printed Equip. Placeholder only to satisfy the Gear play path; 99
    // Energy is unreachable in normal play, so no illegal Equip is offered.
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Mind" },
    // Never Equipment — excluded from [Weaponmaster] (same as other non-equip Gear).
    equippable: false,
  },
  targets: [],
  requires: ["gear", "temporary-keyword", "deathknell", "triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "unl-078-219; '[Temporary]; When you play this, play a ready 3 [M] Sprite " +
    "unit token with [Temporary] to your base.; [Deathknell][>] Repeat this " +
    "gear's play effect.' — 816.1.b (Temporary kill before scoring), 383.4.a.2 " +
    "(played), 383.1.b / 383.2.c / 383.3.a / 428.2 (Deathknell on a killed " +
    "Gear), 340.1 (ordinary FEPR), 440.1/440.2 (token created directly in Base), " +
    "182/183/440.4.a (owner/controller), 187.2/184.1/816 (ready Sprite with " +
    "Temporary).",
  resolve: () => {
    throw new Error(
      "Sprite Fountain::Gear has no chain-resolve path (gear; play effects are triggered abilities)",
    );
  },
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "unl-078-219 — 'When you play this, play a ready 3 [M] Sprite unit token " +
        "with [Temporary] to your base.' (383.4.a.2, 440.1/440.2, 187.2, 184.1, 816)",
      resolve: (ctx: ResolveContext) => {
        playSpriteToBase(ctx, "Sprite Fountain: play");
      },
    },
    deathknellAbility(
      (ctx: ResolveContext) => {
        // 383.3.a: the controller at death (snapshot on the ChainItem).
        playSpriteToBase(ctx, "Sprite Fountain: Deathknell repeat");
      },
      "unl-078-219 — '[Deathknell][>] Repeat this gear's play effect.' " +
        "(383.1.b, 383.2.c, 383.3.a, 428.2, 340.1, 440.1/440.2, 187.2, 816)",
    ),
  ],
};

export function registerSpriteFountain(): void {
  if (!hasCardDefinition(SpriteFountain.entityId)) {
    registerCard(SpriteFountain);
  }
}

registerSpriteFountain();
