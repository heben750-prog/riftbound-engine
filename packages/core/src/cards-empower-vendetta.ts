/**
 * R85 SLOT=`empower-vendetta` — Covert Informant (ven-057-166), the second
 * production consumer of the Empower [Cost] ACTIVATED KEYWORD (827).
 *
 * Card
 * ────
 *   Covert Informant   ven-057-166  (Vendetta #057, Uncommon, Mind)
 *       Unit — 3 Energy, 1 Power (Mind), 4 Might.
 *       "[Empower] [3] ([3]: Empower me. Use only if not Empowered.)"
 *       "[Empowered][>] When I move, draw 1."
 *
 * Why no new machinery
 * ────────────────────
 *  - The "[Empower] [3]" half is EXACTLY 827.1.c.1 and is already implemented by
 *    `cards-empower-cost.ts::empowerCostAbility` over the activated-ability
 *    machinery: it charges the printed cost through the ordinary 356 payment
 *    path, refuses an already-Empowered source at enumeration AND validation
 *    (`requiresSourceNotEmpowered`, 827.1.c.1) and applies the keyword effect
 *    through `empower.ts::empowerSource` (827.2 — the STATUS only, 443.1).
 *    Reusing that builder is what makes this card a real consumer rather than a
 *    second copy of the same rules text. No GameState field is added.
 *  - The "[Empowered][>]" half is a Triggered Ability (828.1.b: the text after
 *    the marker is granted while the status is held) on the `moved` trigger
 *    (383.1/383.4), gated by a `condition` that re-reads the LIVE status at
 *    trigger-fire time (not at card registration, and not a snapshot taken when
 *    the card became Empowered). A Unit that is not Empowered therefore never
 *    triggers; a Unit that loses the status before the Move completes never
 *    triggers either.
 *
 * Rule basis (Core Rules 2026-10-09, effective with the Radiance update —
 * 827 renumbered; the pre-update 2026-07-16 lock numbered the same clause 441)
 *  - 827.1 / 827.1.b / 827.1.b.1 / 827.1.c.1  Empower [Cost] activated keyword,
 *    cost Empowers the source, the source is not a target, "play only if not
 *    Empowered".
 *  - 827.2 / 443.1 / 443.2  the action Empowers the source; Empowered is a
 *    binary Board status and grants no Might by itself.
 *  - 442.1.b / 442.1.c  an Empowered object cannot be Empowered again.
 *  - 828.1.b  "[Empowered][>] [text]" grants the text while the status is held.
 *  - 383.1 / 383.4  "When I move" names the completing Move of THIS source (a
 *    Recall, 458.1, is not a Move and never fires it).
 *  - 431  draw one card (Burn Out handled by the shared draw path).
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { registerActivatedAbilities, activatedAbilitiesOf } from "./activated.js";
import { empowerCostAbility } from "./cards-empower-cost.js";
import { drawCards } from "./effects.js";
import { isEmpowered } from "./empower.js";

export const COVERT_INFORMANT_ENTITY_ID = "Covert Informant::Unit";

/** `[Empower] [3]` — a pure Energy component (827.1.c.2). */
export const COVERT_INFORMANT_EMPOWER_ENERGY = 3;

/** "[Empowered][>] When I move, draw 1." — drawn cards per trigger. */
export const COVERT_INFORMANT_MOVE_DRAW = 1;

/**
 * "[Empowered][>] When I move, draw 1."
 * 828.1.b: the clause exists only while the status is held, so the trigger is
 * gated on the live status at fire time (443.1 — the controller's/permanent's
 * current state, which can also have been removed by a Disempower).
 */
function resolveCovertInformantMove(ctx: ResolveContext): void {
  const sourceId = ctx.item.instanceId;
  if (!isEmpowered(ctx.state, sourceId)) {
    // 828.1.b / 443.2: the granted clause is gone with the status. Nothing is
    // drawn and no RNG is consumed (a draw would need the deck, and skipping it
    // must not perturb the shared RNG stream).
    ctx.log(`Covert Informant: ${sourceId} is not Empowered — clause absent (828.1.b)`);
    return;
  }
  drawCards(ctx.state, ctx.item.controllerId, COVERT_INFORMANT_MOVE_DRAW, ctx.rng);
  ctx.log(
    `Covert Informant: moved while Empowered — draws ${COVERT_INFORMANT_MOVE_DRAW} (828.1.b / 431)`,
  );
}

export const CovertInformant: CardDefinition = {
  entityId: COVERT_INFORMANT_ENTITY_ID,
  name: "Covert Informant",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 1, powerDomain: "Mind" },
  targets: [],
  requires: ["empower", "empowered", "triggered-ability", "move", "draw"],
  supportNotes: [],
  ruleBasis:
    "ven-057-166; '[Empower] [3] ([3]: Empower me. Use only if not Empowered.) " +
    "[Empowered][>] When I move, draw 1.' — 827.1.b/827.1.b.1/827.1.c.1 " +
    "(Empower activated keyword: cost Empowers the source, source is not a " +
    "target, play only if not Empowered), 827.2/443.1 (status only, no Might), " +
    "442.1.b/442.1.c (no re-Empower), 828.1.b ([Empowered][>] clause held with " +
    "the status), 383.1/383.4 (moved event of this source), 431 (draw 1).",
  // A Unit is not a Spell: its printed text is a triggered ability.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "moved",
      condition: (state, source) => isEmpowered(state, source.instanceId),
      ruleBasis:
        "828.1.b — '[Empowered][>] When I move, draw 1.' gated on the live " +
        "Empowered status (443.1); 383.1/383.4 moved event; 431 draw.",
      resolve: resolveCovertInformantMove,
    },
  ],
};

export function registerEmpowerVendettaCards(): void {
  if (!hasCardDefinition(CovertInformant.entityId)) registerCard(CovertInformant);
  // Idempotent like the card registry: re-running a registration pass (the
  // suite imports both index.ts and this module) must not throw.
  if (activatedAbilitiesOf(CovertInformant.entityId).length > 0) return;
  registerActivatedAbilities(CovertInformant.entityId, [
    empowerCostAbility({ energy: COVERT_INFORMANT_EMPOWER_ENERGY }),
  ]);
}
