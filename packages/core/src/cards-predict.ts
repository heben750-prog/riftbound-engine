/** Clairvoyance (ven-056-166) resolves the controller's Predict 5 answer before drawing two cards. */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { predictInstruction, spellInstructions } from "./spell-instructions.js";
import { drawWithBurnOut } from "./burnout.js";

export { resolvePredictFor } from "./spell-instructions.js";

export const CLAIRVOYANCE_ENTITY_ID = "Clairvoyance::Spell";

/** Number of cards Clairvoyance Predicts (printed "Predict 5"). */
export const CLAIRVOYANCE_PREDICT_COUNT = 5;
/** Cards drawn after the Predict (printed "Draw 2"). */
export const CLAIRVOYANCE_DRAW_COUNT = 2;

/**
 * Historical support-note identifier retained for clients reading older coverage reports.
 */
export const CLAIRVOYANCE_SUPPORT_NOTE = "predict-choice-not-a-legal-action";

// ─── Real consumer ───────────────────────────────────────────

export const Clairvoyance: CardDefinition = {
  entityId: CLAIRVOYANCE_ENTITY_ID,
  name: "Clairvoyance",
  cardType: "Spell",
  // Printed [Reaction]: legal in Neutral Open, Showdown Open and Closed States.
  timing: ["reaction"],
  cost: { energy: 7, powerAmount: 0, powerDomain: "Mind" },
  // "[Predict 5]" is a Limited Action with no target; "Draw 2" targets nothing.
  targets: [],
  // Predict has no dedicated `requires` tag yet (mechanics.ts is outside this
  // stream), so the tags below describe the instructions that DO have one:
  // the ordered Predict-then-Draw sequence and the Burn Out-aware draw.
  requires: ["reaction", "predict", "sequential-instructions", "draw", "burnout"],
  ruleBasis:
    "ven-056-166; [Reaction] 159.2.b/338.1.a.2; Predict 437.1 (look at one, may " +
    "Recycle), 436.1.a (look at N, Recycle any number, rest back in any order), " +
    "437.2 (Limited Action), 436.4/437.4.a (as many as possible, no Burn Out); " +
    "Draw 2 = 315.4-style draw with Burn Out 431; 355.8 (no targets); 131.2 " +
    "(7 Energy, no Power). Printed: '[Reaction] [Predict 5]. Draw 2.'",
  ...spellInstructions(
    predictInstruction("Clairvoyance", CLAIRVOYANCE_PREDICT_COUNT),
    ctx => {
      drawWithBurnOut(ctx.state, ctx.item.controllerId, CLAIRVOYANCE_DRAW_COUNT, ctx.rng);
      ctx.log(`Clairvoyance: controller draws ${CLAIRVOYANCE_DRAW_COUNT} (Burn Out-aware, 431)`);
    },
  ),
};

export function registerPredictCards(): void {
  if (!hasCardDefinition(Clairvoyance.entityId)) {
    registerCard(Clairvoyance);
  }
}

registerPredictCards();
