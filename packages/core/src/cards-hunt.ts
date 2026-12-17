/**
 * Round 17 Stream C — printed [Hunt N] support (Voracious Gromp, Herald of
 * Spring).
 *
 * [Hunt N] is a printed keyword: "When I conquer or hold, gain N XP."
 *
 * The keyword reuses the EXISTING Score-trigger machinery end to end — no
 * change to triggers.ts is needed:
 *  - scoring.ts buffers a Conquer/Hold Score event (473.2.a / 473.2.b) past
 *    rule 470's once-per-Battlefield check, so one Score = one event (473.2.c);
 *  - triggers.ts::drainScoreTriggerEvents turns it into a "conquered"/"held"
 *    TriggerEvent and conditionFulfilled applies both halves of the printed
 *    condition (383.4.c.2.a / 383.4.c.2.d.2.a: the source is PRESENT at the
 *    Battlefield that Scored; 383.4.c.2.b / 383.4.d.2.b: the source's
 *    controller is the player that Scored);
 *  - the ability is choice-free, so it is auto-finalized (402) and resolves
 *    through the ordinary FEPR machinery (340.1).
 *
 * The only thing [Hunt N] adds is the Effect: `addXpEffect` for N (effects.ts,
 * the single XP primitive already tested by effects.test.ts).
 *
 * Cards are registered once, at module load, in the same side-effect style as
 * cards-temporary.ts.
 */
import type { CardDefinition, TriggeredAbilityDefinition } from "./carddefs.js";
import { registerCard, hasCardDefinition } from "./carddefs.js";
import { addXpEffect } from "./effects.js";
import { damageEnemyHere } from "./cards-effective-champions.js";

/**
 * One half of a [Hunt N] keyword: "When I conquer" / "When I hold".
 *
 * Both are Score abilities at the Battlefield that Scored (473.2.a/b). The
 * Condition is entirely engine-side (triggers.ts), so this definition carries
 * no `condition`, no `targets`, no `cost` and is not `optional`: the ability
 * is choice-free and the engine may finalize it on its own (402).
 */
/**
 * Round 19 Stream B — exported so other card modules can attach the SAME
 * [Hunt N] keyword implementation (Master Yi Tempered lives in cards-level.ts
 * because its remaining clause is a Level clause). Keeping one factory means
 * [Hunt N] behaves identically wherever it is printed.
 */
export function huntScoreAbility(
  when: "conquered" | "held",
  amount: number,
  cardName: string,
): TriggeredAbilityDefinition {
  const method = when === "conquered" ? "conquer" : "hold";
  return {
    when,
    keyword: "hunt",
    ruleBasis:
      (when === "conquered"
        ? "471.1 / 473.2.a / 383.4.c — "
        : "471.2 / 473.2.b / 383.4.d — ") +
      `'When I ${method}, gain ${amount} XP' ([Hunt ${amount}])`,
    resolve: (ctx) => {
      // The XP goes to the player who CONTROLS the source — the trigger only
      // exists for the player that Scored (383.4.c.2.b / 383.4.d.2.b), so the
      // ability's controller is the scoring player.
      addXpEffect(ctx.state, ctx.item.controllerId, amount);
      ctx.log(
        `${cardName}: ${method} — controller ${ctx.item.controllerId} gains ${amount} XP ([Hunt ${amount}])`,
      );
    },
  };
}

/**
 * Voracious Gromp — unl-100-219. Unit (Body, Common).
 *
 * Printed text: "[Hunt 3] (When I conquer or hold, gain 3 XP.)"
 *
 * Data (three-source verified — cards-20260909 snapshot + card-data overlay +
 * print): energy 5, power null (0), might 5, domain ["Body"], no other text.
 * The definition carries cost only — Might is a card characteristic supplied
 * by the card data (CardInfo), never part of CardDefinition.
 *
 * Rule basis: Unleashed [Hunt] keyword (when I conquer or hold, gain N XP);
 * 471.1/473.2.a/383.4.c (conquer Score ability), 471.2/473.2.b/383.4.d (hold
 * Score ability), 473.2.c (one Score = one trigger), 402 (choice-free
 * finalization), 340.1 (ordinary resolution).
 */
export const VoraciousGromp: CardDefinition = {
  entityId: "Voracious Gromp::Unit",
  name: "Voracious Gromp",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 0, powerDomain: "Body" },
  targets: [],
  requires: ["xp", "triggered-ability", "hunt"],
  supportNotes: [],
  ruleBasis:
    "unl-100-219; Unleashed [Hunt 3] — 'When I conquer or hold, gain 3 XP'; " +
    "rules 471.1, 473.2.a, 383.4.c (conquer), 471.2, 473.2.b, 383.4.d (hold), " +
    "473.2.c, 402, 340.1.",
  // A Unit is not a spell: its printed text is a Triggered Ability, so playing
  // the card runs no effect of its own (mirrors Shen / Ahri / Inviolus Vox).
  resolve: () => {},
  triggeredAbilities: [
    huntScoreAbility("conquered", 3, "Voracious Gromp"),
    huntScoreAbility("held", 3, "Voracious Gromp"),
  ],
};

/**
 * Herald of Spring — unl-034-219. Unit (Calm, Common).
 *
 * Printed text: "[Hunt] (When I conquer or hold, gain 1 XP.)
 *                 When you play me, gain 2 XP."
 *
 * Data: energy 4, power 1, might 4, domain ["Calm"]. Cost (131/135.2.e.6):
 * 4 Energy + 1 Calm Power (the card's own Domain).
 *
 * Ability order is the printed order: the [Hunt] pair first, then the Play
 * Effect (383.4.a / 383.4.a.2). They never compete for the same event — the
 * Play Effect is a "played" event, [Hunt] is a Score event — so ordering only
 * documents the print.
 *
 * Rule basis: Unleashed [Hunt] (1 XP on conquer/hold); 383.4.a/383.4.a.2
 * ("When you play me" Play Effect, gain 2 XP); 402 (choice-free); 340.1.
 */
