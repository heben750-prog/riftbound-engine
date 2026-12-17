/**
 * PROD W2 — 50-card production batch, batch 2 (task brief "W2 · 全卡表生产 50 张（第 2 批）").
 *
 * Registered GLOBALLY (default registry) through `registerProdW2All()`, called once
 * from `cards-real.ts` (appended LAST). Every definition is built from existing
 * helpers; no new op, no new mechanism, no token/Buff entity.
 *
 * REGISTERED (3 of 50; W4x retired Master of Shadows, was 4):
 *   Herald of the Emperor::Unit   Unit 5E 3 Might (Order)
 *       "When you play me, choose a friendly unit. Its base Might becomes 5 this turn."
 *       Shape: played trigger + friendly-unit target; base-Might assignment via the Layer 2
 *       `assignBaseMight` primitive (ADJ-7 / P2.1; was a Layer 4 delta before P2.1).
 *   Lulu::Unit                    Unit 3E 3 Might (Chaos)
 *       "When I move, you may have another unit's base Might become 4 this turn."
 *       Shape: `moved` self trigger, optional, `excludeSource` unit target; Layer 2 assignment (P2.1).
 *   Siren s Song::Spell           Spell 2E (Chaos), [Reaction]
 *       "Move an enemy unit that moved this turn."
 *       Shape: reaction spell, enemy-unit target validated by `GameState.movesThisTurn`
 *       (cleared at the Ending Phase), effect Move to the elected Location.
 *   Master of Shadows::Legend     RETIRED (W4x, 2026-11-13): folded into the winner
 *       "Zed Master of Shadows::Legend" (cards-auto-b3.ts; D2 identity fold, shared riftboundId,
 *       identical printed text). The engine no longer registers the loser id; the name survives
 *       only as a folded-duplicate input alias (legacy-entity-ids.ts / deck input layer).
 *
 * BLOCKED (not registered; each reason names the missing component — no definition is invented):
 *   Jae Medarda::Unit / Spirit Wheel::Gear / Irelia Graceful::Unit / Irelia Fervent::Unit
 *       "When you choose …" / "spells that choose me" — no `chosen` event kind in the
 *       TriggerEvent union (triggers.ts:252 region; cards-prod-p3.ts:124-128 records the same gap).
 *   Pirates Haven::Gear           "When you ready a friendly unit" — no readied-other-unit event;
 *       carddefs.ts:448 `when` union has only `becameReady` (source-self, 415.3).
 *   Vanguard Helm::Gear           "When a buffed friendly unit dies" — DeathRecord carries
 *       wasStunned / wasEmpowered (types.ts:2454, 2460) but no buffed snapshot.
 *   Fanfare::Spell                "The next three times you play a unit this turn" — the Nth-time
 *       condition exists only for `moved` (carddefs.ts:399-406); no per-turn "next N plays" grant.
 *   Ravenborn Tome::Gear          "The next spell you play this turn deals 1 Bonus Damage" — bonus
 *       grants are static registries (cards-batch3-bonus-damage.ts), and the only next-spell
 *       per-player grant is `pendingRepeatGrant` (types.ts:1391), Repeat-specific.
 *   Heimerdinger Inventor::Unit   "I have all [Exhaust] abilities of all friendly …" — same granted-
 *       activated gap (activated.ts:718).
 *   Forge of the Fluft::Battlefield  "friendly legends have ':rb_exhaust:: Attach …'" — same gap.
 *   Imperial Decree::Spell        "When any unit takes damage this turn, kill it." — no damage-taken
 *       event in the TriggerEvent union; cards-g1-e.ts:18 lists it BLOCKED.
 *   Obelisk of Power / Frozen Fortress  Battlefield `beginningPhase` trigger is not fulfilled by the
 *       engine (cards-prod-b4.ts:17-19, verified by test there).
 *   Forgotten Monument / Mystic Vortex / Sigil of the Storm  — cards-g1-d.ts:30-40.
 *   Royal Entourage / Sun Disc / Scryers Bloom / Yasuo Unforgiven  — cards-g1-c.ts:30-50.
 *   Rumble Scrapper::Unit         "Your Mechs have +1 [M] (including me)" — PermanentMightAura has no
 *       tag filter; cards-r80-misc.ts:86-89 refuses it (would buff every friendly Unit).
 *   Stealthy Pursuer::Unit        — cards-prod-mv.ts:29-33 (follower destination not on the trigger seam).
 *   Cataclysmic Duel::Spell / Divine Judgment::Spell  "Each player chooses …" — the only per-player
 *       choice seam is sequential-choice.ts (1v1, ANY unit, return-to-hand); it cannot restrict each
 *       player to units they control, nor carry the four-category choice of Divine Judgment.
 *   Hexplosives Expert::Legend    Activated "play a Bomb gear token to a battlefield" — the activated
 *       target vocabulary is kind "unit" only (activated.ts:83) and token creation needs a
 *       battlefield choice.
 *   Forge of the Future::Gear     — cards-auto-b3.ts:30-35 (activated recycle needs a trash-card pool).
 *
 * NOT ATTEMPTED in this batch (time box ran out; NO verdict is claimed — they stay unregistered):
 *   Sky Cruiser, Glasc Mixologist, Noxus Saboteur, LeBlanc Everywhere At Once, Kai Sa::Unit,
 *   Flurry of Feathers, Heart of the Tempest, Herald of Scales, Eager Apprentice, Perched Grimwyrm,
 *   Disposal Order, Lilting Lullaby, Lillia Protector of Dreams, Fiora Grand Duelist, Minah Swiftfoot.
 *   Some look promising on a first read (e.g. Fiora Grand Duelist: becomesMighty + costWithinInstruction
 *   exhaustSelf; Flurry of Feathers: the Bird+Deflect token spec now exists, so cards-prod-p3.ts:118-122
 *   is stale), but none was implemented or verified here.
 *
 */
