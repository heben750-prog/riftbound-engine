/**
 * P3 — play-from-non-hand family (the "play a unit from <zone>, ignoring its cost" cards).
 *
 * Primitive: `play-from-zone.ts` (playFromZoneSupport / playUnitFromZone). Every card here
 * resolves through that single entry point; no card carries its own placement or payment code.
 *
 * REGISTERED (6):
 *   - The Harrowing::Spell (ogn-198-298) — "Play a unit from your trash, ignoring its Energy cost.
 *       (You must still pay its Power cost.)" Target: a Unit in your trash. Plays to base (148.1.a).
 *   - Soulgorger::Unit (ogn-196-298) — "When you play me, you may play a unit from your trash,
 *       ignoring its Energy cost. (You must still pay its Power cost.)" Optional trigger, base.
 *   - Flame Chompers::Unit (ogn-006-298) — "When you discard me, you may pay [F] to play me."
 *       The [F] is the trigger's base cost (chooseTriggerCost); the play from trash ignores the rest.
 *   - Portal Rescue::Spell (ogn-102-298) — "Banish a friendly unit, then play it to base, ignoring its
 *       cost." Its owner plays the banished Unit to their base.
 *   - Thrill of the Hunt::Spell (unl-184-219) — "[Reaction] Banish a friendly unit, then its owner plays
 *       it to any battlefield, ignoring its cost." The OWNER plays it, to the chosen battlefield.
 *   - Temporal Breach::Spell (ven-066-166) — "[Hidden] Banish a unit, then its owner plays it to the same
 *       location, ignoring its cost." Any Unit on the Board; the owner plays it back to the same
 *       Battlefield (or to its own Base, only when that is where it stood).
 *
 * ATOMICITY (banish-then-play, Portal Rescue / Thrill / Temporal Breach):
 *   The play is checked (`playFromZoneRejection`, a pure read) BEFORE the banish. If the play cannot be
 *   made, nothing is banished and the instruction is logged as ignored. A card is never left in
 *   Banishment by a play that did not happen. The check runs against the same cost and destination the
 *   play then uses, so a passed check cannot fail at placement.
 *
 *
 */
import { isBattlefieldIndex } from "./battlefield-slot.js";
import type { CardDefinition, ResolveContext, TargetSpec } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import type { TriggerTargetSpec } from "./carddefs.js";
import { findUnit } from "./effects.js";
import { banishThenPlay, electGrantedPlay } from "./reveal-play.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { DISCARDED_TRIGGER_WHEN } from "./triggers.js";
import {
  playFromZoneSupport,
  playUnitFromZone,
  type PlayFromZoneDestination,
} from "./play-from-zone.js";
import { isUnitInstance } from "./unit-type.js";
import { resolveChosenHandMove } from "./look-hand.js";

// ─── Target vocabulary (shared by the cards below) ─────────────

/** A Unit card in the spell controller's own trash (355.9.a.1 / 355.10.a, "your trash"). */
function unitInControllerTrash(state: GameState, instanceId: string, controllerId: PlayerId): CardInstance | undefined {
  return state.players[controllerId]?.trash.find((c) => c.instanceId === instanceId && c.cardType === "Unit");
}

const unitFromYourTrash: TargetSpec = {
  description: "a unit from your trash",
  countMin: 1,
  countMax: 1,
  sourceZones: ["trash"],
  isValid: (state, instanceId, _chosen, controllerId) =>
    unitInControllerTrash(state, instanceId, controllerId) !== undefined,
};

const unitFromYourTrashForTrigger: TriggerTargetSpec = {
  description: "a unit from your trash",
  countMin: 1,
  countMax: 1,
  sourceZones: ["trash"],
  cardTypes: ["Unit"],
  isValid: (state, instanceId, _chosen, controllerId) =>
    unitInControllerTrash(state, instanceId, controllerId) !== undefined,
};

/** A face-up Unit on the Board (base or battlefield) controlled by the spell's controller. */
const friendlyBoardUnit: TargetSpec = {
  description: "a friendly unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId, _chosen, controllerId) => {
    const unit = findUnit(state, instanceId);
    if (unit === undefined || !isUnitInstance(unit) || unit.controllerId !== controllerId) return false;
    return unit.zone === "base" || (unit.zone === "battlefield" && unit.battlefieldIndex !== undefined);
  },
};

/** Any Unit on the Board (base or battlefield), either player's (Temporal Breach: "a unit"). */
const anyBoardUnit: TargetSpec = {
  description: "a unit",
  countMin: 1,
  countMax: 1,
  isValid: (state, instanceId) => {
    const unit = findUnit(state, instanceId);
    if (unit === undefined || !isUnitInstance(unit)) return false;
    return unit.zone === "base" || (unit.zone === "battlefield" && unit.battlefieldIndex !== undefined);
  },
};

