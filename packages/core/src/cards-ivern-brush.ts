/**
 * IVERN-2 — Ivern - Green Father (Legend, unl-195-219) and the Brush Battlefield token (187.8).
 *
 * and Overnumbered printings carry the same ability text without the parenthetical):
 *   Ivern:  "When you conquer or hold, you may exhaust me to replace that battlefield with a Brush battlefield
 *            token. (Bird, Cat, Dog, Poro, and Ivern units have +1 :rb_might: in Brush. It can be swapped back
 *            when scored.)"
 *   Brush (187.8, owner brief; not in the card snapshot — tokens.ts TOKEN specs cite 187.8):
 *            "Bird, Cat, Dog, Poro, and Ivern units here have +1 [M]."
 *            "When you score here, you may replace this with the battlefield it replaced."
 *
 * Ivern (Legend, Legend Zone source):
 *  - 473.2.a / 473.2.b / 383.4.c / 383.4.d: two Score abilities — "when you conquer" (`conquered`) and
 *    "when you hold" (`held`) — each keyed to the Score performed by Ivern's controller (383.3.a, the
 *    `playerId === source.controllerId` Condition, as Renata does for hold).
 *  - 174.2.b / 384.2: active from the Legend Zone (`sourceZone: "legendZone"`).
 *  - 403.1 / 403.1.b.1 / 416.1.b: "you may exhaust me" is an optional cost WITHIN the instruction, paid at
 *    finalization (`costWithinInstruction: exhaustSelf`) — the SAME existing mechanism Vi / Renata use (C2).
 *  - 439.3 / 439.5: "replace that battlefield with a Brush battlefield token" — `applyBattlefieldReplace` on the
 *    scored battlefield (`triggerEventBattlefieldIndex`). The scored Battlefield's control, units and Score are
 *    untouched (439.1.a); the Replaced card is recorded on the slot, not Banished (439.5.a).
 *  - The Replace is an INSTRUCTION of a resolving ability, not a priority action, so it does not pass through the
 *    priority gate of `validateBattlefieldReplace` (439.2.a is the instructed-by-an-effect path). Only the
 *    structural check (the token is a Battlefield token body, 439.3.b.1) is repeated here.
 *
 * Brush (Battlefield token, domainless, 187.8):
 *  - Static: "Bird, Cat, Dog, Poro, and Ivern units here have +1 [M]." — a Battlefield-sourced Might aura
 *    (permanent-modifier.ts `unitsAtSourceBattlefield`, both players, 170.8 / 190.6.d) with the ANY-OF tag list
 *    `BRUSH_BUFFED_TAGS`. One layer (143.2.c Might modifier); no tag system change.
 *  - 473.2.a / 473.2.b / 383.3.a: "When you score here, you may replace this with the battlefield it replaced."
 *    Two Battlefield-sourced Score abilities (`held`, `conquered`), optional (403.1). Resolution restores the
 *    most recent LIVE replaced layer (`liveReplacedHistory`, 439.6 / 439.7.b.1) through `applyBattlefieldSwapBack`.
 *    With no live layer the instruction does nothing (439.7.c). The Brush token itself stops existing (439.6).
 *
 * No GameState field is added. Every new value is derived from the slot (`cardEntityId`, `replacedFrom`) and the
 * existing trigger / aura pipelines; the semantic hash changes only in games that actually use Ivern / Brush.
 */
import type { CardDefinition, ResolveContext, TriggeredAbilityDefinition } from "./carddefs.js";
import { getCardDefinition, hasCardDefinition, registerBattlefieldCard, registerCard } from "./carddefs.js";
import { registerPermanentMightAura } from "./permanent-modifier.js";
import { sourceBattlefieldIndexOf } from "./triggers.js";
import {
  applyBattlefieldReplace,
  applyBattlefieldSwapBack,
  liveReplacedHistory,
} from "./battlefield-replace.js";

export const IVERN_GREEN_FATHER_ENTITY_ID = "Ivern Green Father::Legend";
/** The Brush Battlefield token body (187.8, NON_UNIT_TOKEN_SPECS in tokens.ts). */
export const BRUSH_ENTITY_ID = "Brush::Battlefield";

