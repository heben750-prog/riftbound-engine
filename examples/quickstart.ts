import {
  applyAction,
  createGame,
  getCardDefinition,
  getLegalActions,
  mulberry32,
  stableStringify,
  stateHash,
  type Action,
  type CardInfo,
  type DeckDefinition,
  type GameConfig,
  type GameState,
} from "@riftbound/core";

type Entry = [entityId: string, copies: number, domains: string[], traits?: Partial<CardInfo>];

const legend: Entry = ["Ornn Fire Below the Mountain::Legend", 1, ["Calm", "Mind"], { type: "Legend" }];
const champion: Entry = ["Ornn Forge God::Unit", 1, ["Mind"], {
  supertype: "Champion", might: 4, keywords: ["Deflect 2", "Weaponmaster"], tags: ["Ornn", "Freljord"],
}];
const main: Entry[] = [
  champion,
  ["Bellows Breath::Spell", 2, ["Mind"], { keywords: ["Action", "Repeat"] }],
  ["Sunlit Guardian::Unit", 3, ["Calm"], { might: 3, keywords: ["Shield", "Tank"], tags: ["Shurima"] }],
  ["Defy::Spell", 2, ["Calm"], { keywords: ["Reaction"] }],
  ["Discipline::Spell", 2, ["Calm"], { keywords: ["Reaction"] }],
  ["Forgefire Cape::Gear", 1, ["Calm", "Mind"], { supertype: "Signature", keywords: ["Equip", "Unique"] }],
  ["Guardian Angel::Gear", 3, ["Calm"], { keywords: ["Equip"] }],
  ["Lonely Poro::Unit", 3, ["Calm"], { might: 2, keywords: ["Deathknell"], tags: ["Poro", "Freljord"] }],
  ["Not So Fast::Spell", 1, ["Calm"], { keywords: ["Reaction"] }],
  ["Pit Crew::Unit", 3, ["Mind"], { might: 3, tags: ["Bandle City"] }],
  ["Heart of Dark Ice::Gear", 3, ["Calm"]],
  ["Progress Day::Spell", 1, ["Mind"]],
  ["Seal of Focus::Gear", 3, ["Calm"], { keywords: ["Add", "Reaction"] }],
  ["Shurelyas Requiem::Gear", 1, ["Calm", "Mind"], { supertype: "Signature", keywords: ["Equip", "Ganking", "Unique"] }],
  ["Steraks Gage::Gear", 3, ["Calm"], { keywords: ["Equip", "Quick-Draw"] }],
  ["Dorans Shield::Gear", 2, ["Calm"], { keywords: ["Equip"] }],
  ["Thousand Tailed Watcher::Unit", 2, ["Mind"], { might: 7, keywords: ["Accelerate"], tags: ["Ionia"] }],
  ["Time Warp::Spell", 2, ["Mind"]],
  ["World Atlas::Gear", 2, ["Mind"], { keywords: ["Equip"] }],
];
const runes: Entry[] = [
  ["Calm Rune::Rune", 6, ["Calm"], { type: "Rune", supertype: "Basic" }],
  ["Mind Rune::Rune", 6, ["Mind"], { type: "Rune", supertype: "Basic" }],
];
const battlefields: Entry[] = [
  ["Seat of Power::Battlefield", 1, ["Colorless"]],
  ["Power Nexus::Battlefield", 1, ["Colorless"]],
  ["Treasure Hoard::Battlefield", 1, ["Colorless"]],
];

function expand(entries: Entry[]): string[] {
  return entries.flatMap(([entityId, copies]) => Array<string>(copies).fill(entityId));
}

function cardInfo([entityId, , domains, traits]: Entry): CardInfo {
  const definition = getCardDefinition(entityId);
  if (!definition || definition.registrationOnly) throw new Error(`Missing playable definition for ${entityId}`);
  const type = traits?.type ?? definition.cardType;
  const hasPlayCost = type === "Unit" || type === "Spell" || type === "Gear";
  return {
    entityId,
    type,
    domains,
    might: null,
    energy: hasPlayCost ? definition.cost.energy : null,
    power: definition.cost.powerAmount || null,
    ...traits,
  };
}

