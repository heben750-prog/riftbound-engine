# Core API Reference

Import these APIs from `@riftbound/core` after [building the workspace](../README.md#installation). Riftbound Engine is an independent, unofficial, headless TypeScript rules engine, not affiliated with or endorsed by Riot Games. The host supplies card metadata and owns the UI, storage and action selection. The [quickstart](../examples/quickstart.ts) shows strict-admission Duel setup and a two-action replay.

## Game Setup and Result

| Signature | Use |
| --- | --- |
| `createGame(config: GameConfig, rng: Rng): GameState` | Set up a Duel and return its initial state, including mulligan decisions. Invalid setup can throw. |
| `getGameResult(state: GameState): GameResult` | Read `isOver`, `winnerId` and `reason`. The last two fields are nullable. |

`GameConfig` requires `deck1`, `deck2`, `seed`, `mode: "duel"`, `maxActions` and `cardLookup`. The quickstart uses `admission: "strict"` and initializes its RNG with `mulberry32(setup.seed)` before passing it to `createGame`. Each `DeckDefinition` supplies `legendEntityId`, `championEntityId`, `mainDeckEntityIds` (including the chosen champion), `runeDeckEntityIds` and `battlefieldEntityIds`. Implement `CardLookup` as `{ lookup(entityId: string): CardInfo | undefined }` to provide the card metadata for those IDs. See [Core Concepts](core-concepts.md) for deck and instance details.

## Legal Actions

| Signature | Use |
| --- | --- |
| `getLegalActions(state: GameState, playerId: PlayerId): Action[]` | List choices for the requested seat. A terminal game's menu is empty. |
| `getLegalActionsWithDiagnostics(state: GameState, playerId: PlayerId): { actions: Action[]; diagnostics: LegalActionDiagnostic[] }` | Return the same menu plus diagnostics for certain rejected candidates. |
| `validateAction(state: GameState, action: Action): ValidationResult` | Preflight an action against the current state. Read `valid` and, when present, `error` or `spellPrice`. |
| `applyAction(state: GameState, action: Action, rng: Rng): ActionResult` | Submit the complete action using the same RNG as setup. The result includes `state` and `events`, with optional `error`, `cancelled` and `cancellationReason`. |

Use the menu for the seat making the decision, preserve the full action payload, and check for `error` and `cancelled` before treating submission as successful. Continue from the returned state and query a fresh menu. See [Legal Actions](legal-actions.md).

## Timing, Priority and Focus

- `isClosedState(state): boolean` reports whether a Chain exists. `isShowdownState(state): boolean` and `isNeutralState(state): boolean` report whether a Showdown (including combat) is active or absent, respectively. All three take `GameState`.
- `nextInTurnOrder(playerId: PlayerId, playerCount?: number): PlayerId` defaults to two players and returns the opposing seat in a Duel.
- `openShowdown(state: GameState, bfIndex: number): void` opens the window at the specified battlefield index. `passFocus(state, rng?)`, `closeShowdown(state, rng?)`, `passPriority(state, rng?)` and `resolveNewestFinalized(state, rng?)` take `GameState` and an optional `Rng`; they return `void`. These are lower-level helpers that operate on state in place.

To drive a match, submit the offered actions through `applyAction`, including `passInShowdown` for Focus and `passPriority` for Chain Priority when offered. See [Combat & Chain Resolution](combat-and-chain.md).

## Observation, RNG and Replay

- Call `getObservation(state, playerId)` to get the seat-filtered `PlayerObservation` view. Keep full `GameState` and replay data on the trusted side of the application because they contain hidden information.
- `mulberry32(seed: number): RewindableRng` creates a seeded RNG. `isRewindableRng(rng: Rng)` narrows to `RewindableRng`, whose `getState()` and `setState(snapshot)` snapshot and restore the same generator using an `RngState`.
- `stableStringify(value: unknown): string` provides stable JSON for serializable data. `canonicalHash(value: unknown): Promise<string>` computes SHA-256 over that JSON.
- `stateHash(value: unknown): string` gives a synchronous snapshot hash, including debug traces when passed a full state. `replayStateHash(state: GameState): string` excludes execution configuration and execution binding IDs. `semanticStateHash(state: unknown): string` filters out non-semantic fields for rules comparisons. `replayArtifactHash(replay: unknown): string` hashes an entire replay artifact.

The core provides replay building blocks, not a replay runner or file format. Record ordered actions, setup inputs (including metadata and the seed), versions, `state.executionConfig` and the hash function used. As in the [quickstart](../examples/quickstart.ts), create a fresh `replayRng` with `mulberry32(setup.seed)`, rebuild `cardLookup`, and call `createGame({ ...setup, cardLookup, executionConfig }, replayRng)` with the recorded configuration. Use the same `replayRng` for the subsequent `applyAction` calls and compare the initial and per-action hashes. See [Deterministic Replay](deterministic-replay.md).

## Registries and Card Definitions

| Signature | Use |
| --- | --- |
| `getCardDefinition(entityId: string): CardDefinition \| undefined` | Look up an executable or registration-only definition, resolving supported aliases. |
| `hasCardDefinition(entityId: string): boolean` | Check registry membership; this does not imply playability or alias resolution. |
| `registryView(scope: RegistryScope): readonly CardDefinition[]` | Enumerate a sorted view of `"global"`, `"rad"`, `"battlefield"` or `"rune"`. |
| `registryScopeOf(entityId: string): RegistryScope \| undefined` | Find the owning scope if one exists. |
| `allEntityDefinitions(): readonly CardDefinition[]` | Enumerate all four scopes. `allCardDefinitions(): CardDefinition[]` covers only the global scope. |

Importing the package registers the built-in definitions. The exported `registerCard`, `registerRadCard`, `registerBattlefieldCard` and `registerRuneCard` each take a `CardDefinition` and return `void`, adding the definition to the corresponding registry. A `CardDefinition` describes rules behavior; it does not replace the `CardInfo` metadata supplied through `CardLookup`. See [Card Effects](card-effects.md).

## Versions and Exported Types

- `VERSIONS` exposes `ENGINE_VERSION` (`0.1.0`), `RULES_VERSION` (`core-20261009`) and `CARD_DATA_VERSION` (`unvendored`). `GameState.versions` records the corresponding `VersionInfo`; `GameConfig.cardDataVersion` can identify the host's supplied data.
- Import `Action` for the discriminated union of action payloads, `PlayerId` for Duel seats (`0 | 1`), and `GameState` for the full game snapshot.
- Import `ValidationResult`, `ActionResult` and `GameResult` for validation, transition and match outcomes. `GameEvent` describes entries in `ActionResult.events`; `PlayerObservation` describes the seat-filtered view.
