/**
 * LEGEND-13 — Fiora - Grand Duelist (FULL). Master Yi - Wuju Master is NOT registered (PARTIAL, see below).
 *
 * Printed text (canonical-1110 `rulesTextRaw`, identical across opp-205-221 / sfd-205-221 / sfd-251-221):
 *   Fiora Grand Duelist: "When one of your units becomes [Mighty], you may exhaust me to channel 1 rune exhausted.
 *     (A unit is Mighty while it has 5+ :rb_might:.)"
 *
 * Fiora - Grand Duelist (FULL):
 *  - 174.2.b / 384.2 / 174.6: a Legend is an active source only from its Legend Zone; the ability declares
 *    `sourceZone: "legendZone"` and is walked by triggers.ts::collectLegendSourcedTriggers.
 *  - 383.4 / 383.3.a: "one of your units" — the becomesMighty event's playerId is the Unit's controller; the
 *    Legend's controller must match (conditionFulfilled, `becomesMighty` branch).
 *  - The Mighty crossing itself is produced by triggers.ts::drainMightyCrossings, which now stays armed while a
 *    Legend-zone source declares the trigger (LEGEND-13 scan extension in hasBecomesMightyConsumer).
 *  - 403.1 / 403.1.b.1 / 405.1 / 416.1.b: "you may exhaust me" is an optional cost WITHIN the instruction
 *    (`costWithinInstruction: exhaustSelf`), paid at finalization. An Exhausted Fiora cannot pay it and the
 *    ability is not performed (triggers.ts costWithinInstructionRejection).
 *  - 431 / 431.3: "channel 1 rune exhausted" — `channelRunes(…, 1, { arriveExhausted: true })`; an empty Rune
 *    Deck channels nothing (431.3: as many as possible).
 *  - No targets. The ability does not depend on which Unit crossed beyond its controller (a Mighty Unit of
 *    the Legend's controller is the only condition).
 *
 * Master Yi - Wuju Master (PARTIAL — not registered, to avoid a half-card that silently drops a clause):
 *  - "[Level 6][>] Your units have +1 [M]." — EXPRESSIBLE: a `PermanentMightAura` with `scope: allFriendlyUnits`
 *    and `minControllerXp: 6` (permanent-modifier.ts), read live from the source controller's XP (824.1.c).
 *  - "[Level 11][>] Your units enter ready." — NOT EXPRESSIBLE: the entry-ready flag
 *    `otherFriendlyUnitsEnterReady` (carddefs.ts) is a static boolean read by
 *    battlefield-control.ts::friendlyUnitsEnterReadyFor, with no controller-XP gate; `minControllerXp` only feeds
 *    Might auras. Adding a gate would be a new definition field, so the card stays unregistered.
 *
 * No new field enters `semanticStateHash`: the only state written is the existing channel / rune zone fields and
 * the existing trigger / chain entries.
 */
import type { CardDefinition, ResolveContext, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { channelRunes } from "./resources.js";
import { BECOMES_MIGHTY_TRIGGER_WHEN } from "./triggers.js";

export const FIORA_GRAND_DUELIST_ENTITY_ID = "Fiora Grand Duelist::Legend";

/** "you may exhaust me to channel 1 rune exhausted" — the channel count (431). */
export const FIORA_GRAND_DUELIST_CHANNEL_COUNT = 1;

/**
 * "When one of your units becomes [Mighty], you may exhaust me to channel 1 rune exhausted."
 * (174.2.b / 384.2, 383.3.a, 403.1.b.1, 416.1.b, 431).
 */
const FIORA_GRAND_DUELIST_MIGHTY_ABILITY: TriggeredAbilityDefinition = {
  when: BECOMES_MIGHTY_TRIGGER_WHEN,
  sourceZone: "legendZone",
  optional: true,
  costWithinInstruction: { kind: "exhaustSelf" },
  ruleBasis:
    "core-20261009: Fiora Grand Duelist; 'When one of your units becomes [Mighty], you may exhaust me to channel 1 " +
    "rune exhausted.' — 174.2.b / 384.2 (Legend Zone source), 383.3.a (your units: event controller), 403.1 / " +
    "403.1.b.1 / 405.1 (you may; exhaust me is a cost within the instruction), 416.1.b (exhaust), 431 (channel " +
    "1 rune exhausted; 431.3 channels as many as possible).",
  resolve: (ctx: ResolveContext) => {
    const channeled = channelRunes(ctx.state, ctx.item.controllerId, FIORA_GRAND_DUELIST_CHANNEL_COUNT, { arriveExhausted: true });
    ctx.log(`Fiora - Grand Duelist: channels ${channeled.length} rune exhausted (431)`);
  },
};

export const FioraGrandDuelist: CardDefinition = {
  entityId: FIORA_GRAND_DUELIST_ENTITY_ID,
  name: "Fiora - Grand Duelist",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["triggered-ability", "exhaust", "mighty", "channel-rune"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: opp-205-221 / sfd-205-221 / sfd-251-221; 'When one of your units becomes [Mighty], you may exhaust " +
    "me to channel 1 rune exhausted.' — 174.2.b / 384.2 (Legend Zone), 383.3.a (your units), 403.1.b.1 (exhaust me " +
    "within the instruction), 416.1.b, 431 (channel exhausted), mighty (5+ Might).",
  resolve: () => {},
  triggeredAbilities: [FIORA_GRAND_DUELIST_MIGHTY_ABILITY],
};

// ─── Registration ────────────────────────────────────────────

let registered = false;

/** Register Fiora - Grand Duelist (default registry). Idempotent. */
export function registerLegendBatch13(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(FioraGrandDuelist.entityId)) registerCard(FioraGrandDuelist);
}

registerLegendBatch13();
