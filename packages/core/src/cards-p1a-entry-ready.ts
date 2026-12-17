/**
 * P1a — "enters ready" family, registered GLOBALLY (five printings).
 *
 * PURE module: importing it registers nothing. `cards-real.ts` calls
 * `registerP1aEntryReadyDefinitions()` next to the batch 17–23 calls.
 *
 * The Exile — RAD), never from the brief.
 *
 *  - Bushwhack::Spell#1 — "Friendly units enter ready this turn." Sets the
 *    controller's `unitsEnterReadyThisTurn.friendly` record (read by
 *    entry-ready.ts at every Board entry, 369.3). The Gold token is created
 *    exhausted (187.5 / 184.1) and is not a Unit, so it never reads the record.
 *  - Confront::Spell#1 — "Units you play this turn enter ready. Draw 1." Sets
 *    `unitsEnterReadyThisTurn.playedOnlyByPlayer` (plays only, 369.3).
 *  - Firebrand Raider#1 / #2 / #3 / #4 — "I enter ready." (entersReady),
 *    "When you play me, ready all enemy units." (played trigger),
 *    `allUnitsEnterReady` (#3) and `unitsDontReadyInAwaken` (#4).
 *  - The Exile#1 — `unitsPlayedToControlledBattlefieldEnterReady`.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition } from "./carddefs.js";
import { drawCards, readyUnit } from "./effects.js";
import { baseUnitsControlledBy } from "./base-control.js";
import { TOKEN_CREATION_SPECS } from "./tokens.js";
import { playGearToken } from "./actions.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { isUnitInstance } from "./unit-type.js";
import { registerBclassSource } from "./cards-bclass-bind.js";

const GOLD_TOKEN_ENTITY_ID = TOKEN_CREATION_SPECS["Gold::exhausted"]!.tokenEntityId;

export const BUSHWHACK_ENTITY_ID = "Bushwhack::Spell";
export const CONFRONT_ENTITY_ID = "Confront::Spell";
export const FIREBRAND_RAIDER_ENTITY_ID = "Firebrand Raider::Unit";
export const THE_EXILE_ENTITY_ID = "The Exile::Legend";

/**
 * Bushwhack (SFD): "[Hidden] … Friendly units enter ready this turn. Play a Gold
 * gear token exhausted." Costs 2 Energy + 1 Fury Power (rad/sfd attributes).
 */
export const BUSHWHACK: CardDefinition = {
  entityId: BUSHWHACK_ENTITY_ID,
  name: "Bushwhack",
  cardType: "Spell",
  cost: { energy: 2, powerAmount: 1, powerDomain: "Fury" },
  targets: [],
  requires: ["token-create", "power-payment", "hidden"],
  // M2: the printed [Hidden] mode is implemented (allow-list entry in hidden.ts);
  // the card is now reachable from the Facedown Zone (811.1.b-c) as well as from hand.
  supportNotes: [],
  ruleBasis:
    "sfd-Bushwhack; 'Friendly units enter ready this turn. Play a Gold gear token exhausted.' — " +
    "369.3 (entry replacement, entry-ready.ts Bushwhack predicate), 184.1 / 187.5 (Gold token exhausted), 317.2.c (turn-scoped record). " +
    "core-20261009: Hidden Spell facedown mode implemented (107.3.a-d, 811.1.b-c, 811.6, 422.4; hidden.ts allow-list).",
  resolve: (ctx: ResolveContext) => {
    const controllerId = ctx.item.controllerId;
    const player = ctx.state.players[controllerId];
    player.unitsEnterReadyThisTurn = { ...player.unitsEnterReadyThisTurn, friendly: true };
    ctx.log(`Bushwhack: friendly units enter ready this turn (369.3) for player ${controllerId}`);
    playGearToken(ctx.state, {
      tokenEntityId: GOLD_TOKEN_ENTITY_ID,
      controllerId,
      location: "base",
      ready: false,
    });
    ctx.log(`Bushwhack: player ${controllerId} plays a Gold gear token exhausted (187.5)`);
  },
};

/**
 * Confront (OGN): "[Action] … Units you play this turn enter ready. Draw 1."
 * Costs 2 Energy. The record is the plays-only key, so a token created by an
 * effect does not count (369.3).
 */