/** "Bird, Cat, Dog, Poro, and Ivern units here have +1 [M]" — ANY-OF the listed printed traits (187.8). */
export const BRUSH_BUFFED_TAGS: readonly string[] = Object.freeze(["Bird", "Cat", "Dog", "Poro", "Ivern"]);
/** "+1 [M]" — the Brush aura's Might bonus. */
export const BRUSH_MIGHT_BONUS = 1;

// ─── Ivern - Green Father (Legend) ───────────────────────────

/**
 * Shared Ivern resolution: replace the battlefield that Scored with a Brush token (439.3). The scored
 * battlefield is the trigger event's `battlefieldIndex` (the synthetic source is the Legend, so the index is
 * carried on the Chain item, 473.2.a / 473.2.b). A battlefield index that is missing is a bug, not a no-op.
 */
function ivernReplaceScoredBattlefield(ctx: ResolveContext): void {
  const battlefieldIndex = ctx.item.triggerEventBattlefieldIndex;
  if (battlefieldIndex === undefined) {
    throw new Error("Ivern - Green Father: Score event carried no battlefield index (473.2) — refusing to guess");
  }
  // 439.3: the replacing object is always a Battlefield token (439.3.b.1); the structural check is static here.
  applyBattlefieldReplace(ctx.state, {
    type: "replaceBattlefield",
    player: ctx.item.controllerId,
    battlefieldIndex,
    tokenEntityId: BRUSH_ENTITY_ID,
  });
  ctx.log(`Ivern - Green Father: replaced Battlefield ${String(battlefieldIndex)} with Brush (439.3)`);
}

/** "When you conquer, … you may exhaust me to replace that battlefield with a Brush battlefield token." (473.2.a) */
const IVERN_CONQUER_ABILITY: TriggeredAbilityDefinition = {
  when: "conquered",
  sourceZone: "legendZone",
  optional: true,
  costWithinInstruction: { kind: "exhaustSelf" },
  // "you" = the Legend's controller (383.3.a); the Score event names the scorer (same shape as Renata's hold).
  condition: (_state, source, event) => {
    const e = event as { kind?: string; playerId?: number } | undefined;
    return e?.kind === "conquered" && e.playerId === source.controllerId;
  },
  ruleBasis:
    "core-20261009: unl-195-219; 'When you conquer or hold, you may exhaust me to replace that battlefield with a " +
    "Brush battlefield token.' — 473.2.a / 383.4.c (Conquer), 174.2.b / 384.2 (Legend Zone source), 403.1 / 403.1.b.1 " +
    "/ 405.1 (you may; exhaust me is a cost within the instruction, 416.1.b), 439.3 (replace with a Battlefield token), " +
    "439.5 / 439.5.a (the replaced card is Replaced, not Banished).",
  resolve: (ctx: ResolveContext) => ivernReplaceScoredBattlefield(ctx),
};

/** "When you hold, … you may exhaust me to replace that battlefield with a Brush battlefield token." (473.2.b) */
const IVERN_HOLD_ABILITY: TriggeredAbilityDefinition = {
  when: "held",
  sourceZone: "legendZone",
  optional: true,
  costWithinInstruction: { kind: "exhaustSelf" },
  condition: (_state, source, event) => {
    const e = event as { kind?: string; playerId?: number } | undefined;
    return e?.kind === "held" && e.playerId === source.controllerId;
  },
  ruleBasis:
    "core-20261009: unl-195-219; 'When you conquer or hold, you may exhaust me to replace that battlefield with a " +
    "Brush battlefield token.' — 473.2.b / 383.4.d (Hold), 174.2.b / 384.2 (Legend Zone source), 403.1 / 403.1.b.1 / " +
    "405.1 (you may; exhaust me is a cost within the instruction, 416.1.b), 439.3 (replace with a Battlefield token), " +
    "439.5 / 439.5.a (the replaced card is Replaced, not Banished).",
  resolve: (ctx: ResolveContext) => ivernReplaceScoredBattlefield(ctx),
};

