/**
 * Completion Pass lane R1 — batch card registration (real implementations only).
 *
 * PURE module: importing it registers nothing. `cards-real.ts` calls
 * `registerCompletionR1All()` once, next to the other global batch calls.
 *
 * Selection rule: only cards whose every printed clause is already served by an
 * existing engine primitive. Cards that needed a missing primitive were NOT
 * approximated; see "Deferred" below.
 *
 * sourceVersion 20260909):
 *   Soulspinner        ven-123-166  Unit 3 Order / 3 Might   "[Ambush]"
 *   Inferna            unl-002-219  Unit 2 Fury / 1 Might    "[Ambush] [Assault 2]"
 *   Dramatic Visionary unl-062-219  Unit 4 Mind / 4 Might    "[Deathknell][>] [Predict 2]."
 *
 * (lock core-20261009): 822.1.b (Ambush), 807.1.b (Assault Value), 808.1
 * (Deathknell keyword), 437.1 (Predict), 355.1.a / 356.1 (play cost).
 *
 * Deferred (NOT registered here — each needs a primitive this lane does not own):
 *   - Dauntless Vanguard (sfd-093-221), Deadbloom Predator (ogn-161-298):
 *     "may be played to an occupied enemy battlefield" — no play-permission seam
 *     for Unit cards outside Ambush.
 *   - Fretful Feline (ven-071-166): "When I become ready" — no ready TriggerEvent.
 *   - Acceleration Gate (ven-150-166): mixed Unit/Gear/Rune ready targets.
 *   - Stacked Deck (ogn-183-298): marked out-of-scope in cards-look-deck.ts.
 *   - Siren of the Shallows / Trinket Peddler / Sneaky Zeebles etc.: RAD cards,
 *     owned by the RAD opt-in path; not registered globally.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { deathknellAbility } from "./cards-deathknell.js";
import { resolveTriggeredPredict } from "./triggered-predict.js";
import { declarativeCard } from "./card-effects-spec.js";

// ─── 1. Soulspinner (ven-123-166) ──────────────────────────

export const SOULSPINNER_ENTITY_ID = "Soulspinner::Unit";

/**
 * Unit, 3 Energy + no Power, Might 3 (Order). Printed: "[Ambush]".
 * 822.1.b: functionally "I may be played to a battlefield where you control
 * Units" + [Reaction] while being played there. The keyword is read from the
 * CardInstance's denormalized `keywords` (card-data path); no effect text.
 */
export const Soulspinner: CardDefinition = declarativeCard({
  entityId: SOULSPINNER_ENTITY_ID,
  name: "Soulspinner",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["ambush"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ven-123-166; '[Ambush]' — 822.1.b (played to a battlefield " +
    "where you control Units; [Reaction] while being played there), 822.1.a " +
    "(normally present on Units). Vanilla otherwise.",
}, []);

// ─── 2. Inferna (unl-002-219) ──────────────────────────────

export const INFERNA_ENTITY_ID = "Inferna::Unit";

/**
 * Unit, 2 Energy + no Power, Might 1 (Fury). Printed: "[Ambush] [Assault 2]".
 * 822.1.b (Ambush) and 807.1.b / 807.1.b.2 (Assault Value 2 read from the printed
 * keyword while the Unit is an attacker). No effect text.
 */
export const Inferna: CardDefinition = declarativeCard({
  entityId: INFERNA_ENTITY_ID,
  name: "Inferna",
  cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Fury" },
  targets: [],
  requires: ["ambush", "assault"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-002-219; '[Ambush] [Assault 2]' — 822.1.b (Ambush), " +
    "807.1.b / 807.1.b.2 (Assault Value 2 while attacking).",
}, []);

// ─── 3. Dramatic Visionary (unl-062-219) ───────────────────

export const DRAMATIC_VISIONARY_ENTITY_ID = "Dramatic Visionary::Unit";
/** Printed "[Predict 2]". */
export const DRAMATIC_VISIONARY_PREDICT_COUNT = 2;

/**
 * Unit, 4 Energy + no Power, Might 4 (Mind). Printed:
 *   "[Deathknell][>] [Predict 2]."
 * 808.1 (Deathknell keyword; the `died` frame is `deathknellAbility`),
 * 437.1 / 437.1.a (Predict N: look at N, may Recycle any, rest back in any
 * order). The Predict body is the shared `resolveTriggeredPredict` seam used by
 * the other triggered Predict cards (triggered-predict.ts).
 */
export const DramaticVisionary: CardDefinition = {
  entityId: DRAMATIC_VISIONARY_ENTITY_ID,
  name: "Dramatic Visionary",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Mind" },
  targets: [],
  requires: ["deathknell", "predict"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-062-219; '[Deathknell][>] [Predict 2].' — 808.1 / " +
    "808.1.b (Deathknell), 437.1 / 437.1.a (Predict 2).",
  resolve: () => {},
  triggeredAbilities: [
    deathknellAbility(
      (ctx: ResolveContext) => {
        resolveTriggeredPredict(
          ctx,
          "Dramatic Visionary",
          DRAMATIC_VISIONARY_PREDICT_COUNT,
        );
      },
      "core-20261009: unl-062-219 — '[Deathknell][>] [Predict 2].' (808.1, 437.1)",
    ),
  ],
};

// ─── Registration ──────────────────────────────────────────

export const R1_COMPLETION_DEFINITIONS: readonly CardDefinition[] = Object.freeze([
  Soulspinner,
  Inferna,
  DramaticVisionary,
]);

/** Idempotent global registration of every lane R1 definition. */
export function registerCompletionR1All(): void {
  for (const def of R1_COMPLETION_DEFINITIONS) {
    if (hasCardDefinition(def.entityId)) continue;
    registerCard(def);
  }
}
