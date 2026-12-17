/**
 * M2 — "trigger an additional time" cards (extra-trigger multiplier, plan B:
 * the collection side copies the queue entry; see triggers.ts::
 * extraTriggerCount / pushTriggerWithExtras).
 *
 *  - Blue Sentinel::Unit (unl-087-219 / jdg-087-219)
 *      "[Shield 2] Your hold effects for holding here trigger an additional
 *       time. When I hold, [Add] [A] at the start of your next Main Phase."
 *  - Detonation Amplifier::Gear (rad-017-167)
 *      "[Deploy] When you play this, you may kill another friendly unit or gear
 *       to draw 1. Friendly [Deathknell] effects here trigger an additional time."
 *  - Karthus Eternal::Unit (ogn-236-298)
 *      "Your [Deathknell] effects trigger an additional time."
 *  - Red Brambleback::Unit (unl-029-219)
 *      "[Accelerate] Your conquer effects for conquering here trigger an
 *       additional time. When I conquer, [Buff] a friendly unit."
 *
 * Rules (core-rules-20261009): 383.3 (a satisfied Condition puts an Ability on
 * the Chain; each additional time is one more independent item), 383.2.c /
 * 383.2.c.2 / 383.2.c.3 (Deathknell is processed just before the source leaves;
 * same-action siblings still see it), 383.4.c.2.b / 383.4.d.2.b (Conquer / Hold
 * effects of Battlefields and Legends reference the Scoring player), 383.4.g.2,
 * 808.1 / 808.1.d.2 ([Deathknell]), 814.1 ([Shield]), 823.1 ([Buff]), 805
 * ([Accelerate]), 830.1 ([Deploy]). Not 383.1.b (that is simultaneous dedupe).
 *
 *  D1 sources accumulate: N sources = original + N copies, copies never re-multiply.
 *  D2 a source dying in the SAME batch (one Cleanup / multi-target Kill) still
 *     counts; a serial Kill (drain in between) does not.
 *  D3/O6 a copy keeps the original event snapshot; its own Chain item, own
 *     targets, own may / cost.
 *  O1 Battlefield- and Legend-sourced conquer / hold effects are multiplied too.
 *     ruling also spends its election after decline for the current turn.
 *     CR 383.3.e.1 / 386.1 cap performances; the election policy is an explicit
 *     S16 public v109-multipliers cases cover all four owners, multiple sources,
 *     independent physical instances and next-turn resets; the old note retires.
 *  O5 Deathknell = printed `keyword: "deathknell"`, token Bomb included.
 *
 * P2-5: Detonation's optional kill-other payment now uses the existing physical
 * payer tuple. The operative election ruling is verified by public cases.
 */
import type { CardDefinition, ResolveContext, TriggerTargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { CardInstance, GameState } from "./types.js";
import { findUnit } from "./effects.js";
import { scheduleDelayedEffect } from "./delayed-effect.js";
import { buffUnit } from "./buffs.js";
import { isShieldUnit, registerShieldValue } from "./shield.js";
import { isAccelerateCard, registerAccelerateCost } from "./accelerate.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

export const BLUE_SENTINEL_ENTITY_ID = "Blue Sentinel::Unit";
export const DETONATION_AMPLIFIER_ENTITY_ID = "Detonation Amplifier::Gear";
export const KARTHUS_ETERNAL_ENTITY_ID = "Karthus Eternal::Unit";
export const RED_BRAMBLEBACK_ENTITY_ID = "Red Brambleback::Unit";

export const M2_EXTRA_TRIGGER_ENTITY_IDS: readonly string[] = [
  BLUE_SENTINEL_ENTITY_ID,
  DETONATION_AMPLIFIER_ENTITY_ID,
  KARTHUS_ETERNAL_ENTITY_ID,
  RED_BRAMBLEBACK_ENTITY_ID,
];

/** A Board Unit (Base or Battlefield), never a facedown card (811.1.c.1). */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (!unit) return undefined;
  if (!isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  if (unit.hidden) return undefined;
  return unit;
}

/** 355.9.a: "a friendly unit" (the source itself is a legal choice — no "another"). */
const friendlyBoardUnit: TriggerTargetSpec = {
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

export const BlueSentinel: CardDefinition = {
  entityId: BLUE_SENTINEL_ENTITY_ID,
  name: "Blue Sentinel",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability"],
  supportNotes: [],
  ruleBasis:
    "unl-087-219 / jdg-087-219; '[Shield 2] Your hold effects for holding here " +
    "trigger an additional time.' — 814.1 (Shield 2), 471.2 / 473.2.b / 383.4.d " +
    "(Hold), 383.3 / 383.4.d.2 (additional trigger = additional Chain item).",
  extraTriggers: [{ kind: "hold", scope: "here" }],
  triggeredAbilities: [{
    when: "held",
    ruleBasis: "391.2 / 316.4 / 430.2 — When I hold, [Add] [A] at the start of your next Main Phase.",
    resolve: ({ state, item }) => {
      scheduleDelayedEffect(state, {
        kind: "addPowerAtNextMain", domain: "Universal", amount: 1, controller: item.controllerId,
        sourceSpell: { entityId: item.entityId, instanceId: item.instanceId },
      });
    },
  }],
  resolve: () => {},
};

export const DetonationAmplifier: CardDefinition = {
  entityId: DETONATION_AMPLIFIER_ENTITY_ID,
  name: "Detonation Amplifier",
  cardType: "Gear",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Fury" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Fury" },
    equippable: false,
  },
  targets: [],
  requires: ["gear", "deploy", "triggered-ability"],
  supportNotes: [],
  ruleBasis:
    "rad-017-167; '[Deploy] … Friendly [Deathknell] effects here trigger an " +
    "additional time.' — 830.1 (Deploy), 808.1 / 808.1.d.2 ([Deathknell]), 383.2.c.3 / 383.3. " +
    "core-20261009: 403.1.b.1 / 405.1 — optional other friendly Unit/Gear Kill is paid at finalization before draw 1.",
  extraTriggers: [{ kind: "deathknell", scope: "here" }],
  resolve: () => {},
  triggeredAbilities: [{
    when: "played", optional: true,
    costWithinInstruction: { kind: "killOtherFriendlyUnitsOrGear", amount: 1 },
    effects: [{ op: "draw", count: 1 }],
    ruleBasis: "core-20261009: rad-017-167 / 403.1.b.1, 405.1, 429, 431 — pay another friendly Unit or Gear, then draw 1.",
  }],
};

