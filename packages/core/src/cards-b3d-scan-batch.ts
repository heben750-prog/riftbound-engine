/**
 * B3d — Gap Scan recommendation batch (11 cards, one batch).
 *
 * Requested candidates (from the gap-scan unlock ranking). TEN are implementable
 * on EXISTING primitives; ONE is BLOCKED (reported, never faked):
 *
 * BLOCKED:
 *   - Crackshot Corsair — "When I attack, deal 1 to an enemy unit here." The
 *     effect needs a TARGET CHOICE (355.9) scoped to "here" = the source's own
 *     Battlefield. The triggered-ability target machinery only scopes a target
 *     to the source battlefield for the synthetic `bf:<index>` Battlefield
 *     source (`scopeToSourceBattlefield` → `isAtSourceBattlefield` returns true,
 *     i.e. no scoping, for a Board-Unit source). A Board-Unit attack trigger
 *     cannot express "choose an enemy unit at my battlefield" without a new
 *     primitive. (Anivia Primal's "deal 3 to ALL enemy units here" works only
 *     because "all" needs no choice.) Not registered — see the report.
 * Implemented here (GLOBAL registry, like every other cards-*.ts batch):
 *
 *   - Kai Sa Survivor (ven-sp1-006 / ogn-039-298 / ogn-039a-298) — [Accelerate]
 *     + "When I conquer, draw 1." Canonical entity `KaiSa Survivor::Unit`;
 *     `Kai Sa Survivor::Unit` and `Kai'Sa, Survivor::Unit` resolve to it as aliases.
 *   - Legion Rearguard (ogn-010-298) — [Accelerate] only.
 *   - Sharkling (unl-006-219) — [Accelerate] + [Assault 4].
 *   - Pakaa Cub (ogn-135-298) — [Hidden] only.
 *   - Teemo Scout (ogn-197-298) — [Hidden] + "When you play me, give me +3 [S]
 *     this turn."
 *   - Vicious Snapjaws (unl-129-219) — "When another friendly unit dies, gain
 *     1 XP."
 *   - Spectral Centaur (unl-068-219) — "When another friendly unit dies, give
 *     me +2 [S] this turn."
 *   - Arena Kingpin (unl-001-219) — "I enter ready. [T]: Give a unit +3 [S]
 *     this turn."
 *   - Heart of Dark Ice (sfd-052-221, Gear) — "[T]: Give a unit +3 [S] this
 *     turn."
 *   - The Syren (ogn-184-298, Gear) — "[1], [E]: Move a friendly unit at a
 *     battlefield to your base."
 *
 * No GameState field is added. Every effect is a READ / primitive reuse.
 */
import type {
  CardDefinition,
  ResolveContext,
} from "./carddefs.js";
import { getCardDefinition, registerCard } from "./carddefs.js";
import { isAccelerateCard, registerAccelerateCost } from "./accelerate.js";
import {
  addXpEffect,
  drawCards,
  findUnit,
  modifyMight,
  moveUnitByEffect,
} from "./effects.js";
import { registerActivatedAbilities, activatedAbilitiesOf } from "./activated.js";
import { UNIT_DIED_TRIGGER_WHEN } from "./triggers.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { findBoardCard } from "./gear.js";
import { isFaceUpUnit, isUnitInstance } from "./unit-type.js";
import { implicitTarget } from "./card-effects-spec.js";

export const LEGION_REARGUARD_ENTITY_ID = "Legion Rearguard::Unit";
export const SHARKLING_ENTITY_ID = "Sharkling::Unit";
export const PAKAA_CUB_ENTITY_ID = "Pakaa Cub::Unit";
export const TEEMO_SCOUT_ENTITY_ID = "Teemo Scout::Unit";
export const KAI_SA_SURVIVOR_ENTITY_ID = "KaiSa Survivor::Unit";
export const VICIOUS_SNAPJAWS_ENTITY_ID = "Vicious Snapjaws::Unit";
export const SPECTRAL_CENTAUR_ENTITY_ID = "Spectral Centaur::Unit";
export const ARENA_KINGPIN_ENTITY_ID = "Arena Kingpin::Unit";
export const HEART_OF_DARK_ICE_ENTITY_ID = "Heart of Dark Ice::Gear";
export const THE_SYREN_ENTITY_ID = "The Syren::Gear";

// ─── Shared helpers ──────────────────────────────────────────

