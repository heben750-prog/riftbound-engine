/**
 * R85 — LeBlanc Deceiver #2 resolution primitive (unl-199-219 / unl-235-219).
 *
 * Printed text (Legend):
 *   "When you conquer or hold, you may discard 1 and exhaust me to play a ready
 *    Reflection unit token there. It becomes a copy of another unit there.
 *    Give it [Temporary]."
 *
 * SCOPE OF THIS MODULE (R85 close-out — the Legend IS registered, PARTIAL):
 *   `playLeBlancReflection` is the EFFECT: "play a ready Reflection unit
 *   token THERE (a Battlefield, never Base), it becomes a copy of another unit
 *   there, give it [Temporary]". It composes existing primitives only:
 *     - tokens.ts::createToken("Reflection::ready-temporary", location: bf)  (440.1/440.2, 187.6, 184.1)
 *     - copy.ts::applyCopyCharacteristics                                    (479.1.b, 479.1.b.1, 479.1.c)
 *   The COST ("discard 1 and exhaust me", 403.1.b.1) is `costWithinInstruction:
 *   { kind: "exhaustSelf", discardHand: 1 }`: `finalizeTrigger.discardInstanceId`
 *   names the player's hand card (enumerated one action per hand card; an empty
 *   hand / exhausted Legend rejects the finalization, the "you may" decline stays).
 *   "another unit there" is a resolution-time CHOICE: with >= 2 candidates the
 *   resolution opens the mandatory `copyUnitThere` pause
 *   (`pendingSequentialChoice` -> `chooseSequentialUnit`); the token is played
 *   only after the answer. 0 candidates => no pause, token stays 0 Might.
 *   PARTIAL: the discard cost cannot resume a trash replacement pause.
 *
 *   - With multiple candidates the resolving ability pauses and passes the choice
 *     to the primitive (`copySourceInstanceId`).
 *   - A supplied choice that is not "another unit there" is rejected with an
 *     Error and leaves the state untouched (no token, no copy).
 *   - No candidate at all: the copy instruction is ignored (359.3.e.5); the
 *     token stays at its printed 0 Might with [Temporary] (187.6, 816).
 *
 * Rule basis: 440.1/440.2 (play a token to a location), 184.1/184.3 (ready entry;
 * copy + [Temporary] applied by the creating effect), 187.6 (Reflection 0 Might),
 * 479.1.b / 479.1.b.1 / 479.1.c (copyable traits are the printed-or-copied base
 * traits, never layer-modified values — buffs are NOT carried), 816 ([Temporary]
 * is a status, not a copyable trait, and survives the copy), 359.3.e.5.
 */
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { UnsupportedRule } from "./effects.js";
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { DiscardPauseSignal } from "./discard.js";
import { beginCopyUnitThereChoice } from "./sequential-choice.js";
import { applyCopyCharacteristics } from "./copy.js";
import { playToken } from "./actions.js";
import { isUnitInstance } from "./unit-type.js";

export const LEBLANC_DECEIVER_ENTITY_ID = "LeBlanc Deceiver::Legend";

/** What still limits the (registered) Legend — these are its PARTIAL support notes. */
export const LEBLANC_REFLECTION_BLOCKERS: readonly string[] = Object.freeze([
]);

/** Face-up Units at a Battlefield (355.9.a.1 Board Unit), in stable zone order. */
export function leBlancCopyCandidates(state: GameState, battlefieldIndex: number): CardInstance[] {
  const bf = state.battlefields[battlefieldIndex];
  if (!bf) throw new Error(`LeBlanc Deceiver: battlefield ${String(battlefieldIndex)} does not exist`);
  return bf.units.filter((u) => isUnitInstance(u) && !u.hidden);
}

export interface LeBlancReflectionOptions {
  /** The Legend's controller — also the token's controller (182). */
  controllerId: PlayerId;
  /** "there" — the Battlefield that was conquered/held. Never Base. */
  battlefieldIndex: number;
  /** The player's choice of "another unit there"; required when >= 2 candidates. */
  copySourceInstanceId?: string;
}

export interface LeBlancReflectionResult {
  token: CardInstance | undefined;
  /** The unit copied, or undefined when no candidate existed (instruction ignored). */
  copiedFrom: CardInstance | undefined;
}