import type { CardDefinition, ResolveContext, TargetSpec, TriggeredAbilityDefinition, TriggerTargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { assignBaseMight, findUnit, modifyMight } from "./effects.js";
import { buffUnit } from "./buffs.js";
import { UNIT_DIED_TRIGGER_WHEN } from "./triggers.js";
import { moveGroupToChosenDestination } from "./move-destinations.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

// ─── Shared helpers ─────────────────────────────────────────

/** A Board Unit: on a Battlefield or in its controller's Base (not Trash, Hand, Legend Zone). */
function boardUnit(state: GameState, instanceId: string): CardInstance | undefined {
  const unit = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit)) return undefined;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return undefined;
  return unit;
}

/**
 * "Its base Might becomes N this turn." — Layer 2 assignment (479.2.a, ADJ-7). The record is
 * absolute and replaces the base; re-assignment from the same source replaces its own record
 * (482.3 latest wins, no stacking), and Layer 4 modifiers still apply on top (143.2.c).
 * Shared by Herald of the Emperor and Lulu; Dragon Form (cards-g1-e.ts) uses the same primitive.
 */
function assignBaseMightThisTurn(
  state: GameState,
  unit: CardInstance,
  targetBase: number,
  sourceEntityId: string,
  sourceInstanceId: string,
): void {
  assignBaseMight(state, unit.instanceId, targetBase, "untilEndOfTurn", sourceEntityId, sourceInstanceId);
}

// ─── Herald of the Emperor (Unit) ───────────────────────────

export const HERALD_OF_THE_EMPEROR_ENTITY_ID = "Herald of the Emperor::Unit";
/** Printed "Its base Might becomes 5 this turn." */
export const HERALD_OF_THE_EMPEROR_BASE_MIGHT = 5;

