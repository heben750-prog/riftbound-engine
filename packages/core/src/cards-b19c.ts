import { activatedAbilitiesOf, registerActivatedAbilities } from "./activated.js";
import { captureBoardTarget, resolveBoardTarget } from "./board-target.js";
import { declarativeCard } from "./card-effects-spec.js";
import { registerCardIfNeeded } from "./carddefs.js";
import { beginPlayerDiscards, DiscardPauseSignal } from "./discard.js";
import { drawCards, effectiveKeywordTokens, effectiveMight, findUnit, grantKeyword, modifyMight, moveCardToZone, payInstructionCost, readyUnit } from "./effects.js";
import { installStaticKeywordGrant } from "./keyword-grant-expression.js";
import { offerZonePlay } from "./reveal-play.js";
import { materializeTargetSelector } from "./spec-v2.js";
import { ownTrashSelector } from "./trash-target-selector.js";
import { isMechIdentity } from "./unit-identity.js";
import { isFaceUpUnit } from "./unit-type.js";
import type { PlayerId } from "./types.js";

const friendly = materializeTargetSelector({ kind: "chosenUnit", controller: "self" });
const trashUnits = ownTrashSelector({ description: "units in your trash", cardTypes: ["Unit"] });
function banishmentLink(instanceId: string, objectKey: string | undefined): string {
  if (objectKey === undefined) throw new Error(`Missing board object for linked banishment by ${instanceId}`);
  return `${instanceId}/${objectKey}`;
}
const sarcophagusBasis = "core-20261009: unl-148-219 / 428.1 / 356 — banish all units in your trash, exhaust to play a linked unit at cost.";
const sarcophagus = declarativeCard({
  entityId: "Cursed Sarcophagus::Gear", name: "Cursed Sarcophagus", cardType: "Gear", linksBanishedCards: true,
  cost: { energy: 4, powerAmount: 1, powerDomain: "Chaos" }, targets: [],
  requires: ["triggered-ability", "banish", "activated-ability", "play-from-zone"], ruleBasis: sarcophagusBasis,
  triggeredAbilities: [{ when: "played", ruleBasis: sarcophagusBasis, resolve: ({ state, item }) => {
    for (const card of trashUnits.candidates(state, item.controllerId)) {
      moveCardToZone(state, card, "banishment", { banishSource: item.entityId });
      card.banishedByInstanceId = banishmentLink(item.instanceId, item.triggerSourceObjectKey);
    }
  } }],
}, []);

const rumbleBasis = "core-20261009: sfd-026-221 / 473.2 / 417 / 356 — grant Mechs Assault and recycle another friendly unit for a trash Mech's Energy discount.";
const rumble = declarativeCard({
  entityId: "Rumble Hotheaded::Unit", name: "Rumble, Hotheaded", cardType: "Unit",
  cost: { energy: 4, powerAmount: 0, powerDomain: "Fury" }, targets: [],
  requires: ["triggered-ability", "assault", "recycle", "play-from-zone"], ruleBasis: rumbleBasis,
  triggeredAbilities: [{ when: "conquered", ruleBasis: rumbleBasis,
    instructionCost: { kind: "recycleFriendlyUnit", excludeSource: true, optional: true, description: "Recycle another friendly unit" },
    resolve: ({ state, item }) => {
      if (item.revealPlayAnswer) return;
      const receipt = payInstructionCost(state, item);
      if (!receipt.paid) return;
      const mechs = trashUnits.candidates(state, item.controllerId).filter(card => isMechIdentity(card.entityId, card.tags ?? []));
      offerZonePlay(state, item, { destination: "ordinary", from: "trash", energyReduction: receipt.might }, mechs);
    },
  }],
}, []);

const minahBasis = "core-20261009: ven-111-166 / 421 / 403.2 / 423.1 / 431 — on moving to a battlefield each player discards one or each draws one.";
const minah = declarativeCard({
  entityId: "Minah Swiftfoot::Unit", name: "Minah Swiftfoot", cardType: "Unit",
  cost: { energy: 6, powerAmount: 1, powerDomain: "Chaos" }, targets: [],
  requires: ["triggered-ability", "discard", "draw"], ruleBasis: minahBasis,
  triggeredAbilities: [{ when: "movedToBattlefield", modes: ["discard", "draw"], ruleBasis: minahBasis,
    resolve: ({ state, item, rng }) => {
      const order: PlayerId[] = [state.turnPlayerId, state.turnPlayerId === 0 ? 1 : 0];
      if (item.chosenMode === "draw") for (const player of order) drawCards(state, player, 1, rng);
      if (item.chosenMode === "discard" && !item.discardAnswered && beginPlayerDiscards(state, item.chainItemId, order, 1)) throw new DiscardPauseSignal();
    },
  }],
}, []);

