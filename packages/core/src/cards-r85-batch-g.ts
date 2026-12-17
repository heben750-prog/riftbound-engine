/**
 *
 * Printed text (cards-20260909.json; no errata in qa-errata-map.json):
 *   "When I attack, reveal the top rune of your rune deck, then recycle it. Do one of the following
 *    based on its domain:
 *    [Fury] — Deal 2 to an enemy unit here and 1 to all other enemy units here.
 *    [Mind] — Draw 1.
 *    [Order] — Stun an enemy unit."
 * A Calm, Body or Chaos rune matches none of the three branches and has no effect (not an error).
 *
 *  - Attack trigger (383.4.e.2, the `attacked` event). It has no printed target; the enemy target of
 *    the Fury / Order branch is chosen only once the domain is known (355.5.b), so it is not a
 *    finalization-time target.
 *  - Reveal: the one sanctioned deck-reveal throat (`revealFromDeck`, 425.1 / 425.3.a) over the RUNE
 *    deck, top card only. B2 (Void Hatchling) applies to this reveal through the same throat.
 *  - Recycle: the revealed rune goes to the BOTTOM of the Rune Deck (417.1 / 417.1.b) BEFORE the branch
 *    resolves. The branch reads the domain recorded when the rune was revealed, not the deck after recycle.
 *  - Mind: `drawCards` (Burn Out path 432.2.b, same as Ezreal). Order: `stunUnit` (424.1; a repeat Stun
 *    is a no-op, 423.1.a.1). Fury: `dealDamage` (715.1 single target) for the one enemy unit here.
 *
 * Batch I — Fury / Order with >= 2 legal enemy units: after reveal + recycle the branch is written to the Chain Item
 * (`revealedRuneChoice`) and the existing `pendingSequentialChoice` opens with `kind: "chooseEnemyUnit"` (answered
 * with `chooseSequentialUnit`, mandatory, candidates recomputed live). Resumption applies only the branch (Fury: 2 to
 * the chosen, 1 to each other enemy unit here; Order: stun the chosen) - no second reveal / recycle / draw. With 0 / 1
 * candidates nothing pauses (unchanged path).
 *
 * Rule basis: 355.5 / 355.5.b (choices made at resolution for a triggered branch), 355.9.a.1 (Unit / rune
 * refer to Board objects), 369–370 (Hatchling replacement on the reveal), 383.4.e.2 (attack trigger),
 * 417.1 / 417.1.b (recycle to the bottom of the Rune Deck), 423.1.a.1 (repeat stun no-op), 424.1 (stun),
 * 425.1 / 425.3.a (public reveal of the top card), 432.1.c (short deck), 715.1 (single-target Deal).
 * Registered at module load (same pattern as cards-r85-batch-f.ts), re-exported from index.ts.
 */
import type { CardDefinition, ResolveContext } from "./carddefs.js";
import { getCardDefinition, registerCard } from "./carddefs.js";
import { DiscardPauseSignal } from "./discard-signal.js";
import { dealDamage, dealDamageEach, drawCards, findUnit, UnsupportedRule } from "./effects.js";
import { closeDeckReveal } from "./look-hand.js";
import { revealFromDeck } from "./reveal-from-deck.js";
import { beginChooseEnemyUnit, enemyUnitCandidates } from "./sequential-choice.js";
import { stunUnit } from "./stun.js";
import type { CardInstance, GameState, PlayerId } from "./types.js";
import { appliedByItem } from "./seam-events-s1.js";
import { isUnitInstance } from "./unit-type.js";

export const TWISTED_FATE_GAMBLER_ENTITY_ID = "Twisted Fate Gambler::Unit";

/** Fury: "Deal 2 to an enemy unit here" (the one enemy unit here takes 2). */
export const TWISTED_FATE_FURY_DAMAGE = 2;

/** Fury: "... and 1 to all other enemy units here". */
export const TWISTED_FATE_FURY_OTHER_DAMAGE = 1;

type Branch = "fury" | "mind" | "order";

/** Domain branch for a rune's domain; Calm / Body / Chaos (and anything else) match no branch. */
function branchFor(domain: string | undefined): Branch | undefined {
  if (domain === "Fury") return "fury";
  if (domain === "Mind") return "mind";
  if (domain === "Order") return "order";
  return undefined;
}

/** Enemy Units on the Board (Base and Battlefields), in a fixed order. Face-down Units are not on the Board. */
function enemyUnitsOnBoard(state: GameState, controllerId: PlayerId): CardInstance[] {
  const out: CardInstance[] = [];
  for (const player of state.players) {
    for (const card of player.base) {
      if (isUnitInstance(card) && !card.hidden && card.controllerId !== controllerId) out.push(card);
    }
  }
  for (const bf of state.battlefields) {
    for (const unit of bf.units) {
      if (isUnitInstance(unit) && !unit.hidden && unit.controllerId !== controllerId) out.push(unit);
    }
  }
  return out;
}

