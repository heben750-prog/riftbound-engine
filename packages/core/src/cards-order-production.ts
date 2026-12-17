import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { registerCardIfNeeded, type ResolveContext } from "./carddefs.js";
import { declarativeCard } from "./card-effects-spec.js";
import { DiscardPauseSignal } from "./discard-signal.js";
import { decodeStoredChoice, lookDeckIds, openTriggeredLookDeckWindow, type LookDeckSpec } from "./cards-look-deck.js";
import { recycleToBottom } from "./cards-reksai-void-burrower.js";
import { effectiveMight, killBoardCard, moveCardToZone, otherFriendlyAtBattlefieldCount } from "./effects.js";
import { grantDeathRecall } from "./granted-death-recall.js";
import { captureBoardTarget, captureSpellBoardTargets, resolveBoardTarget } from "./board-target.js";
import { findBoardCard, killGear } from "./gear.js";
import { recordRecycledCards } from "./occurrences.js";
import { consumePredictChoiceFromState } from "./predict.js";
import { offerZonePlay } from "./reveal-play.js";
import { beginKillOwnChoice, killOwnOrder } from "./sequential-choice.js";
import { privateLookCount } from "./top-card-look.js";
import { UNIT_DIED_TRIGGER_WHEN } from "./triggers.js";
import { isFaceUpUnit } from "./unit-type.js";

const rule = "core-20261009: 355.9, 357.2, 383.2, 403.1, 417.5, 429.1";

/** 158.1: the shared serial sacrifice pause resumes this same instruction once. */
function killOwn(ctx: ResolveContext, opponentsOnly: boolean): void {
  if (ctx.item.sequentialChoiceAnswered) return;
  const order = killOwnOrder(ctx.state).filter(player => !opponentsOnly || player !== ctx.item.controllerId);
  if (beginKillOwnChoice(ctx.state, ctx.item.chainItemId, "unit", order)) throw new DiscardPauseSignal();
}

/**
 * ogn-242-298: the Factory has no kill -> last-known Might -> private-look
 * expression. Compose the existing kill, private-look and instructed-play
 * continuations, retaining the physical killed Unit's Might across each pause.
 */
function baitedHook(ctx: ResolveContext): void {
  const { state, item } = ctx;
  if (!item.instructionKillReceipt) {
    const unit = resolveBoardTarget(state, item);
    if (unit && isFaceUpUnit(unit) && unit.controllerId === item.controllerId) {
      const might = effectiveMight(state, unit); // 377.3: capture before the new-object reset.
      item.instructionKillReceipt = { instanceId: unit.instanceId, might };
      const deathCount = state.deathEvents?.length ?? 0;
      const outcome = killBoardCard(state, unit, "effect-kill", unit.ownerId);
      if (state.pendingReplacementChoice) {
        item.awaitingInstructionKillReplacement = true;
        item.resumeInstruction = deathCount;
        throw new DiscardPauseSignal();
      }
      if (outcome !== "killed") item.instructionKillReceipt.might = -2;
    } else item.instructionKillReceipt = { instanceId: item.targetInstanceIds[0] ?? "", might: -2 };
  } else if (item.resumeInstruction !== undefined) {
    const killed = state.deathEvents?.slice(item.resumeInstruction).some(death => death.instanceId === item.instructionKillReceipt!.instanceId);
    if (!killed) item.instructionKillReceipt.might = -2;
    delete item.resumeInstruction;
  }
  const cap = item.instructionKillReceipt.might + 1;
  const look: LookDeckSpec = {
    count: 5, takeMax: 1, restTo: "recycle", ruleBasis: `${rule}; ogn-242-298`,
    eligible: card => card.cardType === "Unit" && card.might !== null && card.might <= cap,
  };
  const deck = state.players[item.controllerId].mainDeck;
  if (!item.remainingLookIds) {
    if (item.triggeredPredictWindow !== "answered") {
      if (openTriggeredLookDeckWindow(state, item, look)) {
        item.triggeredPredictWindow = "open";
        // The activated path retains its item through the existing pause signal.
        throw new DiscardPauseSignal();
      }
      return;
    }
    delete item.triggeredPredictWindow;
    const looked = lookDeckIds(state, item.controllerId, privateLookCount(state, item.controllerId, 5));
    const answer = consumePredictChoiceFromState(state, item.controllerId, looked);
    if (!answer) throw new Error("Baited Hook lost its private look answer");
    const cards = deck.slice(-looked.length).reverse();
    const chosenId = decodeStoredChoice(look, cards, answer.choice).toHand?.[0];
    item.remainingLookIds = looked.filter(id => id !== chosenId);
    const chosen = cards.find(card => card.instanceId === chosenId);
    if (chosen) {
      moveCardToZone(state, chosen, "banishment", { banishSource: item.entityId });
      offerZonePlay(state, item, { from: "banishment", destination: "ordinary", ignore: "all" }, [chosen]);
    }
  }
  // 359.3.f / 417.5: recycle the other physical cards even if the pick cannot be played.
  const rest = item.remainingLookIds.flatMap(id => deck.filter(card => card.instanceId === id));
  if (rest.length > 1 && !ctx.rng) throw new Error("Baited Hook recycle requires the game RNG");
  recycleToBottom(state, item.controllerId, rest.length > 1 ? ctx.rng!.shuffle(rest) : rest);
  recordRecycledCards(state, item.controllerId, rest.map(card => card.instanceId));
  delete item.remainingLookIds;
}