/** The Board location a Unit stands on, as a play destination (base of its controller, or the battlefield). */
function boardLocationOf(unit: CardInstance): PlayFromZoneDestination | undefined {
  if (unit.zone === "base") return { kind: "base" };
  if (unit.zone === "battlefield" && unit.battlefieldIndex !== undefined) {
    return { kind: "battlefield", battlefieldIndex: unit.battlefieldIndex };
  }
  return undefined;
}

// ─── The Harrowing (ogn-198-298) ───────────────────────────────

export const THE_HARROWING_ENTITY_ID = "The Harrowing::Spell";

export const TheHarrowing: CardDefinition = {
  entityId: THE_HARROWING_ENTITY_ID,
  name: "The Harrowing",
  cardType: "Spell",
  timing: ["default"],
  // Origins printing: 6 Energy + 2 Chaos Power.
  cost: { energy: 6, powerAmount: 2, powerDomain: "Chaos" },
  targets: [unitFromYourTrash],
  requires: ["targeting", "play-from-zone", "power-payment", "default-timing"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: The Harrowing (ogn-198-298); 'Play a unit from your trash, ignoring its Energy cost. " +
    "(You must still pay its Power cost.)' — 355.9.a.1 (Unit in your trash), 356.1 (Energy waived, Power paid), " +
    "148.1.a (no location named: base), 359.3.e.5 (target re-checked at resolution).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : unitInControllerTrash(state, targetId, item.controllerId);
    if (targetId === undefined || unit === undefined) {
      ctx.log("The Harrowing: target mistargeted — instruction ignored (359.3.e.5)");
      return;
    }
    const options = {
      playerId: item.controllerId,
      instanceId: targetId,
      from: "trash" as const,
      destination: { kind: "base" as const },
      ignore: "energy" as const,
    };
    if (electGrantedPlay(state, item, unit, { from: "trash", destination: "ordinary", ignore: "energy" })) return;
    if (!playFromZoneSupport(state, options).supported) {
      ctx.log(`The Harrowing: ${targetId} cannot be played from trash — instruction ignored`);
      return;
    }
    playUnitFromZone(state, options);
    ctx.log(`The Harrowing: played ${targetId} from trash to base, Energy ignored (356.1)`);
  },
};

// ─── Soulgorger (ogn-196-298) ──────────────────────────────────

export const SOULGORGER_ENTITY_ID = "Soulgorger::Unit";

export const Soulgorger: CardDefinition = {
  entityId: SOULGORGER_ENTITY_ID,
  name: "Soulgorger",
  cardType: "Unit",
  cost: { energy: 8, powerAmount: 2, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "targeting", "play-from-zone", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Soulgorger (ogn-196-298); 'When you play me, you may play a unit from your trash, ignoring " +
    "its Energy cost. (You must still pay its Power cost.)' — 383.4.a.2 (played), 383.3.a / 403.1 (optional), " +
    "355.9.a.1 (Unit in your trash), 356.1 (Energy waived, Power paid), 148.1.a (base).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      optional: true,
      targets: [unitFromYourTrashForTrigger],
      ruleBasis:
        "core-20261009: Soulgorger — 'When you play me, you may play a unit from your trash, ignoring its Energy cost.' " +
        "(383.4.a.2, 403.1, 355.9.a.1, 356.1)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const targetId = item.targetInstanceIds[0];
        const unit = targetId === undefined ? undefined : unitInControllerTrash(state, targetId, item.controllerId);
        if (targetId === undefined || unit === undefined) {
          ctx.log("Soulgorger: target mistargeted — instruction ignored (359.3.e.5)");
          return;
        }
        const options = {
          playerId: item.controllerId,
          instanceId: targetId,
          from: "trash" as const,
          destination: { kind: "base" as const },
          ignore: "energy" as const,
        };
        if (electGrantedPlay(state, item, unit, { from: "trash", destination: "ordinary", ignore: "energy" })) return;
        if (!playFromZoneSupport(state, options).supported) {
          ctx.log(`Soulgorger: ${targetId} cannot be played from trash — instruction ignored`);
          return;
        }
        playUnitFromZone(state, options);
        ctx.log(`Soulgorger: played ${targetId} from trash to base, Energy ignored (356.1)`);
      },
    },
  ],
};

// ─── Flame Chompers (ogn-006-298) ──────────────────────────────