const friendlyBoardUnitTarget: TriggerTargetSpec = {
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

export const HeraldOfTheEmperor: CardDefinition = {
  entityId: HERALD_OF_THE_EMPEROR_ENTITY_ID,
  name: "Herald of the Emperor",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "targeting", "temporary-modifier", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Herald of the Emperor (Unit, Order, 3 Might); 'When you play me, choose a friendly " +
    "unit. Its base Might becomes 5 this turn.' — 383.4.a (When you play me), 355.9 (friendly unit target), " +
    "479.2.a (Layer 2 base Might assignment, absolute value), 479.2.b (Layer 2 applies after Layer 1), " +
    "482.3 (latest assignment wins), 143.2.a.1 (base Might is the Might before modifiers), " +
    "317.2.c ('this turn' expiry).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      targets: [friendlyBoardUnitTarget],
      ruleBasis:
        "core-20261009: Herald of the Emperor — 'When you play me, choose a friendly unit. Its base Might becomes 5 " +
        "this turn.' (383.4.a, 355.9, 479.2.a, 479.2.b, 482.3, 143.2.a.1, 317.2.c)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const targetId = item.targetInstanceIds[0];
        const unit = targetId === undefined ? undefined : boardUnit(state, targetId);
        if (unit === undefined || unit.controllerId !== item.controllerId) {
          ctx.log("Herald of the Emperor: target is no longer a friendly board unit — instruction ignored (359.3.e.5)");
          return;
        }
        assignBaseMightThisTurn(
          state,
          unit,
          HERALD_OF_THE_EMPEROR_BASE_MIGHT,
          HERALD_OF_THE_EMPEROR_ENTITY_ID,
          item.instanceId,
        );
        ctx.log(`Herald of the Emperor: ${targetId} base Might becomes ${HERALD_OF_THE_EMPEROR_BASE_MIGHT} this turn`);
      },
    },
  ],
};

// ─── Lulu (Unit) ────────────────────────────────────────────

export const LULU_ENTITY_ID = "Lulu::Unit";
/** Printed "you may have another unit's base Might become 4 this turn." */
export const LULU_BASE_MIGHT = 4;

const otherUnitTarget: TriggerTargetSpec = {
  description: "another unit",
  countMin: 1,
  countMax: 1,
  excludeSource: true,
  isValid: (state, instanceId) => boardUnit(state, instanceId) !== undefined,
};

export const Lulu: CardDefinition = {
  entityId: LULU_ENTITY_ID,
  name: "Lulu",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "targeting", "temporary-modifier", "turn-expiration"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Lulu (Unit, Chaos, 3 Might); 'When I move, you may have another unit's base Might become 4 " +
    "this turn.' — 383.1 / 383.3.a (self moved event), 383.3.d / 355.9.b ('another' excludes its own source), " +
    "optional (383.3.a, the controller may decline), 479.2.a (Layer 2 base Might assignment, absolute value), " +
    "479.2.b (Layer 2 applies after Layer 1), 482.3 (latest assignment wins), " +
    "143.2.a.1 (base Might is the Might before modifiers), 317.2.c.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "moved",
      optional: true,
      targets: [otherUnitTarget],
      ruleBasis:
        "core-20261009: Lulu — 'When I move, you may have another unit's base Might become 4 this turn.' " +
        "(383.1, 383.3.a optional, 355.9.b, 479.2.a, 479.2.b, 482.3, 143.2.a.1, 317.2.c)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const targetId = item.targetInstanceIds[0];
        const unit = targetId === undefined ? undefined : boardUnit(state, targetId);
        if (unit === undefined || targetId === item.instanceId) {
          ctx.log("Lulu: target is no longer another board unit — instruction ignored (359.3.e.5)");
          return;
        }
        assignBaseMightThisTurn(state, unit, LULU_BASE_MIGHT, LULU_ENTITY_ID, item.instanceId);
        ctx.log(`Lulu: ${targetId} base Might becomes ${LULU_BASE_MIGHT} this turn`);
      },
    },
  ],
};

// ─── Siren's Song (Spell) ───────────────────────────────────

export const SIRENS_SONG_ENTITY_ID = "Siren s Song::Spell";

/** An enemy Board Unit that has moved at least once this turn (GameState.movesThisTurn). */
const enemyUnitMovedThisTurn: TargetSpec = {
  description: "an enemy unit that moved this turn",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId !== controllerId && (state.movesThisTurn?.[instanceId] ?? 0) > 0;
  },
};

