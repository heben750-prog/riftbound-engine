/** Round 44 WP-C: Shadow (unl-194-219) activated ability. */
import type { GameState } from "./types.js";
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { registerActivatedAbilities } from "./activated.js";
import { stunUnit } from "./stun.js";
import { isMistargeted } from "./targeting-immunity.js";
import { appliedByActivated } from "./seam-events-s1.js";

export const SHADOW_ENTITY_ID = "Shadow::Unit";

export const Shadow: CardDefinition = {
  entityId: SHADOW_ENTITY_ID,
  name: "Shadow",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Calm" },
  entersReadyIf: "played-to-battlefield",
  targets: [],
  requires: [],
  supportNotes: [],
  ruleBasis: "unl-194-219; activated ability rules 377.1/377.3; Stun 424.1. CardInstance supplies Might 3 and domains Calm/Chaos.",
  resolve: () => {},
};

function chainTargets(state: GameState, instanceId: string): string[] {
  const item = [...state.chain].reverse().find((candidate) =>
    candidate.instanceId === instanceId && candidate.itemType === "activatedAbility",
  );
  return [...(item?.targetInstanceIds ?? [])];
}

export function registerShadowAbilities(): void {
  if (registered) return;
  registered = true;
  registerActivatedAbilities(SHADOW_ENTITY_ID, [
    {
      actionTimed: true,
      costEnergy: 1,
      costPower: { amount: 1, domain: "Universal" },
      costExhaust: true,
      targets: [{ kind: "unit", scope: "enemy", filter: "attacking-here" }],
      effectText: "[Stun] an enemy unit attacking here.",
      resolve: (ctx) => {
        const target = ctx.targetInstanceIds?.[0] ?? chainTargets(ctx.state, ctx.instanceId)[0];
        if (target === undefined) throw new Error("Shadow activated ability resolved without its target");
        // 359.3.e.5: target became illegal (immune) at resolution -> skip, not an error.
        if (isMistargeted(target)) {
          ctx.log("Shadow: target illegal at resolution; Stun skipped (359.3.e.5)");
          return;
        }
        stunUnit(ctx.state, target, appliedByActivated(ctx));
        ctx.log(`Shadow: Stunned ${target} (424.1)`);
      },
    },
  ]);
}

let registered = false;

export function registerActivatedExtraCards(): void {
  if (!hasCardDefinition(SHADOW_ENTITY_ID)) registerCard(Shadow);
  registerShadowAbilities();
}

registerActivatedExtraCards();
