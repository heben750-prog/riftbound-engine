/**
 * LEGEND-16 — Yordle Kennen, Heart of the Tempest (ven-155-166; canonical `Yordle Kennen Heart of the Tempest::Legend`).
 *
 *   "When you play a card from anywhere other than your hand, empower me.
 *    [Action][>] Disempower me, :rb_exhaust:: Give a unit [Assault 2] this turn. (+2 :rb_might: while it's an attacker.)"
 *
 * Status: FULL (see tests/legend16-played-facts.test.ts). The origin of the play is read from the
 * `cardPlayed.originZone` fact, which every play producer now writes (actions.ts::pushCardPlayedEvents,
 * play-from-zone.ts, cards-blind-fury.ts, cards-fizz-trickster.ts, flow.ts, actions.ts facedown / trash plays).
 *
 * Rule basis:
 *  - "anywhere other than your hand" (ruling in this batch): a card played from the Trash, Banishment, the Main
 *    Deck (reveal-play) or the Facedown Zone (811.1.b, 811.1.c.3) is played from a non-hand zone. A card played
 *    from hand is not. The origin is the zone the card was taken from (`originZone`), not where it ends up.
 *  - Fail closed: an event whose origin is unknown (`originZone` absent) is NOT treated as a non-hand play, so an
 *    unwired producer can only make Kennen miss a trigger, never fire one it should not.
 *  - 383.4.a / P1: "when you play a card" is the `cardPlayed` event (any card type). 383.2.a.1: "you" is the
 *    Condition (`event.playerId === source.controllerId`).
 *  - 174.2.b / 384.2: a Legend's ability is evaluated from its Legend Zone (`sourceZone: "legendZone"`).
 *  - 827.2.a / 442.1.b/c: "empower me" is the idempotent empowerSource path (already Empowered = no change).
 *  - "[Action][>] Disempower me, :rb_exhaust:: ..." is an activated ability (377.1) whose costs are Disempower the
 *    source (443.1.a) and [Exhaust] (416.2, 143.3). Same shape as Mel, Soul's Reflection (cards-empower-legends.ts).
 *  - 831.1 / 831.1.c: "[Assault 2]" granted until end of turn (`grantAssault`, amount 2, untilEndOfTurn).
 *  - 355.9.a.1 / 355.10: "a unit" is a unit target anywhere on the Board (base or battlefield, `location: "board"`).
 *  - 143.2.c / 317.2.c: the "+2 [M] while it's an attacker" clause is the Assault keyword's own rule (+X Might while
 *    attacking), applied by the keyword, not by this card.
 */
import type { ActivatedAbilityContext } from "./activated.js";
import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { empowerSource } from "./empower.js";
import { grantAssault } from "./effects.js";
import { findBoardCard } from "./gear.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isFaceUpUnit } from "./unit-type.js";
import { CARD_PLAYED_TRIGGER_WHEN } from "./triggers.js";
import type { CardInstance, PlayerId } from "./types.js";

export const KENNEN_HEART_OF_THE_TEMPEST_ENTITY_ID = "Yordle Kennen Heart of the Tempest::Legend";

/** "Give a unit [Assault 2] this turn." — the printed Assault amount. */
export const KENNEN_HEART_OF_THE_TEMPEST_ASSAULT = 2;

/**
 * The trigger condition: "When you play a card from anywhere other than your hand".
 * Read only from the `cardPlayed` event's facts; an unknown origin never matches (fail closed).
 */
export function playedFromOutsideHandByController(
  source: CardInstance,
  event: { kind: string; playerId?: PlayerId; originZone?: string } | undefined,
): boolean {
  if (!event || event.kind !== "cardPlayed") return false;
  if (event.playerId !== source.controllerId) return false;
  return event.originZone !== undefined && event.originZone !== "hand";
}

export const KennenHeartOfTheTempest: CardDefinition = {
  entityId: KENNEN_HEART_OF_THE_TEMPEST_ENTITY_ID,
  name: "Yordle, Kennen - Heart of the Tempest",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "" },
  targets: [],
  requires: ["empower", "empowered", "triggered-ability", "activated-ability", "exhaust", "assault", "temporary-modifier"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ven-155-166; 'When you play a card from anywhere other than your hand, empower me. " +
    "[Action][>] Disempower me, [Exhaust]: Give a unit [Assault 2] this turn.' — " +
    "383.4.a/P1 (cardPlayed) + cardPlayed.originZone (the zone the card was played from; fail closed when unknown), " +
    "383.2.a.1 ('you' = controller), 174.2.b (Legend Zone source), 827.2.a / 442.1.b/c (empower me), " +
    "443.1.a (Disempower cost), 416.2 / 143.3 (Exhaust cost), 355.9.a.1 (a unit on the Board), 831.1 (Assault 2).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: CARD_PLAYED_TRIGGER_WHEN,
      sourceZone: "legendZone",
      condition: (_state, source, event) =>
        playedFromOutsideHandByController(source, event as Parameters<typeof playedFromOutsideHandByController>[1]),
      ruleBasis:
        "core-20261009: ven-155-166 — 'When you play a card from anywhere other than your hand, empower me.' " +
        "(383.4.a/P1 cardPlayed.originZone, 174.2.b, 827.2.a, 442.1.b/c)",
      resolve: (ctx: ResolveContext) => {
        const gained = empowerSource(ctx.state, ctx.item.instanceId, appliedByItem(ctx.item));
        ctx.log(
          gained
            ? "Yordle Kennen, Heart of the Tempest: empowered (827.2.a)"
            : "Yordle Kennen, Heart of the Tempest: already Empowered — no change (442.1.b)",
        );
      },
    },
  ],
};

function kennenHeartActivated() {
  return {
    costDisempowerSource: true,
    costExhaust: true,
    captureSingleBoardTarget: true as const,
    targets: [{ kind: "unit" as const, scope: "any" as const, location: "board" as const }],
    effectText: "[Action][>] Disempower me, :rb_exhaust:: Give a unit [Assault 2] this turn.",
    resolve: (ctx: ActivatedAbilityContext) => {
      const targetId = ctx.targetInstanceIds?.[0];
      const target = targetId && findBoardCard(ctx.state, targetId);
      if (!target || !isFaceUpUnit(target)) {
        ctx.log("Yordle Kennen, Heart of the Tempest: chosen unit is no longer a legal Board target (359.3.e.5)");
        return;
      }
      grantAssault(
        ctx.state,
        target.instanceId,
        KENNEN_HEART_OF_THE_TEMPEST_ASSAULT,
        "untilEndOfTurn",
        KENNEN_HEART_OF_THE_TEMPEST_ENTITY_ID,
        ctx.instanceId,
      );
      ctx.log(`Yordle Kennen, Heart of the Tempest: gave unit ${targetId} [Assault 2] this turn (831.1)`);
    },
  };
}

// ─── Registration ────────────────────────────────────────────

let registered = false;

export function registerLegendBatch16(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(KennenHeartOfTheTempest.entityId)) registerCard(KennenHeartOfTheTempest);
  if (activatedAbilitiesOf(KENNEN_HEART_OF_THE_TEMPEST_ENTITY_ID).length === 0) {
    registerActivatedAbilities(KENNEN_HEART_OF_THE_TEMPEST_ENTITY_ID, [kennenHeartActivated()]);
  }
}

registerLegendBatch16();
