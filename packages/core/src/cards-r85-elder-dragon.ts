/**
 * R85 — Elder Dragon (unl-118-219), Unit 10 [M] / 4 [P], 12 [E] Body.
 *
 * Printed text (cards-20260909 snapshot):
 *   "Any amount of your damage is enough to kill enemy units.
 *    When you play me, choose up to one enemy unit at each location. Deal 1 to them."
 *
 *  - #1 static (142.4.c): `lethalDamageOverride: true`. While Elder is on the Board
 *    under P's control, an enemy unit with damage marked by P is lethal at 1 damage.
 *    The threshold is read live by effects.ts::isLethal (and by combat / cleanup /
 *    tank through it); the flag is also the setup trigger of the Elder damage ledger
 *    (game.ts::createGame -> GameState.damageLedgerActive). Nothing here reads the
 *    card name.
 *  - #2 "When you play me, choose up to one enemy unit at each location" (383.4.a.2):
 *    one trigger target group, countMin 0, `onePerLocation` (355.13). A Location is
 *    each player's Base or one Battlefield, so countMax = 4 covers a duel. The choice
 *    is made at finalization (403.2); an empty choice is legal, a Location with no
 *    enemy unit is simply never offered, and a second target at the same Location or
 *    a friendly unit is rejected by findInvalidTriggerTarget.
 *  - #3 "Deal 1 to them": performed by the same resolve through effects.ts::dealDamageEach
 *    (one Deal per still-legal target, 715.1; responsible player = Elder's controller,
 *    142.3.a, so the ledger attributes it). Targets that left the Board or changed
 *    controller by resolution are skipped (359.3.e.5).
 *
 * JAYCE-1: the card-stage six-class acceptance is recorded in
 * tests/jayce-batch1-elder-dragon-acceptance.test.ts; supportNotes is empty (no declared gap).
 *
 * Rules: 142.3.a, 142.4.a / 142.4.c, 143.2.b, 467.2.c.3, 355.13, 383.4.a.2, 403.2, 715.1.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { hasCardDefinition, registerCard } from "./carddefs.js";
import { dealDamageEach, findUnit } from "./effects.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { isUnitInstance } from "./unit-type.js";

export const ELDER_DRAGON_ENTITY_ID = "Elder Dragon::Unit";

/** An enemy (to `controllerId`) face-up Unit physically on the Board (355.9.a.1 / 355.9.a.3). */
function isEnemyBoardUnit(state: GameState, instanceId: string, controllerId: PlayerId): boolean {
  const unit: CardInstance | undefined = findUnit(state, instanceId);
  if (unit === undefined || !isUnitInstance(unit) || unit.hidden) return false;
  if (unit.zone !== "base" && unit.zone !== "battlefield") return false;
  return unit.controllerId !== controllerId;
}

export const ElderDragon: CardDefinition = {
  entityId: ELDER_DRAGON_ENTITY_ID,
  name: "Elder Dragon",
  cardType: "Unit",
  cost: { energy: 12, powerAmount: 4, powerDomain: "Body" },
  targets: [],
  requires: ["triggered-ability"],
  // 142.4.c: "Any amount of your damage is enough to kill enemy units." Read by
  // effects.ts::isLethal and lethalOverrideControllers; also sets the damage ledger.
  lethalDamageOverride: true,
  // JAYCE-1: card-stage acceptance (static threshold + play Deal 1) is complete; see
  // tests/jayce-batch1-elder-dragon-acceptance.test.ts. No declared gap remains.
  supportNotes: [],
  ruleBasis:
    "core-20261009: unl-118-219; 'Any amount of your damage is enough to kill enemy units.' - " +
    "142.3.a (responsible player marks the damage), 142.4.a/142.4.c (lethal damage, altered for enemy " +
    "units with damage marked by its controller), 143.2.b (kill when lethal, Cleanup), 467.2.c.3 (lethal " +
    "damage assigned in full). 'When you play me' 383.4.a.2 / 355.13 / 403.2, 'Deal 1 to them' 715.1.",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "played",
      ruleBasis:
        "unl-118-219 — 'When you play me, choose up to one enemy unit at each location. Deal 1 to them.' " +
        "(383.4.a.2 Play Effect; 355.13 up to one; 403.2 choice at finalization; 715.1 one Deal per target).",
      targets: [
        {
          description: "up to one enemy unit at each location",
          countMin: 0,
          countMax: 4,
          onePerLocation: true,
          isValid: (state, instanceId, _chosen, controllerId) => isEnemyBoardUnit(state, instanceId, controllerId),
        },
      ],
      resolve: (ctx: ResolveContext) => {
        const { state, item } = ctx;
        // 359.3.e.5: a target that left the Board / changed controller is skipped.
        const legal = item.targetInstanceIds.filter((id) => isEnemyBoardUnit(state, id, item.controllerId));
        if (legal.length === 0) {
          ctx.log("Elder Dragon: no legal target — Deal 1 skipped");
          return;
        }
        dealDamageEach(state, legal, {
          sourceObjectId: item.instanceId,
          sourceType: "unit",
          responsiblePlayerId: item.controllerId,
          baseAmount: 1,
          damageProperties: {},
          originatingEffectId: ELDER_DRAGON_ENTITY_ID,
        });
        ctx.log(`Elder Dragon: dealt 1 to ${legal.join(", ")} (715.1)`);
      },
    },
  ],
};

let registered = false;

/** Idempotent; wired from index.ts. */
export function registerR85ElderDragon(): void {
  if (registered) return;
  registered = true;
  if (!hasCardDefinition(ElderDragon.entityId)) registerCard(ElderDragon);
}
