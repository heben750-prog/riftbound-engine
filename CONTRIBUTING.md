# Contributing

Use Node.js 22.18+ in the 22.x line or Node.js 24.x, then run `npm ci`, `npm run build` and `npm test` from the checkout root. Run `node examples/quickstart.ts` after builds that affect setup, action handling or replay behavior.

For a rules change, describe the affected entity or rule and give the smallest reproducible sequence of legal actions. Include the seed, expected result and actual result. Keep fixtures self-contained and use local metadata. `docs/testing.md` describes the standalone test scope.

For vulnerability reports, follow [Security](SECURITY.md). The project's original engine code is licensed under the [MIT License](LICENSE); see the [licensing boundary](README.md#license) for Riot Games intellectual property.