/** "another friendly unit dies": the subject is a friendly Unit (383.2.a.1). */
function anotherFriendlyUnitDied(
  _state: GameState,
  source: CardInstance,
  event?: { kind: string; playerId: PlayerId },
): boolean {
  return event?.kind === "unitDied" && event.playerId === source.controllerId;
}

/** Guard the "give me +N [S]" self-buff: source must still be a Board Unit (383.2.c.2). */
function buffSelfThisTurn(
  ctx: ResolveContext,
  amount: number,
  sourceEntityId: string,
  label: string,
): void {
  const { state, item } = ctx;
  const self = findUnit(state, item.instanceId);
  if (self !== undefined && isUnitInstance(self) &&
      (self.zone === "base" || self.zone === "battlefield")) {
    modifyMight(state, self.instanceId, amount, "untilEndOfTurn", sourceEntityId, self.instanceId);
    ctx.log(`${label}: gave itself +${amount} Might this turn (143.2.c/317.2.c)`);
  } else {
    ctx.log(`${label}: source is no longer a Board Unit — nothing to buff`);
  }
}

/**
 * The effect target of the activating source's Chain item. `ActivatedAbilityContext.
 * targetInstanceIds` is populated at enumeration/finalization but is NOT carried
 * onto the `resolve` call during chain resolution, so — like Shadow — the resolver
 * reads the target straight off the ChainItem it is resolving.
 */
function activatedChainTargets(state: GameState, instanceId: string): string[] {
  const item = [...state.chain].reverse().find(
    (candidate) => candidate.instanceId === instanceId && candidate.itemType === "activatedAbility",
  );
  return [...(item?.targetInstanceIds ?? [])];
}

// ─── 1. Legion Rearguard ─────────────────────────────────────

/**
 * Legion Rearguard — ogn-010-298 (Origins #010, Common, Fury). Unit.
 * Printed: "[Accelerate] (You may pay [1][C] as an additional cost to have me
 * enter ready.)" Data: 2 Energy, 0 Power, Might 2, Fury.
 */
export const LegionRearguard: CardDefinition = {
  entityId: LEGION_REARGUARD_ENTITY_ID,
  name: "Legion Rearguard",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["accelerate", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "ogn-010-298; [Accelerate] (optional [1] + one Fury rune to enter ready); " +
    "rules 143.4, 355.1.a, 356.1; core-20260716 accelerate keyword frame.",
  resolve: () => {},
};

// ─── 2. Sharkling ────────────────────────────────────────────

/**
 * Sharkling — unl-006-219 (Unleashed #006, Common, Fury). Unit.
 * Printed: "[Accelerate] (You may pay [1][C] as an additional cost to have me
 * enter ready.) [Assault 4] (+4 [S] while I'm an attacker.)"
 * Data: 3 Energy, 0 Power, Might 1, Fury.
 *
 * Assault 4 is a printed passive keyword read from `CardInstance.keywords`
 * (`printedAssaultValue`, 807.1.b/807.2) — no CardDefinition field exists, so
 * the value arrives through CardLookup (the same seam every printed Assault
 * uses).
 */
export const Sharkling: CardDefinition = {
  entityId: SHARKLING_ENTITY_ID,
  name: "Sharkling",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["accelerate", "assault", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "unl-006-219; [Accelerate] (optional [1] + one Fury rune); [Assault 4] " +
    "(+4 Might while I'm an attacker, 807.1.b/807.1.c/807.2); rules 143.4, " +
    "355.1.a, 356.1.",
  resolve: () => {},
};

// ─── 3. Pakaa Cub ────────────────────────────────────────────

/**
 * Pakaa Cub — ogn-135-298 (Origins #135, Common, Body). Unit.
 * Printed: "[Hidden] (Hide now for [A] to react with later for [0].)"
 * Data: 3 Energy, 0 Power, Might 3, Body.
 *
 * [Hidden] is a passive keyword read from `CardInstance.keywords`
 * (`hidden.ts::hasHiddenKeyword`, 811.1.a-e) — no CardDefinition field.
 */
export const PakaaCub: CardDefinition = {
  entityId: PAKAA_CUB_ENTITY_ID,
  name: "Pakaa Cub",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["hidden"],
  supportNotes: [],
  ruleBasis:
    "ogn-135-298; [Hidden] (Hide now for [A] to react with later for [0].); " +
    "rules 811.1.a-e, 106.4.b-c.",
  resolve: () => {},
};

// ─── 4. Teemo Scout ──────────────────────────────────────────

/**
 * Teemo Scout — ogn-197-298 (Origins #197, Rare, Chaos). Unit (Champion).
 * Printed: "[Hidden] (Hide now for [A] to react with later for [0].) When you
 * play me, give me +3 [S] this turn."
 * Data: 2 Energy, 0 Power, Might 1, Chaos.
 */
export const TeemoScout: CardDefinition = {
  entityId: TEEMO_SCOUT_ENTITY_ID,
  name: "Teemo Scout",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["hidden", "triggered-ability", "temporary-modifier"],
  supportNotes: [],
  ruleBasis:
    "ogn-197-298; [Hidden] (811.1.a-e); 'When you play me, give me +3 [S] this " +
    "turn.' — rules 383.4.a/383.4.a.2 (played), 143.2.c/317.2.c (+3 Might this " +
    "turn).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "383.4.a / 143.2.c / 317.2.c — 'When you play me, give me +3 [S] this turn.'",
      // core-20261009: 143.2.c / 317.2.c — "me" is the existing implicit self target.
      effects: [{ op: "modifyMight", target: implicitTarget("self", "Teemo Scout: me"), amount: 3, duration: "untilEndOfTurn" }],
    },
  ],
};

