/**
 * Round 64 · WP-A — first REAL consumer of the `backline` mechanism.
 *
 *   Enthusiastic Promoter — unl-043-219. Unit (Calm, Uncommon).
 *   3 Energy, no Power (0), 2 Might, domain ["Calm"].
 *   Printed text:
 *     "[Backline] (I must be assigned combat damage last.)
 *      When I hold, [Buff] all units here. (Give each a +1 [M] buff if it
 *      doesn't have one.)"
 *
 * Both printed clauses are already-implemented engine paths — nothing here
 * changes an engine module:
 *
 *  1. [Backline] (rule 826) — the passive damage-assignment keyword. Round 63
 *     completed the last bucket (826.3) and the assigning player's order choice
 *     inside it (826.4.b). The engine recognises this entity in
 *     `tank.ts::BACKLINE_UNIT_ENTITY_IDS` ("Enthusiastic Promoter::Unit") and
 *     also reads the instance's printed `keywords` list, so the definition
 *     carries `keywords: ["Backline"]` as card data.
 *
 *  2. "When I hold, [Buff] all units here." — a Hold Score ability
 *     (471.2 / 473.2.b / 383.4.d). scoring.ts buffers the Hold; triggers.ts
 *     turns it into a `kind: "held"` event and applies the two halves of the
 *     Condition (383.4.d.2.a source present at that Battlefield,
 *     383.4.d.2.b source controller is the player who Held). The ability is
 *     choice-free, so it auto-finalizes (402) and resolves through the ordinary
 *     FEPR machinery (340.1). The Effect is the existing Buff primitive
 *     (buffs.ts::buffUnit): +1 Might while on board, and a Unit that already
 *     has a buff is left untouched ("if it doesn't have one", 143.2.c).
 *
 * Scope of "all units here" (359.3.f.1-2): every Unit at the source's location at
 * resolution, BOTH controllers, including the source itself. That is the
 * printed wording — it is not restricted to "friendly" or "other" units. A
 * facedown card is not a Unit (355.9.a.3 / 811.1.c.1) and is skipped.
 *
 * Printed characteristics note: the shared `CardDefinition` intentionally does
 * NOT carry Might or printed keywords (they are denormalized from CardInfo onto
 * each CardInstance — see carddefs.ts and cards-hunt.ts). This module keeps the
 * real card's `might` and `keywords` on its definition as typed metadata for
 * the consumer and its tests, without widening the shared interface.
 */
import type { CardDefinition } from "./carddefs.js";
import { registerCard, hasCardDefinition } from "./carddefs.js";
import { buffUnit } from "./buffs.js";
import { findBoardCard } from "./gear.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

export const ENTHUSIASTIC_PROMOTER_ENTITY_ID = "Enthusiastic Promoter::Unit";

/**
 * The real card's definition plus its printed characteristics. `CardDefinition`
 * itself stays unchanged; the extra fields are data-only (never read by the
 * engine), mirroring the card-data surface used to create CardInstances.
 */
export type EnthusiasticPromoterDefinition = CardDefinition & {
  /** Printed Might (card data; not part of the shared cost model). */
  might: number;
  /** Denormalized printed keyword list (806 / 826). */
  keywords: string[];
};

export const EnthusiasticPromoter: EnthusiasticPromoterDefinition = {
  entityId: ENTHUSIASTIC_PROMOTER_ENTITY_ID,
  name: "Enthusiastic Promoter",
  cardType: "Unit",
  cost: { energy: 3, powerAmount: 0, powerDomain: "Calm" },
  might: 2,
  keywords: ["Backline"],
  targets: [],
  // "backline" = the [Backline] passive keyword (826); "triggered-ability" =
  // the Hold Score ability framework; "buff" = the [Buff] Effect primitive.
  requires: ["backline", "triggered-ability", "buff"],
  // Both printed clauses are implemented; no gap is left behind.
  supportNotes: [],
  ruleBasis:
    "unl-043-219; [Backline] — 'I must be assigned combat damage last' " +
    "(rules 826, 826.1, 826.3); 'When I hold, [Buff] all units here.' — Hold " +
    "Score ability (rules 471.2, 473.2.b, 383.4.d, 383.4.d.2.a, 383.4.d.2.b, " +
    "402, 340.1); [Buff] = +1 [M] while on board, no stacking when a buff is " +
    "already present (buffs.ts, 143.2.c).",
  // A Unit is not a spell: both printed clauses are non-play effects.
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "held",
      ruleBasis:
        "471.2 / 473.2.b / 383.4.d — 'When I hold, [Buff] all units here.' " +
        "(presence 383.4.d.2.a, controller 383.4.d.2.b; [Buff] 143.2.c)",
      resolve: (ctx) => {
        const source = findBoardCard(ctx.state, ctx.item.instanceId);
        if (!source) return;
        const units = source.zone === "base"
          ? ctx.state.players.flatMap((player) => player.base).filter((card) =>
              card.zone === "base" && card.controllerId === source.controllerId)
          : source.battlefieldIndex === undefined ? undefined : ctx.state.battlefields[source.battlefieldIndex]?.units;
        if (!units) return;
        let gainedCount = 0;
        for (const unit of units) {
          if (!isUnitInstance(unit) || unit.hidden) continue;
          const gained = buffUnit(ctx.state, unit.instanceId, appliedByItem(ctx.item));
          if (gained) gainedCount += 1;
          ctx.log(
            gained
              ? `Enthusiastic Promoter: [Buff] +1 Might to ${unit.instanceId}`
              : `Enthusiastic Promoter: ${unit.instanceId} already buffed — no second buff`,
          );
        }
        const location = source.zone === "base" ? "base" : `battlefield ${source.battlefieldIndex}`;
        ctx.log(`Enthusiastic Promoter: Hold at ${location} — buffed ${gainedCount} unit(s)`);
      },
    },
  ],
};

/**
 * Register the card once. `hasCardDefinition` keeps the call idempotent: a
 * second call (module reload, explicit test call) is a no-op instead of a
 * duplicate-registration throw, matching every other `registerX` helper.
 */
export function registerEnthusiasticPromoter(): void {
  if (!hasCardDefinition(ENTHUSIASTIC_PROMOTER_ENTITY_ID)) {
    registerCard(EnthusiasticPromoter);
  }
}

registerEnthusiasticPromoter();
