# Testing and Release Validation

The standalone release was validated on Windows with Node.js `24.14.1`, npm `11.11.0`, TypeScript `5.9.3` and Vitest `5.1.2`. The build, test suite and quickstart also passed on Node.js `22.24.0`.

## Standalone Checks

| Command | Result |
| --- | --- |
| `npm ci` | Installed dependencies from the release lockfile. |
| `npm run build` | Compiled `@riftbound/core`. |
| `npm run typecheck` | Passed the TypeScript project check. |
| `npm test` | **216 tests passed across 12 files**. |
| `node examples/quickstart.ts` | Started a Duel with strict admission and two 40-card decks. Replayed both keep-hand actions and verified final state hash `ebe4cc70` on both Node.js versions. |
| `node examples/quickstart.ts --json` | Emitted valid replay JSON with two actions and 421,905 payload bytes. |
| `npm exec -- tsc --noEmit --strict --module NodeNext --target ES2022 --skipLibCheck examples/quickstart.ts` | Passed the example's standalone TypeScript check. |
| `npm pack --dry-run --json --workspace @riftbound/core` | Measured the package sizes listed below. |

The suite covers turn progression, seeded randomness, replay, card registration, combat keywords, legal-action consistency, state invariants, player observations and game completion.

## Package Sizes

| Scope | Files | Bytes |
| --- | ---: | ---: |
| Core source | 525 | 7,230,496 |
| Standalone tests and helpers | 16 | 199,910 |
| Core build output, including source maps and declarations | 1,575 | 12,121,728 |
| npm lockfile | 1 | 38,785 |
| Core package dry-run, unpacked | 1,576 | 12,122,552 |
| Core package dry-run, compressed | 1,576 | 2,783,514 |

## Historical Acceptance Evidence

These results apply to earlier engine snapshots. The standalone release is covered by the checks above.

- The earlier full core suite recorded **18,467 passing tests**.
- A historical card behavior inventory verified **1,379 of 1,383 independent rules entities**. Three multiplayer cases were deferred, and the Teemo Signature printing remained unresolved because of ambiguous wording. The independent-entity count excludes seven Metal printing variants.
- An earlier replay run recorded **350 of 350 games reaching a natural terminal state** and **350 of 350 passing full-state replay verification**.

See [Card Coverage](card-coverage.md) for the registry measurement from the built release.