// ─── 5. Kai Sa Survivor ──────────────────────────────────────

/**
 * Kai Sa Survivor — canonical entity `KaiSa Survivor::Unit` (printings ven-sp1-006,
 * ogn-039-298, ogn-039a-298). Unit (Champion).
 * Printed: "[Accelerate] When I conquer, draw 1."
 * Data: 4 Energy, 0 Power, Might 4, Fury.
 *
 * [Accelerate] cost is registered in registerB3dScanBatch (`[1]` + one Fury rune).
 * The conquer trigger draws 1 through the shared draw primitive (315.4 / 431).
 */
export const KaiSaSurvivor: CardDefinition = {
  entityId: KAI_SA_SURVIVOR_ENTITY_ID,
  name: "Kai Sa Survivor",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["accelerate", "power-payment", "triggered-ability", "draw"],
  supportNotes: [],
  ruleBasis:
    "ven-sp1-006; [Accelerate] (optional [1] + one Fury rune); 'When I conquer, " +
    "draw 1.' — rules 473.2.a/383.4.c (Conquer Score event), 315.4/431 (draw).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      ruleBasis: "473.2.a / 383.4.c / 315.4 — 'When I conquer, draw 1.'",
      resolve: (ctx) => {
        drawCards(ctx.state, ctx.item.controllerId, 1, ctx.rng);
        ctx.log("Kai Sa Survivor: conquered — drew 1 card");
      },
    },
  ],
};

// ─── 6. Vicious Snapjaws ─────────────────────────────────────

/**
 * Vicious Snapjaws — unl-129-219 (Unleashed #129, Common, Chaos). Unit.
 * Printed: "When another friendly unit dies, gain 1 XP."
 * Data: 5 Energy, 0 Power, Might 5, Chaos.
 *
 * 383.2.c / 383.4: "when another unit dies" is the `unitDied` source-OTHER
 * event; "friendly" is the ability's own condition reading the death snapshot
 * (`event.playerId`, the controller at death, 383.3.a) against the source's
 * controller. Effect = effects.ts::addXpEffect (PlayerState.xp, 730).
 */
export const ViciousSnapjaws: CardDefinition = {
  entityId: VICIOUS_SNAPJAWS_ENTITY_ID,
  name: "Vicious Snapjaws",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "xp"],
  supportNotes: [],
  ruleBasis:
    "unl-129-219; 'When another friendly unit dies, gain 1 XP.' — rules " +
    "383.2.c/383.4 (unitDied event), 383.2.a.1 (friendly), 383.3.a (death " +
    "snapshot), 730.1 (gain XP).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: UNIT_DIED_TRIGGER_WHEN,
      condition: anotherFriendlyUnitDied,
      ruleBasis:
        "383.4 / 383.2.a.1 / 730.1 — 'When another friendly unit dies, gain 1 XP.'",
      resolve: (ctx) => {
        addXpEffect(ctx.state, ctx.item.controllerId, 1);
        ctx.log("Vicious Snapjaws: a friendly unit died — controller gains 1 XP");
      },
    },
  ],
};

// ─── 7. Spectral Centaur ─────────────────────────────────────