const katoBasis = "core-20261009: sfd-112-221 / 421 / 317.2.c — give another friendly unit my current keywords and Might this turn.";
const kato = declarativeCard({
  entityId: "Kato the Arm::Unit", name: "Kato the Arm", cardType: "Unit",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Body" }, targets: [],
  requires: ["deflect", "triggered-ability", "targeting", "granted-keyword", "temporary-modifier", "turn-expiration"], ruleBasis: katoBasis,
  triggeredAbilities: [{ when: "movedToBattlefield", snapshotSourceObject: true,
    targets: [{ ...friendly, excludeSource: true }], onFinalize: captureBoardTarget, ruleBasis: katoBasis,
    resolve: ({ state, item }) => {
      const target = resolveBoardTarget(state, item);
      const source = findUnit(state, item.instanceId);
      if (!source || !isFaceUpUnit(source) || !item.triggerSourceObjectKey || source.boardObjectKey !== item.triggerSourceObjectKey) return;
      if (!target || !friendly.isValid(state, target.instanceId, [], item.controllerId)) return;
      const might = effectiveMight(state, source);
      const keywords = effectiveKeywordTokens(state, source);
      for (const keyword of keywords) {
        grantKeyword(state, target.instanceId, keyword, "untilEndOfTurn", item.entityId, item.instanceId, item.chainItemId);
      }
      modifyMight(state, target.instanceId, might, "untilEndOfTurn", item.entityId, item.instanceId);
    },
  }],
}, []);

const portalBasis = "core-20261009: rad-087-167 / 830 / 810 / 416 — Deploy, pay Body to ready a unit here, friendly units here have Ganking.";
export const portablePortal = declarativeCard({
  entityId: "Portable Portal::Gear", name: "Portable Portal", cardType: "Gear",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Body" }, targets: [],
  requires: ["deploy", "triggered-ability", "ready", "ganking"], ruleBasis: portalBasis,
  triggeredAbilities: [{ when: "played", optional: true, captureEventBattlefield: true,
    targets: [{ ...materializeTargetSelector({ kind: "chosenUnitAtBattlefield" }), scopeToSourceBattlefield: true }],
    cost: { energy: 0, powerAmount: 1, powerDomain: "Body" }, ruleBasis: portalBasis,
    resolve: ({ state, item }) => {
      const target = findUnit(state, item.targetInstanceIds[0]!);
      if (target && !target.hidden && target.zone === "battlefield" && target.battlefieldIndex === item.triggerEventBattlefieldIndex) readyUnit(state, target.instanceId);
    },
  }],
}, []);

export function registerB19cCards(): void {
  for (const card of [sarcophagus, rumble, minah, kato]) registerCardIfNeeded("global", card);
  installStaticKeywordGrant(rumble.entityId, { keyword: "Assault", level: 1, scope: { kind: "tag", tag: "Mech", identity: isMechIdentity } });
  if (!activatedAbilitiesOf(sarcophagus.entityId).length) registerActivatedAbilities(sarcophagus.entityId, [{
    costExhaust: true, resolve: ({ state, chainItemId, sourceObjectKey, instanceId }) => {
      const item = state.chain.find(entry => entry.chainItemId === chainItemId)!;
      if (item.revealPlayAnswer) return;
      const link = banishmentLink(instanceId, sourceObjectKey);
      const linked = state.players.flatMap(player => player.banishment.filter(card => card.cardType === "Unit" && card.banishedByInstanceId === link));
      offerZonePlay(state, item, { destination: "ordinary", from: "banishment" }, linked);
    },
  }]);
}

export function registerPortalGrant(): void {
  installStaticKeywordGrant(portablePortal.entityId, { keyword: "Ganking", level: 1, scope: "friendlyAtSourceBattlefield" });
}