export const CONFRONT: CardDefinition = {
  entityId: CONFRONT_ENTITY_ID,
  name: "Confront",
  cardType: "Spell",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Colorless" },
  targets: [],
  requires: ["draw"],
  // PARTIAL: the "Play on your turn or in showdowns" timing restriction is the
  // generic Action path; it is not re-checked by this definition.
  supportNotes: [
    "PARTIAL: 'Play on your turn or in showdowns' timing is enforced by the generic Action path, not re-checked here (P1a)",
  ],
  ruleBasis:
    "ogn-Confront; 'Units you play this turn enter ready. Draw 1.' — 369.3 (plays only: " +
    "viaPlay; create token and move are not plays), 431 (draw).",
  resolve: (ctx: ResolveContext) => {
    const controllerId = ctx.item.controllerId;
    const player = ctx.state.players[controllerId];
    player.unitsEnterReadyThisTurn = { ...player.unitsEnterReadyThisTurn, playedOnlyByPlayer: true };
    ctx.log(`Confront: units player ${controllerId} plays this turn enter ready (369.3)`);
    drawCards(ctx.state, controllerId, 1, ctx.rng);
    ctx.log(`Confront: player ${controllerId} draws 1 (431)`);
  },
};

/** Every Unit controlled by `playerId` on the Board (Base control view and Battlefields). */
function unitsControlledBy(state: GameState, playerId: PlayerId): CardInstance[] {
  const out: CardInstance[] = baseUnitsControlledBy(state, playerId).filter((c) => isUnitInstance(c));
  for (const battlefield of state.battlefields) {
    for (const card of battlefield.units) {
      if (card.controllerId === playerId && isUnitInstance(card)) out.push(card);
    }
  }
  return out;
}

/**
 * Firebrand Raider (RAD), 6 Energy + 1 Fury Power, Might 6.
 *   #1 "I enter ready."  (entersReady, 143.4 / 184.1)
 *   #2 "When you play me, ready all enemy units."  (played trigger, 383.4.a.2)
 *   #3 "Other units enter ready."  (allUnitsEnterReady)
 *   #4 "Units don't ready during the Awaken Phase."  (unitsDontReadyInAwaken)
 */
export const FIREBRAND_RAIDER: CardDefinition = {
  entityId: FIREBRAND_RAIDER_ENTITY_ID,
  name: "Firebrand Raider",
  cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Fury" },
  entersReady: true,
  allUnitsEnterReady: true,
  unitsDontReadyInAwaken: true,
  targets: [],
  requires: ["triggered-ability", "power-payment", "continuous-effect"],
  supportNotes: [],
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis: "rad Firebrand Raider#2 — 'When you play me, ready all enemy units.' (383.4.a.2)",
      resolve: (ctx: ResolveContext) => {
        const enemy: PlayerId = ctx.item.controllerId === 0 ? 1 : 0;
        let readied = 0;
        for (const unit of unitsControlledBy(ctx.state, enemy)) {
          if (readyUnit(ctx.state, unit.instanceId)) readied += 1;
        }
        ctx.log(`Firebrand Raider: readies ${readied} enemy unit(s) (383.4.a.2)`);
      },
    },
  ],
  ruleBasis:
    "rad Firebrand Raider#1-#4 — 'I enter ready.' (143.4 / 184.1) / 'When you play me, " +
    "ready all enemy units.' (383.4.a.2) / 'Other units enter ready.' (369.3, allUnitsEnterReady) / " +
    "'Units don't ready during the Awaken Phase.' (turn.ts::readyAllUnits).",
  resolve: () => {},
};

/**
 * The Exile (RAD) Legend: "Units you play to battlefields you control enter
 * ready." Read at entry by entry-ready.ts (unitsPlayedToControlledBattlefieldEnterReady).
 */
export const THE_EXILE: CardDefinition = {
  entityId: THE_EXILE_ENTITY_ID,
  name: "The Exile",
  // CardDefinition has no "Legend" cardType; Legend-zone cards are typed "Other" (cards-r85-batch10.ts).
  cardType: "Other",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["continuous-effect"],
  unitsPlayedToControlledBattlefieldEnterReady: true,
  // Forced hand play: exile-forced-play.test.ts (Bone Skewer); trash play: M7.
  supportNotes: [],
  ruleBasis:
    "rad The Exile#1 — 'Units you play to battlefields you control enter ready.' — 369.3 " +
    "(viaPlay, destination controlled by the playing player at entry; Base and opposing or " +
    "uncontrolled Battlefields do not count).",
  resolve: () => {},
};

const P1A_DEFINITIONS: readonly CardDefinition[] = [BUSHWHACK, CONFRONT, FIREBRAND_RAIDER, THE_EXILE];

export function registerP1aEntryReadyDefinitions(): void {
  for (const def of P1A_DEFINITIONS) {
    if (hasCardDefinition(def.entityId)) continue;
    registerBclassSource("global", def);
  }
}