export const FLAME_CHOMPERS_ENTITY_ID = "Flame Chompers::Unit";

export const FlameChompers: CardDefinition = {
  entityId: FLAME_CHOMPERS_ENTITY_ID,
  name: "Flame Chompers",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["triggered-ability", "discard", "play-from-zone", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Flame Chompers (ogn-006-298); 'When you discard me, you may pay [F] to play me.' — " +
    "423.1.b / 429.2 (discarded trigger, card is in the Trash), 403.1.b.1 / 405.1 (optional base cost paid " +
    "with [F]), 356.1 (the play ignores the rest of the cost), 148.1.a (base).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: DISCARDED_TRIGGER_WHEN,
      cost: { energy: 0, powerAmount: 1, powerDomain: "Fury" },
      ruleBasis:
        "core-20261009: Flame Chompers — 'When you discard me, you may pay [F] to play me.' (423.1.b, 403.1.b.1, 356.1)",
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const options = {
          playerId: item.controllerId,
          instanceId: item.instanceId,
          from: "trash" as const,
          destination: { kind: "base" as const },
          ignore: "all" as const,
        };
        const unit = unitInControllerTrash(state, item.instanceId, item.controllerId);
        if (unit && electGrantedPlay(state, item, unit, { from: "trash", destination: "ordinary", ignore: "all" })) return;
        if (!playFromZoneSupport(state, options).supported) {
          ctx.log("Flame Chompers: not in your trash / not playable — no play (359.3.e.5)");
          return;
        }
        playUnitFromZone(state, options);
        ctx.log(`Flame Chompers: paid [F] and played ${item.instanceId} from trash to base (356.1)`);
      },
    },
  ],
};

// ─── Banish-then-play cards (Portal Rescue / Thrill of the Hunt / Temporal Breach) ─────

export const PORTAL_RESCUE_ENTITY_ID = "Portal Rescue::Spell";

export const PortalRescue: CardDefinition = {
  entityId: PORTAL_RESCUE_ENTITY_ID,
  name: "Portal Rescue",
  cardType: "Spell",
  timing: ["action"],
  cost: { energy: 3, powerAmount: 1, powerDomain: "Mind" },
  targets: [friendlyBoardUnit],
  requires: ["targeting", "banish", "play-from-zone", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Portal Rescue (ogn-102-298); '[Action] Banish a friendly unit, then play it to base, ignoring " +
    "its cost.' — 159.2.a (Action), 355.9 (friendly unit), 428.1 (banish, owner's Banishment), 356.1 (cost " +
    "ignored), 148.1.a (base), 359.3.e.5 (target re-checked). Its owner plays the Unit to their base.",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : findUnit(state, targetId);
    if (targetId === undefined || unit === undefined || unit.controllerId !== item.controllerId || !isUnitInstance(unit)
      || (unit.zone !== "base" && unit.zone !== "battlefield")) {
      ctx.log("Portal Rescue: target mistargeted — instruction ignored (359.3.e.5)");
      return;
    }
    banishThenPlay(ctx, unit, unit.ownerId, { kind: "base" }, "Portal Rescue");
  },
};

export const THRILL_OF_THE_HUNT_ENTITY_ID = "Thrill of the Hunt::Spell";

export const ThrillOfTheHunt: CardDefinition = {
  entityId: THRILL_OF_THE_HUNT_ENTITY_ID,
  name: "Thrill of the Hunt",
  cardType: "Spell",
  timing: ["reaction"],
  // Signature printing: 2 Energy + 1 Power, Fury / Body (any of the card's Domains, 135.2.e.6.c).
  cost: { energy: 2, powerAmount: 1, powerDomain: "Fury", powerDomains: ["Fury", "Body"] },
  targets: [friendlyBoardUnit],
  requiresBattlefieldChoice: true,
  requires: ["targeting", "banish", "play-from-zone", "battlefield-choice", "reaction", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Thrill of the Hunt (unl-184-219); '[Reaction] Banish a friendly unit, then its owner plays it to " +
    "any battlefield, ignoring its cost.' — 159.2.b (Reaction), 355.9 (friendly unit), 355.10.d (battlefield choice), " +
    "428.1 (banish, owner's Banishment), 356.1 (cost ignored), 355.2 (battlefield must exist). The OWNER plays it.",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : findUnit(state, targetId);
    if (targetId === undefined || unit === undefined || unit.controllerId !== item.controllerId || !isUnitInstance(unit)
      || (unit.zone !== "base" && unit.zone !== "battlefield")) {
      ctx.log("Thrill of the Hunt: target mistargeted — instruction ignored (359.3.e.5)");
      return;
    }
    const chosen = item.battlefieldChoice;
    if (!isBattlefieldIndex(ctx.state, chosen)) {
      ctx.log("Thrill of the Hunt: no battlefield chosen — instruction ignored (355.10.d)");
      return;
    }
    banishThenPlay(ctx, unit, unit.ownerId, { kind: "battlefield", battlefieldIndex: chosen }, "Thrill of the Hunt");
  },
};