export const IvernGreenFather: CardDefinition = {
  entityId: IVERN_GREEN_FATHER_ENTITY_ID,
  name: "Ivern - Green Father",
  cardType: "Legend",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["triggered-ability", "exhaust"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-195-219; 'When you conquer or hold, you may exhaust me to replace that battlefield with a " +
    "Brush battlefield token.' — 473.2.a / 473.2.b (Conquer / Hold), 174.2.b / 384.2 (Legend Zone), 403.1.b.1 / 416.1.b " +
    "(exhaust me within the instruction), 439.3 / 439.5 (Battlefield Replace).",
  resolve: () => {},
  triggeredAbilities: [IVERN_CONQUER_ABILITY, IVERN_HOLD_ABILITY],
};

// ─── Brush (Battlefield token) ───────────────────────────────

/**
 * "When you score here, you may replace this with the battlefield it replaced." — one Battlefield-sourced Score
 * ability. Resolution restores the most recent live replaced layer; a slot that no longer holds this Brush
 * (359.3.e) or has no live layer (439.7.c) is left unchanged.
 */
function brushSwapBackTrigger(when: "held" | "conquered"): TriggeredAbilityDefinition {
  const ruleBasis =
    `187.8 Brush — 'When you score here, you may replace this with the battlefield it replaced.' — ` +
    `473.2.${when === "held" ? "b" : "a"} (${when === "held" ? "Hold" : "Conquer"} Score ability at this Battlefield), ` +
    "383.3.a (the scorer is the ability's controller), 439.7 / 439.7.b.1 (Swap Back to a live layer), 439.6 " +
    "(the Brush token stops existing), 439.7.c (nothing to return to: no effect).";
  return {
    when,
    optional: true,
    targets: [],
    ruleBasis: `core-20261009: ${ruleBasis}`,
    resolve: (ctx: ResolveContext) => {
      // Battlefield-sourced ability: the source is the synthetic `bf:<index>` (the Battlefield itself).
      const battlefieldIndex = sourceBattlefieldIndexOf(ctx.item.instanceId);
      if (battlefieldIndex === undefined) {
        throw new Error("Brush: Score ability source is not a Battlefield (bf:<index>, 473.2) — refusing to guess");
      }
      const bf = ctx.state.battlefields[battlefieldIndex]!;
      if (bf.cardEntityId !== BRUSH_ENTITY_ID) {
        ctx.log(`Brush: Battlefield ${String(battlefieldIndex)} no longer holds this Brush — nothing to swap back (359.3.e)`);
        return;
      }
      const history = liveReplacedHistory(bf);
      if (history.length === 0) {
        ctx.log(`Brush: nothing live to swap back to at Battlefield ${String(battlefieldIndex)} (439.7.c)`);
        return;
      }
      // The most recent live layer = the battlefield this Brush replaced (439.7.b.1 top of the stack).
      const restored = applyBattlefieldSwapBack(ctx.state, {
        type: "swapBackBattlefield",
        player: ctx.item.controllerId,
        battlefieldIndex: battlefieldIndex,
        historyIndex: history.length - 1,
      });
      ctx.log(`Brush: swapped back to ${restored.restoredEntityId} at Battlefield ${String(battlefieldIndex)} (439.7)`);
    },
  };
}

export const BrushBattlefieldToken: CardDefinition = {
  entityId: BRUSH_ENTITY_ID,
  name: "Brush",
  cardType: "Battlefield",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Colorless" },
  targets: [],
  requires: ["triggered-ability", "permanent-modifier", "continuous-effect"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: 187.8 (Brush battlefield token, domainless) — 'Bird, Cat, Dog, Poro, and Ivern units here have +1 " +
    "[M].' (143.2.c, 170.8 / 190.6.d) and 'When you score here, you may replace this with the battlefield it replaced.' " +
    "(473.2, 439.7).",
  resolve: () => {},
  triggeredAbilities: [brushSwapBackTrigger("held"), brushSwapBackTrigger("conquered")],
};

// Brush: static +1 Might to the listed tags at its Battlefield, both players (170.8 / 190.6.d).
registerPermanentMightAura(BRUSH_ENTITY_ID, [
  { amount: BRUSH_MIGHT_BONUS, scope: { kind: "unitsAtSourceBattlefield", controller: "any", tags: BRUSH_BUFFED_TAGS } },
]);

// ─── Registration ────────────────────────────────────────────

let registered = false;

/** Register Ivern (default registry) and the Brush token carrier (battlefield registry). Idempotent. */
export function registerIvernBrush(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(IvernGreenFather.entityId)) registerCard(IvernGreenFather);
  if (getCardDefinition(BrushBattlefieldToken.entityId) === undefined) registerBattlefieldCard(BrushBattlefieldToken);
}

registerIvernBrush();
