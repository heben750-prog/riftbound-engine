/**
 * LEGEND-19 (G4) — event-emission gap: Nasus Curator of the Sands + Sivir Battle Mistress.
 *
 *   Nasus Curator of the Sands::Legend (ven-145-166):
 *     "When you play a unit, gear, or activated ability with Energy cost :rb_energy_7: or more, you may exhaust me
 *      to ready up to 2 runes."
 *   Sivir Battle Mistress::Legend (sfd-203-221 / opp-203-221):
 *     "When you recycle a rune, you may exhaust me to play a Gold gear token exhausted.When one or more enemy units
 *      die, ready me."
 *
 * Events used (new in LEGEND-19, both gated on a declared consumer — see triggers.ts::hasWhenConsumer):
 *  - `activationPaid` (triggers.ts): produced by actions.ts::applyActivateAbility after every cost component is
 *    paid. Carries the activating source, the payer, the PRINTED Energy cost (206.1) and the Energy actually spent.
 *  - `runeRecycled` (triggers.ts): produced by the one board-to-deck diff at the end of actions.ts::applyAction
 *    (every Recycle path moves the same rune from the Rune Board to the Rune Deck, 417.1.b).
 *  - `cardPlayed` (existing, P1): a unit / gear play carries the printed `energyCost`.
 *
 * Status:
 *  - Nasus Curator of the Sands: FULL (tests/legend19-nasus-sivir.test.ts). Two triggers share one effect.
 *  - Sivir Battle Mistress: FULL (same test file). The "one or more enemy units die" clause uses the existing
 *    `unitDied` event; the trigger pass's per-ability dedupe (383.1.b) makes several simultaneous deaths one trigger.
 *
 * Rule basis:
 *  - 383.4.a / P1 (cardPlayed) and 383.4.a (activationPaid, an activated ability being played).
 *  - 206.1: the Energy threshold reads the PRINTED cost; reductions (activatedEnergyDue) do not change it.
 *  - 174.2.b / 384.2: both are Legend-zone triggers (`sourceZone: "legendZone"`).
 *  - 383.2.a.1 / 383.3.a: "you" = the Legend's controller (the event's playerId).
 *  - 403.1 / 403.1.b.1 / 416.1.b: "you may exhaust me" is an optional cost within the instruction
 *    (`costWithinInstruction: exhaustSelf`), paid at finalization; an exhausted Legend cannot pay it.
 *  - 388.1.b / 388.2: "ready up to 2 runes" is the up-to-N pause (beginUpToRunes).
 *  - 417.1.b: a Rune recycled to the Rune Deck; 164.2.b: a Basic Rune's own Recycle is a Recycle.
 *  - 440.1 / 440.2 + GOLD_EXHAUSTED_SPEC: "play a Gold gear token exhausted" (same token as Trove Golem).
 *  - 383.1.b: one trigger per simultaneous fulfilment ("one or more").
 *  - 416.1: "ready me" is readyLegendById (an already Ready Legend is a no-op).
 */
import type { CardDefinition, ResolveContext, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { readyLegendById } from "./effects.js";
import { GOLD_EXHAUSTED_SPEC } from "./cards-token.js";
import { playTokens } from "./actions.js";
import { beginUpToRunes, ACTIVATION_PAID_TRIGGER_WHEN, CARD_PLAYED_TRIGGER_WHEN, RUNE_RECYCLED_TRIGGER_WHEN, UNIT_DIED_TRIGGER_WHEN } from "./triggers.js";

export const NASUS_CURATOR_OF_THE_SANDS_ENTITY_ID = "Nasus Curator of the Sands::Legend";
export const SIVIR_BATTLE_MISTRESS_ENTITY_ID = "Sivir Battle Mistress::Legend";

/** "Energy cost :rb_energy_7: or more" — the printed Energy threshold (206.1). */
export const NASUS_ENERGY_THRESHOLD = 7;
/** "ready up to 2 runes" — the printed count. */
export const NASUS_READY_RUNES_MAX = 2;
/** "play a Gold gear token exhausted" — one token. */
export const SIVIR_GOLD_TOKEN_COUNT = 1;

// ─── Nasus Curator of the Sands ──────────────────────────────

/** "When you play a unit, gear, or activated ability with Energy cost 7 or more" — the played-card half. */
function nasusPlayedHalf(source: { controllerId: number }, event: { kind: string; playerId?: number; cardType?: string; energyCost?: number } | undefined): boolean {
  if (!event || event.kind !== "cardPlayed") return false;
  if (event.playerId !== source.controllerId) return false;
  if (event.cardType === "Spell") return false;
  return (event.energyCost ?? 0) >= NASUS_ENERGY_THRESHOLD;
}

/** "...or activated ability with Energy cost 7 or more" — the activation half (activationPaid). */
function nasusActivationHalf(source: { controllerId: number }, event: { kind: string; playerId?: number; energyCost?: number } | undefined): boolean {
  if (!event || event.kind !== "activationPaid") return false;
  if (event.playerId !== source.controllerId) return false;
  return (event.energyCost ?? 0) >= NASUS_ENERGY_THRESHOLD;
}

function nasusReadyUpToTwoRunes(ctx: ResolveContext): void {
  beginUpToRunes(ctx.state, ctx.item.controllerId, NASUS_READY_RUNES_MAX, NASUS_CURATOR_OF_THE_SANDS_ENTITY_ID);
  ctx.log(`Nasus, Curator of the Sands: ready up to ${NASUS_READY_RUNES_MAX} runes — controller ${ctx.item.controllerId}`);
}

export const NasusCuratorOfTheSands: CardDefinition = {
  entityId: NASUS_CURATOR_OF_THE_SANDS_ENTITY_ID,
  name: "Nasus, Curator of the Sands",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["triggered-ability", "exhaust", "ready"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ven-145-166; 'When you play a unit, gear, or activated ability with Energy cost 7 or more, you may " +
    "exhaust me to ready up to 2 runes.' — 383.4.a / P1 (cardPlayed) and 383.4.a (activationPaid), 206.1 (printed " +
    "Energy cost), 174.2.b / 384.2 (Legend Zone source), 383.2.a.1 / 383.3.a ('you'), 403.1.b.1 (exhaust me within the " +
    "instruction), 416.1.b (Exhaust cost), 388.1.b / 388.2 (up to 2 runes).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: CARD_PLAYED_TRIGGER_WHEN,
      includesTokenPlays: true,
      sourceZone: "legendZone",
      optional: true,
      costWithinInstruction: { kind: "exhaustSelf" },
      condition: (_state, source, event) =>
        nasusPlayedHalf(source, event as Parameters<typeof nasusPlayedHalf>[1]),
      ruleBasis:
        "core-20261009: ven-145-166 — 'When you play a unit or gear with Energy cost 7 or more, you may exhaust me to " +
        "ready up to 2 runes.' (383.4.a / P1, 206.1, 174.2.b, 403.1.b.1, 388.2)",
      resolve: nasusReadyUpToTwoRunes,
    },
    {
      when: ACTIVATION_PAID_TRIGGER_WHEN,
      sourceZone: "legendZone",
      optional: true,
      costWithinInstruction: { kind: "exhaustSelf" },
      condition: (_state, source, event) =>
        nasusActivationHalf(source, event as Parameters<typeof nasusActivationHalf>[1]),
      ruleBasis:
        "core-20261009: ven-145-166 — 'When you play an activated ability with Energy cost 7 or more, you may exhaust me " +
        "to ready up to 2 runes.' (383.4.a, 206.1, 174.2.b, 403.1.b.1, 388.2)",
      resolve: nasusReadyUpToTwoRunes,
    },
  ],
};

