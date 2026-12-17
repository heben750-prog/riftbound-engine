# Known Limitations

- The core models two-player Duel. Multiplayer formats and effects that require those formats remain deferred.
- The Teemo, Swift Scout Signature printing with ambiguous archived wording remains withheld from the pinned rules profile. This restriction concerns the affected printing, rather than every Teemo definition.
- The engine ships without a card-data snapshot, printing catalog, deck validator, card images or rule PDFs. Its registry contains executable definitions and registration metadata. Supply `CardLookup` data appropriate to your chosen decks.
- Replay hashes depend on the recorded inputs and engine build. The standalone validation includes a short setup replay and the selected test suite.
- This independent, unofficial, headless TypeScript rules engine has no Riot Games affiliation or endorsement. The [MIT License](../LICENSE) covers original engine code only; see the [licensing boundary](../README.md#license).
