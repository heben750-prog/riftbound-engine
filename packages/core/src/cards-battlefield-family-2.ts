/**
 * Battlefield family 2 — two Battlefields that were BLOCKED in the registry (cards-g1-d.ts header):
 *
 *   Forgotten Monument  sfd-209-221  "Players can't score here until their third turn."
 *   Sigil of the Storm  ogn-287-298  "When you conquer here, recycle one of your runes."
 *
 * Both are Battlefields, so both register in the `battlefield` scope (`registryScopeOf`), the scope a
 * Battlefield zone expects (real-deck-readiness.ts: EXPECTED_REGISTRY_SCOPES.battlefield). Official text:
 *
 * Forgotten Monument: the scoring gate itself lives in scoring.ts (`scoringLockedHere`, read by both
 * `applyConquer` and `applyHold`); this module only supplies the definition. The card has no triggered ability
 * and no resolution, so `resolve` is inert (a Battlefield is never a Chain item on its own).
 *
 * Sigil of the Storm: a `conquered` Score trigger (473.2.a) for its CONTROLLER only (the conqueror), like every
 * "when you conquer here" Battlefield. The rune is chosen as the effect resolves (355.10.f: "you must recycle
 * one of your runes" is not a target): 0 runes → nothing (422.4); exactly 1 → forced; 2+ → a mandatory
 * `pendingSequentialChoice` pause (`recycleOwnRune`, sequential-choice.ts), answered by `chooseSequentialUnit`.
 * The recycle is plain Recycle to the bottom of the Rune Deck (417.1), adding NO Power (unlike 164.2.b).
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { getCardDefinition, registerBattlefieldCard } from "./carddefs.js";
import { DiscardPauseSignal } from "./discard-signal.js";
import { recycleRuneToDeck } from "./resources.js";
import { beginRecycleOwnRuneChoice } from "./sequential-choice.js";
import { FORGOTTEN_MONUMENT_ENTITY_ID, FORGOTTEN_MONUMENT_FIRST_SCORING_TURN } from "./scoring.js";

export const SIGIL_OF_THE_STORM_ENTITY_ID = "Sigil of the Storm::Battlefield";

/** Battlefields are never played: they print no cost. 0 is the inert placeholder. */
const BATTLEFIELD_COST = { energy: 0, powerAmount: 0, powerDomain: "Colorless" };

export const ForgottenMonument: CardDefinition = {
  entityId: FORGOTTEN_MONUMENT_ENTITY_ID,
  name: "Forgotten Monument",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["continuous-effect"],
  // Empty: a non-empty supportNotes is a PARTIAL marker and blocks strict readiness.
  supportNotes: [],
  ruleBasis:
    "sfd-209-221; 'Players can't score here until their third turn.' — core-20261009: 470 (Scoring), " +
    "471.1 / 471.2 (Conquer and Hold are the only Score methods, both gated), 473.2.c (no Score, no Score " +
    "event), 473.1 (no points). The gate is per scoring player's own turn count: scoring.ts::scoringLockedHere " +
    "(FORGOTTEN_MONUMENT_FIRST_SCORING_TURN = 3, additional-turns.ts::ownTurnNumberOf). Control is not gated.",
  resolve: () => {},
};

export const SigilOfTheStorm: CardDefinition = {
  entityId: SIGIL_OF_THE_STORM_ENTITY_ID,
  name: "Sigil of the Storm",
  cardType: "Battlefield",
  cost: BATTLEFIELD_COST,
  targets: [],
  requires: ["triggered-ability", "recycle"],
  supportNotes: [],
  ruleBasis:
    "ogn-287-298; 'When you conquer here, recycle one of your runes.' — core-20261009: 473.2.a (Conquer Score " +
    "ability, conqueror only), 355.10.f (\"you must recycle one of your runes\" is chosen at resolution, not a " +
    "target), 355.5.b (choice made as the effect resolves), 422.4 (nothing to recycle: the instruction is " +
    "ignored), 417.1 (plain Recycle to the bottom of the Rune Deck; no Power is added, unlike 164.2.b)",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "conquered",
      ruleBasis:
        "ogn-287-298 — 'When you conquer here, recycle one of your runes.' (473.2.a, 355.10.f, 422.4, 417.1)",
      targets: [],
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        const player = state.players[item.controllerId]!;
        if (item.sequentialChoiceAnswered === true) {
          // Resumed after the `recycleOwnRune` pause: recycle exactly the chosen rune.
          const chosenId = item.sequentialChoiceInstanceId;
          if (chosenId === undefined || !recycleRuneToDeck(player, chosenId)) {
            ctx.log("Sigil of the Storm: chosen rune is no longer on your Rune Board — nothing recycled");
            return;
          }
          ctx.log(`Sigil of the Storm: recycled rune ${chosenId} to the bottom of the Rune Deck (417.1)`);
          return;
        }
        const runes = player.runeBoard;
        if (runes.length === 0) {
          // 422.4: nothing to recycle — the instruction is ignored, no pause.
          ctx.log("Sigil of the Storm: no rune on your Rune Board — nothing recycled (422.4)");
          return;
        }
        if (runes.length === 1) {
          // Exactly one candidate: the choice is forced, no decision exists.
          const only = runes[0]!;
          recycleRuneToDeck(player, only.instanceId);
          ctx.log(`Sigil of the Storm: recycled the only rune ${only.instanceId} (417.1)`);
          return;
        }
        // 355.10.f: the controller chooses one of their runes as the effect resolves (mandatory, no null).
        beginRecycleOwnRuneChoice(state, item.chainItemId, item.controllerId);
        ctx.log("Sigil of the Storm: the controller chooses one of their runes to recycle (355.10.f)");
        throw new DiscardPauseSignal();
      },
    },
  ],
};

/**
 * Register both Battlefields (idempotent; module side effect, like every cards-*.ts batch), in the
 * `battlefield` scope. Not RAD-only: both are default-profile cards.
 */
export function registerBattlefieldFamily2(): void {
  if (getCardDefinition(FORGOTTEN_MONUMENT_ENTITY_ID) === undefined) registerBattlefieldCard(ForgottenMonument);
  if (getCardDefinition(SIGIL_OF_THE_STORM_ENTITY_ID) === undefined) registerBattlefieldCard(SigilOfTheStorm);
}

registerBattlefieldFamily2();
