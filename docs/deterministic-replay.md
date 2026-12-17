# Deterministic Replay

Reproduction requires the same engine build, compatible execution configuration, ordered deck lists, lookup data, RNG implementation and seed, game options, and ordered actions. Initialize a fresh RNG with the recorded seed and use it for both `createGame` and every action in that run.

The [quickstart](../examples/quickstart.ts) writes an example-specific JSON object with `formatVersion`, `setup`, `cards`, `versions`, `executionConfig`, `initialStateHash` and `steps`. Each step carries a complete action and its resulting hash. The example parses the serialized JSON, rebuilds the lookup, passes the captured execution configuration to `createGame`, and checks setup and each step. The core supplies setup, actions and hashing. The example owns the serialization and replay loop.

`stateHash` is a synchronous hash of stable JSON that includes debug traces. `semanticStateHash` projects away non-semantic fields for rules comparisons. `replayStateHash` projects out execution configuration and execution binding IDs. These hashes have different inputs and should be recorded with the name of the function used. Treat the quickstart artifact as trusted test data because it contains both decks and their metadata.

```sh
node examples/quickstart.ts --json
```
