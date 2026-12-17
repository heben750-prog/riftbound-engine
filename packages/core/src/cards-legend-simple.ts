/**
 * Legend registration channel — first slice: two simple Legends.
 *
 *  - Viktor Herald of the Arcane::Legend (opp-265-298) —
 *      ":rb_energy_1:, :rb_exhaust:: Play a 1 :rb_might: Recruit unit token."
 *  - Miss Fortune Bounty Hunter::Legend (opp-267-298) —
 *      ":rb_exhaust:: Give a unit [Ganking] this turn. (It can move from battlefield to battlefield.)"
 *
 * A Legend is a CardDefinition with `cardType: "Legend"` (registered through the
 * ordinary `registerCard` path). It is NOT a second Legend state: the card sits
 * in the Legend Zone as the Champion Legend (174.2.b) and its activated ability
 * is paid and put on the Chain exactly like Lee Sin Blind Monk
 * (cards-r85-legend-unit-activated.ts).
 *
 * Registered ONLY by `registerLegendSimple()`; the index wires it at module load.
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import type { ActivatedAbilitySpec } from "./activated.js";
import { grantKeyword } from "./effects.js";
import { findBoardCard } from "./gear.js";
import { playTokens } from "./actions.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Viktor Herald of the Arcane (Legend) ────────────────────

export const VIKTOR_HERALD_OF_THE_ARCANE_ENTITY_ID = "Viktor Herald of the Arcane::Legend";

export const ViktorHeraldOfTheArcane: CardDefinition = {
  entityId: VIKTOR_HERALD_OF_THE_ARCANE_ENTITY_ID,
  name: "Viktor - Herald of the Arcane",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["token-create", "activated-ability"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: opp-265-298; ':rb_energy_1:, :rb_exhaust:: Play a 1 :rb_might: Recruit unit token.' — " +
    "174.8 / 377.1 / 377.3 (Legend Activated Ability), 174.2.b / 384.2 (Legend Zone source), " +
    "203.1 (cost before effect), 143.3 / 416.2 ([E] cost: source must be Ready), " +
    "440.1 / 440.2 (token created into the named zone), 187.1 (1-Might Recruit body), 182 / 183 (owner and controller of a created token).",
  resolve: () => {},
};

/**
 * Viktor ability #0 — `[1 Energy], [Exhaust]: Play a 1 [M] Recruit unit token.`
 * The token is played to the activating player's Base (440.1 / 440.2).
 */
function viktorRecruitAbility(): ActivatedAbilitySpec {
  return {
    costEnergy: 1,
    costExhaust: true,
    effectText: ":rb_energy_1:, :rb_exhaust:: Play a 1 :rb_might: Recruit unit token.",
    resolve: (ctx) => {
      const [token] = playTokens(ctx.state, {
        specId: "Recruit::base",
        controllerId: ctx.playerId,
        location: "base",
        count: 1,
      });
      ctx.log(
        `Viktor Herald of the Arcane: played a 1 Might Recruit token ${token?.instanceId ?? "?"} for player ${ctx.playerId} (440.1 / 440.2, 187.1)`,
      );
    },
  };
}

// ─── Miss Fortune Bounty Hunter (Legend) ─────────────────────

export const MISS_FORTUNE_BOUNTY_HUNTER_ENTITY_ID = "Miss Fortune Bounty Hunter::Legend";

export const MissFortuneBountyHunter: CardDefinition = {
  entityId: MISS_FORTUNE_BOUNTY_HUNTER_ENTITY_ID,
  name: "Miss Fortune - Bounty Hunter",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["ganking", "targeting", "activated-ability", "exhaust"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: opp-267-298; ':rb_exhaust:: Give a unit [Ganking] this turn. (It can move from " +
    "battlefield to battlefield.)' — 174.8 / 377.1 / 377.3 (Legend Activated Ability), 174.2.b / 384.2 " +
    "(Legend Zone source), 143.3 / 416.2 ([E] cost), 355.9.a.1 (a unit target), 403.2 (target gone " +
    "before resolution: nothing happens), 810 / 144.4.c (granted Ganking), 801.3 / 317.2.c ('this turn' expiry).",
  resolve: () => {},
};

/**
 * Miss Fortune ability #0 — `[Exhaust]: Give a unit [Ganking] this turn.`
 * The target is a unit anywhere on the board (355.9.a.1, "a unit").
 */
function missFortuneGankingAbility(): ActivatedAbilitySpec {
  return {
    costExhaust: true,
    targets: [{ kind: "unit", scope: "any", location: "board" }],
    effectText: ":rb_exhaust:: Give a unit [Ganking] this turn. (It can move from battlefield to battlefield.)",
    resolve: (ctx) => {
      const targetId = ctx.targetInstanceIds?.[0];
      if (targetId === undefined) {
        throw new Error("Miss Fortune Bounty Hunter: ganking ability resolved without a target (355.9)");
      }
      // 403.2: a target that left the board before resolution is no longer legal.
      const live = findBoardCard(ctx.state, targetId);
      if (!live || !isUnitInstance(live) || (live.zone !== "base" && live.zone !== "battlefield")) {
        ctx.log(`Miss Fortune Bounty Hunter: target ${targetId} left the board — nothing happens (403.2)`);
        return;
      }
      grantKeyword(ctx.state, targetId, "Ganking", "untilEndOfTurn", MISS_FORTUNE_BOUNTY_HUNTER_ENTITY_ID, ctx.instanceId);
      ctx.log(`Miss Fortune Bounty Hunter: ${targetId} gains [Ganking] this turn (810 / 144.4.c)`);
    },
  };
}

let registered = false;

/**
 * Register the simple Legends with their activated abilities. Idempotent.
 * Called once from the index wiring point.
 */
export function registerLegendSimple(): void {
  if (registered) return;
  registered = true;
  for (const definition of [ViktorHeraldOfTheArcane, MissFortuneBountyHunter]) {
    if (!hasCardDefinition(definition.entityId)) registerCard(definition);
  }
  if (activatedAbilitiesOf(VIKTOR_HERALD_OF_THE_ARCANE_ENTITY_ID).length === 0) {
    registerActivatedAbilities(VIKTOR_HERALD_OF_THE_ARCANE_ENTITY_ID, [viktorRecruitAbility()]);
  }
  if (activatedAbilitiesOf(MISS_FORTUNE_BOUNTY_HUNTER_ENTITY_ID).length === 0) {
    registerActivatedAbilities(MISS_FORTUNE_BOUNTY_HUNTER_ENTITY_ID, [missFortuneGankingAbility()]);
  }
}