export const SirensSong: CardDefinition = {
  entityId: SIRENS_SONG_ENTITY_ID,
  name: "Siren's Song",
  cardType: "Spell",
  timing: ["reaction"],
  cost: { energy: 2, powerAmount: 0, powerDomain: "Chaos" },
  targets: [enemyUnitMovedThisTurn],
  requiresMoveDestination: "group",
  requires: ["reaction", "targeting", "forced-move"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Siren's Song (Spell, Chaos, [Reaction]); 'Move an enemy unit that moved this turn.' — " +
    "159.2.b / 338.1.a.2 (Reaction timing), 355.9 (enemy unit target), movement-this-turn read from " +
    "GameState.movesThisTurn (cleared by the Ending Phase, 317.2), effect Move to the elected Location " +
    "(355.4, 355.4.a). A target that is no longer an enemy Board Unit that moved this turn is ignored " +
    "(359.3.e.5).",
  resolve: moveGroupToChosenDestination(enemyUnitMovedThisTurn),
};

// ─── Vanguard Helm (Gear) ───────────────────────────────────

export const VANGUARD_HELM_ENTITY_ID = "Vanguard Helm::Gear";

type Condition = NonNullable<TriggeredAbilityDefinition["condition"]>;

/**
 * "When a buffed friendly unit dies, buff another friendly unit. (If it doesn't
 * have a buff, it gets a +1 [M] buff.)"
 *
 * The "buffed" fact is the DEATH snapshot `unitDied.wasBuffed` (427.1.b): the
 * Buff is a `whileOnBoard` modifier, dropped by the 124.1 reset, so it must be
 * read from the event — never from the Trash object. This is the same
 * event-carries-the-value contract as typed burn's `BurnedCardEvent.might`.
 * "friendly" is the dying unit's controller at death (383.3.a) compared with
 * this Gear's controller (740.1.a). The target is chosen at finalization
 * (403.2) and re-checked at resolution (359.3.e.5); the Buff itself is the one
 * Buff primitive (427.1.b, no stacking).
 */
const buffedFriendlyDied: Condition = (_state, source, event) =>
  event?.kind === "unitDied" &&
  event.wasBuffed === true &&
  event.playerId === source.controllerId;

const anotherFriendlyUnitTarget: TriggerTargetSpec = {
  description: "another friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = boardUnit(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

export const VanguardHelm: CardDefinition = {
  entityId: VANGUARD_HELM_ENTITY_ID,
  name: "Vanguard Helm",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["triggered-ability", "targeting", "buff"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Vanguard Helm (Gear, Order, 2 Energy); 'When a buffed friendly unit dies, buff " +
    "another friendly unit. (If it doesn't have a buff, it gets a +1 [M] buff.)' — 427.1.b (Buff, " +
    "no stacking), 383.3.a (death snapshot controller), 740.1.a (friendly = same controller), " +
    "383.2.c / unitDied.wasBuffed (value taken at death, before the 124.1 reset), 403.2 (target chosen " +
    "at finalization), 359.3.e.5 (target re-checked at resolution).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: UNIT_DIED_TRIGGER_WHEN,
      condition: buffedFriendlyDied,
      targets: [anotherFriendlyUnitTarget],
      ruleBasis:
        "core-20261009: Vanguard Helm — 'When a buffed friendly unit dies, buff another friendly unit.' " +
        "(427.1.b Buff; 383.3.a/740.1.a; unitDied.wasBuffed death snapshot; 403.2; 359.3.e.5)",
      resolve: (ctx: ResolveContext) => {
        const targetId = ctx.item.targetInstanceIds[0];
        const unit = targetId === undefined ? undefined : boardUnit(ctx.state, targetId);
        if (unit === undefined || unit.controllerId !== ctx.item.controllerId) {
          ctx.log("Vanguard Helm: target is no longer a friendly board unit — Buff ignored (359.3.e.5)");
          return;
        }
        const gained = buffUnit(ctx.state, unit.instanceId, {
          playerId: ctx.item.controllerId,
          instanceId: ctx.item.instanceId,
        });
        ctx.log(
          gained
            ? `Vanguard Helm: buffed ${unit.instanceId} (+1 [M]; 427.1.b)`
            : `Vanguard Helm: ${unit.instanceId} already buffed — no additional buff (427.1.b.1)`,
        );
      },
    },
  ],
};

// ─── Event-subject buff cards (W5 · EVSUBJ) ─────────────────

/**
 * The target group shared by "give IT +1 [M] this turn" cards: the subject of
 * the triggering event, named by the engine (`boundTo: "eventSubject"`), never
 * a player choice. Reuses `entry.eventSourceInstanceId`, populated because the
 * ability sets `captureEventSource`. A missing subject is 403.4 removal.
 */
const eventSubjectUnitTarget: TriggerTargetSpec = {
  description: "the triggering unit",
  countMin: 1,
  countMax: 1,
  boundTo: "eventSubject",
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    return unit !== undefined && unit.controllerId === controllerId;
  },
};

