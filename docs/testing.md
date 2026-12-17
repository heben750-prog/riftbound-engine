# Testing and Release Validation

The standalone checkout was validated on Windows with Node.js `v24.14.1`, npm `11.11.0`, TypeScript `5.9.3` and Vitest `5.1.2`. The build, tests and quickstart also passed on Node.js `v22.24.0`.

## Standalone Checks

| Command | Result |
| --- | --- |
| `npm install` | Installed from an empty `node_modules` and generated a new lockfile. |
| `npm install --save-dev --save-exact vitest@5.1.2` | Updated the test toolchain after the initial dependency audit. |
| `npm ci` | Clean lockfile install of 40 dependency packages. |
| `npm run build` | Compiled the core with `tsc -b`. |
| `npm run typecheck` | Passed the project-reference TypeScript check. |
| `npm test` | 216 passed in 12 files using `vitest run --no-cache`. |
| `node examples/quickstart.ts` | Strict Duel setup succeeded for both 40-card decks. Two actions replayed to state hash `ebe4cc70`. |
| `node examples/quickstart.ts --json` | Emitted valid replay JSON with two steps and 421,905 payload bytes. |
| `npm exec -- tsc --noEmit --strict --module NodeNext --target ES2022 --skipLibCheck examples/quickstart.ts` | Passed the example's standalone TypeScript check. |
| `npm audit --audit-level=moderate --json` | Zero reported vulnerabilities for the final lockfile. |
| `npm pack --dry-run --json --workspace @riftbound/core` | Reported package sizes without writing a tarball. |

The Node 22 pass used `npm exec --yes --package=node@22 -- node -p 'process.execPath'` to locate the executable. With that executable as `node`, the commands were `node node_modules/typescript/bin/tsc -b --force`, `node node_modules/vitest/vitest.mjs run --no-cache`, and `node examples/quickstart.ts`. Node 22 passed all 216 tests and produced the same replay state hash.

The suite covers turn progression, RNG, replay, registration, combat keywords, legal-action consistency, state invariants, observation and terminal behavior. It uses four test helpers and permits synthetic registrations only in the test runner. The packaged tests and helpers preserve the pinned executable test code. Static import checks resolved all 4,404 inspected import references to core source, the included helpers, Node built-ins or the local test installation. The built `@riftbound/core` entry resolved inside the standalone checkout.

The initial build and test collection failed because spell naming imported a JSON catalog outside the whitelist. The release expresses the same exclusion in the core as three spell names, preserving the pinned set of 268 nameable spells. Candidate tests that depended on external catalogs or sibling packages were excluded. The initial Vitest 3.2.7 install reported two critical and one moderate dependency findings. The Vitest update cleared all three. The local npm configuration emitted warnings about three unrecognized mirror options.

## Package Sizes

| Scope | Files | Bytes |
| --- | ---: | ---: |
| Core source | 525 | 7,230,496 |
| Standalone tests and helpers | 16 | 199,910 |
| Core build output, including source maps and declarations | 1,575 | 12,121,728 |
| npm lockfile | 1 | 38,785 |
| Core package dry-run, unpacked | 1,576 | 12,122,552 |
| Core package dry-run, compressed | 1,576 | 2,783,515 |

## Historical Acceptance Evidence

These figures come from the source lineage. The standalone validation ran the checks listed above.

- The `engine-maintenance-20261213` tag at `949bd57f2d575fef043b53e551836d41595ff0a9` reports **“Full Core 18467 passed”** for its full core suite.
- The E4 behavior inventory for `cards-20261209` records **1,379 `BEHAVIOR_VERIFIED` out of 1,383 independent entities**. Three multiplayer cases were deferred, and the Teemo Signature printing remained text-ambiguous. Seven Metal printing variants were excluded from the independent-entity denominator.
- The E6 FINAL4 historical replay run used ancestor candidate `15522d0c`. It recorded **350/350 natural-terminal games** and **350/350 full-state replay verifications**. This evidence predates the standalone package.

See [Card Coverage](card-coverage.md) for the registry measurement from the built release.