/**
 * Spectral Centaur — unl-068-219 (Unleashed #068, Common, Mind). Unit.
 * Printed: "When another friendly unit dies, give me +2 [S] this turn."
 * Data: 6 Energy, 0 Power, Might 5, Mind.
 */
export const SpectralCentaur: CardDefinition = {
  entityId: SPECTRAL_CENTAUR_ENTITY_ID,
  name: "Spectral Centaur",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["triggered-ability", "temporary-modifier"],
  supportNotes: [],
  ruleBasis:
    "unl-068-219; 'When another friendly unit dies, give me +2 [S] this turn.' — " +
    "rules 383.2.c/383.4 (unitDied event), 383.2.a.1 (friendly), 143.2.c/317.2.c " +
    "(+2 Might this turn).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: UNIT_DIED_TRIGGER_WHEN,
      condition: anotherFriendlyUnitDied,
      ruleBasis:
        "383.4 / 383.2.a.1 / 143.2.c / 317.2.c — 'When another friendly unit " +
        "dies, give me +2 [S] this turn.'",
      resolve: (ctx) =>
        buffSelfThisTurn(ctx, 2, SPECTRAL_CENTAUR_ENTITY_ID, "Spectral Centaur"),
    },
  ],
};

// ─── 8. Arena Kingpin ────────────────────────────────────────

/**
 * Arena Kingpin — unl-001-219 (Unleashed #001, Common, Fury). Unit.
 * Printed: "I enter ready. [T]: Give a unit +3 [S] this turn."
 * Data: 5 Energy, 0 Power, Might 3, Fury.
 *
 * "I enter ready." = CardDefinition.entersReady (143.4 entry-state replacement).
 * "[T]: …" = activated ability with `costExhaust` + a single "any unit" target
 * (377.1/377.3, 416.2), effect = effects.ts::modifyMight (143.2.c/317.2.c).
 */
export const ArenaKingpin: CardDefinition = {
  entityId: ARENA_KINGPIN_ENTITY_ID,
  name: "Arena Kingpin",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Fury" },
  entersReady: true,
  targets: [],
  requires: ["exhaust", "temporary-modifier"],
  supportNotes: [],
  ruleBasis:
    "unl-001-219; 'I enter ready.' (143.4); '[T]: Give a unit +3 [S] this turn.' " +
    "— rules 377.1/377.3 (activated ability), 416.2 (exhaust cost), 143.2.c/" +
    "317.2.c (+3 Might this turn).",
  resolve: () => {},
};

// ─── 9. Heart of Dark Ice ────────────────────────────────────

/**
 * Heart of Dark Ice — sfd-052-221 (Spiritforged #052, Rare, Calm). Gear.
 * Printed: "[T]: Give a unit +3 [S] this turn."
 * Data: 3 Energy, 1 Calm Power, no Might Bonus (not Equipment).
 *
 * Non-equipment Gear (no printed Equip): `gear.equippable = false`, placeholder
 * equip cost, `mightBonus = 0` — the same shape Forgotten Signpost / Poro Snax
 * use. The "[T]: …" ability is an activated `costExhaust` + single "any unit"
 * target; effect = modifyMight.
 */
export const HeartOfDarkIce: CardDefinition = {
  entityId: HEART_OF_DARK_ICE_ENTITY_ID,
  name: "Heart of Dark Ice",
  cardType: "Gear",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Calm" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Calm" },
    equippable: false,
  },
  targets: [],
  requires: ["exhaust", "temporary-modifier", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "sfd-052-221; Gear (148.1.a.1/149.1); '[T]: Give a unit +3 [S] this turn.' " +
    "— rules 377.1/377.3, 416.2 (exhaust cost), 143.2.c/317.2.c (+3 Might this " +
    "turn).",
  resolve: () => {},
};

// ─── 10. The Syren ───────────────────────────────────────────

/**
 * The Syren — ogn-184-298 (Origins #184, Uncommon, Chaos). Gear.
 * Printed: "[1], [E]: Move a friendly unit at a battlefield to your base."
 * Data: 2 Energy, 0 Power, no Might Bonus (not Equipment).
 */