/** "+1 [M] this turn" (143.2.c / 317.2.c — a Layer 4 Might modifier that expires at End of Turn). */
function buffEventSubjectThisTurn(ctx: ResolveContext, entityId: string, label: string): void {
  const targetId = ctx.item.targetInstanceIds[0];
  if (targetId === undefined) {
    ctx.log(`${label}: no event subject — +1 [M] not applied (355.9)`);
    return;
  }
  modifyMight(ctx.state, targetId, 1, "untilEndOfTurn", entityId, ctx.item.instanceId);
  ctx.log(`${label}: gave ${targetId} +1 [M] this turn (143.2.c)`);
}

export const PIRATES_HAVEN_ENTITY_ID = "Pirates Haven::Gear";

/**
 * Pirates Haven (Gear, Body, 3 Energy). "When you ready a friendly unit, give
 * it +1 [M] this turn." The trigger is `youReadyFriendlyUnit` (becameReady,
 * friendly relation, 415.3 / 383.3.a); "it" is the readied unit, which is the
 * event subject the target group binds to.
 */
export const PiratesHaven: CardDefinition = {
  entityId: PIRATES_HAVEN_ENTITY_ID,
  name: "Pirates Haven",
  cardType: "Gear",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability", "targeting"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Pirates Haven (Gear, Body, 3 Energy); 'When you ready a friendly unit, give it " +
    "+1 [M] this turn.' — 415.3 / 383.3.a (becameReady, friendly, performed by you), 383.2.c (\"it\" = " +
    "the event subject, carried by captureEventSource), 355.9 (target bound to the event subject), " +
    "143.2.c / 317.2.c (+1 [M] until End of Turn).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "youReadyFriendlyUnit",
      captureEventSource: true,
      targets: [eventSubjectUnitTarget],
      ruleBasis:
        "core-20261009: Pirates Haven — 'When you ready a friendly unit, give it +1 [M] this turn.' " +
        "(415.3; 383.2.c; 355.9 event-subject target; 143.2.c)",
      resolve: (ctx: ResolveContext) => buffEventSubjectThisTurn(ctx, PIRATES_HAVEN_ENTITY_ID, "Pirates Haven"),
    },
  ],
};

export const MASK_OF_FORESIGHT_ENTITY_ID = "Mask of Foresight::Gear";

/**
 * Mask of Foresight (Gear, Calm, 2 Energy). "When a friendly unit attacks or
 * defends alone, give it +1 [M] this turn." The trigger is `soloCombat`
 * (383.4.e/f); the event reports the lone unit as its subject, which the
 * target group binds to. The `soloCombat` relation filter already requires
 * `event.playerId` to be the source's controller, so it is a friendly unit.
 */
export const MaskOfForesight: CardDefinition = {
  entityId: MASK_OF_FORESIGHT_ENTITY_ID,
  name: "Mask of Foresight",
  cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Calm" },
  targets: [],
  requires: ["triggered-ability", "targeting"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Mask of Foresight (Gear, Calm, 2 Energy); 'When a friendly unit attacks or defends " +
    "alone, give it +1 [M] this turn.' — 383.4.e/f (solo combat, lone friendly subject), 383.2.c (\"it\" " +
    "= the event subject, carried by captureEventSource), 355.9 (target bound to the event subject), " +
    "143.2.c / 317.2.c (+1 [M] until End of Turn).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "soloCombat",
      captureEventSource: true,
      targets: [eventSubjectUnitTarget],
      ruleBasis:
        "core-20261009: Mask of Foresight — 'When a friendly unit attacks or defends alone, give it " +
        "+1 [M] this turn.' (383.4.e/f; 383.2.c; 355.9 event-subject target; 143.2.c)",
      resolve: (ctx: ResolveContext) => buffEventSubjectThisTurn(ctx, MASK_OF_FORESIGHT_ENTITY_ID, "Mask of Foresight"),
    },
  ],
};

// ─── Registration ───────────────────────────────────────────

const W2_DEFINITIONS: readonly CardDefinition[] = Object.freeze([
  HeraldOfTheEmperor,
  Lulu,
  SirensSong,
  VanguardHelm,
  PiratesHaven,
  MaskOfForesight,
]);

/** Idempotent global registration. */
export function registerProdW2All(): void {
  for (const def of W2_DEFINITIONS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
}