// ─── Sivir Battle Mistress ───────────────────────────────────

const SIVIR_RECYCLE_ABILITY: TriggeredAbilityDefinition = {
  when: RUNE_RECYCLED_TRIGGER_WHEN,
  sourceZone: "legendZone",
  optional: true,
  costWithinInstruction: { kind: "exhaustSelf" },
  condition: (_state, source, event) => {
    const e = event as { kind?: string; playerId?: number } | undefined;
    return e?.kind === "runeRecycled" && e.playerId === source.controllerId;
  },
  ruleBasis:
    "core-20261009: sfd-203-221; 'When you recycle a rune, you may exhaust me to play a Gold gear token exhausted.' — " +
    "417.1.b (Rune recycled), 383.2.a.1 / 383.3.a ('you'), 174.2.b (Legend Zone source), 403.1.b.1 (exhaust me within " +
    "the instruction), 440.1 / 440.2 (Gold token exhausted).",
  resolve: (ctx: ResolveContext) => {
    const tokens = playTokens(ctx.state, {
      specId: GOLD_EXHAUSTED_SPEC,
      controllerId: ctx.item.controllerId,
      location: "base",
      count: SIVIR_GOLD_TOKEN_COUNT,
    });
    ctx.log(`Sivir, Battle Mistress: played ${tokens.length} Gold gear token exhausted (440.1)`);
  },
};

const SIVIR_DIES_ABILITY: TriggeredAbilityDefinition = {
  when: UNIT_DIED_TRIGGER_WHEN,
  sourceZone: "legendZone",
  condition: (_state, source, event) => {
    const e = event as { kind?: string; playerId?: number } | undefined;
    return e?.kind === "unitDied" && e.playerId !== source.controllerId;
  },
  ruleBasis:
    "core-20261009: sfd-203-221 — 'When one or more enemy units die, ready me.' — 383.2.c/383.4 (unitDied), " +
    "383.1.b (one trigger per simultaneous fulfilment), 174.2.b (Legend Zone source), 416.1 (ready me).",
  resolve: (ctx: ResolveContext) => {
    const readied = readyLegendById(ctx.state, ctx.item.instanceId);
    ctx.log(
      readied
        ? "Sivir, Battle Mistress: readied (416.1)"
        : "Sivir, Battle Mistress: already Ready — no change (416.1.b)",
    );
  },
};

export const SivirBattleMistress: CardDefinition = {
  entityId: SIVIR_BATTLE_MISTRESS_ENTITY_ID,
  name: "Sivir, Battle Mistress",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["triggered-ability", "exhaust", "ready", "recycle", "token-create"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: sfd-203-221; 'When you recycle a rune, you may exhaust me to play a Gold gear token exhausted. " +
    "When one or more enemy units die, ready me.' — 417.1.b (Recycle), 383.4 (unitDied), 403.1.b.1, 416.1, 440.1.",
  resolve: () => {},
  triggeredAbilities: [SIVIR_RECYCLE_ABILITY, SIVIR_DIES_ABILITY],
};

// ─── Registration ────────────────────────────────────────────

let registered = false;

/** Register Nasus Curator of the Sands and Sivir Battle Mistress (default registry). Idempotent. */
export function registerLegendBatch19(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(NasusCuratorOfTheSands.entityId)) registerCard(NasusCuratorOfTheSands);
  if (!hasCardDefinition(SivirBattleMistress.entityId)) registerCard(SivirBattleMistress);
}

registerLegendBatch19();
