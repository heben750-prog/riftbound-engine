import type { CardDefinition, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition } from "./carddefs.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { addXpEffect, drawCards } from "./effects.js";
import { implicitTarget } from "./card-effects-spec.js";
import { registerBclassSource } from "./cards-bclass-bind.js";

export const R82_CROWD_FAVORITE_ENTITY_ID = "Crowd Favorite::Unit";
export const R82_VI_DESTRUCTIVE_ENTITY_ID = "Vi Destructive::Unit";
export const R82_PORO_SNAX_ENTITY_ID = "Poro Snax::Gear";

function crowdFavoriteHunt(when: "conquered" | "held"): TriggeredAbilityDefinition {
  const verb = when === "conquered" ? "conquer" : "hold";
  const rule = when === "conquered"
    ? "471.1/473.2.a/383.4.c"
    : "471.2/473.2.b/383.4.d";
  return {
    when,
    keyword: "hunt",
    ruleBasis: `${rule} (Hunt: when I ${verb}, gain 1 XP)`,
    resolve: (ctx) => {
      addXpEffect(ctx.state, ctx.item.controllerId, 1);
      ctx.log(`Crowd Favorite: ${verb}; controller gains 1 XP (Hunt)`);
    },
  };
}

export const CrowdFavoriteR82: CardDefinition = {
  entityId: R82_CROWD_FAVORITE_ENTITY_ID,
  name: "Crowd Favorite",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["buff", "xp", "hunt", "triggered-ability"],
  supportNotes: [],
  ruleBasis:
    "unl-102-219; [Hunt] (823.1, 471.1/473.2.a/383.4.c, 471.2/473.2.b/383.4.d, 730.1); " +
    "Spend 2 XP: [Buff] me (377.1/377.3, 204.1.b, 203.1, 730.2, 823.1.b, 143.2.c).",
  resolve: () => {},
  triggeredAbilities: [crowdFavoriteHunt("conquered"), crowdFavoriteHunt("held")],
};

export const ViDestructiveR82: CardDefinition = {
  entityId: R82_VI_DESTRUCTIVE_ENTITY_ID,
  name: "Vi Destructive",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requires: ["ganking", "recycle", "temporary-modifier"],
  supportNotes: [],
  ruleBasis:
    "ogn-036-298; [Ganking] (810.1/144.4.c); Recycle 1 from your trash (377.1/377.3, " +
    "203.1, 417.1/417.1.a/416.1.c); give me +1 Might this turn (143.2.c/317.2.c).", // RULE-DELETED-IN-1.5: 待语义复核
  resolve: () => {},
};

export const PoroSnaxR82: CardDefinition = {
  entityId: R82_PORO_SNAX_ENTITY_ID,
  name: "Poro Snax",
  cardType: "Gear",
  cost: { energy: 1, powerAmount: 1, powerDomain: "Calm" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Calm" },
    equippable: false,
  },
  targets: [],
  requires: ["draw", "kill", "power-payment", "triggered-ability"],
  supportNotes: ["activated-ability-rng-context"],
  ruleBasis:
    "sfd-046-221; Gear enters its controller's Base Ready (148.1.a.1/149.1); " +
    "when you play this, draw 1 (383.4.a/383.4.a.2, 315.4/431); " +
    "1 Energy, 1 Calm Power, exhaust, Kill this: Draw 1 (377.1/377.3, 203.1, " +
    "356/163.1/163.2, 143.3, 429.2, 315.4/431).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis: "sfd-046-221; when you play this, draw 1 (383.4.a/383.4.a.2, 315.4/431).",
      resolve: (ctx) => {
        drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log("Poro Snax: drew 1 card when played");
      },
    },
  ],
};

export function registerR82Activated(): void {
  for (const definition of [CrowdFavoriteR82, ViDestructiveR82, PoroSnaxR82]) {
    if (!hasCardDefinition(definition.entityId)) registerBclassSource("global", definition);
  }

  if (activatedAbilitiesOf(R82_CROWD_FAVORITE_ENTITY_ID).length === 0) {
    registerActivatedAbilities(R82_CROWD_FAVORITE_ENTITY_ID, [
      {
        costXp: 2,
        effectText: "Spend 2 XP: [Buff] me.",
        effects: [{ op: "buff", target: implicitTarget("self", "me") }],
      },
    ]);
  }

  if (activatedAbilitiesOf(R82_VI_DESTRUCTIVE_ENTITY_ID).length === 0) {
    registerActivatedAbilities(R82_VI_DESTRUCTIVE_ENTITY_ID, [
      {
        costRecycleFromTrash: 1,
        effectText: "Recycle 1 from your trash: Give me +1 Might this turn.",
        effects: [{ op: "modifyMight", target: implicitTarget("self", "me"), amount: 1, duration: "untilEndOfTurn" }],
      },
    ]);
  }

}