export const TEMPORAL_BREACH_ENTITY_ID = "Temporal Breach::Spell";

export const TemporalBreach: CardDefinition = {
  entityId: TEMPORAL_BREACH_ENTITY_ID,
  name: "Temporal Breach",
  cardType: "Spell",
  // Hidden spell: the Switcheroo pattern (hidden.ts is the facedown path; the Action timing is the play window).
  timing: ["action"],
  cost: { energy: 2, powerAmount: 1, powerDomain: "Mind" },
  targets: [anyBoardUnit],
  facedownPlay: {},
  facedownDeflectPayment: true,
  requires: ["hidden", "targeting", "banish", "play-from-zone", "power-payment"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: Temporal Breach (ven-066-166); '[Hidden] Banish a unit, then its owner plays it to the same " +
    "location, ignoring its cost.' — 811.1.a (Hidden), 355.9 (a unit), 428.1 (banish, owner's Banishment), 356.1 " +
    "(cost ignored), 148.1.a / 355.2 (same Battlefield, or the owner's Base only where it stood). Fails closed when " +
    "the same location cannot be named (Base of a player other than its owner).",
  resolve: (ctx: ResolveContext) => {
    const { state, item } = ctx;
    const targetId = item.targetInstanceIds[0];
    const unit = targetId === undefined ? undefined : findUnit(state, targetId);
    if (targetId === undefined || unit === undefined) {
      ctx.log("Temporal Breach: target mistargeted — instruction ignored (359.3.e.5)");
      return;
    }
    const location = boardLocationOf(unit);
    // "Same location": a Base is only the owner's Base if the Unit stood at its owner's Base.
    if (location === undefined || (location.kind === "base" && unit.controllerId !== unit.ownerId)) {
      ctx.log("Temporal Breach: the same location cannot be named — instruction ignored (fail closed)");
      return;
    }
    banishThenPlay(ctx, unit, unit.ownerId, location, "Temporal Breach");
  },
};

// ─── Registration ─────────────────────────────────────────────

/** Registered printings that use the shared play-from-zone instructions. */
export const PROD_NH_DEFINITIONS: readonly CardDefinition[] = [
  {
    entityId: "Ava Achiever::Unit", name: "Ava Achiever", cardType: "Unit",
    cost: { energy: 5, powerAmount: 0, powerDomain: "Mind" }, targets: [], requires: ["play-from-zone", "triggered-ability"],
    ruleBasis: "core-20261009: ogn-107-298 / 356.1 / 383.4.e", resolve: () => {},
    triggeredAbilities: [{ when: "attacked", ruleBasis: "ogn-107-298 / 383.4.e",
      handChoice: { owner: "self", optional: true, description: "a card with Hidden from your hand", ruleBasis: "ogn-107-298",
        isEligible: card => card.keywords.some(keyword => keyword.toLowerCase() === "hidden"),
        play: { from: "hand", destination: "here", ignore: "all", instructionPower: "Mind" } }, resolve: resolveChosenHandMove }],
  },
  {
    entityId: "Here to Help::Spell", name: "Here to Help", cardType: "Spell", timing: ["action"],
    cost: { energy: 2, powerAmount: 1, powerDomain: "Body" }, targets: [], requires: ["play-from-zone"],
    facedownPlay: {}, ruleBasis: "core-20261009: sfd-111-221 / 356.1 / 811.1.d.5",
    handChoice: { owner: "self", optional: true, description: "a unit from your hand", isEligible: card => card.cardType === "Unit",
      ruleBasis: "sfd-111-221", play: { from: "hand", destination: "controlledBattlefield", energyReduction: 3 } },
    resolve: resolveChosenHandMove,
  },
  TheHarrowing,
  Soulgorger,
  FlameChompers,
  PortalRescue,
  ThrillOfTheHunt,
  TemporalBreach,
];

export const PROD_NH_BLOCKED: readonly { name: string; entityId: string; reason: string }[] = Object.freeze([]);

export function registerProdNhAll(): void {
  for (const def of PROD_NH_DEFINITIONS) {
    if (!hasCardDefinition(def.entityId)) registerCard(def);
  }
}

registerProdNhAll();