export function playLeBlancReflection(
  state: GameState,
  options: LeBlancReflectionOptions,
  log: (message: string) => void = () => {},
): LeBlancReflectionResult {
  // Candidates are read BEFORE the token exists, so "another" holds by construction.
  const candidates = leBlancCopyCandidates(state, options.battlefieldIndex);

  let source: CardInstance | undefined;
  if (options.copySourceInstanceId !== undefined) {
    source = candidates.find((c) => c.instanceId === options.copySourceInstanceId);
    if (source === undefined) {
      throw new Error(
        `LeBlanc Deceiver: ${options.copySourceInstanceId} is not another unit at battlefield ${String(options.battlefieldIndex)}`,
      );
    }
  } else if (candidates.length === 1) {
    source = candidates[0]; // forced: the only legal answer, nothing is invented
  } else if (candidates.length > 1) {
    throw new UnsupportedRule(
      "355.10",
      `LeBlanc Deceiver: ${candidates.length} candidate units; choosing 'another unit there' at resolution is not supported`,
    );
  }

  // 440.2: the token is played to the Battlefield (not Base) — "there".
  const token = playToken(state, {
    specId: "Reflection::ready-temporary",
    controllerId: options.controllerId,
    location: options.battlefieldIndex,
  });
  if (!token) return { token, copiedFrom: undefined };
  log(`LeBlanc Deceiver: ready Reflection ${token.instanceId} at battlefield ${String(options.battlefieldIndex)}`);

  if (source === undefined) {
    log("LeBlanc Deceiver: no other unit there — copy ignored (359.3.e.5); token stays 0 Might + [Temporary]");
    return { token, copiedFrom: undefined };
  }

  // 816: [Temporary] is a status; a copy replaces Rules Text, so re-assert it once.
  const statusKeywords = [...(token.keywords ?? [])];
  applyCopyCharacteristics(state, token, { instanceId: source.instanceId }, "permanent");
  const keywords = (token.keywords ??= []);
  for (const keyword of statusKeywords) if (!keywords.includes(keyword)) keywords.push(keyword);
  log(`LeBlanc Deceiver: ${token.instanceId} copies ${source.instanceId} (might=${String(token.might)})`);
  return { token, copiedFrom: source };
}

// ─── The Legend (registration) ───────────────────────────────────────────────

/** Resolution shared by the conquer and hold halves of the printed trigger. */
function resolveLeBlancReflection(ctx: ResolveContext): void {
  const { state, item } = ctx;
  // 355.10.a / 473.2: "there" is the Scored Battlefield, carried on the item.
  const battlefieldIndex = item.triggerEventBattlefieldIndex;
  if (battlefieldIndex === undefined) {
    throw new UnsupportedRule("355.10.a", "LeBlanc Deceiver: the triggering Battlefield was not carried on the Chain item");
  }
  const log = (message: string): void => ctx.log(message);
  if (item.sequentialChoiceAnswered === true) {
    // Resumed after the `copyUnitThere` pause: apply exactly the recorded choice.
    playLeBlancReflection(
      state,
      {
        controllerId: item.controllerId,
        battlefieldIndex,
        ...(item.sequentialChoiceInstanceId === undefined ? {} : { copySourceInstanceId: item.sequentialChoiceInstanceId }),
      },
      log,
    );
    return;
  }
  const candidates = leBlancCopyCandidates(state, battlefieldIndex);
  if (candidates.length >= 2) {
    // Player CHOICE at resolution (not a target): never picked by the engine.
    beginCopyUnitThereChoice(state, item.chainItemId, item.controllerId, battlefieldIndex);
    ctx.log("LeBlanc Deceiver: the controller chooses another unit there for the Reflection to copy");
    throw new DiscardPauseSignal();
  }
  // 0 candidates (copy ignored, 359.3.e.5) or exactly 1 (forced) — no decision exists.
  playLeBlancReflection(state, { controllerId: item.controllerId, battlefieldIndex }, log);
}

const LEBLANC_RULE_BASIS =
  "core-20261009: unl-199-219 / unl-235-219; 'When you conquer or hold, you may discard 1 and exhaust me to " +
  "play a ready Reflection unit token there. It becomes a copy of another unit there. Give it [Temporary].' - " +
  "174.2.b/384.2 (Legend Zone source), 473.2.a/b + 383.4.c/d (conquer/hold Score abilities), 403.1 (you may), " +
  "403.1.b.1 (cost within the instruction: discard 1 + exhaust me), 423.1.a, 416.1.b, 440.1/440.2, 479.1.b, 816.";

export function leBlancScoreAbility(when: "conquered" | "held", resolve = resolveLeBlancReflection, ruleBasis = LEBLANC_RULE_BASIS) {
  return {
    when,
    sourceZone: "legendZone" as const,
    optional: true,
    costWithinInstruction: { kind: "exhaustSelf" as const, discardHand: 1 as const },
    condition: (_state: unknown, source: { controllerId: PlayerId }, event: { kind: string; playerId?: PlayerId } | undefined) =>
      event?.kind === when && event.playerId === source.controllerId,
    ruleBasis,
    resolve,
  };
}

export const LeBlancDeceiver: CardDefinition = {
  entityId: LEBLANC_DECEIVER_ENTITY_ID,
  name: "LeBlanc - Deceiver",
  cardType: "Other",
  cost: { energy: 0, powerAmount: 0, powerDomain: "Universal" },
  targets: [],
  requires: ["triggered-ability", "token-create", "copy", "temporary-keyword", "discard", "exhaust"],
  supportNotes: [...LEBLANC_REFLECTION_BLOCKERS],
  ruleBasis: LEBLANC_RULE_BASIS,
  resolve: () => {},
  triggeredAbilities: [leBlancScoreAbility("conquered"), leBlancScoreAbility("held")],
};

export function registerLeBlancDeceiver(): void {
  if (!hasCardDefinition(LEBLANC_DECEIVER_ENTITY_ID)) registerCard(LeBlancDeceiver);
}