export const HeraldOfSpring: CardDefinition = {
  entityId: "Herald of Spring::Unit",
  name: "Herald of Spring",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Calm" },
  targets: [],
  requires: ["xp", "triggered-ability", "hunt"],
  supportNotes: [],
  ruleBasis:
    "unl-034-219; Unleashed [Hunt] — 'When I conquer or hold, gain 1 XP' + " +
    "'When you play me, gain 2 XP'; rules 471.1, 473.2.a, 383.4.c, 471.2, " +
    "473.2.b, 383.4.d, 473.2.c, 383.4.a, 383.4.a.2, 402, 340.1.",
  resolve: () => {},
  triggeredAbilities: [
    huntScoreAbility("conquered", 1, "Herald of Spring"),
    huntScoreAbility("held", 1, "Herald of Spring"),
    {
      when: "played",
      ruleBasis:
        "383.4.a / 383.4.a.2 — 'When you play me, gain 2 XP.'",
      resolve: (ctx) => {
        addXpEffect(ctx.state, ctx.item.controllerId, 2);
        ctx.log(
          `Herald of Spring: played — controller ${ctx.item.controllerId} gains 2 XP`,
        );
      },
    },
  ],
};

/** Canonical id of the Kha Zix merge (loser "Kha Zix Evolving Hunter::Unit" retired 2026-11-07). */
export const KHAZIX_EVOLVING_HUNTER_ENTITY_ID = "KhaZix Evolving Hunter::Unit";

/**
 * Kha'Zix, Evolving Hunter — unl-119-219 / ven-180-166. Unit (Body, Epic Champion).
 *
 * Printed text: "[Hunt] (When I conquer or hold, gain 1 XP.)
 *                When I attack, you may spend 3 XP to deal damage equal to my
 *                Might to an enemy unit here."
 *
 * Data (cards-20260909 snapshot): energy 5, power 1, might 5, domain ["Body"].
 * Cost (131/135.2.e.6): 5 Energy + 1 Body Power (the card's own Domain).
 *
 * Historical registration note retained for consumers of the exported constant.
 */
export const KHAZIX_EVOLVING_HUNTER_SUPPORT_NOTE =
  "PARTIAL: only [Hunt] is implemented. " +
  "\"When I attack, you may spend 3 XP to deal damage equal to my Might to an enemy unit here.\" " +
  "is NOT implemented — triggered-ability optional costs have no XP component. " +
  "Deferred to trigger-XP-cost primitive batch. Not simulationReady.";

export const KhaZixEvolvingHunter: CardDefinition = {
  entityId: KHAZIX_EVOLVING_HUNTER_ENTITY_ID,
  name: "KhaZix Evolving Hunter",
  cardType: "Unit",
  cost: { energy: 5, powerAmount: 1, powerDomain: "Body" },
  targets: [],
  requires: ["xp", "triggered-ability", "hunt", "targeting", "damage"],
  supportNotes: [],
  ruleBasis:
    "unl-119-219 / ven-180-166; [Hunt] — 'When I conquer or hold, gain 1 XP' (rules 823.1, " +
    "823.1.c.2, 471.1, 473.2.a, 383.4.c, 471.2, 473.2.b, 383.4.d, 473.2.c, 402, 340.1). " +
    "When I attack, you may spend 3 XP to deal damage equal to my Might to an enemy unit here (383.4.e, 403.1.b.1, 418.6).",
  // A Unit is not a spell: playing it runs no effect of its own.
  resolve: () => {},
  triggeredAbilities: [
    huntScoreAbility("conquered", 1, "KhaZix Evolving Hunter"),
    huntScoreAbility("held", 1, "KhaZix Evolving Hunter"),
    { ...damageEnemyHere("attacked", "might", "unl-119-219 / 383.4.e, 403.1.b.1, 418.6"), optional: true,
      costWithinInstruction: { kind: "xp", amount: 3 } },
  ],
};

export function registerHuntCards(): void {
  if (!hasCardDefinition("Arachnoid Horror::Unit")) {
    registerCard({
      entityId: "Arachnoid Horror::Unit", name: "Arachnoid Horror", cardType: "Unit",
      cost: { energy: 6, powerAmount: 1, powerDomain: "Body" },
      targets: [], requires: ["hunt", "xp", "triggered-ability", "play-location", "continuous-effect"], supportNotes: [],
      ruleBasis: "unl-117-219 / 355.2.b / 365.1 / 740.2.a / 823.1",
      playableToLoneEnemy: true, grantsLoneEnemyPlayToFriendlyUnits: true,
      triggeredAbilities: [huntScoreAbility("conquered", 2, "Arachnoid Horror"), huntScoreAbility("held", 2, "Arachnoid Horror")],
      resolve: () => {},
    });
  }
  if (!hasCardDefinition(VoraciousGromp.entityId)) {
    registerCard(VoraciousGromp);
  }
  if (!hasCardDefinition(HeraldOfSpring.entityId)) {
    registerCard(HeraldOfSpring);
  }
  if (!hasCardDefinition(KhaZixEvolvingHunter.entityId)) {
    registerCard(KhaZixEvolvingHunter);
  }
}

registerHuntCards();
