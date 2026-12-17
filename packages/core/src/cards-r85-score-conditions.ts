/**
 * Score-condition slice 1 — Trapping Grounds (unl-217-219).
 * "When you conquer here, if you assigned 3 or more excess damage, play a
 * 1 [M] Bird unit token with [Deflect]."
 * 473.2.a (Conquer Score ability), 383.2.a.1 + 467.2.c.4 (excess condition),
 * 440.2 (token created directly at the battlefield), 187.7 (Bird, Deflect).
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerBattlefieldCard } from "./carddefs.js";
import type { ScoreConditionIR } from "./compiled-ir.js";
import { compileScoreCondition } from "./score-conditions.js";
import { playCreatedUnitToken } from "./actions.js";
import { UnsupportedRule } from "./effects.js";
import { registerBclassSource } from "./cards-bclass-bind.js";

export const TRAPPING_GROUNDS_ENTITY_ID = "Trapping Grounds::Battlefield";

export const TRAPPING_GROUNDS_COND: ScoreConditionIR = { kind: "excessAssignedAtLeast", n: 3 };

export const TrappingGrounds: CardDefinition = {
  entityId: TRAPPING_GROUNDS_ENTITY_ID,
  name: "Trapping Grounds",
  cardType: "Battlefield",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Colorless" },
  targets: [],
  requires: ["triggered-ability", "token-create"],
  supportNotes: [],
  ruleBasis:
    "unl-217-219; 'When you conquer here, if you assigned 3 or more excess damage, play a 1 Might " +
    "Bird unit token with [Deflect].' — 473.2.a, 383.2.a.1, 467.2.c.4, 440.2, 187.7",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      condition: compileScoreCondition(TRAPPING_GROUNDS_COND),
      ruleBasis: "unl-217-219 — conquer here + excess>=3 → Bird token (473.2.a, 383.2.a.1, 440.2)",
      targets: [],
      resolve: (ctx: ResolveContext) => {
        const item = ctx.item;
        // "here" = the battlefield that Scored; battlefield sources are `bf:<index>`.
        const index = Number(item.instanceId.split(":")[1]);
        const token = playCreatedUnitToken(ctx.state, {
          tokenEntityId: "Bird::Unit",
          controllerId: item.controllerId,
          location: index,
        });
        if (!token) return;
        ctx.log(`Trapping Grounds: played ${token.entityId} ${token.instanceId} at battlefield ${index} (440.2)`);
      },
    },
  ],
};

/**
 * The Grand Plaza (ogn-293-298 / pr-293a-298) — P2 consumer.
 * "When you hold here, if you have 7+ units here, you win the game."
 * 473.2.b (Hold Score ability), 383.2.a.1 (intervening-if at trigger judgement).
 * PARTIAL by design: the trigger + P2 condition are real, but no verified
 * "win the game" effect entry exists in core, so resolution fails explicitly
 * (UnsupportedRule) rather than inventing a victory path.
 */
export const GRAND_PLAZA_ENTITY_ID = "The Grand Plaza::Battlefield";
export const GRAND_PLAZA_COND: ScoreConditionIR = { kind: "friendlyUnitsAtScoredBf", cmp: ">=", n: 7, excludeSelf: false };

export const TheGrandPlaza: CardDefinition = {
  entityId: GRAND_PLAZA_ENTITY_ID,
  name: "The Grand Plaza",
  cardType: "Battlefield",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Colorless" },
  targets: [],
  requires: ["triggered-ability"],
  supportNotes: ["win-game-not-implemented"],
  ruleBasis:
    "ogn-293-298; 'When you hold here, if you have 7+ units here, you win the game.' — 473.2.b, 383.2.a.1",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      condition: compileScoreCondition(GRAND_PLAZA_COND),
      ruleBasis: "ogn-293-298 — hold here + 7+ units here → win (473.2.b, 383.2.a.1)",
      targets: [],
      resolve: () => {
        throw new UnsupportedRule("win-game", "The Grand Plaza: 'you win the game' effect is not implemented");
      },
    },
  ],
};

export function registerR85ScoreConditionCards(): void {
  if (!hasCardDefinition(GRAND_PLAZA_ENTITY_ID)) registerBclassSource("battlefield", TheGrandPlaza);
  if (!hasCardDefinition(TRAPPING_GROUNDS_ENTITY_ID)) registerBattlefieldCard(TrappingGrounds);
}
