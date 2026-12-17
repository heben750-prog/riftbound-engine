# Card Coverage

This release uses engine `0.1.0` and rules profile `core-20261009`. Its source pin is `engine-maintenance-20261213` at `949bd57f2d575fef043b53e551836d41595ff0a9`.

## Built Registry

Measured by importing the built `@riftbound/core` workspace package with no synthetic registrations.

| Registry scope | Registered definitions |
| --- | ---: |
| Global | 879 |
| RAD | 149 |
| Battlefield | 76 |
| Rune | 6 |
| **Total** | **1,110** |

```sh
node --input-type=module -e 'import { allEntityDefinitions, registryView } from "@riftbound/core"; for (const scope of ["global", "rad", "battlefield", "rune"]) console.log(scope, registryView(scope).length); console.log("total", allEntityDefinitions().length)'
```

Registry membership measures definitions available to the engine. Admission status, rules behavior and printing coverage are separate measures.

## Reference Catalogs

The pinned `cards-20261209` data snapshot records **1,390 entities** and **1,665 printings**. The separate `canonical-1110` catalog at the same source pin records **1,103 unique rules entities**, **1,523 unique Riftbound IDs**, and **1,670 printing records**. Printing records can repeat a Riftbound ID. The canonical catalog merges shared Rune entities across its inputs. Neither catalog is bundled.

| Canonical rules entity type | Count |
| --- | ---: |
| Unit | 557 |
| Spell | 271 |
| Gear | 133 |
| Legend | 62 |
| Battlefield | 74 |
| Rune | 6 |
| **Total** | **1,103** |

See [Testing](testing.md) for the scope of the historical behavior inventory and standalone tests.
