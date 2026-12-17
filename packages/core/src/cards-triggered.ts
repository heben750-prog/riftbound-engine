/**
 * Round 44 · Stream A — REAL consumers for the two new trigger events.
 *
 *   Jinx Rebel — pr-202-298 (Riftbound Promotional Cards #202, Unit, Chaos).
 *     "When you discard one or more cards, ready me and give me +1 [Might]
 *      this turn."
 *     Data (card-pool-entities.json, sourceVersion 20260909): 5 Energy +
 *     1 Chaos Power, Might 5, domains ["Chaos"].
 *
 *   Fiora Worthy — sfd-180-221 (Spiritforged #180, Unit, Order).
 *     "When a unit you control becomes [Mighty], you may pay [O] to ready it.
 *      (A unit is Mighty while it has 5+ [M].)"
 *     Data: 3 Energy + 0 Power, Might 3, domains ["Order"].
 *
 * Event wiring (frozen in triggers.ts / types.ts):
 *  - `discarding` — ONE aggregate event per COMPLETED discard instruction
 *    (producer: discard.ts::applyDiscardChoice; 423.1.b). Jinx's condition is
 *    "you" = the controller of the source, matched by the engine, so the
 *    definition carries no extra `condition` and the ability is choice-free
 *    (auto-finalized per 402).
 *  - `becomesMighty` — emitted only on an UPWARD crossing of 5+ effective
 *    Might (producer: triggers.ts::drainMightyCrossings). Fiora's condition is
 *    "a unit you control", matched by the engine.
 *
 * SUPPORT GAP (fail loud, never faked): Fiora's "you may pay [O]" is an
 * optional cost INSIDE a triggered ability. The engine's trigger finalizer
 * rejects costs within instructions (403.1.b.1: `finalizeTrigger` throws
 * UnsupportedRule). The definition therefore carries the printed cost and
 * `optional: true` — the event and the Pending trigger are fully wired, but a
 * controller trying to finalize it fails loudly instead of getting a free
 * ready. `supportNotes: ["trigger-optional-cost"]` records the gap.
 *
 * Registration is a module side effect, same style as cards-mighty.ts /
 * cards-discard.ts. `cards-real.ts` is deliberately untouched.
 */
import type { CardDefinition, TriggeredAbilityDefinition } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { findUnit, modifyMight, readyUnit } from "./effects.js";
import {
  BECOMES_MIGHTY_TRIGGER_WHEN,
  DISCARDING_TRIGGER_WHEN,
} from "./triggers.js";

export const JINX_REBEL_ENTITY_ID = "Jinx Rebel::Unit";
export const FIORA_WORTHY_ENTITY_ID = "Fiora Worthy::Unit";

/**
 * "When you discard one or more cards, ready me and give me +1 [Might] this
 * turn." (423.1.b). Choice-free: the engine detects, finalizes and resolves it
 * (402 / 340.1).
 */
const JINX_DISCARD_ABILITY: TriggeredAbilityDefinition = {
  when: DISCARDING_TRIGGER_WHEN,
  ruleBasis:
    "pr-202-298; 'When you discard one or more cards, ready me and give me " +
    "+1 [Might] this turn.'; 423.1.b (discard triggers run after the discard); " +
    "416.1 (Ready); 143.2.c / 317.2.c (+1 [M] until end of turn)",
  resolve: (ctx) => {
    // 383.2.c.2: if the source left the Board before resolution, there is no
    // permanent to ready or buff — the effect does nothing (no invented
    // target). The trigger itself was already placed on the Chain legitimately.
    const unit = findUnit(ctx.state, ctx.item.instanceId);
    if (unit === undefined || (unit.zone !== "base" && unit.zone !== "battlefield")) {
      ctx.log(
        `Jinx Rebel: source ${ctx.item.instanceId} is no longer on the Board — nothing to ready`,
      );
      return;
    }
    readyUnit(ctx.state, unit.instanceId);
    modifyMight(
      ctx.state,
      unit.instanceId,
      1,
      "untilEndOfTurn",
      JINX_REBEL_ENTITY_ID,
      unit.instanceId,
    );
    ctx.log(
      `Jinx Rebel: player ${ctx.item.controllerId} discarded — ready + +1 [M] this turn`,
    );
  },
};

export const JinxRebel: CardDefinition = {
  entityId: JINX_REBEL_ENTITY_ID,
  name: "Jinx Rebel",
  cardType: "Unit",
  // 131.2: 5 Energy + 1 Chaos Power (pinned snapshot pr-202-298).
  cost: { energy: 5, powerAmount: 1, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability"],
  supportNotes: [],
  ruleBasis:
    "pr-202-298; 'When you discard one or more cards, ready me and give me " +
    "+1 [Might] this turn.'; 423.1.b, 416.1, 143.2.c, 317.2.c; 148.2 (Unit), " +
    "131.2 (5 Energy + 1 Chaos Power), 5+ Might reminder.",
  // A Unit is not a spell: playing it runs no effect of its own.
  resolve: () => {},
  triggeredAbilities: [JINX_DISCARD_ABILITY],
};

/**
 * "When a unit you control becomes [Mighty], you may pay [O] to ready it."
 *
 * The optional Power cost is NOT finalized by this engine (403.1.b.1 costs
 * within instructions are unsupported). Keeping `cost` on the definition is
 * what makes the gap LOUD: `finalizeTrigger` throws instead of silently
 * readying for free. The event itself is fully wired (see supportNotes).
 */
const FIORA_BECOMES_MIGHTY_ABILITY: TriggeredAbilityDefinition = {
  when: BECOMES_MIGHTY_TRIGGER_WHEN,
  optional: true,
  cost: { energy: 0, powerAmount: 1, powerDomain: "Order" },
  ruleBasis:
    "sfd-180-221; 'When a unit you control becomes [Mighty], you may pay [O] " +
    "to ready it.'; 403.1 (you may), 403.1.b.1 (cost within instructions — " +
    "UNIMPLEMENTED, fails loud at finalize), 416.1 (Ready)",
  resolve: (ctx) => {
    const targetId = (ctx.item as typeof ctx.item & { triggerEventSourceInstanceId?: string })
      .triggerEventSourceInstanceId;
    if (targetId === undefined) return;
    const unit = findUnit(ctx.state, targetId);
    if (unit === undefined || (unit.zone !== "base" && unit.zone !== "battlefield")) return;
    readyUnit(ctx.state, targetId);
  },
};

export const FioraWorthy: CardDefinition = {
  entityId: FIORA_WORTHY_ENTITY_ID,
  name: "Fiora Worthy",
  cardType: "Unit",
  // 131.2: 3 Energy, no Power component (pinned snapshot sfd-180-221).
  cost: { energy: 3, powerAmount: 0, powerDomain: "Order" },
  targets: [],
  requires: ["mighty", "triggered-ability"],
  supportNotes: [],
  ruleBasis:
    "sfd-180-221; 'When a unit you control becomes [Mighty], you may pay [O] " +
    "to ready it.'; 383.2 (triggered ability), 403.1, 203.1, 356, 163, 416.1; " +
    "148.2 (Unit), 131.2 (3 Energy), [Mighty] = 5+ effective Might.",
  resolve: () => {},
  triggeredAbilities: [FIORA_BECOMES_MIGHTY_ABILITY],
};

/** Register both real definitions (idempotent). */
export function registerTriggeredCards(): void {
  if (!hasCardDefinition(JINX_REBEL_ENTITY_ID)) registerCard(JinxRebel);
  if (!hasCardDefinition(FIORA_WORTHY_ENTITY_ID)) registerCard(FioraWorthy);
}

registerTriggeredCards();