function enemyUnitsHere(state: GameState, fieldIndex: number | undefined, controllerId: PlayerId): CardInstance[] {
  const field = fieldIndex === undefined ? undefined : state.battlefields[fieldIndex];
  if (!field) throw new UnsupportedRule(TWISTED_FATE_GAMBLER_ENTITY_ID, "Missing attack battlefield");
  return field.units.filter(unit => isUnitInstance(unit) && !unit.hidden && unit.controllerId !== controllerId);
}

/**
 * Resumed after the `chooseEnemyUnit` pause: apply ONLY the recorded branch to the chosen enemy unit. The rune was
 * already revealed and recycled before the pause (no reveal / recycle / draw here; no RNG).
 */
function resumeTwistedFate(ctx: ResolveContext): void {
  const { state, item } = ctx;
  const controller = item.controllerId;
  const choice = item.revealedRuneChoice;
  const chosenId = item.sequentialChoiceInstanceId;
  if (choice === undefined || chosenId === undefined) {
    throw new Error("Twisted Fate: resumed without a recorded branch / chosen enemy unit");
  }
  // Candidates are recomputed live; nothing can change during the pause, so the answer is still legal.
  const candidates = enemyUnitCandidates(state, controller, choice.branch, choice.battlefieldIndex);
  const chosen = candidates.find((c) => c.instanceId === chosenId);
  if (chosen === undefined) {
    throw new UnsupportedRule(TWISTED_FATE_GAMBLER_ENTITY_ID, `chosen enemy unit ${chosenId} is no longer a legal candidate at resumption`);
  }
  if (choice.branch === "order") {
    const newlyStunned = stunUnit(state, chosen.instanceId, appliedByItem(item));
    ctx.log(newlyStunned ? `Twisted Fate: [Order] — stunned chosen ${chosen.instanceId}` : `Twisted Fate: [Order] — ${chosen.instanceId} already Stunned (423.1.a.1)`);
    return;
  }
  const sourceObjectId = `${item.instanceId}#ability${item.triggerAbilityIndex ?? 0}`;
  // [Fury]: 2 to the chosen enemy unit here, then 1 to each OTHER enemy unit here (715.1, one Deal per unit).
  dealDamage(state, {
    sourceObjectId,
    sourceType: "ability",
    responsiblePlayerId: controller,
    targetUnitId: chosen.instanceId,
    baseAmount: TWISTED_FATE_FURY_DAMAGE,
    damageProperties: {},
    originatingEffectId: item.entityId,
  });
  const others = candidates.filter((c) => c.instanceId !== chosen.instanceId).map((c) => c.instanceId);
  if (others.length > 0) {
    dealDamageEach(state, others, {
      sourceObjectId,
      sourceType: "ability",
      responsiblePlayerId: controller,
      baseAmount: TWISTED_FATE_FURY_OTHER_DAMAGE,
      damageProperties: {},
      originatingEffectId: item.entityId,
    });
  }
  ctx.log(`Twisted Fate: [Fury] — dealt ${TWISTED_FATE_FURY_DAMAGE} to ${chosen.instanceId} and ${TWISTED_FATE_FURY_OTHER_DAMAGE} to ${others.length} other enemy unit(s) here (715.1)`);
}

/**
 * Reveal-and-recycle the top rune, then branch on its domain. Pre-write checks run BEFORE the
 * reveal so an unsupported choice never leaves a partial write (the throat itself writes only on success).
 */
