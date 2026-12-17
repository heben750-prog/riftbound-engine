# Architecture

Riftbound Engine is an independent, unofficial, headless TypeScript rules engine. It is not affiliated with or endorsed by Riot Games.

The `@riftbound/core` entry point registers built-in rules definitions and exports the game, action, observation and hashing APIs. The package builds to ESM JavaScript and TypeScript declarations. See the [API reference](api.md) for public call signatures.

| Layer | Responsibility |
| --- | --- |
| Game setup | `game.ts` constructs a Duel from deck definitions, card metadata, execution configuration and an RNG. |
| Action boundary | `actions.ts` enumerates, validates and applies actions. It returns state, events and any failure or cancellation information. |
| Rules | Turn, timing, combat, effects and cleanup modules apply rule transitions and handle pending choices. |
| Card definitions | The registry in `carddefs.ts` maps entity IDs to costs, effect handlers and declarations. |
| Observation and hashing | `observation.ts` builds a seat's view. `rng.ts` provides seeded randomness and canonical state hashing. |

The caller owns the UI, persistence and choice of actions. Keep one RNG per game and advance it through normal engine actions.