export const TheSyren: CardDefinition = {
  entityId: THE_SYREN_ENTITY_ID,
  name: "The Syren",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  gear: {
    mightBonus: 0,
    equipCost: { energy: 99, powerAmount: 0, powerDomain: "Chaos" },
    equippable: false,
  },
  targets: [],
  requires: ["exhaust", "forced-move"],
  supportNotes: [],
  ruleBasis:
    "ogn-184-298; Gear (148.1.a.1/149.1); '[1], [E]: Move a friendly unit at a " +
    "battlefield to your base.' — rules 377.1/377.3, 356/163.1 (1 Energy), 416.2 " +
    "(exhaust cost), 355.4/355.4.a (effect Move to Base).",
  resolve: () => {},
};

// ─── Registration entry ──────────────────────────────────────


export const B3D_SCAN_BATCH_ENTITY_IDS = Object.freeze([
  LEGION_REARGUARD_ENTITY_ID,
  SHARKLING_ENTITY_ID,
  PAKAA_CUB_ENTITY_ID,
  TEEMO_SCOUT_ENTITY_ID,
  VICIOUS_SNAPJAWS_ENTITY_ID,
  SPECTRAL_CENTAUR_ENTITY_ID,
  ARENA_KINGPIN_ENTITY_ID,
  HEART_OF_DARK_ICE_ENTITY_ID,
  THE_SYREN_ENTITY_ID,
]);

/**
 * Idempotent registration. These are playable Units/Gear, so they enter the
 * GLOBAL registry (`registerCard`) and `allCardDefinitions()` grows by 10. The
 * BLOCKED card (Crackshot Corsair) is deliberately NOT registered.
 */
export function registerB3dScanBatch(): void {
  for (const definition of [
    KaiSaSurvivor,
    LegionRearguard,
    Sharkling,
    PakaaCub,
    TeemoScout,
    ViciousSnapjaws,
    SpectralCentaur,
    ArenaKingpin,
    HeartOfDarkIce,
    TheSyren,
  ]) {
    if (getCardDefinition(definition.entityId) === undefined) {
      registerCard(definition);
    }
  }

  // Printed [Accelerate] additional cost ([1] + one card-Domain rune). Guarded
  // with `isAccelerateCard` so the idempotent registration (module side effect
  // + the index.ts call) never trips the fail-loud duplicate check.
  for (const entityId of [
    KAI_SA_SURVIVOR_ENTITY_ID,
    LEGION_REARGUARD_ENTITY_ID,
    SHARKLING_ENTITY_ID,
  ]) {
    if (!isAccelerateCard(entityId)) {
      registerAccelerateCost(entityId, { energy: 1, powerDomain: "Fury" });
    }
  }

  // Arena Kingpin / Heart of Dark Ice — "[T]: Give a unit +3 [S] this turn."
  for (const card of [ArenaKingpin, HeartOfDarkIce]) {
    if (activatedAbilitiesOf(card.entityId).length > 0) continue;
    registerActivatedAbilities(card.entityId, [{
      costExhaust: true,
      targets: [{ kind: "unit", scope: "any", location: "board" }],
      effectText: "[T]: Give a unit +3 [S] this turn.",
      resolve: (ctx) => {
        const targetId = ctx.targetInstanceIds?.[0] ?? activatedChainTargets(ctx.state, ctx.instanceId)[0];
        if (targetId === undefined) throw new Error(`${card.name} activated ability resolved without its target`);
        const target = findBoardCard(ctx.state, targetId);
        if (!target || !isFaceUpUnit(target)) return;
        modifyMight(ctx.state, targetId, 3, "untilEndOfTurn", card.entityId, ctx.instanceId);
        ctx.log(`${card.name}: gave ${targetId} +3 Might this turn`);
      },
    }]);
  }

  // The Syren — "[1], [E]: Move a friendly unit at a battlefield to your base."
  if (activatedAbilitiesOf(THE_SYREN_ENTITY_ID).length === 0) {
    registerActivatedAbilities(THE_SYREN_ENTITY_ID, [
      {
        costEnergy: 1,
        costExhaust: true,
        targets: [{ kind: "unit", scope: "friendly", location: "battlefield" }],
        effectText: "[1], [E]: Move a friendly unit at a battlefield to your base.",
        resolve: (ctx) => {
          const targetId = ctx.targetInstanceIds?.[0] ?? activatedChainTargets(ctx.state, ctx.instanceId)[0];
          if (targetId === undefined) {
            throw new Error("The Syren activated ability resolved without its target");
          }
          moveUnitByEffect(ctx.state, targetId, "base", "effectMove");
          ctx.log(`The Syren: moved ${targetId} to its owner's base (355.4)`);
        },
      },
    ]);
  }
}

registerB3dScanBatch();
