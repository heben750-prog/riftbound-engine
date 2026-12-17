# Riftbound Engine

English · [简体中文](README.zh-CN.md)

## Project Overview

Riftbound Engine is an independent, unofficial, headless TypeScript rules engine for Riftbound TCG. It models a two-player Duel from setup through victory or concession. An application supplies two decks, card metadata and seeded randomness, then drives the game through the engine's action API.

This source release is version `0.1.0` with rules profile `core-20261009`.

## Features

- Seeded setup, shuffling and rule-driven randomness.
- Legal action menus, validation, state transitions and player-specific observations.
- Turn phases, resource payments, battlefield combat, triggered abilities and Chain resolution.
- Registries keyed by rules entity ID and versioned execution configuration for reproducible runs.

## Architecture

```mermaid
flowchart TD
  A[Host application] --> B[createGame]
  C[Decks, CardLookup and seeded RNG] --> B
  B --> D[GameState]
  D --> E[getLegalActions and getObservation]
  E --> A
  A --> F[applyAction]
  D --> F
  F --> G[Timing, combat and card effects]
  G --> D
  F --> H[Action result and events]
```

See [Architecture](docs/architecture.md) and the [API reference](docs/api.md).

## Installation

Use Node.js 22.18 or newer in the 22.x line, or Node.js 24.x. From the checkout root, install dependencies and build the local `@riftbound/core` workspace.

```sh
npm ci
npm run build
```

## Quick Start

Run the complete [TypeScript example](examples/quickstart.ts) against the compiled core.

```sh
node examples/quickstart.ts
```

This excerpt uses the full example's `setup` for two 40-card Ornn decks and strict Duel admission, its `cards` metadata, and its `lookupFrom` helper, which builds a `CardLookup` from that metadata.

```ts
import { createGame, getLegalActions, applyAction, mulberry32, stateHash } from "@riftbound/core";

const rng = mulberry32(setup.seed);
let state = createGame({ ...setup, cardLookup: lookupFrom(cards) }, rng);

for (let seat = 0; seat < 2; seat++) {
  const action = getLegalActions(state, state.priorityHolderId)
    .find(candidate => candidate.type === "mulligan" && candidate.cardInstanceIds.length === 0);
  if (!action) throw new Error("Expected a legal keep-hand action");
  const result = applyAction(state, action, rng);
  if (result.error || result.cancelled) throw new Error(result.error ?? result.cancellationReason);
  state = result.state;
}

console.log(stateHash(state));
```

The full example prints the resulting turn and phase, then verifies a JSON round trip by replaying both keep-hand actions and comparing state hashes. Pass `--json` to emit the verified replay artifact to stdout.

## Core Concepts

`DeckDefinition` contains rules entity IDs. A card instance has its own ID and zone. `CardLookup` supplies the metadata needed at setup, including types, domains, and stats. The chosen champion counts toward the 40-card deck and starts in the Champion Zone. See [Core Concepts](docs/core-concepts.md).

## Card Effect System

Card definitions describe costs, targeting, static rules and effect handlers. The entry point registers built-in definitions. Look up a specific definition with `getCardDefinition` and enumerate the four registration scopes with `registryView`. See [Card Effects](docs/card-effects.md).

## Game State & Legal Actions

Use `getLegalActions(state, playerId)` to build a menu for the acting player. Submit an `Action` to `applyAction(state, action, rng)`, check the result, and retain its returned state. Use `getObservation` for player-facing views because full state contains hidden information. See [Legal Actions](docs/legal-actions.md).

## Combat & Chain Resolution

Showdowns model Focus and Priority, including combat at contested battlefields. Spells and abilities on the Chain resolve through legal passes and any required selections. See [Combat & Chain Resolution](docs/combat-and-chain.md).

## Deterministic Replay

Recreate the game with the same inputs and RNG seed, then apply the recorded actions in order. The quickstart defines its own JSON envelope and checks `stateHash` at setup and after each action. See [Deterministic Replay](docs/deterministic-replay.md).

## Testing & Validation

Run `npm test` for the standalone core suite. [Testing](docs/testing.md) records the release checks and their scope.

## Card Coverage

The built release registers 1,110 definitions across the global, RAD, Battlefield and Rune registries. See [Card Coverage](docs/card-coverage.md) for the breakdown and the separate counts for canonical entities and printings.

## Known Limitations

Duel is the only modeled mode. Multiplayer rules and one text-ambiguous Teemo Signature printing remain deferred. Applications supply their own metadata through `CardLookup`. See [Known Limitations](docs/known-limitations.md).

## Contributing

See [Contributing](CONTRIBUTING.md) for the development and test workflow, and [Security](SECURITY.md) for vulnerability reporting.

## License

The original engine code is licensed under the [MIT License](LICENSE). Riftbound names, card text and related intellectual property remain the property of Riot Games and are not licensed by this project.

## Disclaimer

Riftbound Engine is not affiliated with or endorsed by Riot Games.