function lookupFrom(cards: CardInfo[]): GameConfig["cardLookup"] {
  const byId = new Map(cards.map(card => [card.entityId, card]));
  return { lookup: entityId => byId.get(entityId) };
}

const deck: DeckDefinition = {
  legendEntityId: legend[0],
  championEntityId: champion[0],
  mainDeckEntityIds: expand(main),
  runeDeckEntityIds: expand(runes),
  battlefieldEntityIds: expand(battlefields),
};

if (deck.mainDeckEntityIds.length !== 40 || deck.runeDeckEntityIds.length !== 12 || deck.battlefieldEntityIds.length !== 3) {
  throw new Error("Invalid Duel deck size");
}

const setup: Omit<GameConfig, "cardLookup" | "executionConfig" | "compiledEffects"> = {
  deck1: deck,
  deck2: structuredClone(deck),
  seed: 2026,
  mode: "duel",
  admission: "strict",
  maxActions: 256,
  eventVocabularyVersion: 2,
  recordEvents: true,
};
const cards = [legend, ...main, ...runes, ...battlefields].map(cardInfo);
const rng = mulberry32(setup.seed);
let state = createGame({ ...setup, cardLookup: lookupFrom(cards) }, rng);

interface Replay {
  formatVersion: 1;
  setup: typeof setup;
  cards: CardInfo[];
  versions: GameState["versions"];
  executionConfig: GameState["executionConfig"];
  initialStateHash: string;
  steps: { action: Action; stateHash: string }[];
}

const recording: Replay = {
  formatVersion: 1,
  setup,
  cards,
  versions: state.versions,
  executionConfig: state.executionConfig,
  initialStateHash: stateHash(state),
  steps: [],
};

const initialActions = getLegalActions(state, state.priorityHolderId);
for (let seat = 0; seat < 2; seat++) {
  const action = getLegalActions(state, state.priorityHolderId)
    .find(candidate => candidate.type === "mulligan" && candidate.cardInstanceIds.length === 0);
  if (!action) throw new Error("Expected a legal keep-hand action");
  const result = applyAction(state, action, rng);
  if (result.error || result.cancelled) throw new Error(result.error ?? result.cancellationReason);
  state = result.state;
  recording.steps.push({ action, stateHash: stateHash(state) });
}

const json = JSON.stringify(recording);
const replay: Replay = JSON.parse(json);
const replayRng = mulberry32(replay.setup.seed);
let replayed = createGame({ ...replay.setup, cardLookup: lookupFrom(replay.cards), executionConfig: replay.executionConfig }, replayRng);
if (replay.formatVersion !== 1 || stableStringify(replayed.versions) !== stableStringify(replay.versions) ||
    stateHash(replayed) !== replay.initialStateHash) {
  throw new Error("Replay setup mismatch");
}
for (const [index, step] of replay.steps.entries()) {
  const result = applyAction(replayed, step.action, replayRng);
  if (result.error || result.cancelled || stateHash(result.state) !== step.stateHash) {
    throw new Error(`Replay diverged at action ${index + 1}`);
  }
  replayed = result.state;
}

if (process.argv.includes("--json")) {
  console.log(json);
} else {
  console.log(`Duel started with ${deck.mainDeckEntityIds.length} cards per main deck (including the chosen champion).`);
  console.log(`Initial legal actions: ${initialActions.length} for player ${recording.steps[0]?.action.player}.`);
  console.log(`Applied: ${recording.steps.map(({ action }) => `${action.type} (P${action.player})`).join(", ")}.`);
  console.log(`State: turn ${state.turnCount}, phase ${state.phase}, priority P${state.priorityHolderId}.`);
  console.log(`Replay verified: ${replay.steps.length} actions, ${Buffer.byteLength(json)} JSON bytes, final state hash ${stateHash(replayed)}.`);
}
