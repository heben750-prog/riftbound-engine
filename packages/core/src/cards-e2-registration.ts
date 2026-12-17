/** E2: official RAD faces omitted by the October structured-domain importer.
 * Unsupported clauses remain explicit; registration is not a claim of full implementation.
 */
import { registerRadCard, type CardDefinition } from "./carddefs.js";
import { registerActivatedAbilities, type ActivatedAbilitySpec } from "./activated.js";
import { playCreatedUnitToken, playGearToken } from "./actions.js";
import { chooseUnitTokenLocation } from "./token-placement.js";
import { watchThisTurn } from "./turn-event-listener.js";

export const EntrenchedBoar: CardDefinition & Pick<import("./entry-ready.js").EntryReadySource, "optionalImmobileEntry"> = {
  entityId: "Entrenched Boar::Unit", name: "Entrenched Boar", cardType: "Unit",
  cost: { energy: 2, powerAmount: 0, powerDomain: "Calm" }, targets: [], requires: ["cannot-move-this-turn"],
  optionalImmobileEntry: true,
  ruleBasis: "RAD-026/167 official face: You may have me enter ready. If you do, I can't move this turn.",
  supportNotes: ["Optional enter-ready election needs the shared Unit entry-state choice path; ordinary exhausted entry is supported."],
  resolve: () => {},
};

const fanfareText = "The next three times you play a unit this turn, draw 1.";
export const Fanfare: CardDefinition = {
  entityId: "Fanfare::Spell", name: "Fanfare", cardType: "Spell", timing: ["default"],
  cost: { energy: 3, powerAmount: 0, powerDomain: "Mind" }, targets: [], requires: ["triggered-ability", "draw"],
  ruleBasis: `RAD-047/167 / 383.2, 383.4.a, 431: ${fanfareText}`,
  resolve: ({ state, item }) => watchThisTurn(state, item, { when: "unitPlayed", filter: "friendly", effect: "draw", remaining: 3 }),
};

export const WhirlingTwirligig: CardDefinition = {
  entityId: "Whirling Twirligig::Gear", name: "Whirling Twirligig", cardType: "Gear",
  cost: { energy: 4, powerAmount: 1, powerDomain: "Fury" }, targets: [], requires: ["activated-ability", "token-create"],
  ruleBasis: "RAD-022/167 official face: exhaust to play exhausted Gold; kill friendly gear + exhaust for Recruit; kill friendly unit + exhaust for Mech.",
  gear: { equippable: false, mightBonus: 0, equipCost: { energy: 0, powerAmount: 0, powerDomain: "Fury" } },
  supportNotes: ["Gear-only sacrifice for the Recruit ability needs a typed sacrifice-cost selector in activated.ts/actions.ts; Gold and Mech abilities are supported."],
  resolve: () => {},
};

function playTwirligigToken(tokenEntityId: "Mech::Unit" | "Recruit 271 Buff::Unit"): NonNullable<ActivatedAbilitySpec["resolve"]> {
  return ({ state, playerId, chainItemId, rng, log }) => {
    const item = state.chain.find(entry => entry.chainItemId === chainItemId);
    if (!item) throw new Error("Whirling Twirligig: missing resolving activation");
    const location = chooseUnitTokenLocation({ state, item, rng, log }, tokenEntityId);
    if (location !== undefined) playCreatedUnitToken(state, { tokenEntityId, controllerId: playerId, location });
  };
}

let registered = false;
export function registerE2MissingCards(): void {
  if (registered) return;
  for (const definition of [EntrenchedBoar, Fanfare, WhirlingTwirligig]) registerRadCard(definition);
  registerActivatedAbilities(WhirlingTwirligig.entityId, [
    { costExhaust: true, effectText: "Play a Gold gear token exhausted.", resolve: ({ state, playerId }) => {
      playGearToken(state, { tokenEntityId: "Gold::Gear", controllerId: playerId, location: "base", ready: false });
    } },
    { costExhaust: true, costKillFriendlyUnit: { scope: "friendly" }, effectText: "Play a 3 Might Mech unit token.",
      resolve: playTwirligigToken("Mech::Unit") },
    { costExhaust: true, costKillFriendlyUnit: { scope: "friendlyGear" }, effectText: "Play a 1 Might Recruit unit token.",
      resolve: playTwirligigToken("Recruit 271 Buff::Unit") },
  ]);
  registered = true;
}