function resolveTwistedFate(ctx: ResolveContext): void {
  const { state, item } = ctx;
  const controller = item.controllerId;
  if (state.players.length !== 2) {
    throw new UnsupportedRule(
      TWISTED_FATE_GAMBLER_ENTITY_ID,
      "\"enemy\" in the domain branches is implemented for a 2-player game only",
    );
  }
  if (item.sequentialChoiceAnswered === true) {
    resumeTwistedFate(ctx);
    return;
  }
  const player = state.players[controller];
  // 432.1.c / 417: an empty Rune Deck means nothing is revealed, recycled or branched.
  const top = player.runeDeck[player.runeDeck.length - 1];
  if (top === undefined) {
    ctx.log("Twisted Fate: Rune Deck is empty — nothing revealed, no branch (432.1.c)");
    return;
  }
  const branch = branchFor(top.domains[0]);

  // Pre-write checks (fail closed BEFORE the reveal): Fury's "here" needs the source on a Battlefield.
  // The choice of ONE enemy unit is needed only with >= 2 candidates (0 / 1 stay on the no-pause path).
  const fieldIndex = item.triggerEventBattlefieldIndex ?? findUnit(state, item.instanceId)?.battlefieldIndex;
  let candidateCount = 0;
  if (branch === "fury") {
    const here = enemyUnitsHere(state, fieldIndex, controller);
    candidateCount = here.length;
  } else if (branch === "order") {
    candidateCount = enemyUnitsOnBoard(state, controller).length;
  }

  // 425.1 / 425.3.a: reveal the top rune through the single reveal throat (rune deck, top card only).
  const revealId = `twisted-fate:${item.chainItemId}:${controller}`;
  try {
    revealFromDeck(state, {
      revealId,
      revealingPlayerId: controller,
      ownerId: controller,
      sourceEntityId: item.entityId,
      zone: "runeDeck",
      cardInstanceIds: [top.instanceId],
      cause: item.entityId,
    });
    ctx.log(`Twisted Fate: revealed rune ${top.instanceId} (${top.domains.join("/")})`);

    // 417.1 / 417.1.b: recycle it to the BOTTOM of the Rune Deck before the branch resolves.
    player.runeDeck.pop();
    top.zone = "runeDeck";
    top.exhausted = false;
    player.runeDeck.unshift(top);
  } finally {
    closeDeckReveal(state, revealId);
  }

  if (branch === undefined) {
    ctx.log(`Twisted Fate: ${top.domains.join("/")} rune matches no branch — no effect`);
    return;
  }
  if ((branch === "fury" || branch === "order") && candidateCount >= 2) {
    // 355.5.b: the controller chooses; nothing is picked by the engine. The branch is written to the Chain Item
    // BEFORE the pause so the resumed resolution never reveals / recycles / draws again (RNG untouched).
    item.revealedRuneChoice = {
      domain: top.domains[0] ?? "",
      branch,
      ...(fieldIndex === undefined ? {} : { battlefieldIndex: fieldIndex }),
    };
    beginChooseEnemyUnit(state, item.chainItemId, controller, branch, fieldIndex);
    ctx.log(`Twisted Fate: [${branch === "fury" ? "Fury" : "Order"}] — the controller chooses 1 of ${candidateCount} enemy units`);
    throw new DiscardPauseSignal();
  }
  if (branch === "mind") {
    drawCards(state, controller, 1, ctx.rng);
    ctx.log(`Twisted Fate: [Mind] — player ${controller} drew 1`);
    return;
  }
  if (branch === "order") {
    const [target] = enemyUnitsOnBoard(state, controller);
    if (target === undefined) {
      ctx.log("Twisted Fate: [Order] — no enemy unit to Stun");
      return;
    }
    const newlyStunned = stunUnit(state, target.instanceId, appliedByItem(item));
    ctx.log(newlyStunned ? `Twisted Fate: [Order] — stunned ${target.instanceId}` : `Twisted Fate: [Order] — ${target.instanceId} already Stunned (423.1.a.1)`);
    return;
  }
  // Fury: one enemy unit here takes 2; "all other enemy units here" is then empty (715.1 single target).
  const [target] = enemyUnitsHere(state, fieldIndex, controller);
  if (target === undefined) {
    ctx.log("Twisted Fate: [Fury] — no enemy unit here");
    return;
  }
  dealDamage(state, {
    sourceObjectId: `${item.instanceId}#ability${item.triggerAbilityIndex ?? 0}`,
    sourceType: "ability",
    responsiblePlayerId: controller,
    targetUnitId: target.instanceId,
    baseAmount: TWISTED_FATE_FURY_DAMAGE,
    damageProperties: {},
    originatingEffectId: item.entityId,
  });
  ctx.log(`Twisted Fate: [Fury] — dealt ${TWISTED_FATE_FURY_DAMAGE} to ${target.instanceId} here (715.1)`);
}

export const TwistedFateGambler: CardDefinition = {
  entityId: TWISTED_FATE_GAMBLER_ENTITY_ID,
  name: "Twisted Fate - Gambler",
  cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Chaos" },
  targets: [],
  requires: ["triggered-ability", "reveal", "recycle", "draw", "damage", "stun"],
  supportNotes: [],
  ruleBasis:
    "core-20261009: ogn-200-298 Twisted Fate Gambler; 'When I attack, reveal the top rune of your rune deck, " +
    "then recycle it. Do one of the following based on its domain: Fury — deal 2 to an enemy unit here and 1 to " +
    "all other enemy units here; Mind — draw 1; Order — stun an enemy unit.' — 383.4.e.2 (attack trigger), " +
    "355.5 / 355.5.b (domain-branch choice at resolution), 425.1 / 425.3.a (public reveal of the top rune), " +
    "417.1 / 417.1.b (recycle to the bottom of the Rune Deck), 424.1 / 423.1.a.1 (stun), 715.1 (single-target Deal), " +
    "432.1.c (short deck).",
  resolve: () => {},
  triggeredAbilities: [
    {
      when: "attacked",
      captureEventBattlefield: true,
      targets: [],
      ruleBasis:
        "ogn-200-298 — 'When I attack, reveal the top rune of your rune deck, then recycle it, then do one of the " +
        "following based on its domain' (383.4.e.2, 355.5.b, 425.1, 417.1.b)",
      resolve: resolveTwistedFate,
    },
  ],
};

let registered = false;

/** Idempotent; module side effect like the other cards-r85-batch-*.ts files. */
export function registerR85BatchG(): void {
  if (registered) return;
  registered = true;
  if (getCardDefinition(TWISTED_FATE_GAMBLER_ENTITY_ID) === undefined) {
    registerCard(TwistedFateGambler);
  }
}

registerR85BatchG();
