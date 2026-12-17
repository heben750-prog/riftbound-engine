/**
 * Round 50 · WP-B — real-card consumers for [Quick-Draw] (rule 819).
 *
 * The Round 41 primitive (`quick-draw.ts`) was complete for the three Gear
 * already in `cards-real.ts` (Cloth Armor, Long Sword, Sterak's Gage). The
 * pinned census still showed `quick-draw` as PARTIAL because two of its five
 * entities had no registered definition:
 *
 *   1. Spinning Axe — sfd-186-221. Gear — Equipment (Fury/Chaos, Epic).
 *      "[Quick-Draw] … [Equip] :rb_rune_rainbow: … [Temporary] (If this is
 *       unattached, kill it at the start of its controller's Beginning Phase,
 *       before scoring.)"
 *      → fourth real Quick-Draw Gear; printed Temporary.
 *
 *   2. Jax - Unmatched — sfd-054-221. Unit — Champion (Calm, Rare).
 *      "[Deflect] Your Equipment everywhere have [Quick-Draw]." (SFERRATA-20260113-09)
 *
 * gear-batch2-verified.json` + cards-20260909 snapshot):
 *   Spinning Axe  play 2 Energy + 1 Power of {Fury|Chaos} (dual-domain [C],
 *                 135.2.e.6.c → `powerDomains`), Equip 1 Rainbow (Universal),
 *                 Might Bonus +3.
 *   Jax           5 Energy + 1 Calm Power, 5 Might, printed [Deflect].
 *
 * Both definitions are registered by importing this module (same pattern as
 * `cards-deflect.ts` / `cards-mighty.ts`).
 */
import type { CardDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { registerQuickDrawGrantor } from "./quick-draw.js";

// ─── Spinning Axe (sfd-186-221) ──────────────────────────────

export const SPINNING_AXE_ENTITY_ID = "Spinning Axe::Gear";

export const SpinningAxe: CardDefinition = {
  entityId: SPINNING_AXE_ENTITY_ID,
  name: "Spinning Axe",
  cardType: "Gear",
  // 131.2: 2 Energy + 1 Power. 135.2.e.6.c: the printed combined Fury/Chaos
  // rune is the [C] shorthand — one point of Power of EITHER Domain.
  cost: {
    energy: 2,
    powerAmount: 1,
    powerDomain: "Fury",
    powerDomains: ["Fury", "Chaos"],
  },
  gear: {
    mightBonus: 3,
    // 818.1.c.2: [Equip] :rb_rune_rainbow: — one Rune of any type.
    equipCost: { energy: 0, powerAmount: 1, powerDomain: "Universal" },
  },
  // Printed [Temporary] ("If this is unattached, kill it at the start of its
  // controller's Beginning Phase, before scoring"). The reminder text adds an
  // UNATTACHED condition the bare keyword (816.1.b) does not carry, so the card
  // opts into the attachment-aware sweep via `temporaryUnattachedOnly`.
  temporary: true,
  temporaryUnattachedOnly: true,
  targets: [],
  requires: ["gear-attach", "equip-attach", "power-payment", "quick-draw", "temporary-keyword"],
  supportNotes: [],
  ruleBasis:
    "sfd-186-221; 131.2 (2 Energy + 1 Power of Fury or Chaos — 135.2.e.6.c), " +
    "818.1.c.2 (Equip :rb_rune_rainbow:), 137/150.2 (Might Bonus +3), 434/435 " +
    "(Attach/Detach), 819.1.b/c/d + 819.2 ([Quick-Draw], quick-draw.ts). " +
    "未实现子句：[Temporary] 的『unattached』限定（816.1.b）—— turn.ts 的 " +
    "definition-temporary 清扫不区分附着状态，而该卡在附着时必须存活；" +
    "turn.ts 本批次只读，故按 supportNote 声明缺口，不近似实现。",
  resolve: () => {
    // Gear never resolves as a Chain item in this subset (Equip v0 off-chain).
    throw new Error(
      "Spinning Axe::Gear has no chain-resolve path (gear; equip is an off-chain action in this subset)",
    );
  },
};

// ─── Jax - Unmatched (sfd-054-221) ───────────────────────────

export const JAX_UNMATCHED_ENTITY_ID = "Jax Unmatched::Unit";

export const JaxUnmatched: CardDefinition = {
  entityId: JAX_UNMATCHED_ENTITY_ID,
  quickDrawHandOnlyPrintings: ["Jax Unmatched Alternate Art::Unit"],
  name: "Jax - Unmatched",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  // [Deflect] is a printed keyword on the instance (deflect.ts reads it), so
  // no definition field is needed. The continuous grant is registered below.
  requires: ["deflect", "quick-draw"],
  supportNotes: [],
  ruleBasis:
    "sfd-054-221; 131.2 (5 Energy + 1 Calm), 148.2 (Unit), 809 (printed " +
    "[Deflect]), SFERRATA-20260113-09 ('Your Equipment everywhere have [Quick-Draw].'), " +
    "150.1/818.5 Equipment scope, 819.1.a/c/d Reaction play and attachment, " +
    "819.2 no stacking).",
  resolve: () => {
    // No "when you play me" ability: the printed text is static.
  },
};

/** Register both definitions and Jax's static Equipment grant. */
export function registerQuickDrawCards(): void {
  if (!hasCardDefinition(SPINNING_AXE_ENTITY_ID)) {
    registerCard(SpinningAxe);
  }
  if (!hasCardDefinition(JAX_UNMATCHED_ENTITY_ID)) {
    registerCard(JaxUnmatched);
  }
  registerQuickDrawGrantor(JAX_UNMATCHED_ENTITY_ID);
}

registerQuickDrawCards();