export const KarthusEternal: CardDefinition = {
  entityId: KARTHUS_ETERNAL_ENTITY_ID,
  name: "Karthus, Eternal",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability"],
  supportNotes: [],
  ruleBasis:
    "ogn-236-298; 'Your [Deathknell] effects trigger an additional time.' — " +
    "808.1 ([Deathknell]), 383.2.c.3 / 383.3 (additional Chain item per source).",
  extraTriggers: [{ kind: "deathknell", scope: "global" }],
  resolve: () => {},
};

export const RedBrambleback: CardDefinition = {
  entityId: RED_BRAMBLEBACK_ENTITY_ID,
  name: "Red Brambleback",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requires: ["triggered-ability", "buff", "targeting"],
  supportNotes: [],
  ruleBasis:
    "unl-029-219; '[Accelerate] Your conquer effects for conquering here trigger " +
    "an additional time. When I conquer, [Buff] a friendly unit.' — 805 " +
    "(Accelerate), 471.1 / 473.2.a (Conquer), 403.2 (target), 823.1 / 143.2.c " +
    "([Buff]), 383.3 / 383.4.c.2.",
  extraTriggers: [{ kind: "conquer", scope: "here" }],
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      targets: [friendlyBoardUnit],
      ruleBasis:
        "471.1 / 473.2.a / 383.4.c / 403.2 / 823.1 — 'When I conquer, [Buff] a " +
        "friendly unit.'",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const target = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
        if (target === undefined) {
          ctx.log("Red Brambleback: target is no longer a Board unit — Buff ignored (359.3.e.5)");
          return;
        }
        const gained = buffUnit(ctx.state, target.instanceId, appliedByItem(ctx.item));
        ctx.log(
          gained
            ? `Red Brambleback: buffed ${target.instanceId} (143.2.c)`
            : `Red Brambleback: ${target.instanceId} already had a buff — no stacking (143.2.c)`,
        );
      },
    },
  ],
};

export const M2_EXTRA_TRIGGER_DEFINITIONS: readonly CardDefinition[] = [
  BlueSentinel,
  DetonationAmplifier,
  KarthusEternal,
  RedBrambleback,
];

/** Idempotent registration (module side effect + index.ts call). */
export function registerR85M2ExtraTrigger(): void {
  for (const def of M2_EXTRA_TRIGGER_DEFINITIONS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
  // 814.1.b.2: [Shield 2].
  if (!isShieldUnit(BLUE_SENTINEL_ENTITY_ID)) registerShieldValue(BLUE_SENTINEL_ENTITY_ID, 2);
  // 805: [Accelerate] additional cost = [1] + one Fury rune.
  if (!isAccelerateCard(RED_BRAMBLEBACK_ENTITY_ID)) {
    registerAccelerateCost(RED_BRAMBLEBACK_ENTITY_ID, { energy: 1, powerDomain: "Fury" });
  }
}

registerR85M2ExtraTrigger();