export function registerOrderProduction(): void {
  registerCardIfNeeded("rad", {
    entityId: "Mordekaiser Dominating::Unit", name: "Mordekaiser - Dominating", cardType: "Unit", targets: [],
    cost: { energy: 9, powerAmount: 2, powerDomain: "Order" }, ruleBasis: `${rule}; rad-137-167`,
    requires: ["triggered-ability", "discard-cost", "targeting", "kill"], supportNotes: [], resolve: () => {},
    triggeredAbilities: (["played", "attacked"] as const).map(when => ({
      when, optional: true, costWithinInstruction: { kind: "discard", discardHand: 1 }, ruleBasis: `${rule}; rad-137-167`,
      targets: [{ description: "a unit or gear", countMin: 1, countMax: 1, cardTypes: ["Unit", "Gear"],
        isValid: (state, id) => { const card = findBoardCard(state, id); return !!card && !card.hidden && (isFaceUpUnit(card) || card.cardType === "Gear"); } }],
      onFinalize: captureBoardTarget,
      resolve: ({ state, item }) => {
        const card = resolveBoardTarget(state, item);
        if (!card || card.hidden) return;
        if (isFaceUpUnit(card)) killBoardCard(state, card, "effect-kill", card.ownerId);
        else if (card.cardType === "Gear") killGear(state, card);
      },
    })),
  });
  for (const [name, energy, powerDomain, printing] of [
    ["Tactical Retreat", 2, "Order", "unl-175-219"], ["Highlander", 4, "Body", "ogs-020-024"],
  ] as const) registerCardIfNeeded("global", {
    entityId: `${name}::Spell`, name, cardType: "Spell", timing: ["reaction"],
    cost: { energy, powerAmount: 0, powerDomain },
    targets: [{ description: "a friendly unit", countMin: 1, countMax: 1,
      isValid: (state, id, _chosen, controller) => {
        const target = findBoardCard(state, id);
        return !!target && isFaceUpUnit(target) && target.controllerId === controller;
      } }],
    requires: ["replacement-effect", "heal", "exhaust"], supportNotes: [], ruleBasis: `${rule}; ${printing} / 124, 359.3.e.5, 370.1`,
    onPlay: captureSpellBoardTargets,
    resolve: ({ state, item }) => {
      const target = resolveBoardTarget(state, item);
      if (target && isFaceUpUnit(target) && target.controllerId === item.controllerId) {
        grantDeathRecall(state, target, item.controllerId, null, item.chainItemId);
      }
    },
  });
  registerCardIfNeeded("global", declarativeCard({
    entityId: "Sacred Protector::Unit", name: "Sacred Protector", cardType: "Unit", targets: [],
    cost: { energy: 4, powerAmount: 1, powerDomain: "Order" },
    contributesCombatDamage: (state, source) => otherFriendlyAtBattlefieldCount(source, state, false) === 1,
    requires: [], supportNotes: [], ruleBasis: `${rule}; ven-129-166 / 467.2`,
  }, []));
  // 357.2 / 822: existing physical payer binding also preserves its battlefield
  // through the sacrifice, including the last friendly Unit at that location.
  registerCardIfNeeded("global", declarativeCard({
    entityId: "Stalking Wolf::Unit", name: "Stalking Wolf", cardType: "Unit", targets: [],
    cost: { energy: 4, powerAmount: 1, powerDomain: "Order", additionalCost: {
      kind: "kill-unit", optional: false, filter: { tags: ["Bird", "Cat", "Dog", "Poro"] }, ambushToPayerBattlefield: true,
    } },
    requires: ["ambush", "additional-cost", "kill"], supportNotes: [], ruleBasis: `${rule}; unl-166-219 / 822`,
  }, []));

  // Forced per-player elections are resolution choices; Factory chosen targets
  // would let the spell's controller choose the opponent's sacrifice.
  registerCardIfNeeded("global", {
    entityId: "Kings Edict::Spell", name: "King's Edict", cardType: "Spell", targets: [],
    cost: { energy: 6, powerAmount: 2, powerDomain: "Order" },
    requires: ["kill"], supportNotes: [], ruleBasis: `${rule}; ogn-237-298`,
    resolve: ctx => killOwn(ctx, true),
  });
  registerCardIfNeeded("global", declarativeCard({
    entityId: "Safety Inspector::Unit", name: "Safety Inspector", cardType: "Unit", targets: [],
    cost: { energy: 5, powerAmount: 1, powerDomain: "Order", additionalCost: { kind: "pay-xp", amount: 3, optional: true } },
    requires: ["additional-cost", "xp", "triggered-ability", "kill"], supportNotes: [], ruleBasis: `${rule}; unl-164-219`,
    // 383.2.c: mutually exclusive declarations bind the payment event snapshot,
    // so later changes to the source cannot change who must sacrifice.
    triggeredAbilities: [false, true].map(paid => ({ when: "played", ruleBasis: `${rule}; unl-164-219`,
      condition: (_state, _source, event) => event?.kind === "played" && (event.additionalCostPaid === true) === paid,
      resolve: ctx => killOwn(ctx, paid),
    })),
  }, []));
  registerCardIfNeeded("global", declarativeCard({
    entityId: "Shard of Undoing::Gear", name: "Shard of Undoing", cardType: "Gear", targets: [],
    gear: { equippable: false, mightBonus: 0, equipCost: { energy: 0, powerAmount: 0, powerDomain: "Order" } },
    cost: { energy: 6, powerAmount: 0, powerDomain: "Order" },
    requires: ["triggered-ability", "kill"], supportNotes: [], ruleBasis: `${rule}; unl-174-219`,
    triggeredAbilities: [{ when: UNIT_DIED_TRIGGER_WHEN, onceEachTurn: true, ruleBasis: `${rule}; unl-174-219`,
      condition: (state, source, event) => event?.kind === "unitDied" && event.playerId === source.controllerId &&
        state.phase === "beginning" && state.turnPlayerId === source.controllerId,
      resolve: ctx => killOwn(ctx, true),
    }],
  }, []));
  const hook = "Baited Hook::Gear";
  registerCardIfNeeded("global", declarativeCard({
    entityId: hook, name: "Baited Hook", cardType: "Gear", targets: [],
    gear: { equippable: false, mightBonus: 0, equipCost: { energy: 0, powerAmount: 0, powerDomain: "Order" } },
    cost: { energy: 3, powerAmount: 0, powerDomain: "Order" },
    requires: ["activated-ability", "targeting", "kill", "look-deck", "banish", "play-from-zone", "recycle"],
    supportNotes: [],
    ruleBasis: `${rule}; ogn-242-298`,
  }, []));
  if (!activatedAbilitiesOf(hook).length) registerActivatedAbilities(hook, [{
    costEnergy: 1, costPower: { amount: 1, domain: "Order" }, costExhaust: true,
    targets: [{ kind: "unit", scope: "friendly", location: "board" }], captureSingleBoardTarget: true,
    effectText: "Kill a friendly unit. Look at five; play a Unit up to one Might higher and recycle the rest.",
    resolve: ctx => {
      const item = ctx.state.chain.find(entry => entry.chainItemId === ctx.chainItemId)!;
      baitedHook({ state: ctx.state, item, rng: ctx.rng, log: ctx.log });
    },
  }]);
}
